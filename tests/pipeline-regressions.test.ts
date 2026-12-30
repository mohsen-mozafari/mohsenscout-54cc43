import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import {
  buildChannelIdentityExportText,
  buildCompactChannelIdentityMasterText,
  buildCosyVoiceExportText,
  buildOptimizedChannelIdentityMasterText,
  buildOptimizedCosyVoiceMasterText,
  CHANNEL_IDENTITY,
  COSYVOICE_INSTRUCTIONS,
  detectNarrativeMode,
  selectContextCosyVoiceCodes,
  SHARED_SCRIPT_RULES,
  TARGET_WORD_BUDGETS,
} from '../lib/scout/channel-blueprint';
import {
  extractJsonPayloadFromImportText,
  validateAndImportCurationResponse,
  validateAndImportDiscoveryResponse,
  validateAndImportFollowupResponse,
  validateAndImportScriptAuditResponse,
} from '../lib/scout/external-research-import';
import {
  buildCurationRequestPackage,
  buildDiscoveryRequestPackage,
  buildFollowupRequestPackage,
  buildScriptAuditRequestPackage,
  computeNextFollowupRoundIndex,
  computeProjectFingerprint,
  computeProjectFingerprintFromPrefs,
  computeResearchIdentityFingerprintFromPrefs,
  PACKAGE_TYPE_RESPONSE,
} from '../lib/scout/external-research-package';
import type { Story } from '../lib/scout/feed';
import {
  buildFourEngineSnapshot,
  collectSnapshotUrls,
  formatFourEngineSnapshotForExternalAi,
  formatFourEngineSnapshotForPrompt,
} from '../lib/scout/four-engine-research';
import {
  derivePipelineStepperState,
  verifyFollowupRerunAuthorization,
  verifyPromptGenerationAuthorization,
  verifySnapshotLinkage,
  verifyStage1Authorization,
  verifyStage1SettingsGate,
  verifyStage4Authorization,
} from '../lib/scout/pipeline-guard';
import {
  cancelPipelineRun,
  getPipelineRuntime,
  isPipelineRunActive,
  startPipelineBackgroundTask,
  usePipelineRuntime,
} from '../lib/scout/pipeline-runtime-store';
import {
  buildProjectPrompt,
  LARGE_PROMPT_CHAR_LIMIT,
  LONG_LENGTH_OPTIONS,
  parsePhase1PackagingResponse,
  PROMPT_TONES,
  SHORT_LENGTH_OPTIONS,
} from '../lib/scout/project-prompt';
import {
  assessWorkspaceBrainState,
  buildSmartEnglishFallbackQueries,
  buildTopicSemanticProfile,
  scoreCandidateCoherence,
  synthesizeFourEngineBrain,
} from '../lib/scout/research-brain';
import { evaluateEpistemicHealth } from '../lib/scout/research-brain-agent';
import {
  discoverTopChannelsFromLocalData,
  estimateCoordinatorQuotaUnits,
  parseDurationLabelToSeconds,
} from '../lib/scout/research-coordinator';
import { RESEARCH_PACKAGE_SCHEMA_VERSION } from '../lib/scout/research-engine-catalog';
import {
  classifyScientificWebSource,
  extractVideoIdFromPythonRow,
  isLikelyShortsFarmOrOffTopicCandidate,
  MERGED_ENGINE_RECORD_CAP,
  mergeProjectResearchSessions,
  mergeSnapshots,
  stripPersianForEnglishQuery,
  validateAndDisambiguateQuery,
} from '../lib/scout/research-quality-helpers';
import {
  compactResearchSessionsForStorage,
  hydrateResearchSections,
} from '../lib/scout/research-store';
import type {
  ChannelAnalyzerEngineRecord,
  EngineExecutionPlan,
  ExternalResearchSession,
  ExternalWebSource,
  FourEngineResearchSnapshot,
  ProjectStudioPrefs,
  VideoIntelligenceRecord,
} from '../lib/scout/research-types';
import type { ResearchProject } from '../lib/scout/research-utils';
import { isLikelyCosyVoiceProductionScript } from '../lib/scout/script-extraction';
import { VOICE_CARD_PRESETS } from '../lib/scout/voice-card';
import type { Video } from '../lib/scout/youtube';

// --- Pipeline Hardening ---
(() => {
  function makePlan(overrides: Partial<EngineExecutionPlan> = {}): EngineExecutionPlan {
    return {
      source: 'external_ai_validated',
      executionSource: 'external_ai_validated',
      rationaleFa: 'پلان تست',
      approvedRequestId: 'req_disc_1',
      approvedRoundIndex: 1,
      approvedFingerprint: 'fp_r1_test',
      youtubeSearch: {
        query: 'JWST exoplanet atmosphere',
        order: 'relevance',
        duration: 'medium',
        days: 365,
        count: 20,
        language: 'en',
        region: '',
      },
      opportunityRadar: {
        query: 'JWST exoplanet atmosphere explained',
        order: 'viewCount',
        duration: 'medium',
        days: 365,
        count: 20,
        language: 'en',
        region: '',
      },
      pythonScout: {
        enabled: false,
        topic: 'JWST exoplanet',
        since: 'year',
        length: 'medium',
        sort: 'breakout',
        maxResults: 30,
      },
      channelAnalyzerTargets: ['UCtest123'],
      ...overrides,
    };
  }

  function makeSnapshot(
    idSuffix: string,
    ytCount: number,
    options: { videoIdPrefix?: string; requestId?: string; fingerprint?: string } = {},
  ): FourEngineResearchSnapshot {
    const prefix = options.videoIdPrefix ?? `vid_${idSuffix}_`;
    const ytRecords = Array.from({ length: ytCount }, (_, idx) => ({
      videoId: `${prefix}${idx}`,
      title: `Exoplanet Signal ${idx}`,
      url: `https://www.youtube.com/watch?v=${prefix}${idx}`,
      channel: 'Space Lab',
      channelId: 'UCtest123',
      publishedAt: '2026-01-15T00:00:00Z',
      duration: '12:10',
      views: 50_000 + idx * 1000,
      viewsPerDay: 500 + idx * 10,
      likes: 2_000,
      comments: 150,
      subscribers: 100_000,
      relevanceRank: idx + 1,
      query: 'JWST exoplanet atmosphere',
      retrievedAt: '2026-02-01T00:00:00Z',
    }));
    return {
      collectedAt: '2026-02-01T00:00:00Z',
      freshness: 'live',
      planRequestId: options.requestId ?? 'req_disc_1',
      planFingerprint: options.fingerprint ?? 'fp_r1_test',
      youtubeSearch: {
        status: 'ok',
        query: 'JWST exoplanet atmosphere',
        retrievedAt: '2026-02-01T00:00:00Z',
        fromCache: false,
        totalAvailable: ytRecords.length,
        includedCount: ytRecords.length,
        omittedCount: 0,
        records: ytRecords,
      },
      opportunityRadar: {
        status: 'ok',
        query: 'JWST exoplanet atmosphere explained',
        methodology: 'median-outlier-v1',
        retrievedAt: '2026-02-01T00:00:00Z',
        fromCache: false,
        medianViews: 45_000,
        medianViewsPerDay: 450,
        marketSignal: 'healthy',
        totalAvailable: 0,
        includedCount: 0,
        omittedCount: 0,
        records: [],
      },
      pythonScout: {
        status: 'skipped',
        topic: 'JWST exoplanet',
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
        targetIds: ['UCtest123'],
        retrievedAt: '2026-02-01T00:00:00Z',
        fromCache: false,
        totalAvailable: 1,
        includedCount: 1,
        omittedCount: 0,
        errors: [],
        channels: [
          {
            channelId: 'UCtest123',
            title: 'Space Lab',
            subscriberCount: 100_000,
            medianViews: 40_000,
            meanViews: 44_000,
            sampleSize: 10,
            viewsSkew: 1.2,
            consistencyCV: 0.4,
            uploadsPerMonth: 4,
            sampleConfidence: 'high',
            durationSplit: {
              shortCount: 0,
              longCount: 10,
              shortMedianViews: null,
              longMedianViews: 40_000,
            },
            winningTitleWords: ['jwst', 'exoplanet'],
            titlePatterns: [],
            topOutliers: [],
            analyzedVideos: [],
            retrievedAt: '2026-02-01T00:00:00Z',
          },
        ],
      },
    };
  }

  function makeSession(
    fingerprint: string,
    overrides: Partial<ExternalResearchSession> = {},
  ): ExternalResearchSession {
    const plan = makePlan({ approvedFingerprint: fingerprint });
    const snapshot = makeSnapshot('a', 3, { fingerprint });
    return {
      topic: 'JWST Exoplanet Biosignatures',
      workflowState: 'ready_for_prompt',
      resolvedPillar: 'worlds_beyond_earth',
      resolvedNarrativeMode: 'investigation',
      selectedCosyCodes: ['A', 'B', 'D', 'P'],
      roundsCompleted: 1,
      sufficiencyMet: true,
      sufficiencyStatus: 'sufficient',
      sufficiencyReason: 'OK',
      projectFingerprint: fingerprint,
      researchFingerprint: fingerprint,
      packages: [
        {
          requestId: 'req_disc_1',
          stage: 'discovery',
          roundIndex: 1,
          projectFingerprint: fingerprint,
          researchFingerprint: fingerprint,
          createdAt: '2026-02-01T00:00:00Z',
          schemaVersion: '2.0',
          packageVersion: '2.0',
          byteSize: 1024,
        },
        {
          requestId: 'req_fup_2',
          stage: 'followup',
          roundIndex: 2,
          projectFingerprint: fingerprint,
          researchFingerprint: fingerprint,
          createdAt: '2026-02-01T00:10:00Z',
          schemaVersion: '2.0',
          packageVersion: '2.0',
          byteSize: 1024,
        },
      ],
      imports: [
        {
          id: 'disc_req_disc_1',
          requestId: 'req_disc_1',
          stage: 'discovery',
          roundIndex: 1,
          projectFingerprint: fingerprint,
          researchFingerprint: fingerprint,
          importedAt: '2026-02-01T00:02:00Z',
          valid: true,
          errors: [],
          warnings: [],
        },
        {
          id: 'fup_req_fup_2',
          requestId: 'req_fup_2',
          stage: 'followup',
          roundIndex: 2,
          projectFingerprint: fingerprint,
          researchFingerprint: fingerprint,
          importedAt: '2026-02-01T00:12:00Z',
          valid: true,
          errors: [],
          warnings: [],
        },
      ],
      plan,
      researchSnapshot: snapshot,
      audit: {
        acceptedVideos: [
          {
            videoId: 'vid_a_0',
            title: 'Exoplanet Signal 0',
            url: 'https://www.youtube.com/watch?v=vid_a_0',
            channel: 'Space Lab',
            tab: 'youtubeSearch',
            reason: 'Relevant benchmark',
          },
        ],
        acceptedChannels: [],
        rejectedItems: [],
        webFindings: [],
        factClaims: [
          {
            claim: 'JWST measures transmission spectra in the infrared.',
            epistemicStatus: 'measured',
            evidenceRefs: ['vid_a_0'],
          },
        ],
        episodeBrief: {
          persianSummaryFa: 'خلاصه تستی قسمت',
          unfairAdvantageAngle: 'Why infrared error bars decide whether a biosignature holds up',
          recommendedTitles: ['JWST Found a Weird Atmosphere — Here Is the Catch'],
          recommendedHooks: [
            'One spectral dip lit up headlines, but the error bar tells the story.',
          ],
          keyPhysicalMechanisms: ['Infrared absorption lines'],
          commonMisconceptions: ['A single dip proves alien life'],
          openQuestions: ['How many additional transits tighten the upper bound?'],
          seoPrimaryKeywords: ['jwst exoplanet', 'k2-18b spectrum'],
          disambiguatedSearchQueries: ['JWST K2-18b transmission spectrum error bars'],
        },
        qualityPassed: true,
        refinementNeeded: false,
        completenessNoteFa: '',
      },
      externalSources: [],
      searchQueries: [],
      counts: {
        youtubeRaw: 3,
        youtubeAccepted: 1,
        radarRaw: 0,
        radarAccepted: 0,
        pythonRaw: 0,
        pythonAccepted: 0,
        channelsRaw: 1,
        channelsAccepted: 0,
        webSources: 0,
        externalSourcesAccepted: 0,
        invalidRefsRejected: 0,
        localRuns: 1,
        cachedRuns: 0,
        failedRuns: 0,
      },
      warnings: [],
      completedAt: '2026-02-01T00:00:00Z',
      ...overrides,
    };
  }

  void test('1. Research identity fingerprint stays stable across script-writing prefs changes', () => {
    const basePrefs: ProjectStudioPrefs = {
      promptSourceMode: 'research',
      workflow: 'phase1',
      mode: 'long',
      tone: 'scientific',
      audienceDepth: 'broad',
      longLength: '12-15m',
      shortLength: '45-60s',
      pillar: 'defies_expectations',
      narrativeMode: 'investigation',
      productionLevel: 'standard',
      persianStyle: 'natural',
      customFocus: 'Emphasize telescope calibration',
      selectedAngle: '',
      updatedAt: 1,
    };
    const changedPrefs: ProjectStudioPrefs = {
      ...basePrefs,
      workflow: 'phase2',
      tone: 'cinematic',
      pillar: 'cosmic_mysteries',
      narrativeMode: 'mechanism_scale',
      persianStyle: 'faithful',
      customFocus: 'Focus on error bars instead',
      selectedAngle: 'Why Scientists Distrust the First Spectrum',
      updatedAt: 2,
    };

    const rfp1 = computeResearchIdentityFingerprintFromPrefs({
      projectId: 'proj_1',
      topic: 'JWST K2-18b',
      brief: 'Analyze recent infrared findings',
      prefs: basePrefs,
    });
    const rfp2 = computeResearchIdentityFingerprintFromPrefs({
      projectId: 'proj_1',
      topic: 'JWST K2-18b',
      brief: 'Analyze recent infrared findings',
      prefs: changedPrefs,
    });
    assert.equal(rfp1, rfp2);

    const legacy1 = computeProjectFingerprintFromPrefs({
      projectId: 'proj_1',
      topic: 'JWST K2-18b',
      brief: 'Analyze recent infrared findings',
      prefs: basePrefs,
    });
    const legacy2 = computeProjectFingerprintFromPrefs({
      projectId: 'proj_1',
      topic: 'JWST K2-18b',
      brief: 'Analyze recent infrared findings',
      prefs: changedPrefs,
    });
    assert.notEqual(legacy1, legacy2);
  });

  void test('2. Pipeline guard accepts matching researchFingerprint or legacy projectFingerprint', () => {
    const session = makeSession('fp_r1_match', {
      projectFingerprint: 'fp_v2_legacy',
      researchFingerprint: 'fp_r1_match',
      researchSnapshot: {
        ...makeSnapshot('g', 3, { fingerprint: 'fp_v2_legacy' }),
        planRequestId: 'req_disc_1',
        planFingerprint: 'fp_v2_legacy',
      },
      plan: makePlan({
        approvedFingerprint: 'fp_v2_legacy',
        followupUpdatedEngines: ['youtubeSearch'],
      }),
    });

    const stage1 = verifyStage1Authorization({ session, currentFingerprint: 'fp_r1_match' });
    assert.equal(stage1.authorized, true);

    const snapLink = verifySnapshotLinkage({
      session,
      snapshot: session.researchSnapshot,
      currentFingerprint: 'fp_r1_match',
      stage1Auth: stage1,
    });
    assert.equal(snapLink.linked, true);

    const rerun = verifyFollowupRerunAuthorization({ session, currentFingerprint: 'fp_r1_match' });
    assert.equal(rerun.authorized, true);

    const stepper = derivePipelineStepperState({
      session,
      currentFingerprint: 'fp_r1_match',
      gateSufficiencyMet: true,
    });
    assert.equal(stepper.hasStep1Done, true);
    assert.equal(stepper.hasStep2Done, true);
  });

  void test('3. mergeSnapshots deduplicates, caps at 200, and reports exact omittedCount', () => {
    const first = makeSnapshot('1', 140, { videoIdPrefix: 'uniq_a_' });
    const second = makeSnapshot('2', 120, { videoIdPrefix: 'uniq_b_' });
    const merged = mergeSnapshots(first, second);
    assert.ok(merged);

    assert.equal(merged.youtubeSearch.totalAvailable, 260);
    assert.equal(merged.youtubeSearch.includedCount, MERGED_ENGINE_RECORD_CAP);
    assert.equal(merged.youtubeSearch.omittedCount, 260 - MERGED_ENGINE_RECORD_CAP);
    assert.equal(merged.youtubeSearch.records.length, MERGED_ENGINE_RECORD_CAP);
  });

  void test('4. mergeProjectResearchSessions purges newly rejected items, keeps factClaims, and sets pendingRecuration', () => {
    const base = makeSession('fp_r1_m', {
      audit: {
        acceptedVideos: [
          {
            videoId: 'vid_a_0',
            title: 'Keep Me',
            url: 'https://www.youtube.com/watch?v=vid_a_0',
            channel: 'Space Lab',
            tab: 'youtubeSearch',
            reason: 'Relevant',
          },
          {
            videoId: 'vid_a_1',
            title: 'Drop Me',
            url: 'https://www.youtube.com/watch?v=vid_a_1',
            channel: 'Noise',
            tab: 'youtubeSearch',
            reason: 'Weak',
          },
        ],
        acceptedChannels: [],
        rejectedItems: [],
        webFindings: [],
        factClaims: [
          {
            claim: 'JWST operates at L2.',
            epistemicStatus: 'measured',
            evidenceRefs: ['vid_a_0'],
          },
        ],
        qualityPassed: true,
        refinementNeeded: false,
        completenessNoteFa: '',
      },
    });
    const incoming = makeSession('fp_r1_m', {
      workflowState: 'local_research_complete',
      researchSnapshot: makeSnapshot('new', 5, { videoIdPrefix: 'vid_new_' }),
      audit: {
        acceptedVideos: [],
        acceptedChannels: [],
        rejectedItems: [
          {
            tab: 'youtubeSearch',
            label: 'Drop Me',
            idOrHandle: 'vid_a_1',
            reason: 'Off-topic spam',
          },
        ],
        webFindings: [],
        factClaims: [
          {
            claim: 'JWST operates at L2.',
            epistemicStatus: 'measured',
            evidenceRefs: ['vid_a_0'],
          },
          {
            claim: 'Spectroscopy needs multiple transits.',
            epistemicStatus: 'measured',
            evidenceRefs: ['vid_a_0'],
          },
        ],
        qualityPassed: true,
        refinementNeeded: false,
        completenessNoteFa: '',
      },
    });

    const merged = mergeProjectResearchSessions(base, incoming);
    assert.deepEqual(
      merged.audit.acceptedVideos.map((v) => v.videoId),
      ['vid_a_0'],
    );
    assert.equal(merged.audit.factClaims?.length, 2);
    assert.equal(merged.pendingRecuration, true);
    assert.ok(merged.pendingRecurationReasonFa);
  });

  void test('5. compactResearchSessionsForStorage trims heavy nested blobs under byte budget', () => {
    const bigTranscript = 'spectrum '.repeat(6000);
    const heavySession = makeSession('fp_r1_compact');
    if (heavySession.researchSnapshot) {
      heavySession.researchSnapshot.channelAnalyzer.channels[0].analyzedVideos = Array.from(
        { length: 40 },
        (_, idx) => ({
          videoId: `ch_v_${idx}`,
          title: `Analyzed ${idx} ${'x'.repeat(200)}`,
          publishedAt: '2026-01-01T00:00:00Z',
          durationSeconds: 600,
          viewCount: 10000 + idx,
          viewsPerDay: 100,
          outlierRatio: 1.1,
          contentType: 'Long' as const,
        }),
      );
      heavySession.researchSnapshot.videoIntelligence = {
        status: 'ok',
        errors: [],
        records: Array.from({ length: 12 }, (_, idx) => ({
          videoId: `vi_${idx}`,
          title: `Video Intel ${idx}`,
          url: `https://www.youtube.com/watch?v=vi_${idx}`,
          channel: 'Space Lab',
          description: 'Sample description',
          transcriptSource: 'captions' as const,
          openingHook: 'Wait until you see this chart.',
          transcriptExcerpt: bigTranscript,
          wordCount: 6000,
          chapters: [],
          topComments: [],
          retrievedAt: '2026-02-01T00:00:00Z',
          fromCache: false,
        })),
      };
    }
    const compacted = compactResearchSessionsForStorage({ proj_heavy: heavySession }, 40_000);
    const size = JSON.stringify(compacted).length;
    assert.ok(
      size < 40_000 ||
        (compacted.proj_heavy.researchSnapshot?.videoIntelligence?.records.every(
          (r) => (r.transcriptExcerpt?.length ?? 0) < bigTranscript.length,
        ) ??
          false),
    );
    assert.equal(compacted.proj_heavy.audit.acceptedVideos.length, 1);
  });

  void test('6. Query sanitizer, Shorts-farm filter, duration parser, and quota estimator', () => {
    assert.equal(
      stripPersianForEnglishQuery('بررسی سیاره فراخورشیدی K2-18b JWST', 'exoplanet science'),
      'K2-18b JWST',
    );
    assert.equal(
      stripPersianForEnglishQuery('فقط فارسی بدون انگلیسی', 'JWST exoplanet'),
      'JWST exoplanet',
    );
    assert.equal(parseDurationLabelToSeconds('0:45'), 45);
    assert.equal(parseDurationLabelToSeconds('12:34'), 754);
    assert.equal(parseDurationLabelToSeconds('1:02:03'), 3723);
    assert.equal(parseDurationLabelToSeconds('PT14M20S'), 860);

    assert.equal(
      isLikelyShortsFarmOrOffTopicCandidate({
        videoTitle: 'Crazy space #shorts compilation',
        channelTitle: 'Shorts Clips Daily',
        durationSec: 32,
      }),
      true,
    );
    assert.equal(
      isLikelyShortsFarmOrOffTopicCandidate({
        videoTitle: 'JWST Exoplanet Atmosphere Spectrum Explained',
        channelTitle: 'Space Lab',
        durationSec: 780,
      }),
      false,
    );

    const estimate = estimateCoordinatorQuotaUnits(
      makePlan({ channelAnalyzerTargets: ['UC1', 'UC2'] }),
      false,
    );
    assert.ok(estimate.totalEstimatedUnits > 100);
  });

  void test('7. computeNextFollowupRoundIndex increments monotonically', () => {
    assert.equal(computeNextFollowupRoundIndex(undefined), 2);
    assert.equal(computeNextFollowupRoundIndex(0), 2);
    assert.equal(computeNextFollowupRoundIndex(1), 2);
    assert.equal(computeNextFollowupRoundIndex(2), 3);
    assert.equal(computeNextFollowupRoundIndex(5), 6);
  });

  void test('8. Discovery and Stage D packages preserve creatorSeedReferences, researchFingerprint, and creative lock', () => {
    const disc = buildDiscoveryRequestPackage({
      projectId: 'proj_1',
      topic: 'JWST K2-18b',
      brief: 'Exoplanet spectrum deep dive',
      roundIndex: 1,
      isAndroid: true,
      hasYouTubeApiKey: true,
      useResearchIdentityFingerprint: true,
      creatorSeedReferences: [
        {
          kind: 'article',
          id: 'st_1',
          title: 'NASA Webb Observation Notes',
          sourceOrChannel: 'NASA',
          url: 'https://science.nasa.gov/mission/webb',
        },
      ],
    });
    assert.match(disc.content, /NASA Webb Observation Notes/);
    assert.equal(disc.metadata.projectFingerprint, disc.metadata.researchFingerprint);

    const stageD = buildScriptAuditRequestPackage({
      projectId: 'proj_1',
      topic: 'JWST K2-18b',
      brief: 'Exoplanet spectrum deep dive',
      scriptText: 'Clean draft narration.',
      useResearchIdentityFingerprint: true,
      episodeBrief: {
        unfairAdvantageAngle: 'Lead with calibration noise before alien claims',
        keyPhysicalMechanisms: ['Transmission spectroscopy'],
        commonMisconceptions: ['Single spectral peak equals life'],
      },
    });
    assert.match(stageD.content, /Lead with calibration noise before alien claims/);
    assert.equal(stageD.metadata.projectFingerprint, stageD.metadata.researchFingerprint);
  });

  void test('9. Prompt compiler keeps attached project items, locks Shorts production, warns on pendingRecuration, and renders Python Scout rows', () => {
    const project: ResearchProject = {
      id: 'proj_1',
      name: 'JWST K2-18b',
      description: 'Check DMS claims',
      storyIds: ['st_1'],
      videoIds: ['vid_user_1'],
      createdAt: 1,
      updatedAt: 2,
    };
    const stories: Story[] = [
      {
        id: 'st_1',
        title: 'Webb Releases New Spectrum',
        url: 'https://science.nasa.gov/example',
        summary: 'A measured infrared transmission spectrum.',
        body: 'Webb recorded a new infrared transmission spectrum across multiple transits.',
        source: 'NASA',
        publisher: 'NASA',
        official: true,
        date: 1700000000000,
      },
    ];
    const videos: Video[] = [
      {
        id: 'vid_user_1',
        title: 'Original Reference Breakdown',
        channel: 'Astro Ref',
        date: '2026-01-01',
        duration: '10:00',
        description: 'Reference video analyzing K2-18b spectra.',
        stats: [{ label: 'Views', count: '90000' }],
      },
    ];
    const session = makeSession('fp_r1_test', {
      pendingRecuration: true,
      pendingRecurationReasonFa: 'نیاز به ممیزی مجدد',
    });
    if (session.researchSnapshot) {
      session.researchSnapshot.pythonScout = {
        ...session.researchSnapshot.pythonScout,
        status: 'ok',
        ok: true,
        includedCount: 1,
        totalAvailable: 1,
        records: [
          {
            'Video ID': 'py_1',
            Title: 'Python Outlier Row',
            Channel: 'Deep Space',
            Views: 120000,
            'Views/Sub': 4.2,
          },
        ],
      };
    }

    const p1 = buildProjectPrompt({
      project,
      stories,
      videos,
      annotations: {},
      timestampNotes: {},
      glossary: [],
      researchSession: session,
      workflow: 'phase1',
      mode: 'long',
      tone: 'scientific',
      audienceDepth: 'broad',
    });
    assert.match(p1.prompt, /Webb Releases New Spectrum/);
    assert.match(p1.prompt, /Python Outlier Row/);
    assert.match(p1.prompt, /PENDING STAGE B RE-CURATION WARNING/);

    const shortLocked = buildProjectPrompt({
      project,
      stories,
      videos,
      annotations: {},
      timestampNotes: {},
      glossary: [],
      researchSession: session,
      workflow: 'single',
      mode: 'short',
      targetLength: '30-45s',
      tone: 'scientific',
      audienceDepth: 'broad',
    });
    assert.match(shortLocked.prompt, /Channel Identity/i);
    assert.match(shortLocked.prompt, /CosyVoice 3/i);
    assert.match(shortLocked.prompt, /Positive Viral Engineering & Retention Blueprint/);
    assert.match(shortLocked.prompt, /75–115 words/);
  });

  void test('10. parsePhase1PackagingResponse extracts all 5 Phase 2 handoff fields', () => {
    const sample = `
### Option A: Calibration First
- **Title:** JWST Found a Signal — Why Chemists Are Waiting
- **Thumbnail Text:** HOLD THE HYPE
- **Thumbnail Visual:** Glowing exoplanet rim beside a flat dashed error bar
- **0–5s Spoken Hook:** One spectral bump lit up headlines, but the error bar tells a sharper story.
- **Recommended CosyVoice Opening Code:** [COSYVOICE B]

### Option B: Hidden Ocean
- Title: Did Webb Spot an Ocean World?
- Thumbnail Text: NOT SO FAST
- Thumbnail Visual: Deep ocean sphere fading into hazy cloud deck
- 0-5s Hook: Headlines promised an alien ocean; the telescope saw three overlapping clouds.
- Opening Code: D
`;
    const options = parsePhase1PackagingResponse(sample);
    assert.equal(options.length, 2);
    assert.equal(options[0].title, 'JWST Found a Signal — Why Chemists Are Waiting');
    assert.equal(options[0].thumbnailText, 'HOLD THE HYPE');
    assert.equal(options[0].openingCode, '[COSYVOICE B]');
    assert.equal(options[1].openingCode, '[COSYVOICE D]');
  });

  void test('11. Script extractor detects CosyVoice structure vs clean spoken text', () => {
    const spoken =
      'Wait for the spectrum to settle. Title: that phrase sounds dramatic, yet astronomers actually check the error bars first. They never trust a single blip.';
    const cosyFile = [
      'Winning Title: JWST Error Bars Explained',
      'Thumbnail Text: NOT SO FAST',
      'Thumbnail Visual: Clean 2D spectrum curve',
      '',
      '[00:00–00:25] | Section: Hook | Code: [COSYVOICE A] | Speaker: Mohsen | Speed: 1.00x',
      'Instruction: Read with calm documentary pacing.',
      `Text to synthesize: ${spoken}`,
    ].join('\n');

    assert.equal(isLikelyCosyVoiceProductionScript(cosyFile), true);
    assert.equal(isLikelyCosyVoiceProductionScript(spoken), false);
  });

  void test('12. extractJsonPayloadFromImportText recovers Markdown-escaped JSON and bidi/BOM marks while blocking prototype pollution and truncation', () => {
    const escapedAiReply =
      '\uFEFF\u200EHere is the result:\n' +
      '\\`\\`\\`json\n' +
      '\\{\n' +
      '  "packageType": "mohsen-scout-external-ai-response",\n' +
      '  "requestId": "disc\\_r1\\_test\\_abc123",\n' +
      '  "warnings": \\[\n' +
      '    "No live volume metric available."\n' +
      '  \\]\n' +
      '\\}\n' +
      '\\`\\`\\`';
    const parsed = extractJsonPayloadFromImportText(escapedAiReply);
    assert.equal(parsed.ok, true);
    if (parsed.ok) {
      assert.equal(parsed.data.requestId, 'disc_r1_test_abc123');
      assert.deepEqual(parsed.data.warnings, ['No live volume metric available.']);
    }

    // Prototype-pollution keys MUST still be blocked even after markdown unescape
    const poisoned = '\\{ "__proto__": \\{ "admin": true \\} \\}';
    const blocked = extractJsonPayloadFromImportText(poisoned);
    assert.equal(blocked.ok, false);
    if (!blocked.ok) {
      assert.match(blocked.error, /__proto__/);
    }

    // Truncated JSON reports an explicit truncation error
    const truncated = '{"packageType":"mohsen-scout-external-ai-response","limitations":["cut off';
    const truncRes = extractJsonPayloadFromImportText(truncated);
    assert.equal(truncRes.ok, false);
    if (!truncRes.ok) {
      assert.match(truncRes.error, /ناقص|بریده‌شده/);
    }
  });

  void test('13. requestId reuse override and acceptedRequestIds work cleanly while rejecting foreign IDs', () => {
    const discPkg1 = buildDiscoveryRequestPackage({
      projectId: 'proj_req',
      topic: 'Europa Ocean',
      useResearchIdentityFingerprint: true,
      requestId: 'disc_r1_fixed_id_01',
    });
    const discPkg2 = buildDiscoveryRequestPackage({
      projectId: 'proj_req',
      topic: 'Europa Ocean',
      useResearchIdentityFingerprint: true,
      requestId: 'disc_r1_fixed_id_02',
    });
    assert.equal(discPkg1.metadata.requestId, 'disc_r1_fixed_id_01');
    assert.equal(discPkg2.metadata.requestId, 'disc_r1_fixed_id_02');

    const fp = discPkg1.metadata.researchFingerprint ?? discPkg1.metadata.projectFingerprint;
    const responseBody = JSON.stringify({
      packageType: 'mohsen-scout-external-ai-response',
      schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
      requestId: 'disc_r1_fixed_id_01',
      projectFingerprint: fp,
      stage: 'discovery',
      roundIndex: 1,
      youtubeSearch: { query: 'Europa ocean JWST' },
      opportunityRadar: { query: 'Europa plume breakout' },
    });

    // Accepted via acceptedRequestIds even when latest package ID changed
    const accepted = validateAndImportDiscoveryResponse({
      rawText: responseBody,
      topic: 'Europa Ocean',
      expectedRequestId: 'disc_r1_fixed_id_02',
      acceptedRequestIds: ['disc_r1_fixed_id_01', 'disc_r1_fixed_id_02'],
      expectedProjectFingerprint: fp,
      expectedRoundIndex: 1,
    });
    assert.equal(accepted.ok, true);
    assert.equal(accepted.matchedRequestId, 'disc_r1_fixed_id_01');

    // Foreign ID MUST still be rejected
    const foreign = validateAndImportDiscoveryResponse({
      rawText: responseBody,
      topic: 'Europa Ocean',
      expectedRequestId: 'disc_r1_other_99',
      acceptedRequestIds: ['disc_r1_other_99'],
      expectedProjectFingerprint: fp,
      expectedRoundIndex: 1,
    });
    assert.equal(foreign.ok, false);

    // Follow-up & Stage D also accept acceptedRequestIds and return matchedRequestId
    const fupRes = validateAndImportFollowupResponse({
      rawText: JSON.stringify({
        packageType: 'mohsen-scout-external-ai-response',
        schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
        requestId: 'fup_r2_old',
        projectFingerprint: fp,
        stage: 'followup',
        roundIndex: 2,
        gapProgress: [{ gapId: 'gap_1', status: 'resolved', summary: 'Added NASA release.' }],
      }),
      expectedRequestId: 'fup_r2_new',
      acceptedRequestIds: ['fup_r2_old', 'fup_r2_new'],
      expectedProjectFingerprint: fp,
      expectedRoundIndex: 2,
    });
    assert.equal(fupRes.ok, true);
    assert.equal(fupRes.matchedRequestId, 'fup_r2_old');

    const audRes = validateAndImportScriptAuditResponse({
      rawText: JSON.stringify({
        packageType: 'mohsen-scout-external-ai-response',
        schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
        requestId: 'aud_r1_old',
        projectFingerprint: fp,
        stage: 'script_audit',
        overallScore: 86,
        humanScore: 84,
        rhythmScore: 88,
        epistemicScore: 90,
        ttsScore: 85,
        issues: [],
        fixPromptEn: '',
      }),
      expectedRequestId: 'aud_r1_new',
      acceptedRequestIds: ['aud_r1_old', 'aud_r1_new'],
      expectedProjectFingerprint: fp,
    });
    assert.equal(audRes.ok, true);
    assert.equal(audRes.matchedRequestId, 'aud_r1_old');
  });

  void test('14. Stage A, Stage B, Follow-up, and Stage D packages all require ONE downloadable .json file with no markdown escapes', () => {
    const fp = 'fp_r1_download_contract';
    const session = makeSession(fp);
    const disc = buildDiscoveryRequestPackage({
      projectId: 'proj_dl',
      topic: 'Magnetar Flares',
      useResearchIdentityFingerprint: true,
    });
    assert.ok(disc.content.includes('stage_a_discovery_response.json'));
    assert.ok(disc.content.includes('EXACTLY ONE downloadable UTF-8 JSON file'));
    assert.ok(disc.content.includes('ZERO Markdown backslash escapes'));

    const cur = buildCurationRequestPackage({
      projectId: 'proj_dl',
      topic: 'Magnetar Flares',
      snapshot: makeSnapshot('dl', 2),
      useResearchIdentityFingerprint: true,
    });
    assert.ok(cur.content.includes('stage_b_curation_response.json'));
    assert.ok(cur.content.includes('EXACTLY ONE downloadable UTF-8 JSON file'));

    const fup = buildFollowupRequestPackage({
      projectId: 'proj_dl',
      topic: 'Magnetar Flares',
      session,
      gaps: ['Need newer primary ApJ reference.'],
      useResearchIdentityFingerprint: true,
    });
    assert.ok(fup.content.includes('followup_r2_response.json'));
    assert.ok(fup.content.includes('EXACTLY ONE downloadable UTF-8 JSON file'));

    const audPkg = buildScriptAuditRequestPackage({
      projectId: 'proj_dl',
      topic: 'Magnetar Flares',
      scriptText: 'Short test script sentence.',
      useResearchIdentityFingerprint: true,
    });
    assert.ok(audPkg.content.includes('stage_d_script_audit_response.json'));
    assert.ok(audPkg.content.includes('EXACTLY ONE downloadable UTF-8 JSON file'));
  });

  void test('15. Android export uses direct MediaStore Downloads and FileProvider share before SAF, and UI exposes clean Copy/Download and Paste/Upload pairs', () => {
    const ioSrc = fs.readFileSync('lib/scout/text-file-io.ts', 'utf8');
    const dlIdx = ioSrc.indexOf('saveAndroidTextToDownloads');
    const streamIdx = ioSrc.indexOf('shareAndroidTextFile');
    const safIdx = ioSrc.indexOf('requestDirectoryPermissionsAsync');
    assert.ok(dlIdx > 0 && streamIdx > dlIdx && safIdx > streamIdx);

    const pipelineSrc = fs.readFileSync('components/scout/ManualResearchPipelineCard.tsx', 'utf8');
    assert.ok(pipelineSrc.includes('title="کپی"'));
    assert.ok(pipelineSrc.includes('title="دریافت"'));
    assert.ok(pipelineSrc.includes('title="چسباندن"'));
    assert.ok(pipelineSrc.includes('title="آپلود"'));
    assert.ok(pipelineSrc.includes('resolveReusableRequestId'));
    assert.ok(pipelineSrc.includes('collectAcceptedRequestIds'));

    const studioSrc = fs.readFileSync('components/scout/ProjectPromptStudio.tsx', 'utf8');
    assert.ok(studioSrc.includes('title="دریافت"'));
    assert.ok(studioSrc.includes('title="چسباندن"'));
    assert.ok(studioSrc.includes('title="آپلود"'));
    assert.ok(studioSrc.includes('storedResearchSession'));
    assert.ok(studioSrc.includes('phase1SafCandidates'));
    assert.ok(studioSrc.includes('scriptCheckSafCandidates'));
    assert.ok(studioSrc.includes('کپی مرجع هویت V2.1'));
    assert.ok(studioSrc.includes('کپی راهنمای صدای v4'));
    assert.equal(studioSrc.includes('Share.share'), false);
  });

  void test('16. mergeSnapshots preserves linkage metadata, buildFourEngineSnapshot handles sparse inputs, and Stage B accepts normalized label synonyms', () => {
    const fp = 'fp_r1_merge_test';
    const prevSnap: FourEngineResearchSnapshot = {
      ...makeSnapshot('prev', 1),
      planRequestId: 'disc_r1_keep_me',
      planFingerprint: fp,
      planSource: 'external_ai_validated',
    };
    const nextSnap: FourEngineResearchSnapshot = {
      ...makeSnapshot('next', 1),
      planRequestId: 'fup_r2_keep_me',
      planFingerprint: fp,
      planSource: 'external_ai_validated',
    };
    const merged = mergeSnapshots(prevSnap, nextSnap);
    assert.equal(merged?.planRequestId, 'fup_r2_keep_me');
    assert.equal(merged?.planFingerprint, fp);
    assert.equal(merged?.planSource, 'external_ai_validated');

    const sparse = buildFourEngineSnapshot({
      youtubeVideos: [],
      radarAnalysis: null,
      pythonTopic: 'Europa',
      pythonResponse: null,
      channelTargets: [],
      channelAnalyses: [],
      channelErrors: [],
      planRequestId: 'disc_r1_sparse',
      planFingerprint: fp,
      planSource: 'external_ai_validated',
    });
    assert.equal(sparse.planRequestId, 'disc_r1_sparse');

    const escapedWithDashAndParens =
      '\\{\\"packageType\\":\\"mohsen-scout-external-ai-response\\",\\"note\\":\\"2025\\-05 \\(JWST\\)\\"\\}';
    const recovered = extractJsonPayloadFromImportText(
      escapedWithDashAndParens.replaceAll('\\"', '"'),
    );
    assert.equal(recovered.ok, true);
    if (recovered.ok) {
      assert.equal(recovered.data.note, '2025-05 (JWST)');
    }

    const curPkg = buildCurationRequestPackage({
      projectId: 'proj_syn',
      topic: 'Europa Ocean',
      snapshot: nextSnap,
      useResearchIdentityFingerprint: true,
      requestId: 'cur_r1_syn',
    });
    const curFp = curPkg.metadata.researchFingerprint ?? curPkg.metadata.projectFingerprint;
    const firstYtId = nextSnap.youtubeSearch.records[0].videoId;
    const firstChId = nextSnap.channelAnalyzer.channels[0].channelId;

    const curationRes = validateAndImportCurationResponse({
      rawText: JSON.stringify({
        packageType: 'mohsen-scout-external-ai-response',
        schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
        requestId: 'cur_r1_syn',
        projectFingerprint: curFp,
        stage: 'curation',
        roundIndex: 1,
        qualityPassed: true,
        engineCoverage: [
          {
            engineId: 'youtubeSearch',
            receivedCount: nextSnap.youtubeSearch.records.length,
            relevantCount: 1,
            rejectedCount: Math.max(0, nextSnap.youtubeSearch.records.length - 1),
          },
          {
            engineId: 'opportunityRadar',
            receivedCount: nextSnap.opportunityRadar.records.length,
            relevantCount: 0,
            rejectedCount: nextSnap.opportunityRadar.records.length,
          },
          {
            engineId: 'pythonScout',
            receivedCount: nextSnap.pythonScout.records.length,
            relevantCount: 0,
            rejectedCount: nextSnap.pythonScout.records.length,
          },
          {
            engineId: 'channelAnalyzer',
            receivedCount: nextSnap.channelAnalyzer.channels.length,
            relevantCount: 1,
            rejectedCount: Math.max(0, nextSnap.channelAnalyzer.channels.length - 1),
          },
        ],
        selectedRecords: [
          {
            engineId: 'youtubeSearch',
            recordId: firstYtId,
            role: 'competitor',
            reason: 'Direct benchmark',
          },
          {
            engineId: 'channelAnalyzer',
            recordId: firstChId,
            role: 'authority_channel',
            reason: 'Channel reference',
          },
        ],
        externalSources: [
          {
            title: 'NASA Europa Release',
            url: 'https://science.nasa.gov/mission/europa-clipper/',
            publisher: 'NASA',
            sourceType: 'official_release',
            epistemicStatus: 'official_release',
          },
          {
            title: 'Preprint Model Study',
            url: 'https://arxiv.org/abs/2501.00001',
            publisher: 'arXiv',
            sourceType: 'arxiv_preprint',
            epistemicStatus: 'preliminary',
          },
        ],
        factClaims: [
          {
            claim: 'Europa tidal heating maintains a subsurface liquid water ocean.',
            epistemicStatus: 'official_release',
            evidenceRefs: ['https://science.nasa.gov/mission/europa-clipper/'],
          },
        ],
      }),
      expectedRequestId: 'cur_r1_syn',
      expectedProjectFingerprint: curFp,
      expectedRoundIndex: 1,
      snapshot: nextSnap,
    });
    assert.equal(curationRes.ok, true);
    assert.equal(curationRes.externalSources[0]?.sourceType, 'institutional');
    assert.equal(curationRes.externalSources[0]?.epistemicStatus, 'measured');
    assert.equal(curationRes.externalSources[1]?.sourceType, 'preprint');
    assert.equal(curationRes.externalSources[1]?.peerReviewed, false);
  });

  void test('17. Phase 1 parser extracts Opening CosyVoice code variants and two-file consistency stops clean footer labels without blank line', () => {
    const phase1Text = [
      '### Option A',
      '1. **Winning Title:** Why Europa Has Twice Earth Ocean Water',
      '- **Thumbnail Text:** BURIED OCEAN',
      '- **Thumbnail Visual:** Ice shell cracking over glowing blue plume',
      '- **0-5s Spoken Hook:** Two miles beneath frozen ice sits a global sea.',
      '- **Opening CosyVoice code:** C',
    ].join('\n');
    const parsed = parsePhase1PackagingResponse(phase1Text);
    assert.equal(parsed.length, 1);
    assert.equal(parsed[0]?.title, 'Why Europa Has Twice Earth Ocean Water');
    assert.equal(parsed[0]?.openingCode, '[COSYVOICE C]');

    const cosyNoBlankBeforeFooter = [
      'Title: Why Europa Hides an Ocean',
      'Thumbnail Text: BURIED OCEAN',
      '[00:00-00:15] | Section: Hook | Code: [COSYVOICE B] | Speaker: Mohsen | Speed: 1.00x',
      'Instruction: Speak with calm scientific intrigue.',
      'Text to synthesize: Jupiter squeezes Europa every orbit. That tidal friction melts ice below.',
      '[00:15-00:35] | Section: Mechanism | Code: [COSYVOICE D] | Speaker: Mohsen | Speed: 1.00x',
      'Instruction: Speak with steady documentary focus.',
      'Text to synthesize: Scientists spotted faint water plumes. New flybys will sample them.',
      'Description: Full breakdown.',
      '00:00 Hook',
      'Tags: Europa, NASA, ocean',
      'Hashtags: #Europa #Space',
    ].join('\n');
    const cleanMatching = [
      'Jupiter squeezes Europa every orbit. That tidal friction melts ice below.',
      'Scientists spotted faint water plumes. New flybys will sample them.',
    ].join('\n\n');

    assert.equal(isLikelyCosyVoiceProductionScript(cosyNoBlankBeforeFooter), true);
    assert.equal(isLikelyCosyVoiceProductionScript(cleanMatching), false);
  });

  void test('18. Stage 4 and Studio prompt gate fail closed across Stages 1->2->3->4 until all prerequisites pass', () => {
    const fp = 'fp_r1_stage4_lock';
    // Empty / Stage 1 package exported ONLY -> blocked at Stage 1
    const onlyPkgSession: ExternalResearchSession = {
      ...makeSession(fp),
      packages: [
        {
          requestId: 'req_disc_only',
          stage: 'discovery',
          roundIndex: 1,
          projectFingerprint: fp,
          researchFingerprint: fp,
          createdAt: '2026-02-01T00:00:00Z',
          schemaVersion: '2.0',
          packageVersion: '2.0',
          byteSize: 512,
        },
      ],
      imports: [],
      plan: makePlan({
        source: 'local_default',
        approvedRequestId: undefined,
        approvedFingerprint: fp,
      }),
      researchSnapshot: undefined,
    };
    const s4Blocked1 = verifyStage4Authorization({
      session: onlyPkgSession,
      currentFingerprint: fp,
    });
    assert.equal(s4Blocked1.authorized, false);
    assert.equal(s4Blocked1.blockedByStage, 1);

    const stepperBlocked1 = derivePipelineStepperState({
      session: onlyPkgSession,
      currentFingerprint: fp,
      gateSufficiencyMet: false,
    });
    assert.equal(stepperBlocked1.stage4Auth.authorized, false);
    assert.equal(stepperBlocked1.stage4Auth.blockedByStage, 1);

    // Stage 1 valid import, NO linked snapshot -> blocked at Stage 2
    const stage1DoneSession: ExternalResearchSession = {
      ...onlyPkgSession,
      imports: [
        {
          id: 'disc_req_disc_only',
          requestId: 'req_disc_only',
          stage: 'discovery',
          roundIndex: 1,
          projectFingerprint: fp,
          researchFingerprint: fp,
          importedAt: '2026-02-01T00:02:00Z',
          valid: true,
          errors: [],
          warnings: [],
        },
      ],
      plan: makePlan({
        source: 'external_ai_validated',
        approvedRequestId: 'req_disc_only',
        approvedRoundIndex: 1,
        approvedFingerprint: fp,
      }),
    };
    const s4Blocked2 = verifyStage4Authorization({
      session: stage1DoneSession,
      currentFingerprint: fp,
    });
    assert.equal(s4Blocked2.authorized, false);
    assert.equal(s4Blocked2.blockedByStage, 2);

    // Snapshot linked, NO Stage 3 curation -> blocked at Stage 3
    const stage2DoneSession: ExternalResearchSession = {
      ...stage1DoneSession,
      researchSnapshot: makeSnapshot('s2', 5, { requestId: 'req_disc_only', fingerprint: fp }),
    };
    const s4Blocked3 = verifyStage4Authorization({
      session: stage2DoneSession,
      currentFingerprint: fp,
    });
    assert.equal(s4Blocked3.authorized, false);
    assert.equal(s4Blocked3.blockedByStage, 3);

    const promptBlocked3 = verifyPromptGenerationAuthorization({
      promptSourceMode: 'research',
      session: stage2DoneSession,
      currentFingerprint: fp,
      gateSufficiencyMet: true,
    });
    assert.equal(promptBlocked3.authorized, false);
    assert.equal(promptBlocked3.missingStage, 3);

    // Stage 3 curation valid, gateSufficiencyMet=false -> Stage 4 UI unlocked, Studio blocked at Stage 4
    const stage3DoneSession: ExternalResearchSession = {
      ...stage2DoneSession,
      packages: [
        ...(stage2DoneSession.packages ?? []),
        {
          requestId: 'req_cur_1',
          stage: 'curation',
          roundIndex: 1,
          projectFingerprint: fp,
          researchFingerprint: fp,
          createdAt: '2026-02-01T00:05:00Z',
          schemaVersion: '2.0',
          packageVersion: '2.0',
          byteSize: 1024,
        },
      ],
      imports: [
        ...(stage2DoneSession.imports ?? []),
        {
          id: 'cur_req_cur_1',
          requestId: 'req_cur_1',
          stage: 'curation',
          roundIndex: 1,
          projectFingerprint: fp,
          researchFingerprint: fp,
          importedAt: '2026-02-01T00:07:00Z',
          valid: true,
          errors: [],
          warnings: [],
        },
      ],
    };
    const s4Unlocked = verifyStage4Authorization({
      session: stage3DoneSession,
      currentFingerprint: fp,
    });
    assert.equal(s4Unlocked.authorized, true);
    assert.equal(s4Unlocked.blockedByStage, null);

    const promptBlocked4 = verifyPromptGenerationAuthorization({
      promptSourceMode: 'research',
      session: stage3DoneSession,
      currentFingerprint: fp,
      gateSufficiencyMet: false,
    });
    assert.equal(promptBlocked4.authorized, false);
    assert.equal(promptBlocked4.missingStage, 4);

    // All 4 stages + gate pass -> Studio unlocked; Manual mode requires Stage 1 settings confirmation
    const promptUnlocked = verifyPromptGenerationAuthorization({
      promptSourceMode: 'research',
      session: stage3DoneSession,
      currentFingerprint: fp,
      gateSufficiencyMet: true,
    });
    assert.equal(promptUnlocked.authorized, true);
    assert.equal(promptUnlocked.missingStage, null);

    const manualLockedWithoutSettings = verifyPromptGenerationAuthorization({
      promptSourceMode: 'manual',
      session: null,
      currentFingerprint: fp,
      gateSufficiencyMet: false,
      stage1SettingsUnlocked: false,
    });
    assert.equal(manualLockedWithoutSettings.authorized, false);
    assert.equal(manualLockedWithoutSettings.missingStage, 1);

    const manualGateOk = verifyStage1SettingsGate({
      topic: 'JWST K2-18b',
      prefs: {
        workflow: 'single',
        mode: 'long',
        tone: 'casual',
        audienceDepth: 'broad',
        longLength: '12-15m',
        pillar: 'worlds_beyond_earth',
        narrativeMode: 'investigation',
        productionLevel: 'signature',
        persianStyle: 'natural',
        promptSourceMode: 'manual',
        manualTopic: 'JWST K2-18b',
        settingsConfirmedAt: Date.now(),
        updatedAt: Date.now(),
      },
    });
    assert.equal(manualGateOk.unlocked, true);

    const manualOkAfterConfirm = verifyPromptGenerationAuthorization({
      promptSourceMode: 'manual',
      session: null,
      currentFingerprint: fp,
      gateSufficiencyMet: false,
      stage1SettingsUnlocked: manualGateOk.unlocked,
    });
    assert.equal(manualOkAfterConfirm.authorized, true);
    assert.equal(manualOkAfterConfirm.mode, 'manual');
  });

  void test('19. Deterministic Internal Brain performs Persian concept expansion, coherence scoring, and cross-engine synthesis', () => {
    const profile = buildTopicSemanticProfile(
      'آیا زیر یخ قمر اروپا اقیانوس وجود دارد؟',
      'ماموریت Europa Clipper ناسا و شکاف‌های یخی',
    );
    assert.equal(profile.hasPersianInput, true);
    assert.ok(profile.mappedConcepts.some((c) => /europa/i.test(c)));
    assert.ok(profile.englishTopicSeed.toLowerCase().includes('europa'));

    const fallbacks = buildSmartEnglishFallbackQueries('ماده تاریک در کیهان', '', [
      'dark matter documentary',
    ]);
    assert.ok(fallbacks.length >= 2);
    assert.ok(fallbacks.every((q) => !hasPersianScriptInString(q)));
    assert.ok(!fallbacks.some((q) => q.toLowerCase() === 'dark matter documentary'));

    const relevantScore = scoreCandidateCoherence(profile, {
      title: 'NASA Europa Clipper Reveals Subsurface Ocean Evidence Under Ice',
      channel: 'Astrum',
      durationSec: 840,
      views: 320_000,
      viewsPerSub: 1.8,
    });
    const offTopicScore = scoreCandidateCoherence(profile, {
      title: 'Europa League Final Highlights 2026 | Real Madrid vs Arsenal',
      channel: 'SportsTV',
      durationSec: 320,
      views: 900_000,
    });
    assert.equal(relevantScore.isRelevant, true);
    assert.equal(relevantScore.isNoise, false);
    assert.ok(relevantScore.score > offTopicScore.score + 30);
    assert.equal(offTopicScore.isNoise, true);

    // Cross-engine synthesis finds corroborated video, top documentary channel, and audience questions
    const baseSnap = makeSnapshot('brain', 1);
    const synSnap: FourEngineResearchSnapshot = {
      ...baseSnap,
      youtubeSearch: {
        ...baseSnap.youtubeSearch,
        query: 'europa moon subsurface ocean nasa',
        records: [
          {
            ...baseSnap.youtubeSearch.records[0],
            videoId: 'vid_eur_1',
            title: 'Why Europa Hides an Ocean Twice Earth Size',
            channel: 'Astrum',
            channelId: 'UC_astrum_test',
            views: 420_000,
          },
          {
            ...baseSnap.youtubeSearch.records[0],
            videoId: 'vid_noise_1',
            title: 'Europa League Match Highlights Football',
            channel: 'MatchHub',
            channelId: 'UC_noise_test',
            views: 800_000,
          },
        ],
      },
      opportunityRadar: {
        ...baseSnap.opportunityRadar,
        query: 'europa clipper ocean plume',
        records: [
          {
            videoId: 'vid_eur_1',
            url: 'https://www.youtube.com/watch?v=vid_eur_1',
            title: 'Why Europa Hides an Ocean Twice Earth Size',
            channel: 'Astrum',
            channelId: 'UC_astrum_test',
            publishedAt: '2026-01-10T00:00:00Z',
            views: 420_000,
            viewsPerDay: 6000,
            subscribers: 200_000,
            viewsPerSub: 2.1,
            durationSeconds: 860,
            engagementRatePct: 4.5,
            momentumScore: 88,
            band: 'breakout',
            relativeToMedian: 3.2,
            baselineKind: 'topic_median',
            sampleConfidence: 'high',
            query: 'europa clipper ocean plume',
            retrievedAt: '2026-02-01T00:00:00Z',
          },
        ],
      },
      videoIntelligence: {
        status: 'ok',
        errors: [],
        records: [
          {
            videoId: 'vid_eur_1',
            title: 'Why Europa Hides an Ocean Twice Earth Size',
            url: 'https://www.youtube.com/watch?v=vid_eur_1',
            channel: 'Astrum',
            description: 'Subsurface liquid ocean evidence under Europa ice.',
            topComments: [
              'How thick is the ice shell above the liquid ocean on Europa?',
              'Nice video!',
            ],
            chapters: [{ timestamp: '00:00', title: 'Ice Shell Puzzle' }],
            openingHook: 'Tidal heating keeps water liquid beneath kilometers of ice.',
            transcriptExcerpt: 'Tidal heating keeps water liquid beneath kilometers of ice.',
            wordCount: 9,
            transcriptSource: 'captions',
            retrievedAt: '2026-02-01T00:00:00Z',
            fromCache: false,
          },
        ],
      },
    };

    const report = synthesizeFourEngineBrain({
      snapshot: synSnap,
      topic: 'قمر اروپا و اقیانوس پنهان',
    });
    assert.equal(report.corroboratedVideos.length, 1);
    assert.equal(report.corroboratedVideos[0]?.videoId, 'vid_eur_1');
    assert.equal(report.rankedChannels[0]?.title, 'Astrum');
    assert.equal(report.audienceQuestions.length, 1);
    assert.ok(report.audienceQuestions[0]?.includes('ice shell'));
    assert.equal(report.engineMetrics.youtubeSearch.noiseCount, 1);

    const formattedForAi = formatFourEngineSnapshotForExternalAi(synSnap);
    const parsedFormatted: unknown = JSON.parse(formattedForAi);
    assert.equal(
      typeof parsedFormatted === 'object' &&
        parsedFormatted !== null &&
        'localBrainPreAnalysis' in parsedFormatted,
      false,
    );
  });

  void test('20. WorkspaceBrain assesses cross-tab cache hits, topic drift, next action, and coordinator ranks corroborated channels first', () => {
    const proj: ResearchProject = {
      id: 'p_brain',
      name: 'Europa Ocean',
      description: 'NASA Europa Clipper subsurface ocean science',
      storyIds: [],
      videoIds: [],
      createdAt: 1700000000000,
      updatedAt: 1700000000000,
    };
    const nowMs = 1_750_000_000_000;
    const assessment = assessWorkspaceBrainState({
      project: proj,
      prefs: {
        workflow: 'single',
        mode: 'long',
        longLength: '12-15m',
        tone: 'scientific',
        audienceDepth: 'deep',
        pillar: 'worlds_beyond_earth',
        narrativeMode: 'investigation',
        productionLevel: 'standard',
        settingsConfirmedAt: nowMs - 1000,
        updatedAt: nowMs - 1000,
      },
      session: null,
      currentFingerprint: 'fp_r1_proj_brain',
      hasYtKey: true,
      nowMs,
      tabCaches: {
        lastSearch: {
          query: 'NASA Europa subsurface ocean',
          options: {
            order: 'relevance',
            duration: 'medium',
            days: 365,
            count: 25,
          },
          items: [
            {
              id: 'v1',
              title: 'Europa Ocean Discovery',
              description: 'Subsurface liquid ocean evidence on Europa.',
              channel: 'Astrum',
              channelId: 'UC1',
              date: '2026-01-01T00:00:00Z',
              duration: '12:00',
              stats: [{ label: 'Views', count: '100K' }],
            },
          ],
          savedAt: nowMs - 3600_000,
        },
        lastRadar: {
          query: 'Cooking pasta italian recipe',
          order: 'viewCount',
          duration: 'medium',
          days: 365,
          items: [
            {
              id: 'v2',
              title: 'Best Pasta Sauce Recipe',
              description: 'Homemade Italian pasta sauce.',
              channel: 'ChefLab',
              channelId: 'UC2',
              date: '2026-01-01T00:00:00Z',
              duration: '08:00',
              stats: [{ label: 'Views', count: '900K' }],
            },
          ],
          savedAt: nowMs - 3600_000,
        },
      },
    });
    assert.equal(assessment.matchedCacheCount, 1);
    assert.equal(assessment.engineTabMatches[0]?.status, 'matched_fresh');
    assert.equal(assessment.engineTabMatches[1]?.status, 'different_topic');
    assert.equal(assessment.nextAction.target, 'stage1_export');

    // Coordinator ranks relevant corroborated channels ahead of off-topic channels
    const ytList: Video[] = [
      {
        id: 'off1',
        title: 'Best Gaming PC Build 2026',
        description: 'RTX gaming pc build guide.',
        channel: 'TechNoise',
        channelId: 'UC_NOISE_1',
        date: '2026-01-02T00:00:00Z',
        duration: '10:00',
        stats: [{ label: 'Views', count: '500K' }],
      },
      {
        id: 'rel1',
        title: 'Europa Clipper Ice Shell Ocean Mechanism',
        description: 'NASA Europa Clipper tidal heating and ocean chemistry.',
        channel: 'DeepSpaceChannel',
        channelId: 'UC_SPACE_1',
        date: '2026-01-05T00:00:00Z',
        duration: '14:00',
        stats: [{ label: 'Views', count: '150K' }],
      },
    ];
    const discovered = discoverTopChannelsFromLocalData({
      ytVideos: ytList,
      radarAnalysis: null,
      pythonResponse: null,
      existingTargets: [],
      topic: 'Europa Ocean NASA',
    });
    assert.equal(discovered.targets[0], 'UC_SPACE_1');
  });

  void test('21. UI wiring enforces Stage 4 gate, Studio prompt lock, and cross-tab brain visibility', () => {
    const pipelineSrc = fs.readFileSync('components/scout/ManualResearchPipelineCard.tsx', 'utf8');
    assert.ok(pipelineSrc.includes('verifyStage4Authorization'));
    assert.ok(pipelineSrc.includes('assessWorkspaceBrainState'));
    assert.ok(pipelineSrc.includes('buildTopicSemanticProfile'));

    const studioSrc = fs.readFileSync('components/scout/ProjectPromptStudio.tsx', 'utf8');
    assert.ok(studioSrc.includes('verifyPromptGenerationAuthorization'));
    assert.ok(studioSrc.includes('assessWorkspaceBrainState'));
    assert.ok(studioSrc.includes('!promptAuth.authorized'));

    const librarySrc = fs.readFileSync('app/(tabs)/library.tsx', 'utf8');
    assert.ok(librarySrc.includes('assessWorkspaceBrainState'));
    assert.ok(librarySrc.includes('projectBrains'));
  });

  function hasPersianScriptInString(input: string): boolean {
    return /[\u0600-\u06FF]/.test(input);
  }
})();

// --- Pipeline Fixes ---
(() => {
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
          {
            engineId: 'youtubeSearch',
            videoId: 'abc123def45',
            role: 'outlier',
            note: 'Strong hook',
          },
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
      assert.equal(
        PERSIAN_CHAR_RE.test(pkg.content),
        false,
        `${label} contains Persian characters`,
      );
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
      capturedAt: Date.UTC(2026, 11, 1),
    });
    assert.equal(PERSIAN_CHAR_RE.test(built.prompt), false);
    assert.equal(built.isLarge, false);
    assert.ok(built.prompt.includes(idNoGate));
    assert.ok(
      built.prompt.includes(
        buildOptimizedCosyVoiceMasterText(built.embeddedCosyVoiceCodes, { includeFixes: false }),
      ),
    );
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
})();

// --- Pipeline 10 Fixes ---
(() => {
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
    const allowSection =
      built.prompt.split('### Verified URL Allowlist')[1]?.split('\n\n')[0] ?? '';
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

  void test('Prompt rebalancing — authentic V2.1 narrative guidance present without invented 70/20/10 and all 17 CosyVoice A–Q match master v4.0 verbatim', () => {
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
    assert.ok(built.prompt.includes('Show How We Know'));
    assert.ok(
      built.prompt.includes(
        'Wonder -> Question -> Evidence -> Discovery / Explanation -> Understanding',
      ),
    );
    assert.equal(built.prompt.includes('70 / 20 / 10'), false);
    assert.equal(built.prompt.includes('70/20/10'), false);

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
})();

// --- End-to-End Fixes ---
(() => {
  void test('Topic semantic profile filters YouTube title filler stopwords out of coreTerms', () => {
    const profile = buildTopicSemanticProfile("Europa's Hidden Ocean: What We Actually Know");
    assert.ok(profile.coreTerms.includes('ocean'));
    assert.ok(profile.coreTerms.includes('hidden'));
    assert.equal(profile.coreTerms.includes('we'), false);
    assert.equal(profile.coreTerms.includes('actually'), false);
    assert.equal(profile.coreTerms.includes('know'), false);
  });

  void test('Stage D template includes roundIndex and unambiguous safety-score aliases', () => {
    const pkg = buildScriptAuditRequestPackage({
      projectId: 'proj_d_test',
      topic: "Europa's Hidden Ocean",
      scriptText: 'Short sample script for template check.',
      useResearchIdentityFingerprint: true,
      requestId: 'audit_r1_test_01',
      createdAt: '2026-12-26T12:00:00Z',
    });
    assert.match(pkg.content, /"roundIndex": 1/);
    assert.match(pkg.content, /"policySafetyScore": 0/);
    assert.match(pkg.content, /"humanAuthenticityScore": 0/);
    assert.match(pkg.content, /100 = BEST \/ COMPLETELY SAFE/);

    const imported = validateAndImportScriptAuditResponse({
      rawText: JSON.stringify({
        packageType: 'mohsen-scout-external-ai-response',
        schemaVersion: '2.0.0',
        requestId: pkg.metadata.requestId,
        projectFingerprint: pkg.metadata.projectFingerprint,
        stage: 'script_audit',
        roundIndex: 1,
        overallScore: 92,
        humanScore: 94,
        rhythmScore: 90,
        epistemicScore: 95,
        ttsScore: 92,
        policySafetyScore: 96,
        humanAuthenticityScore: 91,
        policyRiskScore: 96,
        detectionRiskScore: 91,
        parityScore: 100,
        dimensionScores: {
          perplexityNaturalness: 93,
          burstinessMacroCadence: 90,
          structuralAntiFingerprint: 94,
          humanCreatorVoice: 95,
          antiTemplateMonetization: 96,
          disclosureAndLicensing: 95,
          epistemicAndShowHowWeKnow: 95,
          acousticProsodyCosyVoice: 92,
          twoFileParityCleanliness: 100,
          hookAndRetentionEnergy: 92,
          seoSpokenHierarchy: 90,
          factAndUnitRigor: 96,
        },
        livePolicyChecks: ['YPP Inauthentic Content PASS'],
        postProductionNotes: ['Native English reviewer check'],
        verdictLabel: 'pass',
        summary: 'Strong broadcast-ready episode.',
        correctionSummary: '',
        issues: [],
        fixPromptEn: '',
        warnings: [],
      }),
      expectedRequestId: pkg.metadata.requestId,
      expectedProjectFingerprint: pkg.metadata.projectFingerprint,
      expectedRoundIndex: 1,
    });
    assert.equal(imported.ok, true);
    assert.equal(imported.errors.length, 0);
    assert.equal(imported.warnings.length, 0);
  });

  void test('buildProjectPrompt deduplicates official URL counts, scopes Act Beat Map to active targetLength, aligns fallback order, and includes V2.1 Appendix A checks', () => {
    const sameUrls = [
      'https://www.science.org/doi/10.1126/science.289.5483.1340',
      'https://science.nasa.gov/mission/europa-clipper/',
    ];
    const session: ExternalResearchSession = {
      topic: "Europa's Hidden Ocean",
      workflowState: 'ready_for_prompt',
      resolvedPillar: 'worlds_beyond_earth',
      resolvedNarrativeMode: 'investigation',
      selectedCosyCodes: ['A', 'B', 'G', 'N', 'F', 'Q'],
      roundsCompleted: 1,
      sufficiencyMet: true,
      sufficiencyStatus: 'sufficient',
      sufficiencyReason: 'OK',
      projectFingerprint: 'fp_r1_test1234',
      researchFingerprint: 'fp_r1_test1234',
      plan: {
        rationaleFa: 'Test',
        source: 'external_ai_validated',
        youtubeSearch: {
          query: 'Europa ocean NASA',
          order: 'relevance',
          duration: 'medium',
          days: 0,
          count: 30,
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
          count: 30,
          language: 'en',
          region: '',
        },
        pythonScout: {
          enabled: true,
          topic: 'Europa ocean',
          since: 'year',
          length: 'any',
          sort: 'breakout',
          maxResults: 30,
        },
        channelAnalyzerTargets: [],
        videoIntelEnabled: true,
        videoIntelMaxVideos: 3,
        externalWebResearchQueries: [],
        warnings: [],
      },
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
        webFindings: sameUrls.map((url, idx) => ({
          title: `Finding ${idx + 1}`,
          url,
          sourceName: 'NASA',
          publishedOrYear: '2024',
          keyFact: 'Summary',
          epistemicStatus: 'measured',
          verificationStatus: 'local_verified',
        })),
        episodeBrief: {
          unfairAdvantageAngle: 'Magnetic detective twist',
          keyPhysicalMechanisms: ['Induced magnetic field'],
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
      externalSources: sameUrls.map((url, idx) => ({
        title: `Source ${idx + 1}`,
        url: `${url}/`, // trailing slash difference should still deduplicate!
        publisher: 'NASA',
        sourceType: 'institutional',
        publishedAt: '2024-10-14',
        snippet: 'Snippet',
        supportsClaim: 'Claim',
        caveats: '',
        epistemicStatus: 'measured',
        isPreprint: false,
        peerReviewed: false,
      })),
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
        webSources: 2,
        externalSourcesAccepted: 2,
        invalidRefsRejected: 0,
        localRuns: 0,
        cachedRuns: 0,
        failedRuns: 0,
      },
      completedAt: '2026-12-26T12:00:00Z',
    };

    const built = buildProjectPrompt({
      project: {
        id: 'proj_dedup',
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
      researchSession: session,
    });

    // 1) 2 unique URLs mirrored in webFindings + externalSources must count as 2, NOT 4!
    const officialGap = built.audit.gaps.find((g) => g.id === 'no-official-source');
    assert.ok(officialGap);
    assert.match(officialGap.labelFa, /^2 منبع رسمی/);
    const sourceGap = built.audit.gaps.find((g) => g.id === 'no-stories');
    assert.ok(sourceGap);
    assert.match(sourceGap.labelFa, /^2 منبع یکتای وب/);

    // 2) Only active 8-10m Act Beat Map & matching WPM example appear (no 12-15m/18-25m bloat!)
    assert.match(built.prompt, /Active Act Beat Map \(`8-10m`\)/);
    assert.doesNotMatch(built.prompt, /18-25m` = \*\*2,700–3,800w/);
    assert.match(built.prompt, /1,350w ≈ `08:53`/);

    // 3) V2.1 Appendix A Pre-Upload Checks present in Compact Production Card
    assert.match(built.prompt, /Natron 2\.5\.0 export check/);
    assert.match(built.prompt, /10–15 min continuous voice test/);
    assert.match(built.prompt, /native English media reviewer check/);

    // 4) CosyVoice-only [breath] portability warning present
    assert.match(built.prompt, /allowed ONLY for CosyVoice 3/);
    // 5) Fallback delimiters match File 1 (CosyVoice) -> File 2 (Clean)
    const cosyIdx = built.prompt.indexOf('=== COSYVOICE_TIMED_SCRIPT_START ===');
    const cleanIdx = built.prompt.indexOf('=== CLEAN_TTS_SCRIPT_START ===');
    assert.ok(cosyIdx > 0 && cleanIdx > cosyIdx);
  });

  void test('allowShorts permits legitimate science channels named Shorts while blocking spam farms', () => {
    assert.equal(
      isLikelyShortsFarmOrOffTopicCandidate({
        channelTitle: 'NASA Shorts',
        videoTitle: 'Enceladus Ice Plumes Explained #shorts',
        durationSec: 52,
        allowShorts: true,
      }),
      false,
    );
    assert.equal(
      isLikelyShortsFarmOrOffTopicCandidate({
        channelTitle: 'NASA Shorts',
        videoTitle: 'Enceladus Ice Plumes Explained',
        durationSec: 52,
        allowShorts: false,
      }),
      true,
    );
    assert.equal(
      isLikelyShortsFarmOrOffTopicCandidate({
        channelTitle: 'Space Daily Clips',
        videoTitle: 'Enceladus Ice Plumes #shorts',
        durationSec: 52,
        allowShorts: true,
      }),
      true,
    );
    assert.equal(
      isLikelyShortsFarmOrOffTopicCandidate({
        channelTitle: 'Cosmos TikTok Edits',
        videoTitle: 'Saturn Moon Fact #shorts',
        durationSec: 45,
        allowShorts: true,
      }),
      true,
    );
  });

  void test('buildProjectPrompt excludes unpublished arXiv preprints from official institutional source counts', () => {
    const session: ExternalResearchSession = {
      topic: "Enceladus's Hidden Ocean",
      workflowState: 'ready_for_prompt',
      resolvedPillar: 'worlds_beyond_earth',
      resolvedNarrativeMode: 'investigation',
      selectedCosyCodes: ['A', 'B', 'G', 'N', 'F', 'Q'],
      roundsCompleted: 1,
      sufficiencyMet: true,
      sufficiencyStatus: 'sufficient',
      sufficiencyReason: 'OK',
      projectFingerprint: 'fp_r1_enc_test',
      researchFingerprint: 'fp_r1_enc_test',
      plan: {
        rationaleFa: 'Test',
        source: 'external_ai_validated',
        youtubeSearch: {
          query: 'Enceladus ocean NASA',
          order: 'relevance',
          duration: 'medium',
          days: 0,
          count: 30,
          language: 'en',
          region: '',
          definition: 'any',
          caption: 'any',
          eventType: 'any',
        },
        opportunityRadar: {
          query: 'Enceladus plume mystery',
          order: 'viewCount',
          duration: 'any',
          days: 365,
          count: 30,
          language: 'en',
          region: '',
        },
        pythonScout: {
          enabled: true,
          topic: 'Enceladus ocean',
          since: 'year',
          length: 'any',
          sort: 'breakout',
          maxResults: 30,
        },
        channelAnalyzerTargets: [],
        videoIntelEnabled: false,
        videoIntelMaxVideos: 0,
        externalWebResearchQueries: [],
        warnings: [],
      },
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
        webFindings: [
          {
            title: 'Unpublished arXiv preprint on Enceladus plumes',
            url: 'https://arxiv.org/abs/2601.12345',
            sourceName: 'arXiv',
            sourceType: 'preprint',
            publishedOrYear: '2026',
            keyFact: 'Preliminary model.',
            epistemicStatus: 'hypothesis',
            isPreprint: true,
            peerReviewed: false,
            verificationStatus: 'ai_reported_unverified',
          },
          {
            title: 'Cassini Enceladus Overview',
            url: 'https://science.nasa.gov/mission/cassini/science/enceladus/',
            sourceName: 'NASA Science',
            sourceType: 'institutional',
            publishedOrYear: '2024',
            keyFact: 'NASA mission facts.',
            epistemicStatus: 'measured',
            isPreprint: false,
            peerReviewed: false,
            verificationStatus: 'local_verified',
          },
        ],
        episodeBrief: {
          unfairAdvantageAngle: 'Cassini tasted an alien ocean through a geyser',
          keyPhysicalMechanisms: ['Tidal heating', 'Ice plume ejection'],
          commonMisconceptions: [],
          openQuestions: [],
          recommendedTitles: [],
          recommendedHooks: [],
          seoPrimaryKeywords: ['Enceladus ocean'],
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
        webSources: 2,
        externalSourcesAccepted: 0,
        invalidRefsRejected: 0,
        localRuns: 0,
        cachedRuns: 0,
        failedRuns: 0,
      },
      completedAt: '2026-12-27T12:00:00Z',
    };

    const built = buildProjectPrompt({
      project: {
        id: 'proj_enc_preprint',
        name: "Enceladus's Hidden Ocean",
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
      researchSession: session,
    });

    const officialGap = built.audit.gaps.find((g) => g.id === 'no-official-source');
    assert.ok(officialGap);
    assert.match(officialGap.labelFa, /^1 منبع رسمی/);
    assert.doesNotMatch(officialGap.labelFa, /arXiv/i);

    const sourceGap = built.audit.gaps.find((g) => g.id === 'no-stories');
    assert.ok(sourceGap);
    assert.match(sourceGap.labelFa, /^2 منبع یکتای وب/);
  });

  void test('Stage D word-budget hint reuses TARGET_WORD_BUDGETS from channel-blueprint.ts', () => {
    const pkgLong = buildScriptAuditRequestPackage({
      projectId: 'proj_wb_long',
      topic: 'Enceladus Ocean',
      scriptText: 'Short sample script.',
      prefs: { mode: 'long', longLength: '8-10m', updatedAt: 1 },
      useResearchIdentityFingerprint: true,
      requestId: 'audit_wb_1',
      createdAt: '2026-12-27T12:00:00Z',
    });
    assert.ok(pkgLong.content.includes(TARGET_WORD_BUDGETS['8-10m'].targetWordsEn));

    const pkgShort = buildScriptAuditRequestPackage({
      projectId: 'proj_wb_short',
      topic: 'Enceladus Short',
      scriptText: 'Short sample script.',
      prefs: { mode: 'short', shortLength: '30-45s', updatedAt: 1 },
      useResearchIdentityFingerprint: true,
      requestId: 'audit_wb_2',
      createdAt: '2026-12-27T12:00:00Z',
    });
    assert.ok(pkgShort.content.includes(TARGET_WORD_BUDGETS['30-45s'].targetWordsEn));
  });

  void test('Studio key-based state reset, deduped persistPrefs, ManualResearchPipelineCard step-3/fingerprint/pruning, and CI test script parity', async () => {
    const [routeSrc, studioSrc, cardSrc, pkgRaw, testFiles] = await Promise.all([
      readFile(new URL('../app/project-prompt.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/ProjectPromptStudio.tsx', import.meta.url), 'utf8'),
      readFile(
        new URL('../components/scout/ManualResearchPipelineCard.tsx', import.meta.url),
        'utf8',
      ),
      readFile(new URL('../package.json', import.meta.url), 'utf8'),
      readdir(new URL('.', import.meta.url)),
    ]);

    // 1) ProjectPromptStudio resets transient local states cleanly via key={activeProject.id} remount (no setState-in-effect)
    assert.match(routeSrc, /<ProjectPromptStudio\s+key=\{activeProject\.id\}/);
    assert.doesNotMatch(studioSrc, /useEffect\(\(\) => \{\s*setManualTranslateNote\(''\);/);
    // 2) Uses story.source display name before raw site URL
    assert.match(studioSrc, /sourceOrChannel:\s*story\.source\s*\|\|\s*story\.publisher/);
    // 3) No duplicate setXxx(...); persistPrefs(...) in ProjectPromptStudio
    assert.doesNotMatch(
      studioSrc,
      /set(?:Workflow|Mode|Tone|AudienceDepth|LongLength|ShortLength|Pillar|NarrativeMode|ProductionLevel|PersianStyle|IncludeProjectLinksInManual|CustomFocus|ManualTopic|ManualBrief)\([^)]*\);\s*persistPrefs\(/,
    );
    // 4) Strict blocking Manual-mode settings lock until required settings are chosen & confirmed
    assert.ok(studioSrc.includes('stage1SettingsGate'));
    assert.match(studioSrc, /پرامپت خروجی تا انتخاب و ثبت تنظیمات دستی قفل است/);

    // 5) ManualResearchPipelineCard fixes Step 3 / Stage B Persian copy slips
    assert.doesNotMatch(
      cardSrc,
      /منتظر پاسخ مرحله ۲|ممیزی مرحله ۲ ثبت شد|پاسخ مرحله ۲ رد شد|پاسخ مرحله ۲ ثبت شد|بسته مرحله ۲ را به AI/,
    );
    // 6) applyImportedText uses targetFingerprint (never closure-captured fingerprint)
    const applyStart = cardSrc.indexOf('const applyImportedText = async (');
    const applyEnd = cardSrc.indexOf('const handlePickFileForStage =', applyStart);
    assert.ok(applyStart > 0 && applyEnd > applyStart);
    const applyBody = cardSrc.slice(applyStart, applyEnd);
    assert.ok(applyBody.includes('targetFingerprint'));
    assert.doesNotMatch(
      applyBody,
      /currentFingerprint:\s*fingerprint\b|expectedProjectFingerprint:\s*fingerprint\b|projectFingerprint:\s*fingerprint\b|researchFingerprint:\s*fingerprint\b/,
    );
    // 7) Re-curation prunes factClaims whose evidenceRefs were rejected
    assert.ok(cardSrc.includes('isRefRejectedOnRecuration'));
    assert.ok(cardSrc.includes('mergedFactClaimsOnRecuration'));

    // 8) Every tests/*.test.ts file is listed in package.json "test" script
    const parsedPkg: unknown = JSON.parse(pkgRaw);
    assert.ok(
      parsedPkg &&
        typeof parsedPkg === 'object' &&
        'scripts' in parsedPkg &&
        parsedPkg.scripts &&
        typeof parsedPkg.scripts === 'object' &&
        'test' in parsedPkg.scripts &&
        typeof parsedPkg.scripts.test === 'string',
      'package.json must contain a scripts.test string',
    );
    const testScript = parsedPkg.scripts.test;
    const allTestFiles = testFiles.filter((f) => f.endsWith('.test.ts')).sort();
    for (const file of allTestFiles) {
      assert.ok(
        testScript.includes(`tests/${file}`),
        `CI test script in package.json is missing tests/${file}`,
      );
    }
  });

  void test('Dynamic live-policy/SEO framing, Phase 2 winner lock, Short/Titles ESA licensing, and Stage D 152 WPM calibration', () => {
    const stageA = buildDiscoveryRequestPackage({
      projectId: 'proj_live_policy',
      topic: 'Enceladus Phosphorus Discovery',
      prefs: { mode: 'long', longLength: '8-10m', updatedAt: 1 },
      useResearchIdentityFingerprint: true,
      requestId: 'disc_live_1',
      createdAt: '2026-12-27T12:00:00Z',
    });
    assert.match(stageA.content, /never assume historical rules stayed static/i);

    const stageD = buildScriptAuditRequestPackage({
      projectId: 'proj_live_policy',
      topic: 'Enceladus Phosphorus Discovery',
      scriptText: 'A tiny icy moon hides an ocean.',
      cleanScriptText: 'A tiny icy moon hides an ocean.',
      cosyVoiceScriptText:
        'Instruction: Hook\nText to synthesize: A tiny icy moon hides an ocean.\n',
      prefs: { mode: 'long', longLength: '8-10m', updatedAt: 1 },
      useResearchIdentityFingerprint: true,
      requestId: 'audit_live_1',
      createdAt: '2026-12-27T12:00:00Z',
    });
    assert.match(stageD.content, /strictly as a starting historical baseline/i);
    assert.match(stageD.content, /cumulative spoken words ÷ ~152 WPM/i);
    assert.match(stageD.content, /CC BY-SA 3\.0 IGO/);
    assert.match(stageD.content, /CC BY 4\.0/);

    const baseProject = {
      id: 'proj_live_policy',
      name: 'Enceladus Phosphorus Discovery',
      description: 'Cassini plume grains reveal phosphate salts.',
      storyIds: [],
      videoIds: [],
      createdAt: 1735300000000,
      updatedAt: 1735300000000,
    };

    for (const [label, opts] of [
      ['long', { mode: 'long' as const, workflow: 'single' as const }],
      ['phase1', { mode: 'long' as const, workflow: 'phase1' as const }],
      [
        'phase2',
        {
          mode: 'long' as const,
          workflow: 'phase2' as const,
          selectedAngle: "Why Saturn's Tiny Ice Moon Just Triggered a Habitability Paradox",
          selectedOpeningHook:
            'Five hundred kilometers wide, yet Cassini tasted phosphorus in its plumes.',
          selectedOpeningCode: 'B' as const,
        },
      ],
      ['short', { mode: 'short' as const, workflow: 'single' as const }],
      ['titles', { mode: 'titles' as const, workflow: 'single' as const }],
      ['audit', { mode: 'audit' as const, workflow: 'single' as const }],
    ] as const) {
      const built = buildProjectPrompt({
        project: baseProject,
        stories: [],
        videos: [],
        annotations: {},
        timestampNotes: {},
        mode: opts.mode,
        workflow: opts.workflow,
        tone: 'storytelling',
        selectedAngle: 'selectedAngle' in opts ? opts.selectedAngle : undefined,
        selectedOpeningHook: 'selectedOpeningHook' in opts ? opts.selectedOpeningHook : undefined,
        selectedOpeningCode: 'selectedOpeningCode' in opts ? opts.selectedOpeningCode : undefined,
        capturedAt: 1735300000000,
      });

      assert.equal(
        /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(built.prompt),
        false,
        `${label} prompt must contain zero Persian leakage`,
      );

      if (opts.workflow !== 'phase1') {
        assert.match(
          built.prompt,
          /CC BY-SA 3\.0 IGO/,
          `${label} must include ESA CC BY-SA 3.0 IGO`,
        );
        assert.match(built.prompt, /CC BY 4\.0/, `${label} must include ESA/Webb CC BY 4.0`);
        assert.match(
          built.prompt,
          /Verify Current Live Updates First|Baseline Reference/i,
          `${label} must frame SEO/policy as live-verified baseline`,
        );
      } else {
        assert.match(built.prompt, /Live SEO & Policy Hygiene/i);
      }

      if (opts.workflow === 'phase2') {
        assert.match(built.prompt, /LOCKED WINNER CONTRACT \(ZERO RE-PITCHING\)/);
        assert.match(built.prompt, /Five hundred kilometers wide/);
      }
    }
  });

  void test('formatFourEngineSnapshotForPrompt and buildProjectPrompt tolerate missing VideoIntelligence chapters/topComments arrays', () => {
    const legacyVi: VideoIntelligenceRecord = {
      videoId: 'vid_legacy_1',
      title: 'Enceladus Legacy Telemetry Clip',
      url: 'https://youtube.com/watch?v=vid_legacy_1',
      channel: 'Space Archive',
      description: 'Cassini magnetometer summary',
      transcriptSource: 'unavailable',
      openingHook: 'Why did Saturn magnetic lines bend?',
      transcriptExcerpt: null,
      wordCount: 0,
      chapters: [],
      topComments: [],
      retrievedAt: '2026-12-27T12:00:00Z',
      fromCache: false,
    };
    Reflect.deleteProperty(legacyVi, 'chapters');
    Reflect.deleteProperty(legacyVi, 'topComments');

    const snapshot: FourEngineResearchSnapshot = {
      collectedAt: '2026-12-27T12:00:00Z',
      freshness: 'live',
      youtubeSearch: {
        status: 'ok',
        query: 'enceladus ocean',
        retrievedAt: '2026-12-27T12:00:00Z',
        fromCache: false,
        totalAvailable: 0,
        includedCount: 0,
        omittedCount: 0,
        records: [],
      },
      opportunityRadar: {
        status: 'ok',
        query: 'enceladus ocean',
        methodology: 'outlier',
        medianViews: null,
        medianViewsPerDay: null,
        retrievedAt: '2026-12-27T12:00:00Z',
        fromCache: false,
        totalAvailable: 0,
        includedCount: 0,
        omittedCount: 0,
        records: [],
      },
      pythonScout: {
        status: 'skipped',
        topic: 'enceladus ocean',
        ok: true,
        retrievedAt: '2026-12-27T12:00:00Z',
        fromCache: false,
        totalAvailable: 0,
        includedCount: 0,
        omittedCount: 0,
        warnings: [],
        records: [],
      },
      channelAnalyzer: {
        status: 'ok',
        targetIds: [],
        retrievedAt: '2026-12-27T12:00:00Z',
        fromCache: false,
        totalAvailable: 0,
        includedCount: 0,
        omittedCount: 0,
        errors: [],
        channels: [],
      },
      videoIntelligence: {
        status: 'ok',
        records: [legacyVi],
        errors: [],
      },
    };

    const formatted = formatFourEngineSnapshotForPrompt(snapshot);
    assert.ok(formatted.some((line) => line.includes('vid_legacy_1')));

    const session: ExternalResearchSession = {
      topic: 'Enceladus Ocean',
      workflowState: 'ready_for_prompt',
      resolvedPillar: 'worlds_beyond_earth',
      resolvedNarrativeMode: 'investigation',
      selectedCosyCodes: ['B', 'M', 'D', 'K', 'E', 'F', 'G', 'Q'],
      roundsCompleted: 1,
      sufficiencyMet: true,
      sufficiencyStatus: 'sufficient',
      sufficiencyReason: 'OK',
      projectFingerprint: 'fp_legacy_vi',
      plan: {
        source: 'external_ai_validated',
        rationaleFa: 'Test',
        youtubeSearch: {
          query: 'enceladus ocean',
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
          query: 'enceladus ocean',
          order: 'viewCount',
          duration: 'any',
          days: 365,
          count: 10,
          language: 'en',
          region: '',
        },
        pythonScout: {
          enabled: false,
          topic: 'enceladus ocean',
          since: 'year',
          length: 'any',
          sort: 'breakout',
          maxResults: 10,
        },
        channelAnalyzerTargets: [],
        videoIntelEnabled: true,
        videoIntelMaxVideos: 3,
        externalWebResearchQueries: [],
        warnings: [],
      },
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
          unfairAdvantageAngle: 'Archival phosphate detective twist',
          keyPhysicalMechanisms: ['Tidal heating'],
          commonMisconceptions: [],
          openQuestions: [],
          recommendedTitles: [],
          recommendedHooks: [],
          seoPrimaryKeywords: ['Enceladus ocean'],
          disambiguatedSearchQueries: [],
          persianSummaryFa: 'خلاصه تست',
          executiveSummary: 'Summary',
        },
      },
      researchSnapshot: snapshot,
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
      completedAt: '2026-12-27T12:00:00Z',
    };

    const promptResult = buildProjectPrompt({
      project: {
        id: 'proj_legacy_vi',
        name: 'Enceladus Ocean',
        description: 'Cassini magnetometer evidence',
        storyIds: [],
        videoIds: [],
        createdAt: 1735300000000,
        updatedAt: 1735300000000,
      },
      stories: [],
      videos: [],
      annotations: {},
      timestampNotes: {},
      mode: 'long',
      workflow: 'single',
      tone: 'storytelling',
      researchSession: session,
      capturedAt: 1735300000000,
    });

    assert.match(promptResult.prompt, /vid_legacy_1/);
  });
})();

// --- Script Audit Upgrade ---
(() => {
  const PERSIAN_RE = /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
  const NOW = 1_760_000_000_000;

  void test('two-file buildScriptAuditRequestPackage emits ONLY raw scripts + 12-dimension live-search external AI protocol with zero offline bias and zero Persian text', () => {
    const cleanScript =
      'A single spectrum from JWST sparked headlines about life on K2-18b. That number needs one important footnote before we jump to aliens.';
    const cosyScript = [
      '[00:00–00:12] [COSYVOICE A — Opening Hook]',
      'Instruction: Read with calm, curious authority and a measured documentary pace.',
      'Text to synthesize: A single spectrum from JWST sparked headlines about life on K2-18b. [PAUSE] Extra drift sentence.',
    ].join('\n');

    const pkg = buildScriptAuditRequestPackage({
      projectId: 'proj_audit_2file',
      topic: 'JWST K2-18b Biosignature Claims',
      brief: 'Separate measured infrared dips from model assumptions.',
      scriptText: `${cleanScript}\n\n${cosyScript}`,
      cleanScriptText: cleanScript,
      cosyVoiceScriptText: cosyScript,
      useResearchIdentityFingerprint: true,
    });

    // Strict English-only invariant
    assert.equal(PERSIAN_RE.test(pkg.content), false);

    // Separate raw file blocks injected cleanly
    assert.match(pkg.content, /File 1 — Clean TTS Narration \(`clean_tts_script\.txt`\)/);
    assert.match(
      pkg.content,
      /File 2 — CosyVoice 3 Timed Production Script \(`cosyvoice_production_script\.txt`\)/,
    );
    assert.ok(pkg.content.includes(cleanScript));
    assert.ok(pkg.content.includes('Extra drift sentence.'));

    // Zero offline bias: MUST NOT contain any offline scores, regex metrics, or pre-computed parity report
    assert.doesNotMatch(pkg.content, /Offline Dimension Scores/);
    assert.doesNotMatch(pkg.content, /BurstinessStdDev=/);
    assert.doesNotMatch(pkg.content, /Local Offline Audit Baseline/);
    assert.doesNotMatch(pkg.content, /Local Two-File Parity/);

    // Mandatory live web search + 12-dimension rubric + WP:AISIGNS + YouTube Inauthentic Content + CosyVoice + silent deliverable + 100/100 loop
    assert.match(pkg.content, /Mandatory Live Web Search Before Scoring/);
    assert.match(pkg.content, /12-Dimension Deep Inspection Rubric/);
    assert.match(pkg.content, /dimensionScores/);
    assert.match(pkg.content, /postProductionNotes/);
    assert.match(pkg.content, /Inauthentic Content/);
    assert.match(pkg.content, /noun-swap test/i);
    assert.match(pkg.content, /WP:AISIGNS/);
    assert.match(pkg.content, /negative parallelisms/i);
    assert.match(pkg.content, /Stack of No/i);
    assert.match(pkg.content, /Rule of Three/i);
    assert.match(pkg.content, /sibilant/i);
    assert.match(pkg.content, /SILENT AUDIT ONLY — ZERO CONVERSATIONAL COMMENTARY/);
    assert.match(pkg.content, /100\/100/);
    assert.match(pkg.content, /"policySafetyScore": 0/);
    assert.match(pkg.content, /"humanAuthenticityScore": 0/);
    assert.equal(pkg.content.includes('"policyRiskScore":'), false);
    assert.equal(pkg.content.includes('"detectionRiskScore":'), false);
    assert.match(pkg.content, /parityScore/);
    assert.match(pkg.content, /livePolicyChecks/);
    assert.match(pkg.content, /BOTH.*corrected downloadable.*files/i);
  });

  void test('validateAndImportScriptAuditResponse stays backwards-compatible and parses new deep-audit fields + resilient category aliases', () => {
    const pkg = buildScriptAuditRequestPackage({
      projectId: 'proj_schema',
      topic: 'Magnetar Starquakes',
      scriptText: 'Short sample script for schema check.',
      useResearchIdentityFingerprint: true,
    });

    // 1) Minimal legacy response still succeeds
    const legacyJson = JSON.stringify({
      packageType: PACKAGE_TYPE_RESPONSE,
      schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
      requestId: pkg.metadata.requestId,
      projectFingerprint: pkg.metadata.projectFingerprint,
      stage: 'script_audit',
      overallScore: 84,
      humanScore: 82,
      rhythmScore: 85,
      epistemicScore: 88,
      ttsScore: 81,
      summary: 'Strong base draft.',
      issues: [
        {
          severity: 'warning',
          category: 'rhythm',
          title: 'Uniform sentence length',
          detail: 'Vary sentence lengths more.',
        },
      ],
      fixPromptEn: 'Rewrite with higher burstiness.',
    });
    const legacyRes = validateAndImportScriptAuditResponse({
      rawText: legacyJson,
      expectedRequestId: pkg.metadata.requestId,
      expectedProjectFingerprint: pkg.metadata.projectFingerprint,
    });
    assert.equal(legacyRes.ok, true);
    assert.equal(legacyRes.result?.overallScore, 84);
    assert.equal(legacyRes.result?.policyRiskScore, undefined);

    // 2) Full deep-audit response with alias categories & severities succeeds
    const richJson = JSON.stringify({
      packageType: PACKAGE_TYPE_RESPONSE,
      schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
      requestId: pkg.metadata.requestId,
      projectFingerprint: pkg.metadata.projectFingerprint,
      stage: 'script_audit',
      overallScore: 76,
      humanScore: 71,
      rhythmScore: 78,
      epistemicScore: 84,
      ttsScore: 73,
      policyRiskScore: 89,
      detectionRiskScore: 68,
      parityScore: 95,
      dimensionScores: {
        perplexityNaturalness: 74,
        burstinessMacroCadence: 79,
        structuralAntiFingerprint: 69,
        humanCreatorVoice: 77,
        antiTemplateMonetization: 91,
        disclosureAndLicensing: 96,
        epistemicAndShowHowWeKnow: 85,
        acousticProsodyCosyVoice: 76,
        twoFileParityCleanliness: 95,
        hookAndRetentionEnergy: 84,
        seoSpokenHierarchy: 88,
        factAndUnitRigor: 92,
      },
      livePolicyChecks: ['Checked YouTube Inauthentic Content YPP guidance'],
      postProductionNotes: ['Add 180ms pause before the starquake energy figure'],
      correctionSummary: 'Remove negative parallelisms and shorten paragraph 3.',
      verdictLabel: 'Needs one humanization pass',
      summary: 'Close to publication grade.',
      issues: [
        {
          severity: 'high',
          category: 'youtube_policy',
          title: 'Add measurement method cue',
          detail: 'Explain how X-ray timing revealed the starquake.',
        },
        {
          severity: 'low',
          category: 'sibilance',
          title: 'Dense s-cluster',
          detail: 'Break up consecutive sibilants.',
        },
      ],
      fixPromptEn: 'Apply all fixes and return both files.',
    });
    const richRes = validateAndImportScriptAuditResponse({
      rawText: richJson,
      expectedRequestId: pkg.metadata.requestId,
      expectedProjectFingerprint: pkg.metadata.projectFingerprint,
    });
    assert.equal(richRes.ok, true);
    assert.equal(richRes.result?.policyRiskScore, 89);
    assert.equal(richRes.result?.detectionRiskScore, 68);
    assert.equal(richRes.result?.parityScore, 95);
    assert.equal(richRes.result?.dimensionScores?.perplexityNaturalness, 74);
    assert.equal(richRes.result?.dimensionScores?.factAndUnitRigor, 92);
    assert.deepEqual(richRes.result?.postProductionNotes, [
      'Add 180ms pause before the starquake energy figure',
    ]);
    assert.deepEqual(richRes.result?.livePolicyChecks, [
      'Checked YouTube Inauthentic Content YPP guidance',
    ]);
    assert.equal(richRes.result?.issues[0]?.severity, 'critical');
    assert.equal(richRes.result?.issues[0]?.category, 'epistemic');
    assert.equal(richRes.result?.issues[1]?.severity, 'info');
    assert.equal(richRes.result?.issues[1]?.category, 'cosyvoice');
  });

  void test('final prompt strengthens Inauthentic Content and WP:AISIGNS humanization rules across Full, Phase 1, and Phase 2 while staying under 48,000 chars', () => {
    const project: ResearchProject = {
      id: 'p_humanize_all_modes',
      name: 'Rogue Black Holes',
      description: 'Gravitational-wave recoil velocities in merging galaxies.',
      storyIds: [],
      videoIds: [],
      createdAt: NOW,
      updatedAt: NOW,
    };

    for (const workflow of ['single', 'phase1', 'phase2'] as const) {
      const built = buildProjectPrompt({
        project,
        stories: [],
        videos: [],
        annotations: {},
        timestampNotes: {},
        mode: 'long',
        workflow,
        tone: 'scientific',
        audienceDepth: 'broad',
        capturedAt: NOW,
      });
      assert.equal(PERSIAN_RE.test(built.prompt), false, `Persian leak in ${workflow}`);
      assert.ok(
        built.charCount < LARGE_PROMPT_CHAR_LIMIT,
        `${workflow} exceeded 48,000 chars (${built.charCount})`,
      );
      assert.match(built.prompt, /WP:AISIGNS/, `Missing WP:AISIGNS in ${workflow}`);
      assert.match(
        built.prompt,
        /Inauthentic Content/,
        `Missing Inauthentic Content in ${workflow}`,
      );
      assert.match(
        built.prompt,
        /negative parallelisms/i,
        `Missing negative parallelisms in ${workflow}`,
      );
    }
  });
})();

// --- Viral Continuity Upgrade ---
(() => {
  const NOW_ISO = '2026-12-26T10:00:00.000Z';
  const NOW_MS = Date.parse(NOW_ISO);
  const PERSIAN_RE = /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

  const BROAD_SEED_PROJECT: ResearchProject = {
    id: 'p-broad-black-holes',
    name: 'Black Holes',
    description: 'Broad seed topic — AI must pick the strongest viral sub-topic itself.',
    storyIds: [],
    videoIds: [],
    createdAt: NOW_MS,
    updatedAt: NOW_MS,
  };

  function makeEmptySnapshot(): FourEngineResearchSnapshot {
    return {
      collectedAt: NOW_ISO,
      freshness: 'live',
      youtubeSearch: {
        status: 'ok',
        query: 'black holes',
        retrievedAt: NOW_ISO,
        fromCache: false,
        totalAvailable: 0,
        includedCount: 0,
        omittedCount: 0,
        records: [],
      },
      opportunityRadar: {
        status: 'ok',
        query: 'black hole anomaly',
        methodology: 'viewsPerSub/median',
        medianViews: null,
        medianViewsPerDay: null,
        retrievedAt: NOW_ISO,
        fromCache: false,
        totalAvailable: 0,
        includedCount: 0,
        omittedCount: 0,
        records: [],
      },
      pythonScout: {
        status: 'ok',
        topic: 'black holes',
        ok: true,
        retrievedAt: NOW_ISO,
        fromCache: false,
        totalAvailable: 0,
        includedCount: 0,
        omittedCount: 0,
        warnings: [],
        records: [],
      },
      channelAnalyzer: {
        status: 'ok',
        targetIds: [],
        retrievedAt: NOW_ISO,
        fromCache: false,
        totalAvailable: 0,
        includedCount: 0,
        omittedCount: 0,
        errors: [],
        channels: [],
      },
    };
  }

  function makeSession(snap: FourEngineResearchSnapshot): ExternalResearchSession {
    return {
      topic: BROAD_SEED_PROJECT.name,
      workflowState: 'curation_response_validated',
      resolvedPillar: 'defies_expectations',
      resolvedNarrativeMode: 'investigation',
      selectedCosyCodes: ['B', 'E', 'F', 'P'],
      roundsCompleted: 1,
      sufficiencyMet: false,
      sufficiencyStatus: 'partially_sufficient',
      sufficiencyReason: 'Need sharper breakout angle',
      projectFingerprint: 'fp_test_v2',
      activeRequestId: 'req_test_1',
      plan: {
        source: 'user_override',
        rationaleFa: '',
        youtubeSearch: {
          query: 'black holes',
          order: 'relevance',
          duration: 'any',
          days: 0,
          count: 30,
          language: 'en',
          region: '',
        },
        opportunityRadar: {
          query: 'black hole anomaly',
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
        channelAnalyzerTargets: [],
      },
      audit: {
        acceptedVideos: [],
        acceptedChannels: [],
        rejectedItems: [],
        crossEngineInsights: [],
        channelInsights: [],
        factClaims: [],
        candidateAngles: [],
        titleAndHookSignals: [],
        scienceGaps: [],
        productionResearchNeeds: [],
        unresolvedClaimRefsCount: 0,
        missingRequirements: [],
        webFindings: [],
        qualityPassed: false,
        completenessNoteFa: '',
        refinementNeeded: true,
      },
      researchSnapshot: snap,
      externalSources: [],
      searchQueries: ['black holes'],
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
      completedAt: NOW_ISO,
    };
  }

  void test('Compact Short, Titles, and Phase 1 keep core DNA & policy while shrinking significantly vs Long', () => {
    const longSingle = buildProjectPrompt({
      project: BROAD_SEED_PROJECT,
      stories: [],
      videos: [],
      annotations: {},
      timestampNotes: {},
      mode: 'long',
      workflow: 'single',
      tone: 'scientific',
      capturedAt: NOW_MS,
    });

    const shortSingle = buildProjectPrompt({
      project: BROAD_SEED_PROJECT,
      stories: [],
      videos: [],
      annotations: {},
      timestampNotes: {},
      mode: 'short',
      workflow: 'single',
      tone: 'mindblowing',
      capturedAt: NOW_MS,
    });

    const titlesMode = buildProjectPrompt({
      project: BROAD_SEED_PROJECT,
      stories: [],
      videos: [],
      annotations: {},
      timestampNotes: {},
      mode: 'titles',
      workflow: 'single',
      tone: 'storytelling',
      capturedAt: NOW_MS,
    });

    const phase1 = buildProjectPrompt({
      project: BROAD_SEED_PROJECT,
      stories: [],
      videos: [],
      annotations: {},
      timestampNotes: {},
      mode: 'long',
      workflow: 'phase1',
      tone: 'scientific',
      capturedAt: NOW_MS,
    });

    assert.ok(longSingle.prompt.length < LARGE_PROMPT_CHAR_LIMIT);
    assert.equal((longSingle.prompt.match(/\[COSYVOICE [A-Q] —/g) ?? []).length, 17);
    assert.ok(longSingle.prompt.includes('V2.1 — FULL OPTIMIZED'));

    assert.ok(shortSingle.prompt.includes('V2.1 — COMPACT CORE'));
    assert.ok(shortSingle.prompt.includes('FOCUSED SET'));
    const shortCosyCount = (shortSingle.prompt.match(/\[COSYVOICE [A-Q] —/g) ?? []).length;
    assert.ok(
      shortCosyCount >= 3 && shortCosyCount <= 5,
      `expected 3-5 codes, got ${shortCosyCount}`,
    );
    assert.ok(
      shortSingle.prompt.length < longSingle.prompt.length - 10_000,
      `short (${shortSingle.prompt.length}) should be >10k chars leaner than long (${longSingle.prompt.length})`,
    );

    for (const [label, out] of [
      ['titles', titlesMode],
      ['phase1', phase1],
    ] as const) {
      assert.ok(out.prompt.includes('V2.1 — COMPACT CORE'), `${label} must use compact identity`);
      assert.equal(
        out.prompt.includes('COSYVOICE 3 OPENING-CODE QUICK MAP'),
        false,
        `${label} must omit CosyVoice quick map`,
      );
      assert.equal(
        out.prompt.includes('MASTER REFERENCE 2 — COSYVOICE 3 VOICE-DELIVERY MASTER'),
        false,
        `${label} must omit full CosyVoice master`,
      );
      assert.ok(
        out.prompt.length < 24_000,
        `${label} should stay lean (<24k chars), got ${out.prompt.length}`,
      );
    }

    for (const [label, out] of [
      ['short', shortSingle],
      ['titles', titlesMode],
      ['phase1', phase1],
    ] as const) {
      assert.equal(PERSIAN_RE.test(out.prompt), false, `${label} must stay English-only`);
      assert.ok(out.prompt.includes('Show How We Know'), `${label} keeps Show How We Know`);
      assert.ok(out.prompt.includes('CC BY 4.0'), `${label} keeps ESA/Webb CC BY 4.0`);
      assert.ok(out.prompt.includes('Inauthentic Content'), `${label} keeps monetization policy`);
      assert.ok(out.prompt.includes('WP:AISIGNS'), `${label} keeps humanization rules`);
    }
  });

  void test('Phase 1 and Phase 2 connect seamlessly and Single includes internal 3-angle winner lock', () => {
    const phase1 = buildProjectPrompt({
      project: BROAD_SEED_PROJECT,
      stories: [],
      videos: [],
      annotations: {},
      timestampNotes: {},
      mode: 'long',
      workflow: 'phase1',
      tone: 'scientific',
      capturedAt: NOW_MS,
    });

    const phase2 = buildProjectPrompt({
      project: BROAD_SEED_PROJECT,
      stories: [],
      videos: [],
      annotations: {},
      timestampNotes: {},
      mode: 'long',
      workflow: 'phase2',
      tone: 'scientific',
      capturedAt: NOW_MS,
    });

    const single = buildProjectPrompt({
      project: BROAD_SEED_PROJECT,
      stories: [],
      videos: [],
      annotations: {},
      timestampNotes: {},
      mode: 'long',
      workflow: 'single',
      tone: 'scientific',
      capturedAt: NOW_MS,
    });

    assert.ok(phase1.prompt.includes('PART 1 OF 2 — CONNECTED PACKAGING PICKER ONLY'));
    assert.ok(phase1.prompt.includes('CONTINUITY CONTRACT (PART 1 -> PART 2 HANDOFF)'));
    assert.ok(phase1.prompt.includes('Primary SEO Keyword + 3 Seed Tags'));
    assert.equal(phase1.prompt.includes('Recommended CosyVoice Opening Code'), true);
    assert.equal(
      phase1.prompt.includes('MASTER REFERENCE 2 — COSYVOICE 3 VOICE-DELIVERY MASTER'),
      false,
    );

    assert.ok(phase2.prompt.includes('PART 2 OF 2 — CONTINUE FROM PHASE 1 & WRITE PURE SCRIPT'));
    assert.ok(phase2.prompt.includes('PHASE 1 -> PHASE 2 CONTINUITY'));
    assert.equal((phase2.prompt.match(/\[COSYVOICE [A-Q] —/g) ?? []).length, 17);
    assert.ok(phase2.prompt.length < LARGE_PROMPT_CHAR_LIMIT);

    assert.ok(single.prompt.includes('YOU OWN THE VIRAL SUB-TOPIC (NEVER BLAME A BROAD SEED)'));
    assert.ok(single.prompt.includes('Internal 3-Angle Winner Lock'));
    assert.equal((single.prompt.match(/\[COSYVOICE [A-Q] —/g) ?? []).length, 17);
  });

  void test('Stage A, B, and C packages embed broad-topic viral expansion and sub-topic tournament without Persian leaks', () => {
    const stageA = buildDiscoveryRequestPackage({
      projectId: BROAD_SEED_PROJECT.id,
      topic: BROAD_SEED_PROJECT.name,
      isAndroid: true,
      createdAt: NOW_ISO,
    });

    const snap = makeEmptySnapshot();
    const stageB = buildCurationRequestPackage({
      projectId: BROAD_SEED_PROJECT.id,
      topic: BROAD_SEED_PROJECT.name,
      snapshot: snap,
      createdAt: NOW_ISO,
    });

    const stageC = buildFollowupRequestPackage({
      projectId: BROAD_SEED_PROJECT.id,
      topic: BROAD_SEED_PROJECT.name,
      session: makeSession(snap),
      gaps: ['Need sharper breakout paradox angle and primary source paper.'],
      createdAt: NOW_ISO,
    });

    assert.ok(stageA.content.includes('Broad-Topic Viral Expansion & Breakout Hunting Protocol'));
    assert.ok(stageA.content.includes('4 viral curiosity lenses'));
    assert.equal(PERSIAN_RE.test(stageA.content), false);

    assert.ok(stageB.content.includes('Evidence-Scored Viral Sub-Topic Tournament'));
    assert.ok(stageB.content.includes('5 viral gates'));
    assert.equal(PERSIAN_RE.test(stageB.content), false);

    assert.ok(stageC.content.includes('Viral Breakout Pivot Rule'));
    assert.equal(PERSIAN_RE.test(stageC.content), false);
  });

  void test('AccordionCard removes Reanimated entering animations to prevent Android tab-switch crashes', () => {
    const accordionPath = path.resolve('components/scout/library/AccordionCard.tsx');
    const src = fs.readFileSync(accordionPath, 'utf8');
    assert.equal(src.includes('react-native-reanimated'), false);
    assert.equal(src.includes('entering={FadeIn'), false);
  });
})();

// --- Entertainment & Tone Fixes ---
(() => {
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
      assert.equal(
        WRONG_VISUAL_FILE_LEAK_RE.test(`${t.label} ${t.voiceProfile} ${t.avoid}`),
        false,
      );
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
      assert.match(
        doc,
        /Scientific at Its Core, Cinematic in Experience, Playful When Appropriate/,
      );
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
    assert.match(stageD.content, /~152 wpm/);
    assert.doesNotMatch(stageD.content, /24–36 word explanations/);
    assert.match(stageD.content, /NO fixed joke quota/);
    assert.match(stageD.content, /prominent AI-generated music/);
    assert.match(stageD.content, /local GGUF\/C\+\+ test BEFORE production/);
  });
})();
