import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { buildChannelAnalysis, type ChannelAnalysis } from '../lib/scout/channel-analysis';
import {
  buildCurationRequestPackage,
  buildDiscoveryRequestPackage,
  buildFollowupRequestPackage,
  computeProjectFingerprint,
  computeProjectFingerprintFromPrefs,
  PACKAGE_TYPE_REQUEST,
  PACKAGE_TYPE_RESPONSE,
} from '../lib/scout/external-research-package';
import {
  extractJsonPayloadFromImportText,
  validateAndImportCurationResponse,
  validateAndImportDiscoveryResponse,
  validateAndImportFollowupResponse,
} from '../lib/scout/external-research-import';
import {
  buildFourEngineSnapshot,
  formatFourEngineSnapshotForExternalAi,
} from '../lib/scout/four-engine-research';
import {
  buildProjectPrompt,
  type PromptSourceMode,
  type ProjectPromptMode,
  type PromptWorkflow,
} from '../lib/scout/project-prompt';
import { analyzeOpportunityVideos } from '../lib/scout/opportunity';
import type { AndroidPythonScoutResponse } from '../lib/scout/python-scout';
import { RESEARCH_PACKAGE_SCHEMA_VERSION } from '../lib/scout/research-engine-catalog';
import {
  evaluateLocalCompletenessGate,
  runFourLocalEnginesFromPlan,
} from '../lib/scout/research-coordinator';
import { mergeProjectResearchSessions } from '../lib/scout/research-quality-helpers';
import type {
  EngineExecutionPlan,
  ExternalResearchSession,
  ProjectStudioPrefs,
} from '../lib/scout/research-types';
import type { ResearchProject } from '../lib/scout/research-utils';
import { computeChannelSummary, computeVideoRows } from '../lib/scout/vendor/tubescope/lib/metrics';
import type { ChannelDataset, RawVideo } from '../lib/scout/vendor/tubescope/types';
import type { Video } from '../lib/scout/youtube';

/**
 * Verifies the provider-neutral Manual External-AI Research Pipeline
 * (zero Gemini/Groq files or API calls, zero LLM SDKs, zero TPM/scheduler concepts).
 */

const SAMPLE_PREFS: ProjectStudioPrefs = {
  mode: 'long',
  workflow: 'single',
  tone: 'scientific',
  audienceDepth: 'deep',
  longLength: '12-15m',
  shortLength: '45-60s',
  pillar: 'cosmic_mysteries',
  narrativeMode: 'investigation',
  productionLevel: 'standard',
  requireWebVerification: true,
  includeChannelIdentity: true,
  includeCosyVoicePlan: true,
  persianStyle: 'natural',
  customFocus: 'Focus on physical mechanism and observational evidence.',
  selectedAngle: 'Why the rotation curve refuses to flatten',
  updatedAt: 1766656800000,
};

function makeProject(id = 'proj-a', name = 'Dark Matter Filaments'): ResearchProject {
  const now = Date.parse('2026-12-25T10:00:00Z');
  return {
    id,
    name,
    description: 'Deep space documentary research',
    storyIds: [],
    videoIds: [],
    createdAt: now,
    updatedAt: now,
  };
}

function makeVideo(idx: number, overrides: Partial<Video> = {}): Video {
  const vid = `vid_${String(idx).padStart(7, '0')}`;
  const views = 50_000 + idx * 10_000;
  const likes = 1_500 + idx * 100;
  const comments = 200 + idx * 10;
  const day = String(1 + (idx % 28)).padStart(2, '0');
  return {
    id: vid,
    title: `Dark Matter Filament Discovery Part ${idx}`,
    description: `Detailed astrophysics breakdown of dark matter filaments #${idx}.`,
    channel: `Astro Lab ${idx % 3}`,
    channelId: `UC${String(idx % 3).padStart(22, '0')}`,
    date: `2026-10-${day}T00:00:00Z`,
    image: `https://i.ytimg.com/vi/${vid}/hqdefault.jpg`,
    duration: `${13 + (idx % 5)}:15`,
    isHd: true,
    hasCaptions: true,
    stats: [
      { label: 'Views', count: String(views) },
      { label: 'Likes', count: String(likes) },
      { label: 'Comments', count: String(comments) },
    ],
    ...overrides,
  };
}

function makePythonResponse(rowCount = 5): AndroidPythonScoutResponse {
  const rows = Array.from({ length: rowCount }, (_, i) => {
    const id = `py_${String(i + 1).padStart(8, '0')}`;
    return {
      Title: `Breakout Cosmic Web Video ${i + 1}`,
      Channel: `CosmoChannel ${i + 1}`,
      URL: `https://www.youtube.com/watch?v=${id}`,
      'Video ID': id,
      'Channel ID': `UCPY${String(i + 1).padStart(20, '0')}`,
      Views: 120_000 + i * 25_000,
      Subscribers: 15_000 + i * 2_000,
      'Views/Sub': Number(((120_000 + i * 25_000) / (15_000 + i * 2_000)).toFixed(2)),
      Published: '2026-09-15',
      'Breakout Score': 88 - i,
      'Custom Lab Signal': `verified-metric-${i + 1}`,
    };
  });
  return {
    ok: true,
    topic: 'dark matter filaments',
    rows,
    workbookFileName: 'dark-matter-filaments.xlsx',
    quota: { searchCalls: 2, generalUnits: 102 },
    warnings: [],
    error: null,
  };
}

function makeChannelAnalysis(
  channelId = 'UC1234567890123456789012',
  title = 'Deep Sky Investigations',
): ChannelAnalysis {
  const now = new Date('2026-12-25T00:00:00Z');
  const rawInputs: RawVideo[] = [
    {
      videoId: 'ch_vid_0001',
      title: 'How JWST Maps Dark Matter Filaments',
      description: 'Observational lensing study',
      publishedAt: '2026-11-10T00:00:00Z',
      durationSeconds: 900,
      viewCount: 85_000,
      likeCount: 4_200,
      commentCount: 310,
      definition: 'hd',
      caption: true,
      tags: ['jwst', 'dark matter', 'cosmology'],
      categoryId: '28',
      thumbnail: '',
    },
    {
      videoId: 'ch_vid_0002',
      title: 'Why Galaxy Clusters Defy Simple Gravity',
      description: 'Cluster velocity dispersion',
      publishedAt: '2026-11-28T00:00:00Z',
      durationSeconds: 1020,
      viewCount: 240_000,
      likeCount: 11_000,
      commentCount: 890,
      definition: 'hd',
      caption: true,
      tags: ['galaxy cluster', 'gravity'],
      categoryId: '28',
      thumbnail: '',
    },
    {
      videoId: 'ch_vid_0003',
      title: 'Inside the Cosmic Web Void',
      description: 'Void dynamics',
      publishedAt: '2026-12-10T00:00:00Z',
      durationSeconds: 840,
      viewCount: 62_000,
      likeCount: 2_800,
      commentCount: 190,
      definition: 'hd',
      caption: true,
      tags: ['cosmic web', 'void'],
      categoryId: '28',
      thumbnail: '',
    },
  ];
  const rows = computeVideoRows(rawInputs, now);
  const dataset: ChannelDataset = {
    channel: {
      id: channelId,
      title,
      description: 'Space science channel',
      publishedAt: '2021-01-01T00:00:00Z',
      subscriberCount: 45_000,
      totalViewCount: 387_000,
      videoCount: 3,
      uploadsPlaylistId: 'UU1234567890123456789012',
      thumbnail: '',
    },
    summary: computeChannelSummary(rows),
    videos: rows,
    generatedAt: now.toISOString(),
  };
  return buildChannelAnalysis(dataset, channelId);
}

function makePlan(topic = 'dark matter filaments'): EngineExecutionPlan {
  return {
    source: 'external_ai_validated',
    rationaleFa: 'برنامه چهارموتوره تاییدشده برای بررسی ماده تاریک.',
    youtubeSearch: {
      query: `${topic} documentary`,
      order: 'relevance',
      duration: 'medium',
      days: 0,
      count: 30,
      language: 'en',
      region: '',
    },
    opportunityRadar: {
      query: `${topic} discovery`,
      order: 'viewCount',
      duration: 'any',
      days: 365,
      count: 30,
      language: 'en',
      region: '',
    },
    pythonScout: {
      enabled: true,
      topic,
      since: 'year',
      length: 'any',
      sort: 'breakout',
      maxResults: 30,
    },
    channelAnalyzerTargets: ['UC1234567890123456789012'],
    videoIntelEnabled: false,
    videoIntelMaxVideos: 0,
  };
}

// ---------------------------------------------------------------------------
// 1. Stage A Discovery Package Generation
// ---------------------------------------------------------------------------
void test('1. Stage A discovery package includes full Identity V2.1, 4-engine catalog, envelope, and zero secrets/news', () => {
  const pkg = buildDiscoveryRequestPackage({
    projectId: 'proj-a',
    topic: 'JWST Dark Matter Filaments',
    brief: 'Investigate lensing evidence and alternative gravity.',
    prefs: SAMPLE_PREFS,
    isAndroid: true,
    hasYouTubeApiKey: true,
    createdAt: '2026-12-25T10:00:00Z',
  });

  assert.equal(pkg.metadata.stage, 'discovery');
  assert.equal(pkg.metadata.schemaVersion, RESEARCH_PACKAGE_SCHEMA_VERSION);
  assert.ok(pkg.metadata.requestId.length > 6);
  assert.equal(
    pkg.metadata.projectFingerprint,
    computeProjectFingerprintFromPrefs({
      projectId: 'proj-a',
      topic: 'JWST Dark Matter Filaments',
      brief: 'Investigate lensing evidence and alternative gravity.',
      prefs: SAMPLE_PREFS,
    }),
  );
  assert.ok(pkg.content.includes(PACKAGE_TYPE_REQUEST));
  assert.ok(pkg.content.includes('Channel Identity Reference (V2.1)'));
  assert.ok(pkg.content.includes('youtubeSearch'));
  assert.ok(pkg.content.includes('opportunityRadar'));
  assert.ok(pkg.content.includes('pythonScout'));
  assert.ok(pkg.content.includes('channelAnalyzer'));
  // Zero API keys, zero external-LLM runtime instructions, zero Space/YouTube News tabs injected
  assert.ok(!/AIzaSy|gsk_/i.test(pkg.content));
  assert.ok(!pkg.content.includes('spaceNewsCandidates'));
  assert.ok(!pkg.content.includes('youtubeNewsCandidates'));
  assert.ok(!/TPM|tokenBudget|fallbackHistory/i.test(pkg.content));
});

// ---------------------------------------------------------------------------
// 2. Discovery Response Import (Zero-Trust Validation)
// ---------------------------------------------------------------------------
void test('2. Discovery import validates fenced JSON, rejects mismatches/bad enums/prototype pollution, warns on homonyms', () => {
  const pkg = buildDiscoveryRequestPackage({
    projectId: 'proj-a',
    topic: 'Venus Atmosphere Biosignatures',
    prefs: SAMPLE_PREFS,
    isAndroid: true,
  });

  const validPayload = {
    packageType: PACKAGE_TYPE_RESPONSE,
    schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
    requestId: pkg.metadata.requestId,
    projectFingerprint: pkg.metadata.projectFingerprint,
    stage: 'discovery',
    roundIndex: 1,
    rationaleFa: 'تمرکز بر شواهد طیف‌سنجی فسفین در زهره',
    youtubeSearch: {
      query: 'venus phosphine atmosphere science',
      order: 'relevance',
      duration: 'medium',
      days: 0,
      count: 30,
      language: 'en',
      region: '',
    },
    opportunityRadar: {
      query: 'venus biosignature',
      order: 'viewCount',
      duration: 'any',
      days: 365,
      count: 30,
      language: 'en',
      region: '',
    },
    pythonScout: {
      enabled: true,
      topic: 'venus atmosphere science',
      since: 'year',
      length: 'long',
      sort: 'breakout',
      maxResults: 30,
    },
    channelAnalyzerTargets: ['UC1234567890123456789012'],
  };

  // Valid fenced JSON inside markdown
  const fencedOk = validateAndImportDiscoveryResponse({
    rawText: `Here is the plan:\n\`\`\`json\n${JSON.stringify(validPayload, null, 2)}\n\`\`\``,
    topic: 'Venus Atmosphere Biosignatures',
    expectedRequestId: pkg.metadata.requestId,
    expectedProjectFingerprint: pkg.metadata.projectFingerprint,
  });
  assert.equal(fencedOk.ok, true);
  assert.equal(fencedOk.plan?.source, 'external_ai_validated');
  assert.equal(fencedOk.plan?.youtubeSearch.query, 'venus phosphine atmosphere science');

  // Wrong requestId
  const wrongReq = validateAndImportDiscoveryResponse({
    rawText: JSON.stringify({ ...validPayload, requestId: 'disc_wrong_999' }),
    topic: 'Venus Atmosphere Biosignatures',
    expectedRequestId: pkg.metadata.requestId,
    expectedProjectFingerprint: pkg.metadata.projectFingerprint,
  });
  assert.equal(wrongReq.ok, false);
  assert.ok(wrongReq.errors.some((e) => e.includes('requestId')));

  // Wrong stage
  const wrongStage = validateAndImportDiscoveryResponse({
    rawText: JSON.stringify({ ...validPayload, stage: 'curation' }),
    topic: 'Venus Atmosphere Biosignatures',
    expectedRequestId: pkg.metadata.requestId,
    expectedProjectFingerprint: pkg.metadata.projectFingerprint,
  });
  assert.equal(wrongStage.ok, false);
  assert.ok(wrongStage.errors.some((e) => e.includes('stage')));

  // Wrong projectFingerprint
  const wrongFp = validateAndImportDiscoveryResponse({
    rawText: JSON.stringify({ ...validPayload, projectFingerprint: 'fp_deadbeef' }),
    topic: 'Venus Atmosphere Biosignatures',
    expectedRequestId: pkg.metadata.requestId,
    expectedProjectFingerprint: pkg.metadata.projectFingerprint,
  });
  assert.equal(wrongFp.ok, false);
  assert.ok(wrongFp.errors.some((e) => e.includes('projectFingerprint')));

  // Bad enum
  const badEnum = validateAndImportDiscoveryResponse({
    rawText: JSON.stringify({
      ...validPayload,
      youtubeSearch: { ...validPayload.youtubeSearch, order: 'random_invalid_order' },
    }),
    topic: 'Venus Atmosphere Biosignatures',
    expectedRequestId: pkg.metadata.requestId,
    expectedProjectFingerprint: pkg.metadata.projectFingerprint,
  });
  assert.equal(badEnum.ok, false);
  assert.ok(badEnum.errors.length > 0);

  // Prototype pollution rejected by extractor
  const polluted = extractJsonPayloadFromImportText(
    '{"__proto__":{"polluted":true},"requestId":"abc","stage":"discovery"}',
  );
  assert.equal(polluted.ok, false);
  if (!polluted.ok) {
    assert.ok(polluted.error.includes('__proto__') || polluted.error.includes('ناامن'));
  }

  // Query disambiguation warning (e.g., ambiguous short single token "solar")
  const ambiguous = validateAndImportDiscoveryResponse({
    rawText: JSON.stringify({
      ...validPayload,
      youtubeSearch: { ...validPayload.youtubeSearch, query: 'solar' },
    }),
    topic: 'Solar Wind Magnetic Reconnection',
    expectedRequestId: pkg.metadata.requestId,
    expectedProjectFingerprint: pkg.metadata.projectFingerprint,
  });
  assert.equal(ambiguous.ok, true);
  assert.ok(ambiguous.warnings.length > 0);
});

// ---------------------------------------------------------------------------
// 3. Four-Engine Execution, Isolation, Retry Subset & Android Python Guard
// ---------------------------------------------------------------------------
void test('3. Four-engine coordinator isolates failures, supports subset retry, preserves YouTube Search, and gates Python on Android', async () => {
  const plan = makePlan('dark matter filaments');
  const ytVideos = [makeVideo(1), makeVideo(2), makeVideo(3)];
  const ch0 = ytVideos[0]?.channelId ?? 'UC0000000000000000000001';
  const ch1 = ytVideos[1]?.channelId ?? 'UC0000000000000000000002';
  const radarAnalysis = analyzeOpportunityVideos(ytVideos, Date.parse('2026-12-25T10:00:00Z'), {
    subscriberCounts: {
      [ch0]: 12_000,
      [ch1]: 50_000,
    },
  });

  // Run where Channel Analyzer fails, Python Scout succeeds on Android
  const resAndroid = await runFourLocalEnginesFromPlan({
    topic: 'dark matter filaments',
    plan,
    youtubeApiKey: 'test-key-only',
    isAndroid: true,
    deps: {
      runYouTubeSearch: async () => ytVideos,
      runRadarSearch: async () => radarAnalysis,
      runPythonScout: async () => makePythonResponse(4),
      runChannelAudit: async () => {
        throw new Error('simulated channel timeout');
      },
    },
  });

  assert.equal(resAndroid.statuses.youtubeSearch, 'complete');
  assert.equal(resAndroid.statuses.opportunityRadar, 'complete');
  assert.equal(resAndroid.statuses.pythonScout, 'complete');
  assert.equal(resAndroid.statuses.channelAnalyzer, 'failed');
  assert.equal(resAndroid.snapshot.youtubeSearch.records.length, 3);
  assert.equal(resAndroid.snapshot.pythonScout.records.length, 4);
  assert.ok(resAndroid.snapshot.channelAnalyzer.errors.length >= 1);

  // Retry ONLY channelAnalyzer without wiping previous engines
  let ytRetried = false;
  const retried = await runFourLocalEnginesFromPlan({
    topic: 'dark matter filaments',
    plan,
    youtubeApiKey: 'test-key-only',
    isAndroid: true,
    existingSnapshot: resAndroid.snapshot,
    onlyEngines: ['channelAnalyzer'],
    deps: {
      runYouTubeSearch: async () => {
        ytRetried = true;
        return [];
      },
      runRadarSearch: async () => radarAnalysis,
      runPythonScout: async () => makePythonResponse(1),
      runChannelAudit: async () => makeChannelAnalysis(),
    },
  });
  assert.equal(ytRetried, false);
  assert.equal(retried.statuses.channelAnalyzer, 'complete');
  assert.equal(retried.snapshot.youtubeSearch.records.length, 3);
  assert.equal(retried.snapshot.channelAnalyzer.channels.length, 1);

  // Non-Android marks Python Scout unavailable
  const resWeb = await runFourLocalEnginesFromPlan({
    topic: 'dark matter filaments',
    plan,
    youtubeApiKey: 'test-key-only',
    isAndroid: false,
    deps: {
      runYouTubeSearch: async () => ytVideos,
      runRadarSearch: async () => radarAnalysis,
      runChannelAudit: async () => makeChannelAnalysis(),
    },
  });
  assert.equal(resWeb.statuses.pythonScout, 'unavailable');
});

// ---------------------------------------------------------------------------
// 5 & 6. Stage B Curation Package + Zero-Trust Import
// ---------------------------------------------------------------------------
void test('5 & 6. Stage B curation package preserves full records & import rejects fabricated IDs, unsafe URLs, and tags unverified status', () => {
  const ytVideos = Array.from({ length: 42 }, (_, i) => makeVideo(i + 1));
  const ch0 = ytVideos[0]?.channelId ?? 'UC0000000000000000000001';
  const radarAnalysis = analyzeOpportunityVideos(
    ytVideos.slice(0, 10),
    Date.parse('2026-12-25T10:00:00Z'),
    {
      subscriberCounts: { [ch0]: 8_000 },
    },
  );
  const pyResp = makePythonResponse(35);
  const channel = makeChannelAnalysis();

  const snapshot = buildFourEngineSnapshot({
    collectedAt: '2026-12-25T10:00:00Z',
    youtubeQuery: 'dark matter filaments',
    youtubeVideos: ytVideos,
    radarQuery: 'dark matter discovery',
    radarAnalysis,
    pythonTopic: 'dark matter',
    pythonResponse: pyResp,
    channelTargets: [channel.channelId],
    channelAnalyses: [channel],
    channelErrors: [],
    maxRecordsOverride: 200,
  });

  // Zero artificial 30-record truncation when maxRecordsOverride=200
  assert.equal(snapshot.youtubeSearch.records.length, 42);
  assert.equal(snapshot.pythonScout.records.length, 35);

  const pkg = buildCurationRequestPackage({
    projectId: 'proj-a',
    topic: 'dark matter filaments',
    prefs: SAMPLE_PREFS,
    plan: makePlan(),
    snapshot,
    parentRequestId: 'disc_parent_001',
    createdAt: '2026-12-25T10:05:00Z',
  });
  assert.equal(pkg.metadata.parentRequestId, 'disc_parent_001');
  assert.ok(pkg.content.includes('vid_0000042'));
  assert.ok(pkg.content.includes('verified-metric-35'));
  assert.ok(!pkg.content.includes('spaceNewsCandidates'));
  assert.ok(!/8K TPM|TPM limit/i.test(pkg.content));

  const realYtId = snapshot.youtubeSearch.records[0]?.videoId ?? '';
  const realChId = snapshot.channelAnalyzer.channels[0]?.channelId ?? '';

  const curationRaw = JSON.stringify({
    packageType: PACKAGE_TYPE_RESPONSE,
    schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
    requestId: pkg.metadata.requestId,
    projectFingerprint: pkg.metadata.projectFingerprint,
    stage: 'curation',
    roundIndex: 1,
    engineCoverage: [
      {
        engineId: 'youtubeSearch',
        receivedCount: snapshot.youtubeSearch.records.length,
        relevantCount: 1,
        rejectedCount: snapshot.youtubeSearch.records.length - 1,
        note: 'Filtered to top benchmark.',
      },
      {
        engineId: 'opportunityRadar',
        receivedCount: snapshot.opportunityRadar.records.length,
        relevantCount: 0,
        rejectedCount: snapshot.opportunityRadar.records.length,
        note: 'Baseline checked.',
      },
      {
        engineId: 'pythonScout',
        receivedCount: snapshot.pythonScout.records.length,
        relevantCount: 0,
        rejectedCount: snapshot.pythonScout.records.length,
        note: 'Breakout checked.',
      },
      {
        engineId: 'channelAnalyzer',
        receivedCount: snapshot.channelAnalyzer.channels.length,
        relevantCount: 1,
        rejectedCount: 0,
        note: 'Selected channel.',
      },
    ],
    selectedRecords: [
      {
        engineId: 'youtubeSearch',
        recordId: realYtId,
        role: 'benchmark',
        reason: 'Strong benchmark',
      },
      {
        engineId: 'youtubeSearch',
        recordId: 'FAKE_FABRICATED_ID_999',
        role: 'benchmark',
        reason: 'Hallucinated',
      },
      {
        engineId: 'channelAnalyzer',
        recordId: realChId,
        role: 'channel_reference',
        reason: 'Top cluster video',
      },
    ],
    externalSources: [
      {
        title: 'JWST Weak Lensing Preprint',
        url: 'https://arxiv.org/abs/2601.12345',
        publisher: 'arXiv',
        sourceType: 'preprint',
        isPreprint: true,
        peerReviewed: true, // contradictory claim — import must force peerReviewed=false for preprint!
        epistemicStatus: 'hypothesis',
        snippet: 'Tentative filament bridge detected.',
      },
      {
        title: 'Unsafe Script URL',
        url: 'javascript:alert(1)',
        publisher: 'Evil',
        snippet: 'Should be rejected.',
      },
      {
        title: 'Unsafe Data URL',
        url: 'data:text/html,<h1>x</h1>',
        publisher: 'Evil',
        snippet: 'Should be rejected.',
      },
    ],
    factClaims: [
      {
        claim: 'Lensing maps show filament gas bridge.',
        epistemicStatus: 'measured',
        evidenceRefs: ['https://arxiv.org/abs/2601.12345'],
      },
    ],
    qualityPassed: true,
    refinementNeeded: false,
    completenessNoteFa: 'داده کافی برای تولید سناریو وجود دارد.',
  });

  const imported = validateAndImportCurationResponse({
    rawText: curationRaw,
    expectedRequestId: pkg.metadata.requestId,
    expectedProjectFingerprint: pkg.metadata.projectFingerprint,
    snapshot,
  });

  assert.equal(imported.ok, true);
  assert.equal(imported.invalidRefsRejected, 1);
  assert.equal(imported.audit?.acceptedVideos.length, 1);
  assert.equal(imported.audit?.acceptedVideos[0]?.videoId, realYtId);
  assert.equal(imported.audit?.acceptedChannels.length, 1);
  assert.equal(imported.externalSources.length, 1);
  assert.equal(imported.externalSources[0]?.verificationStatus, 'ai_reported_unverified');
  assert.equal(imported.externalSources[0]?.isPreprint, true);
  assert.equal(imported.externalSources[0]?.peerReviewed, false);
  assert.ok(
    imported.warnings.some(
      (w) =>
        w.includes('preprint') ||
        w.includes('پری‌پرینت') ||
        w.includes('جعلی') ||
        w.includes('URL') ||
        w.includes('ناامن'),
    ),
  );
});

// ---------------------------------------------------------------------------
// 7. Follow-up Package Lineage & Non-Destructive Merge
// ---------------------------------------------------------------------------
void test('7. Follow-up package links parentRequestId and merges sessions non-destructively', () => {
  const snapshot = buildFourEngineSnapshot({
    collectedAt: '2026-12-25T10:00:00Z',
    youtubeQuery: 'dark matter',
    youtubeVideos: [makeVideo(1)],
    radarQuery: 'dark matter',
    radarAnalysis: null,
    pythonTopic: 'dark matter',
    pythonResponse: null,
    channelTargets: [],
    channelAnalyses: [],
    channelErrors: [],
  });

  const baseSession: ExternalResearchSession = {
    topic: 'dark matter',
    workflowState: 'curation_response_validated',
    resolvedPillar: 'cosmic_mysteries',
    resolvedNarrativeMode: 'investigation',
    selectedCosyCodes: [],
    roundsCompleted: 1,
    sufficiencyMet: false,
    sufficiencyStatus: 'partially_sufficient',
    sufficiencyReason: 'Missing peer-reviewed primary paper.',
    projectFingerprint: computeProjectFingerprint({ projectId: 'proj-a', topic: 'dark matter' }),
    activeRequestId: 'cur_r1_abc123',
    plan: makePlan('dark matter'),
    audit: {
      acceptedVideos: [],
      acceptedChannels: [],
      rejectedItems: [],
      webFindings: [],
      qualityPassed: false,
      completenessNoteFa: 'نیاز به مقاله مرجع دارد.',
      refinementNeeded: true,
    },
    researchSnapshot: snapshot,
    externalSources: [
      {
        title: 'NASA Dark Matter Hub',
        url: 'https://science.nasa.gov/dark-matter/',
        verificationStatus: 'ai_reported_unverified',
      },
    ],
    searchQueries: ['dark matter'],
    counts: {
      youtubeRaw: 1,
      youtubeAccepted: 0,
      radarRaw: 0,
      radarAccepted: 0,
      pythonRaw: 0,
      pythonAccepted: 0,
      channelsRaw: 0,
      channelsAccepted: 0,
      webSources: 1,
      externalSourcesAccepted: 1,
      invalidRefsRejected: 0,
      localRuns: 1,
      cachedRuns: 0,
      failedRuns: 0,
    },
    completedAt: '2026-12-25T10:10:00Z',
  };

  const followupPkg = buildFollowupRequestPackage({
    projectId: 'proj-a',
    topic: 'dark matter',
    prefs: SAMPLE_PREFS,
    session: baseSession,
    gaps: ['Need primary JWST lensing paper DOI'],
    createdAt: '2026-12-25T10:12:00Z',
  });

  assert.equal(followupPkg.metadata.parentRequestId, 'cur_r1_abc123');
  assert.equal(followupPkg.metadata.roundIndex, 2);
  assert.ok(followupPkg.content.includes('Need primary JWST lensing paper DOI'));

  const followupResp = validateAndImportFollowupResponse({
    rawText: JSON.stringify({
      packageType: PACKAGE_TYPE_RESPONSE,
      schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
      requestId: followupPkg.metadata.requestId,
      projectFingerprint: followupPkg.metadata.projectFingerprint,
      stage: 'followup',
      roundIndex: 2,
      externalSources: [
        {
          title: 'Nature Astronomy Filament Paper',
          url: 'https://www.nature.com/articles/s41550-026-00001-x',
          publisher: 'Nature Astronomy',
          peerReviewed: true,
        },
      ],
      completenessNoteFa: 'مقاله داوری‌شده اضافه شد.',
    }),
    expectedRequestId: followupPkg.metadata.requestId,
    expectedProjectFingerprint: followupPkg.metadata.projectFingerprint,
  });

  assert.equal(followupResp.ok, true);
  assert.equal(followupResp.externalSources.length, 1);

  const merged = mergeProjectResearchSessions(baseSession, {
    ...baseSession,
    roundsCompleted: 2,
    externalSources: followupResp.externalSources,
  });
  assert.equal(merged.externalSources.length, 2);
  assert.ok(merged.researchSnapshot);
  assert.equal(merged.researchSnapshot.youtubeSearch.records.length, 1);
  assert.ok(
    evaluateLocalCompletenessGate({ snapshot: merged.researchSnapshot, session: merged }).checks
      .length > 0,
  );
});

// ---------------------------------------------------------------------------
// 8. Final Prompt Compilation (Modes, Workflows, Masters, Unverified Tag, Zero LLM Refs)
// ---------------------------------------------------------------------------
void test('8. buildProjectPrompt preserves all modes/workflows/masters, tags external sources unverified, and emits zero LLM telemetry', () => {
  const project = makeProject();
  const snapshot = buildFourEngineSnapshot({
    collectedAt: '2026-12-25T10:00:00Z',
    youtubeQuery: 'dark matter filaments',
    youtubeVideos: [makeVideo(1)],
    radarQuery: 'dark matter discovery',
    radarAnalysis: null,
    pythonTopic: 'dark matter',
    pythonResponse: null,
    channelTargets: [],
    channelAnalyses: [],
    channelErrors: [],
  });
  const session: ExternalResearchSession = {
    topic: 'dark matter filaments',
    workflowState: 'curation_response_validated',
    resolvedPillar: 'cosmic_mysteries',
    resolvedNarrativeMode: 'investigation',
    selectedCosyCodes: [],
    roundsCompleted: 1,
    sufficiencyMet: true,
    sufficiencyStatus: 'complete',
    sufficiencyReason: 'Complete snapshot verified locally.',
    projectFingerprint: computeProjectFingerprint({ projectId: project.id, topic: project.name }),
    plan: makePlan(),
    audit: {
      acceptedVideos: [],
      acceptedChannels: [],
      rejectedItems: [],
      webFindings: [],
      qualityPassed: true,
      completenessNoteFa: 'آماده تولید.',
      refinementNeeded: false,
    },
    researchSnapshot: snapshot,
    externalSources: [
      {
        title: 'ESA Euclid Overview',
        url: 'https://www.esa.int/Science_Exploration/Space_Science/Euclid',
        verificationStatus: 'ai_reported_unverified',
      },
    ],
    searchQueries: ['dark matter filaments'],
    counts: {
      youtubeRaw: 1,
      youtubeAccepted: 0,
      radarRaw: 0,
      radarAccepted: 0,
      pythonRaw: 0,
      pythonAccepted: 0,
      channelsRaw: 0,
      channelsAccepted: 0,
      webSources: 1,
      externalSourcesAccepted: 1,
      invalidRefsRejected: 0,
      localRuns: 1,
      cachedRuns: 0,
      failedRuns: 0,
    },
    completedAt: '2026-12-25T10:15:00Z',
  };

  const modes: ProjectPromptMode[] = ['long', 'short', 'titles', 'audit'];
  const workflows: PromptWorkflow[] = ['single', 'phase1', 'phase2'];
  const sourceModes: PromptSourceMode[] = ['research', 'manual'];

  for (const sourceMode of sourceModes) {
    for (const mode of modes) {
      for (const workflow of workflows) {
        const built = buildProjectPrompt({
          project,
          stories: [],
          videos: [makeVideo(1)],
          annotations: {},
          timestampNotes: {},
          researchSession: sourceMode === 'research' ? session : null,
          includeChannelIdentity: true,
          includeCosyVoicePlan: true,
          mode,
          tone: 'scientific',
          workflow,
          promptSourceMode: sourceMode,
          manualTopic: sourceMode === 'manual' ? 'Manual Neutron Star Mergers' : undefined,
          manualBrief: sourceMode === 'manual' ? 'Explain kilonova r-process.' : undefined,
        });

        assert.ok(built.prompt.length > 500, `${sourceMode}/${mode}/${workflow} prompt too short`);
        assert.ok(
          !/fallbackHistory|tokenBudget|ai-request-scheduler|gemini-2\.|openai\/gpt-oss/i.test(
            built.prompt,
          ),
          `Found banned LLM telemetry in ${sourceMode}/${mode}/${workflow}`,
        );
        if (sourceMode === 'research' && mode === 'long' && workflow === 'single') {
          assert.ok(built.prompt.includes('cosyvoice_production_script.txt'));
          assert.ok(built.prompt.includes('clean_tts_script.txt'));
          assert.ok(built.prompt.includes('ai_reported_unverified'));
          assert.ok(built.prompt.includes('ESA Euclid Overview'));
        }
      }
    }
  }

  // Snapshot markdown for external AI includes un-truncated custom notes
  const formatted = formatFourEngineSnapshotForExternalAi(snapshot);
  assert.ok(formatted.includes('vid_0000001'));
});

// ---------------------------------------------------------------------------
// 11. Repository-Wide Provider-Removal Sweep
// ---------------------------------------------------------------------------
void test('11. Active runtime code and file tree contain zero leftover Gemini/Groq/TPM/scheduler references', () => {
  const rootDir = process.cwd();
  const scanDirs = ['app', 'components', 'lib', 'scripts'];
  const banned =
    /gemini|groq|generativelanguage|api\.groq|ai-request-scheduler|tokenBudget|\bTPM\b|fallbackHistory|legacy-ai-migration/i;
  const bannedFileName = /gemini|groq|legacy-ai/i;
  const offenders: string[] = [];
  const offendingFiles: string[] = [];

  function walk(dir: string) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const rel = path.normalize(path.relative(rootDir, full));
      if (entry.isDirectory()) {
        if (bannedFileName.test(entry.name)) offendingFiles.push(rel);
        walk(full);
        continue;
      }
      if (bannedFileName.test(entry.name)) {
        offendingFiles.push(rel);
      }
      if (!/\.(ts|tsx|js|jsx|mjs)$/.test(entry.name)) continue;
      const content = fs.readFileSync(full, 'utf8');
      if (banned.test(content)) {
        const lines = content.split(/\r?\n/);
        lines.forEach((line, idx) => {
          if (banned.test(line)) {
            offenders.push(`${rel}:${idx + 1}: ${line.trim().slice(0, 120)}`);
          }
        });
      }
    }
  }

  for (const d of scanDirs) {
    const abs = path.join(rootDir, d);
    if (fs.existsSync(abs)) walk(abs);
  }
  const testsDir = path.join(rootDir, 'tests');
  if (fs.existsSync(testsDir)) {
    for (const entry of fs.readdirSync(testsDir)) {
      if (bannedFileName.test(entry)) {
        offendingFiles.push(path.join('tests', entry));
      }
    }
  }

  assert.deepEqual(
    offendingFiles.sort((a, b) => a.localeCompare(b)),
    [],
    `Unexpected legacy LLM files found:\n${offendingFiles.join('\n')}`,
  );
  assert.deepEqual(
    offenders.sort((a, b) => a.localeCompare(b)),
    [],
    `Unexpected legacy LLM references found:\n${offenders.join('\n')}`,
  );
});

// ---------------------------------------------------------------------------
// 12. End-to-End 2-Project Isolation Walk-Through
// ---------------------------------------------------------------------------
void test('12. Two-project workflow rejects cross-project response imports cleanly', () => {
  const pkgA = buildDiscoveryRequestPackage({
    projectId: 'project-alpha',
    topic: 'Europa Subsurface Ocean',
    prefs: SAMPLE_PREFS,
    isAndroid: true,
  });
  const pkgB = buildDiscoveryRequestPackage({
    projectId: 'project-beta',
    topic: 'Sagittarius A* Event Horizon',
    prefs: SAMPLE_PREFS,
    isAndroid: true,
  });

  assert.notEqual(pkgA.metadata.projectFingerprint, pkgB.metadata.projectFingerprint);

  const responseForA = JSON.stringify({
    packageType: PACKAGE_TYPE_RESPONSE,
    schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
    requestId: pkgB.metadata.requestId, // even if requestId matched, fingerprint catches cross-project paste
    projectFingerprint: pkgA.metadata.projectFingerprint,
    stage: 'discovery',
    youtubeSearch: {
      query: 'europa ocean plumes',
      order: 'relevance',
      duration: 'medium',
      days: 0,
      count: 30,
      language: 'en',
      region: '',
    },
    opportunityRadar: {
      query: 'europa plumes',
      order: 'viewCount',
      duration: 'any',
      days: 365,
      count: 30,
      language: 'en',
      region: '',
    },
  });

  const crossImport = validateAndImportDiscoveryResponse({
    rawText: responseForA,
    topic: 'Sagittarius A* Event Horizon',
    expectedRequestId: pkgB.metadata.requestId,
    expectedProjectFingerprint: pkgB.metadata.projectFingerprint,
  });

  assert.equal(crossImport.ok, false);
  assert.ok(crossImport.errors.some((e) => e.includes('projectFingerprint')));
});
