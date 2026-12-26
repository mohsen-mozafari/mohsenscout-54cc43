import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import type { Story } from '../lib/scout/feed';
import { buildProjectPrompt, type BuildProjectPromptInput } from '../lib/scout/project-prompt';
import type {
  EngineExecutionPlan,
  ExternalResearchSession,
  FourEngineResearchSnapshot,
} from '../lib/scout/research-types';
import type { ResearchProject } from '../lib/scout/research-utils';
import type { Video } from '../lib/scout/youtube';

const ROOT = path.resolve(import.meta.dirname ?? '.', '..');

function readRepoFile(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

function makeProject(overrides: Partial<ResearchProject> = {}): ResearchProject {
  return {
    id: 'proj_multitask_1',
    name: 'JWST K2-18b Dimethyl Sulfide Biosignature Debate',
    description:
      'Compare Cambridge 2025 JWST MIRI findings with independent reanalysis and error-bar critiques.',
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    storyIds: ['st_1'],
    videoIds: ['vid_1'],
    ...overrides,
  };
}

function makeStory(): Story {
  return {
    id: 'st_1',
    title: 'JWST MIRI Spectrum of K2-18b Reanalyzed',
    summary: 'Independent teams re-examine DMS detection significance on K2-18b.',
    body: 'Observational teams examined sub-ppm absorption lines in the 6 to 12 micron band using MIRI LRS.',
    url: 'https://science.nasa.gov/missions/webb/k2-18b-update',
    source: 'NASA Webb',
    publisher: 'NASA Science',
    date: 1_760_000_000_000,
    official: true,
  };
}

function makeVideo(): Video {
  return {
    id: 'vid_1',
    title: 'Did Webb Really Find Life on K2-18b?',
    description: 'Deep dive into K2-18b MIRI LRS residuals and atmospheric retrieval priors.',
    channel: 'Space Lab',
    channelId: 'UC1234567890123456789012',
    image: 'https://i.ytimg.com/vi/vid_1/hqdefault.jpg',
    date: '2026-04-20T12:00:00Z',
    duration: '14:22',
    stats: [
      { label: 'Views', count: '185,000' },
      { label: 'Likes', count: '11,200' },
      { label: 'Comments', count: '940' },
    ],
  };
}

function makeSnapshot(): FourEngineResearchSnapshot {
  return {
    collectedAt: '2026-12-01T00:00:00Z',
    freshness: 'live',
    planRequestId: 'req_mt_1',
    planFingerprint: 'fp_mt_1',
    youtubeSearch: {
      status: 'ok',
      query: 'JWST K2-18b DMS debate',
      retrievedAt: '2026-12-01T00:00:00Z',
      fromCache: false,
      totalAvailable: 1,
      includedCount: 1,
      omittedCount: 0,
      records: [
        {
          videoId: 'vid_1',
          title: 'Did Webb Really Find Life on K2-18b?',
          url: 'https://www.youtube.com/watch?v=vid_1',
          channel: 'Space Lab',
          channelId: 'UC1234567890123456789012',
          publishedAt: '2026-04-20T12:00:00Z',
          duration: '14:22',
          views: 185000,
          viewsPerDay: 900,
          likes: 11200,
          comments: 940,
          subscribers: 250000,
          relevanceRank: 1,
          query: 'JWST K2-18b DMS debate',
          retrievedAt: '2026-12-01T00:00:00Z',
        },
      ],
    },
    opportunityRadar: {
      status: 'ok',
      query: 'K2-18b spectrum explained',
      methodology: 'median-outlier-v1',
      retrievedAt: '2026-12-01T00:00:00Z',
      fromCache: false,
      medianViews: 42000,
      medianViewsPerDay: 350,
      marketSignal: 'healthy',
      totalAvailable: 0,
      includedCount: 0,
      omittedCount: 0,
      records: [],
    },
    pythonScout: {
      status: 'skipped',
      topic: 'JWST K2-18b',
      ok: false,
      retrievedAt: '2026-12-01T00:00:00Z',
      fromCache: false,
      totalAvailable: 0,
      includedCount: 0,
      omittedCount: 0,
      warnings: [],
      records: [],
    },
    channelAnalyzer: {
      status: 'ok',
      targetIds: ['UC1234567890123456789012'],
      retrievedAt: '2026-12-01T00:00:00Z',
      fromCache: false,
      totalAvailable: 0,
      includedCount: 0,
      omittedCount: 0,
      errors: [],
      channels: [],
    },
  };
}

function makePlan(): EngineExecutionPlan {
  return {
    source: 'external_ai_validated',
    rationaleFa: 'پرامپت تست چندوظیفگی',
    youtubeSearch: {
      query: 'JWST K2-18b DMS debate',
      order: 'relevance',
      duration: 'medium',
      days: 365,
      count: 20,
      language: 'en',
      region: '',
    },
    opportunityRadar: {
      query: 'K2-18b spectrum explained',
      order: 'viewCount',
      duration: 'medium',
      days: 365,
      count: 20,
      language: 'en',
      region: '',
    },
    pythonScout: {
      enabled: false,
      topic: 'JWST K2-18b',
      since: 'year',
      length: 'medium',
      sort: 'breakout',
      maxResults: 20,
    },
    channelAnalyzerTargets: ['UC1234567890123456789012'],
  };
}

function makeSession(): ExternalResearchSession {
  const snapshot = makeSnapshot();
  return {
    topic: 'JWST K2-18b Dimethyl Sulfide Biosignature Debate',
    workflowState: 'ready_for_prompt',
    resolvedPillar: 'worlds_beyond_earth',
    resolvedNarrativeMode: 'investigation',
    selectedCosyCodes: ['A', 'B', 'D', 'P'],
    roundsCompleted: 2,
    sufficiencyMet: true,
    sufficiencyStatus: 'sufficient',
    sufficiencyReason: 'Peer-reviewed spectra and critiques gathered.',
    projectFingerprint: 'fp_mt_1',
    plan: makePlan(),
    audit: {
      acceptedVideos: [
        {
          videoId: 'vid_1',
          title: 'Did Webb Really Find Life on K2-18b?',
          channel: 'Space Lab',
          tab: 'youtubeSearch',
          reason: 'Explains MIRI LRS calibration nuances clearly.',
          url: 'https://www.youtube.com/watch?v=vid_1',
        },
      ],
      acceptedChannels: [],
      rejectedItems: [],
      webFindings: [
        {
          title: 'Cambridge MIRI LRS Reanalysis of K2-18b',
          url: 'https://arxiv.org/abs/2504.12345',
          sourceName: 'arXiv Astrophysics',
          publishedOrYear: '2025',
          keyFact:
            'Independent models test flat-line vs DMS absorption significance under 3-sigma.',
          epistemicStatus: 'hypothesis',
          isPreprint: true,
          peerReviewed: false,
          verificationStatus: 'local_verified',
        },
      ],
      crossEngineInsights: ['Compare MIRI vs NIRSpec coverage before claiming biosignatures.'],
      channelInsights: [],
      titleAndHookSignals: ['Why the strongest alien-gas hint is still below discovery sigma'],
      scienceGaps: [],
      productionResearchNeeds: [],
      missingRequirements: [],
      qualityPassed: true,
      refinementNeeded: false,
      completenessNoteFa: 'مرتب و کامل',
      episodeBrief: {
        unfairAdvantageAngle: 'Show the exact 6-to-12 micron MIRI residual noise plot.',
        keyPhysicalMechanisms: ['Infrared vibrational absorption of dimethyl sulfide vs methane'],
        commonMisconceptions: [
          'A 3-sigma spectral hint does not equal atmospheric life confirmation',
        ],
        openQuestions: ['Will stacked Cycle 4 observations lift significance past 4 sigma?'],
        recommendedTitles: ['Did Webb Really Detect Life Gas on K2-18b?'],
        recommendedHooks: ['One tiny bump at 9 microns restarted the loudest debate in astronomy.'],
        seoPrimaryKeywords: ['JWST K2-18b', 'dimethyl sulfide', 'biosignature'],
        disambiguatedSearchQueries: ['K2-18b JWST MIRI LRS 2025 reanalysis'],
        persianSummaryFa: 'بررسی دقیق طیف‌سنجی وب در سیاره K2-18b',
      },
    },
    researchSnapshot: snapshot,
    externalSources: [
      {
        title: 'Cambridge MIRI LRS Reanalysis of K2-18b',
        url: 'https://arxiv.org/abs/2504.12345',
        sourceType: 'preprint',
        isPreprint: true,
        peerReviewed: false,
        verificationStatus: 'local_verified',
      },
    ],
    searchQueries: ['JWST K2-18b DMS debate'],
    counts: {
      youtubeRaw: 1,
      youtubeAccepted: 1,
      radarRaw: 0,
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
    completedAt: '2026-12-01T00:00:00Z',
  };
}

void test('includePromptText:false matches metadata, audit, pillar, narrativeMode, CosyVoice codes, and counts without building heavy prompt text', () => {
  const combinations = [
    { promptSourceMode: 'research' as const, workflow: 'single' as const, mode: 'long' as const },
    { promptSourceMode: 'research' as const, workflow: 'phase1' as const, mode: 'long' as const },
    { promptSourceMode: 'research' as const, workflow: 'phase2' as const, mode: 'short' as const },
    { promptSourceMode: 'manual' as const, workflow: 'single' as const, mode: 'long' as const },
  ];

  const baseInput: Omit<BuildProjectPromptInput, 'mode' | 'workflow' | 'promptSourceMode'> = {
    project: makeProject(),
    stories: [makeStory()],
    videos: [makeVideo()],
    annotations: {
      'story:st_1': {
        note: 'Highlight the MIRI 6-12 micron range.',
        tag: 'Script' as const,
        quotes: ['Detection remains sensitive to stellar limb darkening priors.'],
        updatedAt: 1_700_000_000_000,
      },
    },
    timestampNotes: {
      vid_1: [
        {
          id: 'ts_1',
          seconds: 125,
          text: 'MIRI residuals chart',
          createdAt: 1_700_000_000_000,
        },
      ],
    },
    researchSession: makeSession(),
    tone: 'scientific' as const,
    pillar: 'auto' as const,
    narrativeMode: 'auto' as const,
    audienceDepth: 'deep' as const,
    includeChannelIdentity: true,
    includeCosyVoicePlan: true,
    hasYouTubeApiKey: true,
    manualTopic: 'K2-18b Cold Data Check',
    manualBrief: 'Compare primary MIRI observations against reanalysis priors.',
    capturedAt: 1_765_000_000_000,
  };

  for (const combo of combinations) {
    const full = buildProjectPrompt({
      ...baseInput,
      ...combo,
      includePromptText: true,
    });
    const lite = buildProjectPrompt({
      ...baseInput,
      ...combo,
      includePromptText: false,
    });

    assert.equal(lite.prompt, '');
    assert.equal(lite.persianAuditPrompt, '');
    assert.equal(lite.wordCount, 0);
    assert.equal(lite.charCount, 0);
    assert.equal(lite.isLarge, false);

    assert.ok(
      full.prompt.length > 500,
      `Expected non-empty prompt for ${combo.workflow}/${combo.mode}`,
    );
    assert.deepEqual(lite.audit, full.audit);
    assert.deepEqual(lite.resolvedPillar, full.resolvedPillar);
    assert.deepEqual(lite.resolvedNarrativeMode, full.resolvedNarrativeMode);
    assert.deepEqual(lite.resolvedProductionLevel, full.resolvedProductionLevel);
    assert.deepEqual(lite.embeddedCosyVoiceCodes, full.embeddedCosyVoiceCodes);
    assert.deepEqual(lite.offlineIntelSummary, full.offlineIntelSummary);
    assert.equal(lite.storyCount, full.storyCount);
    assert.equal(lite.videoCount, full.videoCount);
    assert.equal(lite.noteCount, full.noteCount);
    assert.equal(lite.quoteCount, full.quoteCount);
    assert.equal(lite.timestampCount, full.timestampCount);
    assert.equal(lite.glossaryCount, full.glossaryCount);
    assert.equal(lite.cachedArticleCount, full.cachedArticleCount);
    assert.equal(lite.transcriptVideoCount, full.transcriptVideoCount);
    assert.equal(lite.isEmpty, full.isEmpty);
    assert.equal(lite.sourceMode, full.sourceMode);
  }
});

void test('Studio & Research UI avoid Reanimated layout/entering hooks that crashed Android entry and stage switches', () => {
  const uiFiles = [
    'components/scout/ProjectPromptStudio.tsx',
    'components/scout/ManualResearchPipelineCard.tsx',
    'app/(tabs)/library.tsx',
  ];

  for (const file of uiFiles) {
    const src = readRepoFile(file);
    assert.equal(
      /react-native-reanimated|FadeIn|useSharedValue|useAnimatedStyle|withSpring|Animated\.View/.test(
        src,
      ),
      false,
      `${file} must not import or use Reanimated Animated.View / entering transitions`,
    );
  }
});

void test('Multitasking locks, export resolution, and workflow modes (Single / Phase 1 / Phase 2) remain intact', () => {
  const studioSrc = readRepoFile('components/scout/ProjectPromptStudio.tsx');
  const pipelineSrc = readRepoFile('components/scout/ManualResearchPipelineCard.tsx');
  const librarySrc = readRepoFile('app/(tabs)/library.tsx');
  const kotlinSrc = readRepoFile(
    'modules/scout-python/android/src/main/java/me/bilt/scout/python/ScoutPythonModule.kt',
  );
  const storeSrc = readRepoFile('lib/scout/research-store.ts');
  const ioSrc = readRepoFile('lib/scout/text-file-io.ts');

  // All 3 prompt workflow modes remain intact in ProjectPromptStudio
  assert.ok(
    studioSrc.includes("'single'") &&
      studioSrc.includes("'phase1'") &&
      studioSrc.includes("'phase2'"),
  );
  assert.ok(studioSrc.includes('includePromptText: shouldBuildPromptText'));
  assert.ok(studioSrc.includes('includePromptText: true'));
  assert.ok(studioSrc.includes('otherEpisodeTitlesSignature'));

  // Research pipeline enforces double-tap mutexes and exception boundaries
  assert.ok(pipelineSrc.includes('exportInFlightRef'));
  assert.ok(pipelineSrc.includes('filePickInFlightRef'));
  assert.ok(pipelineSrc.includes('importInFlightRef'));
  assert.ok(pipelineSrc.includes('otherSessionsSignature'));

  // Projects tab skips background brain recomputation while covered by Studio
  assert.ok(librarySrc.includes('isScreenFocused'));
  assert.ok(librarySrc.includes('brainInputs'));

  // Android native module runs MediaStore/Share/workbook ops on ioExecutor and cleans up on OnDestroy
  assert.ok(kotlinSrc.includes('ioExecutor.execute'));
  assert.ok(kotlinSrc.includes('ioExecutor.shutdownNow()'));
  assert.ok(kotlinSrc.includes('activeActivity.runOnUiThread'));

  // Research store uses single-pass serialization & text-file-io wraps Android bridges in try/catch
  assert.ok(storeSrc.includes('serializeSessionsAndBytes'));
  assert.ok(ioSrc.includes('try {'));
});
