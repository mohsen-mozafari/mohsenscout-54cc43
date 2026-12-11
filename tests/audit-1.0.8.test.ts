import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createArticleReader } from '../lib/scout/article-reader-core';
import type { Story } from '../lib/scout/feed';
import { createPhotoSaver, MAX_SAVED_PHOTO_HISTORY } from '../lib/scout/save-photo-core';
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

  assert.ok(checkFeeds.includes('isGoogleOrYouTubeUrl(url)'), 'check-feeds.mjs must scope SOCS cookie to Google/YouTube hosts');
});
