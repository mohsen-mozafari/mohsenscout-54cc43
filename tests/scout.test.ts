import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import {
  DAY,
  discoverFeedUrl,
  httpUrl,
  matches,
  parseFeed,
  parseFeedAsync,
  parseFeedDate,
  rankStories,
} from '../lib/scout/feed';
import { retainDeskCache } from '../lib/scout/feed-cache';
import { formatCount } from '../lib/scout/format-count';
import { fetchAndParseFeed, HttpError, request, TimeoutError } from '../lib/scout/network';
import { sources } from '../lib/scout/sources';
import {
  apiProblem,
  clearVideoCache,
  defaultOptions,
  formatDuration,
  invalidKey,
  mapVideos,
  searchVideos,
  testKey,
  YouTubeQuotaLimitError,
  type QuotaBucketDelta,
} from '../lib/scout/youtube';
import { splitForTranslation, translateFields } from '../lib/scout/translation-text';
import {
  cardPhotoCandidates,
  cardPhotoCandidatesWithProxy,
  clearImageFailures,
  clearResolvedPhotos,
  evictResolvedPhoto,
  expandHighResCandidates,
  exportResolvedPhotos,
  getImageFailureReason,
  getResolvedPhoto,
  hydrateResolvedPhotos,
  isImageRecentlyFailed,
  photoQuality,
  preferPhoto,
  recordImageFailure,
  rememberResolvedPhoto,
  shouldDismissPhoto,
  validateLoadedPhoto,
} from '../lib/scout/photo-quality';
import { PriorityTaskPool, setActiveDesk } from '../lib/scout/scheduler';
import {
  buildDailyBriefing,
  clusterStories,
  clusterStoriesAsync,
  computeViewVelocity,
  extractArticleFromHtml,
  formatProjectMarkdown,
  formatStoryBrief,
  matchingKeywords,
  normalizeCustomFeedInput,
  protectGlossaryTerms,
  restoreGlossaryTerms,
  todayKey,
} from '../lib/scout/research-utils';
import { splitUtf8ByBytes } from '../lib/scout/online-translate';
import { launchYouTube, youtubeThumbnails, youtubeWatchUrl } from '../lib/scout/youtube-links';

const nasa = { name: 'NASA', official: true, site: 'https://example.test/' };
const rss = `<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><item><title>Webb &amp; Hubble</title><link>https://example.test/story?ref=abc%20def&amp;utm_source=feed</link><pubDate>Thu, 03 Dec 2026 10:00:00 GMT</pubDate><description><![CDATA[<p>A summary.</p>]]></description><content:encoded><![CDATA[<p>First paragraph.</p><p>Second paragraph.</p>]]></content:encoded><media:thumbnail url="https://example.test/photo.jpg"/></item><item><title>Missing content</title><link>/short</link><pubDate>Unknown</pubDate></item><item><title>Skip unsafe link</title><link>javascript:alert(1)</link></item></channel></rss>`;

void test('RSS preserves article paragraphs, important URL parameters, dates and optional media', () => {
  const stories = parseFeed(rss, nasa);
  assert.equal(stories.length, 2);
  const [first, second] = stories;
  assert.equal(first.title, 'Webb & Hubble');
  assert.equal(first.url, 'https://example.test/story?ref=abc%20def');
  assert.equal(first.body, 'First paragraph.\n\nSecond paragraph.');
  assert.equal(first.summary, 'A summary.');
  assert.equal(first.image, 'https://example.test/photo.jpg');
  assert.equal(first.official, true);
  assert.equal(first.date, Date.UTC(2026, 11, 3, 10));
  assert.equal(second.date, null);
  assert.equal(second.image, undefined);
  assert.equal(second.summary, '');
});

void test('Atom resolves alternate URLs, paragraph markup and escaped text', () => {
  const [story] = parseFeed(
    `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>YouTube rolls out captions</title><link rel="self" href="/self" /><link rel="alternate" href="/article"/><published>2026-12-01T01:02:03Z</published><content type="xhtml"><div xmlns="http://www.w3.org/1999/xhtml"><p>One</p><p>Two &amp; three</p></div></content></entry></feed>`,
    { ...nasa, relevance: true },
  );
  assert.equal(story.url, 'https://example.test/article');
  assert.equal(story.body, 'One\n\nTwo & three');
});

void test('Atom category term relevance and nested media thumbnails preserve imaged and imageless stories', () => {
  const stories = parseFeed(
    `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/"><entry><title>Creator payout update</title><category term="YouTube" /><link rel="alternate" href="/payout"/><media:content medium="video" url="https://example.test/video.mp4"><media:thumbnail url="https://example.test/thumb.jpg"/></media:content></entry><entry><title>Creator economy insights</title><link rel="alternate" href="/no-image"/></entry></feed>`,
    { ...nasa, relevance: true },
  );
  assert.equal(stories.length, 2);
  assert.equal(stories[0].image, 'https://example.test/thumb.jpg');
  assert.equal(stories[1].image, undefined);
});

void test('invalid XML, HTML and DTD documents are rejected', () => {
  for (const xml of [
    '<rss><channel></rss>',
    '<html>Publisher blocked this.</html>',
    '<!DOCTYPE rss [<!ENTITY a "foo">]><rss><channel>&a;</channel></rss>',
  ])
    assert.throws(() => parseFeed(xml, nasa));
  assert.equal(httpUrl('https://name:pass@example.test'), undefined);
});

void test('news relevance, duplicate selection, publication order and date filters', () => {
  const [first, second] = parseFeed(rss, nasa);
  assert.equal(parseFeed(rss, { ...nasa, relevance: true }).length, 0);
  const dated = {
    ...first,
    title: 'Webb Telescope Reveals Hidden Stars Inside Eagle Nebula',
    date: Date.UTC(2026, 11, 3),
  };
  const duplicate = {
    ...dated,
    id: 'duplicate',
    url: 'https://independent.test/story',
    title: 'Webb Telescope Reveals the Hidden Stars Inside the Eagle Nebula',
    official: false,
    body: '',
    source: 'Independent',
  };
  const newer = { ...second, date: Date.UTC(2026, 11, 4) };
  assert.deepEqual(
    rankStories([duplicate, dated, newer]).map((x) => x.id),
    [newer.id, dated.id],
  );
  const filters = { query: 'webb', publisher: 'NASA', kind: 'official', days: 1, topic: '' };
  assert.equal(matches(dated, filters, undefined, (dated.date ?? 0) + DAY), true);
  assert.equal(matches(dated, filters, undefined, (dated.date ?? 0) + DAY + 1), false);
  assert.equal(matches(second, { ...filters, query: '' }), false);
});

void test('network timeouts abort a request', async (t) => {
  t.mock.method(
    globalThis,
    'fetch',
    (_: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      }),
  );
  await assert.rejects(
    request('https://example.test', (res) => res.text(), {}, 15),
    TimeoutError,
  );
});

void test('YouTube details join by ID without invented counts', () => {
  const ids = ['aBcDeFGhij1', 'aBcDeFGhij2'];
  const [first, second] = mapVideos(
    [...ids, ids[0]].map((id) => ({ id: { videoId: id }, snippet: { title: 'Example' } })),
    [
      { id: ids[1], statistics: { viewCount: '0' }, contentDetails: { duration: 'PT1H3M8S' } },
      { id: ids[0], statistics: { likeCount: '23' } },
    ],
  );
  assert.deepEqual(first.stats, [{ label: 'likes', count: '23' }]);
  assert.deepEqual(second.stats, [{ label: 'views', count: '0' }]);
  assert.equal(second.duration, '1:03:08');
  assert.equal(first.duration, undefined);
  assert.equal(formatDuration('PT15S'), '0:15');
  assert.equal(formatDuration('P0D'), 'LIVE');
});

void test('YouTube calls both endpoints, follows the page token, caches and identifies error classes', async (t) => {
  clearVideoCache();
  const seen: string[] = [];
  const id = 'aBcDeFGhij1';
  t.mock.method(globalThis, 'fetch', (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    );
    assert.equal(url.searchParams.has('key'), false);
    const key = new Headers(init?.headers).get('x-goog-api-key');
    seen.push(`${url.pathname}?${url.searchParams.toString()}`);
    if (key === 'invalid')
      return Promise.resolve(
        Response.json({ error: { details: [{ reason: 'API_KEY_INVALID' }] } }, { status: 400 }),
      );
    if (key === 'quota')
      return Promise.resolve(
        Response.json({ error: { errors: [{ reason: 'quotaExceeded' }] } }, { status: 403 }),
      );
    if (url.pathname.endsWith('/videos'))
      return Promise.resolve(Response.json({ items: [{ id, statistics: { viewCount: '55' } }] }));
    if (url.searchParams.has('pageToken')) return Promise.resolve(Response.json({ items: [] }));
    return Promise.resolve(
      Response.json({
        items: [{ id: { videoId: id }, snippet: { title: 'NASA webcast' } }],
        nextPageToken: 'next-token',
      }),
    );
  });
  const page = await searchVideos('webb', defaultOptions, 'fixture');
  assert.equal(page.items[0].stats[0].count, '55');
  assert.equal(page.next, 'next-token');
  assert.equal(await searchVideos('webb', defaultOptions, 'fixture'), page);
  assert.equal(seen.length, 2);
  assert.deepEqual((await searchVideos('webb', defaultOptions, 'fixture', page.next)).items, []);
  assert.match(seen[2], /pageToken=next-token/);
  await assert.rejects(testKey('invalid'), (error) => invalidKey(error));
  await assert.rejects(
    testKey('quota'),
    (error) => !invalidKey(error) && /quota/i.test(apiProblem(error)),
  );
  assert.match(apiProblem(new HttpError(429)), /rate limiting/);
});

void test('searchVideos skips optional videos.list enrichment when the general quota guard refuses it', async () => {
  clearVideoCache();
  const originalFetch = globalThis.fetch;
  const requested: string[] = [];
  const guarded: string[] = [];
  const charges: Array<{ units: number; buckets: QuotaBucketDelta }> = [];
  globalThis.fetch = async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    requested.push(url);
    if (url.includes('/search?')) {
      return Response.json({
        items: [
          {
            id: { videoId: 'dQw4w9WgXcQ' },
            snippet: {
              title: 'Artemis Launch',
              description: 'NASA mission update',
              channelTitle: 'NASA',
              publishedAt: '2026-12-01T10:00:00Z',
            },
          },
        ],
      });
    }
    throw new Error('videos.list must not run when the quota guard refuses enrichment');
  };

  try {
    const page = await searchVideos(
      'artemis',
      defaultOptions,
      'fixture',
      undefined,
      undefined,
      Date.now(),
      (units, buckets) => charges.push({ units, buckets }),
      (kind) => {
        guarded.push(kind);
        return kind !== 'details';
      },
    );
    assert.equal(page.items.length, 1);
    assert.equal(page.partiallyEnriched, true);
    assert.match(page.enrichmentWarning ?? '', /daily general API quota/i);
    assert.equal(page.items[0]?.stats.length, 0);
    assert.deepEqual(guarded, ['search', 'details']);
    assert.equal(requested.length, 1);
    assert.ok(requested[0]?.includes('/search?'));
    assert.equal(charges.length, 1);
    assert.deepEqual(charges[0], { units: 0, buckets: { searchRequests: 1 } });
  } finally {
    globalThis.fetch = originalFetch;
    clearVideoCache();
  }
});

void test('YouTube API key tests do not send a request after the general quota guard refuses it', async () => {
  const originalFetch = globalThis.fetch;
  let requests = 0;
  let quotaCharges = 0;
  globalThis.fetch = async () => {
    requests += 1;
    return Response.json({ items: [] });
  };
  try {
    await assert.rejects(
      testKey(
        'fixture-key',
        undefined,
        () => {
          quotaCharges += 1;
        },
        () => false,
      ),
      (error) => error instanceof YouTubeQuotaLimitError && /quota/i.test(error.message),
    );
    assert.equal(requests, 0);
    assert.equal(quotaCharges, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

void test('translation chunks preserve paragraph separators and Unicode exactly', () => {
  const text = `Webb observed the nebula. ${'A separate sentence describing the view. '.repeat(35)}\n\n${'🌌'.repeat(400)}\nLast paragraph.`;
  const parts = splitForTranslation(text);
  assert.equal(parts.join(''), text);
  assert.ok(parts.includes('\n\n'));
  assert.ok(parts.every((p) => p.length <= 750 && !/[\uD800-\uDBFF]$/.test(p)));
  assert.equal(splitForTranslation('').join(''), '');
});

void test('all generated launcher layers are PNGs at the canonical dimensions', async () => {
  for (const [name, size] of [
    ['1024', 1024],
    ['foreground', 1024],
    ['monochrome', 1024],
    ['512', 512],
    ['180', 180],
  ] as const) {
    const png = await readFile(new URL(`../public/icons/scout-${name}.png`, import.meta.url));
    assert.equal(png.subarray(1, 4).toString(), 'PNG');
    assert.equal(png.readUInt32BE(16), size);
    assert.equal(png.readUInt32BE(20), size);
  }
});

// Regression: Expo autolinking requires a declared Gradle project version for local modules.
void test('Android translation module declares its Gradle project version', async () => {
  const gradle = await readFile(
    new URL('../modules/scout-translation/android/build.gradle', import.meta.url),
    'utf8',
  );
  assert.match(gradle, /^version\s*=\s*['"]1\.0\.0['"]\s*$/m);
});

void test('YouTube tries the Android app first and falls back to the exact HTTPS watch URL', async () => {
  const id = 'dQw4w9WgXcQ';
  const watch = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
  const app = 'vnd.youtube:dQw4w9WgXcQ';
  const opened: string[] = [];
  await launchYouTube(
    id,
    async (url) => {
      opened.push(url);
    },
    true,
  );
  assert.deepEqual(opened.splice(0), [app]);
  await launchYouTube(
    id,
    async (url) => {
      opened.push(url);
      if (url === app) throw new Error('No app');
    },
    true,
  );
  assert.deepEqual(opened.splice(0), [app, watch]);
  await launchYouTube(
    id,
    async (url) => {
      opened.push(url);
    },
    false,
  );
  assert.deepEqual(opened.splice(0), [watch]);
  await assert.rejects(
    launchYouTube(
      id,
      async () => {
        throw new Error('No handler');
      },
      true,
    ),
    /Copy the link/,
  );
  await assert.rejects(
    launchYouTube(
      'foo&bar',
      async (url) => {
        opened.push(url);
      },
      true,
    ),
    /invalid/i,
  );
  assert.deepEqual(opened, []);
  assert.equal(youtubeWatchUrl(id), watch);
  assert.deepEqual(
    youtubeThumbnails(id).map(({ uri }) => uri.split('/').pop()),
    ['maxresdefault.jpg', 'sddefault.jpg', 'hqdefault.jpg', 'mqdefault.jpg'],
  );
});

void test('feed media picks the highest measured resolution, preserves signed URLs and retains fallbacks and credit', () => {
  const [story] = parseFeed(
    `<rss xmlns:media="http://search.yahoo.com/mrss/"><channel><item>
    <title>Webb observes a nebula</title><link>/webb</link>
    <media:thumbnail url="/thumb.jpg" width="160" height="90" />
    <media:content url="/video.mp4" medium="video" width="4096" />
    <media:content url="/image.jpg?sig=Ab%2BC&amp;utm_source=do-not-strip" type="image/jpeg" width="1800" height="1200" />
    <enclosure url="/backup.jpg" type="image/jpeg" width="900" height="600" />
    <media:credit>NASA &amp; ESA</media:credit>
    <description><![CDATA[<img src="/pixel.png" width="1" height="1"><img src="/small.jpg" srcset="/mid.jpg 640w, /large.jpg?crop=1,2&amp;token=xyz 2400w">]]></description>
  </item></channel></rss>`,
    nasa,
  );
  assert.equal(story.image, 'https://example.test/large.jpg?crop=1,2&token=xyz');
  assert.equal(
    story.imageAlternatives?.[0],
    'https://example.test/image.jpg?sig=Ab%2BC&utm_source=do-not-strip',
  );
  assert.equal(story.imageAlternatives?.[1], 'https://example.test/backup.jpg');
  assert.equal(story.credit, 'NASA & ESA');
});

void test('Atom enclosure beats an unmeasured thumbnail without touching the story link', () => {
  const [story] = parseFeed(
    `<feed xmlns="http://www.w3.org/2005/Atom" xmlns:media="http://search.yahoo.com/mrss/"><entry>
    <title>Space image</title><link rel="enclosure" type="image/webp" href="/original.webp" />
    <link rel="alternate" href="/article"/><media:thumbnail url="/thumbnail.jpg" />
  </entry></feed>`,
    nasa,
  );
  assert.equal(story.url, 'https://example.test/article');
  assert.equal(story.image, 'https://example.test/original.webp');
  assert.deepEqual(story.imageAlternatives, ['https://example.test/thumbnail.jpg']);
});

void test('translation sends one batch for all fields, preserving separators and refusing incomplete results', async () => {
  const source = { title: ' Title ', summary: 'Summary', body: 'Part 1\n\n  Part 2' };
  let calls = 0;
  const result = await translateFields(source, async (parts) => {
    calls++;
    assert.deepEqual(parts, ['Title', 'Summary', 'Part 1', 'Part 2']);
    return ['عنوان', 'خلاصه', 'بخش اول', 'بخش دوم'];
  });
  assert.equal(calls, 1);
  assert.deepEqual(result, { title: ' عنوان ', summary: 'خلاصه', body: 'بخش اول\n\n  بخش دوم' });
  await assert.rejects(() => translateFields(source, async () => ['عنوان']), /whole story/);
  await assert.rejects(
    () => translateFields(source, async () => ['عنوان', '', 'بخش اول', 'بخش دوم']),
    /whole story/,
  );
});

void test('image selection replaces a successful low-resolution load and rejects corrupt dimensions', () => {
  const card = { width: 1080, height: 516 };
  const viewer = { width: 1080, height: 2200 };
  const small = { uri: 'small', width: 320, height: 180 };
  const large = { uri: 'large', width: 1800, height: 1000 };
  const corrupt = { uri: 'corrupt', width: 0, height: 0 };
  assert.ok(photoQuality(small, card, viewer) < 1);
  assert.ok(photoQuality(large, card, viewer) >= 1);
  assert.equal(preferPhoto(undefined, small, card, viewer), small);
  assert.equal(preferPhoto(small, large, card, viewer), large);
  assert.equal(preferPhoto(small, corrupt, card, viewer), small);
  assert.equal(preferPhoto(undefined, corrupt, card, viewer), undefined);
});

void test('photo dismissal accepts a long or fast downward drag, but not horizontal or upward motion', () => {
  assert.equal(shouldDismissPhoto(120, 12, 100), true);
  assert.equal(shouldDismissPhoto(38, 8, 900), true);
  assert.equal(shouldDismissPhoto(23, 4, 1500), false);
  assert.equal(shouldDismissPhoto(70, 130, 900), false);
  assert.equal(shouldDismissPhoto(-120, 0, 900), false);
});

// Regression: release builds must compile only the target device ABI, not every Android ABI.
void test('Android release script builds only the arm64-v8a native architecture', async () => {
  const script = await readFile(new URL('../scripts/android-release.sh', import.meta.url), 'utf8');
  assert.match(script, /\.\/gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a/);
});

void test('Phys.org and WordPress thumbnail URLs expand to high-resolution candidates with original fallback', () => {
  const physThumb = 'https://scx1.b-cdn.net/csz/news/tmb/2026/space-galaxy.jpg';
  const physExpanded = expandHighResCandidates([physThumb]);
  assert.equal(physExpanded[0], 'https://scx2.b-cdn.net/gfx/news/hires/2026/space-galaxy.jpg');
  assert.equal(physExpanded[1], 'https://scx1.b-cdn.net/csz/news/800a/2026/space-galaxy.jpg');
  assert.equal(physExpanded.at(-1), physThumb);

  const wpThumb = 'https://example.test/wp-content/uploads/2026/12/rocket-300x169.jpg';
  const wpExpanded = expandHighResCandidates([wpThumb]);
  assert.equal(wpExpanded[0], 'https://example.test/wp-content/uploads/2026/12/rocket.jpg');
  assert.equal(wpExpanded.at(-1), wpThumb);
});

void test('parseFeed preserves the original Phys.org thumbnail for card and viewer selection', () => {
  const physSource = { name: 'Phys.org', official: false, site: 'https://phys.org/space-news/' };
  const [story] = parseFeed(
    `<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/"><channel><item>
      <title>New exoplanet found</title>
      <link>https://phys.org/news/2026-12-exoplanet.html</link>
      <description>Summary text</description>
      <media:thumbnail url="https://scx1.b-cdn.net/csz/news/tmb/2026/exoplanet.jpg" />
    </item></channel></rss>`,
    physSource,
  );
  assert.equal(story.image, 'https://scx1.b-cdn.net/csz/news/tmb/2026/exoplanet.jpg');
  assert.equal(story.imageAlternatives, undefined);
});

void test('card photos try lighter CDN variants without discarding original addresses', () => {
  const future = 'https://cdn.mos.cms.futurecdn.net/GvJVdhnEsA4svAN6Sj8gyD-1920-80.png';
  assert.deepEqual(cardPhotoCandidates([future]), [
    'https://cdn.mos.cms.futurecdn.net/GvJVdhnEsA4svAN6Sj8gyD-768-80.jpg',
    future,
  ]);
  assert.deepEqual(cardPhotoCandidates([`${future}?token=abc`]), [`${future}?token=abc`]);
  const hires = 'https://scx2.b-cdn.net/gfx/news/hires/2026/illustration-of-mg-b20.jpg';
  assert.equal(
    cardPhotoCandidates([hires])[0],
    'https://scx1.b-cdn.net/csz/news/800a/2026/illustration-of-mg-b20.jpg',
  );
  assert.ok(cardPhotoCandidates([hires]).includes(hires));
});

void test('desk retention keeps up to 350 unique stories on disk and prioritizes enabled sources', () => {
  const [story] = parseFeed(
    '<rss version="2.0"><channel><item><title>Rocket</title><link>https://example.test/rocket</link></item></channel></rss>',
    nasa,
  );
  const enabled = Array.from({ length: 400 }, (_, i) => ({
    ...story,
    id: `active-${i}`,
    url: `https://example.test/rocket-${i}`,
    date: i,
  }));
  const hidden = { ...story, id: 'hidden', url: 'https://example.test/hidden', date: 1000 };
  const cache = retainDeskCache(
    {
      A: { stories: enabled },
      B: { stories: [enabled[399]], problem: 'Offline' },
      Disabled: { stories: [hidden] },
      Removed: { stories: [hidden] },
    },
    new Set(['A', 'B', 'Disabled']),
    new Set(['Disabled']),
  );
  assert.equal(cache.items.length, 350);
  assert.equal(cache.items[0].id, 'active-399');
  assert.equal(cache.items.at(-1)?.id, 'active-50');
  assert.equal(Object.values(cache.snapshots).flatMap((snap) => snap.stories).length, 350);
  assert.equal(cache.snapshots.B.problem, 'Offline');
  assert.equal(cache.snapshots.Removed, undefined);
});

void test('YouTube counts are grouped without losing digits or changing zero', () => {
  assert.equal(formatCount('12345678901234567890'), '12,345,678,901,234,567,890');
  assert.equal(formatCount('0'), '0');
});

void test('custom source normalization handles RSS URLs, YouTube channel URLs, and raw UC IDs', () => {
  const ytFromId = normalizeCustomFeedInput('UC1234567890abcdefghijkl');
  assert.equal(ytFromId.isYouTube, true);
  assert.equal(
    ytFromId.feed,
    'https://www.youtube.com/feeds/videos.xml?channel_id=UC1234567890abcdefghijkl',
  );

  const ytFromUrl = normalizeCustomFeedInput(
    'https://www.youtube.com/channel/UC1234567890abcdefghijkl',
  );
  assert.equal(ytFromUrl.isYouTube, true);
  assert.equal(
    ytFromUrl.feed,
    'https://www.youtube.com/feeds/videos.xml?channel_id=UC1234567890abcdefghijkl',
  );

  const rssFeed = normalizeCustomFeedInput('https://spacenews.com/feed/');
  assert.equal(rssFeed.isYouTube, false);
  assert.equal(rssFeed.feed, 'https://spacenews.com/feed/');
  assert.equal(rssFeed.site, 'https://spacenews.com/');
});

void test('watchlist matching and story brief formatting work with English and Persian content', () => {
  const story = {
    id: 'test-1',
    title: 'Starship reaches orbital velocity',
    summary: 'Flight test completed.',
    body: 'Flight test completed.',
    source: 'NASA',
    publisher: 'NASA',
    official: true,
    url: 'https://example.test/starship',
    date: Date.UTC(2026, 11, 8),
  };
  assert.deepEqual(matchingKeywords(story, ['starship', 'JWST']), ['starship']);
  const brief = formatStoryBrief(story, {
    title: 'استارشیپ به سرعت مداری رسید',
    summary: 'آزمایش پروازی تکمیل شد.',
    body: 'آزمایش پروازی تکمیل شد.',
  });
  assert.match(brief, /Starship reaches orbital velocity/);
  assert.match(brief, /استارشیپ به سرعت مداری رسید/);
  assert.match(brief, /https:\/\/example\.test\/starship/);
});

void test('Custom glossary protects and restores specialized terms around translation', () => {
  const glossary = [
    { id: '1', source: 'Exoplanet', target: 'سیاره فراخورشیدی' },
    { id: '2', source: 'Starship', target: 'استارشیپ' },
  ];
  const { parts, tokens } = protectGlossaryTerms(
    ['New Exoplanet observed while Starship launches.'],
    glossary,
  );
  assert.doesNotMatch(parts[0], /Exoplanet/);
  const restored = restoreGlossaryTerms(parts, tokens);
  assert.equal(restored[0], 'New سیاره فراخورشیدی observed while استارشیپ launches.');
});

void test('Trending radar clusters stories about the same topic across multiple sources', () => {
  const now = Date.UTC(2026, 11, 8, 12);
  const stories = [
    {
      id: '1',
      title: 'James Webb discovers distant exoplanet atmosphere signals',
      summary: 'NASA scientists report new spectroscopy.',
      body: 'Details.',
      source: 'NASA',
      publisher: 'NASA',
      official: true,
      url: 'https://nasa.gov/1',
      date: now,
    },
    {
      id: '2',
      title: 'James Webb telescope reveals distant exoplanet atmosphere data',
      summary: 'ESA astronomers confirm findings.',
      body: 'Details.',
      source: 'ESA',
      publisher: 'ESA',
      official: true,
      url: 'https://esa.int/2',
      date: now - 1000,
    },
    {
      id: '3',
      title: 'Mars rover drills rock sample in Jezero crater',
      summary: 'Perseverance collects core.',
      body: 'Details.',
      source: 'Phys.org',
      publisher: 'Phys.org',
      official: false,
      url: 'https://phys.org/3',
      date: now - 2000,
    },
  ];
  const clusters = clusterStories(stories).filter((c) => c.related.length > 0);
  assert.equal(clusters.length, 1);
  assert.equal(clusters[0].related.length, 1);
});

void test('View velocity computes growth rate and daily briefing summarizes recent/watchlist/trending', () => {
  const now = Date.UTC(2026, 11, 8, 12);
  const v = computeViewVelocity(
    {
      id: 'abc12345678',
      title: 'Starship Flight Test',
      description: 'Test flight',
      channel: 'SpaceX',
      date: new Date(now - 24 * 3600 * 1000).toISOString(),
      stats: [{ label: 'views', count: '48000' }],
    },
    now,
  );
  assert.equal(v?.trending, true);
  assert.equal(v?.label, '2.0K/hr');

  const brief = buildDailyBriefing(
    [
      {
        id: '1',
        title: 'Starship Orbital Launch Success',
        summary: 'Launch reached orbit.',
        body: 'Launch reached orbit.',
        source: 'NASA',
        publisher: 'NASA',
        official: true,
        url: 'https://nasa.gov/launch',
        date: now,
      },
    ],
    ['starship'],
    now,
  );
  assert.equal(brief.recentCount, 1);
  assert.equal(brief.watchlistHitCount, 1);
});

void test('Project Markdown export combines stories, videos, notes and timestamps', () => {
  const md = formatProjectMarkdown({
    project: {
      id: 'p1',
      name: 'JWST Report',
      createdAt: 1,
      updatedAt: 1,
      storyIds: ['s1'],
      videoIds: ['v1'],
    },
    stories: [
      {
        id: 's1',
        title: 'Webb Image',
        summary: 'Deep field.',
        body: 'Deep field.',
        source: 'NASA',
        publisher: 'NASA',
        official: true,
        url: 'https://nasa.gov/webb',
        date: null,
      },
    ],
    videos: [
      {
        id: 'v1',
        title: 'Webb Breakdown',
        description: '',
        channel: 'Space Lab',
        stats: [],
      },
    ],
    annotations: {
      'story:s1': { tag: 'Script', note: 'Use in intro' },
    },
    timestampNotes: {
      v1: [{ id: 't1', seconds: 75, text: 'Great chart', createdAt: 1 }],
    },
  });
  assert.match(md, /# JWST Report/);
  assert.match(md, /Use in intro/);
  assert.match(md, /01:15/);
  assert.match(md, /Great chart/);
});

void test('Full Article Reader extracts clean article paragraphs from HTML', () => {
  const html = `<html><head><title>Space Mission</title></head><body><nav>Home Menu</nav><article><h1>Space Mission</h1><p>First long paragraph about the space mission launching toward Jupiter moons.</p><p>Second long paragraph detailing the scientific instruments aboard the spacecraft.</p><script>alert(1)</script></article></body></html>`;
  const extracted = extractArticleFromHtml(html);
  assert.equal(extracted.paragraphs.length, 2);
  assert.match(extracted.paragraphs[0], /Jupiter moons/);
  assert.ok(!extracted.paragraphs.join(' ').includes('alert(1)'));
});

void test('parseFeedDate, rankStories and date filters stay consistent across devices and fetch orders', () => {
  assert.equal(parseFeedDate('Thu, 03 Dec 2026 10:00:00 EST'), Date.UTC(2026, 11, 3, 15, 0, 0));
  assert.equal(parseFeedDate('2026-12-03 10:00:00'), Date.UTC(2026, 11, 3, 10, 0, 0));
  assert.equal(parseFeedDate('not-a-date'), null);

  const a = {
    id: 'https://a.test/story',
    title: 'Mars Rover Finds Ancient Lake Bed',
    summary: 'Summary text.',
    body: '',
    date: Date.UTC(2026, 11, 5, 12),
    source: 'Alpha',
    official: false,
    url: 'https://a.test/story',
    publisher: 'https://a.test/',
  };
  const b = {
    ...a,
    id: 'https://b.test/story',
    source: 'Beta',
    url: 'https://b.test/story',
    publisher: 'https://b.test/',
  };
  assert.deepEqual(
    rankStories([a, b]).map((s) => s.id),
    rankStories([b, a]).map((s) => s.id),
  );

  // Minor device clock skew (story timestamp slightly ahead of device clock) still matches date filter.
  const filters = { query: '', publisher: '', kind: '', days: 1, topic: '' };
  assert.equal(matches(a, filters, undefined, (a.date ?? 0) - 5 * 60 * 1000), true);
});

void test('parseFeed supports RDF/RSS 1.0, RSS 0.91 DOCTYPE, bare ampersands, unclosed HTML, namespaced Atom and JSON Feed', () => {
  const rdf = `<?xml version="1.0" encoding="UTF-8"?>
    <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">
      <channel rdf:about="https://example.test/"><title>RDF Space</title></channel>
      <item rdf:about="https://example.test/rdf-1">
        <title>Saturn Ring Dynamics</title>
        <link>https://example.test/rdf-1</link>
        <description>Fresh Cassini archive reanalysis.</description>
        <dc:date>2026-12-04T09:30:00Z</dc:date>
      </item>
    </rdf:RDF>`;
  const rdfStories = parseFeed(rdf, nasa);
  assert.equal(rdfStories.length, 1);
  assert.equal(rdfStories[0].title, 'Saturn Ring Dynamics');
  assert.equal(rdfStories[0].url, 'https://example.test/rdf-1');
  assert.equal(rdfStories[0].date, Date.UTC(2026, 11, 4, 9, 30, 0));

  const legacyRss = `<?xml version="1.0"?>
    <!DOCTYPE rss PUBLIC "-//Netscape Communications//DTD RSS 0.91//EN" "http://my.netscape.com/publish/formats/rss-0.91.dtd">
    <rss version="0.91"><channel><title>Legacy Feed</title>
      <item>
        <title>Launch & Telemetry Update</title>
        <link>https://example.test/launch?a=1&b=2</link>
        <description><img src="https://example.test/rocket.jpg"><br>Rocket telemetry nominal.</description>
      </item>
    </channel></rss>`;
  const legacyStories = parseFeed(legacyRss, nasa);
  assert.equal(legacyStories.length, 1);
  assert.equal(legacyStories[0].title, 'Launch & Telemetry Update');
  assert.equal(legacyStories[0].image, 'https://example.test/rocket.jpg');
  assert.match(legacyStories[0].summary, /Rocket telemetry nominal/);

  const namespacedAtom = `<atom:feed xmlns:atom="http://www.w3.org/2005/Atom">
    <atom:entry>
      <atom:title>YouTube Partner Program Update</atom:title>
      <atom:link rel="alternate" href="https://example.test/yt-update" />
      <atom:summary>New creator monetization tools.</atom:summary>
      <atom:updated>2026-12-05T12:00:00Z</atom:updated>
    </atom:entry>
  </atom:feed>`;
  const atomStories = parseFeed(namespacedAtom, nasa);
  assert.equal(atomStories.length, 1);
  assert.equal(atomStories[0].title, 'YouTube Partner Program Update');
  assert.equal(atomStories[0].url, 'https://example.test/yt-update');

  const jsonFeed = JSON.stringify({
    version: 'https://jsonfeed.org/version/1.1',
    title: 'Space JSON',
    home_page_url: 'https://example.test/',
    items: [
      {
        id: 'json-1',
        url: 'https://example.test/json-story',
        title: 'Lunar South Pole Water Ice',
        summary: 'Orbiter radar confirms deposits.',
        content_html: '<p>Full radar analysis paragraph.</p>',
        image: 'https://example.test/moon.jpg',
        date_published: '2026-12-06T08:00:00Z',
      },
    ],
  });
  const jsonStories = parseFeed(jsonFeed, nasa);
  assert.equal(jsonStories.length, 1);
  assert.equal(jsonStories[0].title, 'Lunar South Pole Water Ice');
  assert.equal(jsonStories[0].image, 'https://example.test/moon.jpg');
  assert.equal(jsonStories[0].date, Date.UTC(2026, 11, 6, 8, 0, 0));

  // Still rejects XXE / internal DTD subsets and plain HTML pages
  assert.throws(
    () => parseFeed('<!DOCTYPE rss [<!ENTITY x "boom">]><rss><channel></channel></rss>', nasa),
    /Invalid feed/,
  );
  assert.throws(
    () => parseFeed('<!DOCTYPE html><html><body>404</body></html>', nasa),
    /Invalid feed/,
  );
});

void test('discoverFeedUrl extracts RSS, Atom, JSON Feed and YouTube channel feeds from HTML', () => {
  const html = `<!doctype html><html><head>
    <link rel="alternate" type="application/rss+xml" title="RSS" href="/feed.xml" />
    <link rel="alternate" type="application/feed+json" href="https://example.test/feed.json" />
  </head><body></body></html>`;
  assert.equal(discoverFeedUrl(html, 'https://example.test/news'), 'https://example.test/feed.xml');

  const jsonOnlyHtml = `<!doctype html><html><head>
    <link rel="alternate" type="application/feed+json" href="/feed.json" />
  </head><body></body></html>`;
  assert.equal(
    discoverFeedUrl(jsonOnlyHtml, 'https://example.test/news'),
    'https://example.test/feed.json',
  );

  const ytHtml = `<html><head><script>var ytInitialData = {"externalId":"UC1234567890123456789012"};</script></head></html>`;
  assert.equal(
    discoverFeedUrl(ytHtml, 'https://www.youtube.com/@ExampleChannel'),
    'https://www.youtube.com/feeds/videos.xml?channel_id=UC1234567890123456789012',
  );
});

void test('All built-in Space and YouTube sources have valid unique URLs', () => {
  for (const deskSources of [sources.space, sources.youtube]) {
    const names = new Set<string>();
    for (const source of deskSources) {
      assert.ok(!names.has(source.name), `Duplicate source name: ${source.name}`);
      names.add(source.name);
      assert.ok(httpUrl(source.site), `Invalid site URL for ${source.name}`);
      if (source.feed) {
        assert.ok(httpUrl(source.feed), `Invalid feed URL for ${source.name}`);
      }
      for (const fallback of source.fallbackFeeds ?? []) {
        assert.ok(httpUrl(fallback), `Invalid fallback feed URL for ${source.name}`);
      }
    }
  }
});

void test('Space news manifest uses current Sky & Telescope endpoints and retains SpaceRef as a non-fetching legacy source', () => {
  const sky = sources.space.find((source) => source.name === 'Sky & Telescope');
  assert.ok(sky, 'Sky & Telescope remains an active space-news source');
  assert.equal(sky.site, 'https://www.skyandtelescope.com/astronomy-news/');
  assert.equal(sky.feed, 'https://www.skyandtelescope.com/astronomy-news/feed/');
  assert.deepEqual(sky.fallbackFeeds, [
    'https://www.skyandtelescope.com/wp-json/wp/v2/posts?per_page=15&_embed=1',
  ]);

  const spaceRef = sources.space.find((source) => source.name === 'SpaceRef');
  assert.ok(spaceRef, 'The legacy source identity must remain for cached project/story references');
  assert.equal(spaceRef.feed, undefined, 'The retired feed must not be fetched');
  assert.equal(spaceRef.fallbackFeeds, undefined, 'The retired fallback must not be fetched');
});

void test('Nature Astronomy uses its current journal page and live RDF feed endpoint', () => {
  const nature = sources.space.find((source) => source.name === 'Nature — Astronomy');
  assert.ok(nature, 'Nature Astronomy remains an active space-science source');
  assert.equal(nature.site, 'https://www.nature.com/natastron/');
  assert.equal(nature.feed, 'https://www.nature.com/natastron.rss');
  assert.deepEqual(nature.fallbackFeeds, [
    'http://feeds.nature.com/natastron/rss/current',
    'https://news.google.com/rss/search?q=site:nature.com/natastron&hl=en-US&gl=US&ceid=US:en',
  ]);
});

void test('parseFeed parses official YouTube blog RSS with unescaped img tags and YouTube Atom yt:videoId', () => {
  const ytBlog = {
    name: 'YouTube Official Blog',
    official: true,
    site: 'https://blog.youtube/',
  };
  const blogXml = `<?xml version="1.0" encoding="utf-8"?>
    <rss version="2.0"><channel><title>YouTube Insider</title>
      <item>
        <title>YouTube Recap 2026 is here</title>
        <link>https://blog.youtube/news-and-events/youtube-recap-2026/</link>
        <description><img src="https://storage.googleapis.com/yt/recap.webp">Explore your 2026 YouTube Recap.</description>
        <pubDate>Tue, 01 Dec 2026 14:00:00 +0000</pubDate>
        <author><name>The YouTube Team</name><department/><company/></author>
      </item>
    </channel></rss>`;
  const blogStories = parseFeed(blogXml, ytBlog);
  assert.equal(blogStories.length, 1);
  assert.equal(blogStories[0].title, 'YouTube Recap 2026 is here');
  assert.equal(blogStories[0].image, 'https://storage.googleapis.com/yt/recap.webp');
  assert.equal(blogStories[0].date, Date.UTC(2026, 11, 1, 14, 0, 0));

  const ytChannel = {
    name: 'Creator Insider',
    official: true,
    site: 'https://www.youtube.com/@CreatorInsider',
  };
  const atomXml = `<?xml version="1.0" encoding="UTF-8"?>
    <feed xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/" xmlns="http://www.w3.org/2005/Atom">
      <entry>
        <yt:videoId>abc123XYZ89</yt:videoId>
        <title>Studio Update</title>
        <published>2026-12-07T18:00:00+00:00</published>
        <media:group>
          <media:thumbnail url="https://i.ytimg.com/vi/abc123XYZ89/hqdefault.jpg" width="480" height="360" />
          <media:description>Latest YouTube Studio creator tools.</media:description>
        </media:group>
      </entry>
    </feed>`;
  const channelStories = parseFeed(atomXml, ytChannel);
  assert.equal(channelStories.length, 1);
  assert.equal(channelStories[0].url, 'https://www.youtube.com/watch?v=abc123XYZ89');
  assert.equal(channelStories[0].date, Date.UTC(2026, 11, 7, 18, 0, 0));
  assert.match(channelStories[0].summary, /YouTube Studio/);
});

void test('fetchAndParseFeed falls back from YouTube channel_id to uploads playlist_id', async (t) => {
  const seen: string[] = [];
  t.mock.method(globalThis, 'fetch', (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    seen.push(url);
    if (url.includes('channel_id=')) {
      return Promise.resolve(new Response('Not found', { status: 404 }));
    }
    return Promise.resolve(
      new Response(
        `<feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Creator Update</title><link rel="alternate" href="https://www.youtube.com/watch?v=dQw4w9WgXcQ"/><published>2026-12-08T10:00:00Z</published></entry></feed>`,
        { status: 200 },
      ),
    );
  });
  const source = {
    name: 'Creator Insider',
    official: true,
    site: 'https://www.youtube.com/@CreatorInsider',
    feed: 'https://www.youtube.com/feeds/videos.xml?channel_id=UC_0CVCfC_3iuHqmyClu59Uw',
  };
  const result = await fetchAndParseFeed(source, source.feed);
  assert.equal(result.stories.length, 1);
  assert.match(result.resolvedUrl, /playlist_id=UU_0CVCfC_3iuHqmyClu59Uw/);
  assert.equal(seen.length, 2);
});

void test('clusterStories always orders clusters newest first regardless of input order', () => {
  const older = {
    id: 'old',
    title: 'Older mission update on Mars',
    summary: '',
    body: '',
    source: 'NASA',
    publisher: 'https://nasa.gov/',
    official: true,
    url: 'https://nasa.gov/old',
    date: Date.UTC(2026, 11, 1),
  };
  const newer = {
    id: 'new',
    title: 'Newer rocket launch from Florida',
    summary: '',
    body: '',
    source: 'SpaceNews',
    publisher: 'https://spacenews.com/',
    official: false,
    url: 'https://spacenews.com/new',
    date: Date.UTC(2026, 11, 8),
  };
  const clusters = clusterStories([older, newer]);
  assert.deepEqual(
    clusters.map((c) => c.story.id),
    ['new', 'old'],
  );
});

void test('PriorityTaskPool enforces priority ordering, dynamic active-desk boost, cancellation, and deduplication', async () => {
  const pool = new PriorityTaskPool({ name: 'test-pool', maxConcurrency: 1 });
  const order: string[] = [];

  let releaseFirst!: () => void;
  const firstGate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });

  // Occupy the single worker slot so subsequent enqueued tasks sit in the priority queue.
  const p0 = pool.enqueue(
    async () => {
      order.push('blocker');
      await firstGate;
      return 'blocker';
    },
    { priority: 'normal' },
  );

  const abortCtrl = new AbortController();
  const pCancelled = pool.enqueue(
    async () => {
      order.push('cancelled');
      return 'cancelled';
    },
    { priority: 'high', signal: abortCtrl.signal },
  );

  setActiveDesk('space');
  const pYoutube = pool.enqueue(
    async () => {
      order.push('youtube');
      return 'youtube';
    },
    { priority: 'normal', desk: 'youtube' },
  );
  const pSpace = pool.enqueue(
    async () => {
      order.push('space');
      return 'space';
    },
    { priority: 'normal', desk: 'space' },
  );
  const pCritical = pool.enqueue(
    async () => {
      order.push('critical');
      return 'critical';
    },
    { priority: 'critical' },
  );

  // Deduplication: two callers sharing dedupeKey execute only once
  let dedupeRuns = 0;
  const d1 = pool.enqueue(
    async () => {
      dedupeRuns += 1;
      order.push('dedupe');
      return 42;
    },
    { priority: 'low', dedupeKey: 'same-key' },
  );
  const d2 = pool.enqueue(
    async () => {
      dedupeRuns += 1;
      return 99;
    },
    { priority: 'high', dedupeKey: 'same-key' },
  );

  // Cancel queued job before it ever reaches the head (no head-of-line blocking)
  abortCtrl.abort();
  await assert.rejects(pCancelled, /Aborted/);

  // Switch active desk to youtube before releasing blocker -> youtube jumps ahead of space
  setActiveDesk('youtube');
  releaseFirst();

  const results = await Promise.all([p0, pCritical, pYoutube, pSpace, d1, d2]);
  assert.equal(results[4], 42);
  assert.equal(results[5], 42);
  assert.equal(dedupeRuns, 1);
  assert.equal(order[0], 'blocker');
  assert.equal(order[1], 'critical');
  assert.ok(order.indexOf('youtube') < order.indexOf('space'));
  assert.ok(!order.includes('cancelled'));
});

void test('cardPhotoCandidatesWithProxy preserves proxy fallbacks even with 8+ direct variants', () => {
  const originals = [
    'https://cdn.mos.cms.futurecdn.net/photo1-1920-80.jpg.webp',
    'https://cdn.mos.cms.futurecdn.net/photo2-1920-80.jpg.webp',
    'https://cdn.mos.cms.futurecdn.net/photo3-1920-80.jpg.webp',
    'https://cdn.mos.cms.futurecdn.net/photo4-1920-80.jpg.webp',
    'https://scx1.b-cdn.net/csz/news/tmb/2026/a.jpg',
  ];
  const direct = cardPhotoCandidates(originals);
  assert.ok(direct.length >= 8, 'Fixture must produce at least 8 direct candidates');

  const withProxy = cardPhotoCandidatesWithProxy(originals, 0, 8);
  assert.ok(withProxy.length <= 8);
  const proxyUrls = withProxy.filter((u) => u.startsWith('https://wsrv.nl/'));
  assert.ok(proxyUrls.length >= 1, 'Proxy fallback must never be truncated by candidate cap');
});

void test('image failure TTL cache records, expires, and clears failures cleanly', () => {
  const uri = 'https://example.test/broken-image.jpg';
  clearImageFailures();
  assert.equal(isImageRecentlyFailed(uri, 1000), false);

  recordImageFailure(uri, 'timeout', 5000, 1000);
  assert.equal(isImageRecentlyFailed(uri, 3000), true);
  assert.equal(getImageFailureReason(uri, 3000), 'timeout');

  // Expired after TTL
  assert.equal(isImageRecentlyFailed(uri, 7000), false);

  recordImageFailure(uri, 'network_error', 5000, 10000);
  clearImageFailures([uri]);
  assert.equal(isImageRecentlyFailed(uri, 11000), false);
});

void test('Android native ScoutFeedParserModule is registered in expo-module.config.json', async () => {
  const configRaw = await readFile(
    new URL('../modules/scout-translation/expo-module.config.json', import.meta.url),
    'utf8',
  );
  const parsedConfig: unknown = JSON.parse(configRaw);
  const androidCfg =
    parsedConfig && typeof parsedConfig === 'object' && 'android' in parsedConfig
      ? parsedConfig.android
      : undefined;
  const rawModules =
    androidCfg && typeof androidCfg === 'object' && 'modules' in androidCfg
      ? androidCfg.modules
      : undefined;
  const modules = Array.isArray(rawModules)
    ? rawModules.filter((entry): entry is string => typeof entry === 'string')
    : [];
  assert.ok(modules.includes('me.bilt.scout.translation.ScoutTranslationModule'));
  assert.ok(modules.includes('me.bilt.scout.translation.ScoutFeedParserModule'));
});

void test('Benchmark: parseFeedAsync + clusterStories handles 150-item feed accurately', async () => {
  const itemsXml = Array.from({ length: 150 }, (_, i) => {
    const day = String((i % 28) + 1).padStart(2, '0');
    return `<item>
      <title>Artemis Lunar Mission Update #${i + 1} from Kennedy Space Center</title>
      <link>https://example.test/space/artemis-${i + 1}</link>
      <description><![CDATA[<p>Detailed telemetry report for mission ${i + 1} with orbital trajectory data.</p><img src="https://example.test/img/${i + 1}.jpg" width="1200" height="675"/>]]></description>
      <pubDate>Tue, ${day} Nov 2026 12:00:00 +0000</pubDate>
    </item>`;
  }).join('\n');
  const feedXml = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Space Bench</title>${itemsXml}</channel></rss>`;
  const benchSource = {
    name: 'Space Bench',
    official: true,
    site: 'https://example.test/',
  };

  const startedAt = Date.now();
  const parsed = await parseFeedAsync(feedXml, benchSource, { maxEntries: 150 });
  const clustered = clusterStories(parsed);
  const elapsedMs = Date.now() - startedAt;

  assert.equal(parsed.length, 150);
  assert.ok(clustered.length > 0);
  assert.ok(elapsedMs < 10_000, `Large feed parse + cluster took too long: ${elapsedMs}ms`);
});

void test('Scheduler enforces strict maxQueueSize and rejects excess low-priority tasks', async () => {
  const pool = new PriorityTaskPool({
    name: 'cap-test',
    maxConcurrency: 1,
    maxQueueSize: 2,
    reserveCriticalSlot: false,
  });
  let release!: () => void;
  const blocker = new Promise<void>((r) => {
    release = r;
  });

  const pActive = pool.enqueue(() => blocker, { priority: 'normal' });
  const pQ1 = pool.enqueue(async () => 'q1', { priority: 'high' });
  const pQ2 = pool.enqueue(async () => 'q2', { priority: 'high' });

  // Queue is now full with 2 high-priority tasks; adding a low-priority task must reject immediately
  await assert.rejects(
    pool.enqueue(async () => 'overflow', { priority: 'low' }),
    /queue full/i,
  );
  assert.equal(pool.getStats().queued, 2);
  assert.equal(pool.getStats().active, 1);

  release();
  await Promise.all([pActive, pQ1, pQ2]);
});

void test('Scheduler deduplication uses ref-counted abort so one consumer aborting does not cancel another', async () => {
  const pool = new PriorityTaskPool({
    name: 'dedupe-abort-test',
    maxConcurrency: 1,
    maxQueueSize: 8,
    reserveCriticalSlot: false,
  });
  let runs = 0;
  let taskAborted = false;
  let releaseTask!: () => void;
  const gate = new Promise<void>((r) => {
    releaseTask = r;
  });

  const ctrlA = new AbortController();
  const ctrlB = new AbortController();

  const pA = pool.enqueue(
    async (signal) => {
      runs += 1;
      signal.addEventListener('abort', () => {
        taskAborted = true;
      });
      await gate;
      return 'ok';
    },
    { priority: 'normal', dedupeKey: 'shared-url', signal: ctrlA.signal },
  );

  const pB = pool.enqueue(
    async () => {
      runs += 1;
      return 'should-not-run';
    },
    { priority: 'high', dedupeKey: 'shared-url', signal: ctrlB.signal },
  );

  // Consumer A aborts -> Consumer A rejects, but underlying task keeps running for Consumer B
  ctrlA.abort();
  await assert.rejects(pA, /Aborted/);
  assert.equal(taskAborted, false);

  releaseTask();
  assert.equal(await pB, 'ok');
  assert.equal(runs, 1);
});

void test('Scheduler reserves critical slot so critical tasks never starve behind background jobs', async () => {
  const pool = new PriorityTaskPool({
    name: 'critical-slot-test',
    maxConcurrency: 2,
    maxQueueSize: 10,
    reserveCriticalSlot: true,
  });
  let releaseBg!: () => void;
  const bgGate = new Promise<void>((r) => {
    releaseBg = r;
  });
  let bg2Started = false;
  let criticalDone = false;

  // Non-critical ceiling is concurrency - 1 = 1, so only 1 background task runs at a time
  const pBg1 = pool.enqueue(() => bgGate, { priority: 'background' });
  const pBg2 = pool.enqueue(
    async () => {
      bg2Started = true;
      return 'bg2';
    },
    { priority: 'background' },
  );

  // Critical task must execute immediately on the reserved slot while bg1 is still blocked
  const criticalRes = await pool.enqueue(
    async () => {
      criticalDone = true;
      return 'critical-fast';
    },
    { priority: 'critical' },
  );

  assert.equal(criticalRes, 'critical-fast');
  assert.equal(criticalDone, true);
  assert.equal(bg2Started, false);

  releaseBg();
  await Promise.all([pBg1, pBg2]);
});

void test('validateLoadedPhoto rejects 120x90 YouTube gray placeholder even as final candidate', () => {
  const ytMaxres = 'https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg';
  const ytHq = 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg';

  const rejectedPlaceholder = validateLoadedPhoto(ytMaxres, 120, 90);
  assert.equal(rejectedPlaceholder, 'yt_placeholder');

  const acceptedHd = validateLoadedPhoto(ytMaxres, 1280, 720);
  assert.equal(acceptedHd, null);

  const acceptedHq = validateLoadedPhoto(ytHq, 480, 360);
  assert.equal(acceptedHq, null);

  const rejectedTiny = validateLoadedPhoto('https://example.test/pixel.png', 16, 16);
  assert.equal(rejectedTiny, 'tiny_pixel');
});

void test('clusterStoriesAsync matches synchronous clusterStories output', async () => {
  const stories = parseFeed(rss, nasa);
  const syncClusters = clusterStories(stories);
  const asyncClusters = await clusterStoriesAsync(stories);
  assert.equal(asyncClusters.length, syncClusters.length);
  assert.deepEqual(
    asyncClusters.map((c) => c.story.id),
    syncClusters.map((c) => c.story.id),
  );
});

void test('NewsDesk removes Pull-to-Refresh / RefreshControl and release config is bumped to 1.0.10 (versionCode 11)', async () => {
  const newsDeskSrc = await readFile(
    new URL('../components/scout/NewsDesk.tsx', import.meta.url),
    'utf8',
  );
  assert.ok(!newsDeskSrc.includes('RefreshControl'), 'NewsDesk must not use RefreshControl');
  assert.ok(!newsDeskSrc.includes('refreshControl='), 'NewsDesk must not wire pull-to-refresh');

  const appConfigSrc = await readFile(new URL('../app.config.ts', import.meta.url), 'utf8');
  assert.ok(appConfigSrc.includes("'1.0.10'"), 'app.config.ts version must be 1.0.10');
  assert.ok(appConfigSrc.includes('versionCode: 11'), 'app.config.ts versionCode must be 11');
  assert.ok(
    appConfigSrc.includes('me.bilt.mohsenscout.standalone'),
    'Android package ID must remain unchanged',
  );

  const pkgSrc = await readFile(new URL('../package.json', import.meta.url), 'utf8');
  assert.ok(pkgSrc.includes('"version": "1.0.10"'), 'package.json version must be 1.0.10');
  assert.ok(
    pkgSrc.includes(
      'tests/scout.test.ts tests/scout-regressions.test.ts tests/pipeline-regressions.test.ts tests/research-regressions.test.ts tests/studio-regressions.test.ts',
    ),
    'package.json test script must execute all maintained test suites',
  );
  assert.ok(
    pkgSrc.includes('tests/opportunity-radar.test.ts'),
    'package.json must run Opportunity Radar regression tests',
  );
  assert.ok(
    pkgSrc.includes('tests/research-regressions.test.ts'),
    'package.json must run research quality upgrade regression tests',
  );

  const releaseWorkflow = await readFile(
    new URL('../.github/workflows/checks.yml', import.meta.url),
    'utf8',
  );
  for (const wf of [releaseWorkflow]) {
    assert.ok(wf.includes("versionCode='11'"), 'Workflow must assert versionCode 11');
    assert.ok(wf.includes("versionName='1.0.10'"), 'Workflow must assert versionName 1.0.10');
    assert.ok(
      wf.includes("name='me.bilt.mohsenscout.standalone'"),
      'Workflow must assert original package ID',
    );
    assert.ok(
      wf.includes('f0907312e5e874dd69c6d142b7160dd2ffac739e332203929776a0feb485f24a'),
      'Workflow must assert original signing certificate fingerprint',
    );
  }

  const parserModuleSrc = await readFile(
    new URL(
      '../modules/scout-translation/android/src/main/java/me/bilt/scout/translation/ScoutFeedParserModule.kt',
      import.meta.url,
    ),
    'utf8',
  );
  assert.ok(
    parserModuleSrc.includes('Function("cancelParse")'),
    'Native parser module must expose cancelParse API',
  );
});

void test('fetchAndParseFeed classifies empty primary feed and succeeds via fallback URL', async () => {
  const emptyRss = `<?xml version="1.0"?><rss version="2.0"><channel><title>Empty</title></channel></rss>`;
  const validRss = `<?xml version="1.0"?><rss version="2.0"><channel><item><title>Fallback Story</title><link>https://example.test/fb</link><pubDate>Thu, 03 Dec 2026 10:00:00 GMT</pubDate></item></channel></rss>`;
  const origFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (input: string | URL | Request) => {
    calls += 1;
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.includes('primary')) {
      return new Response(emptyRss, {
        status: 200,
        headers: { 'content-type': 'application/rss+xml' },
      });
    }
    return new Response(validRss, {
      status: 200,
      headers: { 'content-type': 'application/rss+xml' },
    });
  };

  try {
    const result = await fetchAndParseFeed(
      {
        name: 'NASA',
        site: 'https://example.test/',
        feed: 'https://example.test/primary.xml',
        fallbackFeeds: ['https://example.test/fallback.xml'],
        official: true,
      },
      'https://example.test/primary.xml',
    );
    assert.equal(calls, 2);
    assert.equal(result.outcome, 'ok');
    assert.equal(result.stories.length, 1);
    assert.equal(result.stories[0].title, 'Fallback Story');
    assert.equal(result.resolvedUrl, 'https://example.test/fallback.xml');
  } finally {
    globalThis.fetch = origFetch;
  }
});

void test('fetchAndParseFeed rejects with EmptyFeedError when all candidates have zero usable stories', async () => {
  const emptyRss = `<?xml version="1.0"?><rss version="2.0"><channel><title>Empty</title></channel></rss>`;
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(emptyRss, {
      status: 200,
      headers: { 'content-type': 'application/rss+xml' },
    });

  try {
    await assert.rejects(
      () =>
        fetchAndParseFeed(
          {
            name: 'NASA',
            site: 'https://example.test/',
            feed: 'https://example.test/empty.xml',
            official: true,
          },
          'https://example.test/empty.xml',
        ),
      /Empty feed/i,
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

void test('JS parser selects Atom published over earlier updated and falls back on null JSON date_published', () => {
  const atom = `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><entry><title>Date Priority</title><link rel="alternate" href="https://example.test/dp#comments"/><updated>2026-12-05T18:00:00Z</updated><published>2026-12-01T08:00:00Z</published></entry></feed>`;
  const atomStories = parseFeed(atom, nasa);
  assert.equal(atomStories.length, 1);
  assert.equal(atomStories[0].date, Date.parse('2026-12-01T08:00:00Z'));
  assert.equal(atomStories[0].url, 'https://example.test/dp');

  const jsonFeed = JSON.stringify({
    version: 'https://jsonfeed.org/version/1.1',
    items: [
      {
        id: 'j1',
        title: 'Null Date Published',
        url: 'https://example.test/null-dp',
        date_published: null,
        date_modified: '2026-12-04T12:00:00Z',
      },
    ],
  });
  const jsonStories = parseFeed(jsonFeed, nasa);
  assert.equal(jsonStories.length, 1);
  assert.equal(jsonStories[0].date, Date.parse('2026-12-04T12:00:00Z'));
});

void test('rankStories deduplicates canonical URLs with fragments/tracking params and clamps far-future dates', () => {
  const now = Date.now();
  const futureDate = now + 7 * DAY;
  const recentDate = now - 60_000;
  const ranked = rankStories([
    {
      id: 'a',
      title: 'Future Story',
      summary: '',
      body: '',
      url: 'https://example.test/future',
      source: 'NASA',
      publisher: 'NASA',
      official: true,
      date: futureDate,
    },
    {
      id: 'b1',
      title: 'Recent Story',
      summary: 'Short',
      body: 'Short',
      url: 'https://example.test/story?id=42&utm_source=x#top',
      source: 'NASA',
      publisher: 'NASA',
      official: true,
      date: recentDate,
    },
    {
      id: 'b2',
      title: 'Recent Story',
      summary: 'Longer summary',
      body: 'Much longer body text from the same canonical article.',
      url: 'https://example.test/story?id=42#bottom',
      source: 'NASA',
      publisher: 'NASA',
      official: true,
      date: recentDate,
    },
  ]);

  assert.equal(ranked.length, 2);
  assert.equal(ranked[0].title, 'Recent Story');
  assert.ok(ranked[0].body.includes('Much longer body'));
  assert.equal(ranked[1].title, 'Future Story');
});

void test('searchVideos preserves primary search.list results when videos.list detail enrichment fails', async () => {
  clearVideoCache();
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.includes('/search?')) {
      return new Response(
        JSON.stringify({
          nextPageToken: 'NEXT_PAGE_1',
          items: [
            {
              id: { videoId: 'dQw4w9WgXcQ' },
              snippet: {
                title: 'Artemis Launch Live',
                description: 'Official NASA coverage.',
                channelTitle: 'NASA',
                publishedAt: '2026-12-01T10:00:00Z',
                thumbnails: { high: { url: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg' } },
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    return new Response(JSON.stringify({ error: { message: 'Temporary backend error' } }), {
      status: 500,
      headers: { 'content-type': 'application/json' },
    });
  };

  try {
    const page = await searchVideos('artemis', defaultOptions, 'AIzaSyTestKey1234567890');
    assert.equal(page.items.length, 1);
    assert.equal(page.items[0].id, 'dQw4w9WgXcQ');
    assert.equal(page.items[0].title, 'Artemis Launch Live');
    assert.equal(page.partiallyEnriched, true);
    assert.ok(page.enrichmentWarning && page.enrichmentWarning.length > 0);
    assert.equal(page.next, 'NEXT_PAGE_1');
    assert.equal(page.quotaBuckets?.searchRequests, 1);
  } finally {
    globalThis.fetch = origFetch;
    clearVideoCache();
  }
});

void test('todayKey uses America/Los_Angeles calendar date and briefing excludes undated/future stories from 24h count', () => {
  // 2026-12-05T03:30:00Z is 2026-12-04 19:30 PST in America/Los_Angeles
  const utcEarlyMorning = Date.parse('2026-12-05T03:30:00Z');
  assert.equal(todayKey(utcEarlyMorning), '2026-12-04');

  const now = Date.now();
  const briefing = buildDailyBriefing(
    [
      {
        id: 'undated',
        title: 'Undated Mission Note',
        summary: '',
        body: '',
        url: 'https://example.test/u',
        source: 'NASA',
        publisher: 'NASA',
        official: true,
        date: 0,
      },
      {
        id: 'future',
        title: 'Future Dated Note',
        summary: '',
        body: '',
        url: 'https://example.test/f',
        source: 'NASA',
        publisher: 'NASA',
        official: true,
        date: now + 3 * DAY,
      },
      {
        id: 'recent',
        title: 'Fresh Orbital Update',
        summary: '',
        body: '',
        url: 'https://example.test/r',
        source: 'NASA',
        publisher: 'NASA',
        official: true,
        date: now - 2 * 3600 * 1000,
      },
    ],
    [],
    now,
  );

  assert.equal(briefing.recentCount, 1);
  assert.equal(briefing.undatedCount, 1);

  // Future-dated video must not inflate view velocity
  const futureVelocity = computeViewVelocity(
    {
      id: 'future-vid',
      title: 'Future Launch',
      description: '',
      channel: 'NASA',
      date: new Date(now + 2 * DAY).toISOString(),
      stats: [{ label: 'Views', count: '100000' }],
    },
    now,
  );
  assert.equal(futureVelocity, null);
});

void test('splitUtf8ByBytes respects UTF-8 byte limits for Persian text and surrogate pairs', () => {
  const persian =
    'گزارش جدید ناسا درباره مأموریت آرتمیس و بررسی دقیق تلسکوپ فضایی جیمز وب در مدار خورشیدی 🚀🌌 '.repeat(
      12,
    );
  const chunks = splitUtf8ByBytes(persian, 420);
  assert.ok(chunks.length > 1, 'Long Persian text should be split into multiple UTF-8 chunks');
  for (const chunk of chunks) {
    const byteLen = Buffer.byteLength(chunk, 'utf8');
    assert.ok(byteLen <= 420, `Chunk exceeded 420 UTF-8 bytes: ${byteLen}`);
    // Ensure no unpaired UTF-16 surrogates
    assert.ok(
      !/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(chunk),
    );
  }
});

void test('Android translation repair is non-destructive and root layout handles declareCategories errors', async () => {
  const translationKt = await readFile(
    new URL(
      '../modules/scout-translation/android/src/main/java/me/bilt/scout/translation/ScoutTranslationModule.kt',
      import.meta.url,
    ),
    'utf8',
  );
  assert.ok(
    translationKt.includes('verifyEnglishPersianModel'),
    'Kotlin translation module must verify model non-destructively during repair',
  );

  const rootLayout = await readFile(new URL('../app/_layout.tsx', import.meta.url), 'utf8');
  assert.ok(
    rootLayout.includes('declareCategories') && rootLayout.includes('.catch('),
    'Root layout must catch declareCategories rejections',
  );
});

void test('resolved photo cache remembers loaded images across scroll remounts and persistence round-trips', () => {
  clearResolvedPhotos();
  const key = 'https://example.test/original-broken.jpg';
  const resolved = {
    uri: 'https://wsrv.nl/?url=https%3A%2F%2Fexample.test%2Foriginal-broken.jpg&w=1000&output=jpg&q=84&we',
    width: 1200,
    height: 675,
  };
  assert.equal(getResolvedPhoto(key), undefined);
  rememberResolvedPhoto(key, resolved);
  assert.deepEqual(getResolvedPhoto(key), resolved);

  const serialized = exportResolvedPhotos();
  clearResolvedPhotos();
  assert.equal(getResolvedPhoto(key), undefined);

  const hydrated = hydrateResolvedPhotos(serialized);
  assert.equal(hydrated, 1);
  assert.deepEqual(getResolvedPhoto(key), resolved);

  evictResolvedPhoto(key);
  assert.equal(getResolvedPhoto(key), undefined);
});
