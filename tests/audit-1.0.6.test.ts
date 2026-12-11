import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import {
  createArticleReader,
  readBoundedResponseText,
  type CachedArticleRecord,
} from '../lib/scout/article-reader-core';
import {
  createWebSavedStoriesStore,
  SAVED_QUARANTINE_KEY,
  SAVED_ROWS_KEY,
  type KeyValueStorageAdapter,
} from '../lib/scout/web-saved-stories';
import {
  createTranslationModeController,
  LEGACY_MODE_KEY,
  META_MODE_KEY,
  type TranslationModeStorage,
} from '../lib/scout/translation-mode';
import {
  createPhotoSaver,
  SAVED_PHOTOS_META_KEY,
  type PhotoHistoryStorage,
} from '../lib/scout/save-photo-core';
import { readBoundedRecoveryHtml, readBoundedTextResponse } from '../lib/scout/recovery-html';
import {
  initialPhotoViewerSaveState,
  photoViewerSaveReducer,
} from '../lib/scout/photo-viewer-state';
import {
  isAllowedYouTubeAuthNavigationUrl,
  isAllowedYouTubeEmbedMessageUrl,
} from '../lib/scout/youtube-auth';
import { imageProxyFallback, type LoadedPhoto } from '../lib/scout/photo-quality';
import type { Story } from '../lib/scout/feed';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeStory(overrides: Partial<Story> = {}): Story {
  return {
    id: overrides.id ?? 'story-1',
    title: overrides.title ?? 'JWST Observes Exoplanet Atmosphere',
    summary: overrides.summary ?? 'Summary text.',
    body: overrides.body ?? 'Body text.',
    url: overrides.url ?? 'https://nasa.gov/missions/webb/exoplanet-2026',
    source: overrides.source ?? 'NASA',
    publisher: overrides.publisher ?? 'NASA',
    official: overrides.official ?? true,
    date: overrides.date ?? Date.UTC(2026, 11, 10, 12, 0, 0),
    ...overrides,
  };
}

function makeHtml(marker: string): string {
  return `<!doctype html><html><head><title>${marker}</title></head><body><article><h1>${marker}</h1><p>${marker} detailed paragraph one explaining the Webb telescope spectroscopic observation of exoplanet atmospheres in deep space.</p><p>${marker} detailed paragraph two with additional scientific context and instrument calibration results.</p></article></body></html>`;
}

function makePhoto(uri: string): LoadedPhoto {
  return {
    uri,
    width: 1920,
    height: 1080,
    mimeType: 'image/jpeg',
  };
}

// ---------------------------------------------------------------------------
// 5.1 — Critical: Article-Reader Generation ABA Race
// ---------------------------------------------------------------------------

void test('5.1: createArticleReader prevents ABA token reuse across all A/B/C completion orders', async () => {
  const story = makeStory({ id: 'aba-story' });
  const persistedWrites: CachedArticleRecord[] = [];
  const gates = [deferred<string>(), deferred<string>(), deferred<string>()];
  const started = [deferred<void>(), deferred<void>(), deferred<void>()];
  let fetchCount = 0;

  const reader = createArticleReader({
    readCachedArticle: async () => null,
    writeCachedArticle: async (record) => {
      persistedWrites.push(record);
    },
    fetchArticleHtml: async () => {
      const idx = fetchCount++;
      started[idx].resolve();
      return gates[idx].promise;
    },
  });

  // 1. Start slow normal request A (token 1) and wait until it is in-flight
  const reqA = reader.fetchFullArticle(story, { forceRefresh: false });
  await started[0].promise;
  // 2. Start forced refresh B (token 2) while A is still pending
  const reqB = reader.fetchFullArticle(story, { forceRefresh: true });
  await started[1].promise;
  // 3. Let B finish first; B writes latest article to cache
  gates[1].resolve(makeHtml('Article B fresh'));
  const resB = await reqB;
  assert.ok(resB.paragraphs.some((p) => p.includes('Article B fresh')));
  assert.ok((await reader.getCachedArticle(story.id))?.paragraphs.some((p) => p.includes('Article B fresh')));

  // 4. Start forced refresh C (token 3, NEVER reuses token 1) while A is still pending
  const reqC = reader.fetchFullArticle(story, { forceRefresh: true });
  await started[2].promise;

  // 5. Let old request A finish BEFORE C — A MUST NOT overwrite memory or persistent cache!
  gates[0].resolve(makeHtml('Article A stale'));
  const resA = await reqA;
  assert.ok(resA.paragraphs.some((p) => p.includes('Article A stale')));

  const cachedAfterA = await reader.getCachedArticle(story.id);
  assert.ok(
    cachedAfterA?.paragraphs.some((p) => p.includes('Article B fresh')),
    'Stale request A must NOT overwrite newer memory cache from B',
  );
  assert.equal(
    persistedWrites.length,
    1,
    'Stale request A must NOT write to persistent cache',
  );
  assert.equal(
    reader.getActiveConsumerCount(story.id),
    1,
    'Stale request A must NOT remove C from active pool',
  );

  // 6. Let C finish and verify C becomes the latest cached article
  gates[2].resolve(makeHtml('Article C newest'));
  const resC = await reqC;
  assert.ok(resC.paragraphs.some((p) => p.includes('Article C newest')));
  const cachedAfterC = await reader.getCachedArticle(story.id);
  assert.ok(cachedAfterC?.paragraphs.some((p) => p.includes('Article C newest')));
  assert.equal(persistedWrites.length, 2);
});

void test('5.1: createArticleReader handles C -> B -> A completion order cleanly', async () => {
  const story = makeStory({ id: 'aba-order-2' });
  const persistedWrites: CachedArticleRecord[] = [];
  const gates = [deferred<string>(), deferred<string>(), deferred<string>()];
  const started = [deferred<void>(), deferred<void>(), deferred<void>()];
  let fetchCount = 0;

  const reader = createArticleReader({
    readCachedArticle: async () => null,
    writeCachedArticle: async (record) => {
      persistedWrites.push(record);
    },
    fetchArticleHtml: async () => {
      const idx = fetchCount++;
      started[idx].resolve();
      return gates[idx].promise;
    },
  });

  const reqA = reader.fetchFullArticle(story, { forceRefresh: false });
  await started[0].promise;
  const reqB = reader.fetchFullArticle(story, { forceRefresh: true });
  await started[1].promise;
  const reqC = reader.fetchFullArticle(story, { forceRefresh: true });
  await started[2].promise;

  gates[2].resolve(makeHtml('Article C newest'));
  await reqC;
  gates[1].resolve(makeHtml('Article B older'));
  await reqB;
  gates[0].resolve(makeHtml('Article A oldest'));
  await reqA;

  const cached = await reader.getCachedArticle(story.id);
  assert.ok(cached?.paragraphs.some((p) => p.includes('Article C newest')));
  assert.equal(persistedWrites.length, 1);
});

// ---------------------------------------------------------------------------
// 5.2 — Critical: Web Saved Stories Read-Modify-Write Data Loss
// ---------------------------------------------------------------------------

function createFakeWebStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  let failReadKeys = new Set<string>();
  let failWriteKeys = new Set<string>();

  const adapter: KeyValueStorageAdapter = {
    getAllKeys: async () => Array.from(map.keys()),
    getItem: async (key) => {
      if (failReadKeys.has(key)) throw new Error(`Simulated read error on ${key}`);
      return map.has(key) ? (map.get(key) ?? null) : null;
    },
    setItem: async (key, value) => {
      if (failWriteKeys.has(key)) throw new Error(`Simulated write error on ${key}`);
      map.set(key, value);
    },
  };

  return {
    adapter,
    map,
    setFailRead: (keys: string[]) => {
      failReadKeys = new Set(keys);
    },
    setFailWrite: (keys: string[]) => {
      failWriteKeys = new Set(keys);
    },
  };
}

void test('5.2: Web Saved Stories never overwrites stored data on read failure, invalid JSON, non-array JSON, malformed rows, or failed quarantine', async () => {
  const existing = {
    id: 'keep-me',
    storyJson: JSON.stringify(makeStory({ id: 'keep-me' })),
    savedAt: 1000,
  };
  const originalPayload = JSON.stringify([existing]);

  // 1. Read failure before save -> original payload untouched
  {
    const fake = createFakeWebStorage({ [SAVED_ROWS_KEY]: originalPayload });
    const store = createWebSavedStoriesStore(fake.adapter);
    fake.setFailRead([SAVED_ROWS_KEY]);
    await assert.rejects(
      store.upsertSavedStory('new-story', JSON.stringify(makeStory({ id: 'new-story' })), 2000),
      /Aborted/i,
    );
    assert.equal(fake.map.get(SAVED_ROWS_KEY), originalPayload);
  }

  // 2. Read failure before delete -> original payload untouched
  {
    const fake = createFakeWebStorage({ [SAVED_ROWS_KEY]: originalPayload });
    const store = createWebSavedStoriesStore(fake.adapter);
    fake.setFailRead([SAVED_ROWS_KEY]);
    await assert.rejects(store.deleteSavedStory('keep-me'), /Aborted/i);
    assert.equal(fake.map.get(SAVED_ROWS_KEY), originalPayload);
  }

  // 3. Invalid JSON -> strict read reports failure, save/delete abort and preserve original payload
  {
    const corruptRaw = '{not valid json';
    const fake = createFakeWebStorage({ [SAVED_ROWS_KEY]: corruptRaw });
    const store = createWebSavedStoriesStore(fake.adapter);
    const strict = await store.readEntriesStrict();
    assert.equal(strict.ok, false);

    await assert.rejects(store.upsertSavedStory('x', '{}', 2000), /Aborted/i);
    assert.equal(fake.map.get(SAVED_ROWS_KEY), corruptRaw);
    assert.equal(fake.map.get(SAVED_QUARANTINE_KEY), corruptRaw);
  }

  // 4. Non-array JSON -> strict read reports failure, original payload untouched
  {
    const nonArrayRaw = JSON.stringify({ id: 'object-not-array' });
    const fake = createFakeWebStorage({ [SAVED_ROWS_KEY]: nonArrayRaw });
    const store = createWebSavedStoriesStore(fake.adapter);
    const strict = await store.readEntriesStrict();
    assert.equal(strict.ok, false);
    await assert.rejects(store.deleteSavedStory('keep-me'), /Aborted/i);
    assert.equal(fake.map.get(SAVED_ROWS_KEY), nonArrayRaw);
  }

  // 5. One malformed row among valid rows -> valid stories remain readable, quarantine failure aborts write
  {
    const mixedRaw = JSON.stringify([existing, { id: '', bad: true }, null]);
    const fake = createFakeWebStorage({ [SAVED_ROWS_KEY]: mixedRaw });
    const store = createWebSavedStoriesStore(fake.adapter);

    // If quarantine write fails, destructive write MUST abort and leave original mixedRaw intact!
    fake.setFailWrite([SAVED_QUARANTINE_KEY]);
    await assert.rejects(
      store.upsertSavedStory('story-2', JSON.stringify(makeStory({ id: 'story-2' })), 2000),
      /Aborted/i,
    );
    assert.equal(fake.map.get(SAVED_ROWS_KEY), mixedRaw);

    // Once quarantine write succeeds, raw payload is quarantined and both valid stories are saved
    fake.setFailWrite([]);
    await store.upsertSavedStory('story-2', JSON.stringify(makeStory({ id: 'story-2' })), 2000);
    assert.equal(fake.map.get(SAVED_QUARANTINE_KEY), mixedRaw);
    const after = await store.readEntriesStrict();
    assert.equal(after.ok, true);
    if (after.ok) {
      assert.equal(after.data.length, 2);
    }
  }

  // 6. Successful retry after storage becomes readable
  {
    const fake = createFakeWebStorage({ [SAVED_ROWS_KEY]: originalPayload });
    const store = createWebSavedStoriesStore(fake.adapter);
    fake.setFailRead([SAVED_ROWS_KEY]);
    await assert.rejects(
      store.upsertSavedStory('retry-ok', JSON.stringify(makeStory({ id: 'retry-ok' })), 2000),
    );
    fake.setFailRead([]);
    await store.upsertSavedStory('retry-ok', JSON.stringify(makeStory({ id: 'retry-ok' })), 2000);
    const after = await store.readEntriesStrict();
    assert.equal(after.ok, true);
    if (after.ok) {
      assert.deepEqual(
        after.data.map((s) => s.id),
        ['retry-ok', 'keep-me'],
      );
    }
  }
});

// ---------------------------------------------------------------------------
// 5.3 — High: Translation Preference Hydration Race
// ---------------------------------------------------------------------------

void test('5.3: TranslationModeController awaits single hydration, prevents stale overwrite on concurrent setMode, migrates legacy key, and preserves valid choice on read failure', async () => {
  // 1. Delayed read + concurrent ensureHydrated calls coalesce into one storage read
  {
    const readGate = deferred<{ ok: true; data: string | null }>();
    let reads = 0;
    const storage: TranslationModeStorage = {
      getMetaStrict: async () => {
        reads += 1;
        return readGate.promise;
      },
      setMetaStrict: async () => {},
      getLegacy: async () => null,
      removeLegacy: async () => {},
    };

    const ctrl = createTranslationModeController(storage);
    const p1 = ctrl.ensureHydrated();
    const p2 = ctrl.ensureHydrated();
    assert.equal(reads, 1, 'Concurrent ensureHydrated() calls must coalesce');
    readGate.resolve({ ok: true, data: 'offline' });
    const [m1, m2] = await Promise.all([p1, p2]);
    assert.equal(m1, 'offline');
    assert.equal(m2, 'offline');
    assert.equal(ctrl.isHydrated(), true);
    assert.equal(ctrl.getMode(), 'offline');
  }

  // 2. User selects a mode while hydration is still pending -> delayed read MUST NOT overwrite user's choice
  {
    const readGate = deferred<{ ok: true; data: string | null }>();
    const writes: Record<string, string> = {};
    const storage: TranslationModeStorage = {
      getMetaStrict: async () => readGate.promise,
      setMetaStrict: async (k, v) => {
        writes[k] = v;
      },
      getLegacy: async () => null,
      removeLegacy: async () => {},
    };

    const ctrl = createTranslationModeController(storage);
    const hydratePromise = ctrl.ensureHydrated();
    await ctrl.setMode('online');
    assert.equal(ctrl.getMode(), 'online');

    // Delayed storage returns old 'offline' — must NOT overwrite 'online'
    readGate.resolve({ ok: true, data: 'offline' });
    const hydratedMode = await hydratePromise;
    assert.equal(hydratedMode, 'online');
    assert.equal(ctrl.getMode(), 'online');
    assert.equal(writes[META_MODE_KEY], 'online');
  }

  // 3. Legacy preference migration
  {
    const meta = new Map<string, string>();
    const legacy = new Map<string, string>([[LEGACY_MODE_KEY, 'online']]);
    const storage: TranslationModeStorage = {
      getMetaStrict: async (k) => ({ ok: true, data: meta.get(k) ?? null }),
      setMetaStrict: async (k, v) => {
        meta.set(k, v);
      },
      getLegacy: async (k) => legacy.get(k) ?? null,
      removeLegacy: async (k) => {
        legacy.delete(k);
      },
    };
    const ctrl = createTranslationModeController(storage);
    const mode = await ctrl.ensureHydrated();
    assert.equal(mode, 'online');
    assert.equal(meta.get(META_MODE_KEY), 'online');
    assert.equal(legacy.has(LEGACY_MODE_KEY), false);
  }

  // 4. Temporary read failure preserves stored value and retries cleanly
  {
    let fail = true;
    const meta = new Map<string, string>([[META_MODE_KEY, 'offline']]);
    const storage: TranslationModeStorage = {
      getMetaStrict: async (k) =>
        fail ? { ok: false, error: 'Transient read error' } : { ok: true, data: meta.get(k) ?? null },
      setMetaStrict: async (k, v) => {
        meta.set(k, v);
      },
      getLegacy: async () => null,
      removeLegacy: async () => {},
    };
    const ctrl = createTranslationModeController(storage);
    await ctrl.ensureHydrated();
    assert.equal(ctrl.isHydrated(), false);
    assert.equal(meta.get(META_MODE_KEY), 'offline', 'Must not clobber stored preference');

    fail = false;
    const recovered = await ctrl.ensureHydrated();
    assert.equal(recovered, 'offline');
    assert.equal(ctrl.isHydrated(), true);
  }
});

// ---------------------------------------------------------------------------
// 5.4 — High: Photo History Hydration & Structured Save Result
// ---------------------------------------------------------------------------

void test('5.4: createPhotoSaver distinguishes Media Library save from history persistence, prevents overwriting unreadable history, and handles permission/write/restart/duplicate flows', async () => {
  // 1. Metadata read failure: image still saves to Media Library, but result reports historyPersisted=false and NEVER overwrites unreadable metadata
  {
    let metaWritten = false;
    let mediaWrites = 0;
    const storage: PhotoHistoryStorage = {
      getMetaStrict: async () => ({ ok: false, error: 'SQLite busy' }),
      setMetaStrict: async () => {
        metaWritten = true;
      },
    };

    const saver = createPhotoSaver({
      storage,
      saveOriginal: async () => {
        mediaWrites += 1;
      },
    });
    const res = await saver.savePhoto(makePhoto('https://nasa.gov/photo1.jpg'), () => {});
    assert.equal(res.savedToDevice, true);
    assert.equal(res.historyPersisted, false);
    assert.equal(mediaWrites, 1);
    assert.equal(metaWritten, false, 'Must NEVER overwrite unreadable photo history metadata');
    assert.ok(res.historyError);
  }

  // 2. Metadata write failure: reports savedToDevice=true, historyPersisted=false
  {
    const storage: PhotoHistoryStorage = {
      getMetaStrict: async () => ({ ok: true, data: '[]' }),
      setMetaStrict: async () => {
        throw new Error('Disk full');
      },
    };

    const saver = createPhotoSaver({
      storage,
      saveOriginal: async () => {},
    });
    const res = await saver.savePhoto(makePhoto('https://nasa.gov/photo2.jpg'), () => {});
    assert.equal(res.savedToDevice, true);
    assert.equal(res.historyPersisted, false);
    assert.ok(res.historyError);
  }

  // 3. Permission denial / Media Library failure rejects and does not record photo as saved
  {
    const meta = new Map<string, string>();
    const storage: PhotoHistoryStorage = {
      getMetaStrict: async (k) => ({ ok: true, data: meta.get(k) ?? null }),
      setMetaStrict: async (k, v) => {
        meta.set(k, v);
      },
    };

    const saver = createPhotoSaver({
      storage,
      saveOriginal: async () => {
        throw new Error('Allow photo library permission to save images.');
      },
    });
    await assert.rejects(
      saver.savePhoto(makePhoto('https://nasa.gov/photo3.jpg'), () => {}),
      /permission/i,
    );
    assert.equal(meta.has(SAVED_PHOTOS_META_KEY), false);
    assert.equal(saver.isPhotoSaved('https://nasa.gov/photo3.jpg'), false);
  }

  // 4. Duplicate save prevention across application restart
  {
    const meta = new Map<string, string>();
    let mediaWrites = 0;
    const makeStorage = (): PhotoHistoryStorage => ({
      getMetaStrict: async (k) => ({ ok: true, data: meta.get(k) ?? null }),
      setMetaStrict: async (k, v) => {
        meta.set(k, v);
      },
    });

    const saver1 = createPhotoSaver({
      storage: makeStorage(),
      saveOriginal: async () => {
        mediaWrites += 1;
      },
    });
    const first = await saver1.savePhoto(makePhoto('https://nasa.gov/photo5.jpg'), () => {});
    assert.equal(first.savedToDevice, true);
    assert.equal(first.historyPersisted, true);
    assert.equal(first.alreadySaved, false);
    assert.equal(mediaWrites, 1);

    // Simulate app restart with fresh PhotoSaver instance sharing persistent meta
    const saver2 = createPhotoSaver({
      storage: makeStorage(),
      saveOriginal: async () => {
        mediaWrites += 1;
      },
    });
    const second = await saver2.savePhoto(makePhoto('https://nasa.gov/photo5.jpg'), () => {});
    assert.equal(second.savedToDevice, false);
    assert.equal(second.alreadySaved, true);
    assert.equal(second.historyPersisted, true);
    assert.equal(mediaWrites, 1, 'Must NOT duplicate album write after restart');
  }
});

// ---------------------------------------------------------------------------
// 5.5 — High: Non-Destructive ML Kit Model Repair Policy Verification
// ---------------------------------------------------------------------------

void test('5.5: ScoutTranslationModule delegates repair decisions to ScoutModelRepairPolicy and preserves model on transient errors', async () => {
  const [moduleSrc, policySrc, testSrc] = await Promise.all([
    readFile(
      new URL(
        '../modules/scout-translation/android/src/main/java/me/bilt/scout/translation/ScoutTranslationModule.kt',
        import.meta.url,
      ),
      'utf8',
    ),
    readFile(
      new URL(
        '../modules/scout-translation/android/src/main/java/me/bilt/scout/translation/ScoutModelRepairPolicy.kt',
        import.meta.url,
      ),
      'utf8',
    ),
    readFile(
      new URL(
        '../modules/scout-translation/android/src/test/java/me/bilt/scout/translation/ScoutModelRepairPolicyTest.kt',
        import.meta.url,
      ),
      'utf8',
    ),
  ]);

  assert.ok(moduleSrc.includes('ScoutModelRepairPolicy.classifyVerification'));
  assert.ok(moduleSrc.includes('ScoutModelRepairPolicy.decideRepair'));
  assert.ok(policySrc.includes('object KeepInstalled'));
  assert.ok(policySrc.includes('object DeleteAndRedownload'));
  assert.ok(policySrc.includes('data class PreserveAndFail'));
  assert.ok(testSrc.includes('fun genuinelyCorruptModelTriggersDeleteAndRedownloadWhenOnline'));
  assert.ok(testSrc.includes('fun mlKitUnavailablePreservesInstalledModel'));
});

// ---------------------------------------------------------------------------
// 5.6 — High: Bounded Stream & Non-Stream Response Limits
// ---------------------------------------------------------------------------

void test('5.6: readBoundedTextResponse and readBoundedResponseText enforce byte caps for streamed and non-stream responses, multibyte UTF-8, invalid UTF-8, binary, and abort', async () => {
  // 1. Incorrectly large Content-Length rejected immediately before reading body
  const hugeHeaderRes = new Response('short', {
    status: 200,
    headers: { 'content-type': 'text/html', 'content-length': '99999999' },
  });
  const hugeHeaderResult = await readBoundedTextResponse(hugeHeaderRes, {
    maxBytes: 1024,
    mode: 'reject',
  });
  assert.equal(hugeHeaderResult.ok, false);
  if (!hugeHeaderResult.ok) {
    assert.equal(hugeHeaderResult.reason, 'oversized_content_length');
  }

  // 2. Incorrectly small Content-Length with large streamed body rejected incrementally
  const lyingStream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(600).fill(65));
      controller.enqueue(new Uint8Array(600).fill(66));
      controller.close();
    },
  });
  const lyingRes = new Response(lyingStream, {
    status: 200,
    headers: { 'content-type': 'text/html', 'content-length': '10' },
  });
  const lyingResult = await readBoundedTextResponse(lyingRes, {
    maxBytes: 1000,
    mode: 'reject',
  });
  assert.equal(lyingResult.ok, false);
  if (!lyingResult.ok) {
    assert.equal(lyingResult.reason, 'oversized_stream_body');
  }

  // 3. Non-stream fallback (body === null) with missing Content-Length rejects oversized text cleanly
  const nonStreamRes = {
    body: null,
    headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
    arrayBuffer: async () => new Uint8Array(2048).fill(65).buffer,
    text: async () => 'A'.repeat(2048),
  };

  const nonStreamResult = await readBoundedTextResponse(nonStreamRes, {
    maxBytes: 1000,
    mode: 'reject',
    maxNonStreamBytes: 1000,
  });
  assert.equal(nonStreamResult.ok, false);
  if (!nonStreamResult.ok) {
    assert.equal(nonStreamResult.reason, 'oversized_non_stream_body');
  }

  // 4. Multibyte Persian + emoji UTF-8 truncated cleanly without replacement characters
  const mixedUtf8 = 'مأموریت فضایی 🚀🛰️ تلسکوپ وب '.repeat(40);
  const utf8Res = new Response(mixedUtf8, {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
  const truncated = await readBoundedTextResponse(utf8Res, { maxBytes: 97, mode: 'truncate' });
  assert.equal(truncated.ok, true);
  if (truncated.ok) {
    assert.equal(truncated.truncated, true);
    assert.ok(truncated.bytesRead <= 97);
    assert.equal(truncated.text.includes('\uFFFD'), false);
  }

  // 5. Invalid UTF-8 bytes handled safely without throwing
  const invalidUtf8Stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array([0x3c, 0x70, 0x3e, 0xff, 0xfe, 0x3c, 0x2f, 0x70, 0x3e]));
      controller.close();
    },
  });
  const invalidUtf8Res = new Response(invalidUtf8Stream, {
    status: 200,
    headers: { 'content-type': 'text/html' },
  });
  const decoded = await readBoundedTextResponse(invalidUtf8Res, {
    maxBytes: 1024,
    mode: 'truncate',
  });
  assert.equal(decoded.ok, true);
  if (decoded.ok) {
    assert.ok(decoded.text.includes('<p>'));
  }

  // 6. Binary content rejected in readBoundedRecoveryHtml & readBoundedResponseText
  const binaryRes1 = new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0x0a]), {
    status: 200,
    headers: { 'content-type': 'image/png' },
  });
  assert.equal((await readBoundedRecoveryHtml(binaryRes1, 1024)).ok, false);

  const binaryRes2 = new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0x0a]), {
    status: 200,
    headers: { 'content-type': 'text/html' },
  });
  await assert.rejects(readBoundedResponseText(binaryRes2, 1024), /binary/i);

  // 7. Aborted stream returns aborted reason
  const ac = new AbortController();
  const slowStream = new ReadableStream<Uint8Array>({
    pull() {
      return new Promise(() => {});
    },
  });
  const abortRes = new Response(slowStream, {
    status: 200,
    headers: { 'content-type': 'text/html' },
  });
  ac.abort();
  const abortResult = await readBoundedTextResponse(abortRes, {
    maxBytes: 1024,
    mode: 'reject',
    signal: ac.signal,
  });
  assert.equal(abortResult.ok, false);
  if (!abortResult.ok) {
    assert.equal(abortResult.reason, 'aborted');
  }
});

// ---------------------------------------------------------------------------
// 5.7 — Medium: StoryPhotoViewer Pure State Reducer & Navigation Isolation
// ---------------------------------------------------------------------------

void test('5.7: photoViewerSaveReducer is pure under Strict Mode and isolates progress/completion across gallery navigation', () => {
  const uri1 = 'https://nasa.gov/img1.jpg';
  const uri2 = 'https://nasa.gov/img2.jpg';

  let state = photoViewerSaveReducer(initialPhotoViewerSaveState, {
    type: 'start',
    uri: uri1,
  });
  // Strict Mode double-invocation purity check
  const p1a = photoViewerSaveReducer(state, { type: 'progress', uri: uri1, progress: 0.4 });
  const p1b = photoViewerSaveReducer(state, { type: 'progress', uri: uri1, progress: 0.4 });
  assert.deepEqual(p1a, p1b);
  assert.equal(p1a.savingByUri[uri1], 0.4);
  state = p1a;

  // User navigates to image 2 and starts a second save while image 1 is still saving
  state = photoViewerSaveReducer(state, { type: 'start', uri: uri2 });
  state = photoViewerSaveReducer(state, { type: 'progress', uri: uri2, progress: 0.25 });
  assert.equal(state.savingByUri[uri1], 0.4);
  assert.equal(state.savingByUri[uri2], 0.25);

  // Image 1 finishes -> only image 1 is marked saved; image 2 remains saving at 0.25
  state = photoViewerSaveReducer(state, {
    type: 'success',
    uri: uri1,
  });
  assert.equal(Object.prototype.hasOwnProperty.call(state.savingByUri, uri1), false);
  assert.equal(state.savedUris[uri1], true);
  assert.equal(state.savingByUri[uri2], 0.25);

  // Image 2 finishes with history write failure -> savedToDevice recorded with notice, not silent full success
  state = photoViewerSaveReducer(state, {
    type: 'success',
    uri: uri2,
    historyError: 'Could not update saved-photo history.',
  });
  assert.equal(Object.prototype.hasOwnProperty.call(state.savingByUri, uri2), false);
  assert.equal(state.savedUris[uri2], true);
  assert.equal(state.errorsByUri[uri2], 'Could not update saved-photo history.');
});

// ---------------------------------------------------------------------------
// 5.8 — Integrated SharedRequestPool in createArticleReader
// ---------------------------------------------------------------------------

void test('5.8: createArticleReader uses SharedRequestPool so cancelling UI consumer does not abort offline-pack consumer', async () => {
  const story = makeStory({ id: 'shared-story' });
  let upstreamAborted = false;
  let fetchCalls = 0;
  const gate = deferred<string>();
  const fetchStarted = deferred<void>();

  const reader = createArticleReader({
    readCachedArticle: async () => null,
    writeCachedArticle: async () => {},
    fetchArticleHtml: async (_url, signal) => {
      fetchCalls += 1;
      fetchStarted.resolve();
      signal.addEventListener('abort', () => {
        upstreamAborted = true;
        gate.reject(new Error('Aborted'));
      });
      return gate.promise;
    },
  });

  const uiAc = new AbortController();
  // 1. UI consumer with AbortSignal
  const uiPromise = reader.fetchFullArticle(story, { signal: uiAc.signal });
  // 2. Offline-pack consumer without AbortSignal
  const offlinePromise = reader.fetchFullArticle(story);

  await fetchStarted.promise;
  assert.equal(fetchCalls, 1, 'Both consumers must share one upstream request');
  assert.equal(reader.getActiveConsumerCount(story.id), 2);

  // 3. UI consumer cancels -> upstream MUST stay alive for offline consumer
  uiAc.abort();
  await assert.rejects(uiPromise, { name: 'AbortError' });
  assert.equal(upstreamAborted, false);
  assert.equal(reader.getActiveConsumerCount(story.id), 1);

  // 4. Offline consumer receives the completed article
  gate.resolve(makeHtml('Offline pack article'));
  const offlineArticle = await offlinePromise;
  assert.ok(offlineArticle.paragraphs.some((p) => p.includes('Offline pack article')));
  assert.equal(reader.getActiveConsumerCount(story.id), 0);

  // 5. When ALL consumers cancel, upstream IS aborted
  const story2 = makeStory({ id: 'shared-story-2' });
  let upstreamAborted2 = false;
  const gate2 = deferred<string>();
  const fetchStarted2 = deferred<void>();
  const reader2 = createArticleReader({
    readCachedArticle: async () => null,
    writeCachedArticle: async () => {},
    fetchArticleHtml: async (_url, signal) => {
      fetchStarted2.resolve();
      signal.addEventListener('abort', () => {
        upstreamAborted2 = true;
        gate2.reject(new Error('Aborted'));
      });
      return gate2.promise;
    },
  });

  const ac1 = new AbortController();
  const ac2 = new AbortController();
  const p1 = reader2.fetchFullArticle(story2, { signal: ac1.signal });
  const p2 = reader2.fetchFullArticle(story2, { signal: ac2.signal });

  await fetchStarted2.promise;
  assert.equal(reader2.getActiveConsumerCount(story2.id), 2);

  ac1.abort();
  await assert.rejects(p1, { name: 'AbortError' });
  assert.equal(upstreamAborted2, false);

  ac2.abort();
  await assert.rejects(p2, { name: 'AbortError' });
  assert.equal(upstreamAborted2, true, 'Upstream must abort once last consumer cancels');
});

// ---------------------------------------------------------------------------
// Section 6 — Security & WebView Validation Regressions
// ---------------------------------------------------------------------------

void test('Section 6: WebView auth navigation allowlist, embed message URL validation, and image proxy private-IP guard', () => {
  // Auth navigation allowlist
  assert.equal(isAllowedYouTubeAuthNavigationUrl('https://m.youtube.com/'), true);
  assert.equal(isAllowedYouTubeAuthNavigationUrl('https://accounts.google.com/v3/signin'), true);
  assert.equal(isAllowedYouTubeAuthNavigationUrl('https://evil.example.com/phish'), false);
  assert.equal(isAllowedYouTubeAuthNavigationUrl('http://m.youtube.com/'), false);
  assert.equal(isAllowedYouTubeAuthNavigationUrl('javascript:alert(1)'), false);

  // Embed message URL validation
  assert.equal(isAllowedYouTubeEmbedMessageUrl('https://m.youtube.com/watch?v=dQw4w9WgXcQ'), true);
  assert.equal(isAllowedYouTubeEmbedMessageUrl('https://www.youtube.com/embed/dQw4w9WgXcQ'), true);
  assert.equal(isAllowedYouTubeEmbedMessageUrl(''), false);
  assert.equal(isAllowedYouTubeEmbedMessageUrl(undefined), false);
  assert.equal(isAllowedYouTubeEmbedMessageUrl('https://evil.example.com/watch?v=1'), false);

  // Image proxy rejects private/local/credential URLs
  assert.equal(imageProxyFallback('http://127.0.0.1/secret.jpg'), null);
  assert.equal(imageProxyFallback('http://192.168.1.10/cam.jpg'), null);
  assert.equal(imageProxyFallback('https://user:pass@nasa.gov/img.jpg'), null);
  assert.ok(
    imageProxyFallback('https://images-assets.nasa.gov/image/test.jpg')?.startsWith(
      'https://wsrv.nl/',
    ),
  );
});
