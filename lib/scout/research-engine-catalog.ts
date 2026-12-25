import type { EngineId } from './research-types';

/**
 * Canonical catalog describing MOHSEN SCOUT's four internal local research engines
 * and their exact validated parameters. Included verbatim inside Discovery/Follow-up
 * packages so any external AI knows exactly what parameters the app can execute.
 */

export const RESEARCH_PACKAGE_SCHEMA_VERSION = '2.0.0';
export const RESEARCH_PACKAGE_VERSION = '2026-12-25.manual-pipeline';
export const ENGINE_CATALOG_VERSION = '2026-12-25.v1';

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
    purpose: 'Benchmark videos and topical coverage on YouTube via exact Data API v3 search.',
    parameters: {
      query: 'Non-empty English or Persian search phrase (avoid ambiguous single words)',
      order: YOUTUBE_ORDER_ENUM.join(' | '),
      duration: YOUTUBE_DURATION_ENUM.join(' | '),
      days: '0 (all time) to 730',
      count: '5 to 50',
      language: 'en | fa',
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
      'publishedAt',
      'duration',
      'relevanceRank',
      'url',
    ],
    limitations: [
      'Search API calls consume YouTube Data API daily quota.',
      'Subscriber count is not included unless enriched separately.',
    ],
  },
  {
    engineId: 'opportunityRadar',
    name: 'Opportunity Radar',
    platformSupport: 'Android, Web (requires YouTube Data API v3 key)',
    purpose: 'Identifies breakout/outlier videos relative to median baseline and views-per-subscriber.',
    parameters: {
      query: 'Non-empty niche search phrase',
      order: YOUTUBE_ORDER_ENUM.join(' | '),
      duration: YOUTUBE_DURATION_ENUM.join(' | '),
      days: '1 to 730 (default 365)',
      count: '5 to 50',
      language: 'en | fa',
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
      'sampleConfidence',
    ],
    limitations: [
      'Each Radar run computes an independent median baseline.',
      'Hidden subscriber counts appear as null (never 0).',
    ],
  },
  {
    engineId: 'pythonScout',
    name: 'Python Scout',
    platformSupport: 'Android on-device engine (unavailable on Web preview)',
    purpose: 'High-signal breakout discovery preserving custom spreadsheet/analytics columns.',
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
      'Channel',
      'URL',
      'Video ID',
      'Channel ID',
      'Views',
      'Subscribers',
      'Views/Sub',
      'Published',
      'Custom columns preserved verbatim',
    ],
    limitations: [
      'Requires Android build with YouTube Data API key.',
      'Marked unavailable on Web; never blocks other 3 engines.',
    ],
  },
  {
    engineId: 'channelAnalyzer',
    name: 'Channel Analyzer',
    platformSupport: 'Android, Web (requires YouTube Data API v3 key)',
    purpose: 'Deep audit of competitor channels (upload cadence, median views, top outliers, title patterns).',
    parameters: {
      channelAnalyzerTargets: 'Array of UC... channel IDs, @handles, or full YouTube channel URLs',
    },
    outputFields: [
      'channelId',
      'title',
      'subscriberCount',
      'medianViews',
      'meanViews',
      'uploadsPerMonth',
      'sampleConfidence',
      'winningTitleWords',
      'titlePatterns',
      'topOutliers',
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
