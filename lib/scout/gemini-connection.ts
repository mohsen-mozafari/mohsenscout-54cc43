import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { create } from 'zustand';
import { recordDiagnostic } from './crash-log';
import {
  AUTO_GEMINI_FALLBACK_MODELS,
  CURATED_GEMINI_MODELS,
  DEPRECATED_GEMINI_MODEL_RE,
  MAX_AUTO_FALLBACK_MODELS,
  NON_TEXT_GEMINI_MODEL_RE,
  buildGeminiFallbackChain,
  getGeminiModelStrengthScore,
  isSupportedGeminiTextModelId,
  normalizeGeminiModelId,
  sortGeminiModelsByStrength,
  type GeminiModelOption,
  type GeminiModelTier,
} from './gemini-models';
import {
  getGlobalGeminiQuotaLedger,
  resetGlobalGeminiQuotaLedger,
} from './gemini-quota-manager';

export {
  AUTO_GEMINI_FALLBACK_MODELS,
  CURATED_GEMINI_MODELS,
  DEPRECATED_GEMINI_MODEL_RE,
  MAX_AUTO_FALLBACK_MODELS,
  NON_TEXT_GEMINI_MODEL_RE,
  buildGeminiFallbackChain,
  getGeminiModelStrengthScore,
  isSupportedGeminiTextModelId,
  normalizeGeminiModelId,
  sortGeminiModelsByStrength,
  type GeminiModelOption,
  type GeminiModelTier,
};

const GEMINI_KEY_STORAGE_ID = 'scout.gemini.apiKey';
const GEMINI_PREFS_STORAGE_KEY = 'scout:gemini:prefs:v1';
const GEMINI_QUOTA_STORAGE_KEY = 'scout:gemini:quota:v1';

let sessionKey = '';
let mutationEpoch = 0;
let mutationChain: Promise<void> = Promise.resolve();

export const geminiWebSession = Platform.OS === 'web';

export type GeminiConnectionStatus =
  | 'Not configured'
  | 'Not tested'
  | 'Connected'
  | 'Invalid'
  | 'Quota';

function serializeMutation(task: () => Promise<void>): Promise<void> {
  const next = mutationChain.then(task, task);
  mutationChain = next.catch(() => undefined);
  return next;
}

interface PersistedGeminiPrefs {
  selectedModel: string;
  discoveredModels: string[];
}

async function readPrefs(): Promise<PersistedGeminiPrefs> {
  try {
    const raw = await AsyncStorage.getItem(GEMINI_PREFS_STORAGE_KEY);
    if (!raw) return { selectedModel: 'auto', discoveredModels: [] };
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { selectedModel: 'auto', discoveredModels: [] };
    }
    const rawSelected =
      'selectedModel' in parsed && typeof parsed.selectedModel === 'string'
        ? parsed.selectedModel
        : 'auto';
    const selected =
      rawSelected === 'auto' || isSupportedGeminiTextModelId(rawSelected)
        ? rawSelected === 'auto'
          ? 'auto'
          : normalizeGeminiModelId(rawSelected)
        : 'auto';
    const rawDiscovered =
      'discoveredModels' in parsed && Array.isArray(parsed.discoveredModels)
        ? parsed.discoveredModels
        : [];
    const discovered = sortGeminiModelsByStrength(
      rawDiscovered.filter((item): item is string => typeof item === 'string'),
    ).slice(0, 16);
    return { selectedModel: selected, discoveredModels: discovered };
  } catch {
    return { selectedModel: 'auto', discoveredModels: [] };
  }
}

async function writePrefs(prefs: PersistedGeminiPrefs): Promise<void> {
  try {
    await AsyncStorage.setItem(GEMINI_PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch (err) {
    recordDiagnostic(
      'storage',
      'Gemini model prefs write failed',
      err instanceof Error ? err.message : String(err),
    );
  }
}

export async function hydrateGeminiQuotaLedger(): Promise<void> {
  try {
    const raw = await AsyncStorage.getItem(GEMINI_QUOTA_STORAGE_KEY);
    if (!raw) return;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
    getGlobalGeminiQuotaLedger().hydrate(parsed);
  } catch {
    // Non-fatal: fresh in-memory ledger stays active.
  }
}

export async function persistGeminiQuotaLedger(): Promise<void> {
  try {
    const snapshot = getGlobalGeminiQuotaLedger().serialize();
    await AsyncStorage.setItem(GEMINI_QUOTA_STORAGE_KEY, JSON.stringify(snapshot));
  } catch (err) {
    recordDiagnostic(
      'storage',
      'Gemini quota ledger write failed',
      err instanceof Error ? err.message : String(err),
    );
  }
}

export async function resetGeminiQuotaLedgerForNewKey(): Promise<void> {
  resetGlobalGeminiQuotaLedger();
  try {
    await AsyncStorage.removeItem(GEMINI_QUOTA_STORAGE_KEY);
  } catch {
    // Non-fatal.
  }
}

export interface GeminiConnectionState {
  configured: boolean;
  status: GeminiConnectionStatus;
  selectedModel: string;
  discoveredModels: string[];
  lastUsedModel: string;
  lastFallbackNote: string;
  storageError: string;
  revision: number;
  initialize: () => Promise<void>;
  replaceKey: (key: string) => Promise<void>;
  removeKey: () => Promise<void>;
  mark: (status: GeminiConnectionStatus) => void;
  setSelectedModel: (model: string) => Promise<void>;
  setDiscoveredModels: (models: string[]) => Promise<void>;
  recordRunTelemetry: (lastUsedModel: string, fallbackNote: string) => void;
}

export const useGeminiConnection = create<GeminiConnectionState>((set, get) => ({
  configured: false,
  status: 'Not configured',
  selectedModel: 'auto',
  discoveredModels: [],
  lastUsedModel: '',
  lastFallbackNote: '',
  storageError: '',
  revision: 0,

  async initialize() {
    const startEpoch = mutationEpoch;
    try {
      const [key, prefs] = await Promise.all([
        getGeminiKey(),
        readPrefs(),
        hydrateGeminiQuotaLedger(),
      ]);
      if (mutationEpoch !== startEpoch) return;
      set((state) => ({
        storageError: '',
        selectedModel: prefs.selectedModel,
        discoveredModels: prefs.discoveredModels,
        ...(key && !state.configured ? { configured: true, status: 'Not tested' as const } : {}),
      }));
    } catch (err) {
      if (mutationEpoch !== startEpoch) return;
      const msg =
        err instanceof Error ? err.message : 'Could not access secure Gemini key storage.';
      recordDiagnostic('storage', 'Gemini SecureStore read failed during initialize', msg);
      set({ storageError: msg });
    }
  },

  async replaceKey(rawKey) {
    const cleanKey = rawKey.trim();
    if (!cleanKey || /\s/.test(cleanKey)) {
      throw new Error('کلید Gemini نباید شامل فاصله باشد.');
    }
    return serializeMutation(async () => {
      mutationEpoch += 1;
      try {
        if (geminiWebSession) sessionKey = cleanKey;
        else await SecureStore.setItemAsync(GEMINI_KEY_STORAGE_ID, cleanKey);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Secure storage write failed.';
        recordDiagnostic('storage', 'Gemini SecureStore setItemAsync failed', msg);
        set({ storageError: msg });
        throw new Error('ذخیره کلید Gemini در حافظه امن ممکن نشد.', { cause: err });
      }
      await resetGeminiQuotaLedgerForNewKey();
      await writePrefs({ selectedModel: 'auto', discoveredModels: [] });
      set((state) => ({
        configured: true,
        status: 'Not tested',
        selectedModel: 'auto',
        discoveredModels: [],
        lastUsedModel: '',
        lastFallbackNote: '',
        storageError: '',
        revision: state.revision + 1,
      }));
    });
  },

  async removeKey() {
    return serializeMutation(async () => {
      mutationEpoch += 1;
      try {
        if (geminiWebSession) sessionKey = '';
        else await SecureStore.deleteItemAsync(GEMINI_KEY_STORAGE_ID);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Secure storage delete failed.';
        recordDiagnostic('storage', 'Gemini SecureStore deleteItemAsync failed', msg);
        set({ storageError: msg });
        throw new Error('حذف کلید Gemini از حافظه امن ممکن نشد.', { cause: err });
      }
      await resetGeminiQuotaLedgerForNewKey();
      await writePrefs({ selectedModel: 'auto', discoveredModels: [] });
      set((state) => ({
        configured: false,
        status: 'Not configured',
        selectedModel: 'auto',
        discoveredModels: [],
        lastUsedModel: '',
        lastFallbackNote: '',
        storageError: '',
        revision: state.revision + 1,
      }));
    });
  },

  mark(status) {
    set({ status });
  },

  async setSelectedModel(rawModel) {
    const normalized =
      rawModel === 'auto'
        ? 'auto'
        : isSupportedGeminiTextModelId(rawModel)
          ? normalizeGeminiModelId(rawModel)
          : 'auto';
    set({ selectedModel: normalized });
    await writePrefs({
      selectedModel: normalized,
      discoveredModels: get().discoveredModels,
    });
  },

  async setDiscoveredModels(models) {
    const clean = sortGeminiModelsByStrength(models).slice(0, 16);
    set({ discoveredModels: clean });
    await writePrefs({
      selectedModel: get().selectedModel,
      discoveredModels: clean,
    });
  },

  recordRunTelemetry(lastUsedModel, fallbackNote) {
    set({ lastUsedModel, lastFallbackNote: fallbackNote });
  },
}));

export async function getGeminiKey(): Promise<string> {
  if (geminiWebSession) return sessionKey;
  try {
    return (await SecureStore.getItemAsync(GEMINI_KEY_STORAGE_ID)) ?? '';
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Secure storage unavailable.';
    recordDiagnostic('storage', 'Gemini SecureStore getItemAsync failed', msg);
    throw new Error('خواندن کلید Gemini از حافظه امن ممکن نشد.', { cause: err });
  }
}
