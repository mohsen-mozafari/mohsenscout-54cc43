import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { bestTimeHeatmap, consistencyCV, distributionBuckets, durationSplit, median, uploadsPerMonth, viewsSkew, winningTitleWords } from '../lib/scout/vendor/tubescope-analysis';
import { similarityScore, summarizePatterns, tokenizeTitle, parseDurationToSeconds, getContentType } from '../lib/scout/vendor/openoutlier-core';

const row = (over: Partial<Parameters<typeof viewsSkew>[0][number]> = {}) => ({
  title: 'The Insane Webb Telescope Discovery', publishedAt: '2026-01-01T05:00:00Z',
  viewCount: 100, likeCount: 10, commentCount: 5, durationSeconds: 120, viewsPerDay: 10, ...over,
});
void test('TubeScope median, skew and consistency reproduce upstream metrics', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([1, 2, 3, 4]), 2.5);
  assert.equal(viewsSkew([row({ viewCount: 10 }), row({ viewCount: 10 }), row({ viewCount: 1000 })]), 34);
  assert.equal(consistencyCV([row({ viewCount: 100 }), row({ viewCount: 100 })]), 0);
});
void test('TubeScope distribution, cadence, duration split and heatmap preserve upstream behavior', () => {
  const rows = [0, 5, 50, 500, 5000, 50000].map((viewCount) => row({ viewCount }));
  const buckets = distributionBuckets(rows, 6);
  assert.equal(buckets.length, 6);
  assert.equal(buckets.reduce((sum, bucket) => sum + bucket.count, 0), 6);
  const split = durationSplit([row({ durationSeconds: 30, viewCount: 100 }), row({ durationSeconds: 600, viewCount: 50 })]);
  assert.equal(split.shorts.medianViews, 100);
  assert.equal(split.long.medianViews, 50);
  assert.ok(uploadsPerMonth([row(), row({ publishedAt: '2026-02-01T00:00:00Z' })]) > 1.5);
  const heat = bestTimeHeatmap([row(), row({ viewCount: 300 })]);
  assert.equal(heat.length, 7);
  assert.equal(heat[4][5], 200);
  assert.doesNotThrow(() => bestTimeHeatmap([row({ publishedAt: 'invalid-date' })]));
});
void test('TubeScope winning title words are deterministic and markup-safe', () => {
  const words = winningTitleWords([
    { ...row(), outlierScore: 9 }, { ...row({ title: '<img src=x onerror=alert(1)> hack' }), outlierScore: 8 },
  ]);
  assert.ok(words.some((item) => item.word === 'insane'));
  assert.ok(words.every((item) => /^[a-z0-9]+$/.test(item.word)));
});
void test('OpenOutlier core title similarity, tokenization and duration helpers are ported', () => {
  assert.ok(similarityScore('How I made money with AI', 'How creators make money using AI') > 0.2);
  assert.deepEqual(tokenizeTitle('YouTube video about black holes'), ['black', 'holes']);
  assert.deepEqual(summarizePatterns([{ title: 'Black holes explained' }, { title: 'Black holes today' }]).slice(0, 1), ['black']);
  assert.equal(parseDurationToSeconds('PT2M45S'), 165);
  assert.equal(getContentType(165), 'short');
  assert.equal(getContentType(400), 'long');
});
