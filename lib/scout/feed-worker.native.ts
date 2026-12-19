import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import type { Story } from './feed';
import type { Source } from './sources';

export type OffThreadStoriesResult = {
  stories: Story[];
  engine: 'android-native' | 'web-worker';
  format: 'xml' | 'xml-loose' | 'json';
  nativeParseMs?: number;
};

type NativeFeedParserResponse = {
  engine?: string;
  format?: 'xml' | 'xml-loose' | 'json';
  nativeParseMs?: number;
  stories?: Story[];
};

type NativeFeedParserModule = {
  parseFeed: (
    requestId: string,
    raw: string,
    sourceMeta: {
      name: string;
      site: string;
      official: boolean;
      relevance: boolean;
    },
    maxEntries: number,
  ) => Promise<NativeFeedParserResponse>;
  cancelParse?: (requestId: string) => boolean;
  activeParseCount?: () => number;
};

let nativeParserChecked = false;
let cachedNativeParser: NativeFeedParserModule | null = null;
let nativeReqCounter = 1;

function getAndroidNativeParser(): NativeFeedParserModule | null {
  if (Platform.OS !== 'android') return null;
  if (!nativeParserChecked) {
    nativeParserChecked = true;
    try {
      const mod = requireOptionalNativeModule<NativeFeedParserModule>('ScoutFeedParser');
      cachedNativeParser = mod && typeof mod.parseFeed === 'function' ? mod : null;
    } catch {
      cachedNativeParser = null;
    }
  }
  return cachedNativeParser;
}

export function hasOffThreadFeedParser(): boolean {
  return getAndroidNativeParser() !== null;
}

function makeAbortError(cause?: unknown): Error {
  const err = cause === undefined ? new Error('Aborted') : new Error('Aborted', { cause });
  err.name = 'AbortError';
  return err;
}

/**
 * End-to-end native Android background feed parser (RSS, Atom, RDF, JSON Feed,
 * and loose XML recovery) with real request-level cancellation and structured JSI return values.
 * Zero precheck regex, zero giant JSON.parse, and zero entry mapping on the JS thread.
 */
export async function parseFeedOffThread(
  raw: string,
  source: Source,
  maxEntries: number,
  signal?: AbortSignal,
): Promise<OffThreadStoriesResult | null> {
  if (signal?.aborted) throw makeAbortError();
  const nativeModule = getAndroidNativeParser();
  if (!nativeModule) return null;

  const requestId = `native-${nativeReqCounter++}-${Date.now()}`;
  const onAbort = () => {
    try {
      nativeModule.cancelParse?.(requestId);
    } catch {
      // ignore cancellation bridge errors
    }
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  try {
    const result = await nativeModule.parseFeed(
      requestId,
      raw,
      {
        name: source.name,
        site: source.site,
        official: source.official,
        relevance: Boolean(source.relevance),
      },
      maxEntries,
    );
    if (signal?.aborted) throw makeAbortError();
    if (!result || !Array.isArray(result.stories)) return null;
    return {
      stories: result.stories,
      engine: 'android-native',
      format: result.format ?? 'xml',
      nativeParseMs: result.nativeParseMs,
    };
  } catch (err) {
    if (signal?.aborted) throw makeAbortError(err);
    const code =
      err && typeof err === 'object' && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    if (code === 'PARSE_CANCELLED') {
      throw makeAbortError(err);
    }
    if (code === 'INVALID_FEED') {
      throw new Error(err instanceof Error ? err.message : 'Invalid feed', { cause: err });
    }
    throw err;
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}
