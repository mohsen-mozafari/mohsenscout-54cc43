import assert from 'node:assert/strict';
import test from 'node:test';

import { getCosyVoiceInstruction } from '../lib/scout/channel-blueprint';
import {
  PACKAGE_TYPE_RESPONSE,
  buildScriptAuditRequestPackage,
} from '../lib/scout/external-research-package';
import {
  validateAndImportCurationResponse,
  validateAndImportScriptAuditResponse,
} from '../lib/scout/external-research-import';
import { formatFourEngineSnapshotForPrompt } from '../lib/scout/four-engine-research';
import {
  auditEnglishScriptForHumanAndTts,
  extractCleanScriptFromAiOutput,
  validateTwoFileNarrationConsistency,
} from '../lib/scout/humanizer-audit';
import {
  buildProjectPrompt,
  parsePhase1PackagingResponse,
} from '../lib/scout/project-prompt';
import { synthesizeFourEngineBrain } from '../lib/scout/research-brain';
import { RESEARCH_PACKAGE_SCHEMA_VERSION } from '../lib/scout/research-engine-catalog';
import type { FourEngineResearchSnapshot } from '../lib/scout/research-types';
import type { ExternalResearchSession } from '../lib/scout/research-types';

const NOW = Date.parse('2026-12-27T10:00:00Z');
const PERSIAN_RE = /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

const project = {
  id: 'proj-post-fix',
  name: 'Why the Sun’s corona is hotter than its surface',
  description: 'Coronal heating paradox measured by Parker Solar Probe and Solar Orbiter.',
  storyIds: [],
  videoIds: [],
  createdAt: NOW,
  updatedAt: NOW,
};

function basePromptInput() {
  return {
    project,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long' as const,
    tone: 'scientific' as const,
    capturedAt: NOW,
  };
}

void test('BUG-01/07: Phase 1 owns the A–Q opening-code menu; Titles stays packaging-only and drops the long word budget', () => {
  const phase1 = buildProjectPrompt({
    ...basePromptInput(),
    workflow: 'phase1',
    targetLength: '8-10m',
    audienceDepth: 'broad',
  });
  assert.ok(phase1.prompt.includes('### COSYVOICE OPENING-CODE MENU (A–Q — CHOOSE ONE CODE ONLY)'));
  const menuLines = phase1.prompt.split('\n');
  for (const code of 'ABCDEFGHIJKLMNOPQ') {
    assert.ok(
      menuLines.some((line) => line.startsWith(`- **[COSYVOICE ${code}]**`)),
      `Phase 1 code menu must define code ${code}`,
    );
  }
  assert.equal(PERSIAN_RE.test(phase1.prompt), false);
  assert.ok(phase1.prompt.includes('packaging picker only (no full spoken script)'));

  const titles = buildProjectPrompt({
    ...basePromptInput(),
    mode: 'titles',
    workflow: 'single',
    targetLength: '12-15m',
  });
  assert.equal(titles.prompt.includes('COSYVOICE OPENING-CODE MENU'), false);
  assert.ok(titles.prompt.includes('packaging only (no full spoken script)'));
  assert.equal(titles.prompt.includes('1,200–1,550 spoken words'), false);
  assert.equal(PERSIAN_RE.test(titles.prompt), false);
});

void test('BUG-04: prompts follow the attached V2.1 narrative arc instead of a synthetic 70/20/10 quota', () => {
  const built = buildProjectPrompt({ ...basePromptInput(), targetLength: '8-10m' });
  assert.ok(built.prompt.includes('Wonder → Question → Evidence → Discovery/Explanation → Understanding'));
  assert.equal(built.prompt.includes('70 / 20 / 10'), false);
  assert.equal(built.prompt.includes('max 1 heavy stat'), false);
});

void test('BUG-03: AI-reported-only sources can never mark readiness as strong/100 and carry a human-verification label', () => {
  const aiOnlySession = {
    topic: project.name,
    workflowState: 'curation_imported',
    plan: null,
    roundsCompleted: 1,
    sufficiencyMet: true,
    sufficiencyStatus: 'sufficient',
    audit: {
      acceptedVideos: [],
      acceptedChannels: [],
      webFindings: [
        {
          title: 'Parker Solar Probe overview',
          url: 'https://science.nasa.gov/mission/parker-solar-probe/',
          sourceName: 'NASA',
          keyFact: 'Mission overview page.',
          epistemicStatus: 'measured',
          publishedAt: '2021-12-14',
        },
      ],
      rejectedItems: [],
      factClaims: [
        {
          claim: 'The corona reaches roughly one to three million kelvin.',
          epistemicStatus: 'measured',
          evidenceRefs: ['https://science.nasa.gov/mission/parker-solar-probe/'],
        },
      ],
      episodeBrief: null,
      qualityPassed: true,
      refinementNeeded: false,
    },
    externalSources: [
      {
        title: 'Parker Solar Probe overview',
        url: 'https://science.nasa.gov/mission/parker-solar-probe/',
        publisher: 'NASA',
        sourceType: 'institutional',
        verificationStatus: 'ai_reported_unverified',
        snippet: 'Mission overview page.',
        supportsClaim: 'Corona missions context.',
        isPreprint: false,
        peerReviewed: false,
        epistemicStatus: 'measured',
      },
    ],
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
      localRuns: 0,
      cachedRuns: 0,
      failedRuns: 0,
    },
  } as unknown as ExternalResearchSession;
  const built = buildProjectPrompt({
    ...basePromptInput(),
    researchSession: aiOnlySession,
    targetLength: '8-10m',
    audienceDepth: 'broad',
  });
  assert.ok(built.audit.readinessScore > 0, 'AI-reported sources may add small conditional points');
  assert.ok(built.audit.readinessScore <= 60, `AI-only readiness must be capped at 60, got ${built.audit.readinessScore}`);
  assert.notEqual(built.audit.readinessLevel, 'strong');
  assert.ok(built.audit.readinessLabelFa.includes('راستی‌آزمایی انسانی'));
  assert.ok(built.persianAuditPrompt.includes('امتیاز آمادگی:'));
});

void test('BUG-06/11: mode prompt budgets hold, titles metadata is packaging-only, and Radar never emits "n/ax" for missing metrics', () => {
  const long = buildProjectPrompt({ ...basePromptInput(), targetLength: '12-15m' });
  const phase2 = buildProjectPrompt({
    ...basePromptInput(),
    workflow: 'phase2',
    targetLength: '12-15m',
  });
  const short = buildProjectPrompt({
    ...basePromptInput(),
    mode: 'short',
    workflow: 'single',
    targetLength: '45-60s',
  });
  const titles = buildProjectPrompt({
    ...basePromptInput(),
    mode: 'titles',
    workflow: 'single',
    targetLength: '12-15m',
  });
  assert.ok(long.prompt.length < 48_000, `Long prompt ${long.prompt.length} exceeds 48k`);
  assert.ok(phase2.prompt.length < 48_000, `Phase 2 prompt ${phase2.prompt.length} exceeds 48k`);
  assert.ok(short.prompt.length < 26_000, `Short prompt ${short.prompt.length} exceeds 26k`);
  assert.ok(titles.prompt.length < 24_000, `Titles prompt ${titles.prompt.length} exceeds 24k`);
  assert.equal(PERSIAN_RE.test(long.prompt), false);
  assert.equal(PERSIAN_RE.test(short.prompt), false);
  assert.equal(PERSIAN_RE.test(titles.prompt), false);

  const snapshotWithNullMetrics = {
    collectedAt: new Date(NOW).toISOString(),
    freshness: 'live',
    topic: project.name,
    youtubeSearch: {
      query: 'coronal heating',
      options: {},
      status: 'ok',
      includedCount: 0,
      totalAvailable: 0,
      records: [],
    },
    opportunityRadar: {
      query: 'coronal heating',
      options: {},
      status: 'ok',
      includedCount: 1,
      totalAvailable: 1,
      methodology: 'm',
      records: [
        {
          videoId: 'vidNullMetric',
          title: 'Null metric radar row',
          channel: 'Lab',
          channelId: 'UC0000000000000000000001',
          url: 'https://www.youtube.com/watch?v=vidNullMetric',
          views: 1000,
          subscribers: 5000,
          viewsPerSub: null,
          viewsPerDay: null,
          momentumScore: null,
          relativeToMedian: null,
          outlierScore: null,
          peerOutlierScore: null,
          publishedAt: '2026-09-01T00:00:00Z',
        },
      ],
    },
    pythonScout: { status: 'ok', topic: project.name, records: [] },
    channelAnalyzer: { status: 'ok', targets: [], channels: [] },
  } as unknown as FourEngineResearchSnapshot;
  const rendered = formatFourEngineSnapshotForPrompt(snapshotWithNullMetrics, {
    compactForScriptPrompt: true,
    tightCompact: true,
  }).join('\n');
  assert.equal(rendered.includes('n/ax'), false, 'Missing metric must render as n/a, not n/ax');
  assert.ok(rendered.includes('Views/Sub: n/a'));
});

void test('BUG-08: Phase 1 parser accepts non-standard and Persian headers/labels and rejects invented codes', () => {
  const weird = `**Idea #1: Hotter Outside**
Title: Hotter Outside
Thumbnail Text: HOTTER OUTSIDE
Hook: Space gets colder away from a fire. Not around the Sun.
CosyVoice Opening: [B]`;
  const weirdOptions = parsePhase1PackagingResponse(weird);
  assert.equal(weirdOptions.length, 1);
  assert.equal(weirdOptions[0].title, 'Hotter Outside');
  assert.equal(weirdOptions[0].openingCode, '[COSYVOICE B]');

  const persianMixed = `گزینه A
عنوان: The Sun Is Hotter on the Outside
متن تامبنیل: HOTTER OUTSIDE
قلاب: Space should get colder away from the Sun.
کد بازکن: [COSYVOICE B]`;
  const persianOptions = parsePhase1PackagingResponse(persianMixed);
  assert.equal(persianOptions.length, 1);
  assert.equal(persianOptions[0].title, 'The Sun Is Hotter on the Outside');
  assert.equal(persianOptions[0].openingCode, '[COSYVOICE B]');

  const invented = `### Option A — Bad Code
Title: Bad Code
CosyVoice Opening Code: R (experimental style)`;
  const inventedOptions = parsePhase1PackagingResponse(invented);
  assert.equal(inventedOptions[0].openingCode, '', 'Codes outside A–Q must not be accepted');
});

void test('BUG-02: Stage D audit import rejects a mismatched AI-declared hash, accepts the current hash, and warns when the hash is missing', () => {
  const pkg = buildScriptAuditRequestPackage({
    projectId: 'proj_hash_check',
    topic: 'Magnetar Starquakes',
    scriptText: 'Short sample script for the hash integrity check.',
    useResearchIdentityFingerprint: true,
  });
  const responseBase = {
    packageType: PACKAGE_TYPE_RESPONSE,
    schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
    requestId: pkg.metadata.requestId,
    projectFingerprint: pkg.metadata.projectFingerprint,
    stage: 'script_audit',
    overallScore: 84,
    humanScore: 82,
    rhythmScore: 85,
    epistemicScore: 88,
    ttsScore: 81,
    summary: 'Strong base draft.',
    issues: [],
    fixPromptEn: 'No fixes required.',
  };
  const mismatched = validateAndImportScriptAuditResponse({
    rawText: JSON.stringify({ ...responseBase, auditedContentHash: 'sh1_00000000' }),
    expectedRequestId: pkg.metadata.requestId,
    expectedProjectFingerprint: pkg.metadata.projectFingerprint,
    expectedScriptContentHash: pkg.metadata.scriptContentHash,
  });
  assert.equal(mismatched.ok, false);
  assert.ok(mismatched.errors.some((e) => e.includes('auditedContentHash')));

  const matching = validateAndImportScriptAuditResponse({
    rawText: JSON.stringify({
      ...responseBase,
      auditedContentHash: pkg.metadata.scriptContentHash,
    }),
    expectedRequestId: pkg.metadata.requestId,
    expectedProjectFingerprint: pkg.metadata.projectFingerprint,
    expectedScriptContentHash: pkg.metadata.scriptContentHash,
  });
  assert.equal(matching.ok, true);

  const missing = validateAndImportScriptAuditResponse({
    rawText: JSON.stringify(responseBase),
    expectedRequestId: pkg.metadata.requestId,
    expectedProjectFingerprint: pkg.metadata.projectFingerprint,
    expectedScriptContentHash: pkg.metadata.scriptContentHash,
  });
  assert.equal(missing.ok, true);
  assert.ok(missing.warnings.some((w) => w.includes('اعلام نشده')));

  const legacyNoExpected = validateAndImportScriptAuditResponse({
    rawText: JSON.stringify({ ...responseBase, auditedContentHash: 'sh1_00000000' }),
    expectedRequestId: pkg.metadata.requestId,
    expectedProjectFingerprint: pkg.metadata.projectFingerprint,
  });
  assert.equal(legacyNoExpected.ok, true, 'Backward compatible when no expected hash is supplied');
});

void test('BUG-05: trailing audit report and SEO keywords never leak into clean TTS text', () => {
  const unwrapped = `Winning Title: The Sun Is Hotter on the Outside
Thumbnail Text: HOTTER OUTSIDE
Opening Hook (0–5s): Space should get colder away from the Sun.
Runtime: ~8:30 at ~152 WPM

[COSYVOICE B] | 00:00–00:20 | Speaker: Mohsen | Speed: 1.00x
Instruction: Calm, grounded, measured curiosity.
Text: Space should get colder away from the Sun. Around the Sun, it does the opposite.

FINAL AUDIT REPORT
Human 88. Fact check passed.`;
  const extracted = extractCleanScriptFromAiOutput(unwrapped);
  assert.equal(extracted.extracted, true);
  assert.equal(/FINAL AUDIT REPORT/i.test(extracted.cleanText), false);
  assert.equal(/Fact check passed/i.test(extracted.cleanText), false);

  const clean = 'Space should get colder away from the Sun. Around the Sun, it does the opposite. That should not happen.';
  const cosy = [
    'Winning Title: Hotter Outside',
    '[COSYVOICE B] 00:00–00:08 | Speaker: Mohsen | Speed: 1.00x',
    `Instruction: ${getCosyVoiceInstruction('B').enInstruction}`,
    `Text: ${clean}`,
  ].join('\n');
  const parity = validateTwoFileNarrationConsistency(cosy, `${clean}\nSEO keywords: corona, sun`);
  assert.equal(parity.ok, false);
  assert.ok(
    parity.cleanMetadataLeaks.some((leak) => /SEO keywords/i.test(leak)),
    'SEO keywords line in the clean file must be reported as metadata leakage',
  );
});

void test('BUG-09: a cliché/clickbait-stuffed script is forced to rewrite with a sub-58 score', () => {
  const clicheScript =
    "But the biggest mystery is still ahead. This changes everything, and the universe has a secret that scientists don't want you to know. Here's the shocking truth: the truth is more shocking than you think. In conclusion, it's not just a discovery — it's a revolution. [laughter] This is insane, mind-blowing, and you won't believe what happens next. The Sun is hot. It is very hot. It is extremely hot. It is incredibly hot. Scientists say it is hot. Experts believe it is hot. Some people think it is hot. It is said that it is hot.";
  const report = auditEnglishScriptForHumanAndTts(clicheScript, {
    targetLength: '45-60s',
    mode: 'short',
    useRawInput: true,
  });
  assert.equal(report.verdict, 'rewrite');
  assert.ok(report.overallScore < 58, `Cliché script must score below 58, got ${report.overallScore}`);
  assert.ok(
    report.findings.some((f) => f.id === 'ai-cliches' && f.severity === 'critical'),
    'Repeated AI/trailer clichés must be a critical finding',
  );
});

void test('BUG-10: a legacy snapshot missing engine arrays returns a clean curation import error instead of throwing', () => {
  const legacySnapshot = {
    youtubeSearch: {
      query: 'q',
      options: {},
      status: 'ok',
      retrievedAt: new Date(NOW).toISOString(),
      records: [
        {
          videoId: 'vid00000001',
          title: 'Corona heat',
          channel: 'Lab',
          channelId: 'UC1234567890123456789012',
          url: 'https://www.youtube.com/watch?v=vid00000001',
          views: 1000,
          publishedAt: '2026-09-01T00:00:00Z',
        },
      ],
    },
    opportunityRadar: {
      query: 'q',
      options: {},
      status: 'ok',
      retrievedAt: new Date(NOW).toISOString(),
      records: [],
    },
    pythonScout: { topic: 't', status: 'ok', retrievedAt: new Date(NOW).toISOString() },
    channelAnalyzer: { targets: [], status: 'ok', retrievedAt: new Date(NOW).toISOString(), channels: [] },
  } as unknown as FourEngineResearchSnapshot;
  const response = {
    packageType: PACKAGE_TYPE_RESPONSE,
    schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
    requestId: 'cur_x',
    projectFingerprint: 'fp_v2_x',
    stage: 'curation',
    roundIndex: 2,
    engineCoverage: [
      { engineId: 'youtubeSearch', receivedCount: 1, relevantCount: 1, rejectedCount: 0 },
      { engineId: 'opportunityRadar', receivedCount: 0, relevantCount: 0, rejectedCount: 0 },
      { engineId: 'pythonScout', receivedCount: 0, relevantCount: 0, rejectedCount: 0 },
      { engineId: 'channelAnalyzer', receivedCount: 0, relevantCount: 0, rejectedCount: 0 },
    ],
    selectedRecords: [
      { engineId: 'youtubeSearch', recordId: 'vid00000001', role: 'benchmark', reason: 'x' },
    ],
    rejectedRecords: [],
    crossEngineInsights: ['x'],
    channelInsights: [],
    externalSources: [],
    factClaims: [],
    candidateAngles: [],
    titleAndHookSignals: [],
    scienceGaps: [],
    productionResearchNeeds: [],
    missingRequirements: [],
    episodeBrief: {
      unfairAdvantageAngle: 'x',
      keyPhysicalMechanisms: ['x'],
      commonMisconceptions: ['x'],
      openQuestions: ['x'],
      recommendedTitles: ['x'],
      recommendedHooks: ['x'],
      seoPrimaryKeywords: ['x'],
      disambiguatedSearchQueries: ['x'],
      executiveSummary: 'x',
    },
    qualityPassed: false,
    refinementNeeded: true,
    completenessNote: 'x',
  };
  let result: ReturnType<typeof validateAndImportCurationResponse> | undefined;
  assert.doesNotThrow(() => {
    result = validateAndImportCurationResponse({
      rawText: JSON.stringify(response),
      expectedRequestId: 'cur_x',
      expectedProjectFingerprint: 'fp_v2_x',
      expectedRoundIndex: 2,
      snapshot: legacySnapshot,
    });
  });
  assert.equal(result?.ok, false);
  assert.ok(
    result?.errors.some((e) => e.includes('اسنپ‌شات قدیمی/ناقص است')),
    `Expected clean legacy snapshot error, got: ${result?.errors.join(' | ')}`,
  );
});

void test('BUG-12: empty four-engine snapshot reports a zero-data coherence warning instead of staying silent', () => {
  const emptySnapshot = {
    collectedAt: new Date(NOW).toISOString(),
    freshness: 'live',
    topic: project.name,
    youtubeSearch: {
      query: 'q',
      options: {},
      status: 'ok',
      includedCount: 0,
      totalAvailable: 0,
      records: [],
    },
    opportunityRadar: {
      query: 'q',
      options: {},
      status: 'ok',
      includedCount: 0,
      totalAvailable: 0,
      methodology: 'm',
      records: [],
    },
    pythonScout: { status: 'ok', topic: project.name, records: [] },
    channelAnalyzer: { status: 'ok', targets: [], channels: [] },
  } as unknown as FourEngineResearchSnapshot;
  const brain = synthesizeFourEngineBrain({ snapshot: emptySnapshot, topic: project.name });
  assert.equal(brain.overallCoherence, 0);
  assert.ok(brain.warningsFa.some((w) => w.includes('هیچ رکوردی در موتورها نیست')));
});
