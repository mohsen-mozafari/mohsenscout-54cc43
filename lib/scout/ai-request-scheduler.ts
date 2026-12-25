import type { AiProviderId, AiSchedulerStats, AiSchedulerWaitEvent } from './gemini-types';

export const DEFAULT_AI_MIN_INTERVAL_MS =
  typeof process !== 'undefined' &&
  (process.env?.NODE_ENV === 'test' ||
    Boolean(process.env?.NODE_TEST_CONTEXT) ||
    (Array.isArray(process.execArgv) && process.execArgv.includes('--test')))
    ? 0
    : 60_000;

export interface AiRequestMeta {
  provider: AiProviderId;
  stage: string;
}

export interface AiSchedulerWaitTickInfo {
  callIndex: number;
  provider: AiProviderId;
  stage: string;
  remainingMs: number;
  remainingSec: number;
  totalWaitMs: number;
}

export interface AiRequestSchedulerOptions {
  minIntervalMs?: number;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  onWaitStart?: (info: AiSchedulerWaitTickInfo) => void;
  onWaitTick?: (info: AiSchedulerWaitTickInfo) => void;
}

export interface AiRequestScheduler {
  schedule: <T>(
    meta: AiRequestMeta,
    fn: () => Promise<T>,
    signal?: AbortSignal,
  ) => Promise<T>;
  getStats: () => AiSchedulerStats;
  getRemainingWaitMs: () => number;
  reset: () => void;
}

function makeAbortError(): Error {
  const err = new Error('عملیات زمان‌بند درخواست هوش مصنوعی متوقف شد.');
  err.name = 'AbortError';
  return err;
}

export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  if (signal?.aborted) {
    return Promise.reject(makeAbortError());
  }
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(makeAbortError());
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function createAiRequestScheduler(
  options: AiRequestSchedulerOptions = {},
): AiRequestScheduler {
  const minIntervalMs = Math.max(0, options.minIntervalMs ?? DEFAULT_AI_MIN_INTERVAL_MS);
  const nowFn = options.now ?? (() => Date.now());
  const sleepFn = options.sleep ?? abortableSleep;

  let lastRequestStartMs: number | null = null;
  let totalScheduledCalls = 0;
  let totalWaitMs = 0;
  const waitEvents: AiSchedulerWaitEvent[] = [];
  let mutexTail: Promise<void> = Promise.resolve();

  const getRemainingWaitMs = (): number => {
    if (lastRequestStartMs === null || minIntervalMs <= 0) return 0;
    const elapsed = Math.max(0, nowFn() - lastRequestStartMs);
    return Math.max(0, minIntervalMs - elapsed);
  };

  const runSleepLoop = async (
    initialWaitMs: number,
    callIndex: number,
    meta: AiRequestMeta,
    signal?: AbortSignal,
  ): Promise<void> => {
    let remaining = initialWaitMs;
    const initialInfo: AiSchedulerWaitTickInfo = {
      callIndex,
      provider: meta.provider,
      stage: meta.stage,
      remainingMs: remaining,
      remainingSec: Math.max(1, Math.ceil(remaining / 1000)),
      totalWaitMs: initialWaitMs,
    };
    options.onWaitStart?.(initialInfo);
    options.onWaitTick?.(initialInfo);

    while (remaining > 0) {
      if (signal?.aborted) {
        throw makeAbortError();
      }
      const chunk = Math.min(1000, remaining);
      await sleepFn(chunk, signal);
      remaining = Math.max(0, remaining - chunk);
      if (remaining > 0) {
        options.onWaitTick?.({
          callIndex,
          provider: meta.provider,
          stage: meta.stage,
          remainingMs: remaining,
          remainingSec: Math.ceil(remaining / 1000),
          totalWaitMs: initialWaitMs,
        });
      }
    }
  };

  const schedule = <T>(
    meta: AiRequestMeta,
    fn: () => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> => {
    const queued = mutexTail.then(async () => {
      if (signal?.aborted) {
        throw makeAbortError();
      }
      const callIndex = totalScheduledCalls + 1;
      const beforeStartNow = nowFn();
      const waitNeededMs =
        lastRequestStartMs === null || minIntervalMs <= 0
          ? 0
          : Math.max(0, minIntervalMs - Math.max(0, beforeStartNow - lastRequestStartMs));

      if (waitNeededMs > 0) {
        const elapsedBeforeWait =
          lastRequestStartMs === null ? 0 : Math.max(0, beforeStartNow - lastRequestStartMs);
        totalWaitMs += waitNeededMs;
        waitEvents.push({
          callIndex,
          provider: meta.provider,
          stage: meta.stage,
          waitedMs: waitNeededMs,
          elapsedSincePrevStartMs: elapsedBeforeWait,
        });
        await runSleepLoop(waitNeededMs, callIndex, meta, signal);
      }

      if (signal?.aborted) {
        throw makeAbortError();
      }

      totalScheduledCalls = callIndex;
      lastRequestStartMs = nowFn();
      return await fn();
    });

    // Keep mutex chain healthy even if a scheduled call throws.
    mutexTail = queued.then(
      () => undefined,
      () => undefined,
    );

    return queued;
  };

  return {
    schedule,
    getRemainingWaitMs,
    getStats: () => ({
      minIntervalMs,
      totalScheduledCalls,
      totalWaitMs,
      waitEvents: waitEvents.map((e) => ({ ...e })),
    }),
    reset: () => {
      lastRequestStartMs = null;
      totalScheduledCalls = 0;
      totalWaitMs = 0;
      waitEvents.length = 0;
    },
  };
}
