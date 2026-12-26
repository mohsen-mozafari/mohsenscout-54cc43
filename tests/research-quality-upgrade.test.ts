import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { buildChannelAnalysis, type ChannelAnalysis } from '../lib/scout/channel-analysis';
import {
  buildOptimizedChannelIdentityMasterText,
  buildOptimizedCosyVoiceMasterText,
  getCosyVoiceInstruction,
} from '../lib/scout/channel-blueprint';
import {
  buildCurationRequestPackage,
  buildDiscoveryRequestPackage,
  buildFollowupRequestPackage,
  buildScriptAuditRequestPackage,
  computeProjectFingerprintFromPrefs,
  PACKAGE_TYPE_RESPONSE,
} from '../lib/scout/external-research-package';
import {
  validateAndImportCurationResponse,
  validateAndImportDiscoveryResponse,
  validateAndImportFollowupResponse,
  validateAndImportScriptAuditResponse,
} from '../lib/scout/external-research-import';
import {
  derivePipelineStepperState,
  verifyFollowupRerunAuthorization,
  verifySnapshotLinkage,
  verifyStage1Authorization,
} from '../lib/scout/pipeline-guard';
import {
  buildFourEngineSnapshot,
  formatFourEngineSnapshotForExternalAi,
  formatFourEngineSnapshotForPrompt,
} from '../lib/scout/four-engine-research';
import {
  auditEnglishScriptForHumanAndTts,
  validateTwoFileNarrationConsistency,
} from '../lib/scout/humanizer-audit';
import {
  extractLegacyResearchMapFromSection,
  migrateLegacyResearchEntry,
  runLegacyAiProviderCleanupOnce,
} from '../lib/scout/legacy-ai-migration';
import { analyzeOpportunityVideos } from '../lib/scout/opportunity';
import {
  formatEngineCatalogForPackage,
  RESEARCH_PACKAGE_SCHEMA_VERSION,
} from '../lib/scout/research-engine-catalog';
import { buildProjectPrompt } from '../lib/scout/project-prompt';
import {
  evaluateLocalCompletenessGate,
  isTransientEngineError,
  runFourLocalEnginesFromPlan,
} from '../lib/scout/research-coordinator';
import {
  assessExternalWebSourceQuality,
  buildRecoveryQueryVariants,
  extractChannelTargetFromPythonRow,
  resolveTwoTrackYouTubeFilters,
  validateAndDisambiguateQuery,
} from '../lib/scout/research-quality-helpers';
import type { EngineExecutionPlan, ExternalResearchSession } from '../lib/scout/research-types';
import { computeChannelSummary, computeVideoRows } from '../lib/scout/vendor/tubescope/lib/metrics';
import type { ChannelDataset, RawVideo } from '../lib/scout/vendor/tubescope/types';
import type { Video } from '../lib/scout/youtube';

function makeVideo(idx: number, overrides: Partial<Video> = {}): Video {
  const id = `rq_${String(idx).padStart(8, '0')}`;
  const views = 40_000 + idx * 5_000;
  const stats: Array<{ label: string; count: string }> = [{ label: 'Views', count: String(views) }];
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
  const radarAnalysis = analyzeOpportunityVideos(radarVideos, Date.parse('2026-12-25T10:00:00Z'), {
    subscriberCounts: { [firstChId]: 10_000 },
  });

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

  const variants = buildRecoveryQueryVariants('LIGO GW230529 merger', ['LIGO gravitational wave']);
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
      reason: 'User inspected partial evidence and intentionally proceeded without Python results',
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
// 9. Local Offline Script Audit, Two-File TTS Consistency & External Audit Round-Trip
// ---------------------------------------------------------------------------
void test('9. Local script audit, 2-file TTS consistency, and external script audit package round-trip work offline', () => {
  const cleanScript =
    'In November 2026, astronomers spotted a bright burst deep inside a quiet galaxy. The signal lasted less than two seconds, yet it released more energy than our Sun emits in ten million years. Nobody expected a neutron star merger to hide behind so much dust.';
  const report = auditEnglishScriptForHumanAndTts(cleanScript);
  assert.ok(report.overallScore > 0);
  assert.ok(report.wordCount >= 35);

  const instrA = getCosyVoiceInstruction('A').enInstruction;
  const cosyVoiceScript = `Section: 00:00-00:30 | Hook [A]\nInstruction: ${instrA}\nText to synthesize: ${cleanScript}`;
  const consistency = validateTwoFileNarrationConsistency(cosyVoiceScript, cleanScript);
  assert.equal(consistency.ok, true);

  // [PAUSE] tag inside clean TTS file must be flagged
  const badConsistency = validateTwoFileNarrationConsistency(
    cosyVoiceScript,
    `${cleanScript} [PAUSE]`,
  );
  assert.equal(badConsistency.ok, false);

  // External AI Script Audit export + zero-trust import
  const pkg = buildScriptAuditRequestPackage({
    projectId: 'proj-audit',
    topic: 'Magnetar Giant Flare',
    scriptText: cleanScript,
    localAudit: report,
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
// 10. Legacy Migration & Idempotent Cleanup (YouTube API Key Untouched)
// ---------------------------------------------------------------------------
void test('10. Legacy cleanup is idempotent, never touches YouTube API key, and migrates old research sessions cleanly', async () => {
  const secureStore = new Map<string, string>([
    ['scout.gemini.apiKey', 'legacy-gemini-secret'],
    ['scout.groq.apiKey', 'legacy-groq-secret'],
    ['scout.youtube.apiKey', 'keep-this-youtube-key'],
  ]);
  const asyncStore = new Map<string, string>([
    ['scout:gemini:prefs:v1', '{"model":"old"}'],
    ['scout:gemini:quota:v1', '{"tpm":8000}'],
    ['scout:projects:v1', '{"keep":true}'],
  ]);

  const first = await runLegacyAiProviderCleanupOnce({
    deleteSecureKey: async (key) => {
      secureStore.delete(key);
    },
    getAsyncItem: async (key) => asyncStore.get(key) ?? null,
    setAsyncItem: async (key, val) => {
      asyncStore.set(key, val);
    },
    removeAsyncItem: async (key) => {
      asyncStore.delete(key);
    },
  });

  assert.equal(first.ran, true);
  assert.equal(first.alreadyCompleted, false);
  assert.equal(secureStore.has('scout.gemini.apiKey'), false);
  assert.equal(secureStore.has('scout.groq.apiKey'), false);
  assert.equal(secureStore.get('scout.youtube.apiKey'), 'keep-this-youtube-key');
  assert.equal(asyncStore.has('scout:gemini:prefs:v1'), false);
  assert.equal(asyncStore.has('scout:gemini:quota:v1'), false);
  assert.equal(asyncStore.get('scout:projects:v1'), '{"keep":true}');

  // Second run must be a no-op
  const second = await runLegacyAiProviderCleanupOnce({
    deleteSecureKey: async () => {
      throw new Error('should not be called again');
    },
    getAsyncItem: async (key) => asyncStore.get(key) ?? null,
    setAsyncItem: async (key, val) => {
      asyncStore.set(key, val);
    },
    removeAsyncItem: async (key) => {
      asyncStore.delete(key);
    },
  });
  assert.equal(second.alreadyCompleted, true);
  assert.equal(second.ran, false);

  // Migrate legacy research entry preserving groundedSources as ai_reported_unverified
  const migrated = migrateLegacyResearchEntry({
    topic: 'Voyager 1 Interstellar',
    resolvedPillar: 'cosmic_mysteries',
    groundedSources: [
      { title: 'NASA Voyager Status', url: 'https://voyager.jpl.nasa.gov/mission/status/' },
    ],
    audit: {
      acceptedVideos: [
        {
          videoId: 'old_vid_001',
          title: 'Voyager 1 Signal',
          channel: 'NASA JPL',
          tab: 'youtubeSearch',
          reason: 'official',
          url: 'https://www.youtube.com/watch?v=old_vid_001',
        },
      ],
      webFindings: [
        {
          title: 'Voyager Telemetry',
          url: 'https://voyager.jpl.nasa.gov/',
          sourceName: 'JPL',
          publishedOrYear: '2026',
          keyFact: 'Signal received',
          epistemicStatus: 'measured',
          isPreprint: false,
          peerReviewed: false,
        },
      ],
    },
    counts: { youtubeRaw: 5, youtubeAccepted: 1 },
  });

  assert.ok(migrated);
  assert.equal(migrated.topic, 'Voyager 1 Interstellar');
  assert.equal(migrated.externalSources[0]?.verificationStatus, 'ai_reported_unverified');
  assert.equal(migrated.audit.acceptedVideos[0]?.videoId, 'old_vid_001');
  assert.equal(migrated.audit.webFindings[0]?.verificationStatus, 'ai_reported_unverified');

  // Extract map with multi-project isolation
  const migratedMap = extractLegacyResearchMapFromSection({
    researchSessionsByProject: {
      'proj-1': { topic: 'Project One Topic', groundedSources: [] },
      'proj-2': { topic: 'Project Two Topic', groundedSources: [] },
    },
  });
  assert.equal(Object.keys(migratedMap).length, 2);
  assert.equal(migratedMap['proj-1']?.topic, 'Project One Topic');
  assert.equal(migratedMap['proj-2']?.topic, 'Project Two Topic');

  // Failed secure delete MUST NOT mark cleanup done and MUST retry cleanly on next run
  const retryAsync = new Map<string, string>();
  const retrySecure = new Map<string, string>([
    ['scout.gemini.apiKey', 'stuck-gemini-key'],
    ['scout.youtube.apiKey', 'keep-this-youtube-key'],
  ]);
  let failOnce = true;
  const failedAttempt = await runLegacyAiProviderCleanupOnce({
    deleteSecureKey: async (key) => {
      if (failOnce && key === 'scout.gemini.apiKey') {
        failOnce = false;
        throw new Error('keystore temporarily locked');
      }
      retrySecure.delete(key);
    },
    getAsyncItem: async (k) => retryAsync.get(k) ?? null,
    setAsyncItem: async (k, v) => {
      retryAsync.set(k, v);
    },
    removeAsyncItem: async (k) => {
      retryAsync.delete(k);
    },
  });
  assert.equal(failedAttempt.ran, true);
  assert.ok(failedAttempt.errors.length >= 1);
  assert.equal(retryAsync.has('scout:migration:manual-external-ai:v1'), false);

  const retryAttempt = await runLegacyAiProviderCleanupOnce({
    deleteSecureKey: async (key) => {
      retrySecure.delete(key);
    },
    getAsyncItem: async (k) => retryAsync.get(k) ?? null,
    setAsyncItem: async (k, v) => {
      retryAsync.set(k, v);
    },
    removeAsyncItem: async (k) => {
      retryAsync.delete(k);
    },
  });
  assert.equal(retryAttempt.ran, true);
  assert.equal(retryAttempt.errors.length, 0);
  assert.equal(retrySecure.has('scout.gemini.apiKey'), false);
  assert.equal(retrySecure.get('scout.youtube.apiKey'), 'keep-this-youtube-key');
  assert.ok(retryAsync.has('scout:migration:manual-external-ai:v1'));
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
        return q === 'JWST Hycean K2-18b DMS' ? [] : [makeVideo(10)];
      },
      runRadarSearch: async () => {
        // Fails with transient error once, then succeeds on retry
        if (quotaChCalls === 0) {
          quotaChCalls += 1;
          throw new Error('503 temporary upstream error');
        }
        return analyzeOpportunityVideos([makeVideo(11)], Date.parse('2026-12-25T10:00:00Z'));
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
  const cleanReport = auditEnglishScriptForHumanAndTts('A short clean science narration sentence.');
  const scriptPkg = buildScriptAuditRequestPackage({
    projectId: 'p-auto',
    topic: 'Deep Sea Extremophiles',
    scriptText: 'Clean voice line ```nested fence``` still safe.',
    scriptVariant: 'clean_tts',
    referenceUrls: ['https://astrobiology.nasa.gov/example/'],
    localAudit: cleanReport,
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
  const cvMaster = buildOptimizedCosyVoiceMasterText();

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
  assert.ok(!FA_RE.test(snapPromptText), 'Formatted snapshot must contain zero Persian characters');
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
  });
  assert.ok(!FA_RE.test(cur.content), 'Stage B package must contain zero Persian characters');
  assert.ok(cur.content.includes(idMaster), 'Stage B must include full Channel Identity V2.1');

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
  assert.ok(fup.content.includes(idMaster), 'Stage C must include full Channel Identity V2.1');
  assert.ok(fup.content.includes('vid_16'), 'Stage C must not truncate accepted videos at 12');
  assert.ok(fup.content.includes('noise_15'), 'Stage C must not truncate rejected items at 12');
  assert.ok(fup.content.includes('query_1'), 'Stage C must not truncate prior search queries');

  // Script Audit package: pure English + full masters
  const aud = buildScriptAuditRequestPackage({
    projectId: 'p15',
    topic,
    scriptText: 'A magnetar field can stretch an atom into a needle.',
    localAudit: auditEnglishScriptForHumanAndTts(
      'A magnetar field can stretch an atom into a needle.',
    ),
  });
  assert.ok(!FA_RE.test(aud.content), 'Script Audit package must contain zero Persian characters');
  assert.ok(aud.content.includes(idMaster));
  assert.ok(aud.content.includes(cvMaster));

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
    includeChannelIdentity: true,
    includeCosyVoicePlan: true,
    requireWebVerification: true,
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
    compiled.prompt.includes(cvMaster),
    'Final prompt must include full CosyVoice 3 A–Q master',
  );
  assert.ok(FA_RE.test(compiled.persianAuditPrompt), 'Persian audit prompt must remain in Persian');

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
    pillar: 'auto' as const,
    narrativeMode: 'auto' as const,
    productionLevel: 'standard' as const,
    customFocus: 'Focus on lensing mass maps',
    selectedAngle: '',
    includeChannelIdentity: true,
    includeCosyVoicePlan: true,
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
      prefs: { ...basePrefs, persianStyle: 'faithful', includeChannelIdentity: false },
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

  // Legacy migration NEVER authorizes external_ai_validated or sufficiencyMet: true without package + import proof
  const migrated = migrateLegacyResearchEntry({
    topic: 'Legacy Topic',
    workflowState: 'ready_for_prompt',
    sufficiencyMet: true,
    sufficiencyStatus: 'complete',
    plan: { source: 'external_ai_validated', executionSource: 'external_ai_validated' },
    packages: [],
    imports: [],
    externalSources: [],
  });
  assert.notEqual(migrated?.plan.source, 'external_ai_validated');
  assert.equal(migrated?.sufficiencyMet, false);
  assert.equal(
    verifySnapshotLinkage({ session: migrated, snapshot: undefined, currentFingerprint: fpBase })
      .linked,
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
    pillar: 'auto' as const,
    narrativeMode: 'auto' as const,
    productionLevel: 'standard' as const,
    customFocus: 'Separate confirmed detections from models',
    selectedAngle: 'How Europa Plumes Actually Work',
    includeChannelIdentity: false, // Even if toggled off, Single & Phase 2 research-backed long-form MUST lock ON!
    includeCosyVoicePlan: false,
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
    radarAnalysis: analyzeOpportunityVideos(ytVids.slice(0, 4), Date.parse('2026-12-25T10:10:00Z')),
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
      channelInsights: ['High-performing ocean-world titles lead with concrete evidence tension.'],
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
    includeChannelIdentity: false,
    includeCosyVoicePlan: false,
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
    assert.ok(out.prompt.includes('@astrumspace'), `${wf} must forward Stage-A channelCandidates`);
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
        out.prompt.includes(buildOptimizedCosyVoiceMasterText().slice(0, 120)),
        `${wf} must lock full CosyVoice 3 A–Q`,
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
void test('20. Red Team fixes — multi-paragraph extraction, Note preservation, abbreviations, stealth tropes, unbalanced strong, tragic laughter, instruction spoofing, Stage B dedup/compaction, Phase 1 slimming, Phase 2 handoff, URL provenance, and neutral English keys', () => {
  // 1) Multi-paragraph Text to synthesize: keeps paragraph 2 & detects issues inside it
  const instrA = getCosyVoiceInstruction('A').enInstruction;
  const multiParaCosy = [
    'TITLE: Why Europa Might Hide an Ocean',
    'Thumbnail: ICE WALL?',
    '[00:00–00:30] | Section: Hook | Code: [COSYVOICE A] | Speaker: Mohsen | Speed: 1.00x',
    `Instruction: ${instrA}`,
    'Text to synthesize: Europa orbits Jupiter under a crust of cracked ice.',
    '',
    'We delve deeper and know for sure life waits below.',
    '',
    '00:00 Intro',
    'Tags: europa, jupiter, ocean',
  ].join('\n');
  const multiAudit = auditEnglishScriptForHumanAndTts(multiParaCosy, {
    includeCosyVoiceFile: true,
    cosyVoiceCodes: ['A'],
  });
  assert.ok(
    multiAudit.findings.some((f) => f.id === 'ai-cliches'),
    'Paragraph 2 inside Text to synthesize: must be audited (delve)',
  );
  assert.ok(
    multiAudit.findings.some((f) => f.id === 'epistemic-overclaim'),
    'Expanded overclaim (know for sure) must be caught',
  );

  // 2) Organic spoken "Note: that observatory..." must NOT truncate following text
  const noteScript =
    'Astronomers tracked the signal for six nights straight. Note: that observatory only runs during dry winter weeks. Then we delve into the second spectrum and discover what shifted.';
  const noteAudit = auditEnglishScriptForHumanAndTts(noteScript);
  assert.ok(
    noteAudit.findings.some((f) => f.id === 'ai-cliches'),
    'Organic spoken "Note:" must NOT truncate the rest of the script',
  );

  // 3) Abbreviations must NOT shred sentence count
  const abbrScript =
    'Dr. Vance at the U.S. observatory started at 8 a.m. near St. Helena to measure Saturn rings clearly.';
  const abbrAudit = auditEnglishScriptForHumanAndTts(abbrScript);
  assert.equal(abbrAudit.sentenceCount, 1, 'Abbreviations should keep one logical sentence intact');

  // 4) Stealth YouTube-AI slop tropes + expanded TTS symbols + unbalanced <strong> + tragic [laughter]
  const nastyScript =
    "Here's the truth: we will rewrite the textbooks. Imagine a world where <strong>Europa drops to -180C, sits 4.2 ly away, accelerates at 3 m/s^2, and shines 3x brighter, e.g. under Jupiter. [laughter] The crew died in the tragic crash.";
  const nastyAudit = auditEnglishScriptForHumanAndTts(nastyScript);
  assert.ok(
    nastyAudit.findings.some((f) => f.id === 'ai-cliches'),
    'Stealth slop tropes caught',
  );
  assert.ok(
    nastyAudit.findings.some((f) => f.id === 'tts-symbols-and-parens'),
    'Expanded TTS symbols (-180C, 4.2 ly, m/s^2, 3x, e.g.) caught',
  );
  assert.ok(
    nastyAudit.findings.some((f) => f.id === 'unbalanced-strong-tag'),
    'Unbalanced <strong> tag caught',
  );
  assert.ok(
    nastyAudit.findings.some((f) => f.id === 'laughter-in-serious-context'),
    '[laughter] in tragic/lethal context caught',
  );

  // 5) Reject 52-char prefix hijack AND [COSYVOICE Z] in validateTwoFileNarrationConsistency
  const prefixHijack = instrA.slice(0, 105);
  const hijackCosy = `[00:00–00:30] | Section: Hook | Code: [COSYVOICE A] | Speaker: Mohsen | Speed: 1.00x\nInstruction: ${prefixHijack}\nText to synthesize: Europa hides a salty ocean beneath thick ice.`;
  const hijackRes = validateTwoFileNarrationConsistency(
    hijackCosy,
    'Europa hides a salty ocean beneath thick ice.',
  );
  assert.equal(hijackRes.ok, false, 'Prefix hijack instruction must fail');

  const bogusCodeCosy = `[00:00–00:30] | Section: Hook | Code: [COSYVOICE Z] | Speaker: Mohsen | Speed: 1.00x\nInstruction: ${instrA}\nText to synthesize: Europa hides a salty ocean beneath thick ice.`;
  const bogusRes = validateTwoFileNarrationConsistency(
    bogusCodeCosy,
    'Europa hides a salty ocean beneath thick ice.',
  );
  assert.equal(bogusRes.ok, false, 'Out-of-range [COSYVOICE Z] must fail');

  // Unbalanced <strong> must fail two-file consistency check too
  const unbalCosy = `[00:00–00:30] | Section: Hook | Code: [COSYVOICE A] | Speaker: Mohsen | Speed: 1.00x\nInstruction: ${instrA}\nText to synthesize: <strong>Europa hides an ocean.`;
  const unbalRes = validateTwoFileNarrationConsistency(unbalCosy, 'Europa hides an ocean.');
  assert.equal(unbalRes.ok, false, 'Unbalanced <strong> must fail consistency check');
  assert.ok(unbalRes.issues.some((i) => i.id === 'unbalanced-strong-tag'));

  // Missing Top/Bottom layout is advisory info (does not fail ok on valid narration)
  const minimalOk = `[00:00–00:30] | Section: Hook | Code: [COSYVOICE A] | Speaker: Mohsen | Speed: 1.00x\nInstruction: ${instrA}\nText to synthesize: Europa hides a salty ocean beneath thick ice.`;
  const minimalRes = validateTwoFileNarrationConsistency(
    minimalOk,
    'Europa hides a salty ocean beneath thick ice.',
  );
  assert.equal(minimalRes.ok, true);
  const layoutIssue = minimalRes.issues.find((i) => i.id === 'missing-top-or-bottom-layout');
  assert.equal(layoutIssue?.severity, 'info');

  // 6) Stage B formatFourEngineSnapshotForExternalAi deduplicates runs vs top-level records & compacts analyzedVideos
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
    youtubeOptions: { order: 'relevance', duration: 'medium', days: 0, count: 12, language: 'en' },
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
  assert.ok(snapParsed && typeof snapParsed === 'object' && 'engine1_youtubeSearch' in snapParsed);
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

  // 8) Script Audit fingerprint matches Stage B when brief is passed + includes local findings + factClaims + neutral keys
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
    scriptText: nastyScript,
    localAudit: nastyAudit,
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
