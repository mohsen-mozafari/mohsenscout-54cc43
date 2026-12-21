import { tokenizeTitle } from '../../openoutlier/ai';
import type { VideoRow } from '../types';

function computeMedian(nums: number[]): number {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? (sorted[mid] ?? 0) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

export function bestTimeHeatmap(rows: VideoRow[]): number[][] {
  const sum: number[][] = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
  const cnt: number[][] = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
  for (const r of rows) {
    if (r.viewsAvailable === false) continue;
    const d = new Date(r.publishedAt);
    const day = d.getUTCDay();
    const hour = d.getUTCHours();
    if (Number.isNaN(day) || Number.isNaN(hour)) continue;
    sum[day][hour] += r.viewCount;
    cnt[day][hour] += 1;
  }
  return sum.map((rowSum, day) =>
    rowSum.map((s, hour) => (cnt[day][hour] ? s / cnt[day][hour] : 0)),
  );
}

/** Robust 7×24 UTC upload heatmap using median views per slot to reduce viral-outlier distortion. */
export function bestTimeMedianHeatmap(rows: VideoRow[]): number[][] {
  const buckets: number[][][] = Array.from({ length: 7 }, () =>
    Array.from({ length: 24 }, () => []),
  );
  for (const r of rows) {
    if (r.viewsAvailable === false) continue;
    const d = new Date(r.publishedAt);
    const day = d.getUTCDay();
    const hour = d.getUTCHours();
    if (Number.isNaN(day) || Number.isNaN(hour)) continue;
    buckets[day]?.[hour]?.push(r.viewCount);
  }
  return buckets.map((dayRow) => dayRow.map((vals) => computeMedian(vals)));
}

export interface TagCount {
  tag: string;
  count: number;
}

export function topTags(rows: VideoRow[], limit = 25): TagCount[] {
  const counts = new Map<string, number>();
  for (const r of rows) {
    for (const raw of r.tags) {
      const tag = raw.trim();
      if (!tag) continue;
      counts.set(tag, (counts.get(tag) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
    .slice(0, limit);
}

export interface WordCount {
  word: string;
  count: number;
}

export function winningTitleWords(rows: VideoRow[], topN = 15, limit = 20): WordCount[] {
  const winners = [...rows].sort((a, b) => b.outlierScore - a.outlierScore).slice(0, topN);
  const counts = new Map<string, number>();
  for (const v of winners) {
    const tokens = tokenizeTitle(v.title);
    for (const w of tokens) {
      counts.set(w, (counts.get(w) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([word, count]) => ({ word, count }))
    .sort((a, b) => b.count - a.count || a.word.localeCompare(b.word))
    .slice(0, limit);
}

export function velocityLeaders(rows: VideoRow[], limit = 10): VideoRow[] {
  return rows
    .filter((row) => row.viewsAvailable !== false)
    .slice()
    .sort((a, b) => b.viewsPerDay - a.viewsPerDay)
    .slice(0, limit);
}
