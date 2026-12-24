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
  type GeminiFallbackEvent,
  type GroundedSource,
} from './gemini-client';
import {
  buildGeminiChannelContext,
  buildGeminiCosyVoiceContext,
  buildGeminiHumanizerRules,
} from './gemini-context';
import {
  buildFourEngineSnapshot,
  collectSnapshotUrls,
  createSingleFlightRunner,
  formatFourEngineSnapshotForGemini,
} from './four-engine-research';
import { createTtlCache } from './gemini-quota-manager';
import type { ScienceSearchParams, ScienceSearchResult } from './science-search';
import type {
  GeminiAcceptedChannel,
  GeminiAcceptedNews,
  GeminiAcceptedVideo,
  GeminiAcceptedYouTubeUpdate,
  GeminiAuditPacket,
  GeminiCompetitorAnalysis,
  GeminiContentOpportunity,
  GeminiEpisodeBrief,
  GeminiEvidenceClassification,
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
  GeminiTabExecutionPlan,
  GeminiTabSummaryCounts,
  GeminiToolExecutionEntry,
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
  fetchChannelSubscribers,
  searchVideos,
  type Options,
  type Video,
} from './youtube';
import type { VideoTranscriptBundle } from './youtube-transcripts';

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
  runScienceSearch?: (params: ScienceSearchParams) => Promise<ScienceSearchResult>;
  discoverModels?: (apiKey: string, opts?: { signal?: AbortSignal }) => Promise<string[]>;
  fetchVideoIntel?: (
    video: Pick<Video, 'id' | 'description'>,
    opts?: { signal?: AbortSignal; apiKey?: string },
  ) => Promise<VideoTranscriptBundle>;
}

const TOOL_CACHE_TTL_MS = 15 * 60_000;
const ytSingleFlight = createSingleFlightRunner<{ items: Video[]; fromCache: boolean }>();
const radarSingleFlight = createSingleFlightRunner<{
  analysis: OpportunityAnalysis;
  fromCache: boolean;
}>();
const channelSingleFlight = createSingleFlightRunner<{
  analysis: ChannelAnalysis;
  fromCache: boolean;
}>();
const pythonSingleFlight = createSingleFlightRunner<{
  response: AndroidPythonScoutResponse;
  fromCache: boolean;
}>();
const ytSearchCache = createTtlCache<Video[]>({ ttlMs: TOOL_CACHE_TTL_MS, maxEntries: 40 });
const radarSearchCache = createTtlCache<OpportunityAnalysis>({
  ttlMs: TOOL_CACHE_TTL_MS,
  maxEntries: 30,
});
const channelAuditCache = createTtlCache<ChannelAnalysis>({
  ttlMs: TOOL_CACHE_TTL_MS,
  maxEntries: 30,
});
const pythonScoutCache = createTtlCache<AndroidPythonScoutResponse>({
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

function normalizeTabName(
  raw: unknown,
  fallback: GeminiAcceptedVideo['tab'],
): GeminiAcceptedVideo['tab'] {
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
  if (clean === 'youtubesearch' || clean === 'youtube' || clean === 'tab1') {
    return 'youtubeSearch';
  }
  return fallback;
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
  if (clean === 'channelanalyzer' || clean === 'channel' || clean === 'channels' || clean === 'tab3') {
    return 'channelAnalyzer';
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
): Promise<{ items: Video[]; fromCache: boolean }> {
  const cacheKey = JSON.stringify(['yt', query.trim().toLowerCase(), options]);
  const cached = ytSearchCache.get(cacheKey);
  if (cached) return { items: cached, fromCache: true };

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
    if (page.items.length > 0) ytSearchCache.set(cacheKey, page.items);
    return { items: page.items, fromCache: false };
  });
}

async function defaultRunRadarSearch(
  query: string,
  options: Options,
  key: string,
  signal?: AbortSignal,
): Promise<{ analysis: OpportunityAnalysis; fromCache: boolean }> {
  const cacheKey = JSON.stringify(['radar', query.trim().toLowerCase(), options]);
  const cached = radarSearchCache.get(cacheKey);
  if (cached) return { analysis: cached, fromCache: true };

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
    if (analysis.candidates.length > 0) radarSearchCache.set(cacheKey, analysis);
    return { analysis, fromCache: false };
  });
}

async function defaultRunChannelAudit(
  input: string,
  key: string,
  signal?: AbortSignal,
): Promise<{ analysis: ChannelAnalysis; fromCache: boolean }> {
  const cacheKey = `ch:${input.trim().toLowerCase()}`;
  const cached = channelAuditCache.get(cacheKey);
  if (cached) return { analysis: cached, fromCache: true };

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
    channelAuditCache.set(cacheKey, result);
    return { analysis: result, fromCache: false };
  });
}

async function defaultRunPythonScout(
  plan: GeminiPythonScoutPlan,
  key: string,
  signal?: AbortSignal,
): Promise<{ response: AndroidPythonScoutResponse; fromCache: boolean }> {
  const cacheKey = JSON.stringify([
    'py',
    plan.topic.trim().toLowerCase(),
    plan.since,
    plan.length,
    plan.sort,
    plan.maxResults,
  ]);
  const cached = pythonScoutCache.get(cacheKey);
  if (cached) return { response: cached, fromCache: true };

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
    if (res.ok && res.rows.length > 0) pythonScoutCache.set(cacheKey, res);
    return { response: res, fromCache: false };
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

function buildRawVideoLookup(snapshot?: GeminiTabRawSnapshot): Map<
  string,
  {
    tab: GeminiAcceptedVideo['tab'];
    title?: string;
    channel?: string;
    views?: string;
    subscribers?: string;
    viewsPerSub?: string;
    publishedAt?: string;
    url?: string;
  }
> {
  const lookup = new Map<
    string,
    {
      tab: GeminiAcceptedVideo['tab'];
      title?: string;
      channel?: string;
      views?: string;
      subscribers?: string;
      viewsPerSub?: string;
      publishedAt?: string;
      url?: string;
    }
  >();
  if (!snapshot) return lookup;

  for (const v of snapshot.youtubeVideos) {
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
  for (const c of snapshot.radarAnalysis?.candidates ?? []) {
    const views =
      c.views != null
        ? String(c.views)
        : c.video.stats.find((s) => /view/i.test(s.label))?.count;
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
  for (const row of snapshot.pythonResponse?.rows ?? []) {
    const f = extractPythonRowFields(row);
    if (!f.id) continue;
    lookup.set(f.id, {
      tab: 'pythonScout',
      title: f.title || undefined,
      channel: f.channel || undefined,
      views: f.views || undefined,
      subscribers: f.subscribers || undefined,
      viewsPerSub: f.breakout || undefined,
      publishedAt: f.publishedAt || undefined,
      url: f.url || undefined,
    });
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
): GeminiAuditPacket {
  const obj = asRecord(raw) ?? {};
  const rawLookup = buildRawVideoLookup(snapshot);
  const acceptedVideos: GeminiAcceptedVideo[] = [];
  if (Array.isArray(obj.acceptedVideos)) {
    for (const item of obj.acceptedVideos) {
      const r = asRecord(item);
      if (!r) continue;
      const videoId = safeStr(r.videoId ?? r.id).trim();
      const matchedRaw = videoId ? rawLookup.get(videoId) : undefined;
      const title = safeStr(r.title).trim() || matchedRaw?.title || '';
      if (!videoId || !title) continue;
      const parsedTab = normalizeTabName(r.tab, 'youtubeSearch');
      // Ground video tab attribution in actual raw tool snapshots whenever videoId exists there.
      const tab: GeminiAcceptedVideo['tab'] = matchedRaw ? matchedRaw.tab : parsedTab;
      const urlCandidate = safeStr(r.url).trim();
      acceptedVideos.push({
        videoId,
        title,
        channel: safeStr(r.channel).trim() || matchedRaw?.channel || '',
        tab,
        views:
          (r.views != null ? safeStr(r.views).trim() : '') || matchedRaw?.views || undefined,
        subscribers:
          (r.subscribers != null ? safeStr(r.subscribers).trim() : '') ||
          matchedRaw?.subscribers ||
          undefined,
        viewsPerSub:
          (r.viewsPerSub != null ? safeStr(r.viewsPerSub).trim() : '') ||
          matchedRaw?.viewsPerSub ||
          undefined,
        publishedAt:
          (r.publishedAt != null ? safeStr(r.publishedAt).trim().slice(0, 10) : '') ||
          matchedRaw?.publishedAt ||
          undefined,
        reason: safeStr(r.reason, 'Verified space-science match').trim(),
        url: /^https?:\/\//i.test(urlCandidate)
          ? urlCandidate
          : matchedRaw?.url || `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
      });
    }
  }

  const acceptedChannels: GeminiAcceptedChannel[] = [];
  if (Array.isArray(obj.acceptedChannels)) {
    for (const item of obj.acceptedChannels) {
      const r = asRecord(item);
      if (!r) continue;
      const title = safeStr(r.title).trim();
      const channelId = safeStr(r.channelId).trim();
      if (!title || !channelId) continue;
      acceptedChannels.push({
        input: safeStr(r.input, channelId).trim(),
        channelId,
        title,
        subscribers: Number.isFinite(Number(r.subscribers)) ? Number(r.subscribers) : 0,
        medianViews: Number.isFinite(Number(r.medianViews)) ? Number(r.medianViews) : 0,
        uploadsPerMonth: Number.isFinite(Number(r.uploadsPerMonth))
          ? Number(r.uploadsPerMonth)
          : null,
        topOutliers: Array.isArray(r.topOutliers)
          ? r.topOutliers
              .map((x) => safeStr(x))
              .filter(Boolean)
              .slice(0, 5)
          : [],
        winningTitleWords: Array.isArray(r.winningTitleWords)
          ? r.winningTitleWords
              .map((x) => safeStr(x))
              .filter(Boolean)
              .slice(0, 8)
          : [],
        reason: safeStr(r.reason, 'Strong space-science authority').trim(),
      });
    }
  }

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
          paperQuery:
            typeof refObj.paperQuery === 'string' ? refObj.paperQuery.trim() : undefined,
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
  spaceNewsRawCount = 0,
  youtubeNewsRawCount = 0,
): GeminiTabSummaryCounts {
  const scienceNewsFound = raw.scienceResult?.articles.length ?? 0;
  const sciencePapersFound = raw.scienceResult?.papers.length ?? 0;
  return {
    youtubeRaw: raw.youtubeVideos.length,
    youtubeAccepted: audit.acceptedVideos.filter((v) => v.tab === 'youtubeSearch').length,
    radarRaw: raw.radarAnalysis?.candidates.length ?? 0,
    radarAccepted: audit.acceptedVideos.filter((v) => v.tab === 'opportunityRadar').length,
    pythonRaw: raw.pythonResponse?.rows.length ?? 0,
    pythonAccepted: audit.acceptedVideos.filter((v) => v.tab === 'pythonScout').length,
    channelsRaw: raw.channelAnalyses.length,
    channelsAccepted: audit.acceptedChannels.length,
    spaceNewsRaw: spaceNewsRawCount + scienceNewsFound,
    spaceNewsAccepted: audit.acceptedNews.length,
    youtubeNewsRaw: youtubeNewsRawCount,
    youtubeNewsAccepted: audit.acceptedYouTubeUpdates.length,
    rejectedTotal: audit.rejectedItems.length,
    webFindingsCount: audit.webFindings.length,
    groundedSourcesCount: groundedSources.length,
    scienceNewsFound,
    sciencePapersFound,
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

const MAX_HTTP_ATTEMPTS_PER_RUN = 3;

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
  if (
    competitorsAlreadyCovered.length === 0 &&
    !differentiatedFinding &&
    !unfairAdvantageAngle
  ) {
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
    'YOUR ROLE: Analyze the complete FOUR-ENGINE internal research snapshot (YouTube Search, Opportunity Radar, Python Scout, Channel Analyzer) AND perform independent live scientific/web research via Google Search grounding when available.',
    'STRICT BOUNDARY: Do NOT write the final production prompt or either script file (cosyvoice_production_script.txt / clean_tts_script.txt). The app compiles the complete production prompt locally.',
    `Active Channel Pillar: ${pillarMeta.enLabel} | Narrative Mode: ${modeMeta.enLabel} | Production Level: ${prodMeta.enLabel}`,
    `Target Format: mode=${params.mode}, tone=${params.tone}, length=${params.lengthLabel}, audienceDepth=${params.audienceDepth}`,
    params.customFocus?.trim() ? `Creator Focus: ${params.customFocus.trim()}` : '',
    params.voiceCard?.trim() ? `Creator Voice DNA: ${params.voiceCard.trim().slice(0, 600)}` : '',
    '',
    'EVIDENCE & ANTI-HALLUCINATION RULES:',
    '- Prioritize primary institutional sources (NASA, ESA, JPL, STScI, NSO, EHT, CERN, ESO) and peer-reviewed journals (Nature, Science, ApJ, A&A, MNRAS).',
    '- arXiv preprints MUST be marked evidenceClassification="PREPRINT", isPreprint=true, peerReviewed=false. Never call a preprint peer-reviewed.',
    '- Use exact classifications: "OBSERVED / MEASURED" | "PUBLISHED SCIENTIFIC INTERPRETATION" | "THEORETICAL MODEL" | "ESTIMATE / DEBATED" | "PREPRINT" | "VERIFIED JOURNAL-PUBLISHED WORK" | "INSTITUTIONAL RELEASE" | "NEWS REPORT" | "NEEDS VERIFICATION".',
    '- NEVER invent URLs, DOIs, video IDs, metrics, dates, or quotes. Treat null metrics as unavailable, never zero.',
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

export async function runGeminiOrchestratedResearch(
  input: GeminiResearchInput,
  options?: {
    signal?: AbortSignal;
    onProgress?: (progress: GeminiResearchProgress) => void;
    deps?: GeminiOrchestratorDeps;
    enableFunctionCalling?: boolean;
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
  const searchLang: Options['language'] =
    input.searchLanguage === 'en' || input.searchLanguage === 'fa'
      ? input.searchLanguage
      : 'en';
  const searchRegion: Options['regionCode'] = input.searchRegion ?? '';
  const searchDays =
    typeof input.searchDays === 'number' && Number.isFinite(input.searchDays) && input.searchDays > 0
      ? Math.round(input.searchDays)
      : 365;

  const ytOptions: Options = {
    order: 'relevance',
    duration: preferredDuration,
    days: searchDays,
    count: 15,
    language: searchLang,
    regionCode: searchRegion,
  };
  const radarOptions: Options = {
    order: 'viewCount',
    duration: preferredDuration,
    days: Math.min(searchDays, 180),
    count: 20,
    language: searchLang,
    regionCode: searchRegion,
  };
  const pythonPlan: GeminiPythonScoutPlan = {
    enabled: isAndroid && hasYouTubeKey,
    topic: disambiguatedQuery,
    since: searchDays <= 31 ? 'month' : 'year',
    length: preferredDuration,
    sort: 'breakout',
    maxResults: 15,
  };

  const warnings: string[] = [];
  const pushUniqueWarn = (msg: string) => {
    if (!warnings.includes(msg)) warnings.push(msg);
  };
  const toolExecutionLog: GeminiToolExecutionEntry[] = [];

  // ── STAGE 1: EXECUTE INTERNAL ENGINES 1-3 IN PARALLEL ──
  options?.onProgress?.({
    stage: 'execute_tabs',
    round: 1,
    maxRounds: 1,
    messageFa: hasYouTubeKey
      ? `مرحله ۱/۳: اجرای موازی یوتیوب سرچ، رادار فرصت${isAndroid ? ' و پایتون اسکات' : ''}…`
      : 'مرحله ۱/۳: کلید YouTube Data API تنظیم نشده؛ ادامه با تحقیق زنده Gemini…',
    progressPct: 22,
  });

  const rawSnapshot: GeminiTabRawSnapshot = {
    youtubeVideos: [],
    radarAnalysis: null,
    channelAnalyses: [],
    channelErrors: [],
    pythonResponse: null,
    scienceResult: null,
  };

  let youtubeFromCache = false;
  let radarFromCache = false;
  let pythonFromCache = false;
  let channelFromCache = false;
  let youtubeSkippedReason: string | undefined;
  let radarSkippedReason: string | undefined;
  let channelSkippedReason: string | undefined;

  const customRunYT = options?.deps?.runYouTubeSearch;
  const customRunRadar = options?.deps?.runRadarSearch;
  const customRunPy = options?.deps?.runPythonScout;
  const customRunChannel = options?.deps?.runChannelAudit;

  const parallelEngines: Array<Promise<void>> = [];

  if (!hasYouTubeKey) {
    youtubeSkippedReason = 'YouTube Data API key not configured';
    radarSkippedReason = 'YouTube Data API key not configured';
    rawSnapshot.pythonSkippedReason = 'YouTube Data API key not configured';
    channelSkippedReason = 'YouTube Data API key not configured';
    pushUniqueWarn(
      'کلید YouTube Data API تنظیم نشده است؛ ۴ موتور داخلی اجرا نشدند و فقط تحقیق زنده وب Gemini انجام می‌شود.',
    );
    toolExecutionLog.push(
      { name: 'youtube_search', status: 'skipped', summary: youtubeSkippedReason },
      { name: 'opportunity_radar', status: 'skipped', summary: radarSkippedReason },
      { name: 'python_scout', status: 'skipped', summary: rawSnapshot.pythonSkippedReason },
    );
  } else {
    // Engine 1: YouTube Search
    parallelEngines.push(
      (async () => {
        const t0 = Date.now();
        try {
          if (customRunYT) {
            rawSnapshot.youtubeVideos = await customRunYT(
              disambiguatedQuery,
              ytOptions,
              ytKey,
              options?.signal,
            );
          } else {
            const res = await defaultRunYouTubeSearch(
              disambiguatedQuery,
              ytOptions,
              ytKey,
              options?.signal,
            );
            rawSnapshot.youtubeVideos = res.items;
            youtubeFromCache = res.fromCache;
          }
          toolExecutionLog.push({
            name: 'youtube_search',
            status: youtubeFromCache ? 'cached' : 'ok',
            summary: `${rawSnapshot.youtubeVideos.length} videos`,
            count: rawSnapshot.youtubeVideos.length,
            durationMs: Date.now() - t0,
          });
        } catch (err: unknown) {
          if (err instanceof Error && err.name === 'AbortError') throw err;
          rawSnapshot.youtubeError = apiProblem(err);
          pushUniqueWarn(`خطا در جستجوی یوتیوب: ${rawSnapshot.youtubeError}`);
          toolExecutionLog.push({
            name: 'youtube_search',
            status: 'failed',
            summary: rawSnapshot.youtubeError,
            durationMs: Date.now() - t0,
          });
        }
      })(),
    );

    // Engine 2: Opportunity Radar
    parallelEngines.push(
      (async () => {
        const t0 = Date.now();
        try {
          let analysis: OpportunityAnalysis;
          if (customRunRadar) {
            analysis = await customRunRadar(
              disambiguatedQuery,
              radarOptions,
              ytKey,
              options?.signal,
            );
          } else {
            const res = await defaultRunRadarSearch(
              disambiguatedQuery,
              radarOptions,
              ytKey,
              options?.signal,
            );
            analysis = res.analysis;
            radarFromCache = res.fromCache;
          }
          // Widen once only if initial narrow window returned 0 candidates
          if (
            analysis.candidates.length === 0 &&
            !options?.signal?.aborted &&
            radarOptions.days < 365
          ) {
            const wideOpts: Options = {
              ...radarOptions,
              days: 365,
              order: 'relevance',
              duration: 'any',
            };
            try {
              if (customRunRadar) {
                const widened = await customRunRadar(
                  disambiguatedQuery,
                  wideOpts,
                  ytKey,
                  options?.signal,
                );
                if (widened.candidates.length > 0) analysis = widened;
              } else {
                const widened = await defaultRunRadarSearch(
                  disambiguatedQuery,
                  wideOpts,
                  ytKey,
                  options?.signal,
                );
                if (widened.analysis.candidates.length > 0) {
                  analysis = widened.analysis;
                  radarFromCache = radarFromCache && widened.fromCache;
                }
              }
            } catch (widenErr: unknown) {
              if (widenErr instanceof Error && widenErr.name === 'AbortError') throw widenErr;
            }
          }
          rawSnapshot.radarAnalysis = analysis;
          toolExecutionLog.push({
            name: 'opportunity_radar',
            status: radarFromCache ? 'cached' : 'ok',
            summary: `${analysis.candidates.length} candidates`,
            count: analysis.candidates.length,
            durationMs: Date.now() - t0,
          });
        } catch (err: unknown) {
          if (err instanceof Error && err.name === 'AbortError') throw err;
          rawSnapshot.radarError = apiProblem(err);
          pushUniqueWarn(`خطا در رادار فرصت: ${rawSnapshot.radarError}`);
          toolExecutionLog.push({
            name: 'opportunity_radar',
            status: 'failed',
            summary: rawSnapshot.radarError,
            durationMs: Date.now() - t0,
          });
        }
      })(),
    );

    // Engine 3: Python Scout (Android Chaquopy only)
    if (isAndroid) {
      parallelEngines.push(
        (async () => {
          const t0 = Date.now();
          try {
            if (customRunPy) {
              rawSnapshot.pythonResponse = await customRunPy(pythonPlan, ytKey, options?.signal);
            } else {
              const res = await defaultRunPythonScout(pythonPlan, ytKey, options?.signal);
              rawSnapshot.pythonResponse = res.response;
              pythonFromCache = res.fromCache;
            }
            if (rawSnapshot.pythonResponse && !rawSnapshot.pythonResponse.ok && rawSnapshot.pythonResponse.error) {
              rawSnapshot.pythonError = rawSnapshot.pythonResponse.error;
              pushUniqueWarn(`خطا در پایتون اسکات: ${rawSnapshot.pythonError}`);
            }
            toolExecutionLog.push({
              name: 'python_scout',
              status:
                rawSnapshot.pythonResponse?.ok
                  ? pythonFromCache
                    ? 'cached'
                    : 'ok'
                  : 'failed',
              summary: rawSnapshot.pythonResponse
                ? `${rawSnapshot.pythonResponse.rows.length} rows`
                : 'no response',
              count: rawSnapshot.pythonResponse?.rows.length ?? 0,
              durationMs: Date.now() - t0,
            });
          } catch (err: unknown) {
            if (err instanceof Error && err.name === 'AbortError') throw err;
            rawSnapshot.pythonError = err instanceof Error ? err.message : 'Python Scout failed';
            pushUniqueWarn(`خطا در پایتون اسکات: ${rawSnapshot.pythonError}`);
            toolExecutionLog.push({
              name: 'python_scout',
              status: 'failed',
              summary: rawSnapshot.pythonError,
              durationMs: Date.now() - t0,
            });
          }
        })(),
      );
    } else {
      rawSnapshot.pythonSkippedReason = 'Android-only (Chaquopy Python unavailable on Web/iOS)';
      toolExecutionLog.push({
        name: 'python_scout',
        status: 'skipped',
        summary: rawSnapshot.pythonSkippedReason,
      });
    }
  }

  await Promise.all(parallelEngines);

  // ── STAGE 2: DISCOVER REAL UC... CHANNELS FROM ENGINES 1-3 & RUN ENGINE 4 ──
  const discoveredChannelTargets = hasYouTubeKey
    ? discoverTopChannelsFromSnapshot(rawSnapshot, 3).map((d) => d.channelId)
    : [];

  if (hasYouTubeKey && discoveredChannelTargets.length > 0 && !options?.signal?.aborted) {
    const t0 = Date.now();
    const chCacheFlags: boolean[] = [];
    await Promise.all(
      discoveredChannelTargets.map(async (channelId) => {
        try {
          if (customRunChannel) {
            const analysis = await customRunChannel(channelId, ytKey, options?.signal);
            rawSnapshot.channelAnalyses.push(analysis);
            chCacheFlags.push(false);
          } else {
            const res = await defaultRunChannelAudit(channelId, ytKey, options?.signal);
            rawSnapshot.channelAnalyses.push(res.analysis);
            chCacheFlags.push(res.fromCache);
          }
        } catch (err: unknown) {
          if (err instanceof Error && err.name === 'AbortError') throw err;
          rawSnapshot.channelErrors.push(`${channelId}: ${apiProblem(err)}`);
        }
      }),
    );
    channelFromCache = chCacheFlags.length > 0 && chCacheFlags.every(Boolean);
    if (rawSnapshot.channelAnalyses.length === 0 && rawSnapshot.channelErrors.length > 0) {
      pushUniqueWarn(`خطا در تحلیل کانال‌ها: ${rawSnapshot.channelErrors[0]}`);
    }
    toolExecutionLog.push({
      name: 'channel_analyzer',
      status: rawSnapshot.channelAnalyses.length > 0
        ? channelFromCache
          ? 'cached'
          : 'ok'
        : 'failed',
      summary: `${rawSnapshot.channelAnalyses.length}/${discoveredChannelTargets.length} channels`,
      count: rawSnapshot.channelAnalyses.length,
      durationMs: Date.now() - t0,
    });
  } else if (hasYouTubeKey) {
    channelSkippedReason = 'No real UC channel IDs discovered from Engines 1–3';
    toolExecutionLog.push({
      name: 'channel_analyzer',
      status: 'skipped',
      summary: channelSkippedReason,
    });
  }

  // Build authoritative complete FourEngineResearchSnapshot preserving ALL records & null metrics
  const researchSnapshot = buildFourEngineSnapshot({
    youtubeQuery: disambiguatedQuery,
    youtubeOptions: ytOptions,
    youtubeVideos: rawSnapshot.youtubeVideos,
    youtubeFromCache,
    youtubeError: rawSnapshot.youtubeError,
    youtubeSkippedReason,
    radarQuery: disambiguatedQuery,
    radarOptions,
    radarAnalysis: rawSnapshot.radarAnalysis,
    radarFromCache,
    radarError: rawSnapshot.radarError,
    radarSkippedReason,
    pythonTopic: pythonPlan.topic,
    pythonOptions: {
      since: pythonPlan.since,
      length: pythonPlan.length,
      sort: pythonPlan.sort,
      maxResults: pythonPlan.maxResults,
    },
    pythonResponse: rawSnapshot.pythonResponse,
    pythonFromCache,
    pythonError: rawSnapshot.pythonError,
    pythonSkippedReason: rawSnapshot.pythonSkippedReason,
    channelTargets: discoveredChannelTargets,
    channelAnalyses: rawSnapshot.channelAnalyses,
    channelFromCache,
    channelErrors: rawSnapshot.channelErrors,
    channelSkippedReason,
  });

  const lastPlan: GeminiTabExecutionPlan = {
    rationaleFa: 'اجرای مستقیم ۴ موتور داخلی (بدون اخبار داخلی) + تحقیق علمی زنده Gemini.',
    youtubeSearch: {
      query: disambiguatedQuery,
      order: 'relevance',
      duration: preferredDuration,
      days: searchDays,
      count: 15,
      language: searchLang === 'fa' ? '' : 'en',
      region: searchRegion === 'US' || searchRegion === 'GB' ? searchRegion : '',
    },
    opportunityRadar: {
      query: disambiguatedQuery,
      order: 'viewCount',
      duration: preferredDuration,
      days: Math.min(searchDays, 180),
      count: 20,
      language: searchLang === 'fa' ? '' : 'en',
    },
    channelAnalyzerTargets: discoveredChannelTargets,
    pythonScout: pythonPlan,
  };

  const defaultExternalQueries = buildDefaultSearchQueries(topic, disambiguatedQuery);

  // ── STAGE 3: SINGLE PRIMARY GEMINI LIVE RESEARCH & SYNTHESIS CALL (maxHttpAttempts: 3) ──
  options?.onProgress?.({
    stage: 'audit_ground',
    round: 1,
    maxRounds: 1,
    messageFa: 'مرحله ۲/۳: تحقیق علمی زنده وب و تحلیل کامل ۴ موتور با Gemini…',
    progressPct: 62,
  });

  const callGemini = options?.deps?.callGemini ?? generateWithGemini;
  const session = createGeminiSession({ maxHttpAttempts: MAX_HTTP_ATTEMPTS_PER_RUN });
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
    options?.deps?.discoverModels ??
    (options?.deps?.callGemini ? undefined : discoverGeminiModels);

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

  const snapshotJson = formatFourEngineSnapshotForGemini(researchSnapshot);
  const geminiUserPrompt = [
    `TOPIC: "${topic}"`,
    input.manualBrief?.trim() ? `CREATOR BRIEF: ${input.manualBrief.trim()}` : '',
    input.selectedAngle?.trim() ? `SELECTED ANGLE: ${input.selectedAngle.trim()}` : '',
    input.customFocus?.trim() ? `CUSTOM FOCUS: ${input.customFocus.trim()}` : '',
    `SETTINGS: mode=${input.mode}, workflow=${input.workflow}, tone=${input.tone}, length=${input.lengthLabel}, audienceDepth=${input.audienceDepth}, webVerification=${input.requireWebVerification !== false}`,
    '',
    'COMPLETE FOUR-ENGINE RESEARCH SNAPSHOT (ONLY internal sources collected for this job):',
    snapshotJson,
    '',
    'TASKS:',
    '1. Perform independent live scientific & web research (via Google Search grounding when available) on primary agencies (NASA, ESA, JPL, STScI, NSO, EHT, CERN) and papers (peer-reviewed journals vs arXiv preprints clearly distinguished). Record verified findings in `webFindings` using exact `evidenceClassification`, `isPreprint`, and `peerReviewed` flags.',
    '2. Analyze ALL four internal engines above: keep topic-relevant benchmark videos in `acceptedVideos` (exact `videoId`, exact `tab`), relevant channels in `acceptedChannels`, and noise/homonyms in `rejectedItems`.',
    '3. Return sharp `competitorAnalysis`, `contentOpportunity`, `recommendedPackaging`, and `episodeBrief`.',
    '4. Explicitly list any missing metrics, skipped/failed engines, cache freshness, or unverified claims in `dataLimitations` and exact search lookups in `externalSearchQueries`.',
    '5. Leave `acceptedNews` and `acceptedYouTubeUpdates` EMPTY arrays (`[]`).',
    '',
    'Return STRICT JSON ONLY matching this schema:',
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
      competitorAnalysis: {
        strongestBreakouts: ['Video title + breakout reason'],
        channelOutperformers: ['Channel + outlier metric'],
        commonTitlePatterns: ['Recurring title hook patterns'],
        contentSaturation: 'How crowded this topic is and where saturation sits',
        audienceSignals: ['What viewers reward based on views/velocity'],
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

  const systemInstruction = buildFourEngineGeminiSystemPrompt({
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

  const allowSearchGrounding =
    input.requireWebVerification !== false && !session.groundingBlocked;

  let modelUsed = '';
  let grounded = false;
  let groundingWarning: string | undefined;
  let liveResearchStatus: GeminiLiveResearchStatus = 'ungrounded';
  let partialResult = false;
  let errorKind: string | undefined;
  let errorMessage: string | undefined;
  const allGroundedSources: GroundedSource[] = [];
  const allSearchQueries: string[] = [];
  let parsedObj: Record<string, unknown> | null = null;
  let callSucceeded = false;

  try {
    const res = await trackedCallGemini({
      apiKey: input.geminiApiKey,
      systemInstruction,
      prompt: geminiUserPrompt,
      selectedModel: effectiveSelectedModel,
      discoveredModels: effectiveDiscoveredModels,
      enableGoogleSearch: allowSearchGrounding,
      jsonMode: !allowSearchGrounding,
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
    grounded = res.grounded && res.groundedSources.length > 0;
    if (res.groundingWarning) groundingWarning = res.groundingWarning;
    pushFallbackEvents(res.fallbackHistory);
    allGroundedSources.push(...res.groundedSources);
    allSearchQueries.push(...res.searchQueries);

    parsedObj = asRecord(extractJsonFromGeminiText(res.text));
    if (!parsedObj && session.httpAttempts < MAX_HTTP_ATTEMPTS_PER_RUN && !options?.signal?.aborted) {
      try {
        const repairRes = await trackedCallGemini({
          apiKey: input.geminiApiKey,
          systemInstruction:
            'Convert the provided research synthesis into ONE valid compact JSON object matching the requested schema. STRICT JSON ONLY, no markdown fences.',
          prompt: `DRAFT TO REPAIR INTO VALID JSON:\n${res.text.slice(0, 12000)}`,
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
      pushUniqueWarn('پاسخ Gemini قالب JSON معتبر نداشت؛ داده‌های ۴ موتور داخلی کامل حفظ شدند.');
    }

    if (grounded && allGroundedSources.length > 0) {
      liveResearchStatus = 'grounded';
    } else if (session.groundingBlocked || groundingWarning) {
      liveResearchStatus = 'unavailable';
    } else {
      liveResearchStatus = 'ungrounded';
    }
  } catch (err: unknown) {
    if (err instanceof Error && err.name === 'AbortError') throw err;
    if (err instanceof GeminiApiError && err.kind === 'no_key') throw err;
    // Preserve partial four-engine results instead of throwing away collected research!
    partialResult = true;
    liveResearchStatus = 'failed';
    errorKind = err instanceof GeminiApiError ? err.kind : 'unknown';
    errorMessage = err instanceof Error ? err.message : 'Gemini live research failed';
    pushUniqueWarn(
      `تحقیق زنده Gemini متوقف شد (${errorMessage})؛ داده‌های ۴ موتور داخلی بدون هیچ fallback اخباری حفظ شدند.`,
    );
  }

  // Normalize audit packet & strictly strip any app-news fields
  const rawAudit = normalizeAuditPacket(parsedObj ?? {}, allGroundedSources, rawSnapshot);
  const cleanedAudit: GeminiAuditPacket = {
    ...rawAudit,
    acceptedNews: [],
    acceptedYouTubeUpdates: [],
  };

  // STRICT FAIL-CLOSED URL allowlist: ONLY real URLs from the 4 engines + Gemini groundedSources
  const allowedUrls = new Set<string>();
  for (const u of collectSnapshotUrls(researchSnapshot)) {
    const c = canonicalizeVerificationUrl(u);
    if (c) allowedUrls.add(c);
  }
  for (const g of allGroundedSources) {
    const c = canonicalizeVerificationUrl(g.url);
    if (c) allowedUrls.add(c);
  }
  const urlGate = verifyAndFilterUrlsAgainstEvidence(cleanedAudit, allowedUrls);
  const finalAudit: GeminiAuditPacket = {
    ...urlGate.audit,
    acceptedNews: [],
    acceptedYouTubeUpdates: [],
  };
  if (urlGate.droppedCount > 0) {
    pushUniqueWarn(
      `${urlGate.droppedCount} لینک تأییدنشده توسط فیلتر fail-closed ضد-توهم حذف شد.`,
    );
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
      ...defaultExternalQueries,
    ],
    10,
  );

  const counts = summarizeCounts(rawSnapshot, finalAudit, allGroundedSources, 0, 0);
  const httpAttempts = Math.max(session.httpAttempts, localCallCount);
  const sourceMode: GeminiSourceMode =
    grounded && allGroundedSources.length > 0 ? 'google_grounded' : 'four_engines_only';

  options?.onProgress?.({
    stage: 'done',
    round: 1,
    maxRounds: 1,
    messageFa: partialResult
      ? 'داده‌های ۴ موتور داخلی ذخیره شد (تحقیق زنده Gemini با خطا متوقف شد).'
      : callSucceeded
        ? 'تحقیق ۴ موتور داخلی + تحلیل زنده Gemini تکمیل شد.'
        : 'تکمیل شد.',
    progressPct: 100,
    activeModel: modelUsed || undefined,
  });

  // NOTE: Do NOT call buildProjectPrompt here — ProjectPromptStudio is the single
  // authoritative local prompt compiler.
  return {
    topic,
    englishPrompt: '',
    persianAuditPrompt: '',
    resolvedPillar,
    resolvedNarrativeMode,
    selectedCosyCodes,
    roundsCompleted: 1,
    modelUsed: modelUsed || 'unavailable',
    grounded: grounded && allGroundedSources.length > 0,
    ...(groundingWarning ? { groundingWarning } : {}),
    liveResearchStatus,
    fallbackHistory,
    lastPlan,
    audit: finalAudit,
    researchSnapshot,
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
    orchestrationMode: 'four_engine_direct',
    toolExecutionLog,
    httpAttempts,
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
    input.includeCosyVoicePlan ? buildGeminiCosyVoiceContext() : '',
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
        ctx.unfairAdvantageAngle ? `- Target Differentiated Angle: ${ctx.unfairAdvantageAngle}` : '',
        ctx.keyFacts && ctx.keyFacts.length > 0
          ? `- Verified Mechanisms / Facts:\n${ctx.keyFacts.slice(0, 6).map((f) => `  * ${f}`).join('\n')}`
          : '',
        ctx.misconceptions && ctx.misconceptions.length > 0
          ? `- Misconceptions to Avoid Repeating:\n${ctx.misconceptions.slice(0, 4).map((m) => `  * ${m}`).join('\n')}`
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
    `Expected format: mode=${input.mode}, tone=${input.tone}, workflow=${input.workflow}, length=${input.lengthLabel}, audienceDepth=${input.audienceDepth}, includeCosyVoicePlan=${String(input.includeCosyVoicePlan)}.`,
    'Check Channel Identity V2.1 fidelity (cinematic Space Science Entertainment, NOT dry textbook), epistemic honesty (Show How We Know + What We Know/Means/Still Don’t Know), multi-topic numbers/units/error-bars accuracy, 10-dimension Red Team weaknesses, 2025/2026 YouTube SEO/monetization safety (Inauthentic Content, Altered disclosure, EDSA, ESA-Webb attribution), humanizer/burstiness thresholds, and strict TTS speakability without [PAUSE].',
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
        'Complete, surgical, ready-to-paste English prompt telling the external AI exactly what lines/issues to fix while passing all 10 Red Team dimensions (>=8.5/10), 2025/2026 YouTube SEO hierarchy, and returning cosyvoice_production_script.txt (Top Packaging -> Body timed A-Q verbatim Instruction -> Bottom SEO) and clean_tts_script.txt (PURE spoken narration ONLY) with ZERO [PAUSE] + concise Audit Summary Report.',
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
