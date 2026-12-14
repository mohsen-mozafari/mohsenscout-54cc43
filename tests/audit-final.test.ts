import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  optimizeDatabase,
  pruneCachedTranslations,
  pruneDeskSourcesNotIn,
  pruneMigrationQuarantine,
  quarantineLegacyPayload,
  readCachedTranslation,
  readDeskSnapshots,
  writeCachedArticle,
  writeCachedTranslation,
  writeDeskSnapshots,
} from '../lib/scout/db';

function withInMemoryAsyncStorage() {
  const store = new Map<string, string>();
  const orig = {
    getItem: AsyncStorage.getItem,
    setItem: AsyncStorage.setItem,
    removeItem: AsyncStorage.removeItem,
    getAllKeys: AsyncStorage.getAllKeys,
    multiGet: AsyncStorage.multiGet,
    multiSet: AsyncStorage.multiSet,
    multiRemove: AsyncStorage.multiRemove,
  };

  AsyncStorage.getItem = async (key: string) => store.get(key) ?? null;
  AsyncStorage.setItem = async (key: string, val: string) => {
    store.set(key, val);
  };
  AsyncStorage.removeItem = async (key: string) => {
    store.delete(key);
  };
  AsyncStorage.getAllKeys = async () => Array.from(store.keys());
  AsyncStorage.multiGet = async (keys: readonly string[]) =>
    keys.map((k) => [k, store.get(k) ?? null] as [string, string | null]);
  AsyncStorage.multiSet = async (pairs: readonly (readonly [string, string])[]) => {
    for (const [k, v] of pairs) store.set(k, v);
  };
  AsyncStorage.multiRemove = async (keys: readonly string[]) => {
    for (const k of keys) store.delete(k);
  };

  return {
    store,
    restore() {
      AsyncStorage.getItem = orig.getItem;
      AsyncStorage.setItem = orig.setItem;
      AsyncStorage.removeItem = orig.removeItem;
      AsyncStorage.getAllKeys = orig.getAllKeys;
      AsyncStorage.multiGet = orig.multiGet;
      AsyncStorage.multiSet = orig.multiSet;
      AsyncStorage.multiRemove = orig.multiRemove;
    },
  };
}

void test('final audit — balanced retention prunes aged caches while protecting saved items and pruning orphaned snapshots', async () => {
  const mem = withInMemoryAsyncStorage();
  try {
    const now = Date.now();
    const fortyDaysAgo = now - 40 * 24 * 60 * 60 * 1000;
    const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;

    // 1. Expired unprotected translation vs expired protected translation vs fresh translation
    await writeCachedTranslation({
      kind: 'story',
      itemId: 'old-unprotected',
      fingerprint: 'fp1',
      payloadJson: '{"title":"old"}',
      updatedAt: fortyDaysAgo,
    });
    await writeCachedTranslation({
      kind: 'story',
      itemId: 'old-saved',
      fingerprint: 'fp2',
      payloadJson: '{"title":"saved"}',
      updatedAt: fortyDaysAgo,
    });
    await writeCachedTranslation({
      kind: 'story',
      itemId: 'fresh-unprotected',
      fingerprint: 'fp3',
      payloadJson: '{"title":"fresh"}',
      updatedAt: now - 1000,
    });

    const trRes = await pruneCachedTranslations('story', new Set(['old-saved']), {
      maxUnprotected: 250,
      maxAgeMs: thirtyDaysMs,
      aggressive: false,
    });
    assert.equal(trRes.removedCount, 1);
    assert.equal(await readCachedTranslation('story', 'old-unprotected'), null);
    assert.notEqual(await readCachedTranslation('story', 'old-saved'), null);
    assert.notEqual(await readCachedTranslation('story', 'fresh-unprotected'), null);

    // 2. Bounded quarantine payload + pruning cap
    const oversized = 'X'.repeat(80_000);
    await quarantineLegacyPayload('articles', 'row-1', 'bad json', oversized);
    await quarantineLegacyPayload('articles', 'row-2', 'bad json', 'two');
    await quarantineLegacyPayload('articles', 'row-3', 'bad json', 'three');

    const qKeysBefore = Array.from(mem.store.keys()).filter((k) =>
      k.startsWith('scout:db:quarantine:legacy:'),
    );
    assert.equal(qKeysBefore.length, 3);
    const oversizedStored = qKeysBefore
      .map((k) => mem.store.get(k) ?? '')
      .find((raw) => raw.includes('row-1'));
    assert.ok(oversizedStored && oversizedStored.length < 70_000);

    await pruneMigrationQuarantine(2, thirtyDaysMs);
    const qKeysAfter = Array.from(mem.store.keys()).filter((k) =>
      k.startsWith('scout:db:quarantine:legacy:'),
    );
    assert.equal(qKeysAfter.length, 2);

    // 3. Orphaned custom source snapshot pruning
    await writeDeskSnapshots('space', [
      {
        desk: 'space',
        source: 'NASA',
        payload: '[]',
        updated: now,
        latencyMs: 120,
        problem: '',
        resolvedUrl: 'https://www.nasa.gov/rss/dyn/breaking_news.rss',
      },
      {
        desk: 'space',
        source: 'Deleted Custom Source',
        payload: '[]',
        updated: now,
        latencyMs: 150,
        problem: '',
        resolvedUrl: 'https://example.test/feed.xml',
      },
    ]);
    await pruneDeskSourcesNotIn('space', ['NASA']);
    const remainingSnaps = await readDeskSnapshots('space');
    assert.deepEqual(
      remainingSnaps.map((s) => s.source),
      ['NASA'],
    );

    // 4. Aggressive database optimization removes corrupt cache entries without touching valid ones
    await writeCachedArticle({
      storyId: 'valid-art',
      title: 'Valid',
      paragraphsJson: '["ok"]',
      url: 'https://example.test/valid',
      fetchedAt: now,
    });
    mem.store.set('scout:db:article:corrupt-art', '{broken-json');
    await optimizeDatabase(true);
    assert.equal(mem.store.has('scout:db:article:corrupt-art'), false);
    assert.equal(mem.store.has('scout:db:article:valid-art'), true);
  } finally {
    mem.restore();
  }
});

void test('final audit — Kotlin native translation cancellation & XML entity/guid hardening, Radar-only tools, and UI unification', async () => {
  const [
    kotlinModule,
    kotlinParser,
    dbNative,
    deskUi,
    newsDesk,
    libraryScreen,
    ytSearch,
    radarScreen,
    channelScreen,
    pythonScreen,
    newsCard,
    videoCard,
    articleReader,
    videoPlayer,
    notesHub,
    radarInsights,
  ] = await Promise.all([
    readFile(
      new URL(
        '../modules/scout-translation/android/src/main/java/me/bilt/scout/translation/ScoutTranslationModule.kt',
        import.meta.url,
      ),
      'utf8',
    ),
    readFile(
      new URL(
        '../modules/scout-translation/android/src/main/java/me/bilt/scout/translation/ScoutFeedParserCore.kt',
        import.meta.url,
      ),
      'utf8',
    ),
    readFile(new URL('../lib/scout/db.native.ts', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/DeskUI.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/NewsDesk.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/(tabs)/library.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/(tabs)/youtube-search.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/(tabs)/opportunity-radar.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/channel-analyzer.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/python-scout.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/NewsCard.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/VideoCard.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/ArticleReaderModal.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/VideoPlayerModal.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/library/NotesHub.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/radar/RadarInsightsPanel.tsx', import.meta.url), 'utf8'),
  ]);

  // Kotlin translation race & empty-parts safety
  assert.ok(
    kotlinModule.includes('job = null') &&
      kotlinModule.includes(
        'if (job !== current || current.cancelled) return@addOnCompleteListener',
      ) &&
      kotlinModule.includes('if (parts.isEmpty())'),
    'ScoutTranslationModule.kt must clear job on cancel, guard Play Services callbacks, and handle empty parts',
  );

  // Kotlin parser HTML named entity -> numeric entity & guid isPermaLink="false"
  assert.ok(
    kotlinParser.includes('NON_XML_NAMED_ENTITY_RE') &&
      kotlinParser.includes('GUID_PERMALINK_FALSE_RE') &&
      kotlinParser.includes('codePointAt(0)'),
    'ScoutFeedParserCore.kt must convert non-XML named entities to numeric references and respect isPermaLink="false"',
  );

  // Native SQLite maxAgeMs translation pruning
  assert.ok(
    dbNative.includes('maxAgeMs?: number') &&
      dbNative.includes('now - row.updated_at > options.maxAgeMs'),
    'db.native.ts pruneCachedTranslations must support maxAgeMs age expiration',
  );

  // Shared UI primitives & responsive 740px framing & unified ErrorBanner / ApiKeyStatusPill
  assert.ok(
    deskUi.includes('export function ErrorBanner') &&
      deskUi.includes('export function ApiKeyStatusPill') &&
      deskUi.includes('screenFrame:') &&
      deskUi.includes('pageTitle:'),
    'DeskUI.tsx must export ErrorBanner, ApiKeyStatusPill, screenFrame, and pageTitle',
  );

  for (const [name, src] of [
    ['NewsDesk.tsx', newsDesk],
    ['library.tsx', libraryScreen],
    ['youtube-search.tsx', ytSearch],
    ['opportunity-radar.tsx', radarScreen],
    ['channel-analyzer.tsx', channelScreen],
    ['python-scout.tsx', pythonScreen],
  ] as const) {
    assert.ok(src.includes('ui.screenFrame'), `${name} must use ui.screenFrame responsive framing`);
    assert.ok(src.includes('ErrorBanner'), `${name} must use shared ErrorBanner`);
  }

  for (const [name, src] of [
    ['youtube-search.tsx', ytSearch],
    ['opportunity-radar.tsx', radarScreen],
    ['channel-analyzer.tsx', channelScreen],
    ['python-scout.tsx', pythonScreen],
  ] as const) {
    assert.ok(src.includes('<ApiKeyStatusPill'), `${name} must use shared ApiKeyStatusPill`);
  }

  for (const [name, src] of [
    ['NewsCard.tsx', newsCard],
    ['VideoCard.tsx', videoCard],
    ['ArticleReaderModal.tsx', articleReader],
    ['VideoPlayerModal.tsx', videoPlayer],
  ] as const) {
    assert.ok(
      src.includes('ErrorBanner'),
      `${name} must use ErrorBanner for inline error feedback`,
    );
  }

  assert.ok(
    notesHub.includes('hasPersianScript(') &&
      notesHub.includes('displayFaText(') &&
      libraryScreen.includes('glossaryTargetFa'),
    'NotesHub and Library glossary must render Persian scripts with Vazirmatn RTL typography',
  );

  assert.ok(
    radarInsights.includes("I18nManager.isRTL ? '← Channel Analyzer' : 'Channel Analyzer →'"),
    'RadarInsightsPanel must flip directional arrows for RTL layouts',
  );

  // Strict user preference: keep Channel Analyzer & Python Scout shortcuts strictly inside Opportunity Radar
  assert.ok(
    !ytSearch.includes('/channel-analyzer') &&
      !ytSearch.includes('/python-scout') &&
      !libraryScreen.includes('/channel-analyzer') &&
      !libraryScreen.includes('/python-scout'),
    'Channel Analyzer and Python Scout shortcuts must stay strictly inside Opportunity Radar',
  );
});
