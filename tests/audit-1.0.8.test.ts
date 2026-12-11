import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createArticleReader } from '../lib/scout/article-reader-core';
import { isPrivateOrLocalHostname, isPublicHttpUrl, parseFeedDate, type Story } from '../lib/scout/feed';
import { isAllowedYouTubeAuthNavigationUrl, isAllowedYouTubeAuthOrigin, isAllowedYouTubeEmbedMessageUrl } from '../lib/scout/youtube-auth';
import { request } from '../lib/scout/network';
import { dedupeGalleryUris, imageProxyFallback, photoIdentityKey } from '../lib/scout/photo-quality';
import { protectGlossaryTerms, restoreGlossaryTerms } from '../lib/scout/research-utils';
import { createPhotoSaver, MAX_SAVED_PHOTO_HISTORY } from '../lib/scout/save-photo-core';
import { createAppendOnlyQuarantineStore, createWebSavedStoriesStore, SAVED_QUARANTINE_KEY, SAVED_ROWS_KEY } from '../lib/scout/web-saved-stories';
import { defaultOptions, searchVideos, testKey, type QuotaBucketDelta } from '../lib/scout/youtube';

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
  const ok = await reader.fetchFullArticle(sampleStory, { forceRefresh: true, requirePersist: true });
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
    readFile(new URL('../app/(tabs)/library.tsx', import.meta.url), 'utf8'),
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

  assert.ok(ytSearch.includes('mountedRef'), 'YouTube Search must track mounted state across async getKey');
  assert.ok(ytSearch.includes('loadingMoreRef'), 'YouTube Search must synchronously guard duplicate pagination');

  assert.ok(
    playerModal.includes('reloadPlayer(isPlayingRef.current || signInPrompt)'),
    'VideoPlayerModal must preserve paused playback state when closing auth modal',
  );

  assert.ok(webEmbed.includes("msg.event === 'onError'"), 'Web YouTubeEmbed must forward iframe onError events');
  assert.ok(library.includes('pruneCachedArticles('), 'Library clearCache must also clear unprotected cached articles');
  assert.ok(library.includes('clearMemoryArticleCache()'), 'Library clearCache must clear memory article cache');

  assert.ok(newsStore.includes('waitForPromiseOrAbort'), 'withHostThrottle must be cancellation-aware');
  assert.ok(newsStore.includes('getSourceWriteRevision'), 'news-store must guard concurrent desk refresh vs refreshSource');
  assert.ok(newsStore.includes('storySchema.safeParse'), 'news-store must validate hydrated stories with storySchema');

  assert.ok(network.includes('GOOGLE_OR_YOUTUBE_HOSTS'), 'network.ts must use exact/subdomain hostname matching for Google/YouTube');
  assert.ok(translation.includes('glossarySignatureFor(glossary)'), 'translation.ts must compute fingerprint inside queued execution');

  assert.ok(kotlinParser.includes('sdf.isLenient = false'), 'Kotlin parser must use strict SimpleDateFormat parsing');
  assert.ok(kotlinParser.includes('extractLooseTags(block, listOf("category", "dc:subject"))'), 'Kotlin loose XML parser must check category tags for relevance');
  assert.ok(kotlinParser.includes('extractLooseCategoryTerms(block)'), 'Kotlin loose XML parser must also check Atom category term/label attributes');

  assert.ok(checkFeeds.includes('isGoogleOrYouTubeUrl(url)'), 'check-feeds.mjs must scope SOCS cookie to Google/YouTube hosts');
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
  assert.equal(legacyRemoved, false, 'legacy entry must NOT be deleted when durable migration write fails');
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

  assert.ok(articleModal.includes('modeIntentRef'), 'ArticleReaderModal must respect newer EN mode selection while translation is in flight');
  assert.ok(articleModal.includes('articleUrl={story.url}'), 'ArticleReaderModal hero image must pass articleUrl for OG-image recovery');
  assert.ok(ytSearch.includes('activeDateAnchorRef'), 'YouTube Search pagination must reuse page-1 dateAnchor');
  assert.ok(diagnostics.includes('mountedRef'), 'DiagnosticsCard must guard async state updates against unmount');
  assert.ok(newsStore.includes('expectedSourceRevisions'), 'scheduleIncrementalDeskPersist must check per-source write revisions');
  assert.ok(imageRecovery.includes('decodeHTML('), 'image-recovery must HTML-decode OG/Twitter image URLs');
  assert.ok(imageRecovery.includes('recoveryGeneration'), 'image-recovery must prevent stale non-forced fetches from overwriting newer forceRefresh cache');
  assert.ok(translation.includes('JSON.stringify(glossary.map'), 'translation glossary signature must avoid delimiter collisions');
  assert.ok(feedWorker.includes('addFromSrcset'), 'Web Worker feed parser must extract srcset/data-srcset candidates');
  assert.ok(dbNative.includes('enqueueLibraryWrite(async () => {'), 'readDeskSnapshotsStrict must serialize with the SQLite write fence');
  assert.ok(kotlinModule.includes('ArrayBlockingQueue(24)'), 'ScoutFeedParserModule must use a bounded work queue');
  assert.ok(pkgJson.includes('tests/audit-1.0.8.test.ts'), 'package.json test script must include tests/audit-1.0.8.test.ts');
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

  const restored = restoreGlossaryTerms(['Launch __GLOSSARY_0__ now'], [
    { token: '__GLOSSARY_0__', target: 'Price $& and $1' },
  ]);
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

  assert.ok(newsStore.includes('workingChanged[desk]?.add(sourceName)'), 'refreshSource must record changed sources during an active desk refresh');
  assert.ok(imageRecovery.includes('globalGeneration += 1'), 'clearRecoveryCache() must advance globalGeneration to invalidate in-flight requests');
  assert.ok(youtube.includes("if (signal?.aborted) throw new Error('Aborted');\n\n  const hits"), 'searchVideos must abort before returning/caching un-enriched results');
  assert.ok(dbWeb.includes('enqueueWrite(CRASH_LOGS_KEY, () => AsyncStorage.removeItem(CRASH_LOGS_KEY))'), 'clearCrashLogs must serialize with appendCrashLog');
  assert.ok(ytSearch.includes('options.count !== defaultOptions.count'), 'activeFilterCount must include results count changes');
  assert.ok(kotlinModule.includes('raw.length > ScoutFeedParserCore.MAX_RAW_LENGTH'), 'ScoutFeedParserModule must reject oversized feeds before queuing');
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
  assert.deepEqual(
    restoreGlossaryTerms(protectedCollision.parts, protectedCollision.tokens),
    ['Literal XGLOSS0X stays intact while استارشیپ launches.'],
  );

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
      dbNative.indexOf('enqueueLibraryWrite', dbNative.indexOf('readAllResearchSectionsStrict')) > 0,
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
    youtubeTs.indexOf('if (signal?.aborted)') < youtubeTs.indexOf('const cached = cache.get(cacheId)'),
    'searchVideos must honor an already-aborted signal before returning cached pages',
  );
});

void test('1.0.8 — sixth-pass regressions: dual srcset extraction, NewsStoryImage activeUri guard, NotesHub unmount guard, useAsyncStorage write revision, Android SDK fallback', async () => {
  const [feedWorker, storyImg, notesHub, useAsync, relPrimary, relFallback] = await Promise.all([
    readFile(new URL('../lib/scout/feed-worker.ts', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/NewsStoryImage.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/library/NotesHub.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../hooks/useAsyncStorage.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../.github/workflows/android-release-primary.yml', import.meta.url), 'utf8'),
    readFile(new URL('../.github/workflows/android-release.yml', import.meta.url), 'utf8'),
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
    relPrimary.includes('sdkmanager --channel=3') && relFallback.includes('sdkmanager --channel=3'),
    'Android release workflows must fall back to sdkmanager when the android CLI is absent',
  );
});


function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

void test('1.0.7 regression — a delayed article cache hydration cannot replace a newer forced refresh', async () => {
  const delayedRow = deferred<{
    storyId: string;
    title: string;
    url: string;
    paragraphsJson: string;
    fetchedAt: number;
  } | null>();
  let persistedParagraphsJson = '[]';
  const reader = createArticleReader({
    readCachedArticle: () => delayedRow.promise,
    writeCachedArticle: async (row) => {
      persistedParagraphsJson = row.paragraphsJson;
    },
    fetchArticleHtml: async () =>
      '<html><body><article><p>Fresh article paragraph one is long enough to pass extraction checks and remain readable.</p><p>Fresh article paragraph two confirms the newly fetched article replaces the older cached contents.</p></article></body></html>',
  });

  const olderRequest = reader.fetchFullArticle(sampleStory);
  const refreshed = await reader.fetchFullArticle(sampleStory, { forceRefresh: true });
  assert.match(refreshed.paragraphs.join(' '), /Fresh article paragraph one/);

  delayedRow.resolve({
    storyId: sampleStory.id,
    title: 'Stale cached article',
    url: sampleStory.url,
    paragraphsJson: JSON.stringify(['STALE CACHE CONTENT']),
    fetchedAt: Date.now() - 60_000,
  });
  await olderRequest;

  assert.match(
    reader.getMemoryCachedArticle(sampleStory.id)?.paragraphs.join(' ') ?? '',
    /Fresh article paragraph one/,
    'late cache hydration must not replace the fresh in-memory article',
  );
  assert.match(
    JSON.parse(persistedParagraphsJson).join(' '),
    /Fresh article paragraph one/,
    'late cache hydration must not change the newer persistent article',
  );
});

void test('1.0.7 regression — a delayed legacy cache migration cannot overwrite a forced-refresh record or delete its legacy source', async () => {
  const legacyRead = deferred<string | null>();
  const legacyStarted = deferred<void>();
  let persistedParagraphsJson = '[]';
  let legacyRemoved = false;
  const legacyPayload = JSON.stringify({
    title: 'Stale legacy article',
    url: sampleStory.url,
    paragraphs: ['STALE LEGACY CONTENT'],
    fetchedAt: Date.now() - 120_000,
  });
  const reader = createArticleReader({
    readCachedArticle: async () => null,
    readLegacyArticle: async () => {
      legacyStarted.resolve();
      return legacyRead.promise;
    },
    writeCachedArticle: async (row) => {
      persistedParagraphsJson = row.paragraphsJson;
    },
    removeLegacyArticle: async () => {
      legacyRemoved = true;
    },
    fetchArticleHtml: async () =>
      '<html><body><article><p>Fresh article paragraph one is long enough to pass extraction checks and remain readable.</p><p>Fresh article paragraph two confirms the newly fetched article replaces the older cached contents.</p></article></body></html>',
  });

  const olderRequest = reader.fetchFullArticle(sampleStory);
  await legacyStarted.promise;
  const refreshed = await reader.fetchFullArticle(sampleStory, { forceRefresh: true });
  assert.match(refreshed.paragraphs.join(' '), /Fresh article paragraph one/);

  legacyRead.resolve(legacyPayload);
  await olderRequest;

  assert.match(
    JSON.parse(persistedParagraphsJson).join(' '),
    /Fresh article paragraph one/,
    'late legacy migration must not overwrite the forced-refresh database record',
  );
  assert.equal(legacyRemoved, false, 'a stale migration must not remove its legacy source');
});

void test('1.0.7 regression — distinct Saved Stories corruption events remain independently recoverable', async () => {
  const data = new Map<string, string>();
  const storage = {
    getAllKeys: async () => Array.from(data.keys()),
    getItem: async (key: string) => data.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      data.set(key, value);
    },
  };
  let tail = Promise.resolve();
  const serial = <T>(task: () => Promise<T>): Promise<T> => {
    const next = tail.then(task, task);
    tail = next.then(() => undefined, () => undefined);
    return next;
  };
  const store = createWebSavedStoriesStore(storage, serial);

  data.set(SAVED_ROWS_KEY, '{broken:first');
  await assert.rejects(() => store.upsertSavedStory('one', '{"id":"one"}'));
  const firstQuarantine = data.get(SAVED_QUARANTINE_KEY);
  assert.ok(firstQuarantine);

  data.set(SAVED_ROWS_KEY, '{"not":"an array"}');
  await assert.rejects(() => store.upsertSavedStory('two', '{"id":"two"}'));
  const quarantinedRaw = Array.from(data.entries())
    .filter(([key]) => key === SAVED_QUARANTINE_KEY || key.startsWith(`${SAVED_QUARANTINE_KEY}:`))
    .map(([, raw]) => raw);
  assert.deepEqual(
    quarantinedRaw.sort(),
    ['{broken:first', '{"not":"an array"}'].sort(),
    'a later corruption event must append instead of destroying the first raw payload',
  );
  assert.equal(data.get(SAVED_QUARANTINE_KEY), firstQuarantine, 'the first quarantine record must remain unchanged');
});

void test('1.0.7 regression — quarantine storage failure prevents malformed Saved Stories from being rewritten', async () => {
  const original = JSON.stringify([
    { id: 'valid', storyJson: '{"id":"valid"}', savedAt: 1 },
    { malformed: true },
  ]);
  const data = new Map<string, string>([[SAVED_ROWS_KEY, original]]);
  const storage = {
    getAllKeys: async () => Array.from(data.keys()),
    getItem: async (key: string) => data.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      if (key === SAVED_QUARANTINE_KEY) throw new Error('quota exceeded');
      data.set(key, value);
    },
  };
  const store = createWebSavedStoriesStore(storage);

  await assert.rejects(() => store.upsertSavedStory('new', '{"id":"new"}'), /quarantine/i);
  assert.equal(data.get(SAVED_ROWS_KEY), original, 'failed quarantine must leave the original corrupt payload untouched');
});


void test('1.0.7 regression — force-refresh failure does not destroy an offline cache hit', async () => {
  const cachedRow = {
    storyId: sampleStory.id,
    title: 'Offline cached article',
    url: sampleStory.url,
    paragraphsJson: JSON.stringify(['Offline cached paragraph one.', 'Offline cached paragraph two.']),
    fetchedAt: Date.now() - 10_000,
  };
  const reader = createArticleReader({
    readCachedArticle: async () => cachedRow,
    writeCachedArticle: async () => undefined,
    fetchArticleHtml: async () => { throw new Error('offline'); },
  });

  const before = await reader.getCachedArticle(sampleStory.id);
  assert.equal(before?.title, 'Offline cached article');
  await assert.rejects(
    () => reader.fetchFullArticle(sampleStory, { forceRefresh: true }),
    /offline/,
  );
  const after = await reader.fetchFullArticle(sampleStory);
  assert.equal(after.title, 'Offline cached article');
  assert.deepEqual(after.paragraphs, cachedRow.paragraphsJson ? JSON.parse(cachedRow.paragraphsJson) : []);
});

void test('1.0.7 regression — concurrent readers can share a valid cache snapshot without issuing network requests', async () => {
  let reads = 0;
  let networkCalls = 0;
  const row = {
    storyId: sampleStory.id,
    title: 'Shared cached article',
    url: sampleStory.url,
    paragraphsJson: JSON.stringify(['Shared paragraph one.', 'Shared paragraph two.']),
    fetchedAt: Date.now(),
  };
  const reader = createArticleReader({
    readCachedArticle: async () => {
      reads += 1;
      await Promise.resolve();
      return row;
    },
    writeCachedArticle: async () => undefined,
    fetchArticleHtml: async () => {
      networkCalls += 1;
      throw new Error('must not fetch');
    },
  });
  const results = await Promise.all([
    reader.fetchFullArticle(sampleStory),
    reader.fetchFullArticle(sampleStory),
  ]);
  assert.equal(results.length, 2);
  assert.ok(results.every((result) => result.title === 'Shared cached article'));
  assert.equal(networkCalls, 0);
});

void test('1.0.7 regression — cancellation during a delayed cache read aborts without starting a network request', async () => {
  const read = deferred<typeof sampleStory extends never ? never : {
    storyId: string; title: string; url: string; paragraphsJson: string; fetchedAt: number;
  } | null>();
  let networkCalls = 0;
  const controller = new AbortController();
  const reader = createArticleReader({
    readCachedArticle: () => read.promise,
    writeCachedArticle: async () => undefined,
    fetchArticleHtml: async () => {
      networkCalls += 1;
      return '';
    },
  });
  const pending = reader.fetchFullArticle(sampleStory, { signal: controller.signal });
  controller.abort();
  read.resolve({
    storyId: sampleStory.id,
    title: 'Cancelled cache read',
    url: sampleStory.url,
    paragraphsJson: JSON.stringify(['Cancelled content']),
    fetchedAt: Date.now(),
  });
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(networkCalls, 0);
});

void test('1.0.7 regression — replaceSavedStories refuses to overwrite a malformed payload without quarantine', async () => {
  const raw = '{preserve me';
  const data = new Map<string, string>([[SAVED_ROWS_KEY, raw]]);
  const storage = {
    getAllKeys: async () => Array.from(data.keys()),
    getItem: async (key: string) => data.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      data.set(key, value);
    },
  };
  const store = createWebSavedStoriesStore(storage);
  await assert.rejects(() => store.replaceSavedStories([]), /malformed JSON/i);
  assert.equal(data.get(SAVED_ROWS_KEY), raw);
  assert.equal(data.get(SAVED_QUARANTINE_KEY), raw);
});

void test('1.0.7 regression — quarantine retention limit aborts without deleting earlier recoverable payloads', async () => {
  const initial: Record<string, string> = { [SAVED_ROWS_KEY]: '{new-corruption' };
  for (let i = 0; i < 25; i += 1) {
    initial[`${SAVED_QUARANTINE_KEY}:${i}`] = `preserved-${i}`;
  }
  const data = new Map<string, string>(Object.entries(initial));
  const storage = {
    getAllKeys: async () => Array.from(data.keys()),
    getItem: async (key: string) => data.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      data.set(key, value);
    },
  };
  const store = createWebSavedStoriesStore(storage);
  await assert.rejects(() => store.upsertSavedStory('new', '{}'), /retention limit/i);
  assert.equal(data.get(SAVED_ROWS_KEY), '{new-corruption');
  for (let i = 0; i < 25; i += 1) {
    assert.equal(data.get(`${SAVED_QUARANTINE_KEY}:${i}`), `preserved-${i}`);
  }
});

void test('1.0.7 regression — concurrent quarantine operations preserve both distinct raw payloads', async () => {
  const payloads = ['{corruption-one', '{corruption-two'];
  let readCount = 0;
  const data = new Map<string, string>();
  const storage = {
    getAllKeys: async () => Array.from(data.keys()),
    getItem: async (key: string) => {
      if (key === SAVED_ROWS_KEY) {
        const payload = payloads[Math.min(readCount, payloads.length - 1)];
        readCount += 1;
        return payload;
      }
      return data.get(key) ?? null;
    },
    setItem: async (key: string, value: string) => {
      await Promise.resolve();
      data.set(key, value);
    },
  };
  const store = createWebSavedStoriesStore(storage);
  await Promise.all([store.readEntriesStrict(), store.readEntriesStrict()]);
  const preserved = Array.from(data.entries())
    .filter(([key]) => key === SAVED_QUARANTINE_KEY || key.startsWith(`${SAVED_QUARANTINE_KEY}:`))
    .map(([, value]) => value)
    .sort();
  assert.deepEqual(preserved, payloads.slice().sort());
});


void test('1.0.7 security regression — public URL validation rejects credentials and non-public IP encodings', () => {
  const blocked = [
    'http://user:pass@example.com/feed.xml',
    'http://127.0.0.1/feed.xml',
    'http://127.1/feed.xml',
    'http://2130706433/feed.xml',
    'http://0x7f000001/feed.xml',
    'http://0177.0.0.1/feed.xml',
    'http://169.254.169.254/latest/meta-data/',
    'http://192.168.1.1./admin',
    'http://[::1]/feed.xml',
    'http://[::ffff:7f00:1]/feed.xml',
    'http://[::7f00:1]/feed.xml',
    'http://[fc00::1]/feed.xml',
    'http://[fd12:3456::1]/feed.xml',
    'http://[fe80::1]/feed.xml',
    'http://[ff02::1]/feed.xml',
    'http://localhost./feed.xml',
  ];
  for (const url of blocked) {
    assert.equal(isPublicHttpUrl(url), false, `must reject non-public URL: ${url}`);
  }
  for (const host of ['127.1', '2130706433', '0x7f000001', '0177.0.0.1', '999.1.1.1', '8.8.8']) {
    assert.equal(isPrivateOrLocalHostname(host), true, `must reject noncanonical IP host: ${host}`);
  }
  assert.equal(isPrivateOrLocalHostname('8.8.8.8'), false);
  assert.equal(isPrivateOrLocalHostname('1.1.1.1'), false);
  assert.equal(isPublicHttpUrl('https://images-assets.nasa.gov/image/test.jpg'), true);
  assert.equal(imageProxyFallback('http://[::7f00:1]/private.jpg'), null);
  assert.equal(imageProxyFallback('http://2130706433/private.jpg'), null);
});


void test('1.0.7 security regression — YouTube WebView allowlists reject credentials and nonstandard ports', () => {
  assert.equal(isAllowedYouTubeAuthNavigationUrl('https://www.youtube.com/signin'), true);
  assert.equal(isAllowedYouTubeAuthNavigationUrl('https://user:pass@www.youtube.com/signin'), false);
  assert.equal(isAllowedYouTubeAuthNavigationUrl('https://www.youtube.com:8443/signin'), false);
  assert.equal(isAllowedYouTubeEmbedMessageUrl('https://m.youtube.com/watch?v=abc123'), true);
  assert.equal(isAllowedYouTubeEmbedMessageUrl('https://attacker@youtube.com/watch?v=abc123'), false);
  assert.equal(isAllowedYouTubeEmbedMessageUrl('https://youtube.com:9443/watch?v=abc123'), false);
  assert.equal(isAllowedYouTubeAuthOrigin('https://www.youtube.com'), true);
  assert.equal(isAllowedYouTubeAuthOrigin('https://www.youtube.com:8443'), false);
});


void test('1.0.7 security regression — network requests reject redirects before following them', async () => {
  const originalFetch = globalThis.fetch;
  let redirectMode: RequestRedirect | undefined;
  try {
    globalThis.fetch = async (_input, init) => {
      redirectMode = init?.redirect;
      return new Response('safe response', { status: 200 });
    };
    const body = await request(
      'https://example.test/feed.xml',
      async (response) => response.text(),
      { redirect: 'follow' },
      1000,
    );
    assert.equal(body, 'safe response');
    assert.equal(redirectMode, 'error');
  } finally {
    globalThis.fetch = originalFetch;
  }
});


void test('1.0.7 regression — generic feed quarantine appends, deduplicates retries, and refuses retention overflow', async () => {
  const values = new Map<string, string>();
  const adapter = {
    getAllKeys: async () => Array.from(values.keys()),
    getItem: async (key: string) => values.get(key) ?? null,
    setItem: async (key: string, value: string) => {
      values.set(key, value);
    },
  };
  const quarantine = createAppendOnlyQuarantineStore(adapter, 'scout:test:feed-quarantine', {
    maxRecords: 2,
    maxBytes: 1024,
  });

  const first = await quarantine.preserveRaw('{feed-corruption-one');
  const second = await quarantine.preserveRaw('{feed-corruption-two');
  const duplicate = await quarantine.preserveRaw('{feed-corruption-one');
  const overflow = await quarantine.preserveRaw('{feed-corruption-three');

  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  assert.deepEqual(duplicate, first, 'retrying the same corrupt payload must be idempotent');
  assert.equal(overflow.ok, false, 'retention overflow must abort instead of deleting older evidence');
  assert.equal(values.get(first.ok ? first.key : ''), '{feed-corruption-one');
  assert.equal(values.get(second.ok ? second.key : ''), '{feed-corruption-two');
  assert.equal(values.size, 2);
});

void test('1.0.7 regression — feed quarantine write failure is surfaced without overwriting existing evidence', async () => {
  const values = new Map<string, string>([['scout:test:feed-quarantine', '{first-feed-corruption']]);
  const adapter = {
    getAllKeys: async () => Array.from(values.keys()),
    getItem: async (key: string) => values.get(key) ?? null,
    setItem: async () => { throw new Error('quota exceeded'); },
  };
  const quarantine = createAppendOnlyQuarantineStore(adapter, 'scout:test:feed-quarantine');
  const result = await quarantine.preserveRaw('{second-feed-corruption');
  assert.equal(result.ok, false);
  assert.equal(values.get('scout:test:feed-quarantine'), '{first-feed-corruption');
});


void test('1.0.7 regression — an article cache read error is not treated as a cache miss or legacy migration trigger', async () => {
  let legacyReads = 0;
  let cacheWrites = 0;
  const reader = createArticleReader({
    readCachedArticle: async () => {
      throw new Error('SQLite read unavailable');
    },
    readLegacyArticle: async () => {
      legacyReads += 1;
      return JSON.stringify({
        title: 'Legacy backup',
        paragraphs: ['Stale legacy data'],
        fetchedAt: Date.now() - 10_000,
        url: sampleStory.url,
      });
    },
    writeCachedArticle: async () => {
      cacheWrites += 1;
    },
    fetchArticleHtml: async () => '',
  });

  await assert.rejects(() => reader.getCachedArticle(sampleStory.id), /SQLite read unavailable/);
  await assert.rejects(() => reader.fetchFullArticle(sampleStory), /SQLite read unavailable/);
  assert.equal(legacyReads, 0, 'a storage read error must not be interpreted as an absent DB row');
  assert.equal(cacheWrites, 0, 'a read failure must not trigger legacy migration or network cache writes');
});

void test('1.0.7 regression — a cache hydration completed before refresh remains a normal cache hit', async () => {
  let networkCalls = 0;
  const reader = createArticleReader({
    readCachedArticle: async () => ({
      storyId: sampleStory.id,
      title: 'Existing cached article',
      url: sampleStory.url,
      paragraphsJson: JSON.stringify(['Existing cache paragraph one.', 'Existing cache paragraph two.']),
      fetchedAt: Date.now() - 5_000,
    }),
    writeCachedArticle: async () => undefined,
    fetchArticleHtml: async () => {
      networkCalls += 1;
      throw new Error('network should not be used for a cache hit');
    },
  });

  const cached = await reader.fetchFullArticle(sampleStory);
  assert.equal(cached.title, 'Existing cached article');
  assert.equal(networkCalls, 0);
});
