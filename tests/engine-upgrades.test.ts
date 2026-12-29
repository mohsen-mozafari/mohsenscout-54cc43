import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { buildChannelAnalysis } from '../lib/scout/channel-analysis';
import { classifyNewsContentGaps, computeNewsContentGaps } from '../lib/scout/content-gap';
import { cleanRssNoise, type Story } from '../lib/scout/feed';
import { readFileSync } from 'node:fs';
import { resolve as resolvePath } from 'node:path';
import {
  buildArxivSearchQuery,
  deriveEnglishSeedTerms,
  finalizeSearchQuery,
  isArxivUrl,
  isGoogleNewsWrapperUrl,
  sameTopicRecent,
} from '../lib/scout/live-research-types';
import { analyzeOpportunityVideos } from '../lib/scout/opportunity';
import {
  buildProjectPrompt,
  LARGE_PROMPT_CHAR_LIMIT,
  PROMPT_MODES,
  PROMPT_TONES,
} from '../lib/scout/project-prompt';
import { hydrateResearchSections, replayPreReadyMutations } from '../lib/scout/research-store';
import { formatProjectMarkdown } from '../lib/scout/research-utils';
import {
  buildStudioMetaParts,
  resolveStudioProject,
  resolveWorkflowCopyLabel,
} from '../lib/scout/prompt-studio';
import { VOICE_CARD_PRESETS } from '../lib/scout/voice-card';
import {
  extractCaptionTracksFromInnertubeJson,
  extractCaptionTracksFromWatchHtml,
  extractChaptersFromDescription,
  parseTimedTextPayload,
} from '../lib/scout/youtube-transcripts';
import {
  ensureResolvedPhotosHydrated,
  flushResolvedPhotosNow,
  schedulePersistResolvedPhotos,
} from '../lib/scout/resolved-photos';
import { isPrivateOrLocalHostname, isPublicHttpUrl } from '../lib/scout/url-safety';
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

void test('Upgrade — shared URL safety blocks reserved hosts and keeps public HTTPS URLs allowed', () => {
  for (const host of [
    'localhost',
    'api.localhost.',
    'printer.local',
    'metadata.internal',
    '127.0.0.1',
    '10.0.0.5',
    '172.16.4.1',
    '192.168.1.9',
    '169.254.169.254',
    '100.64.0.1',
    '::1',
    '::',
    'fe80::1',
    'fc00::1',
    'ff02::1',
    '::ffff:127.0.0.1',
    '::ffff:7f00:1',
  ]) {
    assert.equal(isPrivateOrLocalHostname(host), true, `Expected blocked host: ${host}`);
  }
  assert.equal(isPrivateOrLocalHostname('www.nasa.gov'), false);
  assert.equal(isPublicHttpUrl('https://www.nasa.gov/image.jpg'), true);
  assert.equal(isPublicHttpUrl('http://127.0.0.1:8080/feed.xml'), false);
  assert.equal(isPublicHttpUrl('ftp://www.nasa.gov/feed.xml'), false);
});

void test('Upgrade — resolved-photos keeps dirty=true when setItem rejects and succeeds on retry', async () => {
  const originalGetItem = AsyncStorage.getItem.bind(AsyncStorage);
  const originalSetItem = AsyncStorage.setItem.bind(AsyncStorage);
  let attempts = 0;
  let shouldFail = true;
  try {
    AsyncStorage.getItem = async () => null;
    AsyncStorage.setItem = async () => {
      attempts += 1;
      if (shouldFail) throw new Error('disk write failed');
    };
    ensureResolvedPhotosHydrated();
    await new Promise((resolve) => setTimeout(resolve, 25));

    schedulePersistResolvedPhotos();
    await assert.rejects(() => flushResolvedPhotosNow(), /disk write failed/);
    assert.equal(attempts, 1);

    shouldFail = false;
    await flushResolvedPhotosNow();
    assert.equal(attempts, 2);
  } finally {
    AsyncStorage.getItem = originalGetItem;
    AsyncStorage.setItem = originalSetItem;
  }
});

void test('Upgrade — Channel Analyzer computes peer Short/Long outliers and re-baselines recent windowDays', () => {
  const now = new Date('2026-12-20T00:00:00Z');
  const makeTyped = (
    id: string,
    title: string,
    daysAgo: number,
    views: number,
    duration: number,
  ): RawVideo => ({
    ...makeRawVideo(id, title, new Date(now.getTime() - daysAgo * 86_400_000).toISOString(), views),
    durationSeconds: duration,
  });
  const raw: RawVideo[] = [
    // 4 Shorts (<=180s) around 200k median
    makeTyped('sh1', 'Quick rocket launch', 10, 200000, 45),
    makeTyped('sh2', 'Quick rocket catch', 20, 200000, 50),
    makeTyped('sh3', 'Booster burn clip', 30, 180000, 55),
    makeTyped('sh4', 'Orbital short winner', 40, 220000, 40),
    // 4 Long-form (>180s) inside 180d around 20k median, plus 1 old viral video (400d ago)
    makeTyped('lg1', 'Mars colony deep analysis', 15, 20000, 900),
    makeTyped('lg2', 'Mars colony engine guide', 25, 20000, 920),
    makeTyped('lg3', 'Mars colony power system', 35, 18000, 880),
    makeTyped('lg4', 'Mars colony breakout study', 45, 44000, 960),
    makeTyped('old1', 'Legacy viral documentary', 400, 2_000_000, 1200),
  ];
  const rows = computeVideoRows(raw, now);
  const dataset: ChannelDataset = {
    channel: {
      id: 'UCpeerWindow000000001',
      title: 'Peer Test',
      description: '',
      publishedAt: '2020-01-01T00:00:00Z',
      subscriberCount: 80000,
      totalViewCount: 3_000_000,
      videoCount: raw.length,
      uploadsPlaylistId: 'UUpeer',
      thumbnail: '',
    },
    summary: computeChannelSummary(rows),
    videos: rows,
    generatedAt: now.toISOString(),
  };

  const full = buildChannelAnalysis(dataset);
  const sh1 = full.candidates.find((c) => c.row.videoId === 'sh1');
  const lg4 = full.candidates.find((c) => c.row.videoId === 'lg4');
  assert.equal(sh1?.baselineKind, 'short');
  assert.equal(lg4?.baselineKind, 'long');
  assert.ok((lg4?.row.peerOutlierScore ?? 0) > 2);
  assert.ok(full.winningTitleWordsLong.length > 0);
  assert.ok(full.winningTitleWordsShort.length > 0);

  const recent = buildChannelAnalysis(dataset, dataset.channel.id, { windowDays: 180 });
  assert.equal(recent.windowDays, 180);
  assert.ok(!recent.candidates.some((c) => c.row.videoId === 'old1'));
  assert.equal(recent.dataset.videos.length, 8);
  // Original cached dataset must stay unmutated.
  assert.equal(dataset.videos.length, 9);
});

void test('Upgrade — Content Gaps match bilingual glossary entries, deduplicate extraVideos, and split on-topic vs fresh', () => {
  const now = Date.parse('2026-12-20T12:00:00Z');
  const stories: Story[] = [
    {
      id: 'jwst-fa',
      title: 'James Webb telescope discovers water vapor',
      url: 'https://example.org/jwst-water',
      source: 'NASA',
      publisher: 'NASA',
      official: true,
      summary: '',
      body: '',
      date: now - 2 * 3_600_000,
    },
    {
      id: 'jwst-mirror',
      title: 'James Webb mirror calibration milestone announced',
      url: 'https://example.org/jwst-mirror',
      source: 'ESA',
      publisher: 'ESA',
      official: true,
      summary: '',
      body: '',
      date: now - 3 * 3_600_000,
    },
    {
      id: 'titan-fresh',
      title: 'Dragonfly rotorcraft tests Titan dune sensors',
      url: 'https://example.org/dragonfly-titan',
      source: 'SpaceNews',
      publisher: 'SpaceNews',
      official: false,
      summary: '',
      body: '',
      date: now - 1 * 3_600_000,
    },
  ];
  const videos: Video[] = [
    makeVideo('fa1', 'کشف بخار آب توسط تلسکوپ جیمز وب', 90000, '10:00', 1, now),
    makeVideo('fa2', 'گزارش بخار آب در رصد جیمز وب', 110000, '11:00', 1, now),
  ];
  const extraVideos: Video[] = [
    makeVideo('fa3', 'تحلیل بخار آب تلسکوپ جیمز وب', 130000, '12:00', 1, now),
  ];

  const classified = classifyNewsContentGaps(stories, videos, {
    now,
    query: 'James Webb',
    glossary: [
      { id: 'g1', source: 'James Webb', target: 'جیمز وب' },
      { id: 'g2', source: 'water vapor', target: 'بخار آب' },
    ],
    extraVideos,
    maxItems: 4,
  });

  // Water vapor story is covered across Persian videos + extraVideos via glossary!
  assert.ok(!classified.allGaps.some((gap) => gap.id === 'jwst-fa'));
  assert.ok(classified.onTopicGaps.some((gap) => gap.id === 'jwst-mirror'));
  assert.ok(classified.freshHeadlines.some((gap) => gap.id === 'titan-fresh'));
});

void test('Upgrade — Opportunity Radar computes real cross-scan Velocity Delta and flags accelerating videos', () => {
  const now = Date.parse('2026-12-20T12:00:00Z');
  const videos: Video[] = [
    makeVideo('v-accel', 'Starship heat shield test', 120000, '10:00', 10, now),
    makeVideo('v-too-soon', 'Starship booster landing', 50000, '10:00', 10, now),
  ];
  const analysis = analyzeOpportunityVideos(videos, now, {
    previousSnapshots: {
      // 6 hours ago, gained +20,000 views => 80,000/day vs 12,000/day lifetime pace => accelerating!
      'v-accel': { views: 100000, capturedAt: now - 6 * 3_600_000 },
      // Only 5 minutes ago => ignored so immediate refreshes don't produce noisy deltas.
      'v-too-soon': { views: 49900, capturedAt: now - 5 * 60_000 },
    },
  });

  const accel = analysis.candidates.find((c) => c.video.id === 'v-accel');
  const tooSoon = analysis.candidates.find((c) => c.video.id === 'v-too-soon');
  assert.equal(accel?.viewsDelta, 20000);
  assert.equal(accel?.velocityDeltaPerDay, 80000);
  assert.ok(accel?.scoreReasons.includes('accelerating'));
  assert.equal(tooSoon?.viewsDelta, null);
  assert.equal(tooSoon?.velocityDeltaPerDay, null);
});

void test('Upgrade — formatProjectMarkdown exports summary stats, production tags, quotes, and matching glossary terms', () => {
  const story: Story = {
    id: 'st-1',
    title: 'James Webb captures exoplanet atmosphere',
    url: 'https://example.org/jwst-exo',
    source: 'NASA',
    publisher: 'NASA',
    official: true,
    summary: 'Spectroscopy details released.',
    body: '',
    date: Date.parse('2026-12-18T00:00:00Z'),
  };
  const md = formatProjectMarkdown({
    project: {
      id: 'p1',
      name: 'JWST Deep Dive',
      description: 'Episode outline',
      storyIds: ['st-1'],
      videoIds: ['vid-1'],
      createdAt: 1000,
      updatedAt: 2000,
    },
    stories: [story],
    videos: [
      {
        id: 'vid-1',
        title: 'Exoplanet data breakdown',
        description: '',
        channel: 'Space Lab',
        duration: '12:30',
        stats: [{ label: 'views', count: '45000' }],
      },
    ],
    annotations: {
      'story:st-1': {
        tag: 'Script',
        note: 'Open with spectrum graphic',
        quotes: ['A clear atmospheric signature was confirmed.'],
      },
    },
    timestampNotes: {
      'vid-1': [{ id: 'tn1', seconds: 95, text: 'Show light curve comparison', createdAt: 1500 }],
    },
    glossary: [
      { id: 'g1', source: 'James Webb', target: 'جیمز وب' },
      { id: 'g2', source: 'Unrelated Term', target: 'اصطلاح نامرتبط' },
    ],
  });

  assert.ok(md.includes('## Research Summary'));
  assert.ok(md.includes('1 note · 1 quote · 1 timestamp'));
  assert.ok(md.includes('Script: 1'));
  assert.ok(md.includes('2026-12-18'));
  assert.ok(md.includes('> "A clear atmospheric signature was confirmed."'));
  assert.ok(md.includes('## Key Glossary Terms'));
  assert.ok(md.includes('**James Webb** → جیمز وب'));
  assert.ok(!md.includes('Unrelated Term'));
});

void test('Prompt Builder — supports all 3 modes, 4 tones, anti-hallucination rules, and matching glossary only', () => {
  const story: Story = {
    id: 'st-prompt-1',
    title: 'James Webb detects methane on exoplanet',
    url: 'https://example.org/jwst-methane',
    source: 'NASA',
    publisher: 'NASA',
    official: true,
    summary: 'Methane signature reported in atmospheric spectrum.',
    body: '',
    date: Date.parse('2026-12-19T00:00:00Z'),
  };
  const baseInput = {
    project: {
      id: 'proj-p1',
      name: 'بررسی متان در سیاره فراخورشیدی',
      description: 'قسمت جدید کانال',
      storyIds: ['st-prompt-1'],
      videoIds: ['vid-p1'],
      createdAt: 1000,
      updatedAt: 2000,
    },
    stories: [story],
    videos: [
      {
        id: 'vid-p1',
        title: 'Spectroscopy explained',
        description: '',
        channel: 'Space Lab',
        duration: '10:00',
        stats: [{ label: 'views', count: '32000' }],
      },
    ],
    annotations: {
      'story:st-prompt-1': {
        tag: 'Script' as const,
        note: 'شروع با مقایسه زمین',
        quotes: ['A distinct methane band was observed.'],
      },
    },
    timestampNotes: {
      'vid-p1': [{ id: 't1', seconds: 42, text: 'Show chart', createdAt: 1200 }],
    },
    glossary: [
      { id: 'g1', source: 'James Webb', target: 'تلسکوپ جیمز وب' },
      { id: 'g2', source: 'Unrelated Rocket', target: 'موشک نامرتبط' },
    ],
  };

  const enrichedBase = {
    ...baseInput,
    videos: [
      {
        id: 'vid-p1',
        title: 'Spectroscopy explained',
        description:
          'Full breakdown of transmission spectra and JWST filters. Chapters: 00:00 Intro.',
        channel: 'Space Lab',
        date: '2026-12-10T00:00:00Z',
        duration: '10:00',
        hasCaptions: true,
        stats: [
          { label: 'views', count: '32000' },
          { label: 'likes', count: '1600' },
          { label: 'comments', count: '120' },
        ],
      },
    ],
    cachedArticles: {
      'st-prompt-1': {
        title: 'Webb detects methane',
        paragraphs: [
          'Astronomers using the James Webb Space Telescope observed a strong methane feature in the exoplanet atmosphere.',
          'Further follow-up observations are scheduled to refine abundance estimates.',
        ],
        fetchedAt: Date.parse('2026-12-20T00:00:00Z'),
      },
    },
    capturedAt: Date.parse('2026-12-21T00:00:00Z'),
  };

  // All 8 tones produce distinct voice instructions inside English YouTube output.
  const toneSamples = new Set<string>();
  for (const toneEntry of PROMPT_TONES) {
    const built = buildProjectPrompt({
      ...enrichedBase,
      mode: 'long',
      tone: toneEntry.id,
      targetLength: '18-25m',
      customFocus: 'Focus on uncertainty ranges',
    });
    assert.ok(built.prompt.includes(toneEntry.voiceProfile));
    assert.ok(built.prompt.includes('Focus on uncertainty ranges'));
    assert.ok(built.prompt.includes('2,700–3,800 spoken words'));
    toneSamples.add(built.prompt);
  }
  assert.equal(toneSamples.size, PROMPT_TONES.length);

  // All 4 modes succeed and enforce 100% pure-English main prompt + independent research + anti-AI voice + separate Persian audit.
  const persianScriptRe = /[\u0600-\u06FF]/;
  for (const modeEntry of PROMPT_MODES) {
    const pureEnglish = buildProjectPrompt({
      ...enrichedBase,
      project: {
        ...enrichedBase.project,
        name: 'JWST Methane Exoplanet Deep Dive',
        description: 'Flagship channel episode',
      },
      annotations: {
        'story:st-prompt-1': {
          tag: 'Script' as const,
          note: 'Open with Earth atmospheric comparison',
          quotes: ['A distinct methane band was observed.'],
        },
      },
      mode: modeEntry.id,
      tone: 'scientific',
    });
    assert.equal(
      persianScriptRe.test(pureEnglish.prompt),
      false,
      `Main English prompt (${modeEntry.id}) must contain zero Persian script characters`,
    );

    const built = buildProjectPrompt({
      ...enrichedBase,
      mode: modeEntry.id,
      tone: 'scientific',
    });
    assert.equal(built.isEmpty, false);
    if (modeEntry.id === 'short') {
      assert.ok(built.prompt.includes('VIRAL SUB-TOPIC LOCK & FAST VERIFICATION (SHORTS)'));
      assert.ok(
        built.prompt.includes('single sharpest paradox, anomaly, or counterintuitive visual fact'),
      );
    } else if (modeEntry.id === 'titles') {
      assert.ok(built.prompt.includes('PACKAGING & VIRAL SUB-TOPIC PROTOCOL (NO FULL SCRIPT)'));
    } else {
      assert.ok(
        built.prompt.includes(
          'AI-OWNED VIRAL TOPIC SELECTION, DEEP RESEARCH & OUTPERFORM PROTOCOL',
        ),
      );
      assert.ok(built.prompt.includes('20 minutes by watching the attached reference videos'));
    }
    assert.ok(built.prompt.includes('NATURAL HUMAN-VOICE & RETENTION RULES'));
    assert.ok(built.prompt.includes('BANNED AI vocabulary & clichés'));
    assert.ok(built.prompt.includes('Mandatory 2-Pass Internal Rewrite'));
    assert.ok(built.prompt.includes('Link Allowlist Rule'));
    assert.ok(built.prompt.includes('Verified URL Allowlist'));
    assert.ok(built.prompt.includes('Source Diversity'));
    assert.ok(built.prompt.includes('WEB SEARCH & LIVE CHECK'));
    assert.ok(built.prompt.includes('Preferred English Terminology'));
    assert.ok(!built.prompt.includes('تلسکوپ جیمز وب'));
    assert.ok(built.persianAuditPrompt.includes('فارسی محاوره‌ای، گوش‌پسند'));
    assert.ok(built.persianAuditPrompt.includes('هشدار قرمز لینک‌ها و منابع'));
    assert.ok(built.persianAuditPrompt.includes('جراحی ۴ نقطهٔ ماشینی‌شدن متن'));
    assert.ok(built.persianAuditPrompt.includes('عمق علمی و تازگی'));
    assert.ok(built.persianAuditPrompt.includes('تلسکوپ جیمز وب'));
    assert.ok(!built.persianAuditPrompt.includes('موشک نامرتبط'));
  }

  const longSci = buildProjectPrompt({
    ...enrichedBase,
    mode: 'long',
    tone: 'scientific',
  });
  assert.equal(longSci.isLarge, false);
  assert.equal(longSci.storyCount, 1);
  assert.equal(longSci.videoCount, 1);
  assert.equal(longSci.noteCount, 1);
  assert.equal(longSci.quoteCount, 1);
  assert.equal(longSci.timestampCount, 1);
  assert.equal(longSci.glossaryCount, 1);
  assert.equal(longSci.cachedArticleCount, 1);
  assert.ok(longSci.audit.verifiedUrlCount >= 1);
  assert.ok(longSci.wordCount > 250);
  assert.ok(longSci.audit.readinessScore >= 65);
  assert.equal(longSci.audit.readinessLevel, 'strong');
  assert.ok(longSci.prompt.includes('2026-12-10'));
  assert.ok(longSci.prompt.includes('2026-12-21'));
  assert.ok(longSci.prompt.includes('transmission spectra'));
  assert.ok(longSci.prompt.includes('cached offline full text'));
  assert.ok(longSci.prompt.includes('views/day'));
  assert.ok(longSci.prompt.includes('engagement'));
  assert.ok(longSci.prompt.includes('Official Agency/Institution'));
  assert.ok(longSci.prompt.includes('Brutal Red Team Self-Attack Loop'));
  assert.ok(longSci.prompt.includes('TOP (Packaging & Recommendations)'));
  assert.ok(longSci.prompt.includes('James Webb Space Telescope'));
  assert.ok(!longSci.prompt.includes('تلسکوپ جیمز وب'));
  assert.ok(!longSci.prompt.includes('موشک نامرتبط'));
  assert.ok(longSci.prompt.includes('WEB SEARCH & LIVE CHECK'));

  const shortCasual = buildProjectPrompt({
    ...enrichedBase,
    mode: 'short',
    tone: 'casual',
    targetLength: '30-45s',
  });
  assert.ok(shortCasual.prompt.includes('75–115 spoken words'));
  assert.ok(shortCasual.prompt.includes('0–3s Hook'));
  assert.ok(shortCasual.prompt.includes('Loop Ending'));
  assert.ok(shortCasual.prompt.includes('Warm, smart, conversational YouTube creator'));
});

void test('Prompt Builder — flags Blackhole-style missing data gaps, empty projects, and large prompts accurately', () => {
  // Real-world scenario: 0 news articles + 4 reference videos missing descriptions, dates, timestamps & quotes.
  const blackhole = buildProjectPrompt({
    project: {
      id: 'proj-bh',
      name: 'Blackhole',
      storyIds: [],
      videoIds: ['v1', 'v2', 'v3', 'v4'],
      createdAt: 1000,
      updatedAt: 2000,
    },
    stories: [],
    videos: [
      { id: 'v1', title: 'TON 618 Explained', description: '', channel: 'Astro', stats: [] },
      { id: 'v2', title: 'Event Horizon Deep Dive', description: '', channel: 'Cosmo', stats: [] },
      {
        id: 'v3',
        title: 'Falling Into a Black Hole',
        description: '',
        channel: 'Space',
        stats: [],
      },
      { id: 'v4', title: 'Unsolved Paradoxes', description: '', channel: 'Physics', stats: [] },
    ],
    annotations: { 'video:v1': { tag: 'Needs Check' } },
    timestampNotes: {},
    glossary: [],
    mode: 'audit',
    tone: 'mindblowing',
    capturedAt: Date.parse('2026-12-21T00:00:00Z'),
  });
  assert.equal(blackhole.isEmpty, false);
  assert.equal(blackhole.audit.readinessLevel, 'weak');
  const gapIds = new Set(blackhole.audit.gaps.map((g) => g.id));
  assert.ok(gapIds.has('no-stories'));
  assert.ok(gapIds.has('no-official-source'));
  assert.ok(gapIds.has('no-video-transcripts'));
  assert.ok(gapIds.has('missing-video-dates'));
  assert.ok(gapIds.has('missing-video-descriptions'));
  assert.ok(gapIds.has('no-timestamps'));
  assert.ok(gapIds.has('no-quotes'));
  assert.ok(gapIds.has('needs-check-tags'));
  assert.ok(gapIds.has('stats-snapshot-date'));
  assert.ok(blackhole.prompt.includes('NO research articles/news stories are attached'));
  assert.ok(blackhole.prompt.includes('4 reference YouTube video(s) are NOT attached'));
  assert.ok(blackhole.prompt.includes('2026-12-21'));

  const empty = buildProjectPrompt({
    project: {
      id: 'proj-empty',
      name: 'آرتمیس ۳',
      storyIds: [],
      videoIds: [],
      createdAt: 1000,
      updatedAt: 1000,
    },
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    glossary: [],
    mode: 'long',
    tone: 'cinematic',
  });
  assert.equal(empty.isEmpty, true);
  assert.equal(empty.isLarge, false);
  assert.equal(empty.glossaryCount, 0);
  assert.ok(empty.prompt.includes('NO articles or reference videos are currently linked'));

  const hugeSummary = 'verified scientific observation '.repeat(
    Math.ceil(LARGE_PROMPT_CHAR_LIMIT / 16),
  );
  const large = buildProjectPrompt({
    project: {
      id: 'proj-large',
      name: 'پروژه بزرگ',
      storyIds: ['s-big'],
      videoIds: [],
      createdAt: 1000,
      updatedAt: 1000,
    },
    stories: [
      {
        id: 's-big',
        title: 'Big story',
        url: 'https://example.org/big',
        source: 'NASA',
        publisher: 'NASA',
        official: true,
        summary: hugeSummary,
        body: '',
        date: Date.parse('2026-12-19T00:00:00Z'),
      },
    ],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    tone: 'scientific',
  });
  assert.equal(large.isEmpty, false);
  assert.equal(large.isLarge, large.charCount >= LARGE_PROMPT_CHAR_LIMIT);
  assert.ok(large.charCount < LARGE_PROMPT_CHAR_LIMIT);
  assert.ok(large.charCount < hugeSummary.length);
  assert.ok(large.prompt.includes('Big story'));
});

void test('Live Research Parsers — extracts chapters, watch HTML captionTracks, json3/XML transcripts, and English seed terms', () => {
  // 1. Chapter extraction from video descriptions
  const chapters = extractChaptersFromDescription(`
Watch more space videos: https://example.org/links
04:15 Event Horizon Physics
00:00 Cold Open Hook
04:15 Duplicate second ignored
1:02:30 - Final Cosmic Fate
  `);
  assert.equal(chapters.length, 3);
  assert.deepEqual(
    chapters.map((c) => [c.timestamp, c.seconds, c.title]),
    [
      ['00:00', 0, 'Cold Open Hook'],
      ['04:15', 255, 'Event Horizon Physics'],
      ['1:02:30', 3750, 'Final Cosmic Fate'],
    ],
  );

  // 2. Balanced-bracket captionTracks JSON extraction with SSRF rejection
  const mockHtml = `
  <script>var ytInitialPlayerResponse = {"captions":{"playerCaptionsTracklistRenderer":{"captionTracks":[{"baseUrl":"https://www.youtube.com/api/timedtext?v=abc\\u0026lang=en","languageCode":"en","kind":"asr"},{"baseUrl":"http://127.0.0.1/bad","languageCode":"en"}]}}};</script>
  `;
  const tracks = extractCaptionTracksFromWatchHtml(mockHtml);
  assert.equal(tracks.length, 1);
  assert.equal(tracks[0]?.baseUrl, 'https://www.youtube.com/api/timedtext?v=abc&lang=en');
  assert.equal(tracks[0]?.isAutoGenerated, true);

  // 3. TimedText json3 + XML parsing with 20s opening hook window & noise stripping
  const json3 = JSON.stringify({
    events: [
      { tStartMs: 500, segs: [{ utf8: '[Music] Every star inside this galaxy ' }] },
      { tStartMs: 8500, segs: [{ utf8: 'is falling toward one hidden monster.' }] },
      { tStartMs: 32000, segs: [{ utf8: 'At 40 billion solar masses, TON 618 bends spacetime.' }] },
    ],
  });
  const parsedJson3 = parseTimedTextPayload(json3);
  assert.equal(
    parsedJson3.openingHook,
    'Every star inside this galaxy is falling toward one hidden monster.',
  );
  assert.ok(parsedJson3.fullText.includes('40 billion solar masses'));
  assert.ok(parsedJson3.wordCount >= 18);

  const xml = `<transcript>
    <text start="1.2" dur="4.0">[Applause] Look closely at the horizon.</text>
    <text start="28.0" dur="5.0">Light cannot escape past the Schwarzschild radius.</text>
  </transcript>`;
  const parsedXml = parseTimedTextPayload(xml);
  assert.equal(parsedXml.openingHook, 'Look closely at the horizon.');
  assert.ok(parsedXml.fullText.includes('Schwarzschild radius'));

  // 4. English seed term derivation across bilingual / pure-Persian inputs
  const now = Date.parse('2026-12-21T00:00:00Z');
  const glossary = [
    { id: 'bh', source: 'Black Hole', target: 'سیاهچاله' },
    { id: 'jwst', source: 'JWST', target: 'تلسکوپ جیمز وب' },
  ];
  const withGlossary = deriveEnglishSeedTerms({
    project: {
      id: 'p-seed-1',
      name: 'سیاهچاله و تلسکوپ جیمز وب',
      storyIds: [],
      videoIds: [],
      createdAt: now,
      updatedAt: now,
    },
    stories: [],
    videos: [],
    annotations: {},
    glossary,
  });
  assert.equal(withGlossary.needsOnlineTranslation, false);
  assert.ok(withGlossary.seedQuery.includes('Black Hole'));
  assert.ok(withGlossary.seedQuery.includes('JWST'));

  const purePersian = deriveEnglishSeedTerms({
    project: {
      id: 'p-seed-2',
      name: 'ستاره‌های نوترونی مرموز',
      storyIds: [],
      videoIds: [],
      createdAt: now,
      updatedAt: now,
    },
    stories: [],
    videos: [],
    annotations: {},
    glossary,
  });
  assert.equal(purePersian.needsOnlineTranslation, true);
  assert.equal(finalizeSearchQuery('سیاهچاله Supermassive Black Hole!'), 'Supermassive Black Hole');
});

void test('URL/Caption Parsers — strict topic matching, Google News wrapper detection, and Innertube/srv3 captions', () => {
  assert.equal(
    isGoogleNewsWrapperUrl('https://news.google.com/rss/articles/CBMiTEST12345?oc=5'),
    true,
  );
  assert.equal(isGoogleNewsWrapperUrl('https://www.nasa.gov/missions/webb/news/'), false);
  assert.equal(isArxivUrl('https://arxiv.org/abs/2612.01234'), true);
  assert.equal(isArxivUrl('https://export.arxiv.org/abs/2612.01234'), true);
  assert.equal(isArxivUrl('https://www.esa.int/Science_Exploration'), false);

  assert.equal(sameTopicRecent('black hole merger', 'black hole merger'), true);
  assert.equal(
    sameTopicRecent('black hole news', 'black hole james webb telescope discovery'),
    true,
  );
  assert.equal(sameTopicRecent('black hole news', 'black hole simulation tutorial'), true);
  assert.equal(sameTopicRecent('mars rover water ice', 'mars rover launch schedule delay'), false);
  assert.equal(sameTopicRecent('jupiter', 'jupiter'), true);
  assert.equal(sameTopicRecent('jupiter', 'saturn'), false);

  const innertubePayload = {
    captions: {
      playerCaptionsTracklistRenderer: {
        captionTracks: [
          {
            baseUrl: 'https://www.youtube.com/api/timedtext?v=bh1\\u0026lang=en',
            languageCode: 'en',
          },
          {
            baseUrl: 'http://127.0.0.1/api/timedtext?v=bad',
            languageCode: 'en',
          },
        ],
      },
    },
  };
  const innertubeTracks = extractCaptionTracksFromInnertubeJson(innertubePayload);
  assert.equal(innertubeTracks.length, 1);
  assert.equal(innertubeTracks[0]?.baseUrl, 'https://www.youtube.com/api/timedtext?v=bh1&lang=en');
  assert.equal(innertubeTracks[0]?.isAutoGenerated, false);

  const srv3 = `<timedtext format="3"><body>
    <p t="800" d="3200"><s ac="0">A</s> <s ac="0">tiny black hole can weigh as much as Earth.</s></p>
    <p t="25500" d="4100">Diameter matters twice as much as radius in Schwarzschild math.</p>
  </body></timedtext>`;
  const parsedSrv3 = parseTimedTextPayload(srv3);
  assert.equal(parsedSrv3.openingHook, 'A tiny black hole can weigh as much as Earth.');
  assert.ok(parsedSrv3.fullText.includes('Schwarzschild math'));
});

void test('Prompt Power Upgrades — RSS stripping, Voice Card, and two-phase workflow', () => {
  const noisyApod =
    "APOD Science APOD APOD: 2026 December 22 – Today's APOD Archive Submissions Search APOD Calendar RSS Education About Discuss APOD Astronomy Picture of the Day Discover the cosmos! Each day a different image or photograph of our fascinating universe is featured, along with a brief explanation written by a professional astronomer. Gaia mapped 1.8 billion stars across the Milky Way with microarcsecond precision.";
  const cleanedApod = cleanRssNoise(noisyApod);
  assert.ok(!cleanedApod.includes('Archive Submissions'));
  assert.ok(cleanedApod.includes('Gaia mapped 1.8 billion stars'));

  const now = Date.parse('2026-12-22T00:00:00Z');
  const bhProject = {
    id: 'proj-bh-clean',
    name: 'BLACKHOLE',
    description: 'Tiny black holes, Earth mass compression, and LIGO discoveries',
    storyIds: [],
    videoIds: [],
    createdAt: now - 10_000,
    updatedAt: now,
  };
  const voiceCard = {
    sampleHook: 'You think size means weight. Gravity disagrees.',
    sampleVoice: 'Short punches. Clear math. Zero fluff.',
    avoidPhrases: 'cosmic dance, marble analogy',
    updatedAt: now,
  };

  // Phase 1: compact packaging picker only
  const p1 = buildProjectPrompt({
    project: bhProject,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    tone: 'scientific',
    workflow: 'phase1',
    voiceCard,
    persianStyle: 'faithful',
    capturedAt: now,
  });
  assert.ok(p1.prompt.includes('PART 1 OF 2 — CONNECTED PACKAGING PICKER ONLY'));
  assert.ok(p1.prompt.includes('ULTRA-CRISP OUTPUT RULE'));
  assert.ok(p1.prompt.includes('CREATOR VOICE DNA'));
  assert.ok(p1.prompt.includes('You think size means weight.'));
  assert.ok(p1.prompt.includes('PACKAGING VOICE & HOOK RULES (PHASE 1 — CONCISE)'));
  assert.ok(p1.persianAuditPrompt.includes('وفادار، خط‌به‌خط'));

  // Phase 2: pure script locked onto chosen winning angle
  const p2 = buildProjectPrompt({
    project: bhProject,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    tone: 'scientific',
    workflow: 'phase2',
    selectedAngle: 'A 2cm Object With Earth Mass Breaks Intuition',
    voiceCard,
    persianStyle: 'natural',
    capturedAt: now,
  });
  assert.ok(p2.prompt.includes('PART 2 OF 2 — CONTINUE FROM PHASE 1 & WRITE PURE SCRIPT'));
  assert.ok(p2.prompt.includes('LOCKED PHASE 1 PACKAGING HANDOFF'));
  assert.ok(p2.prompt.includes('No Bow-Tie Paragraph Closers'));
  assert.ok(p2.prompt.includes('A 2cm Object With Earth Mass Breaks Intuition'));
  assert.ok(p2.persianAuditPrompt.includes('فارسی محاوره‌ای، گوش‌پسند'));
  assert.ok(p2.persianAuditPrompt.includes('پاس جراحی مفاصل متن'));
});

void test('Final Engineering Audit — arXiv AND query builder, quota/key/channel guards, and truthful voice card save', () => {
  assert.equal(buildArxivSearchQuery('black hole merger'), 'all:black+AND+all:hole+AND+all:merger');
  assert.equal(buildArxivSearchQuery('JWST'), 'all:jwst');
  assert.equal(buildArxivSearchQuery(''), '');
  assert.equal(buildArxivSearchQuery('a b'), '');
  assert.equal(
    buildArxivSearchQuery('a black hole black event horizon disk jet'),
    'all:black+AND+all:hole+AND+all:event+AND+all:horizon',
  );

  const liveResearchSrc = readFileSync(
    resolvePath(process.cwd(), 'lib/scout/live-project-research.ts'),
    'utf8',
  );
  assert.ok(liveResearchSrc.includes('buildArxivSearchQuery(topicQuery)'));
  assert.ok(liveResearchSrc.includes('keyRejectedByPython'));
  assert.ok(liveResearchSrc.includes("useConnection.getState().mark('Invalid')"));
  assert.ok(liveResearchSrc.includes('alreadyAnalyzedSame && latestResearch.lastChannelAnalysis'));
  // Ensure commentFetchesDone is re-checked synchronously after awaiting transcript cache.
  const workerStart = liveResearchSrc.indexOf('const videoWorker = async () => {');
  assert.ok(workerStart >= 0);
  const workerSlice = liveResearchSrc.slice(workerStart, workerStart + 1600);
  const awaitIdx = workerSlice.indexOf('await getCachedVideoTranscript(video.id)');
  const recheckIdx = workerSlice.indexOf('commentFetchesDone < MAX_COMMENT_VIDEOS', awaitIdx);
  assert.ok(awaitIdx >= 0 && recheckIdx > awaitIdx);

  const voiceCardSrc = readFileSync(resolvePath(process.cwd(), 'lib/scout/voice-card.ts'), 'utf8');
  assert.ok(voiceCardSrc.includes('Promise<boolean>'));
  assert.ok(voiceCardSrc.includes('return false;'));

  assert.equal(
    cleanRssNoise(
      "APOD: 2026 December 22 – NGC 1234 Today's APOD Archive Submissions Search APOD Calendar RSS Education About Discuss APOD Astronomy Picture of the Day Deep exposure reveals ionized oxygen filaments.",
    ),
    'Deep exposure reveals ionized oxygen filaments.',
  );
  const feedSrc = readFileSync(resolvePath(process.cwd(), 'lib/scout/feed.ts'), 'utf8');
  assert.ok(feedSrc.includes('const rawSummary = cleanRssNoise(plain(summaryHtml));'));
  assert.ok(feedSrc.includes('const rawBody = cleanRssNoise(plain(bodyHtml));'));

  const promptSrc = readFileSync(resolvePath(process.cwd(), 'lib/scout/project-prompt.ts'), 'utf8');
  assert.ok(promptSrc.includes('No False Agency & No Inflated `-ing` Tails'));
  assert.ok(promptSrc.includes('Hard Em-Dash Cap, Repetition Check & No Mic-Drop Slop'));

  const imgSrc = readFileSync(
    resolvePath(process.cwd(), 'components/scout/NewsStoryImage.tsx'),
    'utf8',
  );
  assert.ok(imgSrc.includes('<View style={styles.placeholder}>'));
  assert.ok(imgSrc.includes('minHeight: 44'));
});

void test('Icon-Method Radar viewsPerSub, marketSignal verdict, and stop-slop 50-point rubric', () => {
  const now = Date.parse('2026-12-22T00:00:00Z');
  const smallSample = analyzeOpportunityVideos(
    [makeVideo('s1', 'JWST Finds Anomaly', 200_000, 'PT10M00S', 5, now, 'UCa', 'ChanA')],
    now,
    { subscriberCounts: { UCa: 25_000 } },
  );
  assert.equal(smallSample.candidates[0]?.viewsPerSub, 8);
  assert.equal(smallSample.marketSignal.kind, 'early');

  const blueOceanVideos = [
    makeVideo('b1', 'Why Europa Ice Ocean Matters', 400_000, 'PT12M00S', 4, now, 'UC1', 'SmallA'),
    makeVideo(
      'b2',
      'Subsurface Salt Plumes Explained',
      300_000,
      'PT11M00S',
      5,
      now,
      'UC2',
      'SmallB',
    ),
    makeVideo('b3', 'NASA Clipper Trajectory Breakdown', 90_000, 'PT10M00S', 8, now, 'UC3', 'MidC'),
    makeVideo(
      'b4',
      'Radiation Shielding Inside Jupiter',
      60_000,
      'PT14M00S',
      10,
      now,
      'UC4',
      'MidD',
    ),
  ];
  const blueOceanAnalysis = analyzeOpportunityVideos(blueOceanVideos, now, {
    query: 'Europa',
    subscriberCounts: { UC1: 40_000, UC2: 50_000, UC3: 120_000, UC4: 200_000 },
  });
  assert.equal(blueOceanAnalysis.marketSignal.kind, 'blue-ocean');

  const project = {
    id: 'proj-europa',
    name: 'Europa Ocean',
    storyIds: [],
    videoIds: [],
    createdAt: now - 10_000,
    updatedAt: now,
  };
  const built = buildProjectPrompt({
    project,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    tone: 'scientific',
    capturedAt: now,
  });
  assert.ok(built.prompt.includes('below 40/50'));
  assert.ok(built.prompt.includes('No Staging, Hollow Pivots, or Vague Attributions'));
  assert.ok(built.persianAuditPrompt.includes('جمع امتیاز از ۵۰'));
});

void test('Autonomous Research Readiness — credits auto-matched intel & full TTS prompt contracts', () => {
  const now = Date.parse('2026-12-22T00:00:00Z');
  const emptyBuilt = buildProjectPrompt({
    project: {
      id: 'proj-empty',
      name: 'Empty Project',
      storyIds: [],
      videoIds: [],
      createdAt: now,
      updatedAt: now,
    },
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    tone: 'scientific',
    capturedAt: now,
  });
  assert.equal(emptyBuilt.audit.readinessScore, 0);
  assert.equal(emptyBuilt.audit.readinessLevel, 'weak');
  assert.ok(emptyBuilt.audit.readinessLabelFa.includes('تحقیق خودکار'));
  assert.ok(
    emptyBuilt.audit.gaps.some(
      (g) =>
        g.id === 'no-stories' &&
        (g.labelFa.includes('تحقیق خودکار') ||
          g.labelFa.includes('تحقیق هوشمند') ||
          g.labelFa.includes('بسته تحقیق را برای AI خارجی بسازی')),
    ),
  );

  assert.ok(emptyBuilt.prompt.includes('AI VOICEOVER (TTS) NARRATION READINESS'));
  assert.ok(emptyBuilt.prompt.includes('TTS Speakability'));
  assert.ok(emptyBuilt.persianAuditPrompt.includes('چک تخصصی صداگذاری هوش مصنوعی (TTS Audit'));
});

void test('Voice Card Presets & Project Live Cache — hydrates per-project research and cleans up on deleteProject', () => {
  assert.equal(VOICE_CARD_PRESETS.length, 3);
  for (const preset of VOICE_CARD_PRESETS) {
    assert.ok(preset.labelFa.trim().length > 0);
    assert.ok(preset.card.sampleHook.trim().length > 10);
    assert.ok(preset.card.sampleVoice.trim().length > 20);
  }

  const now = Date.parse('2026-12-22T00:00:00Z');
  const hydrated = hydrateResearchSections({
    projects: JSON.stringify([
      {
        id: 'proj-cache-1',
        name: 'JWST Exoplanet',
        storyIds: [],
        videoIds: [],
        createdAt: now,
        updatedAt: now,
      },
    ]),
    search: JSON.stringify({
      searchHistory: [],
      savedSearches: [],
      lastSearch: null,
      projectLiveCache: {
        'proj-cache-1': {
          savedAt: now,
          stories: [
            {
              id: 'live-jwst-1',
              title: 'JWST Detects Carbon Molecules',
              summary: 'Fresh Webb spectroscopic survey.',
              body: 'Detailed summary of Webb NIRSpec observations.',
              url: 'https://science.nasa.gov/webb-carbon',
              source: 'NASA Webb',
              publisher: 'science.nasa.gov',
              date: now,
              official: true,
            },
          ],
          summary: {
            topicQuery: 'JWST Exoplanet',
            liveNewsCount: 1,
            fullArticlesCount: 1,
            radarVideoCount: 2,
            pythonRowCount: 0,
            transcriptCount: 1,
            chapterVideoCount: 1,
            commentVideoCount: 1,
            channelAnalyzedTitle: '',
            searchCallsSpent: 0,
            generalUnitsSpent: 0,
            completedAt: now,
            warnings: [],
          },
        },
      },
    }),
  });

  assert.equal(hydrated.corruptSections.length, 0);
  assert.equal(hydrated.state.projectLiveCache['proj-cache-1']?.stories.length, 1);
  assert.equal(
    hydrated.state.projectLiveCache['proj-cache-1']?.summary.topicQuery,
    'JWST Exoplanet',
  );

  const afterDelete = replayPreReadyMutations(hydrated.state, [
    { section: 'projects', op: 'deleteProject', projectId: 'proj-cache-1' },
  ]);
  assert.equal(afterDelete.state.projects.length, 0);
  assert.equal(afterDelete.state.projectLiveCache['proj-cache-1'], undefined);
  assert.ok(afterDelete.sections.includes('search'));
});

void test('Prompt Studio — resolves route projectId cleanly, builds summary metadata, and wires full-page navigation', () => {
  const sampleProjects = [
    {
      id: 'p1',
      name: 'JWST Older',
      storyIds: [],
      videoIds: [],
      createdAt: 100,
      updatedAt: 200,
    },
    {
      id: 'p2',
      name: 'Black Hole Latest',
      storyIds: ['s1'],
      videoIds: ['v1'],
      createdAt: 150,
      updatedAt: 900,
    },
  ];

  assert.equal(resolveStudioProject([], 'p1'), null);
  assert.equal(resolveStudioProject(sampleProjects, 'p1')?.id, 'p1');
  assert.equal(resolveStudioProject(sampleProjects, ['p1', 'p2'])?.id, 'p1');
  assert.equal(resolveStudioProject(sampleProjects, 'missing-id')?.id, 'p2');
  assert.equal(resolveStudioProject(sampleProjects, undefined)?.id, 'p2');

  const parts = buildStudioMetaParts({
    storyCount: 2,
    videoCount: 3,
    cachedArticleCount: 1,
    transcriptVideoCount: 0,
    liveMatchCount: 4,
    matchedSpaceCount: 0,
    gapCount: 2,
    radarVideoCount: 5,
    pythonRowCount: 0,
    channelVideoCount: 0,
    searchVideoCount: 0,
    noteCount: 1,
    quoteCount: 0,
    timestampCount: 0,
    glossaryCount: 3,
    verifiedUrlCount: 6,
  });
  assert.ok(parts.includes('2 خبر'));
  assert.ok(parts.includes('3 ویدئو'));
  assert.ok(parts.includes('1 متن کامل مقاله'));
  assert.ok(!parts.some((p) => p.includes('زیرنویس')));
  assert.ok(parts.includes('6 لینک تأییدشده'));

  assert.equal(resolveWorkflowCopyLabel('single', false), 'کپی پرامپت اصلی');
  assert.equal(resolveWorkflowCopyLabel('phase1', false), 'کپی مرحله ۱ (تیتر)');
  assert.equal(resolveWorkflowCopyLabel('phase2', false), 'کپی مرحله ۲ (سناریو)');
  assert.equal(resolveWorkflowCopyLabel('phase2', true), 'کپی شد');

  const rootLayout = readFileSync(resolvePath(process.cwd(), 'app/_layout.tsx'), 'utf8');
  const librarySrc = readFileSync(resolvePath(process.cwd(), 'app/(tabs)/library.tsx'), 'utf8');
  const routeSrc = readFileSync(resolvePath(process.cwd(), 'app/project-prompt.tsx'), 'utf8');
  const studioSrc = readFileSync(
    resolvePath(process.cwd(), 'components/scout/ProjectPromptStudio.tsx'),
    'utf8',
  );

  assert.ok(rootLayout.includes('name="project-prompt"'));
  assert.ok(librarySrc.includes("pathname: '/project-prompt'"));
  assert.ok(!librarySrc.includes('ProjectPromptModal'));
  assert.ok(routeSrc.includes("goBackOrReplace('/library')"));
  assert.ok(routeSrc.includes('ErrorBanner'));
  assert.ok(studioSrc.includes('ManualResearchPipelineCard'));
  assert.ok(studioSrc.includes('buildScriptAuditRequestPackage'));
  assert.ok(studioSrc.includes('validateAndImportScriptAuditResponse'));
  assert.ok(!studioSrc.includes('runGeminiOrchestratedResearch'));
  assert.ok(!studioSrc.includes('runGeminiScriptAudit'));
  assert.ok(!studioSrc.includes('auditEnglishScriptForHumanAndTts'));
  assert.ok(!studioSrc.includes('validateTwoFileNarrationConsistency'));
  assert.ok(studioSrc.includes('VOICE_CARD_PRESETS'));
  assert.ok(studioSrc.includes('saveCreatorVoiceCard'));
  assert.ok(studioSrc.includes('buildProjectPrompt'));
  assert.ok(studioSrc.includes('ErrorBanner'));
});
