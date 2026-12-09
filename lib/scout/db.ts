import AsyncStorage from '@react-native-async-storage/async-storage';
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

const FEED_ROWS_KEY = (desk: Desk) => `scout:db:feed:${desk}`;
const CRASH_LOGS_KEY = 'scout:db:crash_logs';
const MAX_CRASH_LOGS = 50;

export const storageEngine: 'sqlite' | 'async-storage' = 'async-storage';

export async function readDeskSnapshots(desk: Desk): Promise<StoredSnapshotRow[]> {
  try {
    const raw = await AsyncStorage.getItem(FEED_ROWS_KEY(desk));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as StoredSnapshotRow[]) : [];
  } catch {
    return [];
  }
}

export async function writeDeskSnapshots(desk: Desk, rows: StoredSnapshotRow[]): Promise<void> {
  await AsyncStorage.setItem(FEED_ROWS_KEY(desk), JSON.stringify(rows));
}

export async function upsertDeskSnapshot(row: StoredSnapshotRow): Promise<void> {
  const existing = await readDeskSnapshots(row.desk);
  const next = existing.filter((item) => item.source !== row.source);
  next.push(row);
  await writeDeskSnapshots(row.desk, next);
}

export async function clearDeskSnapshots(): Promise<void> {
  await AsyncStorage.multiRemove([FEED_ROWS_KEY('space'), FEED_ROWS_KEY('youtube')]);
}

export async function getFeedStorageBytes(): Promise<number> {
  try {
    const pairs = await AsyncStorage.multiGet([FEED_ROWS_KEY('space'), FEED_ROWS_KEY('youtube')]);
    return pairs.reduce((sum, [, value]) => sum + (value?.length ?? 0) * 2, 0);
  } catch {
    return 0;
  }
}

export async function appendCrashLog(entry: CrashLogEntry): Promise<void> {
  try {
    const existing = await readCrashLogs(MAX_CRASH_LOGS);
    const next = [entry, ...existing].slice(0, MAX_CRASH_LOGS);
    await AsyncStorage.setItem(CRASH_LOGS_KEY, JSON.stringify(next));
  } catch {
    // Never throw from crash logging
  }
}

export async function readCrashLogs(limit = MAX_CRASH_LOGS): Promise<CrashLogEntry[]> {
  try {
    const raw = await AsyncStorage.getItem(CRASH_LOGS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CrashLogEntry[]).slice(0, limit) : [];
  } catch {
    return [];
  }
}

export async function clearCrashLogs(): Promise<void> {
  await AsyncStorage.removeItem(CRASH_LOGS_KEY).catch(() => undefined);
}
