import type { RawVideo, VideoRow, ChannelSummary } from '../types';

export function median(nums: number[]): number {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? (sorted[middle] ?? 0)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

export function computeVideoRows(videos: RawVideo[], now: Date = new Date()): VideoRow[] {
  const measurableViews = videos
    .filter((video) => video.viewsAvailable !== false)
    .map((video) => video.viewCount);
  const sampleMedian = median(measurableViews);
  return videos.map((video) => {
    const publishedMs = new Date(video.publishedAt).getTime();
    const ageMs = Number.isFinite(publishedMs) ? now.getTime() - publishedMs : 0;
    const ageDays = Math.max(ageMs / 86_400_000, 1 / 24);
    const hasViews = video.viewsAvailable !== false;
    const hasEngagement =
      hasViews &&
      video.viewCount > 0 &&
      video.likesAvailable !== false &&
      video.commentsAvailable !== false;
    return {
      ...video,
      ageDays,
      viewsPerDay: hasViews ? video.viewCount / ageDays : 0,
      engagementRate: hasEngagement ? (video.likeCount + video.commentCount) / video.viewCount : 0,
      likeRatio:
        hasViews && video.viewCount > 0 && video.likesAvailable !== false
          ? video.likeCount / video.viewCount
          : 0,
      outlierScore: hasViews && sampleMedian > 0 ? video.viewCount / sampleMedian : 0,
    };
  });
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function computeChannelSummary(rows: VideoRow[]): ChannelSummary {
  const measuredRows = rows.filter((row) => row.viewsAvailable !== false);
  const views = measuredRows.map((row) => row.viewCount);
  const totalViews = views.reduce((sum, count) => sum + count, 0);
  const sortedByViews = [...measuredRows].sort((a, b) => b.viewCount - a.viewCount);
  const times = rows
    .map((row) => new Date(row.publishedAt).getTime())
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  let avgUploadGapDays: number | null = null;
  if (times.length > 1) {
    let sum = 0;
    for (let i = 1; i < times.length; i++) sum += (times[i] ?? 0) - (times[i - 1] ?? 0);
    avgUploadGapDays = sum / (times.length - 1) / 86_400_000;
  }

  const dayViews = Array.from({ length: 7 }, () => 0);
  const hourViews = Array.from({ length: 24 }, () => 0);
  for (const row of measuredRows) {
    const date = new Date(row.publishedAt);
    if (!Number.isFinite(date.getTime())) continue;
    dayViews[date.getUTCDay()] += row.viewCount;
    hourViews[date.getUTCHours()] += row.viewCount;
  }
  const maxDayViews = Math.max(...dayViews);
  const maxHourViews = Math.max(...hourViews);
  const bestDayIdx = maxDayViews > 0 ? dayViews.indexOf(maxDayViews) : -1;
  const bestHourIdx = maxHourViews > 0 ? hourViews.indexOf(maxHourViews) : -1;

  return {
    videoCount: rows.length,
    totalViews,
    medianViews: median(views),
    meanViews: views.length ? totalViews / views.length : 0,
    avgUploadGapDays,
    bestDayOfWeek: bestDayIdx >= 0 ? (DAYS[bestDayIdx] ?? null) : null,
    bestHourUTC: bestHourIdx >= 0 ? bestHourIdx : null,
    topPerformers: sortedByViews.slice(0, 5),
    bottomPerformers: sortedByViews.slice(-5).sort((a, b) => a.viewCount - b.viewCount),
  };
}
