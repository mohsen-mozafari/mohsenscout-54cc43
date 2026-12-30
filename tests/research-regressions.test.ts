import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readFileSync } from 'node:fs';
import fsPromises from 'node:fs/promises';
import path from 'node:path';
import { resolve as resolvePath } from 'node:path';
import test from 'node:test';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { buildChannelAnalysis, type ChannelAnalysis } from '../lib/scout/channel-analysis';
import {
  buildCompactChannelIdentityMasterText,
  buildOptimizedChannelIdentityMasterText,
  buildOptimizedCosyVoiceMasterText,
  getCosyVoiceInstruction,
  getProductionLevelMeta,
  OUTPUT_DELIMITERS,
  TIMELY_DISCOVERY_RE,
} from '../lib/scout/channel-blueprint';
import { classifyNewsContentGaps, computeNewsContentGaps } from '../lib/scout/content-gap';
import {
  hasValidEnglishSearchQuery,
  validateAndImportCurationResponse,
  validateAndImportDiscoveryResponse,
  validateAndImportFollowupResponse,
  validateAndImportScriptAuditResponse,
} from '../lib/scout/external-research-import';
import {
  buildCurationRequestPackage,
  buildDiscoveryRequestPackage,
  buildFollowupRequestPackage,
  buildScriptAuditRequestPackage,
  computeProjectFingerprintFromPrefs,
  computeResearchIdentityFingerprintFromPrefs,
  computeScriptContentHash,
  PACKAGE_TYPE_RESPONSE,
} from '../lib/scout/external-research-package';
import { cleanRssNoise, type Story } from '../lib/scout/feed';
import {
  buildFourEngineSnapshot,
  formatFourEngineSnapshotForExternalAi,
  formatFourEngineSnapshotForPrompt,
  MAX_EXTERNAL_AI_ANALYZED_VIDEOS_PER_CHANNEL,
} from '../lib/scout/four-engine-research';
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
  derivePipelineStepperState,
  verifyFollowupRerunAuthorization,
  verifySnapshotLinkage,
  verifyStage1Authorization,
  verifyStage4Authorization,
} from '../lib/scout/pipeline-guard';
import {
  cancelPipelineRun,
  getPipelineRuntime,
  isPipelineRunActive,
  startPipelineBackgroundTask,
  usePipelineRuntime,
} from '../lib/scout/pipeline-runtime-store';
import {
  buildProjectPrompt,
  LARGE_PROMPT_CHAR_LIMIT,
  parsePhase1PackagingResponse,
  PROMPT_MODES,
  PROMPT_TONES,
} from '../lib/scout/project-prompt';
import {
  buildFilteredExternalFixPrompt,
  buildStudioMetaParts,
  resolveStudioProject,
  resolveTwoFileAuditPair,
  resolveWorkflowCopyLabel,
} from '../lib/scout/prompt-studio';
import {
  assessWorkspaceBrainState,
  buildTopicSemanticProfile,
  resolveActiveProjectTopicAndBrief,
} from '../lib/scout/research-brain';
import {
  discoverTopChannelsFromLocalData,
  estimateCoordinatorQuotaUnits,
  evaluateLocalCompletenessGate,
  isTransientEngineError,
  runFourLocalEnginesFromPlan,
} from '../lib/scout/research-coordinator';
import {
  formatEngineCatalogForPackage,
  RESEARCH_PACKAGE_SCHEMA_VERSION,
} from '../lib/scout/research-engine-catalog';
import {
  assessExternalWebSourceQuality,
  buildRecoveryQueryVariants,
  classifyScientificWebSource,
  extractChannelTargetFromPythonRow,
  mergeGapProgress,
  mergeProjectResearchSessions,
  resolveTwoTrackYouTubeFilters,
  validateAndDisambiguateQuery,
} from '../lib/scout/research-quality-helpers';
import {
  hydrateResearchSections,
  replayPreReadyMutations,
  useResearch,
} from '../lib/scout/research-store';
import type {
  EngineExecutionPlan,
  ExternalResearchSession,
  FourEngineResearchSnapshot,
  ProjectStudioPrefs,
} from '../lib/scout/research-types';
import { formatProjectMarkdown, type ResearchProject } from '../lib/scout/research-utils';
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
import { VOICE_CARD_PRESETS } from '../lib/scout/voice-card';
import { clearVideoCache, fetchChannelSubscribers, type Video } from '../lib/scout/youtube';
import {
  extractCaptionTracksFromInnertubeJson,
  extractCaptionTracksFromWatchHtml,
  extractChaptersFromDescription,
  parseTimedTextPayload,
} from '../lib/scout/youtube-transcripts';

// --- Engine Upgrades ---
(() => {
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
      ...makeRawVideo(
        id,
        title,
        new Date(now.getTime() - daysAgo * 86_400_000).toISOString(),
        views,
      ),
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
          built.prompt.includes(
            'single sharpest paradox, anomaly, or counterintuitive visual fact',
          ),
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
        {
          id: 'v2',
          title: 'Event Horizon Deep Dive',
          description: '',
          channel: 'Cosmo',
          stats: [],
        },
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
        {
          tStartMs: 32000,
          segs: [{ utf8: 'At 40 billion solar masses, TON 618 bends spacetime.' }],
        },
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
    assert.equal(
      finalizeSearchQuery('سیاهچاله Supermassive Black Hole!'),
      'Supermassive Black Hole',
    );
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
    assert.equal(
      sameTopicRecent('mars rover water ice', 'mars rover launch schedule delay'),
      false,
    );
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
    assert.equal(
      innertubeTracks[0]?.baseUrl,
      'https://www.youtube.com/api/timedtext?v=bh1&lang=en',
    );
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
    assert.equal(
      buildArxivSearchQuery('black hole merger'),
      'all:black+AND+all:hole+AND+all:merger',
    );
    assert.equal(buildArxivSearchQuery('JWST'), 'all:jwst');
    assert.equal(buildArxivSearchQuery(''), '');
    assert.equal(buildArxivSearchQuery('a b'), '');
    assert.equal(
      buildArxivSearchQuery('a black hole black event horizon disk jet'),
      'all:black+AND+all:hole+AND+all:event+AND+all:horizon',
    );

    const voiceCardSrc = readFileSync(
      resolvePath(process.cwd(), 'lib/scout/voice-card.ts'),
      'utf8',
    );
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

    const promptSrc = readFileSync(
      resolvePath(process.cwd(), 'lib/scout/project-prompt.ts'),
      'utf8',
    );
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
      makeVideo(
        'b3',
        'NASA Clipper Trajectory Breakdown',
        90_000,
        'PT10M00S',
        8,
        now,
        'UC3',
        'MidC',
      ),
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
})();

// --- Research Quality Upgrade ---
(() => {
  function makeVideo(idx: number, overrides: Partial<Video> = {}): Video {
    const id = `rq_${String(idx).padStart(8, '0')}`;
    const views = 40_000 + idx * 5_000;
    const stats: Array<{ label: string; count: string }> = [
      { label: 'Views', count: String(views) },
    ];
    if (idx !== 1) {
      stats.push({ label: 'Likes', count: String(1_200 + idx * 50) });
    }
    stats.push({ label: 'Comments', count: idx === 1 ? '0' : String(120 + idx * 10) });
    const day = String(1 + (idx % 28)).padStart(2, '0');
    return {
      id,
      title: `Neutron Star Collision Evidence ${idx}`,
      description: `Observation log ${idx}.`,
      channel: `Astrophysics Weekly ${idx % 4}`,
      channelId: `UC${String(idx % 4).padStart(22, '1')}`,
      date: `2026-08-${day}T00:00:00Z`,
      image: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      duration: '12:00',
      isHd: true,
      hasCaptions: true,
      stats,
      ...overrides,
    };
  }

  // ---------------------------------------------------------------------------
  // 4. Snapshot Integrity (Full Records, Null !== 0, Separate Baselines, Omitted Count)
  // ---------------------------------------------------------------------------
  void test('4. Snapshot preserves null vs 0 metrics, custom Python columns, separate Radar baseline, and reports omittedCount', () => {
    const videos = Array.from({ length: 45 }, (_, i) => makeVideo(i + 1));
    const radarVideos = videos.slice(0, 6);
    const firstChId = radarVideos[0]?.channelId ?? 'UC0000000000000000000001';
    const radarAnalysis = analyzeOpportunityVideos(
      radarVideos,
      Date.parse('2026-12-25T10:00:00Z'),
      {
        subscriberCounts: { [firstChId]: 10_000 },
      },
    );

    const pyRows = Array.from({ length: 35 }, (_, i) => ({
      Title: `Py Video ${i + 1}`,
      Channel: `PyCh ${i + 1}`,
      URL: `https://www.youtube.com/watch?v=py_${String(i + 1).padStart(8, '0')}`,
      Views: 90_000 + i * 1000,
      Subscribers: i === 0 ? null : 10_000,
      'Custom Outlier Ratio': Number((9 + i * 0.1).toFixed(2)),
    }));

    // Default 30-record cap should record omittedCount explicitly
    const capped = buildFourEngineSnapshot({
      collectedAt: '2026-12-25T10:00:00Z',
      youtubeQuery: 'neutron star collision',
      youtubeVideos: videos,
      radarQuery: 'kilonova',
      radarAnalysis,
      pythonTopic: 'neutron star',
      pythonResponse: {
        ok: true,
        topic: 'neutron star',
        rows: pyRows,
        workbookFileName: 'neutron-star.xlsx',
        quota: { searchCalls: 1, generalUnits: 100 },
        warnings: [],
        error: null,
      },
      channelTargets: [],
      channelAnalyses: [],
      channelErrors: [],
    });

    assert.equal(capped.youtubeSearch.records.length, 30);
    assert.equal(capped.youtubeSearch.omittedCount, 15);
    // First video has undefined likes -> null (NOT 0), comments === 0 (real zero)
    assert.equal(capped.youtubeSearch.records[0]?.likes, null);
    assert.equal(capped.youtubeSearch.records[0]?.comments, 0);
    assert.equal(capped.pythonScout.records.length, 30);
    assert.equal(capped.pythonScout.omittedCount, 5);
    assert.equal(capped.pythonScout.records[0]?.['Custom Outlier Ratio'], 9);
    assert.ok(capped.opportunityRadar.baseline?.runId);

    // Full export override keeps all 45 YouTube & 35 Python records
    const full = buildFourEngineSnapshot({
      collectedAt: '2026-12-25T10:00:00Z',
      youtubeQuery: 'neutron star collision',
      youtubeVideos: videos,
      radarQuery: 'kilonova',
      radarAnalysis,
      pythonTopic: 'neutron star',
      pythonResponse: {
        ok: true,
        topic: 'neutron star',
        rows: pyRows,
        workbookFileName: 'neutron-star.xlsx',
        quota: { searchCalls: 1, generalUnits: 100 },
        warnings: [],
        error: null,
      },
      channelTargets: [],
      channelAnalyses: [],
      channelErrors: [],
      maxRecordsOverride: 200,
    });

    assert.equal(full.youtubeSearch.records.length, 45);
    assert.equal(full.youtubeSearch.omittedCount, 0);
    assert.equal(full.pythonScout.records.length, 35);
    assert.equal(full.pythonScout.omittedCount, 0);
  });

  // ---------------------------------------------------------------------------
  // Query Disambiguation, Two-Track Filters & Recovery Variants
  // ---------------------------------------------------------------------------
  void test('Query disambiguation, two-track filters, and recovery variants behave deterministically', () => {
    const shortCheck = validateAndDisambiguateQuery({
      query: 'black',
      topic: 'Supermassive Black Hole Spin',
      days: 7,
    });
    assert.equal(shortCheck.adjusted, true);
    assert.ok(shortCheck.reasons.length > 0);
    assert.ok(shortCheck.query.length > 'black'.length);

    const twoTrack = resolveTwoTrackYouTubeFilters({
      mode: 'long',
      lengthLabel: '12-15m',
      longLength: '12-15m',
      topic: 'LIGO Gravitational Waves',
    });
    assert.equal(twoTrack.duration, 'medium');
    assert.equal(twoTrack.ytDays, 0);
    assert.equal(twoTrack.radarDays, 365);

    const variants = buildRecoveryQueryVariants('LIGO GW230529 merger', [
      'LIGO gravitational wave',
    ]);
    assert.ok(variants.length >= 1);
  });

  function makeSampleChannel(channelId = 'UC1234567890123456789012'): ChannelAnalysis {
    const now = new Date('2026-12-25T10:00:00Z');
    const rawVideos: RawVideo[] = [
      {
        videoId: 'ch_vid_a1',
        title: 'Magnetar Magnetic Reconnection Explained',
        description: 'Observatory overview',
        publishedAt: '2026-10-01T00:00:00Z',
        durationSeconds: 780,
        viewCount: 95_000,
        likeCount: 4_100,
        commentCount: 280,
        definition: 'hd',
        caption: true,
        tags: ['magnetar', 'astrophysics'],
        categoryId: '28',
        thumbnail: '',
      },
    ];
    const rows = computeVideoRows(rawVideos, now);
    const dataset: ChannelDataset = {
      channel: {
        id: channelId,
        title: 'Cosmic Observatory',
        description: 'Astrophysics deep dives',
        publishedAt: '2020-05-01T00:00:00Z',
        subscriberCount: 80_000,
        totalViewCount: 5_000_000,
        videoCount: 40,
        uploadsPlaylistId: 'UU1234567890123456789012',
        thumbnail: '',
      },
      summary: computeChannelSummary(rows),
      videos: rows,
      generatedAt: now.toISOString(),
    };
    return buildChannelAnalysis(dataset, channelId);
  }

  // ---------------------------------------------------------------------------
  // Local Completeness Gate (4-Engine + Channel + Python Android + Web + Stage B Coverage)
  // ---------------------------------------------------------------------------
  void test('evaluateLocalCompletenessGate blocks incomplete/2-engine runs, validates Stage B coverage & primary web sources, and honors reasoned override', () => {
    const emptySnap = buildFourEngineSnapshot({
      collectedAt: '2026-12-25T10:00:00Z',
      youtubeQuery: '',
      youtubeVideos: [],
      radarQuery: '',
      radarAnalysis: null,
      pythonTopic: '',
      pythonResponse: null,
      channelTargets: [],
      channelAnalyses: [],
      channelErrors: [],
    });
    const emptyGate = evaluateLocalCompletenessGate({ snapshot: emptySnap });
    assert.equal(emptyGate.status, 'incomplete');
    assert.equal(emptyGate.sufficiencyMet, false);
    assert.ok(emptyGate.checks.some((c) => c.severity === 'blocker'));

    const basePlan: EngineExecutionPlan = {
      source: 'user_override',
      rationaleFa: '',
      youtubeSearch: {
        query: 'magnetar',
        order: 'relevance',
        duration: 'any',
        days: 0,
        count: 30,
        language: 'en',
        region: '',
      },
      opportunityRadar: {
        query: 'magnetar',
        order: 'viewCount',
        duration: 'any',
        days: 365,
        count: 30,
        language: 'en',
        region: '',
      },
      pythonScout: {
        enabled: true,
        topic: 'magnetar',
        since: 'year',
        length: 'any',
        sort: 'breakout',
        maxResults: 30,
      },
      channelAnalyzerTargets: ['UC1234567890123456789012'],
    };

    // 1) Two-engine snapshot (YT + Radar only; Channel Analyzer = 0, Python = 0) MUST NOT pass as sufficient/complete
    const twoEngineSnap = buildFourEngineSnapshot({
      collectedAt: '2026-12-25T10:00:00Z',
      youtubeQuery: 'magnetar flare',
      youtubeVideos: Array.from({ length: 12 }, (_, i) => makeVideo(i + 1)),
      radarQuery: 'magnetar flare',
      radarAnalysis: analyzeOpportunityVideos(
        Array.from({ length: 6 }, (_, i) => makeVideo(i + 1)),
        Date.parse('2026-12-25T10:00:00Z'),
      ),
      pythonTopic: 'magnetar',
      pythonResponse: null,
      channelTargets: [],
      channelAnalyses: [],
      channelErrors: [],
    });
    const baseSession: ExternalResearchSession = {
      topic: 'magnetar flare',
      workflowState: 'curation_response_validated',
      resolvedPillar: 'cosmic_mysteries',
      resolvedNarrativeMode: 'investigation',
      selectedCosyCodes: [],
      roundsCompleted: 1,
      sufficiencyMet: false,
      sufficiencyStatus: 'partially_sufficient',
      sufficiencyReason: 'pending',
      projectFingerprint: 'fp_12345678',
      plan: basePlan,
      audit: {
        acceptedVideos: [],
        acceptedChannels: [],
        rejectedItems: [],
        webFindings: [],
        qualityPassed: true,
        completenessNoteFa: '',
        refinementNeeded: false,
      },
      externalSources: [
        {
          title: 'NASA Magnetar Note',
          url: 'https://science.nasa.gov/magnetar',
          verificationStatus: 'ai_reported_unverified',
        },
        {
          title: 'Nature Magnetar Paper',
          url: 'https://www.nature.com/articles/s41586-026-00001-1',
          peerReviewed: true,
          sourceType: 'peer_reviewed',
          verificationStatus: 'ai_reported_unverified',
        },
      ],
      searchQueries: ['magnetar'],
      counts: {
        youtubeRaw: 12,
        youtubeAccepted: 0,
        radarRaw: 6,
        radarAccepted: 0,
        pythonRaw: 0,
        pythonAccepted: 0,
        channelsRaw: 0,
        channelsAccepted: 0,
        webSources: 2,
        externalSourcesAccepted: 2,
        invalidRefsRejected: 0,
        localRuns: 2,
        cachedRuns: 0,
        failedRuns: 0,
      },
      completedAt: '2026-12-25T10:10:00Z',
    };

    const twoEngineAndroid = evaluateLocalCompletenessGate({
      snapshot: twoEngineSnap,
      session: baseSession,
      isAndroid: true,
      hasYouTubeApiKey: true,
    });
    assert.equal(twoEngineAndroid.status, 'incomplete');
    assert.equal(twoEngineAndroid.sufficiencyMet, false);
    assert.ok(twoEngineAndroid.gaps.some((g) => g.includes('Python Scout')));
    assert.ok(twoEngineAndroid.gaps.some((g) => g.includes('Channel Analyzer')));

    // Empty-selection curation MUST NOT be bypassable even with userOverride
    const blockedEmptyOverride = evaluateLocalCompletenessGate({
      snapshot: twoEngineSnap,
      session: baseSession,
      isAndroid: true,
      hasYouTubeApiKey: true,
      userOverride: {
        enabled: true,
        reason: 'Trying to override empty curation selection should stay blocked',
        overriddenGaps: twoEngineAndroid.gaps,
        overriddenAt: '2026-12-25T10:12:00Z',
      },
    });
    assert.equal(blockedEmptyOverride.status, 'incomplete');
    assert.equal(blockedEmptyOverride.sufficiencyMet, false);

    // Reasoned userOverride unlocks a 2-engine pre-curation run while preserving underlying incomplete status
    const preCurationSession: ExternalResearchSession = {
      ...baseSession,
      workflowState: 'local_research_partial',
      audit: {
        ...baseSession.audit,
        qualityPassed: false,
        refinementNeeded: false,
      },
    };
    const overriddenGate = evaluateLocalCompletenessGate({
      snapshot: twoEngineSnap,
      session: preCurationSession,
      isAndroid: true,
      hasYouTubeApiKey: true,
      userOverride: {
        enabled: true,
        reason:
          'User inspected partial evidence and intentionally proceeded without Python results',
        overriddenGaps: twoEngineAndroid.gaps,
        overriddenAt: '2026-12-25T10:12:00Z',
      },
    });
    assert.equal(overriddenGate.status, 'incomplete');
    assert.equal(overriddenGate.sufficiencyMet, true);
    assert.equal(overriddenGate.overridden, true);
    assert.ok(overriddenGate.overrideReason?.includes('intentionally proceeded'));

    // 2) Full 4-engine Android snapshot + valid Stage B engineCoverage + primary institutional/peer-reviewed web sources -> complete
    const fullSnap = buildFourEngineSnapshot({
      collectedAt: '2026-12-25T10:00:00Z',
      youtubeQuery: 'magnetar flare',
      youtubeVideos: Array.from({ length: 12 }, (_, i) => makeVideo(i + 1)),
      radarQuery: 'magnetar flare',
      radarAnalysis: analyzeOpportunityVideos(
        Array.from({ length: 6 }, (_, i) => makeVideo(i + 1)),
        Date.parse('2026-12-25T10:00:00Z'),
      ),
      pythonTopic: 'magnetar',
      pythonResponse: {
        ok: true,
        topic: 'magnetar',
        rows: [
          {
            Title: 'Py Magnetar',
            Creator: 'AstroPy',
            'Video Link': 'https://www.youtube.com/watch?v=pymag000001',
            'Video ID': 'pymag000001',
            Views: 150_000,
            Subscribers: 12_000,
            'Views/Sub': 12.5,
            Posted: '2026-09-01',
          },
        ],
        workbookFileName: 'magnetar.xlsx',
        quota: { searchCalls: 1, generalUnits: 100 },
        warnings: [],
        error: null,
      },
      channelTargets: ['UC1234567890123456789012'],
      channelAnalyses: [makeSampleChannel()],
      channelErrors: [],
    });

    const completeSession: ExternalResearchSession = {
      ...baseSession,
      audit: {
        ...baseSession.audit,
        rejectedItems: [
          {
            tab: 'youtubeSearch',
            idOrHandle: 'rq_00000009',
            label: 'YT Rej 1',
            reason: 'Duplicate angle',
          },
          {
            tab: 'youtubeSearch',
            idOrHandle: 'rq_00000010',
            label: 'YT Rej 2',
            reason: 'Off-topic',
          },
          {
            tab: 'youtubeSearch',
            idOrHandle: 'rq_00000011',
            label: 'YT Rej 3',
            reason: 'Low signal',
          },
          { tab: 'youtubeSearch', idOrHandle: 'rq_00000012', label: 'YT Rej 4', reason: 'Noise' },
          {
            tab: 'opportunityRadar',
            idOrHandle: 'rq_00000005',
            label: 'Radar Rej 1',
            reason: 'Duplicate',
          },
          {
            tab: 'opportunityRadar',
            idOrHandle: 'rq_00000006',
            label: 'Radar Rej 2',
            reason: 'Outdated',
          },
        ],
        acceptedVideos: [
          {
            tab: 'youtubeSearch',
            videoId: 'rq_00000001',
            title: 'Magnetar Video 1',
            channel: 'Space Lab',
            url: 'https://www.youtube.com/watch?v=rq_00000001',
            reason: 'Top benchmark',
          },
        ],
        engineCoverage: [
          {
            engineId: 'youtubeSearch',
            receivedCount: 12,
            relevantCount: 8,
            rejectedCount: 4,
            note: 'ok',
          },
          {
            engineId: 'opportunityRadar',
            receivedCount: 6,
            relevantCount: 4,
            rejectedCount: 2,
            note: 'ok',
          },
          {
            engineId: 'pythonScout',
            receivedCount: 1,
            relevantCount: 1,
            rejectedCount: 0,
            note: 'ok',
          },
          {
            engineId: 'channelAnalyzer',
            receivedCount: 1,
            relevantCount: 1,
            rejectedCount: 0,
            note: 'ok',
          },
        ],
        unresolvedClaimRefsCount: 0,
      },
    };

    const fullGate = evaluateLocalCompletenessGate({
      snapshot: fullSnap,
      session: completeSession,
      isAndroid: true,
      hasYouTubeApiKey: true,
    });
    assert.equal(fullGate.status, 'complete');
    assert.equal(fullGate.sufficiencyMet, true);
    assert.equal(
      (fullGate.structuredGaps ?? []).filter((g) => g.severity === 'blocker').length,
      0,
      'Complete 4-engine gate must have zero blocker gaps',
    );

    // Mismatched engineCoverage or unresolved claim refs downgrade from 'complete' to 'sufficient' with gaps flagged
    const badCoverageGate = evaluateLocalCompletenessGate({
      snapshot: fullSnap,
      session: {
        ...completeSession,
        audit: {
          ...completeSession.audit,
          engineCoverage: [
            {
              engineId: 'youtubeSearch',
              receivedCount: 99,
              relevantCount: 8,
              rejectedCount: 4,
              note: 'mismatch',
            },
            {
              engineId: 'opportunityRadar',
              receivedCount: 6,
              relevantCount: 4,
              rejectedCount: 2,
              note: 'ok',
            },
            {
              engineId: 'pythonScout',
              receivedCount: 1,
              relevantCount: 1,
              rejectedCount: 0,
              note: 'ok',
            },
            {
              engineId: 'channelAnalyzer',
              receivedCount: 1,
              relevantCount: 1,
              rejectedCount: 0,
              note: 'ok',
            },
          ],
          unresolvedClaimRefsCount: 2,
        },
      },
      isAndroid: true,
      hasYouTubeApiKey: true,
    });
    // Mismatched engineCoverage or unresolved claim refs MUST fail closed (incomplete, sufficiencyMet: false)
    assert.equal(badCoverageGate.status, 'incomplete');
    assert.equal(badCoverageGate.sufficiencyMet, false);
    assert.ok(badCoverageGate.gaps.some((g) => g.includes('engineCoverage')));
    assert.ok(badCoverageGate.gaps.some((g) => g.includes('factClaim reference')));
  });

  void test('assessExternalWebSourceQuality distinguishes news blogs from primary institutional & peer-reviewed domains', () => {
    const newsOnly = assessExternalWebSourceQuality([
      {
        title: 'Space News Blog',
        url: 'https://www.space.com/example-article',
        verificationStatus: 'ai_reported_unverified',
      },
      {
        title: 'LiveScience Article',
        url: 'https://www.livescience.com/example-article',
        verificationStatus: 'ai_reported_unverified',
      },
    ]);
    assert.equal(newsOnly.uniqueDomains, 2);
    assert.equal(newsOnly.hasPrimaryOrPeerEvidence, false);

    const mixedPrimary = assessExternalWebSourceQuality([
      {
        title: 'Space News Blog',
        url: 'https://www.space.com/example-article',
        verificationStatus: 'ai_reported_unverified',
      },
      {
        title: 'ESA Science Release',
        url: 'https://www.esa.int/Science_Exploration/Space_Science/Example',
        verificationStatus: 'ai_reported_unverified',
      },
    ]);
    assert.equal(mixedPrimary.authoritativeCount, 1);
    assert.equal(mixedPrimary.hasPrimaryOrPeerEvidence, true);
  });

  // ---------------------------------------------------------------------------
  // 9. External AI Script Audit Round-Trip
  // ---------------------------------------------------------------------------
  void test('9. External script audit package round-trip works cleanly without offline audit bias', () => {
    const cleanScript =
      'In November 2026, astronomers spotted a bright burst deep inside a quiet galaxy. The signal lasted less than two seconds, yet it released more energy than our Sun emits in ten million years. Nobody expected a neutron star merger to hide behind so much dust.';

    // External AI Script Audit export + zero-trust import
    const pkg = buildScriptAuditRequestPackage({
      projectId: 'proj-audit',
      topic: 'Magnetar Giant Flare',
      scriptText: cleanScript,
    });
    assert.equal(pkg.metadata.stage, 'script_audit');
    assert.ok(pkg.content.includes('Magnetar Giant Flare'));

    const imported = validateAndImportScriptAuditResponse({
      rawText: JSON.stringify({
        packageType: PACKAGE_TYPE_RESPONSE,
        schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
        requestId: pkg.metadata.requestId,
        projectFingerprint: pkg.metadata.projectFingerprint,
        stage: 'script_audit',
        overallScore: 86,
        humanScore: 88,
        rhythmScore: 84,
        epistemicScore: 85,
        ttsScore: 87,
        verdictLabelFa: 'متن قوی با چند اصلاح جزئی',
        summaryFa: 'ریتم خوب است و تنها یک جمله نیاز به کوتاه‌تر شدن دارد.',
        issues: [
          {
            severity: 'warning',
            category: 'rhythm',
            titleFa: 'جمله دوم کمی طولانی است',
            detailFa: 'برای تنفس بهتر TTS آن را به دو جمله بشکنید.',
          },
        ],
        fixPromptEn: 'Split sentence two into two shorter clauses.',
      }),
      expectedRequestId: pkg.metadata.requestId,
      expectedProjectFingerprint: pkg.metadata.projectFingerprint,
    });

    assert.equal(imported.ok, true);
    assert.equal(imported.result?.overallScore, 86);
    assert.equal(imported.result?.issues.length, 1);
  });

  // ---------------------------------------------------------------------------
  // 11. Python Scout Real scout.py Column Mapping & Channel Target Extraction
  // ---------------------------------------------------------------------------
  void test('11. Python Scout snapshot & Curation map real scout.py columns and never mistake Creator name for Channel ID', () => {
    const realPythonRow: Record<string, unknown> = {
      Title: 'Extreme Exoplanet Weather',
      Creator: 'ExoWorld Labs',
      Handle: '@exoworldlabs',
      'Channel URL': 'https://www.youtube.com/channel/UC9999999999999999999999',
      'Video Link': 'https://www.youtube.com/watch?v=pyreal_0001',
      'Video ID': 'pyreal_0001',
      Views: 410_000,
      Subscribers: 20_500,
      'Views/Sub': 20.0,
      Posted: '2026-10-05',
    };

    // Never treat display name "Creator" as channel target when Handle / Channel URL are absent
    assert.equal(extractChannelTargetFromPythonRow({ Creator: 'Display Name Only' }), null);
    assert.equal(
      extractChannelTargetFromPythonRow(realPythonRow)?.target,
      'UC9999999999999999999999',
    );
    assert.equal(
      extractChannelTargetFromPythonRow({ Handle: 'cosmos_daily' })?.target,
      '@cosmos_daily',
    );

    const snap = buildFourEngineSnapshot({
      collectedAt: '2026-12-25T10:00:00Z',
      youtubeQuery: 'exoplanet weather',
      youtubeVideos: [],
      radarQuery: 'exoplanet',
      radarAnalysis: null,
      pythonTopic: 'exoplanet weather',
      pythonResponse: {
        ok: true,
        topic: 'exoplanet weather',
        rows: [realPythonRow],
        workbookFileName: 'exo.xlsx',
        quota: { searchCalls: 1, generalUnits: 100 },
        warnings: [],
        error: null,
      },
      channelTargets: [],
      channelAnalyses: [],
      channelErrors: [],
    });

    const pkg = buildCurationRequestPackage({
      projectId: 'p-py',
      topic: 'Exoplanet Weather',
      snapshot: snap,
    });
    const imported = validateAndImportCurationResponse({
      rawText: JSON.stringify({
        packageType: PACKAGE_TYPE_RESPONSE,
        schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
        requestId: pkg.metadata.requestId,
        projectFingerprint: pkg.metadata.projectFingerprint,
        stage: 'curation',
        roundIndex: 1,
        engineCoverage: [
          {
            engineId: 'youtubeSearch',
            receivedCount: 0,
            relevantCount: 0,
            rejectedCount: 0,
            note: 'Empty.',
          },
          {
            engineId: 'opportunityRadar',
            receivedCount: 0,
            relevantCount: 0,
            rejectedCount: 0,
            note: 'Empty.',
          },
          {
            engineId: 'pythonScout',
            receivedCount: 1,
            relevantCount: 1,
            rejectedCount: 0,
            note: 'Kept breakout row.',
          },
          {
            engineId: 'channelAnalyzer',
            receivedCount: 0,
            relevantCount: 0,
            rejectedCount: 0,
            note: 'Empty.',
          },
        ],
        selectedRecords: [
          {
            engineId: 'pythonScout',
            recordId: 'pyreal_0001',
            role: 'breakout',
            reason: '20x Views/Sub breakout',
          },
        ],
        qualityPassed: true,
        refinementNeeded: false,
      }),
      expectedRequestId: pkg.metadata.requestId,
      expectedProjectFingerprint: pkg.metadata.projectFingerprint,
      snapshot: snap,
    });

    assert.equal(imported.ok, true);
    assert.equal(imported.audit?.acceptedVideos.length, 1);
    assert.equal(imported.audit?.acceptedVideos[0]?.channel, 'ExoWorld Labs');
    assert.equal(
      imported.audit?.acceptedVideos[0]?.url,
      'https://www.youtube.com/watch?v=pyreal_0001',
    );
    assert.equal(imported.audit?.acceptedVideos[0]?.publishedAt, '2026-10-05');
  });

  // ---------------------------------------------------------------------------
  // 12. Coordinator Bounded Transient Retry, Query Recovery & Non-Retry Guard
  // ---------------------------------------------------------------------------
  void test('12. Coordinator retries transient errors with bound, never retries quota/bad-key, and recovers zero-result YT query', async () => {
    assert.equal(isTransientEngineError(new Error('ETIMEDOUT socket hang up')), true);
    assert.equal(isTransientEngineError(new Error('YouTube quota exceeded (403)')), false);
    assert.equal(isTransientEngineError(new Error('BAD_KEY invalid api key')), false);

    let ytCalls = 0;
    let quotaChCalls = 0;
    const plan: EngineExecutionPlan = {
      source: 'external_ai_validated',
      rationaleFa: 'test plan',
      youtubeSearch: {
        query: 'JWST Hycean K2-18b DMS',
        order: 'relevance',
        duration: 'medium',
        days: 0,
        count: 10,
        language: 'en',
        region: '',
      },
      opportunityRadar: {
        query: 'Hycean planet JWST',
        order: 'viewCount',
        duration: 'any',
        days: 365,
        count: 10,
        language: 'en',
        region: '',
      },
      pythonScout: {
        enabled: false,
        topic: 'Hycean planet',
        since: 'year',
        length: 'any',
        sort: 'breakout',
        maxResults: 10,
      },
      channelAnalyzerTargets: ['UC1234567890123456789012'],
      videoIntelEnabled: true,
      videoIntelMaxVideos: 2,
    };

    const res = await runFourLocalEnginesFromPlan({
      topic: 'JWST Hycean K2-18b',
      plan,
      youtubeApiKey: 'dummy-key',
      isAndroid: false,
      retryDelayMs: 1,
      maxTransientRetries: 1,
      enableEmptyQueryRecovery: true,
      preserveExternalAiQueries: false,
      deps: {
        runYouTubeSearch: async (q) => {
          ytCalls += 1;
          // First pass returns empty, recovery variant returns real video
          return q === 'JWST Hycean K2-18b DMS'
            ? []
            : [makeVideo(10, { title: 'JWST Hycean K2-18b DMS Spectrum Analysis' })];
        },
        runRadarSearch: async () => {
          // Fails with transient error once, then succeeds on retry
          if (quotaChCalls === 0) {
            quotaChCalls += 1;
            throw new Error('503 temporary upstream error');
          }
          return analyzeOpportunityVideos(
            [makeVideo(11, { title: 'Hycean Planet JWST Deep Dive' })],
            Date.parse('2026-12-25T10:00:00Z'),
          );
        },
        runChannelAudit: async () => {
          throw new Error('quotaExceeded 403 daily limit');
        },
        runVideoIntel: async (vid) => ({
          videoId: vid,
          title: 'Recovered Hycean Breakdown',
          url: `https://www.youtube.com/watch?v=${vid}`,
          channel: 'Astro Lab',
          description: '00:00 Intro\n02:15 Spectroscopy',
          transcriptSource: 'captions',
          openingHook: 'What if an ocean world twice Earth size hid under hydrogen skies?',
          transcriptExcerpt: 'Full spectrum excerpt...',
          wordCount: 820,
          chapters: [{ timestamp: '02:15', title: 'Spectroscopy' }],
          topComments: ['Great explanation of DMS uncertainty!'],
          retrievedAt: '2026-12-25T10:00:00Z',
          fromCache: false,
        }),
      },
    });

    assert.ok(ytCalls >= 2, 'Zero-result YouTube query should trigger recovery query pass');
    assert.equal(res.statuses.youtubeSearch, 'complete');
    assert.equal(res.statuses.opportunityRadar, 'complete');
    assert.equal(res.statuses.channelAnalyzer, 'failed');
    assert.equal(res.snapshot.videoIntelligence?.records.length, 2);
  });

  // ---------------------------------------------------------------------------
  // 13. Stage A Auto-Pillar Resolution, Stage B runId + Unresolved Refs, Follow-Up No-Op Guard, Script Audit Variants
  // ---------------------------------------------------------------------------
  void test('13. Stage A auto-pillar resolution, Stage B multi-run runId + unresolved evidenceRefs, Follow-up no-op rejection, and Script Audit variants', () => {
    // Auto pillar resolution must NOT hardcode 'cosmic_mysteries' when topic is a biological/anomaly story
    const exoBioPkg = buildDiscoveryRequestPackage({
      projectId: 'p-auto',
      topic: 'Deep Sea Extremophiles That Survive Without Sunlight or Oxygen',
      isAndroid: true,
      hasYouTubeApiKey: true,
    });
    assert.ok(exoBioPkg.content.includes('Defies Expectations'));
    assert.ok(exoBioPkg.content.includes('liveYouTubeSearchAvailable'));
    assert.ok(exoBioPkg.content.includes('"videoIntelEnabled": true'));

    // Multi-run snapshot with runId + unresolved claim ref check
    const snap = buildFourEngineSnapshot({
      collectedAt: '2026-12-25T10:00:00Z',
      youtubeQuery: 'deep sea extremophiles',
      youtubeVideos: [makeVideo(1), makeVideo(2)],
      radarQuery: 'extremophiles discovery',
      radarAnalysis: analyzeOpportunityVideos([makeVideo(2)], Date.parse('2026-12-25T10:00:00Z')),
      pythonTopic: 'extremophiles',
      pythonResponse: null,
      channelTargets: [],
      channelAnalyses: [],
      channelErrors: [],
    });
    const radarRunId = snap.opportunityRadar.runs?.[0]?.runId;
    assert.ok(radarRunId);

    const curPkg = buildCurationRequestPackage({
      projectId: 'p-auto',
      topic: 'Deep Sea Extremophiles',
      snapshot: snap,
    });
    assert.ok(curPkg.content.includes('"engineCoverage"'));

    const importedCur = validateAndImportCurationResponse({
      rawText: JSON.stringify({
        packageType: PACKAGE_TYPE_RESPONSE,
        schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
        requestId: curPkg.metadata.requestId,
        projectFingerprint: curPkg.metadata.projectFingerprint,
        stage: 'curation',
        roundIndex: 1,
        engineCoverage: [
          {
            engineId: 'youtubeSearch',
            receivedCount: 2,
            relevantCount: 1,
            rejectedCount: 1,
            coverageStatus: 'complete',
          },
          {
            engineId: 'opportunityRadar',
            receivedCount: 1,
            relevantCount: 1,
            rejectedCount: 0,
            coverageStatus: 'complete',
          },
          {
            engineId: 'pythonScout',
            receivedCount: 0,
            relevantCount: 0,
            rejectedCount: 0,
            coverageStatus: 'skipped',
          },
          {
            engineId: 'channelAnalyzer',
            receivedCount: 0,
            relevantCount: 0,
            rejectedCount: 0,
            coverageStatus: 'skipped',
          },
        ],
        selectedRecords: [
          {
            engineId: 'opportunityRadar',
            recordId: makeVideo(2).id,
            runId: radarRunId,
            role: 'breakout',
            reason: 'Matched via explicit runId',
          },
        ],
        externalSources: [
          {
            title: 'NASA Astrobiology Overview',
            url: 'https://astrobiology.nasa.gov/example/',
            sourceType: 'institutional',
            epistemicStatus: 'measured',
          },
        ],
        factClaims: [
          {
            claim: 'Claim backed by un-imported phantom link.',
            epistemicStatus: 'measured',
            evidenceRefs: ['https://not-imported-anywhere.example.org/phantom'],
          },
        ],
      }),
      expectedRequestId: curPkg.metadata.requestId,
      expectedProjectFingerprint: curPkg.metadata.projectFingerprint,
      snapshot: snap,
    });

    assert.equal(importedCur.ok, true);
    assert.ok(importedCur.audit);
    assert.equal(importedCur.audit.acceptedVideos[0]?.tab, 'opportunityRadar');
    assert.equal(importedCur.audit.unresolvedClaimRefsCount, 1);
    assert.ok(importedCur.warnings.some((w) => w.includes('evidenceRef')));

    // Follow-up empty/no-op JSON payload must be rejected
    const fupSession: ExternalResearchSession = {
      topic: 'Deep Sea Extremophiles',
      workflowState: 'curation_response_validated',
      resolvedPillar: 'defies_expectations',
      resolvedNarrativeMode: 'investigation',
      selectedCosyCodes: [],
      roundsCompleted: 1,
      sufficiencyMet: false,
      sufficiencyStatus: 'partially_sufficient',
      sufficiencyReason: 'Need peer-reviewed source',
      projectFingerprint: curPkg.metadata.projectFingerprint,
      activeRequestId: curPkg.metadata.requestId,
      plan: {
        source: 'user_override',
        rationaleFa: '',
        youtubeSearch: {
          query: 'extremophiles',
          order: 'relevance',
          duration: 'any',
          days: 0,
          count: 30,
          language: 'en',
          region: '',
        },
        opportunityRadar: {
          query: 'extremophiles',
          order: 'viewCount',
          duration: 'any',
          days: 365,
          count: 30,
          language: 'en',
          region: '',
        },
        pythonScout: {
          enabled: false,
          topic: '',
          since: 'year',
          length: 'any',
          sort: 'breakout',
          maxResults: 30,
        },
        channelAnalyzerTargets: [],
      },
      audit: importedCur.audit,
      researchSnapshot: snap,
      externalSources: importedCur.externalSources,
      searchQueries: ['deep sea extremophiles'],
      counts: {
        youtubeRaw: 2,
        youtubeAccepted: 0,
        radarRaw: 1,
        radarAccepted: 1,
        pythonRaw: 0,
        pythonAccepted: 0,
        channelsRaw: 0,
        channelsAccepted: 0,
        webSources: 1,
        externalSourcesAccepted: 1,
        invalidRefsRejected: 0,
        localRuns: 2,
        cachedRuns: 0,
        failedRuns: 0,
      },
      completedAt: '2026-12-25T10:15:00Z',
    };
    const fupPkg = buildFollowupRequestPackage({
      projectId: 'p-auto',
      topic: 'Deep Sea Extremophiles',
      session: fupSession,
      gaps: [
        {
          gapId: 'gap_primary_web_sources',
          severity: 'warning',
          category: 'web',
          detail: 'Need peer-reviewed paper DOI',
          detailFa: 'نیاز به لینک مقاله داوری‌شده',
        },
      ],
    });
    const emptyFup = validateAndImportFollowupResponse({
      rawText: JSON.stringify({
        packageType: PACKAGE_TYPE_RESPONSE,
        schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
        requestId: fupPkg.metadata.requestId,
        projectFingerprint: fupPkg.metadata.projectFingerprint,
        stage: 'followup',
        roundIndex: 2,
      }),
      expectedRequestId: fupPkg.metadata.requestId,
      expectedProjectFingerprint: fupPkg.metadata.projectFingerprint,
    });
    assert.equal(emptyFup.ok, false);

    // Script Audit variant rules & safe fence when script contains triple backticks
    const scriptPkg = buildScriptAuditRequestPackage({
      projectId: 'p-auto',
      topic: 'Deep Sea Extremophiles',
      scriptText: 'Clean voice line ```nested fence``` still safe.',
      scriptVariant: 'clean_tts',
      referenceUrls: ['https://astrobiology.nasa.gov/example/'],
    });
    assert.ok(scriptPkg.content.includes('Submitted Script Variant**: `clean_tts`'));
    assert.ok(scriptPkg.content.includes('````text'));
    assert.ok(scriptPkg.content.includes('Channel Identity Reference (V2.1)'));
    assert.ok(scriptPkg.content.includes('CosyVoice 3'));
    assert.ok(scriptPkg.content.includes('Do NOT Treat as Independently Confirmed'));
  });

  // ---------------------------------------------------------------------------
  // 14. Text File IO >16KB Android SAF Guard & Studio SAF Integration Check
  // ---------------------------------------------------------------------------
  void test('14. Android file IO prevents >16KB Share truncation via SAF and Studio/ManualPipeline expose SAF pickers', () => {
    const ioSrc = fs.readFileSync(path.join(process.cwd(), 'lib/scout/text-file-io.ts'), 'utf8');
    const studioSrc = fs.readFileSync(
      path.join(process.cwd(), 'components/scout/ProjectPromptStudio.tsx'),
      'utf8',
    );

    assert.ok(ioSrc.includes('ANDROID_SHARE_TEXT_LIMIT = 16_000'));
    assert.ok(ioSrc.includes('StorageAccessFramework'));
    assert.ok(ioSrc.includes('Share.dismissedAction'));
    assert.ok(ioSrc.includes("method: 'android-saf'"));
    assert.ok(studioSrc.includes('exportUtf8TextFile(filename, content'));
    assert.ok(studioSrc.includes('readAndroidSafTextFile'));
    assert.ok(studioSrc.includes('pickUtf8TextFile()'));
  });

  void test('15. English-only packages & final prompt, exact scout.py catalog, zero follow-up truncation, full masters, and 2-retry/5-channel coordinator', async () => {
    const FA_RE = /[\u0600-\u06FF]/;
    const topic = 'Why Magnetars Tear Atoms Apart';
    const idMaster = buildOptimizedChannelIdentityMasterText({
      pillar: 'defies_expectations',
      narrativeMode: 'mechanism_scale',
      productionLevel: 'standard',
    });
    const idCompact = buildCompactChannelIdentityMasterText({
      pillar: 'defies_expectations',
      narrativeMode: 'mechanism_scale',
      productionLevel: 'standard',
    });

    // Exact scout.py columns + viral strategy framing in catalog
    const catalog = formatEngineCatalogForPackage();
    assert.ok(!FA_RE.test(catalog));
    for (const col of [
      'Duration s',
      'Top Comment',
      'Peer Baseline',
      'Views/Peer',
      'AI Disclosure',
      'Hook',
      'Replay Hotspots',
      'Videos, Channels, Comments, Transcripts',
    ]) {
      assert.ok(catalog.includes(col), `Expected scout.py column/sheet "${col}" in catalog`);
    }

    // Stage A Discovery: pure English, full Identity V2.1, viral-first + single-chat context
    const disc = buildDiscoveryRequestPackage({
      projectId: 'p15',
      topic,
      brief: 'Focus on extreme magnetic field physics and QED vacuum effects.',
      prefs: {
        workflow: 'single',
        mode: 'long',
        longLength: '12-15m',
        tone: 'scientific',
        audienceDepth: 'broad',
        pillar: 'defies_expectations',
        narrativeMode: 'mechanism_scale',
        productionLevel: 'standard',
        settingsConfirmedAt: 1,
        updatedAt: 1,
      },
      isAndroid: true,
      hasYouTubeApiKey: true,
    });
    assert.ok(!FA_RE.test(disc.content), 'Stage A package must contain zero Persian characters');
    assert.ok(disc.content.includes(idMaster), 'Stage A must include full Channel Identity V2.1');
    assert.ok(/ONE continuous chat thread/i.test(disc.content));
    assert.ok(/Viral Views, CTR & Retention/i.test(disc.content));

    // Snapshot with legacy Persian skippedReason + unavailable-caption video intel
    const snap = buildFourEngineSnapshot({
      youtubeQuery: 'magnetar atoms physics',
      youtubeVideos: [],
      radarQuery: 'magnetar quantum',
      radarAnalysis: null,
      pythonTopic: 'magnetar',
      pythonResponse: null,
      pythonSkippedReason: 'Python Scout فقط روی نسخه اندروید فعال است.',
      channelTargets: [],
      channelAnalyses: [],
      channelErrors: [],
      videoIntelligence: [
        {
          videoId: 'vidNoCap123',
          title: 'Magnetar Explained',
          url: 'https://www.youtube.com/watch?v=vidNoCap123',
          channel: 'Space Lab',
          description: 'Fallback description snippet for magnetar physics.',
          transcriptSource: 'unavailable',
          openingHook: null,
          transcriptExcerpt: null,
          wordCount: 0,
          chapters: [],
          topComments: [],
          retrievedAt: new Date().toISOString(),
          fromCache: false,
        },
      ],
    });

    // Unavailable captions should still render description fallback in prompt formatter
    const snapPromptText = formatFourEngineSnapshotForPrompt(snap).join('\n');
    assert.ok(
      !FA_RE.test(snapPromptText),
      'Formatted snapshot must contain zero Persian characters',
    );
    assert.ok(snapPromptText.includes('Fallback description snippet for magnetar physics.'));

    // Stage B Curation: pure English even when legacy plan.rationaleFa is Persian
    const cur = buildCurationRequestPackage({
      projectId: 'p15',
      topic,
      brief: 'Focus on QED effects.',
      plan: {
        source: 'external_ai_validated',
        rationaleFa: 'توضیح فارسی قدیمی که نباید وارد بسته انگلیسی شود',
        youtubeSearch: {
          query: 'magnetar physics',
          order: 'relevance',
          duration: 'medium',
          days: 0,
          count: 30,
          language: 'en',
          region: '',
        },
        opportunityRadar: {
          query: 'magnetar breakout',
          order: 'viewCount',
          duration: 'any',
          days: 365,
          count: 30,
          language: 'en',
        },
        pythonScout: {
          enabled: true,
          topic: 'magnetar',
          since: 'year',
          length: 'any',
          sort: 'breakout',
          maxResults: 30,
        },
        channelAnalyzerTargets: [],
      },
      snapshot: snap,
      prefs: {
        workflow: 'single',
        mode: 'long',
        longLength: '12-15m',
        tone: 'scientific',
        audienceDepth: 'broad',
        pillar: 'defies_expectations',
        narrativeMode: 'mechanism_scale',
        productionLevel: 'standard',
        settingsConfirmedAt: 1,
        updatedAt: 1,
      },
    });
    assert.ok(!FA_RE.test(cur.content), 'Stage B package must contain zero Persian characters');
    assert.ok(cur.content.includes(idCompact), 'Stage B must include focused V2.1 anchor');
    assert.equal(cur.content.includes('MASTER REFERENCE 2 — COSYVOICE 3'), false);

    // Stage C Follow-up: pure English even with Persian detailFa + zero truncation (>12 items preserved)
    const manyVideos = Array.from({ length: 16 }, (_, i) => ({
      videoId: `vid_${i + 1}`,
      title: `Magnetar Benchmark Video ${i + 1}`,
      channel: 'Astro',
      tab: 'youtubeSearch' as const,
      reason: 'Strong benchmark',
      url: `https://www.youtube.com/watch?v=vid_${i + 1}`,
    }));
    const manyRejected = Array.from({ length: 15 }, (_, i) => ({
      tab: 'youtubeSearch' as const,
      label: `Noise ${i + 1}`,
      idOrHandle: `noise_${i + 1}`,
      reason: 'Unrelated gaming clip',
    }));
    const fupSession: ExternalResearchSession = {
      topic,
      workflowState: 'curation_response_validated',
      resolvedPillar: 'defies_expectations',
      resolvedNarrativeMode: 'mechanism_scale',
      selectedCosyCodes: ['A', 'B'],
      roundsCompleted: 1,
      sufficiencyMet: false,
      sufficiencyStatus: 'incomplete',
      sufficiencyReason: 'ناقص',
      projectFingerprint: 'fp_test',
      plan: {
        source: 'external_ai_validated',
        rationaleFa: 'توضیح فارسی قدیمی',
        youtubeSearch: {
          query: 'magnetar physics',
          order: 'relevance',
          duration: 'medium',
          days: 0,
          count: 30,
          language: 'en',
          region: '',
        },
        opportunityRadar: {
          query: 'magnetar breakout',
          order: 'viewCount',
          duration: 'any',
          days: 365,
          count: 30,
          language: 'en',
        },
        pythonScout: {
          enabled: true,
          topic: 'magnetar',
          since: 'year',
          length: 'any',
          sort: 'breakout',
          maxResults: 30,
        },
        channelAnalyzerTargets: [],
      },
      audit: {
        acceptedVideos: manyVideos,
        acceptedChannels: [],
        rejectedItems: manyRejected,
        webFindings: [],
        qualityPassed: false,
        refinementNeeded: true,
        completenessNoteFa: 'نیاز به داده بیشتر',
      },
      researchSnapshot: snap,
      externalSources: [],
      searchQueries: Array.from({ length: 20 }, (_, i) => `query_${i + 1}`),
      channelExtractionNote: '۳ کانال مرجع به‌صورت خودکار انتخاب شد.',
      counts: {
        youtubeRaw: 16,
        youtubeAccepted: 16,
        radarRaw: 0,
        radarAccepted: 0,
        pythonRaw: 0,
        pythonAccepted: 0,
        channelsRaw: 0,
        channelsAccepted: 0,
        webSources: 0,
        externalSourcesAccepted: 0,
        invalidRefsRejected: 0,
        localRuns: 1,
        cachedRuns: 0,
        failedRuns: 0,
      },
      completedAt: new Date().toISOString(),
    };

    const fup = buildFollowupRequestPackage({
      projectId: 'p15',
      topic,
      session: fupSession,
      gaps: [
        {
          gapId: 'gap_yt',
          severity: 'blocker',
          category: 'engine',
          targetEngine: 'youtubeSearch',
          detail: 'Need more YouTube benchmarks.',
          detailFa: 'توضیح فارسی شکاف',
        },
      ],
    });
    assert.ok(!FA_RE.test(fup.content), 'Stage C follow-up must contain zero Persian characters');
    assert.ok(fup.content.includes(idCompact), 'Stage C must include focused V2.1 anchor');
    assert.equal(fup.content.includes('MASTER REFERENCE 2 — COSYVOICE 3'), false);
    assert.ok(fup.content.includes('vid_16'), 'Stage C must not truncate accepted videos at 12');
    assert.ok(fup.content.includes('noise_15'), 'Stage C must not truncate rejected items at 12');
    assert.ok(fup.content.includes('query_1'), 'Stage C must not truncate prior search queries');

    // Script Audit package: pure English + full masters
    const aud = buildScriptAuditRequestPackage({
      projectId: 'p15',
      topic,
      scriptText: 'A magnetar field can stretch an atom into a needle.',
      prefs: {
        workflow: 'single',
        mode: 'long',
        longLength: '12-15m',
        tone: 'scientific',
        audienceDepth: 'broad',
        pillar: 'defies_expectations',
        narrativeMode: 'mechanism_scale',
        productionLevel: 'standard',
        settingsConfirmedAt: 1,
        updatedAt: 1,
      },
    });
    assert.ok(
      !FA_RE.test(aud.content),
      'Script Audit package must contain zero Persian characters',
    );
    assert.ok(
      aud.content.includes(
        buildOptimizedChannelIdentityMasterText({
          pillar: 'defies_expectations',
          narrativeMode: 'mechanism_scale',
          productionLevel: 'standard',
          includeTopicGate: false,
        }),
      ),
    );
    assert.ok(
      aud.content.includes(buildOptimizedCosyVoiceMasterText(undefined, { includeFixes: false })),
    );

    // Final English prompt: pure English even with legacy Persian session fields; Persian audit stays Persian
    const compiled = buildProjectPrompt({
      project: {
        id: 'p15',
        name: topic,
        description: 'Magnetar field physics documentary',
        createdAt: 0,
        updatedAt: 0,
        storyIds: [],
        videoIds: [],
      },
      stories: [],
      videos: [],
      annotations: {},
      timestampNotes: {},
      cachedArticles: {},
      videoTranscripts: {},
      glossary: [],
      researchSession: fupSession,
      workflow: 'single',
      mode: 'long',
      tone: 'scientific',
      targetLength: '12-15m',
      audienceDepth: 'broad',
      pillar: 'defies_expectations',
      narrativeMode: 'mechanism_scale',
      productionLevel: 'standard',
    });
    assert.ok(
      !FA_RE.test(compiled.prompt),
      'Final English prompt must contain zero Persian characters',
    );
    const idMasterNoTopicGate = buildOptimizedChannelIdentityMasterText({
      pillar: 'defies_expectations',
      narrativeMode: 'mechanism_scale',
      productionLevel: 'standard',
      includeTopicGate: false,
    });
    assert.ok(
      compiled.prompt.includes(idMasterNoTopicGate),
      'Final prompt must include full Channel Identity V2.1 (without pre-selection Topic Gate)',
    );
    assert.equal(
      compiled.prompt.includes('100-Point Topic Selection Gate'),
      false,
      'Final single/long production prompt should omit redundant Topic Selection Gate',
    );
    assert.ok(
      compiled.prompt.includes(
        buildOptimizedCosyVoiceMasterText(compiled.embeddedCosyVoiceCodes, {
          includeFixes: false,
        }),
      ),
      'Final prompt must include active-verbatim CosyVoice 3 A–Q master (without audio troubleshooting fixes)',
    );
    assert.ok(
      FA_RE.test(compiled.persianAuditPrompt),
      'Persian audit prompt must remain in Persian',
    );

    // Coordinator default maxTransientRetries=2 + honors 5 explicit channel targets
    let ytAttempts = 0;
    const auditedChannels: string[] = [];
    const fiveTargets = [
      'UC1111111111111111111111',
      'UC2222222222222222222222',
      'UC3333333333333333333333',
      'UC4444444444444444444444',
      'UC5555555555555555555555',
    ];
    const coordRes = await runFourLocalEnginesFromPlan({
      topic,
      plan: {
        ...fupSession.plan,
        channelAnalyzerTargets: fiveTargets,
      },
      youtubeApiKey: 'test-key',
      isAndroid: false,
      retryDelayMs: 0,
      deps: {
        runYouTubeSearch: async () => {
          ytAttempts += 1;
          if (ytAttempts <= 2) throw new Error('Network timeout');
          return [
            {
              id: 'yt_ok_1',
              title: 'Magnetar Science',
              channel: 'Space Lab',
              channelId: fiveTargets[0],
              date: '2026-01-01',
              stats: [{ label: 'Views', count: '10000' }],
              duration: '12:00',
              url: 'https://www.youtube.com/watch?v=yt_ok_1',
              thumbnail: '',
              description: '',
            },
          ];
        },
        runRadarSearch: async () => analyzeOpportunityVideos([], Date.now()),
        runChannelAudit: async (target) => {
          auditedChannels.push(target);
          return buildChannelAnalysis(
            {
              channel: {
                id: target,
                title: `Ch ${target.slice(-4)}`,
                description: '',
                publishedAt: '2022-01-01T00:00:00Z',
                subscriberCount: 50000,
                totalViewCount: 500000,
                subscriberCountAvailable: true,
                videoCount: 40,
                uploadsPlaylistId: `UU${target.slice(2)}`,
                thumbnail: '',
              },
              summary: {
                videoCount: 0,
                medianViews: 0,
                meanViews: 0,
                totalViews: 0,
                avgUploadGapDays: null,
                bestDayOfWeek: null,
                bestHourUTC: null,
                topPerformers: [],
                bottomPerformers: [],
              },
              videos: [],
              generatedAt: new Date().toISOString(),
            },
            target,
          );
        },
      },
    });
    assert.equal(ytAttempts, 3, 'Coordinator must retry transient failure twice by default');
    assert.equal(coordRes.statuses.youtubeSearch, 'complete');
    assert.equal(
      auditedChannels.length,
      5,
      'Coordinator must honor up to 5 explicit channel targets',
    );
  });

  // ---------------------------------------------------------------------------
  // 16. P0 Stage-2 Authorization Guards, Fingerprint v2, Neutral Templates & Legacy Safety
  // ---------------------------------------------------------------------------
  void test('16. P0 pipeline-guard blocks bypasses, fingerprint v2 tracks research-critical fields, templates stay neutral, and legacy migration never fakes auth', () => {
    const basePrefs = {
      mode: 'long' as const,
      workflow: 'single' as const,
      tone: 'scientific' as const,
      audienceDepth: 'broad' as const,
      longLength: '12-15m' as const,
      shortLength: '45-60s' as const,
      pillar: 'defies_expectations' as const,
      narrativeMode: 'investigation' as const,
      productionLevel: 'standard' as const,
      customFocus: 'Focus on lensing mass maps',
      selectedAngle: '',
      persianStyle: 'natural' as const,
      updatedAt: 1,
    };
    const fpBase = computeProjectFingerprintFromPrefs({
      projectId: 'p16',
      topic: 'Dark Matter Filaments',
      brief: 'Investigate weak lensing',
      prefs: basePrefs,
    });
    assert.ok(fpBase.startsWith('fp_v2_'), 'Fingerprint must carry canonical v2 prefix');
    assert.equal(
      fpBase,
      computeProjectFingerprintFromPrefs({
        projectId: 'p16',
        topic: 'Dark Matter Filaments',
        brief: 'Investigate weak lensing',
        prefs: { ...basePrefs, persianStyle: 'faithful' },
      }),
      'UI-only preferences must not invalidate research fingerprint',
    );
    assert.notEqual(
      fpBase,
      computeProjectFingerprintFromPrefs({
        projectId: 'p16',
        topic: 'Dark Matter Filaments',
        brief: 'Investigate weak lensing',
        prefs: { ...basePrefs, audienceDepth: 'deep' },
      }),
      'Research-critical setting changes must produce a new fingerprint',
    );
    assert.notEqual(
      fpBase,
      computeProjectFingerprintFromPrefs({
        projectId: 'p16',
        topic: 'Dark Matter Filaments',
        brief: 'Investigate weak lensing',
        prefs: { ...basePrefs, customFocus: 'Focus on X-ray gas shockwaves' },
      }),
    );

    // Neutral templates check (no fabricated IDs, URLs, or dates; false-by-default flags)
    const discPkg = buildDiscoveryRequestPackage({
      projectId: 'p16',
      topic: 'Dark Matter Filaments',
      brief: 'Investigate weak lensing',
      prefs: basePrefs,
      roundIndex: 1,
      isAndroid: true,
      hasYouTubeApiKey: true,
    });
    assert.ok(discPkg.content.includes('"liveYouTubeSearchAvailable": false'));
    assert.ok(discPkg.content.includes('"liveWebSearchAvailable": false'));
    assert.ok(!discPkg.content.includes('https://www.youtube.com/watch?v='));

    // Missing session / exported-only / wrong requestId / stale fingerprint all fail closed
    assert.equal(
      verifyStage1Authorization({ session: null, currentFingerprint: fpBase }).authorized,
      false,
    );
    const exportedOnly: ExternalResearchSession = {
      topic: 'Dark Matter Filaments',
      workflowState: 'discovery_package_ready',
      resolvedPillar: 'cosmic_mysteries',
      resolvedNarrativeMode: 'investigation',
      selectedCosyCodes: [],
      roundsCompleted: 0,
      sufficiencyMet: false,
      sufficiencyStatus: 'incomplete',
      sufficiencyReason: 'pending',
      projectFingerprint: fpBase,
      packages: [discPkg.metadata],
      imports: [],
      plan: {
        source: 'local_default',
        executionSource: 'local_default',
        rationaleFa: 'preview',
        youtubeSearch: {
          query: 'dark matter',
          order: 'relevance',
          duration: 'long',
          days: 0,
          count: 20,
          language: 'en',
          region: '',
        },
        opportunityRadar: {
          query: 'dark matter',
          order: 'viewCount',
          duration: 'long',
          days: 365,
          count: 20,
          language: 'en',
          region: '',
        },
        pythonScout: {
          enabled: true,
          topic: 'dark matter',
          since: 'year',
          length: 'long',
          sort: 'breakout',
          maxResults: 30,
        },
        channelAnalyzerTargets: [],
      },
      audit: {
        acceptedVideos: [],
        acceptedChannels: [],
        rejectedItems: [],
        webFindings: [],
        qualityPassed: false,
        refinementNeeded: false,
        completenessNoteFa: '',
      },
      externalSources: [],
      searchQueries: [],
      counts: {
        youtubeRaw: 0,
        youtubeAccepted: 0,
        radarRaw: 0,
        radarAccepted: 0,
        pythonRaw: 0,
        pythonAccepted: 0,
        channelsRaw: 0,
        channelsAccepted: 0,
        webSources: 0,
        externalSourcesAccepted: 0,
        invalidRefsRejected: 0,
        localRuns: 0,
        cachedRuns: 0,
        failedRuns: 0,
      },
      completedAt: '2026-12-25T10:00:00Z',
    };
    assert.equal(
      verifyStage1Authorization({ session: exportedOnly, currentFingerprint: fpBase }).authorized,
      false,
    );

    const authorizedSession: ExternalResearchSession = {
      ...exportedOnly,
      workflowState: 'discovery_response_validated',
      plan: {
        ...exportedOnly.plan,
        source: 'external_ai_validated',
        executionSource: 'external_ai_validated',
        approvedRequestId: discPkg.metadata.requestId,
        approvedRoundIndex: 1,
        approvedFingerprint: fpBase,
      },
      imports: [
        {
          id: `disc_${discPkg.metadata.requestId}`,
          requestId: discPkg.metadata.requestId,
          stage: 'discovery',
          roundIndex: 1,
          projectFingerprint: fpBase,
          importedAt: '2026-12-25T10:01:00Z',
          valid: true,
          errors: [],
          warnings: [],
        },
      ],
    };
    assert.equal(
      verifyStage1Authorization({ session: authorizedSession, currentFingerprint: fpBase })
        .authorized,
      true,
    );
    const changedFp = computeProjectFingerprintFromPrefs({
      projectId: 'p16',
      topic: 'Dark Matter Filaments',
      brief: 'Changed brief',
      prefs: basePrefs,
    });
    const staleAuth = verifyStage1Authorization({
      session: authorizedSession,
      currentFingerprint: changedFp,
    });
    assert.equal(staleAuth.authorized, false);
    assert.equal(staleAuth.stale, true);

    // Follow-up web-only MUST NOT authorize rerunning local engines; Radar-only authorizes only Radar
    const webOnlyFollowup = {
      ...authorizedSession,
      imports: [
        ...(authorizedSession.imports ?? []),
        {
          id: 'fup_web_1',
          requestId: 'fup_r2_web_1',
          stage: 'followup' as const,
          roundIndex: 2,
          projectFingerprint: fpBase,
          importedAt: '2026-12-25T10:05:00Z',
          valid: true,
          errors: [],
          warnings: [],
        },
      ],
    };
    assert.equal(
      verifyFollowupRerunAuthorization({ session: webOnlyFollowup, currentFingerprint: fpBase })
        .authorized,
      false,
    );
    const radarFollowup = {
      ...webOnlyFollowup,
      plan: { ...webOnlyFollowup.plan, followupUpdatedEngines: ['opportunityRadar' as const] },
    };
    const radarAuth = verifyFollowupRerunAuthorization({
      session: radarFollowup,
      currentFingerprint: fpBase,
    });
    assert.equal(radarAuth.authorized, true);
    assert.deepEqual(radarAuth.updatedEngines, ['opportunityRadar']);

    // Stepper strictly derived from provenance, never workflowState label alone
    const fakeReadyLabel = {
      ...exportedOnly,
      workflowState: 'ready_for_prompt' as const,
      sufficiencyMet: true,
    };
    const derivedFake = derivePipelineStepperState({
      session: fakeReadyLabel,
      currentFingerprint: fpBase,
      gateSufficiencyMet: true,
    });
    assert.equal(derivedFake.hasStep1Done, false);
    assert.equal(derivedFake.hasStep2Done, false);
    assert.equal(derivedFake.hasStep3Done, false);
    assert.equal(derivedFake.hasStep4Done, false);

    // An unlinked session with no package/import proof MUST fail snapshot linkage
    const unlinkedSession: ExternalResearchSession = {
      ...fakeReadyLabel,
      sufficiencyMet: false,
      sufficiencyStatus: 'incomplete',
      plan: {
        ...fakeReadyLabel.plan,
        source: 'local_default',
        executionSource: 'local_default',
      },
      packages: [],
      imports: [],
      externalSources: [],
    };
    assert.equal(
      verifySnapshotLinkage({
        session: unlinkedSession,
        snapshot: undefined,
        currentFingerprint: fpBase,
      }).linked,
      false,
    );
  });

  // ---------------------------------------------------------------------------
  // 17. P0/P1 Strict Import Validation Negative Matrix
  // ---------------------------------------------------------------------------
  void test('17. Strict import rejects missing roundIndex, unsupported live-search claims, duplicate/partial coverage, ID conflicts, and credentialed URLs', () => {
    const discPkg = buildDiscoveryRequestPackage({
      projectId: 'p17',
      topic: 'Europa Plumes',
      roundIndex: 1,
      isAndroid: true,
      hasYouTubeApiKey: true,
    });
    // Missing roundIndex must be rejected
    const noRound = validateAndImportDiscoveryResponse({
      rawText: JSON.stringify({
        packageType: PACKAGE_TYPE_RESPONSE,
        schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
        requestId: discPkg.metadata.requestId,
        projectFingerprint: discPkg.metadata.projectFingerprint,
        stage: 'discovery',
        liveYouTubeSearchAvailable: false,
        liveWebSearchAvailable: false,
        youtubeSearch: {
          query: 'Europa plumes',
          order: 'relevance',
          duration: 'long',
          days: 0,
          count: 20,
          language: 'en',
        },
        opportunityRadar: {
          query: 'Europa plumes explained',
          order: 'viewCount',
          duration: 'long',
          days: 365,
          count: 20,
          language: 'en',
        },
        pythonScout: {
          enabled: true,
          topic: 'Europa plumes',
          since: 'year',
          length: 'long',
          sort: 'breakout',
          maxResults: 30,
        },
      }),
      topic: 'Europa Plumes',
      expectedRequestId: discPkg.metadata.requestId,
      expectedProjectFingerprint: discPkg.metadata.projectFingerprint,
      expectedRoundIndex: 1,
    });
    assert.equal(noRound.ok, false);

    // Claiming liveYouTubeSearchAvailable: true with zero evidence must be rejected
    const lyingLiveSearch = validateAndImportDiscoveryResponse({
      rawText: JSON.stringify({
        packageType: PACKAGE_TYPE_RESPONSE,
        schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
        requestId: discPkg.metadata.requestId,
        projectFingerprint: discPkg.metadata.projectFingerprint,
        stage: 'discovery',
        roundIndex: 1,
        liveYouTubeSearchAvailable: true,
        liveWebSearchAvailable: false,
        youtubeDiscoveryEvidence: [],
        youtubeSearch: {
          query: 'Europa plumes',
          order: 'relevance',
          duration: 'long',
          days: 0,
          count: 20,
          language: 'en',
        },
        opportunityRadar: {
          query: 'Europa plumes explained',
          order: 'viewCount',
          duration: 'long',
          days: 365,
          count: 20,
          language: 'en',
        },
        pythonScout: {
          enabled: true,
          topic: 'Europa plumes',
          since: 'year',
          length: 'long',
          sort: 'breakout',
          maxResults: 30,
        },
      }),
      topic: 'Europa Plumes',
      expectedRequestId: discPkg.metadata.requestId,
      expectedProjectFingerprint: discPkg.metadata.projectFingerprint,
      expectedRoundIndex: 1,
    });
    assert.equal(lyingLiveSearch.ok, false);

    // Stage B negative tests: duplicate engineCoverage, unclassified records with qualityPassed=true, selected+rejected conflict, credentialed URL
    const snap = buildFourEngineSnapshot({
      collectedAt: '2026-12-25T10:00:00Z',
      youtubeQuery: 'Europa plumes',
      youtubeVideos: [makeVideo(1), makeVideo(2)],
      radarQuery: 'Europa',
      radarAnalysis: analyzeOpportunityVideos([makeVideo(1)], Date.parse('2026-12-25T10:00:00Z')),
      pythonTopic: 'Europa',
      pythonResponse: null,
      channelTargets: [],
      channelAnalyses: [],
      channelErrors: [],
    });
    const curPkg = buildCurationRequestPackage({
      projectId: 'p17',
      topic: 'Europa Plumes',
      snapshot: snap,
      roundIndex: 1,
    });
    assert.ok(curPkg.content.includes('"qualityPassed": false'));
    assert.ok(curPkg.content.includes('"refinementNeeded": true'));

    const conflictAndCreds = validateAndImportCurationResponse({
      rawText: JSON.stringify({
        packageType: PACKAGE_TYPE_RESPONSE,
        schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
        requestId: curPkg.metadata.requestId,
        projectFingerprint: curPkg.metadata.projectFingerprint,
        stage: 'curation',
        roundIndex: 1,
        engineCoverage: [
          {
            engineId: 'youtubeSearch',
            receivedCount: 2,
            relevantCount: 1,
            rejectedCount: 0,
            note: 'unclassified!',
          },
          {
            engineId: 'youtubeSearch',
            receivedCount: 2,
            relevantCount: 1,
            rejectedCount: 1,
            note: 'dup!',
          },
          {
            engineId: 'opportunityRadar',
            receivedCount: 1,
            relevantCount: 0,
            rejectedCount: 1,
            note: 'ok',
          },
          {
            engineId: 'pythonScout',
            receivedCount: 0,
            relevantCount: 0,
            rejectedCount: 0,
            note: 'ok',
          },
        ],
        selectedRecords: [
          { engineId: 'youtubeSearch', recordId: 'rq_00000001', role: 'benchmark', reason: 'good' },
        ],
        rejectedRecords: [
          { engineId: 'youtubeSearch', recordId: 'rq_00000001', reason: 'conflict!' },
        ],
        externalSources: [
          {
            title: 'Credentialed URL',
            url: 'https://user:pass@science.nasa.gov/europa',
            publisher: 'NASA',
            snippet: 'Must be rejected.',
          },
        ],
        qualityPassed: true,
        refinementNeeded: false,
      }),
      expectedRequestId: curPkg.metadata.requestId,
      expectedProjectFingerprint: curPkg.metadata.projectFingerprint,
      expectedRoundIndex: 1,
      snapshot: snap,
    });
    assert.equal(conflictAndCreds.ok, false);
    assert.equal(conflictAndCreds.externalSources.length, 0);
  });

  // ---------------------------------------------------------------------------
  // 18. Golden E2E Three-Mode Test (Single, Phase 1, Phase 2) + Data Manifest + Live Gate Banner
  // ---------------------------------------------------------------------------
  void test('18. Golden E2E pipeline preserves Stage-A/B signals, Data Manifest, Voice Card, full masters, and all three prompt modes', () => {
    const prefs = {
      mode: 'long' as const,
      workflow: 'single' as const,
      tone: 'scientific' as const,
      audienceDepth: 'broad' as const,
      longLength: '12-15m' as const,
      shortLength: '45-60s' as const,
      pillar: 'worlds_beyond_earth' as const,
      narrativeMode: 'investigation' as const,
      productionLevel: 'standard' as const,
      customFocus: 'Separate confirmed detections from models',
      selectedAngle: 'How Europa Plumes Actually Work',
      persianStyle: 'natural' as const,
      updatedAt: 1,
    };
    const discPkg = buildDiscoveryRequestPackage({
      projectId: 'p18',
      topic: 'Europa Plume Detection',
      brief: 'Analyze Hubble and JWST plume constraints.',
      prefs,
      roundIndex: 1,
      isAndroid: true,
      hasYouTubeApiKey: true,
    });
    const discImp = validateAndImportDiscoveryResponse({
      rawText: JSON.stringify({
        packageType: PACKAGE_TYPE_RESPONSE,
        schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
        requestId: discPkg.metadata.requestId,
        projectFingerprint: discPkg.metadata.projectFingerprint,
        stage: 'discovery',
        roundIndex: 1,
        liveYouTubeSearchAvailable: false,
        liveWebSearchAvailable: true,
        trendSignals: ['Europa Clipper flyby anticipation rising'],
        channelCandidates: [
          {
            target: '@astrumspace',
            title: 'Astrum',
            rationale: 'Deep ocean moons specialist',
            confidence: 'high',
          },
        ],
        webDiscoverySignals: [
          {
            title: 'NASA Europa Clipper Science Overview',
            url: 'https://science.nasa.gov/mission/europa-clipper/',
            publisher: 'NASA',
            publishedAt: '2026-08-15',
            summary: 'Mission targets ice shell thickness and plume chemistry.',
          },
        ],
        youtubeSearch: {
          query: 'Europa plume JWST Hubble',
          order: 'relevance',
          duration: 'long',
          days: 0,
          count: 20,
          language: 'en',
        },
        opportunityRadar: {
          query: 'Europa ocean explained',
          order: 'viewCount',
          duration: 'long',
          days: 365,
          count: 20,
          language: 'en',
        },
        pythonScout: {
          enabled: true,
          topic: 'Europa plumes',
          since: 'year',
          length: 'long',
          sort: 'breakout',
          maxResults: 30,
        },
        channelAnalyzerTargets: ['UC1234567890123456789012'],
      }),
      topic: 'Europa Plume Detection',
      expectedRequestId: discPkg.metadata.requestId,
      expectedProjectFingerprint: discPkg.metadata.projectFingerprint,
      expectedRoundIndex: 1,
    });
    assert.equal(discImp.ok, true);
    assert.ok(discImp.plan);

    const ytVids = Array.from({ length: 6 }, (_, i) => makeVideo(i + 1));
    const snap = buildFourEngineSnapshot({
      collectedAt: '2026-12-25T10:10:00Z',
      youtubeQuery: 'Europa plume JWST Hubble',
      youtubeVideos: ytVids,
      radarQuery: 'Europa ocean explained',
      radarAnalysis: analyzeOpportunityVideos(
        ytVids.slice(0, 4),
        Date.parse('2026-12-25T10:10:00Z'),
      ),
      pythonTopic: 'Europa plumes',
      pythonResponse: {
        ok: true,
        topic: 'Europa plumes',
        rows: [
          {
            Title: 'Europa Plume Breakout',
            Creator: 'IceMoon Lab',
            'Video Link': 'https://www.youtube.com/watch?v=pyeur000001',
            'Video ID': 'pyeur000001',
            Views: 240_000,
            Subscribers: 15_000,
            'Views/Sub': 16,
            Posted: '2026-09-12',
          },
        ],
        workbookFileName: 'europa.xlsx',
        quota: { searchCalls: 1, generalUnits: 100 },
        warnings: [],
        error: null,
      },
      channelTargets: ['UC1234567890123456789012'],
      channelAnalyses: [makeSampleChannel()],
      channelErrors: [],
      videoIntelligence: [
        {
          videoId: 'rq_00000001',
          title: 'Europa Video 1',
          url: 'https://www.youtube.com/watch?v=rq_00000001',
          channel: 'Space Lab',
          description: 'Europa plume evidence breakdown',
          transcriptSource: 'captions',
          openingHook: 'What if Europa is venting its ocean right now?',
          transcriptExcerpt: 'Hubble ultraviolet observations hinted at transient water vapor.',
          wordCount: 1800,
          chapters: [{ timestamp: '0:00', title: 'Hook' }],
          topComments: ['Great explanation of tidal heating!'],
          retrievedAt: '2026-12-25T10:10:00Z',
          fromCache: false,
        },
      ],
    });

    const curPkg = buildCurationRequestPackage({
      projectId: 'p18',
      topic: 'Europa Plume Detection',
      snapshot: snap,
      plan: discImp.plan,
      parentRequestId: discPkg.metadata.requestId,
      roundIndex: 1,
    });
    const curImp = validateAndImportCurationResponse({
      rawText: JSON.stringify({
        packageType: PACKAGE_TYPE_RESPONSE,
        schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
        requestId: curPkg.metadata.requestId,
        projectFingerprint: curPkg.metadata.projectFingerprint,
        stage: 'curation',
        roundIndex: 1,
        engineCoverage: [
          {
            engineId: 'youtubeSearch',
            receivedCount: 6,
            relevantCount: 1,
            rejectedCount: 5,
            note: 'ok',
          },
          {
            engineId: 'opportunityRadar',
            receivedCount: 4,
            relevantCount: 0,
            rejectedCount: 4,
            note: 'ok',
          },
          {
            engineId: 'pythonScout',
            receivedCount: 1,
            relevantCount: 1,
            rejectedCount: 0,
            note: 'ok',
          },
          {
            engineId: 'channelAnalyzer',
            receivedCount: 1,
            relevantCount: 1,
            rejectedCount: 0,
            note: 'ok',
          },
        ],
        selectedRecords: [
          {
            engineId: 'youtubeSearch',
            recordId: 'rq_00000001',
            role: 'benchmark',
            reason: 'Strong opening hook',
          },
          {
            engineId: 'pythonScout',
            recordId: 'pyeur000001',
            role: 'breakout',
            reason: '16x Views/Sub',
          },
          {
            engineId: 'channelAnalyzer',
            recordId: 'UC1234567890123456789012',
            role: 'channel_reference',
            reason: 'DNA baseline',
          },
        ],
        rejectedRecords: [
          ...ytVids.slice(1).map((v) => ({
            engineId: 'youtubeSearch',
            recordId: v.id,
            reason: 'Lower relevance than primary benchmark',
          })),
          ...ytVids.slice(0, 4).map((v) => ({
            engineId: 'opportunityRadar',
            recordId: v.id,
            reason: 'Covered by YouTube Search or secondary priority',
          })),
        ],
        externalSources: [
          {
            title: 'NASA Europa Mission Facts',
            url: 'https://science.nasa.gov/europa-facts',
            publisher: 'NASA',
            sourceType: 'institutional',
            epistemicStatus: 'measured',
            supportsClaim: 'Europa subsurface ocean is strongly supported by magnetic induction.',
          },
          {
            title: 'Nature Astronomy Plume Paper',
            url: 'https://www.nature.com/articles/s41550-026-00002-x',
            publisher: 'Nature Astronomy',
            sourceType: 'peer_reviewed',
            peerReviewed: true,
            epistemicStatus: 'hypothesis',
            supportsClaim: 'Plumes may be intermittent rather than continuous.',
          },
        ],
        factClaims: [
          {
            claim: 'Europa plume activity appears intermittent across observing epochs.',
            epistemicStatus: 'interpretation',
            evidenceRefs: ['https://www.nature.com/articles/s41550-026-00002-x'],
            caveats: 'Direct in-situ sampling awaits Clipper flybys.',
          },
        ],
        channelInsights: [
          'High-performing ocean-world titles lead with concrete evidence tension.',
        ],
        missingRequirements: ['Confirm exact Clipper flyby altitude table before recording.'],
        qualityPassed: true,
        refinementNeeded: false,
        completenessNoteFa: 'داده کافی است.',
      }),
      expectedRequestId: curPkg.metadata.requestId,
      expectedProjectFingerprint: curPkg.metadata.projectFingerprint,
      expectedRoundIndex: 1,
      snapshot: snap,
    });
    assert.equal(curImp.ok, true);
    assert.ok(curImp.audit);

    const session: ExternalResearchSession = {
      topic: 'Europa Plume Detection',
      workflowState: 'ready_for_prompt',
      resolvedPillar: 'cosmic_mysteries',
      resolvedNarrativeMode: 'investigation',
      selectedCosyCodes: [],
      roundsCompleted: 1,
      sufficiencyMet: true,
      sufficiencyStatus: 'complete',
      sufficiencyReason: 'Complete',
      projectFingerprint: discPkg.metadata.projectFingerprint,
      packages: [discPkg.metadata, curPkg.metadata],
      imports: [
        {
          id: 'disc_1',
          requestId: discPkg.metadata.requestId,
          stage: 'discovery',
          roundIndex: 1,
          projectFingerprint: discPkg.metadata.projectFingerprint,
          importedAt: '2026-12-25T10:02:00Z',
          valid: true,
          errors: [],
          warnings: [],
        },
        {
          id: 'cur_1',
          requestId: curPkg.metadata.requestId,
          stage: 'curation',
          roundIndex: 1,
          projectFingerprint: curPkg.metadata.projectFingerprint,
          importedAt: '2026-12-25T10:15:00Z',
          valid: true,
          errors: [],
          warnings: [],
        },
      ],
      plan: {
        ...discImp.plan,
        approvedRequestId: discPkg.metadata.requestId,
        approvedRoundIndex: 1,
        approvedFingerprint: discPkg.metadata.projectFingerprint,
      },
      researchSnapshot: {
        ...snap,
        planRequestId: discPkg.metadata.requestId,
        planFingerprint: discPkg.metadata.projectFingerprint,
        planSource: 'external_ai_validated',
      },
      audit: {
        ...curImp.audit,
        gapProgress: [
          { gapId: 'gap_clipper', status: 'resolved', summary: 'NASA mission overview added.' },
        ],
      },
      externalSources: curImp.externalSources,
      searchQueries: ['Europa plume JWST Hubble'],
      counts: {
        youtubeRaw: 6,
        youtubeAccepted: 1,
        radarRaw: 4,
        radarAccepted: 0,
        pythonRaw: 1,
        pythonAccepted: 1,
        channelsRaw: 1,
        channelsAccepted: 1,
        webSources: curImp.audit.webFindings.length,
        externalSourcesAccepted: curImp.externalSources.length,
        invalidRefsRejected: 0,
        localRuns: 4,
        cachedRuns: 0,
        failedRuns: 0,
      },
      completedAt: '2026-12-25T10:15:00Z',
    };

    const baseInput = {
      project: {
        id: 'p18',
        name: 'Europa Plume Detection',
        description: 'Analyze Hubble and JWST plume constraints.',
        createdAt: 1,
        updatedAt: 1,
        storyIds: [],
        videoIds: [],
      },
      stories: [],
      videos: [],
      annotations: {},
      timestampNotes: {},
      glossary: [],
      researchSession: session,
      mode: 'long' as const,
      tone: 'scientific' as const,
      audienceDepth: 'broad' as const,
      targetLength: '12-15m' as const,
      pillar: 'cosmic_mysteries' as const,
      narrativeMode: 'investigation' as const,
      selectedAngle: prefs.selectedAngle,
      voiceCard: {
        sampleHook: 'You are looking at an ocean hidden under twenty kilometers of ice.',
        sampleVoice:
          'Here is what the instruments actually caught—and what they could not prove yet.',
        avoidPhrases: 'mind-blowing',
        signatureOutro: 'Stay curious, and look closer.',
        updatedAt: 1,
      },
    };

    for (const wf of ['single', 'phase1', 'phase2'] as const) {
      const out = buildProjectPrompt({ ...baseInput, workflow: wf });
      assert.ok(out.prompt.includes('### Data Manifest'), `${wf} must include Data Manifest`);
      assert.ok(
        out.prompt.includes('Europa Clipper flyby anticipation rising'),
        `${wf} must forward Stage-A trendSignals`,
      );
      assert.ok(
        out.prompt.includes('@astrumspace'),
        `${wf} must forward Stage-A channelCandidates`,
      );
      assert.ok(
        out.prompt.includes('NASA Europa Clipper Science Overview'),
        `${wf} must forward Stage-A webDiscoverySignals`,
      );
      assert.ok(
        out.prompt.includes(
          'High-performing ocean-world titles lead with concrete evidence tension.',
        ),
        `${wf} must forward Stage-B channelInsights`,
      );
      assert.ok(
        out.prompt.includes('Confirm exact Clipper flyby altitude table before recording.'),
        `${wf} must forward missingRequirements`,
      );
      assert.ok(out.prompt.includes('gap_clipper'), `${wf} must forward gapProgress`);
      assert.ok(
        out.prompt.includes('You are looking at an ocean hidden under twenty kilometers of ice.'),
        `${wf} must include Creator Voice Card`,
      );
      assert.ok(
        out.prompt.includes('What if Europa is venting its ocean right now?'),
        `${wf} must include Video Intelligence opening hook`,
      );
      assert.ok(
        !out.prompt.includes('LIVE COMPLETENESS GATE WARNING'),
        `${wf} complete session must not emit live gate warning`,
      );

      if (wf === 'single' || wf === 'phase2') {
        assert.ok(
          out.prompt.includes('cosyvoice_production_script.txt'),
          `${wf} must require cosyvoice_production_script.txt`,
        );
        assert.ok(
          out.prompt.includes('clean_tts_script.txt'),
          `${wf} must require clean_tts_script.txt`,
        );
        assert.ok(
          out.prompt.includes(
            buildOptimizedChannelIdentityMasterText({
              pillar: 'cosmic_mysteries',
              narrativeMode: 'investigation',
              productionLevel: 'standard',
            }).slice(0, 120),
          ),
          `${wf} must lock full Identity V2.1`,
        );
        assert.ok(
          out.prompt.includes(
            buildOptimizedCosyVoiceMasterText(out.embeddedCosyVoiceCodes, {
              includeFixes: false,
            }).slice(0, 120),
          ),
          `${wf} must lock active-verbatim CosyVoice 3 A–Q`,
        );
      }
      if (wf === 'phase1') {
        assert.ok(
          out.prompt.includes('PACKAGING PICKER ONLY'),
          'phase1 must preserve packaging-only contract',
        );
      }
      if (wf === 'phase2') {
        assert.ok(
          out.prompt.includes('How Europa Plumes Actually Work'),
          'phase2 must lock selected title/angle',
        );
      }
    }

    // Live completeness gate warning MUST trigger when stored sufficiencyMet=true contradicts failing session
    const lyingSession: ExternalResearchSession = {
      ...session,
      sufficiencyMet: true,
      audit: { ...session.audit, qualityPassed: false, refinementNeeded: true },
    };
    const warnedOut = buildProjectPrompt({
      ...baseInput,
      workflow: 'single',
      researchSession: lyingSession,
    });
    assert.ok(warnedOut.prompt.includes('LIVE COMPLETENESS GATE WARNING'));
    assert.ok(warnedOut.prompt.includes('[NEEDS VERIFICATION]'));
  });

  // ---------------------------------------------------------------------------
  // 20. Red Team Hardening Regression Suite
  // ---------------------------------------------------------------------------
  void test('20. Red Team fixes — Stage B dedup/compaction, Phase 1 slimming, Phase 2 handoff, URL provenance, and neutral English keys', () => {
    // Stage B formatFourEngineSnapshotForExternalAi deduplicates runs vs top-level records & compacts analyzedVideos
    const nowIso = new Date().toISOString();
    const ytSampleVideos = Array.from({ length: 12 }, (_, idx) => ({
      id: `vid_rt_${idx}`,
      title: `Europa Plumes Video ${idx}`,
      channel: 'Space Lab',
      channelId: `UCrt0000000000000000000${idx % 2}`,
      duration: '12:00',
      date: new Date(Date.now() - idx * 86_400_000).toISOString(),
      stats: [{ label: 'views', count: String(50_000 + idx * 1_000) }],
      description: 'Europa ocean plume evidence.',
    }));
    const rtSnap = buildFourEngineSnapshot({
      youtubeQuery: 'europa plumes',
      youtubeOptions: {
        order: 'relevance',
        duration: 'medium',
        days: 0,
        count: 12,
        language: 'en',
      },
      youtubeVideos: ytSampleVideos,
      radarQuery: 'europa plumes breakout',
      radarAnalysis: null,
      pythonTopic: 'europa',
      pythonResponse: null,
      pythonSkippedReason: 'Android only',
      channelTargets: [],
      channelAnalyses: [],
      channelErrors: [],
      youtubeRuns: [
        {
          query: 'europa plumes',
          options: { order: 'relevance', duration: 'medium', days: 0, count: 12, language: 'en' },
          videos: ytSampleVideos,
          fromCache: false,
          retrievedAt: nowIso,
        },
      ],
    });
    const snapParsed: unknown = JSON.parse(formatFourEngineSnapshotForExternalAi(rtSnap));
    assert.ok(
      snapParsed && typeof snapParsed === 'object' && 'engine1_youtubeSearch' in snapParsed,
    );
    const eng1 = snapParsed.engine1_youtubeSearch;
    assert.ok(eng1 && typeof eng1 === 'object');
    assert.equal('recordStorage' in eng1 ? eng1.recordStorage : undefined, 'per_run_only');
    assert.equal('records' in eng1 ? eng1.records : undefined, undefined);
    assert.equal('runs' in eng1 && Array.isArray(eng1.runs) ? eng1.runs.length : 0, 1);

    // 7) Phase 1 slimming, Phase 2 structured handoff, mixed provenance header, and split URL registry
    const rtProject = {
      id: 'p-rt',
      name: 'Europa Plumes',
      description: 'Evaluating Hubble and JWST evidence for Europa water plumes.',
      storyIds: [],
      videoIds: [],
      createdAt: 0,
      updatedAt: 0,
    };
    const rtSession: ExternalResearchSession = {
      topic: 'Europa Plumes',
      projectFingerprint: 'fp_v2_rt000001',
      plan: {
        source: 'external_ai_validated',
        rationaleFa: 'Test plan.',
        youtubeSearch: {
          query: 'europa plumes',
          order: 'relevance',
          duration: 'medium',
          days: 0,
          count: 12,
          language: 'en',
          region: '',
        },
        opportunityRadar: {
          query: 'europa plumes breakout',
          order: 'viewCount',
          duration: 'any',
          days: 365,
          count: 12,
          language: 'en',
        },
        pythonScout: {
          enabled: false,
          topic: 'europa',
          since: 'year',
          length: 'any',
          sort: 'breakout',
          maxResults: 30,
        },
        channelAnalyzerTargets: [],
      },
      workflowState: 'curation_response_validated',
      roundsCompleted: 1,
      sufficiencyMet: false,
      sufficiencyStatus: 'incomplete',
      sufficiencyReason: 'Need peer-reviewed citation.',
      resolvedPillar: 'worlds_beyond_earth',
      resolvedNarrativeMode: 'investigation',
      selectedCosyCodes: ['A', 'D'],
      warnings: [],
      limitations: [],
      researchSnapshot: rtSnap,
      searchQueries: ['europa plumes'],
      externalSources: [
        {
          title: 'NASA Europa Release',
          url: 'https://www.nasa.gov/europa-plume-test',
          publisher: 'NASA',
          sourceType: 'institutional',
          isPreprint: false,
          peerReviewed: false,
          verificationStatus: 'ai_reported_unverified',
        },
      ],
      audit: {
        acceptedVideos: [
          {
            videoId: 'vid_rt_0',
            title: 'Europa Plumes Video 0',
            channel: 'Space Lab',
            tab: 'youtubeSearch',
            views: '50000',
            reason: 'Benchmark video',
            url: 'https://www.youtube.com/watch?v=vid_rt_0',
          },
        ],
        featuredVideoIds: ['vid_rt_0'],
        acceptedChannels: [],
        rejectedItems: [],
        webFindings: [
          {
            title: 'NASA Europa Release',
            url: 'https://www.nasa.gov/europa-plume-test',
            sourceName: 'NASA',
            publishedOrYear: '2026',
            keyFact: 'Plume detections remain episodic.',
            epistemicStatus: 'measured',
            verificationStatus: 'ai_reported_unverified',
          },
        ],
        qualityPassed: false,
        completenessNoteFa: 'Need peer-reviewed citation.',
        refinementNeeded: true,
      },
      counts: {
        youtubeRaw: 12,
        youtubeAccepted: 1,
        radarRaw: 12,
        radarAccepted: 0,
        pythonRaw: 0,
        pythonAccepted: 0,
        channelsRaw: 0,
        channelsAccepted: 0,
        webSources: 1,
        externalSourcesAccepted: 1,
        invalidRefsRejected: 0,
        localRuns: 1,
        cachedRuns: 0,
        failedRuns: 0,
      },
      completedAt: new Date().toISOString(),
    };
    const p1Out = buildProjectPrompt({
      project: rtProject,
      stories: [],
      videos: [],
      annotations: {},
      timestampNotes: {},
      mode: 'long',
      workflow: 'phase1',
      tone: 'scientific',
      researchSession: rtSession,
    });
    const p2Out = buildProjectPrompt({
      project: rtProject,
      stories: [],
      videos: [],
      annotations: {},
      timestampNotes: {},
      mode: 'long',
      workflow: 'phase2',
      tone: 'scientific',
      selectedAngle: 'Why Europa Hides Its Plumes',
      selectedThumbnailText: 'HIDDEN JETS',
      selectedThumbnailVisual: 'Ice crack spraying blue plume against Jupiter',
      selectedOpeningHook: 'For ten years, telescopes saw steam on Europa — then nothing.',
      selectedOpeningCode: '[COSYVOICE D]',
      researchSession: rtSession,
    });
    assert.ok(
      p1Out.prompt.length < p2Out.prompt.length * 0.6,
      `Phase 1 (${p1Out.prompt.length}) should be dramatically leaner than Phase 2 (${p2Out.prompt.length})`,
    );
    assert.ok(p2Out.prompt.includes('Locked Thumbnail Text:** HIDDEN JETS'));
    assert.ok(p2Out.prompt.includes('Locked Thumbnail Visual:** Ice crack spraying blue plume'));
    assert.ok(p2Out.prompt.includes('Locked 0–5s Spoken Hook:** For ten years'));
    assert.ok(p2Out.prompt.includes('Locked CosyVoice Opening Code:** [COSYVOICE D]'));
    assert.ok(p2Out.prompt.includes('MIXED PROVENANCE: LOCAL + AI-REPORTED UNVERIFIED'));
    assert.ok(p2Out.prompt.includes('Local Verified Snapshot URLs'));
    assert.ok(p2Out.prompt.includes('AI-Reported External URLs'));

    // 8) Script Audit fingerprint matches Stage B when brief is passed + includes factClaims + neutral keys
    const briefText = 'Focus on JWST upper limits.';
    const curPkg = buildCurationRequestPackage({
      projectId: 'p-rt',
      topic: 'Europa Plumes',
      brief: briefText,
      snapshot: rtSnap,
    });
    const audPkg = buildScriptAuditRequestPackage({
      projectId: 'p-rt',
      topic: 'Europa Plumes',
      brief: briefText,
      scriptText: 'For ten years, telescopes searched Europa for water plumes.',
      factClaims: [
        {
          claim: 'Plume height exceeds 100 km',
          epistemicStatus: 'hypothesis',
          caveats: 'Model-dependent',
          unresolvedEvidenceRefs: ['missing_ref_1'],
        },
      ],
    });
    assert.equal(audPkg.metadata.projectFingerprint, curPkg.metadata.projectFingerprint);
    assert.ok(!audPkg.content.includes('unbalanced-strong-tag'));
    assert.ok(audPkg.content.includes('UNRESOLVED REFS: missing_ref_1'));
    assert.ok(audPkg.content.includes('"verdictLabel": ""'));
    assert.ok(!audPkg.content.includes('"verdictLabelFa"'));

    // 9) Follow-up includes brief, metrics, neutral keys, and empty status default (NOT 'resolved')
    const fupPkg = buildFollowupRequestPackage({
      projectId: 'p-rt',
      topic: 'Europa Plumes',
      brief: briefText,
      session: rtSession,
      gaps: ['Find peer-reviewed JWST spectrum citation.'],
    });
    assert.ok(fupPkg.content.includes(briefText));
    assert.ok(fupPkg.content.includes('views=50000'));
    assert.ok(fupPkg.content.includes('"status": ""'));
    assert.ok(!fupPkg.content.includes('"rationaleFa"'));

    // 10) Importer accepts neutral English keys (AND legacy *Fa keys remain supported in tests 1-19)
    const discPkg = buildDiscoveryRequestPackage({
      projectId: 'p-rt',
      topic: 'Europa Plumes',
      brief: briefText,
    });
    const discNeutral = validateAndImportDiscoveryResponse({
      rawText: JSON.stringify({
        packageType: PACKAGE_TYPE_RESPONSE,
        schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
        requestId: discPkg.metadata.requestId,
        projectFingerprint: discPkg.metadata.projectFingerprint,
        stage: 'discovery',
        roundIndex: 1,
        rationale: 'Neutral English rationale.',
        youtubeSearch: { query: 'europa water plumes jwst' },
        opportunityRadar: { query: 'europa ocean plumes' },
        channelAnalyzerTargets: [],
      }),
      topic: 'Europa Plumes',
      expectedRequestId: discPkg.metadata.requestId,
      expectedProjectFingerprint: discPkg.metadata.projectFingerprint,
      expectedRoundIndex: 1,
    });
    assert.equal(discNeutral.ok, true);
    assert.equal(discNeutral.plan?.rationaleFa, 'Neutral English rationale.');

    const audNeutral = validateAndImportScriptAuditResponse({
      rawText: JSON.stringify({
        packageType: PACKAGE_TYPE_RESPONSE,
        schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
        requestId: audPkg.metadata.requestId,
        projectFingerprint: audPkg.metadata.projectFingerprint,
        stage: 'script_audit',
        overallScore: 78,
        humanScore: 76,
        rhythmScore: 80,
        epistemicScore: 75,
        ttsScore: 81,
        verdictLabel: 'Needs tightening',
        summary: 'Good arc, trim clichés.',
        issues: [
          {
            severity: 'warning',
            category: 'human',
            title: 'Remove AI trope',
            detail: 'Replace rewrite the textbooks.',
          },
        ],
        fixPromptEn: 'Rewrite paragraph 1 naturally.',
      }),
      expectedRequestId: audPkg.metadata.requestId,
      expectedProjectFingerprint: audPkg.metadata.projectFingerprint,
    });
    assert.equal(audNeutral.ok, true);
    assert.equal(audNeutral.result?.verdictLabelFa, 'Needs tightening');
    assert.equal(audNeutral.result?.issues[0]?.titleFa, 'Remove AI trope');
  });
})();

// --- Research Suite A ---
(() => {
  const PERSIAN_RE = /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

  function makePrefs(overrides: Partial<ProjectStudioPrefs> = {}): ProjectStudioPrefs {
    return {
      mode: 'long',
      workflow: 'single',
      tone: 'scientific',
      audienceDepth: 'deep',
      longLength: '12-15m',
      shortLength: '45-60s',
      pillar: 'cosmic_mysteries',
      narrativeMode: 'investigation',
      productionLevel: 'standard',
      persianStyle: 'natural',
      customFocus: 'JWST transmission spectroscopy evidence',
      selectedAngle: 'Sulfur dioxide photochemistry vs dimethyl sulfide',
      updatedAt: 1_766_700_000_000,
      ...overrides,
    };
  }

  function makeProject(id = 'proj_rt', name = 'K2-18b Biosignature Debate'): ResearchProject {
    return {
      id,
      name,
      description: 'Deep space exoplanet research',
      storyIds: [],
      videoIds: [],
      createdAt: 1_766_600_000_000,
      updatedAt: 1_766_700_000_000,
    };
  }

  function makeVideo(
    id: string,
    title: string,
    channel = 'NASA Goddard',
    channelId = 'UCnasa1',
  ): Video {
    return {
      id,
      title,
      description: `${title} observational spectrometry breakdown`,
      channel,
      channelId,
      date: '2026-09-01T00:00:00Z',
      duration: '14:20',
      stats: [{ label: 'بازدید', count: '120K' }],
    };
  }

  function makePlan(overrides: Partial<EngineExecutionPlan> = {}): EngineExecutionPlan {
    return {
      source: 'external_ai_validated',
      executionSource: 'external_ai_validated',
      rationaleFa: 'پلان تاییدشده',
      approvedRequestId: 'req_disc_rt',
      approvedRoundIndex: 1,
      approvedFingerprint: 'fp_r1_rt',
      youtubeSearch: {
        query: 'K2-18b JWST spectrum DMS ambiguity',
        order: 'relevance',
        duration: 'medium',
        days: 365,
        count: 20,
        language: 'en',
        region: '',
      },
      opportunityRadar: {
        query: 'K2-18b exoplanet atmosphere debate',
        order: 'viewCount',
        duration: 'medium',
        days: 365,
        count: 20,
        language: 'en',
        region: '',
      },
      pythonScout: {
        enabled: false,
        topic: 'K2-18b JWST spectrum',
        since: 'year',
        length: 'medium',
        sort: 'breakout',
        maxResults: 25,
      },
      channelAnalyzerTargets: ['UCnasa1'],
      ...overrides,
    };
  }

  function makeSnapshot(count = 6, prefix = 'rt_vid_'): FourEngineResearchSnapshot {
    const videos = Array.from({ length: count }, (_, idx) =>
      makeVideo(
        `${prefix}${idx}`,
        `K2-18b JWST Spectrum Analysis #${idx}`,
        'Space Scope',
        `UCchan${idx % 2}`,
      ),
    );
    const split = Math.ceil(count / 2);
    return buildFourEngineSnapshot({
      topic: 'K2-18b Biosignature Debate',
      requestId: 'req_disc_rt',
      projectFingerprint: 'fp_r1_rt',
      youtubeQuery: 'K2-18b JWST spectrum DMS ambiguity',
      radarQuery: 'K2-18b exoplanet atmosphere debate',
      youtubeVideos: videos.slice(0, split),
      radarVideos: videos.slice(split),
      pythonItems: [],
      channelAnalyses: [],
      pythonSkippedReason: 'Unavailable on web',
      channelSkippedReason: 'Skipped for unit fixture',
    });
  }

  function makeSession(overrides: Partial<ExternalResearchSession> = {}): ExternalResearchSession {
    const snapshot = makeSnapshot(6);
    const ytRecords = snapshot.youtubeSearch.records;
    const radRecords = snapshot.opportunityRadar.records;
    return {
      topic: 'K2-18b Biosignature Debate',
      workflowState: 'ready_for_prompt',
      resolvedPillar: 'worlds_beyond_earth',
      resolvedNarrativeMode: 'investigation',
      selectedCosyCodes: ['A', 'B', 'D', 'P'],
      roundsCompleted: 1,
      curationRound: 1,
      sufficiencyMet: true,
      sufficiencyStatus: 'sufficient',
      sufficiencyReason: 'OK',
      projectFingerprint: 'fp_r1_rt',
      researchFingerprint: 'fp_r1_rt',
      packages: [
        {
          stage: 'discovery',
          requestId: 'req_disc_rt',
          roundIndex: 1,
          createdAt: '2026-12-25T10:00:00Z',
          projectFingerprint: 'fp_r1_rt',
          researchFingerprint: 'fp_r1_rt',
          schemaVersion: '2.0.0',
          packageVersion: '2.0.0',
          byteSize: 1024,
        },
        {
          stage: 'curation',
          requestId: 'req_cur_rt',
          roundIndex: 1,
          createdAt: '2026-12-25T10:05:00Z',
          projectFingerprint: 'fp_r1_rt',
          researchFingerprint: 'fp_r1_rt',
          schemaVersion: '2.0.0',
          packageVersion: '2.0.0',
          byteSize: 2048,
        },
      ],
      imports: [
        {
          id: 'imp_disc_rt',
          stage: 'discovery',
          requestId: 'req_disc_rt',
          roundIndex: 1,
          projectFingerprint: 'fp_r1_rt',
          researchFingerprint: 'fp_r1_rt',
          importedAt: '2026-12-25T10:01:00Z',
          valid: true,
          warnings: [],
          errors: [],
        },
        {
          id: 'imp_cur_rt',
          stage: 'curation',
          requestId: 'req_cur_rt',
          roundIndex: 1,
          projectFingerprint: 'fp_r1_rt',
          researchFingerprint: 'fp_r1_rt',
          importedAt: '2026-12-25T10:06:00Z',
          valid: true,
          warnings: [],
          errors: [],
        },
      ],
      plan: makePlan(),
      researchSnapshot: snapshot,
      audit: {
        acceptedVideos: [
          ...ytRecords.map((r) => ({
            videoId: r.videoId,
            title: r.title,
            url: r.url,
            channel: r.channel,
            tab: 'youtubeSearch' as const,
            reason: 'Matches JWST spectroscopy focus',
          })),
          ...radRecords.map((r) => ({
            videoId: r.videoId,
            title: r.title,
            url: r.url,
            channel: r.channel,
            tab: 'opportunityRadar' as const,
            reason: 'High velocity breakout',
          })),
        ],
        acceptedChannels: [],
        rejectedItems: [],
        webFindings: [
          {
            title: 'JWST NIRISS CO2/CH4 Spectrum',
            url: 'https://arxiv.org/abs/2309.05566',
            sourceName: 'arXiv',
            publishedOrYear: '2023',
            keyFact: 'CO2 and CH4 bands measured with NIRISS and NIRSpec',
            epistemicStatus: 'measured',
            verificationStatus: 'ai_reported_unverified',
          },
        ],
        factClaims: [
          {
            claimId: 'claim_1',
            claim: 'NIRISS & NIRSpec confirmed methane and CO2 bands at 3-5 sigma.',
            epistemicStatus: 'measured',
            evidenceRefs: ['https://www.nasa.gov/universe/exoplanets/k2-18b-webb'],
          },
        ],
        episodeBrief: {
          persianSummaryFa: 'خلاصه تحقیق K2-18b',
          unfairAdvantageAngle: 'Compare 2023 and 2025 retrieval error bars side by side.',
          recommendedTitles: ['Why K2-18b Is Probably NOT What Headlines Claimed'],
          recommendedHooks: ['A single noisy spectral bump sparked alien ocean headlines.'],
          keyPhysicalMechanisms: ['Transmission spectroscopy around 2.5 to 5 microns'],
          commonMisconceptions: ['A tentative DMS peak proves ocean life'],
          openQuestions: ['Does MIRI confirm or rule out DMS?'],
          seoPrimaryKeywords: ['jwst k2-18b', 'exoplanet atmosphere spectrum'],
          disambiguatedSearchQueries: ['K2-18b JWST NIRSpec transmission spectrum'],
        },
        engineCoverage: [
          {
            engineId: 'youtubeSearch',
            receivedCount: ytRecords.length,
            relevantCount: ytRecords.length,
            rejectedCount: 0,
            note: 'All relevant',
          },
          {
            engineId: 'opportunityRadar',
            receivedCount: radRecords.length,
            relevantCount: radRecords.length,
            rejectedCount: 0,
            note: 'All relevant',
          },
          {
            engineId: 'pythonScout',
            receivedCount: 0,
            relevantCount: 0,
            rejectedCount: 0,
            note: 'Unavailable on web',
          },
          {
            engineId: 'channelAnalyzer',
            receivedCount: 0,
            relevantCount: 0,
            rejectedCount: 0,
            note: 'Skipped',
          },
        ],
        qualityPassed: true,
        refinementNeeded: false,
        completenessNoteFa: 'ممیزی کامل انجام شد.',
      },
      externalSources: [
        {
          title: 'NASA Webb K2-18b Observation',
          url: 'https://www.nasa.gov/universe/exoplanets/k2-18b-webb',
          publisher: 'NASA',
          sourceType: 'institutional',
          publishedAt: '2023-09-11',
          snippet: 'Webb detected methane and carbon dioxide in K2-18b atmosphere.',
          supportsClaim: 'Methane and CO2 atmospheric bands measured.',
          caveats: 'DMS detection remained tentative.',
          epistemicStatus: 'measured',
          isPreprint: false,
          peerReviewed: true,
          verificationStatus: 'ai_reported_unverified',
        },
      ],
      searchQueries: ['K2-18b JWST spectrum DMS ambiguity'],
      counts: {
        youtubeRaw: ytRecords.length,
        youtubeAccepted: ytRecords.length,
        radarRaw: radRecords.length,
        radarAccepted: radRecords.length,
        pythonRaw: 0,
        pythonAccepted: 0,
        channelsRaw: 0,
        channelsAccepted: 0,
        webSources: 1,
        externalSourcesAccepted: 1,
        invalidRefsRejected: 0,
        localRuns: 1,
        cachedRuns: 0,
        failedRuns: 0,
      },
      warnings: [],
      completedAt: '2026-12-25T10:06:00Z',
      pendingRecuration: false,
      ...overrides,
    };
  }

  // --- BUG-01, BUG-02, BUG-03 ---

  void test('BUG-01: computeResearchIdentityFingerprintFromPrefs stays invariant when Studio creative prefs change', () => {
    const fpA = computeResearchIdentityFingerprintFromPrefs({
      projectId: 'proj_1',
      topic: 'JWST K2-18b',
      prefs: makePrefs({ tone: 'scientific', selectedAngle: 'Angle A', longLength: '12-15m' }),
    });
    const fpB = computeResearchIdentityFingerprintFromPrefs({
      projectId: 'proj_1',
      topic: 'JWST K2-18b',
      prefs: makePrefs({
        tone: 'storytelling',
        selectedAngle: 'Completely different angle B',
        longLength: '18-25m',
        manualTopic: 'Unrelated manual label',
      }),
    });
    assert.equal(fpA, fpB);
  });

  void test('BUG-02: discardPendingResearchPackage un-deadlocks re-exported Stage 1 package without losing prior valid plan', () => {
    const storageSet = AsyncStorage.setItem;
    AsyncStorage.setItem = async () => {};
    try {
      const projectId = 'proj_bug02_discard';
      const session = makeSession({
        activeRequestId: 'req_disc_new_unused',
        packages: [
          {
            stage: 'discovery',
            requestId: 'req_disc_rt',
            roundIndex: 1,
            createdAt: '2026-12-25T10:00:00Z',
            projectFingerprint: 'fp_r1_rt',
            researchFingerprint: 'fp_r1_rt',
            schemaVersion: '2.0.0',
            packageVersion: '2.0.0',
            byteSize: 1024,
          },
          {
            stage: 'discovery',
            requestId: 'req_disc_new_unused',
            roundIndex: 1,
            createdAt: '2026-12-25T10:15:00Z',
            projectFingerprint: 'fp_r1_rt',
            researchFingerprint: 'fp_r1_rt',
            schemaVersion: '2.0.0',
            packageVersion: '2.0.0',
            byteSize: 1024,
          },
        ],
      });
      useResearch.setState((s) => ({
        researchSessionsByProject: { ...s.researchSessionsByProject, [projectId]: session },
      }));

      const beforeAuth = verifyStage1Authorization({
        session: useResearch.getState().researchSessionsByProject[projectId],
        currentFingerprint: 'fp_r1_rt',
      });
      assert.equal(beforeAuth.authorized, false);
      assert.equal(beforeAuth.reasonCode, 'request_mismatch');

      useResearch.getState().discardPendingResearchPackage(projectId, 'discovery');
      const restored = useResearch.getState().researchSessionsByProject[projectId];
      assert.equal(restored.activeRequestId, 'req_disc_rt');
      const afterAuth = verifyStage1Authorization({
        session: restored,
        currentFingerprint: 'fp_r1_rt',
      });
      assert.equal(afterAuth.authorized, true);
    } finally {
      AsyncStorage.setItem = storageSet;
    }
  });

  void test('BUG-03: usePipelineRuntime persists Test AI / External Script Audit drafts across tab switches per project', () => {
    const store = usePipelineRuntime.getState();
    store.resetProjectRuntime('proj_tab_switch');
    store.patchProject('proj_tab_switch', {
      scriptCheckInput: 'Clean script draft for persistence test.',
      cosyPairInput: '[00:00–00:10] [COSYVOICE A — Hook]',
      showCosyPairInput: true,
      scriptAuditPackageMeta: {
        requestId: 'req_sa_1',
        acceptedRequestIds: ['req_sa_1'],
        fileName: 'audit.md',
        fingerprint: 'fp_r1_rt',
      },
      externalScriptAudit: {
        result: null,
        error: '',
        notice: 'Saved notice',
      },
    });

    const saved = usePipelineRuntime.getState().byProject['proj_tab_switch'];
    assert.equal(saved.scriptCheckInput, 'Clean script draft for persistence test.');
    assert.equal(saved.showCosyPairInput, true);
    assert.equal(saved.scriptAuditPackageMeta?.requestId, 'req_sa_1');
    assert.equal(saved.externalScriptAudit?.notice, 'Saved notice');
  });

  // --- BUG-04, BUG-05, BUG-06 ---

  void test('BUG-04 & BUG-05 & BUG-06: Discovery preserves English queries verbatim, rejects Persian-only queries, and allows 3650 days', () => {
    const exactAiQuery = 'JWST K2-18b NIRSpec G395H "dimethyl sulfide" 2025 retrieval';
    const validJson = JSON.stringify({
      packageType: PACKAGE_TYPE_RESPONSE,
      schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
      requestId: 'req_disc_1',
      projectFingerprint: 'fp_r1_rt',
      stage: 'discovery',
      roundIndex: 1,
      youtubeSearch: {
        query: exactAiQuery,
        order: 'relevance',
        duration: 'medium',
        days: 1825,
        count: 25,
        language: 'en',
        region: '',
      },
      opportunityRadar: {
        query: 'K2-18b atmospheric retrieval skepticism',
        order: 'viewCount',
        duration: 'medium',
        days: 3650,
        count: 25,
        language: 'en',
        region: '',
      },
      pythonScout: {
        enabled: false,
        topic: 'K2-18b spectroscopy debate',
        since: 'year',
        length: 'medium',
        sort: 'breakout',
        maxResults: 20,
      },
      channelAnalyzerTargets: ['UCnasa1'],
    });

    const imported = validateAndImportDiscoveryResponse({
      rawText: validJson,
      topic: 'JWST K2-18b',
      expectedRequestId: 'req_disc_1',
      expectedProjectFingerprint: 'fp_r1_rt',
    });
    assert.equal(imported.ok, true, imported.errors.join('; '));
    assert.equal(imported.plan?.youtubeSearch.query, exactAiQuery);
    assert.equal(imported.plan?.youtubeSearch.days, 1825);
    assert.equal(imported.plan?.opportunityRadar.days, 3650);

    // BUG-05: Reject Persian-only Discovery query
    assert.equal(hasValidEnglishSearchQuery('تحلیل طیف سنجی جیمز وب'), false);
    assert.equal(hasValidEnglishSearchQuery('JWST K2-18b spectroscopy'), true);

    const persianOnlyJson = JSON.stringify({
      packageType: PACKAGE_TYPE_RESPONSE,
      schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
      requestId: 'req_disc_1',
      projectFingerprint: 'fp_r1_rt',
      stage: 'discovery',
      roundIndex: 1,
      youtubeSearch: {
        query: 'سیاره فراخورشیدی جیمز وب',
        order: 'relevance',
        duration: 'medium',
        days: 365,
        count: 20,
        language: 'en',
        region: '',
      },
      opportunityRadar: {
        query: 'جستجوی وایرال یوتیوب',
        order: 'viewCount',
        duration: 'medium',
        days: 365,
        count: 20,
        language: 'en',
        region: '',
      },
      pythonScout: {
        enabled: false,
        topic: 'فیزیک فضا',
        since: 'year',
        length: 'medium',
        sort: 'breakout',
        maxResults: 20,
      },
    });
    const rejectedPersian = validateAndImportDiscoveryResponse({
      rawText: persianOnlyJson,
      topic: 'JWST',
      expectedRequestId: 'req_disc_1',
      expectedProjectFingerprint: 'fp_r1_rt',
    });
    assert.equal(rejectedPersian.ok, false);
    assert.ok(rejectedPersian.errors.some((e) => /انگلیسی|English/i.test(e)));
  });

  // --- BUG-07, BUG-08, BUG-09, BUG-10 ---

  function makeChannelFixture(channelId: string, title: string): ChannelAnalysis {
    const rows = computeVideoRows(
      [
        {
          videoId: `ev_${channelId}`,
          title: 'Existing video',
          publishedAt: '2026-11-01T00:00:00Z',
          viewCount: 50000,
          likeCount: 2000,
          commentCount: 100,
          durationSeconds: 700,
          definition: 'hd',
          caption: true,
          tags: [],
          categoryId: '28',
          thumbnail: '',
        },
      ],
      new Date('2026-12-25T09:00:00Z'),
    );
    return buildChannelAnalysis({
      generatedAt: '2026-12-25T09:00:00Z',
      channel: {
        id: channelId,
        title,
        description: '',
        publishedAt: '2020-01-01T00:00:00Z',
        subscriberCount: 50000,
        totalViewCount: 1000000,
        videoCount: 50,
        uploadsPlaylistId: `UU${channelId.slice(2)}`,
        thumbnail: '',
      },
      summary: computeChannelSummary(rows),
      videos: rows,
    });
  }

  void test('BUG-07: null/undefined tolerance in buildTopicSemanticProfile, buildFourEngineSnapshot channelAnalyses, and discoverTopChannelsFromLocalData', () => {
    const profile = Reflect.apply(buildTopicSemanticProfile, undefined, [null, undefined]);
    assert.equal(typeof profile.rawTopic, 'string');

    const nullItem: ChannelAnalysis = JSON.parse('null');
    const snapWithNullChannel = buildFourEngineSnapshot({
      topic: 'JWST K2-18b',
      youtubeVideos: [],
      radarVideos: [],
      pythonItems: [],
      channelAnalyses: [nullItem],
    });
    assert.equal(snapWithNullChannel.channelAnalyzer.channels.length, 0);

    const malformedVideo: Video = {
      id: 'v1',
      title: 'tmp',
      channel: 'Chan A',
      channelId: 'UCa1',
      description: '',
      stats: [],
    };
    Object.defineProperty(malformedVideo, 'title', { value: null });
    const nullVideo: Video = JSON.parse('null');
    const discovered = discoverTopChannelsFromLocalData({
      ytVideos: [malformedVideo, nullVideo],
      radarAnalysis: null,
      pythonResponse: null,
      existingTargets: [],
    });
    assert.ok(discovered.targets.includes('UCa1'));
  });

  void test('BUG-08 & BUG-09 & BUG-10: quota estimate covers fanOut, single-engine radar runs when YT query is empty, and up to 10 channels avoid re-fetching existing channels', async () => {
    const plan = makePlan({
      youtubeSearch: { ...makePlan().youtubeSearch, query: '' },
      opportunityRadar: { ...makePlan().opportunityRadar, query: 'K2-18b JWST spectrum' },
      queryFanOut: {
        youtubeSearch: [
          { angle: 'science', query: 'K2-18b DMS re-analysis' },
          { angle: 'debate', query: 'K2-18b Hycean interior' },
        ],
        opportunityRadar: [{ angle: 'viral', query: 'K2-18b ocean skepticism' }],
        pythonScout: [],
      },
    });

    // BUG-08: quota estimation accounts for queryFanOut
    const baseQuota = estimateCoordinatorQuotaUnits(
      makePlan({ youtubeSearch: { ...makePlan().youtubeSearch, query: '' } }),
      false,
    );
    const quota = estimateCoordinatorQuotaUnits(plan, false);
    assert.ok(quota.totalEstimatedUnits > baseQuota.totalEstimatedUnits);

    // BUG-09: running ONLY opportunityRadar with blank youtubeSearch.query does NOT error out
    const existingChannel = makeChannelFixture('UCexisting1', 'Existing Channel');
    const existingSnapshot = buildFourEngineSnapshot({
      topic: 'K2-18b',
      youtubeVideos: [],
      radarVideos: [],
      pythonItems: [],
      channelAnalyses: [existingChannel],
    });

    const radarOnlyRes = await runFourLocalEnginesFromPlan({
      topic: 'K2-18b',
      plan,
      youtubeApiKey: 'AIzaTestKey123456',
      isAndroid: false,
      onlyEngines: ['opportunityRadar'],
      existingSnapshot,
      deps: {
        runRadarSearch: async (q) =>
          analyzeOpportunityVideos([
            makeVideo(`rad_${q.slice(0, 6)}`, q, 'Astrophysics', 'UCastro'),
          ]),
      },
    });
    assert.equal(radarOnlyRes.snapshot.opportunityRadar.status, 'ok');
    assert.ok(
      radarOnlyRes.executionLog.some(
        (e) => e.engineId === 'opportunityRadar' && e.status === 'complete',
      ),
    );

    // BUG-10: channelAnalyzer discovers up to 10 channels and skips already-fetched UCexisting1
    const fetchedChannelIds: string[] = [];
    const tenTargets = Array.from({ length: 10 }, (_, idx) =>
      idx === 0 ? 'UCexisting1' : `UCnew_${idx}`,
    );
    const chanPlan = makePlan({
      youtubeSearch: { ...makePlan().youtubeSearch, query: 'K2-18b JWST spectrum' },
      channelAnalyzerTargets: tenTargets,
    });
    await runFourLocalEnginesFromPlan({
      topic: 'K2-18b',
      plan: chanPlan,
      youtubeApiKey: 'AIzaTestKey123456',
      isAndroid: false,
      onlyEngines: ['youtubeSearch', 'channelAnalyzer'],
      existingSnapshot,
      deps: {
        runYouTubeSearch: async () => [],
        runChannelAudit: async (target) => {
          fetchedChannelIds.push(target);
          return makeChannelFixture(target, `Channel ${target}`);
        },
      },
    });
    assert.equal(fetchedChannelIds.includes('UCexisting1'), false);
    assert.equal(fetchedChannelIds.length, 9);
  });

  // --- BUG-11, BUG-12, BUG-13, BUG-14 ---

  void test('BUG-11: validateAndImportCurationResponse rejects spoofed engineCoverage when qualityPassed=true', () => {
    const snapshot = makeSnapshot(4);
    const ytId = snapshot.youtubeSearch.records[0].videoId;
    const spoofedJson = JSON.stringify({
      packageType: PACKAGE_TYPE_RESPONSE,
      schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
      requestId: 'req_cur_1',
      projectFingerprint: 'fp_r1_rt',
      stage: 'curation',
      roundIndex: 1,
      selectedRecords: [
        { engineId: 'youtubeSearch', recordId: ytId, role: 'benchmark', reason: 'On-topic' },
      ],
      rejectedRecords: [],
      externalSources: [
        {
          title: 'NASA Webb report',
          url: 'https://www.nasa.gov/webb-k2-18b',
          publisher: 'NASA',
          sourceType: 'institutional',
          publishedAt: '2025-04-17',
          snippet: 'Webb spectrum observation report.',
          supportsClaim: 'CO2 band measured',
          caveats: 'DMS tentative',
          epistemicStatus: 'measured',
          isPreprint: false,
          peerReviewed: true,
        },
      ],
      factClaims: [
        {
          claim: 'CO2 detected in transmission spectrum.',
          epistemicStatus: 'measured',
          evidenceRefs: ['https://www.nasa.gov/webb-k2-18b'],
        },
      ],
      candidateAngles: [
        { title: 'Angle', audienceHook: 'Hook', promise: 'Promise', unfairAdvantage: 'Adv' },
      ],
      engineCoverage: [
        // Spoofed: claims 10 relevant videos even though only 1 was selected!
        {
          engineId: 'youtubeSearch',
          receivedCount: snapshot.youtubeSearch.records.length,
          relevantCount: 10,
          rejectedCount: 0,
          note: 'Spoofed count',
        },
        {
          engineId: 'opportunityRadar',
          receivedCount: snapshot.opportunityRadar.records.length,
          relevantCount: 0,
          rejectedCount: snapshot.opportunityRadar.records.length,
          note: 'Rejected',
        },
        {
          engineId: 'pythonScout',
          receivedCount: 0,
          relevantCount: 0,
          rejectedCount: 0,
          note: 'None',
        },
        {
          engineId: 'channelAnalyzer',
          receivedCount: 0,
          relevantCount: 0,
          rejectedCount: 0,
          note: 'None',
        },
      ],
      qualityPassed: true,
      refinementNeeded: false,
    });

    const result = validateAndImportCurationResponse({
      rawText: spoofedJson,
      expectedRequestId: 'req_cur_1',
      expectedProjectFingerprint: 'fp_r1_rt',
      snapshot,
    });
    assert.equal(result.ok, false);
    assert.ok(result.errors.some((e) => /engineCoverage|relevantCount/i.test(e)));
  });

  void test('BUG-12 & BUG-14: Stage B refresh clears retracted claims/sources/counts and buildCurationRequestPackage renders negativeConstraints', () => {
    const snapshot = makeSnapshot(6);
    const pkg = buildCurationRequestPackage({
      projectId: 'proj_rt',
      topic: 'K2-18b',
      snapshot,
      negativeConstraints: [
        {
          engineId: 'youtubeSearch',
          recordId: 'vid_bad',
          reason: 'AI slop recycled narration',
        },
      ],
    });
    assert.match(pkg.content, /Negative Constraints|Avoid Re-Fetching/);
    assert.match(pkg.content, /vid_bad/);

    const prev = makeSession({ curationRound: 1 });
    const refreshedAudit: ExternalResearchSession['audit'] = {
      acceptedVideos: [prev.audit.acceptedVideos[0]],
      acceptedChannels: [],
      rejectedItems: [
        {
          tab: 'youtubeSearch',
          idOrHandle: prev.audit.acceptedVideos[1].videoId,
          label: prev.audit.acceptedVideos[1].title,
          recordId: prev.audit.acceptedVideos[1].videoId,
          reason: 'Retracted off-topic',
        },
        {
          tab: 'externalWebDiscovery',
          idOrHandle: 'https://www.nasa.gov/universe/exoplanets/k2-18b-webb',
          label: 'NASA webb article',
          recordId: 'https://www.nasa.gov/universe/exoplanets/k2-18b-webb',
          reason: 'Superseded by 2025 retrieval',
        },
      ],
      webFindings: [],
      factClaims: [
        {
          claimId: 'claim_new',
          claim: 'Only updated 2025 claim remains.',
          epistemicStatus: 'measured',
          evidenceRefs: ['https://arxiv.org/abs/2504.12345'],
        },
      ],
      episodeBrief: prev.audit.episodeBrief,
      engineCoverage: [
        {
          engineId: 'youtubeSearch',
          receivedCount: 3,
          relevantCount: 1,
          rejectedCount: 2,
          note: 'Refined',
        },
        {
          engineId: 'opportunityRadar',
          receivedCount: 3,
          relevantCount: 0,
          rejectedCount: 3,
          note: 'Refined',
        },
        {
          engineId: 'pythonScout',
          receivedCount: 0,
          relevantCount: 0,
          rejectedCount: 0,
          note: 'None',
        },
        {
          engineId: 'channelAnalyzer',
          receivedCount: 0,
          relevantCount: 0,
          rejectedCount: 0,
          note: 'None',
        },
      ],
      qualityPassed: false,
      refinementNeeded: true,
      completenessNoteFa: 'نیاز به تکمیل',
    };

    const merged = mergeProjectResearchSessions(prev, {
      ...prev,
      curationRound: 2,
      audit: refreshedAudit,
      externalSources: [
        {
          title: '2025 K2-18b Retrieval Update',
          url: 'https://arxiv.org/abs/2504.12345',
          publisher: 'arXiv',
          sourceType: 'preprint',
          publishedAt: '2025-04-17',
          snippet: 'Updated MIRI retrieval',
          supportsClaim: 'DMS tentative',
          caveats: 'Needs higher SNR',
          epistemicStatus: 'hypothesis',
          isPreprint: true,
          peerReviewed: false,
        },
      ],
      sufficiencyMet: false,
      pendingRecuration: false,
      completedAt: '2026-12-25T10:20:00Z',
    });

    // Retracted old NASA claim/source must NOT ghost back into merged session
    assert.equal(merged.audit.factClaims?.some((c) => c.claimId === 'claim_1') ?? false, false);
    assert.equal(
      merged.externalSources.some((s) =>
        s.url.includes('nasa.gov/universe/exoplanets/k2-18b-webb'),
      ),
      false,
    );
    assert.equal(merged.audit.factClaims?.[0]?.claimId, 'claim_new');
    assert.equal(
      merged.audit.engineCoverage?.find((e) => e.engineId === 'youtubeSearch')?.relevantCount,
      1,
    );
    assert.equal(merged.curationRound, 2);
  });

  void test('BUG-13: Stage C followup accepts queryFanOut + optional factClaims/rejectedRecords/episodeBrief and rejects Persian queries', () => {
    const baseSession = makeSession();
    const pkg = buildFollowupRequestPackage({
      projectId: 'proj_rt',
      topic: 'K2-18b',
      session: baseSession,
      gaps: ['Need MIRI spectrum confirmation'],
    });
    assert.match(pkg.content, /factClaims/);
    assert.match(pkg.content, /episodeBrief/);

    const okFollowupJson = JSON.stringify({
      packageType: PACKAGE_TYPE_RESPONSE,
      schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
      requestId: pkg.metadata.requestId,
      projectFingerprint: pkg.metadata.projectFingerprint,
      stage: 'followup',
      roundIndex: 1,
      youtubeSearch: {
        query: 'JWST MIRI K2-18b spectrum 2025',
        order: 'relevance',
        duration: 'medium',
        days: 730,
        count: 20,
        language: 'en',
        region: '',
      },
      queryFanOut: {
        youtubeSearch: [{ angle: 'science', query: 'K2-18b carbon dioxide 2025' }],
        opportunityRadar: [{ angle: 'debate', query: 'K2-18b skepticism explainer' }],
        pythonScout: [],
      },
      factClaims: [
        {
          claim: 'MIRI spectrum tested 7-12 micron range.',
          epistemicStatus: 'measured',
          evidenceRefs: ['https://arxiv.org/abs/2504.12345'],
        },
      ],
      episodeBrief: {
        openQuestions: ['Does MIRI show DMS at 8.5 microns?'],
      },
    });
    const okRes = validateAndImportFollowupResponse({
      rawText: okFollowupJson,
      expectedRequestId: pkg.metadata.requestId,
      expectedProjectFingerprint: pkg.metadata.projectFingerprint,
      expectedRoundIndex: 1,
    });
    assert.equal(okRes.ok, true, okRes.errors.join('; '));
    assert.equal(okRes.data?.factClaims?.length, 1);
    assert.deepEqual(okRes.data?.episodeBrief?.openQuestions, [
      'Does MIRI show DMS at 8.5 microns?',
    ]);

    // Reject Persian query in queryFanOut
    const badFanoutJson = JSON.stringify({
      packageType: PACKAGE_TYPE_RESPONSE,
      schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
      requestId: pkg.metadata.requestId,
      projectFingerprint: pkg.metadata.projectFingerprint,
      stage: 'followup',
      roundIndex: 1,
      queryFanOut: {
        youtubeSearch: [{ angle: 'science', query: 'ویدیو درباره سیاره فراخورشیدی' }],
      },
    });
    const badRes = validateAndImportFollowupResponse({
      rawText: badFanoutJson,
      expectedRequestId: pkg.metadata.requestId,
      expectedProjectFingerprint: pkg.metadata.projectFingerprint,
      expectedRoundIndex: 1,
    });
    assert.equal(badRes.ok, false);
  });

  // --- BUG-15, BUG-16, BUG-17 ---

  void test('BUG-15 & BUG-16 & BUG-17: pendingRecuration blocks Gate/Guard/Stepper, failed Stage B is non-overridable, and pythonScout unavailable sets isAndroid=false', () => {
    const recurationSession = makeSession({
      pendingRecuration: true,
      pendingRecurationReasonFa: 'داده جدید اضافه شد؛ باید دوباره ممیزی شود.',
    });
    const gatePending = evaluateLocalCompletenessGate({
      snapshot: recurationSession.researchSnapshot,
      session: recurationSession,
      isAndroid: false,
      hasYouTubeApiKey: true,
    });
    assert.equal(gatePending.sufficiencyMet, false);
    assert.ok(gatePending.checks.some((c) => !c.passed && c.severity === 'blocker'));

    const stage4Auth = verifyStage4Authorization({
      session: recurationSession,
      currentFingerprint: recurationSession.projectFingerprint,
    });
    assert.equal(stage4Auth.authorized, false);

    const stepper = derivePipelineStepperState({
      session: recurationSession,
      currentFingerprint: recurationSession.projectFingerprint,
      gateSufficiencyMet: false,
    });
    assert.equal(stepper.hasStep3Done, false);
    assert.equal(stepper.hasStep4Done, false);

    // BUG-16: qualityPassed=false cannot be manually overridden in completeness gate
    const failedCuration = makeSession({
      audit: {
        ...makeSession().audit,
        qualityPassed: false,
        refinementNeeded: true,
      },
    });
    const gateFailed = evaluateLocalCompletenessGate({
      snapshot: failedCuration.researchSnapshot,
      session: failedCuration,
      isAndroid: false,
      hasYouTubeApiKey: true,
      userOverride: {
        enabled: true,
        reason: 'Force try override',
        overriddenAt: '2026-12-25T10:15:00Z',
        overriddenGaps: [],
      },
    });
    assert.equal(gateFailed.sufficiencyMet, false);
    assert.notEqual(gateFailed.overridden, true);

    // BUG-17: pythonScout.status === 'unavailable' infers non-Android cleanly inside buildProjectPrompt
    const webSession = makeSession({ pendingRecuration: false });
    webSession.researchSnapshot = {
      ...webSession.researchSnapshot!,
      pythonScout: {
        ...webSession.researchSnapshot!.pythonScout,
        status: 'unavailable',
        skippedReason: undefined,
      },
    };
    const built = buildProjectPrompt({
      project: makeProject(),
      stories: [],
      videos: [],
      annotations: {},
      timestampNotes: {},
      researchSession: webSession,
      mode: 'long',
      tone: 'scientific',
    });
    const liveGateSection =
      built.prompt.match(/## LIVE COMPLETENESS GATE WARNING[\s\S]*?(?=\n### |\n## |\n# |$)/)?.[0] ??
      '';
    assert.equal(/python\s*scout/i.test(liveGateSection), false);
  });

  // --- BUG-18, BUG-19, BUG-20, BUG-21, BUG-22 ---

  void test('BUG-18..22: buildProjectPrompt compacts snapshot, marks overlays non-spoken, registers webFindings URLs, strips Persian recuration banner, and filters Persian episode titles', () => {
    const manyVideos = Array.from({ length: 24 }, (_, idx) =>
      makeVideo(
        `big_${idx}`,
        `K2-18b Detailed Spectral Video #${idx}`,
        'Space Scope',
        `UCbig${idx % 3}`,
      ),
    );
    const bigSnap = buildFourEngineSnapshot({
      topic: 'K2-18b Biosignature Debate',
      requestId: 'req_disc_rt',
      projectFingerprint: 'fp_r1_rt',
      youtubeQuery: 'K2-18b spectroscopy',
      radarQuery: 'K2-18b viral mystery',
      youtubeVideos: manyVideos.slice(0, 16),
      radarVideos: manyVideos.slice(16),
      pythonItems: [],
      channelAnalyses: [],
      pythonSkippedReason: 'Unavailable on web',
      channelSkippedReason: 'Skipped',
    });

    // Compact snapshot formatter prioritizes accepted IDs & strictly shrinks full snapshot text
    const fullText = formatFourEngineSnapshotForPrompt(bigSnap).join('\n');
    const compactText = formatFourEngineSnapshotForPrompt(bigSnap, {
      compactForScriptPrompt: true,
      acceptedVideoIds: new Set(['big_0', 'big_1', 'big_15']),
      acceptedChannelIds: new Set(),
    }).join('\n');
    assert.ok(compactText.length < fullText.length);
    assert.ok(compactText.includes('big_0'));
    assert.ok(compactText.includes('big_15'));
    assert.equal(compactText.includes('big_14'), false);

    const session = makeSession({
      researchSnapshot: bigSnap,
      pendingRecuration: true,
      pendingRecurationReasonFa: 'متن فارسی تست که نباید در پرامپت انگلیسی بیفتد',
    });
    session.audit.acceptedVideos = [
      {
        videoId: 'big_0',
        title: 'K2-18b Detailed Spectral Video #0',
        url: 'https://www.youtube.com/watch?v=big_0',
        channel: 'Space Scope',
        tab: 'youtubeSearch',
        reason: 'Best',
      },
    ];
    session.audit.webFindings = [
      {
        title: 'NASA Webb MIRI Observation',
        url: 'https://webbtelescope.org/contents/news-releases/2023/news-2023-139',
        sourceName: 'WebbTelescope',
        publishedOrYear: '2023',
        keyFact: 'JWST MIRI observation of K2-18b',
        epistemicStatus: 'measured',
        verificationStatus: 'ai_reported_unverified',
      },
    ];

    const built = buildProjectPrompt({
      project: makeProject(),
      stories: [],
      videos: [],
      annotations: {},
      timestampNotes: {},
      researchSession: session,
      mode: 'long',
      tone: 'scientific',
      previousEpisodeTitles: ['قسمت ۱: راز کیهان فارسی', 'Why JWST Saw Methane on K2-18b'],
    });
    const compactPhase1 = buildProjectPrompt({
      project: makeProject(),
      stories: [],
      videos: [],
      annotations: {},
      timestampNotes: {},
      researchSession: session,
      mode: 'long',
      workflow: 'phase1',
      tone: 'scientific',
    });

    // BUG-18: Persian recuration banner text should not leak into English prompt
    assert.equal(built.prompt.includes('متن فارسی تست'), false);
    // BUG-19: Phase 1 stays strictly under 48k & Full prompt stays compact (no unbounded snapshot bloat)
    assert.ok(compactPhase1.prompt.length < LARGE_PROMPT_CHAR_LIMIT);
    assert.ok(built.prompt.length < 56_000);
    // BUG-20: Non-spoken overlay clarification present
    assert.match(built.prompt, /NON-SPOKEN[\s\S]*?NEVER[\s\S]*?inside spoken narration/i);
    // BUG-21: webFindings URL registered in allowed URLs
    assert.ok(
      built.prompt.includes('https://webbtelescope.org/contents/news-releases/2023/news-2023-139'),
    );
    // BUG-22 (External-AI-Only English purity): Non-English previous episode titles are stripped from English prompt
    assert.equal(built.prompt.includes('راز کیهان فارسی'), false);
    assert.ok(built.prompt.includes('Why JWST Saw Methane on K2-18b'));
  });

  // --- BUG-24 through BUG-33 ---

  void test('BUG-31 & BUG-32 & BUG-33: resolveTwoFileAuditPair, filtered External Fix Prompt, and strengthened Viral/CTR script audit package', () => {
    // BUG-31: Broken Box 2 is NOT silently swapped into Clean
    const pair = resolveTwoFileAuditPair(
      'Pure clean script text here.',
      'Broken cosy text missing headers',
    );
    assert.equal(pair.cleanScriptText, 'Pure clean script text here.');
    assert.equal(pair.cosyVoiceScriptText, 'Broken cosy text missing headers');
    assert.equal(pair.hasBothFiles, true);

    // BUG-32: buildFilteredExternalFixPrompt honors per-issue accept/reject triage
    const sampleAudit = validateAndImportScriptAuditResponse({
      rawText: JSON.stringify({
        packageType: PACKAGE_TYPE_RESPONSE,
        schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
        requestId: 'req_sa_bug32',
        projectFingerprint: 'fp_r1_rt',
        stage: 'script_audit',
        overallScore: 78,
        humanScore: 75,
        rhythmScore: 80,
        epistemicScore: 85,
        ttsScore: 72,
        summary: 'Two issues found.',
        issues: [
          {
            id: 'iss_keep',
            severity: 'critical',
            category: 'human',
            title: 'Fix throat-clearing opener',
            detail: 'Start inside the anomaly.',
            suggestedFix: 'Open directly on the 2023 NIRISS dip.',
          },
          {
            id: 'iss_drop',
            severity: 'warning',
            category: 'rhythm',
            title: 'Remove colloquial aside',
            detail: 'Optional style note.',
            suggestedFix: 'Delete aside.',
          },
        ],
        fixPromptEn: 'Original full base prompt.',
      }),
      expectedRequestId: 'req_sa_bug32',
      expectedProjectFingerprint: 'fp_r1_rt',
    });
    assert.equal(sampleAudit.ok, true, sampleAudit.errors.join('; '));
    const resAudit = sampleAudit.result!;
    resAudit.issues[0].decision = 'accepted';
    resAudit.issues[1].decision = 'rejected';
    const filteredPrompt = buildFilteredExternalFixPrompt(resAudit);
    assert.match(filteredPrompt, /Fix throat-clearing opener/);
    assert.match(
      filteredPrompt,
      /DO NOT APPLY these 1 creator-rejected issue\(s\): "Remove colloquial aside"/,
    );

    // BUG-33: buildScriptAuditRequestPackage includes Viral Hook & CTR + Retention checklist & stays zero-Persian
    const pkg = buildScriptAuditRequestPackage({
      projectId: 'proj_rt',
      topic: 'K2-18b Biosignature Debate',
      scriptText: 'Clean script line for audit package check.',
    });
    assert.equal(PERSIAN_RE.test(pkg.content), false);
    assert.match(pkg.content, /hookAndRetentionEnergy/);
    assert.match(pkg.content, /curiosity re-hooks every 60[–-]90s/i);
  });
})();

// --- Research Suite B ---
(() => {
  const REPO_ROOT = path.resolve(import.meta.dirname, '..');

  function makePrefs(overrides: Partial<ProjectStudioPrefs> = {}): ProjectStudioPrefs {
    return {
      mode: 'long',
      workflow: 'single',
      tone: 'scientific',
      audienceDepth: 'deep',
      longLength: '12-15m',
      shortLength: '45-60s',
      pillar: 'worlds_beyond_earth',
      narrativeMode: 'investigation',
      productionLevel: 'standard',
      persianStyle: 'natural',
      customFocus: 'JWST MIRI transmission spectroscopy',
      selectedAngle: 'Sulfur dioxide vs dimethyl sulfide absorption signature',
      updatedAt: 1_766_700_000_000,
      ...overrides,
    };
  }

  function makeProject(
    id = 'proj_v2_a',
    name = 'K2-18b Biosignature Debate',
    description = 'Deep analysis of JWST K2-18b atmospheric retrievals',
  ): ResearchProject {
    return {
      id,
      name,
      description,
      storyIds: [],
      videoIds: [],
      createdAt: 1_766_600_000_000,
      updatedAt: 1_766_700_000_000,
    };
  }

  function makeVideo(
    id: string,
    title: string,
    channel = 'Space Scope',
    channelId = 'UCspace1',
  ): Video {
    return {
      id,
      title,
      description: `${title} spectroscopic analysis with JWST NIRISS and MIRI`,
      channel,
      channelId,
      date: '2026-10-01T00:00:00Z',
      duration: '14:20',
      stats: [{ label: 'بازدید', count: '145K' }],
    };
  }

  function makeChannel(channelId: string, title: string): ChannelAnalysis {
    const rows = computeVideoRows(
      [
        {
          videoId: `${channelId}_v1`,
          title: `${title} Observational Evidence`,
          publishedAt: '2026-09-12T12:00:00Z',
          viewCount: 140_000,
          likeCount: 6200,
          commentCount: 410,
          durationSeconds: 780,
          definition: 'hd',
          caption: true,
          tags: ['jwst', 'spectrum'],
          categoryId: '28',
          thumbnail: '',
        },
      ],
      new Date('2026-12-25T09:00:00Z'),
    );
    return buildChannelAnalysis({
      generatedAt: '2026-12-25T09:00:00Z',
      channel: {
        id: channelId,
        title,
        description: 'Space observatory deep dives',
        publishedAt: '2020-01-01T00:00:00Z',
        subscriberCount: 420_000,
        totalViewCount: 12_000_000,
        videoCount: 40,
        uploadsPlaylistId: `UU${channelId.slice(2)}`,
        thumbnail: '',
      },
      summary: computeChannelSummary(rows),
      videos: rows,
    });
  }

  function makePlan(overrides: Partial<EngineExecutionPlan> = {}): EngineExecutionPlan {
    return {
      source: 'external_ai_validated',
      executionSource: 'external_ai_validated',
      rationaleFa: 'پلان ممیزی‌شده برای کیهان‌شناسی',
      approvedRequestId: 'req_v2_disc',
      approvedRoundIndex: 1,
      approvedFingerprint: 'fp_v2_1',
      youtubeSearch: {
        query: 'K2-18b JWST MIRI transmission spectrum',
        order: 'relevance',
        duration: 'medium',
        days: 365,
        count: 20,
        language: 'en',
        region: '',
      },
      opportunityRadar: {
        query: 'K2-18b exoplanet atmosphere debate',
        order: 'viewCount',
        duration: 'medium',
        days: 365,
        count: 20,
        language: 'en',
        region: '',
      },
      pythonScout: {
        enabled: false,
        topic: 'K2-18b JWST spectrum',
        since: 'year',
        length: 'medium',
        sort: 'breakout',
        maxResults: 25,
      },
      channelAnalyzerTargets: ['UCcached1'],
      ...overrides,
    };
  }

  function makeSession(overrides: Partial<ExternalResearchSession> = {}): ExternalResearchSession {
    const snap = buildFourEngineSnapshot({
      topic: 'K2-18b Biosignature Debate',
      youtubeQuery: 'K2-18b JWST MIRI spectrum',
      youtubeVideos: [makeVideo('yt_1', 'K2-18b MIRI Spectrum Analysis')],
      radarQuery: 'K2-18b exoplanet debate',
      radarVideos: [makeVideo('rad_1', 'Why K2-18b Matters')],
      pythonTopic: 'K2-18b',
      pythonResponse: null,
      channelTargets: ['UCcached1'],
      channelAnalyses: [],
      channelErrors: [],
    });

    return {
      topic: 'K2-18b Biosignature Debate',
      resolvedPillar: 'worlds_beyond_earth',
      resolvedNarrativeMode: 'investigation',
      selectedCosyCodes: ['A', 'B', 'D', 'P'],
      roundsCompleted: 1,
      projectFingerprint: 'fp_v2_1',
      researchFingerprint: 'fp_v2_1',
      workflowState: 'ready_for_prompt',
      sufficiencyMet: true,
      sufficiencyStatus: 'sufficient',
      sufficiencyReason: 'OK',
      curationRound: 1,
      packages: [
        {
          stage: 'discovery',
          requestId: 'req_v2_disc',
          roundIndex: 1,
          createdAt: '2026-12-25T10:00:00Z',
          projectFingerprint: 'fp_v2_1',
          researchFingerprint: 'fp_v2_1',
          schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
          packageVersion: '2.0.0',
          byteSize: 1024,
        },
      ],
      imports: [],
      plan: makePlan(),
      researchSnapshot: snap,
      externalSources: [
        {
          title: 'JWST MIRI K2-18b Spectrum',
          url: 'https://arxiv.org/abs/2504.12345',
          publisher: 'arXiv',
          sourceType: 'preprint',
          publishedAt: '2025-04-17',
          snippet: 'Tentative 3-sigma spectral feature at MIRI LRS wavelengths.',
          supportsClaim: 'DMS signal remains tentative',
          caveats: 'Needs additional transit observations to reach 5-sigma.',
          epistemicStatus: 'hypothesis',
          isPreprint: true,
          peerReviewed: false,
          verificationStatus: 'ai_reported_unverified',
        },
      ],
      searchQueries: ['K2-18b JWST MIRI transmission spectrum'],
      counts: {
        youtubeRaw: snap.youtubeSearch.records.length,
        youtubeAccepted: 1,
        radarRaw: snap.opportunityRadar.records.length,
        radarAccepted: 0,
        pythonRaw: 0,
        pythonAccepted: 0,
        channelsRaw: 1,
        channelsAccepted: 1,
        webSources: 1,
        externalSourcesAccepted: 1,
        invalidRefsRejected: 0,
        localRuns: 1,
        cachedRuns: 0,
        failedRuns: 0,
      },
      warnings: [],
      completedAt: '2026-12-25T10:06:00.000Z',
      pendingRecuration: false,
      audit: {
        acceptedVideos: [
          {
            videoId: 'yt_1',
            title: 'K2-18b MIRI Spectrum Analysis',
            url: 'https://www.youtube.com/watch?v=yt_1',
            channel: 'Space Scope',
            tab: 'youtubeSearch',
            reason: 'Core spectroscopic explainer',
          },
        ],
        featuredVideoIds: ['yt_1'],
        acceptedChannels: [
          {
            input: 'UCcached1',
            channelId: 'UCcached1',
            title: 'NASA Goddard',
            subscribers: 1_200_000,
            medianViews: 180_000,
            uploadsPerMonth: 8,
            topOutliers: ['JWST K2-18b MIRI Spectrum'],
            winningTitleWords: ['JWST', 'Spectrum'],
            reason: 'Primary institutional benchmark',
          },
        ],
        rejectedItems: [
          {
            tab: 'opportunityRadar',
            idOrHandle: 'noise_v1',
            label: 'Noise V1',
            reason: 'Clickbait off-topic speculation',
          },
        ],
        webFindings: [],
        factClaims: [
          {
            claim: 'JWST MIRI LRS transmission data show a 3-sigma excess consistent with DMS.',
            epistemicStatus: 'hypothesis',
            evidenceRefs: ['https://arxiv.org/abs/2504.12345'],
            caveats: 'Preprint; independent pipeline re-analysis urged caution.',
          },
        ],
        unresolvedClaimRefsCount: 0,
        crossEngineInsights: ['Round 1 insight: spectroscopy channels outperform clickbait clips.'],
        channelInsights: ['NASA Goddard favors instrument-led cold openings.'],
        titleAndHookSignals: ['Signal vs noise framing beats alien hype.'],
        scienceGaps: ['Need peer-reviewed Hubble WFC3 baseline comparison.'],
        productionResearchNeeds: ['Obtain STScI transmission spectrum diagram for 2D overlay.'],
        candidateAngles: [
          {
            title: 'How 3-Sigma Spectral Bumps Sparked a Biosignature Fight',
            audienceHook: 'A tiny bump at 7 microns almost convinced millions of alien life.',
            promise: 'Shows exact MIRI data bars vs competing CO2/CH4 photochemistry.',
            unfairAdvantage: 'Walks frame-by-frame through independent Bayesian retrievals.',
          },
        ],
        engineCoverage: [
          {
            engineId: 'youtubeSearch',
            receivedCount: 1,
            relevantCount: 1,
            rejectedCount: 0,
            note: '',
          },
          {
            engineId: 'opportunityRadar',
            receivedCount: 1,
            relevantCount: 0,
            rejectedCount: 1,
            note: '',
          },
          {
            engineId: 'pythonScout',
            receivedCount: 0,
            relevantCount: 0,
            rejectedCount: 0,
            note: '',
          },
          {
            engineId: 'channelAnalyzer',
            receivedCount: 0,
            relevantCount: 0,
            rejectedCount: 0,
            note: '',
          },
        ],
        episodeBrief: {
          unfairAdvantageAngle: 'Compare two rival retrieval pipelines step by step.',
          keyPhysicalMechanisms: ['Rayleigh scattering vs cloud deck opacity'],
          commonMisconceptions: ['A 3-sigma hint is not a confirmed biosignature'],
          openQuestions: ['Will Cycle 4 MIRI observations confirm sulfur gases?'],
          recommendedTitles: ['Why the K2-18b Signal Split Astronomers'],
          recommendedHooks: ['Three microns of infrared light started an astrophysical civil war.'],
          seoPrimaryKeywords: ['K2-18b JWST spectrum'],
          disambiguatedSearchQueries: ['K2-18b MIRI retrieval sulfur'],
          persianSummaryFa: 'بررسی دقیق داده‌های طیفی جیمز وب درباره سیاره K2-18b.',
        },
        qualityPassed: true,
        completenessNoteFa: 'ممیزی مرحله اول کامل است.',
        refinementNeeded: false,
      },
      ...overrides,
    };
  }

  const SAMPLE_PROGRESS = {
    engineId: 'youtubeSearch' as const,
    status: 'running' as const,
    messageFa: 'در حال جستجو...',
    completedCount: 0,
    totalCount: 4,
  };

  void test('V2 #1 & #2 & #9 & #10 & #15 & #16 & #17 & #18: Studio keying, targetProjectId capture, gate parity, no tab hijack, stale hash, warning display & RTL-LTR contracts', async () => {
    const [appPromptSrc, studioSrc, cardSrc, librarySrc] = await Promise.all([
      fsPromises.readFile(path.join(REPO_ROOT, 'app/project-prompt.tsx'), 'utf8'),
      fsPromises.readFile(path.join(REPO_ROOT, 'components/scout/ProjectPromptStudio.tsx'), 'utf8'),
      fsPromises.readFile(
        path.join(REPO_ROOT, 'components/scout/ManualResearchPipelineCard.tsx'),
        'utf8',
      ),
      fsPromises.readFile(path.join(REPO_ROOT, 'app/(tabs)/library.tsx'), 'utf8'),
    ]);

    // #1: ProjectPromptStudio must be mounted with key={activeProject.id}
    assert.match(appPromptSrc, /<ProjectPromptStudio\s+key=\{activeProject\.id\}/);

    // #2: Async clipboard / SAF / translate / import handlers capture targetProjectId before awaits
    assert.match(
      studioSrc,
      /const targetProjectId = project\.id;[\s\S]*?Clipboard\.getStringAsync/,
    );
    assert.match(studioSrc, /const targetProjectId = project\.id;[\s\S]*?translateToEnglishOnline/);
    assert.match(cardSrc, /const targetProjectId = projectId;[\s\S]*?pickUtf8TextFile/);

    // #7: library.tsx uses resolveActiveProjectTopicAndBrief
    assert.match(librarySrc, /resolveActiveProjectTopicAndBrief/);

    // #9: ProjectPromptStudio forwards currentFingerprint and hasYouTubeApiKey consistently
    assert.match(studioSrc, /hasYouTubeApiKey:\s*hasYtKey/);
    assert.match(studioSrc, /currentFingerprint:\s*researchFingerprint/);

    // #10: onSaveSession does NOT hijack user out of 'check' preview tab
    assert.equal(studioSrc.includes("cur === 'check' ? 'main' : cur"), false);

    // #15: Stale audit invalidation banner when live script hash changes
    assert.match(studioSrc, /auditedContentHash/);
    assert.match(studioSrc, /currentScriptHash/);
    assert.match(studioSrc, /isExternalScriptAuditStale/);

    // #16: UI ignores stale cosyPairInput when effectiveIncludeCosyVoicePlan is false
    assert.match(
      studioSrc,
      /effectiveIncludeCosyVoicePlan\s*\?\s*cosyPairInput\.trim\(\)\s*:\s*''/,
    );

    // #17: UI renders audit warnings when present
    assert.match(studioSrc, /activeExternalScriptAudit\.warnings\.length\s*>\s*0/);

    // #18: UI adjusts RTL vs LTR style dynamically for audit issue text
    assert.match(studioSrc, /hasPersianScript/);
  });

  void test('V2 #3 & #4 & #5: deleteProject aborts background run without ghost resurrection, cancellation resets token before abort, & LRU caps preserve active projects', async () => {
    const prevSetItem = AsyncStorage.setItem;
    AsyncStorage.setItem = async () => {};
    try {
      const projects: ResearchProject[] = Array.from({ length: 36 }, (_, idx) =>
        makeProject(`proj_lru_${idx}`, `Exoplanet Topic ${idx}`, `Description ${idx}`),
      );
      const targetDel = projects[0];
      const sessions: Record<string, ExternalResearchSession> = {};
      const prefs: Record<string, ProjectStudioPrefs> = {};
      for (let i = 0; i < 36; i++) {
        const pid = `proj_lru_${i}`;
        sessions[pid] = makeSession({
          topic: `Exoplanet Topic ${i}`,
          completedAt: new Date(1_766_000_000_000 + i * 1000).toISOString(),
        });
        prefs[pid] = makePrefs({ updatedAt: 1_766_000_000_000 + i * 1000 });
      }
      for (let j = 0; j < 8; j++) {
        const oid = `orphan_lru_${j}`;
        sessions[oid] = makeSession({
          topic: `Orphan Topic ${j}`,
          completedAt: new Date(1_767_000_000_000 + j * 1000).toISOString(),
        });
      }

      useResearch.setState({
        projects,
        researchSessionsByProject: sessions,
        projectStudioPrefsByProject: prefs,
      });

      // V2 #5: Adding/updating oldest active project respects 40-session cap by evicting orphans before active projects (and pinning written projectId)
      useResearch.getState().setProjectResearchSession(
        targetDel.id,
        makeSession({
          topic: targetDel.name,
          completedAt: new Date(1_765_000_000_000).toISOString(),
        }),
      );
      const afterCapKeys = Object.keys(useResearch.getState().researchSessionsByProject);
      assert.equal(afterCapKeys.length, 40);
      assert.ok(
        afterCapKeys.includes(targetDel.id),
        'Active pinned project session must survive LRU eviction even if oldest',
      );

      // V2 #3 & #4: Start active pipeline task, verify abort order + no ghost resurrection after deleteProject
      let capturedSignal: AbortSignal | undefined;
      let sawActiveInsideAbortListener = true;
      let ghostSessionWriteAttempted = false;

      const runPromise = startPipelineBackgroundTask({
        projectId: targetDel.id,
        initialProgress: SAMPLE_PROGRESS,
        runningSession: makeSession({ topic: targetDel.name }),
        onSaveSession: (next) => {
          if (useResearch.getState().projects.some((p) => p.id === targetDel.id)) {
            useResearch.getState().setProjectResearchSession(targetDel.id, next);
          } else {
            ghostSessionWriteAttempted = true;
          }
        },
        onAbortSession: () => makeSession({ topic: targetDel.name }),
        onFailureSession: () => makeSession({ topic: targetDel.name }),
        execute: async ({ signal }) => {
          capturedSignal = signal;
          signal.addEventListener('abort', () => {
            sawActiveInsideAbortListener = isPipelineRunActive(targetDel.id);
          });
          await new Promise((resolve) => setTimeout(resolve, 25));
          if (!signal.aborted && isPipelineRunActive(targetDel.id)) {
            ghostSessionWriteAttempted = true;
          }
          return {
            nextSession: makeSession({ topic: targetDel.name }),
            noticeMsg: 'done',
          };
        },
      });

      await new Promise((resolve) => setTimeout(resolve, 5));
      assert.equal(isPipelineRunActive(targetDel.id), true);

      // Delete active project while background pipeline is running
      useResearch.getState().deleteProject(targetDel.id);
      await runPromise;

      assert.equal(isPipelineRunActive(targetDel.id), false);
      assert.equal(capturedSignal?.aborted, true);
      assert.equal(
        sawActiveInsideAbortListener,
        false,
        'Run token must clear BEFORE abort listener fires',
      );
      assert.equal(ghostSessionWriteAttempted, false);
      assert.equal(useResearch.getState().researchSessionsByProject[targetDel.id], undefined);
      assert.equal(useResearch.getState().projectStudioPrefsByProject[targetDel.id], undefined);

      cancelPipelineRun('proj_lru_1');
      usePipelineRuntime.getState().resetProjectRuntime('proj_lru_1');
      assert.equal(getPipelineRuntime('proj_lru_1').busy, false);
    } finally {
      AsyncStorage.setItem = prevSetItem;
    }
  });

  void test('V2 #6: Stage B recuration (curationRound: 2) union-merges Round 1 and Round 2 videos, channels, rejectedItems, and signal arrays', () => {
    const round1 = makeSession({ curationRound: 1, pendingRecuration: true });
    const round2: ExternalResearchSession = {
      ...round1,
      curationRound: 2,
      pendingRecuration: false,
      audit: {
        ...round1.audit,
        acceptedVideos: [
          {
            videoId: 'rad_1',
            title: 'Why K2-18b Matters',
            url: 'https://www.youtube.com/watch?v=rad_1',
            channel: 'Space Scope',
            tab: 'opportunityRadar',
            reason: 'Round 2 complementary radar signal',
          },
        ],
        featuredVideoIds: ['rad_1'],
        acceptedChannels: [
          {
            input: 'UCnew2',
            channelId: 'UCnew2',
            title: 'STScI Official',
            subscribers: 450_000,
            medianViews: 95_000,
            uploadsPerMonth: 6,
            topOutliers: ['Webb Atmospheric Retrieval'],
            winningTitleWords: ['Webb', 'Retrieval'],
            reason: 'Round 2 observatory channel',
          },
        ],
        rejectedItems: [
          {
            tab: 'youtubeSearch',
            idOrHandle: 'noise_v2',
            label: 'Noise V2',
            reason: 'Duplicate reupload',
          },
        ],
        crossEngineInsights: ['Round 2 insight: Radar confirms 3x baseline lift.'],
        channelInsights: ['STScI thumbnails avoid yellow clickbait text.'],
        titleAndHookSignals: ['Measured-data hook outperformed mystery hook.'],
        scienceGaps: ['Verify Hubble WFC3 haze cross-section at 1.4 microns.'],
        productionResearchNeeds: ['Download ESA/Webb MIRI graphic with CC BY 4.0 credit.'],
        candidateAngles: [
          {
            title: 'How One Missing Methane Line Changed Everything',
            audienceHook: 'Why early Hubble models predicted water where methane actually hid.',
            promise: 'Full spectroscopic timeline.',
            unfairAdvantage: 'Reconstructs WFC3 vs NIRISS overlap.',
          },
        ],
      },
    };

    const merged = mergeProjectResearchSessions(round1, round2);
    assert.deepEqual(merged.audit.acceptedVideos.map((v) => v.videoId).sort(), ['rad_1', 'yt_1']);
    assert.deepEqual(merged.audit.acceptedChannels.map((c) => c.channelId).sort(), [
      'UCcached1',
      'UCnew2',
    ]);
    assert.equal(merged.audit.rejectedItems.length, 2);
    assert.equal(merged.audit.crossEngineInsights?.length, 2);
    assert.equal(merged.audit.channelInsights?.length, 2);
    assert.equal(merged.audit.titleAndHookSignals?.length, 2);
    assert.equal(merged.audit.scienceGaps?.length, 2);
    assert.equal(merged.audit.productionResearchNeeds?.length, 2);
    assert.equal(merged.audit.candidateAngles?.length, 2);
  });

  void test('V2 #7 & #11: resolveActiveProjectTopicAndBrief respects promptSourceMode, Brain never auto-overrides missing productionLevel, Shorts <=182s, and stale tab cache penalty', () => {
    const project = makeProject(
      'proj_brain_v2',
      'New 2026 JWST Discovery on Europa Plumes',
      'Latest observation preprint on hydrothermal vent salts',
    );
    const abandonedManualPrefs = makePrefs({
      promptSourceMode: 'research',
      manualTopic: 'Quantum Gravity Wormholes',
      manualBrief: 'Old abandoned manual prompt text',
      productionLevel: undefined,
    });

    const resolvedResearch = resolveActiveProjectTopicAndBrief(project, abandonedManualPrefs);
    assert.equal(resolvedResearch.mode, 'research');
    assert.equal(resolvedResearch.topic, project.name);
    assert.equal(resolvedResearch.brief, project.description);

    const resolvedManual = resolveActiveProjectTopicAndBrief(project, {
      ...abandonedManualPrefs,
      promptSourceMode: 'manual',
    });
    assert.equal(resolvedManual.mode, 'manual');
    assert.equal(resolvedManual.topic, 'Quantum Gravity Wormholes');

    assert.equal(getProductionLevelMeta('auto').id, 'standard');
    const freshNow = 1_766_700_000_000;
    const staleTime = freshNow - 96 * 3600 * 1000;

    const freshAssess = assessWorkspaceBrainState({
      project,
      prefs: abandonedManualPrefs,
      currentFingerprint: 'fp_brain_v2',
      nowMs: freshNow,
      tabCaches: {
        lastSearch: {
          query: 'New 2026 JWST Discovery on Europa Plumes',
          options: {
            order: 'relevance',
            duration: 'any',
            days: 365,
            count: 10,
            language: 'en',
          },
          savedAt: freshNow - 60_000,
          items: [
            makeVideo('s1', 'Europa Plume 2026', 'NASA', 'UC1'),
            { ...makeVideo('s2', 'Europa Short 140s', 'NASA', 'UC1'), duration: '2:20' },
            { ...makeVideo('s3', 'Europa Short 175s', 'NASA', 'UC1'), duration: '2:55' },
          ],
        },
      },
    });

    assert.equal(freshAssess.topicDriftDetected, false);
    assert.equal(freshAssess.channelIdentity.productionLevel, 'standard');
    assert.equal(freshAssess.channelIdentity.settingsComplete, false);
    assert.ok(
      freshAssess.channelIdentity.editorialWarningsFa.some((w) => w.includes('شورتس')),
      'Brain must recognize 140s-175s videos as Shorts under YouTube 3-min rule',
    );

    const staleAssess = assessWorkspaceBrainState({
      project,
      prefs: abandonedManualPrefs,
      currentFingerprint: 'fp_brain_v2',
      nowMs: freshNow,
      tabCaches: {
        lastSearch: {
          query: 'New 2026 JWST Discovery on Europa Plumes',
          options: {
            order: 'relevance',
            duration: 'any',
            days: 365,
            count: 10,
            language: 'en',
          },
          savedAt: staleTime,
          items: [makeVideo('s1', 'Europa Plume 2026', 'NASA', 'UC1')],
        },
      },
    });
    assert.ok(
      freshAssess.channelIdentity.editorialFitScore > staleAssess.channelIdentity.editorialFitScore,
      `Fresh tab score (${freshAssess.channelIdentity.editorialFitScore}) must exceed stale-only tab score (${staleAssess.channelIdentity.editorialFitScore})`,
    );
    assert.ok(staleAssess.channelIdentity.editorialWarningsFa.some((w) => w.includes('۴۸ ساعت')));
  });

  void test('V2 #8 & #9: ChannelAnalyzer discovers from existingSnapshot on single-engine retry, skips cached channels when unfetched targets exist, and gate handles empty pythonScout on Android', async () => {
    const existingSnapshot = buildFourEngineSnapshot({
      topic: 'K2-18b',
      youtubeQuery: 'K2-18b',
      youtubeVideos: [
        makeVideo('v_ext_1', 'K2-18b MIRI Spectrum', 'New Astro Lab', 'UCunfetched_new'),
        makeVideo('v_ext_2', 'K2-18b Hubble Archive', 'NASA Goddard', 'UCcached1'),
      ],
      radarQuery: 'K2-18b',
      radarVideos: [],
      pythonTopic: 'K2-18b',
      pythonResponse: null,
      channelTargets: ['UCcached1'],
      channelAnalyses: [makeChannel('UCcached1', 'NASA Goddard')],
      channelErrors: [],
    });

    const analyzedTargets: string[] = [];
    await runFourLocalEnginesFromPlan({
      topic: 'K2-18b',
      plan: makePlan({ channelAnalyzerTargets: [] }),
      youtubeApiKey: 'fake_yt_key_for_test',
      isAndroid: false,
      onlyEngines: ['channelAnalyzer'],
      existingSnapshot,
      deps: {
        runChannelAudit: async (input) => {
          analyzedTargets.push(input);
          return makeChannel(input, 'New Astro Lab');
        },
      },
    });

    assert.ok(
      analyzedTargets.includes('UCunfetched_new'),
      `Expected channelAnalyzer single-engine retry to discover unfetched UCunfetched_new from existingSnapshot; got ${analyzedTargets.join(',')}`,
    );
    assert.equal(
      analyzedTargets.includes('UCcached1'),
      false,
      'Cached channel UCcached1 should be skipped on channelAnalyzer retry when unfetched targets exist',
    );

    const androidEmptySnap = buildFourEngineSnapshot({
      topic: 'K2-18b',
      youtubeQuery: 'K2-18b',
      youtubeVideos: [],
      radarQuery: 'K2-18b',
      radarVideos: [],
      pythonTopic: 'K2-18b',
      pythonResponse: {
        ok: true,
        topic: 'K2-18b',
        rows: [],
        workbookFileName: 'out.xlsx',
        quota: { searchCalls: 0, generalUnits: 0 },
        warnings: [],
        error: null,
      },
      channelTargets: [],
      channelAnalyses: [],
      channelErrors: [],
      youtubeSkippedReason: 'No API key',
      radarSkippedReason: 'No API key',
      channelSkippedReason: 'No API key',
    });
    assert.equal(androidEmptySnap.pythonScout.status, 'empty');
    const gate = evaluateLocalCompletenessGate({
      snapshot: androidEmptySnap,
      isAndroid: true,
      hasYouTubeApiKey: false,
    });
    const pyCheck = gate.checks.find((c) => c.id === 'local_python');
    assert.ok(pyCheck);
    assert.equal(pyCheck.severity, 'warning');
  });

  void test('V2 #12: buildProjectPrompt applies progressive 3-stage budget compaction while preserving V2.1 identity, CosyVoice A-Q, accepted IDs & factClaims', () => {
    const bigVideos = Array.from({ length: 22 }, (_, i) =>
      makeVideo(
        `vid_${i}`,
        `Detailed Spectroscopic Atmospheric Retrieval Observation #${i} `.repeat(3),
      ),
    );
    const bloatedSnap = buildFourEngineSnapshot({
      topic: 'K2-18b Biosignature Debate',
      youtubeQuery: 'K2-18b JWST MIRI spectrum',
      youtubeVideos: bigVideos.slice(0, 12),
      radarQuery: 'K2-18b exoplanet atmosphere debate',
      radarVideos: bigVideos.slice(12),
      pythonTopic: 'K2-18b',
      pythonResponse: null,
      channelTargets: ['UCcached1'],
      channelAnalyses: [makeChannel('UCcached1', 'NASA Goddard')],
      channelErrors: [],
    });

    const session = makeSession({ researchSnapshot: bloatedSnap });
    const bigStories = Array.from({ length: 8 }, (_, idx) => ({
      id: `story_${idx}`,
      title: `Massive Space Telemetry Release #${idx}`,
      source: 'NASA',
      official: true,
      publisher: 'NASA',
      url: `https://www.nasa.gov/mission/story-${idx}`,
      date: 1_766_000_000_000,
      summary: 'Very long peer-reviewed infrared transmission calibration note. '.repeat(25),
      body: 'Full body calibration text about MIRI spectral resolution and noise floor. '.repeat(
        30,
      ),
    }));
    const cachedArticles = Object.fromEntries(
      bigStories.map((s) => [
        s.id,
        {
          title: s.title,
          paragraphs: Array.from({ length: 8 }, (_, pIdx) =>
            `Paragraph ${pIdx} about MIRI detector calibration and methane cross-sections. `.repeat(
              6,
            ),
          ),
          fetchedAt: 1_766_700_000_000,
        },
      ]),
    );

    const built = buildProjectPrompt({
      project: makeProject(),
      stories: bigStories,
      videos: bigVideos,
      annotations: {},
      timestampNotes: {},
      cachedArticles,
      researchSession: session,
      mode: 'long',
      workflow: 'single',
      tone: 'scientific',
    });

    assert.ok(
      built.prompt.length < 56_000,
      `Compacted prompt length (${built.prompt.length}) should stay safely compact below 56k`,
    );
    assert.ok(built.prompt.includes('yt_1'));
    assert.ok(
      built.prompt.includes('DMS signal remains tentative') ||
        built.prompt.includes('3-sigma excess'),
    );
    assert.ok(built.prompt.includes('[COSYVOICE'));
    assert.match(built.prompt, /Output Contract|FINAL OUTPUT|clean_tts_script/i);
  });

  void test('V2 #13 & #14 & #15 & #16 & #17 & #18: Stage B/C packages, script audit risk polarity, hashes, two-file pair guards, warnings & filtered fix prompt', () => {
    const pyRows = Array.from({ length: 75 }, (_, i) => ({
      'Video ID': `py_vid_${i + 1}`,
      Creator: `Channel ${i + 1}`,
      Title: `JWST Mystery ${i + 1}`,
    }));
    const pySnap = buildFourEngineSnapshot({
      topic: 'K2-18b',
      youtubeQuery: 'K2-18b',
      youtubeVideos: [],
      radarQuery: 'K2-18b',
      radarVideos: [],
      pythonTopic: 'K2-18b',
      pythonResponse: {
        ok: true,
        topic: 'K2-18b',
        rows: pyRows,
        workbookFileName: 'py.xlsx',
        quota: { searchCalls: 1, generalUnits: 0 },
        warnings: [],
        error: null,
      },
      channelTargets: [],
      channelAnalyses: [],
      channelErrors: [],
    });
    const baseSess = makeSession({ researchSnapshot: pySnap });
    const fupPkg = buildFollowupRequestPackage({
      projectId: 'proj_v2_a',
      topic: 'K2-18b Biosignature Debate',
      session: baseSess,
      gaps: ['Find Hubble WFC3 baseline paper', 'Check second orbital cycle preprint'],
    });
    assert.ok(fupPkg.content.includes('"pythonRowKeys"'));
    assert.ok(fupPkg.content.includes('"existingIdTotals"'));
    assert.equal(fupPkg.content.includes('py_vid_61'), false);

    const curPkg = buildCurationRequestPackage({
      projectId: 'proj_v2_a',
      topic: 'K2-18b',
      snapshot: pySnap,
      roundIndex: 1,
    });
    assert.equal(curPkg.content.includes('"note": ""'), true);

    const fupImport = validateAndImportFollowupResponse({
      rawText: JSON.stringify({
        packageType: PACKAGE_TYPE_RESPONSE,
        schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
        requestId: fupPkg.metadata.requestId,
        projectFingerprint: fupPkg.metadata.projectFingerprint,
        stage: 'followup',
        roundIndex: fupPkg.metadata.roundIndex,
        rationale: 'Added peer-reviewed Hubble comparison source.',
        gapProgress: [
          { gapId: 'gap_1', status: 'resolved', summary: 'Found ApJ 2019 WFC3 study.' },
          { gapId: 'gap_2', status: '', summary: '' },
        ],
      }),
      expectedRequestId: fupPkg.metadata.requestId,
      expectedProjectFingerprint: fupPkg.metadata.projectFingerprint,
      expectedRoundIndex: fupPkg.metadata.roundIndex,
    });
    assert.equal(fupImport.ok, true, fupImport.errors.join('; '));
    assert.equal(fupImport.data?.gapProgress?.length, 1);

    const pySnapCount = pySnap.pythonScout.records.length;
    const curImport = validateAndImportCurationResponse({
      rawText: JSON.stringify({
        packageType: PACKAGE_TYPE_RESPONSE,
        schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
        requestId: curPkg.metadata.requestId,
        projectFingerprint: curPkg.metadata.projectFingerprint,
        stage: 'curation',
        roundIndex: 1,
        engineCoverage: [
          {
            engineId: 'youtubeSearch',
            receivedCount: 0,
            relevantCount: 0,
            rejectedCount: 0,
            note: '',
          },
          {
            engineId: 'opportunityRadar',
            receivedCount: 0,
            relevantCount: 0,
            rejectedCount: 0,
            note: '',
          },
          {
            engineId: 'pythonScout',
            receivedCount: pySnapCount,
            relevantCount: 0,
            rejectedCount: pySnapCount,
            note: '',
          },
          {
            engineId: 'channelAnalyzer',
            receivedCount: 0,
            relevantCount: 0,
            rejectedCount: 0,
            note: '',
          },
        ],
        selectedRecords: [],
        rejectedRecords: Array.from({ length: pySnapCount }, (_, i) => ({
          engineId: 'pythonScout',
          recordId: `py_row_${i + 1}`,
          reason: 'Low relevance to K2-18b spectrum debate',
        })),
        externalSources: [
          {
            title: 'NASA Webb Release',
            url: 'https://science.nasa.gov/mission/webb/k2-18b/',
            publisher: 'NASA',
            publishedAt: '2023-09-11',
            sourceType: 'institutional',
            snippet: 'Webb detects methane and carbon dioxide.',
            supportsClaim: 'Methane and CO2 detected.',
            caveats: 'DMS detection tentative.',
            epistemicStatus: 'measured',
            isPreprint: false,
            peerReviewed: false,
          },
        ],
        factClaims: [
          {
            claim: 'Webb observed methane and carbon dioxide in K2-18b.',
            epistemicStatus: 'measured',
            evidenceRefs: ['https://science.nasa.gov/mission/webb/k2-18b/'],
          },
        ],
        qualityPassed: true,
        refinementNeeded: true,
      }),
      expectedRequestId: curPkg.metadata.requestId,
      expectedProjectFingerprint: curPkg.metadata.projectFingerprint,
      snapshot: pySnap,
    });
    assert.equal(curImport.ok, true, curImport.errors.join('; '));
    assert.equal(curImport.audit?.refinementNeeded, false);

    const insA = getCosyVoiceInstruction('A').enInstruction;
    const sampleCosy = [
      '[00:00–00:10] [COSYVOICE A — Opening Hook]',
      `Instruction: ${insA}`,
      'Text to synthesize: Infrared light bent through an alien sky.',
    ].join('\n');
    const bothCosy = resolveTwoFileAuditPair(sampleCosy, sampleCosy);
    assert.equal(bothCosy.pairIssueKind, 'both_cosy');
    assert.ok(bothCosy.pairErrorFa);

    const dupClean = resolveTwoFileAuditPair(
      'Infrared light bent through an alien sky.',
      'Infrared light bent through an alien sky.',
    );
    assert.equal(dupClean.pairIssueKind, 'identical_duplicate');
    assert.ok(dupClean.pairErrorFa);

    const brokenBox2 = resolveTwoFileAuditPair(
      'Infrared light bent through an alien sky.',
      'Plain text with missing Instruction headers.',
    );
    assert.equal(brokenBox2.pairIssueKind, 'missing_cosy_headers_in_box2');
    assert.equal(brokenBox2.hasBothFiles, true);

    const hash1 = computeScriptContentHash('Infrared light bent through an alien sky.', sampleCosy);
    const hash2 = computeScriptContentHash(
      'Infrared light bent through an alien ocean.',
      sampleCosy,
    );
    assert.notEqual(hash1, hash2);

    const saPkg = buildScriptAuditRequestPackage({
      projectId: 'proj_v2_a',
      topic: 'K2-18b Biosignature Debate',
      scriptText: 'Infrared light bent through an alien sky.',
      cleanScriptText: 'Infrared light bent through an alien sky.',
      cosyVoiceScriptText: sampleCosy,
      scriptVariant: 'both',
    });
    assert.equal(saPkg.metadata.scriptContentHash, hash1);
    assert.ok(saPkg.content.includes(hash1));

    const saValidLowRiskNum = validateAndImportScriptAuditResponse({
      rawText: JSON.stringify({
        packageType: PACKAGE_TYPE_RESPONSE,
        schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
        requestId: saPkg.metadata.requestId,
        projectFingerprint: saPkg.metadata.projectFingerprint,
        auditedContentHash: hash1,
        stage: 'script_audit',
        overallScore: 95,
        humanScore: 94,
        rhythmScore: 92,
        epistemicScore: 96,
        ttsScore: 95,
        policyRiskScore: 42,
        detectionRiskScore: 45,
        parityScore: 100,
        livePolicyChecks: ['Checked latest YPP Inauthentic Content policy'],
        dimensionScores: {},
        summary: 'Strong human script; creator used borderline legacy policyRisk scale.',
        issues: [
          {
            id: 'iss_en_1',
            severity: 'warning',
            category: 'rhythm',
            title: 'Tighten cold open transition',
            detail: 'Cut two filler syllables after the MIRI measurement.',
            lineOrSegment: 'Section 1 / Line 2',
            suggestedFix: 'Start sentence with NIRISS.',
          },
        ],
        fixPromptEn: 'Polish transition after NIRISS mention.',
      }),
      expectedRequestId: saPkg.metadata.requestId,
      expectedProjectFingerprint: saPkg.metadata.projectFingerprint,
    });
    assert.equal(saValidLowRiskNum.ok, true, saValidLowRiskNum.errors.join('; '));
    assert.ok(saValidLowRiskNum.warnings.some((w) => w.includes('policyRiskScore=42')));
    assert.ok(saValidLowRiskNum.warnings.some((w) => w.includes('۱۲ بُعد')));
    assert.equal(saValidLowRiskNum.result?.auditedContentHash, hash1);
    assert.equal(saValidLowRiskNum.result?.issues[0]?.titleEn, 'Tighten cold open transition');

    const saAmbiguousExtreme = validateAndImportScriptAuditResponse({
      rawText: JSON.stringify({
        packageType: PACKAGE_TYPE_RESPONSE,
        schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
        requestId: saPkg.metadata.requestId,
        projectFingerprint: saPkg.metadata.projectFingerprint,
        auditedContentHash: hash1,
        stage: 'script_audit',
        overallScore: 95,
        humanScore: 94,
        rhythmScore: 92,
        epistemicScore: 96,
        ttsScore: 95,
        policyRiskScore: 5,
        parityScore: 100,
        livePolicyChecks: ['Checked latest YPP Inauthentic Content policy'],
        summary: 'Extreme inverted legacy policyRiskScore must fail validation.',
        issues: [],
      }),
      expectedRequestId: saPkg.metadata.requestId,
      expectedProjectFingerprint: saPkg.metadata.projectFingerprint,
    });
    assert.equal(saAmbiguousExtreme.ok, false);
    assert.ok(saAmbiguousExtreme.errors.some((e) => e.includes('policyRiskScore=5')));

    const saContradiction = validateAndImportScriptAuditResponse({
      rawText: JSON.stringify({
        packageType: PACKAGE_TYPE_RESPONSE,
        schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
        requestId: saPkg.metadata.requestId,
        projectFingerprint: saPkg.metadata.projectFingerprint,
        stage: 'script_audit',
        overallScore: 95,
        humanScore: 94,
        rhythmScore: 92,
        epistemicScore: 96,
        ttsScore: 95,
        policyRiskScore: 5,
        summary: 'Fake high score despite critical issue.',
        issues: [
          {
            id: 'crit_1',
            severity: 'critical',
            category: 'epistemic',
            title: 'False confirmation claim',
            detail: 'Claims alien life proven.',
            suggestedFix: 'Revert to tentative.',
          },
        ],
        fixPromptEn: 'Fix alien claim.',
      }),
      expectedRequestId: saPkg.metadata.requestId,
      expectedProjectFingerprint: saPkg.metadata.projectFingerprint,
    });
    assert.equal(saContradiction.ok, false);

    const resObj = saValidLowRiskNum.result;
    assert.ok(resObj && resObj.issues[0]);
    resObj.issues[0].decision = 'accepted';
    const fixWithScripts = buildFilteredExternalFixPrompt(resObj, {
      cleanScriptText: 'Infrared light bent through an alien sky.',
      cosyVoiceScriptText: sampleCosy,
    });
    assert.ok(fixWithScripts.includes('ATTACHED ACTIVE SCRIPT FILES TO REWRITE'));
    assert.ok(fixWithScripts.includes('Infrared light bent through an alien sky.'));
    assert.ok(fixWithScripts.includes('[COSYVOICE A'));
  });

  void test('E2E Red-Team Creator Workflow: Stage A -> 4 engines -> Stage B -> Brain -> Prompt -> Two-File Parity -> External Audit & Rewrite Hash Lock', () => {
    const project = makeProject(
      'proj_e2e_v2',
      'New 2026 JWST Discovery on TRAPPIST-1e',
      'Latest transmission spectrum preprint examining carbonate hazes',
    );
    const prefs = makePrefs({
      promptSourceMode: 'research',
      manualTopic: 'Stale Manual Topic Ignored',
      productionLevel: 'discovery_update',
    });

    // 1. Stage A Discovery Request & Import
    const discPkg = buildDiscoveryRequestPackage({
      projectId: project.id,
      topic: project.name,
      brief: project.description,
      prefs,
      useResearchIdentityFingerprint: true,
    });
    const researchFp = computeResearchIdentityFingerprintFromPrefs({
      projectId: project.id,
      topic: project.name,
      brief: project.description,
      prefs,
    });
    assert.equal(discPkg.metadata.projectFingerprint, researchFp);

    const discRes = validateAndImportDiscoveryResponse({
      topic: project.name,
      rawText: JSON.stringify({
        packageType: PACKAGE_TYPE_RESPONSE,
        schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
        requestId: discPkg.metadata.requestId,
        projectFingerprint: researchFp,
        stage: 'discovery',
        roundIndex: 1,
        rationale: 'Target TRAPPIST-1e NIRSpec PRISM retrievals.',
        youtubeSearch: {
          query: 'TRAPPIST-1e JWST NIRSpec spectrum',
          order: 'relevance',
          duration: 'medium',
          days: 365,
          count: 20,
          language: 'en',
          region: '',
        },
        opportunityRadar: {
          query: 'TRAPPIST-1e atmosphere update 2026',
          order: 'viewCount',
          duration: 'medium',
          days: 365,
          count: 20,
          language: 'en',
          region: '',
        },
        pythonScout: {
          enabled: false,
          topic: 'TRAPPIST-1e spectrum',
          since: 'year',
          length: 'medium',
          sort: 'breakout',
          maxResults: 20,
        },
        channelAnalyzerTargets: ['UCnasa_webb'],
      }),
      expectedRequestId: discPkg.metadata.requestId,
      expectedProjectFingerprint: researchFp,
      expectedRoundIndex: 1,
    });
    assert.equal(discRes.ok, true, discRes.errors.join('; '));

    // 2. Four-engine snapshot + Stage B Curation
    const radarVideosE2e = [makeVideo('tr_rad_1', 'Why TRAPPIST-1e Is Harder Than K2-18b')];
    const snap = buildFourEngineSnapshot({
      topic: project.name,
      youtubeQuery: discRes.plan!.youtubeSearch.query,
      youtubeVideos: [makeVideo('tr_yt_1', 'TRAPPIST-1e NIRSpec Retrieval Breakdown')],
      radarQuery: discRes.plan!.opportunityRadar.query,
      radarVideos: radarVideosE2e,
      radarAnalysis: analyzeOpportunityVideos(radarVideosE2e, Date.parse('2026-12-25T10:00:00Z')),
      pythonTopic: 'TRAPPIST-1e',
      pythonResponse: null,
      channelTargets: ['UCnasa_webb'],
      channelAnalyses: [makeChannel('UCnasa_webb', 'Webb Mission Team')],
      channelErrors: [],
    });

    const curPkg = buildCurationRequestPackage({
      projectId: project.id,
      topic: project.name,
      brief: project.description,
      prefs,
      snapshot: snap,
      plan: discRes.plan,
      roundIndex: 1,
      useResearchIdentityFingerprint: true,
    });
    const curRes = validateAndImportCurationResponse({
      rawText: JSON.stringify({
        packageType: PACKAGE_TYPE_RESPONSE,
        schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
        requestId: curPkg.metadata.requestId,
        projectFingerprint: curPkg.metadata.projectFingerprint,
        stage: 'curation',
        roundIndex: 1,
        engineCoverage: [
          {
            engineId: 'youtubeSearch',
            receivedCount: 1,
            relevantCount: 1,
            rejectedCount: 0,
            note: '',
          },
          {
            engineId: 'opportunityRadar',
            receivedCount: 1,
            relevantCount: 1,
            rejectedCount: 0,
            note: '',
          },
          {
            engineId: 'pythonScout',
            receivedCount: 0,
            relevantCount: 0,
            rejectedCount: 0,
            note: '',
          },
          {
            engineId: 'channelAnalyzer',
            receivedCount: 1,
            relevantCount: 1,
            rejectedCount: 0,
            note: '',
          },
        ],
        selectedRecords: [
          {
            engineId: 'youtubeSearch',
            recordId: 'tr_yt_1',
            role: 'benchmark',
            reason: 'Strong telemetry visuals',
          },
          {
            engineId: 'opportunityRadar',
            recordId: 'tr_rad_1',
            role: 'breakout',
            reason: 'Clear comparative hook',
          },
          {
            engineId: 'channelAnalyzer',
            recordId: 'UCnasa_webb',
            role: 'channel_reference',
            reason: 'Observatory baseline',
          },
        ],
        rejectedRecords: [],
        externalSources: [
          {
            title: 'JWST NIRSpec TRAPPIST-1e Cycle 3 Retrieval',
            url: 'https://arxiv.org/abs/2601.00042',
            publisher: 'arXiv',
            publishedAt: '2026-01-12',
            sourceType: 'preprint',
            snippet: 'Stellar contamination models dominate low-order spectral slopes.',
            supportsClaim: 'Unspotted photosphere models cannot be assumed cleanly.',
            caveats: 'Preprint awaiting independent referee confirmation.',
            epistemicStatus: 'hypothesis',
            isPreprint: true,
            peerReviewed: false,
          },
        ],
        factClaims: [
          {
            claim:
              'Stellar activity spots mimic secondary atmosphere slopes in TRAPPIST-1e transits.',
            epistemicStatus: 'hypothesis',
            evidenceRefs: ['https://arxiv.org/abs/2601.00042'],
            caveats: 'Model-dependent; requires multi-epoch transit stacking.',
          },
        ],
        qualityPassed: true,
        refinementNeeded: true,
      }),
      expectedRequestId: curPkg.metadata.requestId,
      expectedProjectFingerprint: curPkg.metadata.projectFingerprint,
      snapshot: snap,
    });
    assert.equal(curRes.ok, true, curRes.errors.join('; '));
    assert.equal(curRes.audit?.refinementNeeded, false);

    const session = makeSession({
      topic: project.name,
      projectFingerprint: researchFp,
      researchFingerprint: researchFp,
      plan: discRes.plan!,
      researchSnapshot: snap,
      externalSources: curRes.externalSources,
      audit: curRes.audit,
    });

    // 3. Brain assessment & Prompt Synthesis
    const brain = assessWorkspaceBrainState({
      project,
      prefs,
      session,
      currentFingerprint: researchFp,
    });
    assert.equal(brain.channelIdentity.productionLevel, 'discovery_update');
    const promptBuilt = buildProjectPrompt({
      project,
      stories: [],
      videos: [],
      annotations: {},
      timestampNotes: {},
      researchSession: session,
      currentFingerprint: researchFp,
      mode: 'long',
      workflow: 'single',
      tone: 'scientific',
    });
    assert.ok(promptBuilt.prompt.length < 56_000);
    assert.ok(promptBuilt.prompt.includes('tr_yt_1'));

    // 4. Two-file pair -> Audit -> Hash Lock -> Re-edit Invalidation
    const insA = getCosyVoiceInstruction('A').enInstruction;
    const v1Clean =
      "TRAPPIST-1e's star flickers harder than anyone expected. That stellar noise hides tiny planetary signals.";
    const v1Cosy = [
      '[00:00–00:12] [COSYVOICE A — Opening Hook]',
      `Instruction: ${insA}`,
      `Text to synthesize: ${v1Clean}`,
    ].join('\n');

    const pair = resolveTwoFileAuditPair(v1Clean, v1Cosy);
    assert.equal(pair.hasBothFiles, true);
    assert.equal(pair.pairErrorFa, undefined);

    const hashV1 = computeScriptContentHash(pair.cleanScriptText, pair.cosyVoiceScriptText);
    const auditPkg = buildScriptAuditRequestPackage({
      projectId: project.id,
      topic: project.name,
      scriptText: pair.cleanScriptText,
      cleanScriptText: pair.cleanScriptText,
      cosyVoiceScriptText: pair.cosyVoiceScriptText,
      scriptVariant: 'both',
      prefs,
    });
    assert.equal(auditPkg.metadata.scriptContentHash, hashV1);

    const importedAudit = validateAndImportScriptAuditResponse({
      rawText: JSON.stringify({
        packageType: PACKAGE_TYPE_RESPONSE,
        schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
        requestId: auditPkg.metadata.requestId,
        projectFingerprint: auditPkg.metadata.projectFingerprint,
        auditedContentHash: hashV1,
        stage: 'script_audit',
        overallScore: 93,
        humanScore: 92,
        rhythmScore: 90,
        epistemicScore: 96,
        ttsScore: 94,
        policySafetyScore: 98,
        humanAuthenticityScore: 91,
        parityScore: 100,
        livePolicyChecks: ['Checked latest YPP Inauthentic Content policy'],
        summary: 'High quality draft.',
        issues: [],
        fixPromptEn: '',
      }),
      expectedRequestId: auditPkg.metadata.requestId,
      expectedProjectFingerprint: auditPkg.metadata.projectFingerprint,
    });
    assert.equal(importedAudit.ok, true, importedAudit.errors.join('; '));
    assert.equal(importedAudit.result?.policyRiskScore, 98);
    assert.equal(importedAudit.result?.detectionRiskScore, 91);

    // Editing script to v2 immediately invalidates v1 hash match
    const hashV2 = computeScriptContentHash(`${v1Clean} Webb measured three transits.`, v1Cosy);
    assert.notEqual(importedAudit.result?.auditedContentHash, hashV2);
  });
})();

// --- Research Suite C ---
(() => {
  function makeProject(overrides: Partial<ResearchProject> = {}): ResearchProject {
    return {
      id: 'proj_v3_v4',
      name: 'Challenger 1986 Launch Failure',
      description: 'Engineering timeline of the Challenger O-ring seal failure.',
      createdAt: 1000,
      updatedAt: 1000,
      storyIds: [],
      videoIds: [],
      ...overrides,
    };
  }

  function makePrefs(overrides: Partial<ProjectStudioPrefs> = {}): ProjectStudioPrefs {
    return {
      updatedAt: 1000,
      mode: 'short',
      shortLength: '30-45s',
      longLength: '12-15m',
      tone: 'scientific',
      audienceDepth: 'deep',
      productionLevel: 'standard',
      workflow: 'single',
      promptSourceMode: 'manual',
      manualTopic: 'Challenger 1986 Launch Failure',
      manualBrief: 'Explain the O-ring cold-weather failure with factual reverence.',
      ...overrides,
    };
  }

  void test('V3 #2 & #6: single-file hash ignores empty secondary file and rejects already-combined primary pair', () => {
    const combinedText = [
      OUTPUT_DELIMITERS.cleanScriptStart,
      'Light bends across the lens in a quiet arc.',
      OUTPUT_DELIMITERS.cleanScriptEnd,
      OUTPUT_DELIMITERS.cosyTimedScriptStart,
      '[00:00–00:05] A (Hook)',
      'Light bends across the lens in a quiet arc.',
      OUTPUT_DELIMITERS.cosyTimedScriptEnd,
    ].join('\n');

    const pairError = resolveTwoFileAuditPair(
      combinedText,
      '[00:00–00:05] A (Hook)\nSecond script pasted separately.',
    );
    assert.equal(pairError.pairIssueKind, 'primary_already_combined');
    assert.ok(pairError.pairErrorFa && pairError.pairErrorFa.length > 0);

    const singleOnly = 'Light bends across the lens in a quiet arc.';
    assert.equal(
      computeScriptContentHash(singleOnly, ''),
      computeScriptContentHash(singleOnly, '   '),
    );
    assert.notEqual(
      computeScriptContentHash(singleOnly, ''),
      computeScriptContentHash(singleOnly, 'Separate cosy file.'),
    );
  });

  void test('V3 #3: stale external fix prompt prepends warning and omits mismatched draft files', () => {
    const fix = buildFilteredExternalFixPrompt(
      {
        requestId: 'req_stale_1',
        projectFingerprint: 'fp_stale_1',
        overallScore: 72,
        humanScore: 70,
        rhythmScore: 72,
        epistemicScore: 75,
        ttsScore: 71,
        summaryFa: 'Draft needs rhythm polish.',
        verdictLabelFa: 'Needs revision',
        issues: [
          {
            id: 'iss_1',
            severity: 'warning',
            category: 'rhythm',
            titleFa: 'Shorten opener',
            titleEn: 'Shorten opener',
            detailFa: 'Trim 3 words.',
            detailEn: 'Trim 3 words.',
            decision: 'accepted',
          },
        ],
        fixPromptEn: 'Trim three words from line one.',
        importedAt: new Date(1000).toISOString(),
      },
      {
        cleanScriptText: 'STALE_DRAFT_SHOULD_NOT_BE_ATTACHED',
        cosyVoiceScriptText: 'STALE_COSY_SHOULD_NOT_BE_ATTACHED',
      },
      { isStale: true },
    );

    assert.match(fix, /STALE AUDIT MISMATCH WARNING/);
    assert.equal(fix.includes('STALE_DRAFT_SHOULD_NOT_BE_ATTACHED'), false);
    assert.equal(fix.includes('STALE_COSY_SHOULD_NOT_BE_ATTACHED'), false);
  });

  void test('V3 #5, #12 & V4 #2: project prompt strips non-English prior titles from English prompt and Phase 1 parser enforces strict CosyVoice opening codes', () => {
    const built = buildProjectPrompt({
      project: makeProject(),
      stories: [],
      videos: [],
      annotations: {},
      timestampNotes: {},
      mode: 'long',
      tone: 'scientific',
      hasYouTubeApiKey: false,
      previousEpisodeTitles: ['راز کیهان فارسی', 'Why JWST Saw Methane on K2-18b'],
    });

    assert.equal(built.prompt.includes('راز کیهان فارسی'), false);
    assert.ok(built.prompt.includes('Why JWST Saw Methane on K2-18b'));

    const parsedOptions = parsePhase1PackagingResponse(
      [
        'Option 1:',
        'Title: Why the O-Ring Failed in Freezing Air',
        'Thumbnail text: TOO COLD',
        'Thumbnail visual: Frost clinging to the booster joint.',
        'Opening hook: Seven minutes before ignition, the rubber stopped bending.',
        'Opening code: I recommend opening straight with the cold night launch frame.',
        '',
        'Pick 2:',
        'Title: The Frozen Seal Nobody Stopped',
        'Opening code: COSYVOICE [C]',
        '',
        'Idea 3:',
        'Title: A Steady Count to Zero',
        'Opening code: A steady drift toward the launch tower.',
      ].join('\n'),
    );

    assert.equal(parsedOptions.length, 3);
    assert.notEqual(parsedOptions[0]?.openingCode, '[COSYVOICE I]');
    assert.equal(parsedOptions[1]?.openingCode, '[COSYVOICE C]');
    assert.notEqual(parsedOptions[2]?.openingCode, '[COSYVOICE A]');
  });

  void test('V3 #8: mergeGapProgress merges by case-insensitive gapId preserving older unresolved items', () => {
    const merged = mergeGapProgress(
      [
        { gapId: 'GAP_1', status: 'partial', summary: 'old' },
        { gapId: 'gap_2', status: 'blocked', summary: 'keep' },
      ],
      [{ gapId: 'gap_1', status: 'resolved', summary: 'new' }],
    );

    assert.equal(merged.length, 2);
    const g1 = merged.find((g) => g.gapId.toLowerCase() === 'gap_1');
    const g2 = merged.find((g) => g.gapId.toLowerCase() === 'gap_2');
    assert.equal(g1?.status, 'resolved');
    assert.equal(g1?.summary, 'new');
    assert.equal(g2?.summary, 'keep');
  });

  void test('V3 #9 & V4 #4: script audit import prefers safety/authenticity fields, flags contradictions, and warns on empty fixPromptEn', () => {
    const res = validateAndImportScriptAuditResponse({
      rawText: JSON.stringify({
        packageType: PACKAGE_TYPE_RESPONSE,
        schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
        requestId: 'req_v3_9',
        projectFingerprint: 'fp_v3_9',
        stage: 'script_audit',
        overallScore: 86,
        humanScore: 88,
        rhythmScore: 85,
        epistemicScore: 90,
        ttsScore: 88,
        policySafetyScore: 92,
        policyRiskScore: 10,
        humanAuthenticityScore: 85,
        detectionRiskScore: 12,
        parityScore: 95,
        dimensionScores: {
          hook_strength: 90,
          retention_arc: 30,
        },
        summary: '',
        summaryFa: 'خلاصه فارسی بررسی',
        issues: [
          {
            id: 'iss_warn_1',
            severity: 'warning',
            category: 'rhythm',
            title: '   ',
            titleFa: 'عنوان فارسی هشدار',
            detail: '  ',
            detailFa: 'جزئیات فارسی هشدار',
          },
        ],
        fixPromptEn: '',
      }),
      expectedRequestId: 'req_v3_9',
      expectedProjectFingerprint: 'fp_v3_9',
    });

    assert.equal(res.ok, true, res.errors.join('; '));
    assert.equal(res.result?.policyRiskScore, 92);
    assert.equal(res.result?.detectionRiskScore, 85);
    assert.equal(res.result?.issues[0]?.titleFa, 'عنوان فارسی هشدار');
    assert.equal(res.result?.issues[0]?.detailFa, 'جزئیات فارسی هشدار');
    assert.ok(res.warnings.some((w) => w.includes('policySafetyScore')));
    assert.ok(res.warnings.some((w) => w.includes('humanAuthenticityScore')));
    assert.ok(res.warnings.some((w) => w.includes('fixPromptEn خالی است')));
  });

  void test('V3 #11 & V4 #1, #3: Stage D package resolves auto productionLevel, formats short word budget, tags Persian sources, and checks tragedy/ESA guardrails', () => {
    const pkg = buildScriptAuditRequestPackage({
      projectId: 'proj_v3_11',
      topic: 'Challenger 1986 Launch Failure',
      brief: 'Reverent tribute to the crew and technical O-ring cause with Webb comparison.',
      scriptText: 'Seven astronauts stepped onto the launchpad on January 28, 1986.',
      cleanScriptText: 'Seven astronauts stepped onto the launchpad on January 28, 1986.',
      scriptVariant: 'clean_tts',
      prefs: makePrefs({ shortLength: '30-45s', productionLevel: 'standard' }),
      resolvedProductionLevel: 'signature',
      factClaims: [
        {
          claim: 'اورینگ‌ها در دمای سرد انعطاف خود را از دست دادند.',
          epistemicStatus: 'measured',
        },
      ],
      keyFacts: ['ESA/Webb CC BY 4.0 comparison frame'],
    });

    assert.ok(pkg.content.includes('signature'));
    assert.match(pkg.content, /30-45s/);
    assert.match(pkg.content, /Non-English source text/);
    assert.match(pkg.content, /zero wit|\[laughter\]/i);
    assert.match(pkg.content, /CC BY 4\.0/i);
  });

  void test('V3 #10 & #16: semantic profile key avoids collision and TIMELY_DISCOVERY_RE is canonical', () => {
    const p1 = buildTopicSemanticProfile('Solar Flare', 'Brief A');
    const p2 = buildTopicSemanticProfile('Solar FlareB', 'rief A');
    assert.notEqual(p1.englishTopicSeed, p2.englishTopicSeed);

    assert.equal(TIMELY_DISCOVERY_RE.test('New JWST discovery announced in 2026'), true);
  });

  void test('Hardening Pass: EHT/NSO institutional domains, outlier-preserving Stage B compaction, null-safety, and hashtag limit wording', () => {
    // 1. EHT and NSO classified as verified institutional observatories (press /news/ not peer-reviewed)
    const ehtHome = classifyScientificWebSource({
      url: 'https://eventhorizontelescope.org/science',
      sourceType: 'institutional',
    });
    assert.equal(ehtHome.isInstitutional, true);
    assert.equal(ehtHome.normalizedSourceType, 'institutional');

    const ehtPress = classifyScientificWebSource({
      url: 'https://eventhorizontelescope.org/news/m87-polarization-update',
      sourceType: 'institutional',
      peerReviewed: true,
    });
    assert.equal(ehtPress.isInstitutional, true);
    assert.equal(ehtPress.isInstitutionalPressRelease, true);
    assert.equal(ehtPress.peerReviewed, false);

    const nsoPage = classifyScientificWebSource({
      url: 'https://nso.edu/telescopes/inouye-solar-telescope/',
      sourceType: 'institutional',
    });
    assert.equal(nsoPage.isInstitutional, true);
    assert.equal(nsoPage.normalizedSourceType, 'institutional');

    // 2. Mega 10x200 Stage B compaction preserves 100% of topOutliers + breakouts and discloses omissions
    const nowIso = new Date().toISOString();
    const megaChannels: FourEngineResearchSnapshot['channelAnalyzer']['channels'] = Array.from(
      { length: 10 },
      (_, cIdx) => {
        const videos = Array.from({ length: 200 }, (__, vIdx) => {
          const isLateOutlier = vIdx === 185;
          return {
            videoId: `ch${cIdx}_v${vIdx}`,
            title: isLateOutlier
              ? `Massive Breakout Discovery ${cIdx}`
              : `Space Upload ${cIdx} #${vIdx}`,
            publishedAt: new Date(Date.now() - vIdx * 86_400_000).toISOString(),
            durationSeconds: 720,
            viewCount: isLateOutlier ? 2_500_000 : 12_000 + vIdx * 10,
            viewsPerDay: isLateOutlier ? 12_000 : 120,
            outlierRatio: isLateOutlier ? 14.5 : 0.85,
            contentType: 'Long' as const,
          };
        });
        return {
          channelId: `UCmega000000000000000${cIdx}`,
          title: `Mega Space ${cIdx}`,
          subscriberCount: 500_000,
          medianViews: 15_000,
          meanViews: 28_000,
          uploadsPerMonth: 6,
          sampleSize: 200,
          sampleConfidence: 'high',
          winningTitleWords: ['black', 'hole'],
          titlePatterns: ['curiosity_question'],
          topOutliers: [
            {
              videoId: `ch${cIdx}_v185`,
              title: `Massive Breakout Discovery ${cIdx}`,
              url: `https://www.youtube.com/watch?v=ch${cIdx}_v185`,
              views: 2_500_000,
              likes: 120_000,
              comments: 5_000,
              viewsPerDay: 12_000,
              outlierScore: 14.5,
              peerOutlierScore: 12.1,
              momentumScore: 88,
              band: 'viral',
              publishedAt: videos[185].publishedAt,
            },
          ],
          analyzedVideos: videos,
          bestTimes: [],
          retrievedAt: nowIso,
        };
      },
    );

    const megaSnap: FourEngineResearchSnapshot = {
      collectedAt: nowIso,
      freshness: 'live',
      youtubeSearch: {
        status: 'ok',
        query: 'black hole',
        options: { order: 'relevance', duration: 'medium', days: 0, count: 5, language: 'en' },
        retrievedAt: nowIso,
        fromCache: false,
        totalAvailable: 0,
        includedCount: 0,
        omittedCount: 0,
        records: [],
      },
      opportunityRadar: {
        status: 'ok',
        query: 'black hole',
        methodology: 'median-baseline',
        medianViews: null,
        medianViewsPerDay: null,
        retrievedAt: nowIso,
        fromCache: false,
        totalAvailable: 0,
        includedCount: 0,
        omittedCount: 0,
        records: [],
      },
      pythonScout: {
        status: 'unavailable',
        topic: 'black hole',
        ok: false,
        retrievedAt: nowIso,
        fromCache: false,
        totalAvailable: 0,
        includedCount: 0,
        omittedCount: 0,
        records: [],
        columns: [],
        warnings: [],
      },
      channelAnalyzer: {
        status: 'ok',
        targetIds: [],
        retrievedAt: nowIso,
        fromCache: false,
        totalAvailable: 10,
        includedCount: 10,
        omittedCount: 0,
        errors: [],
        channels: megaChannels,
      },
    };

    const rawBytes = JSON.stringify(megaSnap).length;
    const compactText = formatFourEngineSnapshotForExternalAi(megaSnap);
    assert.ok(
      compactText.length < rawBytes * 0.35,
      `Expected strong compaction, got ${compactText.length} vs ${rawBytes}`,
    );
    // Raw in-memory snapshot stays completely intact (200 rows per channel)
    assert.equal(megaSnap.channelAnalyzer.channels[0].analyzedVideos?.length, 200);
    const parsedCompactUnknown: unknown = JSON.parse(compactText);
    assert.ok(
      parsedCompactUnknown &&
        typeof parsedCompactUnknown === 'object' &&
        'engine4_channelAnalyzer' in parsedCompactUnknown,
    );
    const eng4 = parsedCompactUnknown.engine4_channelAnalyzer;
    assert.ok(
      eng4 && typeof eng4 === 'object' && 'channels' in eng4 && Array.isArray(eng4.channels),
    );
    const ch0: unknown = eng4.channels[0];
    assert.ok(ch0 && typeof ch0 === 'object');
    assert.equal('analyzedVideosTotalCount' in ch0 ? ch0.analyzedVideosTotalCount : undefined, 200);
    assert.equal(
      'analyzedVideosOmittedCount' in ch0 ? ch0.analyzedVideosOmittedCount : undefined,
      200 - MAX_EXTERNAL_AI_ANALYZED_VIDEOS_PER_CHANNEL,
    );
    const compactRows =
      'analyzedVideosCompact' in ch0 && Array.isArray(ch0.analyzedVideosCompact)
        ? ch0.analyzedVideosCompact
        : [];
    assert.ok(compactRows.some((row) => Array.isArray(row) && row[0] === 'ch0_v185'));

    const stageBPkg = buildCurationRequestPackage({
      projectId: 'proj_mega',
      topic: 'Supermassive Black Holes',
      brief: 'Evidence-backed investigation of M87* and Sgr A*.',
      prefs: makePrefs(),
      snapshot: megaSnap,
      roundIndex: 1,
    });
    assert.match(stageBPkg.content, /analyzedVideosOmittedCount/);
    assert.match(stageBPkg.content, /smartly compacted keeping 100% of topOutliers/);

    // 3. Null-safety on missing URLs in curation/followup validation and missing arrays in Phase 1 prompt
    const malformedRecord: FourEngineResearchSnapshot['youtubeSearch']['records'][number] = {
      videoId: 'no_url_1',
      title: 'M87 Test',
      url: '',
      channel: 'Astro',
      channelId: 'UCtest1',
      views: null,
      likes: null,
      comments: null,
      subscribers: null,
      publishedAt: nowIso,
      duration: '10:00',
      relevanceRank: 1,
      query: 'm87',
      retrievedAt: nowIso,
    };
    Reflect.deleteProperty(malformedRecord, 'url');
    const malformedChannel: FourEngineResearchSnapshot['channelAnalyzer']['channels'][number] = {
      channelId: 'UCnooutliers',
      title: 'Minimal Channel',
      subscriberCount: null,
      medianViews: 1000,
      meanViews: 1000,
      uploadsPerMonth: null,
      sampleSize: 0,
      sampleConfidence: 'low',
      winningTitleWords: [],
      titlePatterns: [],
      topOutliers: [],
      analyzedVideos: [],
      bestTimes: [],
      retrievedAt: nowIso,
    };
    Reflect.deleteProperty(malformedChannel, 'winningTitleWords');
    Reflect.deleteProperty(malformedChannel, 'topOutliers');
    const malformedSnap: FourEngineResearchSnapshot = {
      collectedAt: nowIso,
      freshness: 'live',
      youtubeSearch: {
        status: 'ok',
        query: 'm87',
        options: { order: 'relevance', duration: 'medium', days: 0, count: 1, language: 'en' },
        retrievedAt: nowIso,
        fromCache: false,
        totalAvailable: 1,
        includedCount: 1,
        omittedCount: 0,
        records: [malformedRecord],
      },
      opportunityRadar: {
        status: 'ok',
        query: 'm87',
        methodology: 'median-baseline',
        medianViews: null,
        medianViewsPerDay: null,
        retrievedAt: nowIso,
        fromCache: false,
        totalAvailable: 0,
        includedCount: 0,
        omittedCount: 0,
        records: [],
      },
      pythonScout: {
        status: 'unavailable',
        topic: 'm87',
        ok: false,
        retrievedAt: nowIso,
        fromCache: false,
        totalAvailable: 0,
        includedCount: 0,
        omittedCount: 0,
        records: [],
        columns: [],
        warnings: [],
      },
      channelAnalyzer: {
        status: 'ok',
        targetIds: [],
        retrievedAt: nowIso,
        fromCache: false,
        totalAvailable: 1,
        includedCount: 1,
        omittedCount: 0,
        errors: [],
        channels: [malformedChannel],
      },
    };

    const curationCheck = validateAndImportCurationResponse({
      rawText: JSON.stringify({
        packageType: PACKAGE_TYPE_RESPONSE,
        schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
        requestId: 'req_null_1',
        projectFingerprint: 'fp_null_1',
        stage: 'curation',
        roundIndex: 1,
        engineCoverage: [
          {
            engineId: 'youtubeSearch',
            receivedCount: 1,
            relevantCount: 1,
            rejectedCount: 0,
            note: '',
          },
          {
            engineId: 'opportunityRadar',
            receivedCount: 0,
            relevantCount: 0,
            rejectedCount: 0,
            note: '',
          },
          {
            engineId: 'pythonScout',
            receivedCount: 0,
            relevantCount: 0,
            rejectedCount: 0,
            note: '',
          },
          {
            engineId: 'channelAnalyzer',
            receivedCount: 1,
            relevantCount: 1,
            rejectedCount: 0,
            note: '',
          },
        ],
        selectedRecords: [
          { engineId: 'youtubeSearch', recordId: 'no_url_1', reason: 'Relevant' },
          { engineId: 'channelAnalyzer', recordId: 'UCnooutliers', reason: 'Benchmark' },
        ],
        rejectedRecords: [],
        externalSources: [],
        factClaims: [],
        qualityPassed: false,
        refinementNeeded: true,
      }),
      expectedRequestId: 'req_null_1',
      expectedProjectFingerprint: 'fp_null_1',
      expectedRoundIndex: 1,
      snapshot: malformedSnap,
    });
    assert.equal(curationCheck.ok, true, curationCheck.errors.join('; '));

    const minimalSession: ExternalResearchSession = {
      topic: 'M87 Black Hole',
      workflowState: 'curation_response_validated',
      resolvedPillar: 'cosmic_mysteries',
      resolvedNarrativeMode: 'investigation',
      selectedCosyCodes: ['A'],
      roundsCompleted: 1,
      sufficiencyMet: false,
      sufficiencyStatus: 'incomplete',
      sufficiencyReason: '',
      projectFingerprint: 'fp_null_1',
      plan: {
        source: 'external_ai_validated',
        rationaleFa: '',
        youtubeSearch: {
          query: 'm87',
          order: 'relevance',
          duration: 'medium',
          days: 0,
          count: 10,
          language: 'en',
          region: 'US',
        },
        opportunityRadar: {
          query: 'm87',
          order: 'relevance',
          duration: 'medium',
          days: 0,
          count: 10,
          language: 'en',
        },
        pythonScout: {
          enabled: false,
          topic: 'm87',
          since: 'year',
          length: 'medium',
          sort: 'breakout',
          maxResults: 10,
        },
        channelAnalyzerTargets: [],
      },
      audit: {
        acceptedVideos: [],
        acceptedChannels: [],
        rejectedItems: [],
        webFindings: [],
        qualityPassed: false,
        completenessNoteFa: '',
        refinementNeeded: true,
      },
      researchSnapshot: malformedSnap,
      externalSources: [],
      searchQueries: [],
      counts: {
        youtubeRaw: 1,
        youtubeAccepted: 0,
        radarRaw: 0,
        radarAccepted: 0,
        pythonRaw: 0,
        pythonAccepted: 0,
        channelsRaw: 1,
        channelsAccepted: 0,
        webSources: 0,
        externalSourcesAccepted: 0,
        invalidRefsRejected: 0,
        localRuns: 1,
        cachedRuns: 0,
        failedRuns: 0,
      },
      completedAt: nowIso,
    };
    Reflect.deleteProperty(minimalSession, 'audit');

    const promptCheck = buildProjectPrompt({
      project: {
        id: 'p_null',
        name: 'M87 Black Hole',
        description: 'Testing malformed session safety',
        storyIds: [],
        videoIds: [],
        createdAt: 0,
        updatedAt: 0,
      },
      stories: [],
      videos: [],
      annotations: {},
      timestampNotes: {},
      glossary: [],
      mode: 'long',
      tone: 'scientific',
      workflow: 'phase1',
      researchSession: minimalSession,
    });
    assert.ok(promptCheck.prompt.includes('Minimal Channel'));

    // 4. Hashtags ceiling wording clarity (English + Persian audit)
    const longSingle = buildProjectPrompt({
      project: {
        id: 'p_hash',
        name: 'James Webb M87',
        description: 'Clear hashtag wording check',
        storyIds: [],
        videoIds: [],
        createdAt: 0,
        updatedAt: 0,
      },
      stories: [],
      videos: [],
      annotations: {},
      timestampNotes: {},
      glossary: [],
      mode: 'long',
      tone: 'scientific',
      workflow: 'single',
      promptSourceMode: 'manual',
      manualTopic: 'James Webb M87',
      manualBrief: 'Clear scientific overview.',
    });
    assert.match(longSingle.prompt, /<=60` hashtags total max per YouTube policy/);
    assert.match(longSingle.persianAuditPrompt, /حداکثر ۶۰ هشتگ در کل طبق سقف یوتیوب/);
    assert.ok(longSingle.charCount < LARGE_PROMPT_CHAR_LIMIT);
    assert.ok(
      longSingle.prompt.includes('## CRITICAL TAIL REMINDER (POST-EVIDENCE EXECUTION ANCHOR)'),
    );
    assert.ok(longSingle.prompt.includes('3-Element Mobile-Safe'));
    assert.ok(longSingle.prompt.includes('NEVER resolve the central hook early'));

    const phase1Check = buildProjectPrompt({
      project: {
        id: 'p_p1_viral',
        name: 'JWST K2-18b',
        description: 'Testing phase1 CTR split and tail reminder',
        storyIds: [],
        videoIds: [],
        createdAt: 0,
        updatedAt: 0,
      },
      stories: [],
      videos: [],
      annotations: {},
      timestampNotes: {},
      glossary: [],
      mode: 'long',
      tone: 'scientific',
      workflow: 'phase1',
      promptSourceMode: 'manual',
      manualTopic: 'JWST K2-18b',
      manualBrief: 'Testing viral packaging.',
    });
    assert.ok(phase1Check.charCount < LARGE_PROMPT_CHAR_LIMIT);
    assert.ok(
      phase1Check.prompt.includes('## CRITICAL TAIL REMINDER (POST-EVIDENCE EXECUTION ANCHOR)'),
    );
    assert.ok(phase1Check.prompt.includes('Browse curiosity winner'));
  });
})();
