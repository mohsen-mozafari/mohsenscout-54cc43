import {
  createChannelFetchJson,
  loadChannelAnalysis,
  type ChannelAnalysis,
} from './channel-analysis';
import { buildFourEngineSnapshot } from './four-engine-research';
import { analyzeOpportunityVideos, type OpportunityAnalysis } from './opportunity';
import type { AndroidPythonScoutResponse } from './python-scout';
import {
  assessExternalWebSourceQuality,
  buildRecoveryQueryVariants,
  countUniqueWebDomains,
  extractChannelTargetFromPythonRow,
  validateAndDisambiguateQuery,
} from './research-quality-helpers';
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

export interface CoordinatorChannelDiscovery {
  targets: string[];
  note?: string;
}

export function discoverTopChannelsFromLocalData(params: {
  ytVideos: readonly Video[];
  radarAnalysis: OpportunityAnalysis | null;
  pythonResponse: AndroidPythonScoutResponse | null;
  existingTargets: readonly string[];
  maxTotal?: number;
}): CoordinatorChannelDiscovery {
  const maxTotal = Math.max(1, Math.min(8, params.maxTotal ?? 3));
  const seen = new Set<string>();
  const targets: string[] = [];

  const pushTarget = (raw?: string | null) => {
    if (!raw) return;
    const trimmed = raw.trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (seen.has(key) || targets.length >= maxTotal) return;
    seen.add(key);
    targets.push(trimmed);
  };

  for (const t of params.existingTargets) pushTarget(t);

  if (params.radarAnalysis) {
    for (const c of params.radarAnalysis.candidates) {
      pushTarget(c.video.channelId);
    }
  }
  if (params.pythonResponse) {
    for (const row of params.pythonResponse.rows) {
      const extracted = extractChannelTargetFromPythonRow(row);
      pushTarget(extracted?.target);
    }
  }
  for (const v of params.ytVideos) {
    pushTarget(v.channelId);
  }

  return {
    targets,
    note:
      targets.length > params.existingTargets.length
        ? `${targets.length - params.existingTargets.length} reference channel(s) auto-selected from local engine results.`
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
  ) => Promise<ChannelAnalysis>;
  runVideoIntel?: (videoId: string, signal?: AbortSignal) => Promise<VideoIntelligenceRecord>;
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

async function defaultRunYouTubeSearch(
  query: string,
  opts: Options,
  apiKey: string,
  signal?: AbortSignal,
): Promise<Video[]> {
  const page = await searchVideos(query, opts, apiKey, undefined, signal);
  return page.items;
}

async function defaultRunRadarSearch(
  query: string,
  opts: Options,
  apiKey: string,
  signal?: AbortSignal,
): Promise<OpportunityAnalysis> {
  const page = await searchVideos(query, opts, apiKey, undefined, signal);
  const channelIds = Array.from(
    new Set(page.items.map((v) => v.channelId).filter((id): id is string => Boolean(id))),
  );
  let subscriberCounts: Record<string, number> = {};
  if (channelIds.length > 0) {
    try {
      subscriberCounts = await fetchChannelSubscribers(channelIds, apiKey, signal);
    } catch {
      subscriberCounts = {};
    }
  }
  return analyzeOpportunityVideos(page.items, Date.now(), { subscriberCounts });
}

async function defaultRunChannelAudit(
  target: string,
  apiKey: string,
  signal?: AbortSignal,
): Promise<ChannelAnalysis> {
  const fetchJson = createChannelFetchJson(() => undefined);
  return loadChannelAnalysis(target, apiKey, fetchJson, undefined, signal);
}

export async function runFourLocalEnginesFromPlan(params: {
  topic: string;
  plan: EngineExecutionPlan;
  youtubeApiKey: string;
  isAndroid: boolean;
  existingSnapshot?: FourEngineResearchSnapshot;
  onlyEngines?: EngineId[];
  deps?: LocalCoordinatorDeps;
  signal?: AbortSignal;
  maxTransientRetries?: number;
  retryDelayMs?: number;
  enableEmptyQueryRecovery?: boolean;
  onProgress?: (progress: ResearchEngineProgress) => void;
}): Promise<RunLocalEnginesResult> {
  const { plan, youtubeApiKey, isAndroid, signal, onProgress } = params;
  const maxRetries = Math.max(0, Math.min(4, params.maxTransientRetries ?? 2));
  const retryDelayMs = Math.max(0, Math.min(1500, params.retryDelayMs ?? 150));
  const enableRecovery = params.enableEmptyQueryRecovery !== false;
  const hasYtKey = Boolean(youtubeApiKey.trim());
  const shouldRun = (id: EngineId) => !params.onlyEngines || params.onlyEngines.includes(id);

  const ytFn = params.deps?.runYouTubeSearch ?? defaultRunYouTubeSearch;
  const radarFn = params.deps?.runRadarSearch ?? defaultRunRadarSearch;
  const pyFn =
    params.deps?.runPythonScout ??
    (async (t, o, k, s) => {
      const { runAndroidPythonScout } = await import('./python-scout');
      return runAndroidPythonScout(t, k, { ...o, signal: s });
    });
  const chFn = params.deps?.runChannelAudit ?? defaultRunChannelAudit;

  const warnings: string[] = [];
  const executionLog: EngineExecutionLogEntry[] = [];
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
    pythonResponse: null,
    channelAnalyses: [],
    channelErrors: [],
  };

  const ytQueryCheck = validateAndDisambiguateQuery({
    query: plan.youtubeSearch.query,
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

  const radarQueryCheck = validateAndDisambiguateQuery({
    query: plan.opportunityRadar.query,
    topic: params.topic,
    days: plan.opportunityRadar.days,
  });
  const radarOpts: Options = {
    order: plan.opportunityRadar.order,
    duration: plan.opportunityRadar.duration,
    days: Math.max(1, plan.opportunityRadar.days),
    count: Math.max(5, Math.min(50, plan.opportunityRadar.count)),
    language: plan.opportunityRadar.language || 'en',
    regionCode: plan.opportunityRadar.region || '',
  };

  const tasks: Array<Promise<void>> = [];

  let ytFinalQuery = ytQueryCheck.query;
  let radarFinalQuery = radarQueryCheck.query;

  // 1. YouTube Search (bounded transient retry + automatic recovery query on empty result)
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
            if (asyncResults.ytVideos.length === 0 && enableRecovery && !signal?.aborted) {
              const recoveryQueries = buildRecoveryQueryVariants(params.topic, [
                ytQueryCheck.query,
              ]);
              const altQuery = recoveryQueries[0];
              if (altQuery) {
                const recovered = await runWithTransientRetry({
                  fn: () => ytFn(altQuery, ytOpts, youtubeApiKey, signal),
                  maxRetries: 0,
                  baseDelayMs: 0,
                  signal,
                });
                if (recovered.value.length > 0) {
                  asyncResults.ytVideos = recovered.value;
                  ytFinalQuery = altQuery;
                  warnings.push(
                    `YouTube Search با کوئری جایگزین خودکار («${altQuery}») بازیابی شد.`,
                  );
                }
              }
            }
            statuses.youtubeSearch = asyncResults.ytVideos.length > 0 ? 'complete' : 'empty';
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

  // 2. Opportunity Radar (bounded transient retry + automatic recovery query on empty result)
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
            if (
              asyncResults.radarAnalysis.candidates.length === 0 &&
              enableRecovery &&
              !signal?.aborted
            ) {
              const recoveryQueries = buildRecoveryQueryVariants(params.topic, [
                radarQueryCheck.query,
                ytFinalQuery,
              ]);
              const altQuery = recoveryQueries[0];
              if (altQuery) {
                const recovered = await runWithTransientRetry({
                  fn: () => radarFn(altQuery, radarOpts, youtubeApiKey, signal),
                  maxRetries: 0,
                  baseDelayMs: 0,
                  signal,
                });
                if (recovered.value.candidates.length > 0) {
                  asyncResults.radarAnalysis = recovered.value;
                  radarFinalQuery = altQuery;
                  warnings.push(
                    `Opportunity Radar با کوئری جایگزین خودکار («${altQuery}») بازیابی شد.`,
                  );
                }
              }
            }
            const count = asyncResults.radarAnalysis.candidates.length;
            statuses.opportunityRadar = count > 0 ? 'complete' : 'empty';
          } catch (err: unknown) {
            asyncResults.radarError = err instanceof Error ? err.message : String(err);
            statuses.opportunityRadar = 'failed';
            warnings.push(`Opportunity Radar ناموفق بود: ${asyncResults.radarError}`);
          }
          executionLog.push({
            engineId: 'opportunityRadar',
            runId,
            status: statuses.opportunityRadar,
            queryOrTarget: radarFinalQuery,
            durationMs: Date.now() - started,
            recordCount: asyncResults.radarAnalysis?.candidates.length ?? 0,
            fromCache: false,
            error: asyncResults.radarError,
            executedAt: new Date().toISOString(),
          });
        })(),
      );
    }
  }

  // 3. Python Scout (Android only)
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
          try {
            const pyPass = await runWithTransientRetry({
              fn: () =>
                pyFn(
                  plan.pythonScout.topic || params.topic,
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
            statuses.pythonScout =
              asyncResults.pythonResponse.rows.length > 0 ? 'complete' : 'empty';
          } catch (err: unknown) {
            asyncResults.pythonError = err instanceof Error ? err.message : String(err);
            statuses.pythonScout = 'failed';
            warnings.push(`Python Scout ناموفق بود: ${asyncResults.pythonError}`);
          }
          executionLog.push({
            engineId: 'pythonScout',
            runId,
            status: statuses.pythonScout,
            queryOrTarget: plan.pythonScout.topic || params.topic,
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

  // 4. Channel Analyzer (runs after first 3 so auto-discovery can enrich targets)
  const channelDiscovery = discoverTopChannelsFromLocalData({
    ytVideos: asyncResults.ytVideos,
    radarAnalysis: asyncResults.radarAnalysis,
    pythonResponse: asyncResults.pythonResponse,
    existingTargets: plan.channelAnalyzerTargets,
    maxTotal: Math.max(3, Math.min(5, plan.channelAnalyzerTargets.length)),
  });

  if (shouldRun('channelAnalyzer')) {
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
      for (const target of channelDiscovery.targets) {
        if (signal?.aborted) break;
        try {
          const chPass = await runWithTransientRetry({
            fn: () => chFn(target, youtubeApiKey, signal),
            maxRetries,
            baseDelayMs: retryDelayMs,
            signal,
          });
          asyncResults.channelAnalyses.push(chPass.value);
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : String(err);
          asyncResults.channelErrors.push(`${target}: ${msg}`);
          warnings.push(`تحلیل کانال ${target} ناموفق بود: ${msg}`);
        }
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
        queryOrTarget: channelDiscovery.targets.join(', '),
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

  // Optional Video Intelligence enrichment
  const videoIntelRecords: VideoIntelligenceRecord[] = [];
  const videoIntelErrors: string[] = [];
  if (plan.videoIntelEnabled && hasYtKey) {
    const candidateVideoIds = Array.from(
      new Set([
        ...asyncResults.ytVideos.map((v) => v.id),
        ...(asyncResults.radarAnalysis?.candidates.map((c) => c.video.id) ?? []),
      ]),
    ).slice(0, plan.videoIntelMaxVideos ?? 3);

    for (const vid of candidateVideoIds) {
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
        const matchedVideo =
          asyncResults.ytVideos.find((v) => v.id === vid) ??
          asyncResults.radarAnalysis?.candidates.find((c) => c.video.id === vid)?.video;
        const bundleRes = await runWithTransientRetry({
          fn: () =>
            fetchYouTubeTranscriptAndChapters(
              { id: vid, description: matchedVideo?.description ?? '' },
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
          title: matchedVideo?.title ?? vid,
          url: `https://www.youtube.com/watch?v=${vid}`,
          channel: matchedVideo?.channel ?? '',
          description: matchedVideo?.description ?? '',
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
    radarError: asyncResults.radarError,
    radarSkippedReason: asyncResults.radarSkippedReason,
    pythonTopic: plan.pythonScout.topic || params.topic,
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
    channelAnalyses: asyncResults.channelAnalyses,
    channelErrors: asyncResults.channelErrors,
    channelSkippedReason: asyncResults.channelSkippedReason,
    videoIntelligence: videoIntelRecords,
    videoIntelligenceErrors: videoIntelErrors,
    maxRecordsOverride: 200,
  });

  // Preserve previous engines when executing a subset retry
  const prev = params.existingSnapshot;
  const mergedSnapshot: FourEngineResearchSnapshot =
    prev && params.onlyEngines
      ? {
          collectedAt: freshSnapshot.collectedAt,
          freshness: freshSnapshot.freshness,
          youtubeSearch: shouldRun('youtubeSearch')
            ? freshSnapshot.youtubeSearch
            : prev.youtubeSearch,
          opportunityRadar: shouldRun('opportunityRadar')
            ? freshSnapshot.opportunityRadar
            : prev.opportunityRadar,
          pythonScout: shouldRun('pythonScout') ? freshSnapshot.pythonScout : prev.pythonScout,
          channelAnalyzer: shouldRun('channelAnalyzer')
            ? freshSnapshot.channelAnalyzer
            : prev.channelAnalyzer,
          videoIntelligence:
            videoIntelRecords.length > 0 ? freshSnapshot.videoIntelligence : prev.videoIntelligence,
        }
      : freshSnapshot;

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
  isAndroid?: boolean;
  hasYouTubeApiKey?: boolean;
  quotaLimited?: boolean;
  userOverride?: CompletenessOverrideInfo;
}): LocalCompletenessGateResult {
  const snap = params.snapshot;
  const session = params.session;
  const ytCount = snap?.youtubeSearch.records.length ?? 0;
  const radarCount = snap?.opportunityRadar.records.length ?? 0;
  const pyCount = snap?.pythonScout.records.length ?? 0;
  const chCount = snap?.channelAnalyzer.channels.length ?? 0;

  const isAndroid =
    params.isAndroid ??
    (snap?.pythonScout.skippedReason &&
    (snap.pythonScout.skippedReason.includes('فقط روی نسخه اندروید') ||
      /only available on.*android/i.test(snap.pythonScout.skippedReason))
      ? false
      : session?.plan.pythonScout.enabled === true ||
        snap?.pythonScout.status === 'ok' ||
        snap?.pythonScout.status === 'failed');

  const hasApiKey = params.hasYouTubeApiKey ?? true;
  const quotaLimited =
    Boolean(params.quotaLimited) ||
    [
      snap?.youtubeSearch.error,
      snap?.opportunityRadar.error,
      snap?.pythonScout.error,
      ...(snap?.channelAnalyzer.errors ?? []),
    ]
      .filter(Boolean)
      .some((msg) => /quota|daily limit|403/i.test(String(msg)));

  const webSources = session?.externalSources ?? [];
  const webQuality = assessExternalWebSourceQuality(webSources);
  const uniqueDomains = Math.max(countUniqueWebDomains(webSources), webQuality.uniqueDomains);

  // Stage B coverage audit validation (when curation audit or coverage data is present)
  const curationAttempted = Boolean(
    session &&
    (session.workflowState === 'curation_response_validated' ||
      session.audit.acceptedVideos.length > 0 ||
      session.audit.rejectedItems.length > 0 ||
      (session.audit.engineCoverage && session.audit.engineCoverage.length > 0) ||
      session.audit.webFindings.length > 0),
  );
  const coverageList = session?.audit.engineCoverage ?? [];
  const expectedCountsByEngine: Record<EngineId, number> = {
    youtubeSearch: ytCount,
    opportunityRadar: radarCount,
    pythonScout: pyCount,
    channelAnalyzer: chCount,
  };
  let coverageValid = !curationAttempted;
  let coverageDetailFa = 'هنوز Stage B وارد نشده است.';
  if (curationAttempted) {
    if (coverageList.length < 4) {
      coverageValid = false;
      coverageDetailFa = 'پوشش کامل ۴ موتور (engineCoverage) در پاسخ Stage B وجود ندارد.';
    } else {
      const mismatches: string[] = [];
      for (const engineId of [
        'youtubeSearch',
        'opportunityRadar',
        'pythonScout',
        'channelAnalyzer',
      ] as const) {
        const entry = coverageList.find((c) => c.engineId === engineId);
        if (!entry) {
          mismatches.push(`${engineId}: missing`);
          continue;
        }
        const expected = expectedCountsByEngine[engineId];
        if (entry.receivedCount !== expected) {
          mismatches.push(`${engineId}: expected ${expected}, got ${entry.receivedCount}`);
        }
        if (entry.relevantCount + entry.rejectedCount > entry.receivedCount) {
          mismatches.push(
            `${engineId}: relevant(${entry.relevantCount})+rejected(${entry.rejectedCount}) > received(${entry.receivedCount})`,
          );
        }
      }
      coverageValid = mismatches.length === 0;
      coverageDetailFa = coverageValid
        ? 'تطابق کامل شمارش ۴ موتور با اسنپ‌شات تایید شد.'
        : `ناسازگاری پوشش Stage B: ${mismatches.slice(0, 2).join(' | ')}`;
    }
  }
  const unresolvedClaims = session?.audit.unresolvedClaimRefsCount ?? 0;

  const pythonRequired = isAndroid && hasApiKey && !quotaLimited;
  const pythonDisabledIntentionally = isAndroid && session?.plan.pythonScout.enabled === false;
  const pythonPassed = isAndroid ? pyCount >= 1 : snap?.pythonScout.status !== 'failed';
  const pythonSeverity: LocalCompletenessCheckItem['severity'] = pythonRequired
    ? pyCount === 0
      ? 'blocker'
      : 'info'
    : isAndroid
      ? 'warning'
      : 'info';

  const checks: LocalCompletenessCheckItem[] = [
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
        ? 'اختیاری (روی وب در دسترس نیست).'
        : pyCount > 0
          ? `${pyCount} ردیف از موتور اندروید ثبت شد.`
          : pythonDisabledIntentionally
            ? 'در اندروید غیرفعال شده است (اجرای Python Scout توصیه می‌شود).'
            : snap?.pythonScout.error
              ? `اجرا ناموفق بود: ${snap.pythonScout.error}`
              : 'هیچ ردیفی از موتور اندروید ثبت نشده است.',
    },
    {
      id: 'local_channels',
      labelFa: 'Channel Analyzer',
      passed: chCount >= 1,
      severity: chCount === 0 ? 'warning' : 'info',
      detailFa:
        chCount > 0
          ? `${chCount} کانال با نمونه‌برداری آپلودها تحلیل شد.`
          : 'هیچ کانالی تحلیل نشده است (اجرای Channel Analyzer الزامی است).',
    },
    {
      id: 'external_sources',
      labelFa: 'منابع وب هوش مصنوعی خارجی',
      passed: uniqueDomains >= 2 && webQuality.hasPrimaryOrPeerEvidence,
      severity: 'warning',
      detailFa: `${uniqueDomains} دامنه یکتا (${webQuality.authoritativeCount} مرجع رسمی/داوری‌شده، برچسب: ai_reported_unverified).`,
    },
    ...(curationAttempted
      ? [
          {
            id: 'stage_b_coverage',
            labelFa: 'تطابق ممیزی Stage B',
            passed: coverageValid && unresolvedClaims === 0,
            severity: 'warning' as const,
            detailFa:
              unresolvedClaims > 0
                ? `${coverageDetailFa} | ${unresolvedClaims} ارجاع تاییدنشده در ادعاها.`
                : coverageDetailFa,
          },
        ]
      : []),
  ];

  const structuredGaps: StructuredResearchGap[] = [];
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
  if (chCount === 0) {
    structuredGaps.push({
      gapId: 'gap_channel_analyzer',
      severity: 'warning',
      category: 'channels',
      targetEngine: 'channelAnalyzer',
      detail:
        'No benchmark channels analyzed by Channel Analyzer yet (need >= 1 real channel audit).',
      detailFa: 'هنوز هیچ کانالی با Channel Analyzer تحلیل نشده است.',
    });
  }
  if (uniqueDomains < 2 || !webQuality.hasPrimaryOrPeerEvidence) {
    structuredGaps.push({
      gapId: 'gap_primary_web_sources',
      severity: 'warning',
      category: 'web',
      targetEngine: 'externalWeb',
      detail:
        uniqueDomains < 2
          ? 'Need at least 2 distinct external web domains with at least 1 primary institutional (NASA/ESA/JPL/STScI) or peer-reviewed source.'
          : 'External sources lack at least 1 primary institutional or peer-reviewed science reference (only news/preprints present).',
      detailFa: 'به حداقل ۲ دامنه وب یکتا شامل دست‌کم ۱ منبع رسمی یا مقاله داوری‌شده نیاز است.',
    });
  }
  if (curationAttempted && !coverageValid) {
    structuredGaps.push({
      gapId: 'gap_curation_coverage',
      severity: 'warning',
      category: 'curation',
      detail: 'Stage B engineCoverage missing or does not reconcile with snapshot engine counts.',
      detailFa: 'گزارش پوشش ۴ موتور در Stage B ناقص یا با تعداد رکوردها ناسازگار است.',
    });
  }
  if (unresolvedClaims > 0) {
    structuredGaps.push({
      gapId: 'gap_unresolved_claim_refs',
      severity: 'warning',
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

  const effectiveOverride = params.userOverride ?? session?.completenessOverride;
  const hasValidOverride = Boolean(
    effectiveOverride?.enabled && effectiveOverride.reason.trim().length >= 3,
  );

  let status: LocalCompletenessGateResult['status'];
  let summaryFa: string;
  if (!hasApiKey) {
    status = 'incomplete';
    summaryFa = 'کلید YouTube Data API تنظیم نشده است؛ اجرای موتورهای محلی ممکن نیست.';
  } else if (ytCount === 0 && radarCount === 0 && chCount === 0 && pyCount === 0) {
    status = quotaLimited ? 'quota_limited' : 'incomplete';
    summaryFa = quotaLimited
      ? 'سهمیه YouTube Data API به پایان رسیده است؛ برای عبور، دلیل Override را ثبت کنید یا بعداً ادامه دهید.'
      : 'داده‌های محلی هنوز کافی نیست؛ ابتدا موتورهای محلی را اجرا کنید.';
  } else if (
    !hasBlocker &&
    warningsFailed === 0 &&
    ytCount >= 5 &&
    radarCount >= 3 &&
    chCount >= 1 &&
    (!isAndroid || pyCount >= 1) &&
    uniqueDomains >= 2 &&
    webQuality.hasPrimaryOrPeerEvidence &&
    coverageValid
  ) {
    status = 'complete';
    summaryFa = isAndroid
      ? 'هر ۴ موتور محلی و منابع علمی وب با ممیزی کامل آماده تولید پرامپت نهایی هستند.'
      : 'هر ۳ موتور قابل‌دسترس وب و منابع علمی وب با ممیزی کامل آماده تولید پرامپت نهایی هستند.';
  } else if (
    !hasBlocker &&
    ytCount >= 5 &&
    radarCount >= 3 &&
    chCount >= 1 &&
    (!isAndroid || pyCount >= 1) &&
    uniqueDomains >= 1
  ) {
    status = 'sufficient';
    summaryFa =
      'موتورهای اصلی تکمیل شده‌اند؛ برای کیفیت حداکثری، تکمیل منابع مرجع دوم یا ممیزی توصیه می‌شود.';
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
          : 'بخشی از داده‌ها آماده است؛ اجرای پکیج تکمیلی یا Retry موتورهای ناقص توصیه می‌شود.';
  }

  const naturalSufficiencyMet = status === 'complete' || status === 'sufficient';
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
