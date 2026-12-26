import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { validateAndImportDiscoveryResponse } from '../lib/scout/external-research-import';
import {
  buildCurationRequestPackage,
  buildDiscoveryRequestPackage,
  buildFollowupRequestPackage,
  PACKAGE_TYPE_RESPONSE,
} from '../lib/scout/external-research-package';
import { buildProjectPrompt } from '../lib/scout/project-prompt';
import { runFourLocalEnginesFromPlan } from '../lib/scout/research-coordinator';
import {
  buildClaimEvidenceMatrix,
  buildCrossEpisodeMemory,
  buildNegativeConstraintsFromAudit,
  clusterHookAndCommentGaps,
  computeResearchImportDiff,
} from '../lib/scout/research-intelligence';
import { RESEARCH_PACKAGE_SCHEMA_VERSION } from '../lib/scout/research-engine-catalog';
import type {
  EngineExecutionPlan,
  ExternalResearchSession,
  FourEngineResearchSnapshot,
} from '../lib/scout/research-types';
import type { ResearchProject } from '../lib/scout/research-utils';
import { analyzeOpportunityVideos, type OpportunityAnalysis } from '../lib/scout/opportunity';
import type { Video } from '../lib/scout/youtube';

const PERSIAN_RE = /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

function makeVideo(id: string, title: string, channel = 'Space Lab'): Video {
  return {
    id,
    title,
    channel,
    channelId: `UC_${channel.replace(/\s+/g, '')}`,
    date: '2026-01-10T00:00:00Z',
    duration: '12:00',
    description: `${title} analysis`,
    stats: [
      { label: 'Views', count: '50,000' },
      { label: 'Likes', count: '2,500' },
      { label: 'Comments', count: '180' },
      { label: 'Subscribers', count: '10,000' },
    ],
  };
}

function makeSnapshot(): FourEngineResearchSnapshot {
  return {
    collectedAt: '2026-02-01T00:00:00Z',
    freshness: 'live',
    youtubeSearch: {
      status: 'ok',
      query: 'europa ocean plume',
      retrievedAt: '2026-02-01T00:00:00Z',
      fromCache: false,
      totalAvailable: 1,
      includedCount: 1,
      omittedCount: 0,
      records: [
        {
          videoId: 'vid_eu_1',
          title: 'Europa Plume Mystery',
          url: 'https://www.youtube.com/watch?v=vid_eu_1',
          channel: 'Space Lab',
          channelId: 'UC_SpaceLab',
          views: 50000,
          likes: 2500,
          comments: 180,
          subscribers: 10000,
          publishedAt: '2026-01-10T00:00:00Z',
          duration: '12:00',
          relevanceRank: 1,
          query: 'europa ocean plume',
          retrievedAt: '2026-02-01T00:00:00Z',
        },
      ],
    },
    opportunityRadar: {
      status: 'ok',
      query: 'europa clipper anomaly',
      methodology: 'median-baseline',
      medianViews: 20000,
      medianViewsPerDay: 200,
      retrievedAt: '2026-02-01T00:00:00Z',
      fromCache: false,
      totalAvailable: 1,
      includedCount: 1,
      omittedCount: 0,
      records: [
        {
          videoId: 'vid_eu_1',
          title: 'Europa Plume Mystery',
          url: 'https://www.youtube.com/watch?v=vid_eu_1',
          channel: 'Space Lab',
          channelId: 'UC_SpaceLab',
          views: 50000,
          subscribers: 10000,
          viewsPerSub: 5.0,
          viewsPerDay: 800,
          momentumScore: 84,
          band: 'breakout',
          relativeToMedian: 2.5,
          baselineKind: 'sample',
          publishedAt: '2026-01-10T00:00:00Z',
          sampleConfidence: 'medium',
          query: 'europa clipper anomaly',
          retrievedAt: '2026-02-01T00:00:00Z',
        },
      ],
    },
    pythonScout: {
      status: 'skipped',
      topic: '',
      ok: false,
      retrievedAt: '2026-02-01T00:00:00Z',
      fromCache: false,
      totalAvailable: 0,
      includedCount: 0,
      omittedCount: 0,
      warnings: [],
      records: [],
    },
    channelAnalyzer: {
      status: 'ok',
      targetIds: ['UC_SpaceLab'],
      retrievedAt: '2026-02-01T00:00:00Z',
      fromCache: false,
      totalAvailable: 1,
      includedCount: 1,
      omittedCount: 0,
      errors: [],
      channels: [
        {
          channelId: 'UC_SpaceLab',
          title: 'Space Lab',
          subscriberCount: 10000,
          medianViews: 20000,
          meanViews: 30000,
          uploadsPerMonth: 2,
          sampleSize: 20,
          sampleConfidence: 'medium',
          winningTitleWords: ['europa', 'ocean'],
          titlePatterns: ['Why X'],
          topOutliers: [],
          retrievedAt: '2026-02-01T00:00:00Z',
        },
      ],
    },
    videoIntelligence: {
      status: 'ok',
      errors: [],
      records: [
        {
          videoId: 'vid_eu_1',
          title: 'Europa Plume Mystery',
          url: 'https://www.youtube.com/watch?v=vid_eu_1',
          channel: 'Space Lab',
          description: 'Deep dive into Europa ocean plumes.',
          transcriptSource: 'captions',
          openingHook: 'Why does everyone think Europa is completely sealed under solid ice?',
          transcriptExcerpt: 'Why does everyone think Europa is completely sealed under solid ice?',
          wordCount: 1800,
          chapters: [{ timestamp: '0:00', title: 'Hook' }],
          topComments: [
            'How deep is the ice shell actually?',
            'This claim feels misleading without a source?',
            'I was confused about how tidal heating works.',
            'Please make a part 2 on Enceladus!',
            'How deep is the ice shell actually?',
          ],
          retrievedAt: '2026-02-01T00:00:00Z',
          fromCache: false,
        },
      ],
    },
  };
}

function makePlan(overrides: Partial<EngineExecutionPlan> = {}): EngineExecutionPlan {
  return {
    source: 'external_ai_validated',
    executionSource: 'external_ai_validated',
    rationaleFa: 'پلان تستی',
    youtubeSearch: {
      query: 'europa ocean plume',
      order: 'relevance',
      duration: 'medium',
      days: 0,
      count: 20,
      language: 'en',
      region: '',
    },
    opportunityRadar: {
      query: 'europa clipper anomaly',
      order: 'viewCount',
      duration: 'any',
      days: 365,
      count: 20,
      language: 'en',
      region: '',
    },
    pythonScout: {
      enabled: false,
      topic: '',
      since: 'year',
      length: 'any',
      sort: 'breakout',
      maxResults: 30,
    },
    channelAnalyzerTargets: [],
    videoIntelEnabled: false,
    ...overrides,
  };
}

function makeSession(overrides: Partial<ExternalResearchSession> = {}): ExternalResearchSession {
  const snapshot = makeSnapshot();
  return {
    topic: 'Europa Ocean Plume Habitability',
    workflowState: 'curation_response_validated',
    resolvedPillar: 'worlds_beyond_earth',
    resolvedNarrativeMode: 'investigation',
    selectedCosyCodes: ['A', 'D'],
    roundsCompleted: 1,
    sufficiencyMet: false,
    sufficiencyStatus: 'partially_sufficient',
    sufficiencyReason: 'Needs stronger primary sources.',
    projectFingerprint: 'fp_europa_01',
    activeRequestId: 'req_cur_001',
    plan: makePlan(),
    researchSnapshot: snapshot,
    audit: {
      acceptedVideos: [],
      acceptedChannels: [],
      rejectedItems: [
        {
          tab: 'youtubeSearch',
          label: 'Europa Music Remix',
          idOrHandle: 'vid_noise_1',
          reason: 'Off-topic music video homonym.',
        },
      ],
      webFindings: [],
      factClaims: [
        {
          claim: 'Europa harbors a global salty subsurface ocean beneath its ice shell.',
          epistemicStatus: 'measured',
          evidenceRefs: [
            'https://nature.example.org/europa-ocean',
            'https://science.nasa.gov/europa',
          ],
        },
        {
          claim: 'Active plumes erupt continuously every orbit.',
          epistemicStatus: 'measured',
          evidenceRefs: ['https://arxiv.org/abs/2501.00001'],
        },
        {
          claim: 'Europa ocean definitely contains multicellular life.',
          epistemicStatus: 'speculation',
          evidenceRefs: [],
        },
      ],
      qualityPassed: false,
      completenessNoteFa: 'نیازمند منبع داوری‌شده بیشتر',
      refinementNeeded: true,
    },
    externalSources: [
      {
        title: 'Galileo magnetometer confirmation of Europa ocean',
        url: 'https://nature.example.org/europa-ocean',
        publisher: 'Nature',
        sourceType: 'peer_reviewed',
        publishedAt: '2024-05-01',
        doi: '10.1038/example-europa',
        epistemicStatus: 'measured',
        isPreprint: false,
        peerReviewed: true,
        verificationStatus: 'ai_reported_unverified',
      },
      {
        title: 'NASA Europa Clipper Science Overview',
        url: 'https://science.nasa.gov/europa',
        publisher: 'NASA',
        sourceType: 'institutional',
        publishedAt: '2025-02-15',
        epistemicStatus: 'measured',
        isPreprint: false,
        peerReviewed: false,
        verificationStatus: 'ai_reported_unverified',
      },
      {
        title: 'Preliminary plume cadence preprint',
        url: 'https://arxiv.org/abs/2501.00001',
        publisher: 'arXiv',
        sourceType: 'preprint',
        publishedAt: '2025-01-10',
        arxivId: '2501.00001',
        epistemicStatus: 'hypothesis',
        isPreprint: true,
        peerReviewed: false,
        verificationStatus: 'ai_reported_unverified',
      },
    ],
    searchQueries: ['europa ocean plume'],
    counts: {
      youtubeRaw: 1,
      youtubeAccepted: 0,
      radarRaw: 1,
      radarAccepted: 0,
      pythonRaw: 0,
      pythonAccepted: 0,
      channelsRaw: 1,
      channelsAccepted: 0,
      webSources: 3,
      externalSourcesAccepted: 3,
      invalidRefsRejected: 0,
      localRuns: 1,
      cachedRuns: 0,
      failedRuns: 0,
    },
    completedAt: '2026-02-01T00:00:00Z',
    ...overrides,
  };
}

void test('hard boundary: zero internal news or 5th-engine fetchers inside research intelligence pipeline', () => {
  const files = [
    'lib/scout/research-intelligence.ts',
    'lib/scout/research-coordinator.ts',
    'components/scout/ManualResearchPipelineCard.tsx',
  ];
  const forbidden =
    /api\.arxiv\.org|api\.crossref\.org|api\.openalex\.org|useNews|NewsDesk|fetchSpaceNews|youtube-news/i;
  for (const rel of files) {
    const content = fs.readFileSync(path.join(process.cwd(), rel), 'utf8');
    assert.equal(
      forbidden.test(content),
      false,
      `Forbidden internal news/API reference found in ${rel}`,
    );
  }
});

void test('claim-evidence matrix flags verified, unsupported, and contradictions accurately', () => {
  const report = buildClaimEvidenceMatrix(makeSession());
  assert.equal(report.totalClaims, 3);
  assert.equal(report.verifiedCount, 1);
  assert.equal(report.unsupportedCount, 1);
  assert.equal(report.debatedCount, 1);
  assert.ok(report.contradictionCount >= 1);
  const contested = report.rows[1];
  assert.equal(contested?.supportStatus, 'debated');
  assert.ok(contested?.contradictions.some((c) => /preprint/i.test(c)));
});

void test('hook and comment clustering extracts patterns and deduplicates viewer signals', () => {
  const report = clusterHookAndCommentGaps(makeSnapshot());
  assert.equal(report.analyzedVideosCount, 1);
  assert.equal(report.hooks[0]?.pattern, 'question');
  assert.equal(report.hooks[0]?.viewsPerSub, 5.0);
  assert.equal(report.totalCommentsScanned, 4); // deduped duplicate question
  const kinds = new Set(report.commentClusters.map((c) => c.kind));
  assert.ok(kinds.has('questions'));
  assert.ok(kinds.has('objections_skepticism'));
  assert.ok(kinds.has('confusion_gaps'));
  assert.ok(kinds.has('requests'));
});

void test('cross-episode memory detects overlapping past projects and excludes current project', () => {
  const current = makeSession({ topic: 'Europa Ocean Plume Habitability' });
  const pastOverlap = makeSession({
    topic: 'Europa Ocean Life Evidence',
    audit: {
      ...current.audit,
      episodeBrief: {
        unfairAdvantageAngle: 'Tidal heating chemistry vs surface radiation',
        keyPhysicalMechanisms: [],
        commonMisconceptions: [],
        openQuestions: [],
        recommendedTitles: ['Inside Europa Ocean'],
        recommendedHooks: [],
        seoPrimaryKeywords: [],
        disambiguatedSearchQueries: [],
        persianSummaryFa: '',
      },
    },
  });
  const pastUnrelated = makeSession({ topic: 'Neutron Star Magnetar Quakes' });

  const mem = buildCrossEpisodeMemory({
    currentProjectId: 'proj_cur',
    currentTopic: 'Europa Ocean Plume Habitability',
    allSessions: {
      proj_cur: current,
      proj_old: pastOverlap,
      proj_other: pastUnrelated,
    },
  });

  assert.equal(mem.pastEpisodesScanned, 2);
  assert.equal(mem.overlappingEpisodes.length, 1);
  assert.equal(mem.overlappingEpisodes[0]?.projectId, 'proj_old');
  assert.ok(mem.avoidRepeatingTitles.includes('Inside Europa Ocean'));
  assert.ok(mem.overlapWarningsFa.length >= 1);
});

void test('negative constraints and import diff report compute exact deltas', () => {
  const prev = makeSession({
    externalSources: [],
    negativeConstraints: [],
  });
  const next = makeSession();
  const neg = buildNegativeConstraintsFromAudit(next.audit);
  assert.equal(neg.length, 1);
  assert.equal(neg[0]?.recordId, 'vid_noise_1');

  const diff = computeResearchImportDiff({
    stage: 'curation',
    prevSession: prev,
    nextSession: { ...next, negativeConstraints: neg },
    invalidRefsRejected: 2,
    negativeConstraintsAdded: neg.length,
  });
  assert.equal(diff.newExternalSources, 3);
  assert.equal(diff.peerReviewedSourcesCount, 1);
  assert.equal(diff.preprintSourcesCount, 1);
  assert.equal(diff.invalidRefsRejected, 2);
  assert.equal(diff.negativeConstraintsAdded, 1);
});

void test('Stage A/B/C packages stay 100% English and carry upgraded intelligence sections', () => {
  const session = makeSession();
  const claimMatrix = buildClaimEvidenceMatrix(session);
  const hookClusters = clusterHookAndCommentGaps(session.researchSnapshot);
  const memory = buildCrossEpisodeMemory({
    currentProjectId: 'proj_cur',
    currentTopic: session.topic,
    allSessions: {
      proj_past: makeSession({ topic: 'Europa Ocean Ice Crust' }),
    },
  });
  const negativeConstraints = buildNegativeConstraintsFromAudit(session.audit);

  const stageA = buildDiscoveryRequestPackage({
    projectId: 'proj_cur',
    topic: session.topic,
    previousEpisodes: memory,
    isAndroid: true,
    useResearchIdentityFingerprint: true,
  });
  assert.equal(PERSIAN_RE.test(stageA.content), false);
  assert.match(stageA.content, /queryFanOut/);
  assert.match(stageA.content, /Cross-Episode Channel Memory/);
  assert.match(stageA.content, /permanently excluded/);

  const stageB = buildCurationRequestPackage({
    projectId: 'proj_cur',
    topic: session.topic,
    snapshot: session.researchSnapshot!,
    claimMatrix,
    hookCommentClusters: hookClusters,
    previousEpisodes: memory,
    useResearchIdentityFingerprint: true,
  });
  assert.equal(PERSIAN_RE.test(stageB.content), false);
  assert.match(stageB.content, /Claim-Evidence Matrix/);
  assert.match(stageB.content, /Competitor Hook Patterns/);
  assert.match(stageB.content, /Cross-Episode Channel Memory/);

  const stageC = buildFollowupRequestPackage({
    projectId: 'proj_cur',
    topic: session.topic,
    session,
    gaps: ['Need peer-reviewed plume cadence paper'],
    negativeConstraints,
    claimMatrix,
    hookCommentClusters: hookClusters,
    previousEpisodes: memory,
    useResearchIdentityFingerprint: true,
  });
  assert.equal(PERSIAN_RE.test(stageC.content), false);
  assert.match(stageC.content, /Negative Constraints/);
  assert.match(stageC.content, /vid_noise_1/);
  assert.match(stageC.content, /queryFanOut/);
  assert.match(stageC.content, /Cross-Episode Channel Memory/);
});

void test('discovery import preserves optional AI-authored queryFanOut verbatim', () => {
  const pkg = buildDiscoveryRequestPackage({
    projectId: 'proj_fanout',
    topic: 'Europa Ocean Plume Habitability',
    isAndroid: true,
    useResearchIdentityFingerprint: true,
  });
  const payload = {
    packageType: PACKAGE_TYPE_RESPONSE,
    schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
    requestId: pkg.metadata.requestId,
    projectFingerprint: pkg.metadata.projectFingerprint,
    stage: 'discovery',
    roundIndex: 1,
    youtubeSearch: {
      query: 'europa ocean plume',
      days: 0,
      count: 20,
      order: 'relevance',
      duration: 'medium',
      language: 'en',
      region: '',
    },
    opportunityRadar: {
      query: 'europa clipper',
      days: 365,
      count: 20,
      order: 'viewCount',
      duration: 'any',
      language: 'en',
      region: '',
    },
    queryFanOut: {
      youtubeSearch: [
        { angle: 'science', query: 'europa plume spectroscopy paper' },
        { angle: 'debate', query: 'are europa plumes real controversy' },
      ],
      opportunityRadar: [{ angle: 'viral', query: 'europa ice shell breakthrough' }],
    },
    channelAnalyzerTargets: [],
  };
  const imported = validateAndImportDiscoveryResponse({
    rawText: JSON.stringify(payload),
    topic: 'Europa Ocean Plume Habitability',
    expectedRequestId: pkg.metadata.requestId,
    expectedProjectFingerprint: pkg.metadata.projectFingerprint,
    expectedRoundIndex: 1,
  });
  assert.equal(imported.ok, true);
  assert.equal(imported.plan?.queryFanOut?.youtubeSearch?.length, 2);
  assert.equal(imported.plan?.queryFanOut?.youtubeSearch?.[0]?.angle, 'science');
  assert.equal(imported.plan?.queryFanOut?.opportunityRadar?.[0]?.angle, 'viral');
});

void test('coordinator runs AI-supplied queryFanOut verbatim, deduplicates, and tags corroboration with zero offline fallback', async () => {
  const ytCalls: string[] = [];
  const radarCalls: string[] = [];
  const plan = makePlan({
    queryFanOut: {
      youtubeSearch: [
        { angle: 'science', query: 'europa plume spectroscopy' },
        { angle: 'debate', query: 'europa plume skepticism' },
      ],
      opportunityRadar: [{ angle: 'viral', query: 'europa ocean breakout' }],
    },
  });

  const result = await runFourLocalEnginesFromPlan({
    topic: 'Europa Ocean Plume Habitability',
    plan,
    isAndroid: false,
    youtubeApiKey: 'test-key',
    enableEmptyQueryRecovery: false,
    preserveExternalAiQueries: true,
    deps: {
      runYouTubeSearch: async (q) => {
        ytCalls.push(q);
        if (q === 'europa ocean plume')
          return [makeVideo('shared_1', 'Shared Video'), makeVideo('p_1', 'Primary Only')];
        if (q === 'europa plume spectroscopy')
          return [makeVideo('shared_1', 'Shared Video'), makeVideo('s_1', 'Science Video')];
        return [makeVideo('d_1', 'Debate Video')];
      },
      runRadarSearch: async (q): Promise<OpportunityAnalysis> => {
        radarCalls.push(q);
        const video = makeVideo(
          q === 'europa clipper anomaly' ? 'r_shared' : 'r_viral',
          `Radar ${q}`,
        );
        return analyzeOpportunityVideos([video], Date.now(), { query: q });
      },
    },
  });

  assert.deepEqual(ytCalls, [
    'europa ocean plume',
    'europa plume spectroscopy',
    'europa plume skepticism',
  ]);
  assert.deepEqual(radarCalls, ['europa clipper anomaly', 'europa ocean breakout']);
  assert.equal(result.snapshot.youtubeSearch.records.length, 4); // shared_1 deduplicated
  const shared = result.snapshot.youtubeSearch.records.find((r) => r.videoId === 'shared_1');
  assert.ok(shared?.seenInQueries?.includes('europa ocean plume'));
  assert.ok(shared?.seenInQueries?.includes('europa plume spectroscopy'));
  assert.ok(shared?.matchedQueryAngles?.includes('primary'));
  assert.ok(shared?.matchedQueryAngles?.includes('science'));
  assert.equal(result.snapshot.opportunityRadar.records.length, 2);
});

void test('buildProjectPrompt injects compact previousEpisodeTitles cleanly under 48k limit', () => {
  const project: ResearchProject = {
    id: 'proj_test',
    name: 'Europa Plume Chemistry',
    description: 'Testing cross-episode differentiation.',
    createdAt: 1,
    updatedAt: 2,
    storyIds: [],
    videoIds: [],
  };
  const built = buildProjectPrompt({
    project,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    tone: 'scientific',
    promptSourceMode: 'manual',
    manualTopic: 'Europa Plume Chemistry',
    manualBrief: 'Focus on ocean salinity signatures.',
    previousEpisodeTitles: ['Europa Ocean Ice Crust', 'Enceladus Plume Salts'],
  });
  assert.match(built.prompt, /Prior Channel Episodes/);
  assert.match(built.prompt, /Europa Ocean Ice Crust/);
  assert.equal(PERSIAN_RE.test(built.prompt), false);
  assert.ok(built.charCount < 48_000, `Expected prompt < 48000 chars, got ${built.charCount}`);
});
