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
  'Mozilla/5.0 (Linux; Android 14; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

function buildFeedHeaders(browserUa: boolean): Record<string, string> {
  const headers: Record<string, string> = {
    Accept:
      'application/rss+xml, application/atom+xml, application/feed+json, application/rdf+xml, application/xml, text/xml;q=0.9, application/json;q=0.85, */*;q=0.8',
    'Cache-Control': 'no-cache, no-store, max-age=0',
    Pragma: 'no-cache',
  };
  if (typeof document === 'undefined') {
    headers['User-Agent'] = browserUa
      ? BROWSER_USER_AGENT
      : 'MOHSEN-SCOUT/1.0 (Android RSS Reader)';
  }
  return headers;
}

export async function feedText(url: string, signal?: AbortSignal) {
  const retryDelays = [600, 1400];
  let useBrowserUa = false;
  for (let attempt = 0; ; attempt++) {
    try {
      return await request(
        url,
        async (res) => {
          if (!res.ok) throw new HttpError(res.status);
          return readLimitedText(res);
        },
        { signal, headers: buildFeedHeaders(useBrowserUa), cache: 'no-store' },
        20_000,
      );
    } catch (error) {
      if (
        !useBrowserUa &&
        typeof document === 'undefined' &&
        error instanceof HttpError &&
        (error.status === 403 || error.status === 406)
      ) {
        useBrowserUa = true;
        continue;
      }
      const retry =
        error instanceof TimeoutError ||
        error instanceof TypeError ||
        (error instanceof HttpError &&
          (error.status === 408 || error.status === 429 || error.status >= 500));
      if (signal?.aborted || !retry || attempt >= retryDelays.length) throw error;
      await new Promise((resolve) => setTimeout(resolve, retryDelays[attempt]));
    }
  }
}

export async function fetchAndParseFeed(
  source: Source,
  url: string,
  signal?: AbortSignal,
): Promise<{ stories: Story[]; resolvedUrl: string }> {
  const raw = await feedText(url, signal);
  try {
    return { stories: parseFeed(raw, source), resolvedUrl: url };
  } catch (parseError) {
    const discovered = discoverFeedUrl(raw, url);
    if (!discovered || discovered === url || signal?.aborted) {
      throw parseError;
    }
    const discoveredRaw = await feedText(discovered, signal);
    return { stories: parseFeed(discoveredRaw, source), resolvedUrl: discovered };
  }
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
