export function makeAbortError(): Error {
  const err = new Error('Translation cancelled.');
  err.name = 'AbortError';
  return err;
}

export type TranslationPriority = 'high' | 'normal' | 'low';

const TRANSLATION_PRIORITY_WEIGHT: Record<TranslationPriority, number> = {
  high: 0,
  normal: 1,
  low: 2,
};

export function createBoundedWorkQueue(maxPending: number, maxConcurrent: number) {
  type Entry = {
    priority: TranslationPriority;
    seq: number;
    run: () => Promise<void>;
    cancel: () => void;
  };
  const pending: Entry[] = [];
  let runningCount = 0;
  let nextSeq = 0;

  function drain(): void {
    while (runningCount < maxConcurrent && pending.length > 0) {
      pending.sort(
        (a, b) =>
          TRANSLATION_PRIORITY_WEIGHT[a.priority] - TRANSLATION_PRIORITY_WEIGHT[b.priority] ||
          a.seq - b.seq,
      );
      const entry = pending.shift();
      if (!entry) break;
      runningCount += 1;
      void entry.run().finally(() => {
        runningCount = Math.max(0, runningCount - 1);
        drain();
      });
    }
  }

  return function enqueue<T>(
    operation: () => Promise<T>,
    signal?: AbortSignal,
    priority: TranslationPriority = 'normal',
  ): Promise<T> {
    if (signal?.aborted) {
      return Promise.reject(makeAbortError());
    }
    if (pending.length + runningCount >= maxPending) {
      return Promise.reject(
        new Error('Translation queue is busy. Please wait a moment and try again.'),
      );
    }

    return new Promise<T>((resolve, reject) => {
      let settled = false;
      let started = false;

      const cleanup = () => {
        signal?.removeEventListener('abort', onAbort);
      };

      const entry: Entry = {
        priority,
        seq: nextSeq++,
        run: async () => {
          if (settled || signal?.aborted) {
            cleanup();
            if (!settled) {
              settled = true;
              reject(makeAbortError());
            }
            return;
          }
          started = true;
          try {
            const value = await operation();
            cleanup();
            if (!settled) {
              settled = true;
              resolve(value);
            }
          } catch (err) {
            cleanup();
            if (!settled) {
              settled = true;
              reject(err);
            }
          }
        },
        cancel: () => {
          cleanup();
          if (!settled) {
            settled = true;
            reject(makeAbortError());
          }
        },
      };

      const onAbort = () => {
        if (!started) {
          const idx = pending.indexOf(entry);
          if (idx >= 0) {
            pending.splice(idx, 1);
          }
        }
        entry.cancel();
      };

      signal?.addEventListener('abort', onAbort, { once: true });
      pending.push(entry);
      drain();
    });
  };
}
