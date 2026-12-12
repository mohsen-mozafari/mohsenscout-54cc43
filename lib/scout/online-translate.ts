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

async function googleGtxTranslate(text: string): Promise<string> {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=fa&dt=t&q=${encodeURIComponent(text)}`;
  const data = await request<unknown>(
    url,
    (res) => {
      if (!res.ok) throw new HttpError(res.status);
      return res.json();
    },
    { headers: { Accept: 'application/json' } },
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

async function myMemoryTranslateChunk(chunk: string): Promise<string> {
  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(chunk)}&langpair=en|fa`;
  const data = await request<{
    responseData?: { translatedText?: string };
    responseStatus?: number;
  }>(
    url,
    (res) => {
      if (!res.ok) throw new HttpError(res.status);
      return res.json();
    },
    { headers: { Accept: 'application/json' } },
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

async function myMemoryTranslate(text: string): Promise<string> {
  // MyMemory enforces ~500 UTF-8 bytes per query; split safely on UTF-8 byte boundaries.
  const pieces = splitUtf8ByBytes(text, 440);
  if (pieces.length === 0) return '';
  if (pieces.length === 1) {
    return myMemoryTranslateChunk(pieces[0]);
  }
  const out: string[] = [];
  for (const piece of pieces) {
    out.push(await myMemoryTranslateChunk(piece));
  }
  return out.join(' ');
}

async function withBoundedRetry<T>(fn: () => Promise<T>, maxRetries = 1): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      const isRetryable =
        error instanceof TimeoutError || (error instanceof HttpError && error.status >= 500);
      if (!isRetryable || attempt >= maxRetries) break;
      await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
    }
  }
  throw lastError;
}

export async function translateSingleOnline(text: string): Promise<string> {
  const trimmed = text.trim();
  if (!trimmed) return '';
  try {
    return await withBoundedRetry(() => googleGtxTranslate(trimmed), 1);
  } catch {
    return await withBoundedRetry(() => myMemoryTranslate(trimmed), 1);
  }
}

export async function translatePartsOnline(parts: string[]): Promise<string[]> {
  const output: string[] = [];
  for (const part of parts) {
    const translated = await translateSingleOnline(part);
    if (!translated) {
      throw new Error('Online translation could not translate this story. Check your connection.');
    }
    output.push(translated);
  }
  return output;
}
