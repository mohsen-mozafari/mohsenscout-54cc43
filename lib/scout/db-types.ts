import type { Desk } from './sources';

export type StoredSnapshotRow = {
  desk: Desk;
  source: string;
  payload: string;
  updated: number | null;
  lastAttempt?: number | null;
  latencyMs: number | null;
  problem: string | null;
  resolvedUrl: string | null;
  outcome?: string | null;
  httpStatus?: number | null;
  entriesParsed?: number | null;
  relevantCount?: number | null;
  healthStatus?: string | null;
  corruptCount?: number;
};

export type DeskSnapshotStory = {
  id: string;
  date?: number | null;
  [key: string]: unknown;
};

export type DeskSnapshotWriteRow = {
  desk: Desk;
  source: string;
  stories: readonly DeskSnapshotStory[];
  updated: number | null;
  lastAttempt?: number | null;
  latencyMs: number | null;
  problem: string | null;
  resolvedUrl: string | null;
  outcome?: string | null;
  httpStatus?: number | null;
  entriesParsed?: number | null;
  relevantCount?: number | null;
  healthStatus?: string | null;
};

export type CrashLogEntry = {
  id: string;
  level: 'error' | 'warn';
  category: 'crash' | 'feed' | 'image' | 'storage' | 'runtime' | 'notifications';
  message: string;
  detail?: string;
  createdAt: number;
};

export type ResearchSectionKey =
  | 'sources'
  | 'watchlist'
  | 'search'
  | 'saved_videos'
  | 'annotations'
  | 'projects'
  | 'glossary'
  | 'timestamp_notes'
  | 'settings';

export type CachedArticleRow = {
  storyId: string;
  title: string;
  paragraphsJson: string;
  url: string;
  fetchedAt: number;
};

export type TranslationKind = 'story' | 'video' | 'article';

export type CachedTranslationRow = {
  kind: TranslationKind;
  itemId: string;
  fingerprint: string;
  payloadJson: string;
  updatedAt: number;
};

export type DbStorageStats = {
  feedBytes: number;
  articleBytes: number;
  articleCount: number;
  translationBytes: number;
  translationCount: number;
  libraryBytes: number;
};

export type DbPruneResult = {
  removedCount: number;
  freedBytes: number;
};

export type SavedStoryEntry = {
  id: string;
  storyJson: string;
  savedAt: number;
};

export type DbReadResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string };

export type LibraryRestoreSnapshot = {
  researchSections: Partial<Record<ResearchSectionKey, string>>;
  savedStories: SavedStoryEntry[];
};

export const DB_SCHEMA_VERSION = 3;

export function utf16ByteSize(value: string): number {
  return value.length * 2;
}
