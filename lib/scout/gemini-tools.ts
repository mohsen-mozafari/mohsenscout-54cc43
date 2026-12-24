import { z } from 'zod';

import type { ChannelAnalysis } from './channel-analysis';
import type { Story } from './feed';
import type { GeminiFunctionCall, GeminiFunctionDeclaration } from './gemini-client';
import type {
  GeminiNewsCandidate,
  GeminiPythonScoutPlan,
  GeminiToolExecutionEntry,
} from './gemini-types';
import type { OpportunityAnalysis } from './opportunity';
import type { AndroidPythonScoutResponse } from './python-scout';
import type { GlossaryEntry, ItemAnnotation, TimestampNote } from './research-utils';
import type { ScienceSearchParams, ScienceSearchResult } from './science-search';
import type { Options, Video } from './youtube';
import type { VideoTranscriptBundle } from './youtube-transcripts';

/**
 * Central, typed, read-only Gemini Function Calling tool registry.
 *
 * Exposes the 8 existing MOHSEN SCOUT research engines with strict Zod validation,
 * bounded per-run / per-tool execution caps, canonical duplicate call prevention,
 * per-tool timeouts, secret redaction, and explicit source-integrity metadata.
 *
 * Zero React Native / Expo imports so Node unit tests execute directly.
 */

export const GEMINI_TOOL_NAMES = [
  'search_scientific_sources',
  'search_youtube_videos',
  'run_opportunity_radar',
  'run_python_scout',
  'analyze_youtube_channel',
  'fetch_video_intelligence',
  'search_project_news_cache',
  'get_project_linked_evidence',
] as const;

export type GeminiToolName = (typeof GEMINI_TOOL_NAMES)[number];

const GEMINI_TOOL_NAME_SET = new Set<string>(GEMINI_TOOL_NAMES);

export const DEFAULT_MAX_TOOL_EXECUTIONS = 8;
export const DEFAULT_MAX_PER_TOOL = 2;
const DEFAULT_TOOL_TIMEOUT_MS = 25_000;
const PYTHON_TOOL_TIMEOUT_MS = 35_000;

export const GEMINI_TOOL_DECLARATIONS: readonly GeminiFunctionDeclaration[] = [
  {
    name: 'search_scientific_sources',
    description:
      'Search live keyless astrophysics APIs (Spaceflight News API v4, arXiv astro-ph preprints, and OpenAlex works) for primary evidence, DOIs, dates, and official releases. Preprints are explicitly distinguished from peer-reviewed journal articles.',
    parameters: {
      type: 'OBJECT',
      properties: {
        newsQuery: {
          type: 'STRING',
          description: 'Short English search query (2-5 words) for spaceflight/agency news.',
        },
        paperQuery: {
          type: 'STRING',
          description: 'Short English astrophysics query for arXiv/OpenAlex papers.',
        },
        maxArticles: {
          type: 'INTEGER',
          description: 'Max news articles to return (clamped 1..8).',
        },
        maxPapersPerSource: {
          type: 'INTEGER',
          description: 'Max papers per source (clamped 1..5).',
        },
      },
      required: ['newsQuery'],
    },
  },
  {
    name: 'search_youtube_videos',
    description:
      'Search YouTube Data API for competitor and benchmark videos on a topic. Returns real video IDs, channels, views (null when unavailable), dates, and durations.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: {
          type: 'STRING',
          description: 'Focused English YouTube search query (3-6 words).',
        },
        order: {
          type: 'STRING',
          enum: ['relevance', 'date', 'viewCount'],
          description: 'Sort order.',
        },
        duration: {
          type: 'STRING',
          enum: ['any', 'short', 'medium', 'long'],
          description: 'Video length filter.',
        },
        days: {
          type: 'INTEGER',
          description: 'Lookback window in days (0 = all time, max 730).',
        },
        count: {
          type: 'INTEGER',
          description: 'Max videos to return (clamped 1..20).',
        },
        language: {
          type: 'STRING',
          enum: ['en', ''],
          description: 'Preferred language code.',
        },
        region: {
          type: 'STRING',
          enum: ['', 'US', 'GB'],
          description: 'Optional region code.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'run_opportunity_radar',
    description:
      'Find breakout / outlier YouTube videos where views strongly outperform channel subscriber count using Opportunity Radar scoring (views/sub, views/day, momentumScore, band).',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: {
          type: 'STRING',
          description: 'Focused English search query for breakout detection.',
        },
        order: {
          type: 'STRING',
          enum: ['relevance', 'date', 'viewCount'],
        },
        duration: {
          type: 'STRING',
          enum: ['any', 'short', 'medium', 'long'],
        },
        days: {
          type: 'INTEGER',
          description: 'Lookback window in days (0 = all time, max 730).',
        },
        count: {
          type: 'INTEGER',
          description: 'Max candidate videos (clamped 1..20).',
        },
        language: {
          type: 'STRING',
          enum: ['en', ''],
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'run_python_scout',
    description:
      'Run the Android-only native Chaquopy Python Scout engine for breakout video discovery and engagement metrics. Automatically returns status=skipped on Web/iOS.',
    parameters: {
      type: 'OBJECT',
      properties: {
        topic: {
          type: 'STRING',
          description: 'English topic query.',
        },
        since: {
          type: 'STRING',
          enum: ['any', 'hour', 'today', 'week', 'month', 'year'],
        },
        length: {
          type: 'STRING',
          enum: ['any', 'short', 'medium', 'long'],
        },
        sort: {
          type: 'STRING',
          enum: ['breakout', 'momentum', 'views', 'engagement', 'likes', 'recent'],
        },
        maxResults: {
          type: 'INTEGER',
          description: 'Max results (clamped 1..20).',
        },
      },
      required: ['topic'],
    },
  },
  {
    name: 'analyze_youtube_channel',
    description:
      'Analyze a real YouTube channel (by @handle or UC... channel ID) to extract subscriber count, median views, upload cadence, top outlier titles, and winning title words.',
    parameters: {
      type: 'OBJECT',
      properties: {
        channelTarget: {
          type: 'STRING',
          description: 'A single @handle (e.g. @astrumspace) or UC... channel ID.',
        },
      },
      required: ['channelTarget'],
    },
  },
  {
    name: 'fetch_video_intelligence',
    description:
      'Fetch opening hook, chapters, transcript excerpt, and top audience comments for a real YouTube video ID. Explicitly reports missing captions rather than treating description as transcript.',
    parameters: {
      type: 'OBJECT',
      properties: {
        videoId: {
          type: 'STRING',
          description: 'Valid 11-character YouTube video ID returned by a search tool.',
        },
      },
      required: ['videoId'],
    },
  },
  {
    name: 'search_project_news_cache',
    description:
      'Search cached Space News and YouTube News items stored locally in the app. Returned items are discovery hints only, not independent scientific verification.',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: {
          type: 'STRING',
          description: 'Optional topic keywords to filter cached news.',
        },
        desk: {
          type: 'STRING',
          enum: ['all', 'space', 'youtube'],
        },
        maxItems: {
          type: 'INTEGER',
          description: 'Max cached items to return (clamped 1..10).',
        },
      },
    },
  },
  {
    name: 'get_project_linked_evidence',
    description:
      'Read the active project context: linked news stories, linked benchmark videos, user brief, selected angle, annotations, timestamp notes, and glossary. Treat as user/project context rather than automatically verified science.',
    parameters: {
      type: 'OBJECT',
      properties: {
        includeAnnotations: {
          type: 'BOOLEAN',
          description: 'Include saved annotations and timestamp notes.',
        },
        maxItems: {
          type: 'INTEGER',
          description: 'Max linked stories/videos per list (clamped 1..12).',
        },
      },
    },
  },
];

function clampInt(val: number | undefined, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, Math.round(val)));
}

const searchScienceArgsSchema = z.object({
  newsQuery: z.string().trim().min(1).max(160),
  paperQuery: z.string().trim().max(160).optional(),
  maxArticles: z.number().finite().optional(),
  maxPapersPerSource: z.number().finite().optional(),
});

const searchYouTubeArgsSchema = z.object({
  query: z.string().trim().min(1).max(160),
  order: z.enum(['relevance', 'date', 'viewCount']).optional(),
  duration: z.enum(['any', 'short', 'medium', 'long']).optional(),
  days: z.number().finite().optional(),
  count: z.number().finite().optional(),
  language: z.enum(['en', '']).optional(),
  region: z.enum(['', 'US', 'GB']).optional(),
});

const runRadarArgsSchema = z.object({
  query: z.string().trim().min(1).max(160),
  order: z.enum(['relevance', 'date', 'viewCount']).optional(),
  duration: z.enum(['any', 'short', 'medium', 'long']).optional(),
  days: z.number().finite().optional(),
  count: z.number().finite().optional(),
  language: z.enum(['en', '']).optional(),
});

const runPythonArgsSchema = z.object({
  topic: z.string().trim().min(1).max(160),
  since: z.enum(['any', 'hour', 'today', 'week', 'month', 'year']).optional(),
  length: z.enum(['any', 'short', 'medium', 'long']).optional(),
  sort: z.enum(['breakout', 'momentum', 'views', 'engagement', 'likes', 'recent']).optional(),
  maxResults: z.number().finite().optional(),
});

const channelTargetRe = /^(?:@[A-Za-z0-9._-]{2,64}|UC[A-Za-z0-9_-]{20,28})$/;

const analyzeChannelArgsSchema = z.object({
  channelTarget: z
    .string()
    .trim()
    .min(3)
    .max(80)
    .refine((v) => channelTargetRe.test(v), {
      message: 'channelTarget must be an @handle or UC... channel ID',
    }),
});

const videoIdRe = /^[A-Za-z0-9_-]{6,20}$/;

const fetchVideoIntelArgsSchema = z.object({
  videoId: z
    .string()
    .trim()
    .refine((v) => videoIdRe.test(v), {
      message: 'videoId must be a valid YouTube video ID',
    }),
});

const searchNewsCacheArgsSchema = z.object({
  query: z.string().trim().max(160).optional(),
  desk: z.enum(['all', 'space', 'youtube']).optional(),
  maxItems: z.number().finite().optional(),
});

const projectEvidenceArgsSchema = z.object({
  includeAnnotations: z.boolean().optional(),
  maxItems: z.number().finite().optional(),
});

export interface GeminiToolSnapshotCollector {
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
  videoIntelById: Map<string, VideoTranscriptBundle>;
}

export interface GeminiToolBudgetState {
  totalExecutions: number;
  maxTotalExecutions: number;
  perToolExecutions: Map<string, number>;
  maxPerTool: number;
  callCache: Map<string, Record<string, unknown>>;
  logs: GeminiToolExecutionEntry[];
}

export function createGeminiToolBudget(options?: {
  maxTotalExecutions?: number;
  maxPerTool?: number;
}): GeminiToolBudgetState {
  return {
    totalExecutions: 0,
    maxTotalExecutions: options?.maxTotalExecutions ?? DEFAULT_MAX_TOOL_EXECUTIONS,
    perToolExecutions: new Map<string, number>(),
    maxPerTool: options?.maxPerTool ?? DEFAULT_MAX_PER_TOOL,
    callCache: new Map<string, Record<string, unknown>>(),
    logs: [],
  };
}

export interface GeminiToolExecutionContext {
  topic: string;
  manualBrief?: string;
  selectedAngle?: string;
  youtubeApiKey: string;
  geminiApiKey?: string;
  isAndroid: boolean;
  signal?: AbortSignal;
  spaceNewsCandidates: readonly GeminiNewsCandidate[];
  youtubeNewsCandidates: readonly GeminiNewsCandidate[];
  projectLinkedStories: readonly Story[];
  projectLinkedVideos: readonly Video[];
  annotations?: Record<string, ItemAnnotation>;
  timestampNotes?: Record<string, TimestampNote[]>;
  glossary?: GlossaryEntry[];
  snapshot: GeminiToolSnapshotCollector;
  budget: GeminiToolBudgetState;
  runScienceSearch: (params: ScienceSearchParams) => Promise<ScienceSearchResult>;
  runYouTubeSearch: (
    query: string,
    options: Options,
    key: string,
    signal?: AbortSignal,
  ) => Promise<Video[]>;
  runRadarSearch: (
    query: string,
    options: Options,
    key: string,
    signal?: AbortSignal,
  ) => Promise<OpportunityAnalysis>;
  runChannelAudit: (input: string, key: string, signal?: AbortSignal) => Promise<ChannelAnalysis>;
  runPythonScout: (
    plan: GeminiPythonScoutPlan,
    key: string,
    signal?: AbortSignal,
  ) => Promise<AndroidPythonScoutResponse>;
  fetchVideoIntel: (
    video: Pick<Video, 'id' | 'description'>,
    opts?: { signal?: AbortSignal; apiKey?: string },
  ) => Promise<VideoTranscriptBundle>;
}

export interface GeminiToolCallOutcome {
  name: string;
  id?: string;
  response: Record<string, unknown>;
  logEntry: GeminiToolExecutionEntry;
  cacheHit: boolean;
  budgetBlocked: boolean;
}

function redactSecrets(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const secret of secrets) {
    const clean = secret.trim();
    if (clean.length >= 6 && out.includes(clean)) {
      out = out.split(clean).join('[REDACTED]');
    }
  }
  return out;
}

function stableSortValue(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => stableSortValue(item));
  }
  if (value && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    const entries = Object.entries(value).sort(([a], [b]) => a.localeCompare(b));
    for (const [k, v] of entries) {
      if (v !== undefined) sorted[k] = stableSortValue(v);
    }
    return sorted;
  }
  return value;
}

function canonicalCallKey(name: string, args: Record<string, unknown>): string {
  return `${name}::${JSON.stringify(stableSortValue(args))}`;
}

function summarizeArgs(args: Record<string, unknown>, secrets: readonly string[]): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(args)) {
    if (v === undefined || v === '') continue;
    const raw = typeof v === 'string' ? v : JSON.stringify(v);
    const trimmed = raw.length > 48 ? `${raw.slice(0, 48)}…` : raw;
    parts.push(`${k}=${trimmed}`);
  }
  return redactSecrets(parts.join(', '), secrets).slice(0, 140);
}

function toFiniteOrNull(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string') {
    const clean = raw.trim().replace(/,/g, '').toUpperCase();
    const match = clean.match(/^(\d+(?:\.\d+)?)([KMB])?$/);
    if (!match) return null;
    const num = Number(match[1]);
    if (!Number.isFinite(num)) return null;
    if (match[2] === 'B') return Math.round(num * 1_000_000_000);
    if (match[2] === 'M') return Math.round(num * 1_000_000);
    if (match[2] === 'K') return Math.round(num * 1_000);
    return Math.round(num);
  }
  return null;
}

function clipText(raw: string | undefined, maxLen: number): string {
  const clean = (raw ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  return clean.length > maxLen ? `${clean.slice(0, maxLen).trim()}…` : clean;
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string,
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted) {
    const err = new Error('Tool execution aborted.');
    err.name = 'AbortError';
    throw err;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  const racePromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${Math.round(timeoutMs / 1000)}s.`));
    }, timeoutMs);
    if (signal) {
      onAbort = () => {
        const err = new Error('Tool execution aborted.');
        err.name = 'AbortError';
        reject(err);
      };
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
  try {
    return await Promise.race([promise, racePromise]);
  } finally {
    if (timer) clearTimeout(timer);
    if (signal && onAbort) signal.removeEventListener('abort', onAbort);
  }
}

function formatZodIssues(err: z.ZodError): string {
  return err.issues
    .slice(0, 3)
    .map((i) => `${i.path.join('.') || 'args'}: ${i.message}`)
    .join('; ');
}

function mergeVideosUnique(target: Video[], incoming: readonly Video[]): void {
  const seen = new Set(target.map((v) => v.id));
  for (const v of incoming) {
    if (!v.id || seen.has(v.id)) continue;
    seen.add(v.id);
    target.push(v);
  }
}

function mergeScienceResults(
  existing: ScienceSearchResult | null,
  incoming: ScienceSearchResult,
): ScienceSearchResult {
  if (!existing) return incoming;
  const seenArticles = new Set(existing.articles.map((a) => a.url));
  const seenPapers = new Set(existing.papers.map((p) => p.url));
  return {
    newsQuery: existing.newsQuery || incoming.newsQuery,
    paperQuery: existing.paperQuery || incoming.paperQuery,
    articles: [
      ...existing.articles,
      ...incoming.articles.filter((a) => {
        if (seenArticles.has(a.url)) return false;
        seenArticles.add(a.url);
        return true;
      }),
    ],
    papers: [
      ...existing.papers,
      ...incoming.papers.filter((p) => {
        if (seenPapers.has(p.url)) return false;
        seenPapers.add(p.url);
        return true;
      }),
    ],
    errors: Array.from(new Set([...existing.errors, ...incoming.errors])),
    retrievedAt: incoming.retrievedAt ?? existing.retrievedAt,
  };
}

function tokenizeQuery(query: string): string[] {
  return query
    .toLowerCase()
    .split(/[^a-z0-9\u0600-\u06ff]+/)
    .filter((t) => t.length >= 3);
}

function matchesTokens(haystack: string, tokens: readonly string[]): boolean {
  if (tokens.length === 0) return true;
  const lower = haystack.toLowerCase();
  return tokens.some((tok) => lower.includes(tok));
}

function readVideoStat(video: Video, label: string): number | null {
  const entry = video.stats.find((s) => s.label.toLowerCase() === label.toLowerCase());
  return entry ? toFiniteOrNull(entry.count) : null;
}

function readRowString(row: Record<string, unknown>, keys: readonly string[]): string {
  for (const k of keys) {
    const v = row[k];
    if (typeof v === 'string' && v.trim()) return v.trim();
  }
  return '';
}

function readRowNumber(row: Record<string, unknown>, keys: readonly string[]): number | null {
  for (const k of keys) {
    const n = toFiniteOrNull(row[k]);
    if (n !== null) return n;
  }
  return null;
}

function findVideoDescriptionInSnapshot(
  snapshot: GeminiToolSnapshotCollector,
  linkedVideos: readonly Video[],
  videoId: string,
): string {
  const fromYt = snapshot.youtubeVideos.find((v) => v.id === videoId);
  if (fromYt?.description) return fromYt.description;
  const fromRadar = snapshot.radarAnalysis?.candidates.find((c) => c.video.id === videoId);
  if (fromRadar?.video.description) return fromRadar.video.description;
  const fromLinked = linkedVideos.find((v) => v.id === videoId);
  return fromLinked?.description ?? '';
}

function makeSkippedOutcome(
  name: string,
  id: string | undefined,
  reason: string,
  argsSummary: string,
  budget: GeminiToolBudgetState,
): GeminiToolCallOutcome {
  const logEntry: GeminiToolExecutionEntry = {
    name,
    status: 'skipped',
    summary: reason,
    argsSummary,
  };
  budget.logs.push(logEntry);
  return {
    name,
    id,
    response: { status: 'skipped', reason },
    logEntry,
    cacheHit: false,
    budgetBlocked: false,
  };
}

function makeFailedOutcome(
  name: string,
  id: string | undefined,
  error: string,
  argsSummary: string,
  budget: GeminiToolBudgetState,
  durationMs?: number,
): GeminiToolCallOutcome {
  const logEntry: GeminiToolExecutionEntry = {
    name,
    status: 'failed',
    summary: error,
    durationMs,
    argsSummary,
  };
  budget.logs.push(logEntry);
  return {
    name,
    id,
    response: { status: 'failed', error },
    logEntry,
    cacheHit: false,
    budgetBlocked: false,
  };
}

function buildRadarSnippet(analysis: OpportunityAnalysis, retrievedAt: string): Record<string, unknown> {
  const videos = analysis.candidates.slice(0, 12).map((c) => ({
    videoId: c.video.id,
    title: c.video.title,
    channel: c.video.channel,
    channelId: c.video.channelId ?? null,
    views: typeof c.views === 'number' && Number.isFinite(c.views) ? c.views : null,
    subscribers:
      typeof c.channelSubscribers === 'number' && Number.isFinite(c.channelSubscribers)
        ? c.channelSubscribers
        : null,
    viewsPerSub:
      typeof c.viewsPerSub === 'number' && Number.isFinite(c.viewsPerSub)
        ? Number(c.viewsPerSub.toFixed(2))
        : null,
    viewsPerDay:
      typeof c.viewsPerDay === 'number' && Number.isFinite(c.viewsPerDay)
        ? Math.round(c.viewsPerDay)
        : null,
    momentumScore:
      typeof c.momentumScore === 'number' && Number.isFinite(c.momentumScore)
        ? Math.round(c.momentumScore)
        : null,
    band: c.band ?? null,
    publishedAt: c.video.date || null,
    url: `https://www.youtube.com/watch?v=${c.video.id}`,
    retrievedAt,
  }));
  return {
    status: 'ok',
    retrievedAt,
    count: videos.length,
    videos,
  };
}

function buildPythonSnippet(
  response: AndroidPythonScoutResponse,
  retrievedAt: string,
): Record<string, unknown> {
  const items = response.rows.slice(0, 12).map((row) => {
    const videoId = readRowString(row, ['video_id', 'videoId', 'id']);
    return {
      videoId: videoId || null,
      title: readRowString(row, ['title', 'Title']) || null,
      channel: readRowString(row, ['channel', 'channel_title', 'Channel']) || null,
      views: readRowNumber(row, ['views', 'view_count', 'Views']),
      likes: readRowNumber(row, ['likes', 'like_count', 'Likes']),
      comments: readRowNumber(row, ['comments', 'comment_count', 'Comments']),
      subscribers: readRowNumber(row, ['subscribers', 'subscriber_count', 'Subscribers']),
      viewsPerSub: readRowNumber(row, ['views_per_sub', 'viewsPerSub', 'breakout']),
      engagementPct: readRowNumber(row, ['engagement_pct', 'engagement_rate', 'engagement']),
      publishedAt: readRowString(row, ['published_at', 'publishedAt', 'date']) || null,
      url: videoId ? `https://www.youtube.com/watch?v=${videoId}` : null,
      retrievedAt,
    };
  });
  return {
    status: 'ok',
    retrievedAt,
    ok: response.ok,
    count: items.length,
    videos: items,
    warnings: response.warnings.slice(0, 3),
  };
}

function stripSecretsFromArgs(rawArgs: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rawArgs)) {
    const lk = k.toLowerCase();
    if (lk.includes('apikey') || lk.includes('api_key') || lk === 'key' || lk.includes('token')) {
      continue;
    }
    cleaned[k] = v;
  }
  return cleaned;
}

export function isAllowedGeminiToolName(name: string): name is GeminiToolName {
  return GEMINI_TOOL_NAME_SET.has(name);
}

export async function executeGeminiToolCall(
  call: GeminiFunctionCall,
  ctx: GeminiToolExecutionContext,
  options?: { timeoutMs?: number },
): Promise<GeminiToolCallOutcome> {
  const secrets = [ctx.youtubeApiKey, ctx.geminiApiKey ?? ''].filter(Boolean);
  const name = call.name.trim();
  const safeArgs = stripSecretsFromArgs(call.args);
  const argsSummary = summarizeArgs(safeArgs, secrets);

  if (!isAllowedGeminiToolName(name)) {
    return makeFailedOutcome(
      name || 'unknown',
      call.id,
      `Tool "${name || 'unknown'}" is not in the read-only allowlist.`,
      argsSummary,
      ctx.budget,
    );
  }

  const dedupeKey = canonicalCallKey(name, safeArgs);
  const cachedPrior = ctx.budget.callCache.get(dedupeKey);
  if (cachedPrior) {
    const logEntry: GeminiToolExecutionEntry = {
      name,
      status: 'duplicate',
      summary: 'Duplicate call skipped — reused cached result from earlier in this run.',
      argsSummary,
    };
    ctx.budget.logs.push(logEntry);
    return {
      name,
      id: call.id,
      response: { ...cachedPrior, reusedDuplicate: true },
      logEntry,
      cacheHit: true,
      budgetBlocked: false,
    };
  }

  const toolCount = ctx.budget.perToolExecutions.get(name) ?? 0;
  if (ctx.budget.totalExecutions >= ctx.budget.maxTotalExecutions) {
    const msg = `Total tool execution budget reached (${ctx.budget.maxTotalExecutions}); skipped.`;
    const logEntry: GeminiToolExecutionEntry = {
      name,
      status: 'skipped',
      summary: msg,
      argsSummary,
    };
    ctx.budget.logs.push(logEntry);
    return {
      name,
      id: call.id,
      response: { status: 'skipped', reason: msg, budgetExhausted: true },
      logEntry,
      cacheHit: false,
      budgetBlocked: true,
    };
  }
  if (toolCount >= ctx.budget.maxPerTool) {
    const msg = `Per-tool limit reached for ${name} (${ctx.budget.maxPerTool}); skipped.`;
    const logEntry: GeminiToolExecutionEntry = {
      name,
      status: 'skipped',
      summary: msg,
      argsSummary,
    };
    ctx.budget.logs.push(logEntry);
    return {
      name,
      id: call.id,
      response: { status: 'skipped', reason: msg, budgetExhausted: true },
      logEntry,
      cacheHit: false,
      budgetBlocked: true,
    };
  }

  const startedAt = Date.now();
  const retrievedAt = new Date().toISOString();
  const timeoutMs =
    options?.timeoutMs ?? (name === 'run_python_scout' ? PYTHON_TOOL_TIMEOUT_MS : DEFAULT_TOOL_TIMEOUT_MS);

  try {
    let response: Record<string, unknown>;
    let count = 0;
    let summary = '';

    switch (name) {
      case 'search_scientific_sources': {
        const parsed = searchScienceArgsSchema.safeParse(safeArgs);
        if (!parsed.success) {
          return makeFailedOutcome(
            name,
            call.id,
            `Invalid arguments: ${formatZodIssues(parsed.error)}`,
            argsSummary,
            ctx.budget,
          );
        }
        ctx.budget.totalExecutions += 1;
        ctx.budget.perToolExecutions.set(name, toolCount + 1);

        const maxArticles = clampInt(parsed.data.maxArticles, 1, 8, 6);
        const maxPapersPerSource = clampInt(parsed.data.maxPapersPerSource, 1, 5, 4);
        const sci = await withTimeout(
          ctx.runScienceSearch({
            newsQuery: parsed.data.newsQuery,
            paperQuery: parsed.data.paperQuery ?? parsed.data.newsQuery,
            maxArticles,
            maxPapersPerSource,
            signal: ctx.signal,
          }),
          timeoutMs,
          name,
          ctx.signal,
        );
        ctx.snapshot.scienceResult = mergeScienceResults(ctx.snapshot.scienceResult, sci);
        const articles = sci.articles.slice(0, maxArticles).map((a) => ({
          id: a.id,
          title: a.title,
          source: a.source,
          official: a.official,
          evidenceStatus: a.evidenceStatus ?? (a.official ? 'institutional_release' : 'news_outlet'),
          publishedAt: a.publishedAt || null,
          retrievedAt: a.retrievedAt ?? sci.retrievedAt ?? retrievedAt,
          url: a.url,
          summary: clipText(a.summary, 280),
        }));
        const papers = sci.papers.slice(0, maxPapersPerSource * 2).map((p) => ({
          id: p.id,
          title: p.title,
          source: p.source,
          provider: p.provider,
          isPreprint: p.isPreprint ?? p.provider === 'arxiv',
          peerReviewed: p.peerReviewed ?? false,
          evidenceStatus:
            p.evidenceStatus ?? (p.provider === 'arxiv' ? 'preprint' : 'journal_article'),
          publishedAt: p.publishedAt || null,
          retrievedAt: p.retrievedAt ?? sci.retrievedAt ?? retrievedAt,
          doi: p.doi ?? null,
          citedByCount: typeof p.citedByCount === 'number' ? p.citedByCount : null,
          authors: p.authors.slice(0, 4),
          url: p.url,
          abstractSnippet: clipText(p.abstractSnippet, 280),
        }));
        count = articles.length + papers.length;
        summary = `${articles.length} articles, ${papers.length} papers${sci.errors.length ? ` (${sci.errors.length} warnings)` : ''}`;
        response = {
          status: 'ok',
          retrievedAt: sci.retrievedAt ?? retrievedAt,
          articles,
          papers,
          errors: sci.errors.map((e) => redactSecrets(e, secrets)),
        };
        break;
      }

      case 'search_youtube_videos': {
        const parsed = searchYouTubeArgsSchema.safeParse(safeArgs);
        if (!parsed.success) {
          return makeFailedOutcome(
            name,
            call.id,
            `Invalid arguments: ${formatZodIssues(parsed.error)}`,
            argsSummary,
            ctx.budget,
          );
        }
        if (!ctx.youtubeApiKey.trim()) {
          return makeSkippedOutcome(
            name,
            call.id,
            'YouTube API key is not configured.',
            argsSummary,
            ctx.budget,
          );
        }
        ctx.budget.totalExecutions += 1;
        ctx.budget.perToolExecutions.set(name, toolCount + 1);

        const opts: Options = {
          order: parsed.data.order ?? 'relevance',
          duration: parsed.data.duration ?? 'long',
          days: clampInt(parsed.data.days, 0, 730, 180),
          count: clampInt(parsed.data.count, 1, 20, 12),
          language: parsed.data.language ?? 'en',
          regionCode: parsed.data.region ?? '',
        };
        const videos = await withTimeout(
          ctx.runYouTubeSearch(parsed.data.query, opts, ctx.youtubeApiKey, ctx.signal),
          timeoutMs,
          name,
          ctx.signal,
        );
        mergeVideosUnique(ctx.snapshot.youtubeVideos, videos);
        const mapped = videos.slice(0, opts.count).map((v) => ({
          videoId: v.id,
          title: v.title,
          channel: v.channel,
          channelId: v.channelId ?? null,
          views: readVideoStat(v, 'Views'),
          publishedAt: v.date || null,
          duration: v.duration || null,
          description: clipText(v.description, 180),
          url: `https://www.youtube.com/watch?v=${v.id}`,
          retrievedAt,
        }));
        count = mapped.length;
        summary = `${count} YouTube videos`;
        response = {
          status: 'ok',
          retrievedAt,
          query: parsed.data.query,
          count,
          videos: mapped,
        };
        break;
      }

      case 'run_opportunity_radar': {
        const parsed = runRadarArgsSchema.safeParse(safeArgs);
        if (!parsed.success) {
          return makeFailedOutcome(
            name,
            call.id,
            `Invalid arguments: ${formatZodIssues(parsed.error)}`,
            argsSummary,
            ctx.budget,
          );
        }
        if (!ctx.youtubeApiKey.trim()) {
          return makeSkippedOutcome(
            name,
            call.id,
            'YouTube API key is not configured.',
            argsSummary,
            ctx.budget,
          );
        }
        ctx.budget.totalExecutions += 1;
        ctx.budget.perToolExecutions.set(name, toolCount + 1);

        const opts: Options = {
          order: parsed.data.order ?? 'relevance',
          duration: parsed.data.duration ?? 'long',
          days: clampInt(parsed.data.days, 0, 730, 120),
          count: clampInt(parsed.data.count, 1, 20, 12),
          language: parsed.data.language ?? 'en',
          regionCode: '',
        };
        const analysis = await withTimeout(
          ctx.runRadarSearch(parsed.data.query, opts, ctx.youtubeApiKey, ctx.signal),
          timeoutMs,
          name,
          ctx.signal,
        );
        if (!ctx.snapshot.radarAnalysis) {
          ctx.snapshot.radarAnalysis = analysis;
        } else {
          const seen = new Set(ctx.snapshot.radarAnalysis.candidates.map((c) => c.video.id));
          ctx.snapshot.radarAnalysis = {
            ...ctx.snapshot.radarAnalysis,
            candidates: [
              ...ctx.snapshot.radarAnalysis.candidates,
              ...analysis.candidates.filter((c) => {
                if (seen.has(c.video.id)) return false;
                seen.add(c.video.id);
                return true;
              }),
            ],
          };
        }
        response = buildRadarSnippet(analysis, retrievedAt);
        count = analysis.candidates.length;
        summary = `${count} radar candidates`;
        break;
      }

      case 'run_python_scout': {
        const parsed = runPythonArgsSchema.safeParse(safeArgs);
        if (!parsed.success) {
          return makeFailedOutcome(
            name,
            call.id,
            `Invalid arguments: ${formatZodIssues(parsed.error)}`,
            argsSummary,
            ctx.budget,
          );
        }
        if (!ctx.isAndroid) {
          ctx.snapshot.pythonSkippedReason =
            'Android-only (Chaquopy Python unavailable on this platform)';
          return makeSkippedOutcome(
            name,
            call.id,
            ctx.snapshot.pythonSkippedReason,
            argsSummary,
            ctx.budget,
          );
        }
        ctx.budget.totalExecutions += 1;
        ctx.budget.perToolExecutions.set(name, toolCount + 1);

        const plan: GeminiPythonScoutPlan = {
          enabled: true,
          topic: parsed.data.topic,
          since: parsed.data.since ?? 'month',
          length: parsed.data.length ?? 'long',
          sort: parsed.data.sort ?? 'breakout',
          maxResults: clampInt(parsed.data.maxResults, 1, 20, 12),
        };
        const pyRes = await withTimeout(
          ctx.runPythonScout(plan, ctx.youtubeApiKey, ctx.signal),
          timeoutMs,
          name,
          ctx.signal,
        );
        ctx.snapshot.pythonResponse = pyRes;
        response = buildPythonSnippet(pyRes, retrievedAt);
        count = pyRes.rows.length;
        summary = `${count} Python Scout rows`;
        break;
      }

      case 'analyze_youtube_channel': {
        const parsed = analyzeChannelArgsSchema.safeParse(safeArgs);
        if (!parsed.success) {
          return makeFailedOutcome(
            name,
            call.id,
            `Invalid arguments: ${formatZodIssues(parsed.error)}`,
            argsSummary,
            ctx.budget,
          );
        }
        if (!ctx.youtubeApiKey.trim()) {
          return makeSkippedOutcome(
            name,
            call.id,
            'YouTube API key is not configured.',
            argsSummary,
            ctx.budget,
          );
        }
        ctx.budget.totalExecutions += 1;
        ctx.budget.perToolExecutions.set(name, toolCount + 1);

        const audit = await withTimeout(
          ctx.runChannelAudit(parsed.data.channelTarget, ctx.youtubeApiKey, ctx.signal),
          timeoutMs,
          name,
          ctx.signal,
        );
        if (!ctx.snapshot.channelAnalyses.some((c) => c.channelId === audit.channelId)) {
          ctx.snapshot.channelAnalyses.push(audit);
        }
        count = 1;
        const ch = audit.dataset.channel;
        summary = ch.title || parsed.data.channelTarget;
        const sortedOutliers = [...audit.candidates]
          .sort((a, b) => (b.momentumScore ?? -1) - (a.momentumScore ?? -1))
          .slice(0, 5);
        response = {
          status: 'ok',
          retrievedAt,
          channelId: audit.channelId,
          title: ch.title,
          subscribers:
            ch.subscriberCountAvailable !== false && Number.isFinite(ch.subscriberCount)
              ? ch.subscriberCount
              : null,
          medianViews:
            Number.isFinite(audit.dataset.summary.medianViews)
              ? audit.dataset.summary.medianViews
              : null,
          uploadsPerMonth:
            typeof audit.uploadsPerMonth === 'number' && Number.isFinite(audit.uploadsPerMonth)
              ? Number(audit.uploadsPerMonth.toFixed(1))
              : null,
          topOutliers: sortedOutliers.map((c) => ({
            videoId: c.row.videoId,
            title: c.row.title,
            views: c.row.viewsAvailable !== false ? c.row.viewCount : null,
            publishedAt: c.row.publishedAt || null,
          })),
          winningTitleWords: audit.winningTitleWords.slice(0, 8).map((w) => w.word),
        };
        break;
      }

      case 'fetch_video_intelligence': {
        const parsed = fetchVideoIntelArgsSchema.safeParse(safeArgs);
        if (!parsed.success) {
          return makeFailedOutcome(
            name,
            call.id,
            `Invalid arguments: ${formatZodIssues(parsed.error)}`,
            argsSummary,
            ctx.budget,
          );
        }
        ctx.budget.totalExecutions += 1;
        ctx.budget.perToolExecutions.set(name, toolCount + 1);

        const description = findVideoDescriptionInSnapshot(
          ctx.snapshot,
          ctx.projectLinkedVideos,
          parsed.data.videoId,
        );
        const intel = await withTimeout(
          ctx.fetchVideoIntel(
            { id: parsed.data.videoId, description },
            { signal: ctx.signal, apiKey: ctx.youtubeApiKey || undefined },
          ),
          timeoutMs,
          name,
          ctx.signal,
        );
        ctx.snapshot.videoIntelById.set(parsed.data.videoId, intel);
        const hasCaptions = Boolean(intel.excerpt && intel.wordCount > 0);
        count = hasCaptions ? 1 : 0;
        summary = hasCaptions
          ? `captions (${intel.wordCount}w), ${intel.topComments.length} comments`
          : `no captions; ${intel.chapters.length} chapters, ${intel.topComments.length} comments`;
        response = {
          status: 'ok',
          retrievedAt,
          videoId: parsed.data.videoId,
          captionsAvailable: hasCaptions,
          captionsError: hasCaptions ? null : intel.captionsError ?? 'Captions unavailable',
          transcriptExcerpt: hasCaptions ? clipText(intel.excerpt, 900) : null,
          openingHook: intel.openingHook ? clipText(intel.openingHook, 260) : null,
          chapters: intel.chapters.slice(0, 12).map((c) => `${c.timestamp} ${c.title}`.trim()),
          topComments: intel.topComments.slice(0, 6).map((c) => clipText(c, 180)),
          wordCount: hasCaptions ? intel.wordCount : null,
          note: hasCaptions
            ? 'Transcript excerpt from captions.'
            : 'Captions unavailable; description is NOT treated as a transcript.',
        };
        break;
      }

      case 'search_project_news_cache': {
        const parsed = searchNewsCacheArgsSchema.safeParse(safeArgs);
        if (!parsed.success) {
          return makeFailedOutcome(
            name,
            call.id,
            `Invalid arguments: ${formatZodIssues(parsed.error)}`,
            argsSummary,
            ctx.budget,
          );
        }
        ctx.budget.totalExecutions += 1;
        ctx.budget.perToolExecutions.set(name, toolCount + 1);

        const desk = parsed.data.desk ?? 'all';
        const maxItems = clampInt(parsed.data.maxItems, 1, 10, 6);
        const tokens = tokenizeQuery(parsed.data.query ?? '');
        const pool: GeminiNewsCandidate[] = [];
        if (desk === 'all' || desk === 'space') pool.push(...ctx.spaceNewsCandidates);
        if (desk === 'all' || desk === 'youtube') pool.push(...ctx.youtubeNewsCandidates);
        const filtered = pool
          .filter((item) => matchesTokens(`${item.title} ${item.source} ${item.summary ?? ''}`, tokens))
          .slice(0, maxItems)
          .map((item) => ({
            id: item.id,
            desk: item.desk,
            title: item.title,
            source: item.source,
            official: item.official,
            publishedAt: item.publishedAt || null,
            url: item.url,
            summary: clipText(item.summary, 220),
          }));
        count = filtered.length;
        summary = `${count} cached news item(s)`;
        response = {
          status: 'ok',
          retrievedFrom: 'cache',
          note: 'Discovery cache only — NOT independent scientific verification.',
          count,
          items: filtered,
        };
        break;
      }

      case 'get_project_linked_evidence': {
        const parsed = projectEvidenceArgsSchema.safeParse(safeArgs);
        if (!parsed.success) {
          return makeFailedOutcome(
            name,
            call.id,
            `Invalid arguments: ${formatZodIssues(parsed.error)}`,
            argsSummary,
            ctx.budget,
          );
        }
        ctx.budget.totalExecutions += 1;
        ctx.budget.perToolExecutions.set(name, toolCount + 1);

        const maxItems = clampInt(parsed.data.maxItems, 1, 12, 8);
        const includeAnnotations = parsed.data.includeAnnotations ?? true;
        const stories = ctx.projectLinkedStories.slice(0, maxItems).map((s) => ({
          id: s.id,
          title: s.title,
          source: s.source,
          official: s.official,
          publishedAt: s.date ? new Date(s.date).toISOString() : null,
          url: s.url,
          summary: clipText(s.summary, 200),
        }));
        const videos = ctx.projectLinkedVideos.slice(0, maxItems).map((v) => ({
          videoId: v.id,
          title: v.title,
          channel: v.channel,
          views: readVideoStat(v, 'Views'),
          publishedAt: v.date || null,
          url: `https://www.youtube.com/watch?v=${v.id}`,
        }));
        const notesList = includeAnnotations
          ? Object.entries(ctx.annotations ?? {})
              .slice(0, 6)
              .map(([itemId, ann]) => ({
                itemId,
                tag: ann.tag ?? null,
                note: clipText(ann.note, 200),
              }))
          : [];
        const glossaryList = includeAnnotations
          ? (ctx.glossary ?? []).slice(0, 8).map((g) => ({
              source: g.source,
              target: clipText(g.target, 140),
            }))
          : [];
        count = stories.length + videos.length;
        summary = `${stories.length} linked stories, ${videos.length} linked videos`;
        response = {
          status: 'ok',
          note: 'User/project context — NOT automatically independently verified scientific evidence.',
          topic: ctx.topic,
          manualBrief: clipText(ctx.manualBrief, 400) || null,
          selectedAngle: clipText(ctx.selectedAngle, 200) || null,
          linkedStories: stories,
          linkedVideos: videos,
          annotations: notesList,
          glossary: glossaryList,
          timestampNotesCount: includeAnnotations
            ? Object.values(ctx.timestampNotes ?? {}).reduce((sum, list) => sum + list.length, 0)
            : 0,
        };
        break;
      }
    }

    const durationMs = Date.now() - startedAt;
    ctx.budget.callCache.set(dedupeKey, response);
    const logEntry: GeminiToolExecutionEntry = {
      name,
      status: 'ok',
      summary,
      count,
      durationMs,
      argsSummary,
    };
    ctx.budget.logs.push(logEntry);
    return {
      name,
      id: call.id,
      response,
      logEntry,
      cacheHit: false,
      budgetBlocked: false,
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') throw err;
    const rawMsg = err instanceof Error ? err.message : String(err);
    const safeMsg = redactSecrets(rawMsg, secrets).slice(0, 220);
    if (name === 'search_youtube_videos') ctx.snapshot.youtubeError = safeMsg;
    if (name === 'run_opportunity_radar') ctx.snapshot.radarError = safeMsg;
    if (name === 'run_python_scout') ctx.snapshot.pythonError = safeMsg;
    if (name === 'analyze_youtube_channel') ctx.snapshot.channelErrors.push(safeMsg);
    if (name === 'search_scientific_sources') ctx.snapshot.scienceError = safeMsg;
    return makeFailedOutcome(name, call.id, safeMsg, argsSummary, ctx.budget, Date.now() - startedAt);
  }
}
