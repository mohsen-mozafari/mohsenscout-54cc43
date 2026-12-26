import assert from 'node:assert/strict';
import test from 'node:test';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { buildChannelAnalysis, type ChannelAnalysis } from '../lib/scout/channel-analysis';
import { computeChannelSummary, computeVideoRows } from '../lib/scout/vendor/tubescope/lib/metrics';
import { getCosyVoiceInstruction } from '../lib/scout/channel-blueprint';
import {
  hasValidEnglishSearchQuery,
  validateAndImportCurationResponse,
  validateAndImportDiscoveryResponse,
  validateAndImportFollowupResponse,
  validateAndImportScriptAuditResponse,
} from '../lib/scout/external-research-import';
import {
  PACKAGE_TYPE_RESPONSE,
  buildCurationRequestPackage,
  buildFollowupRequestPackage,
  buildScriptAuditRequestPackage,
  computeResearchIdentityFingerprintFromPrefs,
} from '../lib/scout/external-research-package';
import {
  buildFourEngineSnapshot,
  formatFourEngineSnapshotForPrompt,
} from '../lib/scout/four-engine-research';
import {
  auditEnglishScriptForHumanAndTts,
  validateTwoFileNarrationConsistency,
} from '../lib/scout/humanizer-audit';
import {
  derivePipelineStepperState,
  verifyStage1Authorization,
  verifyStage4Authorization,
} from '../lib/scout/pipeline-guard';
import { usePipelineRuntime } from '../lib/scout/pipeline-runtime-store';
import { analyzeOpportunityVideos } from '../lib/scout/opportunity';
import { LARGE_PROMPT_CHAR_LIMIT, buildProjectPrompt } from '../lib/scout/project-prompt';
import {
  buildFilteredExternalFixPrompt,
  resolveTwoFileAuditPair,
} from '../lib/scout/prompt-studio';
import { buildTopicSemanticProfile } from '../lib/scout/research-brain';
import {
  discoverTopChannelsFromLocalData,
  estimateCoordinatorQuotaUnits,
  evaluateLocalCompletenessGate,
  runFourLocalEnginesFromPlan,
} from '../lib/scout/research-coordinator';
import { RESEARCH_PACKAGE_SCHEMA_VERSION } from '../lib/scout/research-engine-catalog';
import { mergeProjectResearchSessions } from '../lib/scout/research-quality-helpers';
import { useResearch } from '../lib/scout/research-store';
import type {
  EngineExecutionPlan,
  ExternalResearchSession,
  FourEngineResearchSnapshot,
  ProjectStudioPrefs,
} from '../lib/scout/research-types';
import type { ResearchProject } from '../lib/scout/research-utils';
import type { Video } from '../lib/scout/youtube';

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
    requireWebVerification: true,
    includeChannelIdentity: true,
    includeCosyVoicePlan: true,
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
        analyzeOpportunityVideos([makeVideo(`rad_${q.slice(0, 6)}`, q, 'Astrophysics', 'UCastro')]),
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
    merged.externalSources.some((s) => s.url.includes('nasa.gov/universe/exoplanets/k2-18b-webb')),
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
  assert.deepEqual(okRes.data?.episodeBrief?.openQuestions, ['Does MIRI show DMS at 8.5 microns?']);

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
    includeChannelIdentity: true,
    includeCosyVoicePlan: true,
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
    includeChannelIdentity: true,
    includeCosyVoicePlan: true,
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
  // BUG-22 (superseded by V3 #12): Non-English previous episode titles preserved with annotation
  assert.match(built.prompt, /راز کیهان فارسی \(non-English prior episode title\)/);
  assert.ok(built.prompt.includes('Why JWST Saw Methane on K2-18b'));
});

// --- BUG-24 through BUG-33 ---

void test('BUG-24..30: Humanizer/Viral/Epistemic/CosyVoice/TTS audits catch all new defect classes', () => {
  // BUG-24: Throat-clearing opener & empty hype & monotone stretch
  const weakHookScript = [
    "In today's video, we are going to explore a cosmic mystery that will blow your mind!",
    'Let us dive into the fascinating world of exoplanet spectroscopy right now.',
    Array.from(
      { length: 24 },
      (_, i) =>
        `Sentence number ${i + 1} states another uniform declarative astrophysical measurement value with twelve solid words inside.`,
    ).join(' '),
  ].join('\n\n');
  const viralAudit = auditEnglishScriptForHumanAndTts(weakHookScript, {
    useRawInput: true,
    mode: 'long',
  });
  assert.ok(viralAudit.findings.some((f) => f.id === 'throat-clearing-opener'));
  assert.ok(viralAudit.findings.some((f) => f.id === 'empty-clickbait-hype'));
  assert.ok(viralAudit.findings.some((f) => f.id === 'monotone-expository-stretch'));

  // BUG-25: Non-em-dash negative parallelism, WP:AISIGNS puffery, tricolon stacking, low lexical diversity
  const aiSlopScript = [
    'This spectrum is less about distance and more about atmospheric chemistry.',
    'It is not just noise, but a signature that stands as a testament to cosmic biology.',
    'Webb plays a pivotal role with enduring legacy in this rich tapestry of intricate interplay.',
    'Gas, pressure, and light shift together. Heat, dust, and wind alter every line.',
    ...Array.from(
      { length: 10 },
      () => 'Light moves across dense cold gas layers slowly while cold gas scatters light.',
    ),
  ].join(' ');
  const slopAudit = auditEnglishScriptForHumanAndTts(aiSlopScript, {
    useRawInput: true,
    mode: 'long',
  });
  const aiClicheFinding = slopAudit.findings.find((f) => f.id === 'ai-cliches');
  assert.ok(aiClicheFinding);
  assert.match(aiClicheFinding.examples.join(' | '), /formula contrast|WP:AISIGNS puffery/i);
  assert.ok(slopAudit.findings.some((f) => f.id === 'tricolon-stacking'));
  assert.ok(slopAudit.findings.some((f) => f.id === 'low-lexical-diversity'));

  // BUG-26: Expanded epistemic overclaim & missing hedging
  const overclaimScript =
    'There is no doubt anywhere that this gas proves extraterrestrial aliens live under the clouds. ' +
    Array.from(
      { length: 12 },
      () =>
        'The infrared signal shows that the planet contains an ocean beneath dark clouds and proves that biology formed when methane entered the atmosphere.',
    ).join(' ');
  const epistemicAudit = auditEnglishScriptForHumanAndTts(overclaimScript, {
    useRawInput: true,
    mode: 'long',
  });
  assert.ok(epistemicAudit.findings.some((f) => f.id === 'epistemic-overclaim'));
  assert.ok(epistemicAudit.findings.some((f) => f.id === 'missing-epistemic-hedging'));

  // BUG-27: Scrambled Instruction tokens rejected via ordered LCS check
  const canonical = getCosyVoiceInstruction('A').enInstruction;
  const scrambled = canonical.split(/\s+/).toReversed().join(' ');
  const cosyScrambled = [
    '[00:00–00:12] [COSYVOICE A — Opening Hook]',
    `Instruction: ${scrambled}`,
    'Text to synthesize: A single spectrum sparked a sharp debate about methane and carbon dioxide.',
  ].join('\n');
  const cleanMatch = 'A single spectrum sparked a sharp debate about methane and carbon dioxide.';
  const scrambledParity = validateTwoFileNarrationConsistency(cosyScrambled, cleanMatch);
  assert.equal(scrambledParity.ok, false);
  assert.ok(scrambledParity.issues.some((i) => i.id === 'short-or-code-only-instruction'));

  // BUG-28: YouTube Chapter footer cutoff inside CosyVoice parser
  const cosyWithChapters = [
    '[00:00–00:12] [COSYVOICE A — Opening Hook]',
    `Instruction: ${canonical}`,
    'Text to synthesize: A single spectrum sparked a sharp debate about methane and carbon dioxide.',
    '',
    '00:00 Opening Hook',
    '00:12 Why Methane Matters',
  ].join('\n');
  const chapterParity = validateTwoFileNarrationConsistency(cosyWithChapters, cleanMatch);
  assert.equal(chapterParity.ok, true, chapterParity.issues.map((i) => i.detailFa).join('; '));

  // BUG-29: Visual overlay tags & [PAUSE] rejected inside Clean & CosyVoice spoken text
  const dirtyClean = 'JWST measured [OBSERVED IMAGE] methane bands [PAUSE] at three microns.';
  const dirtyCleanAudit = auditEnglishScriptForHumanAndTts(dirtyClean, { useRawInput: true });
  assert.ok(dirtyCleanAudit.findings.some((f) => f.id === 'unsupported-pause-tag'));

  const cosyForbiddenTag = [
    '[00:00–00:12] [COSYVOICE A — Opening Hook]',
    `Instruction: ${canonical}`,
    'Text to synthesize: JWST measured [OBSERVED IMAGE] methane bands cleanly.',
  ].join('\n');
  const forbiddenParity = validateTwoFileNarrationConsistency(
    cosyForbiddenTag,
    'JWST measured methane bands cleanly.',
  );
  assert.ok(forbiddenParity.issues.some((i) => i.id === 'forbidden-cosy-inline-tag'));

  // BUG-30: Scientific notation, attached units, superscripts, and comparison operators caught in TTS check
  const dirtyTts =
    'Density reaches 1e-5 kg/m³ over 4.6 Gyr at ±2 ppm across 1.2 AU with <5% error.';
  const ttsAudit = auditEnglishScriptForHumanAndTts(dirtyTts, { useRawInput: true });
  assert.ok(ttsAudit.findings.some((f) => f.id === 'tts-symbols-and-parens'));
});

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
    localAudit: auditEnglishScriptForHumanAndTts('Clean script line for audit package check.', {
      useRawInput: true,
    }),
  });
  assert.equal(PERSIAN_RE.test(pkg.content), false);
  assert.match(pkg.content, /hookAndRetentionEnergy/);
  assert.match(pkg.content, /curiosity re-hooks every 60[–-]90s/i);
});
