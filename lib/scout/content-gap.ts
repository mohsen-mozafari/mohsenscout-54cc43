import type { Story } from './feed';
import { clusterStories } from './research-utils';
import { tokenizeTitle } from './vendor/openoutlier/ai';
import type { Video } from './youtube';

export type ContentGapCoverage = 'untracked' | 'low' | 'covered';

export interface ContentGapItem {
  id: string;
  label: string;
  query: string;
  storyCount: number;
  latestAt: number;
  matchingVideos: number;
  coverageStatus: ContentGapCoverage;
  gapScore: number;
}

function readViewCount(video: Video): number {
  const raw = video.stats.find((item) => item.label === 'views')?.count;
  if (!raw || !/^\d+$/.test(raw)) return 0;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) ? parsed : 0;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? (sorted[mid] ?? 0) : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

/**
 * Compares recent Space News story clusters against the current YouTube Radar video sample
 * to surface trending stories that have little or no strong video coverage yet.
 */
export function computeNewsContentGaps(
  stories: Story[],
  videos: Video[],
  options?: { now?: number; maxItems?: number },
): ContentGapItem[] {
  if (stories.length === 0) return [];
  const now = options?.now ?? Date.now();
  const maxItems = Math.max(1, options?.maxItems ?? 4);
  const sevenDaysAgo = now - 7 * 86_400_000;

  const recentStories = stories.filter((story) => {
    const ts = story.date;
    return (
      typeof ts === 'number' && Number.isFinite(ts) && ts >= sevenDaysAgo && ts <= now + 60_000
    );
  });
  const pool = recentStories.length >= 3 ? recentStories : stories;
  const clusters = clusterStories(pool);

  const videoTokens = videos.map((video) => ({
    tokens: new Set(tokenizeTitle(video.title)),
    views: readViewCount(video),
  }));
  const medianVideoViews = median(
    videoTokens.map((entry) => entry.views).filter((count) => count > 0),
  );

  const gaps: ContentGapItem[] = [];
  for (const cluster of clusters) {
    const lead = cluster.story;
    const titleTokens = tokenizeTitle(lead.title);
    if (titleTokens.length < 2) continue;
    const queryTokens = [...new Set(titleTokens)].slice(0, 4);
    const query = queryTokens.join(' ');
    const querySet = new Set(queryTokens);
    const neededMatches = queryTokens.length >= 3 ? 2 : 1;

    const distinctSources = new Set<string>();
    const clusterStoriesList = [lead, ...cluster.related];
    let latestAt = 0;
    for (const story of clusterStoriesList) {
      if (story.source) distinctSources.add(story.source.trim().toLowerCase());
      const ts = story.date;
      if (typeof ts === 'number' && Number.isFinite(ts) && ts > latestAt) latestAt = ts;
    }
    const sourceCount = Math.max(1, distinctSources.size);

    let matchingVideos = 0;
    let bestMatchedViews = 0;
    for (const video of videoTokens) {
      let overlap = 0;
      for (const token of querySet) {
        if (video.tokens.has(token)) overlap += 1;
      }
      if (overlap >= neededMatches) {
        matchingVideos += 1;
        if (video.views > bestMatchedViews) bestMatchedViews = video.views;
      }
    }

    let coverageStatus: ContentGapCoverage;
    if (matchingVideos === 0) {
      coverageStatus = 'untracked';
    } else if (
      matchingVideos <= 2 ||
      (medianVideoViews > 0 && bestMatchedViews < medianVideoViews)
    ) {
      coverageStatus = 'low';
    } else {
      coverageStatus = 'covered';
    }

    if (coverageStatus === 'covered') continue;

    const ageHours = latestAt > 0 ? Math.max(1, (now - latestAt) / 3_600_000) : 72;
    const recencyBoost = ageHours <= 24 ? 1.5 : ageHours <= 72 ? 1.2 : 1;
    const coverageBoost = coverageStatus === 'untracked' ? 2.0 : 1.15;
    const gapScore = Number((sourceCount * coverageBoost * recencyBoost).toFixed(2));

    gaps.push({
      id: lead.id || `${query}-${latestAt}`,
      label: lead.title.trim(),
      query,
      storyCount: sourceCount,
      latestAt,
      matchingVideos,
      coverageStatus,
      gapScore,
    });
  }

  return gaps.sort((a, b) => b.gapScore - a.gapScore || b.latestAt - a.latestAt).slice(0, maxItems);
}
