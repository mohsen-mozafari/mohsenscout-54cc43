/**
 * Adapted from MIT-licensed OpenOutlier core scoring/title-format helpers.
 * Upstream: https://github.com/theograe/open-outlier
 * Pinned commit: 84e4e1fdfe5a9b15009a958cb99d8bfecfc696ce
 * Original copyright: Copyright (c) 2026 Theo Graeser
 * See LICENSE.open-outlier. The app uses the current topic sample median,
 * not a channel's historical median.
 */
export type ScoreBand = 'warm' | 'hot' | 'fire';
export type TitleFormat = 'number-led' | 'question' | 'how-to' | 'personal-story' | 'statement';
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
export function titleFormat(title: string): TitleFormat {
  if (/^\d+/.test(title)) return 'number-led';
  if (title.includes('?')) return 'question';
  if (/how /i.test(title)) return 'how-to';
  if (/I /i.test(title)) return 'personal-story';
  return 'statement';
}
