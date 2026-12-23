import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildChannelIdentityExportText,
  buildCosyVoiceExportText,
  CHANNEL_IDENTITY,
  COSYVOICE_INSTRUCTIONS,
  detectChannelPillar,
  detectChannelPillarDetailed,
  detectNarrativeMode,
  expandCompoundSpaceText,
  OUTPUT_DELIMITERS,
  selectContextCosyVoiceCodes,
} from '../lib/scout/channel-blueprint';
import {
  auditEnglishScriptForHumanAndTts,
  extractCleanScriptFromAiOutput,
  extractCosyVoiceTimedScriptFromAiOutput,
} from '../lib/scout/humanizer-audit';
import { collectOfflineProjectIntel } from '../lib/scout/offline-prompt-intel';
import {
  AUDIENCE_DEPTH_OPTIONS,
  buildProjectPrompt,
  PROMPT_TONES,
} from '../lib/scout/project-prompt';

const NOW = Date.parse('2026-12-23T12:00:00Z');

void test('Channel Blueprint V2.1 — auto-detects pillars, narrative modes, and scopes CosyVoice 3 codes without bloat', () => {
  assert.equal(detectChannelPillar('TON 618 Black Hole Gravity'), 'defies_expectations');
  assert.equal(detectChannelPillar('Europa Subsurface Ocean Habitability'), 'worlds_beyond_earth');
  assert.equal(
    detectChannelPillar('Unexplained Fast Radio Burst Signal Mystery'),
    'cosmic_mysteries',
  );

  assert.equal(
    detectNarrativeMode('K2-18b Biosignature Debate and Conflicting Data', 'worlds_beyond_earth'),
    'investigation',
  );
  assert.equal(
    detectNarrativeMode('How Neutron Star Mergers Forge Heavy Elements', 'defies_expectations'),
    'mechanism_scale',
  );

  // Scoped selection should never dump all 17 CosyVoice prompts
  const sciCodes = selectContextCosyVoiceCodes({
    tone: 'scientific',
    pillar: 'defies_expectations',
    narrativeMode: 'mechanism_scale',
    mode: 'long',
  });
  assert.ok(sciCodes.length >= 3 && sciCodes.length <= 5);
  assert.ok(sciCodes.includes('A') && sciCodes.includes('D') && sciCodes.includes('O'));

  const exoShortCodes = selectContextCosyVoiceCodes({
    tone: 'mindblowing',
    pillar: 'worlds_beyond_earth',
    narrativeMode: 'investigation',
    mode: 'short',
  });
  assert.ok(
    exoShortCodes.includes('C') && exoShortCodes.includes('N') && exoShortCodes.includes('F'),
  );
  assert.equal(COSYVOICE_INSTRUCTIONS.length, 17);
});

void test('Project Prompt — injects context-scoped V2.1 identity, CosyVoice 3 v4.0 rules, and Output Isolation delimiters', () => {
  const europaBuilt = buildProjectPrompt({
    project: {
      id: 'p-europa',
      name: 'Europa Subsurface Ocean Signal',
      description: 'Investigating plume evidence and ice shell thickness.',
      storyIds: [],
      videoIds: [],
      createdAt: NOW,
      updatedAt: NOW,
    },
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    tone: 'scientific',
    productionLevel: 'standard',
    capturedAt: NOW,
  });

  // Channel Identity V2.1
  assert.equal(europaBuilt.resolvedPillar.id, 'worlds_beyond_earth');
  assert.equal(europaBuilt.resolvedPillar.autoDetected, true);
  assert.equal(europaBuilt.resolvedNarrativeMode.id, 'investigation');
  assert.ok(europaBuilt.prompt.includes(CHANNEL_IDENTITY.workingName));
  assert.ok(europaBuilt.prompt.includes('Show How We Know'));
  assert.ok(europaBuilt.prompt.includes('OBSERVED IMAGE'));
  assert.ok(europaBuilt.prompt.includes('MEASURED DATA'));
  assert.ok(europaBuilt.prompt.includes('ESA/Webb'));
  assert.ok(europaBuilt.prompt.includes('CC BY 4.0'));
  assert.ok(europaBuilt.prompt.includes('Cavalry'));

  // CosyVoice 3 v4.0 context-scoped (includes N for Worlds Beyond Earth & G for Investigation, NOT all 17)
  assert.ok(europaBuilt.embeddedCosyVoiceCodes.includes('N'));
  assert.ok(europaBuilt.embeddedCosyVoiceCodes.includes('G'));
  assert.ok(europaBuilt.prompt.includes('Fun-CosyVoice3-0.5B-2512'));
  assert.ok(europaBuilt.prompt.includes('Speaker: `Mohsen`'));
  const cosyMarkerCount = (europaBuilt.prompt.match(/\[COSYVOICE [A-Q] —/g) ?? []).length;
  assert.equal(cosyMarkerCount, europaBuilt.embeddedCosyVoiceCodes.length);
  assert.ok(cosyMarkerCount <= 5);

  // Output Isolation Contract + downloadable .txt option
  assert.ok(europaBuilt.prompt.includes(OUTPUT_DELIMITERS.cleanScriptStart));
  assert.ok(europaBuilt.prompt.includes(OUTPUT_DELIMITERS.cleanScriptEnd));
  assert.ok(europaBuilt.prompt.includes(OUTPUT_DELIMITERS.directorScriptStart));
  assert.ok(europaBuilt.prompt.includes(OUTPUT_DELIMITERS.researchSourcesStart));
  assert.ok(europaBuilt.prompt.includes('clean_tts_script.txt'));

  // Shared Pass-100 numeric thresholds included verbatim
  assert.ok(europaBuilt.prompt.includes('Exact Numeric Pass-100 Constraints'));
  assert.ok(europaBuilt.prompt.includes('This changes everything'));

  // Persian Audit prompt covers V2.1 & CosyVoice 3
  assert.ok(europaBuilt.persianAuditPrompt.includes('Show How We Know'));
  assert.ok(europaBuilt.persianAuditPrompt.includes('ESA / ESA-Webb'));
  assert.ok(europaBuilt.persianAuditPrompt.includes('Fun-CosyVoice3'));

  // Toggling OFF actually omits Channel Identity & CosyVoice 3 blocks
  const minimalBuilt = buildProjectPrompt({
    project: {
      id: 'p-min',
      name: 'Minimal Test',
      storyIds: [],
      videoIds: [],
      createdAt: NOW,
      updatedAt: NOW,
    },
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    tone: 'scientific',
    includeChannelIdentity: false,
    includeCosyVoicePlan: false,
    capturedAt: NOW,
  });
  assert.equal(minimalBuilt.prompt.includes('CHANNEL IDENTITY & EDITORIAL DNA'), false);
  assert.equal(minimalBuilt.prompt.includes('COSYVOICE 3 VOICE SYNTHESIS PROFILE'), false);
});

void test('Clean Script Extractor — strips AI chatter, packaging, source tables, and editing cues cleanly', () => {
  const fullAiResponse = [
    'Sure! Here is your complete YouTube package based on your research packet.',
    '',
    OUTPUT_DELIMITERS.packagingStart,
    'Title: Why Europa Might Hide a Salty Ocean',
    'Thumbnail Text: ICE SHELL CLUE',
    OUTPUT_DELIMITERS.packagingEnd,
    '',
    OUTPUT_DELIMITERS.cleanScriptStart,
    "Look closely at the cracked ice across Europa's surface.",
    "It doesn't sit still. Jupiter's gravity bends that crust every single orbit.",
    OUTPUT_DELIMITERS.cleanScriptEnd,
    '',
    OUTPUT_DELIMITERS.directorScriptStart,
    '[B-ROLL: Galileo Europa close-up] [EVIDENCE OVERLAY: OBSERVED IMAGE]',
    '[COSYVOICE D] Explain tidal heating mechanism.',
    OUTPUT_DELIMITERS.directorScriptEnd,
    '',
    OUTPUT_DELIMITERS.researchSourcesStart,
    '| Claim | Source | Status |',
    '| Europa ocean | NASA Galileo | Verified |',
    OUTPUT_DELIMITERS.researchSourcesEnd,
    '',
    'I hope this helps! Let me know if you want edits.',
  ].join('\n');

  const delimited = extractCleanScriptFromAiOutput(fullAiResponse);
  assert.equal(delimited.extracted, true);
  assert.equal(delimited.extractionMode, 'delimiter');
  assert.ok(delimited.cleanText.startsWith('Look closely at the cracked ice'));
  assert.equal(delimited.cleanText.includes('NASA Galileo'), false);
  assert.equal(delimited.cleanText.includes('Sure! Here is'), false);
  assert.equal(delimited.cleanText.includes('[B-ROLL:'), false);

  // Also handles undelimited responses cleanly
  const undelimitedResponse = [
    "Sure! Here's your polished script:",
    '[B-ROLL: Deep space zoom]',
    "Europa's ice crust looks calm from far away.",
    "Wait until you check the magnetic readings Galileo sent home. That's where the simple picture breaks.",
    '',
    '### Source & Fact Verification Table',
    '| Claim | URL | Status |',
    '| Magnetic induction | NASA JPL | Verified |',
  ].join('\n');

  const stripped = extractCleanScriptFromAiOutput(undelimitedResponse);
  assert.equal(stripped.extracted, true);
  assert.equal(stripped.extractionMode, 'stripped_meta');
  assert.equal(stripped.cleanText.includes("Sure! Here's"), false);
  assert.equal(stripped.cleanText.includes('Magnetic induction'), false);
  assert.equal(stripped.cleanText.includes('[B-ROLL:'), false);
  assert.ok(stripped.cleanText.includes('Galileo sent home'));
});

void test('First-Pass 100/100 Calibration — polished Pass-B CosyVoice 3 script scores 100/100 cleanly', () => {
  const passBScript = [
    OUTPUT_DELIMITERS.cleanScriptStart,
    'Astronomers pointed a radio dish at a quiet patch of sky in 1977. Seventy-two seconds later, a spike jumped off the printout.',
    "Then it vanished. It hasn't repeated once in nearly fifty years.",
    '',
    "People quickly called it an alien broadcast. That's a tempting jump, especially when you see a famous circle on paper.",
    'Check the raw frequency band first. The signal sat right beside the hydrogen line, at one thousand four hundred twenty megahertz.',
    '',
    'Why does that matter? Because cold hydrogen clouds across the Milky Way glow naturally near that exact spot.',
    "[breath] Wait. A normal hydrogen cloud doesn't turn on and off in seventy-two seconds.",
    'So researchers tested three ideas. A spinning star, a passing comet cloud, and a brief flare from a cold gas pocket.',
    '',
    "None of them fit every detail cleanly yet. What's clear right now is simpler: we saw a real narrow spike once, and we still don't know what made it.",
    'Until a modern survey catches a repeat with two dishes at once, that circle stays an open question.',
    OUTPUT_DELIMITERS.cleanScriptEnd,
    '',
    OUTPUT_DELIMITERS.researchSourcesStart,
    '| Claim | Source | Status |',
    '| 72-second spike | Ohio State Big Ear | Verified |',
    OUTPUT_DELIMITERS.researchSourcesEnd,
  ].join('\n');

  const report = auditEnglishScriptForHumanAndTts(passBScript);
  assert.equal(report.extraction.extractionMode, 'delimiter');
  assert.equal(report.verdict, 'pass');
  assert.equal(report.overallScore, 100);
  assert.equal(report.humanScore, 100);
  assert.equal(report.rhythmScore, 100);
  assert.equal(report.structureScore, 100);
  assert.equal(report.epistemicScore, 100);
  assert.equal(report.ttsScore, 100);
  assert.equal(report.findings.filter((f) => f.severity !== 'info').length, 0);
});

void test('Expanded Forensic Detector — catches false agency, -ing tails, overclaims, CosyVoice clichés, tag spam, and generates 1-shot fix prompt', () => {
  const messyScript = [
    'This changes everything! The universe has a secret waiting for us! The data refuses to stay silent, highlighting a pivotal shift in cosmic physics. Experts agree that it is 100% certain this signal is definitely aliens! Why would a star do that? How could anyone miss it? Who designed this? Could it happen again? Um, researchers tested the model versus old scans [breath] [breath] [breath] <strong>very very important phrase</strong> <strong>another phrase</strong> <strong>third phrase</strong>. Ultimately, only time will tell what comes next.',
    '',
    'This is the second paragraph with no contractions and stiff wording. It repeats the same conclusion in plain form. In the end, one thing is clear.',
    '',
    'Here is a third paragraph for bow-tie testing. All of this shows we still need patience. That is why the answer lies in future telescopes.',
  ].join('\n');

  const report = auditEnglishScriptForHumanAndTts(messyScript);
  assert.equal(report.verdict, 'rewrite');
  const ids = new Set(report.findings.map((f) => f.id));
  assert.ok(ids.has('ai-cliches'));
  assert.ok(ids.has('false-agency'));
  assert.ok(ids.has('inflated-ing-tail'));
  assert.ok(ids.has('staging-vague-attribution'));
  assert.ok(ids.has('epistemic-overclaim'));
  assert.ok(ids.has('bow-tie-closers'));
  assert.ok(ids.has('rhetorical-question-spam'));
  assert.ok(ids.has('filler-speech'));
  assert.ok(ids.has('tts-inline-tag-overuse'));
  assert.ok(ids.has('no-contractions'));
  assert.ok(report.epistemicScore < 75);
  assert.ok(report.structureScore < 70);
  assert.ok(report.targetedFixPrompt.includes(OUTPUT_DELIMITERS.cleanScriptStart));
  assert.ok(report.targetedFixPrompt.includes(OUTPUT_DELIMITERS.cleanScriptEnd));
  assert.ok(
    report.targetedFixPrompt.includes('SURGICAL') || report.targetedFixPrompt.includes('surgical'),
  );
});

void test('Audit Upgrades — Persian/ASCII boundary detection, off-topic auto-research guard, aligned tones, and standalone export sheets', () => {
  // 1) Short Persian word "جو" must NOT match inside "نجوم", "وجود", "جستجو", or "پژوهش"
  const falseTrap = detectChannelPillarDetailed('نجوم و پژوهش موجودات در جستجوی سیاه‌چاله');
  assert.equal(falseTrap.id, 'defies_expectations');
  assert.equal(falseTrap.matchedTerms.includes('جو'), false);

  // Genuine standalone Persian "جو" (atmosphere) on an exoplanet topic SHOULD match Pillar 2
  const realAtmo = detectChannelPillarDetailed('بررسی جو سیاره فراخورشیدی و اروپا');
  assert.equal(realAtmo.id, 'worlds_beyond_earth');
  assert.equal(realAtmo.confidence, 'high');
  assert.ok(realAtmo.matchedTerms.length >= 2);

  // Ambiguous empty-ish text yields low confidence (so UI warns user to pick manually)
  const ambiguous = detectChannelPillarDetailed('New Episode Draft 12');
  assert.equal(ambiguous.confidence, 'low');

  // 2) Short English word "void" must NOT match inside "avoid"
  const avoidCheck = detectChannelPillarDetailed('How to avoid bad exoplanet assumptions');
  assert.equal(avoidCheck.id, 'worlds_beyond_earth');
  assert.equal(avoidCheck.matchedTerms.includes('void'), false);

  // 3) Off-topic live stories & cached Radar/Search sessions must NOT pollute intel or Brain Synthesis
  const proj = {
    id: 'p-europa-guard',
    name: 'Europa Ice Ocean',
    description: 'Subsurface ocean chemistry and Galileo magnetic data',
    storyIds: [],
    videoIds: [],
    createdAt: NOW,
    updatedAt: NOW,
  };
  const guarded = collectOfflineProjectIntel({
    project: proj,
    projectStories: [],
    projectVideos: [],
    liveStories: [
      {
        id: 'junk-live',
        title: 'Solar Panel Manufacturing Trends in Germany',
        url: 'https://example.org/solar',
        source: 'Random Feed',
        publisher: 'Random',
        official: false,
        summary: 'Factory output increased in 2026.',
        body: '',
        date: NOW,
      },
      {
        id: 'good-live',
        title: 'NASA Updates Europa Clipper Ocean Plume Study',
        url: 'https://www.nasa.gov/europa-plume',
        source: 'NASA',
        publisher: 'NASA',
        official: true,
        summary: 'New measurements constrain Europa ice shell thickness.',
        body: '',
        date: NOW,
      },
      {
        id: 'excluded-live',
        title: 'Europa Ice Shell Radar Model',
        url: 'https://www.esa.int/europa-model',
        source: 'ESA',
        publisher: 'ESA',
        official: true,
        summary: 'Model predictions for Europa ocean depth.',
        body: '',
        date: NOW,
      },
    ],
    excludedAutoStoryIds: ['excluded-live'],
    lastRadarSearch: {
      query: 'Bitcoin Crypto Market Crash',
      days: 30,
      order: 'relevance',
      duration: 'any',
      language: 'en',
      count: 10,
      savedAt: NOW,
      subscriberCounts: {},
      items: [
        {
          id: 'vid-crypto-1',
          title: 'Why Bitcoin Crashed Today',
          description: 'Crypto analysis',
          channel: 'Finance Daily',
          stats: [{ label: 'views', count: '100000' }],
          duration: '12:00',
          date: new Date(NOW).toISOString(),
        },
      ],
    },
  });

  assert.equal(guarded.matchedSpaceStories.length, 1);
  assert.equal(guarded.matchedSpaceStories[0]?.story.id, 'good-live');
  assert.equal(guarded.radarIntel?.topicMatchesProject, false);
  assert.equal(guarded.brainSynthesis.activeEngines.includes('Opportunity Radar'), false);

  const builtGuarded = buildProjectPrompt({
    project: proj,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    offlineIntel: guarded,
    mode: 'long',
    tone: 'scientific',
    capturedAt: NOW,
  });
  assert.equal(builtGuarded.prompt.includes('Why Bitcoin Crashed Today'), false);
  assert.ok(builtGuarded.prompt.includes('Off-Topic Filter'));
  assert.equal(builtGuarded.prompt.includes('NEVER write `[PAUSE]`'), true);
  assert.equal(builtGuarded.isLarge, false);
  assert.equal(/[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(builtGuarded.prompt), false);

  // 4) All 8 PROMPT_TONES stay aligned with V2.1 & CosyVoice 3 v4.0
  for (const t of PROMPT_TONES) {
    assert.equal(t.voiceProfile.includes('[PAUSE]'), false);
    assert.equal(/jaw[-\s]dropping/i.test(t.voiceProfile), false);
    assert.equal(/kurzgesagt|astrum|lemmino|veritasium|cleo abram/i.test(t.voiceProfile), false);
  }

  // 5) Standalone V2.1 & CosyVoice 3 export texts are clean pure English
  const idExport = buildChannelIdentityExportText({
    pillar: 'worlds_beyond_earth',
    narrativeMode: 'investigation',
    productionLevel: 'standard',
  });
  const cvExport = buildCosyVoiceExportText(['A', 'N', 'P']);
  assert.ok(idExport.includes('100-Point Topic Selection Gate'));
  assert.ok(cvExport.includes('DO NOT use [PAUSE]'));
  assert.equal(/[\u0600-\u06FF]/.test(idExport), false);
  assert.equal(/[\u0600-\u06FF]/.test(cvExport), false);
});

void test('Pinpoint First-Pass Fix Prompt & Two-File CosyVoice Workflow', () => {
  // 1) Multi-run uniform-sentence-run must list ALL runs verbatim with exact word counts + lock rule
  const multiRunScript = [
    // Run 1: 4 consecutive sentences of ~10 words each
    'Black holes merge inside the hearts of distant active galaxies.',
    'Gravitational waves carry away huge amounts of linear orbital momentum.',
    'The newborn remnant receives a sudden and powerful physical kick.',
    'Some simulations predict speeds reaching thousands of kilometers per second.',
    // Deliberate separator (3w + 20w) so Run 2 is distinct
    'Wait right there.',
    'Modern quasar catalogs now let astronomers test whether real galaxies actually contain shifted broad emission lines near their bright centers.',
    // Run 2: 4 consecutive sentences of ~11 words each
    'Each telescope spectrum measures the exact velocity of surrounding glowing gas.',
    'Researchers compare those shifted lines against the quiet host galaxy light.',
    'Statistical patterns can hide inside noisy samples of many distant quasars.',
    'Honest teams publish their full error bars beside every candidate measurement.',
    // Include prompt-recommended swap phrase to verify zero self-contradiction
    "That number needs one important footnote, because we still don't know for sure.",
  ].join(' ');

  const multiReport = auditEnglishScriptForHumanAndTts(multiRunScript);
  const runFinding = multiReport.findings.find((f) => f.id === 'uniform-sentence-run');
  assert.ok(runFinding);
  assert.equal(runFinding.severity, 'critical');
  assert.ok(multiReport.targetedFixPrompt.includes('CRITICAL LOCK RULE'));
  assert.ok(multiReport.targetedFixPrompt.includes('Edit ONLY the exact flagged lines'));
  assert.ok(multiReport.targetedFixPrompt.includes('Run 1'));
  assert.ok(multiReport.targetedFixPrompt.includes('Run 2'));
  assert.ok(
    multiReport.targetedFixPrompt.includes('Black holes merge inside the hearts of distant'),
  );
  assert.ok(
    multiReport.targetedFixPrompt.includes('Each telescope spectrum measures the exact velocity'),
  );
  assert.ok(
    multiReport.targetedFixPrompt.includes('10w') || multiReport.targetedFixPrompt.includes('11w'),
  );
  // Recommended swap phrase must NOT trigger ai-cliches!
  assert.equal(
    multiReport.findings.some((f) => f.id === 'ai-cliches'),
    false,
  );

  // 2) Pinpoint quotes for long sentence, bow-tie closer, overclaim, TTS symbols, and unsupported [PAUSE]
  const pinpointMessy = [
    'This test paragraph has one very long rambling sentence that stretches well past twenty-four spoken words without giving the narrator a single clean place to stop and take a natural breath. [PAUSE]',
    'Experts agree that it is 100% certain this model measures ~10^4 km/s accurately. Ultimately, only time will tell what happens next.',
    'Here is a second paragraph with another neat wrap-up ending for testing. In the end, one thing is clear.',
    'Here is a third paragraph for bow-tie coverage. That is why the answer lies in patience.',
  ].join('\n\n');

  const pinpointReport = auditEnglishScriptForHumanAndTts(pinpointMessy);
  assert.ok(pinpointReport.findings.some((f) => f.id === 'unsupported-pause-tag'));
  assert.ok(pinpointReport.targetedFixPrompt.includes('Remove EVERY [PAUSE] tag'));
  assert.ok(pinpointReport.targetedFixPrompt.includes('~10^4'));
  assert.ok(pinpointReport.targetedFixPrompt.includes('km/s'));
  assert.ok(pinpointReport.targetedFixPrompt.includes('100% certain'));
  assert.ok(pinpointReport.targetedFixPrompt.includes('Ultimately, only time will tell'));
  assert.ok(pinpointReport.targetedFixPrompt.includes('stretches well past twenty-four'));

  // Optional info tip on long clean scripts must NOT mention recommending [PAUSE]
  const longClean = [
    'Black holes reshape spacetime right around their event horizons.',
    'Watch closely.',
    "Astronomers can't see the hole directly, so they track nearby stars whipping past at wild speeds.",
    'Then the gas heats up.',
    'A glowing ring forms outside the shadow, and radio dishes across Earth combine to capture that faint curve.',
  ]
    .join(' ')
    .repeat(4);
  const longCleanReport = auditEnglishScriptForHumanAndTts(longClean);
  const optionalTip = longCleanReport.findings.find((f) => f.id === 'no-pause-cues');
  assert.ok(optionalTip);
  assert.ok(optionalTip.titleFa.includes('[breath]'));
  assert.ok(optionalTip.detailFa.includes('[PAUSE]')); // only as warning "از [PAUSE] استفاده نکن"

  // 3) Two-file extraction: extractCosyVoiceTimedScriptFromAiOutput + fallback stripping
  const twoFileOutput = [
    'Sure! Here are your two deliverables.',
    OUTPUT_DELIMITERS.cleanScriptStart,
    'Gravitational waves can kick a newborn black hole.',
    "It doesn't happen gently. The recoil can reach thousands of kilometers per second.",
    OUTPUT_DELIMITERS.cleanScriptEnd,
    '',
    OUTPUT_DELIMITERS.cosyTimedScriptStart,
    '[00:00–00:25] | Section: Hook | Code: [COSYVOICE B] | Speaker: Mohsen | Speed: 1.00x',
    'Instruction: Speak as a curious science-documentary narrator opening an investigation.',
    'Text to synthesize: Gravitational waves can kick a newborn black hole.',
    '',
    '[00:25–00:55] | Section: Mechanism | Code: [COSYVOICE O] | Speaker: Mohsen | Speed: 1.00x',
    'Instruction: Use a calm, intellectually engaging delivery.',
    "Text to synthesize: It doesn't happen gently. The recoil can reach thousands of kilometers per second.",
    OUTPUT_DELIMITERS.cosyTimedScriptEnd,
  ].join('\n');

  const cosyFile = extractCosyVoiceTimedScriptFromAiOutput(twoFileOutput);
  assert.equal(cosyFile.extracted, true);
  assert.equal(cosyFile.sectionCount, 2);
  assert.ok(cosyFile.text.includes('Instruction: Speak as a curious'));
  assert.ok(cosyFile.text.includes('[00:25–00:55]'));

  // Priority-2 fallback strips COSYVOICE_TIMED_SCRIPT when CLEAN delimiters are omitted
  const timedOnlyFallback = [
    'Sure! Here is the script.',
    'Gravitational waves can kick a newborn black hole.',
    "It doesn't happen gently.",
    OUTPUT_DELIMITERS.cosyTimedScriptStart,
    '[00:00–00:25] | Section: Hook | Code: [COSYVOICE B]',
    'Instruction: Speak calmly.',
    'Text to synthesize: Duplicate timed copy.',
    OUTPUT_DELIMITERS.cosyTimedScriptEnd,
  ].join('\n');
  const cleanFallback = extractCleanScriptFromAiOutput(timedOnlyFallback);
  assert.equal(cleanFallback.extracted, true);
  assert.equal(cleanFallback.cleanText.includes('Duplicate timed copy'), false);
  assert.equal(cleanFallback.cleanText.includes('[00:00–00:25]'), false);

  // 4) Prompt requests BOTH downloadable files, stays pure English, and stays under 24,000 chars
  const recoilBuilt = buildProjectPrompt({
    project: {
      id: 'p-recoil',
      name: 'Black Hole Recoil in Quasars',
      description: 'Testing gravitational-wave kick signatures across nearly 100,000 quasars.',
      storyIds: [],
      videoIds: [],
      createdAt: NOW,
      updatedAt: NOW,
    },
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    tone: 'scientific',
    audienceDepth: 'broad',
    capturedAt: NOW,
  });
  assert.equal(recoilBuilt.isLarge, false);
  assert.ok(recoilBuilt.charCount < 24_000);
  assert.ok(recoilBuilt.prompt.includes('clean_tts_script.txt'));
  assert.ok(recoilBuilt.prompt.includes('cosyvoice_production_script.txt'));
  assert.ok(recoilBuilt.prompt.includes(OUTPUT_DELIMITERS.cosyTimedScriptStart));
  assert.ok(recoilBuilt.prompt.includes(OUTPUT_DELIMITERS.cosyTimedScriptEnd));
  assert.ok(recoilBuilt.prompt.includes('Per-paragraph rhythm rule'));
  assert.ok(recoilBuilt.prompt.includes('Broad Appeal, Intellectual Depth'));
  assert.equal(
    (recoilBuilt.prompt.match(/\[COSYVOICE [A-Q] —/g) ?? []).length,
    recoilBuilt.embeddedCosyVoiceCodes.length,
  );
  assert.equal(/[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(recoilBuilt.prompt), false);
  assert.ok(recoilBuilt.persianAuditPrompt.includes('cosyvoice_production_script.txt'));
  assert.ok(recoilBuilt.persianAuditPrompt.includes('چک ۲ فایل خروجی'));
  assert.equal(AUDIENCE_DEPTH_OPTIONS.find((o) => o.id === 'broad')?.label, 'عمومی با عمق علمی');
});

void test('Compound/plural/Persian pillar detection, manual topic-only mode, and readiness score calibration', () => {
  // 1) Compound normalization catches concatenated space terms & Persian ZWNJ
  assert.ok(expandCompoundSpaceText('Blackhole').includes('black hole'));
  assert.ok(expandCompoundSpaceText('darkmatter').includes('dark matter'));
  assert.ok(expandCompoundSpaceText('exoplanets').includes('exoplanet'));
  assert.ok(expandCompoundSpaceText('سیاهچاله').includes('سیاه‌چاله'));

  // "Blackhole" detects Pillar 1 with non-low confidence (no fallback warning)
  const bhDetection = detectChannelPillarDetailed('Blackhole');
  assert.equal(bhDetection.id, 'defies_expectations');
  assert.notEqual(bhDetection.confidence, 'low');
  assert.ok(bhDetection.matchedTerms.some((t) => t.toLowerCase() === 'black hole'));
  assert.equal(detectNarrativeMode('Blackhole', 'defies_expectations'), 'mechanism_scale');

  // Additional compound, plural, and Persian terms across all 3 pillars
  assert.equal(detectChannelPillarDetailed('darkmatter').id, 'defies_expectations');
  assert.equal(detectChannelPillarDetailed('neutronstar').id, 'defies_expectations');
  assert.equal(detectChannelPillarDetailed('exoplanets').id, 'worlds_beyond_earth');
  assert.equal(detectChannelPillarDetailed('solarsystem').id, 'worlds_beyond_earth');
  assert.equal(detectChannelPillarDetailed('milkyway').id, 'defies_expectations');
  assert.equal(detectChannelPillarDetailed('jameswebb').id, 'cosmic_mysteries');
  assert.equal(detectChannelPillarDetailed('سیاهچاله').id, 'defies_expectations');
  assert.equal(detectChannelPillarDetailed('اقیانوس زیرسطحی').id, 'worlds_beyond_earth');
  assert.equal(detectChannelPillarDetailed('فرازمینی').id, 'cosmic_mysteries');

  // 2) Manual Topic-Only mode isolates all internal research engines while keeping V2.1 + CosyVoice
  const fakeStory = {
    id: 's1',
    title: 'Internal Space News Story',
    source: 'NASA',
    publisher: 'NASA',
    url: 'https://www.nasa.gov/example-internal',
    summary: 'Internal story summary.',
    body: '',
    date: Date.parse('2026-12-20T00:00:00Z'),
    official: true,
  };
  const fakeVideo = {
    id: 'vid12345678',
    title: 'Internal Benchmark Video',
    description: 'Internal video description.',
    channel: 'Space Benchmark',
    duration: '12:00',
    stats: [{ label: 'views', count: '500000' }],
  };
  const liveResearchSummary = {
    topicQuery: 'Blackhole',
    liveNewsCount: 14,
    fullArticlesCount: 6,
    radarVideoCount: 50,
    pythonRowCount: 25,
    transcriptCount: 0,
    chapterVideoCount: 0,
    commentVideoCount: 1,
    channelAnalyzedTitle: '',
    searchCallsSpent: 0,
    generalUnitsSpent: 0,
    completedAt: NOW,
    warnings: [],
  };
  const fakeIntel = collectOfflineProjectIntel({
    project: {
      id: 'p-bh',
      name: 'Blackhole',
      description: 'Compare TON 618 and Phoenix A.',
      storyIds: [],
      videoIds: [],
      createdAt: NOW,
      updatedAt: NOW,
    },
    projectStories: [],
    projectVideos: [],
    spaceDeskStories: Array.from({ length: 5 }, (_, idx) => ({
      ...fakeStory,
      id: `match-${idx}`,
      title: `Black hole study ${idx + 1}`,
      url: `https://www.nasa.gov/black-hole-${idx + 1}`,
      source: idx < 2 ? 'NASA' : `Space Outlet ${idx}`,
      publisher: idx < 2 ? 'NASA' : `Space Outlet ${idx}`,
      official: idx < 2,
      summary: 'Observational constraints on supermassive black hole mass and spin.',
    })),
    liveStories: Array.from({ length: 5 }, (_, idx) => ({
      ...fakeStory,
      id: `match-${idx + 5}`,
      title: `Black hole live study ${idx + 6}`,
      url: `https://www.nasa.gov/black-hole-${idx + 6}`,
      source: idx === 0 ? 'ESA' : `Live Outlet ${idx + 6}`,
      publisher: idx === 0 ? 'ESA' : `Live Outlet ${idx + 6}`,
      official: idx === 0,
      summary: 'Fresh black hole observation from telescope release.',
    })),
    youtubeDeskStories: [],
    lastRadarSearch: {
      query: 'Blackhole',
      days: 30,
      items: Array.from({ length: 50 }, (_, idx) => ({
        ...fakeVideo,
        id: `radar${idx}`,
        title: `Black hole explained ${idx}`,
      })),
      savedAt: NOW,
    },
    lastPythonScout: {
      topic: 'Blackhole',
      since: 'month',
      length: 'any',
      sort: 'breakout',
      maxResults: 25,
      savedAt: NOW,
      response: {
        ok: true,
        topic: 'Blackhole',
        workbookFileName: null,
        quota: { searchCalls: 1, generalUnits: 2 },
        warnings: [],
        error: null,
        rows: Array.from({ length: 25 }, (_, idx) => ({
          title: `Black hole deep dive ${idx}`,
          channel: 'Scout Ch',
          views: 120_000,
          likes: 6_000,
          comments: 400,
          published: '2026-12-19',
          url: `https://www.youtube.com/watch?v=py${idx}`,
        })),
      },
    },
  });

  const cachedArticles = Object.fromEntries(
    Array.from({ length: 5 }, (_, idx) => [
      `match-${idx + 5}`,
      {
        title: `Black hole live study ${idx + 6}`,
        paragraphs: [
          'Detailed full article body covering Event Horizon Telescope observations and relativistic jet physics.',
        ],
        fetchedAt: NOW,
      },
    ]),
  );

  // Research mode: readiness score calibrated to strong & counts cached articles from matched stories
  const researchBuilt = buildProjectPrompt({
    project: {
      id: 'p-bh',
      name: 'Blackhole',
      description: 'Compare TON 618 and Phoenix A.',
      storyIds: [],
      videoIds: [],
      createdAt: NOW,
      updatedAt: NOW,
    },
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    tone: 'scientific',
    audienceDepth: 'broad',
    offlineIntel: fakeIntel,
    cachedArticles,
    liveResearchSummary,
    capturedAt: NOW,
  });
  assert.equal(researchBuilt.sourceMode, 'research');
  assert.equal(researchBuilt.cachedArticleCount, 5);
  assert.equal(researchBuilt.audit.readinessLevel, 'strong');
  assert.ok(
    researchBuilt.audit.readinessScore >= 75,
    `Expected strong readiness >= 75, got ${researchBuilt.audit.readinessScore}`,
  );
  assert.equal(/[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(researchBuilt.prompt), false);

  // Manual mode: excludes all internal engines, keeps pure English & V2.1/CosyVoice contract
  const manualBuilt = buildProjectPrompt({
    project: {
      id: 'p-bh',
      name: 'Blackhole',
      description: 'Ignored project description',
      storyIds: ['s1'],
      videoIds: ['vid12345678'],
      createdAt: NOW,
      updatedAt: NOW,
    },
    stories: [fakeStory],
    videos: [fakeVideo],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    tone: 'scientific',
    audienceDepth: 'broad',
    offlineIntel: fakeIntel,
    cachedArticles,
    liveResearchSummary,
    promptSourceMode: 'manual',
    manualTopic: 'Rogue Black Holes Drifting Through Intergalactic Space',
    manualBrief: 'Focus on gravitational-wave recoil velocity limits and observational hints.',
    includeProjectLinksInManual: false,
    capturedAt: NOW,
  });
  assert.equal(manualBuilt.sourceMode, 'manual');
  assert.equal(manualBuilt.audit.isManualMode, true);
  assert.equal(manualBuilt.audit.readinessScore, 100);
  assert.equal(manualBuilt.audit.readinessLevel, 'strong');
  assert.equal(manualBuilt.isLarge, false);
  assert.ok(manualBuilt.charCount < 24_000);
  assert.ok(manualBuilt.prompt.includes('Manual Topic-Only'));
  assert.ok(manualBuilt.prompt.includes('Rogue Black Holes Drifting Through Intergalactic Space'));
  assert.ok(manualBuilt.prompt.includes('Deep Primary-Source Research From Scratch'));
  assert.equal(manualBuilt.prompt.includes('https://www.nasa.gov/example-internal'), false);
  assert.equal(manualBuilt.prompt.includes('https://www.youtube.com/watch?v=vid12345678'), false);
  assert.equal(manualBuilt.prompt.includes('https://www.nasa.gov/black-hole-1'), false);
  assert.equal(manualBuilt.prompt.includes('App Brain Synthesis'), false);
  assert.equal(manualBuilt.prompt.includes('Python Scout'), false);
  assert.equal(manualBuilt.prompt.includes('Radar benchmark'), false);
  assert.equal(manualBuilt.prompt.includes('Channel Analyzer'), false);
  assert.equal(manualBuilt.prompt.includes('clean_tts_script.txt'), true);
  assert.equal(manualBuilt.prompt.includes('cosyvoice_production_script.txt'), true);
  assert.equal(
    (manualBuilt.prompt.match(/\[COSYVOICE [A-Q] —/g) ?? []).length,
    manualBuilt.embeddedCosyVoiceCodes.length,
  );
  assert.equal(/[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(manualBuilt.prompt), false);
  assert.ok(manualBuilt.persianAuditPrompt.includes('موضوع دستی'));

  // Empty research-mode project must NOT falsely print Manual Topic-Only header
  const emptyResearchBuilt = buildProjectPrompt({
    project: {
      id: 'p-empty',
      name: 'Empty Research Project',
      description: '',
      storyIds: [],
      videoIds: [],
      createdAt: NOW,
      updatedAt: NOW,
    },
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    tone: 'scientific',
    audienceDepth: 'broad',
    promptSourceMode: 'research',
    capturedAt: NOW,
  });
  assert.equal(emptyResearchBuilt.sourceMode, 'research');
  assert.equal(emptyResearchBuilt.audit.isManualMode, undefined);
  assert.equal(emptyResearchBuilt.prompt.includes('Manual Topic-Only'), false);
  assert.ok(
    emptyResearchBuilt.prompt.includes('NO articles or reference videos are currently linked'),
  );
});

void test('File-only 2-file output contract, 2-file Test AI fix prompt, raw CosyVoice extraction, single-% check & glossary boundaries', () => {
  const baseProject = {
    id: 'p-final',
    name: 'Gravitational Wave Kicks in Binary Black Holes',
    description: 'Because the asymmetry is subtle, detectors only catch a faint trace.',
    storyIds: [],
    videoIds: [],
    createdAt: NOW,
    updatedAt: NOW,
  };

  // 1) Long & Short & Phase 2 enforce FILE-ONLY 2-file delivery (NO duplicate inline full-script templates)
  for (const cfg of [
    { mode: 'long' as const, workflow: 'single' as const },
    { mode: 'short' as const, workflow: 'single' as const },
    { mode: 'long' as const, workflow: 'phase2' as const },
  ]) {
    const out = buildProjectPrompt({
      project: baseProject,
      stories: [],
      videos: [],
      annotations: {},
      timestampNotes: {},
      mode: cfg.mode,
      workflow: cfg.workflow,
      tone: 'scientific',
      includeCosyVoicePlan: true,
      glossary: [
        { id: 'g-au', source: 'AU', target: 'واحد نجومی' },
        { id: 'g-gw', source: 'gravitational wave', target: 'موج گرانشی' },
      ],
      capturedAt: NOW,
    });
    assert.ok(out.prompt.includes('FILE-ONLY TWO-FILE DELIVERY'));
    assert.ok(out.prompt.includes('DO NOT paste, echo, or put code-blocks'));
    assert.ok(out.prompt.includes('clean_tts_script.txt'));
    assert.ok(out.prompt.includes('cosyvoice_production_script.txt'));
    assert.ok(out.prompt.includes('never both files AND inline text'));
    // Short ASCII "AU" must NOT falsely match "Because"
    assert.equal(out.glossaryCount, 1);
    assert.equal(out.prompt.includes('واحد نجومی'), false);
    assert.equal(out.persianAuditPrompt.includes('متن کامل فایل‌ها داخل چت دوباره کپی نشده'), true);
    assert.equal(out.persianAuditPrompt.includes('cosyvoice_production_script.txt'), true);
    assert.equal(out.isLarge, false);
    assert.equal(/[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(out.prompt), false);
    assert.equal(
      (out.prompt.match(/\[COSYVOICE [A-Q] —/g) ?? []).length,
      out.embeddedCosyVoiceCodes.length,
    );
  }

  // 2) includeCosyVoicePlan=false asks for ONLY 1 clean file (zero contradiction)
  const cleanOnly = buildProjectPrompt({
    project: baseProject,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    tone: 'scientific',
    includeCosyVoicePlan: false,
    capturedAt: NOW,
  });
  assert.ok(cleanOnly.prompt.includes('ONE downloadable UTF-8 `.txt` file (`clean_tts_script.txt`) ONLY'));
  assert.equal(cleanOnly.prompt.includes('cosyvoice_production_script.txt'), false);
  assert.equal(cleanOnly.persianAuditPrompt.includes('cosyvoice_production_script.txt'), false);
  assert.equal(cleanOnly.persianAuditPrompt.includes('چک فایل خروجی و عدم تکرار در چت'), true);

  // 3) Phase 1 / Titles / Audit omit script-file TTS audit in Persian follow-up prompt
  const phase1 = buildProjectPrompt({
    project: baseProject,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    workflow: 'phase1',
    tone: 'scientific',
    capturedAt: NOW,
  });
  assert.equal(phase1.persianAuditPrompt.includes('چک ۲ فایل خروجی'), false);
  assert.equal(phase1.persianAuditPrompt.includes('نسخهٔ فارسی خلاصهٔ خروجی اصلی'), true);

  // 4) Test AI targetedFixPrompt returns BOTH downloadable .txt files + active codes + NO chat bloat
  const draftWithSinglePct =
    'A black hole merger radiates energy away. About 4% of the total mass disappears into ripples. That sounds tiny until you remember the star weighed thirty suns. Yet the kick matters.';
  const fixReport = auditEnglishScriptForHumanAndTts(draftWithSinglePct, {
    includeCosyVoiceFile: true,
    cosyVoiceCodes: ['A', 'D', 'O', 'P'],
  });
  assert.ok(fixReport.findings.some((f) => f.id === 'tts-symbols-and-parens'));
  assert.ok(fixReport.targetedFixPrompt.includes('EXACTLY TWO downloadable UTF-8 `.txt` files'));
  assert.ok(fixReport.targetedFixPrompt.includes('clean_tts_script.txt'));
  assert.ok(fixReport.targetedFixPrompt.includes('cosyvoice_production_script.txt'));
  assert.ok(fixReport.targetedFixPrompt.includes('DO NOT BLOAT CHAT CONTEXT'));
  assert.ok(fixReport.targetedFixPrompt.includes('[COSYVOICE O]'));
  assert.ok(fixReport.targetedFixPrompt.includes('FULL verbatim ready-to-copy Instruction'));
  assert.ok(fixReport.targetedFixPrompt.includes('Update timestamps if any edited section changed length'));

  // With includeCosyVoiceFile=false, fix prompt requests ONLY clean_tts_script.txt
  const oneFileFix = auditEnglishScriptForHumanAndTts(draftWithSinglePct, {
    includeCosyVoiceFile: false,
  });
  assert.ok(oneFileFix.targetedFixPrompt.includes('EXACTLY ONE downloadable UTF-8 `.txt` file'));
  assert.equal(oneFileFix.targetedFixPrompt.includes('cosyvoice_production_script.txt'), false);

  // 5) Raw downloaded cosyvoice_production_script.txt pasted without delimiters is extracted cleanly
  const rawCosyFile = [
    '[00:00–00:22] | Section: Hook | Code: [COSYVOICE B] | Speaker: Mohsen | Speed: 1.00x',
    'Instruction: Speak as a curious science-documentary narrator opening an investigation.',
    'Text to synthesize: Gravitational waves can kick a black hole right out of its galaxy.',
    '',
    '[00:22–00:50] | Section: Evidence | Code: [COSYVOICE D] | Speaker: Mohsen | Speed: 1.00x',
    'Instruction: Use a clear, relaxed and engaging science-explainer delivery.',
    "Text to synthesize: It doesn't happen gently. The recoil can reach thousands of kilometers per second.",
  ].join('\n');

  const rawCosyTimed = extractCosyVoiceTimedScriptFromAiOutput(rawCosyFile);
  assert.equal(rawCosyTimed.extracted, true);
  assert.equal(rawCosyTimed.sectionCount, 2);

  const rawCosyClean = extractCleanScriptFromAiOutput(rawCosyFile);
  assert.equal(rawCosyClean.extracted, true);
  assert.equal(rawCosyClean.cleanText.includes('Instruction:'), false);
  assert.equal(rawCosyClean.cleanText.includes('[00:00–00:22]'), false);
  assert.ok(rawCosyClean.cleanText.includes('Gravitational waves can kick a black hole'));
  assert.ok(rawCosyClean.cleanText.includes("It doesn't happen gently."));
});

void test('File-only 2-file output contract, 2-file Test AI fix prompt, raw CosyVoice extraction, single-% check & glossary boundaries', () => {
  const baseProject = {
    id: 'p-final',
    name: 'Gravitational Wave Kicks in Binary Black Holes',
    description: 'Because the asymmetry is subtle, detectors only catch a faint trace.',
    storyIds: [],
    videoIds: [],
    createdAt: NOW,
    updatedAt: NOW,
  };

  // 1) Long & Short & Phase 2 enforce FILE-ONLY 2-file delivery (NO duplicate inline full-script templates)
  for (const cfg of [
    { mode: 'long' as const, workflow: 'single' as const },
    { mode: 'short' as const, workflow: 'single' as const },
    { mode: 'long' as const, workflow: 'phase2' as const },
  ]) {
    const out = buildProjectPrompt({
      project: baseProject,
      stories: [],
      videos: [],
      annotations: {},
      timestampNotes: {},
      mode: cfg.mode,
      workflow: cfg.workflow,
      tone: 'scientific',
      includeCosyVoicePlan: true,
      glossary: [
        { id: 'g-au', source: 'AU', target: 'واحد نجومی' },
        { id: 'g-gw', source: 'gravitational wave', target: 'موج گرانشی' },
      ],
      capturedAt: NOW,
    });
    assert.ok(out.prompt.includes('FILE-ONLY TWO-FILE DELIVERY'));
    assert.ok(out.prompt.includes('DO NOT paste, echo, or put code-blocks'));
    assert.ok(out.prompt.includes('clean_tts_script.txt'));
    assert.ok(out.prompt.includes('cosyvoice_production_script.txt'));
    assert.ok(out.prompt.includes('never both files AND inline text'));
    // Short ASCII "AU" must NOT falsely match "Because"
    assert.equal(out.glossaryCount, 1);
    assert.equal(out.prompt.includes('واحد نجومی'), false);
    assert.equal(out.persianAuditPrompt.includes('متن کامل فایل‌ها داخل چت دوباره کپی نشده'), true);
    assert.equal(out.persianAuditPrompt.includes('cosyvoice_production_script.txt'), true);
    assert.equal(out.isLarge, false);
    assert.equal(/[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(out.prompt), false);
    assert.equal(
      (out.prompt.match(/\[COSYVOICE [A-Q] —/g) ?? []).length,
      out.embeddedCosyVoiceCodes.length,
    );
  }

  // 2) includeCosyVoicePlan=false asks for ONLY 1 clean file (zero contradiction)
  const cleanOnly = buildProjectPrompt({
    project: baseProject,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    tone: 'scientific',
    includeCosyVoicePlan: false,
    capturedAt: NOW,
  });
  assert.ok(
    cleanOnly.prompt.includes('ONE downloadable UTF-8 `.txt` file (`clean_tts_script.txt`) ONLY'),
  );
  assert.equal(cleanOnly.prompt.includes('cosyvoice_production_script.txt'), false);
  assert.equal(cleanOnly.persianAuditPrompt.includes('cosyvoice_production_script.txt'), false);
  assert.equal(cleanOnly.persianAuditPrompt.includes('چک فایل خروجی و عدم تکرار در چت'), true);

  // 3) Phase 1 / Titles / Audit omit script-file TTS audit in Persian follow-up prompt
  const phase1 = buildProjectPrompt({
    project: baseProject,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    workflow: 'phase1',
    tone: 'scientific',
    capturedAt: NOW,
  });
  assert.equal(phase1.persianAuditPrompt.includes('چک ۲ فایل خروجی'), false);
  assert.equal(phase1.persianAuditPrompt.includes('نسخهٔ فارسی خلاصهٔ خروجی اصلی'), true);

  // 4) Test AI targetedFixPrompt returns BOTH downloadable .txt files + active codes + NO chat bloat
  const draftWithSinglePct =
    'A black hole merger radiates energy away. About 4% of the total mass disappears into ripples. That sounds tiny until you remember the star weighed thirty suns. Yet the kick matters.';
  const fixReport = auditEnglishScriptForHumanAndTts(draftWithSinglePct, {
    includeCosyVoiceFile: true,
    cosyVoiceCodes: ['A', 'D', 'O', 'P'],
  });
  assert.ok(fixReport.findings.some((f) => f.id === 'tts-symbols-and-parens'));
  assert.ok(fixReport.targetedFixPrompt.includes('EXACTLY TWO downloadable UTF-8 `.txt` files'));
  assert.ok(fixReport.targetedFixPrompt.includes('clean_tts_script.txt'));
  assert.ok(fixReport.targetedFixPrompt.includes('cosyvoice_production_script.txt'));
  assert.ok(fixReport.targetedFixPrompt.includes('DO NOT BLOAT CHAT CONTEXT'));
  assert.ok(fixReport.targetedFixPrompt.includes('[COSYVOICE O]'));
  assert.ok(fixReport.targetedFixPrompt.includes('FULL verbatim ready-to-copy Instruction'));
  assert.ok(
    fixReport.targetedFixPrompt.includes('Update timestamps if any edited section changed length'),
  );

  // With includeCosyVoiceFile=false, fix prompt requests ONLY clean_tts_script.txt
  const oneFileFix = auditEnglishScriptForHumanAndTts(draftWithSinglePct, {
    includeCosyVoiceFile: false,
  });
  assert.ok(oneFileFix.targetedFixPrompt.includes('EXACTLY ONE downloadable UTF-8 `.txt` file'));
  assert.equal(oneFileFix.targetedFixPrompt.includes('cosyvoice_production_script.txt'), false);

  // 5) Raw downloaded cosyvoice_production_script.txt pasted without delimiters is extracted cleanly
  const rawCosyFile = [
    '[00:00–00:22] | Section: Hook | Code: [COSYVOICE B] | Speaker: Mohsen | Speed: 1.00x',
    'Instruction: Speak as a curious science-documentary narrator opening an investigation.',
    'Text to synthesize: Gravitational waves can kick a black hole right out of its galaxy.',
    '',
    '[00:22–00:50] | Section: Evidence | Code: [COSYVOICE D] | Speaker: Mohsen | Speed: 1.00x',
    'Instruction: Use a clear, relaxed and engaging science-explainer delivery.',
    "Text to synthesize: It doesn't happen gently. The recoil can reach thousands of kilometers per second.",
  ].join('\n');

  const rawCosyTimed = extractCosyVoiceTimedScriptFromAiOutput(rawCosyFile);
  assert.equal(rawCosyTimed.extracted, true);
  assert.equal(rawCosyTimed.sectionCount, 2);

  const rawCosyClean = extractCleanScriptFromAiOutput(rawCosyFile);
  assert.equal(rawCosyClean.extracted, true);
  assert.equal(rawCosyClean.cleanText.includes('Instruction:'), false);
  assert.equal(rawCosyClean.cleanText.includes('[00:00–00:22]'), false);
  assert.ok(rawCosyClean.cleanText.includes('Gravitational waves can kick a black hole'));
  assert.ok(rawCosyClean.cleanText.includes("It doesn't happen gently."));
});
