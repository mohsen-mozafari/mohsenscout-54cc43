import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { recordDiagnostic } from './crash-log';
import {
  clearDeskSnapshots,
  deleteSavedStory,
  getMetaValue,
  pruneDeskSourcesNotIn,
  readDeskSnapshots,
  readSavedStories,
  replaceSavedStories,
  setMetaValue,
  upsertDeskSnapshot,
  upsertDeskSnapshotsBatch,
  upsertSavedStory,
  writeDeskSnapshots,
  type DeskSnapshotWriteRow,
  type StoredSnapshotRow,
} from './db';
import type { Story } from './feed';
import { retainDeskCache, type Snapshot } from './feed-cache';
import { fetchAndParseFeed, feedProblem } from './network';
import { useResearch } from './research-store';
import {
  effectiveDeskPriority,
  storagePool,
  waitForUiIdle,
  yieldCooperative,
} from './scheduler';
import { sources, type Desk, type Source } from './sources';
import { URL } from './urls';

const LEGACY_FEED_KEY = (desk: Desk) => `scout:feed:${desk}`;
const LEGACY_URL_KEY = (desk: Desk) => `scout:feed-urls:${desk}`;
const SAVED_KEY = 'scout:saved';
const MAX_STORIES_PER_SOURCE = 24;
const WORKER_COUNT = 3;
const COLD_FLUSH_INTERVAL_MS = 550;

export type DeskState = {
  items: Story[];
  snapshots: Record<string, Snapshot>;
  updated?: number;
  pending: boolean;
  progress: number;
  hydrated: boolean;
  storageError?: boolean;
  retryingSources: string[];
};

const emptyDesk = (): DeskState => ({
  items: [],
  snapshots: {},
  updated: undefined,
  pending: false,
  progress: 0,
  hydrated: false,
  retryingSources: [],
});

const controllers: Partial<Record<Desk, AbortController>> = {};
const sourceRetryControllers = new Map<string, AbortController>();
const hydrating: Partial<Record<Desk, Promise<void>>> = {};
const working: Partial<Record<Desk, Record<string, Snapshot>>> = {};
const hostQueues = new Map<string, Promise<unknown>>();
const refreshGeneration: Record<Desk, number> = { space: 0, youtube: 0 };
let cacheGeneration = 0;

const DB_PERSIST_BATCH_SIZE = 5;

function retryKey(desk: Desk, sourceName: string): string {
  return `${desk}:${sourceName}`;
}

function abortDeskSourceRetries(desk: Desk): void {
  const prefix = `${desk}:`;
  for (const [key, ctrl] of sourceRetryControllers.entries()) {
    if (key.startsWith(prefix)) {
      ctrl.abort();
      sourceRetryControllers.delete(key);
    }
  }
}

function writeRowFromSnapshot(
  desk: Desk,
  source: string,
  snap: Snapshot,
): DeskSnapshotWriteRow {
  return {
    desk,
    source,
    stories: snap.stories,
    updated: snap.updated ?? null,
    latencyMs: snap.latencyMs ?? null,
    problem: snap.problem ?? null,
    resolvedUrl: snap.resolvedUrl ?? null,
  };
}

/**
 * Persists only the changed sources in short, interruptible batches (5 sources per
 * SQLite transaction) via storagePool at low priority. Critical user writes
 * (save story, notes, projects, settings) preempt between mini-batches in < 5ms.
 */
function scheduleIncrementalDeskPersist(
  desk: Desk,
  snapshots: Record<string, Snapshot>,
  changedSources: ReadonlySet<string>,
  expectedCacheGen: number,
  expectedRefreshGen: number,
): void {
  const keepSources = Object.keys(snapshots);
  const rowsToWrite: DeskSnapshotWriteRow[] = [];
  for (const source of changedSources) {
    const snap = snapshots[source];
    if (snap) rowsToWrite.push(writeRowFromSnapshot(desk, source, snap));
  }

  const isStillCurrent = () =>
    cacheGeneration === expectedCacheGen && refreshGeneration[desk] === expectedRefreshGen;

  for (let i = 0; i < rowsToWrite.length; i += DB_PERSIST_BATCH_SIZE) {
    const batch = rowsToWrite.slice(i, i + DB_PERSIST_BATCH_SIZE);
    const batchIndex = Math.floor(i / DB_PERSIST_BATCH_SIZE);
    void queueFeedWrite(
      async () => {
        if (!isStillCurrent()) return;
        await upsertDeskSnapshotsBatch(desk, batch);
      },
      { priority: 'low', dedupeKey: `feed:batch:${desk}:${expectedRefreshGen}:${batchIndex}` },
    ).catch(() => undefined);
  }

  void queueFeedWrite(
    async () => {
      if (!isStillCurrent()) return;
      await pruneDeskSourcesNotIn(desk, keepSources);
    },
    { priority: 'low', dedupeKey: `feed:prune:${desk}:${expectedRefreshGen}` },
  ).catch(() => undefined);
}

function queueFeedWrite(
  write: () => Promise<void>,
  options: { priority?: 'critical' | 'high' | 'low'; dedupeKey?: string } = {},
): Promise<void> {
  return storagePool.enqueue(() => write(), {
    priority: options.priority ?? 'low',
    dedupeKey: options.dedupeKey,
  });
}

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

function activeSourcesForDesk(desk: Desk) {
  const research = useResearch.getState();
  const disabledSet = new Set(research.disabledSources[desk] ?? []);
  const custom = research.customSources[desk] ?? [];
  const combined = [...sources[desk], ...custom];
  const configured = new Set(combined.map((src) => src.name));
  const active: Source[] = combined
    .filter((src) => Boolean(src.feed) && !disabledSet.has(src.name))
    .sort((a, b) => (b.official ? 1 : 0) - (a.official ? 1 : 0));
  return { active, disabledSet, configured };
}

function retain(desk: Desk, snapshots: Record<string, Snapshot>) {
  const { configured, disabledSet } = activeSourcesForDesk(desk);
  return retainDeskCache(snapshots, configured, disabledSet);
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
    payload: JSON.stringify(snap.stories),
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
  hydrateCache: (desk: Desk) => Promise<void>;
  bootstrapSession: () => Promise<void>;
  refresh: (desk: Desk, force?: boolean) => Promise<void>;
  refreshSource: (desk: Desk, sourceName: string) => Promise<void>;
  clear: () => Promise<void>;
};

export const useNews = create<NewsStore>((set, get) => ({
  space: emptyDesk(),
  youtube: emptyDesk(),
  sessionBootstrapped: false,

  hydrate(desk) {
    if (get()[desk].hydrated) return Promise.resolve();
    hydrating[desk] ??= get().hydrateCache(desk).finally(() => {
      delete hydrating[desk];
    });
    return hydrating[desk];
  },

  async hydrateCache(desk) {
    await useResearch.getState().load();
    if (get()[desk].hydrated) return;
    try {
      const rows = await readDeskSnapshots(desk);
      if (rows.length > 0) {
        const { snapshots: raw, updated } = snapshotsFromRows(rows);
        const { items, snapshots } = retain(desk, raw);
        const retained = Object.entries(snapshots);
        if (rows.length !== retained.length || retained.some(([name, snap]) => snap.stories.length !== raw[name]?.stories.length)) {
          void queueFeedWrite(() => writeDeskSnapshots(desk, rowsFromSnapshots(desk, snapshots))).catch(() => undefined);
        }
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
        const { items, snapshots: retained } = retain(desk, snapshots);
        if (Object.keys(retained).length > 0) {
          set((s) => ({
            [desk]: {
              ...s[desk],
              snapshots: retained,
              items,
              updated: cached.updated,
              hydrated: true,
            },
          }));
          void queueFeedWrite(async () => {
            await writeDeskSnapshots(desk, rowsFromSnapshots(desk, retained));
            await AsyncStorage.multiRemove([LEGACY_FEED_KEY(desk), LEGACY_URL_KEY(desk)]);
          }).catch(() => undefined);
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

    const generation = cacheGeneration;
    // Hydrate both desks from local SQLite cache right away: Space first so the initial tab paints immediately.
    await get().hydrate('space');
    if (generation !== cacheGeneration) return;
    await get().hydrate('youtube');
    if (generation !== cacheGeneration) return;

    // Allow the initial frame and top bar to paint before launching background network/parse pools.
    await waitForUiIdle();
    if (generation !== cacheGeneration) return;

    // Launch both desks concurrently through the global prioritized scheduler (no artificial 1600ms serial delay).
    // The currently visible desk automatically receives 'high' priority while the inactive desk runs at 'low'
    // priority and dynamically promotes if the user switches tabs mid-refresh.
    await Promise.allSettled([get().refresh('space'), get().refresh('youtube')]);
  },

  async refresh(desk, force = false) {
    const generation = cacheGeneration;
    await get().hydrate(desk);
    if (generation !== cacheGeneration) return;

    const current = get()[desk];
    if (!force && current.pending) return;

    controllers[desk]?.abort();
    abortDeskSourceRetries(desk);
    const ctrl = new AbortController();
    controllers[desk] = ctrl;
    const myRefreshGen = ++refreshGeneration[desk];
    const isStale = () =>
      ctrl.signal.aborted ||
      generation !== cacheGeneration ||
      refreshGeneration[desk] !== myRefreshGen;

    const { active } = activeSourcesForDesk(desk);
    const totalSources = Math.max(1, active.length);
    const snapshots: Record<string, Snapshot> = Object.create(null);
    Object.assign(snapshots, working[desk] ?? current.snapshots);
    working[desk] = snapshots;
    const changedSources = new Set<string>();
    const hasWarmCache = current.items.length > 0;
    const initial = hasWarmCache ? undefined : retain(desk, snapshots);
    set((s) => ({
      [desk]: {
        ...s[desk],
        ...initial,
        pending: true,
        progress: 0.08,
        retryingSources: [],
      },
    }));

    let flushTimer: ReturnType<typeof setTimeout> | undefined;
    let dirty = false;
    let completed = 0;
    let lastReportedProgress = 0.08;

    const flush = (final = false) => {
      if (isStale()) return;
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = undefined;
      }
      const next = dirty || final ? retain(desk, snapshots) : undefined;
      dirty = false;
      const nextProgress = final ? 1 : Math.min(0.95, 0.08 + (completed / totalSources) * 0.87);
      lastReportedProgress = nextProgress;
      set((s) => ({
        [desk]: {
          ...s[desk],
          ...next,
          pending: !final,
          progress: final ? 0 : nextProgress,
          hydrated: true,
          updated: final ? Date.now() : s[desk].updated,
        },
      }));
    };

    const reportProgress = () => {
      if (isStale()) return;
      const nextProgress = Math.min(0.95, 0.08 + (completed / totalSources) * 0.87);
      if (nextProgress - lastReportedProgress < 0.07) return;
      lastReportedProgress = nextProgress;
      // Lightweight progress-only update: preserves `items` & `snapshots` references so FlatList never re-renders.
      set((s) => ({
        [desk]: {
          ...s[desk],
          progress: nextProgress,
        },
      }));
    };

    const scheduleFlush = () => {
      dirty = true;
      reportProgress();
      // When the desk already has warm stories on screen, never trigger mid-refresh
      // list/cluster/briefing recomputations — apply one clean atomic update when done.
      if (hasWarmCache || get()[desk].items.length > 0) return;
      if (flushTimer) return;
      flushTimer = setTimeout(() => {
        flushTimer = undefined;
        if (!dirty || isStale()) return;
        flush(false);
      }, COLD_FLUSH_INTERVAL_MS);
    };

    const nextIndex = { value: 0 };
    const worker = async () => {
      while (nextIndex.value < active.length) {
        if (isStale()) return;
        const src = active[nextIndex.value++];
        if (!src.feed) {
          completed += 1;
          continue;
        }
        const preferred = snapshots[src.name]?.resolvedUrl;
        const targetUrl = preferred || src.feed;
        const priority = effectiveDeskPriority(desk, force);
        try {
          const { stories, resolvedUrl, latencyMs } = await withHostThrottle(targetUrl, () =>
            fetchAndParseFeed(src, src.feed!, ctrl.signal, preferred, { priority, desk }),
          );
          if (isStale()) return;
          snapshots[src.name] = {
            stories: stories.slice(0, MAX_STORIES_PER_SOURCE),
            updated: Date.now(),
            problem: undefined,
            latencyMs,
            resolvedUrl,
          };
          changedSources.add(src.name);
        } catch (error) {
          if (isStale()) return;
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
          if (prev?.problem !== problem) {
            changedSources.add(src.name);
          }
        } finally {
          completed += 1;
          if (!isStale()) {
            scheduleFlush();
          }
        }
        await yieldCooperative(16, ctrl.signal);
      }
    };

    const workerCount = Math.min(WORKER_COUNT, Math.max(1, active.length));
    await Promise.all(Array.from({ length: workerCount }, worker));
    if (isStale()) {
      clearTimeout(flushTimer);
      return;
    }

    await waitForUiIdle(ctrl.signal);
    if (isStale()) return;

    flush(true);
    delete working[desk];
    const retained = get()[desk].snapshots;
    // Persist only changed sources in short, interruptible SQLite mini-batches
    // so user actions (Save, Notes, Projects, Settings) never wait behind full desk rebuilds.
    scheduleIncrementalDeskPersist(desk, retained, changedSources, generation, myRefreshGen);
  },

  async refreshSource(desk, sourceName) {
    const generation = cacheGeneration;
    await get().hydrate(desk);
    if (generation !== cacheGeneration) return;
    const research = useResearch.getState();
    const combined = [...sources[desk], ...(research.customSources[desk] ?? [])];
    const src = combined.find((item) => item.name === sourceName);
    if (!src?.feed) return;

    const key = retryKey(desk, sourceName);
    if (sourceRetryControllers.has(key) || get()[desk].retryingSources.includes(sourceName)) {
      return;
    }

    const myRefreshGen = refreshGeneration[desk];
    const ctrl = new AbortController();
    sourceRetryControllers.set(key, ctrl);

    const isStale = () =>
      ctrl.signal.aborted ||
      generation !== cacheGeneration ||
      refreshGeneration[desk] !== myRefreshGen;

    set((s) => ({
      [desk]: {
        ...s[desk],
        retryingSources: s[desk].retryingSources.includes(sourceName)
          ? s[desk].retryingSources
          : [...s[desk].retryingSources, sourceName],
      },
    }));

    const prev = working[desk]?.[sourceName] ?? get()[desk].snapshots[sourceName];
    let nextSnap: Snapshot | undefined;

    try {
      const { stories, resolvedUrl, latencyMs } = await withHostThrottle(src.feed, () =>
        fetchAndParseFeed(src, src.feed!, ctrl.signal, undefined, { priority: 'critical', desk }),
      );
      if (isStale()) return;
      nextSnap = {
        stories: stories.slice(0, MAX_STORIES_PER_SOURCE),
        updated: Date.now(),
        problem: undefined,
        latencyMs,
        resolvedUrl,
      };
    } catch (error) {
      if (isStale()) return;
      const problem = feedProblem(error);
      recordDiagnostic('feed', `${src.name} retry (${desk}): ${problem}`, { level: 'warn' });
      nextSnap = {
        stories: prev?.stories ?? [],
        updated: prev?.updated,
        problem,
        latencyMs: prev?.latencyMs,
        resolvedUrl: prev?.resolvedUrl,
      };
    } finally {
      if (sourceRetryControllers.get(key) === ctrl) {
        sourceRetryControllers.delete(key);
      }
      // Always clean up retryingSources on success, error, abort, or stale generation.
      set((s) => ({
        [desk]: {
          ...s[desk],
          retryingSources: s[desk].retryingSources.filter((name) => name !== sourceName),
        },
      }));
    }

    if (!nextSnap || isStale()) return;
    const pendingSnapshots = working[desk];
    const raw = pendingSnapshots ?? { ...get()[desk].snapshots, [sourceName]: nextSnap };
    if (pendingSnapshots) pendingSnapshots[sourceName] = nextSnap;
    const retained = retain(desk, raw);
    set((s) => ({
      [desk]: {
        ...s[desk],
        ...retained,
        updated: Date.now(),
      },
    }));

    if (!pendingSnapshots && retained.snapshots[sourceName]) {
      const writeRow = writeRowFromSnapshot(desk, sourceName, retained.snapshots[sourceName]);
      void queueFeedWrite(
        async () => {
          if (generation !== cacheGeneration || refreshGeneration[desk] !== myRefreshGen) return;
          await upsertDeskSnapshot(writeRow);
        },
        { priority: 'high', dedupeKey: `feed:upsert:${desk}:${sourceName}` },
      ).catch(() => undefined);
    }
  },

  async clear() {
    cacheGeneration += 1;
    controllers.space?.abort();
    controllers.youtube?.abort();
    abortDeskSourceRetries('space');
    abortDeskSourceRetries('youtube');
    delete working.space;
    delete working.youtube;
    await Promise.all([hydrating.space, hydrating.youtube]);
    await queueFeedWrite(clearDeskSnapshots, { priority: 'critical' });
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
  idSet: ReadonlySet<string>;
  ready: boolean;
  error: string;
  load: () => Promise<void>;
  toggle: (story: Story) => Promise<void>;
  has: (id: string) => boolean;
  merge: (incoming: Story[]) => Promise<void>;
  replace: (next: Story[]) => Promise<void>;
};

const SAVED_MIGRATION_META_KEY = 'migrated:saved_stories';
let savedLoadJob: Promise<void> | undefined;

function toSavedEntries(items: Story[]) {
  const base = Date.now();
  return items.map((story, idx) => ({
    id: story.id,
    storyJson: JSON.stringify(story),
    // Preserve newest-first ordering in ORDER BY saved_at DESC
    savedAt: base - idx,
  }));
}

export const useSaved = create<SavedStore>((set, get) => ({
  items: [],
  idSet: new Set<string>(),
  ready: false,
  error: '',

  load() {
    if (get().ready) return Promise.resolve();
    savedLoadJob ??= (async () => {
      try {
        const rows = await readSavedStories();
        if (rows.length > 0) {
          const parsed: Story[] = [];
          for (const raw of rows) {
            try {
              const candidate: unknown = JSON.parse(raw);
              if (isStory(candidate)) parsed.push(candidate);
            } catch {
              // Skip malformed row
            }
          }
          set({ items: parsed, idSet: new Set(parsed.map((s) => s.id)), ready: true, error: '' });
          return;
        }

        // One-time seamless migration from legacy AsyncStorage array
        const migrated = await getMetaValue(SAVED_MIGRATION_META_KEY);
        if (migrated !== '1') {
          const raw = await AsyncStorage.getItem(SAVED_KEY);
          if (raw) {
            const parsed: unknown = JSON.parse(raw);
            if (Array.isArray(parsed)) {
              const valid = parsed.filter(isStory);
              set({ items: valid, idSet: new Set(valid.map((s) => s.id)), ready: true, error: '' });
              if (valid.length > 0) {
                await replaceSavedStories(toSavedEntries(valid));
              }
              await setMetaValue(SAVED_MIGRATION_META_KEY, '1');
              await AsyncStorage.removeItem(SAVED_KEY).catch(() => undefined);
              return;
            }
          }
          await setMetaValue(SAVED_MIGRATION_META_KEY, '1');
        }
        set({ ready: true, error: '' });
      } catch {
        set({ ready: true, error: 'Could not read saved stories.' });
      }
    })().finally(() => {
      savedLoadJob = undefined;
    });
    return savedLoadJob;
  },

  async toggle(story) {
    const previous = get().items;
    const previousSet = get().idSet;
    const exists = previousSet.has(story.id);
    const next = exists ? previous.filter((s) => s.id !== story.id) : [story, ...previous];
    const nextSet = new Set(previousSet);
    if (exists) nextSet.delete(story.id);
    else nextSet.add(story.id);

    set({ items: next, idSet: nextSet });
    try {
      if (exists) {
        await deleteSavedStory(story.id);
      } else {
        await upsertSavedStory(story.id, JSON.stringify(story), Date.now());
      }
    } catch (error) {
      set({ items: previous, idSet: previousSet });
      throw error;
    }
  },

  has(id) {
    return get().idSet.has(id);
  },

  async merge(incoming) {
    if (!incoming.length) return;
    const existing = get().items;
    const seen = get().idSet;
    const added = incoming.filter((s) => !seen.has(s.id));
    if (!added.length) return;
    const next = [...added, ...existing];
    set({ items: next, idSet: new Set(next.map((s) => s.id)) });
    await replaceSavedStories(toSavedEntries(next));
  },

  async replace(next) {
    set({ items: next, idSet: new Set(next.map((s) => s.id)) });
    await replaceSavedStories(toSavedEntries(next));
  },
}));
