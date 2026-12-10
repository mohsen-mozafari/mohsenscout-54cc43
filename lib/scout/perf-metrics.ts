import { getImageTelemetry, type ImageTelemetry } from '@/lib/scout/photo-quality';
import { getSchedulerSnapshot, type PoolStats } from '@/lib/scout/scheduler';

/**
 * Lightweight, bounded runtime performance telemetry for MOHSEN SCOUT.
 *
 * Tracks Event Loop Lag, Longest JS Task, Parse/Mapping timings, JS Parser Fallbacks,
 * SQLite write timings, Refresh durations per desk, and Image retry/failure counts.
 * Zero secrets or PII are ever recorded.
 */

export type PerfMetricsSnapshot = {
  eventLoopLagMs: number;
  maxEventLoopLagMs: number;
  longestJsTaskMs: number;
  avgParseMs: number;
  lastParseMs: number;
  nativeParseCount: number;
  webWorkerParseCount: number;
  jsParserFallbacks: number;
  avgSqliteWriteMs: number;
  lastSqliteWriteMs: number;
  sqliteWriteCount: number;
  lastRefreshMs: {
    space: number | null;
    youtube: number | null;
  };
  imageRetries: number;
  imageFailures: number;
  imageOgRecoveries: number;
  sampleCount: number;
};

const MAX_SAMPLES = 40;

let eventLoopLagMs = 0;
let maxEventLoopLagMs = 0;
let longestJsTaskMs = 0;
let eventLoopSampleCount = 0;

const parseSamples: number[] = [];
let lastParseMs = 0;
let nativeParseCount = 0;
let webWorkerParseCount = 0;
let jsParserFallbacks = 0;

const sqliteWriteSamples: number[] = [];
let lastSqliteWriteMs = 0;
let sqliteWriteCount = 0;

const lastRefreshMs: { space: number | null; youtube: number | null } = {
  space: null,
  youtube: null,
};

let imageRetries = 0;
let imageFailures = 0;
let imageOgRecoveries = 0;

let monitorTimer: ReturnType<typeof setInterval> | null = null;
let lastTickAt = 0;
const MONITOR_INTERVAL_MS = 500;

function pushBounded(arr: number[], value: number) {
  if (!Number.isFinite(value) || value < 0) return;
  arr.push(value);
  if (arr.length > MAX_SAMPLES) arr.shift();
}

function avg(arr: number[]): number {
  if (arr.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < arr.length; i++) sum += arr[i];
  return Math.round((sum / arr.length) * 10) / 10;
}

/**
 * Start lightweight periodic event-loop lag monitoring (every 500ms).
 * Automatically ignores large jumps (> 5000ms) caused by app backgrounding/sleep.
 */
export function startPerfMonitor() {
  if (monitorTimer) return;
  lastTickAt = Date.now();
  monitorTimer = setInterval(() => {
    const now = Date.now();
    const expected = lastTickAt + MONITOR_INTERVAL_MS;
    const drift = Math.max(0, now - expected);
    lastTickAt = now;
    // Ignore background suspension gaps (> 5s)
    if (drift > 5_000) return;
    eventLoopLagMs = drift;
    eventLoopSampleCount++;
    if (drift > maxEventLoopLagMs) maxEventLoopLagMs = drift;
    if (drift > longestJsTaskMs) longestJsTaskMs = drift;
  }, MONITOR_INTERVAL_MS);
}

export function stopPerfMonitor() {
  if (monitorTimer) {
    clearInterval(monitorTimer);
    monitorTimer = null;
  }
}

export function recordJsTaskDuration(durationMs: number) {
  if (!Number.isFinite(durationMs) || durationMs < 0) return;
  if (durationMs > longestJsTaskMs) longestJsTaskMs = Math.round(durationMs);
}

export function recordParseMetric(
  durationMs: number,
  engine: 'android-native' | 'web-worker' | 'js-fallback',
) {
  const rounded = Math.round(durationMs * 10) / 10;
  lastParseMs = rounded;
  pushBounded(parseSamples, rounded);
  if (engine === 'android-native') nativeParseCount++;
  else if (engine === 'web-worker') webWorkerParseCount++;
  else jsParserFallbacks++;
}

export function recordSqliteWrite(durationMs: number) {
  const rounded = Math.round(durationMs * 10) / 10;
  lastSqliteWriteMs = rounded;
  sqliteWriteCount++;
  pushBounded(sqliteWriteSamples, rounded);
}

export function recordDeskRefresh(desk: 'space' | 'youtube', durationMs: number) {
  if (!Number.isFinite(durationMs) || durationMs < 0) return;
  lastRefreshMs[desk] = Math.round(durationMs);
}

export function recordImageRetry() {
  imageRetries++;
}

export function recordImageFailure() {
  imageFailures++;
}

export function recordImageOgRecovery() {
  imageOgRecoveries++;
}

export function resetPerfMetrics() {
  eventLoopLagMs = 0;
  maxEventLoopLagMs = 0;
  longestJsTaskMs = 0;
  eventLoopSampleCount = 0;
  parseSamples.length = 0;
  lastParseMs = 0;
  nativeParseCount = 0;
  webWorkerParseCount = 0;
  jsParserFallbacks = 0;
  sqliteWriteSamples.length = 0;
  lastSqliteWriteMs = 0;
  sqliteWriteCount = 0;
  lastRefreshMs.space = null;
  lastRefreshMs.youtube = null;
  imageRetries = 0;
  imageFailures = 0;
  imageOgRecoveries = 0;
}

export function getPerfMetricsSnapshot(): PerfMetricsSnapshot {
  return {
    eventLoopLagMs,
    maxEventLoopLagMs,
    longestJsTaskMs,
    avgParseMs: avg(parseSamples),
    lastParseMs,
    nativeParseCount,
    webWorkerParseCount,
    jsParserFallbacks,
    avgSqliteWriteMs: avg(sqliteWriteSamples),
    lastSqliteWriteMs,
    sqliteWriteCount,
    lastRefreshMs: { ...lastRefreshMs },
    imageRetries,
    imageFailures,
    imageOgRecoveries,
    sampleCount: eventLoopSampleCount,
  };
}

export type FullRuntimeDiagnostics = {
  perf: PerfMetricsSnapshot;
  scheduler: {
    pools: PoolStats[];
    totals: {
      active: number;
      queued: number;
      canceled: number;
      dropped: number;
      maxQueueWaitMs: number;
    };
  };
  images: ImageTelemetry;
};

export function getFullRuntimeDiagnostics(): FullRuntimeDiagnostics {
  const perf = getPerfMetricsSnapshot();
  const pools = getSchedulerSnapshot();
  return {
    perf,
    scheduler: {
      pools,
      totals: {
        active: pools.reduce((a, p) => a + p.active, 0),
        queued: pools.reduce((a, p) => a + p.queued, 0),
        canceled: pools.reduce((a, p) => a + p.cancelled, 0),
        dropped: pools.reduce((a, p) => a + p.rejected, 0),
        maxQueueWaitMs: pools.reduce((a, p) => Math.max(a, p.maxWaitMs), 0),
      },
    },
    images: getImageTelemetry(),
  };
}

export function formatRuntimePerformanceReport(
  diag: FullRuntimeDiagnostics = getFullRuntimeDiagnostics(),
): string {
  const { perf, scheduler, images } = diag;
  const poolSummary = scheduler.pools
    .map((p) => `${p.name}(a=${p.active},q=${p.queued},w=${p.avgWaitMs}ms)`)
    .join(' ');
  const lines = [
    '=== Performance Telemetry (On-Device, No Secrets) ===',
    `Event Loop Lag: last=${perf.eventLoopLagMs}ms, max=${perf.maxEventLoopLagMs}ms, longestJsTask=${perf.longestJsTaskMs}ms (samples=${perf.sampleCount})`,
    `Feed Parser: native=${perf.nativeParseCount}, worker=${perf.webWorkerParseCount}, jsFallback=${perf.jsParserFallbacks}, avg=${perf.avgParseMs}ms, last=${perf.lastParseMs}ms`,
    `Scheduler: active=${scheduler.totals.active}, queued=${scheduler.totals.queued}, canceled=${scheduler.totals.canceled}, dropped=${scheduler.totals.dropped}, maxWait=${scheduler.totals.maxQueueWaitMs}ms`,
    `  Pools: ${poolSummary}`,
    `SQLite Writes: count=${perf.sqliteWriteCount}, avg=${perf.avgSqliteWriteMs}ms, last=${perf.lastSqliteWriteMs}ms`,
    `Desk Refresh: space=${perf.lastRefreshMs.space !== null ? `${perf.lastRefreshMs.space}ms` : 'n/a'}, youtube=${perf.lastRefreshMs.youtube !== null ? `${perf.lastRefreshMs.youtube}ms` : 'n/a'}`,
    `Images: loaded=${images.loaded}, failed=${images.failed}, retries=${images.retries}, ogRecovered=${images.ogRecoveries}, ytPlaceholderRejected=${images.ytPlaceholdersRejected}`,
  ];
  return lines.join('\n');
}
