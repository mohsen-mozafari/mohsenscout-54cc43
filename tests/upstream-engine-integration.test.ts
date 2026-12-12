import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { buildChannelAnalysis, resolveChannelId } from '../lib/scout/channel-analysis';
import { computeChannelSummary, computeVideoRows } from '../lib/scout/vendor/tubescope/lib/metrics';
import type { ChannelDataset, RawVideo } from '../lib/scout/vendor/tubescope/types';
import { bestTimeHeatmap, topTags, velocityLeaders, winningTitleWords } from '../lib/scout/vendor/tubescope/lib/report-insights';
import { consistencyCV, distributionBuckets, durationSplit, uploadsPerMonth, viewsSkew } from '../lib/scout/vendor/tubescope/lib/report-metrics';
import { computeMomentumScore, getScoreBand, similarityScore, summarizePatterns } from '../lib/scout/vendor/openoutlier-scoring';

function raw(overrides: Partial<RawVideo> = {}): RawVideo {
  return {
    videoId: 'video000001',
    title: 'James Webb discovers a black hole',
    publishedAt: '2026-12-01T05:00:00Z',
    viewCount: 100,
    likeCount: 10,
    commentCount: 2,
    durationSeconds: 420,
    definition: 'hd',
    caption: true,
    tags: ['NASA', 'space'],
    categoryId: '28',
    thumbnail: '',
    ...overrides,
  };
}

function makeDataset(): ChannelDataset {
  const now = new Date('2026-12-13T00:00:00Z');
  const rows = computeVideoRows([
    raw({ videoId: 'video000001', viewCount: 100, title: 'James Webb discovers black holes' }),
    raw({ videoId: 'video000002', viewCount: 1000, title: 'James Webb finds a black hole', publishedAt: '2026-12-05T05:00:00Z' }),
    raw({ videoId: 'video000003', viewCount: 10000, title: 'The biggest black hole ever found', publishedAt: '2026-12-09T05:00:00Z' }),
  ], now);
  return {
    channel: {
      id: 'UC1234567890123456789012',
      title: 'Example Space Channel',
      description: '',
      publishedAt: '2020-01-01T00:00:00Z',
      subscriberCount: 1000,
      totalViewCount: 11100,
      videoCount: 3,
      uploadsPlaylistId: 'UU123',
      thumbnail: '',
    },
    summary: computeChannelSummary(rows),
    videos: rows,
    generatedAt: now.toISOString(),
  };
}

void test('TubeScope source modules compute channel and per-video metrics', () => {
  const dataset = makeDataset();
  assert.equal(dataset.summary.medianViews, 1000);
  assert.equal(dataset.summary.totalViews, 11100);
  assert.ok(dataset.videos[2].viewsPerDay > dataset.videos[0].viewsPerDay);
  assert.ok(viewsSkew(dataset.videos) > 1);
  assert.ok(consistencyCV(dataset.videos) > 0);
  assert.ok(uploadsPerMonth(dataset.videos) > 0);
  assert.equal(distributionBuckets(dataset.videos).length, 6);
  assert.equal(durationSplit(dataset.videos).long.count, 3);
});

void test('TubeScope source insight modules calculate schedule, tags, title words and velocity', () => {
  const rows = makeDataset().videos;
  const grid = bestTimeHeatmap(rows);
  assert.equal(grid.length, 7);
  assert.equal(grid[0]!.length, 24);
  assert.equal(topTags(rows)[0]?.tag, 'NASA');
  assert.equal(winningTitleWords(rows, 3, 10)[0]?.word, 'black');
  assert.equal(velocityLeaders(rows, 1)[0]?.viewCount, 10000);
});

void test('OpenOutlier original core preserves scoring, similarity and patterns', () => {
  assert.equal(getScoreBand(10), 'fire');
  assert.equal(computeMomentumScore(2, 100, 0, 1000), 4);
  assert.ok(similarityScore('James Webb discovers black holes', 'James Webb finds black holes') > 0.3);
  assert.ok(summarizePatterns([{ title: 'James Webb discovers black holes' }, { title: 'James Webb finds black holes' }]).includes('james'));
});

void test('Channel Analyzer composes TubeScope reporting with subscriber-aware OpenOutlier ranking', () => {
  const result = buildChannelAnalysis(makeDataset());
  assert.equal(result.candidates.length, 3);
  assert.equal(result.candidates[0]?.row.videoId, 'video000003');
  assert.equal(result.candidates[0]?.band, 'fire');
  assert.ok(result.bestTimes.length > 0);
  assert.ok(result.relatedTitlePairs.length > 0);
  assert.ok(result.titlePatterns.length > 0);
});

void test('Channel resolution supports channel IDs and @handles', async () => {
  const channelId = 'UC1234567890123456789012';
  assert.equal(await resolveChannelId(channelId, 'test-key', async () => ({})), channelId);
  const resolved = await resolveChannelId('@NASA', 'test-key', async (url: string) => {
    assert.ok(url.includes('forHandle=NASA'));
    return { items: [{ id: channelId }] };
  });
  assert.equal(resolved, channelId);
});
