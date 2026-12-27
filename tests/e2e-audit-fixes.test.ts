import assert from 'node:assert/strict';
import test from 'node:test';
import { buildTopicSemanticProfile } from '../lib/scout/research-brain';
import { auditEnglishScriptForHumanAndTts } from '../lib/scout/humanizer-audit';
import { buildScriptAuditRequestPackage } from '../lib/scout/external-research-package';
import { validateAndImportScriptAuditResponse } from '../lib/scout/external-research-import';
import { buildProjectPrompt } from '../lib/scout/project-prompt';
import type { ExternalResearchSession } from '../lib/scout/research-types';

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
      youtubeSearch: { query: 'Europa ocean NASA', order: 'relevance', duration: 'medium', days: 0, count: 30, language: 'en', region: '', definition: 'any', caption: 'any', eventType: 'any' },
      opportunityRadar: { query: 'Europa Clipper mystery', order: 'viewCount', duration: 'any', days: 365, count: 30, language: 'en', region: '' },
      pythonScout: { enabled: true, topic: 'Europa ocean', since: 'year', length: 'any', sort: 'breakout', maxResults: 30 },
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
