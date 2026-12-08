import AsyncStorage from '@react-native-async-storage/async-storage';
import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import { create } from 'zustand';
import { z } from 'zod';
import { storySchema, type Story } from './feed';
import { translateFields } from './translation-text';

type Translator = {
  isReady(): Promise<boolean>;
  download(repair: boolean): Promise<boolean>;
  translateParts(parts: string[]): Promise<string[]>;
};
const bridge =
  Platform.OS === 'android' ? requireOptionalNativeModule<Translator>('ScoutTranslation') : null;
export const translationAvailable = !!bridge;
export type Translated = Pick<Story, 'title' | 'summary' | 'body'>;
export type ModelStatus =
  | 'Checking'
  | 'Not Downloaded'
  | 'Downloading'
  | 'Ready'
  | 'Error'
  | 'Unavailable';
const unavailable = 'Offline translation requires the installed Android app.';
const message = (error: unknown) =>
  error instanceof Error ? error.message : 'Offline translation could not finish.';
const prefix = 'scout:fa:v1:';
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
  problem: string;
  check: () => Promise<void>;
  download: (repair?: boolean) => Promise<void>;
}>((set) => ({
  status: bridge ? 'Checking' : 'Unavailable',
  problem: bridge ? '' : unavailable,
  check() {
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
    translation: storySchema.pick({ title: true, summary: true, body: true }),
  });
  try {
    const saved = record.parse(JSON.parse(json));
    return saved.content === fingerprint(story) ? saved.translation : undefined;
  } catch {
    return undefined;
  }
}
export function translateStory(story: Story) {
  const content = fingerprint(story);
  const jobKey = `${story.id}\n${content}`;
  const existing = inFlight.get(jobKey);
  if (existing) return existing;
  const job = queueOperation(async () => {
    const cached = await cachedTranslation(story).catch(() => undefined);
    if (cached) return cached;
    if (!bridge) throw new Error(unavailable);
    const native = bridge;
    const translation = await translateFields(story, (parts) => native.translateParts(parts));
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
