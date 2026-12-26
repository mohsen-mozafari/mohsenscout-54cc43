import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createArticleReader } from '../lib/scout/article-reader-core';
import { parseFeed, parseFeedDate, type Story } from '../lib/scout/feed';
import { createChannelFetchJson } from '../lib/scout/channel-analysis';
import { WORKER_SOURCE_TEMPLATE } from '../lib/scout/feed-worker';
import { translateSingleOnline } from '../lib/scout/online-translate';
import {
  dedupeGalleryUris,
  photoIdentityKey,
  validateLoadedPhoto,
} from '../lib/scout/photo-quality';
import { protectGlossaryTerms, restoreGlossaryTerms } from '../lib/scout/research-utils';
import { createPhotoSaver, MAX_SAVED_PHOTO_HISTORY } from '../lib/scout/save-photo-core';
import {
  defaultOptions,
  invalidKey,
  searchVideos,
  testKey,
  type QuotaBucketDelta,
} from '../lib/scout/youtube';

const sampleStory: Story = {
  id: 'https://example.com/mission-update',
  title: 'Mission Update',
  summary: 'Summary text for the mission update.',
  body: 'Body text for the mission update.',
  date: Date.now(),
  source: 'NASA',
  official: true,
  url: 'https://example.com/mission-update',
  publisher: 'NASA',
};

void test('1.0.8 — article-reader-core propagates persistence failures when requirePersist is true and supports clearMemoryCache', async () => {
  let writeAttempts = 0;
  let shouldFailWrite = true;
  const reader = createArticleReader({
    readCachedArticle: async () => null,
    writeCachedArticle: async () => {
      writeAttempts += 1;
      if (shouldFailWrite) throw new Error('disk full');
    },
    fetchArticleHtml: async () =>
      '<html><body><article><p>First extracted paragraph with enough length to pass readability checks cleanly.</p><p>Second extracted paragraph confirming real body text extraction works reliably.</p></article></body></html>',
  });

  await assert.rejects(
    () => reader.fetchFullArticle(sampleStory, { forceRefresh: true, requirePersist: true }),
    /disk full/,
  );
  assert.equal(writeAttempts, 1);
  assert.equal(reader.getMemoryCachedArticle(sampleStory.id), undefined);

  shouldFailWrite = false;
  const ok = await reader.fetchFullArticle(sampleStory, {
    forceRefresh: true,
    requirePersist: true,
  });
  assert.ok(ok.paragraphs.length >= 2);
  assert.ok(reader.getMemoryCachedArticle(sampleStory.id));

  reader.clearMemoryCache();
  assert.equal(reader.getMemoryCachedArticle(sampleStory.id), undefined);
});

void test('1.0.8 — save-photo-core caps in-memory saved history to MAX_SAVED_PHOTO_HISTORY', async () => {
  let persistedPayload = '[]';
  const saver = createPhotoSaver({
    storage: {
      getMetaStrict: async () => ({ ok: true, data: persistedPayload }),
      setMetaStrict: async (_key, value) => {
        persistedPayload = value;
      },
    },
    saveOriginal: async () => undefined,
  });

  const total = MAX_SAVED_PHOTO_HISTORY + 15;
  for (let i = 0; i < total; i += 1) {
    await saver.savePhoto(
      { uri: `https://images.example.com/photo-${i}.jpg`, width: 1200, height: 800 },
      () => undefined,
    );
  }

  assert.equal(
    saver.isPhotoSaved('https://images.example.com/photo-0.jpg'),
    false,
    'oldest entries beyond MAX_SAVED_PHOTO_HISTORY must be evicted from memory',
  );
  assert.equal(
    saver.isPhotoSaved(`https://images.example.com/photo-${total - 1}.jpg`),
    true,
    'newest saved entry must remain in memory',
  );
});

const failingFetch: typeof fetch = async () => {
  throw new TypeError('Network request failed');
};

void test('1.0.8 — YouTube API client records uncertain quota on generic non-aborted network errors', async () => {
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = failingFetch;

    const keyCharges: QuotaBucketDelta[] = [];
    await assert.rejects(() =>
      testKey('AIzaSyTestKey123456789012345678901234', undefined, (_u, buckets) => {
        keyCharges.push(buckets);
      }),
    );
    assert.deepEqual(keyCharges, [{ uncertainRequests: 1, uncertainGeneralRequests: 1 }]);

    const searchCharges: QuotaBucketDelta[] = [];
    await assert.rejects(() =>
      searchVideos(
        'james webb',
        defaultOptions,
        'AIzaSyTestKey123456789012345678901234',
        undefined,
        undefined,
        Date.now(),
        (_u, buckets) => {
          searchCharges.push(buckets);
        },
      ),
    );
    assert.deepEqual(searchCharges, [{ uncertainRequests: 1, uncertainSearchCalls: 1 }]);

    // Aborted calls must not record uncertain quota.
    const ctrl = new AbortController();
    ctrl.abort();
    const abortedCharges: QuotaBucketDelta[] = [];
    await assert.rejects(() =>
      testKey('AIzaSyTestKey123456789012345678901234', ctrl.signal, (_u, buckets) => {
        abortedCharges.push(buckets);
      }),
    );
    assert.equal(abortedCharges.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

void test('1.0.8 — structural regressions: ArticleReaderModal, YouTube Search, VideoPlayerModal, Web Embed, Library, NewsStore, Network, Translation, Kotlin parser', async () => {
  const [
    articleModal,
    ytSearch,
    playerModal,
    webEmbed,
    library,
    newsStore,
    network,
    translation,
    kotlinParser,
    checkFeeds,
  ] = await Promise.all([
    readFile(new URL('../components/scout/ArticleReaderModal.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/(tabs)/youtube-search.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/VideoPlayerModal.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/YouTubeEmbed.web.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/tools-settings.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/news-store.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/network.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/translation.ts', import.meta.url), 'utf8'),
    readFile(
      new URL(
        '../modules/scout-translation/android/src/main/java/me/bilt/scout/translation/ScoutFeedParserCore.kt',
        import.meta.url,
      ),
      'utf8',
    ),
    readFile(new URL('../scripts/check-feeds.mjs', import.meta.url), 'utf8'),
  ]);

  assert.ok(articleModal.includes("setReadMode('en')"), 'Refetch must reset readMode to English');
  assert.ok(articleModal.includes('setTranslating(false)'), 'Refetch must reset translating state');

  assert.ok(
    ytSearch.includes('mountedRef'),
    'YouTube Search must track mounted state across async getKey',
  );
  assert.ok(
    ytSearch.includes('loadingMoreRef'),
    'YouTube Search must synchronously guard duplicate pagination',
  );

  assert.ok(
    playerModal.includes('reloadPlayer(isPlayingRef.current || signInPrompt)'),
    'VideoPlayerModal must preserve paused playback state when closing auth modal',
  );

  assert.ok(
    webEmbed.includes("msg.event === 'onError'"),
    'Web YouTubeEmbed must forward iframe onError events',
  );
  assert.ok(
    library.includes('pruneCachedArticles('),
    'Library clearCache must also clear unprotected cached articles',
  );
  assert.ok(
    library.includes('clearMemoryArticleCache()'),
    'Library clearCache must clear memory article cache',
  );

  assert.ok(
    newsStore.includes('waitForPromiseOrAbort'),
    'withHostThrottle must be cancellation-aware',
  );
  assert.ok(
    newsStore.includes('getSourceWriteRevision'),
    'news-store must guard concurrent desk refresh vs refreshSource',
  );
  assert.ok(
    newsStore.includes('storySchema.safeParse'),
    'news-store must validate hydrated stories with storySchema',
  );

  assert.ok(
    network.includes('GOOGLE_OR_YOUTUBE_HOSTS'),
    'network.ts must use exact/subdomain hostname matching for Google/YouTube',
  );
  assert.ok(
    translation.includes('glossarySignatureFor(glossary)'),
    'translation.ts must compute fingerprint inside queued execution',
  );

  assert.ok(
    kotlinParser.includes('sdf.isLenient = false'),
    'Kotlin parser must use strict SimpleDateFormat parsing',
  );
  assert.ok(
    kotlinParser.includes(
      'extractLooseTags(block, listOf("category", "atom:category", "dc:subject"))',
    ),
    'Kotlin loose XML parser must check category tags for relevance',
  );
  assert.ok(
    kotlinParser.includes('extractLooseCategoryTerms(block)'),
    'Kotlin loose XML parser must also check Atom category term/label attributes',
  );

  assert.ok(
    checkFeeds.includes('isGoogleOrYouTubeUrl(url)'),
    'check-feeds.mjs must scope SOCS cookie to Google/YouTube hosts',
  );
});

void test('1.0.8 — article-reader-core preserves legacy cache entry when durable migration write fails', async () => {
  let legacyRemoved = false;
  const legacyPayload = JSON.stringify({
    title: 'Legacy Story',
    url: sampleStory.url,
    paragraphs: ['Paragraph one from legacy storage.', 'Paragraph two from legacy storage.'],
    fetchedAt: Date.now() - 10_000,
  });

  const reader = createArticleReader({
    readCachedArticle: async () => null,
    readLegacyArticle: async () => legacyPayload,
    writeCachedArticle: async () => {
      throw new Error('SQLITE_FULL');
    },
    removeLegacyArticle: async () => {
      legacyRemoved = true;
    },
    fetchArticleHtml: async () => '',
  });

  const cached = await reader.getCachedArticle(sampleStory.id);
  assert.ok(cached);
  assert.equal(cached.title, 'Legacy Story');
  assert.equal(
    legacyRemoved,
    false,
    'legacy entry must NOT be deleted when durable migration write fails',
  );
});

void test('1.0.8 — second-pass structural regressions: dateAnchor, modeIntent, articleUrl, DiagnosticsCard, bounded Kotlin queue, srcset, glossary JSON signature, SQLite read fence', async () => {
  const [
    articleModal,
    ytSearch,
    diagnostics,
    newsStore,
    imageRecovery,
    translation,
    feedWorker,
    dbNative,
    kotlinModule,
    pkgJson,
  ] = await Promise.all([
    readFile(new URL('../components/scout/ArticleReaderModal.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/(tabs)/youtube-search.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/library/DiagnosticsCard.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/news-store.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/image-recovery.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/translation.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/feed-worker.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/db.native.ts', import.meta.url), 'utf8'),
    readFile(
      new URL(
        '../modules/scout-translation/android/src/main/java/me/bilt/scout/translation/ScoutFeedParserModule.kt',
        import.meta.url,
      ),
      'utf8',
    ),
    readFile(new URL('../package.json', import.meta.url), 'utf8'),
  ]);

  assert.ok(
    articleModal.includes('modeIntentRef'),
    'ArticleReaderModal must respect newer EN mode selection while translation is in flight',
  );
  assert.ok(
    articleModal.includes('articleUrl={story.url}'),
    'ArticleReaderModal hero image must pass articleUrl for OG-image recovery',
  );
  assert.ok(
    ytSearch.includes('activeDateAnchorRef'),
    'YouTube Search pagination must reuse page-1 dateAnchor',
  );
  assert.ok(
    diagnostics.includes('mountedRef'),
    'DiagnosticsCard must guard async state updates against unmount',
  );
  assert.ok(
    newsStore.includes('expectedSourceRevisions'),
    'scheduleIncrementalDeskPersist must check per-source write revisions',
  );
  assert.ok(
    imageRecovery.includes('decodeHTML('),
    'image-recovery must HTML-decode OG/Twitter image URLs',
  );
  assert.ok(
    imageRecovery.includes('recoveryGeneration'),
    'image-recovery must prevent stale non-forced fetches from overwriting newer forceRefresh cache',
  );
  assert.ok(
    translation.includes('JSON.stringify(glossary.map'),
    'translation glossary signature must avoid delimiter collisions',
  );
  assert.ok(
    feedWorker.includes('addFromSrcset'),
    'Web Worker feed parser must extract srcset/data-srcset candidates',
  );
  assert.ok(
    dbNative.includes('enqueueLibraryWrite(async () => {'),
    'readDeskSnapshotsStrict must serialize with the SQLite write fence',
  );
  assert.ok(
    kotlinModule.includes('ArrayBlockingQueue(24)'),
    'ScoutFeedParserModule must use a bounded work queue',
  );
  assert.ok(
    pkgJson.includes('tests/audit-1.0.8.test.ts'),
    'package.json test script must include tests/audit-1.0.8.test.ts',
  );
});

void test('1.0.8 — photoIdentityKey preserves parent path and restoreGlossaryTerms preserves replacement metacharacters', () => {
  const a = 'https://example.com/story-a/photo.jpg';
  const b = 'https://example.com/story-b/photo.jpg';
  const aThumb = 'https://example.com/story-a/photo-800x600.jpg';

  assert.notEqual(
    photoIdentityKey(a),
    photoIdentityKey(b),
    'distinct images sharing a filename under different directories must not collide',
  );
  assert.equal(
    photoIdentityKey(a),
    photoIdentityKey(aThumb),
    'resize variants in the same directory must still normalize to the same identity',
  );
  assert.deepEqual(dedupeGalleryUris(a, [b, aThumb]), [a, b]);

  const restored = restoreGlossaryTerms(
    ['Launch __GLOSSARY_0__ now'],
    [{ token: '__GLOSSARY_0__', target: 'Price $& and $1' }],
  );
  assert.deepEqual(restored, ['Launch Price $& and $1 now']);
});

void test('1.0.8 — third-pass structural regressions: workingChanged, recovery globalGeneration, YouTube post-search abort, DB pruning serialization, native pre-queue size check', async () => {
  const [newsStore, imageRecovery, youtube, dbWeb, ytSearch, kotlinModule] = await Promise.all([
    readFile(new URL('../lib/scout/news-store.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/image-recovery.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/youtube.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/db.ts', import.meta.url), 'utf8'),
    readFile(new URL('../app/(tabs)/youtube-search.tsx', import.meta.url), 'utf8'),
    readFile(
      new URL(
        '../modules/scout-translation/android/src/main/java/me/bilt/scout/translation/ScoutFeedParserModule.kt',
        import.meta.url,
      ),
      'utf8',
    ),
  ]);

  assert.ok(
    newsStore.includes('workingChanged[desk]?.add(sourceName)'),
    'refreshSource must record changed sources during an active desk refresh',
  );
  assert.ok(
    imageRecovery.includes('globalGeneration += 1'),
    'clearRecoveryCache() must advance globalGeneration to invalidate in-flight requests',
  );
  assert.match(
    youtube,
    /if \(signal\?\.aborted\) throw (?:makeAbortError\(\)|new Error\('Aborted'\));\s+const hits/,
    'searchVideos must abort before returning/caching un-enriched results',
  );
  assert.ok(
    dbWeb.includes('enqueueWrite(CRASH_LOGS_KEY, () => AsyncStorage.removeItem(CRASH_LOGS_KEY))'),
    'clearCrashLogs must serialize with appendCrashLog',
  );
  assert.ok(
    ytSearch.includes('options.count !== defaultOptions.count'),
    'activeFilterCount must include results count changes',
  );
  assert.ok(
    kotlinModule.includes('raw.length > ScoutFeedParserCore.MAX_RAW_LENGTH'),
    'ScoutFeedParserModule must reject oversized feeds before queuing',
  );
});

void test('1.0.8 — fourth-pass functional regressions: impossible calendar dates and Unicode glossary matching', () => {
  // Impossible calendar dates must be rejected rather than silently rolling over.
  assert.equal(parseFeedDate('2026-02-31'), null);
  assert.equal(parseFeedDate('2026-04-31 12:00:00Z'), null);
  assert.equal(parseFeedDate('2026-13-01'), null);
  assert.ok(parseFeedDate('2024-02-29') !== null, 'valid leap day must still parse');
  assert.equal(parseFeedDate('2025-02-29'), null, 'non-leap Feb 29 must be rejected');

  // Non-Latin (Persian) and punctuation-bounded glossary terms must match and restore cleanly.
  const protectedRes = protectGlossaryTerms(
    ['پرتاب موشک فضایی با C++ انجام شد و James Webb در مدار است.'],
    [
      { id: 'g1', source: 'موشک فضایی', target: 'فضاپیما' },
      { id: 'g2', source: 'C++', target: 'سی‌پلاس‌پلاس' },
      { id: 'g3', source: 'James Webb', target: 'جیمز وب' },
    ],
  );
  assert.equal(protectedRes.tokens.length, 3);
  const restored = restoreGlossaryTerms(protectedRes.parts, protectedRes.tokens);
  assert.deepEqual(restored, ['پرتاب فضاپیما با سی‌پلاس‌پلاس انجام شد و جیمز وب در مدار است.']);
});

void test('1.0.8 — fourth-pass structural regressions: partial legacy backfill, same-ms prune guard, ArticleReaderModal unmount guard, Worker URL fallback, duplicate test removal', async () => {
  const [researchStore, dbWeb, articleModal, feedWorker, scoutTest] = await Promise.all([
    readFile(new URL('../lib/scout/research-store.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/db.ts', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/ArticleReaderModal.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/feed-worker.ts', import.meta.url), 'utf8'),
    readFile(new URL('./scout.test.ts', import.meta.url), 'utf8'),
  ]);

  assert.ok(
    researchStore.includes('const missingSections = ALL_SECTIONS.filter'),
    'research-store must backfill missing sections from preserved legacy blob',
  );
  assert.ok(
    dbWeb.includes('candidate.raw !== null && currentRaw !== candidate.raw'),
    'web db pruning must guard against same-millisecond concurrent refresh',
  );
  assert.ok(
    articleModal.includes('if (!mountedRef.current) return;'),
    'ArticleReaderModal must guard async clipboard completion against unmount',
  );
  assert.ok(
    feedWorker.includes('const urlCandidates = ['),
    'Web Worker XML parser must iterate URL candidates before dropping an item',
  );
  assert.ok(
    !scoutTest.includes("import './residual-1.0.4.test'"),
    'tests/scout.test.ts must not duplicate residual-1.0.4.test registration',
  );
});

void test('1.0.8 — fifth-pass regressions: glossary token collision, native test policy names, DB read fencing, migration generation guard, photo viewer candidate guard, worker rel/srcset parity', async () => {
  // Literal XGLOSS0X in source text must not be corrupted during glossary protection/restoration.
  const collisionInput = ['Literal XGLOSS0X stays intact while Starship launches.'];
  const protectedCollision = protectGlossaryTerms(collisionInput, [
    { id: 'g-col', source: 'Starship', target: 'استارشیپ' },
  ]);
  assert.equal(protectedCollision.tokens.length, 1);
  assert.notEqual(protectedCollision.tokens[0]?.token, 'XGLOSS0X');
  assert.deepEqual(restoreGlossaryTerms(protectedCollision.parts, protectedCollision.tokens), [
    'Literal XGLOSS0X stays intact while استارشیپ launches.',
  ]);

  const [repairTest, dbNative, newsStore, photoViewer, feedWorker, youtubeTs] = await Promise.all([
    readFile(
      new URL(
        '../modules/scout-translation/android/src/test/java/me/bilt/scout/translation/ScoutModelRepairPolicyTest.kt',
        import.meta.url,
      ),
      'utf8',
    ),
    readFile(new URL('../lib/scout/db.native.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/news-store.ts', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/StoryPhotoViewer.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/feed-worker.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/youtube.ts', import.meta.url), 'utf8'),
  ]);

  assert.ok(
    repairTest.includes('import org.junit.Assert.assertNotEquals') &&
      repairTest.includes('RepairAction.DownloadFresh') &&
      repairTest.includes('RepairAction.KeepInstalled') &&
      !repairTest.includes('RepairAction.FreshDownload') &&
      !repairTest.includes('RepairAction.AlreadyHealthy'),
    'ScoutModelRepairPolicyTest must compile against actual RepairAction names and import assertNotEquals',
  );
  assert.ok(
    dbNative.includes('readSavedStoriesStrict') &&
      dbNative.includes('readAllResearchSectionsStrict') &&
      dbNative.indexOf('enqueueLibraryWrite', dbNative.indexOf('readSavedStoriesStrict')) > 0 &&
      dbNative.indexOf('enqueueLibraryWrite', dbNative.indexOf('readAllResearchSectionsStrict')) >
        0,
    'native SQLite saved-stories and research-section reads must serialize through enqueueLibraryWrite',
  );
  assert.ok(
    newsStore.includes('const migrationGen = cacheGeneration;'),
    'legacy cache migration write must guard against interleaved clear() via cacheGeneration',
  );
  assert.ok(
    photoViewer.includes('const activeCandidateRef = useRef('),
    'StoryPhotoViewer must ignore stale image onLoad/onError callbacks from prior candidates',
  );
  assert.ok(
    feedWorker.includes('function addFromSrcset(') &&
      feedWorker.includes('self|enclosure|replies|hub'),
    'Web Worker parser must retain all srcset candidates and skip non-article link relations',
  );
  assert.ok(
    youtubeTs.indexOf('if (signal?.aborted)') <
      youtubeTs.indexOf('const cached = cache.get(cacheId)'),
    'searchVideos must honor an already-aborted signal before returning cached pages',
  );
});

void test('1.0.8 — sixth-pass regressions: dual srcset extraction, NewsStoryImage activeUri guard, NotesHub unmount guard, useAsyncStorage write revision, Android SDK fallback', async () => {
  const [feedWorker, storyImg, notesHub, useAsync, releaseWorkflow] = await Promise.all([
    readFile(new URL('../lib/scout/feed-worker.ts', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/NewsStoryImage.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/library/NotesHub.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../hooks/useAsyncStorage.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../.github/workflows/checks.yml', import.meta.url), 'utf8'),
  ]);

  assert.ok(
    feedWorker.includes("if (attrs['data-srcset'])") && feedWorker.includes('if (attrs.srcset)'),
    'Web Worker must extract both data-srcset and srcset independently',
  );
  assert.ok(
    storyImg.includes('activeUriRef') && storyImg.includes('capturedUri !== activeUriRef.current'),
    'NewsStoryImage must ignore stale onLoad/onError callbacks from prior candidates',
  );
  assert.ok(
    notesHub.includes('if (!mountedRef.current) return;'),
    'NotesHub must guard async clipboard completion against unmount',
  );
  assert.ok(
    useAsync.includes('writeRevRef'),
    'useAsyncStorage must prevent a pending initial read from overwriting a newer setValue/removeValue',
  );
  assert.ok(
    releaseWorkflow.includes('sdkmanager --channel=3') &&
      releaseWorkflow.includes('android sdk install --canary'),
    'The consolidated Android release workflow must support both the android CLI and sdkmanager fallback',
  );
});

void test('1.0.8 — seventh-pass functional regressions: online-translate HTTP 5xx retry, loose XML self-closing tags, Atom category, and Web Worker VM execution', async () => {
  // 1. online-translate retries HTTP 503 rather than failing on res.json() HTML parse error
  const originalFetch = globalThis.fetch;
  let gtxAttempts = 0;
  try {
    globalThis.fetch = async () => {
      gtxAttempts += 1;
      if (gtxAttempts === 1) {
        return new Response('<html>Service Unavailable</html>', {
          status: 503,
          headers: { 'Content-Type': 'text/html' },
        });
      }
      return new Response(JSON.stringify([[['خبر فضایی', 'Space news']]]), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const translated = await translateSingleOnline('Space news');
    assert.equal(translated, 'خبر فضایی');
    assert.equal(
      gtxAttempts,
      2,
      'googleGtxTranslate must throw HttpError(503) so withBoundedRetry retries',
    );
  } finally {
    globalThis.fetch = originalFetch;
  }

  // 2. feed.ts parses loose XML with self-closing <link/> before <link>text</link> & atom:category relevance
  const ytSource = {
    name: 'Creator Feed',
    site: 'https://example.com',
    urls: ['https://example.com/feed.xml'],
    desk: 'youtube' as const,
    official: false,
    relevance: true,
  };
  const malformedLooseXml = `
    <rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
      <channel>
        <item>
          <title>Creator Studio <unclosed</title>
          <link rel="enclosure" href="https://example.com/cover.jpg" />
          <link>https://example.com/articles/creator-studio</link>
          <atom:category term="YouTube" />
          <pubDate>Thu, 03 Dec 2026 10:00:00 EST</pubDate>
          <description>Studio workflow breakdown.</description>
        </item>
      </channel>
    </rss>
  `;
  const looseStories = parseFeed(malformedLooseXml, ytSource);
  assert.equal(looseStories.length, 1);
  assert.equal(looseStories[0]?.url, 'https://example.com/articles/creator-studio');
  assert.ok(looseStories[0]?.date !== null);

  // 3. feed-worker.ts WORKER_SOURCE evaluates in VM without syntax errors and handles self-closing tags + EST dates + control chars
  const posted: Array<{ ok?: boolean; stories?: Array<{ url?: string; date?: number | null }> }> =
    [];
  const selfMock: {
    onmessage: ((ev: { data: unknown }) => Promise<void>) | null;
    postMessage: (msg: {
      ok?: boolean;
      stories?: Array<{ url?: string; date?: number | null }>;
    }) => void;
  } = {
    onmessage: null,
    postMessage: (msg) => {
      posted.push(msg);
    },
  };
  const sandbox = {
    self: selfMock,
    URL,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Math,
    Date,
    RegExp,
    Error,
    Promise,
    JSON,
    setTimeout,
    clearTimeout,
  };
  vm.runInNewContext(WORKER_SOURCE_TEMPLATE, sandbox);
  assert.equal(typeof selfMock.onmessage, 'function');

  const workerXml =
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><item>' +
    '<title>Creator Update\u0007</title>' +
    '<link rel="enclosure" href="https://example.com/media.mp3" />' +
    '<link>https://example.com/articles/worker-test</link>' +
    '<atom:category term="youtube" />' +
    '<pubDate>Thu, 03 Dec 2026 10:00:00 EST</pubDate>' +
    '<description>Video upload schedule\u0008 notes.</description>' +
    '</item></channel></rss>';

  await selfMock.onmessage?.({
    data: {
      type: 'parse',
      id: 42,
      raw: workerXml,
      source: { name: ytSource.name, site: ytSource.site, official: false, relevance: true },
      maxEntries: 50,
    },
  });
  assert.equal(posted.length, 1);
  assert.equal(posted[0]?.ok, true);
  const workerStories = posted[0]?.stories;
  assert.ok(Array.isArray(workerStories));
  assert.equal(workerStories.length, 1);
  assert.equal(workerStories[0]?.url, 'https://example.com/articles/worker-test');
  assert.equal(workerStories[0]?.date, Date.UTC(2026, 11, 3, 15, 0, 0));
});

void test('1.0.8 — seventh-pass structural regressions: keyed recycling wrappers, async search hydration, monotonic player keys, unmount & legacy corruption guards', async () => {
  const [
    videoCard,
    newsCard,
    articleModal,
    annotationEditor,
    playerModal,
    ytSearch,
    library,
    newsStore,
    projectPicker,
    webEmbed,
    installPrompt,
    storyImg,
  ] = await Promise.all([
    readFile(new URL('../components/scout/VideoCard.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/NewsCard.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/ArticleReaderModal.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/AnnotationEditor.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/VideoPlayerModal.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/(tabs)/youtube-search.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/(tabs)/library.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/news-store.ts', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/ProjectPickerModal.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/YouTubeEmbed.web.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/InstallPrompt.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/NewsStoryImage.tsx', import.meta.url), 'utf8'),
  ]);

  assert.ok(
    videoCard.includes('<VideoCardInner') && videoCard.includes('key={video.id}'),
    'VideoCard must reset state per recycled cell via key',
  );
  assert.ok(
    newsCard.includes('<NewsCardInner key={props.story.id}'),
    'NewsCard must reset state per recycled cell via key',
  );
  assert.ok(
    articleModal.includes('<ArticleReaderModalInner key={story.id}'),
    'ArticleReaderModal must key inner view by story.id',
  );
  assert.ok(
    annotationEditor.includes('committingRef'),
    'AnnotationEditor must guard against double commit from blur + submit',
  );
  assert.ok(
    playerModal.includes('fitModeRef') && playerModal.includes('nextCmdKey'),
    'VideoPlayerModal must use monotonic keys and restore fitMode',
  );
  assert.ok(
    ytSearch.includes('const hydratedOptions = { ...defaultOptions, ...lastSearch.options }'),
    'YouTube Search async hydration must populate pagination refs',
  );
  assert.ok(
    library.includes('copiedProjectTimerRef') && library.includes('mountedRef.current'),
    'Library must clean up timers and guard async state updates',
  );
  assert.ok(
    newsStore.includes('Legacy feed migration skipped'),
    'news-store must isolate corrupt legacy cache blobs',
  );
  assert.ok(
    projectPicker.includes("setNewName('')"),
    'ProjectPickerModal must clear draft project name on close',
  );
  assert.ok(
    webEmbed.includes('signalReadyOnce'),
    'Web YouTubeEmbed must handle handshake and state-change readiness safely',
  );
  assert.ok(
    installPrompt.includes('window.self !== window.top') && installPrompt.includes('try {'),
    'InstallPrompt must safely check iframe ancestry',
  );
  assert.ok(
    /useEffect\(\(\)\s*=>\s*\{[\s\S]*?ensureResolvedPhotosHydrated\(\);[\s\S]*?\},\s*\[/.test(
      storyImg,
    ),
    'NewsStoryImage must trigger hydration inside useEffect instead of render',
  );
});

void test('1.0.8 — eighth-pass final audit regressions: Kotlin loose link/self-closing/category parity, serialized getMetaValueStrict, translation generation fencing, and NewsDesk unmount guard', async () => {
  const [kotlinParser, dbNative, translation, newsDesk] = await Promise.all([
    readFile(
      new URL(
        '../modules/scout-translation/android/src/main/java/me/bilt/scout/translation/ScoutFeedParserCore.kt',
        import.meta.url,
      ),
      'utf8',
    ),
    readFile(new URL('../lib/scout/db.native.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/translation.ts', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/NewsDesk.tsx', import.meta.url), 'utf8'),
  ]);

  assert.ok(
    kotlinParser.includes('NON_ARTICLE_REL_RE') &&
      kotlinParser.includes('LOOSE_LINK_TAG_RE') &&
      kotlinParser.includes('/(?!>)'),
    'ScoutFeedParserCore must skip non-article link relations and avoid swallowing self-closing tags in loose XML mode',
  );
  assert.ok(
    kotlinParser.includes('qName == "atom:category"'),
    'ScoutFeedParserCore pull parser must include atom:category tags',
  );

  const metaStrictIdx = dbNative.indexOf('export async function getMetaValueStrict');
  const metaBody = dbNative.slice(
    metaStrictIdx,
    dbNative.indexOf('export async function getMetaValue(', metaStrictIdx),
  );
  assert.ok(
    metaStrictIdx >= 0 && metaBody.includes('enqueueLibraryWrite('),
    'getMetaValueStrict must serialize through enqueueLibraryWrite',
  );

  const storyIdx = translation.indexOf('export function translateStory');
  const videoIdx = translation.indexOf('export function translateVideo');
  const articleIdx = translation.indexOf('export function translateArticleText');
  const storyBody = translation.slice(storyIdx, videoIdx);
  const videoBody = translation.slice(videoIdx, articleIdx);
  const articleBody = translation.slice(articleIdx);
  assert.ok(
    storyBody.includes('const startGen = cacheGeneration;') &&
      storyBody.includes('startGen === cacheGeneration'),
    'translateStory must key jobs and fence cache writes by cacheGeneration',
  );
  assert.ok(
    videoBody.includes('const startGen = cacheGeneration;') &&
      videoBody.includes('startGen === cacheGeneration') &&
      videoBody.includes('recordTranslationError()'),
    'translateVideo must fence cache writes by cacheGeneration and record translation errors',
  );
  assert.ok(
    articleBody.includes('const startGen = cacheGeneration;') &&
      articleBody.includes('startGen === cacheGeneration') &&
      articleBody.includes('recordTranslationError()'),
    'translateArticleText must fence cache reads/writes by cacheGeneration and record translation errors',
  );

  assert.ok(
    newsDesk.includes('mountedRef.current') &&
      newsDesk.includes('addSourceCtrlRef.current?.abort()'),
    'NewsDesk must abort pending custom source probes and guard state updates on unmount',
  );
});

void test('1.0.8 — ninth-pass release-readiness regressions: structured XML link relation parity, non-nested VideoCard pressables, NewsStoryImage transitional pulse, styled +not-found, saved video queue, auth reload gate', async () => {
  const atomFeedWithNonArticleLinks = `
    <feed xmlns="http://www.w3.org/2005/Atom">
      <title>Space Feed</title>
      <entry>
        <title>Orbital Telescope Update</title>
        <link rel="icon" href="https://example.com/favicon.ico" />
        <link rel="stylesheet" href="https://example.com/feed.xsl" />
        <link rel="payment" href="https://example.com/donate" />
        <id>https://example.com/articles/orbital-telescope</id>
        <updated>2026-12-10T12:00:00Z</updated>
        <summary>Deep space calibration milestone reached.</summary>
      </entry>
    </feed>
  `;
  const parsedAtom = parseFeed(atomFeedWithNonArticleLinks, {
    name: 'Space Feed',
    site: 'https://example.com',
    feed: 'https://example.com/atom.xml',
    official: true,
  });
  assert.equal(parsedAtom.length, 1);
  assert.equal(parsedAtom[0]?.url, 'https://example.com/articles/orbital-telescope');

  const [videoCard, storyImg, notFound, ytSearch, playerModal] = await Promise.all([
    readFile(new URL('../components/scout/VideoCard.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/NewsStoryImage.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/+not-found.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/(tabs)/youtube-search.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/VideoPlayerModal.tsx', import.meta.url), 'utf8'),
  ]);

  const thumbPlayStart = videoCard.indexOf('accessibilityLabel={`Play ${video.title}`}');
  const thumbRetryStart = videoCard.indexOf('accessibilityLabel="Reload video thumbnail"');
  assert.ok(thumbPlayStart > 0 && thumbRetryStart > thumbPlayStart);
  assert.ok(
    /<\/Pressable(?:Feedback)?>/.test(videoCard.slice(thumbPlayStart, thumbRetryStart)),
    'VideoCard must close playable thumbnail Pressable before rendering Reload thumbnail Pressable',
  );
  assert.ok(
    storyImg.includes("if (stage !== 'failed' && !uri)"),
    'NewsStoryImage must keep non-terminal empty candidates on DarkPulsePlaceholder rather than flashing Image unavailable',
  );
  assert.ok(
    notFound.includes("edges={['top', 'bottom', 'left', 'right']}") &&
      notFound.includes("router.replace('/')") &&
      notFound.includes('useScoutPalette') &&
      notFound.includes('backgroundColor: p.bg'),
    '+not-found screen must render safe-area themed dark UI with return navigation',
  );
  assert.ok(
    ytSearch.includes('queue={items.length > 0 ? items : savedVideos}'),
    'YouTubeSearchScreen must fall back to savedVideos for player queue before initial search',
  );
  assert.ok(
    playerModal.includes('if (authSucceededRef.current)'),
    'VideoPlayerModal must reload player on auth close only when sign-in actually succeeded',
  );
});

void test('1.0.8 — tenth-pass release audit: Channel API key classification & token isolation, proxied yt placeholder rejection, decoupled queues, TTL maintenance, RTL/UX parity', async () => {
  const originalFetch = globalThis.fetch;
  const releasedTokens: string[] = [];
  let tokenCounter = 0;

  try {
    const requestedUrls: string[] = [];
    const headerKeys: (string | null)[] = [];
    let mode: 'badKey' | 'disabled' | 'quota' | 'ok' = 'badKey';

    const mockFetch: typeof fetch = async (input, init) => {
      const targetUrl =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      requestedUrls.push(targetUrl);
      const headers = new Headers(init?.headers);
      headerKeys.push(headers.get('X-Goog-Api-Key'));

      if (mode === 'badKey') {
        return new Response(
          JSON.stringify({
            error: {
              status: 'INVALID_ARGUMENT',
              message: 'API key not valid. Please pass a valid API key.',
              details: [{ reason: 'API_KEY_INVALID' }],
            },
          }),
          { status: 400, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (mode === 'disabled') {
        return new Response(
          JSON.stringify({
            error: {
              status: 'PERMISSION_DENIED',
              message: 'YouTube Data API v3 has not been used in project before.',
              details: [{ reason: 'accessNotConfigured' }],
            },
          }),
          { status: 403, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (mode === 'quota') {
        return new Response(
          JSON.stringify({
            error: {
              status: 'RESOURCE_EXHAUSTED',
              message: 'Quota exceeded.',
              errors: [{ reason: 'quotaExceeded' }],
            },
          }),
          { status: 403, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ items: [{ id: 'abc' }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };
    globalThis.fetch = mockFetch;

    const fetcher = createChannelFetchJson<string>(
      () => undefined,
      5_000,
      () => `day-token-${++tokenCounter}`,
      (token) => {
        if (token) releasedTokens.push(token);
      },
    );

    const apiUrl =
      'https://www.googleapis.com/youtube/v3/channels?part=snippet&id=UC123&key=AIzaSyTestSecretKey';

    mode = 'badKey';
    await assert.rejects(
      () => fetcher(apiUrl),
      (err: unknown) => invalidKey(err),
      'HTTP 400 API_KEY_INVALID from Channel Analyzer must classify as invalidKey',
    );

    mode = 'disabled';
    await assert.rejects(
      () => fetcher(apiUrl),
      (err: unknown) => invalidKey(err),
      'HTTP 403 accessNotConfigured from Channel Analyzer must classify as invalidKey',
    );

    mode = 'quota';
    await assert.rejects(
      () => fetcher(apiUrl),
      (err: unknown) => !invalidKey(err),
      'HTTP 403 quotaExceeded must not be misclassified as invalidKey',
    );

    mode = 'ok';
    const [ok1, ok2] = await Promise.all([fetcher(apiUrl), fetcher(apiUrl)]);
    assert.deepEqual(ok1, { items: [{ id: 'abc' }] });
    assert.deepEqual(ok2, { items: [{ id: 'abc' }] });

    assert.equal(releasedTokens.length, 5);
    assert.deepEqual(releasedTokens.slice(-2).sort(), ['day-token-4', 'day-token-5']);
    assert.ok(
      requestedUrls.every((u) => !u.includes('key=AIzaSy')),
      'Channel fetch must strip API key from query string',
    );
    assert.ok(
      headerKeys.every((k) => k === 'AIzaSyTestSecretKey'),
      'Channel fetch must send API key in X-Goog-Api-Key header',
    );
  } finally {
    globalThis.fetch = originalFetch;
  }

  assert.equal(
    validateLoadedPhoto(
      'https://images.weserv.nl/?url=https%3A%2F%2Fi.ytimg.com%2Fvi%2Fabc%2Fmaxresdefault.jpg',
      120,
      90,
    ),
    'yt_placeholder',
  );
  assert.equal(validateLoadedPhoto('https://example.com/pixel.gif', 1, 1), 'tiny_pixel');
  assert.equal(validateLoadedPhoto('https://i.ytimg.com/vi/abc/hqdefault.jpg', 480, 360), null);

  const [
    translation,
    storageManager,
    pythonScoutLib,
    pythonScoutScript,
    libraryScreen,
    channelScreen,
    pythonScreen,
    ytSearchScreen,
    radarScreen,
    videoCard,
    videoPlayerModal,
    photoViewer,
    articleReader,
  ] = await Promise.all([
    readFile(new URL('../lib/scout/translation.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/storage-manager.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/python-scout.ts', import.meta.url), 'utf8'),
    readFile(new URL('../tools/youtube-scout/scripts/scout.py', import.meta.url), 'utf8'),
    readFile(new URL('../app/tools-settings.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/channel-analyzer.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/python-scout.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/(tabs)/youtube-search.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/(tabs)/opportunity-radar.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/VideoCard.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/VideoPlayerModal.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/StoryPhotoViewer.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/ArticleReaderModal.tsx', import.meta.url), 'utf8'),
  ]);

  assert.ok(
    translation.includes('queueNativeOperation') &&
      translation.includes('queueOnlineOperation') &&
      translation.includes('createBoundedWorkQueue(MAX_QUEUED_NATIVE_OPS, 1)') &&
      translation.includes('ONLINE_TRANSLATION_CONCURRENCY'),
    'translation.ts must separate serial ML Kit queue from concurrent online queue',
  );
  assert.ok(
    storageManager.includes('lastRadarSearch') &&
      storageManager.includes('lastPythonScout') &&
      storageManager.includes('lastChannelAnalysis'),
    'storage-manager.ts must prune stale radar, python-scout, and channel-analysis sessions after TTL',
  );
  assert.ok(
    pythonScoutLib.includes('isPythonScoutInvalidKey') && pythonScoutScript.includes('"errorCode"'),
    'Python Scout native bridge and Python runner must expose structured errorCode and key invalidation checks',
  );
  assert.ok(
    libraryScreen.includes("if (!k.startsWith('story:') && !k.startsWith('video:')) continue;"),
    'Library totalNotes count must ignore orphaned non-story/non-video keys just like NotesHub',
  );
  assert.ok(
    channelScreen.includes('useConnection') &&
      channelScreen.includes("pathname: '/youtube-search'") &&
      pythonScreen.includes('isPythonScoutInvalidKey') &&
      pythonScreen.includes("{ label: '1h', value: 'hour' }") &&
      ytSearchScreen.includes('setupKey?: string') &&
      radarScreen.includes('loadingRef'),
    'Analyzer, Python Scout, YouTube Search, and Opportunity Radar must share connection state and setupKey CTA routing',
  );
  assert.ok(
    videoCard.includes('faFont.bold') &&
      videoCard.includes('I18nManager.isRTL') &&
      videoCard.includes('displayFa(') &&
      videoPlayerModal.includes('faFont.bold') &&
      videoPlayerModal.includes('I18nManager.isRTL') &&
      videoPlayerModal.includes('displayFa(') &&
      videoPlayerModal.includes('lastSaveTapRef'),
    'VideoCard and VideoPlayerModal must match NewsCard Persian RTL/Vazirmatn typography and debounce Save',
  );
  assert.ok(
    photoViewer.includes('validateLoadedPhoto(activeUri, w, h)') &&
      articleReader.includes('hitSlop={6}'),
    'StoryPhotoViewer must use validateLoadedPhoto and ArticleReaderModal dock icon buttons must specify hitSlop',
  );
});

void test('project auto-save idempotency, UI feedback, concurrency guards, RTL, and theme toggle', async () => {
  const mem = new Map<string, string>();
  const origGet = AsyncStorage.getItem;
  const origSet = AsyncStorage.setItem;
  const origRm = AsyncStorage.removeItem;
  const origKeys = AsyncStorage.getAllKeys;
  const origMGet = AsyncStorage.multiGet;
  const origMSet = AsyncStorage.multiSet;
  const origMRm = AsyncStorage.multiRemove;
  AsyncStorage.getItem = async (k: string) => mem.get(k) ?? null;
  AsyncStorage.setItem = async (k: string, v: string) => {
    mem.set(k, v);
  };
  AsyncStorage.removeItem = async (k: string) => {
    mem.delete(k);
  };
  AsyncStorage.getAllKeys = async () => Array.from(mem.keys());
  AsyncStorage.multiGet = async (ks: readonly string[]) =>
    ks.map((k) => [k, mem.get(k) ?? null] as [string, string | null]);
  AsyncStorage.multiSet = async (pairs: readonly (readonly [string, string])[]) => {
    for (const [k, v] of pairs) mem.set(k, v);
  };
  AsyncStorage.multiRemove = async (ks: readonly string[]) => {
    for (const k of ks) mem.delete(k);
  };

  try {
    const { useSaved } = await import('../lib/scout/news-store');
    const { useResearch } = await import('../lib/scout/research-store');

    const testStory: Story = {
      id: 'story-autosave-1',
      source: 'NASA',
      official: true,
      publisher: 'nasa.gov',
      title: 'Artemis II Mission Timeline',
      url: 'https://www.nasa.gov/artemis-ii',
      date: Date.now(),
      summary: 'Crew capsule readiness update.',
      body: 'Full crew capsule readiness details.',
    };

    await useSaved.getState().load();
    await useSaved.getState().ensureSaved(testStory);
    await useSaved.getState().ensureSaved(testStory);
    assert.equal(
      useSaved.getState().items.filter((s) => s.id === testStory.id).length,
      1,
      'ensureSaved must be idempotent and never unsave on repeated taps',
    );

    const testVideo = {
      id: 'vid-autosave-1',
      title: 'JWST Deep Field Breakdown',
      description: 'Detailed spectrum analysis',
      channel: 'Space Brief',
      stats: [{ label: 'views', count: '120K' }],
    };

    useResearch.getState().ensureSavedVideo(testVideo);
    useResearch.getState().ensureSavedVideo(testVideo);
    assert.equal(
      useResearch.getState().savedVideos.filter((v) => v.id === testVideo.id).length,
      1,
      'ensureSavedVideo must be idempotent even if called twice rapidly',
    );

    const [
      librarySrc,
      toolsSrc,
      notesHubSrc,
      projectPickerSrc,
      newsCardSrc,
      videoCardSrc,
      videoPlayerSrc,
      annotationSrc,
      channelSrc,
      pythonSrc,
      radarSrc,
      ytSearchSrc,
    ] = await Promise.all([
      readFile(new URL('../app/(tabs)/library.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../app/tools-settings.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/library/NotesHub.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/ProjectPickerModal.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/NewsCard.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/VideoCard.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/VideoPlayerModal.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/AnnotationEditor.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../app/channel-analyzer.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../app/python-scout.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../app/(tabs)/opportunity-radar.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../app/(tabs)/youtube-search.tsx', import.meta.url), 'utf8'),
    ]);

    assert.ok(
      !librarySrc.includes('Alert.alert') &&
        !toolsSrc.includes('Alert.alert') &&
        !notesHubSrc.includes('Alert.alert'),
      'Library, Tools & Settings, and NotesHub must use inline ErrorBanner instead of Alert.alert (no-op on Web)',
    );
    assert.ok(
      librarySrc.includes('packError') &&
        toolsSrc.includes('savedActionError') &&
        toolsSrc.includes('Backdrop theme') &&
        toolsSrc.includes('Obsidian (AMOLED)'),
      'Library must separate packError from successText, and Tools & Settings must surface clipboard errors and expose themeMode toggle',
    );
    assert.ok(
      projectPickerSrc.includes('ensureSaved') &&
        projectPickerSrc.includes('ensureSavedVideo') &&
        newsCardSrc.includes('story={story}') &&
        videoCardSrc.includes('video={video}') &&
        videoPlayerSrc.includes('video={video}'),
      'ProjectPickerModal must auto-save linked stories/videos passed from NewsCard, VideoCard, and VideoPlayerModal',
    );
    assert.ok(
      channelSrc.includes('runSeqRef') && pythonSrc.includes('runningRef'),
      'Channel Analyzer and Python Scout must guard async runs synchronously across await getKey()',
    );
    assert.ok(
      radarSrc.includes('accessibilityRole="header"') &&
        channelSrc.includes('accessibilityRole="header"') &&
        pythonSrc.includes('accessibilityRole="header"'),
      'Radar, Channel Analyzer, and Python Scout page titles must expose accessibilityRole="header"',
    );
    assert.ok(
      ytSearchSrc.includes('actionLabel="Retry" onAction={handleLoadMore}'),
      'YouTube Search footer must display pagination errors with Retry when items are already loaded',
    );
    assert.ok(
      annotationSrc.includes('hasPersianScript') &&
        projectPickerSrc.includes('hasPersianScript') &&
        notesHubSrc.includes('hasPersianScript(item.title)'),
      'AnnotationEditor, ProjectPickerModal, and NotesHub must support Persian RTL display',
    );
  } finally {
    AsyncStorage.getItem = origGet;
    AsyncStorage.setItem = origSet;
    AsyncStorage.removeItem = origRm;
    AsyncStorage.getAllKeys = origKeys;
    AsyncStorage.multiGet = origMGet;
    AsyncStorage.multiSet = origMSet;
    AsyncStorage.multiRemove = origMRm;
  }
});
