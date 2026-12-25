import {
  createAiRequestScheduler,
  type AiRequestScheduler,
  type AiRequestSchedulerOptions,
} from './ai-request-scheduler';
import {
  detectChannelPillarDetailed,
  detectNarrativeMode,
  selectContextCosyVoiceCodes,
  type ChannelPillarId,
  type NarrativeModeId,
  type ProductionLevelId,
  type ResolvedChannelPillarId,
  type ResolvedNarrativeModeId,
} from './channel-blueprint';
import {
  createChannelFetchJson,
  loadChannelAnalysis,
  type ChannelAnalysis,
} from './channel-analysis';
import {
  GeminiApiError,
  createGeminiSession,
  discoverGeminiModels,
  extractJsonFromGeminiText,
  generateWithGemini,
  type GeminiCallOptions,
  type GeminiCallResult,
  type GeminiFallbackEvent,
  type GroundedSource,
} from './gemini-client';
import {
  buildGeminiChannelContext,
  buildGeminiHumanizerRules,
} from './gemini-context';
import {
  createEmptyToolSnapshotCollector,
  createGeminiToolBudget,
  executeGeminiToolCall,
} from './gemini-tools';
import {
  buildFourEngineSnapshot,
  createSingleFlightRunner,
} from './four-engine-research';
import { createTtlCache } from './gemini-quota-manager';
import {
  GROQ_DEFAULT_MODEL,
  GroqApiError,
  calibrateTokenEstimate,
  generateWithGroqStructured,
  runGroqBrowserSearch,
  type GroqBrowserSearchOptions,
  type GroqBrowserSearchResult,
  type GroqRateLimitInfo,
  type GroqStructuredOptions,
  type GroqStructuredResult,
} from './groq-client';
import {
  GROQ_STAGE_BUDGETS,
  RESEARCH_DIRECTOR_PROMPT_TEMPLATE_VERSION,
  STAGE2_PLAN_JSON_SCHEMA,
  STAGE5_SYNTHESIS_JSON_SCHEMA,
  STAGE6_FOLLOW_UP_JSON_SCHEMA,
  buildStage2InitialPlanningPrompt,
  buildStage5CurationSynthesisPrompt,
  buildStage5WebSearchPrompt,
  buildTargetedFollowUpPrompt,
  estimateTokenCount,
  type ResearchDirectorCommonContextInput,
} from './research-director-prompts';
import {
  buildRecoveryQueryVariants,
  classifyDetailedEngineOutcome,
  countUniqueWebDomains,
  extractChannelTargetFromPythonRow,
  extractVideoIdFromPythonRow,
  resolveTwoTrackYouTubeFilters,
  validateAndDisambiguateQuery,
} from './research-quality-helpers';
import type { ScienceSearchParams, ScienceSearchResult } from './science-search';
import type {
  AiFailoverEvent,
  AiProviderId,
  AiProviderMode,
  AiTokenBudgetCallEntry,
  AiTokenBudgetReport,
  ExternalVideoCandidate,
  GeminiAcceptedChannel,
  GeminiAcceptedNews,
  GeminiAcceptedVideo,
  GeminiAcceptedYouTubeUpdate,
  GeminiAuditPacket,
  GeminiCompetitorAnalysis,
  GeminiContentOpportunity,
  GeminiEpisodeBrief,
  GeminiEvidenceClassification,
  GeminiInitialResearchPlan,
  GeminiLiveResearchStatus,
  GeminiNewsCandidate,
  GeminiPythonScoutPlan,
  GeminiRadarPlan,
  GeminiRecommendedPackaging,
  GeminiRejectedItem,
  GeminiResearchProgress,
  GeminiResearchResult,
  GeminiResearchStage,
  GeminiScienceSearchPlan,
  GeminiScriptAuditContext,
  GeminiScriptAuditIssue,
  GeminiScriptAuditResult,
  GeminiSourceMode,
  GeminiStopReason,
  GeminiSufficiencyStatus,
  GeminiTabExecutionPlan,
  GeminiTabSummaryCounts,
  GeminiVerifiedWebFinding,
  GeminiYouTubeSearchPlan,
  ResearchStageHistoryEntry,
} from './gemini-types';
import type { ScriptAuditReport } from './humanizer-audit';
import { analyzeOpportunityVideos, type OpportunityAnalysis } from './opportunity';
import type { PersianOutputStyle, PromptTargetLength } from './project-prompt';
import type { AndroidPythonScoutResponse } from './python-scout';
import type { GlossaryEntry, ItemAnnotation, TimestampNote } from './research-utils';
import type { CreatorVoiceCard } from './voice-card';
import {
  apiProblem,
  extractYouTubeVideoId,
  fetchChannelSubscribers,
  fetchVideoDetailsBatch,
  searchVideos,
  type Options,
  type Video,
} from './youtube';
import {
  fetchYouTubeTranscriptAndChapters,
  type VideoTranscriptBundle,
} from './youtube-transcripts';

export type {
  GeminiAcceptedChannel,
  GeminiAcceptedNews,
  GeminiAcceptedVideo,
  GeminiAcceptedYouTubeUpdate,
  GeminiAuditPacket,
  GeminiEpisodeBrief,
  GeminiNewsCandidate,
  GeminiPythonScoutPlan,
  GeminiRadarPlan,
  GeminiRejectedItem,
  GeminiResearchProgress,
  GeminiResearchResult,
  GeminiResearchStage,
  GeminiScienceSearchPlan,
  GeminiScriptAuditContext,
  GeminiScriptAuditIssue,
  GeminiScriptAuditResult,
  GeminiTabExecutionPlan,
  GeminiTabSummaryCounts,
  GeminiVerifiedWebFinding,
  GeminiYouTubeSearchPlan,
};

export interface GeminiTabRawSnapshot {
  youtubeVideos: Video[];
  youtubeError?: string;
  radarAnalysis: OpportunityAnalysis | null;
  radarError?: string;
  channelAnalyses: ChannelAnalysis[];
  channelErrors: string[];
  pythonResponse: AndroidPythonScoutResponse | null;
  pythonSkippedReason?: string;
  pythonError?: string;
  scienceResult: ScienceSearchResult | null;
  scienceError?: string;
}

export interface GeminiResearchInput {
  topic: string;
  manualBrief?: string;
  geminiApiKey: string;
  groqApiKey?: string;
  aiProviderMode?: AiProviderMode;
  groqModel?: string;
  youtubeApiKey?: string;
  selectedModel?: string;
  discoveredModels?: readonly string[];
  mode: string;
  workflow: string;
  tone: string;
  lengthLabel: string;
  audienceDepth: string;
  pillar: ChannelPillarId;
  narrativeMode: NarrativeModeId;
  productionLevel: ProductionLevelId;
  voiceCard?: string;
  voiceCardObject?: CreatorVoiceCard | null;
  includeChannelIdentity: boolean;
  includeCosyVoicePlan: boolean;
  includePersianTranslations?: boolean;
  persianOutputStyle?: string;
  persianStyle?: PersianOutputStyle;
  targetLength?: PromptTargetLength;
  requireWebVerification?: boolean;
  customFocus?: string;
  selectedAngle?: string;
  /** Optional user-selected search filters for Engines 1-3. */
  searchLanguage?: '' | 'en' | 'fa';
  searchRegion?: '' | 'US' | 'GB' | 'DE' | 'JP' | 'IR';
  searchDays?: number;
  /** @deprecated Excluded from the four-engine production research pipeline. */
  spaceNewsCandidates?: readonly GeminiNewsCandidate[];
  /** @deprecated Excluded from the four-engine production research pipeline. */
  youtubeNewsCandidates?: readonly GeminiNewsCandidate[];
  /** @deprecated Excluded from Gemini research input; kept only for type compatibility. */
  projectLinkedStories?: readonly unknown[];
  /** @deprecated Excluded from Gemini research input; kept only for type compatibility. */
  projectLinkedVideos?: readonly Video[];
  annotations?: Record<string, ItemAnnotation>;
  timestampNotes?: Record<string, TimestampNote[]>;
  glossary?: GlossaryEntry[];
  maxRounds?: number;
  maxFollowUpCycles?: number;
  isAndroid?: boolean;
}

export interface GeminiOrchestratorDeps {
  callGemini?: (opts: GeminiCallOptions) => Promise<GeminiCallResult>;
  runGroqStructured?: (opts: GroqStructuredOptions) => Promise<GroqStructuredResult>;
  runGroqBrowserSearch?: (opts: GroqBrowserSearchOptions) => Promise<GroqBrowserSearchResult>;
  onGroqRateLimit?: (info: GroqRateLimitInfo) => void;
  runYouTubeSearch?: (
    query: string,
    options: Options,
    key: string,
    signal?: AbortSignal,
  ) => Promise<Video[]>;
  runRadarSearch?: (
    query: string,
    options: Options,
    key: string,
    signal?: AbortSignal,
  ) => Promise<OpportunityAnalysis>;
  runChannelAudit?: (input: string, key: string, signal?: AbortSignal) => Promise<ChannelAnalysis>;
  runPythonScout?: (
    plan: GeminiPythonScoutPlan,
    key: string,
    signal?: AbortSignal,
  ) => Promise<AndroidPythonScoutResponse>;
  /** @deprecated Excluded from active Research Director tools. */
  runScienceSearch?: (params: ScienceSearchParams) => Promise<ScienceSearchResult>;
  discoverModels?: (apiKey: string, opts?: { signal?: AbortSignal }) => Promise<string[]>;
  fetchVideoIntel?: (
    video: Pick<Video, 'id' | 'description'>,
    opts?: { signal?: AbortSignal; apiKey?: string },
  ) => Promise<VideoTranscriptBundle>;
  hydrateExternalVideos?: (
    videoIds: readonly string[],
    key: string,
    signal?: AbortSignal,
  ) => Promise<Video[]>;
  fetchChannelSubscribers?: (
    channelIds: readonly string[],
    key: string,
    signal?: AbortSignal,
  ) => Promise<Record<string, number>>;
}

interface CachedEngineEntry<T> {
  value: T;
  retrievedAt: string;
}

const TOOL_CACHE_TTL_MS = 15 * 60_000;
const ytSingleFlight = createSingleFlightRunner<{
  items: Video[];
  fromCache: boolean;
  retrievedAt: string;
}>();
const radarSingleFlight = createSingleFlightRunner<{
  analysis: OpportunityAnalysis;
  fromCache: boolean;
  retrievedAt: string;
}>();
const channelSingleFlight = createSingleFlightRunner<{
  analysis: ChannelAnalysis;
  fromCache: boolean;
  retrievedAt: string;
}>();
const pythonSingleFlight = createSingleFlightRunner<{
  response: AndroidPythonScoutResponse;
  fromCache: boolean;
  retrievedAt: string;
}>();
const ytSearchCache = createTtlCache<CachedEngineEntry<Video[]>>({
  ttlMs: TOOL_CACHE_TTL_MS,
  maxEntries: 40,
});
const radarSearchCache = createTtlCache<CachedEngineEntry<OpportunityAnalysis>>({
  ttlMs: TOOL_CACHE_TTL_MS,
  maxEntries: 30,
});
const channelAuditCache = createTtlCache<CachedEngineEntry<ChannelAnalysis>>({
  ttlMs: TOOL_CACHE_TTL_MS,
  maxEntries: 30,
});
const pythonScoutCache = createTtlCache<CachedEngineEntry<AndroidPythonScoutResponse>>({
  ttlMs: TOOL_CACHE_TTL_MS,
  maxEntries: 20,
});

function parseCompactCountNumber(raw: string | number | undefined): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw !== 'string') return 0;
  const clean = raw.trim().replace(/,/g, '').toUpperCase();
  const match = clean.match(/^(\d+(?:\.\d+)?)([KMB])?$/);
  if (!match) return 0;
  const num = Number(match[1]);
  if (!Number.isFinite(num)) return 0;
  if (match[2] === 'B') return num * 1_000_000_000;
  if (match[2] === 'M') return num * 1_000_000;
  if (match[2] === 'K') return num * 1_000;
  return num;
}

export interface DiscoveredTopicChannel {
  channelId: string;
  title: string;
  appearances: number;
  maxViews: number;
  maxBreakout: number;
  subscribers: number;
  sources: string[];
  score: number;
}

const NOISE_CHANNEL_RE =
  /\b(vevo|records|music|lyrics|official audio|soundtrack|karaoke|gaming|kids|nursery|trailer|news now|live tv|shorts tv)\b/i;

/**
 * Dynamically discovers real, topic-relevant YouTube channel IDs from actual
 * YouTube Search, Opportunity Radar, and Python Scout results instead of relying
 * solely on hardcoded `@handles` guessed from memory.
 */
export function discoverTopChannelsFromSnapshot(
  snapshot: GeminiTabRawSnapshot,
  limit = 6,
  options?: { allowSmallChannels?: boolean },
): DiscoveredTopicChannel[] {
  const byId = new Map<
    string,
    {
      channelId: string;
      title: string;
      appearances: number;
      maxViews: number;
      maxBreakout: number;
      subscribers: number;
      sources: Set<string>;
    }
  >();

  const upsert = (
    channelId: string | undefined,
    title: string,
    source: string,
    views: number,
    subs: number,
    breakout: number,
  ) => {
    const target = (channelId ?? '').trim();
    const isValidChannelId = /^UC[a-zA-Z0-9_-]{22}$/.test(target);
    const isValidHandle = /^@[a-zA-Z0-9._-]{3,40}$/.test(target);
    if (!isValidChannelId && !isValidHandle) return;
    if (NOISE_CHANNEL_RE.test(title)) return;
    if (!options?.allowSmallChannels && subs > 0 && subs < 5_000) return;

    const existing = byId.get(target);
    if (existing) {
      existing.appearances += 1;
      if (views > existing.maxViews) existing.maxViews = views;
      if (subs > existing.subscribers) existing.subscribers = subs;
      if (breakout > existing.maxBreakout) existing.maxBreakout = breakout;
      existing.sources.add(source);
      if (!existing.title && title) existing.title = title;
      return;
    }
    byId.set(target, {
      channelId: target,
      title: title.trim() || target,
      appearances: 1,
      maxViews: views,
      maxBreakout: breakout,
      subscribers: subs,
      sources: new Set([source]),
    });
  };

  for (const v of snapshot.youtubeVideos) {
    const views = parseCompactCountNumber(v.stats.find((s) => /view/i.test(s.label))?.count);
    upsert(v.channelId, v.channel, 'YT', views, 0, 0);
  }
  for (const c of snapshot.radarAnalysis?.candidates ?? []) {
    const views =
      c.views ?? parseCompactCountNumber(c.video.stats.find((s) => /view/i.test(s.label))?.count);
    const subs = c.channelSubscribers ?? 0;
    const breakout = c.viewsPerSub ?? 0;
    upsert(c.video.channelId, c.video.channel, 'Radar', views, subs, breakout);
  }
  for (const row of snapshot.pythonResponse?.rows ?? []) {
    // Extract real UC... channel ID or @handle from Channel ID, Channel URL, or Handle columns
    // (scout.py emits Channel URL and Handle, NOT Channel ID). Never use display name Creator as ID.
    const extracted = extractChannelTargetFromPythonRow(row);
    const f = extractPythonRowFields(row);
    const views = parseCompactCountNumber(f.views);
    const subs = parseCompactCountNumber(f.subscribers);
    const breakout = Number.parseFloat(f.breakout.replace(/x/i, '')) || 0;
    if (extracted) {
      upsert(extracted.target, f.channel, 'Python', views, subs, breakout);
    }
  }

  return [...byId.values()]
    .map((entry) => {
      const sourceBonus = entry.sources.size * 30;
      const appearanceBonus = Math.min(3, entry.appearances) * 18;
      const breakoutBonus = Math.min(40, entry.maxBreakout * 8);
      const viewsBonus = entry.maxViews > 0 ? Math.min(25, Math.log10(entry.maxViews + 1) * 4) : 0;
      const subBonus =
        entry.subscribers > 0 ? Math.min(20, Math.log10(entry.subscribers + 1) * 3) : 0;
      return {
        channelId: entry.channelId,
        title: entry.title,
        appearances: entry.appearances,
        maxViews: entry.maxViews,
        maxBreakout: entry.maxBreakout,
        subscribers: entry.subscribers,
        sources: [...entry.sources],
        score: Math.round(sourceBonus + appearanceBonus + breakoutBonus + viewsBonus + subBonus),
      };
    })
    .sort((a, b) => b.score - a.score || b.maxViews - a.maxViews)
    .slice(0, limit);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = v;
  }
  return out;
}

function dedupeStrings(items: string[], limit: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const clean = raw.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clean);
      if (out.length >= limit) break;
    }
  }
  return out;
}

function clampScore(n: unknown, fallback: number): number {
  const val = Number(n);
  return Number.isFinite(val) ? Math.max(0, Math.min(100, Math.round(val))) : fallback;
}

function safeStr(val: unknown, fallback = ''): string {
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean' || typeof val === 'bigint') {
    return String(val);
  }
  return fallback;
}

function toStringList(raw: unknown, limit: number): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => safeStr(item).trim())
    .filter(Boolean)
    .slice(0, limit);
}

function buildDisambiguatedTopicQuery(topic: string): string {
  const clean = topic.trim();
  if (!clean) return 'space astronomy astrophysics';
  const hasStrongScienceContext =
    /\b(nasa|esa|jpl|stsci|jwst|webb|hubble|astrophysics|astronomy|cosmology|planetary science|solar physics|heliophysics|parker solar|coronal|exoplanet|supernova|black hole|neutrino|spectroscopy|telescope|spacecraft|probe|mission|documentary|explainer|physics|science)\b/i.test(
      clean,
    );
  if (hasStrongScienceContext) return clean;
  const hasHomonymSpaceWord =
    /\b(sun|solar|moon|lunar|mars|mercury|venus|jupiter|saturn|uranus|neptune|pluto|titan|europa|enceladus|nova|eclipse|horizon|galaxy|star|aurora|pulsar|quasar|orbit|comet|asteroid|cosmos|nebula|universe|space)\b/i.test(
      clean,
    );
  return hasHomonymSpaceWord
    ? `${clean} NASA astronomy astrophysics`
    : `${clean} space astronomy astrophysics`;
}

function sanitizeChannelTarget(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const clean = raw
    .trim()
    .replace(/^https?:\/\/(?:www\.)?youtube\.com\//i, '')
    .replace(/\/+$/, '');
  if (!clean) return null;
  if (/^UC[a-zA-Z0-9_-]{22}$/.test(clean)) return clean;
  if (/^@[a-zA-Z0-9._-]{3,40}$/.test(clean)) return clean;
  if (/^[a-zA-Z0-9._-]{3,35}$/.test(clean) && !/\s/.test(clean)) return `@${clean}`;
  return null;
}

function extractPythonRowFields(row: Record<string, unknown>): {
  id: string;
  title: string;
  channel: string;
  subscribers: string;
  views: string;
  breakout: string;
  momentum: string;
  publishedAt: string;
  durationSec: string;
  format: string;
  url: string;
} {
  // scout.py emits Title-Case keys ("Video ID", "Title", "Creator", "Subscribers", "Views", "Views/Sub", ...).
  // Keep lowercase snake_case fallbacks for compatibility with any alternative row payloads.
  const id = safeStr(row['Video ID'] ?? row.video_id ?? row.videoId ?? row.id).trim();
  const title = safeStr(row['Title'] ?? row.title).trim();
  const channel = safeStr(row['Creator'] ?? row.channel ?? row.channel_title).trim();
  const subscribers = safeStr(row['Subscribers'] ?? row.subscribers ?? row.subscriber_count).trim();
  const views = safeStr(row['Views'] ?? row.views ?? row.view_count).trim();
  const rawBreakout =
    row['Views/Sub'] ?? row['Views/Peer'] ?? row.breakout_ratio ?? row.views_per_sub;
  const breakout = safeStr(rawBreakout).trim();
  const momentum = safeStr(row['Momentum Score'] ?? row.momentum_score).trim();
  const publishedAt = safeStr(row['Published'] ?? row.published_at ?? row.published)
    .trim()
    .slice(0, 10);
  const durationSec = safeStr(row['Duration s'] ?? row.duration_s).trim();
  const format = safeStr(row['Format'] ?? row.format).trim();
  const rawUrl = safeStr(row['Video Link'] ?? row.url ?? row.video_url).trim();
  const url = /^https?:\/\//i.test(rawUrl)
    ? rawUrl
    : id
      ? `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`
      : '';
  return {
    id,
    title,
    channel,
    subscribers,
    views,
    breakout,
    momentum,
    publishedAt,
    durationSec,
    format,
    url,
  };
}

function normalizeRejectedTabName(raw: unknown): GeminiRejectedItem['tab'] {
  const clean = safeStr(raw)
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');
  if (clean === 'opportunityradar' || clean === 'radar' || clean === 'tab2') {
    return 'opportunityRadar';
  }
  if (clean === 'pythonscout' || clean === 'python' || clean === 'tab4') {
    return 'pythonScout';
  }
  if (
    clean === 'channelanalyzer' ||
    clean === 'channel' ||
    clean === 'channels' ||
    clean === 'tab3'
  ) {
    return 'channelAnalyzer';
  }
  if (clean === 'externalwebdiscovery' || clean === 'external') {
    return 'externalWebDiscovery';
  }
  if (clean === 'spacenews' || clean === 'news' || clean === 'science' || clean === 'tab5') {
    return 'spaceNews';
  }
  if (clean === 'youtubenews' || clean === 'ytnews' || clean === 'tab6') {
    return 'youtubeNews';
  }
  return 'youtubeSearch';
}

async function defaultRunYouTubeSearch(
  query: string,
  options: Options,
  key: string,
  signal?: AbortSignal,
): Promise<{ items: Video[]; fromCache: boolean; retrievedAt: string }> {
  const cacheKey = JSON.stringify(['yt', query.trim().toLowerCase(), options]);
  const cached = ytSearchCache.get(cacheKey);
  if (cached) return { items: cached.value, fromCache: true, retrievedAt: cached.retrievedAt };

  return ytSingleFlight(cacheKey, async () => {
    const { currentQuotaDay, releaseQuotaReservation, tryReserveQuota, useResearch } =
      await import('./research-store');
    const quotaDay = currentQuotaDay();
    const page = await searchVideos(
      query,
      options,
      key,
      undefined,
      signal,
      Date.now(),
      (units, buckets) => useResearch.getState().recordQuotaUsage(units, buckets),
      (kind) => tryReserveQuota(kind, 1),
      (kind) => releaseQuotaReservation(kind, 1, quotaDay),
    );
    const retrievedAt = new Date().toISOString();
    if (page.items.length > 0) ytSearchCache.set(cacheKey, { value: page.items, retrievedAt });
    return { items: page.items, fromCache: false, retrievedAt };
  });
}

async function defaultRunRadarSearch(
  query: string,
  options: Options,
  key: string,
  signal?: AbortSignal,
): Promise<{ analysis: OpportunityAnalysis; fromCache: boolean; retrievedAt: string }> {
  const cacheKey = JSON.stringify(['radar', query.trim().toLowerCase(), options]);
  const cached = radarSearchCache.get(cacheKey);
  if (cached) return { analysis: cached.value, fromCache: true, retrievedAt: cached.retrievedAt };

  return radarSingleFlight(cacheKey, async () => {
    const { currentQuotaDay, releaseQuotaReservation, tryReserveQuota, useResearch } =
      await import('./research-store');
    const quotaDay = currentQuotaDay();
    const page = await searchVideos(
      query,
      options,
      key,
      undefined,
      signal,
      Date.now(),
      (units, buckets) => useResearch.getState().recordQuotaUsage(units, buckets),
      (kind) => tryReserveQuota(kind, 1),
      (kind) => releaseQuotaReservation(kind, 1, quotaDay),
    );
    const channelIds = page.items.map((v) => v.channelId).filter((id): id is string => Boolean(id));
    const subscriberCounts =
      channelIds.length > 0 && !signal?.aborted
        ? await fetchChannelSubscribers(
            channelIds,
            key,
            signal,
            (units, buckets) => useResearch.getState().recordQuotaUsage(units, buckets),
            () => tryReserveQuota('details', 1),
            () => releaseQuotaReservation('details', 1, quotaDay),
          )
        : {};
    const analysis = analyzeOpportunityVideos(page.items, Date.now(), {
      query,
      subscriberCounts,
      previousSnapshots: useResearch.getState().radarHistory,
    });
    const retrievedAt = new Date().toISOString();
    if (analysis.candidates.length > 0) {
      radarSearchCache.set(cacheKey, { value: analysis, retrievedAt });
    }
    return { analysis, fromCache: false, retrievedAt };
  });
}

async function defaultRunChannelAudit(
  input: string,
  key: string,
  signal?: AbortSignal,
): Promise<{ analysis: ChannelAnalysis; fromCache: boolean; retrievedAt: string }> {
  const cacheKey = `ch:${input.trim().toLowerCase()}`;
  const cached = channelAuditCache.get(cacheKey);
  if (cached) return { analysis: cached.value, fromCache: true, retrievedAt: cached.retrievedAt };

  return channelSingleFlight(cacheKey, async () => {
    const { currentQuotaDay, releaseQuotaReservation, tryReserveQuota, useResearch } =
      await import('./research-store');
    const quotaDay = currentQuotaDay();
    const fetchJson = createChannelFetchJson(
      (units, buckets) => useResearch.getState().recordQuotaUsage(units, buckets),
      15_000,
      () => tryReserveQuota('details', 1),
      (reserved) => {
        if (reserved) releaseQuotaReservation('details', 1, quotaDay);
      },
    );
    const result = await loadChannelAnalysis(input, key, fetchJson, undefined, signal);
    const retrievedAt = new Date().toISOString();
    channelAuditCache.set(cacheKey, { value: result, retrievedAt });
    return { analysis: result, fromCache: false, retrievedAt };
  });
}

async function defaultRunPythonScout(
  plan: GeminiPythonScoutPlan,
  key: string,
  signal?: AbortSignal,
): Promise<{ response: AndroidPythonScoutResponse; fromCache: boolean; retrievedAt: string }> {
  const cacheKey = JSON.stringify([
    'py',
    plan.topic.trim().toLowerCase(),
    plan.since,
    plan.length,
    plan.sort,
    plan.maxResults,
  ]);
  const cached = pythonScoutCache.get(cacheKey);
  if (cached) return { response: cached.value, fromCache: true, retrievedAt: cached.retrievedAt };

  return pythonSingleFlight(cacheKey, async () => {
    const [{ runAndroidPythonScout }, { useResearch }] = await Promise.all([
      import('./python-scout'),
      import('./research-store'),
    ]);
    const res = await runAndroidPythonScout(plan.topic, key, {
      maxResults: plan.maxResults,
      since: plan.since,
      length: plan.length,
      sort: plan.sort,
      signal,
    });
    if (res.quota.searchCalls > 0 || res.quota.generalUnits > 0) {
      useResearch.getState().recordQuotaUsage(res.quota.generalUnits, {
        searchRequests: res.quota.searchCalls,
        detailRequests: res.quota.generalUnits,
      });
    }
    const retrievedAt = new Date().toISOString();
    if (res.ok && res.rows.length > 0) {
      pythonScoutCache.set(cacheKey, { value: res, retrievedAt });
    }
    return { response: res, fromCache: false, retrievedAt };
  });
}

function normalizeEpisodeBrief(raw: unknown): GeminiEpisodeBrief | undefined {
  const b = asRecord(raw);
  if (!b) return undefined;
  const unfairAdvantageAngle = safeStr(b.unfairAdvantageAngle).trim();
  const keyPhysicalMechanisms = toStringList(b.keyPhysicalMechanisms, 6);
  const commonMisconceptions = toStringList(b.commonMisconceptions, 5);
  const openQuestions = toStringList(b.openQuestions, 4);
  const recommendedTitles = toStringList(b.recommendedTitles, 5);
  const recommendedHooks = toStringList(b.recommendedHooks, 4);
  const seoPrimaryKeywords = toStringList(b.seoPrimaryKeywords, 8);
  const disambiguatedSearchQueries = toStringList(b.disambiguatedSearchQueries, 6);
  const persianSummaryFa = safeStr(b.persianSummaryFa).trim();

  if (
    !unfairAdvantageAngle &&
    keyPhysicalMechanisms.length === 0 &&
    recommendedTitles.length === 0 &&
    !persianSummaryFa
  ) {
    return undefined;
  }

  return {
    unfairAdvantageAngle,
    keyPhysicalMechanisms,
    commonMisconceptions,
    openQuestions,
    recommendedTitles,
    recommendedHooks,
    seoPrimaryKeywords,
    disambiguatedSearchQueries,
    persianSummaryFa,
  };
}

interface RawVideoLookupEntry {
  tab: GeminiAcceptedVideo['tab'];
  title: string;
  channel: string;
  views?: string;
  subscribers?: string;
  viewsPerSub?: string;
  publishedAt?: string;
  url: string;
}

interface RawRunsLookupInput {
  youtubeRuns?: ReadonlyArray<{ videos: readonly Video[] }>;
  radarRuns?: ReadonlyArray<{ analysis: OpportunityAnalysis | null }>;
  pythonRuns?: ReadonlyArray<{ response: AndroidPythonScoutResponse | null }>;
  channelRuns?: ReadonlyArray<{ analyses: readonly ChannelAnalysis[] }>;
}

function buildRawVideoLookup(
  snapshot?: GeminiTabRawSnapshot,
  runs?: RawRunsLookupInput,
): Map<string, RawVideoLookupEntry> {
  const lookup = new Map<string, RawVideoLookupEntry>();

  const registerYouTube = (videos: readonly Video[]) => {
    for (const v of videos) {
      if (!v.id) continue;
      const views = v.stats.find((s) => /view/i.test(s.label))?.count;
      lookup.set(v.id, {
        tab: 'youtubeSearch',
        title: v.title,
        channel: v.channel,
        views,
        publishedAt: v.date?.slice(0, 10),
        url: `https://www.youtube.com/watch?v=${encodeURIComponent(v.id)}`,
      });
    }
  };
  const registerRadar = (analysis: OpportunityAnalysis | null | undefined) => {
    for (const c of analysis?.candidates ?? []) {
      if (!c.video.id) continue;
      const views =
        c.views != null ? String(c.views) : c.video.stats.find((s) => /view/i.test(s.label))?.count;
      lookup.set(c.video.id, {
        tab: 'opportunityRadar',
        title: c.video.title,
        channel: c.video.channel,
        views,
        subscribers: c.channelSubscribers != null ? String(c.channelSubscribers) : undefined,
        viewsPerSub: c.viewsPerSub != null ? `${c.viewsPerSub.toFixed(2)}x` : undefined,
        publishedAt: c.video.date?.slice(0, 10),
        url: `https://www.youtube.com/watch?v=${encodeURIComponent(c.video.id)}`,
      });
    }
  };
  const registerPython = (response: AndroidPythonScoutResponse | null | undefined) => {
    for (const row of response?.rows ?? []) {
      const f = extractPythonRowFields(row);
      if (!f.id) continue;
      lookup.set(f.id, {
        tab: 'pythonScout',
        title: f.title || f.id,
        channel: f.channel || '',
        views: f.views || undefined,
        subscribers: f.subscribers || undefined,
        viewsPerSub: f.breakout || undefined,
        publishedAt: f.publishedAt || undefined,
        url: f.url || `https://www.youtube.com/watch?v=${encodeURIComponent(f.id)}`,
      });
    }
  };
  const registerChannels = (analyses: readonly ChannelAnalysis[]) => {
    for (const ch of analyses) {
      for (const c of ch.candidates) {
        const id = c.row.videoId;
        if (!id || lookup.has(id)) continue;
        lookup.set(id, {
          tab: 'youtubeSearch',
          title: c.row.title || id,
          channel: ch.dataset.channel.title,
          views:
            c.row.viewsAvailable !== false &&
            typeof c.row.viewCount === 'number' &&
            Number.isFinite(c.row.viewCount)
              ? String(c.row.viewCount)
              : undefined,
          subscribers:
            ch.dataset.channel.subscriberCountAvailable !== false &&
            typeof ch.dataset.channel.subscriberCount === 'number' &&
            Number.isFinite(ch.dataset.channel.subscriberCount)
              ? String(ch.dataset.channel.subscriberCount)
              : undefined,
          publishedAt: c.row.publishedAt?.slice(0, 10),
          url: `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`,
        });
      }
    }
  };

  if (snapshot) {
    registerYouTube(snapshot.youtubeVideos);
    registerRadar(snapshot.radarAnalysis);
    registerPython(snapshot.pythonResponse);
    registerChannels(snapshot.channelAnalyses);
  }
  if (runs) {
    for (const r of runs.youtubeRuns ?? []) registerYouTube(r.videos);
    for (const r of runs.radarRuns ?? []) registerRadar(r.analysis);
    for (const r of runs.pythonRuns ?? []) registerPython(r.response);
    for (const r of runs.channelRuns ?? []) registerChannels(r.analyses);
  }
  return lookup;
}

function buildRawChannelLookup(
  snapshot?: GeminiTabRawSnapshot,
  runs?: RawRunsLookupInput,
): Map<string, ChannelAnalysis> {
  const lookup = new Map<string, ChannelAnalysis>();
  const register = (analyses: readonly ChannelAnalysis[]) => {
    for (const ch of analyses) {
      const id = (ch.channelId || ch.dataset.channel.id || '').trim();
      if (id) lookup.set(id.toLowerCase(), ch);
      const title = ch.dataset.channel.title?.trim();
      if (title) {
        lookup.set(title.toLowerCase(), ch);
      }
    }
  };
  if (snapshot) register(snapshot.channelAnalyses);
  if (runs) {
    for (const r of runs.channelRuns ?? []) register(r.analyses);
  }
  return lookup;
}

function parseEvidenceClassification(rawClass: string): GeminiEvidenceClassification | undefined {
  switch (rawClass) {
    case 'OBSERVED / MEASURED':
    case 'PUBLISHED SCIENTIFIC INTERPRETATION':
    case 'THEORETICAL MODEL':
    case 'ESTIMATE / DEBATED':
    case 'PREPRINT':
    case 'VERIFIED JOURNAL-PUBLISHED WORK':
    case 'INSTITUTIONAL RELEASE':
    case 'NEWS REPORT':
    case 'NEEDS VERIFICATION':
      return rawClass;
    default:
      return undefined;
  }
}

function normalizeAuditPacket(
  raw: unknown,
  fallbackSources: GroundedSource[],
  snapshot?: GeminiTabRawSnapshot,
  runs?: RawRunsLookupInput,
): GeminiAuditPacket {
  const obj = asRecord(raw) ?? {};
  const rawLookup = buildRawVideoLookup(snapshot, runs);
  const rawChannelLookup = buildRawChannelLookup(snapshot, runs);
  const rejectedItems: GeminiRejectedItem[] = [];
  if (Array.isArray(obj.rejectedItems)) {
    for (const item of obj.rejectedItems) {
      const r = asRecord(item);
      if (!r) continue;
      const label = safeStr(r.label).trim();
      if (!label) continue;
      const tab = normalizeRejectedTabName(r.tab);
      rejectedItems.push({
        tab,
        label,
        idOrHandle: safeStr(r.idOrHandle).trim(),
        reason: safeStr(r.reason, 'Filtered out as noise').trim(),
      });
    }
  }

  const acceptedVideos: GeminiAcceptedVideo[] = [];
  const seenAcceptedVideoIds = new Set<string>();
  const enforceRawMatch = snapshot !== undefined || runs !== undefined;
  if (Array.isArray(obj.acceptedVideos)) {
    for (const item of obj.acceptedVideos) {
      const r = asRecord(item);
      if (!r) continue;
      const videoId = safeStr(r.videoId ?? r.id).trim();
      const matchedRaw = videoId ? rawLookup.get(videoId) : undefined;
      if (!videoId || seenAcceptedVideoIds.has(videoId)) continue;
      if (!matchedRaw) {
        if (enforceRawMatch) {
          rejectedItems.push({
            tab: 'youtubeSearch',
            label: safeStr(r.title).trim() || videoId,
            idOrHandle: videoId,
            reason:
              'Rejected by anti-hallucination gate: videoId does not match any raw internal engine record.',
          });
        }
        continue;
      }
      seenAcceptedVideoIds.add(videoId);
      // All identity & metric fields come STRICTLY from matched raw engine record.
      acceptedVideos.push({
        videoId,
        title: matchedRaw.title,
        channel: matchedRaw.channel,
        tab: matchedRaw.tab,
        ...(matchedRaw.views !== undefined ? { views: matchedRaw.views } : {}),
        ...(matchedRaw.subscribers !== undefined ? { subscribers: matchedRaw.subscribers } : {}),
        ...(matchedRaw.viewsPerSub !== undefined ? { viewsPerSub: matchedRaw.viewsPerSub } : {}),
        ...(matchedRaw.publishedAt !== undefined ? { publishedAt: matchedRaw.publishedAt } : {}),
        reason: safeStr(r.reason, 'Verified space-science match').trim(),
        url: matchedRaw.url,
      });
    }
  }
  const featuredVideoIds = acceptedVideos.map((v) => v.videoId);

  const acceptedChannels: GeminiAcceptedChannel[] = [];
  const seenAcceptedChannelIds = new Set<string>();
  if (Array.isArray(obj.acceptedChannels)) {
    for (const item of obj.acceptedChannels) {
      const r = asRecord(item);
      if (!r) continue;
      const rawChannelId = safeStr(r.channelId).trim();
      const rawInput = safeStr(r.input, rawChannelId).trim();
      const matchedCh =
        rawChannelLookup.get(rawChannelId.toLowerCase()) ??
        rawChannelLookup.get(rawInput.toLowerCase()) ??
        rawChannelLookup.get(rawInput.replace(/^@/, '').toLowerCase());
      if (!matchedCh) {
        if (enforceRawMatch) {
          rejectedItems.push({
            tab: 'channelAnalyzer',
            label: safeStr(r.title).trim() || rawChannelId || rawInput || 'unknown-channel',
            idOrHandle: rawChannelId || rawInput,
            reason:
              'Rejected by anti-hallucination gate: channel does not match any raw Channel Analyzer record.',
          });
        }
        continue;
      }
      const canonicalId = matchedCh.channelId || matchedCh.dataset.channel.id;
      if (seenAcceptedChannelIds.has(canonicalId)) continue;
      seenAcceptedChannelIds.add(canonicalId);
      const summary = matchedCh.dataset.summary;
      const subCount =
        matchedCh.dataset.channel.subscriberCountAvailable !== false &&
        typeof matchedCh.dataset.channel.subscriberCount === 'number' &&
        Number.isFinite(matchedCh.dataset.channel.subscriberCount)
          ? matchedCh.dataset.channel.subscriberCount
          : null;
      const medViews =
        typeof summary.medianViews === 'number' && Number.isFinite(summary.medianViews)
          ? summary.medianViews
          : null;
      const uploads =
        typeof matchedCh.uploadsPerMonth === 'number' && Number.isFinite(matchedCh.uploadsPerMonth)
          ? matchedCh.uploadsPerMonth
          : null;
      const rawTopOutliers = [...matchedCh.candidates]
        .sort(
          (a, b) =>
            (b.row.peerOutlierScore ?? b.row.outlierScore ?? 0) -
            (a.row.peerOutlierScore ?? a.row.outlierScore ?? 0),
        )
        .slice(0, 30)
        .map((c) => c.row.title)
        .filter(Boolean);
      const rawWinningWords = matchedCh.winningTitleWords
        .map((w) => w.word)
        .filter(Boolean)
        .slice(0, 10);
      acceptedChannels.push({
        input: rawInput || canonicalId,
        channelId: canonicalId,
        title: matchedCh.dataset.channel.title,
        subscribers: subCount,
        medianViews: medViews,
        uploadsPerMonth: uploads,
        topOutliers: rawTopOutliers,
        winningTitleWords: rawWinningWords,
        reason: safeStr(r.reason, 'Strong space-science authority').trim(),
      });
    }
  }

  const acceptedNews: GeminiAcceptedNews[] = [];
  if (Array.isArray(obj.acceptedNews)) {
    for (const item of obj.acceptedNews) {
      const r = asRecord(item);
      if (!r) continue;
      const title = safeStr(r.title).trim();
      const url = safeStr(r.url).trim();
      if (!title || !/^https?:\/\//i.test(url)) continue;
      const stRaw = safeStr(r.epistemicStatus, 'news');
      const epistemicStatus: GeminiAcceptedNews['epistemicStatus'] =
        stRaw === 'measured' || stRaw === 'hypothesis' || stRaw === 'open_question'
          ? stRaw
          : 'news';
      acceptedNews.push({
        id: safeStr(r.id, url).trim(),
        title,
        source: safeStr(r.source, 'Space News').trim(),
        official: Boolean(r.official),
        publishedAt:
          r.publishedAt != null ? safeStr(r.publishedAt).slice(0, 10) || undefined : undefined,
        url,
        keyTakeaway: safeStr(r.keyTakeaway, title).trim(),
        epistemicStatus,
      });
    }
  }

  const acceptedYouTubeUpdates: GeminiAcceptedYouTubeUpdate[] = [];
  if (Array.isArray(obj.acceptedYouTubeUpdates)) {
    for (const item of obj.acceptedYouTubeUpdates) {
      const r = asRecord(item);
      if (!r) continue;
      const title = safeStr(r.title).trim();
      const url = safeStr(r.url).trim();
      if (!title || !/^https?:\/\//i.test(url)) continue;
      acceptedYouTubeUpdates.push({
        title,
        source: safeStr(r.source, 'YouTube News').trim(),
        publishedAt:
          r.publishedAt != null ? safeStr(r.publishedAt).slice(0, 10) || undefined : undefined,
        url,
        relevanceNote: safeStr(r.relevanceNote, title).trim(),
      });
    }
  }

  const webFindings: GeminiVerifiedWebFinding[] = [];
  if (Array.isArray(obj.webFindings)) {
    for (const item of obj.webFindings) {
      const r = asRecord(item);
      if (!r) continue;
      const title = safeStr(r.title).trim();
      const url = safeStr(r.url).trim();
      if (!title || !/^https?:\/\//i.test(url)) continue;
      const stRaw = safeStr(r.epistemicStatus, 'news');
      const epistemicStatus: GeminiVerifiedWebFinding['epistemicStatus'] =
        stRaw === 'measured' || stRaw === 'hypothesis' || stRaw === 'open_question'
          ? stRaw
          : 'news';
      const classRaw = safeStr(r.evidenceClassification).trim().toUpperCase();
      const evidenceClassification = parseEvidenceClassification(classRaw);
      const isPreprint = typeof r.isPreprint === 'boolean' ? r.isPreprint : undefined;
      const peerReviewed = typeof r.peerReviewed === 'boolean' ? r.peerReviewed : undefined;
      webFindings.push({
        title,
        url,
        sourceName: safeStr(r.sourceName, 'Web source').trim(),
        publishedOrYear: safeStr(r.publishedOrYear).trim(),
        keyFact: safeStr(r.keyFact).trim(),
        epistemicStatus,
        ...(evidenceClassification ? { evidenceClassification } : {}),
        ...(isPreprint !== undefined ? { isPreprint } : {}),
        ...(peerReviewed !== undefined ? { peerReviewed } : {}),
      });
    }
  }
  if (webFindings.length === 0 && fallbackSources.length > 0) {
    for (const src of fallbackSources.slice(0, 8)) {
      webFindings.push({
        title: src.title,
        url: src.url,
        sourceName: src.title.slice(0, 40),
        publishedOrYear: '',
        keyFact: 'Grounded via Google Search verification.',
        epistemicStatus: 'news',
        evidenceClassification: 'NEEDS VERIFICATION',
      });
    }
  }

  const refObj = asRecord(obj.refinementAdvice);

  return {
    acceptedVideos,
    featuredVideoIds,
    acceptedChannels,
    acceptedNews,
    acceptedYouTubeUpdates,
    rejectedItems,
    webFindings,
    episodeBrief: normalizeEpisodeBrief(obj.episodeBrief),
    qualityPassed: Boolean(obj.qualityPassed),
    completenessNoteFa:
      typeof obj.completenessNoteFa === 'string' && obj.completenessNoteFa.trim()
        ? obj.completenessNoteFa.trim()
        : 'ممیزی داده‌ها تکمیل شد.',
    refinementNeeded: Boolean(obj.refinementNeeded),
    refinementAdvice: refObj
      ? {
          reasonFa: safeStr(refObj.reasonFa).trim(),
          youtubeQuery:
            typeof refObj.youtubeQuery === 'string' ? refObj.youtubeQuery.trim() : undefined,
          radarQuery: typeof refObj.radarQuery === 'string' ? refObj.radarQuery.trim() : undefined,
          pythonTopic:
            typeof refObj.pythonTopic === 'string' ? refObj.pythonTopic.trim() : undefined,
          scienceQuery:
            typeof refObj.scienceQuery === 'string' ? refObj.scienceQuery.trim() : undefined,
          paperQuery: typeof refObj.paperQuery === 'string' ? refObj.paperQuery.trim() : undefined,
          channelTargets: Array.isArray(refObj.channelTargets)
            ? refObj.channelTargets
                .map(sanitizeChannelTarget)
                .filter((x): x is string => Boolean(x))
            : undefined,
        }
      : undefined,
  };
}

function summarizeCounts(
  raw: GeminiTabRawSnapshot,
  audit: GeminiAuditPacket,
  groundedSources: GroundedSource[],
  externalVideoCandidatesCount = 0,
): GeminiTabSummaryCounts {
  return {
    youtubeRaw: raw.youtubeVideos.length,
    youtubeAccepted: audit.acceptedVideos.filter((v) => v.tab === 'youtubeSearch').length,
    radarRaw: raw.radarAnalysis?.candidates.length ?? 0,
    radarAccepted: audit.acceptedVideos.filter((v) => v.tab === 'opportunityRadar').length,
    pythonRaw: raw.pythonResponse?.rows.length ?? 0,
    pythonAccepted: audit.acceptedVideos.filter((v) => v.tab === 'pythonScout').length,
    channelsRaw: raw.channelAnalyses.length,
    channelsAccepted: audit.acceptedChannels.length,
    spaceNewsRaw: 0,
    spaceNewsAccepted: 0,
    youtubeNewsRaw: 0,
    youtubeNewsAccepted: 0,
    rejectedTotal: audit.rejectedItems.length,
    webFindingsCount: audit.webFindings.length,
    groundedSourcesCount: groundedSources.length,
    scienceNewsFound: 0,
    sciencePapersFound: 0,
    externalVideoCandidatesCount,
  };
}

function canonicalizeVerificationUrl(rawUrl: string): string {
  const clean = rawUrl.trim();
  if (!/^https?:\/\//i.test(clean)) return '';
  try {
    const hashIdx = clean.indexOf('#');
    const withoutHash = hashIdx >= 0 ? clean.slice(0, hashIdx) : clean;
    const [base, queryStr] = withoutHash.split('?');
    let normalizedBase = (base ?? withoutHash).toLowerCase().replace(/\/+$/, '');
    if (normalizedBase.startsWith('http://')) {
      normalizedBase = `https://${normalizedBase.slice(7)}`;
    }
    if (!queryStr) return normalizedBase;
    const kept = queryStr
      .split('&')
      .filter((pair) => {
        const key = (pair.split('=')[0] ?? '').toLowerCase();
        return key && !key.startsWith('utm_') && key !== 'fbclid' && key !== 'gclid';
      })
      .sort();
    return kept.length > 0 ? `${normalizedBase}?${kept.join('&')}` : normalizedBase;
  } catch {
    return clean.toLowerCase().replace(/\/+$/, '');
  }
}

/**
 * Deterministic zero-quota URL anti-hallucination gate.
 * Strictly FAILS CLOSED: when `allowedUrls` is empty, ALL `acceptedNews` / `webFindings`
 * entries are dropped so invented URLs can never slip through as verified sources.
 */
export function verifyAndFilterUrlsAgainstEvidence(
  audit: GeminiAuditPacket,
  allowedUrls: ReadonlySet<string>,
): { audit: GeminiAuditPacket; droppedCount: number } {
  let droppedCount = 0;
  const acceptedNews = audit.acceptedNews.filter((item) => {
    const ok = allowedUrls.has(canonicalizeVerificationUrl(item.url));
    if (!ok) droppedCount += 1;
    return ok;
  });
  const webFindings = audit.webFindings.filter((item) => {
    const ok = allowedUrls.has(canonicalizeVerificationUrl(item.url));
    if (!ok) droppedCount += 1;
    return ok;
  });

  if (droppedCount === 0) return { audit, droppedCount: 0 };
  return {
    audit: {
      ...audit,
      acceptedNews,
      webFindings,
    },
    droppedCount,
  };
}

const DEFAULT_MAX_HTTP_ATTEMPTS_PER_RUN = 10;
const DEFAULT_MAX_FOLLOW_UP_CYCLES = 3;
const MAX_EXTERNAL_VIDEO_CANDIDATES = 3;

function isYouTubeUrl(rawUrl: string): boolean {
  return /^https?:\/\/(?:[\w-]+\.)?(?:youtube\.com|youtu\.be)\b/i.test(rawUrl.trim());
}

function defaultFetchVideoIntel(
  video: Pick<Video, 'id' | 'description'>,
  opts?: { signal?: AbortSignal; apiKey?: string },
): Promise<VideoTranscriptBundle> {
  return fetchYouTubeTranscriptAndChapters(
    {
      id: video.id,
      description: video.description,
    },
    { signal: opts?.signal, apiKey: opts?.apiKey },
  );
}

async function defaultHydrateExternalVideos(
  videoIds: readonly string[],
  key: string,
  signal?: AbortSignal,
): Promise<Video[]> {
  const { currentQuotaDay, releaseQuotaReservation, tryReserveQuota, useResearch } =
    await import('./research-store');
  const quotaDay = currentQuotaDay();
  return fetchVideoDetailsBatch(videoIds, key, {
    signal,
    onQuotaCharge: (units, buckets) => useResearch.getState().recordQuotaUsage(units, buckets),
    beforeApiRequest: (kind) => tryReserveQuota(kind, 1),
    onQuotaRelease: (kind) => releaseQuotaReservation(kind, 1, quotaDay),
  });
}

async function defaultHydrateChannelSubscribers(
  channelIds: readonly string[],
  key: string,
  signal?: AbortSignal,
): Promise<Record<string, number>> {
  const { currentQuotaDay, releaseQuotaReservation, tryReserveQuota, useResearch } =
    await import('./research-store');
  const quotaDay = currentQuotaDay();
  return fetchChannelSubscribers(
    [...channelIds],
    key,
    signal,
    (units, buckets) => useResearch.getState().recordQuotaUsage(units, buckets),
    () => tryReserveQuota('details', 1),
    () => releaseQuotaReservation('details', 1, quotaDay),
  );
}

function normalizeCompetitorAnalysis(raw: unknown): GeminiCompetitorAnalysis | undefined {
  const r = asRecord(raw);
  if (!r) return undefined;
  const strongestBreakouts = toStringList(r.strongestBreakouts, 6);
  const channelOutperformers = toStringList(r.channelOutperformers, 6);
  const commonTitlePatterns = toStringList(r.commonTitlePatterns, 6);
  const contentSaturation = safeStr(r.contentSaturation).trim();
  const audienceSignals = toStringList(r.audienceSignals, 6);
  const overlookedGaps = toStringList(r.overlookedGaps, 6);
  if (
    strongestBreakouts.length === 0 &&
    channelOutperformers.length === 0 &&
    !contentSaturation &&
    overlookedGaps.length === 0
  ) {
    return undefined;
  }
  return {
    strongestBreakouts,
    channelOutperformers,
    commonTitlePatterns,
    contentSaturation,
    audienceSignals,
    overlookedGaps,
  };
}

function normalizeContentOpportunity(raw: unknown): GeminiContentOpportunity | undefined {
  const r = asRecord(raw);
  if (!r) return undefined;
  const competitorsAlreadyCovered = toStringList(r.competitorsAlreadyCovered, 6);
  const oversimplifiedAreas = toStringList(r.oversimplifiedAreas, 6);
  const unansweredQuestions = toStringList(r.unansweredQuestions, 6);
  const differentiatedFinding = safeStr(r.differentiatedFinding).trim();
  const unfairAdvantageAngle = safeStr(r.unfairAdvantageAngle).trim();
  const whyStronger = safeStr(r.whyStronger).trim();
  if (competitorsAlreadyCovered.length === 0 && !differentiatedFinding && !unfairAdvantageAngle) {
    return undefined;
  }
  return {
    competitorsAlreadyCovered,
    oversimplifiedAreas,
    unansweredQuestions,
    differentiatedFinding,
    unfairAdvantageAngle,
    whyStronger,
  };
}

function normalizeRecommendedPackaging(raw: unknown): GeminiRecommendedPackaging | undefined {
  const r = asRecord(raw);
  if (!r) return undefined;
  const titleDirection = safeStr(r.titleDirection).trim();
  const alternativeTitles = toStringList(r.alternativeTitles, 5);
  const thumbnailTension = safeStr(r.thumbnailTension).trim();
  const openingHookConcept = safeStr(r.openingHookConcept).trim();
  const firstScientificReveal = safeStr(r.firstScientificReveal).trim();
  const seoKeywords = toStringList(r.seoKeywords, 8);
  if (!titleDirection && alternativeTitles.length === 0 && !openingHookConcept) {
    return undefined;
  }
  return {
    titleDirection,
    alternativeTitles,
    thumbnailTension,
    openingHookConcept,
    firstScientificReveal,
    seoKeywords,
  };
}


function buildDefaultSearchQueries(topic: string, q: string): string[] {
  return [
    `${q} NASA ESA JPL official release`,
    `${q} peer-reviewed paper ApJ Nature Science`,
    `${q} site:arxiv.org astro-ph`,
    `"${topic}" recent scientific measurements 2025 2026`,
  ];
}

function collectInternalVideoIdsFromSnapshot(raw: GeminiTabRawSnapshot): Set<string> {
  const ids = new Set<string>();
  for (const v of raw.youtubeVideos) if (v.id) ids.add(v.id);
  for (const c of raw.radarAnalysis?.candidates ?? []) if (c.video.id) ids.add(c.video.id);
  for (const row of raw.pythonResponse?.rows ?? []) {
    const id = extractPythonRowFields(row).id;
    if (id) ids.add(id);
  }
  for (const ch of raw.channelAnalyses) {
    for (const c of ch.candidates) if (c.row.videoId) ids.add(c.row.videoId);
  }
  return ids;
}

function collectInternalVideoIdsFromRuns(
  youtubeRuns: ReadonlyArray<{ videos: readonly Video[] }>,
  radarRuns: ReadonlyArray<{ analysis: OpportunityAnalysis | null }>,
  pythonRuns: ReadonlyArray<{ response: AndroidPythonScoutResponse | null }>,
  channelRuns: ReadonlyArray<{ analyses: readonly ChannelAnalysis[] }>,
): Set<string> {
  const ids = new Set<string>();
  for (const r of youtubeRuns) for (const v of r.videos) if (v.id) ids.add(v.id);
  for (const r of radarRuns) {
    for (const c of r.analysis?.candidates ?? []) if (c.video.id) ids.add(c.video.id);
  }
  for (const r of pythonRuns) {
    for (const row of r.response?.rows ?? []) {
      const id = extractPythonRowFields(row).id;
      if (id) ids.add(id);
    }
  }
  for (const r of channelRuns) {
    for (const ch of r.analyses) {
      for (const c of ch.candidates) if (c.row.videoId) ids.add(c.row.videoId);
    }
  }
  return ids;
}

async function resolveAndHydrateExternalVideoCandidates(params: {
  rawCandidates: unknown;
  groundedSources: readonly GroundedSource[];
  internalVideoIds: ReadonlySet<string>;
  youtubeApiKey: string;
  hasYouTubeKey: boolean;
  signal?: AbortSignal;
  hydrateFn?: (videoIds: readonly string[], key: string, signal?: AbortSignal) => Promise<Video[]>;
  subscribersFn?: (
    channelIds: readonly string[],
    key: string,
    signal?: AbortSignal,
  ) => Promise<Record<string, number>>;
}): Promise<{ candidates: ExternalVideoCandidate[]; hydratedCount: number; warning?: string }> {
  interface SeedCandidate {
    videoId: string;
    title: string;
    url: string;
    channel: string;
    discoverySourceUrl?: string;
    note?: string;
  }

  const byId = new Map<string, SeedCandidate>();
  const register = (seed: {
    videoId?: string;
    url?: string;
    title?: string;
    channel?: string;
    discoverySourceUrl?: string;
    note?: string;
  }) => {
    if (byId.size >= MAX_EXTERNAL_VIDEO_CANDIDATES) return;
    const rawUrl = (seed.url ?? '').trim();
    const id = extractYouTubeVideoId((seed.videoId ?? '').trim()) ?? extractYouTubeVideoId(rawUrl);
    if (!id || params.internalVideoIds.has(id) || byId.has(id)) return;
    byId.set(id, {
      videoId: id,
      title: (seed.title ?? '').trim() || `YouTube video ${id}`,
      url: `https://www.youtube.com/watch?v=${id}`,
      channel: (seed.channel ?? '').trim() || 'YouTube',
      discoverySourceUrl: seed.discoverySourceUrl,
      note: seed.note,
    });
  };

  if (Array.isArray(params.rawCandidates)) {
    for (const item of params.rawCandidates) {
      const r = asRecord(item);
      if (!r) continue;
      register({
        videoId: safeStr(r.videoId ?? r.id),
        url: safeStr(r.url),
        title: safeStr(r.title),
        channel: safeStr(r.channel),
        discoverySourceUrl: safeStr(r.discoverySourceUrl).trim() || undefined,
        note: safeStr(r.note).trim() || undefined,
      });
    }
  }

  for (const src of params.groundedSources) {
    if (isYouTubeUrl(src.url)) {
      register({
        url: src.url,
        title: src.title,
        discoverySourceUrl: src.url,
        note: 'Discovered via Google Search grounding',
      });
    }
  }

  const seeds = [...byId.values()].slice(0, MAX_EXTERNAL_VIDEO_CANDIDATES);
  if (seeds.length === 0) {
  return { candidates: [], hydratedCount: 0 };
  }

  const makeUnverified = (s: SeedCandidate, reason: string): ExternalVideoCandidate => ({
    videoId: s.videoId,
    title: s.title,
    url: s.url,
    channel: s.channel,
    channelId: null,
    views: null,
    likes: null,
    comments: null,
    subscribers: null,
    viewsPerSub: null,
    viewsPerDay: null,
    publishedAt: null,
    duration: null,
    sourceEngine: 'gemini_web_discovery',
    ...(s.discoverySourceUrl ? { discoverySourceUrl: s.discoverySourceUrl } : {}),
    verifiedByYouTubeApi: false,
    unverifiedReason: reason,
    ...(s.note ? { note: s.note } : {}),
  });

  if (!params.hasYouTubeKey || !params.youtubeApiKey.trim()) {
    return {
      candidates: seeds.map((s) => makeUnverified(s, 'YouTube API key unavailable')),
      hydratedCount: 0,
    };
  }

  try {
    const hydrate = params.hydrateFn ?? defaultHydrateExternalVideos;
    const subFetcher = params.subscribersFn ?? defaultHydrateChannelSubscribers;
    const hydratedVideos = await hydrate(
      seeds.map((s) => s.videoId),
      params.youtubeApiKey,
      params.signal,
    );
    const channelIds = hydratedVideos
      .map((v) => v.channelId)
      .filter((cid): cid is string => Boolean(cid));
    let subMap: Record<string, number> = {};
    if (channelIds.length > 0 && !params.signal?.aborted) {
      try {
        subMap = await subFetcher(channelIds, params.youtubeApiKey, params.signal);
      } catch (subErr) {
        if (subErr instanceof Error && subErr.name === 'AbortError') throw subErr;
      }
    }

    const byHydratedId = new Map(hydratedVideos.map((v) => [v.id, v]));
    const nowMs = Date.now();
    let hydratedCount = 0;

    const candidates: ExternalVideoCandidate[] = seeds.map((seed) => {
      const hv = byHydratedId.get(seed.videoId);
      if (!hv) {
        return makeUnverified(seed, 'Video not returned by YouTube Data API lookup');
      }
      hydratedCount += 1;
      const readStat = (label: string): number | null => {
        const entry = hv.stats.find((st) => st.label.toLowerCase() === label);
        if (!entry) return null;
        const n = parseCompactCountNumber(entry.count);
        return /^\d+$/.test(entry.count.trim()) || n > 0 ? n : null;
      };
      const views = readStat('views');
      const likes = readStat('likes');
      const comments = readStat('comments');
      const channelId = hv.channelId ?? null;
      const subscribers =
        channelId && typeof subMap[channelId] === 'number' && Number.isFinite(subMap[channelId])
          ? subMap[channelId]
          : null;
      const viewsPerSub =
        views !== null && subscribers !== null && subscribers > 0
          ? Math.round((views / subscribers) * 100) / 100
          : null;
      const pubMs = hv.date ? Date.parse(hv.date) : NaN;
      const viewsPerDay =
        views !== null && Number.isFinite(pubMs)
          ? Math.round((views / Math.max(1 / 24, (nowMs - pubMs) / 86_400_000)) * 10) / 10
          : null;

      return {
        videoId: seed.videoId,
        title: hv.title || seed.title,
        url: `https://www.youtube.com/watch?v=${seed.videoId}`,
        channel: hv.channel || seed.channel,
        channelId,
        views,
        likes,
        comments,
        subscribers,
        viewsPerSub,
        viewsPerDay,
        publishedAt: hv.date || null,
        duration: hv.duration || null,
        sourceEngine: 'gemini_web_discovery',
        ...(seed.discoverySourceUrl ? { discoverySourceUrl: seed.discoverySourceUrl } : {}),
        verifiedByYouTubeApi: true,
        ...(seed.note ? { note: seed.note } : {}),
      };
    });

    return { candidates, hydratedCount };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') throw err;
    const msg = apiProblem(err);
    return {
      candidates: seeds.map((s) => makeUnverified(s, msg)),
      hydratedCount: 0,
      warning: `هیدراته‌سازی ویدیوهای خارجی با خطای یوتیوب متوقف شد: ${msg}`,
    };
  }
}

export function evaluateResearchSufficiency(params: {
  snapshot: GeminiTabRawSnapshot;
  youtubeStatus: 'ok' | 'skipped' | 'failed' | 'empty';
  radarStatus: 'ok' | 'skipped' | 'failed' | 'empty';
  pythonStatus: 'ok' | 'skipped' | 'failed' | 'empty';
  channelStatus: 'ok' | 'skipped' | 'failed' | 'empty';
  hasParsedSynthesis: boolean;
  hasYouTubeKey: boolean;
  isAndroid: boolean;
  requireWebVerification: boolean;
  grounded: boolean;
  groundedSourcesCount: number;
  partialResult: boolean;
  errorKind?: string;
  stopReason: GeminiStopReason;
}): {
  sufficiencyMet: boolean;
  sufficiencyStatus: GeminiSufficiencyStatus;
  sufficiencyReason: string;
} {
  if (params.errorKind === 'quota_daily' || params.stopReason === 'quota_exhausted') {
    return {
      sufficiencyMet: false,
      sufficiencyStatus: 'quota_limited',
      sufficiencyReason: 'Gemini daily quota exhausted before full research completed.',
    };
  }
  const ytCount = params.snapshot.youtubeVideos.length;
  const radCount = params.snapshot.radarAnalysis?.candidates.length ?? 0;
  const pyRows = params.snapshot.pythonResponse?.rows ?? [];
  const pyCount = pyRows.length;
  const chCount = params.snapshot.channelAnalyses.length;

  // Deduplicate exact video IDs across engines purely for coverage counting.
  // Source records and per-engine metrics stay completely intact and unmerged.
  const uniqueVideoIds = new Set<string>();
  let fallbackUnkeyedCount = 0;
  for (const v of params.snapshot.youtubeVideos) {
    const id = v.id?.trim();
    if (id) uniqueVideoIds.add(id);
    else fallbackUnkeyedCount += 1;
  }
  for (const c of params.snapshot.radarAnalysis?.candidates ?? []) {
    const id = c.video?.id?.trim();
    if (id) uniqueVideoIds.add(id);
    else fallbackUnkeyedCount += 1;
  }
  for (const row of pyRows) {
    const rawId =
      typeof row['Video ID'] === 'string'
        ? row['Video ID']
        : typeof row.videoId === 'string'
          ? row.videoId
          : typeof row.id === 'string'
            ? row.id
            : '';
    const id = rawId.trim();
    if (id) uniqueVideoIds.add(id);
    else fallbackUnkeyedCount += 1;
  }
  const totalUniqueVideos = uniqueVideoIds.size + fallbackUnkeyedCount;

  const coreStatuses = [
    params.youtubeStatus,
    params.radarStatus,
    params.channelStatus,
    ...(params.isAndroid ? [params.pythonStatus] : []),
  ];
  const anyOkWithData =
    (params.youtubeStatus === 'ok' && ytCount > 0) ||
    (params.radarStatus === 'ok' && radCount > 0) ||
    (params.pythonStatus === 'ok' && pyCount > 0) ||
    (params.channelStatus === 'ok' && chCount > 0);
  const allCoreFailed = coreStatuses.length > 0 && coreStatuses.every((s) => s === 'failed');

  if (params.partialResult || (allCoreFailed && params.groundedSourcesCount === 0)) {
    return {
      sufficiencyMet: false,
      sufficiencyStatus: 'failed',
      sufficiencyReason: params.partialResult
        ? 'Live Gemini research halted early with an error; collected internal records preserved.'
        : 'All attempted internal engines failed and no grounded web sources were retrieved.',
    };
  }

  if (!params.hasYouTubeKey && params.groundedSourcesCount === 0 && !anyOkWithData) {
    return {
      sufficiencyMet: false,
      sufficiencyStatus: 'skipped',
      sufficiencyReason: 'YouTube Data API key is missing and no web grounding sources were retrieved.',
    };
  }

  const allCoreSkipped = coreStatuses.length > 0 && coreStatuses.every((s) => s === 'skipped');
  if (allCoreSkipped && params.groundedSourcesCount === 0) {
    return {
      sufficiencyMet: false,
      sufficiencyStatus: 'unavailable',
      sufficiencyReason: 'All internal research engines were skipped and no grounded sources were returned.',
    };
  }

  const enginesWithDataCount =
    (params.youtubeStatus === 'ok' && ytCount > 0 ? 1 : 0) +
    (params.radarStatus === 'ok' && radCount > 0 ? 1 : 0) +
    (params.isAndroid && params.pythonStatus === 'ok' && pyCount > 0 ? 1 : 0) +
    (params.channelStatus === 'ok' && chCount > 0 ? 1 : 0);

  const webRequirementMet =
    !params.requireWebVerification || (params.grounded && params.groundedSourcesCount > 0);

  const allRequiredEnginesComplete =
    params.youtubeStatus === 'ok' &&
    ytCount > 0 &&
    params.radarStatus === 'ok' &&
    radCount > 0 &&
    params.channelStatus === 'ok' &&
    chCount > 0 &&
    totalUniqueVideos >= 3 &&
    (!params.isAndroid || (params.pythonStatus === 'ok' && pyCount > 0));

  if (params.hasParsedSynthesis && allRequiredEnginesComplete && webRequirementMet) {
    return {
      sufficiencyMet: true,
      sufficiencyStatus: 'complete',
      sufficiencyReason: `All required engines returned real records (${totalUniqueVideos} unique videos across YT=${ytCount}, Radar=${radCount}${params.isAndroid ? `, Python=${pyCount}` : ''}; Channels=${chCount}) with ${params.groundedSourcesCount} grounded web source(s).`,
    };
  }

  // Mandatory Web Verification is a hard sufficiency gate: never mark 'sufficient' when
  // requireWebVerification === true and Grounding did not return verified web sources.
  if (
    params.hasParsedSynthesis &&
    enginesWithDataCount >= 2 &&
    totalUniqueVideos >= 5 &&
    webRequirementMet
  ) {
    return {
      sufficiencyMet: true,
      sufficiencyStatus: 'sufficient',
      sufficiencyReason: `Synthesis completed with ${enginesWithDataCount} active engine(s), ${totalUniqueVideos} unique videos, ${chCount} channel profile(s), and ${params.groundedSourcesCount} grounded web source(s).`,
    };
  }

  if (anyOkWithData || params.groundedSourcesCount > 0) {
    const missing: string[] = [];
    if (!params.hasParsedSynthesis) missing.push('structured synthesis');
    if (params.youtubeStatus !== 'ok' || ytCount === 0) missing.push(`YT(${params.youtubeStatus})`);
    if (params.radarStatus !== 'ok' || radCount === 0) missing.push(`Radar(${params.radarStatus})`);
    if (params.isAndroid && (params.pythonStatus !== 'ok' || pyCount === 0)) {
      missing.push(`Python(${params.pythonStatus})`);
    }
    if (params.channelStatus !== 'ok' || chCount === 0) {
      missing.push(`Channels(${params.channelStatus})`);
    }
    if (!webRequirementMet) missing.push('mandatory web grounding');
    return {
      sufficiencyMet: false,
      sufficiencyStatus: 'partially_sufficient',
      sufficiencyReason: `Partial research evidence collected (${totalUniqueVideos} unique videos, ${chCount} channel profile(s), ${params.groundedSourcesCount} web sources); gaps: ${missing.join(', ') || 'sample depth'}.`,
    };
  }

  return {
    sufficiencyMet: false,
    sufficiencyStatus: 'incomplete',
    sufficiencyReason: 'Engines completed without usable video records or grounded web sources.',
  };
}

interface ParsedStage2Plan {
  topicInterpretation: string;
  disambiguationRisk: string;
  rationaleFa: string;
  youtubeSearch: {
    query: string;
    order: 'relevance' | 'date' | 'viewCount' | 'rating';
    duration: 'any' | 'short' | 'medium' | 'long';
    days: number;
    count: number;
    language: 'en' | 'fa' | '';
    region: '' | 'US' | 'GB' | 'DE' | 'JP' | 'IR';
    definition?: 'any' | 'high';
    caption?: 'any' | 'closedCaption';
    eventType?: 'any' | 'live' | 'upcoming';
  };
  opportunityRadar: {
    query: string;
    order: 'relevance' | 'date' | 'viewCount';
    duration: 'any' | 'short' | 'medium' | 'long';
    days: number;
    count: number;
    language: 'en' | 'fa' | '';
    region: '' | 'US' | 'GB' | 'DE' | 'JP' | 'IR';
  };
  pythonScout: GeminiPythonScoutPlan;
  channelStrategy: 'discover_from_engines' | 'explicit';
  channelTargets: string[];
  videoIntelEnabled: boolean;
  videoIntelMaxVideos: number;
  webResearchQueries: string[];
}

function isAiSchedulerInstance(
  val: AiRequestScheduler | AiRequestSchedulerOptions | undefined,
): val is AiRequestScheduler {
  return Boolean(
    val && typeof val === 'object' && 'schedule' in val && typeof val.schedule === 'function',
  );
}

function isTransientEngineError(message: string): boolean {
  return /timeout|timed out|network|econnreset|enotfound|etimedout|502|503|504|temporar|transient|rate.?limit|429|fetch failed/i.test(
    message,
  );
}

function isGeminiErrorFailoverEligible(err: unknown): boolean {
  if (!(err instanceof GeminiApiError)) {
    return err instanceof Error && err.name !== 'AbortError';
  }
  switch (err.kind) {
    case 'function_calling_schema_error':
    case 'billing_restriction':
    case 'aborted':
    case 'no_key':
      return false;
    case 'bad_request':
      return !/function|declaration|tool|schema|unknown field|invalid property|invalid parameter|missing type/i.test(
        err.message,
      );
    default:
      return true;
  }
}

function computeMissingCategories(params: {
  hasYouTubeKey: boolean;
  isAndroid: boolean;
  requireWebVerification: boolean;
  youtubeStatus: 'ok' | 'skipped' | 'failed' | 'empty';
  radarStatus: 'ok' | 'skipped' | 'failed' | 'empty';
  pythonStatus: 'ok' | 'skipped' | 'failed' | 'empty';
  channelStatus: 'ok' | 'skipped' | 'failed' | 'empty';
  snapshot: GeminiTabRawSnapshot;
  groundedSourcesCount: number;
  hasParsedSynthesis: boolean;
}): string[] {
  const missing: string[] = [];
  if (params.hasYouTubeKey) {
    if (params.youtubeStatus !== 'ok' || params.snapshot.youtubeVideos.length === 0) {
      missing.push('youtubeSearch');
    }
    if (
      params.radarStatus !== 'ok' ||
      (params.snapshot.radarAnalysis?.candidates.length ?? 0) === 0
    ) {
      missing.push('opportunityRadar');
    }
    if (
      params.isAndroid &&
      (params.pythonStatus !== 'ok' || (params.snapshot.pythonResponse?.rows.length ?? 0) === 0)
    ) {
      missing.push('pythonScout');
    }
    if (params.channelStatus !== 'ok' || params.snapshot.channelAnalyses.length === 0) {
      missing.push('channelAnalyzer');
    }
  }
  if (params.requireWebVerification && params.groundedSourcesCount === 0) {
    missing.push('webResearch');
  }
  if (!params.hasParsedSynthesis) {
    missing.push('synthesis');
  }
  return missing;
}

function buildExecutionSourceTag(
  provider: AiProviderId,
  fallbackUsed: boolean,
): 'gemini' | 'groq' | 'fallback' {
  if (fallbackUsed) return 'fallback';
  return provider === 'groq' ? 'groq' : 'gemini';
}

function parseOrderYt(
  raw: unknown,
  fallback: ParsedStage2Plan['youtubeSearch']['order'],
): ParsedStage2Plan['youtubeSearch']['order'] {
  if (raw === 'relevance' || raw === 'date' || raw === 'viewCount' || raw === 'rating') return raw;
  return fallback;
}

function parseOrderRadar(
  raw: unknown,
  fallback: ParsedStage2Plan['opportunityRadar']['order'],
): ParsedStage2Plan['opportunityRadar']['order'] {
  if (raw === 'relevance' || raw === 'date' || raw === 'viewCount') return raw;
  return fallback;
}

function parseDurationVal(
  raw: unknown,
  fallback: 'any' | 'short' | 'medium' | 'long',
): 'any' | 'short' | 'medium' | 'long' {
  if (raw === 'any' || raw === 'short' || raw === 'medium' || raw === 'long') return raw;
  return fallback;
}

function parseLanguageVal(raw: unknown, fallback: 'en' | 'fa' | ''): 'en' | 'fa' | '' {
  if (raw === 'en' || raw === 'fa' || raw === '') return raw;
  return fallback;
}

function parseRegionVal(
  raw: unknown,
  fallback: '' | 'US' | 'GB' | 'DE' | 'JP' | 'IR',
): '' | 'US' | 'GB' | 'DE' | 'JP' | 'IR' {
  if (
    raw === '' ||
    raw === 'US' ||
    raw === 'GB' ||
    raw === 'DE' ||
    raw === 'JP' ||
    raw === 'IR'
  ) {
    return raw;
  }
  return fallback;
}

function parsePythonSinceVal(
  raw: unknown,
  fallback: GeminiPythonScoutPlan['since'],
): GeminiPythonScoutPlan['since'] {
  if (
    raw === 'any' ||
    raw === 'hour' ||
    raw === 'today' ||
    raw === 'week' ||
    raw === 'month' ||
    raw === 'year'
  ) {
    return raw;
  }
  return fallback;
}

function parsePythonSortVal(
  raw: unknown,
  fallback: GeminiPythonScoutPlan['sort'],
): GeminiPythonScoutPlan['sort'] {
  if (
    raw === 'breakout' ||
    raw === 'momentum' ||
    raw === 'views' ||
    raw === 'engagement' ||
    raw === 'likes' ||
    raw === 'recent'
  ) {
    return raw;
  }
  return fallback;
}

function parseStage2PlanFromJson(
  raw: Record<string, unknown> | null,
  defaults: ParsedStage2Plan,
): ParsedStage2Plan {
  if (!raw) return defaults;
  const legacyPlan = asRecord(raw.initialPlan);
  const ytObj = asRecord(raw.youtubeSearch);
  const radObj = asRecord(raw.opportunityRadar);
  const pyObj = asRecord(raw.pythonScout);
  const chObj = asRecord(raw.channelAnalyzer);
  const viObj = asRecord(raw.videoIntelligence);

  const ytQuery =
    safeStr(ytObj?.query).trim() ||
    safeStr(legacyPlan?.initialYoutubeQuery).trim() ||
    defaults.youtubeSearch.query;
  const radQuery =
    safeStr(radObj?.query).trim() ||
    safeStr(legacyPlan?.initialRadarQuery).trim() ||
    defaults.opportunityRadar.query;
  const pyTopic =
    safeStr(pyObj?.topic).trim() ||
    safeStr(legacyPlan?.initialPythonTopic).trim() ||
    defaults.pythonScout.topic;

  const ytDaysRaw = Number(ytObj?.days);
  const ytCountRaw = Number(ytObj?.count);
  const radDaysRaw = Number(radObj?.days);
  const radCountRaw = Number(radObj?.count);
  const pyMaxRaw = Number(pyObj?.maxResults);
  const viMaxRaw = Number(viObj?.maxVideos);

  const webQueries = dedupeStrings(
    [
      ...toStringList(raw.webResearchQueries, 6),
      ...toStringList(legacyPlan?.groundingQueriesPlanned, 6),
      ...defaults.webResearchQueries,
    ],
    5,
  );

  const chTargets = toStringList(chObj?.targets, 5)
    .map(sanitizeChannelTarget)
    .filter((t): t is string => Boolean(t));

  return {
    topicInterpretation:
      safeStr(raw.topicInterpretation ?? legacyPlan?.topicInterpretation).trim() ||
      defaults.topicInterpretation,
    disambiguationRisk:
      safeStr(raw.disambiguationRisk ?? legacyPlan?.disambiguationRisk).trim() ||
      defaults.disambiguationRisk,
    rationaleFa:
      safeStr(raw.rationaleFa ?? legacyPlan?.rationaleFa).trim() || defaults.rationaleFa,
    youtubeSearch: {
      query: ytQuery,
      order: parseOrderYt(ytObj?.order, defaults.youtubeSearch.order),
      duration: parseDurationVal(ytObj?.duration, defaults.youtubeSearch.duration),
      days:
        Number.isFinite(ytDaysRaw) && ytDaysRaw >= 0
          ? Math.min(730, Math.round(ytDaysRaw))
          : defaults.youtubeSearch.days,
      count:
        Number.isFinite(ytCountRaw) && ytCountRaw >= 1
          ? Math.min(50, Math.max(1, Math.round(ytCountRaw)))
          : defaults.youtubeSearch.count,
      language: parseLanguageVal(ytObj?.language, defaults.youtubeSearch.language),
      region: parseRegionVal(ytObj?.region, defaults.youtubeSearch.region),
      ...(ytObj?.definition === 'high' || ytObj?.definition === 'any'
        ? { definition: ytObj.definition }
        : {}),
      ...(ytObj?.caption === 'closedCaption' || ytObj?.caption === 'any'
        ? { caption: ytObj.caption }
        : {}),
      ...(ytObj?.eventType === 'live' ||
      ytObj?.eventType === 'upcoming' ||
      ytObj?.eventType === 'any'
        ? { eventType: ytObj.eventType }
        : {}),
    },
    opportunityRadar: {
      query: radQuery,
      order: parseOrderRadar(radObj?.order, defaults.opportunityRadar.order),
      duration: parseDurationVal(radObj?.duration, defaults.opportunityRadar.duration),
      days:
        Number.isFinite(radDaysRaw) && radDaysRaw >= 0
          ? Math.min(730, Math.round(radDaysRaw))
          : defaults.opportunityRadar.days,
      count:
        Number.isFinite(radCountRaw) && radCountRaw >= 1
          ? Math.min(50, Math.max(1, Math.round(radCountRaw)))
          : defaults.opportunityRadar.count,
      language: parseLanguageVal(radObj?.language, defaults.opportunityRadar.language),
      region: parseRegionVal(radObj?.region, defaults.opportunityRadar.region),
    },
    pythonScout: {
      enabled:
        typeof pyObj?.enabled === 'boolean' ? pyObj.enabled && defaults.pythonScout.enabled : defaults.pythonScout.enabled,
      topic: pyTopic,
      since: parsePythonSinceVal(pyObj?.since, defaults.pythonScout.since),
      length: parseDurationVal(pyObj?.length, defaults.pythonScout.length),
      sort: parsePythonSortVal(pyObj?.sort, defaults.pythonScout.sort),
      maxResults:
        Number.isFinite(pyMaxRaw) && pyMaxRaw >= 1
          ? Math.min(50, Math.max(1, Math.round(pyMaxRaw)))
          : defaults.pythonScout.maxResults,
    },
    channelStrategy:
      chObj?.strategy === 'explicit' && chTargets.length > 0 ? 'explicit' : 'discover_from_engines',
    channelTargets: chTargets,
    videoIntelEnabled: typeof viObj?.enabled === 'boolean' ? viObj.enabled : true,
    videoIntelMaxVideos:
      Number.isFinite(viMaxRaw) && viMaxRaw >= 0 ? Math.min(3, Math.round(viMaxRaw)) : 2,
    webResearchQueries: webQueries,
  };
}

export async function runGeminiOrchestratedResearch(
  input: GeminiResearchInput,
  options?: {
    signal?: AbortSignal;
    onProgress?: (progress: GeminiResearchProgress) => void;
    deps?: GeminiOrchestratorDeps;
    enableFunctionCalling?: boolean;
    maxHttpAttempts?: number;
    scheduler?: AiRequestScheduler | AiRequestSchedulerOptions;
  },
): Promise<GeminiResearchResult> {
  const topic = input.topic.trim();
  if (!topic) throw new Error('موضوع پروژه نمی‌تواند خالی باشد.');

  const geminiKey = input.geminiApiKey.trim();
  const groqKey = (input.groqApiKey ?? '').trim();
  const aiProviderMode: AiProviderMode = input.aiProviderMode ?? 'auto';
  const groqModel = (input.groqModel ?? GROQ_DEFAULT_MODEL).trim() || GROQ_DEFAULT_MODEL;

  if (aiProviderMode === 'gemini' && !geminiKey) {
    throw new Error('ابتدا کلید Gemini API را در بخش تنظیمات ذخیره کنید.');
  }
  if (aiProviderMode === 'groq' && !groqKey) {
    throw new Error('ابتدا کلید Groq API را در بخش تنظیمات ذخیره کنید.');
  }
  if (aiProviderMode === 'auto' && !geminiKey && !groqKey) {
    throw new Error('ابتدا کلید Gemini یا Groq API را در بخش تنظیمات ذخیره کنید.');
  }

  if (options?.signal?.aborted) {
    const abortErr = new Error('تحقیق هوشمند لغو شد.');
    abortErr.name = 'AbortError';
    throw abortErr;
  }

  let activeProvider: AiProviderId =
    aiProviderMode === 'groq' || (aiProviderMode === 'auto' && !geminiKey && Boolean(groqKey))
      ? 'groq'
      : 'gemini';

  const isAndroid = Boolean(input.isAndroid);
  const hasYouTubeKey = Boolean(input.youtubeApiKey?.trim());
  const ytKey = input.youtubeApiKey?.trim() ?? '';

  const combinedTopicText = [topic, input.manualBrief].filter(Boolean).join(' ');
  const resolvedPillar: ResolvedChannelPillarId =
    input.pillar === 'auto' ? detectChannelPillarDetailed(combinedTopicText).id : input.pillar;
  const resolvedNarrativeMode: ResolvedNarrativeModeId =
    input.narrativeMode === 'auto'
      ? detectNarrativeMode(combinedTopicText, resolvedPillar)
      : input.narrativeMode;
  const selectedCosyCodes = selectContextCosyVoiceCodes({
    tone: input.tone,
    pillar: resolvedPillar,
    narrativeMode: resolvedNarrativeMode,
    mode: input.mode === 'short' ? 'short' : 'long',
  });

  const disambiguatedQuery = buildDisambiguatedTopicQuery(topic);
  const explicitDays =
    typeof input.searchDays === 'number' &&
    Number.isFinite(input.searchDays) &&
    input.searchDays > 0
      ? Math.round(input.searchDays)
      : undefined;
  const hasExplicitDays = explicitDays !== undefined;
  const longLengthHint =
    input.targetLength === '8-10m' || input.targetLength === '12-15m' || input.targetLength === '18-25m'
      ? input.targetLength
      : undefined;
  const twoTrackFilters = resolveTwoTrackYouTubeFilters({
    mode: input.mode,
    lengthLabel: input.lengthLabel,
    longLength: longLengthHint,
    explicitDays,
    topic,
  });
  const preferredDuration: Options['duration'] = twoTrackFilters.duration;
  const hasExplicitDuration =
    (input.mode === 'short' || input.mode === 'long') && preferredDuration !== 'any';
  const hasExplicitLanguage = input.searchLanguage === 'en' || input.searchLanguage === 'fa';
  const searchLang: 'en' | 'fa' = hasExplicitLanguage && input.searchLanguage ? input.searchLanguage : 'en';
  const searchRegion: '' | 'US' | 'GB' | 'DE' | 'JP' | 'IR' = input.searchRegion ?? '';
  const searchDays = twoTrackFilters.ytDays;
  const radarDays = twoTrackFilters.radarDays;

  const ytOptions: Options = {
    order: 'relevance',
    duration: preferredDuration,
    days: searchDays,
    count: 30,
    language: searchLang,
    regionCode: searchRegion,
  };
  const radarOptions: Options = {
    order: 'viewCount',
    duration: preferredDuration,
    days: radarDays,
    count: 30,
    language: searchLang,
    regionCode: searchRegion,
  };
  const pythonSince: GeminiPythonScoutPlan['since'] = twoTrackFilters.pythonSince;
  const pythonPlan: GeminiPythonScoutPlan = {
    enabled: isAndroid && hasYouTubeKey,
    topic: disambiguatedQuery,
    since: pythonSince,
    length: preferredDuration,
    sort: 'breakout',
    maxResults: 30,
  };

  const hardConstraints = {
    ...(hasExplicitDuration ? { duration: preferredDuration, length: preferredDuration } : {}),
    ...(hasExplicitDays ? { maxDays: searchDays, since: pythonSince } : {}),
    ...(hasExplicitLanguage ? { language: searchLang } : {}),
    ...(searchRegion ? { regionCode: searchRegion } : {}),
  };

  const maxHttpAttempts = Math.max(
    3,
    Math.min(12, options?.maxHttpAttempts ?? DEFAULT_MAX_HTTP_ATTEMPTS_PER_RUN),
  );
  const rawMaxFollowUp = input.maxFollowUpCycles ?? input.maxRounds;
  const maxFollowUpCycles =
    typeof rawMaxFollowUp === 'number' && Number.isFinite(rawMaxFollowUp)
      ? Math.max(0, Math.min(5, Math.round(rawMaxFollowUp)))
      : DEFAULT_MAX_FOLLOW_UP_CYCLES;
  const maxStagesUi = Math.max(1, maxFollowUpCycles + 1);

  const warnings: string[] = [];
  const pushUniqueWarn = (msg: string) => {
    if (!warnings.includes(msg)) warnings.push(msg);
  };

  const stageHistory: ResearchStageHistoryEntry[] = [];
  const recordStage = (stage: GeminiResearchStage, note?: string) => {
    stageHistory.push({
      stage,
      provider: activeProvider,
      model: activeProvider === 'groq' ? groqModel : modelUsed || effectiveSelectedModel,
      at: Date.now(),
      ...(note ? { note } : {}),
    });
  };

  const callGemini = options?.deps?.callGemini ?? generateWithGemini;
  const callGroqStructured = options?.deps?.runGroqStructured ?? generateWithGroqStructured;
  const callGroqSearch = options?.deps?.runGroqBrowserSearch ?? runGroqBrowserSearch;
  const session = createGeminiSession({ maxHttpAttempts });
  let localCallCount = 0;
  let groqCallCount = 0;
  const trackedCallGemini: (opts: GeminiCallOptions) => Promise<GeminiCallResult> = (opts) => {
    localCallCount += 1;
    return callGemini(opts);
  };

  const fallbackHistory: GeminiFallbackEvent[] = [];
  const pushFallbackEvents = (events: GeminiFallbackEvent[]) => {
    for (const ev of events) {
      if (fallbackHistory.length >= 12) break;
      const exists = fallbackHistory.some(
        (e) => e.fromModel === ev.fromModel && e.toModel === ev.toModel && e.reason === ev.reason,
      );
      if (!exists) fallbackHistory.push(ev);
    }
  };

  let modelUsed = activeProvider === 'groq' ? groqModel : '';
  let effectiveDiscoveredModels: string[] = [...(input.discoveredModels ?? [])];
  let discoveredModelsUsed: string[] | undefined;
  let effectiveSelectedModel = input.selectedModel ?? 'auto';
  const discoverFn =
    options?.deps?.discoverModels ?? (options?.deps?.callGemini ? undefined : discoverGeminiModels);

  if (activeProvider === 'gemini' && effectiveDiscoveredModels.length === 0 && discoverFn) {
    try {
      const found = await discoverFn(geminiKey, { signal: options?.signal });
      if (found.length > 0) {
        effectiveDiscoveredModels = found;
        discoveredModelsUsed = found;
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') throw err;
    }
  }

  if (
    activeProvider === 'gemini' &&
    effectiveSelectedModel !== 'auto' &&
    effectiveDiscoveredModels.length > 0 &&
    !effectiveDiscoveredModels.includes(effectiveSelectedModel)
  ) {
    pushUniqueWarn(
      `مدل انتخابی (${effectiveSelectedModel}) روی این کلید فعال نبود؛ اجرا به‌صورت خودکار روی مدل‌های فعال انجام شد.`,
    );
    effectiveSelectedModel = 'auto';
  }

  const customRunYT = options?.deps?.runYouTubeSearch;
  const customRunRadar = options?.deps?.runRadarSearch;
  const customRunPy = options?.deps?.runPythonScout;
  const customRunChannel = options?.deps?.runChannelAudit;
  const customFetchIntel = options?.deps?.fetchVideoIntel;

  const collector = createEmptyToolSnapshotCollector();
  const toolBudget = createGeminiToolBudget({
    maxTotalExecutions: 20,
    maxPerTool: 5,
  });

  const toolCtx = {
    topic,
    manualBrief: input.manualBrief,
    selectedAngle: input.selectedAngle,
    youtubeApiKey: ytKey,
    geminiApiKey: geminiKey || groqKey,
    isAndroid,
    hardConstraints,
    signal: options?.signal,
    snapshot: collector,
    budget: toolBudget,
    runYouTubeSearch: async (query: string, opts: Options, key: string, signal?: AbortSignal) => {
      if (customRunYT) return customRunYT(query, opts, key, signal);
      const res = await defaultRunYouTubeSearch(query, opts, key, signal);
      return res.items;
    },
    runYouTubeSearchWithMeta: async (
      query: string,
      opts: Options,
      key: string,
      signal?: AbortSignal,
    ) => {
      if (customRunYT) {
        const items = await customRunYT(query, opts, key, signal);
        return { data: items, fromCache: false, retrievedAt: new Date().toISOString() };
      }
      const res = await defaultRunYouTubeSearch(query, opts, key, signal);
      return { data: res.items, fromCache: res.fromCache, retrievedAt: res.retrievedAt };
    },
    runRadarSearch: async (query: string, opts: Options, key: string, signal?: AbortSignal) => {
      if (customRunRadar) return customRunRadar(query, opts, key, signal);
      const res = await defaultRunRadarSearch(query, opts, key, signal);
      return res.analysis;
    },
    runRadarSearchWithMeta: async (
      query: string,
      opts: Options,
      key: string,
      signal?: AbortSignal,
    ) => {
      if (customRunRadar) {
        const analysis = await customRunRadar(query, opts, key, signal);
        return { data: analysis, fromCache: false, retrievedAt: new Date().toISOString() };
      }
      const res = await defaultRunRadarSearch(query, opts, key, signal);
      return { data: res.analysis, fromCache: res.fromCache, retrievedAt: res.retrievedAt };
    },
    runChannelAudit: async (target: string, key: string, signal?: AbortSignal) => {
      if (customRunChannel) return customRunChannel(target, key, signal);
      const res = await defaultRunChannelAudit(target, key, signal);
      return res.analysis;
    },
    runChannelAuditWithMeta: async (target: string, key: string, signal?: AbortSignal) => {
      if (customRunChannel) {
        const analysis = await customRunChannel(target, key, signal);
        return { data: analysis, fromCache: false, retrievedAt: new Date().toISOString() };
      }
      const res = await defaultRunChannelAudit(target, key, signal);
      return { data: res.analysis, fromCache: res.fromCache, retrievedAt: res.retrievedAt };
    },
    runPythonScout: async (plan: GeminiPythonScoutPlan, key: string, signal?: AbortSignal) => {
      if (customRunPy) return customRunPy(plan, key, signal);
      const res = await defaultRunPythonScout(plan, key, signal);
      return res.response;
    },
    runPythonScoutWithMeta: async (
      plan: GeminiPythonScoutPlan,
      key: string,
      signal?: AbortSignal,
    ) => {
      if (customRunPy) {
        const response = await customRunPy(plan, key, signal);
        return { data: response, fromCache: false, retrievedAt: new Date().toISOString() };
      }
      const res = await defaultRunPythonScout(plan, key, signal);
      return { data: res.response, fromCache: res.fromCache, retrievedAt: res.retrievedAt };
    },
    fetchVideoIntel: async (
      video: Pick<Video, 'id' | 'description'>,
      opts?: { signal?: AbortSignal; apiKey?: string },
    ): Promise<VideoTranscriptBundle> => {
      if (customFetchIntel) return customFetchIntel(video, opts);
      const isAutomatedTest =
        typeof process !== 'undefined' &&
        (process.env?.NODE_ENV === 'test' || Boolean(process.env?.NODE_TEST_CONTEXT));
      if (isAutomatedTest && (customRunYT || customRunRadar)) {
        return {
          videoId: video.id,
          openingHook: '',
          excerpt: '',
          wordCount: 0,
          chapters: [],
          topComments: [],
          captionsError: 'no-captions',
          fetchedAt: Date.now(),
        };
      }
      return defaultFetchVideoIntel(video, opts);
    },
  };

  let currentRoundProgress = 1;
  let currentPctProgress = 8;
  let failoverEvent: AiFailoverEvent | undefined;
  let schedulerWaitObserved = false;

  const schedulerOptions: AiRequestSchedulerOptions | undefined =
    options?.scheduler && !isAiSchedulerInstance(options.scheduler)
      ? options.scheduler
      : undefined;

  const scheduler: AiRequestScheduler = isAiSchedulerInstance(options?.scheduler)
    ? options.scheduler
    : createAiRequestScheduler({
        ...schedulerOptions,
        onWaitStart: (info) => {
          schedulerWaitObserved = true;
          recordStage('scheduler_wait', `${info.provider}:${info.stage}`);
          schedulerOptions?.onWaitStart?.(info);
        },
        onWaitTick: (info) => {
          schedulerOptions?.onWaitTick?.(info);
          options?.onProgress?.({
            stage: 'scheduler_wait',
            round: currentRoundProgress,
            maxRounds: maxStagesUi,
            messageFa: `صبر زمان‌بند هوشمند (${info.remainingSec} ثانیه تا درخواست بعدی ${info.provider === 'groq' ? 'Groq' : 'Gemini'})…`,
            progressPct: currentPctProgress,
            activeProvider: info.provider,
            activeModel: info.provider === 'groq' ? groqModel : modelUsed || undefined,
            schedulerWaitRemainingSec: info.remainingSec,
            failoverActive: Boolean(failoverEvent),
          });
        },
      });

  const tokenBudgetCalls: AiTokenBudgetCallEntry[] = [];
  const pushTokenBudget = (entry: AiTokenBudgetCallEntry) => {
    tokenBudgetCalls.push(entry);
  };

  const triggerFailoverToGroq = (stage: GeminiResearchStage, err: unknown): boolean => {
    if (aiProviderMode !== 'auto' || activeProvider !== 'gemini' || !groqKey || failoverEvent) {
      return false;
    }
    if (!isGeminiErrorFailoverEligible(err)) return false;

    const kind = err instanceof GeminiApiError ? err.kind : 'unknown';
    const message = err instanceof Error ? err.message : 'Gemini request failed';
    failoverEvent = {
      fromProvider: 'gemini',
      toProvider: 'groq',
      stage,
      reason: message,
      errorKind: kind,
      at: Date.now(),
    };
    activeProvider = 'groq';
    modelUsed = groqModel;
    pushUniqueWarn(
      `سرویس Gemini در مرحله ${stage} متوقف شد (${kind}: ${message})؛ ادامه پژوهش به‌صورت خودکار به Groq (${groqModel}) منتقل شد و داده‌های محلی جمع‌آوری‌شده حفظ شدند.`,
    );
    return true;
  };

  const scheduleAiCall = async <T>(
    stage: GeminiResearchStage,
    fn: (provider: AiProviderId) => Promise<T>,
    budgetMeta?: { estimatedInputTokens?: number; completionBudgetTokens?: number; model?: string },
  ): Promise<T> => {
    if (isAiSchedulerInstance(options?.scheduler) && scheduler.getRemainingWaitMs(activeProvider) > 0) {
      recordStage('scheduler_wait', `${activeProvider}:${stage}`);
    }
    return scheduler.schedule(
      {
        provider: activeProvider,
        stage,
        model: budgetMeta?.model ?? (activeProvider === 'groq' ? groqModel : modelUsed || effectiveSelectedModel),
        estimatedInputTokens: budgetMeta?.estimatedInputTokens,
        completionBudgetTokens: budgetMeta?.completionBudgetTokens,
      },
      () => fn(activeProvider),
      options?.signal,
    );
  };

  const failureDomains = new Set<
    'planning' | 'engine' | 'web_retrieval' | 'synthesis' | 'insufficient_evidence' | 'fatal'
  >();
  let channelExtractionNote: string | undefined;
  let webVerificationMetadataStatus: GeminiResearchResult['webVerificationMetadataStatus'] =
    'ungrounded';
  let groqCharsPerToken = 3.5;

  // ── STAGE 1: PREPARE CONTEXT (IMMUTABLE SNAPSHOT) ──
  recordStage('prepare_context', RESEARCH_DIRECTOR_PROMPT_TEMPLATE_VERSION);
  options?.onProgress?.({
    stage: 'prepare_context',
    round: 1,
    maxRounds: maxStagesUi,
    messageFa: 'آماده‌سازی کانتکست هویت کانال و تنظیمات ثابت پژوهش…',
    progressPct: 8,
    activeProvider,
    activeModel: activeProvider === 'groq' ? groqModel : modelUsed || undefined,
  });

  const baseCommonContext: ResearchDirectorCommonContextInput = {
    topic,
    manualBrief: input.manualBrief,
    selectedAngle: input.selectedAngle,
    customFocus: input.customFocus,
    mode: input.mode,
    workflow: input.workflow,
    tone: input.tone,
    lengthLabel: input.lengthLabel,
    longLength: longLengthHint,
    audienceDepth: input.audienceDepth,
    pillar: resolvedPillar,
    narrativeMode: resolvedNarrativeMode,
    productionLevel: input.productionLevel,
    voiceCard: input.voiceCard,
    searchLanguage: input.searchLanguage,
    searchRegion: input.searchRegion,
    searchDays: explicitDays,
    isAndroid,
    hasYouTubeApiKey: hasYouTubeKey,
    requireWebVerification: input.requireWebVerification !== false,
    provider: activeProvider,
  };

  const defaultExternalQueries = buildDefaultSearchQueries(topic, disambiguatedQuery);
  const defaultStage2Plan: ParsedStage2Plan = {
    topicInterpretation: `Space-science investigation on "${topic}"`,
    disambiguationRisk: 'General entertainment, music, gaming, or brand homonyms',
    rationaleFa: 'برنامه‌ریزی استراتژیک بر پایه کوئری علمی ابهام‌زدایی‌شده برای ۴ موتور داخلی.',
    youtubeSearch: {
      query: disambiguatedQuery,
      order: 'relevance',
      duration: preferredDuration,
      days: searchDays,
      count: 30,
      language: searchLang,
      region: searchRegion,
    },
    opportunityRadar: {
      query: disambiguatedQuery,
      order: 'viewCount',
      duration: preferredDuration,
      days: radarDays,
      count: 30,
      language: searchLang,
      region: searchRegion,
    },
    pythonScout: { ...pythonPlan },
    channelStrategy: 'discover_from_engines',
    channelTargets: [],
    videoIntelEnabled: true,
    videoIntelMaxVideos: 3,
    webResearchQueries: defaultExternalQueries,
  };

  let stage2Plan: ParsedStage2Plan = { ...defaultStage2Plan };
  let initialPlan: GeminiInitialResearchPlan = {
    topicInterpretation: stage2Plan.topicInterpretation,
    disambiguationRisk: stage2Plan.disambiguationRisk,
    initialYoutubeQuery: stage2Plan.youtubeSearch.query,
    initialRadarQuery: stage2Plan.opportunityRadar.query,
    initialPythonTopic: isAndroid ? stage2Plan.pythonScout.topic : null,
    expectedChannelTypes: ['Space-science documentary explainers', 'Astrophysics channels'],
    groundingQueriesPlanned: stage2Plan.webResearchQueries,
    sufficiencyTarget:
      'Cover 4 internal engines + 1-3 authority channels + primary scientific sources',
  };

  let orchestrationMode: 'function_calling' | 'json_fallback' =
    options?.enableFunctionCalling === false ? 'json_fallback' : 'function_calling';
  let stopReason: GeminiStopReason = 'completed';
  let followUpCyclesCompleted = 0;
  let roundsCompleted = 1;
  let sufficiencyMet = false;

  let grounded = false;
  let groundingWarning: string | undefined;
  let liveResearchStatus: GeminiLiveResearchStatus = 'ungrounded';
  let partialResult = false;
  let errorKind: string | undefined;
  let errorMessage: string | undefined;

  const allGroundedSources: GroundedSource[] = [];
  const allSearchQueries: string[] = [];
  const seenSourceUrls = new Set<string>();
  const pushGroundedSources = (sources: readonly GroundedSource[]) => {
    for (const s of sources) {
      const canonical = canonicalizeVerificationUrl(s.url);
      if (!canonical || seenSourceUrls.has(canonical)) continue;
      seenSourceUrls.add(canonical);
      allGroundedSources.push(s);
    }
  };

  const synthesisState: { parsed: Record<string, unknown> | null } = { parsed: null };
  let groundingBriefText = '';
  let callSucceeded = false;
  let fallbackUsed = false;
  let fallbackReason: string | undefined;
  let functionCallingOutcome: GeminiResearchResult['functionCallingOutcome'];
  let projectBillingBlocked = false;
  let logicalGeminiTurns = 0;
  let haltEnginesDueToFatalError = false;

  const executeStructuredDirectorPass = async (params: {
    stage: GeminiResearchStage;
    buildPrompt: (provider: AiProviderId) => {
      systemInstruction: string;
      userPrompt: string;
      compacted?: boolean;
    };
    schemaName: string;
    jsonSchema: Record<string, unknown>;
    maxOutputTokens: number;
    taskTier?: 'light' | 'balanced' | 'strong';
  }): Promise<{
    parsed: Record<string, unknown> | null;
    rawText: string;
    model: string;
  }> => {
    const runWithProvider = async (provider: AiProviderId) => {
      const built = params.buildPrompt(provider);
      const promptChars = built.systemInstruction.length + built.userPrompt.length;
      const estimatedPromptTokens = estimateTokenCount(
        `${built.systemInstruction}\n${built.userPrompt}`,
        provider === 'groq' ? groqCharsPerToken : 3.5,
      );

      if (provider === 'groq') {
        const stageCap =
          params.stage === 'planning_request'
            ? GROQ_STAGE_BUDGETS.planning_request.maxCompletionTokens
            : params.stage === 'curation_synthesis'
              ? GROQ_STAGE_BUDGETS.curation_synthesis.maxCompletionTokens
              : GROQ_STAGE_BUDGETS.sufficiency_gate.maxCompletionTokens;
        const groqMaxOut = Math.min(params.maxOutputTokens, stageCap);
        const groqBudget = scheduler.getRemainingGroqTokenBudget();
        groqCallCount += 1;
        try {
          const gRes = await callGroqStructured({
            apiKey: groqKey,
            model: groqModel,
            systemInstruction: built.systemInstruction,
            prompt: built.userPrompt,
            schemaName: params.schemaName,
            jsonSchema: params.jsonSchema,
            reasoningEffort: 'low',
            maxCompletionTokens: groqMaxOut,
            tpmLimitTokens: groqBudget.limitTokens,
            onBeforeRetry: () => {
              groqCallCount += 1;
            },
            signal: options?.signal,
          });
          callSucceeded = true;
          modelUsed = gRes.model || groqModel;
          if (gRes.rateLimit) {
            scheduler.recordRateLimit('groq', { ...gRes.rateLimit, model: modelUsed });
            options?.deps?.onGroqRateLimit?.(gRes.rateLimit);
          }
          if (gRes.usage) {
            scheduler.recordUsage('groq', { ...gRes.usage, model: modelUsed }, params.stage);
            groqCharsPerToken = calibrateTokenEstimate(
              promptChars,
              gRes.usage.promptTokens,
              groqCharsPerToken,
            );
          }
          pushTokenBudget({
            stage: params.stage,
            provider: 'groq',
            model: modelUsed,
            promptChars,
            estimatedPromptTokens: gRes.estimatedPromptTokens || estimatedPromptTokens,
            estimatedCompletionTokens: groqMaxOut,
            actualPromptTokens: gRes.usage?.promptTokens,
            actualCompletionTokens: gRes.usage?.completionTokens,
            budgetCeilingTokens: groqBudget.limitTokens,
            compacted: Boolean(built.compacted),
            timestamp: new Date().toISOString(),
          });
          return {
            parsed: gRes.parsedJson,
            rawText: gRes.text,
            model: modelUsed,
          };
        } catch (groqErr) {
          if (groqErr instanceof GroqApiError) {
            scheduler.recordRateLimit('groq', {
              ...groqErr.rateLimit,
              retryAfterMs: groqErr.retryDelayMs,
              errorKind: groqErr.kind,
              model: groqModel,
            });
            if (groqErr.rateLimit) options?.deps?.onGroqRateLimit?.(groqErr.rateLimit);
            pushTokenBudget({
              stage: params.stage,
              provider: 'groq',
              model: groqModel,
              promptChars,
              estimatedPromptTokens,
              estimatedCompletionTokens: groqMaxOut,
              budgetCeilingTokens: groqBudget.limitTokens,
              compacted: Boolean(built.compacted),
              errorKind: groqErr.kind,
              timestamp: new Date().toISOString(),
            });
          }
          throw groqErr;
        }
      }

      logicalGeminiTurns += 1;
      try {
        const res = await trackedCallGemini({
          apiKey: geminiKey,
          systemInstruction: built.systemInstruction,
          prompt: built.userPrompt,
          selectedModel: effectiveSelectedModel,
          discoveredModels: effectiveDiscoveredModels,
          enableGoogleSearch: false,
          jsonMode: true,
          thinkingMode: 'low',
          taskTier: params.taskTier === 'strong' ? 'balanced' : (params.taskTier ?? 'balanced'),
          maxOutputTokens: params.maxOutputTokens,
          session,
          signal: options?.signal,
          onModelAttempt: (m) => {
            modelUsed = m;
          },
        });
        callSucceeded = true;
        modelUsed = res.model || modelUsed;
        pushFallbackEvents(res.fallbackHistory);
        pushTokenBudget({
          stage: params.stage,
          provider: 'gemini',
          model: modelUsed || effectiveSelectedModel,
          promptChars,
          estimatedPromptTokens,
          estimatedCompletionTokens: params.maxOutputTokens,
          compacted: Boolean(built.compacted),
          timestamp: new Date().toISOString(),
        });
        return {
          parsed: asRecord(extractJsonFromGeminiText(res.text)),
          rawText: res.text,
          model: modelUsed,
        };
      } catch (gemErr) {
        if (gemErr instanceof GeminiApiError && gemErr.retryDelayMs) {
          scheduler.recordRateLimit('gemini', {
            retryAfterMs: gemErr.retryDelayMs,
            errorKind: gemErr.kind,
            model: gemErr.model,
          });
        }
        throw gemErr;
      }
    };

    const previewBuilt = params.buildPrompt(activeProvider);
    const previewInputTokens = estimateTokenCount(
      `${previewBuilt.systemInstruction}\n${previewBuilt.userPrompt}`,
      activeProvider === 'groq' ? groqCharsPerToken : 3.5,
    );
    const previewCompTokens =
      activeProvider === 'groq'
        ? Math.min(
            params.maxOutputTokens,
            params.stage === 'planning_request'
              ? GROQ_STAGE_BUDGETS.planning_request.maxCompletionTokens
              : params.stage === 'curation_synthesis'
                ? GROQ_STAGE_BUDGETS.curation_synthesis.maxCompletionTokens
                : GROQ_STAGE_BUDGETS.sufficiency_gate.maxCompletionTokens,
          )
        : params.maxOutputTokens;

    try {
      return await scheduleAiCall(params.stage, (provider) => runWithProvider(provider), {
        estimatedInputTokens: previewInputTokens,
        completionBudgetTokens: previewCompTokens,
      });
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') throw err;
      if (triggerFailoverToGroq(params.stage, err)) {
        const groqBuilt = params.buildPrompt('groq');
        return await scheduleAiCall('planning_request' === params.stage ? 'planning_request' : params.stage, (provider) => runWithProvider(provider), {
          estimatedInputTokens: estimateTokenCount(`${groqBuilt.systemInstruction}\n${groqBuilt.userPrompt}`, groqCharsPerToken),
          completionBudgetTokens: GROQ_STAGE_BUDGETS.curation_synthesis.maxCompletionTokens,
          model: groqModel,
        });
      }
      throw err;
    }
  };

  const executeWebResearchPass = async (
    plannedQueries: readonly string[],
  ): Promise<number> => {
    const beforeCount = allGroundedSources.length;
    const runSearchWithProvider = async (provider: AiProviderId): Promise<number> => {
      const built = buildStage5WebSearchPrompt({
        topic,
        plannedQueries,
        existingUrls: allGroundedSources.map((s) => s.url),
      });
      const promptChars = built.systemInstruction.length + built.userPrompt.length;
      const estimatedPromptTokens = estimateTokenCount(
        `${built.systemInstruction}\n${built.userPrompt}`,
        provider === 'groq' ? groqCharsPerToken : 3.5,
      );

      if (provider === 'groq') {
        const groqBudget = scheduler.getRemainingGroqTokenBudget();
        const groqSearchMaxOut = GROQ_STAGE_BUDGETS.web_research.maxCompletionTokens;
        groqCallCount += 1;
        try {
          const gSearch = await callGroqSearch({
            apiKey: groqKey,
            model: groqModel,
            systemInstruction: built.systemInstruction,
            prompt: built.userPrompt,
            reasoningEffort: 'low',
            maxCompletionTokens: groqSearchMaxOut,
            requireSearchTool: input.requireWebVerification !== false,
            tpmLimitTokens: groqBudget.limitTokens,
            onBeforeAttempt: () => {
              groqCallCount += 1;
            },
            signal: options?.signal,
          });
          callSucceeded = true;
          modelUsed = gSearch.model || groqModel;
          if (gSearch.rateLimit) {
            scheduler.recordRateLimit('groq', { ...gSearch.rateLimit, model: modelUsed });
            options?.deps?.onGroqRateLimit?.(gSearch.rateLimit);
          }
          if (gSearch.usage) {
            scheduler.recordUsage('groq', { ...gSearch.usage, model: modelUsed }, 'web_research');
            groqCharsPerToken = calibrateTokenEstimate(
              promptChars,
              gSearch.usage.promptTokens,
              groqCharsPerToken,
            );
          }
          if (gSearch.groundedSources.length > 0) {
            grounded = true;
            webVerificationMetadataStatus = 'verified_retrieval_metadata';
          }
          pushGroundedSources(gSearch.groundedSources);
          allSearchQueries.push(...gSearch.searchQueries);
          if (gSearch.text) groundingBriefText += `\n${gSearch.text}`;
          pushTokenBudget({
            stage: 'web_research',
            provider: 'groq',
            model: modelUsed,
            promptChars,
            estimatedPromptTokens: gSearch.estimatedPromptTokens || estimatedPromptTokens,
            estimatedCompletionTokens: groqSearchMaxOut,
            actualPromptTokens: gSearch.usage?.promptTokens,
            actualCompletionTokens: gSearch.usage?.completionTokens,
            budgetCeilingTokens: groqBudget.limitTokens,
            compacted: false,
            timestamp: new Date().toISOString(),
          });
          return allGroundedSources.length - beforeCount;
        } catch (groqErr) {
          if (groqErr instanceof GroqApiError) {
            scheduler.recordRateLimit('groq', {
              ...groqErr.rateLimit,
              retryAfterMs: groqErr.retryDelayMs,
              errorKind: groqErr.kind,
              model: groqModel,
            });
            if (groqErr.rateLimit) options?.deps?.onGroqRateLimit?.(groqErr.rateLimit);
          }
          throw groqErr;
        }
      }

      logicalGeminiTurns += 1;
      const groundRes = await trackedCallGemini({
        apiKey: geminiKey,
        systemInstruction: built.systemInstruction,
        prompt: built.userPrompt,
        selectedModel: effectiveSelectedModel,
        discoveredModels: effectiveDiscoveredModels,
        enableGoogleSearch: true,
        jsonMode: false,
        thinkingMode: 'low',
        taskTier: 'balanced',
        maxOutputTokens: 4096,
        session,
        signal: options?.signal,
        onModelAttempt: (m) => {
          modelUsed = m;
        },
      });
      callSucceeded = true;
      modelUsed = groundRes.model || modelUsed;
      const enrichedSources: GroundedSource[] = groundRes.groundedSources.map((s) => {
        let domain = s.domain;
        if (!domain) {
          try {
            domain = new URL(s.url).hostname.replace(/^www\./i, '').toLowerCase();
          } catch {
            domain = undefined;
          }
        }
        return {
          ...s,
          domain,
          retrievedAt: s.retrievedAt ?? new Date().toISOString(),
          verificationStatus: s.verificationStatus ?? 'verified_retrieval_metadata',
          provider: 'gemini' as const,
        };
      });
      if (groundRes.grounded && enrichedSources.length > 0) {
        grounded = true;
        webVerificationMetadataStatus = 'verified_retrieval_metadata';
      }
      if (groundRes.groundingWarning) groundingWarning = groundRes.groundingWarning;
      pushFallbackEvents(groundRes.fallbackHistory);
      pushGroundedSources(enrichedSources);
      allSearchQueries.push(...groundRes.searchQueries);
      if (groundRes.text) groundingBriefText += `\n${groundRes.text}`;
      pushTokenBudget({
        stage: 'web_research',
        provider: 'gemini',
        model: modelUsed || effectiveSelectedModel,
        promptChars,
        estimatedPromptTokens,
        estimatedCompletionTokens: 4096,
        compacted: false,
        timestamp: new Date().toISOString(),
      });
      return allGroundedSources.length - beforeCount;
    };

    try {
      return await scheduleAiCall(
        'web_research',
        (provider) => runSearchWithProvider(provider),
        {
          completionBudgetTokens:
            activeProvider === 'groq' ? GROQ_STAGE_BUDGETS.web_research.maxCompletionTokens : 4096,
        },
      );
    } catch (groundErr: unknown) {
      if (groundErr instanceof Error && groundErr.name === 'AbortError') throw groundErr;
      if (
        groundErr instanceof GeminiApiError &&
        groundErr.kind === 'billing_restriction' &&
        session.groundingBillingBlocked
      ) {
        groundingWarning =
          'محدودیت صورتحساب (Billing) فقط روی Google Search Grounding فعال بود؛ جستجوی زنده مسدود شد و تلفیق ساختاریافته ادامه می‌یابد.';
        pushUniqueWarn(groundingWarning);
        return 0;
      }
      if (triggerFailoverToGroq('web_research', groundErr)) {
        return await scheduleAiCall('web_research', (provider) => runSearchWithProvider(provider));
      }
      if (groundErr instanceof GeminiApiError && groundErr.kind === 'billing_restriction') {
        projectBillingBlocked = true;
        partialResult = true;
        liveResearchStatus = 'failed';
        stopReason = 'billing_restricted';
        errorKind = 'billing_restriction';
        errorMessage = groundErr.message;
        pushUniqueWarn(
          `محدودیت صورتحساب (Billing) در سطح پروژه Gemini API فعال است (${errorMessage})؛ داده‌های جمع‌آوری‌شده حفظ شدند.`,
        );
        return 0;
      }
      if (groundErr instanceof GeminiApiError && groundErr.kind === 'budget_exhausted') {
        stopReason = 'http_budget_reserved';
        return 0;
      }
      pushUniqueWarn(
        `تحقیق زنده وب متوقف شد (${groundErr instanceof Error ? groundErr.message : String(groundErr)})؛ داده‌های موتورهای داخلی حفظ شدند.`,
      );
      return 0;
    }
  };

  // ── STAGE 2: FIRST STATELESS AI PLANNING REQUEST ──
  if (orchestrationMode === 'function_calling') {
    currentRoundProgress = 1;
    currentPctProgress = 16;
    recordStage('planning_request');
    options?.onProgress?.({
      stage: 'planning_request',
      round: 1,
      maxRounds: maxStagesUi,
      messageFa: `برنامه‌ریزی استراتژیک کوئری‌ها توسط ${activeProvider === 'groq' ? 'Groq' : 'Gemini'} Director…`,
      progressPct: 16,
      activeProvider,
      activeModel: activeProvider === 'groq' ? groqModel : modelUsed || undefined,
      failoverActive: Boolean(failoverEvent),
    });

    try {
      const planRes = await executeStructuredDirectorPass({
        stage: 'planning_request',
        buildPrompt: (provider) => buildStage2InitialPlanningPrompt({ ...baseCommonContext, provider }),
        schemaName: 'stage2_research_plan',
        jsonSchema: STAGE2_PLAN_JSON_SCHEMA,
        maxOutputTokens: 2048,
        taskTier: 'balanced',
      });

      stage2Plan = parseStage2PlanFromJson(planRes.parsed, defaultStage2Plan);
      // Independently validate & disambiguate model-generated queries and check year-vs-days contradictions
      const ytCheck = validateAndDisambiguateQuery({
        query: stage2Plan.youtubeSearch.query,
        topic,
        days: stage2Plan.youtubeSearch.days,
      });
      if (ytCheck.adjusted) {
        stage2Plan.youtubeSearch.query = ytCheck.query;
        if (ytCheck.yearContradictionFixed && ytCheck.suggestedDays !== undefined) {
          stage2Plan.youtubeSearch.days = ytCheck.suggestedDays;
        }
      }
      const radCheck = validateAndDisambiguateQuery({
        query: stage2Plan.opportunityRadar.query,
        topic,
        days: stage2Plan.opportunityRadar.days,
      });
      if (radCheck.adjusted) {
        stage2Plan.opportunityRadar.query = radCheck.query;
        if (radCheck.yearContradictionFixed && radCheck.suggestedDays !== undefined) {
          stage2Plan.opportunityRadar.days = radCheck.suggestedDays;
        }
      }
      const pyCheck = validateAndDisambiguateQuery({
        query: stage2Plan.pythonScout.topic,
        topic,
      });
      if (pyCheck.adjusted) {
        stage2Plan.pythonScout.topic = pyCheck.query;
      }
      initialPlan = {
        topicInterpretation: stage2Plan.topicInterpretation,
        disambiguationRisk: stage2Plan.disambiguationRisk,
        initialYoutubeQuery: stage2Plan.youtubeSearch.query,
        initialRadarQuery: stage2Plan.opportunityRadar.query,
        initialPythonTopic: isAndroid ? stage2Plan.pythonScout.topic : null,
        expectedChannelTypes: ['Space-science documentary explainers', 'Astrophysics channels'],
        groundingQueriesPlanned: stage2Plan.webResearchQueries,
        sufficiencyTarget:
          'Cover 4 internal engines + 1-3 authority channels + primary scientific sources',
        rationaleFa: stage2Plan.rationaleFa,
      };
      functionCallingOutcome = fallbackHistory.length > 0 ? 'model_switched' : 'gemini_directed';
    } catch (planErr: unknown) {
      if (planErr instanceof Error && planErr.name === 'AbortError') throw planErr;

      if (planErr instanceof GeminiApiError && planErr.kind === 'no_key') {
        throw planErr;
      }

      if (
        planErr instanceof GeminiApiError &&
        planErr.kind === 'function_calling_schema_error'
      ) {
        partialResult = true;
        haltEnginesDueToFatalError = true;
        liveResearchStatus = 'failed';
        stopReason = 'unsupported_fallback';
        functionCallingOutcome = 'gemini_failed';
        errorKind = 'function_calling_schema_error';
        errorMessage = planErr.message;
        pushUniqueWarn(
          `خطای اسکیما در تعریف ابزار/پرامت (خطای داخلی برنامه، نه Billing و نه عدم پشتیبانی مدل): ${errorMessage}. هیچ موتور داخلی یا مدل جایگزینی اجرا نشد.`,
        );
      } else if (planErr instanceof GeminiApiError && planErr.kind === 'billing_restriction') {
        projectBillingBlocked = true;
        partialResult = true;
        haltEnginesDueToFatalError = true;
        liveResearchStatus = 'failed';
        stopReason = 'billing_restricted';
        functionCallingOutcome = 'gemini_failed';
        errorKind = 'billing_restriction';
        errorMessage = planErr.message;
        pushUniqueWarn(
          `محدودیت صورتحساب (Billing) در سطح پروژه Gemini API فعال است (${errorMessage})؛ پردازش متوقف شد.`,
        );
      } else if (
        planErr instanceof GeminiApiError &&
        planErr.kind === 'function_calling_unsupported'
      ) {
        orchestrationMode = 'json_fallback';
        fallbackUsed = true;
        stopReason = 'no_fc_model';
        functionCallingOutcome = 'no_fc_model';
        fallbackReason = 'No available model supported active planning';
        pushUniqueWarn(
          'هیچ مدل فعالی درخواست برنامه‌ریزی را نپذیرفت؛ موتورهای داخلی با فیلترهای پیش‌فرض اجرا می‌شوند.',
        );
      } else if (planErr instanceof GeminiApiError && planErr.kind === 'quota_daily') {
        partialResult = true;
        liveResearchStatus = 'failed';
        stopReason = 'quota_exhausted';
        functionCallingOutcome = 'gemini_failed';
        errorKind = 'quota_daily';
        errorMessage = planErr.message;
        pushUniqueWarn(
          `سهمیه روزانه هوش مصنوعی پر شده است (${errorMessage})؛ موتورهای داخلی با کوئری‌های پیش‌فرض اجرا می‌شوند تا داده‌های یوتیوب از دست نروند.`,
        );
      } else if (planErr instanceof GroqApiError && planErr.kind === 'invalid_key') {
        throw planErr;
      } else {
        // Recoverable planning failure: record domain ONLY — do NOT halt local engines,
        // web research, or deterministic fallback compilation!
        failureDomains.add('planning');
        fallbackUsed = true;
        fallbackReason = planErr instanceof Error ? planErr.message : 'AI planning request failed';
        functionCallingOutcome = 'gemini_failed';
        errorKind =
          planErr instanceof GeminiApiError || planErr instanceof GroqApiError
            ? planErr.kind
            : 'unknown';
        errorMessage = fallbackReason;
        pushUniqueWarn(
          `برنامه‌ریزی هوش مصنوعی با خطا مواجه شد (${errorMessage})؛ موتورهای داخلی و جستجوی وب با کوئری‌های ابهام‌زدایی‌شده ادامه می‌یابند.`,
        );
      }
    }
  } else {
    fallbackUsed = true;
    fallbackReason = 'Function Calling explicitly disabled';
    stopReason = 'unsupported_fallback';
    functionCallingOutcome = 'deterministic_fallback';
    pushUniqueWarn(
      'مسیر Fallback قطعی فعال شد (Function Calling explicitly disabled)؛ فیلترهای پیش‌فرض برنامه به‌جای انتخاب هوش مصنوعی اجرا شدند.',
    );
  }

  // ── STAGE 3: LOCAL ENGINE EXECUTION (NO SCHEDULER WAIT) + TRANSIENT RETRY + PASS-1 CHANNELS ──
  const execSrc = buildExecutionSourceTag(activeProvider, fallbackUsed);
  if (!haltEnginesDueToFatalError && !options?.signal?.aborted) {
    currentPctProgress = 34;
    recordStage('execute_engines', `src=${execSrc}`);

    if (!hasYouTubeKey) {
      collector.pythonSkippedReason = 'YouTube Data API key not configured';
      pushUniqueWarn(
        'کلید YouTube Data API تنظیم نشده است؛ ۴ موتور داخلی اجرا نشدند و فقط تحقیق وب اجرا می‌شود.',
      );
    } else {
      options?.onProgress?.({
        stage: 'execute_engines',
        round: 1,
        maxRounds: maxStagesUi,
        messageFa: `اجرای هم‌زمان موتورهای داخلی (YouTube، Radar${isAndroid ? '، Python Scout' : ''})…`,
        progressPct: 34,
        activeProvider,
        activeModel: activeProvider === 'groq' ? groqModel : modelUsed || undefined,
      });

      const ytTaskCall = {
        name: 'search_youtube_videos' as const,
        args: { ...stage2Plan.youtubeSearch },
      };
      const radTaskCall = {
        name: 'run_opportunity_radar' as const,
        args: { ...stage2Plan.opportunityRadar },
      };
      const pyTaskCall = {
        name: 'run_python_scout' as const,
        args: isAndroid
          ? {
              topic: stage2Plan.pythonScout.topic,
              since: stage2Plan.pythonScout.since,
              length: stage2Plan.pythonScout.length,
              sort: stage2Plan.pythonScout.sort,
              maxResults: stage2Plan.pythonScout.maxResults,
            }
          : { topic: disambiguatedQuery },
      };

      const explicitChCall =
        stage2Plan.channelStrategy === 'explicit' && stage2Plan.channelTargets.length > 0
          ? {
              name: 'analyze_youtube_channel' as const,
              args: { targets: stage2Plan.channelTargets },
            }
          : null;

      const stage3Tasks = [
        { kind: 'youtube' as const, call: ytTaskCall },
        { kind: 'radar' as const, call: radTaskCall },
        { kind: 'python' as const, call: pyTaskCall },
        ...(explicitChCall ? [{ kind: 'channel' as const, call: explicitChCall }] : []),
      ];

      const outcomes = await Promise.all(
        stage3Tasks.map((t) => executeGeminiToolCall(t.call, toolCtx, { executionSource: execSrc })),
      );

      // Retry ONLY failed transient engine tasks once before moving to Stage 4/5
      const failedTransient = stage3Tasks
        .map((task, idx) => ({ task, outcome: outcomes[idx] }))
        .filter(
          ({ outcome }) =>
            outcome &&
            outcome.logEntry.status === 'failed' &&
            isTransientEngineError(outcome.logEntry.summary),
        );

      if (failedTransient.length > 0 && !options?.signal?.aborted) {
        recordStage('retry_engines', failedTransient.map((f) => f.task.kind).join(','));
        options?.onProgress?.({
          stage: 'retry_engines',
          round: 1,
          maxRounds: maxStagesUi,
          messageFa: `تلاش مجدد خودکار برای موتورهای ناموفق موقت (${failedTransient.map((f) => f.task.call.name ?? f.task.kind).join('، ')})…`,
          progressPct: 44,
          activeProvider,
        });

        for (const item of failedTransient) {
          if (item.task.kind === 'youtube') collector.youtubeError = undefined;
          if (item.task.kind === 'radar') collector.radarError = undefined;
          if (item.task.kind === 'python') collector.pythonError = undefined;
          const retryOutcome = await executeGeminiToolCall(item.task.call, toolCtx, {
            executionSource: execSrc,
          });
          retryOutcome.logEntry.retryAttempts = 1;
        }
      }

      // Pass-1 Dynamic Channel Discovery (includes emerging <5k subs creators + established authorities)
      if (
        collector.channelAnalyses.length === 0 &&
        !options?.signal?.aborted &&
        (collector.youtubeVideos.length > 0 ||
          Boolean(collector.radarAnalysis?.candidates.length) ||
          Boolean(collector.pythonResponse?.rows.length))
      ) {
        const tempRaw: GeminiTabRawSnapshot = {
          youtubeVideos: collector.youtubeVideos,
          radarAnalysis: collector.radarAnalysis,
          channelAnalyses: collector.channelAnalyses,
          channelErrors: collector.channelErrors,
          pythonResponse: collector.pythonResponse,
          scienceResult: null,
        };
        const discovered = discoverTopChannelsFromSnapshot(tempRaw, 3, {
          allowSmallChannels: true,
        }).map((d) => d.channelId);
        if (discovered.length === 0 && (collector.pythonResponse?.rows.length ?? 0) > 0) {
          channelExtractionNote =
            'Python Scout returned rows, but none contained a valid Channel ID (UC...), Channel URL, or Handle for Channel Analyzer.';
        }
        if (discovered.length > 0) {
          recordStage('channel_analysis', `pass1=${discovered.length}`);
          options?.onProgress?.({
            stage: 'channel_analysis',
            round: 1,
            maxRounds: maxStagesUi,
            messageFa: `تحلیل ${discovered.length} کانال کشف‌شده از نتایج موتورهای داخلی…`,
            progressPct: 50,
            activeProvider,
          });
          const chOutcome = await executeGeminiToolCall(
            { name: 'analyze_youtube_channel', args: { targets: discovered } },
            toolCtx,
            { executionSource: execSrc },
          );
          if (
            chOutcome.logEntry.status === 'failed' &&
            isTransientEngineError(chOutcome.logEntry.summary) &&
            !options?.signal?.aborted
          ) {
            recordStage('retry_engines', 'channel');
            const retryCh = await executeGeminiToolCall(
              { name: 'analyze_youtube_channel', args: { targets: discovered } },
              toolCtx,
              { executionSource: execSrc },
            );
            retryCh.logEntry.retryAttempts = 1;
          }
        }
      }

      // Optional Video Intelligence enrichment (max 3 videos, deduplicated across ALL 3 engines:
      // Radar breakouts, YouTube Search top matches, and Python Scout leaderboards)
      if (
        stage2Plan.videoIntelEnabled &&
        stage2Plan.videoIntelMaxVideos > 0 &&
        collector.videoIntelRecords.length === 0 &&
        !options?.signal?.aborted
      ) {
        const pythonVideoIds = (collector.pythonResponse?.rows ?? [])
          .map(extractVideoIdFromPythonRow)
          .filter((id): id is string => Boolean(id));
        const viTargets = dedupeStrings(
          [
            ...(collector.radarAnalysis?.candidates ?? []).map((c) => c.video.id),
            ...collector.youtubeVideos.map((v) => v.id),
            ...pythonVideoIds,
          ],
          stage2Plan.videoIntelMaxVideos,
        );
        if (viTargets.length > 0) {
          await Promise.all(
            viTargets.map((videoId) =>
              executeGeminiToolCall(
                { name: 'fetch_video_intelligence', args: { videoId } },
                toolCtx,
                { executionSource: execSrc },
              ),
            ),
          );
        }
      }
    }
  }

  // Helper to assemble FourEngineSnapshot at any checkpoint
  const buildCurrentSnapshotPackage = () => {
    const rawSnapshot: GeminiTabRawSnapshot = {
      youtubeVideos: collector.youtubeVideos,
      youtubeError: collector.youtubeError,
      radarAnalysis: collector.radarAnalysis,
      radarError: collector.radarError,
      channelAnalyses: collector.channelAnalyses,
      channelErrors: collector.channelErrors,
      pythonResponse: collector.pythonResponse,
      pythonSkippedReason: collector.pythonSkippedReason,
      pythonError: collector.pythonError,
      scienceResult: null,
    };
    const snapshot = buildFourEngineSnapshot({
      youtubeQuery: collector.youtubeRuns[0]?.query ?? initialPlan.initialYoutubeQuery,
      youtubeOptions: collector.youtubeRuns[0]?.options ?? ytOptions,
      youtubeVideos: collector.youtubeVideos,
      youtubeError: collector.youtubeError,
      youtubeRuns:
        collector.youtubeRuns.length > 0
          ? collector.youtubeRuns
          : !hasYouTubeKey
            ? [
                {
                  query: disambiguatedQuery,
                  videos: [],
                  skippedReason: 'YouTube Data API key not configured',
                },
              ]
            : undefined,
      radarQuery: collector.radarRuns[0]?.query ?? initialPlan.initialRadarQuery,
      radarOptions: collector.radarRuns[0]?.options ?? radarOptions,
      radarAnalysis: collector.radarAnalysis,
      radarError: collector.radarError,
      radarRuns:
        collector.radarRuns.length > 0
          ? collector.radarRuns
          : !hasYouTubeKey
            ? [
                {
                  query: disambiguatedQuery,
                  analysis: null,
                  skippedReason: 'YouTube Data API key not configured',
                },
              ]
            : undefined,
      pythonTopic: collector.pythonRuns[0]?.topic ?? pythonPlan.topic,
      pythonOptions: collector.pythonRuns[0]?.options ?? {
        since: pythonPlan.since,
        length: pythonPlan.length,
        sort: pythonPlan.sort,
        maxResults: pythonPlan.maxResults,
      },
      pythonResponse: collector.pythonResponse,
      pythonError: collector.pythonError,
      pythonSkippedReason:
        collector.pythonRuns.length === 0
          ? (collector.pythonSkippedReason ??
            (!hasYouTubeKey
              ? 'YouTube Data API key not configured'
              : !isAndroid
                ? 'Android-only (Chaquopy Python unavailable on Web/iOS)'
                : undefined))
          : undefined,
      pythonRuns: collector.pythonRuns.length > 0 ? collector.pythonRuns : undefined,
      channelTargets: collector.channelRuns.flatMap((r) => r.targets),
      channelAnalyses: collector.channelAnalyses,
      channelErrors: collector.channelErrors,
      channelSkippedReason:
        !hasYouTubeKey && collector.channelAnalyses.length === 0
          ? 'YouTube Data API key not configured'
          : undefined,
      channelRuns: collector.channelRuns.length > 0 ? collector.channelRuns : undefined,
      videoIntelligence: collector.videoIntelRecords,
      videoIntelligenceErrors: collector.videoIntelErrors,
    });
    return { rawSnapshot, snapshot };
  };

  // ── STAGE 4 & 5A: SCHEDULED INDEPENDENT WEB RESEARCH PASS ──
  const allowSearchGrounding = input.requireWebVerification !== false && !session.groundingBlocked;
  if (
    !partialResult &&
    !projectBillingBlocked &&
    !haltEnginesDueToFatalError &&
    allowSearchGrounding &&
    !options?.signal?.aborted
  ) {
    currentPctProgress = 64;
    recordStage('web_research');
    options?.onProgress?.({
      stage: 'web_research',
      round: 1,
      maxRounds: maxStagesUi,
      messageFa: `راستی‌آزمایی علمی زنده از منابع معتبر (${activeProvider === 'groq' ? 'Groq browser_search' : 'Google Search Grounding'})…`,
      progressPct: 64,
      activeProvider,
      activeModel: activeProvider === 'groq' ? groqModel : modelUsed || undefined,
      failoverActive: Boolean(failoverEvent),
    });
    await executeWebResearchPass(stage2Plan.webResearchQueries);
  }

  let { rawSnapshot, snapshot: researchSnapshot } = buildCurrentSnapshotPackage();

  const runCurationSynthesisStage = async (focusHint?: string) => {
    currentPctProgress = 82;
    recordStage('curation_synthesis', focusHint);
    options?.onProgress?.({
      stage: 'curation_synthesis',
      round: currentRoundProgress,
      maxRounds: maxStagesUi,
      messageFa: `ممیزی، تلفیق یافته‌ها و استخراج شکاف محتوایی (${activeProvider === 'groq' ? 'Groq' : 'Gemini'})…`,
      progressPct: currentPctProgress,
      activeProvider,
      activeModel: activeProvider === 'groq' ? groqModel : modelUsed || undefined,
      failoverActive: Boolean(failoverEvent),
    });

    try {
      const synthRes = await executeStructuredDirectorPass({
        stage: 'curation_synthesis',
        buildPrompt: (provider) =>
          buildStage5CurationSynthesisPrompt({
            common: { ...baseCommonContext, provider },
            snapshot: researchSnapshot,
            webNotes: groundingBriefText,
            groundedSources: allGroundedSources,
            focusHint,
          }),
        schemaName: 'stage5_curation_synthesis',
        jsonSchema: STAGE5_SYNTHESIS_JSON_SCHEMA,
        maxOutputTokens: 8192,
        taskTier: 'balanced',
      });

      synthesisState.parsed = synthRes.parsed;
      if (
        !synthesisState.parsed &&
        activeProvider === 'gemini' &&
        session.httpAttempts < maxHttpAttempts &&
        !options?.signal?.aborted
      ) {
        try {
          const repairRes = await executeStructuredDirectorPass({
            stage: 'curation_synthesis',
            buildPrompt: () => ({
              systemInstruction:
                'Convert the provided research synthesis into ONE valid compact JSON object matching the requested schema. STRICT JSON ONLY.',
              userPrompt: `DRAFT TO REPAIR INTO VALID JSON:\n${synthRes.rawText.slice(0, 12_000)}`,
              compacted: true,
            }),
            schemaName: 'stage5_curation_synthesis_repair',
            jsonSchema: STAGE5_SYNTHESIS_JSON_SCHEMA,
            maxOutputTokens: 8192,
            taskTier: 'light',
          });
          synthesisState.parsed = repairRes.parsed;
        } catch (repairErr: unknown) {
          if (repairErr instanceof Error && repairErr.name === 'AbortError') throw repairErr;
        }
      }

      if (!synthesisState.parsed) {
        pushUniqueWarn('پاسخ تلفیق قالب JSON معتبر نداشت؛ داده‌های ۴ موتور داخلی کامل حفظ شدند.');
      }
    } catch (synthErr: unknown) {
      if (synthErr instanceof Error && synthErr.name === 'AbortError') throw synthErr;
      if (synthErr instanceof GeminiApiError && synthErr.kind === 'no_key') throw synthErr;
      partialResult = true;
      liveResearchStatus = 'failed';
      errorKind =
        synthErr instanceof GeminiApiError || synthErr instanceof GroqApiError
          ? synthErr.kind
          : 'unknown';
      errorMessage = synthErr instanceof Error ? synthErr.message : 'AI synthesis failed';
      if (synthErr instanceof GeminiApiError && synthErr.kind === 'billing_restriction') {
        projectBillingBlocked = true;
        stopReason = 'billing_restricted';
      } else if (synthErr instanceof GeminiApiError && synthErr.kind === 'budget_exhausted') {
        stopReason = 'http_budget_reserved';
      } else if (synthErr instanceof GeminiApiError && synthErr.kind === 'quota_daily') {
        stopReason = 'quota_exhausted';
      }
      pushUniqueWarn(
        `تلفیق نهایی هوش مصنوعی متوقف شد (${errorMessage})؛ داده‌های جمع‌آوری‌شده ۴ موتور داخلی حفظ شدند.`,
      );
      failureDomains.add('synthesis');
    }
  };

  // ── STAGE 5B: STATELESS CURATION & SYNTHESIS ──
  // Run synthesis whenever not blocked by a fatal error (planning failures do NOT block synthesis!).
  if (
    !projectBillingBlocked &&
    !haltEnginesDueToFatalError &&
    errorKind !== 'quota_daily' &&
    !options?.signal?.aborted
  ) {
    await runCurationSynthesisStage();
  }

  // ── STAGE 6: SUFFICIENCY GATE & TARGETED RECOVERY CYCLES ──
  const evaluateCurrentCoverage = () => {
    const updated = buildCurrentSnapshotPackage();
    rawSnapshot = updated.rawSnapshot;
    researchSnapshot = updated.snapshot;
    const evalRes = evaluateResearchSufficiency({
      snapshot: rawSnapshot,
      youtubeStatus: researchSnapshot.youtubeSearch.status,
      radarStatus: researchSnapshot.opportunityRadar.status,
      pythonStatus: researchSnapshot.pythonScout.status,
      channelStatus: researchSnapshot.channelAnalyzer.status,
      hasParsedSynthesis: Boolean(synthesisState.parsed),
      hasYouTubeKey,
      isAndroid,
      requireWebVerification: input.requireWebVerification !== false,
      grounded: grounded && allGroundedSources.length > 0,
      groundedSourcesCount: allGroundedSources.length,
      partialResult,
      errorKind,
      stopReason,
    });
    const missing = computeMissingCategories({
      hasYouTubeKey,
      isAndroid,
      requireWebVerification: input.requireWebVerification !== false,
      youtubeStatus: researchSnapshot.youtubeSearch.status,
      radarStatus: researchSnapshot.opportunityRadar.status,
      pythonStatus: researchSnapshot.pythonScout.status,
      channelStatus: researchSnapshot.channelAnalyzer.status,
      snapshot: rawSnapshot,
      groundedSourcesCount: allGroundedSources.length,
      hasParsedSynthesis: Boolean(synthesisState.parsed),
    });
    return { evalRes, missing };
  };

  let { evalRes: sufficiencyEval, missing: missingCategories } = evaluateCurrentCoverage();

  const canRunFollowUp =
    !partialResult &&
    !projectBillingBlocked &&
    !haltEnginesDueToFatalError &&
    orchestrationMode !== 'json_fallback' &&
    functionCallingOutcome !== 'no_fc_model' &&
    !options?.signal?.aborted &&
    maxFollowUpCycles > 0 &&
    !sufficiencyEval.sufficiencyMet &&
    missingCategories.length > 0;

  if (canRunFollowUp) {
    const triedChannels = new Set<string>(
      collector.channelAnalyses.map((c) => c.channelId.toLowerCase()),
    );

    for (let cycle = 1; cycle <= maxFollowUpCycles; cycle += 1) {
      if (options?.signal?.aborted) break;
      currentRoundProgress = cycle + 1;
      roundsCompleted = cycle + 1;
      currentPctProgress = Math.min(94, 84 + cycle * 3);
      recordStage('sufficiency_gate', `cycle=${cycle};missing=${missingCategories.join(',')}`);
      options?.onProgress?.({
        stage: 'sufficiency_gate',
        round: currentRoundProgress,
        maxRounds: maxStagesUi,
        messageFa: `بازبینی دروازه کفایت (دور ${cycle}/${maxFollowUpCycles})؛ موارد ناقص: ${missingCategories.join('، ')}`,
        progressPct: currentPctProgress,
        activeProvider,
        activeModel: activeProvider === 'groq' ? groqModel : modelUsed || undefined,
      });

      const candidateChannels = discoverTopChannelsFromSnapshot(rawSnapshot, 5, {
        allowSmallChannels: true,
      })
        .map((c) => c.channelId)
        .filter((id) => !triedChannels.has(id.toLowerCase()));

      let followUpJson: Record<string, unknown> | null = null;
      try {
        const fuRes = await executeStructuredDirectorPass({
          stage: 'sufficiency_gate',
          buildPrompt: (provider) =>
            buildTargetedFollowUpPrompt({
              common: { ...baseCommonContext, provider },
              missingCategories,
              sufficiencyReason: sufficiencyEval.sufficiencyReason,
              previousQueries: {
                youtube: collector.youtubeRuns.map((r) => r.query),
                radar: collector.radarRuns.map((r) => r.query),
                python: collector.pythonRuns.map((r) => r.topic),
                channels: collector.channelRuns.flatMap((r) => r.targets),
                web: stage2Plan.webResearchQueries,
              },
              candidateChannelIds: candidateChannels,
              followUpCycle: cycle,
            }),
          schemaName: 'stage6_follow_up_plan',
          jsonSchema: STAGE6_FOLLOW_UP_JSON_SCHEMA,
          maxOutputTokens: 1536,
          taskTier: 'balanced',
        });
        followUpJson = fuRes.parsed;
      } catch (fuErr: unknown) {
        if (fuErr instanceof Error && fuErr.name === 'AbortError') throw fuErr;
        pushUniqueWarn(
          `درخواست تکمیلی Stage 6 در دور ${cycle} متوقف شد (${fuErr instanceof Error ? fuErr.message : String(fuErr)}).`,
        );
        break;
      }

      if (options?.signal?.aborted) break;

      followUpCyclesCompleted = cycle;
      recordStage('follow_up_engines', `cycle=${cycle};targets=${missingCategories.join(',')}`);
      options?.onProgress?.({
        stage: 'follow_up_engines',
        round: currentRoundProgress,
        maxRounds: maxStagesUi,
        messageFa: `اجرای هدفمند بخش‌های ناقص (${missingCategories.join('، ')})…`,
        progressPct: Math.min(96, currentPctProgress + 2),
        activeProvider,
      });

      const prevYtCount = collector.youtubeVideos.length;
      const prevRadCount = collector.radarAnalysis?.candidates.length ?? 0;
      const prevPyCount = collector.pythonResponse?.rows.length ?? 0;
      const prevChCount = collector.channelAnalyses.length;
      const prevWebCount = allGroundedSources.length;

      const fuExecSrc = buildExecutionSourceTag(activeProvider, fallbackUsed);
      const fuYtObj = asRecord(followUpJson?.youtubeSearch);
      const fuRadObj = asRecord(followUpJson?.opportunityRadar);
      const fuPyObj = asRecord(followUpJson?.pythonScout);
      const fuChTargets = dedupeStrings(
        [
          ...toStringList(followUpJson?.channelTargets, 4)
            .map(sanitizeChannelTarget)
            .filter((t): t is string => Boolean(t)),
          ...candidateChannels,
        ],
        3,
      );
      const fuWebQueries = toStringList(followUpJson?.webResearchQueries, 4);

      const enginePromises: Array<Promise<unknown>> = [];
      const recoveryVariants = buildRecoveryQueryVariants(topic, [
        ...collector.youtubeRuns.map((r) => r.query),
        ...collector.radarRuns.map((r) => r.query),
        ...collector.pythonRuns.map((r) => r.topic),
      ]);
      let variantIdx = 0;
      const pickUniqueRecoveryQuery = (suggested: string, fallback: string): string => {
        const triedLower = new Set([
          ...collector.youtubeRuns.map((r) => r.query.trim().toLowerCase()),
          ...collector.radarRuns.map((r) => r.query.trim().toLowerCase()),
          ...collector.pythonRuns.map((r) => r.topic.trim().toLowerCase()),
        ]);
        const cleanSug = suggested.trim();
        if (cleanSug && !triedLower.has(cleanSug.toLowerCase())) {
          return cleanSug;
        }
        if (variantIdx < recoveryVariants.length) {
          const picked = recoveryVariants[variantIdx];
          variantIdx += 1;
          return picked;
        }
        return fallback;
      };

      if (missingCategories.includes('youtubeSearch') && hasYouTubeKey) {
        collector.youtubeError = undefined;
        const q = pickUniqueRecoveryQuery(
          safeStr(fuYtObj?.query),
          `${topic} astrophysics documentary`,
        );
        enginePromises.push(
          executeGeminiToolCall(
            {
              name: 'search_youtube_videos',
              args: {
                query: q,
                order: parseOrderYt(fuYtObj?.order, 'relevance'),
                duration: 'any',
                days: 0, // Evergreen widen on recovery so older viral benchmarks are never dropped
                count: 30,
                language: '',
              },
            },
            toolCtx,
            { executionSource: fuExecSrc, allowWiden: true },
          ),
        );
      }

      if (missingCategories.includes('opportunityRadar') && hasYouTubeKey) {
        collector.radarError = undefined;
        const q = pickUniqueRecoveryQuery(
          safeStr(fuRadObj?.query),
          `${topic} space science explained`,
        );
        enginePromises.push(
          executeGeminiToolCall(
            {
              name: 'run_opportunity_radar',
              args: {
                query: q,
                order: parseOrderRadar(fuRadObj?.order, 'relevance'),
                duration: 'any',
                days: 730,
                count: 30,
                language: '',
              },
            },
            toolCtx,
            { executionSource: fuExecSrc, allowWiden: true },
          ),
        );
      }

      if (missingCategories.includes('pythonScout') && hasYouTubeKey && isAndroid) {
        collector.pythonError = undefined;
        const pyTopic = pickUniqueRecoveryQuery(
          safeStr(fuPyObj?.topic),
          `${topic} astronomy NASA`,
        );
        enginePromises.push(
          executeGeminiToolCall(
            {
              name: 'run_python_scout',
              args: {
                topic: pyTopic,
                since: 'any',
                length: 'any',
                sort: parsePythonSortVal(fuPyObj?.sort, 'breakout'),
                maxResults: 30,
              },
            },
            toolCtx,
            { executionSource: fuExecSrc, allowWiden: true },
          ),
        );
      }

      if (missingCategories.includes('channelAnalyzer') && hasYouTubeKey) {
        const targetsToAudit =
          fuChTargets.length > 0
            ? fuChTargets
            : discoverTopChannelsFromSnapshot(rawSnapshot, 3, {
                allowSmallChannels: true,
              }).map((d) => d.channelId);
        if (targetsToAudit.length > 0) {
          for (const t of targetsToAudit) triedChannels.add(t.toLowerCase());
          enginePromises.push(
            executeGeminiToolCall(
              { name: 'analyze_youtube_channel', args: { targets: targetsToAudit } },
              toolCtx,
              { executionSource: fuExecSrc, allowWiden: true },
            ),
          );
        }
      }

      await Promise.all(enginePromises);

      if (
        missingCategories.includes('webResearch') &&
        allowSearchGrounding &&
        !session.groundingBlocked
      ) {
        await executeWebResearchPass(
          fuWebQueries.length > 0 ? fuWebQueries : [`"${topic}" NASA ESA Hubble JWST ApJ`],
        );
      }

      const postYtCount = collector.youtubeVideos.length;
      const postRadCount = collector.radarAnalysis?.candidates.length ?? 0;
      const postPyCount = collector.pythonResponse?.rows.length ?? 0;
      const postChCount = collector.channelAnalyses.length;
      const postWebCount = allGroundedSources.length;

      const madeProgress =
        postYtCount > prevYtCount ||
        postRadCount > prevRadCount ||
        postPyCount > prevPyCount ||
        postChCount > prevChCount ||
        postWebCount > prevWebCount ||
        (missingCategories.includes('synthesis') && !synthesisState.parsed);

      if (!madeProgress) {
        stopReason = 'diminishing_returns';
        const rechecked = evaluateCurrentCoverage();
        sufficiencyEval = rechecked.evalRes;
        missingCategories = rechecked.missing;
        break;
      }

      // Refresh snapshot and run fresh Stage 5B curation synthesis with recovered data
      const preSynth = buildCurrentSnapshotPackage();
      rawSnapshot = preSynth.rawSnapshot;
      researchSnapshot = preSynth.snapshot;
      await runCurationSynthesisStage(
        `Follow-up Cycle ${cycle} recovered new evidence; integrate all records without dropping prior items.`,
      );

      const postCheck = evaluateCurrentCoverage();
      sufficiencyEval = postCheck.evalRes;
      missingCategories = postCheck.missing;

      if (sufficiencyEval.sufficiencyMet) {
        stopReason = 'sufficiency_met';
        break;
      }
      if (cycle === maxFollowUpCycles) {
        stopReason = 'max_refinement_cycles';
      }
    }
  }

  // Record non-fatal engine warnings from snapshot
  if (researchSnapshot.youtubeSearch.error) {
    pushUniqueWarn(`خطای جستجوی یوتیوب: ${researchSnapshot.youtubeSearch.error}`);
  }
  if (researchSnapshot.opportunityRadar.error) {
    pushUniqueWarn(`خطای رادار فرصت: ${researchSnapshot.opportunityRadar.error}`);
  }
  if (researchSnapshot.pythonScout.error) {
    pushUniqueWarn(`خطای پایتون اسکات: ${researchSnapshot.pythonScout.error}`);
  }
  for (const chErr of researchSnapshot.channelAnalyzer.errors) {
    pushUniqueWarn(`خطای تحلیل کانال: ${chErr}`);
  }

  if (!partialResult) {
    if (grounded && allGroundedSources.length > 0) {
      liveResearchStatus = 'grounded';
    } else if (session.groundingBlocked || groundingWarning) {
      liveResearchStatus = 'unavailable';
    } else {
      liveResearchStatus = 'ungrounded';
    }
  }

  // ── EXTERNAL VIDEO CANDIDATES EXTRACTION & <=3 BATCH HYDRATION ──
  const internalVideoIds =
    collector.youtubeRuns.length > 0 ||
    collector.radarRuns.length > 0 ||
    collector.pythonRuns.length > 0 ||
    collector.channelRuns.length > 0
      ? collectInternalVideoIdsFromRuns(
          collector.youtubeRuns,
          collector.radarRuns,
          collector.pythonRuns,
          collector.channelRuns,
        )
      : collectInternalVideoIdsFromSnapshot(rawSnapshot);

  let externalHydrationCalls = 0;
  const countedHydrateFn = options?.deps?.hydrateExternalVideos
    ? async (videoIds: readonly string[], key: string, signal?: AbortSignal) => {
        externalHydrationCalls += 1;
        return options.deps!.hydrateExternalVideos!(videoIds, key, signal);
      }
    : async (videoIds: readonly string[], key: string, signal?: AbortSignal) => {
        externalHydrationCalls += 1;
        return defaultHydrateExternalVideos(videoIds, key, signal);
      };
  const countedSubscribersFn = options?.deps?.fetchChannelSubscribers
    ? async (channelIds: readonly string[], key: string, signal?: AbortSignal) => {
        externalHydrationCalls += 1;
        return options.deps!.fetchChannelSubscribers!(channelIds, key, signal);
      }
    : async (channelIds: readonly string[], key: string, signal?: AbortSignal) => {
        externalHydrationCalls += 1;
        return defaultHydrateChannelSubscribers(channelIds, key, signal);
      };

  const parsedSynthesis = synthesisState.parsed;

  const externalHydration = await resolveAndHydrateExternalVideoCandidates({
    rawCandidates: parsedSynthesis?.externalVideoCandidates,
    groundedSources: allGroundedSources,
    internalVideoIds,
    youtubeApiKey: ytKey,
    hasYouTubeKey,
    signal: options?.signal,
    hydrateFn: countedHydrateFn,
    subscribersFn: countedSubscribersFn,
  });
  if (externalHydration.warning) pushUniqueWarn(externalHydration.warning);

  // ── FAIL-CLOSED PROVENANCE GATE ──
  const rawAudit = normalizeAuditPacket(parsedSynthesis ?? {}, allGroundedSources, rawSnapshot, {
    youtubeRuns: collector.youtubeRuns,
    radarRuns: collector.radarRuns,
    pythonRuns: collector.pythonRuns,
    channelRuns: collector.channelRuns,
  });
  const sanitizedWebFindings: GeminiVerifiedWebFinding[] = rawAudit.webFindings
    .filter((wf) => !isYouTubeUrl(wf.url))
    .map((wf) => {
      const lowerUrl = wf.url.toLowerCase();
      if (lowerUrl.includes('arxiv.org/')) {
        return {
          ...wf,
          isPreprint: true,
          peerReviewed: false,
          evidenceClassification: 'PREPRINT',
        };
      }
      return wf;
    });

  const cleanedAudit: GeminiAuditPacket = {
    ...rawAudit,
    webFindings: sanitizedWebFindings,
    acceptedNews: [],
    acceptedYouTubeUpdates: [],
  };

  const allowedScientificUrls = new Set<string>();
  for (const g of allGroundedSources) {
    if (isYouTubeUrl(g.url)) continue;
    const c = canonicalizeVerificationUrl(g.url);
    if (c) allowedScientificUrls.add(c);
  }
  const urlGate = verifyAndFilterUrlsAgainstEvidence(cleanedAudit, allowedScientificUrls);
  const finalAudit: GeminiAuditPacket = {
    ...urlGate.audit,
    acceptedNews: [],
    acceptedYouTubeUpdates: [],
  };
  if (urlGate.droppedCount > 0) {
    pushUniqueWarn(`${urlGate.droppedCount} لینک تأییدنشده توسط فیلتر fail-closed ضد-توهم حذف شد.`);
  }

  const competitorAnalysis = normalizeCompetitorAnalysis(parsedSynthesis?.competitorAnalysis);
  const contentOpportunity = normalizeContentOpportunity(parsedSynthesis?.contentOpportunity);
  const recommendedPackaging = normalizeRecommendedPackaging(parsedSynthesis?.recommendedPackaging);

  const geminiLimitations = toStringList(parsedSynthesis?.dataLimitations, 10);
  const autoLimitations: string[] = [];
  if (researchSnapshot.youtubeSearch.status !== 'ok') {
    autoLimitations.push(
      `YouTube Search: ${researchSnapshot.youtubeSearch.status}${researchSnapshot.youtubeSearch.error ? ` (${researchSnapshot.youtubeSearch.error})` : ''}`,
    );
  }
  if (researchSnapshot.opportunityRadar.status !== 'ok') {
    autoLimitations.push(
      `Opportunity Radar: ${researchSnapshot.opportunityRadar.status}${researchSnapshot.opportunityRadar.error ? ` (${researchSnapshot.opportunityRadar.error})` : ''}`,
    );
  }
  if (researchSnapshot.pythonScout.status !== 'ok') {
    autoLimitations.push(
      `Python Scout: ${researchSnapshot.pythonScout.status}${researchSnapshot.pythonScout.skippedReason ? ` (${researchSnapshot.pythonScout.skippedReason})` : researchSnapshot.pythonScout.error ? ` (${researchSnapshot.pythonScout.error})` : ''}`,
    );
  }
  if (researchSnapshot.channelAnalyzer.status !== 'ok') {
    autoLimitations.push(
      `Channel Analyzer: ${researchSnapshot.channelAnalyzer.status}${researchSnapshot.channelAnalyzer.errors[0] ? ` (${researchSnapshot.channelAnalyzer.errors[0]})` : ''}`,
    );
  }
  if (liveResearchStatus !== 'grounded') {
    autoLimitations.push(
      `Live web verification status: ${liveResearchStatus}${groundingWarning ? ` (${groundingWarning})` : errorMessage ? ` (${errorMessage})` : ''}`,
    );
  }
  if (researchSnapshot.freshness !== 'live') {
    autoLimitations.push(`Internal engine snapshot freshness: ${researchSnapshot.freshness}`);
  }
  const dataLimitations = dedupeStrings([...autoLimitations, ...geminiLimitations], 16);

  const externalSearchQueries = dedupeStrings(
    [
      ...toStringList(parsedSynthesis?.externalSearchQueries, 8),
      ...(finalAudit.episodeBrief?.disambiguatedSearchQueries ?? []),
      ...(initialPlan.groundingQueriesPlanned ?? []),
      ...defaultExternalQueries,
    ],
    10,
  );

  const finalCheck = evaluateCurrentCoverage();
  sufficiencyEval = finalCheck.evalRes;
  missingCategories = finalCheck.missing;
  sufficiencyMet = sufficiencyEval.sufficiencyMet;
  if (stopReason === 'completed' && sufficiencyMet) {
    stopReason = 'sufficiency_met';
  }
  const sufficiencyStatus: GeminiSufficiencyStatus = sufficiencyEval.sufficiencyStatus;
  const sufficiencyReason: string = sufficiencyEval.sufficiencyReason;

  // Build `lastPlan` from ACTUAL executed runs
  const executedYoutubeRuns: NonNullable<GeminiTabExecutionPlan['executedYoutubeRuns']> =
    collector.youtubeRuns.map((run) => {
      const opts = run.options;
      return {
        query: run.query,
        order:
          opts?.order === 'date' || opts?.order === 'viewCount' || opts?.order === 'rating'
            ? opts.order
            : 'relevance',
        duration:
          opts?.duration === 'short' ||
          opts?.duration === 'medium' ||
          opts?.duration === 'long' ||
          opts?.duration === 'any'
            ? opts.duration
            : preferredDuration,
        days: typeof opts?.days === 'number' ? opts.days : searchDays,
        count: typeof opts?.count === 'number' ? opts.count : ytOptions.count,
        language: opts?.language === 'en' || opts?.language === 'fa' ? opts.language : '',
        region: parseRegionVal(opts?.regionCode, ''),
        ...(opts?.definition === 'any' || opts?.definition === 'high'
          ? { definition: opts.definition }
          : {}),
        ...(opts?.caption === 'any' || opts?.caption === 'closedCaption'
          ? { caption: opts.caption }
          : {}),
        ...(opts?.eventType === 'any' ||
        opts?.eventType === 'live' ||
        opts?.eventType === 'upcoming'
          ? { eventType: opts.eventType }
          : {}),
        ...(run.executionSource ? { executionSource: run.executionSource } : {}),
      };
    });

  const executedRadarRuns: NonNullable<GeminiTabExecutionPlan['executedRadarRuns']> =
    collector.radarRuns.map((run) => {
      const opts = run.options;
      return {
        query: run.query,
        order:
          opts?.order === 'date' || opts?.order === 'viewCount' ? opts.order : 'relevance',
        duration:
          opts?.duration === 'short' ||
          opts?.duration === 'medium' ||
          opts?.duration === 'long' ||
          opts?.duration === 'any'
            ? opts.duration
            : preferredDuration,
        days: typeof opts?.days === 'number' ? opts.days : radarOptions.days,
        count: typeof opts?.count === 'number' ? opts.count : radarOptions.count,
        language: opts?.language === 'en' || opts?.language === 'fa' ? opts.language : '',
        region: parseRegionVal(opts?.regionCode, ''),
        ...(run.executionSource ? { executionSource: run.executionSource } : {}),
      };
    });

  const executedPythonRuns: NonNullable<GeminiTabExecutionPlan['executedPythonRuns']> =
    collector.pythonRuns.map((run) => {
      const opts = run.options ?? {};
      const sinceVal = opts.since;
      const lenVal = opts.length;
      const sortVal = opts.sort;
      return {
        enabled: !run.skippedReason,
        topic: run.topic,
        since:
          sinceVal === 'any' ||
          sinceVal === 'hour' ||
          sinceVal === 'today' ||
          sinceVal === 'week' ||
          sinceVal === 'month' ||
          sinceVal === 'year'
            ? sinceVal
            : pythonPlan.since,
        length:
          lenVal === 'any' || lenVal === 'short' || lenVal === 'medium' || lenVal === 'long'
            ? lenVal
            : pythonPlan.length,
        sort:
          sortVal === 'breakout' ||
          sortVal === 'momentum' ||
          sortVal === 'views' ||
          sortVal === 'engagement' ||
          sortVal === 'likes' ||
          sortVal === 'recent'
            ? sortVal
            : pythonPlan.sort,
        maxResults:
          typeof opts.maxResults === 'number' ? opts.maxResults : pythonPlan.maxResults,
        ...(run.executionSource ? { executionSource: run.executionSource } : {}),
      };
    });

  const runSources = new Set<'gemini' | 'groq' | 'fallback' | 'auto'>();
  for (const r of collector.youtubeRuns) if (r.executionSource) runSources.add(r.executionSource);
  for (const r of collector.radarRuns) if (r.executionSource) runSources.add(r.executionSource);
  for (const r of collector.pythonRuns) if (r.executionSource) runSources.add(r.executionSource);
  for (const r of collector.channelRuns) if (r.executionSource) runSources.add(r.executionSource);
  const planExecutionSource: GeminiTabExecutionPlan['executionSource'] =
    runSources.has('fallback') &&
    (runSources.has('gemini') || runSources.has('groq') || runSources.has('auto'))
      ? 'mixed'
      : runSources.has('fallback') || fallbackUsed
        ? 'fallback'
        : activeProvider === 'groq'
          ? 'groq'
          : 'gemini';

  const channelAnalyzerSources: NonNullable<GeminiTabExecutionPlan['channelAnalyzerSources']> = [];
  const seenChannelSource = new Set<string>();
  for (const run of collector.channelRuns) {
    const src = run.executionSource ?? 'auto';
    for (const target of run.targets) {
      const clean = target.trim();
      const key = `${clean.toLowerCase()}::${src}`;
      if (!clean || seenChannelSource.has(key)) continue;
      seenChannelSource.add(key);
      channelAnalyzerSources.push({ target: clean, executionSource: src });
    }
  }

  const lastPlan: GeminiTabExecutionPlan = {
    rationaleFa:
      initialPlan.rationaleFa ||
      (fallbackUsed
        ? `اجرای موتورهای داخلی در مسیر Fallback (${fallbackReason ?? 'عدم فعال‌بودن برنامه‌ریزی هوشمند'}) + پژوهش وب.`
        : `اجرای ۶ مرحله‌ای Research Director (${activeProvider === 'groq' ? `Groq ${groqModel}` : 'Gemini'}) با زمان‌بند ۶۰ ثانیه‌ای و ۴ موتور داخلی.`),
    executionSource: planExecutionSource,
    youtubeSearch: executedYoutubeRuns[0] ?? {
      query: researchSnapshot.youtubeSearch.query || initialPlan.initialYoutubeQuery,
      order: parseOrderYt(ytOptions.order, 'relevance'),
      duration: ytOptions.duration,
      days: ytOptions.days,
      count: ytOptions.count,
      language: parseLanguageVal(ytOptions.language, 'en'),
      region: parseRegionVal(ytOptions.regionCode, ''),
    },
    opportunityRadar: executedRadarRuns[0] ?? {
      query: researchSnapshot.opportunityRadar.query || initialPlan.initialRadarQuery,
      order: parseOrderRadar(radarOptions.order, 'viewCount'),
      duration: radarOptions.duration,
      days: radarOptions.days,
      count: radarOptions.count,
      language: parseLanguageVal(radarOptions.language, 'en'),
      region: parseRegionVal(radarOptions.regionCode, ''),
    },
    channelAnalyzerTargets: researchSnapshot.channelAnalyzer.targetIds,
    ...(channelAnalyzerSources.length > 0 ? { channelAnalyzerSources } : {}),
    pythonScout: executedPythonRuns[0] ?? pythonPlan,
    ...(executedYoutubeRuns.length > 0 ? { executedYoutubeRuns } : {}),
    ...(executedRadarRuns.length > 0 ? { executedRadarRuns } : {}),
    ...(executedPythonRuns.length > 0 ? { executedPythonRuns } : {}),
  };

  const counts = summarizeCounts(
    rawSnapshot,
    finalAudit,
    allGroundedSources,
    externalHydration.candidates.length,
  );

  const httpAttempts = session.httpAttempts + groqCallCount;
  const sourceMode: GeminiSourceMode =
    grounded && allGroundedSources.length > 0 ? 'google_grounded' : 'four_engines_only';

  const toolCounts: Record<string, number> = {
    search_youtube_videos: toolBudget.perToolExecutions.get('search_youtube_videos') ?? 0,
    run_opportunity_radar: toolBudget.perToolExecutions.get('run_opportunity_radar') ?? 0,
    run_python_scout: toolBudget.perToolExecutions.get('run_python_scout') ?? 0,
    analyze_youtube_channel: toolBudget.perToolExecutions.get('analyze_youtube_channel') ?? 0,
    fetch_video_intelligence: toolBudget.perToolExecutions.get('fetch_video_intelligence') ?? 0,
  };
  const youtubeSearchCallsUsed =
    (toolCounts.search_youtube_videos ?? 0) + (toolCounts.run_opportunity_radar ?? 0);

  const budgetSummary = {
    httpAttemptsUsed: httpAttempts,
    httpAttempts,
    maxHttpAttempts,
    geminiApiCalls: localCallCount,
    groqApiCalls: groqCallCount,
    logicalGeminiTurns,
    functionCallInvocations: 0,
    localToolExecutions: toolBudget.totalExecutions,
    externalHydrationCalls,
    totalToolCalls: toolBudget.totalExecutions,
    toolCallsTotal: toolBudget.totalExecutions,
    toolCounts,
    youtubeSearchCallsUsed,
    maxYoutubeSearchCalls: 6,
    externalHydrationsUsed: externalHydration.hydratedCount,
    maxExternalHydrations: MAX_EXTERNAL_VIDEO_CANDIDATES,
    youtubeRuns: researchSnapshot.youtubeSearch.runs?.length ?? 0,
    radarRuns: researchSnapshot.opportunityRadar.runs?.length ?? 0,
    pythonRuns: researchSnapshot.pythonScout.runs?.length ?? 0,
    channelRuns: researchSnapshot.channelAnalyzer.runs?.length ?? 0,
    videoIntelCalls: researchSnapshot.videoIntelligence?.records.length ?? 0,
    externalHydratedCount: externalHydration.hydratedCount,
  };

  const schedulerStats = scheduler.getStats();
  if (schedulerStats.totalWaitMs > 0 && !schedulerWaitObserved) {
    recordStage('scheduler_wait', `waitedMs=${schedulerStats.totalWaitMs}`);
  }

  const tokenBudgetReport: AiTokenBudgetReport = {
    totalPromptChars: tokenBudgetCalls.reduce((sum, c) => sum + (c.promptChars ?? 0), 0),
    totalEstimatedPromptTokens: tokenBudgetCalls.reduce(
      (sum, c) => sum + c.estimatedPromptTokens,
      0,
    ),
    totalEstimatedCompletionTokens: tokenBudgetCalls.reduce(
      (sum, c) => sum + (c.estimatedCompletionTokens ?? 0),
      0,
    ),
    totalActualPromptTokens: tokenBudgetCalls.reduce(
      (sum, c) => sum + (c.actualPromptTokens ?? 0),
      0,
    ),
    totalActualCompletionTokens: tokenBudgetCalls.reduce(
      (sum, c) => sum + (c.actualCompletionTokens ?? 0),
      0,
    ),
    peakCallTokens: tokenBudgetCalls.reduce(
      (max, c) => Math.max(max, c.estimatedPromptTokens + (c.estimatedCompletionTokens ?? 0)),
      0,
    ),
    compactionsApplied: tokenBudgetCalls.filter((c) => c.compacted).length,
    preflightRejectionsCount: tokenBudgetCalls.filter((c) => c.errorKind === 'tpm_exceeded').length,
    calls: tokenBudgetCalls,
  };

  if (researchSnapshot.youtubeSearch.status === 'failed' || researchSnapshot.opportunityRadar.status === 'failed' || researchSnapshot.pythonScout.status === 'failed' || researchSnapshot.channelAnalyzer.status === 'failed') {
    failureDomains.add('engine');
  }
  if (input.requireWebVerification !== false && allGroundedSources.length === 0) {
    failureDomains.add('web_retrieval');
  }
  if (!sufficiencyMet) {
    failureDomains.add('insufficient_evidence');
  }
  if (haltEnginesDueToFatalError || projectBillingBlocked) {
    failureDomains.add('fatal');
  }

  const engineOutcomes: NonNullable<GeminiResearchResult['engineOutcomes']> = {
    youtubeSearch: {
      outcome: classifyDetailedEngineOutcome({
        status: researchSnapshot.youtubeSearch.status,
        itemCount: researchSnapshot.youtubeSearch.includedCount,
        fromCache: researchSnapshot.youtubeSearch.fromCache,
        error: researchSnapshot.youtubeSearch.error,
      }),
      reason:
        researchSnapshot.youtubeSearch.error ||
        (researchSnapshot.youtubeSearch.includedCount === 0 ? 'Query returned zero videos under active filters' : undefined),
      recoveryAttempted: collector.youtubeRuns.length > 1,
      queriesTried: collector.youtubeRuns.map((r) => r.query),
    },
    opportunityRadar: {
      outcome: classifyDetailedEngineOutcome({
        status: researchSnapshot.opportunityRadar.status,
        itemCount: researchSnapshot.opportunityRadar.includedCount,
        fromCache: researchSnapshot.opportunityRadar.fromCache,
        error: researchSnapshot.opportunityRadar.error,
      }),
      reason:
        researchSnapshot.opportunityRadar.error ||
        (researchSnapshot.opportunityRadar.includedCount === 0 ? 'Radar returned zero breakout candidates' : undefined),
      recoveryAttempted: collector.radarRuns.length > 1,
      queriesTried: collector.radarRuns.map((r) => r.query),
    },
    pythonScout: {
      outcome: classifyDetailedEngineOutcome({
        status: researchSnapshot.pythonScout.status,
        itemCount: researchSnapshot.pythonScout.includedCount,
        fromCache: researchSnapshot.pythonScout.fromCache,
        error: researchSnapshot.pythonScout.error || researchSnapshot.pythonScout.skippedReason,
      }),
      reason:
        researchSnapshot.pythonScout.error ||
        researchSnapshot.pythonScout.skippedReason ||
        (researchSnapshot.pythonScout.includedCount === 0 ? 'Python Scout returned zero rows' : undefined),
      recoveryAttempted: collector.pythonRuns.length > 1,
      queriesTried: collector.pythonRuns.map((r) => r.topic),
    },
    channelAnalyzer: {
      outcome: classifyDetailedEngineOutcome({
        status: researchSnapshot.channelAnalyzer.status,
        itemCount: researchSnapshot.channelAnalyzer.includedCount,
        fromCache: researchSnapshot.channelAnalyzer.fromCache,
        error: researchSnapshot.channelAnalyzer.errors[0] || channelExtractionNote,
      }),
      reason: researchSnapshot.channelAnalyzer.errors[0] || channelExtractionNote,
      recoveryAttempted: collector.channelRuns.length > 1,
      queriesTried: collector.channelRuns.flatMap((r) => r.targets),
    },
    videoIntelligence: {
      outcome: classifyDetailedEngineOutcome({
        status: researchSnapshot.videoIntelligence?.status ?? 'empty',
        itemCount: researchSnapshot.videoIntelligence?.records.length ?? 0,
        error: researchSnapshot.videoIntelligence?.errors[0],
      }),
      reason: researchSnapshot.videoIntelligence?.errors[0],
    },
  };

  recordStage('done', sufficiencyStatus);
  options?.onProgress?.({
    stage: 'done',
    round: Math.max(1, roundsCompleted),
    maxRounds: maxStagesUi,
    messageFa: partialResult
      ? 'داده‌های جمع‌آوری‌شده ۴ موتور داخلی حفظ شد (تحقیق زنده هوشمند با محدودیت متوقف شد).'
      : callSucceeded
        ? `پژوهش هوشمند ۴ موتور داخلی تکمیل شد (وضعیت کفایت: ${sufficiencyStatus}).`
        : 'تکمیل شد.',
    progressPct: 100,
    activeProvider,
    activeModel: modelUsed || undefined,
    failoverActive: Boolean(failoverEvent),
  });

  // NOTE: Do NOT call buildProjectPrompt here — ProjectPromptStudio compiles the final production prompt locally.
  return {
    topic,
    englishPrompt: '',
    persianAuditPrompt: '',
    resolvedPillar,
    resolvedNarrativeMode,
    selectedCosyCodes,
    roundsCompleted: Math.max(1, roundsCompleted),
    refinementCyclesCompleted: followUpCyclesCompleted,
    sufficiencyMet,
    sufficiencyStatus,
    sufficiencyReason,
    ...(missingCategories.length > 0 ? { missingCategories } : {}),
    stopReason,
    combinedToolsSupported: !session.combinedToolsUnsupported,
    initialPlan,
    providerUsed: activeProvider,
    aiProviderMode,
    ...(failoverEvent ? { failoverEvent } : {}),
    schedulerStats,
    tokenBudgetReport,
    stageHistory,
    modelUsed: modelUsed || (activeProvider === 'groq' ? groqModel : 'unavailable'),
    grounded: grounded && allGroundedSources.length > 0,
    ...(groundingWarning ? { groundingWarning } : {}),
    liveResearchStatus,
    fallbackHistory,
    fallbackUsed,
    ...(fallbackReason ? { fallbackReason } : {}),
    lastPlan,
    audit: finalAudit,
    researchSnapshot,
    ...(externalHydration.candidates.length > 0
      ? { externalVideoCandidates: externalHydration.candidates }
      : {}),
    ...(competitorAnalysis ? { competitorAnalysis } : {}),
    ...(contentOpportunity ? { contentOpportunity } : {}),
    ...(recommendedPackaging ? { recommendedPackaging } : {}),
    dataLimitations,
    externalSearchQueries,
    groundedSources: allGroundedSources,
    verifiedWebDomainsCount: countUniqueWebDomains(allGroundedSources),
    webVerificationMetadataStatus:
      grounded && allGroundedSources.length > 0
        ? webVerificationMetadataStatus
        : liveResearchStatus === 'failed'
          ? 'failed'
          : liveResearchStatus === 'unavailable'
            ? 'unavailable'
            : 'ungrounded',
    searchQueries: dedupeStrings(allSearchQueries, 10),
    counts,
    warnings,
    ...(discoveredModelsUsed ? { discoveredModelsUsed } : {}),
    orchestrationMode,
    ...(functionCallingOutcome ? { functionCallingOutcome } : {}),
    ...(session.groundingBillingBlocked ? { groundingBillingBlocked: true } : {}),
    ...(projectBillingBlocked ? { projectBillingBlocked: true } : {}),
    toolExecutionLog: toolBudget.logs,
    httpAttempts,
    budgetSummary,
    sourceMode,
    ...(partialResult ? { partialResult } : {}),
    ...(failureDomains.size > 0 ? { failureDomains: [...failureDomains] } : {}),
    engineOutcomes,
    ...(channelExtractionNote ? { channelExtractionNote } : {}),
    ...(errorKind ? { errorKind } : {}),
    ...(errorMessage ? { errorMessage } : {}),
    completedAt: Date.now(),
  };
}

const SCRIPT_AUDIT_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    overallScore: { type: 'integer' },
    humanScore: { type: 'integer' },
    rhythmScore: { type: 'integer' },
    epistemicScore: { type: 'integer' },
    ttsScore: { type: 'integer' },
    verdictLabelFa: { type: 'string' },
    summaryFa: { type: 'string' },
    issues: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          severity: { type: 'string', enum: ['critical', 'warning', 'info'] },
          category: {
            type: 'string',
            enum: ['human', 'rhythm', 'epistemic', 'cosyvoice', 'structure'],
          },
          titleFa: { type: 'string' },
          detailFa: { type: 'string' },
          example: { type: 'string' },
        },
        required: ['severity', 'category', 'titleFa', 'detailFa'],
      },
    },
    fixPromptEn: { type: 'string' },
  },
  required: [
    'overallScore',
    'humanScore',
    'rhythmScore',
    'epistemicScore',
    'ttsScore',
    'verdictLabelFa',
    'summaryFa',
    'issues',
    'fixPromptEn',
  ],
};

export async function runGeminiScriptAudit(
  input: {
    scriptText: string;
    topic?: string;
    geminiApiKey: string;
    groqApiKey?: string;
    aiProviderMode?: AiProviderMode;
    groqModel?: string;
    selectedModel?: string;
    discoveredModels?: readonly string[];
    pillar: ResolvedChannelPillarId;
    narrativeMode: ResolvedNarrativeModeId;
    productionLevel: ProductionLevelId;
    mode: string;
    tone: string;
    workflow: string;
    lengthLabel: string;
    audienceDepth: string;
    includeCosyVoicePlan: boolean;
    cosyVoiceCodes: readonly string[];
    localReport?: ScriptAuditReport | null;
    researchContext?: GeminiScriptAuditContext | null;
  },
  options?: {
    signal?: AbortSignal;
    callGemini?: (opts: GeminiCallOptions) => Promise<GeminiCallResult>;
    runGroqStructured?: (opts: GroqStructuredOptions) => Promise<GroqStructuredResult>;
  },
): Promise<GeminiScriptAuditResult> {
  const cleanScript = input.scriptText.trim();
  if (!cleanScript) {
    throw new Error('ابتدا متن اسکریپت یا خروجی هوش مصنوعی را بچسبانید.');
  }

  const geminiKey = input.geminiApiKey.trim();
  const groqKey = (input.groqApiKey ?? '').trim();
  const aiProviderMode: AiProviderMode = input.aiProviderMode ?? 'auto';
  const groqModel = (input.groqModel ?? GROQ_DEFAULT_MODEL).trim() || GROQ_DEFAULT_MODEL;

  if (aiProviderMode === 'gemini' && !geminiKey) {
    throw new Error('ابتدا کلید Gemini API را در تنظیمات ذخیره کنید.');
  }
  if (aiProviderMode === 'groq' && !groqKey) {
    throw new Error('ابتدا کلید Groq API را در تنظیمات ذخیره کنید.');
  }
  if (aiProviderMode === 'auto' && !geminiKey && !groqKey) {
    throw new Error('ابتدا کلید Gemini یا Groq API را در تنظیمات ذخیره کنید.');
  }

  const useGroqFirst =
    aiProviderMode === 'groq' || (aiProviderMode === 'auto' && !geminiKey && Boolean(groqKey));
  let auditProviderUsed: AiProviderId = useGroqFirst ? 'groq' : 'gemini';
  const callGemini = options?.callGemini ?? generateWithGemini;
  const callGroqStructured = options?.runGroqStructured ?? generateWithGroqStructured;
  const session = createGeminiSession();
  const systemInstruction = [
    buildGeminiChannelContext({
      pillar: input.pillar,
      narrativeMode: input.narrativeMode,
      productionLevel: input.productionLevel,
    }),
    buildGeminiHumanizerRules(),
  ]
    .filter(Boolean)
    .join('\n\n');

  const localSummary = input.localReport
    ? `Local deterministic pre-audit: overall=${input.localReport.overallScore}, human=${input.localReport.humanScore}, rhythm=${input.localReport.rhythmScore}, epistemic=${input.localReport.epistemicScore}, tts=${input.localReport.ttsScore}, words=${input.localReport.wordCount}, contractions=${input.localReport.contractionCount}.`
    : 'No local pre-audit provided.';

  const ctx = input.researchContext;
  const researchContextBlock = ctx
    ? [
        'VERIFIED PROJECT RESEARCH CONTEXT (CHECK FACTUAL & ANGLE CONSISTENCY AGAINST THIS):',
        ctx.unfairAdvantageAngle
          ? `- Target Differentiated Angle: ${ctx.unfairAdvantageAngle}`
          : '',
        ctx.keyFacts && ctx.keyFacts.length > 0
          ? `- Verified Mechanisms / Facts:\n${ctx.keyFacts
              .slice(0, 6)
              .map((f) => `  * ${f}`)
              .join('\n')}`
          : '',
        ctx.misconceptions && ctx.misconceptions.length > 0
          ? `- Misconceptions to Avoid Repeating:\n${ctx.misconceptions
              .slice(0, 4)
              .map((m) => `  * ${m}`)
              .join('\n')}`
          : '',
        ctx.verifiedUrls && ctx.verifiedUrls.length > 0
          ? `- Verified Reference URLs: ${ctx.verifiedUrls.slice(0, 6).join(' | ')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n')
    : '';

  const prompt = [
    `Deeply audit this YouTube space-science script${input.topic ? ` for topic "${input.topic}"` : ''}.`,
    `Expected format: mode=${input.mode}, tone=${input.tone}, workflow=${input.workflow}, length=${input.lengthLabel}, audienceDepth=${input.audienceDepth}.`,
    'Check Channel Identity V2.1 fidelity (cinematic Space Science Entertainment, NOT dry textbook), epistemic honesty (Show How We Know + What We Know/Means/Still Don’t Know), multi-topic numbers/units/error-bars accuracy, 10-dimension Red Team weaknesses, 2025/2026 YouTube SEO/monetization safety (Inauthentic Content, Altered disclosure, EDSA, ESA-Webb attribution), humanizer/burstiness thresholds, and generic TTS speakability (clean spoken flow, zero [PAUSE], no unpronounceable tags). Do NOT select CosyVoice A-Q codes or emit CosyVoice delivery instructions; CosyVoice master rules remain local to the production prompt compiler.',
    localSummary,
    researchContextBlock,
    '',
    'SCRIPT TO AUDIT:',
    cleanScript.slice(0, 24_000),
    '',
    'Return STRICT JSON ONLY with this exact schema:',
    JSON.stringify({
      overallScore: 78,
      humanScore: 75,
      rhythmScore: 80,
      epistemicScore: 74,
      ttsScore: 82,
      verdictLabelFa: 'برچسب کوتاه فارسی درباره وضعیت اسکریپت',
      summaryFa: 'جمع‌بندی کوتاه و صریح فارسی درباره نقاط قوت و ضعف اصلی متن',
      issues: [
        {
          severity: 'warning',
          category: 'human',
          titleFa: 'عنوان کوتاه مشکل',
          detailFa: 'توضیح دقیق و کاربردی به فارسی',
          example: 'exact quote from script',
        },
      ],
      fixPromptEn:
        'Complete, surgical, ready-to-paste English prompt telling the external AI exactly what lines/issues to fix while passing all 10 Red Team dimensions (>=8.5/10), 2025/2026 YouTube SEO hierarchy, generic TTS speakability (ZERO [PAUSE]), and preserving exact spoken-text parity between the two output files.',
    }),
  ].join('\n');

  let parsed: Record<string, unknown> | null = null;
  let modelUsed = groqModel;
  let fallbackHistory: GeminiFallbackEvent[] = [];

  const runGroqAudit = async () => {
    const gRes = await callGroqStructured({
      apiKey: groqKey,
      model: groqModel,
      systemInstruction,
      prompt,
      schemaName: 'script_audit_result',
      jsonSchema: SCRIPT_AUDIT_JSON_SCHEMA,
      reasoningEffort: 'low',
      maxCompletionTokens: GROQ_STAGE_BUDGETS.script_audit.maxCompletionTokens,
      signal: options?.signal,
    });
    parsed = gRes.parsedJson;
    modelUsed = gRes.model || groqModel;
  };

  if (useGroqFirst) {
    await runGroqAudit();
  } else {
    try {
      const res = await callGemini({
        apiKey: geminiKey,
        systemInstruction,
        prompt,
        selectedModel: input.selectedModel,
        discoveredModels: input.discoveredModels,
        jsonMode: true,
        thinkingMode: 'low',
        maxOutputTokens: 6144,
        session,
        signal: options?.signal,
      });
      parsed = asRecord(extractJsonFromGeminiText(res.text));
      modelUsed = res.model;
      fallbackHistory = res.fallbackHistory;
    } catch (err) {
      if (aiProviderMode === 'auto' && groqKey && isGeminiErrorFailoverEligible(err)) {
        await runGroqAudit();
        auditProviderUsed = 'groq';
      } else {
        throw err;
      }
    }
  }

  const parsedRecord: Record<string, unknown> | null = parsed;
  const rawIssues = parsedRecord?.issues;
  const issues: GeminiScriptAuditIssue[] = Array.isArray(rawIssues)
    ? rawIssues
        .map((item): GeminiScriptAuditIssue | null => {
          const r = asRecord(item);
          if (!r) return null;
          const titleFa = safeStr(r.titleFa).trim();
          if (!titleFa) return null;
          const severityRaw = safeStr(r.severity, 'warning');
          const severity: GeminiScriptAuditIssue['severity'] =
            severityRaw === 'critical' || severityRaw === 'info' ? severityRaw : 'warning';
          const categoryRaw = safeStr(r.category, 'human');
          const category: GeminiScriptAuditIssue['category'] =
            categoryRaw === 'rhythm' ||
            categoryRaw === 'epistemic' ||
            categoryRaw === 'cosyvoice' ||
            categoryRaw === 'structure'
              ? categoryRaw
              : 'human';
          const example = safeStr(r.example).trim();
          return {
            severity,
            category,
            titleFa,
            detailFa: safeStr(r.detailFa).trim(),
            example: example || undefined,
          };
        })
        .filter((x): x is GeminiScriptAuditIssue => x !== null)
        .slice(0, 12)
    : [];

  return {
    overallScore: clampScore(parsedRecord?.overallScore, input.localReport?.overallScore ?? 70),
    humanScore: clampScore(parsedRecord?.humanScore, input.localReport?.humanScore ?? 70),
    rhythmScore: clampScore(parsedRecord?.rhythmScore, input.localReport?.rhythmScore ?? 70),
    epistemicScore: clampScore(parsedRecord?.epistemicScore, input.localReport?.epistemicScore ?? 70),
    ttsScore: clampScore(parsedRecord?.ttsScore, input.localReport?.ttsScore ?? 70),
    verdictLabelFa:
      typeof parsedRecord?.verdictLabelFa === 'string' && parsedRecord.verdictLabelFa.trim()
        ? parsedRecord.verdictLabelFa.trim()
        : `تحلیل عمیق با ${auditProviderUsed === 'groq' ? 'Groq' : 'هوش مصنوعی'} تکمیل شد.`,
    summaryFa:
      typeof parsedRecord?.summaryFa === 'string' && parsedRecord.summaryFa.trim()
        ? parsedRecord.summaryFa.trim()
        : 'بررسی هوش مصنوعی روی ساختار، لحن انسانی، صداقت علمی و سازگاری CosyVoice انجام شد.',
    issues,
    fixPromptEn:
      typeof parsedRecord?.fixPromptEn === 'string' ? parsedRecord.fixPromptEn.trim() : '',
    modelUsed,
    fallbackHistory,
    providerUsed: auditProviderUsed,
  };
}
