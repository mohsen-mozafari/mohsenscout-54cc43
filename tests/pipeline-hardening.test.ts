import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { getCosyVoiceInstruction } from '../lib/scout/channel-blueprint';
import {
  extractJsonPayloadFromImportText,
  validateAndImportCurationResponse,
  validateAndImportDiscoveryResponse,
  validateAndImportFollowupResponse,
  validateAndImportScriptAuditResponse,
} from '../lib/scout/external-research-import';
import {
  buildFourEngineSnapshot,
  formatFourEngineSnapshotForExternalAi,
} from '../lib/scout/four-engine-research';
import {
  buildCurationRequestPackage,
  buildDiscoveryRequestPackage,
  buildFollowupRequestPackage,
  buildScriptAuditRequestPackage,
  computeNextFollowupRoundIndex,
  computeProjectFingerprintFromPrefs,
  computeResearchIdentityFingerprintFromPrefs,
} from '../lib/scout/external-research-package';
import type { Story } from '../lib/scout/feed';
import {
  auditEnglishScriptForHumanAndTts,
  isLikelyCosyVoiceProductionScript,
  validateTwoFileNarrationConsistency,
} from '../lib/scout/humanizer-audit';
import {
  derivePipelineStepperState,
  verifyFollowupRerunAuthorization,
  verifyPromptGenerationAuthorization,
  verifySnapshotLinkage,
  verifyStage1Authorization,
  verifyStage4Authorization,
} from '../lib/scout/pipeline-guard';
import { buildProjectPrompt, parsePhase1PackagingResponse } from '../lib/scout/project-prompt';
import {
  assessWorkspaceBrainState,
  buildSmartEnglishFallbackQueries,
  buildTopicSemanticProfile,
  scoreCandidateCoherence,
  synthesizeFourEngineBrain,
} from '../lib/scout/research-brain';
import {
  discoverTopChannelsFromLocalData,
  estimateCoordinatorQuotaUnits,
  parseDurationLabelToSeconds,
} from '../lib/scout/research-coordinator';
import { RESEARCH_PACKAGE_SCHEMA_VERSION } from '../lib/scout/research-engine-catalog';
import {
  isLikelyShortsFarmOrOffTopicCandidate,
  MERGED_ENGINE_RECORD_CAP,
  mergeProjectResearchSessions,
  mergeSnapshots,
  stripPersianForEnglishQuery,
} from '../lib/scout/research-quality-helpers';
import { compactResearchSessionsForStorage } from '../lib/scout/research-store';
import type {
  EngineExecutionPlan,
  ExternalResearchSession,
  FourEngineResearchSnapshot,
  ProjectStudioPrefs,
} from '../lib/scout/research-types';
import type { ResearchProject } from '../lib/scout/research-utils';
import type { Video } from '../lib/scout/youtube';

function makePlan(overrides: Partial<EngineExecutionPlan> = {}): EngineExecutionPlan {
  return {
    source: 'external_ai_validated',
    executionSource: 'external_ai_validated',
    rationaleFa: 'پلان تست',
    approvedRequestId: 'req_disc_1',
    approvedRoundIndex: 1,
    approvedFingerprint: 'fp_r1_test',
    youtubeSearch: {
      query: 'JWST exoplanet atmosphere',
      order: 'relevance',
      duration: 'medium',
      days: 365,
      count: 20,
      language: 'en',
      region: '',
    },
    opportunityRadar: {
      query: 'JWST exoplanet atmosphere explained',
      order: 'viewCount',
      duration: 'medium',
      days: 365,
      count: 20,
      language: 'en',
      region: '',
    },
    pythonScout: {
      enabled: false,
      topic: 'JWST exoplanet',
      since: 'year',
      length: 'medium',
      sort: 'breakout',
      maxResults: 30,
    },
    channelAnalyzerTargets: ['UCtest123'],
    ...overrides,
  };
}

function makeSnapshot(
  idSuffix: string,
  ytCount: number,
  options: { videoIdPrefix?: string; requestId?: string; fingerprint?: string } = {},
): FourEngineResearchSnapshot {
  const prefix = options.videoIdPrefix ?? `vid_${idSuffix}_`;
  const ytRecords = Array.from({ length: ytCount }, (_, idx) => ({
    videoId: `${prefix}${idx}`,
    title: `Exoplanet Signal ${idx}`,
    url: `https://www.youtube.com/watch?v=${prefix}${idx}`,
    channel: 'Space Lab',
    channelId: 'UCtest123',
    publishedAt: '2026-01-15T00:00:00Z',
    duration: '12:10',
    views: 50_000 + idx * 1000,
    viewsPerDay: 500 + idx * 10,
    likes: 2_000,
    comments: 150,
    subscribers: 100_000,
    relevanceRank: idx + 1,
    query: 'JWST exoplanet atmosphere',
    retrievedAt: '2026-02-01T00:00:00Z',
  }));
  return {
    collectedAt: '2026-02-01T00:00:00Z',
    freshness: 'live',
    planRequestId: options.requestId ?? 'req_disc_1',
    planFingerprint: options.fingerprint ?? 'fp_r1_test',
    youtubeSearch: {
      status: 'ok',
      query: 'JWST exoplanet atmosphere',
      retrievedAt: '2026-02-01T00:00:00Z',
      fromCache: false,
      totalAvailable: ytRecords.length,
      includedCount: ytRecords.length,
      omittedCount: 0,
      records: ytRecords,
    },
    opportunityRadar: {
      status: 'ok',
      query: 'JWST exoplanet atmosphere explained',
      methodology: 'median-outlier-v1',
      retrievedAt: '2026-02-01T00:00:00Z',
      fromCache: false,
      medianViews: 45_000,
      medianViewsPerDay: 450,
      marketSignal: 'healthy',
      totalAvailable: 0,
      includedCount: 0,
      omittedCount: 0,
      records: [],
    },
    pythonScout: {
      status: 'skipped',
      topic: 'JWST exoplanet',
      ok: false,
      retrievedAt: '2026-02-01T00:00:00Z',
      fromCache: false,
      totalAvailable: 0,
      includedCount: 0,
      omittedCount: 0,
      warnings: [],
      records: [],
    },
    channelAnalyzer: {
      status: 'ok',
      targetIds: ['UCtest123'],
      retrievedAt: '2026-02-01T00:00:00Z',
      fromCache: false,
      totalAvailable: 1,
      includedCount: 1,
      omittedCount: 0,
      errors: [],
      channels: [
        {
          channelId: 'UCtest123',
          title: 'Space Lab',
          subscriberCount: 100_000,
          medianViews: 40_000,
          meanViews: 44_000,
          sampleSize: 10,
          viewsSkew: 1.2,
          consistencyCV: 0.4,
          uploadsPerMonth: 4,
          sampleConfidence: 'high',
          durationSplit: {
            shortCount: 0,
            longCount: 10,
            shortMedianViews: null,
            longMedianViews: 40_000,
          },
          winningTitleWords: ['jwst', 'exoplanet'],
          titlePatterns: [],
          topOutliers: [],
          analyzedVideos: [],
          retrievedAt: '2026-02-01T00:00:00Z',
        },
      ],
    },
  };
}

function makeSession(
  fingerprint: string,
  overrides: Partial<ExternalResearchSession> = {},
): ExternalResearchSession {
  const plan = makePlan({ approvedFingerprint: fingerprint });
  const snapshot = makeSnapshot('a', 3, { fingerprint });
  return {
    topic: 'JWST Exoplanet Biosignatures',
    workflowState: 'ready_for_prompt',
    resolvedPillar: 'worlds_beyond_earth',
    resolvedNarrativeMode: 'investigation',
    selectedCosyCodes: ['A', 'B', 'D', 'P'],
    roundsCompleted: 1,
    sufficiencyMet: true,
    sufficiencyStatus: 'sufficient',
    sufficiencyReason: 'OK',
    projectFingerprint: fingerprint,
    researchFingerprint: fingerprint,
    packages: [
      {
        requestId: 'req_disc_1',
        stage: 'discovery',
        roundIndex: 1,
        projectFingerprint: fingerprint,
        researchFingerprint: fingerprint,
        createdAt: '2026-02-01T00:00:00Z',
        schemaVersion: '2.0',
        packageVersion: '2.0',
        byteSize: 1024,
      },
      {
        requestId: 'req_fup_2',
        stage: 'followup',
        roundIndex: 2,
        projectFingerprint: fingerprint,
        researchFingerprint: fingerprint,
        createdAt: '2026-02-01T00:10:00Z',
        schemaVersion: '2.0',
        packageVersion: '2.0',
        byteSize: 1024,
      },
    ],
    imports: [
      {
        id: 'disc_req_disc_1',
        requestId: 'req_disc_1',
        stage: 'discovery',
        roundIndex: 1,
        projectFingerprint: fingerprint,
        researchFingerprint: fingerprint,
        importedAt: '2026-02-01T00:02:00Z',
        valid: true,
        errors: [],
        warnings: [],
      },
      {
        id: 'fup_req_fup_2',
        requestId: 'req_fup_2',
        stage: 'followup',
        roundIndex: 2,
        projectFingerprint: fingerprint,
        researchFingerprint: fingerprint,
        importedAt: '2026-02-01T00:12:00Z',
        valid: true,
        errors: [],
        warnings: [],
      },
    ],
    plan,
    researchSnapshot: snapshot,
    audit: {
      acceptedVideos: [
        {
          videoId: 'vid_a_0',
          title: 'Exoplanet Signal 0',
          url: 'https://www.youtube.com/watch?v=vid_a_0',
          channel: 'Space Lab',
          tab: 'youtubeSearch',
          reason: 'Relevant benchmark',
        },
      ],
      acceptedChannels: [],
      rejectedItems: [],
      webFindings: [],
      factClaims: [
        {
          claim: 'JWST measures transmission spectra in the infrared.',
          epistemicStatus: 'measured',
          evidenceRefs: ['vid_a_0'],
        },
      ],
      episodeBrief: {
        persianSummaryFa: 'خلاصه تستی قسمت',
        unfairAdvantageAngle: 'Why infrared error bars decide whether a biosignature holds up',
        recommendedTitles: ['JWST Found a Weird Atmosphere — Here Is the Catch'],
        recommendedHooks: ['One spectral dip lit up headlines, but the error bar tells the story.'],
        keyPhysicalMechanisms: ['Infrared absorption lines'],
        commonMisconceptions: ['A single dip proves alien life'],
        openQuestions: ['How many additional transits tighten the upper bound?'],
        seoPrimaryKeywords: ['jwst exoplanet', 'k2-18b spectrum'],
        disambiguatedSearchQueries: ['JWST K2-18b transmission spectrum error bars'],
      },
      qualityPassed: true,
      refinementNeeded: false,
      completenessNoteFa: '',
    },
    externalSources: [],
    searchQueries: [],
    counts: {
      youtubeRaw: 3,
      youtubeAccepted: 1,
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
    warnings: [],
    completedAt: '2026-02-01T00:00:00Z',
    ...overrides,
  };
}

void test('1. Research identity fingerprint stays stable across script-writing prefs changes', () => {
  const basePrefs: ProjectStudioPrefs = {
    promptSourceMode: 'research',
    workflow: 'phase1',
    mode: 'long',
    tone: 'scientific',
    audienceDepth: 'broad',
    longLength: '12-15m',
    shortLength: '45-60s',
    pillar: 'defies_expectations',
    narrativeMode: 'investigation',
    productionLevel: 'standard',
    persianStyle: 'natural',
    customFocus: 'Emphasize telescope calibration',
    selectedAngle: '',
    updatedAt: 1,
  };
  const changedPrefs: ProjectStudioPrefs = {
    ...basePrefs,
    workflow: 'phase2',
    tone: 'cinematic',
    pillar: 'cosmic_mysteries',
    narrativeMode: 'mechanism_scale',
    persianStyle: 'faithful',
    customFocus: 'Focus on error bars instead',
    selectedAngle: 'Why Scientists Distrust the First Spectrum',
    updatedAt: 2,
  };

  const rfp1 = computeResearchIdentityFingerprintFromPrefs({
    projectId: 'proj_1',
    topic: 'JWST K2-18b',
    brief: 'Analyze recent infrared findings',
    prefs: basePrefs,
  });
  const rfp2 = computeResearchIdentityFingerprintFromPrefs({
    projectId: 'proj_1',
    topic: 'JWST K2-18b',
    brief: 'Analyze recent infrared findings',
    prefs: changedPrefs,
  });
  assert.equal(rfp1, rfp2);

  const legacy1 = computeProjectFingerprintFromPrefs({
    projectId: 'proj_1',
    topic: 'JWST K2-18b',
    brief: 'Analyze recent infrared findings',
    prefs: basePrefs,
  });
  const legacy2 = computeProjectFingerprintFromPrefs({
    projectId: 'proj_1',
    topic: 'JWST K2-18b',
    brief: 'Analyze recent infrared findings',
    prefs: changedPrefs,
  });
  assert.notEqual(legacy1, legacy2);
});

void test('2. Pipeline guard accepts matching researchFingerprint or legacy projectFingerprint', () => {
  const session = makeSession('fp_r1_match', {
    projectFingerprint: 'fp_v2_legacy',
    researchFingerprint: 'fp_r1_match',
    researchSnapshot: {
      ...makeSnapshot('g', 3, { fingerprint: 'fp_v2_legacy' }),
      planRequestId: 'req_disc_1',
      planFingerprint: 'fp_v2_legacy',
    },
    plan: makePlan({
      approvedFingerprint: 'fp_v2_legacy',
      followupUpdatedEngines: ['youtubeSearch'],
    }),
  });

  const stage1 = verifyStage1Authorization({ session, currentFingerprint: 'fp_r1_match' });
  assert.equal(stage1.authorized, true);

  const snapLink = verifySnapshotLinkage({
    session,
    snapshot: session.researchSnapshot,
    currentFingerprint: 'fp_r1_match',
    stage1Auth: stage1,
  });
  assert.equal(snapLink.linked, true);

  const rerun = verifyFollowupRerunAuthorization({ session, currentFingerprint: 'fp_r1_match' });
  assert.equal(rerun.authorized, true);

  const stepper = derivePipelineStepperState({
    session,
    currentFingerprint: 'fp_r1_match',
    gateSufficiencyMet: true,
  });
  assert.equal(stepper.hasStep1Done, true);
  assert.equal(stepper.hasStep2Done, true);
});

void test('3. mergeSnapshots deduplicates, caps at 200, and reports exact omittedCount', () => {
  const first = makeSnapshot('1', 140, { videoIdPrefix: 'uniq_a_' });
  const second = makeSnapshot('2', 120, { videoIdPrefix: 'uniq_b_' });
  const merged = mergeSnapshots(first, second);
  assert.ok(merged);

  assert.equal(merged.youtubeSearch.totalAvailable, 260);
  assert.equal(merged.youtubeSearch.includedCount, MERGED_ENGINE_RECORD_CAP);
  assert.equal(merged.youtubeSearch.omittedCount, 260 - MERGED_ENGINE_RECORD_CAP);
  assert.equal(merged.youtubeSearch.records.length, MERGED_ENGINE_RECORD_CAP);
});

void test('4. mergeProjectResearchSessions purges newly rejected items, keeps factClaims, and sets pendingRecuration', () => {
  const base = makeSession('fp_r1_m', {
    audit: {
      acceptedVideos: [
        {
          videoId: 'vid_a_0',
          title: 'Keep Me',
          url: 'https://www.youtube.com/watch?v=vid_a_0',
          channel: 'Space Lab',
          tab: 'youtubeSearch',
          reason: 'Relevant',
        },
        {
          videoId: 'vid_a_1',
          title: 'Drop Me',
          url: 'https://www.youtube.com/watch?v=vid_a_1',
          channel: 'Noise',
          tab: 'youtubeSearch',
          reason: 'Weak',
        },
      ],
      acceptedChannels: [],
      rejectedItems: [],
      webFindings: [],
      factClaims: [
        {
          claim: 'JWST operates at L2.',
          epistemicStatus: 'measured',
          evidenceRefs: ['vid_a_0'],
        },
      ],
      qualityPassed: true,
      refinementNeeded: false,
      completenessNoteFa: '',
    },
  });
  const incoming = makeSession('fp_r1_m', {
    workflowState: 'local_research_complete',
    researchSnapshot: makeSnapshot('new', 5, { videoIdPrefix: 'vid_new_' }),
    audit: {
      acceptedVideos: [],
      acceptedChannels: [],
      rejectedItems: [
        {
          tab: 'youtubeSearch',
          label: 'Drop Me',
          idOrHandle: 'vid_a_1',
          reason: 'Off-topic spam',
        },
      ],
      webFindings: [],
      factClaims: [
        {
          claim: 'JWST operates at L2.',
          epistemicStatus: 'measured',
          evidenceRefs: ['vid_a_0'],
        },
        {
          claim: 'Spectroscopy needs multiple transits.',
          epistemicStatus: 'measured',
          evidenceRefs: ['vid_a_0'],
        },
      ],
      qualityPassed: true,
      refinementNeeded: false,
      completenessNoteFa: '',
    },
  });

  const merged = mergeProjectResearchSessions(base, incoming);
  assert.deepEqual(
    merged.audit.acceptedVideos.map((v) => v.videoId),
    ['vid_a_0'],
  );
  assert.equal(merged.audit.factClaims?.length, 2);
  assert.equal(merged.pendingRecuration, true);
  assert.ok(merged.pendingRecurationReasonFa);
});

void test('5. compactResearchSessionsForStorage trims heavy nested blobs under byte budget', () => {
  const bigTranscript = 'spectrum '.repeat(6000);
  const heavySession = makeSession('fp_r1_compact');
  if (heavySession.researchSnapshot) {
    heavySession.researchSnapshot.channelAnalyzer.channels[0].analyzedVideos = Array.from(
      { length: 40 },
      (_, idx) => ({
        videoId: `ch_v_${idx}`,
        title: `Analyzed ${idx} ${'x'.repeat(200)}`,
        publishedAt: '2026-01-01T00:00:00Z',
        durationSeconds: 600,
        viewCount: 10000 + idx,
        viewsPerDay: 100,
        outlierRatio: 1.1,
        contentType: 'Long' as const,
      }),
    );
    heavySession.researchSnapshot.videoIntelligence = {
      status: 'ok',
      errors: [],
      records: Array.from({ length: 12 }, (_, idx) => ({
        videoId: `vi_${idx}`,
        title: `Video Intel ${idx}`,
        url: `https://www.youtube.com/watch?v=vi_${idx}`,
        channel: 'Space Lab',
        description: 'Sample description',
        transcriptSource: 'captions' as const,
        openingHook: 'Wait until you see this chart.',
        transcriptExcerpt: bigTranscript,
        wordCount: 6000,
        chapters: [],
        topComments: [],
        retrievedAt: '2026-02-01T00:00:00Z',
        fromCache: false,
      })),
    };
  }
  const compacted = compactResearchSessionsForStorage({ proj_heavy: heavySession }, 40_000);
  const size = JSON.stringify(compacted).length;
  assert.ok(
    size < 40_000 ||
      (compacted.proj_heavy.researchSnapshot?.videoIntelligence?.records.every(
        (r) => (r.transcriptExcerpt?.length ?? 0) < bigTranscript.length,
      ) ??
        false),
  );
  assert.equal(compacted.proj_heavy.audit.acceptedVideos.length, 1);
});

void test('6. Query sanitizer, Shorts-farm filter, duration parser, and quota estimator', () => {
  assert.equal(
    stripPersianForEnglishQuery('بررسی سیاره فراخورشیدی K2-18b JWST', 'exoplanet science'),
    'K2-18b JWST',
  );
  assert.equal(
    stripPersianForEnglishQuery('فقط فارسی بدون انگلیسی', 'JWST exoplanet'),
    'JWST exoplanet',
  );
  assert.equal(parseDurationLabelToSeconds('0:45'), 45);
  assert.equal(parseDurationLabelToSeconds('12:34'), 754);
  assert.equal(parseDurationLabelToSeconds('1:02:03'), 3723);
  assert.equal(parseDurationLabelToSeconds('PT14M20S'), 860);

  assert.equal(
    isLikelyShortsFarmOrOffTopicCandidate({
      videoTitle: 'Crazy space #shorts compilation',
      channelTitle: 'Shorts Clips Daily',
      durationSec: 32,
    }),
    true,
  );
  assert.equal(
    isLikelyShortsFarmOrOffTopicCandidate({
      videoTitle: 'JWST Exoplanet Atmosphere Spectrum Explained',
      channelTitle: 'Space Lab',
      durationSec: 780,
    }),
    false,
  );

  const estimate = estimateCoordinatorQuotaUnits(
    makePlan({ channelAnalyzerTargets: ['UC1', 'UC2'] }),
    false,
  );
  assert.ok(estimate.totalEstimatedUnits > 100);
});

void test('7. computeNextFollowupRoundIndex increments monotonically', () => {
  assert.equal(computeNextFollowupRoundIndex(undefined), 2);
  assert.equal(computeNextFollowupRoundIndex(0), 2);
  assert.equal(computeNextFollowupRoundIndex(1), 2);
  assert.equal(computeNextFollowupRoundIndex(2), 3);
  assert.equal(computeNextFollowupRoundIndex(5), 6);
});

void test('8. Discovery and Stage D packages preserve creatorSeedReferences, researchFingerprint, and creative lock', () => {
  const disc = buildDiscoveryRequestPackage({
    projectId: 'proj_1',
    topic: 'JWST K2-18b',
    brief: 'Exoplanet spectrum deep dive',
    roundIndex: 1,
    isAndroid: true,
    hasYouTubeApiKey: true,
    useResearchIdentityFingerprint: true,
    creatorSeedReferences: [
      {
        kind: 'article',
        id: 'st_1',
        title: 'NASA Webb Observation Notes',
        sourceOrChannel: 'NASA',
        url: 'https://science.nasa.gov/mission/webb',
      },
    ],
  });
  assert.match(disc.content, /NASA Webb Observation Notes/);
  assert.equal(disc.metadata.projectFingerprint, disc.metadata.researchFingerprint);

  const localAudit = auditEnglishScriptForHumanAndTts('This is a clean short sample sentence.');
  const stageD = buildScriptAuditRequestPackage({
    projectId: 'proj_1',
    topic: 'JWST K2-18b',
    brief: 'Exoplanet spectrum deep dive',
    scriptText: 'Clean draft narration.',
    localAudit,
    useResearchIdentityFingerprint: true,
    episodeBrief: {
      unfairAdvantageAngle: 'Lead with calibration noise before alien claims',
      keyPhysicalMechanisms: ['Transmission spectroscopy'],
      commonMisconceptions: ['Single spectral peak equals life'],
    },
  });
  assert.match(stageD.content, /Lead with calibration noise before alien claims/);
  assert.equal(stageD.metadata.projectFingerprint, stageD.metadata.researchFingerprint);
});

void test('9. Prompt compiler keeps attached project items, locks Shorts production, warns on pendingRecuration, and renders Python Scout rows', () => {
  const project: ResearchProject = {
    id: 'proj_1',
    name: 'JWST K2-18b',
    description: 'Check DMS claims',
    storyIds: ['st_1'],
    videoIds: ['vid_user_1'],
    createdAt: 1,
    updatedAt: 2,
  };
  const stories: Story[] = [
    {
      id: 'st_1',
      title: 'Webb Releases New Spectrum',
      url: 'https://science.nasa.gov/example',
      summary: 'A measured infrared transmission spectrum.',
      body: 'Webb recorded a new infrared transmission spectrum across multiple transits.',
      source: 'NASA',
      publisher: 'NASA',
      official: true,
      date: 1700000000000,
    },
  ];
  const videos: Video[] = [
    {
      id: 'vid_user_1',
      title: 'Original Reference Breakdown',
      channel: 'Astro Ref',
      date: '2026-01-01',
      duration: '10:00',
      description: 'Reference video analyzing K2-18b spectra.',
      stats: [{ label: 'Views', count: '90000' }],
    },
  ];
  const session = makeSession('fp_r1_test', {
    pendingRecuration: true,
    pendingRecurationReasonFa: 'نیاز به ممیزی مجدد',
  });
  if (session.researchSnapshot) {
    session.researchSnapshot.pythonScout = {
      ...session.researchSnapshot.pythonScout,
      status: 'ok',
      ok: true,
      includedCount: 1,
      totalAvailable: 1,
      records: [
        {
          'Video ID': 'py_1',
          Title: 'Python Outlier Row',
          Channel: 'Deep Space',
          Views: 120000,
          'Views/Sub': 4.2,
        },
      ],
    };
  }

  const p1 = buildProjectPrompt({
    project,
    stories,
    videos,
    annotations: {},
    timestampNotes: {},
    glossary: [],
    researchSession: session,
    workflow: 'phase1',
    mode: 'long',
    tone: 'scientific',
    audienceDepth: 'broad',
    includeOfflineNewsIntel: false,
    includeRadarIntel: false,
    includeChannelIntel: false,
    offlineIntel: null,
  });
  assert.match(p1.prompt, /Webb Releases New Spectrum/);
  assert.match(p1.prompt, /Python Outlier Row/);
  assert.match(p1.prompt, /PENDING STAGE B RE-CURATION WARNING/);

  const shortLocked = buildProjectPrompt({
    project,
    stories,
    videos,
    annotations: {},
    timestampNotes: {},
    glossary: [],
    researchSession: session,
    workflow: 'single',
    mode: 'short',
    targetLength: '30-45s',
    tone: 'scientific',
    audienceDepth: 'broad',
    includeOfflineNewsIntel: false,
    includeRadarIntel: false,
    includeChannelIntel: false,
    offlineIntel: null,
  });
  assert.match(shortLocked.prompt, /Channel Identity/i);
  assert.match(shortLocked.prompt, /CosyVoice 3/i);
  assert.match(shortLocked.prompt, /Positive Viral Engineering & Retention Blueprint/);
  assert.match(shortLocked.prompt, /75–115 words/);
});

void test('10. parsePhase1PackagingResponse extracts all 5 Phase 2 handoff fields', () => {
  const sample = `
### Option A: Calibration First
- **Title:** JWST Found a Signal — Why Chemists Are Waiting
- **Thumbnail Text:** HOLD THE HYPE
- **Thumbnail Visual:** Glowing exoplanet rim beside a flat dashed error bar
- **0–5s Spoken Hook:** One spectral bump lit up headlines, but the error bar tells a sharper story.
- **Recommended CosyVoice Opening Code:** [COSYVOICE B]

### Option B: Hidden Ocean
- Title: Did Webb Spot an Ocean World?
- Thumbnail Text: NOT SO FAST
- Thumbnail Visual: Deep ocean sphere fading into hazy cloud deck
- 0-5s Hook: Headlines promised an alien ocean; the telescope saw three overlapping clouds.
- Opening Code: D
`;
  const options = parsePhase1PackagingResponse(sample);
  assert.equal(options.length, 2);
  assert.equal(options[0].title, 'JWST Found a Signal — Why Chemists Are Waiting');
  assert.equal(options[0].thumbnailText, 'HOLD THE HYPE');
  assert.equal(options[0].openingCode, '[COSYVOICE B]');
  assert.equal(options[1].openingCode, '[COSYVOICE D]');
});

void test('11. Humanizer & two-file checker detect CosyVoice structure, preserve mid-paragraph Title:, enforce word budget and SEO caps', () => {
  const instrA = getCosyVoiceInstruction('A').enInstruction;
  const spoken =
    'Wait for the spectrum to settle. Title: that phrase sounds dramatic, yet astronomers actually check the error bars first. They never trust a single blip.';
  const cosyFile = [
    'Winning Title: JWST Error Bars Explained',
    'Thumbnail Text: NOT SO FAST',
    'Thumbnail Visual: Clean 2D spectrum curve',
    '',
    '[00:00–00:25] | Section: Hook | Code: [COSYVOICE A] | Speaker: Mohsen | Speed: 1.00x',
    `Instruction: ${instrA}`,
    `Text to synthesize: ${spoken}`,
    '',
    'Description: A clear scientific walkthrough of infrared exoplanet spectra.',
    'Chapters:',
    '00:00 Hook',
    'Tags: jwst, exoplanet, spectrum, nasa, astronomy, extra6',
    'Hashtags: #jwst #space #astronomy #science #exoplanet #extra6',
  ].join('\n');

  assert.equal(isLikelyCosyVoiceProductionScript(cosyFile), true);
  assert.equal(isLikelyCosyVoiceProductionScript(spoken), false);

  const report = validateTwoFileNarrationConsistency(cosyFile, spoken);
  assert.equal(report.exactOrderedMatch, true);
  assert.ok(report.issues.some((i) => i.id === 'seo-tags-cap-exceeded'));
  assert.ok(report.issues.some((i) => i.id === 'seo-hashtags-cap-exceeded'));

  const budgetCheck = auditEnglishScriptForHumanAndTts(spoken, {
    targetLength: '8-10m',
    mode: 'long',
  });
  assert.ok(budgetCheck.findings.some((f) => f.id === 'target-word-count-out-of-range'));
});

void test('12. extractJsonPayloadFromImportText recovers Markdown-escaped JSON and bidi/BOM marks while blocking prototype pollution and truncation', () => {
  const escapedAiReply =
    '\uFEFF\u200EHere is the result:\n' +
    '\\`\\`\\`json\n' +
    '\\{\n' +
    '  "packageType": "mohsen-scout-external-ai-response",\n' +
    '  "requestId": "disc\\_r1\\_test\\_abc123",\n' +
    '  "warnings": \\[\n' +
    '    "No live volume metric available."\n' +
    '  \\]\n' +
    '\\}\n' +
    '\\`\\`\\`';
  const parsed = extractJsonPayloadFromImportText(escapedAiReply);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.data.requestId, 'disc_r1_test_abc123');
    assert.deepEqual(parsed.data.warnings, ['No live volume metric available.']);
  }

  // Prototype-pollution keys MUST still be blocked even after markdown unescape
  const poisoned = '\\{ "__proto__": \\{ "admin": true \\} \\}';
  const blocked = extractJsonPayloadFromImportText(poisoned);
  assert.equal(blocked.ok, false);
  if (!blocked.ok) {
    assert.match(blocked.error, /__proto__/);
  }

  // Truncated JSON reports an explicit truncation error
  const truncated = '{"packageType":"mohsen-scout-external-ai-response","limitations":["cut off';
  const truncRes = extractJsonPayloadFromImportText(truncated);
  assert.equal(truncRes.ok, false);
  if (!truncRes.ok) {
    assert.match(truncRes.error, /ناقص|بریده‌شده/);
  }
});

void test('13. requestId reuse override and acceptedRequestIds work cleanly while rejecting foreign IDs', () => {
  const discPkg1 = buildDiscoveryRequestPackage({
    projectId: 'proj_req',
    topic: 'Europa Ocean',
    useResearchIdentityFingerprint: true,
    requestId: 'disc_r1_fixed_id_01',
  });
  const discPkg2 = buildDiscoveryRequestPackage({
    projectId: 'proj_req',
    topic: 'Europa Ocean',
    useResearchIdentityFingerprint: true,
    requestId: 'disc_r1_fixed_id_02',
  });
  assert.equal(discPkg1.metadata.requestId, 'disc_r1_fixed_id_01');
  assert.equal(discPkg2.metadata.requestId, 'disc_r1_fixed_id_02');

  const fp = discPkg1.metadata.researchFingerprint ?? discPkg1.metadata.projectFingerprint;
  const responseBody = JSON.stringify({
    packageType: 'mohsen-scout-external-ai-response',
    schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
    requestId: 'disc_r1_fixed_id_01',
    projectFingerprint: fp,
    stage: 'discovery',
    roundIndex: 1,
    youtubeSearch: { query: 'Europa ocean JWST' },
    opportunityRadar: { query: 'Europa plume breakout' },
  });

  // Accepted via acceptedRequestIds even when latest package ID changed
  const accepted = validateAndImportDiscoveryResponse({
    rawText: responseBody,
    topic: 'Europa Ocean',
    expectedRequestId: 'disc_r1_fixed_id_02',
    acceptedRequestIds: ['disc_r1_fixed_id_01', 'disc_r1_fixed_id_02'],
    expectedProjectFingerprint: fp,
    expectedRoundIndex: 1,
  });
  assert.equal(accepted.ok, true);
  assert.equal(accepted.matchedRequestId, 'disc_r1_fixed_id_01');

  // Foreign ID MUST still be rejected
  const foreign = validateAndImportDiscoveryResponse({
    rawText: responseBody,
    topic: 'Europa Ocean',
    expectedRequestId: 'disc_r1_other_99',
    acceptedRequestIds: ['disc_r1_other_99'],
    expectedProjectFingerprint: fp,
    expectedRoundIndex: 1,
  });
  assert.equal(foreign.ok, false);

  // Follow-up & Stage D also accept acceptedRequestIds and return matchedRequestId
  const fupRes = validateAndImportFollowupResponse({
    rawText: JSON.stringify({
      packageType: 'mohsen-scout-external-ai-response',
      schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
      requestId: 'fup_r2_old',
      projectFingerprint: fp,
      stage: 'followup',
      roundIndex: 2,
      gapProgress: [{ gapId: 'gap_1', status: 'resolved', summary: 'Added NASA release.' }],
    }),
    expectedRequestId: 'fup_r2_new',
    acceptedRequestIds: ['fup_r2_old', 'fup_r2_new'],
    expectedProjectFingerprint: fp,
    expectedRoundIndex: 2,
  });
  assert.equal(fupRes.ok, true);
  assert.equal(fupRes.matchedRequestId, 'fup_r2_old');

  const audRes = validateAndImportScriptAuditResponse({
    rawText: JSON.stringify({
      packageType: 'mohsen-scout-external-ai-response',
      schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
      requestId: 'aud_r1_old',
      projectFingerprint: fp,
      stage: 'script_audit',
      overallScore: 86,
      humanScore: 84,
      rhythmScore: 88,
      epistemicScore: 90,
      ttsScore: 85,
      issues: [],
      fixPromptEn: '',
    }),
    expectedRequestId: 'aud_r1_new',
    acceptedRequestIds: ['aud_r1_old', 'aud_r1_new'],
    expectedProjectFingerprint: fp,
  });
  assert.equal(audRes.ok, true);
  assert.equal(audRes.matchedRequestId, 'aud_r1_old');
});

void test('14. Stage A, Stage B, Follow-up, and Stage D packages all require ONE downloadable .json file with no markdown escapes', () => {
  const fp = 'fp_r1_download_contract';
  const session = makeSession(fp);
  const disc = buildDiscoveryRequestPackage({
    projectId: 'proj_dl',
    topic: 'Magnetar Flares',
    useResearchIdentityFingerprint: true,
  });
  assert.ok(disc.content.includes('stage_a_discovery_response.json'));
  assert.ok(disc.content.includes('EXACTLY ONE downloadable UTF-8 JSON file'));
  assert.ok(disc.content.includes('ZERO Markdown backslash escapes'));

  const cur = buildCurationRequestPackage({
    projectId: 'proj_dl',
    topic: 'Magnetar Flares',
    snapshot: makeSnapshot('dl', 2),
    useResearchIdentityFingerprint: true,
  });
  assert.ok(cur.content.includes('stage_b_curation_response.json'));
  assert.ok(cur.content.includes('EXACTLY ONE downloadable UTF-8 JSON file'));

  const fup = buildFollowupRequestPackage({
    projectId: 'proj_dl',
    topic: 'Magnetar Flares',
    session,
    gaps: ['Need newer primary ApJ reference.'],
    useResearchIdentityFingerprint: true,
  });
  assert.ok(fup.content.includes('followup_r2_response.json'));
  assert.ok(fup.content.includes('EXACTLY ONE downloadable UTF-8 JSON file'));

  const audit = auditEnglishScriptForHumanAndTts('Short test script sentence.', {
    mode: 'short',
    targetLength: '45-60s',
  });
  const audPkg = buildScriptAuditRequestPackage({
    projectId: 'proj_dl',
    topic: 'Magnetar Flares',
    scriptText: 'Short test script sentence.',
    localAudit: audit,
    useResearchIdentityFingerprint: true,
  });
  assert.ok(audPkg.content.includes('stage_d_script_audit_response.json'));
  assert.ok(audPkg.content.includes('EXACTLY ONE downloadable UTF-8 JSON file'));
});

void test('15. Android export uses direct MediaStore Downloads and FileProvider share before SAF, and UI exposes clean Copy/Download and Paste/Upload pairs', () => {
  const ioSrc = fs.readFileSync('lib/scout/text-file-io.ts', 'utf8');
  const dlIdx = ioSrc.indexOf('saveAndroidTextToDownloads');
  const streamIdx = ioSrc.indexOf('shareAndroidTextFile');
  const safIdx = ioSrc.indexOf('requestDirectoryPermissionsAsync');
  assert.ok(dlIdx > 0 && streamIdx > dlIdx && safIdx > streamIdx);

  const pipelineSrc = fs.readFileSync('components/scout/ManualResearchPipelineCard.tsx', 'utf8');
  assert.ok(pipelineSrc.includes('title="کپی"'));
  assert.ok(pipelineSrc.includes('title="دریافت"'));
  assert.ok(pipelineSrc.includes('title="چسباندن"'));
  assert.ok(pipelineSrc.includes('title="آپلود"'));
  assert.ok(pipelineSrc.includes('resolveReusableRequestId'));
  assert.ok(pipelineSrc.includes('collectAcceptedRequestIds'));

  const studioSrc = fs.readFileSync('components/scout/ProjectPromptStudio.tsx', 'utf8');
  assert.ok(studioSrc.includes('title="دریافت"'));
  assert.ok(studioSrc.includes('title="چسباندن"'));
  assert.ok(studioSrc.includes('title="آپلود"'));
  assert.ok(studioSrc.includes('storedResearchSession'));
  assert.ok(studioSrc.includes('phase1SafCandidates'));
  assert.ok(studioSrc.includes('scriptCheckSafCandidates'));
  assert.ok(studioSrc.includes('کپی مرجع هویت V2.1'));
  assert.ok(studioSrc.includes('کپی راهنمای صدای v4'));
  assert.equal(studioSrc.includes('Share.share'), false);
});

void test('16. mergeSnapshots preserves linkage metadata, buildFourEngineSnapshot handles sparse inputs, and Stage B accepts normalized label synonyms', () => {
  const fp = 'fp_r1_merge_test';
  const prevSnap: FourEngineResearchSnapshot = {
    ...makeSnapshot('prev', 1),
    planRequestId: 'disc_r1_keep_me',
    planFingerprint: fp,
    planSource: 'external_ai_validated',
  };
  const nextSnap: FourEngineResearchSnapshot = {
    ...makeSnapshot('next', 1),
    planRequestId: 'fup_r2_keep_me',
    planFingerprint: fp,
    planSource: 'external_ai_validated',
  };
  const merged = mergeSnapshots(prevSnap, nextSnap);
  assert.equal(merged?.planRequestId, 'fup_r2_keep_me');
  assert.equal(merged?.planFingerprint, fp);
  assert.equal(merged?.planSource, 'external_ai_validated');

  const sparse = buildFourEngineSnapshot({
    youtubeVideos: [],
    radarAnalysis: null,
    pythonTopic: 'Europa',
    pythonResponse: null,
    channelTargets: [],
    channelAnalyses: [],
    channelErrors: [],
    planRequestId: 'disc_r1_sparse',
    planFingerprint: fp,
    planSource: 'external_ai_validated',
  });
  assert.equal(sparse.planRequestId, 'disc_r1_sparse');

  const escapedWithDashAndParens =
    '\\{\\"packageType\\":\\"mohsen-scout-external-ai-response\\",\\"note\\":\\"2025\\-05 \\(JWST\\)\\"\\}';
  const recovered = extractJsonPayloadFromImportText(
    escapedWithDashAndParens.replaceAll('\\"', '"'),
  );
  assert.equal(recovered.ok, true);
  if (recovered.ok) {
    assert.equal(recovered.data.note, '2025-05 (JWST)');
  }

  const curPkg = buildCurationRequestPackage({
    projectId: 'proj_syn',
    topic: 'Europa Ocean',
    snapshot: nextSnap,
    useResearchIdentityFingerprint: true,
    requestId: 'cur_r1_syn',
  });
  const curFp = curPkg.metadata.researchFingerprint ?? curPkg.metadata.projectFingerprint;
  const firstYtId = nextSnap.youtubeSearch.records[0].videoId;
  const firstChId = nextSnap.channelAnalyzer.channels[0].channelId;

  const curationRes = validateAndImportCurationResponse({
    rawText: JSON.stringify({
      packageType: 'mohsen-scout-external-ai-response',
      schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
      requestId: 'cur_r1_syn',
      projectFingerprint: curFp,
      stage: 'curation',
      roundIndex: 1,
      qualityPassed: true,
      engineCoverage: [
        {
          engineId: 'youtubeSearch',
          receivedCount: nextSnap.youtubeSearch.records.length,
          relevantCount: 1,
          rejectedCount: Math.max(0, nextSnap.youtubeSearch.records.length - 1),
        },
        {
          engineId: 'opportunityRadar',
          receivedCount: nextSnap.opportunityRadar.records.length,
          relevantCount: 0,
          rejectedCount: nextSnap.opportunityRadar.records.length,
        },
        {
          engineId: 'pythonScout',
          receivedCount: nextSnap.pythonScout.records.length,
          relevantCount: 0,
          rejectedCount: nextSnap.pythonScout.records.length,
        },
        {
          engineId: 'channelAnalyzer',
          receivedCount: nextSnap.channelAnalyzer.channels.length,
          relevantCount: 1,
          rejectedCount: Math.max(0, nextSnap.channelAnalyzer.channels.length - 1),
        },
      ],
      selectedRecords: [
        {
          engineId: 'youtubeSearch',
          recordId: firstYtId,
          role: 'competitor',
          reason: 'Direct benchmark',
        },
        {
          engineId: 'channelAnalyzer',
          recordId: firstChId,
          role: 'authority_channel',
          reason: 'Channel reference',
        },
      ],
      externalSources: [
        {
          title: 'NASA Europa Release',
          url: 'https://science.nasa.gov/mission/europa-clipper/',
          publisher: 'NASA',
          sourceType: 'official_release',
          epistemicStatus: 'official_release',
        },
        {
          title: 'Preprint Model Study',
          url: 'https://arxiv.org/abs/2501.00001',
          publisher: 'arXiv',
          sourceType: 'arxiv_preprint',
          epistemicStatus: 'preliminary',
        },
      ],
      factClaims: [
        {
          claim: 'Europa tidal heating maintains a subsurface liquid water ocean.',
          epistemicStatus: 'official_release',
          evidenceRefs: ['https://science.nasa.gov/mission/europa-clipper/'],
        },
      ],
    }),
    expectedRequestId: 'cur_r1_syn',
    expectedProjectFingerprint: curFp,
    expectedRoundIndex: 1,
    snapshot: nextSnap,
  });
  assert.equal(curationRes.ok, true);
  assert.equal(curationRes.externalSources[0]?.sourceType, 'institutional');
  assert.equal(curationRes.externalSources[0]?.epistemicStatus, 'measured');
  assert.equal(curationRes.externalSources[1]?.sourceType, 'preprint');
  assert.equal(curationRes.externalSources[1]?.peerReviewed, false);
});

void test('17. Phase 1 parser extracts Opening CosyVoice code variants and two-file consistency stops clean footer labels without blank line', () => {
  const phase1Text = [
    '### Option A',
    '1. **Winning Title:** Why Europa Has Twice Earth Ocean Water',
    '- **Thumbnail Text:** BURIED OCEAN',
    '- **Thumbnail Visual:** Ice shell cracking over glowing blue plume',
    '- **0-5s Spoken Hook:** Two miles beneath frozen ice sits a global sea.',
    '- **Opening CosyVoice code:** C',
  ].join('\n');
  const parsed = parsePhase1PackagingResponse(phase1Text);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0]?.title, 'Why Europa Has Twice Earth Ocean Water');
  assert.equal(parsed[0]?.openingCode, '[COSYVOICE C]');

  const cosyNoBlankBeforeFooter = [
    'Title: Why Europa Hides an Ocean',
    'Thumbnail Text: BURIED OCEAN',
    '[00:00-00:15] | Section: Hook | Code: [COSYVOICE B] | Speaker: Mohsen | Speed: 1.00x',
    'Instruction: Speak with calm scientific intrigue.',
    'Text to synthesize: Jupiter squeezes Europa every orbit. That tidal friction melts ice below.',
    '[00:15-00:35] | Section: Mechanism | Code: [COSYVOICE D] | Speaker: Mohsen | Speed: 1.00x',
    'Instruction: Speak with steady documentary focus.',
    'Text to synthesize: Scientists spotted faint water plumes. New flybys will sample them.',
    'Description: Full breakdown.',
    '00:00 Hook',
    'Tags: Europa, NASA, ocean',
    'Hashtags: #Europa #Space',
  ].join('\n');
  const cleanMatching = [
    'Jupiter squeezes Europa every orbit. That tidal friction melts ice below.',
    'Scientists spotted faint water plumes. New flybys will sample them.',
  ].join('\n\n');

  const consistency = validateTwoFileNarrationConsistency(cosyNoBlankBeforeFooter, cleanMatching, {
    allowBriefInstructions: true,
  });
  assert.equal(consistency.ok, true);
  assert.equal(consistency.exactOrderedMatch, true);
  assert.equal(consistency.matchedSentenceCount, 4);
  assert.equal(consistency.cosySentenceCount, 4);
});

void test('18. Stage 4 and Studio prompt gate fail closed across Stages 1->2->3->4 until all prerequisites pass', () => {
  const fp = 'fp_r1_stage4_lock';
  // Empty / Stage 1 package exported ONLY -> blocked at Stage 1
  const onlyPkgSession: ExternalResearchSession = {
    ...makeSession(fp),
    packages: [
      {
        requestId: 'req_disc_only',
        stage: 'discovery',
        roundIndex: 1,
        projectFingerprint: fp,
        researchFingerprint: fp,
        createdAt: '2026-02-01T00:00:00Z',
        schemaVersion: '2.0',
        packageVersion: '2.0',
        byteSize: 512,
      },
    ],
    imports: [],
    plan: makePlan({
      source: 'local_default',
      approvedRequestId: undefined,
      approvedFingerprint: fp,
    }),
    researchSnapshot: undefined,
  };
  const s4Blocked1 = verifyStage4Authorization({
    session: onlyPkgSession,
    currentFingerprint: fp,
  });
  assert.equal(s4Blocked1.authorized, false);
  assert.equal(s4Blocked1.blockedByStage, 1);

  const stepperBlocked1 = derivePipelineStepperState({
    session: onlyPkgSession,
    currentFingerprint: fp,
    gateSufficiencyMet: false,
  });
  assert.equal(stepperBlocked1.stage4Auth.authorized, false);
  assert.equal(stepperBlocked1.stage4Auth.blockedByStage, 1);

  // Stage 1 valid import, NO linked snapshot -> blocked at Stage 2
  const stage1DoneSession: ExternalResearchSession = {
    ...onlyPkgSession,
    imports: [
      {
        id: 'disc_req_disc_only',
        requestId: 'req_disc_only',
        stage: 'discovery',
        roundIndex: 1,
        projectFingerprint: fp,
        researchFingerprint: fp,
        importedAt: '2026-02-01T00:02:00Z',
        valid: true,
        errors: [],
        warnings: [],
      },
    ],
    plan: makePlan({
      source: 'external_ai_validated',
      approvedRequestId: 'req_disc_only',
      approvedRoundIndex: 1,
      approvedFingerprint: fp,
    }),
  };
  const s4Blocked2 = verifyStage4Authorization({
    session: stage1DoneSession,
    currentFingerprint: fp,
  });
  assert.equal(s4Blocked2.authorized, false);
  assert.equal(s4Blocked2.blockedByStage, 2);

  // Snapshot linked, NO Stage 3 curation -> blocked at Stage 3
  const stage2DoneSession: ExternalResearchSession = {
    ...stage1DoneSession,
    researchSnapshot: makeSnapshot('s2', 5, { requestId: 'req_disc_only', fingerprint: fp }),
  };
  const s4Blocked3 = verifyStage4Authorization({
    session: stage2DoneSession,
    currentFingerprint: fp,
  });
  assert.equal(s4Blocked3.authorized, false);
  assert.equal(s4Blocked3.blockedByStage, 3);

  const promptBlocked3 = verifyPromptGenerationAuthorization({
    promptSourceMode: 'research',
    session: stage2DoneSession,
    currentFingerprint: fp,
    gateSufficiencyMet: true,
  });
  assert.equal(promptBlocked3.authorized, false);
  assert.equal(promptBlocked3.missingStage, 3);

  // Stage 3 curation valid, gateSufficiencyMet=false -> Stage 4 UI unlocked, Studio blocked at Stage 4
  const stage3DoneSession: ExternalResearchSession = {
    ...stage2DoneSession,
    packages: [
      ...(stage2DoneSession.packages ?? []),
      {
        requestId: 'req_cur_1',
        stage: 'curation',
        roundIndex: 1,
        projectFingerprint: fp,
        researchFingerprint: fp,
        createdAt: '2026-02-01T00:05:00Z',
        schemaVersion: '2.0',
        packageVersion: '2.0',
        byteSize: 1024,
      },
    ],
    imports: [
      ...(stage2DoneSession.imports ?? []),
      {
        id: 'cur_req_cur_1',
        requestId: 'req_cur_1',
        stage: 'curation',
        roundIndex: 1,
        projectFingerprint: fp,
        researchFingerprint: fp,
        importedAt: '2026-02-01T00:07:00Z',
        valid: true,
        errors: [],
        warnings: [],
      },
    ],
  };
  const s4Unlocked = verifyStage4Authorization({
    session: stage3DoneSession,
    currentFingerprint: fp,
  });
  assert.equal(s4Unlocked.authorized, true);
  assert.equal(s4Unlocked.blockedByStage, null);

  const promptBlocked4 = verifyPromptGenerationAuthorization({
    promptSourceMode: 'research',
    session: stage3DoneSession,
    currentFingerprint: fp,
    gateSufficiencyMet: false,
  });
  assert.equal(promptBlocked4.authorized, false);
  assert.equal(promptBlocked4.missingStage, 4);

  // All 4 stages + gate pass -> Studio unlocked; Manual mode ALWAYS unlocked
  const promptUnlocked = verifyPromptGenerationAuthorization({
    promptSourceMode: 'research',
    session: stage3DoneSession,
    currentFingerprint: fp,
    gateSufficiencyMet: true,
  });
  assert.equal(promptUnlocked.authorized, true);
  assert.equal(promptUnlocked.missingStage, null);

  const manualAlwaysOk = verifyPromptGenerationAuthorization({
    promptSourceMode: 'manual',
    session: null,
    currentFingerprint: fp,
    gateSufficiencyMet: false,
  });
  assert.equal(manualAlwaysOk.authorized, true);
  assert.equal(manualAlwaysOk.mode, 'manual');
});

void test('19. Deterministic Internal Brain performs Persian concept expansion, coherence scoring, and cross-engine synthesis', () => {
  const profile = buildTopicSemanticProfile(
    'آیا زیر یخ قمر اروپا اقیانوس وجود دارد؟',
    'ماموریت Europa Clipper ناسا و شکاف‌های یخی',
  );
  assert.equal(profile.hasPersianInput, true);
  assert.ok(profile.mappedConcepts.some((c) => /europa/i.test(c)));
  assert.ok(profile.englishTopicSeed.toLowerCase().includes('europa'));

  const fallbacks = buildSmartEnglishFallbackQueries('ماده تاریک در کیهان', '', [
    'dark matter documentary',
  ]);
  assert.ok(fallbacks.length >= 2);
  assert.ok(fallbacks.every((q) => !hasPersianScriptInString(q)));
  assert.ok(!fallbacks.some((q) => q.toLowerCase() === 'dark matter documentary'));

  const relevantScore = scoreCandidateCoherence(profile, {
    title: 'NASA Europa Clipper Reveals Subsurface Ocean Evidence Under Ice',
    channel: 'Astrum',
    durationSec: 840,
    views: 320_000,
    viewsPerSub: 1.8,
  });
  const offTopicScore = scoreCandidateCoherence(profile, {
    title: 'Europa League Final Highlights 2026 | Real Madrid vs Arsenal',
    channel: 'SportsTV',
    durationSec: 320,
    views: 900_000,
  });
  assert.equal(relevantScore.isRelevant, true);
  assert.equal(relevantScore.isNoise, false);
  assert.ok(relevantScore.score > offTopicScore.score + 30);
  assert.equal(offTopicScore.isNoise, true);

  // Cross-engine synthesis finds corroborated video, top documentary channel, and audience questions
  const baseSnap = makeSnapshot('brain', 1);
  const synSnap: FourEngineResearchSnapshot = {
    ...baseSnap,
    youtubeSearch: {
      ...baseSnap.youtubeSearch,
      query: 'europa moon subsurface ocean nasa',
      records: [
        {
          ...baseSnap.youtubeSearch.records[0],
          videoId: 'vid_eur_1',
          title: 'Why Europa Hides an Ocean Twice Earth Size',
          channel: 'Astrum',
          channelId: 'UC_astrum_test',
          views: 420_000,
        },
        {
          ...baseSnap.youtubeSearch.records[0],
          videoId: 'vid_noise_1',
          title: 'Europa League Match Highlights Football',
          channel: 'MatchHub',
          channelId: 'UC_noise_test',
          views: 800_000,
        },
      ],
    },
    opportunityRadar: {
      ...baseSnap.opportunityRadar,
      query: 'europa clipper ocean plume',
      records: [
        {
          videoId: 'vid_eur_1',
          url: 'https://www.youtube.com/watch?v=vid_eur_1',
          title: 'Why Europa Hides an Ocean Twice Earth Size',
          channel: 'Astrum',
          channelId: 'UC_astrum_test',
          publishedAt: '2026-01-10T00:00:00Z',
          views: 420_000,
          viewsPerDay: 6000,
          subscribers: 200_000,
          viewsPerSub: 2.1,
          durationSeconds: 860,
          engagementRatePct: 4.5,
          momentumScore: 88,
          band: 'breakout',
          relativeToMedian: 3.2,
          baselineKind: 'topic_median',
          sampleConfidence: 'high',
          query: 'europa clipper ocean plume',
          retrievedAt: '2026-02-01T00:00:00Z',
        },
      ],
    },
    videoIntelligence: {
      status: 'ok',
      errors: [],
      records: [
        {
          videoId: 'vid_eur_1',
          title: 'Why Europa Hides an Ocean Twice Earth Size',
          url: 'https://www.youtube.com/watch?v=vid_eur_1',
          channel: 'Astrum',
          description: 'Subsurface liquid ocean evidence under Europa ice.',
          topComments: [
            'How thick is the ice shell above the liquid ocean on Europa?',
            'Nice video!',
          ],
          chapters: [{ timestamp: '00:00', title: 'Ice Shell Puzzle' }],
          openingHook: 'Tidal heating keeps water liquid beneath kilometers of ice.',
          transcriptExcerpt: 'Tidal heating keeps water liquid beneath kilometers of ice.',
          wordCount: 9,
          transcriptSource: 'captions',
          retrievedAt: '2026-02-01T00:00:00Z',
          fromCache: false,
        },
      ],
    },
  };

  const report = synthesizeFourEngineBrain({
    snapshot: synSnap,
    topic: 'قمر اروپا و اقیانوس پنهان',
  });
  assert.equal(report.corroboratedVideos.length, 1);
  assert.equal(report.corroboratedVideos[0]?.videoId, 'vid_eur_1');
  assert.equal(report.rankedChannels[0]?.title, 'Astrum');
  assert.equal(report.audienceQuestions.length, 1);
  assert.ok(report.audienceQuestions[0]?.includes('ice shell'));
  assert.equal(report.engineMetrics.youtubeSearch.noiseCount, 1);

  const formattedForAi = formatFourEngineSnapshotForExternalAi(synSnap);
  const parsedFormatted: unknown = JSON.parse(formattedForAi);
  assert.ok(
    typeof parsedFormatted === 'object' &&
      parsedFormatted !== null &&
      'localBrainPreAnalysis' in parsedFormatted,
  );
});

void test('20. WorkspaceBrain assesses cross-tab cache hits, topic drift, next action, and coordinator ranks corroborated channels first', () => {
  const proj: ResearchProject = {
    id: 'p_brain',
    name: 'Europa Ocean',
    description: 'NASA Europa Clipper subsurface ocean science',
    storyIds: [],
    videoIds: [],
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
  };
  const nowMs = 1_750_000_000_000;
  const assessment = assessWorkspaceBrainState({
    project: proj,
    prefs: {
      workflow: 'single',
      mode: 'long',
      longLength: '12-15m',
      tone: 'scientific',
      audienceDepth: 'deep',
      pillar: 'worlds_beyond_earth',
      narrativeMode: 'investigation',
      productionLevel: 'standard',
      settingsConfirmedAt: nowMs - 1000,
      updatedAt: nowMs - 1000,
    },
    session: null,
    currentFingerprint: 'fp_r1_proj_brain',
    hasYtKey: true,
    nowMs,
    tabCaches: {
      lastSearch: {
        query: 'NASA Europa subsurface ocean',
        options: {
          order: 'relevance',
          duration: 'medium',
          days: 365,
          count: 25,
        },
        items: [
          {
            id: 'v1',
            title: 'Europa Ocean Discovery',
            description: 'Subsurface liquid ocean evidence on Europa.',
            channel: 'Astrum',
            channelId: 'UC1',
            date: '2026-01-01T00:00:00Z',
            duration: '12:00',
            stats: [{ label: 'Views', count: '100K' }],
          },
        ],
        savedAt: nowMs - 3600_000,
      },
      lastRadar: {
        query: 'Cooking pasta italian recipe',
        order: 'viewCount',
        duration: 'medium',
        days: 365,
        items: [
          {
            id: 'v2',
            title: 'Best Pasta Sauce Recipe',
            description: 'Homemade Italian pasta sauce.',
            channel: 'ChefLab',
            channelId: 'UC2',
            date: '2026-01-01T00:00:00Z',
            duration: '08:00',
            stats: [{ label: 'Views', count: '900K' }],
          },
        ],
        savedAt: nowMs - 3600_000,
      },
    },
  });
  assert.equal(assessment.matchedCacheCount, 1);
  assert.equal(assessment.engineTabMatches[0]?.status, 'matched_fresh');
  assert.equal(assessment.engineTabMatches[1]?.status, 'different_topic');
  assert.equal(assessment.nextAction.target, 'stage1_export');

  // Coordinator ranks relevant corroborated channels ahead of off-topic channels
  const ytList: Video[] = [
    {
      id: 'off1',
      title: 'Best Gaming PC Build 2026',
      description: 'RTX gaming pc build guide.',
      channel: 'TechNoise',
      channelId: 'UC_NOISE_1',
      date: '2026-01-02T00:00:00Z',
      duration: '10:00',
      stats: [{ label: 'Views', count: '500K' }],
    },
    {
      id: 'rel1',
      title: 'Europa Clipper Ice Shell Ocean Mechanism',
      description: 'NASA Europa Clipper tidal heating and ocean chemistry.',
      channel: 'DeepSpaceChannel',
      channelId: 'UC_SPACE_1',
      date: '2026-01-05T00:00:00Z',
      duration: '14:00',
      stats: [{ label: 'Views', count: '150K' }],
    },
  ];
  const discovered = discoverTopChannelsFromLocalData({
    ytVideos: ytList,
    radarAnalysis: null,
    pythonResponse: null,
    existingTargets: [],
    topic: 'Europa Ocean NASA',
  });
  assert.equal(discovered.targets[0], 'UC_SPACE_1');
});

void test('21. UI wiring enforces Stage 4 gate, Studio prompt lock, and cross-tab brain visibility', () => {
  const pipelineSrc = fs.readFileSync('components/scout/ManualResearchPipelineCard.tsx', 'utf8');
  assert.ok(pipelineSrc.includes('verifyStage4Authorization'));
  assert.ok(pipelineSrc.includes('assessWorkspaceBrainState'));
  assert.ok(pipelineSrc.includes('buildTopicSemanticProfile'));

  const studioSrc = fs.readFileSync('components/scout/ProjectPromptStudio.tsx', 'utf8');
  assert.ok(studioSrc.includes('verifyPromptGenerationAuthorization'));
  assert.ok(studioSrc.includes('assessWorkspaceBrainState'));
  assert.ok(studioSrc.includes('!promptAuth.authorized'));

  const librarySrc = fs.readFileSync('app/(tabs)/library.tsx', 'utf8');
  assert.ok(librarySrc.includes('assessWorkspaceBrainState'));
  assert.ok(librarySrc.includes('projectBrains'));
});

function hasPersianScriptInString(input: string): boolean {
  return /[\u0600-\u06FF]/.test(input);
}
