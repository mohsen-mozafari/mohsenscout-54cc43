import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildCurationRequestPackage,
  buildDiscoveryRequestPackage,
  buildFollowupRequestPackage,
  buildScriptAuditRequestPackage,
  computeProjectFingerprintFromPrefs,
} from '../lib/scout/external-research-package';
import {
  validateAndImportCurationResponse,
  validateAndImportDiscoveryResponse,
  validateAndImportFollowupResponse,
  validateAndImportScriptAuditResponse,
} from '../lib/scout/external-research-import';
import {
  formatFourEngineSnapshotForExternalAi,
  formatFourEngineSnapshotForPrompt,
} from '../lib/scout/four-engine-research';
import { analyzeOpportunityVideos } from '../lib/scout/opportunity';
import {
  verifyPromptGenerationAuthorization,
  verifyStage1SettingsGate,
} from '../lib/scout/pipeline-guard';
import { buildPersianAuditFollowUpPrompt, buildProjectPrompt } from '../lib/scout/project-prompt';
import { runFourLocalEnginesFromPlan } from '../lib/scout/research-coordinator';
import { isVerifiedInstitutionalHost } from '../lib/scout/research-quality-helpers';
import {
  extractCleanScriptFromAiOutput,
  extractCosyVoiceTimedScriptFromAiOutput,
} from '../lib/scout/script-extraction';
import type {
  ExternalResearchSession,
  FourEngineResearchSnapshot,
  ProjectStudioPrefs,
} from '../lib/scout/research-types';

const NOW = '2026-12-28T02:00:00.000Z';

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

function makeSnapshotWithOneYoutube(): FourEngineResearchSnapshot {
  return {
    collectedAt: NOW,
    freshness: 'live',
    planSource: 'external_ai_validated',
    planRequestId: 'disc_v8_1',
    planFingerprint: 'fp_v8_mixed',
    youtubeSearch: {
      status: 'ok',
      query: 'K2-18b JWST biosignature',
      retrievedAt: NOW,
      fromCache: false,
      totalAvailable: 1,
      includedCount: 1,
      omittedCount: 0,
      records: [
        {
          videoId: 'k218b_vid_01',
          title: 'What Webb Actually Saw on K2-18b',
          url: 'https://www.youtube.com/watch?v=k218b_vid_01',
          channel: 'Space Lab',
          channelId: 'UCspacelab01',
          publishedAt: NOW,
          duration: '14:20',
          views: 120_000,
          likes: 5_400,
          comments: 310,
          viewsPerDay: 1_200,
          subscribers: 950_000,
          relevanceRank: 1,
          query: 'K2-18b JWST biosignature',
          retrievedAt: NOW,
        },
      ],
    },
    opportunityRadar: {
      status: 'ok',
      query: 'K2-18b JWST',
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

function makeMixedProvenanceSession(): ExternalResearchSession {
  const snapshot = makeSnapshotWithOneYoutube();
  const nasaUrl = 'https://science.nasa.gov/universe/exoplanets/k2-18b-webb-observations/';
  return {
    topic: 'K2-18b JWST Biosignature Claims',
    workflowState: 'curation_response_validated',
    resolvedPillar: 'worlds_beyond_earth',
    resolvedNarrativeMode: 'investigation',
    selectedCosyCodes: ['B', 'E'],
    roundsCompleted: 1,
    sufficiencyMet: true,
    sufficiencyStatus: 'sufficient',
    sufficiencyReason: 'Local snapshot + AI-reported external science URLs',
    projectFingerprint: 'fp_v8_mixed',
    researchFingerprint: 'fp_v8_mixed',
    completedAt: NOW,
    plan: {
      source: 'external_ai_validated',
      rationaleFa: 'برنامه آزمایشی V8',
      youtubeSearch: {
        query: 'K2-18b JWST biosignature',
        order: 'relevance',
        duration: 'any',
        days: 365,
        count: 10,
        language: 'en',
        region: 'US',
      },
      opportunityRadar: {
        query: 'K2-18b JWST',
        order: 'relevance',
        duration: 'any',
        days: 365,
        count: 10,
        language: 'en',
        region: 'US',
      },
      pythonScout: {
        enabled: false,
        topic: 'K2-18b JWST',
        since: 'year',
        length: 'any',
        sort: 'breakout',
        maxResults: 10,
      },
      channelAnalyzerTargets: [],
    },
    researchSnapshot: snapshot,
    searchQueries: ['K2-18b JWST'],
    counts: {
      youtubeRaw: 1,
      youtubeAccepted: 1,
      radarRaw: 0,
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
    externalSources: [
      {
        title: 'NASA Webb K2-18b Spectral Report',
        url: nasaUrl,
        publisher: 'NASA',
        sourceType: 'institutional',
        supportsClaim: 'NIRISS and NIRSpec detected methane and carbon dioxide.',
        verificationStatus: 'ai_reported_unverified',
      },
    ],
    audit: {
      qualityPassed: true,
      refinementNeeded: false,
      completenessNoteFa: 'ویدئو محلی است و منبع علمی توسط AI گزارش شده است.',
      acceptedVideos: [
        {
          tab: 'youtubeSearch',
          videoId: 'k218b_vid_01',
          title: 'What Webb Actually Saw on K2-18b',
          channel: 'Space Lab',
          url: 'https://www.youtube.com/watch?v=k218b_vid_01',
          reason: 'Direct competitor coverage',
        },
      ],
      acceptedChannels: [],
      rejectedItems: [],
      webFindings: [
        {
          title: 'NASA Webb K2-18b Spectral Report',
          url: nasaUrl,
          sourceName: 'NASA',
          publishedOrYear: '2025',
          keyFact: 'Methane and carbon dioxide detected; DMS signal remained statistically weak.',
          epistemicStatus: 'measured',
          verificationStatus: 'ai_reported_unverified',
        },
      ],
      factClaims: [
        {
          claim: 'JWST measured methane and carbon dioxide in K2-18b transmission spectra.',
          epistemicStatus: 'measured',
          evidenceRefs: [nasaUrl],
        },
      ],
      episodeBrief: {
        unfairAdvantageAngle: 'Show how one faint spectral bump sparked a biosignature debate.',
        keyPhysicalMechanisms: ['Transmission spectroscopy through hydrogen-rich atmosphere'],
        commonMisconceptions: ['Assuming tentative DMS detections confirm alien life'],
        openQuestions: ['Whether photochemical haze or instrument systematics explain the bump'],
        recommendedTitles: ['Did Webb Really Find Life Signs on K2-18b?'],
        recommendedHooks: ['One faint wiggle in starlight nearly set off a planetary alarm.'],
        seoPrimaryKeywords: ['K2-18b JWST'],
        disambiguatedSearchQueries: ['K2-18b NIRSpec NIRISS DMS'],
        persianSummaryFa: 'خلاصه تحقیق.',
      },
    },
  };
}

void test('V8-02: mixed local video snapshot + AI-reported-only web sources stays capped <= 64 and keeps external-web-sources warning unresolved', () => {
  const session = makeMixedProvenanceSession();
  const built = buildProjectPrompt({
    project: {
      id: 'proj-v8-mixed',
      name: 'K2-18b Evidence Check',
      description: 'Compare NIRISS and NIRSpec measurements without overclaiming.',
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
    workflow: 'single',
    tone: 'scientific',
    capturedAt: Date.parse(NOW),
    researchSession: session,
  });

  assert.ok(
    built.audit.readinessScore <= 64,
    `Mixed session with unverified AI web sources must cap readinessScore <= 64 (got ${built.audit.readinessScore})`,
  );
  assert.notEqual(built.audit.readinessLevel, 'strong');
  const extGap = built.audit.gaps.find((g) => g.id === 'external-web-sources');
  assert.ok(extGap);
  assert.equal(extGap.resolved, false);
  assert.equal(extGap.severity, 'warning');
});

void test('V8-03 & V8-04 & V8-12: Section 5 headings, concise short/titles/audit rules, and mode-aware Persian follow-up directive', () => {
  const baseProject = {
    id: 'proj-v8-modes',
    name: 'JWST K2-18b Spectrum',
    description: 'Focus on transmission spectroscopy.',
    storyIds: [],
    videoIds: [],
    createdAt: Date.parse(NOW),
    updatedAt: Date.parse(NOW),
  };

  const phase1 = buildProjectPrompt({
    project: baseProject,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    workflow: 'phase1',
    tone: 'casual',
    capturedAt: Date.parse(NOW),
  });
  const titles = buildProjectPrompt({
    project: baseProject,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'titles',
    workflow: 'single',
    tone: 'casual',
    capturedAt: Date.parse(NOW),
  });
  const auditMode = buildProjectPrompt({
    project: baseProject,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'audit',
    workflow: 'single',
    tone: 'scientific',
    capturedAt: Date.parse(NOW),
  });
  const shortMode = buildProjectPrompt({
    project: baseProject,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'short',
    targetLength: '45-60s',
    workflow: 'single',
    tone: 'casual',
    capturedAt: Date.parse(NOW),
  });

  // V8-03 headings match mode/workflow
  assert.ok(
    phase1.prompt.includes('# 5. FINAL DELIVERY CONTRACT (PHASE 1 — PACKAGING PICKER ONLY)'),
  );
  assert.equal(phase1.prompt.includes('EXACT 2-FILE'), false);
  assert.ok(
    titles.prompt.includes('# 5. FINAL DELIVERY CONTRACT (TITLES, THUMBNAILS & HOOKS ONLY)'),
  );
  assert.equal(titles.prompt.includes('EXACT 2-FILE'), false);
  assert.ok(
    auditMode.prompt.includes(
      '# 5. FINAL DELIVERY CONTRACT (RESEARCH DOSSIER & PRE-RECORDING AUDIT)',
    ),
  );
  assert.equal(auditMode.prompt.includes('EXACT 2-FILE'), false);
  assert.ok(shortMode.prompt.includes('EXACT 2-FILE'));

  const longMode = buildProjectPrompt({
    project: baseProject,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    targetLength: '12-15m',
    workflow: 'single',
    tone: 'casual',
    capturedAt: Date.parse(NOW),
  });

  // V8-04 reduced bloat while retaining required Short TTS + V2.1 core rules
  assert.ok(shortMode.prompt.includes('AI VOICEOVER (TTS) NARRATION READINESS'));
  assert.ok(shortMode.prompt.includes('TTS Speakability'));
  assert.ok(shortMode.prompt.includes('BANNED AI vocabulary & clichés'));
  assert.ok(shortMode.prompt.includes('Show How We Know'));
  assert.ok(
    shortMode.charCount < longMode.charCount - 1_500 &&
      titles.charCount < longMode.charCount - 4_000 &&
      auditMode.charCount < longMode.charCount - 3_000,
    `Expected compact short/titles/audit vs long (${longMode.charCount}): short=${shortMode.charCount}, titles=${titles.charCount}, audit=${auditMode.charCount}`,
  );

  // V8-12 Persian follow-up avoids asking to translate non-existent full scripts in phase1/titles/audit
  assert.equal(phase1.persianAuditPrompt.includes('متن کامل سناریو'), false);
  assert.equal(titles.persianAuditPrompt.includes('متن کامل سناریو'), false);
  assert.equal(auditMode.persianAuditPrompt.includes('متن کامل سناریو'), false);
  assert.ok(shortMode.persianAuditPrompt.includes('سناریو'));

  const explicitPhase1Fa = buildPersianAuditFollowUpPrompt({
    projectName: 'JWST K2-18b Spectrum',
    mode: 'long',
    workflow: 'phase1',
    matchedGlossary: [],
  });
  assert.equal(explicitPhase1Fa.includes('[B-ROLL]'), false);
});

void test('V8-05 & V8-05b (ATK-14B & ATK-13): empty livePolicyChecks rejects pass/95 and legacy detectionRiskScore=10 warns when livePolicyChecks is present', () => {
  const saPkg = buildScriptAuditRequestPackage({
    projectId: 'proj-v8-audit-imp',
    topic: 'K2-18b',
    brief: 'Check spectrum caveats',
    scriptText: 'Astronomers measured faint absorption lines across two infrared channels.',
    cleanScriptText: 'Astronomers measured faint absorption lines across two infrared channels.',
    scriptVariant: 'clean_tts',
    prefs: makePrefs({ mode: 'short', shortLength: '45-60s' }),
    requestId: 'audit_v8_1',
  });

  const rejectedWithoutPolicy = validateAndImportScriptAuditResponse({
    rawText: JSON.stringify({
      packageType: 'mohsen-scout-external-ai-response',
      schemaVersion: '2.0.0',
      requestId: 'audit_v8_1',
      projectFingerprint: saPkg.metadata.projectFingerprint,
      stage: 'script_audit',
      verdictLabel: 'pass',
      overallScore: 95,
      humanScore: 94,
      rhythmScore: 92,
      epistemicScore: 95,
      ttsScore: 96,
      policyRiskScore: 95,
      detectionRiskScore: 10,
      summary: 'High score with inverted detectionRiskScore and missing livePolicyChecks.',
      issues: [],
      fixPromptEn: '',
    }),
    expectedRequestId: 'audit_v8_1',
    expectedProjectFingerprint: saPkg.metadata.projectFingerprint,
  });

  assert.equal(rejectedWithoutPolicy.ok, false);
  assert.ok(
    rejectedWithoutPolicy.errors.some((e) => e.includes('livePolicyChecks')),
    `Expected missing livePolicyChecks rejection, got ${rejectedWithoutPolicy.errors.join(' | ')}`,
  );

  const importedWithPolicy = validateAndImportScriptAuditResponse({
    rawText: JSON.stringify({
      packageType: 'mohsen-scout-external-ai-response',
      schemaVersion: '2.0.0',
      requestId: 'audit_v8_1',
      projectFingerprint: saPkg.metadata.projectFingerprint,
      stage: 'script_audit',
      verdictLabel: 'pass',
      overallScore: 95,
      humanScore: 94,
      rhythmScore: 92,
      epistemicScore: 95,
      ttsScore: 96,
      policyRiskScore: 95,
      detectionRiskScore: 10,
      livePolicyChecks: ['Checked latest YPP Inauthentic Content policy'],
      summary: 'High score with inverted legacy detectionRiskScore.',
      issues: [],
      fixPromptEn: '',
    }),
    expectedRequestId: 'audit_v8_1',
    expectedProjectFingerprint: saPkg.metadata.projectFingerprint,
  });

  assert.equal(importedWithPolicy.ok, true);
  assert.ok(
    importedWithPolicy.warnings.some((w) => w.includes('detectionRiskScore=10')),
    `Expected scale-inversion warning for detectionRiskScore=10, got ${importedWithPolicy.warnings.join(' | ')}`,
  );
});

void test('V8-06 (ATK-6): producer-note stripping in extractCleanScriptFromAiOutput', () => {
  // ATK-6: short script + bold producer notes
  const withBoldNotes = [
    'On Mars, dust storms can wrap an entire hemisphere inside seventy-two hours.',
    'Wait until orbital radar maps what sits beneath the polar dry ice.',
    '',
    '**Notes for Mohsen:** Keep pacing brisk on the radar reveal.',
    'Editor Notes: Drop solar flare overlay at 00:08.',
  ].join('\n');
  const extracted = extractCleanScriptFromAiOutput(withBoldNotes);
  assert.equal(extracted.cleanText.includes('Notes for Mohsen'), false);
  assert.equal(extracted.cleanText.includes('Editor Notes'), false);
  assert.ok(extracted.cleanText.includes('polar dry ice'));
});

void test('V8-09 & V8-10 & V8-11 (ATK-7 & ATK-8): English prompt blocks Persian title/brief/focus leaks, warns on empty Phase 2 locks, and flags live own-voice/C2PA verification', () => {
  const built = buildProjectPrompt({
    project: {
      id: 'proj-v8-fa-leak',
      name: 'راز مولکول DMS در اقیانوس K2-18b',
      description: 'فقط روی شواهد واقعی طیف‌سنجی جیمز وب تمرکز کن.',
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
    tone: 'scientific',
    customFocus: 'مقایسه آرام داده‌های طیف',
    capturedAt: Date.parse(NOW),
  });

  // Zero Persian characters in English prompt sections #1..#6
  assert.equal(
    /[\u0600-\u06FF]/.test(built.prompt),
    false,
    'English prompt must contain zero Persian script from project title, description, or customFocus',
  );
  // Original Persian name stays preserved in Persian follow-up prompt
  assert.ok(built.persianAuditPrompt.includes('راز مولکول DMS در اقیانوس K2-18b'));

  // ATK-8: Empty Phase 2 handoff locks trigger explicit missing-lock warning
  assert.ok(built.prompt.includes('MISSING PHASE 1 LOCK WARNING'));

  // V8-10: Own-voice disclosure explicitly warns to check live Studio exceptions / C2PA
  assert.ok(built.prompt.includes('live') && built.prompt.includes('C2PA'));
});

void test('V8-15 (ATK-14): unsafe URLs in Curation and Follow-up externalSources increment invalidRefsRejected', () => {
  const snap = makeSnapshotWithOneYoutube();
  const curPkg = buildCurationRequestPackage({
    projectId: 'proj-v8-xss',
    topic: 'K2-18b',
    snapshot: snap,
    prefs: makePrefs(),
    requestId: 'cur_v8_xss',
  });

  const curRes = validateAndImportCurationResponse({
    rawText: JSON.stringify({
      packageType: 'mohsen-scout-external-ai-response',
      schemaVersion: '2.0.0',
      requestId: 'cur_v8_xss',
      projectFingerprint: curPkg.metadata.projectFingerprint,
      stage: 'curation',
      roundIndex: 1,
      engineCoverage: [
        { engineId: 'youtubeSearch', receivedCount: 1, relevantCount: 1, rejectedCount: 0 },
        { engineId: 'opportunityRadar', receivedCount: 0, relevantCount: 0, rejectedCount: 0 },
        { engineId: 'pythonScout', receivedCount: 0, relevantCount: 0, rejectedCount: 0 },
        { engineId: 'channelAnalyzer', receivedCount: 0, relevantCount: 0, rejectedCount: 0 },
      ],
      selectedRecords: [
        { engineId: 'youtubeSearch', recordId: 'k218b_vid_01', reason: 'On-topic competitor' },
      ],
      rejectedRecords: [],
      externalSources: [
        {
          title: 'Malicious Script Link',
          url: 'javascript:alert(1)',
          sourceType: 'news',
        },
        {
          title: 'ESA Webb K2-18b',
          url: 'https://www.esa.int/Science_Exploration/Space_Science/Webb/K2-18b',
          sourceType: 'institutional',
        },
      ],
      factClaims: [],
      qualityPassed: true,
      refinementNeeded: false,
      completenessNote: 'One safe external source kept, unsafe URL rejected.',
    }),
    expectedRequestId: 'cur_v8_xss',
    expectedProjectFingerprint: curPkg.metadata.projectFingerprint,
    snapshot: snap,
  });

  assert.equal(curRes.ok, true, curRes.errors.join('; '));
  assert.equal(curRes.externalSources.length, 1);
  assert.equal(curRes.rejectedExternalUrlsCount, 1);
  assert.ok(curRes.warnings.some((w) => w.includes('javascript:alert(1)')));

  const followRes = validateAndImportFollowupResponse({
    rawText: JSON.stringify({
      packageType: 'mohsen-scout-external-ai-response',
      schemaVersion: '2.0.0',
      requestId: 'fol_v8_xss',
      projectFingerprint: curPkg.metadata.projectFingerprint,
      stage: 'followup',
      roundIndex: 2,
      externalSources: [
        {
          title: 'Bad data URI',
          url: 'data:text/html,<script>alert(1)</script>',
          sourceType: 'news',
        },
        {
          title: 'NASA Press Release',
          url: 'https://www.nasa.gov/missions/webb/k2-18b-release',
          sourceType: 'institutional',
        },
      ],
    }),
    expectedRequestId: 'fol_v8_xss',
    expectedProjectFingerprint: curPkg.metadata.projectFingerprint,
    expectedRoundIndex: 2,
  });

  assert.equal(followRes.ok, true, followRes.errors.join('; '));
  assert.equal(followRes.externalSources.length, 1);
  assert.equal(followRes.rejectedExternalUrlsCount, 1);
});

void test('External-AI-Only Architecture & Remediation Regression Suite', () => {
  // 1) Wildcard TLD spoof bypass removed from verified institutional host check
  assert.equal(isVerifiedInstitutionalHost('nasa.gov'), true);
  assert.equal(isVerifiedInstitutionalHost('esa.int'), true);
  assert.equal(isVerifiedInstitutionalHost('random-fake-blog.gov'), false);
  assert.equal(isVerifiedInstitutionalHost('scam-space-portal.edu'), false);

  // 2) Raw snapshot sent to external AI contains NO localBrainPreAnalysis injection
  const formattedRaw: unknown = JSON.parse(
    formatFourEngineSnapshotForExternalAi(makeSnapshotWithOneYoutube()),
  );
  assert.equal(
    typeof formattedRaw === 'object' &&
      formattedRaw !== null &&
      'localBrainPreAnalysis' in formattedRaw,
    false,
  );

  // 3) Legacy productionLevel: "auto" infers discovery_update on breaking discovery topics
  const legacyPrefs: ProjectStudioPrefs = makePrefs();
  Object.defineProperty(legacyPrefs, 'productionLevel', {
    value: 'auto',
    enumerable: true,
    configurable: true,
    writable: true,
  });
  const legacyDiscPkg = buildDiscoveryRequestPackage({
    projectId: 'proj-ext-only-auto',
    topic: 'JWST Breaking Preprint: New Discovery on K2-18b Announced This Week',
    prefs: legacyPrefs,
    requestId: 'disc_auto_1',
    createdAt: NOW,
  });
  assert.match(legacyDiscPkg.content, /"productionLevel": "discovery_update"/);

  // 4) Flexible "Section N [MM:SS-MM:SS] [COSYVOICE X]" header extraction
  const rawFlex = [
    'Section 1 [00:00-00:12] [COSYVOICE B]',
    'Instruction: Calm documentary hook.',
    'Text to synthesize: One faint line in starlight changed everything.',
    '',
    'Section 2 [00:12-00:25] [COSYVOICE D]',
    'Instruction: Clear analytical explanation.',
    'Text to synthesize: Two independent pipelines checked the raw noise floor.',
  ].join('\n');
  const extractedTimed = extractCosyVoiceTimedScriptFromAiOutput(rawFlex);
  assert.ok(extractedTimed.text.includes('Section 1 [00:00-00:12]'));
  assert.ok(extractedTimed.text.includes('Two independent pipelines checked the raw noise floor.'));

  // 5) Contradictory Stage D audit verdicts are rejected strictly
  const saPkg = buildScriptAuditRequestPackage({
    projectId: 'proj-stage-d-strict',
    topic: 'K2-18b',
    scriptText: 'Astronomers checked the raw detector curves.',
    requestId: 'aud_strict_1',
    createdAt: NOW,
  });
  const base = {
    packageType: 'mohsen-scout-external-ai-response',
    schemaVersion: '2.0.0',
    requestId: 'aud_strict_1',
    projectFingerprint: saPkg.metadata.projectFingerprint,
    stage: 'script_audit',
    livePolicyChecks: ['Checked current YPP Inauthentic Content policy'],
    summary: 'Strict check.',
    fixPromptEn: '',
  };

  assert.equal(
    validateAndImportScriptAuditResponse({
      rawText: JSON.stringify({
        ...base,
        verdictLabel: 'rewrite',
        overallScore: 92,
        issues: [],
      }),
      expectedRequestId: 'aud_strict_1',
      expectedProjectFingerprint: saPkg.metadata.projectFingerprint,
    }).ok,
    false,
  );
  assert.equal(
    validateAndImportScriptAuditResponse({
      rawText: JSON.stringify({
        ...base,
        verdictLabel: 'pass',
        overallScore: 88,
        issues: [
          {
            severity: 'critical',
            category: 'epistemic',
            title: 'Unsupported claim',
            detail: 'Claim lacks primary source.',
          },
        ],
      }),
      expectedRequestId: 'aud_strict_1',
      expectedProjectFingerprint: saPkg.metadata.projectFingerprint,
    }).ok,
    false,
  );
  assert.equal(
    validateAndImportScriptAuditResponse({
      rawText: JSON.stringify({
        ...base,
        verdictLabel: 'pass',
        overallScore: 62,
        issues: [],
      }),
      expectedRequestId: 'aud_strict_1',
      expectedProjectFingerprint: saPkg.metadata.projectFingerprint,
    }).ok,
    false,
  );
  assert.equal(
    validateAndImportScriptAuditResponse({
      rawText: JSON.stringify({
        ...base,
        verdictLabel: 'revise',
        overallScore: 78,
        parityScore: 98,
        dimensionScores: { twoFileParityCleanliness: 55 },
        issues: [],
      }),
      expectedRequestId: 'aud_strict_1',
      expectedProjectFingerprint: saPkg.metadata.projectFingerprint,
    }).ok,
    false,
  );
});

void test('Manual mode locks prompts until Stage 1 settings confirmation, excludes project links unless requested, and keeps English prompts free of Persian script', () => {
  const unconfirmed: ProjectStudioPrefs = makePrefs({
    promptSourceMode: 'manual',
    manualTopic: 'انرژی تاریک',
    manualBrief: 'بررسی شواهد DESI و تغییر ثابت کیهانی',
    includeProjectLinksInManual: false,
    pillar: 'cosmic_mysteries',
    narrativeMode: 'mechanism_scale',
    productionLevel: 'standard',
    persianStyle: 'natural',
  });

  const lockedGate = verifyStage1SettingsGate({
    topic: unconfirmed.manualTopic,
    prefs: unconfirmed,
  });
  assert.equal(lockedGate.unlocked, false);

  const fp = computeProjectFingerprintFromPrefs({
    projectId: 'p-manual-lock',
    topic: unconfirmed.manualTopic ?? '',
    brief: unconfirmed.manualBrief ?? '',
    prefs: unconfirmed,
  });
  const authLocked = verifyPromptGenerationAuthorization({
    promptSourceMode: 'manual',
    session: null,
    currentFingerprint: fp,
    gateSufficiencyMet: false,
    stage1SettingsUnlocked: lockedGate.unlocked,
  });
  assert.equal(authLocked.authorized, false);
  assert.equal(authLocked.missingStage, 1);

  const nowMs = Date.parse(NOW);
  const manualProject = {
    id: 'p-manual-lock',
    name: 'Ignored',
    storyIds: ['s1'],
    videoIds: ['v1'],
    createdAt: nowMs,
    updatedAt: nowMs,
  };
  const hiddenStories = [
    {
      id: 's1',
      title: 'Hidden Linked Story',
      source: 'NASA',
      publisher: 'NASA',
      url: 'https://www.nasa.gov/hidden-manual-link',
      date: nowMs,
      summary: 'Should stay omitted when includeProjectLinksInManual=false',
      body: 'Full NASA release body.',
      official: true,
    },
  ];

  const lockedOutput = buildProjectPrompt({
    project: manualProject,
    stories: hiddenStories,
    videos: [],
    annotations: {},
    timestampNotes: {},
    glossary: [],
    promptSourceMode: 'manual',
    manualTopic: unconfirmed.manualTopic,
    manualBrief: unconfirmed.manualBrief,
    includeProjectLinksInManual: false,
    mode: 'long',
    tone: 'casual',
    includePromptText: authLocked.authorized,
  });
  assert.equal(lockedOutput.prompt, '');
  assert.equal(lockedOutput.persianAuditPrompt, '');

  const confirmed: ProjectStudioPrefs = { ...unconfirmed, settingsConfirmedAt: Date.now() };
  const unlockedGate = verifyStage1SettingsGate({
    topic: confirmed.manualTopic,
    prefs: confirmed,
  });
  assert.equal(unlockedGate.unlocked, true);

  const built = buildProjectPrompt({
    project: { ...manualProject, videoIds: [] },
    stories: hiddenStories,
    videos: [],
    annotations: {},
    timestampNotes: {},
    glossary: [],
    promptSourceMode: 'manual',
    manualTopic: confirmed.manualTopic,
    manualBrief: confirmed.manualBrief,
    includeProjectLinksInManual: false,
    pillar: confirmed.pillar,
    narrativeMode: confirmed.narrativeMode,
    productionLevel: confirmed.productionLevel,
    mode: confirmed.mode ?? 'long',
    tone: confirmed.tone ?? 'casual',
    audienceDepth: confirmed.audienceDepth,
    targetLength: confirmed.longLength,
    workflow: confirmed.workflow,
    persianStyle: confirmed.persianStyle,
    includePromptText: true,
  });
  assert.equal(/[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/.test(built.prompt), false);
  assert.ok(/dark energy/i.test(built.prompt));
  assert.ok(built.prompt.includes('DESI'));
  assert.equal(built.prompt.includes('nasa.gov/hidden-manual-link'), false);
  assert.equal(/In-App Detector/i.test(built.prompt), false);
});

void test('External AI controls fetch volume/counts across all 4 engines and Stage C followup preserves channel depth controls', async () => {
  const prefs = makePrefs();
  const stageA = buildDiscoveryRequestPackage({
    projectId: 'proj-counts',
    topic: 'Black Holes',
    brief: 'Quantum horizon physics',
    prefs,
    isAndroid: true,
    hasYouTubeApiKey: true,
    createdAt: NOW,
  });
  assert.ok(stageA.content.includes('channelAnalyzerMaxTargets'));
  assert.ok(stageA.content.includes('channelAnalyzerMaxVideosPerChannel'));

  // Enforce Android pythonScout cap <= 50
  const invalidPy = validateAndImportDiscoveryResponse({
    rawText: JSON.stringify({
      packageType: 'mohsen-scout-external-ai-response',
      schemaVersion: '2.0.0',
      requestId: stageA.metadata.requestId,
      projectFingerprint: stageA.metadata.projectFingerprint,
      stage: 'discovery',
      roundIndex: 1,
      youtubeSearch: { query: 'hawking radiation black hole', count: 40, days: 0 },
      opportunityRadar: { query: 'event horizon paradox', count: 35, days: 365 },
      pythonScout: { enabled: true, topic: 'black hole quantum paradox', maxResults: 75 },
    }),
    topic: 'Black Holes',
    expectedRequestId: stageA.metadata.requestId,
    expectedProjectFingerprint: stageA.metadata.projectFingerprint,
  });
  assert.equal(invalidPy.ok, false);

  const validA = validateAndImportDiscoveryResponse({
    rawText: JSON.stringify({
      packageType: 'mohsen-scout-external-ai-response',
      schemaVersion: '2.0.0',
      requestId: stageA.metadata.requestId,
      projectFingerprint: stageA.metadata.projectFingerprint,
      stage: 'discovery',
      roundIndex: 1,
      youtubeSearch: { query: 'black hole hawking radiation', count: 42, days: 0 },
      opportunityRadar: { query: 'inside black hole event horizon', count: 37, days: 365 },
      pythonScout: { enabled: true, topic: 'black hole quantum paradox', maxResults: 28 },
      channelAnalyzerTargets: ['@pbsspacetime', '@astrumspace', '@veritasium'],
      channelAnalyzerMaxTargets: 2,
      channelAnalyzerMaxVideosPerChannel: 90,
    }),
    topic: 'Black Holes',
    expectedRequestId: stageA.metadata.requestId,
    expectedProjectFingerprint: stageA.metadata.projectFingerprint,
  });
  assert.equal(validA.ok, true, validA.errors.join('; '));
  assert.ok(validA.plan);
  const validatedPlan = validA.plan;
  assert.equal(validatedPlan.channelAnalyzerMaxTargets, 2);
  assert.equal(validatedPlan.channelAnalyzerMaxVideosPerChannel, 90);

  let gotYt = 0;
  let gotRad = 0;
  let gotPy = 0;
  const gotChTargets: string[] = [];
  const gotChMaxVideos: Array<number | undefined> = [];

  const coord = await runFourLocalEnginesFromPlan({
    topic: 'Black Holes',
    plan: validatedPlan,
    youtubeApiKey: 'AIzaTestCountKey',
    isAndroid: true,
    planRequestId: stageA.metadata.requestId,
    planFingerprint: stageA.metadata.projectFingerprint,
    deps: {
      runYouTubeSearch: async (_q, opts) => {
        gotYt = opts.count ?? 0;
        return [
          {
            id: 'ytC1',
            title: 'Hawking Radiation Explained',
            channel: 'PBS Space Time',
            channelId: 'UCpbs01',
            date: '2025-11-01T00:00:00Z',
            duration: '14:00',
            description: 'Black hole quantum field radiation.',
            stats: [{ label: 'Views', count: '500,000' }],
          },
        ];
      },
      runRadarSearch: async (_q, opts) => {
        gotRad = opts.count ?? 0;
        return analyzeOpportunityVideos(
          [
            {
              id: 'radC1',
              title: 'Inside an Event Horizon',
              channel: 'Astrum',
              channelId: 'UCastrum01',
              date: '2025-12-01T00:00:00Z',
              duration: '12:00',
              description: 'Observational relativistic imaging.',
              stats: [{ label: 'Views', count: '300,000' }],
            },
          ],
          Date.now(),
        );
      },
      runPythonScout: async (_t, opts) => {
        gotPy = opts.maxResults;
        return {
          ok: true,
          topic: 'black hole quantum paradox',
          generatedAt: NOW,
          workbookFileName: 'test.xlsx',
          quota: { searchCalls: 1, generalUnits: 3 },
          columns: ['Video ID', 'Title', 'Creator', 'Views'],
          rows: [
            { 'Video ID': 'pyC1', Title: 'Black Hole Entropy', Creator: 'Astrum', Views: 220000 },
          ],
          warnings: [],
          error: null,
        };
      },
      runChannelAudit: async (target, _k, _s, opts) => {
        gotChTargets.push(target);
        gotChMaxVideos.push(opts?.maxVideos);
        const cid = target === '@pbsspacetime' ? 'UCpbs01' : 'UCastrum01';
        return {
          channelId: cid,
          windowDays: 365,
          viewsSkew: 1.5,
          consistencyCV: 0.4,
          uploadsPerMonth: 4,
          durationSplit: {
            shorts: { count: 5, medianViews: 20000, measurableCount: 5 },
            long: { count: 85, medianViews: 300000, measurableCount: 85 },
          },
          distribution: [],
          uploadHeatmap: [],
          bestTimes: [],
          topTags: [],
          winningTitleWords: [],
          winningTitleWordsLong: [],
          winningTitleWordsShort: [],
          titlePatterns: [],
          titlePhrases: [],
          velocityLeaders: [],
          relatedTitlePairs: [],
          sampleConfidence: 'high',
          candidates: [],
          dataset: {
            generatedAt: NOW,
            channel: {
              id: cid,
              title: target,
              description: 'Space science channel',
              publishedAt: NOW,
              subscriberCount: 1_000_000,
              totalViewCount: 50_000_000,
              videoCount: 200,
              uploadsPlaylistId: `UU${cid.slice(2)}`,
              thumbnail: '',
            },
            summary: {
              videoCount: 90,
              totalViews: 30_000_000,
              medianViews: 300_000,
              meanViews: 350_000,
              avgUploadGapDays: 7,
              bestDayOfWeek: 'Tue',
              bestHourUTC: 16,
              topPerformers: [],
              bottomPerformers: [],
            },
            videos: [],
          },
        };
      },
    },
  });

  assert.equal(gotYt, 42);
  assert.equal(gotRad, 37);
  assert.equal(gotPy, 28);
  assert.equal(gotChTargets.length, 2);
  assert.deepEqual(gotChMaxVideos, [90, 90]);

  const promptSnap = formatFourEngineSnapshotForPrompt(coord.snapshot).join('\n');
  assert.ok(promptSnap.includes('requested=42'));
  assert.ok(promptSnap.includes('requested=37'));
  assert.ok(promptSnap.includes('requested=28'));
  assert.ok(promptSnap.includes('requestedTargets=2, maxVideosPerChannel=90'));

  const extJson = JSON.parse(formatFourEngineSnapshotForExternalAi(coord.snapshot));
  assert.equal(extJson.engine2_opportunityRadar.options.count, 37);
  assert.equal(extJson.engine3_pythonScout.options.maxResults, 28);
  assert.equal(extJson.engine4_channelAnalyzer.options.maxTargets, 2);
  assert.equal(extJson.engine4_channelAnalyzer.options.maxVideosPerChannel, 90);

  const stageC = buildFollowupRequestPackage({
    projectId: 'proj-counts',
    topic: 'Black Holes',
    prefs,
    session: {
      topic: 'Black Holes',
      workflowState: 'curation_response_validated',
      resolvedPillar: 'defies_expectations',
      resolvedNarrativeMode: 'investigation',
      selectedCosyCodes: ['B', 'D'],
      roundsCompleted: 1,
      sufficiencyMet: false,
      sufficiencyStatus: 'partially_sufficient',
      sufficiencyReason: 'Need deeper channel audit',
      projectFingerprint: stageA.metadata.projectFingerprint,
      researchFingerprint: stageA.metadata.projectFingerprint,
      plan: validatedPlan,
      researchSnapshot: coord.snapshot,
      audit: {
        completenessNoteFa: 'نیاز به عمق بیشتر کانال',
        engineCoverage: [],
        acceptedVideos: [],
        acceptedChannels: [],
        rejectedItems: [],
        webFindings: [],
        factClaims: [],
        candidateAngles: [],
        crossEngineInsights: [],
        channelInsights: [],
        titleAndHookSignals: [],
        scienceGaps: ['Deepen channel sample'],
        productionResearchNeeds: [],
        missingRequirements: [],
        gapProgress: [],
        refinementNeeded: true,
        qualityPassed: false,
      },
      externalSources: [],
      searchQueries: [],
      counts: {
        youtubeRaw: 1,
        youtubeAccepted: 1,
        radarRaw: 1,
        radarAccepted: 1,
        pythonRaw: 1,
        pythonAccepted: 1,
        channelsRaw: 2,
        channelsAccepted: 2,
        webSources: 0,
        externalSourcesAccepted: 0,
        invalidRefsRejected: 0,
        localRuns: 4,
        cachedRuns: 0,
        failedRuns: 0,
      },
      warnings: [],
      completedAt: NOW,
    },
    gaps: ['Deepen channel audit sample'],
    requestId: 'fol_counts_1',
    createdAt: NOW,
  });
  assert.ok(stageC.content.includes('requestedCount=42'));
  assert.ok(stageC.content.includes('maxVideosPerChannel=90'));

  const followRes = validateAndImportFollowupResponse({
    rawText: JSON.stringify({
      packageType: 'mohsen-scout-external-ai-response',
      schemaVersion: '2.0.0',
      requestId: 'fol_counts_1',
      projectFingerprint: stageC.metadata.projectFingerprint,
      stage: 'followup',
      roundIndex: 2,
      rationale: 'Tune channel limits only',
      channelAnalyzerMaxTargets: 4,
      channelAnalyzerMaxVideosPerChannel: 140,
    }),
    expectedRequestId: 'fol_counts_1',
    expectedProjectFingerprint: stageC.metadata.projectFingerprint,
    snapshot: coord.snapshot,
  });
  assert.equal(followRes.ok, true, followRes.errors.join('; '));
  assert.equal(followRes.data?.channelAnalyzerMaxTargets, 4);
  assert.equal(followRes.data?.channelAnalyzerMaxVideosPerChannel, 140);
});
