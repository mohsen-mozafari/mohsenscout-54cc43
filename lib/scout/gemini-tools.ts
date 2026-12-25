import { z } from 'zod';

import type { ChannelAnalysis } from './channel-analysis';
import {
  normalizeGeminiFunctionDeclarations,
  type GeminiFunctionCall,
  type GeminiFunctionDeclaration,
} from './gemini-client';
import type {
  ChannelRunInput,
  PythonRunInput,
  RadarRunInput,
  YouTubeRunInput,
} from './four-engine-research';
import type {
  GeminiPythonScoutPlan,
  GeminiToolExecutionEntry,
  VideoIntelligenceRecord,
} from './gemini-types';
import type { OpportunityAnalysis } from './opportunity';
import type { AndroidPythonScoutResponse } from './python-scout';
import type { Options, Video } from './youtube';
import type { VideoTranscriptBundle } from './youtube-transcripts';

/**
 * Central, typed, read-only Gemini Function Calling tool registry for MOHSEN SCOUT.
 *
 * Exposes ONLY the 4 authorized internal research engines + strategic video intelligence:
 *   1. search_youtube_videos (max 3/run)
 *   2. run_opportunity_radar (max 3/run)
 *   3. run_python_scout (Android Chaquopy only; skipped cleanly on Web/iOS; max 2/run)
 *   4. analyze_youtube_channel (max 3 calls / channels per run)
 *   5. fetch_video_intelligence (max 3 videos per run; explicitly separates captions vs none)
 *
 * App Space News & YouTube News tabs / caches / link-evidence tools are STRICTLY EXCLUDED.
 * Zero React Native / Expo imports so Node unit tests execute directly.
 */

export const GEMINI_TOOL_NAMES = [
  'search_youtube_videos',
  'run_opportunity_radar',
  'run_python_scout',
  'analyze_youtube_channel',
  'fetch_video_intelligence',
] as const;

export type GeminiToolName = (typeof GEMINI_TOOL_NAMES)[number];

const GEMINI_TOOL_NAME_SET = new Set<string>(GEMINI_TOOL_NAMES);

export const DEFAULT_MAX_PER_TOOL = 3;
export const TOOL_SPECIFIC_MAX_CALLS: Readonly<Record<GeminiToolName, number>> = {
  search_youtube_videos: 3,
  run_opportunity_radar: 3,
  run_python_scout: 2,
  analyze_youtube_channel: 3,
  fetch_video_intelligence: 3,
};
export const DEFAULT_MAX_TOOL_EXECUTIONS = Object.values(TOOL_SPECIFIC_MAX_CALLS).reduce(
  (sum, n) => sum + n,
  0,
);
const DEFAULT_TOOL_TIMEOUT_MS = 25_000;
const PYTHON_TOOL_TIMEOUT_MS = 35_000;

const RAW_GEMINI_TOOL_DECLARATIONS: readonly GeminiFunctionDeclaration[] = [
  {
    name: 'search_youtube_videos',
    description:
      'Search YouTube Data API for competitor and benchmark videos on a topic. Preserves complete metrics per query run (videoId, title, url, channel, channelId, views, likes, comments, subscribers, viewsPerDay, engagementRatePct, publishedAt, duration, relevanceRank).',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: {
          type: 'STRING',
          description: 'Focused disambiguated English YouTube search query (3-7 words).',
        },
        order: {
          type: 'STRING',
          enum: ['relevance', 'date', 'viewCount', 'rating'],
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
          description: 'Max videos to return (clamped 1..50).',
        },
        language: {
          type: 'STRING',
          enum: ['en', 'fa'],
          description: 'Optional preferred language code (omit for any language).',
        },
        region: {
          type: 'STRING',
          enum: ['US', 'GB', 'DE', 'JP', 'IR'],
          description: 'Optional region code (omit for global).',
        },
        definition: {
          type: 'STRING',
          enum: ['any', 'high'],
          description: 'Optional video definition filter.',
        },
        caption: {
          type: 'STRING',
          enum: ['any', 'closedCaption'],
          description: 'Optional closed-caption filter.',
        },
        eventType: {
          type: 'STRING',
          enum: ['any', 'live', 'upcoming'],
          description: 'Optional broadcast type filter.',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'run_opportunity_radar',
    description:
      'Run the OpenOutlier Opportunity Radar engine to find breakout YouTube videos for a query with its OWN independent run baseline (medianViews, medianViewsPerDay, avgEngagementPct, marketSignal, sampleConfidence) and full per-video metrics (viewsPerSub, viewsPerDay, momentumScore, band, relativeToMedian, baselineKind, engagementRatePct, durationSeconds, contentType, titleFormat, scoreReasons).',
    parameters: {
      type: 'OBJECT',
      properties: {
        query: {
          type: 'STRING',
          description: 'Focused disambiguated English search query for breakout detection.',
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
          description: 'Max candidate videos (clamped 1..50).',
        },
        language: {
          type: 'STRING',
          enum: ['en', 'fa'],
          description: 'Optional preferred language code (omit for any language).',
        },
        region: {
          type: 'STRING',
          enum: ['US', 'GB', 'DE', 'JP', 'IR'],
          description: 'Optional region code (omit for global).',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'run_python_scout',
    description:
      'Run the Android-only native Chaquopy Python Scout scraper leaderboard for breakout discovery and full multi-metric columns (including Title, Creator, Views, Subscribers, Views/Day, Views/Sub, Views/Peer, Engagement %, Momentum Score, Score Reasons, Top Comment, and custom columns). Automatically returns status=skipped on Web/iOS.',
    parameters: {
      type: 'OBJECT',
      properties: {
        topic: {
          type: 'STRING',
          description: 'Disambiguated English topic query.',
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
          description: 'Max results (clamped 1..50).',
        },
      },
      required: ['topic'],
    },
  },
  {
    name: 'analyze_youtube_channel',
    description:
      'Analyze 1 to 3 relevant YouTube channels (by UC... channel ID or @handle) to extract full channel statistics (subscriberCount, medianViews, meanViews, uploadsPerMonth, sampleSize, sampleConfidence, viewsSkew, consistencyCV, durationSplit, bestTimes, winningTitleWords, titlePatterns, titlePhrases) AND full per-video breakout metrics (views, likes, comments, viewsPerDay, outlierScore, peerOutlierScore, momentumScore, band, contentType, duration, titleFormat).',
    parameters: {
      type: 'OBJECT',
      properties: {
        channelTarget: {
          type: 'STRING',
          description: 'Single @handle (e.g. @astrumspace) or UC... channel ID.',
        },
        targets: {
          type: 'ARRAY',
          items: { type: 'STRING' },
          description: 'Optional list of 1 to 3 @handles or UC... channel IDs to analyze.',
        },
      },
    },
  },
  {
    name: 'fetch_video_intelligence',
    description:
      'Fetch opening hook, chapters, transcript excerpt, description, and top audience comments for a real YouTube video ID returned by a search engine. Explicitly distinguishes transcriptSource="captions" from transcriptSource="none" (missing captions + description only).',
    parameters: {
      type: 'OBJECT',
      properties: {
        videoId: {
          type: 'STRING',
          description: 'Valid 11-character YouTube video ID.',
        },
      },
      required: ['videoId'],
    },
  },
];

export const GEMINI_TOOL_DECLARATIONS: readonly GeminiFunctionDeclaration[] =
  normalizeGeminiFunctionDeclarations(RAW_GEMINI_TOOL_DECLARATIONS);

function clampInt(val: number | undefined, min: number, max: number, fallback: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.max(min, Math.min(max, Math.round(val)));
}

const searchYouTubeArgsSchema = z.object({
  query: z.string().trim().min(1).max(160),
  order: z.enum(['relevance', 'date', 'viewCount', 'rating']).optional(),
  duration: z.enum(['any', 'short', 'medium', 'long']).optional(),
  days: z.number().finite().optional(),
  count: z.number().finite().optional(),
  language: z.enum(['en', 'fa', '']).optional(),
  region: z.enum(['', 'US', 'GB', 'DE', 'JP', 'IR']).optional(),
  definition: z.enum(['any', 'high']).optional(),
  caption: z.enum(['any', 'closedCaption']).optional(),
  eventType: z.enum(['any', 'live', 'upcoming']).optional(),
});

const runRadarArgsSchema = z.object({
  query: z.string().trim().min(1).max(160),
  order: z.enum(['relevance', 'date', 'viewCount']).optional(),
  duration: z.enum(['any', 'short', 'medium', 'long']).optional(),
  days: z.number().finite().optional(),
  count: z.number().finite().optional(),
  language: z.enum(['en', 'fa', '']).optional(),
  region: z.enum(['', 'US', 'GB', 'DE', 'JP', 'IR']).optional(),
});

const runPythonArgsSchema = z.object({
  topic: z.string().trim().min(1).max(160),
  since: z.enum(['any', 'hour', 'today', 'week', 'month', 'year']).optional(),
  length: z.enum(['any', 'short', 'medium', 'long']).optional(),
  sort: z.enum(['breakout', 'momentum', 'views', 'engagement', 'likes', 'recent']).optional(),
  maxResults: z.number().finite().optional(),
});

const channelTargetRe = /^(?:@[A-Za-z0-9._-]{2,64}|UC[A-Za-z0-9_-]{20,28})$/;

const analyzeChannelArgsSchema = z
  .object({
    channelTarget: z
      .string()
      .trim()
      .min(3)
      .max(80)
      .refine((v) => channelTargetRe.test(v), {
        message: 'channelTarget must be an @handle or UC... channel ID',
      })
      .optional(),
    targets: z
      .array(
        z
          .string()
          .trim()
          .min(3)
          .max(80)
          .refine((v) => channelTargetRe.test(v), {
            message: 'Each target must be an @handle or UC... channel ID',
          }),
      )
      .min(1)
      .max(3)
      .optional(),
  })
  .refine(
    (data) => Boolean(data.channelTarget) || Boolean(data.targets && data.targets.length > 0),
    {
      message: 'Provide channelTarget or targets[]',
    },
  );

const videoIdRe = /^[A-Za-z0-9_-]{6,20}$/;

const fetchVideoIntelArgsSchema = z.object({
  videoId: z
    .string()
    .trim()
    .refine((v) => videoIdRe.test(v), {
      message: 'videoId must be a valid YouTube video ID',
    }),
});

export interface GeminiToolSnapshotCollector {
  youtubeVideos: Video[];
  youtubeRuns: YouTubeRunInput[];
  youtubeError?: string;
  radarAnalysis: OpportunityAnalysis | null;
  radarRuns: RadarRunInput[];
  radarError?: string;
  channelAnalyses: ChannelAnalysis[];
  channelRuns: ChannelRunInput[];
  channelErrors: string[];
  pythonResponse: AndroidPythonScoutResponse | null;
  pythonRuns: PythonRunInput[];
  pythonSkippedReason?: string;
  pythonError?: string;
  videoIntelById: Map<string, VideoTranscriptBundle>;
  videoIntelRecords: VideoIntelligenceRecord[];
  videoIntelErrors: string[];
}

export function createEmptyToolSnapshotCollector(): GeminiToolSnapshotCollector {
  return {
    youtubeVideos: [],
    youtubeRuns: [],
    radarAnalysis: null,
    radarRuns: [],
    channelAnalyses: [],
    channelRuns: [],
    channelErrors: [],
    pythonResponse: null,
    pythonRuns: [],
    videoIntelById: new Map<string, VideoTranscriptBundle>(),
    videoIntelRecords: [],
    videoIntelErrors: [],
  };
}

export interface GeminiToolBudgetState {
  totalExecutions: number;
  maxTotalExecutions: number;
  perToolExecutions: Map<string, number>;
  maxPerTool: number;
  hasExplicitMaxPerTool: boolean;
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
    hasExplicitMaxPerTool: typeof options?.maxPerTool === 'number',
    callCache: new Map<string, Record<string, unknown>>(),
    logs: [],
  };
}

export interface GeminiToolHardConstraints {
  duration?: Options['duration'];
  length?: GeminiPythonScoutPlan['length'];
  maxDays?: number;
  language?: Options['language'];
  regionCode?: Options['regionCode'];
  since?: GeminiPythonScoutPlan['since'];
}

export interface GeminiToolRunWithMeta<T> {
  data: T;
  fromCache: boolean;
  retrievedAt: string;
}

export interface GeminiToolExecutionContext {
  topic: string;
  manualBrief?: string;
  selectedAngle?: string;
  youtubeApiKey: string;
  geminiApiKey?: string;
  isAndroid: boolean;
  hardConstraints?: GeminiToolHardConstraints;
  signal?: AbortSignal;
  snapshot: GeminiToolSnapshotCollector;
  budget: GeminiToolBudgetState;
  runYouTubeSearch: (
    query: string,
    options: Options,
    key: string,
    signal?: AbortSignal,
  ) => Promise<Video[]>;
  runYouTubeSearchWithMeta?: (
    query: string,
    options: Options,
    key: string,
    signal?: AbortSignal,
  ) => Promise<GeminiToolRunWithMeta<Video[]>>;
  runRadarSearch: (
    query: string,
    options: Options,
    key: string,
    signal?: AbortSignal,
  ) => Promise<OpportunityAnalysis>;
  runRadarSearchWithMeta?: (
    query: string,
    options: Options,
    key: string,
    signal?: AbortSignal,
  ) => Promise<GeminiToolRunWithMeta<OpportunityAnalysis>>;
  runChannelAudit: (input: string, key: string, signal?: AbortSignal) => Promise<ChannelAnalysis>;
  runChannelAuditWithMeta?: (
    input: string,
    key: string,
    signal?: AbortSignal,
  ) => Promise<GeminiToolRunWithMeta<ChannelAnalysis>>;
  runPythonScout: (
    plan: GeminiPythonScoutPlan,
    key: string,
    signal?: AbortSignal,
  ) => Promise<AndroidPythonScoutResponse>;
  runPythonScoutWithMeta?: (
    plan: GeminiPythonScoutPlan,
    key: string,
    signal?: AbortSignal,
  ) => Promise<GeminiToolRunWithMeta<AndroidPythonScoutResponse>>;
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
  newUniqueItems?: number;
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

function roundOrNull(value: number | null | undefined, digits: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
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

function mergeVideosUnique(target: Video[], incoming: readonly Video[]): number {
  const seen = new Set(target.map((v) => v.id));
  let added = 0;
  for (const v of incoming) {
    if (!v.id || seen.has(v.id)) continue;
    seen.add(v.id);
    target.push(v);
    added += 1;
  }
  return added;
}

function readVideoStat(video: Video, label: string): number | null {
  const entry = video.stats.find((s) => s.label.toLowerCase() === label.toLowerCase());
  return entry ? toFiniteOrNull(entry.count) : null;
}

function findVideoInfoInSnapshot(
  snapshot: GeminiToolSnapshotCollector,
  videoId: string,
): { title: string; channel: string; url: string; description: string } {
  const fromYt = snapshot.youtubeVideos.find((v) => v.id === videoId);
  if (fromYt) {
    return {
      title: fromYt.title,
      channel: fromYt.channel,
      url: `https://www.youtube.com/watch?v=${fromYt.id}`,
      description: fromYt.description,
    };
  }
  for (const run of snapshot.radarRuns ?? []) {
    const c = run.analysis?.candidates.find((cand) => cand.video.id === videoId);
    if (c) {
      return {
        title: c.video.title,
        channel: c.video.channel,
        url: `https://www.youtube.com/watch?v=${c.video.id}`,
        description: c.video.description,
      };
    }
  }
  const fromRadar = snapshot.radarAnalysis?.candidates.find((c) => c.video.id === videoId);
  if (fromRadar) {
    return {
      title: fromRadar.video.title,
      channel: fromRadar.video.channel,
      url: `https://www.youtube.com/watch?v=${fromRadar.video.id}`,
      description: fromRadar.video.description,
    };
  }
  for (const run of snapshot.pythonRuns ?? []) {
    for (const row of run.response?.rows ?? []) {
      const id = strCell(row['Video ID'] ?? row.video_id ?? row.videoId ?? row.id);
      if (id === videoId) {
        return {
          title: strCell(row['Title'] ?? row.title) || videoId,
          channel: strCell(row['Creator'] ?? row.channel ?? row.Channel),
          url: `https://www.youtube.com/watch?v=${videoId}`,
          description: '',
        };
      }
    }
  }
  return {
    title: videoId,
    channel: '',
    url: `https://www.youtube.com/watch?v=${videoId}`,
    description: '',
  };
}

function strCell(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value).trim();
  return '';
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatDurationSeconds(seconds: number | undefined): string | null {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds <= 0) return null;
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${pad2(m)}:${pad2(s)}` : `${m}:${pad2(s)}`;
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

function buildRadarSnippet(
  analysis: OpportunityAnalysis,
  query: string,
  options: Options,
  retrievedAt: string,
): Record<string, unknown> {
  const sorted = [...analysis.candidates].sort(
    (a, b) => (b.momentumScore ?? -1) - (a.momentumScore ?? -1),
  );
  const videos = sorted.slice(0, 30).map((c) => ({
    videoId: c.video.id,
    title: c.video.title,
    channel: c.video.channel,
    channelId: c.video.channelId ?? null,
    views: typeof c.views === 'number' && Number.isFinite(c.views) ? c.views : null,
    subscribers:
      typeof c.channelSubscribers === 'number' && Number.isFinite(c.channelSubscribers)
        ? c.channelSubscribers
        : null,
    viewsPerSub: roundOrNull(c.viewsPerSub, 2),
    viewsPerDay: roundOrNull(c.viewsPerDay, 1),
    momentumScore: roundOrNull(c.momentumScore, 1),
    band: c.band ?? null,
    relativeToMedian: roundOrNull(c.relativeToMedian, 2),
    baselineKind: c.baselineKind ?? null,
    engagementRatePct: roundOrNull(c.engagementRatePct, 2),
    durationSeconds:
      typeof c.durationSeconds === 'number' && Number.isFinite(c.durationSeconds)
        ? c.durationSeconds
        : null,
    contentType: c.contentType ?? null,
    titleFormat: c.titleFormat ?? null,
    scoreReasons: Array.isArray(c.scoreReasons) ? c.scoreReasons : [],
    sampleConfidence: c.confidence ?? analysis.sampleConfidence,
    publishedAt: c.video.date || null,
    url: `https://www.youtube.com/watch?v=${c.video.id}`,
    query,
    retrievedAt,
  }));
  return {
    status: 'ok',
    retrievedAt,
    query,
    options,
    baseline: {
      medianViews: Number.isFinite(analysis.medianViews) ? analysis.medianViews : null,
      medianViewsPerDay: roundOrNull(analysis.medianViewsPerDay, 1),
      avgEngagementPct: roundOrNull(analysis.avgEngagementPct, 2),
      sampleConfidence: analysis.sampleConfidence,
      marketSignal: analysis.marketSignal
        ? `${analysis.marketSignal.label}: ${analysis.marketSignal.rationale}`
        : null,
      baselineNote: 'Metrics in this run are relative strictly to THIS query run baseline.',
    },
    count: videos.length,
    totalAvailable: analysis.candidates.length,
    videos,
  };
}

function buildPythonSnippet(
  response: AndroidPythonScoutResponse,
  plan: GeminiPythonScoutPlan,
  retrievedAt: string,
): Record<string, unknown> {
  // Preserve EVERY returned column verbatim (Title-Case OWT_COLUMNS plus arbitrary custom columns)
  const rows = response.rows.slice(0, 30).map((row) => ({ ...row }));
  const colSet = new Set<string>();
  for (const r of rows) {
    for (const k of Object.keys(r)) colSet.add(k);
  }
  return {
    status: response.ok || rows.length > 0 ? 'ok' : 'failed',
    retrievedAt,
    topic: response.topic || plan.topic,
    options: {
      since: plan.since,
      length: plan.length,
      sort: plan.sort,
      maxResults: plan.maxResults,
    },
    ok: response.ok,
    workbookFileName: response.workbookFileName ?? null,
    quota: response.quota ?? null,
    columns: Array.from(colSet),
    count: rows.length,
    totalAvailable: response.rows.length,
    rows,
    warnings: response.warnings.slice(0, 20),
    error: response.error ?? null,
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
  options?: {
    timeoutMs?: number;
    executionSource?: 'gemini' | 'groq' | 'fallback' | 'auto';
    allowWiden?: boolean;
  },
): Promise<GeminiToolCallOutcome> {
  const executionSource: 'gemini' | 'groq' | 'fallback' | 'auto' =
    options?.executionSource ?? 'gemini';
  const secrets = [ctx.youtubeApiKey, ctx.geminiApiKey ?? ''].filter(Boolean);
  const name = call.name.trim();
  const safeArgs = stripSecretsFromArgs(call.args);
  const argsSummary = summarizeArgs(safeArgs, secrets);

  if (!isAllowedGeminiToolName(name)) {
    return makeFailedOutcome(
      name || 'unknown',
      call.id,
      `Tool "${name || 'unknown'}" is not in the Research Director allowlist.`,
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
      newUniqueItems: 0,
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
      newUniqueItems: 0,
    };
  }

  const effectivePerToolLimit = ctx.budget.hasExplicitMaxPerTool
    ? ctx.budget.maxPerTool
    : TOOL_SPECIFIC_MAX_CALLS[name];
  if (toolCount >= effectivePerToolLimit) {
    const msg = `Per-tool limit reached for ${name} (${effectivePerToolLimit}); skipped.`;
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
      newUniqueItems: 0,
    };
  }

  const startedAt = Date.now();
  const retrievedAt = new Date().toISOString();
  const timeoutMs =
    options?.timeoutMs ??
    (name === 'run_python_scout' ? PYTHON_TOOL_TIMEOUT_MS : DEFAULT_TOOL_TIMEOUT_MS);

  try {
    let response: Record<string, unknown>;
    let count = 0;
    let summary = '';
    let newUniqueItems = 0;
    let runFromCache = false;
    let effectiveRetrievedAt = retrievedAt;
    let actualArgs: Record<string, unknown> | undefined;

    switch (name) {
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

        const hc = ctx.hardConstraints;
        const allowWidenedSearch = Boolean(options?.allowWiden) || executionSource === 'fallback';
        const requestedOpts: Record<string, unknown> = {
          query: parsed.data.query,
          order: parsed.data.order ?? 'relevance',
          duration: parsed.data.duration ?? hc?.duration ?? 'long',
          days: clampInt(parsed.data.days, 0, 730, hc?.maxDays ?? 365),
          count: clampInt(parsed.data.count, 1, 50, 30),
          language: parsed.data.language ?? hc?.language ?? 'en',
          regionCode: parsed.data.region ?? hc?.regionCode ?? '',
          ...(parsed.data.definition ? { definition: parsed.data.definition } : {}),
          ...(parsed.data.caption ? { caption: parsed.data.caption } : {}),
          ...(parsed.data.eventType ? { eventType: parsed.data.eventType } : {}),
        };
        const enforcedDuration: Options['duration'] =
          allowWidenedSearch && parsed.data.duration === 'any'
            ? 'any'
            : (hc?.duration ?? parsed.data.duration ?? 'long');
        const rawDays = clampInt(parsed.data.days, 0, 730, hc?.maxDays ?? 365);
        const enforcedDays =
          typeof hc?.maxDays === 'number' && hc.maxDays > 0
            ? rawDays === 0
              ? hc.maxDays
              : Math.min(rawDays, hc.maxDays)
            : rawDays;
        const opts: Options = {
          order: parsed.data.order ?? 'relevance',
          duration: enforcedDuration,
          days: enforcedDays,
          count: clampInt(parsed.data.count, 1, 50, 30),
          language:
            allowWidenedSearch && parsed.data.language === ''
              ? ''
              : hc?.language === 'en' || hc?.language === 'fa'
                ? hc.language
                : (parsed.data.language ?? 'en'),
          regionCode: hc?.regionCode ? hc.regionCode : (parsed.data.region ?? ''),
          ...(parsed.data.definition ? { definition: parsed.data.definition } : {}),
          ...(parsed.data.caption ? { caption: parsed.data.caption } : {}),
          ...(parsed.data.eventType ? { eventType: parsed.data.eventType } : {}),
        };
        actualArgs = { query: parsed.data.query, ...opts };
        let videos: Video[];
        if (ctx.runYouTubeSearchWithMeta) {
          const metaRes = await withTimeout(
            ctx.runYouTubeSearchWithMeta(parsed.data.query, opts, ctx.youtubeApiKey, ctx.signal),
            timeoutMs,
            name,
            ctx.signal,
          );
          videos = metaRes.data;
          runFromCache = metaRes.fromCache;
          effectiveRetrievedAt = metaRes.retrievedAt || retrievedAt;
        } else {
          videos = await withTimeout(
            ctx.runYouTubeSearch(parsed.data.query, opts, ctx.youtubeApiKey, ctx.signal),
            timeoutMs,
            name,
            ctx.signal,
          );
        }
        newUniqueItems = mergeVideosUnique(ctx.snapshot.youtubeVideos, videos);
        (ctx.snapshot.youtubeRuns ??= []).push({
          query: parsed.data.query,
          options: opts,
          requestedOptions: requestedOpts,
          executionSource,
          videos: [...videos],
          fromCache: runFromCache,
          retrievedAt: effectiveRetrievedAt,
        });
        const nowMs = Date.parse(effectiveRetrievedAt) || Date.now();
        const mapped = videos.slice(0, opts.count).map((v, idx) => {
          const views = readVideoStat(v, 'Views');
          const likes = readVideoStat(v, 'Likes');
          const comments = readVideoStat(v, 'Comments');
          const subscribers = readVideoStat(v, 'Subscribers');
          const pubMs = v.date ? Date.parse(v.date) : NaN;
          const ageDays = Number.isFinite(pubMs)
            ? Math.max(1 / 24, (nowMs - pubMs) / 86_400_000)
            : null;
          const viewsPerDay =
            views !== null && ageDays !== null ? roundOrNull(views / ageDays, 1) : null;
          const engagementRatePct =
            views !== null && views > 0 && (likes !== null || comments !== null)
              ? roundOrNull((((likes ?? 0) + (comments ?? 0)) / views) * 100, 2)
              : null;
          return {
            videoId: v.id,
            title: v.title,
            channel: v.channel,
            channelId: v.channelId ?? null,
            views,
            likes,
            comments,
            subscribers,
            viewsPerDay,
            engagementRatePct,
            publishedAt: v.date || null,
            duration: v.duration || null,
            relevanceRank: idx + 1,
            description: clipText(v.description, 180),
            url: `https://www.youtube.com/watch?v=${v.id}`,
            query: parsed.data.query,
            retrievedAt: effectiveRetrievedAt,
          };
        });
        count = mapped.length;
        summary = `${count} YouTube videos (${newUniqueItems} new${runFromCache ? ', cached' : ''})`;
        response = {
          status: 'ok',
          retrievedAt: effectiveRetrievedAt,
          fromCache: runFromCache,
          executionSource,
          query: parsed.data.query,
          options: opts,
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

        const hc = ctx.hardConstraints;
        const allowWidenedRadar = Boolean(options?.allowWiden) || executionSource === 'fallback';
        const requestedOpts: Record<string, unknown> = {
          query: parsed.data.query,
          order: parsed.data.order ?? 'viewCount',
          duration: parsed.data.duration ?? hc?.duration ?? 'long',
          days: clampInt(parsed.data.days, 0, 730, hc?.maxDays ?? 180),
          count: clampInt(parsed.data.count, 1, 50, 30),
          language: parsed.data.language ?? hc?.language ?? 'en',
          regionCode: parsed.data.region ?? hc?.regionCode ?? '',
        };
        const rawDays = clampInt(parsed.data.days, 0, 730, hc?.maxDays ?? 180);
        const enforcedDays =
          typeof hc?.maxDays === 'number' && hc.maxDays > 0
            ? rawDays === 0
              ? hc.maxDays
              : Math.min(rawDays, hc.maxDays)
            : rawDays;
        const opts: Options = {
          order: parsed.data.order ?? 'viewCount',
          duration:
            allowWidenedRadar && parsed.data.duration === 'any'
              ? 'any'
              : (hc?.duration ?? parsed.data.duration ?? 'long'),
          days: enforcedDays,
          count: clampInt(parsed.data.count, 1, 50, 30),
          language:
            allowWidenedRadar && parsed.data.language === ''
              ? ''
              : hc?.language === 'en' || hc?.language === 'fa'
                ? hc.language
                : (parsed.data.language ?? 'en'),
          regionCode: hc?.regionCode ? hc.regionCode : (parsed.data.region ?? ''),
        };
        actualArgs = { query: parsed.data.query, ...opts };
        let analysis: OpportunityAnalysis;
        if (ctx.runRadarSearchWithMeta) {
          const metaRes = await withTimeout(
            ctx.runRadarSearchWithMeta(parsed.data.query, opts, ctx.youtubeApiKey, ctx.signal),
            timeoutMs,
            name,
            ctx.signal,
          );
          analysis = metaRes.data;
          runFromCache = metaRes.fromCache;
          effectiveRetrievedAt = metaRes.retrievedAt || retrievedAt;
        } else {
          analysis = await withTimeout(
            ctx.runRadarSearch(parsed.data.query, opts, ctx.youtubeApiKey, ctx.signal),
            timeoutMs,
            name,
            ctx.signal,
          );
        }
        // Preserve each Radar run strictly separate in radarRuns[] with its OWN baseline!
        const priorIds = new Set(
          (ctx.snapshot.radarRuns ?? []).flatMap((r) =>
            (r.analysis?.candidates ?? []).map((c) => c.video.id),
          ),
        );
        newUniqueItems = analysis.candidates.filter((c) => !priorIds.has(c.video.id)).length;
        (ctx.snapshot.radarRuns ??= []).push({
          query: parsed.data.query,
          options: opts,
          requestedOptions: requestedOpts,
          executionSource,
          analysis,
          fromCache: runFromCache,
          retrievedAt: effectiveRetrievedAt,
        });
        ctx.snapshot.radarAnalysis = analysis;
        response = {
          ...buildRadarSnippet(analysis, parsed.data.query, opts, effectiveRetrievedAt),
          fromCache: runFromCache,
          executionSource,
        };
        count = analysis.candidates.length;
        summary = `${count} radar candidates (${newUniqueItems} new, med=${analysis.medianViews ?? 'n/a'}${runFromCache ? ', cached' : ''})`;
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
          const reason = 'Android-only (Chaquopy Python unavailable on this platform)';
          ctx.snapshot.pythonSkippedReason = reason;
          return makeSkippedOutcome(name, call.id, reason, argsSummary, ctx.budget);
        }
        ctx.budget.totalExecutions += 1;
        ctx.budget.perToolExecutions.set(name, toolCount + 1);

        const hc = ctx.hardConstraints;
        const requestedOpts: Record<string, unknown> = {
          topic: parsed.data.topic,
          since: parsed.data.since ?? hc?.since ?? 'year',
          length: parsed.data.length ?? hc?.length ?? 'long',
          sort: parsed.data.sort ?? 'breakout',
          maxResults: clampInt(parsed.data.maxResults, 1, 50, 30),
        };
        const plan: GeminiPythonScoutPlan = {
          enabled: true,
          topic: parsed.data.topic,
          since: hc?.since ?? parsed.data.since ?? 'year',
          length: hc?.length ?? parsed.data.length ?? 'long',
          sort: parsed.data.sort ?? 'breakout',
          maxResults: clampInt(parsed.data.maxResults, 1, 50, 30),
        };
        actualArgs = {
          topic: plan.topic,
          since: plan.since,
          length: plan.length,
          sort: plan.sort,
          maxResults: plan.maxResults,
        };
        let pyRes: AndroidPythonScoutResponse;
        if (ctx.runPythonScoutWithMeta) {
          const metaRes = await withTimeout(
            ctx.runPythonScoutWithMeta(plan, ctx.youtubeApiKey, ctx.signal),
            timeoutMs,
            name,
            ctx.signal,
          );
          pyRes = metaRes.data;
          runFromCache = metaRes.fromCache;
          effectiveRetrievedAt = metaRes.retrievedAt || retrievedAt;
        } else {
          pyRes = await withTimeout(
            ctx.runPythonScout(plan, ctx.youtubeApiKey, ctx.signal),
            timeoutMs,
            name,
            ctx.signal,
          );
        }
        const priorIds = new Set(
          (ctx.snapshot.pythonRuns ?? []).flatMap((r) =>
            (r.response?.rows ?? [])
              .map((row) => strCell(row['Video ID'] ?? row.video_id ?? row.videoId ?? row.id))
              .filter(Boolean),
          ),
        );
        newUniqueItems = pyRes.rows.filter((row) => {
          const id = strCell(row['Video ID'] ?? row.video_id ?? row.videoId ?? row.id);
          return !id || !priorIds.has(id);
        }).length;
        (ctx.snapshot.pythonRuns ??= []).push({
          topic: plan.topic,
          options: {
            since: plan.since,
            length: plan.length,
            sort: plan.sort,
            maxResults: plan.maxResults,
          },
          requestedOptions: requestedOpts,
          executionSource,
          response: pyRes,
          fromCache: runFromCache,
          retrievedAt: effectiveRetrievedAt,
        });
        ctx.snapshot.pythonResponse = pyRes;
        response = {
          ...buildPythonSnippet(pyRes, plan, effectiveRetrievedAt),
          fromCache: runFromCache,
          executionSource,
        };
        count = pyRes.rows.length;
        summary = `${count} Python Scout rows (${newUniqueItems} new${runFromCache ? ', cached' : ''})`;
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

        const targetList = Array.from(
          new Set(
            [
              ...(parsed.data.targets ?? []),
              ...(parsed.data.channelTarget ? [parsed.data.channelTarget] : []),
            ].slice(0, 3),
          ),
        );
        const runAnalyses: ChannelAnalysis[] = [];
        const runErrors: string[] = [];
        let chAllFromCache = true;
        let earliestChRetrievedAt = retrievedAt;

        for (const target of targetList) {
          try {
            let audit: ChannelAnalysis;
            if (ctx.runChannelAuditWithMeta) {
              const metaRes = await withTimeout(
                ctx.runChannelAuditWithMeta(target, ctx.youtubeApiKey, ctx.signal),
                timeoutMs,
                name,
                ctx.signal,
              );
              audit = metaRes.data;
              if (!metaRes.fromCache) chAllFromCache = false;
              if (metaRes.retrievedAt && metaRes.retrievedAt < earliestChRetrievedAt) {
                earliestChRetrievedAt = metaRes.retrievedAt;
              }
            } else {
              audit = await withTimeout(
                ctx.runChannelAudit(target, ctx.youtubeApiKey, ctx.signal),
                timeoutMs,
                name,
                ctx.signal,
              );
              chAllFromCache = false;
            }
            runAnalyses.push(audit);
            if (!ctx.snapshot.channelAnalyses.some((c) => c.channelId === audit.channelId)) {
              ctx.snapshot.channelAnalyses.push(audit);
              newUniqueItems += 1;
            }
          } catch (chErr) {
            if (chErr instanceof Error && chErr.name === 'AbortError') throw chErr;
            const safeChErr = redactSecrets(
              chErr instanceof Error ? chErr.message : String(chErr),
              secrets,
            );
            runErrors.push(`${target}: ${safeChErr}`);
            ctx.snapshot.channelErrors.push(`${target}: ${safeChErr}`);
          }
        }
        runFromCache = runAnalyses.length > 0 && chAllFromCache;
        effectiveRetrievedAt = runAnalyses.length > 0 ? earliestChRetrievedAt : retrievedAt;
        actualArgs = { targets: targetList };

        (ctx.snapshot.channelRuns ??= []).push({
          targets: targetList,
          executionSource,
          analyses: runAnalyses,
          errors: runErrors,
          fromCache: runFromCache,
          retrievedAt: effectiveRetrievedAt,
        });

        if (runAnalyses.length === 0 && runErrors.length > 0) {
          return makeFailedOutcome(
            name,
            call.id,
            runErrors.join(' ; '),
            argsSummary,
            ctx.budget,
            Date.now() - startedAt,
          );
        }

        count = runAnalyses.length;
        const formattedChannels = runAnalyses.map((audit) => {
          const ch = audit.dataset.channel;
          const sortedOutliers = [...audit.candidates]
            .sort(
              (a, b) =>
                (b.row.peerOutlierScore ?? b.row.outlierScore ?? -1) -
                (a.row.peerOutlierScore ?? a.row.outlierScore ?? -1),
            )
            .slice(0, 30);
          return {
            channelId: audit.channelId,
            title: ch.title,
            subscribers:
              ch.subscriberCountAvailable !== false && Number.isFinite(ch.subscriberCount)
                ? ch.subscriberCount
                : null,
            medianViews: Number.isFinite(audit.dataset.summary.medianViews)
              ? audit.dataset.summary.medianViews
              : null,
            meanViews: Number.isFinite(audit.dataset.summary.meanViews)
              ? audit.dataset.summary.meanViews
              : null,
            uploadsPerMonth: roundOrNull(audit.uploadsPerMonth, 2),
            sampleSize: audit.dataset.summary.videoCount,
            sampleConfidence: audit.sampleConfidence,
            viewsSkew: roundOrNull(audit.viewsSkew, 2),
            consistencyCV: roundOrNull(audit.consistencyCV, 2),
            durationSplit: {
              shortCount: audit.durationSplit.shorts.count,
              longCount: audit.durationSplit.long.count,
              shortMedianViews: Number.isFinite(audit.durationSplit.shorts.medianViews ?? NaN)
                ? audit.durationSplit.shorts.medianViews
                : null,
              longMedianViews: Number.isFinite(audit.durationSplit.long.medianViews ?? NaN)
                ? audit.durationSplit.long.medianViews
                : null,
            },
            bestTimes: audit.bestTimes.slice(0, 4),
            winningTitleWords: audit.winningTitleWords.slice(0, 10).map((w) => w.word),
            titlePatterns: audit.titlePatterns.slice(0, 6),
            titlePhrases: audit.titlePhrases.slice(0, 6),
            topTags: audit.topTags.slice(0, 10).map((t) => t.tag),
            topOutliers: sortedOutliers.map((c) => ({
              videoId: c.row.videoId,
              title: c.row.title,
              url: `https://www.youtube.com/watch?v=${c.row.videoId}`,
              views: c.row.viewsAvailable !== false ? c.row.viewCount : null,
              likes: c.row.likesAvailable !== false ? c.row.likeCount : null,
              comments: c.row.commentsAvailable !== false ? c.row.commentCount : null,
              viewsPerDay: roundOrNull(c.row.viewsPerDay, 1),
              outlierScore: roundOrNull(c.row.outlierScore, 2),
              peerOutlierScore: roundOrNull(c.row.peerOutlierScore, 2),
              baselineKind: c.baselineKind ?? c.row.peerBaselineKind ?? null,
              momentumScore: roundOrNull(c.momentumScore, 1),
              band: c.band ?? null,
              contentType: c.contentType ?? null,
              duration: formatDurationSeconds(c.row.durationSeconds),
              titleFormat: c.titleFormat ?? null,
              publishedAt: c.row.publishedAt || null,
            })),
          };
        });

        summary = formattedChannels.map((c) => c.title).join(', ') || targetList.join(', ');
        const first = formattedChannels[0];
        response = {
          status: 'ok',
          retrievedAt,
          count,
          channels: formattedChannels,
          ...(first ? first : {}),
          errors: runErrors,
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

        const info = findVideoInfoInSnapshot(ctx.snapshot, parsed.data.videoId);
        const intel = await withTimeout(
          ctx.fetchVideoIntel(
            { id: parsed.data.videoId, description: info.description },
            { signal: ctx.signal, apiKey: ctx.youtubeApiKey || undefined },
          ),
          timeoutMs,
          name,
          ctx.signal,
        );
        const alreadyHad = ctx.snapshot.videoIntelById.has(parsed.data.videoId);
        ctx.snapshot.videoIntelById.set(parsed.data.videoId, intel);
        if (!alreadyHad) newUniqueItems = 1;
        const hasCaptions = Boolean(intel.excerpt && intel.wordCount > 0);
        const transcriptSource: 'captions' | 'none' = hasCaptions ? 'captions' : 'none';
        const chapters = intel.chapters.slice(0, 12).map((c) => ({
          timestamp: c.timestamp,
          title: c.title,
        }));
        const topComments = intel.topComments.slice(0, 6).map((c) => clipText(c, 200));
        const viRecord: VideoIntelligenceRecord = {
          videoId: parsed.data.videoId,
          title: info.title,
          url: info.url,
          channel: info.channel,
          description: clipText(info.description, 400),
          transcriptSource,
          openingHook: intel.openingHook ? clipText(intel.openingHook, 260) : null,
          transcriptExcerpt: hasCaptions ? clipText(intel.excerpt, 900) : null,
          wordCount: hasCaptions ? intel.wordCount : 0,
          chapters,
          topComments,
          retrievedAt,
          fromCache: false,
          ...(hasCaptions ? {} : { error: intel.captionsError ?? 'Captions unavailable' }),
        };
        const viList = (ctx.snapshot.videoIntelRecords ??= []);
        if (!viList.some((r) => r.videoId === viRecord.videoId)) {
          viList.push(viRecord);
        }

        count = hasCaptions ? 1 : 0;
        summary = hasCaptions
          ? `captions (${intel.wordCount}w), ${topComments.length} comments`
          : `no captions; ${chapters.length} chapters, ${topComments.length} comments`;
        response = {
          status: 'ok',
          retrievedAt,
          videoId: parsed.data.videoId,
          transcriptSource,
          captionsAvailable: hasCaptions,
          captionsError: hasCaptions ? null : (intel.captionsError ?? 'Captions unavailable'),
          description: info.description ? clipText(info.description, 400) : null,
          transcriptExcerpt: hasCaptions ? clipText(intel.excerpt, 900) : null,
          openingHook: intel.openingHook ? clipText(intel.openingHook, 260) : null,
          chapters: chapters.map((c) => `${c.timestamp} ${c.title}`.trim()),
          topComments,
          wordCount: hasCaptions ? intel.wordCount : null,
          note: hasCaptions
            ? 'Transcript excerpt comes from video captions.'
            : 'Captions unavailable; description is explicitly separated and NOT treated as a transcript.',
        };
        break;
      }
    }

    const durationMs = Date.now() - startedAt;
    ctx.budget.callCache.set(dedupeKey, response);
    const logEntry: GeminiToolExecutionEntry = {
      name,
      status: runFromCache ? 'cached' : 'ok',
      summary,
      count,
      durationMs,
      argsSummary,
      executionSource,
      requestedArgs: safeArgs,
      ...(actualArgs ? { actualArgs } : {}),
      fromCache: runFromCache,
      retrievedAt: effectiveRetrievedAt,
    };
    ctx.budget.logs.push(logEntry);
    return {
      name,
      id: call.id,
      response,
      logEntry,
      cacheHit: runFromCache,
      budgetBlocked: false,
      newUniqueItems,
    };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') throw err;
    const rawMsg = err instanceof Error ? err.message : String(err);
    const safeMsg = redactSecrets(rawMsg, secrets).slice(0, 220);
    if (name === 'search_youtube_videos') {
      ctx.snapshot.youtubeError = safeMsg;
      const q = typeof safeArgs.query === 'string' ? safeArgs.query : ctx.topic;
      (ctx.snapshot.youtubeRuns ??= []).push({
        query: q,
        videos: [],
        error: safeMsg,
        retrievedAt,
      });
    }
    if (name === 'run_opportunity_radar') {
      ctx.snapshot.radarError = safeMsg;
      const q = typeof safeArgs.query === 'string' ? safeArgs.query : ctx.topic;
      (ctx.snapshot.radarRuns ??= []).push({
        query: q,
        analysis: null,
        error: safeMsg,
        retrievedAt,
      });
    }
    if (name === 'run_python_scout') {
      ctx.snapshot.pythonError = safeMsg;
      const t = typeof safeArgs.topic === 'string' ? safeArgs.topic : ctx.topic;
      (ctx.snapshot.pythonRuns ??= []).push({
        topic: t,
        response: {
          ok: false,
          topic: t,
          workbookFileName: null,
          quota: { searchCalls: 0, generalUnits: 0 },
          warnings: [],
          error: safeMsg,
          rows: [],
        },
        error: safeMsg,
        retrievedAt,
      });
    }
    if (name === 'analyze_youtube_channel') ctx.snapshot.channelErrors.push(safeMsg);
    if (name === 'fetch_video_intelligence') (ctx.snapshot.videoIntelErrors ??= []).push(safeMsg);
    return makeFailedOutcome(
      name,
      call.id,
      safeMsg,
      argsSummary,
      ctx.budget,
      Date.now() - startedAt,
    );
  }
}
