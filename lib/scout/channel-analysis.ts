import { z } from 'zod';
import type { ChannelDataset, VideoRow } from './vendor/tubescope/types';
import { collectChannelDataset } from './vendor/tubescope/lib/collect';
import type { ProgressCb } from './vendor/tubescope/lib/collect';
import type { FetchJson } from './vendor/tubescope/lib/youtube-api';
import { HttpError, request } from './network';
import { URL } from './urls';
import {
  consistencyCV,
  distributionBuckets,
  durationSplit,
  uploadsPerMonth,
  viewsSkew,
} from './vendor/tubescope/lib/report-metrics';
import {
  bestTimeHeatmap,
  bestTimeMedianHeatmap,
  topTags,
  velocityLeaders,
  winningTitleWords,
} from './vendor/tubescope/lib/report-insights';
import {
  computeMomentumScore,
  getContentType,
  getScoreBand,
  similarityScore,
  summarizePatterns,
  summarizePhrases,
  titleFormat,
  type ScoreBand,
  type TitleFormat,
} from './vendor/openoutlier-scoring';

export interface BestTimeSlot {
  day: string;
  hourUtc: number;
  averageViews: number;
  medianViews: number;
  uploadCount: number;
  lowSample: boolean;
}

export interface RelatedTitlePair {
  firstTitle: string;
  secondTitle: string;
  similarity: number;
}

export interface RankedChannelVideo {
  row: VideoRow;
  momentumScore: number | null;
  band: ScoreBand | null;
  contentType: 'long' | 'short' | 'unknown';
  titleFormat: TitleFormat;
}

export interface ChannelAnalysis {
  channelId: string;
  dataset: ChannelDataset;
  candidates: RankedChannelVideo[];
  viewsSkew: number | null;
  consistencyCV: number | null;
  uploadsPerMonth: number | null;
  durationSplit: ReturnType<typeof durationSplit>;
  distribution: ReturnType<typeof distributionBuckets>;
  uploadHeatmap: number[][];
  bestTimes: BestTimeSlot[];
  topTags: ReturnType<typeof topTags>;
  winningTitleWords: ReturnType<typeof winningTitleWords>;
  titlePatterns: string[];
  titlePhrases: string[];
  velocityLeaders: VideoRow[];
  relatedTitlePairs: RelatedTitlePair[];
  sampleConfidence: 'high' | 'medium' | 'low';
}

export interface ChannelQuotaDelta {
  detailRequests?: number;
  uncertainRequests?: number;
  uncertainGeneralRequests?: number;
}

export type ChannelQuotaReporter = (units: number, buckets: ChannelQuotaDelta) => void;

const channelApiReasonSchema = z.object({ reason: z.string().optional() });
const channelApiErrorSchema = z.object({
  error: z
    .object({
      status: z.string().optional(),
      message: z.string().optional(),
      errors: z.array(channelApiReasonSchema).optional(),
      details: z.array(channelApiReasonSchema).optional(),
    })
    .optional(),
});

class ChannelApiError extends HttpError {
  constructor(status: number, reason: string, message: string) {
    super(status, reason);
    this.name = 'ChannelApiError';
    this.message = message;
  }
}

export function createChannelFetchJson<TToken = void>(
  onQuotaCharge: ChannelQuotaReporter,
  timeoutMs = 15_000,
  beforeRequest?: () => TToken,
  afterRequest?: (token: TToken | undefined) => void,
): FetchJson {
  return async (url, signal) => {
    if (signal?.aborted) {
      const error = new Error('Aborted');
      error.name = 'AbortError';
      throw error;
    }
    const token = beforeRequest?.();
    let responseReceived = false;
    try {
      const requestUrl = new URL(url);
      const apiKey = requestUrl.searchParams.get('key');
      requestUrl.searchParams.delete('key');
      return await request(
        requestUrl.toString(),
        async (response) => {
          responseReceived = true;
          // A YouTube API response consumes a read unit even when its HTTP status is an error.
          onQuotaCharge(1, { detailRequests: 1 });
          const payload: unknown = await response.json().catch(() => ({}));
          if (!response.ok) {
            const parsed = channelApiErrorSchema.safeParse(payload);
            const apiError = parsed.success ? parsed.data.error : undefined;
            const firstReason =
              apiError?.details?.[0]?.reason ??
              apiError?.errors?.[0]?.reason ??
              apiError?.status ??
              '';
            throw new ChannelApiError(
              response.status,
              firstReason,
              apiError?.message ?? `YouTube API request failed (HTTP ${response.status}).`,
            );
          }
          if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
            throw new Error('YouTube returned an invalid API response.');
          }
          return payload;
        },
        {
          signal,
          ...(apiKey ? { headers: { 'X-Goog-Api-Key': apiKey } } : {}),
        },
        timeoutMs,
      );
    } catch (error) {
      // If no response arrived and the user did not abort locally, record it as uncertain.
      if (!responseReceived && !signal?.aborted) {
        onQuotaCharge(0, { uncertainRequests: 1, uncertainGeneralRequests: 1 });
      }
      throw error;
    } finally {
      afterRequest?.(token);
    }
  };
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function parseYouTubeChannelUrl(input: string): URL | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  // Require an exact YouTube hostname; a YouTube-looking path on another host is not a channel URL.
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : 'https://' + trimmed;
  try {
    const parsed = new URL(candidate);
    const host = parsed.hostname.toLowerCase();
    if (
      (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') ||
      !['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(host)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function extractChannelId(input: string): string | null {
  const trimmed = input.trim();
  if (/^UC[\w-]{20,}$/i.test(trimmed)) return trimmed;
  const parsed = parseYouTubeChannelUrl(trimmed);
  const match = parsed?.pathname.match(/^\/channel\/(UC[\w-]{20,})(?:\/[^/]+)?\/?$/i);
  return match?.[1] ?? null;
}

export function extractChannelHandle(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (/^@[\p{L}\p{M}\p{N}._-]+$/u.test(trimmed)) return trimmed.slice(1);
  const parsed = parseYouTubeChannelUrl(trimmed);
  if (!parsed) return null;
  let decodedPath = parsed.pathname;
  try {
    decodedPath = decodeURIComponent(parsed.pathname);
  } catch {
    return null;
  }
  const match = decodedPath.match(/^\/@([\p{L}\p{M}\p{N}._-]+)(?:\/.*)?$/u);
  return match?.[1] ?? null;
}

export function extractChannelUsername(input: string): string | null {
  const parsed = parseYouTubeChannelUrl(input);
  if (!parsed) return null;
  let decodedPath = parsed.pathname;
  try {
    decodedPath = decodeURIComponent(parsed.pathname);
  } catch {
    return null;
  }
  const match = decodedPath.match(/^\/user\/([\p{L}\p{M}\p{N}._-]+)(?:\/.*)?$/iu);
  return match?.[1] ?? null;
}

export async function resolveChannelId(
  input: string,
  apiKey: string,
  fetchJson: FetchJson,
  signal?: AbortSignal,
): Promise<string> {
  const directId = extractChannelId(input);
  if (directId) return directId;
  const handle = extractChannelHandle(input);
  const username = handle ? null : extractChannelUsername(input);
  if (!handle && !username) {
    throw new Error(
      'Enter a channel ID, a /channel/UC… URL, a /user/… link, or a YouTube @handle URL.',
    );
  }
  const queryParam = handle
    ? 'forHandle=' + encodeURIComponent(handle)
    : 'forUsername=' + encodeURIComponent(username!);
  const url =
    'https://www.googleapis.com/youtube/v3/channels?part=id&' +
    queryParam +
    '&key=' +
    encodeURIComponent(apiKey);
  const response = await fetchJson(url, signal);
  const channelId = response.items?.[0]?.id;
  if (typeof channelId !== 'string' || !/^UC[\w-]{20,}$/i.test(channelId)) {
    throw new Error(
      'YouTube could not resolve this channel. Check the URL or paste its channel ID.',
    );
  }
  return channelId;
}

export function buildChannelAnalysis(
  dataset: ChannelDataset,
  channelId = dataset.channel.id,
): ChannelAnalysis {
  const candidates: RankedChannelVideo[] = dataset.videos.map((row) => {
    const canScore = row.viewsAvailable !== false && dataset.summary.medianViews > 0;
    const momentumScore = canScore
      ? computeMomentumScore(
          row.outlierScore,
          row.viewsPerDay,
          dataset.channel.subscriberCount,
          dataset.summary.medianViews,
        )
      : null;
    return {
      row,
      momentumScore,
      band: momentumScore === null ? null : getScoreBand(momentumScore),
      contentType: row.durationSeconds > 0 ? getContentType(row.durationSeconds) : 'unknown',
      titleFormat: titleFormat(row.title),
    };
  });
  candidates.sort(
    (a, b) =>
      (b.momentumScore ?? -1) - (a.momentumScore ?? -1) || b.row.viewsPerDay - a.row.viewsPerDay,
  );

  const heatmap = bestTimeHeatmap(dataset.videos);
  const medianHeatmap = bestTimeMedianHeatmap(dataset.videos);
  const slotCounts = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => 0));
  let measuredUploads = 0;
  for (const row of dataset.videos) {
    if (row.viewsAvailable === false) continue;
    measuredUploads += 1;
    const date = new Date(row.publishedAt);
    const day = date.getUTCDay();
    const hour = date.getUTCHours();
    if (Number.isFinite(date.getTime())) {
      const daySlots = slotCounts[day];
      if (daySlots) daySlots[hour] = (daySlots[hour] ?? 0) + 1;
    }
  }
  const bestTimes: BestTimeSlot[] = [];
  for (let day = 0; day < heatmap.length; day++) {
    for (let hour = 0; hour < (heatmap[day]?.length ?? 0); hour++) {
      const averageViews = heatmap[day]?.[hour] ?? 0;
      const medianViews = medianHeatmap[day]?.[hour] ?? 0;
      const uploadCount = slotCounts[day]?.[hour] ?? 0;
      if (averageViews > 0 || medianViews > 0)
        bestTimes.push({
          day: DAY_NAMES[day] ?? String(day),
          hourUtc: hour,
          averageViews,
          medianViews,
          uploadCount,
          lowSample: uploadCount < 2,
        });
    }
  }
  bestTimes.sort((a, b) => {
    if (a.lowSample !== b.lowSample) return a.lowSample ? 1 : -1;
    if (b.medianViews !== a.medianViews) return b.medianViews - a.medianViews;
    return b.averageViews - a.averageViews;
  });

  const similarityPool = candidates
    .filter((candidate) => candidate.momentumScore !== null)
    .slice(0, 20);
  const relatedTitlePairs: RelatedTitlePair[] = [];
  const seenPairKeys = new Set<string>();
  for (let i = 0; i < similarityPool.length; i++) {
    for (let j = i + 1; j < similarityPool.length; j++) {
      const first = similarityPool[i];
      const second = similarityPool[j];
      if (!first || !second) continue;
      const firstNormalized = first.row.title.trim().toLowerCase();
      const secondNormalized = second.row.title.trim().toLowerCase();
      if (!firstNormalized || firstNormalized === secondNormalized) continue;
      const pairKey =
        firstNormalized < secondNormalized
          ? `${firstNormalized}::${secondNormalized}`
          : `${secondNormalized}::${firstNormalized}`;
      if (seenPairKeys.has(pairKey)) continue;
      const similarity = similarityScore(first.row.title, second.row.title);
      if (similarity >= 0.25) {
        seenPairKeys.add(pairKey);
        relatedTitlePairs.push({
          firstTitle: first.row.title,
          secondTitle: second.row.title,
          similarity,
        });
      }
    }
  }
  relatedTitlePairs.sort((a, b) => b.similarity - a.similarity);

  const titleInputs = dataset.videos.map((video) => ({ title: video.title }));
  const sampleConfidence: 'high' | 'medium' | 'low' =
    measuredUploads >= 30 ? 'high' : measuredUploads >= 10 ? 'medium' : 'low';

  return {
    channelId,
    dataset,
    candidates,
    viewsSkew: dataset.summary.medianViews > 0 ? viewsSkew(dataset.videos) : null,
    consistencyCV: dataset.summary.meanViews > 0 ? consistencyCV(dataset.videos) : null,
    uploadsPerMonth: uploadsPerMonth(dataset.videos),
    durationSplit: durationSplit(dataset.videos, 180),
    distribution: distributionBuckets(dataset.videos),
    uploadHeatmap: heatmap,
    bestTimes: bestTimes.slice(0, 5),
    topTags: topTags(dataset.videos, 12),
    winningTitleWords:
      dataset.summary.medianViews > 0
        ? winningTitleWords(
            dataset.videos.filter((video) => video.viewsAvailable !== false),
            15,
            15,
          )
        : [],
    titlePatterns: summarizePatterns(titleInputs),
    titlePhrases: summarizePhrases(titleInputs),
    velocityLeaders: velocityLeaders(dataset.videos, 10),
    relatedTitlePairs: relatedTitlePairs.slice(0, 8),
    sampleConfidence,
  };
}

export async function loadChannelAnalysis(
  input: string,
  apiKey: string,
  fetchJson: FetchJson,
  onProgress?: ProgressCb,
  signal?: AbortSignal,
): Promise<ChannelAnalysis> {
  const channelId = await resolveChannelId(input, apiKey, fetchJson, signal);
  const dataset = await collectChannelDataset({ apiKey, fetchJson }, channelId, onProgress, {
    maxVideos: 200,
    signal,
  });
  if (signal?.aborted) {
    const abortErr = new Error('Aborted');
    abortErr.name = 'AbortError';
    throw abortErr;
  }
  if (dataset.videos.length === 0) {
    throw new Error('No public uploads with usable video metadata were returned for this channel.');
  }
  return buildChannelAnalysis(dataset, channelId);
}
