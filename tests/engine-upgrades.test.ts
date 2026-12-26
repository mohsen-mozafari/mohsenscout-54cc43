import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { buildChannelAnalysis } from '../lib/scout/channel-analysis';
import { classifyNewsContentGaps, computeNewsContentGaps } from '../lib/scout/content-gap';
import type { Story } from '../lib/scout/feed';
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
import {
  cleanRssNoise,
  collectOfflineProjectIntel,
  distillFactSentences,
} from '../lib/scout/offline-prompt-intel';
import { analyzeOpportunityVideos } from '../lib/scout/opportunity';
import { auditEnglishScriptForHumanAndTts } from '../lib/scout/humanizer-audit';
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
      requireWebVerification: true,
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
      requireWebVerification: true,
    });
    assert.equal(built.isEmpty, false);
    if (modeEntry.id === 'short') {
      assert.ok(built.prompt.includes('VIRAL SUB-TOPIC LOCK & FAST VERIFICATION (SHORTS)'));
      assert.ok(
        built.prompt.includes('single sharpest paradox, anomaly, or counterintuitive visual fact'),
      );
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
    requireWebVerification: false,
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
  assert.ok(!longSci.prompt.includes('WEB SEARCH & LIVE CHECK'));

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

void test('Prompt Builder — enriches offline from Space News, Content Gaps, YouTube Policy, Radar, Python Scout, and Channel Analyzer with zero API calls', () => {
  const now = Date.parse('2026-12-21T00:00:00Z');
  const glossary = [
    { id: 'jwst', source: 'JWST', target: 'تلسکوپ جیمز وب' },
    { id: 'bh', source: 'Black Hole', target: 'سیاهچاله' },
  ];

  // 1) Bilingual Persian project with 0 linked stories/videos should still match English Space news offline via glossary.
  const spaceDeskStories: Story[] = [
    {
      id: 'space-jwst-1',
      title: 'JWST Spots Ancient Black Hole Growing at Record Speed',
      url: 'https://science.nasa.gov/missions/webb/jwst-black-hole-2026',
      source: 'NASA Webb',
      publisher: 'NASA',
      official: true,
      summary:
        'New JWST spectra reveal supermassive black hole growth only 500 million years after the Big Bang.',
      body: '',
      date: now - 2 * 86_400_000,
    },
    {
      id: 'space-gap-1',
      title: 'Europa Clipper Magma Ocean Signal Surprises Mission Team',
      url: 'https://www.jpl.nasa.gov/news/europa-clipper-signal',
      source: 'NASA JPL',
      publisher: 'NASA JPL',
      official: true,
      summary: 'Uncovered science update on subsurface tidal heating around Jupiter moon Europa.',
      body: '',
      date: now - 86_400_000,
    },
  ];

  const youtubeDeskStories: Story[] = [
    {
      id: 'yt-policy-1',
      title: 'YouTube Updates Reused Content & AI Disclosure Policy for Documentary Creators',
      url: 'https://blog.youtube/news-and-events/reused-content-ai-2026',
      source: 'YouTube Official Blog',
      publisher: 'YouTube',
      official: true,
      summary: 'New monetization guidance requires original commentary and verified attribution.',
      body: '',
      date: now - 3 * 86_400_000,
    },
  ];

  const radarItems: Video[] = [
    makeVideo(
      'rad1',
      'How JWST Broke Black Hole Physics in 2026',
      620_000,
      'PT14M20S',
      4,
      now,
      'ch1',
      'Cosmic Frontier',
    ),
    makeVideo(
      'rad2',
      'Why JWST Black Hole Data Shocked Physicists',
      180_000,
      'PT11M10S',
      6,
      now,
      'ch2',
      'Deep Space Lab',
    ),
    makeVideo(
      'rad3',
      'Black Hole Horizon in 60 Seconds',
      450_000,
      'PT48S',
      3,
      now,
      'ch3',
      'Astro Shorts',
    ),
  ];

  const rawRows = [
    makeRawVideo(
      'ca1',
      'Why Dark Matter Might Be Primordial Black Holes',
      new Date(now - 5 * 86_400_000).toISOString(),
      940_000,
    ),
    makeRawVideo(
      'ca2',
      'How Gravity Works Near Event Horizons',
      new Date(now - 15 * 86_400_000).toISOString(),
      220_000,
    ),
    makeRawVideo(
      'ca3',
      'Why Time Slows Inside A Black Hole',
      new Date(now - 25 * 86_400_000).toISOString(),
      180_000,
    ),
    makeRawVideo(
      'ca4',
      'Inside Neutron Stars',
      new Date(now - 35 * 86_400_000).toISOString(),
      90_000,
    ),
  ];
  const caRows = computeVideoRows(rawRows, new Date(now));
  const caSummary = computeChannelSummary(caRows);

  const faProjectIntel = collectOfflineProjectIntel({
    project: {
      id: 'proj-fa-bh',
      name: 'سیاهچاله و تلسکوپ جیمز وب',
      storyIds: [],
      videoIds: [],
      createdAt: now - 100_000,
      updatedAt: now,
    },
    projectStories: [],
    projectVideos: [],
    glossary,
    spaceDeskStories,
    youtubeDeskStories,
    lastRadarSearch: {
      query: 'JWST Black Hole',
      days: 14,
      items: radarItems,
      subscriberCounts: { ch1: 45_000, ch2: 120_000, ch3: 80_000 },
      savedAt: now,
    },
    radarHistory: {
      rad1: { views: 410_000, capturedAt: now - 86_400_000 },
    },
    lastPythonScout: {
      topic: 'JWST Black Hole',
      since: 'week',
      length: 'long',
      sort: 'breakout',
      maxResults: 20,
      savedAt: now - 1_800_000,
      response: {
        ok: true,
        topic: 'JWST Black Hole',
        workbookFileName: null,
        quota: { searchCalls: 1, generalUnits: 25 },
        warnings: [],
        error: null,
        rows: [
          {
            'Video ID': 'py111222333',
            'Video Link': 'https://www.youtube.com/watch?v=py111222333',
            Creator: 'Orbit Nerd',
            Title: 'What JWST Just Found Inside The Oldest Black Hole',
            Views: 390000,
            'Views/day': 97500,
            'Views/Sub': 14.4,
            'Views/Peer': 4.8,
            'Engagement %': 6.1,
            'Momentum Score': 94,
            'Score Reasons': 'Tiny-channel breakout + accelerating views',
            Format: 'Long',
            Published: '2026-12-17',
            Subscribers: 27000,
            'Top Comment': 'The way you explained the spectrum redshift finally made sense!',
          },
        ],
      },
    },
    lastChannelAnalysis: {
      input: '@AstroBenchmark',
      channelId: 'UCBench123',
      savedAt: now - 7_200_000,
      dataset: {
        channel: {
          id: 'UCBench123',
          title: 'Astro Benchmark',
          description: 'Space deep dives',
          publishedAt: '2019-01-01T00:00:00Z',
          subscriberCount: 410_000,
          totalViewCount: 55_000_000,
          videoCount: 4,
          uploadsPlaylistId: 'UUBench123',
          thumbnail: '',
        },
        summary: caSummary,
        videos: caRows,
        generatedAt: new Date(now).toISOString(),
      },
    },
  });

  assert.equal(faProjectIntel.counts.matchedSpaceCount, 1);
  assert.equal(faProjectIntel.matchedSpaceStories[0]?.story.id, 'space-jwst-1');
  assert.ok(faProjectIntel.counts.gapCount >= 1);
  assert.equal(faProjectIntel.counts.youtubeUpdateCount, 1);
  assert.equal(faProjectIntel.counts.radarVideoCount, 3);
  assert.equal(faProjectIntel.counts.pythonRowCount, 1);
  assert.equal(faProjectIntel.counts.channelVideoCount, 4);
  assert.equal(faProjectIntel.radarIntel?.topicMatchesProject, true);
  assert.equal(faProjectIntel.pythonScoutIntel?.topicMatchesProject, true);
  assert.equal(faProjectIntel.channelIntel?.topicMatchesProject, true);

  // Even with 0 direct project stories/videos, offline intelligence makes project usable and non-empty.
  const faBuilt = buildProjectPrompt({
    project: {
      id: 'proj-fa-bh',
      name: 'سیاهچاله و تلسکوپ جیمز وب',
      storyIds: [],
      videoIds: [],
      createdAt: now - 100_000,
      updatedAt: now,
    },
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    glossary,
    cachedArticles: {
      'space-jwst-1': {
        title: 'JWST Spots Ancient Black Hole Growing at Record Speed',
        paragraphs: [
          'Detailed infrared spectroscopy from MIRI and NIRSpec confirmed active accretion.',
        ],
        fetchedAt: now - 10_000,
      },
    },
    offlineIntel: faProjectIntel,
    mode: 'long',
    tone: 'cinematic',
    capturedAt: now,
  });

  assert.equal(faBuilt.isEmpty, false);
  assert.equal(faBuilt.offlineIntelSummary.matchedSpaceCount, 1);
  assert.equal(faBuilt.offlineIntelSummary.radarVideoCount, 3);
  assert.equal(faBuilt.offlineIntelSummary.pythonRowCount, 1);
  assert.equal(faBuilt.offlineIntelSummary.channelVideoCount, 4);
  assert.ok(faBuilt.audit.verifiedUrlCount >= 7);
  assert.ok(faBuilt.prompt.includes('https://science.nasa.gov/missions/webb/jwst-black-hole-2026'));
  assert.ok(faBuilt.prompt.includes('MIRI and NIRSpec confirmed active accretion'));
  assert.ok(faBuilt.prompt.includes('Untracked & Low-Coverage Content Gaps'));
  assert.ok(faBuilt.prompt.includes('YouTube Platform & Monetization Radar'));
  assert.ok(faBuilt.prompt.includes('Opportunity Radar Market & Breakout Signals'));
  assert.ok(faBuilt.prompt.includes('Python Scout Breakout Leaderboard'));
  assert.ok(faBuilt.prompt.includes('spectrum redshift finally made sense'));
  assert.ok(faBuilt.prompt.includes('Channel Analyzer Benchmark & Title DNA'));

  // Disabling all 3 offline toggles reverts cleanly to empty & omits offline sections.
  const disabledBuilt = buildProjectPrompt({
    project: {
      id: 'proj-fa-bh',
      name: 'سیاهچاله و تلسکوپ جیمز وب',
      storyIds: [],
      videoIds: [],
      createdAt: now - 100_000,
      updatedAt: now,
    },
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    glossary,
    offlineIntel: faProjectIntel,
    includeOfflineNewsIntel: false,
    includeRadarIntel: false,
    includeChannelIntel: false,
    mode: 'long',
    tone: 'cinematic',
    capturedAt: now,
  });
  assert.equal(disabledBuilt.isEmpty, true);
  assert.equal(disabledBuilt.offlineIntelSummary.matchedSpaceCount, 0);
  assert.equal(disabledBuilt.offlineIntelSummary.radarVideoCount, 0);
  assert.equal(disabledBuilt.offlineIntelSummary.channelVideoCount, 0);
  assert.ok(!disabledBuilt.prompt.includes('Python Scout Breakout Leaderboard'));

  // 2) Pure-English project + offline intelligence produces 0 Persian script characters in main prompt.
  const enProject = {
    id: 'proj-en-jwst',
    name: 'JWST Black Hole Breakthrough',
    storyIds: [],
    videoIds: [],
    createdAt: now - 100_000,
    updatedAt: now,
  };
  const enBuilt = buildProjectPrompt({
    project: enProject,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    glossary,
    offlineIntel: faProjectIntel,
    mode: 'titles',
    tone: 'scientific',
    capturedAt: now,
  });
  assert.equal(/[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(enBuilt.prompt), false);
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

void test('Prompt Builder — integrates live science stories, extracted YouTube transcripts/chapters/comments, and upgrades audit readiness', () => {
  const now = Date.parse('2026-12-21T00:00:00Z');
  const project = {
    id: 'proj-live-bh',
    name: 'TON 618 Black Hole Mystery',
    description: 'Deep science documentary comparing TON 618 and Phoenix A',
    storyIds: [],
    videoIds: ['vid-live-1'],
    createdAt: now - 50_000,
    updatedAt: now,
  };
  const videos: Video[] = [
    {
      id: 'vid-live-1',
      title: 'How Big Is TON 618 Really?',
      description: '00:00 Scale shock\n03:40 Mass uncertainty\n08:10 Phoenix A comparison',
      channel: 'Deep Cosmos',
      date: '2026-12-01T00:00:00Z',
      duration: '12:40',
      hasCaptions: true,
      stats: [{ label: 'views', count: '520000' }],
    },
  ];
  const liveStories: Story[] = [
    {
      id: 'live-nasa-1',
      title: 'Chandra Maps Extreme Quasar Outflows Around Hypermassive Black Holes',
      url: 'https://www.nasa.gov/missions/chandra/quasar-outflows-2026',
      source: 'NASA / Official Science Live Search',
      publisher: 'NASA',
      official: true,
      summary: 'New X-ray imaging constrains accretion disk radiation pressure in distant quasars.',
      body: '',
      date: now - 86_400_000,
    },
  ];

  const intel = collectOfflineProjectIntel({
    project,
    projectStories: [],
    projectVideos: videos,
    liveStories,
  });
  assert.equal(intel.counts.liveMatchCount, 1);
  assert.equal(intel.matchedSpaceStories[0]?.matchedFromLive, true);

  const transcriptBundle = {
    videoId: 'vid-live-1',
    language: 'en',
    isAutoGenerated: false,
    openingHook: 'Imagine a single black hole heavier than an entire dwarf galaxy.',
    excerpt:
      'Imagine a single black hole heavier than an entire dwarf galaxy. Scientists measure TON 618 using Lyman-alpha emission line widths rather than direct stellar orbits.',
    wordCount: 1620,
    chapters: [
      { timestamp: '00:00', seconds: 0, title: 'Scale shock' },
      { timestamp: '03:40', seconds: 220, title: 'Mass uncertainty' },
      { timestamp: '08:10', seconds: 490, title: 'Phoenix A comparison' },
    ],
    topComments: ['Wait, how big is Phoenix A compared to TON 618?'],
    fetchedAt: now,
  };

  const withoutTranscript = buildProjectPrompt({
    project,
    stories: [],
    videos,
    annotations: {},
    timestampNotes: {},
    offlineIntel: intel,
    mode: 'long',
    tone: 'scientific',
    capturedAt: now,
  });
  const withTranscript = buildProjectPrompt({
    project,
    stories: [],
    videos,
    annotations: {},
    timestampNotes: {},
    cachedArticles: {
      'live-nasa-1': {
        title: 'Chandra Maps Extreme Quasar Outflows',
        paragraphs: [
          'Chandra spectroscopic observations revealed relativistic winds near the core.',
        ],
        fetchedAt: now,
      },
    },
    videoTranscripts: { 'vid-live-1': transcriptBundle },
    liveResearchSummary: {
      topicQuery: 'TON 618 black hole',
      liveNewsCount: 1,
      fullArticlesCount: 1,
      radarVideoCount: 0,
      pythonRowCount: 0,
      transcriptCount: 1,
      chapterVideoCount: 1,
      commentVideoCount: 1,
      channelAnalyzedTitle: '',
      searchCallsSpent: 0,
      generalUnitsSpent: 1,
      completedAt: now,
      warnings: ['هشدار فارسی فقط برای نمایش در رابط کاربری'],
    },
    offlineIntel: intel,
    mode: 'long',
    tone: 'scientific',
    capturedAt: now,
  });

  assert.equal(withTranscript.transcriptVideoCount, 1);
  assert.equal(withTranscript.offlineIntelSummary.liveMatchCount, 1);
  assert.ok(withTranscript.audit.readinessScore > withoutTranscript.audit.readinessScore);
  const transcriptGap = withTranscript.audit.gaps.find((g) => g.id === 'no-video-transcripts');
  assert.equal(transcriptGap?.resolved, true);
  assert.ok(
    withTranscript.prompt.includes('https://www.nasa.gov/missions/chandra/quasar-outflows-2026'),
  );
  assert.ok(withTranscript.prompt.includes('[LIVE SEARCH HIT]'));
  assert.ok(
    withTranscript.prompt.includes(
      'Chandra spectroscopic observations revealed relativistic winds',
    ),
  );
  assert.ok(
    withTranscript.prompt.includes(
      'Imagine a single black hole heavier than an entire dwarf galaxy.',
    ),
  );
  assert.ok(withTranscript.prompt.includes('Lyman-alpha emission line widths'));
  assert.ok(withTranscript.prompt.includes('Wait, how big is Phoenix A compared to TON 618?'));
  // Main English prompt must remain 100% pure English even when liveSummary has Persian warnings.
  assert.equal(/[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(withTranscript.prompt), false);
});

void test('App Brain Synthesis — integrates YouTube Search, audienceDepth, competitor hooks, and dynamic Persian audit checklist', () => {
  const now = Date.parse('2026-12-21T00:00:00Z');
  const project = {
    id: 'proj-brain-1',
    name: 'James Webb Exoplanet Atmosphere',
    description: 'Flagship episode comparing TRAPPIST-1 and K2-18b spectra',
    storyIds: [],
    videoIds: ['vid-ref-1'],
    createdAt: now - 50_000,
    updatedAt: now,
  };
  const videos: Video[] = [
    makeVideo(
      'vid-ref-1',
      'K2-18b JWST Spectrum Explained',
      420_000,
      '14:20',
      5,
      now,
      'ch-ref',
      'Sci Cosmos',
    ),
  ];
  const rawRows = [
    makeRawVideo(
      'c1',
      'Why K2-18b Changed Exoplanet Science',
      new Date(now - 7 * 86_400_000).toISOString(),
      680_000,
    ),
    makeRawVideo(
      'c2',
      'How James Webb Reads Alien Air',
      new Date(now - 14 * 86_400_000).toISOString(),
      240_000,
    ),
  ];
  const caRows = computeVideoRows(rawRows, new Date(now));
  const caSummary = computeChannelSummary(caRows);

  const intel = collectOfflineProjectIntel({
    project,
    projectStories: [],
    projectVideos: videos,
    annotations: {
      'video:vid-ref-1': {
        tag: 'Script',
        note: 'Beat their 12-second slow intro with the methane discrepancy',
      },
    },
    videoTranscripts: {
      'vid-ref-1': {
        videoId: 'vid-ref-1',
        language: 'en',
        isAutoGenerated: false,
        openingHook: 'Fourteen light years away sits an ocean world covered in strange gas.',
        excerpt:
          'Fourteen light years away sits an ocean world covered in strange gas. Scientists used NIRISS.',
        wordCount: 950,
        chapters: [{ timestamp: '00:00', seconds: 0, title: 'Ocean World Hook' }],
        topComments: ['Did follow-up observations in 2025 confirm DMS or not?'],
        fetchedAt: now,
      },
    },
    lastSearch: {
      query: 'JWST K2-18b',
      options: { order: 'relevance', duration: 'any', days: 30, count: 25 },
      items: [
        makeVideo(
          'srch-1',
          'New JWST K2-18b Data Breakdown',
          310_000,
          '11:45',
          4,
          now,
          'ch-s1',
          'Orbit Watch',
        ),
      ],
      savedAt: now - 3_600_000,
    },
    lastRadarSearch: {
      query: 'JWST exoplanet',
      days: 14,
      items: [
        makeVideo(
          'rad-l1',
          'Why JWST Exoplanet Spectra Shocked Teams',
          290_000,
          'PT13M10S',
          3,
          now,
          'ch-r1',
          'Space Deep',
        ),
        makeVideo(
          'rad-s1',
          'Quick JWST Planet Clip',
          45_000,
          'PT40S',
          2,
          now,
          'ch-r2',
          'Fast Orbit',
        ),
      ],
      subscriberCounts: { 'ch-r1': 35_000, 'ch-r2': 90_000 },
      savedAt: now - 7_200_000,
    },
    lastChannelAnalysis: {
      input: '@SciCosmos',
      channelId: 'UCscicosmos',
      savedAt: now - 10_000_000,
      dataset: {
        channel: {
          id: 'UCscicosmos',
          title: 'Sci Cosmos',
          description: '',
          publishedAt: '2020-01-01T00:00:00Z',
          subscriberCount: 150_000,
          totalViewCount: 12_000_000,
          videoCount: 2,
          uploadsPlaylistId: 'UUsci',
          thumbnail: '',
        },
        summary: caSummary,
        videos: caRows,
        generatedAt: new Date(now).toISOString(),
      },
    },
  });

  assert.equal(intel.counts.searchVideoCount, 1);
  assert.ok(intel.brainSynthesis.activeEngines.includes('YouTube Search'));
  assert.ok(intel.brainSynthesis.activeEngines.includes('Opportunity Radar'));
  assert.ok(intel.brainSynthesis.activeEngines.includes('Channel Analyzer'));
  assert.equal(intel.brainSynthesis.formatVerdict, 'long');
  assert.ok(intel.brainSynthesis.provenHookWords.length > 0);
  assert.equal(intel.brainSynthesis.competitorHooks.length, 1);
  assert.ok(intel.brainSynthesis.audienceQuestions[0]?.includes('confirm DMS'));
  assert.equal(intel.brainSynthesis.creatorTagSignals[0]?.tag, 'Script');
  assert.ok(intel.brainSynthesis.recommendedUploadWindow.length > 0);

  const deepPrompt = buildProjectPrompt({
    project,
    stories: [],
    videos,
    annotations: {
      'video:vid-ref-1': {
        tag: 'Script',
        note: 'Beat their 12-second slow intro with the methane discrepancy',
      },
    },
    timestampNotes: {},
    offlineIntel: intel,
    mode: 'long',
    tone: 'scientific',
    audienceDepth: 'deep',
    capturedAt: now,
  });

  assert.equal(/[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(deepPrompt.prompt), false);
  assert.equal(deepPrompt.offlineIntelSummary.searchVideoCount, 1);
  assert.ok(deepPrompt.prompt.includes('Rigorous Science Enthusiast'));
  assert.ok(deepPrompt.prompt.includes('App Brain Cross-Engine Synthesis'));
  assert.ok(deepPrompt.prompt.includes('YouTube Search Session Benchmark'));
  assert.ok(deepPrompt.prompt.includes('Format Strategy Verdict (LONG)'));
  assert.ok(deepPrompt.prompt.includes('Did follow-up observations in 2025 confirm DMS or not?'));
  // Personalized dynamic checklist inside Message 2
  assert.ok(
    deepPrompt.persianAuditPrompt.includes(`امتیاز آمادگی: ${deepPrompt.audit.readinessScore}/100`),
  );
  assert.ok(
    deepPrompt.persianAuditPrompt.includes('[ ] هیچ خبر یا مقاله پژوهشی به پروژه متصل نشده است'),
  );

  // Disabling Radar toggle cleanly omits YouTube Search section as well.
  const noRadarPrompt = buildProjectPrompt({
    project,
    stories: [],
    videos,
    annotations: {},
    timestampNotes: {},
    offlineIntel: intel,
    includeOfflineNewsIntel: false,
    includeRadarIntel: false,
    includeChannelIntel: false,
    mode: 'long',
    tone: 'scientific',
    capturedAt: now,
  });
  assert.equal(noRadarPrompt.offlineIntelSummary.searchVideoCount, 0);
  assert.ok(!noRadarPrompt.prompt.includes('YouTube Search Session Benchmark'));
  assert.ok(!noRadarPrompt.prompt.includes('Format Strategy Verdict'));
});

void test('Final Audit Fixes — strict topic matching, Google News wrapper detection, Innertube/srv3 captions, non-contradictory audit, and script-first prompt contract', () => {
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

  const now = Date.parse('2026-12-22T00:00:00Z');
  const bhProject = {
    id: 'proj-bh-auto',
    name: 'Blackhole',
    storyIds: [],
    videoIds: [],
    createdAt: now - 10_000,
    updatedAt: now,
  };
  const autoIntel = collectOfflineProjectIntel({
    project: bhProject,
    projectStories: [],
    projectVideos: [],
    liveStories: [
      {
        id: 'nasa-bh-auto',
        title: 'NASA Chandra Maps Binary Black Hole Candidates',
        url: 'https://www.nasa.gov/missions/chandra/binary-bh-auto',
        source: 'NASA Official Feed',
        publisher: 'NASA',
        official: true,
        summary:
          'X-ray observations reveal projected separation between two supermassive candidates.',
        body: '',
        date: now - 3_600_000,
      },
    ],
    lastRadarSearch: {
      query: 'Blackhole',
      days: 90,
      items: [
        makeVideo('r-bh1', 'Blackhole Scale Shock', 420_000, 'PT12M00S', 5, now, 'UCbh1', 'Astro'),
      ],
      subscriberCounts: { UCbh1: 50_000 },
      savedAt: now,
    },
  });

  const built = buildProjectPrompt({
    project: bhProject,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    offlineIntel: autoIntel,
    mode: 'long',
    tone: 'cinematic',
    capturedAt: now,
  });

  const storiesGap = built.audit.gaps.find((g) => g.id === 'no-stories');
  const officialGap = built.audit.gaps.find((g) => g.id === 'no-official-source');
  const videosGap = built.audit.gaps.find((g) => g.id === 'no-videos');
  assert.equal(storiesGap?.resolved, true);
  assert.equal(officialGap?.resolved, true);
  assert.equal(videosGap?.resolved, true);
  assert.ok(!built.prompt.includes('NO research articles/news stories are attached'));
  assert.ok(built.prompt.includes('do NOT claim the packet has zero sources'));

  assert.ok(built.prompt.includes('SCRIPT-FIRST PRIORITY'));
  assert.ok(built.prompt.includes('~80%+ of your effort'));
  assert.ok(built.prompt.includes('NO markdown image embeds'));
  assert.ok(built.prompt.includes('that number needs one important footnote'));
  assert.ok(built.prompt.includes('that is where the next mystery begins'));
  assert.ok(built.prompt.includes('projected separation'));
  assert.ok(built.prompt.includes('diameter vs. radius'));
  assert.equal(/[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(built.prompt), false);

  assert.ok(built.persianAuditPrompt.includes('بدون هیچ تصویر Markdown'));
  assert.ok(built.persianAuditPrompt.includes('دوباره ترجمه نکن'));
  assert.ok(built.persianAuditPrompt.includes('وضعیت جست‌وجوی وب + هشدار قرمز لینک‌ها و منابع'));
  assert.ok(built.persianAuditPrompt.includes(`امتیاز آمادگی: ${built.audit.readinessScore}/100`));
});

void test('Prompt Power Upgrades — noise-free matching, RSS stripping, fact distillation, Title DNA, 3-bucket comments, Voice Card, and two-phase workflow', () => {
  // 1) RSS chrome stripping & fact-dense distillation
  const noisyApod =
    "APOD Science APOD APOD: 2026 December 22 – Today's APOD Archive Submissions Search APOD Calendar RSS Education About Discuss APOD Astronomy Picture of the Day Discover the cosmos! Each day a different image or photograph of our fascinating universe is featured, along with a brief explanation written by a professional astronomer. Gaia mapped 1.8 billion stars across the Milky Way with microarcsecond precision.";
  const cleanedApod = cleanRssNoise(noisyApod);
  assert.ok(!cleanedApod.includes('Archive Submissions'));
  assert.ok(cleanedApod.includes('Gaia mapped 1.8 billion stars'));

  const longBody = [
    'Welcome back to our weekly space recap newsletter.',
    'Click here to subscribe for more updates every Friday morning.',
    'NASA Chandra measured a projected separation of 1,300 light-years between two supermassive black hole candidates.',
    'Astronomers cautioned that the mass estimate carries roughly a 40% uncertainty margin depending on the model.',
    'Enjoy reading this overview and share it with friends who love astronomy and night sky photography.',
    'Follow-up JWST spectroscopy in 2027 is expected to clarify whether the pair is gravitationally bound.',
  ]
    .join(' ')
    .repeat(3);
  const distilled = distillFactSentences(longBody, 500);
  assert.ok(distilled.includes('1,300 light-years'));
  assert.ok(distilled.includes('40% uncertainty'));
  assert.ok(!distilled.includes('subscribe'));

  // 2) Noise-free BLACKHOLE matching ignores unrelated generic Earth/ISS stories even if brief mentions "Earth"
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
  const cleanIntel = collectOfflineProjectIntel({
    project: bhProject,
    projectStories: [],
    projectVideos: [],
    spaceDeskStories: [
      {
        id: 'chandra-bh-pair',
        title: 'Close Black Hole Pair Confirmed by Chandra',
        url: 'https://www.nasa.gov/image-detail/pair-of-supermassive-black-holes/',
        source: 'NASA',
        publisher: 'NASA',
        official: true,
        summary: 'Tightest orbiting pair of supermassive black holes in the young universe.',
        body: '',
        date: now - 86_400_000,
      },
      {
        id: 'earth-osiris',
        title: 'OSIRIS-APEX Sees Earth from a Distance',
        url: 'https://www.nasa.gov/image-detail/earth-from-distance-ega/',
        source: 'NASA',
        publisher: 'NASA',
        official: true,
        summary: 'OSIRIS-APEX imaged Earth from 2,100 miles above the surface.',
        body: '',
        date: now - 86_400_000,
      },
      {
        id: 'iss-earth',
        title: 'A Colorful View from the International Space Station',
        url: 'https://www.nasa.gov/image-detail/iss075e0292191/',
        source: 'NASA',
        publisher: 'NASA',
        official: true,
        summary: 'City lights across Southeast Asia captured above Earth.',
        body: '',
        date: now - 86_400_000,
      },
      {
        id: 'curiosity-holes',
        title: "NASA's Curiosity Mars Rover Collects Samples",
        url: 'https://www.nasa.gov/image-detail/pia26804/',
        source: 'NASA',
        publisher: 'NASA',
        official: true,
        summary: '49 drill holes captured by Curiosity on Mars.',
        body: '',
        date: now - 86_400_000,
      },
    ],
    lastRadarSearch: {
      query: 'Blackhole',
      days: 30,
      items: [
        makeVideo(
          'td1',
          'Why a 2cm Black Hole Breaks Physics',
          410_000,
          'PT12M00S',
          5,
          now,
          'UC1',
          'SpaceA',
        ),
        makeVideo(
          'td2',
          'Could a Black Hole Swallow Earth in 10 Seconds?',
          390_000,
          'PT11M30S',
          4,
          now,
          'UC2',
          'SpaceB',
        ),
        makeVideo(
          'td3',
          'How Black Hole Mass Actually Works vs Movies',
          280_000,
          'PT13M10S',
          6,
          now,
          'UC3',
          'SpaceC',
        ),
      ],
      subscriberCounts: { UC1: 40_000, UC2: 60_000, UC3: 55_000 },
      savedAt: now,
    },
    videoTranscripts: {
      td1: {
        videoId: 'td1',
        language: 'en',
        isAutoGenerated: false,
        wordCount: 500,
        openingHook: 'Shrink Earth to a coin and everything changes.',
        excerpt: 'Schwarzschild radius equals 2GM over c squared.',
        chapters: [],
        topComments: [
          'Wait, is 2 cm the diameter or the radius?',
          'Actually the event horizon diameter is ~1.77 cm for 1 Earth mass!',
          'That visual explanation finally clicked for me.',
        ],
        fetchedAt: now,
      },
    },
  });

  // Only the genuine black hole article matches — zero ISS/OSIRIS/Curiosity noise!
  assert.equal(cleanIntel.matchedSpaceStories.length, 1);
  assert.equal(cleanIntel.matchedSpaceStories[0]?.story.id, 'chandra-bh-pair');
  assert.ok(cleanIntel.brainSynthesis.titleDna);
  assert.equal(cleanIntel.brainSynthesis.titleDna?.sampleCount, 3);
  assert.ok(cleanIntel.brainSynthesis.titleDna?.winningTriggers.length);
  assert.ok(cleanIntel.brainSynthesis.commentBuckets.questions.length >= 1);
  assert.ok(cleanIntel.brainSynthesis.commentBuckets.skepticism.length >= 1);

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
    offlineIntel: cleanIntel,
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
  assert.ok(p1.prompt.includes('Measured Title DNA'));
  assert.ok(p1.prompt.includes('3-Bucket Audience Comment Mining'));
  assert.ok(p1.prompt.includes('PACKAGING VOICE & HOOK RULES (PHASE 1 — CONCISE)'));
  assert.ok(p1.persianAuditPrompt.includes('وفادار، خط‌به‌خط'));

  // Phase 2: pure script locked onto chosen winning angle
  const p2 = buildProjectPrompt({
    project: bhProject,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    offlineIntel: cleanIntel,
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
  const intel = collectOfflineProjectIntel({
    project,
    projectStories: [],
    projectVideos: [],
    lastRadarSearch: {
      query: 'Europa',
      days: 30,
      items: blueOceanVideos,
      subscriberCounts: { UC1: 40_000, UC2: 50_000, UC3: 120_000, UC4: 200_000 },
      savedAt: now,
    },
  });
  assert.equal(intel.radarIntel?.marketSignal.kind, 'blue-ocean');
  assert.ok(
    intel.brainSynthesis.convergenceSignals.some((s) =>
      s.includes('[MARKET SIGNAL — BLUE-OCEAN BREAKOUT]'),
    ),
  );

  const built = buildProjectPrompt({
    project,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    offlineIntel: intel,
    mode: 'long',
    tone: 'scientific',
    capturedAt: now,
  });
  assert.ok(built.prompt.includes('Market Signal:'));
  assert.ok(built.prompt.includes('Blue-Ocean Breakout'));
  assert.ok(built.prompt.includes('10.00x subs'));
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

  // Autonomously populated project (0 manually linked stories/videos, rich auto-matched intel)
  const autoProject = {
    id: 'proj-auto-bh',
    name: 'TON 618 Black Hole',
    storyIds: [],
    videoIds: [],
    createdAt: now - 10_000,
    updatedAt: now,
  };
  const spaceStories: Story[] = [
    {
      id: 'nasa-ton',
      title: 'NASA Chandra Studies TON 618 Black Hole Luminosity',
      summary: 'Chandra X-ray observatory tracks extreme accretion around TON 618.',
      body: 'Full Chandra report explaining X-ray luminosity, Eddington ratio, and spectroscopic uncertainty bars in massive quasars over multi-year epochs.',
      url: 'https://www.nasa.gov/chandra-ton-618',
      source: 'NASA',
      publisher: 'nasa.gov',
      date: now - 86_400_000,
      official: true,
    },
    {
      id: 'arxiv-ton',
      title: 'TON 618 Quasar Reverberation Mass Estimates',
      summary: 'New optical reverberation measurements refine black hole uncertainty bounds.',
      body: 'Peer-reviewed preprint discussing systematic uncertainties in virial black hole mass scaling relations at high redshift.',
      url: 'https://arxiv.org/abs/2612.00123',
      source: 'arXiv Astrophysics',
      publisher: 'arxiv.org',
      date: now - 172_800_000,
      official: true,
    },
  ];
  const radarVideos = [
    makeVideo(
      'rv1',
      'How Big Is TON 618 Black Hole Really?',
      480_000,
      'PT14M00S',
      4,
      now,
      'UCR1',
      'AstroA',
    ),
    makeVideo(
      'rv2',
      'TON 618 vs Phoenix A Size Comparison',
      320_000,
      'PT12M30S',
      6,
      now,
      'UCR2',
      'AstroB',
    ),
  ];
  const intel = collectOfflineProjectIntel({
    project: autoProject,
    projectStories: [],
    projectVideos: [],
    spaceDeskStories: spaceStories,
    lastRadarSearch: {
      query: 'TON 618 Black Hole',
      days: 30,
      items: radarVideos,
      subscriberCounts: { UCR1: 45_000, UCR2: 80_000 },
      savedAt: now,
    },
    videoTranscripts: {
      rv1: {
        videoId: 'rv1',
        language: 'en',
        isAutoGenerated: false,
        wordCount: 410,
        openingHook: 'Shrink our solar system next to TON 618.',
        excerpt: 'Virial scaling estimates carry huge error bars.',
        chapters: [{ timestamp: '00:00', seconds: 0, title: 'Scale Hook' }],
        topComments: ['Wait is 66 billion solar masses confirmed or an estimate?'],
        fetchedAt: now,
      },
    },
  });

  const autoBuilt = buildProjectPrompt({
    project: autoProject,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    cachedArticles: {
      'nasa-ton': {
        title: 'NASA Chandra Studies TON 618 Black Hole Luminosity',
        paragraphs: [
          'Chandra X-ray observations across multiple epochs constrain the radiative output and jet geometry of TON 618.',
          'Researchers emphasize that reverberation-mapping scaling relations still carry systematic uncertainties at extreme luminosities.',
        ],
        fetchedAt: now,
      },
    },
    videoTranscripts: {
      rv1: {
        videoId: 'rv1',
        language: 'en',
        isAutoGenerated: false,
        wordCount: 410,
        openingHook: 'Shrink our solar system next to TON 618.',
        excerpt: 'Virial scaling estimates carry huge error bars.',
        chapters: [{ timestamp: '00:00', seconds: 0, title: 'Scale Hook' }],
        topComments: ['Wait is 66 billion solar masses confirmed or an estimate?'],
        fetchedAt: now,
      },
    },
    offlineIntel: intel,
    mode: 'long',
    tone: 'scientific',
    capturedAt: now,
  });

  assert.ok(autoBuilt.audit.readinessScore >= 65);
  assert.equal(autoBuilt.audit.readinessLevel, 'strong');
  assert.ok(autoBuilt.prompt.includes('AI VOICEOVER (TTS) NARRATION READINESS'));
  assert.ok(autoBuilt.prompt.includes('TTS Speakability'));
  assert.ok(autoBuilt.persianAuditPrompt.includes('چک تخصصی صداگذاری هوش مصنوعی (TTS Audit'));
});

void test('Offline AI & TTS Checker — flags dirty AI clichés and symbols, passes clean spoken scripts', () => {
  const dirtyScript = [
    '**Delve into** the realm of cosmic wonder! In today’s fast-paced world, let’s dive in and unlock the secrets of TON 618.',
    'Wait—there is more—moreover, this remarkable discovery—furthermore—is truly a testament to modern telescopes—let that sink in.',
    'Scientists measured ~10^4 km/s (although estimates vary widely across telescopes and sensors) — visit https://example.com for details about how gravitational accretion behaves over billions of light-years without ever pausing for a single breath in the narration.',
  ].join('\n');

  const dirtyReport = auditEnglishScriptForHumanAndTts(dirtyScript);
  assert.equal(dirtyReport.verdict, 'rewrite');
  assert.ok(dirtyReport.overallScore < 58);
  assert.ok(dirtyReport.findings.some((f) => f.id === 'ai-cliches'));
  assert.ok(dirtyReport.findings.some((f) => f.id === 'markdown-or-urls'));
  assert.ok(dirtyReport.findings.some((f) => f.id === 'tts-symbols-and-parens'));
  assert.ok(dirtyReport.findings.some((f) => f.id === 'long-tts-sentences'));
  assert.ok(dirtyReport.targetedFixPrompt.includes('Fix these specific issues detected'));

  const cleanScript = [
    'You can shrink an entire planet down to the size of a coin.',
    "Its gravity doesn't fade away. Instead, that tiny speck still pulls just as hard as Earth itself.",
    '[PAUSE]',
    "Most science videos skip the strange part here. At roughly two centimeters wide, Earth's horizon wouldn't glow or roar like a movie portal.",
    'It would stay almost invisible in deep space. Only bending the light behind it.',
  ].join('\n');

  const cleanReport = auditEnglishScriptForHumanAndTts(cleanScript);
  assert.equal(cleanReport.verdict, 'pass');
  assert.ok(cleanReport.overallScore >= 82);
  assert.equal(
    cleanReport.findings.some((f) => f.severity === 'critical'),
    false,
  );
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
