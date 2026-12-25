import { strict as assert } from 'node:assert';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  buildChannelTrendSeries,
  buildDistributionChartBars,
  buildUploadHeatmapMatrix,
} from '../lib/scout/channel-charts';
import { getScoutPalette } from '../lib/scout/theme';
import { computeChannelSummary, computeVideoRows } from '../lib/scout/vendor/tubescope/lib/metrics';
import { winningTitleWords } from '../lib/scout/vendor/tubescope/lib/report-insights';
import {
  distributionBuckets,
  durationSplit,
} from '../lib/scout/vendor/tubescope/lib/report-metrics';
import type { RawVideo, VideoRow } from '../lib/scout/vendor/tubescope/types';

function makeRow(
  videoId: string,
  title: string,
  publishedAt: string,
  viewCount: number,
  overrides: Partial<VideoRow> = {},
): VideoRow {
  return {
    videoId,
    title,
    publishedAt,
    viewCount,
    likeCount: Math.round(viewCount * 0.05),
    commentCount: Math.round(viewCount * 0.004),
    durationSeconds: 420,
    definition: 'hd',
    caption: false,
    tags: [],
    categoryId: '28',
    thumbnail: '',
    ageDays: 10,
    viewsPerDay: viewCount / 10,
    engagementRate: 0.054,
    likeRatio: 0.05,
    outlierScore: 1,
    viewsAvailable: true,
    likesAvailable: true,
    commentsAvailable: true,
    ...overrides,
  };
}

async function listTsFiles(dirUrl: URL): Promise<string[]> {
  const entries = await readdir(dirUrl, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries) {
    const childUrl = new URL(entry.name + (entry.isDirectory() ? '/' : ''), dirUrl);
    if (entry.isDirectory()) {
      files.push(...(await listTsFiles(childUrl)));
    } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
      files.push(fileURLToPath(childUrl));
    }
  }
  return files;
}

void test('channel-charts builds chronological trend series and ignores hidden/invalid entries', () => {
  const rows: VideoRow[] = [
    makeRow('v3', 'Latest upload', '2026-11-10T12:00:00Z', 120000, { outlierScore: 3.4 }),
    makeRow('v1', 'Earliest upload', '2026-10-01T08:00:00Z', 30000, { outlierScore: 0.9 }),
    makeRow('v2', 'Middle upload', '2026-10-20T16:00:00Z', 65000, { outlierScore: 1.9 }),
    makeRow('v_hidden', 'Hidden views', '2026-11-05T10:00:00Z', 0, { viewsAvailable: false }),
    makeRow('v_bad_date', 'Invalid date', 'not-a-date', 99999),
  ];

  const series = buildChannelTrendSeries(rows, 50000);
  assert.ok(series !== null);
  assert.equal(series.totalMeasured, 3);
  assert.deepEqual(
    series.points.map((pt) => pt.videoId),
    ['v1', 'v2', 'v3'],
  );
  assert.equal(series.points[0]?.xRatio, 0);
  assert.equal(series.points[2]?.xRatio, 1);
  assert.equal(series.points[2]?.yRatio, 1);
  assert.equal(series.points[2]?.band, 'fire');
  assert.equal(series.points[1]?.band, 'hot');
  assert.equal(series.points[0]?.band, 'warm');
  assert.ok(series.medianRatio > 0 && series.medianRatio < 1);
  const firstRow = rows[0];
  assert.ok(firstRow);
  assert.equal(buildChannelTrendSeries([firstRow], 50000), null);
});

void test('channel-charts builds distribution bars with peak marking and handles zero-view datasets', () => {
  const rows: VideoRow[] = [
    makeRow('a', 'One', '2026-10-01T00:00:00Z', 500),
    makeRow('b', 'Two', '2026-10-02T00:00:00Z', 1200),
    makeRow('c', 'Three', '2026-10-03T00:00:00Z', 1500),
    makeRow('d', 'Four', '2026-10-04T00:00:00Z', 50000),
  ];
  const buckets = distributionBuckets(rows, 4);
  const bars = buildDistributionChartBars(buckets);
  assert.equal(bars.length, 4);
  assert.equal(
    bars.filter((bar) => bar.isPeak).length,
    1,
    'Exactly one non-zero bucket should be marked as peak',
  );
  assert.ok(bars.every((bar) => bar.heightRatio >= 0 && bar.heightRatio <= 1));

  const zeroBars = buildDistributionChartBars(
    distributionBuckets([makeRow('z1', 'Zero', '2026-10-01T00:00:00Z', 0)]),
  );
  assert.equal(zeroBars.length, 1);
  assert.equal(zeroBars[0]?.shortLabel, '0');
  assert.equal(zeroBars[0]?.isPeak, true);
  assert.deepEqual(buildDistributionChartBars([]), []);
});

void test('channel-charts builds 7x6 upload heatmap matrix with low-sample flags and best slot', () => {
  const rows: VideoRow[] = [
    // Sunday (UTC day 0), 08:30 -> block 2
    makeRow('s1', 'Sun 1', '2026-12-06T08:30:00Z', 40000),
    makeRow('s2', 'Sun 2', '2026-12-13T09:15:00Z', 60000),
    // Monday (UTC day 1), 16:00 -> block 4 (single high upload -> lowSample)
    makeRow('m1', 'Mon 1', '2026-12-07T16:10:00Z', 90000),
    // Hidden / invalid ignored
    makeRow('h1', 'Hidden', '2026-12-08T00:00:00Z', 999999, { viewsAvailable: false }),
    makeRow('b1', 'Bad date', 'bad-date', 999999),
  ];

  const matrix = buildUploadHeatmapMatrix(rows);
  assert.equal(matrix.cells.length, 42);
  assert.equal(matrix.totalMeasuredUploads, 3);
  assert.ok(matrix.bestCell !== null);
  assert.equal(matrix.bestCell?.dayLabel, 'Mon');
  assert.equal(matrix.bestCell?.blockLabel, '16h');
  assert.equal(matrix.bestCell?.lowSample, true);
  const sunCell = matrix.cells.find((c) => c.dayLabel === 'Sun' && c.blockLabel === '08h');
  assert.ok(sunCell);
  assert.equal(sunCell.uploadCount, 2);
  assert.equal(sunCell.averageViews, 50000);
  assert.equal(sunCell.lowSample, false);
});

void test('TubeScope helpers filter Persian stopwords, guard invalid dates, and track measurable duration splits', () => {
  const rawBad: RawVideo = {
    videoId: 'bad-date',
    title: 'Invalid date video',
    publishedAt: 'not-a-valid-date',
    viewCount: 1200,
    likeCount: 60,
    commentCount: 5,
    durationSeconds: 180,
    definition: 'hd',
    caption: false,
    tags: [],
    categoryId: '28',
    thumbnail: '',
  };
  const computedRows = computeVideoRows([rawBad], new Date('2026-12-01T00:00:00Z'));
  assert.ok(Number.isFinite(computedRows[0]?.ageDays));
  assert.ok(Number.isFinite(computedRows[0]?.viewsPerDay));

  const summary = computeChannelSummary([
    makeRow('ok-date', 'Valid date', '2026-12-01T08:00:00Z', 1000),
    makeRow('bad-date', 'Invalid date', 'not-a-valid-date', 9000),
  ]);
  assert.equal(summary.bestDayOfWeek, 'Tuesday');
  assert.equal(summary.bestHourUTC, 8);
  assert.equal(summary.avgUploadGapDays, null);

  const split = durationSplit([
    makeRow('s1', 'Short visible', '2026-12-01T00:00:00Z', 1000, { durationSeconds: 45 }),
    makeRow('s2', 'Short hidden', '2026-12-02T00:00:00Z', 0, {
      durationSeconds: 50,
      viewsAvailable: false,
    }),
    makeRow('l1', 'Long visible', '2026-12-03T00:00:00Z', 5000, { durationSeconds: 600 }),
  ]);
  assert.equal(split.shorts.count, 2);
  assert.equal(split.shorts.measurableCount, 1);
  assert.equal(split.shorts.medianViews, 1000);
  assert.equal(split.long.count, 1);
  assert.equal(split.long.measurableCount, 1);
  assert.equal(split.long.medianViews, 5000);

  const titleWords = winningTitleWords([
    makeRow('p1', 'چرا جیمز وب با این تلسکوپ کشف کرد', '2026-12-01T00:00:00Z', 50000, {
      outlierScore: 2.5,
    }),
    makeRow('p2', 'راز تلسکوپ جیمز وب در فضا', '2026-12-02T00:00:00Z', 60000, {
      outlierScore: 2.8,
    }),
  ]);
  const words = titleWords.map((item) => item.word);
  assert.ok(!words.includes('چرا'));
  assert.ok(!words.includes('این'));
  assert.ok(!words.includes('با'));
  assert.ok(words.includes('تلسکوپ'));
  assert.ok(words.includes('جیمز'));
});

void test('Cosmic and Obsidian palettes provide distinct surface hierarchies and full screen theme adoption', async () => {
  const cosmic = getScoutPalette('cosmic');
  const obsidian = getScoutPalette('obsidian');

  assert.equal(cosmic.isObsidian, false);
  assert.equal(obsidian.isObsidian, true);
  assert.equal(obsidian.bg, '#000000');
  assert.notEqual(cosmic.panel, obsidian.panel);
  assert.notEqual(cosmic.raised, obsidian.raised);
  assert.notEqual(cosmic.line, obsidian.line);
  assert.notEqual(cosmic.tabBarFill, obsidian.tabBarFill);

  const [appFiles, componentFiles] = await Promise.all([
    listTsFiles(new URL('../app/', import.meta.url)),
    listTsFiles(new URL('../components/', import.meta.url)),
  ]);
  const uiFiles = [...appFiles, ...componentFiles];
  for (const filePath of uiFiles) {
    const src = await readFile(filePath, 'utf8');
    assert.ok(
      !src.includes("=== '#000000'"),
      `Unexpected hardcoded #000000 theme check in ${filePath}`,
    );
    if (!filePath.endsWith('/components/scout/DeskUI.tsx')) {
      assert.ok(
        !/\bink\./.test(src),
        `Static ink token leak found in ${filePath} — use useScoutPalette() / createThemedStyles() instead`,
      );
    }
  }

  // Verify unclipped filter badge across all four YouTube/Radar filter headers
  const badgeScreens = await Promise.all([
    readFile(new URL('../app/(tabs)/opportunity-radar.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/(tabs)/youtube-search.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/channel-analyzer.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/python-scout.tsx', import.meta.url), 'utf8'),
  ]);
  for (const screenSrc of badgeScreens) {
    assert.ok(
      screenSrc.includes('minHeight: 20') && screenSrc.includes('maxFontSizeMultiplier={1.05}'),
      'Filter badge must enforce minHeight >= 20 without fixed height clipping and cap font scaling',
    );
  }
});

void test('Channel Analyzer and ChannelCharts keep scroll-critical rendering fast and paginated', async () => {
  const [chartsSrc, analyzerSrc] = await Promise.all([
    readFile(new URL('../components/scout/charts/ChannelCharts.tsx', import.meta.url), 'utf8'),
    readFile(new URL('../app/channel-analyzer.tsx', import.meta.url), 'utf8'),
  ]);

  const heatmapStart = chartsSrc.indexOf('export const UploadHeatmapChart');
  assert.ok(heatmapStart > 0, 'UploadHeatmapChart export must exist');
  const heatmapSection = chartsSrc.slice(heatmapStart);
  assert.ok(
    !heatmapSection.includes('<Svg') && heatmapSection.includes('heatmapCell'),
    'UploadHeatmapChart should render native Flexbox View cells instead of 42 SVG nodes',
  );
  assert.ok(
    chartsSrc.includes('renderToHardwareTextureAndroid'),
    'Charts must enable Android hardware texture caching during scroll',
  );

  assert.ok(
    analyzerSrc.includes('CANDIDATE_PAGE_SIZE') &&
      analyzerSrc.includes('onEndReached={handleLoadMoreCandidates}') &&
      analyzerSrc.includes('removeClippedSubviews={false}') &&
      analyzerSrc.includes('ChannelSearchBar') &&
      analyzerSrc.includes('candidateCount={candidateCount}'),
    'ChannelAnalyzerScreen must paginate candidates, isolate search input, disable header clipping, and pass primitive candidateCount',
  );
});
