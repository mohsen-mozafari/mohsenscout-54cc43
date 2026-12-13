/**
 * Pure shared in-flight request pool that tracks BOTH signal-based and non-signal consumers.
 *
 * The upstream AbortController is aborted ONLY when active consumer count reaches zero,
 * preventing a cancelled UI consumer (e.g. ArticleReaderModal) from aborting a fetch still
 * required by a non-signal caller (e.g. offline project pack download).
 */

type PoolEntry<T> = {
  controller: AbortController;
  consumers: number;
  promise: Promise<T>;
};

function createAbortError(): Error {
  const err = new Error('Aborted');
  err.name = 'AbortError';
  return err;
}

export class SharedRequestPool<T> {
  private readonly entries = new Map<string, PoolEntry<T>>();

  getActiveConsumerCount(key: string): number {
    return this.entries.get(key)?.consumers ?? 0;
  }

  acquire(
    key: string,
    factory: (upstreamSignal: AbortSignal) => Promise<T>,
    signal?: AbortSignal,
    forceNew = false,
  ): Promise<T> {
    if (signal?.aborted) {
      return Promise.reject(createAbortError());
    }

    let entry = forceNew ? undefined : this.entries.get(key);
    if (entry?.controller.signal.aborted) {
      entry = undefined;
    }
    if (!entry) {
      const controller = new AbortController();
      const promise = Promise.resolve()
        .then(() => factory(controller.signal))
        .finally(() => {
          if (this.entries.get(key)?.promise === promise) {
            this.entries.delete(key);
          }
        });
      // Prevent unhandled rejection when all consumers abort before upstream rejects.
      promise.catch(() => undefined);
      const created: PoolEntry<T> = {
        controller,
        consumers: 0,
        promise,
      };
      this.entries.set(key, created);
      entry = created;
    }

    const activeEntry = entry;
    activeEntry.consumers += 1;

    if (!signal) {
      return activeEntry.promise.finally(() => {
        activeEntry.consumers = Math.max(0, activeEntry.consumers - 1);
      });
    }

    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const onAbort = () => {
        if (settled) return;
        settled = true;
        activeEntry.consumers = Math.max(0, activeEntry.consumers - 1);
        if (activeEntry.consumers === 0) {
          if (this.entries.get(key) === activeEntry) {
            this.entries.delete(key);
          }
          activeEntry.controller.abort();
        }
        reject(createAbortError());
      };

      signal.addEventListener('abort', onAbort, { once: true });
      activeEntry.promise.then(
        (value) => {
          if (settled) return;
          settled = true;
          signal.removeEventListener('abort', onAbort);
          activeEntry.consumers = Math.max(0, activeEntry.consumers - 1);
          resolve(value);
        },
        (err) => {
          if (settled) return;
          settled = true;
          signal.removeEventListener('abort', onAbort);
          activeEntry.consumers = Math.max(0, activeEntry.consumers - 1);
          reject(err);
        },
      );
    });
  }
}
