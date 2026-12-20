import type { ChannelDataset, VideoRow } from '../types';
import { median } from './metrics';

const measuredViews = (rows: VideoRow[]) =>
  rows.filter((row) => row.viewsAvailable !== false).map((row) => row.viewCount);

export function viewsSkew(rows: VideoRow[]): number {
  const views = measuredViews(rows);
  if (views.length === 0) return 0;
  const med = median(views);
  if (!med) return 0;
  const mean = views.reduce((a, b) => a + b, 0) / views.length;
  return mean / med;
}

export function consistencyCV(rows: VideoRow[]): number {
  const views = measuredViews(rows);
  if (views.length === 0) return 0;
  const mean = views.reduce((a, b) => a + b, 0) / views.length;
  if (!mean) return 0;
  const variance = views.reduce((a, v) => a + (v - mean) ** 2, 0) / views.length;
  return Math.sqrt(variance) / mean;
}

export interface Bucket {
  label: string;
  min: number;
  max: number;
  count: number;
}

export function distributionBuckets(rows: VideoRow[], bucketCount = 6): Bucket[] {
  const views = measuredViews(rows).filter((value) => value >= 0);
  if (views.length === 0) return [];
  const rawMax = Math.max(...views);
  if (rawMax === 0) {
    return [{ label: '0', min: 0, max: 0, count: views.length }];
  }
  const max = Math.max(rawMax, 1);
  const logMax = Math.log10(max + 1);
  const edges: number[] = [];
  for (let i = 0; i <= bucketCount; i++) {
    edges.push(Math.round(10 ** ((logMax * i) / bucketCount) - 1));
  }
  const uniqueEdges = Array.from(new Set(edges));
  const buckets: Bucket[] = [];
  for (let i = 0; i < uniqueEdges.length - 1; i++) {
    const min = uniqueEdges[i];
    const hi = uniqueEdges[i + 1];
    const last = i === uniqueEdges.length - 2;
    const count = views.filter((v) => v >= min && (last ? v <= hi : v < hi)).length;
    buckets.push({ label: `${min.toLocaleString()}–${hi.toLocaleString()}`, min, max: hi, count });
  }
  return buckets;
}

export function uploadsPerMonth(rows: VideoRow[]): number | null {
  if (rows.length < 2) return null;
  const times = rows.map((r) => new Date(r.publishedAt).getTime()).filter(Number.isFinite);
  if (times.length < 2) return null;
  const span = Math.max(...times) - Math.min(...times);
  const months = span / (1000 * 60 * 60 * 24 * 30.44);
  return months > 0 ? times.length / months : null;
}

export interface DurationSplit {
  shorts: { count: number; medianViews: number; measurableCount: number };
  long: { count: number; medianViews: number; measurableCount: number };
}

export function durationSplit(rows: VideoRow[], thresholdSeconds = 180): DurationSplit {
  const shorts = rows.filter(
    (row) => row.durationSeconds > 0 && row.durationSeconds <= thresholdSeconds,
  );
  const long = rows.filter((row) => row.durationSeconds > thresholdSeconds);
  const measurableShorts = shorts.filter((row) => row.viewsAvailable !== false);
  const measurableLong = long.filter((row) => row.viewsAvailable !== false);
  return {
    shorts: {
      count: shorts.length,
      medianViews: median(measurableShorts.map((row) => row.viewCount)),
      measurableCount: measurableShorts.length,
    },
    long: {
      count: long.length,
      medianViews: median(measurableLong.map((row) => row.viewCount)),
      measurableCount: measurableLong.length,
    },
  };
}

const clearThumbnail = (v: VideoRow): VideoRow => ({ ...v, thumbnail: '' });

export function stripThumbnails(dataset: ChannelDataset): ChannelDataset {
  return {
    ...dataset,
    channel: { ...dataset.channel, thumbnail: '' },
    videos: dataset.videos.map(clearThumbnail),
    summary: {
      ...dataset.summary,
      topPerformers: dataset.summary.topPerformers.map(clearThumbnail),
      bottomPerformers: dataset.summary.bottomPerformers.map(clearThumbnail),
    },
  };
}
