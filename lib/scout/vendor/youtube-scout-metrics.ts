/**
 * Pure research metrics ported from AgriciDaniel/youtube-scout (MIT).
 * Upstream: https://github.com/AgriciDaniel/youtube-scout
 * Source: scripts/scout.py (parse_iso_duration, engagement_pct, age_days, video_format, sort_rows).
 * Copyright (c) Agrici Daniel. See LICENSE.youtube-scout.
 */
export type VideoSort = 'views' | 'engagement' | 'likes' | 'recent' | 'momentum';

export function parseIsoDuration(value: string | null | undefined): number | null {
  if (!value) return null;
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value);
  if (!match) return null;
  const [, days, hours, minutes, seconds] = match;
  return Number(days ?? 0) * 86400 + Number(hours ?? 0) * 3600 +
    Number(minutes ?? 0) * 60 + Number(seconds ?? 0);
}

export function engagementPct(views: number | null, likes: number | null, comments: number | null): number {
  if (!views) return 0;
  return Math.round((((likes ?? 0) + (comments ?? 0)) / views) * 10000) / 100;
}

export function ageDays(publishedAt: string | null | undefined, now = Date.now()): number | null {
  if (!publishedAt) return null;
  const posted = Date.parse(publishedAt);
  if (!Number.isFinite(posted)) return null;
  return Math.round(Math.max((now - posted) / 86400000, 0.25) * 100) / 100;
}

export function videoFormat(durationSeconds: number | null, live: boolean, vertical: 'yes' | 'no' | '' = ''): 'Live' | 'Short' | 'Video' {
  if (live) return 'Live';
  if (durationSeconds !== null && durationSeconds <= 180 && vertical !== 'no') return 'Short';
  return 'Video';
}

export function viewsPerDay(views: number | null, publishedAt: string | null | undefined, now = Date.now()): number | null {
  const age = ageDays(publishedAt, now);
  if (views === null || age === null) return null;
  return Math.round(views / age);
}

export function rankVideos<T extends {
  views: number | null;
  engagementRatePct: number | null;
  likes: number | null;
  viewsPerDay: number | null;
  publishedAt: string | null;
}>(rows: T[], sort: VideoSort): T[] {
  const value = (row: T): number => {
    if (sort === 'engagement') return row.engagementRatePct ?? 0;
    if (sort === 'likes') return row.likes ?? 0;
    if (sort === 'recent') return Date.parse(row.publishedAt ?? '') || 0;
    if (sort === 'momentum') return row.viewsPerDay ?? 0;
    return row.views ?? 0;
  };
  return [...rows].sort((a, b) => value(b) - value(a));
}
