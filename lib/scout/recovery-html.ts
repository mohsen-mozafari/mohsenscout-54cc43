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

export function utf8ByteLength(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).byteLength;
  }
  return text.length * 2;
}

/**
 * Strips any incomplete trailing UTF-8 multibyte sequence so decoding never emits
 * a 3-byte U+FFFD replacement character that would push the decoded string past `maxBytes`.
 */
export function trimIncompleteUtf8Tail(bytes: Uint8Array): Uint8Array {
  let end = bytes.byteLength;
  if (end === 0) return bytes;

  // Walk back over up to 3 continuation bytes (10xxxxxx) to inspect the lead byte.
  let leadIdx = end - 1;
  while (leadIdx >= 0 && end - leadIdx <= 4 && (bytes[leadIdx] & 0xc0) === 0x80) {
    leadIdx -= 1;
  }
  if (leadIdx < 0) {
    // Only continuation bytes at the start; trim them so decoder does not expand them to U+FFFD.
    return bytes.subarray(0, 0);
  }
  const lead = bytes[leadIdx];
  let expectedLen = 1;
  if ((lead & 0x80) === 0x00) {
    expectedLen = 1;
  } else if ((lead & 0xe0) === 0xc0) {
    expectedLen = 2;
  } else if ((lead & 0xf0) === 0xe0) {
    expectedLen = 3;
  } else if ((lead & 0xf8) === 0xf0) {
    expectedLen = 4;
  } else {
    // Invalid lead byte at end
    return bytes.subarray(0, leadIdx);
  }
  const actualLen = end - leadIdx;
  if (actualLen < expectedLen) {
    return bytes.subarray(0, leadIdx);
  }
  return bytes;
}

function hasNulByte(bytes: Uint8Array): boolean {
  for (let i = 0; i < bytes.byteLength; i++) {
    if (bytes[i] === 0) return true;
  }
  return false;
}

function decodeWithinByteCap(bytes: Uint8Array, maxBytes: number): string {
  const sliced = bytes.byteLength > maxBytes ? bytes.subarray(0, maxBytes) : bytes;
  const trimmed = trimIncompleteUtf8Tail(sliced);
  const decoder = new TextDecoder('utf-8', { fatal: false });
  let text = decoder.decode(trimmed);
  // Guarantee decoded UTF-8 byte length never exceeds maxBytes even if invalid interior bytes
  // expanded to U+FFFD (3 bytes each).
  while (utf8ByteLength(text) > maxBytes && text.length > 0) {
    text = text.slice(0, Math.max(0, text.length - 1));
  }
  return text;
}

/**
 * Reads only up to `maxBytes` UTF-8 bytes from an HTML response for OG metadata extraction.
 * Streams incrementally when ReadableStream is available and cancels the body immediately
 * once the byte cap or `</head>` is reached. Never accepts binary or oversized responses,
 * and guarantees the returned string's UTF-8 byte length is <= `maxBytes`.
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
    if (text.includes('\u0000')) {
      return { ok: false, reason: 'binary_payload' };
    }
    if (bytes <= maxBytes) return { ok: true, html: text };
    if (typeof TextEncoder !== 'undefined') {
      const encoded = new TextEncoder().encode(text);
      return { ok: true, html: decodeWithinByteCap(encoded, maxBytes) };
    }
    return { ok: true, html: text.slice(0, maxBytes) };
  }

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      if (hasNulByte(value)) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, reason: 'binary_payload' };
      }
      const remaining = maxBytes - totalBytes;
      if (value.byteLength >= remaining) {
        chunks.push(value.subarray(0, remaining));
        totalBytes = maxBytes;
        await reader.cancel().catch(() => undefined);
        break;
      }
      chunks.push(value);
      totalBytes += value.byteLength;

      // Fast-path ASCII check for </head> without allocating full decode until needed.
      const combinedSoFar = new Uint8Array(totalBytes);
      let offset = 0;
      for (const c of chunks) {
        combinedSoFar.set(c, offset);
        offset += c.byteLength;
      }
      const preview = decodeWithinByteCap(combinedSoFar, maxBytes);
      if (/<\/head>/i.test(preview)) {
        await reader.cancel().catch(() => undefined);
        return { ok: true, html: preview };
      }
    }

    const combined = new Uint8Array(totalBytes);
    let offset = 0;
    for (const c of chunks) {
      combined.set(c, offset);
      offset += c.byteLength;
    }
    return { ok: true, html: decodeWithinByteCap(combined, maxBytes) };
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // Already released
    }
  }
}
