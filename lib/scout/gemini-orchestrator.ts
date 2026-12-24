import {
  detectChannelPillarDetailed,
  detectNarrativeMode,
  getChannelPillarMeta,
  getNarrativeModeMeta,
  getProductionLevelMeta,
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
  type GeminiContent,
  type GeminiContentPart,
  type GeminiFallbackEvent,
  type GroundedSource,
} from './gemini-client';
import {
  buildGeminiChannelContext,
  buildGeminiHumanizerRules,
  buildGeminiQualityPolicy,
  buildGeminiTabsCatalog,
} from './gemini-context';
import {
  GEMINI_TOOL_DECLARATIONS,
  createEmptyToolSnapshotCollector,
  createGeminiToolBudget,
  executeGeminiToolCall,
} from './gemini-tools';
import {
  buildFourEngineSnapshot,
  createSingleFlightRunner,
  formatFourEngineSnapshotForGemini,
} from './four-engine-research';
import { createTtlCache } from './gemini-quota-manager';
import type { ScienceSearchParams, ScienceSearchResult } from './science-search';
import type {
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
  isAndroid?: boolean;
}

export interface GeminiOrchestratorDeps {
  callGemini?: (opts: GeminiCallOptions) => Promise<GeminiCallResult>;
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
    const id = (channelId ?? '').trim();
    if (!/^UC[a-zA-Z0-9_-]{22}$/.test(id)) return;
    if (NOISE_CHANNEL_RE.test(title)) return;
    if (subs > 0 && subs < 5_000) return;

    const existing = byId.get(id);
    if (existing) {
      existing.appearances += 1;
      if (views > existing.maxViews) existing.maxViews = views;
      if (subs > existing.subscribers) existing.subscribers = subs;
      if (breakout > existing.maxBreakout) existing.maxBreakout = breakout;
      existing.sources.add(source);
      if (!existing.title && title) existing.title = title;
      return;
    }
    byId.set(id, {
      channelId: id,
      title: title.trim() || id,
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
    const rawId = safeStr(row['Channel ID'] ?? row.channel_id ?? row.channelId).trim();
    const f = extractPythonRowFields(row);
    const views = parseCompactCountNumber(f.views);
    const subs = parseCompactCountNumber(f.subscribers);
    const breakout = Number.parseFloat(f.breakout.replace(/x/i, '')) || 0;
    upsert(rawId, f.channel, 'Python', views, subs, breakout);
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

const DEFAULT_MAX_HTTP_ATTEMPTS_PER_RUN = 8;
const DEFAULT_MAX_REFINEMENT_CYCLES = 2;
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

function normalizeInitialResearchPlan(
  raw: unknown,
  fallback: GeminiInitialResearchPlan,
): GeminiInitialResearchPlan {
  const r = asRecord(raw);
  if (!r) return fallback;
  const planObj = asRecord(r.initialPlan) ?? r;
  const topicInterpretation = safeStr(planObj.topicInterpretation).trim();
  const disambiguationRisk = safeStr(planObj.disambiguationRisk).trim();
  const initialYoutubeQuery = safeStr(planObj.initialYoutubeQuery).trim();
  const initialRadarQuery = safeStr(planObj.initialRadarQuery).trim();
  const initialPythonTopic =
    planObj.initialPythonTopic === null
      ? null
      : safeStr(planObj.initialPythonTopic).trim() || fallback.initialPythonTopic;
  const expectedChannelTypes = toStringList(planObj.expectedChannelTypes, 5);
  const groundingQueriesPlanned = toStringList(planObj.groundingQueriesPlanned, 5);
  const sufficiencyTarget = safeStr(planObj.sufficiencyTarget).trim();
  const rationaleFa = safeStr(planObj.rationaleFa).trim();

  return {
    topicInterpretation: topicInterpretation || fallback.topicInterpretation,
    disambiguationRisk: disambiguationRisk || fallback.disambiguationRisk,
    initialYoutubeQuery: initialYoutubeQuery || fallback.initialYoutubeQuery,
    initialRadarQuery: initialRadarQuery || fallback.initialRadarQuery,
    initialPythonTopic,
    expectedChannelTypes:
      expectedChannelTypes.length > 0 ? expectedChannelTypes : fallback.expectedChannelTypes,
    groundingQueriesPlanned:
      groundingQueriesPlanned.length > 0
        ? groundingQueriesPlanned
        : fallback.groundingQueriesPlanned,
    sufficiencyTarget: sufficiencyTarget || fallback.sufficiencyTarget,
    ...(rationaleFa
      ? { rationaleFa }
      : fallback.rationaleFa
        ? { rationaleFa: fallback.rationaleFa }
        : {}),
  };
}

function looksLikeSynthesisObject(obj: Record<string, unknown> | null): boolean {
  if (!obj) return false;
  return Boolean(
    Array.isArray(obj.webFindings) ||
    Array.isArray(obj.acceptedVideos) ||
    asRecord(obj.competitorAnalysis) ||
    asRecord(obj.contentOpportunity) ||
    asRecord(obj.recommendedPackaging) ||
    asRecord(obj.episodeBrief),
  );
}

function buildResearchDirectorSystemPrompt(params: {
  pillar: ResolvedChannelPillarId;
  narrativeMode: ResolvedNarrativeModeId;
  productionLevel: ProductionLevelId;
  mode: string;
  tone: string;
  lengthLabel: string;
  audienceDepth: string;
  voiceCard?: string;
  customFocus?: string;
  isAndroid: boolean;
  hasYouTubeApiKey: boolean;
}): string {
  const pillarMeta = getChannelPillarMeta(params.pillar);
  const modeMeta = getNarrativeModeMeta(params.narrativeMode);
  const prodMeta = getProductionLevelMeta(params.productionLevel);
  return [
    'You are the Active Research Director for MOHSEN SCOUT.',
    'YOUR ROLE: Plan disambiguated queries/filters, execute the 4 internal YouTube engines + `fetch_video_intelligence` iteratively via Native Function Calling, inspect returned numbers/metrics without overwriting or mixing Radar baselines, verify science via Google Search grounding, and synthesize structured research intelligence.',
    'STRICT BOUNDARY: Do NOT write the final English production prompt or either script file (`cosyvoice_production_script.txt` / `clean_tts_script.txt`). The app compiles the complete production prompt locally.',
    `Active Channel Pillar: ${pillarMeta.enLabel} | Narrative Mode: ${modeMeta.enLabel} | Production Level: ${prodMeta.enLabel}`,
    `Target Format: mode=${params.mode}, tone=${params.tone}, length=${params.lengthLabel}, audienceDepth=${params.audienceDepth}`,
    params.customFocus?.trim() ? `Creator Focus: ${params.customFocus.trim()}` : '',
    '',
    buildGeminiChannelContext({
      pillar: params.pillar,
      narrativeMode: params.narrativeMode,
      productionLevel: params.productionLevel,
      voiceCard: params.voiceCard,
    }),
    '',
    buildGeminiTabsCatalog(params.isAndroid, { hasYouTubeApiKey: params.hasYouTubeApiKey }),
    '',
    buildGeminiQualityPolicy(),
    '',
    buildGeminiHumanizerRules(),
    '',
    'WORKFLOW:',
    '1. PLAN & DISPATCH: Output a concise `initialPlan` JSON object (`topicInterpretation`, `disambiguationRisk`, `initialYoutubeQuery`, `initialRadarQuery`, `initialPythonTopic`, `expectedChannelTypes`, `groundingQueriesPlanned`, `sufficiencyTarget`) AND call initial internal engines (`search_youtube_videos`, `run_opportunity_radar`, plus `run_python_scout` on Android) in the same first turn.',
    '2. INSPECT & DRILL DOWN: Examine real returned videoIds, metrics, and UC... channelIds. Then call `analyze_youtube_channel` on 1-3 strong relevant channels (`UC...` from results or verified `@handles`) and `fetch_video_intelligence` on up to 3 strategic breakout/competitor videos.',
    '3. BOUNDED REFINEMENT (max 2 refinement cycles): Only re-query an engine if results were thin, noisy/off-topic (homonyms), or missing competitor angle depth. Use complementary queries rather than repeating identical parameters.',
    '4. SYNTHESIS JSON: Once research is sufficient (no more tool calls needed), return STRICT JSON ONLY matching the synthesis schema (`webFindings`, `externalVideoCandidates`, `competitorAnalysis`, `contentOpportunity`, `recommendedPackaging`, `acceptedVideos`, `acceptedChannels`, `rejectedItems`, `episodeBrief`, `qualityPassed`, `completenessNoteFa`, `dataLimitations`, `externalSearchQueries`). Keep `acceptedNews: []` and `acceptedYouTubeUpdates: []`.',
  ]
    .filter(Boolean)
    .join('\n');
}

function buildFourEngineGeminiSystemPrompt(params: {
  pillar: ResolvedChannelPillarId;
  narrativeMode: ResolvedNarrativeModeId;
  productionLevel: ProductionLevelId;
  mode: string;
  tone: string;
  lengthLabel: string;
  audienceDepth: string;
  voiceCard?: string;
  customFocus?: string;
}): string {
  const pillarMeta = getChannelPillarMeta(params.pillar);
  const modeMeta = getNarrativeModeMeta(params.narrativeMode);
  const prodMeta = getProductionLevelMeta(params.productionLevel);
  return [
    'You are the live scientific research & competitor-intelligence engine for MOHSEN SCOUT.',
    'YOUR ROLE: Analyze the complete MULTI-RUN FOUR-ENGINE internal research snapshot (YouTube Search, Opportunity Radar with independent per-run baselines, Python Scout, Channel Analyzer, Video Intelligence) AND grounded web sources.',
    'STRICT BOUNDARY: Do NOT write the final production prompt or either script file (cosyvoice_production_script.txt / clean_tts_script.txt). The app compiles the complete production prompt locally.',
    `Active Channel Pillar: ${pillarMeta.enLabel} | Narrative Mode: ${modeMeta.enLabel} | Production Level: ${prodMeta.enLabel}`,
    `Target Format: mode=${params.mode}, tone=${params.tone}, length=${params.lengthLabel}, audienceDepth=${params.audienceDepth}`,
    params.customFocus?.trim() ? `Creator Focus: ${params.customFocus.trim()}` : '',
    '',
    buildGeminiChannelContext({
      pillar: params.pillar,
      narrativeMode: params.narrativeMode,
      productionLevel: params.productionLevel,
      voiceCard: params.voiceCard,
    }),
    '',
    buildGeminiQualityPolicy(),
    '',
    'EVIDENCE & ANTI-HALLUCINATION RULES:',
    '- Prioritize primary institutional sources (NASA, ESA, JPL, STScI, NSO, EHT, CERN, ESO) and peer-reviewed journals (Nature, Science, ApJ, A&A, MNRAS).',
    '- arXiv preprints MUST be marked evidenceClassification="PREPRINT", isPreprint=true, peerReviewed=false. Never call a preprint peer-reviewed.',
    '- NEVER put YouTube URLs inside `webFindings`; place web-discovered YouTube benchmarks in `externalVideoCandidates` ONLY.',
    '- NEVER fabricate URLs, DOIs, video IDs, metrics, dates, quotes, or Radar `momentumScore`/`band` values. Keep missing numeric metrics strictly `null`.',
    '- Return STRICT JSON ONLY matching the requested schema (no markdown prose outside JSON).',
  ]
    .filter(Boolean)
    .join('\n');
}

function buildDefaultSearchQueries(topic: string, q: string): string[] {
  return [
    `${q} NASA ESA JPL official release`,
    `${q} peer-reviewed paper ApJ Nature Science`,
    `${q} site:arxiv.org astro-ph`,
    `"${topic}" recent scientific measurements 2025 2026`,
  ];
}

function buildSynthesisSchemaPrompt(params: {
  topic: string;
  input: GeminiResearchInput;
  snapshotJson: string;
  groundingBriefText: string;
  groundedSources: readonly GroundedSource[];
}): string {
  return [
    `TOPIC: "${params.topic}"`,
    params.input.manualBrief?.trim() ? `CREATOR BRIEF: ${params.input.manualBrief.trim()}` : '',
    params.input.selectedAngle?.trim()
      ? `SELECTED ANGLE: ${params.input.selectedAngle.trim()}`
      : '',
    params.input.customFocus?.trim() ? `CUSTOM FOCUS: ${params.input.customFocus.trim()}` : '',
    `SETTINGS: mode=${params.input.mode}, workflow=${params.input.workflow}, tone=${params.input.tone}, length=${params.input.lengthLabel}, audienceDepth=${params.input.audienceDepth}, webVerification=${params.input.requireWebVerification !== false}`,
    '',
    'COMPLETE MULTI-RUN FOUR-ENGINE RESEARCH SNAPSHOT (preserve separate per-run Radar baselines, full Python columns, full Channel metrics, and Video Intelligence captions vs description):',
    params.snapshotJson,
    params.groundingBriefText
      ? `\nGROUNDED WEB RESEARCH NOTES:\n${params.groundingBriefText.slice(0, 6000)}`
      : '',
    params.groundedSources.length > 0
      ? `\nVERIFIED GROUNDING SOURCES (cite ONLY from these URLs for scientific webFindings):\n${params.groundedSources.map((s) => `- ${s.title} | ${s.url}`).join('\n')}`
      : '',
    '',
    'TASKS:',
    '1. Synthesize primary scientific releases and papers into `webFindings` using exact `evidenceClassification`, `isPreprint`, and `peerReviewed` flags. NEVER place YouTube links in `webFindings`.',
    '2. Record any web-discovered YouTube videos (NOT already in the 4 internal engines) in `externalVideoCandidates` (url/videoId/title/channel/note only; never fabricate metrics or Radar momentumScore).',
    '3. Curate internal engine benchmarks into `acceptedVideos` (exact `videoId`, exact `tab`), `acceptedChannels`, and noise/homonyms into `rejectedItems`.',
    '4. Return sharp `competitorAnalysis`, `contentOpportunity`, `recommendedPackaging`, `episodeBrief`, `dataLimitations`, and `externalSearchQueries`.',
    '5. Leave `acceptedNews` and `acceptedYouTubeUpdates` EMPTY (`[]`).',
    '',
    'Return STRICT JSON ONLY:',
    JSON.stringify({
      webFindings: [
        {
          title: 'Primary release or paper title',
          url: 'https://science.nasa.gov/...',
          sourceName: 'NASA',
          publishedOrYear: '2026',
          keyFact: 'Single concrete finding with units/uncertainty',
          epistemicStatus: 'measured',
          evidenceClassification: 'INSTITUTIONAL RELEASE',
          isPreprint: false,
          peerReviewed: false,
        },
      ],
      externalVideoCandidates: [
        {
          url: 'https://www.youtube.com/watch?v=...',
          title: 'Video discovered via web search',
          channel: 'Channel name',
          note: 'Why this external video adds angle context',
        },
      ],
      competitorAnalysis: {
        strongestBreakouts: ['Video title + breakout reason'],
        channelOutperformers: ['Channel + outlier metric'],
        commonTitlePatterns: ['Recurring title hook patterns'],
        contentSaturation: 'How crowded this topic is and where saturation sits',
        audienceSignals: ['What viewers reward based on views/velocity/comments'],
        overlookedGaps: ['Angles competitors missed or oversimplified'],
      },
      contentOpportunity: {
        competitorsAlreadyCovered: ['Covered baseline points'],
        oversimplifiedAreas: ['Simplified claims we can unpack accurately'],
        unansweredQuestions: ['Real audience questions left open'],
        differentiatedFinding: 'Most compelling scientific nuance',
        unfairAdvantageAngle: 'Single Show-How-We-Know angle',
        whyStronger: 'Why this beats current benchmark videos',
      },
      recommendedPackaging: {
        titleDirection: 'Strongest non-clickbait <60 char title',
        alternativeTitles: ['Option 2', 'Option 3'],
        thumbnailTension: '2D visual tension + 2-4 words (zero overlap with title)',
        openingHookConcept: 'Concrete 0-5s spoken/visual opener',
        firstScientificReveal: 'First real evidence reveal inside 30-45s',
        seoKeywords: ['primary keyword', 'secondary keyword'],
      },
      acceptedVideos: [
        {
          videoId: 'exactId',
          title: 'Exact title',
          channel: 'Exact channel',
          tab: 'youtubeSearch',
          views: '123456',
          subscribers: '50000',
          viewsPerSub: '2.4x',
          publishedAt: '2026-01-01',
          reason: 'Relevant benchmark',
          url: 'https://www.youtube.com/watch?v=exactId',
        },
      ],
      acceptedChannels: [
        {
          input: 'UC...',
          channelId: 'UC...',
          title: 'Exact channel title',
          subscribers: 50000,
          medianViews: 20000,
          uploadsPerMonth: 4,
          topOutliers: ['Outlier title'],
          winningTitleWords: ['keyword'],
          reason: 'Relevant authority channel',
        },
      ],
      rejectedItems: [
        {
          tab: 'youtubeSearch',
          label: 'Irrelevant title',
          idOrHandle: 'badId',
          reason: 'Short noise reason',
        },
      ],
      episodeBrief: {
        unfairAdvantageAngle: 'Show-How-We-Know angle',
        keyPhysicalMechanisms: ['Mechanism 1'],
        commonMisconceptions: ['Myth 1'],
        openQuestions: ['Open question 1'],
        recommendedTitles: ['Title 1', 'Title 2'],
        recommendedHooks: ['Hook 1'],
        seoPrimaryKeywords: ['keyword'],
        disambiguatedSearchQueries: ['search query'],
        persianSummaryFa: 'جمع‌بندی کوتاه فارسی درباره فرصت محتوایی و وضعیت منابع علمی',
      },
      qualityPassed: true,
      completenessNoteFa: 'ارزیابی کوتاه فارسی از کفایت منابع و محدودیت‌های داده',
      dataLimitations: ['Any engine skip, null metric, cache, or web grounding limitation'],
      externalSearchQueries: ['Exact verification query for NASA/ESA/arXiv/journal'],
    }),
  ]
    .filter(Boolean)
    .join('\n');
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

export async function runGeminiOrchestratedResearch(
  input: GeminiResearchInput,
  options?: {
    signal?: AbortSignal;
    onProgress?: (progress: GeminiResearchProgress) => void;
    deps?: GeminiOrchestratorDeps;
    enableFunctionCalling?: boolean;
    maxHttpAttempts?: number;
  },
): Promise<GeminiResearchResult> {
  const topic = input.topic.trim();
  if (!topic) throw new Error('موضوع پروژه نمی‌تواند خالی باشد.');
  if (!input.geminiApiKey.trim()) {
    throw new Error('ابتدا کلید Gemini API را در بخش تنظیمات ذخیره کنید.');
  }
  if (options?.signal?.aborted) {
    const abortErr = new Error('تحقیق هوشمند Gemini لغو شد.');
    abortErr.name = 'AbortError';
    throw abortErr;
  }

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
  const preferredDuration: Options['duration'] = input.mode === 'short' ? 'short' : 'long';
  const hasExplicitDuration = input.mode === 'short' || input.mode === 'long';
  const hasExplicitLanguage = input.searchLanguage === 'en' || input.searchLanguage === 'fa';
  const explicitDays =
    typeof input.searchDays === 'number' &&
    Number.isFinite(input.searchDays) &&
    input.searchDays > 0
      ? Math.round(input.searchDays)
      : undefined;
  const hasExplicitDays = explicitDays !== undefined;
  const searchLang: Options['language'] = hasExplicitLanguage ? input.searchLanguage : 'en';
  const searchRegion: Options['regionCode'] = input.searchRegion ?? '';
  const searchDays = explicitDays ?? 365;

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
    days: Math.min(searchDays, 180),
    count: 30,
    language: searchLang,
    regionCode: searchRegion,
  };
  const pythonSince: GeminiPythonScoutPlan['since'] = !hasExplicitDays
    ? 'year'
    : searchDays <= 1
      ? 'today'
      : searchDays <= 7
        ? 'week'
        : searchDays <= 31
          ? 'month'
          : 'year';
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
  const maxRefinementCycles =
    typeof input.maxRounds === 'number' && Number.isFinite(input.maxRounds)
      ? Math.max(1, Math.min(3, Math.round(input.maxRounds)))
      : DEFAULT_MAX_REFINEMENT_CYCLES;

  const warnings: string[] = [];
  const pushUniqueWarn = (msg: string) => {
    if (!warnings.includes(msg)) warnings.push(msg);
  };

  const callGemini = options?.deps?.callGemini ?? generateWithGemini;
  const session = createGeminiSession({ maxHttpAttempts });
  let localCallCount = 0;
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

  let effectiveDiscoveredModels: string[] = [...(input.discoveredModels ?? [])];
  let discoveredModelsUsed: string[] | undefined;
  let effectiveSelectedModel = input.selectedModel ?? 'auto';
  const discoverFn =
    options?.deps?.discoverModels ?? (options?.deps?.callGemini ? undefined : discoverGeminiModels);

  if (effectiveDiscoveredModels.length === 0 && discoverFn) {
    try {
      const found = await discoverFn(input.geminiApiKey, { signal: options?.signal });
      if (found.length > 0) {
        effectiveDiscoveredModels = found;
        discoveredModelsUsed = found;
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') throw err;
    }
  }

  if (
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
  const toolBudget = createGeminiToolBudget();

  const toolCtx = {
    topic,
    manualBrief: input.manualBrief,
    selectedAngle: input.selectedAngle,
    youtubeApiKey: ytKey,
    geminiApiKey: input.geminiApiKey,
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
    ) => {
      if (customFetchIntel) return customFetchIntel(video, opts);
      return defaultFetchVideoIntel(video, opts);
    },
  };

  const defaultExternalQueries = buildDefaultSearchQueries(topic, disambiguatedQuery);
  const defaultInitialPlan: GeminiInitialResearchPlan = {
    topicInterpretation: `Space-science investigation on "${topic}"`,
    disambiguationRisk: 'General entertainment, music, gaming, or brand homonyms',
    initialYoutubeQuery: disambiguatedQuery,
    initialRadarQuery: disambiguatedQuery,
    initialPythonTopic: isAndroid ? disambiguatedQuery : null,
    expectedChannelTypes: ['Space-science documentary explainers', 'Astrophysics channels'],
    groundingQueriesPlanned: defaultExternalQueries,
    sufficiencyTarget:
      'Cover 4 internal engines + 1-3 authority channels + primary scientific sources',
  };

  let initialPlan: GeminiInitialResearchPlan = { ...defaultInitialPlan };
  let orchestrationMode: 'function_calling' | 'json_fallback' =
    options?.enableFunctionCalling === false ? 'json_fallback' : 'function_calling';
  let stopReason: GeminiStopReason = 'completed';
  let refinementCyclesCompleted = 0;
  let roundsCompleted = 0;
  let sufficiencyMet = false;

  let modelUsed = '';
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

  let parsedObj: Record<string, unknown> | null = null;
  let groundingBriefText = '';
  let callSucceeded = false;
  let fallbackUsed = false;
  let fallbackReason: string | undefined;
  let functionCallingOutcome: GeminiResearchResult['functionCallingOutcome'];
  let projectBillingBlocked = false;
  let logicalGeminiTurns = 0;
  let functionCallInvocations = 0;

  const runDeterministicInternalFallbackEngines = async (reason: string) => {
    fallbackUsed = true;
    fallbackReason = fallbackReason ?? reason;
    if (!hasYouTubeKey) {
      collector.pythonSkippedReason = 'YouTube Data API key not configured';
      pushUniqueWarn(
        'کلید YouTube Data API تنظیم نشده است؛ ۴ موتور داخلی اجرا نشدند و فقط تحقیق زنده وب Gemini انجام می‌شود.',
      );
      return;
    }
    pushUniqueWarn(
      `مسیر Fallback قطعی فعال شد (${reason})؛ کوئری‌ها و فیلترهای پیش‌فرض برنامه به‌جای انتخاب ابزار Gemini اجرا شدند.`,
    );
    options?.onProgress?.({
      stage: 'execute_engines',
      round: 1,
      maxRounds: maxRefinementCycles + 1,
      messageFa: `اجرای موتورهای داخلی در مسیر Fallback (یوتیوب، رادار${isAndroid ? '، پایتون اسکات' : ''})…`,
      progressPct: 30,
      activeModel: modelUsed || undefined,
    });
    const fallbackExecOpts = { executionSource: 'fallback' as const };
    const initialCalls = [
      executeGeminiToolCall(
        {
          name: 'search_youtube_videos',
          args: { query: initialPlan.initialYoutubeQuery, ...ytOptions },
        },
        toolCtx,
        fallbackExecOpts,
      ),
      executeGeminiToolCall(
        {
          name: 'run_opportunity_radar',
          args: {
            query: initialPlan.initialRadarQuery,
            order: radarOptions.order,
            duration: radarOptions.duration,
            days: radarOptions.days,
            count: radarOptions.count,
            language: radarOptions.language,
          },
        },
        toolCtx,
        fallbackExecOpts,
      ),
      ...(isAndroid
        ? [
            executeGeminiToolCall(
              {
                name: 'run_python_scout',
                args: {
                  topic: initialPlan.initialPythonTopic || disambiguatedQuery,
                  since: pythonPlan.since,
                  length: pythonPlan.length,
                  sort: pythonPlan.sort,
                  maxResults: pythonPlan.maxResults,
                },
              },
              toolCtx,
              fallbackExecOpts,
            ),
          ]
        : [
            executeGeminiToolCall(
              {
                name: 'run_python_scout',
                args: { topic: disambiguatedQuery },
              },
              toolCtx,
              fallbackExecOpts,
            ),
          ]),
    ];
    await Promise.all(initialCalls);

    if (
      collector.radarAnalysis &&
      collector.radarAnalysis.candidates.length === 0 &&
      !options?.signal?.aborted
    ) {
      pushUniqueWarn(
        'فیلتر رادار فرصت در مسیر Fallback نتیجه خالی داد؛ یک جستجوی جبرانی با بازه زمانی و مدت وسیع‌تر (duration=any, days=365) اجرا شد.',
      );
      await executeGeminiToolCall(
        {
          name: 'run_opportunity_radar',
          args: {
            query: initialPlan.initialRadarQuery,
            order: 'relevance',
            duration: 'any',
            days: 365,
            count: 30,
            language: '',
          },
        },
        toolCtx,
        fallbackExecOpts,
      );
    }

    const tempRaw: GeminiTabRawSnapshot = {
      youtubeVideos: collector.youtubeVideos,
      radarAnalysis: collector.radarAnalysis,
      channelAnalyses: collector.channelAnalyses,
      channelErrors: collector.channelErrors,
      pythonResponse: collector.pythonResponse,
      scienceResult: null,
    };
    const targets = discoverTopChannelsFromSnapshot(tempRaw, 3).map((d) => d.channelId);
    if (targets.length > 0 && !options?.signal?.aborted) {
      options?.onProgress?.({
        stage: 'channel_analysis',
        round: 1,
        maxRounds: maxRefinementCycles + 1,
        messageFa: `تحلیل ${targets.length} کانال مرجع کشف‌شده از نتایج واقعی (Fallback)…`,
        progressPct: 48,
        activeModel: modelUsed || undefined,
      });
      await executeGeminiToolCall(
        { name: 'analyze_youtube_channel', args: { targets } },
        toolCtx,
        fallbackExecOpts,
      );
    }
  };

  // ── PHASE 1-3: REAL BOUNDED NATIVE FUNCTION CALLING RESEARCH DIRECTOR ──
  const directorSystemPrompt = buildResearchDirectorSystemPrompt({
    pillar: resolvedPillar,
    narrativeMode: resolvedNarrativeMode,
    productionLevel: input.productionLevel,
    mode: input.mode,
    tone: input.tone,
    lengthLabel: input.lengthLabel,
    audienceDepth: input.audienceDepth,
    voiceCard: input.voiceCard,
    customFocus: input.customFocus,
    isAndroid,
    hasYouTubeApiKey: hasYouTubeKey,
  });

  const allowSearchGrounding = input.requireWebVerification !== false && !session.groundingBlocked;

  const initialDirectorPrompt = [
    `RESEARCH MISSION FOR TOPIC: "${topic}"`,
    input.manualBrief?.trim() ? `CREATOR BRIEF: ${input.manualBrief.trim()}` : '',
    input.selectedAngle?.trim() ? `SELECTED ANGLE: ${input.selectedAngle.trim()}` : '',
    input.customFocus?.trim() ? `CUSTOM FOCUS: ${input.customFocus.trim()}` : '',
    `SETTINGS: mode=${input.mode}, workflow=${input.workflow}, tone=${input.tone}, length=${input.lengthLabel}, audienceDepth=${input.audienceDepth}, isAndroid=${isAndroid}, hasYouTubeApiKey=${hasYouTubeKey}, webVerification=${input.requireWebVerification !== false}`,
    `SUGGESTED FILTERS: duration=${preferredDuration}, days=${searchDays}, language=${searchLang}, region=${searchRegion || 'global'}`,
    '',
    'STEP 1 NOW:',
    'Output a concise `initialPlan` JSON object (`topicInterpretation`, `disambiguationRisk`, `initialYoutubeQuery`, `initialRadarQuery`, `initialPythonTopic`, `expectedChannelTypes`, `groundingQueriesPlanned`, `sufficiencyTarget`) AND call the initial internal engines via Function Calling (`search_youtube_videos`, `run_opportunity_radar`' +
      (isAndroid ? ', `run_python_scout`' : '') +
      ').',
    'Remember: Do NOT cite App News tabs. After receiving tool results, pick real UC.../handle channels with `analyze_youtube_channel` and up to 3 top videos with `fetch_video_intelligence`, refine only if needed (max 2 refinement cycles), then output final synthesis JSON.',
  ]
    .filter(Boolean)
    .join('\n');

  const conversation: GeminiContent[] = [
    { role: 'user', parts: [{ text: initialDirectorPrompt }] },
  ];

  let zeroNewYieldStreak = 0;
  let initialPlanExtracted = false;

  if (orchestrationMode === 'function_calling') {
    options?.onProgress?.({
      stage: 'plan',
      round: 1,
      maxRounds: maxRefinementCycles + 1,
      messageFa: 'برنامه‌ریزی استراتژیک کوئری‌ها و ابزارهای تحقیق توسط Gemini Director…',
      progressPct: 12,
    });

    try {
      const maxTurns = maxHttpAttempts;
      for (let turn = 0; turn < maxTurns; turn += 1) {
        if (options?.signal?.aborted) {
          stopReason = 'aborted';
          const abortErr = new Error('تحقیق هوشمند Gemini لغو شد.');
          abortErr.name = 'AbortError';
          throw abortErr;
        }

        const hasInitialEngines =
          collector.youtubeRuns.length > 0 ||
          collector.radarRuns.length > 0 ||
          collector.pythonRuns.length > 0;
        const needsSeparateGrounding =
          allowSearchGrounding && !session.groundingBlocked && allGroundedSources.length === 0;
        const reserveForTail = parsedObj ? 0 : needsSeparateGrounding ? 2 : 1;

        if (turn > 0 && session.httpAttempts >= maxHttpAttempts - reserveForTail) {
          stopReason = 'http_budget_reserved';
          break;
        }

        if (refinementCyclesCompleted >= maxRefinementCycles && hasInitialEngines) {
          const hasChannelsOrNoKey = !hasYouTubeKey || collector.channelRuns.length > 0;
          if (hasChannelsOrNoKey) {
            stopReason = 'max_refinement_cycles';
            break;
          }
        }

        roundsCompleted = turn + 1;
        logicalGeminiTurns += 1;
        const progressStage: GeminiResearchStage =
          turn === 0
            ? 'plan'
            : collector.channelRuns.length === 0 && hasInitialEngines
              ? 'channel_analysis'
              : 'refine_loop';
        options?.onProgress?.({
          stage: progressStage,
          round: Math.min(maxRefinementCycles + 1, turn + 1),
          maxRounds: maxRefinementCycles + 1,
          messageFa:
            turn === 0
              ? 'دریافت نقشه اولیه و فراخوانی ابزارهای داخلی از Gemini…'
              : progressStage === 'channel_analysis'
                ? 'تحلیل نتایج اولیه و بررسی کانال‌ها و ویدیوهای کلیدی…'
                : `چرخه بازبینی و تکمیل پژوهش (${refinementCyclesCompleted + 1}/${maxRefinementCycles})…`,
          progressPct: Math.min(68, 16 + turn * 14),
          activeModel: modelUsed || undefined,
        });

        const missingInitialTools: string[] = [];
        if (hasYouTubeKey) {
          if (collector.youtubeRuns.length === 0) missingInitialTools.push('search_youtube_videos');
          if (collector.radarRuns.length === 0) missingInitialTools.push('run_opportunity_radar');
          if (isAndroid && collector.pythonRuns.length === 0) {
            missingInitialTools.push('run_python_scout');
          }
        }
        const enforceInitialDispatch =
          missingInitialTools.length > 0 && turn <= 1 && !parsedObj;

        const res = await trackedCallGemini({
          apiKey: input.geminiApiKey,
          systemInstruction: directorSystemPrompt,
          prompt: initialDirectorPrompt,
          contents: conversation,
          selectedModel: effectiveSelectedModel,
          discoveredModels: effectiveDiscoveredModels,
          enableGoogleSearch: allowSearchGrounding && !session.groundingBlocked,
          functionDeclarations: GEMINI_TOOL_DECLARATIONS,
          toolConfig: enforceInitialDispatch
            ? {
                functionCallingConfig: {
                  mode: 'ANY',
                  allowedFunctionNames: missingInitialTools,
                },
              }
            : undefined,
          jsonMode: false,
          thinkingMode: 'low',
          taskTier: 'balanced',
          maxOutputTokens: 8192,
          session,
          signal: options?.signal,
          onModelAttempt: (m) => {
            modelUsed = m;
          },
        });

        callSucceeded = true;
        modelUsed = res.model || modelUsed;
        if (res.grounded && res.groundedSources.length > 0) grounded = true;
        if (res.groundingWarning) groundingWarning = res.groundingWarning;
        pushFallbackEvents(res.fallbackHistory);
        pushGroundedSources(res.groundedSources);
        allSearchQueries.push(...res.searchQueries);

        const textJson = asRecord(extractJsonFromGeminiText(res.text));
        if (
          res.text &&
          (res.grounded || res.groundedSources.length > 0) &&
          !looksLikeSynthesisObject(textJson)
        ) {
          groundingBriefText += `\n${res.text}`;
        }

        // Preserve verbatim rawContent (including thoughtSignature & functionCall.id)
        if (res.rawContent && res.rawContent.parts.length > 0) {
          conversation.push(res.rawContent);
        } else {
          const fallbackParts: GeminiContentPart[] = [];
          if (res.text) fallbackParts.push({ text: res.text });
          for (const fc of res.functionCalls ?? []) {
            fallbackParts.push({ functionCall: fc });
          }
          if (fallbackParts.length > 0) {
            conversation.push({ role: 'model', parts: fallbackParts });
          }
        }

        if (!initialPlanExtracted && textJson) {
          const maybePlan =
            asRecord(textJson.initialPlan) ??
            (!looksLikeSynthesisObject(textJson) ? textJson : null);
          if (maybePlan) {
            initialPlan = normalizeInitialResearchPlan(maybePlan, initialPlan);
            initialPlanExtracted = true;
          }
        }

        const calls = res.functionCalls ?? [];
        functionCallInvocations += calls.length;
        if (calls.length === 0) {
          if (hasYouTubeKey && missingInitialTools.length > 0) {
            // Model skipped calling required initial engines; nudge once for the exact missing tools before falling back.
            if (turn === 0 && session.httpAttempts < maxHttpAttempts - 2) {
              conversation.push({
                role: 'user',
                parts: [
                  {
                    text: `You have not executed all required internal engines yet. Call ${missingInitialTools.join(', ')} now via function calling before finalizing.`,
                  },
                ],
              });
              continue;
            }
            orchestrationMode = 'json_fallback';
            stopReason = 'unsupported_fallback';
            functionCallingOutcome = 'deterministic_fallback';
            await runDeterministicInternalFallbackEngines(
              `Gemini skipped calling required internal engines: ${missingInitialTools.join(', ')}`,
            );
            break;
          }
          if (looksLikeSynthesisObject(textJson)) {
            parsedObj = textJson;
          }
          if (parsedObj) {
            stopReason = 'completed';
          }
          break;
        }

        // Track refinement cycles: any Search / Radar / Python call after initial dispatch counts as a refinement cycle
        const isInitialDispatch = !hasInitialEngines;
        const hasSearchOrRadarOrPython = calls.some(
          (c) =>
            c.name === 'search_youtube_videos' ||
            c.name === 'run_opportunity_radar' ||
            c.name === 'run_python_scout',
        );
        if (!isInitialDispatch && hasSearchOrRadarOrPython) {
          refinementCyclesCompleted += 1;
        }

        options?.onProgress?.({
          stage: isInitialDispatch ? 'execute_engines' : 'inspect_results',
          round: Math.min(maxRefinementCycles + 1, turn + 1),
          maxRounds: maxRefinementCycles + 1,
          messageFa: `اجرای ابزارهای انتخابی Gemini (${calls
            .map((c) => c.name)
            .slice(0, 3)
            .join('، ')})…`,
          progressPct: Math.min(72, 24 + turn * 15),
          activeModel: modelUsed || undefined,
          activeTool: calls[0]?.name,
        });

        const outcomes = await Promise.all(
          calls.map((fc) => executeGeminiToolCall(fc, toolCtx, { executionSource: 'gemini' })),
        );

        // Update initialPlan from actual Turn 1 engine queries if model didn't explicitly emit JSON plan text
        if (isInitialDispatch && !initialPlanExtracted) {
          const ytCall = calls.find((c) => c.name === 'search_youtube_videos');
          const radCall = calls.find((c) => c.name === 'run_opportunity_radar');
          const pyCall = calls.find((c) => c.name === 'run_python_scout');
          initialPlan = {
            ...initialPlan,
            initialYoutubeQuery:
              (typeof ytCall?.args.query === 'string' && ytCall.args.query.trim()) ||
              initialPlan.initialYoutubeQuery,
            initialRadarQuery:
              (typeof radCall?.args.query === 'string' && radCall.args.query.trim()) ||
              initialPlan.initialRadarQuery,
            initialPythonTopic:
              typeof pyCall?.args.topic === 'string' && pyCall.args.topic.trim()
                ? pyCall.args.topic.trim()
                : initialPlan.initialPythonTopic,
          };
          initialPlanExtracted = true;
        }

        conversation.push({
          role: 'user',
          parts: outcomes.map((o) => ({
            functionResponse: {
              name: o.name,
              ...(o.id ? { id: o.id } : {}),
              response: o.response,
            },
          })),
        });

        // If turn 0 ran only a subset of required initial engines, explicitly request the remaining ones on turn 1.
        if (turn === 0 && hasYouTubeKey) {
          const remainingAfterTurn0: string[] = [];
          if (collector.youtubeRuns.length === 0) remainingAfterTurn0.push('search_youtube_videos');
          if (collector.radarRuns.length === 0) remainingAfterTurn0.push('run_opportunity_radar');
          if (isAndroid && collector.pythonRuns.length === 0) {
            remainingAfterTurn0.push('run_python_scout');
          }
          if (remainingAfterTurn0.length > 0) {
            conversation.push({
              role: 'user',
              parts: [
                {
                  text: `Initial dispatch is incomplete. Now call the remaining required internal engine tool(s): ${remainingAfterTurn0.join(', ')}. Do not re-call engines already executed above.`,
                },
              ],
            });
          }
        }

        if (toolBudget.totalExecutions >= toolBudget.maxTotalExecutions) {
          stopReason = 'tool_budget_reached';
          break;
        }

        if (!isInitialDispatch && hasSearchOrRadarOrPython) {
          const totalYield = outcomes.reduce((sum, o) => sum + (o.newUniqueItems ?? 0), 0);
          const allBlockedOrDup = outcomes.every((o) => o.cacheHit || o.budgetBlocked);
          const gainedOtherEvidence =
            outcomes.some(
              (o) =>
                (o.name === 'analyze_youtube_channel' || o.name === 'fetch_video_intelligence') &&
                !o.budgetBlocked,
            ) || res.groundedSources.length > 0;
          const hasComplementaryWorkRemaining =
            hasYouTubeKey &&
            (collector.channelRuns.length === 0 || collector.videoIntelRecords.length === 0) &&
            toolBudget.totalExecutions < toolBudget.maxTotalExecutions;
          if ((totalYield === 0 && !gainedOtherEvidence) || allBlockedOrDup) {
            zeroNewYieldStreak += 1;
            if (
              zeroNewYieldStreak >= 2 ||
              (allBlockedOrDup && !hasComplementaryWorkRemaining)
            ) {
              stopReason = 'diminishing_returns';
              break;
            }
          } else {
            zeroNewYieldStreak = 0;
          }
        }
      }
      if (!functionCallingOutcome) {
        functionCallingOutcome = fallbackHistory.some((e) =>
          e.reason.includes('Function Calling'),
        )
          ? 'model_switched'
          : 'gemini_directed';
      }
    } catch (err: unknown) {
      if (err instanceof Error && err.name === 'AbortError') throw err;
      if (err instanceof GeminiApiError && err.kind === 'no_key') throw err;

      if (err instanceof GeminiApiError && err.kind === 'function_calling_unsupported') {
        orchestrationMode = 'json_fallback';
        stopReason = 'no_fc_model';
        functionCallingOutcome = 'no_fc_model';
        pushUniqueWarn(
          'هیچ‌یک از مدل‌های شناسایی‌شده روی این کلید از Function Calling پشتیبانی نکردند؛ مسیر Fallback قطعی به‌عنوان آخرین راهکار اجرا شد.',
        );
        if (collector.youtubeRuns.length === 0 && collector.radarRuns.length === 0) {
          await runDeterministicInternalFallbackEngines(
            'No available discovered model supported Function Calling',
          );
        }
      } else if (err instanceof GeminiApiError && err.kind === 'billing_restriction') {
        projectBillingBlocked = true;
        partialResult = true;
        liveResearchStatus = 'failed';
        stopReason = 'billing_restricted';
        functionCallingOutcome = 'gemini_failed';
        errorKind = 'billing_restriction';
        errorMessage = err.message;
        pushUniqueWarn(
          `محدودیت صورتحساب (Billing) در سطح پروژه Gemini API فعال است (${errorMessage})؛ پردازش عادی Gemini متوقف شد و داده‌های جمع‌آوری‌شده حفظ شدند.`,
        );
      } else if (
        err instanceof GeminiApiError &&
        err.kind === 'function_calling_schema_error'
      ) {
        partialResult = true;
        liveResearchStatus = 'failed';
        functionCallingOutcome = 'gemini_failed';
        errorKind = 'function_calling_schema_error';
        errorMessage = err.message;
        pushUniqueWarn(
          `خطای اسکیما در تعریف ابزار Function Calling (خطای داخلی برنامه، نه Billing و نه عدم پشتیبانی مدل): ${errorMessage}. هیچ مدل جایگزینی امتحان نشد و داده‌های جمع‌آوری‌شده حفظ شدند.`,
        );
      } else if (
        err instanceof GeminiApiError &&
        err.kind === 'bad_request' &&
        /function|declaration|tool|schema|unknown field|invalid property|invalid parameter|missing type/i.test(
          err.message,
        )
      ) {
        orchestrationMode = 'json_fallback';
        stopReason = 'unsupported_fallback';
        functionCallingOutcome = 'gemini_failed';
        pushUniqueWarn(
          `خطای ساختار ابزار/اسکیما در Function Calling رخ داد (${err.message})؛ مدل جایگزین آزمایش نشد تا سهمیه هدر نرود و Fallback اجرا شد.`,
        );
        if (collector.youtubeRuns.length === 0 && collector.radarRuns.length === 0) {
          await runDeterministicInternalFallbackEngines('Tool schema rejected (bad_request)');
        }
      } else {
        partialResult = true;
        liveResearchStatus = 'failed';
        functionCallingOutcome = 'gemini_failed';
        errorKind = err instanceof GeminiApiError ? err.kind : 'unknown';
        errorMessage = err instanceof Error ? err.message : 'Gemini live research failed';
        if (err instanceof GeminiApiError && err.kind === 'budget_exhausted') {
          stopReason = 'http_budget_reserved';
        } else if (err instanceof GeminiApiError && err.kind === 'quota_daily') {
          stopReason = 'quota_exhausted';
        }
        pushUniqueWarn(
          `تحقیق زنده Gemini متوقف شد (${errorMessage})؛ داده‌های جمع‌آوری‌شده موتورهای داخلی کامل حفظ شدند.`,
        );
      }
    }
  } else {
    orchestrationMode = 'json_fallback';
    stopReason = 'unsupported_fallback';
    functionCallingOutcome = 'deterministic_fallback';
    await runDeterministicInternalFallbackEngines('Function Calling explicitly disabled');
  }

  // Safety guarantee: ensure Channel Analyzer ran at least once if YouTube key exists and Channels are still empty after engines 1-3
  if (
    hasYouTubeKey &&
    collector.channelRuns.length === 0 &&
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
    const autoChannels = discoverTopChannelsFromSnapshot(tempRaw, 3).map((d) => d.channelId);
    if (autoChannels.length > 0) {
      await executeGeminiToolCall(
        { name: 'analyze_youtube_channel', args: { targets: autoChannels } },
        toolCtx,
        { executionSource: 'auto' },
      );
    }
  }

  // ── PHASE 4: DEDICATED GOOGLE SEARCH GROUNDING TURN (ONLY WHEN SYNTHESIS ALREADY EXISTS WITHOUT GROUNDING) ──
  // When !parsedObj, Phase 5 synthesis itself runs with enableGoogleSearch=true so no redundant HTTP attempt is spent.
  const needsDedicatedGrounding =
    !partialResult &&
    Boolean(parsedObj) &&
    allowSearchGrounding &&
    !session.groundingBlocked &&
    allGroundedSources.length === 0 &&
    session.httpAttempts < maxHttpAttempts - 1;

  if (needsDedicatedGrounding && !options?.signal?.aborted) {
    options?.onProgress?.({
      stage: 'live_grounding',
      round: Math.min(maxRefinementCycles + 1, roundsCompleted + 1),
      maxRounds: maxRefinementCycles + 1,
      messageFa: 'راستی‌آزمایی علمی زنده از NASA، ESA، ژورنال‌های علمی و arXiv با Google Search…',
      progressPct: 76,
      activeModel: modelUsed || undefined,
    });
    try {
      const groundPrompt = [
        `Perform independent live scientific web research via Google Search for the YouTube space-science topic: "${topic}".`,
        input.manualBrief?.trim() ? `Brief: ${input.manualBrief.trim()}` : '',
        `Planned queries: ${(initialPlan.groundingQueriesPlanned ?? defaultExternalQueries).join(' | ')}`,
        'Find primary institutional releases (NASA, ESA, JPL, STScI, NSO, EHT, CERN, ESO), peer-reviewed journal papers (Nature, Science, ApJ, MNRAS, A&A), and arXiv preprints (marked clearly as preprint).',
        'Also note any notable English YouTube science explainers found on the web (separate from scientific papers).',
        'Return a concise factual summary with dates, exact measurements, and uncertainties.',
      ]
        .filter(Boolean)
        .join('\n');

      const groundRes = await trackedCallGemini({
        apiKey: input.geminiApiKey,
        systemInstruction:
          'You are an astrophysics science-verification researcher. Verify primary institutional sources and scientific papers using Google Search grounding.',
        prompt: groundPrompt,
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
      if (groundRes.grounded && groundRes.groundedSources.length > 0) grounded = true;
      if (groundRes.groundingWarning) groundingWarning = groundRes.groundingWarning;
      pushFallbackEvents(groundRes.fallbackHistory);
      pushGroundedSources(groundRes.groundedSources);
      allSearchQueries.push(...groundRes.searchQueries);
      if (groundRes.text) groundingBriefText += `\n${groundRes.text}`;
      // Clear ungrounded parsedObj if dedicated grounding returned live sources & budget permits final synthesis
      if (allGroundedSources.length > 0 && session.httpAttempts < maxHttpAttempts) {
        parsedObj = null;
      }
    } catch (groundErr: unknown) {
      if (groundErr instanceof Error && groundErr.name === 'AbortError') throw groundErr;
      if (groundErr instanceof GeminiApiError && groundErr.kind === 'budget_exhausted') {
        stopReason = 'http_budget_reserved';
      } else if (
        groundErr instanceof GeminiApiError &&
        groundErr.kind === 'billing_restriction'
      ) {
        if (session.groundingBillingBlocked) {
          groundingWarning =
            'محدودیت صورتحساب (Billing) فقط روی Google Search Grounding فعال بود؛ جستجوی زنده در این جلسه مسدود شد و تلفیق عادی Gemini ادامه می‌یابد.';
          pushUniqueWarn(groundingWarning);
        } else {
          projectBillingBlocked = true;
          partialResult = true;
          liveResearchStatus = 'failed';
          stopReason = 'billing_restricted';
          errorKind = 'billing_restriction';
          errorMessage = groundErr.message;
          pushUniqueWarn(
            `محدودیت صورتحساب (Billing) در سطح پروژه Gemini API فعال است (${errorMessage})؛ پردازش عادی Gemini متوقف شد و داده‌های جمع‌آوری‌شده حفظ شدند.`,
          );
        }
      }
    }
  }

  // Build complete multi-run FourEngineResearchSnapshot preserving ALL runs & columns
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

  const researchSnapshot = buildFourEngineSnapshot({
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

  // ── PHASE 5: STRUCTURED SYNTHESIS TURN (WHEN NOT ALREADY PRODUCED IN FINAL FC TURN) ──
  if (
    !parsedObj &&
    !partialResult &&
    !projectBillingBlocked &&
    session.httpAttempts < maxHttpAttempts &&
    !options?.signal?.aborted
  ) {
    options?.onProgress?.({
      stage: 'synthesize',
      round: Math.max(1, roundsCompleted),
      maxRounds: maxRefinementCycles + 1,
      messageFa: 'تلفیق نهایی داده‌های ۴ موتور و یافته‌های علمی به ساختار استاندارد…',
      progressPct: 84,
      activeModel: modelUsed || undefined,
    });

    const snapshotJson = formatFourEngineSnapshotForGemini(researchSnapshot);
    const synthesisPrompt = buildSynthesisSchemaPrompt({
      topic,
      input,
      snapshotJson,
      groundingBriefText,
      groundedSources: allGroundedSources,
    });
    const synthesisSystemPrompt = buildFourEngineGeminiSystemPrompt({
      pillar: resolvedPillar,
      narrativeMode: resolvedNarrativeMode,
      productionLevel: input.productionLevel,
      mode: input.mode,
      tone: input.tone,
      lengthLabel: input.lengthLabel,
      audienceDepth: input.audienceDepth,
      voiceCard: input.voiceCard,
      customFocus: input.customFocus,
    });
    const synthWithSearch =
      allowSearchGrounding && !session.groundingBlocked && allGroundedSources.length === 0;

    try {
      const synthRes = await trackedCallGemini({
        apiKey: input.geminiApiKey,
        systemInstruction: synthesisSystemPrompt,
        prompt: synthesisPrompt,
        selectedModel: effectiveSelectedModel,
        discoveredModels: effectiveDiscoveredModels,
        enableGoogleSearch: synthWithSearch,
        jsonMode: !synthWithSearch,
        thinkingMode: 'low',
        taskTier: 'balanced',
        maxOutputTokens: 8192,
        session,
        signal: options?.signal,
        onModelAttempt: (m) => {
          modelUsed = m;
        },
      });
      callSucceeded = true;
      modelUsed = synthRes.model || modelUsed;
      if (synthRes.grounded && synthRes.groundedSources.length > 0) grounded = true;
      if (synthRes.groundingWarning) groundingWarning = synthRes.groundingWarning;
      pushFallbackEvents(synthRes.fallbackHistory);
      pushGroundedSources(synthRes.groundedSources);
      allSearchQueries.push(...synthRes.searchQueries);

      parsedObj = asRecord(extractJsonFromGeminiText(synthRes.text));
      if (!parsedObj && session.httpAttempts < maxHttpAttempts && !options?.signal?.aborted) {
        try {
          const repairRes = await trackedCallGemini({
            apiKey: input.geminiApiKey,
            systemInstruction:
              'Convert the provided research synthesis into ONE valid compact JSON object matching the requested schema. STRICT JSON ONLY, no markdown fences.',
            prompt: `DRAFT TO REPAIR INTO VALID JSON:\n${synthRes.text.slice(0, 12000)}`,
            selectedModel: effectiveSelectedModel,
            discoveredModels: effectiveDiscoveredModels,
            enableGoogleSearch: false,
            jsonMode: true,
            thinkingMode: 'none',
            taskTier: 'light',
            maxOutputTokens: 8192,
            session,
            signal: options?.signal,
          });
          modelUsed = repairRes.model || modelUsed;
          pushFallbackEvents(repairRes.fallbackHistory);
          parsedObj = asRecord(extractJsonFromGeminiText(repairRes.text));
        } catch (repairErr: unknown) {
          if (repairErr instanceof Error && repairErr.name === 'AbortError') throw repairErr;
        }
      }
      if (!parsedObj) {
        pushUniqueWarn(
          'پاسخ تلفیق Gemini قالب JSON معتبر نداشت؛ داده‌های ۴ موتور داخلی کامل حفظ شدند.',
        );
      }
    } catch (synthErr: unknown) {
      if (synthErr instanceof Error && synthErr.name === 'AbortError') throw synthErr;
      if (synthErr instanceof GeminiApiError && synthErr.kind === 'no_key') throw synthErr;
      partialResult = true;
      liveResearchStatus = 'failed';
      errorKind = synthErr instanceof GeminiApiError ? synthErr.kind : 'unknown';
      errorMessage = synthErr instanceof Error ? synthErr.message : 'Gemini synthesis failed';
      if (synthErr instanceof GeminiApiError && synthErr.kind === 'billing_restriction') {
        projectBillingBlocked = true;
        stopReason = 'billing_restricted';
      } else if (synthErr instanceof GeminiApiError && synthErr.kind === 'budget_exhausted') {
        stopReason = 'http_budget_reserved';
      }
      pushUniqueWarn(
        `تحقیق زنده Gemini متوقف شد (${errorMessage})؛ داده‌های ۴ موتور داخلی بدون هیچ fallback اخباری حفظ شدند.`,
      );
    }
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

  // ── PHASE 6: EXTERNAL VIDEO CANDIDATES EXTRACTION & <=3 BATCH HYDRATION (BUCKET 5) ──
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

  // Track actual external hydration transport attempts separately from tool calls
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

  const externalHydration = await resolveAndHydrateExternalVideoCandidates({
    rawCandidates: parsedObj?.externalVideoCandidates,
    groundedSources: allGroundedSources,
    internalVideoIds,
    youtubeApiKey: ytKey,
    hasYouTubeKey,
    signal: options?.signal,
    hydrateFn: countedHydrateFn,
    subscribersFn: countedSubscribersFn,
  });
  if (externalHydration.warning) pushUniqueWarn(externalHydration.warning);

  // ── PHASE 7: FAIL-CLOSED 6-BUCKET PROVENANCE GATE ──
  const rawAudit = normalizeAuditPacket(parsedObj ?? {}, allGroundedSources, rawSnapshot, {
    youtubeRuns: collector.youtubeRuns,
    radarRuns: collector.radarRuns,
    pythonRuns: collector.pythonRuns,
    channelRuns: collector.channelRuns,
  });
  // Keep YouTube URLs strictly out of scientific webFindings; normalize preprints vs peer-reviewed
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

  // Scientific findings allowlist: ONLY real non-YouTube groundedSources URLs (fail closed)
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

  const competitorAnalysis = normalizeCompetitorAnalysis(parsedObj?.competitorAnalysis);
  const contentOpportunity = normalizeContentOpportunity(parsedObj?.contentOpportunity);
  const recommendedPackaging = normalizeRecommendedPackaging(parsedObj?.recommendedPackaging);

  const geminiLimitations = toStringList(parsedObj?.dataLimitations, 10);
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
      `Gemini live web grounding status: ${liveResearchStatus}${groundingWarning ? ` (${groundingWarning})` : errorMessage ? ` (${errorMessage})` : ''}`,
    );
  }
  if (researchSnapshot.freshness !== 'live') {
    autoLimitations.push(`Internal engine snapshot freshness: ${researchSnapshot.freshness}`);
  }
  const dataLimitations = dedupeStrings([...autoLimitations, ...geminiLimitations], 16);

  const externalSearchQueries = dedupeStrings(
    [
      ...toStringList(parsedObj?.externalSearchQueries, 8),
      ...(finalAudit.episodeBrief?.disambiguatedSearchQueries ?? []),
      ...(initialPlan.groundingQueriesPlanned ?? []),
      ...defaultExternalQueries,
    ],
    10,
  );

  // ── HONEST SUFFICIENCY EVALUATION ──
  const sufficiencyEval = evaluateResearchSufficiency({
    snapshot: rawSnapshot,
    youtubeStatus: researchSnapshot.youtubeSearch.status,
    radarStatus: researchSnapshot.opportunityRadar.status,
    pythonStatus: researchSnapshot.pythonScout.status,
    channelStatus: researchSnapshot.channelAnalyzer.status,
    hasParsedSynthesis: Boolean(parsedObj),
    hasYouTubeKey,
    isAndroid,
    requireWebVerification: input.requireWebVerification !== false,
    grounded: grounded && allGroundedSources.length > 0,
    groundedSourcesCount: allGroundedSources.length,
    partialResult,
    errorKind,
    stopReason,
  });
  sufficiencyMet = sufficiencyEval.sufficiencyMet;
  if (stopReason === 'completed' && sufficiencyMet) {
    stopReason = 'sufficiency_met';
  }
  const sufficiencyStatus: GeminiSufficiencyStatus = sufficiencyEval.sufficiencyStatus;
  const sufficiencyReason: string = sufficiencyEval.sufficiencyReason;

  // Build `lastPlan` from ACTUAL executed runs (never hardcoded defaults over real runs)
  const executedYoutubeRuns: NonNullable<GeminiTabExecutionPlan['executedYoutubeRuns']> =
    collector.youtubeRuns.map((run) => {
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
        days: typeof opts?.days === 'number' ? opts.days : searchDays,
        count: typeof opts?.count === 'number' ? opts.count : ytOptions.count,
        language: opts?.language === 'en' ? 'en' : '',
        region:
          opts?.regionCode === 'US' || opts?.regionCode === 'GB' ? opts.regionCode : '',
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
        language: opts?.language === 'en' ? 'en' : '',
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

  const runSources = new Set<'gemini' | 'fallback' | 'auto'>();
  for (const r of collector.youtubeRuns) if (r.executionSource) runSources.add(r.executionSource);
  for (const r of collector.radarRuns) if (r.executionSource) runSources.add(r.executionSource);
  for (const r of collector.pythonRuns) if (r.executionSource) runSources.add(r.executionSource);
  for (const r of collector.channelRuns) if (r.executionSource) runSources.add(r.executionSource);
  const planExecutionSource: GeminiTabExecutionPlan['executionSource'] =
    runSources.has('fallback') && (runSources.has('gemini') || runSources.has('auto'))
      ? 'mixed'
      : runSources.has('fallback') || fallbackUsed
        ? 'fallback'
        : 'gemini';

  const channelAnalyzerSources: NonNullable<GeminiTabExecutionPlan['channelAnalyzerSources']> =
    [];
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
        ? `اجرای موتورهای داخلی در مسیر Fallback (${fallbackReason ?? 'عدم فراخوانی ابزار توسط مدل'}) + تحقیق زنده وب Gemini.`
        : orchestrationMode === 'function_calling'
          ? 'اجرای هوشمند Research Director با فراخوانی مستقیم ۴ موتور داخلی + تحلیل کانال + تحقیق زنده وب Gemini.'
          : 'اجرای ۴ موتور داخلی در مسیر Fallback + تحقیق زنده وب Gemini.'),
    executionSource: planExecutionSource,
    youtubeSearch: executedYoutubeRuns[0] ?? {
      query: researchSnapshot.youtubeSearch.query || initialPlan.initialYoutubeQuery,
      order:
        ytOptions.order === 'date' || ytOptions.order === 'viewCount'
          ? ytOptions.order
          : 'relevance',
      duration: ytOptions.duration,
      days: ytOptions.days,
      count: ytOptions.count,
      language: ytOptions.language === 'en' ? 'en' : '',
      region:
        ytOptions.regionCode === 'US' || ytOptions.regionCode === 'GB'
          ? ytOptions.regionCode
          : '',
    },
    opportunityRadar: executedRadarRuns[0] ?? {
      query: researchSnapshot.opportunityRadar.query || initialPlan.initialRadarQuery,
      order:
        radarOptions.order === 'date' || radarOptions.order === 'viewCount'
          ? radarOptions.order
          : 'relevance',
      duration: radarOptions.duration,
      days: radarOptions.days,
      count: radarOptions.count,
      language: radarOptions.language === 'en' ? 'en' : '',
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
  // Strictly separate actual HTTP transport attempts from logical Gemini calls & tool executions.
  const httpAttempts = session.httpAttempts;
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
    logicalGeminiTurns,
    functionCallInvocations,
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

  options?.onProgress?.({
    stage: 'done',
    round: Math.max(1, roundsCompleted),
    maxRounds: maxRefinementCycles + 1,
    messageFa: partialResult
      ? 'داده‌های جمع‌آوری‌شده ۴ موتور داخلی حفظ شد (تحقیق زنده Gemini با خطا متوقف شد).'
      : callSucceeded
        ? `تحقیق هوشمند ۴ موتور داخلی تکمیل شد (وضعیت کفایت: ${sufficiencyStatus}).`
        : 'تکمیل شد.',
    progressPct: 100,
    activeModel: modelUsed || undefined,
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
    refinementCyclesCompleted,
    sufficiencyMet,
    sufficiencyStatus,
    sufficiencyReason,
    stopReason,
    combinedToolsSupported: !session.combinedToolsUnsupported,
    initialPlan,
    modelUsed: modelUsed || 'unavailable',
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
    ...(errorKind ? { errorKind } : {}),
    ...(errorMessage ? { errorMessage } : {}),
    completedAt: Date.now(),
  };
}

export async function runGeminiScriptAudit(
  input: {
    scriptText: string;
    topic?: string;
    geminiApiKey: string;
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
  },
): Promise<GeminiScriptAuditResult> {
  const cleanScript = input.scriptText.trim();
  if (!cleanScript) {
    throw new Error('ابتدا متن اسکریپت یا خروجی هوش مصنوعی را بچسبانید.');
  }
  if (!input.geminiApiKey.trim()) {
    throw new Error('ابتدا کلید Gemini API را در تنظیمات ذخیره کنید.');
  }

  const callGemini = options?.callGemini ?? generateWithGemini;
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

  const res = await callGemini({
    apiKey: input.geminiApiKey,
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

  const parsed = asRecord(extractJsonFromGeminiText(res.text));

  const issues: GeminiScriptAuditIssue[] = Array.isArray(parsed?.issues)
    ? parsed.issues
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
    overallScore: clampScore(parsed?.overallScore, input.localReport?.overallScore ?? 70),
    humanScore: clampScore(parsed?.humanScore, input.localReport?.humanScore ?? 70),
    rhythmScore: clampScore(parsed?.rhythmScore, input.localReport?.rhythmScore ?? 70),
    epistemicScore: clampScore(parsed?.epistemicScore, input.localReport?.epistemicScore ?? 70),
    ttsScore: clampScore(parsed?.ttsScore, input.localReport?.ttsScore ?? 70),
    verdictLabelFa:
      typeof parsed?.verdictLabelFa === 'string' && parsed.verdictLabelFa.trim()
        ? parsed.verdictLabelFa.trim()
        : 'تحلیل عمیق با Gemini تکمیل شد.',
    summaryFa:
      typeof parsed?.summaryFa === 'string' && parsed.summaryFa.trim()
        ? parsed.summaryFa.trim()
        : 'بررسی هوش مصنوعی روی ساختار، لحن انسانی، صداقت علمی و سازگاری CosyVoice انجام شد.',
    issues,
    fixPromptEn: typeof parsed?.fixPromptEn === 'string' ? parsed.fixPromptEn.trim() : '',
    modelUsed: res.model,
    fallbackHistory: res.fallbackHistory,
  };
}
