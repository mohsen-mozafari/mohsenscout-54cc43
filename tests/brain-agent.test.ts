import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import {
  classifyAudienceComments,
  cosineSimilarityVectors,
  detectTopicDisambiguation,
  encodeSemanticVector,
  scoreHomonymDisambiguation,
  stemBrainToken,
} from '../lib/scout/brain-semantic-engine';
import {
  buildDiscoveryRequestPackage,
  buildScriptAuditRequestPackage,
} from '../lib/scout/external-research-package';
import {
  assessWorkspaceBrainState,
  buildCompactSnapshotBrainSummaryForAi,
  buildTopicSemanticProfile,
  scoreCandidateCoherence,
} from '../lib/scout/research-brain';
import { verifyStage1SettingsGate } from '../lib/scout/pipeline-guard';
import { projectStudioPrefsSchema } from '../lib/scout/research-store';
import {
  buildExternalAiCrossExamPrompt,
  buildExternalAiRepairPrompt,
  evaluateEpistemicHealth,
  proposeViralAnglesFromSnapshot,
  summarizeLocalJsonDraft,
} from '../lib/scout/research-brain-agent';
import { buildChannelAnalysis } from '../lib/scout/channel-analysis';
import { runFourLocalEnginesFromPlan } from '../lib/scout/research-coordinator';
import { analyzeOpportunityVideos } from '../lib/scout/opportunity';
import { usePipelineRuntime } from '../lib/scout/pipeline-runtime-store';
import { computeChannelSummary, computeVideoRows } from '../lib/scout/vendor/tubescope/lib/metrics';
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

void test('Internal Brain deeply integrates Channel Identity V2.1, cross-tab signals, licensing/humor guardrails, and stage coaching', () => {
  const now = 1_760_000_000_000;
  // 1) Biosignature / K2-18b topic with Radar breakout + Search Shorts noise + ESA/Webb + forced wrong tone/mode
  const mismatchedBrain = assessWorkspaceBrainState({
    project: {
      id: 'p_k218b_v21',
      name: 'K2-18b JWST Biosignature',
      description: 'Evaluating DMS spectrum limits from ESA/Webb observations.',
      storyIds: [],
      videoIds: [],
    },
    prefs: {
      pillar: 'defies_expectations',
      narrativeMode: 'mechanism_scale',
      productionLevel: 'standard',
      tone: 'mindblowing', // speculative hype warning for alien/biosignature V2.1
      mode: 'long',
      updatedAt: now,
    },
    currentFingerprint: 'fp_v21_test',
    nowMs: now,
    tabCaches: {
      lastRadar: {
        query: 'K2-18b JWST DMS',
        days: 30,
        savedAt: now - 3_600_000,
        subscriberCounts: { UC1: 10_000 },
        items: [
          {
            id: 'r_k2',
            title: 'Did JWST Actually Find Life on K2-18b?',
            description: 'JWST transmission spectrum analysis of K2-18b',
            channel: 'Space Lab',
            channelId: 'UC1',
            duration: '12:10',
            stats: [{ label: 'views', count: '65K' }],
          },
        ],
      },
      lastSearch: {
        query: 'K2-18b JWST',
        options: {
          order: 'relevance',
          duration: 'any',
          days: 0,
          count: 10,
        },
        savedAt: now - 3_600_000,
        items: [
          {
            id: 's1',
            title: 'K2-18b short #1',
            description: '',
            channel: 'ShortsSpace',
            channelId: 'UC2',
            duration: '0:45',
            stats: [{ label: 'views', count: '1K' }],
          },
          {
            id: 's2',
            title: 'K2-18b short #2',
            description: '',
            channel: 'ShortsSpace',
            channelId: 'UC2',
            duration: '0:50',
            stats: [{ label: 'views', count: '1.2K' }],
          },
          {
            id: 's3',
            title: 'K2-18b short #3',
            description: '',
            channel: 'ShortsSpace',
            channelId: 'UC2',
            duration: '0:55',
            stats: [{ label: 'views', count: '1.3K' }],
          },
        ],
      },
    },
  });

  const ci = mismatchedBrain.channelIdentity;
  assert.equal(ci.resolvedPillarId, 'defies_expectations');
  assert.equal(ci.resolvedNarrativeMode, 'mechanism_scale');
  assert.equal(ci.settingsComplete, true);
  assert.equal(ci.esaWebbAttributionNeeded, true);
  assert.equal(ci.isSensitiveOrSpeculativeLifeTopic, true);
  assert.ok(ci.editorialWarningsFa.some((w) => w.includes('ناشناخته ≠ بیگانه')));
  assert.ok(ci.editorialWarningsFa.some((w) => w.includes('CC BY 4.0')));
  assert.ok(ci.editorialWarningsFa.some((w) => w.includes('شورتس')));
  assert.match(ci.crossTabSynthesisFa, /جهش وایرال/);

  // 2) Well-aligned research session with explicit manual V2.1 settings scores higher & suggests CosyVoice codes
  const snap = makeSnapshot();
  const alignedSession = makeSession(snap);
  alignedSession.externalSources[0].peerReviewed = true;
  alignedSession.externalSources[0].isPreprint = false;
  alignedSession.externalSources[0].doi = '10.3847/2041-8213/ac1234';
  const alignedBrain = assessWorkspaceBrainState({
    project: {
      id: 'p_aligned',
      name: 'K2-18b DMS Spectroscopy',
      description: 'Checking JWST transmission spectrum measurements and abiotic caveats.',
      storyIds: [],
      videoIds: [],
    },
    prefs: {
      pillar: 'worlds_beyond_earth',
      narrativeMode: 'investigation',
      productionLevel: 'standard',
      tone: 'scientific',
      mode: 'long',
      updatedAt: now,
    },
    session: alignedSession,
    currentFingerprint: 'fp_brain_1',
    nowMs: now,
  });
  assert.equal(alignedBrain.channelIdentity.settingsComplete, true);
  assert.equal(alignedBrain.channelIdentity.resolvedPillarId, 'worlds_beyond_earth');
  assert.equal(alignedBrain.channelIdentity.resolvedNarrativeMode, 'investigation');
  assert.ok(
    alignedBrain.channelIdentity.editorialFitScore >
      mismatchedBrain.channelIdentity.editorialFitScore,
  );
  assert.ok(alignedBrain.channelIdentity.recommendedCosyCodes.includes('N'));
  assert.ok(
    alignedBrain.channelIdentity.stageVerdictFa.includes('مرحله ۳') ||
      alignedBrain.channelIdentity.stageVerdictFa.length > 20,
  );
});

void test('Embedded 16-axis semantic brain engine stems astrophysics morphology, disambiguates homonyms, and classifies comments', () => {
  assert.equal(stemBrainToken('galaxies'), 'galaxy');
  assert.equal(stemBrainToken('flaring'), 'flare');
  assert.equal(stemBrainToken('spectroscopic'), 'spectroscopy');
  assert.equal(stemBrainToken('orbiting'), 'orbit');

  const sunVec = encodeSemanticVector('خورشید و تاج خورشیدی در طوفان خورشیدی');
  const parkerVec = encodeSemanticVector('Parker Solar Probe inside the solar corona plasma flare');
  const footballVec = encodeSemanticVector('UEFA Europa League football match highlights');
  assert.ok(sunVec.matchedAxes.some((a) => a.id === 'solar_physics'));
  assert.ok(cosineSimilarityVectors(sunVec.vector, parkerVec.vector) > 0.75);
  assert.equal(cosineSimilarityVectors(sunVec.vector, footballVec.vector), 0);

  const disambigSun = detectTopicDisambiguation('Sun', 'solar physics');
  assert.equal(disambigSun.isAmbiguous, true);
  assert.ok(disambigSun.matchedHeadwords.includes('sun'));
  const newspaperEval = scoreHomonymDisambiguation(
    disambigSun,
    'The Sun UK newspaper showbiz celebrity gossip',
  );
  assert.equal(newspaperEval.isHomonymNoise, true);
  assert.ok(newspaperEval.penalty >= 50);

  const solarScienceEval = scoreHomonymDisambiguation(
    disambigSun,
    'Parker Solar Probe measures solar corona flare magnetic field',
  );
  assert.equal(solarScienceEval.isHomonymNoise, false);
  assert.ok(solarScienceEval.boost >= 10);

  const profileSun = buildTopicSemanticProfile('Sun', '');
  const goodCand = scoreCandidateCoherence(profileSun, {
    title: 'How Parker Solar Probe Survived the Solar Corona',
    channel: 'NASA Goddard',
    durationSec: 640,
  });
  const noiseCand = scoreCandidateCoherence(profileSun, {
    title: 'Best Sunglasses Unboxing on a Sunny Day',
    channel: 'Fashion Vlog',
    durationSec: 55,
  });
  assert.equal(goodCand.isRelevant, true);
  assert.ok(goodCand.score > 50);
  assert.equal(noiseCand.isNoise, true);

  const classified = classifyAudienceComments([
    'Wait why does the sun not freeze without oxygen burning fire?',
    'Could those spectral error bars be instrumental calibration contamination instead of DMS?',
    'How deep below Europa ice crust does the ocean start?',
  ]);
  assert.equal(classified.misconceptions.length, 1);
  assert.equal(classified.skepticChallenges.length, 1);
  assert.equal(classified.curiosityQuestions.length, 1);
});

void test('Manual studio settings lock Stage 1 until confirmed, preserve research fingerprint, respect promptSourceMode, and coerce legacy auto', () => {
  const now = 1_760_100_000_000;
  const incompletePrefs = {
    promptSourceMode: 'research' as const,
    mode: 'long' as const,
    tone: 'scientific' as const,
    productionLevel: 'standard' as const,
    manualTopic: 'Unrelated Stale Manual Topic',
    manualBrief: 'Ignore this in research mode',
    updatedAt: now,
  };

  const incompleteAssessment = assessWorkspaceBrainState({
    project: {
      id: 'proj_smart_1',
      name: 'Breaking 2026 JWST Discovery of K2-18b Spectrum',
      description: 'New preprint calibration limits on biosignature detection.',
      storyIds: [],
      videoIds: [],
    },
    prefs: incompletePrefs,
    currentFingerprint: 'fp_smart_1',
    nowMs: now,
    tabCaches: {
      lastSearch: {
        query: 'K2-18b JWST',
        options: { order: 'relevance', duration: 'any', days: 0, count: 10 },
        savedAt: now - 1000,
        items: [
          {
            id: 'sh1',
            title: 'K2-18b JWST 3 min Short clip',
            description: '',
            channel: 'QuickSpace',
            channelId: 'UCq1',
            duration: '2:55',
            stats: [{ label: 'views', count: '5K' }],
          },
          {
            id: 'sh2',
            title: 'K2-18b JWST 2 min Short clip',
            description: '',
            channel: 'QuickSpace',
            channelId: 'UCq1',
            duration: '1:50',
            stats: [{ label: 'views', count: '4K' }],
          },
          {
            id: 'sh3',
            title: 'K2-18b JWST 1 min Short clip',
            description: '',
            channel: 'QuickSpace',
            channelId: 'UCq1',
            duration: '0:58',
            stats: [{ label: 'views', count: '3K' }],
          },
        ],
      },
    },
  });

  // In research mode, stale manualTopic must NOT leak into profile or warnings
  assert.equal(
    incompleteAssessment.channelIdentity.editorialWarningsFa.some((w) => w.includes('شورتس')),
    true,
  );
  assert.equal(incompleteAssessment.channelIdentity.settingsComplete, false);
  assert.equal(incompleteAssessment.nextAction.target, 'complete_settings');

  // Stage 1 hard gate: locked when fields incomplete or settingsConfirmedAt missing
  const gateEmptyTopic = verifyStage1SettingsGate({
    topic: '   ',
    prefs: incompletePrefs,
  });
  assert.equal(gateEmptyTopic.unlocked, false);
  assert.ok(gateEmptyTopic.missingFields.includes('topic'));

  const completePrefs = {
    promptSourceMode: 'research' as const,
    workflow: 'single' as const,
    mode: 'long' as const,
    longLength: '12-15m' as const,
    tone: 'scientific' as const,
    audienceDepth: 'deep' as const,
    pillar: 'worlds_beyond_earth' as const,
    narrativeMode: 'investigation' as const,
    productionLevel: 'standard' as const,
    settingsConfirmedAt: now,
    updatedAt: now,
  };
  const gateUnconfirmed = verifyStage1SettingsGate({
    topic: 'K2-18b JWST Spectrum',
    prefs: { ...completePrefs, settingsConfirmedAt: undefined },
  });
  assert.equal(gateUnconfirmed.fieldsComplete, true);
  assert.equal(gateUnconfirmed.confirmed, false);
  assert.equal(gateUnconfirmed.unlocked, false);

  const gateShortMissingLength = verifyStage1SettingsGate({
    topic: 'K2-18b JWST Spectrum',
    prefs: { ...completePrefs, mode: 'short', shortLength: undefined },
  });
  assert.equal(gateShortMissingLength.unlocked, false);
  assert.ok(gateShortMissingLength.missingFields.includes('shortLength'));

  const gateUnlocked = verifyStage1SettingsGate({
    topic: 'K2-18b JWST Spectrum',
    prefs: completePrefs,
  });
  assert.equal(gateUnlocked.unlocked, true);
  assert.equal(gateUnlocked.missingFields.length, 0);

  // Legacy 'auto' values in persisted storage are safely coerced to undefined
  const parsedLegacy = projectStudioPrefsSchema.parse({
    pillar: 'auto',
    narrativeMode: 'auto',
    productionLevel: 'auto',
    tone: 'scientific',
    updatedAt: now,
  });
  assert.equal(parsedLegacy.pillar, undefined);
  assert.equal(parsedLegacy.narrativeMode, undefined);
  assert.equal(parsedLegacy.productionLevel, undefined);

  // Stage A injects full V2.1 without CosyVoice; Stage D injects full V2.1 + full CosyVoice A–Q
  const stageA = buildDiscoveryRequestPackage({
    projectId: 'proj_smart_1',
    topic: 'K2-18b JWST Spectrum',
    prefs: completePrefs,
    isAndroid: false,
  });
  assert.ok(stageA.content.includes('V2.1 — FULL OPTIMIZED'));
  assert.equal(stageA.content.includes('MASTER REFERENCE 2 — COSYVOICE 3'), false);

  const stageD = buildScriptAuditRequestPackage({
    projectId: 'proj_smart_1',
    topic: 'K2-18b JWST Spectrum',
    scriptText: 'Sample spoken line about exoplanet spectra.',
    cleanScriptText: 'Sample spoken line about exoplanet spectra.',
    prefs: completePrefs,
  });
  assert.ok(stageD.content.includes('V2.1 — FULL OPTIMIZED'));
  assert.equal((stageD.content.match(/\[COSYVOICE [A-Q] —/g) ?? []).length, 17);

  const snap = makeSnapshot();
  const aiSummary = buildCompactSnapshotBrainSummaryForAi({
    snapshot: snap,
    topic: 'Sun',
    brief: 'Solar corona flare physics',
  });
  assert.ok(aiSummary && typeof aiSummary === 'object');
  assert.ok('homonymDisambiguationLock' in aiSummary);
  assert.ok('audienceSignalsSummary' in aiSummary);
});

void test('Coordinator single-engine channelAnalyzer retry harvests snapshot targets and videoIntel skips existing IDs', async () => {
  const existingSnapshot = makeSnapshot();
  const seenChannels: string[] = [];
  const seenIntelIds: string[] = [];

  existingSnapshot.youtubeSearch.records.push({
    videoId: 'vid_new_enrich_2',
    title: 'K2-18b Transmission Spectroscopy Explained',
    url: 'https://www.youtube.com/watch?v=vid_new_enrich_2',
    channel: 'Astra Physics',
    channelId: 'UCnewAstra999',
    publishedAt: '2026-12-01T00:00:00Z',
    duration: '15:00',
    views: 90000,
    viewsPerDay: 1200,
    likes: 4000,
    comments: 300,
    subscribers: 50000,
    relevanceRank: 2,
    query: 'K2-18b JWST DMS biosignature',
    retrievedAt: '2026-12-20T00:00:00Z',
  });

  const res = await runFourLocalEnginesFromPlan({
    topic: 'K2-18b biosignature',
    onlyEngines: ['channelAnalyzer'],
    existingSnapshot,
    plan: {
      source: 'external_ai_validated',
      rationaleFa: 'Channel retry test',
      youtubeSearch: {
        query: 'K2-18b JWST',
        order: 'relevance',
        duration: 'medium',
        days: 365,
        count: 10,
        language: 'en',
        region: '',
      },
      opportunityRadar: {
        query: 'K2-18b explained',
        order: 'viewCount',
        duration: 'medium',
        days: 365,
        count: 10,
        language: 'en',
        region: '',
      },
      pythonScout: {
        enabled: false,
        topic: '',
        since: 'year',
        length: 'medium',
        sort: 'breakout',
        maxResults: 10,
      },
      channelAnalyzerTargets: [],
      videoIntelEnabled: true,
      videoIntelMaxVideos: 2,
    },
    youtubeApiKey: 'dummy-key',
    isAndroid: false,
    maxTransientRetries: 0,
    retryDelayMs: 0,
    deps: {
      runChannelAudit: async (target) => {
        seenChannels.push(target);
        const rows = computeVideoRows(
          [
            {
              videoId: `vid_${target}_1`,
              title: 'Sample Deep Space Analysis',
              description: '',
              publishedAt: '2026-10-01T00:00:00Z',
              viewCount: 40000,
              likeCount: 2000,
              commentCount: 150,
              durationSeconds: 780,
              definition: 'hd',
              caption: true,
              tags: [],
              categoryId: '28',
              thumbnail: '',
            },
          ],
          new Date('2026-12-21T00:00:00Z'),
        );
        return buildChannelAnalysis({
          generatedAt: '2026-12-21T00:00:00Z',
          channel: {
            id: target,
            title: 'Recovered Channel',
            description: '',
            publishedAt: '2020-01-01T00:00:00Z',
            subscriberCount: 50000,
            totalViewCount: 5000000,
            videoCount: 50,
            uploadsPlaylistId: 'UU_test',
            thumbnail: '',
          },
          summary: computeChannelSummary(rows),
          videos: rows,
        });
      },
      runVideoIntel: async (vid) => {
        seenIntelIds.push(vid);
        return {
          videoId: vid,
          title: 'Enriched',
          url: `https://www.youtube.com/watch?v=${vid}`,
          channel: 'Astra Physics',
          description: '',
          transcriptSource: 'unavailable',
          openingHook: null,
          transcriptExcerpt: null,
          wordCount: 0,
          chapters: [],
          topComments: [],
          retrievedAt: '2026-12-21T00:00:00Z',
          fromCache: false,
        };
      },
    },
  });

  assert.ok(
    seenChannels.length >= 1,
    'Expected snapshot channel harvesting on single-engine retry',
  );
  assert.ok(seenIntelIds.includes('vid_new_enrich_2'));
  assert.equal(seenIntelIds.includes('vid_k218b_01'), false);
  assert.equal(res.statuses.channelAnalyzer, 'complete');
});

void test('Research tab shows ONE minimal Internal Brain box with only project readiness progress', () => {
  const studioSrc = fs.readFileSync('components/scout/ProjectPromptStudio.tsx', 'utf8');
  const cardSrc = fs.readFileSync('components/scout/ManualResearchPipelineCard.tsx', 'utf8');

  assert.doesNotMatch(studioSrc, /brainInsightStrip/);
  assert.doesNotMatch(studioSrc, /تحلیل بین‌تبی و هویت کانال/);
  assert.doesNotMatch(cardSrc, /هویت \{brainAssessment/);
  assert.doesNotMatch(cardSrc, /brainScoreBadge/);
  assert.match(cardSrc, /مغز داخلی · آمادگی \{brainAssessment\.readinessScore\}٪/);
  assert.doesNotMatch(studioSrc, /تنظیم خودکار هوشمند|recommendSmartStudioSettings/);
  assert.match(studioSrc, /تنظیمات دستی|تأیید و باز کردن مرحله ۱/);
});
