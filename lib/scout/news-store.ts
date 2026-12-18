import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { recordDiagnostic } from './crash-log';
import {
  clearDeskSnapshots,
  deleteSavedStory,
  getMetaValue,
  pruneDeskSourcesNotIn,
  quarantineLegacyPayload,
  readDeskSnapshotsStrict,
  readSavedStoriesStrict,
  replaceSavedStories,
  setMetaValue,
  upsertDeskSnapshot,
  upsertDeskSnapshotsBatch,
  upsertSavedStory,
  writeDeskSnapshots,
  type DeskSnapshotWriteRow,
  type StoredSnapshotRow,
} from './db';
import { storySchema, type Story } from './feed';
import { retainDeskCache, type Snapshot, type SourceHealthStatus } from './feed-cache';
import { classifyFeedError, fetchAndParseFeed, type FeedOutcomeKind } from './network';
import { markStartupPhase, recordDeskRefresh, recordStartupDuration } from './perf-metrics';
import { useResearch } from './research-store';
import { effectiveDeskPriority, storagePool, waitForUiIdle, yieldCooperative } from './scheduler';
import { sources, type Desk, type Source } from './sources';
import { URL } from './urls';

const LEGACY_FEED_KEY = (desk: Desk) => `scout:feed:${desk}`;
const LEGACY_URL_KEY = (desk: Desk) => `scout:feed-urls:${desk}`;
const SAVED_KEY = 'scout:saved';
const MAX_STORIES_PER_SOURCE = 24;
const WORKER_COUNT = 8;
const COLD_FLUSH_INTERVAL_MS = 350;
const WARM_EARLY_FLUSH_MS = 2_500;

export type DeskState = {
  items: Story[];
  snapshots: Record<string, Snapshot>;
  updated?: number;
  pending: boolean;
  progress: number;
  hydrated: boolean;
  storageError?: string;
  retryingSources: string[];
};

const emptyDesk = (): DeskState => ({
  items: [],
  snapshots: {},
  updated: undefined,
  pending: false,
  progress: 0,
  hydrated: false,
  storageError: undefined,
  retryingSources: [],
});

const controllers: Partial<Record<Desk, AbortController>> = {};
const sourceRetryControllers = new Map<string, AbortController>();
const hydrating: Partial<Record<Desk, Promise<void>>> = {};
const deskStartJobs: Partial<Record<Desk, Promise<void>>> = {};
const working: Partial<Record<Desk, Record<string, Snapshot>>> = {};
const workingChanged: Partial<Record<Desk, Set<string>>> = {};
const hostQueues = new Map<string, Promise<unknown>[]>();
const hostPendingCount = new Map<string, number>();
const refreshGeneration: Record<Desk, number> = { space: 0, youtube: 0 };
const sourceWriteRevisions = new Map<string, number>();
let cacheGeneration = 0;

const MAX_SOURCE_WRITE_REVISIONS = 250;
let nextSourceWriteRevision = 0;
let evictedSourceWriteRevisionFloor = 0;

function getSourceWriteRevision(desk: Desk, sourceName: string): number {
  return sourceWriteRevisions.get(retryKey(desk, sourceName)) ?? evictedSourceWriteRevisionFloor;
}

function bumpSourceWriteRevision(desk: Desk, sourceName: string): number {
  const key = retryKey(desk, sourceName);
  const next = ++nextSourceWriteRevision;
  sourceWriteRevisions.delete(key);
  sourceWriteRevisions.set(key, next);
  if (sourceWriteRevisions.size > MAX_SOURCE_WRITE_REVISIONS) {
    const oldest = sourceWriteRevisions.entries().next().value;
    if (oldest && oldest[0] !== key) {
      evictedSourceWriteRevisionFloor = Math.max(evictedSourceWriteRevisionFloor, oldest[1]);
      sourceWriteRevisions.delete(oldest[0]);
    }
  }
  return next;
}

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

function writeRowFromSnapshot(desk: Desk, source: string, snap: Snapshot): DeskSnapshotWriteRow {
  return {
    desk,
    source,
    stories: snap.stories,
    updated: snap.updated ?? null,
    lastAttempt: snap.lastAttempt ?? null,
    latencyMs: snap.latencyMs ?? null,
    problem: snap.problem ?? null,
    resolvedUrl: snap.resolvedUrl ?? null,
    outcome: snap.outcome ?? null,
    httpStatus: snap.httpStatus ?? null,
    entriesParsed: snap.entriesParsed ?? null,
    relevantCount: snap.relevantCount ?? null,
    healthStatus: snap.healthStatus ?? null,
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
  const expectedSourceRevisions = new Map<string, number>();
  for (const source of changedSources) {
    const snap = snapshots[source];
    if (snap) {
      rowsToWrite.push(writeRowFromSnapshot(desk, source, snap));
      expectedSourceRevisions.set(source, getSourceWriteRevision(desk, source));
    }
  }

  const isStillCurrent = () =>
    cacheGeneration === expectedCacheGen && refreshGeneration[desk] === expectedRefreshGen;

  for (let i = 0; i < rowsToWrite.length; i += DB_PERSIST_BATCH_SIZE) {
    const batch = rowsToWrite.slice(i, i + DB_PERSIST_BATCH_SIZE);
    const batchIndex = Math.floor(i / DB_PERSIST_BATCH_SIZE);
    void queueFeedWrite(
      async () => {
        if (!isStillCurrent()) return;
        const currentBatch = batch.filter(
          (row) =>
            getSourceWriteRevision(desk, row.source) === expectedSourceRevisions.get(row.source),
        );
        if (currentBatch.length === 0) return;
        await upsertDeskSnapshotsBatch(desk, currentBatch);
      },
      { priority: 'low', dedupeKey: `feed:batch:${desk}:${expectedRefreshGen}:${batchIndex}` },
    ).catch((err: unknown) => {
      recordDiagnostic(
        'storage',
        `Failed to persist ${desk} feed batch ${batchIndex}`,
        err instanceof Error ? err.message : String(err),
      );
    });
  }

  void queueFeedWrite(
    async () => {
      if (!isStillCurrent()) return;
      await pruneDeskSourcesNotIn(desk, keepSources);
    },
    { priority: 'low', dedupeKey: `feed:prune:${desk}:${expectedRefreshGen}` },
  ).catch((err: unknown) => {
    recordDiagnostic(
      'storage',
      `Failed to prune stale ${desk} feed snapshots`,
      err instanceof Error ? err.message : String(err),
    );
  });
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

function makeAbortError(): Error {
  const err = new Error('Aborted');
  err.name = 'AbortError';
  return err;
}

function waitForPromiseOrAbort(promise: Promise<unknown>, signal?: AbortSignal): Promise<void> {
  if (!signal) return promise.then(() => undefined);
  if (signal.aborted) return Promise.reject(makeAbortError());
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => reject(makeAbortError());
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      () => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      },
      () => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      },
    );
  });
}

function hostConcurrencyLimit(host: string): number {
  if (
    host === 'www.youtube.com' ||
    host === 'youtube.com' ||
    host === 'news.google.com' ||
    host.endsWith('.google.com')
  ) {
    return 3;
  }
  return 2;
}

/**
 * Bound concurrent requests to the same hostname so parallel workers never
 * hammer one origin while still avoiding single-file serialization stalls.
 */
export async function withHostThrottle<T>(
  url: string,
  task: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted) throw makeAbortError();
  const host = hostOf(url);
  if (!host) return task();
  const limit = hostConcurrencyLimit(host);
  let lanes = hostQueues.get(host);
  if (!lanes) {
    lanes = Array.from({ length: limit }, () => Promise.resolve());
    hostQueues.set(host, lanes);
  }
  const slot = lanes.shift() ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = slot.then(() => gate);
  lanes.push(chained);
  hostPendingCount.set(host, (hostPendingCount.get(host) ?? 0) + 1);
  let slotSettled = false;
  const markSlotSettled = () => {
    slotSettled = true;
  };
  void slot.then(markSlotSettled, markSlotSettled);
  const cleanupLane = () => {
    release();
    const remaining = (hostPendingCount.get(host) ?? 1) - 1;
    if (remaining <= 0) {
      hostPendingCount.delete(host);
      hostQueues.delete(host);
    } else {
      hostPendingCount.set(host, remaining);
    }
  };
  try {
    await waitForPromiseOrAbort(slot, signal);
    if (signal?.aborted) throw makeAbortError();
    return await task();
  } finally {
    if (slotSettled) {
      cleanupLane();
    } else {
      // Wait for the preceding task on this lane before opening the gate so
      // aborting a queued waiter never lets a third caller run concurrently.
      void slot.then(cleanupLane, cleanupLane);
    }
  }
}

function interleaveByHost(items: Source[]): Source[] {
  const buckets = new Map<string, Source[]>();
  for (const item of items) {
    const host = item.feed ? hostOf(item.feed) || item.name : item.name;
    let bucket = buckets.get(host);
    if (!bucket) {
      bucket = [];
      buckets.set(host, bucket);
    }
    bucket.push(item);
  }
  const queues = Array.from(buckets.values());
  const interleaved: Source[] = [];
  let remaining = true;
  while (remaining) {
    remaining = false;
    for (const q of queues) {
      const next = q.shift();
      if (next) {
        interleaved.push(next);
        if (q.length > 0) remaining = true;
      }
    }
  }
  return interleaved;
}

function activeSourcesForDesk(desk: Desk) {
  const research = useResearch.getState();
  const disabledSet = new Set(research.disabledSources[desk] ?? []);
  const custom = research.customSources[desk] ?? [];
  const combined = [...sources[desk], ...custom];
  const configured = new Set(combined.map((src) => src.name));
  const prioritized: Source[] = combined
    .filter((src) => Boolean(src.feed) && !disabledSet.has(src.name))
    .sort((a, b) => (b.official ? 1 : 0) - (a.official ? 1 : 0));
  const active = interleaveByHost(prioritized);
  return { active, disabledSet, configured };
}

function retain(desk: Desk, snapshots: Record<string, Snapshot>) {
  const { configured, disabledSet } = activeSourcesForDesk(desk);
  return retainDeskCache(snapshots, configured, disabledSet);
}

function parseValidatedStories(items: unknown[]): { valid: Story[]; invalidCount: number } {
  const valid: Story[] = [];
  let invalidCount = 0;
  for (const item of items) {
    const parsed = storySchema.safeParse(item);
    if (parsed.success) {
      valid.push(parsed.data);
    } else {
      invalidCount += 1;
    }
  }
  return { valid, invalidCount };
}

function isFeedOutcomeKind(value: string | null | undefined): value is FeedOutcomeKind {
  return (
    value === 'ok' ||
    value === 'empty_feed' ||
    value === 'no_relevant_items' ||
    value === 'invalid_response' ||
    value === 'http_error' ||
    value === 'timeout' ||
    value === 'parse_error' ||
    value === 'cancelled'
  );
}

function isSourceHealthStatus(value: string | null | undefined): value is SourceHealthStatus {
  return (
    value === 'ok' ||
    value === 'stale' ||
    value === 'degraded' ||
    value === 'unavailable' ||
    value === 'reference'
  );
}

function snapshotsFromRows(
  desk: Desk,
  rows: StoredSnapshotRow[],
): {
  snapshots: Record<string, Snapshot>;
  updated?: number;
  corruptSources: { source: string; rawPayload?: string; corruptRows?: number }[];
} {
  const snapshotMap = new Map<string, Snapshot>();
  let latestUpdated: number | undefined;
  const corruptSources: { source: string; rawPayload?: string; corruptRows?: number }[] = [];
  for (const row of rows) {
    let stories: Story[] = [];
    if (row.corruptCount && row.corruptCount > 0) {
      corruptSources.push({ source: row.source, corruptRows: row.corruptCount });
    }
    try {
      const parsed: unknown = JSON.parse(row.payload);
      if (Array.isArray(parsed)) {
        const checked = parseValidatedStories(parsed);
        stories = checked.valid;
        if (checked.invalidCount > 0) {
          corruptSources.push({ source: row.source, corruptRows: checked.invalidCount });
        }
      } else {
        corruptSources.push({ source: row.source, rawPayload: row.payload });
        stories = [];
      }
    } catch {
      corruptSources.push({ source: row.source, rawPayload: row.payload });
      stories = [];
    }
    if (row.updated && (!latestUpdated || row.updated > latestUpdated)) {
      latestUpdated = row.updated;
    }
    const outcome = isFeedOutcomeKind(row.outcome) ? row.outcome : undefined;
    const healthStatus = isSourceHealthStatus(row.healthStatus) ? row.healthStatus : undefined;
    snapshotMap.set(row.source, {
      stories,
      updated: row.updated ?? undefined,
      lastAttempt: row.lastAttempt ?? undefined,
      problem: row.problem ?? undefined,
      latencyMs: row.latencyMs ?? undefined,
      resolvedUrl: row.resolvedUrl ?? undefined,
      outcome,
      httpStatus: row.httpStatus ?? undefined,
      entriesParsed: row.entriesParsed ?? undefined,
      relevantCount: row.relevantCount ?? undefined,
      healthStatus,
    });
  }
  const snapshots = Object.fromEntries(snapshotMap);
  for (const item of corruptSources) {
    recordDiagnostic(
      'storage',
      `Malformed cached feed payload for ${item.source} (${desk})`,
      item.corruptRows
        ? `Skipped ${item.corruptRows} corrupt story row(s); preserved valid sources.`
        : 'Preserved recoverable copy in quarantine.',
    );
    if (item.rawPayload) {
      void setMetaValue(`quarantine:feed:${desk}:${item.source}`, item.rawPayload).catch(
        () => undefined,
      );
    }
  }
  return { snapshots, updated: latestUpdated, corruptSources };
}

function rowsFromSnapshots(desk: Desk, snapshots: Record<string, Snapshot>): StoredSnapshotRow[] {
  return Object.entries(snapshots).map(([source, snap]) => ({
    desk,
    source,
    payload: JSON.stringify(snap.stories),
    updated: snap.updated ?? null,
    lastAttempt: snap.lastAttempt ?? null,
    latencyMs: snap.latencyMs ?? null,
    problem: snap.problem ?? null,
    resolvedUrl: snap.resolvedUrl ?? null,
    outcome: snap.outcome ?? null,
    httpStatus: snap.httpStatus ?? null,
    entriesParsed: snap.entriesParsed ?? null,
    relevantCount: snap.relevantCount ?? null,
    healthStatus: snap.healthStatus ?? null,
  }));
}

type NewsStore = {
  space: DeskState;
  youtube: DeskState;
  sessionBootstrapped: boolean;
  deskStarted: Record<Desk, boolean>;
  hydrate: (desk: Desk) => Promise<void>;
  hydrateCache: (desk: Desk) => Promise<void>;
  bootstrapSession: () => Promise<void>;
  ensureDeskStarted: (desk: Desk) => Promise<void>;
  refresh: (desk: Desk, force?: boolean) => Promise<void>;
  refreshSource: (desk: Desk, sourceName: string) => Promise<void>;
  clear: () => Promise<void>;
};

export const useNews = create<NewsStore>((set, get) => ({
  space: emptyDesk(),
  youtube: emptyDesk(),
  sessionBootstrapped: false,
  deskStarted: { space: false, youtube: false },

  hydrate(desk) {
    if (get()[desk].hydrated) return Promise.resolve();
    hydrating[desk] ??= get()
      .hydrateCache(desk)
      .finally(() => {
        delete hydrating[desk];
      });
    return hydrating[desk];
  },

  async hydrateCache(desk) {
    if (get()[desk].hydrated) return;
    try {
      const hydrateGen = cacheGeneration;
      const readStart = Date.now();
      const rowsRes = await readDeskSnapshotsStrict(desk);
      const readElapsed = Date.now() - readStart;
      if (desk === 'space') recordStartupDuration('spaceCacheReadMs', readElapsed);
      if (!rowsRes.ok) {
        const msg = rowsRes.error || `Could not read ${desk} feed cache from storage.`;
        recordDiagnostic('storage', `Feed cache read failed (${desk})`, msg);
        // Do NOT mark hydrated, do NOT treat as empty, do NOT delete legacy data.
        set((s) => ({
          [desk]: {
            ...s[desk],
            hydrated: false,
            storageError: msg,
          },
        }));
        return;
      }
      const rows = rowsRes.data;
      if (rows.length > 0) {
        const parseStart = Date.now();
        const { snapshots: raw, updated } = snapshotsFromRows(desk, rows);
        const researchReady = useResearch.getState().ready;
        const { items, snapshots } = researchReady
          ? retain(desk, raw)
          : (() => {
              const { configured, disabledSet } = activeSourcesForDesk(desk);
              const allowed = new Set([...configured, ...Object.keys(raw)]);
              return retainDeskCache(raw, allowed, disabledSet);
            })();
        const parseElapsed = Date.now() - parseStart;
        if (desk === 'space') recordStartupDuration('spaceJsonParseMs', parseElapsed);
        const retained = Object.entries(snapshots);
        if (
          researchReady &&
          (rows.length !== retained.length ||
            retained.some(([name, snap]) => snap.stories.length !== raw[name]?.stories.length))
        ) {
          void queueFeedWrite(async () => {
            if (cacheGeneration !== hydrateGen) return;
            await writeDeskSnapshots(desk, rowsFromSnapshots(desk, snapshots));
          }).catch(() => undefined);
        }
        set((s) => ({
          [desk]: {
            ...s[desk],
            snapshots: Object.keys(s[desk].snapshots).length ? s[desk].snapshots : snapshots,
            items: s[desk].items.length ? s[desk].items : items,
            updated: s[desk].updated ?? updated,
            hydrated: true,
            storageError: undefined,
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
        try {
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
            const snapshotMap = new Map<string, Snapshot>();
            for (const story of list) {
              const existing = snapshotMap.get(story.source);
              if (existing) existing.stories.push(story);
              else {
                snapshotMap.set(story.source, {
                  stories: [story],
                  updated: cached.updated,
                  resolvedUrl: Object.prototype.hasOwnProperty.call(legacyUrls, story.source)
                    ? legacyUrls[story.source]
                    : undefined,
                });
              }
            }
            snapshots = Object.fromEntries(snapshotMap);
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
                storageError: undefined,
              },
            }));
            const migrationGen = cacheGeneration;
            void queueFeedWrite(async () => {
              if (cacheGeneration !== migrationGen) return;
              await writeDeskSnapshots(desk, rowsFromSnapshots(desk, retained));
              await AsyncStorage.multiRemove([LEGACY_FEED_KEY(desk), LEGACY_URL_KEY(desk)]);
            }).catch(() => undefined);
            return;
          }
        } catch (legacyErr) {
          const legacyMsg =
            legacyErr instanceof Error ? legacyErr.message : 'Corrupt legacy feed cache';
          recordDiagnostic('storage', `Legacy feed migration skipped (${desk})`, legacyMsg);
          await quarantineLegacyPayload('legacy_async_feed', desk, legacyMsg, legacyFeedRaw).catch(
            () => undefined,
          );
          await AsyncStorage.multiRemove([LEGACY_FEED_KEY(desk), LEGACY_URL_KEY(desk)]).catch(
            () => undefined,
          );
        }
      }

      set((s) => ({
        [desk]: { ...s[desk], hydrated: true, storageError: undefined },
      }));
    } catch (err) {
      const msg = err instanceof Error ? err.message : `Could not read ${desk} feed cache.`;
      recordDiagnostic('storage', `Feed cache hydration error (${desk})`, msg);
      set((s) => ({
        [desk]: { ...s[desk], hydrated: false, storageError: msg },
      }));
    }
  },

  ensureDeskStarted(desk) {
    if (get().deskStarted[desk]) {
      return deskStartJobs[desk] ?? get().hydrate(desk);
    }
    set((s) => ({
      deskStarted: { ...s.deskStarted, [desk]: true },
    }));
    const generation = cacheGeneration;
    const job = (async () => {
      await get().hydrate(desk);
      if (generation !== cacheGeneration) return;
      await waitForUiIdle();
      if (generation !== cacheGeneration) return;
      await get().refresh(desk);
    })().finally(() => {
      if (deskStartJobs[desk] === job) {
        delete deskStartJobs[desk];
      }
    });
    deskStartJobs[desk] = job;
    return job;
  },

  async bootstrapSession() {
    if (get().sessionBootstrapped) return;
    set({
      sessionBootstrapped: true,
      deskStarted: { ...get().deskStarted, space: true },
    });

    const generation = cacheGeneration;
    // Stage 2: Hydrate ONLY Space cache first so the initial tab renders cached stories immediately
    // without blocking on YouTube cache or full Research hydration.
    await get().hydrate('space');
    if (generation !== cacheGeneration) return;

    // Allow the initial frame and top bar to paint and become interactive before background work.
    await waitForUiIdle();
    markStartupPhase('firstInteractive');
    if (generation !== cacheGeneration) return;

    // Stage 3: Load Research configuration in the background BEFORE refreshing Space so
    // disabled and custom sources are honored on the very first refresh.
    const researchStart = Date.now();
    await useResearch
      .getState()
      .load()
      .then(() => {
        recordStartupDuration('researchHydrationMs', Date.now() - researchStart);
      })
      .catch(() => undefined);
    if (generation !== cacheGeneration) return;

    const spaceStart = Date.now();
    await get().refresh('space');
    recordDeskRefresh('space', Date.now() - spaceStart);
    if (generation !== cacheGeneration) return;

    // Stage 4: Only after Space initial refresh settles, warm YouTube News in the background
    // (unless the user already opened the YouTube News tab and triggered ensureDeskStarted('youtube')).
    if (!get().deskStarted.youtube) {
      void get().ensureDeskStarted('youtube');
    }
  },

  async refresh(desk, force = false) {
    const generation = cacheGeneration;
    await get().hydrate(desk);
    if (generation !== cacheGeneration) return;

    // Never run a refresh over an unhydrated desk after a storage read error —
    // starting from empty in-memory snapshots would overwrite a still-valid persisted cache.
    const hydratedState = get()[desk];
    if (!hydratedState.hydrated && hydratedState.storageError) {
      set((s) => ({
        [desk]: {
          ...s[desk],
          pending: false,
          progress: 0,
        },
      }));
      return;
    }

    // Wait for Research source configuration before starting any feed refresh.
    if (!useResearch.getState().ready || useResearch.getState().storageError) {
      await useResearch.getState().load();
    }
    if (generation !== cacheGeneration) return;
    const researchState = useResearch.getState();
    if (!researchState.ready || researchState.storageError) {
      const msg =
        researchState.storageError || 'Could not load saved source configuration from storage.';
      recordDiagnostic(
        'storage',
        `Skipped ${desk} refresh: Research configuration unreadable`,
        msg,
      );
      set((s) => ({
        [desk]: {
          ...s[desk],
          pending: false,
          progress: 0,
          storageError: msg,
        },
      }));
      return;
    }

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
    workingChanged[desk] = changedSources;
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
    let warmEarlyFlushed = false;
    let dirty = false;
    let completed = 0;
    let lastReportedProgress = 0.08;
    const refreshStartedAt = Date.now();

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
      // When the desk already has warm stories on screen, avoid thrashing on every source,
      // but perform one early flush once most fast sources have returned so slow/dead sources
      // never hold fresh stories hostage.
      if (hasWarmCache || get()[desk].items.length > 0) {
        if (!warmEarlyFlushed && completed >= Math.ceil(totalSources * 0.5)) {
          const remainingMs = WARM_EARLY_FLUSH_MS - (Date.now() - refreshStartedAt);
          if (remainingMs <= 0) {
            if (flushTimer) {
              clearTimeout(flushTimer);
              flushTimer = undefined;
            }
            warmEarlyFlushed = true;
            flush(false);
          } else if (!flushTimer) {
            flushTimer = setTimeout(() => {
              flushTimer = undefined;
              if (!dirty || isStale() || warmEarlyFlushed) return;
              if (completed >= Math.ceil(totalSources * 0.5)) {
                warmEarlyFlushed = true;
                flush(false);
              }
            }, remainingMs);
          }
        }
        return;
      }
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
        const startSourceRev = getSourceWriteRevision(desk, src.name);
        try {
          const result = await withHostThrottle(
            targetUrl,
            () => fetchAndParseFeed(src, src.feed!, ctrl.signal, preferred, { priority, desk }),
            ctrl.signal,
          );
          if (isStale()) return;
          if (getSourceWriteRevision(desk, src.name) !== startSourceRev) {
            // A manual refreshSource completed for this source while the desk worker was in flight.
            continue;
          }
          const prev = snapshots[src.name];
          const nowTs = Date.now();
          if (result.stories.length === 0) {
            if (prev?.stories.length) {
              // Never overwrite previously good cached stories with an empty feed response.
              snapshots[src.name] = {
                ...prev,
                lastAttempt: nowTs,
                latencyMs: result.latencyMs,
                resolvedUrl: result.resolvedUrl,
                outcome: result.outcome,
                entriesParsed: result.entriesParsed,
                relevantCount: 0,
                healthStatus: 'stale',
                problem:
                  result.outcome === 'no_relevant_items'
                    ? undefined
                    : 'Feed returned no stories (showing cached)',
              };
            } else {
              snapshots[src.name] = {
                stories: [],
                updated: result.outcome === 'no_relevant_items' ? nowTs : prev?.updated,
                lastAttempt: nowTs,
                problem:
                  result.outcome === 'no_relevant_items' ? undefined : 'Feed returned no stories',
                latencyMs: result.latencyMs,
                resolvedUrl: result.resolvedUrl,
                outcome: result.outcome,
                entriesParsed: result.entriesParsed,
                relevantCount: 0,
                healthStatus: result.outcome === 'no_relevant_items' ? 'ok' : 'degraded',
              };
            }
          } else {
            const capped = result.stories.slice(0, MAX_STORIES_PER_SOURCE);
            snapshots[src.name] = {
              stories: capped,
              updated: nowTs,
              lastAttempt: nowTs,
              problem: undefined,
              latencyMs: result.latencyMs,
              resolvedUrl: result.resolvedUrl,
              outcome: 'ok',
              entriesParsed: result.entriesParsed,
              relevantCount: capped.length,
              healthStatus: 'ok',
            };
          }
          bumpSourceWriteRevision(desk, src.name);
          changedSources.add(src.name);
        } catch (error) {
          if (isStale()) return;
          if (getSourceWriteRevision(desk, src.name) !== startSourceRev) {
            continue;
          }
          const classified = classifyFeedError(error);
          if (src.official) {
            recordDiagnostic('feed', `${src.name} (${desk}): ${classified.problem}`, {
              level: 'warn',
            });
          }
          const prev = snapshots[src.name];
          const hasCached = Boolean(prev?.stories.length);
          snapshots[src.name] = {
            stories: prev?.stories ?? [],
            updated: prev?.updated,
            lastAttempt: Date.now(),
            problem: classified.problem,
            latencyMs: prev?.latencyMs,
            resolvedUrl: prev?.resolvedUrl,
            outcome: classified.outcome,
            httpStatus: classified.httpStatus,
            healthStatus: hasCached ? 'stale' : 'unavailable',
          };
          bumpSourceWriteRevision(desk, src.name);
          changedSources.add(src.name);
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
    try {
      await Promise.all(Array.from({ length: workerCount }, worker));
      if (isStale()) return;

      await waitForUiIdle(ctrl.signal);
      if (isStale()) return;

      flush(true);
      const retained = get()[desk].snapshots;
      // Persist only changed sources in short, interruptible SQLite mini-batches
      // so user actions (Save, Notes, Projects, Settings) never wait behind full desk rebuilds.
      scheduleIncrementalDeskPersist(desk, retained, changedSources, generation, myRefreshGen);
    } finally {
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = undefined;
      }
      if (working[desk] === snapshots) delete working[desk];
      if (workingChanged[desk] === changedSources) delete workingChanged[desk];
      if (controllers[desk] === ctrl) {
        controllers[desk] = undefined;
      }
    }
  },

  async refreshSource(desk, sourceName) {
    const generation = cacheGeneration;
    await get().hydrate(desk);
    if (generation !== cacheGeneration) return;

    if (!useResearch.getState().ready || useResearch.getState().storageError) {
      await useResearch.getState().load();
    }
    if (generation !== cacheGeneration) return;
    const research = useResearch.getState();
    if (!research.ready || research.storageError) {
      const msg =
        research.storageError || 'Could not load saved source configuration from storage.';
      recordDiagnostic(
        'storage',
        `Skipped ${sourceName} retry: Research configuration unreadable`,
        msg,
      );
      set((s) => ({
        [desk]: {
          ...s[desk],
          storageError: msg,
        },
      }));
      return;
    }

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
      const result = await withHostThrottle(
        src.feed,
        () =>
          fetchAndParseFeed(src, src.feed!, ctrl.signal, prev?.resolvedUrl, {
            priority: 'critical',
            desk,
          }),
        ctrl.signal,
      );
      if (isStale()) return;
      const nowTs = Date.now();
      if (result.stories.length === 0 && prev?.stories.length) {
        nextSnap = {
          ...prev,
          lastAttempt: nowTs,
          latencyMs: result.latencyMs,
          resolvedUrl: result.resolvedUrl,
          outcome: result.outcome,
          entriesParsed: result.entriesParsed,
          relevantCount: 0,
          healthStatus: 'stale',
          problem:
            result.outcome === 'no_relevant_items'
              ? undefined
              : 'Feed returned no stories (showing cached)',
        };
      } else {
        const capped = result.stories.slice(0, MAX_STORIES_PER_SOURCE);
        nextSnap = {
          stories: capped,
          updated:
            capped.length > 0 || result.outcome === 'no_relevant_items' ? nowTs : prev?.updated,
          lastAttempt: nowTs,
          problem:
            capped.length === 0 && result.outcome !== 'no_relevant_items'
              ? 'Feed returned no stories'
              : undefined,
          latencyMs: result.latencyMs,
          resolvedUrl: result.resolvedUrl,
          outcome: result.outcome,
          entriesParsed: result.entriesParsed,
          relevantCount: capped.length,
          healthStatus:
            capped.length > 0 || result.outcome === 'no_relevant_items' ? 'ok' : 'degraded',
        };
      }
    } catch (error) {
      if (isStale()) return;
      const classified = classifyFeedError(error);
      recordDiagnostic('feed', `${src.name} retry (${desk}): ${classified.problem}`, {
        level: 'warn',
      });
      const hasCached = Boolean(prev?.stories.length);
      nextSnap = {
        stories: prev?.stories ?? [],
        updated: prev?.updated,
        lastAttempt: Date.now(),
        problem: classified.problem,
        latencyMs: prev?.latencyMs,
        resolvedUrl: prev?.resolvedUrl,
        outcome: classified.outcome,
        httpStatus: classified.httpStatus,
        healthStatus: hasCached ? 'stale' : 'unavailable',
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
    const mySourceRev = bumpSourceWriteRevision(desk, sourceName);
    const pendingSnapshots = working[desk];
    const raw = pendingSnapshots ?? { ...get()[desk].snapshots, [sourceName]: nextSnap };
    if (pendingSnapshots) {
      pendingSnapshots[sourceName] = nextSnap;
      workingChanged[desk]?.add(sourceName);
    }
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
          if (
            generation !== cacheGeneration ||
            refreshGeneration[desk] !== myRefreshGen ||
            getSourceWriteRevision(desk, sourceName) !== mySourceRev
          ) {
            return;
          }
          await upsertDeskSnapshot(writeRow);
        },
        { priority: 'high', dedupeKey: `feed:upsert:${desk}:${sourceName}:${mySourceRev}` },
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
    delete workingChanged.space;
    delete workingChanged.youtube;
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
  ensureSaved: (story: Story) => Promise<void>;
  has: (id: string) => boolean;
  merge: (incoming: Story[]) => Promise<void>;
  replace: (next: Story[]) => Promise<void>;
};

const SAVED_MIGRATION_META_KEY = 'migrated:saved_stories';
const SAVED_CORRUPT_PRESERVATION_KEY = `${SAVED_KEY}:corrupt_backup`;
let savedLoadJob: Promise<void> | undefined;
let savedMutationQueue: Promise<unknown> = Promise.resolve();

function enqueueSavedMutation<T>(task: () => Promise<T>): Promise<T> {
  const next = savedMutationQueue.then(task, task);
  savedMutationQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

function toSavedEntries(items: Story[]) {
  const base = Date.now();
  return items.map((story, idx) => ({
    id: story.id,
    storyJson: JSON.stringify(story),
    // Preserve newest-first ordering in ORDER BY saved_at DESC
    savedAt: base - idx,
  }));
}

function dedupeStories(items: readonly Story[]): Story[] {
  const seen = new Set<string>();
  const out: Story[] = [];
  for (const s of items) {
    if (seen.has(s.id)) continue;
    seen.add(s.id);
    out.push(s);
  }
  return out;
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
        const res = await readSavedStoriesStrict();
        if (!res.ok) {
          set({ ready: false, error: res.error || 'Could not read saved stories.' });
          recordDiagnostic('storage', 'Saved stories read failed', res.error);
          return;
        }

        const rows = res.data;
        if (rows.length > 0) {
          const parsed: Story[] = [];
          const malformedRows: string[] = [];
          for (const raw of rows) {
            try {
              const candidate: unknown = JSON.parse(raw);
              const validated = storySchema.safeParse(candidate);
              if (validated.success) parsed.push(validated.data);
              else malformedRows.push(raw);
            } catch {
              malformedRows.push(raw);
            }
          }
          if (malformedRows.length > 0) {
            try {
              await AsyncStorage.setItem(
                SAVED_CORRUPT_PRESERVATION_KEY,
                JSON.stringify(malformedRows),
              );
            } catch (quarantineErr) {
              const reason =
                quarantineErr instanceof Error
                  ? quarantineErr.message
                  : 'Could not preserve malformed saved stories.';
              set({
                ready: false,
                error: `Detected ${malformedRows.length} malformed saved story row(s) and failed to quarantine them (${reason}). Aborting load to prevent data loss.`,
              });
              recordDiagnostic('storage', 'Saved stories quarantine failed', reason);
              return;
            }
            recordDiagnostic(
              'storage',
              `Quarantined ${malformedRows.length} malformed saved story row(s)`,
            );
          }
          const unique = dedupeStories(parsed);
          if (malformedRows.length > 0) {
            await storagePool
              .enqueue(() => replaceSavedStories(toSavedEntries(unique)), {
                priority: 'critical',
              })
              .catch(() => undefined);
          }
          set({ items: unique, idSet: new Set(unique.map((s) => s.id)), ready: true, error: '' });
          return;
        }

        // One-time safe migration from legacy AsyncStorage array
        const migrated = await getMetaValue(SAVED_MIGRATION_META_KEY);
        if (migrated !== '1') {
          const raw = await AsyncStorage.getItem(SAVED_KEY);
          if (raw) {
            try {
              const parsed: unknown = JSON.parse(raw);
              if (Array.isArray(parsed)) {
                const validStories: Story[] = [];
                const invalidStories: unknown[] = [];
                for (const item of parsed) {
                  const validated = storySchema.safeParse(item);
                  if (validated.success) validStories.push(validated.data);
                  else invalidStories.push(item);
                }
                const valid = dedupeStories(validStories);
                if (valid.length > 0) {
                  await storagePool.enqueue(() => replaceSavedStories(toSavedEntries(valid)), {
                    priority: 'critical',
                  });
                }
                if (invalidStories.length > 0) {
                  await AsyncStorage.setItem(
                    SAVED_CORRUPT_PRESERVATION_KEY,
                    JSON.stringify(invalidStories),
                  );
                  recordDiagnostic(
                    'storage',
                    `Preserved ${invalidStories.length} invalid legacy saved story entry(ies)`,
                  );
                }
                set({
                  items: valid,
                  idSet: new Set(valid.map((s) => s.id)),
                  ready: true,
                  error: '',
                });
                await setMetaValue(SAVED_MIGRATION_META_KEY, '1');
                await AsyncStorage.removeItem(SAVED_KEY).catch(() => undefined);
                return;
              }
            } catch {
              await AsyncStorage.setItem(SAVED_CORRUPT_PRESERVATION_KEY, raw).catch(
                () => undefined,
              );
              recordDiagnostic(
                'storage',
                'Legacy saved stories payload invalid; preserved raw copy',
              );
            }
          }
          await setMetaValue(SAVED_MIGRATION_META_KEY, '1');
        }
        set({ ready: true, error: '' });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not read saved stories.';
        set({ ready: false, error: msg });
        recordDiagnostic('storage', 'Unexpected error loading saved stories', msg);
      }
    })().finally(() => {
      savedLoadJob = undefined;
    });
    return savedLoadJob;
  },

  toggle(story) {
    return enqueueSavedMutation(async () => {
      if (!get().ready) {
        await get().load();
        if (!get().ready) {
          throw new Error(get().error || 'Could not load saved stories before saving.');
        }
      }

      const currentItems = get().items;
      const currentSet = get().idSet;
      const exists = currentSet.has(story.id);
      const next = exists
        ? currentItems.filter((s) => s.id !== story.id)
        : [story, ...currentItems];
      const nextSet = new Set(currentSet);
      if (exists) nextSet.delete(story.id);
      else nextSet.add(story.id);

      set({ items: next, idSet: nextSet, error: '' });
      try {
        await storagePool.enqueue(
          () =>
            exists
              ? deleteSavedStory(story.id)
              : upsertSavedStory(story.id, JSON.stringify(story), Date.now()),
          { priority: 'critical' },
        );
      } catch (err) {
        // Roll back ONLY this story's mutation without clobbering other state
        const latestItems = get().items;
        const rolledBack = exists
          ? latestItems.some((s) => s.id === story.id)
            ? latestItems
            : [story, ...latestItems]
          : latestItems.filter((s) => s.id !== story.id);
        const msg = err instanceof Error ? err.message : 'Could not update saved stories.';
        set({
          items: rolledBack,
          idSet: new Set(rolledBack.map((s) => s.id)),
          error: msg,
        });
        recordDiagnostic('storage', 'Saved story toggle failed', msg);
        throw err;
      }
    });
  },

  ensureSaved(story) {
    return enqueueSavedMutation(async () => {
      if (!get().ready) {
        await get().load();
        if (!get().ready) {
          throw new Error(get().error || 'Could not load saved stories before saving.');
        }
      }

      const currentItems = get().items;
      const currentSet = get().idSet;
      if (currentSet.has(story.id)) return;

      const next = [story, ...currentItems];
      const nextSet = new Set(currentSet);
      nextSet.add(story.id);
      set({ items: next, idSet: nextSet, error: '' });
      try {
        await storagePool.enqueue(
          () => upsertSavedStory(story.id, JSON.stringify(story), Date.now()),
          { priority: 'critical' },
        );
      } catch (err) {
        const latestItems = get().items.filter((s) => s.id !== story.id);
        const msg = err instanceof Error ? err.message : 'Could not update saved stories.';
        set({
          items: latestItems,
          idSet: new Set(latestItems.map((s) => s.id)),
          error: msg,
        });
        recordDiagnostic('storage', 'Saved story ensureSaved failed', msg);
        throw err;
      }
    });
  },

  has(id) {
    return get().idSet.has(id);
  },

  merge(incoming) {
    if (!incoming.length) return Promise.resolve();
    return enqueueSavedMutation(async () => {
      if (!get().ready) {
        await get().load();
        if (!get().ready) {
          throw new Error(get().error || 'Could not load saved stories before merging.');
        }
      }
      const existing = get().items;
      const seen = new Set(get().idSet);
      const added: Story[] = [];
      for (const s of incoming) {
        if (seen.has(s.id)) continue;
        seen.add(s.id);
        added.push(s);
      }
      if (!added.length) return;
      const next = [...added, ...existing];
      try {
        await storagePool.enqueue(() => replaceSavedStories(toSavedEntries(next)), {
          priority: 'critical',
        });
        set({ items: next, idSet: new Set(next.map((s) => s.id)), error: '' });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not merge saved stories.';
        set({ error: msg });
        recordDiagnostic('storage', 'Saved stories merge failed', msg);
        throw err;
      }
    });
  },

  replace(next) {
    return enqueueSavedMutation(async () => {
      if (!get().ready || get().error) {
        await get().load();
      }
      const current = get();
      if (!current.ready || current.error) {
        const detail = current.error || 'Saved stories storage is not ready.';
        recordDiagnostic('storage', 'Saved stories replace aborted: storage unreadable', detail);
        throw new Error(`Cannot replace saved stories while storage is unreadable: ${detail}`);
      }
      const unique = dedupeStories(next);
      try {
        await storagePool.enqueue(() => replaceSavedStories(toSavedEntries(unique)), {
          priority: 'critical',
        });
        set({ items: unique, idSet: new Set(unique.map((s) => s.id)), ready: true, error: '' });
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not replace saved stories.';
        set({ error: msg });
        recordDiagnostic('storage', 'Saved stories replace failed', msg);
        throw err;
      }
    });
  },
}));
