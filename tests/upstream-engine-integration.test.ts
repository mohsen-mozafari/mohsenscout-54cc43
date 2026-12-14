import { strict as assert } from 'node:assert';
import { createRequire } from 'node:module';
import { access, readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { quotaUsageToday } from '../lib/scout/research-utils';
import { test } from 'node:test';
import {
  buildChannelAnalysis,
  createChannelFetchJson,
  loadChannelAnalysis,
  resolveChannelId,
} from '../lib/scout/channel-analysis';
import { TimeoutError, feedText } from '../lib/scout/network';
import { extractYouTubeVideoId } from '../lib/scout/youtube';
import {
  isAllowedYouTubeAuthUrl,
  isAllowedYouTubeEmbedMessageUrl,
} from '../lib/scout/youtube-auth';
import { computeChannelSummary, computeVideoRows } from '../lib/scout/vendor/tubescope/lib/metrics';
import { fetchChannelMeta, fetchVideosByIds } from '../lib/scout/vendor/tubescope/lib/youtube-api';
import type { ChannelDataset, RawVideo } from '../lib/scout/vendor/tubescope/types';
import {
  bestTimeHeatmap,
  topTags,
  velocityLeaders,
  winningTitleWords,
} from '../lib/scout/vendor/tubescope/lib/report-insights';
import {
  consistencyCV,
  distributionBuckets,
  durationSplit,
  uploadsPerMonth,
  viewsSkew,
} from '../lib/scout/vendor/tubescope/lib/report-metrics';
import {
  computeMomentumScore,
  getScoreBand,
  similarityScore,
  summarizePatterns,
} from '../lib/scout/vendor/openoutlier-scoring';

function raw(overrides: Partial<RawVideo> = {}): RawVideo {
  return {
    videoId: 'video000001',
    title: 'James Webb discovers a black hole',
    publishedAt: '2026-12-01T05:00:00Z',
    viewCount: 100,
    likeCount: 10,
    commentCount: 2,
    durationSeconds: 420,
    definition: 'hd',
    caption: true,
    tags: ['NASA', 'space'],
    categoryId: '28',
    thumbnail: '',
    ...overrides,
  };
}

function makeDataset(): ChannelDataset {
  const now = new Date('2026-12-13T00:00:00Z');
  const rows = computeVideoRows(
    [
      raw({
        videoId: 'video000001',
        viewCount: 100,
        title: 'James Webb discovers black holes',
        durationSeconds: 120,
      }),
      raw({
        videoId: 'video000002',
        viewCount: 1000,
        title: 'James Webb finds a black hole',
        publishedAt: '2026-12-05T05:00:00Z',
      }),
      raw({
        videoId: 'video000003',
        viewCount: 10000,
        title: 'The biggest black hole ever found',
        publishedAt: '2026-12-09T05:00:00Z',
      }),
    ],
    now,
  );
  return {
    channel: {
      id: 'UC1234567890123456789012',
      title: 'Example Space Channel',
      description: '',
      publishedAt: '2020-01-01T00:00:00Z',
      subscriberCount: 1000,
      totalViewCount: 11100,
      videoCount: 3,
      uploadsPlaylistId: 'UU123',
      thumbnail: '',
    },
    summary: computeChannelSummary(rows),
    videos: rows,
    generatedAt: now.toISOString(),
  };
}

void test('quotaUsageToday conservatively includes uncertain requests and resets at Pacific midnight', () => {
  const now = Date.parse('2026-12-13T02:00:00Z');
  const today = quotaUsageToday(
    {
      date: '2026-12-12',
      used: 9_990,
      searchCalls: 98,
      buckets: {
        searchRequests: 98,
        detailRequests: 9_990,
        directLookups: 0,
        keyTests: 0,
        paginationRequests: 0,
        uncertainRequests: 3,
        uncertainGeneralRequests: 2,
        uncertainSearchCalls: 1,
      },
    },
    now,
  );
  assert.deepEqual(today, {
    knownGeneralUnits: 9_990,
    knownSearchCalls: 98,
    uncertainGeneralRequests: 2,
    uncertainSearchCalls: 1,
    generalUnits: 9_992,
    searchCalls: 99,
  });

  const previousPacificDay = quotaUsageToday(
    {
      date: '2026-12-11',
      used: 10_000,
      searchCalls: 100,
      buckets: {
        searchRequests: 100,
        detailRequests: 10_000,
        directLookups: 0,
        keyTests: 0,
        paginationRequests: 0,
        uncertainRequests: 12,
        uncertainGeneralRequests: 12,
        uncertainSearchCalls: 12,
      },
    },
    now,
  );
  assert.equal(previousPacificDay.generalUnits, 0);
  assert.equal(previousPacificDay.searchCalls, 0);
});

void test('quotaUsageToday sanitizes invalid and negative persisted counters', () => {
  const usage = quotaUsageToday(
    {
      date: '2026-12-13',
      used: Number.NaN,
      searchCalls: -5,
      buckets: {
        searchRequests: 0,
        detailRequests: 0,
        directLookups: 0,
        keyTests: 0,
        paginationRequests: 0,
        uncertainRequests: 0,
        uncertainGeneralRequests: -2,
        uncertainSearchCalls: Number.POSITIVE_INFINITY,
      },
    },
    Date.parse('2026-12-13T18:00:00Z'),
  );
  assert.equal(usage.generalUnits, 0);
  assert.equal(usage.searchCalls, 0);
});

void test('Opportunity Radar keeps primary search available when only the general API budget is exhausted', async () => {
  const [radar, store] = await Promise.all([
    readFile(new URL('../app/(tabs)/opportunity-radar.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/research-store.ts', import.meta.url), 'utf8'),
  ]);

  // Search and detail endpoints use separate budgets via atomic quota reservation.
  // Only the search-call budget may block the initial text search; details use the general budget.
  assert.match(radar, /\(kind\)\s*=>\s*tryReserveQuota\(kind\)/);
  assert.match(radar, /\(kind\)\s*=>\s*releaseQuotaReservation\(kind(?:,\s*1,\s*quotaDay)?\)/);
  assert.doesNotMatch(radar, /if \(currentUsage\.generalUnits >= DAILY_YOUTUBE_QUOTA_LIMIT\)/);
  assert.match(
    store,
    /usage\.searchCalls \+ reservedSearchCalls \+ amount > DAILY_YOUTUBE_SEARCH_LIMIT/,
  );
  assert.match(
    store,
    /usage\.generalUnits \+ reservedGeneralUnits \+ amount > DAILY_YOUTUBE_QUOTA_LIMIT/,
  );
});

void test('Opportunity Radar keeps the same working bilingual video card as YouTube Search', async () => {
  const [radar, search, card] = await Promise.all([
    readFile(new URL('../app/(tabs)/opportunity-radar.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/(tabs)/youtube-search.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/VideoCard.tsx', import.meta.url), 'utf8'),
  ]);

  // Both screens must render the shared video card; Radar must not use a reduced duplicate card.
  assert.match(radar, /import \{ VideoCard \} from ['"]@\/components\/scout\/VideoCard['"]/);
  assert.match(radar, /<VideoCard\s+video=\{item\.video\}/);
  assert.match(search, /import \{ VideoCard \} from ['"]@\/components\/scout\/VideoCard['"]/);
  assert.match(search, /<VideoCard\s+video=\{item\}/);

  // The shared card owns the same translation action and renders both translated fields.
  assert.match(
    card,
    /import \{ translateVideo, type TranslatedVideo \} from ['"]@\/lib\/scout\/translation['"]/,
  );
  assert.match(card, /const handleToggleBilingual = useCallback\(async \(\) =>/);
  assert.match(card, /const next = await translateVideo\(video(?:,\s*[^)]+)?\)/);
  assert.match(card, /title=\{bilingual \? 'EN \+ FA' : 'Bilingual'\}/);
  assert.match(card, /translation\.title/);
  assert.match(card, /translation\.description/);
});

void test('Google and YouTube feed requests retain consent-bypass headers without a global URL', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'URL');
  const originalFetch = globalThis.fetch;
  let receivedCookie: string | null = null;
  globalThis.fetch = async (_input: RequestInfo | URL, init?: RequestInit) => {
    receivedCookie = new Headers(init?.headers).get('Cookie');
    return new Response('<rss version="2.0"><channel><title>Test</title></channel></rss>', {
      status: 200,
      headers: { 'content-type': 'application/rss+xml' },
    });
  };
  try {
    Object.defineProperty(globalThis, 'URL', {
      configurable: true,
      writable: true,
      value: undefined,
    });
    await feedText(
      'https://www.youtube.com/feeds/videos.xml?channel_id=UC1234567890123456789012',
      undefined,
      { retries: 0 },
    );
    assert.equal(receivedCookie, 'SOCS=CAI');
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'URL', descriptor);
    globalThis.fetch = originalFetch;
  }
});

void test('YouTube video ID extraction works without a global URL constructor', () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'URL');
  try {
    Object.defineProperty(globalThis, 'URL', {
      configurable: true,
      writable: true,
      value: undefined,
    });
    assert.equal(extractYouTubeVideoId('https://youtu.be/video000001'), 'video000001');
    assert.equal(isAllowedYouTubeAuthUrl('https://www.youtube.com/'), true);
    assert.equal(
      isAllowedYouTubeEmbedMessageUrl('https://m.youtube.com/watch?v=video000001'),
      true,
    );
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'URL', descriptor);
  }
});

void test('TubeScope channel summary does not require Array.prototype.toReversed (Hermes compatibility)', () => {
  const descriptor = Object.getOwnPropertyDescriptor(Array.prototype, 'toReversed');
  try {
    // oxlint-disable-next-line no-extend-native
    Object.defineProperty(Array.prototype, 'toReversed', {
      configurable: true,
      writable: true,
      value: undefined,
    });
    const dataset = makeDataset();
    const summary = computeChannelSummary(dataset.videos);
    assert.deepEqual(
      summary.bottomPerformers.map((row) => row.videoId),
      ['video000001', 'video000002', 'video000003'],
    );
  } finally {
    if (descriptor) {
      // oxlint-disable-next-line no-extend-native
      Object.defineProperty(Array.prototype, 'toReversed', descriptor);
    }
  }
});

void test('TubeScope source modules compute channel and per-video metrics', () => {
  const dataset = makeDataset();
  assert.equal(dataset.summary.medianViews, 1000);
  assert.equal(dataset.summary.totalViews, 11100);
  assert.ok(dataset.videos[2].viewsPerDay > dataset.videos[0].viewsPerDay);
  assert.ok(viewsSkew(dataset.videos) > 1);
  assert.ok(consistencyCV(dataset.videos) > 0);
  const uploadPace = uploadsPerMonth(dataset.videos);
  assert.ok(uploadPace !== null && uploadPace > 0);
  assert.equal(distributionBuckets(dataset.videos).length, 6);
  assert.equal(durationSplit(dataset.videos).long.count, 2);
  assert.equal(uploadsPerMonth([dataset.videos[0]]), null);
});

void test('TubeScope source insight modules calculate schedule, tags, title words and velocity', () => {
  const rows = makeDataset().videos;
  const grid = bestTimeHeatmap(rows);
  assert.equal(grid.length, 7);
  assert.equal(grid[0].length, 24);
  assert.equal(topTags(rows)[0]?.tag, 'NASA');
  assert.equal(winningTitleWords(rows, 3, 10)[0]?.word, 'black');
  assert.equal(velocityLeaders(rows, 1)[0]?.viewCount, 10000);
});

void test('OpenOutlier original core preserves scoring, similarity and patterns', () => {
  assert.equal(getScoreBand(10), 'fire');
  assert.equal(computeMomentumScore(2, 100, 0, 1000), 4);
  assert.ok(
    similarityScore('James Webb discovers black holes', 'James Webb finds black holes') > 0.3,
  );
  assert.ok(
    summarizePatterns([
      { title: 'James Webb discovers black holes' },
      { title: 'James Webb finds black holes' },
    ]).includes('james'),
  );
});

void test('Channel Analyzer composes TubeScope reporting with subscriber-aware OpenOutlier ranking', () => {
  const result = buildChannelAnalysis(makeDataset());
  assert.equal(result.candidates.length, 3);
  assert.equal(result.candidates[0]?.row.videoId, 'video000003');
  assert.equal(result.candidates[0]?.band, 'fire');
  assert.equal(result.durationSplit.shorts.count, 1);
  assert.ok(result.bestTimes[0]?.uploadCount === 1);
  assert.ok(result.bestTimes.length > 0);
  assert.ok(result.relatedTitlePairs.length > 0);
  assert.ok(result.titlePatterns.length > 0);
});

void test('Channel resolution supports channel IDs and @handles', async () => {
  const channelId = 'UC1234567890123456789012';
  assert.equal(await resolveChannelId(channelId, 'test-key', async () => ({})), channelId);
  const resolved = await resolveChannelId('@NASA', 'test-key', async (url: string) => {
    assert.ok(url.includes('forHandle=NASA'));
    return { items: [{ id: channelId }] };
  });
  assert.equal(resolved, channelId);
});

void test('Channel collection fetches channel, upload playlist and video details before building a report', async () => {
  const channelId = 'UC1234567890123456789012';
  const now = new Date();
  const recentA = new Date(now.getTime() - 3 * 86_400_000).toISOString();
  const recentB = new Date(now.getTime() - 7 * 86_400_000).toISOString();
  const requests: string[] = [];
  const progress: Array<{ fetched: number; total: number }> = [];
  const fetchJson = async (url: string) => {
    requests.push(url);
    const parsed = new URL(url);
    const resource = parsed.pathname.split('/').pop();
    if (resource === 'channels') {
      return {
        items: [
          {
            id: channelId,
            snippet: {
              title: 'NASA Space Research',
              description: 'Public channel data',
              publishedAt: '2000-01-01T00:00:00Z',
              thumbnails: { default: { url: 'https://example.com/channel.jpg' } },
            },
            statistics: { subscriberCount: '1000000', viewCount: '500000000', videoCount: '2' },
            contentDetails: { relatedPlaylists: { uploads: 'UU123' } },
          },
        ],
      };
    }
    if (resource === 'playlistItems') {
      return {
        items: [
          { contentDetails: { videoId: 'video000001' } },
          { contentDetails: { videoId: 'video000002' } },
        ],
      };
    }
    if (resource === 'videos') {
      return {
        items: [
          {
            id: 'video000001',
            snippet: {
              title: 'James Webb finds a new galaxy',
              publishedAt: recentA,
              tags: ['NASA', 'Webb'],
              thumbnails: { medium: { url: 'https://example.com/a.jpg' } },
            },
            statistics: { viewCount: '150000', likeCount: '7000', commentCount: '300' },
            contentDetails: { duration: 'PT8M30S', definition: 'hd', caption: 'true' },
          },
          {
            id: 'video000002',
            snippet: {
              title: 'What did the telescope discover?',
              publishedAt: recentB,
              tags: ['NASA'],
              thumbnails: { medium: { url: 'https://example.com/b.jpg' } },
            },
            statistics: { viewCount: '60000' },
            contentDetails: { duration: 'PT2M00S', definition: 'hd', caption: 'false' },
          },
        ],
      };
    }
    throw new Error('Unexpected mocked YouTube endpoint: ' + resource);
  };
  const result = await loadChannelAnalysis(channelId, 'test-api-key', fetchJson, (fetched, total) =>
    progress.push({ fetched, total }),
  );
  assert.equal(result.dataset.channel.title, 'NASA Space Research');
  assert.equal(result.dataset.videos.length, 2);
  assert.equal(result.dataset.summary.medianViews, 105000);
  assert.equal(result.candidates.length, 2);
  assert.equal(result.durationSplit.shorts.count, 1);
  assert.equal(result.dataset.videos[1]?.likesAvailable, false);
  assert.equal(result.dataset.videos[1]?.commentsAvailable, false);
  assert.equal(requests.length, 3);
  assert.ok(progress.some((item) => item.fetched === 2));
});

void test('Channel collection reports empty or malformed public channel responses instead of displaying false zero metrics', async () => {
  const expectedChannelId = 'UC1234567890123456789012';
  const fetchJson = async (url: string) => {
    assert.ok(url.includes(expectedChannelId));
    return { items: [] };
  };
  await assert.rejects(
    loadChannelAnalysis('UC1234567890123456789012', 'test-api-key', fetchJson),
    /public channel details|No public uploads/,
  );
});

void test('Channel reporting excludes unavailable view counts from winning title words and marks undefined ratios unavailable', () => {
  const dataset = makeDataset();
  const unavailableRows = dataset.videos.map((row, index) => ({
    ...row,
    title: 'HiddenOnlyToken' + index + ' private metrics unavailable',
    viewCount: 0,
    likeCount: 0,
    commentCount: 0,
    viewsAvailable: false,
    likesAvailable: false,
    commentsAvailable: false,
    viewsPerDay: 0,
    outlierScore: 0,
  }));
  const summary = computeChannelSummary(unavailableRows);
  const analysis = buildChannelAnalysis({ ...dataset, videos: unavailableRows, summary });

  assert.deepEqual(analysis.winningTitleWords, []);
  assert.equal(analysis.viewsSkew, null);
  assert.equal(analysis.consistencyCV, null);
  assert.deepEqual(analysis.relatedTitlePairs, []);

  const zeroViewRows = dataset.videos.map((row) => ({
    ...row,
    title: 'Zero view sample has no winner',
    viewCount: 0,
    viewsPerDay: 0,
    outlierScore: 0,
  }));
  const zeroViewSummary = computeChannelSummary(zeroViewRows);
  const zeroViewAnalysis = buildChannelAnalysis({
    ...dataset,
    videos: zeroViewRows,
    summary: zeroViewSummary,
  });
  assert.deepEqual(zeroViewAnalysis.winningTitleWords, []);

  const missingDurationAnalysis = buildChannelAnalysis({
    ...dataset,
    videos: [{ ...dataset.videos[0], durationSeconds: 0 }],
    summary: computeChannelSummary([{ ...dataset.videos[0], durationSeconds: 0 }]),
  });
  assert.equal(missingDurationAnalysis.candidates[0]?.contentType, 'unknown');
});

void test('TubeScope channel metadata distinguishes hidden subscriber counts from an actual zero', async () => {
  const channelId = 'UC1234567890123456789012';
  const channel = await fetchChannelMeta(
    async (url: string) => {
      assert.ok(url.includes(encodeURIComponent(channelId)));
      return {
        items: [
          {
            id: channelId,
            snippet: { title: 'Hidden Subscriber Channel' },
            statistics: { videoCount: '12', viewCount: '3456' },
            contentDetails: { relatedPlaylists: { uploads: 'UU123' } },
          },
        ],
      };
    },
    'test-api-key',
    channelId,
  );

  assert.equal(channel.subscriberCount, 0);
  assert.equal(channel.subscriberCountAvailable, false);
  assert.equal(channel.videoCountAvailable, true);
});

void test('Channel API adapter uses the platform URL polyfill instead of requiring a global URL', async () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'URL');
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    if (typeof input !== 'string') throw new Error('Expected a URL string in the fetch mock.');
    const rawUrl = input;
    assert.equal(rawUrl.includes('key='), false);
    assert.equal(new Headers(init?.headers).get('X-Goog-Api-Key'), 'test-secret-key');
    return new Response(JSON.stringify({ items: [] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  try {
    Object.defineProperty(globalThis, 'URL', {
      configurable: true,
      writable: true,
      value: undefined,
    });
    const fetchJson = createChannelFetchJson(() => undefined);
    const result = await fetchJson(
      'https://www.googleapis.com/youtube/v3/channels?part=id&key=test-secret-key',
    );
    assert.deepEqual(result, { items: [] });
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'URL', descriptor);
    globalThis.fetch = originalFetch;
  }
});

void test('Channel API adapter moves API keys out of request URLs and into the Google API header', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const rawUrl =
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const url = new URL(rawUrl);
    assert.equal(url.searchParams.has('key'), false);
    assert.equal(new Headers(init?.headers).get('X-Goog-Api-Key'), 'test-secret-key');
    return new Response(JSON.stringify({ items: [] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  try {
    const fetchJson = createChannelFetchJson(() => undefined);
    const result = await fetchJson(
      'https://www.googleapis.com/youtube/v3/channels?part=id&key=test-secret-key',
    );
    assert.deepEqual(result, { items: [] });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

void test('Channel API adapter checks stale-key preconditions before making a request', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalled = false;
  globalThis.fetch = async () => {
    fetchCalled = true;
    return new Response(JSON.stringify({ items: [] }), { status: 200 });
  };
  try {
    const fetchJson = createChannelFetchJson(
      () => undefined,
      15_000,
      () => {
        throw new Error('The YouTube API key changed during this scan.');
      },
    );
    await assert.rejects(
      fetchJson('https://www.googleapis.com/youtube/v3/channels?key=stale-key'),
      /API key changed/,
    );
    assert.equal(fetchCalled, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

void test('Channel API adapter times out and records uncertain quota when no response arrives', async () => {
  const originalFetch = globalThis.fetch;
  const charges: Array<{
    units: number;
    buckets: {
      detailRequests?: number;
      uncertainRequests?: number;
      uncertainGeneralRequests?: number;
    };
  }> = [];
  globalThis.fetch = (_: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      const abort = () => {
        const error = new Error('Aborted');
        error.name = 'AbortError';
        reject(error);
      };
      if (signal?.aborted) abort();
      else signal?.addEventListener('abort', abort, { once: true });
    });

  try {
    const fetchJson = createChannelFetchJson(
      (units, buckets) => charges.push({ units, buckets }),
      10,
    );
    await assert.rejects(
      fetchJson('https://example.test/youtube/v3/channels', undefined),
      TimeoutError,
    );
    assert.deepEqual(charges, [
      {
        units: 0,
        buckets: { uncertainRequests: 1, uncertainGeneralRequests: 1 },
      },
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

void test('Channel resolution rejects URL substrings hosted by non-YouTube domains', async () => {
  const channelId = 'UC1234567890123456789012';
  const maliciousInputs = [
    `https://attacker.example/youtube.com/channel/${channelId}`,
    'https://attacker.example/path/youtube.com/@NASA',
  ];
  for (const input of maliciousInputs) {
    await assert.rejects(
      resolveChannelId(input, 'test-key', async () => ({ items: [{ id: channelId }] })),
      /Enter a channel ID|could not resolve|valid YouTube/i,
    );
  }
  const resolved = await resolveChannelId(
    'https://m.youtube.com/@NASA/videos',
    'test-key',
    async (url: string) => {
      assert.ok(url.includes('forHandle=NASA'));
      return { items: [{ id: channelId }] };
    },
  );
  assert.equal(resolved, channelId);
});

void test('live feed-health validation is a required CI gate, not an advisory job', async () => {
  const workflow = await readFile(
    new URL('../.github/workflows/checks.yml', import.meta.url),
    'utf8',
  );
  const lines = workflow.split(/\r?\n/);
  const jobStart = lines.findIndex((line) => /^  feed-health:\s*$/.test(line));
  assert.ok(jobStart >= 0, 'feed-health job should exist');
  const jobLines = [lines[jobStart]];
  for (const line of lines.slice(jobStart + 1)) {
    if (/^  [A-Za-z0-9_-]+:\s*$/.test(line)) break;
    jobLines.push(line);
  }
  const jobBlock = jobLines.join('\n');
  assert.doesNotMatch(jobBlock, /^    continue-on-error:\s*true\s*$/m);
});

void test('Expo dependency compatibility is a required CI and release gate', async () => {
  const paths = ['../.github/workflows/checks.yml'];
  for (const path of paths) {
    const workflow = await readFile(new URL(path, import.meta.url), 'utf8');
    assert.doesNotMatch(
      workflow,
      /^\s*continue-on-error:\s*true\s*$/m,
      `${path} must not suppress Expo compatibility check failures`,
    );
  }
});

void test('Expo Metro resolves the WebSocketServer export required by Expo SDK 58', () => {
  const localRequire = createRequire(import.meta.url);
  const expoPackage = localRequire.resolve('expo/package.json');
  const expoRequire = createRequire(expoPackage);
  const expoCliPackage = expoRequire.resolve('@expo/cli/package.json');
  const cliRequire = createRequire(expoCliPackage);
  const wsModule: unknown = cliRequire('ws');
  if (
    (typeof wsModule !== 'object' && typeof wsModule !== 'function') ||
    wsModule === null ||
    !('WebSocketServer' in wsModule)
  ) {
    assert.fail(
      'Expo CLI Metro requires ws v8 WebSocketServer; a global ws v7 override breaks release bundling',
    );
  }
  assert.equal(
    typeof Reflect.get(wsModule, 'WebSocketServer'),
    'function',
    'Expo CLI Metro requires ws v8 WebSocketServer; a global ws v7 override breaks release bundling',
  );
});

void test('Channel Analyzer passes fetched YouTube descriptions to the shared bilingual VideoCard', async () => {
  const response = {
    items: [
      {
        id: 'video000001',
        snippet: {
          title: 'James Webb discovers a black hole',
          description: 'NASA explains the new observations and the scientific context.',
          publishedAt: '2026-12-01T05:00:00Z',
          tags: ['NASA'],
          categoryId: '28',
          thumbnails: { high: { url: 'https://i.ytimg.com/vi/video000001/hqdefault.jpg' } },
        },
        statistics: { viewCount: '1000', likeCount: '50', commentCount: '4' },
        contentDetails: { duration: 'PT7M', definition: 'hd', caption: 'true' },
      },
    ],
  };
  const rows = await fetchVideosByIds(async () => response, 'test-key', ['video000001']);
  const fetchedDescription = rows[0]?.description;
  assert.equal(
    fetchedDescription,
    'NASA explains the new observations and the scientific context.',
    'the YouTube video description must survive channel collection for translation',
  );

  const analyzer = await readFile(new URL('../app/channel-analyzer.tsx', import.meta.url), 'utf8');
  const videoCard = await readFile(
    new URL('../components/scout/VideoCard.tsx', import.meta.url),
    'utf8',
  );
  assert.match(analyzer, /import \{ VideoCard \} from ['"]@\/components\/scout\/VideoCard['"]/);
  assert.match(analyzer, /description:\s*row\.description/);
  assert.match(analyzer, /<VideoCard[\s\S]*?video=\{video\}/);
  assert.match(videoCard, /title=\{bilingual \? ['"]EN \+ FA['"] : ['"]Bilingual['"]\}/);
  assert.match(videoCard, /translateVideo\(video(?:,\s*[^)]+)?\)/);
});

void test('Chaquopy requirements and Python sources resolve from the Android module project directory', async () => {
  const buildFile = new URL('../modules/scout-python/android/build.gradle', import.meta.url);
  const gradle = await readFile(buildFile, 'utf8');
  const requirementsPath = gradle.match(/install\(["']-r["'],\s*["']([^"']+)["']\)/)?.[1];
  const pythonSourcePath = gradle.match(/srcDir\(["']([^"']+)["']\)/)?.[1];

  assert.ok(requirementsPath, 'Chaquopy must declare its requirements file');
  assert.ok(pythonSourcePath, 'Chaquopy must declare its Python source directory');

  const moduleProjectDir = dirname(fileURLToPath(buildFile));
  await access(resolve(moduleProjectDir, requirementsPath));
  await access(resolve(moduleProjectDir, pythonSourcePath, 'scout.py'));
});

void test('Python YouTube Scout is embedded for Android through Chaquopy and exposed by the native bridge', async () => {
  const [config, plugin, moduleConfig, moduleGradle, bridge, coordinator, screen, radar, workflow] =
    await Promise.all([
      readFile(new URL('../app.config.ts', import.meta.url), 'utf8'),
      readFile(new URL('../plugins/with-scout-python.js', import.meta.url), 'utf8'),
      readFile(new URL('../modules/scout-python/expo-module.config.json', import.meta.url), 'utf8'),
      readFile(new URL('../modules/scout-python/android/build.gradle', import.meta.url), 'utf8'),
      readFile(new URL('../lib/scout/python-scout.ts', import.meta.url), 'utf8'),
      readFile(new URL('../lib/scout/scan-coordinator.ts', import.meta.url), 'utf8'),
      readFile(new URL('../app/python-scout.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../app/(tabs)/opportunity-radar.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../.github/workflows/checks.yml', import.meta.url), 'utf8'),
    ]);

  assert.match(config, /with-scout-python/);
  assert.match(plugin, /CHAQUOPY_VERSION = ['"]17\.2\.0['"]/);
  assert.match(plugin, /com\.chaquo\.python:gradle:/);
  assert.doesNotMatch(
    plugin,
    /withAppBuildGradle/,
    'Chaquopy must not also be applied to the app module',
  );
  assert.match(moduleConfig, /ScoutPythonModule/);
  assert.match(moduleGradle, /apply plugin: ['"]com\.chaquo\.python['"]/);
  assert.match(moduleGradle, /version = ['"]3\.11['"]/);
  assert.match(
    moduleGradle,
    /android\s*\{[\s\S]*?defaultConfig\s*\{[\s\S]*?ndk\s*\{[\s\S]*?abiFilters\s+['"]arm64-v8a['"]/,
    'Chaquopy requires an explicit ARM64 ABI filter in the Android module which owns its Python runtime',
  );
  assert.match(
    moduleGradle,
    /install\(['"]-r['"], ['"]\.\.\/\.\.\/\.\.\/tools\/youtube-scout\/requirements\.txt['"]\)/,
  );
  assert.match(moduleGradle, /srcDir\(['"]\.\.\/\.\.\/\.\.\/tools\/youtube-scout\/scripts['"]\)/);
  assert.doesNotMatch(
    moduleGradle,
    /chaquopy_java/,
    'The Chaquopy plugin supplies the runtime; do not add a duplicate binary dependency',
  );
  assert.match(bridge, /requireNativeModule/);
  assert.match(bridge, /analyzeTopic/);
  assert.match(bridge, /shareWorkbook/);
  assert.match(`${screen}\n${coordinator}`, /runAndroidPythonScout/);
  assert.match(screen, /startPythonScan/);
  assert.match(screen, /shareAndroidPythonWorkbook/);
  assert.match(radar, /router\.push\('\/python-scout'\)/);
  assert.match(workflow, /setup-python@v6/);
  assert.match(workflow, /ScoutPythonModule/);
});

void test('Android Release CI installs and verifies the exact API 37.0 platform and signing tools', async () => {
  const workflow = await readFile(
    new URL('../.github/workflows/checks.yml', import.meta.url),
    'utf8',
  );
  assert.ok(workflow.includes("grep -Eq '^[[:space:]]*platforms/android-37\\.0[[:space:]]'"));
  assert.ok(workflow.includes("grep -Eq '^[[:space:]]*platforms;android-37\\.0([[:space:]]|$)'"));
  assert.ok(workflow.includes('platforms/android-37.0'));
  assert.ok(workflow.includes('"platforms;android-37.0"'));
  assert.equal(workflow.includes('platforms/android-37 \\\\'), false);
  assert.equal(workflow.includes('"platforms;android-37"'), false);
  assert.ok(workflow.includes('test -s "$sdk_root/platforms/android-37.0/android.jar"'));
  assert.ok(workflow.includes('test -x "$sdk_root/build-tools/37.0.0/apksigner"'));
  assert.ok(workflow.includes('test -x "$sdk_root/build-tools/37.0.0/zipalign"'));
});
