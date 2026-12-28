import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { buildCompactCosyVoiceMasterText } from '../lib/scout/channel-blueprint';
import { validateAndImportScriptAuditResponse } from '../lib/scout/external-research-import';
import {
  buildPersianAuditFollowUpPrompt,
  parsePhase1PackagingResponse,
} from '../lib/scout/project-prompt';
import { classifyScientificWebSource } from '../lib/scout/research-quality-helpers';
import type { ExternalResearchSession } from '../lib/scout/research-types';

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
