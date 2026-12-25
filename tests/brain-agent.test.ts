import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { assessWorkspaceBrainState, buildTopicSemanticProfile } from '../lib/scout/research-brain';
import {
  buildExternalAiCrossExamPrompt,
  buildExternalAiRepairPrompt,
  evaluateEpistemicHealth,
  proposeViralAnglesFromSnapshot,
  summarizeLocalJsonDraft,
} from '../lib/scout/research-brain-agent';
import { runFourLocalEnginesFromPlan } from '../lib/scout/research-coordinator';
import { analyzeOpportunityVideos } from '../lib/scout/opportunity';
import { usePipelineRuntime } from '../lib/scout/pipeline-runtime-store';
import type {
  ExternalResearchSession,
  FourEngineResearchSnapshot,
} from '../lib/scout/research-types';

function makeSnapshot(): FourEngineResearchSnapshot {
  return {
    collectedAt: '2026-12-20T00:00:00Z',
    freshness: 'live',
    planRequestId: 'req_disc_brain_1',
    planFingerprint: 'fp_brain_1',
    youtubeSearch: {
      status: 'ok',
      query: 'K2-18b JWST DMS biosignature',
      retrievedAt: '2026-12-20T00:00:00Z',
      fromCache: false,
      totalAvailable: 1,
      includedCount: 1,
      omittedCount: 0,
      records: [
        {
          videoId: 'vid_k218b_01',
          title: 'Did JWST Actually Detect Life on K2-18b?',
          url: 'https://www.youtube.com/watch?v=vid_k218b_01',
          channel: 'Space Lab',
          channelId: 'UC7_gcs09iThXybpVgjHZ_7g',
          publishedAt: '2026-10-01T00:00:00Z',
          duration: '14:20',
          views: 420000,
          viewsPerDay: 5200,
          likes: 22000,
          comments: 1900,
          subscribers: 300000,
          relevanceRank: 1,
          query: 'K2-18b JWST DMS biosignature',
          retrievedAt: '2026-12-20T00:00:00Z',
        },
      ],
    },
    opportunityRadar: {
      status: 'ok',
      query: 'K2-18b biosignature explained',
      methodology: 'median-outlier-v1',
      retrievedAt: '2026-12-20T00:00:00Z',
      fromCache: false,
      medianViews: 80000,
      medianViewsPerDay: 900,
      marketSignal: 'healthy',
      totalAvailable: 1,
      includedCount: 1,
      omittedCount: 0,
      records: [
        {
          videoId: 'vid_k218b_01',
          title: 'Did JWST Actually Detect Life on K2-18b?',
          url: 'https://www.youtube.com/watch?v=vid_k218b_01',
          channel: 'Space Lab',
          channelId: 'UC7_gcs09iThXybpVgjHZ_7g',
          publishedAt: '2026-10-01T00:00:00Z',
          durationSeconds: 860,
          views: 420000,
          viewsPerDay: 5200,
          viewsPerSub: 1.4,
          momentumScore: 84,
          band: 'strong',
          relativeToMedian: 5.25,
          baselineKind: 'query_median',
          sampleConfidence: 'high',
          query: 'K2-18b biosignature explained',
          subscribers: 300000,
          retrievedAt: '2026-12-20T00:00:00Z',
        },
      ],
    },
    pythonScout: {
      status: 'skipped',
      topic: 'K2-18b',
      ok: false,
      retrievedAt: '2026-12-20T00:00:00Z',
      fromCache: false,
      totalAvailable: 0,
      includedCount: 0,
      omittedCount: 0,
      warnings: [],
      records: [],
    },
    channelAnalyzer: {
      status: 'ok',
      targetIds: ['UC7_gcs09iThXybpVgjHZ_7g'],
      retrievedAt: '2026-12-20T00:00:00Z',
      fromCache: false,
      totalAvailable: 1,
      includedCount: 1,
      omittedCount: 0,
      errors: [],
      channels: [
        {
          channelId: 'UC7_gcs09iThXybpVgjHZ_7g',
          title: 'Space Lab',
          subscriberCount: 300000,
          medianViews: 80000,
          meanViews: 110000,
          sampleSize: 12,
          viewsSkew: 1.4,
          consistencyCV: 0.5,
          uploadsPerMonth: 4,
          sampleConfidence: 'high',
          durationSplit: {
            shortCount: 0,
            longCount: 12,
            shortMedianViews: null,
            longMedianViews: 80000,
          },
          winningTitleWords: ['jwst', 'k2-18b', 'life'],
          titlePatterns: [],
          topOutliers: [],
          analyzedVideos: [],
          retrievedAt: '2026-12-20T00:00:00Z',
        },
      ],
    },
    videoIntelligence: {
      status: 'ok',
      errors: [],
      records: [
        {
          videoId: 'vid_k218b_01',
          title: 'Did JWST Actually Detect Life on K2-18b?',
          url: 'https://www.youtube.com/watch?v=vid_k218b_01',
          channel: 'Space Lab',
          description: 'JWST transmission spectra analysis of K2-18b.',
          transcriptSource: 'unavailable',
          openingHook: null,
          transcriptExcerpt: null,
          wordCount: 0,
          chapters: [],
          topComments: [
            'Why is DMS considered controversial if methane and CO2 were clearly detected?',
          ],
          retrievedAt: '2026-12-20T00:00:00Z',
          fromCache: false,
        },
      ],
    },
  };
}

function makeSession(snapshot: FourEngineResearchSnapshot): ExternalResearchSession {
  return {
    topic: 'زیست‌نشانگر K2-18b در تلسکوپ جیمز وب',
    workflowState: 'local_research_complete',
    resolvedPillar: 'worlds_beyond_earth',
    resolvedNarrativeMode: 'investigation',
    selectedCosyCodes: ['A', 'B', 'D', 'P'],
    roundsCompleted: 1,
    sufficiencyMet: false,
    sufficiencyStatus: 'partially_sufficient',
    sufficiencyReason: 'Need peer-reviewed DMS rebuttal',
    projectFingerprint: 'fp_brain_1',
    plan: {
      source: 'external_ai_validated',
      executionSource: 'external_ai_validated',
      approvedRequestId: 'req_disc_brain_1',
      approvedRoundIndex: 1,
      approvedFingerprint: 'fp_brain_1',
      rationaleFa: 'تست',
      youtubeSearch: {
        query: 'K2-18b JWST DMS biosignature',
        order: 'relevance',
        duration: 'medium',
        days: 365,
        count: 20,
        language: 'en',
        region: '',
      },
      opportunityRadar: {
        query: 'K2-18b biosignature explained',
        order: 'viewCount',
        duration: 'medium',
        days: 365,
        count: 20,
        language: 'en',
        region: '',
      },
      pythonScout: {
        enabled: false,
        topic: 'K2-18b',
        since: 'year',
        length: 'medium',
        sort: 'breakout',
        maxResults: 30,
      },
      channelAnalyzerTargets: ['UC7_gcs09iThXybpVgjHZ_7g'],
    },
    audit: {
      acceptedVideos: [],
      acceptedChannels: [],
      rejectedItems: [],
      webFindings: [],
      qualityPassed: false,
      refinementNeeded: true,
      completenessNoteFa: '',
    },
    researchSnapshot: snapshot,
    externalSources: [
      {
        title: 'K2-18b DMS Preprint',
        url: 'https://arxiv.org/abs/2504.00001',
        canonicalUrl: 'https://arxiv.org/abs/2504.00001',
        domain: 'arxiv.org',
        publisher: 'arXiv',
        epistemicStatus: 'hypothesis',
        isPreprint: true,
        peerReviewed: false,
        verificationStatus: 'ai_reported_unverified',
      },
    ],
    searchQueries: ['K2-18b JWST DMS biosignature'],
    counts: {
      youtubeRaw: 1,
      youtubeAccepted: 0,
      radarRaw: 1,
      radarAccepted: 0,
      pythonRaw: 0,
      pythonAccepted: 0,
      channelsRaw: 1,
      channelsAccepted: 0,
      webSources: 1,
      externalSourcesAccepted: 0,
      invalidRefsRejected: 0,
      localRuns: 1,
      cachedRuns: 0,
      failedRuns: 0,
    },
    completedAt: '2026-12-20T00:00:00Z',
  };
}

void test('Expanded bilingual concept map handles deep astrophysics Persian phrases offline', () => {
  const profile = buildTopicSemanticProfile(
    'بررسی انفجار سریع رادیویی و زیست‌نشانگر در K2-18b با طیف‌سنجی',
    'مقایسه با تلسکوپ ورا روبین و تنش هابل',
  );
  assert.ok(profile.mappedConcepts.some((c) => /fast radio burst/i.test(c)));
  assert.ok(profile.mappedConcepts.some((c) => /biosignature/i.test(c)));
  assert.ok(profile.mappedConcepts.some((c) => /spectroscopy/i.test(c)));
  assert.ok(profile.mappedConcepts.some((c) => /Rubin/i.test(c)));
  assert.ok(profile.mappedConcepts.some((c) => /Hubble tension/i.test(c)));
});

void test('Internal brain keeps deterministic AI-file diagnostics with zero chat or offline query planning', () => {
  const snapshot = makeSnapshot();
  const session = makeSession(snapshot);
  const assessment = assessWorkspaceBrainState({
    project: {
      id: 'p_brain',
      name: session.topic,
      description: 'Investigating DMS detection limits.',
      storyIds: [],
      videoIds: [],
    },
    session,
    currentFingerprint: 'fp_brain_1',
    isAndroid: true,
    hasYtKey: true,
  });
  assert.ok(assessment.readinessScore >= 0);

  const epistemic = evaluateEpistemicHealth(session);
  assert.equal(epistemic.totalSources, 1);
  assert.equal(epistemic.preprintCount, 1);
  assert.equal(epistemic.peerReviewedCount, 0);
  assert.ok(epistemic.issuesFa.some((i) => /پری‌پرینت/.test(i)));

  const angles = proposeViralAnglesFromSnapshot({
    topic: session.topic,
    synthesis: null,
    snapshot,
    epistemic,
  });
  assert.equal(angles.length, 0);

  const crossExam = buildExternalAiCrossExamPrompt({
    topic: 'K2-18b DMS debate',
    brief: 'Evaluate whether DMS survives follow-up spectra.',
    synthesis: null,
    epistemic,
    angles: [],
    nextStepTarget: 'Stage 1',
  });
  assert.match(crossExam.promptEn, /peer-reviewed/i);
  assert.match(crossExam.promptEn, /preprint/i);

  const repair = buildExternalAiRepairPrompt({
    stage: 'curation',
    rawError: 'engineCoverage missing',
    requestId: 'req_1',
    projectFingerprint: 'fp_1',
    roundIndex: 1,
  });
  assert.match(repair, /engineCoverage/);
  assert.match(repair, /req_1/);

  const draftCheck = summarizeLocalJsonDraft(
    JSON.stringify({
      packageType: 'mohsen-scout-external-ai-response',
      projectFingerprint: 'fp_1',
      stage: 'discovery',
      requestId: 'req_1',
    }),
  );
  assert.equal(draftCheck.parsedOk, true);
  assert.ok(draftCheck.issuesFa.some((i) => i.includes('youtubeSearch')));
});

void test('Chat mode and autonomous offline query generation are completely removed across brain, store, and UI', () => {
  const agentSrc = fs.readFileSync('lib/scout/research-brain-agent.ts', 'utf8');
  assert.doesNotMatch(agentSrc, /runOfflineBrainTurn/);
  assert.doesNotMatch(agentSrc, /buildSmartLocalPlanProposal/);
  assert.doesNotMatch(agentSrc, /BrainChatMessage/);
  assert.doesNotMatch(agentSrc, /classifyBrainIntent/);

  const storeSrc = fs.readFileSync('lib/scout/pipeline-runtime-store.ts', 'utf8');
  assert.doesNotMatch(storeSrc, /brainMessages/);
  assert.doesNotMatch(storeSrc, /appendBrainMessages/);
  assert.doesNotMatch(storeSrc, /clearBrainMessages/);
  assert.doesNotMatch(storeSrc, /brainOpen/);

  const pid = 'proj_no_chat';
  usePipelineRuntime.getState().resetProjectRuntime(pid);
  usePipelineRuntime.getState().setLastValidationError(pid, 'discovery', 'schema error');
  assert.equal(
    usePipelineRuntime.getState().byProject[pid]?.lastValidationErrors.discovery,
    'schema error',
  );

  const cardSrc = fs.readFileSync('components/scout/ManualResearchPipelineCard.tsx', 'utf8');
  assert.doesNotMatch(cardSrc, /گفتگو و ابزارها/);
  assert.doesNotMatch(cardSrc, /brainInput/);
  assert.doesNotMatch(cardSrc, /brainSendBtn/);
  assert.doesNotMatch(cardSrc, /apply_smart_plan/);
  assert.doesNotMatch(cardSrc, /runOfflineBrainTurn/);
  assert.match(cardSrc, /enableEmptyQueryRecovery:\s*false/);
  assert.match(cardSrc, /preserveExternalAiQueries:\s*true/);
  assert.match(cardSrc, /بدون کوئری آفلاین/);

  const drawerStart = cardSrc.indexOf('const renderInlineImportDrawer');
  const drawerEnd = cardSrc.indexOf(
    '{/* Silent Diagnostic & AI-File Orchestrator Brain (NO Chat / NO Autonomous Queries) */}',
  );
  assert.ok(drawerStart > -1 && drawerEnd > drawerStart);
  const drawerBody = cardSrc.slice(drawerStart, drawerEnd);
  assert.doesNotMatch(drawerBody, /title="چسباندن"/);
  assert.doesNotMatch(drawerBody, /title="آپلود"/);
  assert.match(drawerBody, /title="اعتبارسنجی و Import"/);
  assert.match(drawerBody, /کپی پرامپت اصلاح برای AI خارجی/);
});

void test('Coordinator executes exact external AI queries with zero offline fallback recovery or rewriting by default', async () => {
  const ytSeen: string[] = [];
  const radarSeen: string[] = [];
  let pyCalls = 0;

  const res = await runFourLocalEnginesFromPlan({
    topic: 'Sun',
    plan: {
      source: 'external_ai_validated',
      rationaleFa: 'AI-validated plan fixture',
      youtubeSearch: {
        query: 'Sun',
        order: 'relevance',
        duration: 'medium',
        days: 0,
        count: 10,
        language: 'en',
        region: '',
      },
      opportunityRadar: {
        query: 'Parker Solar Probe',
        order: 'viewCount',
        duration: 'medium',
        days: 365,
        count: 10,
        language: 'en',
        region: '',
      },
      pythonScout: {
        enabled: true,
        topic: '',
        since: 'year',
        length: 'medium',
        sort: 'breakout',
        maxResults: 10,
      },
      channelAnalyzerTargets: [],
      videoIntelEnabled: false,
      videoIntelMaxVideos: 0,
    },
    youtubeApiKey: 'dummy-key',
    isAndroid: true,
    maxTransientRetries: 0,
    retryDelayMs: 0,
    deps: {
      runYouTubeSearch: async (q) => {
        ytSeen.push(q);
        return [];
      },
      runRadarSearch: async (q) => {
        radarSeen.push(q);
        return analyzeOpportunityVideos([], Date.now());
      },
      runPythonScout: async () => {
        pyCalls += 1;
        return {
          ok: true,
          topic: '',
          rows: [],
          workbookFileName: null,
          quota: { searchCalls: 0, generalUnits: 0 },
          warnings: [],
          error: null,
        };
      },
    },
  });

  // Exact verbatim AI query (NO offline "NASA astronomy astrophysics explained" rewriting, NO fallback retry!)
  assert.deepEqual(ytSeen, ['Sun']);
  assert.deepEqual(radarSeen, ['Parker Solar Probe']);
  // Empty AI Python topic skipped safely instead of substituting params.topic
  assert.equal(pyCalls, 0);
  assert.equal(res.statuses.youtubeSearch, 'empty');
  assert.equal(res.statuses.opportunityRadar, 'empty');
  assert.equal(res.statuses.pythonScout, 'skipped');
});
