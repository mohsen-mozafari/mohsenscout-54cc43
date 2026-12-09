import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { z } from 'zod';
import { compareStories, rankStories, storySchema, type Story } from './feed';
import { feedProblem, fetchAndParseFeed } from './network';
import { useResearch } from './research-store';
import { type Desk } from './sources';

const snapshotSchema = z.object({
  stories: z.array(storySchema),
  updated: z.number().nullable(),
  problem: z.string().optional(),
});
const feedCacheSchema = z.record(z.string(), snapshotSchema);
const savedSchema = z.array(storySchema);
type Snapshot = z.infer<typeof snapshotSchema>;
type DeskState = {
  snapshots: Record<string, Snapshot>;
  items: Story[];
  updated: number | null;
  pending: boolean;
  hydrated: boolean;
  storageError?: boolean;
};
const fresh = (): DeskState => ({
  snapshots: {},
  items: [],
  updated: null,
  pending: false,
  hydrated: false,
});
const key = (desk: Desk) => `scout:feed:${desk}`;
const pending: Partial<Record<Desk, Promise<void>>> = {};
const pendingManual: Partial<Record<Desk, boolean>> = {};
const controllers: Partial<Record<Desk, AbortController>> = {};
const cacheMs = 15 * 60_000;
const DESK_REFRESH_BUDGET_MS = 14_000;
const MAX_CONCURRENCY = 14;
const MAX_CACHE_CHARS = 450_000;

function trimSnapshotBodies(snapshots: Record<string, Snapshot>, maxBodyLength: number) {
  const result: Record<string, Snapshot> = {};
  for (const name of Object.keys(snapshots).sort()) {
    const snapshot = snapshots[name];
    result[name] = {
      ...snapshot,
      stories: [...snapshot.stories].sort(compareStories).map((story) =>
        story.body.length > maxBodyLength
          ? { ...story, body: maxBodyLength > 0 ? story.body.slice(0, maxBodyLength) : '' }
          : story,
      ),
    };
  }
  return result;
}

export function compactCache(snapshots: Record<string, Snapshot>) {
  // Always iterate sources in deterministic alphabetical order and preserve all stories first.
  const full = trimSnapshotBodies(snapshots, Number.MAX_SAFE_INTEGER);
  const fullJson = JSON.stringify(full);
  if (fullJson.length <= MAX_CACHE_CHARS) return fullJson;

  // Trim long article bodies before dropping any story so story counts and freshness stay intact.
  const medium = trimSnapshotBodies(snapshots, 1200);
  const mediumJson = JSON.stringify(medium);
  if (mediumJson.length <= MAX_CACHE_CHARS) return mediumJson;

  const lean = trimSnapshotBodies(snapshots, 0);
  const leanJson = JSON.stringify(lean);
  if (leanJson.length <= MAX_CACHE_CHARS) return leanJson;

  // Last resort: rotate across sources deterministically, stopping a source once its newest
  // remaining story does not fit so an older story never overtakes a newer one.
  const copy: Record<string, Snapshot> = {};
  let budget = MAX_CACHE_CHARS;
  const lists = new Map<string, Story[]>();
  for (const name of Object.keys(lean).sort()) {
    copy[name] = { ...lean[name], stories: [] };
    lists.set(name, [...lean[name].stories]);
  }
  while (lists.size && budget > 0) {
    let addedAny = false;
    for (const [name, list] of lists) {
      const story = list.shift();
      if (!story) {
        lists.delete(name);
        continue;
      }
      const size = JSON.stringify(story).length + 1;
      if (size <= budget) {
        copy[name].stories.push(story);
        budget -= size;
        addedAny = true;
      } else {
        lists.delete(name);
      }
    }
    if (!addedAny) break;
  }
  return JSON.stringify(copy);
}
function summarize(snapshots: Record<string, Snapshot>) {
  const ordered: Record<string, Snapshot> = {};
  for (const name of Object.keys(snapshots).sort()) {
    ordered[name] = snapshots[name];
  }
  return {
    snapshots: ordered,
    items: rankStories(Object.values(ordered).flatMap((s) => s.stories)),
    updated: Math.max(...Object.values(ordered).map((s) => s.updated ?? 0), 0) || null,
  };
}
export const useNews = create<{
  space: DeskState;
  youtube: DeskState;
  refresh: (desk: Desk, manual?: boolean) => Promise<void>;
  clear: () => Promise<void>;
}>((set, get) => ({
  space: fresh(),
  youtube: fresh(),
  refresh(desk, manual = false) {
    if (pending[desk]) {
      if (!manual || pendingManual[desk]) return pending[desk];
      controllers[desk]?.abort();
    }
    const controller = new AbortController();
    controllers[desk] = controller;
    pendingManual[desk] = manual;
    const update = (patch: Partial<DeskState>) => {
      if (!controller.signal.aborted) set((state) => ({ [desk]: { ...state[desk], ...patch } }));
    };
    const job = (async () => {
      if (!get()[desk].hydrated) {
        try {
          const saved = await AsyncStorage.getItem(key(desk));
          if (saved) update(summarize(feedCacheSchema.parse(JSON.parse(saved))));
          update({ hydrated: true, storageError: false });
        } catch {
          update({ hydrated: true, storageError: true });
        }
      }
      if (controller.signal.aborted) return;
      await useResearch.getState().load();
      if (controller.signal.aborted) return;

      const current = get()[desk];
      const activeSources = useResearch.getState().getActiveSources(desk);
      const activeNames = new Set(activeSources.map((source) => source.name));
      const snapshots: Record<string, Snapshot> = {};
      let pruned = false;
      for (const [name, snap] of Object.entries(current.snapshots)) {
        if (activeNames.has(name)) snapshots[name] = snap;
        else pruned = true;
      }

      const now = Date.now();
      const queue = activeSources
        .filter((source) => {
          if (!source.feed) return false;
          if (manual) return true;
          const snap = snapshots[source.name];
          if (!snap || snap.problem || !snap.updated) return true;
          return now - snap.updated >= cacheMs;
        })
        // Prioritize: 1) Official sources first, 2) Previously healthy sources next, 3) Previously failing sources last.
        .sort((a, b) => {
          const officialDiff = Number(b.official) - Number(a.official);
          if (officialDiff !== 0) return officialDiff;
          const aFailed = snapshots[a.name]?.problem ? 1 : 0;
          const bFailed = snapshots[b.name]?.problem ? 1 : 0;
          return aFailed - bFailed;
        });

      if (!queue.length) {
        if (pruned && !controller.signal.aborted) {
          update(summarize(snapshots));
          await AsyncStorage.setItem(key(desk), compactCache(snapshots)).catch(() => undefined);
        }
        return;
      }

      update({ pending: true });
      // Hard wall-clock cap so a stalled server can never make a refresh hang for 30+ seconds.
      const budgetController = new AbortController();
      const onParentAbort = () => budgetController.abort();
      controller.signal.addEventListener('abort', onParentAbort, { once: true });
      const budgetTimer = setTimeout(() => budgetController.abort(), DESK_REFRESH_BUDGET_MS);

      let completedSinceFlush = 0;
      let lastFlushAt = 0;
      let flushedFirstStories = current.items.length > 0;
      const flushIfNeeded = (force = false) => {
        if (controller.signal.aborted) return;
        const nowMs = Date.now();
        if (
          force ||
          (!flushedFirstStories && completedSinceFlush > 0) ||
          completedSinceFlush >= 6 ||
          (completedSinceFlush > 0 && nowMs - lastFlushAt >= 600)
        ) {
          completedSinceFlush = 0;
          lastFlushAt = nowMs;
          const summary = summarize({ ...snapshots });
          if (summary.items.length > 0) flushedFirstStories = true;
          update(summary);
        }
      };

      const worker = async () => {
        while (queue.length && !budgetController.signal.aborted) {
          const source = queue.shift();
          if (!source?.feed) continue;
          try {
            const { stories } = await fetchAndParseFeed(
              source,
              source.feed,
              budgetController.signal,
            );
            snapshots[source.name] = { stories, updated: Date.now() };
          } catch (error) {
            if (budgetController.signal.aborted && !controller.signal.aborted) {
              // Desk wall-clock budget reached: preserve cached stories if we have them.
              if (!snapshots[source.name]?.stories?.length) {
                snapshots[source.name] = {
                  stories: [],
                  updated: null,
                  problem: 'Request timed out',
                };
              }
            } else {
              snapshots[source.name] = {
                stories: snapshots[source.name]?.stories ?? [],
                updated: snapshots[source.name]?.updated ?? null,
                problem: feedProblem(error),
              };
            }
          }
          completedSinceFlush++;
          flushIfNeeded(false);
        }
      };
      const concurrency = Math.min(MAX_CONCURRENCY, queue.length);
      try {
        await Promise.all(Array.from({ length: concurrency }, worker));
      } finally {
        clearTimeout(budgetTimer);
        controller.signal.removeEventListener('abort', onParentAbort);
      }
      flushIfNeeded(true);
      if (!controller.signal.aborted) {
        try {
          await AsyncStorage.setItem(key(desk), compactCache(snapshots));
          update({ storageError: false });
        } catch {
          update({ storageError: true });
        }
      }
    })().finally(() => {
      if (controllers[desk] === controller) {
        update({ pending: false });
        delete pending[desk];
        delete pendingManual[desk];
        delete controllers[desk];
      }
    });
    pending[desk] = job;
    return job;
  },
  async clear() {
    Object.values(controllers).forEach((controller) => controller.abort());
    await Promise.all(Object.values(pending));
    await AsyncStorage.multiRemove([key('space'), key('youtube')]);
    set({ space: { ...fresh(), hydrated: true }, youtube: { ...fresh(), hydrated: true } });
  },
}));

const savedKey = 'scout:saved';
type SavedState = {
  items: Story[];
  ready: boolean;
  error: boolean;
  load: () => Promise<void>;
  toggle: (story: Story) => Promise<void>;
  merge: (stories: Story[]) => Promise<void>;
  replace: (stories: Story[]) => Promise<void>;
};
let savedJob: Promise<void> | undefined;
let writes = Promise.resolve();
export const useSaved = create<SavedState>((set, get) => ({
  items: [],
  ready: false,
  error: false,
  load() {
    if (get().ready) return Promise.resolve();
    savedJob ??= (async () => {
      try {
        const json = await AsyncStorage.getItem(savedKey);
        set({ items: json ? savedSchema.parse(JSON.parse(json)) : [], ready: true, error: false });
      } catch {
        set({ error: true });
      }
    })().finally(() => {
      savedJob = undefined;
    });
    return savedJob;
  },
  toggle(story) {
    const operation = writes.then(async () => {
      await get().load();
      const { items, ready } = get();
      if (!ready) throw new Error('Could not open saved stories.');
      const next = items.some((s) => s.id === story.id)
        ? items.filter((s) => s.id !== story.id)
        : [story, ...items];
      await AsyncStorage.setItem(savedKey, JSON.stringify(next));
      set({ items: next });
    });
    writes = operation.catch(() => undefined);
    return operation;
  },
  merge(incoming) {
    const operation = writes.then(async () => {
      await get().load();
      const { items } = get();
      const existing = new Set(items.map((s) => s.id));
      const added = incoming.filter((s) => !existing.has(s.id));
      if (!added.length) return;
      const next = [...added, ...items];
      await AsyncStorage.setItem(savedKey, JSON.stringify(next));
      set({ items: next });
    });
    writes = operation.catch(() => undefined);
    return operation;
  },
  replace(incoming) {
    const operation = writes.then(async () => {
      await get().load();
      await AsyncStorage.setItem(savedKey, JSON.stringify(incoming));
      set({ items: incoming, ready: true, error: false });
    });
    writes = operation.catch(() => undefined);
    return operation;
  },
}));
