import * as SQLite from 'expo-sqlite';
import { parseLegacyFeedPayload } from './migration-helpers';
import { recordSqliteWrite, recordStartupDuration, recordStorageWriteError } from './perf-metrics';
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
  ResearchSectionKey,
  SavedStoryEntry,
  StoredSnapshotRow,
  TranslationKind,
} from './db-types';

const DB_NAME = 'mohsen-scout.db';
const MAX_CRASH_LOGS = 50;

export const storageEngine: 'sqlite' | 'async-storage' = 'sqlite';
export const schemaVersion = DB_SCHEMA_VERSION;

let dbPromise: Promise<SQLite.SQLiteDatabase> | undefined;

// Database-wide write fence serializing all SQLite transactions and library mutations
// so non-exclusive transactions on the shared connection can never interleave.
let libraryWriteChain: Promise<unknown> = Promise.resolve();

function enqueueLibraryWrite<T>(task: () => Promise<T>): Promise<T> {
  const run = async () => {
    const startedAt = Date.now();
    try {
      const result = await task();
      recordSqliteWrite(Date.now() - startedAt);
      return result;
    } catch (err) {
      recordStorageWriteError();
      throw err;
    }
  };
  const next = libraryWriteChain.then(run, run);
  libraryWriteChain = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

async function migrateSchemaIfNeeded(db: SQLite.SQLiteDatabase): Promise<void> {
  const versionRow = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  const currentVersion = versionRow?.user_version ?? 0;
  if (currentVersion >= DB_SCHEMA_VERSION) return;

  // v1 -> v2: migrate monolithic feed_snapshots into normalized feed_sources + feed_stories
  // while quarantining any malformed JSON or invalid story payloads before dropping legacy table.
  if (currentVersion < 2) {
    const legacyTable = await db.getFirstAsync<{ name: string }>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'feed_snapshots'",
    );

    if (legacyTable) {
      const legacyRows = await db.getAllAsync<{
        desk: string;
        source: string;
        payload: string;
        updated: number | null;
        latency_ms: number | null;
        problem: string | null;
        resolved_url: string | null;
      }>(
        'SELECT desk, source, payload, updated, latency_ms, problem, resolved_url FROM feed_snapshots',
      );

      await db.withTransactionAsync(async () => {
        const now = Date.now();
        for (const row of legacyRows) {
          const desk: Desk = row.desk === 'youtube' ? 'youtube' : 'space';
          await db.runAsync(
            `INSERT OR REPLACE INTO feed_sources (desk, source, updated, latency_ms, problem, resolved_url)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [desk, row.source, row.updated, row.latency_ms, row.problem, row.resolved_url],
          );
          const parsed = parseLegacyFeedPayload(row.payload);
          for (let idx = 0; idx < parsed.valid.length; idx++) {
            const story = parsed.valid[idx];
            await db.runAsync(
              `INSERT OR REPLACE INTO feed_stories (desk, source, story_id, published_at, sort_order, payload_json, byte_size)
               VALUES (?, ?, ?, ?, ?, ?, ?)`,
              [desk, row.source, story.id, story.date, idx, story.json, utf16ByteSize(story.json)],
            );
          }
          if (parsed.malformedJson || parsed.invalidCount > 0) {
            await db.runAsync(
              `INSERT INTO migration_quarantine (source_table, row_context, reason, raw_payload, created_at)
               VALUES (?, ?, ?, ?, ?)`,
              [
                'feed_snapshots',
                `${desk}:${row.source}`,
                parsed.reason ?? 'invalid_payload',
                row.payload,
                now,
              ],
            );
          }
        }
        await db.execAsync('DROP TABLE IF EXISTS feed_snapshots;');
      });
    }
  }

  // v2 -> v3: add persistent source-health columns idempotently without touching existing feed_stories
  if (currentVersion < 3) {
    const cols = await db.getAllAsync<{ name: string }>('PRAGMA table_info(feed_sources)');
    const existingCols = new Set(cols.map((c) => c.name));
    const additions: [string, string][] = [
      ['last_attempt', 'INTEGER'],
      ['outcome', 'TEXT'],
      ['http_status', 'INTEGER'],
      ['entries_parsed', 'INTEGER'],
      ['relevant_count', 'INTEGER'],
      ['health_status', 'TEXT'],
    ];
    for (const [col, sqlType] of additions) {
      if (!existingCols.has(col)) {
        await db.execAsync(`ALTER TABLE feed_sources ADD COLUMN ${col} ${sqlType};`);
      }
    }
  }

  await db.execAsync(`PRAGMA user_version = ${DB_SCHEMA_VERSION};`);
}

async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const openStart = Date.now();
      const db = await SQLite.openDatabaseAsync(DB_NAME);
      await db.execAsync(`
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        PRAGMA temp_store = MEMORY;
        PRAGMA busy_timeout = 5000;
        PRAGMA cache_size = -8000;

        CREATE TABLE IF NOT EXISTS feed_sources (
          desk TEXT NOT NULL,
          source TEXT NOT NULL,
          updated INTEGER,
          last_attempt INTEGER,
          latency_ms INTEGER,
          problem TEXT,
          resolved_url TEXT,
          outcome TEXT,
          http_status INTEGER,
          entries_parsed INTEGER,
          relevant_count INTEGER,
          health_status TEXT,
          PRIMARY KEY (desk, source)
        );
        CREATE INDEX IF NOT EXISTS idx_feed_sources_desk ON feed_sources(desk);

        CREATE TABLE IF NOT EXISTS feed_stories (
          desk TEXT NOT NULL,
          source TEXT NOT NULL,
          story_id TEXT NOT NULL,
          published_at INTEGER,
          sort_order INTEGER NOT NULL DEFAULT 0,
          payload_json TEXT NOT NULL,
          byte_size INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (desk, source, story_id)
        );
        CREATE INDEX IF NOT EXISTS idx_feed_stories_desk_source ON feed_stories(desk, source, sort_order ASC);

        CREATE TABLE IF NOT EXISTS saved_stories (
          id TEXT PRIMARY KEY,
          story_json TEXT NOT NULL,
          saved_at INTEGER NOT NULL,
          byte_size INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS idx_saved_stories_saved_at ON saved_stories(saved_at DESC);

        CREATE TABLE IF NOT EXISTS research_sections (
          section TEXT PRIMARY KEY,
          payload_json TEXT NOT NULL,
          updated_at INTEGER NOT NULL,
          byte_size INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS articles_cache (
          story_id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          paragraphs_json TEXT NOT NULL,
          url TEXT NOT NULL,
          fetched_at INTEGER NOT NULL,
          byte_size INTEGER NOT NULL DEFAULT 0
        );
        CREATE INDEX IF NOT EXISTS idx_articles_cache_fetched ON articles_cache(fetched_at DESC);

        CREATE TABLE IF NOT EXISTS translations_cache (
          kind TEXT NOT NULL,
          item_id TEXT NOT NULL,
          fingerprint TEXT NOT NULL,
          payload_json TEXT NOT NULL,
          updated_at INTEGER NOT NULL,
          byte_size INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (kind, item_id)
        );
        CREATE INDEX IF NOT EXISTS idx_translations_cache_kind_updated ON translations_cache(kind, updated_at DESC);

        CREATE TABLE IF NOT EXISTS migration_quarantine (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          source_table TEXT NOT NULL,
          row_context TEXT NOT NULL,
          reason TEXT NOT NULL,
          raw_payload TEXT NOT NULL,
          created_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS kv_meta (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS crash_logs (
          id TEXT PRIMARY KEY,
          level TEXT NOT NULL,
          category TEXT NOT NULL,
          message TEXT NOT NULL,
          detail TEXT,
          created_at INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_crash_logs_created ON crash_logs(created_at DESC);
      `);
      await migrateSchemaIfNeeded(db);
      recordStartupDuration('dbOpenMs', Date.now() - openStart);
      return db;
    })().catch((err) => {
      dbPromise = undefined;
      throw err;
    });
  }
  return dbPromise;
}

type RawSourceRow = {
  desk: string;
  source: string;
  updated: number | null;
  last_attempt: number | null;
  latency_ms: number | null;
  problem: string | null;
  resolved_url: string | null;
  outcome: string | null;
  http_status: number | null;
  entries_parsed: number | null;
  relevant_count: number | null;
  health_status: string | null;
};

type RawStoryRow = {
  rowid: number;
  source: string;
  payload_json: string;
};

export async function readDeskSnapshotsStrict(
  desk: Desk,
): Promise<DbReadResult<StoredSnapshotRow[]>> {
  try {
    const { sourceRows, storyRows } = await enqueueLibraryWrite(async () => {
      const db = await getDb();
      let sources: RawSourceRow[] = [];
      let stories: RawStoryRow[] = [];
      await db.withTransactionAsync(async () => {
        sources = await db.getAllAsync<RawSourceRow>(
          `SELECT desk, source, updated, last_attempt, latency_ms, problem, resolved_url,
                  outcome, http_status, entries_parsed, relevant_count, health_status
           FROM feed_sources WHERE desk = ? ORDER BY source ASC`,
          [desk],
        );
        stories = await db.getAllAsync<RawStoryRow>(
          'SELECT rowid, source, payload_json FROM feed_stories WHERE desk = ? ORDER BY source ASC, sort_order ASC',
          [desk],
        );
      });
      return { sourceRows: sources, storyRows: stories };
    });

    const bySource = new Map<string, string[]>();
    const corruptBySource = new Map<string, number>();
    const corruptRows: { rowid: number; source: string; payload: string }[] = [];
    for (const row of storyRows) {
      // Validate each story row individually so one corrupt row never invalidates the whole source.
      try {
        JSON.parse(row.payload_json);
        const list = bySource.get(row.source);
        if (list) list.push(row.payload_json);
        else bySource.set(row.source, [row.payload_json]);
      } catch {
        corruptBySource.set(row.source, (corruptBySource.get(row.source) ?? 0) + 1);
        corruptRows.push({ rowid: row.rowid, source: row.source, payload: row.payload_json });
      }
    }

    if (corruptRows.length > 0) {
      try {
        await enqueueLibraryWrite(async () => {
          const db = await getDb();
          const now = Date.now();
          await db.withTransactionAsync(async () => {
            const qStmt = await db.prepareAsync(
              `INSERT INTO migration_quarantine (source_table, row_context, reason, raw_payload, created_at)
               VALUES (?, ?, ?, ?, ?)`,
            );
            const delStmt = await db.prepareAsync(
              'DELETE FROM feed_stories WHERE rowid = ? AND source = ? AND payload_json = ?',
            );
            try {
              for (const item of corruptRows) {
                const delRes = await delStmt.executeAsync([item.rowid, item.source, item.payload]);
                if (delRes.changes > 0) {
                  await qStmt.executeAsync([
                    'feed_stories',
                    `${desk}:${item.source}`,
                    'malformed_feed_story_json',
                    item.payload,
                    now,
                  ]);
                }
              }
            } finally {
              await qStmt.finalizeAsync();
              await delStmt.finalizeAsync();
            }
          });
        });
      } catch (quarantineErr) {
        return {
          ok: false,
          error:
            quarantineErr instanceof Error
              ? `Could not quarantine malformed feed rows: ${quarantineErr.message}`
              : 'Could not quarantine malformed feed rows.',
        };
      }
    }

    const data: StoredSnapshotRow[] = sourceRows.map((row) => {
      const jsons = bySource.get(row.source);
      const corruptCount = corruptBySource.get(row.source) ?? 0;
      return {
        desk: row.desk === 'youtube' ? 'youtube' : 'space',
        source: row.source,
        payload: jsons?.length ? `[${jsons.join(',')}]` : '[]',
        updated: row.updated,
        lastAttempt: row.last_attempt,
        latencyMs: row.latency_ms,
        problem: row.problem,
        resolvedUrl: row.resolved_url,
        outcome: row.outcome,
        httpStatus: row.http_status,
        entriesParsed: row.entries_parsed,
        relevantCount: row.relevant_count,
        healthStatus: row.health_status,
        corruptCount: corruptCount > 0 ? corruptCount : undefined,
      };
    });
    return { ok: true, data };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : `Could not read ${desk} snapshots from SQLite.`,
    };
  }
}

export async function readDeskSnapshots(desk: Desk): Promise<StoredSnapshotRow[]> {
  const res = await readDeskSnapshotsStrict(desk);
  return res.ok ? res.data : [];
}

export async function writeDeskSnapshots(desk: Desk, rows: StoredSnapshotRow[]): Promise<void> {
  // Pre-parse payloads outside the SQLite write transaction to minimize write lock duration.
  const preparedRows = rows.map((row) => ({
    row,
    stories: parseLegacyFeedPayload(row.payload).valid,
  }));

  await enqueueLibraryWrite(async () => {
    const db = await getDb();
    await db.withTransactionAsync(async () => {
      await db.runAsync('DELETE FROM feed_stories WHERE desk = ?', [desk]);
      await db.runAsync('DELETE FROM feed_sources WHERE desk = ?', [desk]);

      const sourceStmt = await db.prepareAsync(
        `INSERT OR REPLACE INTO feed_sources (
           desk, source, updated, last_attempt, latency_ms, problem, resolved_url,
           outcome, http_status, entries_parsed, relevant_count, health_status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const storyStmt = await db.prepareAsync(
        `INSERT OR REPLACE INTO feed_stories (desk, source, story_id, published_at, sort_order, payload_json, byte_size)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      try {
        for (const { row, stories } of preparedRows) {
          await sourceStmt.executeAsync([
            desk,
            row.source,
            row.updated,
            row.lastAttempt ?? null,
            row.latencyMs,
            row.problem,
            row.resolvedUrl,
            row.outcome ?? null,
            row.httpStatus ?? null,
            row.entriesParsed ?? null,
            row.relevantCount ?? null,
            row.healthStatus ?? null,
          ]);
          for (let idx = 0; idx < stories.length; idx++) {
            const story = stories[idx];
            await storyStmt.executeAsync([
              desk,
              row.source,
              story.id,
              story.date,
              idx,
              story.json,
              utf16ByteSize(story.json),
            ]);
          }
        }
      } finally {
        await sourceStmt.finalizeAsync();
        await storyStmt.finalizeAsync();
      }
    });
  });
}

export async function upsertDeskSnapshot(
  row: StoredSnapshotRow | DeskSnapshotWriteRow,
): Promise<void> {
  const stories =
    'stories' in row
      ? row.stories.map((story) => ({
          id: story.id,
          date: typeof story.date === 'number' ? story.date : null,
          json: JSON.stringify(story),
        }))
      : parseLegacyFeedPayload(row.payload).valid;
  await enqueueLibraryWrite(async () => {
    const db = await getDb();
    await db.withTransactionAsync(async () => {
      await db.runAsync(
        `INSERT OR REPLACE INTO feed_sources (
           desk, source, updated, last_attempt, latency_ms, problem, resolved_url,
           outcome, http_status, entries_parsed, relevant_count, health_status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          row.desk,
          row.source,
          row.updated,
          row.lastAttempt ?? null,
          row.latencyMs,
          row.problem,
          row.resolvedUrl,
          row.outcome ?? null,
          row.httpStatus ?? null,
          row.entriesParsed ?? null,
          row.relevantCount ?? null,
          row.healthStatus ?? null,
        ],
      );
      await db.runAsync('DELETE FROM feed_stories WHERE desk = ? AND source = ?', [
        row.desk,
        row.source,
      ]);
      const storyStmt = await db.prepareAsync(
        `INSERT OR REPLACE INTO feed_stories (desk, source, story_id, published_at, sort_order, payload_json, byte_size)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      try {
        for (let idx = 0; idx < stories.length; idx++) {
          const story = stories[idx];
          await storyStmt.executeAsync([
            row.desk,
            row.source,
            story.id,
            story.date,
            idx,
            story.json,
            utf16ByteSize(story.json),
          ]);
        }
      } finally {
        await storyStmt.finalizeAsync();
      }
    });
  });
}

/**
 * Incremental UPSERT for a small batch of changed sources without deleting/rebuilding
 * unchanged sources in the desk. Serializes each story once directly (no stringify->parse->stringify).
 */
export async function upsertDeskSnapshotsBatch(
  desk: Desk,
  changedRows: readonly DeskSnapshotWriteRow[],
): Promise<void> {
  if (!changedRows.length) return;
  const preparedRows = changedRows.map((row) => ({
    row,
    stories: row.stories.map((story) => ({
      id: story.id,
      date: typeof story.date === 'number' ? story.date : null,
      json: JSON.stringify(story),
    })),
  }));

  await enqueueLibraryWrite(async () => {
    const db = await getDb();
    await db.withTransactionAsync(async () => {
      const sourceStmt = await db.prepareAsync(
        `INSERT OR REPLACE INTO feed_sources (
           desk, source, updated, last_attempt, latency_ms, problem, resolved_url,
           outcome, http_status, entries_parsed, relevant_count, health_status
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      const deleteStoriesStmt = await db.prepareAsync(
        'DELETE FROM feed_stories WHERE desk = ? AND source = ?',
      );
      const storyStmt = await db.prepareAsync(
        `INSERT OR REPLACE INTO feed_stories (desk, source, story_id, published_at, sort_order, payload_json, byte_size)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      );
      try {
        for (const { row, stories } of preparedRows) {
          await sourceStmt.executeAsync([
            desk,
            row.source,
            row.updated,
            row.lastAttempt ?? null,
            row.latencyMs,
            row.problem,
            row.resolvedUrl,
            row.outcome ?? null,
            row.httpStatus ?? null,
            row.entriesParsed ?? null,
            row.relevantCount ?? null,
            row.healthStatus ?? null,
          ]);
          await deleteStoriesStmt.executeAsync([desk, row.source]);
          for (let idx = 0; idx < stories.length; idx++) {
            const story = stories[idx];
            await storyStmt.executeAsync([
              desk,
              row.source,
              story.id,
              story.date,
              idx,
              story.json,
              utf16ByteSize(story.json),
            ]);
          }
        }
      } finally {
        await sourceStmt.finalizeAsync();
        await deleteStoriesStmt.finalizeAsync();
        await storyStmt.finalizeAsync();
      }
    });
  });
}

/**
 * Prunes any sources from SQLite that are no longer active/retained for a desk.
 */
export async function pruneDeskSourcesNotIn(
  desk: Desk,
  keepSources: readonly string[],
): Promise<void> {
  await enqueueLibraryWrite(async () => {
    const db = await getDb();
    const keepSet = new Set(keepSources);
    const existing = await db.getAllAsync<{ source: string }>(
      'SELECT source FROM feed_sources WHERE desk = ?',
      [desk],
    );
    const toDelete = existing.map((r) => r.source).filter((name) => !keepSet.has(name));
    if (!toDelete.length) return;
    await db.withTransactionAsync(async () => {
      const delStories = await db.prepareAsync(
        'DELETE FROM feed_stories WHERE desk = ? AND source = ?',
      );
      const delSource = await db.prepareAsync(
        'DELETE FROM feed_sources WHERE desk = ? AND source = ?',
      );
      try {
        for (const source of toDelete) {
          await delStories.executeAsync([desk, source]);
          await delSource.executeAsync([desk, source]);
        }
      } finally {
        await delStories.finalizeAsync();
        await delSource.finalizeAsync();
      }
    });
  });
}

export async function clearDeskSnapshots(): Promise<void> {
  await enqueueLibraryWrite(async () => {
    const db = await getDb();
    await db.withTransactionAsync(async () => {
      await db.runAsync('DELETE FROM feed_stories');
      await db.runAsync('DELETE FROM feed_sources');
    });
  });
}

export async function getFeedStorageBytes(): Promise<number> {
  try {
    return await enqueueLibraryWrite(async () => {
      const db = await getDb();
      const row = await db.getFirstAsync<{ total: number | null }>(
        'SELECT SUM(byte_size) as total FROM feed_stories',
      );
      return row?.total ?? 0;
    });
  } catch {
    return 0;
  }
}

// ---------------------------------------------------------------------------
// Saved Stories
// ---------------------------------------------------------------------------

export async function readSavedStoriesStrict(): Promise<DbReadResult<string[]>> {
  try {
    const rows = await enqueueLibraryWrite(async () => {
      const db = await getDb();
      return db.getAllAsync<{ story_json: string }>(
        'SELECT story_json FROM saved_stories ORDER BY saved_at DESC',
      );
    });
    return { ok: true, data: rows.map((r) => r.story_json) };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not read saved stories from SQLite.',
    };
  }
}

export async function readSavedStories(): Promise<string[]> {
  const result = await readSavedStoriesStrict();
  return result.ok ? result.data : [];
}

export function upsertSavedStory(
  id: string,
  storyJson: string,
  savedAt = Date.now(),
): Promise<void> {
  return enqueueLibraryWrite(async () => {
    const db = await getDb();
    await db.runAsync(
      `INSERT OR REPLACE INTO saved_stories (id, story_json, saved_at, byte_size)
       VALUES (?, ?, ?, ?)`,
      [id, storyJson, savedAt, utf16ByteSize(storyJson)],
    );
  });
}

export function deleteSavedStory(id: string): Promise<void> {
  return enqueueLibraryWrite(async () => {
    const db = await getDb();
    await db.runAsync('DELETE FROM saved_stories WHERE id = ?', [id]);
  });
}

export function replaceSavedStories(entries: SavedStoryEntry[]): Promise<void> {
  return enqueueLibraryWrite(async () => {
    const db = await getDb();
    await db.withTransactionAsync(async () => {
      await db.runAsync('DELETE FROM saved_stories');
      const stmt = await db.prepareAsync(
        `INSERT OR REPLACE INTO saved_stories (id, story_json, saved_at, byte_size)
         VALUES (?, ?, ?, ?)`,
      );
      try {
        for (const entry of entries) {
          await stmt.executeAsync([
            entry.id,
            entry.storyJson,
            entry.savedAt,
            utf16ByteSize(entry.storyJson),
          ]);
        }
      } finally {
        await stmt.finalizeAsync();
      }
    });
  });
}

// ---------------------------------------------------------------------------
// Research Library Sections
// ---------------------------------------------------------------------------

const RESEARCH_SECTION_KEYS: ReadonlySet<string> = new Set<ResearchSectionKey>([
  'sources',
  'watchlist',
  'search',
  'saved_videos',
  'annotations',
  'projects',
  'glossary',
  'timestamp_notes',
  'settings',
]);

function isResearchSectionKey(value: string): value is ResearchSectionKey {
  return RESEARCH_SECTION_KEYS.has(value);
}

export async function readAllResearchSectionsStrict(): Promise<
  DbReadResult<Partial<Record<ResearchSectionKey, string>>>
> {
  try {
    const rows = await enqueueLibraryWrite(async () => {
      const db = await getDb();
      return db.getAllAsync<{ section: string; payload_json: string }>(
        'SELECT section, payload_json FROM research_sections',
      );
    });
    const out: Partial<Record<ResearchSectionKey, string>> = {};
    for (const row of rows) {
      if (isResearchSectionKey(row.section)) {
        out[row.section] = row.payload_json;
      }
    }
    return { ok: true, data: out };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not read research sections from SQLite.',
    };
  }
}

export async function readAllResearchSections(): Promise<
  Partial<Record<ResearchSectionKey, string>>
> {
  const res = await readAllResearchSectionsStrict();
  return res.ok ? res.data : {};
}

export function writeResearchSections(
  entries: Partial<Record<ResearchSectionKey, string>>,
): Promise<void> {
  const pairs = Object.entries(entries).filter(
    (pair): pair is [string, string] => typeof pair[1] === 'string',
  );
  if (!pairs.length) return Promise.resolve();
  return enqueueLibraryWrite(async () => {
    const db = await getDb();
    const now = Date.now();
    await db.withTransactionAsync(async () => {
      const stmt = await db.prepareAsync(
        `INSERT OR REPLACE INTO research_sections (section, payload_json, updated_at, byte_size)
         VALUES (?, ?, ?, ?)`,
      );
      try {
        for (const [section, payload] of pairs) {
          await stmt.executeAsync([section, payload, now, utf16ByteSize(payload)]);
        }
      } finally {
        await stmt.finalizeAsync();
      }
    });
  });
}

// ---------------------------------------------------------------------------
// Articles Cache
// ---------------------------------------------------------------------------

export async function readCachedArticle(storyId: string): Promise<CachedArticleRow | null> {
  try {
    const row = await enqueueLibraryWrite(async () => {
      const db = await getDb();
      return db.getFirstAsync<{
        story_id: string;
        title: string;
        paragraphs_json: string;
        url: string;
        fetched_at: number;
      }>(
        'SELECT story_id, title, paragraphs_json, url, fetched_at FROM articles_cache WHERE story_id = ?',
        [storyId],
      );
    });
    if (!row) return null;
    return {
      storyId: row.story_id,
      title: row.title,
      paragraphsJson: row.paragraphs_json,
      url: row.url,
      fetchedAt: row.fetched_at,
    };
  } catch {
    return null;
  }
}

export function writeCachedArticle(row: CachedArticleRow): Promise<void> {
  return enqueueLibraryWrite(async () => {
    const db = await getDb();
    const byteSize =
      utf16ByteSize(row.title) + utf16ByteSize(row.paragraphsJson) + utf16ByteSize(row.url);
    await db.runAsync(
      `INSERT OR REPLACE INTO articles_cache (story_id, title, paragraphs_json, url, fetched_at, byte_size)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [row.storyId, row.title, row.paragraphsJson, row.url, row.fetchedAt, byteSize],
    );
  });
}

export async function pruneCachedArticles(
  protectedIds: ReadonlySet<string>,
  options: { maxUnprotected: number; maxAgeMs: number; aggressive: boolean },
): Promise<DbPruneResult> {
  try {
    const candidates = await enqueueLibraryWrite(async () => {
      const db = await getDb();
      const rows = await db.getAllAsync<{
        rowid: number;
        story_id: string;
        title: string;
        paragraphs_json: string;
        url: string;
        fetched_at: number;
        byte_size: number;
      }>(
        'SELECT rowid, story_id, title, paragraphs_json, url, fetched_at, byte_size FROM articles_cache ORDER BY fetched_at DESC',
      );

      const now = Date.now();
      let unprotectedSeen = 0;
      const toDelete: Array<{
        rowid: number;
        storyId: string;
        title: string;
        paragraphsJson: string;
        url: string;
        fetchedAt: number;
        byteSize: number;
      }> = [];

      for (const row of rows) {
        if (protectedIds.has(row.story_id)) continue;
        const expired = row.fetched_at > 0 && now - row.fetched_at > options.maxAgeMs;
        if (options.aggressive || unprotectedSeen >= options.maxUnprotected || expired) {
          toDelete.push({
            rowid: row.rowid,
            storyId: row.story_id,
            title: row.title,
            paragraphsJson: row.paragraphs_json,
            url: row.url,
            fetchedAt: row.fetched_at,
            byteSize: row.byte_size,
          });
        } else {
          unprotectedSeen += 1;
        }
      }
      return toDelete;
    });

    if (candidates.length === 0) return { removedCount: 0, freedBytes: 0 };

    let removedCount = 0;
    let freedBytes = 0;
    const chunkSize = 100;
    for (let i = 0; i < candidates.length; i += chunkSize) {
      const chunk = candidates.slice(i, i + chunkSize);
      await enqueueLibraryWrite(async () => {
        const db = await getDb();
        await db.withTransactionAsync(async () => {
          for (const item of chunk) {
            const res = await db.runAsync(
              'DELETE FROM articles_cache WHERE rowid = ? AND story_id = ? AND fetched_at = ? AND byte_size = ? AND title = ? AND url = ? AND paragraphs_json = ?',
              [
                item.rowid,
                item.storyId,
                item.fetchedAt,
                item.byteSize,
                item.title,
                item.url,
                item.paragraphsJson,
              ],
            );
            if ((res.changes ?? 0) > 0) {
              removedCount += res.changes ?? 1;
              freedBytes += item.byteSize;
            }
          }
        });
      });
    }

    return { removedCount, freedBytes };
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
    const row = await enqueueLibraryWrite(async () => {
      const db = await getDb();
      return db.getFirstAsync<{
        kind: string;
        item_id: string;
        fingerprint: string;
        payload_json: string;
        updated_at: number;
      }>(
        'SELECT kind, item_id, fingerprint, payload_json, updated_at FROM translations_cache WHERE kind = ? AND item_id = ?',
        [kind, itemId],
      );
    });
    if (!row) return null;
    return {
      kind,
      itemId: row.item_id,
      fingerprint: row.fingerprint,
      payloadJson: row.payload_json,
      updatedAt: row.updated_at,
    };
  } catch {
    return null;
  }
}

export function writeCachedTranslation(row: CachedTranslationRow): Promise<void> {
  return enqueueLibraryWrite(async () => {
    const db = await getDb();
    const byteSize = utf16ByteSize(row.fingerprint) + utf16ByteSize(row.payloadJson);
    await db.runAsync(
      `INSERT OR REPLACE INTO translations_cache (kind, item_id, fingerprint, payload_json, updated_at, byte_size)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [row.kind, row.itemId, row.fingerprint, row.payloadJson, row.updatedAt, byteSize],
    );
  });
}

export async function clearCachedTranslations(
  protectedStoryIds: ReadonlySet<string>,
  protectedVideoIds: ReadonlySet<string> = new Set(),
): Promise<void> {
  await enqueueLibraryWrite(async () => {
    const db = await getDb();
    await db.withTransactionAsync(async () => {
      const rows = await db.getAllAsync<{ kind: string; item_id: string }>(
        'SELECT kind, item_id FROM translations_cache',
      );
      const byKind = new Map<string, string[]>();
      for (const row of rows) {
        if (
          (row.kind === 'story' || row.kind === 'article') &&
          protectedStoryIds.has(row.item_id)
        ) {
          continue;
        }
        if (row.kind === 'video' && protectedVideoIds.has(row.item_id)) {
          continue;
        }
        const list = byKind.get(row.kind);
        if (list) list.push(row.item_id);
        else byKind.set(row.kind, [row.item_id]);
      }
      const chunkSize = 100;
      for (const [kind, ids] of byKind) {
        for (let i = 0; i < ids.length; i += chunkSize) {
          const chunk = ids.slice(i, i + chunkSize);
          const placeholders = chunk.map(() => '?').join(',');
          await db.runAsync(
            `DELETE FROM translations_cache WHERE kind = ? AND item_id IN (${placeholders})`,
            [kind, ...chunk],
          );
        }
      }
    });
  });
}

export async function pruneCachedTranslations(
  kind: TranslationKind,
  protectedIds: ReadonlySet<string>,
  options: { maxUnprotected: number; maxAgeMs?: number; aggressive: boolean },
): Promise<DbPruneResult> {
  try {
    const candidates = await enqueueLibraryWrite(async () => {
      const db = await getDb();
      const rows = await db.getAllAsync<{
        rowid: number;
        item_id: string;
        fingerprint: string;
        payload_json: string;
        updated_at: number;
        byte_size: number;
      }>(
        'SELECT rowid, item_id, fingerprint, payload_json, updated_at, byte_size FROM translations_cache WHERE kind = ? ORDER BY updated_at DESC',
        [kind],
      );

      const now = Date.now();
      let unprotectedSeen = 0;
      const toDelete: Array<{
        rowid: number;
        itemId: string;
        fingerprint: string;
        payloadJson: string;
        updatedAt: number;
        byteSize: number;
      }> = [];

      for (const row of rows) {
        if (protectedIds.has(row.item_id)) continue;
        const expired =
          typeof options.maxAgeMs === 'number' &&
          options.maxAgeMs > 0 &&
          row.updated_at > 0 &&
          now - row.updated_at > options.maxAgeMs;
        if (options.aggressive || unprotectedSeen >= options.maxUnprotected || expired) {
          toDelete.push({
            rowid: row.rowid,
            itemId: row.item_id,
            fingerprint: row.fingerprint,
            payloadJson: row.payload_json,
            updatedAt: row.updated_at,
            byteSize: row.byte_size,
          });
        } else {
          unprotectedSeen += 1;
        }
      }
      return toDelete;
    });

    if (candidates.length === 0) return { removedCount: 0, freedBytes: 0 };

    let removedCount = 0;
    let freedBytes = 0;
    const chunkSize = 100;
    for (let i = 0; i < candidates.length; i += chunkSize) {
      const chunk = candidates.slice(i, i + chunkSize);
      await enqueueLibraryWrite(async () => {
        const db = await getDb();
        await db.withTransactionAsync(async () => {
          for (const item of chunk) {
            const res = await db.runAsync(
              'DELETE FROM translations_cache WHERE rowid = ? AND kind = ? AND item_id = ? AND updated_at = ? AND fingerprint = ? AND byte_size = ? AND payload_json = ?',
              [
                item.rowid,
                kind,
                item.itemId,
                item.updatedAt,
                item.fingerprint,
                item.byteSize,
                item.payloadJson,
              ],
            );
            if ((res.changes ?? 0) > 0) {
              removedCount += res.changes ?? 1;
              freedBytes += item.byteSize;
            }
          }
        });
      });
    }

    return { removedCount, freedBytes };
  } catch {
    return { removedCount: 0, freedBytes: 0 };
  }
}

// ---------------------------------------------------------------------------
// Metadata, Storage Stats & Optimization
// ---------------------------------------------------------------------------

export async function getMetaValueStrict(key: string): Promise<DbReadResult<string | null>> {
  try {
    const row = await enqueueLibraryWrite(async () => {
      const db = await getDb();
      return db.getFirstAsync<{ value: string }>('SELECT value FROM kv_meta WHERE key = ?', [key]);
    });
    return { ok: true, data: row?.value ?? null };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : `Could not read metadata key ${key}.`,
    };
  }
}

export async function getMetaValue(key: string): Promise<string | null> {
  const res = await getMetaValueStrict(key);
  return res.ok ? res.data : null;
}

export function setMetaValueStrict(key: string, value: string): Promise<void> {
  return enqueueLibraryWrite(async () => {
    const db = await getDb();
    await db.runAsync('INSERT OR REPLACE INTO kv_meta (key, value) VALUES (?, ?)', [key, value]);
  });
}

export async function setMetaValue(key: string, value: string): Promise<void> {
  try {
    await setMetaValueStrict(key, value);
  } catch {
    // Ignore metadata write failure
  }
}

export async function getDbStorageStatsStrict(): Promise<DbReadResult<DbStorageStats>> {
  try {
    const data = await enqueueLibraryWrite(async () => {
      const db = await getDb();
      const feeds = await db.getFirstAsync<{ bytes: number | null }>(
        'SELECT SUM(byte_size) as bytes FROM feed_stories',
      );
      const articles = await db.getFirstAsync<{ bytes: number | null; count: number }>(
        'SELECT SUM(byte_size) as bytes, COUNT(*) as count FROM articles_cache',
      );
      const translations = await db.getFirstAsync<{ bytes: number | null; count: number }>(
        'SELECT SUM(byte_size) as bytes, COUNT(*) as count FROM translations_cache',
      );
      const saved = await db.getFirstAsync<{ bytes: number | null }>(
        'SELECT SUM(byte_size) as bytes FROM saved_stories',
      );
      const research = await db.getFirstAsync<{ bytes: number | null }>(
        'SELECT SUM(byte_size) as bytes FROM research_sections',
      );
      const quarantine = await db.getFirstAsync<{ bytes: number | null }>(
        'SELECT SUM(LENGTH(CAST(raw_payload AS BLOB))) as bytes FROM migration_quarantine',
      );
      const kvMeta = await db.getFirstAsync<{ bytes: number | null }>(
        'SELECT SUM(LENGTH(CAST(value AS BLOB))) as bytes FROM kv_meta',
      );
      const crashLogs = await db.getFirstAsync<{ bytes: number | null }>(
        "SELECT SUM(LENGTH(CAST(message AS BLOB)) + LENGTH(CAST(COALESCE(detail, '') AS BLOB))) as bytes FROM crash_logs",
      );

      return {
        feedBytes: feeds?.bytes ?? 0,
        articleBytes: articles?.bytes ?? 0,
        articleCount: articles?.count ?? 0,
        translationBytes: translations?.bytes ?? 0,
        translationCount: translations?.count ?? 0,
        libraryBytes:
          (saved?.bytes ?? 0) +
          (research?.bytes ?? 0) +
          (quarantine?.bytes ?? 0) +
          (kvMeta?.bytes ?? 0) +
          (crashLogs?.bytes ?? 0),
      };
    });

    return { ok: true, data };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Could not measure SQLite database statistics.',
    };
  }
}

export async function getDbStorageStats(): Promise<DbStorageStats> {
  const res = await getDbStorageStatsStrict();
  if (res.ok) return res.data;
  return {
    feedBytes: 0,
    articleBytes: 0,
    articleCount: 0,
    translationBytes: 0,
    translationCount: 0,
    libraryBytes: 0,
  };
}

export async function quarantineLegacyPayload(
  sourceTable: string,
  rowContext: string,
  reason: string,
  rawPayload: string,
): Promise<void> {
  try {
    await enqueueLibraryWrite(async () => {
      const db = await getDb();
      const bounded = rawPayload.length > 65536 ? rawPayload.slice(0, 65536) : rawPayload;
      await db.runAsync(
        `INSERT INTO migration_quarantine (source_table, row_context, reason, raw_payload, created_at)
         VALUES (?, ?, ?, ?, ?)`,
        [sourceTable, rowContext, reason, bounded, Date.now()],
      );
    });
  } catch {
    // Quarantine preservation is best-effort
  }
}

export async function pruneMigrationQuarantine(
  maxRows = 50,
  maxAgeMs = 30 * 24 * 60 * 60 * 1000,
): Promise<void> {
  try {
    await enqueueLibraryWrite(async () => {
      const db = await getDb();
      const cutoff = Date.now() - maxAgeMs;
      await db.withTransactionAsync(async () => {
        await db.runAsync('DELETE FROM migration_quarantine WHERE created_at < ?', [cutoff]);
        await db.runAsync(
          `DELETE FROM migration_quarantine
           WHERE id NOT IN (
             SELECT id FROM migration_quarantine ORDER BY created_at DESC, id DESC LIMIT ?
           )`,
          [maxRows],
        );
      });
    });
  } catch {
    // Best-effort quarantine cleanup
  }
}

export async function optimizeDatabase(aggressive = false): Promise<void> {
  try {
    await enqueueLibraryWrite(async () => {
      const db = await getDb();
      if (aggressive) {
        await db.execAsync('PRAGMA optimize; PRAGMA wal_checkpoint(TRUNCATE); VACUUM;');
      } else {
        await db.execAsync('PRAGMA optimize; PRAGMA wal_checkpoint(PASSIVE);');
      }
    });
  } catch {
    // Ignore optimization error
  }
}

// ---------------------------------------------------------------------------
// Crash & Diagnostic Logs
// ---------------------------------------------------------------------------

type RawCrashRow = {
  id: string;
  level: string;
  category: string;
  message: string;
  detail: string | null;
  created_at: number;
};

export async function appendCrashLog(entry: CrashLogEntry): Promise<void> {
  try {
    await enqueueLibraryWrite(async () => {
      const db = await getDb();
      await db.withTransactionAsync(async () => {
        await db.runAsync(
          `INSERT OR REPLACE INTO crash_logs (id, level, category, message, detail, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`,
          [
            entry.id,
            entry.level,
            entry.category,
            entry.message,
            entry.detail ?? null,
            entry.createdAt,
          ],
        );
        await db.runAsync(
          `DELETE FROM crash_logs WHERE id NOT IN (
             SELECT id FROM crash_logs ORDER BY created_at DESC LIMIT ?
           )`,
          [MAX_CRASH_LOGS],
        );
      });
    });
  } catch {
    // Never throw from crash logging
  }
}

export async function readCrashLogs(limit = MAX_CRASH_LOGS): Promise<CrashLogEntry[]> {
  try {
    const rows = await enqueueLibraryWrite(async () => {
      const db = await getDb();
      return db.getAllAsync<RawCrashRow>(
        'SELECT id, level, category, message, detail, created_at FROM crash_logs ORDER BY created_at DESC LIMIT ?',
        [limit],
      );
    });
    return rows.map((row) => ({
      id: row.id,
      level: row.level === 'warn' ? 'warn' : 'error',
      category:
        row.category === 'crash' ||
        row.category === 'feed' ||
        row.category === 'image' ||
        row.category === 'storage' ||
        row.category === 'notifications'
          ? row.category
          : 'runtime',
      message: row.message,
      detail: row.detail ?? undefined,
      createdAt: row.created_at,
    }));
  } catch {
    return [];
  }
}

export async function clearCrashLogs(): Promise<void> {
  try {
    await enqueueLibraryWrite(async () => {
      const db = await getDb();
      await db.runAsync('DELETE FROM crash_logs');
    });
  } catch {
    // Ignore
  }
}
