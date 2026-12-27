import assert from 'node:assert/strict';
import test from 'node:test';
import {
  assessExternalWebSourceQuality,
  canonicalizeWebUrl,
  countUniqueWebDomains,
  hasValidPeerReviewedJournalDoi,
  isLikelyShortsFarmOrOffTopicCandidate,
  mergeProjectResearchSessions,
  validateAndDisambiguateQuery,
} from '../lib/scout/research-quality-helpers';
import { buildProjectPrompt } from '../lib/scout/project-prompt';
import { verifySnapshotLinkage } from '../lib/scout/pipeline-guard';
import {
  validateAndImportCurationResponse,
  validateAndImportScriptAuditResponse,
} from '../lib/scout/external-research-import';
import {
  discoverTopChannelsFromLocalData,
  runFourLocalEnginesFromPlan,
} from '../lib/scout/research-coordinator';
import { buildTopicSemanticProfile } from '../lib/scout/research-brain';
import { buildFourEngineSnapshot } from '../lib/scout/four-engine-research';
import { analyzeOpportunityVideos } from '../lib/scout/opportunity';
import type {
  EngineExecutionPlan,
  ExternalResearchSession,
  ExternalWebSource,
  FourEngineResearchSnapshot,
  ResearchImportRecord,
  ResearchPackageMetadata,
} from '../lib/scout/research-types';
import type { Video } from '../lib/scout/youtube';

function makeVideo(
  id: string,
  title: string,
  channel: string,
  views: number,
  duration = '10:00',
): Video {
  return {
    id,
    title,
    description: `${title} science episode`,
    channel,
    channelId: `UC${id.padEnd(22, '0').slice(0, 22)}`,
    image: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
    date: '2026-06-01T00:00:00Z',
    duration,
    stats: [
      { label: 'views', count: String(views) },
      { label: 'likes', count: String(Math.round(views * 0.05)) },
      { label: 'comments', count: String(Math.round(views * 0.005)) },
    ],
  };
}

function makeBasePlan(overrides?: Partial<EngineExecutionPlan>): EngineExecutionPlan {
  return {
    rationaleFa: 'تست نهایی رد تیم',
    source: 'external_ai_validated',
    approvedRequestId: 'req_plan_1',
    youtubeSearch: {
      query: 'Europa ocean NASA',
      order: 'relevance',
      duration: 'medium',
      days: 0,
      count: 10,
      language: 'en',
      region: '',
      definition: 'any',
      caption: 'any',
      eventType: 'any',
    },
    opportunityRadar: {
      query: 'Europa Clipper mystery',
      order: 'viewCount',
      duration: 'any',
      days: 365,
      count: 10,
      language: 'en',
      region: '',
    },
    pythonScout: {
      enabled: false,
      topic: 'Europa ocean',
      since: 'year',
      length: 'any',
      sort: 'breakout',
      maxResults: 10,
    },
    channelAnalyzerTargets: [],
    videoIntelEnabled: false,
    videoIntelMaxVideos: 0,
    externalWebResearchQueries: [],
    warnings: [],
    ...overrides,
  };
}

function makeBaseSession(fp = 'fp_final_test_1'): ExternalResearchSession {
  return {
    topic: "Europa's Hidden Ocean",
    workflowState: 'ready_for_prompt',
    resolvedPillar: 'worlds_beyond_earth',
    resolvedNarrativeMode: 'investigation',
    selectedCosyCodes: ['A', 'B', 'G', 'N', 'F', 'Q'],
    roundsCompleted: 1,
    sufficiencyMet: true,
    sufficiencyStatus: 'sufficient',
    sufficiencyReason: 'OK',
    projectFingerprint: fp,
    researchFingerprint: fp,
    plan: makeBasePlan(),
    audit: {
      qualityPassed: true,
      refinementNeeded: false,
      completenessNoteFa: 'OK',
      engineCoverage: [],
      acceptedVideos: [],
      acceptedChannels: [],
      rejectedItems: [],
      crossEngineInsights: [],
      channelInsights: [],
      titleAndHookSignals: [],
      scienceGaps: [],
      productionResearchNeeds: [],
      missingRequirements: [],
      candidateAngles: [],
      factClaims: [],
      webFindings: [],
      episodeBrief: {
        unfairAdvantageAngle: 'Induced magnetic field twist',
        keyPhysicalMechanisms: ['Salty subsurface ocean'],
        commonMisconceptions: [],
        openQuestions: [],
        recommendedTitles: [],
        recommendedHooks: [],
        seoPrimaryKeywords: ['Europa ocean'],
        disambiguatedSearchQueries: [],
        persianSummaryFa: 'خلاصه تست',
        executiveSummary: 'Summary',
      },
    },
    externalSources: [],
    searchQueries: [],
    counts: {
      youtubeRaw: 0,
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
      localRuns: 0,
      cachedRuns: 0,
      failedRuns: 0,
    },
    completedAt: '2026-12-26T12:00:00Z',
  };
}

void test('Fixes #1, #2, #8: URL spoofing blocked, non-peer DOI/self-declared trust blocked, canonicalization & hostname counting hardened', () => {
  const spoofedSession = makeBaseSession();
  spoofedSession.audit.webFindings = [
    {
      title: 'Fake NASA article',
      url: 'https://nasa.gov.scam-domain.xyz/fake-europa',
      sourceName: 'Bad Science Rumors',
      publishedOrYear: '2026',
      keyFact: 'Clickbait claim',
      epistemicStatus: 'news',
      verificationStatus: 'local_verified',
    },
    {
      title: 'Real NASA mission page',
      url: 'http://www.science.nasa.gov/mission/europa-clipper/?utm_source=x&fbclid=y&si=z#top',
      sourceName: 'NASA',
      publishedOrYear: '2024',
      keyFact: 'Verified mission',
      epistemicStatus: 'measured',
      verificationStatus: 'local_verified',
    },
  ];
  spoofedSession.externalSources = [
    {
      title: 'Real NASA mission page dup',
      url: 'https://science.nasa.gov/mission/europa-clipper/',
      publisher: 'NASA',
      sourceType: 'institutional',
      publishedAt: '2024',
      snippet: 'Mission page',
      supportsClaim: 'Europa Clipper launch',
      caveats: '',
      epistemicStatus: 'measured',
      isPreprint: false,
      peerReviewed: false,
    },
  ];
  const promptBuilt = buildProjectPrompt({
    project: {
      id: 'proj_spoof',
      name: "Europa's Hidden Ocean",
      description: 'Test',
      storyIds: [],
      videoIds: [],
      createdAt: 1,
      updatedAt: 1,
    },
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    workflow: 'single',
    mode: 'long',
    targetLength: '8-10m',
    tone: 'storytelling',
    audienceDepth: 'broad',
    pillar: 'worlds_beyond_earth',
    narrativeMode: 'investigation',
    productionLevel: 'standard',
    promptSourceMode: 'research',
    researchSession: spoofedSession,
  });
  const officialGap = promptBuilt.audit.gaps.find((g) => g.id === 'no-official-source');
  assert.ok(officialGap);
  assert.match(officialGap.labelFa, /^1 منبع رسمی/);

  assert.equal(hasValidPeerReviewedJournalDoi('10.48550/arXiv.2401.12345'), false);
  assert.equal(hasValidPeerReviewedJournalDoi('10.5281/zenodo.123456'), false);
  assert.equal(hasValidPeerReviewedJournalDoi('10.6084/m9.figshare.999'), false);
  assert.equal(hasValidPeerReviewedJournalDoi('10.1101/2024.01.01.123456'), false);
  assert.equal(hasValidPeerReviewedJournalDoi('10.2139/ssrn.444444'), false);
  assert.equal(hasValidPeerReviewedJournalDoi('10.9999/fake.doi'), false);
  assert.equal(hasValidPeerReviewedJournalDoi('10.1126/science.289.5483.1340'), true);

  const blogSources: ExternalWebSource[] = [
    {
      title: 'Random Space Blog',
      url: 'https://random-space-blog.example/post',
      domain: 'nasa.gov',
      sourceType: 'peer_reviewed',
      peerReviewed: true,
      isPreprint: false,
      epistemicStatus: 'measured',
      verificationStatus: 'ai_reported_unverified',
    },
  ];
  assert.equal(
    countUniqueWebDomains([
      blogSources[0],
      {
        title: 'Actual NASA',
        url: 'https://www.nasa.gov/europa',
        sourceType: 'institutional',
        isPreprint: false,
        peerReviewed: false,
      },
    ]),
    2,
  );
  const pureBlogQuality = assessExternalWebSourceQuality([
    {
      title: 'Untrusted Blog',
      url: 'https://untrusted-blog.example/post',
      sourceType: 'peer_reviewed',
      peerReviewed: true,
      isPreprint: false,
    },
  ]);
  assert.equal(pureBlogQuality.authoritativeCount, 0);
  assert.equal(pureBlogQuality.newsOrOtherCount, 1);

  const u1 = canonicalizeWebUrl(
    'http://www.example.com/path/?b=2&utm_id=99&gclid=abc&a=1&si=foo&ref=bar#frag',
  );
  const u2 = canonicalizeWebUrl('https://example.com/path?a=1&b=2&mc_cid=1&mc_eid=2');
  assert.equal(u1, u2);
  assert.equal(u1, 'https://example.com/path?a=1&b=2');
});

void test('Fixes #3, #4, #7, #15, #16: curation contradictions, rejectedCount warning, epistemicStatus defaults, safe rejected URLs, label collision removal, and policySafetyScore hard check', () => {
  const snap: FourEngineResearchSnapshot = buildFourEngineSnapshot({
    collectedAt: '2026-12-26T12:00:00Z',
    youtubeQuery: 'Europa ocean NASA',
    youtubeVideos: [
      makeVideo('vidA1234567', 'Europa Ocean Evidence', 'SpaceLab', 250000),
      makeVideo('vidB1234567', 'Europa Ice Crust', 'AstroNotes', 120000),
    ],
    radarQuery: 'Europa Clipper',
    radarAnalysis: analyzeOpportunityVideos([
      makeVideo('vidA1234567', 'Europa Ocean Evidence', 'SpaceLab', 250000),
      makeVideo('vidC1234567', 'Europa Plumes Explained', 'OrbitDaily', 90000),
    ]),
    pythonResponse: null,
    channelAnalyses: [],
  });

  const curationRes = validateAndImportCurationResponse({
    rawText: JSON.stringify({
      packageType: 'mohsen-scout-external-ai-response',
      schemaVersion: '2.0.0',
      requestId: 'cur_req_1',
      projectFingerprint: 'fp_final_test_1',
      stage: 'curation',
      roundIndex: 1,
      qualityPassed: true,
      refinementNeeded: false,
      completenessNoteFa: 'ممیزی تست',
      engineCoverage: [
        {
          engineId: 'youtubeSearch',
          receivedCount: 2,
          relevantCount: 1,
          rejectedCount: 1,
          note: 'ok',
        },
        {
          engineId: 'opportunityRadar',
          receivedCount: 2,
          relevantCount: 0,
          rejectedCount: 2,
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
          receivedCount: 0,
          relevantCount: 0,
          rejectedCount: 0,
          note: 'skipped',
        },
      ],
      selectedRecords: [
        { engineId: 'youtubeSearch', recordId: 'vidA1234567', reason: 'strong match' },
      ],
      rejectedRecords: [
        { engineId: 'opportunityRadar', recordId: 'vidA1234567', reason: 'duplicate test' },
        { engineId: 'externalWebDiscovery', recordId: 'javascript:alert(1)', reason: 'bad url' },
        {
          engineId: 'externalWebDiscovery',
          recordId: 'http://www.bad.example/x?utm_source=1',
          reason: 'spam',
        },
        {
          engineId: 'externalWebDiscovery',
          recordId: 'https://bad.example/x/',
          reason: 'spam dup',
        },
      ],
      externalSources: [
        {
          title: 'NASA Europa Mission',
          url: 'https://science.nasa.gov/mission/europa-clipper/',
          publisher: 'NASA',
          sourceType: 'institutional',
          isPreprint: false,
          peerReviewed: false,
        },
        {
          title: 'Europa arXiv paper',
          url: 'https://arxiv.org/abs/2401.12345',
          publisher: 'arXiv',
          sourceType: 'preprint',
          isPreprint: true,
          peerReviewed: false,
        },
      ],
      crossEngineInsights: [],
      channelInsights: [],
      titleAndHookSignals: [],
      scienceGaps: [],
      productionResearchNeeds: [],
      missingRequirements: [],
      candidateAngles: [],
      factClaims: [],
      episodeBrief: {
        unfairAdvantageAngle: 'Magnetic anomaly',
        keyPhysicalMechanisms: ['Induced field'],
        commonMisconceptions: [],
        openQuestions: [],
        recommendedTitles: ['Europa Ocean Twist'],
        recommendedHooks: ['Hook line'],
        seoPrimaryKeywords: ['Europa ocean'],
        disambiguatedSearchQueries: [],
        persianSummaryFa: 'خلاصه',
        executiveSummary: 'Summary',
      },
    }),
    expectedRequestId: 'cur_req_1',
    expectedProjectFingerprint: 'fp_final_test_1',
    snapshot: snap,
  });

  assert.equal(curationRes.ok, true);
  assert.ok(curationRes.warnings.some((w) => w.includes('تعارض بین‌موتوری')));
  assert.ok(curationRes.warnings.some((w) => w.includes('هشدار پوشش ردشده‌ها')));
  assert.ok(curationRes.warnings.some((w) => w.includes('لینک ناامن در rejectedRecords')));
  const rejectedWeb = (curationRes.audit?.rejectedItems ?? []).filter(
    (r) => r.tab === 'externalWebDiscovery',
  );
  assert.equal(rejectedWeb.length, 1);
  assert.equal(rejectedWeb[0]?.idOrHandle, 'https://bad.example/x');
  assert.equal(curationRes.externalSources[0]?.epistemicStatus, 'measured');
  assert.equal(curationRes.externalSources[1]?.epistemicStatus, 'hypothesis');
  assert.equal(curationRes.audit?.webFindings[0]?.epistemicStatus, 'measured');
  assert.equal(curationRes.audit?.webFindings[1]?.epistemicStatus, 'hypothesis');

  const prevSession = makeBaseSession();
  prevSession.externalSources = [
    {
      title: 'Keep Me',
      url: 'https://science.nasa.gov/europa-keep',
      sourceType: 'institutional',
      isPreprint: false,
      peerReviewed: false,
    },
  ];
  const nextSession = makeBaseSession();
  nextSession.workflowState = 'local_research_complete';
  nextSession.completedAt = '2026-12-26T12:05:00Z';
  nextSession.externalSources = [];
  nextSession.audit.rejectedItems = [
    {
      tab: 'externalWebDiscovery',
      idOrHandle: 'https://spam.example/other',
      label: 'https://science.nasa.gov/europa-keep',
      reason: 'label collides with keep-me url',
    },
  ];
  const merged = mergeProjectResearchSessions(prevSession, nextSession);
  assert.equal(merged.externalSources.length, 1);
  assert.equal(merged.externalSources[0]?.url, 'https://science.nasa.gov/europa-keep');

  const badPolicyAudit = validateAndImportScriptAuditResponse({
    rawText: JSON.stringify({
      packageType: 'mohsen-scout-external-ai-response',
      schemaVersion: '2.0.0',
      requestId: 'aud_1',
      projectFingerprint: 'fp_final_test_1',
      stage: 'script_audit',
      roundIndex: 1,
      overallScore: 90,
      humanScore: 92,
      rhythmScore: 90,
      epistemicScore: 90,
      ttsScore: 90,
      policySafetyScore: 30,
      humanAuthenticityScore: 90,
      parityScore: 100,
      verdictLabel: 'pass',
      summary: 'Contradictory policy safety.',
      correctionSummary: '',
      issues: [],
      fixPromptEn: '',
      warnings: [],
    }),
    expectedRequestId: 'aud_1',
    expectedProjectFingerprint: 'fp_final_test_1',
    expectedRoundIndex: 1,
  });
  assert.equal(badPolicyAudit.ok, false);
  assert.ok(badPolicyAudit.errors.some((e) => e.includes('policySafetyScore')));
});

void test('Fixes #5, #6, #9, #10, #11, #12, #13, #14: linkage across follow-ups, separated Radar baselines, abort vs timeout quota, isolated recovery errors, allowShorts, semantic brain stopwords/possessives/Persian concepts, query preservation, and python sanitize skip', async () => {
  const fp = 'fp_link_test';
  const session = makeBaseSession(fp);
  session.plan.approvedRequestId = 'stage1_req';
  const pkg1: ResearchPackageMetadata = {
    requestId: 'f1',
    projectFingerprint: fp,
    researchFingerprint: fp,
    stage: 'followup',
    roundIndex: 1,
    schemaVersion: '2.0.0',
    packageVersion: '2.0.0',
    createdAt: '2026-12-26T10:00:00Z',
    byteSize: 120,
  };
  const pkg2: ResearchPackageMetadata = {
    requestId: 'f2',
    projectFingerprint: fp,
    researchFingerprint: fp,
    stage: 'followup',
    roundIndex: 2,
    schemaVersion: '2.0.0',
    packageVersion: '2.0.0',
    createdAt: '2026-12-26T11:00:00Z',
    byteSize: 120,
  };
  const imp1: ResearchImportRecord = {
    id: 'imp_f1',
    requestId: 'f1',
    projectFingerprint: fp,
    researchFingerprint: fp,
    stage: 'followup',
    roundIndex: 1,
    importedAt: '2026-12-26T10:01:00Z',
    valid: true,
    errors: [],
    warnings: [],
  };
  const imp2: ResearchImportRecord = {
    id: 'imp_f2',
    requestId: 'f2',
    projectFingerprint: fp,
    researchFingerprint: fp,
    stage: 'followup',
    roundIndex: 2,
    importedAt: '2026-12-26T11:01:00Z',
    valid: true,
    errors: [],
    warnings: [],
  };
  session.packages = [pkg1, pkg2];
  session.imports = [imp1, imp2];
  const f1Snap = buildFourEngineSnapshot({
    collectedAt: '2026-12-26T10:05:00Z',
    youtubeQuery: 'Europa',
    youtubeVideos: [],
    pythonResponse: null,
    channelAnalyses: [],
  });
  f1Snap.planRequestId = 'f1';
  f1Snap.planFingerprint = fp;
  const linkRes = verifySnapshotLinkage({
    session,
    snapshot: f1Snap,
    currentFingerprint: fp,
    stage1Auth: { authorized: true, stale: false, reasonCode: 'ok', reasonFa: '' },
  });
  assert.equal(linkRes.linked, true);

  const planWithFan = makeBasePlan({
    queryFanOut: {
      opportunityRadar: [{ angle: 'science', query: 'Jupiter moon huge views' }],
    },
  });
  const coordRes = await runFourLocalEnginesFromPlan({
    plan: planWithFan,
    topic: "Europa's Hidden Ocean",
    youtubeApiKey: 'test_key',
    isAndroid: true,
    onlyEngines: ['opportunityRadar', 'youtubeSearch', 'pythonScout'],
    enableEmptyQueryRecovery: true,
    maxTransientRetries: 0,
    retryDelayMs: 0,
    deps: {
      runYouTubeSearch: async (q) => {
        if (q === 'Europa ocean NASA') return [];
        throw new Error('403 quotaExceeded');
      },
      runRadarSearch: async (q) => {
        if (q === 'Europa Clipper mystery') {
          return analyzeOpportunityVideos([
            makeVideo('radLow11111', 'Europa Ocean Run A', 'SmallLab', 100),
            makeVideo('radLow22222', 'Europa Ocean Run B', 'SmallLab', 100),
          ]);
        }
        return analyzeOpportunityVideos([
          makeVideo('radHigh1111', 'Jupiter Moon Europa A', 'MegaLab', 500000),
          makeVideo('radHigh2222', 'Jupiter Moon Europa B', 'MegaLab', 500000),
        ]);
      },
      runPythonScout: async () => ({
        ok: true,
        topic: 'Europa ocean',
        rows: [],
        workbookFileName: null,
        quota: { searchCalls: 0, generalUnits: 0 },
        warnings: [],
        error: null,
      }),
    },
  });
  assert.equal(coordRes.snapshot.opportunityRadar.runs?.length, 2);
  assert.equal(coordRes.snapshot.opportunityRadar.runs?.[0]?.medianViews, 100);
  assert.equal(coordRes.snapshot.opportunityRadar.runs?.[1]?.medianViews, 500000);
  assert.equal(coordRes.snapshot.opportunityRadar.records.length, 4);
  assert.equal(coordRes.statuses.youtubeSearch, 'empty');
  assert.ok(coordRes.warnings.some((w) => w.includes('بازیابی خودکار YouTube Search')));

  const abortController = new AbortController();
  let chargedUnits = 0;
  await runFourLocalEnginesFromPlan({
    plan: makeBasePlan(),
    topic: "Europa's Hidden Ocean",
    youtubeApiKey: 'test_key',
    isAndroid: false,
    onlyEngines: ['youtubeSearch'],
    enableEmptyQueryRecovery: false,
    maxTransientRetries: 0,
    signal: abortController.signal,
    deps: {
      onQuotaCharge: (u) => {
        chargedUnits += u;
      },
      runYouTubeSearch: async () => {
        abortController.abort();
        const err = new Error('The operation was aborted.');
        err.name = 'AbortError';
        throw err;
      },
    },
  });
  assert.equal(chargedUnits, 0);

  const pyEmptyRes = await runFourLocalEnginesFromPlan({
    plan: makeBasePlan({
      pythonScout: {
        enabled: true,
        topic: 'اقیانوس پنهان اروپا',
        since: 'year',
        length: 'any',
        sort: 'breakout',
        maxResults: 10,
      },
    }),
    topic: 'اقیانوس پنهان اروپا',
    youtubeApiKey: 'test_key',
    isAndroid: true,
    onlyEngines: ['pythonScout'],
    preserveExternalAiQueries: true,
  });
  assert.equal(pyEmptyRes.statuses.pythonScout, 'skipped');
  assert.ok(
    pyEmptyRes.executionLog.some((e) => e.engineId === 'pythonScout' && e.status === 'skipped'),
  );
  assert.ok(pyEmptyRes.warnings.some((w) => w.includes('Python Scout')));

  assert.equal(
    isLikelyShortsFarmOrOffTopicCandidate({
      channelTitle: 'NASA',
      videoTitle: 'Europa Ice Plume #shorts',
      durationSec: 45,
      allowShorts: true,
    }),
    false,
  );
  assert.equal(
    isLikelyShortsFarmOrOffTopicCandidate({
      channelTitle: 'Daily Meme Clips',
      videoTitle: 'Funny Clips Compilation',
      durationSec: 45,
      allowShorts: true,
    }),
    true,
  );
  const shortDisc = discoverTopChannelsFromLocalData({
    ytVideos: [makeVideo('shrt1234567', 'Europa Plume #shorts', 'NASA JPL', 500000, '0:45')],
    radarAnalysis: null,
    pythonResponse: null,
    existingTargets: [],
    topic: 'Europa Plume',
    allowShorts: true,
  });
  assert.equal(shortDisc.targets.length, 1);

  const europaProfile = buildTopicSemanticProfile("Europa's Hidden Ocean: What Nobody Talks About");
  assert.ok(europaProfile.coreTerms.includes('europa'));
  assert.equal(europaProfile.coreTerms.includes('europas'), false);
  assert.equal(europaProfile.coreTerms.includes('talks'), false);

  const earthFaProfile = buildTopicSemanticProfile('چرا زمین می‌چرخد؟');
  assert.ok(earthFaProfile.coreTerms.includes('earth'));
  assert.ok(
    earthFaProfile.coreTerms.includes('spin') || earthFaProfile.coreTerms.includes('rotation'),
  );

  const faQuery = validateAndDisambiguateQuery({
    query: 'اقیانوس پنهان اروپا',
    topic: 'اقیانوس پنهان اروپا',
    days: 90,
    currentYear: 2026,
  });
  assert.equal(faQuery.adjusted, false);
  assert.equal(faQuery.query, 'اقیانوس پنهان اروپا');
  assert.deepEqual(faQuery.reasons, ['non_english_query_preserved_for_translation']);

  const recentYear = validateAndDisambiguateQuery({
    query: 'NASA JWST exoplanet discovery 2025',
    topic: 'JWST exoplanet',
    days: 90,
    currentYear: 2026,
  });
  assert.equal(recentYear.yearContradictionFixed, undefined);
  assert.equal(recentYear.suggestedDays, undefined);
});
