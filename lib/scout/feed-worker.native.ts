import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';

export type OffThreadParseResult = {
  foundRoot: boolean;
  entries: Record<string, unknown>[];
  engine: 'android-native' | 'web-worker';
};

type NativeFeedParserModule = {
  parseFeedXml: (rawXml: string, maxEntries: number) => Promise<string>;
};

let nativeParserChecked = false;
let cachedNativeParser: NativeFeedParserModule | null = null;

function getAndroidNativeParser(): NativeFeedParserModule | null {
  if (Platform.OS !== 'android') return null;
  if (!nativeParserChecked) {
    nativeParserChecked = true;
    try {
      cachedNativeParser = requireOptionalNativeModule<NativeFeedParserModule>('ScoutFeedParser');
    } catch {
      cachedNativeParser = null;
    }
  }
  return cachedNativeParser;
}

export function hasOffThreadFeedParser(): boolean {
  return getAndroidNativeParser() !== null;
}

/**
 * Offload heavy RSS/Atom/RDF XML parsing to Android's Kotlin XmlPullParser
 * background thread pool when running on Android. Returns null on platforms
 * without the native module so the caller can fall back to the JS parser.
 */
export async function parseFeedXmlOffThread(
  rawXml: string,
  maxEntries: number,
  signal?: AbortSignal,
): Promise<OffThreadParseResult | null> {
  if (signal?.aborted) throw new Error('Aborted');
  const nativeModule = getAndroidNativeParser();
  if (!nativeModule) return null;

  const json = await nativeModule.parseFeedXml(rawXml, maxEntries);
  if (signal?.aborted) throw new Error('Aborted');
  const parsed: unknown = JSON.parse(json);
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    !('foundRoot' in parsed) ||
    !('entries' in parsed) ||
    !Array.isArray(parsed.entries)
  ) {
    return null;
  }
  return {
    foundRoot: Boolean(parsed.foundRoot),
    entries: parsed.entries as Record<string, unknown>[],
    engine: 'android-native',
  };
}
