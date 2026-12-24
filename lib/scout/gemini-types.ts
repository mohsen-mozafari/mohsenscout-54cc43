import type {
  ChannelPillarId,
  CosyVoiceInstructionCode,
  NarrativeModeId,
  ProductionLevelId,
  ResolvedChannelPillarId,
  ResolvedNarrativeModeId,
} from './channel-blueprint';
import type { GeminiFallbackEvent, GroundedSource } from './gemini-client';

export type GeminiResearchStage =
  | 'plan'
  | 'execute_tabs'
  | 'audit_ground'
  | 'refine_loop'
  | 'synthesize'
  | 'done';

export interface GeminiResearchProgress {
  stage: GeminiResearchStage;
  round: number;
  maxRounds: number;
  messageFa: string;
  progressPct: number;
  activeModel?: string;
}

export interface GeminiYouTubeSearchPlan {
  query: string;
  order: 'relevance' | 'date' | 'viewCount';
  duration: 'any' | 'short' | 'medium' | 'long';
  days: number;
  count: number;
  language: 'en' | '';
  region: '' | 'US' | 'GB';
}

export interface GeminiRadarPlan {
  query: string;
  order: 'relevance' | 'date' | 'viewCount';
  duration: 'any' | 'short' | 'medium' | 'long';
  days: number;
  count: number;
  language: 'en' | '';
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
  youtubeSearch: GeminiYouTubeSearchPlan;
  opportunityRadar: GeminiRadarPlan;
  channelAnalyzerTargets: string[];
  pythonScout: GeminiPythonScoutPlan;
  scienceSearch?: GeminiScienceSearchPlan;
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
  tab: 'youtubeSearch' | 'opportunityRadar' | 'pythonScout';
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
  subscribers: number;
  medianViews: number;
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
    | 'youtubeNews';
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
}

export type GeminiSourceMode =
  | 'google_grounded'
  | 'live_science_apis'
  | 'news_cache'
  | 'model_knowledge'
  | 'four_engines_only';

export type GeminiLiveResearchStatus =
  | 'grounded'
  | 'unavailable'
  | 'ungrounded'
  | 'failed';

export type EngineRunStatus = 'ok' | 'skipped' | 'failed' | 'empty';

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
  subscribers: number | null;
  publishedAt: string | null;
  duration: string | null;
  relevanceRank: number;
  query: string;
  retrievedAt: string;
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
  publishedAt: string | null;
  sampleConfidence: string | null;
  query: string;
  retrievedAt: string;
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
  momentumScore: number | null;
  band: string | null;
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
  winningTitleWords: string[];
  titlePatterns: string[];
  topOutliers: ChannelAnalyzerOutlierRecord[];
  retrievedAt: string;
}

export interface FourEngineResearchSnapshot {
  collectedAt: string;
  freshness: 'live' | 'cached' | 'mixed';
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
  };
  opportunityRadar: {
    status: EngineRunStatus;
    query: string;
    options?: Record<string, unknown>;
    methodology: string;
    sampleConfidence?: string;
    medianViews: number | null;
    medianViewsPerDay: number | null;
    marketSignal?: string;
    retrievedAt: string;
    fromCache: boolean;
    totalAvailable: number;
    includedCount: number;
    omittedCount: number;
    selectionRule?: string;
    error?: string;
    records: OpportunityRadarEngineRecord[];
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
    records: Array<Record<string, unknown>>;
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

export interface GeminiResearchResult {
  topic: string;
  englishPrompt: string;
  persianAuditPrompt: string;
  resolvedPillar: ResolvedChannelPillarId;
  resolvedNarrativeMode: ResolvedNarrativeModeId;
  selectedCosyCodes: CosyVoiceInstructionCode[];
  roundsCompleted: number;
  modelUsed: string;
  grounded: boolean;
  groundingWarning?: string;
  liveResearchStatus?: GeminiLiveResearchStatus;
  fallbackHistory: GeminiFallbackEvent[];
  lastPlan: GeminiTabExecutionPlan;
  audit: GeminiAuditPacket;
  researchSnapshot?: FourEngineResearchSnapshot;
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
  toolExecutionLog?: GeminiToolExecutionEntry[];
  httpAttempts?: number;
  sourceMode?: GeminiSourceMode;
  partialResult?: boolean;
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
