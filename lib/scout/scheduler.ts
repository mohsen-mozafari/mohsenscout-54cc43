/**
 * Multi-pool priority task scheduler and UI-responsiveness coordinator.
 *
 * Replaces the single global FIFO parseQueue and bare timestamp pause with:
 * - Four independent bounded worker pools: Network, Feed Processing, Storage, Image Recovery
 * - Dynamic priority manager that boosts the currently visible desk
 * - Immediate cancellation of queued jobs (no Head-of-Line blocking)
 * - In-flight / queued deduplication by dedupeKey with priority promotion
 * - Cooperative UI-busy window for JS-thread fallback and low-priority background work
 */

export type TaskPriority = 'critical' | 'high' | 'normal' | 'low' | 'background';
export type ActiveDeskScope = 'space' | 'youtube' | 'other';

const PRIORITY_WEIGHT: Record<TaskPriority, number> = {
  critical: 0,
  high: 1,
  normal: 2,
  low: 3,
  background: 4,
};

let uiBusyUntil = 0;
let activeDesk: ActiveDeskScope = 'space';
const poolRegistry = new Set<PriorityTaskPool>();

export function markUiBusy(durationMs = 320): void {
  const target = Date.now() + Math.max(0, durationMs);
  if (target > uiBusyUntil) {
    uiBusyUntil = target;
  }
}

export function isUiBusy(): boolean {
  return Date.now() < uiBusyUntil;
}

export function getActiveDesk(): ActiveDeskScope {
  return activeDesk;
}

/**
 * Notify the scheduler which desk the user is currently viewing.
 * Immediately reprioritizes queued Network and Feed Processing jobs so the active
 * tab jumps ahead of background desks.
 */
export function setActiveDesk(desk: ActiveDeskScope): void {
  if (activeDesk === desk) return;
  activeDesk = desk;
  for (const pool of poolRegistry) {
    pool.reprioritize();
  }
}

export function effectiveDeskPriority(
  desk: 'space' | 'youtube',
  isManual = false,
): TaskPriority {
  if (isManual) return 'critical';
  return activeDesk === desk ? 'high' : 'low';
}

function waitAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, Math.max(0, ms));
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function waitForNextFrame(signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise<void>((resolve) => {
    let settled = false;
    let rafId: number | null = null;
    let tailTimer: ReturnType<typeof setTimeout> | null = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(fallbackTimer);
      if (tailTimer !== null) clearTimeout(tailTimer);
      if (rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
      signal?.removeEventListener('abort', finish);
      resolve();
    };
    signal?.addEventListener('abort', finish, { once: true });
    const fallbackTimer = setTimeout(finish, 80);
    if (typeof requestAnimationFrame === 'function') {
      rafId = requestAnimationFrame(() => {
        rafId = null;
        tailTimer = setTimeout(finish, 0);
      });
    } else {
      tailTimer = setTimeout(finish, 16);
    }
  });
}

export async function waitForUiIdle(signal?: AbortSignal): Promise<void> {
  for (;;) {
    if (signal?.aborted) return;
    const remaining = uiBusyUntil - Date.now();
    if (remaining <= 0) break;
    await waitAbortable(Math.min(remaining, 360), signal);
  }
  if (signal?.aborted) return;
  await waitForNextFrame(signal);
}

export async function yieldCooperative(ms = 16, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return;
  if (isUiBusy()) {
    await waitForUiIdle(signal);
    return;
  }
  await waitAbortable(ms, signal);
  if (!signal?.aborted && isUiBusy()) {
    await waitForUiIdle(signal);
  }
}

export function runWhenUiIdle(task: () => void): void {
  void waitForUiIdle().then(() => {
    try {
      task();
    } catch {
      // Background idle task failures should never surface as unhandled rejections.
    }
  });
}

export type EnqueueOptions = {
  priority?: TaskPriority;
  signal?: AbortSignal;
  dedupeKey?: string;
  desk?: 'space' | 'youtube';
  label?: string;
};

export type PoolStats = {
  name: string;
  active: number;
  queued: number;
  completed: number;
  cancelled: number;
  deduplicated: number;
  maxWaitMs: number;
};

type QueuedJob = {
  id: number;
  priority: TaskPriority;
  desk?: 'space' | 'youtube';
  dedupeKey?: string;
  enqueuedAt: number;
  signal?: AbortSignal;
  abortListener?: () => void;
  run: (signal: AbortSignal) => Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
  promise: Promise<unknown>;
  settled: boolean;
};

function makeAbortError(): Error {
  const err = new Error('Aborted');
  err.name = 'AbortError';
  return err;
}

export class PriorityTaskPool {
  readonly name: string;
  private maxConcurrency: number;
  private readonly respectUiBusy: boolean;
  private readonly maxQueueSize: number;
  private activeCount = 0;
  private nextId = 1;
  private queue: QueuedJob[] = [];
  private dedupeMap = new Map<string, QueuedJob>();
  private completedCount = 0;
  private cancelledCount = 0;
  private deduplicatedCount = 0;
  private maxWaitMs = 0;
  private draining = false;

  constructor(options: {
    name: string;
    maxConcurrency: number;
    respectUiBusy?: boolean;
    maxQueueSize?: number;
  }) {
    this.name = options.name;
    this.maxConcurrency = Math.max(1, options.maxConcurrency);
    this.respectUiBusy = options.respectUiBusy ?? false;
    this.maxQueueSize = options.maxQueueSize ?? 200;
    poolRegistry.add(this);
  }

  setMaxConcurrency(limit: number): void {
    this.maxConcurrency = Math.max(1, limit);
    this.pump();
  }

  private effectiveWeight(job: QueuedJob): number {
    let weight = PRIORITY_WEIGHT[job.priority];
    if (job.desk && job.priority !== 'critical') {
      if (job.desk === activeDesk) {
        weight = Math.min(weight, PRIORITY_WEIGHT.high);
      } else if (activeDesk === 'space' || activeDesk === 'youtube') {
        weight = Math.max(weight, PRIORITY_WEIGHT.low);
      }
    }
    return weight;
  }

  private sortQueue(): void {
    this.queue.sort((a, b) => {
      const diff = this.effectiveWeight(a) - this.effectiveWeight(b);
      if (diff !== 0) return diff;
      return a.enqueuedAt - b.enqueuedAt || a.id - b.id;
    });
  }

  reprioritize(): void {
    if (this.queue.length > 1) {
      this.sortQueue();
    }
    this.pump();
  }

  enqueue<T>(
    run: (signal: AbortSignal) => Promise<T>,
    options: EnqueueOptions = {},
  ): Promise<T> {
    const priority = options.priority ?? 'normal';
    const signal = options.signal;

    if (signal?.aborted) {
      this.cancelledCount += 1;
      return Promise.reject(makeAbortError());
    }

    if (options.dedupeKey) {
      const existing = this.dedupeMap.get(options.dedupeKey);
      if (existing && !existing.settled && !existing.signal?.aborted) {
        this.deduplicatedCount += 1;
        // Promote existing queued job if the new caller has higher priority
        if (PRIORITY_WEIGHT[priority] < PRIORITY_WEIGHT[existing.priority]) {
          existing.priority = priority;
          this.sortQueue();
        }
        return existing.promise.then((val) => val as T);
      }
    }

    let resolveFn!: (value: unknown) => void;
    let rejectFn!: (reason: unknown) => void;
    const promise = new Promise<unknown>((resolve, reject) => {
      resolveFn = resolve;
      rejectFn = reject;
    });

    const job: QueuedJob = {
      id: this.nextId++,
      priority,
      desk: options.desk,
      dedupeKey: options.dedupeKey,
      enqueuedAt: Date.now(),
      signal,
      run,
      resolve: resolveFn,
      reject: rejectFn,
      promise,
      settled: false,
    };

    if (signal) {
      const onAbort = () => {
        if (job.settled) return;
        const idx = this.queue.indexOf(job);
        if (idx >= 0) {
          this.queue.splice(idx, 1);
          job.settled = true;
          this.cancelledCount += 1;
          if (job.dedupeKey && this.dedupeMap.get(job.dedupeKey) === job) {
            this.dedupeMap.delete(job.dedupeKey);
          }
          job.reject(makeAbortError());
        }
      };
      job.abortListener = onAbort;
      signal.addEventListener('abort', onAbort, { once: true });
    }

    // Prevent unbounded queue growth by dropping the lowest-priority non-critical tail item.
    if (this.queue.length >= this.maxQueueSize) {
      this.sortQueue();
      const victim = this.queue[this.queue.length - 1];
      if (victim && this.effectiveWeight(victim) > this.effectiveWeight(job)) {
        this.queue.pop();
        victim.settled = true;
        this.cancelledCount += 1;
        if (victim.abortListener && victim.signal) {
          victim.signal.removeEventListener('abort', victim.abortListener);
        }
        if (victim.dedupeKey && this.dedupeMap.get(victim.dedupeKey) === victim) {
          this.dedupeMap.delete(victim.dedupeKey);
        }
        victim.reject(makeAbortError());
      }
    }

    this.queue.push(job);
    this.sortQueue();
    if (options.dedupeKey) {
      this.dedupeMap.set(options.dedupeKey, job);
    }

    this.pump();
    return promise.then((val) => val as T);
  }

  private pump(): void {
    if (this.draining) return;
    this.draining = true;
    try {
      while (this.activeCount < this.maxConcurrency && this.queue.length > 0) {
        const next = this.queue.shift();
        if (!next || next.settled) continue;
        if (next.signal?.aborted) {
          next.settled = true;
          this.cancelledCount += 1;
          if (next.dedupeKey && this.dedupeMap.get(next.dedupeKey) === next) {
            this.dedupeMap.delete(next.dedupeKey);
          }
          next.reject(makeAbortError());
          continue;
        }
        this.startJob(next);
      }
    } finally {
      this.draining = false;
    }
  }

  private startJob(job: QueuedJob): void {
    this.activeCount += 1;
    const waitMs = Math.max(0, Date.now() - job.enqueuedAt);
    if (waitMs > this.maxWaitMs) this.maxWaitMs = waitMs;

    const controller = new AbortController();
    const forwardAbort = () => controller.abort();
    if (job.signal) {
      if (job.signal.aborted) controller.abort();
      else job.signal.addEventListener('abort', forwardAbort, { once: true });
    }

    const execute = async () => {
      if (
        this.respectUiBusy &&
        job.priority !== 'critical' &&
        job.priority !== 'high' &&
        isUiBusy()
      ) {
        await waitForUiIdle(controller.signal);
      }
      if (controller.signal.aborted) {
        throw makeAbortError();
      }
      return job.run(controller.signal);
    };

    void execute()
      .then((value) => {
        if (!job.settled) {
          job.settled = true;
          this.completedCount += 1;
          job.resolve(value);
        }
      })
      .catch((err) => {
        if (!job.settled) {
          job.settled = true;
          if (controller.signal.aborted) {
            this.cancelledCount += 1;
          }
          job.reject(err);
        }
      })
      .finally(() => {
        if (job.signal) {
          job.signal.removeEventListener('abort', forwardAbort);
          if (job.abortListener) {
            job.signal.removeEventListener('abort', job.abortListener);
          }
        }
        if (job.dedupeKey && this.dedupeMap.get(job.dedupeKey) === job) {
          this.dedupeMap.delete(job.dedupeKey);
        }
        this.activeCount = Math.max(0, this.activeCount - 1);
        this.pump();
      });
  }

  getStats(): PoolStats {
    return {
      name: this.name,
      active: this.activeCount,
      queued: this.queue.length,
      completed: this.completedCount,
      cancelled: this.cancelledCount,
      deduplicated: this.deduplicatedCount,
      maxWaitMs: this.maxWaitMs,
    };
  }
}

/**
 * Four independent bounded pools:
 * 1. networkPool: HTTP feed fetches (offloaded to native OkHttp/URLSession)
 * 2. feedParsePool: RSS/Atom/JSON parsing (Android Kotlin XmlPullParser / Web Worker / JS fallback)
 * 3. storagePool: Serialized SQLite/AsyncStorage writes prioritized by user-facing vs background
 * 4. imagePool: Bounded OG-image recovery & thumbnail metadata fetches
 */
export const networkPool = new PriorityTaskPool({
  name: 'network',
  maxConcurrency: 4,
  respectUiBusy: false,
  maxQueueSize: 160,
});

export const feedParsePool = new PriorityTaskPool({
  name: 'feed-parse',
  maxConcurrency: 2,
  respectUiBusy: false,
  maxQueueSize: 160,
});

export const storagePool = new PriorityTaskPool({
  name: 'storage',
  maxConcurrency: 1,
  respectUiBusy: true,
  maxQueueSize: 120,
});

export const imagePool = new PriorityTaskPool({
  name: 'image-recovery',
  maxConcurrency: 4,
  respectUiBusy: false,
  maxQueueSize: 80,
});

export function getSchedulerSnapshot(): PoolStats[] {
  return [
    networkPool.getStats(),
    feedParsePool.getStats(),
    storagePool.getStats(),
    imagePool.getStats(),
  ];
}
