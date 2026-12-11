import AsyncStorage from '@react-native-async-storage/async-storage';
import type { Desk } from './sources';
import {
  DB_SCHEMA_VERSION,
  utf16ByteSize,
  type CachedArticleRow,
  type CachedTranslationRow,
  type CrashLogEntry,
  type DbPruneResult,
  type DbReadResult,
  type DbStorageStats,
  type DeskSnapshotWriteRow,
  type ResearchSectionKey,
  type StoredSnapshotRow,
  type TranslationKind,
} from './db-types';
import { createAppendOnlyQuarantineStore, createWebSavedStoriesStore, SAVED_ROWS_KEY } from './web-saved-stories';

export type {
  CachedArticleRow,
  CachedTranslationRow,
  CrashLogEntry,
  DbPruneResult,
  DbReadResult,
  DbStorageStats,
  DeskSnapshotWriteRow,
  ResearchSectionKey,
  SavedStoryEntry,
  StoredSnapshotRow,
  TranslationKind,
} from './db-types';

const FEED_ROWS_KEY = (desk: Desk) => `scout:db:feed:${desk}`;
const RESEARCH_SECTION_KEY = (section: ResearchSectionKey) => `scout:db:research:${section}`;
const ARTICLE_ROW_KEY = (storyId: string) => `scout:db:article:${storyId}`;
const ARTICLE_PREFIX = 'scout:db:article:';
const TRANSLATION_ROW_KEY = (kind: TranslationKind, itemId: string) =>
  `scout:db:tr:${kind}:${itemId}`;
const TRANSLATION_KIND_PREFIX = (kind: TranslationKind) => `scout:db:tr:${kind}:`;
const TRANSLATION_ANY_PREFIX = 'scout:db:tr:';
const RESEARCH_ANY_PREFIX = 'scout:db:research:';
const META_KEY = (key: string) => `scout:db:meta:${key}`;
const CRASH_LOGS_KEY = 'scout:db:crash_logs';
const MAX_CRASH_LOGS = 50;

const ALL_RESEARCH_SECTIONS: readonly ResearchSectionKey[] = [
  'sources',
  'watchlist',
  'search',
  'saved_videos',
  'annotations',
  'projects',
  'glossary',
  'timestamp_notes',
  'settings',
];

export const storageEngine: 'sqlite' | 'async-storage' = 'async-storage';
export const schemaVersion = DB_SCHEMA_VERSION;

// Serialize read-modify-write operations per logical namespace so concurrent updates never race.
const writeQueues = new Map<string, Promise<unknown>>();

function enqueueWrite<T>(namespace: string, task: () => Promise<T>): Promise<T> {
  const prev = writeQueues.get(namespace) ?? Promise.resolve();
  const next = prev.then(task, task);
  const cleanup = next.then(
    () => undefined,
    () => undefined,
  );
  writeQueues.set(namespace, cleanup);
  void cleanup.finally(() => {
    if (writeQueues.get(namespace) === cleanup) {
      writeQueues.delete(namespace);
    }
  });
  return next;
}

function isStoredSnapshotRow(value: unknown): value is StoredSnapshotRow {
  if (!value || typeof value !== 'object') return false;
  return (
    'desk' in value &&
    (value.desk === 'space' || value.desk === 'youtube') &&
    'source' in value &&
    typeof value.source === 'string' &&
    'payload' in value &&
    typeof value.payload === 'string'
  );
}

function isCrashLogEntry(value: unknown): value is CrashLogEntry {
  if (!value || typeof value !== 'object') return false;
  return (
    'id' in value &&
    typeof value.id === 'string' &&
    'level' in value &&
    (value.level === 'error' || value.level === 'warn') &&
    'category' in value &&
    (value.category === 'crash' ||
      value.category === 'feed' ||
      value.category === 'image' ||
      value.category === 'storage' ||
      value.category === 'runtime' ||
      value.category === 'notifications') &&
    'message' in value &&
    typeof value.message === 'string' &&
    'createdAt' in value &&
    typeof value.createdAt === 'number'
  );
}

// ---------------------------------------------------------------------------
// Feed Snapshots
// ---------------------------------------------------------------------------

const asyncStorageAdapter = {
  getItem: (key: string) => AsyncStorage.getItem(key),
  setItem: (key: string, value: string) => AsyncStorage.setItem(key, value),
  getAllKeys: () => AsyncStorage.getAllKeys(),
};

const FEED_QUARANTINE_KEY = (desk: Desk) => `scout:db:quarantine:feeds:${desk}`;
const feedQuarantineStores = {
  space: createAppendOnlyQuarantineStore(asyncStorageAdapter, FEED_QUARANTINE_KEY('space')),
  youtube: createAppendOnlyQuarantineStore(asyncStorageAdapter, FEED_QUARANTINE_KEY('youtube')),
};

export async function readDeskSnapshotsStrict(desk: Desk): Promise<DbReadResult<StoredSnapshotRow[]>> {
  try {
    const raw = await AsyncStorage.getItem(FEED_ROWS_KEY(desk));
    if (raw === null) return { ok: true, data: [] };
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      const q = await feedQuarantineStores[desk].preserveRaw(raw);
      return {
        ok: false,
        error: q.ok
          ? `Feed cache payload for ${desk} is malformed JSON. Raw payload preserved under ${q.key}.`
          : `Feed cache payload for ${desk} is malformed JSON and quarantine preservation failed (${q.error}).`,
      };
    }
    if (!Array.isArray(parsed)) {
      const q = await feedQuarantineStores[desk].preserveRaw(raw);
      return {
        ok: false,
        error: q.ok
          ? `Feed cache payload for ${desk} is corrupted. Raw payload preserved under ${q.key}.`
          : `Feed cache payload for ${desk} is corrupted and quarantine preservation failed (${q.error}).`,
      };
    }
    const valid = parsed.filter(isStoredSnapshotRow);
    const invalidCount = parsed.length - valid.length;
    if (invalidCount > 0) {
      const q = await feedQuarantineStores[desk].preserveRaw(raw);
      if (!q.ok) {
        return {
          ok: false,
          error: `Feed cache has ${invalidCount} malformed row(s) and quarantine preservation failed (${q.error}). Aborting to prevent data loss.`,
        };
      }
      return {
        ok: true,
        data: valid,
        partialCorruption: { invalidCount, quarantinedKey: q.key },
      };
    }
    return { ok: true, data: valid };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : `Could not read ${desk} feed cache.`,
    };
  }
}

export async function readDeskSnapshots(desk: Desk): Promise<StoredSnapshotRow[]> {
  const res = await readDeskSnapshotsStrict(desk);
  if (!res.ok) throw new Error(res.error);
  return res.data;
}

export function writeDeskSnapshots(desk: Desk, rows: StoredSnapshotRow[]): Promise<void> {
  return enqueueWrite(FEED_ROWS_KEY(desk), async () => {
    const existing = await readDeskSnapshotsStrict(desk);
    if (!existing.ok) throw new Error(existing.error);
    await AsyncStorage.setItem(FEED_ROWS_KEY(desk), JSON.stringify(rows));
  });
}

function toStoredRow(row: StoredSnapshotRow | DeskSnapshotWriteRow): StoredSnapshotRow {
  if ('stories' in row) {
    return {
      desk: row.desk,
      source: row.source,
      payload: JSON.stringify(row.stories),
      updated: row.updated,
      lastAttempt: row.lastAttempt ?? null,
      latencyMs: row.latencyMs,
      problem: row.problem,
      resolvedUrl: row.resolvedUrl,
      outcome: row.outcome ?? null,
      httpStatus: row.httpStatus ?? null,
      entriesParsed: row.entriesParsed ?? null,
      relevantCount: row.relevantCount ?? null,
      healthStatus: row.healthStatus ?? null,
    };
  }
  return row;
}

export function upsertDeskSnapshot(row: StoredSnapshotRow | DeskSnapshotWriteRow): Promise<void> {
  return enqueueWrite(FEED_ROWS_KEY(row.desk), async () => {
    const existingRes = await readDeskSnapshotsStrict(row.desk);
    if (!existingRes.ok) {
      throw new Error(existingRes.error);
    }
    const next = existingRes.data.filter((item) => item.source !== row.source);
    next.push(toStoredRow(row));
    await AsyncStorage.setItem(FEED_ROWS_KEY(row.desk), JSON.stringify(next));
  });
}

export function upsertDeskSnapshotsBatch(
  desk: Desk,
  changedRows: readonly DeskSnapshotWriteRow[],
): Promise<void> {
  if (!changedRows.length) return Promise.resolve();
  return enqueueWrite(FEED_ROWS_KEY(desk), async () => {
    const existingRes = await readDeskSnapshotsStrict(desk);
    if (!existingRes.ok) {
      throw new Error(existingRes.error);
    }
    const bySource = new Map<string, StoredSnapshotRow>();
    for (const item of existingRes.data) bySource.set(item.source, item);
    for (const row of changedRows) bySource.set(row.source, toStoredRow(row));
    await AsyncStorage.setItem(FEED_ROWS_KEY(desk), JSON.stringify(Array.from(bySource.values())));
  });
}

export function pruneDeskSourcesNotIn(
  desk: Desk,
  keepSources: readonly string[],
): Promise<void> {
  return enqueueWrite(FEED_ROWS_KEY(desk), async () => {
    const existingRes = await readDeskSnapshotsStrict(desk);
    if (!existingRes.ok) throw new Error(existingRes.error);
    const keepSet = new Set(keepSources);
    const next = existingRes.data.filter((item) => keepSet.has(item.source));
    if (next.length !== existingRes.data.length) {
      await AsyncStorage.setItem(FEED_ROWS_KEY(desk), JSON.stringify(next));
    }
  });
}

export function clearDeskSnapshots(): Promise<void> {
  return enqueueWrite(FEED_ROWS_KEY('space'), () =>
    enqueueWrite(FEED_ROWS_KEY('youtube'), () =>
      AsyncStorage.multiRemove([FEED_ROWS_KEY('space'), FEED_ROWS_KEY('youtube')]),
    ),
  );
}

export async function getFeedStorageBytes(): Promise<number> {
  const pairs = await AsyncStorage.multiGet([FEED_ROWS_KEY('space'), FEED_ROWS_KEY('youtube')]);
  return pairs.reduce((sum, [, value]) => sum + (value ? utf16ByteSize(value) : 0), 0);
}

// ---------------------------------------------------------------------------
// Saved Stories
// ---------------------------------------------------------------------------

const LIBRARY_PERSISTENCE_NAMESPACE = 'library:persistence';

const webSavedStoriesStore = createWebSavedStoriesStore(
  asyncStorageAdapter,
  (task) => enqueueWrite(LIBRARY_PERSISTENCE_NAMESPACE, task),
);

export const readSavedStoriesStrict = webSavedStoriesStore.readSavedStoriesStrict;

const researchQuarantineStores = new Map<
  string,
  ReturnType<typeof createAppendOnlyQuarantineStore>
>();

function getResearchQuarantineStore(section: string) {
  let store = researchQuarantineStores.get(section);
  if (!store) {
    store = createAppendOnlyQuarantineStore(
      asyncStorageAdapter,
      `scout:db:quarantine:research:${section}`,
    );
    researchQuarantineStores.set(section, store);
  }
  return store;
}

export async function quarantineResearchSectionPayload(section: string, raw: string): Promise<void> {
  const result = await getResearchQuarantineStore(section).preserveRaw(raw);
  if (!result.ok) throw new Error(result.error);
}

export async function quarantineFeedPayload(
  desk: Desk,
  _source: string,
  raw: string,
): Promise<void> {
  const result = await feedQuarantineStores[desk].preserveRaw(raw);
  if (!result.ok) throw new Error(result.error);
}

export async function quarantineSavedStoriesPayload(raw: string): Promise<void> {
  const result = await webSavedStoriesStore.preserveRawPayload(raw);
  if (!result.ok) throw new Error(result.error);
}

export async function readSavedStories(): Promise<string[]> {
  const result = await readSavedStoriesStrict();
  if (!result.ok) throw new Error(result.error);
  return result.data;
}

export const upsertSavedStory = webSavedStoriesStore.upsertSavedStory;
export const deleteSavedStory = webSavedStoriesStore.deleteSavedStory;
export const replaceSavedStories = webSavedStoriesStore.replaceSavedStories;

// ---------------------------------------------------------------------------
// Research Library Sections
// ---------------------------------------------------------------------------

export async function readAllResearchSectionsStrict(): Promise<
  DbReadResult<Partial<Record<ResearchSectionKey, string>>>
> {
  try {
    const keys = ALL_RESEARCH_SECTIONS.map(RESEARCH_SECTION_KEY);
    const pairs = await AsyncStorage.multiGet(keys);
    const out: Partial<Record<ResearchSectionKey, string>> = {};
    for (let i = 0; i < ALL_RESEARCH_SECTIONS.length; i++) {
      const value = pairs[i]?.[1];
      if (typeof value === 'string') {
        out[ALL_RESEARCH_SECTIONS[i]] = value;
      }
    }
    return { ok: true, data: out };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not read research library.',
    };
  }
}

export async function readAllResearchSections(): Promise<Partial<Record<ResearchSectionKey, string>>> {
  const res = await readAllResearchSectionsStrict();
  if (!res.ok) throw new Error(res.error);
  return res.data;
}

export function writeResearchSections(
  entries: Partial<Record<ResearchSectionKey, string>>,
): Promise<void> {
  const pairs: [string, string][] = [];
  for (const section of ALL_RESEARCH_SECTIONS) {
    const payload = entries[section];
    if (typeof payload === 'string') {
      pairs.push([RESEARCH_SECTION_KEY(section), payload]);
    }
  }
  if (!pairs.length) return Promise.resolve();
  return enqueueWrite(LIBRARY_PERSISTENCE_NAMESPACE, () => AsyncStorage.multiSet(pairs));
}

// ---------------------------------------------------------------------------
// Articles Cache
// ---------------------------------------------------------------------------

export async function readCachedArticle(storyId: string): Promise<CachedArticleRow | null> {
  const raw = await AsyncStorage.getItem(ARTICLE_ROW_KEY(storyId));
  if (raw === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`Cached article ${storyId} is malformed JSON; legacy migration was not attempted.`);
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error(`Cached article ${storyId} is malformed; legacy migration was not attempted.`);
  }
  const candidate = parsed as Partial<CachedArticleRow>;
  if (
    typeof candidate.storyId !== 'string' ||
    typeof candidate.title !== 'string' ||
    typeof candidate.paragraphsJson !== 'string' ||
    typeof candidate.url !== 'string' ||
    typeof candidate.fetchedAt !== 'number'
  ) {
    throw new Error(`Cached article ${storyId} has an invalid record shape; legacy migration was not attempted.`);
  }
  return {
    storyId: candidate.storyId,
    title: candidate.title,
    paragraphsJson: candidate.paragraphsJson,
    url: candidate.url,
    fetchedAt: candidate.fetchedAt,
  };
}

export function writeCachedArticle(row: CachedArticleRow): Promise<void> {
  return enqueueWrite(ARTICLE_ROW_KEY(row.storyId), () =>
    AsyncStorage.setItem(ARTICLE_ROW_KEY(row.storyId), JSON.stringify(row)),
  );
}

export async function pruneCachedArticles(
  protectedIds: ReadonlySet<string>,
  options: { maxUnprotected: number; maxAgeMs: number; aggressive: boolean },
): Promise<DbPruneResult> {
  try {
    const allKeys = await AsyncStorage.getAllKeys();
    const articleKeys = allKeys.filter((k) => k.startsWith(ARTICLE_PREFIX));
    if (!articleKeys.length) return { removedCount: 0, freedBytes: 0 };

    const pairs = await AsyncStorage.multiGet(articleKeys);
    const now = Date.now();
    const parsed = pairs.map(([key, raw]) => {
      const storyId = key.slice(ARTICLE_PREFIX.length);
      let fetchedAt = 0;
      if (raw) {
        try {
          const obj: unknown = JSON.parse(raw);
          if (obj && typeof obj === 'object' && 'fetchedAt' in obj && typeof obj.fetchedAt === 'number') {
            fetchedAt = obj.fetchedAt;
          }
        } catch {
          fetchedAt = 0;
        }
      }
      return { key, storyId, fetchedAt, size: raw ? utf16ByteSize(raw) : 0, raw: raw ?? null };
    });

    parsed.sort((a, b) => b.fetchedAt - a.fetchedAt);
    const toRemove: { key: string; fetchedAt: number; size: number; raw: string | null }[] = [];
    let unprotectedSeen = 0;

    for (const item of parsed) {
      if (protectedIds.has(item.storyId)) continue;
      const expired = item.fetchedAt > 0 && now - item.fetchedAt > options.maxAgeMs;
      if (options.aggressive || unprotectedSeen >= options.maxUnprotected || expired) {
        toRemove.push({ key: item.key, fetchedAt: item.fetchedAt, size: item.size, raw: item.raw });
      } else {
        unprotectedSeen += 1;
      }
    }

    let removedCount = 0;
    let freedBytes = 0;
    for (const candidate of toRemove) {
      await enqueueWrite(candidate.key, async () => {
        const currentRaw = await AsyncStorage.getItem(candidate.key);
        if (!currentRaw) return;
        let currentFetchedAt = 0;
        try {
          const obj: unknown = JSON.parse(currentRaw);
          if (obj && typeof obj === 'object' && 'fetchedAt' in obj && typeof obj.fetchedAt === 'number') {
            currentFetchedAt = obj.fetchedAt;
          }
        } catch {
          currentFetchedAt = 0;
        }
        // Skip removal if a concurrent write refreshed this entry after candidate selection (even within the same ms).
        if (
          currentFetchedAt > candidate.fetchedAt ||
          (candidate.raw !== null && currentRaw !== candidate.raw)
        ) {
          return;
        }
        await AsyncStorage.removeItem(candidate.key);
        removedCount += 1;
        freedBytes += candidate.size;
      });
    }
    return { removedCount, freedBytes };
  } catch (error) {
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Translations Cache
// ---------------------------------------------------------------------------

export async function readCachedTranslation(
  kind: TranslationKind,
  itemId: string,
): Promise<CachedTranslationRow | null> {
  const raw = await AsyncStorage.getItem(TRANSLATION_ROW_KEY(kind, itemId));
  if (raw === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`Cached translation ${kind}/${itemId} is malformed JSON.`);
  }
  if (!parsed || typeof parsed !== 'object') {
    throw new Error(`Cached translation ${kind}/${itemId} is malformed.`);
  }
  const candidate = parsed as Partial<CachedTranslationRow>;
  if (
    typeof candidate.itemId !== 'string' ||
    typeof candidate.fingerprint !== 'string' ||
    typeof candidate.payloadJson !== 'string' ||
    typeof candidate.updatedAt !== 'number'
  ) {
    throw new Error(`Cached translation ${kind}/${itemId} has an invalid record shape.`);
  }
  return {
    kind,
    itemId,
    fingerprint: candidate.fingerprint,
    payloadJson: candidate.payloadJson,
    updatedAt: candidate.updatedAt,
  };
}

export function writeCachedTranslation(row: CachedTranslationRow): Promise<void> {
  return enqueueWrite(TRANSLATION_ANY_PREFIX, () =>
    AsyncStorage.setItem(TRANSLATION_ROW_KEY(row.kind, row.itemId), JSON.stringify(row)),
  );
}

export function clearCachedTranslations(
  protectedStoryIds: ReadonlySet<string>,
): Promise<void> {
  return enqueueWrite(TRANSLATION_ANY_PREFIX, async () => {
    const allKeys = await AsyncStorage.getAllKeys();
    const storyPrefix = TRANSLATION_KIND_PREFIX('story');
    const toRemove = allKeys.filter((key) => {
      if (!key.startsWith(TRANSLATION_ANY_PREFIX)) return false;
      if (key.startsWith(storyPrefix)) {
        const id = key.slice(storyPrefix.length);
        return !protectedStoryIds.has(id);
      }
      return true;
    });
    if (toRemove.length > 0) {
      await AsyncStorage.multiRemove(toRemove);
    }
  });
}

export async function pruneCachedTranslations(
  kind: TranslationKind,
  protectedIds: ReadonlySet<string>,
  options: { maxUnprotected: number; aggressive: boolean },
): Promise<DbPruneResult> {
  try {
    const prefix = TRANSLATION_KIND_PREFIX(kind);
    const allKeys = await AsyncStorage.getAllKeys();
    const matching = allKeys.filter((k) => k.startsWith(prefix));
    if (!matching.length) return { removedCount: 0, freedBytes: 0 };

    const pairs = await AsyncStorage.multiGet(matching);
    const parsed = pairs.map(([key, raw]) => {
      const itemId = key.slice(prefix.length);
      let updatedAt = 0;
      if (raw) {
        try {
          const obj: unknown = JSON.parse(raw);
          if (obj && typeof obj === 'object' && 'updatedAt' in obj && typeof obj.updatedAt === 'number') {
            updatedAt = obj.updatedAt;
          }
        } catch {
          updatedAt = 0;
        }
      }
      return { key, itemId, updatedAt, size: raw ? utf16ByteSize(raw) : 0, raw: raw ?? null };
    });

    parsed.sort((a, b) => b.updatedAt - a.updatedAt);
    const toRemove: { key: string; updatedAt: number; size: number; raw: string | null }[] = [];
    let unprotectedSeen = 0;

    for (const item of parsed) {
      if (protectedIds.has(item.itemId)) continue;
      if (options.aggressive || unprotectedSeen >= options.maxUnprotected) {
        toRemove.push({ key: item.key, updatedAt: item.updatedAt, size: item.size, raw: item.raw });
      } else {
        unprotectedSeen += 1;
      }
    }

    let removedCount = 0;
    let freedBytes = 0;
    for (const candidate of toRemove) {
      await enqueueWrite(TRANSLATION_ANY_PREFIX, async () => {
        const currentRaw = await AsyncStorage.getItem(candidate.key);
        if (!currentRaw) return;
        let currentUpdatedAt = 0;
        try {
          const obj: unknown = JSON.parse(currentRaw);
          if (obj && typeof obj === 'object' && 'updatedAt' in obj && typeof obj.updatedAt === 'number') {
            currentUpdatedAt = obj.updatedAt;
          }
        } catch {
          currentUpdatedAt = 0;
        }
        // Skip removal if a concurrent write refreshed this entry after candidate selection (even within the same ms).
        if (
          currentUpdatedAt > candidate.updatedAt ||
          (candidate.raw !== null && currentRaw !== candidate.raw)
        ) {
          return;
        }
        await AsyncStorage.removeItem(candidate.key);
        removedCount += 1;
        freedBytes += candidate.size;
      });
    }
    return { removedCount, freedBytes };
  } catch (error) {
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Metadata, Storage Stats & Optimization
// ---------------------------------------------------------------------------

export async function getMetaValueStrict(key: string): Promise<DbReadResult<string | null>> {
  try {
    const value = await AsyncStorage.getItem(META_KEY(key));
    return { ok: true, data: value };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : `Could not read metadata key ${key}.`,
    };
  }
}

export async function getMetaValue(key: string): Promise<string | null> {
  const res = await getMetaValueStrict(key);
  if (!res.ok) throw new Error(res.error);
  return res.data;
}

export async function setMetaValueStrict(key: string, value: string): Promise<void> {
  await AsyncStorage.setItem(META_KEY(key), value);
}

export async function setMetaValue(key: string, value: string): Promise<void> {
  await setMetaValueStrict(key, value);
}

export async function getDbStorageStatsStrict(): Promise<DbReadResult<DbStorageStats>> {
  try {
    const allKeys = await AsyncStorage.getAllKeys();
    const dbKeys = allKeys.filter((k) => k.startsWith('scout:db:'));
    if (!dbKeys.length) {
      return {
        ok: true,
        data: {
          feedBytes: 0,
          articleBytes: 0,
          articleCount: 0,
          translationBytes: 0,
          translationCount: 0,
          libraryBytes: 0,
        },
      };
    }

    let feedBytes = 0;
    let articleBytes = 0;
    let articleCount = 0;
    let translationBytes = 0;
    let translationCount = 0;
    let libraryBytes = 0;

    const chunkSize = 60;
    for (let i = 0; i < dbKeys.length; i += chunkSize) {
      const pairs = await AsyncStorage.multiGet(dbKeys.slice(i, i + chunkSize));
      for (const [key, value] of pairs) {
        const size = value ? utf16ByteSize(value) : 0;
        if (key === FEED_ROWS_KEY('space') || key === FEED_ROWS_KEY('youtube')) {
          feedBytes += size;
        } else if (key.startsWith(ARTICLE_PREFIX)) {
          articleBytes += size;
          articleCount += 1;
        } else if (key.startsWith(TRANSLATION_ANY_PREFIX)) {
          translationBytes += size;
          translationCount += 1;
        } else if (key === SAVED_ROWS_KEY || key.startsWith(RESEARCH_ANY_PREFIX)) {
          libraryBytes += size;
        }
      }
    }

    return {
      ok: true,
      data: {
        feedBytes,
        articleBytes,
        articleCount,
        translationBytes,
        translationCount,
        libraryBytes,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not measure web storage statistics.',
    };
  }
}

export async function getDbStorageStats(): Promise<DbStorageStats> {
  const res = await getDbStorageStatsStrict();
  if (!res.ok) throw new Error(res.error);
  return res.data;
}

export async function optimizeDatabase(): Promise<void> {
  // No-op on AsyncStorage web fallback
}

// ---------------------------------------------------------------------------
// Crash & Diagnostic Logs
// ---------------------------------------------------------------------------

export async function appendCrashLog(entry: CrashLogEntry): Promise<void> {
  try {
    await enqueueWrite(CRASH_LOGS_KEY, async () => {
      const existing = await readCrashLogs(MAX_CRASH_LOGS);
      const next = [entry, ...existing].slice(0, MAX_CRASH_LOGS);
      await AsyncStorage.setItem(CRASH_LOGS_KEY, JSON.stringify(next));
    });
  } catch {
    // Never throw from crash logging
  }
}

export async function readCrashLogs(limit = MAX_CRASH_LOGS): Promise<CrashLogEntry[]> {
  try {
    const raw = await AsyncStorage.getItem(CRASH_LOGS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isCrashLogEntry).slice(0, limit) : [];
  } catch {
    return [];
  }
}

export async function clearCrashLogs(): Promise<void> {
  await enqueueWrite(CRASH_LOGS_KEY, () => AsyncStorage.removeItem(CRASH_LOGS_KEY)).catch(
    () => undefined,
  );
}
