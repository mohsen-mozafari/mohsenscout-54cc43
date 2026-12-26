import assert from 'node:assert/strict';
import test from 'node:test';

import { OUTPUT_DELIMITERS, TIMELY_DISCOVERY_RE } from '../lib/scout/channel-blueprint';
import { validateAndImportScriptAuditResponse } from '../lib/scout/external-research-import';
import {
  buildScriptAuditRequestPackage,
  computeScriptContentHash,
  PACKAGE_TYPE_RESPONSE,
} from '../lib/scout/external-research-package';
import {
  auditEnglishScriptForHumanAndTts,
  validateTwoFileNarrationConsistency,
} from '../lib/scout/humanizer-audit';
import { buildProjectPrompt, parsePhase1PackagingResponse } from '../lib/scout/project-prompt';
import {
  buildFilteredExternalFixPrompt,
  resolveTwoFileAuditPair,
} from '../lib/scout/prompt-studio';
import { buildTopicSemanticProfile } from '../lib/scout/research-brain';
import { RESEARCH_PACKAGE_SCHEMA_VERSION } from '../lib/scout/research-engine-catalog';
import { mergeGapProgress } from '../lib/scout/research-quality-helpers';
import type { ProjectStudioPrefs } from '../lib/scout/research-types';
import type { ResearchProject } from '../lib/scout/research-utils';

function makeProject(overrides: Partial<ResearchProject> = {}): ResearchProject {
  return {
    id: 'proj_v3_v4',
    name: 'Challenger 1986 Launch Failure',
    description: 'Engineering timeline of the Challenger O-ring seal failure.',
    createdAt: 1000,
    updatedAt: 1000,
    storyIds: [],
    videoIds: [],
    ...overrides,
  };
}

function makePrefs(overrides: Partial<ProjectStudioPrefs> = {}): ProjectStudioPrefs {
  return {
    updatedAt: 1000,
    mode: 'short',
    shortLength: '30-45s',
    longLength: '12-15m',
    tone: 'scientific',
    audienceDepth: 'deep',
    productionLevel: 'auto',
    workflow: 'single',
    includeChannelIdentity: true,
    includeCosyVoicePlan: true,
    requireWebVerification: true,
    promptSourceMode: 'manual',
    manualTopic: 'Challenger 1986 Launch Failure',
    manualBrief: 'Explain the O-ring cold-weather failure with factual reverence.',
    ...overrides,
  };
}

void test('V3 #2 & #6: single-file hash ignores empty secondary file and rejects already-combined primary pair', () => {
  const combinedText = [
    OUTPUT_DELIMITERS.cleanScriptStart,
    'Light bends across the lens in a quiet arc.',
    OUTPUT_DELIMITERS.cleanScriptEnd,
    OUTPUT_DELIMITERS.cosyTimedScriptStart,
    '[00:00–00:05] A (Hook)',
    'Light bends across the lens in a quiet arc.',
    OUTPUT_DELIMITERS.cosyTimedScriptEnd,
  ].join('\n');

  const pairError = resolveTwoFileAuditPair(
    combinedText,
    '[00:00–00:05] A (Hook)\nSecond script pasted separately.',
  );
  assert.equal(pairError.pairIssueKind, 'primary_already_combined');
  assert.ok(pairError.pairErrorFa && pairError.pairErrorFa.length > 0);

  const singleOnly = 'Light bends across the lens in a quiet arc.';
  assert.equal(
    computeScriptContentHash(singleOnly, ''),
    computeScriptContentHash(singleOnly, '   '),
  );
  assert.notEqual(
    computeScriptContentHash(singleOnly, ''),
    computeScriptContentHash(singleOnly, 'Separate cosy file.'),
  );
});

void test('V3 #3: stale external fix prompt prepends warning and omits mismatched draft files', () => {
  const fix = buildFilteredExternalFixPrompt(
    {
      requestId: 'req_stale_1',
      projectFingerprint: 'fp_stale_1',
      overallScore: 72,
      humanScore: 70,
      rhythmScore: 72,
      epistemicScore: 75,
      ttsScore: 71,
      summaryFa: 'Draft needs rhythm polish.',
      verdictLabelFa: 'Needs revision',
      issues: [
        {
          id: 'iss_1',
          severity: 'warning',
          category: 'rhythm',
          titleFa: 'Shorten opener',
          titleEn: 'Shorten opener',
          detailFa: 'Trim 3 words.',
          detailEn: 'Trim 3 words.',
          decision: 'accepted',
        },
      ],
      fixPromptEn: 'Trim three words from line one.',
      importedAt: new Date(1000).toISOString(),
    },
    {
      cleanScriptText: 'STALE_DRAFT_SHOULD_NOT_BE_ATTACHED',
      cosyVoiceScriptText: 'STALE_COSY_SHOULD_NOT_BE_ATTACHED',
    },
    { isStale: true },
  );

  assert.match(fix, /STALE AUDIT MISMATCH WARNING/);
  assert.equal(fix.includes('STALE_DRAFT_SHOULD_NOT_BE_ATTACHED'), false);
  assert.equal(fix.includes('STALE_COSY_SHOULD_NOT_BE_ATTACHED'), false);
});

void test('V3 #5, #12 & V4 #2: project prompt preserves non-English prior titles and Phase 1 parser enforces strict CosyVoice opening codes', () => {
  const built = buildProjectPrompt({
    project: makeProject(),
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    tone: 'scientific',
    includeChannelIdentity: true,
    includeCosyVoicePlan: true,
    hasYouTubeApiKey: false,
    previousEpisodeTitles: ['راز کیهان فارسی', 'Why JWST Saw Methane on K2-18b'],
  });

  assert.match(built.prompt, /راز کیهان فارسی \(non-English prior episode title\)/);
  assert.ok(built.prompt.includes('Why JWST Saw Methane on K2-18b'));

  const parsedOptions = parsePhase1PackagingResponse(
    [
      'Option 1:',
      'Title: Why the O-Ring Failed in Freezing Air',
      'Thumbnail text: TOO COLD',
      'Thumbnail visual: Frost clinging to the booster joint.',
      'Opening hook: Seven minutes before ignition, the rubber stopped bending.',
      'Opening code: I recommend opening straight with the cold night launch frame.',
      '',
      'Pick 2:',
      'Title: The Frozen Seal Nobody Stopped',
      'Opening code: COSYVOICE [C]',
      '',
      'Idea 3:',
      'Title: A Steady Count to Zero',
      'Opening code: A steady drift toward the launch tower.',
    ].join('\n'),
  );

  assert.equal(parsedOptions.length, 3);
  assert.notEqual(parsedOptions[0]?.openingCode, '[COSYVOICE I]');
  assert.equal(parsedOptions[1]?.openingCode, '[COSYVOICE C]');
  assert.notEqual(parsedOptions[2]?.openingCode, '[COSYVOICE A]');
});

void test('V3 #8: mergeGapProgress merges by case-insensitive gapId preserving older unresolved items', () => {
  const merged = mergeGapProgress(
    [
      { gapId: 'GAP_1', status: 'partial', summary: 'old' },
      { gapId: 'gap_2', status: 'blocked', summary: 'keep' },
    ],
    [{ gapId: 'gap_1', status: 'resolved', summary: 'new' }],
  );

  assert.equal(merged.length, 2);
  const g1 = merged.find((g) => g.gapId.toLowerCase() === 'gap_1');
  const g2 = merged.find((g) => g.gapId.toLowerCase() === 'gap_2');
  assert.equal(g1?.status, 'resolved');
  assert.equal(g1?.summary, 'new');
  assert.equal(g2?.summary, 'keep');
});

void test('V3 #9 & V4 #4: script audit import prefers safety/authenticity fields, flags contradictions, and warns on empty fixPromptEn', () => {
  const res = validateAndImportScriptAuditResponse({
    rawText: JSON.stringify({
      packageType: PACKAGE_TYPE_RESPONSE,
      schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
      requestId: 'req_v3_9',
      projectFingerprint: 'fp_v3_9',
      stage: 'script_audit',
      overallScore: 86,
      humanScore: 88,
      rhythmScore: 85,
      epistemicScore: 90,
      ttsScore: 88,
      policySafetyScore: 92,
      policyRiskScore: 10,
      humanAuthenticityScore: 85,
      detectionRiskScore: 12,
      parityScore: 95,
      dimensionScores: {
        hook_strength: 90,
        retention_arc: 30,
      },
      summary: '',
      summaryFa: 'خلاصه فارسی بررسی',
      issues: [
        {
          id: 'iss_warn_1',
          severity: 'warning',
          category: 'rhythm',
          title: '   ',
          titleFa: 'عنوان فارسی هشدار',
          detail: '  ',
          detailFa: 'جزئیات فارسی هشدار',
        },
      ],
      fixPromptEn: '',
    }),
    expectedRequestId: 'req_v3_9',
    expectedProjectFingerprint: 'fp_v3_9',
  });

  assert.equal(res.ok, true, res.errors.join('; '));
  assert.equal(res.result?.policyRiskScore, 92);
  assert.equal(res.result?.detectionRiskScore, 85);
  assert.equal(res.result?.issues[0]?.titleFa, 'عنوان فارسی هشدار');
  assert.equal(res.result?.issues[0]?.detailFa, 'جزئیات فارسی هشدار');
  assert.ok(res.warnings.some((w) => w.includes('policySafetyScore')));
  assert.ok(res.warnings.some((w) => w.includes('humanAuthenticityScore')));
  assert.ok(res.warnings.some((w) => w.includes('fixPromptEn خالی است')));
});

void test('V3 #11 & V4 #1, #3: Stage D package resolves auto productionLevel, formats short word budget, tags Persian sources, and checks tragedy/ESA guardrails', () => {
  const pkg = buildScriptAuditRequestPackage({
    projectId: 'proj_v3_11',
    topic: 'Challenger 1986 Launch Failure',
    brief: 'Reverent tribute to the crew and technical O-ring cause with Webb comparison.',
    scriptText: 'Seven astronauts stepped onto the launchpad on January 28, 1986.',
    cleanScriptText: 'Seven astronauts stepped onto the launchpad on January 28, 1986.',
    scriptVariant: 'clean_tts',
    prefs: makePrefs({ shortLength: '30-45s', productionLevel: 'auto' }),
    resolvedProductionLevel: 'signature',
    factClaims: [
      {
        claim: 'اورینگ‌ها در دمای سرد انعطاف خود را از دست دادند.',
        epistemicStatus: 'measured',
      },
    ],
    keyFacts: ['ESA/Webb CC BY 4.0 comparison frame'],
  });

  assert.ok(pkg.content.includes('signature'));
  assert.match(pkg.content, /30-45s/);
  assert.match(pkg.content, /Non-English source text/);
  assert.match(pkg.content, /zero wit|\[laughter\]/i);
  assert.match(pkg.content, /CC BY 4\.0/i);
});

void test('V3 #10, #16 & V4 #5: semantic profile key avoids collision, TIMELY_DISCOVERY_RE is canonical, serious tone catches tragedy terms, and bracketed timestamps inside text blocks stay spoken', () => {
  const p1 = buildTopicSemanticProfile('Solar Flare', 'Brief A');
  const p2 = buildTopicSemanticProfile('Solar FlareB', 'rief A');
  assert.notEqual(p1.englishTopicSeed, p2.englishTopicSeed);

  assert.equal(TIMELY_DISCOVERY_RE.test('New JWST discovery announced in 2026'), true);

  const tragedyAudit = auditEnglishScriptForHumanAndTts(
    'The Challenger crew lost their lives in 1986 [laughter] during a routine memorial review.',
    { useRawInput: true, mode: 'long' },
  );
  assert.ok(tragedyAudit.findings.length > 0);

  const cleanText =
    'On launch morning the window\n[00:00–00:05] held steady before ignition occurred.';
  const cosyText = [
    '[00:00–00:10] A (Hook)',
    'Text to synthesize:',
    'On launch morning the window',
    '[00:00–00:05] held steady before ignition occurred.',
  ].join('\n');
  const parity = validateTwoFileNarrationConsistency(cosyText, cleanText, {
    allowBriefInstructions: true,
  });
  assert.equal(parity.exactOrderedMatch, true);
  assert.equal(parity.cosySectionCount, 1);
});
