import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import {
  buildOptimizedChannelIdentityMasterText,
  buildOptimizedCosyVoiceMasterText,
} from '../lib/scout/channel-blueprint';
import {
  validateAndImportCurationResponse,
  validateAndImportDiscoveryResponse,
  validateAndImportFollowupResponse,
} from '../lib/scout/external-research-import';
import {
  buildCurationRequestPackage,
  buildDiscoveryRequestPackage,
  buildFollowupRequestPackage,
  PACKAGE_TYPE_RESPONSE,
} from '../lib/scout/external-research-package';
import {
  cancelPipelineRun,
  getPipelineRuntime,
  isPipelineRunActive,
  startPipelineBackgroundTask,
  usePipelineRuntime,
} from '../lib/scout/pipeline-runtime-store';
import { buildProjectPrompt } from '../lib/scout/project-prompt';
import { RESEARCH_PACKAGE_SCHEMA_VERSION } from '../lib/scout/research-engine-catalog';
import type {
  EngineExecutionPlan,
  ExternalResearchSession,
  FourEngineResearchSnapshot,
} from '../lib/scout/research-types';

const PERSIAN_CHAR_RE = /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

function makeMinimalSnapshot(): FourEngineResearchSnapshot {
  return {
    collectedAt: '2026-12-01T00:00:00Z',
    freshness: 'live',
    planRequestId: 'req_disc_cur_1',
    planFingerprint: 'fp_cur_test',
    youtubeSearch: {
      status: 'ok',
      query: 'JWST K2-18b biosignature debate',
      retrievedAt: '2026-12-01T00:00:00Z',
      fromCache: false,
      totalAvailable: 1,
      includedCount: 1,
      omittedCount: 0,
      records: [
        {
          videoId: 'abc123def45',
          title: 'Did JWST Really Find Life on K2-18b?',
          url: 'https://www.youtube.com/watch?v=abc123def45',
          channel: 'Space Lab',
          channelId: 'UC1234567890123456789012',
          publishedAt: '2025-05-01T00:00:00Z',
          duration: '13:00',
          views: 150000,
          viewsPerDay: 1200,
          likes: 8500,
          comments: 920,
          subscribers: 250000,
          relevanceRank: 1,
          query: 'JWST K2-18b biosignature debate',
          retrievedAt: '2026-12-01T00:00:00Z',
        },
      ],
    },
    opportunityRadar: {
      status: 'ok',
      query: 'JWST K2-18b explained',
      methodology: 'median-outlier-v1',
      retrievedAt: '2026-12-01T00:00:00Z',
      fromCache: false,
      medianViews: 40000,
      medianViewsPerDay: 400,
      marketSignal: 'healthy',
      totalAvailable: 0,
      includedCount: 0,
      omittedCount: 0,
      records: [],
    },
    pythonScout: {
      status: 'skipped',
      topic: 'JWST K2-18b',
      ok: false,
      retrievedAt: '2026-12-01T00:00:00Z',
      fromCache: false,
      totalAvailable: 0,
      includedCount: 0,
      omittedCount: 0,
      warnings: [],
      records: [],
    },
    channelAnalyzer: {
      status: 'ok',
      targetIds: ['UC1234567890123456789012'],
      retrievedAt: '2026-12-01T00:00:00Z',
      fromCache: false,
      totalAvailable: 0,
      includedCount: 0,
      omittedCount: 0,
      errors: [],
      channels: [],
    },
  };
}

function makeEmptyPlan(): EngineExecutionPlan {
  return {
    source: 'external_ai_validated',
    rationaleFa: 'پلان تست',
    youtubeSearch: {
      query: 'JWST K2-18b biosignature debate',
      order: 'relevance',
      duration: 'medium',
      days: 365,
      count: 20,
      language: 'en',
      region: '',
    },
    opportunityRadar: {
      query: 'JWST K2-18b explained',
      order: 'viewCount',
      duration: 'medium',
      days: 365,
      count: 20,
      language: 'en',
      region: '',
    },
    pythonScout: {
      enabled: false,
      topic: 'JWST K2-18b',
      since: 'year',
      length: 'medium',
      sort: 'breakout',
      maxResults: 30,
    },
    channelAnalyzerTargets: ['UC1234567890123456789012'],
  };
}

function makeEmptySession(
  topic: string,
  snapshot: FourEngineResearchSnapshot,
): ExternalResearchSession {
  return {
    topic,
    workflowState: 'local_research_complete',
    resolvedPillar: 'worlds_beyond_earth',
    resolvedNarrativeMode: 'investigation',
    selectedCosyCodes: ['A', 'B', 'D', 'P'],
    roundsCompleted: 1,
    sufficiencyMet: false,
    sufficiencyStatus: 'partially_sufficient',
    sufficiencyReason: 'Need peer-reviewed DMS critique',
    projectFingerprint: snapshot.planFingerprint ?? 'fp_cur_test',
    plan: makeEmptyPlan(),
    audit: {
      acceptedVideos: [],
      acceptedChannels: [],
      rejectedItems: [],
      webFindings: [],
      crossEngineInsights: [],
      channelInsights: [],
      titleAndHookSignals: [],
      scienceGaps: [],
      productionResearchNeeds: [],
      missingRequirements: [],
      qualityPassed: false,
      refinementNeeded: true,
      completenessNoteFa: '',
    },
    researchSnapshot: snapshot,
    externalSources: [],
    searchQueries: ['JWST K2-18b biosignature debate'],
    counts: {
      youtubeRaw: snapshot.youtubeSearch.records.length,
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
      localRuns: 1,
      cachedRuns: 0,
      failedRuns: 0,
    },
    completedAt: '2026-12-01T00:00:00Z',
  };
}

void test('Stage A regression: normalizes screenshot-style channelCandidates aliases and object trendSignals', () => {
  const pkg = buildDiscoveryRequestPackage({
    projectId: 'proj_shot',
    topic: 'Europa Clipper ocean habitability',
    brief: 'Explore Europa plume evidence and radiation constraints.',
    roundIndex: 1,
    requestId: 'req_disc_shot_1',
    createdAt: '2026-12-01T00:00:00.000Z',
  });

  const payload = {
    packageType: PACKAGE_TYPE_RESPONSE,
    schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
    requestId: pkg.metadata.requestId,
    projectFingerprint: pkg.metadata.projectFingerprint,
    stage: 'discovery',
    roundIndex: 1,
    liveYouTubeSearchAvailable: false,
    liveWebSearchAvailable: true,
    youtubeSearch: {
      query: 'Europa Clipper ocean plumes evidence',
      order: 'relevance',
      duration: 'medium',
      days: 365,
      count: 25,
      language: 'en',
      region: '',
    },
    opportunityRadar: {
      query: 'Europa Clipper ocean explained',
      order: 'viewCount',
      duration: 'medium',
      days: 365,
      count: 25,
      language: 'en',
    },
    pythonScout: {
      enabled: true,
      topic: 'Europa Clipper',
      since: 'year',
      length: 'medium',
      sort: 'breakout',
      maxResults: 30,
    },
    channelAnalyzerTargets: [
      {
        channelId: 'UC7_gcs09iThXybpVgjHZ_7g',
        why: 'Physics and space benchmark',
      },
      {
        handle: '@cleoabram',
        reason: 'Visual explainer hook style',
      },
    ],
    channelCandidates: [
      {
        channelId: 'UC7_gcs09iThXybpVgjHZ_7g',
        channelTitle: 'PBS Space Time',
        why: 'High epistemic rigor',
        confidence: 'high',
      },
      {
        handle: '@cleoabram',
        title: 'Cleo Abram',
        rationale: 'Clear curiosity framing',
      },
      {
        url: 'https://www.youtube.com/@CrashCourse',
        name: 'CrashCourse',
        note: 'Structured pacing',
      },
      {
        channel: 'UC1234567890123456789012',
        why: 'Direct niche peer',
      },
    ],
    trendSignals: [
      { signal: 'Plume detection controversy', evidence: 'NASA mission update' },
      { topic: 'Radiation shielding engineering', summary: 'Recurring viewer question' },
      { claim: 'Ice shell thickness models', description: 'Compare tidal heating hypotheses' },
    ],
    webDiscoverySignals: [
      {
        title: 'Europa Clipper Mission Overview',
        url: 'https://science.nasa.gov/mission/europa-clipper/',
        publisher: 'NASA',
        summary: 'Official NASA mission summary.',
      },
    ],
    warnings: [{ message: 'No private Studio metrics available.' }],
    limitations: [{ detail: 'Only public institutional summaries retrieved.' }],
  };

  const result = validateAndImportDiscoveryResponse({
    rawText: JSON.stringify(payload),
    topic: 'Europa Clipper ocean habitability',
    expectedRequestId: pkg.metadata.requestId,
    expectedProjectFingerprint: pkg.metadata.projectFingerprint,
    expectedRoundIndex: 1,
  });

  assert.equal(
    result.ok,
    true,
    `Expected import to succeed, got errors: ${result.errors.join(' | ')}`,
  );
  assert.ok(result.plan);
  assert.equal(result.plan.channelAnalyzerTargets.length, 2);
  assert.equal(result.plan.channelCandidates?.length, 4);
  assert.equal(result.plan.channelCandidates?.[0]?.target, 'UC7_gcs09iThXybpVgjHZ_7g');
  assert.equal(result.plan.channelCandidates?.[1]?.target, '@cleoabram');
  assert.equal(
    result.plan.channelCandidates?.[2]?.target,
    'https://www.youtube.com/@CrashCourse',
  );
  assert.equal(result.plan.trendSignals?.length, 3);
  assert.match(result.plan.trendSignals?.[0] ?? '', /Plume detection controversy/);
  assert.match(result.warnings.join(' '), /No private Studio metrics available/);
});

void test('Stage A keeps strict rejection for missing channelCandidate target identifier', () => {
  const pkg = buildDiscoveryRequestPackage({
    projectId: 'proj_strict',
    topic: 'James Webb distant galaxies',
    roundIndex: 1,
    requestId: 'req_disc_strict_1',
    createdAt: '2026-12-01T00:00:00.000Z',
  });

  const result = validateAndImportDiscoveryResponse({
    rawText: JSON.stringify({
      packageType: PACKAGE_TYPE_RESPONSE,
      schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
      requestId: pkg.metadata.requestId,
      projectFingerprint: pkg.metadata.projectFingerprint,
      stage: 'discovery',
      roundIndex: 1,
      liveYouTubeSearchAvailable: false,
      liveWebSearchAvailable: false,
      youtubeSearch: { query: 'JWST distant galaxies' },
      opportunityRadar: { query: 'JWST distant galaxies' },
      channelAnalyzerTargets: [],
      channelCandidates: [{ channelTitle: 'Missing ID Channel', why: 'no handle or url' }],
    }),
    topic: 'James Webb distant galaxies',
    expectedRequestId: pkg.metadata.requestId,
    expectedProjectFingerprint: pkg.metadata.projectFingerprint,
    expectedRoundIndex: 1,
  });

  assert.equal(result.ok, false);
  assert.match(result.errors.join(' '), /channelCandidates\.0\.target/);
});

void test('Stage A honesty check rejects liveYouTubeSearchAvailable=true without YouTube URL evidence', () => {
  const pkg = buildDiscoveryRequestPackage({
    projectId: 'proj_honesty',
    topic: 'Neutron star glitches',
    roundIndex: 1,
    requestId: 'req_disc_honest_1',
    createdAt: '2026-12-01T00:00:00.000Z',
  });

  const result = validateAndImportDiscoveryResponse({
    rawText: JSON.stringify({
      packageType: PACKAGE_TYPE_RESPONSE,
      schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
      requestId: pkg.metadata.requestId,
      projectFingerprint: pkg.metadata.projectFingerprint,
      stage: 'discovery',
      roundIndex: 1,
      liveYouTubeSearchAvailable: true,
      liveWebSearchAvailable: false,
      youtubeSearch: { query: 'neutron star glitches' },
      opportunityRadar: { query: 'neutron star glitches' },
      channelAnalyzerTargets: [],
      youtubeDiscoveryEvidence: [{ title: 'Claimed video without URL', notes: 'no link' }],
    }),
    topic: 'Neutron star glitches',
    expectedRequestId: pkg.metadata.requestId,
    expectedProjectFingerprint: pkg.metadata.projectFingerprint,
    expectedRoundIndex: 1,
  });

  assert.equal(result.ok, false);
  assert.match(result.errors.join(' '), /youtubeDiscoveryEvidence|YouTube/i);
});

void test('Stage B & C normalize object-shaped insights, aliases, and warnings', () => {
  const snapshot = makeMinimalSnapshot();
  const curPkg = buildCurationRequestPackage({
    projectId: 'proj_cur',
    topic: 'JWST K2-18b biosignature debate',
    snapshot,
    roundIndex: 1,
    requestId: 'req_cur_1',
    createdAt: '2026-12-01T00:00:00.000Z',
  });

  const curRes = validateAndImportCurationResponse({
    rawText: JSON.stringify({
      packageType: PACKAGE_TYPE_RESPONSE,
      schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
      requestId: curPkg.metadata.requestId,
      projectFingerprint: curPkg.metadata.projectFingerprint,
      stage: 'curation',
      roundIndex: 1,
      engineCoverage: [
        { engineId: 'youtubeSearch', receivedCount: 1, relevantCount: 1, rejectedCount: 0 },
        { engineId: 'opportunityRadar', receivedCount: 0, relevantCount: 0, rejectedCount: 0 },
        { engineId: 'pythonScout', receivedCount: 0, relevantCount: 0, rejectedCount: 0 },
        { engineId: 'channelAnalyzer', receivedCount: 0, relevantCount: 0, rejectedCount: 0 },
      ],
      selectedRecords: [
        { engineId: 'youtubeSearch', videoId: 'abc123def45', role: 'outlier', note: 'Strong hook' },
      ],
      externalSources: [
        {
          headline: 'NASA Webb K2-18b release',
          link: 'https://www.nasa.gov/universe/exoplanets/webb-discovers-methane-carbon-dioxide-in-atmosphere-of-k2-18-b/',
          source: 'NASA',
          year: 2023,
          summary: 'Official spectra summary.',
          sourceType: 'agency_release',
        },
      ],
      crossEngineInsights: [{ insight: 'High curiosity around biosignature false positives' }],
      factClaims: [
        {
          statement: 'Methane and CO2 were reported in K2-18b transmission spectra.',
          epistemicStatus: 'measured',
          refs: [
            'https://www.nasa.gov/universe/exoplanets/webb-discovers-methane-carbon-dioxide-in-atmosphere-of-k2-18-b/',
          ],
        },
      ],
      qualityPassed: true,
    }),
    snapshot,
    expectedRequestId: curPkg.metadata.requestId,
    expectedProjectFingerprint: curPkg.metadata.projectFingerprint,
    expectedRoundIndex: 1,
  });

  assert.equal(curRes.ok, true, `Stage B failed: ${curRes.errors.join(' | ')}`);
  assert.equal(curRes.audit?.acceptedVideos.length, 1);
  assert.equal(curRes.externalSources.length, 1);
  assert.equal(curRes.externalSources[0]?.publisher, 'NASA');
  assert.equal(curRes.audit?.factClaims?.length, 1);

  const session = makeEmptySession('JWST K2-18b biosignature debate', snapshot);
  const fuPkg = buildFollowupRequestPackage({
    projectId: 'proj_cur',
    topic: 'JWST K2-18b biosignature debate',
    session,
    gaps: ['Need peer-reviewed DMS critique'],
    requestId: 'req_fu_2',
    createdAt: '2026-12-01T00:00:00.000Z',
  });

  const fuRes = validateAndImportFollowupResponse({
    rawText: JSON.stringify({
      packageType: PACKAGE_TYPE_RESPONSE,
      schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
      requestId: fuPkg.metadata.requestId,
      projectFingerprint: fuPkg.metadata.projectFingerprint,
      stage: 'followup',
      roundIndex: fuPkg.metadata.roundIndex,
      youtubeSearch: { query: 'K2-18b DMS critique astrophysics' },
      warnings: [{ message: 'Preprint results remain provisional.' }],
    }),
    expectedRequestId: fuPkg.metadata.requestId,
    expectedProjectFingerprint: fuPkg.metadata.projectFingerprint,
    expectedRoundIndex: fuPkg.metadata.roundIndex,
  });

  assert.equal(fuRes.ok, true, `Stage C failed: ${fuRes.errors.join(' | ')}`);
  assert.match(fuRes.warnings.join(' '), /Preprint results remain provisional/);
});

void test('Stage A/B/C packages embed exact item schemas and zero Persian text', () => {
  const snapshot = makeMinimalSnapshot();
  const discPkg = buildDiscoveryRequestPackage({
    projectId: 'proj_pkg',
    topic: 'Black hole information paradox',
    brief: 'Investigate Page curve and Hawking radiation updates.',
    roundIndex: 1,
  });
  const curPkg = buildCurationRequestPackage({
    projectId: 'proj_pkg',
    topic: 'Black hole information paradox',
    snapshot,
    roundIndex: 1,
  });
  const fuPkg = buildFollowupRequestPackage({
    projectId: 'proj_pkg',
    topic: 'Black hole information paradox',
    session: makeEmptySession('Black hole information paradox', snapshot),
    gaps: ['Missing recent quantum gravity paper'],
  });

  for (const [label, pkg] of [
    ['Stage A', discPkg],
    ['Stage B', curPkg],
    ['Stage C', fuPkg],
  ] as const) {
    assert.match(
      pkg.content,
      /## Exact Array Item Schemas/i,
      `${label} missing Exact Array Item Schemas block`,
    );
    assert.equal(PERSIAN_CHAR_RE.test(pkg.content), false, `${label} contains Persian characters`);
  }

  assert.match(discPkg.content, /channelCandidates/);
  assert.match(discPkg.content, /target.*REQUIRED/i);
  assert.match(discPkg.content, /trendSignals.*array of plain strings/i);
});

void test('Full Channel Identity V2.1 and CosyVoice 3 v4.0 masters are complete with zero Persian text', () => {
  const idWithGate = buildOptimizedChannelIdentityMasterText({
    pillar: 'defies_expectations',
    narrativeMode: 'investigation',
    productionLevel: 'signature',
    includeTopicGate: true,
  });
  const idNoGate = buildOptimizedChannelIdentityMasterText({
    pillar: 'defies_expectations',
    narrativeMode: 'investigation',
    productionLevel: 'signature',
    includeTopicGate: false,
  });
  const cv = buildOptimizedCosyVoiceMasterText();

  assert.equal(PERSIAN_CHAR_RE.test(idWithGate), false);
  assert.equal(PERSIAN_CHAR_RE.test(cv), false);

  assert.match(idWithGate, /MASTER REFERENCE 1 — CHANNEL IDENTITY & EDITORIAL DNA/);
  assert.match(idWithGate, /Channel-Wide Portfolio Context/);
  assert.match(idWithGate, /Claim[–-]Evidence Ledger/);
  assert.match(idWithGate, /ESA\/Webb|ESA-Webb|ESA/);
  assert.match(idWithGate, /100-Point Topic Selection Gate/);
  assert.doesNotMatch(idNoGate, /100-Point Topic Selection Gate/);

  assert.match(cv, /MASTER REFERENCE 2 — COSYVOICE 3 VOICE-DELIVERY MASTER/);
  assert.match(cv, /Narrator Signature/i);
  assert.match(cv, /Clich[eé]/i);
  assert.match(cv, /Pre-Publish/i);

  const built = buildProjectPrompt({
    project: {
      id: 'proj_master_check',
      name: 'JWST atmospheric spectra of TRAPPIST-1',
      description: 'How astronomers search for methane and CO2.',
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
    tone: 'scientific',
    pillar: 'defies_expectations',
    narrativeMode: 'investigation',
    productionLevel: 'signature',
    includeChannelIdentity: true,
    includeCosyVoicePlan: true,
    capturedAt: Date.UTC(2026, 11, 1),
  });
  assert.equal(PERSIAN_CHAR_RE.test(built.prompt), false);
  assert.equal(built.isLarge, false);
  assert.ok(built.prompt.includes(idNoGate));
  assert.ok(built.prompt.includes(cv));
});

void test('Background multitasking runtime store isolates drafts, finishes after unmount, and cancels cleanly', async () => {
  const projA = 'proj_bg_a';
  const projB = 'proj_bg_b';
  usePipelineRuntime.getState().resetProjectRuntime(projA);
  usePipelineRuntime.getState().resetProjectRuntime(projB);

  usePipelineRuntime.getState().setImportDraft(projA, 'discovery', '{"a":1}');
  usePipelineRuntime.getState().setImportDraft(projA, 'curation', '{"a":2}');
  usePipelineRuntime.getState().setImportDraft(projB, 'discovery', '{"b":1}');
  usePipelineRuntime
    .getState()
    .setLastPickedFile(projA, 'discovery', { name: 'stageA.json', bytes: 42 });

  assert.equal(getPipelineRuntime(projA).importDrafts.discovery, '{"a":1}');
  assert.equal(getPipelineRuntime(projA).importDrafts.curation, '{"a":2}');
  assert.equal(getPipelineRuntime(projB).importDrafts.discovery, '{"b":1}');
  assert.equal(getPipelineRuntime(projA).lastPickedFiles.discovery?.name, 'stageA.json');

  const snapshot = makeMinimalSnapshot();
  const baseSession = makeEmptySession('JWST K2-18b biosignature debate', snapshot);
  let savedWorkflowState: ExternalResearchSession['workflowState'] | null = null;

  await startPipelineBackgroundTask({
    projectId: projA,
    initialProgress: {
      engineId: 'youtubeSearch',
      status: 'running',
      messageFa: 'در حال جستجو...',
      completedCount: 0,
      totalCount: 1,
    },
    runningSession: { ...baseSession, workflowState: 'local_research_running' },
    onSaveSession: (next) => {
      savedWorkflowState = next.workflowState;
    },
    execute: async ({ signal, onProgress }) => {
      assert.equal(signal.aborted, false);
      await new Promise((r) => setTimeout(r, 15));
      onProgress({
        engineId: 'youtubeSearch',
        status: 'complete',
        messageFa: 'انجام شد',
        completedCount: 1,
        totalCount: 1,
      });
      return {
        nextSession: { ...baseSession, workflowState: 'local_research_complete' },
        noticeMsg: 'Done in background',
      };
    },
    onAbortSession: () => baseSession,
    onFailureSession: () => baseSession,
  });

  assert.equal(isPipelineRunActive(projA), false);
  assert.equal(getPipelineRuntime(projA).busy, false);
  assert.equal(getPipelineRuntime(projA).noticeMsg, 'Done in background');
  assert.equal(savedWorkflowState, 'local_research_complete');

  let abortedObserved = false;
  const runPromise = startPipelineBackgroundTask({
    projectId: projB,
    initialProgress: {
      engineId: 'youtubeSearch',
      status: 'running',
      messageFa: 'در حال جستجو...',
      completedCount: 0,
      totalCount: 1,
    },
    runningSession: baseSession,
    onSaveSession: () => {},
    execute: async ({ signal }) =>
      new Promise((_, reject) => {
        signal.addEventListener('abort', () => {
          abortedObserved = true;
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      }),
    onAbortSession: () => baseSession,
    onFailureSession: () => baseSession,
  });

  assert.equal(isPipelineRunActive(projB), true);
  assert.equal(cancelPipelineRun(projB), true);
  await runPromise;
  assert.equal(abortedObserved, true);
  assert.equal(isPipelineRunActive(projB), false);
  assert.equal(getPipelineRuntime(projB).busy, false);
});

void test('Structural audit: Android single-file picker, top validation controls, and no unmount abort', () => {
  const ktSrc = fs.readFileSync(
    'modules/scout-python/android/src/main/java/me/bilt/scout/python/ScoutPythonModule.kt',
    'utf8',
  );
  assert.match(ktSrc, /AsyncFunction\("pickTextFile"\)/);
  assert.match(ktSrc, /ACTION_OPEN_DOCUMENT/);
  assert.match(ktSrc, /ACTION_GET_CONTENT/);
  assert.match(ktSrc, /OnActivityResult/);

  const ioSrc = fs.readFileSync('lib/scout/text-file-io.ts', 'utf8');
  assert.match(ioSrc, /pickAndroidTextFile\(\)/);
  assert.match(ioSrc, /stripUtf8Bom/);
  assert.match(ioSrc, /split\(\/\[\?#\]\/\)/);

  const cardSrc = fs.readFileSync('components/scout/ManualResearchPipelineCard.tsx', 'utf8');
  assert.doesNotMatch(cardSrc, /abortRef\.current\?\.abort\(\)/);
  assert.match(cardSrc, /usePipelineRuntime/);
  assert.match(cardSrc, /startPipelineBackgroundTask/);
  assert.match(cardSrc, /cancelPipelineRun/);
  const drawerIdx = cardSrc.indexOf('const renderInlineImportDrawer');
  const drawerSlice = cardSrc.slice(drawerIdx, drawerIdx + 5500);
  const validateIdx = drawerSlice.indexOf('اعتبارسنجی و Import');
  const inputIdx = drawerSlice.indexOf('<TextInput');
  assert.ok(
    validateIdx > -1 && inputIdx > -1 && validateIdx < inputIdx,
    'Validation button must appear above TextInput in ManualResearchPipelineCard',
  );

  const studioSrc = fs.readFileSync('components/scout/ProjectPromptStudio.tsx', 'utf8');
  const p1BtnIdx = studioSrc.indexOf('تحلیل و پر کردن گزینه‌ها');
  const p1InputIdx = studioSrc.indexOf('value={phase1RawInput}');
  assert.ok(
    p1BtnIdx > -1 && p1InputIdx > -1 && p1BtnIdx < p1InputIdx,
    'Phase 1 analyze button must appear above TextInput',
  );

  const libSrc = fs.readFileSync('app/(tabs)/library.tsx', 'utf8');
  assert.match(libSrc, /usePipelineRuntime/);
  assert.match(libSrc, /در حال اجرا/);
});
