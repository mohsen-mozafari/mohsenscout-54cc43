import type { DbReadResult } from './db-types';

export type TranslationMode = 'auto' | 'offline' | 'online';

export const LEGACY_MODE_KEY = 'scout:translation:mode:v1';
export const META_MODE_KEY = 'translation:mode';

export function isTranslationMode(value: unknown): value is TranslationMode {
  return value === 'auto' || value === 'offline' || value === 'online';
}

export type TranslationModeStorage = {
  getMetaStrict: (key: string) => Promise<DbReadResult<string | null>>;
  setMetaStrict: (key: string, value: string) => Promise<void>;
  getLegacy: (key: string) => Promise<string | null>;
  removeLegacy: (key: string) => Promise<void>;
};

export type TranslationModeController = {
  getMode: () => TranslationMode;
  isHydrated: () => boolean;
  ensureHydrated: () => Promise<TranslationMode>;
  setMode: (mode: TranslationMode) => Promise<void>;
};

export function createTranslationModeController(
  storage: TranslationModeStorage,
  onModeChange?: (mode: TranslationMode) => void,
): TranslationModeController {
  let currentMode: TranslationMode = 'auto';
  let hydrated = false;
  let selectionRevision = 0;
  let hydrationJob: Promise<TranslationMode> | undefined;

  function applyMode(mode: TranslationMode) {
    currentMode = mode;
    onModeChange?.(mode);
  }

  function ensureHydrated(): Promise<TranslationMode> {
    if (hydrated) return Promise.resolve(currentMode);
    if (hydrationJob) return hydrationJob;

    const startRevision = selectionRevision;
    hydrationJob = (async () => {
      try {
        const metaRes = await storage.getMetaStrict(META_MODE_KEY);
        if (!metaRes.ok) {
          // Temporary read failure: keep current mode and leave hydrated=false so a later call can retry.
          return currentMode;
        }

        let saved = metaRes.data;
        if (!isTranslationMode(saved)) {
          let legacy: string | null = null;
          try {
            legacy = await storage.getLegacy(LEGACY_MODE_KEY);
          } catch {
            // Legacy storage failed; do not mark hydrated so we can retry later.
            return currentMode;
          }
          if (isTranslationMode(legacy)) {
            saved = legacy;
            // Only migrate legacy preference if user has not explicitly selected a newer mode meanwhile.
            if (selectionRevision === startRevision) {
              await storage.setMetaStrict(META_MODE_KEY, legacy).catch(() => undefined);
              await storage.removeLegacy(LEGACY_MODE_KEY).catch(() => undefined);
            }
          }
        }

        hydrated = true;
        // Prevent a delayed storage read from overwriting a mode the user selected while hydration was pending.
        if (selectionRevision === startRevision && isTranslationMode(saved)) {
          applyMode(saved);
        }
        return currentMode;
      } finally {
        hydrationJob = undefined;
      }
    })();

    return hydrationJob;
  }

  async function setMode(mode: TranslationMode): Promise<void> {
    selectionRevision += 1;
    hydrated = true;
    applyMode(mode);
    await storage.setMetaStrict(META_MODE_KEY, mode).catch(() => undefined);
  }

  return {
    getMode: () => currentMode,
    isHydrated: () => hydrated,
    ensureHydrated,
    setMode,
  };
}
