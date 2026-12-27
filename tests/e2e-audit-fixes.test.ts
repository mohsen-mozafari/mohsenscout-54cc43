import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import test from 'node:test';
import { TARGET_WORD_BUDGETS } from '../lib/scout/channel-blueprint';
import { buildTopicSemanticProfile } from '../lib/scout/research-brain';
import { isLikelyShortsFarmOrOffTopicCandidate } from '../lib/scout/research-quality-helpers';
import { auditEnglishScriptForHumanAndTts } from '../lib/scout/humanizer-audit';
import {
  buildDiscoveryRequestPackage,
  buildScriptAuditRequestPackage,
} from '../lib/scout/external-research-package';
import { validateAndImportScriptAuditResponse } from '../lib/scout/external-research-import';
import { buildProjectPrompt } from '../lib/scout/project-prompt';
import { formatFourEngineSnapshotForPrompt } from '../lib/scout/four-engine-research';
import type {
  ExternalResearchSession,
  FourEngineResearchSnapshot,
  VideoIntelligenceRecord,
} from '../lib/scout/research-types';

void test('Topic semantic profile filters YouTube title filler stopwords out of coreTerms', () => {
  const profile = buildTopicSemanticProfile("Europa's Hidden Ocean: What We Actually Know");
  assert.ok(profile.coreTerms.includes('ocean'));
  assert.ok(profile.coreTerms.includes('hidden'));
  assert.equal(profile.coreTerms.includes('we'), false);
  assert.equal(profile.coreTerms.includes('actually'), false);
  assert.equal(profile.coreTerms.includes('know'), false);
});

void test('humanizer-audit fixes double-period artifact, paragraph-aware uniform runs, short-run lengthen hint, full long-sentence listing, and breath portability note', () => {
  // 1) Paragraph boundary reset must NOT create false uniform run or double period ".."
  const crossParaScript = [
    'Think of Clipper as inspecting a cosmic kitchen. First check for water, salt, and a working stove. Only then hire someone to look for dinner.',
    'Here is the clean case file.',
  ].join('\n\n');
  const crossRes = auditEnglishScriptForHumanAndTts(crossParaScript);
  assert.equal(
    crossRes.findings.some((f) => f.id === 'uniform-sentence-run'),
    false,
    'Natural paragraph break should not fuse sentences into a false uniform run',
  );

  // 2) Within-paragraph short run (4 short sentences avg <= 9w) tells writer to LENGTHEN, never shorten
  const shortRunPara =
    'That discovery rewrote biology textbooks. Does Europa host vents? Maybe warm rock reacts below. Maybe the floor stays quiet.';
  const shortRunRes = auditEnglishScriptForHumanAndTts(shortRunPara);
  const runFinding = shortRunRes.findings.find((f) => f.id === 'uniform-sentence-run');
  assert.ok(runFinding);
  assert.match(runFinding.fixInstructionEn, /lengthen ONE sentence/i);
  assert.doesNotMatch(runFinding.fixInstructionEn, /\.\."/);

  // 3) All 7 long sentences (>24w) appear in fixInstructionEn (no 6-item silent drop)
  const sevenLong = Array.from(
    { length: 7 },
    (_, i) =>
      `Sentence number ${i + 1} intentionally runs well past twenty-four spoken English words so our narrator genuinely needs a clean period before continuing onward through fascinating planetary space science.`,
  ).join(' ');
  const longRes = auditEnglishScriptForHumanAndTts(sevenLong);
  const longFinding = longRes.findings.find((f) => f.id === 'long-tts-sentences');
  assert.ok(longFinding);
  assert.match(longFinding.fixInstructionEn, /Sentence number 7/);

  // 4) [breath] triggers 0-penalty portability info note (not an error)
  const withBreath =
    'Nobody drilled into Europa yet. [breath] Yet a magnetic wobble exposed an entire hidden ocean beneath solid ice.';
  const breathRes = auditEnglishScriptForHumanAndTts(withBreath);
  assert.equal(breathRes.ttsScore, 100);
  assert.ok(breathRes.findings.some((f) => f.id === 'breath-tag-portability'));
});

void test('Stage D template includes roundIndex and unambiguous safety-score aliases', () => {
  const pkg = buildScriptAuditRequestPackage({
    projectId: 'proj_d_test',
    topic: "Europa's Hidden Ocean",
    scriptText: 'Short sample script for template check.',
    useResearchIdentityFingerprint: true,
    requestId: 'audit_r1_test_01',
    createdAt: '2026-12-26T12:00:00Z',
  });
  assert.match(pkg.content, /"roundIndex": 1/);
  assert.match(pkg.content, /"policySafetyScore": 0/);
  assert.match(pkg.content, /"humanAuthenticityScore": 0/);
  assert.match(pkg.content, /100 = BEST \/ COMPLETELY SAFE/);

  const imported = validateAndImportScriptAuditResponse({
    rawText: JSON.stringify({
      packageType: 'mohsen-scout-external-ai-response',
      schemaVersion: '2.0.0',
      requestId: pkg.metadata.requestId,
      projectFingerprint: pkg.metadata.projectFingerprint,
      stage: 'script_audit',
      roundIndex: 1,
      overallScore: 92,
      humanScore: 94,
      rhythmScore: 90,
      epistemicScore: 95,
      ttsScore: 92,
      policySafetyScore: 96,
      humanAuthenticityScore: 91,
      policyRiskScore: 96,
      detectionRiskScore: 91,
      parityScore: 100,
      dimensionScores: {
        perplexityNaturalness: 93,
        burstinessMacroCadence: 90,
        structuralAntiFingerprint: 94,
        humanCreatorVoice: 95,
        antiTemplateMonetization: 96,
        disclosureAndLicensing: 95,
        epistemicAndShowHowWeKnow: 95,
        acousticProsodyCosyVoice: 92,
        twoFileParityCleanliness: 100,
        hookAndRetentionEnergy: 92,
        seoSpokenHierarchy: 90,
        factAndUnitRigor: 96,
      },
      livePolicyChecks: ['YPP Inauthentic Content PASS'],
      postProductionNotes: ['Native English reviewer check'],
      verdictLabel: 'pass',
      summary: 'Strong broadcast-ready episode.',
      correctionSummary: '',
      issues: [],
      fixPromptEn: '',
      warnings: [],
    }),
    expectedRequestId: pkg.metadata.requestId,
    expectedProjectFingerprint: pkg.metadata.projectFingerprint,
    expectedRoundIndex: 1,
  });
  assert.equal(imported.ok, true);
  assert.equal(imported.errors.length, 0);
  assert.equal(imported.warnings.length, 0);
});

void test('buildProjectPrompt deduplicates official URL counts, scopes Act Beat Map to active targetLength, aligns fallback order, and includes V2.1 Appendix A checks', () => {
  const sameUrls = [
    'https://www.science.org/doi/10.1126/science.289.5483.1340',
    'https://science.nasa.gov/mission/europa-clipper/',
  ];
  const session: ExternalResearchSession = {
    topic: "Europa's Hidden Ocean",
    workflowState: 'ready_for_prompt',
    resolvedPillar: 'worlds_beyond_earth',
    resolvedNarrativeMode: 'investigation',
    selectedCosyCodes: ['A', 'B', 'G', 'N', 'F', 'Q'],
    roundsCompleted: 1,
    sufficiencyMet: true,
    sufficiencyStatus: 'sufficient',
    sufficiencyReason: 'OK',
    projectFingerprint: 'fp_r1_test1234',
    researchFingerprint: 'fp_r1_test1234',
    plan: {
      rationaleFa: 'Test',
      source: 'external_ai_validated',
      youtubeSearch: {
        query: 'Europa ocean NASA',
        order: 'relevance',
        duration: 'medium',
        days: 0,
        count: 30,
        language: 'en',
        region: '',
        definition: 'any',
        caption: 'any',
        eventType: 'any',
      },
      opportunityRadar: {
        query: 'Europa Clipper mystery',
        order: 'viewCount',
        duration: 'any',
        days: 365,
        count: 30,
        language: 'en',
        region: '',
      },
      pythonScout: {
        enabled: true,
        topic: 'Europa ocean',
        since: 'year',
        length: 'any',
        sort: 'breakout',
        maxResults: 30,
      },
      channelAnalyzerTargets: [],
      videoIntelEnabled: true,
      videoIntelMaxVideos: 3,
      externalWebResearchQueries: [],
      warnings: [],
    },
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
      webFindings: sameUrls.map((url, idx) => ({
        title: `Finding ${idx + 1}`,
        url,
        sourceName: 'NASA',
        publishedOrYear: '2024',
        keyFact: 'Summary',
        epistemicStatus: 'measured',
        verificationStatus: 'local_verified',
      })),
      episodeBrief: {
        unfairAdvantageAngle: 'Magnetic detective twist',
        keyPhysicalMechanisms: ['Induced magnetic field'],
        commonMisconceptions: [],
        openQuestions: [],
        recommendedTitles: [],
        recommendedHooks: [],
        seoPrimaryKeywords: ['Europa ocean'],
        disambiguatedSearchQueries: [],
        persianSummaryFa: 'خلاصه تست',
        executiveSummary: 'Summary',
      },
    },
    externalSources: sameUrls.map((url, idx) => ({
      title: `Source ${idx + 1}`,
      url: `${url}/`, // trailing slash difference should still deduplicate!
      publisher: 'NASA',
      sourceType: 'institutional',
      publishedAt: '2024-10-14',
      snippet: 'Snippet',
      supportsClaim: 'Claim',
      caveats: '',
      epistemicStatus: 'measured',
      isPreprint: false,
      peerReviewed: false,
    })),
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
      webSources: 2,
      externalSourcesAccepted: 2,
      invalidRefsRejected: 0,
      localRuns: 0,
      cachedRuns: 0,
      failedRuns: 0,
    },
    completedAt: '2026-12-26T12:00:00Z',
  };

  const built = buildProjectPrompt({
    project: {
      id: 'proj_dedup',
      name: "Europa's Hidden Ocean",
      description: 'Test',
      storyIds: [],
      videoIds: [],
      createdAt: 1,
      updatedAt: 1,
    },
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    workflow: 'single',
    mode: 'long',
    targetLength: '8-10m',
    tone: 'storytelling',
    audienceDepth: 'broad',
    pillar: 'worlds_beyond_earth',
    narrativeMode: 'investigation',
    productionLevel: 'standard',
    promptSourceMode: 'research',
    researchSession: session,
  });

  // 1) 2 unique URLs mirrored in webFindings + externalSources must count as 2, NOT 4!
  const officialGap = built.audit.gaps.find((g) => g.id === 'no-official-source');
  assert.ok(officialGap);
  assert.match(officialGap.labelFa, /^2 منبع رسمی/);
  const sourceGap = built.audit.gaps.find((g) => g.id === 'no-stories');
  assert.ok(sourceGap);
  assert.match(sourceGap.labelFa, /^2 منبع یکتای وب/);

  // 2) Only active 8-10m Act Beat Map & matching WPM example appear (no 12-15m/18-25m bloat!)
  assert.match(built.prompt, /Active Act Beat Map \(`8-10m`\)/);
  assert.doesNotMatch(built.prompt, /18-25m` = \*\*2,700–3,800w/);
  assert.match(built.prompt, /1,350w ≈ `08:53`/);

  // 3) V2.1 Appendix A Pre-Upload Checks present in Compact Production Card
  assert.match(built.prompt, /Natron 2\.5\.0 export check/);
  assert.match(built.prompt, /10–15 min continuous voice test/);
  assert.match(built.prompt, /native English media reviewer check/);

  // 4) CosyVoice-only [breath] portability warning present
  assert.match(built.prompt, /allowed ONLY for CosyVoice 3/);
  // 5) Fallback delimiters match File 1 (CosyVoice) -> File 2 (Clean)
  const cosyIdx = built.prompt.indexOf('=== COSYVOICE_TIMED_SCRIPT_START ===');
  const cleanIdx = built.prompt.indexOf('=== CLEAN_TTS_SCRIPT_START ===');
  assert.ok(cosyIdx > 0 && cleanIdx > cosyIdx);
});

void test('allowShorts permits legitimate science channels named Shorts while blocking spam farms', () => {
  assert.equal(
    isLikelyShortsFarmOrOffTopicCandidate({
      channelTitle: 'NASA Shorts',
      videoTitle: 'Enceladus Ice Plumes Explained #shorts',
      durationSec: 52,
      allowShorts: true,
    }),
    false,
  );
  assert.equal(
    isLikelyShortsFarmOrOffTopicCandidate({
      channelTitle: 'NASA Shorts',
      videoTitle: 'Enceladus Ice Plumes Explained',
      durationSec: 52,
      allowShorts: false,
    }),
    true,
  );
  assert.equal(
    isLikelyShortsFarmOrOffTopicCandidate({
      channelTitle: 'Space Daily Clips',
      videoTitle: 'Enceladus Ice Plumes #shorts',
      durationSec: 52,
      allowShorts: true,
    }),
    true,
  );
  assert.equal(
    isLikelyShortsFarmOrOffTopicCandidate({
      channelTitle: 'Cosmos TikTok Edits',
      videoTitle: 'Saturn Moon Fact #shorts',
      durationSec: 45,
      allowShorts: true,
    }),
    true,
  );
});

void test('buildProjectPrompt excludes unpublished arXiv preprints from official institutional source counts', () => {
  const session: ExternalResearchSession = {
    topic: "Enceladus's Hidden Ocean",
    workflowState: 'ready_for_prompt',
    resolvedPillar: 'worlds_beyond_earth',
    resolvedNarrativeMode: 'investigation',
    selectedCosyCodes: ['A', 'B', 'G', 'N', 'F', 'Q'],
    roundsCompleted: 1,
    sufficiencyMet: true,
    sufficiencyStatus: 'sufficient',
    sufficiencyReason: 'OK',
    projectFingerprint: 'fp_r1_enc_test',
    researchFingerprint: 'fp_r1_enc_test',
    plan: {
      rationaleFa: 'Test',
      source: 'external_ai_validated',
      youtubeSearch: {
        query: 'Enceladus ocean NASA',
        order: 'relevance',
        duration: 'medium',
        days: 0,
        count: 30,
        language: 'en',
        region: '',
        definition: 'any',
        caption: 'any',
        eventType: 'any',
      },
      opportunityRadar: {
        query: 'Enceladus plume mystery',
        order: 'viewCount',
        duration: 'any',
        days: 365,
        count: 30,
        language: 'en',
        region: '',
      },
      pythonScout: {
        enabled: true,
        topic: 'Enceladus ocean',
        since: 'year',
        length: 'any',
        sort: 'breakout',
        maxResults: 30,
      },
      channelAnalyzerTargets: [],
      videoIntelEnabled: false,
      videoIntelMaxVideos: 0,
      externalWebResearchQueries: [],
      warnings: [],
    },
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
      webFindings: [
        {
          title: 'Unpublished arXiv preprint on Enceladus plumes',
          url: 'https://arxiv.org/abs/2601.12345',
          sourceName: 'arXiv',
          sourceType: 'preprint',
          publishedOrYear: '2026',
          keyFact: 'Preliminary model.',
          epistemicStatus: 'hypothesis',
          isPreprint: true,
          peerReviewed: false,
          verificationStatus: 'ai_reported_unverified',
        },
        {
          title: 'Cassini Enceladus Overview',
          url: 'https://science.nasa.gov/mission/cassini/science/enceladus/',
          sourceName: 'NASA Science',
          sourceType: 'institutional',
          publishedOrYear: '2024',
          keyFact: 'NASA mission facts.',
          epistemicStatus: 'measured',
          isPreprint: false,
          peerReviewed: false,
          verificationStatus: 'local_verified',
        },
      ],
      episodeBrief: {
        unfairAdvantageAngle: 'Cassini tasted an alien ocean through a geyser',
        keyPhysicalMechanisms: ['Tidal heating', 'Ice plume ejection'],
        commonMisconceptions: [],
        openQuestions: [],
        recommendedTitles: [],
        recommendedHooks: [],
        seoPrimaryKeywords: ['Enceladus ocean'],
        disambiguatedSearchQueries: [],
        persianSummaryFa: 'خلاصه تست',
        executiveSummary: 'Summary',
      },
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
      webSources: 2,
      externalSourcesAccepted: 0,
      invalidRefsRejected: 0,
      localRuns: 0,
      cachedRuns: 0,
      failedRuns: 0,
    },
    completedAt: '2026-12-27T12:00:00Z',
  };

  const built = buildProjectPrompt({
    project: {
      id: 'proj_enc_preprint',
      name: "Enceladus's Hidden Ocean",
      description: 'Test',
      storyIds: [],
      videoIds: [],
      createdAt: 1,
      updatedAt: 1,
    },
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    workflow: 'single',
    mode: 'long',
    targetLength: '8-10m',
    tone: 'storytelling',
    audienceDepth: 'broad',
    pillar: 'worlds_beyond_earth',
    narrativeMode: 'investigation',
    productionLevel: 'standard',
    promptSourceMode: 'research',
    researchSession: session,
  });

  const officialGap = built.audit.gaps.find((g) => g.id === 'no-official-source');
  assert.ok(officialGap);
  assert.match(officialGap.labelFa, /^1 منبع رسمی/);
  assert.doesNotMatch(officialGap.labelFa, /arXiv/i);

  const sourceGap = built.audit.gaps.find((g) => g.id === 'no-stories');
  assert.ok(sourceGap);
  assert.match(sourceGap.labelFa, /^2 منبع یکتای وب/);
});

void test('Stage D word-budget hint reuses TARGET_WORD_BUDGETS from channel-blueprint.ts', () => {
  const pkgLong = buildScriptAuditRequestPackage({
    projectId: 'proj_wb_long',
    topic: 'Enceladus Ocean',
    scriptText: 'Short sample script.',
    prefs: { mode: 'long', longLength: '8-10m', updatedAt: 1 },
    useResearchIdentityFingerprint: true,
    requestId: 'audit_wb_1',
    createdAt: '2026-12-27T12:00:00Z',
  });
  assert.ok(pkgLong.content.includes(TARGET_WORD_BUDGETS['8-10m'].targetWordsEn));

  const pkgShort = buildScriptAuditRequestPackage({
    projectId: 'proj_wb_short',
    topic: 'Enceladus Short',
    scriptText: 'Short sample script.',
    prefs: { mode: 'short', shortLength: '30-45s', updatedAt: 1 },
    useResearchIdentityFingerprint: true,
    requestId: 'audit_wb_2',
    createdAt: '2026-12-27T12:00:00Z',
  });
  assert.ok(pkgShort.content.includes(TARGET_WORD_BUDGETS['30-45s'].targetWordsEn));
});

void test('Studio key-based state reset, deduped persistPrefs, ManualResearchPipelineCard step-3/fingerprint/pruning, and CI test script parity', async () => {
  const [routeSrc, studioSrc, cardSrc, pkgRaw, testFiles] = await Promise.all([
    readFile(new URL('../app/project-prompt.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/ProjectPromptStudio.tsx', import.meta.url), 'utf8'),
    readFile(
      new URL('../components/scout/ManualResearchPipelineCard.tsx', import.meta.url),
      'utf8',
    ),
    readFile(new URL('../package.json', import.meta.url), 'utf8'),
    readdir(new URL('.', import.meta.url)),
  ]);

  // 1) ProjectPromptStudio resets transient local states cleanly via key={activeProject.id} remount (no setState-in-effect)
  assert.match(routeSrc, /<ProjectPromptStudio\s+key=\{activeProject\.id\}/);
  assert.doesNotMatch(studioSrc, /useEffect\(\(\) => \{\s*setManualTranslateNote\(''\);/);
  // 2) Uses story.source display name before raw site URL
  assert.match(studioSrc, /sourceOrChannel:\s*story\.source\s*\|\|\s*story\.publisher/);
  // 3) No duplicate setXxx(...); persistPrefs(...) in ProjectPromptStudio
  assert.doesNotMatch(
    studioSrc,
    /set(?:Workflow|Mode|Tone|AudienceDepth|LongLength|ShortLength|Pillar|NarrativeMode|ProductionLevel|PersianStyle|IncludeProjectLinksInManual|CustomFocus|ManualTopic|ManualBrief)\([^)]*\);\s*persistPrefs\(/,
  );
  // 4) Non-blocking manual-mode notice when required settings are still unselected
  assert.match(studioSrc, /مقادیر پیش‌فرض پنهان اعمال می‌شوند/);

  // 5) ManualResearchPipelineCard fixes Step 3 / Stage B Persian copy slips
  assert.doesNotMatch(
    cardSrc,
    /منتظر پاسخ مرحله ۲|ممیزی مرحله ۲ ثبت شد|پاسخ مرحله ۲ رد شد|پاسخ مرحله ۲ ثبت شد|بسته مرحله ۲ را به AI/,
  );
  // 6) applyImportedText uses targetFingerprint (never closure-captured fingerprint)
  const applyStart = cardSrc.indexOf('const applyImportedText = async (');
  const applyEnd = cardSrc.indexOf('const handlePickFileForStage =', applyStart);
  assert.ok(applyStart > 0 && applyEnd > applyStart);
  const applyBody = cardSrc.slice(applyStart, applyEnd);
  assert.ok(applyBody.includes('targetFingerprint'));
  assert.doesNotMatch(
    applyBody,
    /currentFingerprint:\s*fingerprint\b|expectedProjectFingerprint:\s*fingerprint\b|projectFingerprint:\s*fingerprint\b|researchFingerprint:\s*fingerprint\b/,
  );
  // 7) Re-curation prunes factClaims whose evidenceRefs were rejected
  assert.ok(cardSrc.includes('isRefRejectedOnRecuration'));
  assert.ok(cardSrc.includes('mergedFactClaimsOnRecuration'));

  // 8) Every tests/*.test.ts file is listed in package.json "test" script
  const parsedPkg: unknown = JSON.parse(pkgRaw);
  assert.ok(
    parsedPkg &&
      typeof parsedPkg === 'object' &&
      'scripts' in parsedPkg &&
      parsedPkg.scripts &&
      typeof parsedPkg.scripts === 'object' &&
      'test' in parsedPkg.scripts &&
      typeof parsedPkg.scripts.test === 'string',
    'package.json must contain a scripts.test string',
  );
  const testScript = parsedPkg.scripts.test;
  const allTestFiles = testFiles.filter((f) => f.endsWith('.test.ts')).sort();
  for (const file of allTestFiles) {
    assert.ok(
      testScript.includes(`tests/${file}`),
      `CI test script in package.json is missing tests/${file}`,
    );
  }
});

void test('Dynamic live-policy/SEO framing, Phase 2 winner lock, Short/Titles ESA licensing, and Stage D 152 WPM calibration', () => {
  const stageA = buildDiscoveryRequestPackage({
    projectId: 'proj_live_policy',
    topic: 'Enceladus Phosphorus Discovery',
    prefs: { mode: 'long', longLength: '8-10m', updatedAt: 1 },
    useResearchIdentityFingerprint: true,
    requestId: 'disc_live_1',
    createdAt: '2026-12-27T12:00:00Z',
  });
  assert.match(stageA.content, /never assume historical rules stayed static/i);

  const stageD = buildScriptAuditRequestPackage({
    projectId: 'proj_live_policy',
    topic: 'Enceladus Phosphorus Discovery',
    scriptText: 'A tiny icy moon hides an ocean.',
    cleanScriptText: 'A tiny icy moon hides an ocean.',
    cosyVoiceScriptText: 'Instruction: Hook\nText to synthesize: A tiny icy moon hides an ocean.\n',
    prefs: { mode: 'long', longLength: '8-10m', updatedAt: 1 },
    useResearchIdentityFingerprint: true,
    requestId: 'audit_live_1',
    createdAt: '2026-12-27T12:00:00Z',
  });
  assert.match(stageD.content, /strictly as a starting historical baseline/i);
  assert.match(stageD.content, /cumulative spoken words ÷ ~152 WPM/i);
  assert.match(stageD.content, /CC BY-SA 3\.0 IGO/);
  assert.match(stageD.content, /CC BY 4\.0/);

  const baseProject = {
    id: 'proj_live_policy',
    name: 'Enceladus Phosphorus Discovery',
    description: 'Cassini plume grains reveal phosphate salts.',
    storyIds: [],
    videoIds: [],
    createdAt: 1735300000000,
    updatedAt: 1735300000000,
  };

  for (const [label, opts] of [
    ['long', { mode: 'long' as const, workflow: 'single' as const }],
    ['phase1', { mode: 'long' as const, workflow: 'phase1' as const }],
    [
      'phase2',
      {
        mode: 'long' as const,
        workflow: 'phase2' as const,
        selectedAngle: "Why Saturn's Tiny Ice Moon Just Triggered a Habitability Paradox",
        selectedOpeningHook:
          'Five hundred kilometers wide, yet Cassini tasted phosphorus in its plumes.',
        selectedOpeningCode: 'B' as const,
      },
    ],
    ['short', { mode: 'short' as const, workflow: 'single' as const }],
    ['titles', { mode: 'titles' as const, workflow: 'single' as const }],
    ['audit', { mode: 'audit' as const, workflow: 'single' as const }],
  ] as const) {
    const built = buildProjectPrompt({
      project: baseProject,
      stories: [],
      videos: [],
      annotations: {},
      timestampNotes: {},
      mode: opts.mode,
      workflow: opts.workflow,
      tone: 'storytelling',
      selectedAngle: 'selectedAngle' in opts ? opts.selectedAngle : undefined,
      selectedOpeningHook: 'selectedOpeningHook' in opts ? opts.selectedOpeningHook : undefined,
      selectedOpeningCode: 'selectedOpeningCode' in opts ? opts.selectedOpeningCode : undefined,
      capturedAt: 1735300000000,
    });

    assert.equal(
      /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(built.prompt),
      false,
      `${label} prompt must contain zero Persian leakage`,
    );

    if (opts.workflow !== 'phase1') {
      assert.match(built.prompt, /CC BY-SA 3\.0 IGO/, `${label} must include ESA CC BY-SA 3.0 IGO`);
      assert.match(built.prompt, /CC BY 4\.0/, `${label} must include ESA/Webb CC BY 4.0`);
      assert.match(
        built.prompt,
        /Verify Current Live Updates First|Baseline Reference/i,
        `${label} must frame SEO/policy as live-verified baseline`,
      );
    } else {
      assert.match(built.prompt, /Live SEO & Policy Hygiene/i);
    }

    if (opts.workflow === 'phase2') {
      assert.match(built.prompt, /LOCKED WINNER CONTRACT \(ZERO RE-PITCHING\)/);
      assert.match(built.prompt, /Five hundred kilometers wide/);
    }
  }
});

void test('formatFourEngineSnapshotForPrompt and buildProjectPrompt tolerate missing VideoIntelligence chapters/topComments arrays', () => {
  const legacyVi: VideoIntelligenceRecord = {
    videoId: 'vid_legacy_1',
    title: 'Enceladus Legacy Telemetry Clip',
    url: 'https://youtube.com/watch?v=vid_legacy_1',
    channel: 'Space Archive',
    description: 'Cassini magnetometer summary',
    transcriptSource: 'unavailable',
    openingHook: 'Why did Saturn magnetic lines bend?',
    transcriptExcerpt: null,
    wordCount: 0,
    chapters: [],
    topComments: [],
    retrievedAt: '2026-12-27T12:00:00Z',
    fromCache: false,
  };
  Reflect.deleteProperty(legacyVi, 'chapters');
  Reflect.deleteProperty(legacyVi, 'topComments');

  const snapshot: FourEngineResearchSnapshot = {
    collectedAt: '2026-12-27T12:00:00Z',
    freshness: 'live',
    youtubeSearch: {
      status: 'ok',
      query: 'enceladus ocean',
      retrievedAt: '2026-12-27T12:00:00Z',
      fromCache: false,
      totalAvailable: 0,
      includedCount: 0,
      omittedCount: 0,
      records: [],
    },
    opportunityRadar: {
      status: 'ok',
      query: 'enceladus ocean',
      methodology: 'outlier',
      medianViews: null,
      medianViewsPerDay: null,
      retrievedAt: '2026-12-27T12:00:00Z',
      fromCache: false,
      totalAvailable: 0,
      includedCount: 0,
      omittedCount: 0,
      records: [],
    },
    pythonScout: {
      status: 'skipped',
      topic: 'enceladus ocean',
      ok: true,
      retrievedAt: '2026-12-27T12:00:00Z',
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
      retrievedAt: '2026-12-27T12:00:00Z',
      fromCache: false,
      totalAvailable: 0,
      includedCount: 0,
      omittedCount: 0,
      errors: [],
      channels: [],
    },
    videoIntelligence: {
      status: 'ok',
      records: [legacyVi],
      errors: [],
    },
  };

  const formatted = formatFourEngineSnapshotForPrompt(snapshot);
  assert.ok(formatted.some((line) => line.includes('vid_legacy_1')));

  const session: ExternalResearchSession = {
    topic: 'Enceladus Ocean',
    workflowState: 'ready_for_prompt',
    resolvedPillar: 'worlds_beyond_earth',
    resolvedNarrativeMode: 'investigation',
    selectedCosyCodes: ['B', 'M', 'D', 'K', 'E', 'F', 'G', 'Q'],
    roundsCompleted: 1,
    sufficiencyMet: true,
    sufficiencyStatus: 'sufficient',
    sufficiencyReason: 'OK',
    projectFingerprint: 'fp_legacy_vi',
    plan: {
      source: 'external_ai_validated',
      rationaleFa: 'Test',
      youtubeSearch: {
        query: 'enceladus ocean',
        order: 'relevance',
        duration: 'medium',
        days: 0,
        count: 10,
        language: 'en',
        region: '',
        definition: 'any',
        caption: 'any',
        eventType: 'any',
      },
      opportunityRadar: {
        query: 'enceladus ocean',
        order: 'viewCount',
        duration: 'any',
        days: 365,
        count: 10,
        language: 'en',
        region: '',
      },
      pythonScout: {
        enabled: false,
        topic: 'enceladus ocean',
        since: 'year',
        length: 'any',
        sort: 'breakout',
        maxResults: 10,
      },
      channelAnalyzerTargets: [],
      videoIntelEnabled: true,
      videoIntelMaxVideos: 3,
      externalWebResearchQueries: [],
      warnings: [],
    },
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
      episodeBrief: {
        unfairAdvantageAngle: 'Archival phosphate detective twist',
        keyPhysicalMechanisms: ['Tidal heating'],
        commonMisconceptions: [],
        openQuestions: [],
        recommendedTitles: [],
        recommendedHooks: [],
        seoPrimaryKeywords: ['Enceladus ocean'],
        disambiguatedSearchQueries: [],
        persianSummaryFa: 'خلاصه تست',
        executiveSummary: 'Summary',
      },
    },
    researchSnapshot: snapshot,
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
    completedAt: '2026-12-27T12:00:00Z',
  };

  const promptResult = buildProjectPrompt({
    project: {
      id: 'proj_legacy_vi',
      name: 'Enceladus Ocean',
      description: 'Cassini magnetometer evidence',
      storyIds: [],
      videoIds: [],
      createdAt: 1735300000000,
      updatedAt: 1735300000000,
    },
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    workflow: 'single',
    tone: 'storytelling',
    researchSession: session,
    capturedAt: 1735300000000,
  });

  assert.match(promptResult.prompt, /vid_legacy_1/);
});
