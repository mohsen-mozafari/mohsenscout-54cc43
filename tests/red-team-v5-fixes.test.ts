import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  buildCompactCosyVoiceMasterText,
  COSYVOICE_INSTRUCTIONS,
} from '../lib/scout/channel-blueprint';
import { validateAndImportScriptAuditResponse } from '../lib/scout/external-research-import';
import { validateTwoFileNarrationConsistency } from '../lib/scout/humanizer-audit';
import {
  buildPersianAuditFollowUpPrompt,
  parsePhase1PackagingResponse,
} from '../lib/scout/project-prompt';
import { classifyScientificWebSource } from '../lib/scout/research-quality-helpers';
import type { ExternalResearchSession } from '../lib/scout/research-types';

const CANONICAL_A = COSYVOICE_INSTRUCTIONS.find((item) => item.code === 'A')?.enInstruction ?? '';
const CANONICAL_B = COSYVOICE_INSTRUCTIONS.find((item) => item.code === 'B')?.enInstruction ?? '';
const CANONICAL_D = COSYVOICE_INSTRUCTIONS.find((item) => item.code === 'D')?.enInstruction ?? '';

void test('V5-CRIT-01: buildPersianAuditFollowUpPrompt handles partial/legacy ExternalResearchSession without throwing', () => {
  const partialSession: ExternalResearchSession = JSON.parse(
    JSON.stringify({
      projectId: 'proj-wow-v5',
      topic: "Was the 'Wow! Signal' Actually a Natural Space Laser?",
      workflowState: 'curation_imported',
    }),
  );

  const out = buildPersianAuditFollowUpPrompt({
    projectName: 'Wow! Signal Investigation',
    mode: 'long',
    matchedGlossary: [],
    researchSession: partialSession,
    workflow: 'phase2',
    includeCosyVoicePlan: true,
  });

  assert.equal(typeof out, 'string');
  assert.ok(out.includes('Wow! Signal Investigation'));
  assert.ok(out.includes('Speaker: Mohsen'));
  assert.ok(out.includes('Speed: 1.00x'));
  assert.ok(out.includes('[quick_breath]'));
  assert.ok(out.includes('استعلام زنده'));
});

void test('V5-HIGH-01: unverified CosyVoice tokenizer tags emit warning without false exact-text-mismatch', () => {
  const spoken =
    'In August 1977, Big Ear printed six characters on fanfold paper. Nobody has heard that exact narrowband spike repeat since.';
  const cosy = [
    'Title: Was the Wow Signal a Natural Space Laser?',
    'Thumbnail Text: 72 SECONDS',
    '',
    '[00:00–00:08] | Section: Hook | Code: [COSYVOICE B] | Speaker: Mohsen | Speed: 1.00x',
    `Instruction: ${CANONICAL_B}`,
    `Text to synthesize: [quick_breath] ${spoken} [sigh]`,
    '',
    'Description: Full evidence breakdown.',
    'Chapters:',
    '00:00 Hook',
    'Tags: Wow signal, 1,420 mhz, Big Ear, space laser, Arecibo',
    'Hashtags: #WowSignal #RadioAstronomy #Space',
  ].join('\n');

  const res = validateTwoFileNarrationConsistency(cosy, spoken);
  assert.equal(res.exactOrderedMatch, true);
  assert.ok(
    res.issues.some((i) => i.id === 'unverified-cosy-inline-tag' && i.severity === 'warning'),
    `Expected unverified-cosy-inline-tag warning, got ${res.issues.map((i) => i.id).join(',')}`,
  );
  assert.equal(
    res.issues.some((i) => i.id === 'exact-text-mismatch'),
    false,
  );
  // V5-HIGH-04: comma inside "1,420 mhz" must NOT split 5 tags into 6
  assert.equal(
    res.issues.some((i) => i.id === 'seo-tags-cap-exceeded'),
    false,
  );
});

void test('V5-HIGH-02: WPM band tightening, forward gaps, missing Speaker/Speed, and total duration drift are caught', () => {
  const thirtyFiveWords =
    'In August 1977 the Big Ear radio telescope recorded a dramatic seventy two second narrowband spike near fourteen twenty megahertz and astronomers circled the six character printout code in red ink with a single word.';
  const sixtyWords = [
    thirtyFiveWords,
    'Decades later, a small team reviewing archived Arecibo observations proposed that a cold cloud of neutral hydrogen gas could amplify a sudden background flash like a natural cosmic maser.',
  ].join(' ');
  const cosy = [
    'Title: Wow Signal Space Laser',
    'Thumbnail Text: NATURAL LASER?',
    '',
    '[00:00–00:10] | Section: Hook | Code: [COSYVOICE B]',
    `Instruction: ${CANONICAL_B}`,
    `Text to synthesize: ${thirtyFiveWords}`,
    '',
    '[00:45–01:25] | Section: Hypothesis | Code: [COSYVOICE D] | Speaker: Mohsen | Speed: 1.00x',
    `Instruction: ${CANONICAL_D}`,
    `Text to synthesize: ${sixtyWords}`,
    '',
    '[01:25–03:30] | Section: Caveats | Code: [COSYVOICE A] | Speaker: Mohsen | Speed: 1.00x',
    `Instruction: ${CANONICAL_A}`,
    `Text to synthesize: ${thirtyFiveWords}`,
    '',
    'Description: Evidence breakdown.',
    'Chapters:',
    '00:00 Hook',
    '00:45 Hypothesis',
    '01:25 Caveats',
  ].join('\n');
  const clean = [thirtyFiveWords, sixtyWords, thirtyFiveWords].join(' ');

  const res = validateTwoFileNarrationConsistency(cosy, clean);
  const ids = res.issues.map((i) => i.id);
  assert.ok(
    ids.includes('cosy-missing-header-meta'),
    `Expected missing header meta: ${ids.join(',')}`,
  );
  assert.ok(ids.includes('cosy-timestamp-gap-warning'), `Expected gap warning: ${ids.join(',')}`);
  assert.ok(ids.includes('cosy-wpm-drift-warning'), `Expected WPM warning: ${ids.join(',')}`);
  assert.ok(
    ids.includes('cosy-total-duration-drift'),
    `Expected total duration drift: ${ids.join(',')}`,
  );
});

void test('V5-HIGH-03: script audit import rejects inflated overallScore vs 12D avg and inflated parityScore with critical cosyvoice parity issue', () => {
  const payloadAvgMismatch = JSON.stringify({
    packageType: 'mohsen-scout-external-ai-response',
    schemaVersion: '2.0.0',
    requestId: 'aud-v5-avg',
    projectFingerprint: 'fp-wow-v5',
    stage: 'script_audit',
    overallScore: 98,
    humanScore: 95,
    rhythmScore: 95,
    epistemicScore: 95,
    ttsScore: 95,
    parityScore: 100,
    dimensionScores: {
      perplexityNaturalness: 42,
      burstinessMacroCadence: 40,
      structuralAntiFingerprint: 45,
      humanCreatorVoice: 41,
      antiTemplateMonetization: 44,
      disclosureAndLicensing: 40,
      epistemicAndShowHowWeKnow: 43,
      acousticProsodyCosyVoice: 42,
      twoFileParityCleanliness: 44,
      hookAndRetentionEnergy: 45,
      seoSpokenHierarchy: 41,
      factAndUnitRigor: 43,
    },
    issues: [],
    fixPromptEn: '',
  });
  const resAvg = validateAndImportScriptAuditResponse({
    rawText: payloadAvgMismatch,
    expectedRequestId: 'aud-v5-avg',
    expectedProjectFingerprint: 'fp-wow-v5',
  });
  assert.equal(resAvg.ok, false);
  assert.ok(resAvg.errors.some((e) => e.includes('۱۲بُعدی')));

  const payloadParityConflict = JSON.stringify({
    packageType: 'mohsen-scout-external-ai-response',
    schemaVersion: '2.0.0',
    requestId: 'aud-v5-par',
    projectFingerprint: 'fp-wow-v5',
    stage: 'script_audit',
    overallScore: 72,
    humanScore: 75,
    rhythmScore: 75,
    epistemicScore: 75,
    ttsScore: 60,
    parityScore: 100,
    issues: [
      {
        id: 'par-1',
        severity: 'critical',
        category: 'cosyvoice',
        title: 'Critical sentence parity mismatch between CosyVoice and Clean TTS',
        detail: 'Two sentences are missing from clean_tts_script.txt.',
      },
    ],
    fixPromptEn: 'Sync both files verbatim and remove extra sentences.',
  });
  const resParity = validateAndImportScriptAuditResponse({
    rawText: payloadParityConflict,
    expectedRequestId: 'aud-v5-par',
    expectedProjectFingerprint: 'fp-wow-v5',
  });
  assert.equal(resParity.ok, false);
  assert.ok(resParity.errors.some((e) => e.includes('parityScore')));
});

void test('V5-HIGH-04 & V5-MED-05: YouTube chapter rules check and clean blank-line termination', () => {
  const spoken =
    'A faint signal crossed the sky for seventy two seconds and then vanished completely from every telescope that listened afterward.';
  const cosy = [
    'Title: Wow Signal Mystery',
    'Thumbnail Text: 72 SECONDS',
    '[00:00–00:08] | Section: Hook | Code: [COSYVOICE B] | Speaker: Mohsen | Speed: 1.00x',
    `Instruction: ${CANONICAL_B}`,
    `Text to synthesize: ${spoken}`,
    '',
    'Description: Short summary.',
    'Chapters:',
    '00:05 Too Late Start',
    '00:08 Too Close',
    '',
    '04:00 Prose line after blank should not be parsed as chapter',
  ].join('\n');

  const res = validateTwoFileNarrationConsistency(cosy, spoken);
  const ytIssue = res.issues.find((i) => i.id === 'youtube-chapter-rules-invalid');
  assert.ok(
    ytIssue,
    `Expected youtube-chapter-rules-invalid, got ${res.issues.map((i) => i.id).join(',')}`,
  );
  assert.equal(ytIssue.severity, 'warning');
  assert.equal(
    res.issues
      .find((i) => i.id === 'chapter-body-mismatch')
      ?.examples.some((e) => e.includes('04:00')),
    false,
  );
});

void test('V5-MED-01: unknown uppercase bracket tag in both files is blocked', () => {
  const spokenWithUnknownTag =
    'The needle jumped sharply [SOUND_DESIGN: boom] and dropped back to background static.';
  const cosy = [
    'Title: Wow Signal',
    'Thumbnail Text: 6EQUJ5',
    '[00:00–00:06] | Section: Hook | Code: [COSYVOICE B] | Speaker: Mohsen | Speed: 1.00x',
    `Instruction: ${CANONICAL_B}`,
    `Text to synthesize: ${spokenWithUnknownTag}`,
    '',
    'Description: Test.',
    'Chapters:',
    '00:00 Hook',
  ].join('\n');

  const res = validateTwoFileNarrationConsistency(cosy, spokenWithUnknownTag);
  assert.equal(res.ok, false);
  assert.ok(res.issues.some((i) => i.id === 'unknown-cosy-bracket-tag'));
  assert.ok(res.cleanMetadataLeaks.some((m) => m.includes('SOUND_DESIGN')));
});

void test('V5-MED-02: Short mode compact CosyVoice block includes unverified tokenizer warning and Disclosure note', () => {
  const compact = buildCompactCosyVoiceMasterText(['B', 'A']);
  assert.ok(compact.includes('[quick_breath]'));
  assert.ok(compact.includes('[sigh]'));
  assert.ok(compact.includes('Disclosure Note'));
  assert.ok(compact.includes('Altered/Synthetic Content'));
});

void test('V5-MED-03: parsePhase1PackagingResponse normalizes lowercase a-q and rejects R-Z', () => {
  const lowerRes = parsePhase1PackagingResponse(
    [
      'Option A:',
      'Title: Wow Signal Natural Laser Test',
      'Recommended CosyVoice Opening Code: b',
    ].join('\n'),
  );
  assert.equal(lowerRes[0]?.openingCode, '[COSYVOICE B]');

  const outOfRangeRes = parsePhase1PackagingResponse(
    [
      'Option A:',
      'Title: Out Of Range Code Test',
      'Recommended CosyVoice Opening Code: [COSYVOICE Z]',
    ].join('\n'),
  );
  assert.equal(outOfRangeRes[0]?.openingCode, '');
});

void test('V5-MED-06: ProjectPromptStudio clears stale selectedOpeningCode when applying Phase 1 option without code', () => {
  const studioPath = path.resolve(process.cwd(), 'components/scout/ProjectPromptStudio.tsx');
  const src = fs.readFileSync(studioPath, 'utf8');
  assert.equal(src.includes('first.openingCode || selectedOpeningCode'), false);
  assert.equal(src.includes('opt.openingCode || selectedOpeningCode'), false);
  assert.ok(src.includes("selectedOpeningCode: first.openingCode || ''"));
  assert.ok(src.includes("selectedOpeningCode: opt.openingCode || ''"));
});

void test('V5-LOW-01 & V5-LOW-02: bigear.org recognized as institutional archive and duplicate roadmap files removed', () => {
  const bigEar = classifyScientificWebSource({
    url: 'https://www.bigear.org/wowmenu.htm',
    title: 'The Big Ear Wow! Signal Archive',
    sourceType: 'institutional',
  });
  assert.equal(bigEar.isInstitutional, true);
  assert.equal(bigEar.normalizedSourceType, 'institutional');

  const dir = path.resolve(process.cwd(), 'public/assets/aistudio');
  const files = fs.readdirSync(dir);
  assert.equal(
    files.some((f) => f.includes('__1__56a02fd9') || f.includes('__2__56a02fd9')),
    false,
  );
  assert.ok(
    files.includes('Space_Channel_Final_Strategy_Roadmap_FA_FINAL_V2_1_FINAL_QC_56a02fd9.txt'),
  );
});
