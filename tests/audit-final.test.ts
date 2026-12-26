import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { extractChannelHandle, extractChannelUsername } from '../lib/scout/channel-analysis';
import {
  clearCachedTranslations,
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
import { isPublicHttpUrl, parseFeedAsync } from '../lib/scout/feed';
import { feedText } from '../lib/scout/network';
import { withHostThrottle } from '../lib/scout/news-store';
import { translateSingleOnline } from '../lib/scout/online-translate';
import { analyzeOpportunityVideos } from '../lib/scout/opportunity';
import {
  clearImageFailures,
  clearResolvedPhotos,
  evictResolvedPhoto,
  imageProxyFallback,
  isImageRecentlyFailed,
  pruneExpiredImageFailures,
  recordImageFailure,
  rememberResolvedPhoto,
} from '../lib/scout/photo-quality';
import {
  areResolvedPhotosReady,
  ensureResolvedPhotosHydrated,
  flushResolvedPhotosNow,
  schedulePersistResolvedPhotos,
  subscribeResolvedPhotos,
} from '../lib/scout/resolved-photos';
import { getScoutPalette } from '../lib/scout/theme';
import { tokenizeTitle } from '../lib/scout/vendor/openoutlier/ai';
import { parseDurationToSeconds } from '../lib/scout/vendor/openoutlier/scoring';
import { titleFormat } from '../lib/scout/vendor/openoutlier/similarity';
import { computeChannelSummary } from '../lib/scout/vendor/tubescope/lib/metrics';
import { winningTitleWords } from '../lib/scout/vendor/tubescope/lib/report-insights';
import {
  distributionBuckets,
  uploadsPerMonth,
} from '../lib/scout/vendor/tubescope/lib/report-metrics';
import { fetchAllVideoIds, fetchVideosByIds } from '../lib/scout/vendor/tubescope/lib/youtube-api';
import type { VideoRow } from '../lib/scout/vendor/tubescope/types';
import { formatDuration, mapVideos, testKey, type Video } from '../lib/scout/youtube';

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

function createDeferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

void test('concurrency audit — withHostThrottle preserves lane limit when a queued waiter aborts', async () => {
  const hostUrl = 'https://lane-cap.example.test/feed.xml';
  const gate1 = createDeferred();
  const gate2 = createDeferred();
  let active = 0;
  let maxActive = 0;

  const task1 = withHostThrottle(hostUrl, async () => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    await gate1.promise;
    active -= 1;
    return 't1';
  });
  const task2 = withHostThrottle(hostUrl, async () => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    await gate2.promise;
    active -= 1;
    return 't2';
  });

  await new Promise((r) => setTimeout(r, 10));
  assert.equal(active, 2);

  const ctrl3 = new AbortController();
  const task3 = withHostThrottle(
    hostUrl,
    async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      active -= 1;
      return 't3';
    },
    ctrl3.signal,
  );

  // Queue waiter 4 behind waiter 3, then abort waiter 3 while tasks 1 & 2 are still busy.
  const task4 = withHostThrottle(hostUrl, async () => {
    active += 1;
    maxActive = Math.max(maxActive, active);
    active -= 1;
    return 't4';
  });

  await new Promise((r) => setTimeout(r, 10));
  ctrl3.abort();
  await assert.rejects(task3, { name: 'AbortError' });

  await new Promise((r) => setTimeout(r, 15));
  assert.equal(active, 2);
  assert.equal(maxActive, 2);

  gate1.resolve();
  gate2.resolve();
  const [r1, r2, r4] = await Promise.all([task1, task2, task4]);
  assert.deepEqual([r1, r2, r4], ['t1', 't2', 't4']);
  assert.equal(maxActive, 2);
  assert.equal(active, 0);
});

void test('persistence audit — resolved-photos dirty-tracked flush persists additions and evictions and skips clean flushes', async () => {
  const mem = withInMemoryAsyncStorage();
  clearResolvedPhotos();
  try {
    await new Promise<void>((resolve) => {
      if (areResolvedPhotosReady()) {
        resolve();
        return;
      }
      const unsub = subscribeResolvedPhotos(() => {
        unsub();
        resolve();
      });
      ensureResolvedPhotosHydrated();
    });

    await flushResolvedPhotosNow();
    assert.equal(mem.store.has('scout:db:meta:resolved_photos_v1'), false);

    rememberResolvedPhoto('story:persist-1', {
      uri: 'https://cdn.example.test/cover.jpg',
      width: 1200,
      height: 675,
    });
    schedulePersistResolvedPhotos();
    await flushResolvedPhotosNow();

    const storedAfterSave = mem.store.get('scout:db:meta:resolved_photos_v1');
    assert.ok(storedAfterSave && storedAfterSave.includes('story:persist-1'));

    evictResolvedPhoto('story:persist-1');
    schedulePersistResolvedPhotos();
    await flushResolvedPhotosNow();

    const storedAfterEvict = mem.store.get('scout:db:meta:resolved_photos_v1');
    assert.ok(storedAfterEvict !== undefined && !storedAfterEvict.includes('story:persist-1'));
  } finally {
    clearResolvedPhotos();
    mem.restore();
  }
});

void test('final hardening — refresh buffer cleanup, cold-start quota hydration, draft note flushes, and lifecycle persistence hooks', async () => {
  const [
    newsStoreSrc,
    coordinatorSrc,
    ytSearchSrc,
    radarSrc,
    layoutSrc,
    newsImgSrc,
    readerSrc,
    annEditorSrc,
    playerSrc,
    channelSrc,
  ] = await Promise.all([
    readFile(new URL('../lib/scout/news-store.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/scan-coordinator.ts', import.meta.url), 'utf8'),
    readFile(new URL('../app/(tabs)/youtube-search.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/(tabs)/opportunity-radar.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/_layout.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/NewsStoryImage.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/ArticleReaderModal.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/AnnotationEditor.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/VideoPlayerModal.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/channel-analyzer.tsx', import.meta.url), 'utf8'),
  ]);

  assert.ok(
    newsStoreSrc.includes('if (working[desk] === snapshots) delete working[desk];') &&
      newsStoreSrc.includes(
        'if (workingChanged[desk] === changedSources) delete workingChanged[desk];',
      ),
    'news-store refresh must clean up working[desk] and workingChanged[desk] in finally on cancel/abort',
  );
  assert.ok(
    coordinatorSrc.includes('!useResearch.getState().ready') &&
      ytSearchSrc.includes('!useResearch.getState().ready') &&
      radarSrc.includes('!useResearch.getState().ready'),
    'All YouTube scan/search entry points must hydrate persisted Research quota before dispatching requests',
  );
  assert.ok(
    layoutSrc.includes('flushResolvedPhotosNow') &&
      layoutSrc.includes("window.addEventListener('pagehide'") &&
      layoutSrc.includes("document.addEventListener('visibilitychange'"),
    'RootLayout must flush Research and Resolved Photos on both native background and Web pagehide/visibilitychange',
  );
  assert.equal(
    newsImgSrc.match(/evictResolvedPhoto\(key\);\s*\n\s*schedulePersistResolvedPhotos\(\);/g)
      ?.length ?? 0,
    3,
    'NewsStoryImage must schedule persistence whenever evicting a failed or invalid pinned photo',
  );
  assert.ok(
    readerSrc.includes('commitNoteDraftIfChanged') &&
      readerSrc.includes('handleCloseModal') &&
      annEditorSrc.includes('editingNoteRef.current && !committingRef.current'),
    'ArticleReaderModal and AnnotationEditor must flush dirty note drafts on close or unmount',
  );
  assert.ok(
    playerSrc.includes('if (exitFullscreenRef.current === exitFullscreen)') &&
      playerSrc.includes('fullscreenRef.current = false;'),
    'VideoPlayerModal must reset fullscreenRef on unmount and guard exitFullscreenRef cleanup',
  );
  assert.ok(
    !channelSrc.includes('idx}-${pair.firstTitle}') &&
      channelSrc.includes('seenPairKeys.get(baseKey)'),
    'channel-analyzer.tsx RelatedTitlePairsPanel must use duplicate-safe keys without array index',
  );
});

function requestInputToUrl(input: RequestInfo | URL): string {
  return typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
}

void test('online-translate audit — POST for long Google GTX text and reject MyMemory HTTP-200 warning/error/quota payloads', async () => {
  const originalFetch = globalThis.fetch;
  try {
    // 1. Short text uses GET; long text uses POST with form-urlencoded body.
    const seenRequests: { url: string; method: string; body?: string; contentType?: string }[] = [];
    globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      seenRequests.push({
        url: requestInputToUrl(input),
        method: init?.method ?? 'GET',
        body: typeof init?.body === 'string' ? init.body : undefined,
        contentType: headers.get('content-type') ?? undefined,
      });
      return new Response(JSON.stringify([[['سلام فضا']]]), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    const shortOut = await translateSingleOnline('Hello space');
    assert.equal(shortOut, 'سلام فضا');
    assert.equal(seenRequests[0]?.method, 'GET');
    assert.ok(seenRequests[0]?.url.includes('q=Hello%20space'));

    const longText = 'Spaceflight telemetry report '.repeat(85);
    const longOut = await translateSingleOnline(longText);
    assert.equal(longOut, 'سلام فضا');
    assert.equal(seenRequests[1]?.method, 'POST');
    assert.equal(seenRequests[1]?.contentType, 'application/x-www-form-urlencoded;charset=UTF-8');
    assert.ok(seenRequests[1]?.body?.startsWith('q='));
    assert.ok(!seenRequests[1]?.url.includes('q='));

    // 2. When Google GTX fails, HTTP-200 MyMemory warning/error/quota payloads must throw (never cached as translation).
    const badPayloads = [
      {
        responseStatus: 200,
        responseData: {
          translatedText: 'MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS FOR TODAY.',
        },
      },
      {
        responseStatus: 200,
        quotaFinished: true,
        responseData: { translatedText: 'سلام' },
      },
      {
        responseStatus: '429',
        responseData: { translatedText: 'سلام' },
      },
      {
        responseStatus: 200,
        responseData: { translatedText: 'QUERY LENGTH LIMIT EXCEEDED. MAX ALLOWED QUERY : 500' },
      },
      {
        responseStatus: 200,
        responseData: { translatedText: 'INVALID TARGET LANGUAGE' },
      },
    ];

    for (const payload of badPayloads) {
      globalThis.fetch = async (input: RequestInfo | URL) => {
        const url = requestInputToUrl(input);
        if (url.includes('translate.googleapis.com')) {
          return new Response('bad gateway', { status: 400 });
        }
        return new Response(JSON.stringify(payload), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      };

      await assert.rejects(() => translateSingleOnline('NASA launches new rover'));
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

void test('network audit — feedText retry-delay abort rejects with AbortError name', async () => {
  const originalFetch = globalThis.fetch;
  const ctrl = new AbortController();
  let calls = 0;
  try {
    globalThis.fetch = async () => {
      calls += 1;
      setTimeout(() => ctrl.abort(), 15);
      return new Response('temporarily unavailable', { status: 503 });
    };

    await assert.rejects(
      () =>
        feedText('https://retry-abort.example.test/rss.xml', ctrl.signal, {
          retries: 1,
          timeout: 2000,
        }),
      (err: unknown) =>
        err instanceof Error && err.name === 'AbortError' && err.message === 'Aborted',
    );
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

const dummyFetch = async () => ({ items: [] });

void test('final audit pass — zero-view summary, multi-day ISO durations, AbortError naming, and maintenance escalation reset', async () => {
  // 1. Zero-view / invalid-date channels must report null bestDayOfWeek / bestHourUTC (never Sunday / 0).
  const zeroSummary = computeChannelSummary([
    makeChannelVideoRow({ videoId: 'z1', viewCount: 0, publishedAt: '2026-06-01T12:00:00Z' }),
    makeChannelVideoRow({ videoId: 'z2', viewCount: 0, publishedAt: 'invalid-date' }),
  ]);
  assert.equal(zeroSummary.bestDayOfWeek, null);
  assert.equal(zeroSummary.bestHourUTC, null);

  const invalidDateSummary = computeChannelSummary([
    makeChannelVideoRow({ videoId: 'd1', viewCount: 5000, publishedAt: 'not-a-date' }),
  ]);
  assert.equal(invalidDateSummary.bestDayOfWeek, null);
  assert.equal(invalidDateSummary.bestHourUTC, null);

  // 2. parseDurationToSeconds supports multi-day ISO durations like P1DT2H3M4S.
  assert.equal(parseDurationToSeconds('P1DT2H3M4S'), 93784);
  assert.equal(parseDurationToSeconds('P2D'), 172800);
  assert.equal(parseDurationToSeconds('P0D'), 0);
  assert.equal(parseDurationToSeconds('PT15M30S'), 930);

  // 3. Pre-aborted cancellation paths consistently reject with AbortError name.
  const aborted = new AbortController();
  aborted.abort();

  await assert.rejects(() => testKey('AIzaSyFakeKeyForAbortTest', aborted.signal), {
    name: 'AbortError',
  });
  await assert.rejects(
    () => fetchAllVideoIds(dummyFetch, 'k', 'UU1', undefined, 50, aborted.signal),
    {
      name: 'AbortError',
    },
  );
  await assert.rejects(
    () => fetchVideosByIds(dummyFetch, 'k', ['abc'], undefined, aborted.signal),
    {
      name: 'AbortError',
    },
  );
  await assert.rejects(
    () =>
      parseFeedAsync(
        '<rss version="2.0"><channel></channel></rss>',
        {
          name: 'Abort Test',
          official: true,
          site: 'https://example.org',
          feed: 'https://example.org/rss.xml',
          fallbackFeeds: [],
        },
        { signal: aborted.signal },
      ),
    { name: 'AbortError' },
  );

  // 4. storage-manager clears pendingEscalatedOptions if activeMaintenanceJob rejects.
  const [storageSrc, nativeFeedWorkerSrc, webFeedWorkerSrc] = await Promise.all([
    readFile(new URL('../lib/scout/storage-manager.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/feed-worker.native.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/feed-worker.ts', import.meta.url), 'utf8'),
  ]);
  assert.ok(
    storageSrc.includes(
      '} catch (err) {\n      pendingEscalatedOptions = null;\n      throw err;\n    }',
    ),
    'storage-manager.ts must clear pendingEscalatedOptions when activeMaintenanceJob fails',
  );
  assert.ok(
    !nativeFeedWorkerSrc.includes("new Error('Aborted'") ||
      nativeFeedWorkerSrc.includes('function makeAbortError('),
    'feed-worker.native.ts must use makeAbortError with AbortError name',
  );
  assert.ok(
    webFeedWorkerSrc.includes('function makeAbortError(') &&
      webFeedWorkerSrc.includes('req.reject(makeAbortError())'),
    'feed-worker.ts must use makeAbortError with AbortError name',
  );

  // 5. Final deep-dive fixes: SQLite single-quoted literal, Kotlin XML attr escaping, and Python upcoming format.
  const [dbNativeSrc, kotlinParserSrc, pythonScoutSrc] = await Promise.all([
    readFile(new URL('../lib/scout/db.native.ts', import.meta.url), 'utf8'),
    readFile(
      new URL(
        '../modules/scout-translation/android/src/main/java/me/bilt/scout/translation/ScoutFeedParserCore.kt',
        import.meta.url,
      ),
      'utf8',
    ),
    readFile(new URL('../tools/youtube-scout/scripts/scout.py', import.meta.url), 'utf8'),
  ]);
  assert.ok(
    dbNativeSrc.includes("COALESCE(detail, '')") && !dbNativeSrc.includes('COALESCE(detail, "")'),
    "db.native.ts must use single-quoted empty string literal in COALESCE(detail, '')",
  );
  assert.ok(
    kotlinParserSrc.includes('escapeAttr(attrVal)') &&
      kotlinParserSrc.includes('private fun escapeAttr(value: String): String'),
    'ScoutFeedParserCore.kt must escape reconstructed element attribute values',
  );
  assert.ok(
    pythonScoutSrc.includes('was_live or live_flag in ("live", "upcoming")'),
    'scout.py must classify upcoming livestreams as Live instead of Short',
  );
});

const durationFetch = async () => ({
  items: [
    {
      id: 'd-day',
      snippet: { title: '24h Space Stream', publishedAt: '2026-12-01T00:00:00Z' },
      statistics: { viewCount: '100', likeCount: '10', commentCount: '1' },
      contentDetails: { duration: 'P1D' },
    },
    {
      id: 'd-two-days',
      snippet: { title: '48h Orbit Replay', publishedAt: '2026-12-02T00:00:00Z' },
      statistics: { viewCount: '200', likeCount: '20', commentCount: '2' },
      contentDetails: { duration: 'P2D' },
    },
    {
      id: 'd-invalid',
      snippet: { title: 'Bad Duration', publishedAt: '2026-12-03T00:00:00Z' },
      statistics: { viewCount: '50', likeCount: '5', commentCount: '0' },
      contentDetails: { duration: 'badP1D' },
    },
  ],
});

void test('radar & channel analyzer deep audit — day-only ISO duration, Persian ZWNJ tokenization, unique low-view buckets, and channelId-scoped topChannels', async () => {
  // 1. TubeScope fetchVideosByIds parses day-only ISO 8601 durations and rejects unanchored junk.
  const parsedVideos = await fetchVideosByIds(durationFetch, 'k', [
    'd-day',
    'd-two-days',
    'd-invalid',
  ]);
  assert.equal(parsedVideos[0]?.durationSeconds, 86400);
  assert.equal(parsedVideos[1]?.durationSeconds, 172800);
  assert.equal(parsedVideos[2]?.durationSeconds, 0);

  // 2. OpenOutlier & TubeScope preserve internal Persian ZWNJ (\u200c) and trim edge ZWNJs.
  const tokens = tokenizeTitle('\u200cمی\u200cسازم\u200c تلسکوپ جیمز وب');
  assert.equal(tokens.includes('می\u200cسازم'), true);
  assert.equal(tokens.includes('سازم'), false);

  const winningWords = winningTitleWords(
    [
      makeChannelVideoRow({
        videoId: 'fa-1',
        title: 'برنامه\u200cنویسی فضایی می\u200cشود می\u200cکند',
        outlierScore: 3,
      }),
      makeChannelVideoRow({
        videoId: 'fa-2',
        title: 'آموزش برنامه\u200cنویسی وب',
        outlierScore: 2,
      }),
    ],
    2,
  );
  assert.equal(
    winningWords.some((entry) => entry.word === 'برنامه\u200cنویسی'),
    true,
  );
  assert.equal(
    winningWords.some((entry) => entry.word === 'می\u200cشود' || entry.word === 'می\u200cکند'),
    false,
  );

  // 3. distributionBuckets deduplicates rounded edges on low-view channels with no lost videos.
  const lowBuckets = distributionBuckets(
    [
      makeChannelVideoRow({ videoId: 'lv-0', viewCount: 0 }),
      makeChannelVideoRow({ videoId: 'lv-1', viewCount: 1 }),
      makeChannelVideoRow({ videoId: 'lv-2', viewCount: 2 }),
    ],
    6,
  );
  const labels = lowBuckets.map((b) => b.label);
  assert.equal(new Set(labels).size, labels.length);
  assert.equal(
    lowBuckets.reduce((sum, b) => sum + b.count, 0),
    3,
  );

  // 4. Radar topChannels keeps distinct channelIds separate even if display names collide.
  const now = Date.parse('2026-12-10T12:00:00Z');
  const dupNameAnalysis = analyzeOpportunityVideos(
    [
      {
        id: 'dup-a',
        title: 'Artemis Launch Update',
        description: '',
        channel: 'Space Lab',
        channelId: 'UCalphachannel00000001',
        date: '2026-12-09T12:00:00Z',
        duration: '10:00',
        stats: [{ label: 'views', count: '1000' }],
      },
      {
        id: 'dup-b',
        title: 'Starship Test Flight',
        description: '',
        channel: 'Space Lab',
        channelId: 'UCbetachannel000000002',
        date: '2026-12-09T12:00:00Z',
        duration: '12:00',
        stats: [{ label: 'views', count: '2000' }],
      },
    ],
    now,
  );
  assert.equal(dupNameAnalysis.topChannels.length, 2);
  assert.deepEqual(
    dupNameAnalysis.topChannels
      .map((c) => c.channelId)
      .sort((a, b) => (a ?? '').localeCompare(b ?? '')),
    ['UCalphachannel00000001', 'UCbetachannel000000002'],
  );
});

void test('final audit — clearCachedTranslations preserves protected articles/videos and fc/fd hostnames stay allowed', async () => {
  const now = Date.now();
  const mem = withInMemoryAsyncStorage();
  try {
    await writeCachedTranslation({
      kind: 'story',
      itemId: 'story-keep',
      fingerprint: 'fp1',
      payloadJson: '{"title":"t"}',
      updatedAt: now,
    });
    await writeCachedTranslation({
      kind: 'article',
      itemId: 'story-keep',
      fingerprint: 'fp2',
      payloadJson: '{"title":"t","paragraphs":[]}',
      updatedAt: now,
    });
    await writeCachedTranslation({
      kind: 'video',
      itemId: 'vid-keep',
      fingerprint: 'fp3',
      payloadJson: '{"title":"t"}',
      updatedAt: now,
    });
    await writeCachedTranslation({
      kind: 'story',
      itemId: 'story-drop',
      fingerprint: 'fp4',
      payloadJson: '{"title":"t"}',
      updatedAt: now,
    });
    await writeCachedTranslation({
      kind: 'article',
      itemId: 'story-drop',
      fingerprint: 'fp5',
      payloadJson: '{"title":"t","paragraphs":[]}',
      updatedAt: now,
    });
    await writeCachedTranslation({
      kind: 'video',
      itemId: 'vid-drop',
      fingerprint: 'fp6',
      payloadJson: '{"title":"t"}',
      updatedAt: now,
    });

    await clearCachedTranslations(new Set(['story-keep']), new Set(['vid-keep']));

    assert.ok(await readCachedTranslation('story', 'story-keep'));
    assert.ok(await readCachedTranslation('article', 'story-keep'));
    assert.ok(await readCachedTranslation('video', 'vid-keep'));
    assert.equal(await readCachedTranslation('story', 'story-drop'), null);
    assert.equal(await readCachedTranslation('article', 'story-drop'), null);
    assert.equal(await readCachedTranslation('video', 'vid-drop'), null);
  } finally {
    mem.restore();
  }

  // Public hostnames starting with fc/fd must NOT be falsely rejected as IPv6 ULA.
  assert.equal(isPublicHttpUrl('https://fcdn.nasa.gov/feed.xml'), true);
  assert.equal(isPublicHttpUrl('https://fdn.example.org/rss'), true);
  assert.ok(imageProxyFallback('https://fcdn.nasa.gov/photo.jpg'));
  assert.ok(imageProxyFallback('https://fdn.example.org/photo.jpg'));

  // Actual IPv6 ULA literals MUST remain blocked.
  assert.equal(isPublicHttpUrl('http://[fc00::1]/feed.xml'), false);
  assert.equal(isPublicHttpUrl('http://[fd12:3456::1]/feed.xml'), false);
  assert.equal(isPublicHttpUrl('http://[fc::1]/feed.xml'), false);
  assert.equal(imageProxyFallback('http://[fc00::1]/photo.jpg'), null);
  assert.equal(imageProxyFallback('http://[fd12:3456::1]/photo.jpg'), null);
  assert.equal(imageProxyFallback('http://[fc::1]/photo.jpg'), null);

  const [dbNativeSrc, translationSrc, feedWorkerSrc, librarySrc, videoPlayerSrc] =
    await Promise.all([
      readFile('lib/scout/db.native.ts', 'utf8'),
      readFile('lib/scout/translation.ts', 'utf8'),
      readFile('lib/scout/feed-worker.ts', 'utf8'),
      readFile('app/(tabs)/library.tsx', 'utf8'),
      readFile('components/scout/VideoPlayerModal.tsx', 'utf8'),
    ]);

  assert.ok(
    dbNativeSrc.includes("(row.kind === 'story' || row.kind === 'article')") &&
      dbNativeSrc.includes("row.kind === 'video' && protectedVideoIds.has(row.item_id)"),
  );
  assert.ok(
    translationSrc.includes('LEGACY_ARTICLE_PREFIX}${id}') &&
      translationSrc.includes('LEGACY_VIDEO_PREFIX}${id}'),
  );
  assert.ok(feedWorkerSrc.includes('/^f[cd][0-9a-f]{0,2}:/.test(host)'));
  assert.ok(librarySrc.includes('clearTranslationCache(storyIds, videoIds)'));
  assert.ok(videoPlayerSrc.includes('onPress={() => reloadPlayer()}'));
});

void test('final audit pass — upcoming P0D broadcasts display UPCOMING instead of LIVE', () => {
  assert.equal(formatDuration('P0D'), 'LIVE');
  const [upcoming, live] = mapVideos(
    [
      {
        id: { videoId: 'upVid123456' },
        snippet: {
          title: 'Upcoming Launch',
          liveBroadcastContent: 'upcoming',
          publishedAt: '2026-12-20T12:00:00Z',
        },
      },
      {
        id: { videoId: 'lvVid123456' },
        snippet: {
          title: 'Live Launch',
          liveBroadcastContent: 'live',
          publishedAt: '2026-12-20T12:00:00Z',
        },
      },
    ],
    [
      { id: 'upVid123456', contentDetails: { duration: 'P0D' }, statistics: {} },
      { id: 'lvVid123456', contentDetails: { duration: 'P0D' }, statistics: {} },
    ],
  );
  assert.equal(upcoming.liveStatus, 'upcoming');
  assert.equal(upcoming.duration, 'UPCOMING');
  assert.equal(live.liveStatus, 'live');
  assert.equal(live.duration, 'LIVE');

  const analysis = analyzeOpportunityVideos([upcoming, live]);
  assert.equal(analysis.candidates.length, 2);
  for (const candidate of analysis.candidates) {
    assert.equal(candidate.durationSeconds, null);
    assert.equal(candidate.contentType, null);
  }
  assert.equal(analysis.lengthSplit.shortCount, 0);
  assert.equal(analysis.lengthSplit.longCount, 0);
});

void test('final audit pass — Radar similarPairs uses duplicate-safe keys and Python Scout labels upcoming streams', async () => {
  const radarPanelSrc = await readFile('components/scout/radar/RadarInsightsPanel.tsx', 'utf8');
  const pythonScoutSrc = await readFile('app/python-scout.tsx', 'utf8');

  assert.ok(
    radarPanelSrc.includes('seenPairKeys.get(baseKey)') &&
      radarPanelSrc.includes('`${baseKey}#${occurrence}`') &&
      radarPanelSrc.includes('key={pairKey}'),
    'RadarInsightsPanel must suffix repeated leftTitle::rightTitle keys',
  );
  assert.ok(
    pythonScoutSrc.includes("const liveState = stringField(row, 'Live').trim().toLowerCase();") &&
      pythonScoutSrc.includes(
        "liveState === 'upcoming' && rawFormat === 'Live' ? 'Upcoming' : rawFormat",
      ),
    'Python Scout must label upcoming scheduled broadcasts as Upcoming instead of Live',
  );

  // Confirm duplicate titles pairing against a third title really occur in analyzeOpportunityVideos output
  const dupAnalysis = analyzeOpportunityVideos([
    {
      id: 'dupA1234567',
      title: 'Mars Rover Discovery Today',
      description: '',
      channel: 'Space One',
      channelId: 'UC1',
      date: '2026-12-19T12:00:00Z',
      duration: '10:00',
      stats: [{ label: 'views', count: '1000' }],
    },
    {
      id: 'dupB1234567',
      title: 'Mars Rover Discovery Today',
      description: '',
      channel: 'Space Two',
      channelId: 'UC2',
      date: '2026-12-19T12:00:00Z',
      duration: '10:00',
      stats: [{ label: 'views', count: '900' }],
    },
    {
      id: 'dupC1234567',
      title: 'Mars Rover Discovery Update',
      description: '',
      channel: 'Space Three',
      channelId: 'UC3',
      date: '2026-12-19T12:00:00Z',
      duration: '10:00',
      stats: [{ label: 'views', count: '800' }],
    },
  ]);
  assert.equal(dupAnalysis.similarPairs.length, 2);
  assert.equal(dupAnalysis.similarPairs[0].leftTitle, dupAnalysis.similarPairs[1].leftTitle);
  assert.equal(dupAnalysis.similarPairs[0].rightTitle, dupAnalysis.similarPairs[1].rightTitle);
});

void test('final audit pass — flushResolvedPhotosNow persists concurrent dirty updates and imageProxyFallback blocks reserved hosts', async () => {
  const mem = withInMemoryAsyncStorage();
  const baseSetItem = AsyncStorage.setItem;
  const writes: string[] = [];
  const gate = {
    started: () => undefined as void,
    release: () => undefined as void,
  };
  const firstWriteStarted = new Promise<void>((resolve) => {
    gate.started = resolve;
  });

  clearResolvedPhotos();
  try {
    await new Promise<void>((resolve) => {
      if (areResolvedPhotosReady()) {
        resolve();
        return;
      }
      const unsub = subscribeResolvedPhotos(() => {
        unsub();
        resolve();
      });
      ensureResolvedPhotosHydrated();
    });

    AsyncStorage.setItem = async (key: string, val: string) => {
      if (key === 'scout:db:meta:resolved_photos_v1') {
        writes.push(val);
        if (writes.length === 1) {
          gate.started();
          await new Promise<void>((resolve) => {
            gate.release = resolve;
          });
        }
      }
      await baseSetItem(key, val);
    };

    rememberResolvedPhoto('story:race-1', {
      uri: 'https://cdn.example.test/one.jpg',
      width: 1200,
      height: 675,
    });
    schedulePersistResolvedPhotos();
    const flush1 = flushResolvedPhotosNow();

    await firstWriteStarted;
    assert.equal(writes.length, 1);
    assert.ok(writes[0]?.includes('story:race-1'));
    assert.ok(!writes[0]?.includes('story:race-2'));

    rememberResolvedPhoto('story:race-2', {
      uri: 'https://cdn.example.test/two.jpg',
      width: 1200,
      height: 675,
    });
    schedulePersistResolvedPhotos();
    const flush2 = flushResolvedPhotosNow();

    gate.release();
    await Promise.all([flush1, flush2]);

    assert.equal(writes.length, 2);
    const persisted = mem.store.get('scout:db:meta:resolved_photos_v1') ?? '';
    assert.ok(persisted.includes('story:race-1'));
    assert.ok(persisted.includes('story:race-2'));
  } finally {
    AsyncStorage.setItem = baseSetItem;
    clearResolvedPhotos();
    mem.restore();
  }

  // imageProxyFallback must reject IPv6 link-local siblings, multicast, .localhost subdomains, and trailing dots.
  assert.equal(imageProxyFallback('http://[fe81::1]/a.jpg'), null);
  assert.equal(imageProxyFallback('http://[ff02::1]/a.jpg'), null);
  assert.equal(imageProxyFallback('http://sub.localhost/a.jpg'), null);
  assert.equal(imageProxyFallback('http://localhost./a.jpg'), null);
  assert.ok(imageProxyFallback('https://images.nasa.gov/photo.jpg'));
});

void test('final audit — Prompt Studio isolates per-project drafts and DeskUI Action styles Persian labels cleanly', async () => {
  const [studioSrc, deskUiSrc] = await Promise.all([
    readFile(new URL('../components/scout/ProjectPromptStudio.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/DeskUI.tsx', import.meta.url), 'utf8'),
  ]);
  assert.ok(
    studioSrc.includes('projectStudioPrefsByProject[project.id]') &&
      studioSrc.includes('const customFocus =') &&
      studioSrc.includes('const selectedAngle =') &&
      studioSrc.includes('s.byProject[project.id]') &&
      studioSrc.includes('const scriptCheckInput = projectRuntime.scriptCheckInput'),
    'ProjectPromptStudio must isolate draft focus, Phase 2 title, and AI test script per project.id',
  );
  assert.ok(
    deskUiSrc.includes('actionLabelFa') && deskUiSrc.includes('hasPersianScript(title)'),
    'DeskUI Action must apply Persian RTL Vazirmatn styling when title contains Persian script',
  );
});

function asRecord(val: unknown): Record<string, unknown> {
  if (!val || typeof val !== 'object' || Array.isArray(val)) {
    assert.fail('Expected plain object');
  }
  return Object.fromEntries(Object.entries(val));
}

function asStringRecord(val: unknown): Record<string, string> {
  const rec = asRecord(val);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(rec)) {
    if (typeof v !== 'string') {
      assert.fail(`Expected string value for ${k}`);
    }
    out[k] = v;
  }
  return out;
}

void test('CI lockfile parity — package-lock.json root manifest matches package.json for npm ci', async () => {
  const [pkgRaw, lockRaw] = await Promise.all([
    readFile(new URL('../package.json', import.meta.url), 'utf8'),
    readFile(new URL('../package-lock.json', import.meta.url), 'utf8'),
  ]);
  const pkg = asRecord(JSON.parse(pkgRaw) as unknown);
  const lock = asRecord(JSON.parse(lockRaw) as unknown);
  const packages = asRecord(lock.packages);
  const rootLock = asRecord(packages['']);
  const pkgVersion = pkg.version;
  if (typeof pkgVersion !== 'string') assert.fail('Expected string package version');
  assert.equal(lock.version, pkgVersion);
  assert.equal(rootLock.version, pkgVersion);
  const pkgDeps = asStringRecord(pkg.dependencies);
  const pkgDevDeps = asStringRecord(pkg.devDependencies);
  assert.deepEqual(asStringRecord(rootLock.dependencies), pkgDeps);
  assert.deepEqual(asStringRecord(rootLock.devDependencies), pkgDevDeps);
  for (const [dep, spec] of Object.entries(pkgDeps)) {
    const locked = asRecord(packages[`node_modules/${dep}`]);
    const lockedVersion = locked.version;
    if (typeof lockedVersion !== 'string') {
      assert.fail(`package-lock.json must lock node_modules/${dep}`);
    }
    if (/^\d+\.\d+\.\d+$/.test(spec)) {
      assert.equal(lockedVersion, spec, `Exact dependency ${dep} must match lockfile version`);
    } else if (spec.startsWith('~')) {
      const [maj, min, patch] = spec.slice(1).split('.').map(Number);
      const [lmaj, lmin, lpatch] = lockedVersion.split('.').map(Number);
      assert.equal(lmaj, maj, `${dep} major mismatch in lockfile`);
      assert.equal(lmin, min, `${dep} minor mismatch in lockfile`);
      assert.ok((lpatch ?? 0) >= (patch ?? 0), `${dep} locked patch ${lockedVersion} < ${spec}`);
    }
  }
});
