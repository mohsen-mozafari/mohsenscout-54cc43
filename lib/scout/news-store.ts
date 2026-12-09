import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { recordDiagnostic } from './crash-log';
import {
  clearDeskSnapshots,
  readDeskSnapshots,
  upsertDeskSnapshot,
  writeDeskSnapshots,
  type StoredSnapshotRow,
} from './db';
import { compareStories, type Story } from './feed';
import { fetchAndParseFeed, feedProblem } from './network';
import { useResearch } from './research-store';
import { sources, type Desk, type Source } from './sources';
import { URL } from './urls';

const LEGACY_FEED_KEY = (desk: Desk) => `scout:feed:${desk}`;
const LEGACY_URL_KEY = (desk: Desk) => `scout:feed-urls:${desk}`;
const SAVED_KEY = 'scout:saved';
const MAX_STORIES_PER_SOURCE = 24;
const WORKER_COUNT = 8;

export type Snapshot = {
  stories: Story[];
  updated?: number;
  problem?: string;
  latencyMs?: number;
  resolvedUrl?: string;
};

export type DeskState = {
  items: Story[];
  snapshots: Record<string, Snapshot>;
  updated?: number;
  pending: boolean;
  hydrated: boolean;
  storageError?: boolean;
  retryingSources: string[];
};

const emptyDesk = (): DeskState => ({
  items: [],
  snapshots: {},
  updated: undefined,
  pending: false,
  hydrated: false,
  retryingSources: [],
});

const controllers: Partial<Record<Desk, AbortController>> = {};
const hostQueues = new Map<string, Promise<unknown>>();

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

/**
 * Serialize requests to the same hostname (especially nasa.gov / jpl.nasa.gov)
 * so parallel workers never hammer one origin with simultaneous bursts.
 */
async function withHostThrottle<T>(url: string, task: () => Promise<T>): Promise<T> {
  const host = hostOf(url);
  if (!host) return task();
  const prev = hostQueues.get(host) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => gate);
  hostQueues.set(host, chained);
  await prev;
  try {
    return await task();
  } finally {
    release();
    if (hostQueues.get(host) === chained) {
      hostQueues.delete(host);
    }
  }
}

function mergeSnapshots(
  snapshots: Record<string, Snapshot>,
  disabledSet: Set<string>,
): Story[] {
  const seen = new Set<string>();
  const all: Story[] = [];
  for (const [sourceName, snap] of Object.entries(snapshots)) {
    if (disabledSet.has(sourceName)) continue;
    for (const story of snap.stories) {
      if (seen.has(story.id)) continue;
      seen.add(story.id);
      all.push(story);
    }
  }
  return all.sort(compareStories);
}

function activeSourcesForDesk(desk: Desk): { active: Source[]; disabledSet: Set<string> } {
  const research = useResearch.getState();
  const disabledSet = new Set(research.disabledSources[desk] ?? []);
  const custom = research.customSources[desk] ?? [];
  const combined = [...sources[desk], ...custom];
  const active = combined
    .filter((src) => Boolean(src.feed) && !disabledSet.has(src.name))
    .sort((a, b) => (b.official ? 1 : 0) - (a.official ? 1 : 0));
  return { active, disabledSet };
}

function isStory(value: unknown): value is Story {
  if (!value || typeof value !== 'object') return false;
  return (
    'id' in value &&
    typeof value.id === 'string' &&
    'title' in value &&
    typeof value.title === 'string' &&
    'url' in value &&
    typeof value.url === 'string' &&
    'source' in value &&
    typeof value.source === 'string'
  );
}

function snapshotsFromRows(rows: StoredSnapshotRow[]): {
  snapshots: Record<string, Snapshot>;
  updated?: number;
} {
  const snapshots: Record<string, Snapshot> = {};
  let latestUpdated: number | undefined;
  for (const row of rows) {
    let stories: Story[] = [];
    try {
      const parsed: unknown = JSON.parse(row.payload);
      if (Array.isArray(parsed)) stories = parsed.filter(isStory);
    } catch {
      stories = [];
    }
    if (row.updated && (!latestUpdated || row.updated > latestUpdated)) {
      latestUpdated = row.updated;
    }
    snapshots[row.source] = {
      stories,
      updated: row.updated ?? undefined,
      problem: row.problem ?? undefined,
      latencyMs: row.latencyMs ?? undefined,
      resolvedUrl: row.resolvedUrl ?? undefined,
    };
  }
  return { snapshots, updated: latestUpdated };
}

function rowsFromSnapshots(
  desk: Desk,
  snapshots: Record<string, Snapshot>,
): StoredSnapshotRow[] {
  return Object.entries(snapshots).map(([source, snap]) => ({
    desk,
    source,
    payload: JSON.stringify(snap.stories.slice(0, MAX_STORIES_PER_SOURCE)),
    updated: snap.updated ?? null,
    latencyMs: snap.latencyMs ?? null,
    problem: snap.problem ?? null,
    resolvedUrl: snap.resolvedUrl ?? null,
  }));
}

type NewsStore = {
  space: DeskState;
  youtube: DeskState;
  sessionBootstrapped: boolean;
  hydrate: (desk: Desk) => Promise<void>;
  bootstrapSession: () => Promise<void>;
  refresh: (desk: Desk, force?: boolean) => Promise<void>;
  refreshSource: (desk: Desk, sourceName: string) => Promise<void>;
  clear: () => Promise<void>;
};

export const useNews = create<NewsStore>((set, get) => ({
  space: emptyDesk(),
  youtube: emptyDesk(),
  sessionBootstrapped: false,

  async hydrate(desk) {
    await useResearch.getState().load();
    if (get()[desk].hydrated) return;

    const { disabledSet } = activeSourcesForDesk(desk);
    try {
      const rows = await readDeskSnapshots(desk);
      if (rows.length > 0) {
        const { snapshots, updated } = snapshotsFromRows(rows);
        const items = mergeSnapshots(snapshots, disabledSet);
        set((s) => ({
          [desk]: {
            ...s[desk],
            snapshots: Object.keys(s[desk].snapshots).length ? s[desk].snapshots : snapshots,
            items: s[desk].items.length ? s[desk].items : items,
            updated: s[desk].updated ?? updated,
            hydrated: true,
          },
        }));
        return;
      }

      // One-time seamless migration from legacy AsyncStorage cache
      const [legacyFeedRaw, legacyUrlsRaw] = await Promise.all([
        AsyncStorage.getItem(LEGACY_FEED_KEY(desk)),
        AsyncStorage.getItem(LEGACY_URL_KEY(desk)),
      ]);
      const legacyUrls: Record<string, string> = {};
      if (legacyUrlsRaw) {
        try {
          const parsed = JSON.parse(legacyUrlsRaw);
          if (parsed && typeof parsed === 'object') {
            Object.assign(legacyUrls, parsed);
          }
        } catch {
          // Ignore corrupt URLs
        }
      }
      if (legacyFeedRaw) {
        const parsedRaw: unknown = JSON.parse(legacyFeedRaw);
        const cached = (parsedRaw && typeof parsedRaw === 'object' ? parsedRaw : {}) as {
          stories?: Story[];
          items?: Story[];
          snapshots?: Record<string, Snapshot>;
          updated?: number;
        };
        let snapshots: Record<string, Snapshot> = {};
        if (cached.snapshots && typeof cached.snapshots === 'object') {
          snapshots = cached.snapshots;
        } else {
          const list = Array.isArray(cached.items)
            ? cached.items
            : Array.isArray(cached.stories)
              ? cached.stories
              : [];
          for (const story of list) {
            const existing = snapshots[story.source];
            if (existing) existing.stories.push(story);
            else {
              snapshots[story.source] = {
                stories: [story],
                updated: cached.updated,
                resolvedUrl: legacyUrls[story.source],
              };
            }
          }
        }
        const items = mergeSnapshots(snapshots, disabledSet);
        if (items.length > 0) {
          set((s) => ({
            [desk]: {
              ...s[desk],
              snapshots: Object.keys(s[desk].snapshots).length ? s[desk].snapshots : snapshots,
              items: s[desk].items.length ? s[desk].items : items,
              updated: s[desk].updated ?? cached.updated,
              hydrated: true,
            },
          }));
          void writeDeskSnapshots(desk, rowsFromSnapshots(desk, snapshots)).catch(() => undefined);
          return;
        }
      }
    } catch {
      // Ignore cache read errors
    }

    set((s) => ({
      [desk]: { ...s[desk], hydrated: true },
    }));
  },

  async bootstrapSession() {
    if (get().sessionBootstrapped) return;
    set({ sessionBootstrapped: true });

    await useResearch.getState().load();
    await Promise.all([get().hydrate('space'), get().hydrate('youtube')]);

    // Refresh Space first (landing tab), then YouTube News once per session.
    await get().refresh('space', true);
    await get().refresh('youtube', true);
  },

  async refresh(desk, force = false) {
    await useResearch.getState().load();
    if (!get()[desk].hydrated) {
      await get().hydrate(desk);
    }

    const current = get()[desk];
    if (!force && current.pending) return;

    controllers[desk]?.abort();
    const ctrl = new AbortController();
    controllers[desk] = ctrl;

    const { active, disabledSet } = activeSourcesForDesk(desk);
    const snapshots: Record<string, Snapshot> = { ...get()[desk].snapshots };

    set((s) => ({
      [desk]: {
        ...s[desk],
        pending: true,
        items: mergeSnapshots(snapshots, disabledSet),
      },
    }));

    let flushTimer: ReturnType<typeof setTimeout> | undefined;
    let dirty = false;

    const flush = (final = false) => {
      if (ctrl.signal.aborted) return;
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = undefined;
      }
      dirty = false;
      const items = mergeSnapshots(snapshots, disabledSet);
      set((s) => ({
        [desk]: {
          ...s[desk],
          items,
          snapshots: { ...snapshots },
          pending: !final,
          hydrated: true,
          updated: final ? Date.now() : s[desk].updated,
        },
      }));
    };

    const scheduleFlush = () => {
      dirty = true;
      if (flushTimer) return;
      flushTimer = setTimeout(() => {
        if (dirty) flush(false);
      }, 160);
    };

    const nextIndex = { value: 0 };
    const worker = async () => {
      while (nextIndex.value < active.length) {
        if (ctrl.signal.aborted) return;
        const src = active[nextIndex.value++];
        if (!src.feed) continue;
        const preferred = snapshots[src.name]?.resolvedUrl;
        const targetUrl = preferred || src.feed;
        try {
          const { stories, resolvedUrl, latencyMs } = await withHostThrottle(targetUrl, () =>
            fetchAndParseFeed(src, src.feed!, ctrl.signal, preferred),
          );
          if (ctrl.signal.aborted) return;
          snapshots[src.name] = {
            stories: stories.slice(0, MAX_STORIES_PER_SOURCE),
            updated: Date.now(),
            problem: undefined,
            latencyMs,
            resolvedUrl,
          };
        } catch (error) {
          if (ctrl.signal.aborted) return;
          const problem = feedProblem(error);
          if (src.official) {
            recordDiagnostic('feed', `${src.name} (${desk}): ${problem}`, { level: 'warn' });
          }
          const prev = snapshots[src.name];
          snapshots[src.name] = {
            stories: prev?.stories ?? [],
            updated: prev?.updated,
            problem,
            latencyMs: prev?.latencyMs,
            resolvedUrl: prev?.resolvedUrl,
          };
        } finally {
          if (!ctrl.signal.aborted) {
            scheduleFlush();
          }
        }
      }
    };

    const workerCount = Math.min(WORKER_COUNT, Math.max(1, active.length));
    await Promise.all(Array.from({ length: workerCount }, worker));
    if (ctrl.signal.aborted) return;

    flush(true);
    void writeDeskSnapshots(desk, rowsFromSnapshots(desk, snapshots)).catch(() => undefined);
  },

  async refreshSource(desk, sourceName) {
    await useResearch.getState().load();
    const research = useResearch.getState();
    const combined = [...sources[desk], ...(research.customSources[desk] ?? [])];
    const src = combined.find((item) => item.name === sourceName);
    if (!src?.feed) return;

    if (get()[desk].retryingSources.includes(sourceName)) return;

    set((s) => ({
      [desk]: {
        ...s[desk],
        retryingSources: [...s[desk].retryingSources, sourceName],
      },
    }));

    const { disabledSet } = activeSourcesForDesk(desk);
    const prev = get()[desk].snapshots[sourceName];
    let nextSnap: Snapshot;

    try {
      const { stories, resolvedUrl, latencyMs } = await withHostThrottle(src.feed, () =>
        fetchAndParseFeed(src, src.feed!),
      );
      nextSnap = {
        stories: stories.slice(0, MAX_STORIES_PER_SOURCE),
        updated: Date.now(),
        problem: undefined,
        latencyMs,
        resolvedUrl,
      };
    } catch (error) {
      const problem = feedProblem(error);
      recordDiagnostic('feed', `${src.name} retry (${desk}): ${problem}`, { level: 'warn' });
      nextSnap = {
        stories: prev?.stories ?? [],
        updated: prev?.updated,
        problem,
        latencyMs: prev?.latencyMs,
        resolvedUrl: prev?.resolvedUrl,
      };
    }

    set((s) => {
      const nextSnapshots = { ...s[desk].snapshots, [sourceName]: nextSnap };
      return {
        [desk]: {
          ...s[desk],
          snapshots: nextSnapshots,
          items: mergeSnapshots(nextSnapshots, disabledSet),
          updated: Date.now(),
          retryingSources: s[desk].retryingSources.filter((name) => name !== sourceName),
        },
      };
    });

    const row: StoredSnapshotRow = {
      desk,
      source: sourceName,
      payload: JSON.stringify(nextSnap.stories.slice(0, MAX_STORIES_PER_SOURCE)),
      updated: nextSnap.updated ?? null,
      latencyMs: nextSnap.latencyMs ?? null,
      problem: nextSnap.problem ?? null,
      resolvedUrl: nextSnap.resolvedUrl ?? null,
    };
    void upsertDeskSnapshot(row).catch(() => undefined);
  },

  async clear() {
    controllers.space?.abort();
    controllers.youtube?.abort();
    await clearDeskSnapshots();
    await AsyncStorage.multiRemove([
      LEGACY_FEED_KEY('space'),
      LEGACY_FEED_KEY('youtube'),
      LEGACY_URL_KEY('space'),
      LEGACY_URL_KEY('youtube'),
    ]).catch(() => undefined);
    set({
      space: { ...emptyDesk(), hydrated: true },
      youtube: { ...emptyDesk(), hydrated: true },
    });
  },
}));

type SavedStore = {
  items: Story[];
  ready: boolean;
  error: string;
  load: () => Promise<void>;
  toggle: (story: Story) => Promise<void>;
  has: (id: string) => boolean;
  merge: (incoming: Story[]) => Promise<void>;
  replace: (next: Story[]) => Promise<void>;
};

export const useSaved = create<SavedStore>((set, get) => ({
  items: [],
  ready: false,
  error: '',

  async load() {
    if (get().ready) return;
    try {
      const raw = await AsyncStorage.getItem(SAVED_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          set({ items: parsed.filter(isStory), ready: true, error: '' });
          return;
        }
      }
      set({ ready: true, error: '' });
    } catch {
      set({ ready: true, error: 'Could not read saved stories.' });
    }
  },

  async toggle(story) {
    const previous = get().items;
    const exists = previous.some((s) => s.id === story.id);
    const next = exists ? previous.filter((s) => s.id !== story.id) : [story, ...previous];
    set({ items: next });
    try {
      await AsyncStorage.setItem(SAVED_KEY, JSON.stringify(next));
    } catch (error) {
      set({ items: previous });
      throw error;
    }
  },

  has(id) {
    return get().items.some((s) => s.id === id);
  },

  async merge(incoming) {
    if (!incoming.length) return;
    const existing = get().items;
    const seen = new Set(existing.map((s) => s.id));
    const added = incoming.filter((s) => !seen.has(s.id));
    if (!added.length) return;
    const next = [...added, ...existing];
    set({ items: next });
    await AsyncStorage.setItem(SAVED_KEY, JSON.stringify(next));
  },

  async replace(next) {
    set({ items: next });
    await AsyncStorage.setItem(SAVED_KEY, JSON.stringify(next));
  },
}));
