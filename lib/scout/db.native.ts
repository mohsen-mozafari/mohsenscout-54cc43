import * as SQLite from 'expo-sqlite';
import type { Desk } from './sources';

export type StoredSnapshotRow = {
  desk: Desk;
  source: string;
  payload: string;
  updated: number | null;
  latencyMs: number | null;
  problem: string | null;
  resolvedUrl: string | null;
};

export type CrashLogEntry = {
  id: string;
  level: 'error' | 'warn';
  category: 'crash' | 'feed' | 'image' | 'storage' | 'runtime';
  message: string;
  detail?: string;
  createdAt: number;
};

const DB_NAME = 'mohsen-scout.db';
const MAX_CRASH_LOGS = 50;

export const storageEngine: 'sqlite' | 'async-storage' = 'sqlite';

let dbPromise: Promise<SQLite.SQLiteDatabase> | undefined;

async function getDb(): Promise<SQLite.SQLiteDatabase> {
  if (!dbPromise) {
    dbPromise = (async () => {
      const db = await SQLite.openDatabaseAsync(DB_NAME);
      await db.execAsync(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS feed_snapshots (
          desk TEXT NOT NULL,
          source TEXT NOT NULL,
          payload TEXT NOT NULL,
          updated INTEGER,
          latency_ms INTEGER,
          problem TEXT,
          resolved_url TEXT,
          PRIMARY KEY (desk, source)
        );
        CREATE INDEX IF NOT EXISTS idx_feed_snapshots_desk ON feed_snapshots(desk);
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
      return db;
    })().catch((err) => {
      dbPromise = undefined;
      throw err;
    });
  }
  return dbPromise;
}

type RawSnapshotRow = {
  desk: string;
  source: string;
  payload: string;
  updated: number | null;
  latency_ms: number | null;
  problem: string | null;
  resolved_url: string | null;
};

export async function readDeskSnapshots(desk: Desk): Promise<StoredSnapshotRow[]> {
  try {
    const db = await getDb();
    const rows = await db.getAllAsync<RawSnapshotRow>(
      'SELECT desk, source, payload, updated, latency_ms, problem, resolved_url FROM feed_snapshots WHERE desk = ? ORDER BY source ASC',
      [desk],
    );
    return rows.map((row) => ({
      desk: row.desk === 'youtube' ? 'youtube' : 'space',
      source: row.source,
      payload: row.payload,
      updated: row.updated,
      latencyMs: row.latency_ms,
      problem: row.problem,
      resolvedUrl: row.resolved_url,
    }));
  } catch {
    return [];
  }
}

export async function writeDeskSnapshots(desk: Desk, rows: StoredSnapshotRow[]): Promise<void> {
  const db = await getDb();
  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM feed_snapshots WHERE desk = ?', [desk]);
    for (const row of rows) {
      await db.runAsync(
        `INSERT OR REPLACE INTO feed_snapshots (desk, source, payload, updated, latency_ms, problem, resolved_url)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [
          desk,
          row.source,
          row.payload,
          row.updated,
          row.latencyMs,
          row.problem,
          row.resolvedUrl,
        ],
      );
    }
  });
}

export async function upsertDeskSnapshot(row: StoredSnapshotRow): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `INSERT OR REPLACE INTO feed_snapshots (desk, source, payload, updated, latency_ms, problem, resolved_url)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      row.desk,
      row.source,
      row.payload,
      row.updated,
      row.latencyMs,
      row.problem,
      row.resolvedUrl,
    ],
  );
}

export async function clearDeskSnapshots(): Promise<void> {
  const db = await getDb();
  await db.runAsync('DELETE FROM feed_snapshots');
}

export async function getFeedStorageBytes(): Promise<number> {
  try {
    const db = await getDb();
    const row = await db.getFirstAsync<{ total: number | null }>(
      'SELECT SUM(LENGTH(payload) + LENGTH(source) + COALESCE(LENGTH(problem), 0)) as total FROM feed_snapshots',
    );
    return (row?.total ?? 0) * 2;
  } catch {
    return 0;
  }
}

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
    const db = await getDb();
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
  } catch {
    // Never throw from crash logging
  }
}

export async function readCrashLogs(limit = MAX_CRASH_LOGS): Promise<CrashLogEntry[]> {
  try {
    const db = await getDb();
    const rows = await db.getAllAsync<RawCrashRow>(
      'SELECT id, level, category, message, detail, created_at FROM crash_logs ORDER BY created_at DESC LIMIT ?',
      [limit],
    );
    return rows.map((row) => ({
      id: row.id,
      level: row.level === 'warn' ? 'warn' : 'error',
      category:
        row.category === 'crash' ||
        row.category === 'feed' ||
        row.category === 'image' ||
        row.category === 'storage'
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
    const db = await getDb();
    await db.runAsync('DELETE FROM crash_logs');
  } catch {
    // Ignore
  }
}
