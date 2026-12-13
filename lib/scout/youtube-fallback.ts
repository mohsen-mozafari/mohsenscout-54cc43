import { getMetaValue, setMetaValue } from './db';
import { DAY, type Story } from './feed';
import { HttpError, TimeoutError } from './network';
import {
  defaultOptions,
  extractYouTubeVideoId,
  YouTubeQuotaLimitError,
  type Options,
  type Video,
} from './youtube';

export const YOUTUBE_QUERY_CACHE_META_KEY = 'yt:query_cache:v1';
export const YOUTUBE_QUERY_CACHE_MAX_ENTRIES = 24;
export const YOUTUBE_QUERY_CACHE_TTL_MS = 14 * DAY;

export type CachedYouTubeQueryEntry = {
  cacheKey: string;
  query: string;
  options: Options;
  items: Video[];
  savedAt: number;
};

export type YouTubeFallbackSource = 'cache' | 'public_feeds' | 'library';

export type YouTubeFallbackResult = {
  items: Video[];
  source: YouTubeFallbackSource;
  matchedQuery?: string;
  savedAt?: number;
};

export type YouTubeFallbackSources = {
  cachedEntries?: CachedYouTubeQueryEntry[];
  feedStories?: Story[];
  savedVideos?: Video[];
  lastSearch?: {
    query: string;
    options?: Partial<Options>;
    items: Video[];
    savedAt: number;
  } | null;
  lastRadarSearch?: {
    query: string;
    items: Video[];
    savedAt: number;
  } | null;
};

let cacheWriteChain: Promise<unknown> = Promise.resolve();

function enqueueCacheOp<T>(fn: () => Promise<T>): Promise<T> {
  const next = cacheWriteChain.then(fn, fn);
  cacheWriteChain = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

export function normalizeYouTubeCacheOptions(options?: Partial<Options>): Options {
  return {
    ...defaultOptions,
    ...options,
  };
}

export function normalizeYouTubeCacheKey(query: string, options?: Partial<Options>): string {
  const opts = normalizeYouTubeCacheOptions(options);
  return JSON.stringify([
    query.trim().toLowerCase(),
    opts.order,
    opts.duration,
    opts.days,
    opts.definition ?? 'any',
    opts.caption ?? 'any',
    opts.eventType ?? 'any',
    opts.language ?? '',
    opts.regionCode ?? '',
  ]);
}

function isValidVideo(value: unknown): value is Video {
  if (!value || typeof value !== 'object') return false;
  return (
    'id' in value &&
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    'title' in value &&
    typeof value.title === 'string' &&
    'channel' in value &&
    typeof value.channel === 'string' &&
    'stats' in value &&
    Array.isArray(value.stats)
  );
}

function isValidCacheEntry(value: unknown): value is CachedYouTubeQueryEntry {
  if (!value || typeof value !== 'object') return false;
  return (
    'cacheKey' in value &&
    typeof value.cacheKey === 'string' &&
    'query' in value &&
    typeof value.query === 'string' &&
    'savedAt' in value &&
    typeof value.savedAt === 'number' &&
    Number.isFinite(value.savedAt) &&
    'items' in value &&
    Array.isArray(value.items)
  );
}

export function pruneYouTubeQueryCacheEntries(
  entries: CachedYouTubeQueryEntry[],
  now = Date.now(),
  maxAgeMs = YOUTUBE_QUERY_CACHE_TTL_MS,
  maxEntries = YOUTUBE_QUERY_CACHE_MAX_ENTRIES,
): CachedYouTubeQueryEntry[] {
  if (maxAgeMs <= 0 || maxEntries <= 0) return [];
  const cutoff = now - maxAgeMs;
  const byKey = new Map<string, CachedYouTubeQueryEntry>();
  const sorted = [...entries]
    .filter(isValidCacheEntry)
    .filter((entry) => entry.savedAt >= cutoff && entry.items.length > 0)
    .sort((a, b) => b.savedAt - a.savedAt);

  for (const entry of sorted) {
    if (byKey.size >= maxEntries) break;
    const items = entry.items.filter(isValidVideo).slice(0, 50);
    if (items.length === 0) continue;
    const normalizedOptions = normalizeYouTubeCacheOptions(entry.options);
    const cacheKey = entry.cacheKey || normalizeYouTubeCacheKey(entry.query, normalizedOptions);
    if (!byKey.has(cacheKey)) {
      byKey.set(cacheKey, {
        cacheKey,
        query: entry.query,
        options: normalizedOptions,
        items,
        savedAt: entry.savedAt,
      });
    }
  }
  return Array.from(byKey.values());
}

export function upsertYouTubeQueryCacheEntries(
  entries: CachedYouTubeQueryEntry[],
  input: {
    query: string;
    options?: Partial<Options>;
    items: Video[];
    savedAt?: number;
  },
): CachedYouTubeQueryEntry[] {
  const cleanQuery = input.query.trim();
  const validItems = input.items.filter(isValidVideo).slice(0, 50);
  if (!cleanQuery || validItems.length === 0) {
    return pruneYouTubeQueryCacheEntries(entries);
  }
  const normalizedOptions = normalizeYouTubeCacheOptions(input.options);
  const cacheKey = normalizeYouTubeCacheKey(cleanQuery, normalizedOptions);
  const nextEntry: CachedYouTubeQueryEntry = {
    cacheKey,
    query: cleanQuery,
    options: normalizedOptions,
    items: validItems,
    savedAt: input.savedAt ?? Date.now(),
  };
  const filtered = entries.filter((item) => item.cacheKey !== cacheKey);
  return pruneYouTubeQueryCacheEntries([nextEntry, ...filtered], nextEntry.savedAt);
}

async function readRawCacheEntries(): Promise<CachedYouTubeQueryEntry[]> {
  const raw = await getMetaValue(YOUTUBE_QUERY_CACHE_META_KEY).catch(() => null);
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValidCacheEntry);
  } catch {
    return [];
  }
}

export async function loadPersistedYouTubeQueryCache(
  now = Date.now(),
): Promise<CachedYouTubeQueryEntry[]> {
  return enqueueCacheOp(async () => {
    const raw = await readRawCacheEntries();
    return pruneYouTubeQueryCacheEntries(raw, now);
  });
}

export async function recordAndPersistYouTubeQueryCache(
  query: string,
  options: Partial<Options>,
  items: Video[],
  now = Date.now(),
): Promise<void> {
  if (!query.trim() || items.length === 0) return;
  await enqueueCacheOp(async () => {
    const existing = await readRawCacheEntries();
    const updated = upsertYouTubeQueryCacheEntries(existing, {
      query,
      options,
      items,
      savedAt: now,
    });
    await setMetaValue(YOUTUBE_QUERY_CACHE_META_KEY, JSON.stringify(updated)).catch(() => undefined);
  });
}

export async function prunePersistedYouTubeQueryCache(
  maxAgeMs = YOUTUBE_QUERY_CACHE_TTL_MS,
  now = Date.now(),
): Promise<number> {
  return enqueueCacheOp(async () => {
    const existing = await readRawCacheEntries();
    if (existing.length === 0) return 0;
    const kept = pruneYouTubeQueryCacheEntries(existing, now, maxAgeMs);
    const removed = Math.max(0, existing.length - kept.length);
    if (removed > 0) {
      await setMetaValue(YOUTUBE_QUERY_CACHE_META_KEY, JSON.stringify(kept)).catch(
        () => undefined,
      );
    }
    return removed;
  });
}

export async function clearPersistedYouTubeQueryCache(): Promise<void> {
  await enqueueCacheOp(async () => {
    await setMetaValue(YOUTUBE_QUERY_CACHE_META_KEY, '[]').catch(() => undefined);
  });
}

export function isYouTubeFallbackEligible(error: unknown): boolean {
  if (!error) return false;
  if (error instanceof Error && error.name === 'AbortError') return false;
  if (error instanceof YouTubeQuotaLimitError || error instanceof TimeoutError) return true;
  if (error instanceof HttpError) {
    return (
      error.status === 401 ||
      error.status === 403 ||
      error.status === 429 ||
      error.status >= 500
    );
  }
  if (error instanceof TypeError) return true;
  if (error instanceof Error) {
    const text = `${error.name} ${error.message}`.toLowerCase();
    return /quota|dailylimit|ratelimit|key|forbidden|permission_denied|service_disabled|accessnotconfigured|unexpected response|timed out|timeout|network|offline|fetch|econn|enotfound|http 4|http 5/.test(
      text,
    );
  }
  return false;
}

export function youtubeStoriesToVideos(stories: Story[]): Video[] {
  const seen = new Set<string>();
  const videos: Video[] = [];
  for (const story of stories) {
    const id =
      extractYouTubeVideoId(story.url ?? '') ?? extractYouTubeVideoId(story.id ?? '');
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const dateIso =
      typeof story.date === 'number' && Number.isFinite(story.date) && story.date > 0
        ? new Date(story.date).toISOString()
        : undefined;
    videos.push({
      id,
      title: story.title,
      description: story.summary || story.body || '',
      channel: story.source,
      date: dateIso,
      image: story.image ?? `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      stats: [],
    });
  }
  return videos;
}

function parseDurationSeconds(duration?: string): number | null {
  if (!duration) return null;
  if (duration.toUpperCase() === 'LIVE') return null;
  const parts = duration.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

function extractStatCount(video: Video, label: string): number {
  const found = video.stats.find((s) => s.label === label)?.count;
  const num = found ? Number(found) : NaN;
  return Number.isFinite(num) ? num : -1;
}

function matchesDurationFilter(
  video: Video,
  duration: Options['duration'] | undefined,
): boolean {
  if (!duration || duration === 'any') return true;
  const sec = parseDurationSeconds(video.duration);
  // Keep items lacking duration metadata (e.g. RSS Atom feed entries) rather than dropping them blindly.
  if (sec === null) return true;
  if (duration === 'short') return sec < 240;
  if (duration === 'medium') return sec >= 240 && sec <= 1200;
  return sec > 1200;
}

function matchesDaysFilter(
  video: Video,
  days: number | undefined,
  now: number,
): boolean {
  if (!days || days <= 0) return true;
  if (!video.date) return true;
  const ms = Date.parse(video.date);
  if (!Number.isFinite(ms)) return true;
  return ms >= now - days * DAY;
}

function sortFallbackVideos(videos: Video[], order: Options['order'] | undefined): Video[] {
  if (!order || order === 'relevance') return videos;
  return [...videos].sort((a, b) => {
    if (order === 'viewCount') {
      return extractStatCount(b, 'views') - extractStatCount(a, 'views');
    }
    if (order === 'rating') {
      return extractStatCount(b, 'likes') - extractStatCount(a, 'likes');
    }
    const ta = Date.parse(a.date ?? '') || 0;
    const tb = Date.parse(b.date ?? '') || 0;
    return tb - ta;
  });
}

function tokenizeQuery(query: string): string[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [];
  const rawTokens = normalized
    .split(/[\s,.;:!?()[\]{}"'«»|/\\+-]+/)
    .map((t) => t.trim())
    .filter(Boolean);
  const meaningful = rawTokens.filter((t) => t.length >= 2);
  return meaningful.length > 0 ? [...new Set(meaningful)] : [...new Set(rawTokens)];
}

export function searchYouTubeFallback(
  query: string,
  options: Partial<Options> | undefined,
  sources: YouTubeFallbackSources,
  now = Date.now(),
): YouTubeFallbackResult {
  const cleanQuery = query.trim();
  const normQuery = cleanQuery.toLowerCase();
  const opts = normalizeYouTubeCacheOptions(options);
  const maxItems = Math.min(50, Math.max(5, opts.count || 25));

  const feedVideos = youtubeStoriesToVideos(sources.feedStories ?? []);
  const savedVideos = (sources.savedVideos ?? []).filter(isValidVideo);
  const cachedEntries = pruneYouTubeQueryCacheEntries(sources.cachedEntries ?? [], now);

  // 1. Direct YouTube video ID or URL lookup
  const directId = extractYouTubeVideoId(cleanQuery);
  if (directId) {
    const pools: Array<{ source: YouTubeFallbackSource; videos: Video[] }> = [
      { source: 'cache', videos: cachedEntries.flatMap((e) => e.items) },
      ...(sources.lastSearch
        ? [{ source: 'cache' as const, videos: sources.lastSearch.items }]
        : []),
      ...(sources.lastRadarSearch
        ? [{ source: 'cache' as const, videos: sources.lastRadarSearch.items }]
        : []),
      { source: 'public_feeds', videos: feedVideos },
      { source: 'library', videos: savedVideos },
    ];
    for (const pool of pools) {
      const hit = pool.videos.find((v) => v.id === directId);
      if (hit) {
        return { items: [hit], source: pool.source, matchedQuery: cleanQuery };
      }
    }
    return { items: [], source: 'cache' };
  }

  if (!normQuery) {
    return { items: [], source: 'cache' };
  }

  // 2. Exact cache key match, or same query string in persisted cache / last sessions
  const targetKey = normalizeYouTubeCacheKey(cleanQuery, opts);
  const exactEntry = cachedEntries.find((e) => e.cacheKey === targetKey);
  if (exactEntry && exactEntry.items.length > 0) {
    return {
      items: exactEntry.items.slice(0, maxItems),
      source: 'cache',
      matchedQuery: exactEntry.query,
      savedAt: exactEntry.savedAt,
    };
  }

  const sameQueryEntry = cachedEntries.find((e) => e.query.trim().toLowerCase() === normQuery);
  if (sameQueryEntry) {
    const filtered = sortFallbackVideos(
      sameQueryEntry.items.filter(
        (v) => matchesDurationFilter(v, opts.duration) && matchesDaysFilter(v, opts.days, now),
      ),
      opts.order,
    );
    if (filtered.length > 0) {
      return {
        items: filtered.slice(0, maxItems),
        source: 'cache',
        matchedQuery: sameQueryEntry.query,
        savedAt: sameQueryEntry.savedAt,
      };
    }
  }

  if (
    sources.lastSearch &&
    sources.lastSearch.query.trim().toLowerCase() === normQuery &&
    sources.lastSearch.items.length > 0
  ) {
    const filtered = sortFallbackVideos(
      sources.lastSearch.items.filter(
        (v) => matchesDurationFilter(v, opts.duration) && matchesDaysFilter(v, opts.days, now),
      ),
      opts.order,
    );
    if (filtered.length > 0) {
      return {
        items: filtered.slice(0, maxItems),
        source: 'cache',
        matchedQuery: sources.lastSearch.query,
        savedAt: sources.lastSearch.savedAt,
      };
    }
  }

  if (
    sources.lastRadarSearch &&
    sources.lastRadarSearch.query.trim().toLowerCase() === normQuery &&
    sources.lastRadarSearch.items.length > 0
  ) {
    const filtered = sortFallbackVideos(
      sources.lastRadarSearch.items.filter(
        (v) => matchesDurationFilter(v, opts.duration) && matchesDaysFilter(v, opts.days, now),
      ),
      opts.order,
    );
    if (filtered.length > 0) {
      return {
        items: filtered.slice(0, maxItems),
        source: 'cache',
        matchedQuery: sources.lastRadarSearch.query,
        savedAt: sources.lastRadarSearch.savedAt,
      };
    }
  }

  // 3. Token-scored fuzzy match across public feeds, cached searches, and saved library
  const tokens = tokenizeQuery(cleanQuery);
  const candidates = new Map<
    string,
    {
      video: Video;
      score: number;
      source: YouTubeFallbackSource;
      matchedQuery?: string;
      savedAt?: number;
    }
  >();

  const consider = (
    video: Video,
    source: YouTubeFallbackSource,
    originQuery?: string,
    savedAt?: number,
  ) => {
    if (!matchesDurationFilter(video, opts.duration) || !matchesDaysFilter(video, opts.days, now)) {
      return;
    }
    const titleLower = video.title.toLowerCase();
    const channelLower = video.channel.toLowerCase();
    const descLower = video.description.toLowerCase();
    const originLower = (originQuery ?? '').toLowerCase();

    let score = 0;
    if (titleLower.includes(normQuery)) score += 14;
    if (channelLower.includes(normQuery)) score += 9;
    if (descLower.includes(normQuery)) score += 4;
    if (originLower && originLower.includes(normQuery)) score += 7;

    let tokenHits = 0;
    for (const token of tokens) {
      let matchedToken = false;
      if (titleLower.includes(token)) {
        score += 5;
        matchedToken = true;
      }
      if (channelLower.includes(token)) {
        score += 3;
        matchedToken = true;
      }
      if (descLower.includes(token)) {
        score += 2;
        matchedToken = true;
      }
      if (originLower.includes(token)) {
        score += 3;
        matchedToken = true;
      }
      if (matchedToken) tokenHits += 1;
    }

    if (score <= 0 || tokenHits === 0) return;
    if (tokenHits === tokens.length && tokens.length > 1) {
      score += 6;
    }

    const existing = candidates.get(video.id);
    if (!existing || score > existing.score) {
      candidates.set(video.id, {
        video,
        score,
        source,
        matchedQuery: originQuery,
        savedAt,
      });
    }
  };

  for (const entry of cachedEntries) {
    for (const video of entry.items) {
      consider(video, 'cache', entry.query, entry.savedAt);
    }
  }
  if (sources.lastSearch) {
    for (const video of sources.lastSearch.items) {
      consider(video, 'cache', sources.lastSearch.query, sources.lastSearch.savedAt);
    }
  }
  if (sources.lastRadarSearch) {
    for (const video of sources.lastRadarSearch.items) {
      consider(video, 'cache', sources.lastRadarSearch.query, sources.lastRadarSearch.savedAt);
    }
  }
  for (const video of feedVideos) {
    consider(video, 'public_feeds');
  }
  for (const video of savedVideos) {
    consider(video, 'library');
  }

  const ranked = Array.from(candidates.values()).sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const tb = Date.parse(b.video.date ?? '') || 0;
    const ta = Date.parse(a.video.date ?? '') || 0;
    return tb - ta;
  });

  if (ranked.length === 0) {
    return { items: [], source: 'cache' };
  }

  const items = sortFallbackVideos(
    ranked.slice(0, maxItems).map((r) => r.video),
    opts.order === 'relevance' ? undefined : opts.order,
  );
  const top = ranked[0];
  return {
    items,
    source: top.source,
    matchedQuery: top.matchedQuery,
    savedAt: top.savedAt,
  };
}

export function buildYouTubeFallbackNotice(
  result: YouTubeFallbackResult,
  options: { error?: unknown; missingKey?: boolean } = {},
): string {
  const sourceLabel =
    result.source === 'cache'
      ? result.matchedQuery
        ? `cached search "${result.matchedQuery}"`
        : 'cached searches'
      : result.source === 'public_feeds'
        ? 'public YouTube feeds'
        : 'saved library videos';

  if (options.missingKey) {
    return `No API key configured — showing ${result.items.length} matching ${
      result.items.length === 1 ? 'result' : 'results'
    } from ${sourceLabel}.`;
  }
  const err = options.error;
  if (err instanceof YouTubeQuotaLimitError) {
    return `YouTube API quota limit reached — showing ${result.items.length} fallback ${
      result.items.length === 1 ? 'result' : 'results'
    } from ${sourceLabel}.`;
  }
  if (err instanceof HttpError) {
    const reason = err.reason.toLowerCase();
    if (/quota|dailylimit/.test(reason) || err.status === 429) {
      return `YouTube API quota/rate limit reached — showing ${result.items.length} fallback ${
        result.items.length === 1 ? 'result' : 'results'
      } from ${sourceLabel}.`;
    }
    if (err.status === 401 || err.status === 403) {
      return `YouTube API key issue — showing ${result.items.length} fallback ${
        result.items.length === 1 ? 'result' : 'results'
      } from ${sourceLabel}.`;
    }
  }
  return `YouTube API unavailable — showing ${result.items.length} offline/fallback ${
    result.items.length === 1 ? 'result' : 'results'
  } from ${sourceLabel}.`;
}

function normalizeChannelNeedle(value: string): string {
  return value.trim().toLowerCase().replace(/^@/, '');
}

export function matchesCachedChannelTarget(
  input: string,
  cached: { input: string; channelId: string; title: string },
): boolean {
  const needle = normalizeChannelNeedle(input);
  if (!needle) return false;
  if (
    needle === normalizeChannelNeedle(cached.input) ||
    needle === normalizeChannelNeedle(cached.channelId) ||
    needle === normalizeChannelNeedle(cached.title)
  ) {
    return true;
  }
  return needle.includes(cached.channelId.toLowerCase());
}
