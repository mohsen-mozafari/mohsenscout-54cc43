import { computeViewVelocity } from './research-utils';
import {
  computeMomentumScore,
  getContentType,
  getScoreBand,
  parseDurationToSeconds,
  similarityScore,
  summarizePatterns,
  titleFormat,
  type ScoreBand,
  type TitleFormat,
} from './vendor/openoutlier-scoring';
import type { Video } from './youtube';

export type OpportunityContentType = 'short' | 'long';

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
  durationSeconds: number | null;
  contentType: OpportunityContentType | null;
};

export type OpportunityChannelSummary = {
  channel: string;
  channelId?: string;
  count: number;
  avgViewsPerDay: number | null;
  bestScore: number | null;
};

export type OpportunitySimilarPair = {
  leftTitle: string;
  rightTitle: string;
  similarity: number;
};

export type OpportunityLengthSplit = {
  shortCount: number;
  longCount: number;
  shortMedianViews: number | null;
  longMedianViews: number | null;
};

export type OpportunityBandCounts = {
  fire: number;
  hot: number;
  warm: number;
  unscored: number;
};

export type OpportunityAnalysis = {
  candidates: OpportunityCandidate[];
  medianViews: number | null;
  medianViewsPerDay: number | null;
  avgEngagementPct: number | null;
  titleFormats: Record<TitleFormat, number>;
  bandCounts: OpportunityBandCounts;
  lengthSplit: OpportunityLengthSplit;
  topPatterns: string[];
  topChannels: OpportunityChannelSummary[];
  similarPairs: OpportunitySimilarPair[];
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

function parseVideoDurationSeconds(duration?: string): number | null {
  if (!duration) return null;
  const trimmed = duration.trim();
  const upper = trimmed.toUpperCase();
  if (!upper || upper === 'LIVE' || upper === 'UPCOMING') return null;
  if (trimmed.startsWith('P')) {
    const parsed = parseDurationToSeconds(trimmed);
    return parsed > 0 ? parsed : null;
  }
  const parts = trimmed.split(':');
  if (parts.length < 2 || parts.length > 3) return null;
  const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : Number.NaN));
  if (nums.some((n) => !Number.isFinite(n))) return null;
  if (nums.length === 2) {
    const total = (nums[0] ?? 0) * 60 + (nums[1] ?? 0);
    return total > 0 ? total : null;
  }
  const total = (nums[0] ?? 0) * 3600 + (nums[1] ?? 0) * 60 + (nums[2] ?? 0);
  return total > 0 ? total : null;
}

function buildTopChannels(candidates: OpportunityCandidate[]): OpportunityChannelSummary[] {
  const map = new Map<
    string,
    {
      channel: string;
      channelId?: string;
      count: number;
      velocitySum: number;
      velocityCount: number;
      bestScore: number | null;
    }
  >();
  for (const candidate of candidates) {
    const name = candidate.video.channel.trim();
    if (!name) continue;
    const channelId = candidate.video.channelId?.trim();
    const key = channelId ? `id:${channelId}` : `name:${name.toLowerCase()}`;
    const entry = map.get(key) ?? {
      channel: name,
      count: 0,
      velocitySum: 0,
      velocityCount: 0,
      bestScore: null,
    };
    if (!entry.channelId && channelId) {
      entry.channelId = channelId;
    }
    entry.count += 1;
    if (candidate.viewsPerDay !== null) {
      entry.velocitySum += candidate.viewsPerDay;
      entry.velocityCount += 1;
    }
    if (
      candidate.momentumScore !== null &&
      (entry.bestScore === null || candidate.momentumScore > entry.bestScore)
    ) {
      entry.bestScore = candidate.momentumScore;
    }
    map.set(key, entry);
  }
  return [...map.values()]
    .map((entry) => ({
      channel: entry.channel,
      ...(entry.channelId ? { channelId: entry.channelId } : {}),
      count: entry.count,
      avgViewsPerDay: entry.velocityCount > 0 ? entry.velocitySum / entry.velocityCount : null,
      bestScore: entry.bestScore,
    }))
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return (b.bestScore ?? -1) - (a.bestScore ?? -1);
    })
    .slice(0, 4);
}

function buildSimilarPairs(candidates: OpportunityCandidate[]): OpportunitySimilarPair[] {
  const sample = candidates.slice(0, 20);
  const pairs: OpportunitySimilarPair[] = [];
  for (let i = 0; i < sample.length; i += 1) {
    const left = sample[i];
    if (!left) continue;
    for (let j = i + 1; j < sample.length; j += 1) {
      const right = sample[j];
      if (!right) continue;
      if (left.video.title.trim().toLowerCase() === right.video.title.trim().toLowerCase())
        continue;
      const score = similarityScore(left.video.title, right.video.title);
      if (score >= 0.35) {
        pairs.push({
          leftTitle: left.video.title,
          rightTitle: right.video.title,
          similarity: score,
        });
      }
    }
  }
  return pairs.sort((a, b) => b.similarity - a.similarity).slice(0, 3);
}

export function analyzeOpportunityVideos(videos: Video[], now = Date.now()): OpportunityAnalysis {
  const seenIds = new Set<string>();
  const uniqueVideos: Video[] = [];
  for (const video of videos) {
    if (video.id) {
      if (seenIds.has(video.id)) continue;
      seenIds.add(video.id);
    }
    uniqueVideos.push(video);
  }
  const rows = uniqueVideos.map((video) => {
    const publishedAt = Date.parse(video.date ?? '');
    const isFutureDated = Number.isFinite(publishedAt) && publishedAt > now + 60_000;
    const views = isFutureDated ? null : readCount(video, 'views');
    const likes = isFutureDated ? null : readCount(video, 'likes');
    const comments = isFutureDated ? null : readCount(video, 'comments');
    const velocity = computeViewVelocity(video, now);
    const engagementRatePct =
      views !== null && views > 0 && likes !== null && comments !== null
        ? ((likes + comments) / views) * 100
        : null;
    const durationSeconds = parseVideoDurationSeconds(video.duration);
    const contentType: OpportunityContentType | null =
      durationSeconds !== null ? getContentType(durationSeconds) : null;
    return {
      video,
      views,
      likes,
      comments,
      viewsPerDay: velocity?.perDay ?? null,
      engagementRatePct,
      titleFormat: titleFormat(video.title),
      durationSeconds,
      contentType,
    };
  });

  // This is the current topic-search sample median, not a channel baseline.
  const medianViews = median(rows.flatMap((row) => (row.views === null ? [] : [row.views])));
  const medianViewsPerDay = median(
    rows.flatMap((row) => (row.viewsPerDay === null ? [] : [row.viewsPerDay])),
  );
  const engagementValues = rows.flatMap((row) =>
    row.engagementRatePct === null ? [] : [row.engagementRatePct],
  );
  const avgEngagementPct =
    engagementValues.length > 0
      ? engagementValues.reduce((sum, v) => sum + v, 0) / engagementValues.length
      : null;

  const candidates: OpportunityCandidate[] = rows.map((row) => {
    const relativeToMedian =
      row.views !== null && medianViews !== null && medianViews > 0
        ? row.views / medianViews
        : null;
    const momentumScore =
      relativeToMedian !== null && row.viewsPerDay !== null
        ? computeMomentumScore(relativeToMedian, row.viewsPerDay, 0, medianViews ?? 0)
        : null;
    return {
      ...row,
      relativeToMedian,
      momentumScore,
      band: momentumScore === null ? null : getScoreBand(momentumScore),
    };
  });

  candidates.sort((a, b) => {
    const scoreDifference = (b.momentumScore ?? -1) - (a.momentumScore ?? -1);
    if (scoreDifference) return scoreDifference;
    const velocityDifference = (b.viewsPerDay ?? -1) - (a.viewsPerDay ?? -1);
    if (velocityDifference) return velocityDifference;
    return (Date.parse(b.video.date ?? '') || 0) - (Date.parse(a.video.date ?? '') || 0);
  });

  const titleFormats: Record<TitleFormat, number> = {
    'number-led': 0,
    question: 0,
    'how-to': 0,
    'personal-story': 0,
    statement: 0,
  };
  const bandCounts: OpportunityBandCounts = { fire: 0, hot: 0, warm: 0, unscored: 0 };
  const shortViews: number[] = [];
  const longViews: number[] = [];
  let shortCount = 0;
  let longCount = 0;

  for (const candidate of candidates) {
    titleFormats[candidate.titleFormat] += 1;
    if (candidate.band === 'fire') bandCounts.fire += 1;
    else if (candidate.band === 'hot') bandCounts.hot += 1;
    else if (candidate.band === 'warm') bandCounts.warm += 1;
    else bandCounts.unscored += 1;

    if (candidate.contentType === 'short') {
      shortCount += 1;
      if (candidate.views !== null) shortViews.push(candidate.views);
    } else if (candidate.contentType === 'long') {
      longCount += 1;
      if (candidate.views !== null) longViews.push(candidate.views);
    }
  }

  return {
    candidates,
    medianViews,
    medianViewsPerDay,
    avgEngagementPct,
    titleFormats,
    bandCounts,
    lengthSplit: {
      shortCount,
      longCount,
      shortMedianViews: median(shortViews),
      longMedianViews: median(longViews),
    },
    topPatterns: summarizePatterns(candidates.map((c) => ({ title: c.video.title }))),
    topChannels: buildTopChannels(candidates),
    similarPairs: buildSimilarPairs(candidates),
    analyzedVideos: uniqueVideos.length,
    scoredVideos: candidates.filter((candidate) => candidate.momentumScore !== null).length,
  };
}
