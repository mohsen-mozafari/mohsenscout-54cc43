/**
 * Ported from TubeScope (MIT), upstream: https://github.com/konnen916/tubescope
 * Source modules: src/lib/metrics.ts, report-metrics.ts, report-insights.ts.
 * Copyright (c) 2026 konnen916. See LICENSE.tubescope.
 * Data model is adapted to MOHSEN SCOUT's YouTube search result shape.
 */
export type ResearchRow = {
  title: string;
  publishedAt: string;
  viewCount: number;
  likeCount: number;
  commentCount: number;
  durationSeconds: number;
  viewsPerDay: number;
  tags?: string[];
};

export function median(nums: number[]): number {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export function viewsSkew(rows: ResearchRow[]): number {
  if (!rows.length) return 0;
  const values = rows.map((row) => row.viewCount);
  const med = median(values);
  if (!med) return 0;
  return values.reduce((sum, value) => sum + value, 0) / values.length / med;
}

export function consistencyCV(rows: ResearchRow[]): number {
  if (!rows.length) return 0;
  const values = rows.map((row) => row.viewCount);
  const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
  if (!mean) return 0;
  const variance = values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance) / mean;
}

export type DistributionBucket = { label: string; min: number; max: number; count: number };
export function distributionBuckets(rows: ResearchRow[], bucketCount = 6): DistributionBucket[] {
  const values = rows.map((row) => row.viewCount).filter((value) => value >= 0);
  if (!values.length) return [];
  const max = Math.max(...values, 1);
  const logMax = Math.log10(max + 1);
  const edges: number[] = [];
  for (let i = 0; i <= bucketCount; i++) edges.push(Math.round(10 ** ((logMax * i) / bucketCount) - 1));
  const buckets: DistributionBucket[] = [];
  for (let i = 0; i < bucketCount; i++) {
    const min = edges[i];
    const high = edges[i + 1];
    const last = i === bucketCount - 1;
    const count = values.filter((value) => value >= min && (last ? value <= high : value < high)).length;
    buckets.push({ label: `${min.toLocaleString()}–${high.toLocaleString()}`, min, max: high, count });
  }
  return buckets;
}

export function uploadsPerMonth(rows: ResearchRow[]): number {
  if (rows.length < 2) return rows.length;
  const times = rows.map((row) => new Date(row.publishedAt).getTime()).filter(Number.isFinite);
  if (times.length < 2) return rows.length;
  const span = Math.max(...times) - Math.min(...times);
  const months = span / (1000 * 60 * 60 * 24 * 30.44);
  return months > 0 ? times.length / months : times.length;
}

export type DurationSplit = {
  shorts: { count: number; medianViews: number };
  long: { count: number; medianViews: number };
};
export function durationSplit(rows: ResearchRow[], thresholdSeconds = 60): DurationSplit {
  const shorts = rows.filter((row) => row.durationSeconds > 0 && row.durationSeconds < thresholdSeconds);
  const long = rows.filter((row) => row.durationSeconds >= thresholdSeconds);
  return {
    shorts: { count: shorts.length, medianViews: median(shorts.map((row) => row.viewCount)) },
    long: { count: long.length, medianViews: median(long.map((row) => row.viewCount)) },
  };
}

export function bestTimeHeatmap(rows: ResearchRow[]): number[][] {
  const sum: number[][] = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
  const count: number[][] = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
  for (const row of rows) {
    const date = new Date(row.publishedAt);
    const day = date.getUTCDay();
    const hour = date.getUTCHours();
    if (Number.isNaN(day) || Number.isNaN(hour)) continue;
    sum[day][hour] += row.viewCount;
    count[day][hour] += 1;
  }
  return sum.map((values, day) => values.map((value, hour) => count[day][hour] ? value / count[day][hour] : 0));
}

const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'to', 'of', 'in', 'on', 'for', 'with', 'at', 'by',
  'from', 'up', 'out', 'if', 'is', 'are', 'was', 'were', 'be', 'been', 'it', 'its', 'this',
  'that', 'these', 'those', 'as', 'how', 'why', 'what', 'when', 'who', 'you', 'your', 'i',
  'my', 'we', 'our', 'they', 'their', 'he', 'she', 'his', 'her', 'do', 'does', 'did', 'not',
  'no', 'yes', 'can', 'will', 'just', 'get', 'got', 'vs',
]);
export type WordCount = { word: string; count: number };
export function winningTitleWords(rows: Array<ResearchRow & { outlierScore: number }>, topN = 15, limit = 20): WordCount[] {
  const winners = [...rows].sort((a, b) => b.outlierScore - a.outlierScore).slice(0, topN);
  const counts = new Map<string, number>();
  for (const video of winners) {
    const tokens = video.title.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    for (const word of tokens) {
      if (word.length < 3 || STOPWORDS.has(word)) continue;
      counts.set(word, (counts.get(word) ?? 0) + 1);
    }
  }
  return [...counts.entries()].map(([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word)).slice(0, limit);
}

export function velocityLeaders<T extends { viewsPerDay: number }>(rows: T[], limit = 10): T[] {
  return [...rows].sort((a, b) => b.viewsPerDay - a.viewsPerDay).slice(0, limit);
}

export function topTags(rows: ResearchRow[], limit = 25): Array<{ tag: string; count: number }> {
  const counts = new Map<string, number>();
  for (const row of rows) for (const raw of row.tags ?? []) {
    const tag = raw.trim();
    if (tag) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return [...counts.entries()].map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag)).slice(0, limit);
}
