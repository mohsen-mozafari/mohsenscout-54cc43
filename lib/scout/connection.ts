import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { create } from 'zustand';
import { recordDiagnostic } from './crash-log';
import { clearVideoCache } from './youtube';

const id = 'scout.youtube.apiKey';
let sessionKey = '';
let mutationEpoch = 0;
let mutationChain: Promise<void> = Promise.resolve();
export const webSession = Platform.OS === 'web';
export type ConnectionStatus = 'Not configured' | 'Not tested' | 'Connected' | 'Invalid';

function serializeMutation(task: () => Promise<void>): Promise<void> {
  const next = mutationChain.then(task, task);
  mutationChain = next.catch(() => undefined);
  return next;
}

export const useConnection = create<{
  configured: boolean;
  status: ConnectionStatus;
  revision: number;
  storageError: string;
  mark: (status: ConnectionStatus) => void;
  initialize: () => Promise<void>;
  replace: (key: string) => Promise<void>;
  remove: () => Promise<void>;
}>((set) => ({
  configured: false,
  status: 'Not configured',
  revision: 0,
  storageError: '',
  mark: (status) => set({ status }),
  async initialize() {
    const startEpoch = mutationEpoch;
    try {
      const key = await getKey();
      if (mutationEpoch !== startEpoch) return;
      set((state) => ({
        storageError: '',
        ...(key && !state.configured ? { configured: true, status: 'Not tested' as const } : {}),
      }));
    } catch (err) {
      if (mutationEpoch !== startEpoch) return;
      const msg = err instanceof Error ? err.message : 'Could not access secure key storage.';
      recordDiagnostic('storage', 'SecureStore key read failed during initialize', msg);
      set({ storageError: msg });
    }
  },
  async replace(key) {
    return serializeMutation(async () => {
      mutationEpoch += 1;
      try {
        if (webSession) sessionKey = key;
        else await SecureStore.setItemAsync(id, key);
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Could not save API key to secure storage.';
        recordDiagnostic('storage', 'SecureStore key write failed', msg);
        set({ storageError: msg });
        throw new Error('Could not save the API key to secure storage. Try again.', { cause: err });
      }
      clearVideoCache();
      set((state) => ({
        configured: true,
        status: 'Not tested',
        storageError: '',
        revision: state.revision + 1,
      }));
    });
  },
  async remove() {
    return serializeMutation(async () => {
      mutationEpoch += 1;
      try {
        if (webSession) sessionKey = '';
        else await SecureStore.deleteItemAsync(id);
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Could not remove API key from secure storage.';
        recordDiagnostic('storage', 'SecureStore key delete failed', msg);
        set({ storageError: msg });
        throw new Error('Could not remove the API key from secure storage. Try again.', {
          cause: err,
        });
      }
      clearVideoCache();
      set((state) => ({
        configured: false,
        status: 'Not configured',
        storageError: '',
        revision: state.revision + 1,
      }));
    });
  },
}));

export async function getKey(): Promise<string> {
  if (webSession) return sessionKey;
  try {
    return (await SecureStore.getItemAsync(id)) ?? '';
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Secure storage unavailable.';
    recordDiagnostic('storage', 'SecureStore getItemAsync failed', msg);
    throw new Error('Could not read the saved YouTube API key from secure storage.', {
      cause: err,
    });
  }
}
