import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { access, readFile } from 'node:fs/promises';
import { DB_SCHEMA_VERSION } from '../lib/scout/db-types';
import { retainDeskCache, storyCacheIdentityKey } from '../lib/scout/feed-cache';
import {
  DAILY_YOUTUBE_QUOTA_LIMIT,
  DAILY_YOUTUBE_SEARCH_LIMIT,
  isSameSavedSearch,
  pacificDateKey,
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
import { TimeoutError } from '../lib/scout/network';
import { readBoundedRecoveryHtml, trimIncompleteUtf8Tail } from '../lib/scout/recovery-html';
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
import { SharedRequestPool } from '../lib/scout/shared-request-pool';
import {
  isAllowedYouTubeAuthOrigin,
  isAllowedYouTubeAuthUrl,
  parseYouTubeAuthMessage,
} from '../lib/scout/youtube-auth';
import { createKeyRevisionController } from '../lib/scout/key-revision';
import { parseLegacyFeedPayload } from '../lib/scout/migration-helpers';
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

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

// ---------------------------------------------------------------------------
// 1. Manual Backup/Restore Complete Removal & Normal Persistence Invariants
// ---------------------------------------------------------------------------

void test('Part 1: manual Backup/Restore feature and restore-only library-barrier are completely removed while normal persistence queues remain intact', async () => {
  await assert.rejects(
    access(new URL('../lib/scout/library-barrier.ts', import.meta.url)),
    'lib/scout/library-barrier.ts must be deleted',
  );

  const [librarySrc, researchSrc, newsSrc, dbWebSrc, dbNativeSrc, dbTypesSrc] = await Promise.all([
    readFile(new URL('../app/(tabs)/library.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/research-store.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/news-store.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/db.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/db.native.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/db-types.ts', import.meta.url), 'utf8'),
  ]);

  const removedSymbols = [
    'exportBackup',
    'importBackup',
    'parseAndValidateBackup',
    'BackupError',
    'backupSchemaV1',
    'backupSchemaV2',
    'BACKUP_EXCLUDED_FIELDS',
    'LibraryRestoreSnapshot',
    'restoreLibrarySnapshot',
    'runExclusiveLibraryRestore',
    'waitForRestoreBarrier',
    'getRestoreEpoch',
    'isRestoreInProgress',
    'registerResearchRestoreHooks',
    'registerSavedStoreAdapter',
    'Backup & Transfer',
    'Export JSON',
    'Import JSON',
    'Merge safely',
  ];
  const allSrc = [librarySrc, researchSrc, newsSrc, dbWebSrc, dbNativeSrc, dbTypesSrc].join('\n');
  for (const sym of removedSymbols) {
    assert.equal(allSrc.includes(sym), false, `Removed manual backup symbol still present: ${sym}`);
  }

  // Normal persistence queues & corrupt-legacy preservation remain intact
  assert.ok(dbWebSrc.includes("const LIBRARY_PERSISTENCE_NAMESPACE = 'library:persistence'"));
  assert.ok(dbNativeSrc.includes('function enqueueLibraryWrite'));
  assert.ok(researchSrc.includes("quarantineResearchSectionPayload('legacy', json)"));
  assert.ok(researchSrc.includes('quarantineResearchSectionPayload(`quarantine:research:${sec}`, rawPayload)'));
  assert.ok(newsSrc.includes('savedMutationQueue'));
});

// ---------------------------------------------------------------------------
// 2. 3.1 & 3.2 — Saved Stories Replacement Guard & Explicit Desired-State Journal
// ---------------------------------------------------------------------------

void test('3.1: useSaved.replace aborts destructive write when hydration failed or error is set', async () => {
  const newsSrc = await readFile(new URL('../lib/scout/news-store.ts', import.meta.url), 'utf8');
  assert.ok(
    newsSrc.includes('if (!current.ready || current.error)'),
    'useSaved.replace must verify ready === true and no read error after load()',
  );
  assert.ok(
    newsSrc.includes('Saved stories replace aborted: storage unreadable'),
  );
});

void test('3.2: ResearchStore pre-hydration journal records explicit desired membership/state instead of blind toggles', async () => {
  const researchSrc = await readFile(
    new URL('../lib/scout/research-store.ts', import.meta.url),
    'utf8',
  );

  // Must use explicit desired-state ops rather than blind toggle replays
  for (const op of [
    'setSourceEnabled',
    'setSavedVideo',
    'setStoryQuote',
    'setProjectMembership',
  ]) {
    assert.ok(researchSrc.includes(`case '${op}':`), `Journal must replay explicit op ${op}`);
  }
  for (const blindToggle of [
    "case 'toggleSourceEnabled':",
    "case 'toggleSavedVideo':",
    "case 'toggleStoryQuote':",
    "case 'toggleStoryInProject':",
    "case 'toggleVideoInProject':",
  ]) {
    assert.equal(
      researchSrc.includes(blindToggle),
      false,
      `Journal must NOT replay blind toggle ${blindToggle}`,
    );
  }
});

// ---------------------------------------------------------------------------
// 3. 3.3 — Deterministic YouTube API-Key Revision Ownership
// ---------------------------------------------------------------------------

void test('3.3: createKeyRevisionController cancels old-key requests without cancelling a fresh search started with the new key', () => {
  const ctrl = createKeyRevisionController();

  // Start request under key revision 1
  const oldReq = ctrl.begin(1);
  assert.equal(oldReq.signal.aborted, false);
  assert.equal(ctrl.isCurrent(oldReq, 1), true);

  // User saves a new key (revision advances to 2) and immediately starts a new search
  const newReq = ctrl.begin(2);
  assert.equal(oldReq.signal.aborted, true, 'Old-key request must be aborted');
  assert.equal(ctrl.isCurrent(oldReq, 2), false, 'Old-key result must be stale');
  assert.equal(newReq.signal.aborted, false, 'New-key request must NOT be aborted');
  assert.equal(ctrl.isCurrent(newReq, 2), true);

  // A subsequent React effect firing for key revision 2 MUST NOT cancel newReq!
  const abortedOnSameRevision = ctrl.onKeyRevisionChanged(2);
  assert.equal(abortedOnSameRevision, false);
  assert.equal(
    newReq.signal.aborted,
    false,
    'Effect sync for the same revision must NOT cancel the newly started search',
  );
  assert.equal(ctrl.isCurrent(newReq, 2), true);

  // A key change to revision 3 cancels the revision 2 request
  const abortedOnNewRevision = ctrl.onKeyRevisionChanged(3);
  assert.equal(abortedOnNewRevision, true);
  assert.equal(newReq.signal.aborted, true);
  assert.equal(ctrl.isCurrent(newReq, 3), false);

  // Clearing the key cancels all active requests
  const req3 = ctrl.begin(3);
  ctrl.cancelAll();
  assert.equal(req3.signal.aborted, true);
  assert.equal(ctrl.isCurrent(req3, 3), false);
});

// ---------------------------------------------------------------------------
// 4. 3.4 — Article Reader Shared-Request Consumer Tracking (Signal & Non-Signal)
// ---------------------------------------------------------------------------

void test('3.4: SharedRequestPool tracks both signal and non-signal consumers and only aborts upstream when zero consumers remain', async () => {
  const pool = new SharedRequestPool<string>();

  // Case A: Signal consumer + non-signal consumer; cancelling signal consumer MUST NOT abort upstream
  let upstreamAborted = false;
  const gateA = deferred<string>();
  const acA = new AbortController();

  const pSignal = pool.acquire(
    'story-a',
    (upstreamSignal) => {
      upstreamSignal.addEventListener('abort', () => {
        upstreamAborted = true;
      });
      return gateA.promise;
    },
    acA.signal,
  );
  const pNoSignal = pool.acquire(
    'story-a',
    () => {
      throw new Error('Should reuse in-flight shared request');
    },
    undefined,
  );

  assert.equal(pool.getActiveConsumerCount('story-a'), 2);
  acA.abort();
  await assert.rejects(pSignal, /Aborted/);
  assert.equal(upstreamAborted, false, 'Non-signal consumer still needs the upstream request');
  assert.equal(pool.getActiveConsumerCount('story-a'), 1);

  gateA.resolve('full-article-html');
  assert.equal(await pNoSignal, 'full-article-html');
  assert.equal(pool.getActiveConsumerCount('story-a'), 0);

  // Case B: Two signal consumers; cancelling only the first keeps upstream alive; cancelling both aborts upstream
  let upstreamAbortedB = false;
  const gateB = deferred<string>();
  const acB1 = new AbortController();
  const acB2 = new AbortController();

  const pB1 = pool.acquire(
    'story-b',
    (upstreamSignal) => {
      upstreamSignal.addEventListener('abort', () => {
        upstreamAbortedB = true;
        gateB.reject(new Error('Upstream aborted'));
      });
      return gateB.promise;
    },
    acB1.signal,
  );
  const pB2 = pool.acquire(
    'story-b',
    () => {
      throw new Error('Should share');
    },
    acB2.signal,
  );

  acB1.abort();
  await assert.rejects(pB1, /Aborted/);
  assert.equal(upstreamAbortedB, false);
  assert.equal(pool.getActiveConsumerCount('story-b'), 1);

  acB2.abort();
  await assert.rejects(pB2, /Aborted/);
  assert.equal(upstreamAbortedB, true, 'Upstream must abort once last consumer cancels');
  assert.equal(pool.getActiveConsumerCount('story-b'), 0);

  // Case C: Shared failure propagates to all consumers cleanly
  const gateC = deferred<string>();
  const pC1 = pool.acquire('story-c', () => gateC.promise);
  const pC2 = pool.acquire('story-c', () => gateC.promise);
  gateC.reject(new Error('HTTP 503'));
  await assert.rejects(pC1, /HTTP 503/);
  await assert.rejects(pC2, /HTTP 503/);
  assert.equal(pool.getActiveConsumerCount('story-c'), 0);
});

// ---------------------------------------------------------------------------
// 5. 3.5 — YouTube WebView Authentication Protocol (Tri-State & Validation)
// ---------------------------------------------------------------------------

void test('3.5: YouTube auth protocol uses tri-state status, validates origin/hostname/schema, and rejects spoofed or uninitialized messages', () => {
  // Valid origins and URLs only
  assert.equal(isAllowedYouTubeAuthOrigin('https://m.youtube.com'), true);
  assert.equal(isAllowedYouTubeAuthOrigin('https://www.youtube.com'), true);
  assert.equal(isAllowedYouTubeAuthOrigin('http://m.youtube.com'), false);
  assert.equal(isAllowedYouTubeAuthOrigin('https://evil-youtube.com'), false);
  assert.equal(isAllowedYouTubeAuthUrl('https://m.youtube.com/watch?v=1'), true);
  assert.equal(isAllowedYouTubeAuthUrl('https://evil.example.com/loggedout'), false);

  // Valid logged-in probe on YouTube host
  const loggedIn = parseYouTubeAuthMessage(
    JSON.stringify({
      type: 'yt_auth_state',
      state: 'logged_in',
      initialized: true,
      href: 'https://m.youtube.com/',
      origin: 'https://m.youtube.com',
    }),
    'signin',
    'https://m.youtube.com/',
  );
  assert.equal(loggedIn.valid, true);
  assert.equal(loggedIn.state, 'logged_in');
  assert.equal(loggedIn.complete, true);

  // Uninitialized ytcfg MUST be tri-state 'unknown' and NEVER complete sign-out or sign-in
  const uninitialized = parseYouTubeAuthMessage(
    JSON.stringify({
      type: 'yt_auth_state',
      state: 'logged_out',
      initialized: false,
      href: 'https://m.youtube.com/',
      origin: 'https://m.youtube.com',
    }),
    'signout',
    'https://m.youtube.com/',
  );
  assert.equal(uninitialized.valid, true);
  assert.equal(uninitialized.state, 'unknown');
  assert.equal(uninitialized.complete, false);

  // Invalid origin or mismatched hostname must be rejected
  const spoofed = parseYouTubeAuthMessage(
    JSON.stringify({
      type: 'yt_auth_state',
      state: 'logged_in',
      initialized: true,
      href: 'https://evil.example.com/',
      origin: 'https://evil.example.com',
    }),
    'signin',
    'https://m.youtube.com/',
  );
  assert.equal(spoofed.valid, false);
  assert.equal(spoofed.complete, false);

  const missingSource = parseYouTubeAuthMessage(
    JSON.stringify({
      type: 'yt_auth_state',
      state: 'logged_in',
      initialized: true,
      href: 'https://m.youtube.com/',
      origin: 'https://m.youtube.com',
    }),
    'signin',
  );
  assert.equal(missingSource.valid, false, 'auth messages without an event source URL must be rejected');

  const malformed = parseYouTubeAuthMessage('not-json', 'signin', 'https://m.youtube.com/');
  assert.equal(malformed.valid, false);

  const wrongType = parseYouTubeAuthMessage(
    JSON.stringify({ type: 'wrong', state: 'logged_in', initialized: true }),
    'signin',
    'https://m.youtube.com/',
  );
  assert.equal(wrongType.valid, false);
});

// ---------------------------------------------------------------------------
// 6. 3.6 & 3.7 — SQLite Legacy Migration Quarantine & Web Strict Reads
// ---------------------------------------------------------------------------

void test('3.6: parseLegacyFeedPayload preserves valid stories while isolating malformed JSON and invalid records for quarantine', () => {
  // Invalid JSON -> quarantined
  const badJson = parseLegacyFeedPayload('{broken json');
  assert.equal(badJson.valid.length, 0);
  assert.equal(badJson.malformedJson, true);
  assert.equal(badJson.invalidCount, 1);
  assert.equal(badJson.reason, 'malformed_json');

  // Non-array JSON -> quarantined
  const nonArray = parseLegacyFeedPayload(JSON.stringify({ not: 'an-array' }));
  assert.equal(nonArray.valid.length, 0);
  assert.equal(nonArray.malformedJson, true);
  assert.equal(nonArray.invalidCount, 1);
  assert.equal(nonArray.reason, 'non_array_payload');

  // Mixed valid + invalid story entries -> valid preserved, invalid counted for quarantine
  const mixed = parseLegacyFeedPayload(
    JSON.stringify([
      {
        id: 's-ok',
        title: 'Artemis Launch',
        url: 'https://nasa.gov/artemis',
        source: 'NASA',
        date: Date.UTC(2026, 5, 1),
      },
      { id: '', title: 'Missing ID' },
      null,
      { title: 'No ID at all' },
    ]),
  );
  assert.equal(mixed.valid.length, 1);
  assert.equal(mixed.valid[0]?.id, 's-ok');
  assert.equal(mixed.malformedJson, false);
  assert.equal(mixed.invalidCount, 3);
  assert.equal(mixed.reason, 'invalid_story_records:3');
});

void test('3.6 & 3.7: DB schema v3 persists Snapshot health fields, quarantines corrupt records, and provides strict metadata/stats readers', async () => {
  assert.equal(DB_SCHEMA_VERSION, 3);
  const [dbWebSrc, dbNativeSrc, newsSrc, savePhotoSrc, savePhotoCoreSrc] = await Promise.all([
    readFile(new URL('../lib/scout/db.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/db.native.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/news-store.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/save-photo.ts', import.meta.url), 'utf8'),
    readFile(new URL('../lib/scout/save-photo-core.ts', import.meta.url), 'utf8'),
  ]);

  assert.ok(dbWebSrc.includes('export async function readDeskSnapshotsStrict'));
  assert.ok(dbWebSrc.includes('export async function getMetaValueStrict'));
  assert.ok(dbWebSrc.includes('export async function getDbStorageStatsStrict'));
  assert.ok(dbWebSrc.includes('quarantine:feeds:'));
  assert.ok(dbNativeSrc.includes('export async function readDeskSnapshotsStrict'));
  assert.ok(dbNativeSrc.includes('export async function getMetaValueStrict'));
  assert.ok(dbNativeSrc.includes('export async function getDbStorageStatsStrict'));
  assert.ok(dbNativeSrc.includes('CREATE TABLE IF NOT EXISTS migration_quarantine'));
  assert.ok(dbNativeSrc.includes('PRAGMA table_info(feed_sources)'));
  assert.ok(newsSrc.includes('readDeskSnapshotsStrict(desk)'));
  assert.ok(savePhotoSrc.includes('getMetaValueStrict'));
  assert.ok(savePhotoCoreSrc.includes('if (!res.ok)'));
});

// ---------------------------------------------------------------------------
// 7. 3.9 — Streamed Response-Size & UTF-8 Tail-Trimming Safety
// ---------------------------------------------------------------------------

void test('3.9: readBoundedRecoveryHtml enforces byte cap on multibyte UTF-8, rejects NUL bytes in later chunks, and handles missing/incorrect Content-Length', async () => {
  // 1. Reject unsupported binary content-type
  const pdfRes = new Response('%PDF-1.7 binary', {
    status: 200,
    headers: { 'content-type': 'application/pdf' },
  });
  assert.equal((await readBoundedRecoveryHtml(pdfRes, 1024)).ok, false);

  // 2. Multibyte UTF-8 cut right in the middle of a 4-byte emoji / 3-byte Persian char must NOT exceed byte cap
  const persianChunk = new TextEncoder().encode('سلام جهان '.repeat(50)); // 2-byte UTF-8 chars
  const trimmed = trimIncompleteUtf8Tail(persianChunk.subarray(0, 11));
  const decodedTrimmed = new TextDecoder('utf-8', { fatal: false }).decode(trimmed);
  assert.equal(decodedTrimmed.includes('\uFFFD'), false);
  assert.ok(new TextEncoder().encode(decodedTrimmed).byteLength <= 11);

  const utf8Stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('🚀'.repeat(300))); // 1200 bytes
      controller.close();
    },
  });
  const utf8Res = new Response(utf8Stream, {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8', 'content-length': '10' }, // intentionally wrong Content-Length
  });
  const utf8Result = await readBoundedRecoveryHtml(utf8Res, 101); // 101 is not a multiple of 4!
  assert.equal(utf8Result.ok, true);
  if (utf8Result.ok) {
    assert.ok(
      new TextEncoder().encode(utf8Result.html).byteLength <= 101,
      'Decoded UTF-8 output must never exceed configured byte cap',
    );
    assert.equal(utf8Result.html.includes('\uFFFD'), false);
  }

  // 3. Stream cancellation once byte cap is reached
  let canceled = false;
  let chunksPulled = 0;
  const bigStream = new ReadableStream<Uint8Array>({
    pull(controller) {
      chunksPulled += 1;
      controller.enqueue(new Uint8Array(600).fill(65));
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

  // 4. Reject NUL binary bytes appearing in a SECOND chunk (beyond first 512 bytes)
  const nulLaterStream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(600).fill(65));
      controller.enqueue(new Uint8Array([65, 66, 0x00, 67]));
      controller.close();
    },
  });
  const nulLaterRes = new Response(nulLaterStream, { status: 200 });
  assert.equal((await readBoundedRecoveryHtml(nulLaterRes, 2048)).ok, false);
});

// ---------------------------------------------------------------------------
// 8. 3.10 & 3.11 — YouTube Quota Uncertainty, Collision-Safe Identity & DST Pacific Date
// ---------------------------------------------------------------------------

void test('3.10: YouTube quota separates Search Queries, General units, and uncertain timeouts; savedSearchKey is collision-safe with | in queries', async (t) => {
  clearVideoCache();
  assert.equal(DAILY_YOUTUBE_SEARCH_LIMIT, 100);
  assert.equal(DAILY_YOUTUBE_QUOTA_LIMIT, 10_000);

  const charges: { units: number; buckets: QuotaBucketDelta }[] = [];
  const onCharge = (units: number, buckets: QuotaBucketDelta) => {
    charges.push({ units, buckets });
  };

  // Collision-safe savedSearchKey with '|' embedded in query
  const optA: Options = { ...defaultOptions, order: 'relevance', regionCode: 'US' };
  const optB: Options = { ...defaultOptions, order: 'date', regionCode: '' };
  assert.notEqual(
    savedSearchKey('mars|relevance|any', optA),
    savedSearchKey('mars', optB),
  );
  assert.equal(
    isSameSavedSearch(
      { query: '  Starship | Orbital  ', options: optA },
      { query: 'starship | orbital', options: optA },
    ),
    true,
  );

  // Timeout on search.list records uncertainSearchCalls: 1 (not exact searchRequests)
  t.mock.method(globalThis, 'fetch', () => Promise.reject(new TimeoutError('timeout')));
  await assert.rejects(
    searchVideos('timeout-query', defaultOptions, 'test-key', undefined, undefined, Date.now(), onCharge),
  );
  assert.deepEqual(charges, [
    { units: 0, buckets: { uncertainRequests: 1, uncertainSearchCalls: 1 } },
  ]);

  // Timeout on testKey records uncertainGeneralRequests: 1
  charges.length = 0;
  await assert.rejects(testKey('test-key', undefined, onCharge));
  assert.deepEqual(charges, [
    { units: 0, buckets: { uncertainRequests: 1, uncertainGeneralRequests: 1 } },
  ]);

  clearVideoCache();
});

void test('3.11: pacificDateKey handles winter PST, summer PDT, DST transitions, midnight PT, invalid timestamps, and DST-aware fallback', () => {
  // Winter PST (UTC-8): 2026-01-15T07:59:59Z is 2026-01-14 23:59:59 PST
  assert.equal(todayKey(Date.parse('2026-01-15T07:59:59Z')), '2026-01-14');
  assert.equal(todayKey(Date.parse('2026-01-15T08:00:00Z')), '2026-01-15');

  // Summer PDT (UTC-7): 2026-07-15T06:59:59Z is 2026-07-14 23:59:59 PDT
  assert.equal(todayKey(Date.parse('2026-07-15T06:59:59Z')), '2026-07-14');
  assert.equal(todayKey(Date.parse('2026-07-15T07:00:00Z')), '2026-07-15');

  // Forced fallback must match DST rules accurately AND mark exact: false
  const fallbackSummerBefore = pacificDateKey(Date.parse('2026-07-15T06:59:59Z'), {
    forceFallback: true,
  });
  const fallbackSummerAfter = pacificDateKey(Date.parse('2026-07-15T07:00:00Z'), {
    forceFallback: true,
  });
  assert.equal(fallbackSummerBefore.exact, false);
  assert.equal(fallbackSummerBefore.isDst, true);
  assert.equal(fallbackSummerBefore.key, '2026-07-14');
  assert.equal(fallbackSummerAfter.key, '2026-07-15');

  const fallbackWinterBefore = pacificDateKey(Date.parse('2026-01-15T07:59:59Z'), {
    forceFallback: true,
  });
  assert.equal(fallbackWinterBefore.exact, false);
  assert.equal(fallbackWinterBefore.isDst, false);
  assert.equal(fallbackWinterBefore.key, '2026-01-14');

  // Invalid timestamp safely returns a YYYY-MM-DD key
  assert.match(todayKey(Number.NaN), /^\d{4}-\d{2}-\d{2}$/);
});

// ---------------------------------------------------------------------------
// 9. 3.12 & 3.13 — Feed Deduplication, Diagnostics Validity & Native Safety
// ---------------------------------------------------------------------------

void test('3.12: retainDeskCache deduplicates regenerated GUIDs while preserving distinct generic-URL and meaningful-query stories', () => {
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

void test('3.12: perf-metrics separates unmeasured JS task from frame interval and records real diagnostic counters', () => {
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
