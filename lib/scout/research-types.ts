import type {
  CosyVoiceInstructionCode,
  ProductionLevelId,
  ResolvedChannelPillarId,
  ResolvedNarrativeModeId,
} from './channel-blueprint';

/**
 * Provider-neutral types for MOHSEN SCOUT's Manual External-AI Research Pipeline.
 * Zero LLM provider, model, API key, rate-limit, token-budget, or scheduler types.
 */

export type EngineId = 'youtubeSearch' | 'opportunityRadar' | 'pythonScout' | 'channelAnalyzer';

export type ExternalPackageStage = 'discovery' | 'curation' | 'followup' | 'script_audit';

export type ManualPipelineWorkflowState =
  | 'idle'
  | 'discovery_package_ready'
  | 'discovery_response_validated'
  | 'local_research_running'
  | 'local_research_complete'
  | 'local_research_partial'
  | 'curation_package_ready'
  | 'curation_response_validated'
  | 'followup_package_ready'
  | 'ready_for_prompt';

export type PlanSource = 'external_ai_validated' | 'user_override' | 'local_default' | 'auto';

export type EngineExecutionStatus =
  | 'pending'
  | 'running'
  | 'complete'
  | 'empty'
  | 'failed'
  | 'skipped'
  | 'unavailable';

export type EngineRunStatus = 'ok' | 'skipped' | 'failed' | 'empty' | 'unavailable';

export type DetailedEngineOutcome =
  | 'success_with_data'
  | 'success_empty'
  | 'cached_with_data'
  | 'failed_transient'
  | 'failed_permanent'
  | 'quota_limited'
  | 'skipped'
  | 'unavailable';

export type SufficiencyStatus =
  | 'complete'
  | 'sufficient'
  | 'partially_sufficient'
  | 'incomplete'
  | 'skipped'
  | 'failed'
  | 'quota_limited'
  | 'unavailable';

export type EpistemicStatus =
  | 'measured'
  | 'hypothesis'
  | 'open_question'
  | 'news'
  | 'interpretation'
  | 'model_prediction'
  | 'speculation';

export type EvidenceVerificationStatus = 'local_verified' | 'ai_reported_unverified' | 'rejected';

export interface YouTubeSearchPlan {
  query: string;
  order: 'relevance' | 'date' | 'viewCount' | 'rating';
  duration: 'any' | 'short' | 'medium' | 'long';
  days: number;
  count: number;
  language: 'en' | 'fa' | '';
  region: '' | 'US' | 'GB' | 'DE' | 'IR' | 'JP';
  definition?: 'any' | 'high';
  caption?: 'any' | 'closedCaption';
  eventType?: 'any' | 'live' | 'upcoming';
}

export interface RadarSearchPlan {
  query: string;
  order: 'relevance' | 'date' | 'viewCount' | 'rating';
  duration: 'any' | 'short' | 'medium' | 'long';
  days: number;
  count: number;
  language: 'en' | 'fa' | '';
  region?: '' | 'US' | 'GB' | 'DE' | 'IR' | 'JP';
}

export interface PythonScoutPlan {
  enabled: boolean;
  topic: string;
  since: 'any' | 'hour' | 'today' | 'week' | 'month' | 'year';
  length: 'any' | 'short' | 'medium' | 'long';
  sort: 'breakout' | 'momentum' | 'views' | 'engagement' | 'likes' | 'recent';
  maxResults: number;
}

export interface ChannelAnalyzerTarget {
  target: string;
  reason?: string;
}

export interface DiscoveryYoutubeEvidenceEntry {
  title: string;
  url?: string;
  channel?: string;
  notes: string;
  verificationStatus: EvidenceVerificationStatus;
}

export interface DiscoveryChannelCandidate {
  target: string;
  title?: string;
  rationale: string;
  confidence?: 'high' | 'medium' | 'low';
}

export interface DiscoveryWebSignal {
  title: string;
  url?: string;
  publisher?: string;
  publishedAt?: string;
  summary: string;
  caveats?: string;
}

export type QueryFanOutAngle = 'science' | 'debate' | 'viral' | 'mechanism' | 'custom';

export interface QueryFanOutItem {
  angle: QueryFanOutAngle;
  query: string;
}

export interface PlanQueryFanOut {
  youtubeSearch?: QueryFanOutItem[];
  opportunityRadar?: QueryFanOutItem[];
  pythonScout?: QueryFanOutItem[];
}

export interface NegativeConstraintEntry {
  engineId:
    | 'youtubeSearch'
    | 'opportunityRadar'
    | 'pythonScout'
    | 'channelAnalyzer'
    | 'externalWebDiscovery';
  recordId: string;
  label?: string;
  reason?: string;
}

export interface ResearchImportDiffReport {
  stage: ExternalPackageStage;
  importedAt: string;
  newRecordsTotal: number;
  newYoutubeRecords: number;
  newRadarRecords: number;
  newPythonRecords: number;
  newChannelRecords: number;
  newExternalSources: number;
  peerReviewedSourcesCount: number;
  preprintSourcesCount: number;
  invalidRefsRejected: number;
  gapsClosed: number;
  gapsRemaining: number;
  enginesWithData: EngineId[];
  enginesWithoutData: EngineId[];
  negativeConstraintsAdded: number;
  summaryFa: string;
}

export interface EngineExecutionPlan {
  source: PlanSource;
  rationaleFa: string;
  topicInterpretation?: string;
  disambiguationNotes?: string;
  opportunityHypothesis?: string;
  liveYouTubeSearchAvailable?: boolean;
  liveWebSearchAvailable?: boolean;
  youtubeDiscoveryEvidence?: DiscoveryYoutubeEvidenceEntry[];
  channelCandidates?: DiscoveryChannelCandidate[];
  trendSignals?: string[];
  webDiscoverySignals?: DiscoveryWebSignal[];
  youtubeSearch: YouTubeSearchPlan;
  opportunityRadar: RadarSearchPlan;
  pythonScout: PythonScoutPlan;
  queryFanOut?: PlanQueryFanOut;
  negativeConstraints?: NegativeConstraintEntry[];
  channelAnalyzerTargets: string[];
  channelAnalyzerTargetDetails?: ChannelAnalyzerTarget[];
  channelAnalyzerMaxTargets?: number;
  channelAnalyzerMaxVideosPerChannel?: number;
  videoIntelEnabled?: boolean;
  videoIntelMaxVideos?: number;
  externalWebResearchQueries?: string[];
  warnings?: string[];
  limitations?: string[];
  executionSource?: PlanSource;
  approvedRequestId?: string;
  approvedRoundIndex?: number;
  approvedFingerprint?: string;
  approvedResearchFingerprint?: string;
  userAdjustedFields?: string[];
  followupUpdatedEngines?: EngineId[];
  executedYoutubeRuns?: Array<YouTubeSearchPlan & { executionSource?: PlanSource }>;
  executedRadarRuns?: Array<RadarSearchPlan & { executionSource?: PlanSource }>;
  executedPythonRuns?: Array<PythonScoutPlan & { executionSource?: PlanSource }>;
}

export interface ExternalWebSource {
  title: string;
  url: string;
  canonicalUrl?: string;
  domain?: string;
  publisher?: string;
  sourceType?: 'primary' | 'peer_reviewed' | 'preprint' | 'institutional' | 'news' | 'other';
  publishedAt?: string;
  eventDate?: string;
  retrievedAt?: string;
  doi?: string;
  arxivId?: string;
  missionId?: string;
  snippet?: string;
  supportsClaim?: string;
  caveats?: string;
  epistemicStatus?: 'measured' | 'hypothesis' | 'open_question' | 'news';
  isPreprint?: boolean;
  peerReviewed?: boolean;
  verificationStatus?: EvidenceVerificationStatus;
}

export interface CuratedVideoEntry {
  videoId: string;
  title: string;
  channel: string;
  tab: 'youtubeSearch' | 'opportunityRadar' | 'pythonScout' | 'externalWebDiscovery';
  runId?: string;
  role?:
    | 'benchmark'
    | 'breakout'
    | 'channel_reference'
    | 'outlier'
    | 'mechanism_lead'
    | 'supporting';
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

export interface CuratedChannelEntry {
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

export interface RejectedResearchItem {
  tab:
    | 'youtubeSearch'
    | 'opportunityRadar'
    | 'pythonScout'
    | 'channelAnalyzer'
    | 'externalWebDiscovery';
  label: string;
  idOrHandle: string;
  recordId?: string;
  reason: string;
}

export interface CuratedWebFinding {
  title: string;
  url: string;
  canonicalUrl?: string;
  domain?: string;
  sourceName: string;
  sourceType?: string;
  publishedOrYear: string;
  publishedAt?: string;
  eventDate?: string;
  retrievedAt?: string;
  doi?: string;
  arxivId?: string;
  caveats?: string;
  keyFact: string;
  epistemicStatus: EpistemicStatus;
  isPreprint?: boolean;
  peerReviewed?: boolean;
  verificationStatus: EvidenceVerificationStatus;
}

export interface FactClaimEntry {
  claim: string;
  claimId?: string;
  epistemicStatus: EpistemicStatus;
  evidenceRefs: string[];
  unresolvedEvidenceRefs?: string[];
  caveats?: string;
  confidenceRationale?: string;
}

export interface CandidateAngleEntry {
  title: string;
  audienceHook: string;
  promise: string;
  unfairAdvantage: string;
  evidenceFit?: string;
  pillarFit?: string;
}

export interface EngineCoverageEntry {
  engineId: EngineId;
  receivedCount: number;
  relevantCount: number;
  rejectedCount: number;
  note: string;
}

export interface FollowupGapProgressEntry {
  gapId: string;
  status: 'resolved' | 'partial' | 'blocked';
  summary: string;
  summaryFa?: string;
}

export interface StructuredResearchGap {
  gapId: string;
  severity: 'blocker' | 'warning' | 'info';
  category: 'engine' | 'web' | 'channels' | 'python' | 'curation' | 'evidence';
  targetEngine?: EngineId | 'externalWeb';
  detail: string;
  detailFa: string;
}

export interface CompletenessOverrideInfo {
  enabled: boolean;
  reason: string;
  overriddenAt: string;
  overriddenGaps: string[];
}

export interface EpisodeResearchBrief {
  unfairAdvantageAngle: string;
  keyPhysicalMechanisms: string[];
  commonMisconceptions: string[];
  openQuestions: string[];
  recommendedTitles: string[];
  recommendedHooks: string[];
  seoPrimaryKeywords: string[];
  disambiguatedSearchQueries: string[];
  persianSummaryFa: string;
  executiveSummary?: string;
}

export interface FollowupPlanAdvice {
  reasonFa: string;
  youtubeQuery?: string;
  radarQuery?: string;
  pythonTopic?: string;
  channelTargets?: string[];
  webQueries?: string[];
  count?: number;
  maxResults?: number;
  channelAnalyzerMaxTargets?: number;
  channelAnalyzerMaxVideosPerChannel?: number;
}

export interface ResearchCurationAudit {
  acceptedVideos: CuratedVideoEntry[];
  featuredVideoIds?: string[];
  acceptedChannels: CuratedChannelEntry[];
  rejectedItems: RejectedResearchItem[];
  webFindings: CuratedWebFinding[];
  factClaims?: FactClaimEntry[];
  unresolvedClaimRefsCount?: number;
  unaccountedRejectedCount?: number;
  engineCoverage?: EngineCoverageEntry[];
  crossEngineInsights?: string[];
  channelInsights?: string[];
  candidateAngles?: CandidateAngleEntry[];
  titleAndHookSignals?: string[];
  scienceGaps?: string[];
  productionResearchNeeds?: string[];
  missingRequirements?: string[];
  gapProgress?: FollowupGapProgressEntry[];
  episodeBrief?: EpisodeResearchBrief;
  qualityPassed: boolean;
  completenessNoteFa: string;
  refinementNeeded: boolean;
  followupPlan?: FollowupPlanAdvice;
}

export interface ResearchSessionCounts {
  youtubeRaw: number;
  youtubeAccepted: number;
  radarRaw: number;
  radarAccepted: number;
  pythonRaw: number;
  pythonAccepted: number;
  channelsRaw: number;
  channelsAccepted: number;
  webSources: number;
  externalSourcesAccepted: number;
  invalidRefsRejected: number;
  localRuns: number;
  cachedRuns: number;
  failedRuns: number;
}

export interface YouTubeSearchEngineRecord {
  videoId: string;
  title: string;
  url: string;
  channel: string;
  channelId: string | null;
  views: number | null;
  likes: number | null;
  comments: number | null;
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
  matchedQueryAngles?: string[];
}

export interface YouTubeSearchRunRecord {
  runIndex: number;
  runId?: string;
  status: EngineRunStatus;
  query: string;
  options?: Record<string, unknown>;
  requestedOptions?: Record<string, unknown>;
  executionSource?: PlanSource;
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
  seenInQueries?: string[];
  matchedQueryAngles?: string[];
}

export interface OpportunityRadarBaseline {
  runId: string;
  query: string;
  methodology: string;
  sampleConfidence?: string;
  medianViews: number | null;
  medianViewsPerDay: number | null;
  sampleSize: number;
  retrievedAt: string;
}

export interface OpportunityRadarRunRecord {
  runIndex: number;
  runId?: string;
  status: EngineRunStatus;
  query: string;
  options?: Record<string, unknown>;
  requestedOptions?: Record<string, unknown>;
  executionSource?: PlanSource;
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

export interface PythonScoutRecord {
  recordId: string;
  videoId: string | null;
  title: string;
  channel: string;
  url: string | null;
  views: number | null;
  subscribers: number | null;
  viewsPerSub: number | null;
  rawRow: Record<string, unknown>;
}

export interface PythonScoutRunRecord {
  runIndex: number;
  runId?: string;
  status: EngineRunStatus;
  topic: string;
  options?: Record<string, unknown>;
  requestedOptions?: Record<string, unknown>;
  executionSource?: PlanSource;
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

export interface ChannelAnalyzedVideoSummary {
  videoId: string;
  title: string;
  publishedAt: string;
  durationSeconds: number | null;
  viewCount: number | null;
  viewsPerDay: number | null;
  outlierRatio: number | null;
  contentType: 'Long' | 'Short';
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
  winningTitleWordsLong?: string[];
  winningTitleWordsShort?: string[];
  titlePatterns: string[];
  titlePhrases?: string[];
  topTags?: string[];
  topOutliers: ChannelAnalyzerOutlierRecord[];
  analyzedVideos?: ChannelAnalyzedVideoSummary[];
  recordsIncluded?: number;
  recordsOmitted?: number;
  sampleScopeNote?: string;
  retrievedAt: string;
}

export interface ChannelAnalyzerRunRecord {
  runIndex: number;
  runId?: string;
  status: EngineRunStatus;
  targetIds: string[];
  executionSource?: PlanSource;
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
  transcriptSource: 'captions' | 'unavailable' | 'none';
  openingHook: string | null;
  transcriptExcerpt: string | null;
  wordCount: number;
  chapters: Array<{ timestamp: string; title: string }>;
  topComments: string[];
  retrievedAt: string;
  fromCache: boolean;
  error?: string;
}

export interface FourEngineResearchSnapshot {
  collectedAt: string;
  freshness: 'live' | 'cached' | 'mixed' | 'unavailable';
  planRequestId?: string;
  planFingerprint?: string;
  planSource?: PlanSource;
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
    baseline?: OpportunityRadarBaseline;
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
    options?: {
      maxTargets?: number;
      maxVideosPerChannel?: number;
    };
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

export interface ResearchPackageMetadata {
  requestId: string;
  projectFingerprint: string;
  researchFingerprint?: string;
  stage: ExternalPackageStage;
  roundIndex: number;
  schemaVersion: string;
  packageVersion: string;
  createdAt: string;
  byteSize: number;
  recordCount?: number;
  parentRequestId?: string;
  snapshotCapturedAt?: string;
  snapshotPlanRequestId?: string;
  scriptContentHash?: string;
}

export interface ResearchImportRecord {
  id: string;
  stage: ExternalPackageStage;
  requestId: string;
  roundIndex: number;
  projectFingerprint?: string;
  researchFingerprint?: string;
  snapshotCapturedAt?: string;
  snapshotPlanRequestId?: string;
  importedAt: string;
  valid: boolean;
  warnings: string[];
  errors: string[];
  invalidRefsRejected?: number;
}

export interface EngineExecutionLogEntry {
  engineId: EngineId | 'videoIntelligence';
  runId: string;
  status: EngineExecutionStatus;
  queryOrTarget: string;
  durationMs: number;
  recordCount: number;
  fromCache: boolean;
  error?: string;
  skippedReason?: string;
  executedAt: string;
}

export interface ResearchEngineProgress {
  engineId: EngineId | 'videoIntelligence';
  status: EngineExecutionStatus;
  messageFa: string;
  completedCount: number;
  totalCount: number;
}

export interface LocalCompletenessCheckItem {
  id: string;
  labelFa: string;
  passed: boolean;
  severity: 'blocker' | 'warning' | 'info';
  detailFa: string;
}

export interface LocalCompletenessGateResult {
  status: SufficiencyStatus;
  sufficiencyMet: boolean;
  overridden?: boolean;
  overrideReason?: string;
  summaryFa: string;
  checks: LocalCompletenessCheckItem[];
  gaps: string[];
  structuredGaps?: StructuredResearchGap[];
}

export interface ResearchAccumulationMeta {
  accumulatedRunsCount: number;
  firstCollectedAt: number;
  lastUpdatedAt: number;
  latestRunStatus: 'ok' | 'partial' | 'failed';
  latestRunCompletedAt?: number;
  preservedPriorDataOnLatestRun?: boolean;
  sourceRunHistory?: Array<{
    runId: string;
    completedAt: number;
    status: 'ok' | 'partial' | 'failed';
    youtubeCount: number;
    radarCount: number;
    pythonCount: number;
    channelCount: number;
    externalSourcesCount: number;
  }>;
}

export interface ExternalResearchSession {
  topic: string;
  workflowState: ManualPipelineWorkflowState;
  resolvedPillar: ResolvedChannelPillarId;
  resolvedNarrativeMode: ResolvedNarrativeModeId;
  resolvedPillarDetection?: {
    detected: ResolvedChannelPillarId;
    confidence: 'high' | 'medium' | 'low';
    matchedTerms: string[];
    tiedWith: ResolvedChannelPillarId[];
    autoDetected: boolean;
  };
  selectedCosyCodes: CosyVoiceInstructionCode[];
  roundsCompleted: number;
  sufficiencyMet: boolean;
  sufficiencyStatus: SufficiencyStatus;
  sufficiencyReason: string;
  completenessOverride?: CompletenessOverrideInfo;
  projectFingerprint: string;
  researchFingerprint?: string;
  pendingRecuration?: boolean;
  pendingRecurationReasonFa?: string;
  activeRequestId?: string;
  plan: EngineExecutionPlan;
  audit: ResearchCurationAudit;
  researchSnapshot?: FourEngineResearchSnapshot;
  externalSources: ExternalWebSource[];
  searchQueries: string[];
  counts: ResearchSessionCounts;
  warnings?: string[];
  limitations?: string[];
  packages?: ResearchPackageMetadata[];
  imports?: ResearchImportRecord[];
  executionLog?: EngineExecutionLogEntry[];
  completenessGate?: LocalCompletenessGateResult;
  channelExtractionNote?: string;
  accumulationMeta?: ResearchAccumulationMeta;
  negativeConstraints?: NegativeConstraintEntry[];
  lastImportDiff?: ResearchImportDiffReport;
  curationRound?: number;
  completedAt: string;
}

export interface ExternalScriptAuditIssue {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  category: 'human' | 'rhythm' | 'epistemic' | 'cosyvoice' | 'structure';
  titleFa: string;
  detailFa: string;
  titleEn?: string;
  detailEn?: string;
  lineOrSegment?: string;
  excerpt?: string;
  suggestedFix?: string;
  decision?: 'pending' | 'accepted' | 'rejected';
}

export interface ExternalScriptAuditResult {
  requestId: string;
  projectFingerprint?: string;
  auditedContentHash?: string;
  roundIndex?: number;
  overallScore: number;
  humanScore: number;
  rhythmScore: number;
  epistemicScore: number;
  ttsScore: number;
  policyRiskScore?: number;
  detectionRiskScore?: number;
  parityScore?: number;
  dimensionScores?: Record<string, number>;
  postProductionNotes?: string[];
  livePolicyChecks?: string[];
  correctionSummary?: string;
  warnings?: string[];
  verdictLabelFa: string;
  summaryFa: string;
  issues: ExternalScriptAuditIssue[];
  fixPromptEn: string;
  importedAt: string;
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
  pillar?: ResolvedChannelPillarId;
  narrativeMode?: ResolvedNarrativeModeId;
  productionLevel?: ProductionLevelId;
  persianStyle?: 'natural' | 'faithful';
  customFocus?: string;
  selectedAngle?: string;
  selectedThumbnailText?: string;
  selectedThumbnailVisual?: string;
  selectedOpeningHook?: string;
  selectedOpeningCode?: string;
  manualTopic?: string;
  manualBrief?: string;
  includeProjectLinksInManual?: boolean;
  /** Epoch ms when the user explicitly saved/confirmed manual settings (unlocks Stage 1). */
  settingsConfirmedAt?: number;
  updatedAt: number;
}
