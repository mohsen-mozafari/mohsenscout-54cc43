import type { ChannelMeta, RawVideo } from '../types';

export type FetchJson = (url: string, signal?: AbortSignal) => Promise<any>;
const BASE = 'https://www.googleapis.com/youtube/v3';

function makeAbortError(): Error {
  const err = new Error('Aborted');
  err.name = 'AbortError';
  return err;
}

export function makeFetchJson(): FetchJson {
  return async (url: string, signal?: AbortSignal) => {
    const res = await fetch(url, { signal });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body?.error?.message || `HTTP ${res.status}`);
    return body;
  };
}

function readPublicCount(value: unknown): { count: number; available: boolean } {
  if (typeof value !== 'string' && typeof value !== 'number') return { count: 0, available: false };
  const raw = String(value);
  if (!/^\d+$/.test(raw)) return { count: 0, available: false };
  const count = Number(raw);
  if (!Number.isSafeInteger(count) || count < 0) return { count: 0, available: false };
  return { count, available: true };
}

function isoDurationToSeconds(iso: string): number {
  const m = iso.trim().match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!m) return 0;
  const [, d, h, min, s] = m;
  if (!d && !h && !min && !s) return 0;
  return (
    (Number(d) || 0) * 86400 + (Number(h) || 0) * 3600 + (Number(min) || 0) * 60 + (Number(s) || 0)
  );
}

export async function fetchChannelMeta(
  fj: FetchJson,
  apiKey: string,
  channelId: string,
  signal?: AbortSignal,
): Promise<ChannelMeta> {
  const url = `${BASE}/channels?part=snippet,statistics,contentDetails&id=${encodeURIComponent(channelId)}&key=${encodeURIComponent(apiKey)}`;
  const data = await fj(url, signal);
  const item = data.items?.[0];
  if (!item?.id || !item.snippet || !item.contentDetails?.relatedPlaylists?.uploads) {
    throw new Error('YouTube did not return the public channel details or uploads playlist.');
  }
  const subscribers = readPublicCount(item.statistics?.subscriberCount);
  const totalViews = readPublicCount(item.statistics?.viewCount);
  const videoCount = readPublicCount(item.statistics?.videoCount);
  return {
    id: item.id,
    title: typeof item.snippet.title === 'string' ? item.snippet.title : 'Untitled channel',
    description: item.snippet.description ?? '',
    publishedAt: item.snippet.publishedAt ?? '',
    subscriberCount: subscribers.count,
    totalViewCount: totalViews.count,
    videoCount: videoCount.count,
    subscriberCountAvailable: subscribers.available,
    totalViewCountAvailable: totalViews.available,
    videoCountAvailable: videoCount.available,
    uploadsPlaylistId: item.contentDetails.relatedPlaylists.uploads,
    thumbnail: item.snippet.thumbnails?.default?.url ?? '',
    country: item.snippet.country,
  };
}

export async function fetchAllVideoIds(
  fj: FetchJson,
  apiKey: string,
  uploadsPlaylistId: string,
  onPage?: (count: number) => void,
  limit = 200,
  signal?: AbortSignal,
): Promise<string[]> {
  const safeLimit = Number.isFinite(limit) ? Math.max(1, Math.min(200, Math.floor(limit))) : 200;
  const ids: string[] = [];
  const seen = new Set<string>();
  const seenTokens = new Set<string>();
  let pageToken = '';
  do {
    if (signal?.aborted) throw makeAbortError();
    if (pageToken) {
      if (seenTokens.has(pageToken)) break;
      seenTokens.add(pageToken);
    }
    const url =
      `${BASE}/playlistItems?part=contentDetails&playlistId=${encodeURIComponent(uploadsPlaylistId)}&maxResults=50` +
      `${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}&key=${encodeURIComponent(apiKey)}`;
    const data = await fj(url, signal);
    const items = data.items ?? [];
    for (const item of items) {
      if (ids.length >= safeLimit) break;
      const id = item?.contentDetails?.videoId;
      if (typeof id === 'string' && id && !seen.has(id)) {
        seen.add(id);
        ids.push(id);
      }
    }
    const nextToken =
      ids.length >= safeLimit || items.length === 0 ? '' : (data.nextPageToken ?? '');
    pageToken = nextToken && !seenTokens.has(nextToken) ? nextToken : '';
    onPage?.(ids.length);
  } while (pageToken);
  return ids;
}

export async function fetchVideosByIds(
  fj: FetchJson,
  apiKey: string,
  ids: string[],
  onBatch?: (count: number) => void,
  signal?: AbortSignal,
): Promise<RawVideo[]> {
  const out: RawVideo[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    if (signal?.aborted) throw makeAbortError();
    const batch = ids.slice(i, i + 50);
    const url = `${BASE}/videos?part=snippet,statistics,contentDetails&id=${batch.map(encodeURIComponent).join(',')}&key=${encodeURIComponent(apiKey)}`;
    const data = await fj(url, signal);
    for (const item of data.items ?? []) {
      if (
        !item?.id ||
        typeof item.snippet?.title !== 'string' ||
        typeof item.snippet?.publishedAt !== 'string'
      )
        continue;
      const views = readPublicCount(item.statistics?.viewCount);
      const likes = readPublicCount(item.statistics?.likeCount);
      const comments = readPublicCount(item.statistics?.commentCount);
      out.push({
        videoId: item.id,
        title: item.snippet.title,
        description: typeof item.snippet.description === 'string' ? item.snippet.description : '',
        publishedAt: item.snippet.publishedAt,
        viewCount: views.count,
        likeCount: likes.count,
        commentCount: comments.count,
        viewsAvailable: views.available,
        likesAvailable: likes.available,
        commentsAvailable: comments.available,
        durationSeconds: isoDurationToSeconds(item.contentDetails?.duration ?? 'PT0S'),
        definition: item.contentDetails?.definition ?? 'sd',
        caption: item.contentDetails?.caption === 'true',
        tags: item.snippet?.tags ?? [],
        categoryId: item.snippet?.categoryId ?? '',
        thumbnail:
          item.snippet?.thumbnails?.maxres?.url ??
          item.snippet?.thumbnails?.high?.url ??
          item.snippet?.thumbnails?.medium?.url ??
          item.snippet?.thumbnails?.default?.url ??
          '',
      });
    }
    onBatch?.(out.length);
  }
  return out;
}
