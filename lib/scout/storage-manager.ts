import AsyncStorage from '@react-native-async-storage/async-storage';
import { fetchFullArticle } from './article-reader';
import {
  getDbStorageStatsStrict,
  getMetaValue,
  optimizeDatabase,
  pruneCachedArticles,
  pruneCachedTranslations,
  pruneDeskSourcesNotIn,
  pruneMigrationQuarantine,
  setMetaValue,
} from './db';
import type { Story } from './feed';
import { useSaved } from './news-store';
import { pruneExpiredImageFailures } from './photo-quality';
import {
  clearAndroidPythonWorkbooks,
  getAndroidPythonWorkbookStats,
  pruneAndroidPythonWorkbooks,
} from './python-scout';
import { useResearch } from './research-store';
import { storagePool } from './scheduler';
import { sources } from './sources';
import { translateArticleText, translateStory } from './translation';

const META_MAINTENANCE_KEY = 'maintenance:last';
const LEGACY_MAINTENANCE_KEY = 'scout:maintenance:last';
const MAINTENANCE_INTERVAL_MS = 24 * 60 * 60 * 1000;

const LEGACY_ARTICLE_PREFIX = 'scout:article:v1:';
const LEGACY_STORY_FA_PREFIX = 'scout:fa:v1:';
const LEGACY_VIDEO_FA_PREFIX = 'scout:fa:vid:v1:';
const LEGACY_ARTICLE_FA_PREFIX = 'scout:fa:art:v1:';

const MAX_UNPROTECTED_ARTICLES = 80;
const MAX_ARTICLE_AGE_MS = 21 * 24 * 60 * 60 * 1000;
const MAX_UNPROTECTED_STORY_FA = 250;
const MAX_UNPROTECTED_VIDEO_FA = 120;
const MAX_UNPROTECTED_ARTICLE_FA = 60;
const MAX_TRANSLATION_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function runBgStep<T>(fn: () => Promise<T>): Promise<T> {
  return storagePool.enqueue(fn, { priority: 'background' });
}

export type StorageReport = {
  totalBytes: number;
  feedBytes: number;
  articleBytes: number;
  articleCount: number;
  translationBytes: number;
  translationCount: number;
  libraryBytes: number;
  workbookCount: number;
  workbookBytes: number;
  savedStoriesCount: number;
  savedVideosCount: number;
  projectsCount: number;
  lastOptimizedAt: number | null;
  health: 'healthy' | 'moderate' | 'heavy' | 'unavailable';
  statsError?: string;
};

export type MaintenanceResult = {
  removedKeys: number;
  freedBytes: number;
};

export type OfflinePackProgress = {
  done: number;
  total: number;
  failed: number;
  failedTranslations: number;
};

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

export function getProtectedIds() {
  const savedStories = useSaved.getState().items;
  const { savedVideos, projects, annotations, timestampNotes } = useResearch.getState();
  const storyIds = new Set<string>(savedStories.map((s) => s.id));
  const videoIds = new Set<string>(savedVideos.map((v) => v.id));
  for (const project of projects) {
    for (const id of project.storyIds) storyIds.add(id);
    for (const id of project.videoIds) videoIds.add(id);
  }
  for (const [key, ann] of Object.entries(annotations)) {
    if (!ann || (!ann.tag && !ann.note?.trim() && !ann.quotes?.length)) continue;
    if (key.startsWith('story:')) {
      const id = key.slice('story:'.length);
      if (id) storyIds.add(id);
    } else if (key.startsWith('video:')) {
      const id = key.slice('video:'.length);
      if (id) videoIds.add(id);
    }
  }
  for (const [videoId, notes] of Object.entries(timestampNotes)) {
    if (videoId && Array.isArray(notes) && notes.length > 0) {
      videoIds.add(videoId);
    }
  }
  return { storyIds, videoIds };
}

export async function getStorageReport(): Promise<StorageReport> {
  await Promise.all([useSaved.getState().load(), useResearch.getState().load()]);

  const [statsRes, metaLast, legacyLast, workbookStats] = await Promise.all([
    getDbStorageStatsStrict(),
    getMetaValue(META_MAINTENANCE_KEY).catch(() => null),
    AsyncStorage.getItem(LEGACY_MAINTENANCE_KEY).catch(() => null),
    getAndroidPythonWorkbookStats().catch(() => ({ count: 0, bytes: 0 })),
  ]);

  let lastOptimizedAt: number | null = null;
  const rawTs = metaLast ?? legacyLast;
  if (rawTs) {
    const ts = Number(rawTs);
    if (Number.isFinite(ts) && ts > 0) lastOptimizedAt = ts;
  }

  const savedState = useSaved.getState();
  const researchState = useResearch.getState();
  const storeError =
    (!savedState.ready || savedState.error
      ? savedState.error || 'Saved stories could not be read from storage.'
      : '') ||
    (!researchState.ready || researchState.storageError
      ? researchState.storageError || 'Research library could not be read from storage.'
      : '');

  if (!statsRes.ok || storeError) {
    return {
      totalBytes: 0,
      feedBytes: 0,
      articleBytes: 0,
      articleCount: 0,
      translationBytes: 0,
      translationCount: 0,
      libraryBytes: 0,
      workbookCount: workbookStats.count,
      workbookBytes: workbookStats.bytes,
      savedStoriesCount: savedState.items.length,
      savedVideosCount: researchState.savedVideos.length,
      projectsCount: researchState.projects.length,
      lastOptimizedAt,
      health: 'unavailable',
      statsError: !statsRes.ok ? statsRes.error : storeError,
    };
  }

  const breakdown = statsRes.data;
  const totalBytes =
    breakdown.feedBytes +
    breakdown.articleBytes +
    breakdown.translationBytes +
    breakdown.libraryBytes +
    workbookStats.bytes;

  const health: StorageReport['health'] =
    totalBytes > 10 * 1024 * 1024 ? 'heavy' : totalBytes > 4 * 1024 * 1024 ? 'moderate' : 'healthy';

  return {
    totalBytes,
    feedBytes: breakdown.feedBytes,
    articleBytes: breakdown.articleBytes,
    articleCount: breakdown.articleCount,
    translationBytes: breakdown.translationBytes,
    translationCount: breakdown.translationCount,
    libraryBytes: breakdown.libraryBytes,
    workbookCount: workbookStats.count,
    workbookBytes: workbookStats.bytes,
    savedStoriesCount: useSaved.getState().items.length,
    savedVideosCount: useResearch.getState().savedVideos.length,
    projectsCount: useResearch.getState().projects.length,
    lastOptimizedAt,
    health,
  };
}

export async function clearSavedExcelReports(): Promise<{
  removed: number;
  freedBytes: number;
}> {
  return clearAndroidPythonWorkbooks(0);
}

type MaintenanceOptions = {
  force?: boolean;
  aggressive?: boolean;
};

let activeMaintenanceJob: Promise<MaintenanceResult> | null = null;
let activeMaintenanceOptions: { force: boolean; aggressive: boolean } | null = null;
let pendingEscalatedOptions: { force: boolean; aggressive: boolean } | null = null;

export async function runStorageMaintenance(
  options?: MaintenanceOptions,
): Promise<MaintenanceResult> {
  const requested = {
    force: options?.force ?? false,
    aggressive: options?.aggressive ?? false,
  };

  if (activeMaintenanceJob) {
    const active = activeMaintenanceOptions;
    const needsEscalation =
      (requested.force && !active?.force) || (requested.aggressive && !active?.aggressive);
    if (!needsEscalation) {
      return activeMaintenanceJob;
    }
    pendingEscalatedOptions = {
      force: (pendingEscalatedOptions?.force ?? false) || requested.force,
      aggressive: (pendingEscalatedOptions?.aggressive ?? false) || requested.aggressive,
    };
    let firstResult: MaintenanceResult;
    try {
      firstResult = await activeMaintenanceJob;
    } catch (err) {
      pendingEscalatedOptions = null;
      throw err;
    }
    if (pendingEscalatedOptions) {
      const nextOptions = pendingEscalatedOptions;
      pendingEscalatedOptions = null;
      const followUp = await runStorageMaintenance(nextOptions);
      return {
        removedKeys: firstResult.removedKeys + followUp.removedKeys,
        freedBytes: firstResult.freedBytes + followUp.freedBytes,
      };
    }
    return firstResult;
  }

  activeMaintenanceOptions = requested;
  const job = executeStorageMaintenance(requested).finally(() => {
    if (activeMaintenanceJob === job) {
      activeMaintenanceJob = null;
      activeMaintenanceOptions = null;
    }
  });
  activeMaintenanceJob = job;
  return job;
}

async function executeStorageMaintenance(options?: {
  force?: boolean;
  aggressive?: boolean;
}): Promise<MaintenanceResult> {
  const force = options?.force ?? false;
  const aggressive = options?.aggressive ?? false;

  if (!force) {
    const rawLast =
      (await getMetaValue(META_MAINTENANCE_KEY).catch(() => null)) ??
      (await AsyncStorage.getItem(LEGACY_MAINTENANCE_KEY).catch(() => null));
    const last = rawLast ? Number(rawLast) : 0;
    if (Number.isFinite(last) && Date.now() - last < MAINTENANCE_INTERVAL_MS) {
      return { removedKeys: 0, freedBytes: 0 };
    }
  }

  await Promise.all([useSaved.getState().load(), useResearch.getState().load()]);

  // Never run destructive pruning if either store failed to load or is not ready
  // (could misidentify protected IDs as empty)
  if (
    !useSaved.getState().ready ||
    useSaved.getState().error ||
    !useResearch.getState().ready ||
    useResearch.getState().storageError
  ) {
    return { removedKeys: 0, freedBytes: 0 };
  }

  // Prune stale transient search/radar/python/channel sessions older than 14 days
  const research = useResearch.getState();
  const staleCutoff = Date.now() - 14 * 24 * 60 * 60 * 1000;
  if (research.lastSearch && research.lastSearch.savedAt < staleCutoff) {
    research.setLastSearch(null);
  }
  if (research.lastRadarSearch && research.lastRadarSearch.savedAt < staleCutoff) {
    research.setLastRadarSearch(null);
  }
  if (research.lastPythonScout && research.lastPythonScout.savedAt < staleCutoff) {
    research.setLastPythonScout(null);
  }
  if (research.lastChannelAnalysis && research.lastChannelAnalysis.savedAt < staleCutoff) {
    research.setLastChannelAnalysis(null);
  }

  // 1. Prune SQLite caches in discrete background-priority steps so critical user writes
  //    (bookmarks, notes, settings) can preempt between phases without waiting for a full sweep.
  //    Re-read protected IDs right before each phase so items saved while yielding are never pruned.
  const articlesPruned = await runBgStep(() => {
    const { storyIds } = getProtectedIds();
    return pruneCachedArticles(storyIds, {
      maxUnprotected: MAX_UNPROTECTED_ARTICLES,
      maxAgeMs: MAX_ARTICLE_AGE_MS,
      aggressive,
    });
  });
  const storyFaPruned = await runBgStep(() => {
    const { storyIds } = getProtectedIds();
    return pruneCachedTranslations('story', storyIds, {
      maxUnprotected: MAX_UNPROTECTED_STORY_FA,
      maxAgeMs: MAX_TRANSLATION_AGE_MS,
      aggressive,
    });
  });
  const videoFaPruned = await runBgStep(() => {
    const { videoIds } = getProtectedIds();
    return pruneCachedTranslations('video', videoIds, {
      maxUnprotected: MAX_UNPROTECTED_VIDEO_FA,
      maxAgeMs: MAX_TRANSLATION_AGE_MS,
      aggressive,
    });
  });
  const articleFaPruned = await runBgStep(() => {
    const { storyIds } = getProtectedIds();
    return pruneCachedTranslations('article', storyIds, {
      maxUnprotected: MAX_UNPROTECTED_ARTICLE_FA,
      maxAgeMs: MAX_TRANSLATION_AGE_MS,
      aggressive,
    });
  });
  await runBgStep(async () => {
    const latestCustom = useResearch.getState().customSources;
    await pruneDeskSourcesNotIn(
      'space',
      [...sources.space, ...latestCustom.space].map((s) => s.name),
    );
    await pruneDeskSourcesNotIn(
      'youtube',
      [...sources.youtube, ...latestCustom.youtube].map((s) => s.name),
    );
  }).catch(() => undefined);
  await runBgStep(() => pruneMigrationQuarantine()).catch(() => undefined);
  pruneExpiredImageFailures();
  const workbooksPruned = await runBgStep(() => pruneAndroidPythonWorkbooks()).catch(() => 0);

  let removedKeys =
    articlesPruned.removedCount +
    storyFaPruned.removedCount +
    videoFaPruned.removedCount +
    articleFaPruned.removedCount +
    workbooksPruned;
  let freedBytes =
    articlesPruned.freedBytes +
    storyFaPruned.freedBytes +
    videoFaPruned.freedBytes +
    articleFaPruned.freedBytes;

  // 2. Sweep any leftover legacy AsyncStorage article/translation cache keys from v1
  let legacySweepFailed = false;
  try {
    const { storyIds, videoIds } = getProtectedIds();
    const allKeys = await AsyncStorage.getAllKeys();
    const legacyToRemove: string[] = [];
    for (const k of allKeys) {
      if (k.startsWith(LEGACY_ARTICLE_PREFIX)) {
        if (!storyIds.has(k.slice(LEGACY_ARTICLE_PREFIX.length))) {
          legacyToRemove.push(k);
        }
      } else if (k.startsWith(LEGACY_STORY_FA_PREFIX)) {
        if (!storyIds.has(k.slice(LEGACY_STORY_FA_PREFIX.length))) {
          legacyToRemove.push(k);
        }
      } else if (k.startsWith(LEGACY_VIDEO_FA_PREFIX)) {
        if (!videoIds.has(k.slice(LEGACY_VIDEO_FA_PREFIX.length))) {
          legacyToRemove.push(k);
        }
      } else if (k.startsWith(LEGACY_ARTICLE_FA_PREFIX)) {
        if (!storyIds.has(k.slice(LEGACY_ARTICLE_FA_PREFIX.length))) {
          legacyToRemove.push(k);
        }
      }
    }

    if (legacyToRemove.length > 0) {
      const chunkSize = 80;
      for (let i = 0; i < legacyToRemove.length; i += chunkSize) {
        const chunk = legacyToRemove.slice(i, i + chunkSize);
        const entries = await AsyncStorage.multiGet(chunk);
        // Re-check protected IDs right before removal so items saved during the async sweep are preserved.
        const latestProtected = getProtectedIds();
        const safeEntries = entries.filter(([k]) => {
          if (k.startsWith(LEGACY_ARTICLE_PREFIX)) {
            return !latestProtected.storyIds.has(k.slice(LEGACY_ARTICLE_PREFIX.length));
          }
          if (k.startsWith(LEGACY_STORY_FA_PREFIX)) {
            return !latestProtected.storyIds.has(k.slice(LEGACY_STORY_FA_PREFIX.length));
          }
          if (k.startsWith(LEGACY_VIDEO_FA_PREFIX)) {
            return !latestProtected.videoIds.has(k.slice(LEGACY_VIDEO_FA_PREFIX.length));
          }
          if (k.startsWith(LEGACY_ARTICLE_FA_PREFIX)) {
            return !latestProtected.storyIds.has(k.slice(LEGACY_ARTICLE_FA_PREFIX.length));
          }
          return true;
        });
        if (safeEntries.length === 0) continue;
        const safeKeys = safeEntries.map(([k]) => k);
        try {
          await AsyncStorage.multiRemove(safeKeys);
          for (const [, val] of safeEntries) {
            freedBytes += (val?.length ?? 0) * 2;
          }
          removedKeys += safeKeys.length;
        } catch {
          legacySweepFailed = true;
        }
      }
    }
  } catch {
    legacySweepFailed = true;
  }

  await runBgStep(() =>
    optimizeDatabase(aggressive || removedKeys >= 100 || freedBytes >= 1_000_000),
  ).catch(() => undefined);
  if (!legacySweepFailed) {
    await setMetaValue(META_MAINTENANCE_KEY, String(Date.now())).catch(() => undefined);
  }
  await AsyncStorage.removeItem(LEGACY_MAINTENANCE_KEY).catch(() => undefined);
  return { removedKeys, freedBytes };
}

export async function downloadProjectOfflinePack(
  stories: Story[],
  onProgress?: (progress: OfflinePackProgress) => void,
  signal?: AbortSignal,
): Promise<OfflinePackProgress & { cancelled?: boolean }> {
  const total = stories.length;
  let done = 0;
  let failed = 0;
  let failedTranslations = 0;
  onProgress?.({ done, total, failed, failedTranslations });

  for (const story of stories) {
    if (signal?.aborted) {
      return { done, total, failed, failedTranslations, cancelled: true };
    }
    try {
      const article = await fetchFullArticle(story, {
        forceRefresh: false,
        requirePersist: true,
        signal,
      });
      if (signal?.aborted) {
        return { done, total, failed, failedTranslations, cancelled: true };
      }
      let storyTranslateFailed = false;
      try {
        await translateStory(story, signal);
      } catch (err) {
        if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
          return { done, total, failed, failedTranslations, cancelled: true };
        }
        storyTranslateFailed = true;
      }
      if (article.paragraphs.length > 0 && !signal?.aborted) {
        try {
          await translateArticleText(
            story.id,
            story.title,
            article.paragraphs.slice(0, 20),
            signal,
          );
        } catch (err) {
          if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
            return { done, total, failed, failedTranslations, cancelled: true };
          }
          storyTranslateFailed = true;
        }
      }
      if (storyTranslateFailed) {
        failedTranslations += 1;
      }
    } catch (err) {
      if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
        return { done, total, failed, failedTranslations, cancelled: true };
      }
      failed += 1;
    }
    done += 1;
    onProgress?.({ done, total, failed, failedTranslations });
  }

  return { done, total, failed, failedTranslations };
}
