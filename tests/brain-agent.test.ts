import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { assessWorkspaceBrainState, buildTopicSemanticProfile } from '../lib/scout/research-brain';
import {
  buildExternalAiCrossExamPrompt,
  buildExternalAiRepairPrompt,
  buildSmartLocalPlanProposal,
  classifyBrainIntent,
  evaluateEpistemicHealth,
  extractBrainEntities,
  proposeViralAnglesFromSnapshot,
  runOfflineBrainTurn,
} from '../lib/scout/research-brain-agent';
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

void test('Internal brain agent parses intents, entities, and produces real tool-backed answers', () => {
  assert.equal(classifyBrainIntent('لطفاً پلان و کوئری بساز'), 'build_plan');
  assert.equal(classifyBrainIntent('موتورهای رادار و یوتیوب را اجرا کن'), 'run_engines');
  assert.equal(classifyBrainIntent('چه زاویه وایرال پیشنهادی داریم؟'), 'viral_angles');
  assert.equal(classifyBrainIntent('از هوش مصنوعی خارجی چی بپرسیم؟'), 'ask_external_ai');
  assert.equal(classifyBrainIntent('خطای JSON را بررسی کن'), 'audit_external_payload');

  const entities = extractBrainEntities('روی @pbsspacetime و @astrumspace با رادار سرچ کن');
  assert.deepEqual(entities.channelTargets, ['@pbsspacetime', '@astrumspace']);
  assert.deepEqual(entities.engineFilters, ['opportunityRadar']);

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

  const planTurn = runOfflineBrainTurn('پلان و کوئری جدید با @pbsspacetime بساز', {
    projectId: 'p_brain',
    topic: session.topic,
    brief: 'Investigating DMS detection limits.',
    session,
    fingerprint: 'fp_brain_1',
    assessment,
    isAndroid: true,
    hasYtKey: true,
  });
  assert.ok(planTurn.brainEntry.toolCalls?.some((t) => t.toolId === 'build_smart_plan'));
  const applyAction = planTurn.brainEntry.actions?.find((a) => a.kind === 'apply_smart_plan');
  assert.ok(applyAction?.planPatch);
  assert.ok(applyAction.planPatch.channels.includes('@pbsspacetime'));

  const angleTurn = runOfflineBrainTurn('زاویه وایرال پیشنهاد بده', {
    projectId: 'p_brain',
    topic: session.topic,
    brief: 'Investigating DMS detection limits.',
    session,
    fingerprint: 'fp_brain_1',
    assessment,
    isAndroid: true,
    hasYtKey: true,
  });
  assert.ok(angleTurn.brainEntry.toolCalls?.some((t) => t.toolId === 'detect_viral_angles'));
  assert.match(angleTurn.brainEntry.textFa, /\/100/);

  const repairTurn = runOfflineBrainTurn('خطای پاسخ JSON را بررسی کن', {
    projectId: 'p_brain',
    topic: session.topic,
    brief: 'Investigating DMS detection limits.',
    session,
    fingerprint: 'fp_brain_1',
    assessment,
    isAndroid: true,
    hasYtKey: true,
    lastErrors: {
      discovery: 'channelCandidates.0.target: required | trendSignals.0: expected string',
    },
  });
  const repairCopy = repairTurn.brainEntry.actions?.find((a) => a.kind === 'copy_text');
  assert.ok(repairCopy?.copyText);
  assert.match(repairCopy.copyText, /EXACT ENVELOPE/);
  assert.match(repairCopy.copyText, /trendSignals/);
});

void test('Epistemic health, cross-exam prompt, smart plan, and repair prompt work deterministically', () => {
  const snapshot = makeSnapshot();
  const session = makeSession(snapshot);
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

  const smartPlan = buildSmartLocalPlanProposal({
    topic: 'تنش هابل و انرژی تاریک',
    brief: 'DESI results',
    extraChannels: ['@pbsspacetime'],
  });
  assert.match(smartPlan.ytQuery, /Hubble tension|dark energy/i);
  assert.ok(smartPlan.channels.includes('@pbsspacetime'));

  const repair = buildExternalAiRepairPrompt({
    stage: 'curation',
    rawError: 'engineCoverage missing',
    requestId: 'req_1',
    projectFingerprint: 'fp_1',
    roundIndex: 1,
  });
  assert.match(repair, /engineCoverage/);
  assert.match(repair, /req_1/);
});

void test('Runtime store persists brain messages per project and duplicate drawer buttons are removed', () => {
  const pid = 'proj_brain_chat';
  usePipelineRuntime.getState().resetProjectRuntime(pid);
  usePipelineRuntime.getState().appendBrainMessages(pid, [
    { id: 'u1', role: 'user', textFa: 'سلام', createdAt: 1 },
    { id: 'b1', role: 'brain', textFa: 'آماده‌ام', createdAt: 2 },
  ]);
  assert.equal(usePipelineRuntime.getState().byProject[pid]?.brainMessages.length, 2);
  usePipelineRuntime.getState().clearBrainMessages(pid);
  assert.equal(usePipelineRuntime.getState().byProject[pid]?.brainMessages.length, 0);

  const cardSrc = fs.readFileSync('components/scout/ManualResearchPipelineCard.tsx', 'utf8');
  const drawerStart = cardSrc.indexOf('const renderInlineImportDrawer');
  const drawerEnd = cardSrc.indexOf('{/* Offline Multi-Tool Internal Brain Console */}');
  assert.ok(drawerStart > -1 && drawerEnd > drawerStart);
  const drawerBody = cardSrc.slice(drawerStart, drawerEnd);
  assert.doesNotMatch(drawerBody, /title="چسباندن"/);
  assert.doesNotMatch(drawerBody, /title="آپلود"/);
  assert.match(drawerBody, /title="اعتبارسنجی و Import"/);
  assert.match(drawerBody, /کپی پرامپت اصلاح برای AI خارجی/);
});
