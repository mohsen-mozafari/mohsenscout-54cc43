/**
 * Multi-pool priority task scheduler and UI-responsiveness coordinator.
 *
 * Guarantees:
 * - Four independent bounded worker pools: Network, Feed Processing, Storage, Image Recovery
 * - Strict queue capacity enforcement (never exceeds maxQueueSize; evicts lower-priority tail or rejects)
 * - Separate activeJobs vs queued tracking with real cancellation for both queued and active work
 * - Ref-counted deduplication: cancelling one consumer rejects only that consumer; underlying job
 *   is aborted only when all attached consumers cancel
 * - Critical-lane slot reservation: low/background jobs cannot saturate all slots when concurrency >= 2
 * - Priority aging (fairness) so background jobs never starve indefinitely, while critical stays #1
 * - Dynamic active-desk prioritization
 */

export type TaskPriority = 'critical' | 'high' | 'normal' | 'low' | 'background';
export type ActiveDeskScope = 'space' | 'youtube' | 'search' | 'radar' | 'library' | 'other';

const PRIORITY_WEIGHT: Record<TaskPriority, number> = {
  critical: 0,
  high: 1,
  normal: 2,
  low: 3,
  background: 4,
};

let uiBusyUntil = 0;
let tabSwipeSuppressedUntil = 0;
let activeDesk: ActiveDeskScope = 'space';
const poolRegistry = new Set<PriorityTaskPool>();

export function markUiBusy(durationMs = 280): void {
  const target = Date.now() + Math.max(0, durationMs);
  if (target > uiBusyUntil) {
    uiBusyUntil = target;
  }
}

export function isUiBusy(): boolean {
  return Date.now() < uiBusyUntil;
}

export function suppressTabSwipe(durationMs = 480): void {
  const target = Date.now() + Math.max(0, durationMs);
  if (target > tabSwipeSuppressedUntil) {
    tabSwipeSuppressedUntil = target;
  }
}

export function isTabSwipeSuppressed(): boolean {
  return Date.now() < tabSwipeSuppressedUntil;
}

export function getActiveDesk(): ActiveDeskScope {
  return activeDesk;
}

/**
 * Notify the scheduler which tab or desk the user is currently viewing.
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

export function activeScopePriority(
  scope: ActiveDeskScope,
  isManual = false,
): TaskPriority {
  if (isManual) return 'critical';
  return activeDesk === scope ? 'high' : 'low';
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
    await waitAbortable(Math.min(remaining, 320), signal);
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
  rejected: number;
  deduplicated: number;
  maxWaitMs: number;
  avgWaitMs: number;
};

type ConsumerHandle = {
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
  signal?: AbortSignal;
  abortListener?: () => void;
  settled: boolean;
};

type QueuedJob = {
  id: number;
  priority: TaskPriority;
  desk?: 'space' | 'youtube';
  dedupeKey?: string;
  enqueuedAt: number;
  run: (signal: AbortSignal) => Promise<unknown>;
  controller: AbortController;
  consumers: Set<ConsumerHandle>;
  state: 'queued' | 'active' | 'settled';
};

function makeAbortError(): Error {
  const err = new Error('Aborted');
  err.name = 'AbortError';
  return err;
}

function makeQueueFullError(poolName: string): Error {
  const err = new Error(`Scheduler queue full: ${poolName}`);
  err.name = 'QueueFullError';
  return err;
}

export class PriorityTaskPool {
  readonly name: string;
  private maxConcurrency: number;
  private readonly respectUiBusy: boolean;
  private readonly maxQueueSize: number;
  private readonly agingIntervalMs: number;
  private readonly reserveCriticalSlot: boolean;
  private nextId = 1;
  private queue: QueuedJob[] = [];
  private activeJobs = new Set<QueuedJob>();
  private dedupeMap = new Map<string, QueuedJob>();
  private completedCount = 0;
  private cancelledCount = 0;
  private rejectedCount = 0;
  private deduplicatedCount = 0;
  private maxWaitMs = 0;
  private totalWaitMs = 0;
  private startedCount = 0;
  private draining = false;
  private uiIdleTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(options: {
    name: string;
    maxConcurrency: number;
    respectUiBusy?: boolean;
    maxQueueSize?: number;
    agingIntervalMs?: number;
    reserveCriticalSlot?: boolean;
  }) {
    this.name = options.name;
    this.maxConcurrency = Math.max(1, options.maxConcurrency);
    this.respectUiBusy = options.respectUiBusy ?? false;
    this.maxQueueSize = Math.max(1, options.maxQueueSize ?? 200);
    this.agingIntervalMs = Math.max(500, options.agingIntervalMs ?? 4000);
    this.reserveCriticalSlot = options.reserveCriticalSlot ?? this.maxConcurrency >= 2;
    poolRegistry.add(this);
  }

  setMaxConcurrency(limit: number): void {
    this.maxConcurrency = Math.max(1, limit);
    this.pump();
  }

  private baseWeight(job: QueuedJob): number {
    let weight = PRIORITY_WEIGHT[job.priority];
    if (job.desk && job.priority !== 'critical') {
      if (job.desk === activeDesk) {
        weight = Math.min(weight, PRIORITY_WEIGHT.high);
      } else if (activeDesk !== 'other') {
        weight = Math.max(weight, PRIORITY_WEIGHT.low);
      }
    }
    return weight;
  }

  /**
   * Computes effective priority weight with aging fairness.
   * Non-critical jobs gradually improve priority the longer they wait,
   * preventing starvation while guaranteeing critical (0) always runs first.
   */
  private effectiveWeight(job: QueuedJob, now = Date.now()): number {
    const base = this.baseWeight(job);
    if (base === 0) return 0;
    const waitMs = Math.max(0, now - job.enqueuedAt);
    const agingSteps = Math.floor(waitMs / this.agingIntervalMs);
    // Never age all the way to 0 (critical); minimum aged weight is 0.5
    return Math.max(0.5, base - agingSteps * 0.5);
  }

  private sortQueue(): void {
    const now = Date.now();
    this.queue.sort((a, b) => {
      const diff = this.effectiveWeight(a, now) - this.effectiveWeight(b, now);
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

  private attachConsumer<T>(job: QueuedJob, signal?: AbortSignal): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const handle: ConsumerHandle = {
        // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- PriorityTaskPool stores heterogeneous jobs keyed by matching caller type
        resolve: (value) => resolve(value as T),
        reject,
        signal,
        settled: false,
      };
      job.consumers.add(handle);

      if (signal) {
        const onAbort = () => {
          if (handle.settled) return;
          handle.settled = true;
          job.consumers.delete(handle);
          this.cancelledCount += 1;
          handle.reject(makeAbortError());

          // Only cancel the underlying job when ALL attached consumers have aborted!
          if (job.consumers.size === 0 && job.state !== 'settled') {
            this.cancelUnderlyingJob(job);
          }
        };
        handle.abortListener = onAbort;
        signal.addEventListener('abort', onAbort, { once: true });
      }
    });
  }

  private cleanupConsumerListeners(job: QueuedJob): void {
    for (const consumer of job.consumers) {
      if (consumer.signal && consumer.abortListener) {
        consumer.signal.removeEventListener('abort', consumer.abortListener);
      }
    }
  }

  private cancelUnderlyingJob(job: QueuedJob): void {
    if (job.state === 'settled') return;
    const wasQueued = job.state === 'queued';
    if (wasQueued) {
      const idx = this.queue.indexOf(job);
      if (idx >= 0) this.queue.splice(idx, 1);
      job.state = 'settled';
      if (job.dedupeKey && this.dedupeMap.get(job.dedupeKey) === job) {
        this.dedupeMap.delete(job.dedupeKey);
      }
    }
    job.controller.abort();
    // Reject any remaining consumers (e.g. if evicted by queue overflow)
    for (const consumer of job.consumers) {
      if (!consumer.settled) {
        consumer.settled = true;
        if (consumer.signal && consumer.abortListener) {
          consumer.signal.removeEventListener('abort', consumer.abortListener);
        }
        consumer.reject(makeAbortError());
      }
    }
    job.consumers.clear();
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

    // Ref-counted deduplication: attach this consumer independently so cancelling
    // one caller never aborts another caller sharing the same in-flight/queued job.
    if (options.dedupeKey) {
      const existing = this.dedupeMap.get(options.dedupeKey);
      if (existing && existing.state !== 'settled' && !existing.controller.signal.aborted) {
        this.deduplicatedCount += 1;
        if (PRIORITY_WEIGHT[priority] < PRIORITY_WEIGHT[existing.priority]) {
          existing.priority = priority;
          if (existing.state === 'queued') {
            this.sortQueue();
            this.pump();
          }
        }
        return this.attachConsumer<T>(existing, signal);
      }
    }

    const job: QueuedJob = {
      id: this.nextId++,
      priority,
      desk: options.desk,
      dedupeKey: options.dedupeKey,
      enqueuedAt: Date.now(),
      run,
      controller: new AbortController(),
      consumers: new Set(),
      state: 'queued',
    };

    // Strict queue capacity enforcement: never exceed maxQueueSize.
    if (this.queue.length >= this.maxQueueSize) {
      this.sortQueue();
      const now = Date.now();
      const victim = this.queue[this.queue.length - 1];
      if (victim && this.effectiveWeight(victim, now) > this.effectiveWeight(job, now)) {
        this.queue.pop();
        this.cancelledCount += 1;
        this.cancelUnderlyingJob(victim);
      } else {
        this.rejectedCount += 1;
        return Promise.reject(makeQueueFullError(this.name));
      }
    }

    const consumerPromise = this.attachConsumer<T>(job, signal);
    this.queue.push(job);
    this.sortQueue();
    if (options.dedupeKey) {
      this.dedupeMap.set(options.dedupeKey, job);
    }

    this.pump();
    return consumerPromise;
  }

  private canStartJob(job: QueuedJob): boolean {
    if (this.activeJobs.size >= this.maxConcurrency) return false;
    // Defer low/background jobs while UI is busy WITHOUT occupying an active worker slot,
    // so critical/high jobs (especially in the 1-slot storage pool) are never stalled behind them.
    if (
      this.respectUiBusy &&
      job.priority !== 'critical' &&
      job.priority !== 'high' &&
      isUiBusy()
    ) {
      this.scheduleUiIdlePump();
      return false;
    }
    // Reserve 1 slot for critical/high work when pool has >= 2 slots
    if (
      this.reserveCriticalSlot &&
      this.maxConcurrency >= 2 &&
      this.activeJobs.size >= this.maxConcurrency - 1
    ) {
      const weight = this.baseWeight(job);
      if (weight >= PRIORITY_WEIGHT.low) {
        return false;
      }
    }
    return true;
  }

  private scheduleUiIdlePump(): void {
    if (this.uiIdleTimer !== null) return;
    const delayMs = Math.max(16, Math.min(320, uiBusyUntil - Date.now() + 8));
    this.uiIdleTimer = setTimeout(() => {
      this.uiIdleTimer = null;
      this.pump();
    }, delayMs);
  }

  private pump(): void {
    if (this.draining) return;
    this.draining = true;
    try {
      if (this.queue.length > 1) {
        this.sortQueue();
      }
      let idx = 0;
      while (this.activeJobs.size < this.maxConcurrency && idx < this.queue.length) {
        const next = this.queue[idx];
        if (!next || next.state !== 'queued') {
          this.queue.splice(idx, 1);
          continue;
        }
        if (next.consumers.size === 0 || next.controller.signal.aborted) {
          this.queue.splice(idx, 1);
          next.state = 'settled';
          if (next.dedupeKey && this.dedupeMap.get(next.dedupeKey) === next) {
            this.dedupeMap.delete(next.dedupeKey);
          }
          continue;
        }
        if (!this.canStartJob(next)) {
          idx += 1;
          continue;
        }
        this.queue.splice(idx, 1);
        this.startJob(next);
      }
    } finally {
      this.draining = false;
    }
  }

  private startJob(job: QueuedJob): void {
    job.state = 'active';
    this.activeJobs.add(job);
    const waitMs = Math.max(0, Date.now() - job.enqueuedAt);
    if (waitMs > this.maxWaitMs) this.maxWaitMs = waitMs;
    this.totalWaitMs += waitMs;
    this.startedCount += 1;

    const execute = async () => {
      if (
        this.respectUiBusy &&
        job.priority !== 'critical' &&
        job.priority !== 'high' &&
        isUiBusy()
      ) {
        await waitForUiIdle(job.controller.signal);
      }
      if (job.controller.signal.aborted) {
        throw makeAbortError();
      }
      return job.run(job.controller.signal);
    };

    void execute()
      .then((value) => {
        if (job.state !== 'settled') {
          job.state = 'settled';
          this.completedCount += 1;
          this.cleanupConsumerListeners(job);
          for (const consumer of job.consumers) {
            if (!consumer.settled) {
              consumer.settled = true;
              consumer.resolve(value);
            }
          }
          job.consumers.clear();
        }
      })
      .catch((err) => {
        if (job.state !== 'settled') {
          job.state = 'settled';
          this.cleanupConsumerListeners(job);
          for (const consumer of job.consumers) {
            if (!consumer.settled) {
              consumer.settled = true;
              consumer.reject(err);
            }
          }
          job.consumers.clear();
        }
      })
      .finally(() => {
        if (job.dedupeKey && this.dedupeMap.get(job.dedupeKey) === job) {
          this.dedupeMap.delete(job.dedupeKey);
        }
        this.activeJobs.delete(job);
        this.pump();
      });
  }

  getStats(): PoolStats {
    return {
      name: this.name,
      active: this.activeJobs.size,
      queued: this.queue.length,
      completed: this.completedCount,
      cancelled: this.cancelledCount,
      rejected: this.rejectedCount,
      deduplicated: this.deduplicatedCount,
      maxWaitMs: this.maxWaitMs,
      avgWaitMs: this.startedCount > 0 ? Math.round(this.totalWaitMs / this.startedCount) : 0,
    };
  }
}

/**
 * Four independent bounded pools tuned for mobile CPU & memory budgets:
 * 1. networkPool: HTTP feed fetches (offloaded to native OkHttp/URLSession), 4 slots (1 reserved for critical/high)
 * 2. feedParsePool: RSS/Atom/RDF/JSON parsing (Kotlin thread pool / Web Worker), 2 slots (1 reserved for critical/high)
 * 3. storagePool: Serialized SQLite/AsyncStorage writes prioritized by user-facing vs background
 * 4. imagePool: Bounded OG-image recovery & thumbnail metadata fetches, 3 slots (1 reserved for critical/high)
 */
export const networkPool = new PriorityTaskPool({
  name: 'network',
  maxConcurrency: 8,
  respectUiBusy: false,
  maxQueueSize: 120,
  reserveCriticalSlot: true,
});

export const feedParsePool = new PriorityTaskPool({
  name: 'feed-parse',
  maxConcurrency: 4,
  respectUiBusy: false,
  maxQueueSize: 120,
  reserveCriticalSlot: true,
});

export const storagePool = new PriorityTaskPool({
  name: 'storage',
  maxConcurrency: 1,
  respectUiBusy: true,
  maxQueueSize: 256,
  reserveCriticalSlot: false,
});

export const imagePool = new PriorityTaskPool({
  name: 'image-recovery',
  maxConcurrency: 3,
  respectUiBusy: false,
  maxQueueSize: 64,
  reserveCriticalSlot: true,
});

export function getSchedulerSnapshot(): PoolStats[] {
  return [
    networkPool.getStats(),
    feedParsePool.getStats(),
    storagePool.getStats(),
    imagePool.getStats(),
  ];
}
