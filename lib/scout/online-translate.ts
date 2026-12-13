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
 * Returns true when the text is already predominantly Persian/Arabic script,
 * so online translation does not mangle already-Persian titles or descriptions.
 */
export function isMostlyPersian(text: string): boolean {
  const persianMatches = text.match(/[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/g);
  if (!persianMatches || persianMatches.length < 3) return false;
  const latinMatches = text.match(/[A-Za-z]/g);
  const latinCount = latinMatches ? latinMatches.length : 0;
  return persianMatches.length / (persianMatches.length + latinCount) >= 0.65;
}

async function googleGtxTranslate(text: string, signal?: AbortSignal): Promise<string> {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=fa&dt=t&q=${encodeURIComponent(text)}`;
  const data = await request<unknown>(
    url,
    (res) => {
      if (!res.ok) throw new HttpError(res.status);
      return res.json();
    },
    { headers: { Accept: 'application/json' }, signal },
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

async function myMemoryTranslateChunk(chunk: string, signal?: AbortSignal): Promise<string> {
  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(chunk)}&langpair=autodetect|fa`;
  const data = await request<{
    responseData?: { translatedText?: string };
    responseStatus?: number;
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
  if (!translated || data?.responseStatus === 403 || data?.responseStatus === 429) {
    throw new Error(
      data?.responseStatus === 429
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
      separators.push(sep || ' ');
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

async function myMemoryTranslate(text: string, signal?: AbortSignal): Promise<string> {
  // MyMemory enforces ~500 UTF-8 bytes per query; split safely on UTF-8 byte boundaries
  // while preserving intervening whitespace and paragraph breaks.
  const { chunks, separators } = splitUtf8ByBytesWithSeparators(text, 440);
  if (chunks.length === 0) return '';
  if (chunks.length === 1) {
    return myMemoryTranslateChunk(chunks[0], signal);
  }
  const out: string[] = [];
  for (let i = 0; i < chunks.length; i += 1) {
    if (signal?.aborted) throw makeTranslateAbortError();
    if (i > 0) out.push(separators[i - 1] ?? ' ');
    out.push(await myMemoryTranslateChunk(chunks[i], signal));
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
        const timer = setTimeout(() => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        }, 400 * (attempt + 1));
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
    return await withBoundedRetry(() => googleGtxTranslate(trimmed, signal), 1, signal);
  } catch (err) {
    if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
      throw makeTranslateAbortError();
    }
    return await withBoundedRetry(() => myMemoryTranslate(trimmed, signal), 1, signal);
  }
}

export async function translatePartsOnline(
  parts: string[],
  signal?: AbortSignal,
): Promise<string[]> {
  const output: string[] = [];
  for (const part of parts) {
    if (signal?.aborted) throw makeTranslateAbortError();
    const translated = await translateSingleOnline(part, signal);
    if (!translated) {
      throw new Error('Online translation could not translate this story. Check your connection.');
    }
    output.push(translated);
  }
  return output;
}
