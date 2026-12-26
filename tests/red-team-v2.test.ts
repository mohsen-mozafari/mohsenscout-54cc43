import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { buildChannelAnalysis, type ChannelAnalysis } from '../lib/scout/channel-analysis';
import { getCosyVoiceInstruction, getProductionLevelMeta } from '../lib/scout/channel-blueprint';
import {
  validateAndImportCurationResponse,
  validateAndImportDiscoveryResponse,
  validateAndImportFollowupResponse,
  validateAndImportScriptAuditResponse,
} from '../lib/scout/external-research-import';
import {
  PACKAGE_TYPE_RESPONSE,
  buildCurationRequestPackage,
  buildDiscoveryRequestPackage,
  buildFollowupRequestPackage,
  buildScriptAuditRequestPackage,
  computeResearchIdentityFingerprintFromPrefs,
  computeScriptContentHash,
} from '../lib/scout/external-research-package';
import { buildFourEngineSnapshot } from '../lib/scout/four-engine-research';
import {
  auditEnglishScriptForHumanAndTts,
  validateTwoFileNarrationConsistency,
} from '../lib/scout/humanizer-audit';
import { analyzeOpportunityVideos } from '../lib/scout/opportunity';
import {
  cancelPipelineRun,
  getPipelineRuntime,
  isPipelineRunActive,
  startPipelineBackgroundTask,
  usePipelineRuntime,
} from '../lib/scout/pipeline-runtime-store';
import { buildProjectPrompt } from '../lib/scout/project-prompt';
import {
  buildFilteredExternalFixPrompt,
  resolveTwoFileAuditPair,
} from '../lib/scout/prompt-studio';
import {
  assessWorkspaceBrainState,
  resolveActiveProjectTopicAndBrief,
} from '../lib/scout/research-brain';
import {
  evaluateLocalCompletenessGate,
  runFourLocalEnginesFromPlan,
} from '../lib/scout/research-coordinator';
import { RESEARCH_PACKAGE_SCHEMA_VERSION } from '../lib/scout/research-engine-catalog';
import { mergeProjectResearchSessions } from '../lib/scout/research-quality-helpers';
import { useResearch } from '../lib/scout/research-store';
import type {
  EngineExecutionPlan,
  ExternalResearchSession,
  ProjectStudioPrefs,
} from '../lib/scout/research-types';
import type { ResearchProject } from '../lib/scout/research-utils';
import { computeChannelSummary, computeVideoRows } from '../lib/scout/vendor/tubescope/lib/metrics';
import type { Video } from '../lib/scout/youtube';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

function makePrefs(overrides: Partial<ProjectStudioPrefs> = {}): ProjectStudioPrefs {
  return {
    mode: 'long',
    workflow: 'single',
    tone: 'scientific',
    audienceDepth: 'deep',
    longLength: '12-15m',
    shortLength: '45-60s',
    pillar: 'auto',
    narrativeMode: 'auto',
    productionLevel: 'auto',
    requireWebVerification: true,
    includeChannelIdentity: true,
    includeCosyVoicePlan: true,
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
        { engineId: 'pythonScout', receivedCount: 0, relevantCount: 0, rejectedCount: 0, note: '' },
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
    fs.readFile(path.join(REPO_ROOT, 'app/project-prompt.tsx'), 'utf8'),
    fs.readFile(path.join(REPO_ROOT, 'components/scout/ProjectPromptStudio.tsx'), 'utf8'),
    fs.readFile(path.join(REPO_ROOT, 'components/scout/ManualResearchPipelineCard.tsx'), 'utf8'),
    fs.readFile(path.join(REPO_ROOT, 'app/(tabs)/library.tsx'), 'utf8'),
  ]);

  // #1: ProjectPromptStudio must be mounted with key={activeProject.id}
  assert.match(appPromptSrc, /<ProjectPromptStudio\s+key=\{activeProject\.id\}/);

  // #2: Async clipboard / SAF / translate / import handlers capture targetProjectId before awaits
  assert.match(studioSrc, /const targetProjectId = project\.id;[\s\S]*?Clipboard\.getStringAsync/);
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
  assert.match(studioSrc, /effectiveIncludeCosyVoicePlan\s*\?\s*cosyPairInput\.trim\(\)\s*:\s*''/);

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

void test('V2 #7 & #11: resolveActiveProjectTopicAndBrief respects promptSourceMode, Brain resolves auto productionLevel, Shorts <=182s, and stale tab cache penalty', () => {
  const project = makeProject(
    'proj_brain_v2',
    'New 2026 JWST Discovery on Europa Plumes',
    'Latest observation preprint on hydrothermal vent salts',
  );
  const abandonedManualPrefs = makePrefs({
    promptSourceMode: 'research',
    manualTopic: 'Quantum Gravity Wormholes',
    manualBrief: 'Old abandoned manual prompt text',
    productionLevel: 'auto',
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
  assert.equal(freshAssess.channelIdentity.productionLevel, 'discovery_update');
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
    body: 'Full body calibration text about MIRI spectral resolution and noise floor. '.repeat(30),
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
    includeChannelIdentity: true,
    includeCosyVoicePlan: true,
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
      rejectedRecords: [],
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
  const hash2 = computeScriptContentHash('Infrared light bent through an alien ocean.', sampleCosy);
  assert.notEqual(hash1, hash2);

  const saPkg = buildScriptAuditRequestPackage({
    projectId: 'proj_v2_a',
    topic: 'K2-18b Biosignature Debate',
    scriptText: 'Infrared light bent through an alien sky.',
    cleanScriptText: 'Infrared light bent through an alien sky.',
    cosyVoiceScriptText: sampleCosy,
    scriptVariant: 'both',
    localAudit: auditEnglishScriptForHumanAndTts('Infrared light bent through an alien sky.', {
      useRawInput: true,
    }),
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
      policyRiskScore: 5,
      detectionRiskScore: 42,
      parityScore: 100,
      dimensionScores: {},
      summary: 'Strong human script; creator inverted policyRisk scale.',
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
  assert.ok(saValidLowRiskNum.warnings.some((w) => w.includes('policyRiskScore=5')));
  assert.ok(saValidLowRiskNum.warnings.some((w) => w.includes('۱۲ بُعد')));
  assert.equal(saValidLowRiskNum.result?.auditedContentHash, hash1);
  assert.equal(saValidLowRiskNum.result?.issues[0]?.titleEn, 'Tighten cold open transition');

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

void test('V2 #19 & #20: Humanizer handles single-newline wrapping & short punch lines without false periods, protects inline timestamps, scans raw lines for forbidden tags, and pinpoints mismatch section/sentence', () => {
  const wrappedRunOn = [
    'JWST MIRI engineers calibrated the infrared spectrum carefully across four',
    'consecutive transit passes while accounting for stellar spots across the cold',
    'dwarf photosphere and modeling every competing methane band without finding a single',
    'clean laboratory baseline inside previous orbital catalogs.',
    '',
    'Not even close.',
    '',
    'Here is why.',
    '',
    'Ultimately, only time will tell.',
  ].join('\n');

  const audit = auditEnglishScriptForHumanAndTts(wrappedRunOn, {
    useRawInput: true,
    mode: 'long',
  });
  assert.ok(
    audit.findings.some((f) => f.id === 'long-tts-sentences'),
    'Wrapped 34+ word sentence joined across single \\n must trigger long-tts-sentences',
  );
  assert.equal(
    audit.paragraphCount,
    4,
    'Short punch paragraphs ("Not even close.", "Here is why.") must be preserved in paragraphCount',
  );

  const insA = getCosyVoiceInstruction('A').enInstruction;
  const insD = getCosyVoiceInstruction('D').enInstruction;
  const validCosyTwoPart = [
    'Title: The Seven-Micron Anomaly Around K2-18b',
    'Thumbnail Text: SEVEN MICRONS',
    '[00:00–00:20] [COSYVOICE A — Opening Hook]',
    `Instruction: ${insA}`,
    'Text to synthesize: Look at the raw archive spectrum carefully.',
    '',
    '[00:20–00:40] [COSYVOICE D — Evidence]',
    `Instruction: ${insD}`,
    'Text to synthesize: Then compare the seven-micron dip directly.',
    '',
    'Description: Detailed infrared retrieval breakdown.',
    'Chapters:',
    '00:00 Opening',
    '00:20 Evidence',
  ].join('\n');
  const validCleanTwoPart =
    'Look at the raw archive spectrum carefully. Then compare the seven-micron dip directly.';
  const validParity = validateTwoFileNarrationConsistency(validCosyTwoPart, validCleanTwoPart);
  assert.equal(validParity.cosySectionCount, 2);
  assert.equal(validParity.ok, true, validParity.issues.map((i) => i.detailFa).join('; '));

  const cosyWithWrappedTimestampInText = [
    '[00:00–00:20] [COSYVOICE A — Opening Hook]',
    `Instruction: ${insA}`,
    'Text to synthesize: Look inside the first observation window.',
    '[00:10–00:25] This second sentence must stay attached to section one.',
    '',
    '[00:20–00:40] [COSYVOICE D — Evidence]',
    `Instruction: ${insD}`,
    'Text to synthesize: Then compare the seven-micron dip directly.',
  ].join('\n');
  const inlineTsParity = validateTwoFileNarrationConsistency(
    cosyWithWrappedTimestampInText,
    'Look inside the first observation window. This second sentence must stay attached to section one. Then compare the seven-micron dip directly.',
  );
  assert.equal(
    inlineTsParity.cosySectionCount,
    2,
    'Wrapped bracketed time range inside Text to synthesize must not split section 1 into 3 sections',
  );
  assert.equal(inlineTsParity.cosySentenceCount, 3);

  const cosyUnparsedForbidden = [
    'Opening Visual Cue [OBSERVED IMAGE] before block.',
    '[00:00–00:12] [COSYVOICE A — Opening Hook]',
    `Instruction: ${insA}`,
    'Text to synthesize: Methane absorbs infrared light strongly.',
  ].join('\n');
  const forbiddenCheck = validateTwoFileNarrationConsistency(
    cosyUnparsedForbidden,
    'Methane absorbs infrared light strongly.',
  );
  assert.ok(forbiddenCheck.issues.some((i) => i.id === 'forbidden-cosy-inline-tag'));

  const cosyMismatch = [
    '[00:00–00:15] [COSYVOICE A — Opening Hook]',
    `Instruction: ${insA}`,
    'Text to synthesize: First sentence stays identical across both files. Second sentence drifts to wrong chemical name.',
  ].join('\n');
  const cleanMismatch =
    'First sentence stays identical across both files. Second sentence names sulfur dioxide cleanly.';
  const mismatchParity = validateTwoFileNarrationConsistency(cosyMismatch, cleanMismatch);
  assert.equal(mismatchParity.ok, false);
  assert.ok(mismatchParity.firstMismatch);
  assert.equal(mismatchParity.firstMismatch.sectionIndex, 1);
  assert.equal(mismatchParity.firstMismatch.sentenceIndex, 2);
  assert.match(mismatchParity.firstMismatch.cleanLine ?? '', /sulfur dioxide/i);
  assert.match(mismatchParity.firstMismatch.cosyLine ?? '', /wrong chemical/i);
  assert.ok(
    mismatchParity.issues.some(
      (i) => i.id === 'exact-text-mismatch' && i.titleFa.includes('Section 1'),
    ),
  );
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
    productionLevel: 'auto',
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
        { engineId: 'pythonScout', receivedCount: 0, relevantCount: 0, rejectedCount: 0, note: '' },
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
    includeChannelIdentity: true,
    includeCosyVoicePlan: true,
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

  const parity = validateTwoFileNarrationConsistency(
    pair.cosyVoiceScriptText,
    pair.cleanScriptText,
  );
  assert.equal(parity.ok, true, parity.issues.map((i) => i.detailFa).join('; '));

  const hashV1 = computeScriptContentHash(pair.cleanScriptText, pair.cosyVoiceScriptText);
  const auditPkg = buildScriptAuditRequestPackage({
    projectId: project.id,
    topic: project.name,
    scriptText: pair.cleanScriptText,
    cleanScriptText: pair.cleanScriptText,
    cosyVoiceScriptText: pair.cosyVoiceScriptText,
    scriptVariant: 'both',
    localAudit: auditEnglishScriptForHumanAndTts(pair.cleanScriptText, { useRawInput: true }),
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
