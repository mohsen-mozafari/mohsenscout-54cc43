/**
 * Cooperative UI-priority scheduler.
 *
 * Keeps navigation transitions, tab switches, gestures, and initial screen paints
 * responsive by allowing interactive UI work to temporarily preempt background
 * feed parsing, clustering, and cache persistence.
 */
let uiBusyUntil = 0;

/**
 * Signal that the user just triggered a high-priority UI transition (e.g. tab switch).
 * Background workers will pause until the window elapses and the next frame paints.
 */
export function markUiBusy(durationMs = 360): void {
  const target = Date.now() + Math.max(0, durationMs);
  if (target > uiBusyUntil) {
    uiBusyUntil = target;
  }
}

export function isUiBusy(): boolean {
  return Date.now() < uiBusyUntil;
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

/**
 * Wait until any active UI transition / interaction window finishes, then yield a frame.
 */
export async function waitForUiIdle(signal?: AbortSignal): Promise<void> {
  for (;;) {
    if (signal?.aborted) return;
    const remaining = uiBusyUntil - Date.now();
    if (remaining <= 0) break;
    await waitAbortable(Math.min(remaining, 400), signal);
  }
  if (signal?.aborted) return;
  await waitForNextFrame(signal);
}

/**
 * Yield to the event loop and pause if a UI transition is currently in progress.
 */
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

/**
 * Schedule a low-priority callback after current animation frames settle.
 */
export function runWhenUiIdle(task: () => void): void {
  void waitForUiIdle().then(() => {
    try {
      task();
    } catch {
      // Background idle task failures should never surface as unhandled rejections.
    }
  });
}
