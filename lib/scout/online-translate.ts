import { HttpError, request, TimeoutError } from './network';

export function utf8ByteLength(value: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(value).byteLength;
  }
  let bytes = 0;
  for (const ch of value) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp <= 0x7f) bytes += 1;
    else if (cp <= 0x7ff) bytes += 2;
    else if (cp <= 0xffff) bytes += 3;
    else bytes += 4;
  }
  return bytes;
}

/**
 * Splits text into chunks whose UTF-8 byte length does not exceed `maxBytes`,
 * without breaking Unicode surrogate pairs or mid-word when whitespace is available.
 */
export function splitUtf8ByBytes(text: string, maxBytes = 440): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (utf8ByteLength(trimmed) <= maxBytes) return [trimmed];

  const chars = Array.from(trimmed);
  const chunks: string[] = [];
  let start = 0;

  while (start < chars.length) {
    while (start < chars.length && /\s/.test(chars[start])) start += 1;
    if (start >= chars.length) break;

    let end = start;
    let bytes = 0;
    let lastWhitespace = -1;

    while (end < chars.length) {
      const ch = chars[end];
      const chBytes = utf8ByteLength(ch);
      if (bytes + chBytes > maxBytes) break;
      bytes += chBytes;
      if (/\s/.test(ch)) lastWhitespace = end;
      end += 1;
    }

    if (end === start) {
      // Single codepoint larger than maxBytes; emit it to guarantee progress
      end = start + 1;
    } else if (end < chars.length && lastWhitespace > start) {
      end = lastWhitespace;
    }

    const piece = chars.slice(start, end).join('').trim();
    if (piece) chunks.push(piece);
    start = end;
  }

  return chunks;
}

function makeTranslateAbortError(): Error {
  const err = new Error('Translation cancelled.');
  err.name = 'AbortError';
  return err;
}

/**
 * Returns true when the text is already predominantly Persian,
 * so online translation does not mangle already-Persian titles or descriptions,
 * while still translating Arabic-script text that uses Arabic-exclusive letters.
 */
export function isMostlyPersian(text: string): boolean {
  const scriptMatches = text.match(/[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/g);
  if (!scriptMatches || scriptMatches.length < 3) return false;
  const arabicOnlyMatches = text.match(/[\u0629\u064A\u0643\u0649\u0623\u0625\u0624]/g);
  const persianExclusiveMatches = text.match(/[\u067E\u0686\u0698\u06AF\u06A9\u06CC]/g);
  const arabicOnlyCount = arabicOnlyMatches ? arabicOnlyMatches.length : 0;
  const persianExclusiveCount = persianExclusiveMatches ? persianExclusiveMatches.length : 0;
  if (arabicOnlyCount > 0 && persianExclusiveCount === 0) return false;
  if (arabicOnlyCount >= 2 && arabicOnlyCount > persianExclusiveCount) return false;
  const latinMatches = text.match(/[A-Za-z]/g);
  const latinCount = latinMatches ? latinMatches.length : 0;
  return scriptMatches.length / (scriptMatches.length + latinCount) >= 0.65;
}

const GOOGLE_GTX_MAX_GET_URL_LEN = 1800;

const MYMEMORY_ERROR_PAYLOAD_RE =
  /^(?:MYMEMORY WARNING\b|QUERY LENGTH LIMIT EXCEEDED\b|INVALID (?:SOURCE|TARGET) LANGUAGE\b|PLEASE SELECT TWO DISTINCT LANGUAGES\b|NO QUERY SPECIFIED\b)/i;

async function googleGtxTranslate(
  text: string,
  targetLang: 'fa' | 'en',
  signal?: AbortSignal,
): Promise<string> {
  const encodedText = encodeURIComponent(text);
  const baseParams = `client=gtx&sl=auto&tl=${targetLang}&dt=t`;
  const getUrl = `https://translate.googleapis.com/translate_a/single?${baseParams}&q=${encodedText}`;
  const usePost = getUrl.length > GOOGLE_GTX_MAX_GET_URL_LEN;
  const url = usePost
    ? `https://translate.googleapis.com/translate_a/single?${baseParams}`
    : getUrl;
  const init: RequestInit = usePost
    ? {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        },
        body: `q=${encodedText}`,
        signal,
      }
    : { headers: { Accept: 'application/json' }, signal };

  const data = await request<unknown>(
    url,
    (res) => {
      if (!res.ok) throw new HttpError(res.status);
      return res.json();
    },
    init,
    10_000,
  );
  if (!Array.isArray(data) || !Array.isArray(data[0])) {
    throw new Error('Unexpected response from Google Translate service.');
  }
  const translated = (data[0] as unknown[])
    .map((segment) => (Array.isArray(segment) && typeof segment[0] === 'string' ? segment[0] : ''))
    .join('')
    .trim();
  if (!translated) throw new Error('Google Translate returned an empty translation.');
  return translated;
}

async function myMemoryTranslateChunk(
  chunk: string,
  targetLang: 'fa' | 'en',
  signal?: AbortSignal,
): Promise<string> {
  const langPair = targetLang === 'en' ? 'fa|en' : 'autodetect|fa';
  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(chunk)}&langpair=${encodeURIComponent(langPair)}`;
  const data = await request<{
    responseData?: { translatedText?: string };
    responseStatus?: number | string;
    responseDetails?: string;
    quotaFinished?: boolean;
  }>(
    url,
    (res) => {
      if (!res.ok) throw new HttpError(res.status);
      return res.json();
    },
    { headers: { Accept: 'application/json' }, signal },
    10_000,
  );
  const translated = data?.responseData?.translatedText?.trim() ?? '';
  const statusCode =
    data?.responseStatus !== undefined && data?.responseStatus !== null
      ? Number(data.responseStatus)
      : NaN;
  const isErrorStatus = Number.isFinite(statusCode) && statusCode >= 400;
  const isErrorPayload = MYMEMORY_ERROR_PAYLOAD_RE.test(translated);
  if (!translated || data?.quotaFinished === true || isErrorStatus || isErrorPayload) {
    const isRateLimit =
      data?.quotaFinished === true || statusCode === 429 || /^MYMEMORY WARNING\b/i.test(translated);
    throw new Error(
      isRateLimit
        ? 'MyMemory rate limit reached. Try again later or use offline mode.'
        : 'Fallback translation service (MyMemory) is unavailable.',
    );
  }
  return translated;
}

function splitUtf8ByBytesWithSeparators(
  text: string,
  maxBytes = 440,
): { chunks: string[]; separators: string[] } {
  const trimmed = text.trim();
  if (!trimmed) return { chunks: [], separators: [] };
  if (utf8ByteLength(trimmed) <= maxBytes) return { chunks: [trimmed], separators: [] };

  const chars = Array.from(trimmed);
  const chunks: string[] = [];
  const separators: string[] = [];
  let start = 0;

  while (start < chars.length) {
    const wsStart = start;
    while (start < chars.length && /\s/.test(chars[start])) start += 1;
    if (start >= chars.length) break;
    if (chunks.length > 0) {
      const sep = chars.slice(wsStart, start).join('');
      separators.push(sep);
    }

    let end = start;
    let bytes = 0;
    let lastWhitespace = -1;

    while (end < chars.length) {
      const ch = chars[end];
      const chBytes = utf8ByteLength(ch);
      if (bytes + chBytes > maxBytes) break;
      bytes += chBytes;
      if (/\s/.test(ch)) lastWhitespace = end;
      end += 1;
    }

    if (end === start) {
      end = start + 1;
    } else if (end < chars.length && lastWhitespace > start) {
      end = lastWhitespace;
    }

    const piece = chars.slice(start, end).join('').trim();
    if (piece) chunks.push(piece);
    start = end;
  }

  return { chunks, separators };
}

async function myMemoryTranslate(
  text: string,
  targetLang: 'fa' | 'en',
  signal?: AbortSignal,
): Promise<string> {
  // MyMemory enforces ~500 UTF-8 bytes per query; split safely on UTF-8 byte boundaries
  // while preserving intervening whitespace and paragraph breaks.
  const { chunks, separators } = splitUtf8ByBytesWithSeparators(text, 440);
  if (chunks.length === 0) return '';
  if (chunks.length === 1) {
    return myMemoryTranslateChunk(chunks[0], targetLang, signal);
  }
  const out: string[] = [];
  for (let i = 0; i < chunks.length; i += 1) {
    if (signal?.aborted) throw makeTranslateAbortError();
    if (i > 0) out.push(separators[i - 1] ?? '');
    out.push(await myMemoryTranslateChunk(chunks[i], targetLang, signal));
  }
  return out.join('');
}

async function withBoundedRetry<T>(
  fn: () => Promise<T>,
  maxRetries = 1,
  signal?: AbortSignal,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    if (signal?.aborted) throw makeTranslateAbortError();
    try {
      return await fn();
    } catch (error) {
      if (signal?.aborted || (error instanceof Error && error.name === 'AbortError')) {
        throw makeTranslateAbortError();
      }
      lastError = error;
      const isRetryable =
        error instanceof TimeoutError || (error instanceof HttpError && error.status >= 500);
      if (!isRetryable || attempt >= maxRetries) break;
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
          },
          400 * (attempt + 1),
        );
        const onAbort = () => {
          clearTimeout(timer);
          reject(makeTranslateAbortError());
        };
        signal?.addEventListener('abort', onAbort, { once: true });
      });
    }
  }
  throw lastError;
}

export async function translateSingleOnline(text: string, signal?: AbortSignal): Promise<string> {
  if (signal?.aborted) throw makeTranslateAbortError();
  const trimmed = text.trim();
  if (!trimmed) return '';
  if (isMostlyPersian(trimmed)) return trimmed;
  try {
    return await withBoundedRetry(() => googleGtxTranslate(trimmed, 'fa', signal), 1, signal);
  } catch (err) {
    if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
      throw makeTranslateAbortError();
    }
    return await withBoundedRetry(() => myMemoryTranslate(trimmed, 'fa', signal), 1, signal);
  }
}

/**
 * Translates non-English (e.g. Persian) project titles or custom topics into English
 * search keywords using the same zero-API-key translation endpoints as the news desk.
 */
export async function translateToEnglishOnline(
  text: string,
  signal?: AbortSignal,
): Promise<string> {
  if (signal?.aborted) throw makeTranslateAbortError();
  const trimmed = text.trim();
  if (!trimmed) return '';
  if (!/[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(trimmed)) return trimmed;
  try {
    return await withBoundedRetry(() => googleGtxTranslate(trimmed, 'en', signal), 1, signal);
  } catch (err) {
    if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
      throw makeTranslateAbortError();
    }
    return await withBoundedRetry(() => myMemoryTranslate(trimmed, 'en', signal), 1, signal);
  }
}

const ONLINE_TRANSLATE_CONCURRENCY = 3;

export async function translatePartsOnline(
  parts: string[],
  signal?: AbortSignal,
): Promise<string[]> {
  if (parts.length === 0) return [];
  if (signal?.aborted) throw makeTranslateAbortError();

  const output = Array.from<string>({ length: parts.length });
  const batchController = new AbortController();
  const onParentAbort = () => batchController.abort();
  signal?.addEventListener('abort', onParentAbort, { once: true });

  let nextIndex = 0;
  let firstError: unknown = null;

  const worker = async () => {
    while (true) {
      if (batchController.signal.aborted) return;
      const idx = nextIndex;
      if (idx >= parts.length) return;
      nextIndex += 1;
      try {
        const translated = await translateSingleOnline(parts[idx], batchController.signal);
        if (batchController.signal.aborted) return;
        if (!translated) {
          throw new Error(
            'Online translation could not translate this story. Check your connection.',
          );
        }
        output[idx] = translated;
      } catch (err) {
        if (firstError === null) {
          firstError = err;
          batchController.abort();
        }
        return;
      }
    }
  };

  try {
    const workerCount = Math.min(ONLINE_TRANSLATE_CONCURRENCY, parts.length);
    await Promise.all(Array.from({ length: workerCount }, () => worker()));
    if (signal?.aborted) throw makeTranslateAbortError();
    if (firstError !== null) throw firstError;
    return output;
  } finally {
    signal?.removeEventListener('abort', onParentAbort);
  }
}
