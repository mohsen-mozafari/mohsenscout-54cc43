import assert from 'node:assert/strict';
import test from 'node:test';
import { getCosyVoiceInstruction } from '../lib/scout/channel-blueprint';
import {
  buildScriptAuditRequestPackage,
  PACKAGE_TYPE_RESPONSE,
} from '../lib/scout/external-research-package';
import { validateAndImportScriptAuditResponse } from '../lib/scout/external-research-import';
import { buildFourEngineSnapshot } from '../lib/scout/four-engine-research';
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
import { RESEARCH_PACKAGE_SCHEMA_VERSION } from '../lib/scout/research-engine-catalog';
import { evaluateLocalCompletenessGate } from '../lib/scout/research-coordinator';
import {
  buildRecoveryQueryVariants,
  resolveTwoTrackYouTubeFilters,
  validateAndDisambiguateQuery,
} from '../lib/scout/research-quality-helpers';
import type { Video } from '../lib/scout/youtube';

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

// ---------------------------------------------------------------------------
// Local Completeness Gate
// ---------------------------------------------------------------------------
void test('evaluateLocalCompletenessGate flags empty snapshot incomplete and populated snapshot sufficient', () => {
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
  assert.ok(emptyGate.checks.some((c) => c.severity === 'blocker'));

  const populatedSnap = buildFourEngineSnapshot({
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
  const gateWithSources = evaluateLocalCompletenessGate({
    snapshot: populatedSnap,
    session: {
      topic: 'magnetar flare',
      workflowState: 'curation_response_validated',
      resolvedPillar: 'cosmic_mysteries',
      resolvedNarrativeMode: 'investigation',
      selectedCosyCodes: [],
      roundsCompleted: 1,
      sufficiencyMet: true,
      sufficiencyStatus: 'complete',
      sufficiencyReason: 'ok',
      projectFingerprint: 'fp_12345678',
      plan: {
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
          enabled: false,
          topic: '',
          since: 'year',
          length: 'any',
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
          title: 'ESA Magnetar Note',
          url: 'https://www.esa.int/magnetar',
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
    },
  });
  assert.ok(gateWithSources.status === 'complete' || gateWithSources.status === 'sufficient');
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
});
