import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { extractChannelHandle, extractChannelUsername } from '../lib/scout/channel-analysis';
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
import { parseFeedAsync } from '../lib/scout/feed';
import { analyzeOpportunityVideos } from '../lib/scout/opportunity';
import {
  clearImageFailures,
  isImageRecentlyFailed,
  pruneExpiredImageFailures,
  recordImageFailure,
} from '../lib/scout/photo-quality';
import { getScoutPalette } from '../lib/scout/theme';
import { tokenizeTitle } from '../lib/scout/vendor/openoutlier/ai';
import { titleFormat } from '../lib/scout/vendor/openoutlier/similarity';
import { winningTitleWords } from '../lib/scout/vendor/tubescope/lib/report-insights';
import { uploadsPerMonth } from '../lib/scout/vendor/tubescope/lib/report-metrics';
import type { VideoRow } from '../lib/scout/vendor/tubescope/types';
import type { Video } from '../lib/scout/youtube';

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

function makeChannelVideoRow(overrides: Partial<VideoRow> = {}): VideoRow {
  return {
    videoId: 'vid-1',
    title: 'Sample video',
    description: '',
    publishedAt: '2026-06-01T12:00:00Z',
    viewCount: 1000,
    likeCount: 50,
    commentCount: 5,
    durationSeconds: 320,
    definition: 'hd',
    caption: false,
    tags: [],
    categoryId: '28',
    thumbnail: '',
    ageDays: 10,
    viewsPerDay: 100,
    engagementRate: 0.055,
    likeRatio: 0.05,
    outlierScore: 1,
    ...overrides,
  };
}

void test('final audit — Opportunity Radar Unicode/Persian tokenization, title formats, and future-skew gating', async () => {
  const tokens = tokenizeTitle('آموزش می‌سازم درباره تلسکوپ جیمز وب و Starships!');
  assert.ok(tokens.includes('می\u200cسازم') || tokens.includes('تلسکوپ'));
  assert.equal(tokens.includes('درباره'), false);
  assert.equal(tokens.includes('آموزش'), true);

  assert.equal(titleFormat('  5 راز فضا'), 'number-led');
  assert.equal(titleFormat('چگونه تلسکوپ بسازیم'), 'how-to');
  assert.equal(titleFormat('آیا مریخ قابل سکونت است؟'), 'question');

  const now = Date.parse('2026-12-01T12:00:00Z');
  const futureVideo: Video = {
    id: 'future-1',
    title: 'Premiere stream',
    description: '',
    channel: 'NASA',
    date: '2026-12-02T12:00:00Z',
    duration: '12:00',
    stats: [
      { label: 'views', count: '9000' },
      { label: 'likes', count: '400' },
      { label: 'comments', count: '50' },
    ],
  };
  const nearFutureVideo: Video = {
    id: 'skew-1',
    title: 'Just published within skew tolerance',
    description: '',
    channel: 'NASA',
    date: '2026-12-01T12:00:30Z',
    duration: '08:00',
    stats: [
      { label: 'views', count: '1200' },
      { label: 'likes', count: '60' },
      { label: 'comments', count: '10' },
    ],
  };

  const analysis = analyzeOpportunityVideos([futureVideo, nearFutureVideo], now);
  const futureCand = analysis.candidates.find((c) => c.video.id === 'future-1');
  const skewCand = analysis.candidates.find((c) => c.video.id === 'skew-1');
  assert.equal(futureCand?.views, null);
  assert.equal(futureCand?.band, null);
  assert.equal(skewCand?.views, 1200);
  assert.equal(analysis.bandCounts.unscored, 1);
});

void test('final audit — Channel Analyzer Unicode handles, /user/ resolution, metrics, and UI/storage hardening', async () => {
  assert.equal(
    extractChannelHandle('https://www.youtube.com/@%D8%B3%D8%A7%DB%8C%D9%86%D8%B3/videos'),
    'ساینس',
  );
  assert.equal(
    extractChannelUsername('https://www.youtube.com/user/NASAtelevision/featured'),
    'NASAtelevision',
  );

  // uploadsPerMonth skips invalid timestamps before computing span & count
  const upm = uploadsPerMonth([
    makeChannelVideoRow({ videoId: 'a', publishedAt: '2026-01-01T00:00:00Z' }),
    makeChannelVideoRow({ videoId: 'b', publishedAt: 'not-a-date' }),
    makeChannelVideoRow({ videoId: 'c', publishedAt: 'bad-timestamp' }),
    makeChannelVideoRow({ videoId: 'd', publishedAt: '2026-03-03T00:00:00Z' }),
  ]);
  assert.ok(
    upm !== null && upm > 0.9 && upm < 1.1,
    `Expected ~1.0/mo for 2 valid rows over 61 days, got ${upm}`,
  );

  // winningTitleWords preserves combining marks in Persian/Arabic tokens
  const winning = winningTitleWords(
    [
      makeChannelVideoRow({ videoId: 'w1', title: 'بررسی جیمزوب تلسکوپ', outlierScore: 3 }),
      makeChannelVideoRow({ videoId: 'w2', title: 'آپدیت جیمزوب جدید', outlierScore: 2.5 }),
      makeChannelVideoRow({ videoId: 'l1', title: 'خبر معمولی دیگر', outlierScore: 0.5 }),
    ],
    2,
  );
  assert.ok(winning.some((item) => item.word === 'جیمزوب'));

  // pruneExpiredImageFailures cleans expired entries while retaining active cooldowns
  clearImageFailures();
  const baseNow = 1_700_000_000_000;
  recordImageFailure('https://example.com/expired.jpg', 'tiny_pixel', 5_000, baseNow - 20_000);
  recordImageFailure('https://example.com/fresh.jpg', 'tiny_pixel', 60_000, baseNow);
  assert.equal(pruneExpiredImageFailures(baseNow), 1);
  assert.equal(isImageRecentlyFailed('https://example.com/expired.jpg', baseNow), false);
  assert.equal(isImageRecentlyFailed('https://example.com/fresh.jpg', baseNow + 1000), true);
  clearImageFailures();

  const [collectSrc, channelUiSrc, pythonUiSrc, pythonKotlinSrc, storageSrc, newsDeskSrc] =
    await Promise.all([
      readFile(new URL('../lib/scout/vendor/tubescope/lib/collect.ts', import.meta.url), 'utf8'),
      readFile(new URL('../app/channel-analyzer.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../app/python-scout.tsx', import.meta.url), 'utf8'),
      readFile(
        new URL(
          '../modules/scout-python/android/src/main/java/me/bilt/scout/python/ScoutPythonModule.kt',
          import.meta.url,
        ),
        'utf8',
      ),
      readFile(new URL('../lib/scout/storage-manager.ts', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/NewsDesk.tsx', import.meta.url), 'utf8'),
    ]);

  assert.ok(
    collectSrc.includes("'ids' | 'details'") &&
      collectSrc.includes(", 'ids'") &&
      collectSrc.includes(", 'details'"),
    'collect.ts must distinguish ids and details collection phases',
  );
  assert.ok(
    channelUiSrc.includes("phase === 'details'") && channelUiSrc.includes('upload · low sample'),
    'channel-analyzer.tsx must preserve monotonic two-phase progress and low-sample label',
  );
  assert.ok(
    pythonUiSrc.includes('Views/day') &&
      pythonUiSrc.includes('Engagement %') &&
      pythonUiSrc.includes('[...new Set(result.warnings)]'),
    'python-scout.tsx must surface Python metrics and deduplicate warnings without index keys',
  );
  assert.ok(
    pythonKotlinSrc.includes('pruneOldWorkbooks') &&
      pythonKotlinSrc.includes('file.name.endsWith(".tmp"') &&
      pythonKotlinSrc.includes('AsyncFunction("pruneWorkbooks")'),
    'ScoutPythonModule.kt must prune leftover .tmp and aged .xlsx workbooks automatically',
  );
  assert.ok(
    storageSrc.includes('pruneExpiredImageFailures') &&
      storageSrc.includes('pruneAndroidPythonWorkbooks'),
    'storage-manager.ts must invoke expired image failure pruning and Python workbook cleanup',
  );
  assert.ok(
    newsDeskSrc.includes('hitSlop={15}'),
    'NewsDesk close buttons must meet >=44px tap targets',
  );
});

void test('final audit — Cosmic/Obsidian dual-theme fidelity, background scan continuity, and Excel workbook cleanup', async () => {
  const cosmic = getScoutPalette('cosmic');
  const obsidian = getScoutPalette('obsidian');
  assert.equal(cosmic.isObsidian, false);
  assert.equal(obsidian.isObsidian, true);
  assert.equal(obsidian.bg, '#000000');
  assert.notEqual(obsidian.panel, cosmic.panel);
  assert.notEqual(obsidian.raised, cosmic.raised);
  assert.notEqual(obsidian.line, cosmic.line);

  const [
    tabsLayoutSrc,
    channelSrc,
    pythonSrc,
    radarSrc,
    librarySrc,
    pythonKotlinSrc,
    storageSrc,
    pythonBridgeSrc,
    coordinatorSrc,
  ] = await Promise.all([
    readFile(new URL('../app/(tabs)/_layout.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/channel-analyzer.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/python-scout.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/(tabs)/opportunity-radar.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/(tabs)/library.tsx', import.meta.url), 'utf8'),
    readFile(
      new URL(
        '../modules/scout-python/android/src/main/java/me/bilt/scout/python/ScoutPythonModule.kt',
        import.meta.url,
      ),
      'utf8',
    ),
    readFile(new URL('../lib/scout/storage-manager.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/python-scout.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/scan-coordinator.ts', import.meta.url), 'utf8'),
  ]);

  assert.ok(
    tabsLayoutSrc.includes("backgroundColor: 'transparent'"),
    'Tabs layout must keep transparent sceneStyle so root CosmicBackdrop shows consistently',
  );

  for (const [name, src] of [
    ['channel-analyzer.tsx', channelSrc],
    ['python-scout.tsx', pythonSrc],
  ] as const) {
    const backdropIdx = src.indexOf('<CosmicBackdrop />');
    const safeAreaIdx = src.indexOf('<SafeAreaView');
    assert.ok(
      backdropIdx > 0 && safeAreaIdx > backdropIdx,
      `${name} must render CosmicBackdrop outside SafeAreaView inside a transparent-safe root container`,
    );
    assert.ok(
      src.includes('useScanCoordinator'),
      `${name} must use useScanCoordinator for background scan continuity`,
    );
  }

  assert.ok(
    coordinatorSrc.includes('startChannelScan') &&
      coordinatorSrc.includes('startPythonScan') &&
      coordinatorSrc.includes('runAndroidPythonScout'),
    'scan-coordinator.ts must coordinate Channel Analyzer and Python Scout background scans',
  );
  assert.ok(
    radarSrc.includes('useScanCoordinator') && radarSrc.includes('Scanning…'),
    'Opportunity Radar must reflect active background companion engine scans',
  );
  assert.ok(
    pythonKotlinSrc.includes('AsyncFunction("getWorkbookStats")') &&
      pythonKotlinSrc.includes('AsyncFunction("clearWorkbooks")'),
    'ScoutPythonModule.kt must expose getWorkbookStats and clearWorkbooks',
  );
  assert.ok(
    pythonBridgeSrc.includes('getAndroidPythonWorkbookStats') &&
      pythonBridgeSrc.includes('clearAndroidPythonWorkbooks'),
    'python-scout.ts must expose getAndroidPythonWorkbookStats and clearAndroidPythonWorkbooks',
  );
  assert.ok(
    storageSrc.includes('workbookCount: number') &&
      storageSrc.includes('workbookBytes: number') &&
      storageSrc.includes('getAndroidPythonWorkbookStats'),
    'storage-manager.ts must include Excel workbook counts and bytes in StorageReport',
  );
  assert.ok(
    librarySrc.includes('Excel Reports (') && librarySrc.includes('Clear Excel reports'),
    'Library storage panel must display Excel workbook metrics and cleanup control',
  );
});

void test('final tenth-pass regressions: 2000-char summary cap, reader refresh stability, shared resolved photos, serialized meta writes, per-row list memoization, and CI lockfile', async () => {
  const longBody = 'Spaceflight telemetry '.repeat(140); // > 2800 chars
  const fakeSource = {
    name: 'Test Space Desk',
    desk: 'space' as const,
    official: true,
    site: 'https://example.org',
    feed: 'https://example.org/feed.json',
    fallbackFeeds: [],
    note: '',
  };

  const jsonFeed = JSON.stringify({
    version: 'https://jsonfeed.org/version/1.1',
    title: 'Test Space',
    items: [
      {
        id: '1',
        url: 'https://example.org/story-json',
        title: 'Mars Rover Deep Core Sample',
        content_text: longBody,
        date_published: '2026-12-10T10:00:00Z',
      },
    ],
  });
  const jsonStories = await parseFeedAsync(jsonFeed, fakeSource);
  assert.equal(jsonStories.length, 1);
  assert.equal(jsonStories[0]?.summary.length, 2000);

  // Malformed XML (<unclosed> inside title/tag forcing loose XML fallback)
  const looseXml = `<?xml version="1.0"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
<channel>
<item>
<title>Rocket Launch <broken</title>
<link>https://example.org/story-loose</link>
<content:encoded>${longBody}</content:encoded>
</item>
</channel>
</rss>`;
  const looseStories = await parseFeedAsync(looseXml, fakeSource);
  assert.equal(looseStories.length, 1);
  assert.equal(looseStories[0]?.summary.length, 2000);

  const [
    feedWorkerSrc,
    readerSrc,
    newsImgSrc,
    videoCardSrc,
    playerSrc,
    pickerSrc,
    dbSrc,
    newsStoreSrc,
    radarSrc,
    searchSrc,
    pythonSrc,
    librarySrc,
    notesHubSrc,
    tabsLayoutSrc,
    cosmicSrc,
  ] = await Promise.all([
    readFile(new URL('../lib/scout/feed-worker.ts', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/ArticleReaderModal.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/NewsStoryImage.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/VideoCard.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/VideoPlayerModal.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/ProjectPickerModal.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/db.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/news-store.ts', import.meta.url), 'utf8'),
    readFile(new URL('../app/(tabs)/opportunity-radar.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/(tabs)/youtube-search.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/python-scout.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/(tabs)/library.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/library/NotesHub.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/(tabs)/_layout.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/CosmicBackdrop.tsx', import.meta.url), 'utf8'),
  ]);

  assert.equal(
    (feedWorkerSrc.match(/\.slice\(0, 2000\)/g) ?? []).length >= 2,
    true,
    'feed-worker.ts must clamp JSON and XML summary fallbacks to 2000 chars',
  );
  assert.ok(
    readerSrc.includes('storyRef.current') &&
      readerSrc.includes('[visible, story.id, story.url, scrollProgress]'),
    'ArticleReaderModal must key loading on story.id/url so background refreshes do not wipe active reading state',
  );
  assert.ok(
    newsImgSrc.includes('@/lib/scout/resolved-photos') &&
      videoCardSrc.includes('@/lib/scout/resolved-photos') &&
      videoCardSrc.includes('schedulePersistResolvedPhotos()') &&
      videoCardSrc.includes('nativeImageHeadersFor') &&
      playerSrc.includes('nativeImageHeadersFor'),
    'NewsStoryImage, VideoCard, and VideoPlayerModal must share resolved-photos persistence and native headers',
  );
  assert.ok(
    pickerSrc.includes('onShow={() => {'),
    'ProjectPickerModal must reset stale draft/error state via Modal onShow',
  );
  assert.ok(
    dbSrc.includes('enqueueWrite(`meta:${key}`, () => AsyncStorage.setItem(META_KEY(key), value))'),
    'setMetaValueStrict must serialize through enqueueWrite',
  );
  assert.ok(
    newsStoreSrc.includes('fetchAndParseFeed(src, src.feed!, ctrl.signal, prev?.resolvedUrl'),
    'refreshSource must pass prev?.resolvedUrl as preferredUrl',
  );
  assert.ok(
    radarSrc.includes('const RadarCandidateRow = memo') &&
      searchSrc.includes('const SearchVideoRow = memo') &&
      searchSrc.includes('const YouTubeApiKeyPanel = memo') &&
      pythonSrc.includes('const PythonVideoRow = memo') &&
      librarySrc.includes('const SavedLibraryVideoCard = memo') &&
      notesHubSrc.includes('const NoteCardRow = memo'),
    'List screens and panels must isolate per-row state and text inputs with React.memo',
  );
  assert.ok(
    radarSrc.indexOf('const [playing, setPlaying]') >= 0 &&
      radarSrc.indexOf('const [playing, setPlaying]') < radarSrc.indexOf('const playingSaved ='),
    'OpportunityRadar playing state must be initialized before playingSaved selector reads it',
  );
  assert.ok(
    tabsLayoutSrc.includes('route.name !== tabSegment') &&
      tabsLayoutSrc.includes("display: 'none'"),
    'Tabs layout must hide inactive scenes on Web so tabs never bleed through each other',
  );
  assert.ok(
    cosmicSrc.includes('height: 410') && cosmicSrc.includes('height: 202'),
    'CosmicBackdrop must constrain skyImage above the AMOLED dissolve cutoff so no horizon seam appears',
  );
});

void test('Full-project audit fixes: scan start locks, pure Web embed, safe save-photo, negative recovery cache, Kotlin title cap, reader separator, and poster fallback', async () => {
  const [
    coordinatorSrc,
    webEmbedSrc,
    savePhotoSrc,
    imageRecoverySrc,
    kotlinParserSrc,
    readerSrc,
    playerSrc,
    channelAnalysisSrc,
  ] = await Promise.all([
    readFile(new URL('../lib/scout/scan-coordinator.ts', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/YouTubeEmbed.web.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/save-photo.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/image-recovery.ts', import.meta.url), 'utf8'),
    readFile(
      new URL(
        '../modules/scout-translation/android/src/main/java/me/bilt/scout/translation/ScoutFeedParserCore.kt',
        import.meta.url,
      ),
      'utf8',
    ),
    readFile(new URL('../components/scout/ArticleReaderModal.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/VideoPlayerModal.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/channel-analysis.ts', import.meta.url), 'utf8'),
  ]);

  assert.ok(
    coordinatorSrc.includes('channelStartingSeq') && coordinatorSrc.includes('pythonStartingSeq'),
    'scan-coordinator must fence async start locks with per-attempt sequence tokens',
  );
  assert.ok(
    !webEmbedSrc.includes('setFitState') && webEmbedSrc.includes('fitMode: propFitMode'),
    'YouTubeEmbed.web.tsx must derive fitMode purely without calling setState during render',
  );
  assert.ok(
    savePhotoSrc.includes("import { URL } from './urls';") &&
      savePhotoSrc.includes('?.[1]?.toLowerCase()'),
    'save-photo.ts must use URL polyfill and safe optional chaining on extension lookup',
  );
  assert.ok(
    imageRecoverySrc.includes("bounded.reason !== 'aborted'") &&
      imageRecoverySrc.includes('remember(normalized, [])'),
    'image-recovery.ts must negative-cache non-aborted bounded HTML rejections',
  );
  assert.ok(
    kotlinParserSrc.includes('MAX_STORY_TITLE_CHARS = 500') &&
      kotlinParserSrc.includes('capTitle(title, MAX_STORY_TITLE_CHARS)'),
    'ScoutFeedParserCore.kt must match JS 500-char title truncation parity',
  );
  assert.ok(
    readerSrc.includes('ItemSeparatorComponent={ParagraphGap}'),
    'ArticleReaderModal must use a module-level ItemSeparatorComponent',
  );
  assert.ok(
    playerSrc.includes('posterThumbIdx') &&
      playerSrc.includes('pendingRestorePrefsRef.current = true'),
    'VideoPlayerModal must fall back across poster thumbnails and preserve playback preferences across reloads',
  );
  assert.ok(
    channelAnalysisSrc.includes("abortErr.name = 'AbortError'") &&
      channelAnalysisSrc.includes('seenPairKeys'),
    'channel-analysis.ts must throw an AbortError-named error when cancelled and deduplicate relatedTitlePairs',
  );
  const videoCardSrc = await readFile(
    new URL('../components/scout/VideoCard.tsx', import.meta.url),
    'utf8',
  );
  assert.ok(
    videoCardSrc.includes('formatVideoDateLabel') && playerSrc.includes('formatVideoDateLabel'),
    'VideoCard and VideoPlayerModal must format ISO publication dates into human-readable dates',
  );
});
