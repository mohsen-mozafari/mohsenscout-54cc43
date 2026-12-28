import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  buildCosyVoiceExportText,
  buildOptimizedChannelIdentityMasterText,
  COSYVOICE_INSTRUCTIONS,
} from '../lib/scout/channel-blueprint';
import {
  buildCurationRequestPackage,
  buildDiscoveryRequestPackage,
  buildFollowupRequestPackage,
  buildScriptAuditRequestPackage,
  computeProjectFingerprintFromPrefs,
} from '../lib/scout/external-research-package';
import {
  validateAndImportCurationResponse,
  validateAndImportFollowupResponse,
  validateAndImportScriptAuditResponse,
} from '../lib/scout/external-research-import';
import { formatFourEngineSnapshotForExternalAi } from '../lib/scout/four-engine-research';
import {
  auditEnglishScriptForHumanAndTts,
  validateTwoFileNarrationConsistency,
} from '../lib/scout/humanizer-audit';
import { buildIsolatedTargetBaseSession } from '../lib/scout/pipeline-guard';
import { buildPersianAuditFollowUpPrompt, buildProjectPrompt } from '../lib/scout/project-prompt';
import {
  evaluateEpistemicHealth,
  proposeViralAnglesFromSnapshot,
  summarizeLocalJsonDraft,
} from '../lib/scout/research-brain-agent';
import { buildTopicSemanticProfile, scoreCandidateCoherence } from '../lib/scout/research-brain';
import {
  isPeerReviewedJournalHost,
  isVerifiedInstitutionalHost,
} from '../lib/scout/research-quality-helpers';
import type {
  ExternalResearchSession,
  FourEngineResearchSnapshot,
  ProjectStudioPrefs,
} from '../lib/scout/research-types';

const CANONICAL_B = COSYVOICE_INSTRUCTIONS.find((item) => item.code === 'B')?.enInstruction ?? '';

function makeMinimalSnapshot(): FourEngineResearchSnapshot {
  return {
    collectedAt: '2026-12-27T00:00:00.000Z',
    freshness: 'live',
    planSource: 'external_ai_validated',
    planRequestId: 'disc_r1_v6',
    planFingerprint: 'fp_v6_test',
    youtubeSearch: {
      status: 'ok',
      query: 'HD 140283 Methuselah star paradox',
      retrievedAt: '2026-12-27T00:00:00.000Z',
      fromCache: false,
      totalAvailable: 1,
      includedCount: 1,
      omittedCount: 0,
      records: [
        {
          videoId: 'vid_hd140283_1',
          title: 'How HD 140283 Almost Broke Cosmology Before Gaia Fixed the Distance',
          url: 'https://www.youtube.com/watch?v=vid_hd140283_1',
          channel: 'Cosmic Instruments',
          channelId: 'UCcosmicInst1',
          publishedAt: '2025-11-10T00:00:00Z',
          duration: '14:20',
          views: 420000,
          viewsPerDay: 1100,
          likes: 18000,
          comments: 950,
          subscribers: 120000,
          relevanceRank: 1,
          query: 'HD 140283 Methuselah star paradox',
          retrievedAt: '2026-12-27T00:00:00Z',
        },
      ],
    },
    opportunityRadar: {
      status: 'ok',
      query: 'Methuselah star older than universe parallax',
      methodology: 'median_v1',
      medianViews: null,
      medianViewsPerDay: null,
      retrievedAt: '2026-12-27T00:00:00.000Z',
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
      retrievedAt: '2026-12-27T00:00:00.000Z',
      fromCache: false,
      totalAvailable: 0,
      includedCount: 0,
      omittedCount: 0,
      warnings: [],
      records: [],
    },
    channelAnalyzer: {
      status: 'ok',
      targetIds: ['UCcosmicInst1'],
      retrievedAt: '2026-12-27T00:00:00.000Z',
      fromCache: false,
      totalAvailable: 1,
      includedCount: 1,
      omittedCount: 0,
      channels: [
        {
          channelId: 'UCcosmicInst1',
          title: 'Cosmic Instruments',
          subscriberCount: 120000,
          medianViews: 85000,
          meanViews: 110000,
          uploadsPerMonth: 2.5,
          sampleSize: 40,
          sampleConfidence: 'medium',
          durationSplit: {
            shortCount: 4,
            longCount: 36,
            shortMedianViews: 15000,
            longMedianViews: 95000,
          },
          viewsSkew: 4.9,
          topOutliers: [],
          winningTitleWords: ['parallax', 'telescope'],
          winningTitleWordsLong: [],
          winningTitleWordsShort: [],
          titlePatterns: [],
          analyzedVideos: [],
          retrievedAt: '2026-12-27T00:00:00.000Z',
        },
      ],
      errors: [],
    },
  };
}

function makePartialPrefs(): ProjectStudioPrefs {
  return {
    mode: 'long',
    longLength: '12-15m',
    pillar: 'defies_expectations',
    narrativeMode: 'investigation',
    productionLevel: 'signature',
    tone: 'casual',
    audienceDepth: 'broad',
    workflow: 'single',
    updatedAt: Date.now(),
  };
}

void test('V6-01/02/04: audit & consistency catch serious laughter, >500-char Tags, Description hashtag spam, short-segment WPM, OOV & 10 inline tags', () => {
  const spoken =
    'In 1986 the Challenger space shuttle crew perished seconds after liftoff while stunned onlookers watched from the viewing stands. Look at PSR J0740+6620 orbiting at 12.5 km/s alongside HD 140283 in Gaia DR3 with ΛCDM priors.';
  const manyTags = [
    'HD 140283 astrophysics parallax measurement anomaly'.padEnd(115, ' x'),
    'Methuselah star subgiant oxygen abundance'.padEnd(115, ' y'),
    'Hubble constant cosmological age tension'.padEnd(115, ' z'),
    'Gaia DR3 stellar parallax distance ladder'.padEnd(115, ' w'),
    'Challenger shuttle thermal O-ring memorial'.padEnd(80, ' q'),
  ].join(', ');
  const spamHashes = Array.from({ length: 58 }, (_, i) => `#space${i + 1}`).join(' ');
  const cosy = [
    'Title: Why HD 140283 Looked Older Than the Big Bang',
    'Thumbnail Text: OLDER THAN TIME?',
    '',
    '[00:00–00:05] | Section: Hook | Code: [COSYVOICE B] | Speaker: Mohsen | Speed: 1.00x',
    `Instruction: ${CANONICAL_B}`,
    `Text to synthesize: [laughter] [quick_breath] ${spoken}`,
    '',
    `Description: Full evidence breakdown. ${spamHashes}`,
    'Chapters:',
    '00:00 Hook',
    `Tags: ${manyTags}`,
    'Hashtags: #HD140283 #Astrophysics #Cosmology #GaiaDR3',
  ].join('\n');

  const consistency = validateTwoFileNarrationConsistency(cosy, spoken, {
    topic: 'Space Shuttle Challenger disaster',
  });
  const ids = consistency.issues.map((i) => i.id);
  assert.ok(
    ids.includes('laughter-in-serious-context'),
    `Expected laughter-in-serious-context in ${ids.join(',')}`,
  );
  assert.ok(
    ids.includes('seo-tags-char-limit-exceeded'),
    `Expected seo-tags-char-limit-exceeded in ${ids.join(',')}`,
  );
  const hashCap = consistency.issues.find((i) => i.id === 'seo-hashtags-cap-exceeded');
  assert.equal(hashCap?.severity, 'critical');
  assert.ok(
    ids.includes('cosy-wpm-drift-critical'),
    `Expected short-segment WPM drift: ${ids.join(',')}`,
  );
  assert.ok(
    ids.includes('unverified-cosy-inline-tag'),
    `Expected unverified-cosy-inline-tag: ${ids.join(',')}`,
  );

  const scriptAudit = auditEnglishScriptForHumanAndTts(
    `[quick_breath] [sigh] [cough] [hissing] [vocalized-noise] [lipsmack] [clucking] ${spoken} [laughter]`,
    { includeCosyVoiceFile: true },
  );
  const auditIds = scriptAudit.findings.map((f) => f.id);
  assert.ok(
    auditIds.includes('tts-inline-tag-overuse'),
    `Expected tts-inline-tag-overuse in ${auditIds.join(',')}`,
  );
  assert.ok(
    auditIds.includes('laughter-in-serious-context'),
    `Expected laughter-in-serious-context in ${auditIds.join(',')}`,
  );
  const oov = scriptAudit.findings.find((f) => f.id === 'oov-scientific-acronyms');
  assert.ok(oov, 'Expected OOV scientific acronyms finding');
  assert.ok(
    oov.examples.some((ex) => /HD 140283|PSR J0740\+6620|Gaia DR3|ΛCDM/.test(ex)),
    `Expected expanded OOV examples, got ${oov.examples.join(', ')}`,
  );
  assert.ok(scriptAudit.targetedFixPrompt.includes('TOP:'));
  assert.ok(scriptAudit.targetedFixPrompt.includes('BODY:'));
  assert.ok(scriptAudit.targetedFixPrompt.includes('BOTTOM:'));
});

void test('V6-03 & V6-10/11: Prompt contracts align File 1=clean_tts / File 2=cosyvoice and embed ESA + tokenizer rules', () => {
  const promptOut = buildProjectPrompt({
    project: {
      id: 'proj_hd_prompt',
      name: 'HD 140283: Why Did a Star Look Older Than the Big Bang?',
      description: 'Compare 2013 HST vs Gaia DR3 parallax & oxygen abundance.',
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
    mode: 'long',
    targetLength: '12-15m',
    tone: 'casual',
    audienceDepth: 'broad',
    workflow: 'single',
    includeCosyVoicePlan: true,
    pillar: 'defies_expectations',
    narrativeMode: 'investigation',
    productionLevel: 'signature',
    manualBrief: 'Focus on Gaia DR3 parallax error bars and stellar model physics.',
  });

  assert.ok(promptOut.prompt.includes('clean_tts_script.txt'));
  assert.ok(promptOut.prompt.includes('cosyvoice_production_script.txt'));
  assert.ok(!promptOut.prompt.includes('exact match to File 2'));
  assert.ok(promptOut.prompt.includes('exact match to clean_tts_script.txt'));
  assert.ok(promptOut.prompt.includes('<=500'));

  const followUp = buildPersianAuditFollowUpPrompt({
    projectName: 'HD 140283 Paradox',
    mode: 'long',
    matchedGlossary: [],
    workflow: 'single',
    includeCosyVoicePlan: true,
  });
  assert.ok(followUp.includes('هم‌تراز با `clean_tts_script.txt`'));
  assert.ok(followUp.includes('clean_tts_script.txt'));
  assert.ok(followUp.includes('cosyvoice_production_script.txt'));

  const identityText = buildOptimizedChannelIdentityMasterText({
    pillar: 'defies_expectations',
    narrativeMode: 'investigation',
    productionLevel: 'signature',
  });
  assert.ok(identityText.includes('ESA general terms exclude commercial/entertainment use'));
  assert.ok(identityText.includes('Asset & License Log'));

  const cosyMaster = buildCosyVoiceExportText();
  assert.ok(cosyMaster.includes('[quick_breath]'));
  assert.ok(cosyMaster.includes('<laughter>...</laughter>'));
});

void test('V6-05: buildIsolatedTargetBaseSession isolates background project session and resets on stale fingerprint', () => {
  const staleTarget: ExternalResearchSession = {
    topic: 'Old Martian Subsurface Lake',
    workflowState: 'ready_for_prompt',
    resolvedPillar: 'worlds_beyond_earth',
    resolvedNarrativeMode: 'mechanism_scale',
    selectedCosyCodes: ['C'],
    roundsCompleted: 2,
    sufficiencyMet: true,
    sufficiencyStatus: 'complete',
    sufficiencyReason: 'ok',
    projectFingerprint: 'fp_stale_old',
    researchFingerprint: 'fp_stale_old',
    plan: {
      source: 'external_ai_validated',
      rationaleFa: 'stale plan',
      youtubeSearch: {
        query: 'mars lake',
        order: 'relevance',
        duration: 'medium',
        days: 0,
        count: 30,
        language: 'en',
        region: '',
      },
      opportunityRadar: {
        query: 'mars radar',
        order: 'viewCount',
        duration: 'any',
        days: 365,
        count: 30,
        language: 'en',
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
      refinementNeeded: false,
      completenessNoteFa: 'done',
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
    warnings: [],
    completedAt: '2026-12-26T00:00:00.000Z',
  };

  const isolated = buildIsolatedTargetBaseSession({
    existingSession: staleTarget,
    targetTopic: 'HD 140283 Methuselah Star',
    targetFingerprint: 'fp_new_hd140283',
    resolvedPillar: 'defies_expectations',
    resolvedNarrativeMode: 'investigation',
    selectedCosyCodes: ['B', 'D'],
    defaultPlan: {
      source: 'local_default',
      rationaleFa: 'clean target default',
      youtubeSearch: {
        query: '',
        order: 'relevance',
        duration: 'medium',
        days: 0,
        count: 30,
        language: 'en',
        region: '',
      },
      opportunityRadar: {
        query: '',
        order: 'viewCount',
        duration: 'any',
        days: 365,
        count: 30,
        language: 'en',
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
    patch: { workflowState: 'discovery_response_validated' },
    resetOnFingerprintChange: true,
  });

  assert.equal(isolated.topic, 'HD 140283 Methuselah Star');
  assert.equal(isolated.projectFingerprint, 'fp_new_hd140283');
  assert.equal(isolated.resolvedPillar, 'defies_expectations');
  assert.equal(isolated.resolvedNarrativeMode, 'investigation');
  assert.deepEqual(isolated.selectedCosyCodes, ['B', 'D']);
  assert.equal(isolated.plan.youtubeSearch.query, '');
  assert.equal(isolated.roundsCompleted, 0);
});

void test('V6-06 & V6-07: Shared host helpers prevent institutional overcounting and enforce V2.1 §10 Veto (<70) when evidence=0', () => {
  assert.equal(isVerifiedInstitutionalHost('iop.org'), true);
  assert.equal(isVerifiedInstitutionalHost('nasa.gov'), true);
  assert.equal(isPeerReviewedJournalHost('iopscience.iop.org'), true);
  assert.equal(isPeerReviewedJournalHost('science.nasa.gov'), false);

  const instOnlySession: ExternalResearchSession = {
    ...buildIsolatedTargetBaseSession({
      targetTopic: 'HD 140283',
      targetFingerprint: 'fp_hd',
      resolvedPillar: 'defies_expectations',
      resolvedNarrativeMode: 'investigation',
      selectedCosyCodes: ['B'],
      defaultPlan: {
        source: 'local_default',
        rationaleFa: 'test',
        youtubeSearch: {
          query: '',
          order: 'relevance',
          duration: 'medium',
          days: 0,
          count: 30,
          language: 'en',
          region: '',
        },
        opportunityRadar: {
          query: '',
          order: 'viewCount',
          duration: 'any',
          days: 365,
          count: 30,
          language: 'en',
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
    }),
    externalSources: [
      {
        title: 'NASA Press Note on HD 140283',
        url: 'https://science.nasa.gov/missions/hubble/methuselah-star/',
        domain: 'science.nasa.gov',
        publisher: 'NASA',
        sourceType: 'institutional',
        publishedAt: '2021-01-01',
        caveats: 'Press summary without full Markov chain covariance table.',
        isPreprint: false,
        peerReviewed: true,
        retrievedAt: '2026-12-27T00:00:00Z',
        verificationStatus: 'ai_reported_unverified',
      },
    ],
  };

  const healthInst = evaluateEpistemicHealth(instOnlySession);
  assert.equal(healthInst.institutionalCount, 1);
  assert.equal(healthInst.peerReviewedCount, 0);

  const zeroBackingHealth = evaluateEpistemicHealth(null);
  assert.equal(zeroBackingHealth.peerReviewedCount, 0);
  assert.equal(zeroBackingHealth.institutionalCount, 0);

  const emptyProfile = buildTopicSemanticProfile('HD 140283 Methuselah Star', '');
  const angles = proposeViralAnglesFromSnapshot({
    topic: 'HD 140283 Methuselah Star',
    epistemic: zeroBackingHealth,
    synthesis: {
      topicProfile: emptyProfile,
      overallCoherence: 90,
      corroboratedVideos: [
        {
          videoId: 'v1',
          title: 'How HD 140283 Broke the Age of the Universe?',
          channel: 'Space Lab',
          engines: ['youtubeSearch', 'opportunityRadar'],
          coherenceScore: 90,
          momentumScore: 85,
          views: 500000,
        },
      ],
      rankedChannels: [],
      engineMetrics: {
        youtubeSearch: {
          engineId: 'youtubeSearch',
          total: 10,
          relevantCount: 9,
          noiseCount: 1,
          noiseRatePct: 10,
          avgCoherence: 80,
        },
        opportunityRadar: {
          engineId: 'opportunityRadar',
          total: 10,
          relevantCount: 9,
          noiseCount: 1,
          noiseRatePct: 10,
          avgCoherence: 80,
        },
        pythonScout: {
          engineId: 'pythonScout',
          total: 0,
          relevantCount: 0,
          noiseCount: 0,
          noiseRatePct: 0,
          avgCoherence: 0,
        },
        channelAnalyzer: {
          engineId: 'channelAnalyzer',
          total: 0,
          relevantCount: 0,
          noiseCount: 0,
          noiseRatePct: 0,
          avgCoherence: 0,
        },
      },
      titleArchetypes: [],
      audienceQuestions: ['Why did Hubble say 16 billion years when the Big Bang is 13.8?'],
      audienceSignals: {
        curiosityQuestions: [],
        misconceptions: [],
        skepticChallenges: [],
      },
      semanticClusters: [],
      recommendedNextQueries: [],
      insightsFa: [],
      warningsFa: [],
    },
  });

  assert.ok(angles.length > 0);
  for (const a of angles) {
    assert.ok(a.score < 70, `Expected V2.1 §10 Veto score < 70, got ${a.score}`);
    assert.ok(a.breakdownFa.includes('وتو/تعلیق V2.1'));
  }
});

void test('V6-08/09/12/13/14: Packages strip Persian leaks, preserve blank lines, omit Stage C slice(0,60), reject empty Stage C brief, and scan full Stage D scripts', () => {
  const prefs = {
    ...makePartialPrefs(),
    customFocus: 'تمرکز بر پارالاکس Gaia DR3 و جرم اکسیژن',
    selectedAngle: 'زاویه معمای ستاره متوشالح',
  };
  const fp = computeProjectFingerprintFromPrefs({
    projectId: 'proj_hd_v6',
    topic: 'ستاره متوشالح HD 140283',
    brief: 'تست فارسی روی Gaia DR3 بدون نشت',
    prefs,
  });
  assert.ok(fp.startsWith('fp_v2_'));

  const stageA = buildDiscoveryRequestPackage({
    projectId: 'proj_hd_v6',
    topic: 'ستاره متوشالح HD 140283',
    brief: 'تمرکز علمی روی Bond 2013 و Gaia DR3',
    prefs,
    isAndroid: false,
    requestId: 'disc_r1_v6',
  });
  assert.equal(
    /[\u0600-\u06FF]/.test(stageA.content),
    false,
    'Stage A must contain zero Persian characters',
  );
  assert.ok(
    stageA.content.includes('\n\n## Channel Identity Reference'),
    'Markdown blank line before heading must be preserved',
  );

  const bigYt = Array.from({ length: 75 }, (_, i) => ({
    videoId: `vid_hd_${String(i + 1).padStart(3, '0')}`,
    title: `HD 140283 measurement #${i + 1}`,
    url: `https://www.youtube.com/watch?v=vid_hd_${String(i + 1).padStart(3, '0')}`,
    channel: 'Astro Channel',
    channelId: 'UCastro1',
    publishedAt: '2025-05-01T00:00:00Z',
    duration: '10:00',
    views: 10000,
    viewsPerDay: 100,
    likes: 500,
    comments: 40,
    subscribers: 10000,
    relevanceRank: i + 1,
    query: 'HD 140283',
    retrievedAt: '2026-12-27T00:00:00Z',
  }));
  const baseSnap = makeMinimalSnapshot();
  const bigSnap: FourEngineResearchSnapshot = {
    ...baseSnap,
    youtubeSearch: {
      ...baseSnap.youtubeSearch,
      totalAvailable: 75,
      includedCount: 75,
      records: bigYt,
    },
  };
  const baseSession = buildIsolatedTargetBaseSession({
    targetTopic: 'HD 140283 Methuselah Star',
    targetFingerprint: 'fp_hd_big',
    resolvedPillar: 'defies_expectations',
    resolvedNarrativeMode: 'investigation',
    selectedCosyCodes: ['B'],
    defaultPlan: {
      source: 'external_ai_validated',
      rationaleFa: 'test',
      youtubeSearch: {
        query: 'HD 140283',
        order: 'relevance',
        duration: 'medium',
        days: 0,
        count: 30,
        language: 'en',
        region: '',
      },
      opportunityRadar: {
        query: 'HD 140283',
        order: 'viewCount',
        duration: 'any',
        days: 365,
        count: 30,
        language: 'en',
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
    patch: { researchSnapshot: bigSnap, activeRequestId: 'cur_r1_hd' },
  });
  const stageC = buildFollowupRequestPackage({
    projectId: 'proj_hd_big',
    topic: 'HD 140283 Methuselah Star',
    brief: 'تست فارسی',
    prefs,
    session: baseSession,
    gaps: ['Find Gaia DR3 parallax paper'],
    requestId: 'fup_r2_hd',
    useResearchIdentityFingerprint: true,
  });
  assert.equal(
    /[\u0600-\u06FF]/.test(stageC.content),
    false,
    'Stage C must contain zero Persian characters',
  );
  assert.ok(stageC.content.includes('vid_hd_075'), 'Stage C must not truncate existingIds at 60');
  assert.ok(stageC.content.includes('"factClaims": []'));
  assert.ok(stageC.content.includes('"rejectedRecords": []'));
  assert.ok(stageC.content.includes('"episodeBrief"'));

  const noopStageCReply = JSON.stringify({
    packageType: 'mohsen-scout-external-ai-response',
    schemaVersion: '2.0.0',
    requestId: 'fup_r2_hd',
    projectFingerprint: stageC.metadata.projectFingerprint,
    stage: 'followup',
    roundIndex: 2,
    gapProgress: [],
    episodeBrief: {
      unfairAdvantageAngle: '',
      keyPhysicalMechanisms: [],
      commonMisconceptions: [],
      openQuestions: [],
      recommendedTitles: [],
      recommendedHooks: [],
      seoPrimaryKeywords: [],
      executiveSummary: '',
    },
  });
  const noopRes = validateAndImportFollowupResponse({
    rawText: noopStageCReply,
    expectedRequestId: 'fup_r2_hd',
    expectedProjectFingerprint: stageC.metadata.projectFingerprint,
    expectedRoundIndex: 2,
  });
  assert.equal(noopRes.ok, false, 'Empty template episodeBrief in Stage C must be rejected');

  const stageD = buildScriptAuditRequestPackage({
    projectId: 'proj_hd_v6',
    topic: 'Deep Space Telescope Calibration',
    scriptText: 'Neutral summary stub.',
    cleanScriptText:
      'Astronauts perished during Challenger liftoff while esawebb.org recorded faint emission.',
    cosyVoiceScriptText:
      '[00:00–00:12] | Section: Hook | Code: [COSYVOICE B] | Speaker: Mohsen | Speed: 1.00x\nInstruction: ' +
      CANONICAL_B +
      '\nText to synthesize: Astronauts perished during Challenger liftoff while esawebb.org recorded faint emission.',
    prefs: makePartialPrefs(),
  });
  assert.ok(stageD.content.includes('SENSITIVE / TRAGIC TOPIC GUARDRAIL (ACTIVE)'));
  assert.ok(stageD.content.includes('ESA / ESA-WEBB LICENSING GUARDRAIL (ACTIVE)'));
});

void test('V6-15 & V6-16: summarizeLocalJsonDraft & validateAndImportScriptAuditResponse block inflated/malformed drafts', () => {
  const shortDraft = summarizeLocalJsonDraft(
    JSON.stringify({
      packageType: 'mohsen-scout-external-ai-response',
      schemaVersion: '2.0.0',
      stage: 'script_audit',
      requestId: 'a',
      projectFingerprint: 'x',
      roundIndex: 1,
      overallScore: 120,
    }),
  );
  assert.equal(shortDraft.parsedOk, true);
  assert.ok(shortDraft.issuesFa.some((i) => i.includes('projectFingerprint')));
  assert.ok(shortDraft.issuesFa.some((i) => i.includes('requestId')));
  assert.ok(shortDraft.issuesFa.some((i) => i.includes('overallScore')));
  assert.ok(shortDraft.issuesFa.some((i) => i.includes('issues')));

  const badAuth = validateAndImportScriptAuditResponse({
    rawText: JSON.stringify({
      packageType: 'mohsen-scout-external-ai-response',
      schemaVersion: '2.0.0',
      requestId: 'aud_v6_1',
      projectFingerprint: 'fp_v6',
      stage: 'script_audit',
      roundIndex: 1,
      overallScore: 90,
      humanScore: 88,
      rhythmScore: 88,
      epistemicScore: 90,
      ttsScore: 90,
      humanAuthenticityScore: 30,
      issues: [],
      fixPromptEn: '',
    }),
    expectedRequestId: 'aud_v6_1',
  });
  assert.equal(badAuth.ok, false);

  const bad3Dims = validateAndImportScriptAuditResponse({
    rawText: JSON.stringify({
      packageType: 'mohsen-scout-external-ai-response',
      schemaVersion: '2.0.0',
      requestId: 'aud_v6_2',
      projectFingerprint: 'fp_v6',
      stage: 'script_audit',
      roundIndex: 1,
      overallScore: 88,
      humanScore: 85,
      rhythmScore: 85,
      epistemicScore: 85,
      ttsScore: 85,
      dimensionScores: {
        perplexityNaturalness: 30,
        burstinessMacroCadence: 35,
        structuralAntiFingerprint: 25,
        humanCreatorVoice: 95,
        antiTemplateMonetization: 95,
        disclosureAndLicensing: 95,
        epistemicAndShowHowWeKnow: 95,
        acousticProsodyCosyVoice: 95,
        twoFileParityCleanliness: 95,
        hookAndRetentionEnergy: 95,
        seoSpokenHierarchy: 95,
        factAndUnitRigor: 95,
      },
      issues: [],
      fixPromptEn: '',
    }),
    expectedRequestId: 'aud_v6_2',
  });
  assert.equal(bad3Dims.ok, false);

  const twoCritHigh = validateAndImportScriptAuditResponse({
    rawText: JSON.stringify({
      packageType: 'mohsen-scout-external-ai-response',
      schemaVersion: '2.0.0',
      requestId: 'aud_v6_3',
      projectFingerprint: 'fp_v6',
      stage: 'script_audit',
      roundIndex: 1,
      overallScore: 92,
      humanScore: 90,
      rhythmScore: 90,
      epistemicScore: 90,
      ttsScore: 90,
      issues: [
        { severity: 'critical', category: 'human', title: 'AI cliché 1', detail: 'bad' },
        { severity: 'critical', category: 'cosyvoice', title: 'PAUSE tag', detail: 'bad' },
      ],
      fixPromptEn: 'Fix both critical issues carefully across all blocks.',
    }),
    expectedRequestId: 'aud_v6_3',
  });
  assert.equal(twoCritHigh.ok, false);
});

void test('V6-17 & V6-18: Methuselah homonym disambiguation filters Genesis/tree noise and null-safe helpers prevent crashes', () => {
  const profile = buildTopicSemanticProfile(
    'HD 140283 Methuselah Star',
    'How parallax distance resolved the age paradox',
  );
  const bibleNoise = scoreCandidateCoherence(profile, {
    title: "Methuselah's Age in Genesis: Lived 969 Years Before the Flood",
    channel: 'Bible Study Explained',
    description: 'Old Testament patriarch Enoch and Lamech lineage.',
  });
  const pineNoise = scoreCandidateCoherence(profile, {
    title: 'Methuselah Bristlecone Pine: Oldest Tree in the White Mountains',
    channel: 'Nature Forest Trails',
    description: 'Ancient tree inside Inyo National Forest.',
  });
  const scienceHit = scoreCandidateCoherence(profile, {
    title: 'HD 140283 Methuselah Star: How Gaia Parallax Solved the Paradox',
    channel: 'Deep Sky Astrophysics',
    description: 'Population II subgiant age vs cosmic microwave background.',
  });
  assert.equal(bibleNoise.isNoise, true);
  assert.equal(pineNoise.isNoise, true);
  assert.equal(scienceHit.isNoise, false);
  assert.equal(scienceHit.isRelevant, true);

  const partialSnap: FourEngineResearchSnapshot = structuredClone(makeMinimalSnapshot());
  delete (partialSnap.pythonScout as { warnings?: string[] }).warnings;
  delete (partialSnap.channelAnalyzer as { errors?: string[] }).errors;
  delete (partialSnap.channelAnalyzer.channels[0] as { topOutliers?: unknown[] }).topOutliers;
  delete (partialSnap.channelAnalyzer.channels[0] as { winningTitleWords?: string[] })
    .winningTitleWords;

  const formatted = formatFourEngineSnapshotForExternalAi(partialSnap);
  assert.ok(formatted.includes('UCcosmicInst1'));

  const curPkg = buildCurationRequestPackage({
    projectId: 'proj_null',
    topic: 'HD 140283',
    snapshot: partialSnap,
    prefs: makePartialPrefs(),
    requestId: 'cur_r1_null',
  });
  const curRes = validateAndImportCurationResponse({
    rawText: JSON.stringify({
      packageType: 'mohsen-scout-external-ai-response',
      schemaVersion: '2.0.0',
      requestId: 'cur_r1_null',
      projectFingerprint: curPkg.metadata.projectFingerprint,
      stage: 'curation',
      roundIndex: 1,
      engineCoverage: [
        {
          engineId: 'youtubeSearch',
          receivedCount: 1,
          relevantCount: 1,
          rejectedCount: 0,
          note: 'ok',
        },
        {
          engineId: 'opportunityRadar',
          receivedCount: 0,
          relevantCount: 0,
          rejectedCount: 0,
          note: 'ok',
        },
        {
          engineId: 'pythonScout',
          receivedCount: 0,
          relevantCount: 0,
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
          recordId: 'vid_hd140283_1',
          reason: 'Strong parallax benchmark',
        },
        {
          engineId: 'channelAnalyzer',
          recordId: 'UCcosmicInst1',
          reason: 'Verified astronomy channel',
        },
      ],
      rejectedRecords: [],
      externalSources: [],
      factClaims: [],
      qualityPassed: true,
      refinementNeeded: false,
      completenessNote: 'ok',
    }),
    expectedRequestId: 'cur_r1_null',
    expectedProjectFingerprint: curPkg.metadata.projectFingerprint,
    snapshot: partialSnap,
  });
  assert.equal(curRes.ok, true);
  assert.deepEqual(curRes.audit?.acceptedChannels[0]?.topOutliers, []);
  assert.deepEqual(curRes.audit?.acceptedChannels[0]?.winningTitleWords, []);

  const pkgJsonRaw: unknown = JSON.parse(
    fs.readFileSync(path.join(process.cwd(), 'package.json'), 'utf8'),
  );
  const pkgType =
    pkgJsonRaw && typeof pkgJsonRaw === 'object' && 'type' in pkgJsonRaw
      ? pkgJsonRaw.type
      : undefined;
  assert.notEqual(pkgType, 'module');
});
