import { computeViewVelocity } from './research-utils';
import {
  computeMomentumScore,
  getContentType,
  getScoreBand,
  parseDurationToSeconds,
  similarityScore,
  summarizePatterns,
  summarizePhrases,
  titleFormat,
  type ScoreBand,
  type TitleFormat,
} from './vendor/openoutlier-scoring';
import type { Video } from './youtube';

export type OpportunityContentType = 'short' | 'long';
export type SampleConfidence = 'high' | 'medium' | 'low';
export type OpportunityBaselineKind = 'short' | 'long' | 'sample';
export type OpportunityMarketKind = 'blue-ocean' | 'active' | 'saturated' | 'early';

export type OpportunityMarketSignal = {
  kind: OpportunityMarketKind;
  label: string;
  rationale: string;
};

export type RadarVideoSnapshot = {
  views: number;
  capturedAt: number;
};

export type OpportunityAnalyzeOptions = {
  /** Search query used to generate this sample (excluded from recurring hook chips). */
  query?: string;
  /** Optional map of YouTube channelId -> public subscriber count from channels.list. */
  subscriberCounts?: Record<string, number>;
  /** Optional earlier Radar view snapshots keyed by videoId for cross-scan Velocity Delta. */
  previousSnapshots?: Record<string, RadarVideoSnapshot>;
};

export type OpportunityCandidate = {
  video: Video;
  views: number | null;
  likes: number | null;
  comments: number | null;
  viewsPerDay: number | null;
  viewsDelta: number | null;
  deltaHours: number | null;
  velocityDeltaPerDay: number | null;
  engagementRatePct: number | null;
  relativeToMedian: number | null;
  baselineKind: OpportunityBaselineKind;
  channelSubscribers: number | null;
  /** Icon-Method breakout ratio: video views divided by channel subscribers. */
  viewsPerSub: number | null;
  momentumScore: number | null;
  band: ScoreBand | null;
  scoreReasons: string[];
  confidence: SampleConfidence;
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
  subscribers: number | null;
};

export type OpportunitySimilarPair = {
  leftTitle: string;
  rightTitle: string;
  similarity: number;
  crossChannel: boolean;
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
  topPhrases: string[];
  topChannels: OpportunityChannelSummary[];
  similarPairs: OpportunitySimilarPair[];
  analyzedVideos: number;
  scoredVideos: number;
  sampleConfidence: SampleConfidence;
  sampleNote: string;
  marketSignal: OpportunityMarketSignal;
  subscribersLoaded: boolean;
  /** YouTube Data API v3 does not expose vertical aspect ratio, so ≤3m is duration-based only. */
  shortDurationIsEstimate: true;
};

const PEER_BASELINE_MIN_VIDEOS = 4;
const MIN_SNAPSHOT_DELTA_MS = 15 * 60_000;

function readCount(video: Video, label: string): number | null {
  const raw = video.stats.find((item) => item.label.trim().toLowerCase() === label.toLowerCase())
    ?.count;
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

function computeEngagementMultiplier(views: number | null, engagementPct: number | null): number {
  if (views === null || views < 200 || engagementPct === null || !Number.isFinite(engagementPct)) {
    return 1;
  }
  // Smooth, bounded multiplier around ~2.4% engagement so clicks without substance don't dominate.
  return Math.max(0.9, Math.min(1.2, 0.94 + Math.min(Math.max(engagementPct, 0), 10) * 0.025));
}

/**
 * Topic-relative audience reach multiplier for Opportunity Radar:
 * rewards smaller channels whose video outperforms their subscriber base and dampens
 * large channels whose video reaches only a small fraction of their subscribers.
 */
function computeTopicAudienceFactor(videoViews: number | null, subscribers: number): number {
  if (subscribers <= 0 || videoViews === null || videoViews <= 0) return 1;
  const viewsPerSub = videoViews / subscribers;
  const factor = 1 + 0.35 * Math.log10(viewsPerSub / 0.1);
  return Number(Math.max(0.65, Math.min(1.75, factor)).toFixed(4));
}

function sampleConfidenceFor(scoredVideos: number): SampleConfidence {
  if (scoredVideos >= 20) return 'high';
  if (scoredVideos >= 8) return 'medium';
  return 'low';
}

function sampleNoteFor(scoredVideos: number, confidence: SampleConfidence): string {
  if (confidence === 'high') {
    return `High confidence (${scoredVideos} scored videos in sample)`;
  }
  if (confidence === 'medium') {
    return `Medium confidence (${scoredVideos} scored videos — scan 50 for stronger baseline)`;
  }
  return `Low sample (${scoredVideos} scored ${scoredVideos === 1 ? 'video' : 'videos'} — treat bands cautiously)`;
}

function computeMarketSignal(
  candidates: OpportunityCandidate[],
  bandCounts: OpportunityBandCounts,
  similarPairs: OpportunitySimilarPair[],
  scoredVideos: number,
): OpportunityMarketSignal {
  if (scoredVideos < 4) {
    return {
      kind: 'early',
      label: 'Early / Unproven',
      rationale: `Only ${scoredVideos} scored video(s) — pair with breaking news before committing a full production.`,
    };
  }
  const smallBreakouts = candidates.filter(
    (c) =>
      c.viewsPerSub !== null &&
      ((c.viewsPerSub >= 3 && (c.views ?? 0) >= 5_000) ||
        (c.channelSubscribers !== null &&
          c.channelSubscribers <= 100_000 &&
          c.viewsPerSub >= 2 &&
          (c.views ?? 0) >= 5_000)),
  ).length;
  const hotOrFire = bandCounts.fire + bandCounts.hot;
  const closeDuplicates = similarPairs.filter((p) => p.similarity >= 0.55).length;

  if (smallBreakouts >= 2 && closeDuplicates <= 1) {
    return {
      kind: 'blue-ocean',
      label: 'Blue-Ocean Breakout',
      rationale: `${smallBreakouts} smaller/topic-driven breakout(s) beating subscriber size with low title duplication — strong window for a sharp original angle.`,
    };
  }
  if (hotOrFire >= 2 && closeDuplicates >= 3) {
    return {
      kind: 'saturated',
      label: 'Saturated — Needs Contrarian Angle',
      rationale: `${hotOrFire} hot/fire hits and ${closeDuplicates} near-duplicate cross-channel title pairs — avoid generic explanations; lead with a paradox or fresh data.`,
    };
  }
  if (hotOrFire >= 2 || smallBreakouts >= 1) {
    return {
      kind: 'active',
      label: 'Active Demand',
      rationale: `${hotOrFire} hot/fire hit(s) and ${smallBreakouts} subscriber-beating breakout(s) confirm live viewer appetite.`,
    };
  }
  return {
    kind: 'early',
    label: 'Early / Low Momentum',
    rationale: `Few strong breakout outliers in the current scan (${hotOrFire} hot/fire) — test a fast Short or tie directly to breaking news.`,
  };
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
      subscribers: number | null;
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
      subscribers: null,
    };
    if (!entry.channelId && channelId) {
      entry.channelId = channelId;
    }
    if (entry.subscribers === null && candidate.channelSubscribers !== null) {
      entry.subscribers = candidate.channelSubscribers;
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
      subscribers: entry.subscribers,
    }))
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return (b.bestScore ?? -1) - (a.bestScore ?? -1);
    })
    .slice(0, 4);
}

function isSameChannel(a: Video, b: Video): boolean {
  const idA = a.channelId?.trim();
  const idB = b.channelId?.trim();
  if (idA && idB) return idA === idB;
  const nameA = a.channel.trim().toLowerCase();
  const nameB = b.channel.trim().toLowerCase();
  return Boolean(nameA && nameB && nameA === nameB);
}

function buildSimilarPairs(candidates: OpportunityCandidate[]): OpportunitySimilarPair[] {
  const sample = candidates.slice(0, 30);
  const pairs: OpportunitySimilarPair[] = [];
  for (let i = 0; i < sample.length; i += 1) {
    const left = sample[i];
    if (!left) continue;
    for (let j = i + 1; j < sample.length; j += 1) {
      const right = sample[j];
      if (!right) continue;
      if (left.video.title.trim().toLowerCase() === right.video.title.trim().toLowerCase())
        continue;
      // Only surface cross-channel repeated angles so one creator's series doesn't look like a market trend.
      if (isSameChannel(left.video, right.video)) continue;
      const score = similarityScore(left.video.title, right.video.title);
      if (score >= 0.35) {
        pairs.push({
          leftTitle: left.video.title,
          rightTitle: right.video.title,
          similarity: score,
          crossChannel: true,
        });
      }
    }
  }
  return pairs.sort((a, b) => b.similarity - a.similarity).slice(0, 4);
}

export function analyzeOpportunityVideos(
  videos: Video[],
  now = Date.now(),
  options?: OpportunityAnalyzeOptions,
): OpportunityAnalysis {
  const subscriberMap = options?.subscriberCounts ?? {};
  const previousSnapshots = options?.previousSnapshots ?? {};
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
    const ageDays =
      Number.isFinite(publishedAt) && !isFutureDated
        ? Math.max((now - publishedAt) / 86_400_000, 1 / 24)
        : null;
    const rawSubs = video.channelId ? subscriberMap[video.channelId] : undefined;
    const channelSubscribers =
      typeof rawSubs === 'number' && Number.isFinite(rawSubs) && rawSubs >= 0 ? rawSubs : null;
    const prev = video.id ? previousSnapshots[video.id] : undefined;
    let viewsDelta: number | null = null;
    let deltaHours: number | null = null;
    let velocityDeltaPerDay: number | null = null;
    if (
      prev &&
      views !== null &&
      Number.isFinite(prev.views) &&
      Number.isFinite(prev.capturedAt) &&
      now - prev.capturedAt >= MIN_SNAPSHOT_DELTA_MS &&
      views >= prev.views
    ) {
      viewsDelta = views - prev.views;
      deltaHours = (now - prev.capturedAt) / 3_600_000;
      velocityDeltaPerDay = deltaHours > 0 ? (viewsDelta / deltaHours) * 24 : null;
    }
    return {
      video,
      views,
      likes,
      comments,
      viewsPerDay: velocity?.perDay ?? null,
      viewsDelta,
      deltaHours,
      velocityDeltaPerDay,
      engagementRatePct,
      ageDays,
      channelSubscribers,
      titleFormat: titleFormat(video.title),
      durationSeconds,
      contentType,
    };
  });

  // Overall sample median (retained for summary display and small-cohort fallback).
  const medianViews = median(rows.flatMap((row) => (row.views === null ? [] : [row.views])));
  const medianViewsPerDay = median(
    rows.flatMap((row) => (row.viewsPerDay === null ? [] : [row.viewsPerDay])),
  );

  // Separate peer medians for Short (<=3m estimate) vs Long-form when each cohort has enough videos.
  const shortViewValues = rows.flatMap((row) =>
    row.contentType === 'short' && row.views !== null ? [row.views] : [],
  );
  const longViewValues = rows.flatMap((row) =>
    row.contentType === 'long' && row.views !== null ? [row.views] : [],
  );
  const shortMedianViews = median(shortViewValues);
  const longMedianViews = median(longViewValues);
  const useShortPeer =
    shortViewValues.length >= PEER_BASELINE_MIN_VIDEOS && (shortMedianViews ?? 0) > 0;
  const useLongPeer =
    longViewValues.length >= PEER_BASELINE_MIN_VIDEOS && (longMedianViews ?? 0) > 0;

  const engagementValues = rows.flatMap((row) =>
    row.engagementRatePct === null ? [] : [row.engagementRatePct],
  );
  const avgEngagementPct =
    engagementValues.length > 0
      ? engagementValues.reduce((sum, v) => sum + v, 0) / engagementValues.length
      : null;

  const candidates: OpportunityCandidate[] = rows.map((row) => {
    let baselineMedian = medianViews;
    let baselineKind: OpportunityBaselineKind = 'sample';
    if (row.contentType === 'short' && useShortPeer) {
      baselineMedian = shortMedianViews;
      baselineKind = 'short';
    } else if (row.contentType === 'long' && useLongPeer) {
      baselineMedian = longMedianViews;
      baselineKind = 'long';
    }

    const relativeToMedian =
      row.views !== null && baselineMedian !== null && baselineMedian > 0
        ? row.views / baselineMedian
        : null;
    const subs = row.channelSubscribers ?? 0;
    const engFactor = computeEngagementMultiplier(row.views, row.engagementRatePct);
    const audienceFactor = computeTopicAudienceFactor(row.views, subs);
    const rawMomentum =
      relativeToMedian !== null && row.viewsPerDay !== null && baselineMedian !== null
        ? computeMomentumScore(relativeToMedian, row.viewsPerDay, 0, baselineMedian)
        : null;
    const momentumScore =
      rawMomentum !== null ? Number((rawMomentum * audienceFactor * engFactor).toFixed(4)) : null;

    const scoreReasons: string[] = [];
    if (relativeToMedian !== null && relativeToMedian >= 1.5) {
      const peerSuffix =
        baselineKind === 'short' ? 'short' : baselineKind === 'long' ? 'long' : 'med';
      scoreReasons.push(`${relativeToMedian.toFixed(1)}× ${peerSuffix}`);
    }
    if (subs > 0 && row.views !== null && row.views > 0) {
      if (audienceFactor >= 1.15) scoreReasons.push('small-ch boost');
      else if (audienceFactor <= 0.85) scoreReasons.push('large-ch adj');
    }
    if (
      row.ageDays !== null &&
      row.ageDays <= 3 &&
      row.viewsPerDay !== null &&
      (medianViewsPerDay ?? 0) > 0
    ) {
      if (row.viewsPerDay >= (medianViewsPerDay ?? 0) * 1.5) scoreReasons.push('fresh spike');
    }
    if (engFactor >= 1.07) {
      scoreReasons.push('high eng');
    }
    if (
      row.velocityDeltaPerDay !== null &&
      row.viewsDelta !== null &&
      row.viewsDelta > 0 &&
      row.viewsPerDay !== null &&
      row.velocityDeltaPerDay >= Math.max(row.viewsPerDay * 1.25, 1000)
    ) {
      scoreReasons.push('accelerating');
    }

    const confidence: SampleConfidence =
      row.views === null || row.viewsPerDay === null
        ? 'low'
        : baselineKind !== 'sample' && row.channelSubscribers !== null
          ? 'high'
          : baselineKind !== 'sample' || row.channelSubscribers !== null
            ? 'medium'
            : 'low';

    const viewsPerSub =
      row.views !== null && row.channelSubscribers !== null && row.channelSubscribers > 0
        ? Number((row.views / row.channelSubscribers).toFixed(2))
        : null;

    return {
      video: row.video,
      views: row.views,
      likes: row.likes,
      comments: row.comments,
      viewsPerDay: row.viewsPerDay,
      viewsDelta: row.viewsDelta,
      deltaHours: row.deltaHours,
      velocityDeltaPerDay: row.velocityDeltaPerDay,
      engagementRatePct: row.engagementRatePct,
      relativeToMedian,
      baselineKind,
      channelSubscribers: row.channelSubscribers,
      viewsPerSub,
      momentumScore,
      band: momentumScore === null ? null : getScoreBand(momentumScore),
      scoreReasons: scoreReasons.slice(0, 3),
      confidence,
      titleFormat: row.titleFormat,
      durationSeconds: row.durationSeconds,
      contentType: row.contentType,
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
  let shortCount = 0;
  let longCount = 0;
  let subscribersLoaded = false;

  for (const candidate of candidates) {
    titleFormats[candidate.titleFormat] += 1;
    if (candidate.channelSubscribers !== null) subscribersLoaded = true;
    if (candidate.band === 'fire') bandCounts.fire += 1;
    else if (candidate.band === 'hot') bandCounts.hot += 1;
    else if (candidate.band === 'warm') bandCounts.warm += 1;
    else bandCounts.unscored += 1;

    if (candidate.contentType === 'short') {
      shortCount += 1;
    } else if (candidate.contentType === 'long') {
      longCount += 1;
    }
  }

  const scoredVideos = candidates.filter((candidate) => candidate.momentumScore !== null).length;
  const sampleConfidence = sampleConfidenceFor(scoredVideos);
  const similarPairs = buildSimilarPairs(candidates);
  const marketSignal = computeMarketSignal(candidates, bandCounts, similarPairs, scoredVideos);
  const titleInputs = candidates.map((c) => ({ title: c.video.title }));
  const patternOptions = options?.query ? { excludeQuery: options.query } : undefined;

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
      shortMedianViews,
      longMedianViews,
    },
    topPatterns: summarizePatterns(titleInputs, patternOptions),
    topPhrases: summarizePhrases(titleInputs, patternOptions),
    topChannels: buildTopChannels(candidates),
    similarPairs,
    analyzedVideos: uniqueVideos.length,
    scoredVideos,
    sampleConfidence,
    sampleNote: sampleNoteFor(scoredVideos, sampleConfidence),
    marketSignal,
    subscribersLoaded,
    shortDurationIsEstimate: true,
  };
}
