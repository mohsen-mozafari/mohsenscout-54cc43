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
import type { Story } from './feed';
import {
  GeminiApiError,
  createGeminiSession,
  discoverGeminiModels,
  extractJsonFromGeminiText,
  generateWithGemini,
  type GeminiCallOptions,
  type GeminiCallResult,
  type GeminiContent,
  type GeminiFallbackEvent,
  type GroundedSource,
} from './gemini-client';
import {
  GEMINI_TOOL_DECLARATIONS,
  createGeminiToolBudget,
  executeGeminiToolCall,
  type GeminiToolExecutionContext,
  type GeminiToolSnapshotCollector,
} from './gemini-tools';
import {
  buildGeminiChannelContext,
  buildGeminiCosyVoiceContext,
  buildGeminiHumanizerRules,
  buildGeminiQualityPolicy,
  buildGeminiTabsCatalog,
} from './gemini-context';
import { createTtlCache } from './gemini-quota-manager';
import {
  searchLiveScienceAndNews,
  type ScienceSearchParams,
  type ScienceSearchResult,
} from './science-search';
import type {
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
  GeminiSourceMode,
  GeminiTabExecutionPlan,
  GeminiTabSummaryCounts,
  GeminiToolExecutionEntry,
  GeminiVerifiedWebFinding,
  GeminiYouTubeSearchPlan,
} from './gemini-types';
import type { ScriptAuditReport } from './humanizer-audit';
import { analyzeOpportunityVideos, type OpportunityAnalysis } from './opportunity';
import {
  buildProjectPrompt,
  type PersianOutputStyle,
  type ProjectPromptMode,
  type ProjectPromptTone,
  type PromptAudienceDepth,
  type PromptTargetLength,
  type PromptWorkflow,
} from './project-prompt';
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
  spaceNewsCandidates?: readonly GeminiNewsCandidate[];
  youtubeNewsCandidates?: readonly GeminiNewsCandidate[];
  projectLinkedStories?: readonly Story[];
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

const YT_ORDERS = ['relevance', 'date', 'viewCount'] as const;
const YT_DURATIONS = ['any', 'short', 'medium', 'long'] as const;
const PY_SINCES = ['any', 'hour', 'today', 'week', 'month', 'year'] as const;
const PY_SORTS = ['breakout', 'momentum', 'views', 'engagement', 'likes', 'recent'] as const;

const DEFAULT_FALLBACK_CHANNELS = ['@astrumspace', '@coolworldslab', '@drbecky'];

const TOOL_CACHE_TTL_MS = 15 * 60_000;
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
const scienceSearchCache = createTtlCache<ScienceSearchResult>({
  ttlMs: TOOL_CACHE_TTL_MS,
  maxEntries: 40,
});

function buildEmptyScienceResult(newsQuery = '', paperQuery = ''): ScienceSearchResult {
  return {
    newsQuery,
    paperQuery,
    articles: [],
    papers: [],
    errors: [],
  };
}

function emptyScienceSearchNoop(params: ScienceSearchParams): Promise<ScienceSearchResult> {
  return Promise.resolve(buildEmptyScienceResult(params.newsQuery, params.paperQuery));
}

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

function dedupeBy<T>(items: T[], keyFn: (x: T) => string): T[] {
  const map = new Map<string, T>();
  for (const item of items) map.set(keyFn(item), item);
  return [...map.values()];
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

function clampInt(raw: unknown, min: number, max: number, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function pickOne<T extends string>(raw: unknown, allowed: readonly T[], fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  for (const item of allowed) {
    if (item === raw) return item;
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

function buildPlanSystemContext(
  resolvedPillar: ResolvedChannelPillarId,
  resolvedNarrativeMode: ResolvedNarrativeModeId,
  isAndroid: boolean,
  voiceCard?: string,
  customFocus?: string,
): string {
  const pillarMeta = getChannelPillarMeta(resolvedPillar);
  const narrativeMeta = getNarrativeModeMeta(resolvedNarrativeMode);
  const parts = [
    '# ROLE: YOUTUBE SPACE-SCIENCE RESEARCH PLANNER',
    'You manage the in-app research tools for MOHSEN SCOUT — a Space Science Entertainment channel ("Show How We Know", evidence-first, accessible wonder).',
    `Active Pillar: ${pillarMeta.enLabel} (${pillarMeta.id}) | Narrative Mode: ${narrativeMeta.enLabel} (${narrativeMeta.id})`,
    'CRITICAL QUERY RULE: Always disambiguate homonyms (e.g., add astronomy/astrophysics/NASA/JWST terms for words like "Sun", "Moon", "Eclipse", "Titan", "Nova", "Mercury", "Horizon") so music videos, movies, skincare, or cities NEVER pollute results.',
    'SCIENCE SEARCH RULE: Produce concise, focused 2-4 word English `scienceSearch.newsQuery` (for live Spaceflight News API v4) and `scienceSearch.paperQuery` (for arXiv astro-ph & OpenAlex astrophysics papers) — e.g. "Parker Solar Probe corona" instead of long sentences.',
    'CHANNEL ANALYZER RULE: Prefer real topic-specific channel IDs discovered from search results when provided; only guess well-known `@handles` as initial fallback.',
  ];
  if (customFocus?.trim()) {
    parts.push(`CREATOR FOCUS: ${customFocus.trim()}`);
  }
  if (voiceCard?.trim()) {
    parts.push(`CREATOR VOICE CARD (summary): ${voiceCard.trim().slice(0, 400)}`);
  }
  parts.push('', buildGeminiTabsCatalog(isAndroid));
  return parts.join('\n');
}

function buildAuditSystemContext(params: {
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
  const narrativeMeta = getNarrativeModeMeta(params.narrativeMode);
  const prodMeta = getProductionLevelMeta(params.productionLevel);
  const channelIdentityBlock = buildGeminiChannelContext({
    pillar: params.pillar,
    narrativeMode: params.narrativeMode,
    productionLevel: params.productionLevel,
    voiceCard: params.voiceCard,
  });
  return [
    '# ROLE: SENIOR SPACE-SCIENCE AUDITOR, WEB RESEARCHER & EPISODE STRATEGIST',
    'Channel Identity V2.1 Core: Space Science Entertainment (cinematic, curiosity-led, human tone — NEVER dry textbook, NEVER sensationalist conspiracy).',
    `Active Lens: Pillar=${pillarMeta.enLabel} | Narrative=${narrativeMeta.enLabel} | Visuals=${prodMeta.enLabel} | Format=${params.mode}, Tone=${params.tone}, Length=${params.lengthLabel}, Depth=${params.audienceDepth}`,
    params.customFocus?.trim() ? `Active Creator Focus: ${params.customFocus.trim()}` : '',
    'Epistemic Pillars: "Show How We Know" + strict separation of What We Know / What It Means / What We Still Don\'t Know + primary institutional rigor (NASA/ESA/STScI/arXiv/Nature/Science).',
    '',
    channelIdentityBlock,
    '',
    buildGeminiQualityPolicy(),
  ]
    .filter((line) => line !== undefined)
    .join('\n');
}

function buildCompactScienceQuery(topic: string): string {
  const words = topic
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter((w) => w.length >= 2)
    .slice(0, 4);
  return words.join(' ') || 'astrophysics space';
}

function buildFallbackPlan(
  topic: string,
  mode: string,
  isAndroid: boolean,
): GeminiTabExecutionPlan {
  const q = buildDisambiguatedTopicQuery(topic);
  const sciQ = buildCompactScienceQuery(topic);
  const preferredDuration = mode === 'short' ? 'short' : 'long';
  return {
    rationaleFa: 'برنامه پیش‌فرض علمی برای جلوگیری از نویز و کشف منابع معتبر.',
    youtubeSearch: {
      query: `${q} documentary explainer`,
      order: 'relevance',
      duration: preferredDuration,
      days: 365,
      count: 15,
      language: 'en',
      region: '',
    },
    opportunityRadar: {
      query: q,
      order: 'viewCount',
      duration: preferredDuration,
      days: 180,
      count: 20,
      language: 'en',
    },
    channelAnalyzerTargets: DEFAULT_FALLBACK_CHANNELS.slice(0, 2),
    pythonScout: {
      enabled: isAndroid,
      topic: q,
      since: 'month',
      length: preferredDuration,
      sort: 'breakout',
      maxResults: 15,
    },
    scienceSearch: {
      enabled: true,
      newsQuery: sciQ,
      paperQuery: sciQ,
    },
  };
}

function sanitizePlan(
  raw: Record<string, unknown> | null,
  topic: string,
  mode: string,
  isAndroid: boolean,
): GeminiTabExecutionPlan {
  const fallback = buildFallbackPlan(topic, mode, isAndroid);
  if (!raw) return fallback;

  const yt = asRecord(raw.youtubeSearch);
  const rd = asRecord(raw.opportunityRadar);
  const py = asRecord(raw.pythonScout);
  const sci = asRecord(raw.scienceSearch);
  const rawTargets = Array.isArray(raw.channelAnalyzerTargets)
    ? raw.channelAnalyzerTargets.map(sanitizeChannelTarget).filter((x): x is string => Boolean(x))
    : [];
  const uniqueTargets = [...new Set(rawTargets)].slice(0, 2);

  const fallbackSci = fallback.scienceSearch ?? {
    enabled: true,
    newsQuery: buildCompactScienceQuery(topic),
    paperQuery: buildCompactScienceQuery(topic),
  };

  return {
    rationaleFa:
      typeof raw.rationaleFa === 'string' && raw.rationaleFa.trim()
        ? raw.rationaleFa.trim()
        : fallback.rationaleFa,
    youtubeSearch: {
      query:
        typeof yt?.query === 'string' && yt.query.trim()
          ? buildDisambiguatedTopicQuery(yt.query)
          : fallback.youtubeSearch.query,
      order: pickOne(yt?.order, YT_ORDERS, fallback.youtubeSearch.order),
      duration: pickOne(yt?.duration, YT_DURATIONS, fallback.youtubeSearch.duration),
      days: clampInt(yt?.days, 0, 365, fallback.youtubeSearch.days),
      count: clampInt(yt?.count, 10, 25, fallback.youtubeSearch.count),
      language: yt?.language === '' ? '' : 'en',
      region: yt?.region === 'US' || yt?.region === 'GB' ? yt.region : '',
    },
    opportunityRadar: {
      query:
        typeof rd?.query === 'string' && rd.query.trim()
          ? buildDisambiguatedTopicQuery(rd.query)
          : fallback.opportunityRadar.query,
      order: pickOne(rd?.order, YT_ORDERS, fallback.opportunityRadar.order),
      duration: pickOne(rd?.duration, YT_DURATIONS, fallback.opportunityRadar.duration),
      days: clampInt(rd?.days, 7, 365, fallback.opportunityRadar.days),
      count: clampInt(rd?.count, 12, 25, fallback.opportunityRadar.count),
      language: rd?.language === '' ? '' : 'en',
    },
    channelAnalyzerTargets:
      uniqueTargets.length > 0 ? uniqueTargets : fallback.channelAnalyzerTargets,
    pythonScout: {
      enabled: isAndroid ? (typeof py?.enabled === 'boolean' ? py.enabled : true) : false,
      topic:
        typeof py?.topic === 'string' && py.topic.trim()
          ? buildDisambiguatedTopicQuery(py.topic)
          : fallback.pythonScout.topic,
      since: pickOne(py?.since, PY_SINCES, fallback.pythonScout.since),
      length: pickOne(py?.length, YT_DURATIONS, fallback.pythonScout.length),
      sort: pickOne(py?.sort, PY_SORTS, fallback.pythonScout.sort),
      maxResults: clampInt(py?.maxResults, 10, 25, fallback.pythonScout.maxResults),
    },
    scienceSearch: {
      enabled: typeof sci?.enabled === 'boolean' ? sci.enabled : true,
      newsQuery:
        typeof sci?.newsQuery === 'string' && sci.newsQuery.trim()
          ? buildCompactScienceQuery(sci.newsQuery)
          : fallbackSci.newsQuery,
      paperQuery:
        typeof sci?.paperQuery === 'string' && sci.paperQuery.trim()
          ? buildCompactScienceQuery(sci.paperQuery)
          : fallbackSci.paperQuery,
    },
  };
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

function mergeTabRawSnapshots(
  prev: GeminiTabRawSnapshot,
  next: GeminiTabRawSnapshot,
): GeminiTabRawSnapshot {
  const ytMap = new Map<string, Video>();
  for (const v of prev.youtubeVideos) ytMap.set(v.id, v);
  for (const v of next.youtubeVideos) ytMap.set(v.id, v);

  let mergedRadar: OpportunityAnalysis | null = next.radarAnalysis ?? prev.radarAnalysis;
  if (prev.radarAnalysis && next.radarAnalysis) {
    const candMap = new Map(prev.radarAnalysis.candidates.map((c) => [c.video.id, c]));
    for (const c of next.radarAnalysis.candidates) candMap.set(c.video.id, c);
    mergedRadar = {
      ...next.radarAnalysis,
      candidates: [...candMap.values()],
      analyzedVideos: candMap.size,
    };
  }

  const chMap = new Map<string, ChannelAnalysis>();
  for (const ch of prev.channelAnalyses) chMap.set(ch.channelId, ch);
  for (const ch of next.channelAnalyses) chMap.set(ch.channelId, ch);

  let mergedPython: AndroidPythonScoutResponse | null = next.pythonResponse ?? prev.pythonResponse;
  if (prev.pythonResponse && next.pythonResponse) {
    const rowMap = new Map<string, Record<string, unknown>>();
    for (const row of prev.pythonResponse.rows) {
      const f = extractPythonRowFields(row);
      const key = f.id || `${f.title}:${f.channel}`;
      if (key) rowMap.set(key, row);
    }
    for (const row of next.pythonResponse.rows) {
      const f = extractPythonRowFields(row);
      const key = f.id || `${f.title}:${f.channel}`;
      if (key) rowMap.set(key, row);
    }
    mergedPython = {
      ...next.pythonResponse,
      rows: [...rowMap.values()],
    };
  }

  let mergedScience: ScienceSearchResult | null = next.scienceResult ?? prev.scienceResult;
  if (prev.scienceResult && next.scienceResult) {
    const articles = dedupeBy(
      [...prev.scienceResult.articles, ...next.scienceResult.articles],
      (a) => a.url.toLowerCase(),
    );
    const papers = dedupeBy(
      [...prev.scienceResult.papers, ...next.scienceResult.papers],
      (p) => p.url.toLowerCase(),
    );
    mergedScience = {
      newsQuery: next.scienceResult.newsQuery || prev.scienceResult.newsQuery,
      paperQuery: next.scienceResult.paperQuery || prev.scienceResult.paperQuery,
      articles,
      papers,
      errors: dedupeStrings([...prev.scienceResult.errors, ...next.scienceResult.errors], 6),
    };
  }

  return {
    youtubeVideos: [...ytMap.values()],
    youtubeError: next.youtubeError ?? prev.youtubeError,
    radarAnalysis: mergedRadar,
    radarError: next.radarError ?? prev.radarError,
    channelAnalyses: [...chMap.values()],
    channelErrors: dedupeStrings([...prev.channelErrors, ...next.channelErrors], 8),
    pythonResponse: mergedPython,
    pythonSkippedReason: next.pythonSkippedReason ?? prev.pythonSkippedReason,
    pythonError: next.pythonError ?? prev.pythonError,
    scienceResult: mergedScience,
    scienceError: next.scienceError ?? prev.scienceError,
  };
}

function summarizeRawTabsForAudit(
  snapshot: GeminiTabRawSnapshot,
  spaceNewsCandidates: readonly GeminiNewsCandidate[] = [],
  youtubeNewsCandidates: readonly GeminiNewsCandidate[] = [],
): string {
  const sections: string[] = [];

  sections.push('## TAB 1: YouTube Search Raw Results (tab="youtubeSearch")');
  if (snapshot.youtubeError) {
    sections.push(`ERROR: ${snapshot.youtubeError}`);
  } else if (snapshot.youtubeVideos.length === 0) {
    sections.push('NONE returned.');
  } else {
    for (const v of snapshot.youtubeVideos.slice(0, 20)) {
      const viewsStat = v.stats.find((s) => /view/i.test(s.label))?.count ?? '?';
      sections.push(
        `- ID=${v.id} | Title="${v.title}" | Ch="${v.channel}" | Views=${viewsStat} | Dur=${v.duration || '?'} | Date=${v.date?.slice(0, 10) || '?'} | Desc="${(v.description ?? '').replace(/\s+/g, ' ').slice(0, 90)}"`,
      );
    }
  }

  sections.push('', '## TAB 2: Opportunity Radar Raw Candidates (tab="opportunityRadar")');
  if (snapshot.radarError) {
    sections.push(`ERROR: ${snapshot.radarError}`);
  } else if (!snapshot.radarAnalysis || snapshot.radarAnalysis.candidates.length === 0) {
    sections.push('NONE returned.');
  } else {
    for (const c of snapshot.radarAnalysis.candidates.slice(0, 20)) {
      const ratio = c.viewsPerSub != null ? `${c.viewsPerSub.toFixed(2)}x` : 'n/a';
      const viewsDisplay =
        c.views != null
          ? String(c.views)
          : (c.video.stats.find((s) => /view/i.test(s.label))?.count ?? '?');
      sections.push(
        `- ID=${c.video.id} | Title="${c.video.title}" | Ch="${c.video.channel}" | Subs=${c.channelSubscribers ?? '?'} | Views=${viewsDisplay} | V/S=${ratio} | Band=${c.band ?? 'unscored'} | Score=${c.momentumScore ?? 'n/a'} | Date=${c.video.date?.slice(0, 10) || '?'}`,
      );
    }
  }

  sections.push('', '## TAB 3: Channel Analyzer Audits (acceptedChannels)');
  if (snapshot.channelErrors.length > 0) {
    sections.push(`ERRORS: ${snapshot.channelErrors.join(' | ')}`);
  }
  if (snapshot.channelAnalyses.length === 0) {
    sections.push('NONE returned.');
  } else {
    for (const ch of snapshot.channelAnalyses) {
      const topOutliers = ch.candidates
        .slice(0, 4)
        .map(
          (c) =>
            `"${c.row.title}" (${c.row.viewCount.toLocaleString()}, ${Number.isFinite(c.row.outlierScore) ? `${c.row.outlierScore.toFixed(1)}x` : '?'})`,
        )
        .join(' ; ');
      const words = ch.winningTitleWords
        .slice(0, 8)
        .map((w) => w.word)
        .join(', ');
      sections.push(
        `- Channel="${ch.dataset.channel.title}" | ID=${ch.channelId} | Subs=${ch.dataset.channel.subscriberCount} | MedianViews=${ch.dataset.summary.medianViews} | Uploads/Mo=${ch.uploadsPerMonth ?? 'n/a'} | WinningWords=[${words}] | TopOutliers=[${topOutliers}]`,
      );
    }
  }

  sections.push('', '## TAB 4: Python Scout Results (tab="pythonScout")');
  if (snapshot.pythonSkippedReason) {
    sections.push(`SKIPPED: ${snapshot.pythonSkippedReason}`);
  } else if (snapshot.pythonError) {
    sections.push(`ERROR: ${snapshot.pythonError}`);
  } else if (!snapshot.pythonResponse || snapshot.pythonResponse.rows.length === 0) {
    sections.push('NONE returned.');
  } else {
    for (const row of snapshot.pythonResponse.rows.slice(0, 20)) {
      const f = extractPythonRowFields(row);
      sections.push(
        `- ID=${f.id || '?'} | Title="${f.title}" | Ch="${f.channel}" | Subs=${f.subscribers || '?'} | Views=${f.views || '?'} | V/S=${f.breakout || '?'}${f.momentum ? ` | Score=${f.momentum}` : ''}${f.format ? ` | Format=${f.format}` : ''} | Date=${f.publishedAt || '?'}`,
      );
    }
  }

  const liveArticles = snapshot.scienceResult?.articles ?? [];
  const livePapers = snapshot.scienceResult?.papers ?? [];
  if (liveArticles.length > 0) {
    sections.push(
      '',
      '## TAB 5: Live Space & Science News (Spaceflight News API v4 — NASA/ESA/JPL/Outlets)',
    );
    for (const a of liveArticles.slice(0, 10)) {
      sections.push(
        `- ID=${a.id} | Source="${a.source}" (${a.official ? 'Official' : 'Outlet'}) | Date=${a.publishedAt || '?'} | Title="${a.title}" | URL=${a.url}${a.summary ? ` | Summary="${a.summary}"` : ''}`,
      );
    }
  }
  if (livePapers.length > 0) {
    sections.push(
      '',
      '## TAB 6: Live Peer-Reviewed Astrophysics Papers (arXiv astro-ph & OpenAlex)',
    );
    for (const p of livePapers.slice(0, 12)) {
      const auth = p.authors.length > 0 ? ` | Authors=${p.authors.join(', ')}` : '';
      const cites = p.citedByCount != null ? ` | Citations=${p.citedByCount}` : '';
      const doi = p.doi ? ` | DOI=${p.doi}` : '';
      sections.push(
        `- ID=${p.id} | Provider=${p.provider} | Source="${p.source}" | Date=${p.publishedAt || '?'}${cites}${auth}${doi} | Title="${p.title}" | URL=${p.url}${p.abstractSnippet ? ` | Abstract="${p.abstractSnippet}"` : ''}`,
      );
    }
  }

  if (spaceNewsCandidates.length > 0) {
    sections.push('', '## ADDITIONAL Space & Science News Candidates (Audit Strictly for Topic)');
    for (const s of spaceNewsCandidates.slice(0, 12)) {
      sections.push(
        `- ID=${s.id} | Source="${s.source}" (${s.official ? 'Official' : 'Outlet'}) | Date=${s.publishedAt || '?'} | Title="${s.title}" | URL=${s.url}${s.summary ? ` | Summary="${s.summary.replace(/\s+/g, ' ').slice(0, 120)}"` : ''}`,
      );
    }
  }

  if (youtubeNewsCandidates.length > 0) {
    sections.push('', '## ADDITIONAL YouTube Creator & Policy News Candidates (Keep Useful 2025/2026 Signals Only)');
    for (const u of youtubeNewsCandidates.slice(0, 8)) {
      sections.push(
        `- ID=${u.id} | Source="${u.source}" | Date=${u.publishedAt || '?'} | Title="${u.title}" | URL=${u.url}${u.summary ? ` | Summary="${u.summary.replace(/\s+/g, ' ').slice(0, 120)}"` : ''}`,
      );
    }
  }

  const discovered = discoverTopChannelsFromSnapshot(snapshot, 6);
  if (discovered.length > 0) {
    sections.push('', '## DISCOVERED REAL TOPIC CHANNELS (Use exact channelId in refinementAdvice.channelTargets)');
    for (const d of discovered) {
      sections.push(
        `- channelId=${d.channelId} | Title="${d.title}" | FoundIn=[${d.sources.join(',')}] | Hits=${d.appearances} | Subs=${d.subscribers || '?'} | MaxViews=${Math.round(d.maxViews)} | MaxV/S=${d.maxBreakout > 0 ? `${d.maxBreakout.toFixed(1)}x` : '?'}`,
      );
    }
  }

  return sections.join('\n');
}

async function defaultRunYouTubeSearch(
  query: string,
  options: Options,
  key: string,
  signal?: AbortSignal,
): Promise<Video[]> {
  const cacheKey = JSON.stringify(['yt', query.trim().toLowerCase(), options]);
  const cached = ytSearchCache.get(cacheKey);
  if (cached) return cached;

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
  return page.items;
}

async function defaultRunRadarSearch(
  query: string,
  options: Options,
  key: string,
  signal?: AbortSignal,
): Promise<OpportunityAnalysis> {
  const cacheKey = JSON.stringify(['radar', query.trim().toLowerCase(), options]);
  const cached = radarSearchCache.get(cacheKey);
  if (cached) return cached;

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
  return analysis;
}

async function defaultRunChannelAudit(
  input: string,
  key: string,
  signal?: AbortSignal,
): Promise<ChannelAnalysis> {
  const cacheKey = `ch:${input.trim().toLowerCase()}`;
  const cached = channelAuditCache.get(cacheKey);
  if (cached) return cached;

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
  return result;
}

async function defaultRunPythonScout(
  plan: GeminiPythonScoutPlan,
  key: string,
  signal?: AbortSignal,
): Promise<AndroidPythonScoutResponse> {
  const cacheKey = JSON.stringify([
    'py',
    plan.topic.trim().toLowerCase(),
    plan.since,
    plan.length,
    plan.sort,
    plan.maxResults,
  ]);
  const cached = pythonScoutCache.get(cacheKey);
  if (cached) return cached;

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
  return res;
}

async function cachedDefaultRunScienceSearch(
  params: ScienceSearchParams,
): Promise<ScienceSearchResult> {
  const cacheKey = JSON.stringify([
    'sci',
    params.newsQuery.trim().toLowerCase(),
    (params.paperQuery ?? params.newsQuery).trim().toLowerCase(),
  ]);
  const cached = scienceSearchCache.get(cacheKey);
  if (cached) return cached;
  const result = await searchLiveScienceAndNews(params);
  if (result.articles.length > 0 || result.papers.length > 0) {
    scienceSearchCache.set(cacheKey, result);
  }
  return result;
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

function mergeEpisodeBriefs(
  prev: GeminiEpisodeBrief | undefined,
  next: GeminiEpisodeBrief | undefined,
): GeminiEpisodeBrief | undefined {
  if (!prev) return next;
  if (!next) return prev;
  return {
    unfairAdvantageAngle: next.unfairAdvantageAngle || prev.unfairAdvantageAngle,
    keyPhysicalMechanisms: dedupeStrings(
      [...prev.keyPhysicalMechanisms, ...next.keyPhysicalMechanisms],
      6,
    ),
    commonMisconceptions: dedupeStrings(
      [...prev.commonMisconceptions, ...next.commonMisconceptions],
      5,
    ),
    openQuestions: dedupeStrings([...prev.openQuestions, ...next.openQuestions], 4),
    recommendedTitles: dedupeStrings([...next.recommendedTitles, ...next.recommendedTitles], 5),
    recommendedHooks: dedupeStrings([...next.recommendedHooks, ...next.recommendedHooks], 4),
    seoPrimaryKeywords: dedupeStrings([...next.seoPrimaryKeywords, ...next.seoPrimaryKeywords], 8),
    disambiguatedSearchQueries: dedupeStrings(
      [...prev.disambiguatedSearchQueries, ...next.disambiguatedSearchQueries],
      6,
    ),
    persianSummaryFa: next.persianSummaryFa || prev.persianSummaryFa,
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
      webFindings.push({
        title,
        url,
        sourceName: safeStr(r.sourceName, 'Web source').trim(),
        publishedOrYear: safeStr(r.publishedOrYear).trim(),
        keyFact: safeStr(r.keyFact).trim(),
        epistemicStatus,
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

function mergeAuditPackets(
  prev: GeminiAuditPacket | null,
  next: GeminiAuditPacket,
): GeminiAuditPacket {
  if (!prev) return next;
  return {
    acceptedVideos: dedupeBy([...prev.acceptedVideos, ...next.acceptedVideos], (v) => v.videoId),
    acceptedChannels: dedupeBy(
      [...prev.acceptedChannels, ...next.acceptedChannels],
      (c) => c.channelId,
    ),
    acceptedNews: dedupeBy([...prev.acceptedNews, ...next.acceptedNews], (n) =>
      n.url.toLowerCase(),
    ),
    acceptedYouTubeUpdates: dedupeBy(
      [...prev.acceptedYouTubeUpdates, ...next.acceptedYouTubeUpdates],
      (u) => u.url.toLowerCase(),
    ),
    rejectedItems: dedupeBy([...prev.rejectedItems, ...next.rejectedItems], (r) =>
      `${r.tab}:${r.idOrHandle || r.label}`.toLowerCase(),
    ),
    webFindings: dedupeBy([...prev.webFindings, ...next.webFindings], (w) => w.url.toLowerCase()),
    episodeBrief: mergeEpisodeBriefs(prev.episodeBrief, next.episodeBrief),
    qualityPassed: next.qualityPassed,
    completenessNoteFa: next.completenessNoteFa,
    refinementNeeded: next.refinementNeeded,
    refinementAdvice: next.refinementAdvice,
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

function collectAllowedEvidenceUrls(
  snapshot: GeminiTabRawSnapshot,
  groundedSources: readonly GroundedSource[],
  spaceNewsCandidates: readonly GeminiNewsCandidate[],
  youtubeNewsCandidates: readonly GeminiNewsCandidate[],
  projectLinkedStories: readonly Story[] = [],
): Set<string> {
  const allowed = new Set<string>();
  const add = (url: string | undefined) => {
    if (!url) return;
    const c = canonicalizeVerificationUrl(url);
    if (c) allowed.add(c);
  };
  for (const a of snapshot.scienceResult?.articles ?? []) add(a.url);
  for (const p of snapshot.scienceResult?.papers ?? []) {
    add(p.url);
    if (p.doi) {
      add(p.doi.startsWith('http') ? p.doi : `https://doi.org/${p.doi}`);
    }
  }
  for (const g of groundedSources) add(g.url);
  for (const s of spaceNewsCandidates) add(s.url);
  for (const y of youtubeNewsCandidates) add(y.url);
  for (const p of projectLinkedStories) add(p.url);
  return allowed;
}

/**
 * Deterministic zero-quota URL anti-hallucination gate.
 * When a real evidence pool exists (SNAPI / arXiv / OpenAlex / Google Search grounding / candidates),
 * drops any `acceptedNews` or `webFindings` entries whose URL was invented or altered by the LLM.
 */
export function verifyAndFilterUrlsAgainstEvidence(
  audit: GeminiAuditPacket,
  allowedUrls: ReadonlySet<string>,
): { audit: GeminiAuditPacket; droppedCount: number } {
  if (allowedUrls.size === 0) return { audit, droppedCount: 0 };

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

function buildVideoDescriptionLookup(snapshot: GeminiTabRawSnapshot): Map<string, string> {
  const map = new Map<string, string>();
  for (const v of snapshot.youtubeVideos) {
    if (v.id) map.set(v.id, v.description ?? '');
  }
  for (const c of snapshot.radarAnalysis?.candidates ?? []) {
    if (c.video.id && !map.has(c.video.id)) {
      map.set(c.video.id, c.video.description ?? '');
    }
  }
  return map;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err: unknown) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

function normalizePromptMode(raw: string): ProjectPromptMode {
  if (raw === 'short' || raw === 'titles' || raw === 'audit') return raw;
  return 'long';
}

function normalizePromptTone(raw: string): ProjectPromptTone {
  if (
    raw === 'cinematic' ||
    raw === 'scientific' ||
    raw === 'storytelling' ||
    raw === 'casual' ||
    raw === 'news' ||
    raw === 'mindblowing' ||
    raw === 'calm' ||
    raw === 'debunk'
  ) {
    return raw;
  }
  if (raw === 'investigative') return 'storytelling';
  return 'scientific';
}

function normalizeAudienceDepth(raw: string): PromptAudienceDepth {
  if (raw === 'deep' || raw === 'story') return raw;
  return 'broad';
}

function normalizeWorkflow(raw: string): PromptWorkflow {
  if (raw === 'phase1' || raw === 'phase2') return raw;
  return 'single';
}

function normalizePersianStyle(raw?: string): PersianOutputStyle {
  return raw === 'faithful' ? 'faithful' : 'natural';
}

const MAX_FC_TURNS = 3;
const MAX_HTTP_ATTEMPTS_PER_RUN = 8;

interface FunctionCallingLoopResult {
  supported: boolean;
  modelUsed: string;
  fallbackHistory: GeminiFallbackEvent[];
  legacyPlanText?: string;
  budgetExhaustedWarning?: string;
}

function looksLikeLegacyJsonPlan(text: string): boolean {
  const parsed = asRecord(extractJsonFromGeminiText(text));
  if (!parsed) return false;
  return Boolean(parsed.youtubeSearch || parsed.opportunityRadar || parsed.scienceSearch);
}

function buildFunctionCallingSystemPrompt(
  resolvedPillar: ResolvedChannelPillarId,
  resolvedNarrativeMode: ResolvedNarrativeModeId,
  isAndroid: boolean,
  hasYouTubeKey: boolean,
): string {
  const pillarMeta = getChannelPillarMeta(resolvedPillar);
  const modeMeta = getNarrativeModeMeta(resolvedNarrativeMode);
  return [
    'You are the research orchestrator for MOHSEN SCOUT, a Persian astrophysics & space science YouTube production app.',
    `Active Channel Pillar: ${pillarMeta.enLabel}. Narrative Mode: ${modeMeta.enLabel}.`,
    'Use the provided read-only function tools to gather verified evidence BEFORE finalizing.',
    'Rules:',
    '- Always call search_scientific_sources for primary space news, arXiv astro-ph preprints (not peer-reviewed), and OpenAlex papers.',
    hasYouTubeKey
      ? '- Call search_youtube_videos and/or run_opportunity_radar with focused English queries to find real competitor benchmarks and breakout videos.'
      : '- YouTube API key is not configured, so skip YouTube/Radar/Channel tools unless explicitly needed.',
    hasYouTubeKey
      ? '- After inspecting real video IDs and channels, you may optionally call analyze_youtube_channel (with real @handle or UC... ID) or fetch_video_intelligence on the strongest video IDs.'
      : '',
    isAndroid
      ? '- Android native Python Scout is available via run_python_scout.'
      : '- Python Scout is Android-only; do NOT call run_python_scout on this platform.',
    '- You can call search_project_news_cache and get_project_linked_evidence if helpful for discovery/context (remember: cache is discovery only, not independent verification).',
    '- Call independent tools in parallel in the same turn to conserve free-tier requests.',
    '- Never fabricate URLs, DOIs, video IDs, metrics, or peer-review status.',
    '- Once you have gathered sufficient evidence, reply briefly stating you are ready for synthesis (no more tool calls).',
  ]
    .filter(Boolean)
    .join('\n');
}

async function runFunctionCallingToolLoop(params: {
  callGemini: (opts: GeminiCallOptions) => Promise<GeminiCallResult>;
  apiKey: string;
  selectedModel: string;
  discoveredModels: readonly string[];
  session: ReturnType<typeof createGeminiSession>;
  signal?: AbortSignal;
  systemInstruction: string;
  userPrompt: string;
  toolCtx: GeminiToolExecutionContext;
  onModelAttempt?: (model: string) => void;
  onProgress?: (msgFa: string) => void;
}): Promise<FunctionCallingLoopResult> {
  const conversation: GeminiContent[] = [
    { role: 'user', parts: [{ text: params.userPrompt }] },
  ];
  const fallbackHistory: GeminiFallbackEvent[] = [];
  let modelUsed = '';
  let budgetExhaustedWarning: string | undefined;

  for (let turn = 1; turn <= MAX_FC_TURNS; turn += 1) {
    if (params.signal?.aborted) {
      const err = new Error('تحقیق هوشمند Gemini لغو شد.');
      err.name = 'AbortError';
      throw err;
    }

    let res: GeminiCallResult;
    try {
      res = await params.callGemini({
        apiKey: params.apiKey,
        prompt: params.userPrompt,
        contents: conversation,
        systemInstruction: params.systemInstruction,
        selectedModel: params.selectedModel,
        discoveredModels: params.discoveredModels,
        functionDeclarations: GEMINI_TOOL_DECLARATIONS,
        toolConfig: { functionCallingConfig: { mode: 'AUTO' } },
        enableGoogleSearch: false,
        jsonMode: false,
        thinkingMode: 'low',
        taskTier: 'balanced',
        maxOutputTokens: 2048,
        session: params.session,
        signal: params.signal,
        onModelAttempt: (m) => {
          modelUsed = m;
          params.onModelAttempt?.(m);
        },
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') throw err;
      if (err instanceof GeminiApiError && err.kind === 'budget_exhausted') {
        budgetExhaustedWarning = err.message;
        return {
          supported: turn > 1,
          modelUsed,
          fallbackHistory,
          budgetExhaustedWarning,
        };
      }
      if (turn === 1 && err instanceof GeminiApiError && err.kind === 'bad_request') {
        return {
          supported: false,
          modelUsed,
          fallbackHistory,
        };
      }
      throw err;
    }

    modelUsed = res.model || modelUsed;
    for (const ev of res.fallbackHistory) {
      if (fallbackHistory.length < 12) fallbackHistory.push(ev);
    }

    const calls = res.functionCalls ?? [];
    if (calls.length === 0) {
      // Seamless compatibility for models/mocks returning a legacy JSON plan without functionCalls.
      if (turn === 1 && looksLikeLegacyJsonPlan(res.text)) {
        return {
          supported: false,
          modelUsed,
          fallbackHistory,
          legacyPlanText: res.text,
        };
      }
      // If Turn 1 returned neither tool calls nor a JSON plan, fall back cleanly so tools still execute.
      if (turn === 1) {
        return {
          supported: false,
          modelUsed,
          fallbackHistory,
        };
      }
      return {
        supported: true,
        modelUsed,
        fallbackHistory,
      };
    }

    params.onProgress?.(
      `مرحله ابزارها (نوبت ${turn}/${MAX_FC_TURNS}): اجرای ${calls.length} ابزار منتخب Gemini…`,
    );

    const outcomes = await Promise.all(
      calls.map((fc) => executeGeminiToolCall(fc, params.toolCtx)),
    );

    // Echo candidates[0].content verbatim to preserve thoughtSignature & sibling fields on Gemini 3/4.
    const modelContent: GeminiContent = res.rawContent
      ? res.rawContent
      : {
          role: 'model',
          parts: calls.map((fc) => ({ functionCall: fc })),
        };
    conversation.push(modelContent);
    conversation.push({
      role: 'user',
      parts: outcomes.map((o) => ({
        functionResponse: {
          name: o.name,
          response: o.response,
          ...(o.id ? { id: o.id } : {}),
        },
      })),
    });

    if (outcomes.some((o) => o.budgetBlocked)) {
      budgetExhaustedWarning =
        'سقف ایمن اجرای ابزارها در این دور پر شد؛ نتایج جمع‌آوری‌شده جزئی حفظ و ممیزی می‌شوند.';
      return {
        supported: true,
        modelUsed,
        fallbackHistory,
        budgetExhaustedWarning,
      };
    }
  }

  return {
    supported: true,
    modelUsed,
    fallbackHistory,
  };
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

  const callGemini = options?.deps?.callGemini ?? generateWithGemini;
  const runYT = options?.deps?.runYouTubeSearch ?? defaultRunYouTubeSearch;
  const runRadar = options?.deps?.runRadarSearch ?? defaultRunRadarSearch;
  const runChannel = options?.deps?.runChannelAudit ?? defaultRunChannelAudit;
  const runPy = options?.deps?.runPythonScout ?? defaultRunPythonScout;
  // In unit tests with mocked `callGemini` and no explicit `runScienceSearch`, stay offline deterministically.
  const runScience =
    options?.deps?.runScienceSearch ??
    (options?.deps?.callGemini ? emptyScienceSearchNoop : cachedDefaultRunScienceSearch);

  const isAndroid = Boolean(input.isAndroid);
  const maxRounds = Math.max(1, Math.min(3, Math.round(input.maxRounds ?? 2)));
  const hasYouTubeKey = Boolean(input.youtubeApiKey?.trim());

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

  // Share one session object across the entire research run so exhausted/cooldown models,
  // grounding availability, and outbound HTTP attempt budget persist across all calls.
  const session = createGeminiSession({ maxHttpAttempts: MAX_HTTP_ATTEMPTS_PER_RUN });
  let orchestrationMode: 'function_calling' | 'json_fallback' = 'json_fallback';
  const toolBudget = createGeminiToolBudget({ maxTotalExecutions: 8, maxPerTool: 2 });
  const toolVideoIntelMap = new Map<string, VideoTranscriptBundle>();
  const toolExecutionLog: GeminiToolExecutionEntry[] = toolBudget.logs;
  let localCallCount = 0;
  const trackedCallGemini: (opts: GeminiCallOptions) => Promise<GeminiCallResult> = (opts) => {
    localCallCount += 1;
    return callGemini(opts);
  };

  const planSystemContext = buildPlanSystemContext(
    resolvedPillar,
    resolvedNarrativeMode,
    isAndroid,
    input.voiceCard,
    input.customFocus,
  );
  const auditSystemContext = buildAuditSystemContext({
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

  const warnings: string[] = [];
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
    warnings.push(
      `مدل انتخابی (${effectiveSelectedModel}) روی این کلید فعال نبود؛ اجرا به‌صورت خودکار روی مدل‌های فعال انجام شد.`,
    );
    effectiveSelectedModel = 'auto';
  }

  let modelUsed = '';
  let grounded = false;
  let groundingWarning: string | undefined;
  const allGroundedSources: GroundedSource[] = [];
  const allSearchQueries: string[] = [];

  const pushUniqueSources = (srcs: GroundedSource[]) => {
    const seen = new Set(allGroundedSources.map((s) => s.url.toLowerCase()));
    for (const s of srcs) {
      if (!seen.has(s.url.toLowerCase())) {
        seen.add(s.url.toLowerCase());
        allGroundedSources.push(s);
      }
    }
  };
  const pushUniqueQueries = (qs: string[]) => {
    const seen = new Set(allSearchQueries.map((q) => q.toLowerCase()));
    for (const q of qs) {
      if (!seen.has(q.toLowerCase())) {
        seen.add(q.toLowerCase());
        allSearchQueries.push(q);
      }
    }
  };

  let lastPlan = buildFallbackPlan(topic, input.mode, isAndroid);
  let mergedAudit: GeminiAuditPacket | null = null;
  let lastRawSnapshot: GeminiTabRawSnapshot = {
    youtubeVideos: [],
    radarAnalysis: null,
    channelAnalyses: [],
    channelErrors: [],
    pythonResponse: null,
    scienceResult: null,
  };
  let roundsCompleted = 0;
  let groundingAttemptedInRun = false;
  const auditedChannelKeys = new Set<string>();
  const lastExecuted = {
    ytQuery: '',
    radarQuery: '',
    pythonTopic: '',
    scienceNewsQuery: '',
    sciencePaperQuery: '',
  };

  if (!hasYouTubeKey) {
    warnings.push(
      'کلید YouTube Data API تنظیم نشده است؛ تب‌های یوتیوب/رادار/آنالایزر اجرا نشدند و تحقیق بر پایه جستجوی زنده علمی (SNAPI/arXiv/OpenAlex) و Gemini ساخته شد.',
    );
  }

  const effectiveMaxRounds = maxRounds;

  for (let round = 1; round <= effectiveMaxRounds; round += 1) {
    if (options?.signal?.aborted) {
      const err = new Error('تحقیق هوشمند Gemini لغو شد.');
      err.name = 'AbortError';
      throw err;
    }
    roundsCompleted = round;

    // ── STEP 1: LIGHTWEIGHT QUERY & TARGET PLAN (high-RPD light tier preserves frontier quota) ──
    options?.onProgress?.({
      stage: round === 1 ? 'plan' : 'refine_loop',
      round,
      maxRounds: effectiveMaxRounds,
      messageFa:
        round === 1
          ? 'مرحله ۱/۴: طراحی کوئری‌های علمی و فیلتر ابزارها با Gemini…'
          : `دور ${round}/${effectiveMaxRounds}: اصلاح هدفمند کوئری‌ها و انتخاب کانال‌های کشف‌شده…`,
      progressPct: round === 1 ? 15 : 60,
      activeModel: modelUsed || undefined,
    });

    let fcHandledRound1 = false;
    let legacyPlanTextFromFc: string | undefined;

    if (round === 1 && options?.enableFunctionCalling !== false) {
      const toolSnapshot: GeminiToolSnapshotCollector = {
        youtubeVideos: [],
        radarAnalysis: null,
        channelAnalyses: [],
        channelErrors: [],
        pythonResponse: null,
        scienceResult: null,
        videoIntelById: toolVideoIntelMap,
      };
      const defaultIntelFn =
        options?.deps?.fetchVideoIntel ??
        (options?.deps?.callGemini
          ? (video: Pick<Video, 'id' | 'description'>) =>
              Promise.resolve<VideoTranscriptBundle>({
                videoId: video.id,
                openingHook: '',
                excerpt: '',
                wordCount: 0,
                chapters: [],
                topComments: [],
                captionsError: 'no-captions',
                fetchedAt: Date.now(),
              })
          : fetchYouTubeTranscriptAndChapters);

      const toolCtx: GeminiToolExecutionContext = {
        topic,
        manualBrief: input.manualBrief,
        selectedAngle: input.selectedAngle,
        youtubeApiKey: input.youtubeApiKey?.trim() ?? '',
        geminiApiKey: input.geminiApiKey,
        isAndroid,
        signal: options?.signal,
        spaceNewsCandidates: input.spaceNewsCandidates ?? [],
        youtubeNewsCandidates: input.youtubeNewsCandidates ?? [],
        projectLinkedStories: input.projectLinkedStories ?? [],
        projectLinkedVideos: input.projectLinkedVideos ?? [],
        annotations: input.annotations,
        timestampNotes: input.timestampNotes,
        glossary: input.glossary,
        snapshot: toolSnapshot,
        budget: toolBudget,
        runScienceSearch: runScience,
        runYouTubeSearch: runYT,
        runRadarSearch: runRadar,
        runChannelAudit: runChannel,
        runPythonScout: runPy,
        fetchVideoIntel: defaultIntelFn,
      };

      const fcUserPrompt = [
        `RESEARCH TOPIC: "${topic}"`,
        input.manualBrief?.trim() ? `CREATOR BRIEF: ${input.manualBrief.trim()}` : '',
        input.selectedAngle?.trim() ? `SELECTED ANGLE: ${input.selectedAngle.trim()}` : '',
        `TARGET FORMAT: mode=${input.mode}, workflow=${input.workflow}, tone=${input.tone}, length=${input.lengthLabel}, audienceDepth=${input.audienceDepth}`,
        `PROJECT CONTEXT: ${(input.projectLinkedStories ?? []).length} linked stories, ${(input.projectLinkedVideos ?? []).length} linked videos, ${(input.spaceNewsCandidates ?? []).length} cached space news, ${(input.youtubeNewsCandidates ?? []).length} cached YouTube updates.`,
        'Plan and call the right read-only tools now (in parallel where independent) to gather verified evidence and real YouTube benchmarks.',
      ]
        .filter(Boolean)
        .join('\n');

      const fcResult = await runFunctionCallingToolLoop({
        callGemini: trackedCallGemini,
        apiKey: input.geminiApiKey,
        selectedModel: effectiveSelectedModel,
        discoveredModels: effectiveDiscoveredModels,
        session,
        signal: options?.signal,
        systemInstruction: buildFunctionCallingSystemPrompt(
          resolvedPillar,
          resolvedNarrativeMode,
          isAndroid,
          hasYouTubeKey,
        ),
        userPrompt: fcUserPrompt,
        toolCtx,
        onModelAttempt: (m) => {
          modelUsed = m;
        },
        onProgress: (msgFa) => {
          options?.onProgress?.({
            stage: 'execute_tabs',
            round: 1,
            maxRounds: effectiveMaxRounds,
            messageFa: msgFa,
            progressPct: 35,
            activeModel: modelUsed || undefined,
          });
        },
      });

      if (fcResult.modelUsed) modelUsed = fcResult.modelUsed;
      pushFallbackEvents(fcResult.fallbackHistory);
      if (fcResult.budgetExhaustedWarning) {
        warnings.push(fcResult.budgetExhaustedWarning);
      }

      if (fcResult.supported) {
        fcHandledRound1 = true;
        orchestrationMode = 'function_calling';
        lastRawSnapshot = mergeTabRawSnapshots(lastRawSnapshot, {
          youtubeVideos: toolSnapshot.youtubeVideos,
          youtubeError: toolSnapshot.youtubeError,
          radarAnalysis: toolSnapshot.radarAnalysis,
          radarError: toolSnapshot.radarError,
          channelAnalyses: toolSnapshot.channelAnalyses,
          channelErrors: toolSnapshot.channelErrors,
          pythonResponse: toolSnapshot.pythonResponse,
          pythonSkippedReason: toolSnapshot.pythonSkippedReason,
          pythonError: toolSnapshot.pythonError,
          scienceResult: toolSnapshot.scienceResult,
          scienceError: toolSnapshot.scienceError,
        });
      } else {
        orchestrationMode = 'json_fallback';
        legacyPlanTextFromFc = fcResult.legacyPlanText;
      }
    }

    if (fcHandledRound1) {
      // Evidence was gathered via native Function Calling — proceed directly to Round 1 audit.
    } else if (round === 1 || !mergedAudit?.refinementAdvice) {
      let planRawText = legacyPlanTextFromFc;
      if (!planRawText) {
        const planPrompt = [
          `TOPIC: "${topic}"`,
          input.manualBrief?.trim() ? `CREATOR BRIEF: ${input.manualBrief.trim()}` : '',
          `TARGET FORMAT: mode=${input.mode}, workflow=${input.workflow}, tone=${input.tone}, length=${input.lengthLabel}, audienceDepth=${input.audienceDepth}`,
          round > 1 && mergedAudit
            ? `PREVIOUS ROUND SHORTFALL: ${mergedAudit.completenessNoteFa}. Disambiguate even more tightly.`
            : '',
          'Return STRICT JSON ONLY with this exact schema:',
          JSON.stringify({
            rationaleFa: 'توضیح کوتاه فارسی درباره انتخاب کوئری‌ها و فیلترها',
            scienceSearch: {
              enabled: true,
              newsQuery: 'concise 2-4 word space news query',
              paperQuery: 'concise 2-4 word astrophysics paper query',
            },
            youtubeSearch: {
              query: 'disambiguated space science English query',
              order: 'relevance',
              duration: input.mode === 'short' ? 'short' : 'long',
              days: 365,
              count: 15,
              language: 'en',
              region: '',
            },
            opportunityRadar: {
              query: 'disambiguated space science English query',
              order: 'viewCount',
              duration: input.mode === 'short' ? 'short' : 'long',
              days: 180,
              count: 20,
              language: 'en',
            },
            channelAnalyzerTargets: ['@astrumspace', '@coolworldslab'],
            pythonScout: {
              enabled: isAndroid,
              topic: 'disambiguated space science English topic',
              since: 'month',
              length: input.mode === 'short' ? 'short' : 'long',
              sort: 'breakout',
              maxResults: 15,
            },
          }),
        ]
          .filter(Boolean)
          .join('\n');

        const planRes = await trackedCallGemini({
          apiKey: input.geminiApiKey,
          systemInstruction: planSystemContext,
          prompt: planPrompt,
          selectedModel: effectiveSelectedModel,
          discoveredModels: effectiveDiscoveredModels,
          jsonMode: true,
          thinkingMode: 'none',
          taskTier: 'light',
          maxOutputTokens: 2048,
          session,
          signal: options?.signal,
          onModelAttempt: (m) => {
            modelUsed = m;
          },
        });
        modelUsed = planRes.model;
        pushFallbackEvents(planRes.fallbackHistory);
        planRawText = planRes.text;
      }
      const parsedPlanRaw = asRecord(extractJsonFromGeminiText(planRawText));
      if (!parsedPlanRaw) {
        warnings.push(
          'پاسخ برنامه‌ریزی مرحله ۱ قالب JSON معتبر نداشت؛ از برنامه پیش‌فرض علمی استفاده شد.',
        );
      }
      lastPlan = sanitizePlan(parsedPlanRaw, topic, input.mode, isAndroid);
    } else {
      const adv = mergedAudit.refinementAdvice;
      const prevSci = lastPlan.scienceSearch ?? {
        enabled: true,
        newsQuery: buildCompactScienceQuery(topic),
        paperQuery: buildCompactScienceQuery(topic),
      };
      lastPlan = sanitizePlan(
        {
          rationaleFa: adv.reasonFa || lastPlan.rationaleFa,
          youtubeSearch: {
            ...lastPlan.youtubeSearch,
            query: adv.youtubeQuery || lastPlan.youtubeSearch.query,
          },
          opportunityRadar: {
            ...lastPlan.opportunityRadar,
            query: adv.radarQuery || lastPlan.opportunityRadar.query,
          },
          channelAnalyzerTargets:
            adv.channelTargets && adv.channelTargets.length > 0
              ? adv.channelTargets
              : lastPlan.channelAnalyzerTargets,
          pythonScout: {
            ...lastPlan.pythonScout,
            topic: adv.pythonTopic || lastPlan.pythonScout.topic,
          },
          scienceSearch: {
            enabled: true,
            newsQuery: adv.scienceQuery || prevSci.newsQuery,
            paperQuery: adv.paperQuery || prevSci.paperQuery,
          },
        },
        topic,
        input.mode,
        isAndroid,
      );
    }

    const snapshot: GeminiTabRawSnapshot = {
      youtubeVideos: [],
      radarAnalysis: null,
      channelAnalyses: [],
      channelErrors: [],
      pythonResponse: null,
      scienceResult: null,
    };

    if (!fcHandledRound1) {
      // ── STEP 2: EXECUTE REAL IN-APP TOOLS + LIVE PRIMARY SCIENCE APIS ──
      options?.onProgress?.({
        stage: 'execute_tabs',
        round,
        maxRounds: effectiveMaxRounds,
        messageFa: hasYouTubeKey
          ? `مرحله ۲/۴ (دور ${round}): جستجوی علمی زنده، یوتیوب، رادار، چنل آنالایزر${isAndroid ? ' و پایتون اسکات' : ''}…`
          : `مرحله ۲/۴ (دور ${round}): جستجوی زنده اخبار فضا و مقالات علمی (SNAPI / arXiv / OpenAlex)…`,
        progressPct: round === 1 ? 38 : round === 2 ? 70 : 80,
        activeModel: modelUsed,
      });

    const pushUniqueWarn = (msg: string) => {
      if (!warnings.includes(msg)) warnings.push(msg);
    };

    const sciPlan: GeminiScienceSearchPlan = lastPlan.scienceSearch ?? {
      enabled: true,
      newsQuery: buildCompactScienceQuery(topic),
      paperQuery: buildCompactScienceQuery(topic),
    };
    const shouldRunScience =
      sciPlan.enabled &&
      (round === 1 ||
        sciPlan.newsQuery.toLowerCase() !== lastExecuted.scienceNewsQuery ||
        sciPlan.paperQuery.toLowerCase() !== lastExecuted.sciencePaperQuery ||
        ((lastRawSnapshot.scienceResult?.articles.length ?? 0) +
          (lastRawSnapshot.scienceResult?.papers.length ?? 0) ===
          0));

    const prevYtAccepted = mergedAudit
      ? mergedAudit.acceptedVideos.filter((v) => v.tab === 'youtubeSearch').length
      : 0;
    const prevRdAccepted = mergedAudit
      ? mergedAudit.acceptedVideos.filter((v) => v.tab === 'opportunityRadar').length
      : 0;
    const prevPyAccepted = mergedAudit
      ? mergedAudit.acceptedVideos.filter((v) => v.tab === 'pythonScout').length
      : 0;

    const parallelTasks: Array<Promise<void>> = [];

    if (shouldRunScience) {
      lastExecuted.scienceNewsQuery = sciPlan.newsQuery.toLowerCase();
      lastExecuted.sciencePaperQuery = sciPlan.paperQuery.toLowerCase();
      parallelTasks.push(
        runScience({
          newsQuery: sciPlan.newsQuery,
          paperQuery: sciPlan.paperQuery,
          maxArticles: 8,
          maxPapersPerSource: 6,
          signal: options?.signal,
        })
          .then((sciRes) => {
            snapshot.scienceResult = sciRes;
            if (
              sciRes.articles.length === 0 &&
              sciRes.papers.length === 0 &&
              sciRes.errors.length > 0
            ) {
              snapshot.scienceError = sciRes.errors.join(' | ');
              pushUniqueWarn(`منابع علمی زنده پاسخی برنگرداندند: ${sciRes.errors[0]}`);
            }
          })
          .catch((err: unknown) => {
            if (err instanceof Error && err.name === 'AbortError') throw err;
            snapshot.scienceError =
              err instanceof Error ? err.message : 'Science search unavailable';
          }),
      );
    }

    if (hasYouTubeKey && input.youtubeApiKey) {
      const ytKey = input.youtubeApiKey.trim();
      const shouldRunYT =
        round === 1 ||
        prevYtAccepted === 0 ||
        lastPlan.youtubeSearch.query.toLowerCase() !== lastExecuted.ytQuery;
      const shouldRunRadar =
        round === 1 ||
        prevRdAccepted === 0 ||
        lastPlan.opportunityRadar.query.toLowerCase() !== lastExecuted.radarQuery;
      const shouldRunPy =
        isAndroid &&
        lastPlan.pythonScout.enabled &&
        (round === 1 ||
          prevPyAccepted === 0 ||
          lastPlan.pythonScout.topic.toLowerCase() !== lastExecuted.pythonTopic);

      if (shouldRunYT) {
        lastExecuted.ytQuery = lastPlan.youtubeSearch.query.toLowerCase();
        const ytOptions: Options = {
          order: lastPlan.youtubeSearch.order,
          duration: lastPlan.youtubeSearch.duration,
          days: lastPlan.youtubeSearch.days,
          count: lastPlan.youtubeSearch.count,
          language: lastPlan.youtubeSearch.language,
          regionCode: lastPlan.youtubeSearch.region,
        };
        parallelTasks.push(
          runYT(lastPlan.youtubeSearch.query, ytOptions, ytKey, options?.signal)
            .then((items) => {
              snapshot.youtubeVideos = items;
            })
            .catch((err: unknown) => {
              if (err instanceof Error && err.name === 'AbortError') throw err;
              snapshot.youtubeError = apiProblem(err);
            }),
        );
      }

      if (shouldRunRadar) {
        lastExecuted.radarQuery = lastPlan.opportunityRadar.query.toLowerCase();
        const radarOptions: Options = {
          order: lastPlan.opportunityRadar.order,
          duration: lastPlan.opportunityRadar.duration,
          days: lastPlan.opportunityRadar.days,
          count: lastPlan.opportunityRadar.count,
          language: lastPlan.opportunityRadar.language,
        };
        parallelTasks.push(
          runRadar(lastPlan.opportunityRadar.query, radarOptions, ytKey, options?.signal)
            .then(async (analysis) => {
              // If Radar came back empty with a narrow date window / sort, widen once automatically.
              if (
                analysis.candidates.length === 0 &&
                !options?.signal?.aborted &&
                (radarOptions.days < 365 || radarOptions.duration !== 'any')
              ) {
                try {
                  const widened = await runRadar(
                    lastPlan.opportunityRadar.query,
                    {
                      ...radarOptions,
                      days: 365,
                      order: 'relevance',
                      duration: 'any',
                    },
                    ytKey,
                    options?.signal,
                  );
                  snapshot.radarAnalysis =
                    widened.candidates.length > 0 ? widened : analysis;
                  return;
                } catch (widenErr: unknown) {
                  if (widenErr instanceof Error && widenErr.name === 'AbortError') throw widenErr;
                }
              }
              snapshot.radarAnalysis = analysis;
            })
            .catch((err: unknown) => {
              if (err instanceof Error && err.name === 'AbortError') throw err;
              snapshot.radarError = apiProblem(err);
            }),
        );
      }

      if (shouldRunPy) {
        lastExecuted.pythonTopic = lastPlan.pythonScout.topic.toLowerCase();
        parallelTasks.push(
          runPy(lastPlan.pythonScout, ytKey, options?.signal)
            .then((pyRes) => {
              snapshot.pythonResponse = pyRes;
              if (!pyRes.ok && pyRes.error) {
                snapshot.pythonError = pyRes.error;
              }
            })
            .catch((err: unknown) => {
              if (err instanceof Error && err.name === 'AbortError') throw err;
              snapshot.pythonError = err instanceof Error ? err.message : 'Python Scout failed';
            }),
        );
      } else if (!isAndroid) {
        snapshot.pythonSkippedReason = 'Android-only (Chaquopy Python unavailable on Web/iOS)';
      } else if (!lastPlan.pythonScout.enabled) {
        snapshot.pythonSkippedReason = 'Disabled by Gemini plan';
      }

      await Promise.all(parallelTasks);

      // Dynamically discover real topic-relevant channels from YouTube/Radar/Python results!
      const combinedForDiscovery =
        round === 1 ? snapshot : mergeTabRawSnapshots(lastRawSnapshot, snapshot);
      const discoveredChannels = discoverTopChannelsFromSnapshot(combinedForDiscovery, 4);
      const candidateChannelTargets = dedupeStrings(
        round === 1
          ? [
              ...discoveredChannels.slice(0, 2).map((d) => d.channelId),
              ...lastPlan.channelAnalyzerTargets,
            ]
          : [
              ...(mergedAudit?.refinementAdvice?.channelTargets ?? []),
              ...discoveredChannels.map((d) => d.channelId),
              ...lastPlan.channelAnalyzerTargets,
            ],
        6,
      ).filter((t) => !auditedChannelKeys.has(t.toLowerCase()));

      const maxChannelsThisRound = round === 1 ? 2 : 1;
      for (const target of candidateChannelTargets.slice(0, maxChannelsThisRound)) {
        if (options?.signal?.aborted) break;
        auditedChannelKeys.add(target.toLowerCase());
        try {
          const ch = await runChannel(target, ytKey, options?.signal);
          snapshot.channelAnalyses.push(ch);
          auditedChannelKeys.add(ch.channelId.toLowerCase());
        } catch (err) {
          if (err instanceof Error && err.name === 'AbortError') throw err;
          snapshot.channelErrors.push(`${target}: ${apiProblem(err)}`);
        }
      }
      if (lastRawSnapshot.channelAnalyses.length === 0 && snapshot.channelAnalyses.length === 0) {
        for (const backup of DEFAULT_FALLBACK_CHANNELS) {
          if (auditedChannelKeys.has(backup.toLowerCase())) continue;
          auditedChannelKeys.add(backup.toLowerCase());
          try {
            const ch = await runChannel(backup, ytKey, options?.signal);
            snapshot.channelAnalyses.push(ch);
            auditedChannelKeys.add(ch.channelId.toLowerCase());
            break;
          } catch (err) {
            if (err instanceof Error && err.name === 'AbortError') throw err;
            snapshot.channelErrors.push(`${backup}: ${apiProblem(err)}`);
          }
        }
      }

      // Surface real tool failure reasons to the user instead of showing silent zeros.
      if (snapshot.youtubeError) {
        pushUniqueWarn(`خطا در جستجوی یوتیوب: ${snapshot.youtubeError}`);
      }
      if (snapshot.radarError) {
        pushUniqueWarn(`خطا در رادار فرصت: ${snapshot.radarError}`);
      } else if (
        shouldRunRadar &&
        (snapshot.radarAnalysis?.candidates.length ?? 0) === 0 &&
        (lastRawSnapshot.radarAnalysis?.candidates.length ?? 0) === 0
      ) {
        pushUniqueWarn('رادار فرصت برای این کوئری ویدئویی برنگرداند.');
      }
      if (snapshot.pythonError) {
        pushUniqueWarn(`خطا در پایتون اسکات: ${snapshot.pythonError}`);
      }
      if (
        lastRawSnapshot.channelAnalyses.length === 0 &&
        snapshot.channelAnalyses.length === 0 &&
        snapshot.channelErrors.length > 0
      ) {
        pushUniqueWarn(`خطا در تحلیل کانال‌ها: ${snapshot.channelErrors[0]}`);
      }
    } else {
      await Promise.all(parallelTasks);
      snapshot.pythonSkippedReason = 'No YouTube Data API key configured';
    }

    lastRawSnapshot =
      round === 1 ? snapshot : mergeTabRawSnapshots(lastRawSnapshot, snapshot);
    }

    // ── STEP 3: AUDIT NOISE + SCIENCE/PAPER EVIDENCE + EPISODE STRATEGY PACKET ──
    options?.onProgress?.({
      stage: 'audit_ground',
      round,
      maxRounds: effectiveMaxRounds,
      messageFa: `مرحله ۳/۴ (دور ${round}): ممیزی داده‌ها، ارزیابی مقالات علمی و استخراج زاویه ویدیو…`,
      progressPct: round === 1 ? 62 : round === 2 ? 82 : 90,
      activeModel: modelUsed,
    });

    const spaceNewsList = round === 1 ? (input.spaceNewsCandidates ?? []) : [];
    const youtubeNewsList = round === 1 ? (input.youtubeNewsCandidates ?? []) : [];
    const rawDump = summarizeRawTabsForAudit(
      round === 1 ? lastRawSnapshot : snapshot,
      spaceNewsList,
      youtubeNewsList,
    );
    const hasScienceItems =
      (lastRawSnapshot.scienceResult?.articles.length ?? 0) > 0 ||
      (lastRawSnapshot.scienceResult?.papers.length ?? 0) > 0;
    const hasNewsCandidates =
      hasScienceItems || spaceNewsList.length > 0 || youtubeNewsList.length > 0;
    const prevAcceptedIds = mergedAudit
      ? mergedAudit.acceptedVideos.map((v) => `${v.videoId}(${v.tab})`)
      : [];
    const prevYtAcc = mergedAudit
      ? mergedAudit.acceptedVideos.filter((v) => v.tab === 'youtubeSearch').length
      : 0;
    const prevRdAcc = mergedAudit
      ? mergedAudit.acceptedVideos.filter((v) => v.tab === 'opportunityRadar').length
      : 0;
    const prevPyAcc = mergedAudit
      ? mergedAudit.acceptedVideos.filter((v) => v.tab === 'pythonScout').length
      : 0;
    const prevNewsAcc = mergedAudit ? mergedAudit.acceptedNews.length : 0;
    const prevWebAcc = mergedAudit ? mergedAudit.webFindings.length : 0;

    const auditPrompt = [
      `TOPIC: "${topic}"`,
      input.manualBrief?.trim() ? `CREATOR BRIEF: ${input.manualBrief.trim()}` : '',
      round > 1
        ? `REFINEMENT ROUND ${round}/${effectiveMaxRounds}: Already accepted videos: [${prevAcceptedIds.join(', ') || 'none'}]. Current counts: youtubeSearch=${prevYtAcc}, opportunityRadar=${prevRdAcc}, pythonScout=${prevPyAcc}, acceptedNews=${prevNewsAcc}, webFindings=${prevWebAcc}. Focus on adding genuinely NEW semantically-matched references to fill empty/weak tabs without duplicating already accepted IDs. Choose real discovered channelIds for refinementAdvice.channelTargets when needed.`
        : '',
      'TASK:',
      hasYouTubeKey
        ? '1. Audit EVERY item across YouTube/Radar/Channel/Python tabs below. Keep semantically relevant videos matching THIS exact topic angle and Channel Identity V2.1 — copy each video\'s exact `videoId` and exact `tab` ("youtubeSearch" | "opportunityRadar" | "pythonScout"). For TAB 4 (pythonScout), KEEP relevant space-science breakout/momentum videos with >= 2,000 views OR Views/Sub >= 1.5x (do not discard solid science Python Scout rows solely for being from smaller channels). Reject music videos, lyrics, homonyms, ads, surface-keyword-only coincidences, and clickbait, keeping `rejectedItems` concise (max 25 entries, short 1-line reasons) so JSON never truncates.'
        : '1. Leave acceptedVideos/acceptedChannels empty because YouTube API was not run.',
      hasNewsCandidates
        ? '2. Strictly audit live Space News (Tab 5 / SNAPI) and any additional candidates: keep ONLY articles directly relevant to THIS exact topic angle in `acceptedNews` with concrete `keyTakeaway` and exact URL (reject off-topic headlines into `rejectedItems` with `tab="spaceNews"`). Keep ONLY concrete 2025/2026 YouTube creator/policy updates in `acceptedYouTubeUpdates` (if any were supplied).'
        : '2. Leave acceptedNews/acceptedYouTubeUpdates empty.',
      hasScienceItems
        ? '3. Extract the strongest astrophysics findings from Tab 6 into `webFindings` using their EXACT URL/DOI, sourceName, publication date/year, concrete measured/hypothesized `keyFact` from the abstract, and accurate `epistemicStatus`. Clearly distinguish arXiv preprints (not peer-reviewed) from peer-reviewed OpenAlex journal articles. Supplement with Google Search findings if available.'
        : input.requireWebVerification !== false
          ? '3. Use Google Search to verify official space-science releases (NASA, ESA, STScI, JPL) and papers (arXiv, Nature, Science) for THIS exact topic. Cite real URLs in `webFindings` with accurate `epistemicStatus`.'
          : '3. Summarize known verified primary sources and exact `[SEARCH QUERY]` lookups in `webFindings` / `episodeBrief`.',
      '4. Build a sharp `episodeBrief` (curiosity angle, key physical mechanisms, popular myths to debunk calmly, honest open questions, 3 concrete non-clickbait <60-char titles, 2 0-5s visual hooks, SEO keywords, clean search queries, and a crisp `persianSummaryFa`).',
      '5. Set `qualityPassed`: true only when relevant scientific evidence (`webFindings` + `acceptedNews` >= 3) AND (if YouTube key present) solid video/channel benchmarks are present. Otherwise set `refinementNeeded`: true and populate `refinementAdvice` with smarter `youtubeQuery`, `radarQuery`, `pythonTopic`, `scienceQuery`, `paperQuery`, and/or real discovered `channelTargets` (`UC...`).',
      '',
      !hasYouTubeKey
        ? 'Note: YouTube Data API tabs were NOT executed in this run (no YouTube key). Focus heavily on Space/YouTube News audit (if present), scientific web findings, and `episodeBrief`.'
        : '',
      rawDump,
      '',
      'Return STRICT JSON ONLY (no markdown prose outside JSON) matching this schema:',
      JSON.stringify({
        acceptedVideos: [
          {
            videoId: 'abc123',
            title: 'Exact video title',
            channel: 'Exact channel',
            tab: 'youtubeSearch',
            views: '1.2M',
            subscribers: '500K',
            viewsPerSub: '2.4x',
            publishedAt: '2026-01-01',
            reason: 'Direct astrophysics explanation matching topic',
            url: 'https://www.youtube.com/watch?v=abc123',
          },
        ],
        acceptedChannels: [
          {
            input: '@astrumspace',
            channelId: 'UC...',
            title: 'Astrum',
            subscribers: 2000000,
            medianViews: 500000,
            uploadsPerMonth: 6,
            topOutliers: ['Title (1.5M, 3x)'],
            winningTitleWords: ['sun', 'nasa'],
            reason: 'High-authority space documentary channel',
          },
        ],
        acceptedNews: [
          {
            id: 'story-id',
            title: 'NASA Parker Solar Probe release',
            source: 'NASA',
            official: true,
            publishedAt: '2026-02-01',
            url: 'https://science.nasa.gov/...',
            keyTakeaway: 'Concrete scientific finding matching this exact topic',
            epistemicStatus: 'measured',
          },
        ],
        acceptedYouTubeUpdates: [
          {
            title: 'YouTube 2026 creator update',
            source: 'YouTube Official Blog',
            publishedAt: '2026-02-01',
            url: 'https://blog.youtube/...',
            relevanceNote: 'How this impacts Shorts/long-form packaging or monetization',
          },
        ],
        rejectedItems: [
          {
            tab: 'youtubeSearch',
            label: 'Walkin On The Sun Music Video',
            idOrHandle: 'vidMusic1',
            reason: 'Music homonym unrelated to astrophysics',
          },
        ],
        webFindings: [
          {
            title: 'NASA / arXiv paper or release title',
            url: 'https://science.nasa.gov/...',
            sourceName: 'NASA',
            publishedOrYear: '2026',
            keyFact: 'Single verified physical measurement or finding',
            epistemicStatus: 'measured',
          },
        ],
        episodeBrief: {
          unfairAdvantageAngle: 'Single compelling Show-How-We-Know angle',
          keyPhysicalMechanisms: ['3 to 5 concrete mechanisms or telescope measurements'],
          commonMisconceptions: ['2 to 3 popular myths to clarify'],
          openQuestions: ['2 honest unknowns'],
          recommendedTitles: ['3 sharp <60-char non-clickbait titles'],
          recommendedHooks: ['2 concrete 0-5s visual tension openers'],
          seoPrimaryKeywords: ['4 to 6 primary keywords'],
          disambiguatedSearchQueries: ['3 clean NASA/arXiv/YouTube search strings'],
          persianSummaryFa: 'جمع‌بندی کوتاه و کاربردی فارسی از زاویه علمی و کیفیت منابع',
        },
        qualityPassed: true,
        completenessNoteFa: 'ارزیابی کوتاه فارسی از کفایت و کیفیت داده‌ها',
        refinementNeeded: false,
        refinementAdvice: {
          reasonFa: '',
          youtubeQuery: '',
          radarQuery: '',
          pythonTopic: '',
          scienceQuery: '',
          paperQuery: '',
          channelTargets: [],
        },
      }),
    ]
      .filter(Boolean)
      .join('\n');

    // Single-shot grounding budget: attempt Gemini Google Search grounding at most ONCE per run
    // so multi-round agentic loops never double-burn free-tier grounding quota.
    const allowSearchGrounding =
      input.requireWebVerification !== false &&
      !session.groundingBlocked &&
      !groundingAttemptedInRun;
    if (allowSearchGrounding) groundingAttemptedInRun = true;

    let auditRes: GeminiCallResult | null = null;
    try {
      auditRes = await trackedCallGemini({
        apiKey: input.geminiApiKey,
        systemInstruction: auditSystemContext,
        prompt: auditPrompt,
        selectedModel: effectiveSelectedModel,
        discoveredModels: effectiveDiscoveredModels,
        enableGoogleSearch: allowSearchGrounding,
        jsonMode: !allowSearchGrounding,
        thinkingMode: 'low',
        taskTier: 'balanced',
        maxOutputTokens: 8192,
        session,
        signal: options?.signal,
      });
    } catch (auditErr) {
      if (auditErr instanceof Error && auditErr.name === 'AbortError') throw auditErr;
      if (auditErr instanceof GeminiApiError && auditErr.kind === 'budget_exhausted') {
        warnings.push(auditErr.message);
        break;
      }
      throw auditErr;
    }
    modelUsed = auditRes.model;
    grounded = grounded || (auditRes.grounded && auditRes.groundedSources.length > 0);
    if (auditRes.groundingWarning && !groundingWarning) {
      groundingWarning = auditRes.groundingWarning;
    }
    pushFallbackEvents(auditRes.fallbackHistory);
    pushUniqueSources(auditRes.groundedSources);
    pushUniqueQueries(auditRes.searchQueries);

    let parsedAuditRaw = asRecord(extractJsonFromGeminiText(auditRes.text));
    if (!parsedAuditRaw) {
      // Retry once cleanly with strict JSON mode (light tier, no Google Search) to avoid silently dropping audit results.
      try {
        const repairRes = await trackedCallGemini({
          apiKey: input.geminiApiKey,
          systemInstruction:
            'Convert the provided research audit output into ONE valid, compact JSON object matching the requested schema. Return STRICT JSON ONLY with no markdown fences and concise rejectedItems (max 15).',
          prompt: `SOURCE DRAFT TO REPAIR INTO VALID JSON:\n${auditRes.text.slice(0, 12000)}`,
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
        modelUsed = repairRes.model;
        pushFallbackEvents(repairRes.fallbackHistory);
        parsedAuditRaw = asRecord(extractJsonFromGeminiText(repairRes.text));
      } catch (repairErr: unknown) {
        if (repairErr instanceof Error && repairErr.name === 'AbortError') throw repairErr;
      }
      if (!parsedAuditRaw) {
        warnings.push(
          `خروجی JSON مرحله ممیزی (دور ${round}) ناقص یا نامعتبر بود؛ نتایج قابل بازیابی نیستند.`,
        );
      }
    }

    const roundAudit = normalizeAuditPacket(
      parsedAuditRaw,
      auditRes.groundedSources,
      lastRawSnapshot,
    );
    mergedAudit = mergeAuditPackets(mergedAudit, roundAudit);

    // Loop to Round 2 / Round 3 when coverage is empty/sparse OR an active tool returned raw candidates
    // that produced 0 accepted references OR scientific references are still sparse.
    // Stays at 1 round (2 Gemini calls) when every executed tool produced good accepted hits
    // and Gemini marked qualityPassed=true.
    const ytAccTotal = mergedAudit.acceptedVideos.filter((v) => v.tab === 'youtubeSearch').length;
    const rdAccTotal = mergedAudit.acceptedVideos.filter((v) => v.tab === 'opportunityRadar').length;
    const pyAccTotal = mergedAudit.acceptedVideos.filter((v) => v.tab === 'pythonScout').length;
    const ytDeficit = lastRawSnapshot.youtubeVideos.length > 0 && ytAccTotal === 0;
    const rdDeficit = (lastRawSnapshot.radarAnalysis?.candidates.length ?? 0) > 0 && rdAccTotal === 0;
    const pyDeficit =
      isAndroid &&
      lastPlan.pythonScout.enabled &&
      (lastRawSnapshot.pythonResponse?.rows.length ?? 0) > 0 &&
      pyAccTotal === 0;
    const anyActiveToolZero = ytDeficit || rdDeficit || pyDeficit;
    const scienceEvidenceCount =
      mergedAudit.acceptedNews.length + mergedAudit.webFindings.length;
    const realScienceConfigured = Boolean(options?.deps?.runScienceSearch || !options?.deps?.callGemini);
    const scienceDeficit =
      realScienceConfigured &&
      Boolean(lastRawSnapshot.scienceResult) &&
      scienceEvidenceCount < 3;

    const shouldRefine =
      round < effectiveMaxRounds &&
      ((hasYouTubeKey &&
        ((mergedAudit.acceptedVideos.length === 0 &&
          (mergedAudit.refinementNeeded || !mergedAudit.qualityPassed)) ||
          (mergedAudit.acceptedVideos.length < 3 &&
            (mergedAudit.refinementNeeded || !mergedAudit.qualityPassed || anyActiveToolZero)) ||
          (anyActiveToolZero && (mergedAudit.refinementNeeded || !mergedAudit.qualityPassed)))) ||
        (scienceDeficit &&
          (mergedAudit.refinementNeeded || !mergedAudit.qualityPassed)));

    if (!shouldRefine) {
      break;
    }
  }

  const rawFinalAudit =
    mergedAudit ?? normalizeAuditPacket({}, allGroundedSources, lastRawSnapshot);

  // Zero-quota deterministic URL anti-hallucination gate: drop fabricated news/paper URLs
  // whenever real evidence URLs were returned during this run.
  const allowedUrls = collectAllowedEvidenceUrls(
    lastRawSnapshot,
    allGroundedSources,
    input.spaceNewsCandidates ?? [],
    input.youtubeNewsCandidates ?? [],
    input.projectLinkedStories ?? [],
  );
  const urlGate = verifyAndFilterUrlsAgainstEvidence(rawFinalAudit, allowedUrls);
  let finalAudit = urlGate.audit;
  if (urlGate.droppedCount > 0) {
    warnings.push(
      `${urlGate.droppedCount} لینک تأییدنشده یا ساختگی توسط فیلتر ضد-توهم حذف شد تا فقط منابع واقعی باقی بمانند.`,
    );
  }

  // Enrich top 3 accepted benchmark videos with opening hooks, chapters & audience comment gaps
  // (reusing any video intelligence already fetched during Function Calling).
  const videoIntelFn =
    options?.deps?.fetchVideoIntel ??
    (options?.deps?.callGemini ? undefined : fetchYouTubeTranscriptAndChapters);
  if (
    (videoIntelFn || toolVideoIntelMap.size > 0) &&
    finalAudit.acceptedVideos.length > 0 &&
    !options?.signal?.aborted
  ) {
    const descLookup = buildVideoDescriptionLookup(lastRawSnapshot);
    const targets = finalAudit.acceptedVideos.slice(0, 3);
    const intelResults = await Promise.all(
      targets.map(async (vid) => {
        const cachedIntel = toolVideoIntelMap.get(vid.videoId);
        if (cachedIntel) return { videoId: vid.videoId, bundle: cachedIntel };
        if (!videoIntelFn) return null;
        try {
          const bundle = await withTimeout(
            videoIntelFn(
              { id: vid.videoId, description: descLookup.get(vid.videoId) ?? '' },
              {
                signal: options?.signal,
                apiKey: input.youtubeApiKey?.trim() || undefined,
              },
            ),
            8_000,
          );
          return { videoId: vid.videoId, bundle };
        } catch {
          return null;
        }
      }),
    );
    const intelByVideoId = new Map<string, VideoTranscriptBundle>();
    for (const entry of intelResults) {
      if (entry) intelByVideoId.set(entry.videoId, entry.bundle);
    }
    if (intelByVideoId.size > 0) {
      finalAudit = {
        ...finalAudit,
        acceptedVideos: finalAudit.acceptedVideos.map((vid) => {
          const bundle = intelByVideoId.get(vid.videoId);
          if (!bundle) return vid;
          const openingHook = bundle.openingHook.trim().slice(0, 240) || undefined;
          const topComments = bundle.topComments
            .map((c) => c.trim().replace(/\s+/g, ' ').slice(0, 180))
            .filter(Boolean)
            .slice(0, 4);
          const chapters = bundle.chapters
            .slice(0, 6)
            .map((ch) => `${ch.timestamp} ${ch.title}`);
          return {
            ...vid,
            ...(openingHook ? { openingHook } : {}),
            ...(topComments.length > 0 ? { topComments } : {}),
            ...(chapters.length > 0 ? { chapters } : {}),
          };
        }),
      };
    }
  }

  const counts = summarizeCounts(
    lastRawSnapshot,
    finalAudit,
    allGroundedSources,
    input.spaceNewsCandidates?.length ?? 0,
    input.youtubeNewsCandidates?.length ?? 0,
  );
  const completedAt = Date.now();

  // ── STEP 4: UNIFIED DETERMINISTIC FULL PROMPT COMPILER ──
  options?.onProgress?.({
    stage: 'synthesize',
    round: roundsCompleted,
    maxRounds: effectiveMaxRounds,
    messageFa: 'مرحله ۴/۴: ترکیب نهایی پرامپت کامل انگلیسی + ممیزی فارسی…',
    progressPct: 94,
    activeModel: modelUsed,
  });

  const hasLiveScienceEvidence =
    (counts.scienceNewsFound ?? 0) + (counts.sciencePapersFound ?? 0) > 0;
  const hasCachedNewsEvidence = counts.spaceNewsAccepted + counts.youtubeNewsAccepted > 0;
  const sourceMode: GeminiSourceMode =
    grounded && allGroundedSources.length > 0
      ? 'google_grounded'
      : hasLiveScienceEvidence
        ? 'live_science_apis'
        : hasCachedNewsEvidence
          ? 'news_cache'
          : 'model_knowledge';
  const httpAttempts = Math.max(session.httpAttempts, localCallCount);

  const preliminaryResult: GeminiResearchResult = {
    topic,
    englishPrompt: '',
    persianAuditPrompt: '',
    resolvedPillar,
    resolvedNarrativeMode,
    selectedCosyCodes,
    roundsCompleted,
    modelUsed,
    grounded: grounded && allGroundedSources.length > 0,
    groundingWarning,
    fallbackHistory,
    lastPlan,
    audit: finalAudit,
    groundedSources: allGroundedSources,
    searchQueries: allSearchQueries,
    counts,
    warnings,
    ...(discoveredModelsUsed ? { discoveredModelsUsed } : {}),
    orchestrationMode,
    toolExecutionLog,
    httpAttempts,
    sourceMode,
    completedAt,
  };

  const builtUnified = buildProjectPrompt({
    project: {
      id: 'gemini-orchestrator',
      name: topic,
      description: input.manualBrief?.trim() || undefined,
      storyIds: [],
      videoIds: [],
      createdAt: completedAt,
      updatedAt: completedAt,
    },
    stories: [...(input.projectLinkedStories ?? [])],
    videos: [...(input.projectLinkedVideos ?? [])],
    annotations: input.annotations ?? {},
    timestampNotes: input.timestampNotes ?? {},
    glossary: input.glossary,
    geminiResearch: preliminaryResult,
    includeChannelIdentity: input.includeChannelIdentity,
    includeCosyVoicePlan: input.includeCosyVoicePlan,
    pillar: resolvedPillar,
    narrativeMode: resolvedNarrativeMode,
    productionLevel: input.productionLevel,
    mode: normalizePromptMode(input.mode),
    tone: normalizePromptTone(input.tone),
    audienceDepth: normalizeAudienceDepth(input.audienceDepth),
    targetLength: input.targetLength,
    requireWebVerification: input.requireWebVerification ?? true,
    customFocus: input.customFocus,
    workflow: normalizeWorkflow(input.workflow),
    selectedAngle: input.selectedAngle,
    voiceCard: input.voiceCardObject ?? null,
    persianStyle: normalizePersianStyle(input.persianStyle ?? input.persianOutputStyle),
    promptSourceMode: 'research',
    capturedAt: completedAt,
  });

  options?.onProgress?.({
    stage: 'done',
    round: roundsCompleted,
    maxRounds: effectiveMaxRounds,
    messageFa: 'تحقیق هوشمند Gemini و ترکیب پرامپت نهایی تکمیل شد.',
    progressPct: 100,
    activeModel: modelUsed,
  });

  return {
    ...preliminaryResult,
    englishPrompt: builtUnified.prompt,
    persianAuditPrompt: builtUnified.persianAuditPrompt,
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
