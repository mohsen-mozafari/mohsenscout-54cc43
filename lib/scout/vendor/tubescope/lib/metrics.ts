import type { RawVideo, VideoRow, ChannelSummary } from '../types';

export function median(nums: number[]): number {
  if (nums.length === 0) return 0;
  const sorted = [...nums].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? (sorted[middle] ?? 0)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2;
}

const PEER_COHORT_MIN = 4;

export function computeVideoRows(videos: RawVideo[], now: Date = new Date()): VideoRow[] {
  const measurable = videos.filter((video) => video.viewsAvailable !== false);
  const measurableViews = measurable.map((video) => video.viewCount);
  const sampleMedian = median(measurableViews);
  const shortViews = measurable
    .filter((video) => video.durationSeconds > 0 && video.durationSeconds <= 180)
    .map((video) => video.viewCount);
  const longViews = measurable
    .filter((video) => video.durationSeconds > 180)
    .map((video) => video.viewCount);
  const shortMedian = shortViews.length >= PEER_COHORT_MIN ? median(shortViews) : 0;
  const longMedian = longViews.length >= PEER_COHORT_MIN ? median(longViews) : 0;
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
    const isShort = video.durationSeconds > 0 && video.durationSeconds <= 180;
    const isLong = video.durationSeconds > 180;
    let peerMedian = sampleMedian;
    let peerBaselineKind: 'short' | 'long' | 'sample' = 'sample';
    if (isShort && shortMedian > 0) {
      peerMedian = shortMedian;
      peerBaselineKind = 'short';
    } else if (isLong && longMedian > 0) {
      peerMedian = longMedian;
      peerBaselineKind = 'long';
    }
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
      peerOutlierScore: hasViews && peerMedian > 0 ? video.viewCount / peerMedian : 0,
      peerBaselineKind,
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

  const dayBuckets: number[][] = Array.from({ length: 7 }, () => []);
  const hourBuckets: number[][] = Array.from({ length: 24 }, () => []);
  for (const row of measuredRows) {
    const date = new Date(row.publishedAt);
    if (!Number.isFinite(date.getTime())) continue;
    dayBuckets[date.getUTCDay()]?.push(row.viewCount);
    hourBuckets[date.getUTCHours()]?.push(row.viewCount);
  }
  const pickBestBucket = (buckets: number[][]): number => {
    const hasReliable = buckets.some((vals) => vals.length >= 2 && median(vals) > 0);
    let bestIdx = -1;
    let bestMed = 0;
    let bestCount = 0;
    for (let i = 0; i < buckets.length; i += 1) {
      const vals = buckets[i];
      if (!vals || vals.length === 0) continue;
      if (hasReliable && vals.length < 2) continue;
      const med = median(vals);
      if (med > bestMed || (med === bestMed && med > 0 && vals.length > bestCount)) {
        bestMed = med;
        bestCount = vals.length;
        bestIdx = i;
      }
    }
    return bestIdx;
  };
  const bestDayIdx = pickBestBucket(dayBuckets);
  const bestHourIdx = pickBestBucket(hourBuckets);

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
