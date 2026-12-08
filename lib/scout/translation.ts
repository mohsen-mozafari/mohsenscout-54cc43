import AsyncStorage from '@react-native-async-storage/async-storage';
import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import { create } from 'zustand';
import { z } from 'zod';
import { storySchema, type Story } from './feed';
import { translatePartsOnline } from './online-translate';
import { translateFields } from './translation-text';

type Translator = {
  isReady(): Promise<boolean>;
  download(repair: boolean): Promise<boolean>;
  translateParts(parts: string[]): Promise<string[]>;
};
const bridge =
  Platform.OS === 'android' ? requireOptionalNativeModule<Translator>('ScoutTranslation') : null;

export const nativeOfflineAvailable = !!bridge;
// Translation is always available: on-device ML Kit when installed on Android,
// plus automatic online neural translation (with local offline caching) everywhere.
export const translationAvailable = true;

export type TranslationMode = 'auto' | 'offline' | 'online';
export type TranslationEngine = 'offline' | 'online';
export type Translated = Pick<Story, 'title' | 'summary' | 'body'> & {
  engine?: TranslationEngine;
};
export type ModelStatus =
  | 'Checking'
  | 'Not Downloaded'
  | 'Downloading'
  | 'Ready'
  | 'Error'
  | 'Unavailable';

const unavailable = 'On-device offline pack requires the installed Android app. Online mode is ready.';
const message = (error: unknown) =>
  error instanceof Error ? error.message : 'Translation could not finish.';

const prefix = 'scout:fa:v1:';
const modeKey = 'scout:translation:mode:v1';
const cacheKey = (s: Story) => `${prefix}${s.id}`;
const fingerprint = (s: Story) => JSON.stringify([s.title, s.summary, s.body]);
const inFlight = new Map<string, Promise<Translated>>();
let operationQueue = Promise.resolve();

function queueOperation<T>(operation: () => Promise<T>) {
  const next = operationQueue.then(operation);
  operationQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

let modelJob: Promise<void> | undefined;

export const useModel = create<{
  status: ModelStatus;
  mode: TranslationMode;
  problem: string;
  check: () => Promise<void>;
  download: (repair?: boolean) => Promise<void>;
  setMode: (mode: TranslationMode) => Promise<void>;
}>((set) => ({
  status: bridge ? 'Checking' : 'Unavailable',
  mode: 'auto',
  problem: bridge ? '' : unavailable,
  async setMode(mode) {
    set({ mode, problem: '' });
    await AsyncStorage.setItem(modeKey, mode).catch(() => undefined);
  },
  check() {
    void AsyncStorage.getItem(modeKey)
      .then((saved) => {
        if (saved === 'auto' || saved === 'offline' || saved === 'online') {
          set({ mode: saved });
        }
      })
      .catch(() => undefined);

    if (modelJob) return modelJob;
    if (!bridge) return Promise.resolve();
    set({ status: 'Checking', problem: '' });
    const native = bridge;
    modelJob = queueOperation(() => native.isReady())
      .then((ready) => set({ status: ready ? 'Ready' : 'Not Downloaded', problem: '' }))
      .catch((error: unknown) => set({ status: 'Error', problem: message(error) }))
      .finally(() => {
        modelJob = undefined;
      });
    return modelJob;
  },
  download(repair = false) {
    if (modelJob) return modelJob;
    if (!bridge) return Promise.resolve();
    set({ status: 'Downloading', problem: '' });
    const native = bridge;
    modelJob = queueOperation(() => native.download(repair))
      .then((ready) => {
        if (!ready) throw new Error('The Persian language pack was not installed.');
        set({ status: 'Ready', problem: '' });
      })
      .catch((error: unknown) => {
        set({ status: 'Error', problem: message(error) });
        throw new Error(message(error));
      })
      .finally(() => {
        modelJob = undefined;
      });
    return modelJob;
  },
}));

export async function cachedTranslation(story: Story): Promise<Translated | undefined> {
  const json = await AsyncStorage.getItem(cacheKey(story));
  if (!json) return undefined;
  const record = z.object({
    content: z.string(),
    translation: storySchema.pick({ title: true, summary: true, body: true }).extend({
      engine: z.enum(['offline', 'online']).optional(),
    }),
  });
  try {
    const saved = record.parse(JSON.parse(json));
    return saved.content === fingerprint(story) ? saved.translation : undefined;
  } catch {
    return undefined;
  }
}

export function translateStory(story: Story): Promise<Translated> {
  const content = fingerprint(story);
  const jobKey = `${story.id}\n${content}`;
  const existing = inFlight.get(jobKey);
  if (existing) return existing;

  const job = queueOperation(async () => {
    const cached = await cachedTranslation(story).catch(() => undefined);
    if (cached) return cached;

    const mode = useModel.getState().mode;
    let translation: Translated;

    if (mode === 'offline') {
      if (!bridge) throw new Error(unavailable);
      const native = bridge;
      const fields = await translateFields(story, (parts) => native.translateParts(parts));
      translation = { ...fields, engine: 'offline' };
    } else if (mode === 'online' || !bridge) {
      const fields = await translateFields(story, (parts) => translatePartsOnline(parts));
      translation = { ...fields, engine: 'online' };
    } else {
      // Auto (Smart Hybrid): prefer instant on-device offline pack when installed;
      // seamlessly fall back to online neural translation and cache locally for offline reading.
      const native = bridge;
      let usedOffline = false;
      let fields: Pick<Story, 'title' | 'summary' | 'body'> | undefined;

      try {
        const ready = await native.isReady();
        if (ready) {
          fields = await translateFields(story, (parts) => native.translateParts(parts));
          usedOffline = true;
          useModel.setState({ status: 'Ready', problem: '' });
        }
      } catch {
        // Fall through to online translation seamlessly.
      }

      if (!fields) {
        fields = await translateFields(story, (parts) => translatePartsOnline(parts));
      }
      translation = { ...fields, engine: usedOffline ? 'offline' : 'online' };
    }

    await AsyncStorage.setItem(cacheKey(story), JSON.stringify({ content, translation })).catch(
      () => undefined,
    );
    return translation;
  }).finally(() => inFlight.delete(jobKey));

  inFlight.set(jobKey, job);
  return job;
}

export async function clearTranslationCache(saved: Story[]) {
  await operationQueue;
  const keep = new Set(saved.map(cacheKey));
  const remove = (await AsyncStorage.getAllKeys()).filter(
    (key) => key.startsWith(prefix) && !keep.has(key),
  );
  if (remove.length) await AsyncStorage.multiRemove(remove);
}
