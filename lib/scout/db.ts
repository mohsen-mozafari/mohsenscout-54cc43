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
  type LibraryRestoreSnapshot,
  type ResearchSectionKey,
  type SavedStoryEntry,
  type StoredSnapshotRow,
  type TranslationKind,
} from './db-types';

export type {
  CachedArticleRow,
  CachedTranslationRow,
  CrashLogEntry,
  DbPruneResult,
  DbReadResult,
  DbStorageStats,
  DeskSnapshotWriteRow,
  LibraryRestoreSnapshot,
  ResearchSectionKey,
  SavedStoryEntry,
  StoredSnapshotRow,
  TranslationKind,
} from './db-types';

const FEED_ROWS_KEY = (desk: Desk) => `scout:db:feed:${desk}`;
const SAVED_ROWS_KEY = 'scout:db:saved_stories';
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

function isSavedStoryEntry(value: unknown): value is SavedStoryEntry {
  if (!value || typeof value !== 'object') return false;
  return (
    'id' in value &&
    typeof value.id === 'string' &&
    'storyJson' in value &&
    typeof value.storyJson === 'string' &&
    'savedAt' in value &&
    typeof value.savedAt === 'number'
  );
}

// ---------------------------------------------------------------------------
// Feed Snapshots
// ---------------------------------------------------------------------------

export async function readDeskSnapshotsStrict(desk: Desk): Promise<DbReadResult<StoredSnapshotRow[]>> {
  try {
    const raw = await AsyncStorage.getItem(FEED_ROWS_KEY(desk));
    if (raw === null) return { ok: true, data: [] };
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return { ok: false, error: `Feed cache payload for ${desk} is corrupted.` };
    }
    return { ok: true, data: parsed.filter(isStoredSnapshotRow) };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : `Could not read ${desk} feed cache.`,
    };
  }
}

export async function readDeskSnapshots(desk: Desk): Promise<StoredSnapshotRow[]> {
  const res = await readDeskSnapshotsStrict(desk);
  return res.ok ? res.data : [];
}

export function writeDeskSnapshots(desk: Desk, rows: StoredSnapshotRow[]): Promise<void> {
  return enqueueWrite(FEED_ROWS_KEY(desk), () =>
    AsyncStorage.setItem(FEED_ROWS_KEY(desk), JSON.stringify(rows)),
  );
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
    const existing = await readDeskSnapshots(row.desk);
    const next = existing.filter((item) => item.source !== row.source);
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
    const existing = await readDeskSnapshots(desk);
    const bySource = new Map<string, StoredSnapshotRow>();
    for (const item of existing) bySource.set(item.source, item);
    for (const row of changedRows) bySource.set(row.source, toStoredRow(row));
    await AsyncStorage.setItem(FEED_ROWS_KEY(desk), JSON.stringify(Array.from(bySource.values())));
  });
}

export function pruneDeskSourcesNotIn(
  desk: Desk,
  keepSources: readonly string[],
): Promise<void> {
  return enqueueWrite(FEED_ROWS_KEY(desk), async () => {
    const existing = await readDeskSnapshots(desk);
    const keepSet = new Set(keepSources);
    const next = existing.filter((item) => keepSet.has(item.source));
    if (next.length !== existing.length) {
      await AsyncStorage.setItem(FEED_ROWS_KEY(desk), JSON.stringify(next));
    }
  });
}

export function clearDeskSnapshots(): Promise<void> {
  return enqueueWrite('feed:clear', () =>
    AsyncStorage.multiRemove([FEED_ROWS_KEY('space'), FEED_ROWS_KEY('youtube')]),
  );
}

export async function getFeedStorageBytes(): Promise<number> {
  try {
    const pairs = await AsyncStorage.multiGet([FEED_ROWS_KEY('space'), FEED_ROWS_KEY('youtube')]);
    return pairs.reduce((sum, [, value]) => sum + (value ? utf16ByteSize(value) : 0), 0);
  } catch {
    return 0;
  }
}

// ---------------------------------------------------------------------------
// Saved Stories
// ---------------------------------------------------------------------------

async function readSavedEntries(): Promise<SavedStoryEntry[]> {
  try {
    const raw = await AsyncStorage.getItem(SAVED_ROWS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isSavedStoryEntry).sort((a, b) => b.savedAt - a.savedAt);
  } catch {
    return [];
  }
}

export async function readSavedStoriesStrict(): Promise<DbReadResult<string[]>> {
  try {
    const raw = await AsyncStorage.getItem(SAVED_ROWS_KEY);
    if (!raw) return { ok: true, data: [] };
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return { ok: false, error: 'Saved stories storage payload is corrupted.' };
    }
    const valid = parsed.filter(isSavedStoryEntry).sort((a, b) => b.savedAt - a.savedAt);
    return { ok: true, data: valid.map((e) => e.storyJson) };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not read saved stories.',
    };
  }
}

export async function readSavedStories(): Promise<string[]> {
  const result = await readSavedStoriesStrict();
  return result.ok ? result.data : [];
}

const LIBRARY_WRITE_NAMESPACE = 'library:exclusive';

export function upsertSavedStory(
  id: string,
  storyJson: string,
  savedAt = Date.now(),
): Promise<void> {
  return enqueueWrite(LIBRARY_WRITE_NAMESPACE, async () => {
    const existing = await readSavedEntries();
    const next = [{ id, storyJson, savedAt }, ...existing.filter((e) => e.id !== id)];
    await AsyncStorage.setItem(SAVED_ROWS_KEY, JSON.stringify(next));
  });
}

export function deleteSavedStory(id: string): Promise<void> {
  return enqueueWrite(LIBRARY_WRITE_NAMESPACE, async () => {
    const existing = await readSavedEntries();
    const next = existing.filter((e) => e.id !== id);
    await AsyncStorage.setItem(SAVED_ROWS_KEY, JSON.stringify(next));
  });
}

export function replaceSavedStories(entries: SavedStoryEntry[]): Promise<void> {
  return enqueueWrite(LIBRARY_WRITE_NAMESPACE, () =>
    AsyncStorage.setItem(SAVED_ROWS_KEY, JSON.stringify(entries)),
  );
}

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
  return res.ok ? res.data : {};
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
  return enqueueWrite(LIBRARY_WRITE_NAMESPACE, () => AsyncStorage.multiSet(pairs));
}

/**
 * Staged atomic-equivalent restore for web AsyncStorage: shares the same exclusive
 * library write queue as Research and Saved Stories mutations, snapshots all existing
 * library keys, writes everything together, and rolls back on failure.
 */
export function restoreLibrarySnapshot(snapshot: LibraryRestoreSnapshot): Promise<void> {
  return enqueueWrite(LIBRARY_WRITE_NAMESPACE, async () => {
    const pairs: [string, string][] = [[SAVED_ROWS_KEY, JSON.stringify(snapshot.savedStories)]];
    const removeSectionKeys: string[] = [];
    for (const section of ALL_RESEARCH_SECTIONS) {
      const payload = snapshot.researchSections[section];
      if (typeof payload === 'string') {
        pairs.push([RESEARCH_SECTION_KEY(section), payload]);
      } else {
        removeSectionKeys.push(RESEARCH_SECTION_KEY(section));
      }
    }
    const allLibraryKeys = [SAVED_ROWS_KEY, ...ALL_RESEARCH_SECTIONS.map(RESEARCH_SECTION_KEY)];
    const prior = await AsyncStorage.multiGet(allLibraryKeys);
    try {
      await AsyncStorage.multiSet(pairs);
      if (removeSectionKeys.length) {
        await AsyncStorage.multiRemove(removeSectionKeys);
      }
    } catch (err) {
      // Best-effort rollback to previous state across all library keys
      const restorePairs: [string, string][] = [];
      const removeKeys: string[] = [];
      for (const [k, v] of prior) {
        if (typeof v === 'string') restorePairs.push([k, v]);
        else removeKeys.push(k);
      }
      const rollbackErrors: string[] = [];
      if (restorePairs.length) {
        await AsyncStorage.multiSet(restorePairs).catch((rbErr: unknown) => {
          rollbackErrors.push(rbErr instanceof Error ? rbErr.message : 'rollback multiSet failed');
        });
      }
      if (removeKeys.length) {
        await AsyncStorage.multiRemove(removeKeys).catch((rbErr: unknown) => {
          rollbackErrors.push(rbErr instanceof Error ? rbErr.message : 'rollback multiRemove failed');
        });
      }
      if (rollbackErrors.length) {
        const baseMsg = err instanceof Error ? err.message : 'Storage write failed';
        throw new Error(`${baseMsg} (rollback also encountered errors: ${rollbackErrors.join('; ')})`, {
          cause: err,
        });
      }
      throw err;
    }
  });
}

// ---------------------------------------------------------------------------
// Articles Cache
// ---------------------------------------------------------------------------

export async function readCachedArticle(storyId: string): Promise<CachedArticleRow | null> {
  try {
    const raw = await AsyncStorage.getItem(ARTICLE_ROW_KEY(storyId));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const candidate = parsed as Partial<CachedArticleRow>;
    if (
      typeof candidate.storyId === 'string' &&
      typeof candidate.title === 'string' &&
      typeof candidate.paragraphsJson === 'string' &&
      typeof candidate.url === 'string' &&
      typeof candidate.fetchedAt === 'number'
    ) {
      return {
        storyId: candidate.storyId,
        title: candidate.title,
        paragraphsJson: candidate.paragraphsJson,
        url: candidate.url,
        fetchedAt: candidate.fetchedAt,
      };
    }
    return null;
  } catch {
    return null;
  }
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
      return { key, storyId, fetchedAt, size: raw ? utf16ByteSize(raw) : 0 };
    });

    parsed.sort((a, b) => b.fetchedAt - a.fetchedAt);
    const toRemove: string[] = [];
    let freedBytes = 0;
    let unprotectedSeen = 0;

    for (const item of parsed) {
      if (protectedIds.has(item.storyId)) continue;
      const expired = item.fetchedAt > 0 && now - item.fetchedAt > options.maxAgeMs;
      if (options.aggressive || unprotectedSeen >= options.maxUnprotected || expired) {
        toRemove.push(item.key);
        freedBytes += item.size;
      } else {
        unprotectedSeen += 1;
      }
    }

    if (toRemove.length > 0) {
      await AsyncStorage.multiRemove(toRemove);
    }
    return { removedCount: toRemove.length, freedBytes };
  } catch {
    return { removedCount: 0, freedBytes: 0 };
  }
}

// ---------------------------------------------------------------------------
// Translations Cache
// ---------------------------------------------------------------------------

export async function readCachedTranslation(
  kind: TranslationKind,
  itemId: string,
): Promise<CachedTranslationRow | null> {
  try {
    const raw = await AsyncStorage.getItem(TRANSLATION_ROW_KEY(kind, itemId));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const candidate = parsed as Partial<CachedTranslationRow>;
    if (
      typeof candidate.itemId === 'string' &&
      typeof candidate.fingerprint === 'string' &&
      typeof candidate.payloadJson === 'string' &&
      typeof candidate.updatedAt === 'number'
    ) {
      return {
        kind,
        itemId: candidate.itemId,
        fingerprint: candidate.fingerprint,
        payloadJson: candidate.payloadJson,
        updatedAt: candidate.updatedAt,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export function writeCachedTranslation(row: CachedTranslationRow): Promise<void> {
  return enqueueWrite(TRANSLATION_ROW_KEY(row.kind, row.itemId), () =>
    AsyncStorage.setItem(TRANSLATION_ROW_KEY(row.kind, row.itemId), JSON.stringify(row)),
  );
}

export async function clearCachedTranslations(
  protectedStoryIds: ReadonlySet<string>,
): Promise<void> {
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
      return { key, itemId, updatedAt, size: raw ? utf16ByteSize(raw) : 0 };
    });

    parsed.sort((a, b) => b.updatedAt - a.updatedAt);
    const toRemove: string[] = [];
    let freedBytes = 0;
    let unprotectedSeen = 0;

    for (const item of parsed) {
      if (protectedIds.has(item.itemId)) continue;
      if (options.aggressive || unprotectedSeen >= options.maxUnprotected) {
        toRemove.push(item.key);
        freedBytes += item.size;
      } else {
        unprotectedSeen += 1;
      }
    }

    if (toRemove.length > 0) {
      await AsyncStorage.multiRemove(toRemove);
    }
    return { removedCount: toRemove.length, freedBytes };
  } catch {
    return { removedCount: 0, freedBytes: 0 };
  }
}

// ---------------------------------------------------------------------------
// Metadata, Storage Stats & Optimization
// ---------------------------------------------------------------------------

export async function getMetaValue(key: string): Promise<string | null> {
  try {
    return await AsyncStorage.getItem(META_KEY(key));
  } catch {
    return null;
  }
}

export async function setMetaValue(key: string, value: string): Promise<void> {
  await AsyncStorage.setItem(META_KEY(key), value).catch(() => undefined);
}

export async function getDbStorageStats(): Promise<DbStorageStats> {
  try {
    const allKeys = await AsyncStorage.getAllKeys();
    const dbKeys = allKeys.filter((k) => k.startsWith('scout:db:'));
    if (!dbKeys.length) {
      return {
        feedBytes: 0,
        articleBytes: 0,
        articleCount: 0,
        translationBytes: 0,
        translationCount: 0,
        libraryBytes: 0,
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
      feedBytes,
      articleBytes,
      articleCount,
      translationBytes,
      translationCount,
      libraryBytes,
    };
  } catch {
    return {
      feedBytes: 0,
      articleBytes: 0,
      articleCount: 0,
      translationBytes: 0,
      translationCount: 0,
      libraryBytes: 0,
    };
  }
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
  await AsyncStorage.removeItem(CRASH_LOGS_KEY).catch(() => undefined);
}
