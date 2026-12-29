import assert from 'node:assert/strict';
import test from 'node:test';

import {
  buildCurationRequestPackage,
  buildDiscoveryRequestPackage,
  buildFollowupRequestPackage,
  buildScriptAuditRequestPackage,
  computeProjectFingerprintFromPrefs,
} from '../lib/scout/external-research-package';
import {
  validateAndImportCurationResponse,
  validateAndImportScriptAuditResponse,
} from '../lib/scout/external-research-import';
import { buildFourEngineSnapshot } from '../lib/scout/four-engine-research';
import { derivePipelineStepperState, verifyStage4Authorization } from '../lib/scout/pipeline-guard';
import { buildProjectPrompt } from '../lib/scout/project-prompt';
import {
  discoverTopChannelsFromLocalData,
  evaluateLocalCompletenessGate,
} from '../lib/scout/research-coordinator';
import { classifyScientificWebSource } from '../lib/scout/research-quality-helpers';
import { extractCleanScriptFromAiOutput } from '../lib/scout/script-extraction';
import { OUTPUT_DELIMITERS } from '../lib/scout/channel-blueprint';
import type { ChannelAnalysis, RankedChannelVideo } from '../lib/scout/channel-analysis';
import { projectStudioPrefsSchema } from '../lib/scout/research-store';
import type { ResearchProject } from '../lib/scout/research-utils';
import type { Video } from '../lib/scout/youtube';
import type {
  ExternalResearchSession,
  FourEngineResearchSnapshot,
  ProjectStudioPrefs,
} from '../lib/scout/research-types';

const NOW = '2026-12-28T12:00:00.000Z';
const PERSIAN_RE = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;

function makePrefs(overrides: Partial<ProjectStudioPrefs> = {}): ProjectStudioPrefs {
  return {
    mode: 'long',
    longLength: '12-15m',
    pillar: 'defies_expectations',
    narrativeMode: 'investigation',
    productionLevel: 'signature',
    tone: 'casual',
    audienceDepth: 'broad',
    workflow: 'single',
    updatedAt: Date.parse(NOW),
    ...overrides,
  };
}

function makeVideo(id: string, title = 'JWST Red Dots Explained', views = 120_000): Video {
  return {
    id,
    title,
    description: 'Deep space analysis of JWST little red dots.',
    channel: 'Space Lab',
    channelId: `UC${id.padEnd(22, '0').slice(0, 22)}`,
    date: NOW,
    duration: '12:00',
    stats: [
      { label: 'Views', count: String(views) },
      { label: 'Likes', count: '4500' },
      { label: 'Comments', count: '300' },
      { label: 'Subscribers', count: '500000' },
    ],
  };
}

function makeProject(overrides: Partial<ResearchProject> = {}): ResearchProject {
  return {
    id: 'p9',
    name: 'JWST Little Red Dots',
    description: 'Focus on black hole seeds توضیح کاربر',
    storyIds: [],
    videoIds: ['vid_1'],
    createdAt: Date.parse(NOW),
    updatedAt: Date.parse(NOW),
    ...overrides,
  };
}

function makeSnapshot(ytRecords = 1): FourEngineResearchSnapshot {
  const recs = Array.from({ length: ytRecords }, (_, i) => ({
    videoId: `vid_${i + 1}`,
    title: `JWST Red Dots #${i + 1}`,
    url: `https://www.youtube.com/watch?v=vid_${i + 1}`,
    channel: 'Space Lab',
    channelId: `UC_space_${i + 1}`,
    publishedAt: NOW,
    duration: '12:00',
    views: 100_000,
    likes: 5000,
    comments: 200,
    viewsPerDay: 1000,
    subscribers: 500_000,
    relevanceRank: i + 1,
    query: 'JWST little red dots',
    retrievedAt: NOW,
  }));
  return {
    collectedAt: NOW,
    freshness: 'live',
    planSource: 'external_ai_validated',
    planRequestId: 'disc_v9_1',
    planFingerprint: 'fp_v9_test',
    youtubeSearch: {
      status: ytRecords > 0 ? 'ok' : 'empty',
      query: 'JWST little red dots',
      retrievedAt: NOW,
      fromCache: false,
      totalAvailable: recs.length,
      includedCount: recs.length,
      omittedCount: 0,
      records: recs,
    },
    opportunityRadar: {
      status: 'ok',
      query: 'JWST red dots anomaly',
      methodology: 'median_v1',
      medianViews: 50_000,
      medianViewsPerDay: 500,
      retrievedAt: NOW,
      fromCache: false,
      totalAvailable: 1,
      includedCount: 1,
      omittedCount: 0,
      records: [
        {
          videoId: 'rad_1',
          title: 'Breakout Red Dots Discovery',
          url: 'https://www.youtube.com/watch?v=rad_1',
          channel: 'Cosmic Lens',
          channelId: 'UC_rad_1',
          views: 250_000,
          subscribers: 25_000,
          viewsPerSub: 10,
          viewsPerDay: 3_000,
          momentumScore: 88,
          band: 'breakout',
          relativeToMedian: 5,
          baselineKind: 'query_median',
          publishedAt: NOW,
          sampleConfidence: 'medium',
          query: 'JWST red dots anomaly',
          retrievedAt: NOW,
        },
      ],
    },
    pythonScout: {
      status: 'skipped',
      topic: '',
      ok: false,
      retrievedAt: NOW,
      fromCache: false,
      totalAvailable: 0,
      includedCount: 0,
      omittedCount: 0,
      warnings: [],
      skippedReason: 'Only available on Android.',
      records: [],
    },
    channelAnalyzer: {
      status: 'ok',
      targetIds: ['UC_ch_1'],
      retrievedAt: NOW,
      fromCache: false,
      totalAvailable: 1,
      includedCount: 1,
      omittedCount: 0,
      errors: [],
      channels: [
        {
          channelId: 'UC_ch_1',
          title: 'Astro Deep',
          subscriberCount: 300_000,
          medianViews: 80_000,
          meanViews: 95_000,
          uploadsPerMonth: 4,
          sampleSize: 100,
          sampleConfidence: 'high',
          winningTitleWords: ['webb', 'dots'],
          titlePatterns: ['Why X'],
          topOutliers: [],
          analyzedVideos: [],
          retrievedAt: NOW,
        },
      ],
    },
  };
}

function makeBaseSession(snapshot: FourEngineResearchSnapshot): ExternalResearchSession {
  return {
    topic: 'JWST Little Red Dots',
    workflowState: 'curation_response_validated',
    resolvedPillar: 'defies_expectations',
    resolvedNarrativeMode: 'investigation',
    selectedCosyCodes: [],
    roundsCompleted: 1,
    sufficiencyMet: false,
    sufficiencyStatus: 'partially_sufficient',
    sufficiencyReason: 'pending',
    projectFingerprint: 'fp_v9_test',
    plan: {
      source: 'external_ai_validated',
      rationaleFa: '',
      youtubeSearch: {
        query: 'JWST little red dots',
        order: 'relevance',
        duration: 'any',
        days: 0,
        count: 30,
        language: 'en',
        region: '',
      },
      opportunityRadar: {
        query: 'JWST red dots anomaly',
        order: 'viewCount',
        duration: 'any',
        days: 365,
        count: 30,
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
      channelAnalyzerTargets: ['UC_ch_1'],
    },
    audit: {
      acceptedVideos: [],
      acceptedChannels: [],
      rejectedItems: [],
      webFindings: [],
      engineCoverage: [],
      qualityPassed: false,
      completenessNoteFa: '',
      refinementNeeded: true,
    },
    externalSources: [],
    searchQueries: ['JWST little red dots'],
    counts: {
      youtubeRaw: snapshot.youtubeSearch.records.length,
      youtubeAccepted: 0,
      radarRaw: snapshot.opportunityRadar.records.length,
      radarAccepted: 0,
      pythonRaw: 0,
      pythonAccepted: 0,
      channelsRaw: snapshot.channelAnalyzer.channels.length,
      channelsAccepted: 0,
      webSources: 0,
      externalSourcesAccepted: 0,
      invalidRefsRejected: 0,
      localRuns: 3,
      cachedRuns: 0,
      failedRuns: 0,
    },
    completedAt: NOW,
    researchSnapshot: snapshot,
  };
}

void test('Bug 1: buildProjectPrompt enforces zero Persian characters across video fields, phase2 handoff, and boundary', () => {
  const video = makeVideo('vid_1', 'JWST Red Dots Deep Dive', 180_000);
  const built = buildProjectPrompt({
    project: makeProject({ name: 'JWST Little Red Dots موضوع فارسی' }),
    stories: [],
    videos: [video],
    annotations: {
      vid_1: {
        tag: 'Needs Check',
        note: 'Strong hook یادداشت فارسی',
        updatedAt: Date.parse(NOW),
      },
    },
    timestampNotes: {
      vid_1: [
        {
          id: 'tn_1',
          seconds: 80,
          text: '01:20 chart نکته فارسی',
          createdAt: Date.parse(NOW),
        },
      ],
    },
    videoTranscripts: {
      vid_1: {
        videoId: 'vid_1',
        language: 'en',
        openingHook: 'The spectra surprised everyone نقل قول فارسی',
        excerpt: 'Webb spotted compact sources متن فارسی تست',
        wordCount: 120,
        fetchedAt: Date.parse(NOW),
        chapters: [{ timestamp: '00:00', seconds: 0, title: 'Intro فصل اول' }],
        topComments: ['Great video نظر فارسی کاربر'],
      },
    },
    mode: 'long',
    workflow: 'phase2',
    tone: 'casual',
    audienceDepth: 'broad',
    targetLength: '12-15m',
    selectedAngle: 'Why JWST Red Dots Break Old Models زاویه محرمانه',
    selectedThumbnailText: 'TOO EARLY? عکس تستی',
    selectedThumbnailVisual: 'Glowing crimson core مقایسه فارسی',
    selectedOpeningHook: 'Webb spotted something impossible توضیح فارسی',
    selectedOpeningCode: 'A کد فارسی',
    researchSession: makeBaseSession(makeSnapshot(1)),
  });

  assert.equal(
    PERSIAN_RE.test(built.prompt),
    false,
    'Output prompt must contain zero Persian chars',
  );
  assert.match(built.prompt, /Why JWST Red Dots Break Old Models/);
  assert.match(built.prompt, /ARTIST'S CONCEPT \/ RECONSTRUCTION/);
});

void test('Bug 1 (Package Boundary): Stage A, B, and C packages contain zero Persian chars', () => {
  const prefs = makePrefs({
    customFocus: 'Focus on spectroscopy تمرکز فارسی',
    selectedAngle: 'Impossible dust زاویه فارسی',
  });
  const disc = buildDiscoveryRequestPackage({
    projectId: 'p9',
    topic: 'JWST Little Red Dots موضوع',
    brief: 'Compare models مقایسه فارسی',
    prefs,
    requestId: 'disc_v9_a',
    createdAt: NOW,
  });
  assert.equal(PERSIAN_RE.test(disc.content), false, 'Stage A must contain zero Persian chars');
  assert.equal(disc.metadata.byteSize, Buffer.byteLength(disc.content, 'utf8'));

  const snap = makeSnapshot(1);
  snap.youtubeSearch.records[0].title = 'JWST Dots تیتر فارسی';
  const cur = buildCurationRequestPackage({
    projectId: 'p9',
    topic: 'JWST Little Red Dots',
    brief: 'Check papers بررسی فارسی',
    prefs,
    snapshot: snap,
    requestId: 'cur_v9_b',
    createdAt: NOW,
  });
  assert.equal(PERSIAN_RE.test(cur.content), false, 'Stage B must contain zero Persian chars');

  const sess = makeBaseSession(snap);
  sess.audit.rejectedItems = [
    { tab: 'youtubeSearch', idOrHandle: 'vid_1', label: 'YT noise', reason: 'نویز تستی' },
  ];
  const fup = buildFollowupRequestPackage({
    projectId: 'p9',
    topic: 'JWST Little Red Dots',
    brief: 'Close gaps بستن شکاف',
    prefs,
    session: sess,
    gaps: ['Need ApJ paper شکاف فارسی'],
    requestId: 'fup_v9_c',
    createdAt: NOW,
  });
  assert.equal(PERSIAN_RE.test(fup.content), false, 'Stage C must contain zero Persian chars');
});

void test('Bug 2: extractCleanScriptFromAiOutput strips inline tags, HTML tags, and Markdown tables inside delimiters while keeping clock time', () => {
  const aiOut = [
    'Intro text ignored',
    OUTPUT_DELIMITERS.cleanScriptStart,
    'At 12:00 midnight the telescope locked on. **[B-ROLL: deep field]** [PAUSE: 0.8s] [breath]',
    '| Claim | Source |',
    '| --- | --- |',
    '| Red dot | JWST |',
    '---',
    '<strong>That spectrum</strong> broke the chart. [laughter] <laughter>ha</laughter>',
    OUTPUT_DELIMITERS.cleanScriptEnd,
    'Outro ignored',
  ].join('\n');

  const extracted = extractCleanScriptFromAiOutput(aiOut);
  assert.ok(extracted.cleanText);
  assert.match(extracted.cleanText, /12:00 midnight/);
  assert.match(extracted.cleanText, /That spectrum broke the chart\./);
  assert.doesNotMatch(
    extracted.cleanText,
    /\[B-ROLL|\[PAUSE|\[breath|\[laughter|<strong>|<laughter>|\|\s*Claim|---/,
  );
});

void test('Bug 3: evaluateLocalCompletenessGate returns incomplete when Stage B curation has never been run', () => {
  const snap = makeSnapshot(1);
  const res = evaluateLocalCompletenessGate({
    snapshot: snap,
    isAndroid: false,
    hasYouTubeApiKey: true,
  });
  assert.equal(res.status, 'incomplete');
  assert.equal(res.sufficiencyMet, false);
});

void test('Bug 4: Stage B downgrades qualityPassed=false on undocumented rejections, and completeness gate catches empty rejectedItems', () => {
  const snap = makeSnapshot(2);
  const pkg = buildCurationRequestPackage({
    projectId: 'p9',
    topic: 'JWST Little Red Dots',
    prefs: makePrefs(),
    snapshot: snap,
    requestId: 'cur_v9_cov',
    createdAt: NOW,
  });
  const badPayload = {
    packageType: 'mohsen-scout-external-ai-response',
    schemaVersion: pkg.metadata.schemaVersion,
    requestId: pkg.metadata.requestId,
    projectFingerprint: pkg.metadata.projectFingerprint,
    stage: 'curation',
    roundIndex: 1,
    engineCoverage: [
      {
        engineId: 'youtubeSearch',
        receivedCount: 2,
        relevantCount: 1,
        rejectedCount: 1,
        note: 'dropped 1',
      },
      {
        engineId: 'opportunityRadar',
        receivedCount: 1,
        relevantCount: 1,
        rejectedCount: 0,
        note: 'ok',
      },
      {
        engineId: 'pythonScout',
        receivedCount: 0,
        relevantCount: 0,
        rejectedCount: 0,
        note: 'skipped',
      },
      {
        engineId: 'channelAnalyzer',
        receivedCount: 1,
        relevantCount: 1,
        rejectedCount: 0,
        note: 'ok',
      },
    ],
    selectedRecords: [
      { engineId: 'youtubeSearch', recordId: 'vid_1', reason: 'good' },
      { engineId: 'opportunityRadar', recordId: 'rad_1', reason: 'breakout' },
      { engineId: 'channelAnalyzer', recordId: 'UC_ch_1', reason: 'ref' },
    ],
    rejectedRecords: [],
    externalSources: [
      {
        title: 'NASA Webb Release',
        url: 'https://science.nasa.gov/mission/webb/',
        publisher: 'NASA',
        sourceType: 'institutional',
        publishedAt: '2026-01-10',
        snippet: 'Webb detected compact red sources.',
        supportsClaim: 'Compact red sources observed.',
        caveats: 'Early census.',
        epistemicStatus: 'measured',
        isPreprint: false,
        peerReviewed: false,
      },
    ],
    factClaims: [],
    qualityPassed: true,
    refinementNeeded: false,
    completenessNote: 'claimed pass',
  };
  const imported = validateAndImportCurationResponse({
    rawText: JSON.stringify(badPayload),
    expectedRequestId: pkg.metadata.requestId,
    expectedProjectFingerprint: pkg.metadata.projectFingerprint,
    snapshot: snap,
  });
  assert.equal(imported.ok, true);
  assert.equal(imported.audit?.qualityPassed, false);
  assert.equal(imported.audit?.refinementNeeded, true);
  assert.equal(imported.audit?.unaccountedRejectedCount, 1);

  const sess = makeBaseSession(snap);
  sess.audit.engineCoverage = [
    {
      engineId: 'youtubeSearch',
      receivedCount: 2,
      relevantCount: 1,
      rejectedCount: 1,
      note: 'dropped 1',
    },
  ];
  sess.audit.rejectedItems = [];
  const gate = evaluateLocalCompletenessGate({
    snapshot: snap,
    session: sess,
    isAndroid: false,
  });
  assert.equal(gate.sufficiencyMet, false);
});

void test('Bug 5: Stage D rejects contradictory overallScore >= 80 with legacy low policyRiskScore or detectionRiskScore', () => {
  const pkg = buildScriptAuditRequestPackage({
    projectId: 'p9',
    topic: 'JWST Little Red Dots',
    scriptText: 'Webb found compact red dots in the early universe.',
    prefs: makePrefs(),
    requestId: 'aud_v9_1',
    createdAt: NOW,
  });
  const basePayload = {
    packageType: 'mohsen-scout-external-ai-response',
    schemaVersion: pkg.metadata.schemaVersion,
    requestId: pkg.metadata.requestId,
    projectFingerprint: pkg.metadata.projectFingerprint,
    stage: 'script_audit',
    roundIndex: 1,
    overallScore: 95,
    humanScore: 92,
    rhythmScore: 90,
    epistemicScore: 94,
    ttsScore: 93,
    policyRiskScore: 10,
    detectionRiskScore: 8,
    parityScore: 100,
    livePolicyChecks: ['Checked latest YPP rules'],
    verdictLabel: 'pass',
    summary: 'looks great',
    issues: [],
    fixPromptEn: '',
    warnings: [],
  };
  const imported = validateAndImportScriptAuditResponse({
    rawText: JSON.stringify(basePayload),
    expectedRequestId: pkg.metadata.requestId,
    expectedProjectFingerprint: pkg.metadata.projectFingerprint,
  });
  assert.equal(imported.ok, false);
  assert.ok(
    imported.errors.some((e) => /policyRiskScore|policySafetyScore|detectionRiskScore/i.test(e)),
  );
});

void test('Bug 6: Fake .gov spoof with isPreprint=true is downgraded to preprint/hypothesis, and non-preprint fake .gov to other/news', () => {
  const spoofPreprint = classifyScientificWebSource({
    url: 'https://definitely-not-nasa-scam.gov/article',
    sourceType: 'institutional',
    isPreprint: true,
    peerReviewed: true,
  });
  assert.equal(spoofPreprint.normalizedSourceType, 'preprint');
  assert.equal(spoofPreprint.peerReviewed, false);

  const spoofPlain = classifyScientificWebSource({
    url: 'https://definitely-not-nasa-scam.gov/news',
    sourceType: 'institutional',
    isPreprint: false,
    peerReviewed: true,
  });
  assert.equal(spoofPlain.normalizedSourceType, 'other');
  assert.equal(spoofPlain.peerReviewed, false);

  const snap = makeSnapshot(1);
  const pkg = buildCurationRequestPackage({
    projectId: 'p9',
    topic: 'JWST Little Red Dots',
    prefs: makePrefs(),
    snapshot: snap,
    requestId: 'cur_v9_gov',
    createdAt: NOW,
  });
  const imported = validateAndImportCurationResponse({
    rawText: JSON.stringify({
      packageType: 'mohsen-scout-external-ai-response',
      schemaVersion: pkg.metadata.schemaVersion,
      requestId: pkg.metadata.requestId,
      projectFingerprint: pkg.metadata.projectFingerprint,
      stage: 'curation',
      roundIndex: 1,
      engineCoverage: [
        {
          engineId: 'youtubeSearch',
          receivedCount: 1,
          relevantCount: 1,
          rejectedCount: 0,
          note: 'ok',
        },
        {
          engineId: 'opportunityRadar',
          receivedCount: 1,
          relevantCount: 1,
          rejectedCount: 0,
          note: 'ok',
        },
        {
          engineId: 'pythonScout',
          receivedCount: 0,
          relevantCount: 0,
          rejectedCount: 0,
          note: 'skipped',
        },
        {
          engineId: 'channelAnalyzer',
          receivedCount: 1,
          relevantCount: 1,
          rejectedCount: 0,
          note: 'ok',
        },
      ],
      selectedRecords: [{ engineId: 'youtubeSearch', recordId: 'vid_1', reason: 'ok' }],
      rejectedRecords: [],
      externalSources: [
        {
          title: 'Spoof Preprint',
          url: 'https://definitely-not-nasa-scam.gov/article',
          publisher: 'Fake Gov',
          sourceType: 'institutional',
          publishedAt: '2026-01-01',
          snippet: 'Unverified claim.',
          supportsClaim: 'None',
          caveats: 'Unverified',
          epistemicStatus: 'measured',
          isPreprint: true,
          peerReviewed: true,
        },
        {
          title: 'Spoof Press Release',
          url: 'https://definitely-not-nasa-scam.gov/press',
          publisher: 'Fake Gov',
          sourceType: 'institutional',
          publishedAt: '2026-01-01',
          snippet: 'Unverified press.',
          supportsClaim: 'None',
          caveats: 'Unverified',
          epistemicStatus: 'measured',
          isPreprint: false,
          peerReviewed: true,
        },
      ],
      factClaims: [],
      qualityPassed: false,
      refinementNeeded: true,
      completenessNote: 'check spoof',
    }),
    expectedRequestId: pkg.metadata.requestId,
    expectedProjectFingerprint: pkg.metadata.projectFingerprint,
    snapshot: snap,
  });
  assert.equal(imported.ok, true);
  const srcPre = imported.externalSources.find((s) => s.url.includes('/article'));
  const srcPlain = imported.externalSources.find((s) => s.url.includes('/press'));
  assert.equal(srcPre?.sourceType, 'preprint');
  assert.equal(srcPre?.epistemicStatus, 'hypothesis');
  assert.equal(srcPre?.peerReviewed, false);
  assert.equal(srcPlain?.sourceType, 'other');
  assert.equal(srcPlain?.epistemicStatus, 'news');
  assert.equal(srcPlain?.peerReviewed, false);
});

void test('Bug 7: Overlapping multi-run YouTube snapshot deduplicates totalAvailable and picks latest ok query', () => {
  const shared = makeVideo('shared_1', 'Shared JWST Video', 90_000);
  const v2 = makeVideo('only_2', 'Second Run Video', 120_000);
  const snap = buildFourEngineSnapshot({
    collectedAt: NOW,
    youtubeVideos: [],
    channelAnalyses: [],
    youtubeRuns: [
      { query: 'JWST red dots primary', videos: [shared, v2], retrievedAt: NOW },
      {
        query: 'JWST red dots failed fallback',
        videos: [],
        error: 'quotaExceeded',
        retrievedAt: NOW,
      },
    ],
  });
  assert.equal(snap.youtubeSearch.totalAvailable, 2);
  assert.equal(snap.youtubeSearch.omittedCount, 0);
  assert.equal(snap.youtubeSearch.query, 'JWST red dots primary');
});

void test('Bug 8: Channel Analyzer analyzedVideos preserves viral outlier ranked past #200', () => {
  const candidates: RankedChannelVideo[] = Array.from({ length: 210 }, (_, i) => ({
    row: {
      videoId: `cv_${i + 1}`,
      title: i === 208 ? 'MEGA VIRAL OUTLIER' : `Regular Upload ${i + 1}`,
      publishedAt: new Date(Date.parse(NOW) - i * 86_400_000).toISOString(),
      durationSeconds: 600,
      viewCount: i === 208 ? 50_000_000 : 1_000,
      viewsAvailable: true,
      likeCount: 100,
      likesAvailable: true,
      commentCount: 10,
      commentsAvailable: true,
      definition: 'hd',
      caption: true,
      tags: [],
      categoryId: '28',
      thumbnail: '',
      ageDays: i + 1,
      viewsPerDay: i === 208 ? 500_000 : 10,
      engagementRate: 0.05,
      likeRatio: 0.04,
      outlierScore: i === 208 ? 50_000 : 1,
      peerOutlierScore: i === 208 ? 50_000 : 1,
      peerBaselineKind: 'long',
    },
    contentType: 'long',
    baselineKind: 'long',
    titleFormat: 'statement',
    momentumScore: i === 208 ? 99 : 1,
    band: i === 208 ? 'fire' : 'warm',
  }));
  const analysis: ChannelAnalysis = {
    channelId: 'UC_big',
    dataset: {
      channel: {
        id: 'UC_big',
        title: 'Big Space',
        description: 'Space deep dives',
        publishedAt: '2020-01-01T00:00:00.000Z',
        subscriberCount: 1_000_000,
        subscriberCountAvailable: true,
        totalViewCount: 100_000_000,
        videoCount: 210,
        uploadsPlaylistId: 'UU_big',
        thumbnail: '',
      },
      summary: {
        videoCount: 210,
        totalViews: 100_000_000,
        medianViews: 1_000,
        meanViews: 50_000,
        avgUploadGapDays: 7,
        bestDayOfWeek: 'Friday',
        bestHourUTC: 18,
        topPerformers: [],
        bottomPerformers: [],
      },
      videos: [],
      generatedAt: NOW,
    },
    windowDays: 365,
    candidates,
    viewsSkew: 1,
    consistencyCV: 1,
    uploadsPerMonth: 4,
    durationSplit: {
      shorts: { count: 0, medianViews: 0, measurableCount: 0 },
      long: { count: 210, medianViews: 1000, measurableCount: 210 },
    },
    distribution: [],
    uploadHeatmap: [],
    bestTimes: [],
    topTags: [],
    winningTitleWords: [],
    winningTitleWordsLong: [],
    winningTitleWordsShort: [],
    titlePatterns: [],
    titlePhrases: [],
    velocityLeaders: [],
    relatedTitlePairs: [],
    sampleConfidence: 'high',
  };

  const snap = buildFourEngineSnapshot({
    collectedAt: NOW,
    youtubeVideos: [],
    channelAnalyses: [analysis],
  });
  const analyzedIds = (snap.channelAnalyzer.channels[0].analyzedVideos ?? []).map((v) => v.videoId);
  assert.ok(analyzedIds.includes('cv_209'), 'Outlier #209 must be retained in analyzedVideos');
});

function isLegacyPrefsLike(value: unknown): value is ProjectStudioPrefs {
  return typeof value === 'object' && value !== null && 'updatedAt' in value;
}

void test('Bug 10: Package settings resolve auto pillar/narrativeMode and omit targetLength in titles/audit mode', () => {
  const parsedLegacy = projectStudioPrefsSchema.parse({
    ...makePrefs({ mode: 'titles' }),
    pillar: 'auto',
    narrativeMode: 'auto',
  });
  assert.equal(parsedLegacy.pillar, undefined);
  assert.equal(parsedLegacy.narrativeMode, undefined);

  const rawLegacy: unknown = {
    ...makePrefs({ mode: 'titles' }),
    pillar: 'auto',
    narrativeMode: 'auto',
  };
  assert.ok(isLegacyPrefsLike(rawLegacy));

  const disc = buildDiscoveryRequestPackage({
    projectId: 'p9',
    topic: 'JWST Little Red Dots',
    prefs: rawLegacy,
    requestId: 'disc_v9_set',
    createdAt: NOW,
  });
  const envMatch = disc.content.match(/## Envelope \(JSON\)\n```json\n([\s\S]*?)\n```/);
  assert.ok(envMatch);
  const env = JSON.parse(envMatch[1]);
  assert.notEqual(env.settings.pillar, 'auto');
  assert.notEqual(env.settings.narrativeMode, 'auto');
  assert.equal('targetLength' in env.settings, false);

  const audPrefs = makePrefs({ mode: 'audit' });
  const aud = buildScriptAuditRequestPackage({
    projectId: 'p9',
    topic: 'JWST Little Red Dots',
    scriptText: 'Simple script text.',
    prefs: audPrefs,
    requestId: 'aud_v9_set',
    createdAt: NOW,
  });
  const audMatch = aud.content.match(/## Envelope \(JSON\)\n```json\n([\s\S]*?)\n```/);
  assert.ok(audMatch);
  const audEnv = JSON.parse(audMatch[1]);
  assert.equal('targetLength' in audEnv.settings, false);
});

void test('Bug 12 & 13: discoverTopChannelsFromLocalData clamps maxTotal at 10 and shared curation guard works', () => {
  const videos = Array.from({ length: 15 }, (_, i) =>
    makeVideo(`c_${i}`, `Space Video ${i}`, 10_000 + i * 1000),
  );
  const res = discoverTopChannelsFromLocalData({
    ytVideos: videos,
    radarAnalysis: null,
    pythonResponse: null,
    existingTargets: [],
    topic: 'Space',
    maxTotal: 25,
  });
  assert.ok(res.targets.length <= 10, `Expected <= 10 targets, got ${res.targets.length}`);

  const fp = computeProjectFingerprintFromPrefs({
    projectId: 'p9',
    topic: 'JWST Little Red Dots',
    prefs: makePrefs(),
  });
  const gate = verifyStage4Authorization({ session: null, currentFingerprint: fp });
  assert.equal(gate.authorized, false);
  const stepper = derivePipelineStepperState({
    session: null,
    currentFingerprint: fp,
    gateSufficiencyMet: false,
  });
  assert.equal(stepper.hasStep3Done, false);
  assert.equal(stepper.stage4Auth.authorized, false);
});
