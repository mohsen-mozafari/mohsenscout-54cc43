import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { parseFeed } from '../lib/scout/feed';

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
  const src = await readFile(new URL('../app/(tabs)/youtube-search.tsx', import.meta.url), 'utf8');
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
  const nativeDbSrc = await readFile(new URL('../lib/scout/db.native.ts', import.meta.url), 'utf8');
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
    ytWebSrc.includes("command?.type === 'setFitMode'") && ytWebSrc.includes("overflow: 'hidden'"),
    'Web YouTubeEmbed must handle setFitMode and clip cover scaling cleanly',
  );
});
