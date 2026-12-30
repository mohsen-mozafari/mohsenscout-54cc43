import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import test from 'node:test';
import vm from 'node:vm';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  type CachedArticleRecord,
  createArticleReader,
  readBoundedResponseText,
} from '../lib/scout/article-reader-core';
import { detectTopicDisambiguation } from '../lib/scout/brain-semantic-engine';
import {
  createChannelFetchJson,
  extractChannelHandle,
  extractChannelUsername,
} from '../lib/scout/channel-analysis';
import {
  buildSharedExactConstraintsText,
  COSYVOICE_META,
  detectNarrativeMode,
} from '../lib/scout/channel-blueprint';
import {
  clearCachedTranslations,
  optimizeDatabase,
  pruneCachedTranslations,
  pruneDeskSourcesNotIn,
  pruneMigrationQuarantine,
  quarantineLegacyPayload,
  readCachedTranslation,
  readDeskSnapshots,
  writeCachedArticle,
  writeCachedTranslation,
  writeDeskSnapshots,
} from '../lib/scout/db';
import { DB_SCHEMA_VERSION } from '../lib/scout/db-types';
import {
  validateAndImportCurationResponse,
  validateAndImportScriptAuditResponse,
} from '../lib/scout/external-research-import';
import { computeScriptContentHash } from '../lib/scout/external-research-package';
import {
  isPublicHttpUrl,
  parseFeed,
  parseFeedAsync,
  parseFeedDate,
  type Story,
} from '../lib/scout/feed';
import { retainDeskCache, storyCacheIdentityKey } from '../lib/scout/feed-cache';
import { WORKER_SOURCE_TEMPLATE } from '../lib/scout/feed-worker';
import { buildFourEngineSnapshot } from '../lib/scout/four-engine-research';
import { createKeyRevisionController } from '../lib/scout/key-revision';
import { parseLegacyFeedPayload } from '../lib/scout/migration-helpers';
import { feedText, TimeoutError } from '../lib/scout/network';
import { withHostThrottle } from '../lib/scout/news-store';
import { translateSingleOnline } from '../lib/scout/online-translate';
import { analyzeOpportunityVideos } from '../lib/scout/opportunity';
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
import {
  clearImageFailures,
  clearResolvedPhotos,
  dedupeGalleryUris,
  evictResolvedPhoto,
  imageProxyFallback,
  isImageRecentlyFailed,
  type LoadedPhoto,
  photoIdentityKey,
  pruneExpiredImageFailures,
  recordImageFailure,
  rememberResolvedPhoto,
  validateLoadedPhoto,
} from '../lib/scout/photo-quality';
import {
  initialPhotoViewerSaveState,
  photoViewerSaveReducer,
} from '../lib/scout/photo-viewer-state';
import { buildProjectPrompt, parsePhase1PackagingResponse } from '../lib/scout/project-prompt';
import {
  readBoundedRecoveryHtml,
  readBoundedTextResponse,
  trimIncompleteUtf8Tail,
} from '../lib/scout/recovery-html';
import { buildTopicSemanticProfile, scoreCandidateCoherence } from '../lib/scout/research-brain';
import { summarizeLocalJsonDraft } from '../lib/scout/research-brain-agent';
import { evaluateLocalCompletenessGate } from '../lib/scout/research-coordinator';
import { buildClaimEvidenceMatrix } from '../lib/scout/research-intelligence';
import { classifyScientificWebSource } from '../lib/scout/research-quality-helpers';
import type {
  EngineExecutionPlan,
  ExternalResearchSession,
  FourEngineResearchSnapshot,
} from '../lib/scout/research-types';
import {
  DAILY_YOUTUBE_QUOTA_LIMIT,
  DAILY_YOUTUBE_SEARCH_LIMIT,
  isSameSavedSearch,
  pacificDateKey,
  protectGlossaryTerms,
  restoreGlossaryTerms,
  savedSearchKey,
  todayKey,
} from '../lib/scout/research-utils';
import {
  areResolvedPhotosReady,
  ensureResolvedPhotosHydrated,
  flushResolvedPhotosNow,
  schedulePersistResolvedPhotos,
  subscribeResolvedPhotos,
} from '../lib/scout/resolved-photos';
import {
  createPhotoSaver,
  MAX_SAVED_PHOTO_HISTORY,
  type PhotoHistoryStorage,
  SAVED_PHOTOS_META_KEY,
} from '../lib/scout/save-photo-core';
import { SharedRequestPool } from '../lib/scout/shared-request-pool';
import { getScoutPalette } from '../lib/scout/theme';
import {
  createTranslationModeController,
  LEGACY_MODE_KEY,
  META_MODE_KEY,
  type TranslationModeStorage,
} from '../lib/scout/translation-mode';
import { tokenizeTitle } from '../lib/scout/vendor/openoutlier/ai';
import { parseDurationToSeconds } from '../lib/scout/vendor/openoutlier/scoring';
import { titleFormat } from '../lib/scout/vendor/openoutlier/similarity';
import { computeChannelSummary } from '../lib/scout/vendor/tubescope/lib/metrics';
import { winningTitleWords } from '../lib/scout/vendor/tubescope/lib/report-insights';
import {
  distributionBuckets,
  uploadsPerMonth,
} from '../lib/scout/vendor/tubescope/lib/report-metrics';
import { fetchAllVideoIds, fetchVideosByIds } from '../lib/scout/vendor/tubescope/lib/youtube-api';
import type { VideoRow } from '../lib/scout/vendor/tubescope/types';
import {
  createWebSavedStoriesStore,
  type KeyValueStorageAdapter,
  SAVED_QUARANTINE_KEY,
  SAVED_ROWS_KEY,
} from '../lib/scout/web-saved-stories';
import {
  clearVideoCache,
  defaultOptions,
  formatDuration,
  invalidKey,
  mapVideos,
  type Options,
  type QuotaBucketDelta,
  searchVideos,
  testKey,
  type Video,
} from '../lib/scout/youtube';
import {
  isAllowedYouTubeAuthNavigationUrl,
  isAllowedYouTubeAuthOrigin,
  isAllowedYouTubeAuthUrl,
  isAllowedYouTubeEmbedMessageUrl,
  parseYouTubeAuthMessage,
} from '../lib/scout/youtube-auth';

const failingFetch: typeof fetch = async () => {
  throw new TypeError('Network request failed');
};
const dummyFetch = async () => ({ items: [] });
const durationFetch = async () => ({
  items: [
    {
      id: 'd-day',
      snippet: { title: '24h Space Stream', publishedAt: '2026-12-01T00:00:00Z' },
      statistics: { viewCount: '100', likeCount: '10', commentCount: '1' },
      contentDetails: { duration: 'P1D' },
    },
    {
      id: 'd-two-days',
      snippet: { title: '48h Orbit Replay', publishedAt: '2026-12-02T00:00:00Z' },
      statistics: { viewCount: '200', likeCount: '20', commentCount: '2' },
      contentDetails: { duration: 'P2D' },
    },
    {
      id: 'd-invalid',
      snippet: { title: 'Bad Duration', publishedAt: '2026-12-03T00:00:00Z' },
      statistics: { viewCount: '50', likeCount: '5', commentCount: '0' },
      contentDetails: { duration: 'badP1D' },
    },
  ],
});

// --- Residual 1.0.4 ---
(() => {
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

    const [librarySrc, researchSrc, newsSrc, dbWebSrc, dbNativeSrc, dbTypesSrc] = await Promise.all(
      [
        readFile(new URL('../app/(tabs)/library.tsx', import.meta.url), 'utf8'),
        readFile(new URL('../lib/scout/research-store.ts', import.meta.url), 'utf8'),
        readFile(new URL('../lib/scout/news-store.ts', import.meta.url), 'utf8'),
        readFile(new URL('../lib/scout/db.ts', import.meta.url), 'utf8'),
        readFile(new URL('../lib/scout/db.native.ts', import.meta.url), 'utf8'),
        readFile(new URL('../lib/scout/db-types.ts', import.meta.url), 'utf8'),
      ],
    );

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
      assert.equal(
        allSrc.includes(sym),
        false,
        `Removed manual backup symbol still present: ${sym}`,
      );
    }

    // Normal persistence queues & corrupt-legacy preservation remain intact
    assert.ok(dbWebSrc.includes("const LIBRARY_PERSISTENCE_NAMESPACE = 'library:persistence'"));
    assert.ok(dbNativeSrc.includes('function enqueueLibraryWrite'));
    assert.ok(researchSrc.includes('CORRUPT_LEGACY_PRESERVATION_KEY'));
    assert.ok(researchSrc.includes(':corrupt_backup'));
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
    assert.ok(newsSrc.includes('Saved stories replace aborted: storage unreadable'));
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
    assert.notEqual(savedSearchKey('mars|relevance|any', optA), savedSearchKey('mars', optB));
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
      searchVideos(
        'timeout-query',
        defaultOptions,
        'test-key',
        undefined,
        undefined,
        Date.now(),
        onCharge,
      ),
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
    assert.match(
      formatRuntimePerformanceReport(),
      /Measured JS Task Duration \(max\): Not measured/,
    );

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
})();

// --- Release 1.0.6 ---
(() => {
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
    assert.ok(
      (await reader.getCachedArticle(story.id))?.paragraphs.some((p) =>
        p.includes('Article B fresh'),
      ),
    );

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
    assert.equal(persistedWrites.length, 1, 'Stale request A must NOT write to persistent cache');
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
          fail
            ? { ok: false, error: 'Transient read error' }
            : { ok: true, data: meta.get(k) ?? null },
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
    assert.equal(
      isAllowedYouTubeEmbedMessageUrl('https://m.youtube.com/watch?v=dQw4w9WgXcQ'),
      true,
    );
    assert.equal(
      isAllowedYouTubeEmbedMessageUrl('https://www.youtube.com/embed/dQw4w9WgXcQ'),
      true,
    );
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
})();

// --- Release 1.0.7 ---
(() => {
  void test('1.0.7 — feed-worker preserves XML/JSON category relevance and fallback date parsing', async () => {
    const src = await readFile(new URL('../lib/scout/feed-worker.ts', import.meta.url), 'utf8');
    assert.ok(
      src.includes('function extractXmlCategories('),
      'feed-worker must extract XML category and dc:subject terms for relevance filtering',
    );
    assert.ok(
      src.includes('function extractJsonCategories('),
      'feed-worker must extract JSON category/tag terms for relevance filtering',
    );
    assert.ok(
      src.includes('function firstValidDateMs('),
      'feed-worker must fall back to subsequent valid date tags when an earlier date tag is unparseable',
    );
    assert.ok(
      src.includes("YT_REL_RE.test(title + ' ' + summary + ' ' + body + ' ' + categories)"),
      'feed-worker relevance check must include extracted categories',
    );
  });

  void test('1.0.7 — ArticleReaderModal translates full paragraph list without 24-paragraph truncation', async () => {
    const src = await readFile(
      new URL('../components/scout/ArticleReaderModal.tsx', import.meta.url),
      'utf8',
    );
    assert.ok(
      !src.includes('paragraphs.slice(0, 24)'),
      'ArticleReaderModal must not truncate article paragraphs at 24 before translation',
    );
    assert.match(
      src,
      /translateArticleText\(\s*targetStoryId,\s*story\.title,\s*paragraphs(?:,\s*[^)]+)?,?\s*\)/,
      'ArticleReaderModal must pass the full paragraphs array to translateArticleText',
    );
  });

  void test('1.0.7 — StoryPhotoViewer checks saved state across displayed fallback and gallery candidates', async () => {
    const src = await readFile(
      new URL('../components/scout/StoryPhotoViewer.tsx', import.meta.url),
      'utf8',
    );
    assert.ok(
      src.includes('const activeUri = displayed?.uri ?? uri;'),
      'StoryPhotoViewer must track the actually displayed candidate URI',
    );
    assert.ok(
      src.includes('entry.candidates.some((cand) => isPhotoSaved(cand))'),
      'StoryPhotoViewer must recognize saved fallback candidates when reopening',
    );
    assert.ok(
      src.includes('const targetUri = displayed.uri;'),
      'StoryPhotoViewer must dispatch save state using the saved displayed URI',
    );
  });

  void test('1.0.7 — YouTube search supersedes older in-flight search before awaiting getKey()', async () => {
    const src = await readFile(
      new URL('../app/(tabs)/youtube-search.tsx', import.meta.url),
      'utf8',
    );
    const cancelIdx = src.indexOf('requestCtrlRef.current.cancelAll()');
    const getKeyIdx = src.indexOf('await getKey()');
    assert.ok(
      cancelIdx > 0 && getKeyIdx > 0,
      'youtube-search must cancel active requests and await getKey',
    );
    assert.ok(
      cancelIdx < getKeyIdx,
      'youtube-search must cancel older in-flight requests before awaiting getKey()',
    );
    assert.ok(
      src.includes('runSeqRef.current !== myRunSeq ||'),
      'youtube-search must guard result and error commits with runSeqRef',
    );
  });

  void test('1.0.7 — YouTubeEmbed queues pre-ready native commands and reports web playback state', async () => {
    const nativeSrc = await readFile(
      new URL('../components/scout/YouTubeEmbed.tsx', import.meta.url),
      'utf8',
    );
    assert.ok(
      nativeSrc.includes('pendingCommandsRef = useRef<PlayerCommand[]>([])'),
      'Native YouTubeEmbed must queue multiple pre-ready commands instead of overwriting a single slot',
    );

    const webSrc = await readFile(
      new URL('../components/scout/YouTubeEmbed.web.tsx', import.meta.url),
      'utf8',
    );
    assert.ok(
      webSrc.includes('enablejsapi=1'),
      'Web YouTubeEmbed must enable the YouTube IFrame JS API',
    );
    assert.ok(
      webSrc.includes("msg.event === 'infoDelivery'"),
      'Web YouTubeEmbed must handle infoDelivery messages for currentTime, duration, and playerState',
    );
    assert.ok(
      webSrc.includes('callbacksRef.current.onTimeUpdate?.(info.currentTime)'),
      'Web YouTubeEmbed must forward playback time updates to onTimeUpdate',
    );
  });

  void test('1.0.7 — Native SQLite serializes all write transactions and quarantines corrupt feed rows', async () => {
    const dbSrc = await readFile(new URL('../lib/scout/db.native.ts', import.meta.url), 'utf8');
    assert.ok(
      dbSrc.includes("'malformed_feed_story_json'"),
      'readDeskSnapshotsStrict must quarantine malformed feed_stories rows into migration_quarantine',
    );
    assert.ok(
      dbSrc.includes('export async function writeDeskSnapshots') &&
        dbSrc.includes('await enqueueLibraryWrite(async () => {'),
      'writeDeskSnapshots and feed write transactions must serialize through the DB write queue',
    );

    const storeSrc = await readFile(new URL('../lib/scout/news-store.ts', import.meta.url), 'utf8');
    assert.ok(
      !storeSrc.includes('malformedRows.slice(0, 50)'),
      'useSaved.load must preserve all malformed saved rows rather than truncating at 50',
    );
    assert.ok(
      storeSrc.includes('Aborting load to prevent data loss.'),
      'useSaved.load must refuse to mark ready if quarantine preservation fails',
    );
  });

  void test('1.0.7 — parseFeed JSON fallback date parsing skips invalid earlier fields', () => {
    const payload = JSON.stringify({
      items: [
        {
          title: 'JWST deep field observation confirms distant galaxy',
          url: 'https://example.org/jwst-galaxy',
          summary: 'Webb telescope reveals early universe structures.',
          date_published: 'not-a-date',
          date_modified: '2026-05-01T12:30:00Z',
        },
      ],
    });
    const stories = parseFeed(payload, {
      name: 'ESA Webb',
      site: 'https://example.org',
      feed: 'https://example.org/feed.json',
      official: true,
    });
    assert.equal(stories.length, 1);
    assert.equal(stories[0].date, Date.parse('2026-05-01T12:30:00Z'));
  });

  void test('1.0.7 — SQLite cache/meta/crash writes and web clearDeskSnapshots are serialized', async () => {
    const nativeDbSrc = await readFile(
      new URL('../lib/scout/db.native.ts', import.meta.url),
      'utf8',
    );
    for (const fnName of [
      'export function writeCachedArticle(',
      'export function writeCachedTranslation(',
      'export function setMetaValueStrict(',
      'export async function optimizeDatabase(',
      'export async function appendCrashLog(',
      'export async function clearCrashLogs(',
    ]) {
      const start = nativeDbSrc.indexOf(fnName);
      assert.ok(start >= 0, `${fnName} must exist in db.native.ts`);
      const slice = nativeDbSrc.slice(start, start + 350);
      assert.ok(
        slice.includes('enqueueLibraryWrite('),
        `${fnName} must serialize through enqueueLibraryWrite`,
      );
    }

    const webDbSrc = await readFile(new URL('../lib/scout/db.ts', import.meta.url), 'utf8');
    const clearIdx = webDbSrc.indexOf('export function clearDeskSnapshots(');
    assert.ok(clearIdx >= 0, 'clearDeskSnapshots must exist in db.ts');
    const clearSlice = webDbSrc.slice(clearIdx, clearIdx + 300);
    assert.ok(
      clearSlice.includes("enqueueWrite(FEED_ROWS_KEY('space')") &&
        clearSlice.includes("enqueueWrite(FEED_ROWS_KEY('youtube')"),
      'clearDeskSnapshots must serialize against both space and youtube feed write queues',
    );
  });

  void test('1.0.7 — Repeated feed failures persist metadata, FA copy respects readMode, cinema is HTTPS-only, web supports setFitMode', async () => {
    const newsStoreSrc = await readFile(
      new URL('../lib/scout/news-store.ts', import.meta.url),
      'utf8',
    );
    assert.ok(
      !newsStoreSrc.includes(
        'if (prev?.problem !== classified.problem) {\n            changedSources.add(src.name);',
      ),
      'news-store must persist repeated failure metadata even when the problem message is unchanged',
    );

    const readerSrc = await readFile(
      new URL('../components/scout/ArticleReaderModal.tsx', import.meta.url),
      'utf8',
    );
    assert.ok(
      readerSrc.includes("const copyEn = readMode === 'en' || readMode === 'both';") &&
        readerSrc.includes('if (!copyEn && copyFa && fa) return fa;'),
      'ArticleReaderModal handleCopyAll must respect FA-only mode',
    );

    const ytNativeSrc = await readFile(
      new URL('../components/scout/YouTubeEmbed.tsx', import.meta.url),
      'utf8',
    );
    const navIdx = ytNativeSrc.indexOf('function isAllowedCinemaNavigation(');
    assert.ok(navIdx >= 0, 'isAllowedCinemaNavigation must exist');
    const navSlice = ytNativeSrc.slice(navIdx, navIdx + 1200);
    assert.ok(
      !navSlice.includes('/^https?:\\/\\//i'),
      'isAllowedCinemaNavigation must not allow plain HTTP for top-frame navigation',
    );

    const ytWebSrc = await readFile(
      new URL('../components/scout/YouTubeEmbed.web.tsx', import.meta.url),
      'utf8',
    );
    assert.ok(
      ytWebSrc.includes("command?.type === 'setFitMode'") &&
        ytWebSrc.includes("overflow: 'hidden'"),
      'Web YouTubeEmbed must handle setFitMode and clip cover scaling cleanly',
    );
  });
})();

// --- Release 1.0.8 ---
(() => {
  const sampleStory: Story = {
    id: 'https://example.com/mission-update',
    title: 'Mission Update',
    summary: 'Summary text for the mission update.',
    body: 'Body text for the mission update.',
    date: Date.now(),
    source: 'NASA',
    official: true,
    url: 'https://example.com/mission-update',
    publisher: 'NASA',
  };

  void test('1.0.8 — article-reader-core propagates persistence failures when requirePersist is true and supports clearMemoryCache', async () => {
    let writeAttempts = 0;
    let shouldFailWrite = true;
    const reader = createArticleReader({
      readCachedArticle: async () => null,
      writeCachedArticle: async () => {
        writeAttempts += 1;
        if (shouldFailWrite) throw new Error('disk full');
      },
      fetchArticleHtml: async () =>
        '<html><body><article><p>First extracted paragraph with enough length to pass readability checks cleanly.</p><p>Second extracted paragraph confirming real body text extraction works reliably.</p></article></body></html>',
    });

    await assert.rejects(
      () => reader.fetchFullArticle(sampleStory, { forceRefresh: true, requirePersist: true }),
      /disk full/,
    );
    assert.equal(writeAttempts, 1);
    assert.equal(reader.getMemoryCachedArticle(sampleStory.id), undefined);

    shouldFailWrite = false;
    const ok = await reader.fetchFullArticle(sampleStory, {
      forceRefresh: true,
      requirePersist: true,
    });
    assert.ok(ok.paragraphs.length >= 2);
    assert.ok(reader.getMemoryCachedArticle(sampleStory.id));

    reader.clearMemoryCache();
    assert.equal(reader.getMemoryCachedArticle(sampleStory.id), undefined);
  });

  void test('1.0.8 — save-photo-core caps in-memory saved history to MAX_SAVED_PHOTO_HISTORY', async () => {
    let persistedPayload = '[]';
    const saver = createPhotoSaver({
      storage: {
        getMetaStrict: async () => ({ ok: true, data: persistedPayload }),
        setMetaStrict: async (_key, value) => {
          persistedPayload = value;
        },
      },
      saveOriginal: async () => undefined,
    });

    const total = MAX_SAVED_PHOTO_HISTORY + 15;
    for (let i = 0; i < total; i += 1) {
      await saver.savePhoto(
        { uri: `https://images.example.com/photo-${i}.jpg`, width: 1200, height: 800 },
        () => undefined,
      );
    }

    assert.equal(
      saver.isPhotoSaved('https://images.example.com/photo-0.jpg'),
      false,
      'oldest entries beyond MAX_SAVED_PHOTO_HISTORY must be evicted from memory',
    );
    assert.equal(
      saver.isPhotoSaved(`https://images.example.com/photo-${total - 1}.jpg`),
      true,
      'newest saved entry must remain in memory',
    );
  });

  void test('1.0.8 — YouTube API client records uncertain quota on generic non-aborted network errors', async () => {
    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = failingFetch;

      const keyCharges: QuotaBucketDelta[] = [];
      await assert.rejects(() =>
        testKey('AIzaSyTestKey123456789012345678901234', undefined, (_u, buckets) => {
          keyCharges.push(buckets);
        }),
      );
      assert.deepEqual(keyCharges, [{ uncertainRequests: 1, uncertainGeneralRequests: 1 }]);

      const searchCharges: QuotaBucketDelta[] = [];
      await assert.rejects(() =>
        searchVideos(
          'james webb',
          defaultOptions,
          'AIzaSyTestKey123456789012345678901234',
          undefined,
          undefined,
          Date.now(),
          (_u, buckets) => {
            searchCharges.push(buckets);
          },
        ),
      );
      assert.deepEqual(searchCharges, [{ uncertainRequests: 1, uncertainSearchCalls: 1 }]);

      // Aborted calls must not record uncertain quota.
      const ctrl = new AbortController();
      ctrl.abort();
      const abortedCharges: QuotaBucketDelta[] = [];
      await assert.rejects(() =>
        testKey('AIzaSyTestKey123456789012345678901234', ctrl.signal, (_u, buckets) => {
          abortedCharges.push(buckets);
        }),
      );
      assert.equal(abortedCharges.length, 0);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  void test('1.0.8 — structural regressions: ArticleReaderModal, YouTube Search, VideoPlayerModal, Web Embed, Library, NewsStore, Network, Translation, Kotlin parser', async () => {
    const [
      articleModal,
      ytSearch,
      playerModal,
      webEmbed,
      library,
      newsStore,
      network,
      translation,
      kotlinParser,
      checkFeeds,
    ] = await Promise.all([
      readFile(new URL('../components/scout/ArticleReaderModal.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../app/(tabs)/youtube-search.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/VideoPlayerModal.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/YouTubeEmbed.web.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../app/tools-settings.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../lib/scout/news-store.ts', import.meta.url), 'utf8'),
      readFile(new URL('../lib/scout/network.ts', import.meta.url), 'utf8'),
      readFile(new URL('../lib/scout/translation.ts', import.meta.url), 'utf8'),
      readFile(
        new URL(
          '../modules/scout-translation/android/src/main/java/me/bilt/scout/translation/ScoutFeedParserCore.kt',
          import.meta.url,
        ),
        'utf8',
      ),
      readFile(new URL('../scripts/check-feeds.mjs', import.meta.url), 'utf8'),
    ]);

    assert.ok(articleModal.includes("setReadMode('en')"), 'Refetch must reset readMode to English');
    assert.ok(
      articleModal.includes('setTranslating(false)'),
      'Refetch must reset translating state',
    );

    assert.ok(
      ytSearch.includes('mountedRef'),
      'YouTube Search must track mounted state across async getKey',
    );
    assert.ok(
      ytSearch.includes('loadingMoreRef'),
      'YouTube Search must synchronously guard duplicate pagination',
    );

    assert.ok(
      playerModal.includes('reloadPlayer(isPlayingRef.current || signInPrompt)'),
      'VideoPlayerModal must preserve paused playback state when closing auth modal',
    );

    assert.ok(
      webEmbed.includes("msg.event === 'onError'"),
      'Web YouTubeEmbed must forward iframe onError events',
    );
    assert.ok(
      library.includes('pruneCachedArticles('),
      'Library clearCache must also clear unprotected cached articles',
    );
    assert.ok(
      library.includes('clearMemoryArticleCache()'),
      'Library clearCache must clear memory article cache',
    );

    assert.ok(
      newsStore.includes('waitForPromiseOrAbort'),
      'withHostThrottle must be cancellation-aware',
    );
    assert.ok(
      newsStore.includes('getSourceWriteRevision'),
      'news-store must guard concurrent desk refresh vs refreshSource',
    );
    assert.ok(
      newsStore.includes('storySchema.safeParse'),
      'news-store must validate hydrated stories with storySchema',
    );

    assert.ok(
      network.includes('GOOGLE_OR_YOUTUBE_HOSTS'),
      'network.ts must use exact/subdomain hostname matching for Google/YouTube',
    );
    assert.ok(
      translation.includes('glossarySignatureFor(glossary)'),
      'translation.ts must compute fingerprint inside queued execution',
    );

    assert.ok(
      kotlinParser.includes('sdf.isLenient = false'),
      'Kotlin parser must use strict SimpleDateFormat parsing',
    );
    assert.ok(
      kotlinParser.includes(
        'extractLooseTags(block, listOf("category", "atom:category", "dc:subject"))',
      ),
      'Kotlin loose XML parser must check category tags for relevance',
    );
    assert.ok(
      kotlinParser.includes('extractLooseCategoryTerms(block)'),
      'Kotlin loose XML parser must also check Atom category term/label attributes',
    );

    assert.ok(
      checkFeeds.includes('isGoogleOrYouTubeUrl(url)'),
      'check-feeds.mjs must scope SOCS cookie to Google/YouTube hosts',
    );
  });

  void test('1.0.8 — article-reader-core preserves legacy cache entry when durable migration write fails', async () => {
    let legacyRemoved = false;
    const legacyPayload = JSON.stringify({
      title: 'Legacy Story',
      url: sampleStory.url,
      paragraphs: ['Paragraph one from legacy storage.', 'Paragraph two from legacy storage.'],
      fetchedAt: Date.now() - 10_000,
    });

    const reader = createArticleReader({
      readCachedArticle: async () => null,
      readLegacyArticle: async () => legacyPayload,
      writeCachedArticle: async () => {
        throw new Error('SQLITE_FULL');
      },
      removeLegacyArticle: async () => {
        legacyRemoved = true;
      },
      fetchArticleHtml: async () => '',
    });

    const cached = await reader.getCachedArticle(sampleStory.id);
    assert.ok(cached);
    assert.equal(cached.title, 'Legacy Story');
    assert.equal(
      legacyRemoved,
      false,
      'legacy entry must NOT be deleted when durable migration write fails',
    );
  });

  void test('1.0.8 — second-pass structural regressions: dateAnchor, modeIntent, articleUrl, DiagnosticsCard, bounded Kotlin queue, srcset, glossary JSON signature, SQLite read fence', async () => {
    const [
      articleModal,
      ytSearch,
      diagnostics,
      newsStore,
      imageRecovery,
      translation,
      feedWorker,
      dbNative,
      kotlinModule,
      pkgJson,
    ] = await Promise.all([
      readFile(new URL('../components/scout/ArticleReaderModal.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../app/(tabs)/youtube-search.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/library/DiagnosticsCard.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../lib/scout/news-store.ts', import.meta.url), 'utf8'),
      readFile(new URL('../lib/scout/image-recovery.ts', import.meta.url), 'utf8'),
      readFile(new URL('../lib/scout/translation.ts', import.meta.url), 'utf8'),
      readFile(new URL('../lib/scout/feed-worker.ts', import.meta.url), 'utf8'),
      readFile(new URL('../lib/scout/db.native.ts', import.meta.url), 'utf8'),
      readFile(
        new URL(
          '../modules/scout-translation/android/src/main/java/me/bilt/scout/translation/ScoutFeedParserModule.kt',
          import.meta.url,
        ),
        'utf8',
      ),
      readFile(new URL('../package.json', import.meta.url), 'utf8'),
    ]);

    assert.ok(
      articleModal.includes('modeIntentRef'),
      'ArticleReaderModal must respect newer EN mode selection while translation is in flight',
    );
    assert.ok(
      articleModal.includes('articleUrl={story.url}'),
      'ArticleReaderModal hero image must pass articleUrl for OG-image recovery',
    );
    assert.ok(
      ytSearch.includes('activeDateAnchorRef'),
      'YouTube Search pagination must reuse page-1 dateAnchor',
    );
    assert.ok(
      diagnostics.includes('mountedRef'),
      'DiagnosticsCard must guard async state updates against unmount',
    );
    assert.ok(
      newsStore.includes('expectedSourceRevisions'),
      'scheduleIncrementalDeskPersist must check per-source write revisions',
    );
    assert.ok(
      imageRecovery.includes('decodeHTML('),
      'image-recovery must HTML-decode OG/Twitter image URLs',
    );
    assert.ok(
      imageRecovery.includes('recoveryGeneration'),
      'image-recovery must prevent stale non-forced fetches from overwriting newer forceRefresh cache',
    );
    assert.ok(
      translation.includes('JSON.stringify(glossary.map'),
      'translation glossary signature must avoid delimiter collisions',
    );
    assert.ok(
      feedWorker.includes('addFromSrcset'),
      'Web Worker feed parser must extract srcset/data-srcset candidates',
    );
    assert.ok(
      dbNative.includes('enqueueLibraryWrite(async () => {'),
      'readDeskSnapshotsStrict must serialize with the SQLite write fence',
    );
    assert.ok(
      kotlinModule.includes('ArrayBlockingQueue(24)'),
      'ScoutFeedParserModule must use a bounded work queue',
    );
    assert.ok(
      pkgJson.includes('tests/scout-regressions.test.ts'),
      'package.json test script must include tests/scout-regressions.test.ts',
    );
  });

  void test('1.0.8 — photoIdentityKey preserves parent path and restoreGlossaryTerms preserves replacement metacharacters', () => {
    const a = 'https://example.com/story-a/photo.jpg';
    const b = 'https://example.com/story-b/photo.jpg';
    const aThumb = 'https://example.com/story-a/photo-800x600.jpg';

    assert.notEqual(
      photoIdentityKey(a),
      photoIdentityKey(b),
      'distinct images sharing a filename under different directories must not collide',
    );
    assert.equal(
      photoIdentityKey(a),
      photoIdentityKey(aThumb),
      'resize variants in the same directory must still normalize to the same identity',
    );
    assert.deepEqual(dedupeGalleryUris(a, [b, aThumb]), [a, b]);

    const restored = restoreGlossaryTerms(
      ['Launch __GLOSSARY_0__ now'],
      [{ token: '__GLOSSARY_0__', target: 'Price $& and $1' }],
    );
    assert.deepEqual(restored, ['Launch Price $& and $1 now']);
  });

  void test('1.0.8 — third-pass structural regressions: workingChanged, recovery globalGeneration, YouTube post-search abort, DB pruning serialization, native pre-queue size check', async () => {
    const [newsStore, imageRecovery, youtube, dbWeb, ytSearch, kotlinModule] = await Promise.all([
      readFile(new URL('../lib/scout/news-store.ts', import.meta.url), 'utf8'),
      readFile(new URL('../lib/scout/image-recovery.ts', import.meta.url), 'utf8'),
      readFile(new URL('../lib/scout/youtube.ts', import.meta.url), 'utf8'),
      readFile(new URL('../lib/scout/db.ts', import.meta.url), 'utf8'),
      readFile(new URL('../app/(tabs)/youtube-search.tsx', import.meta.url), 'utf8'),
      readFile(
        new URL(
          '../modules/scout-translation/android/src/main/java/me/bilt/scout/translation/ScoutFeedParserModule.kt',
          import.meta.url,
        ),
        'utf8',
      ),
    ]);

    assert.ok(
      newsStore.includes('workingChanged[desk]?.add(sourceName)'),
      'refreshSource must record changed sources during an active desk refresh',
    );
    assert.ok(
      imageRecovery.includes('globalGeneration += 1'),
      'clearRecoveryCache() must advance globalGeneration to invalidate in-flight requests',
    );
    assert.match(
      youtube,
      /if \(signal\?\.aborted\) throw (?:makeAbortError\(\)|new Error\('Aborted'\));\s+const hits/,
      'searchVideos must abort before returning/caching un-enriched results',
    );
    assert.ok(
      dbWeb.includes('enqueueWrite(CRASH_LOGS_KEY, () => AsyncStorage.removeItem(CRASH_LOGS_KEY))'),
      'clearCrashLogs must serialize with appendCrashLog',
    );
    assert.ok(
      ytSearch.includes('options.count !== defaultOptions.count'),
      'activeFilterCount must include results count changes',
    );
    assert.ok(
      kotlinModule.includes('raw.length > ScoutFeedParserCore.MAX_RAW_LENGTH'),
      'ScoutFeedParserModule must reject oversized feeds before queuing',
    );
  });

  void test('1.0.8 — fourth-pass functional regressions: impossible calendar dates and Unicode glossary matching', () => {
    // Impossible calendar dates must be rejected rather than silently rolling over.
    assert.equal(parseFeedDate('2026-02-31'), null);
    assert.equal(parseFeedDate('2026-04-31 12:00:00Z'), null);
    assert.equal(parseFeedDate('2026-13-01'), null);
    assert.ok(parseFeedDate('2024-02-29') !== null, 'valid leap day must still parse');
    assert.equal(parseFeedDate('2025-02-29'), null, 'non-leap Feb 29 must be rejected');

    // Non-Latin (Persian) and punctuation-bounded glossary terms must match and restore cleanly.
    const protectedRes = protectGlossaryTerms(
      ['پرتاب موشک فضایی با C++ انجام شد و James Webb در مدار است.'],
      [
        { id: 'g1', source: 'موشک فضایی', target: 'فضاپیما' },
        { id: 'g2', source: 'C++', target: 'سی‌پلاس‌پلاس' },
        { id: 'g3', source: 'James Webb', target: 'جیمز وب' },
      ],
    );
    assert.equal(protectedRes.tokens.length, 3);
    const restored = restoreGlossaryTerms(protectedRes.parts, protectedRes.tokens);
    assert.deepEqual(restored, ['پرتاب فضاپیما با سی‌پلاس‌پلاس انجام شد و جیمز وب در مدار است.']);
  });

  void test('1.0.8 — fourth-pass structural regressions: partial legacy backfill, same-ms prune guard, ArticleReaderModal unmount guard, Worker URL fallback, duplicate test removal', async () => {
    const [researchStore, dbWeb, articleModal, feedWorker, scoutTest] = await Promise.all([
      readFile(new URL('../lib/scout/research-store.ts', import.meta.url), 'utf8'),
      readFile(new URL('../lib/scout/db.ts', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/ArticleReaderModal.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../lib/scout/feed-worker.ts', import.meta.url), 'utf8'),
      readFile(new URL('./scout.test.ts', import.meta.url), 'utf8'),
    ]);

    assert.ok(
      researchStore.includes('const missingSections = ALL_SECTIONS.filter'),
      'research-store must backfill missing sections from preserved legacy blob',
    );
    assert.ok(
      dbWeb.includes('candidate.raw !== null && currentRaw !== candidate.raw'),
      'web db pruning must guard against same-millisecond concurrent refresh',
    );
    assert.ok(
      articleModal.includes('if (!mountedRef.current) return;'),
      'ArticleReaderModal must guard async clipboard completion against unmount',
    );
    assert.ok(
      feedWorker.includes('const urlCandidates = ['),
      'Web Worker XML parser must iterate URL candidates before dropping an item',
    );
    assert.ok(
      !scoutTest.includes("import './residual-1.0.4.test'"),
      'tests/scout.test.ts must not duplicate residual-1.0.4.test registration',
    );
  });

  void test('1.0.8 — fifth-pass regressions: glossary token collision, native test policy names, DB read fencing, migration generation guard, photo viewer candidate guard, worker rel/srcset parity', async () => {
    // Literal XGLOSS0X in source text must not be corrupted during glossary protection/restoration.
    const collisionInput = ['Literal XGLOSS0X stays intact while Starship launches.'];
    const protectedCollision = protectGlossaryTerms(collisionInput, [
      { id: 'g-col', source: 'Starship', target: 'استارشیپ' },
    ]);
    assert.equal(protectedCollision.tokens.length, 1);
    assert.notEqual(protectedCollision.tokens[0]?.token, 'XGLOSS0X');
    assert.deepEqual(restoreGlossaryTerms(protectedCollision.parts, protectedCollision.tokens), [
      'Literal XGLOSS0X stays intact while استارشیپ launches.',
    ]);

    const [repairTest, dbNative, newsStore, photoViewer, feedWorker, youtubeTs] = await Promise.all(
      [
        readFile(
          new URL(
            '../modules/scout-translation/android/src/test/java/me/bilt/scout/translation/ScoutModelRepairPolicyTest.kt',
            import.meta.url,
          ),
          'utf8',
        ),
        readFile(new URL('../lib/scout/db.native.ts', import.meta.url), 'utf8'),
        readFile(new URL('../lib/scout/news-store.ts', import.meta.url), 'utf8'),
        readFile(new URL('../components/scout/StoryPhotoViewer.tsx', import.meta.url), 'utf8'),
        readFile(new URL('../lib/scout/feed-worker.ts', import.meta.url), 'utf8'),
        readFile(new URL('../lib/scout/youtube.ts', import.meta.url), 'utf8'),
      ],
    );

    assert.ok(
      repairTest.includes('import org.junit.Assert.assertNotEquals') &&
        repairTest.includes('RepairAction.DownloadFresh') &&
        repairTest.includes('RepairAction.KeepInstalled') &&
        !repairTest.includes('RepairAction.FreshDownload') &&
        !repairTest.includes('RepairAction.AlreadyHealthy'),
      'ScoutModelRepairPolicyTest must compile against actual RepairAction names and import assertNotEquals',
    );
    assert.ok(
      dbNative.includes('readSavedStoriesStrict') &&
        dbNative.includes('readAllResearchSectionsStrict') &&
        dbNative.indexOf('enqueueLibraryWrite', dbNative.indexOf('readSavedStoriesStrict')) > 0 &&
        dbNative.indexOf('enqueueLibraryWrite', dbNative.indexOf('readAllResearchSectionsStrict')) >
          0,
      'native SQLite saved-stories and research-section reads must serialize through enqueueLibraryWrite',
    );
    assert.ok(
      newsStore.includes('const migrationGen = cacheGeneration;'),
      'legacy cache migration write must guard against interleaved clear() via cacheGeneration',
    );
    assert.ok(
      photoViewer.includes('const activeCandidateRef = useRef('),
      'StoryPhotoViewer must ignore stale image onLoad/onError callbacks from prior candidates',
    );
    assert.ok(
      feedWorker.includes('function addFromSrcset(') &&
        feedWorker.includes('self|enclosure|replies|hub'),
      'Web Worker parser must retain all srcset candidates and skip non-article link relations',
    );
    assert.ok(
      youtubeTs.indexOf('if (signal?.aborted)') <
        youtubeTs.indexOf('const cached = cache.get(cacheId)'),
      'searchVideos must honor an already-aborted signal before returning cached pages',
    );
  });

  void test('1.0.8 — sixth-pass regressions: dual srcset extraction, NewsStoryImage activeUri guard, NotesHub unmount guard, Android SDK fallback', async () => {
    const [feedWorker, storyImg, notesHub, releaseWorkflow] = await Promise.all([
      readFile(new URL('../lib/scout/feed-worker.ts', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/NewsStoryImage.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/library/NotesHub.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../.github/workflows/checks.yml', import.meta.url), 'utf8'),
    ]);

    assert.ok(
      feedWorker.includes("if (attrs['data-srcset'])") && feedWorker.includes('if (attrs.srcset)'),
      'Web Worker must extract both data-srcset and srcset independently',
    );
    assert.ok(
      storyImg.includes('activeUriRef') &&
        storyImg.includes('capturedUri !== activeUriRef.current'),
      'NewsStoryImage must ignore stale onLoad/onError callbacks from prior candidates',
    );
    assert.ok(
      notesHub.includes('if (!mountedRef.current) return;'),
      'NotesHub must guard async clipboard completion against unmount',
    );
    assert.ok(
      releaseWorkflow.includes('sdkmanager --channel=3') &&
        releaseWorkflow.includes('android sdk install --canary'),
      'The consolidated Android release workflow must support both the android CLI and sdkmanager fallback',
    );
  });

  void test('1.0.8 — seventh-pass functional regressions: online-translate HTTP 5xx retry, loose XML self-closing tags, Atom category, and Web Worker VM execution', async () => {
    // 1. online-translate retries HTTP 503 rather than failing on res.json() HTML parse error
    const originalFetch = globalThis.fetch;
    let gtxAttempts = 0;
    try {
      globalThis.fetch = async () => {
        gtxAttempts += 1;
        if (gtxAttempts === 1) {
          return new Response('<html>Service Unavailable</html>', {
            status: 503,
            headers: { 'Content-Type': 'text/html' },
          });
        }
        return new Response(JSON.stringify([[['خبر فضایی', 'Space news']]]), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      };

      const translated = await translateSingleOnline('Space news');
      assert.equal(translated, 'خبر فضایی');
      assert.equal(
        gtxAttempts,
        2,
        'googleGtxTranslate must throw HttpError(503) so withBoundedRetry retries',
      );
    } finally {
      globalThis.fetch = originalFetch;
    }

    // 2. feed.ts parses loose XML with self-closing <link/> before <link>text</link> & atom:category relevance
    const ytSource = {
      name: 'Creator Feed',
      site: 'https://example.com',
      urls: ['https://example.com/feed.xml'],
      desk: 'youtube' as const,
      official: false,
      relevance: true,
    };
    const malformedLooseXml = `
    <rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
      <channel>
        <item>
          <title>Creator Studio <unclosed</title>
          <link rel="enclosure" href="https://example.com/cover.jpg" />
          <link>https://example.com/articles/creator-studio</link>
          <atom:category term="YouTube" />
          <pubDate>Thu, 03 Dec 2026 10:00:00 EST</pubDate>
          <description>Studio workflow breakdown.</description>
        </item>
      </channel>
    </rss>
  `;
    const looseStories = parseFeed(malformedLooseXml, ytSource);
    assert.equal(looseStories.length, 1);
    assert.equal(looseStories[0]?.url, 'https://example.com/articles/creator-studio');
    assert.ok(looseStories[0]?.date !== null);

    // 3. feed-worker.ts WORKER_SOURCE evaluates in VM without syntax errors and handles self-closing tags + EST dates + control chars
    const posted: Array<{ ok?: boolean; stories?: Array<{ url?: string; date?: number | null }> }> =
      [];
    const selfMock: {
      onmessage: ((ev: { data: unknown }) => Promise<void>) | null;
      postMessage: (msg: {
        ok?: boolean;
        stories?: Array<{ url?: string; date?: number | null }>;
      }) => void;
    } = {
      onmessage: null,
      postMessage: (msg) => {
        posted.push(msg);
      },
    };
    const sandbox = {
      self: selfMock,
      URL,
      Set,
      Map,
      Array,
      Object,
      String,
      Number,
      Math,
      Date,
      RegExp,
      Error,
      Promise,
      JSON,
      setTimeout,
      clearTimeout,
    };
    vm.runInNewContext(WORKER_SOURCE_TEMPLATE, sandbox);
    assert.equal(typeof selfMock.onmessage, 'function');

    const workerXml =
      '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><item>' +
      '<title>Creator Update\u0007</title>' +
      '<link rel="enclosure" href="https://example.com/media.mp3" />' +
      '<link>https://example.com/articles/worker-test</link>' +
      '<atom:category term="youtube" />' +
      '<pubDate>Thu, 03 Dec 2026 10:00:00 EST</pubDate>' +
      '<description>Video upload schedule\u0008 notes.</description>' +
      '</item></channel></rss>';

    await selfMock.onmessage?.({
      data: {
        type: 'parse',
        id: 42,
        raw: workerXml,
        source: { name: ytSource.name, site: ytSource.site, official: false, relevance: true },
        maxEntries: 50,
      },
    });
    assert.equal(posted.length, 1);
    assert.equal(posted[0]?.ok, true);
    const workerStories = posted[0]?.stories;
    assert.ok(Array.isArray(workerStories));
    assert.equal(workerStories.length, 1);
    assert.equal(workerStories[0]?.url, 'https://example.com/articles/worker-test');
    assert.equal(workerStories[0]?.date, Date.UTC(2026, 11, 3, 15, 0, 0));
  });

  void test('1.0.8 — seventh-pass structural regressions: keyed recycling wrappers, async search hydration, monotonic player keys, unmount & legacy corruption guards', async () => {
    const [
      videoCard,
      newsCard,
      articleModal,
      annotationEditor,
      playerModal,
      ytSearch,
      library,
      newsStore,
      projectPicker,
      webEmbed,
      installPrompt,
      storyImg,
    ] = await Promise.all([
      readFile(new URL('../components/scout/VideoCard.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/NewsCard.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/ArticleReaderModal.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/AnnotationEditor.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/VideoPlayerModal.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../app/(tabs)/youtube-search.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../app/(tabs)/library.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../lib/scout/news-store.ts', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/ProjectPickerModal.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/YouTubeEmbed.web.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/InstallPrompt.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/NewsStoryImage.tsx', import.meta.url), 'utf8'),
    ]);

    assert.ok(
      videoCard.includes('<VideoCardInner') && videoCard.includes('key={video.id}'),
      'VideoCard must reset state per recycled cell via key',
    );
    assert.ok(
      newsCard.includes('<NewsCardInner key={props.story.id}'),
      'NewsCard must reset state per recycled cell via key',
    );
    assert.ok(
      articleModal.includes('<ArticleReaderModalInner key={story.id}'),
      'ArticleReaderModal must key inner view by story.id',
    );
    assert.ok(
      annotationEditor.includes('committingRef'),
      'AnnotationEditor must guard against double commit from blur + submit',
    );
    assert.ok(
      playerModal.includes('fitModeRef') && playerModal.includes('nextCmdKey'),
      'VideoPlayerModal must use monotonic keys and restore fitMode',
    );
    assert.ok(
      ytSearch.includes('const hydratedOptions = { ...defaultOptions, ...lastSearch.options }'),
      'YouTube Search async hydration must populate pagination refs',
    );
    assert.ok(
      library.includes('copiedProjectTimerRef') && library.includes('mountedRef.current'),
      'Library must clean up timers and guard async state updates',
    );
    assert.ok(
      newsStore.includes('Legacy feed migration skipped'),
      'news-store must isolate corrupt legacy cache blobs',
    );
    assert.ok(
      projectPicker.includes("setNewName('')"),
      'ProjectPickerModal must clear draft project name on close',
    );
    assert.ok(
      webEmbed.includes('signalReadyOnce'),
      'Web YouTubeEmbed must handle handshake and state-change readiness safely',
    );
    assert.ok(
      installPrompt.includes('window.self !== window.top') && installPrompt.includes('try {'),
      'InstallPrompt must safely check iframe ancestry',
    );
    assert.ok(
      /useEffect\(\(\)\s*=>\s*\{[\s\S]*?ensureResolvedPhotosHydrated\(\);[\s\S]*?\},\s*\[/.test(
        storyImg,
      ),
      'NewsStoryImage must trigger hydration inside useEffect instead of render',
    );
  });

  void test('1.0.8 — eighth-pass final audit regressions: Kotlin loose link/self-closing/category parity, serialized getMetaValueStrict, translation generation fencing, and NewsDesk unmount guard', async () => {
    const [kotlinParser, dbNative, translation, newsDesk] = await Promise.all([
      readFile(
        new URL(
          '../modules/scout-translation/android/src/main/java/me/bilt/scout/translation/ScoutFeedParserCore.kt',
          import.meta.url,
        ),
        'utf8',
      ),
      readFile(new URL('../lib/scout/db.native.ts', import.meta.url), 'utf8'),
      readFile(new URL('../lib/scout/translation.ts', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/NewsDesk.tsx', import.meta.url), 'utf8'),
    ]);

    assert.ok(
      kotlinParser.includes('NON_ARTICLE_REL_RE') &&
        kotlinParser.includes('LOOSE_LINK_TAG_RE') &&
        kotlinParser.includes('/(?!>)'),
      'ScoutFeedParserCore must skip non-article link relations and avoid swallowing self-closing tags in loose XML mode',
    );
    assert.ok(
      kotlinParser.includes('qName == "atom:category"'),
      'ScoutFeedParserCore pull parser must include atom:category tags',
    );

    const metaStrictIdx = dbNative.indexOf('export async function getMetaValueStrict');
    const metaBody = dbNative.slice(
      metaStrictIdx,
      dbNative.indexOf('export async function getMetaValue(', metaStrictIdx),
    );
    assert.ok(
      metaStrictIdx >= 0 && metaBody.includes('enqueueLibraryWrite('),
      'getMetaValueStrict must serialize through enqueueLibraryWrite',
    );

    const storyIdx = translation.indexOf('export function translateStory');
    const videoIdx = translation.indexOf('export function translateVideo');
    const articleIdx = translation.indexOf('export function translateArticleText');
    const storyBody = translation.slice(storyIdx, videoIdx);
    const videoBody = translation.slice(videoIdx, articleIdx);
    const articleBody = translation.slice(articleIdx);
    assert.ok(
      storyBody.includes('const startGen = cacheGeneration;') &&
        storyBody.includes('startGen === cacheGeneration'),
      'translateStory must key jobs and fence cache writes by cacheGeneration',
    );
    assert.ok(
      videoBody.includes('const startGen = cacheGeneration;') &&
        videoBody.includes('startGen === cacheGeneration') &&
        videoBody.includes('recordTranslationError()'),
      'translateVideo must fence cache writes by cacheGeneration and record translation errors',
    );
    assert.ok(
      articleBody.includes('const startGen = cacheGeneration;') &&
        articleBody.includes('startGen === cacheGeneration') &&
        articleBody.includes('recordTranslationError()'),
      'translateArticleText must fence cache reads/writes by cacheGeneration and record translation errors',
    );

    assert.ok(
      newsDesk.includes('mountedRef.current') &&
        newsDesk.includes('addSourceCtrlRef.current?.abort()'),
      'NewsDesk must abort pending custom source probes and guard state updates on unmount',
    );
  });

  void test('1.0.8 — ninth-pass release-readiness regressions: structured XML link relation parity, non-nested VideoCard pressables, NewsStoryImage transitional pulse, styled +not-found, saved video queue, auth reload gate', async () => {
    const atomFeedWithNonArticleLinks = `
    <feed xmlns="http://www.w3.org/2005/Atom">
      <title>Space Feed</title>
      <entry>
        <title>Orbital Telescope Update</title>
        <link rel="icon" href="https://example.com/favicon.ico" />
        <link rel="stylesheet" href="https://example.com/feed.xsl" />
        <link rel="payment" href="https://example.com/donate" />
        <id>https://example.com/articles/orbital-telescope</id>
        <updated>2026-12-10T12:00:00Z</updated>
        <summary>Deep space calibration milestone reached.</summary>
      </entry>
    </feed>
  `;
    const parsedAtom = parseFeed(atomFeedWithNonArticleLinks, {
      name: 'Space Feed',
      site: 'https://example.com',
      feed: 'https://example.com/atom.xml',
      official: true,
    });
    assert.equal(parsedAtom.length, 1);
    assert.equal(parsedAtom[0]?.url, 'https://example.com/articles/orbital-telescope');

    const [videoCard, storyImg, notFound, ytSearch, playerModal] = await Promise.all([
      readFile(new URL('../components/scout/VideoCard.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/NewsStoryImage.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../app/+not-found.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../app/(tabs)/youtube-search.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/VideoPlayerModal.tsx', import.meta.url), 'utf8'),
    ]);

    const thumbPlayStart = videoCard.indexOf('accessibilityLabel={`Play ${video.title}`}');
    const thumbRetryStart = videoCard.indexOf('accessibilityLabel="Reload video thumbnail"');
    assert.ok(thumbPlayStart > 0 && thumbRetryStart > thumbPlayStart);
    assert.ok(
      /<\/Pressable(?:Feedback)?>/.test(videoCard.slice(thumbPlayStart, thumbRetryStart)),
      'VideoCard must close playable thumbnail Pressable before rendering Reload thumbnail Pressable',
    );
    assert.ok(
      storyImg.includes("if (stage !== 'failed' && !uri)"),
      'NewsStoryImage must keep non-terminal empty candidates on DarkPulsePlaceholder rather than flashing Image unavailable',
    );
    assert.ok(
      notFound.includes("edges={['top', 'bottom', 'left', 'right']}") &&
        notFound.includes("router.replace('/')") &&
        notFound.includes('useScoutPalette') &&
        notFound.includes('backgroundColor: p.bg'),
      '+not-found screen must render safe-area themed dark UI with return navigation',
    );
    assert.ok(
      ytSearch.includes('queue={items.length > 0 ? items : savedVideos}'),
      'YouTubeSearchScreen must fall back to savedVideos for player queue before initial search',
    );
    assert.ok(
      playerModal.includes('if (authSucceededRef.current)'),
      'VideoPlayerModal must reload player on auth close only when sign-in actually succeeded',
    );
  });

  void test('1.0.8 — tenth-pass release audit: Channel API key classification & token isolation, proxied yt placeholder rejection, decoupled queues, TTL maintenance, RTL/UX parity', async () => {
    const originalFetch = globalThis.fetch;
    const releasedTokens: string[] = [];
    let tokenCounter = 0;

    try {
      const requestedUrls: string[] = [];
      const headerKeys: (string | null)[] = [];
      let mode: 'badKey' | 'disabled' | 'quota' | 'ok' = 'badKey';

      const mockFetch: typeof fetch = async (input, init) => {
        const targetUrl =
          typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        requestedUrls.push(targetUrl);
        const headers = new Headers(init?.headers);
        headerKeys.push(headers.get('X-Goog-Api-Key'));

        if (mode === 'badKey') {
          return new Response(
            JSON.stringify({
              error: {
                status: 'INVALID_ARGUMENT',
                message: 'API key not valid. Please pass a valid API key.',
                details: [{ reason: 'API_KEY_INVALID' }],
              },
            }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (mode === 'disabled') {
          return new Response(
            JSON.stringify({
              error: {
                status: 'PERMISSION_DENIED',
                message: 'YouTube Data API v3 has not been used in project before.',
                details: [{ reason: 'accessNotConfigured' }],
              },
            }),
            { status: 403, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (mode === 'quota') {
          return new Response(
            JSON.stringify({
              error: {
                status: 'RESOURCE_EXHAUSTED',
                message: 'Quota exceeded.',
                errors: [{ reason: 'quotaExceeded' }],
              },
            }),
            { status: 403, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response(JSON.stringify({ items: [{ id: 'abc' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      };
      globalThis.fetch = mockFetch;

      const fetcher = createChannelFetchJson<string>(
        () => undefined,
        5_000,
        () => `day-token-${++tokenCounter}`,
        (token) => {
          if (token) releasedTokens.push(token);
        },
      );

      const apiUrl =
        'https://www.googleapis.com/youtube/v3/channels?part=snippet&id=UC123&key=AIzaSyTestSecretKey';

      mode = 'badKey';
      await assert.rejects(
        () => fetcher(apiUrl),
        (err: unknown) => invalidKey(err),
        'HTTP 400 API_KEY_INVALID from Channel Analyzer must classify as invalidKey',
      );

      mode = 'disabled';
      await assert.rejects(
        () => fetcher(apiUrl),
        (err: unknown) => invalidKey(err),
        'HTTP 403 accessNotConfigured from Channel Analyzer must classify as invalidKey',
      );

      mode = 'quota';
      await assert.rejects(
        () => fetcher(apiUrl),
        (err: unknown) => !invalidKey(err),
        'HTTP 403 quotaExceeded must not be misclassified as invalidKey',
      );

      mode = 'ok';
      const [ok1, ok2] = await Promise.all([fetcher(apiUrl), fetcher(apiUrl)]);
      assert.deepEqual(ok1, { items: [{ id: 'abc' }] });
      assert.deepEqual(ok2, { items: [{ id: 'abc' }] });

      assert.equal(releasedTokens.length, 5);
      assert.deepEqual(releasedTokens.slice(-2).sort(), ['day-token-4', 'day-token-5']);
      assert.ok(
        requestedUrls.every((u) => !u.includes('key=AIzaSy')),
        'Channel fetch must strip API key from query string',
      );
      assert.ok(
        headerKeys.every((k) => k === 'AIzaSyTestSecretKey'),
        'Channel fetch must send API key in X-Goog-Api-Key header',
      );
    } finally {
      globalThis.fetch = originalFetch;
    }

    assert.equal(
      validateLoadedPhoto(
        'https://images.weserv.nl/?url=https%3A%2F%2Fi.ytimg.com%2Fvi%2Fabc%2Fmaxresdefault.jpg',
        120,
        90,
      ),
      'yt_placeholder',
    );
    assert.equal(validateLoadedPhoto('https://example.com/pixel.gif', 1, 1), 'tiny_pixel');
    assert.equal(validateLoadedPhoto('https://i.ytimg.com/vi/abc/hqdefault.jpg', 480, 360), null);

    const [
      translation,
      storageManager,
      pythonScoutLib,
      pythonScoutScript,
      libraryScreen,
      channelScreen,
      pythonScreen,
      ytSearchScreen,
      radarScreen,
      videoCard,
      videoPlayerModal,
      photoViewer,
      articleReader,
    ] = await Promise.all([
      readFile(new URL('../lib/scout/translation.ts', import.meta.url), 'utf8'),
      readFile(new URL('../lib/scout/storage-manager.ts', import.meta.url), 'utf8'),
      readFile(new URL('../lib/scout/python-scout.ts', import.meta.url), 'utf8'),
      readFile(new URL('../tools/youtube-scout/scripts/scout.py', import.meta.url), 'utf8'),
      readFile(new URL('../app/tools-settings.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../app/channel-analyzer.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../app/python-scout.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../app/(tabs)/youtube-search.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../app/(tabs)/opportunity-radar.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/VideoCard.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/VideoPlayerModal.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/StoryPhotoViewer.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/ArticleReaderModal.tsx', import.meta.url), 'utf8'),
    ]);

    assert.ok(
      translation.includes('queueNativeOperation') &&
        translation.includes('queueOnlineOperation') &&
        translation.includes('createBoundedWorkQueue(MAX_QUEUED_NATIVE_OPS, 1)') &&
        translation.includes('ONLINE_TRANSLATION_CONCURRENCY'),
      'translation.ts must separate serial ML Kit queue from concurrent online queue',
    );
    assert.ok(
      storageManager.includes('lastRadarSearch') &&
        storageManager.includes('lastPythonScout') &&
        storageManager.includes('lastChannelAnalysis'),
      'storage-manager.ts must prune stale radar, python-scout, and channel-analysis sessions after TTL',
    );
    assert.ok(
      pythonScoutLib.includes('isPythonScoutInvalidKey') &&
        pythonScoutScript.includes('"errorCode"'),
      'Python Scout native bridge and Python runner must expose structured errorCode and key invalidation checks',
    );
    assert.ok(
      libraryScreen.includes("if (!k.startsWith('story:') && !k.startsWith('video:')) continue;"),
      'Library totalNotes count must ignore orphaned non-story/non-video keys just like NotesHub',
    );
    assert.ok(
      channelScreen.includes('useConnection') &&
        channelScreen.includes("pathname: '/youtube-search'") &&
        pythonScreen.includes('isPythonScoutInvalidKey') &&
        pythonScreen.includes("{ label: '1h', value: 'hour' }") &&
        ytSearchScreen.includes('setupKey?: string') &&
        radarScreen.includes('loadingRef'),
      'Analyzer, Python Scout, YouTube Search, and Opportunity Radar must share connection state and setupKey CTA routing',
    );
    assert.ok(
      videoCard.includes('faFont.bold') &&
        videoCard.includes('I18nManager.isRTL') &&
        videoCard.includes('displayFa(') &&
        videoPlayerModal.includes('faFont.bold') &&
        videoPlayerModal.includes('I18nManager.isRTL') &&
        videoPlayerModal.includes('displayFa(') &&
        videoPlayerModal.includes('lastSaveTapRef'),
      'VideoCard and VideoPlayerModal must match NewsCard Persian RTL/Vazirmatn typography and debounce Save',
    );
    assert.ok(
      photoViewer.includes('validateLoadedPhoto(activeUri, w, h)') &&
        articleReader.includes('hitSlop={6}'),
      'StoryPhotoViewer must use validateLoadedPhoto and ArticleReaderModal dock icon buttons must specify hitSlop',
    );
  });

  void test('project auto-save idempotency, UI feedback, concurrency guards, RTL, and theme toggle', async () => {
    const mem = new Map<string, string>();
    const origGet = AsyncStorage.getItem;
    const origSet = AsyncStorage.setItem;
    const origRm = AsyncStorage.removeItem;
    const origKeys = AsyncStorage.getAllKeys;
    const origMGet = AsyncStorage.multiGet;
    const origMSet = AsyncStorage.multiSet;
    const origMRm = AsyncStorage.multiRemove;
    AsyncStorage.getItem = async (k: string) => mem.get(k) ?? null;
    AsyncStorage.setItem = async (k: string, v: string) => {
      mem.set(k, v);
    };
    AsyncStorage.removeItem = async (k: string) => {
      mem.delete(k);
    };
    AsyncStorage.getAllKeys = async () => Array.from(mem.keys());
    AsyncStorage.multiGet = async (ks: readonly string[]) =>
      ks.map((k) => [k, mem.get(k) ?? null] as [string, string | null]);
    AsyncStorage.multiSet = async (pairs: readonly (readonly [string, string])[]) => {
      for (const [k, v] of pairs) mem.set(k, v);
    };
    AsyncStorage.multiRemove = async (ks: readonly string[]) => {
      for (const k of ks) mem.delete(k);
    };

    try {
      const { useSaved } = await import('../lib/scout/news-store');
      const { useResearch } = await import('../lib/scout/research-store');

      const testStory: Story = {
        id: 'story-autosave-1',
        source: 'NASA',
        official: true,
        publisher: 'nasa.gov',
        title: 'Artemis II Mission Timeline',
        url: 'https://www.nasa.gov/artemis-ii',
        date: Date.now(),
        summary: 'Crew capsule readiness update.',
        body: 'Full crew capsule readiness details.',
      };

      await useSaved.getState().load();
      await useSaved.getState().ensureSaved(testStory);
      await useSaved.getState().ensureSaved(testStory);
      assert.equal(
        useSaved.getState().items.filter((s) => s.id === testStory.id).length,
        1,
        'ensureSaved must be idempotent and never unsave on repeated taps',
      );

      const testVideo = {
        id: 'vid-autosave-1',
        title: 'JWST Deep Field Breakdown',
        description: 'Detailed spectrum analysis',
        channel: 'Space Brief',
        stats: [{ label: 'views', count: '120K' }],
      };

      useResearch.getState().ensureSavedVideo(testVideo);
      useResearch.getState().ensureSavedVideo(testVideo);
      assert.equal(
        useResearch.getState().savedVideos.filter((v) => v.id === testVideo.id).length,
        1,
        'ensureSavedVideo must be idempotent even if called twice rapidly',
      );

      const [
        librarySrc,
        toolsSrc,
        notesHubSrc,
        projectPickerSrc,
        newsCardSrc,
        videoCardSrc,
        videoPlayerSrc,
        annotationSrc,
        channelSrc,
        pythonSrc,
        radarSrc,
        ytSearchSrc,
      ] = await Promise.all([
        readFile(new URL('../app/(tabs)/library.tsx', import.meta.url), 'utf8'),
        readFile(new URL('../app/tools-settings.tsx', import.meta.url), 'utf8'),
        readFile(new URL('../components/scout/library/NotesHub.tsx', import.meta.url), 'utf8'),
        readFile(new URL('../components/scout/ProjectPickerModal.tsx', import.meta.url), 'utf8'),
        readFile(new URL('../components/scout/NewsCard.tsx', import.meta.url), 'utf8'),
        readFile(new URL('../components/scout/VideoCard.tsx', import.meta.url), 'utf8'),
        readFile(new URL('../components/scout/VideoPlayerModal.tsx', import.meta.url), 'utf8'),
        readFile(new URL('../components/scout/AnnotationEditor.tsx', import.meta.url), 'utf8'),
        readFile(new URL('../app/channel-analyzer.tsx', import.meta.url), 'utf8'),
        readFile(new URL('../app/python-scout.tsx', import.meta.url), 'utf8'),
        readFile(new URL('../app/(tabs)/opportunity-radar.tsx', import.meta.url), 'utf8'),
        readFile(new URL('../app/(tabs)/youtube-search.tsx', import.meta.url), 'utf8'),
      ]);

      assert.ok(
        !librarySrc.includes('Alert.alert') &&
          !toolsSrc.includes('Alert.alert') &&
          !notesHubSrc.includes('Alert.alert'),
        'Library, Tools & Settings, and NotesHub must use inline ErrorBanner instead of Alert.alert (no-op on Web)',
      );
      assert.ok(
        librarySrc.includes('packError') &&
          toolsSrc.includes('savedActionError') &&
          toolsSrc.includes('Backdrop theme') &&
          toolsSrc.includes('Obsidian (AMOLED)'),
        'Library must separate packError from successText, and Tools & Settings must surface clipboard errors and expose themeMode toggle',
      );
      assert.ok(
        projectPickerSrc.includes('ensureSaved') &&
          projectPickerSrc.includes('ensureSavedVideo') &&
          newsCardSrc.includes('story={story}') &&
          videoCardSrc.includes('video={video}') &&
          videoPlayerSrc.includes('video={video}'),
        'ProjectPickerModal must auto-save linked stories/videos passed from NewsCard, VideoCard, and VideoPlayerModal',
      );
      assert.ok(
        channelSrc.includes('runSeqRef') && pythonSrc.includes('runningRef'),
        'Channel Analyzer and Python Scout must guard async runs synchronously across await getKey()',
      );
      assert.ok(
        radarSrc.includes('accessibilityRole="header"') &&
          channelSrc.includes('accessibilityRole="header"') &&
          pythonSrc.includes('accessibilityRole="header"'),
        'Radar, Channel Analyzer, and Python Scout page titles must expose accessibilityRole="header"',
      );
      assert.ok(
        ytSearchSrc.includes('actionLabel="Retry" onAction={handleLoadMore}'),
        'YouTube Search footer must display pagination errors with Retry when items are already loaded',
      );
      assert.ok(
        annotationSrc.includes('hasPersianScript') &&
          projectPickerSrc.includes('hasPersianScript') &&
          notesHubSrc.includes('hasPersianScript(item.title)'),
        'AnnotationEditor, ProjectPickerModal, and NotesHub must support Persian RTL display',
      );
    } finally {
      AsyncStorage.getItem = origGet;
      AsyncStorage.setItem = origSet;
      AsyncStorage.removeItem = origRm;
      AsyncStorage.getAllKeys = origKeys;
      AsyncStorage.multiGet = origMGet;
      AsyncStorage.multiSet = origMSet;
      AsyncStorage.multiRemove = origMRm;
    }
  });
})();

// --- Final Suite ---
(() => {
  function withInMemoryAsyncStorage() {
    const store = new Map<string, string>();
    const orig = {
      getItem: AsyncStorage.getItem,
      setItem: AsyncStorage.setItem,
      removeItem: AsyncStorage.removeItem,
      getAllKeys: AsyncStorage.getAllKeys,
      multiGet: AsyncStorage.multiGet,
      multiSet: AsyncStorage.multiSet,
      multiRemove: AsyncStorage.multiRemove,
    };

    AsyncStorage.getItem = async (key: string) => store.get(key) ?? null;
    AsyncStorage.setItem = async (key: string, val: string) => {
      store.set(key, val);
    };
    AsyncStorage.removeItem = async (key: string) => {
      store.delete(key);
    };
    AsyncStorage.getAllKeys = async () => Array.from(store.keys());
    AsyncStorage.multiGet = async (keys: readonly string[]) =>
      keys.map((k) => [k, store.get(k) ?? null] as [string, string | null]);
    AsyncStorage.multiSet = async (pairs: readonly (readonly [string, string])[]) => {
      for (const [k, v] of pairs) store.set(k, v);
    };
    AsyncStorage.multiRemove = async (keys: readonly string[]) => {
      for (const k of keys) store.delete(k);
    };

    return {
      store,
      restore() {
        AsyncStorage.getItem = orig.getItem;
        AsyncStorage.setItem = orig.setItem;
        AsyncStorage.removeItem = orig.removeItem;
        AsyncStorage.getAllKeys = orig.getAllKeys;
        AsyncStorage.multiGet = orig.multiGet;
        AsyncStorage.multiSet = orig.multiSet;
        AsyncStorage.multiRemove = orig.multiRemove;
      },
    };
  }

  void test('final audit — balanced retention prunes aged caches while protecting saved items and pruning orphaned snapshots', async () => {
    const mem = withInMemoryAsyncStorage();
    try {
      const now = Date.now();
      const fortyDaysAgo = now - 40 * 24 * 60 * 60 * 1000;
      const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;

      // 1. Expired unprotected translation vs expired protected translation vs fresh translation
      await writeCachedTranslation({
        kind: 'story',
        itemId: 'old-unprotected',
        fingerprint: 'fp1',
        payloadJson: '{"title":"old"}',
        updatedAt: fortyDaysAgo,
      });
      await writeCachedTranslation({
        kind: 'story',
        itemId: 'old-saved',
        fingerprint: 'fp2',
        payloadJson: '{"title":"saved"}',
        updatedAt: fortyDaysAgo,
      });
      await writeCachedTranslation({
        kind: 'story',
        itemId: 'fresh-unprotected',
        fingerprint: 'fp3',
        payloadJson: '{"title":"fresh"}',
        updatedAt: now - 1000,
      });

      const trRes = await pruneCachedTranslations('story', new Set(['old-saved']), {
        maxUnprotected: 250,
        maxAgeMs: thirtyDaysMs,
        aggressive: false,
      });
      assert.equal(trRes.removedCount, 1);
      assert.equal(await readCachedTranslation('story', 'old-unprotected'), null);
      assert.notEqual(await readCachedTranslation('story', 'old-saved'), null);
      assert.notEqual(await readCachedTranslation('story', 'fresh-unprotected'), null);

      // 2. Bounded quarantine payload + pruning cap
      const oversized = 'X'.repeat(80_000);
      await quarantineLegacyPayload('articles', 'row-1', 'bad json', oversized);
      await quarantineLegacyPayload('articles', 'row-2', 'bad json', 'two');
      await quarantineLegacyPayload('articles', 'row-3', 'bad json', 'three');

      const qKeysBefore = Array.from(mem.store.keys()).filter((k) =>
        k.startsWith('scout:db:quarantine:legacy:'),
      );
      assert.equal(qKeysBefore.length, 3);
      const oversizedStored = qKeysBefore
        .map((k) => mem.store.get(k) ?? '')
        .find((raw) => raw.includes('row-1'));
      assert.ok(oversizedStored && oversizedStored.length < 70_000);

      await pruneMigrationQuarantine(2, thirtyDaysMs);
      const qKeysAfter = Array.from(mem.store.keys()).filter((k) =>
        k.startsWith('scout:db:quarantine:legacy:'),
      );
      assert.equal(qKeysAfter.length, 2);

      // 3. Orphaned custom source snapshot pruning
      await writeDeskSnapshots('space', [
        {
          desk: 'space',
          source: 'NASA',
          payload: '[]',
          updated: now,
          latencyMs: 120,
          problem: '',
          resolvedUrl: 'https://www.nasa.gov/rss/dyn/breaking_news.rss',
        },
        {
          desk: 'space',
          source: 'Deleted Custom Source',
          payload: '[]',
          updated: now,
          latencyMs: 150,
          problem: '',
          resolvedUrl: 'https://example.test/feed.xml',
        },
      ]);
      await pruneDeskSourcesNotIn('space', ['NASA']);
      const remainingSnaps = await readDeskSnapshots('space');
      assert.deepEqual(
        remainingSnaps.map((s) => s.source),
        ['NASA'],
      );

      // 4. Aggressive database optimization removes corrupt cache entries without touching valid ones
      await writeCachedArticle({
        storyId: 'valid-art',
        title: 'Valid',
        paragraphsJson: '["ok"]',
        url: 'https://example.test/valid',
        fetchedAt: now,
      });
      mem.store.set('scout:db:article:corrupt-art', '{broken-json');
      await optimizeDatabase(true);
      assert.equal(mem.store.has('scout:db:article:corrupt-art'), false);
      assert.equal(mem.store.has('scout:db:article:valid-art'), true);
    } finally {
      mem.restore();
    }
  });

  void test('final audit — Kotlin native translation cancellation & XML entity/guid hardening, Radar-only tools, and UI unification', async () => {
    const [
      kotlinModule,
      kotlinParser,
      dbNative,
      deskUi,
      newsDesk,
      libraryScreen,
      ytSearch,
      radarScreen,
      channelScreen,
      pythonScreen,
      newsCard,
      videoCard,
      articleReader,
      videoPlayer,
      notesHub,
      radarInsights,
    ] = await Promise.all([
      readFile(
        new URL(
          '../modules/scout-translation/android/src/main/java/me/bilt/scout/translation/ScoutTranslationModule.kt',
          import.meta.url,
        ),
        'utf8',
      ),
      readFile(
        new URL(
          '../modules/scout-translation/android/src/main/java/me/bilt/scout/translation/ScoutFeedParserCore.kt',
          import.meta.url,
        ),
        'utf8',
      ),
      readFile(new URL('../lib/scout/db.native.ts', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/DeskUI.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/NewsDesk.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../app/(tabs)/library.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../app/(tabs)/youtube-search.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../app/(tabs)/opportunity-radar.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../app/channel-analyzer.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../app/python-scout.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/NewsCard.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/VideoCard.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/ArticleReaderModal.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/VideoPlayerModal.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/library/NotesHub.tsx', import.meta.url), 'utf8'),
      readFile(
        new URL('../components/scout/radar/RadarInsightsPanel.tsx', import.meta.url),
        'utf8',
      ),
    ]);

    // Kotlin translation race & empty-parts safety
    assert.ok(
      kotlinModule.includes('job = null') &&
        kotlinModule.includes(
          'if (job !== current || current.cancelled) return@addOnCompleteListener',
        ) &&
        kotlinModule.includes('if (parts.isEmpty())'),
      'ScoutTranslationModule.kt must clear job on cancel, guard Play Services callbacks, and handle empty parts',
    );

    // Kotlin parser HTML named entity -> numeric entity & guid isPermaLink="false"
    assert.ok(
      kotlinParser.includes('NON_XML_NAMED_ENTITY_RE') &&
        kotlinParser.includes('GUID_PERMALINK_FALSE_RE') &&
        kotlinParser.includes('codePointAt(0)'),
      'ScoutFeedParserCore.kt must convert non-XML named entities to numeric references and respect isPermaLink="false"',
    );

    // Native SQLite maxAgeMs translation pruning
    assert.ok(
      dbNative.includes('maxAgeMs?: number') &&
        dbNative.includes('now - row.updated_at > options.maxAgeMs'),
      'db.native.ts pruneCachedTranslations must support maxAgeMs age expiration',
    );

    // Shared UI primitives & responsive 740px framing & unified ErrorBanner / ApiKeyStatusPill
    assert.ok(
      deskUi.includes('export function ErrorBanner') &&
        deskUi.includes('export function ApiKeyStatusPill') &&
        deskUi.includes('screenFrame:') &&
        deskUi.includes('pageTitle:'),
      'DeskUI.tsx must export ErrorBanner, ApiKeyStatusPill, screenFrame, and pageTitle',
    );

    for (const [name, src] of [
      ['NewsDesk.tsx', newsDesk],
      ['library.tsx', libraryScreen],
      ['youtube-search.tsx', ytSearch],
      ['opportunity-radar.tsx', radarScreen],
      ['channel-analyzer.tsx', channelScreen],
      ['python-scout.tsx', pythonScreen],
    ] as const) {
      assert.ok(
        src.includes('ui.screenFrame'),
        `${name} must use ui.screenFrame responsive framing`,
      );
      assert.ok(src.includes('ErrorBanner'), `${name} must use shared ErrorBanner`);
    }

    for (const [name, src] of [
      ['youtube-search.tsx', ytSearch],
      ['opportunity-radar.tsx', radarScreen],
      ['channel-analyzer.tsx', channelScreen],
      ['python-scout.tsx', pythonScreen],
    ] as const) {
      assert.ok(src.includes('<ApiKeyStatusPill'), `${name} must use shared ApiKeyStatusPill`);
    }

    for (const [name, src] of [
      ['NewsCard.tsx', newsCard],
      ['VideoCard.tsx', videoCard],
      ['ArticleReaderModal.tsx', articleReader],
      ['VideoPlayerModal.tsx', videoPlayer],
    ] as const) {
      assert.ok(
        src.includes('ErrorBanner'),
        `${name} must use ErrorBanner for inline error feedback`,
      );
    }

    assert.ok(
      notesHub.includes('hasPersianScript(') &&
        notesHub.includes('displayFaText(') &&
        libraryScreen.includes('glossaryTargetFa'),
      'NotesHub and Library glossary must render Persian scripts with Vazirmatn RTL typography',
    );

    assert.ok(
      radarInsights.includes("I18nManager.isRTL ? '← Channel Analyzer' : 'Channel Analyzer →'"),
      'RadarInsightsPanel must flip directional arrows for RTL layouts',
    );

    // Strict user preference: keep Channel Analyzer & Python Scout shortcuts strictly inside Opportunity Radar
    assert.ok(
      !ytSearch.includes('/channel-analyzer') &&
        !ytSearch.includes('/python-scout') &&
        !libraryScreen.includes('/channel-analyzer') &&
        !libraryScreen.includes('/python-scout'),
      'Channel Analyzer and Python Scout shortcuts must stay strictly inside Opportunity Radar',
    );
  });

  function makeChannelVideoRow(overrides: Partial<VideoRow> = {}): VideoRow {
    return {
      videoId: 'vid-1',
      title: 'Sample video',
      description: '',
      publishedAt: '2026-06-01T12:00:00Z',
      viewCount: 1000,
      likeCount: 50,
      commentCount: 5,
      durationSeconds: 320,
      definition: 'hd',
      caption: false,
      tags: [],
      categoryId: '28',
      thumbnail: '',
      ageDays: 10,
      viewsPerDay: 100,
      engagementRate: 0.055,
      likeRatio: 0.05,
      outlierScore: 1,
      ...overrides,
    };
  }

  void test('final audit — Opportunity Radar Unicode/Persian tokenization, title formats, and future-skew gating', async () => {
    const tokens = tokenizeTitle('آموزش می‌سازم درباره تلسکوپ جیمز وب و Starships!');
    assert.ok(tokens.includes('می\u200cسازم') || tokens.includes('تلسکوپ'));
    assert.equal(tokens.includes('درباره'), false);
    assert.equal(tokens.includes('آموزش'), true);

    assert.equal(titleFormat('  5 راز فضا'), 'number-led');
    assert.equal(titleFormat('چگونه تلسکوپ بسازیم'), 'how-to');
    assert.equal(titleFormat('آیا مریخ قابل سکونت است؟'), 'question');

    const now = Date.parse('2026-12-01T12:00:00Z');
    const futureVideo: Video = {
      id: 'future-1',
      title: 'Premiere stream',
      description: '',
      channel: 'NASA',
      date: '2026-12-02T12:00:00Z',
      duration: '12:00',
      stats: [
        { label: 'views', count: '9000' },
        { label: 'likes', count: '400' },
        { label: 'comments', count: '50' },
      ],
    };
    const nearFutureVideo: Video = {
      id: 'skew-1',
      title: 'Just published within skew tolerance',
      description: '',
      channel: 'NASA',
      date: '2026-12-01T12:00:30Z',
      duration: '08:00',
      stats: [
        { label: 'views', count: '1200' },
        { label: 'likes', count: '60' },
        { label: 'comments', count: '10' },
      ],
    };

    const analysis = analyzeOpportunityVideos([futureVideo, nearFutureVideo], now);
    const futureCand = analysis.candidates.find((c) => c.video.id === 'future-1');
    const skewCand = analysis.candidates.find((c) => c.video.id === 'skew-1');
    assert.equal(futureCand?.views, null);
    assert.equal(futureCand?.band, null);
    assert.equal(skewCand?.views, 1200);
    assert.equal(analysis.bandCounts.unscored, 1);
  });

  void test('final audit — Channel Analyzer Unicode handles, /user/ resolution, metrics, and UI/storage hardening', async () => {
    assert.equal(
      extractChannelHandle('https://www.youtube.com/@%D8%B3%D8%A7%DB%8C%D9%86%D8%B3/videos'),
      'ساینس',
    );
    assert.equal(
      extractChannelUsername('https://www.youtube.com/user/NASAtelevision/featured'),
      'NASAtelevision',
    );

    // uploadsPerMonth skips invalid timestamps before computing span & count
    const upm = uploadsPerMonth([
      makeChannelVideoRow({ videoId: 'a', publishedAt: '2026-01-01T00:00:00Z' }),
      makeChannelVideoRow({ videoId: 'b', publishedAt: 'not-a-date' }),
      makeChannelVideoRow({ videoId: 'c', publishedAt: 'bad-timestamp' }),
      makeChannelVideoRow({ videoId: 'd', publishedAt: '2026-03-03T00:00:00Z' }),
    ]);
    assert.ok(
      upm !== null && upm > 0.9 && upm < 1.1,
      `Expected ~1.0/mo for 2 valid rows over 61 days, got ${upm}`,
    );

    // winningTitleWords preserves combining marks in Persian/Arabic tokens
    const winning = winningTitleWords(
      [
        makeChannelVideoRow({ videoId: 'w1', title: 'بررسی جیمزوب تلسکوپ', outlierScore: 3 }),
        makeChannelVideoRow({ videoId: 'w2', title: 'آپدیت جیمزوب جدید', outlierScore: 2.5 }),
        makeChannelVideoRow({ videoId: 'l1', title: 'خبر معمولی دیگر', outlierScore: 0.5 }),
      ],
      2,
    );
    assert.ok(winning.some((item) => item.word === 'جیمزوب'));

    // pruneExpiredImageFailures cleans expired entries while retaining active cooldowns
    clearImageFailures();
    const baseNow = 1_700_000_000_000;
    recordImageFailure('https://example.com/expired.jpg', 'tiny_pixel', 5_000, baseNow - 20_000);
    recordImageFailure('https://example.com/fresh.jpg', 'tiny_pixel', 60_000, baseNow);
    assert.equal(pruneExpiredImageFailures(baseNow), 1);
    assert.equal(isImageRecentlyFailed('https://example.com/expired.jpg', baseNow), false);
    assert.equal(isImageRecentlyFailed('https://example.com/fresh.jpg', baseNow + 1000), true);
    clearImageFailures();

    const [collectSrc, channelUiSrc, pythonUiSrc, pythonKotlinSrc, storageSrc, newsDeskSrc] =
      await Promise.all([
        readFile(new URL('../lib/scout/vendor/tubescope/lib/collect.ts', import.meta.url), 'utf8'),
        readFile(new URL('../app/channel-analyzer.tsx', import.meta.url), 'utf8'),
        readFile(new URL('../app/python-scout.tsx', import.meta.url), 'utf8'),
        readFile(
          new URL(
            '../modules/scout-python/android/src/main/java/me/bilt/scout/python/ScoutPythonModule.kt',
            import.meta.url,
          ),
          'utf8',
        ),
        readFile(new URL('../lib/scout/storage-manager.ts', import.meta.url), 'utf8'),
        readFile(new URL('../components/scout/NewsDesk.tsx', import.meta.url), 'utf8'),
      ]);

    assert.ok(
      collectSrc.includes("'ids' | 'details'") &&
        collectSrc.includes(", 'ids'") &&
        collectSrc.includes(", 'details'"),
      'collect.ts must distinguish ids and details collection phases',
    );
    assert.ok(
      channelUiSrc.includes("phase === 'details'") && channelUiSrc.includes('upload · low sample'),
      'channel-analyzer.tsx must preserve monotonic two-phase progress and low-sample label',
    );
    assert.ok(
      pythonUiSrc.includes('Views/day') &&
        pythonUiSrc.includes('Engagement %') &&
        pythonUiSrc.includes('[...new Set(result.warnings)]'),
      'python-scout.tsx must surface Python metrics and deduplicate warnings without index keys',
    );
    assert.ok(
      pythonKotlinSrc.includes('pruneOldWorkbooks') &&
        pythonKotlinSrc.includes('file.name.endsWith(".tmp"') &&
        pythonKotlinSrc.includes('AsyncFunction("pruneWorkbooks")'),
      'ScoutPythonModule.kt must prune leftover .tmp and aged .xlsx workbooks automatically',
    );
    assert.ok(
      storageSrc.includes('pruneExpiredImageFailures') &&
        storageSrc.includes('pruneAndroidPythonWorkbooks'),
      'storage-manager.ts must invoke expired image failure pruning and Python workbook cleanup',
    );
    assert.ok(
      newsDeskSrc.includes('hitSlop={15}'),
      'NewsDesk close buttons must meet >=44px tap targets',
    );
  });

  void test('final audit — Cosmic/Obsidian dual-theme fidelity, background scan continuity, and Excel workbook cleanup', async () => {
    const cosmic = getScoutPalette('cosmic');
    const obsidian = getScoutPalette('obsidian');
    assert.equal(cosmic.isObsidian, false);
    assert.equal(obsidian.isObsidian, true);
    assert.equal(obsidian.bg, '#000000');
    assert.notEqual(obsidian.panel, cosmic.panel);
    assert.notEqual(obsidian.raised, cosmic.raised);
    assert.notEqual(obsidian.line, cosmic.line);

    const [
      tabsLayoutSrc,
      channelSrc,
      pythonSrc,
      radarSrc,
      librarySrc,
      pythonKotlinSrc,
      storageSrc,
      pythonBridgeSrc,
      coordinatorSrc,
    ] = await Promise.all([
      readFile(new URL('../app/(tabs)/_layout.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../app/channel-analyzer.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../app/python-scout.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../app/(tabs)/opportunity-radar.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../app/tools-settings.tsx', import.meta.url), 'utf8'),
      readFile(
        new URL(
          '../modules/scout-python/android/src/main/java/me/bilt/scout/python/ScoutPythonModule.kt',
          import.meta.url,
        ),
        'utf8',
      ),
      readFile(new URL('../lib/scout/storage-manager.ts', import.meta.url), 'utf8'),
      readFile(new URL('../lib/scout/python-scout.ts', import.meta.url), 'utf8'),
      readFile(new URL('../lib/scout/scan-coordinator.ts', import.meta.url), 'utf8'),
    ]);

    assert.ok(
      tabsLayoutSrc.includes("backgroundColor: 'transparent'"),
      'Tabs layout must keep transparent sceneStyle so root CosmicBackdrop shows consistently',
    );

    for (const [name, src] of [
      ['channel-analyzer.tsx', channelSrc],
      ['python-scout.tsx', pythonSrc],
    ] as const) {
      const backdropIdx = src.indexOf('<CosmicBackdrop />');
      const safeAreaIdx = src.indexOf('<SafeAreaView');
      assert.ok(
        backdropIdx > 0 && safeAreaIdx > backdropIdx,
        `${name} must render CosmicBackdrop outside SafeAreaView inside a transparent-safe root container`,
      );
      assert.ok(
        src.includes('useScanCoordinator'),
        `${name} must use useScanCoordinator for background scan continuity`,
      );
    }

    assert.ok(
      coordinatorSrc.includes('startChannelScan') &&
        coordinatorSrc.includes('startPythonScan') &&
        coordinatorSrc.includes('runAndroidPythonScout'),
      'scan-coordinator.ts must coordinate Channel Analyzer and Python Scout background scans',
    );
    assert.ok(
      radarSrc.includes('useScanCoordinator') && radarSrc.includes('Scanning…'),
      'Opportunity Radar must reflect active background companion engine scans',
    );
    assert.ok(
      pythonKotlinSrc.includes('AsyncFunction("getWorkbookStats")') &&
        pythonKotlinSrc.includes('AsyncFunction("clearWorkbooks")'),
      'ScoutPythonModule.kt must expose getWorkbookStats and clearWorkbooks',
    );
    assert.ok(
      pythonBridgeSrc.includes('getAndroidPythonWorkbookStats') &&
        pythonBridgeSrc.includes('clearAndroidPythonWorkbooks'),
      'python-scout.ts must expose getAndroidPythonWorkbookStats and clearAndroidPythonWorkbooks',
    );
    assert.ok(
      storageSrc.includes('workbookCount: number') &&
        storageSrc.includes('workbookBytes: number') &&
        storageSrc.includes('getAndroidPythonWorkbookStats'),
      'storage-manager.ts must include Excel workbook counts and bytes in StorageReport',
    );
    assert.ok(
      librarySrc.includes('Excel Reports (') && librarySrc.includes('Clear Excel reports'),
      'Library storage panel must display Excel workbook metrics and cleanup control',
    );
  });

  void test('final tenth-pass regressions: 2000-char summary cap, reader refresh stability, shared resolved photos, serialized meta writes, per-row list memoization, and CI lockfile', async () => {
    const longBody = 'Spaceflight telemetry '.repeat(140); // > 2800 chars
    const fakeSource = {
      name: 'Test Space Desk',
      desk: 'space' as const,
      official: true,
      site: 'https://example.org',
      feed: 'https://example.org/feed.json',
      fallbackFeeds: [],
      note: '',
    };

    const jsonFeed = JSON.stringify({
      version: 'https://jsonfeed.org/version/1.1',
      title: 'Test Space',
      items: [
        {
          id: '1',
          url: 'https://example.org/story-json',
          title: 'Mars Rover Deep Core Sample',
          content_text: longBody,
          date_published: '2026-12-10T10:00:00Z',
        },
      ],
    });
    const jsonStories = await parseFeedAsync(jsonFeed, fakeSource);
    assert.equal(jsonStories.length, 1);
    assert.equal(jsonStories[0]?.summary.length, 2000);

    // Malformed XML (<unclosed> inside title/tag forcing loose XML fallback)
    const looseXml = `<?xml version="1.0"?>
<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/">
<channel>
<item>
<title>Rocket Launch <broken</title>
<link>https://example.org/story-loose</link>
<content:encoded>${longBody}</content:encoded>
</item>
</channel>
</rss>`;
    const looseStories = await parseFeedAsync(looseXml, fakeSource);
    assert.equal(looseStories.length, 1);
    assert.equal(looseStories[0]?.summary.length, 2000);

    const [
      feedWorkerSrc,
      readerSrc,
      newsImgSrc,
      videoCardSrc,
      playerSrc,
      pickerSrc,
      dbSrc,
      newsStoreSrc,
      radarSrc,
      searchSrc,
      pythonSrc,
      librarySrc,
      notesHubSrc,
      tabsLayoutSrc,
      cosmicSrc,
    ] = await Promise.all([
      readFile(new URL('../lib/scout/feed-worker.ts', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/ArticleReaderModal.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/NewsStoryImage.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/VideoCard.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/VideoPlayerModal.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/ProjectPickerModal.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../lib/scout/db.ts', import.meta.url), 'utf8'),
      readFile(new URL('../lib/scout/news-store.ts', import.meta.url), 'utf8'),
      readFile(new URL('../app/(tabs)/opportunity-radar.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../app/(tabs)/youtube-search.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../app/python-scout.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../app/tools-settings.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/library/NotesHub.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../app/(tabs)/_layout.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/CosmicBackdrop.tsx', import.meta.url), 'utf8'),
    ]);

    assert.equal(
      (feedWorkerSrc.match(/\.slice\(0, 2000\)/g) ?? []).length >= 2,
      true,
      'feed-worker.ts must clamp JSON and XML summary fallbacks to 2000 chars',
    );
    assert.ok(
      readerSrc.includes('storyRef.current') &&
        readerSrc.includes('[visible, story.id, story.url, scrollProgress]'),
      'ArticleReaderModal must key loading on story.id/url so background refreshes do not wipe active reading state',
    );
    assert.ok(
      newsImgSrc.includes('@/lib/scout/resolved-photos') &&
        videoCardSrc.includes('@/lib/scout/resolved-photos') &&
        videoCardSrc.includes('schedulePersistResolvedPhotos()') &&
        videoCardSrc.includes('nativeImageHeadersFor') &&
        playerSrc.includes('nativeImageHeadersFor'),
      'NewsStoryImage, VideoCard, and VideoPlayerModal must share resolved-photos persistence and native headers',
    );
    assert.ok(
      pickerSrc.includes('onShow={() => {'),
      'ProjectPickerModal must reset stale draft/error state via Modal onShow',
    );
    assert.ok(
      dbSrc.includes(
        'enqueueWrite(`meta:${key}`, () => AsyncStorage.setItem(META_KEY(key), value))',
      ),
      'setMetaValueStrict must serialize through enqueueWrite',
    );
    assert.ok(
      newsStoreSrc.includes('fetchAndParseFeed(src, src.feed!, ctrl.signal, prev?.resolvedUrl'),
      'refreshSource must pass prev?.resolvedUrl as preferredUrl',
    );
    assert.ok(
      radarSrc.includes('const RadarCandidateRow = memo') &&
        searchSrc.includes('const SearchVideoRow = memo') &&
        searchSrc.includes('const YouTubeApiKeyPanel = memo') &&
        pythonSrc.includes('const PythonVideoRow = memo') &&
        librarySrc.includes('const SavedLibraryVideoCard = memo') &&
        notesHubSrc.includes('const NoteCardRow = memo'),
      'List screens and panels must isolate per-row state and text inputs with React.memo',
    );
    assert.ok(
      radarSrc.indexOf('const [playing, setPlaying]') >= 0 &&
        radarSrc.indexOf('const [playing, setPlaying]') < radarSrc.indexOf('const playingSaved ='),
      'OpportunityRadar playing state must be initialized before playingSaved selector reads it',
    );
    assert.ok(
      tabsLayoutSrc.includes('route.name !== tabSegment') &&
        tabsLayoutSrc.includes("display: 'none'"),
      'Tabs layout must hide inactive scenes on Web so tabs never bleed through each other',
    );
    assert.ok(
      cosmicSrc.includes('height: 410') && cosmicSrc.includes('height: 202'),
      'CosmicBackdrop must constrain skyImage above the AMOLED dissolve cutoff so no horizon seam appears',
    );
  });

  void test('Full-project audit fixes: scan start locks, pure Web embed, safe save-photo, negative recovery cache, Kotlin title cap, reader separator, and poster fallback', async () => {
    const [
      coordinatorSrc,
      webEmbedSrc,
      savePhotoSrc,
      imageRecoverySrc,
      kotlinParserSrc,
      readerSrc,
      playerSrc,
      channelAnalysisSrc,
    ] = await Promise.all([
      readFile(new URL('../lib/scout/scan-coordinator.ts', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/YouTubeEmbed.web.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../lib/scout/save-photo.ts', import.meta.url), 'utf8'),
      readFile(new URL('../lib/scout/image-recovery.ts', import.meta.url), 'utf8'),
      readFile(
        new URL(
          '../modules/scout-translation/android/src/main/java/me/bilt/scout/translation/ScoutFeedParserCore.kt',
          import.meta.url,
        ),
        'utf8',
      ),
      readFile(new URL('../components/scout/ArticleReaderModal.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/VideoPlayerModal.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../lib/scout/channel-analysis.ts', import.meta.url), 'utf8'),
    ]);

    assert.ok(
      coordinatorSrc.includes('channelStartingSeq') && coordinatorSrc.includes('pythonStartingSeq'),
      'scan-coordinator must fence async start locks with per-attempt sequence tokens',
    );
    assert.ok(
      !webEmbedSrc.includes('setFitState') && webEmbedSrc.includes('fitMode: propFitMode'),
      'YouTubeEmbed.web.tsx must derive fitMode purely without calling setState during render',
    );
    assert.ok(
      savePhotoSrc.includes("import { URL } from './urls';") &&
        savePhotoSrc.includes('?.[1]?.toLowerCase()'),
      'save-photo.ts must use URL polyfill and safe optional chaining on extension lookup',
    );
    assert.ok(
      imageRecoverySrc.includes("bounded.reason !== 'aborted'") &&
        imageRecoverySrc.includes('remember(normalized, [])'),
      'image-recovery.ts must negative-cache non-aborted bounded HTML rejections',
    );
    assert.ok(
      kotlinParserSrc.includes('MAX_STORY_TITLE_CHARS = 500') &&
        kotlinParserSrc.includes('capTitle(title, MAX_STORY_TITLE_CHARS)'),
      'ScoutFeedParserCore.kt must match JS 500-char title truncation parity',
    );
    assert.ok(
      readerSrc.includes('ItemSeparatorComponent={ParagraphGap}'),
      'ArticleReaderModal must use a module-level ItemSeparatorComponent',
    );
    assert.ok(
      playerSrc.includes('posterThumbIdx') &&
        playerSrc.includes('pendingRestorePrefsRef.current = true'),
      'VideoPlayerModal must fall back across poster thumbnails and preserve playback preferences across reloads',
    );
    assert.ok(
      channelAnalysisSrc.includes("abortErr.name = 'AbortError'") &&
        channelAnalysisSrc.includes('seenPairKeys'),
      'channel-analysis.ts must throw an AbortError-named error when cancelled and deduplicate relatedTitlePairs',
    );
    const videoCardSrc = await readFile(
      new URL('../components/scout/VideoCard.tsx', import.meta.url),
      'utf8',
    );
    assert.ok(
      videoCardSrc.includes('formatVideoDateLabel') && playerSrc.includes('formatVideoDateLabel'),
      'VideoCard and VideoPlayerModal must format ISO publication dates into human-readable dates',
    );
  });

  function createDeferred() {
    let resolve!: () => void;
    const promise = new Promise<void>((res) => {
      resolve = res;
    });
    return { promise, resolve };
  }

  void test('concurrency audit — withHostThrottle preserves lane limit when a queued waiter aborts', async () => {
    const hostUrl = 'https://lane-cap.example.test/feed.xml';
    const gate1 = createDeferred();
    const gate2 = createDeferred();
    let active = 0;
    let maxActive = 0;

    const task1 = withHostThrottle(hostUrl, async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await gate1.promise;
      active -= 1;
      return 't1';
    });
    const task2 = withHostThrottle(hostUrl, async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await gate2.promise;
      active -= 1;
      return 't2';
    });

    await new Promise((r) => setTimeout(r, 10));
    assert.equal(active, 2);

    const ctrl3 = new AbortController();
    const task3 = withHostThrottle(
      hostUrl,
      async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        active -= 1;
        return 't3';
      },
      ctrl3.signal,
    );

    // Queue waiter 4 behind waiter 3, then abort waiter 3 while tasks 1 & 2 are still busy.
    const task4 = withHostThrottle(hostUrl, async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      active -= 1;
      return 't4';
    });

    await new Promise((r) => setTimeout(r, 10));
    ctrl3.abort();
    await assert.rejects(task3, { name: 'AbortError' });

    await new Promise((r) => setTimeout(r, 15));
    assert.equal(active, 2);
    assert.equal(maxActive, 2);

    gate1.resolve();
    gate2.resolve();
    const [r1, r2, r4] = await Promise.all([task1, task2, task4]);
    assert.deepEqual([r1, r2, r4], ['t1', 't2', 't4']);
    assert.equal(maxActive, 2);
    assert.equal(active, 0);
  });

  void test('persistence audit — resolved-photos dirty-tracked flush persists additions and evictions and skips clean flushes', async () => {
    const mem = withInMemoryAsyncStorage();
    clearResolvedPhotos();
    try {
      await new Promise<void>((resolve) => {
        if (areResolvedPhotosReady()) {
          resolve();
          return;
        }
        const unsub = subscribeResolvedPhotos(() => {
          unsub();
          resolve();
        });
        ensureResolvedPhotosHydrated();
      });

      await flushResolvedPhotosNow();
      assert.equal(mem.store.has('scout:db:meta:resolved_photos_v1'), false);

      rememberResolvedPhoto('story:persist-1', {
        uri: 'https://cdn.example.test/cover.jpg',
        width: 1200,
        height: 675,
      });
      schedulePersistResolvedPhotos();
      await flushResolvedPhotosNow();

      const storedAfterSave = mem.store.get('scout:db:meta:resolved_photos_v1');
      assert.ok(storedAfterSave && storedAfterSave.includes('story:persist-1'));

      evictResolvedPhoto('story:persist-1');
      schedulePersistResolvedPhotos();
      await flushResolvedPhotosNow();

      const storedAfterEvict = mem.store.get('scout:db:meta:resolved_photos_v1');
      assert.ok(storedAfterEvict !== undefined && !storedAfterEvict.includes('story:persist-1'));
    } finally {
      clearResolvedPhotos();
      mem.restore();
    }
  });

  void test('final hardening — refresh buffer cleanup, cold-start quota hydration, draft note flushes, and lifecycle persistence hooks', async () => {
    const [
      newsStoreSrc,
      coordinatorSrc,
      ytSearchSrc,
      radarSrc,
      layoutSrc,
      newsImgSrc,
      readerSrc,
      annEditorSrc,
      playerSrc,
      channelSrc,
    ] = await Promise.all([
      readFile(new URL('../lib/scout/news-store.ts', import.meta.url), 'utf8'),
      readFile(new URL('../lib/scout/scan-coordinator.ts', import.meta.url), 'utf8'),
      readFile(new URL('../app/(tabs)/youtube-search.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../app/(tabs)/opportunity-radar.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../app/_layout.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/NewsStoryImage.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/ArticleReaderModal.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/AnnotationEditor.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/VideoPlayerModal.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../app/channel-analyzer.tsx', import.meta.url), 'utf8'),
    ]);

    assert.ok(
      newsStoreSrc.includes('if (working[desk] === snapshots) delete working[desk];') &&
        newsStoreSrc.includes(
          'if (workingChanged[desk] === changedSources) delete workingChanged[desk];',
        ),
      'news-store refresh must clean up working[desk] and workingChanged[desk] in finally on cancel/abort',
    );
    assert.ok(
      coordinatorSrc.includes('!useResearch.getState().ready') &&
        ytSearchSrc.includes('!useResearch.getState().ready') &&
        radarSrc.includes('!useResearch.getState().ready'),
      'All YouTube scan/search entry points must hydrate persisted Research quota before dispatching requests',
    );
    assert.ok(
      layoutSrc.includes('flushResolvedPhotosNow') &&
        layoutSrc.includes("window.addEventListener('pagehide'") &&
        layoutSrc.includes("document.addEventListener('visibilitychange'"),
      'RootLayout must flush Research and Resolved Photos on both native background and Web pagehide/visibilitychange',
    );
    assert.equal(
      newsImgSrc.match(/evictResolvedPhoto\(key\);\s*\n\s*schedulePersistResolvedPhotos\(\);/g)
        ?.length ?? 0,
      3,
      'NewsStoryImage must schedule persistence whenever evicting a failed or invalid pinned photo',
    );
    assert.ok(
      readerSrc.includes('commitNoteDraftIfChanged') &&
        readerSrc.includes('handleCloseModal') &&
        annEditorSrc.includes('editingNoteRef.current && !committingRef.current'),
      'ArticleReaderModal and AnnotationEditor must flush dirty note drafts on close or unmount',
    );
    assert.ok(
      playerSrc.includes('if (exitFullscreenRef.current === exitFullscreen)') &&
        playerSrc.includes('fullscreenRef.current = false;'),
      'VideoPlayerModal must reset fullscreenRef on unmount and guard exitFullscreenRef cleanup',
    );
    assert.ok(
      !channelSrc.includes('idx}-${pair.firstTitle}') &&
        channelSrc.includes('seenPairKeys.get(baseKey)'),
      'channel-analyzer.tsx RelatedTitlePairsPanel must use duplicate-safe keys without array index',
    );
  });

  function requestInputToUrl(input: RequestInfo | URL): string {
    return typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  }

  void test('online-translate audit — POST for long Google GTX text and reject MyMemory HTTP-200 warning/error/quota payloads', async () => {
    const originalFetch = globalThis.fetch;
    try {
      // 1. Short text uses GET; long text uses POST with form-urlencoded body.
      const seenRequests: { url: string; method: string; body?: string; contentType?: string }[] =
        [];
      globalThis.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        seenRequests.push({
          url: requestInputToUrl(input),
          method: init?.method ?? 'GET',
          body: typeof init?.body === 'string' ? init.body : undefined,
          contentType: headers.get('content-type') ?? undefined,
        });
        return new Response(JSON.stringify([[['سلام فضا']]]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      };

      const shortOut = await translateSingleOnline('Hello space');
      assert.equal(shortOut, 'سلام فضا');
      assert.equal(seenRequests[0]?.method, 'GET');
      assert.ok(seenRequests[0]?.url.includes('q=Hello%20space'));

      const longText = 'Spaceflight telemetry report '.repeat(85);
      const longOut = await translateSingleOnline(longText);
      assert.equal(longOut, 'سلام فضا');
      assert.equal(seenRequests[1]?.method, 'POST');
      assert.equal(seenRequests[1]?.contentType, 'application/x-www-form-urlencoded;charset=UTF-8');
      assert.ok(seenRequests[1]?.body?.startsWith('q='));
      assert.ok(!seenRequests[1]?.url.includes('q='));

      // 2. When Google GTX fails, HTTP-200 MyMemory warning/error/quota payloads must throw (never cached as translation).
      const badPayloads = [
        {
          responseStatus: 200,
          responseData: {
            translatedText: 'MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS FOR TODAY.',
          },
        },
        {
          responseStatus: 200,
          quotaFinished: true,
          responseData: { translatedText: 'سلام' },
        },
        {
          responseStatus: '429',
          responseData: { translatedText: 'سلام' },
        },
        {
          responseStatus: 200,
          responseData: { translatedText: 'QUERY LENGTH LIMIT EXCEEDED. MAX ALLOWED QUERY : 500' },
        },
        {
          responseStatus: 200,
          responseData: { translatedText: 'INVALID TARGET LANGUAGE' },
        },
      ];

      for (const payload of badPayloads) {
        globalThis.fetch = async (input: RequestInfo | URL) => {
          const url = requestInputToUrl(input);
          if (url.includes('translate.googleapis.com')) {
            return new Response('bad gateway', { status: 400 });
          }
          return new Response(JSON.stringify(payload), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          });
        };

        await assert.rejects(() => translateSingleOnline('NASA launches new rover'));
      }
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  void test('network audit — feedText retry-delay abort rejects with AbortError name', async () => {
    const originalFetch = globalThis.fetch;
    const ctrl = new AbortController();
    let calls = 0;
    try {
      globalThis.fetch = async () => {
        calls += 1;
        setTimeout(() => ctrl.abort(), 15);
        return new Response('temporarily unavailable', { status: 503 });
      };

      await assert.rejects(
        () =>
          feedText('https://retry-abort.example.test/rss.xml', ctrl.signal, {
            retries: 1,
            timeout: 2000,
          }),
        (err: unknown) =>
          err instanceof Error && err.name === 'AbortError' && err.message === 'Aborted',
      );
      assert.equal(calls, 1);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  void test('final audit pass — zero-view summary, multi-day ISO durations, AbortError naming, and maintenance escalation reset', async () => {
    // 1. Zero-view / invalid-date channels must report null bestDayOfWeek / bestHourUTC (never Sunday / 0).
    const zeroSummary = computeChannelSummary([
      makeChannelVideoRow({ videoId: 'z1', viewCount: 0, publishedAt: '2026-06-01T12:00:00Z' }),
      makeChannelVideoRow({ videoId: 'z2', viewCount: 0, publishedAt: 'invalid-date' }),
    ]);
    assert.equal(zeroSummary.bestDayOfWeek, null);
    assert.equal(zeroSummary.bestHourUTC, null);

    const invalidDateSummary = computeChannelSummary([
      makeChannelVideoRow({ videoId: 'd1', viewCount: 5000, publishedAt: 'not-a-date' }),
    ]);
    assert.equal(invalidDateSummary.bestDayOfWeek, null);
    assert.equal(invalidDateSummary.bestHourUTC, null);

    // 2. parseDurationToSeconds supports multi-day ISO durations like P1DT2H3M4S.
    assert.equal(parseDurationToSeconds('P1DT2H3M4S'), 93784);
    assert.equal(parseDurationToSeconds('P2D'), 172800);
    assert.equal(parseDurationToSeconds('P0D'), 0);
    assert.equal(parseDurationToSeconds('PT15M30S'), 930);

    // 3. Pre-aborted cancellation paths consistently reject with AbortError name.
    const aborted = new AbortController();
    aborted.abort();

    await assert.rejects(() => testKey('AIzaSyFakeKeyForAbortTest', aborted.signal), {
      name: 'AbortError',
    });
    await assert.rejects(
      () => fetchAllVideoIds(dummyFetch, 'k', 'UU1', undefined, 50, aborted.signal),
      {
        name: 'AbortError',
      },
    );
    await assert.rejects(
      () => fetchVideosByIds(dummyFetch, 'k', ['abc'], undefined, aborted.signal),
      {
        name: 'AbortError',
      },
    );
    await assert.rejects(
      () =>
        parseFeedAsync(
          '<rss version="2.0"><channel></channel></rss>',
          {
            name: 'Abort Test',
            official: true,
            site: 'https://example.org',
            feed: 'https://example.org/rss.xml',
            fallbackFeeds: [],
          },
          { signal: aborted.signal },
        ),
      { name: 'AbortError' },
    );

    // 4. storage-manager clears pendingEscalatedOptions if activeMaintenanceJob rejects.
    const [storageSrc, nativeFeedWorkerSrc, webFeedWorkerSrc] = await Promise.all([
      readFile(new URL('../lib/scout/storage-manager.ts', import.meta.url), 'utf8'),
      readFile(new URL('../lib/scout/feed-worker.native.ts', import.meta.url), 'utf8'),
      readFile(new URL('../lib/scout/feed-worker.ts', import.meta.url), 'utf8'),
    ]);
    assert.ok(
      storageSrc.includes(
        '} catch (err) {\n      pendingEscalatedOptions = null;\n      throw err;\n    }',
      ),
      'storage-manager.ts must clear pendingEscalatedOptions when activeMaintenanceJob fails',
    );
    assert.ok(
      !nativeFeedWorkerSrc.includes("new Error('Aborted'") ||
        nativeFeedWorkerSrc.includes('function makeAbortError('),
      'feed-worker.native.ts must use makeAbortError with AbortError name',
    );
    assert.ok(
      webFeedWorkerSrc.includes('function makeAbortError(') &&
        webFeedWorkerSrc.includes('req.reject(makeAbortError())'),
      'feed-worker.ts must use makeAbortError with AbortError name',
    );

    // 5. Final deep-dive fixes: SQLite single-quoted literal, Kotlin XML attr escaping, and Python upcoming format.
    const [dbNativeSrc, kotlinParserSrc, pythonScoutSrc] = await Promise.all([
      readFile(new URL('../lib/scout/db.native.ts', import.meta.url), 'utf8'),
      readFile(
        new URL(
          '../modules/scout-translation/android/src/main/java/me/bilt/scout/translation/ScoutFeedParserCore.kt',
          import.meta.url,
        ),
        'utf8',
      ),
      readFile(new URL('../tools/youtube-scout/scripts/scout.py', import.meta.url), 'utf8'),
    ]);
    assert.ok(
      dbNativeSrc.includes("COALESCE(detail, '')") && !dbNativeSrc.includes('COALESCE(detail, "")'),
      "db.native.ts must use single-quoted empty string literal in COALESCE(detail, '')",
    );
    assert.ok(
      kotlinParserSrc.includes('escapeAttr(attrVal)') &&
        kotlinParserSrc.includes('private fun escapeAttr(value: String): String'),
      'ScoutFeedParserCore.kt must escape reconstructed element attribute values',
    );
    assert.ok(
      pythonScoutSrc.includes('was_live or live_flag in ("live", "upcoming")'),
      'scout.py must classify upcoming livestreams as Live instead of Short',
    );
  });

  void test('radar & channel analyzer deep audit — day-only ISO duration, Persian ZWNJ tokenization, unique low-view buckets, and channelId-scoped topChannels', async () => {
    // 1. TubeScope fetchVideosByIds parses day-only ISO 8601 durations and rejects unanchored junk.
    const parsedVideos = await fetchVideosByIds(durationFetch, 'k', [
      'd-day',
      'd-two-days',
      'd-invalid',
    ]);
    assert.equal(parsedVideos[0]?.durationSeconds, 86400);
    assert.equal(parsedVideos[1]?.durationSeconds, 172800);
    assert.equal(parsedVideos[2]?.durationSeconds, 0);

    // 2. OpenOutlier & TubeScope preserve internal Persian ZWNJ (\u200c) and trim edge ZWNJs.
    const tokens = tokenizeTitle('\u200cمی\u200cسازم\u200c تلسکوپ جیمز وب');
    assert.equal(tokens.includes('می\u200cسازم'), true);
    assert.equal(tokens.includes('سازم'), false);

    const winningWords = winningTitleWords(
      [
        makeChannelVideoRow({
          videoId: 'fa-1',
          title: 'برنامه\u200cنویسی فضایی می\u200cشود می\u200cکند',
          outlierScore: 3,
        }),
        makeChannelVideoRow({
          videoId: 'fa-2',
          title: 'آموزش برنامه\u200cنویسی وب',
          outlierScore: 2,
        }),
      ],
      2,
    );
    assert.equal(
      winningWords.some((entry) => entry.word === 'برنامه\u200cنویسی'),
      true,
    );
    assert.equal(
      winningWords.some((entry) => entry.word === 'می\u200cشود' || entry.word === 'می\u200cکند'),
      false,
    );

    // 3. distributionBuckets deduplicates rounded edges on low-view channels with no lost videos.
    const lowBuckets = distributionBuckets(
      [
        makeChannelVideoRow({ videoId: 'lv-0', viewCount: 0 }),
        makeChannelVideoRow({ videoId: 'lv-1', viewCount: 1 }),
        makeChannelVideoRow({ videoId: 'lv-2', viewCount: 2 }),
      ],
      6,
    );
    const labels = lowBuckets.map((b) => b.label);
    assert.equal(new Set(labels).size, labels.length);
    assert.equal(
      lowBuckets.reduce((sum, b) => sum + b.count, 0),
      3,
    );

    // 4. Radar topChannels keeps distinct channelIds separate even if display names collide.
    const now = Date.parse('2026-12-10T12:00:00Z');
    const dupNameAnalysis = analyzeOpportunityVideos(
      [
        {
          id: 'dup-a',
          title: 'Artemis Launch Update',
          description: '',
          channel: 'Space Lab',
          channelId: 'UCalphachannel00000001',
          date: '2026-12-09T12:00:00Z',
          duration: '10:00',
          stats: [{ label: 'views', count: '1000' }],
        },
        {
          id: 'dup-b',
          title: 'Starship Test Flight',
          description: '',
          channel: 'Space Lab',
          channelId: 'UCbetachannel000000002',
          date: '2026-12-09T12:00:00Z',
          duration: '12:00',
          stats: [{ label: 'views', count: '2000' }],
        },
      ],
      now,
    );
    assert.equal(dupNameAnalysis.topChannels.length, 2);
    assert.deepEqual(
      dupNameAnalysis.topChannels
        .map((c) => c.channelId)
        .sort((a, b) => (a ?? '').localeCompare(b ?? '')),
      ['UCalphachannel00000001', 'UCbetachannel000000002'],
    );
  });

  void test('final audit — clearCachedTranslations preserves protected articles/videos and fc/fd hostnames stay allowed', async () => {
    const now = Date.now();
    const mem = withInMemoryAsyncStorage();
    try {
      await writeCachedTranslation({
        kind: 'story',
        itemId: 'story-keep',
        fingerprint: 'fp1',
        payloadJson: '{"title":"t"}',
        updatedAt: now,
      });
      await writeCachedTranslation({
        kind: 'article',
        itemId: 'story-keep',
        fingerprint: 'fp2',
        payloadJson: '{"title":"t","paragraphs":[]}',
        updatedAt: now,
      });
      await writeCachedTranslation({
        kind: 'video',
        itemId: 'vid-keep',
        fingerprint: 'fp3',
        payloadJson: '{"title":"t"}',
        updatedAt: now,
      });
      await writeCachedTranslation({
        kind: 'story',
        itemId: 'story-drop',
        fingerprint: 'fp4',
        payloadJson: '{"title":"t"}',
        updatedAt: now,
      });
      await writeCachedTranslation({
        kind: 'article',
        itemId: 'story-drop',
        fingerprint: 'fp5',
        payloadJson: '{"title":"t","paragraphs":[]}',
        updatedAt: now,
      });
      await writeCachedTranslation({
        kind: 'video',
        itemId: 'vid-drop',
        fingerprint: 'fp6',
        payloadJson: '{"title":"t"}',
        updatedAt: now,
      });

      await clearCachedTranslations(new Set(['story-keep']), new Set(['vid-keep']));

      assert.ok(await readCachedTranslation('story', 'story-keep'));
      assert.ok(await readCachedTranslation('article', 'story-keep'));
      assert.ok(await readCachedTranslation('video', 'vid-keep'));
      assert.equal(await readCachedTranslation('story', 'story-drop'), null);
      assert.equal(await readCachedTranslation('article', 'story-drop'), null);
      assert.equal(await readCachedTranslation('video', 'vid-drop'), null);
    } finally {
      mem.restore();
    }

    // Public hostnames starting with fc/fd must NOT be falsely rejected as IPv6 ULA.
    assert.equal(isPublicHttpUrl('https://fcdn.nasa.gov/feed.xml'), true);
    assert.equal(isPublicHttpUrl('https://fdn.example.org/rss'), true);
    assert.ok(imageProxyFallback('https://fcdn.nasa.gov/photo.jpg'));
    assert.ok(imageProxyFallback('https://fdn.example.org/photo.jpg'));

    // Actual IPv6 ULA literals MUST remain blocked.
    assert.equal(isPublicHttpUrl('http://[fc00::1]/feed.xml'), false);
    assert.equal(isPublicHttpUrl('http://[fd12:3456::1]/feed.xml'), false);
    assert.equal(isPublicHttpUrl('http://[fc::1]/feed.xml'), false);
    assert.equal(imageProxyFallback('http://[fc00::1]/photo.jpg'), null);
    assert.equal(imageProxyFallback('http://[fd12:3456::1]/photo.jpg'), null);
    assert.equal(imageProxyFallback('http://[fc::1]/photo.jpg'), null);

    const [dbNativeSrc, translationSrc, feedWorkerSrc, librarySrc, videoPlayerSrc] =
      await Promise.all([
        readFile('lib/scout/db.native.ts', 'utf8'),
        readFile('lib/scout/translation.ts', 'utf8'),
        readFile('lib/scout/feed-worker.ts', 'utf8'),
        readFile('app/tools-settings.tsx', 'utf8'),
        readFile('components/scout/VideoPlayerModal.tsx', 'utf8'),
      ]);

    assert.ok(
      dbNativeSrc.includes("(row.kind === 'story' || row.kind === 'article')") &&
        dbNativeSrc.includes("row.kind === 'video' && protectedVideoIds.has(row.item_id)"),
    );
    assert.ok(
      translationSrc.includes('LEGACY_ARTICLE_PREFIX}${id}') &&
        translationSrc.includes('LEGACY_VIDEO_PREFIX}${id}'),
    );
    assert.ok(feedWorkerSrc.includes('/^f[cd][0-9a-f]{0,2}:/.test(host)'));
    assert.ok(librarySrc.includes('clearTranslationCache(storyIds, videoIds)'));
    assert.ok(videoPlayerSrc.includes('onPress={() => reloadPlayer()}'));
  });

  void test('final audit pass — upcoming P0D broadcasts display UPCOMING instead of LIVE', () => {
    assert.equal(formatDuration('P0D'), 'LIVE');
    const [upcoming, live] = mapVideos(
      [
        {
          id: { videoId: 'upVid123456' },
          snippet: {
            title: 'Upcoming Launch',
            liveBroadcastContent: 'upcoming',
            publishedAt: '2026-12-20T12:00:00Z',
          },
        },
        {
          id: { videoId: 'lvVid123456' },
          snippet: {
            title: 'Live Launch',
            liveBroadcastContent: 'live',
            publishedAt: '2026-12-20T12:00:00Z',
          },
        },
      ],
      [
        { id: 'upVid123456', contentDetails: { duration: 'P0D' }, statistics: {} },
        { id: 'lvVid123456', contentDetails: { duration: 'P0D' }, statistics: {} },
      ],
    );
    assert.equal(upcoming.liveStatus, 'upcoming');
    assert.equal(upcoming.duration, 'UPCOMING');
    assert.equal(live.liveStatus, 'live');
    assert.equal(live.duration, 'LIVE');

    const analysis = analyzeOpportunityVideos([upcoming, live]);
    assert.equal(analysis.candidates.length, 2);
    for (const candidate of analysis.candidates) {
      assert.equal(candidate.durationSeconds, null);
      assert.equal(candidate.contentType, null);
    }
    assert.equal(analysis.lengthSplit.shortCount, 0);
    assert.equal(analysis.lengthSplit.longCount, 0);
  });

  void test('final audit pass — Radar similarPairs uses duplicate-safe keys and Python Scout labels upcoming streams', async () => {
    const radarPanelSrc = await readFile('components/scout/radar/RadarInsightsPanel.tsx', 'utf8');
    const pythonScoutSrc = await readFile('app/python-scout.tsx', 'utf8');

    assert.ok(
      radarPanelSrc.includes('seenPairKeys.get(baseKey)') &&
        radarPanelSrc.includes('`${baseKey}#${occurrence}`') &&
        radarPanelSrc.includes('key={pairKey}'),
      'RadarInsightsPanel must suffix repeated leftTitle::rightTitle keys',
    );
    assert.ok(
      pythonScoutSrc.includes("const liveState = stringField(row, 'Live').trim().toLowerCase();") &&
        pythonScoutSrc.includes(
          "liveState === 'upcoming' && rawFormat === 'Live' ? 'Upcoming' : rawFormat",
        ),
      'Python Scout must label upcoming scheduled broadcasts as Upcoming instead of Live',
    );

    // Confirm duplicate titles pairing against a third title really occur in analyzeOpportunityVideos output
    const dupAnalysis = analyzeOpportunityVideos([
      {
        id: 'dupA1234567',
        title: 'Mars Rover Discovery Today',
        description: '',
        channel: 'Space One',
        channelId: 'UC1',
        date: '2026-12-19T12:00:00Z',
        duration: '10:00',
        stats: [{ label: 'views', count: '1000' }],
      },
      {
        id: 'dupB1234567',
        title: 'Mars Rover Discovery Today',
        description: '',
        channel: 'Space Two',
        channelId: 'UC2',
        date: '2026-12-19T12:00:00Z',
        duration: '10:00',
        stats: [{ label: 'views', count: '900' }],
      },
      {
        id: 'dupC1234567',
        title: 'Mars Rover Discovery Update',
        description: '',
        channel: 'Space Three',
        channelId: 'UC3',
        date: '2026-12-19T12:00:00Z',
        duration: '10:00',
        stats: [{ label: 'views', count: '800' }],
      },
    ]);
    assert.equal(dupAnalysis.similarPairs.length, 2);
    assert.equal(dupAnalysis.similarPairs[0].leftTitle, dupAnalysis.similarPairs[1].leftTitle);
    assert.equal(dupAnalysis.similarPairs[0].rightTitle, dupAnalysis.similarPairs[1].rightTitle);
  });

  void test('final audit pass — flushResolvedPhotosNow persists concurrent dirty updates and imageProxyFallback blocks reserved hosts', async () => {
    const mem = withInMemoryAsyncStorage();
    const baseSetItem = AsyncStorage.setItem;
    const writes: string[] = [];
    const gate = {
      started: () => undefined as void,
      release: () => undefined as void,
    };
    const firstWriteStarted = new Promise<void>((resolve) => {
      gate.started = resolve;
    });

    clearResolvedPhotos();
    try {
      await new Promise<void>((resolve) => {
        if (areResolvedPhotosReady()) {
          resolve();
          return;
        }
        const unsub = subscribeResolvedPhotos(() => {
          unsub();
          resolve();
        });
        ensureResolvedPhotosHydrated();
      });

      AsyncStorage.setItem = async (key: string, val: string) => {
        if (key === 'scout:db:meta:resolved_photos_v1') {
          writes.push(val);
          if (writes.length === 1) {
            gate.started();
            await new Promise<void>((resolve) => {
              gate.release = resolve;
            });
          }
        }
        await baseSetItem(key, val);
      };

      rememberResolvedPhoto('story:race-1', {
        uri: 'https://cdn.example.test/one.jpg',
        width: 1200,
        height: 675,
      });
      schedulePersistResolvedPhotos();
      const flush1 = flushResolvedPhotosNow();

      await firstWriteStarted;
      assert.equal(writes.length, 1);
      assert.ok(writes[0]?.includes('story:race-1'));
      assert.ok(!writes[0]?.includes('story:race-2'));

      rememberResolvedPhoto('story:race-2', {
        uri: 'https://cdn.example.test/two.jpg',
        width: 1200,
        height: 675,
      });
      schedulePersistResolvedPhotos();
      const flush2 = flushResolvedPhotosNow();

      gate.release();
      await Promise.all([flush1, flush2]);

      assert.equal(writes.length, 2);
      const persisted = mem.store.get('scout:db:meta:resolved_photos_v1') ?? '';
      assert.ok(persisted.includes('story:race-1'));
      assert.ok(persisted.includes('story:race-2'));
    } finally {
      AsyncStorage.setItem = baseSetItem;
      clearResolvedPhotos();
      mem.restore();
    }

    // imageProxyFallback must reject IPv6 link-local siblings, multicast, .localhost subdomains, and trailing dots.
    assert.equal(imageProxyFallback('http://[fe81::1]/a.jpg'), null);
    assert.equal(imageProxyFallback('http://[ff02::1]/a.jpg'), null);
    assert.equal(imageProxyFallback('http://sub.localhost/a.jpg'), null);
    assert.equal(imageProxyFallback('http://localhost./a.jpg'), null);
    assert.ok(imageProxyFallback('https://images.nasa.gov/photo.jpg'));
  });

  void test('final audit — Prompt Studio isolates per-project drafts and DeskUI Action styles Persian labels cleanly', async () => {
    const [studioSrc, deskUiSrc] = await Promise.all([
      readFile(new URL('../components/scout/ProjectPromptStudio.tsx', import.meta.url), 'utf8'),
      readFile(new URL('../components/scout/DeskUI.tsx', import.meta.url), 'utf8'),
    ]);
    assert.ok(
      studioSrc.includes('projectStudioPrefsByProject[project.id]') &&
        studioSrc.includes('const customFocus =') &&
        studioSrc.includes('const selectedAngle =') &&
        studioSrc.includes('s.byProject[project.id]') &&
        studioSrc.includes('const scriptCheckInput = projectRuntime.scriptCheckInput'),
      'ProjectPromptStudio must isolate draft focus, Phase 2 title, and AI test script per project.id',
    );
    assert.ok(
      deskUiSrc.includes('actionLabelFa') && deskUiSrc.includes('hasPersianScript(title)'),
      'DeskUI Action must apply Persian RTL Vazirmatn styling when title contains Persian script',
    );
  });

  function asRecord(val: unknown): Record<string, unknown> {
    if (!val || typeof val !== 'object' || Array.isArray(val)) {
      assert.fail('Expected plain object');
    }
    return Object.fromEntries(Object.entries(val));
  }

  function asStringRecord(val: unknown): Record<string, string> {
    const rec = asRecord(val);
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(rec)) {
      if (typeof v !== 'string') {
        assert.fail(`Expected string value for ${k}`);
      }
      out[k] = v;
    }
    return out;
  }

  void test('CI lockfile parity — package-lock.json root manifest matches package.json for npm ci', async () => {
    const [pkgRaw, lockRaw] = await Promise.all([
      readFile(new URL('../package.json', import.meta.url), 'utf8'),
      readFile(new URL('../package-lock.json', import.meta.url), 'utf8'),
    ]);
    const pkg = asRecord(JSON.parse(pkgRaw) as unknown);
    const lock = asRecord(JSON.parse(lockRaw) as unknown);
    const packages = asRecord(lock.packages);
    const rootLock = asRecord(packages['']);
    const pkgVersion = pkg.version;
    if (typeof pkgVersion !== 'string') assert.fail('Expected string package version');
    assert.equal(lock.version, pkgVersion);
    assert.equal(rootLock.version, pkgVersion);
    const pkgDeps = asStringRecord(pkg.dependencies);
    const pkgDevDeps = asStringRecord(pkg.devDependencies);
    assert.deepEqual(asStringRecord(rootLock.dependencies), pkgDeps);
    assert.deepEqual(asStringRecord(rootLock.devDependencies), pkgDevDeps);
    for (const [dep, spec] of Object.entries(pkgDeps)) {
      const locked = asRecord(packages[`node_modules/${dep}`]);
      const lockedVersion = locked.version;
      if (typeof lockedVersion !== 'string') {
        assert.fail(`package-lock.json must lock node_modules/${dep}`);
      }
      if (/^\d+\.\d+\.\d+$/.test(spec)) {
        assert.equal(lockedVersion, spec, `Exact dependency ${dep} must match lockfile version`);
      } else if (spec.startsWith('~')) {
        const [maj, min, patch] = spec.slice(1).split('.').map(Number);
        const [lmaj, lmin, lpatch] = lockedVersion.split('.').map(Number);
        assert.equal(lmaj, maj, `${dep} major mismatch in lockfile`);
        assert.equal(lmin, min, `${dep} minor mismatch in lockfile`);
        assert.ok((lpatch ?? 0) >= (patch ?? 0), `${dep} locked patch ${lockedVersion} < ${spec}`);
      }
    }
  });
})();

// --- Remediation ---
(() => {
  function makeVideo(id: string, title: string, channel = 'ExoLab', views = 150_000): Video {
    return {
      id,
      title,
      description: `${title} astronomy analysis`,
      channel,
      channelId: 'UCEXOLAB0000000000000001',
      image: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      date: '2026-10-01T00:00:00Z',
      duration: '12:00',
      stats: [
        { label: 'views', count: String(views) },
        { label: 'likes', count: String(Math.round(views * 0.04)) },
        { label: 'comments', count: String(Math.round(views * 0.003)) },
      ],
    };
  }

  function makePlan(fp: string): EngineExecutionPlan {
    return {
      rationaleFa: 'تست رگرسیون',
      source: 'external_ai_validated',
      approvedRequestId: 'plan_req_1',
      approvedFingerprint: fp,
      approvedResearchFingerprint: fp,
      youtubeSearch: {
        query: 'K2-18b DMS JWST',
        order: 'relevance',
        duration: 'medium',
        days: 365,
        count: 10,
        language: 'en',
        region: '',
        definition: 'any',
        caption: 'any',
        eventType: 'any',
      },
      opportunityRadar: {
        query: 'K2-18b biosignature',
        order: 'viewCount',
        duration: 'any',
        days: 365,
        count: 10,
        language: 'en',
        region: '',
      },
      pythonScout: {
        enabled: false,
        topic: 'K2-18b DMS',
        since: 'year',
        length: 'any',
        sort: 'breakout',
        maxResults: 10,
      },
      channelAnalyzerTargets: ['@exolab'],
      videoIntelEnabled: false,
      videoIntelMaxVideos: 0,
      externalWebResearchQueries: [],
      warnings: [],
    };
  }

  function makeSession(
    fp: string,
    overrides?: Partial<ExternalResearchSession>,
  ): ExternalResearchSession {
    return {
      topic: 'K2-18b DMS Spectra',
      workflowState: 'ready_for_prompt',
      resolvedPillar: 'worlds_beyond_earth',
      resolvedNarrativeMode: 'investigation',
      selectedCosyCodes: ['A', 'B', 'G', 'N', 'F', 'Q'],
      roundsCompleted: 1,
      sufficiencyMet: true,
      sufficiencyStatus: 'sufficient',
      sufficiencyReason: 'OK',
      projectFingerprint: fp,
      researchFingerprint: fp,
      plan: makePlan(fp),
      audit: {
        qualityPassed: true,
        refinementNeeded: false,
        completenessNoteFa: 'OK',
        engineCoverage: [],
        acceptedVideos: [],
        acceptedChannels: [],
        rejectedItems: [],
        crossEngineInsights: [],
        channelInsights: [],
        titleAndHookSignals: [],
        scienceGaps: [],
        productionResearchNeeds: [],
        missingRequirements: [],
        candidateAngles: [],
        factClaims: [],
        webFindings: [],
      },
      externalSources: [],
      searchQueries: [],
      counts: {
        youtubeRaw: 5,
        youtubeAccepted: 1,
        radarRaw: 3,
        radarAccepted: 0,
        pythonRaw: 0,
        pythonAccepted: 0,
        channelsRaw: 1,
        channelsAccepted: 1,
        webSources: 2,
        externalSourcesAccepted: 2,
        invalidRefsRejected: 0,
        localRuns: 1,
        cachedRuns: 0,
        failedRuns: 0,
      },
      completedAt: '2026-12-28T00:00:00Z',
      ...overrides,
    };
  }

  function makeFiveVideoSnapshot(): FourEngineResearchSnapshot {
    const vids = Array.from({ length: 5 }, (_, i) =>
      makeVideo(`k2vid00000${i + 1}`, `K2-18b JWST Spectrum Analysis Part ${i + 1}`),
    );
    const snap = buildFourEngineSnapshot({
      collectedAt: '2026-12-28T00:00:00Z',
      youtubeQuery: 'K2-18b DMS JWST',
      youtubeVideos: vids,
      radarQuery: 'K2-18b biosignature',
      radarAnalysis: analyzeOpportunityVideos(vids.slice(0, 3)),
      pythonResponse: null,
      channelAnalyses: [],
    });
    snap.channelAnalyzer = {
      status: 'ok',
      targetIds: ['UCEXOLAB0000000000000001'],
      retrievedAt: '2026-12-28T00:00:00Z',
      fromCache: false,
      totalAvailable: 1,
      includedCount: 1,
      omittedCount: 0,
      channels: [
        {
          channelId: 'UCEXOLAB0000000000000001',
          title: 'ExoLab',
          subscriberCount: 50_000,
          medianViews: 80_000,
          meanViews: 100_000,
          uploadsPerMonth: 4,
          sampleSize: 15,
          sampleConfidence: 'medium',
          winningTitleWords: ['k2-18b', 'jwst', 'spectrum'],
          titlePatterns: ['Why {topic}'],
          topTags: ['jwst', 'exoplanet'],
          bestTimes: [{ day: 'Tue', hourUtc: 15, medianViews: 80_000 }],
          topOutliers: [],
          retrievedAt: '2026-12-28T00:00:00Z',
        },
      ],
      errors: [],
    };
    return snap;
  }

  void test('RT-1: rejectedCount inflation is tracked and blocked at evaluateLocalCompletenessGate', () => {
    const snap = makeFiveVideoSnapshot();
    const fp = 'fp_rt1_01';
    const res = validateAndImportCurationResponse({
      rawText: JSON.stringify({
        packageType: 'mohsen-scout-external-ai-response',
        schemaVersion: '2.0.0',
        requestId: 'rt1_req_01',
        projectFingerprint: fp,
        stage: 'curation',
        roundIndex: 1,
        qualityPassed: true,
        refinementNeeded: false,
        completenessNoteFa: 'done',
        engineCoverage: [
          {
            engineId: 'youtubeSearch',
            receivedCount: 5,
            relevantCount: 1,
            rejectedCount: 4,
            note: 'dropped 4',
          },
          {
            engineId: 'opportunityRadar',
            receivedCount: 3,
            relevantCount: 0,
            rejectedCount: 3,
            note: 'dropped 3',
          },
          {
            engineId: 'pythonScout',
            receivedCount: 0,
            relevantCount: 0,
            rejectedCount: 0,
            note: 'web',
          },
          {
            engineId: 'channelAnalyzer',
            receivedCount: 1,
            relevantCount: 1,
            rejectedCount: 0,
            note: 'ok',
          },
        ],
        selectedRecords: [
          {
            engineId: 'youtubeSearch',
            recordId: 'k2vid000001',
            reason: 'Strong benchmark',
          },
          {
            engineId: 'channelAnalyzer',
            recordId: 'UCEXOLAB0000000000000001',
            reason: 'Strong ch',
          },
        ],
        rejectedRecords: [
          {
            engineId: 'youtubeSearch',
            recordId: 'k2vid000002',
            reason: 'Duplicate overview',
          },
        ],
        externalSources: [
          {
            title: 'NASA K2-18b Observation',
            url: 'https://science.nasa.gov/exoplanets/k2-18b/',
            publisher: 'NASA',
            sourceType: 'institutional',
            isPreprint: false,
            peerReviewed: false,
          },
          {
            title: 'Nature Astronomy K2-18b Reanalysis',
            url: 'https://www.nature.com/articles/s41550-025-00001',
            publisher: 'Nature',
            sourceType: 'peer_reviewed',
            doi: '10.1038/s41550-025-00001',
            isPreprint: false,
            peerReviewed: true,
          },
        ],
        crossEngineInsights: [],
        channelInsights: [],
        titleAndHookSignals: [],
        scienceGaps: [],
        productionResearchNeeds: [],
        missingRequirements: [],
        candidateAngles: [],
        factClaims: [],
      }),
      expectedRequestId: 'rt1_req_01',
      expectedProjectFingerprint: fp,
      snapshot: snap,
    });

    assert.equal(res.ok, true);
    assert.ok((res.audit?.unaccountedRejectedCount ?? 0) > 0);
    const gate = evaluateLocalCompletenessGate({
      snapshot: snap,
      session: makeSession(fp, {
        researchSnapshot: snap,
        externalSources: res.externalSources,
        audit: res.audit!,
      }),
      currentFingerprint: fp,
      isAndroid: false,
      hasYouTubeApiKey: true,
    });
    assert.equal(gate.status, 'incomplete');
    assert.equal(gate.sufficiencyMet, false);
  });

  void test('RT-3: arXiv sourceType normalizes to preprint and institutional without journal DOI forces peerReviewed=false', () => {
    const arxivCls = classifyScientificWebSource({
      url: 'https://arxiv.org/abs/2601.99999',
      title: 'K2-18b Reanalysis',
      sourceType: 'peer_reviewed',
      isPreprint: false,
      peerReviewed: true,
    });
    assert.equal(arxivCls.isPreprint, true);
    assert.equal(arxivCls.peerReviewed, false);
    assert.equal(arxivCls.normalizedSourceType, 'preprint');

    const stsciCls = classifyScientificWebSource({
      url: 'https://www.stsci.edu/jwst/k2-18b-release',
      title: 'STScI K2-18b Note',
      sourceType: 'institutional',
      peerReviewed: true,
    });
    assert.equal(stsciCls.peerReviewed, false);
  });

  void test('RT-4 & RT-5: off-topic NASA Mars Rover is noise on Hawking Radiation project and all 21 homonyms are covered', () => {
    const profile = buildTopicSemanticProfile('Hawking Radiation Black Hole Evaporation', '');
    const marsEval = scoreCandidateCoherence(profile, {
      title: 'NASA Mars Rover Finds Strange Rock on Jezero Crater',
      channel: 'SpaceDaily',
      durationSec: 600,
      views: 80_000,
    });
    assert.equal(marsEval.isRelevant, false);
    assert.equal(marsEval.isNoise, true);

    const requiredHomonyms = [
      'Sun',
      'Mercury',
      'Europa',
      'Titan',
      'Galaxy',
      'Corona',
      'Methuselah',
      'Venus',
      'Mars',
      'Jupiter',
      'Saturn',
      'Voyager',
      'Aurora',
      'Pluto',
      'Pulsar',
      'Nova',
      'Eclipse',
      'Horizon',
      'Roman',
      'Ariel',
      'Juice',
    ];
    for (const term of requiredHomonyms) {
      assert.equal(
        detectTopicDisambiguation(term).isAmbiguous,
        true,
        `Expected homonym rule for ${term}`,
      );
    }
  });

  void test('Persian leaks are sanitized from English buildProjectPrompt across research & story annotations', () => {
    const snap = makeFiveVideoSnapshot();
    const fp = 'fp_leak';
    const built = buildProjectPrompt({
      project: {
        id: 'proj_leak',
        name: 'K2-18b DMS Spectra',
        description: 'Investigate JWST infrared data for K2-18b.',
        createdAt: 1700000000000,
        updatedAt: 1700000000000,
        storyIds: ['s1'],
        videoIds: [],
      },
      stories: [
        {
          id: 's1',
          title: 'JWST K2-18b Observation',
          summary: 'Infrared spectrum analysis summary.',
          body: 'JWST measured transit light.',
          date: 1700000000000,
          source: 'NASA',
          official: true,
          url: 'https://science.nasa.gov/exoplanets/k2-18b/',
          publisher: 'NASA',
        },
      ],
      videos: [],
      annotations: {
        'story:s1': {
          note: 'یادداشت فارسی محرمانه نباید نشت کند',
          quotes: ['نقل قول فارسی آزمایشی'],
        },
      },
      timestampNotes: {},
      tone: 'scientific',
      targetLength: '12-15m',
      workflow: 'single',
      mode: 'long',
      researchSession: makeSession(fp, {
        researchSnapshot: snap,
        plan: {
          ...makePlan(fp),
          topicInterpretation: 'تفسیر موضوع فارسی نشتی',
          disambiguationNotes: 'ابهام‌زدایی فارسی',
          opportunityHypothesis: 'فرضیه فرصت فارسی',
        },
        externalSources: [
          {
            title: 'عنوان منبع فارسی',
            url: 'https://example.org/paper',
            publisher: 'ناشر فارسی',
            supportsClaim: 'ادعای فارسی پشتیبانی',
            caveats: 'محدودیت فارسی',
            verificationStatus: 'ai_reported_unverified',
            sourceType: 'other',
            isPreprint: false,
            peerReviewed: false,
          },
        ],
        audit: {
          acceptedVideos: [],
          acceptedChannels: [],
          rejectedItems: [],
          webFindings: [
            {
              title: 'یافته وب فارسی',
              url: 'https://science.nasa.gov/exoplanets/k2-18b/',
              sourceName: 'منبع فارسی',
              publishedOrYear: '2026',
              keyFact: 'واقعیت کلیدی فارسی',
              caveats: 'نکته فارسی',
              epistemicStatus: 'measured',
              verificationStatus: 'ai_reported_unverified',
            },
          ],
          factClaims: [
            {
              claim: 'ادعای علمی فارسی نباید وارد شود',
              epistemicStatus: 'hypothesis',
              evidenceRefs: [],
              caveats: 'تردید فارسی',
            },
          ],
          episodeBrief: {
            unfairAdvantageAngle: 'زاویه برتری فارسی',
            keyPhysicalMechanisms: ['مکانیسم فارسی'],
            commonMisconceptions: ['برداشت غلط فارسی'],
            openQuestions: ['سوال باز فارسی'],
            recommendedTitles: ['عنوان پیشنهادی فارسی'],
            recommendedHooks: ['هوک فارسی'],
            seoPrimaryKeywords: ['کلیدواژه فارسی'],
            disambiguatedSearchQueries: [],
            persianSummaryFa: 'خلاصه فارسی',
          },
          qualityPassed: true,
          completenessNoteFa: 'یادداشت فارسی',
          refinementNeeded: false,
        },
      }),
    });

    assert.equal(
      /[\u0600-\u06FF]/.test(built.prompt),
      false,
      'Prompt must have zero Persian leaks',
    );
  });

  void test('RT-6 & RT-8: multiline Phase 1 hooks are preserved and summarizeLocalJsonDraft accepts channelAnalyzer.targets', () => {
    const parsed = parsePhase1PackagingResponse(`
Option A:
Winning Title: Why K2-18b Signals Confuse Astronomers
Thumbnail Text: NOT ALIEN YET
Thumbnail Visual: Split spectrum bars over muted exoplanet limb
0–5s Spoken Hook: Line one of hook.
Line two of hook that continues seamlessly.
Recommended CosyVoice Opening Code: B
`);
    assert.equal(parsed.length, 1);
    assert.equal(
      parsed[0]?.openingHook,
      'Line one of hook. Line two of hook that continues seamlessly.',
    );

    const draft = summarizeLocalJsonDraft(
      JSON.stringify({
        packageType: 'mohsen-scout-external-ai-response',
        schemaVersion: '2.0.0',
        requestId: 'disc_req_1',
        projectFingerprint: 'fp_disc_1',
        stage: 'discovery',
        roundIndex: 1,
        youtubeSearch: { query: 'K2-18b' },
        opportunityRadar: { query: 'K2-18b' },
        pythonScout: { enabled: false },
        channelAnalyzer: { targets: ['@exolab'] },
      }),
    );
    assert.equal(draft.parsedOk, true);
    assert.equal(
      draft.issuesFa.some((msg) => msg.includes('channelCandidates')),
      false,
    );
  });

  void test('Stage D rejects humanAuthenticityScore between 40 and 49 when overallScore >= 80', () => {
    const hash = computeScriptContentHash('Sample English narration script.', '');
    const res = validateAndImportScriptAuditResponse({
      rawText: JSON.stringify({
        packageType: 'mohsen-scout-external-ai-response',
        schemaVersion: '2.0.0',
        requestId: 'aud_sym_1',
        projectFingerprint: 'fp_sym_1',
        stage: 'script_audit',
        roundIndex: 1,
        auditedContentHash: hash,
        overallScore: 84,
        humanScore: 82,
        rhythmScore: 84,
        epistemicScore: 86,
        ttsScore: 84,
        humanAuthenticityScore: 45,
        policySafetyScore: 90,
        verdictLabel: 'pass',
        summary: 'Test asymmetry',
        issues: [],
        fixPromptEn: '',
        warnings: [],
      }),
      expectedRequestId: 'aud_sym_1',
      expectedProjectFingerprint: 'fp_sym_1',
      expectedScriptContentHash: hash,
    });
    assert.equal(res.ok, false);
    assert.ok(res.errors.some((e) => e.includes('humanAuthenticityScore')));
  });

  void test('CosyVoice Fast Split/Text Normalization documented, narrative mode refined, and collectSnapshotIds scans runs[]', () => {
    assert.match(COSYVOICE_META.settingsNote, /Fast Split/i);
    assert.match(COSYVOICE_META.settingsNote, /Text Normalization/i);
    assert.match(buildSharedExactConstraintsText(), /documentary estimate/i);

    assert.equal(
      detectNarrativeMode(
        'Why Venus phosphine remains disputed after five years',
        'worlds_beyond_earth',
      ),
      'investigation',
    );
    assert.equal(
      detectNarrativeMode('Hidden storm inside Jupiter great red spot', 'worlds_beyond_earth'),
      'mechanism_scale',
    );

    const runSnap = makeFiveVideoSnapshot();
    const baseRec = runSnap.youtubeSearch.records[0];
    assert.ok(baseRec, 'Expected at least one YouTube record in fixture');
    runSnap.youtubeSearch.records = [];
    runSnap.youtubeSearch.runs = [
      {
        runIndex: 1,
        status: 'ok',
        query: 'K2-18b JWST',
        fromCache: false,
        totalAvailable: 1,
        includedCount: 1,
        omittedCount: 0,
        retrievedAt: '2026-12-28T00:00:00Z',
        records: [
          {
            ...baseRec,
            videoId: 'runVid99999',
            url: 'https://www.youtube.com/watch?v=runVid99999',
          },
        ],
      },
    ];
    runSnap.pythonScout.records = [{ video_id: 'pyVid123456', Title: 'Py Match' }];
    const matrix = buildClaimEvidenceMatrix(
      makeSession('fp_m', {
        researchSnapshot: runSnap,
        audit: {
          acceptedVideos: [],
          acceptedChannels: [],
          rejectedItems: [],
          webFindings: [],
          factClaims: [
            {
              claim: 'Run video evidence check',
              epistemicStatus: 'measured',
              evidenceRefs: ['runVid99999', 'pyVid123456'],
            },
          ],
          qualityPassed: true,
          completenessNoteFa: '',
          refinementNeeded: false,
        },
      }),
    );
    assert.equal(matrix.rows[0]?.unresolvedRefs.length, 0);
  });

  function isRecord(v: unknown): v is Record<string, unknown> {
    return typeof v === 'object' && v !== null && !Array.isArray(v);
  }

  void test('npm ci lockfile includes all cross-platform optionalDependencies, devDependencies, and resolved integrity metadata', async () => {
    const [pkgRaw, lockRaw] = await Promise.all([
      readFile(new URL('../package.json', import.meta.url), 'utf8'),
      readFile(new URL('../package-lock.json', import.meta.url), 'utf8'),
    ]);
    const pkgParsed: unknown = JSON.parse(pkgRaw);
    const lockParsed: unknown = JSON.parse(lockRaw);
    assert.ok(isRecord(pkgParsed) && isRecord(lockParsed));
    const deps = isRecord(pkgParsed.dependencies) ? pkgParsed.dependencies : {};
    const devDeps = isRecord(pkgParsed.devDependencies) ? pkgParsed.devDependencies : {};
    const packages = isRecord(lockParsed.packages) ? lockParsed.packages : {};

    for (const dep of [...Object.keys(deps), ...Object.keys(devDeps)]) {
      const entry = packages[`node_modules/${dep}`];
      assert.ok(
        isRecord(entry) && typeof entry.version === 'string' && entry.version.length > 0,
        `Missing top-level package-lock.json entry for ${dep}`,
      );
    }

    const missingOptional: string[] = [];
    const missingResolved: string[] = [];

    for (const [pkgPath, meta] of Object.entries(packages)) {
      if (!pkgPath || !isRecord(meta)) continue;
      if (
        meta.link !== true &&
        meta.inBundle !== true &&
        (typeof meta.resolved !== 'string' || typeof meta.integrity !== 'string')
      ) {
        missingResolved.push(pkgPath);
      }
      const optDeps = isRecord(meta.optionalDependencies) ? meta.optionalDependencies : {};
      for (const optName of Object.keys(optDeps)) {
        const parts = pkgPath.split('node_modules/');
        let resolvedInTree = false;
        for (let i = parts.length; i >= 1; i -= 1) {
          const base = parts.slice(0, i).join('node_modules/');
          const prefix = base && !base.endsWith('/') ? `${base}/` : base;
          const candidate = `${prefix}node_modules/${optName}`;
          if (candidate in packages) {
            resolvedInTree = true;
            break;
          }
        }
        if (!resolvedInTree) {
          missingOptional.push(`${pkgPath} -> ${optName}`);
        }
      }
    }

    assert.deepEqual(
      missingOptional,
      [],
      `Cross-platform optionalDependencies missing from package-lock.json (breaks npm ci on Node 24/npm 11): ${missingOptional.slice(0, 10).join(', ')}`,
    );
    assert.deepEqual(
      missingResolved,
      [],
      `Non-bundled package-lock.json entries missing resolved/integrity: ${missingResolved.slice(0, 10).join(', ')}`,
    );
  });
})();
