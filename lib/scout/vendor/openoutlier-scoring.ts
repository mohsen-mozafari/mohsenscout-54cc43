/**
 * Compatibility exports from the original MIT-licensed OpenOutlier core.
 * Source: https://github.com/theograe/open-outlier
 * Pinned upstream commit: 84e4e1fdfe5a9b15009a958cb99d8bfecfc696ce
 */
export {
  parseDurationToSeconds,
  getContentType,
  getScoreBand,
  computeChannelSizeFactor,
  computeMomentumScore,
} from './openoutlier/scoring';
export { similarityScore, titleFormat } from './openoutlier/similarity';
export {
  tokenizeTitle,
  summarizePatterns,
  summarizePhrases,
  normalizeResearchText,
  RESEARCH_STOPWORDS,
  type PatternOptions,
} from './openoutlier/ai';
export type { ScoreBand, DiscoverVideo, SavedOutlierInput } from './openoutlier/types';
export type { TitleFormat } from './openoutlier/similarity';
