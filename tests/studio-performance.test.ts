import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { buildFourEngineSnapshot } from '../lib/scout/four-engine-research';
import { analyzeOpportunityVideos } from '../lib/scout/opportunity';
import { verifyPromptGenerationAuthorization } from '../lib/scout/pipeline-guard';
import { buildProjectPrompt } from '../lib/scout/project-prompt';
import { splitPromptIntoRenderChunks } from '../lib/scout/prompt-studio';
import { synthesizeFourEngineBrain } from '../lib/scout/research-brain';
import type {
  EngineExecutionPlan,
  ExternalResearchSession,
  FourEngineResearchSnapshot,
} from '../lib/scout/research-types';
import type { ResearchProject } from '../lib/scout/research-utils';
import type { Video } from '../lib/scout/youtube';

function makeVideo(id: string, title: string, channel = 'CosmicLab', views = 180_000): Video {
  return {
    id,
    title,
    description: `${title} astrophysical telemetry and spectroscopy breakdown`,
    channel,
    channelId: 'UCCOSMICLAB000000000001',
    image: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    date: '2026-10-15T00:00:00Z',
    duration: '14:20',
    stats: [
      { label: 'views', count: String(views) },
      { label: 'likes', count: String(Math.round(views * 0.045)) },
      { label: 'comments', count: String(Math.round(views * 0.004)) },
    ],
  };
}

function makePlan(fp: string): EngineExecutionPlan {
  return {
    rationaleFa: 'تست کارایی استودیو',
    source: 'external_ai_validated',
    approvedRequestId: 'perf_plan_1',
    approvedFingerprint: fp,
    approvedResearchFingerprint: fp,
    youtubeSearch: {
      query: 'K2-18b JWST DMS biosignature',
      order: 'relevance',
      duration: 'medium',
      days: 365,
      count: 10,
      language: 'en',
      region: '',
      definition: 'any',
      caption: 'any',
      eventType: 'any',
    },
    opportunityRadar: {
      query: 'K2-18b atmosphere spectroscopy',
      order: 'viewCount',
      duration: 'any',
      days: 365,
      count: 10,
      language: 'en',
      region: '',
    },
    pythonScout: {
      enabled: false,
      topic: 'K2-18b biosignature',
      since: 'year',
      length: 'any',
      sort: 'breakout',
      maxResults: 10,
    },
    channelAnalyzerTargets: ['@cosmiclab'],
    videoIntelEnabled: false,
    videoIntelMaxVideos: 0,
    externalWebResearchQueries: [],
    warnings: [],
  };
}

function makeSnapshot(): FourEngineResearchSnapshot {
  const videos = [
    makeVideo('vid_perf_1', 'JWST Spectrum of K2-18b Explained', 'CosmicLab', 240_000),
    makeVideo('vid_perf_2', 'Did Webb Really Find Life on K2-18b?', 'AstroDeep', 190_000),
  ];
  return buildFourEngineSnapshot({
    collectedAt: '2026-10-15T00:00:00Z',
    youtubeQuery: 'K2-18b JWST DMS biosignature',
    youtubeVideos: videos,
    radarQuery: 'K2-18b atmosphere spectroscopy',
    radarAnalysis: analyzeOpportunityVideos(videos),
    pythonResponse: null,
    channelAnalyses: [],
  });
}

function makeResearchSession(
  fp: string,
  snap: FourEngineResearchSnapshot,
): ExternalResearchSession {
  return {
    topic: 'K2-18b Biosignature Spectra',
    completedAt: '2026-10-15T00:00:00Z',
    roundsCompleted: 2,
    workflowState: 'ready_for_prompt',
    resolvedPillar: 'worlds_beyond_earth',
    resolvedNarrativeMode: 'investigation',
    selectedCosyCodes: ['A', 'B', 'G'],
    sufficiencyMet: true,
    sufficiencyStatus: 'sufficient',
    sufficiencyReason: 'Ready',
    projectFingerprint: fp,
    researchFingerprint: fp,
    plan: makePlan(fp),
    counts: {
      youtubeRaw: 2,
      youtubeAccepted: 2,
      radarRaw: 2,
      radarAccepted: 2,
      pythonRaw: 0,
      pythonAccepted: 0,
      channelsRaw: 1,
      channelsAccepted: 1,
      webSources: 1,
      externalSourcesAccepted: 1,
      invalidRefsRejected: 0,
      localRuns: 1,
      cachedRuns: 0,
      failedRuns: 0,
    },
    audit: {
      qualityPassed: true,
      refinementNeeded: false,
      completenessNoteFa: 'کامل است',
      engineCoverage: [],
      acceptedVideos: [
        {
          videoId: 'vid_perf_1',
          title: 'JWST Spectrum of K2-18b Explained',
          channel: 'CosmicLab',
          tab: 'youtubeSearch',
          reason: 'Direct spectrum walkthrough',
          url: 'https://www.youtube.com/watch?v=vid_perf_1',
        },
      ],
      rejectedItems: [],
      acceptedChannels: [],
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
          title: 'arXiv 2309.05566',
          sourceName: 'arXiv',
          url: 'https://arxiv.org/abs/2309.05566',
          publishedOrYear: '2023',
          keyFact: 'DMS signal at ~3 sigma remains contested under alternative CO2 retrievals.',
          epistemicStatus: 'hypothesis',
          verificationStatus: 'ai_reported_unverified',
        },
      ],
    },
    externalSources: [
      {
        title: 'arXiv 2309.05566',
        url: 'https://arxiv.org/abs/2309.05566',
        snippet: 'Contested 3-sigma DMS band',
      },
    ],
    searchQueries: ['K2-18b DMS JWST'],
    researchSnapshot: snap,
  };
}

void test('splitPromptIntoRenderChunks preserves exact lossless content across 50KB English & Persian prompts', () => {
  assert.deepEqual(splitPromptIntoRenderChunks(''), []);

  const paragraphs: string[] = [];
  for (let i = 0; i < 280; i++) {
    if (i % 5 === 0) {
      paragraphs.push(
        `بخش ${i + 1}: بررسی داده‌های طیف‌سنجی جیمز وب و مقایسه عدم قطعیت متان و دی‌متیل سولفید در سیاره K2-18b.`,
      );
    } else {
      paragraphs.push(
        `Paragraph ${i + 1}: We compare MIRI LRS and NIRSpec G395H transit residuals at 1.2 sigma while avoiding overclaiming unconfirmed biological detection.\nFollow-up line for block ${i + 1}.`,
      );
    }
  }
  const bigPrompt = paragraphs.join('\n\n');
  assert.ok(bigPrompt.length > 35_000);

  const chunks = splitPromptIntoRenderChunks(bigPrompt, 1600);
  assert.ok(chunks.length >= 15, `expected >= 15 chunks, got ${chunks.length}`);
  assert.equal(chunks.join('\n'), bigPrompt);
  for (let i = 0; i < chunks.length - 1; i++) {
    assert.ok(
      chunks[i].length <= 2600,
      `chunk ${i} should stay near target budget (got ${chunks[i].length})`,
    );
  }
});

void test('synthesizeFourEngineBrain WeakMap cache returns identical report on cache hit and recomputes when inputs change', () => {
  const snap = makeSnapshot();
  const first = synthesizeFourEngineBrain({
    snapshot: snap,
    topic: 'K2-18b Biosignature Spectra',
    brief: 'Trace NIRISS/NIRSpec transmittance uncertainties',
  });
  const second = synthesizeFourEngineBrain({
    snapshot: snap,
    topic: '  K2-18b Biosignature Spectra  ',
    brief: 'Trace NIRISS/NIRSpec transmittance uncertainties',
  });
  assert.equal(first, second);

  const differentTopic = synthesizeFourEngineBrain({
    snapshot: snap,
    topic: 'JWST Exoplanet Clouds',
    brief: 'Silicate cloud scattering',
  });
  assert.notEqual(first, differentTopic);

  const freshSnap = makeSnapshot();
  const fromFreshSnap = synthesizeFourEngineBrain({
    snapshot: freshSnap,
    topic: 'K2-18b Biosignature Spectra',
    brief: 'Trace NIRISS/NIRSpec transmittance uncertainties',
  });
  assert.notEqual(first, fromFreshSnap);
});

void test('buildProjectPrompt enriched packet cache preserves byte-accurate output across tone & Persian style toggles', () => {
  const snap = makeSnapshot();
  const project: ResearchProject = {
    id: 'proj_perf_1',
    name: 'K2-18b Biosignature Spectra',
    description: 'Deep spectroscopic audit',
    storyIds: [],
    videoIds: [],
    createdAt: 1_760_000_000_000,
    updatedAt: 1_760_500_000_000,
  };
  const session = makeResearchSession('fp_perf_prompt', snap);

  const casualNatural = buildProjectPrompt({
    project,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    glossary: [],
    cachedArticles: {},
    videoTranscripts: {},
    liveResearchSummary: null,
    researchSession: session,
    pillar: 'worlds_beyond_earth',
    narrativeMode: 'investigation',
    productionLevel: 'standard',
    mode: 'long',
    tone: 'casual',
    audienceDepth: 'broad',
    targetLength: '12-15m',
    workflow: 'single',
    persianStyle: 'natural',
    promptSourceMode: 'research',
    currentFingerprint: 'fp_perf_prompt',
    hasYouTubeApiKey: true,
    includePromptText: true,
  });

  const scientificFaithful = buildProjectPrompt({
    project,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    glossary: [],
    cachedArticles: {},
    videoTranscripts: {},
    liveResearchSummary: null,
    researchSession: session,
    pillar: 'worlds_beyond_earth',
    narrativeMode: 'investigation',
    productionLevel: 'standard',
    mode: 'long',
    tone: 'scientific',
    audienceDepth: 'broad',
    targetLength: '12-15m',
    workflow: 'single',
    persianStyle: 'faithful',
    promptSourceMode: 'research',
    currentFingerprint: 'fp_perf_prompt',
    hasYouTubeApiKey: true,
    includePromptText: true,
  });

  assert.ok(casualNatural.prompt.includes('https://arxiv.org/abs/2309.05566'));
  assert.ok(scientificFaithful.prompt.includes('https://arxiv.org/abs/2309.05566'));
  assert.notEqual(casualNatural.prompt, scientificFaithful.prompt);
  assert.notEqual(casualNatural.persianAuditPrompt, scientificFaithful.persianAuditPrompt);

  const metadataOnly = buildProjectPrompt({
    project,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    glossary: [],
    cachedArticles: {},
    videoTranscripts: {},
    liveResearchSummary: null,
    researchSession: null,
    pillar: 'worlds_beyond_earth',
    narrativeMode: 'investigation',
    productionLevel: 'standard',
    mode: 'long',
    tone: 'casual',
    audienceDepth: 'broad',
    targetLength: '12-15m',
    workflow: 'single',
    persianStyle: 'natural',
    promptSourceMode: 'manual',
    manualTopic: project.name,
    currentFingerprint: 'fp_perf_prompt',
    hasYouTubeApiKey: false,
    includePromptText: false,
  });
  assert.equal(metadataOnly.prompt, '');
  assert.equal(metadataOnly.persianAuditPrompt, '');

  const authCheck = verifyPromptGenerationAuthorization({
    promptSourceMode: 'manual',
    session: null,
    currentFingerprint: 'fp_perf_prompt',
    gateSufficiencyMet: false,
    stage1SettingsUnlocked: false,
    settingsReasonFa: 'Locked until confirmed',
  });
  assert.equal(authCheck.authorized, false);
});

void test('Studio Open-Navigation latency fixes: deferred hydration, chunked prompt preview, memoized Projects cards, and input buffering remain intact', () => {
  const studioSrc = fs.readFileSync('components/scout/ProjectPromptStudio.tsx', 'utf8');
  const cardSrc = fs.readFileSync('components/scout/ManualResearchPipelineCard.tsx', 'utf8');
  const libSrc = fs.readFileSync('app/(tabs)/library.tsx', 'utf8');

  assert.match(
    studioSrc,
    /const \[studioBodyHydrated, setStudioBodyHydrated\] = useState\(false\);/,
  );
  assert.doesNotMatch(
    studioSrc,
    /shouldBuildPromptText\s*=\s*promptAuth\.authorized\s*&&\s*\(isWideDesktop/,
  );
  assert.match(studioSrc, /splitPromptIntoRenderChunks\(/);
  assert.match(studioSrc, /<FlatList/);
  assert.match(studioSrc, /completenessGate=\{gateForStudio\}/);
  assert.match(studioSrc, /flushRegisteredInputs\(studioInputFlushRef\)/);

  assert.match(cardSrc, /completenessGate\?: LocalCompletenessGateResult \| null;/);
  assert.match(cardSrc, /secondaryAnalyticsReady/);
  assert.match(cardSrc, /<BufferedTextInput/);

  assert.match(libSrc, /const ProjectWorkspaceCard = memo\(function ProjectWorkspaceCard/);
});
