import { buildChannelAnalysis } from './channel-analysis';
import { computeNewsContentGaps, type ContentGapItem } from './content-gap';
import { canonicalStoryUrl, type Story } from './feed';
import { analyzeOpportunityVideos, type RadarVideoSnapshot } from './opportunity';
import type {
  GlossaryEntry,
  ItemAnnotation,
  LastChannelAnalysisSession,
  LastPythonScoutSession,
  LastRadarSession,
  LastSearchSession,
  ResearchProject,
} from './research-utils';
import { normalizeResearchText, tokenizeTitle } from './vendor/openoutlier/ai';
import type { Video } from './youtube';
import type { VideoTranscriptBundle } from './youtube-transcripts';

export interface MatchedSpaceStory {
  story: Story;
  relevanceScore: number;
  matchedTerms: string[];
  matchedFromLive?: boolean;
}

export interface OfflineRadarCandidateSummary {
  id: string;
  url: string;
  title: string;
  channel: string;
  subscribers: number | null;
  views: number | null;
  viewsPerDay: number | null;
  engagementRatePct: number | null;
  relativeToMedian: number | null;
  velocityDeltaPerDay: number | null;
  momentumScore: number | null;
  band: string | null;
  contentType: 'short' | 'long' | null;
}

export interface OfflineRadarIntel {
  query: string;
  savedAtIso: string;
  analyzedVideos: number;
  sampleConfidence: 'high' | 'medium' | 'low';
  topicMatchesProject: boolean;
  shortCount: number;
  longCount: number;
  shortMedianViews: number | null;
  longMedianViews: number | null;
  titleFormats: Record<string, number>;
  topPatterns: string[];
  topPhrases: string[];
  crossChannelPairs: Array<{ leftTitle: string; rightTitle: string; similarity: number }>;
  topCandidates: OfflineRadarCandidateSummary[];
}

export interface OfflinePythonRowSummary {
  videoId: string;
  url: string;
  title: string;
  channel: string;
  subscribers: number | null;
  views: number | null;
  viewsPerDay: number | null;
  viewsPerSub: number | null;
  viewsPerPeer: number | null;
  engagementPct: number | null;
  momentumScore: number | null;
  scoreReasons: string;
  format: string;
  published: string;
  topComment: string;
}

export interface OfflinePythonScoutIntel {
  topic: string;
  since: string;
  length: string;
  sort: string;
  savedAtIso: string;
  rowCount: number;
  topicMatchesProject: boolean;
  topRows: OfflinePythonRowSummary[];
}

export interface OfflineChannelOutlierSummary {
  videoId: string;
  url: string;
  title: string;
  views: number;
  viewsPerDay: number;
  outlierRatio: number;
  momentumScore: number | null;
  band: string | null;
  contentType: 'long' | 'short' | 'unknown';
}

export interface OfflineChannelIntel {
  channelId: string;
  channelTitle: string;
  subscriberCount: number | null;
  videoCount: number;
  medianViews: number;
  uploadsPerMonth: number | null;
  sampleConfidence: 'high' | 'medium' | 'low';
  topicMatchesProject: boolean;
  shortCount: number;
  longCount: number;
  shortMedianViews: number;
  longMedianViews: number;
  winningTitleWordsLong: Array<{ word: string; count: number }>;
  winningTitleWordsShort: Array<{ word: string; count: number }>;
  titlePatterns: string[];
  titlePhrases: string[];
  topTags: Array<{ tag: string; count: number }>;
  bestTimes: Array<{ day: string; hourUtc: number; medianViews: number; uploadCount: number }>;
  topOutliers: OfflineChannelOutlierSummary[];
}

export interface OfflineSearchVideoSummary {
  id: string;
  url: string;
  title: string;
  channel: string;
  duration: string;
  views: number | null;
  viewsPerDay: number | null;
  engagementRatePct: number | null;
}

export interface OfflineSearchIntel {
  query: string;
  savedAtIso: string;
  totalItems: number;
  topicMatchesProject: boolean;
  topVideos: OfflineSearchVideoSummary[];
}

export interface BrainSynthesis {
  activeEngines: string[];
  formatVerdict: 'long' | 'short' | 'hybrid';
  formatRationale: string;
  provenHookWords: string[];
  convergenceSignals: string[];
  competitorHooks: Array<{
    videoTitle: string;
    channel: string;
    openingHook: string;
    chapterCount: number;
  }>;
  audienceQuestions: string[];
  creatorTagSignals: Array<{ tag: string; title: string; note: string }>;
  recommendedUploadWindow: string;
}

export interface OfflineIntelCounts {
  matchedSpaceCount: number;
  liveMatchCount: number;
  gapCount: number;
  youtubeUpdateCount: number;
  radarVideoCount: number;
  pythonRowCount: number;
  channelVideoCount: number;
  searchVideoCount: number;
}

export interface OfflineProjectIntel {
  topicKeywords: string[];
  matchedSpaceStories: MatchedSpaceStory[];
  contentGaps: ContentGapItem[];
  youtubePolicyUpdates: Story[];
  radarIntel: OfflineRadarIntel | null;
  pythonScoutIntel: OfflinePythonScoutIntel | null;
  channelIntel: OfflineChannelIntel | null;
  searchIntel: OfflineSearchIntel | null;
  brainSynthesis: BrainSynthesis;
  counts: OfflineIntelCounts;
}

export interface CollectOfflineProjectIntelInput {
  project: ResearchProject;
  projectStories: Story[];
  projectVideos: Video[];
  annotations?: Record<string, ItemAnnotation>;
  glossary?: GlossaryEntry[];
  customFocus?: string;
  spaceDeskStories?: Story[];
  liveStories?: Story[];
  youtubeDeskStories?: Story[];
  savedVideos?: Video[];
  videoTranscripts?: Record<string, VideoTranscriptBundle | undefined>;
  lastRadarSearch?: LastRadarSession | null;
  radarHistory?: Record<string, RadarVideoSnapshot>;
  lastPythonScout?: LastPythonScoutSession | null;
  lastChannelAnalysis?: LastChannelAnalysisSession | null;
  lastSearch?: LastSearchSession | null;
}

const YOUTUBE_SIGNAL_RE =
  /\b(?:policy|policies|monetiz\w*|partner program|reused|repetitive|inauthentic|synthetic|ai|shorts|algorithm|recommendation|discovery|thumbnail|title|ctr|copyright)\b/i;

function buildProjectKeywordSet(params: {
  project: ResearchProject;
  projectStories: Story[];
  projectVideos: Video[];
  annotations?: Record<string, ItemAnnotation>;
  glossary?: GlossaryEntry[];
  customFocus?: string;
}): { tokens: Set<string>; phrases: string[] } {
  const { project, projectStories, projectVideos, annotations, glossary, customFocus } = params;
  const parts: string[] = [project.name, project.description ?? '', customFocus ?? ''];

  for (const s of projectStories) {
    parts.push(s.title);
    const note = annotations?.[`story:${s.id}`]?.note;
    if (note) parts.push(note);
  }
  for (const v of projectVideos) {
    parts.push(v.title);
    const note = annotations?.[`video:${v.id}`]?.note;
    if (note) parts.push(note);
  }

  const combined = parts.join(' ').trim();
  const baseTokens = tokenizeTitle(combined);
  const tokenSet = new Set<string>(baseTokens);
  const phrases: string[] = [];

  const normCombined = normalizeResearchText(combined);
  if (glossary && glossary.length > 0 && normCombined) {
    for (const entry of glossary) {
      const srcNorm = normalizeResearchText(entry.source);
      const tgtNorm = normalizeResearchText(entry.target);
      if (!srcNorm || !tgtNorm) continue;
      const srcTokens = tokenizeTitle(entry.source);
      const tgtTokens = tokenizeTitle(entry.target);
      const firstSrc = srcTokens[0];
      const firstTgt = tgtTokens[0];
      const hitSrc =
        (srcTokens.length === 1 && firstSrc !== undefined && tokenSet.has(firstSrc)) ||
        (srcTokens.length > 1 && normCombined.includes(srcNorm));
      const hitTgt =
        (tgtTokens.length === 1 && firstTgt !== undefined && tokenSet.has(firstTgt)) ||
        (tgtTokens.length > 1 && normCombined.includes(tgtNorm));

      if (hitSrc || hitTgt) {
        for (const t of [...srcTokens, ...tgtTokens]) tokenSet.add(t);
        if (srcNorm.length >= 3) phrases.push(srcNorm);
        if (tgtNorm.length >= 3) phrases.push(tgtNorm);
      }
    }
  }

  return { tokens: tokenSet, phrases };
}

function scoreTextRelevance(
  text: string,
  keywords: { tokens: Set<string>; phrases: string[] },
): { score: number; matched: string[] } {
  if (!text.trim() || keywords.tokens.size === 0) return { score: 0, matched: [] };
  const norm = normalizeResearchText(text);
  const textTokens = new Set(tokenizeTitle(text));
  const matched: string[] = [];
  let score = 0;

  for (const phrase of keywords.phrases) {
    if (norm.includes(phrase)) {
      score += 4;
      matched.push(phrase);
    }
  }
  for (const tok of keywords.tokens) {
    if (textTokens.has(tok)) {
      score += 2;
      matched.push(tok);
    }
  }
  return { score, matched: [...new Set(matched)].slice(0, 5) };
}

function readNum(val: unknown): number | null {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string' && val.trim()) {
    const cleaned = val.replace(/,/g, '').trim();
    const parsed = Number(cleaned);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function readStr(val: unknown): string {
  return typeof val === 'string' ? val.trim() : '';
}

function parseVideoStatNum(video: Video, label: string): number | null {
  const entry = video.stats.find((s) => s.label.toLowerCase() === label.toLowerCase());
  if (!entry) return null;
  return readNum(entry.count);
}

function formatCompactStat(val: number): string {
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(1)}M`;
  if (val >= 1_000) return `${(val / 1_000).toFixed(1)}K`;
  return String(Math.round(val));
}

function extractVideoIdFromRow(row: Record<string, unknown>): string {
  const direct = readStr(row['Video ID']);
  if (direct) return direct;
  const link = readStr(row['Video Link']);
  const match = link.match(/(?:v=|youtu\.be\/)([\w-]{11})/);
  return match?.[1] ?? '';
}

function dedupeVideos(lists: Video[][]): Video[] {
  const seen = new Set<string>();
  const out: Video[] = [];
  for (const list of lists) {
    for (const v of list) {
      if (!v.id || seen.has(v.id)) continue;
      seen.add(v.id);
      out.push(v);
    }
  }
  return out;
}

/**
 * Pure, 100%-offline intelligence aggregator that gathers cached Space & YouTube news,
 * Content Gaps, Opportunity Radar analysis, Python Scout breakout rows, and Channel Analyzer DNA
 * already stored on the device — consuming zero network requests and zero YouTube API quota.
 */
export function collectOfflineProjectIntel(
  input: CollectOfflineProjectIntelInput,
): OfflineProjectIntel {
  const {
    project,
    projectStories,
    projectVideos,
    annotations,
    glossary,
    customFocus,
    spaceDeskStories = [],
    liveStories = [],
    youtubeDeskStories = [],
    savedVideos = [],
    videoTranscripts = {},
    lastRadarSearch = null,
    radarHistory = {},
    lastPythonScout = null,
    lastChannelAnalysis = null,
    lastSearch = null,
  } = input;

  const keywords = buildProjectKeywordSet({
    project,
    projectStories,
    projectVideos,
    annotations,
    glossary,
    customFocus,
  });

  const existingStoryIds = new Set(projectStories.map((s) => s.id));
  const existingStoryUrls = new Set(
    projectStories.map((s) => (s.url ? canonicalStoryUrl(s.url) : '')).filter(Boolean),
  );
  const liveStoryIds = new Set<string>();
  const seenSpaceIds = new Set<string>();
  const seenSpaceUrls = new Set<string>();
  const uniqueSpaceStories: Story[] = [];

  for (const story of liveStories) {
    if (!story.id || seenSpaceIds.has(story.id)) continue;
    const canon = story.url ? canonicalStoryUrl(story.url) : '';
    if (canon && seenSpaceUrls.has(canon)) continue;
    seenSpaceIds.add(story.id);
    if (canon) seenSpaceUrls.add(canon);
    liveStoryIds.add(story.id);
    uniqueSpaceStories.push(story);
  }
  for (const story of spaceDeskStories) {
    if (!story.id || seenSpaceIds.has(story.id)) continue;
    const canon = story.url ? canonicalStoryUrl(story.url) : '';
    if (canon && seenSpaceUrls.has(canon)) continue;
    seenSpaceIds.add(story.id);
    if (canon) seenSpaceUrls.add(canon);
    uniqueSpaceStories.push(story);
  }

  // 1. Auto-match relevant Space Desk + Live Research stories not already linked in this project.
  const matchedSpaceStories: MatchedSpaceStory[] = [];
  for (const story of uniqueSpaceStories) {
    const canon = story.url ? canonicalStoryUrl(story.url) : '';
    if (existingStoryIds.has(story.id) || (canon && existingStoryUrls.has(canon))) continue;
    const isLive = liveStoryIds.has(story.id);
    const rel = scoreTextRelevance(`${story.title} ${story.summary}`, keywords);
    if (!isLive && rel.score <= 0) continue;
    const officialBoost = story.official ? 1.5 : 0;
    const relevanceScore = isLive
      ? Math.max(2.5, rel.score + 3) + officialBoost
      : rel.score + officialBoost;
    matchedSpaceStories.push({
      story,
      relevanceScore,
      matchedTerms: rel.matched.length > 0 ? rel.matched : ['live-search'],
      matchedFromLive: isLive,
    });
  }
  matchedSpaceStories.sort(
    (a, b) => b.relevanceScore - a.relevanceScore || (b.story.date ?? 0) - (a.story.date ?? 0),
  );
  const topMatchedSpace = matchedSpaceStories.slice(0, 8);
  const liveMatchCount = topMatchedSpace.filter((m) => m.matchedFromLive).length;

  // 2. Compute offline Content Gaps across local Space stories & all cached/saved videos.
  const allKnownVideos = dedupeVideos([
    projectVideos,
    savedVideos,
    lastRadarSearch?.items ?? [],
    lastSearch?.items ?? [],
  ]);
  const gapQuery = [project.name, ...keywords.phrases].join(' ').trim();
  const contentGaps =
    uniqueSpaceStories.length > 0
      ? computeNewsContentGaps(uniqueSpaceStories, allKnownVideos, {
          query: gapQuery,
          glossary,
          maxItems: 6,
        })
      : [];

  // 3. Extract offline YouTube Creator/Policy/Algorithm headlines from YouTube Desk.
  const seenYtIds = new Set<string>();
  const youtubePolicyUpdates = youtubeDeskStories
    .filter((story) => {
      if (!story.id || seenYtIds.has(story.id)) return false;
      seenYtIds.add(story.id);
      return story.official || YOUTUBE_SIGNAL_RE.test(`${story.title} ${story.summary}`);
    })
    .sort((a, b) => {
      const aOfficial = a.official ? 1 : 0;
      const bOfficial = b.official ? 1 : 0;
      if (aOfficial !== bOfficial) return bOfficial - aOfficial;
      return (b.date ?? 0) - (a.date ?? 0);
    })
    .slice(0, 4);

  // 4. Opportunity Radar offline analysis (Velocity Delta + subscriber outliers + formats).
  let radarIntel: OfflineRadarIntel | null = null;
  if (lastRadarSearch && lastRadarSearch.items.length > 0) {
    const analysis = analyzeOpportunityVideos(lastRadarSearch.items, lastRadarSearch.savedAt, {
      query: lastRadarSearch.query,
      subscriberCounts: lastRadarSearch.subscriberCounts,
      previousSnapshots: radarHistory,
    });
    const radarRel = scoreTextRelevance(
      `${lastRadarSearch.query} ${analysis.candidates
        .slice(0, 5)
        .map((c) => c.video.title)
        .join(' ')}`,
      keywords,
    );
    radarIntel = {
      query: lastRadarSearch.query,
      savedAtIso: new Date(lastRadarSearch.savedAt).toISOString().slice(0, 10),
      analyzedVideos: analysis.analyzedVideos,
      sampleConfidence: analysis.sampleConfidence,
      topicMatchesProject: radarRel.score >= 2,
      shortCount: analysis.lengthSplit.shortCount,
      longCount: analysis.lengthSplit.longCount,
      shortMedianViews: analysis.lengthSplit.shortMedianViews,
      longMedianViews: analysis.lengthSplit.longMedianViews,
      titleFormats: analysis.titleFormats,
      topPatterns: analysis.topPatterns.slice(0, 6),
      topPhrases: analysis.topPhrases.slice(0, 5),
      crossChannelPairs: analysis.similarPairs
        .filter((p) => p.crossChannel)
        .slice(0, 3)
        .map((p) => ({
          leftTitle: p.leftTitle,
          rightTitle: p.rightTitle,
          similarity: p.similarity,
        })),
      topCandidates: analysis.candidates.slice(0, 6).map((c) => ({
        id: c.video.id,
        url: `https://www.youtube.com/watch?v=${c.video.id}`,
        title: c.video.title,
        channel: c.video.channel,
        subscribers: c.channelSubscribers,
        views: c.views,
        viewsPerDay: c.viewsPerDay,
        engagementRatePct: c.engagementRatePct,
        relativeToMedian: c.relativeToMedian,
        velocityDeltaPerDay: c.velocityDeltaPerDay,
        momentumScore: c.momentumScore,
        band: c.band,
        contentType: c.contentType,
      })),
    };
  }

  // 5. Python Scout offline breakout rows (if available from Android Chaquopy run).
  let pythonScoutIntel: OfflinePythonScoutIntel | null = null;
  if (lastPythonScout?.response.ok && lastPythonScout.response.rows.length > 0) {
    const rows = lastPythonScout.response.rows;
    const pyRel = scoreTextRelevance(
      `${lastPythonScout.topic} ${rows
        .slice(0, 5)
        .map((r) => readStr(r['Title']))
        .join(' ')}`,
      keywords,
    );
    const topRows: OfflinePythonRowSummary[] = [];
    for (const row of rows.slice(0, 6)) {
      const vid = extractVideoIdFromRow(row);
      const title = readStr(row['Title']);
      if (!title) continue;
      const link =
        readStr(row['Video Link']) || (vid ? `https://www.youtube.com/watch?v=${vid}` : '');
      topRows.push({
        videoId: vid,
        url: link,
        title,
        channel: readStr(row['Creator']),
        subscribers: readNum(row['Subscribers']),
        views: readNum(row['Views']),
        viewsPerDay: readNum(row['Views/day']),
        viewsPerSub: readNum(row['Views/Sub']),
        viewsPerPeer: readNum(row['Views/Peer']),
        engagementPct: readNum(row['Engagement %']),
        momentumScore: readNum(row['Momentum Score']),
        scoreReasons: readStr(row['Score Reasons']),
        format: readStr(row['Format']),
        published: readStr(row['Published']),
        topComment: readStr(row['Top Comment']).slice(0, 220),
      });
    }
    if (topRows.length > 0) {
      pythonScoutIntel = {
        topic: lastPythonScout.topic,
        since: lastPythonScout.since,
        length: lastPythonScout.length,
        sort: lastPythonScout.sort,
        savedAtIso: new Date(lastPythonScout.savedAt).toISOString().slice(0, 10),
        rowCount: rows.length,
        topicMatchesProject: pyRel.score >= 2,
        topRows,
      };
    }
  }

  // 6. Channel Analyzer offline intelligence (TubeScope + OpenOutlier).
  let channelIntel: OfflineChannelIntel | null = null;
  if (lastChannelAnalysis && lastChannelAnalysis.dataset.videos.length > 0) {
    const ca = buildChannelAnalysis(lastChannelAnalysis.dataset);
    const chRel = scoreTextRelevance(
      `${ca.dataset.channel.title} ${ca.candidates
        .slice(0, 8)
        .map((c) => c.row.title)
        .join(' ')}`,
      keywords,
    );
    channelIntel = {
      channelId: ca.dataset.channel.id,
      channelTitle: ca.dataset.channel.title,
      subscriberCount:
        ca.dataset.channel.subscriberCountAvailable === false
          ? null
          : ca.dataset.channel.subscriberCount,
      videoCount: ca.dataset.videos.length,
      medianViews: ca.dataset.summary.medianViews,
      uploadsPerMonth: ca.uploadsPerMonth,
      sampleConfidence: ca.sampleConfidence,
      topicMatchesProject: chRel.score >= 2,
      shortCount: ca.durationSplit.shorts.count,
      longCount: ca.durationSplit.long.count,
      shortMedianViews: ca.durationSplit.shorts.medianViews,
      longMedianViews: ca.durationSplit.long.medianViews,
      winningTitleWordsLong: ca.winningTitleWordsLong.slice(0, 8),
      winningTitleWordsShort: ca.winningTitleWordsShort.slice(0, 6),
      titlePatterns: ca.titlePatterns.slice(0, 6),
      titlePhrases: ca.titlePhrases.slice(0, 5),
      topTags: ca.topTags.slice(0, 8),
      bestTimes: ca.bestTimes.slice(0, 3).map((slot) => ({
        day: slot.day,
        hourUtc: slot.hourUtc,
        medianViews: slot.medianViews,
        uploadCount: slot.uploadCount,
      })),
      topOutliers: ca.candidates.slice(0, 5).map((c) => ({
        videoId: c.row.videoId,
        url: `https://www.youtube.com/watch?v=${c.row.videoId}`,
        title: c.row.title,
        views: c.row.viewCount,
        viewsPerDay: c.row.viewsPerDay,
        outlierRatio: c.row.peerOutlierScore ?? c.row.outlierScore,
        momentumScore: c.momentumScore,
        band: c.band,
        contentType: c.contentType,
      })),
    };
  }

  // 7. YouTube Search session offline intelligence.
  let searchIntel: OfflineSearchIntel | null = null;
  if (lastSearch && lastSearch.items.length > 0) {
    const searchRel = scoreTextRelevance(
      `${lastSearch.query} ${lastSearch.items
        .slice(0, 5)
        .map((v) => v.title)
        .join(' ')}`,
      keywords,
    );
    const nowMs = Date.now();
    const topVideos: OfflineSearchVideoSummary[] = lastSearch.items.slice(0, 6).map((v) => {
      const views = parseVideoStatNum(v, 'views');
      const likes = parseVideoStatNum(v, 'likes');
      const comments = parseVideoStatNum(v, 'comments');
      const publishedMs = v.date ? Date.parse(v.date) : NaN;
      const viewsPerDay =
        views !== null && Number.isFinite(publishedMs) && publishedMs <= nowMs + 60_000
          ? views / Math.max(1 / 24, (nowMs - publishedMs) / (24 * 60 * 60 * 1000))
          : null;
      const engagementRatePct =
        views !== null && views > 0 && (likes !== null || comments !== null)
          ? (((likes ?? 0) + (comments ?? 0)) / views) * 100
          : null;
      return {
        id: v.id,
        url: `https://www.youtube.com/watch?v=${v.id}`,
        title: v.title,
        channel: v.channel,
        duration: v.duration ?? '',
        views,
        viewsPerDay,
        engagementRatePct,
      };
    });
    if (topVideos.length > 0) {
      searchIntel = {
        query: lastSearch.query,
        savedAtIso: new Date(lastSearch.savedAt).toISOString().slice(0, 10),
        totalItems: lastSearch.items.length,
        topicMatchesProject: searchRel.score >= 2,
        topVideos,
      };
    }
  }

  // 8. Cross-Engine Brain Synthesis
  const activeEngines: string[] = [];
  if (topMatchedSpace.length > 0 || projectStories.length > 0)
    activeEngines.push('Space & Science News');
  if (youtubePolicyUpdates.length > 0) activeEngines.push('YouTube Creator Desk');
  if (contentGaps.length > 0) activeEngines.push('Content Gap Detector');
  if (radarIntel) activeEngines.push('Opportunity Radar');
  if (pythonScoutIntel) activeEngines.push('Python Scout');
  if (channelIntel) activeEngines.push('Channel Analyzer');
  if (searchIntel) activeEngines.push('YouTube Search');

  let formatVerdict: BrainSynthesis['formatVerdict'] = 'hybrid';
  let formatRationale =
    'Insufficient Shorts vs. Long-form median comparison yet; pair one anchor Long-form documentary with 1-2 curiosity Shorts feeding viewers into the main video.';
  const longMed = channelIntel?.longMedianViews ?? radarIntel?.longMedianViews ?? null;
  const shortMed = channelIntel?.shortMedianViews ?? radarIntel?.shortMedianViews ?? null;
  if (longMed !== null && shortMed !== null && (longMed > 0 || shortMed > 0)) {
    if (longMed >= shortMed * 1.15) {
      formatVerdict = 'long';
      formatRationale = `Long-form median (${formatCompactStat(longMed)} views) outperforms Shorts median (${formatCompactStat(shortMed)} views) in the active benchmark — prioritize deep retention storytelling and monetizable 10–18m watch time.`;
    } else if (shortMed > longMed * 1.35) {
      formatVerdict = 'short';
      formatRationale = `Shorts median (${formatCompactStat(shortMed)} views) leads Long-form (${formatCompactStat(longMed)} views) for discovery speed — launch a high-loop Short hook to funnel viewers into the full documentary.`;
    } else {
      formatVerdict = 'hybrid';
      formatRationale = `Long-form (${formatCompactStat(longMed)} med) and Shorts (${formatCompactStat(shortMed)} med) are balanced — publish the flagship documentary and cut 2 teaser Shorts from its sharpest paradox.`;
    }
  } else if (radarIntel && radarIntel.longCount > radarIntel.shortCount * 2) {
    formatVerdict = 'long';
    formatRationale = `Breakout leaders in Radar skew heavily toward Long-form (${radarIntel.longCount} long vs ${radarIntel.shortCount} shorts).`;
  }

  const hookWordSet = new Set<string>();
  const provenHookWords: string[] = [];
  const pushHookWord = (w: string) => {
    const clean = w.trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (hookWordSet.has(key)) return;
    hookWordSet.add(key);
    provenHookWords.push(clean);
  };
  for (const w of channelIntel?.winningTitleWordsLong ?? []) pushHookWord(w.word);
  for (const p of radarIntel?.topPatterns ?? []) pushHookWord(p);
  for (const ph of radarIntel?.topPhrases ?? []) pushHookWord(ph);
  for (const ph of channelIntel?.titlePhrases ?? []) pushHookWord(ph);

  const convergenceSignals: string[] = [];
  const officialHits = [
    ...projectStories.filter((s) => s.official),
    ...topMatchedSpace.filter((m) => m.story.official).map((m) => m.story),
  ];
  const onTopicGaps = contentGaps.filter((g) => g.onTopic || g.coverageStatus === 'untracked');
  if (officialHits.length > 0 && onTopicGaps.length > 0) {
    convergenceSignals.push(
      `[OFFICIAL NEWS + UNCOVERED GAP] ${officialHits.length} official science source(s) intersect with ${onTopicGaps.length} low-competition YouTube news gap(s) (top gap score: ${onTopicGaps[0]?.gapScore ?? 0}).`,
    );
  }
  if (radarIntel?.topicMatchesProject && pythonScoutIntel?.topicMatchesProject) {
    convergenceSignals.push(
      `[DOUBLE BREAKOUT VALIDATION] Both Opportunity Radar (${radarIntel.analyzedVideos} videos) and Python Scout (${pythonScoutIntel.rowCount} rows) confirm active audience demand on this topic.`,
    );
  } else if (radarIntel?.topicMatchesProject || pythonScoutIntel?.topicMatchesProject) {
    convergenceSignals.push(
      `[TOPIC DEMAND CONFIRMED] Live outlier engine signals confirm viewer momentum on this exact topic.`,
    );
  }
  if (channelIntel && provenHookWords.length > 0) {
    convergenceSignals.push(
      `[TITLE DNA MATCH] Channel Analyzer & Radar share high-performing hook patterns: ${provenHookWords.slice(0, 6).join(', ')}.`,
    );
  }

  const videoCatalog = new Map<string, { title: string; channel: string }>();
  for (const v of projectVideos) videoCatalog.set(v.id, { title: v.title, channel: v.channel });
  for (const c of radarIntel?.topCandidates ?? []) {
    if (!videoCatalog.has(c.id)) videoCatalog.set(c.id, { title: c.title, channel: c.channel });
  }
  for (const r of pythonScoutIntel?.topRows ?? []) {
    if (r.videoId && !videoCatalog.has(r.videoId)) {
      videoCatalog.set(r.videoId, { title: r.title, channel: r.channel || 'YouTube' });
    }
  }
  for (const s of searchIntel?.topVideos ?? []) {
    if (!videoCatalog.has(s.id)) videoCatalog.set(s.id, { title: s.title, channel: s.channel });
  }

  const competitorHooks: BrainSynthesis['competitorHooks'] = [];
  const commentSet = new Set<string>();
  const audienceQuestions: string[] = [];
  const pushComment = (raw: string) => {
    const clean = raw.replace(/\s+/g, ' ').trim();
    if (!clean || commentSet.has(clean)) return;
    commentSet.add(clean);
    audienceQuestions.push(clean);
  };

  for (const [vidId, vt] of Object.entries(videoTranscripts)) {
    if (!vt) continue;
    const meta = videoCatalog.get(vidId);
    if (vt.openingHook?.trim()) {
      competitorHooks.push({
        videoTitle: meta?.title || vidId,
        channel: meta?.channel || 'YouTube',
        openingHook: vt.openingHook.trim(),
        chapterCount: vt.chapters.length,
      });
    }
    for (const cm of vt.topComments) pushComment(cm);
  }
  for (const row of pythonScoutIntel?.topRows ?? []) {
    if (row.topComment) pushComment(row.topComment);
  }

  const creatorTagSignals: BrainSynthesis['creatorTagSignals'] = [];
  if (annotations) {
    for (const s of projectStories) {
      const ann = annotations[`story:${s.id}`];
      if (ann?.tag || ann?.note?.trim()) {
        creatorTagSignals.push({
          tag: ann.tag || 'Note',
          title: s.title,
          note: ann.note?.trim() ?? '',
        });
      }
    }
    for (const v of projectVideos) {
      const ann = annotations[`video:${v.id}`];
      if (ann?.tag || ann?.note?.trim()) {
        creatorTagSignals.push({
          tag: ann.tag || 'Note',
          title: v.title,
          note: ann.note?.trim() ?? '',
        });
      }
    }
  }

  const bestTime = channelIntel?.bestTimes[0];
  const recommendedUploadWindow = bestTime
    ? `${bestTime.day} ${String(bestTime.hourUtc).padStart(2, '0')}:00 UTC (~${formatCompactStat(bestTime.medianViews)} median views)`
    : '';

  const brainSynthesis: BrainSynthesis = {
    activeEngines,
    formatVerdict,
    formatRationale,
    provenHookWords: provenHookWords.slice(0, 10),
    convergenceSignals,
    competitorHooks: competitorHooks.slice(0, 5),
    audienceQuestions: audienceQuestions.slice(0, 8),
    creatorTagSignals: creatorTagSignals.slice(0, 10),
    recommendedUploadWindow,
  };

  return {
    topicKeywords: [...keywords.tokens].slice(0, 12),
    matchedSpaceStories: topMatchedSpace,
    contentGaps,
    youtubePolicyUpdates,
    radarIntel,
    pythonScoutIntel,
    channelIntel,
    searchIntel,
    brainSynthesis,
    counts: {
      matchedSpaceCount: topMatchedSpace.length,
      liveMatchCount,
      gapCount: contentGaps.length,
      youtubeUpdateCount: youtubePolicyUpdates.length,
      radarVideoCount: radarIntel?.analyzedVideos ?? 0,
      pythonRowCount: pythonScoutIntel?.rowCount ?? 0,
      channelVideoCount: channelIntel?.videoCount ?? 0,
      searchVideoCount: searchIntel?.topVideos.length ?? 0,
    },
  };
}
