import { getMetaValueStrict, setMetaValue } from './db';
import { exportResolvedPhotos, hydrateResolvedPhotos } from './photo-quality';
import { storagePool } from './scheduler';

const RESOLVED_PHOTOS_META_KEY = 'resolved_photos_v1';

let hydrationInFlight = false;
let hydratedOk = false;
let ready = false;
const listeners = new Set<() => void>();
let persistTimer: ReturnType<typeof setTimeout> | null = null;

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
      for (const listener of Array.from(listeners)) {
        listener();
      }
      listeners.clear();
    });
}

export function schedulePersistResolvedPhotos(): void {
  if (!hydratedOk) return;
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    if (!hydratedOk) return;
    const payload = exportResolvedPhotos(600);
    void storagePool
      .enqueue(() => setMetaValue(RESOLVED_PHOTOS_META_KEY, payload), {
        priority: 'background',
        dedupeKey: 'storage:resolved-photos',
      })
      .catch(() => undefined);
  }, 1500);
}
