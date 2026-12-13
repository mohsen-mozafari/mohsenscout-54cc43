export const MAX_OG_HTML_BYTES = 131_072; // 128 KB byte cap for head/OG metadata scanning
export const MAX_NON_STREAM_CONTENT_LENGTH = 2 * 1024 * 1024; // 2 MB hard cap when streaming is unavailable

export type BoundedReadMode = 'reject' | 'truncate';

export type BoundedReadOptions = {
  maxBytes: number;
  mode: BoundedReadMode;
  /**
   * Maximum bytes permitted when the runtime does not expose ReadableStream (`response.body.getReader`).
   * Defaults to `maxBytes` in `reject` mode, or `MAX_NON_STREAM_CONTENT_LENGTH` in `truncate` mode.
   */
  maxNonStreamBytes?: number;
  rejectBinary?: boolean;
  stopPattern?: RegExp;
  signal?: AbortSignal;
};

export type BoundedReadResult =
  | {
      ok: true;
      text: string;
      bytesRead: number;
      truncated: boolean;
      /** True when incremental ReadableStream chunking enforced the cap during download. */
      streamed: boolean;
    }
  | {
      ok: false;
      reason:
        | 'oversized_content_length'
        | 'oversized_stream_body'
        | 'oversized_non_stream_body'
        | 'binary_payload'
        | 'aborted';
    };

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
  const end = bytes.byteLength;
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

/**
 * Truncates a JS string to fit within `maxBytes` UTF-8 bytes without splitting
 * UTF-16 surrogate pairs (e.g. emoji) or producing invalid sequences.
 */
function truncateStringToUtf8Bytes(text: string, maxBytes: number): string {
  if (utf8ByteLength(text) <= maxBytes) return text;
  // Walk code points safely using Array.from / codePointAt
  let out = '';
  let usedBytes = 0;
  for (const ch of text) {
    const chBytes = utf8ByteLength(ch);
    if (usedBytes + chBytes > maxBytes) break;
    out += ch;
    usedBytes += chBytes;
  }
  return out;
}

function decodeWithinByteCap(bytes: Uint8Array, maxBytes: number): string {
  const sliced = bytes.byteLength > maxBytes ? bytes.subarray(0, maxBytes) : bytes;
  const trimmed = trimIncompleteUtf8Tail(sliced);
  const decoder = new TextDecoder('utf-8', { fatal: false });
  const text = decoder.decode(trimmed);
  // Guarantee decoded UTF-8 byte length never exceeds maxBytes even if invalid interior bytes
  // expanded to U+FFFD (3 bytes each).
  return truncateStringToUtf8Bytes(text, maxBytes);
}

export type BoundedResponseLike = {
  headers?: Pick<Headers, 'get'>;
  body?: ReadableStream<Uint8Array> | null;
  arrayBuffer?: () => Promise<ArrayBuffer>;
  text?: () => Promise<string>;
};

function parseContentLength(response: BoundedResponseLike): number {
  const raw = response.headers?.get?.('content-length');
  if (!raw) return NaN;
  const parsed = Number(raw.trim());
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : NaN;
}

function isAbortLikeError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return error.name === 'AbortError' || /abort|cancel/i.test(error.message);
}

/**
 * Reads text from a Fetch `Response` with explicit byte limits.
 *
 * - When `ReadableStream` (`response.body.getReader`) is available, enforces the byte cap
 *   incrementally as chunks arrive and cancels the stream immediately on overflow or stop match.
 * - When `ReadableStream` is unavailable (e.g. React Native Hermes fetch without streams),
 *   rejects oversized `Content-Length` headers before reading, then prefers `arrayBuffer()`
 *   so binary detection and byte-cap checks run before UTF-16 string allocation. Note that
 *   non-stream runtimes cannot prevent the underlying HTTP client from buffering the response
 *   before JS receives it when `Content-Length` is omitted or understated.
 */
export async function readBoundedTextResponse(
  response: BoundedResponseLike,
  options: BoundedReadOptions,
): Promise<BoundedReadResult> {
  const {
    maxBytes,
    mode,
    maxNonStreamBytes = mode === 'reject' ? maxBytes : MAX_NON_STREAM_CONTENT_LENGTH,
    rejectBinary = true,
    stopPattern,
    signal,
  } = options;

  if (signal?.aborted) {
    return { ok: false, reason: 'aborted' };
  }

  const contentLength = parseContentLength(response);
  const body = response.body;
  const reader = body && typeof body.getReader === 'function' ? body.getReader() : undefined;

  if (!reader) {
    // Non-stream path: reject immediately if declared Content-Length already exceeds our cap.
    if (Number.isFinite(contentLength) && contentLength > maxNonStreamBytes) {
      return { ok: false, reason: 'oversized_content_length' };
    }

    if (typeof response.arrayBuffer === 'function') {
      let buffer: ArrayBuffer;
      try {
        buffer = await response.arrayBuffer();
      } catch (error) {
        if (signal?.aborted || isAbortLikeError(error)) {
          return { ok: false, reason: 'aborted' };
        }
        throw error;
      }
      if (signal?.aborted) {
        return { ok: false, reason: 'aborted' };
      }
      const bytes = new Uint8Array(buffer);
      if (bytes.byteLength > maxNonStreamBytes) {
        return { ok: false, reason: 'oversized_non_stream_body' };
      }
      const inspectSlice =
        mode === 'truncate' && bytes.byteLength > maxBytes ? bytes.subarray(0, maxBytes) : bytes;
      if (rejectBinary && hasNulByte(inspectSlice)) {
        return { ok: false, reason: 'binary_payload' };
      }
      if (mode === 'reject' && bytes.byteLength > maxBytes) {
        return { ok: false, reason: 'oversized_non_stream_body' };
      }
      const truncated = mode === 'truncate' && bytes.byteLength > maxBytes;
      const text =
        mode === 'truncate'
          ? decodeWithinByteCap(inspectSlice, maxBytes)
          : new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      return {
        ok: true,
        text,
        bytesRead: inspectSlice.byteLength,
        truncated,
        streamed: false,
      };
    }

    // Minimal Response polyfill without arrayBuffer() or getReader(): fallback to text().
    if (typeof response.text !== 'function') {
      return { ok: false, reason: 'oversized_non_stream_body' };
    }
    let text: string;
    try {
      text = await response.text();
    } catch (error) {
      if (signal?.aborted || isAbortLikeError(error)) {
        return { ok: false, reason: 'aborted' };
      }
      throw error;
    }
    if (signal?.aborted) {
      return { ok: false, reason: 'aborted' };
    }
    const bytes = utf8ByteLength(text);
    if (bytes > maxNonStreamBytes) {
      return { ok: false, reason: 'oversized_non_stream_body' };
    }
    if (rejectBinary && text.includes('\u0000')) {
      return { ok: false, reason: 'binary_payload' };
    }
    if (mode === 'reject' && bytes > maxBytes) {
      return { ok: false, reason: 'oversized_non_stream_body' };
    }
    if (bytes <= maxBytes) {
      return { ok: true, text, bytesRead: bytes, truncated: false, streamed: false };
    }
    const truncatedText = truncateStringToUtf8Bytes(text, maxBytes);
    return {
      ok: true,
      text: truncatedText,
      bytesRead: utf8ByteLength(truncatedText),
      truncated: true,
      streamed: false,
    };
  }

  // Streaming path: in strict reject mode, reject immediately if Content-Length exceeds maxBytes.
  if (mode === 'reject' && Number.isFinite(contentLength) && contentLength > maxBytes) {
    await reader.cancel().catch(() => undefined);
    try {
      reader.releaseLock();
    } catch {
      // ignore
    }
    return { ok: false, reason: 'oversized_content_length' };
  }

  const decoder = new TextDecoder('utf-8', { fatal: false });
  let totalBytes = 0;
  let result = '';
  let truncated = false;
  let stopSearchTail = '';

  const onAbort = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  try {
    while (true) {
      if (signal?.aborted) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, reason: 'aborted' };
      }

      let chunkResult: ReadableStreamReadResult<Uint8Array>;
      try {
        chunkResult = await reader.read();
      } catch (error) {
        if (signal?.aborted || isAbortLikeError(error)) {
          return { ok: false, reason: 'aborted' };
        }
        throw error;
      }

      if (chunkResult.done) break;
      const value = chunkResult.value;
      if (!value || value.byteLength === 0) continue;

      if (mode === 'reject') {
        if (totalBytes + value.byteLength > maxBytes) {
          await reader.cancel().catch(() => undefined);
          return { ok: false, reason: 'oversized_stream_body' };
        }
        if (rejectBinary && hasNulByte(value)) {
          await reader.cancel().catch(() => undefined);
          return { ok: false, reason: 'binary_payload' };
        }
        totalBytes += value.byteLength;
        result += decoder.decode(value, { stream: true });
      } else {
        const remaining = maxBytes - totalBytes;
        const slice = value.byteLength > remaining ? value.subarray(0, remaining) : value;
        if (rejectBinary && hasNulByte(slice)) {
          await reader.cancel().catch(() => undefined);
          return { ok: false, reason: 'binary_payload' };
        }
        const hitCap = value.byteLength >= remaining;
        const safeSlice = hitCap ? trimIncompleteUtf8Tail(slice) : slice;
        const decodedPiece = decoder.decode(safeSlice, { stream: !hitCap });
        result += decodedPiece;
        totalBytes += safeSlice.byteLength;

        if (stopPattern) {
          const searchWindow = stopSearchTail + decodedPiece;
          if (stopPattern.test(searchWindow)) {
            await reader.cancel().catch(() => undefined);
            break;
          }
          stopSearchTail = searchWindow.slice(-32);
        }

        if (hitCap) {
          if (value.byteLength > remaining) {
            truncated = true;
          } else {
            // Exact byte boundary: peek once to see whether more bytes follow before canceling.
            const peek = await reader.read().catch(() => ({ done: true, value: undefined }));
            truncated = !peek.done && !!peek.value && peek.value.byteLength > 0;
          }
          await reader.cancel().catch(() => undefined);
          break;
        }
      }
    }

    if (mode === 'reject' || !truncated) {
      result += decoder.decode();
    }

    if (mode === 'truncate') {
      result = truncateStringToUtf8Bytes(result, maxBytes);
    }

    return {
      ok: true,
      text: result,
      bytesRead: totalBytes,
      truncated,
      streamed: true,
    };
  } finally {
    signal?.removeEventListener('abort', onAbort);
    try {
      reader.releaseLock();
    } catch {
      // Already released
    }
  }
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
  signal?: AbortSignal,
): Promise<{ ok: true; html: string } | { ok: false; reason: string }> {
  const contentType = response.headers.get('content-type');
  if (!isAllowedHtmlContentType(contentType)) {
    return {
      ok: false,
      reason: `unsupported_content_type:${contentType?.split(';')[0]?.trim() ?? 'unknown'}`,
    };
  }

  const res = await readBoundedTextResponse(response, {
    maxBytes,
    mode: 'truncate',
    maxNonStreamBytes: MAX_NON_STREAM_CONTENT_LENGTH,
    rejectBinary: true,
    stopPattern: /<\/head>/i,
    signal,
  });

  if (!res.ok) {
    return { ok: false, reason: res.reason };
  }
  return { ok: true, html: res.text };
}
