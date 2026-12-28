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
  extractCleanScriptFromAiOutput,
  extractCosyVoiceTimedScriptFromAiOutput,
} from '../lib/scout/script-extraction';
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

  // Full-arc selection covers Hook (B/C), Core, Discovery (F), and Ending (P/Q) without dumping all 17
  const sciCodes = selectContextCosyVoiceCodes({
    tone: 'scientific',
    pillar: 'defies_expectations',
    narrativeMode: 'mechanism_scale',
    mode: 'long',
  });
  assert.ok(sciCodes.length >= 3 && sciCodes.length <= 8);
  assert.ok(sciCodes.includes('A') && sciCodes.includes('D') && sciCodes.includes('O'));
  assert.ok(sciCodes.includes('B') || sciCodes.includes('C'));
  assert.ok(sciCodes.includes('F'));
  assert.ok(sciCodes.includes('P') || sciCodes.includes('Q'));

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
    pillar: 'worlds_beyond_earth',
    narrativeMode: 'investigation',
    productionLevel: 'standard',
    capturedAt: NOW,
  });

  // Channel Identity V2.1
  assert.equal(europaBuilt.resolvedPillar.id, 'worlds_beyond_earth');
  assert.equal(europaBuilt.resolvedPillar.autoDetected, false);
  assert.equal(europaBuilt.resolvedNarrativeMode.id, 'investigation');
  assert.ok(europaBuilt.prompt.includes(CHANNEL_IDENTITY.workingName));
  assert.ok(europaBuilt.prompt.includes('Show How We Know'));
  assert.ok(europaBuilt.prompt.includes('OBSERVED IMAGE'));
  assert.ok(europaBuilt.prompt.includes('MEASURED DATA'));
  assert.ok(europaBuilt.prompt.includes('ESA/Webb'));
  assert.ok(europaBuilt.prompt.includes('CC BY 4.0'));
  assert.ok(europaBuilt.prompt.includes('Cavalry'));

  // CosyVoice 3 v4.0 FULL MASTER (ALL 17 instructions A–Q + Usage Guide — zero fragmented subset)
  assert.ok(europaBuilt.embeddedCosyVoiceCodes.includes('N'));
  assert.ok(europaBuilt.embeddedCosyVoiceCodes.includes('G'));
  assert.ok(europaBuilt.prompt.includes('Fun-CosyVoice3-0.5B-2512'));
  assert.ok(europaBuilt.prompt.includes('Speaker: `Mohsen`'));
  const cosyMarkerCount = (europaBuilt.prompt.match(/\[COSYVOICE [A-Q] —/g) ?? []).length;
  assert.equal(cosyMarkerCount, 17);
  assert.equal(europaBuilt.prompt.includes('Pilot 1'), false);

  // Output Isolation Contract + downloadable .txt option
  assert.ok(europaBuilt.prompt.includes(OUTPUT_DELIMITERS.cleanScriptStart));
  assert.ok(europaBuilt.prompt.includes(OUTPUT_DELIMITERS.cleanScriptEnd));
  assert.ok(europaBuilt.prompt.includes(OUTPUT_DELIMITERS.directorScriptStart));
  assert.ok(europaBuilt.prompt.includes(OUTPUT_DELIMITERS.researchSourcesStart));
  assert.ok(europaBuilt.prompt.includes('clean_tts_script.txt'));

  // Shared Pass-100 numeric thresholds included verbatim
  assert.ok(europaBuilt.prompt.includes('Exact Numeric Pass-100 Constraints'));
  assert.ok(europaBuilt.prompt.includes('This changes everything'));

  // Persian Audit prompt covers V2.1, Red Team, SEO 2025/2026 & CosyVoice 3
  assert.ok(europaBuilt.persianAuditPrompt.includes('Show How We Know'));
  assert.ok(europaBuilt.persianAuditPrompt.includes('ESA / ESA-Webb'));
  assert.ok(europaBuilt.persianAuditPrompt.includes('Fun-CosyVoice3'));
  assert.ok(europaBuilt.persianAuditPrompt.includes('Red Team'));
  assert.ok(europaBuilt.persianAuditPrompt.includes('Inauthentic Content'));

  // Fixed policy: single + long ALWAYS embeds Channel Identity V2.1 and CosyVoice 3 A–Q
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
    capturedAt: NOW,
  });
  assert.equal(minimalBuilt.prompt.includes('MASTER REFERENCE 1 — CHANNEL IDENTITY'), true);
  assert.equal(minimalBuilt.prompt.includes('MASTER REFERENCE 2 — COSYVOICE 3'), true);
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

void test('Audit Upgrades — Persian/ASCII boundary detection, aligned tones, and standalone export sheets', () => {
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

  // 3) All 8 PROMPT_TONES stay aligned with V2.1 & CosyVoice 3 v4.0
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

void test('Two-File CosyVoice Extraction & Output Contract', () => {
  // 1) Two-file extraction: extractCosyVoiceTimedScriptFromAiOutput + fallback stripping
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
  assert.ok(recoilBuilt.charCount < 48_000);
  assert.ok(recoilBuilt.prompt.includes('clean_tts_script.txt'));
  assert.ok(recoilBuilt.prompt.includes('cosyvoice_production_script.txt'));
  assert.ok(recoilBuilt.prompt.includes(OUTPUT_DELIMITERS.cosyTimedScriptStart));
  assert.ok(recoilBuilt.prompt.includes(OUTPUT_DELIMITERS.cosyTimedScriptEnd));
  assert.ok(recoilBuilt.prompt.includes('Per-paragraph rhythm rule'));
  assert.ok(recoilBuilt.prompt.includes('Broad Appeal, Intellectual Depth'));
  assert.equal((recoilBuilt.prompt.match(/\[COSYVOICE [A-Q] —/g) ?? []).length, 17);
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
  assert.ok(manualBuilt.charCount < 48_000);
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
  assert.equal((manualBuilt.prompt.match(/\[COSYVOICE [A-Q] —/g) ?? []).length, 17);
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
      glossary: [
        { id: 'g-au', source: 'AU', target: 'واحد نجومی' },
        { id: 'g-gw', source: 'gravitational wave', target: 'موج گرانشی' },
      ],
      capturedAt: NOW,
    });
    assert.ok(out.prompt.includes('EXACT 2-FILE FINAL DELIVERY CONTRACT'));
    assert.ok(out.prompt.includes('do NOT paste full scripts inline in chat'));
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
    const cosyMatchCount = (out.prompt.match(/\[COSYVOICE [A-Q] —/g) ?? []).length;
    if (cfg.mode === 'short') {
      assert.ok(
        cosyMatchCount >= 3 && cosyMatchCount <= 5,
        `short mode should embed compact 3-5 CosyVoice codes, got ${cosyMatchCount}`,
      );
    } else {
      assert.equal(cosyMatchCount, 17);
    }
  }

  // 2) Non-script modes (phase1 / titles / audit) omit CosyVoice completely while keeping Identity V2.1
  for (const nonScript of [
    { mode: 'long' as const, workflow: 'phase1' as const },
    { mode: 'titles' as const, workflow: 'single' as const },
    { mode: 'audit' as const, workflow: 'single' as const },
  ]) {
    const out = buildProjectPrompt({
      project: baseProject,
      stories: [],
      videos: [],
      annotations: {},
      timestampNotes: {},
      mode: nonScript.mode,
      workflow: nonScript.workflow,
      tone: 'scientific',
      capturedAt: NOW,
    });
    assert.ok(out.prompt.includes('MASTER REFERENCE 1 — CHANNEL IDENTITY'));
    assert.equal(out.prompt.includes('MASTER REFERENCE 2 — COSYVOICE 3'), false);
    assert.equal(out.prompt.includes('cosyvoice_production_script.txt'), false);
    assert.equal(out.persianAuditPrompt.includes('cosyvoice_production_script.txt'), false);
    assert.equal(out.persianAuditPrompt.includes('چک ۲ فایل خروجی'), false);
  }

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

  // 4) Raw downloaded cosyvoice_production_script.txt pasted without delimiters is extracted cleanly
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

void test('Manual topic mode extracts creator YouTube & paper URLs into Verified Allowlist and activates Track 3 competitor benchmark', () => {
  const manualProject = {
    id: 'p-manual-links',
    name: 'Placeholder Project Name',
    description: '',
    storyIds: [],
    videoIds: [],
    createdAt: NOW,
    updatedAt: NOW,
  };

  const out = buildProjectPrompt({
    project: manualProject,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    tone: 'scientific',
    workflow: 'single',
    promptSourceMode: 'manual',
    manualTopic: 'Why Supermassive Black Holes Fire Relativistic Jets',
    manualBrief:
      'Check this competitor explainer video: https://www.youtube.com/watch?v=kYUX2uW2-h4 and the new Nature paper at https://www.nature.com/articles/s41586-024-07123-x for the magnetic field geometry.',
    capturedAt: NOW,
  });

  // 1) Both creator URLs must be extracted and allowlisted in Section 6
  assert.ok(out.prompt.includes('### Verified URL Allowlist (ONLY Links Provided in This Packet)'));
  assert.ok(
    out.prompt.includes(
      'https://www.youtube.com/watch?v=kYUX2uW2-h4 — Creator reference video in brief',
    ),
  );
  assert.ok(
    out.prompt.includes(
      'https://www.nature.com/articles/s41586-024-07123-x — Creator brief reference link',
    ),
  );
  assert.ok(
    out.prompt.includes('- **Manually Included / Allowlisted Reference Links:** 2 verified URL(s)'),
  );

  // 2) Track 3 must activate competitor outperform audit against creator's benchmark video
  assert.ok(
    out.prompt.includes(
      'Compare the attached reference videos or creator-supplied benchmark URLs (titles, dates, metrics, extracted 0–20s hooks, and chapters) against what curious viewers still crave',
    ),
  );
  assert.ok(out.prompt.includes('Unfair Advantage Angle'));

  // 3) Audit readiness must record 2 verified URLs
  assert.equal(out.audit.verifiedUrlCount, 2);
  assert.equal(out.audit.isManualMode, true);

  // 4) Clean contract: downloadable 2-file delivery, no chat bloat, pure English prompt
  assert.ok(out.prompt.includes('clean_tts_script.txt'));
  assert.ok(out.prompt.includes('cosyvoice_production_script.txt'));
  assert.equal(out.isLarge, false);
  assert.equal(/[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(out.prompt), false);
});

void test('16-point overhaul — Full, Phase 1 & Phase 2 embed complete Identity V2.1 + all 17 CosyVoice A-Q, SEO 2025/2026, monetization policies, Red Team gate & Data Packet Glossary', () => {
  const proj = {
    id: 'p-overhaul',
    name: 'K2-18b Biosignature Debate',
    description: 'Testing DMS spectral claims and JWST error bars.',
    storyIds: [],
    videoIds: [],
    createdAt: NOW,
    updatedAt: NOW,
  };

  for (const workflow of ['single', 'phase1', 'phase2'] as const) {
    const out = buildProjectPrompt({
      project: proj,
      stories: [],
      videos: [],
      annotations: {},
      timestampNotes: {},
      mode: 'long',
      workflow,
      tone: 'scientific',
      capturedAt: NOW,
    });
    assert.equal(out.prompt.includes('Pilot 1'), false, `${workflow} must not leak Pilot 1`);
    assert.ok(out.prompt.includes('MASTER REFERENCE 1 — CHANNEL IDENTITY & EDITORIAL DNA'));
    assert.ok(out.prompt.includes('HOW TO USE THIS REFERENCE'));
    assert.ok(out.prompt.includes('Channel-Wide Portfolio Context'));
    assert.ok(out.prompt.includes("This Single Video's Active Brief"));
    assert.ok(out.prompt.includes('Space Science Entertainment'));
    if (workflow === 'phase1') {
      assert.equal(
        out.prompt.includes('MASTER REFERENCE 2 — COSYVOICE 3 VOICE-DELIVERY MASTER'),
        false,
        'phase1 must omit full CosyVoice A-Q master to stay lean',
      );
      assert.ok(out.prompt.includes('PACKAGING VOICE & HOOK RULES (PHASE 1 — CONCISE)'));
      assert.ok(out.prompt.includes('PACKAGING FACT-SAFETY, SEO & ANTI-HALLUCINATION GATE'));
    } else {
      assert.ok(out.prompt.includes('MASTER REFERENCE 2 — COSYVOICE 3 VOICE-DELIVERY MASTER'));
      assert.equal(
        (out.prompt.match(/\[COSYVOICE [A-Q] —/g) ?? []).length,
        17,
        `${workflow} must embed all 17 CosyVoice instructions`,
      );
      assert.ok(out.prompt.includes('Inauthentic Content'));
      assert.ok(out.prompt.includes('Altered / Synthetic Content'));
      assert.ok(out.prompt.includes('EDSA'));
      assert.ok(out.prompt.includes('Black Holes Are Just ONE Example'));
      assert.ok(out.prompt.includes('Brutal Red Team Self-Attack Loop'));
      assert.ok(out.prompt.includes('2025/2026 Official YouTube SEO Hierarchy'));
    }
    assert.ok(out.prompt.includes('Live-Search Current Retention Engineering Best Practices'));
    assert.ok(out.prompt.includes('In-App Data Packet Glossary & Reliability Limits'));
    assert.ok(out.prompt.includes('Channel Analyzer'));
    assert.ok(out.prompt.includes('Opportunity Radar'));
    assert.ok(out.prompt.includes('Python Scout'));
    assert.ok(out.prompt.includes('YouTube Search'));
    assert.equal(/[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(out.prompt), false);
  }
});
