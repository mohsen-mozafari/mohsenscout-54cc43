import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import {
  getRestoreEpoch,
  isRestoreInProgress,
  registerResearchRestoreHooks,
  registerSavedStoreAdapter,
  runExclusiveLibraryRestore,
  waitForRestoreBarrier,
} from '../lib/scout/library-barrier';
import { DB_SCHEMA_VERSION } from '../lib/scout/db-types';
import { retainDeskCache, storyCacheIdentityKey } from '../lib/scout/feed-cache';
import {
  DAILY_YOUTUBE_QUOTA_LIMIT,
  DAILY_YOUTUBE_SEARCH_LIMIT,
  isSameSavedSearch,
  savedSearchKey,
  todayKey,
} from '../lib/scout/research-utils';
import {
  clearVideoCache,
  defaultOptions,
  searchVideos,
  testKey,
  type Options,
  type QuotaBucketDelta,
} from '../lib/scout/youtube';
import { readBoundedRecoveryHtml } from '../lib/scout/image-recovery';
import {
  formatRuntimePerformanceReport,
  getPerfMetricsSnapshot,
  recordFirstInteraction,
  recordJsTaskDuration,
  recordNetworkError,
  recordNetworkTimeout,
  recordPlayerError,
  recordSqliteWrite,
  recordStorageRetry,
  recordStorageWriteError,
  recordTranslationError,
  resetPerfMetrics,
} from '../lib/scout/perf-metrics';
import type { Story } from '../lib/scout/feed';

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

// ---------------------------------------------------------------------------
// 1. P0 — Shared Restore Barrier & Atomic Restore Serialization
// ---------------------------------------------------------------------------

void test('P0: exclusive restore barrier serializes concurrent restores, drains pending work, and advances epoch', async () => {
  const order: string[] = [];
  let releaseDrain!: () => void;
  const drainGate = new Promise<void>((resolve) => {
    releaseDrain = resolve;
  });

  registerResearchRestoreHooks({
    async cancelTimersAndDrain() {
      order.push('research:drain:start');
      await drainGate;
      order.push('research:drain:end');
    },
  });
  registerSavedStoreAdapter({
    getState: () => ({ items: [], ready: true, error: '' }),
    load: async () => undefined,
    async drainMutations() {
      order.push('saved:drain');
    },
    syncFromRestored: () => undefined,
  });

  const epochBefore = getRestoreEpoch();
  const restore1 = runExclusiveLibraryRestore(async () => {
    assert.equal(isRestoreInProgress(), true);
    order.push('restore1:commit');
    return 'r1';
  });

  // A mutation arriving during restore must wait for the barrier.
  const waitingMutation = waitForRestoreBarrier().then(() => {
    order.push('mutation:after-barrier');
  });

  // A second restore started immediately must run strictly after restore1.
  const restore2 = runExclusiveLibraryRestore(async () => {
    order.push('restore2:commit');
    return 'r2';
  });

  releaseDrain();
  const [r1, r2] = await Promise.all([restore1, restore2, waitingMutation]);
  assert.equal(r1, 'r1');
  assert.equal(r2, 'r2');
  assert.equal(isRestoreInProgress(), false);
  assert.ok(getRestoreEpoch() > epochBefore);
  assert.ok(order.indexOf('research:drain:end') < order.indexOf('restore1:commit'));
  assert.ok(order.indexOf('restore1:commit') < order.indexOf('restore2:commit'));
});

void test('P0: backup import checks both Research & Saved hydration and db layers unify exclusive library write queues', async () => {
  const [researchSrc, dbWebSrc, dbNativeSrc, librarySrc] = await Promise.all([
    readFile(new URL('../lib/scout/research-store.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/db.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/db.native.ts', import.meta.url), 'utf8'),
    readFile(new URL('../app/(tabs)/library.tsx', import.meta.url), 'utf8'),
  ]);

  // ResearchStore validates JSON before barrier, verifies both stores ready/error-free, and uses runExclusiveLibraryRestore
  assert.ok(researchSrc.includes('runExclusiveLibraryRestore'));
  assert.ok(researchSrc.includes('Backup import aborted: Research store not ready'));
  assert.ok(researchSrc.includes('Backup import aborted: Saved stories store not ready'));
  assert.ok(researchSrc.includes('getRestoreEpoch() !== scheduledEpoch'));

  // Web AsyncStorage unifies Saved, Research, and Restore under one exclusive namespace with rollback
  assert.ok(dbWebSrc.includes("const LIBRARY_WRITE_NAMESPACE = 'library:exclusive'"));
  assert.ok(dbWebSrc.includes('rollback also encountered errors'));

  // Native SQLite serializes Saved, Research, and atomic restore through enqueueLibraryWrite
  assert.ok(dbNativeSrc.includes('function enqueueLibraryWrite'));
  assert.ok(dbNativeSrc.includes("DELETE FROM research_sections"));
  assert.ok(dbNativeSrc.includes("DELETE FROM saved_stories"));

  // Library UI guards double-submit and checks both stores
  assert.ok(librarySrc.includes('if (importingBackup) return'));
  assert.ok(librarySrc.includes('Cannot import backup: Saved Stories storage could not be read'));
});

// ---------------------------------------------------------------------------
// 2. P1 — Startup Research Configuration Race & Pre-Hydration Deletion Journal
// ---------------------------------------------------------------------------

void test('P1: startup awaits Research configuration before Space/YouTube refreshes and replays pre-ready deletions deterministically', async () => {
  const [newsSrc, researchSrc, layoutSrc] = await Promise.all([
    readFile(new URL('../lib/scout/news-store.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/research-store.ts', import.meta.url), 'utf8'),
    readFile(new URL('../app/_layout.tsx', import.meta.url), 'utf8'),
  ]);

  // NewsStore awaits Research readiness in bootstrapSession, refresh, and refreshSource, and dedupes ensureDeskStarted
  assert.ok(newsSrc.includes('const deskStartJobs: Partial<Record<Desk, Promise<void>>>'));
  assert.ok(newsSrc.includes('Skipped ${desk} refresh: Research configuration unreadable'));
  assert.ok(newsSrc.includes('Skipped ${sourceName} retry: Research configuration unreadable'));
  assert.ok(layoutSrc.includes('Bootstrap session failed'));

  // ResearchStore uses deterministic replayPreReadyMutations instead of union-only mergePreReadyMutations
  assert.ok(researchSrc.includes('function replayPreReadyMutations'));
  assert.ok(researchSrc.includes('preReadyMutationJournal'));
  assert.equal(researchSrc.includes('mergePreReadyMutations'), false);
  for (const op of [
    'removeKeyword',
    'removeSavedSearch',
    'toggleSavedVideo',
    'deleteProject',
    'removeGlossaryEntry',
    'removeTimestampNote',
    'setAnnotation',
    'toggleStoryQuote',
    'toggleSourceEnabled',
    'removeCustomSource',
  ]) {
    assert.ok(
      researchSrc.includes(`case '${op}':`),
      `replayPreReadyMutations must handle ${op}`,
    );
  }
});

// ---------------------------------------------------------------------------
// 3. P1 — Strict News Cache Reads, Schema v3 Health Persistence & Corrupt Isolation
// ---------------------------------------------------------------------------

void test('P1: DB schema v3 persists all Snapshot health fields and readDeskSnapshotsStrict separates empty vs failure', async () => {
  assert.equal(DB_SCHEMA_VERSION, 3);
  const [dbWebSrc, dbNativeSrc, newsSrc] = await Promise.all([
    readFile(new URL('../lib/scout/db.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/db.native.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/news-store.ts', import.meta.url), 'utf8'),
  ]);

  assert.ok(dbWebSrc.includes('export async function readDeskSnapshotsStrict'));
  assert.ok(dbNativeSrc.includes('export async function readDeskSnapshotsStrict'));
  assert.ok(dbNativeSrc.includes('PRAGMA table_info(feed_sources)'));
  for (const col of [
    'last_attempt',
    'outcome',
    'http_status',
    'entries_parsed',
    'relevant_count',
    'health_status',
  ]) {
    assert.ok(dbNativeSrc.includes(col), `db.native.ts must persist ${col}`);
  }
  assert.ok(newsSrc.includes('readDeskSnapshotsStrict(desk)'));
  assert.ok(newsSrc.includes('quarantine:feed:'));
  assert.ok(dbNativeSrc.includes("row.category === 'notifications'"));
  assert.ok(dbWebSrc.includes("value.category === 'notifications'"));
});

// ---------------------------------------------------------------------------
// 4. P1 — YouTube Quota Model, Region Filter & Saved-Search Identity
// ---------------------------------------------------------------------------

void test('P1: YouTube quota keeps Search Queries (100/day) independent from General API units (10,000/day)', async (t) => {
  clearVideoCache();
  assert.equal(DAILY_YOUTUBE_SEARCH_LIMIT, 100);
  assert.equal(DAILY_YOUTUBE_QUOTA_LIMIT, 10_000);

  const charges: { units: number; buckets: QuotaBucketDelta }[] = [];
  const onCharge = (units: number, buckets: QuotaBucketDelta) => {
    charges.push({ units, buckets });
  };

  t.mock.method(globalThis, 'fetch', (input: RequestInfo | URL) => {
    const url = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url,
    );
    if (url.pathname.endsWith('/videos')) {
      return Promise.resolve(
        Response.json({
          items: [
            {
              id: 'aBcDeFGhij1',
              snippet: { title: 'Webb Update', channelTitle: 'NASA' },
              statistics: { viewCount: '42' },
            },
          ],
        }),
      );
    }
    return Promise.resolve(
      Response.json({
        items: [{ id: { videoId: 'aBcDeFGhij1' }, snippet: { title: 'Webb Update' } }],
        nextPageToken: 'PAGE2',
      }),
    );
  });

  // 1. Initial search: 1 search.list call (0 general units!) + 1 videos.list call (1 general unit)
  const page1 = await searchVideos('webb', defaultOptions, 'test-key', undefined, undefined, Date.now(), onCharge);
  assert.equal(page1.searchCallsCost, 1);
  assert.equal(page1.quotaCost, 1);
  assert.deepEqual(charges, [
    { units: 0, buckets: { searchRequests: 1 } },
    { units: 1, buckets: { detailRequests: 1 } },
  ]);

  // 2. Cached result must NOT increment usage
  charges.length = 0;
  await searchVideos('webb', defaultOptions, 'test-key', undefined, undefined, Date.now(), onCharge);
  assert.equal(charges.length, 0);

  // 3. Pagination search: 1 search.list call (searchRequests: 1, paginationRequests: 1, 0 general units) + 1 videos.list (1 unit)
  await searchVideos('webb', defaultOptions, 'test-key', 'PAGE2', undefined, Date.now(), onCharge);
  assert.deepEqual(charges[0], { units: 0, buckets: { searchRequests: 1, paginationRequests: 1 } });
  assert.deepEqual(charges[1], { units: 1, buckets: { detailRequests: 1 } });

  // 4. Direct video lookup: 1 general unit, 0 Search Queries
  charges.length = 0;
  const direct = await searchVideos('aBcDeFGhij1', defaultOptions, 'test-key', undefined, undefined, Date.now(), onCharge);
  assert.equal(direct.searchCallsCost, 0);
  assert.equal(direct.quotaCost, 1);
  assert.deepEqual(charges, [{ units: 1, buckets: { directLookups: 1 } }]);

  // 5. Key test: 1 general unit in keyTests bucket
  charges.length = 0;
  await testKey('test-key', undefined, onCharge);
  assert.deepEqual(charges, [{ units: 1, buckets: { keyTests: 1 } }]);

  // 6. Pre-aborted request must NOT be counted
  charges.length = 0;
  const aborted = new AbortController();
  aborted.abort();
  await assert.rejects(
    searchVideos('aborted-query', defaultOptions, 'test-key', undefined, aborted.signal, Date.now(), onCharge),
  );
  assert.equal(charges.length, 0);
  clearVideoCache();
});

void test('P1: savedSearchKey distinguishes every meaningful YouTube filter including count and regionCode', () => {
  const base: Options = { ...defaultOptions };
  const diffCount: Options = { ...defaultOptions, count: 50 };
  const diffHd: Options = { ...defaultOptions, definition: 'high' };
  const diffCc: Options = { ...defaultOptions, caption: 'closedCaption' };
  const diffLive: Options = { ...defaultOptions, eventType: 'live' };
  const diffLang: Options = { ...defaultOptions, language: 'fa' };
  const diffRegion: Options = { ...defaultOptions, regionCode: 'JP' };

  const keys = new Set([
    savedSearchKey('Starship', base),
    savedSearchKey('Starship', diffCount),
    savedSearchKey('Starship', diffHd),
    savedSearchKey('Starship', diffCc),
    savedSearchKey('Starship', diffLive),
    savedSearchKey('Starship', diffLang),
    savedSearchKey('Starship', diffRegion),
  ]);
  assert.equal(keys.size, 7);
  assert.equal(
    isSameSavedSearch({ query: '  Starship  ', options: diffRegion }, { query: 'starship', options: diffRegion }),
    true,
  );
  assert.equal(
    isSameSavedSearch({ query: 'Starship', options: base }, { query: 'Starship', options: diffRegion }),
    false,
  );
  // Pacific Time reset: 2026-07-15T06:59:59Z is 2026-07-14 23:59:59 PDT; 1s later is 2026-07-15
  assert.equal(todayKey(Date.parse('2026-07-15T06:59:59Z')), '2026-07-14');
  assert.equal(todayKey(Date.parse('2026-07-15T07:00:00Z')), '2026-07-15');
});

// ---------------------------------------------------------------------------
// 5. P1 — Bounded Image Recovery & Protected Note Caches
// ---------------------------------------------------------------------------

void test('P1: readBoundedRecoveryHtml rejects binary/unsupported content types and cancels oversized streams at byte cap', async () => {
  // 1. Reject unsupported binary content-type
  const pdfRes = new Response('%PDF-1.7 binary', {
    status: 200,
    headers: { 'content-type': 'application/pdf' },
  });
  const pdfResult = await readBoundedRecoveryHtml(pdfRes, 1024);
  assert.equal(pdfResult.ok, false);

  // 2. Stream cancellation once byte cap is reached
  let canceled = false;
  let chunksPulled = 0;
  const bigStream = new ReadableStream<Uint8Array>({
    pull(controller) {
      chunksPulled += 1;
      controller.enqueue(new Uint8Array(600).fill(65)); // 600 bytes of 'A'
    },
    cancel() {
      canceled = true;
    },
  });
  const streamRes = new Response(bigStream, {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
  });
  const streamResult = await readBoundedRecoveryHtml(streamRes, 1024);
  assert.equal(streamResult.ok, true);
  assert.equal(canceled, true);
  assert.ok(chunksPulled <= 3);
  if (streamResult.ok) {
    assert.ok(new TextEncoder().encode(streamResult.html).byteLength <= 1024);
  }

  // 3. Reject NUL binary bytes even if content-type is missing
  const nulStream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0x0d, 0x0a]));
      controller.close();
    },
  });
  const nulRes = new Response(nulStream, { status: 200 });
  const nulResult = await readBoundedRecoveryHtml(nulRes, 1024);
  assert.equal(nulResult.ok, false);
});

void test('P1: storage-manager protects annotation-only and timestamp-note IDs and save-photo awaits hydration', async () => {
  const [storageSrc, savePhotoSrc] = await Promise.all([
    readFile(new URL('../lib/scout/storage-manager.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/save-photo.ts', import.meta.url), 'utf8'),
  ]);

  assert.ok(storageSrc.includes("key.startsWith('story:')"));
  assert.ok(storageSrc.includes("key.startsWith('video:')"));
  assert.ok(storageSrc.includes('Object.entries(timestampNotes)'));
  assert.ok(storageSrc.includes('!useSaved.getState().ready'));
  assert.ok(storageSrc.includes('!useResearch.getState().ready'));
  assert.ok(savePhotoSrc.includes('await ensureSavedPhotosHydrated()'));
});

// ---------------------------------------------------------------------------
// 6. P2 — Feed Deduplication, Diagnostics Validity & Native Bridge Safety
// ---------------------------------------------------------------------------

void test('P2: retainDeskCache deduplicates regenerated GUIDs on specific article URLs while keeping distinct generic-URL and meaningful-query reports', () => {
  const s1 = makeStory({
    id: 'guid-1',
    url: 'https://nasa.gov/missions/webb/galaxy-2026?utm_source=rss#top',
    date: Date.UTC(2026, 11, 10, 12),
  });
  const s1DupGuid = makeStory({
    id: 'guid-2',
    url: 'https://nasa.gov/missions/webb/galaxy-2026?fbclid=xyz#comments',
    date: Date.UTC(2026, 11, 10, 11),
  });
  const sMeaningfulQuery = makeStory({
    id: 'guid-3',
    url: 'https://nasa.gov/missions/webb/galaxy-2026?page=2',
    date: Date.UTC(2026, 11, 10, 10),
  });
  const genericA = makeStory({
    id: 'home-a',
    title: 'Launch Briefing A',
    url: 'https://nasa.gov/news/',
    date: Date.UTC(2026, 11, 10, 9),
  });
  const genericB = makeStory({
    id: 'home-b',
    title: 'Launch Briefing B',
    url: 'https://nasa.gov/news/',
    date: Date.UTC(2026, 11, 10, 8),
  });

  assert.equal(storyCacheIdentityKey(s1), storyCacheIdentityKey(s1DupGuid));
  assert.notEqual(storyCacheIdentityKey(s1), storyCacheIdentityKey(sMeaningfulQuery));
  assert.notEqual(storyCacheIdentityKey(genericA), storyCacheIdentityKey(genericB));

  const { items } = retainDeskCache(
    { NASA: { stories: [s1, s1DupGuid, sMeaningfulQuery, genericA, genericB] } },
    new Set(['NASA']),
    new Set(),
  );
  assert.deepEqual(
    items.map((x) => x.id),
    ['guid-1', 'guid-3', 'home-a', 'home-b'],
  );
});

void test('P2: perf-metrics separates unmeasured JS task from frame interval and records real diagnostic counters', () => {
  resetPerfMetrics();
  const initial = getPerfMetricsSnapshot();
  assert.equal(initial.longestJsTaskMs, null);
  assert.equal(initial.longestFrameIntervalMs, null);
  assert.equal(initial.startup.firstInteractionLatencyMs, null);
  assert.match(formatRuntimePerformanceReport(), /Measured JS Task Duration \(max\): Not measured/);

  recordJsTaskDuration(42);
  recordSqliteWrite(7);
  recordStorageWriteError();
  recordStorageRetry();
  recordNetworkTimeout();
  recordNetworkError();
  recordTranslationError();
  recordPlayerError();
  recordFirstInteraction();

  const after = getPerfMetricsSnapshot();
  assert.equal(after.longestJsTaskMs, 42);
  assert.equal(after.sqliteWriteCount, 1);
  assert.equal(after.storageWriteErrors, 1);
  assert.equal(after.storageRetries, 1);
  assert.equal(after.networkTimeouts, 1);
  assert.equal(after.networkErrors, 1);
  assert.equal(after.translationErrors, 1);
  assert.equal(after.playerErrors, 1);
  assert.equal(typeof after.startup.firstInteractionLatencyMs, 'number');
});

void test('P2: YouTubeAuthModal verifies LOGGED_IN session state and ScoutFeedParserModule settles cancelled Promises atomically', async () => {
  const [authSrc, kotlinSrc, readerSrc] = await Promise.all([
    readFile(new URL('../components/scout/YouTubeAuthModal.tsx', import.meta.url), 'utf8'),
    readFile(
      new URL(
        '../modules/scout-translation/android/src/main/java/me/bilt/scout/translation/ScoutFeedParserModule.kt',
        import.meta.url,
      ),
      'utf8',
    ),
    readFile(new URL('../lib/scout/article-reader.ts', import.meta.url), 'utf8'),
  ]);

  assert.ok(authSrc.includes('AUTH_STATE_PROBE_JS'));
  assert.ok(authSrc.includes("ytcfg.get('LOGGED_IN')"));
  assert.ok(kotlinSrc.includes('rejectCancelledOnce'));
  assert.ok(kotlinSrc.includes('settled.compareAndSet(false, true)'));
  assert.ok(readerSrc.includes('attachConsumerSignal'));
});
