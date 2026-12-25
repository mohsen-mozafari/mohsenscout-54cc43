import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { z } from 'zod';
import {
  readAllResearchSectionsStrict,
  setMetaValueStrict,
  writeResearchSections,
  type ResearchSectionKey,
} from './db';
import { recordDiagnostic } from './crash-log';
import { recordStorageRetry, recordStorageWriteError } from './perf-metrics';
import { storagePool } from './scheduler';
import { storySchema } from './feed';
import { sources, type Desk, type Source } from './sources';
import { URL } from './urls';
import { defaultOptions, type Options, type Video } from './youtube';
import type { GeminiResearchResult, ProjectStudioPrefs } from './gemini-types';
import { mergeProjectResearchResults } from './research-quality-helpers';
import type { ChannelDataset } from './vendor/tubescope/types';
import {
  DAILY_YOUTUBE_QUOTA_LIMIT,
  DAILY_YOUTUBE_SEARCH_LIMIT,
  DEFAULT_GLOSSARY,
  PRODUCTION_TAGS,
  emptyQuotaBuckets,
  isSameSavedSearch,
  quotaUsageToday,
  savedSearchKey,
  todayKey,
  type GlossaryEntry,
  type ItemAnnotation,
  type LastChannelAnalysisSession,
  type LastPythonScoutSession,
  type LastRadarSession,
  type LastSearchSession,
  type ProjectLiveResearchCacheEntry,
  type QuotaBuckets,
  type ResearchProject,
  type ThemeMode,
  type TimestampNote,
} from './research-utils';

export {
  DAILY_YOUTUBE_QUOTA_LIMIT,
  DAILY_YOUTUBE_SEARCH_LIMIT,
  DEFAULT_GLOSSARY,
  PRODUCTION_TAGS,
  buildDailyBriefing,
  clusterStories,
  computeViewVelocity,
  extractArticleFromHtml,
  formatProjectMarkdown,
  formatStoryBrief,
  formatTimestamp,
  formatVideoBrief,
  isSameSavedSearch,
  matchingKeywords,
  normalizeCustomFeedInput,
  parseTimestampInput,
  protectGlossaryTerms,
  restoreGlossaryTerms,
  savedSearchKey,
  todayKey,
  type ClusteredStory,
  type DailyBriefing,
  type GlossaryEntry,
  type ItemAnnotation,
  type LastChannelAnalysisSession,
  type LastPythonScoutSession,
  type LastRadarSession,
  type LastSearchSession,
  type ProductionTag,
  type ProjectLiveResearchCacheEntry,
  quotaUsageToday,
  type QuotaUsageToday,
  type QuotaTracker,
  type ResearchProject,
  type SavedSearch,
  type ThemeMode,
  type TimestampNote,
  type ViewVelocity,
} from './research-utils';
export type { GeminiResearchResult, ProjectStudioPrefs } from './gemini-types';

const STORAGE_KEY = 'scout:research:v1';
const MAX_HISTORY = 15;

const customSourceSchema = z.object({
  name: z.string().min(1),
  official: z.boolean(),
  site: z.string().min(1),
  feed: z.string().min(1),
  relevance: z.boolean().optional(),
});

const optionsSchema = z.object({
  order: z.enum(['relevance', 'date', 'viewCount', 'rating']),
  duration: z.enum(['any', 'short', 'medium', 'long']),
  days: z.number(),
  count: z.number(),
  definition: z.enum(['any', 'high']).optional(),
  caption: z.enum(['any', 'closedCaption']).optional(),
  eventType: z.enum(['any', 'live', 'upcoming']).optional(),
  language: z.enum(['', 'en', 'fa']).optional(),
  regionCode: z.enum(['', 'US', 'GB', 'DE', 'JP', 'IR']).optional(),
});

const videoSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().default(''),
  channel: z.string(),
  channelId: z.string().optional(),
  date: z.string().optional(),
  image: z.string().optional(),
  duration: z.string().optional(),
  isHd: z.boolean().optional(),
  hasCaptions: z.boolean().optional(),
  liveStatus: z.enum(['live', 'upcoming']).optional(),
  stats: z.array(
    z.object({
      label: z.string(),
      count: z.string(),
    }),
  ),
});

const annotationSchema = z.object({
  tag: z.enum(PRODUCTION_TAGS).optional(),
  note: z.string().optional(),
  quotes: z.array(z.string()).optional(),
  updatedAt: z.number().optional(),
});

const projectSchema = z.object({
  id: z.string(),
  name: z.string().min(1),
  description: z.string().optional(),
  storyIds: z.array(z.string()).default([]),
  videoIds: z.array(z.string()).default([]),
  createdAt: z.number(),
  updatedAt: z.number(),
});

const glossarySchema = z.object({
  id: z.string(),
  source: z.string().min(1),
  target: z.string().min(1),
});

const timestampNoteSchema = z.object({
  id: z.string(),
  seconds: z.number(),
  text: z.string(),
  createdAt: z.number(),
});

const quotaBucketsSchema = z.object({
  searchRequests: z.number().default(0),
  detailRequests: z.number().default(0),
  directLookups: z.number().default(0),
  keyTests: z.number().default(0),
  paginationRequests: z.number().default(0),
  uncertainRequests: z.number().default(0),
  uncertainSearchCalls: z.number().default(0),
  uncertainGeneralRequests: z.number().default(0),
});

const quotaSchema = z.object({
  date: z.string(),
  used: z.number(),
  searchCalls: z.number().optional(),
  buckets: quotaBucketsSchema.optional(),
});

const lastRadarSessionSchema = z.object({
  query: z.string(),
  days: z.number(),
  order: z.enum(['date', 'relevance', 'viewCount']).optional(),
  duration: z.enum(['any', 'short', 'medium', 'long']).optional(),
  language: z.enum(['', 'en', 'fa']).optional(),
  regionCode: z.enum(['', 'US', 'GB', 'DE', 'JP', 'IR']).optional(),
  count: z.number().optional(),
  items: z.array(videoSchema),
  subscriberCounts: z.record(z.string(), z.number().int().nonnegative()).optional(),
  warning: z.string().optional(),
  savedAt: z.number(),
});

const lastPythonScoutSessionSchema = z.object({
  topic: z.string(),
  since: z.enum(['any', 'hour', 'today', 'week', 'month', 'year']),
  length: z.enum(['any', 'short', 'medium', 'long']),
  sort: z.enum(['breakout', 'momentum', 'views', 'engagement', 'likes', 'recent']),
  maxResults: z.number().int().min(1).max(50),
  response: z.object({
    ok: z.boolean(),
    topic: z.string(),
    rows: z.array(z.record(z.string(), z.unknown())),
    workbookFileName: z.string().nullable(),
    quota: z.object({
      searchCalls: z.number().int().nonnegative(),
      generalUnits: z.number().int().nonnegative(),
    }),
    warnings: z.array(z.string()),
    error: z.string().nullable(),
    errorCode: z.enum(['NO_KEY', 'BAD_KEY', 'QUOTA', 'API']).optional(),
  }),
  savedAt: z.number(),
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

const channelDatasetSchema = z.custom<ChannelDataset>((val) => {
  if (!isRecord(val)) return false;
  const channel = val.channel;
  return (
    isRecord(channel) &&
    typeof channel.id === 'string' &&
    typeof channel.title === 'string' &&
    Array.isArray(val.videos) &&
    isRecord(val.summary) &&
    typeof val.generatedAt === 'string'
  );
});

const lastChannelAnalysisSessionSchema = z.object({
  input: z.string(),
  channelId: z.string(),
  dataset: channelDatasetSchema,
  savedAt: z.number(),
});

const liveResearchSummarySchema = z.object({
  topicQuery: z.string(),
  liveNewsCount: z.number().int().nonnegative(),
  fullArticlesCount: z.number().int().nonnegative(),
  radarVideoCount: z.number().int().nonnegative(),
  pythonRowCount: z.number().int().nonnegative(),
  transcriptCount: z.number().int().nonnegative(),
  chapterVideoCount: z.number().int().nonnegative(),
  commentVideoCount: z.number().int().nonnegative(),
  channelAnalyzedTitle: z.string(),
  searchCallsSpent: z.number().int().nonnegative(),
  generalUnitsSpent: z.number().int().nonnegative(),
  completedAt: z.number(),
  warnings: z.array(z.string()),
});

const projectLiveResearchCacheEntrySchema = z.object({
  stories: z.array(storySchema),
  summary: liveResearchSummarySchema,
  savedAt: z.number(),
});

const geminiYouTubeSearchPlanSchema = z.object({
  query: z.string(),
  order: z.enum(['relevance', 'date', 'viewCount', 'rating']),
  duration: z.enum(['any', 'short', 'medium', 'long']),
  days: z.number(),
  count: z.number(),
  language: z.enum(['en', 'fa', '']),
  region: z.enum(['', 'US', 'GB', 'DE', 'JP', 'IR']),
  definition: z.enum(['any', 'high']).optional(),
  caption: z.enum(['any', 'closedCaption']).optional(),
  eventType: z.enum(['any', 'live', 'upcoming']).optional(),
});

const geminiRadarPlanSchema = z.object({
  query: z.string(),
  order: z.enum(['relevance', 'date', 'viewCount']),
  duration: z.enum(['any', 'short', 'medium', 'long']),
  days: z.number(),
  count: z.number(),
  language: z.enum(['en', 'fa', '']),
  region: z.enum(['', 'US', 'GB', 'DE', 'JP', 'IR']).optional(),
});

const geminiPythonScoutPlanSchema = z.object({
  enabled: z.boolean(),
  topic: z.string(),
  since: z.enum(['any', 'hour', 'today', 'week', 'month', 'year']),
  length: z.enum(['any', 'short', 'medium', 'long']),
  sort: z.enum(['breakout', 'momentum', 'views', 'engagement', 'likes', 'recent']),
  maxResults: z.number(),
});

const geminiResearchResultSchema: z.ZodType<GeminiResearchResult> = z.object({
  topic: z.string(),
  englishPrompt: z.string(),
  persianAuditPrompt: z.string(),
  resolvedPillar: z.enum(['defies_expectations', 'worlds_beyond_earth', 'cosmic_mysteries']),
  resolvedNarrativeMode: z.enum(['investigation', 'mechanism_scale']),
  selectedCosyCodes: z.array(
    z.enum(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q']),
  ),
  roundsCompleted: z.number(),
  refinementCyclesCompleted: z.number().optional(),
  sufficiencyMet: z.boolean().optional(),
  sufficiencyStatus: z
    .enum([
      'complete',
      'sufficient',
      'partially_sufficient',
      'incomplete',
      'skipped',
      'failed',
      'quota_limited',
      'unavailable',
    ])
    .optional(),
  sufficiencyReason: z.string().optional(),
  missingCategories: z.array(z.string()).optional(),
  stopReason: z
    .enum([
      'sufficiency_met',
      'max_refinement_cycles',
      'tool_budget_reached',
      'diminishing_returns',
      'http_budget_reserved',
      'quota_exhausted',
      'no_fc_model',
      'billing_restricted',
      'unsupported_fallback',
      'aborted',
      'completed',
    ])
    .optional(),
  combinedToolsSupported: z.boolean().optional(),
  initialPlan: z
    .object({
      topicInterpretation: z.string(),
      disambiguationRisk: z.string(),
      initialYoutubeQuery: z.string(),
      initialRadarQuery: z.string(),
      initialPythonTopic: z.string().nullable(),
      expectedChannelTypes: z.array(z.string()),
      groundingQueriesPlanned: z.array(z.string()),
      sufficiencyTarget: z.string(),
      rationaleFa: z.string().optional(),
    })
    .optional(),
  providerUsed: z.enum(['gemini', 'groq']).optional(),
  aiProviderMode: z.enum(['auto', 'gemini', 'groq']).optional(),
  failoverEvent: z
    .object({
      fromProvider: z.enum(['gemini', 'groq']),
      toProvider: z.enum(['gemini', 'groq']),
      stage: z.enum([
        'prepare_context',
        'plan',
        'planning_request',
        'execute_engines',
        'retry_engines',
        'inspect_results',
        'channel_analysis',
        'scheduler_wait',
        'web_research',
        'curation_synthesis',
        'refine_loop',
        'live_grounding',
        'synthesize',
        'sufficiency_gate',
        'follow_up_engines',
        'compile_prompt',
        'done',
      ]),
      reason: z.string(),
      errorKind: z.string(),
      at: z.number(),
    })
    .optional(),
  schedulerStats: z
    .object({
      minIntervalMs: z.number(),
      totalScheduledCalls: z.number(),
      totalWaitMs: z.number(),
      waitEvents: z.array(
        z.object({
          callIndex: z.number(),
          provider: z.enum(['gemini', 'groq']),
          stage: z.string(),
          waitedMs: z.number(),
          elapsedSincePrevStartMs: z.number(),
        }),
      ),
    })
    .optional(),
  tokenBudgetReport: z
    .object({
      totalPromptChars: z.number(),
      totalEstimatedPromptTokens: z.number(),
      calls: z.array(
        z.object({
          stage: z.string(),
          provider: z.enum(['gemini', 'groq']),
          model: z.string(),
          promptChars: z.number(),
          estimatedPromptTokens: z.number(),
          compacted: z.boolean(),
        }),
      ),
    })
    .optional(),
  stageHistory: z
    .array(
      z.object({
        stage: z.enum([
          'prepare_context',
          'plan',
          'planning_request',
          'execute_engines',
          'retry_engines',
          'inspect_results',
          'channel_analysis',
          'scheduler_wait',
          'web_research',
          'curation_synthesis',
          'refine_loop',
          'live_grounding',
          'synthesize',
          'sufficiency_gate',
          'follow_up_engines',
          'compile_prompt',
          'done',
        ]),
        provider: z.enum(['gemini', 'groq']).optional(),
        model: z.string().optional(),
        at: z.number(),
        note: z.string().optional(),
      }),
    )
    .optional(),
  modelUsed: z.string(),
  grounded: z.boolean(),
  groundingWarning: z.string().optional(),
  fallbackHistory: z.array(
    z.object({
      fromModel: z.string(),
      toModel: z.string(),
      reason: z.string(),
    }),
  ),
  fallbackUsed: z.boolean().optional(),
  fallbackReason: z.string().optional(),
  lastPlan: z.object({
    rationaleFa: z.string(),
    executionSource: z.enum(['gemini', 'groq', 'fallback', 'mixed']).optional(),
    youtubeSearch: geminiYouTubeSearchPlanSchema,
    opportunityRadar: geminiRadarPlanSchema,
    channelAnalyzerTargets: z.array(z.string()),
    channelAnalyzerSources: z
      .array(
        z.object({
          target: z.string(),
          executionSource: z.enum(['gemini', 'groq', 'fallback', 'auto']),
        }),
      )
      .optional(),
    pythonScout: geminiPythonScoutPlanSchema,
    scienceSearch: z
      .object({
        enabled: z.boolean(),
        newsQuery: z.string(),
        paperQuery: z.string(),
      })
      .optional(),
    executedYoutubeRuns: z
      .array(
        geminiYouTubeSearchPlanSchema.extend({
          executionSource: z.enum(['gemini', 'groq', 'fallback', 'auto']).optional(),
        }),
      )
      .optional(),
    executedRadarRuns: z
      .array(
        geminiRadarPlanSchema.extend({
          executionSource: z.enum(['gemini', 'groq', 'fallback', 'auto']).optional(),
        }),
      )
      .optional(),
    executedPythonRuns: z
      .array(
        geminiPythonScoutPlanSchema.extend({
          executionSource: z.enum(['gemini', 'groq', 'fallback', 'auto']).optional(),
        }),
      )
      .optional(),
  }),
  audit: z.object({
    featuredVideoIds: z.array(z.string()).optional(),
    acceptedVideos: z.array(
      z.object({
        videoId: z.string(),
        title: z.string(),
        channel: z.string(),
        tab: z.enum(['youtubeSearch', 'opportunityRadar', 'pythonScout', 'externalWebDiscovery']),
        views: z.string().optional(),
        subscribers: z.string().optional(),
        viewsPerSub: z.string().optional(),
        publishedAt: z.string().optional(),
        reason: z.string(),
        url: z.string(),
        openingHook: z.string().optional(),
        topComments: z.array(z.string()).optional(),
        chapters: z.array(z.string()).optional(),
      }),
    ),
    acceptedChannels: z.array(
      z.object({
        input: z.string(),
        channelId: z.string(),
        title: z.string(),
        subscribers: z.number().nullable(),
        medianViews: z.number().nullable(),
        uploadsPerMonth: z.number().nullable(),
        topOutliers: z.array(z.string()),
        winningTitleWords: z.array(z.string()),
        reason: z.string(),
      }),
    ),
    acceptedNews: z
      .array(
        z.object({
          id: z.string(),
          title: z.string(),
          source: z.string(),
          official: z.boolean(),
          publishedAt: z.string().optional(),
          url: z.string(),
          keyTakeaway: z.string(),
          epistemicStatus: z.enum(['measured', 'hypothesis', 'open_question', 'news']),
        }),
      )
      .default([]),
    acceptedYouTubeUpdates: z
      .array(
        z.object({
          title: z.string(),
          source: z.string(),
          publishedAt: z.string().optional(),
          url: z.string(),
          relevanceNote: z.string(),
        }),
      )
      .default([]),
    rejectedItems: z.array(
      z.object({
        tab: z.enum([
          'youtubeSearch',
          'opportunityRadar',
          'pythonScout',
          'channelAnalyzer',
          'spaceNews',
          'youtubeNews',
          'externalWebDiscovery',
        ]),
        label: z.string(),
        idOrHandle: z.string(),
        reason: z.string(),
      }),
    ),
    webFindings: z.array(
      z.object({
        title: z.string(),
        url: z.string(),
        sourceName: z.string(),
        publishedOrYear: z.string(),
        keyFact: z.string(),
        epistemicStatus: z.enum(['measured', 'hypothesis', 'open_question', 'news']),
        evidenceClassification: z
          .enum([
            'OBSERVED / MEASURED',
            'PUBLISHED SCIENTIFIC INTERPRETATION',
            'THEORETICAL MODEL',
            'ESTIMATE / DEBATED',
            'PREPRINT',
            'VERIFIED JOURNAL-PUBLISHED WORK',
            'INSTITUTIONAL RELEASE',
            'NEWS REPORT',
            'NEEDS VERIFICATION',
          ])
          .optional(),
        isPreprint: z.boolean().optional(),
        peerReviewed: z.boolean().optional(),
      }),
    ),
    episodeBrief: z
      .object({
        unfairAdvantageAngle: z.string(),
        keyPhysicalMechanisms: z.array(z.string()),
        commonMisconceptions: z.array(z.string()),
        openQuestions: z.array(z.string()),
        recommendedTitles: z.array(z.string()),
        recommendedHooks: z.array(z.string()),
        seoPrimaryKeywords: z.array(z.string()),
        disambiguatedSearchQueries: z.array(z.string()),
        persianSummaryFa: z.string(),
      })
      .optional(),
    qualityPassed: z.boolean(),
    completenessNoteFa: z.string(),
    refinementNeeded: z.boolean(),
    refinementAdvice: z
      .object({
        reasonFa: z.string(),
        youtubeQuery: z.string().optional(),
        radarQuery: z.string().optional(),
        pythonTopic: z.string().optional(),
        scienceQuery: z.string().optional(),
        paperQuery: z.string().optional(),
        channelTargets: z.array(z.string()).optional(),
      })
      .optional(),
  }),
  groundedSources: z.array(
    z.object({
      title: z.string(),
      url: z.string(),
      domain: z.string().optional(),
      sourceType: z
        .enum(['institutional', 'peer_reviewed', 'preprint', 'news', 'web', 'video'])
        .optional(),
      retrievedAt: z.string().optional(),
      publishedAt: z.string().optional(),
      eventDate: z.string().optional(),
      query: z.string().optional(),
      snippet: z.string().optional(),
      verificationStatus: z.enum(['verified_retrieval_metadata', 'unverified']).optional(),
      provider: z.enum(['gemini', 'groq']).optional(),
    }),
  ),
  searchQueries: z.array(z.string()),
  counts: z.object({
    youtubeRaw: z.number(),
    youtubeAccepted: z.number(),
    radarRaw: z.number(),
    radarAccepted: z.number(),
    pythonRaw: z.number(),
    pythonAccepted: z.number(),
    channelsRaw: z.number(),
    channelsAccepted: z.number(),
    spaceNewsRaw: z.number().default(0),
    spaceNewsAccepted: z.number().default(0),
    youtubeNewsRaw: z.number().default(0),
    youtubeNewsAccepted: z.number().default(0),
    rejectedTotal: z.number(),
    webFindingsCount: z.number(),
    groundedSourcesCount: z.number(),
    scienceNewsFound: z.number().optional(),
    sciencePapersFound: z.number().optional(),
    externalVideoCandidatesCount: z.number().optional(),
  }),
  warnings: z.array(z.string()),
  discoveredModelsUsed: z.array(z.string()).optional(),
  orchestrationMode: z.enum(['function_calling', 'json_fallback', 'four_engine_direct']).optional(),
  functionCallingOutcome: z
    .enum([
      'gemini_directed',
      'model_switched',
      'deterministic_fallback',
      'no_fc_model',
      'gemini_failed',
    ])
    .optional(),
  groundingBillingBlocked: z.boolean().optional(),
  projectBillingBlocked: z.boolean().optional(),
  toolExecutionLog: z
    .array(
      z.object({
        name: z.string(),
        status: z.enum(['ok', 'skipped', 'failed', 'cached', 'duplicate']),
        summary: z.string(),
        count: z.number().optional(),
        durationMs: z.number().optional(),
        argsSummary: z.string().optional(),
        executionSource: z.enum(['gemini', 'groq', 'fallback', 'auto']).optional(),
        requestedArgs: z.record(z.string(), z.unknown()).optional(),
        actualArgs: z.record(z.string(), z.unknown()).optional(),
        fromCache: z.boolean().optional(),
        retrievedAt: z.string().optional(),
        retryAttempts: z.number().optional(),
      }),
    )
    .optional(),
  httpAttempts: z.number().optional(),
  budgetSummary: z
    .object({
      httpAttemptsUsed: z.number().default(0),
      httpAttempts: z.number().optional(),
      maxHttpAttempts: z.number(),
      geminiApiCalls: z.number().optional(),
      groqApiCalls: z.number().optional(),
      logicalGeminiTurns: z.number().optional(),
      functionCallInvocations: z.number().optional(),
      localToolExecutions: z.number().optional(),
      externalHydrationCalls: z.number().optional(),
      totalToolCalls: z.number().default(0),
      toolCallsTotal: z.number().optional(),
      toolCounts: z.record(z.string(), z.number()).default({}),
      youtubeSearchCallsUsed: z.number().default(0),
      maxYoutubeSearchCalls: z.number().default(6),
      externalHydrationsUsed: z.number().default(0),
      maxExternalHydrations: z.number().default(3),
      youtubeRuns: z.number().optional(),
      radarRuns: z.number().optional(),
      pythonRuns: z.number().optional(),
      channelRuns: z.number().optional(),
      videoIntelCalls: z.number().optional(),
      externalHydratedCount: z.number().optional(),
    })
    .optional(),
  sourceMode: z
    .enum([
      'google_grounded',
      'live_science_apis',
      'news_cache',
      'model_knowledge',
      'four_engines_only',
    ])
    .optional(),
  liveResearchStatus: z.enum(['grounded', 'unavailable', 'ungrounded', 'failed']).optional(),
  externalVideoCandidates: z
    .array(
      z.object({
        videoId: z.string(),
        title: z.string(),
        url: z.string(),
        channel: z.string(),
        channelId: z.string().nullable(),
        views: z.number().nullable(),
        likes: z.number().nullable(),
        comments: z.number().nullable(),
        subscribers: z.number().nullable(),
        viewsPerSub: z.number().nullable(),
        viewsPerDay: z.number().nullable(),
        publishedAt: z.string().nullable(),
        duration: z.string().nullable(),
        sourceEngine: z.literal('gemini_web_discovery'),
        discoverySourceUrl: z.string().optional(),
        verifiedByYouTubeApi: z.boolean(),
        unverifiedReason: z.string().optional(),
        note: z.string().optional(),
      }),
    )
    .optional(),
  researchSnapshot: z
    .object({
      collectedAt: z.string(),
      freshness: z.enum(['live', 'cached', 'mixed', 'unavailable']),
      youtubeSearch: z.object({
        status: z.enum(['ok', 'skipped', 'failed', 'empty']),
        query: z.string(),
        options: z.record(z.string(), z.unknown()).optional(),
        retrievedAt: z.string(),
        fromCache: z.boolean(),
        totalAvailable: z.number(),
        includedCount: z.number(),
        omittedCount: z.number(),
        selectionRule: z.string().optional(),
        error: z.string().optional(),
        records: z.array(
          z.object({
            videoId: z.string(),
            title: z.string(),
            url: z.string(),
            channel: z.string(),
            channelId: z.string().nullable(),
            views: z.number().nullable(),
            likes: z.number().nullable().optional(),
            comments: z.number().nullable().optional(),
            subscribers: z.number().nullable(),
            viewsPerDay: z.number().nullable().optional(),
            engagementRatePct: z.number().nullable().optional(),
            publishedAt: z.string().nullable(),
            duration: z.string().nullable(),
            relevanceRank: z.number(),
            query: z.string(),
            retrievedAt: z.string(),
            seenInRunIndexes: z.array(z.number()).optional(),
            seenInQueries: z.array(z.string()).optional(),
          }),
        ),
        runs: z
          .array(
            z.object({
              runIndex: z.number(),
              status: z.enum(['ok', 'skipped', 'failed', 'empty']),
              query: z.string(),
              options: z.record(z.string(), z.unknown()).optional(),
              requestedOptions: z.record(z.string(), z.unknown()).optional(),
              executionSource: z.enum(['gemini', 'fallback', 'auto']).optional(),
              retrievedAt: z.string(),
              fromCache: z.boolean(),
              totalAvailable: z.number(),
              includedCount: z.number(),
              omittedCount: z.number(),
              error: z.string().optional(),
              records: z.array(
                z.object({
                  videoId: z.string(),
                  title: z.string(),
                  url: z.string(),
                  channel: z.string(),
                  channelId: z.string().nullable(),
                  views: z.number().nullable(),
                  likes: z.number().nullable().optional(),
                  comments: z.number().nullable().optional(),
                  subscribers: z.number().nullable(),
                  viewsPerDay: z.number().nullable().optional(),
                  engagementRatePct: z.number().nullable().optional(),
                  publishedAt: z.string().nullable(),
                  duration: z.string().nullable(),
                  relevanceRank: z.number(),
                  query: z.string(),
                  retrievedAt: z.string(),
                  seenInRunIndexes: z.array(z.number()).optional(),
                  seenInQueries: z.array(z.string()).optional(),
                }),
              ),
            }),
          )
          .optional(),
      }),
      opportunityRadar: z.object({
        status: z.enum(['ok', 'skipped', 'failed', 'empty']),
        query: z.string(),
        options: z.record(z.string(), z.unknown()).optional(),
        methodology: z.string(),
        sampleConfidence: z.string().optional(),
        medianViews: z.number().nullable(),
        medianViewsPerDay: z.number().nullable(),
        avgEngagementPct: z.number().nullable().optional(),
        marketSignal: z.string().optional(),
        retrievedAt: z.string(),
        fromCache: z.boolean(),
        totalAvailable: z.number(),
        includedCount: z.number(),
        omittedCount: z.number(),
        selectionRule: z.string().optional(),
        error: z.string().optional(),
        records: z.array(
          z.object({
            videoId: z.string(),
            title: z.string(),
            url: z.string(),
            channel: z.string(),
            channelId: z.string().nullable(),
            views: z.number().nullable(),
            subscribers: z.number().nullable(),
            viewsPerSub: z.number().nullable(),
            viewsPerDay: z.number().nullable(),
            momentumScore: z.number().nullable(),
            band: z.string().nullable(),
            relativeToMedian: z.number().nullable(),
            baselineKind: z.string().nullable(),
            engagementRatePct: z.number().nullable().optional(),
            durationSeconds: z.number().nullable().optional(),
            contentType: z.string().nullable().optional(),
            titleFormat: z.string().nullable().optional(),
            scoreReasons: z.array(z.string()).optional(),
            publishedAt: z.string().nullable(),
            sampleConfidence: z.string().nullable(),
            query: z.string(),
            retrievedAt: z.string(),
            runIndex: z.number().optional(),
          }),
        ),
        runs: z
          .array(
            z.object({
              runIndex: z.number(),
              status: z.enum(['ok', 'skipped', 'failed', 'empty']),
              query: z.string(),
              options: z.record(z.string(), z.unknown()).optional(),
              requestedOptions: z.record(z.string(), z.unknown()).optional(),
              executionSource: z.enum(['gemini', 'fallback', 'auto']).optional(),
              methodology: z.string(),
              sampleConfidence: z.string().optional(),
              medianViews: z.number().nullable(),
              medianViewsPerDay: z.number().nullable(),
              avgEngagementPct: z.number().nullable().optional(),
              marketSignal: z.string().optional(),
              retrievedAt: z.string(),
              fromCache: z.boolean(),
              totalAvailable: z.number(),
              includedCount: z.number(),
              omittedCount: z.number(),
              error: z.string().optional(),
              records: z.array(
                z.object({
                  videoId: z.string(),
                  title: z.string(),
                  url: z.string(),
                  channel: z.string(),
                  channelId: z.string().nullable(),
                  views: z.number().nullable(),
                  subscribers: z.number().nullable(),
                  viewsPerSub: z.number().nullable(),
                  viewsPerDay: z.number().nullable(),
                  momentumScore: z.number().nullable(),
                  band: z.string().nullable(),
                  relativeToMedian: z.number().nullable(),
                  baselineKind: z.string().nullable(),
                  engagementRatePct: z.number().nullable().optional(),
                  durationSeconds: z.number().nullable().optional(),
                  contentType: z.string().nullable().optional(),
                  titleFormat: z.string().nullable().optional(),
                  scoreReasons: z.array(z.string()).optional(),
                  publishedAt: z.string().nullable(),
                  sampleConfidence: z.string().nullable(),
                  query: z.string(),
                  retrievedAt: z.string(),
                  runIndex: z.number().optional(),
                }),
              ),
            }),
          )
          .optional(),
      }),
      pythonScout: z.object({
        status: z.enum(['ok', 'skipped', 'failed', 'empty']),
        topic: z.string(),
        options: z.record(z.string(), z.unknown()).optional(),
        ok: z.boolean(),
        retrievedAt: z.string(),
        fromCache: z.boolean(),
        totalAvailable: z.number(),
        includedCount: z.number(),
        omittedCount: z.number(),
        selectionRule: z.string().optional(),
        warnings: z.array(z.string()),
        error: z.string().optional(),
        skippedReason: z.string().optional(),
        workbookFileName: z.string().nullable().optional(),
        quota: z
          .object({ searchCalls: z.number(), generalUnits: z.number() })
          .nullable()
          .optional(),
        columns: z.array(z.string()).optional(),
        records: z.array(z.record(z.string(), z.unknown())),
        runs: z
          .array(
            z.object({
              runIndex: z.number(),
              status: z.enum(['ok', 'skipped', 'failed', 'empty']),
              topic: z.string(),
              options: z.record(z.string(), z.unknown()).optional(),
              requestedOptions: z.record(z.string(), z.unknown()).optional(),
              executionSource: z.enum(['gemini', 'fallback', 'auto']).optional(),
              ok: z.boolean(),
              retrievedAt: z.string(),
              fromCache: z.boolean(),
              totalAvailable: z.number(),
              includedCount: z.number(),
              omittedCount: z.number(),
              warnings: z.array(z.string()),
              error: z.string().optional(),
              skippedReason: z.string().optional(),
              workbookFileName: z.string().nullable().optional(),
              quota: z
                .object({ searchCalls: z.number(), generalUnits: z.number() })
                .nullable()
                .optional(),
              columns: z.array(z.string()).optional(),
              records: z.array(z.record(z.string(), z.unknown())),
            }),
          )
          .optional(),
      }),
      channelAnalyzer: z.object({
        status: z.enum(['ok', 'skipped', 'failed', 'empty']),
        targetIds: z.array(z.string()),
        retrievedAt: z.string(),
        fromCache: z.boolean(),
        totalAvailable: z.number(),
        includedCount: z.number(),
        omittedCount: z.number(),
        errors: z.array(z.string()),
        channels: z.array(
          z.object({
            channelId: z.string(),
            title: z.string(),
            subscriberCount: z.number().nullable(),
            medianViews: z.number().nullable(),
            meanViews: z.number().nullable(),
            uploadsPerMonth: z.number().nullable(),
            sampleSize: z.number(),
            sampleConfidence: z.string(),
            viewsSkew: z.number().nullable().optional(),
            consistencyCV: z.number().nullable().optional(),
            durationSplit: z
              .object({
                shortCount: z.number(),
                longCount: z.number(),
                shortMedianViews: z.number().nullable(),
                longMedianViews: z.number().nullable(),
              })
              .optional(),
            bestTimes: z
              .array(z.object({ day: z.string(), hourUtc: z.number(), medianViews: z.number() }))
              .optional(),
            winningTitleWords: z.array(z.string()),
            titlePatterns: z.array(z.string()),
            titlePhrases: z.array(z.string()).optional(),
            topTags: z.array(z.string()).optional(),
            topOutliers: z.array(
              z.object({
                videoId: z.string(),
                title: z.string(),
                url: z.string(),
                views: z.number().nullable(),
                likes: z.number().nullable(),
                comments: z.number().nullable(),
                viewsPerDay: z.number().nullable(),
                outlierScore: z.number().nullable(),
                peerOutlierScore: z.number().nullable(),
                baselineKind: z.string().nullable().optional(),
                momentumScore: z.number().nullable(),
                band: z.string().nullable(),
                contentType: z.string().nullable().optional(),
                duration: z.string().nullable().optional(),
                titleFormat: z.string().nullable().optional(),
                publishedAt: z.string().nullable(),
              }),
            ),
            retrievedAt: z.string(),
          }),
        ),
        runs: z
          .array(
            z.object({
              runIndex: z.number(),
              status: z.enum(['ok', 'skipped', 'failed', 'empty']),
              targetIds: z.array(z.string()),
              executionSource: z.enum(['gemini', 'fallback', 'auto']).optional(),
              retrievedAt: z.string(),
              fromCache: z.boolean(),
              totalAvailable: z.number(),
              includedCount: z.number(),
              omittedCount: z.number(),
              errors: z.array(z.string()),
              channels: z.array(
                z.object({
                  channelId: z.string(),
                  title: z.string(),
                  subscriberCount: z.number().nullable(),
                  medianViews: z.number().nullable(),
                  meanViews: z.number().nullable(),
                  uploadsPerMonth: z.number().nullable(),
                  sampleSize: z.number(),
                  sampleConfidence: z.string(),
                  viewsSkew: z.number().nullable().optional(),
                  consistencyCV: z.number().nullable().optional(),
                  durationSplit: z
                    .object({
                      shortCount: z.number(),
                      longCount: z.number(),
                      shortMedianViews: z.number().nullable(),
                      longMedianViews: z.number().nullable(),
                    })
                    .optional(),
                  bestTimes: z
                    .array(
                      z.object({ day: z.string(), hourUtc: z.number(), medianViews: z.number() }),
                    )
                    .optional(),
                  winningTitleWords: z.array(z.string()),
                  titlePatterns: z.array(z.string()),
                  titlePhrases: z.array(z.string()).optional(),
                  topTags: z.array(z.string()).optional(),
                  topOutliers: z.array(
                    z.object({
                      videoId: z.string(),
                      title: z.string(),
                      url: z.string(),
                      views: z.number().nullable(),
                      likes: z.number().nullable(),
                      comments: z.number().nullable(),
                      viewsPerDay: z.number().nullable(),
                      outlierScore: z.number().nullable(),
                      peerOutlierScore: z.number().nullable(),
                      baselineKind: z.string().nullable().optional(),
                      momentumScore: z.number().nullable(),
                      band: z.string().nullable(),
                      contentType: z.string().nullable().optional(),
                      duration: z.string().nullable().optional(),
                      titleFormat: z.string().nullable().optional(),
                      publishedAt: z.string().nullable(),
                    }),
                  ),
                  retrievedAt: z.string(),
                }),
              ),
            }),
          )
          .optional(),
      }),
      videoIntelligence: z
        .object({
          status: z.enum(['ok', 'skipped', 'failed', 'empty']),
          records: z.array(
            z.object({
              videoId: z.string(),
              title: z.string(),
              url: z.string(),
              channel: z.string(),
              description: z.string(),
              transcriptSource: z.enum(['captions', 'none']),
              openingHook: z.string().nullable(),
              transcriptExcerpt: z.string().nullable(),
              wordCount: z.number(),
              chapters: z.array(z.object({ timestamp: z.string(), title: z.string() })),
              topComments: z.array(z.string()),
              retrievedAt: z.string(),
              fromCache: z.boolean(),
              error: z.string().optional(),
            }),
          ),
          errors: z.array(z.string()),
        })
        .optional(),
    })
    .optional(),
  competitorAnalysis: z
    .object({
      strongestBreakouts: z.array(z.string()),
      channelOutperformers: z.array(z.string()),
      commonTitlePatterns: z.array(z.string()),
      contentSaturation: z.string(),
      audienceSignals: z.array(z.string()),
      overlookedGaps: z.array(z.string()),
    })
    .optional(),
  contentOpportunity: z
    .object({
      competitorsAlreadyCovered: z.array(z.string()),
      oversimplifiedAreas: z.array(z.string()),
      unansweredQuestions: z.array(z.string()),
      differentiatedFinding: z.string(),
      unfairAdvantageAngle: z.string(),
      whyStronger: z.string(),
    })
    .optional(),
  recommendedPackaging: z
    .object({
      titleDirection: z.string(),
      alternativeTitles: z.array(z.string()),
      thumbnailTension: z.string(),
      openingHookConcept: z.string(),
      firstScientificReveal: z.string(),
      seoKeywords: z.array(z.string()),
    })
    .optional(),
  dataLimitations: z.array(z.string()).optional(),
  externalSearchQueries: z.array(z.string()).optional(),
  partialResult: z.boolean().optional(),
  failureDomains: z
    .array(
      z.enum([
        'planning',
        'engine',
        'web_retrieval',
        'synthesis',
        'insufficient_evidence',
        'fatal',
      ]),
    )
    .optional(),
  engineOutcomes: z
    .record(
      z.string(),
      z.object({
        outcome: z.enum([
          'success_with_data',
          'success_empty',
          'cached_with_data',
          'failed_transient',
          'failed_permanent',
          'quota_limited',
          'skipped',
        ]),
        reason: z.string().optional(),
        recoveryAttempted: z.boolean().optional(),
        recoveryOutcome: z.string().optional(),
        queriesTried: z.array(z.string()).optional(),
      }),
    )
    .optional(),
  verifiedWebDomainsCount: z.number().optional(),
  webVerificationMetadataStatus: z
    .enum(['verified_retrieval_metadata', 'ungrounded', 'unavailable', 'failed'])
    .optional(),
  channelExtractionNote: z.string().optional(),
  accumulationMeta: z
    .object({
      accumulatedRunsCount: z.number(),
      providersContributed: z.array(z.string()),
      modelsContributed: z.array(z.string()),
      firstCollectedAt: z.number(),
      lastUpdatedAt: z.number(),
      latestRunStatus: z.enum(['ok', 'partial', 'failed']),
      latestRunProvider: z.string().optional(),
      latestRunModel: z.string().optional(),
      latestRunCompletedAt: z.number().optional(),
      preservedPriorDataOnLatestRun: z.boolean().optional(),
      sourceRunHistory: z
        .array(
          z.object({
            runId: z.string(),
            provider: z.string(),
            model: z.string(),
            completedAt: z.number(),
            status: z.enum(['ok', 'partial', 'failed']),
            youtubeCount: z.number(),
            radarCount: z.number(),
            pythonCount: z.number(),
            channelCount: z.number(),
            groundedSourcesCount: z.number(),
          }),
        )
        .optional(),
    })
    .optional(),
  errorKind: z.string().optional(),
  errorMessage: z.string().optional(),
  completedAt: z.number(),
});

const projectStudioPrefsSchema: z.ZodType<ProjectStudioPrefs> = z.object({
  promptSourceMode: z.enum(['research', 'manual']).optional(),
  workflow: z.enum(['single', 'phase1', 'phase2']).optional(),
  mode: z.enum(['long', 'short', 'titles', 'audit']).optional(),
  tone: z
    .enum([
      'cinematic',
      'scientific',
      'storytelling',
      'casual',
      'news',
      'mindblowing',
      'calm',
      'debunk',
    ])
    .optional(),
  audienceDepth: z.enum(['broad', 'deep', 'story']).optional(),
  longLength: z.enum(['8-10m', '12-15m', '18-25m']).optional(),
  shortLength: z.enum(['30-45s', '45-60s']).optional(),
  requireWebVerification: z.boolean().optional(),
  includeChannelIdentity: z.boolean().optional(),
  includeCosyVoicePlan: z.boolean().optional(),
  pillar: z
    .enum(['auto', 'defies_expectations', 'worlds_beyond_earth', 'cosmic_mysteries'])
    .optional(),
  narrativeMode: z.enum(['auto', 'investigation', 'mechanism_scale']).optional(),
  productionLevel: z.enum(['standard', 'signature', 'discovery_update']).optional(),
  persianStyle: z.enum(['natural', 'faithful']).optional(),
  customFocus: z.string().optional(),
  selectedAngle: z.string().optional(),
  manualTopic: z.string().optional(),
  manualBrief: z.string().optional(),
  includeProjectLinksInManual: z.boolean().optional(),
  updatedAt: z.number(),
});

const PROJECT_LIVE_CACHE_MAX = 15;
const GEMINI_RESEARCH_MAX = 12;
const PROJECT_STUDIO_PREFS_MAX = 30;
const RADAR_HISTORY_MAX = 600;
const RADAR_HISTORY_MIN_GAP_MS = 15 * 60_000;

function readVideoViews(video: Video): number | null {
  const raw = video.stats.find((item) => item.label === 'views')?.count;
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) return null;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
}

function mergeRadarHistory(
  prev: Record<string, { views: number; capturedAt: number }>,
  session: LastRadarSession,
): Record<string, { views: number; capturedAt: number }> {
  const capturedAt = Number.isFinite(session.savedAt)
    ? Math.max(0, Math.round(session.savedAt))
    : Date.now();
  const next: Record<string, { views: number; capturedAt: number }> = { ...prev };
  for (const video of session.items) {
    if (!video.id) continue;
    const views = readVideoViews(video);
    if (views === null) continue;
    const existing = next[video.id];
    // Preserve the earlier baseline if re-scanned within 15 minutes so immediate refreshes keep delta context.
    if (existing && Math.abs(capturedAt - existing.capturedAt) < RADAR_HISTORY_MIN_GAP_MS) {
      continue;
    }
    next[video.id] = { views, capturedAt };
  }
  const entries = Object.entries(next);
  if (entries.length <= RADAR_HISTORY_MAX) return next;
  entries.sort((a, b) => b[1].capturedAt - a[1].capturedAt);
  return Object.fromEntries(entries.slice(0, RADAR_HISTORY_MAX));
}

const persistedSchema = z.object({
  disabledSources: z
    .object({
      space: z.array(z.string()).default([]),
      youtube: z.array(z.string()).default([]),
    })
    .default({ space: [], youtube: [] }),
  customSources: z
    .object({
      space: z.array(customSourceSchema).default([]),
      youtube: z.array(customSourceSchema).default([]),
    })
    .default({ space: [], youtube: [] }),
  watchlist: z.array(z.string()).default([]),
  searchHistory: z.array(z.string()).default([]),
  savedSearches: z
    .array(
      z.object({
        id: z.string(),
        query: z.string(),
        options: optionsSchema,
      }),
    )
    .default([]),
  lastSearch: z
    .object({
      query: z.string(),
      options: optionsSchema,
      items: z.array(videoSchema),
      next: z.string().optional(),
      savedAt: z.number(),
    })
    .nullable()
    .default(null),
  lastRadarSearch: lastRadarSessionSchema.optional().nullable().default(null),
  radarHistory: z
    .record(
      z.string(),
      z.object({
        views: z.number().int().nonnegative(),
        capturedAt: z.number().int().nonnegative(),
      }),
    )
    .default({}),
  lastPythonScout: lastPythonScoutSessionSchema.optional().nullable().default(null),
  lastChannelAnalysis: lastChannelAnalysisSessionSchema.optional().nullable().default(null),
  projectLiveCache: z.record(z.string(), projectLiveResearchCacheEntrySchema).default({}),
  geminiResearchByProject: z.record(z.string(), geminiResearchResultSchema).optional().default({}),
  projectStudioPrefsByProject: z
    .record(z.string(), projectStudioPrefsSchema)
    .optional()
    .default({}),
  savedVideos: z.array(videoSchema).default([]),
  annotations: z.record(z.string(), annotationSchema).default({}),
  projects: z.array(projectSchema).default([]),
  glossary: z.array(glossarySchema).default(DEFAULT_GLOSSARY),
  timestampNotes: z.record(z.string(), z.array(timestampNoteSchema)).default({}),
  quota: quotaSchema.default({ date: todayKey(), used: 0 }),
  themeMode: z.enum(['cosmic', 'obsidian']).default('cosmic'),
  dailyReminderEnabled: z.boolean().default(false),
  dailyReminderHour: z.number().int().min(0).max(23).default(9),
  watchlistAlertsEnabled: z.boolean().default(false),
});

type Persisted = z.infer<typeof persistedSchema>;

const emptyPersisted: Persisted = {
  disabledSources: { space: [], youtube: [] },
  customSources: { space: [], youtube: [] },
  watchlist: [],
  searchHistory: [],
  savedSearches: [],
  lastSearch: null,
  lastRadarSearch: null,
  radarHistory: {},
  lastPythonScout: null,
  lastChannelAnalysis: null,
  projectLiveCache: {},
  geminiResearchByProject: {},
  projectStudioPrefsByProject: {},
  savedVideos: [],
  annotations: {},
  projects: [],
  glossary: DEFAULT_GLOSSARY,
  timestampNotes: {},
  quota: { date: todayKey(), used: 0 },
  themeMode: 'cosmic',
  dailyReminderEnabled: false,
  dailyReminderHour: 9,
  watchlistAlertsEnabled: false,
};

type ResearchStore = Persisted & {
  ready: boolean;
  storageError: string;
  corruptSections: ResearchSectionKey[];
  failedSections: ResearchSectionKey[];
  load: () => Promise<void>;
  retryPersist: () => Promise<boolean>;
  toggleSourceEnabled: (desk: Desk, name: string) => void;
  addCustomSource: (desk: Desk, source: Source) => void;
  removeCustomSource: (desk: Desk, name: string) => void;
  getAllSources: (desk: Desk) => Source[];
  getActiveSources: (desk: Desk) => Source[];
  addKeyword: (keyword: string) => void;
  removeKeyword: (keyword: string) => void;
  pushSearchHistory: (query: string) => void;
  removeSearchHistory: (query: string) => void;
  clearSearchHistory: () => void;
  saveSearch: (query: string, options: Options) => void;
  removeSavedSearch: (id: string) => void;
  setLastSearch: (session: LastSearchSession | null) => void;
  setLastRadarSearch: (session: LastRadarSession | null) => void;
  setLastPythonScout: (session: LastPythonScoutSession | null) => void;
  setLastChannelAnalysis: (session: LastChannelAnalysisSession | null) => void;
  setProjectLiveCache: (projectId: string, entry: ProjectLiveResearchCacheEntry | null) => void;
  setProjectGeminiResearch: (projectId: string, result: GeminiResearchResult | null) => void;
  setProjectStudioPrefs: (projectId: string, patch: Partial<ProjectStudioPrefs>) => void;
  toggleSavedVideo: (video: Video) => void;
  ensureSavedVideo: (video: Video) => void;
  setAnnotation: (key: string, patch: ItemAnnotation) => void;
  createProject: (name: string, description?: string) => ResearchProject;
  deleteProject: (projectId: string) => void;
  toggleItemInProject: (projectId: string, kind: 'story' | 'video', itemId: string) => void;
  addGlossaryEntry: (source: string, target: string) => void;
  removeGlossaryEntry: (id: string) => void;
  resetGlossary: () => void;
  addTimestampNote: (videoId: string, seconds: number, text: string) => void;
  removeTimestampNote: (videoId: string, noteId: string) => void;
  recordQuotaUsage: (units: number, buckets?: Partial<QuotaBuckets>) => void;
  setThemeMode: (mode: ThemeMode) => void;
  setDailyReminderEnabled: (enabled: boolean) => void;
  setDailyReminderHour: (hour: number) => void;
  setWatchlistAlertsEnabled: (enabled: boolean) => void;
  toggleStoryQuote: (storyId: string, quote: string) => void;
};

const ALL_SECTIONS: readonly ResearchSectionKey[] = [
  'sources',
  'watchlist',
  'search',
  'saved_videos',
  'annotations',
  'projects',
  'glossary',
  'timestamp_notes',
  'settings',
];

const PERSIST_DEBOUNCE_MS = 250;
const RETRY_DELAYS_MS = [800, 2000, 5000] as const;
const CORRUPT_LEGACY_PRESERVATION_KEY = `${STORAGE_KEY}:corrupt_backup`;

export type PreReadyMutation =
  | { section: 'sources'; op: 'setSourceEnabled'; desk: Desk; name: string; enabled: boolean }
  | { section: 'sources'; op: 'addCustomSource'; desk: Desk; source: Source }
  | { section: 'sources'; op: 'removeCustomSource'; desk: Desk; name: string }
  | { section: 'watchlist'; op: 'addKeyword'; keyword: string }
  | { section: 'watchlist'; op: 'removeKeyword'; keyword: string }
  | { section: 'search'; op: 'pushSearchHistory'; query: string }
  | { section: 'search'; op: 'removeSearchHistory'; query: string }
  | { section: 'search'; op: 'clearSearchHistory' }
  | { section: 'search'; op: 'saveSearch'; query: string; options: Options }
  | { section: 'search'; op: 'removeSavedSearch'; id: string }
  | { section: 'search'; op: 'setLastSearch'; session: LastSearchSession | null }
  | { section: 'search'; op: 'setLastRadarSearch'; session: LastRadarSession | null }
  | { section: 'search'; op: 'setLastPythonScout'; session: LastPythonScoutSession | null }
  | { section: 'search'; op: 'setLastChannelAnalysis'; session: LastChannelAnalysisSession | null }
  | {
      section: 'search';
      op: 'setProjectLiveCache';
      projectId: string;
      entry: ProjectLiveResearchCacheEntry | null;
    }
  | {
      section: 'search';
      op: 'setProjectGeminiResearch';
      projectId: string;
      result: GeminiResearchResult | null;
    }
  | {
      section: 'search';
      op: 'setProjectStudioPrefs';
      projectId: string;
      patch: Partial<ProjectStudioPrefs>;
      updatedAt: number;
    }
  | { section: 'saved_videos'; op: 'setSavedVideo'; video: Video; saved: boolean }
  | { section: 'annotations'; op: 'setAnnotation'; key: string; patch: Partial<ItemAnnotation> }
  | {
      section: 'annotations';
      op: 'setStoryQuote';
      storyId: string;
      quote: string;
      included: boolean;
    }
  | { section: 'projects'; op: 'createProject'; project: ResearchProject }
  | { section: 'projects'; op: 'deleteProject'; projectId: string }
  | {
      section: 'projects';
      op: 'setProjectMembership';
      projectId: string;
      kind: 'story' | 'video';
      itemId: string;
      included: boolean;
    }
  | { section: 'glossary'; op: 'addGlossaryEntry'; entry: GlossaryEntry }
  | { section: 'glossary'; op: 'removeGlossaryEntry'; id: string }
  | { section: 'glossary'; op: 'resetGlossary' }
  | { section: 'timestamp_notes'; op: 'addTimestampNote'; videoId: string; note: TimestampNote }
  | { section: 'timestamp_notes'; op: 'removeTimestampNote'; videoId: string; noteId: string }
  | {
      section: 'settings';
      op: 'recordQuotaUsage';
      units: number;
      bucketDelta?: Partial<QuotaBuckets>;
    }
  | { section: 'settings'; op: 'setThemeMode'; themeMode: ThemeMode }
  | { section: 'settings'; op: 'setDailyReminderEnabled'; enabled: boolean }
  | { section: 'settings'; op: 'setDailyReminderHour'; hour: number }
  | { section: 'settings'; op: 'setWatchlistAlertsEnabled'; enabled: boolean };

let loadJob: Promise<void> | undefined;
let persistQueue: Promise<void> = Promise.resolve();
let persistTimer: ReturnType<typeof setTimeout> | undefined;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let retryAttempt = 0;
const dirtySections = new Set<ResearchSectionKey>();
const sectionVersions = new Map<ResearchSectionKey, number>();
const MAX_PRE_READY_MUTATIONS = 500;
const preReadyMutationJournal: PreReadyMutation[] = [];
let preReadyMutationOverflowed = false;

function recordPreReadyMutation(ready: boolean, mutation: PreReadyMutation): void {
  if (!ready) {
    // Coalesce idempotent settings mutations so repeated toggles don't exhaust the buffer.
    if (
      mutation.op === 'setThemeMode' ||
      mutation.op === 'setDailyReminderEnabled' ||
      mutation.op === 'setDailyReminderHour' ||
      mutation.op === 'setWatchlistAlertsEnabled'
    ) {
      const idx = preReadyMutationJournal.findIndex((m) => m.op === mutation.op);
      if (idx !== -1) {
        preReadyMutationJournal[idx] = mutation;
        return;
      }
    }
    if (preReadyMutationJournal.length >= MAX_PRE_READY_MUTATIONS) {
      preReadyMutationJournal.shift();
      if (!preReadyMutationOverflowed) {
        preReadyMutationOverflowed = true;
        recordDiagnostic(
          'storage',
          'Pre-ready research mutation buffer reached capacity; oldest queued edit was evicted',
        );
      }
    }
    preReadyMutationJournal.push(mutation);
  }
}

const sourcesSectionSchema = z.object({
  disabledSources: persistedSchema.shape.disabledSources,
  customSources: persistedSchema.shape.customSources,
});

const searchSectionSchema = z.object({
  searchHistory: persistedSchema.shape.searchHistory,
  savedSearches: persistedSchema.shape.savedSearches,
  lastSearch: persistedSchema.shape.lastSearch,
  lastRadarSearch: persistedSchema.shape.lastRadarSearch,
  radarHistory: persistedSchema.shape.radarHistory,
  lastPythonScout: persistedSchema.shape.lastPythonScout,
  lastChannelAnalysis: persistedSchema.shape.lastChannelAnalysis,
  projectLiveCache: persistedSchema.shape.projectLiveCache.optional().default({}),
  geminiResearchByProject: persistedSchema.shape.geminiResearchByProject.optional().default({}),
  projectStudioPrefsByProject: persistedSchema.shape.projectStudioPrefsByProject
    .optional()
    .default({}),
});

const settingsSectionSchema = z.object({
  quota: persistedSchema.shape.quota,
  themeMode: persistedSchema.shape.themeMode,
  dailyReminderEnabled: persistedSchema.shape.dailyReminderEnabled,
  dailyReminderHour: persistedSchema.shape.dailyReminderHour,
  watchlistAlertsEnabled: persistedSchema.shape.watchlistAlertsEnabled,
});

function parseSectionJson(raw: string | undefined): { ok: true; value: unknown } | { ok: false } {
  if (raw === undefined) return { ok: true, value: undefined };
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch {
    return { ok: false };
  }
}

export type HydratedSectionsResult = {
  state: Persisted;
  corruptSections: ResearchSectionKey[];
  corruptPayloads: Partial<Record<ResearchSectionKey, string>>;
};

export function hydrateResearchSections(
  sections: Partial<Record<ResearchSectionKey, string>>,
): HydratedSectionsResult {
  const next: Persisted = {
    ...emptyPersisted,
    disabledSources: { space: [], youtube: [] },
    customSources: { space: [], youtube: [] },
    quota: { date: todayKey(), used: 0 },
  };
  const corruptSections: ResearchSectionKey[] = [];
  const corruptPayloads: Partial<Record<ResearchSectionKey, string>> = {};

  const markCorrupt = (section: ResearchSectionKey, raw: string | undefined) => {
    corruptSections.push(section);
    if (typeof raw === 'string') corruptPayloads[section] = raw;
  };

  if (sections.sources !== undefined) {
    const json = parseSectionJson(sections.sources);
    const parsed = json.ok ? sourcesSectionSchema.safeParse(json.value) : null;
    if (parsed?.success) {
      next.disabledSources = parsed.data.disabledSources;
      next.customSources = parsed.data.customSources;
    } else {
      markCorrupt('sources', sections.sources);
    }
  }

  if (sections.watchlist !== undefined) {
    const json = parseSectionJson(sections.watchlist);
    const parsed = json.ok ? persistedSchema.shape.watchlist.safeParse(json.value) : null;
    if (parsed?.success) next.watchlist = parsed.data;
    else markCorrupt('watchlist', sections.watchlist);
  }

  if (sections.search !== undefined) {
    const json = parseSectionJson(sections.search);
    const parsed = json.ok ? searchSectionSchema.safeParse(json.value) : null;
    if (parsed?.success) {
      next.searchHistory = parsed.data.searchHistory;
      next.savedSearches = parsed.data.savedSearches;
      next.lastSearch = parsed.data.lastSearch;
      next.lastRadarSearch = parsed.data.lastRadarSearch ?? null;
      next.radarHistory = parsed.data.radarHistory ?? {};
      next.lastPythonScout = parsed.data.lastPythonScout ?? null;
      next.lastChannelAnalysis = parsed.data.lastChannelAnalysis ?? null;
      next.projectLiveCache = parsed.data.projectLiveCache ?? {};
      next.geminiResearchByProject = parsed.data.geminiResearchByProject ?? {};
      next.projectStudioPrefsByProject = parsed.data.projectStudioPrefsByProject ?? {};
    } else {
      markCorrupt('search', sections.search);
    }
  }

  if (sections.saved_videos !== undefined) {
    const json = parseSectionJson(sections.saved_videos);
    const parsed = json.ok ? persistedSchema.shape.savedVideos.safeParse(json.value) : null;
    if (parsed?.success) next.savedVideos = parsed.data;
    else markCorrupt('saved_videos', sections.saved_videos);
  }

  if (sections.annotations !== undefined) {
    const json = parseSectionJson(sections.annotations);
    const parsed = json.ok ? persistedSchema.shape.annotations.safeParse(json.value) : null;
    if (parsed?.success) next.annotations = parsed.data;
    else markCorrupt('annotations', sections.annotations);
  }

  if (sections.projects !== undefined) {
    const json = parseSectionJson(sections.projects);
    const parsed = json.ok ? persistedSchema.shape.projects.safeParse(json.value) : null;
    if (parsed?.success) next.projects = parsed.data;
    else markCorrupt('projects', sections.projects);
  }

  if (sections.glossary !== undefined) {
    const json = parseSectionJson(sections.glossary);
    const parsed = json.ok ? persistedSchema.shape.glossary.safeParse(json.value) : null;
    if (parsed?.success) next.glossary = parsed.data;
    else markCorrupt('glossary', sections.glossary);
  }

  if (sections.timestamp_notes !== undefined) {
    const json = parseSectionJson(sections.timestamp_notes);
    const parsed = json.ok ? persistedSchema.shape.timestampNotes.safeParse(json.value) : null;
    if (parsed?.success) next.timestampNotes = parsed.data;
    else markCorrupt('timestamp_notes', sections.timestamp_notes);
  }

  if (sections.settings !== undefined) {
    const json = parseSectionJson(sections.settings);
    const parsed = json.ok ? settingsSectionSchema.safeParse(json.value) : null;
    if (parsed?.success) {
      next.quota = parsed.data.quota;
      next.themeMode = parsed.data.themeMode;
      next.dailyReminderEnabled = parsed.data.dailyReminderEnabled;
      next.dailyReminderHour = parsed.data.dailyReminderHour;
      next.watchlistAlertsEnabled = parsed.data.watchlistAlertsEnabled;
    } else {
      markCorrupt('settings', sections.settings);
    }
  }

  return { state: next, corruptSections, corruptPayloads };
}

function serializeSectionFromPersisted(state: Persisted, section: ResearchSectionKey): string {
  switch (section) {
    case 'sources':
      return JSON.stringify({
        disabledSources: state.disabledSources,
        customSources: state.customSources,
      });
    case 'watchlist':
      return JSON.stringify(state.watchlist);
    case 'search':
      return JSON.stringify({
        searchHistory: state.searchHistory,
        savedSearches: state.savedSearches,
        lastSearch: state.lastSearch,
        lastRadarSearch: state.lastRadarSearch,
        radarHistory: state.radarHistory,
        lastPythonScout: state.lastPythonScout,
        lastChannelAnalysis: state.lastChannelAnalysis,
        projectLiveCache: state.projectLiveCache,
        geminiResearchByProject: state.geminiResearchByProject,
        projectStudioPrefsByProject: state.projectStudioPrefsByProject,
      });
    case 'saved_videos':
      return JSON.stringify(state.savedVideos);
    case 'annotations':
      return JSON.stringify(state.annotations);
    case 'projects':
      return JSON.stringify(state.projects);
    case 'glossary':
      return JSON.stringify(state.glossary);
    case 'timestamp_notes':
      return JSON.stringify(state.timestampNotes);
    case 'settings':
      return JSON.stringify({
        quota: state.quota,
        themeMode: state.themeMode,
        dailyReminderEnabled: state.dailyReminderEnabled,
        dailyReminderHour: state.dailyReminderHour,
        watchlistAlertsEnabled: state.watchlistAlertsEnabled,
      });
    default:
      return 'null';
  }
}

type CustomSource = z.infer<typeof customSourceSchema>;

export function replayPreReadyMutations(
  persisted: Persisted,
  journal: readonly PreReadyMutation[],
): { state: Persisted; sections: ResearchSectionKey[] } {
  const today = todayKey();
  const baseQuota = persisted.quota.date === today ? persisted.quota : { date: today, used: 0 };
  let state: Persisted = {
    ...persisted,
    disabledSources: {
      space: [...persisted.disabledSources.space],
      youtube: [...persisted.disabledSources.youtube],
    },
    customSources: {
      space: [...persisted.customSources.space],
      youtube: [...persisted.customSources.youtube],
    },
    watchlist: [...persisted.watchlist],
    searchHistory: [...persisted.searchHistory],
    savedSearches: [...persisted.savedSearches],
    savedVideos: [...persisted.savedVideos],
    annotations: { ...persisted.annotations },
    projects: [...persisted.projects],
    glossary: [...persisted.glossary],
    radarHistory: { ...persisted.radarHistory },
    projectLiveCache: { ...persisted.projectLiveCache },
    geminiResearchByProject: { ...persisted.geminiResearchByProject },
    projectStudioPrefsByProject: { ...persisted.projectStudioPrefsByProject },
    timestampNotes: { ...persisted.timestampNotes },
    quota: baseQuota,
  };
  const affected = new Set<ResearchSectionKey>();

  for (const m of journal) {
    affected.add(m.section);
    switch (m.op) {
      case 'setSourceEnabled': {
        const list = state.disabledSources[m.desk];
        const nextDesk = m.enabled
          ? list.filter((item) => item !== m.name)
          : list.includes(m.name)
            ? list
            : [...list, m.name];
        state = { ...state, disabledSources: { ...state.disabledSources, [m.desk]: nextDesk } };
        break;
      }
      case 'addCustomSource': {
        const existing = state.customSources[m.desk].filter(
          (item) => item.name.toLowerCase() !== m.source.name.toLowerCase(),
        );
        const added: CustomSource = {
          name: m.source.name,
          official: m.source.official,
          site: m.source.site,
          feed: m.source.feed ?? '',
          relevance: m.source.relevance,
        };
        state = {
          ...state,
          customSources: { ...state.customSources, [m.desk]: [...existing, added] },
        };
        break;
      }
      case 'removeCustomSource': {
        state = {
          ...state,
          customSources: {
            ...state.customSources,
            [m.desk]: state.customSources[m.desk].filter((item) => item.name !== m.name),
          },
          disabledSources: {
            ...state.disabledSources,
            [m.desk]: state.disabledSources[m.desk].filter((item) => item !== m.name),
          },
        };
        break;
      }
      case 'addKeyword': {
        if (!state.watchlist.some((w) => w.toLowerCase() === m.keyword.toLowerCase())) {
          state = { ...state, watchlist: [m.keyword, ...state.watchlist].slice(0, 30) };
        }
        break;
      }
      case 'removeKeyword': {
        state = { ...state, watchlist: state.watchlist.filter((w) => w !== m.keyword) };
        break;
      }
      case 'pushSearchHistory': {
        const filtered = state.searchHistory.filter(
          (q) => q.toLowerCase() !== m.query.toLowerCase(),
        );
        state = { ...state, searchHistory: [m.query, ...filtered].slice(0, MAX_HISTORY) };
        break;
      }
      case 'removeSearchHistory': {
        state = { ...state, searchHistory: state.searchHistory.filter((q) => q !== m.query) };
        break;
      }
      case 'clearSearchHistory': {
        state = { ...state, searchHistory: [] };
        break;
      }
      case 'saveSearch': {
        const normalizedOptions = { ...defaultOptions, ...m.options };
        const id = savedSearchKey(m.query, normalizedOptions);
        const existing = state.savedSearches.filter(
          (s) =>
            s.id !== id && !isSameSavedSearch(s, { query: m.query, options: normalizedOptions }),
        );
        state = {
          ...state,
          savedSearches: [{ id, query: m.query, options: normalizedOptions }, ...existing],
        };
        break;
      }
      case 'removeSavedSearch': {
        state = { ...state, savedSearches: state.savedSearches.filter((s) => s.id !== m.id) };
        break;
      }
      case 'setLastSearch': {
        state = { ...state, lastSearch: m.session };
        break;
      }
      case 'setLastRadarSearch': {
        state = {
          ...state,
          lastRadarSearch: m.session,
          radarHistory: m.session
            ? mergeRadarHistory(state.radarHistory, m.session)
            : state.radarHistory,
        };
        break;
      }
      case 'setLastPythonScout': {
        state = { ...state, lastPythonScout: m.session };
        break;
      }
      case 'setLastChannelAnalysis': {
        state = { ...state, lastChannelAnalysis: m.session };
        break;
      }
      case 'setProjectLiveCache': {
        const nextCache = { ...state.projectLiveCache };
        if (!m.entry) {
          delete nextCache[m.projectId];
        } else {
          nextCache[m.projectId] = m.entry;
          const entries = Object.entries(nextCache);
          if (entries.length > PROJECT_LIVE_CACHE_MAX) {
            entries.sort((a, b) => b[1].savedAt - a[1].savedAt);
            state = {
              ...state,
              projectLiveCache: Object.fromEntries(entries.slice(0, PROJECT_LIVE_CACHE_MAX)),
            };
            break;
          }
        }
        state = { ...state, projectLiveCache: nextCache };
        break;
      }
      case 'setProjectGeminiResearch': {
        if (
          !m.projectId ||
          m.projectId === '__proto__' ||
          m.projectId === 'constructor' ||
          m.projectId === 'prototype'
        ) {
          break;
        }
        const nextMap = { ...state.geminiResearchByProject };
        if (!m.result) {
          delete nextMap[m.projectId];
        } else {
          const prev = Object.prototype.hasOwnProperty.call(nextMap, m.projectId)
            ? nextMap[m.projectId]
            : undefined;
          nextMap[m.projectId] = mergeProjectResearchResults(prev, m.result);
          const entries = Object.entries(nextMap);
          if (entries.length > GEMINI_RESEARCH_MAX) {
            entries.sort((a, b) => b[1].completedAt - a[1].completedAt);
            state = {
              ...state,
              geminiResearchByProject: Object.fromEntries(entries.slice(0, GEMINI_RESEARCH_MAX)),
            };
            break;
          }
        }
        state = { ...state, geminiResearchByProject: nextMap };
        break;
      }
      case 'setProjectStudioPrefs': {
        if (
          !m.projectId ||
          m.projectId === '__proto__' ||
          m.projectId === 'constructor' ||
          m.projectId === 'prototype'
        ) {
          break;
        }
        const nextMap = { ...state.projectStudioPrefsByProject };
        const prev = Object.prototype.hasOwnProperty.call(nextMap, m.projectId)
          ? nextMap[m.projectId]
          : undefined;
        nextMap[m.projectId] = {
          ...(prev ?? { updatedAt: m.updatedAt }),
          ...m.patch,
          updatedAt: m.updatedAt,
        };
        const entries = Object.entries(nextMap);
        if (entries.length > PROJECT_STUDIO_PREFS_MAX) {
          entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
          state = {
            ...state,
            projectStudioPrefsByProject: Object.fromEntries(
              entries.slice(0, PROJECT_STUDIO_PREFS_MAX),
            ),
          };
          break;
        }
        state = { ...state, projectStudioPrefsByProject: nextMap };
        break;
      }
      case 'setSavedVideo': {
        const filtered = state.savedVideos.filter((v) => v.id !== m.video.id);
        state = {
          ...state,
          savedVideos: m.saved ? [m.video, ...filtered] : filtered,
        };
        break;
      }
      case 'setAnnotation': {
        if (!m.key || m.key === '__proto__' || m.key === 'constructor' || m.key === 'prototype') {
          break;
        }
        const prev = Object.prototype.hasOwnProperty.call(state.annotations, m.key)
          ? state.annotations[m.key]
          : {};
        const mergedAnn: ItemAnnotation = { ...prev, ...m.patch, updatedAt: Date.now() };
        if (!mergedAnn.tag) delete mergedAnn.tag;
        if (!mergedAnn.note?.trim()) delete mergedAnn.note;
        if (!mergedAnn.quotes?.length) delete mergedAnn.quotes;
        const nextMap = { ...state.annotations };
        if (!mergedAnn.tag && !mergedAnn.note && !mergedAnn.quotes?.length) {
          delete nextMap[m.key];
        } else {
          nextMap[m.key] = mergedAnn;
        }
        state = { ...state, annotations: nextMap };
        break;
      }
      case 'setStoryQuote': {
        const itemKey = `story:${m.storyId}`;
        const existing = state.annotations[itemKey];
        const currentQuotes = existing?.quotes ?? [];
        const hasQuote = currentQuotes.includes(m.quote);
        const nextQuotes = m.included
          ? hasQuote
            ? currentQuotes
            : [...currentQuotes, m.quote]
          : currentQuotes.filter((q) => q !== m.quote);
        const nextAnn: ItemAnnotation = {
          tag: existing?.tag,
          note: existing?.note,
          quotes: nextQuotes.length > 0 ? nextQuotes : undefined,
          updatedAt: Date.now(),
        };
        const nextMap = { ...state.annotations };
        if (nextAnn.tag || nextAnn.note || nextAnn.quotes?.length) {
          nextMap[itemKey] = nextAnn;
        } else {
          delete nextMap[itemKey];
        }
        state = { ...state, annotations: nextMap };
        break;
      }
      case 'createProject': {
        state = {
          ...state,
          projects: [m.project, ...state.projects.filter((p) => p.id !== m.project.id)],
        };
        break;
      }
      case 'deleteProject': {
        const nextCache = { ...state.projectLiveCache };
        const nextGemini = { ...state.geminiResearchByProject };
        const nextPrefs = { ...state.projectStudioPrefsByProject };
        let touchedSearch = false;
        if (Object.prototype.hasOwnProperty.call(nextCache, m.projectId)) {
          delete nextCache[m.projectId];
          touchedSearch = true;
        }
        if (Object.prototype.hasOwnProperty.call(nextGemini, m.projectId)) {
          delete nextGemini[m.projectId];
          touchedSearch = true;
        }
        if (Object.prototype.hasOwnProperty.call(nextPrefs, m.projectId)) {
          delete nextPrefs[m.projectId];
          touchedSearch = true;
        }
        if (touchedSearch) {
          affected.add('search');
        }
        state = {
          ...state,
          projects: state.projects.filter((p) => p.id !== m.projectId),
          projectLiveCache: nextCache,
          geminiResearchByProject: nextGemini,
          projectStudioPrefsByProject: nextPrefs,
        };
        break;
      }
      case 'setProjectMembership': {
        state = {
          ...state,
          projects: state.projects.map((p) => {
            if (p.id !== m.projectId) return p;
            const listKey = m.kind === 'story' ? 'storyIds' : 'videoIds';
            const exists = p[listKey].includes(m.itemId);
            const nextList = m.included
              ? exists
                ? p[listKey]
                : [m.itemId, ...p[listKey]]
              : p[listKey].filter((id) => id !== m.itemId);
            return {
              ...p,
              [listKey]: nextList,
              updatedAt: Date.now(),
            };
          }),
        };
        break;
      }
      case 'addGlossaryEntry': {
        const existing = state.glossary.filter(
          (g) => g.source.toLowerCase() !== m.entry.source.toLowerCase(),
        );
        state = { ...state, glossary: [m.entry, ...existing].slice(0, 80) };
        break;
      }
      case 'removeGlossaryEntry': {
        state = { ...state, glossary: state.glossary.filter((g) => g.id !== m.id) };
        break;
      }
      case 'resetGlossary': {
        state = { ...state, glossary: DEFAULT_GLOSSARY };
        break;
      }
      case 'addTimestampNote': {
        const existing = state.timestampNotes[m.videoId] ?? [];
        const sorted = [...existing.filter((n) => n.id !== m.note.id), m.note].sort(
          (a, b) => a.seconds - b.seconds,
        );
        state = { ...state, timestampNotes: { ...state.timestampNotes, [m.videoId]: sorted } };
        break;
      }
      case 'removeTimestampNote': {
        const existing = state.timestampNotes[m.videoId] ?? [];
        const filtered = existing.filter((n) => n.id !== m.noteId);
        const nextMap = { ...state.timestampNotes };
        if (filtered.length) nextMap[m.videoId] = filtered;
        else delete nextMap[m.videoId];
        state = { ...state, timestampNotes: nextMap };
        break;
      }
      case 'recordQuotaUsage': {
        const prev =
          state.quota.date === today ? state.quota : { date: today, used: 0, searchCalls: 0 };
        const prevBuckets = prev.buckets ?? emptyQuotaBuckets();
        const searchDelta = m.bucketDelta?.searchRequests ?? 0;
        const nextSearchCalls = (prev.searchCalls ?? prevBuckets.searchRequests) + searchDelta;
        state = {
          ...state,
          quota: {
            date: today,
            used: prev.used + Math.max(0, Math.round(m.units)),
            searchCalls: nextSearchCalls,
            buckets: {
              searchRequests: prevBuckets.searchRequests + searchDelta,
              detailRequests: prevBuckets.detailRequests + (m.bucketDelta?.detailRequests ?? 0),
              directLookups: prevBuckets.directLookups + (m.bucketDelta?.directLookups ?? 0),
              keyTests: prevBuckets.keyTests + (m.bucketDelta?.keyTests ?? 0),
              paginationRequests:
                prevBuckets.paginationRequests + (m.bucketDelta?.paginationRequests ?? 0),
              uncertainRequests:
                (prevBuckets.uncertainRequests ?? 0) + (m.bucketDelta?.uncertainRequests ?? 0),
              uncertainSearchCalls:
                (prevBuckets.uncertainSearchCalls ?? 0) +
                (m.bucketDelta?.uncertainSearchCalls ?? 0),
              uncertainGeneralRequests:
                (prevBuckets.uncertainGeneralRequests ?? 0) +
                (m.bucketDelta?.uncertainGeneralRequests ?? 0),
            },
          },
        };
        break;
      }
      case 'setThemeMode':
        state = { ...state, themeMode: m.themeMode };
        break;
      case 'setDailyReminderEnabled':
        state = { ...state, dailyReminderEnabled: m.enabled };
        break;
      case 'setDailyReminderHour':
        state = { ...state, dailyReminderHour: m.hour };
        break;
      case 'setWatchlistAlertsEnabled':
        state = { ...state, watchlistAlertsEnabled: m.enabled };
        break;
    }
  }

  return { state, sections: Array.from(affected) };
}

function flushDirtySections(getState: () => ResearchStore): Promise<boolean> {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = undefined;
  }
  if (!dirtySections.size) return Promise.resolve(true);

  const state = getState();
  if (!state.ready) {
    return Promise.resolve(false);
  }
  const snapshotVersions = new Map<ResearchSectionKey, number>();
  const payload: Partial<Record<ResearchSectionKey, string>> = {};
  for (const section of dirtySections) {
    snapshotVersions.set(section, sectionVersions.get(section) ?? 0);
    payload[section] = serializeSectionFromPersisted(state, section);
  }

  let succeeded = false;
  const run = persistQueue.then(async () => {
    try {
      await storagePool.enqueue(() => writeResearchSections(payload), {
        priority: 'critical',
      });
      // Clear ONLY sections whose write succeeded and that were not re-dirtied while writing.
      for (const [section, version] of snapshotVersions.entries()) {
        if ((sectionVersions.get(section) ?? 0) === version) {
          dirtySections.delete(section);
        }
      }
      retryAttempt = 0;
      succeeded = true;
      const remainingFailed = Array.from(dirtySections);
      useResearch.setState({
        storageError: remainingFailed.length ? useResearch.getState().storageError : '',
        failedSections: remainingFailed,
      });
    } catch (err) {
      succeeded = false;
      recordStorageWriteError();
      const msg =
        err instanceof Error ? err.message : 'Could not save research library changes to storage.';
      const failedList = Array.from(snapshotVersions.keys());
      useResearch.setState({
        storageError: msg,
        failedSections: Array.from(
          new Set([...useResearch.getState().failedSections, ...failedList]),
        ),
      });
      recordDiagnostic('storage', `Research write failed (${failedList.join(', ')})`, msg);

      // Schedule bounded retry with exponential backoff while keeping dirty sections intact.
      if (retryAttempt < RETRY_DELAYS_MS.length) {
        const delay = RETRY_DELAYS_MS[retryAttempt];
        retryAttempt += 1;
        recordStorageRetry();
        if (retryTimer) clearTimeout(retryTimer);
        retryTimer = setTimeout(() => {
          retryTimer = undefined;
          void flushDirtySections(getState);
        }, delay);
      }
    }
  });

  persistQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run.then(() => succeeded);
}

function persistImmediate(sections: readonly ResearchSectionKey[]): Promise<boolean> {
  for (const section of sections) {
    dirtySections.add(section);
    sectionVersions.set(section, (sectionVersions.get(section) ?? 0) + 1);
  }
  return flushDirtySections(() => useResearch.getState());
}

function persist(
  state: ResearchStore,
  sections: ResearchSectionKey | readonly ResearchSectionKey[],
  immediate = false,
): void {
  const list = Array.isArray(sections) ? sections : [sections];
  for (const section of list) {
    dirtySections.add(section);
    sectionVersions.set(section, (sectionVersions.get(section) ?? 0) + 1);
  }

  if (!state.ready) {
    return;
  }
  if (immediate) {
    void flushDirtySections(() => useResearch.getState());
    return;
  }
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    void flushDirtySections(() => useResearch.getState());
  }, PERSIST_DEBOUNCE_MS);
}

export type QuotaReservationKind = 'search' | 'details' | 'direct';

let reservedQuotaDay = '';
let reservedSearchCalls = 0;
let reservedGeneralUnits = 0;

function syncReservationDay() {
  const today = todayKey();
  if (reservedQuotaDay !== today) {
    reservedQuotaDay = today;
    reservedSearchCalls = 0;
    reservedGeneralUnits = 0;
  }
}

export function currentQuotaDay(): string {
  return todayKey();
}

/**
 * Atomically checks and reserves one or more quota slots before an API request is dispatched,
 * preventing concurrent screens/jobs from simultaneously passing the daily limit.
 */
export function tryReserveQuota(kind: QuotaReservationKind, units = 1): boolean {
  const amount = Math.max(1, Math.floor(units));
  syncReservationDay();
  const usage = quotaUsageToday(useResearch.getState().quota);
  if (kind === 'search') {
    if (usage.searchCalls + reservedSearchCalls + amount > DAILY_YOUTUBE_SEARCH_LIMIT) {
      return false;
    }
    reservedSearchCalls += amount;
    return true;
  }
  if (usage.generalUnits + reservedGeneralUnits + amount > DAILY_YOUTUBE_QUOTA_LIMIT) {
    return false;
  }
  reservedGeneralUnits += amount;
  return true;
}

export function releaseQuotaReservation(
  kind: QuotaReservationKind,
  units = 1,
  reservedDay?: string,
): void {
  const amount = Math.max(1, Math.floor(units));
  syncReservationDay();
  // Ignore stale releases from requests started before Pacific midnight rollover.
  if (reservedDay && reservedDay !== reservedQuotaDay) {
    return;
  }
  if (kind === 'search') {
    reservedSearchCalls = Math.max(0, reservedSearchCalls - amount);
  } else {
    reservedGeneralUnits = Math.max(0, reservedGeneralUnits - amount);
  }
}

export async function flushResearchStoreNow(): Promise<boolean> {
  if (!useResearch.getState().ready) {
    if (dirtySections.size > 0 || preReadyMutationJournal.length > 0) {
      await useResearch
        .getState()
        .load()
        .catch(() => undefined);
    } else if (loadJob) {
      await loadJob.catch(() => undefined);
    }
  }
  return flushDirtySections(() => useResearch.getState());
}

export const useResearch = create<ResearchStore>((set, get) => ({
  ...emptyPersisted,
  ready: false,
  storageError: '',
  corruptSections: [],
  failedSections: [],

  retryPersist() {
    retryAttempt = 0;
    return flushDirtySections(() => get());
  },

  load() {
    if (get().ready) return Promise.resolve();
    loadJob ??= (async () => {
      try {
        let parsed: Persisted | undefined;
        let migratedFromLegacy = false;
        let corruptSections: ResearchSectionKey[] = [];

        const sectionsRes = await readAllResearchSectionsStrict();
        if (!sectionsRes.ok) {
          set({
            ready: false,
            storageError: sectionsRes.error || 'Could not read research library from storage.',
          });
          recordDiagnostic('storage', 'Research library read failed', sectionsRes.error);
          return;
        }

        const sections = sectionsRes.data;
        if (Object.keys(sections).length > 0) {
          const mergedSections: Partial<Record<ResearchSectionKey, string>> = { ...sections };
          const missingSections = ALL_SECTIONS.filter((k) => mergedSections[k] === undefined);
          if (missingSections.length > 0) {
            const legacyJson = await AsyncStorage.getItem(STORAGE_KEY).catch(() => null);
            if (legacyJson) {
              try {
                const legacyParsed = persistedSchema.safeParse(JSON.parse(legacyJson));
                if (legacyParsed.success) {
                  for (const key of missingSections) {
                    mergedSections[key] = serializeSectionFromPersisted(legacyParsed.data, key);
                  }
                  migratedFromLegacy = true;
                }
              } catch {
                // Legacy blob is malformed; keep the structured sections that succeeded.
              }
            }
          }
          const hydrated = hydrateResearchSections(mergedSections);
          parsed = hydrated.state;
          corruptSections = hydrated.corruptSections;
          if (corruptSections.length > 0) {
            recordDiagnostic(
              'storage',
              `Recovered research library with ${corruptSections.length} corrupt section(s)`,
              corruptSections.join(', '),
            );
            for (const [sec, rawPayload] of Object.entries(hydrated.corruptPayloads)) {
              if (typeof rawPayload === 'string') {
                try {
                  await setMetaValueStrict(`quarantine:research:${sec}`, rawPayload);
                } catch (qErr) {
                  recordDiagnostic(
                    'storage',
                    `Failed to quarantine corrupt research section ${sec}`,
                    qErr instanceof Error ? qErr.message : String(qErr),
                  );
                  set({
                    ready: false,
                    storageError:
                      'Corrupt research data could not be safely quarantined. Writes are paused to protect existing data.',
                  });
                  return;
                }
              }
            }
          }
        } else {
          // One-time safe migration from monolithic AsyncStorage blob to structured SQLite sections
          const json = await AsyncStorage.getItem(STORAGE_KEY);
          if (json) {
            try {
              const decoded: unknown = JSON.parse(json);
              const legacyParsed = persistedSchema.safeParse(decoded);
              if (legacyParsed.success) {
                parsed = legacyParsed.data;
                migratedFromLegacy = true;
              } else {
                // Preserve corrupt legacy blob so data is never silently discarded
                await AsyncStorage.setItem(CORRUPT_LEGACY_PRESERVATION_KEY, json).catch(
                  () => undefined,
                );
                recordDiagnostic(
                  'storage',
                  'Legacy research blob failed validation; preserved raw copy',
                );
              }
            } catch {
              await AsyncStorage.setItem(CORRUPT_LEGACY_PRESERVATION_KEY, json).catch(
                () => undefined,
              );
              recordDiagnostic(
                'storage',
                'Legacy research blob is invalid JSON; preserved raw copy',
              );
            }
          }
        }

        if (parsed) {
          const today = todayKey();
          const quota = parsed.quota.date === today ? parsed.quota : { date: today, used: 0 };
          const journalSnapshot = preReadyMutationJournal.splice(0);
          const hadOverflow = preReadyMutationOverflowed;
          preReadyMutationOverflowed = false;
          const hadPreReadyMutations = journalSnapshot.length > 0;
          const replayed = hadPreReadyMutations
            ? replayPreReadyMutations(parsed, journalSnapshot)
            : { state: { ...parsed, quota }, sections: [] as ResearchSectionKey[] };

          set({
            ...replayed.state,
            ready: true,
            storageError: hadOverflow
              ? 'Too many edits occurred while storage was initializing; the oldest queued edits could not be replayed.'
              : '',
            corruptSections,
          });

          if (migratedFromLegacy || hadPreReadyMutations) {
            const sectionsToWrite: readonly ResearchSectionKey[] = migratedFromLegacy
              ? ALL_SECTIONS
              : replayed.sections;
            const wrote = await persistImmediate(sectionsToWrite);
            if (migratedFromLegacy && wrote) {
              // Remove legacy AsyncStorage blob ONLY after durable write is confirmed
              await AsyncStorage.removeItem(STORAGE_KEY).catch(() => undefined);
            }
          }
        } else {
          const journalSnapshot = preReadyMutationJournal.splice(0);
          const hadOverflow = preReadyMutationOverflowed;
          preReadyMutationOverflowed = false;
          if (journalSnapshot.length > 0) {
            const replayed = replayPreReadyMutations(emptyPersisted, journalSnapshot);
            set({
              ...replayed.state,
              ready: true,
              storageError: hadOverflow
                ? 'Too many edits occurred while storage was initializing; the oldest queued edits could not be replayed.'
                : '',
              corruptSections: [],
            });
            await persistImmediate(replayed.sections);
          } else {
            set({ ready: true, storageError: '', corruptSections: [] });
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not load research library.';
        set({ ready: false, storageError: msg });
        recordDiagnostic('storage', 'Unexpected error loading research library', msg);
      }
    })().finally(() => {
      loadJob = undefined;
    });
    return loadJob;
  },

  toggleSourceEnabled(desk, name) {
    const current = get().disabledSources[desk];
    const desiredEnabled = current.includes(name);
    recordPreReadyMutation(get().ready, {
      section: 'sources',
      op: 'setSourceEnabled',
      desk,
      name,
      enabled: desiredEnabled,
    });
    const nextDesk = desiredEnabled ? current.filter((item) => item !== name) : [...current, name];
    set({
      disabledSources: {
        ...get().disabledSources,
        [desk]: nextDesk,
      },
    });
    persist(get(), 'sources');
  },

  addCustomSource(desk, source) {
    recordPreReadyMutation(get().ready, {
      section: 'sources',
      op: 'addCustomSource',
      desk,
      source,
    });
    const existing = get().customSources[desk].filter(
      (item) => item.name.toLowerCase() !== source.name.toLowerCase(),
    );
    set({
      customSources: {
        ...get().customSources,
        [desk]: [...existing, source],
      },
    });
    persist(get(), 'sources', true);
  },

  removeCustomSource(desk, name) {
    recordPreReadyMutation(get().ready, {
      section: 'sources',
      op: 'removeCustomSource',
      desk,
      name,
    });
    set({
      customSources: {
        ...get().customSources,
        [desk]: get().customSources[desk].filter((item) => item.name !== name),
      },
      disabledSources: {
        ...get().disabledSources,
        [desk]: get().disabledSources[desk].filter((item) => item !== name),
      },
    });
    persist(get(), 'sources', true);
  },

  getAllSources(desk) {
    return [...sources[desk], ...get().customSources[desk]];
  },

  getActiveSources(desk) {
    const disabled = new Set(get().disabledSources[desk]);
    return [...sources[desk], ...get().customSources[desk]].filter(
      (source) => Boolean(source.feed) && !disabled.has(source.name),
    );
  },

  addKeyword(keyword) {
    const clean = keyword.trim();
    if (!clean) return;
    recordPreReadyMutation(get().ready, { section: 'watchlist', op: 'addKeyword', keyword: clean });
    const exists = get().watchlist.some((w) => w.toLowerCase() === clean.toLowerCase());
    if (exists) return;
    set({ watchlist: [clean, ...get().watchlist].slice(0, 30) });
    persist(get(), 'watchlist');
  },

  removeKeyword(keyword) {
    recordPreReadyMutation(get().ready, { section: 'watchlist', op: 'removeKeyword', keyword });
    set({ watchlist: get().watchlist.filter((w) => w !== keyword) });
    persist(get(), 'watchlist');
  },

  pushSearchHistory(query) {
    const clean = query.trim();
    if (!clean) return;
    recordPreReadyMutation(get().ready, {
      section: 'search',
      op: 'pushSearchHistory',
      query: clean,
    });
    const filtered = get().searchHistory.filter((q) => q.toLowerCase() !== clean.toLowerCase());
    set({ searchHistory: [clean, ...filtered].slice(0, MAX_HISTORY) });
    persist(get(), 'search');
  },

  removeSearchHistory(query) {
    recordPreReadyMutation(get().ready, { section: 'search', op: 'removeSearchHistory', query });
    set({ searchHistory: get().searchHistory.filter((q) => q !== query) });
    persist(get(), 'search');
  },

  clearSearchHistory() {
    recordPreReadyMutation(get().ready, { section: 'search', op: 'clearSearchHistory' });
    set({ searchHistory: [] });
    persist(get(), 'search');
  },

  saveSearch(query, options) {
    const clean = query.trim();
    if (!clean) return;
    const normalizedOptions = { ...defaultOptions, ...options };
    recordPreReadyMutation(get().ready, {
      section: 'search',
      op: 'saveSearch',
      query: clean,
      options: normalizedOptions,
    });
    const id = savedSearchKey(clean, normalizedOptions);
    const existing = get().savedSearches.filter(
      (s) => s.id !== id && !isSameSavedSearch(s, { query: clean, options: normalizedOptions }),
    );
    set({
      savedSearches: [{ id, query: clean, options: normalizedOptions }, ...existing],
    });
    persist(get(), 'search');
  },

  removeSavedSearch(id) {
    recordPreReadyMutation(get().ready, { section: 'search', op: 'removeSavedSearch', id });
    set({ savedSearches: get().savedSearches.filter((s) => s.id !== id) });
    persist(get(), 'search');
  },

  setLastSearch(session) {
    recordPreReadyMutation(get().ready, { section: 'search', op: 'setLastSearch', session });
    set({ lastSearch: session });
    persist(get(), 'search');
  },

  setLastRadarSearch(session) {
    recordPreReadyMutation(get().ready, { section: 'search', op: 'setLastRadarSearch', session });
    set((state) => ({
      lastRadarSearch: session,
      radarHistory: session ? mergeRadarHistory(state.radarHistory, session) : state.radarHistory,
    }));
    persist(get(), 'search');
  },

  setLastPythonScout(session) {
    recordPreReadyMutation(get().ready, { section: 'search', op: 'setLastPythonScout', session });
    set({ lastPythonScout: session });
    persist(get(), 'search');
  },

  setLastChannelAnalysis(session) {
    const compactSession = session
      ? {
          ...session,
          dataset: {
            ...session.dataset,
            videos: session.dataset.videos.map((v) => ({
              ...v,
              description:
                v.description && v.description.length > 900
                  ? v.description.slice(0, 900)
                  : v.description,
              tags: v.tags && v.tags.length > 20 ? v.tags.slice(0, 20) : v.tags,
            })),
          },
        }
      : null;
    recordPreReadyMutation(get().ready, {
      section: 'search',
      op: 'setLastChannelAnalysis',
      session: compactSession,
    });
    set({ lastChannelAnalysis: compactSession });
    persist(get(), 'search');
  },

  setProjectLiveCache(projectId, entry) {
    if (!projectId) return;
    recordPreReadyMutation(get().ready, {
      section: 'search',
      op: 'setProjectLiveCache',
      projectId,
      entry,
    });
    const nextCache = { ...get().projectLiveCache };
    if (!entry) {
      delete nextCache[projectId];
    } else {
      nextCache[projectId] = entry;
      const entries = Object.entries(nextCache);
      if (entries.length > PROJECT_LIVE_CACHE_MAX) {
        entries.sort((a, b) => b[1].savedAt - a[1].savedAt);
        set({
          projectLiveCache: Object.fromEntries(entries.slice(0, PROJECT_LIVE_CACHE_MAX)),
        });
        persist(get(), 'search');
        return;
      }
    }
    set({ projectLiveCache: nextCache });
    persist(get(), 'search');
  },

  setProjectGeminiResearch(projectId, result) {
    if (
      !projectId ||
      projectId === '__proto__' ||
      projectId === 'constructor' ||
      projectId === 'prototype'
    ) {
      return;
    }
    recordPreReadyMutation(get().ready, {
      section: 'search',
      op: 'setProjectGeminiResearch',
      projectId,
      result,
    });
    const nextMap = { ...get().geminiResearchByProject };
    if (!result) {
      delete nextMap[projectId];
    } else {
      const prev = Object.prototype.hasOwnProperty.call(nextMap, projectId)
        ? nextMap[projectId]
        : undefined;
      nextMap[projectId] = mergeProjectResearchResults(prev, result);
      const entries = Object.entries(nextMap);
      if (entries.length > GEMINI_RESEARCH_MAX) {
        entries.sort((a, b) => b[1].completedAt - a[1].completedAt);
        set({
          geminiResearchByProject: Object.fromEntries(entries.slice(0, GEMINI_RESEARCH_MAX)),
        });
        persist(get(), 'search');
        return;
      }
    }
    set({ geminiResearchByProject: nextMap });
    persist(get(), 'search');
  },

  setProjectStudioPrefs(projectId, patch) {
    if (
      !projectId ||
      projectId === '__proto__' ||
      projectId === 'constructor' ||
      projectId === 'prototype'
    ) {
      return;
    }
    const updatedAt = Date.now();
    recordPreReadyMutation(get().ready, {
      section: 'search',
      op: 'setProjectStudioPrefs',
      projectId,
      patch,
      updatedAt,
    });
    const nextMap = { ...get().projectStudioPrefsByProject };
    const prev = Object.prototype.hasOwnProperty.call(nextMap, projectId)
      ? nextMap[projectId]
      : undefined;
    nextMap[projectId] = {
      ...(prev ?? { updatedAt }),
      ...patch,
      updatedAt,
    };
    const entries = Object.entries(nextMap);
    if (entries.length > PROJECT_STUDIO_PREFS_MAX) {
      entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
      set({
        projectStudioPrefsByProject: Object.fromEntries(entries.slice(0, PROJECT_STUDIO_PREFS_MAX)),
      });
      persist(get(), 'search');
      return;
    }
    set({ projectStudioPrefsByProject: nextMap });
    persist(get(), 'search');
  },

  toggleSavedVideo(video) {
    const exists = get().savedVideos.some((v) => v.id === video.id);
    const desiredSaved = !exists;
    recordPreReadyMutation(get().ready, {
      section: 'saved_videos',
      op: 'setSavedVideo',
      video,
      saved: desiredSaved,
    });
    const next = desiredSaved
      ? [video, ...get().savedVideos.filter((v) => v.id !== video.id)]
      : get().savedVideos.filter((v) => v.id !== video.id);
    set({ savedVideos: next });
    persist(get(), 'saved_videos');
  },

  ensureSavedVideo(video) {
    const exists = get().savedVideos.some((v) => v.id === video.id);
    if (exists) return;
    recordPreReadyMutation(get().ready, {
      section: 'saved_videos',
      op: 'setSavedVideo',
      video,
      saved: true,
    });
    const next = [video, ...get().savedVideos.filter((v) => v.id !== video.id)];
    set({ savedVideos: next });
    persist(get(), 'saved_videos');
  },

  setAnnotation(key, patch) {
    if (!key || key === '__proto__' || key === 'constructor' || key === 'prototype') return;
    recordPreReadyMutation(get().ready, {
      section: 'annotations',
      op: 'setAnnotation',
      key,
      patch,
    });
    const currentAnnotations = get().annotations;
    const prev = Object.prototype.hasOwnProperty.call(currentAnnotations, key)
      ? currentAnnotations[key]
      : {};
    const merged: ItemAnnotation = { ...prev, ...patch, updatedAt: Date.now() };
    if (!merged.tag) delete merged.tag;
    if (!merged.note?.trim()) delete merged.note;
    if (!merged.quotes?.length) delete merged.quotes;
    const next = { ...currentAnnotations };
    if (!merged.tag && !merged.note && !merged.quotes?.length) {
      delete next[key];
    } else {
      next[key] = merged;
    }
    set({ annotations: next });
    persist(get(), 'annotations');
  },

  createProject(name, description) {
    const now = Date.now();
    const project: ResearchProject = {
      id: `proj_${now}_${Math.random().toString(36).slice(2, 7)}`,
      name: name.trim(),
      description: description?.trim() || undefined,
      storyIds: [],
      videoIds: [],
      createdAt: now,
      updatedAt: now,
    };
    recordPreReadyMutation(get().ready, { section: 'projects', op: 'createProject', project });
    set({ projects: [project, ...get().projects] });
    persist(get(), 'projects', true);
    return project;
  },

  deleteProject(projectId) {
    recordPreReadyMutation(get().ready, { section: 'projects', op: 'deleteProject', projectId });
    const currentCache = get().projectLiveCache;
    const currentGemini = get().geminiResearchByProject;
    const currentPrefs = get().projectStudioPrefsByProject;
    const hasCache = Object.prototype.hasOwnProperty.call(currentCache, projectId);
    const hasGemini = Object.prototype.hasOwnProperty.call(currentGemini, projectId);
    const hasPrefs = Object.prototype.hasOwnProperty.call(currentPrefs, projectId);
    if (hasCache || hasGemini || hasPrefs) {
      const nextCache = { ...currentCache };
      const nextGemini = { ...currentGemini };
      const nextPrefs = { ...currentPrefs };
      if (hasCache) delete nextCache[projectId];
      if (hasGemini) delete nextGemini[projectId];
      if (hasPrefs) delete nextPrefs[projectId];
      set({
        projects: get().projects.filter((p) => p.id !== projectId),
        projectLiveCache: nextCache,
        geminiResearchByProject: nextGemini,
        projectStudioPrefsByProject: nextPrefs,
      });
      persist(get(), 'projects', true);
      persist(get(), 'search');
      return;
    }
    set({ projects: get().projects.filter((p) => p.id !== projectId) });
    persist(get(), 'projects', true);
  },

  toggleItemInProject(projectId, kind, itemId) {
    const target = get().projects.find((p) => p.id === projectId);
    const listKey = kind === 'story' ? 'storyIds' : 'videoIds';
    const desiredIncluded = target ? !target[listKey].includes(itemId) : true;
    recordPreReadyMutation(get().ready, {
      section: 'projects',
      op: 'setProjectMembership',
      projectId,
      kind,
      itemId,
      included: desiredIncluded,
    });
    const next = get().projects.map((p) => {
      if (p.id !== projectId) return p;
      const nextList = desiredIncluded
        ? p[listKey].includes(itemId)
          ? p[listKey]
          : [itemId, ...p[listKey]]
        : p[listKey].filter((id) => id !== itemId);
      return {
        ...p,
        [listKey]: nextList,
        updatedAt: Date.now(),
      };
    });
    set({ projects: next });
    persist(get(), 'projects');
  },

  addGlossaryEntry(source, target) {
    const cleanSource = source.trim();
    const cleanTarget = target.trim();
    if (!cleanSource || !cleanTarget) return;
    const existing = get().glossary.filter(
      (g) => g.source.toLowerCase() !== cleanSource.toLowerCase(),
    );
    const entry: GlossaryEntry = {
      id: `gloss_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      source: cleanSource,
      target: cleanTarget,
    };
    recordPreReadyMutation(get().ready, { section: 'glossary', op: 'addGlossaryEntry', entry });
    set({ glossary: [entry, ...existing].slice(0, 80) });
    persist(get(), 'glossary');
  },

  removeGlossaryEntry(id) {
    recordPreReadyMutation(get().ready, { section: 'glossary', op: 'removeGlossaryEntry', id });
    set({ glossary: get().glossary.filter((g) => g.id !== id) });
    persist(get(), 'glossary');
  },

  resetGlossary() {
    recordPreReadyMutation(get().ready, { section: 'glossary', op: 'resetGlossary' });
    set({ glossary: DEFAULT_GLOSSARY });
    persist(get(), 'glossary');
  },

  addTimestampNote(videoId, seconds, text) {
    const clean = text.trim();
    if (!clean) return;
    const note: TimestampNote = {
      id: `ts_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      seconds: Math.max(0, Math.floor(seconds)),
      text: clean,
      createdAt: Date.now(),
    };
    recordPreReadyMutation(get().ready, {
      section: 'timestamp_notes',
      op: 'addTimestampNote',
      videoId,
      note,
    });
    const existing = get().timestampNotes[videoId] ?? [];
    const sorted = [...existing, note].sort((a, b) => a.seconds - b.seconds);
    set({
      timestampNotes: {
        ...get().timestampNotes,
        [videoId]: sorted,
      },
    });
    persist(get(), 'timestamp_notes');
  },

  removeTimestampNote(videoId, noteId) {
    recordPreReadyMutation(get().ready, {
      section: 'timestamp_notes',
      op: 'removeTimestampNote',
      videoId,
      noteId,
    });
    const existing = get().timestampNotes[videoId] ?? [];
    const filtered = existing.filter((n) => n.id !== noteId);
    const next = { ...get().timestampNotes };
    if (filtered.length) next[videoId] = filtered;
    else delete next[videoId];
    set({ timestampNotes: next });
    persist(get(), 'timestamp_notes');
  },

  recordQuotaUsage(units, bucketDelta) {
    recordPreReadyMutation(get().ready, {
      section: 'settings',
      op: 'recordQuotaUsage',
      units,
      bucketDelta,
    });
    const today = todayKey();
    const current = get().quota;
    const isSameDay = current.date === today;
    const prevBuckets = isSameDay && current.buckets ? current.buckets : emptyQuotaBuckets();
    const searchDelta = bucketDelta?.searchRequests ?? 0;
    const nextBuckets = {
      searchRequests: prevBuckets.searchRequests + searchDelta,
      detailRequests: prevBuckets.detailRequests + (bucketDelta?.detailRequests ?? 0),
      directLookups: prevBuckets.directLookups + (bucketDelta?.directLookups ?? 0),
      keyTests: prevBuckets.keyTests + (bucketDelta?.keyTests ?? 0),
      paginationRequests: prevBuckets.paginationRequests + (bucketDelta?.paginationRequests ?? 0),
      uncertainRequests:
        (prevBuckets.uncertainRequests ?? 0) + (bucketDelta?.uncertainRequests ?? 0),
      uncertainSearchCalls:
        (prevBuckets.uncertainSearchCalls ?? 0) + (bucketDelta?.uncertainSearchCalls ?? 0),
      uncertainGeneralRequests:
        (prevBuckets.uncertainGeneralRequests ?? 0) + (bucketDelta?.uncertainGeneralRequests ?? 0),
    };
    const used = (isSameDay ? current.used : 0) + Math.max(0, Math.round(units));
    const searchCalls =
      (isSameDay ? (current.searchCalls ?? prevBuckets.searchRequests) : 0) + searchDelta;
    set({ quota: { date: today, used, searchCalls, buckets: nextBuckets } });
    persist(get(), 'settings');
  },

  setThemeMode(themeMode) {
    recordPreReadyMutation(get().ready, { section: 'settings', op: 'setThemeMode', themeMode });
    set({ themeMode });
    persist(get(), 'settings');
  },

  setDailyReminderEnabled(dailyReminderEnabled) {
    recordPreReadyMutation(get().ready, {
      section: 'settings',
      op: 'setDailyReminderEnabled',
      enabled: dailyReminderEnabled,
    });
    set({ dailyReminderEnabled });
    persist(get(), 'settings');
  },

  setDailyReminderHour(hour) {
    const clamped = Math.max(0, Math.min(23, Math.trunc(hour)));
    recordPreReadyMutation(get().ready, {
      section: 'settings',
      op: 'setDailyReminderHour',
      hour: clamped,
    });
    set({ dailyReminderHour: clamped });
    persist(get(), 'settings');
  },

  setWatchlistAlertsEnabled(watchlistAlertsEnabled) {
    recordPreReadyMutation(get().ready, {
      section: 'settings',
      op: 'setWatchlistAlertsEnabled',
      enabled: watchlistAlertsEnabled,
    });
    set({ watchlistAlertsEnabled });
    persist(get(), 'settings');
  },

  toggleStoryQuote(storyId, quote) {
    const clean = quote.trim();
    if (!clean) return;
    const itemKey = `story:${storyId}`;
    const existing = get().annotations[itemKey];
    const currentQuotes = existing?.quotes ?? [];
    const desiredIncluded = !currentQuotes.includes(clean);
    recordPreReadyMutation(get().ready, {
      section: 'annotations',
      op: 'setStoryQuote',
      storyId,
      quote: clean,
      included: desiredIncluded,
    });
    const nextQuotes = desiredIncluded
      ? [...currentQuotes, clean]
      : currentQuotes.filter((q) => q !== clean);
    const nextAnn: ItemAnnotation = {
      tag: existing?.tag,
      note: existing?.note,
      quotes: nextQuotes.length > 0 ? nextQuotes : undefined,
      updatedAt: Date.now(),
    };
    const nextMap = { ...get().annotations };
    if (nextAnn.tag || nextAnn.note || nextAnn.quotes?.length) {
      nextMap[itemKey] = nextAnn;
    } else {
      delete nextMap[itemKey];
    }
    set({ annotations: nextMap });
    persist(get(), 'annotations');
  },
}));

export function getCustomTrustedHosts(): string[] {
  const { customSources } = useResearch.getState();
  const hosts: string[] = [];
  for (const list of Object.values(customSources)) {
    for (const source of list) {
      for (const entry of [source.site, source.feed]) {
        if (!entry) continue;
        try {
          hosts.push(new URL(entry).hostname.replace(/^www\./, '').toLowerCase());
        } catch {
          // Ignore malformed host
        }
      }
    }
  }
  return hosts;
}
