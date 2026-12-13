import type { DbReadResult } from './db-types';
import type { LoadedPhoto } from './photo-quality';

export const SAVED_PHOTOS_META_KEY = 'saved:photos:v1';
export const MAX_SAVED_PHOTO_HISTORY = 250;

export type SavePhotoResult = {
  savedToDevice: boolean;
  alreadySaved: boolean;
  historyPersisted: boolean;
  historyError?: string;
};

export type PhotoHistoryStorage = {
  getMetaStrict: (key: string) => Promise<DbReadResult<string | null>>;
  setMetaStrict: (key: string, value: string) => Promise<void>;
};

export function createPhotoSaver(deps: {
  storage: PhotoHistoryStorage;
  saveOriginal: (photo: LoadedPhoto, onProgress: (value: number | null) => void) => Promise<void>;
}) {
  const saved = new Set<string>();
  const pending = new Map<string, Promise<SavePhotoResult>>();
  let hydrated = false;
  let lastHydrationError = '';
  let hydrationJob: Promise<{ ok: boolean; error?: string }> | undefined;

  function rememberSavedUri(uri: string) {
    if (saved.has(uri)) saved.delete(uri);
    saved.add(uri);
    while (saved.size > MAX_SAVED_PHOTO_HISTORY) {
      const oldest = saved.values().next().value;
      if (oldest === undefined) break;
      saved.delete(oldest);
    }
  }

  function ensureSavedPhotosHydrated(): Promise<{ ok: boolean; error?: string }> {
    if (hydrated) return Promise.resolve({ ok: true });
    hydrationJob ??= (async () => {
      try {
        const res = await deps.storage.getMetaStrict(SAVED_PHOTOS_META_KEY);
        if (!res.ok) {
          lastHydrationError = res.error;
          return { ok: false, error: res.error };
        }
        const raw = res.data;
        if (raw !== null && raw !== '') {
          let parsed: unknown;
          try {
            parsed = JSON.parse(raw);
          } catch {
            lastHydrationError = 'Saved photo history is corrupted.';
            return { ok: false, error: lastHydrationError };
          }
          if (!Array.isArray(parsed)) {
            lastHydrationError = 'Saved photo history has an invalid format.';
            return { ok: false, error: lastHydrationError };
          }
          for (const item of parsed) {
            if (typeof item === 'string' && item) rememberSavedUri(item);
          }
        }
        hydrated = true;
        lastHydrationError = '';
        return { ok: true };
      } catch (err) {
        lastHydrationError =
          err instanceof Error ? err.message : 'Could not read saved photo history.';
        return { ok: false, error: lastHydrationError };
      } finally {
        hydrationJob = undefined;
      }
    })();
    return hydrationJob;
  }

  async function persistSavedPhotos(): Promise<{ ok: true } | { ok: false; error: string }> {
    // Retry hydration once if a prior read failed, so we never overwrite unread history.
    if (!hydrated) {
      const retry = await ensureSavedPhotosHydrated();
      if (!retry.ok) {
        return {
          ok: false,
          error:
            'Photo saved to your device, but saved-photo history could not be read. Duplicate protection may reset after restart.',
        };
      }
    }
    const list = Array.from(saved).slice(-MAX_SAVED_PHOTO_HISTORY);
    try {
      await deps.storage.setMetaStrict(SAVED_PHOTOS_META_KEY, JSON.stringify(list));
      return { ok: true };
    } catch {
      return {
        ok: false,
        error:
          'Photo saved to your device, but saved-photo history could not be stored. Duplicate protection may reset after restart.',
      };
    }
  }

  function isPhotoSaved(uri: string) {
    return saved.has(uri);
  }

  function isHistoryHydrated() {
    return hydrated;
  }

  function savePhoto(
    photo: LoadedPhoto,
    onProgress: (value: number | null) => void,
  ): Promise<SavePhotoResult> {
    const { uri } = photo;
    if (hydrated && isPhotoSaved(uri)) {
      return Promise.resolve({
        savedToDevice: false,
        alreadySaved: true,
        historyPersisted: true,
      });
    }
    const existing = pending.get(uri);
    if (existing) return existing;

    const task = (async (): Promise<SavePhotoResult> => {
      const hydration = await ensureSavedPhotosHydrated();
      if (isPhotoSaved(uri)) {
        return {
          savedToDevice: false,
          alreadySaved: true,
          historyPersisted: hydration.ok,
          ...(hydration.ok ? {} : { historyError: lastHydrationError }),
        };
      }

      // Always allow saving to the device even if local history metadata could not be read.
      await deps.saveOriginal(photo, onProgress);
      rememberSavedUri(uri);

      const persisted = await persistSavedPhotos();
      return {
        savedToDevice: true,
        alreadySaved: false,
        historyPersisted: persisted.ok,
        ...(persisted.ok ? {} : { historyError: persisted.error }),
      };
    })().finally(() => pending.delete(uri));

    pending.set(uri, task);
    return task;
  }

  return {
    ensureSavedPhotosHydrated,
    isPhotoSaved,
    isHistoryHydrated,
    savePhoto,
  };
}
