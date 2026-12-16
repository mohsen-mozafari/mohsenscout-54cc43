import type { ScoreBand } from './vendor/openoutlier-scoring';
import type { Bucket } from './vendor/tubescope/lib/report-metrics';
import type { VideoRow } from './vendor/tubescope/types';

export interface ChannelTrendPoint {
  videoId: string;
  title: string;
  publishedMs: number;
  views: number;
  band: ScoreBand | null;
  xRatio: number;
  yRatio: number;
}

export interface ChannelTrendSeries {
  points: ChannelTrendPoint[];
  medianViews: number;
  maxViews: number;
  minViews: number;
  medianRatio: number;
  startLabel: string;
  endLabel: string;
  totalMeasured: number;
}

export interface DistributionChartBar {
  label: string;
  shortLabel: string;
  min: number;
  max: number;
  count: number;
  heightRatio: number;
  isPeak: boolean;
}

export interface UploadHeatmapCell {
  dayIndex: number;
  dayLabel: string;
  blockIndex: number;
  blockLabel: string;
  uploadCount: number;
  averageViews: number;
  intensity: number;
  lowSample: boolean;
  isBest: boolean;
}

export interface UploadHeatmapMatrix {
  dayLabels: string[];
  blockLabels: string[];
  cells: UploadHeatmapCell[];
  maxAverageViews: number;
  totalMeasuredUploads: number;
  bestCell: UploadHeatmapCell | null;
}

const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const BLOCK_LABELS = ['00h', '04h', '08h', '12h', '16h', '20h'];

const SHORT_DATE_FMT = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});

function formatCompactAxisCount(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '0';
  if (value >= 1_000_000_000)
    return `${(value / 1_000_000_000).toFixed(value >= 10_000_000_000 ? 0 : 1)}B`;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 10_000 ? 0 : 1)}K`;
  return String(Math.round(value));
}

function formatUtcShortDate(ms: number): string {
  if (!Number.isFinite(ms)) return '';
  try {
    return SHORT_DATE_FMT.format(ms);
  } catch {
    return '';
  }
}

/**
 * Builds an upload-order chronological view trend series (capped to the most recent
 * 40 measurable uploads so mobile charts stay legible and touch-friendly).
 */
export function buildChannelTrendSeries(
  videos: VideoRow[],
  medianViews: number,
  bandsByVideoId?: ReadonlyMap<string, ScoreBand | null>,
  maxPoints = 40,
): ChannelTrendSeries | null {
  const valid = videos
    .filter((v) => v.viewsAvailable !== false && Number.isFinite(v.viewCount) && v.viewCount >= 0)
    .map((v) => ({
      row: v,
      publishedMs: Date.parse(v.publishedAt),
    }))
    .filter((entry) => Number.isFinite(entry.publishedMs))
    .sort((a, b) => a.publishedMs - b.publishedMs || a.row.videoId.localeCompare(b.row.videoId));

  if (valid.length < 2) return null;

  const sliced = valid.length > maxPoints ? valid.slice(valid.length - maxPoints) : valid;
  const maxViews = Math.max(...sliced.map((entry) => entry.row.viewCount));
  const minViews = Math.min(...sliced.map((entry) => entry.row.viewCount));
  const safeMedian = Number.isFinite(medianViews) && medianViews > 0 ? medianViews : 0;
  const upperBound = Math.max(maxViews, safeMedian, 1);

  const n = sliced.length;
  const points: ChannelTrendPoint[] = sliced.map((entry, idx) => {
    const xRatio = n > 1 ? idx / (n - 1) : 0.5;
    const rawY = upperBound > 0 ? entry.row.viewCount / upperBound : 0;
    const yRatio = Math.max(0, Math.min(1, rawY));
    const band =
      bandsByVideoId?.get(entry.row.videoId) ??
      (safeMedian > 0 && entry.row.outlierScore >= 3
        ? 'fire'
        : safeMedian > 0 && entry.row.outlierScore >= 1.8
          ? 'hot'
          : safeMedian > 0
            ? 'warm'
            : null);

    return {
      videoId: entry.row.videoId,
      title: entry.row.title,
      publishedMs: entry.publishedMs,
      views: entry.row.viewCount,
      band,
      xRatio,
      yRatio,
    };
  });

  const medianRatio = upperBound > 0 ? Math.max(0, Math.min(1, safeMedian / upperBound)) : 0;

  const firstSlice = sliced[0];
  const lastSlice = sliced[sliced.length - 1];

  return {
    points,
    medianViews: safeMedian,
    maxViews,
    minViews,
    medianRatio,
    startLabel: firstSlice ? formatUtcShortDate(firstSlice.publishedMs) : '',
    endLabel: lastSlice ? formatUtcShortDate(lastSlice.publishedMs) : '',
    totalMeasured: valid.length,
  };
}

/**
 * Formats TubeScope distribution buckets into normalized bar data with non-overlapping short axis labels.
 */
export function buildDistributionChartBars(buckets: Bucket[]): DistributionChartBar[] {
  if (buckets.length === 0) return [];
  const maxCount = Math.max(1, ...buckets.map((b) => (Number.isFinite(b.count) ? b.count : 0)));
  let peakIndex = -1;
  let peakValue = 0;
  buckets.forEach((b, idx) => {
    if (b.count > peakValue) {
      peakValue = b.count;
      peakIndex = idx;
    }
  });

  return buckets.map((bucket, idx) => {
    const safeCount = Number.isFinite(bucket.count) && bucket.count > 0 ? bucket.count : 0;
    const shortLabel =
      bucket.min === bucket.max
        ? formatCompactAxisCount(bucket.min)
        : idx === buckets.length - 1
          ? `${formatCompactAxisCount(bucket.min)}+`
          : `${formatCompactAxisCount(bucket.min)}–${formatCompactAxisCount(bucket.max)}`;
    return {
      label: bucket.label,
      shortLabel,
      min: bucket.min,
      max: bucket.max,
      count: safeCount,
      heightRatio: safeCount > 0 ? Math.max(0.06, Math.min(1, safeCount / maxCount)) : 0,
      isPeak: idx === peakIndex && safeCount > 0,
    };
  });
}

/**
 * Aggregates measured uploads into a 7-day × 6 (4-hour UTC block) heatmap matrix.
 * Preserves low-sample flagging when a slot only has a single upload.
 */
export function buildUploadHeatmapMatrix(videos: VideoRow[]): UploadHeatmapMatrix {
  const sums = Array.from({ length: 7 }, () => Array.from({ length: 6 }, () => 0));
  const counts = Array.from({ length: 7 }, () => Array.from({ length: 6 }, () => 0));
  let totalMeasuredUploads = 0;

  for (const row of videos) {
    if (row.viewsAvailable === false || !Number.isFinite(row.viewCount) || row.viewCount < 0) {
      continue;
    }
    const date = new Date(row.publishedAt);
    if (!Number.isFinite(date.getTime())) continue;
    const day = date.getUTCDay();
    const hour = date.getUTCHours();
    const block = Math.min(5, Math.max(0, Math.floor(hour / 4)));
    const daySums = sums[day];
    const dayCounts = counts[day];
    if (!daySums || !dayCounts) continue;
    daySums[block] = (daySums[block] ?? 0) + row.viewCount;
    dayCounts[block] = (dayCounts[block] ?? 0) + 1;
    totalMeasuredUploads += 1;
  }

  let maxAverageViews = 0;
  let bestDay = -1;
  let bestBlock = -1;

  for (let d = 0; d < 7; d++) {
    const daySums = sums[d];
    const dayCounts = counts[d];
    if (!daySums || !dayCounts) continue;
    for (let b = 0; b < 6; b++) {
      const cnt = dayCounts[b] ?? 0;
      if (cnt > 0) {
        const avg = (daySums[b] ?? 0) / cnt;
        if (avg > maxAverageViews) {
          maxAverageViews = avg;
          bestDay = d;
          bestBlock = b;
        }
      }
    }
  }

  const cells: UploadHeatmapCell[] = [];
  let bestCell: UploadHeatmapCell | null = null;

  for (let d = 0; d < 7; d++) {
    const daySums = sums[d];
    const dayCounts = counts[d];
    for (let b = 0; b < 6; b++) {
      const uploadCount = dayCounts?.[b] ?? 0;
      const averageViews = uploadCount > 0 ? (daySums?.[b] ?? 0) / uploadCount : 0;
      const intensity =
        uploadCount > 0 && maxAverageViews > 0
          ? Math.max(0.16, Math.min(1, averageViews / maxAverageViews))
          : 0;
      const isBest = d === bestDay && b === bestBlock && averageViews > 0;
      const cell: UploadHeatmapCell = {
        dayIndex: d,
        dayLabel: SHORT_DAYS[d] ?? String(d),
        blockIndex: b,
        blockLabel: BLOCK_LABELS[b] ?? String(b * 4),
        uploadCount,
        averageViews,
        intensity,
        lowSample: uploadCount === 1,
        isBest,
      };
      cells.push(cell);
      if (isBest) bestCell = cell;
    }
  }

  return {
    dayLabels: SHORT_DAYS,
    blockLabels: BLOCK_LABELS,
    cells,
    maxAverageViews,
    totalMeasuredUploads,
    bestCell,
  };
}
