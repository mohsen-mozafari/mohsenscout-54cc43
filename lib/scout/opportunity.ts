import type { Video } from './youtube';
import { computeViewVelocity } from './research-utils';
import { computeMomentumScore, getScoreBand, titleFormat, type ScoreBand, type TitleFormat } from './vendor/openoutlier-scoring';

export type OpportunityCandidate = {
  video: Video;
  views: number | null;
  likes: number | null;
  comments: number | null;
  viewsPerDay: number | null;
  engagementRatePct: number | null;
  relativeToMedian: number | null;
  momentumScore: number | null;
  band: ScoreBand | null;
  titleFormat: TitleFormat;
};
export type OpportunityAnalysis = {
  candidates: OpportunityCandidate[];
  medianViews: number | null;
  titleFormats: Record<TitleFormat, number>;
  analyzedVideos: number;
  scoredVideos: number;
};
function readCount(video: Video, label: string): number | null {
  const raw = video.stats.find((item) => item.label === label)?.count;
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return Number.isSafeInteger(value) ? value : null;
}
function median(values: number[]): number | null {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  if (sorted.length % 2) return sorted[middle] ?? null;
  const lower = sorted[middle - 1];
  const upper = sorted[middle];
  return lower === undefined || upper === undefined ? null : (lower + upper) / 2;
}
export function analyzeOpportunityVideos(videos: Video[], now = Date.now()): OpportunityAnalysis {
  const rows = videos.map((video) => {
    const publishedAt = Date.parse(video.date ?? '');
    const isFutureDated = Number.isFinite(publishedAt) && publishedAt > now;
    const views = isFutureDated ? null : readCount(video, 'views');
    const likes = isFutureDated ? null : readCount(video, 'likes');
    const comments = isFutureDated ? null : readCount(video, 'comments');
    const velocity = computeViewVelocity(video, now);
    const engagementRatePct =
      views !== null && views > 0 && likes !== null && comments !== null
        ? ((likes + comments) / views) * 100
        : null;
    return {
      video, views, likes, comments,
      viewsPerDay: velocity?.perDay ?? null,
      engagementRatePct,
      titleFormat: titleFormat(video.title),
    };
  });
  // This is the current topic-search sample median, not a channel baseline.
  const medianViews = median(rows.flatMap((row) => row.views === null ? [] : [row.views]));
  const candidates: OpportunityCandidate[] = rows.map((row) => {
    const relativeToMedian =
      row.views !== null && medianViews !== null && medianViews > 0 ? row.views / medianViews : null;
    const momentumScore =
      relativeToMedian !== null && row.viewsPerDay !== null
        ? computeMomentumScore(relativeToMedian, row.viewsPerDay, 0, medianViews ?? 0)
        : null;
    return { ...row, relativeToMedian, momentumScore, band: momentumScore === null ? null : getScoreBand(momentumScore) };
  });
  candidates.sort((a, b) => {
    const scoreDifference = (b.momentumScore ?? -1) - (a.momentumScore ?? -1);
    if (scoreDifference) return scoreDifference;
    const velocityDifference = (b.viewsPerDay ?? -1) - (a.viewsPerDay ?? -1);
    if (velocityDifference) return velocityDifference;
    return (Date.parse(b.video.date ?? '') || 0) - (Date.parse(a.video.date ?? '') || 0);
  });
  const titleFormats: Record<TitleFormat, number> = {
    'number-led': 0, question: 0, 'how-to': 0, 'personal-story': 0, statement: 0,
  };
  for (const candidate of candidates) titleFormats[candidate.titleFormat] += 1;
  return {
    candidates, medianViews, titleFormats, analyzedVideos: videos.length,
    scoredVideos: candidates.filter((candidate) => candidate.momentumScore !== null).length,
  };
}
