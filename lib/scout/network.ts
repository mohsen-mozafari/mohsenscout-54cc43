import { discoverFeedUrl, isPublicHttpUrl, parseFeedAsync, type Story } from './feed';
import { hasOffThreadFeedParser } from './feed-worker';
import { recordNetworkError, recordNetworkTimeout } from './perf-metrics';
import { readBoundedTextResponse } from './recovery-html';
import { feedParsePool, networkPool, waitForUiIdle, type TaskPriority } from './scheduler';
import type { Source } from './sources';
import { URL } from './urls';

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
  read: (response: Response, requestSignal: AbortSignal) => Promise<T>,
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
    return await read(await fetch(url, { ...init, signal: controller.signal }), controller.signal);
  } catch (error) {
    if (timedOut) {
      recordNetworkTimeout();
      throw new TimeoutError();
    }
    if (!upstream?.aborted) {
      recordNetworkError();
    }
    throw error;
  } finally {
    clearTimeout(timer);
    upstream?.removeEventListener('abort', abort);
  }
}
export const MAX_FEED_BYTES = 5_000_000;

function makeAbortError(): Error {
  const err = new Error('Aborted');
  err.name = 'AbortError';
  return err;
}

export async function readLimitedText(res: Response, signal?: AbortSignal): Promise<string> {
  const result = await readBoundedTextResponse(res, {
    maxBytes: MAX_FEED_BYTES,
    mode: 'reject',
    maxNonStreamBytes: MAX_FEED_BYTES,
    rejectBinary: true,
    signal,
  });
  if (!result.ok) {
    if (result.reason === 'aborted') {
      throw makeAbortError();
    }
    if (result.reason === 'binary_payload') {
      throw new Error('Feed returned binary payload');
    }
    throw new Error('Feed is too large');
  }
  return result.text;
}

const READER_USER_AGENT = 'MOHSEN-SCOUT/1.0 (RSS Reader; +https://github.com/mohsen-scout)';
const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

type HeaderProfile = 'reader' | 'browser';

const GOOGLE_OR_YOUTUBE_HOSTS = ['youtube.com', 'blog.youtube', 'blog.google', 'news.google.com'];

function isGoogleOrYouTubeUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return GOOGLE_OR_YOUTUBE_HOSTS.some((domain) => host === domain || host.endsWith(`.${domain}`));
  } catch {
    return false;
  }
}

function buildFeedHeaders(url: string, profile: HeaderProfile): Record<string, string> {
  if (typeof document !== 'undefined') {
    // Keep headers CORS-safelisted on web so browsers do not fire failing OPTIONS preflights.
    return {
      Accept:
        'application/rss+xml, application/atom+xml, application/xml, text/xml, application/json, */*',
    };
  }
  const headers: Record<string, string> = {
    Accept:
      profile === 'browser'
        ? 'text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.7'
        : 'application/rss+xml, application/atom+xml, application/feed+json, application/rdf+xml, application/xml, text/xml;q=0.9, application/json;q=0.85, */*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
    'User-Agent': profile === 'reader' ? READER_USER_AGENT : BROWSER_USER_AGENT,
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
  if (!isPublicHttpUrl(url)) {
    throw new Error('Feed URL must be a public http(s) address.');
  }
  const timeout = options.timeout ?? 4_500;
  const maxRetries = options.retries ?? 1;
  const retryDelays = [250];
  let profile: HeaderProfile = options.profile ?? 'reader';
  let switchedProfile = false;

  for (let attempt = 0; ; attempt++) {
    try {
      return await request(
        url,
        async (res, requestSignal) => {
          if (res.url && !isPublicHttpUrl(res.url)) {
            throw new Error('Feed redirected to a non-public address.');
          }
          if (!res.ok) throw new HttpError(res.status);
          return readLimitedText(res, requestSignal);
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
        profile = profile === 'reader' ? 'browser' : 'reader';
        continue;
      }
      const retry =
        error instanceof HttpError &&
        (error.status === 408 || error.status === 429 || error.status >= 500);
      if (signal?.aborted || !retry || attempt >= maxRetries) throw error;
      await new Promise<void>((resolve, reject) => {
        const delayMs = retryDelays[attempt] ?? 250;
        const onAbort = () => {
          clearTimeout(timer);
          reject(makeAbortError());
        };
        const timer = setTimeout(() => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        }, delayMs);
        if (signal) {
          if (signal.aborted) {
            clearTimeout(timer);
            reject(makeAbortError());
          } else {
            signal.addEventListener('abort', onAbort, { once: true });
          }
        }
      });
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

function buildFeedCandidates(source: Source, primaryUrl: string, preferredUrl?: string): string[] {
  const seen = new Set<string>();
  const list: string[] = [];
  const push = (candidate?: string) => {
    if (!candidate || seen.has(candidate)) return;
    seen.add(candidate);
    list.push(candidate);
  };
  push(preferredUrl);
  push(primaryUrl);
  push(pairedYouTubeFeedUrl(primaryUrl));
  for (const fallback of source.fallbackFeeds ?? []) {
    push(fallback);
    push(pairedYouTubeFeedUrl(fallback));
  }
  return list;
}

function urlHost(url: string): string {
  const m = url.match(/^https?:\/\/([^/?#]+)/i);
  return m?.[1]?.toLowerCase() ?? '';
}

export type FeedOutcomeKind =
  | 'ok'
  | 'empty_feed'
  | 'no_relevant_items'
  | 'invalid_response'
  | 'http_error'
  | 'timeout'
  | 'parse_error'
  | 'cancelled';

export class EmptyFeedError extends Error {
  readonly code: 'empty_feed' | 'no_relevant_items';
  readonly resolvedUrl: string;
  constructor(code: 'empty_feed' | 'no_relevant_items', resolvedUrl: string) {
    super(code === 'no_relevant_items' ? 'No relevant stories in feed' : 'Empty feed');
    this.name = 'EmptyFeedError';
    this.code = code;
    this.resolvedUrl = resolvedUrl;
  }
}

export type FetchFeedResult = {
  stories: Story[];
  resolvedUrl: string;
  latencyMs: number;
  outcome: 'ok' | 'no_relevant_items';
  entriesParsed: number;
};
export type FeedTaskContext = {
  priority?: TaskPriority;
  desk?: 'space' | 'youtube';
};

async function runPrioritizedParse<T>(
  task: (signal: AbortSignal) => Promise<T>,
  signal: AbortSignal | undefined,
  ctx: FeedTaskContext,
): Promise<T> {
  return feedParsePool.enqueue(
    async (jobSignal) => {
      if (jobSignal.aborted) throw new Error('Aborted');
      // Only wait for UI idle when falling back to JS-thread parsing; native Kotlin / Web Worker
      // parsing runs off the JS thread and should not stall behind UI animations.
      if (!hasOffThreadFeedParser() && ctx.priority !== 'critical') {
        await waitForUiIdle(jobSignal);
        if (jobSignal.aborted) throw new Error('Aborted');
      }
      return task(jobSignal);
    },
    {
      priority: ctx.priority ?? 'normal',
      desk: ctx.desk,
      signal,
    },
  );
}

async function trySingleFeedUrl(
  source: Source,
  url: string,
  signal: AbortSignal | undefined,
  timeout: number,
  deadline: number,
  allowAlternateProfile: boolean,
  hasFallbacks: boolean,
  ctx: FeedTaskContext,
): Promise<{ stories: Story[]; resolvedUrl: string }> {
  const maxEntries = source.relevance ? 60 : 32;
  const raw = await networkPool.enqueue(
    (jobSignal) => {
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) throw new TimeoutError();
      return feedText(url, jobSignal, {
        timeout: Math.min(timeout, Math.max(1_000, remainingMs)),
        retries: allowAlternateProfile && !hasFallbacks ? 1 : 0,
      });
    },
    {
      priority: ctx.priority ?? 'normal',
      desk: ctx.desk,
      signal,
      dedupeKey: `feed:get:${url}`,
    },
  );
  if (signal?.aborted) throw new Error('Aborted');
  try {
    const stories = await runPrioritizedParse(
      (jobSignal) => parseFeedAsync(raw, source, { maxEntries, signal: jobSignal }),
      signal,
      ctx,
    );
    return { stories, resolvedUrl: url };
  } catch (parseError) {
    const discovered = discoverFeedUrl(raw, url);
    if (discovered && discovered !== url && isPublicHttpUrl(discovered) && !signal?.aborted) {
      try {
        const discoveredRaw = await networkPool.enqueue(
          (jobSignal) => {
            const remainingMs = deadline - Date.now();
            if (remainingMs <= 0) throw new TimeoutError();
            return feedText(discovered, jobSignal, {
              timeout: Math.min(4_500, timeout, Math.max(1_000, remainingMs)),
              retries: 0,
            });
          },
          {
            priority: ctx.priority ?? 'normal',
            desk: ctx.desk,
            signal,
            dedupeKey: `feed:get:${discovered}`,
          },
        );
        const stories = await runPrioritizedParse(
          (jobSignal) => parseFeedAsync(discoveredRaw, source, { maxEntries, signal: jobSignal }),
          signal,
          ctx,
        );
        return { stories, resolvedUrl: discovered };
      } catch {
        // Fall through to alternate profile or original parse error
      }
    }
    // On native, a server may return an HTTP 200 HTML page to an RSS UA; retry once with browser UA.
    if (typeof document === 'undefined' && allowAlternateProfile && !signal?.aborted) {
      try {
        const browserRaw = await networkPool.enqueue(
          (jobSignal) => {
            const remainingMs = deadline - Date.now();
            if (remainingMs <= 0) throw new TimeoutError();
            return feedText(url, jobSignal, {
              timeout: Math.min(4_500, timeout, Math.max(1_000, remainingMs)),
              retries: 0,
              profile: 'browser',
            });
          },
          {
            priority: ctx.priority ?? 'normal',
            desk: ctx.desk,
            signal,
            dedupeKey: `feed:browser:${url}`,
          },
        );
        const stories = await runPrioritizedParse(
          (jobSignal) => parseFeedAsync(browserRaw, source, { maxEntries, signal: jobSignal }),
          signal,
          ctx,
        );
        return { stories, resolvedUrl: url };
      } catch {
        // Fall through to original parse error
      }
    }
    throw parseError;
  }
}

const SOURCE_DEADLINE_MS = 8_000;
const OFFICIAL_SOURCE_DEADLINE_MS = 10_500;

export async function fetchAndParseFeed(
  source: Source,
  url: string,
  signal?: AbortSignal,
  preferredUrl?: string,
  ctx: FeedTaskContext = {},
): Promise<FetchFeedResult> {
  const startedAt = Date.now();
  const candidates = buildFeedCandidates(source, url, preferredUrl);
  const deadline = startedAt + (source.official ? OFFICIAL_SOURCE_DEADLINE_MS : SOURCE_DEADLINE_MS);
  const timedOutHosts = new Set<string>();
  const blockedHosts = new Set<string>();
  let lastError: unknown;
  let emptyCandidateUrl: string | undefined;

  for (let i = 0; i < candidates.length; i++) {
    if (signal?.aborted) throw new Error('Aborted');
    const remaining = deadline - Date.now();
    if (i > 0 && remaining < 1_200) break;

    const candidate = candidates[i];
    const host = urlHost(candidate);
    if (i > 0 && host && (timedOutHosts.has(host) || blockedHosts.has(host))) continue;

    const primaryStep = source.official ? 5_500 : 4_500;
    const fallbackStep = source.official ? 3_500 : 3_000;
    const stepTimeout = Math.min(i === 0 ? primaryStep : fallbackStep, Math.max(1_200, remaining));
    try {
      const result = await trySingleFeedUrl(
        source,
        candidate,
        signal,
        stepTimeout,
        deadline,
        i === 0,
        candidates.length > 1,
        ctx,
      );
      if (result.stories.length > 0) {
        return {
          ...result,
          latencyMs: Math.max(1, Date.now() - startedAt),
          outcome: 'ok',
          entriesParsed: result.stories.length,
        };
      }
      // Valid feed response with zero usable stories: record and continue trying fallbacks
      if (!emptyCandidateUrl) emptyCandidateUrl = result.resolvedUrl;
    } catch (error) {
      lastError = error;
      if (error instanceof TimeoutError && host) {
        timedOutHosts.add(host);
      }
      // On web, a TypeError on the primary URL is typically a CORS block for that origin;
      // mark that host blocked so we still try any off-host fallback instead of retrying the same blocked host.
      if (typeof document !== 'undefined' && error instanceof TypeError && host) {
        blockedHosts.add(host);
      }
    }
  }

  // Last resort: try auto-discovering the feed link from source.site if we still have time budget.
  const remainingForSite = deadline - Date.now();
  const siteHost = source.site ? urlHost(source.site) : '';
  if (
    source.site &&
    remainingForSite >= 3_000 &&
    !candidates.includes(source.site) &&
    !timedOutHosts.has(siteHost) &&
    !blockedHosts.has(siteHost) &&
    !signal?.aborted
  ) {
    try {
      const siteHtml = await networkPool.enqueue(
        (jobSignal) =>
          feedText(source.site, jobSignal, {
            timeout: Math.min(3_500, remainingForSite),
            retries: 0,
          }),
        {
          priority: ctx.priority ?? 'normal',
          desk: ctx.desk,
          signal,
          dedupeKey: `feed:site:${source.site}`,
        },
      );
      const discovered = discoverFeedUrl(siteHtml, source.site);
      const afterSite = deadline - Date.now();
      if (
        discovered &&
        isPublicHttpUrl(discovered) &&
        !candidates.includes(discovered) &&
        afterSite >= 1_500 &&
        !signal?.aborted
      ) {
        const discoveredRaw = await networkPool.enqueue(
          (jobSignal) => {
            const remainingMs = deadline - Date.now();
            if (remainingMs <= 0) throw new TimeoutError();
            return feedText(discovered, jobSignal, {
              timeout: Math.min(3_500, Math.max(1_000, remainingMs)),
              retries: 0,
            });
          },
          {
            priority: ctx.priority ?? 'normal',
            desk: ctx.desk,
            signal,
            dedupeKey: `feed:get:${discovered}`,
          },
        );
        const discoveredStories = await runPrioritizedParse(
          (jobSignal) =>
            parseFeedAsync(discoveredRaw, source, { maxEntries: 24, signal: jobSignal }),
          signal,
          ctx,
        );
        if (discoveredStories.length > 0) {
          return {
            stories: discoveredStories,
            resolvedUrl: discovered,
            latencyMs: Math.max(1, Date.now() - startedAt),
            outcome: 'ok',
            entriesParsed: discoveredStories.length,
          };
        }
        if (!emptyCandidateUrl) emptyCandidateUrl = discovered;
      }
    } catch {
      // Preserve the primary/last feed error
    }
  }

  if (emptyCandidateUrl) {
    if (source.relevance) {
      return {
        stories: [],
        resolvedUrl: emptyCandidateUrl,
        latencyMs: Math.max(1, Date.now() - startedAt),
        outcome: 'no_relevant_items',
        entriesParsed: 0,
      };
    }
    throw new EmptyFeedError('empty_feed', emptyCandidateUrl);
  }

  throw lastError;
}

export function classifyFeedError(error: unknown): {
  outcome: FeedOutcomeKind;
  problem: string;
  httpStatus?: number;
} {
  if (error instanceof EmptyFeedError) {
    return {
      outcome: error.code,
      problem:
        error.code === 'no_relevant_items' ? 'No relevant stories' : 'Feed returned no stories',
    };
  }
  if (error instanceof TimeoutError) {
    return { outcome: 'timeout', problem: 'Timed out' };
  }
  if (error instanceof HttpError) {
    const problem =
      (
        { 403: 'Access refused', 404: 'Feed not found', 429: 'Rate limited' } as Record<
          number,
          string
        >
      )[error.status] ?? `HTTP ${error.status}`;
    return { outcome: 'http_error', problem, httpStatus: error.status };
  }
  if (error instanceof Error && (error.name === 'AbortError' || error.message === 'Aborted')) {
    return { outcome: 'cancelled', problem: 'Cancelled' };
  }
  if (error instanceof Error && error.message === 'Feed is too large') {
    return { outcome: 'invalid_response', problem: 'Feed too large' };
  }
  if (error instanceof TypeError) {
    return { outcome: 'invalid_response', problem: 'Could not reach publisher' };
  }
  return { outcome: 'parse_error', problem: 'Invalid or unsupported feed' };
}

export function feedProblem(error: unknown) {
  return classifyFeedError(error).problem;
}
