import type { ChannelAnalysis } from './channel-analysis';
import type {
  ChannelAnalyzerEngineRecord,
  ChannelAnalyzerRunRecord,
  EngineRunStatus,
  FourEngineResearchSnapshot,
  OpportunityRadarEngineRecord,
  OpportunityRadarRunRecord,
  PlanSource,
  PythonScoutRunRecord,
  VideoIntelligenceRecord,
  YouTubeSearchEngineRecord,
  YouTubeSearchRunRecord,
} from './research-types';
import type { OpportunityAnalysis } from './opportunity';
import type { AndroidPythonScoutResponse } from './python-scout';
import { toEnglishPromptDiagnostic } from './research-quality-helpers';
import type { Options, Video } from './youtube';

/**
 * Pure four-engine research snapshot builder, formatter, and single-flight deduplicator.
 *
 * Strictly handles ONLY the 4 authorized internal research engines + optional
 * strategic video intelligence:
 *   1. YouTube Search (with multi-run preservation)
 *   2. Opportunity Radar (with per-run baseline preservation — never mixes baselines)
 *   3. Python Scout (Android Chaquopy — preserves ALL Title-Case + custom columns)
 *   4. Channel Analyzer (preserves full summary + per-video breakout metrics)
 *   5. Video Intelligence (explicitly distinguishes captions from missing captions)
 *
 * Zero React Native / Expo imports. Zero news-store / SNAPI / arXiv / OpenAlex imports.
 */

export const MAX_YT_RECORDS_IN_SNAPSHOT = 30;
export const MAX_RADAR_RECORDS_IN_SNAPSHOT = 30;
export const MAX_PYTHON_RECORDS_IN_SNAPSHOT = 30;
export const MAX_CHANNEL_OUTLIERS_IN_SNAPSHOT = 30;
export const MAX_CHANNELS_IN_SNAPSHOT = 10;

function parseNumericStat(raw: string | number | undefined | null): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw !== 'string') return null;
  const clean = raw.trim().replace(/,/g, '').toUpperCase();
  if (!clean) return null;
  const match = clean.match(/^(\d+(?:\.\d+)?)([KMB])?$/);
  if (!match) return null;
  const num = Number(match[1]);
  if (!Number.isFinite(num)) return null;
  if (match[2] === 'B') return Math.round(num * 1_000_000_000);
  if (match[2] === 'M') return Math.round(num * 1_000_000);
  if (match[2] === 'K') return Math.round(num * 1_000);
  return Math.round(num);
}

function readVideoStatOrNull(video: Video, label: string): number | null {
  if (!Array.isArray(video.stats)) return null;
  const hit = video.stats.find((s) => s.label.toLowerCase() === label.toLowerCase());
  return hit ? parseNumericStat(hit.count) : null;
}

function finiteOrNull(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function roundOrNull(value: number | null | undefined, digits: number): number | null {
  const n = finiteOrNull(value);
  if (n === null) return null;
  const factor = 10 ** digits;
  return Math.round(n * factor) / factor;
}

function fmtNum(n: number | null | undefined): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return 'n/a';
  return n.toLocaleString('en-US');
}

function fmtDec(n: number | null | undefined, digits = 2): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return 'n/a';
  return n.toFixed(digits);
}

function fmtMult(n: number | null | undefined, digits = 2): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return 'n/a';
  return `${n.toFixed(digits)}x`;
}

function computeViewsPerDayOrNull(
  views: number | null,
  dateStr: string | undefined,
  nowMs: number,
): number | null {
  if (views === null || !dateStr) return null;
  const publishedMs = Date.parse(dateStr);
  if (!Number.isFinite(publishedMs)) return null;
  const ageDays = Math.max(1 / 24, (nowMs - publishedMs) / 86_400_000);
  return roundOrNull(views / ageDays, 1);
}

function computeEngagementRateOrNull(
  views: number | null,
  likes: number | null,
  comments: number | null,
): number | null {
  if (views === null || views <= 0 || (likes === null && comments === null)) return null;
  return roundOrNull((((likes ?? 0) + (comments ?? 0)) / views) * 100, 2);
}

function safeOptionsRecord(options: Options | undefined): Record<string, unknown> | undefined {
  if (!options) return undefined;
  return {
    order: options.order,
    duration: options.duration,
    days: options.days,
    count: options.count,
    language: options.language ?? '',
    regionCode: options.regionCode ?? '',
  };
}

export interface YouTubeRunInput {
  query: string;
  options?: Options;
  requestedOptions?: Record<string, unknown>;
  executionSource?: PlanSource;
  videos: readonly Video[];
  fromCache?: boolean;
  error?: string;
  skippedReason?: string;
  retrievedAt?: string;
}

export interface RadarRunInput {
  query: string;
  options?: Options;
  requestedOptions?: Record<string, unknown>;
  executionSource?: PlanSource;
  analysis: OpportunityAnalysis | null;
  fromCache?: boolean;
  error?: string;
  skippedReason?: string;
  retrievedAt?: string;
}

export interface PythonRunInput {
  topic: string;
  options?: Record<string, unknown>;
  requestedOptions?: Record<string, unknown>;
  executionSource?: PlanSource;
  response: AndroidPythonScoutResponse | null;
  fromCache?: boolean;
  error?: string;
  skippedReason?: string;
  retrievedAt?: string;
}

export interface ChannelRunInput {
  targets: readonly string[];
  executionSource?: PlanSource;
  analyses: readonly ChannelAnalysis[];
  fromCache?: boolean;
  errors: readonly string[];
  skippedReason?: string;
  retrievedAt?: string;
}

export interface BuildFourEngineSnapshotInput {
  collectedAt?: string;
  topic?: string;
  requestId?: string;
  projectFingerprint?: string;
  youtubeQuery?: string;
  youtubeOptions?: Options;
  youtubeVideos: readonly Video[];
  youtubeFromCache?: boolean;
  youtubeError?: string;
  youtubeSkippedReason?: string;
  youtubeRuns?: readonly YouTubeRunInput[];
  radarQuery?: string;
  radarOptions?: Options;
  radarAnalysis?: OpportunityAnalysis | null;
  radarVideos?: readonly Video[];
  radarFromCache?: boolean;
  radarError?: string;
  radarSkippedReason?: string;
  radarRuns?: readonly RadarRunInput[];
  pythonTopic?: string;
  pythonOptions?: Record<string, unknown>;
  pythonResponse?: AndroidPythonScoutResponse | null;
  pythonItems?: readonly unknown[];
  pythonFromCache?: boolean;
  pythonError?: string;
  pythonSkippedReason?: string;
  pythonRuns?: readonly PythonRunInput[];
  channelTargets?: readonly string[];
  channelOptions?: {
    maxTargets?: number;
    maxVideosPerChannel?: number;
  };
  channelAnalyses: readonly ChannelAnalysis[];
  channelFromCache?: boolean;
  channelErrors?: readonly string[];
  channelSkippedReason?: string;
  channelRuns?: readonly ChannelRunInput[];
  videoIntelligence?: readonly VideoIntelligenceRecord[];
  videoIntelligenceErrors?: readonly string[];
  /** Optional override to retain full collected records in manual export snapshots. */
  maxRecordsOverride?: number;
  planRequestId?: string;
  planFingerprint?: string;
  planSource?: PlanSource;
}

function mapYouTubeVideos(
  videos: readonly Video[],
  query: string,
  retrievedAt: string,
  limit: number,
): YouTubeSearchEngineRecord[] {
  const nowMs = Date.parse(retrievedAt) || Date.now();
  return videos.slice(0, limit).map((v, idx) => {
    const views = readVideoStatOrNull(v, 'Views');
    const likes = readVideoStatOrNull(v, 'Likes');
    const comments = readVideoStatOrNull(v, 'Comments');
    const subscribers = readVideoStatOrNull(v, 'Subscribers');
    return {
      videoId: v.id,
      title: v.title,
      url: `https://www.youtube.com/watch?v=${v.id}`,
      channel: v.channel,
      channelId: v.channelId ?? null,
      views,
      likes,
      comments,
      subscribers,
      viewsPerDay: computeViewsPerDayOrNull(views, v.date, nowMs),
      engagementRatePct: computeEngagementRateOrNull(views, likes, comments),
      publishedAt: v.date || null,
      duration: v.duration || null,
      relevanceRank: idx + 1,
      query,
      retrievedAt,
    };
  });
}

function mapRadarCandidates(
  analysis: OpportunityAnalysis | null,
  query: string,
  retrievedAt: string,
  limit: number,
): {
  records: OpportunityRadarEngineRecord[];
  totalAvailable: number;
  omittedCount: number;
} {
  const radarCandidates = analysis?.candidates ?? [];
  const sortedRadar = [...radarCandidates].sort(
    (a, b) => (b.momentumScore ?? -1) - (a.momentumScore ?? -1),
  );
  const totalAvailable = sortedRadar.length;
  const records: OpportunityRadarEngineRecord[] = sortedRadar.slice(0, limit).map((c) => ({
    videoId: c.video.id,
    title: c.video.title,
    url: `https://www.youtube.com/watch?v=${c.video.id}`,
    channel: c.video.channel,
    channelId: c.video.channelId ?? null,
    views: finiteOrNull(c.views),
    subscribers: finiteOrNull(c.channelSubscribers),
    viewsPerSub: roundOrNull(c.viewsPerSub, 2),
    viewsPerDay: roundOrNull(c.viewsPerDay, 1),
    momentumScore: roundOrNull(c.momentumScore, 1),
    band: c.band ?? null,
    relativeToMedian: roundOrNull(c.relativeToMedian, 2),
    baselineKind: c.baselineKind ?? null,
    engagementRatePct: roundOrNull(c.engagementRatePct, 2),
    durationSeconds: finiteOrNull(c.durationSeconds),
    contentType: c.contentType ?? null,
    titleFormat: c.titleFormat ?? null,
    scoreReasons: Array.isArray(c.scoreReasons) ? [...c.scoreReasons] : undefined,
    publishedAt: c.video.date || null,
    sampleConfidence: c.confidence ?? null,
    query,
    retrievedAt,
  }));
  return {
    records,
    totalAvailable,
    omittedCount: Math.max(0, totalAvailable - records.length),
  };
}

function strCell(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value).trim();
  return '';
}

function findLatestOkRun<T extends { status: EngineRunStatus }>(runs: readonly T[]): T | undefined {
  for (let i = runs.length - 1; i >= 0; i -= 1) {
    if (runs[i]?.status === 'ok') return runs[i];
  }
  return runs[runs.length - 1];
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

function collectColumnsFromRows(rows: ReadonlyArray<Record<string, unknown>>): string[] {
  const cols: string[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    for (const key of Object.keys(row)) {
      if (!seen.has(key)) {
        seen.add(key);
        cols.push(key);
      }
    }
  }
  return cols;
}

const MAX_CHANNEL_ANALYZED_VIDEOS_IN_SNAPSHOT = 200;

function mapChannelAnalyses(
  analyses: readonly ChannelAnalysis[],
  retrievedAt: string,
  limit: number,
): ChannelAnalyzerEngineRecord[] {
  return (analyses ?? [])
    .filter((audit): audit is ChannelAnalysis =>
      Boolean(audit && audit.dataset && audit.dataset.channel),
    )
    .slice(0, limit)
    .map((audit) => {
      const ch = audit.dataset.channel;
      const sortedCandidates = [...(audit.candidates ?? [])].sort(
        (a, b) =>
          (b.row.peerOutlierScore ?? b.row.outlierScore ?? -1) -
          (a.row.peerOutlierScore ?? a.row.outlierScore ?? -1),
      );
      const topOutliers = sortedCandidates.slice(0, MAX_CHANNEL_OUTLIERS_IN_SNAPSHOT).map((c) => ({
        videoId: c.row.videoId,
        title: c.row.title,
        url: `https://www.youtube.com/watch?v=${c.row.videoId}`,
        views: c.row.viewsAvailable === false ? null : finiteOrNull(c.row.viewCount),
        likes: c.row.likesAvailable === false ? null : finiteOrNull(c.row.likeCount),
        comments: c.row.commentsAvailable === false ? null : finiteOrNull(c.row.commentCount),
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
      }));
      const analyzedVideos = sortedCandidates
        .slice(0, MAX_CHANNEL_ANALYZED_VIDEOS_IN_SNAPSHOT)
        .map((c) => {
          const contentType: 'Long' | 'Short' = c.contentType === 'short' ? 'Short' : 'Long';
          return {
            videoId: c.row.videoId,
            title: c.row.title,
            publishedAt: c.row.publishedAt || '',
            durationSeconds: finiteOrNull(c.row.durationSeconds),
            viewCount: c.row.viewsAvailable === false ? null : finiteOrNull(c.row.viewCount),
            viewsPerDay: roundOrNull(c.row.viewsPerDay, 1),
            outlierRatio: roundOrNull(c.row.peerOutlierScore ?? c.row.outlierScore, 2),
            contentType,
          };
        });
      const totalAnalyzedAvailable = audit.candidates.length;
      const recordsIncluded = analyzedVideos.length;
      const recordsOmitted = Math.max(0, totalAnalyzedAvailable - recordsIncluded);
      return {
        channelId: audit.channelId,
        title: ch.title,
        subscriberCount:
          ch.subscriberCountAvailable === false ? null : finiteOrNull(ch.subscriberCount),
        medianViews: finiteOrNull(audit.dataset.summary.medianViews),
        meanViews: finiteOrNull(audit.dataset.summary.meanViews),
        uploadsPerMonth: roundOrNull(audit.uploadsPerMonth, 2),
        sampleSize: audit.dataset.summary.videoCount,
        sampleConfidence: audit.sampleConfidence,
        viewsSkew: roundOrNull(audit.viewsSkew, 2),
        consistencyCV: roundOrNull(audit.consistencyCV, 2),
        durationSplit: {
          shortCount: audit.durationSplit.shorts.count,
          longCount: audit.durationSplit.long.count,
          shortMedianViews: finiteOrNull(audit.durationSplit.shorts.medianViews),
          longMedianViews: finiteOrNull(audit.durationSplit.long.medianViews),
        },
        bestTimes: audit.bestTimes.slice(0, 4).map((t) => ({
          day: t.day,
          hourUtc: t.hourUtc,
          medianViews: Math.round(t.medianViews),
        })),
        winningTitleWords: audit.winningTitleWords.slice(0, 10).map((w) => w.word),
        winningTitleWordsLong: audit.winningTitleWordsLong.slice(0, 8).map((w) => w.word),
        winningTitleWordsShort: audit.winningTitleWordsShort.slice(0, 8).map((w) => w.word),
        titlePatterns: audit.titlePatterns.slice(0, 6),
        titlePhrases: audit.titlePhrases.slice(0, 6),
        topTags: audit.topTags.slice(0, 10).map((t) => t.tag),
        topOutliers,
        analyzedVideos,
        recordsIncluded,
        recordsOmitted,
        sampleScopeNote:
          recordsOmitted > 0
            ? `Included ${recordsIncluded} of ${totalAnalyzedAvailable} analyzed uploads (${recordsOmitted} omitted beyond 200-row cap); ${topOutliers.length} ranked topOutliers highlighted.`
            : `Included all ${recordsIncluded} analyzed upload(s); ${topOutliers.length} ranked topOutliers highlighted.`,
        retrievedAt,
      };
    });
}

const RADAR_METHODOLOGY =
  'OpenOutlier momentumScore (views/sub breakout ratio, views/day velocity, peer-baseline median relative ratio; missing metrics remain null; each query run keeps its own independent baseline).';

export function buildFourEngineSnapshot(
  input: BuildFourEngineSnapshotInput,
): FourEngineResearchSnapshot {
  const collectedAt = input.collectedAt ?? new Date().toISOString();

  // ── 1. YouTube Search (Multi-run preserved) ──
  const ytRunInputs: readonly YouTubeRunInput[] =
    input.youtubeRuns && input.youtubeRuns.length > 0
      ? input.youtubeRuns
      : [
          {
            query: input.youtubeQuery ?? '',
            options: input.youtubeOptions,
            videos: input.youtubeVideos,
            fromCache: input.youtubeFromCache,
            error: input.youtubeError,
            skippedReason: input.youtubeSkippedReason,
            retrievedAt: collectedAt,
          },
        ];

  const ytLimit = input.maxRecordsOverride ?? MAX_YT_RECORDS_IN_SNAPSHOT;
  const radarLimit = input.maxRecordsOverride ?? MAX_RADAR_RECORDS_IN_SNAPSHOT;
  const pythonLimit = input.maxRecordsOverride ?? MAX_PYTHON_RECORDS_IN_SNAPSHOT;

  const ytRuns: YouTubeSearchRunRecord[] = ytRunInputs.map((run, index) => {
    const runAt = run.retrievedAt ?? collectedAt;
    const runVideos = run.videos ?? [];
    const runQuery = run.query ?? '';
    const totalAvailable = runVideos.length;
    const records = mapYouTubeVideos(runVideos, runQuery, runAt, ytLimit);
    const omittedCount = Math.max(0, totalAvailable - records.length);
    const status: EngineRunStatus = run.skippedReason
      ? 'skipped'
      : run.error && totalAvailable === 0
        ? 'failed'
        : totalAvailable > 0
          ? 'ok'
          : 'empty';
    return {
      runIndex: index + 1,
      status,
      query: runQuery,
      options: safeOptionsRecord(run.options),
      ...(run.requestedOptions ? { requestedOptions: run.requestedOptions } : {}),
      ...(run.executionSource ? { executionSource: run.executionSource } : {}),
      retrievedAt: runAt,
      fromCache: Boolean(run.fromCache),
      totalAvailable,
      includedCount: records.length,
      omittedCount,
      error: run.error || run.skippedReason || undefined,
      records,
    };
  });

  const allYtRecords: YouTubeSearchEngineRecord[] = [];
  const seenYtById = new Map<string, YouTubeSearchEngineRecord>();
  for (const run of ytRuns) {
    for (const r of run.records) {
      const safeRunQuery = run.query ?? '';
      const existing = seenYtById.get(r.videoId);
      if (existing) {
        if (!existing.seenInRunIndexes) existing.seenInRunIndexes = [1];
        if (!existing.seenInRunIndexes.includes(run.runIndex)) {
          existing.seenInRunIndexes.push(run.runIndex);
        }
        if (!existing.seenInQueries) existing.seenInQueries = [existing.query ?? ''];
        if (!existing.seenInQueries.includes(safeRunQuery)) {
          existing.seenInQueries.push(safeRunQuery);
        }
        continue;
      }
      const enriched: YouTubeSearchEngineRecord = {
        ...r,
        seenInRunIndexes: [run.runIndex],
        seenInQueries: [safeRunQuery],
      };
      seenYtById.set(r.videoId, enriched);
      allYtRecords.push(enriched);
    }
  }
  const uniqueYtInputIds = new Set<string>();
  for (const runInput of ytRunInputs) {
    for (const v of runInput.videos ?? []) {
      const id = (v.id ?? '').trim();
      if (id) uniqueYtInputIds.add(id);
    }
  }
  const ytTotal =
    uniqueYtInputIds.size > 0
      ? Math.max(uniqueYtInputIds.size, allYtRecords.length)
      : Math.max(input.youtubeVideos.length, allYtRecords.length);
  const ytOmitted = Math.max(0, ytTotal - allYtRecords.length);
  const ytStatus: EngineRunStatus = ytRuns.some((r) => r.status === 'ok')
    ? 'ok'
    : ytRuns.every((r) => r.status === 'skipped')
      ? 'skipped'
      : ytRuns.some((r) => r.status === 'failed')
        ? 'failed'
        : 'empty';
  const latestYtRun = findLatestOkRun(ytRuns) ?? ytRuns[ytRuns.length - 1];

  // ── 2. Opportunity Radar (Multi-run preserved with STRICT per-run baseline separation) ──
  const radarRunInputs: readonly RadarRunInput[] =
    input.radarRuns && input.radarRuns.length > 0
      ? input.radarRuns
      : [
          {
            query: input.radarQuery ?? '',
            options: input.radarOptions,
            analysis: input.radarAnalysis ?? null,
            fromCache: input.radarFromCache,
            error: input.radarError,
            skippedReason: input.radarSkippedReason,
            retrievedAt: collectedAt,
          },
        ];

  const radarRuns: OpportunityRadarRunRecord[] = radarRunInputs.map((run, index) => {
    const runAt = run.retrievedAt ?? collectedAt;
    const runQuery = run.query ?? '';
    const mapped = mapRadarCandidates(run.analysis, runQuery, runAt, radarLimit);
    const status: EngineRunStatus = run.skippedReason
      ? 'skipped'
      : run.error && mapped.totalAvailable === 0
        ? 'failed'
        : mapped.totalAvailable > 0
          ? 'ok'
          : 'empty';
    return {
      runIndex: index + 1,
      runId: `radar_r${index + 1}_${runAt}`,
      status,
      query: runQuery,
      options: safeOptionsRecord(run.options),
      ...(run.requestedOptions ? { requestedOptions: run.requestedOptions } : {}),
      ...(run.executionSource ? { executionSource: run.executionSource } : {}),
      methodology: RADAR_METHODOLOGY,
      sampleConfidence: run.analysis?.sampleConfidence,
      medianViews: finiteOrNull(run.analysis?.medianViews),
      medianViewsPerDay: roundOrNull(run.analysis?.medianViewsPerDay, 1),
      avgEngagementPct: roundOrNull(run.analysis?.avgEngagementPct, 2),
      marketSignal: run.analysis?.marketSignal
        ? `${run.analysis.marketSignal.label}: ${run.analysis.marketSignal.rationale}`
        : undefined,
      retrievedAt: runAt,
      fromCache: Boolean(run.fromCache),
      totalAvailable: mapped.totalAvailable,
      includedCount: mapped.records.length,
      omittedCount: mapped.omittedCount,
      error: run.error || run.skippedReason || undefined,
      records: mapped.records.map((rec) => ({ ...rec, runIndex: index + 1 })),
    };
  });

  // Preserve every run's own record annotations; keep primary records from highest-count/latest run or deduped across runs while `runs[]` holds exact per-run baselines.
  const allRadarRecords: OpportunityRadarEngineRecord[] = [];
  const seenRadarPairs = new Set<string>();
  for (const run of radarRuns) {
    for (const r of run.records) {
      const pairKey = `${r.videoId}::${r.runIndex ?? run.runIndex}::${(r.query ?? '').toLowerCase()}`;
      if (seenRadarPairs.has(pairKey)) continue;
      seenRadarPairs.add(pairKey);
      allRadarRecords.push(r);
    }
  }
  const radarOmitted = radarRuns.reduce((sum, r) => sum + r.omittedCount, 0);
  const radarTotal = Math.max(allRadarRecords.length, allRadarRecords.length + radarOmitted);
  const radarStatus: EngineRunStatus = radarRuns.some((r) => r.status === 'ok')
    ? 'ok'
    : radarRuns.every((r) => r.status === 'skipped')
      ? 'skipped'
      : radarRuns.some((r) => r.status === 'failed')
        ? 'failed'
        : 'empty';
  const primaryRadarRun = findLatestOkRun(radarRuns);

  // ── 3. Python Scout (Multi-run preserved + ALL returned Title-Case and custom columns) ──
  const pyRunInputs: readonly PythonRunInput[] =
    input.pythonRuns && input.pythonRuns.length > 0
      ? input.pythonRuns
      : [
          {
            topic: input.pythonTopic ?? '',
            options: input.pythonOptions,
            response: input.pythonResponse ?? null,
            fromCache: input.pythonFromCache,
            error: input.pythonError,
            skippedReason: input.pythonSkippedReason,
            retrievedAt: collectedAt,
          },
        ];

  const pyRuns: PythonScoutRunRecord[] = pyRunInputs.map((run, index) => {
    const runAt = run.retrievedAt ?? collectedAt;
    const pyRows = run.response?.rows ?? [];
    const totalAvailable = pyRows.length;
    const records: Array<Record<string, unknown>> = pyRows
      .slice(0, pythonLimit)
      .map((row) => ({ ...row }));
    const omittedCount = Math.max(0, totalAvailable - records.length);
    const status: EngineRunStatus = run.skippedReason
      ? 'skipped'
      : run.error && totalAvailable === 0
        ? 'failed'
        : run.response && !run.response.ok && totalAvailable === 0
          ? 'failed'
          : totalAvailable > 0
            ? 'ok'
            : run.response
              ? 'empty'
              : 'skipped';
    return {
      runIndex: index + 1,
      status,
      topic: run.topic,
      options: run.options,
      ...(run.requestedOptions ? { requestedOptions: run.requestedOptions } : {}),
      ...(run.executionSource ? { executionSource: run.executionSource } : {}),
      ok: Boolean(run.response?.ok),
      retrievedAt: runAt,
      fromCache: Boolean(run.fromCache),
      totalAvailable,
      includedCount: records.length,
      omittedCount,
      warnings: run.response?.warnings ?? [],
      error: run.error || run.response?.error || undefined,
      skippedReason: run.skippedReason,
      workbookFileName: run.response?.workbookFileName ?? null,
      quota: run.response?.quota ?? null,
      columns: collectColumnsFromRows(records),
      records,
    };
  });

  const combinedPyRecords: Array<Record<string, unknown>> = [];
  const seenPyKeys = new Set<string>();
  for (const run of pyRuns) {
    for (const row of run.records) {
      const id = strCell(row['Video ID'] ?? row.video_id ?? row.videoId ?? row.id);
      const title = strCell(row['Title'] ?? row.title);
      const k = id ? `id:${id}` : title ? `t:${title}` : JSON.stringify(row);
      if (seenPyKeys.has(k)) continue;
      seenPyKeys.add(k);
      combinedPyRecords.push({ ...row });
    }
  }
  const uniquePyInputKeys = new Set<string>();
  for (const runInput of pyRunInputs) {
    for (const row of runInput.response?.rows ?? []) {
      const id = strCell(row['Video ID'] ?? row.video_id ?? row.videoId ?? row.id);
      const title = strCell(row['Title'] ?? row.title);
      const k = id ? `id:${id}` : title ? `t:${title}` : JSON.stringify(row);
      uniquePyInputKeys.add(k);
    }
  }
  const pyTotal =
    uniquePyInputKeys.size > 0
      ? Math.max(uniquePyInputKeys.size, combinedPyRecords.length)
      : combinedPyRecords.length;
  const pyOmitted = Math.max(0, pyTotal - combinedPyRecords.length);
  const pyStatus: EngineRunStatus = pyRuns.some((r) => r.status === 'ok')
    ? 'ok'
    : pyRuns.every((r) => r.status === 'skipped')
      ? 'skipped'
      : pyRuns.some((r) => r.status === 'failed')
        ? 'failed'
        : 'empty';
  const primaryPyRun = findLatestOkRun(pyRuns);
  const combinedPyWarnings = Array.from(new Set(pyRuns.flatMap((r) => r.warnings)));

  // ── 4. Channel Analyzer (Multi-run preserved + full channel & per-video metrics) ──
  const chRunInputs: readonly ChannelRunInput[] =
    input.channelRuns && input.channelRuns.length > 0
      ? input.channelRuns
      : [
          {
            targets: input.channelTargets ?? [],
            analyses: input.channelAnalyses,
            fromCache: input.channelFromCache,
            errors: input.channelErrors ?? [],
            skippedReason: input.channelSkippedReason,
            retrievedAt: collectedAt,
          },
        ];

  const chRuns: ChannelAnalyzerRunRecord[] = chRunInputs.map((run, index) => {
    const runAt = run.retrievedAt ?? collectedAt;
    const totalAvailable = run.analyses.length;
    const channels = mapChannelAnalyses(run.analyses, runAt, MAX_CHANNELS_IN_SNAPSHOT);
    const omittedCount = Math.max(0, totalAvailable - channels.length);
    const runErrors = [...(run.errors ?? [])];
    const runTargets = [...(run.targets ?? [])];
    const status: EngineRunStatus = run.skippedReason
      ? 'skipped'
      : totalAvailable > 0
        ? 'ok'
        : runErrors.length > 0
          ? 'failed'
          : 'empty';
    return {
      runIndex: index + 1,
      status,
      targetIds: runTargets,
      ...(run.executionSource ? { executionSource: run.executionSource } : {}),
      retrievedAt: runAt,
      fromCache: Boolean(run.fromCache),
      totalAvailable,
      includedCount: channels.length,
      omittedCount,
      errors: runErrors,
      channels,
    };
  });

  const combinedChannels: ChannelAnalyzerEngineRecord[] = [];
  const seenChannelIds = new Set<string>();
  for (const run of chRuns) {
    for (const ch of run.channels) {
      if (seenChannelIds.has(ch.channelId)) continue;
      seenChannelIds.add(ch.channelId);
      combinedChannels.push(ch);
    }
  }
  const chTotal = combinedChannels.length;
  const chOmitted = chRuns.reduce((sum, r) => sum + r.omittedCount, 0);
  const chStatus: EngineRunStatus = chRuns.some((r) => r.status === 'ok')
    ? 'ok'
    : chRuns.every((r) => r.status === 'skipped')
      ? 'skipped'
      : chRuns.some((r) => r.status === 'failed')
        ? 'failed'
        : 'empty';
  const combinedChTargets = Array.from(new Set(chRuns.flatMap((r) => r.targetIds)));
  const combinedChErrors = Array.from(new Set(chRuns.flatMap((r) => r.errors)));

  // ── 5. Video Intelligence ──
  const viRecords = [...(input.videoIntelligence ?? [])];
  const viErrors = [...(input.videoIntelligenceErrors ?? [])];
  const viStatus: EngineRunStatus =
    viRecords.length > 0 ? 'ok' : viErrors.length > 0 ? 'failed' : 'skipped';

  const cacheFlags = [
    ytStatus === 'ok' ? ytRuns.every((r) => r.fromCache) : null,
    radarStatus === 'ok' ? radarRuns.every((r) => r.fromCache) : null,
    pyStatus === 'ok' ? pyRuns.every((r) => r.fromCache) : null,
    chStatus === 'ok' ? chRuns.every((r) => r.fromCache) : null,
  ].filter((x): x is boolean => x !== null);

  const freshness: 'live' | 'cached' | 'mixed' | 'unavailable' =
    cacheFlags.length === 0
      ? 'unavailable'
      : cacheFlags.every(Boolean)
        ? 'cached'
        : cacheFlags.some(Boolean)
          ? 'mixed'
          : 'live';

  return {
    ...(input.planRequestId ? { planRequestId: input.planRequestId } : {}),
    ...(input.planFingerprint ? { planFingerprint: input.planFingerprint } : {}),
    ...(input.planSource ? { planSource: input.planSource } : {}),
    collectedAt,
    freshness,
    youtubeSearch: {
      status: ytStatus,
      query: latestYtRun?.query ?? input.youtubeQuery ?? '',
      options: latestYtRun?.options ?? safeOptionsRecord(input.youtubeOptions),
      retrievedAt: latestYtRun?.retrievedAt ?? collectedAt,
      fromCache: ytRuns.length > 0 && ytRuns.every((r) => r.fromCache),
      totalAvailable: ytTotal,
      includedCount: allYtRecords.length,
      omittedCount: ytOmitted,
      selectionRule:
        ytOmitted > 0
          ? `Top ${allYtRecords.length} across ${ytRuns.length} run(s) by YouTube relevance rank (omitted ${ytOmitted}).`
          : undefined,
      error:
        ytRuns
          .map((r) => r.error)
          .filter(Boolean)
          .join(' ; ') || undefined,
      records: allYtRecords,
      runs: ytRuns,
    },
    opportunityRadar: {
      status: radarStatus,
      query: primaryRadarRun?.query ?? input.radarQuery ?? '',
      options: primaryRadarRun?.options ?? safeOptionsRecord(input.radarOptions),
      methodology: RADAR_METHODOLOGY,
      sampleConfidence: primaryRadarRun?.sampleConfidence,
      medianViews: primaryRadarRun?.medianViews ?? null,
      medianViewsPerDay: primaryRadarRun?.medianViewsPerDay ?? null,
      avgEngagementPct: primaryRadarRun?.avgEngagementPct ?? null,
      marketSignal: primaryRadarRun?.marketSignal,
      baseline: primaryRadarRun
        ? {
            runId:
              primaryRadarRun.runId ??
              `radar_r${primaryRadarRun.runIndex}_${primaryRadarRun.retrievedAt}`,
            query: primaryRadarRun.query,
            methodology: primaryRadarRun.methodology,
            sampleConfidence: primaryRadarRun.sampleConfidence,
            medianViews: primaryRadarRun.medianViews,
            medianViewsPerDay: primaryRadarRun.medianViewsPerDay,
            sampleSize: primaryRadarRun.totalAvailable,
            retrievedAt: primaryRadarRun.retrievedAt,
          }
        : undefined,
      retrievedAt: primaryRadarRun?.retrievedAt ?? collectedAt,
      fromCache: radarRuns.length > 0 && radarRuns.every((r) => r.fromCache),
      totalAvailable: radarTotal,
      includedCount: allRadarRecords.length,
      omittedCount: radarOmitted,
      selectionRule:
        radarOmitted > 0
          ? `Top ${allRadarRecords.length} sorted by momentumScore per run across ${radarRuns.length} run(s) (omitted ${radarOmitted}).`
          : undefined,
      error:
        radarRuns
          .map((r) => r.error)
          .filter(Boolean)
          .join(' ; ') || undefined,
      records: allRadarRecords,
      runs: radarRuns,
    },
    pythonScout: {
      status: pyStatus,
      topic: primaryPyRun?.topic ?? input.pythonTopic ?? '',
      options: primaryPyRun?.options ?? input.pythonOptions,
      ok: pyRuns.some((r) => r.ok),
      retrievedAt: primaryPyRun?.retrievedAt ?? collectedAt,
      fromCache: pyRuns.length > 0 && pyRuns.every((r) => r.fromCache),
      totalAvailable: pyTotal,
      includedCount: combinedPyRecords.length,
      omittedCount: pyOmitted,
      selectionRule:
        pyOmitted > 0
          ? `First ${combinedPyRecords.length} rows in Python Scout sort order (omitted ${pyOmitted}).`
          : undefined,
      warnings: combinedPyWarnings,
      error:
        pyRuns
          .map((r) => r.error)
          .filter(Boolean)
          .join(' ; ') || undefined,
      skippedReason:
        pyStatus === 'skipped'
          ? (primaryPyRun?.skippedReason ?? input.pythonSkippedReason)
          : undefined,
      workbookFileName: primaryPyRun?.workbookFileName ?? null,
      quota: primaryPyRun?.quota ?? null,
      columns: collectColumnsFromRows(combinedPyRecords),
      records: combinedPyRecords,
      runs: pyRuns,
    },
    channelAnalyzer: {
      status: chStatus,
      targetIds: combinedChTargets,
      ...(input.channelOptions ? { options: input.channelOptions } : {}),
      retrievedAt: chRuns[chRuns.length - 1]?.retrievedAt ?? collectedAt,
      fromCache: chRuns.length > 0 && chRuns.every((r) => r.fromCache),
      totalAvailable: chTotal,
      includedCount: combinedChannels.length,
      omittedCount: chOmitted,
      errors: combinedChErrors,
      channels: combinedChannels,
      runs: chRuns,
    },
    ...(viRecords.length > 0 || viErrors.length > 0
      ? {
          videoIntelligence: {
            status: viStatus,
            records: viRecords,
            errors: viErrors,
          },
        }
      : {}),
  };
}

export interface CollectSnapshotUrlsOptions {
  excludeVideoIds?: ReadonlySet<string>;
  excludeChannelIds?: ReadonlySet<string>;
  excludeUrls?: ReadonlySet<string>;
  /** Accepted IDs take precedence so a valid record is never accidentally dropped. */
  acceptedVideoIds?: ReadonlySet<string>;
  acceptedChannelIds?: ReadonlySet<string>;
}

function normalizeUrlForFilter(url: string): string {
  return url.trim().toLowerCase().replace(/\/+$/, '');
}

export function collectSnapshotUrls(
  snapshot: FourEngineResearchSnapshot | undefined,
  options: CollectSnapshotUrlsOptions = {},
): string[] {
  if (!snapshot) return [];
  const exVid = options.excludeVideoIds;
  const exCh = options.excludeChannelIds;
  const exUrlNorm =
    options.excludeUrls && options.excludeUrls.size > 0
      ? new Set(Array.from(options.excludeUrls, normalizeUrlForFilter))
      : undefined;
  const accVid = options.acceptedVideoIds;
  const accCh = options.acceptedChannelIds;

  const isVideoExcluded = (videoId?: string | null, channelId?: string | null): boolean => {
    const vid = videoId?.trim() ?? '';
    if (vid && accVid?.has(vid)) return false;
    if (vid && exVid?.has(vid)) return true;
    const ch = channelId?.trim() ?? '';
    if (ch && !accCh?.has(ch) && exCh?.has(ch)) return true;
    return false;
  };
  const isChannelExcluded = (channelId?: string | null): boolean => {
    const ch = channelId?.trim() ?? '';
    if (!ch) return false;
    if (accCh?.has(ch)) return false;
    return Boolean(exCh?.has(ch));
  };
  const isUrlExcluded = (rawUrl: string): boolean => {
    if (!exUrlNorm) return false;
    return exUrlNorm.has(normalizeUrlForFilter(rawUrl));
  };

  const urls: string[] = [];
  const push = (rawUrl: string | undefined | null) => {
    const clean = typeof rawUrl === 'string' ? rawUrl.trim() : '';
    if (!clean || isUrlExcluded(clean)) return;
    urls.push(clean);
  };

  const scanYt = (records: readonly YouTubeSearchEngineRecord[] | undefined | null) => {
    if (!Array.isArray(records)) return;
    for (const v of records) {
      if (!v || typeof v !== 'object') continue;
      if (isVideoExcluded(v.videoId, v.channelId)) continue;
      push(v.url);
    }
  };
  scanYt(snapshot.youtubeSearch?.records);
  for (const run of snapshot.youtubeSearch?.runs ?? []) scanYt(run?.records);

  const scanRadar = (records: readonly OpportunityRadarEngineRecord[] | undefined | null) => {
    if (!Array.isArray(records)) return;
    for (const r of records) {
      if (!r || typeof r !== 'object') continue;
      if (isVideoExcluded(r.videoId, r.channelId)) continue;
      push(r.url);
    }
  };
  scanRadar(snapshot.opportunityRadar?.records);
  for (const run of snapshot.opportunityRadar?.runs ?? []) scanRadar(run?.records);

  const collectPythonRows = (rows: ReadonlyArray<Record<string, unknown>> | undefined | null) => {
    if (!Array.isArray(rows)) return;
    for (const row of rows) {
      if (!row || typeof row !== 'object') continue;
      const vidRaw = row['Video ID'] ?? row.video_id ?? row.videoId ?? row.id;
      const vid = typeof vidRaw === 'string' ? vidRaw.trim() : '';
      const chRaw = row['Channel ID'] ?? row.channel_id ?? row.channelId;
      const chId = typeof chRaw === 'string' ? chRaw.trim() : '';
      if (isVideoExcluded(vid, chId)) continue;
      const rawUrl = row['Video Link'] ?? row.url ?? row.URL ?? row.video_url ?? row.videoUrl;
      if (typeof rawUrl === 'string' && /^https?:\/\//i.test(rawUrl.trim())) {
        push(rawUrl.trim());
      }
      if (vid && /^[A-Za-z0-9_-]{6,20}$/.test(vid)) {
        push(`https://www.youtube.com/watch?v=${vid}`);
      }
    }
  };
  collectPythonRows(snapshot.pythonScout?.records);
  for (const run of snapshot.pythonScout?.runs ?? []) {
    collectPythonRows(run?.records);
  }
  for (const ch of Array.isArray(snapshot.channelAnalyzer?.channels)
    ? snapshot.channelAnalyzer.channels
    : []) {
    if (!ch || typeof ch !== 'object') continue;
    if (isChannelExcluded(ch.channelId)) continue;
    push(`https://www.youtube.com/channel/${ch.channelId}`);
    for (const o of Array.isArray(ch.topOutliers) ? ch.topOutliers : []) {
      if (!o || typeof o !== 'object') continue;
      if (isVideoExcluded(o.videoId, ch.channelId)) continue;
      push(o.url);
    }
    for (const v of ch.analyzedVideos ?? []) {
      if (isVideoExcluded(v.videoId, ch.channelId)) continue;
      push(`https://www.youtube.com/watch?v=${v.videoId}`);
    }
  }
  for (const vi of snapshot.videoIntelligence?.records ?? []) {
    if (!vi || typeof vi !== 'object') continue;
    if (isVideoExcluded(vi.videoId)) continue;
    if (vi.url) push(vi.url);
  }
  return Array.from(new Set(urls));
}

function englishSkippedReason(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  return toEnglishPromptDiagnostic(raw) || 'Engine skipped in local session.';
}

function englishDiagnosticText(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  return toEnglishPromptDiagnostic(raw) || 'Diagnostic note recorded in local session.';
}

function englishDiagnosticList(items?: readonly string[]): string[] {
  if (!Array.isArray(items)) return [];
  return items.map(
    (item) => toEnglishPromptDiagnostic(item) || 'Diagnostic note recorded in local session.',
  );
}

const ANALYZED_VIDEO_COLUMNS = [
  'videoId',
  'title',
  'publishedAt',
  'durationSeconds',
  'viewCount',
  'viewsPerDay',
  'outlierRatio',
  'contentType',
] as const;

export const MAX_EXTERNAL_AI_ANALYZED_VIDEOS_PER_CHANNEL = 40;
const MAX_EXTERNAL_AI_EXTRA_BREAKOUTS = 24;

function compactChannelSnapshotForExternalAi(
  ch: FourEngineResearchSnapshot['channelAnalyzer']['channels'][number],
) {
  const { analyzedVideos, ...rest } = ch;
  if (!analyzedVideos || analyzedVideos.length === 0) {
    return rest;
  }

  let selected = analyzedVideos;
  let omittedCount = 0;

  if (analyzedVideos.length > MAX_EXTERNAL_AI_ANALYZED_VIDEOS_PER_CHANNEL) {
    const selectedMap = new Map<string, (typeof analyzedVideos)[number]>();
    const topOutlierIds = new Set((rest.topOutliers ?? []).map((o) => o.videoId));

    // 1. Always preserve every video referenced in topOutliers
    for (const v of analyzedVideos) {
      if (topOutlierIds.has(v.videoId)) {
        selectedMap.set(v.videoId, v);
      }
    }

    // 2. Preserve high-signal breakouts (outlierRatio >= 1.5), ranked highest first
    const breakouts = analyzedVideos
      .filter(
        (v) =>
          !selectedMap.has(v.videoId) &&
          typeof v.outlierRatio === 'number' &&
          Number.isFinite(v.outlierRatio) &&
          v.outlierRatio >= 1.5,
      )
      .sort((a, b) => (b.outlierRatio ?? 0) - (a.outlierRatio ?? 0))
      .slice(0, MAX_EXTERNAL_AI_EXTRA_BREAKOUTS);
    for (const v of breakouts) {
      selectedMap.set(v.videoId, v);
    }

    // 3. Fill remaining budget up to cap with half top-viewed, half most-recent baseline uploads
    const remainingBudget = Math.max(
      0,
      MAX_EXTERNAL_AI_ANALYZED_VIDEOS_PER_CHANNEL - selectedMap.size,
    );
    if (remainingBudget > 0) {
      const restPool = analyzedVideos.filter((v) => !selectedMap.has(v.videoId));
      const topViewedTarget = Math.ceil(remainingBudget / 2);
      const byViews = [...restPool].sort((a, b) => (b.viewCount ?? 0) - (a.viewCount ?? 0));
      for (const v of byViews) {
        if (
          selectedMap.size >=
          MAX_EXTERNAL_AI_ANALYZED_VIDEOS_PER_CHANNEL - Math.floor(remainingBudget / 2)
        ) {
          break;
        }
        selectedMap.set(v.videoId, v);
      }
      const byRecent = [...restPool]
        .filter((v) => !selectedMap.has(v.videoId))
        .sort((a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0));
      for (const v of byRecent) {
        if (selectedMap.size >= MAX_EXTERNAL_AI_ANALYZED_VIDEOS_PER_CHANNEL) break;
        selectedMap.set(v.videoId, v);
      }
      // If fewer recent existed, backfill from topViewed
      if (selectedMap.size < MAX_EXTERNAL_AI_ANALYZED_VIDEOS_PER_CHANNEL && topViewedTarget > 0) {
        for (const v of byViews) {
          if (selectedMap.size >= MAX_EXTERNAL_AI_ANALYZED_VIDEOS_PER_CHANNEL) break;
          if (!selectedMap.has(v.videoId)) selectedMap.set(v.videoId, v);
        }
      }
    }

    selected = Array.from(selectedMap.values()).sort(
      (a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0),
    );
    omittedCount = Math.max(0, analyzedVideos.length - selected.length);
  }

  return {
    ...rest,
    analyzedVideosColumns: ANALYZED_VIDEO_COLUMNS,
    ...(omittedCount > 0
      ? {
          analyzedVideosTotalCount: analyzedVideos.length,
          analyzedVideosOmittedCount: omittedCount,
          analyzedVideosSelectionRule:
            'All topOutliers + outlierRatio>=1.5 breakouts (up to 24 extra) + top viewed & most recent baseline uploads; full channel statistics remain exact.',
        }
      : {}),
    analyzedVideosCompact: selected.map((v) => [
      v.videoId,
      v.title,
      v.publishedAt,
      v.durationSeconds,
      v.viewCount,
      v.viewsPerDay,
      v.outlierRatio,
      v.contentType,
    ]),
  };
}

export function formatFourEngineSnapshotForExternalAi(
  snapshot: FourEngineResearchSnapshot,
): string {
  const ytHasRuns = Boolean(snapshot.youtubeSearch.runs && snapshot.youtubeSearch.runs.length > 0);
  const radarHasRuns = Boolean(
    snapshot.opportunityRadar.runs && snapshot.opportunityRadar.runs.length > 0,
  );
  const pyHasRuns = Boolean(snapshot.pythonScout.runs && snapshot.pythonScout.runs.length > 0);
  const chHasRuns = Boolean(
    snapshot.channelAnalyzer.runs && snapshot.channelAnalyzer.runs.length > 0,
  );

  const payload = {
    collectedAt: snapshot.collectedAt,
    freshness: snapshot.freshness,
    engine1_youtubeSearch: {
      status: snapshot.youtubeSearch.status,
      query: snapshot.youtubeSearch.query,
      options: snapshot.youtubeSearch.options,
      fromCache: snapshot.youtubeSearch.fromCache,
      totalAvailable: snapshot.youtubeSearch.totalAvailable,
      includedCount: snapshot.youtubeSearch.includedCount,
      omittedCount: snapshot.youtubeSearch.omittedCount,
      selectionRule: snapshot.youtubeSearch.selectionRule,
      error: englishDiagnosticText(snapshot.youtubeSearch.error),
      ...(ytHasRuns
        ? {
            recordStorage: 'per_run_only',
            runs: snapshot.youtubeSearch.runs?.map((run) => ({
              ...run,
              error: englishDiagnosticText(run.error),
            })),
          }
        : {
            records: snapshot.youtubeSearch.records,
          }),
    },
    engine2_opportunityRadar: {
      status: snapshot.opportunityRadar.status,
      query: snapshot.opportunityRadar.query,
      ...(snapshot.opportunityRadar.options ? { options: snapshot.opportunityRadar.options } : {}),
      methodology: snapshot.opportunityRadar.methodology,
      sampleConfidence: snapshot.opportunityRadar.sampleConfidence,
      medianViews: snapshot.opportunityRadar.medianViews,
      medianViewsPerDay: snapshot.opportunityRadar.medianViewsPerDay,
      avgEngagementPct: snapshot.opportunityRadar.avgEngagementPct,
      marketSignal: snapshot.opportunityRadar.marketSignal,
      fromCache: snapshot.opportunityRadar.fromCache,
      totalAvailable: snapshot.opportunityRadar.totalAvailable,
      includedCount: snapshot.opportunityRadar.includedCount,
      omittedCount: snapshot.opportunityRadar.omittedCount,
      selectionRule: snapshot.opportunityRadar.selectionRule,
      error: englishDiagnosticText(snapshot.opportunityRadar.error),
      ...(radarHasRuns
        ? {
            recordStorage: 'per_run_only',
            runs: snapshot.opportunityRadar.runs?.map((run) => ({
              ...run,
              error: englishDiagnosticText(run.error),
            })),
          }
        : {
            records: snapshot.opportunityRadar.records,
          }),
    },
    engine3_pythonScout: {
      status: snapshot.pythonScout.status,
      topic: snapshot.pythonScout.topic,
      ...(snapshot.pythonScout.options ? { options: snapshot.pythonScout.options } : {}),
      ok: snapshot.pythonScout.ok,
      fromCache: snapshot.pythonScout.fromCache,
      totalAvailable: snapshot.pythonScout.totalAvailable,
      includedCount: snapshot.pythonScout.includedCount,
      omittedCount: snapshot.pythonScout.omittedCount,
      selectionRule: snapshot.pythonScout.selectionRule,
      skippedReason: englishSkippedReason(snapshot.pythonScout.skippedReason),
      workbookFileName: snapshot.pythonScout.workbookFileName,
      quota: snapshot.pythonScout.quota,
      columns: snapshot.pythonScout.columns,
      error: englishDiagnosticText(snapshot.pythonScout.error),
      warnings: englishDiagnosticList(snapshot.pythonScout.warnings),
      ...(pyHasRuns
        ? {
            recordStorage: 'per_run_only',
            runs: snapshot.pythonScout.runs?.map((run) => ({
              ...run,
              skippedReason: englishSkippedReason(run.skippedReason),
              error: englishDiagnosticText(run.error),
              warnings: englishDiagnosticList(run.warnings),
            })),
          }
        : {
            records: snapshot.pythonScout.records,
          }),
    },
    engine4_channelAnalyzer: {
      status: snapshot.channelAnalyzer.status,
      targetIds: snapshot.channelAnalyzer.targetIds,
      ...(snapshot.channelAnalyzer.options ? { options: snapshot.channelAnalyzer.options } : {}),
      fromCache: snapshot.channelAnalyzer.fromCache,
      totalAvailable: snapshot.channelAnalyzer.totalAvailable,
      includedCount: snapshot.channelAnalyzer.includedCount,
      omittedCount: snapshot.channelAnalyzer.omittedCount,
      errors: englishDiagnosticList(snapshot.channelAnalyzer.errors),
      ...(chHasRuns
        ? {
            recordStorage: 'per_run_only',
            runs: snapshot.channelAnalyzer.runs?.map((run) => ({
              ...run,
              errors: englishDiagnosticList(run.errors),
              channels: run.channels.map(compactChannelSnapshotForExternalAi),
            })),
          }
        : {
            channels: snapshot.channelAnalyzer.channels.map(compactChannelSnapshotForExternalAi),
          }),
    },
    ...(snapshot.videoIntelligence
      ? {
          videoIntelligence: snapshot.videoIntelligence,
        }
      : {}),
  };
  return JSON.stringify(payload);
}

function formatPythonCell(v: unknown): string {
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') {
    return String(v);
  }
  try {
    return JSON.stringify(v) ?? '';
  } catch {
    return '';
  }
}

function formatOptionsInline(options: Record<string, unknown> | undefined): string {
  if (!options) return '';
  const bits = Object.entries(options)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${k}=${String(v)}`);
  return bits.length > 0 ? ` (${bits.join(', ')})` : '';
}

export interface FormatFourEngineSnapshotPromptOptions {
  /**
   * When true, renders a high-signal compact benchmark digest for the final script prompt
   * (prioritizing curated/accepted records and bounding per-engine lists to prevent >48k bloat)
   * while preserving every summary metric and verified URL provenance.
   */
  compactForScriptPrompt?: boolean;
  /**
   * Even tighter caps when total assembled prompt still exceeds budget at standard compaction.
   */
  tightCompact?: boolean;
  acceptedVideoIds?: ReadonlySet<string>;
  acceptedChannelIds?: ReadonlySet<string>;
  rejectedVideoIds?: ReadonlySet<string>;
  rejectedChannelIds?: ReadonlySet<string>;
}

export function formatFourEngineSnapshotForPrompt(
  snapshot: FourEngineResearchSnapshot,
  options: FormatFourEngineSnapshotPromptOptions = {},
): string[] {
  const compact = Boolean(options.compactForScriptPrompt || options.tightCompact);
  const tight = Boolean(options.tightCompact);
  const rejectedVidSet = options.rejectedVideoIds;
  const rejectedChSet = options.rejectedChannelIds;
  const acceptedVidSet = options.acceptedVideoIds;
  const acceptedChSet = options.acceptedChannelIds;
  let excludedNoiseCount = 0;

  const isVideoRejected = (videoId?: string | null, channelId?: string | null): boolean => {
    const vid = videoId?.trim() ?? '';
    if (vid && acceptedVidSet?.has(vid)) return false;
    if (vid && rejectedVidSet?.has(vid)) return true;
    const ch = channelId?.trim() ?? '';
    if (ch && !acceptedChSet?.has(ch) && rejectedChSet?.has(ch)) return true;
    return false;
  };
  const isChannelRejected = (channelId?: string | null): boolean => {
    const ch = channelId?.trim() ?? '';
    if (!ch || acceptedChSet?.has(ch)) return false;
    return Boolean(rejectedChSet?.has(ch));
  };
  const filterRejected = <T>(items: readonly T[], predicate: (item: T) => boolean): T[] => {
    const out: T[] = [];
    for (const item of items) {
      if (predicate(item)) {
        excludedNoiseCount += 1;
        continue;
      }
      out.push(item);
    }
    return out;
  };

  const ytRuns = snapshot.youtubeSearch.runs;
  const radarRuns = snapshot.opportunityRadar.runs;
  const pyRuns = snapshot.pythonScout.runs;

  const capList = <T>(
    items: readonly T[],
    getId: (item: T) => string,
    acceptedIds: ReadonlySet<string> | undefined,
    maxCount: number,
  ): { shown: T[]; omitted: number } => {
    if (!compact || items.length <= maxCount) {
      return { shown: [...items], omitted: 0 };
    }
    if (acceptedIds && acceptedIds.size > 0) {
      const accepted = items.filter((it) => acceptedIds.has(getId(it)));
      const rest = items.filter((it) => !acceptedIds.has(getId(it)));
      const merged = [...accepted, ...rest].slice(0, maxCount);
      return {
        shown: merged,
        omitted: Math.max(0, items.length - merged.length),
      };
    }
    return {
      shown: items.slice(0, maxCount),
      omitted: items.length - maxCount,
    };
  };

  const ytReqCount =
    typeof snapshot.youtubeSearch.options?.count === 'number'
      ? `, requested=${snapshot.youtubeSearch.options.count}`
      : '';
  const radarReqCount =
    typeof snapshot.opportunityRadar.options?.count === 'number'
      ? `, requested=${snapshot.opportunityRadar.options.count}`
      : '';
  const pyReqCount =
    typeof snapshot.pythonScout.options?.maxResults === 'number'
      ? `, requested=${snapshot.pythonScout.options.maxResults}`
      : '';
  const chReqBits = [
    typeof snapshot.channelAnalyzer.options?.maxTargets === 'number'
      ? `requestedTargets=${snapshot.channelAnalyzer.options.maxTargets}`
      : '',
    typeof snapshot.channelAnalyzer.options?.maxVideosPerChannel === 'number'
      ? `maxVideosPerChannel=${snapshot.channelAnalyzer.options.maxVideosPerChannel}`
      : '',
  ].filter(Boolean);
  const chReqSuffix = chReqBits.length > 0 ? `, ${chReqBits.join(', ')}` : '';

  const lines: string[] = [
    `_Snapshot collected: ${snapshot.collectedAt} · Freshness: ${snapshot.freshness} (missing metrics remain \`n/a\`, never zero; multi-run Radar baselines are kept strictly separate)._`,
    '',
    `#### A. YouTube Search Data (status: ${snapshot.youtubeSearch.status}, ${snapshot.youtubeSearch.includedCount}/${snapshot.youtubeSearch.totalAvailable} records${ytReqCount}${ytRuns && ytRuns.length > 1 ? ` across ${ytRuns.length} runs` : ''}${snapshot.youtubeSearch.fromCache ? ', CACHED' : ', LIVE'})`,
  ];

  if (snapshot.youtubeSearch.error) {
    lines.push(`- Note/Error: ${englishDiagnosticText(snapshot.youtubeSearch.error)}`);
  }
  if (snapshot.youtubeSearch.selectionRule) {
    lines.push(`- Selection rule: ${snapshot.youtubeSearch.selectionRule}`);
  }
  const ytPerRunCap = tight ? 4 : compact ? 8 : Number.POSITIVE_INFINITY;
  if (ytRuns && ytRuns.length > 1) {
    for (const run of ytRuns) {
      lines.push(
        `- **Run #${run.runIndex}** (status: ${run.status}, ${run.includedCount}/${run.totalAvailable}, ${run.fromCache ? 'CACHED' : 'LIVE'}${run.executionSource === 'user_override' ? ', USER_OVERRIDE' : ''}, retrieved: ${run.retrievedAt}, query: "${run.query}"${formatOptionsInline(run.options)}):`,
      );
      const filteredRunRecords = filterRejected(run.records, (r) =>
        isVideoRejected(r.videoId, r.channelId),
      );
      if (filteredRunRecords.length === 0) {
        lines.push(
          `  * No non-rejected records in this run${run.error ? ` (${englishDiagnosticText(run.error)})` : ''}.`,
        );
        continue;
      }
      const { shown, omitted } = capList(
        filteredRunRecords,
        (r) => r.videoId,
        options.acceptedVideoIds,
        ytPerRunCap,
      );
      for (let idx = 0; idx < shown.length; idx += 1) {
        const r = shown[idx];
        const rankLabel =
          typeof r.relevanceRank === 'number' && Number.isFinite(r.relevanceRank)
            ? r.relevanceRank
            : idx + 1;
        const velBits = [
          r.viewsPerDay !== null && r.viewsPerDay !== undefined
            ? `Views/Day: ${fmtDec(r.viewsPerDay, 1)}`
            : '',
          r.engagementRatePct !== null && r.engagementRatePct !== undefined
            ? `Eng: ${fmtDec(r.engagementRatePct, 2)}%`
            : '',
        ].filter(Boolean);
        lines.push(
          `  * #${rankLabel} **${r.title}** | ID: \`${r.videoId}\` | Channel: ${r.channel}${r.channelId ? ` (\`${r.channelId}\`)` : ''} | Views: ${fmtNum(r.views)}${r.likes !== null && r.likes !== undefined ? ` | Likes: ${fmtNum(r.likes)}` : ''}${r.comments !== null && r.comments !== undefined ? ` | Comments: ${fmtNum(r.comments)}` : ''}${velBits.length > 0 ? ` | ${velBits.join(' | ')}` : ''} | Subs: ${fmtNum(r.subscribers)} | Duration: ${r.duration ?? 'n/a'} | Date: ${r.publishedAt ?? 'n/a'} | ${r.url}`,
        );
      }
      if (omitted > 0) {
        lines.push(
          `  * _(+${omitted} additional lower-priority records retained in curated/session store)_`,
        );
      }
    }
  } else if (snapshot.youtubeSearch.records.length > 0) {
    lines.push(
      `- Query: "${snapshot.youtubeSearch.query}"${formatOptionsInline(snapshot.youtubeSearch.options)}`,
    );
    const filteredYtRecords = filterRejected(snapshot.youtubeSearch.records, (r) =>
      isVideoRejected(r.videoId, r.channelId),
    );
    const { shown, omitted } = capList(
      filteredYtRecords,
      (r) => r.videoId,
      options.acceptedVideoIds,
      tight ? 4 : compact ? 12 : Number.POSITIVE_INFINITY,
    );
    for (let idx = 0; idx < shown.length; idx += 1) {
      const r = shown[idx];
      const rankLabel =
        typeof r.relevanceRank === 'number' && Number.isFinite(r.relevanceRank)
          ? r.relevanceRank
          : idx + 1;
      const velBits = [
        r.viewsPerDay !== null && r.viewsPerDay !== undefined
          ? `Views/Day: ${fmtDec(r.viewsPerDay, 1)}`
          : '',
        r.engagementRatePct !== null && r.engagementRatePct !== undefined
          ? `Eng: ${fmtDec(r.engagementRatePct, 2)}%`
          : '',
      ].filter(Boolean);
      lines.push(
        `- #${rankLabel} **${r.title}** | ID: \`${r.videoId}\` | Channel: ${r.channel}${r.channelId ? ` (\`${r.channelId}\`)` : ''} | Views: ${fmtNum(r.views)}${r.likes !== null && r.likes !== undefined ? ` | Likes: ${fmtNum(r.likes)}` : ''}${r.comments !== null && r.comments !== undefined ? ` | Comments: ${fmtNum(r.comments)}` : ''}${velBits.length > 0 ? ` | ${velBits.join(' | ')}` : ''} | Subs: ${fmtNum(r.subscribers)} | Duration: ${r.duration ?? 'n/a'} | Date: ${r.publishedAt ?? 'n/a'} | ${r.url}`,
      );
    }
    if (shown.length === 0 && filteredYtRecords.length === 0) {
      lines.push('- All YouTube Search rows were filtered as rejected noise.');
    }
    if (omitted > 0) {
      lines.push(`- _(+${omitted} additional records summarized in curated shortlist)_`);
    }
  } else {
    lines.push('- No YouTube Search records collected.');
  }

  lines.push(
    '',
    `#### B. Opportunity Radar Data (status: ${snapshot.opportunityRadar.status}, ${snapshot.opportunityRadar.includedCount}/${snapshot.opportunityRadar.totalAvailable} records${radarReqCount}${radarRuns && radarRuns.length > 1 ? ` across ${radarRuns.length} independent runs` : ''}${snapshot.opportunityRadar.fromCache ? ', CACHED' : ', LIVE'})`,
    `- Methodology: ${snapshot.opportunityRadar.methodology}`,
  );
  if (snapshot.opportunityRadar.error) {
    lines.push(`- Note/Error: ${englishDiagnosticText(snapshot.opportunityRadar.error)}`);
  }
  if (snapshot.opportunityRadar.selectionRule) {
    lines.push(`- Selection rule: ${snapshot.opportunityRadar.selectionRule}`);
  }

  const renderRadarRecordLine = (r: OpportunityRadarEngineRecord, prefix: string) => {
    const extras: string[] = [];
    if (r.engagementRatePct !== null && r.engagementRatePct !== undefined) {
      extras.push(`Eng: ${fmtDec(r.engagementRatePct, 2)}%`);
    }
    if (r.contentType) extras.push(`Type: ${r.contentType}`);
    if (r.titleFormat) extras.push(`Format: ${r.titleFormat}`);
    if (r.scoreReasons && r.scoreReasons.length > 0) {
      extras.push(`Reasons: ${r.scoreReasons.slice(0, compact ? 2 : 5).join('; ')}`);
    }
    const relMedianText =
      typeof r.relativeToMedian === 'number' && Number.isFinite(r.relativeToMedian)
        ? `${fmtMult(r.relativeToMedian, 2)}${r.baselineKind ? ` (${r.baselineKind})` : ''}`
        : 'n/a';
    lines.push(
      `${prefix}**${r.title}** | ID: \`${r.videoId}\` | Channel: ${r.channel}${r.channelId ? ` (\`${r.channelId}\`)` : ''} | Views: ${fmtNum(r.views)} | Subs: ${fmtNum(r.subscribers)} | Views/Sub: ${fmtMult(r.viewsPerSub, 2)} | Views/Day: ${fmtDec(r.viewsPerDay, 1)} | Momentum: ${fmtDec(r.momentumScore, 1)} | Band: ${r.band ?? 'n/a'} | RelToMedian: ${relMedianText}${extras.length > 0 ? ` | ${extras.join(' | ')}` : ''} | Date: ${r.publishedAt ?? 'n/a'} | ${r.url}`,
    );
  };

  if (radarRuns && radarRuns.length > 1) {
    for (const run of radarRuns) {
      lines.push(
        `- **Radar Run #${run.runIndex}** (query: "${run.query}"${formatOptionsInline(run.options)} | status: ${run.status} | ${run.fromCache ? 'CACHED' : 'LIVE'}${run.executionSource === 'user_override' ? ' | USER_OVERRIDE' : ''} | retrieved: ${run.retrievedAt} | ${run.includedCount}/${run.totalAvailable}) — **Run Baseline:** Median Views: ${fmtNum(run.medianViews)} | Median Views/Day: ${fmtDec(run.medianViewsPerDay, 1)}${run.avgEngagementPct !== null && run.avgEngagementPct !== undefined ? ` | Avg Eng: ${fmtDec(run.avgEngagementPct, 2)}%` : ''} | Confidence: ${run.sampleConfidence ?? 'n/a'}${run.marketSignal ? ` | Market Signal: ${run.marketSignal}` : ''}`,
      );
      const filteredRadarRun = filterRejected(run.records, (r) =>
        isVideoRejected(r.videoId, r.channelId),
      );
      if (filteredRadarRun.length === 0) {
        lines.push(
          `  * No non-rejected Radar candidates in this run${run.error ? ` (${englishDiagnosticText(run.error)})` : ''}.`,
        );
        continue;
      }
      const { shown, omitted } = capList(
        filteredRadarRun,
        (r) => r.videoId,
        options.acceptedVideoIds,
        tight ? 4 : compact ? 8 : Number.POSITIVE_INFINITY,
      );
      for (const r of shown) {
        renderRadarRecordLine(r, '  * ');
      }
      if (omitted > 0) {
        lines.push(`  * _(+${omitted} additional radar rows retained in session store)_`);
      }
    }
  } else {
    lines.push(
      `- Query: "${snapshot.opportunityRadar.query}"${formatOptionsInline(snapshot.opportunityRadar.options)} | Sample Median Views: ${fmtNum(snapshot.opportunityRadar.medianViews)} | Median Views/Day: ${fmtDec(snapshot.opportunityRadar.medianViewsPerDay, 1)}${snapshot.opportunityRadar.avgEngagementPct !== null && snapshot.opportunityRadar.avgEngagementPct !== undefined ? ` | Avg Eng: ${fmtDec(snapshot.opportunityRadar.avgEngagementPct, 2)}%` : ''} | Confidence: ${snapshot.opportunityRadar.sampleConfidence ?? 'n/a'}${snapshot.opportunityRadar.marketSignal ? ` | Market Signal: ${snapshot.opportunityRadar.marketSignal}` : ''}`,
    );
    if (snapshot.opportunityRadar.records.length > 0) {
      const filteredRadar = filterRejected(snapshot.opportunityRadar.records, (r) =>
        isVideoRejected(r.videoId, r.channelId),
      );
      const { shown, omitted } = capList(
        filteredRadar,
        (r) => r.videoId,
        options.acceptedVideoIds,
        tight ? 4 : compact ? 12 : Number.POSITIVE_INFINITY,
      );
      for (const r of shown) {
        renderRadarRecordLine(r, '- ');
      }
      if (shown.length === 0 && filteredRadar.length === 0) {
        lines.push('- All Opportunity Radar rows were filtered as rejected noise.');
      }
      if (omitted > 0) {
        lines.push(`- _(+${omitted} additional radar candidates retained in session store)_`);
      }
    } else {
      lines.push('- No Opportunity Radar records collected.');
    }
  }

  lines.push(
    '',
    `#### C. Python Scout Data (status: ${snapshot.pythonScout.status}, ${snapshot.pythonScout.includedCount}/${snapshot.pythonScout.totalAvailable} rows${pyReqCount}${pyRuns && pyRuns.length > 1 ? ` across ${pyRuns.length} runs` : ''}${snapshot.pythonScout.fromCache ? ', CACHED' : ', LIVE'})`,
  );
  if (snapshot.pythonScout.skippedReason) {
    lines.push(`- Skipped: ${englishSkippedReason(snapshot.pythonScout.skippedReason)}`);
  }
  if (snapshot.pythonScout.error) {
    lines.push(`- Error: ${englishDiagnosticText(snapshot.pythonScout.error)}`);
  }
  if (snapshot.pythonScout.selectionRule) {
    lines.push(`- Selection rule: ${snapshot.pythonScout.selectionRule}`);
  }
  if (snapshot.pythonScout.workbookFileName || snapshot.pythonScout.quota) {
    const q = snapshot.pythonScout.quota;
    lines.push(
      `- Workbook: ${snapshot.pythonScout.workbookFileName ?? 'n/a'}${q ? ` | Quota used: ${q.searchCalls} search call(s), ${q.generalUnits} general unit(s)` : ''}`,
    );
  }
  if ((snapshot.pythonScout.warnings?.length ?? 0) > 0) {
    lines.push(
      `- Warnings: ${englishDiagnosticList((snapshot.pythonScout.warnings ?? []).slice(0, 4)).join(' ; ')}`,
    );
  }
  const renderPythonRows = (
    rows: ReadonlyArray<Record<string, unknown>>,
    prefix: string,
    maxRows = Number.POSITIVE_INFINITY,
  ) => {
    const slice = rows.slice(0, maxRows);
    const cellLimit = compact ? 180 : 600;
    for (const row of slice) {
      const pairs = Object.entries(row)
        .map(([k, v]) => [k, formatPythonCell(v)] as const)
        .filter(([, text]) => text !== '')
        .map(([k, text]) => `${k}: ${text.slice(0, cellLimit)}`);
      lines.push(`${prefix}${pairs.join(' | ')}`);
    }
    if (rows.length > slice.length) {
      lines.push(
        `${prefix}_(+${rows.length - slice.length} additional Python Scout rows retained in session store)_`,
      );
    }
  };
  const isPythonRowRejected = (row: Record<string, unknown>): boolean => {
    const vidRaw = row['Video ID'] ?? row.video_id ?? row.videoId ?? row.id;
    const vid = typeof vidRaw === 'string' ? vidRaw.trim() : '';
    const chRaw = row['Channel ID'] ?? row.channel_id ?? row.channelId;
    const chId = typeof chRaw === 'string' ? chRaw.trim() : '';
    return isVideoRejected(vid, chId);
  };
  if (pyRuns && pyRuns.length > 1) {
    for (const run of pyRuns) {
      lines.push(
        `- **Python Run #${run.runIndex}** (topic: "${run.topic}"${formatOptionsInline(run.options)} | status: ${run.status}, ${run.fromCache ? 'CACHED' : 'LIVE'}${run.executionSource === 'user_override' ? ', USER_OVERRIDE' : ''}, retrieved: ${run.retrievedAt}, ${run.includedCount}/${run.totalAvailable} rows):`,
      );
      const filteredPyRun = filterRejected(run.records, isPythonRowRejected);
      if (filteredPyRun.length > 0) {
        renderPythonRows(filteredPyRun, '  * ', tight ? 4 : compact ? 8 : Number.POSITIVE_INFINITY);
      } else {
        lines.push(
          `  * No non-rejected rows${run.skippedReason ? ` (${englishSkippedReason(run.skippedReason)})` : run.error ? ` (${englishDiagnosticText(run.error)})` : ''}.`,
        );
      }
    }
  } else if (snapshot.pythonScout.records.length > 0) {
    const filteredPy = filterRejected(snapshot.pythonScout.records, isPythonRowRejected);
    if (filteredPy.length > 0) {
      renderPythonRows(filteredPy, '- ', tight ? 6 : compact ? 12 : Number.POSITIVE_INFINITY);
    } else {
      lines.push('- All Python Scout rows were filtered as rejected noise.');
    }
  } else {
    lines.push('- No Python Scout rows collected.');
  }

  lines.push(
    '',
    `#### D. Channel Analyzer Data (status: ${snapshot.channelAnalyzer.status}, ${snapshot.channelAnalyzer.includedCount}/${snapshot.channelAnalyzer.totalAvailable} channels${chReqSuffix}${snapshot.channelAnalyzer.fromCache ? ', CACHED' : ', LIVE'})`,
  );
  if ((snapshot.channelAnalyzer.errors?.length ?? 0) > 0) {
    lines.push(
      `- Errors: ${englishDiagnosticList((snapshot.channelAnalyzer.errors ?? []).slice(0, 4)).join(' ; ')}`,
    );
  }
  if (snapshot.channelAnalyzer.channels.length > 0) {
    const filteredChannels = filterRejected(snapshot.channelAnalyzer.channels, (c) =>
      isChannelRejected(c.channelId),
    );
    const channelCap = tight ? 3 : compact ? 6 : Number.POSITIVE_INFINITY;
    const { shown: shownChannels, omitted: omittedChannels } = capList(
      filteredChannels,
      (c) => c.channelId,
      options.acceptedChannelIds,
      channelCap,
    );
    for (const ch of shownChannels) {
      const splitStr = ch.durationSplit
        ? ` | Split: ${ch.durationSplit.longCount} long (med ${fmtNum(ch.durationSplit.longMedianViews)}) vs ${ch.durationSplit.shortCount} shorts (med ${fmtNum(ch.durationSplit.shortMedianViews)})`
        : '';
      const skewStr =
        ch.viewsSkew !== null && ch.viewsSkew !== undefined
          ? ` | Skew: ${fmtDec(ch.viewsSkew, 2)}`
          : '';
      const cvStr =
        ch.consistencyCV !== null && ch.consistencyCV !== undefined
          ? ` | Consistency CV: ${fmtDec(ch.consistencyCV, 2)}`
          : '';
      const safeWinningWords = ch.winningTitleWords ?? [];
      const safeTitlePatterns = ch.titlePatterns ?? [];
      const safeTopOutliers = ch.topOutliers ?? [];
      lines.push(
        `- **${ch.title}** (\`${ch.channelId}\`) | Subs: ${fmtNum(ch.subscriberCount)} | Median Views: ${fmtNum(ch.medianViews)} | Mean Views: ${fmtNum(ch.meanViews)} | Cadence: ${ch.uploadsPerMonth !== null ? `${ch.uploadsPerMonth}/mo` : 'n/a'} | Sample: ${ch.sampleSize} (${ch.sampleConfidence})${splitStr}${skewStr}${cvStr}`,
        `  * Winning Title Words: ${safeWinningWords.join(', ') || 'n/a'}`,
        ...(ch.winningTitleWordsLong && ch.winningTitleWordsLong.length > 0
          ? [`  * Winning Long-Form Words: ${ch.winningTitleWordsLong.join(', ')}`]
          : []),
        ...(ch.winningTitleWordsShort && ch.winningTitleWordsShort.length > 0
          ? [`  * Winning Shorts Words: ${ch.winningTitleWordsShort.join(', ')}`]
          : []),
        ...(safeTitlePatterns.length > 0
          ? [`  * Title Patterns: ${safeTitlePatterns.join(' · ')}`]
          : []),
        ...(ch.titlePhrases && ch.titlePhrases.length > 0
          ? [`  * Winning 2-Word Phrases: ${ch.titlePhrases.join(', ')}`]
          : []),
        ...(ch.topTags && ch.topTags.length > 0
          ? [`  * Top Tags: ${ch.topTags.slice(0, 12).join(', ')}`]
          : []),
        ...(ch.bestTimes && ch.bestTimes.length > 0
          ? [
              `  * Best Upload Times (UTC): ${ch.bestTimes.map((t) => `${t.day} ${String(t.hourUtc).padStart(2, '0')}:00 (${fmtNum(t.medianViews)} med)`).join(' · ')}`,
            ]
          : []),
        ...(ch.sampleScopeNote ? [`  * Upload Sample Coverage: ${ch.sampleScopeNote}`] : []),
      );
      if (safeTopOutliers.length > 0) {
        lines.push('  * Top Outlier Videos:');
        for (const o of safeTopOutliers.slice(
          0,
          tight ? 3 : compact ? 5 : safeTopOutliers.length,
        )) {
          lines.push(
            `    - **${o.title}** (\`${o.videoId}\`)${o.contentType || o.duration ? ` [${[o.contentType, o.duration].filter(Boolean).join(' · ')}]` : ''} | Views: ${fmtNum(o.views)} | Likes: ${fmtNum(o.likes)} | Comments: ${fmtNum(o.comments)} | Views/Day: ${fmtDec(o.viewsPerDay, 1)} | Outlier: ${fmtMult(o.outlierScore, 2)} | PeerOutlier: ${fmtMult(o.peerOutlierScore, 2)} | Momentum: ${fmtDec(o.momentumScore, 1)} | Band: ${o.band ?? 'n/a'} | Date: ${o.publishedAt ?? 'n/a'} | ${o.url}`,
          );
        }
      }
      if (ch.analyzedVideos && ch.analyzedVideos.length > safeTopOutliers.length) {
        const topIds = new Set(safeTopOutliers.map((o) => o.videoId));
        const extraVideos = ch.analyzedVideos.filter((v) => !topIds.has(v.videoId));
        if (extraVideos.length > 0) {
          const extraCap = tight ? 2 : compact ? 10 : 60;
          lines.push(
            `  * Additional Analyzed Channel Uploads (${extraVideos.length} compact baseline rows):`,
          );
          for (const v of extraVideos.slice(0, extraCap)) {
            lines.push(
              `    - \`${v.videoId}\` | ${v.contentType} | Views: ${fmtNum(v.viewCount)} (${fmtDec(v.viewsPerDay, 1)}/day, ${fmtMult(v.outlierRatio, 2)}) | ${v.publishedAt || 'n/a'} | ${v.title}`,
            );
          }
          if (extraVideos.length > extraCap) {
            lines.push(
              `    - _(${extraVideos.length - extraCap} more compact rows retained in structured snapshot JSON)_`,
            );
          }
        }
      }
    }
    if (omittedChannels > 0) {
      lines.push(
        `- _(+${omittedChannels} additional benchmark channels retained in snapshot JSON)_`,
      );
    }
  } else {
    lines.push('- No Channel Analyzer records collected.');
  }

  if (
    Array.isArray(snapshot.videoIntelligence?.records) &&
    snapshot.videoIntelligence.records.length > 0
  ) {
    const validViRecords = snapshot.videoIntelligence.records.filter(
      (vi) => vi && typeof vi === 'object',
    );
    const filteredVi = filterRejected(validViRecords, (vi) => isVideoRejected(vi.videoId));
    if (filteredVi.length > 0) {
      lines.push(
        '',
        `#### D2. Strategic Video Intelligence (Chapters, Captions vs. Description, Top Comments)`,
      );
      const viExcerptLimit = tight ? 140 : compact ? 220 : 420;
      for (const vi of filteredVi) {
        lines.push(
          `- **${vi.title}** (\`${vi.videoId}\` · ${vi.channel}) | Transcript Source: \`${vi.transcriptSource}\`${vi.transcriptSource === 'captions' ? ` (~${vi.wordCount} words)` : ' (captions unavailable — description is NOT treated as spoken transcript)'}`,
        );
        if (vi.openingHook) lines.push(`  * Opening Hook (0–20s): "${vi.openingHook}"`);
        const chapters = Array.isArray(vi.chapters) ? vi.chapters : [];
        const topComments = Array.isArray(vi.topComments) ? vi.topComments : [];
        if (chapters.length > 0) {
          lines.push(
            `  * Chapters: ${chapters
              .slice(0, 8)
              .map((c) => `${c.timestamp} ${c.title}`)
              .join(' · ')}`,
          );
        }
        if (topComments.length > 0) {
          lines.push(
            `  * Top Comments: ${topComments
              .slice(0, 4)
              .map((c) => `"${c}"`)
              .join(' | ')}`,
          );
        }
        if (vi.transcriptSource === 'captions' && vi.transcriptExcerpt) {
          lines.push(
            `  * Spoken Transcript Excerpt: "${vi.transcriptExcerpt.slice(0, viExcerptLimit)}"`,
          );
        }
        if (vi.transcriptSource !== 'captions' && vi.description) {
          lines.push(`  * Video Description Snippet: ${vi.description.slice(0, viExcerptLimit)}`);
        }
      }
    }
  }

  if (excludedNoiseCount > 0) {
    lines.push(
      '',
      `_Stage B noise filter removed ${excludedNoiseCount} rejected record(s) from raw Sections A–D (summary retained in Filtered Noise list below)._`,
    );
  }

  return lines;
}

/**
 * Deduplicates concurrent identical async calls so they share ONE in-flight Promise.
 */
export function createSingleFlightRunner<T = unknown>() {
  const inflight = new Map<string, Promise<T>>();

  return async function runOnce(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = inflight.get(key);
    if (existing) {
      return existing;
    }
    const promise = fn().finally(() => {
      inflight.delete(key);
    });
    inflight.set(key, promise);
    return promise;
  };
}
