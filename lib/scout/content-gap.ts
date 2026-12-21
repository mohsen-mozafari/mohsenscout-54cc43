import type { Story } from './feed';
import { clusterStories, type GlossaryEntry } from './research-utils';
import { normalizeResearchText, tokenizeTitle } from './vendor/openoutlier/ai';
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
  onTopic: boolean;
}

export interface ContentGapOptions {
  now?: number;
  maxItems?: number;
  query?: string;
  glossary?: GlossaryEntry[];
  extraVideos?: Video[];
}

export interface ClassifiedContentGaps {
  onTopicGaps: ContentGapItem[];
  freshHeadlines: ContentGapItem[];
  allGaps: ContentGapItem[];
}

interface NormalizedGlossaryRule {
  sourceNorm: string;
  targetNorm: string;
  sourceTokens: string[];
  targetTokens: string[];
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

function buildGlossaryRules(glossary?: GlossaryEntry[]): NormalizedGlossaryRule[] {
  if (!glossary || glossary.length === 0) return [];
  const rules: NormalizedGlossaryRule[] = [];
  for (const entry of glossary) {
    const sourceNorm = normalizeResearchText(entry.source);
    const targetNorm = normalizeResearchText(entry.target);
    if (!sourceNorm || !targetNorm) continue;
    const sourceTokens = tokenizeTitle(entry.source);
    const targetTokens = tokenizeTitle(entry.target);
    if (sourceTokens.length === 0 || targetTokens.length === 0) continue;
    rules.push({ sourceNorm, targetNorm, sourceTokens, targetTokens });
  }
  return rules;
}

function matchesPhrase(
  normalizedText: string,
  tokenSet: Set<string>,
  phraseNorm: string,
  phraseTokens: string[],
): boolean {
  if (!phraseNorm || phraseTokens.length === 0) return false;
  if (phraseTokens.length === 1) {
    const first = phraseTokens[0];
    return first !== undefined && tokenSet.has(first);
  }
  return normalizedText.includes(phraseNorm);
}

/**
 * Expands a text's normalized token set bidirectionally across the user's bilingual glossary
 * so English news headlines can match Persian video titles and vice versa.
 */
function expandTokensWithGlossary(
  text: string,
  baseTokens: string[],
  rules: NormalizedGlossaryRule[],
): Set<string> {
  const expanded = new Set(baseTokens);
  if (rules.length === 0 || !text) return expanded;
  const norm = normalizeResearchText(text);
  for (const rule of rules) {
    const hitSource = matchesPhrase(norm, expanded, rule.sourceNorm, rule.sourceTokens);
    const hitTarget = matchesPhrase(norm, expanded, rule.targetNorm, rule.targetTokens);
    if (hitSource) {
      for (const token of rule.targetTokens) expanded.add(token);
      if (rule.targetNorm.length >= 2) expanded.add(rule.targetNorm);
    }
    if (hitTarget) {
      for (const token of rule.sourceTokens) expanded.add(token);
      if (rule.sourceNorm.length >= 2) expanded.add(rule.sourceNorm);
    }
  }
  return expanded;
}

function computeGapClusters(
  stories: Story[],
  videos: Video[],
  options?: ContentGapOptions,
): ContentGapItem[] {
  if (stories.length === 0) return [];
  const now = options?.now ?? Date.now();
  const sevenDaysAgo = now - 7 * 86_400_000;
  const glossaryRules = buildGlossaryRules(options?.glossary);

  const recentStories = stories.filter((story) => {
    const ts = story.date;
    return (
      typeof ts === 'number' && Number.isFinite(ts) && ts >= sevenDaysAgo && ts <= now + 60_000
    );
  });
  const pool = recentStories.length >= 3 ? recentStories : stories;
  const clusters = clusterStories(pool);

  const seenVideoIds = new Set<string>();
  const combinedVideos: Video[] = [];
  for (const video of [...videos, ...(options?.extraVideos ?? [])]) {
    if (video.id) {
      if (seenVideoIds.has(video.id)) continue;
      seenVideoIds.add(video.id);
    }
    combinedVideos.push(video);
  }

  const videoTokens = combinedVideos.map((video) => {
    const base = tokenizeTitle(video.title);
    return {
      tokens: expandTokensWithGlossary(video.title, base, glossaryRules),
      views: readViewCount(video),
    };
  });
  const medianVideoViews = median(
    videoTokens.map((entry) => entry.views).filter((count) => count > 0),
  );

  const queryText = options?.query?.trim() ?? '';
  const queryTokenSet = queryText
    ? expandTokensWithGlossary(queryText, tokenizeTitle(queryText), glossaryRules)
    : new Set<string>();

  const gaps: ContentGapItem[] = [];
  for (const cluster of clusters) {
    const lead = cluster.story;
    const titleTokens = tokenizeTitle(lead.title);
    if (titleTokens.length < 2) continue;
    const queryTokens = [...new Set(titleTokens)].slice(0, 4);
    const query = queryTokens.join(' ');
    const matchTokenSet = expandTokensWithGlossary(lead.title, queryTokens, glossaryRules);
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

    const distinguishingTokens = new Set(
      [...matchTokenSet].filter((token) => !queryTokenSet.has(token)),
    );

    let matchingVideos = 0;
    let bestMatchedViews = 0;
    for (const video of videoTokens) {
      let overlap = 0;
      let distinguishingOverlap = 0;
      for (const token of matchTokenSet) {
        if (video.tokens.has(token)) {
          overlap += 1;
          if (distinguishingTokens.has(token)) distinguishingOverlap += 1;
        }
      }
      const hasTopicSpecificMatch =
        queryTokenSet.size === 0 || distinguishingTokens.size === 0 || distinguishingOverlap >= 1;
      if (overlap >= neededMatches && hasTopicSpecificMatch) {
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

    let onTopic = false;
    if (queryTokenSet.size > 0) {
      for (const token of matchTokenSet) {
        if (queryTokenSet.has(token)) {
          onTopic = true;
          break;
        }
      }
    }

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
      onTopic,
    });
  }

  return gaps.sort((a, b) => b.gapScore - a.gapScore || b.latestAt - a.latestAt);
}

/**
 * Splits news content gaps into gaps related to the active Radar query vs fresh
 * multi-source headlines outside the current search scope.
 */
export function classifyNewsContentGaps(
  stories: Story[],
  videos: Video[],
  options?: ContentGapOptions,
): ClassifiedContentGaps {
  const maxItems = Math.max(1, options?.maxItems ?? 4);
  const all = computeGapClusters(stories, videos, options);
  const onTopicGaps = all.filter((item) => item.onTopic).slice(0, maxItems);
  const freshHeadlines = all.filter((item) => !item.onTopic).slice(0, maxItems);
  return {
    onTopicGaps,
    freshHeadlines,
    allGaps: all.slice(0, maxItems),
  };
}

/**
 * Compares recent Space News story clusters against YouTube videos (and optional Search/Saved videos)
 * to surface trending stories that have little or no strong video coverage yet.
 */
export function computeNewsContentGaps(
  stories: Story[],
  videos: Video[],
  options?: ContentGapOptions,
): ContentGapItem[] {
  const maxItems = Math.max(1, options?.maxItems ?? 4);
  return computeGapClusters(stories, videos, options).slice(0, maxItems);
}
