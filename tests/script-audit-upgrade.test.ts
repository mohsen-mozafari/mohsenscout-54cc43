import assert from 'node:assert/strict';
import test from 'node:test';
import { validateAndImportScriptAuditResponse } from '../lib/scout/external-research-import';
import {
  PACKAGE_TYPE_RESPONSE,
  buildScriptAuditRequestPackage,
} from '../lib/scout/external-research-package';
import {
  auditEnglishScriptForHumanAndTts,
  validateTwoFileNarrationConsistency,
} from '../lib/scout/humanizer-audit';
import { LARGE_PROMPT_CHAR_LIMIT, buildProjectPrompt } from '../lib/scout/project-prompt';
import { RESEARCH_PACKAGE_SCHEMA_VERSION } from '../lib/scout/research-engine-catalog';
import type { ResearchProject } from '../lib/scout/research-utils';

const PERSIAN_RE = /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const NOW = 1_760_000_000_000;

void test('two-file buildScriptAuditRequestPackage emits ONLY raw scripts + 12-dimension live-search external AI protocol with zero offline bias and zero Persian text', () => {
  const cleanScript =
    'A single spectrum from JWST sparked headlines about life on K2-18b. That number needs one important footnote before we jump to aliens.';
  const cosyScript = [
    '[00:00–00:12] [COSYVOICE A — Opening Hook]',
    'Instruction: Read with calm, curious authority and a measured documentary pace.',
    'Text to synthesize: A single spectrum from JWST sparked headlines about life on K2-18b. [PAUSE] Extra drift sentence.',
  ].join('\n');

  const localAudit = auditEnglishScriptForHumanAndTts(cleanScript, {
    useRawInput: true,
    mode: 'long',
  });
  const parity = validateTwoFileNarrationConsistency(cosyScript, cleanScript);
  assert.equal(parity.ok, false);

  const pkg = buildScriptAuditRequestPackage({
    projectId: 'proj_audit_2file',
    topic: 'JWST K2-18b Biosignature Claims',
    brief: 'Separate measured infrared dips from model assumptions.',
    scriptText: `${cleanScript}\n\n${cosyScript}`,
    cleanScriptText: cleanScript,
    cosyVoiceScriptText: cosyScript,
    // Even if legacy callers pass offline reports, the package MUST ignore them completely
    twoFileParity: parity,
    localAudit,
    useResearchIdentityFingerprint: true,
  });

  // Strict English-only invariant
  assert.equal(PERSIAN_RE.test(pkg.content), false);

  // Separate raw file blocks injected cleanly
  assert.match(pkg.content, /File 1 — Clean TTS Narration \(`clean_tts_script\.txt`\)/);
  assert.match(
    pkg.content,
    /File 2 — CosyVoice 3 Timed Production Script \(`cosyvoice_production_script\.txt`\)/,
  );
  assert.ok(pkg.content.includes(cleanScript));
  assert.ok(pkg.content.includes('Extra drift sentence.'));

  // Zero offline bias: MUST NOT contain any offline scores, regex metrics, or pre-computed parity report
  assert.doesNotMatch(pkg.content, /Offline Dimension Scores/);
  assert.doesNotMatch(pkg.content, /BurstinessStdDev=/);
  assert.doesNotMatch(pkg.content, /Local Offline Audit Baseline/);
  assert.doesNotMatch(pkg.content, /Local Two-File Parity/);

  // Mandatory live web search + 12-dimension rubric + WP:AISIGNS + YouTube Inauthentic Content + CosyVoice + silent deliverable + 100/100 loop
  assert.match(pkg.content, /Mandatory Live Web Search Before Scoring/);
  assert.match(pkg.content, /12-Dimension Deep Inspection Rubric/);
  assert.match(pkg.content, /dimensionScores/);
  assert.match(pkg.content, /postProductionNotes/);
  assert.match(pkg.content, /Inauthentic Content/);
  assert.match(pkg.content, /noun-swap test/i);
  assert.match(pkg.content, /WP:AISIGNS/);
  assert.match(pkg.content, /negative parallelisms/i);
  assert.match(pkg.content, /Stack of No/i);
  assert.match(pkg.content, /Rule of Three/i);
  assert.match(pkg.content, /sibilant/i);
  assert.match(pkg.content, /SILENT AUDIT ONLY — ZERO CONVERSATIONAL COMMENTARY/);
  assert.match(pkg.content, /100\/100/);
  assert.match(pkg.content, /policyRiskScore/);
  assert.match(pkg.content, /detectionRiskScore/);
  assert.match(pkg.content, /parityScore/);
  assert.match(pkg.content, /livePolicyChecks/);
  assert.match(pkg.content, /BOTH.*corrected downloadable.*files/i);
});

void test('validateAndImportScriptAuditResponse stays backwards-compatible and parses new deep-audit fields + resilient category aliases', () => {
  const localAudit = auditEnglishScriptForHumanAndTts('Short sample script for schema check.');
  const pkg = buildScriptAuditRequestPackage({
    projectId: 'proj_schema',
    topic: 'Magnetar Starquakes',
    scriptText: 'Short sample script for schema check.',
    localAudit,
    useResearchIdentityFingerprint: true,
  });

  // 1) Minimal legacy response still succeeds
  const legacyJson = JSON.stringify({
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
    issues: [
      {
        severity: 'warning',
        category: 'rhythm',
        title: 'Uniform sentence length',
        detail: 'Vary sentence lengths more.',
      },
    ],
    fixPromptEn: 'Rewrite with higher burstiness.',
  });
  const legacyRes = validateAndImportScriptAuditResponse({
    rawText: legacyJson,
    expectedRequestId: pkg.metadata.requestId,
    expectedProjectFingerprint: pkg.metadata.projectFingerprint,
  });
  assert.equal(legacyRes.ok, true);
  assert.equal(legacyRes.result?.overallScore, 84);
  assert.equal(legacyRes.result?.policyRiskScore, undefined);

  // 2) Full deep-audit response with alias categories & severities succeeds
  const richJson = JSON.stringify({
    packageType: PACKAGE_TYPE_RESPONSE,
    schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
    requestId: pkg.metadata.requestId,
    projectFingerprint: pkg.metadata.projectFingerprint,
    stage: 'script_audit',
    overallScore: 76,
    humanScore: 71,
    rhythmScore: 78,
    epistemicScore: 84,
    ttsScore: 73,
    policyRiskScore: 89,
    detectionRiskScore: 68,
    parityScore: 95,
    dimensionScores: {
      perplexityNaturalness: 74,
      burstinessMacroCadence: 79,
      structuralAntiFingerprint: 69,
      humanCreatorVoice: 77,
      antiTemplateMonetization: 91,
      disclosureAndLicensing: 96,
      epistemicAndShowHowWeKnow: 85,
      acousticProsodyCosyVoice: 76,
      twoFileParityCleanliness: 95,
      hookAndRetentionEnergy: 84,
      seoSpokenHierarchy: 88,
      factAndUnitRigor: 92,
    },
    livePolicyChecks: ['Checked YouTube Inauthentic Content YPP guidance'],
    postProductionNotes: ['Add 180ms pause before the starquake energy figure'],
    correctionSummary: 'Remove negative parallelisms and shorten paragraph 3.',
    verdictLabel: 'Needs one humanization pass',
    summary: 'Close to publication grade.',
    issues: [
      {
        severity: 'high',
        category: 'youtube_policy',
        title: 'Add measurement method cue',
        detail: 'Explain how X-ray timing revealed the starquake.',
      },
      {
        severity: 'low',
        category: 'sibilance',
        title: 'Dense s-cluster',
        detail: 'Break up consecutive sibilants.',
      },
    ],
    fixPromptEn: 'Apply all fixes and return both files.',
  });
  const richRes = validateAndImportScriptAuditResponse({
    rawText: richJson,
    expectedRequestId: pkg.metadata.requestId,
    expectedProjectFingerprint: pkg.metadata.projectFingerprint,
  });
  assert.equal(richRes.ok, true);
  assert.equal(richRes.result?.policyRiskScore, 89);
  assert.equal(richRes.result?.detectionRiskScore, 68);
  assert.equal(richRes.result?.parityScore, 95);
  assert.equal(richRes.result?.dimensionScores?.perplexityNaturalness, 74);
  assert.equal(richRes.result?.dimensionScores?.factAndUnitRigor, 92);
  assert.deepEqual(richRes.result?.postProductionNotes, [
    'Add 180ms pause before the starquake energy figure',
  ]);
  assert.deepEqual(richRes.result?.livePolicyChecks, [
    'Checked YouTube Inauthentic Content YPP guidance',
  ]);
  assert.equal(richRes.result?.issues[0]?.severity, 'critical');
  assert.equal(richRes.result?.issues[0]?.category, 'epistemic');
  assert.equal(richRes.result?.issues[1]?.severity, 'info');
  assert.equal(richRes.result?.issues[1]?.category, 'cosyvoice');
});

void test('final prompt strengthens Inauthentic Content and WP:AISIGNS humanization rules across Full, Phase 1, and Phase 2 while staying under 48,000 chars', () => {
  const project: ResearchProject = {
    id: 'p_humanize_all_modes',
    name: 'Rogue Black Holes',
    description: 'Gravitational-wave recoil velocities in merging galaxies.',
    storyIds: [],
    videoIds: [],
    createdAt: NOW,
    updatedAt: NOW,
  };

  for (const workflow of ['single', 'phase1', 'phase2'] as const) {
    const built = buildProjectPrompt({
      project,
      stories: [],
      videos: [],
      annotations: {},
      timestampNotes: {},
      mode: 'long',
      workflow,
      tone: 'scientific',
      audienceDepth: 'broad',
      capturedAt: NOW,
    });
    assert.equal(PERSIAN_RE.test(built.prompt), false, `Persian leak in ${workflow}`);
    assert.ok(
      built.charCount < LARGE_PROMPT_CHAR_LIMIT,
      `${workflow} exceeded 48,000 chars (${built.charCount})`,
    );
    assert.match(built.prompt, /WP:AISIGNS/, `Missing WP:AISIGNS in ${workflow}`);
    assert.match(built.prompt, /Inauthentic Content/, `Missing Inauthentic Content in ${workflow}`);
    assert.match(
      built.prompt,
      /negative parallelisms/i,
      `Missing negative parallelisms in ${workflow}`,
    );
  }
});
