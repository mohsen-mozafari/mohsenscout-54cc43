import { decodeHTML } from 'entities';
import { z } from 'zod';
import { HttpError, request, TimeoutError } from './network';
import { DAY, httpUrl } from './feed';
import { URLSearchParams } from './urls';

class UnexpectedApiResponse extends Error {}

const text = z.string().optional();
const thumbnail = z.object({ url: text }).optional();
const snippet = z
  .object({
    title: text,
    description: text,
    channelTitle: text,
    publishedAt: text,
    thumbnails: z.object({ default: thumbnail, medium: thumbnail, high: thumbnail }).optional(),
  })
  .optional();
const detailsSchema = z.object({
  id: z.string(),
  snippet,
  statistics: z.object({ viewCount: text, likeCount: text, commentCount: text }).optional(),
  contentDetails: z.object({ duration: text }).optional(),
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
  date?: string;
  image?: string;
  duration?: string;
  stats: { label: string; count: string }[];
};
export type Options = {
  order: 'relevance' | 'date' | 'viewCount';
  duration: 'any' | 'short' | 'medium' | 'long';
  days: number;
  count: number;
};
export const defaultOptions: Options = { order: 'relevance', duration: 'any', days: 0, count: 15 };
export type VideoPage = { items: Video[]; next?: string };
const videoId = /^[\w-]{11}$/;
const cache = new Map<string, { value: VideoPage; until: number }>();
export const clearVideoCache = () => cache.clear();
async function api<T>(
  schema: z.ZodType<T>,
  endpoint: 'search' | 'videos',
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
export const testKey = (key: string) =>
  api(
    detailsSchema,
    'videos',
    { part: 'id', chart: 'mostPopular', maxResults: '1', fields: 'items(id)' },
    key,
  );
export function apiProblem(error: unknown) {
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
      data.thumbnails?.high?.url ?? data.thumbnails?.medium?.url ?? data.thumbnails?.default?.url;
    return [
      {
        id: value,
        title: decodeHTML(data.title),
        description: decodeHTML(data.description ?? ''),
        channel: decodeHTML(data.channelTitle ?? ''),
        date: data.publishedAt,
        image: raw ? httpUrl(raw) : undefined,
        duration: formatDuration(info?.contentDetails?.duration),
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
export async function searchVideos(
  query: string,
  options: Options,
  key: string,
  token?: string,
  signal?: AbortSignal,
  dateAnchor = Date.now(),
): Promise<VideoPage> {
  const cacheId = JSON.stringify([
    query,
    options,
    token,
    options.days ? Math.floor(dateAnchor / 300000) : 0,
  ]);
  const cached = cache.get(cacheId);
  if (cached && cached.until > Date.now()) return cached.value;
  const params: Record<string, string> = {
    part: 'snippet',
    type: 'video',
    q: query,
    order: options.order,
    videoDuration: options.duration,
    maxResults: String(options.count),
  };
  if (token) params.pageToken = token;
  if (options.days)
    params.publishedAfter = new Date(
      Math.floor(dateAnchor / 300000) * 300000 - options.days * DAY,
    ).toISOString();
  const search = await api(hitSchema, 'search', params, key, signal);
  const hits = search.items ?? [];
  const ids = [
    ...new Set(
      hits.map((x) => x.id?.videoId).filter((id): id is string => !!id && videoId.test(id)),
    ),
  ];
  const detail = ids.length
    ? await api(
        detailsSchema,
        'videos',
        { part: 'snippet,statistics,contentDetails', id: ids.join(',') },
        key,
        signal,
      )
    : undefined;
  const value = { items: mapVideos(hits, detail?.items ?? []), next: search.nextPageToken };
  if (cache.size >= 40) {
    const first = cache.keys().next().value;
    if (first) cache.delete(first);
  }
  cache.set(cacheId, { value, until: Date.now() + 8 * 60_000 });
  return value;
}
