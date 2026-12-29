import {
  createChannelFetchJson,
  loadChannelAnalysis,
  type ChannelAnalysis,
} from './channel-analysis';
import { buildFourEngineSnapshot, type RadarRunInput } from './four-engine-research';
import { analyzeOpportunityVideos, type OpportunityAnalysis } from './opportunity';
import { fingerprintMatches } from './pipeline-guard';
import { acquireSharedResourceSlot } from './pipeline-runtime-store';
import type { AndroidPythonScoutResponse } from './python-scout';
import {
  buildSmartEnglishFallbackQueries,
  buildTopicSemanticProfile,
  scoreCandidateCoherence,
} from './research-brain';
import {
  buildRecoveryQueryVariants,
  countUniqueWebDomains,
  extractChannelTargetFromPythonRow,
  extractVideoIdFromPythonRow,
  stripPersianForEnglishQuery,
  validateAndDisambiguateQuery,
} from './research-quality-helpers';
import type { QuotaReservationKind } from './research-store';
import type { QuotaBuckets } from './research-utils';
import type {
  CompletenessOverrideInfo,
  DetailedEngineOutcome,
  EngineExecutionLogEntry,
  EngineExecutionPlan,
  EngineExecutionStatus,
  EngineId,
  ExternalResearchSession,
  FourEngineResearchSnapshot,
  LocalCompletenessCheckItem,
  LocalCompletenessGateResult,
  ResearchEngineProgress,
  StructuredResearchGap,
  VideoIntelligenceRecord,
} from './research-types';
import { fetchChannelSubscribers, searchVideos, type Options, type Video } from './youtube';
import { fetchYouTubeTranscriptAndChapters } from './youtube-transcripts';

/**
 * Local deterministic coordinator for MOHSEN SCOUT's four internal research engines.
 * Zero LLM calls. Each engine runs independently with isolated failure handling,
 * supports subset retries (`onlyEngines`), and preserves full records for manual export.
 */

function pythonRowKey(row: Record<string, unknown>): string {
  return extractVideoIdFromPythonRow(row) ?? JSON.stringify(row.Title ?? row.title ?? row);
}

export interface CoordinatorChannelDiscovery {
  targets: string[];
  backupTargets: string[];
  note?: string;
}

export interface CoordinatorQuotaEstimate {
  searchCalls: number;
  detailUnits: number;
  totalEstimatedUnits: number;
}

export function estimateCoordinatorQuotaUnits(
  plan: EngineExecutionPlan,
  isAndroid: boolean,
): CoordinatorQuotaEstimate {
  const ytPrimaryActive = Boolean(plan.youtubeSearch.query.trim());
  const radarPrimaryActive = Boolean(plan.opportunityRadar.query.trim());
  const pyPrimaryActive = Boolean(
    isAndroid && plan.pythonScout.enabled && plan.pythonScout.topic.trim(),
  );

  const ytFanOutCount = ytPrimaryActive
    ? (plan.queryFanOut?.youtubeSearch ?? []).filter((item) => item.query.trim()).slice(0, 2).length
    : 0;
  const radarFanOutCount = radarPrimaryActive
    ? (plan.queryFanOut?.opportunityRadar ?? []).filter((item) => item.query.trim()).slice(0, 2)
        .length
    : 0;
  const pyFanOutCount = pyPrimaryActive
    ? (plan.queryFanOut?.pythonScout ?? []).filter((item) => item.query.trim()).slice(0, 2).length
    : 0;

  const searchCalls =
    (ytPrimaryActive ? 1 + ytFanOutCount : 0) +
    (radarPrimaryActive ? 1 + radarFanOutCount : 0) +
    (pyPrimaryActive ? 1 + pyFanOutCount : 0);
  const explicitTargetsCount = plan.channelAnalyzerTargets.filter((t) => t.trim()).length;
  const channelCount =
    plan.channelAnalyzerMaxTargets !== undefined
      ? Math.max(1, Math.min(10, Math.round(plan.channelAnalyzerMaxTargets)))
      : explicitTargetsCount > 0
        ? Math.min(10, explicitTargetsCount)
        : 3;
  const perChannelDetailUnits = Math.max(
    2,
    Math.ceil((plan.channelAnalyzerMaxVideosPerChannel ?? 200) / 50) + 1,
  );
  const detailUnits =
    (ytPrimaryActive ? 1 + ytFanOutCount : 0) +
    (radarPrimaryActive ? 2 + radarFanOutCount * 2 : 0) +
    (pyPrimaryActive ? 3 + pyFanOutCount * 2 : 0) +
    channelCount * perChannelDetailUnits +
    (plan.videoIntelEnabled ? Math.min(6, plan.videoIntelMaxVideos ?? 3) * 2 : 0);
  return {
    searchCalls,
    detailUnits,
    totalEstimatedUnits: searchCalls * 100 + detailUnits,
  };
}

export function parseDurationLabelToSeconds(raw?: string | number | null): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.toUpperCase() === 'LIVE') return null;
  const iso = trimmed.match(/^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/i);
  if (iso) {
    return (
      Number(iso[1] ?? 0) * 86400 +
      Number(iso[2] ?? 0) * 3600 +
      Number(iso[3] ?? 0) * 60 +
      Number(iso[4] ?? 0)
    );
  }
  const parts = trimmed.split(':').map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 1) return parts[0];
  return null;
}

export function discoverTopChannelsFromLocalData(params: {
  ytVideos: readonly Video[];
  radarAnalysis: OpportunityAnalysis | null;
  pythonResponse: AndroidPythonScoutResponse | null;
  existingTargets: readonly string[];
  existingSnapshot?: FourEngineResearchSnapshot;
  topic?: string;
  brief?: string;
  maxTotal?: number;
  maxBackups?: number;
  allowShorts?: boolean;
}): CoordinatorChannelDiscovery {
  const maxTotal = Math.max(1, Math.min(10, params.maxTotal ?? 3));
  const maxBackups = Math.max(0, Math.min(8, params.maxBackups ?? 5));
  const seen = new Set<string>();
  const targets: string[] = [];
  const backupTargets: string[] = [];
  const profile = params.topic ? buildTopicSemanticProfile(params.topic, params.brief ?? '') : null;

  const pushTarget = (raw?: string | null) => {
    if (!raw) return;
    const trimmed = raw.trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) return;
    if (targets.length < maxTotal) {
      seen.add(key);
      targets.push(trimmed);
    } else if (backupTargets.length < maxBackups) {
      seen.add(key);
      backupTargets.push(trimmed);
    }
  };

  for (const t of params.existingTargets ?? []) pushTarget(t);

  // Score and aggregate candidates across all 3 discovery engines (corroboration + topic coherence)
  const pool = new Map<
    string,
    {
      target: string;
      bestScore: number;
      engines: Set<EngineId>;
      occurrences: number;
    }
  >();
  const registerCandidate = (
    targetRaw: string | null | undefined,
    engineId: EngineId,
    candidate: {
      channelTitle?: string | null;
      videoTitle?: string | null;
      durationSec?: number | null;
      views?: number | null;
      viewsPerSub?: number | null;
      momentumScore?: number | null;
    },
    sourcePriorityBonus: number,
  ) => {
    const target = (targetRaw ?? '').trim();
    if (!target) return;
    const key = target.toLowerCase();
    if (seen.has(key)) return;
    const coherence = profile
      ? scoreCandidateCoherence(profile, {
          title: candidate.videoTitle,
          channel: candidate.channelTitle,
          durationSec: candidate.durationSec,
          views: candidate.views,
          viewsPerSub: candidate.viewsPerSub,
          momentumScore: candidate.momentumScore,
          allowShorts: params.allowShorts,
        })
      : null;
    const baseScore = (coherence?.score ?? 40) + sourcePriorityBonus;
    const cur = pool.get(key) ?? {
      target,
      bestScore: baseScore,
      engines: new Set<EngineId>(),
      occurrences: 0,
    };
    cur.engines.add(engineId);
    cur.occurrences += 1;
    cur.bestScore = Math.max(cur.bestScore, baseScore);
    pool.set(key, cur);
  };

  if (params.radarAnalysis && Array.isArray(params.radarAnalysis.candidates)) {
    for (const c of params.radarAnalysis.candidates) {
      if (!c || !c.video) continue;
      registerCandidate(
        c.video.channelId,
        'opportunityRadar',
        {
          channelTitle: c.video.channel,
          videoTitle: c.video.title,
          durationSec: c.durationSeconds ?? parseDurationLabelToSeconds(c.video.duration),
          views: c.views,
          viewsPerSub: c.viewsPerSub,
          momentumScore: c.momentumScore,
        },
        14,
      );
    }
  }
  if (params.pythonResponse && Array.isArray(params.pythonResponse.rows)) {
    for (const row of params.pythonResponse.rows) {
      if (!row || typeof row !== 'object') continue;
      const chTitle = typeof row.Creator === 'string' ? row.Creator : '';
      const vTitle = typeof row.Title === 'string' ? row.Title : '';
      const extracted = extractChannelTargetFromPythonRow(row);
      registerCandidate(
        extracted?.target,
        'pythonScout',
        {
          channelTitle: chTitle,
          videoTitle: vTitle,
          durationSec: typeof row['Duration s'] === 'number' ? row['Duration s'] : null,
          views: typeof row.Views === 'number' ? row.Views : null,
          viewsPerSub: typeof row['Views/Sub'] === 'number' ? row['Views/Sub'] : null,
          momentumScore: typeof row['Momentum Score'] === 'number' ? row['Momentum Score'] : null,
        },
        16,
      );
    }
  }
  for (const v of params.ytVideos ?? []) {
    if (!v) continue;
    registerCandidate(
      v.channelId,
      'youtubeSearch',
      {
        channelTitle: v.channel,
        videoTitle: v.title,
        durationSec: parseDurationLabelToSeconds(v.duration),
      },
      10,
    );
  }

  // Fallback harvest from existingSnapshot when executing a subset retry (e.g. onlyEngines: ['channelAnalyzer'])
  const snap = params.existingSnapshot;
  if (snap) {
    for (const r of snap.opportunityRadar.records ?? []) {
      registerCandidate(
        r.channelId,
        'opportunityRadar',
        {
          channelTitle: r.channel,
          videoTitle: r.title,
          durationSec: r.durationSeconds ?? null,
          views: r.views,
          viewsPerSub: r.viewsPerSub,
          momentumScore: r.momentumScore,
        },
        13,
      );
    }
    for (const row of snap.pythonScout.records ?? []) {
      if (!row || typeof row !== 'object') continue;
      const extracted = extractChannelTargetFromPythonRow(row);
      registerCandidate(
        extracted?.target,
        'pythonScout',
        {
          channelTitle: typeof row.Creator === 'string' ? row.Creator : '',
          videoTitle: typeof row.Title === 'string' ? row.Title : '',
          durationSec: typeof row['Duration s'] === 'number' ? row['Duration s'] : null,
          views: typeof row.Views === 'number' ? row.Views : null,
          viewsPerSub: typeof row['Views/Sub'] === 'number' ? row['Views/Sub'] : null,
          momentumScore: typeof row['Momentum Score'] === 'number' ? row['Momentum Score'] : null,
        },
        15,
      );
    }
    for (const r of snap.youtubeSearch.records ?? []) {
      registerCandidate(
        r.channelId,
        'youtubeSearch',
        {
          channelTitle: r.channel,
          videoTitle: r.title,
          durationSec: parseDurationLabelToSeconds(r.duration),
          views: r.views,
        },
        9,
      );
    }
  }

  const sortedCandidates = [...pool.values()].sort((a, b) => {
    const scoreA = a.bestScore + a.engines.size * 22 + Math.min(15, a.occurrences * 4);
    const scoreB = b.bestScore + b.engines.size * 22 + Math.min(15, b.occurrences * 4);
    return scoreB - scoreA;
  });

  for (const item of sortedCandidates) {
    pushTarget(item.target);
  }

  return {
    targets,
    backupTargets,
    note:
      targets.length > (params.existingTargets ?? []).length
        ? `${targets.length - (params.existingTargets ?? []).length} reference channel(s) ranked by topic coherence & cross-engine signal.`
        : undefined,
  };
}

export interface LocalCoordinatorDeps {
  runYouTubeSearch?: (
    query: string,
    opts: Options,
    apiKey: string,
    signal?: AbortSignal,
  ) => Promise<Video[]>;
  runRadarSearch?: (
    query: string,
    opts: Options,
    apiKey: string,
    signal?: AbortSignal,
  ) => Promise<OpportunityAnalysis>;
  runPythonScout?: (
    topic: string,
    opts: { maxResults: number; since: string; length: string; sort: string },
    apiKey: string,
    signal?: AbortSignal,
  ) => Promise<AndroidPythonScoutResponse>;
  runChannelAudit?: (
    target: string,
    apiKey: string,
    signal?: AbortSignal,
    options?: { maxVideos?: number },
  ) => Promise<ChannelAnalysis>;
  runVideoIntel?: (videoId: string, signal?: AbortSignal) => Promise<VideoIntelligenceRecord>;
  onQuotaCharge?: (units: number, buckets?: Partial<QuotaBuckets>) => void;
  beforeApiRequest?: (kind: QuotaReservationKind, units?: number) => boolean;
  onQuotaRelease?: (kind: QuotaReservationKind, units?: number, day?: string) => void;
}

export interface RunLocalEnginesResult {
  snapshot: FourEngineResearchSnapshot;
  executionLog: EngineExecutionLogEntry[];
  warnings: string[];
  channelExtractionNote?: string;
  statuses: Record<EngineId | 'videoIntelligence', EngineExecutionStatus>;
}

function makeRunId(engine: string): string {
  return `${engine}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function isAbortError(err: unknown): boolean {
  return err instanceof Error && err.name === 'AbortError';
}

function makeAbortError(): Error {
  const err = new Error('Aborted');
  err.name = 'AbortError';
  return err;
}

export function isTransientEngineError(err: unknown): boolean {
  if (isAbortError(err)) return false;
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  if (
    /quota|daily limit|bad_key|invalid key|api key|forbidden|unauthorized|400|401|403|cancelled|canceled/.test(
      msg,
    )
  ) {
    return false;
  }
  return /timeout|timed out|network|fetch failed|econnreset|enotfound|etimedout|eai_again|socket|500|502|503|504|429/.test(
    msg,
  );
}

async function waitAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return;
  if (signal?.aborted) throw makeAbortError();
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(makeAbortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function runWithTransientRetry<T>(params: {
  fn: () => Promise<T>;
  maxRetries: number;
  baseDelayMs: number;
  signal?: AbortSignal;
}): Promise<{ value: T; attempts: number }> {
  let attempt = 0;
  while (true) {
    if (params.signal?.aborted) throw makeAbortError();
    attempt += 1;
    try {
      const value = await params.fn();
      return { value, attempts: attempt };
    } catch (err: unknown) {
      if (attempt > params.maxRetries || !isTransientEngineError(err) || params.signal?.aborted) {
        throw err;
      }
      await waitAbortable(params.baseDelayMs * attempt, params.signal);
    }
  }
}

function isLikelyQuotaErrorMessage(msg: string): boolean {
  return /quotaExceeded|dailyLimitExceeded|rateLimitExceeded|userRateLimitExceeded|daily\s+limit|quota\s+(?:exceeded|limit|exhausted)/i.test(
    msg,
  );
}

function isTimeoutErrorMessage(err: unknown): boolean {
  if (isAbortError(err)) return false;
  const msg = err instanceof Error ? err.message : String(err);
  if (/\babort(?:ed)?\b/i.test(msg) && !/timeout|timed?\s*out/i.test(msg)) return false;
  return /timeout|timed?\s*out/i.test(msg);
}

function cleanQueryAfterPersianStrip(raw: string): {
  query: string;
  adjusted: boolean;
} {
  const hasPersian = /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(raw);
  if (!hasPersian) return { query: raw.trim(), adjusted: false };
  const cleaned = raw
    .replace(/[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]+/g, ' ')
    .replace(/"\s*"/g, ' ')
    .replace(/\(\s*\)/g, ' ')
    .replace(/(?:^|\s)(?:OR|AND|\|)(?=\s|$)/gi, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[|,&\s]+|[|,&\s]+$/g, '')
    .trim();
  return { query: cleaned, adjusted: true };
}

async function defaultRunYouTubeSearch(
  query: string,
  opts: Options,
  apiKey: string,
  signal?: AbortSignal,
  deps?: Pick<LocalCoordinatorDeps, 'onQuotaCharge' | 'beforeApiRequest' | 'onQuotaRelease'>,
): Promise<Video[]> {
  if (deps?.beforeApiRequest && !deps.beforeApiRequest('search', 1)) {
    throw new Error('Daily YouTube search quota limit reached.');
  }
  let charged = false;
  try {
    const page = await searchVideos(query, opts, apiKey, undefined, signal);
    deps?.onQuotaCharge?.(101, { searchRequests: 1, detailRequests: 1 });
    charged = true;
    return page.items;
  } catch (err: unknown) {
    if (!charged && isTimeoutErrorMessage(err)) {
      deps?.onQuotaCharge?.(101, { searchRequests: 1, detailRequests: 1 });
    }
    throw err;
  } finally {
    deps?.onQuotaRelease?.('search', 1);
  }
}

async function defaultRunRadarSearch(
  query: string,
  opts: Options,
  apiKey: string,
  signal?: AbortSignal,
  deps?: Pick<LocalCoordinatorDeps, 'onQuotaCharge' | 'beforeApiRequest' | 'onQuotaRelease'>,
  onWarning?: (msg: string) => void,
): Promise<OpportunityAnalysis> {
  if (deps?.beforeApiRequest && !deps.beforeApiRequest('search', 1)) {
    throw new Error('Daily YouTube search quota limit reached.');
  }
  let items: Video[] = [];
  let charged = false;
  try {
    const page = await searchVideos(query, opts, apiKey, undefined, signal);
    items = page.items;
    deps?.onQuotaCharge?.(101, { searchRequests: 1, detailRequests: 1 });
    charged = true;
  } catch (err: unknown) {
    if (!charged && isTimeoutErrorMessage(err)) {
      deps?.onQuotaCharge?.(101, { searchRequests: 1, detailRequests: 1 });
    }
    throw err;
  } finally {
    deps?.onQuotaRelease?.('search', 1);
  }
  const channelIds = Array.from(
    new Set(items.map((v) => v.channelId).filter((id): id is string => Boolean(id))),
  );
  let subscriberCounts: Record<string, number> = {};
  if (channelIds.length > 0) {
    try {
      if (!deps?.beforeApiRequest || deps.beforeApiRequest('details', 1)) {
        try {
          subscriberCounts = await fetchChannelSubscribers(channelIds, apiKey, signal);
          deps?.onQuotaCharge?.(1, { detailRequests: 1 });
        } finally {
          deps?.onQuotaRelease?.('details', 1);
        }
      }
    } catch (subErr: unknown) {
      const subMsg = subErr instanceof Error ? subErr.message : String(subErr);
      onWarning?.(
        `دریافت تعداد سابسکرایبر کانال‌ها در رادار ناموفق بود (viewsPerSub ممکن است null شود): ${subMsg}`,
      );
      subscriberCounts = {};
    }
  }
  return analyzeOpportunityVideos(items, Date.now(), { subscriberCounts });
}

async function defaultRunChannelAudit(
  target: string,
  apiKey: string,
  signal?: AbortSignal,
  deps?: Pick<LocalCoordinatorDeps, 'onQuotaCharge' | 'beforeApiRequest' | 'onQuotaRelease'>,
  options?: { maxVideos?: number },
): Promise<ChannelAnalysis> {
  const fetchJson = createChannelFetchJson(
    (units) => {
      if (units > 0) deps?.onQuotaCharge?.(units, { detailRequests: units });
    },
    15_000,
    () => (deps?.beforeApiRequest ? deps.beforeApiRequest('details', 1) : true),
    () => {
      deps?.onQuotaRelease?.('details', 1);
    },
  );
  return loadChannelAnalysis(target, apiKey, fetchJson, undefined, signal, options);
}

function recordQueryFanOutHit(
  map: Map<string, { queries: Set<string>; angles: Set<string> }>,
  videoId: string,
  query: string,
  angle: string,
) {
  const cur = map.get(videoId) ?? {
    queries: new Set<string>(),
    angles: new Set<string>(),
  };
  if (query.trim()) cur.queries.add(query.trim());
  if (angle.trim()) cur.angles.add(angle.trim());
  map.set(videoId, cur);
}

export async function runFourLocalEnginesFromPlan(params: {
  topic: string;
  plan: EngineExecutionPlan;
  youtubeApiKey: string;
  isAndroid: boolean;
  existingSnapshot?: FourEngineResearchSnapshot;
  onlyEngines?: EngineId[];
  planRequestId?: string;
  planFingerprint?: string;
  deps?: LocalCoordinatorDeps;
  signal?: AbortSignal;
  maxTransientRetries?: number;
  retryDelayMs?: number;
  enableEmptyQueryRecovery?: boolean;
  /** When true (default for external_ai_validated plans), run exact AI-provided queries without offline rewriting or topic substitution. */
  preserveExternalAiQueries?: boolean;
  onProgress?: (progress: ResearchEngineProgress) => void;
}): Promise<RunLocalEnginesResult> {
  const { plan, youtubeApiKey, isAndroid, signal, onProgress } = params;
  const maxRetries = Math.max(0, Math.min(4, params.maxTransientRetries ?? 2));
  const retryDelayMs = Math.max(0, Math.min(1500, params.retryDelayMs ?? 150));
  const enableRecovery = params.enableEmptyQueryRecovery === true;
  const preserveAiQueries =
    params.preserveExternalAiQueries ?? plan.source === 'external_ai_validated';
  const hasYtKey = Boolean(youtubeApiKey.trim());
  const shouldRun = (id: EngineId) => !params.onlyEngines || params.onlyEngines.includes(id);

  const warnings: string[] = [];
  const executionLog: EngineExecutionLogEntry[] = [];
  const ytFn =
    params.deps?.runYouTubeSearch ??
    ((q: string, o: Options, k: string, s?: AbortSignal) =>
      defaultRunYouTubeSearch(q, o, k, s, params.deps));
  const radarFn =
    params.deps?.runRadarSearch ??
    ((q: string, o: Options, k: string, s?: AbortSignal) =>
      defaultRunRadarSearch(q, o, k, s, params.deps, (w) => warnings.push(w)));
  const pyFn =
    params.deps?.runPythonScout ??
    (async (t, o, k, s) => {
      const { runAndroidPythonScout } = await import('./python-scout');
      const res = await runAndroidPythonScout(t, k, { ...o, signal: s });
      if (res.quota) {
        const units = res.quota.searchCalls * 100 + res.quota.generalUnits;
        if (units > 0) {
          params.deps?.onQuotaCharge?.(units, {
            searchRequests: res.quota.searchCalls,
            detailRequests: res.quota.generalUnits,
          });
        }
      }
      return res;
    });
  const chFn =
    params.deps?.runChannelAudit ??
    ((target: string, k: string, s?: AbortSignal, opts?: { maxVideos?: number }) =>
      defaultRunChannelAudit(target, k, s, params.deps, opts));

  const statuses: Record<EngineId | 'videoIntelligence', EngineExecutionStatus> = {
    youtubeSearch: 'skipped',
    opportunityRadar: 'skipped',
    pythonScout: isAndroid ? 'skipped' : 'unavailable',
    channelAnalyzer: 'skipped',
    videoIntelligence: 'skipped',
  };

  // Holder object keeps TypeScript control-flow narrowing clean across async closures
  const asyncResults: {
    ytVideos: Video[];
    ytError?: string;
    ytSkippedReason?: string;
    radarAnalysis: OpportunityAnalysis | null;
    radarRuns: RadarRunInput[];
    radarError?: string;
    radarSkippedReason?: string;
    pythonResponse: AndroidPythonScoutResponse | null;
    pythonError?: string;
    pythonSkippedReason?: string;
    channelAnalyses: ChannelAnalysis[];
    channelErrors: string[];
    channelSkippedReason?: string;
  } = {
    ytVideos: [],
    radarAnalysis: null,
    radarRuns: [],
    pythonResponse: null,
    channelAnalyses: [],
    channelErrors: [],
  };

  const rawYtQuery = plan.youtubeSearch.query.trim();
  const ytQueryCheck = preserveAiQueries
    ? (() => {
        const cleaned = cleanQueryAfterPersianStrip(rawYtQuery);
        if (cleaned.adjusted) {
          warnings.push(
            `کاراکترهای فارسی از کوئری YouTube Search حذف و عملگرهای معلق پاک‌سازی شدند: «${cleaned.query}»`,
          );
        }
        return {
          query: cleaned.query,
          adjusted: cleaned.adjusted,
          reasons: cleaned.adjusted ? ['persian_chars_stripped'] : ([] as string[]),
          suggestedDays: undefined as number | undefined,
        };
      })()
    : validateAndDisambiguateQuery({
        query: rawYtQuery,
        topic: params.topic,
        days: plan.youtubeSearch.days,
      });
  const ytOpts: Options = {
    order: plan.youtubeSearch.order,
    duration: plan.youtubeSearch.duration,
    days: ytQueryCheck.suggestedDays ?? plan.youtubeSearch.days,
    count: Math.max(5, Math.min(50, plan.youtubeSearch.count)),
    language: plan.youtubeSearch.language || 'en',
    regionCode: plan.youtubeSearch.region || '',
    definition: plan.youtubeSearch.definition,
    caption: plan.youtubeSearch.caption,
    eventType: plan.youtubeSearch.eventType,
  };

  const rawRadarQuery = plan.opportunityRadar.query.trim();
  const radarQueryCheck = preserveAiQueries
    ? (() => {
        const cleaned = cleanQueryAfterPersianStrip(rawRadarQuery);
        if (cleaned.adjusted) {
          warnings.push(
            `کاراکترهای فارسی از کوئری Opportunity Radar حذف و عملگرهای معلق پاک‌سازی شدند: «${cleaned.query}»`,
          );
        }
        return {
          query: cleaned.query,
          adjusted: cleaned.adjusted,
          reasons: cleaned.adjusted ? ['persian_chars_stripped'] : ([] as string[]),
        };
      })()
    : validateAndDisambiguateQuery({
        query: rawRadarQuery,
        topic: params.topic,
        days: plan.opportunityRadar.days,
      });
  const radarOpts: Options = {
    order: plan.opportunityRadar.order,
    duration: plan.opportunityRadar.duration,
    days: Math.max(0, plan.opportunityRadar.days),
    count: Math.max(5, Math.min(50, plan.opportunityRadar.count)),
    language: plan.opportunityRadar.language || 'en',
    regionCode: plan.opportunityRadar.region || '',
  };

  const tasks: Array<Promise<void>> = [];

  const topicProfile = buildTopicSemanticProfile(params.topic);
  const ytFinalQueriesTried = new Set<string>([ytQueryCheck.query.trim().toLowerCase()]);
  const radarFinalQueriesTried = new Set<string>([radarQueryCheck.query.trim().toLowerCase()]);
  const ytCorroboration = new Map<string, { queries: Set<string>; angles: Set<string> }>();
  const radarCorroboration = new Map<string, { queries: Set<string>; angles: Set<string> }>();
  let ytFinalQuery = ytQueryCheck.query;
  let radarFinalQuery = radarQueryCheck.query;
  let pyFinalTopic = preserveAiQueries
    ? plan.pythonScout.topic.trim()
    : plan.pythonScout.topic || params.topic;

  const isAllOffTopicNoise = (
    items: ReadonlyArray<{
      title: string;
      channel: string;
      durationSec?: number | null;
    }>,
  ) => {
    if (items.length < 3 || topicProfile.coreTerms.length === 0) return false;
    let relevant = 0;
    let noise = 0;
    let sum = 0;
    for (const item of items) {
      const sc = scoreCandidateCoherence(topicProfile, item);
      sum += sc.score;
      if (sc.isRelevant) relevant += 1;
      if (sc.isNoise) noise += 1;
    }
    return relevant === 0 && noise === items.length && sum / items.length < 22;
  };

  // 1. YouTube Search (bounded transient retry + automatic recovery on empty or 100% off-topic homonym noise)
  if (shouldRun('youtubeSearch')) {
    if (!hasYtKey) {
      asyncResults.ytSkippedReason = 'YouTube Data API key is not configured.';
      statuses.youtubeSearch = 'skipped';
    } else if (!ytQueryCheck.query.trim()) {
      asyncResults.ytSkippedReason = 'YouTube Search query is empty.';
      statuses.youtubeSearch = 'skipped';
    } else {
      tasks.push(
        (async () => {
          const started = Date.now();
          const runId = makeRunId('yt');
          onProgress?.({
            engineId: 'youtubeSearch',
            status: 'running',
            messageFa: 'در حال اجرای YouTube Search...',
            completedCount: 0,
            totalCount: 4,
          });
          try {
            const firstPass = await runWithTransientRetry({
              fn: () => ytFn(ytQueryCheck.query, ytOpts, youtubeApiKey, signal),
              maxRetries,
              baseDelayMs: retryDelayMs,
              signal,
            });
            asyncResults.ytVideos = firstPass.value;
            for (const v of firstPass.value) {
              recordQueryFanOutHit(ytCorroboration, v.id, ytQueryCheck.query, 'primary');
            }
            // Optional AI-authored Query Fan-Out (verbatim only — ZERO offline query rewriting/generation)
            const ytFanOutItems = (plan.queryFanOut?.youtubeSearch ?? [])
              .map((item) => {
                const cleaned = cleanQueryAfterPersianStrip(item.query);
                if (cleaned.adjusted) {
                  warnings.push(
                    `کاراکترهای فارسی از زیرکوئری YouTube (${item.angle}) پاک‌سازی شدند: «${cleaned.query}»`,
                  );
                }
                return { angle: item.angle, query: cleaned.query };
              })
              .filter(
                (item) =>
                  item.query.length > 0 && !ytFinalQueriesTried.has(item.query.toLowerCase()),
              )
              .slice(0, 2);
            if (ytFanOutItems.length > 0 && !signal?.aborted) {
              const mergedById = new Map<string, Video>();
              for (const v of asyncResults.ytVideos) mergedById.set(v.id, v);
              let fanIdx = 0;
              for (const fanItem of ytFanOutItems) {
                if (signal?.aborted) break;
                fanIdx += 1;
                ytFinalQueriesTried.add(fanItem.query.toLowerCase());
                const fanStarted = Date.now();
                try {
                  const extraPass = await runWithTransientRetry({
                    fn: () => ytFn(fanItem.query, ytOpts, youtubeApiKey, signal),
                    maxRetries: 0,
                    baseDelayMs: 0,
                    signal,
                  });
                  for (const v of extraPass.value) {
                    recordQueryFanOutHit(ytCorroboration, v.id, fanItem.query, fanItem.angle);
                    if (!mergedById.has(v.id)) mergedById.set(v.id, v);
                  }
                  executionLog.push({
                    engineId: 'youtubeSearch',
                    runId: `${runId}_fan_${fanIdx}`,
                    status: extraPass.value.length > 0 ? 'complete' : 'empty',
                    queryOrTarget: `${fanItem.query} [${fanItem.angle}]`,
                    durationMs: Date.now() - fanStarted,
                    recordCount: extraPass.value.length,
                    fromCache: false,
                    executedAt: new Date().toISOString(),
                  });
                } catch (fanErr: unknown) {
                  const fanErrMsg = fanErr instanceof Error ? fanErr.message : String(fanErr);
                  warnings.push(
                    `YouTube Search fan-out (${fanItem.angle}) ناموفق بود: ${fanErrMsg}`,
                  );
                  executionLog.push({
                    engineId: 'youtubeSearch',
                    runId: `${runId}_fan_${fanIdx}`,
                    status: 'failed',
                    queryOrTarget: `${fanItem.query} [${fanItem.angle}]`,
                    durationMs: Date.now() - fanStarted,
                    recordCount: 0,
                    fromCache: false,
                    error: fanErrMsg,
                    executedAt: new Date().toISOString(),
                  });
                }
              }
              asyncResults.ytVideos = [...mergedById.values()];
            }
            const ytNoiseOnly = isAllOffTopicNoise(
              asyncResults.ytVideos.map((v) => ({
                title: v.title,
                channel: v.channel,
                durationSec: parseDurationLabelToSeconds(v.duration),
              })),
            );
            if (
              (asyncResults.ytVideos.length === 0 || ytNoiseOnly) &&
              enableRecovery &&
              !signal?.aborted
            ) {
              const tried = [...ytFinalQueriesTried, ...radarFinalQueriesTried];
              const recoveryQueries = [
                ...buildSmartEnglishFallbackQueries(params.topic, '', tried),
                ...buildRecoveryQueryVariants(params.topic, tried),
              ];
              const altQuery = recoveryQueries[0];
              if (altQuery) {
                ytFinalQueriesTried.add(altQuery.toLowerCase());
                try {
                  const recovered = await runWithTransientRetry({
                    fn: () => ytFn(altQuery, ytOpts, youtubeApiKey, signal),
                    maxRetries: 0,
                    baseDelayMs: 0,
                    signal,
                  });
                  if (recovered.value.length > 0) {
                    if (asyncResults.ytVideos.length === 0) {
                      asyncResults.ytVideos = recovered.value;
                    } else {
                      const seenIds = new Set(recovered.value.map((v) => v.id));
                      asyncResults.ytVideos = [
                        ...recovered.value,
                        ...asyncResults.ytVideos.filter((v) => !seenIds.has(v.id)),
                      ];
                    }
                    ytFinalQuery = altQuery;
                    warnings.push(
                      ytNoiseOnly
                        ? `نتایج اولیه YouTube Search هم‌موضوع نبود؛ با کوئری علمی جایگزین («${altQuery}») تقویت شد.`
                        : `YouTube Search با کوئری جایگزین خودکار («${altQuery}») بازیابی شد.`,
                    );
                  }
                } catch (recErr: unknown) {
                  const recMsg = recErr instanceof Error ? recErr.message : String(recErr);
                  warnings.push(
                    `بازیابی خودکار YouTube Search («${altQuery}») ناموفق بود: ${recMsg}`,
                  );
                }
              }
            }
            statuses.youtubeSearch = asyncResults.ytVideos.length > 0 ? 'complete' : 'empty';
            const ytFanFailedCount = executionLog.filter(
              (entry) =>
                entry.engineId === 'youtubeSearch' &&
                entry.runId.startsWith(`${runId}_fan_`) &&
                entry.status === 'failed',
            ).length;
            if (ytFanFailedCount > 0 && asyncResults.ytVideos.length > 0) {
              warnings.push(
                `YouTube Search به‌صورت جزئی کامل شد (${ytFanFailedCount} کوئری fan-out ناموفق بود).`,
              );
            }
          } catch (err: unknown) {
            asyncResults.ytError = err instanceof Error ? err.message : String(err);
            statuses.youtubeSearch = 'failed';
            warnings.push(`YouTube Search ناموفق بود: ${asyncResults.ytError}`);
          }
          executionLog.push({
            engineId: 'youtubeSearch',
            runId,
            status: statuses.youtubeSearch,
            queryOrTarget: ytFinalQuery,
            durationMs: Date.now() - started,
            recordCount: asyncResults.ytVideos.length,
            fromCache: false,
            error: asyncResults.ytError,
            executedAt: new Date().toISOString(),
          });
        })(),
      );
    }
  }

  // 2. Opportunity Radar (bounded transient retry + automatic recovery on empty or 100% off-topic homonym noise)
  if (shouldRun('opportunityRadar')) {
    if (!hasYtKey) {
      asyncResults.radarSkippedReason = 'YouTube Data API key is not configured.';
      statuses.opportunityRadar = 'skipped';
    } else if (!radarQueryCheck.query.trim()) {
      asyncResults.radarSkippedReason = 'Opportunity Radar query is empty.';
      statuses.opportunityRadar = 'skipped';
    } else {
      tasks.push(
        (async () => {
          const started = Date.now();
          const runId = makeRunId('rad');
          onProgress?.({
            engineId: 'opportunityRadar',
            status: 'running',
            messageFa: 'در حال اجرای Opportunity Radar...',
            completedCount: 1,
            totalCount: 4,
          });
          try {
            const firstPass = await runWithTransientRetry({
              fn: () => radarFn(radarQueryCheck.query, radarOpts, youtubeApiKey, signal),
              maxRetries,
              baseDelayMs: retryDelayMs,
              signal,
            });
            asyncResults.radarAnalysis = firstPass.value;
            asyncResults.radarRuns.push({
              query: radarQueryCheck.query,
              options: radarOpts,
              analysis: firstPass.value,
              fromCache: false,
              retrievedAt: new Date().toISOString(),
            });
            const firstCandidates = asyncResults.radarAnalysis?.candidates ?? [];
            for (const c of firstCandidates) {
              if (!c?.video?.id) continue;
              recordQueryFanOutHit(
                radarCorroboration,
                c.video.id,
                radarQueryCheck.query,
                'primary',
              );
            }
            // Optional AI-authored Query Fan-Out (verbatim only — ZERO offline query rewriting/generation)
            const radarFanOutItems = (plan.queryFanOut?.opportunityRadar ?? [])
              .map((item) => {
                const cleaned = cleanQueryAfterPersianStrip(item.query);
                if (cleaned.adjusted) {
                  warnings.push(
                    `کاراکترهای فارسی از زیرکوئری Radar (${item.angle}) پاک‌سازی شدند: «${cleaned.query}»`,
                  );
                }
                return { angle: item.angle, query: cleaned.query };
              })
              .filter(
                (item) =>
                  item.query.length > 0 && !radarFinalQueriesTried.has(item.query.toLowerCase()),
              )
              .slice(0, 2);
            if (radarFanOutItems.length > 0 && !signal?.aborted) {
              const candMap = new Map(
                (asyncResults.radarAnalysis?.candidates ?? []).map((c) => [c.video.id, c]),
              );
              let fanIdx = 0;
              for (const fanItem of radarFanOutItems) {
                if (signal?.aborted) break;
                fanIdx += 1;
                radarFinalQueriesTried.add(fanItem.query.toLowerCase());
                const fanStarted = Date.now();
                try {
                  const extraPass = await runWithTransientRetry({
                    fn: () => radarFn(fanItem.query, radarOpts, youtubeApiKey, signal),
                    maxRetries: 0,
                    baseDelayMs: 0,
                    signal,
                  });
                  const extraCandidates = extraPass.value?.candidates ?? [];
                  asyncResults.radarRuns.push({
                    query: fanItem.query,
                    options: radarOpts,
                    analysis: extraPass.value,
                    fromCache: false,
                    retrievedAt: new Date().toISOString(),
                  });
                  for (const c of extraCandidates) {
                    if (!c?.video?.id) continue;
                    recordQueryFanOutHit(
                      radarCorroboration,
                      c.video.id,
                      fanItem.query,
                      fanItem.angle,
                    );
                    const prevCand = candMap.get(c.video.id);
                    if (!prevCand || (c.momentumScore ?? -1) > (prevCand.momentumScore ?? -1)) {
                      candMap.set(c.video.id, c);
                    }
                  }
                  executionLog.push({
                    engineId: 'opportunityRadar',
                    runId: `${runId}_fan_${fanIdx}`,
                    status: extraCandidates.length > 0 ? 'complete' : 'empty',
                    queryOrTarget: `${fanItem.query} [${fanItem.angle}]`,
                    durationMs: Date.now() - fanStarted,
                    recordCount: extraCandidates.length,
                    fromCache: false,
                    executedAt: new Date().toISOString(),
                  });
                } catch (fanErr: unknown) {
                  const fanErrMsg = fanErr instanceof Error ? fanErr.message : String(fanErr);
                  warnings.push(
                    `Opportunity Radar fan-out (${fanItem.angle}) ناموفق بود: ${fanErrMsg}`,
                  );
                  executionLog.push({
                    engineId: 'opportunityRadar',
                    runId: `${runId}_fan_${fanIdx}`,
                    status: 'failed',
                    queryOrTarget: `${fanItem.query} [${fanItem.angle}]`,
                    durationMs: Date.now() - fanStarted,
                    recordCount: 0,
                    fromCache: false,
                    error: fanErrMsg,
                    executedAt: new Date().toISOString(),
                  });
                }
              }
              if (asyncResults.radarAnalysis) {
                asyncResults.radarAnalysis = {
                  ...asyncResults.radarAnalysis,
                  candidates: [...candMap.values()],
                };
              }
            }
            const safeRadarCandidates = asyncResults.radarAnalysis?.candidates ?? [];
            const radarNoiseOnly = isAllOffTopicNoise(
              safeRadarCandidates.map((c) => ({
                title: c.video.title,
                channel: c.video.channel,
                durationSec: c.durationSeconds ?? parseDurationLabelToSeconds(c.video.duration),
              })),
            );
            if (
              (safeRadarCandidates.length === 0 || radarNoiseOnly) &&
              enableRecovery &&
              !signal?.aborted
            ) {
              const tried = [...radarFinalQueriesTried, ...ytFinalQueriesTried];
              const recoveryQueries = [
                ...buildSmartEnglishFallbackQueries(params.topic, '', tried),
                ...buildRecoveryQueryVariants(params.topic, tried),
              ];
              const altQuery = recoveryQueries[0];
              if (altQuery) {
                radarFinalQueriesTried.add(altQuery.toLowerCase());
                try {
                  const recovered = await runWithTransientRetry({
                    fn: () => radarFn(altQuery, radarOpts, youtubeApiKey, signal),
                    maxRetries: 0,
                    baseDelayMs: 0,
                    signal,
                  });
                  if ((recovered.value?.candidates?.length ?? 0) > 0) {
                    asyncResults.radarRuns.push({
                      query: altQuery,
                      options: radarOpts,
                      analysis: recovered.value,
                      fromCache: false,
                      retrievedAt: new Date().toISOString(),
                    });
                    const prevCands = asyncResults.radarAnalysis?.candidates ?? [];
                    const mergedCandMap = new Map(
                      recovered.value.candidates.map((c) => [c.video.id, c]),
                    );
                    for (const c of prevCands) {
                      if (!mergedCandMap.has(c.video.id)) mergedCandMap.set(c.video.id, c);
                    }
                    asyncResults.radarAnalysis = {
                      ...recovered.value,
                      candidates: [...mergedCandMap.values()],
                    };
                    radarFinalQuery = altQuery;
                    warnings.push(
                      radarNoiseOnly
                        ? `نتایج اولیه Opportunity Radar نویز موضوعی داشت؛ با کوئری علمی («${altQuery}») تقویت شد.`
                        : `Opportunity Radar با کوئری جایگزین خودکار («${altQuery}») بازیابی شد.`,
                    );
                  }
                } catch (recErr: unknown) {
                  const recMsg = recErr instanceof Error ? recErr.message : String(recErr);
                  warnings.push(
                    `بازیابی خودکار Opportunity Radar («${altQuery}») ناموفق بود: ${recMsg}`,
                  );
                }
              }
            }
            const uniqueRadarIds = new Set<string>();
            for (const run of asyncResults.radarRuns) {
              for (const c of run.analysis?.candidates ?? []) {
                if (c?.video?.id) uniqueRadarIds.add(c.video.id);
              }
            }
            const count =
              uniqueRadarIds.size > 0
                ? uniqueRadarIds.size
                : (asyncResults.radarAnalysis?.candidates?.length ?? 0);
            statuses.opportunityRadar = count > 0 ? 'complete' : 'empty';
            const radarFanFailedCount = executionLog.filter(
              (entry) =>
                entry.engineId === 'opportunityRadar' &&
                entry.runId.startsWith(`${runId}_fan_`) &&
                entry.status === 'failed',
            ).length;
            if (radarFanFailedCount > 0 && count > 0) {
              warnings.push(
                `Opportunity Radar به‌صورت جزئی کامل شد (${radarFanFailedCount} کوئری fan-out ناموفق بود).`,
              );
            }
          } catch (err: unknown) {
            asyncResults.radarError = err instanceof Error ? err.message : String(err);
            statuses.opportunityRadar = 'failed';
            warnings.push(`Opportunity Radar ناموفق بود: ${asyncResults.radarError}`);
          }
          const finalUniqueRadarCount = (() => {
            const ids = new Set<string>();
            for (const run of asyncResults.radarRuns) {
              for (const c of run.analysis?.candidates ?? []) {
                if (c?.video?.id) ids.add(c.video.id);
              }
            }
            return ids.size > 0 ? ids.size : (asyncResults.radarAnalysis?.candidates?.length ?? 0);
          })();
          executionLog.push({
            engineId: 'opportunityRadar',
            runId,
            status: statuses.opportunityRadar,
            queryOrTarget: radarFinalQuery,
            durationMs: Date.now() - started,
            recordCount: finalUniqueRadarCount,
            fromCache: false,
            error: asyncResults.radarError,
            executedAt: new Date().toISOString(),
          });
        })(),
      );
    }
  }

  // 3. Python Scout (Android only — with automatic query recovery on empty results)
  if (shouldRun('pythonScout')) {
    if (!isAndroid) {
      asyncResults.pythonSkippedReason = 'Python Scout is only available on the Android build.';
      statuses.pythonScout = 'unavailable';
    } else if (!plan.pythonScout.enabled) {
      asyncResults.pythonSkippedReason = 'Python Scout is disabled in the execution plan.';
      statuses.pythonScout = 'skipped';
    } else if (!hasYtKey) {
      asyncResults.pythonSkippedReason = 'YouTube Data API key is not configured.';
      statuses.pythonScout = 'skipped';
    } else if (preserveAiQueries && !plan.pythonScout.topic.trim()) {
      asyncResults.pythonSkippedReason = 'Python Scout topic from AI plan is empty.';
      statuses.pythonScout = 'skipped';
    } else {
      tasks.push(
        (async () => {
          const started = Date.now();
          const runId = makeRunId('py');
          onProgress?.({
            engineId: 'pythonScout',
            status: 'running',
            messageFa: 'در حال اجرای Python Scout...',
            completedCount: 2,
            totalCount: 4,
          });
          const rawPyTopic = plan.pythonScout.topic.trim();
          const pyQuery = preserveAiQueries
            ? (() => {
                const cleaned = cleanQueryAfterPersianStrip(rawPyTopic);
                if (cleaned.adjusted) {
                  warnings.push(
                    cleaned.query
                      ? `کاراکترهای فارسی از موضوع Python Scout پاک‌سازی شدند: «${cleaned.query}»`
                      : 'موضوع Python Scout پس از پاک‌سازی کاراکترهای فارسی خالی شد و این موتور رد شد.',
                  );
                }
                return cleaned.query;
              })()
            : validateAndDisambiguateQuery({
                query: stripPersianForEnglishQuery(
                  rawPyTopic || params.topic,
                  topicProfile.englishTopicSeed || params.topic,
                ),
                topic: topicProfile.englishTopicSeed || params.topic,
              }).query;
          const pyTopicCheck = { query: pyQuery };
          pyFinalTopic = pyTopicCheck.query;
          if (!pyFinalTopic) {
            asyncResults.pythonSkippedReason = 'Python Scout topic is empty after sanitization.';
            statuses.pythonScout = 'skipped';
            executionLog.push({
              engineId: 'pythonScout',
              runId,
              status: 'skipped',
              queryOrTarget: rawPyTopic,
              durationMs: Date.now() - started,
              recordCount: 0,
              fromCache: false,
              executedAt: new Date().toISOString(),
            });
            return;
          }
          let releasePythonSlot: (() => void) | null = null;
          try {
            releasePythonSlot = await acquireSharedResourceSlot('python_scout', signal, (pos) => {
              if (pos !== null) {
                onProgress?.({
                  engineId: 'pythonScout',
                  status: 'running',
                  messageFa: `Python Scout در صف اجرای همزمان است (نوبت ${pos})...`,
                  completedCount: 2,
                  totalCount: 4,
                });
              } else {
                onProgress?.({
                  engineId: 'pythonScout',
                  status: 'running',
                  messageFa: 'در حال اجرای Python Scout...',
                  completedCount: 2,
                  totalCount: 4,
                });
              }
            });
            const pyPass = await runWithTransientRetry({
              fn: () =>
                pyFn(
                  pyTopicCheck.query,
                  {
                    maxResults: plan.pythonScout.maxResults,
                    since: plan.pythonScout.since,
                    length: plan.pythonScout.length,
                    sort: plan.pythonScout.sort,
                  },
                  youtubeApiKey,
                  signal,
                ),
              maxRetries,
              baseDelayMs: retryDelayMs,
              signal,
            });
            asyncResults.pythonResponse = pyPass.value;
            if (
              asyncResults.pythonResponse.rows.length === 0 &&
              enableRecovery &&
              !signal?.aborted
            ) {
              const pyRecovery = buildSmartEnglishFallbackQueries(params.topic, '', [
                pyTopicCheck.query,
              ])[0];
              if (pyRecovery) {
                const recoveredPy = await runWithTransientRetry({
                  fn: () =>
                    pyFn(
                      pyRecovery,
                      {
                        maxResults: plan.pythonScout.maxResults,
                        since: plan.pythonScout.since,
                        length: 'any',
                        sort: plan.pythonScout.sort,
                      },
                      youtubeApiKey,
                      signal,
                    ),
                  maxRetries: 0,
                  baseDelayMs: 0,
                  signal,
                });
                if (recoveredPy.value.rows.length > 0) {
                  asyncResults.pythonResponse = recoveredPy.value;
                  pyFinalTopic = pyRecovery;
                  warnings.push(
                    `Python Scout با موضوع جایگزین خودکار («${pyRecovery}») بازیابی شد.`,
                  );
                }
              }
            }
            statuses.pythonScout =
              asyncResults.pythonResponse.rows.length > 0 ? 'complete' : 'empty';
          } catch (err: unknown) {
            asyncResults.pythonError = err instanceof Error ? err.message : String(err);
            statuses.pythonScout = 'failed';
            warnings.push(`Python Scout ناموفق بود: ${asyncResults.pythonError}`);
          } finally {
            releasePythonSlot?.();
          }
          executionLog.push({
            engineId: 'pythonScout',
            runId,
            status: statuses.pythonScout,
            queryOrTarget: pyFinalTopic,
            durationMs: Date.now() - started,
            recordCount: asyncResults.pythonResponse?.rows.length ?? 0,
            fromCache: false,
            error: asyncResults.pythonError,
            executedAt: new Date().toISOString(),
          });
        })(),
      );
    }
  }

  await Promise.all(tasks);

  // 4. Channel Analyzer (runs only when channelAnalyzer is enabled for this run — BUG-10)
  let channelDiscovery: CoordinatorChannelDiscovery = {
    targets: [...(plan.channelAnalyzerTargets ?? [])],
    backupTargets: [],
  };

  if (shouldRun('channelAnalyzer')) {
    const existingChannelMap = new Map<string, unknown>();
    for (const ch of params.existingSnapshot?.channelAnalyzer.channels ?? []) {
      existingChannelMap.set(ch.channelId.trim().toLowerCase(), ch);
    }

    const desiredChannelCount =
      plan.channelAnalyzerMaxTargets !== undefined
        ? Math.max(1, Math.min(10, Math.round(plan.channelAnalyzerMaxTargets)))
        : Math.max(3, Math.min(10, plan.channelAnalyzerTargets.length));

    channelDiscovery = discoverTopChannelsFromLocalData({
      ytVideos: asyncResults.ytVideos,
      radarAnalysis: asyncResults.radarAnalysis,
      pythonResponse: asyncResults.pythonResponse,
      existingTargets: plan.channelAnalyzerTargets,
      existingSnapshot: params.existingSnapshot,
      topic: params.topic,
      maxTotal: desiredChannelCount,
      allowShorts:
        plan.youtubeSearch.duration === 'short' || plan.opportunityRadar.duration === 'short',
    });
    const hasNewFollowupTargets =
      existingChannelMap.size > 0 &&
      channelDiscovery.targets.some((t) => !existingChannelMap.has(t.trim().toLowerCase()));

    if (!hasYtKey) {
      asyncResults.channelSkippedReason = 'YouTube Data API key is not configured.';
      statuses.channelAnalyzer = 'skipped';
    } else if (channelDiscovery.targets.length === 0) {
      asyncResults.channelSkippedReason = 'No valid benchmark channels discovered for analysis.';
      statuses.channelAnalyzer = 'empty';
    } else {
      const started = Date.now();
      const runId = makeRunId('ch');
      onProgress?.({
        engineId: 'channelAnalyzer',
        status: 'running',
        messageFa: 'در حال تحلیل کانال‌های مرجع...',
        completedCount: 3,
        totalCount: 4,
      });
      const filteredTargets = hasNewFollowupTargets
        ? channelDiscovery.targets.filter((t) => !existingChannelMap.has(t.trim().toLowerCase()))
        : channelDiscovery.targets;
      const queue = [...filteredTargets];
      const backups = [...channelDiscovery.backupTargets];
      const desiredSuccessCount = queue.length;
      const attemptedTargets: string[] = [];
      let quotaStopped = false;
      while (queue.length > 0) {
        if (signal?.aborted) break;
        const target = queue.shift()!;
        attemptedTargets.push(target);
        try {
          const channelAuditOpts =
            plan.channelAnalyzerMaxVideosPerChannel !== undefined
              ? {
                  maxVideos: Math.max(
                    20,
                    Math.min(200, Math.round(plan.channelAnalyzerMaxVideosPerChannel)),
                  ),
                }
              : undefined;
          const chPass = await runWithTransientRetry({
            fn: () => chFn(target, youtubeApiKey, signal, channelAuditOpts),
            maxRetries,
            baseDelayMs: retryDelayMs,
            signal,
          });
          asyncResults.channelAnalyses.push(chPass.value);
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          asyncResults.channelErrors.push(`${target}: ${msg}`);
          warnings.push(`تحلیل کانال ${target} ناموفق بود: ${msg}`);
          if (isLikelyQuotaErrorMessage(msg)) {
            quotaStopped = true;
            break;
          }
          if (asyncResults.channelAnalyses.length < desiredSuccessCount && backups.length > 0) {
            const nextBackup = backups.shift()!;
            queue.push(nextBackup);
          }
        }
      }
      if (quotaStopped && backups.length > 0) {
        warnings.push('به دلیل محدودیت سهمیه API، جایگزینی خودکار کانال‌ها متوقف شد.');
      }
      if (asyncResults.channelAnalyses.length > 0) {
        statuses.channelAnalyzer = 'complete';
      } else if (asyncResults.channelErrors.length > 0) {
        statuses.channelAnalyzer = 'failed';
      } else {
        statuses.channelAnalyzer = 'empty';
      }
      executionLog.push({
        engineId: 'channelAnalyzer',
        runId,
        status: statuses.channelAnalyzer,
        queryOrTarget: attemptedTargets.join(', '),
        durationMs: Date.now() - started,
        recordCount: asyncResults.channelAnalyses.length,
        fromCache: false,
        error:
          asyncResults.channelErrors.length > 0
            ? asyncResults.channelErrors.join(' | ')
            : undefined,
        executedAt: new Date().toISOString(),
      });
    }
  }

  // Optional Video Intelligence enrichment (Brain-prioritized across YT, Radar & Python candidates)
  const videoIntelRecords: VideoIntelligenceRecord[] = [];
  const videoIntelErrors: string[] = [];
  if (plan.videoIntelEnabled && hasYtKey) {
    const existingIntelIds = new Set(
      (params.existingSnapshot?.videoIntelligence?.records ?? []).map((r) => r.videoId),
    );
    const scoredVideoCandidates = new Map<
      string,
      {
        videoId: string;
        title: string;
        channel: string;
        description: string;
        priority: number;
      }
    >();
    const upsertVideoCandidate = (
      videoId: string | null | undefined,
      meta: {
        title?: string;
        channel?: string;
        description?: string;
        durationSec?: number | null;
        viewsPerSub?: number | null;
        momentumScore?: number | null;
        engineBonus: number;
      },
    ) => {
      if (!videoId || existingIntelIds.has(videoId)) return;
      const sc = scoreCandidateCoherence(topicProfile, {
        title: meta.title,
        channel: meta.channel,
        description: meta.description,
        durationSec: meta.durationSec,
        viewsPerSub: meta.viewsPerSub,
        momentumScore: meta.momentumScore,
      });
      const shortsPenalty =
        typeof meta.durationSec === 'number' && meta.durationSec > 0 && meta.durationSec <= 182
          ? -25
          : 0;
      const priority =
        sc.score +
        meta.engineBonus +
        shortsPenalty +
        (typeof meta.momentumScore === 'number' ? Math.min(25, meta.momentumScore * 0.25) : 0);
      const prev = scoredVideoCandidates.get(videoId);
      if (prev) {
        prev.priority = Math.max(prev.priority, priority) + 25; // Cross-engine corroborated boost
        if (!prev.description && meta.description) prev.description = meta.description;
      } else {
        scoredVideoCandidates.set(videoId, {
          videoId,
          title: meta.title ?? videoId,
          channel: meta.channel ?? '',
          description: meta.description ?? '',
          priority,
        });
      }
    };

    for (const c of asyncResults.radarAnalysis?.candidates ?? []) {
      upsertVideoCandidate(c.video.id, {
        title: c.video.title,
        channel: c.video.channel,
        description: c.video.description,
        durationSec: c.durationSeconds ?? parseDurationLabelToSeconds(c.video.duration),
        viewsPerSub: c.viewsPerSub,
        momentumScore: c.momentumScore,
        engineBonus: 14,
      });
    }
    for (const row of asyncResults.pythonResponse?.rows ?? []) {
      const vid = extractVideoIdFromPythonRow(row);
      upsertVideoCandidate(vid, {
        title: typeof row.Title === 'string' ? row.Title : '',
        channel: typeof row.Creator === 'string' ? row.Creator : '',
        durationSec: typeof row['Duration s'] === 'number' ? row['Duration s'] : null,
        viewsPerSub: typeof row['Views/Sub'] === 'number' ? row['Views/Sub'] : null,
        momentumScore: typeof row['Momentum Score'] === 'number' ? row['Momentum Score'] : null,
        engineBonus: 16,
      });
    }
    for (const v of asyncResults.ytVideos) {
      upsertVideoCandidate(v.id, {
        title: v.title,
        channel: v.channel,
        description: v.description,
        durationSec: parseDurationLabelToSeconds(v.duration),
        engineBonus: 10,
      });
    }

    if (params.existingSnapshot) {
      for (const r of params.existingSnapshot.opportunityRadar.records ?? []) {
        upsertVideoCandidate(r.videoId, {
          title: r.title,
          channel: r.channel,
          durationSec: r.durationSeconds ?? null,
          viewsPerSub: r.viewsPerSub,
          momentumScore: r.momentumScore,
          engineBonus: 12,
        });
      }
      for (const row of params.existingSnapshot.pythonScout.records ?? []) {
        const vid = extractVideoIdFromPythonRow(row);
        upsertVideoCandidate(vid, {
          title: typeof row.Title === 'string' ? row.Title : '',
          channel: typeof row.Creator === 'string' ? row.Creator : '',
          durationSec: typeof row['Duration s'] === 'number' ? row['Duration s'] : null,
          viewsPerSub: typeof row['Views/Sub'] === 'number' ? row['Views/Sub'] : null,
          momentumScore: typeof row['Momentum Score'] === 'number' ? row['Momentum Score'] : null,
          engineBonus: 14,
        });
      }
      for (const r of params.existingSnapshot.youtubeSearch.records ?? []) {
        upsertVideoCandidate(r.videoId, {
          title: r.title,
          channel: r.channel,
          durationSec: parseDurationLabelToSeconds(r.duration),
          engineBonus: 8,
        });
      }
    }

    const prioritizedCandidates = [...scoredVideoCandidates.values()]
      .sort((a, b) => b.priority - a.priority)
      .slice(0, plan.videoIntelMaxVideos ?? 3);

    for (const cand of prioritizedCandidates) {
      const vid = cand.videoId;
      if (signal?.aborted) break;
      if (params.deps?.runVideoIntel) {
        try {
          videoIntelRecords.push(await params.deps.runVideoIntel(vid, signal));
        } catch (err: unknown) {
          videoIntelErrors.push(`${vid}: ${err instanceof Error ? err.message : String(err)}`);
        }
        continue;
      }
      try {
        const bundleRes = await runWithTransientRetry({
          fn: () =>
            fetchYouTubeTranscriptAndChapters(
              { id: vid, description: cand.description },
              { signal, apiKey: youtubeApiKey },
            ),
          maxRetries,
          baseDelayMs: retryDelayMs,
          signal,
        });
        const bundle = bundleRes.value;
        const hasCaptions = Boolean(bundle.excerpt?.trim() || bundle.openingHook?.trim());
        videoIntelRecords.push({
          videoId: vid,
          title: cand.title || vid,
          url: `https://www.youtube.com/watch?v=${vid}`,
          channel: cand.channel || '',
          description: cand.description || '',
          transcriptSource: hasCaptions ? 'captions' : 'unavailable',
          openingHook: hasCaptions ? bundle.openingHook.slice(0, 320) : null,
          transcriptExcerpt: hasCaptions ? bundle.excerpt.slice(0, 1200) : null,
          wordCount: bundle.wordCount ?? 0,
          chapters: (bundle.chapters ?? []).map((ch) => ({
            timestamp: ch.timestamp,
            title: ch.title,
          })),
          topComments: bundle.topComments ?? [],
          retrievedAt: new Date().toISOString(),
          fromCache: false,
        });
      } catch (err: unknown) {
        videoIntelErrors.push(`${vid}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    statuses.videoIntelligence =
      videoIntelRecords.length > 0 ? 'complete' : videoIntelErrors.length > 0 ? 'failed' : 'empty';
  }

  // Cooperative yield before heavy snapshot consolidation so active UI transitions stay responsive.
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

  // Build fresh snapshot (zero 30-record truncation for manual exports via maxRecordsOverride)
  const freshSnapshot = buildFourEngineSnapshot({
    collectedAt: new Date().toISOString(),
    youtubeQuery: ytFinalQuery,
    youtubeOptions: ytOpts,
    youtubeVideos: asyncResults.ytVideos,
    youtubeError: asyncResults.ytError,
    youtubeSkippedReason: asyncResults.ytSkippedReason,
    radarQuery: radarFinalQuery,
    radarOptions: radarOpts,
    radarAnalysis: asyncResults.radarAnalysis,
    ...(asyncResults.radarRuns.length > 0 ? { radarRuns: asyncResults.radarRuns } : {}),
    radarError: asyncResults.radarError,
    radarSkippedReason: asyncResults.radarSkippedReason,
    pythonTopic: pyFinalTopic,
    pythonOptions: {
      since: plan.pythonScout.since,
      length: plan.pythonScout.length,
      sort: plan.pythonScout.sort,
      maxResults: plan.pythonScout.maxResults,
    },
    pythonResponse: asyncResults.pythonResponse,
    pythonError: asyncResults.pythonError,
    pythonSkippedReason: asyncResults.pythonSkippedReason,
    channelTargets: channelDiscovery.targets,
    ...(plan.channelAnalyzerMaxTargets !== undefined ||
    plan.channelAnalyzerMaxVideosPerChannel !== undefined
      ? {
          channelOptions: {
            ...(plan.channelAnalyzerMaxTargets !== undefined
              ? { maxTargets: plan.channelAnalyzerMaxTargets }
              : {}),
            ...(plan.channelAnalyzerMaxVideosPerChannel !== undefined
              ? { maxVideosPerChannel: plan.channelAnalyzerMaxVideosPerChannel }
              : {}),
          },
        }
      : {}),
    channelAnalyses: asyncResults.channelAnalyses,
    channelErrors: asyncResults.channelErrors,
    channelSkippedReason: asyncResults.channelSkippedReason,
    videoIntelligence: videoIntelRecords,
    videoIntelligenceErrors: videoIntelErrors,
    maxRecordsOverride: 200,
  });

  // Annotate records with multi-angle AI query fan-out corroboration when present
  if (ytCorroboration.size > 0) {
    for (const rec of freshSnapshot.youtubeSearch.records) {
      const hit = ytCorroboration.get(rec.videoId);
      if (!hit) continue;
      if (hit.queries.size > 0) rec.seenInQueries = [...hit.queries];
      if (hit.angles.size > 0) rec.matchedQueryAngles = [...hit.angles];
    }
  }
  if (radarCorroboration.size > 0) {
    for (const rec of freshSnapshot.opportunityRadar.records) {
      const hit = radarCorroboration.get(rec.videoId);
      if (!hit) continue;
      if (hit.queries.size > 0) rec.seenInQueries = [...hit.queries];
      if (hit.angles.size > 0) rec.matchedQueryAngles = [...hit.angles];
    }
  }

  // Preserve previous engines when executing a subset retry, while recording provenance linkage
  const prev = params.existingSnapshot;
  const effectivePlanRequestId =
    params.planRequestId ?? plan.approvedRequestId ?? prev?.planRequestId;
  const effectivePlanFingerprint =
    params.planFingerprint ?? plan.approvedFingerprint ?? prev?.planFingerprint;
  const effectivePlanSource = plan.source;
  const mergedChannelAnalyzer = shouldRun('channelAnalyzer')
    ? (() => {
        const prevChs = prev?.channelAnalyzer.channels ?? [];
        const newChIds = new Set(freshSnapshot.channelAnalyzer.channels.map((c) => c.channelId));
        if (
          params.onlyEngines &&
          params.onlyEngines.includes('channelAnalyzer') &&
          prevChs.length > 0
        ) {
          const combined = [
            ...freshSnapshot.channelAnalyzer.channels,
            ...prevChs.filter((c) => !newChIds.has(c.channelId)),
          ].slice(0, 10);
          return {
            ...freshSnapshot.channelAnalyzer,
            channels: combined,
            includedCount: combined.length,
            totalAvailable: Math.max(freshSnapshot.channelAnalyzer.totalAvailable, combined.length),
          };
        }
        return freshSnapshot.channelAnalyzer;
      })()
    : (prev?.channelAnalyzer ?? freshSnapshot.channelAnalyzer);

  const mergedYoutubeSearch = shouldRun('youtubeSearch')
    ? (() => {
        if (params.onlyEngines && prev?.youtubeSearch.records.length) {
          const seen = new Set(freshSnapshot.youtubeSearch.records.map((r) => r.videoId));
          const combined = [
            ...freshSnapshot.youtubeSearch.records,
            ...prev.youtubeSearch.records.filter((r) => !seen.has(r.videoId)),
          ].slice(0, 200);
          return {
            ...freshSnapshot.youtubeSearch,
            records: combined,
            includedCount: combined.length,
            totalAvailable: Math.max(freshSnapshot.youtubeSearch.totalAvailable, combined.length),
            status: combined.length > 0 ? ('ok' as const) : freshSnapshot.youtubeSearch.status,
          };
        }
        return freshSnapshot.youtubeSearch;
      })()
    : (prev?.youtubeSearch ?? freshSnapshot.youtubeSearch);

  const mergedOpportunityRadar = shouldRun('opportunityRadar')
    ? (() => {
        if (params.onlyEngines && prev?.opportunityRadar.records.length) {
          const seen = new Set(freshSnapshot.opportunityRadar.records.map((r) => r.videoId));
          const combined = [
            ...freshSnapshot.opportunityRadar.records,
            ...prev.opportunityRadar.records.filter((r) => !seen.has(r.videoId)),
          ].slice(0, 200);
          return {
            ...freshSnapshot.opportunityRadar,
            records: combined,
            includedCount: combined.length,
            totalAvailable: Math.max(
              freshSnapshot.opportunityRadar.totalAvailable,
              combined.length,
            ),
            status: combined.length > 0 ? ('ok' as const) : freshSnapshot.opportunityRadar.status,
          };
        }
        return freshSnapshot.opportunityRadar;
      })()
    : (prev?.opportunityRadar ?? freshSnapshot.opportunityRadar);

  const mergedPythonScout = shouldRun('pythonScout')
    ? (() => {
        if (params.onlyEngines && prev?.pythonScout.records.length) {
          const seen = new Set(freshSnapshot.pythonScout.records.map(pythonRowKey));
          const combined = [
            ...freshSnapshot.pythonScout.records,
            ...prev.pythonScout.records.filter((r) => !seen.has(pythonRowKey(r))),
          ].slice(0, 200);
          return {
            ...freshSnapshot.pythonScout,
            records: combined,
            includedCount: combined.length,
            totalAvailable: Math.max(freshSnapshot.pythonScout.totalAvailable, combined.length),
            status: combined.length > 0 ? ('ok' as const) : freshSnapshot.pythonScout.status,
          };
        }
        return freshSnapshot.pythonScout;
      })()
    : (prev?.pythonScout ?? freshSnapshot.pythonScout);

  const mergedVideoIntelligence = (() => {
    const prevIntel = prev?.videoIntelligence;
    if (!params.onlyEngines || !prevIntel || prevIntel.records.length === 0) {
      return videoIntelRecords.length > 0
        ? freshSnapshot.videoIntelligence
        : (prevIntel ?? freshSnapshot.videoIntelligence);
    }
    const seenIds = new Set(freshSnapshot.videoIntelligence?.records.map((r) => r.videoId) ?? []);
    const combinedRecords = [
      ...(freshSnapshot.videoIntelligence?.records ?? []),
      ...prevIntel.records.filter((r) => !seenIds.has(r.videoId)),
    ].slice(0, 30);
    return {
      status: combinedRecords.length > 0 ? ('ok' as const) : prevIntel.status,
      records: combinedRecords,
      errors: Array.from(
        new Set([...(prevIntel.errors ?? []), ...(freshSnapshot.videoIntelligence?.errors ?? [])]),
      ),
    };
  })();

  const mergedSnapshot: FourEngineResearchSnapshot =
    prev && params.onlyEngines
      ? {
          collectedAt: freshSnapshot.collectedAt,
          freshness: freshSnapshot.freshness,
          ...(effectivePlanRequestId ? { planRequestId: effectivePlanRequestId } : {}),
          ...(effectivePlanFingerprint ? { planFingerprint: effectivePlanFingerprint } : {}),
          planSource: effectivePlanSource,
          youtubeSearch: mergedYoutubeSearch,
          opportunityRadar: mergedOpportunityRadar,
          pythonScout: mergedPythonScout,
          channelAnalyzer: mergedChannelAnalyzer,
          videoIntelligence: mergedVideoIntelligence,
        }
      : {
          ...freshSnapshot,
          ...(effectivePlanRequestId ? { planRequestId: effectivePlanRequestId } : {}),
          ...(effectivePlanFingerprint ? { planFingerprint: effectivePlanFingerprint } : {}),
          planSource: effectivePlanSource,
        };

  return {
    snapshot: mergedSnapshot,
    executionLog,
    warnings,
    channelExtractionNote: channelDiscovery.note,
    statuses,
  };
}

export function evaluateLocalCompletenessGate(params: {
  snapshot?: FourEngineResearchSnapshot;
  session?: ExternalResearchSession;
  currentFingerprint?: string;
  isAndroid?: boolean;
  hasYouTubeApiKey?: boolean;
  quotaLimited?: boolean;
  userOverride?: CompletenessOverrideInfo;
}): LocalCompletenessGateResult {
  const snap = params.snapshot;
  const session = params.session;
  const ytCount = snap?.youtubeSearch?.records?.length ?? 0;
  const radarCount = snap?.opportunityRadar?.records?.length ?? 0;
  const pyCount = snap?.pythonScout?.records?.length ?? 0;
  const chCount = snap?.channelAnalyzer?.channels?.length ?? 0;

  const isAndroid =
    params.isAndroid ??
    (snap?.pythonScout?.status === 'unavailable' ||
    (snap?.pythonScout?.skippedReason &&
      (snap.pythonScout.skippedReason.includes('فقط روی نسخه اندروید') ||
        /only available on.*android/i.test(snap.pythonScout.skippedReason)))
      ? false
      : snap?.pythonScout?.status === 'ok' ||
        snap?.pythonScout?.status === 'failed' ||
        snap?.pythonScout?.status === 'empty');

  const hasApiKey = params.hasYouTubeApiKey ?? true;
  const quotaLimited =
    Boolean(params.quotaLimited) ||
    [
      snap?.youtubeSearch?.error,
      snap?.opportunityRadar?.error,
      snap?.pythonScout?.error,
      ...(snap?.channelAnalyzer?.errors ?? []),
    ]
      .filter(Boolean)
      .some((msg) => isLikelyQuotaErrorMessage(String(msg)));

  const webSources = session?.externalSources ?? [];
  const uniqueDomains = countUniqueWebDomains(webSources);

  // Stage B coverage audit validation (when curation audit or coverage data is present)
  const curationAttempted = Boolean(
    session &&
    (session.workflowState === 'curation_response_validated' ||
      session.workflowState === 'ready_for_prompt' ||
      (session.audit?.acceptedVideos?.length ?? 0) > 0 ||
      (session.audit?.acceptedChannels?.length ?? 0) > 0 ||
      (session.audit?.rejectedItems?.length ?? 0) > 0 ||
      (session.audit?.engineCoverage && session.audit.engineCoverage.length > 0) ||
      (session.audit?.webFindings?.length ?? 0) > 0 ||
      (session.imports ?? []).some((rec) => rec.stage === 'curation' && rec.valid)),
  );
  const coverageList = session?.audit?.engineCoverage ?? [];
  const expectedCountsByEngine: Record<EngineId, number> = {
    youtubeSearch: ytCount,
    opportunityRadar: radarCount,
    pythonScout: pyCount,
    channelAnalyzer: chCount,
  };
  const allEngineIds: EngineId[] = [
    'youtubeSearch',
    'opportunityRadar',
    'pythonScout',
    'channelAnalyzer',
  ];
  let coverageValid = false;
  let coverageDetailFa = 'ممیزی Stage B هنوز انجام و وارد نشده است.';
  if (curationAttempted) {
    if (coverageList.length !== 4) {
      coverageValid = false;
      coverageDetailFa =
        coverageList.length < 4
          ? 'پوشش کامل ۴ موتور (engineCoverage) در پاسخ Stage B وجود ندارد.'
          : 'تعداد ردیف‌های engineCoverage بیش از ۴ موتور مجاز (تکراری) است.';
    } else {
      const mismatches: string[] = [];
      const seen = new Set<EngineId>();
      const rejectedItemsByEngine = new Map<EngineId, number>();
      for (const rej of session?.audit?.rejectedItems ?? []) {
        if (
          rej.tab === 'youtubeSearch' ||
          rej.tab === 'opportunityRadar' ||
          rej.tab === 'pythonScout' ||
          rej.tab === 'channelAnalyzer'
        ) {
          rejectedItemsByEngine.set(rej.tab, (rejectedItemsByEngine.get(rej.tab) ?? 0) + 1);
        }
      }
      for (const entry of coverageList) {
        if (seen.has(entry.engineId)) {
          mismatches.push(`${entry.engineId}: duplicate`);
          continue;
        }
        seen.add(entry.engineId);
        const expected = expectedCountsByEngine[entry.engineId];
        if (entry.receivedCount !== expected) {
          mismatches.push(`${entry.engineId}: expected ${expected}, got ${entry.receivedCount}`);
        }
        if (entry.relevantCount + entry.rejectedCount > entry.receivedCount) {
          mismatches.push(
            `${entry.engineId}: relevant(${entry.relevantCount})+rejected(${entry.rejectedCount}) > received(${entry.receivedCount})`,
          );
        } else if (
          session?.audit?.qualityPassed &&
          entry.relevantCount + entry.rejectedCount < entry.receivedCount
        ) {
          mismatches.push(
            `${entry.engineId}: unclassified=${entry.receivedCount - entry.relevantCount - entry.rejectedCount}`,
          );
        }
        const documentedRej = rejectedItemsByEngine.get(entry.engineId) ?? 0;
        if (entry.rejectedCount > documentedRej) {
          mismatches.push(
            `${entry.engineId}: undocumented_rejections=${entry.rejectedCount - documentedRej}`,
          );
        }
      }
      if ((session?.audit?.unaccountedRejectedCount ?? 0) > 0) {
        mismatches.push(`unaccounted_rejections=${session?.audit?.unaccountedRejectedCount}`);
      }
      for (const eid of allEngineIds) {
        if (!seen.has(eid)) mismatches.push(`${eid}: missing`);
      }
      coverageValid = mismatches.length === 0;
      coverageDetailFa = coverageValid
        ? 'تطابق کامل شمارش ۴ موتور با اسنپ‌شات تایید شد.'
        : `ناسازگاری پوشش Stage B: ${mismatches.slice(0, 3).join(' | ')}`;
    }
  }
  const unresolvedClaims = session?.audit?.unresolvedClaimRefsCount ?? 0;
  const curatedSelectedCount =
    (session?.audit?.acceptedVideos?.length ?? 0) + (session?.audit?.acceptedChannels?.length ?? 0);
  const qualityPassedFlag = Boolean(session?.audit?.qualityPassed);
  const refinementNeededFlag = Boolean(session?.audit?.refinementNeeded);
  const pendingRecuration = Boolean(session?.pendingRecuration);
  const fingerprintMismatch = Boolean(
    params.currentFingerprint &&
    session &&
    !fingerprintMatches(
      params.currentFingerprint,
      session.projectFingerprint,
      session.researchFingerprint,
    ),
  );
  const stage1Unapproved = Boolean(
    session &&
    params.currentFingerprint &&
    (session.plan?.source !== 'external_ai_validated' ||
      (session.plan?.approvedFingerprint &&
        !fingerprintMatches(
          params.currentFingerprint,
          session.plan.approvedFingerprint,
          session.plan.approvedResearchFingerprint ??
            (session.plan.approvedFingerprint.startsWith('fp_r1_')
              ? session.plan.approvedFingerprint
              : undefined),
        ))),
  );
  const maxChannelSample = Math.max(
    0,
    ...(snap?.channelAnalyzer?.channels?.map((c) => c.sampleSize) ?? [0]),
  );

  const pythonRequired = isAndroid && hasApiKey && !quotaLimited;
  const pythonDisabledIntentionally = isAndroid && session?.plan?.pythonScout?.enabled === false;
  const pythonPassed = isAndroid ? pyCount >= 1 : snap?.pythonScout?.status !== 'failed';
  const pythonSeverity: LocalCompletenessCheckItem['severity'] = pythonRequired
    ? pyCount === 0
      ? 'blocker'
      : pyCount < 3
        ? 'warning'
        : 'info'
    : isAndroid
      ? 'warning'
      : 'info';

  const checks: LocalCompletenessCheckItem[] = [
    ...(stage1Unapproved || fingerprintMismatch
      ? [
          {
            id: 'stage1_auth',
            labelFa: 'اعتبارسنجی مرحله ۱ (پلان AI)',
            passed: false,
            severity: 'blocker' as const,
            detailFa: fingerprintMismatch
              ? 'اثرانگشت پروژه تغییر کرده است؛ پاسخ مرحله ۱ و نتایج قبلی قدیمی هستند.'
              : 'پلان تأییدشده هوش مصنوعی خارجی (Stage 1) برای این نشست ثبت نشده است.',
          },
        ]
      : []),
    {
      id: 'local_youtube',
      labelFa: 'YouTube Search',
      passed: ytCount >= 5,
      severity: ytCount === 0 ? 'blocker' : 'warning',
      detailFa: `${ytCount} رکورد جمع‌آوری شد.`,
    },
    {
      id: 'local_radar',
      labelFa: 'Opportunity Radar',
      passed: radarCount >= 3,
      severity: radarCount === 0 ? 'blocker' : 'warning',
      detailFa: `${radarCount} ویدئوی رادار ثبت شد.`,
    },
    {
      id: 'local_python',
      labelFa: 'Python Scout',
      passed: pythonPassed,
      severity: pythonSeverity,
      detailFa: !isAndroid
        ? 'ناموجود روی پلتفرم وب (فقط روی اندروید فعال است).'
        : pyCount >= 3
          ? `${pyCount} ردیف از موتور اندروید ثبت شد.`
          : pyCount > 0
            ? `${pyCount} ردیف از موتور اندروید ثبت شد (حداقل ۳ ردیف توصیه می‌شود).`
            : pythonDisabledIntentionally
              ? 'در اندروید غیرفعال شده است (اجرای Python Scout توصیه می‌شود).'
              : snap?.pythonScout?.error
                ? `اجرا ناموفق بود: ${snap.pythonScout.error}`
                : 'هیچ ردیفی از موتور اندروید ثبت نشده است.',
    },
    {
      id: 'local_channels',
      labelFa: 'Channel Analyzer',
      passed: chCount >= 1,
      severity: chCount === 0 ? 'blocker' : maxChannelSample < 10 ? 'warning' : 'info',
      detailFa:
        chCount > 0
          ? `${chCount} کانال تحلیل شد (بیشترین نمونه آپلود: ${maxChannelSample}${maxChannelSample < 10 ? ' — نمونه ضعیف، <۱۰ آپلود' : ''}).`
          : 'هیچ کانالی تحلیل نشده است (اجرای Channel Analyzer الزامی است).',
    },
    {
      id: 'external_sources',
      labelFa: 'منابع وب هوش مصنوعی خارجی',
      passed: uniqueDomains >= 2,
      severity: 'warning',
      detailFa: `${uniqueDomains} دامنه یکتا (ارزیابی اعتبار علمی بر عهده هوش مصنوعی خارجی است؛ برچسب: ai_reported_unverified).`,
    },
    ...(curationAttempted
      ? [
          {
            id: 'stage_b_coverage',
            labelFa: 'تطابق ممیزی Stage B',
            passed: coverageValid && unresolvedClaims === 0,
            severity: 'blocker' as const,
            detailFa:
              unresolvedClaims > 0
                ? `${coverageDetailFa} | ${unresolvedClaims} ارجاع تاییدنشده در ادعاها.`
                : coverageDetailFa,
          },
          {
            id: 'stage_b_useful_selection',
            labelFa: 'گزینش واقعی و تأیید کیفیت Stage B',
            passed: curatedSelectedCount > 0 && qualityPassedFlag && !refinementNeededFlag,
            severity: 'blocker' as const,
            detailFa:
              curatedSelectedCount === 0
                ? 'هیچ ویدئو یا کانال مفیدی در Stage B انتخاب نشده است.'
                : !qualityPassedFlag || refinementNeededFlag
                  ? `ممیزی Stage B هنوز نهایی نیست (qualityPassed=${String(qualityPassedFlag)}, refinementNeeded=${String(refinementNeededFlag)}).`
                  : `${curatedSelectedCount} رکورد معتبر انتخاب و کیفیت ممیزی تأیید شد.`,
          },
          ...(pendingRecuration
            ? [
                {
                  id: 'stage_b_pending_recuration',
                  labelFa: 'بازممیزی Stage B روی داده‌های جدید',
                  passed: false,
                  severity: 'blocker' as const,
                  detailFa:
                    session?.pendingRecurationReasonFa ??
                    'داده‌های جدید موتورهای محلی پس از آخرین ممیزی دریافت شده‌اند؛ بسته Stage B را دوباره Export و Import کنید.',
                },
              ]
            : []),
        ]
      : []),
  ];

  const structuredGaps: StructuredResearchGap[] = [];
  if (stage1Unapproved || fingerprintMismatch) {
    structuredGaps.push({
      gapId: 'gap_stage1_authorization',
      severity: 'blocker',
      category: 'curation',
      detail: fingerprintMismatch
        ? 'Project fingerprint changed after Stage 1; export and import a fresh Stage-A discovery response.'
        : 'Missing validated external AI Stage-A discovery plan authorization.',
      detailFa: fingerprintMismatch
        ? 'تنظیمات یا موضوع پروژه پس از مرحله ۱ تغییر کرده است.'
        : 'پاسخ معتبر مرحله ۱ هنوز Import نشده است.',
    });
  }
  if (ytCount < 5) {
    structuredGaps.push({
      gapId: 'gap_youtube_search',
      severity: ytCount === 0 ? 'blocker' : 'warning',
      category: 'engine',
      targetEngine: 'youtubeSearch',
      detail:
        ytCount === 0
          ? 'No YouTube Search benchmark records collected.'
          : `Only ${ytCount} YouTube Search records collected (recommend >= 5).`,
      detailFa:
        ytCount === 0
          ? 'هیچ رکوردی از YouTube Search جمع‌آوری نشده است.'
          : `فقط ${ytCount} رکورد از YouTube Search جمع‌آوری شد (حداقل ۵ پیشنهاد می‌شود).`,
    });
  }
  if (radarCount < 3) {
    structuredGaps.push({
      gapId: 'gap_opportunity_radar',
      severity: radarCount === 0 ? 'blocker' : 'warning',
      category: 'engine',
      targetEngine: 'opportunityRadar',
      detail:
        radarCount === 0
          ? 'No Opportunity Radar breakout records collected.'
          : `Only ${radarCount} Opportunity Radar candidates collected (recommend >= 3).`,
      detailFa:
        radarCount === 0
          ? 'هیچ ویدئویی از Opportunity Radar جمع‌آوری نشده است.'
          : `فقط ${radarCount} ویدئو از Opportunity Radar جمع‌آوری شد.`,
    });
  }
  if (isAndroid && pyCount === 0) {
    structuredGaps.push({
      gapId: 'gap_python_android',
      severity: quotaLimited ? 'warning' : 'blocker',
      category: 'python',
      targetEngine: 'pythonScout',
      detail:
        'Python Scout has 0 rows on Android; all 4 engines must run unless YouTube quota is exhausted or user documents an override.',
      detailFa:
        'روی اندروید موتور Python Scout صفر ردیف دارد؛ تکمیل هر ۴ موتور برای تایید الزامی است.',
    });
  }
  if (isAndroid && pyCount > 0 && pyCount < 3) {
    structuredGaps.push({
      gapId: 'gap_python_thin_sample',
      severity: 'warning',
      category: 'python',
      targetEngine: 'pythonScout',
      detail: `Python Scout returned only ${pyCount} row(s) on Android (recommend >= 3).`,
      detailFa: `Python Scout فقط ${pyCount} ردیف برگرداند (حداقل ۳ ردیف توصیه می‌شود).`,
    });
  }
  if (chCount === 0) {
    structuredGaps.push({
      gapId: 'gap_channel_analyzer',
      severity: 'blocker',
      category: 'channels',
      targetEngine: 'channelAnalyzer',
      detail:
        'No benchmark channels analyzed by Channel Analyzer yet (need >= 1 real channel audit).',
      detailFa: 'هنوز هیچ کانالی با Channel Analyzer تحلیل نشده است.',
    });
  } else if (maxChannelSample < 10) {
    structuredGaps.push({
      gapId: 'gap_channel_small_sample',
      severity: 'warning',
      category: 'channels',
      targetEngine: 'channelAnalyzer',
      detail: `Channel Analyzer max analyzed sample is ${maxChannelSample} uploads (< 10 is too weak for strong DNA baseline).`,
      detailFa: `نمونه تحلیل کانال فقط ${maxChannelSample} آپلود است (کمتر از ۱۰ آپلود برای پایه قوی کافی نیست).`,
    });
  }
  if (uniqueDomains < 2) {
    structuredGaps.push({
      gapId: 'gap_primary_web_sources',
      severity: 'warning',
      category: 'web',
      targetEngine: 'externalWeb',
      detail:
        'Need at least 2 distinct external web domains (External AI evaluates primary/peer-reviewed source credibility).',
      detailFa: 'به حداقل ۲ دامنه وب یکتا نیاز است (اعتبار علمی منابع را هوش مصنوعی خارجی می‌سنجد).',
    });
  }
  if (curationAttempted && !coverageValid) {
    structuredGaps.push({
      gapId: 'gap_curation_coverage',
      severity: 'blocker',
      category: 'curation',
      detail:
        'Stage B engineCoverage missing, duplicated, or does not reconcile with snapshot engine counts.',
      detailFa: 'گزارش پوشش ۴ موتور در Stage B ناقص، تکراری یا با تعداد رکوردها ناسازگار است.',
    });
  }
  if (curationAttempted && curatedSelectedCount === 0) {
    structuredGaps.push({
      gapId: 'gap_curation_empty_selection',
      severity: 'blocker',
      category: 'curation',
      detail: 'Stage B selected zero useful video or channel records from the snapshot.',
      detailFa: 'هیچ ویدئو یا کانال مفیدی در Stage B انتخاب نشده است.',
    });
  }
  if (curationAttempted && (!qualityPassedFlag || refinementNeededFlag)) {
    structuredGaps.push({
      gapId: 'gap_curation_not_passed',
      severity: 'blocker',
      category: 'curation',
      detail: `Stage B audit did not pass (qualityPassed=${String(qualityPassedFlag)}, refinementNeeded=${String(refinementNeededFlag)}).`,
      detailFa: 'ممیزی Stage B هنوز تأیید نهایی نشده یا نیازمند تکمیل (Follow-up) است.',
    });
  }
  if (pendingRecuration) {
    structuredGaps.push({
      gapId: 'gap_pending_recuration',
      severity: 'blocker',
      category: 'curation',
      detail:
        'New local engine snapshot data was collected after Stage B curation; re-run Stage B curation.',
      detailFa:
        session?.pendingRecurationReasonFa ??
        'پس از آخرین ممیزی، داده‌های جدیدی وارد Snapshot شده است و بازممیزی Stage B الزامی است.',
    });
  }
  if (unresolvedClaims > 0) {
    structuredGaps.push({
      gapId: 'gap_unresolved_claim_refs',
      severity: 'blocker',
      category: 'evidence',
      detail: `${unresolvedClaims} factClaim reference(s) do not resolve to snapshot IDs or imported web URLs.`,
      detailFa: `${unresolvedClaims} ارجاع در جدول ادعاها با شناسه/لینک واقعی تطابق ندارد.`,
    });
  }

  const gaps = structuredGaps.map((g) => g.detail);

  const hasBlocker = checks.some((c) => !c.passed && c.severity === 'blocker');
  const warningsFailed = checks.filter((c) => !c.passed && c.severity === 'warning').length;
  const activeEnginesWithData =
    (ytCount > 0 ? 1 : 0) +
    (radarCount > 0 ? 1 : 0) +
    (pyCount > 0 ? 1 : 0) +
    (chCount > 0 ? 1 : 0);

  // Override is strictly limited to quota/platform exceptions — NEVER bypasses auth, invalid coverage, empty curation, failed Stage B audit, pendingRecuration, or unresolved refs (BUG-15, BUG-16)
  const nonOverridableBlocker =
    !hasApiKey ||
    stage1Unapproved ||
    fingerprintMismatch ||
    pendingRecuration ||
    (curationAttempted &&
      (!coverageValid ||
        unresolvedClaims > 0 ||
        curatedSelectedCount === 0 ||
        !qualityPassedFlag ||
        refinementNeededFlag));

  const effectiveOverride = params.userOverride ?? session?.completenessOverride;
  const hasValidOverride = Boolean(
    !nonOverridableBlocker &&
    effectiveOverride?.enabled &&
    effectiveOverride.reason.trim().length >= 8,
  );

  let status: LocalCompletenessGateResult['status'];
  let summaryFa: string;
  if (!hasApiKey) {
    status = 'incomplete';
    summaryFa = 'کلید YouTube Data API تنظیم نشده است؛ اجرای موتورهای محلی ممکن نیست.';
  } else if (stage1Unapproved || fingerprintMismatch) {
    status = 'incomplete';
    summaryFa = fingerprintMismatch
      ? 'تنظیمات پروژه تغییر کرده است؛ برای ادامه، یک بسته مرحله ۱ جدید بسازید و پاسخ را Import کنید.'
      : 'ابتدا پاسخ معتبر مرحله ۱ را از هوش مصنوعی دریافت و Import کنید.';
  } else if (pendingRecuration) {
    status = 'incomplete';
    summaryFa =
      session?.pendingRecurationReasonFa ??
      'داده‌های جدید موتورهای پیگیری به Snapshot اضافه شده‌اند؛ پیش از Stage 4 و پرامپت نهایی، بسته Stage B را دوباره Import کنید.';
  } else if (ytCount === 0 && radarCount === 0 && chCount === 0 && pyCount === 0) {
    status = quotaLimited ? 'quota_limited' : 'incomplete';
    summaryFa = quotaLimited
      ? 'سهمیه YouTube Data API به پایان رسیده است؛ برای عبور، دلیل Override را ثبت کنید یا بعداً ادامه دهید.'
      : 'داده‌های محلی هنوز کافی نیست؛ ابتدا موتورهای محلی را اجرا کنید.';
  } else if (
    curationAttempted &&
    (!coverageValid || unresolvedClaims > 0 || curatedSelectedCount === 0)
  ) {
    status = 'incomplete';
    summaryFa =
      unresolvedClaims > 0
        ? `ممیزی Stage B دارای ${unresolvedClaims} ارجاع نامعتبر/حل‌نشده است؛ تا رفع این خطا پرامپت نهایی آماده نمی‌شود.`
        : !coverageValid
          ? `پرامپت نهایی مسدود شد (${coverageDetailFa})`
          : 'هیچ رکورد مفیدی در Stage B انتخاب نشده است؛ یک ممیزی دقیق‌تر یا Follow-up انجام دهید.';
  } else if (curationAttempted && (!qualityPassedFlag || refinementNeededFlag)) {
    status = 'incomplete';
    summaryFa =
      'ممیزی Stage B هنوز qualityPassed=true ندارد یا نیازمند تکمیل (refinementNeeded=true) است.';
  } else if (
    !hasBlocker &&
    warningsFailed === 0 &&
    ytCount >= 5 &&
    radarCount >= 3 &&
    chCount >= 1 &&
    (!isAndroid || pyCount >= 1) &&
    uniqueDomains >= 2 &&
    curationAttempted &&
    coverageValid &&
    unresolvedClaims === 0
  ) {
    status = 'complete';
    summaryFa = isAndroid
      ? 'هر ۴ موتور محلی و منابع علمی وب با ممیزی کامل آماده تولید پرامپت نهایی هستند.'
      : 'هر ۳ موتور قابل‌دسترس وب و منابع علمی وب با ممیزی کامل آماده تولید پرامپت نهایی هستند.';
  } else if (!curationAttempted && !hasBlocker && activeEnginesWithData >= 2) {
    status = 'incomplete';
    summaryFa =
      'موتورهای محلی اجرا شده‌اند، اما ممیزی Stage B توسط هوش مصنوعی خارجی هنوز انجام و وارد نشده است.';
  } else if (quotaLimited && activeEnginesWithData >= 2) {
    status = 'quota_limited';
    summaryFa =
      'به دلیل محدودیت سهمیه YouTube API برخی موتورها متوقف شدند؛ در صورت نیاز با دلیل مشخص Override کنید.';
  } else {
    status = activeEnginesWithData <= 1 || hasBlocker ? 'incomplete' : 'partially_sufficient';
    summaryFa =
      isAndroid && pyCount === 0
        ? 'نتیجه ۲ یا ۳ موتوره روی اندروید کامل محسوب نمی‌شود؛ Python Scout و Channel Analyzer را اجرا یا دلیل Override ثبت کنید.'
        : chCount === 0
          ? 'تحلیل کانال مرجع (Channel Analyzer) و منابع وب هنوز ناقص است؛ پکیج تکمیلی یا Retry موتور ناقص را اجرا کنید.'
          : 'بخشی از داده‌ها آماده است؛ اجرای پکیج تکمیلی (Follow-up) یا Retry موتورهای ناقص توصیه می‌شود.';
  }

  const naturalSufficiencyMet = status === 'complete';
  const sufficiencyMet = naturalSufficiencyMet || hasValidOverride;
  if (!naturalSufficiencyMet && hasValidOverride && effectiveOverride) {
    summaryFa = `${summaryFa} [عبور دستی کاربر با دلیل: ${effectiveOverride.reason.trim()}]`;
  }

  return {
    status,
    sufficiencyMet,
    ...(hasValidOverride && effectiveOverride
      ? { overridden: true, overrideReason: effectiveOverride.reason.trim() }
      : {}),
    summaryFa,
    checks,
    gaps,
    structuredGaps,
  };
}

export function classifyOutcomeForEngine(params: {
  status: EngineExecutionStatus;
  count: number;
  error?: string;
}): DetailedEngineOutcome {
  if (params.status === 'unavailable') return 'unavailable';
  if (params.status === 'skipped') return 'skipped';
  if (params.status === 'failed') {
    const err = (params.error ?? '').toLowerCase();
    if (err.includes('quota')) return 'quota_limited';
    if (err.includes('timeout') || err.includes('network') || err.includes('429')) {
      return 'failed_transient';
    }
    return 'failed_permanent';
  }
  if (params.count > 0) return 'success_with_data';
  return 'success_empty';
}
