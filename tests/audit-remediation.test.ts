import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  buildSharedExactConstraintsText,
  COSYVOICE_META,
  detectNarrativeMode,
} from '../lib/scout/channel-blueprint';
import { detectTopicDisambiguation } from '../lib/scout/brain-semantic-engine';
import {
  validateAndImportCurationResponse,
  validateAndImportScriptAuditResponse,
} from '../lib/scout/external-research-import';
import { computeScriptContentHash } from '../lib/scout/external-research-package';
import { buildFourEngineSnapshot } from '../lib/scout/four-engine-research';
import { auditEnglishScriptForHumanAndTts } from '../lib/scout/humanizer-audit';
import { analyzeOpportunityVideos } from '../lib/scout/opportunity';
import { buildProjectPrompt, parsePhase1PackagingResponse } from '../lib/scout/project-prompt';
import { buildTopicSemanticProfile, scoreCandidateCoherence } from '../lib/scout/research-brain';
import { summarizeLocalJsonDraft } from '../lib/scout/research-brain-agent';
import { evaluateLocalCompletenessGate } from '../lib/scout/research-coordinator';
import { buildClaimEvidenceMatrix } from '../lib/scout/research-intelligence';
import { classifyScientificWebSource } from '../lib/scout/research-quality-helpers';
import type {
  EngineExecutionPlan,
  ExternalResearchSession,
  FourEngineResearchSnapshot,
} from '../lib/scout/research-types';
import type { Video } from '../lib/scout/youtube';

function makeVideo(id: string, title: string, channel = 'ExoLab', views = 150_000): Video {
  return {
    id,
    title,
    description: `${title} astronomy analysis`,
    channel,
    channelId: 'UCEXOLAB0000000000000001',
    image: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    date: '2026-10-01T00:00:00Z',
    duration: '12:00',
    stats: [
      { label: 'views', count: String(views) },
      { label: 'likes', count: String(Math.round(views * 0.04)) },
      { label: 'comments', count: String(Math.round(views * 0.003)) },
    ],
  };
}

function makePlan(fp: string): EngineExecutionPlan {
  return {
    rationaleFa: 'تست رگرسیون',
    source: 'external_ai_validated',
    approvedRequestId: 'plan_req_1',
    approvedFingerprint: fp,
    approvedResearchFingerprint: fp,
    youtubeSearch: {
      query: 'K2-18b DMS JWST',
      order: 'relevance',
      duration: 'medium',
      days: 365,
      count: 10,
      language: 'en',
      region: '',
      definition: 'any',
      caption: 'any',
      eventType: 'any',
    },
    opportunityRadar: {
      query: 'K2-18b biosignature',
      order: 'viewCount',
      duration: 'any',
      days: 365,
      count: 10,
      language: 'en',
      region: '',
    },
    pythonScout: {
      enabled: false,
      topic: 'K2-18b DMS',
      since: 'year',
      length: 'any',
      sort: 'breakout',
      maxResults: 10,
    },
    channelAnalyzerTargets: ['@exolab'],
    videoIntelEnabled: false,
    videoIntelMaxVideos: 0,
    externalWebResearchQueries: [],
    warnings: [],
  };
}

function makeSession(
  fp: string,
  overrides?: Partial<ExternalResearchSession>,
): ExternalResearchSession {
  return {
    topic: 'K2-18b DMS Spectra',
    workflowState: 'ready_for_prompt',
    resolvedPillar: 'worlds_beyond_earth',
    resolvedNarrativeMode: 'investigation',
    selectedCosyCodes: ['A', 'B', 'G', 'N', 'F', 'Q'],
    roundsCompleted: 1,
    sufficiencyMet: true,
    sufficiencyStatus: 'sufficient',
    sufficiencyReason: 'OK',
    projectFingerprint: fp,
    researchFingerprint: fp,
    plan: makePlan(fp),
    audit: {
      qualityPassed: true,
      refinementNeeded: false,
      completenessNoteFa: 'OK',
      engineCoverage: [],
      acceptedVideos: [],
      acceptedChannels: [],
      rejectedItems: [],
      crossEngineInsights: [],
      channelInsights: [],
      titleAndHookSignals: [],
      scienceGaps: [],
      productionResearchNeeds: [],
      missingRequirements: [],
      candidateAngles: [],
      factClaims: [],
      webFindings: [],
    },
    externalSources: [],
    searchQueries: [],
    counts: {
      youtubeRaw: 5,
      youtubeAccepted: 1,
      radarRaw: 3,
      radarAccepted: 0,
      pythonRaw: 0,
      pythonAccepted: 0,
      channelsRaw: 1,
      channelsAccepted: 1,
      webSources: 2,
      externalSourcesAccepted: 2,
      invalidRefsRejected: 0,
      localRuns: 1,
      cachedRuns: 0,
      failedRuns: 0,
    },
    completedAt: '2026-12-28T00:00:00Z',
    ...overrides,
  };
}

function makeFiveVideoSnapshot(): FourEngineResearchSnapshot {
  const vids = Array.from({ length: 5 }, (_, i) =>
    makeVideo(`k2vid00000${i + 1}`, `K2-18b JWST Spectrum Analysis Part ${i + 1}`),
  );
  const snap = buildFourEngineSnapshot({
    collectedAt: '2026-12-28T00:00:00Z',
    youtubeQuery: 'K2-18b DMS JWST',
    youtubeVideos: vids,
    radarQuery: 'K2-18b biosignature',
    radarAnalysis: analyzeOpportunityVideos(vids.slice(0, 3)),
    pythonResponse: null,
    channelAnalyses: [],
  });
  snap.channelAnalyzer = {
    status: 'ok',
    targetIds: ['UCEXOLAB0000000000000001'],
    retrievedAt: '2026-12-28T00:00:00Z',
    fromCache: false,
    totalAvailable: 1,
    includedCount: 1,
    omittedCount: 0,
    channels: [
      {
        channelId: 'UCEXOLAB0000000000000001',
        title: 'ExoLab',
        subscriberCount: 50_000,
        medianViews: 80_000,
        meanViews: 100_000,
        uploadsPerMonth: 4,
        sampleSize: 15,
        sampleConfidence: 'medium',
        winningTitleWords: ['k2-18b', 'jwst', 'spectrum'],
        titlePatterns: ['Why {topic}'],
        topTags: ['jwst', 'exoplanet'],
        bestTimes: [{ day: 'Tue', hourUtc: 15, medianViews: 80_000 }],
        topOutliers: [],
        retrievedAt: '2026-12-28T00:00:00Z',
      },
    ],
    errors: [],
  };
  return snap;
}

void test('RT-1: rejectedCount inflation is tracked and blocked at evaluateLocalCompletenessGate', () => {
  const snap = makeFiveVideoSnapshot();
  const fp = 'fp_rt1_01';
  const res = validateAndImportCurationResponse({
    rawText: JSON.stringify({
      packageType: 'mohsen-scout-external-ai-response',
      schemaVersion: '2.0.0',
      requestId: 'rt1_req_01',
      projectFingerprint: fp,
      stage: 'curation',
      roundIndex: 1,
      qualityPassed: true,
      refinementNeeded: false,
      completenessNoteFa: 'done',
      engineCoverage: [
        {
          engineId: 'youtubeSearch',
          receivedCount: 5,
          relevantCount: 1,
          rejectedCount: 4,
          note: 'dropped 4',
        },
        {
          engineId: 'opportunityRadar',
          receivedCount: 3,
          relevantCount: 0,
          rejectedCount: 3,
          note: 'dropped 3',
        },
        {
          engineId: 'pythonScout',
          receivedCount: 0,
          relevantCount: 0,
          rejectedCount: 0,
          note: 'web',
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
          recordId: 'k2vid000001',
          reason: 'Strong benchmark',
        },
        {
          engineId: 'channelAnalyzer',
          recordId: 'UCEXOLAB0000000000000001',
          reason: 'Strong ch',
        },
      ],
      rejectedRecords: [
        {
          engineId: 'youtubeSearch',
          recordId: 'k2vid000002',
          reason: 'Duplicate overview',
        },
      ],
      externalSources: [
        {
          title: 'NASA K2-18b Observation',
          url: 'https://science.nasa.gov/exoplanets/k2-18b/',
          publisher: 'NASA',
          sourceType: 'institutional',
          isPreprint: false,
          peerReviewed: false,
        },
        {
          title: 'Nature Astronomy K2-18b Reanalysis',
          url: 'https://www.nature.com/articles/s41550-025-00001',
          publisher: 'Nature',
          sourceType: 'peer_reviewed',
          doi: '10.1038/s41550-025-00001',
          isPreprint: false,
          peerReviewed: true,
        },
      ],
      crossEngineInsights: [],
      channelInsights: [],
      titleAndHookSignals: [],
      scienceGaps: [],
      productionResearchNeeds: [],
      missingRequirements: [],
      candidateAngles: [],
      factClaims: [],
    }),
    expectedRequestId: 'rt1_req_01',
    expectedProjectFingerprint: fp,
    snapshot: snap,
  });

  assert.equal(res.ok, true);
  assert.ok((res.audit?.unaccountedRejectedCount ?? 0) > 0);
  const gate = evaluateLocalCompletenessGate({
    snapshot: snap,
    session: makeSession(fp, {
      researchSnapshot: snap,
      externalSources: res.externalSources,
      audit: res.audit!,
    }),
    currentFingerprint: fp,
    isAndroid: false,
    hasYouTubeApiKey: true,
  });
  assert.equal(gate.status, 'incomplete');
  assert.equal(gate.sufficiencyMet, false);
});

void test('RT-3: arXiv sourceType normalizes to preprint and institutional without journal DOI forces peerReviewed=false', () => {
  const arxivCls = classifyScientificWebSource({
    url: 'https://arxiv.org/abs/2601.99999',
    title: 'K2-18b Reanalysis',
    sourceType: 'peer_reviewed',
    isPreprint: false,
    peerReviewed: true,
  });
  assert.equal(arxivCls.isPreprint, true);
  assert.equal(arxivCls.peerReviewed, false);
  assert.equal(arxivCls.normalizedSourceType, 'preprint');

  const stsciCls = classifyScientificWebSource({
    url: 'https://www.stsci.edu/jwst/k2-18b-release',
    title: 'STScI K2-18b Note',
    sourceType: 'institutional',
    peerReviewed: true,
  });
  assert.equal(stsciCls.peerReviewed, false);
});

void test('RT-4 & RT-5: off-topic NASA Mars Rover is noise on Hawking Radiation project and all 21 homonyms are covered', () => {
  const profile = buildTopicSemanticProfile('Hawking Radiation Black Hole Evaporation', '');
  const marsEval = scoreCandidateCoherence(profile, {
    title: 'NASA Mars Rover Finds Strange Rock on Jezero Crater',
    channel: 'SpaceDaily',
    durationSec: 600,
    views: 80_000,
  });
  assert.equal(marsEval.isRelevant, false);
  assert.equal(marsEval.isNoise, true);

  const requiredHomonyms = [
    'Sun',
    'Mercury',
    'Europa',
    'Titan',
    'Galaxy',
    'Corona',
    'Methuselah',
    'Venus',
    'Mars',
    'Jupiter',
    'Saturn',
    'Voyager',
    'Aurora',
    'Pluto',
    'Pulsar',
    'Nova',
    'Eclipse',
    'Horizon',
    'Roman',
    'Ariel',
    'Juice',
  ];
  for (const term of requiredHomonyms) {
    assert.equal(
      detectTopicDisambiguation(term).isAmbiguous,
      true,
      `Expected homonym rule for ${term}`,
    );
  }
});

void test('Persian leaks are sanitized from English buildProjectPrompt across research & story annotations', () => {
  const snap = makeFiveVideoSnapshot();
  const fp = 'fp_leak';
  const built = buildProjectPrompt({
    project: {
      id: 'proj_leak',
      name: 'K2-18b DMS Spectra',
      description: 'Investigate JWST infrared data for K2-18b.',
      createdAt: 1700000000000,
      updatedAt: 1700000000000,
      storyIds: ['s1'],
      videoIds: [],
    },
    stories: [
      {
        id: 's1',
        title: 'JWST K2-18b Observation',
        summary: 'Infrared spectrum analysis summary.',
        body: 'JWST measured transit light.',
        date: 1700000000000,
        source: 'NASA',
        official: true,
        url: 'https://science.nasa.gov/exoplanets/k2-18b/',
        publisher: 'NASA',
      },
    ],
    videos: [],
    annotations: {
      'story:s1': {
        note: 'یادداشت فارسی محرمانه نباید نشت کند',
        quotes: ['نقل قول فارسی آزمایشی'],
      },
    },
    timestampNotes: {},
    tone: 'scientific',
    targetLength: '12-15m',
    workflow: 'single',
    mode: 'long',
    researchSession: makeSession(fp, {
      researchSnapshot: snap,
      plan: {
        ...makePlan(fp),
        topicInterpretation: 'تفسیر موضوع فارسی نشتی',
        disambiguationNotes: 'ابهام‌زدایی فارسی',
        opportunityHypothesis: 'فرضیه فرصت فارسی',
      },
      externalSources: [
        {
          title: 'عنوان منبع فارسی',
          url: 'https://example.org/paper',
          publisher: 'ناشر فارسی',
          supportsClaim: 'ادعای فارسی پشتیبانی',
          caveats: 'محدودیت فارسی',
          verificationStatus: 'ai_reported_unverified',
          sourceType: 'other',
          isPreprint: false,
          peerReviewed: false,
        },
      ],
      audit: {
        acceptedVideos: [],
        acceptedChannels: [],
        rejectedItems: [],
        webFindings: [
          {
            title: 'یافته وب فارسی',
            url: 'https://science.nasa.gov/exoplanets/k2-18b/',
            sourceName: 'منبع فارسی',
            publishedOrYear: '2026',
            keyFact: 'واقعیت کلیدی فارسی',
            caveats: 'نکته فارسی',
            epistemicStatus: 'measured',
            verificationStatus: 'ai_reported_unverified',
          },
        ],
        factClaims: [
          {
            claim: 'ادعای علمی فارسی نباید وارد شود',
            epistemicStatus: 'hypothesis',
            evidenceRefs: [],
            caveats: 'تردید فارسی',
          },
        ],
        episodeBrief: {
          unfairAdvantageAngle: 'زاویه برتری فارسی',
          keyPhysicalMechanisms: ['مکانیسم فارسی'],
          commonMisconceptions: ['برداشت غلط فارسی'],
          openQuestions: ['سوال باز فارسی'],
          recommendedTitles: ['عنوان پیشنهادی فارسی'],
          recommendedHooks: ['هوک فارسی'],
          seoPrimaryKeywords: ['کلیدواژه فارسی'],
          disambiguatedSearchQueries: [],
          persianSummaryFa: 'خلاصه فارسی',
        },
        qualityPassed: true,
        completenessNoteFa: 'یادداشت فارسی',
        refinementNeeded: false,
      },
    }),
  });

  assert.equal(/[\u0600-\u06FF]/.test(built.prompt), false, 'Prompt must have zero Persian leaks');
});

void test('RT-6 & RT-8: multiline Phase 1 hooks are preserved and summarizeLocalJsonDraft accepts channelAnalyzer.targets', () => {
  const parsed = parsePhase1PackagingResponse(`
Option A:
Winning Title: Why K2-18b Signals Confuse Astronomers
Thumbnail Text: NOT ALIEN YET
Thumbnail Visual: Split spectrum bars over muted exoplanet limb
0–5s Spoken Hook: Line one of hook.
Line two of hook that continues seamlessly.
Recommended CosyVoice Opening Code: B
`);
  assert.equal(parsed.length, 1);
  assert.equal(
    parsed[0]?.openingHook,
    'Line one of hook. Line two of hook that continues seamlessly.',
  );

  const draft = summarizeLocalJsonDraft(
    JSON.stringify({
      packageType: 'mohsen-scout-external-ai-response',
      schemaVersion: '2.0.0',
      requestId: 'disc_req_1',
      projectFingerprint: 'fp_disc_1',
      stage: 'discovery',
      roundIndex: 1,
      youtubeSearch: { query: 'K2-18b' },
      opportunityRadar: { query: 'K2-18b' },
      pythonScout: { enabled: false },
      channelAnalyzer: { targets: ['@exolab'] },
    }),
  );
  assert.equal(draft.parsedOk, true);
  assert.equal(
    draft.issuesFa.some((msg) => msg.includes('channelCandidates')),
    false,
  );
});

void test('Stage D rejects humanAuthenticityScore between 40 and 49 when overallScore >= 80', () => {
  const hash = computeScriptContentHash('Sample English narration script.', '');
  const res = validateAndImportScriptAuditResponse({
    rawText: JSON.stringify({
      packageType: 'mohsen-scout-external-ai-response',
      schemaVersion: '2.0.0',
      requestId: 'aud_sym_1',
      projectFingerprint: 'fp_sym_1',
      stage: 'script_audit',
      roundIndex: 1,
      auditedContentHash: hash,
      overallScore: 84,
      humanScore: 82,
      rhythmScore: 84,
      epistemicScore: 86,
      ttsScore: 84,
      humanAuthenticityScore: 45,
      policySafetyScore: 90,
      verdictLabel: 'pass',
      summary: 'Test asymmetry',
      issues: [],
      fixPromptEn: '',
      warnings: [],
    }),
    expectedRequestId: 'aud_sym_1',
    expectedProjectFingerprint: 'fp_sym_1',
    expectedScriptContentHash: hash,
  });
  assert.equal(res.ok, false);
  assert.ok(res.errors.some((e) => e.includes('humanAuthenticityScore')));
});

void test('Humanizer false positives reduced, CosyVoice Fast Split/Text Normalization documented, narrative mode refined, and collectSnapshotIds scans runs[]', () => {
  const astroAudit = auditEnglishScriptForHumanAndTts(
    'The giant star died in a blast wave driven by nuclear fusion. [laughter] NASA, ESA, and JAXA tested hydrogen, helium, and lithium spectra. Simple solar data can show clear spectral bands in the lab.',
    { mode: 'short' },
  );
  assert.equal(
    astroAudit.findings.some((f) => f.id === 'laughter-in-serious-context'),
    false,
  );
  assert.equal(
    astroAudit.findings.some((f) => f.id === 'tricolon-stacking'),
    false,
  );
  assert.equal(
    astroAudit.findings.some((f) => f.id === 'harsh-sibilance-cluster'),
    false,
  );
  const tongueTwisterAudit = auditEnglishScriptForHumanAndTts(
    'Some simple science shows solar spectra clearly across the lab.',
    { mode: 'short' },
  );
  assert.equal(
    tongueTwisterAudit.findings.some((f) => f.id === 'harsh-sibilance-cluster'),
    true,
  );

  assert.match(COSYVOICE_META.settingsNote, /Fast Split/i);
  assert.match(COSYVOICE_META.settingsNote, /Text Normalization/i);
  assert.match(buildSharedExactConstraintsText(), /documentary estimate/i);

  assert.equal(
    detectNarrativeMode(
      'Why Venus phosphine remains disputed after five years',
      'worlds_beyond_earth',
    ),
    'investigation',
  );
  assert.equal(
    detectNarrativeMode('Hidden storm inside Jupiter great red spot', 'worlds_beyond_earth'),
    'mechanism_scale',
  );

  const runSnap = makeFiveVideoSnapshot();
  const baseRec = runSnap.youtubeSearch.records[0];
  assert.ok(baseRec, 'Expected at least one YouTube record in fixture');
  runSnap.youtubeSearch.records = [];
  runSnap.youtubeSearch.runs = [
    {
      runIndex: 1,
      status: 'ok',
      query: 'K2-18b JWST',
      fromCache: false,
      totalAvailable: 1,
      includedCount: 1,
      omittedCount: 0,
      retrievedAt: '2026-12-28T00:00:00Z',
      records: [
        {
          ...baseRec,
          videoId: 'runVid99999',
          url: 'https://www.youtube.com/watch?v=runVid99999',
        },
      ],
    },
  ];
  runSnap.pythonScout.records = [{ video_id: 'pyVid123456', Title: 'Py Match' }];
  const matrix = buildClaimEvidenceMatrix(
    makeSession('fp_m', {
      researchSnapshot: runSnap,
      audit: {
        acceptedVideos: [],
        acceptedChannels: [],
        rejectedItems: [],
        webFindings: [],
        factClaims: [
          {
            claim: 'Run video evidence check',
            epistemicStatus: 'measured',
            evidenceRefs: ['runVid99999', 'pyVid123456'],
          },
        ],
        qualityPassed: true,
        completenessNoteFa: '',
        refinementNeeded: false,
      },
    }),
  );
  assert.equal(matrix.rows[0]?.unresolvedRefs.length, 0);
});

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

void test('npm ci lockfile includes all cross-platform optionalDependencies, devDependencies, and resolved integrity metadata', async () => {
  const [pkgRaw, lockRaw] = await Promise.all([
    readFile(new URL('../package.json', import.meta.url), 'utf8'),
    readFile(new URL('../package-lock.json', import.meta.url), 'utf8'),
  ]);
  const pkgParsed: unknown = JSON.parse(pkgRaw);
  const lockParsed: unknown = JSON.parse(lockRaw);
  assert.ok(isRecord(pkgParsed) && isRecord(lockParsed));
  const deps = isRecord(pkgParsed.dependencies) ? pkgParsed.dependencies : {};
  const devDeps = isRecord(pkgParsed.devDependencies) ? pkgParsed.devDependencies : {};
  const packages = isRecord(lockParsed.packages) ? lockParsed.packages : {};

  for (const dep of [...Object.keys(deps), ...Object.keys(devDeps)]) {
    const entry = packages[`node_modules/${dep}`];
    assert.ok(
      isRecord(entry) && typeof entry.version === 'string' && entry.version.length > 0,
      `Missing top-level package-lock.json entry for ${dep}`,
    );
  }

  const missingOptional: string[] = [];
  const missingResolved: string[] = [];

  for (const [pkgPath, meta] of Object.entries(packages)) {
    if (!pkgPath || !isRecord(meta)) continue;
    if (
      meta.link !== true &&
      meta.inBundle !== true &&
      (typeof meta.resolved !== 'string' || typeof meta.integrity !== 'string')
    ) {
      missingResolved.push(pkgPath);
    }
    const optDeps = isRecord(meta.optionalDependencies) ? meta.optionalDependencies : {};
    for (const optName of Object.keys(optDeps)) {
      const parts = pkgPath.split('node_modules/');
      let resolvedInTree = false;
      for (let i = parts.length; i >= 1; i -= 1) {
        const base = parts.slice(0, i).join('node_modules/');
        const prefix = base && !base.endsWith('/') ? `${base}/` : base;
        const candidate = `${prefix}node_modules/${optName}`;
        if (candidate in packages) {
          resolvedInTree = true;
          break;
        }
      }
      if (!resolvedInTree) {
        missingOptional.push(`${pkgPath} -> ${optName}`);
      }
    }
  }

  assert.deepEqual(
    missingOptional,
    [],
    `Cross-platform optionalDependencies missing from package-lock.json (breaks npm ci on Node 24/npm 11): ${missingOptional.slice(0, 10).join(', ')}`,
  );
  assert.deepEqual(
    missingResolved,
    [],
    `Non-bundled package-lock.json entries missing resolved/integrity: ${missingResolved.slice(0, 10).join(', ')}`,
  );
});
