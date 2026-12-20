import AsyncStorage from '@react-native-async-storage/async-storage';
import { requireOptionalNativeModule } from 'expo';
import { Platform } from 'react-native';
import { create } from 'zustand';
import { z } from 'zod';
import {
  clearCachedTranslations,
  getMetaValueStrict,
  readCachedTranslation,
  setMetaValueStrict,
  writeCachedTranslation,
  type TranslationKind,
} from './db';
import { storySchema, type Story } from './feed';
import { translatePartsOnline } from './online-translate';
import { protectGlossaryTerms, restoreGlossaryTerms, useResearch } from './research-store';
import { createTranslationModeController, type TranslationMode } from './translation-mode';
import { translateFields } from './translation-text';
import { recordTranslationError } from './perf-metrics';
import { SharedRequestPool } from './shared-request-pool';
import type { Video } from './youtube';

type Translator = {
  isReady(): Promise<boolean>;
  download(repair: boolean): Promise<boolean>;
  translateParts(parts: string[]): Promise<string[]>;
  cancelTranslation?: () => Promise<boolean>;
};
const bridge =
  Platform.OS === 'android' ? requireOptionalNativeModule<Translator>('ScoutTranslation') : null;

export const nativeOfflineAvailable = !!bridge;
export const translationAvailable = true;

export type { TranslationMode };
export type TranslationEngine = 'offline' | 'online';
export type Translated = Pick<Story, 'title' | 'summary' | 'body'> & {
  engine?: TranslationEngine;
};
export type TranslatedVideo = {
  title: string;
  description: string;
  engine?: TranslationEngine;
};
export type TranslatedArticle = {
  title: string;
  paragraphs: string[];
  engine?: TranslationEngine;
};
export type ModelStatus =
  | 'Checking'
  | 'Not Downloaded'
  | 'Downloading'
  | 'Ready'
  | 'Error'
  | 'Unavailable';

const unavailable =
  'On-device offline pack requires the installed Android app. Online mode is ready.';
const message = (error: unknown) =>
  error instanceof Error ? error.message : 'Translation could not finish.';

const LEGACY_STORY_PREFIX = 'scout:fa:v1:';
const LEGACY_VIDEO_PREFIX = 'scout:fa:vid:v1:';
const LEGACY_ARTICLE_PREFIX = 'scout:fa:art:v1:';

const MEMORY_CACHE_LIMIT = 120;

const storyTranslationSchema = storySchema
  .pick({ title: true, summary: true, body: true })
  .extend({ engine: z.enum(['offline', 'online']).optional() });

const videoTranslationSchema = z.object({
  title: z.string(),
  description: z.string(),
  engine: z.enum(['offline', 'online']).optional(),
});

const articleTranslationSchema = z.object({
  title: z.string(),
  paragraphs: z.array(z.string()),
  engine: z.enum(['offline', 'online']).optional(),
});

const glossarySignatureFor = (glossary: ReturnType<typeof useResearch.getState>['glossary']) =>
  JSON.stringify(glossary.map((g) => [g.source, g.target]));

const glossarySignature = () => glossarySignatureFor(useResearch.getState().glossary);

const storyFingerprint = (
  s: Story,
  glossary: ReturnType<typeof useResearch.getState>['glossary'] = useResearch.getState().glossary,
) => JSON.stringify([s.title, s.summary, s.body, glossarySignatureFor(glossary)]);

const videoFingerprint = (
  v: Video,
  glossary: ReturnType<typeof useResearch.getState>['glossary'] = useResearch.getState().glossary,
) => JSON.stringify([v.title, v.description, glossarySignatureFor(glossary)]);

type MemoryEntry = { fingerprint: string; payload: unknown; approxBytes: number };
const MEMORY_CACHE_MAX_BYTES = 4 * 1024 * 1024;
const MEMORY_ENTRY_MAX_BYTES = 1_500_000;
const memoryCache = new Map<string, MemoryEntry>();
let memoryCacheBytes = 0;

function estimateMemoryEntryBytes(fp: string, payload: unknown): number {
  let payloadBytes = 0;
  try {
    payloadBytes = JSON.stringify(payload).length * 2;
  } catch {
    payloadBytes = 1024;
  }
  return fp.length * 2 + payloadBytes;
}

function memoryKey(kind: TranslationKind, itemId: string) {
  return `${kind}:${itemId}`;
}

function getFromMemory(kind: TranslationKind, itemId: string, fp: string): unknown {
  const key = memoryKey(kind, itemId);
  const hit = memoryCache.get(key);
  if (!hit || hit.fingerprint !== fp) return undefined;
  // Refresh LRU recency
  memoryCache.delete(key);
  memoryCache.set(key, hit);
  return hit.payload;
}

function putInMemory(kind: TranslationKind, itemId: string, fp: string, payload: unknown) {
  const approxBytes = estimateMemoryEntryBytes(fp, payload);
  if (approxBytes > MEMORY_ENTRY_MAX_BYTES) return;
  const key = memoryKey(kind, itemId);
  const existing = memoryCache.get(key);
  if (existing) {
    memoryCacheBytes = Math.max(0, memoryCacheBytes - existing.approxBytes);
    memoryCache.delete(key);
  }
  memoryCache.set(key, { fingerprint: fp, payload, approxBytes });
  memoryCacheBytes += approxBytes;
  while (memoryCache.size > MEMORY_CACHE_LIMIT || memoryCacheBytes > MEMORY_CACHE_MAX_BYTES) {
    const oldestKey = memoryCache.keys().next().value;
    if (!oldestKey) break;
    const oldest = memoryCache.get(oldestKey);
    if (oldest) {
      memoryCacheBytes = Math.max(0, memoryCacheBytes - oldest.approxBytes);
    }
    memoryCache.delete(oldestKey);
  }
}

const storyTranslationPool = new SharedRequestPool<Translated>();
const videoTranslationPool = new SharedRequestPool<TranslatedVideo>();
const articleTranslationPool = new SharedRequestPool<TranslatedArticle>();
const MAX_QUEUED_NATIVE_OPS = 24;
const MAX_QUEUED_ONLINE_OPS = 32;
const ONLINE_TRANSLATION_CONCURRENCY = 3;

function makeAbortError(): Error {
  const err = new Error('Translation cancelled.');
  err.name = 'AbortError';
  return err;
}

function createBoundedWorkQueue(maxPending: number, maxConcurrent: number) {
  type Entry = {
    run: () => Promise<void>;
    cancel: () => void;
  };
  const pending: Entry[] = [];
  let runningCount = 0;

  function drain(): void {
    while (runningCount < maxConcurrent && pending.length > 0) {
      const entry = pending.shift();
      if (!entry) break;
      runningCount += 1;
      void entry.run().finally(() => {
        runningCount = Math.max(0, runningCount - 1);
        drain();
      });
    }
  }

  return function enqueue<T>(operation: () => Promise<T>, signal?: AbortSignal): Promise<T> {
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

// Native ML Kit pack checks/downloads/translations must remain serialized on Android.
const queueNativeOperation = createBoundedWorkQueue(MAX_QUEUED_NATIVE_OPS, 1);
// Online neural translations run on an independent bounded concurrent lane so pack downloads never stall HTTP cards.
const queueOnlineOperation = createBoundedWorkQueue(
  MAX_QUEUED_ONLINE_OPS,
  ONLINE_TRANSLATION_CONCURRENCY,
);

let modelJob: Promise<void> | undefined;
let cacheGeneration = 0;

const modeController = createTranslationModeController(
  {
    getMetaStrict: getMetaValueStrict,
    setMetaStrict: setMetaValueStrict,
    getLegacy: (key) => AsyncStorage.getItem(key),
    removeLegacy: (key) => AsyncStorage.removeItem(key),
  },
  (mode) => {
    useModel.setState({ mode });
  },
);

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
    try {
      await modeController.setMode(mode);
    } catch (error: unknown) {
      set({ problem: message(error) });
    }
  },
  check() {
    const modePromise = modeController.ensureHydrated().then(() => undefined);
    if (!bridge) return modePromise;
    if (modelJob) return Promise.all([modePromise, modelJob]).then(() => undefined);
    set({ status: 'Checking', problem: '' });
    const native = bridge;
    modelJob = queueNativeOperation(() => native.isReady())
      .then((ready) => set({ status: ready ? 'Ready' : 'Not Downloaded', problem: '' }))
      .catch((error: unknown) => set({ status: 'Error', problem: message(error) }))
      .finally(() => {
        modelJob = undefined;
      });
    return Promise.all([modePromise, modelJob]).then(() => undefined);
  },
  download(repair = false) {
    if (modelJob) return modelJob;
    if (!bridge) return Promise.resolve();
    set({ status: 'Downloading', problem: '' });
    const native = bridge;
    modelJob = queueNativeOperation(() => native.download(repair))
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

async function translatePartsOffline(
  native: Translator,
  parts: string[],
  signal?: AbortSignal,
): Promise<string[]> {
  if (signal?.aborted) throw makeAbortError();
  const onAbort = () => {
    void native.cancelTranslation?.().catch(() => undefined);
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    const out = await native.translateParts(parts);
    if (signal?.aborted) throw makeAbortError();
    return out;
  } catch (err) {
    if (signal?.aborted) throw makeAbortError();
    throw err;
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }
}

async function runTranslationWithGlossary(
  fields: { title: string; summary: string; body: string },
  glossary: ReturnType<typeof useResearch.getState>['glossary'] = useResearch.getState().glossary,
  signal?: AbortSignal,
): Promise<Translated> {
  if (signal?.aborted) throw makeAbortError();
  await modeController.ensureHydrated();
  const wrap =
    (fn: (parts: string[]) => Promise<string[]>) =>
    async (parts: string[]): Promise<string[]> => {
      if (signal?.aborted) throw makeAbortError();
      const { parts: protectedParts, tokens } = protectGlossaryTerms(parts, glossary);
      const translatedParts = await fn(protectedParts);
      return restoreGlossaryTerms(translatedParts, tokens);
    };

  const mode = useModel.getState().mode;

  if (mode === 'offline') {
    if (!bridge) throw new Error(unavailable);
    const native = bridge;
    const out = await queueNativeOperation(
      () =>
        translateFields(
          fields,
          wrap((parts) => translatePartsOffline(native, parts, signal)),
        ),
      signal,
    );
    return { ...out, engine: 'offline' };
  }
  if (mode === 'online' || !bridge) {
    const out = await queueOnlineOperation(
      () =>
        translateFields(
          fields,
          wrap((parts) => translatePartsOnline(parts, signal)),
        ),
      signal,
    );
    return { ...out, engine: 'online' };
  }

  const native = bridge;
  let usedOffline = false;
  let out: Pick<Story, 'title' | 'summary' | 'body'> | undefined;

  try {
    out = await queueNativeOperation(async () => {
      const ready = await native.isReady();
      if (signal?.aborted) throw makeAbortError();
      if (!ready) return undefined;
      const offlineOut = await translateFields(
        fields,
        wrap((parts) => translatePartsOffline(native, parts, signal)),
      );
      usedOffline = true;
      useModel.setState({ status: 'Ready', problem: '' });
      return offlineOut;
    }, signal);
  } catch (err) {
    if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
      throw makeAbortError();
    }
    // Fall through to online translation seamlessly.
  }

  if (!out) {
    out = await queueOnlineOperation(
      () =>
        translateFields(
          fields,
          wrap((parts) => translatePartsOnline(parts, signal)),
        ),
      signal,
    );
  }
  return { ...out, engine: usedOffline ? 'offline' : 'online' };
}

export async function cachedTranslation(story: Story): Promise<Translated | undefined> {
  const gen = cacheGeneration;
  const fp = storyFingerprint(story);
  const mem = getFromMemory('story', story.id, fp);
  if (mem) {
    const parsed = storyTranslationSchema.safeParse(mem);
    if (parsed.success) return parsed.data;
  }

  try {
    const row = await readCachedTranslation('story', story.id);
    if (gen !== cacheGeneration) return undefined;
    if (row && row.fingerprint === fp) {
      const parsed = storyTranslationSchema.parse(JSON.parse(row.payloadJson));
      putInMemory('story', story.id, fp, parsed);
      return parsed;
    }

    // Lazy migration from legacy AsyncStorage key
    const legacyKey = `${LEGACY_STORY_PREFIX}${story.id}`;
    const json = await AsyncStorage.getItem(legacyKey);
    if (gen !== cacheGeneration) return undefined;
    if (!json) return undefined;
    const legacyRecord = z.object({
      content: z.string(),
      translation: storyTranslationSchema,
    });
    const saved = legacyRecord.parse(JSON.parse(json));
    if (saved.content !== fp) return undefined;
    if (gen !== cacheGeneration) return undefined;
    putInMemory('story', story.id, fp, saved.translation);
    let persisted = false;
    try {
      if (gen !== cacheGeneration) return undefined;
      await writeCachedTranslation({
        kind: 'story',
        itemId: story.id,
        fingerprint: fp,
        payloadJson: JSON.stringify(saved.translation),
        updatedAt: Date.now(),
      });
      persisted = true;
    } catch {
      // Keep legacy key until durable migration succeeds.
    }
    if (persisted && gen === cacheGeneration) {
      await AsyncStorage.removeItem(legacyKey).catch(() => undefined);
    }
    return saved.translation;
  } catch {
    return undefined;
  }
}

export function translateStory(story: Story, signal?: AbortSignal): Promise<Translated> {
  if (signal?.aborted) return Promise.reject(makeAbortError());
  const startGen = cacheGeneration;
  const initialContent = storyFingerprint(story);
  const jobKey = `${story.id}\n${initialContent}\n${startGen}`;

  return storyTranslationPool.acquire(
    jobKey,
    async (upstreamSignal) => {
      const glossary = useResearch.getState().glossary;
      const content = storyFingerprint(story, glossary);
      const cached = await cachedTranslation(story).catch(() => undefined);
      if (cached) return cached;

      const translation = await runTranslationWithGlossary(story, glossary, upstreamSignal).catch(
        (err) => {
          if (!(err instanceof Error && err.name === 'AbortError')) {
            recordTranslationError();
          }
          throw err;
        },
      );
      if (startGen === cacheGeneration) {
        putInMemory('story', story.id, content, translation);
        await writeCachedTranslation({
          kind: 'story',
          itemId: story.id,
          fingerprint: content,
          payloadJson: JSON.stringify(translation),
          updatedAt: Date.now(),
        }).catch(() => undefined);
      }
      return translation;
    },
    signal,
  );
}

export async function cachedVideoTranslation(video: Video): Promise<TranslatedVideo | undefined> {
  const gen = cacheGeneration;
  const fp = videoFingerprint(video);
  const mem = getFromMemory('video', video.id, fp);
  if (mem) {
    const parsed = videoTranslationSchema.safeParse(mem);
    if (parsed.success) return parsed.data;
  }

  try {
    const row = await readCachedTranslation('video', video.id);
    if (gen !== cacheGeneration) return undefined;
    if (row && row.fingerprint === fp) {
      const parsed = videoTranslationSchema.parse(JSON.parse(row.payloadJson));
      putInMemory('video', video.id, fp, parsed);
      return parsed;
    }

    // Lazy migration from legacy AsyncStorage key
    const legacyKey = `${LEGACY_VIDEO_PREFIX}${video.id}`;
    const json = await AsyncStorage.getItem(legacyKey);
    if (gen !== cacheGeneration) return undefined;
    if (!json) return undefined;
    const legacySchema = z.object({
      content: z.string(),
      translation: videoTranslationSchema,
    });
    const saved = legacySchema.parse(JSON.parse(json));
    if (saved.content !== fp) return undefined;
    if (gen !== cacheGeneration) return undefined;
    putInMemory('video', video.id, fp, saved.translation);
    let persisted = false;
    try {
      if (gen !== cacheGeneration) return undefined;
      await writeCachedTranslation({
        kind: 'video',
        itemId: video.id,
        fingerprint: fp,
        payloadJson: JSON.stringify(saved.translation),
        updatedAt: Date.now(),
      });
      persisted = true;
    } catch {
      // Keep legacy key until durable migration succeeds.
    }
    if (persisted && gen === cacheGeneration) {
      await AsyncStorage.removeItem(legacyKey).catch(() => undefined);
    }
    return saved.translation;
  } catch {
    return undefined;
  }
}

export function translateVideo(video: Video, signal?: AbortSignal): Promise<TranslatedVideo> {
  if (signal?.aborted) return Promise.reject(makeAbortError());
  const startGen = cacheGeneration;
  const initialContent = videoFingerprint(video);
  const jobKey = `${video.id}\n${initialContent}\n${startGen}`;

  return videoTranslationPool.acquire(
    jobKey,
    async (upstreamSignal) => {
      const glossary = useResearch.getState().glossary;
      const content = videoFingerprint(video, glossary);
      const cached = await cachedVideoTranslation(video).catch(() => undefined);
      if (cached) return cached;

      const out = await runTranslationWithGlossary(
        {
          title: video.title,
          summary: video.description.slice(0, 1200),
          body: '',
        },
        glossary,
        upstreamSignal,
      ).catch((err) => {
        if (!(err instanceof Error && err.name === 'AbortError')) {
          recordTranslationError();
        }
        throw err;
      });
      const translation: TranslatedVideo = {
        title: out.title,
        description: out.summary,
        engine: out.engine,
      };
      if (startGen === cacheGeneration) {
        putInMemory('video', video.id, content, translation);
        await writeCachedTranslation({
          kind: 'video',
          itemId: video.id,
          fingerprint: content,
          payloadJson: JSON.stringify(translation),
          updatedAt: Date.now(),
        }).catch(() => undefined);
      }
      return translation;
    },
    signal,
  );
}

export function translateArticleText(
  storyId: string,
  title: string,
  paragraphs: string[],
  signal?: AbortSignal,
): Promise<TranslatedArticle> {
  if (signal?.aborted) return Promise.reject(makeAbortError());
  const startGen = cacheGeneration;
  const body = paragraphs.join('\n\n');
  const initialContent = JSON.stringify([title, body, glossarySignature()]);
  const jobKey = `${storyId}\n${initialContent}\n${startGen}`;

  return articleTranslationPool.acquire(
    jobKey,
    async (upstreamSignal) => {
      const gen = cacheGeneration;
      const glossary = useResearch.getState().glossary;
      const content = JSON.stringify([title, body, glossarySignatureFor(glossary)]);
      const mem = getFromMemory('article', storyId, content);
      if (mem) {
        const parsed = articleTranslationSchema.safeParse(mem);
        if (parsed.success) return parsed.data;
      }

      try {
        const row = await readCachedTranslation('article', storyId);
        if (gen === cacheGeneration && row && row.fingerprint === content) {
          const parsed = articleTranslationSchema.parse(JSON.parse(row.payloadJson));
          putInMemory('article', storyId, content, parsed);
          return parsed;
        }

        // Lazy migration from legacy AsyncStorage key
        const legacyKey = `${LEGACY_ARTICLE_PREFIX}${storyId}`;
        const raw =
          gen === cacheGeneration ? await AsyncStorage.getItem(legacyKey).catch(() => null) : null;
        if (gen === cacheGeneration && raw) {
          const parsed = z
            .object({
              content: z.string(),
              title: z.string(),
              paragraphs: z.array(z.string()),
              engine: z.enum(['offline', 'online']).optional(),
            })
            .parse(JSON.parse(raw));
          if (parsed.content === content && gen === cacheGeneration) {
            const migrated: TranslatedArticle = {
              title: parsed.title,
              paragraphs: parsed.paragraphs,
              engine: parsed.engine,
            };
            putInMemory('article', storyId, content, migrated);
            let persisted = false;
            try {
              if (gen === cacheGeneration) {
                await writeCachedTranslation({
                  kind: 'article',
                  itemId: storyId,
                  fingerprint: content,
                  payloadJson: JSON.stringify(migrated),
                  updatedAt: Date.now(),
                });
                persisted = true;
              }
            } catch {
              // Keep legacy key until durable migration succeeds.
            }
            if (persisted && gen === cacheGeneration) {
              await AsyncStorage.removeItem(legacyKey).catch(() => undefined);
            }
            return migrated;
          }
        }
      } catch {
        // Ignore corrupt cache
      }

      const out = await runTranslationWithGlossary(
        { title, summary: '', body },
        glossary,
        upstreamSignal,
      ).catch((err) => {
        if (!(err instanceof Error && err.name === 'AbortError')) {
          recordTranslationError();
        }
        throw err;
      });
      const translatedParagraphs = out.body
        .split(/\n{2,}/)
        .map((p) => p.trim())
        .filter(Boolean);
      const result: TranslatedArticle = {
        title: out.title,
        paragraphs: translatedParagraphs.length ? translatedParagraphs : [out.body],
        engine: out.engine,
      };
      if (startGen === cacheGeneration) {
        putInMemory('article', storyId, content, result);
        await writeCachedTranslation({
          kind: 'article',
          itemId: storyId,
          fingerprint: content,
          payloadJson: JSON.stringify(result),
          updatedAt: Date.now(),
        }).catch(() => undefined);
      }
      return result;
    },
    signal,
  );
}

export function clearTranslationCache(
  saved: Story[] | ReadonlySet<string>,
  protectedVideoIds: ReadonlySet<string> = new Set(),
) {
  cacheGeneration += 1;
  return queueNativeOperation(async () => {
    cacheGeneration += 1;
    const keepIds = Array.isArray(saved) ? new Set(saved.map((s) => s.id)) : new Set(saved);
    memoryCache.clear();
    memoryCacheBytes = 0;
    await clearCachedTranslations(keepIds, protectedVideoIds).catch(() => undefined);

    // Also sweep any leftover legacy AsyncStorage translation keys
    const keepLegacy = new Set<string>();
    for (const id of keepIds) {
      keepLegacy.add(`${LEGACY_STORY_PREFIX}${id}`);
      keepLegacy.add(`${LEGACY_ARTICLE_PREFIX}${id}`);
    }
    for (const id of protectedVideoIds) {
      keepLegacy.add(`${LEGACY_VIDEO_PREFIX}${id}`);
    }
    const remove = (await AsyncStorage.getAllKeys()).filter(
      (key) =>
        (key.startsWith(LEGACY_STORY_PREFIX) ||
          key.startsWith(LEGACY_VIDEO_PREFIX) ||
          key.startsWith(LEGACY_ARTICLE_PREFIX)) &&
        !keepLegacy.has(key),
    );
    if (remove.length) await AsyncStorage.multiRemove(remove);
  });
}
