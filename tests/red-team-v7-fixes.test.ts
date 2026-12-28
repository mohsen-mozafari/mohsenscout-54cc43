import assert from 'node:assert/strict';
import test from 'node:test';

import { buildCosyVoiceCodeMenuText } from '../lib/scout/channel-blueprint';
import {
  validateAndImportCurationResponse,
  validateAndImportScriptAuditResponse,
} from '../lib/scout/external-research-import';
import {
  buildCurationRequestPackage,
  buildScriptAuditRequestPackage,
} from '../lib/scout/external-research-package';
import { formatFourEngineSnapshotForPrompt } from '../lib/scout/four-engine-research';
import {
  auditEnglishScriptForHumanAndTts,
  extractCleanScriptFromAiOutput,
  validateTwoFileNarrationConsistency,
} from '../lib/scout/humanizer-audit';
import {
  buildPersianAuditFollowUpPrompt,
  buildProjectPrompt,
  parsePhase1PackagingResponse,
} from '../lib/scout/project-prompt';
import { synthesizeFourEngineBrain } from '../lib/scout/research-brain';
import { isVerifiedInstitutionalHost } from '../lib/scout/research-quality-helpers';
import type {
  ExternalResearchSession,
  FourEngineResearchSnapshot,
  ProjectStudioPrefs,
} from '../lib/scout/research-types';

const NOW = '2026-12-28T00:00:00.000Z';

function makePrefs(overrides: Partial<ProjectStudioPrefs> = {}): ProjectStudioPrefs {
  return {
    mode: 'long',
    longLength: '12-15m',
    pillar: 'defies_expectations',
    narrativeMode: 'investigation',
    productionLevel: 'signature',
    tone: 'casual',
    audienceDepth: 'broad',
    workflow: 'single',
    updatedAt: Date.parse(NOW),
    ...overrides,
  };
}

function makeEmptySnapshot(): FourEngineResearchSnapshot {
  return {
    collectedAt: NOW,
    freshness: 'live',
    planSource: 'external_ai_validated',
    planRequestId: 'disc_v7_1',
    planFingerprint: 'fp_v7_empty',
    youtubeSearch: {
      status: 'ok',
      query: 'JWST little red dots',
      retrievedAt: NOW,
      fromCache: false,
      totalAvailable: 0,
      includedCount: 0,
      omittedCount: 0,
      records: [],
    },
    opportunityRadar: {
      status: 'ok',
      query: 'JWST little red dots',
      methodology: 'median_v1',
      medianViews: null,
      medianViewsPerDay: null,
      retrievedAt: NOW,
      fromCache: false,
      totalAvailable: 0,
      includedCount: 0,
      omittedCount: 0,
      records: [],
    },
    pythonScout: {
      status: 'skipped',
      topic: '',
      ok: false,
      retrievedAt: NOW,
      fromCache: false,
      totalAvailable: 0,
      includedCount: 0,
      omittedCount: 0,
      warnings: [],
      records: [],
    },
    channelAnalyzer: {
      status: 'ok',
      targetIds: [],
      retrievedAt: NOW,
      fromCache: false,
      totalAvailable: 0,
      includedCount: 0,
      omittedCount: 0,
      channels: [],
      errors: [],
    },
  };
}

function makeAiOnlySession(): ExternalResearchSession {
  const esaUrl = 'https://www.esa.int/Science_Exploration/Space_Science/Webb/Little_Red_Dots';
  return {
    topic: 'JWST Little Red Dots',
    workflowState: 'curation_response_validated',
    resolvedPillar: 'defies_expectations',
    resolvedNarrativeMode: 'investigation',
    selectedCosyCodes: ['B', 'E'],
    roundsCompleted: 1,
    sufficiencyMet: false,
    sufficiencyStatus: 'partially_sufficient',
    sufficiencyReason: 'AI-reported sources only',
    projectFingerprint: 'fp_v7_ai_only',
    completedAt: NOW,
    plan: {
      source: 'external_ai_validated',
      rationaleFa: 'برنامه آزمایشی برای بررسی BUG-03/06/15',
      youtubeSearch: {
        query: 'JWST little red dots',
        order: 'relevance',
        duration: 'any',
        days: 365,
        count: 10,
        language: 'en',
        region: 'US',
      },
      opportunityRadar: {
        query: 'JWST little red dots',
        order: 'relevance',
        duration: 'any',
        days: 365,
        count: 10,
        language: 'en',
        region: 'US',
      },
      pythonScout: {
        enabled: false,
        topic: 'JWST little red dots',
        since: 'year',
        length: 'any',
        sort: 'breakout',
        maxResults: 10,
      },
      channelAnalyzerTargets: [],
    },
    searchQueries: ['JWST little red dots'],
    counts: {
      youtubeRaw: 0,
      youtubeAccepted: 0,
      radarRaw: 0,
      radarAccepted: 0,
      pythonRaw: 0,
      pythonAccepted: 0,
      channelsRaw: 0,
      channelsAccepted: 0,
      webSources: 1,
      externalSourcesAccepted: 1,
      invalidRefsRejected: 0,
      localRuns: 0,
      cachedRuns: 0,
      failedRuns: 0,
    },
    externalSources: [
      {
        title: 'ESA Webb Little Red Dots',
        url: esaUrl,
        publisher: 'ESA',
        sourceType: 'institutional',
        supportsClaim: 'Compact red sources detected by NIRCam.',
        verificationStatus: 'ai_reported_unverified',
      },
    ],
    audit: {
      qualityPassed: true,
      refinementNeeded: false,
      completenessNoteFa: 'فقط لینک‌های گزارش‌شده توسط AI موجود است.',
      acceptedVideos: [],
      acceptedChannels: [],
      rejectedItems: [],
      webFindings: [
        {
          title: 'ESA Webb Little Red Dots',
          url: esaUrl,
          sourceName: 'ESA',
          publishedOrYear: '2025',
          keyFact: 'NIRCam identified compact very red galaxies at high redshift.',
          epistemicStatus: 'measured',
          verificationStatus: 'ai_reported_unverified',
        },
      ],
      factClaims: [
        {
          claim: 'JWST detected compact red sources at z > 4.',
          epistemicStatus: 'measured',
          evidenceRefs: [esaUrl],
        },
      ],
    },
  };
}

void test('V7 BUG-01: Phase 1 output contract injects full CosyVoice A-Q code menu', () => {
  const menu = buildCosyVoiceCodeMenuText();
  for (const code of [
    'A',
    'B',
    'C',
    'D',
    'E',
    'F',
    'G',
    'H',
    'I',
    'J',
    'K',
    'L',
    'M',
    'N',
    'O',
    'P',
    'Q',
  ]) {
    assert.ok(menu.includes(`[COSYVOICE ${code}]`), `Expected code ${code} in CosyVoice menu`);
  }

  const built = buildProjectPrompt({
    project: {
      id: 'proj-v7-p1',
      name: 'JWST Little Red Dots',
      description: 'Compact red sources baffling astronomers.',
      storyIds: [],
      videoIds: [],
      createdAt: Date.parse(NOW),
      updatedAt: Date.parse(NOW),
    },
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    workflow: 'phase1',
    tone: 'casual',
    capturedAt: Date.parse(NOW),
  });
  assert.ok(built.prompt.includes('[COSYVOICE A]'), 'Phase 1 prompt must include code A cue');
  assert.ok(built.prompt.includes('[COSYVOICE Q]'), 'Phase 1 prompt must include code Q cue');
});

void test('V7 BUG-02: Script audit import rejects mismatched content hash and warns when omitted', () => {
  const pkg = buildScriptAuditRequestPackage({
    projectId: 'proj-v7-audit',
    topic: 'Europa Ocean',
    scriptText: 'Europa hides a salty ocean beneath fractured ice.',
    prefs: makePrefs(),
    requestId: 'audit_v7_1',
    createdAt: NOW,
  });

  const basePayload = {
    packageType: 'mohsen-scout-external-ai-response',
    schemaVersion: '2.0.0',
    requestId: 'audit_v7_1',
    projectFingerprint: pkg.metadata.projectFingerprint,
    stage: 'script_audit',
    overallScore: 84,
    humanScore: 82,
    rhythmScore: 85,
    epistemicScore: 88,
    ttsScore: 81,
    issues: [],
    fixPromptEn: '',
  };

  const mismatch = validateAndImportScriptAuditResponse({
    rawText: JSON.stringify({ ...basePayload, auditedContentHash: 'sha256:stale-old-draft' }),
    expectedRequestId: 'audit_v7_1',
    expectedProjectFingerprint: pkg.metadata.projectFingerprint,
    expectedScriptContentHash: 'sha256:current-live-draft',
  });
  assert.equal(mismatch.ok, false);
  assert.ok(mismatch.errors.some((e) => e.includes('auditedContentHash') || e.includes('هش نسخه')));

  const missingHash = validateAndImportScriptAuditResponse({
    rawText: JSON.stringify(basePayload),
    expectedRequestId: 'audit_v7_1',
    expectedProjectFingerprint: pkg.metadata.projectFingerprint,
    expectedScriptContentHash: 'sha256:current-live-draft',
  });
  assert.equal(missingHash.ok, true);
  assert.ok(
    missingHash.warnings.some((w) => w.includes('auditedContentHash')),
    'Expected warning when auditedContentHash is omitted',
  );
});

void test('V7 BUG-03 & BUG-06 & BUG-15: AI-only session caps readiness, deduplicates Section E/G URLs, and flags claim-text alignment', () => {
  const session = makeAiOnlySession();
  const esaUrl = 'https://www.esa.int/Science_Exploration/Space_Science/Webb/Little_Red_Dots';

  const built = buildProjectPrompt({
    project: {
      id: 'proj-v7-ai-only',
      name: 'JWST Little Red Dots',
      description: 'Investigate compact red galaxies.',
      storyIds: [],
      videoIds: [],
      createdAt: Date.parse(NOW),
      updatedAt: Date.parse(NOW),
    },
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    workflow: 'phase2',
    tone: 'casual',
    capturedAt: Date.parse(NOW),
    researchSession: session,
  });

  // BUG-03: AI-reported-only sources cannot score "strong"
  assert.ok(
    built.audit.readinessScore <= 64,
    `Expected readinessScore <= 64, got ${built.audit.readinessScore}`,
  );
  assert.notEqual(built.audit.readinessLevel, 'strong');
  const extCheck = built.audit.gaps.find((c) => c.id === 'external-web-sources');
  assert.ok(extCheck);
  assert.equal(extCheck.resolved, false);
  assert.equal(extCheck.severity, 'warning');

  // BUG-06: Section G references already-printed Section E URL instead of repeating it verbatim (3x: allowlist + Section E + factClaims evidenceRefs, not 4x)
  const esaCount = built.prompt.split(esaUrl).length - 1;
  assert.equal(
    esaCount,
    3,
    `Expected ESA URL 3x (allowlist + Section E + factClaims), found ${esaCount}`,
  );
  assert.ok(built.prompt.includes('AI-Reported External URLs'));
  const secG = built.prompt.split('#### G. Reference URL Registry')[1] ?? '';
  assert.equal(secG.includes(esaUrl), false, 'Section G must not repeat Section E URL verbatim');

  // BUG-15: Claim alignment caution in both English prompt and Persian follow-up prompt
  assert.ok(built.prompt.includes('Allowlist checks URL presence only'));
  const followUpFa = buildPersianAuditFollowUpPrompt({
    projectName: 'JWST Little Red Dots',
    mode: 'long',
    matchedGlossary: [],
    audit: built.audit,
    researchSession: session,
    workflow: 'phase2',
  });
  assert.ok(
    followUpFa.includes('هم‌خوانی متن') ||
      followUpFa.includes('Allowlist') ||
      followUpFa.includes('allowlist'),
  );
});

void test('V7 BUG-04 & BUG-07: Removed invented 70/20/10 and corrected Format & Target per mode/workflow', () => {
  const project = {
    id: 'proj-v7-format',
    name: 'Enceladus Plumes',
    description: 'Hydrothermal silica grains.',
    storyIds: [],
    videoIds: [],
    createdAt: Date.parse(NOW),
    updatedAt: Date.parse(NOW),
  };

  const phase1 = buildProjectPrompt({
    project,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    workflow: 'phase1',
    tone: 'casual',
    capturedAt: Date.parse(NOW),
  });
  assert.ok(phase1.prompt.includes('Packaging picker only (no full script yet)'));
  assert.equal(phase1.prompt.includes('70 / 20 / 10'), false);
  assert.equal(phase1.prompt.includes('70/20/10'), false);

  const titles = buildProjectPrompt({
    project,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'titles',
    workflow: 'single',
    tone: 'casual',
    capturedAt: Date.parse(NOW),
  });
  assert.ok(titles.prompt.includes('Packaging only (no full spoken script)'));

  const audit = buildProjectPrompt({
    project,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'audit',
    workflow: 'single',
    tone: 'casual',
    capturedAt: Date.parse(NOW),
  });
  assert.ok(audit.prompt.includes('Audit & pre-recording blueprint'));
});

void test('V7 BUG-05: extractCleanScriptFromAiOutput strips trailing audit reports, SEO metadata, and explicit delimiter', () => {
  const longNarration =
    'For nearly twenty years astronomers stared at a tiny smudge of red light in the deep field and wondered whether our earliest galaxy models had missed something fundamental. New spectroscopic curves from the space telescope finally began separating dust from starlight, revealing how surprisingly dense those young cores actually were across billions of light-years.';
  const withAudit = `${longNarration}\n\nFINAL AUDIT REPORT\nOverall Score: 92/100\nSEO Keywords: JWST, little red dots, galaxies\nAlternate Titles: Did Webb Break Cosmology?`;
  const extractedLong = extractCleanScriptFromAiOutput(withAudit);
  assert.equal(extractedLong.cleanText.includes('FINAL AUDIT REPORT'), false);
  assert.equal(extractedLong.cleanText.includes('SEO Keywords'), false);
  assert.equal(extractedLong.cleanText.includes('Alternate Titles'), false);
  assert.ok(extractedLong.cleanText.includes('tiny smudge of red light'));

  const shortWithDelimiter =
    'Short opening line here.\n=== RESEARCH_AND_SOURCES_START ===\nNASA link: https://science.nasa.gov';
  const extractedShort = extractCleanScriptFromAiOutput(shortWithDelimiter);
  assert.equal(extractedShort.cleanText.includes('RESEARCH_AND_SOURCES_START'), false);
  assert.equal(extractedShort.cleanText.includes('science.nasa.gov'), false);

  const parity = validateTwoFileNarrationConsistency(
    '[00:00–00:10] | Section: Hook | Code: [COSYVOICE B] | Speaker: Mohsen | Speed: 1.00x\nInstruction: Speak warmly.\nText to synthesize: Short opening line here.',
    'Short opening line here.\nSEO Keywords: JWST, cosmos',
  );
  assert.ok(parity.cleanMetadataLeaks.length > 0);
});

void test('V7 BUG-08: parsePhase1PackagingResponse handles Persian headings/digits, #N headers, and rejects R-Z codes', () => {
  const persianRaw = [
    'گزینه اول:',
    'عنوان: آیا این ستاره از کیهان پیرتر است؟',
    'متن روی تامنیل: پیرتر از زمان؟',
    'تصویر تامنیل: ستاره سرخ در برابر ساعت کیهانی',
    'هوک: اخترشناسان عددی دیدند که اصلاً منطقی نبود.',
    'کد CosyVoice: B',
    '',
    'گزینه ۲:',
    'عنوان: راز نور قرمز جیمز وب',
    'متن روی تامنیل: راز وب',
    'تصویر تامنیل: نقطه‌های قرمز در میدان عمیق',
    'قلاب: این نقطه کوچک همه مدل‌ها را زیر سؤال برد.',
    'کد شروع: e',
  ].join('\n');

  const parsedFa = parsePhase1PackagingResponse(persianRaw);
  assert.equal(parsedFa.length, 2);
  assert.equal(parsedFa[0]?.openingCode, '[COSYVOICE B]');
  assert.equal(parsedFa[1]?.openingCode, '[COSYVOICE E]');

  const enHashRaw = [
    'Idea #1',
    'Title: Why HD 140283 Fooled Us',
    'Thumbnail Text: WRONG AGE',
    'Thumbnail Visual: Star next to hourglass',
    'Hook: For years the oldest star looked older than the universe.',
    'CosyVoice Opening: Z',
  ].join('\n');
  const parsedEn = parsePhase1PackagingResponse(enHashRaw);
  assert.equal(parsedEn.length, 1);
  assert.equal(parsedEn[0]?.openingCode, '', 'Invalid code Z must be rejected');
});

void test('V7 BUG-09: Heavy AI-cliche slop script forces rewrite verdict', () => {
  const slop = [
    'Buckle up as we delve into the tapestry of the cosmos and embark on a breathtaking journey.',
    'Let us unpack this game-changing paradigm shift that will blow your mind and shatter everything you thought you knew.',
    'It is not just a star — it is a cosmic symphony in the grand tapestry of spacetime, and you will not believe what scientists just found.',
  ].join(' ');
  const report = auditEnglishScriptForHumanAndTts(slop, { mode: 'short' });
  assert.equal(report.verdict, 'rewrite');
});

void test('V7 BUG-10: Malformed curation snapshot returns clean validation error instead of throwing', () => {
  const validSnap = makeEmptySnapshot();
  const curPkg = buildCurationRequestPackage({
    projectId: 'proj-v7-malformed',
    topic: 'JWST',
    snapshot: validSnap,
    prefs: makePrefs(),
    requestId: 'cur_v7_mal',
  });
  const badSnap = structuredClone(validSnap);
  // Simulate corrupted persisted snapshot missing records arrays
  Object.assign(badSnap.youtubeSearch, { records: null });

  const result = validateAndImportCurationResponse({
    rawText: JSON.stringify({
      packageType: 'mohsen-scout-external-ai-response',
      schemaVersion: '2.0.0',
      requestId: 'cur_v7_mal',
      projectFingerprint: curPkg.metadata.projectFingerprint,
      stage: 'curation',
      roundIndex: 1,
      engineCoverage: [],
      selectedRecords: [],
      rejectedRecords: [],
      externalSources: [],
      factClaims: [],
      qualityPassed: true,
      refinementNeeded: false,
      completenessNote: 'ok',
    }),
    expectedRequestId: 'cur_v7_mal',
    expectedProjectFingerprint: curPkg.metadata.projectFingerprint,
    snapshot: badSnap,
  });
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((e) => e.includes('اسنپ‌شات محلی قدیمی یا ناقص است')));
});

void test('V7 BUG-11: formatFourEngineSnapshotForPrompt emits n/a instead of nullx/NaNx for missing multipliers', () => {
  const snap = makeEmptySnapshot();
  snap.opportunityRadar.includedCount = 1;
  snap.opportunityRadar.totalAvailable = 1;
  snap.opportunityRadar.records = [
    {
      videoId: 'vid_v7_null_mult',
      title: 'Subsurface Ocean Signals',
      url: 'https://www.youtube.com/watch?v=vid_v7_null_mult',
      channel: 'Deep Orbit',
      channelId: 'UCdeepOrbit1',
      views: 50000,
      subscribers: null,
      viewsPerSub: null,
      viewsPerDay: 500,
      momentumScore: 42,
      band: 'watch',
      relativeToMedian: null,
      baselineKind: 'sample_median',
      publishedAt: NOW,
      sampleConfidence: 'low',
      query: 'JWST little red dots',
      retrievedAt: NOW,
    },
  ];
  const text = formatFourEngineSnapshotForPrompt(snap).join('\n');
  assert.equal(text.includes('nullx'), false);
  assert.equal(text.includes('NaNx'), false);
  assert.equal(text.includes('n/ax'), false);
  assert.ok(text.includes('Views/Sub: n/a'));
  assert.ok(text.includes('RelToMedian: n/a'));
});

void test('V7 BUG-12: synthesizeFourEngineBrain emits explicit warning on empty 4-engine snapshot', () => {
  const report = synthesizeFourEngineBrain({
    topic: 'JWST Little Red Dots',
    snapshot: makeEmptySnapshot(),
  });
  assert.ok(
    report.warningsFa.some((w) => w.includes('هیچ رکوردی در ۴ موتور تحقیق وجود ندارد')),
    `Expected empty-snapshot warning, got ${report.warningsFa.join(' | ')}`,
  );
});

void test('V7 extra fix: isVerifiedInstitutionalHost recognizes institutional hosts accurately', () => {
  assert.equal(isVerifiedInstitutionalHost('esa.int'), true);
  assert.equal(isVerifiedInstitutionalHost('science.nasa.gov'), true);
  assert.equal(isVerifiedInstitutionalHost('example-blog.test'), false);
});
