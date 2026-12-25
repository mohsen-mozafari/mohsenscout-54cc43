import {
  createChannelFetchJson,
  loadChannelAnalysis,
  type ChannelAnalysis,
} from './channel-analysis';
import { buildFourEngineSnapshot } from './four-engine-research';
import { analyzeOpportunityVideos, type OpportunityAnalysis } from './opportunity';
import type { AndroidPythonScoutResponse } from './python-scout';
import {
  countUniqueWebDomains,
  extractChannelTargetFromPythonRow,
  validateAndDisambiguateQuery,
} from './research-quality-helpers';
import type {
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
        ? `${targets.length - params.existingTargets.length} کانال مرجع به‌صورت خودکار از نتایج محلی انتخاب شد.`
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
  runChannelAudit?: (target: string, apiKey: string, signal?: AbortSignal) => Promise<ChannelAnalysis>;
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
  onProgress?: (progress: ResearchEngineProgress) => void;
}): Promise<RunLocalEnginesResult> {
  const { plan, youtubeApiKey, isAndroid, signal, onProgress } = params;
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

  // 1. YouTube Search
  if (shouldRun('youtubeSearch')) {
    if (!hasYtKey) {
      asyncResults.ytSkippedReason = 'کلید YouTube Data API تنظیم نشده است.';
      statuses.youtubeSearch = 'skipped';
    } else if (!ytQueryCheck.query.trim()) {
      asyncResults.ytSkippedReason = 'کوئری جستجوی یوتیوب خالی است.';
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
            asyncResults.ytVideos = await ytFn(
              ytQueryCheck.query,
              ytOpts,
              youtubeApiKey,
              signal,
            );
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
            queryOrTarget: ytQueryCheck.query,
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

  // 2. Opportunity Radar
  if (shouldRun('opportunityRadar')) {
    if (!hasYtKey) {
      asyncResults.radarSkippedReason = 'کلید YouTube Data API تنظیم نشده است.';
      statuses.opportunityRadar = 'skipped';
    } else if (!radarQueryCheck.query.trim()) {
      asyncResults.radarSkippedReason = 'کوئری رادار فرصت خالی است.';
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
            asyncResults.radarAnalysis = await radarFn(
              radarQueryCheck.query,
              radarOpts,
              youtubeApiKey,
              signal,
            );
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
            queryOrTarget: radarQueryCheck.query,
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
      asyncResults.pythonSkippedReason = 'Python Scout فقط روی نسخه اندروید فعال است.';
      statuses.pythonScout = 'unavailable';
    } else if (!plan.pythonScout.enabled) {
      asyncResults.pythonSkippedReason = 'در برنامه اجرا غیرفعال شده است.';
      statuses.pythonScout = 'skipped';
    } else if (!hasYtKey) {
      asyncResults.pythonSkippedReason = 'کلید YouTube Data API تنظیم نشده است.';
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
            asyncResults.pythonResponse = await pyFn(
              plan.pythonScout.topic || params.topic,
              {
                maxResults: plan.pythonScout.maxResults,
                since: plan.pythonScout.since,
                length: plan.pythonScout.length,
                sort: plan.pythonScout.sort,
              },
              youtubeApiKey,
              signal,
            );
            statuses.pythonScout = asyncResults.pythonResponse.rows.length > 0 ? 'complete' : 'empty';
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
    maxTotal: 3,
  });

  if (shouldRun('channelAnalyzer')) {
    if (!hasYtKey) {
      asyncResults.channelSkippedReason = 'کلید YouTube Data API تنظیم نشده است.';
      statuses.channelAnalyzer = 'skipped';
    } else if (channelDiscovery.targets.length === 0) {
      asyncResults.channelSkippedReason = 'هیچ کانال معتبری برای تحلیل پیدا نشد.';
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
          const analysis = await chFn(target, youtubeApiKey, signal);
          asyncResults.channelAnalyses.push(analysis);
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
        error: asyncResults.channelErrors.length > 0 ? asyncResults.channelErrors.join(' | ') : undefined,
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
        const bundle = await fetchYouTubeTranscriptAndChapters(
          { id: vid, description: matchedVideo?.description ?? '' },
          { signal, apiKey: youtubeApiKey },
        );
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
    youtubeQuery: ytQueryCheck.query,
    youtubeOptions: ytOpts,
    youtubeVideos: asyncResults.ytVideos,
    youtubeError: asyncResults.ytError,
    youtubeSkippedReason: asyncResults.ytSkippedReason,
    radarQuery: radarQueryCheck.query,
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
}): LocalCompletenessGateResult {
  const snap = params.snapshot;
  const ytCount = snap?.youtubeSearch.records.length ?? 0;
  const radarCount = snap?.opportunityRadar.records.length ?? 0;
  const pyCount = snap?.pythonScout.records.length ?? 0;
  const chCount = snap?.channelAnalyzer.channels.length ?? 0;
  const uniqueDomains = countUniqueWebDomains(params.session?.externalSources ?? []);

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
      severity: 'warning',
      detailFa: `${radarCount} ویدئوی رادار ثبت شد.`,
    },
    {
      id: 'local_python',
      labelFa: 'Python Scout',
      passed: pyCount >= 1,
      severity: 'info',
      detailFa:
        pyCount > 0
          ? `${pyCount} ردیف از موتور اندروید ثبت شد.`
          : 'اختیاری (روی وب غیرفعال است).',
    },
    {
      id: 'local_channels',
      labelFa: 'Channel Analyzer',
      passed: chCount >= 1,
      severity: 'info',
      detailFa: `${chCount} کانال تحلیل شد.`,
    },
    {
      id: 'external_sources',
      labelFa: 'منابع وب هوش مصنوعی خارجی',
      passed: uniqueDomains >= 2,
      severity: 'warning',
      detailFa: `${uniqueDomains} دامنه یکتا (برچسب: ai_reported_unverified).`,
    },
  ];

  const gaps: string[] = [];
  if (ytCount === 0) gaps.push('No YouTube Search benchmark records collected yet.');
  if (radarCount === 0) gaps.push('No Opportunity Radar breakout records collected yet.');
  if (uniqueDomains < 2) gaps.push('Need at least 2 independent verified primary web sources.');

  const hasBlocker = checks.some((c) => !c.passed && c.severity === 'blocker');
  const warningsFailed = checks.filter((c) => !c.passed && c.severity === 'warning').length;

  let status: LocalCompletenessGateResult['status'];
  let summaryFa: string;
  if (hasBlocker && ytCount === 0 && radarCount === 0) {
    status = 'incomplete';
    summaryFa = 'داده‌های محلی هنوز کافی نیست؛ ابتدا موتورهای محلی را اجرا کنید.';
  } else if (warningsFailed === 0 && chCount >= 1) {
    status = 'complete';
    summaryFa = 'مجموعه شواهد برای تولید پرامپت نهایی کامل است.';
  } else if (!hasBlocker && ytCount >= 5 && radarCount >= 3) {
    status = 'sufficient';
    summaryFa = 'شواهد اصلی کافی هستند؛ افزودن تحلیل کانال یا منابع وب کیفیت را بالاتر می‌برد.';
  } else {
    status = 'partially_sufficient';
    summaryFa = 'بخشی از داده‌ها آماده است؛ اجرای پکیج تکمیلی یا Retry موتورهای ناقص توصیه می‌شود.';
  }

  return {
    status,
    sufficiencyMet: status === 'complete' || status === 'sufficient',
    summaryFa,
    checks,
    gaps,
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
