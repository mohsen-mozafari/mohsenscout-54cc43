import { getMetaValueStrict, setMetaValueStrict } from './db';
import { exportResolvedPhotos, hydrateResolvedPhotos } from './photo-quality';
import { storagePool } from './scheduler';

const RESOLVED_PHOTOS_META_KEY = 'resolved_photos_v1';

let hydrationInFlight = false;
let hydratedOk = false;
let ready = false;
const listeners = new Set<() => void>();
let persistTimer: ReturnType<typeof setTimeout> | null = null;
let dirty = false;
let persistInFlight: Promise<void> | null = null;

export function areResolvedPhotosReady(): boolean {
  return ready;
}

export function subscribeResolvedPhotos(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function ensureResolvedPhotosHydrated(): void {
  if (hydratedOk || hydrationInFlight) return;
  hydrationInFlight = true;
  void getMetaValueStrict(RESOLVED_PHOTOS_META_KEY)
    .then((res) => {
      if (res.ok) {
        hydrateResolvedPhotos(res.data);
        hydratedOk = true;
      }
    })
    .catch(() => undefined)
    .finally(() => {
      hydrationInFlight = false;
      ready = true;
      if (hydratedOk && dirty) {
        schedulePersistResolvedPhotos();
      }
      for (const listener of Array.from(listeners)) {
        listener();
      }
      listeners.clear();
    });
}

export function schedulePersistResolvedPhotos(): void {
  dirty = true;
  if (!hydratedOk) return;
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    void flushResolvedPhotosNow().catch(() => undefined);
  }, 1500);
}

export async function flushResolvedPhotosNow(): Promise<void> {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  while (persistInFlight || dirty) {
    if (persistInFlight) {
      await persistInFlight.catch(() => undefined);
      continue;
    }
    if (!hydratedOk || !dirty) return;
    dirty = false;
    const payload = exportResolvedPhotos(600);
    const run = storagePool
      .enqueue(() => setMetaValueStrict(RESOLVED_PHOTOS_META_KEY, payload), {
        priority: 'high',
      })
      .catch((err) => {
        dirty = true;
        throw err;
      });
    const tracked = run.finally(() => {
      if (persistInFlight === tracked) persistInFlight = null;
    });
    persistInFlight = tracked;
    await tracked;
  }
}
