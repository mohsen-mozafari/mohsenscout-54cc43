import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CHANNEL_IDENTITY,
  SHARED_SCRIPT_RULES,
  detectNarrativeMode,
  getCosyVoiceInstruction,
  selectContextCosyVoiceCodes,
} from '../lib/scout/channel-blueprint';
import {
  auditEnglishScriptForHumanAndTts,
  validateTwoFileNarrationConsistency,
} from '../lib/scout/humanizer-audit';
import { buildProjectPrompt } from '../lib/scout/project-prompt';
import { synthesizeFourEngineBrain } from '../lib/scout/research-brain';
import {
  extractVideoIdFromPythonRow,
  isLikelyShortsFarmOrOffTopicCandidate,
  validateAndDisambiguateQuery,
} from '../lib/scout/research-quality-helpers';
import type {
  ChannelAnalyzerEngineRecord,
  FourEngineResearchSnapshot,
} from '../lib/scout/research-types';

void test('visual identity palette and entertainment-first defaults are embedded', () => {
  assert.match(CHANNEL_IDENTITY.visualIdentity2DPalette, /#101B3C/);
  assert.match(CHANNEL_IDENTITY.visualIdentity2DPalette, /#1050CC/);
  assert.match(CHANNEL_IDENTITY.visualIdentity2DPalette, /#00D9FF/);
  assert.match(CHANNEL_IDENTITY.visualIdentity2DPalette, /#9857FF/);
  assert.match(CHANNEL_IDENTITY.visualIdentity2DPalette, /#45E0B0/);
  assert.match(CHANNEL_IDENTITY.visualIdentity2DPalette, /#FF3B1D/);
  assert.match(CHANNEL_IDENTITY.visualIdentity2DPalette, /#FFD43B/);
  assert.match(CHANNEL_IDENTITY.visualIdentity2DPalette, /Kurzgesagt/i);
  assert.equal(SHARED_SCRIPT_RULES.defaultSpeakerWpm, 152);
  assert.equal(SHARED_SCRIPT_RULES.maxTricolonsPerScript, 3);

  const codes = selectContextCosyVoiceCodes({
    tone: 'entertainment',
    pillar: 'worlds_beyond_earth',
    narrativeMode: 'investigation',
    mode: 'long',
  });
  assert.ok(codes.includes('C'));
  assert.ok(codes.includes('I'));
  assert.ok(codes.includes('J'));

  const mode = detectNarrativeMode(
    'Why Uranus Is Knocked Sideways — Voyager 2 Flyby Storm Mystery',
    'worlds_beyond_earth',
  );
  assert.equal(mode, 'investigation');

  const built = buildProjectPrompt({
    project: {
      id: 'proj_ent_1',
      name: 'Why Uranus Is Knocked Sideways',
      description: 'Voyager 2 hit a freak 4% solar wind storm.',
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
    tone: 'entertainment',
  });
  assert.match(built.prompt, /#101B3C/);
  assert.match(built.prompt, /0–30s Escalation Rule/);
  assert.match(built.prompt, /Episode Voice Priority/);
  assert.match(built.prompt, /152 WPM/);
  assert.match(built.prompt, /Compact Production Card/);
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
