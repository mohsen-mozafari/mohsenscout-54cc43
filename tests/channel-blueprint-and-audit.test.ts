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
  OUTPUT_DELIMITERS,
  selectContextCosyVoiceCodes,
} from '../lib/scout/channel-blueprint';
import {
  auditEnglishScriptForHumanAndTts,
  extractCleanScriptFromAiOutput,
} from '../lib/scout/humanizer-audit';
import { collectOfflineProjectIntel } from '../lib/scout/offline-prompt-intel';
import { buildProjectPrompt, PROMPT_TONES } from '../lib/scout/project-prompt';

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
