import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { analyzeOpportunityVideos } from '../lib/scout/opportunity';
import {
  computeMomentumScore,
  getScoreBand,
  titleFormat,
} from '../lib/scout/vendor/openoutlier-scoring';
import { extractYouTubeVideoId, type Video } from '../lib/scout/youtube';

function makeVideo(
  id: string,
  title: string,
  views: string,
  date: string,
  likes = '400',
  comments = '150',
): Video {
  return {
    id,
    title,
    description: '',
    channel: 'Test channel',
    date,
    stats: [
      { label: 'views', count: views },
      { label: 'likes', count: likes },
      { label: 'comments', count: comments },
    ],
  };
}
void test('Opportunity Radar ranks topic results using a deterministic median and momentum signal', () => {
  const now = Date.parse('2026-12-13T00:00:00.000Z');
  const videos = [
    makeVideo(
      'video000001',
      '10 discoveries from the Webb telescope',
      '100000',
      new Date(now - 2 * 86400000).toISOString(),
    ),
    makeVideo(
      'video000002',
      'How NASA found a new planet',
      '60000',
      new Date(now - 86400000).toISOString(),
    ),
    makeVideo(
      'video000003',
      'A quiet look at Mars',
      '20000',
      new Date(now - 2 * 86400000).toISOString(),
    ),
  ];
  const result = analyzeOpportunityVideos(videos, now);
  assert.equal(result.analyzedVideos, 3);
  assert.equal(result.medianViews, 60000);
  assert.equal(result.scoredVideos, 3);
  assert.equal(result.candidates[0]?.video.id, 'video000001');
  assert.ok(Math.abs((result.candidates[0]?.relativeToMedian ?? 0) - 100000 / 60000) < 0.000001);
  assert.equal(result.candidates[0]?.band, 'hot');
  assert.equal(result.titleFormats['number-led'], 1);
  assert.equal(result.titleFormats['how-to'], 1);
  assert.equal(result.titleFormats.statement, 1);
});
void test('Opportunity Radar excludes zero, missing, malformed, and future-dated metrics from scoring', () => {
  const now = Date.parse('2026-12-13T00:00:00.000Z');
  const zero = makeVideo('video000004', 'Zero views', '0', new Date(now - 86400000).toISOString());
  const malformed = {
    ...makeVideo('video000005', 'Malformed views', '12', new Date(now - 86400000).toISOString()),
    stats: [{ label: 'views', count: 'not-a-number' }],
  };
  const future = makeVideo(
    'video000006',
    'Future video',
    '1000',
    new Date(now + 86400000).toISOString(),
  );
  const result = analyzeOpportunityVideos([zero, malformed, future], now);
  assert.equal(result.medianViews, 0);
  assert.equal(result.scoredVideos, 0);
  assert.ok(result.candidates.every((candidate) => candidate.momentumScore === null));
  assert.ok(result.candidates.every((candidate) => candidate.engagementRatePct === null));
});
void test('OpenOutlier score bands and momentum formula preserve upstream thresholds', () => {
  assert.equal(getScoreBand(4.999), 'warm');
  assert.equal(getScoreBand(5), 'hot');
  assert.equal(getScoreBand(10), 'fire');
  assert.equal(computeMomentumScore(2, 100, 0, 1000), 4);
});
void test('OpenOutlier title-format categories are preserved', () => {
  assert.equal(titleFormat('12 things about Mars'), 'number-led');
  assert.equal(titleFormat('What did Webb find?'), 'question');
  assert.equal(titleFormat('How NASA tracks asteroids'), 'how-to');
  assert.equal(titleFormat('I discovered a strange signal'), 'personal-story');
  assert.equal(titleFormat('The next mission to Mars'), 'statement');
});
void test('Opportunity Radar is the centre tab and reuses the established video card and player', async () => {
  const [layoutText, tabBarText, screenText] = await Promise.all([
    readFile(new URL('../app/(tabs)/_layout.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../components/scout/LiquidGlassTabBar.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/(tabs)/opportunity-radar.tsx', import.meta.url), 'utf8'),
  ]);
  assert.ok(
    layoutText.indexOf("name: 'opportunity-radar'") > layoutText.indexOf("name: 'youtube-news'"),
  );
  assert.ok(
    layoutText.indexOf("name: 'opportunity-radar'") < layoutText.indexOf("name: 'youtube-search'"),
  );
  assert.ok(tabBarText.includes("name === 'opportunity-radar'"));
  assert.ok(
    screenText.includes('VideoCard') &&
      screenText.includes('VideoPlayerModal') &&
      screenText.includes('searchVideos'),
  );
});

void test('Opportunity Radar locks search-defining controls while a scan is in flight', async () => {
  const screenText = await readFile(
    new URL('../app/(tabs)/opportunity-radar.tsx', import.meta.url),
    'utf8',
  );

  const inputStart = screenText.indexOf('aria-label="Opportunity topic"');
  const inputEnd = screenText.indexOf('style={styles.queryInput}', inputStart);
  assert.ok(inputStart >= 0 && inputEnd > inputStart, 'topic input should exist');
  assert.match(screenText.slice(inputStart, inputEnd), /editable={!loading}/);

  assert.match(screenText, /pointerEvents=\{loading \? 'none' : 'auto'\}/);
  assert.doesNotMatch(screenText, /QUICK_TOPICS/);
  assert.doesNotMatch(screenText, /useState\('James Webb Space Telescope'\)/);
});

void test('Opportunity Radar, Channel Analyzer, and Python Scout filter count and display rules', async () => {
  const [radarText, channelText, pythonText] = await Promise.all([
    readFile(new URL('../app/(tabs)/opportunity-radar.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/channel-analyzer.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/python-scout.tsx', import.meta.url), 'utf8'),
  ]);

  // Radar filter count excludes sortMode, searchOrder, and sampleCount
  assert.ok(
    radarText.includes('const activeFilterCount = scanFilterCount + resultFilterCount;') &&
      !radarText.includes("sortMode !== 'momentum' ? 1 : 0") &&
      !radarText.includes('sampleCount !== DEFAULT_RADAR_COUNT ? 1 : 0') &&
      !radarText.includes('searchOrder !== DEFAULT_RADAR_ORDER ? 1 : 0'),
    'Radar activeFilterCount must count only filtering criteria, excluding sortMode and sampleCount',
  );

  // Radar active strip renders only when results are actually filtered down
  assert.ok(
    radarText.includes('filteredCandidates.length < analysis.analyzedVideos'),
    'Radar active summary strip must be hidden when zero items are filtered out',
  );

  // Channel Analyzer removes arbitrary 30-item slice cap
  assert.ok(
    !channelText.includes('return sorted.slice(0, 30);'),
    'Channel Analyzer must not cap breakout candidates at 30 items',
  );

  // Channel Analyzer activeFilterCount excludes sortMode
  assert.ok(
    channelText.includes('const activeFilterCount =') &&
      !channelText.includes("(sortMode !== 'momentum' ? 1 : 0);"),
    'Channel Analyzer activeFilterCount must exclude sortMode',
  );

  // Channel Analyzer header label only shows "of X" when filtered down
  assert.ok(
    channelText.includes('activeFilterCount > 0 && candidateCount < analysis.candidates.length'),
    'Channel Analyzer must only display "of total" when candidates are actually filtered',
  );

  // Python Scout activeFilterCount counts only filtering criteria (since and length), excluding sort and maxResults
  assert.ok(
    pythonText.includes('const activeFilterCount =') &&
      !pythonText.includes('(sort !== DEFAULT_SORT ? 1 : 0)') &&
      !pythonText.includes('(maxResults !== DEFAULT_MAX_RESULTS ? 1 : 0)'),
    'Python Scout activeFilterCount must exclude sort and maxResults',
  );
});

void test('extractYouTubeVideoId avoids plain 11-char English search words while keeping real IDs and URLs', () => {
  assert.equal(extractYouTubeVideoId('Spaceflight'), undefined);
  assert.equal(extractYouTubeVideoId('Exploration'), undefined);
  assert.equal(extractYouTubeVideoId('Documentary'), undefined);
  assert.equal(extractYouTubeVideoId('earth-orbit'), undefined);
  assert.equal(extractYouTubeVideoId('dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(extractYouTubeVideoId('video000001'), 'video000001');
  assert.equal(extractYouTubeVideoId('_OBlgSz8sSM'), '_OBlgSz8sSM');
  assert.equal(extractYouTubeVideoId('https://youtu.be/Spaceflight'), 'Spaceflight');
  assert.equal(extractYouTubeVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
});

void test('analyzeOpportunityVideos deduplicates repeated video IDs before scoring', () => {
  const now = Date.parse('2026-12-13T00:00:00.000Z');
  const dupA = makeVideo(
    'dup00000001',
    '10 signals',
    '10000',
    new Date(now - 86400000).toISOString(),
  );
  const dupB = makeVideo(
    'dup00000001',
    '10 signals',
    '999999',
    new Date(now - 86400000).toISOString(),
  );
  const other = makeVideo(
    'vid00000002',
    'How it works',
    '20000',
    new Date(now - 86400000).toISOString(),
  );

  const result = analyzeOpportunityVideos([dupA, dupB, other], now);
  assert.equal(result.analyzedVideos, 2);
  assert.equal(result.candidates.length, 2);
  assert.equal(result.candidates[0]?.video.id, 'vid00000002');
});

void test('Filter count badges sit outside PressableFeedback with unclipped wrapper styles across all search screens', async () => {
  const paths = [
    '../app/(tabs)/opportunity-radar.tsx',
    '../app/channel-analyzer.tsx',
    '../app/python-scout.tsx',
    '../app/(tabs)/youtube-search.tsx',
  ];
  const sources = await Promise.all(
    paths.map(async (rel) => [rel, await readFile(new URL(rel, import.meta.url), 'utf8')] as const),
  );

  for (const [rel, src] of sources) {
    assert.ok(
      src.includes('styles.filterBtnWrap'),
      `${rel} must wrap filter button in filterBtnWrap`,
    );
    const badgeIdx = src.indexOf('style={styles.filterBadge}');
    const closeBtnIdx = src.lastIndexOf('</PressableFeedback>', badgeIdx);
    const openBtnIdx = src.lastIndexOf('<PressableFeedback', badgeIdx);
    assert.ok(
      badgeIdx > 0 && closeBtnIdx > openBtnIdx,
      `${rel} must place filterBadge outside </PressableFeedback> so native ripple/overflow does not clip it`,
    );
  }
});

void test('analyzeOpportunityVideos preserves channelId in topChannels and Radar wires creator handoff', async () => {
  const now = Date.parse('2026-12-13T00:00:00.000Z');
  const v1: Video = {
    ...makeVideo(
      'chvid000001',
      'JWST deep field 2026',
      '80000',
      new Date(now - 86400000).toISOString(),
    ),
    channel: 'Space Lab',
    channelId: 'UCspaceLab123456789012',
  };
  const v2: Video = {
    ...makeVideo(
      'chvid000002',
      'Mars sample return update',
      '45000',
      new Date(now - 2 * 86400000).toISOString(),
    ),
    channel: 'Space Lab',
    channelId: 'UCspaceLab123456789012',
  };
  const result = analyzeOpportunityVideos([v1, v2], now);
  assert.equal(result.topChannels[0]?.channel, 'Space Lab');
  assert.equal(result.topChannels[0]?.channelId, 'UCspaceLab123456789012');

  const [insightsSrc, radarSrc, channelSrc] = await Promise.all([
    readFile(new URL('../components/scout/radar/RadarInsightsPanel.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/(tabs)/opportunity-radar.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/channel-analyzer.tsx', import.meta.url), 'utf8'),
  ]);
  assert.ok(insightsSrc.includes('ch.channelId') && insightsSrc.includes('onOpenChannelAnalyzer('));
  assert.ok(radarSrc.includes('channelQuery'));
  assert.ok(channelSrc.includes('useLocalSearchParams') && channelSrc.includes('channelQuery'));
});

void test('Opportunity Radar async hydration restores savedAt into scannedAt for accurate baseline velocity', async () => {
  const radarSrc = await readFile(
    new URL('../app/(tabs)/opportunity-radar.tsx', import.meta.url),
    'utf8',
  );
  const effectIdx = radarSrc.indexOf('setHydratedFrom(lastRadarSearch.savedAt)');
  assert.ok(effectIdx > 0, 'Async hydration effect must exist');
  const tail = radarSrc.slice(effectIdx, effectIdx + 900);
  assert.ok(
    tail.includes('setScannedAt(lastRadarSearch.savedAt)'),
    'Async hydration effect must restore scannedAt from lastRadarSearch.savedAt',
  );
});
