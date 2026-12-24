import { decodeHTML } from 'entities';
import { z } from 'zod';
import { HttpError, request, TimeoutError } from './network';
import { DAY, httpUrl } from './feed';
import { URL, URLSearchParams } from './urls';

class UnexpectedApiResponse extends Error {}

const text = z.string().optional();
const thumbnail = z.object({ url: text }).optional();
const snippet = z
  .object({
    title: text,
    description: text,
    channelId: text,
    channelTitle: text,
    publishedAt: text,
    liveBroadcastContent: text,
    thumbnails: z
      .object({
        default: thumbnail,
        medium: thumbnail,
        high: thumbnail,
        standard: thumbnail,
        maxres: thumbnail,
      })
      .optional(),
  })
  .optional();
const detailsSchema = z.object({
  id: z.string(),
  snippet,
  statistics: z.object({ viewCount: text, likeCount: text, commentCount: text }).optional(),
  contentDetails: z
    .object({
      duration: text,
      definition: text,
      caption: text,
    })
    .optional(),
});
const hitSchema = z.object({ id: z.object({ videoId: text }).optional(), snippet });
const reasons = z.array(z.object({ reason: text })).optional();
const errorSchema = z.object({
  error: z.object({ status: text, errors: reasons, details: reasons }).optional(),
});
type Hit = z.infer<typeof hitSchema>;
type Details = z.infer<typeof detailsSchema>;
export type Video = {
  id: string;
  title: string;
  description: string;
  channel: string;
  channelId?: string;
  date?: string;
  image?: string;
  duration?: string;
  isHd?: boolean;
  hasCaptions?: boolean;
  liveStatus?: 'live' | 'upcoming';
  stats: { label: string; count: string }[];
};
export type Options = {
  order: 'relevance' | 'date' | 'viewCount' | 'rating';
  duration: 'any' | 'short' | 'medium' | 'long';
  days: number;
  count: number;
  definition?: 'any' | 'high';
  caption?: 'any' | 'closedCaption';
  eventType?: 'any' | 'live' | 'upcoming';
  language?: '' | 'en' | 'fa';
  regionCode?: '' | 'US' | 'GB' | 'DE' | 'JP' | 'IR';
};
export const defaultOptions: Options = {
  order: 'relevance',
  duration: 'any',
  days: 0,
  count: 25,
  definition: 'any',
  caption: 'any',
  eventType: 'any',
  language: '',
  regionCode: '',
};
export type YouTubeApiRequestKind = 'search' | 'details' | 'direct';
export type YouTubeApiRequestGuard = (kind: YouTubeApiRequestKind) => boolean;

export class YouTubeQuotaLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'YouTubeQuotaLimitError';
  }
}

export type QuotaBucketDelta = {
  searchRequests?: number;
  detailRequests?: number;
  directLookups?: number;
  keyTests?: number;
  paginationRequests?: number;
  uncertainRequests?: number;
  uncertainSearchCalls?: number;
  uncertainGeneralRequests?: number;
};
export type VideoPage = {
  items: Video[];
  next?: string;
  /** General YouTube Data API v3 units consumed (videos.list = 1 unit). */
  quotaCost?: number;
  /** Independent Search Queries calls consumed (search.list = 1 call). */
  searchCallsCost?: number;
  quotaBuckets?: QuotaBucketDelta;
  fromCache?: boolean;
  partiallyEnriched?: boolean;
  enrichmentWarning?: string;
};
const videoId = /^[\w-]{11}$/;
const plainLowerWord = /^[a-z]+(?:[-_][a-z]+)*$/;
const plainUpperWord = /^[A-Z]+(?:[-_][A-Z]+)*$/;
const plainTitleWord = /^[A-Z][a-z]+(?:[-_][A-Za-z]+)*$/;

function isLikelyRawVideoId(candidate: string): boolean {
  if (!videoId.test(candidate)) return false;
  if (!/\d/.test(candidate)) {
    if (
      plainLowerWord.test(candidate) ||
      plainUpperWord.test(candidate) ||
      plainTitleWord.test(candidate)
    ) {
      return false;
    }
  }
  return true;
}

export function extractYouTubeVideoId(input: string): string | undefined {
  const trimmed = input.trim();
  if (!trimmed) return undefined;
  if (isLikelyRawVideoId(trimmed)) return trimmed;
  try {
    const parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    const host = parsed.hostname.toLowerCase();
    if (host === 'youtu.be') {
      const id = parsed.pathname.replace(/^\/+/, '').split('/')[0];
      return id && videoId.test(id) ? id : undefined;
    }
    if (host === 'youtube.com' || host.endsWith('.youtube.com')) {
      const v = parsed.searchParams.get('v');
      if (v && videoId.test(v)) return v;
      const pathMatch = parsed.pathname.match(/^\/(?:shorts|live|embed|v)\/([\w-]{11})(?:\/|$)/);
      if (pathMatch?.[1]) return pathMatch[1];
    }
  } catch {
    return undefined;
  }
  return undefined;
}
const cache = new Map<string, { value: VideoPage; until: number }>();
const channelSubscriberSchema = z.object({
  id: z.string(),
  statistics: z
    .object({
      subscriberCount: text,
      hiddenSubscriberCount: z.boolean().optional(),
    })
    .optional(),
});
const channelSubsCache = new Map<string, { value: number | null; until: number }>();
const CHANNEL_SUBS_TTL_MS = 30 * 60_000;
const CHANNEL_SUBS_MAX_ENTRIES = 500;
let cacheEpoch = 0;
export const clearVideoCache = () => {
  cacheEpoch += 1;
  cache.clear();
  channelSubsCache.clear();
};
function setCacheEntry(key: string, value: VideoPage, epoch: number) {
  if (epoch !== cacheEpoch) return;
  if (cache.size >= 40) {
    const first = cache.keys().next().value;
    if (first) cache.delete(first);
  }
  cache.set(key, { value, until: Date.now() + 8 * 60_000 });
}
function setChannelSubCache(channelId: string, value: number | null, epoch: number) {
  if (epoch !== cacheEpoch) return;
  channelSubsCache.delete(channelId);
  channelSubsCache.set(channelId, { value, until: Date.now() + CHANNEL_SUBS_TTL_MS });
  if (channelSubsCache.size > CHANNEL_SUBS_MAX_ENTRIES) {
    const oldest = channelSubsCache.keys().next().value;
    if (oldest) channelSubsCache.delete(oldest);
  }
}
async function api<T>(
  schema: z.ZodType<T>,
  endpoint: 'search' | 'videos' | 'channels',
  params: Record<string, string>,
  key: string,
  signal?: AbortSignal,
) {
  const headers: Record<string, string> = { 'X-Goog-Api-Key': key };
  return request(
    `https://youtube.googleapis.com/youtube/v3/${endpoint}?${new URLSearchParams(params)}`,
    async (res) => {
      const data: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        const info = errorSchema.safeParse(data).data?.error;
        throw new HttpError(
          res.status,
          info?.details?.[0]?.reason ?? info?.errors?.[0]?.reason ?? info?.status,
        );
      }
      const result = z
        .object({ items: z.array(schema).optional(), nextPageToken: text })
        .safeParse(data);
      if (!result.success) throw new UnexpectedApiResponse();
      return result.data;
    },
    { headers, signal },
    15000,
  );
}

/**
 * Fetches public subscriber counts for up to 50 unique channel IDs in a single
 * `channels.list` call (1 general API unit, 0 search calls) with a 30-min in-memory cache.
 * Hidden or unavailable subscriber counts are omitted from the returned map.
 */
export async function fetchChannelSubscribers(
  channelIds: string[],
  key: string,
  signal?: AbortSignal,
  onQuotaCharge?: (units: number, buckets: QuotaBucketDelta) => void,
  beforeApiRequest?: (kind: 'details') => boolean,
  onQuotaRelease?: (kind: 'details') => void,
): Promise<Record<string, number>> {
  const result: Record<string, number> = {};
  const uniqueIds = [
    ...new Set(channelIds.map((id) => id.trim()).filter((id) => /^UC[\w-]{20,}$/i.test(id))),
  ].slice(0, 50);
  if (uniqueIds.length === 0 || signal?.aborted) return result;

  const now = Date.now();
  const missing: string[] = [];
  for (const id of uniqueIds) {
    const cached = channelSubsCache.get(id);
    if (cached && cached.until > now) {
      if (cached.value !== null) result[id] = cached.value;
    } else {
      missing.push(id);
    }
  }
  if (missing.length === 0) return result;
  if (beforeApiRequest?.('details') === false) return result;

  const startEpoch = cacheEpoch;
  let charged = false;
  const chargeOnce = (units: number, buckets: QuotaBucketDelta) => {
    if (charged) return;
    charged = true;
    onQuotaCharge?.(units, buckets);
  };
  try {
    const response = await api(
      channelSubscriberSchema,
      'channels',
      {
        part: 'statistics',
        id: missing.join(','),
        fields: 'items(id,statistics(subscriberCount,hiddenSubscriberCount))',
      },
      key,
      signal,
    );
    chargeOnce(1, { detailRequests: 1 });
    const returned = new Set<string>();
    for (const item of response.items ?? []) {
      returned.add(item.id);
      const rawCount = item.statistics?.subscriberCount;
      const hidden = item.statistics?.hiddenSubscriberCount === true;
      if (!hidden && rawCount && /^\d+$/.test(rawCount)) {
        const parsed = Number(rawCount);
        if (Number.isSafeInteger(parsed) && parsed >= 0) {
          setChannelSubCache(item.id, parsed, startEpoch);
          result[item.id] = parsed;
          continue;
        }
      }
      setChannelSubCache(item.id, null, startEpoch);
    }
    for (const id of missing) {
      if (!returned.has(id)) setChannelSubCache(id, null, startEpoch);
    }
  } catch (err) {
    if (!signal?.aborted) {
      if (err instanceof HttpError || err instanceof UnexpectedApiResponse) {
        chargeOnce(1, { detailRequests: 1 });
      } else if (!(err instanceof Error && err.name === 'AbortError')) {
        chargeOnce(0, { uncertainRequests: 1, uncertainGeneralRequests: 1 });
      }
    }
  } finally {
    onQuotaRelease?.('details');
  }
  return result;
}
export async function testKey(
  key: string,
  signal?: AbortSignal,
  onQuotaCharge?: (units: number, buckets: QuotaBucketDelta) => void,
  beforeApiRequest?: (kind: 'direct') => boolean,
  onQuotaRelease?: (kind: 'direct') => void,
) {
  if (signal?.aborted) {
    throw makeAbortError();
  }
  if (beforeApiRequest?.('direct') === false) {
    throw new YouTubeQuotaLimitError(
      'The daily YouTube API quota has been reached. Wait for the Pacific-time quota reset before testing the key.',
    );
  }
  let charged = false;
  const chargeOnce = (units: number, buckets: QuotaBucketDelta) => {
    if (charged) return;
    charged = true;
    onQuotaCharge?.(units, buckets);
  };
  try {
    const res = await api(
      detailsSchema,
      'videos',
      { part: 'id', chart: 'mostPopular', maxResults: '1', fields: 'items(id)' },
      key,
      signal,
    );
    chargeOnce(1, { keyTests: 1 });
    return res;
  } catch (err) {
    if (!signal?.aborted) {
      if (err instanceof HttpError || err instanceof UnexpectedApiResponse) {
        chargeOnce(1, { keyTests: 1 });
      } else if (!(err instanceof Error && err.name === 'AbortError')) {
        chargeOnce(0, { uncertainRequests: 1, uncertainGeneralRequests: 1 });
      }
    }
    throw err;
  } finally {
    onQuotaRelease?.('direct');
  }
}
export function apiProblem(error: unknown) {
  if (error instanceof YouTubeQuotaLimitError) return error.message;
  if (error instanceof UnexpectedApiResponse)
    return 'YouTube returned an unexpected response. Try again.';
  if (error instanceof HttpError) {
    const reason = error.reason.toLowerCase();
    if (/quota|dailylimit/.test(reason))
      return 'YouTube API quota is exhausted. Try again after it resets.';
    if (error.status === 429 || /ratelimit/.test(reason))
      return 'YouTube is rate limiting requests. Wait a moment and try again.';
    if (/service_disabled|accessnotconfigured/.test(reason))
      return 'Enable YouTube Data API v3 for this key in Google Cloud.';
    if (error.status === 401 || /key|forbidden|permission_denied/.test(reason))
      return 'YouTube rejected this key or its restrictions. Check the key in Library.';
    return `YouTube could not complete the request (HTTP ${error.status}).`;
  }
  return error instanceof TimeoutError
    ? 'YouTube took too long to respond. Try again.'
    : 'Could not reach YouTube. Check your connection and try again.';
}
export const invalidKey = (error: unknown) =>
  error instanceof HttpError &&
  (error.status === 401 ||
    /key|forbidden|permission_denied|service_disabled|accessnotconfigured/i.test(error.reason));
export function mapVideos(hits: Hit[], details: Details[]): Video[] {
  const index = new Map(details.map((info) => [info.id, info]));
  const seen = new Set<string>();
  return hits.flatMap(({ id, snippet: searchSnippet }) => {
    const value = id?.videoId;
    if (!value || !videoId.test(value) || seen.has(value)) return [];
    seen.add(value);
    const info = index.get(value);
    const data = info?.snippet ?? searchSnippet;
    if (!data?.title) return [];
    const stats = Object.entries({
      views: info?.statistics?.viewCount,
      likes: info?.statistics?.likeCount,
      comments: info?.statistics?.commentCount,
    }).flatMap(([label, count]) =>
      count != null && /^\d+$/.test(count) ? [{ label, count }] : [],
    );
    const raw =
      data.thumbnails?.maxres?.url ??
      data.thumbnails?.standard?.url ??
      data.thumbnails?.high?.url ??
      data.thumbnails?.medium?.url ??
      data.thumbnails?.default?.url;
    const liveRaw = data.liveBroadcastContent;
    const liveStatus = liveRaw === 'live' || liveRaw === 'upcoming' ? liveRaw : undefined;
    const formattedDuration = formatDuration(info?.contentDetails?.duration);
    const duration =
      liveStatus === 'upcoming' && formattedDuration === 'LIVE' ? 'UPCOMING' : formattedDuration;
    return [
      {
        id: value,
        title: decodeHTML(data.title),
        description: decodeHTML(data.description ?? ''),
        channel: decodeHTML(data.channelTitle ?? ''),
        ...(data.channelId ? { channelId: data.channelId } : {}),
        date: data.publishedAt,
        image: raw ? httpUrl(raw) : undefined,
        duration,
        isHd: info?.contentDetails?.definition === 'hd' ? true : undefined,
        hasCaptions: info?.contentDetails?.caption === 'true' ? true : undefined,
        liveStatus,
        stats,
      },
    ];
  });
}
export function formatDuration(duration?: string) {
  if (duration === 'P0D') return 'LIVE';
  const match = duration?.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!match || !match.slice(1).some(Boolean)) return undefined;
  const hours = Number(match[1] ?? 0) * 24 + Number(match[2] ?? 0);
  const minutes = Number(match[3] ?? 0),
    seconds = Number(match[4] ?? 0)
      .toString()
      .padStart(2, '0');
  return hours
    ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`
    : `${minutes}:${seconds}`;
}
function makeAbortError(): Error {
  const err = new Error('Aborted');
  err.name = 'AbortError';
  return err;
}

export async function searchVideos(
  query: string,
  options: Options,
  key: string,
  token?: string,
  signal?: AbortSignal,
  dateAnchor = Date.now(),
  onQuotaCharge?: (units: number, buckets: QuotaBucketDelta) => void,
  beforeApiRequest?: YouTubeApiRequestGuard,
  onQuotaRelease?: (kind: 'search' | 'details' | 'direct') => void,
): Promise<VideoPage> {
  const startCacheEpoch = cacheEpoch;
  if (signal?.aborted) {
    throw makeAbortError();
  }
  const directId = !token ? extractYouTubeVideoId(query) : undefined;
  const cacheId = JSON.stringify([
    directId ?? query,
    options,
    token,
    options.days ? Math.floor(dateAnchor / 300000) : 0,
  ]);
  const cached = cache.get(cacheId);
  if (cached && cached.until > Date.now()) {
    return cached.value;
  }

  // Direct lookup by pasted YouTube URL or 11-char video ID (1 general API unit, 0 Search Queries).
  if (directId) {
    if (signal?.aborted) throw makeAbortError();
    if (beforeApiRequest?.('direct') === false) {
      throw new YouTubeQuotaLimitError(
        'The daily YouTube API quota has been reached. Try again after it resets.',
      );
    }
    let detail: { items?: Details[]; nextPageToken?: string };
    let directCharged = false;
    const chargeDirect = (units: number, buckets: QuotaBucketDelta) => {
      if (directCharged) return;
      directCharged = true;
      onQuotaCharge?.(units, buckets);
    };
    try {
      detail = await api(
        detailsSchema,
        'videos',
        { part: 'snippet,statistics,contentDetails', id: directId },
        key,
        signal,
      );
      chargeDirect(1, { directLookups: 1 });
    } catch (err) {
      if (!signal?.aborted) {
        if (err instanceof HttpError || err instanceof UnexpectedApiResponse) {
          chargeDirect(1, { directLookups: 1 });
        } else if (!(err instanceof Error && err.name === 'AbortError')) {
          chargeDirect(0, { uncertainRequests: 1, uncertainGeneralRequests: 1 });
        }
      }
      throw err;
    } finally {
      onQuotaRelease?.('direct');
    }
    if (signal?.aborted) throw makeAbortError();
    const hits: Hit[] = (detail.items ?? []).map((d) => ({
      id: { videoId: d.id },
      snippet: d.snippet,
    }));
    const value: VideoPage = {
      items: mapVideos(hits, detail.items ?? []),
      quotaCost: 1,
      searchCallsCost: 0,
      quotaBuckets: { directLookups: 1 },
      fromCache: false,
    };
    setCacheEntry(cacheId, value, startCacheEpoch);
    return value;
  }

  if (signal?.aborted) throw makeAbortError();

  const eventType =
    options.eventType && options.eventType !== 'any' ? options.eventType : undefined;
  const params: Record<string, string> = {
    part: 'snippet',
    type: 'video',
    q: query,
    order: options.order,
    maxResults: String(Math.min(50, Math.max(5, options.count || 25))),
    safeSearch: 'none',
  };
  if (eventType) {
    params.eventType = eventType;
  } else if (options.duration && options.duration !== 'any') {
    // YouTube Data API v3 disallows combining eventType with videoDuration.
    params.videoDuration = options.duration;
  }
  if (options.definition === 'high') params.videoDefinition = 'high';
  if (options.caption === 'closedCaption') params.videoCaption = 'closedCaption';
  if (options.language) params.relevanceLanguage = options.language;
  if (options.regionCode) params.regionCode = options.regionCode;
  if (token) params.pageToken = token;
  if (options.days)
    params.publishedAfter = new Date(
      Math.floor(dateAnchor / 300000) * 300000 - options.days * DAY,
    ).toISOString();

  if (beforeApiRequest?.('search') === false) {
    throw new YouTubeQuotaLimitError(
      'The daily YouTube search-call limit has been reached. Try again after it resets.',
    );
  }

  // search.list consumes 1 call from the independent Search Queries bucket (default 100/day),
  // NOT 100 units from the general 10,000-unit bucket.
  const searchBuckets: QuotaBucketDelta = token
    ? { searchRequests: 1, paginationRequests: 1 }
    : { searchRequests: 1 };

  let search: { items?: Hit[]; nextPageToken?: string };
  let searchCharged = false;
  const chargeSearch = (buckets: QuotaBucketDelta) => {
    if (searchCharged) return;
    searchCharged = true;
    onQuotaCharge?.(0, buckets);
  };
  try {
    search = await api(hitSchema, 'search', params, key, signal);
    chargeSearch(searchBuckets);
  } catch (err) {
    if (!signal?.aborted) {
      if (err instanceof HttpError || err instanceof UnexpectedApiResponse) {
        chargeSearch(searchBuckets);
      } else if (!(err instanceof Error && err.name === 'AbortError')) {
        chargeSearch({ uncertainRequests: 1, uncertainSearchCalls: 1 });
      }
    }
    throw err;
  } finally {
    onQuotaRelease?.('search');
  }

  if (signal?.aborted) throw makeAbortError();

  const hits = search.items ?? [];
  const ids = [
    ...new Set(
      hits.map((x) => x.id?.videoId).filter((id): id is string => !!id && videoId.test(id)),
    ),
  ];

  let detail: { items?: Details[]; nextPageToken?: string } | undefined;
  let partiallyEnriched = false;
  let enrichmentWarning: string | undefined;
  let detailUnits = 0;
  let detailRequests = 0;

  if (ids.length > 0 && !signal?.aborted) {
    if (beforeApiRequest?.('details') === false) {
      partiallyEnriched = true;
      enrichmentWarning =
        'Showing primary search results; detailed stats (views, duration, HD/CC) are unavailable because the daily general API quota has been reached.';
    } else {
      let detailCharged = false;
      const chargeDetail = (units: number, buckets: QuotaBucketDelta) => {
        if (detailCharged) return;
        detailCharged = true;
        onQuotaCharge?.(units, buckets);
      };
      try {
        detail = await api(
          detailsSchema,
          'videos',
          { part: 'snippet,statistics,contentDetails', id: ids.join(',') },
          key,
          signal,
        );
        detailUnits = 1;
        detailRequests = 1;
        chargeDetail(1, { detailRequests: 1 });
      } catch (enrichErr) {
        if (signal?.aborted) throw enrichErr;
        if (enrichErr instanceof HttpError || enrichErr instanceof UnexpectedApiResponse) {
          detailUnits = 1;
          detailRequests = 1;
          chargeDetail(1, { detailRequests: 1 });
        } else if (!(enrichErr instanceof Error && enrichErr.name === 'AbortError')) {
          chargeDetail(0, { uncertainRequests: 1, uncertainGeneralRequests: 1 });
        }
        // Preserve primary search.list results even when optional videos.list enrichment fails.
        partiallyEnriched = true;
        enrichmentWarning =
          'Showing primary search results; detailed stats (views, duration, HD/CC) are temporarily unavailable.';
      } finally {
        onQuotaRelease?.('details');
      }
    }
  }

  const totalBuckets: QuotaBucketDelta = {
    ...searchBuckets,
    ...(detailRequests > 0 ? { detailRequests } : {}),
  };
  const value: VideoPage = {
    items: mapVideos(hits, detail?.items ?? []),
    next: search.nextPageToken,
    quotaCost: detailUnits,
    searchCallsCost: 1,
    quotaBuckets: totalBuckets,
    fromCache: false,
    ...(partiallyEnriched ? { partiallyEnriched, enrichmentWarning } : {}),
  };
  // Only cache fully enriched pages so a transient videos.list outage isn't pinned for 8 minutes.
  if (!partiallyEnriched) {
    setCacheEntry(cacheId, value, startCacheEpoch);
  }
  return value;
}

/**
 * Batch-hydrates up to 50 unique 11-character YouTube video IDs via a single
 * `videos.list` request (1 general `direct` unit, 0 Search Queries calls).
 */
export async function fetchVideoDetailsBatch(
  videoIds: readonly string[],
  key: string,
  options?: {
    signal?: AbortSignal;
    onQuotaCharge?: (units: number, buckets: QuotaBucketDelta) => void;
    beforeApiRequest?: (kind: 'direct') => boolean;
    onQuotaRelease?: (kind: 'direct') => void;
  },
): Promise<Video[]> {
  const signal = options?.signal;
  if (signal?.aborted) throw makeAbortError();
  const uniqueIds = [
    ...new Set(videoIds.map((raw) => raw.trim()).filter((id) => videoId.test(id))),
  ].slice(0, 50);
  if (uniqueIds.length === 0 || !key.trim()) return [];

  if (options?.beforeApiRequest?.('direct') === false) {
    throw new YouTubeQuotaLimitError(
      'The daily YouTube API quota has been reached. Try again after it resets.',
    );
  }

  let charged = false;
  const chargeOnce = (units: number, buckets: QuotaBucketDelta) => {
    if (charged) return;
    charged = true;
    options?.onQuotaCharge?.(units, buckets);
  };

  let detail: { items?: Details[]; nextPageToken?: string };
  try {
    detail = await api(
      detailsSchema,
      'videos',
      { part: 'snippet,statistics,contentDetails', id: uniqueIds.join(',') },
      key,
      signal,
    );
    chargeOnce(1, { directLookups: 1 });
  } catch (err) {
    if (!signal?.aborted) {
      if (err instanceof HttpError || err instanceof UnexpectedApiResponse) {
        chargeOnce(1, { directLookups: 1 });
      } else if (!(err instanceof Error && err.name === 'AbortError')) {
        chargeOnce(0, { uncertainRequests: 1, uncertainGeneralRequests: 1 });
      }
    }
    throw err;
  } finally {
    options?.onQuotaRelease?.('direct');
  }

  if (signal?.aborted) throw makeAbortError();
  const hits: Hit[] = (detail.items ?? []).map((d) => ({
    id: { videoId: d.id },
    snippet: d.snippet,
  }));
  return mapVideos(hits, detail.items ?? []);
}
