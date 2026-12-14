import { getImageTelemetry, type ImageTelemetry } from './photo-quality';
import { getSchedulerSnapshot, type PoolStats } from './scheduler';

/**
 * Lightweight, bounded runtime performance & startup telemetry for MOHSEN SCOUT.
 *
 * Tracks:
 * - Startup phase timestamps (relative to JS bundle module load) & durations
 * - rAF frame timing & dropped frames (> 24ms / > 50ms) during active monitoring
 * - Event-loop lag sampling (clearly labeled as 250ms timer drift estimate)
 * - Parse/mapping timings, native/worker/JS fallback counts & reasons
 * - SQLite write timings, storage errors & retries
 * - Network timeouts/errors, translation errors, player lifecycle errors
 * - Refresh durations per desk, image retry/failure/OG recovery counts
 *
 * Zero secrets, API keys, or PII are ever recorded.
 */

export type StartupPhase =
  | 'rootMount'
  | 'fontReady'
  | 'navShellMount'
  | 'firstFrame'
  | 'firstInteractive';

export type StartupTimings = {
  processStartEpochMs: number;
  rootMountMs: number | null;
  fontReadyMs: number | null;
  navShellMountMs: number | null;
  firstFrameMs: number | null;
  firstInteractiveMs: number | null;
  dbOpenMs: number | null;
  spaceCacheReadMs: number | null;
  spaceJsonParseMs: number | null;
  researchHydrationMs: number | null;
  initialSpaceRefreshMs: number | null;
  firstInteractionLatencyMs: number | null;
};

export type FrameTimingSnapshot = {
  samples: number;
  avgFrameMs: number;
  maxFrameMs: number;
  droppedFrames: number;
  longFrames50Ms: number;
};

export type PerfMetricsSnapshot = {
  /** Sampled event-loop timer drift (250ms interval estimate, not a sub-ms profiler). */
  eventLoopLagMs: number;
  maxEventLoopLagMs: number;
  /** Longest observed rAF frame interval (ms), or null if not yet measured. */
  longestFrameIntervalMs: number | null;
  /** True measured JS task duration (ms) when explicitly instrumented; null when unavailable/not measured. */
  longestJsTaskMs: number | null;
  avgParseMs: number;
  lastParseMs: number;
  nativeParseCount: number;
  webWorkerParseCount: number;
  jsParserFallbacks: number;
  lastParserFallbackReason: string;
  avgSqliteWriteMs: number;
  lastSqliteWriteMs: number;
  sqliteWriteCount: number;
  storageWriteErrors: number;
  storageRetries: number;
  networkTimeouts: number;
  networkErrors: number;
  translationErrors: number;
  playerErrors: number;
  lastRefreshMs: {
    space: number | null;
    youtube: number | null;
  };
  imageRetries: number;
  imageFailures: number;
  imageOgRecoveries: number;
  sampleCount: number;
  startup: StartupTimings;
  frames: FrameTimingSnapshot;
};

const MAX_SAMPLES = 40;
const PROCESS_START_EPOCH = Date.now();
const perfNow = (): number =>
  typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
const PROCESS_START_MONO = perfNow();

function msSinceStart(): number {
  return Math.max(0, Math.round(perfNow() - PROCESS_START_MONO));
}

const startup: StartupTimings = {
  processStartEpochMs: PROCESS_START_EPOCH,
  rootMountMs: null,
  fontReadyMs: null,
  navShellMountMs: null,
  firstFrameMs: null,
  firstInteractiveMs: null,
  dbOpenMs: null,
  spaceCacheReadMs: null,
  spaceJsonParseMs: null,
  researchHydrationMs: null,
  initialSpaceRefreshMs: null,
  firstInteractionLatencyMs: null,
};

let eventLoopLagMs = 0;
let maxEventLoopLagMs = 0;
let longestJsTaskMs: number | null = null;
let eventLoopSampleCount = 0;

const parseSamples: number[] = [];
let lastParseMs = 0;
let nativeParseCount = 0;
let webWorkerParseCount = 0;
let jsParserFallbacks = 0;
let lastParserFallbackReason = '';

const sqliteWriteSamples: number[] = [];
let lastSqliteWriteMs = 0;
let sqliteWriteCount = 0;
let storageWriteErrors = 0;
let storageRetries = 0;
let networkTimeouts = 0;
let networkErrors = 0;
let translationErrors = 0;
let playerErrors = 0;

const lastRefreshMs: { space: number | null; youtube: number | null } = {
  space: null,
  youtube: null,
};

let imageRetries = 0;
let imageFailures = 0;
let imageOgRecoveries = 0;

// Frame timing (rAF-based during startup window & active monitoring)
const frameSamples: number[] = [];
let maxFrameMs = 0;
let droppedFrames = 0;
let longFrames50Ms = 0;
let totalFrameSamples = 0;
let rafHandle: number | null = null;
let lastRafAt = 0;

let monitorTimer: ReturnType<typeof setInterval> | null = null;
let lastTickAt = 0;
const MONITOR_INTERVAL_MS = 250;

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

export function markStartupPhase(phase: StartupPhase) {
  const key = `${phase}Ms` as keyof StartupTimings;
  if (startup[key] !== null) return;
  startup[key] = msSinceStart();
}

export function recordStartupDuration(
  metric:
    | 'dbOpenMs'
    | 'spaceCacheReadMs'
    | 'spaceJsonParseMs'
    | 'researchHydrationMs'
    | 'initialSpaceRefreshMs'
    | 'firstInteractionLatencyMs',
  durationMs: number,
) {
  if (!Number.isFinite(durationMs) || durationMs < 0) return;
  if (startup[metric] !== null) return;
  startup[metric] = Math.round(durationMs * 10) / 10;
}

export function recordFirstInteraction() {
  if (startup.firstInteractionLatencyMs !== null) return;
  startup.firstInteractionLatencyMs = msSinceStart();
}

function stepFrameMonitor(now: number) {
  if (lastRafAt > 0) {
    const dt = now - lastRafAt;
    // Ignore backgrounded gaps (> 1500ms)
    if (dt >= 0 && dt < 1500) {
      totalFrameSamples++;
      pushBounded(frameSamples, dt);
      if (dt > maxFrameMs) maxFrameMs = Math.round(dt);
      if (dt > 24) droppedFrames++;
      if (dt > 50) {
        longFrames50Ms++;
      }
    }
  }
  lastRafAt = now;
  // Run rAF sampling for the first 120 frames (~2s of active UI) to measure startup smoothness
  // without burning battery continuously in idle.
  if (totalFrameSamples < 120 && typeof requestAnimationFrame === 'function') {
    rafHandle = requestAnimationFrame(stepFrameMonitor);
  } else {
    rafHandle = null;
  }
}

/**
 * Start lightweight event-loop lag sampling (250ms) and initial rAF frame timing window.
 * Automatically ignores large jumps (> 5000ms) caused by app backgrounding/sleep.
 */
export function startPerfMonitor() {
  if (!monitorTimer) {
    lastTickAt = Date.now();
    monitorTimer = setInterval(() => {
      const now = Date.now();
      const expected = lastTickAt + MONITOR_INTERVAL_MS;
      const drift = Math.max(0, now - expected);
      lastTickAt = now;
      if (drift > 5_000) return;
      eventLoopLagMs = drift;
      eventLoopSampleCount++;
      if (drift > maxEventLoopLagMs) maxEventLoopLagMs = drift;
    }, MONITOR_INTERVAL_MS);
  }
  if (
    rafHandle === null &&
    totalFrameSamples < 120 &&
    typeof requestAnimationFrame === 'function'
  ) {
    lastRafAt = 0;
    rafHandle = requestAnimationFrame(stepFrameMonitor);
  }
}

export function stopPerfMonitor() {
  if (monitorTimer) {
    clearInterval(monitorTimer);
    monitorTimer = null;
  }
  if (rafHandle !== null && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(rafHandle);
    rafHandle = null;
  }
}

export function recordJsTaskDuration(durationMs: number) {
  if (!Number.isFinite(durationMs) || durationMs < 0) return;
  const rounded = Math.round(durationMs);
  if (longestJsTaskMs === null || rounded > longestJsTaskMs) {
    longestJsTaskMs = rounded;
  }
}

export function recordParseMetric(
  durationMs: number,
  engine: 'android-native' | 'web-worker' | 'js-fallback',
  fallbackReason?: string,
) {
  const rounded = Math.round(durationMs * 10) / 10;
  lastParseMs = rounded;
  pushBounded(parseSamples, rounded);
  if (engine === 'android-native') nativeParseCount++;
  else if (engine === 'web-worker') webWorkerParseCount++;
  else {
    jsParserFallbacks++;
    if (fallbackReason) lastParserFallbackReason = fallbackReason;
  }
}

export function recordParserFallback(reason: string) {
  jsParserFallbacks++;
  if (reason) lastParserFallbackReason = reason;
}

export function recordSqliteWrite(durationMs: number) {
  const rounded = Math.round(durationMs * 10) / 10;
  lastSqliteWriteMs = rounded;
  sqliteWriteCount++;
  pushBounded(sqliteWriteSamples, rounded);
}

export function recordStorageWriteError() {
  storageWriteErrors++;
}

export function recordStorageRetry() {
  storageRetries++;
}

export function recordNetworkTimeout() {
  networkTimeouts++;
}

export function recordNetworkError() {
  networkErrors++;
}

export function recordTranslationError() {
  translationErrors++;
}

export function recordPlayerError() {
  playerErrors++;
}

export function recordDeskRefresh(desk: 'space' | 'youtube', durationMs: number) {
  if (!Number.isFinite(durationMs) || durationMs < 0) return;
  const rounded = Math.round(durationMs);
  lastRefreshMs[desk] = rounded;
  if (desk === 'space' && startup.initialSpaceRefreshMs === null) {
    startup.initialSpaceRefreshMs = rounded;
  }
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
  longestJsTaskMs = null;
  eventLoopSampleCount = 0;
  startup.firstInteractionLatencyMs = null;
  parseSamples.length = 0;
  lastParseMs = 0;
  nativeParseCount = 0;
  webWorkerParseCount = 0;
  jsParserFallbacks = 0;
  lastParserFallbackReason = '';
  sqliteWriteSamples.length = 0;
  lastSqliteWriteMs = 0;
  sqliteWriteCount = 0;
  storageWriteErrors = 0;
  storageRetries = 0;
  networkTimeouts = 0;
  networkErrors = 0;
  translationErrors = 0;
  playerErrors = 0;
  lastRefreshMs.space = null;
  lastRefreshMs.youtube = null;
  imageRetries = 0;
  imageFailures = 0;
  imageOgRecoveries = 0;
  frameSamples.length = 0;
  maxFrameMs = 0;
  droppedFrames = 0;
  longFrames50Ms = 0;
  totalFrameSamples = 0;
}

export function getPerfMetricsSnapshot(): PerfMetricsSnapshot {
  return {
    eventLoopLagMs,
    maxEventLoopLagMs,
    longestFrameIntervalMs: totalFrameSamples > 0 ? maxFrameMs : null,
    longestJsTaskMs,
    avgParseMs: avg(parseSamples),
    lastParseMs,
    nativeParseCount,
    webWorkerParseCount,
    jsParserFallbacks,
    lastParserFallbackReason,
    avgSqliteWriteMs: avg(sqliteWriteSamples),
    lastSqliteWriteMs,
    sqliteWriteCount,
    storageWriteErrors,
    storageRetries,
    networkTimeouts,
    networkErrors,
    translationErrors,
    playerErrors,
    lastRefreshMs: { ...lastRefreshMs },
    imageRetries,
    imageFailures,
    imageOgRecoveries,
    sampleCount: eventLoopSampleCount,
    startup: { ...startup },
    frames: {
      samples: totalFrameSamples,
      avgFrameMs: avg(frameSamples),
      maxFrameMs,
      droppedFrames,
      longFrames50Ms,
    },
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

function fmtMetricMs(v: number | null | undefined): string {
  return v === null || v === undefined ? 'Not measured' : `${v} ms`;
}

export function formatRuntimePerformanceReport(): string {
  const diag = getFullRuntimeDiagnostics();
  const s = diag.perf.startup;
  const f = diag.perf.frames;
  const lines = [
    '=== MOHSEN SCOUT Runtime & Startup Telemetry ===',
    `Startup (firstFrame / uiIdle / firstInteraction): ${fmtMetricMs(s.firstFrameMs)} / ${fmtMetricMs(s.firstInteractiveMs)} / ${fmtMetricMs(s.firstInteractionLatencyMs)}`,
    `DB Open / Space Cache / Research: ${fmtMetricMs(s.dbOpenMs)} / ${fmtMetricMs(s.spaceCacheReadMs)} / ${fmtMetricMs(s.researchHydrationMs)}`,
    `Observed Frame Interval (avg / max / dropped / >50ms): ${f.samples > 0 ? `${f.avgFrameMs} ms / ${f.maxFrameMs} ms` : 'Not measured'} / ${f.droppedFrames} / ${f.longFrames50Ms}`,
    `Sampled Event Loop Drift (250ms timer, last / max): ${diag.perf.sampleCount > 0 ? `${diag.perf.eventLoopLagMs} ms / ${diag.perf.maxEventLoopLagMs} ms` : 'Not measured'}`,
    `Measured JS Task Duration (max): ${diag.perf.longestJsTaskMs === null ? 'Not measured (unavailable)' : `${diag.perf.longestJsTaskMs} ms`}`,
    `Feed Parse (avg / last): ${diag.perf.avgParseMs} ms / ${diag.perf.lastParseMs} ms`,
    `Parser Engine (native / worker / JS fallback): ${diag.perf.nativeParseCount} / ${diag.perf.webWorkerParseCount} / ${diag.perf.jsParserFallbacks}`,
    ...(diag.perf.lastParserFallbackReason
      ? [`Last Parser Fallback Reason: ${diag.perf.lastParserFallbackReason}`]
      : []),
    `Scheduler (active / queued / canceled / dropped / maxWait): ${diag.scheduler.totals.active} / ${diag.scheduler.totals.queued} / ${diag.scheduler.totals.canceled} / ${diag.scheduler.totals.dropped} / ${diag.scheduler.totals.maxQueueWaitMs} ms`,
    `SQLite Writes (ok / err / retries / avg): ${diag.perf.sqliteWriteCount} / ${diag.perf.storageWriteErrors} / ${diag.perf.storageRetries} / ${diag.perf.avgSqliteWriteMs} ms`,
    `Refresh (Space / YT News): ${diag.perf.lastRefreshMs.space ?? '—'} ms / ${diag.perf.lastRefreshMs.youtube ?? '—'} ms`,
    `Images (ok / fail / retry / OG): ${diag.images.loaded} / ${diag.images.failed} / ${diag.images.retries} / ${diag.images.ogRecoveries}`,
    `Errors (net / timeout / translate / player): ${diag.perf.networkErrors} / ${diag.perf.networkTimeouts} / ${diag.perf.translationErrors} / ${diag.perf.playerErrors}`,
  ];
  return lines.join('\n');
}

/**
 * Expose a dev/console-friendly snapshot getter without leaking any sensitive data.
 */
if (typeof globalThis !== 'undefined') {
  (globalThis as Record<string, unknown>)['__SCOUT_DIAGNOSTICS__'] = getFullRuntimeDiagnostics;
}
