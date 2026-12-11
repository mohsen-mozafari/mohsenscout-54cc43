import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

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
  assert.ok(
    src.includes('translateArticleText(targetStoryId, story.title, paragraphs)'),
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
  assert.ok(cancelIdx > 0 && getKeyIdx > 0, 'youtube-search must cancel active requests and await getKey');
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
