export const MAX_OG_HTML_BYTES = 131_072; // 128 KB byte cap for head/OG metadata scanning
const MAX_NON_STREAM_CONTENT_LENGTH = 2 * 1024 * 1024; // 2 MB hard cap when streaming is unavailable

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
    return {
      ok: false,
      reason: `unsupported_content_type:${contentType?.split(';')[0]?.trim() ?? 'unknown'}`,
    };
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
