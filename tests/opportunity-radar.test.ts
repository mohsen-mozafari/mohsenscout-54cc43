import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { analyzeOpportunityVideos } from '../lib/scout/opportunity';
import { computeMomentumScore, getScoreBand, titleFormat } from '../lib/scout/vendor/openoutlier-scoring';
import type { Video } from '../lib/scout/youtube';

function makeVideo(id: string, title: string, views: string, date: string, likes = '400', comments = '150'): Video {
  return {
    id, title, description: '', channel: 'Test channel', date,
    stats: [{ label: 'views', count: views }, { label: 'likes', count: likes }, { label: 'comments', count: comments }],
  };
}
void test('Opportunity Radar ranks topic results using a deterministic median and momentum signal', () => {
  const now = Date.parse('2026-12-13T00:00:00.000Z');
  const videos = [
    makeVideo('video000001', '10 discoveries from the Webb telescope', '100000', new Date(now - 2 * 86400000).toISOString()),
    makeVideo('video000002', 'How NASA found a new planet', '60000', new Date(now - 86400000).toISOString()),
    makeVideo('video000003', 'A quiet look at Mars', '20000', new Date(now - 2 * 86400000).toISOString()),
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
  const future = makeVideo('video000006', 'Future video', '1000', new Date(now + 86400000).toISOString());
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
  assert.ok(layoutText.indexOf("name: 'opportunity-radar'") > layoutText.indexOf("name: 'youtube-news'"));
  assert.ok(layoutText.indexOf("name: 'opportunity-radar'") < layoutText.indexOf("name: 'youtube-search'"));
  assert.ok(tabBarText.includes("name === 'opportunity-radar'"));
  assert.ok(screenText.includes('VideoCard') && screenText.includes('VideoPlayerModal') && screenText.includes('searchVideos'));
});

void test('Opportunity Radar locks search-defining controls while a scan is in flight', async () => {
  const screenText = await readFile(new URL('../app/(tabs)/opportunity-radar.tsx', import.meta.url), 'utf8');

  const inputStart = screenText.indexOf('<Input aria-label="Opportunity topic"');
  const inputEnd = screenText.indexOf('style={styles.queryInput}', inputStart);
  assert.ok(inputStart >= 0 && inputEnd > inputStart, 'topic input should exist');
  assert.match(screenText.slice(inputStart, inputEnd), /editable={!loading}/);

  const periodStart = screenText.indexOf('<View style={styles.periodRow}>');
  const quickStart = screenText.indexOf('<View style={styles.quickRow}>', periodStart);
  assert.ok(periodStart >= 0 && quickStart > periodStart, 'period controls should exist');
  assert.match(screenText.slice(periodStart, quickStart), /isDisabled={loading}/);

  const quickEnd = screenText.indexOf('{!!error', quickStart);
  assert.ok(quickStart >= 0 && quickEnd > quickStart, 'quick topic controls should exist');
  assert.match(screenText.slice(quickStart, quickEnd), /isDisabled={loading}/);
});
