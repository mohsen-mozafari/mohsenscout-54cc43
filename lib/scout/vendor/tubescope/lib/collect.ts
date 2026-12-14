import type { ChannelDataset } from '../types';
import {
  fetchChannelMeta,
  fetchAllVideoIds,
  fetchVideosByIds,
  type FetchJson,
} from './youtube-api';
import { computeVideoRows, computeChannelSummary } from './metrics';

export interface CollectDeps {
  apiKey: string;
  fetchJson: FetchJson;
}

export type CollectPhase = 'ids' | 'details';
export type ProgressCb = (fetched: number, total: number, phase?: CollectPhase) => void;

export interface CollectOptions {
  maxVideos?: number;
  signal?: AbortSignal;
  now?: Date;
}

export async function collectChannelDataset(
  deps: CollectDeps,
  channelId: string,
  onProgress?: ProgressCb,
  options: CollectOptions = {},
): Promise<ChannelDataset> {
  const { apiKey, fetchJson } = deps;
  const signal = options.signal;
  const maxVideos = Math.max(1, Math.min(200, Math.floor(options.maxVideos ?? 200)));
  const now = options.now ?? new Date();
  const channel = await fetchChannelMeta(fetchJson, apiKey, channelId, signal);
  if (!channel.uploadsPlaylistId) {
    throw new Error('This channel does not expose a public uploads playlist.');
  }
  const total = channel.videoCount || maxVideos;
  onProgress?.(0, Math.min(total, maxVideos), 'ids');
  const ids = await fetchAllVideoIds(
    fetchJson,
    apiKey,
    channel.uploadsPlaylistId,
    (count) => onProgress?.(count, Math.min(total, maxVideos), 'ids'),
    maxVideos,
    signal,
  );
  const videos = await fetchVideosByIds(
    fetchJson,
    apiKey,
    ids,
    (count) => onProgress?.(count, ids.length, 'details'),
    signal,
  );
  const validVideos = videos.filter((video) => {
    const publishedAt = Date.parse(video.publishedAt);
    return Number.isFinite(publishedAt) && publishedAt <= now.getTime();
  });
  const rows = computeVideoRows(validVideos, now);
  const summary = computeChannelSummary(rows);
  return { channel, summary, videos: rows, generatedAt: now.toISOString() };
}
