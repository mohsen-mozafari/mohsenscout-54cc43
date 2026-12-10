import { Platform } from 'react-native';
import { recordDiagnostic } from './crash-log';
import { httpUrl } from './feed';
import { imagePool } from './scheduler';
import { URL } from './urls';

const RECOVERY_TIMEOUT_MS = 5_500;
const MAX_CACHE_ENTRIES = 150;
const MAX_OG_HTML_BYTES = 131_072; // 128 KB byte cap for head/OG metadata scanning
const MAX_NON_STREAM_CONTENT_LENGTH = 2 * 1024 * 1024; // 2 MB hard cap when streaming is unavailable
const POSITIVE_CACHE_TTL_MS = 30 * 60 * 1000;
const NEGATIVE_CACHE_TTL_MS = 5 * 60 * 1000;

function isAllowedHtmlContentType(contentType: string | null): boolean {
  if (!contentType) return true;
  const mediaType = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (!mediaType) return true;
  return (
    mediaType === 'text/html' ||
    mediaType === 'application/xhtml+xml' ||
    mediaType === 'application/xml' ||
    mediaType === 'text/xml' ||
    mediaType === 'text/plain'
  );
}

function utf8ByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).byteLength;
  }
  return text.length * 2;
}

/**
 * Reads only up to `maxBytes` UTF-8 bytes from an HTML response for OG metadata extraction.
 * Streams incrementally when ReadableStream is available and cancels the body immediately
 * once the byte cap or `</head>` is reached. Never accepts binary or oversized responses.
 */
export async function readBoundedRecoveryHtml(
  response: Response,
  maxBytes = MAX_OG_HTML_BYTES,
): Promise<{ ok: true; html: string } | { ok: false; reason: string }> {
  const contentType = response.headers.get('content-type');
  if (!isAllowedHtmlContentType(contentType)) {
    return { ok: false, reason: `unsupported_content_type:${contentType?.split(';')[0]?.trim() ?? 'unknown'}` };
  }

  const contentLengthHeader = response.headers.get('content-length');
  const contentLength = contentLengthHeader ? Number(contentLengthHeader) : NaN;
  const reader = response.body?.getReader?.();

  if (!reader) {
    if (Number.isFinite(contentLength) && contentLength > MAX_NON_STREAM_CONTENT_LENGTH) {
      return { ok: false, reason: 'oversized_content_length' };
    }
    const text = await response.text();
    const bytes = utf8ByteLength(text);
    if (bytes > MAX_NON_STREAM_CONTENT_LENGTH) {
      return { ok: false, reason: 'oversized_non_stream_body' };
    }
    // Check for null bytes indicating binary payload served with missing/wrong content-type.
    if (text.slice(0, 1024).includes('\u0000')) {
      return { ok: false, reason: 'binary_payload' };
    }
    if (bytes <= maxBytes) return { ok: true, html: text };
    // Enforce a true UTF-8 byte boundary on the fallback slice.
    const encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
    if (encoder) {
      const encoded = encoder.encode(text).subarray(0, maxBytes);
      return { ok: true, html: new TextDecoder('utf-8', { fatal: false }).decode(encoded) };
    }
    return { ok: true, html: text.slice(0, maxBytes) };
  }

  const decoder = new TextDecoder('utf-8', { fatal: false });
  let totalBytes = 0;
  let html = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      // Reject binary streams containing NUL bytes in the first chunk.
      if (totalBytes === 0) {
        const probeLen = Math.min(value.byteLength, 512);
        for (let i = 0; i < probeLen; i++) {
          if (value[i] === 0) {
            await reader.cancel().catch(() => undefined);
            return { ok: false, reason: 'binary_payload' };
          }
        }
      }
      const remaining = maxBytes - totalBytes;
      if (value.byteLength >= remaining) {
        html += decoder.decode(value.subarray(0, remaining), { stream: false });
        totalBytes = maxBytes;
        await reader.cancel().catch(() => undefined);
        break;
      }
      totalBytes += value.byteLength;
      html += decoder.decode(value, { stream: true });
      if (/<\/head>/i.test(html)) {
        html += decoder.decode();
        await reader.cancel().catch(() => undefined);
        break;
      }
    }
    if (totalBytes < maxBytes) {
      html += decoder.decode();
    }
    return { ok: true, html };
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Already released
    }
  }
}

type RecoveryCacheEntry = {
  images: string[];
  expiresAt: number;
};

const cache = new Map<string, RecoveryCacheEntry>();

export function clearRecoveryCache(articleUrl?: string): void {
  if (!articleUrl) {
    cache.clear();
    return;
  }
  const normalized = httpUrl(articleUrl);
  if (normalized) cache.delete(normalized);
}

function remember(articleUrl: string, images: string[]) {
  cache.delete(articleUrl);
  cache.set(articleUrl, {
    images,
    expiresAt: Date.now() + (images.length > 0 ? POSITIVE_CACHE_TTL_MS : NEGATIVE_CACHE_TTL_MS),
  });
  if (cache.size > MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
}

function readCache(articleUrl: string): string[] | undefined {
  const entry = cache.get(articleUrl);
  if (!entry) return undefined;
  if (Date.now() >= entry.expiresAt) {
    cache.delete(articleUrl);
    return undefined;
  }
  return entry.images;
}

function extractMetaImages(html: string, baseUrl: string): string[] {
  const headSlice = html;
  const found: string[] = [];
  const metaPattern = /<meta\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = metaPattern.exec(headSlice))) {
    const tag = match[0];
    const keyMatch = tag.match(/\b(?:property|name)\s*=\s*["']([^"']+)["']/i);
    if (!keyMatch) continue;
    const key = keyMatch[1].toLowerCase();
    if (
      key !== 'og:image' &&
      key !== 'og:image:secure_url' &&
      key !== 'og:image:url' &&
      key !== 'twitter:image' &&
      key !== 'twitter:image:src'
    ) {
      continue;
    }
    const contentMatch = tag.match(/\bcontent\s*=\s*["']([^"']+)["']/i);
    const raw = contentMatch?.[1]?.trim();
    if (!raw) continue;
    const resolved = httpUrl(raw, baseUrl);
    if (resolved) found.push(resolved);
  }

  const linkMatch = headSlice.match(
    /<link\b[^>]*\brel\s*=\s*["']image_src["'][^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>/i,
  );
  if (linkMatch?.[1]) {
    const resolved = httpUrl(linkMatch[1].trim(), baseUrl);
    if (resolved) found.push(resolved);
  }

  return [...new Set(found)];
}

/**
 * Lazily fetches an article page's OpenGraph / Twitter Card image metadata when RSS image
 * candidates all fail. Runs through the bounded `imagePool`, supports AbortSignal cancellation
 * when a card unmounts, and caches failures with a 5-minute TTL.
 */
export async function recoverArticleImages(
  articleUrl: string,
  forceRefresh = false,
  signal?: AbortSignal,
): Promise<string[]> {
  if (signal?.aborted) return [];
  const normalized = httpUrl(articleUrl);
  if (!normalized) return [];

  if (!forceRefresh) {
    const cached = readCache(normalized);
    if (cached !== undefined) return cached;
  }

  return imagePool
    .enqueue(
      async (jobSignal) => {
        if (jobSignal.aborted) return [];
        const controller = new AbortController();
        const onAbort = () => controller.abort();
        jobSignal.addEventListener('abort', onAbort, { once: true });
        const timer = setTimeout(() => controller.abort(), RECOVERY_TIMEOUT_MS);
        try {
          const origin = (() => {
            try {
              return new URL(normalized).origin;
            } catch {
              return undefined;
            }
          })();
          const headers: Record<string, string> =
            Platform.OS === 'web'
              ? { Accept: 'text/html,application/xhtml+xml' }
              : {
                  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                  'User-Agent':
                    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
                  ...(origin ? { Referer: `${origin}/` } : {}),
                };
          const response = await fetch(normalized, {
            signal: controller.signal,
            headers,
          });
          if (!response.ok) {
            remember(normalized, []);
            return [];
          }
          const bounded = await readBoundedRecoveryHtml(response);
          if (!bounded.ok) {
            recordDiagnostic('image', `OG recovery rejected (${bounded.reason})`, { level: 'warn' });
            remember(normalized, []);
            return [];
          }
          const images = extractMetaImages(bounded.html, normalized);
          remember(normalized, images);
          return images;
        } catch {
          if (!jobSignal.aborted) {
            remember(normalized, []);
          }
          return [];
        } finally {
          clearTimeout(timer);
          jobSignal.removeEventListener('abort', onAbort);
        }
      },
      {
        priority: forceRefresh ? 'high' : 'normal',
        signal,
        // Independent ref-counted deduplication in imagePool; bypass on manual retry.
        dedupeKey: forceRefresh ? undefined : `og:${normalized}`,
      },
    )
    .catch(() => []);
}
