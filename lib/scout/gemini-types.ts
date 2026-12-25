import type {
  ChannelPillarId,
  CosyVoiceInstructionCode,
  NarrativeModeId,
  ProductionLevelId,
  ResolvedChannelPillarId,
  ResolvedNarrativeModeId,
} from './channel-blueprint';
import type { GeminiFallbackEvent, GroundedSource } from './gemini-client';

export type AiProviderId = 'gemini' | 'groq';
export type AiProviderMode = 'auto' | 'gemini' | 'groq';

export interface AiSchedulerWaitEvent {
  callIndex: number;
  provider: AiProviderId;
  model?: string;
  stage: string;
  waitedMs: number;
  elapsedSincePrevStartMs: number;
  reason?: string;
  waitMs?: number;
  waitedAt?: string;
  estimatedInputTokens?: number;
  completionBudgetTokens?: number;
  remainingTokens?: number;
  resetTokens?: string;
  errorKind?: string;
}

export interface AiSchedulerProviderAttemptLog {
  callIndex: number;
  provider: AiProviderId;
  model?: string;
  stage: string;
  estimatedInputTokens: number;
  completionBudgetTokens: number;
  actualPromptTokens?: number;
  actualCompletionTokens?: number;
  remainingTokens?: number;
  remainingRequests?: number;
  resetTokens?: string;
  resetRequests?: string;
  waitedMs: number;
  waitReason?: string;
  errorKind?: string;
  timestamp: string;
}

export interface AiSchedulerStats {
  minIntervalMs: number;
  totalScheduledCalls: number;
  totalWaitMs: number;
  waitEvents: AiSchedulerWaitEvent[];
  waitsCount?: number;
  totalRequests?: number;
  totalTokensEstimated?: number;
  callsByProvider?: Partial<Record<AiProviderId, number>>;
  waitMsByProvider?: Partial<Record<AiProviderId, number>>;
  attemptLogs?: AiSchedulerProviderAttemptLog[];
  rateLimitsByProvider?: Partial<
    Record<
      AiProviderId,
      {
        limitRequests?: number;
        remainingRequests?: number;
        limitTokens?: number;
        remainingTokens?: number;
        resetRequests?: string;
        resetTokens?: string;
        retryAfterMs?: number;
      }
    >
  >;
}

export interface AiFailoverEvent {
  fromProvider: AiProviderId;
  toProvider: AiProviderId;
  stage: GeminiResearchStage;
  reason: string;
  errorKind: string;
  at: number;
  statusCode?: number;
  errorBodySnippet?: string;
  occurredAt?: string;
}

export interface AiTokenBudgetCallEntry {
  stage: string;
  provider: AiProviderId;
  model: string;
  promptChars: number;
  estimatedPromptTokens: number;
  compacted: boolean;
  estimatedCompletionTokens?: number;
  actualPromptTokens?: number;
  actualCompletionTokens?: number;
  preflightTotalTokens?: number;
  budgetCeilingTokens?: number;
  trimmedForBudget?: boolean;
  truncated?: boolean;
  errorKind?: string;
  timestamp?: string;
}

export interface AiTokenBudgetReport {
  totalPromptChars: number;
  totalEstimatedPromptTokens: number;
  calls: AiTokenBudgetCallEntry[];
  totalEstimatedInputTokens?: number;
  peakCallTokens?: number;
  compactionsApplied?: number;
  totalEstimatedCompletionTokens?: number;
  totalActualPromptTokens?: number;
  totalActualCompletionTokens?: number;
  budgetCeilingTokens?: number;
  compactionsCount?: number;
  preflightRejectionsCount?: number;
}

export interface ResearchStageHistoryEntry {
  stage: GeminiResearchStage;
  provider?: AiProviderId;
  model?: string;
  at: number;
  note?: string;
  startedAt?: string;
  completedAt?: string;
  durationMs?: number;
  status?: 'ok' | 'failed' | 'skipped';
  summary?: string;
  error?: string;
}

export type GeminiResearchStage =
  | 'prepare_context'
  | 'planning_request'
  | 'plan'
  | 'execute_engines'
  | 'retry_engines'
  | 'inspect_results'
  | 'channel_analysis'
  | 'refine_loop'
  | 'web_research'
  | 'live_grounding'
  | 'curation_synthesis'
  | 'synthesize'
  | 'sufficiency_gate'
  | 'follow_up_engines'
  | 'compile_prompt'
  | 'scheduler_wait'
  | 'done';

export interface GeminiResearchProgress {
  stage: GeminiResearchStage;
  round: number;
  maxRounds: number;
  messageFa: string;
  progressPct: number;
  activeModel?: string;
  activeTool?: string;
  activeProvider?: AiProviderId;
  schedulerWaitRemainingSec?: number;
  failoverActive?: boolean;
}

export interface GeminiInitialResearchPlan {
  topicInterpretation: string;
  disambiguationRisk: string;
  initialYoutubeQuery: string;
  initialRadarQuery: string;
  initialPythonTopic: string | null;
  expectedChannelTypes: string[];
  groundingQueriesPlanned: string[];
  sufficiencyTarget: string;
  rationaleFa?: string;
}

export interface GeminiYouTubeSearchPlan {
  query: string;
  order: 'relevance' | 'date' | 'viewCount' | 'rating';
  duration: 'any' | 'short' | 'medium' | 'long';
  days: number;
  count: number;
  language: 'en' | 'fa' | '';
  region: '' | 'US' | 'GB' | 'DE' | 'IR' | 'JP';
  definition?: 'any' | 'high' | 'standard';
  caption?: 'any' | 'closedCaption' | 'none';
  eventType?: 'any' | 'completed' | 'live' | 'upcoming';
}

export interface GeminiRadarPlan {
  query: string;
  order: 'relevance' | 'date' | 'viewCount' | 'rating';
  duration: 'any' | 'short' | 'medium' | 'long';
  days: number;
  count: number;
  language: 'en' | 'fa' | '';
  region?: '' | 'US' | 'GB' | 'DE' | 'IR' | 'JP';
}

export interface GeminiPythonScoutPlan {
  enabled: boolean;
  topic: string;
  since: 'any' | 'hour' | 'today' | 'week' | 'month' | 'year';
  length: 'any' | 'short' | 'medium' | 'long';
  sort: 'breakout' | 'momentum' | 'views' | 'engagement' | 'likes' | 'recent';
  maxResults: number;
}

export interface GeminiScienceSearchPlan {
  enabled: boolean;
  newsQuery: string;
  paperQuery: string;
}

export interface GeminiTabExecutionPlan {
  rationaleFa: string;
  executionSource?: 'gemini' | 'fallback' | 'mixed' | 'groq';
  youtubeSearch: GeminiYouTubeSearchPlan;
  opportunityRadar: GeminiRadarPlan;
  channelAnalyzerTargets: string[];
  pythonScout: GeminiPythonScoutPlan;
  scienceSearch?: GeminiScienceSearchPlan;
  channelAnalyzerSources?: Array<{
    target: string;
    executionSource: 'gemini' | 'fallback' | 'auto' | 'groq';
  }>;
  executedYoutubeRuns?: Array<
    GeminiYouTubeSearchPlan & { executionSource?: 'gemini' | 'fallback' | 'auto' | 'groq' }
  >;
  executedRadarRuns?: Array<
    GeminiRadarPlan & { executionSource?: 'gemini' | 'fallback' | 'auto' | 'groq' }
  >;
  executedPythonRuns?: Array<
    GeminiPythonScoutPlan & { executionSource?: 'gemini' | 'fallback' | 'auto' | 'groq' }
  >;
}

export interface GeminiNewsCandidate {
  id: string;
  desk: 'space' | 'youtube';
  title: string;
  source: string;
  official: boolean;
  publishedAt?: string;
  url: string;
  summary?: string;
}

export interface GeminiAcceptedVideo {
  videoId: string;
  title: string;
  channel: string;
  tab: 'youtubeSearch' | 'opportunityRadar' | 'pythonScout' | 'externalWebDiscovery';
  views?: string;
  subscribers?: string;
  viewsPerSub?: string;
  publishedAt?: string;
  reason: string;
  url: string;
  openingHook?: string;
  topComments?: string[];
  chapters?: string[];
}

export interface GeminiAcceptedChannel {
  input: string;
  channelId: string;
  title: string;
  subscribers: number | null;
  medianViews: number | null;
  uploadsPerMonth: number | null;
  topOutliers: string[];
  winningTitleWords: string[];
  reason: string;
}

export interface GeminiAcceptedNews {
  id: string;
  title: string;
  source: string;
  official: boolean;
  publishedAt?: string;
  url: string;
  keyTakeaway: string;
  epistemicStatus: 'measured' | 'hypothesis' | 'open_question' | 'news';
}

export interface GeminiAcceptedYouTubeUpdate {
  title: string;
  source: string;
  publishedAt?: string;
  url: string;
  relevanceNote: string;
}

export interface GeminiRejectedItem {
  tab:
    | 'youtubeSearch'
    | 'opportunityRadar'
    | 'pythonScout'
    | 'channelAnalyzer'
    | 'spaceNews'
    | 'youtubeNews'
    | 'externalWebDiscovery';
  label: string;
  idOrHandle: string;
  reason: string;
}

export interface GeminiVerifiedWebFinding {
  title: string;
  url: string;
  sourceName: string;
  publishedOrYear: string;
  keyFact: string;
  epistemicStatus: 'measured' | 'hypothesis' | 'open_question' | 'news';
  evidenceClassification?: GeminiEvidenceClassification;
  isPreprint?: boolean;
  peerReviewed?: boolean;
}

export interface GeminiEpisodeBrief {
  unfairAdvantageAngle: string;
  keyPhysicalMechanisms: string[];
  commonMisconceptions: string[];
  openQuestions: string[];
  recommendedTitles: string[];
  recommendedHooks: string[];
  seoPrimaryKeywords: string[];
  disambiguatedSearchQueries: string[];
  persianSummaryFa: string;
}

export interface GeminiAuditPacket {
  acceptedVideos: GeminiAcceptedVideo[];
  featuredVideoIds?: string[];
  acceptedChannels: GeminiAcceptedChannel[];
  acceptedNews: GeminiAcceptedNews[];
  acceptedYouTubeUpdates: GeminiAcceptedYouTubeUpdate[];
  rejectedItems: GeminiRejectedItem[];
  webFindings: GeminiVerifiedWebFinding[];
  episodeBrief?: GeminiEpisodeBrief;
  qualityPassed: boolean;
  completenessNoteFa: string;
  refinementNeeded: boolean;
  refinementAdvice?: {
    reasonFa: string;
    youtubeQuery?: string;
    radarQuery?: string;
    pythonTopic?: string;
    scienceQuery?: string;
    paperQuery?: string;
    channelTargets?: string[];
  };
}

export interface GeminiTabSummaryCounts {
  youtubeRaw: number;
  youtubeAccepted: number;
  radarRaw: number;
  radarAccepted: number;
  pythonRaw: number;
  pythonAccepted: number;
  channelsRaw: number;
  channelsAccepted: number;
  spaceNewsRaw: number;
  spaceNewsAccepted: number;
  youtubeNewsRaw: number;
  youtubeNewsAccepted: number;
  rejectedTotal: number;
  webFindingsCount: number;
  groundedSourcesCount: number;
  scienceNewsFound?: number;
  sciencePapersFound?: number;
  externalVideoCandidatesCount?: number;
}

export type GeminiSourceMode =
  | 'google_grounded'
  | 'live_science_apis'
  | 'news_cache'
  | 'model_knowledge'
  | 'four_engines_only';

export type GeminiLiveResearchStatus = 'grounded' | 'unavailable' | 'ungrounded' | 'failed';

export type EngineRunStatus = 'ok' | 'skipped' | 'failed' | 'empty';

export type DetailedEngineOutcome =
  | 'success_with_data'
  | 'success_empty'
  | 'cached_with_data'
  | 'failed_transient'
  | 'failed_permanent'
  | 'quota_limited'
  | 'skipped';

export interface ResearchAccumulationMeta {
  accumulatedRunsCount: number;
  providersContributed: string[];
  modelsContributed: string[];
  firstCollectedAt: number;
  lastUpdatedAt: number;
  latestRunStatus: 'ok' | 'partial' | 'failed';
  latestRunProvider?: string;
  latestRunModel?: string;
  latestRunCompletedAt?: number;
  preservedPriorDataOnLatestRun?: boolean;
  sourceRunHistory?: Array<{
    runId: string;
    provider: string;
    model: string;
    completedAt: number;
    status: 'ok' | 'partial' | 'failed';
    youtubeCount: number;
    radarCount: number;
    pythonCount: number;
    channelCount: number;
    groundedSourcesCount: number;
  }>;
}

export type GeminiEvidenceClassification =
  | 'OBSERVED / MEASURED'
  | 'PUBLISHED SCIENTIFIC INTERPRETATION'
  | 'THEORETICAL MODEL'
  | 'ESTIMATE / DEBATED'
  | 'PREPRINT'
  | 'VERIFIED JOURNAL-PUBLISHED WORK'
  | 'INSTITUTIONAL RELEASE'
  | 'NEWS REPORT'
  | 'NEEDS VERIFICATION';

export interface YouTubeSearchEngineRecord {
  videoId: string;
  title: string;
  url: string;
  channel: string;
  channelId: string | null;
  views: number | null;
  likes?: number | null;
  comments?: number | null;
  subscribers: number | null;
  viewsPerDay?: number | null;
  engagementRatePct?: number | null;
  publishedAt: string | null;
  duration: string | null;
  relevanceRank: number;
  query: string;
  retrievedAt: string;
  seenInRunIndexes?: number[];
  seenInQueries?: string[];
}

export interface YouTubeSearchRunRecord {
  runIndex: number;
  status: EngineRunStatus;
  query: string;
  options?: Record<string, unknown>;
  requestedOptions?: Record<string, unknown>;
  executionSource?: 'gemini' | 'fallback' | 'auto' | 'groq';
  retrievedAt: string;
  fromCache: boolean;
  totalAvailable: number;
  includedCount: number;
  omittedCount: number;
  error?: string;
  records: YouTubeSearchEngineRecord[];
}

export interface OpportunityRadarEngineRecord {
  videoId: string;
  title: string;
  url: string;
  channel: string;
  channelId: string | null;
  views: number | null;
  subscribers: number | null;
  viewsPerSub: number | null;
  viewsPerDay: number | null;
  momentumScore: number | null;
  band: string | null;
  relativeToMedian: number | null;
  baselineKind: string | null;
  engagementRatePct?: number | null;
  durationSeconds?: number | null;
  contentType?: string | null;
  titleFormat?: string | null;
  scoreReasons?: string[];
  publishedAt: string | null;
  sampleConfidence: string | null;
  query: string;
  retrievedAt: string;
  runIndex?: number;
}

export interface OpportunityRadarRunRecord {
  runIndex: number;
  status: EngineRunStatus;
  query: string;
  options?: Record<string, unknown>;
  requestedOptions?: Record<string, unknown>;
  executionSource?: 'gemini' | 'fallback' | 'auto' | 'groq';
  methodology: string;
  sampleConfidence?: string;
  medianViews: number | null;
  medianViewsPerDay: number | null;
  avgEngagementPct?: number | null;
  marketSignal?: string;
  retrievedAt: string;
  fromCache: boolean;
  totalAvailable: number;
  includedCount: number;
  omittedCount: number;
  error?: string;
  records: OpportunityRadarEngineRecord[];
}

export interface PythonScoutRunRecord {
  runIndex: number;
  status: EngineRunStatus;
  topic: string;
  options?: Record<string, unknown>;
  requestedOptions?: Record<string, unknown>;
  executionSource?: 'gemini' | 'fallback' | 'auto' | 'groq';
  ok: boolean;
  retrievedAt: string;
  fromCache: boolean;
  totalAvailable: number;
  includedCount: number;
  omittedCount: number;
  warnings: string[];
  error?: string;
  skippedReason?: string;
  workbookFileName?: string | null;
  quota?: { searchCalls: number; generalUnits: number } | null;
  columns?: string[];
  records: Array<Record<string, unknown>>;
}

export interface ChannelAnalyzerOutlierRecord {
  videoId: string;
  title: string;
  url: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  viewsPerDay: number | null;
  outlierScore: number | null;
  peerOutlierScore: number | null;
  baselineKind?: string | null;
  momentumScore: number | null;
  band: string | null;
  contentType?: string | null;
  duration?: string | null;
  titleFormat?: string | null;
  publishedAt: string | null;
}

export interface ChannelAnalyzerEngineRecord {
  channelId: string;
  title: string;
  subscriberCount: number | null;
  medianViews: number | null;
  meanViews: number | null;
  uploadsPerMonth: number | null;
  sampleSize: number;
  sampleConfidence: string;
  viewsSkew?: number | null;
  consistencyCV?: number | null;
  durationSplit?: {
    shortCount: number;
    longCount: number;
    shortMedianViews: number | null;
    longMedianViews: number | null;
  };
  bestTimes?: Array<{ day: string; hourUtc: number; medianViews: number }>;
  winningTitleWords: string[];
  titlePatterns: string[];
  titlePhrases?: string[];
  topTags?: string[];
  topOutliers: ChannelAnalyzerOutlierRecord[];
  retrievedAt: string;
}

export interface ChannelAnalyzerRunRecord {
  runIndex: number;
  status: EngineRunStatus;
  targetIds: string[];
  executionSource?: 'gemini' | 'fallback' | 'auto' | 'groq';
  retrievedAt: string;
  fromCache: boolean;
  totalAvailable: number;
  includedCount: number;
  omittedCount: number;
  errors: string[];
  channels: ChannelAnalyzerEngineRecord[];
}

export interface VideoIntelligenceRecord {
  videoId: string;
  title: string;
  url: string;
  channel: string;
  description: string;
  transcriptSource: 'captions' | 'none';
  openingHook: string | null;
  transcriptExcerpt: string | null;
  wordCount: number;
  chapters: Array<{ timestamp: string; title: string }>;
  topComments: string[];
  retrievedAt: string;
  fromCache: boolean;
  error?: string;
}

export interface ExternalVideoCandidate {
  videoId: string;
  title: string;
  url: string;
  channel: string;
  channelId: string | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
  subscribers: number | null;
  viewsPerSub: number | null;
  viewsPerDay: number | null;
  publishedAt: string | null;
  duration: string | null;
  sourceEngine: 'gemini_web_discovery';
  discoverySourceUrl?: string;
  verifiedByYouTubeApi: boolean;
  unverifiedReason?: string;
  note?: string;
}

export interface FourEngineResearchSnapshot {
  collectedAt: string;
  freshness: 'live' | 'cached' | 'mixed' | 'unavailable';
  youtubeSearch: {
    status: EngineRunStatus;
    query: string;
    options?: Record<string, unknown>;
    retrievedAt: string;
    fromCache: boolean;
    totalAvailable: number;
    includedCount: number;
    omittedCount: number;
    selectionRule?: string;
    error?: string;
    records: YouTubeSearchEngineRecord[];
    runs?: YouTubeSearchRunRecord[];
  };
  opportunityRadar: {
    status: EngineRunStatus;
    query: string;
    options?: Record<string, unknown>;
    methodology: string;
    sampleConfidence?: string;
    medianViews: number | null;
    medianViewsPerDay: number | null;
    avgEngagementPct?: number | null;
    marketSignal?: string;
    retrievedAt: string;
    fromCache: boolean;
    totalAvailable: number;
    includedCount: number;
    omittedCount: number;
    selectionRule?: string;
    error?: string;
    records: OpportunityRadarEngineRecord[];
    runs?: OpportunityRadarRunRecord[];
  };
  pythonScout: {
    status: EngineRunStatus;
    topic: string;
    options?: Record<string, unknown>;
    ok: boolean;
    retrievedAt: string;
    fromCache: boolean;
    totalAvailable: number;
    includedCount: number;
    omittedCount: number;
    selectionRule?: string;
    warnings: string[];
    error?: string;
    skippedReason?: string;
    workbookFileName?: string | null;
    quota?: { searchCalls: number; generalUnits: number } | null;
    columns?: string[];
    records: Array<Record<string, unknown>>;
    runs?: PythonScoutRunRecord[];
  };
  channelAnalyzer: {
    status: EngineRunStatus;
    targetIds: string[];
    retrievedAt: string;
    fromCache: boolean;
    totalAvailable: number;
    includedCount: number;
    omittedCount: number;
    errors: string[];
    channels: ChannelAnalyzerEngineRecord[];
    runs?: ChannelAnalyzerRunRecord[];
  };
  videoIntelligence?: {
    status: EngineRunStatus;
    records: VideoIntelligenceRecord[];
    errors: string[];
  };
}

export interface GeminiCompetitorAnalysis {
  strongestBreakouts: string[];
  channelOutperformers: string[];
  commonTitlePatterns: string[];
  contentSaturation: string;
  audienceSignals: string[];
  overlookedGaps: string[];
}

export interface GeminiContentOpportunity {
  competitorsAlreadyCovered: string[];
  oversimplifiedAreas: string[];
  unansweredQuestions: string[];
  differentiatedFinding: string;
  unfairAdvantageAngle: string;
  whyStronger: string;
}

export interface GeminiRecommendedPackaging {
  titleDirection: string;
  alternativeTitles: string[];
  thumbnailTension: string;
  openingHookConcept: string;
  firstScientificReveal: string;
  seoKeywords: string[];
}

export type GeminiStopReason =
  | 'sufficiency_met'
  | 'max_refinement_cycles'
  | 'tool_budget_reached'
  | 'diminishing_returns'
  | 'http_budget_reserved'
  | 'quota_exhausted'
  | 'no_fc_model'
  | 'billing_restricted'
  | 'unsupported_fallback'
  | 'aborted'
  | 'completed';

export type GeminiFunctionCallingOutcome =
  | 'gemini_directed'
  | 'model_switched'
  | 'deterministic_fallback'
  | 'no_fc_model'
  | 'gemini_failed';

export type GeminiSufficiencyStatus =
  | 'complete'
  | 'sufficient'
  | 'partially_sufficient'
  | 'incomplete'
  | 'skipped'
  | 'failed'
  | 'quota_limited'
  | 'unavailable';

export interface GeminiBudgetSummary {
  httpAttemptsUsed: number;
  httpAttempts?: number;
  maxHttpAttempts: number;
  geminiApiCalls?: number;
  groqApiCalls?: number;
  logicalGeminiTurns?: number;
  functionCallInvocations?: number;
  localToolExecutions?: number;
  externalHydrationCalls?: number;
  totalToolCalls: number;
  toolCallsTotal?: number;
  toolCounts: Record<string, number>;
  youtubeSearchCallsUsed: number;
  maxYoutubeSearchCalls: number;
  externalHydrationsUsed: number;
  maxExternalHydrations: number;
  youtubeRuns?: number;
  radarRuns?: number;
  pythonRuns?: number;
  channelRuns?: number;
  videoIntelCalls?: number;
  externalHydratedCount?: number;
}

export interface GeminiResearchResult {
  topic: string;
  englishPrompt: string;
  persianAuditPrompt: string;
  resolvedPillar: ResolvedChannelPillarId;
  resolvedNarrativeMode: ResolvedNarrativeModeId;
  selectedCosyCodes: CosyVoiceInstructionCode[];
  roundsCompleted: number;
  refinementCyclesCompleted?: number;
  sufficiencyMet?: boolean;
  sufficiencyStatus?: GeminiSufficiencyStatus;
  sufficiencyReason?: string;
  stopReason?: GeminiStopReason;
  combinedToolsSupported?: boolean;
  initialPlan?: GeminiInitialResearchPlan;
  providerUsed?: AiProviderId | 'fallback' | 'mixed';
  aiProviderMode?: AiProviderMode;
  failoverEvent?: AiFailoverEvent;
  failoverHistory?: AiFailoverEvent[];
  schedulerStats?: AiSchedulerStats;
  tokenBudgetReport?: AiTokenBudgetReport;
  stageHistory?: ResearchStageHistoryEntry[];
  modelUsed: string;
  grounded: boolean;
  groundingWarning?: string;
  liveResearchStatus?: GeminiLiveResearchStatus;
  fallbackHistory: GeminiFallbackEvent[];
  fallbackUsed?: boolean;
  fallbackReason?: string;
  lastPlan: GeminiTabExecutionPlan;
  audit: GeminiAuditPacket;
  researchSnapshot?: FourEngineResearchSnapshot;
  externalVideoCandidates?: ExternalVideoCandidate[];
  competitorAnalysis?: GeminiCompetitorAnalysis;
  contentOpportunity?: GeminiContentOpportunity;
  recommendedPackaging?: GeminiRecommendedPackaging;
  dataLimitations?: string[];
  externalSearchQueries?: string[];
  groundedSources: GroundedSource[];
  searchQueries: string[];
  counts: GeminiTabSummaryCounts;
  warnings: string[];
  discoveredModelsUsed?: string[];
  orchestrationMode?: 'function_calling' | 'json_fallback' | 'four_engine_direct';
  functionCallingOutcome?: GeminiFunctionCallingOutcome;
  groundingBillingBlocked?: boolean;
  projectBillingBlocked?: boolean;
  toolExecutionLog?: GeminiToolExecutionEntry[];
  httpAttempts?: number;
  budgetSummary?: GeminiBudgetSummary;
  sourceMode?: GeminiSourceMode;
  partialResult?: boolean;
  failureDomains?: Array<
    'planning' | 'engine' | 'web_retrieval' | 'synthesis' | 'insufficient_evidence' | 'fatal'
  >;
  engineOutcomes?: Partial<
    Record<
      'youtubeSearch' | 'opportunityRadar' | 'pythonScout' | 'channelAnalyzer' | 'videoIntelligence',
      {
        outcome: DetailedEngineOutcome;
        reason?: string;
        recoveryAttempted?: boolean;
        recoveryOutcome?: string;
        queriesTried?: string[];
      }
    >
  >;
  verifiedWebDomainsCount?: number;
  webVerificationMetadataStatus?: 'verified_retrieval_metadata' | 'ungrounded' | 'unavailable' | 'failed';
  channelExtractionNote?: string;
  accumulationMeta?: ResearchAccumulationMeta;
  errorKind?: string;
  errorMessage?: string;
  completedAt: number;
}

export interface GeminiToolExecutionEntry {
  name: string;
  status: 'ok' | 'skipped' | 'failed' | 'cached' | 'duplicate';
  summary: string;
  count?: number;
  durationMs?: number;
  argsSummary?: string;
  executionSource?: 'gemini' | 'fallback' | 'auto' | 'groq';
  requestedArgs?: Record<string, unknown>;
  actualArgs?: Record<string, unknown>;
  fromCache?: boolean;
  retrievedAt?: string;
  retryAttempts?: number;
}

export interface GeminiScriptAuditIssue {
  severity: 'critical' | 'warning' | 'info';
  category: 'human' | 'rhythm' | 'epistemic' | 'cosyvoice' | 'structure';
  titleFa: string;
  detailFa: string;
  example?: string;
}

export interface GeminiScriptAuditResult {
  overallScore: number;
  humanScore: number;
  rhythmScore: number;
  epistemicScore: number;
  ttsScore: number;
  verdictLabelFa: string;
  summaryFa: string;
  issues: GeminiScriptAuditIssue[];
  fixPromptEn: string;
  modelUsed: string;
  fallbackHistory: GeminiFallbackEvent[];
  providerUsed?: AiProviderId;
}

export interface GeminiScriptAuditContext {
  unfairAdvantageAngle?: string;
  keyFacts?: string[];
  misconceptions?: string[];
  verifiedUrls?: string[];
}

export interface ProjectStudioPrefs {
  promptSourceMode?: 'research' | 'manual';
  workflow?: 'single' | 'phase1' | 'phase2';
  mode?: 'long' | 'short' | 'titles' | 'audit';
  tone?:
    | 'cinematic'
    | 'scientific'
    | 'storytelling'
    | 'casual'
    | 'news'
    | 'mindblowing'
    | 'calm'
    | 'debunk';
  audienceDepth?: 'broad' | 'deep' | 'story';
  longLength?: '8-10m' | '12-15m' | '18-25m';
  shortLength?: '30-45s' | '45-60s';
  requireWebVerification?: boolean;
  includeChannelIdentity?: boolean;
  includeCosyVoicePlan?: boolean;
  pillar?: ChannelPillarId;
  narrativeMode?: NarrativeModeId;
  productionLevel?: ProductionLevelId;
  persianStyle?: 'natural' | 'faithful';
  customFocus?: string;
  selectedAngle?: string;
  manualTopic?: string;
  manualBrief?: string;
  includeProjectLinksInManual?: boolean;
  updatedAt: number;
}
