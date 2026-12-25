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
  parameters: Record<string, string>;
  outputFields: string[];
  limitations: string[];
}

export const RESEARCH_ENGINE_CATALOG: readonly EngineCatalogEntry[] = [
  {
    engineId: 'youtubeSearch',
    name: 'YouTube Search',
    platformSupport: 'Android, Web (requires YouTube Data API v3 key)',
    purpose: 'Benchmark videos and topical coverage on YouTube via exact Data API v3 search + statistics lookup.',
    parameters: {
      query: 'Non-empty English or Persian search phrase (avoid ambiguous single words)',
      order: YOUTUBE_ORDER_ENUM.join(' | '),
      duration: YOUTUBE_DURATION_ENUM.join(' | '),
      days: '0 (all time) to 730',
      count: '5 to 50',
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
    limitations: [
      'Search API calls consume YouTube Data API daily quota (100 units/search call).',
      'Subscriber count is not included unless enriched separately via Opportunity Radar or Channel Analyzer.',
    ],
  },
  {
    engineId: 'opportunityRadar',
    name: 'Opportunity Radar',
    platformSupport: 'Android, Web (requires YouTube Data API v3 key)',
    purpose:
      'Computes outlier breakout scores from public Data API metrics: velocity (views/day), views/sub (when public), median baseline ratio (relativeToMedian), engagement %, and momentumScore.',
    parameters: {
      query: 'Non-empty niche search phrase (different/broader angle than youtubeSearch)',
      order: YOUTUBE_ORDER_ENUM.join(' | '),
      duration: YOUTUBE_DURATION_ENUM.join(' | '),
      days: '1 to 730 (default 365)',
      count: '5 to 50',
      language: YOUTUBE_LANGUAGE_ENUM.map((l) => l || '""').join(' | '),
      region: YOUTUBE_REGION_ENUM.map((r) => r || '""').join(' | '),
    },
    outputFields: [
      'videoId',
      'title',
      'channel',
      'views',
      'subscribers',
      'viewsPerSub',
      'viewsPerDay',
      'momentumScore',
      'band',
      'relativeToMedian',
      'baselineKind',
      'engagementRatePct',
      'contentType',
      'titleFormat',
      'scoreReasons',
      'sampleConfidence',
    ],
    limitations: [
      'Each Radar run computes an independent median baseline over returned videos.',
      'momentumScore blends velocity, peer/median ratio, and engagement — it is a sample-relative indicator, not absolute impressions/CTR.',
      'Hidden subscriber counts appear as null (never 0).',
    ],
  },
  {
    engineId: 'pythonScout',
    name: 'Python Scout',
    platformSupport: 'Android on-device Chaquopy engine (unavailable on Web preview)',
    purpose:
      'High-signal breakout discovery executing local scout.py with peer-baseline velocity ratios and Excel/table schema.',
    parameters: {
      enabled: 'true | false',
      topic: 'Specific science niche query',
      since: PYTHON_SINCE_ENUM.join(' | '),
      length: PYTHON_LENGTH_ENUM.join(' | '),
      sort: PYTHON_SORT_ENUM.join(' | '),
      maxResults: '10 to 100',
    },
    outputFields: [
      'Title',
      'Creator',
      'Video Link',
      'Channel URL',
      'Handle',
      'Posted',
      'Duration',
      'Format',
      'Live',
      'Views',
      'Subscribers',
      'Views/day',
      'Views/Sub',
      'Peer Baseline',
      'Views/Peer',
      'Likes',
      'Comments',
      'Engagement %',
      'Momentum Score',
      'Score Reasons',
      'Video ID',
      'Channel ID',
      'Latest Comment',
      'Top Comments',
      '(plus any extra scout.py columns preserved verbatim)',
    ],
    limitations: [
      'Requires Android build with YouTube Data API key.',
      'Marked unavailable on Web; never blocks other 3 engines on Web.',
      'Creator / Video Link / Posted correspond to channel display name, watch URL, and publish date.',
    ],
  },
  {
    engineId: 'channelAnalyzer',
    name: 'Channel Analyzer',
    platformSupport: 'Android, Web (requires YouTube Data API v3 key)',
    purpose:
      'Deep audit of competitor/benchmark channels (up to 200 recent uploads per channel: upload cadence, median/mean views, skew, CV, Short vs Long split, best UTC publish times, title DNA, and outlier ratios).',
    parameters: {
      channelAnalyzerTargets:
        'Non-empty array of UC... channel IDs, @handles, or full youtube.com channel URLs discovered from YouTube/web research',
    },
    outputFields: [
      'channelId',
      'title',
      'subscriberCount',
      'sampleSize (up to 200 uploads)',
      'medianViews',
      'meanViews',
      'viewsSkew',
      'consistencyCV',
      'uploadsPerMonth',
      'durationSplit',
      'bestTimes',
      'sampleConfidence',
      'winningTitleWordsLong',
      'winningTitleWordsShort',
      'titlePatterns',
      'titlePhrases',
      'topTags',
      'topOutliers',
      'analyzedVideos (compact full upload sample with outlierRatio)',
    ],
    limitations: [
      'Only valid channel identifiers should be supplied.',
      'Space News and YouTube News tabs are permanently excluded from research packages.',
    ],
  },
];

export function formatEngineCatalogForPackage(): string {
  const lines: string[] = [
    `## Available Local Research Engines (Catalog ${ENGINE_CATALOG_VERSION})`,
    'All four engines execute locally on the user device using the user’s YouTube Data API v3 key. Space News and YouTube News tabs are intentionally excluded.',
    '',
  ];
  for (const entry of RESEARCH_ENGINE_CATALOG) {
    lines.push(`### ${entry.name} (\`${entry.engineId}\`)`);
    lines.push(`- **Platform**: ${entry.platformSupport}`);
    lines.push(`- **Purpose**: ${entry.purpose}`);
    lines.push('- **Parameters**:');
    for (const [k, v] of Object.entries(entry.parameters)) {
      lines.push(`  - \`${k}\`: ${v}`);
    }
    lines.push(`- **Outputs**: ${entry.outputFields.join(', ')}`);
    lines.push(`- **Notes**: ${entry.limitations.join(' ')}`);
    lines.push('');
  }
  return lines.join('\n');
}
