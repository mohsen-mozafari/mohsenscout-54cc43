import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CHANNEL_IDENTITY,
  SHARED_SCRIPT_RULES,
  buildChannelIdentityExportText,
  buildCompactChannelIdentityMasterText,
  buildCosyVoiceExportText,
  buildOptimizedChannelIdentityMasterText,
  detectNarrativeMode,
  getCosyVoiceInstruction,
  selectContextCosyVoiceCodes,
} from '../lib/scout/channel-blueprint';
import { buildScriptAuditRequestPackage } from '../lib/scout/external-research-package';
import {
  auditEnglishScriptForHumanAndTts,
  validateTwoFileNarrationConsistency,
} from '../lib/scout/humanizer-audit';
import {
  LONG_LENGTH_OPTIONS,
  PROMPT_TONES,
  SHORT_LENGTH_OPTIONS,
  buildProjectPrompt,
} from '../lib/scout/project-prompt';
import { synthesizeFourEngineBrain } from '../lib/scout/research-brain';
import {
  extractVideoIdFromPythonRow,
  isLikelyShortsFarmOrOffTopicCandidate,
  validateAndDisambiguateQuery,
} from '../lib/scout/research-quality-helpers';
import { hydrateResearchSections } from '../lib/scout/research-store';
import type {
  ChannelAnalyzerEngineRecord,
  FourEngineResearchSnapshot,
} from '../lib/scout/research-types';
import { VOICE_CARD_PRESETS } from '../lib/scout/voice-card';

const WRONG_VISUAL_FILE_LEAK_RE =
  /#101B3C|#1050CC|#00D9FF|#9857FF|#45E0B0|#FF3B1D|#FFD43B|Deep Navy|Electric Blue|Plasma Cyan|Cosmic Violet|Mint Green|Brand Red|Solar Yellow|Kurzgesagt-inspired|2D Flat Vector|scene tint guide|navy panel|~60% story|~40% light|every 60–75s|every 45–75s|Cosmic Bad-Luck\/Humor|entertainment-first/i;

void test('Channel Identity strictly follows V2.1 roadmap with zero leaks from the wrong visual identity file', () => {
  assert.equal(CHANNEL_IDENTITY.workingName, 'The Strange & Unexpected Universe');
  assert.equal(CHANNEL_IDENTITY.niche, 'Space Science Entertainment');
  assert.equal(CHANNEL_IDENTITY.positioning, 'Investigative Space-Science Entertainment');
  assert.equal(CHANNEL_IDENTITY.editorialRule, 'Show How We Know');
  assert.match(
    CHANNEL_IDENTITY.personality,
    /Scientific at Its Core, Cinematic in Experience, Playful When Appropriate/,
  );
  assert.match(CHANNEL_IDENTITY.visualRules, /DO NOT lock a fixed color palette/i);
  assert.match(CHANNEL_IDENTITY.humorRule, /NO fixed joke quota/i);
  assert.equal(SHARED_SCRIPT_RULES.defaultSpeakerWpm, 152);
  assert.equal(SHARED_SCRIPT_RULES.maxTricolonsPerScript, 3);

  assert.equal(PROMPT_TONES.length, 8);
  assert.equal(
    PROMPT_TONES.some((t) => (t.id as string) === 'entertainment'),
    false,
  );
  for (const t of PROMPT_TONES) {
    assert.equal(WRONG_VISUAL_FILE_LEAK_RE.test(`${t.label} ${t.voiceProfile} ${t.avoid}`), false);
  }

  const fullId = buildOptimizedChannelIdentityMasterText({
    pillar: 'worlds_beyond_earth',
    narrativeMode: 'investigation',
    productionLevel: 'standard',
  });
  const compactId = buildCompactChannelIdentityMasterText({
    pillar: 'worlds_beyond_earth',
    narrativeMode: 'investigation',
    productionLevel: 'standard',
  });
  const exportId = buildChannelIdentityExportText({
    pillar: 'worlds_beyond_earth',
    narrativeMode: 'investigation',
    productionLevel: 'standard',
  });

  for (const doc of [fullId, compactId, exportId]) {
    assert.equal(WRONG_VISUAL_FILE_LEAK_RE.test(doc), false);
    assert.match(doc, /Show How We Know/);
    assert.match(doc, /Investigative Space-Science Entertainment/);
    assert.match(doc, /Scientific at Its Core, Cinematic in Experience, Playful When Appropriate/);
    assert.match(doc, /(?:DO NOT lock a|NO) fixed color palette/i);
    assert.match(doc, /Never clone .*Kurzgesagt/i);
  }

  const codes = selectContextCosyVoiceCodes({
    tone: 'scientific',
    pillar: 'worlds_beyond_earth',
    narrativeMode: 'investigation',
    mode: 'long',
  });
  assert.ok(codes.includes('A'));
  assert.ok(codes.includes('D'));
  assert.ok(codes.includes('O'));
  assert.ok(codes.includes('N'));
  assert.ok(codes.includes('G'));

  const mode = detectNarrativeMode(
    'Why Uranus Is Knocked Sideways — Voyager 2 Flyby Storm Mystery',
    'worlds_beyond_earth',
  );
  assert.equal(mode, 'investigation');

  for (const promptMode of ['long', 'short', 'titles'] as const) {
    const built = buildProjectPrompt({
      project: {
        id: `proj_v21_${promptMode}`,
        name: 'Why Uranus Is Knocked Sideways',
        description: 'Voyager 2 hit a rare solar wind storm.',
        createdAt: 1,
        updatedAt: 1,
        storyIds: [],
        videoIds: [],
      },
      stories: [],
      videos: [],
      annotations: {},
      timestampNotes: {},
      mode: promptMode,
      tone: 'scientific',
    });
    assert.equal(
      WRONG_VISUAL_FILE_LEAK_RE.test(built.prompt),
      false,
      `mode=${promptMode} must not contain wrong visual-identity file leaks`,
    );
    assert.match(built.prompt, /Show How We Know/);
    if (promptMode === 'long') {
      assert.match(built.prompt, /0–30s Escalation Rule/);
      assert.match(built.prompt, /Episode Voice Priority/);
      assert.match(built.prompt, /152 WPM/);
      assert.match(built.prompt, /Compact Production Card/);
      assert.match(built.prompt, /NO fixed joke quota/i);
    }
  }
});

void test('query anchor, Python VideoID extraction, and joke/shorts noise detection work cleanly', () => {
  const q = validateAndDisambiguateQuery({
    query: 'Uranus tilted sideways Voyager 2 mystery',
    topic: 'Why Uranus is sideways',
  });
  assert.equal(q.reasons.includes('anchored_homonym_space_term'), false);

  assert.equal(extractVideoIdFromPythonRow({ VideoID: 'abcDEF12345' }), 'abcDEF12345');
  assert.equal(extractVideoIdFromPythonRow({ Video_ID: 'xyz98765432' }), 'xyz98765432');
  assert.equal(
    extractVideoIdFromPythonRow({ 'Video Link': 'https://www.youtube.com/watch?v=qweRTY12345' }),
    'qweRTY12345',
  );

  assert.equal(
    isLikelyShortsFarmOrOffTopicCandidate({
      channelTitle: 'MemeClips',
      videoTitle: 'Uranus Joke Compilation #shorts',
      durationSec: 45,
    }),
    true,
  );
  assert.equal(
    isLikelyShortsFarmOrOffTopicCandidate({
      channelTitle: 'Astrum',
      videoTitle: 'Why Uranus Actually Spins Sideways',
      durationSec: 900,
    }),
    false,
  );
});

void test('synthesizeFourEngineBrain guards missing topOutliers and avoids 100% noise on unpopulated channels', () => {
  const iso = '2026-12-26T00:00:00.000Z';
  const legacyChannel: ChannelAnalyzerEngineRecord = {
    channelId: 'UCastrum',
    title: 'Astrum',
    subscriberCount: 2_100_000,
    medianViews: 400_000,
    meanViews: 450_000,
    uploadsPerMonth: 4,
    sampleSize: 20,
    sampleConfidence: 'high',
    winningTitleWords: [],
    titlePatterns: [],
    topOutliers: [],
    retrievedAt: iso,
  };
  // Deliberately remove topOutliers to simulate legacy cached payload
  Reflect.deleteProperty(legacyChannel, 'topOutliers');

  const snap: FourEngineResearchSnapshot = {
    collectedAt: iso,
    freshness: 'live',
    youtubeSearch: {
      status: 'ok',
      query: 'Uranus Voyager 2',
      retrievedAt: iso,
      fromCache: false,
      totalAvailable: 1,
      includedCount: 1,
      omittedCount: 0,
      records: [
        {
          videoId: 'yt_12345678',
          title: 'Why Uranus Is Tilted Sideways',
          channel: 'Astrum',
          channelId: 'UCastrum',
          duration: '15:00',
          views: 500_000,
          likes: null,
          comments: null,
          subscribers: 2_100_000,
          publishedAt: null,
          relevanceRank: 1,
          query: 'Uranus Voyager 2',
          retrievedAt: iso,
          url: 'https://www.youtube.com/watch?v=yt_12345678',
        },
      ],
    },
    opportunityRadar: {
      status: 'ok',
      query: 'Uranus',
      methodology: 'outlier',
      medianViews: 100_000,
      medianViewsPerDay: 5_000,
      retrievedAt: iso,
      fromCache: false,
      totalAvailable: 1,
      includedCount: 1,
      omittedCount: 0,
      records: [
        {
          videoId: 'rd_12345678',
          title: 'Uranus Joke Compilation #shorts',
          channel: 'MemeClips',
          channelId: 'UCmeme',
          durationSeconds: 40,
          views: 10_000,
          subscribers: 5_000,
          viewsPerSub: 2,
          viewsPerDay: 500,
          momentumScore: 20,
          band: 'low',
          relativeToMedian: 0.1,
          baselineKind: 'query',
          publishedAt: null,
          sampleConfidence: 'low',
          query: 'Uranus',
          retrievedAt: iso,
          url: 'https://www.youtube.com/watch?v=rd_12345678',
        },
      ],
    },
    pythonScout: {
      status: 'ok',
      topic: 'Uranus',
      ok: true,
      retrievedAt: iso,
      fromCache: false,
      totalAvailable: 0,
      includedCount: 0,
      omittedCount: 0,
      warnings: [],
      records: [],
    },
    channelAnalyzer: {
      status: 'ok',
      targetIds: ['UCastrum'],
      retrievedAt: iso,
      fromCache: false,
      totalAvailable: 1,
      includedCount: 1,
      omittedCount: 0,
      errors: [],
      channels: [legacyChannel],
    },
  };

  const pre = synthesizeFourEngineBrain({
    topic: 'Why Uranus Is Knocked Sideways',
    brief: 'Voyager 2 solar wind storm mystery',
    snapshot: snap,
  });
  const chMetric = pre.engineMetrics.channelAnalyzer;
  const radMetric = pre.engineMetrics.opportunityRadar;
  assert.equal(chMetric.noiseRatePct, 0);
  assert.equal(radMetric.noiseRatePct, 100);
  assert.ok(chMetric.avgCoherence > radMetric.avgCoherence);
});

void test('humanizer avoids false-positive tragic laughter on "dead system" and recognizes Markdown TOP/BOTTOM layout', () => {
  const sample = [
    'Textbooks called Uranus a dead system. It looked like a frozen wall.',
    '',
    "[laughter] Honestly, that's terrible travel luck. Voyager showed up during a freak storm.",
  ].join('\n');
  const report = auditEnglishScriptForHumanAndTts(sample);
  assert.equal(
    report.findings.some((f) => f.id === 'laughter-in-serious-context'),
    false,
  );

  const cosy = [
    '# COSYVOICE 3 PRODUCTION SCRIPT',
    '## TOP: PACKAGING WINNER',
    '- **Winning Title (45 chars):** We Judged Uranus Off One Bad Weather Day',
    '- **Thumbnail Concept (2D):** Sideways blue Uranus vs solar blast — "WRONG DAY?"',
    '## BODY',
    '[00:00–00:25] | Section: Hook | Code: [COSYVOICE C] | Speaker: Mohsen | Speed: 1.00x',
    `Instruction: ${getCosyVoiceInstruction('C').enInstruction}`,
    'Text to synthesize: Uranus spins nearly flat on its side.',
    '## BOTTOM: YOUTUBE SEO',
    '- **Description (200–250 words):**',
    'We judged Uranus off one five-hour Voyager 2 flyby.',
    '00:00 Hook',
    '- **Tags (5):** Uranus, Voyager 2, JWST, space, astronomy',
    '- **Hashtags (4):** #Uranus #Space #Voyager2 #JWST',
  ].join('\n');
  const consistency = validateTwoFileNarrationConsistency(
    cosy,
    'Uranus spins nearly flat on its side.',
  );
  assert.equal(consistency.ok, true);
  assert.equal(
    consistency.issues.some((i) => i.id === 'missing-top-or-bottom-layout'),
    false,
  );
});

void test('V2.1 and CosyVoice v4 subtle consistency fixes hold across storage, prompts, Stage D audit, and voice presets', () => {
  // 1. Legacy persisted 'entertainment' tone migrates cleanly to 'casual' without corrupting search section
  const hydrated = hydrateResearchSections({
    search: JSON.stringify({
      searchHistory: [],
      savedSearches: [],
      lastSearch: null,
      projectStudioPrefsByProject: {
        proj_legacy: {
          tone: 'entertainment',
          mode: 'long',
          updatedAt: 123456,
        },
      },
    }),
  });
  assert.equal(hydrated.corruptSections.includes('search'), false);
  assert.equal(hydrated.state.projectStudioPrefsByProject.proj_legacy?.tone, 'casual');

  // 2. Consistent ~152 wpm across both Long and Short prompt options
  for (const opt of [...LONG_LENGTH_OPTIONS, ...SHORT_LENGTH_OPTIONS]) {
    assert.match(opt.targetWords, /~152 wpm/);
  }

  // 3. No external competitor names inside Voice Card preset labels
  for (const preset of VOICE_CARD_PRESETS) {
    assert.doesNotMatch(preset.labelFa, /Veritasium|Kurzgesagt|Astrum|LEMMiNO|Cleo Abram/i);
  }

  // 4. Long prompt & Persian follow-up audit match 22-word threshold, AI music disclosure, optional chapters, and zero joke quota
  const longBuilt = buildProjectPrompt({
    project: {
      id: 'proj_sync_check',
      name: 'Why Uranus Is Knocked Sideways',
      description: 'Voyager 2 flyby mystery',
      createdAt: 1,
      updatedAt: 1,
      storyIds: [],
      videoIds: [],
    },
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    tone: 'casual',
  });
  assert.doesNotMatch(longBuilt.prompt, /24–36 word sentences/);
  assert.match(longBuilt.prompt, /15–22 word sentences/);
  assert.match(longBuilt.prompt, /prominent AI-generated music/);
  assert.match(longBuilt.prompt, /optional `00:00` chapters when helpful for navigation/i);
  assert.match(longBuilt.persianAuditPrompt, /۲۲ کلمه/);
  assert.match(
    longBuilt.persianAuditPrompt,
    /بدون سهمیه اجباری شوخی و ممنوعیت طنز در موضوعات تراژیک/,
  );

  // 5. CosyVoice export clearly distinguishes pre-verified vs GGUF/C++ test-required tokens + AI music disclosure
  const cosyExport = buildCosyVoiceExportText();
  assert.match(cosyExport, /Tokenizer tags requiring local GGUF\/C\+\+ test BEFORE production/);
  assert.match(cosyExport, /prominent AI-generated music/);

  // 6. Stage D script audit package matches ~152 wpm, 15-22w cadence, zero joke quota, AI music disclosure, and GGUF test note
  const stageD = buildScriptAuditRequestPackage({
    projectId: 'proj_sync_check',
    topic: 'Why Uranus Is Knocked Sideways',
    scriptText: 'Voyager 2 flew past Uranus during a solar storm.',
    prefs: {
      mode: 'short',
      shortLength: '30-45s',
      updatedAt: 1,
    },
  });
  assert.match(stageD.promptText, /~152 wpm/);
  assert.doesNotMatch(stageD.promptText, /24–36 word explanations/);
  assert.match(stageD.promptText, /NO fixed joke quota/);
  assert.match(stageD.promptText, /prominent AI-generated music/);
  assert.match(stageD.promptText, /local GGUF\/C\+\+ test BEFORE production/);
});
