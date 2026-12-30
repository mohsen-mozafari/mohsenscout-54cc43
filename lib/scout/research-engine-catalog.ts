import type { EngineId } from './research-types';

/**
 * Canonical catalog describing MOHSEN SCOUT's four internal local research engines
 * and their exact validated parameters. Included verbatim inside Discovery/Follow-up
 * packages so any external AI knows exactly what parameters the app can execute.
 */

export const RESEARCH_PACKAGE_SCHEMA_VERSION = '2.0.0';
export const RESEARCH_PACKAGE_VERSION = '2026-12-25.manual-pipeline';
export const ENGINE_CATALOG_VERSION = '2026-12-25.v2';

export const YOUTUBE_ORDER_ENUM = ['relevance', 'date', 'viewCount', 'rating'] as const;
export const YOUTUBE_DURATION_ENUM = ['any', 'short', 'medium', 'long'] as const;
export const YOUTUBE_LANGUAGE_ENUM = ['en', 'fa', ''] as const;
export const YOUTUBE_REGION_ENUM = ['', 'US', 'GB', 'DE', 'IR', 'JP'] as const;
export const YOUTUBE_DEFINITION_ENUM = ['any', 'high'] as const;
export const YOUTUBE_CAPTION_ENUM = ['any', 'closedCaption'] as const;
export const YOUTUBE_EVENT_TYPE_ENUM = ['any', 'live', 'upcoming'] as const;

export const PYTHON_SINCE_ENUM = ['any', 'hour', 'today', 'week', 'month', 'year'] as const;
export const PYTHON_LENGTH_ENUM = ['any', 'short', 'medium', 'long'] as const;
export const PYTHON_SORT_ENUM = [
  'breakout',
  'momentum',
  'views',
  'engagement',
  'likes',
  'recent',
] as const;

export interface EngineCatalogEntry {
  engineId: EngineId;
  name: string;
  platformSupport: string;
  purpose: string;
  viralStrategyTip: string;
  uniqueValueVsWeb: string;
  parameters: Record<string, string>;
  outputFields: string[];
  limitations: string[];
}

export const RESEARCH_ENGINE_CATALOG: readonly EngineCatalogEntry[] = [
  {
    engineId: 'youtubeSearch',
    name: 'YouTube Search',
    platformSupport: 'Android, Web (YouTube Data API v3)',
    purpose: 'Competitor benchmark & engagement snapshot via Data API v3.',
    viralStrategyTip:
      'Use a clean 3–7 word phrase; `days: 0` (all time) unless breaking news; `count: 30–50`.',
    uniqueValueVsWeb:
      'Exact API metrics (`views`, `likes`, `comments`, `viewsPerDay`, `engagementRatePct`, `relevanceRank`).',
    parameters: {
      query: 'Disambiguated EN/FA phrase (avoid single words like "Sun" or "Mars")',
      order: YOUTUBE_ORDER_ENUM.join(' | '),
      duration: `${YOUTUBE_DURATION_ENUM.join(' | ')} (medium=4–20m, long=>20m; use "any" for 18–25m)`,
      days: '0 (all time) to 730',
      count: '5–50 (recommend 30)',
      language: YOUTUBE_LANGUAGE_ENUM.map((l) => l || '""').join(' | '),
      region: YOUTUBE_REGION_ENUM.map((r) => r || '""').join(' | '),
      definition: YOUTUBE_DEFINITION_ENUM.join(' | '),
      caption: YOUTUBE_CAPTION_ENUM.join(' | '),
      eventType: YOUTUBE_EVENT_TYPE_ENUM.join(' | '),
    },
    outputFields: [
      'videoId',
      'title',
      'channel',
      'channelId',
      'views',
      'likes',
      'comments',
      'viewsPerDay',
      'engagementRatePct',
      'publishedAt',
      'duration',
      'relevanceRank',
      'url',
    ],
    limitations: ['100 quota units/search; no subscriber count (use Radar/Channel Analyzer).'],
  },
  {
    engineId: 'opportunityRadar',
    name: 'Opportunity Radar',
    platformSupport: 'Android, Web (YouTube Data API v3)',
    purpose:
      'OpenOutlier breakout detector: `viewsPerDay`, `viewsPerSub`, `relativeToMedian`, `momentumScore`.',
    viralStrategyTip:
      'Use a sharper angle than `youtubeSearch`; `days: 365` (or 90–180); `count: 30–50`; hunt `viewsPerSub > 1x` & `relativeToMedian > 2x`.',
    uniqueValueVsWeb: 'Live peer/median baseline, `momentumScore`, `band`, and `scoreReasons`.',
    parameters: {
      query: 'Angle-focused niche phrase (distinct from youtubeSearch)',
      order: YOUTUBE_ORDER_ENUM.join(' | '),
      duration: YOUTUBE_DURATION_ENUM.join(' | '),
      days: '1–730 (default 365)',
      count: '5–50 (recommend 30 for stable median)',
      language: YOUTUBE_LANGUAGE_ENUM.map((l) => l || '""').join(' | '),
      region: YOUTUBE_REGION_ENUM.map((r) => r || '""').join(' | '),
    },
    outputFields: [
      'videoId',
      'title',
      'channel',
      'channelId',
      'views',
      'subscribers',
      'viewsPerSub',
      'viewsPerDay',
      'momentumScore',
      'band',
      'relativeToMedian',
      'baselineKind',
      'engagementRatePct',
      'durationSeconds',
      'contentType',
      'titleFormat',
      'scoreReasons',
      'publishedAt',
      'sampleConfidence',
    ],
    limitations: [
      'Independent median baseline per run (never compare across queries).',
      'Sample-relative indicator (not private Studio CTR); hidden subs stay `null`.',
    ],
  },
  {
    engineId: 'pythonScout',
    name: 'Python Scout',
    platformSupport: 'Android only (Chaquopy `scout.py`; unavailable on Web)',
    purpose: '40+ column Excel (`.xlsx`) intelligence export with baselines, SEO, and enrichment.',
    viralStrategyTip:
      '`enabled: true` on Android, crisp `topic`, `sort: "breakout"`/`"momentum"`, `since: "year"` (or `"month"`), `maxResults: 20–50`.',
    uniqueValueVsWeb:
      '`Peer Baseline`, `Views/Peer`, `Tags`, `AI Disclosure`, `Top Comment`, `Hook`, `Replay Hotspots`, `Chapters`.',
    parameters: {
      enabled: 'true | false (true on Android)',
      topic: 'Specific science noun phrase',
      since: PYTHON_SINCE_ENUM.join(' | '),
      length: PYTHON_LENGTH_ENUM.join(' | '),
      sort: PYTHON_SORT_ENUM.join(' | '),
      maxResults: '5–50 (hard cap 50; recommend 20–50)',
    },
    outputFields: [
      'Core: Platform, Creator, Handle, Video ID, Video Link, Posted, Published, Title, Relevance #, Format, Duration s, Age d, Views, Likes, Comments, Engagement %, Like %, Comment %, Views/day, Views/Sub, Peer Baseline, Views/Peer, Momentum Score, Score Reasons',
      'Channel: Channel URL, Subscribers, Channel Videos, Channel Views, Avg Views/Video, Channel Country, Channel Created, Channel Keywords, Channel Topics',
      'Policy/SEO: Category, Tags, Tag Count, Language, Captions, HD, Licensed, Embeddable, Made for Kids, Paid Promotion, AI Disclosure, License, Live, Topics, Blocked Regions, Description, Desc Links, Location, Thumbnail',
      'Enrichment: Top Comment, Top Comment Likes, Comments Off, Hook, Vertical, FPS, Most Replayed s, Replay Hotspots, Chapters, Transcript Words, Transcript Source',
      'Sheets: Videos, Channels, Comments, Transcripts',
    ],
    limitations: [
      'Android-only (never blocks Web). Exposes `Creator`, `Handle`, `Channel URL` (no standalone `Channel ID`; `Creator` invalid as analyzer target).',
    ],
  },
  {
    engineId: 'channelAnalyzer',
    name: 'Channel Analyzer',
    platformSupport: 'Android, Web (YouTube Data API v3)',
    purpose:
      'Up-to-200-upload DNA audit: median/skew, cadence, best UTC times, winning title words.',
    viralStrategyTip:
      'Pick 2–5 verified `UC...`/`@handle` science channels (or `[]` for auto-selection from local results).',
    uniqueValueVsWeb:
      'Statistical upload baselines exposing true `outlierScore` winners by Long vs Short.',
    parameters: {
      channelAnalyzerTargets: 'Verified `UC...`, `@handle`, or channel URL array (2–5 or `[]`)',
      channelAnalyzerMaxTargets: 'Optional int 1–10 (default 3 auto-discovered)',
      channelAnalyzerMaxVideosPerChannel: 'Optional int 20–200 (default 200)',
    },
    outputFields: [
      'channelId',
      'title',
      'subscriberCount',
      'sampleSize',
      'medianViews',
      'meanViews',
      'viewsSkew',
      'consistencyCV',
      'uploadsPerMonth',
      'durationSplit',
      'bestTimes (UTC)',
      'sampleConfidence',
      'winningTitleWords',
      'winningTitleWordsLong',
      'winningTitleWordsShort',
      'titlePatterns',
      'titlePhrases',
      'topTags',
      'topOutliers (<=30)',
      'analyzedVideos (<=200 with outlierRatio)',
    ],
    limitations: [
      'Only verified `UC...`, `@handles`, or `youtube.com` URLs accepted; display names rejected.',
    ],
  },
];

export function formatEngineCatalogForPackage(): string {
  const lines: string[] = [
    `## Available Local Research Engines (Catalog ${ENGINE_CATALOG_VERSION})`,
    'All 4 engines run locally via YouTube Data API v3 (internal news tabs excluded — you own web/science discovery). Tune fetch volumes intentionally across all 4 engines.',
    '',
  ];
  for (const entry of RESEARCH_ENGINE_CATALOG) {
    lines.push(`### ${entry.name} (\`${entry.engineId}\`) — ${entry.platformSupport}`);
    lines.push(`- **Purpose:** ${entry.purpose} **Edge:** ${entry.uniqueValueVsWeb}`);
    lines.push(`- **Strategy:** ${entry.viralStrategyTip}`);
    lines.push(
      '- **Params:** ' +
        Object.entries(entry.parameters)
          .map(([k, v]) => `\`${k}\`: ${v}`)
          .join(' · '),
    );
    lines.push(`- **Outputs:** ${entry.outputFields.join(' | ')}`);
    lines.push(`- **Notes:** ${entry.limitations.join(' ')}`);
    lines.push('');
  }
  return lines.join('\n');
}
