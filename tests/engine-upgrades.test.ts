import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { buildChannelAnalysis } from '../lib/scout/channel-analysis';
import { computeNewsContentGaps } from '../lib/scout/content-gap';
import type { Story } from '../lib/scout/feed';
import { analyzeOpportunityVideos } from '../lib/scout/opportunity';
import {
  normalizeResearchText,
  summarizePatterns,
  summarizePhrases,
  titleFormat,
  tokenizeTitle,
} from '../lib/scout/vendor/openoutlier-scoring';
import { computeChannelSummary, computeVideoRows } from '../lib/scout/vendor/tubescope/lib/metrics';
import type { ChannelDataset, RawVideo } from '../lib/scout/vendor/tubescope/types';
import { clearVideoCache, fetchChannelSubscribers, type Video } from '../lib/scout/youtube';

function makeRawVideo(id: string, title: string, publishedAt: string, views: number): RawVideo {
  return {
    videoId: id,
    title,
    publishedAt,
    viewCount: views,
    likeCount: Math.round(views * 0.04),
    commentCount: Math.round(views * 0.01),
    durationSeconds: 600,
    definition: 'hd',
    caption: true,
    tags: ['space'],
    categoryId: '28',
    thumbnail: '',
  };
}

function makeVideo(
  id: string,
  title: string,
  views: number,
  duration: string,
  ageDays: number,
  now: number,
  channelId?: string,
  channel = 'Space Channel',
): Video {
  return {
    id,
    title,
    description: '',
    channel,
    ...(channelId ? { channelId } : {}),
    date: new Date(now - ageDays * 86_400_000).toISOString(),
    duration,
    stats: [
      { label: 'views', count: String(views) },
      { label: 'likes', count: String(Math.round(views * 0.03)) },
      { label: 'comments', count: String(Math.round(views * 0.005)) },
    ],
  };
}

void test('Stage 1 — Arabic/Persian normalization, unified stopwords, query-aware hooks, phrases, and titleFormat', () => {
  assert.equal(normalizeResearchText('كشف تلسكوپ جيمز وب'), 'کشف تلسکوپ جیمز وب');
  const tokens = tokenizeTitle('چگونه كشف جديد تلسكوپ ميشود و می‌كند');
  assert.ok(tokens.includes('تلسکوپ'));
  assert.ok(!tokens.includes('چگونه'));
  assert.ok(!tokens.includes('میشود'));
  assert.ok(!tokens.includes('می‌کند'));

  const titles = [
    { title: 'James Webb reveals exoplanet clouds' },
    { title: 'James Webb tracks exoplanet storms' },
    { title: 'James Webb exoplanet update' },
  ];
  const hooks = summarizePatterns(titles, { excludeQuery: 'James Webb' });
  assert.ok(!hooks.includes('james'));
  assert.ok(!hooks.includes('webb'));
  assert.equal(hooks[0], 'exoplanet');

  const phrases = summarizePhrases(titles, { excludeQuery: 'James Webb' });
  assert.ok(!phrases.includes('james webb'));
  assert.ok(
    summarizePhrases([
      { title: 'Starship launch clears tower' },
      { title: 'SpaceX Starship launch telemetry' },
    ]).includes('starship launch'),
  );

  assert.equal(titleFormat('Top 5 exoplanets found'), 'number-led');
  assert.equal(titleFormat('رازهای ۵ کشف جدید ناسا'), 'number-led');
  assert.equal(titleFormat('تجربه من از رصد ماه'), 'personal-story');
  assert.equal(titleFormat('I’ve tracked every launch this year'), 'personal-story');
  assert.equal(titleFormat('منظومه شمسی چقدر بزرگ است'), 'statement');
});

void test('Stage 1 — TubeScope summary and Channel Analyzer rank upload windows by median and prefer multi-upload slots', () => {
  // Friday has 2 consistent uploads at 14:00 (median 50k); Tuesday has 4 weak uploads at 10:00 (median 12k, sum 56k).
  // Old sum-based logic picked Tuesday; median-based logic picks Friday.
  const raw: RawVideo[] = [
    makeRawVideo('t1', 'Starship launch test', '2026-11-03T10:00:00Z', 10000),
    makeRawVideo('t2', 'Starship launch update', '2026-11-10T10:00:00Z', 12000),
    makeRawVideo('t3', 'Starship launch recap', '2026-11-17T10:00:00Z', 12000),
    makeRawVideo('t4', 'Starship launch view', '2026-11-24T10:00:00Z', 22000),
    makeRawVideo('f1', 'James Webb image', '2026-11-06T14:00:00Z', 45000),
    makeRawVideo('f2', 'James Webb discovery', '2026-11-13T14:00:00Z', 55000),
    // Single lucky Sunday spike should NOT beat reliable multi-upload Friday window
    makeRawVideo('s1', 'Lucky viral clip', '2026-11-15T18:00:00Z', 300000),
  ];
  const rows = computeVideoRows(raw, new Date('2026-12-01T00:00:00Z'));
  const summary = computeChannelSummary(rows);
  assert.equal(summary.bestDayOfWeek, 'Friday');
  assert.equal(summary.bestHourUTC, 14);

  const dataset: ChannelDataset = {
    channel: {
      id: 'UCtestChannel000000001',
      title: 'Space Test',
      description: '',
      publishedAt: '2020-01-01T00:00:00Z',
      subscriberCount: 50000,
      totalViewCount: 500000,
      videoCount: raw.length,
      uploadsPlaylistId: 'UUtest',
      thumbnail: '',
    },
    summary,
    videos: rows,
    generatedAt: '2026-12-01T00:00:00Z',
  };
  const analysis = buildChannelAnalysis(dataset);
  assert.equal(analysis.bestTimes[0]?.day, 'Friday');
  assert.equal(analysis.bestTimes[0]?.lowSample, false);
  assert.equal(analysis.bestTimes[0]?.medianViews, 50000);
  assert.ok(analysis.titlePhrases.includes('starship launch'));
  assert.equal(analysis.sampleConfidence, 'low');
});

void test('Stage 1 & 2 — Opportunity Radar uses peer Short/Long medians, subscriber adjustment, and cross-channel similarPairs', () => {
  const now = Date.parse('2026-12-20T00:00:00Z');
  const videos: Video[] = [
    // 4 Shorts (<= 180s) around 200k median
    makeVideo(
      's1',
      'Quick rocket launch',
      200000,
      '0:45',
      2,
      now,
      'UCshort111111111111111',
      'Short One',
    ),
    makeVideo(
      's2',
      'Fast booster catch',
      200000,
      '0:55',
      2,
      now,
      'UCshort222222222222222',
      'Short Two',
    ),
    makeVideo(
      's3',
      'Orbit burn clip',
      180000,
      '1:00',
      2,
      now,
      'UCshort333333333333333',
      'Short Three',
    ),
    makeVideo(
      's4',
      'Mars dust reel',
      220000,
      '0:50',
      2,
      now,
      'UCshort444444444444444',
      'Short Four',
    ),
    // 4 Long-form (> 180s) around 20k median, where one small channel matches a huge channel's views
    makeVideo(
      'l1',
      'Artemis lunar mission deep dive',
      20000,
      '12:00',
      2,
      now,
      'UCsmall111111111111111',
      'Small Creator',
    ),
    makeVideo(
      'l2',
      'Artemis lunar mission full guide',
      20000,
      '14:00',
      2,
      now,
      'UChuge2222222222222222',
      'Huge Network',
    ),
    makeVideo(
      'l3',
      'Artemis lunar mission series part 1',
      18000,
      '11:00',
      2,
      now,
      'UCsame3333333333333333',
      'Same Creator',
    ),
    makeVideo(
      'l4',
      'Artemis lunar mission series part 2',
      22000,
      '11:30',
      2,
      now,
      'UCsame3333333333333333',
      'Same Creator',
    ),
  ];

  const analysis = analyzeOpportunityVideos(videos, now, {
    query: 'Artemis',
    subscriberCounts: {
      UCsmall111111111111111: 15_000,
      UChuge2222222222222222: 2_000_000,
    },
  });

  const smallLong = analysis.candidates.find((c) => c.video.id === 'l1');
  const hugeLong = analysis.candidates.find((c) => c.video.id === 'l2');
  const shortItem = analysis.candidates.find((c) => c.video.id === 's1');

  assert.equal(shortItem?.baselineKind, 'short');
  assert.equal(smallLong?.baselineKind, 'long');
  assert.equal(analysis.subscribersLoaded, true);
  assert.ok((smallLong?.momentumScore ?? 0) > (hugeLong?.momentumScore ?? 0));
  assert.ok(smallLong?.scoreReasons.includes('small-ch boost'));
  assert.ok(!analysis.topPatterns.includes('artemis'));

  // Same Creator's part 1 & part 2 must NOT appear as a cross-channel trend pair.
  assert.ok(
    analysis.similarPairs.every(
      (pair) =>
        !(pair.leftTitle.includes('series part') && pair.rightTitle.includes('series part')),
    ),
  );
  assert.ok(analysis.similarPairs.every((pair) => pair.crossChannel));
});

void test('Stage 2 — fetchChannelSubscribers batches channels.list, caches results, and omits hidden counts', async () => {
  clearVideoCache();
  const originalFetch = globalThis.fetch;
  let calls = 0;
  try {
    globalThis.fetch = async (input: RequestInfo | URL) => {
      calls += 1;
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      assert.ok(url.includes('/channels?'));
      return new Response(
        JSON.stringify({
          items: [
            {
              id: 'UCpub11111111111111111',
              statistics: { subscriberCount: '42000', hiddenSubscriberCount: false },
            },
            {
              id: 'UChid22222222222222222',
              statistics: { subscriberCount: '0', hiddenSubscriberCount: true },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    };

    const first = await fetchChannelSubscribers(
      ['UCpub11111111111111111', 'UCpub11111111111111111', 'UChid22222222222222222'],
      'fake-key',
    );
    assert.equal(calls, 1);
    assert.equal(first.UCpub11111111111111111, 42000);
    assert.equal('UChid22222222222222222' in first, false);

    // Cached repeat costs 0 additional API requests.
    const second = await fetchChannelSubscribers(
      ['UCpub11111111111111111', 'UChid22222222222222222'],
      'fake-key',
    );
    assert.equal(calls, 1);
    assert.equal(second.UCpub11111111111111111, 42000);
  } finally {
    globalThis.fetch = originalFetch;
    clearVideoCache();
  }
});

void test('Stage 3 — computeNewsContentGaps surfaces multi-source untracked space news stories above covered topics', () => {
  const now = Date.parse('2026-12-20T12:00:00Z');
  const stories: Story[] = [
    {
      id: 'st-europa-1',
      title: 'Europa Clipper detects subsurface plume signal',
      url: 'https://example.org/europa-1',
      source: 'NASA',
      publisher: 'NASA',
      official: true,
      summary: '',
      body: '',
      date: now - 3 * 3_600_000,
    },
    {
      id: 'st-europa-2',
      title: 'Europa Clipper subsurface plume signal confirmed by mission team',
      url: 'https://example.org/europa-2',
      source: 'Space.com',
      publisher: 'Space.com',
      official: false,
      summary: '',
      body: '',
      date: now - 2 * 3_600_000,
    },
    {
      id: 'st-starship-1',
      title: 'Starship orbital test launch recap',
      url: 'https://example.org/starship-1',
      source: 'SpaceNews',
      publisher: 'SpaceNews',
      official: false,
      summary: '',
      body: '',
      date: now - 5 * 3_600_000,
    },
  ];
  const videos: Video[] = [
    makeVideo('v1', 'Starship orbital test launch explained', 100000, '10:00', 1, now),
    makeVideo('v2', 'Starship orbital test launch highlights', 120000, '12:00', 1, now),
    makeVideo('v3', 'Starship orbital test launch reactions', 150000, '15:00', 1, now),
  ];

  const gaps = computeNewsContentGaps(stories, videos, { now, maxItems: 4 });
  assert.ok(gaps.length >= 1);
  assert.equal(gaps[0]?.coverageStatus, 'untracked');
  assert.equal(gaps[0]?.storyCount, 2);
  assert.ok(gaps[0]?.query.includes('europa'));
  assert.ok(!gaps.some((gap) => gap.query.includes('starship')));
});
