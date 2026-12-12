/**
 * Ported from OpenOutlier packages/core (MIT).
 * Upstream: https://github.com/theograe/open-outlier
 * Pinned upstream commit: 84e4e1fdfe5a9b15009a958cb99d8bfecfc696ce
 * Copyright (c) 2026 Theo Graeser. See LICENSE.open-outlier.
 */
export type ScoreBand = 'warm' | 'hot' | 'fire';
export type TitleFormat = 'number-led' | 'question' | 'how-to' | 'personal-story' | 'statement';

export function parseDurationToSeconds(duration: string | null | undefined): number {
  if (!duration) return 0;
  const match = duration.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!match) return 0;
  const [, hours, minutes, seconds] = match;
  return Number(hours ?? 0) * 3600 + Number(minutes ?? 0) * 60 + Number(seconds ?? 0);
}

export function getContentType(durationSeconds: number): 'long' | 'short' {
  return durationSeconds <= 180 ? 'short' : 'long';
}

export function getScoreBand(score: number): ScoreBand {
  if (score >= 10) return 'fire';
  if (score >= 5) return 'hot';
  return 'warm';
}

export function computeChannelSizeFactor(subscribers: number, medianViews: number): number {
  if (subscribers <= 0) return 1;
  const reachRatio = medianViews / Math.max(subscribers, 1);
  return Number(Math.max(0.5, Math.min(2, 1 + (0.15 - reachRatio))).toFixed(4));
}

export function computeMomentumScore(score: number, velocity: number, subscribers: number, medianViews: number): number {
  const sizeFactor = computeChannelSizeFactor(subscribers, medianViews);
  const velocityFactor = Math.log10(Math.max(velocity, 1));
  return Number((score * sizeFactor * Math.max(1, velocityFactor)).toFixed(4));
}

const STOP_WORDS = new Set([
  'about', 'after', 'before', 'from', 'have', 'into', 'just', 'like', 'made', 'more',
  'than', 'that', 'their', 'them', 'they', 'this', 'what', 'when', 'with', 'your',
  'you', 'how', 'why', 'video', 'youtube',
]);

export function tokenizeTitle(title: string): string[] {
  return title.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/)
    .filter((token) => token.length >= 3).filter((token) => !STOP_WORDS.has(token));
}

export function similarityScore(left: string, right: string): number {
  const leftTokens = new Set(tokenizeTitle(left));
  const rightTokens = new Set(tokenizeTitle(right));
  if (!leftTokens.size || !rightTokens.size) return 0;
  let overlap = 0;
  for (const token of leftTokens) if (rightTokens.has(token)) overlap += 1;
  return overlap / new Set([...leftTokens, ...rightTokens]).size;
}

export function summarizePatterns(videos: Array<{ title: string }>): string[] {
  const counts = new Map<string, number>();
  for (const video of videos) for (const token of tokenizeTitle(video.title)) {
    counts.set(token, (counts.get(token) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([token]) => token);
}

export function titleFormat(title: string): 'number-led' | 'question' | 'how-to' | 'personal-story' | 'statement' {
  if (/^\d+/.test(title)) return 'number-led';
  if (title.includes('?')) return 'question';
  if (/how /i.test(title)) return 'how-to';
  if (/I /i.test(title)) return 'personal-story';
  return 'statement';
}
