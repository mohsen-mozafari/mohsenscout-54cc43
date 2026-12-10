import type { Story } from './feed';

export type SavedStoreAdapter = {
  getState: () => {
    items: Story[];
    ready: boolean;
    error: string;
  };
  load: () => Promise<void>;
  drainMutations: () => Promise<void>;
  syncFromRestored: (stories: Story[]) => void;
};

export type ResearchRestoreHooks = {
  cancelTimersAndDrain: () => Promise<void>;
};

let savedAdapter: SavedStoreAdapter | undefined;
let researchHooks: ResearchRestoreHooks | undefined;

// Serializes all backup restore operations so two imports can never overlap.
let restoreChain: Promise<unknown> = Promise.resolve();
let activeRestorePromise: Promise<void> | undefined;
let restoreEpoch = 0;

export function registerSavedStoreAdapter(adapter: SavedStoreAdapter): void {
  savedAdapter = adapter;
}

export function getSavedStoreAdapter(): SavedStoreAdapter | undefined {
  return savedAdapter;
}

export function registerResearchRestoreHooks(hooks: ResearchRestoreHooks): void {
  researchHooks = hooks;
}

export function getRestoreEpoch(): number {
  return restoreEpoch;
}

export function isRestoreInProgress(): boolean {
  return activeRestorePromise !== undefined;
}

/**
 * Awaits any currently active restore barrier so ordinary Research/Saved
 * persistence operations cannot interleave with or overwrite an in-progress restore.
 */
export async function waitForRestoreBarrier(): Promise<void> {
  let current = activeRestorePromise;
  while (current) {
    await current;
    current = activeRestorePromise;
  }
}

/**
 * Runs a restore operation exclusively:
 * 1. Serializes against any other concurrent restore.
 * 2. Publishes an active barrier so new mutations wait.
 * 3. Cancels Research timers and drains already-queued Research & Saved writes.
 * 4. Advances restoreEpoch so any stale pre-restore flush is invalidated.
 */
export function runExclusiveLibraryRestore<T>(task: () => Promise<T>): Promise<T> {
  const run = restoreChain.then(async () => {
    let releaseBarrier!: () => void;
    const barrier = new Promise<void>((resolve) => {
      releaseBarrier = resolve;
    });
    activeRestorePromise = barrier;
    restoreEpoch += 1;

    try {
      // Drain all pending writes that were queued before the barrier went up.
      await Promise.all([
        researchHooks?.cancelTimersAndDrain() ?? Promise.resolve(),
        savedAdapter?.drainMutations() ?? Promise.resolve(),
      ]);
      // Advance epoch again after draining so any stale write scheduled before commit is ignored.
      restoreEpoch += 1;
      return await task();
    } finally {
      activeRestorePromise = undefined;
      releaseBarrier();
    }
  });

  restoreChain = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}
