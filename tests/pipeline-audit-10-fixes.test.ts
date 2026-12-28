import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  COSYVOICE_INSTRUCTIONS,
  selectContextCosyVoiceCodes,
} from '../lib/scout/channel-blueprint';
import {
  computeProjectFingerprint,
  computeProjectFingerprintFromPrefs,
} from '../lib/scout/external-research-package';
import {
  collectSnapshotUrls,
  formatFourEngineSnapshotForPrompt,
} from '../lib/scout/four-engine-research';
import {
  auditEnglishScriptForHumanAndTts,
  validateTwoFileNarrationConsistency,
} from '../lib/scout/humanizer-audit';
import { buildProjectPrompt } from '../lib/scout/project-prompt';
import { evaluateEpistemicHealth } from '../lib/scout/research-brain-agent';
import { classifyScientificWebSource } from '../lib/scout/research-quality-helpers';
import type {
  ExternalResearchSession,
  ExternalWebSource,
  FourEngineResearchSnapshot,
} from '../lib/scout/research-types';

const NOW = Date.parse('2026-12-26T12:00:00Z');
const NOW_ISO = new Date(NOW).toISOString();
const PERSIAN_RE = /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

function makeSampleSnapshot(): FourEngineResearchSnapshot {
  return {
    collectedAt: NOW_ISO,
    freshness: 'live',
    youtubeSearch: {
      status: 'ok',
      query: 'HD 189733b',
      retrievedAt: NOW_ISO,
      fromCache: false,
      totalAvailable: 2,
      includedCount: 2,
      omittedCount: 0,
      records: [
        {
          videoId: 'goodVid0001',
          title: 'How Astronomers Measured Winds on HD 189733b',
          url: 'https://www.youtube.com/watch?v=goodVid0001',
          channel: 'Space Evidence Lab',
          channelId: 'UCgoodchannel0000000001',
          views: 420_000,
          likes: 18_000,
          comments: 1_200,
          subscribers: 120_000,
          publishedAt: '2026-08-01',
          duration: '11:20',
          relevanceRank: 1,
          query: 'HD 189733b',
          retrievedAt: NOW_ISO,
        },
        {
          videoId: 'noiseVid999',
          title: 'Top 10 Scary Space Songs Compilation',
          url: 'https://www.youtube.com/watch?v=noiseVid999',
          channel: 'Music Noise',
          channelId: 'UCbadchannel00000000002',
          views: 90_000,
          likes: 1_200,
          comments: 100,
          subscribers: 300_000,
          publishedAt: '2026-07-10',
          duration: '45:00',
          relevanceRank: 2,
          query: 'HD 189733b',
          retrievedAt: NOW_ISO,
        },
      ],
    },
    opportunityRadar: {
      status: 'ok',
      query: 'HD 189733b',
      methodology: 'views_per_sub_and_momentum',
      medianViews: 100_000,
      medianViewsPerDay: 500,
      marketSignal: 'rising_interest',
      retrievedAt: NOW_ISO,
      fromCache: false,
      totalAvailable: 2,
      includedCount: 2,
      omittedCount: 0,
      records: [
        {
          videoId: 'goodVid0001',
          title: 'How Astronomers Measured Winds on HD 189733b',
          url: 'https://www.youtube.com/watch?v=goodVid0001',
          channel: 'Space Evidence Lab',
          channelId: 'UCgoodchannel0000000001',
          views: 420_000,
          subscribers: 120_000,
          viewsPerSub: 3.5,
          viewsPerDay: 2_800,
          momentumScore: 81,
          band: 'breakout',
          relativeToMedian: null,
          baselineKind: 'channel',
          publishedAt: '2026-08-01',
          sampleConfidence: 'medium',
          query: 'HD 189733b',
          retrievedAt: NOW_ISO,
        },
        {
          videoId: 'noiseVid999',
          title: 'Top 10 Scary Space Songs Compilation',
          url: 'https://www.youtube.com/watch?v=noiseVid999',
          channel: 'Music Noise',
          channelId: 'UCbadchannel00000000002',
          views: 90_000,
          subscribers: 300_000,
          viewsPerSub: 0.3,
          viewsPerDay: 400,
          momentumScore: 12,
          band: 'baseline',
          relativeToMedian: 0.9,
          baselineKind: 'query',
          publishedAt: '2026-07-10',
          sampleConfidence: 'medium',
          query: 'HD 189733b',
          retrievedAt: NOW_ISO,
        },
      ],
    },
    pythonScout: {
      status: 'ok',
      topic: 'HD 189733b',
      ok: true,
      retrievedAt: NOW_ISO,
      fromCache: false,
      totalAvailable: 2,
      includedCount: 2,
      omittedCount: 0,
      warnings: [],
      records: [
        {
          'Video ID': 'goodVid0001',
          Title: 'How Astronomers Measured Winds on HD 189733b',
          Channel: 'Space Evidence Lab',
          Views: '420000',
          URL: 'https://www.youtube.com/watch?v=goodVid0001',
        },
        {
          'Video ID': 'noiseVid999',
          Title: 'Top 10 Scary Space Songs Compilation',
          Channel: 'Music Noise',
          Views: '90000',
          URL: 'https://www.youtube.com/watch?v=noiseVid999',
        },
      ],
    },
    channelAnalyzer: {
      status: 'ok',
      targetIds: ['UCgoodchannel0000000001'],
      retrievedAt: NOW_ISO,
      fromCache: false,
      totalAvailable: 1,
      includedCount: 1,
      omittedCount: 0,
      errors: [],
      channels: [
        {
          channelId: 'UCgoodchannel0000000001',
          title: 'Space Evidence Lab',
          subscriberCount: 120_000,
          medianViews: 85_000,
          meanViews: 140_000,
          uploadsPerMonth: 2,
          sampleSize: 15,
          sampleConfidence: 'medium',
          winningTitleWords: ['measured', 'winds', 'glass'],
          titlePatterns: ['How Astronomers Measured X'],
          topOutliers: [
            {
              videoId: 'goodVid0001',
              title: 'How Astronomers Measured Winds on HD 189733b',
              url: 'https://www.youtube.com/watch?v=goodVid0001',
              views: 420_000,
              likes: 18_000,
              comments: 1_200,
              viewsPerDay: 2_800,
              outlierScore: 4.9,
              peerOutlierScore: 3.1,
              momentumScore: 81,
              band: 'breakout',
              publishedAt: '2026-08-01',
            },
          ],
          retrievedAt: NOW_ISO,
        },
      ],
    },
    videoIntelligence: {
      status: 'ok',
      errors: [],
      records: [
        {
          videoId: 'goodVid0001',
          title: 'How Astronomers Measured Winds on HD 189733b',
          url: 'https://www.youtube.com/watch?v=goodVid0001',
          channel: 'Space Evidence Lab',
          description: 'How spectroscopy reveals winds on HD 189733b.',
          transcriptSource: 'captions',
          openingHook: 'This blue planet is not an ocean world.',
          transcriptExcerpt: 'This blue planet is not an ocean world.',
          wordCount: 1_450,
          chapters: [{ timestamp: '00:00', title: 'Blue mirage' }],
          topComments: ['Wait how do we measure wind speed from light?'],
          retrievedAt: NOW_ISO,
          fromCache: false,
        },
        {
          videoId: 'noiseVid999',
          title: 'Top 10 Scary Space Songs Compilation',
          url: 'https://www.youtube.com/watch?v=noiseVid999',
          channel: 'Music Noise',
          description: 'Ambient space drone music.',
          transcriptSource: 'none',
          openingHook: 'Relax with ambient drone noises.',
          transcriptExcerpt: null,
          wordCount: 0,
          chapters: [],
          topComments: [],
          retrievedAt: NOW_ISO,
          fromCache: false,
        },
      ],
    },
  };
}

function makeSession(overrides: Partial<ExternalResearchSession> = {}): ExternalResearchSession {
  const snap = overrides.researchSnapshot ?? makeSampleSnapshot();
  return {
    topic: 'HD 189733b',
    workflowState: 'ready_for_prompt',
    resolvedPillar: 'worlds_beyond_earth',
    resolvedNarrativeMode: 'investigation',
    selectedCosyCodes: ['B', 'A', 'D', 'F', 'P'],
    roundsCompleted: 1,
    sufficiencyMet: true,
    sufficiencyStatus: 'sufficient',
    sufficiencyReason: 'Complete fixture',
    projectFingerprint: 'fp_test_hd189733b',
    plan: {
      source: 'local_default',
      rationaleFa: 'بررسی جو HD 189733b',
      youtubeSearch: {
        query: 'HD 189733b',
        order: 'relevance',
        duration: 'any',
        days: 365,
        count: 10,
        language: 'en',
        region: 'US',
      },
      opportunityRadar: {
        query: 'HD 189733b',
        order: 'relevance',
        duration: 'any',
        days: 365,
        count: 10,
        language: 'en',
        region: 'US',
      },
      pythonScout: {
        enabled: true,
        topic: 'HD 189733b',
        since: 'year',
        length: 'any',
        sort: 'breakout',
        maxResults: 10,
      },
      channelAnalyzerTargets: ['UCgoodchannel0000000001'],
      externalWebResearchQueries: ['HD 189733b JWST H2S Nature 2024'],
    },
    audit: {
      webFindings: [],
      acceptedVideos: [
        {
          tab: 'youtubeSearch',
          videoId: 'goodVid0001',
          title: 'How Astronomers Measured Winds on HD 189733b',
          channel: 'Space Evidence Lab',
          url: 'https://www.youtube.com/watch?v=goodVid0001',
          views: '420000',
          reason: 'Direct measurement focus',
        },
      ],
      acceptedChannels: [],
      rejectedItems: [
        {
          tab: 'youtubeSearch',
          label: 'Top 10 Scary Space Songs Compilation',
          idOrHandle: 'noiseVid999',
          recordId: 'noiseVid999',
          reason: 'Off-topic ambient music video',
        },
      ],
      qualityPassed: true,
      completenessNoteFa: 'کافی برای نگارش',
      refinementNeeded: false,
      scienceGaps: ['نیاز به بررسی دقیق‌تر خطای دمای جو'],
      productionResearchNeeds: ['یافتن تصویر رسمی ناسا با لایسنس واضح'],
      missingRequirements: [],
      gapProgress: [],
    },
    researchSnapshot: snap,
    externalSources: [],
    searchQueries: ['HD 189733b'],
    counts: {
      youtubeRaw: 2,
      youtubeAccepted: 1,
      radarRaw: 2,
      radarAccepted: 0,
      pythonRaw: 2,
      pythonAccepted: 0,
      channelsRaw: 1,
      channelsAccepted: 0,
      webSources: 0,
      externalSourcesAccepted: 0,
      invalidRefsRejected: 0,
      localRuns: 4,
      cachedRuns: 0,
      failedRuns: 0,
    },
    warnings: ['یوتیوب جستجو: سهمیه API محدود بود و برخی نتایج کنار گذاشته شدند.'],
    limitations: ['محدودیت داده: زیرنویس تمام ویدئوها در دسترس نبود.'],
    completedAt: NOW_ISO,
    ...overrides,
  };
}

void test('Bug 1 — epistemic tags inside BOTTOM Compact Production Card pass while tags inside spoken text fail', () => {
  const insB = COSYVOICE_INSTRUCTIONS.find((e) => e.code === 'B')?.enInstruction ?? '';
  assert.ok(insB.length > 40);
  const spoken =
    'A bright blue world orbits close to its star. Astronomers tracked its sodium haze with high-resolution spectra. What happens next depends on wind speed.';
  const validCosy = [
    'TOP: Packaging Summary',
    'Title: Why HD 189733b Is Blue Without Oceans',
    'Thumbnail: Blue exoplanet sliced by sideways wind streaks | Text: NOT WATER',
    '',
    '[00:00–00:25] | Section: Hook | Code: [COSYVOICE B] | Speaker: Mohsen | Speed: 1.00x',
    `Instruction: ${insB}`,
    `Text to synthesize: ${spoken}`,
    '',
    'BOTTOM: Compact Production Card',
    'Description: How Hubble and JWST measured winds and atmosphere on HD 189733b.',
    '00:00 Blue Mirage',
    'AI Disclosure: NO (stylized 2D animation + creator voice clone)',
    "Evidence Labels: [OBSERVED IMAGE] [MEASURED DATA] [MODEL / SIMULATION] [ARTIST'S CONCEPT]",
    'ESA/Webb: CC BY 4.0 credit checked',
    'Asset Log: Hubble spectra plot',
  ].join('\n');

  const okRes = validateTwoFileNarrationConsistency(validCosy, spoken);
  assert.equal(okRes.ok, true, okRes.issues.map((i) => `${i.id}: ${i.detailFa}`).join(' | '));
  assert.equal(
    okRes.issues.some((i) => i.id === 'forbidden-cosy-inline-tag'),
    false,
  );

  const badCosy = [
    '[00:00–00:25] | Section: Hook | Code: [COSYVOICE B] | Speaker: Mohsen | Speed: 1.00x',
    `Instruction: ${insB}`,
    `Text to synthesize: ${spoken} [MODEL / SIMULATION]`,
  ].join('\n');
  const badRes = validateTwoFileNarrationConsistency(badCosy, spoken);
  assert.equal(badRes.ok, false);
  assert.ok(
    badRes.issues.some((i) => i.id === 'forbidden-cosy-inline-tag' && i.severity === 'critical'),
  );
});

void test('Bugs 2, 3 & 8 — rejected videos/URLs excluded from allowlist, Local Verified URLs, and A–D tables with zero Persian leak', () => {
  const snap = makeSampleSnapshot();
  const excludedIds = new Set(['noiseVid999']);
  const acceptedIds = new Set(['goodVid0001']);

  const urls = collectSnapshotUrls(snap, {
    excludeVideoIds: excludedIds,
    acceptedVideoIds: acceptedIds,
  });
  assert.ok(urls.some((u) => u.includes('goodVid0001')));
  assert.equal(
    urls.some((u) => u.includes('noiseVid999')),
    false,
  );

  const formatted = formatFourEngineSnapshotForPrompt(snap, {
    compactForScriptPrompt: true,
    acceptedVideoIds: acceptedIds,
    rejectedVideoIds: excludedIds,
  }).join('\n');
  assert.ok(formatted.includes('goodVid0001'));
  assert.equal(formatted.includes('noiseVid999'), false);
  assert.equal(formatted.includes('Top 10 Scary Space Songs Compilation'), false);

  const built = buildProjectPrompt({
    project: {
      id: 'p-hd',
      name: 'HD 189733b',
      description:
        'Explore why this deep-blue exoplanet rains sideways silicate glass, how Hubble and JWST measured its atmosphere, and what models still cannot resolve about its wild storm systems across day and night hemispheres.',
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
    tone: 'casual',
    researchSession: makeSession({ researchSnapshot: snap }),
    capturedAt: NOW,
  });

  const localSection = built.prompt.split('#### G. Reference URL Registry')[1] ?? '';
  assert.equal(localSection.includes('noiseVid999'), false);
  const allowSection = built.prompt.split('### Verified URL Allowlist')[1]?.split('\n\n')[0] ?? '';
  assert.equal(allowSection.includes('noiseVid999'), false);
  const enginesSection =
    built.prompt
      .split('### Four-Engine Internal Research Snapshot')[1]
      ?.split('#### E. External Web Sources')[0] ?? '';
  assert.equal(enginesSection.includes('noiseVid999'), false);

  assert.equal(PERSIAN_RE.test(built.prompt), false);
});

void test('Bug 7 — unified scientific source classification for arXiv+journal DOI vs preprint vs institutional news', () => {
  const publishedArxiv = classifyScientificWebSource({
    url: 'https://arxiv.org/abs/2407.01234',
    doi: '10.1038/s41586-024-07760-y',
    isPreprint: false,
    peerReviewed: true,
    sourceType: 'peer_reviewed',
  });
  assert.equal(publishedArxiv.isPreprint, false);
  assert.equal(publishedArxiv.peerReviewed, true);

  const plainArxiv = classifyScientificWebSource({
    url: 'https://arxiv.org/abs/2407.99999',
    doi: '10.48550/arXiv.2407.99999',
    isPreprint: false,
    peerReviewed: true,
  });
  assert.equal(plainArxiv.isPreprint, true);
  assert.equal(plainArxiv.peerReviewed, false);

  const esaNews = classifyScientificWebSource({
    url: 'https://esahubble.org/news/heic2409/',
    peerReviewed: true,
    sourceType: 'peer_reviewed',
  });
  assert.equal(esaNews.peerReviewed, false);
  assert.equal(esaNews.normalizedSourceType, 'institutional');

  const externalSources: ExternalWebSource[] = [
    {
      title: 'HD 189733b H2S Discovery',
      url: 'https://arxiv.org/abs/2407.01234',
      doi: '10.1038/s41586-024-07760-y',
      isPreprint: false,
      peerReviewed: true,
      sourceType: 'peer_reviewed',
    },
    {
      title: 'Unpublished Preprint Note',
      url: 'https://arxiv.org/abs/2407.99999',
      doi: '10.48550/arXiv.2407.99999',
      isPreprint: false,
      peerReviewed: true,
      sourceType: 'peer_reviewed',
    },
    {
      title: 'ESA/Hubble Press Release',
      url: 'https://esahubble.org/news/heic2409/',
      peerReviewed: true,
      sourceType: 'peer_reviewed',
    },
  ];
  const health = evaluateEpistemicHealth(makeSession({ externalSources }));
  assert.equal(health.peerReviewedCount, 1);
  assert.equal(health.preprintCount, 1);
});

void test('Bug 9 — zero #undefined and zero (n/a) in four-engine snapshot output', () => {
  const formatted = formatFourEngineSnapshotForPrompt(makeSampleSnapshot(), {
    compactForScriptPrompt: true,
  }).join('\n');
  assert.equal(formatted.includes('#undefined'), false);
  assert.equal(formatted.includes('(n/a)'), false);
});

void test('Bug 6 — EPISODE ANCHOR never cuts mid-word before ellipsis', () => {
  const longBrief =
    'Astronomers studied sideways silicate glass rain driven by supersonic equatorial winds across an ultrahot gas giant atmosphere orbiting extraordinarily close to its orange dwarf star while comparing transit spectra against three-dimensional circulation simulations over multiple orbital phases.';
  const built = buildProjectPrompt({
    project: {
      id: 'p-trunc',
      name: 'HD 189733b',
      description: `${longBrief} ${longBrief}`,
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
    tone: 'casual',
    capturedAt: NOW,
  });
  const briefLine =
    built.prompt.split('\n').find((l) => l.startsWith('- **Creator Brief:**')) ?? '';
  assert.ok(briefLine.endsWith('...'));
  const beforeDots = briefLine.replace('- **Creator Brief:** ', '').replace(/\.\.\.$/, '');
  const lastWord = beforeDots.trim().split(/\s+/).pop() ?? '';
  assert.ok(
    longBrief.includes(` ${lastWord} `) ||
      longBrief.endsWith(`${lastWord}.`) ||
      longBrief.startsWith(`${lastWord} `),
    `Truncated word "${lastWord}" must be a complete word`,
  );
});

void test('Bugs 4 & 5 — casual fallback stays consistent and long CosyVoice arc guarantees Hook, Discovery, and Ending', () => {
  const codes = selectContextCosyVoiceCodes({
    tone: 'casual',
    pillar: 'worlds_beyond_earth',
    narrativeMode: 'investigation',
    mode: 'long',
  });
  assert.ok(codes.includes('B') || codes.includes('C'));
  assert.ok(codes.includes('F'));
  assert.ok(codes.includes('P') || codes.includes('Q'));

  const fpUndef = computeProjectFingerprint({
    projectId: 'p-fp',
    topic: 'HD 189733b',
    brief: 'Test',
    tone: undefined,
    mode: 'long',
  });
  const fpCasual = computeProjectFingerprint({
    projectId: 'p-fp',
    topic: 'HD 189733b',
    brief: 'Test',
    tone: 'casual',
    mode: 'long',
  });
  assert.equal(fpUndef, fpCasual);

  const fpPrefUndef = computeProjectFingerprintFromPrefs({
    projectId: 'p-fp',
    topic: 'HD 189733b',
    prefs: { updatedAt: NOW },
  });
  const fpPrefCasual = computeProjectFingerprintFromPrefs({
    projectId: 'p-fp',
    topic: 'HD 189733b',
    prefs: { tone: 'casual', updatedAt: NOW },
  });
  assert.equal(fpPrefUndef, fpPrefCasual);
});

function buildRepeatedWords(count: number): string {
  return Array.from({ length: count }, (_, idx) => (idx % 12 === 11 ? 'planet.' : 'blue')).join(
    ' ',
  );
}

void test('Bug 10 — auditEnglishScriptForHumanAndTts flags 979w script against 8-10m and passes 1,350w script', () => {
  const shortReport = auditEnglishScriptForHumanAndTts(buildRepeatedWords(979), {
    expectedLength: '8-10m',
  });
  const shortFinding = shortReport.findings.find((f) => f.id === 'target-word-count-out-of-range');
  assert.ok(shortFinding);
  assert.ok(shortFinding.severity === 'warning' || shortFinding.severity === 'critical');

  const onTargetReport = auditEnglishScriptForHumanAndTts(buildRepeatedWords(1350), {
    expectedLength: '8-10m',
  });
  const onTargetFinding = onTargetReport.findings.find(
    (f) => f.id === 'target-word-count-out-of-range',
  );
  assert.equal(onTargetFinding, undefined);
});

void test('Prompt rebalancing — V2.1 narrative arc present (no synthetic 70/20/10 quota) and all 17 CosyVoice A–Q match master v4.0 verbatim', () => {
  const built = buildProjectPrompt({
    project: {
      id: 'p-bal',
      name: 'HD 189733b',
      description: 'Silicate glass rain exoplanet.',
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
    tone: 'casual',
    capturedAt: NOW,
  });
  assert.ok(
    built.prompt.includes('Wonder → Question → Evidence → Discovery/Explanation → Understanding'),
    'V2.1 narrative arc from the attached roadmap must be injected',
  );
  assert.equal(
    built.prompt.includes('70 / 20 / 10') || built.prompt.includes('70/20/10'),
    false,
    'Numeric 70/20/10 quota does not exist in the attached V2.1 roadmap and must not be injected',
  );

  const masterPath = path.join(
    process.cwd(),
    'public/assets/aistudio/CosyVoice3_Channel_Voice_Prompt_Master_FA_v4_5b7ef3b8.txt',
  );
  const masterLines = fs.readFileSync(masterPath, 'utf8').replace(/\r\n/g, '\n').split('\n');
  assert.equal(COSYVOICE_INSTRUCTIONS.length, 17);
  for (const entry of COSYVOICE_INSTRUCTIONS) {
    const idx = masterLines.findIndex((line) => line.startsWith(`${entry.code}. `));
    assert.ok(idx >= 0, `Missing code ${entry.code} in master v4.0 file`);
    assert.equal(entry.enInstruction, masterLines[idx + 1]);
  }
});
