import { discoverFeedUrl, parseFeed, type Story } from './feed';
import type { Source } from './sources';

export class HttpError extends Error {
  constructor(
    public status: number,
    public reason = '',
  ) {
    super(`HTTP ${status}`);
  }
}
export class TimeoutError extends Error {}
export async function request<T>(
  url: string,
  read: (response: Response) => Promise<T>,
  init: RequestInit = {},
  timeout = 14000,
): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const upstream = init.signal;
  if (upstream?.aborted) abort();
  upstream?.addEventListener('abort', abort, { once: true });
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    abort();
  }, timeout);
  try {
    return await read(await fetch(url, { ...init, signal: controller.signal }));
  } catch (error) {
    if (timedOut) throw new TimeoutError();
    throw error;
  } finally {
    clearTimeout(timer);
    upstream?.removeEventListener('abort', abort);
  }
}
const MAX_FEED_BYTES = 5_000_000;

async function readLimitedText(res: Response): Promise<string> {
  if (Number(res.headers.get('content-length')) > MAX_FEED_BYTES) {
    throw new Error('Feed is too large');
  }
  const reader = res.body?.getReader?.();
  if (!reader) {
    const text = await res.text();
    if (text.length > MAX_FEED_BYTES) throw new Error('Feed is too large');
    return text;
  }
  const decoder = new TextDecoder();
  let total = 0;
  let result = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_FEED_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new Error('Feed is too large');
      }
      result += decoder.decode(value, { stream: true });
    }
    return result + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
const READER_USER_AGENT =
  'Mozilla/5.0 (compatible; FeedFetcher-Google; +http://www.google.com/feedfetcher.html)';

type HeaderProfile = 'browser' | 'reader';

function isGoogleOrYouTubeUrl(url: string): boolean {
  return /^https?:\/\/(?:[^/]+\.)?(?:youtube\.com|blog\.youtube|blog\.google)\b/i.test(url);
}

function buildFeedHeaders(url: string, profile: HeaderProfile): Record<string, string> {
  if (typeof document !== 'undefined') {
    // Keep headers CORS-safelisted on web so browsers do not fire failing OPTIONS preflights.
    return {
      Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*',
    };
  }
  const headers: Record<string, string> = {
    Accept:
      'application/rss+xml, application/atom+xml, application/feed+json, application/rdf+xml, application/xml, text/xml;q=0.9, application/json;q=0.85, */*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    'User-Agent': profile === 'browser' ? BROWSER_USER_AGENT : READER_USER_AGENT,
  };
  if (isGoogleOrYouTubeUrl(url)) {
    // Bypass regional Google/YouTube cookie-consent HTML interstitials on native requests.
    headers.Cookie = 'SOCS=CAI';
  }
  return headers;
}

export async function feedText(
  url: string,
  signal?: AbortSignal,
  options: { timeout?: number; retries?: number; profile?: HeaderProfile } = {},
) {
  const timeout = options.timeout ?? 9_000;
  const maxRetries = options.retries ?? 1;
  const retryDelays = [400];
  let profile: HeaderProfile = options.profile ?? 'browser';
  let switchedProfile = false;

  for (let attempt = 0; ; attempt++) {
    try {
      return await request(
        url,
        async (res) => {
          if (!res.ok) throw new HttpError(res.status);
          return readLimitedText(res);
        },
        { signal, headers: buildFeedHeaders(url, profile), cache: 'no-store' },
        timeout,
      );
    } catch (error) {
      if (
        !switchedProfile &&
        typeof document === 'undefined' &&
        error instanceof HttpError &&
        (error.status === 403 || error.status === 406)
      ) {
        switchedProfile = true;
        profile = profile === 'browser' ? 'reader' : 'browser';
        continue;
      }
      const retry =
        error instanceof TimeoutError ||
        error instanceof TypeError ||
        (error instanceof HttpError &&
          (error.status === 408 || error.status === 429 || error.status >= 500));
      if (signal?.aborted || !retry || attempt >= maxRetries) throw error;
      await new Promise((resolve) => setTimeout(resolve, retryDelays[attempt] ?? 400));
    }
  }
}

function pairedYouTubeFeedUrl(url: string): string | undefined {
  const channelMatch = url.match(
    /^https?:\/\/(?:www\.)?youtube\.com\/feeds\/videos\.xml\?channel_id=(UC[\w-]{18,30})$/i,
  );
  if (channelMatch) {
    return `https://www.youtube.com/feeds/videos.xml?playlist_id=UU${channelMatch[1].slice(2)}`;
  }
  const playlistMatch = url.match(
    /^https?:\/\/(?:www\.)?youtube\.com\/feeds\/videos\.xml\?playlist_id=(UU[\w-]{18,30})$/i,
  );
  if (playlistMatch) {
    return `https://www.youtube.com/feeds/videos.xml?channel_id=UC${playlistMatch[1].slice(2)}`;
  }
  return undefined;
}

function buildFeedCandidates(source: Source, primaryUrl: string): string[] {
  const seen = new Set<string>();
  const list: string[] = [];
  const push = (candidate?: string) => {
    if (!candidate || seen.has(candidate)) return;
    seen.add(candidate);
    list.push(candidate);
  };
  push(primaryUrl);
  push(pairedYouTubeFeedUrl(primaryUrl));
  for (const fallback of source.fallbackFeeds ?? []) {
    push(fallback);
    push(pairedYouTubeFeedUrl(fallback));
  }
  return list;
}

async function trySingleFeedUrl(
  source: Source,
  url: string,
  signal: AbortSignal | undefined,
  isPrimary: boolean,
): Promise<{ stories: Story[]; resolvedUrl: string }> {
  const fetchOpts = isPrimary ? { timeout: 9_000, retries: 1 } : { timeout: 7_500, retries: 0 };
  const raw = await feedText(url, signal, fetchOpts);
  try {
    return { stories: parseFeed(raw, source), resolvedUrl: url };
  } catch (parseError) {
    const discovered = discoverFeedUrl(raw, url);
    if (discovered && discovered !== url && !signal?.aborted) {
      const discoveredRaw = await feedText(discovered, signal, { timeout: 7_500, retries: 0 });
      return { stories: parseFeed(discoveredRaw, source), resolvedUrl: discovered };
    }
    // On native, a server may return an HTTP 200 bot/WAF HTML page to a browser UA; retry once with reader UA.
    if (typeof document === 'undefined' && isPrimary && !signal?.aborted) {
      try {
        const readerRaw = await feedText(url, signal, {
          timeout: 7_500,
          retries: 0,
          profile: 'reader',
        });
        return { stories: parseFeed(readerRaw, source), resolvedUrl: url };
      } catch {
        // Fall through to original parse error
      }
    }
    throw parseError;
  }
}

export async function fetchAndParseFeed(
  source: Source,
  url: string,
  signal?: AbortSignal,
): Promise<{ stories: Story[]; resolvedUrl: string }> {
  const candidates = buildFeedCandidates(source, url);
  let lastError: unknown;

  for (let i = 0; i < candidates.length; i++) {
    if (signal?.aborted) throw new Error('Aborted');
    const candidate = candidates[i];
    try {
      return await trySingleFeedUrl(source, candidate, signal, i === 0);
    } catch (error) {
      lastError = error;
      // On web, a TypeError on the primary URL is typically a CORS block for that origin;
      // avoid wasting time retrying other URLs on the same blocked host.
      if (typeof document !== 'undefined' && error instanceof TypeError) {
        break;
      }
    }
  }

  // Last resort: try auto-discovering the feed link from source.site if all feed URLs failed.
  if (
    source.site &&
    !candidates.includes(source.site) &&
    !signal?.aborted &&
    !(typeof document !== 'undefined' && lastError instanceof TypeError)
  ) {
    try {
      const siteHtml = await feedText(source.site, signal, { timeout: 6_500, retries: 0 });
      const discovered = discoverFeedUrl(siteHtml, source.site);
      if (discovered && !candidates.includes(discovered) && !signal?.aborted) {
        const discoveredRaw = await feedText(discovered, signal, { timeout: 7_500, retries: 0 });
        return { stories: parseFeed(discoveredRaw, source), resolvedUrl: discovered };
      }
    } catch {
      // Preserve the primary/last feed error
    }
  }

  throw lastError;
}
export function feedProblem(error: unknown) {
  if (error instanceof TimeoutError) return 'Timed out';
  if (error instanceof HttpError)
    return (
      (
        { 403: 'Access refused', 404: 'Feed not found', 429: 'Rate limited' } as Record<
          number,
          string
        >
      )[error.status] ?? `HTTP ${error.status}`
    );
  return error instanceof TypeError ? 'Could not reach publisher' : 'Invalid or unsupported feed';
}
