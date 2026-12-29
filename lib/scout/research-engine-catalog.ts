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
    platformSupport: 'Android, Web (requires YouTube Data API v3 key)',
    purpose:
      'Comprehensive benchmark coverage via live YouTube Data API v3 search + statistics lookup. Reveals what major competitors already published, how they titled it, how long it ran, and current engagement.',
    viralStrategyTip:
      'Use a clean, disambiguated 3–7 word evergreen query (e.g. "black hole evaporation hawking radiation"). Set `days: 0` (all time) unless the episode is strictly breaking news so proven viral benchmarks are never filtered out. Use `count: 30`–`50` for full market coverage.',
    uniqueValueVsWeb:
      'Structured API snapshot with exact `views`, `likes`, `comments`, `viewsPerDay`, `engagementRatePct`, `publishedAt`, `duration`, and `relevanceRank` for direct side-by-side comparison.',
    parameters: {
      query:
        'Non-empty English or Persian search phrase (avoid ambiguous single words like "Sun" or "Mars")',
      order: YOUTUBE_ORDER_ENUM.join(' | '),
      duration:
        YOUTUBE_DURATION_ENUM.join(' | ') +
        ' (Note: YouTube API maps medium=4-20m, long=>20m; use "any" for 18-25m episodes)',
      days: '0 (all time, best for evergreen benchmarks) to 730',
      count: '5 to 50 (recommend 30 for strong coverage)',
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
      'Each search consumes 100 YouTube Data API daily quota units.',
      'Subscriber count is not returned directly by YouTube Search; pair with Opportunity Radar and Channel Analyzer for subscriber-adjusted breakout ratios.',
    ],
  },
  {
    engineId: 'opportunityRadar',
    name: 'Opportunity Radar',
    platformSupport: 'Android, Web (requires YouTube Data API v3 key)',
    purpose:
      'High-value breakout & viral-momentum detector built on OpenOutlier scoring. Computes outlier ratios from live Data API metrics: velocity (`viewsPerDay`), `viewsPerSub` (when public), `relativeToMedian` against an independent run baseline, `engagementRatePct`, `titleFormat`, and `momentumScore`.',
    viralStrategyTip:
      'This is one of our highest-leverage engines for chasing viral views. Use a complementary/angle-focused query (different from `youtubeSearch`) with `days: 365` (or `90`–`180` for fast-moving topics), `order: "viewCount"` or `"relevance"`, and `count: 30`–`50`. Look for smaller channels outperforming their subscriber count (`viewsPerSub > 1x`) or beating the run median (`relativeToMedian > 2x`).',
    uniqueValueVsWeb:
      'No web-only AI can replicate this engine’s live peer/median baseline, `momentumScore`, `band`, and `scoreReasons` computed directly over fresh API data.',
    parameters: {
      query:
        'Non-empty niche search phrase (different/sharper angle than youtubeSearch to widen breakout discovery)',
      order: YOUTUBE_ORDER_ENUM.join(' | '),
      duration: YOUTUBE_DURATION_ENUM.join(' | '),
      days: '1 to 730 (default 365 for recent velocity & breakout signals)',
      count: '5 to 50 (recommend 30 for reliable median baseline)',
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
      'Each Radar run calculates its OWN independent median baseline over returned videos — NEVER compare or merge raw baselines across different queries.',
      '`momentumScore` blends velocity, peer/median ratio, and engagement — it is a sample-relative indicator, not private YouTube Studio impressions or CTR.',
      'Hidden subscriber counts remain strictly `null` (never 0).',
    ],
  },
  {
    engineId: 'pythonScout',
    name: 'Python Scout',
    platformSupport:
      'Android on-device Chaquopy engine executing tools/youtube-scout/scripts/scout.py (unavailable on Web preview)',
    purpose:
      'Deep spreadsheet-grade YouTube intelligence engine (`scout.py`) that exports an Excel workbook (`.xlsx`) with 40+ structured columns per video — peer-baseline ratios, channel context, SEO tags, licensing/AI-disclosure metadata, and optional comments/hooks/transcripts.',
    viralStrategyTip:
      'On Android, keep `enabled: true` with a crisp, high-signal noun-phrase `topic` (e.g. "hawking radiation black hole"), `sort: "breakout"` or `"momentum"`, `since: "year"` (or `"month"` for breaking news), and intentionally pick `maxResults` between `15` and `50` (higher captures deeper breakout tails; lower saves quota and focuses on top momentum rows).',
    uniqueValueVsWeb:
      'Produces rich multi-column tabular metrics (`Peer Baseline`, `Views/Peer`, `Momentum Score`, `Tags`, `Channel Keywords`, `AI Disclosure`, `License`, `Top Comment`, `Hook`, `Replay Hotspots`, `Chapters`) unavailable in standard web search.',
    parameters: {
      enabled: 'true | false (always set true on Android when exploring viral opportunities)',
      topic: 'Specific science niche query',
      since: PYTHON_SINCE_ENUM.join(' | '),
      length: PYTHON_LENGTH_ENUM.join(' | '),
      sort: PYTHON_SORT_ENUM.join(' | '),
      maxResults: '5 to 50 (Android scout.py hard cap = 50; recommend 20–50)',
    },
    outputFields: [
      'Core identity & metrics: Platform, Creator, Handle, Video ID, Video Link, Posted, Published, Title, Relevance #, Format, Duration s, Age d, Views, Likes, Comments, Engagement %, Like %, Comment %, Views/day, Views/Sub, Peer Baseline, Views/Peer, Momentum Score, Score Reasons',
      'Channel context: Channel URL, Subscribers, Channel Videos, Channel Views, Avg Views/Video, Channel Country, Channel Created, Channel Keywords, Channel Topics',
      'Video & policy metadata: Category, Tags, Tag Count, Language, Captions, HD, Licensed, Embeddable, Made for Kids, Paid Promotion, AI Disclosure, License, Live, Topics, Blocked Regions, Description, Desc Links, Location, Thumbnail',
      'Optional enrichment columns (when enabled by scout.py): Top Comment, Top Comment Likes, Comments Off, Hook, Vertical, FPS, Most Replayed s, Replay Hotspots, Chapters, Transcript Words, Transcript Source',
      'Separate Excel workbook sheets (when generated): Videos, Channels, Comments, Transcripts',
    ],
    limitations: [
      'Runs on Android build with YouTube Data API key; marked unavailable on Web (never blocks the other 3 engines on Web).',
      'Exact `scout.py` rows expose `Creator` (display name), `Handle` (`@handle`), and `Channel URL` (not a standalone `Channel ID` column — channel IDs are parsed from `Channel URL`).',
      'Row display name `Creator` is NOT a valid `channelAnalyzerTargets` identifier.',
    ],
  },
  {
    engineId: 'channelAnalyzer',
    name: 'Channel Analyzer',
    platformSupport: 'Android, Web (requires YouTube Data API v3 key)',
    purpose:
      'Deep competitive DNA audit of real benchmark YouTube channels (up to 200 recent uploads per channel): upload cadence, median/mean views, skew, consistency CV, Short vs Long split, best UTC publish times, winning title words/patterns/2-word phrases, top tags, and outlier ratios.',
    viralStrategyTip:
      'Search YouTube/web FIRST to identify 2–5 high-performing, thematically relevant space-science channels (avoid mega-broad unrelated channels). Supply real verified `UC...` channel IDs, `@handles`, or full `youtube.com` channel URLs. If you do not have verified IDs yet, return `[]` and the app will auto-select top channels discovered by the other 3 local engines — and we can audit better ones in a Follow-up round.',
    uniqueValueVsWeb:
      'Computes statistical upload baselines over up to 200 real uploads per channel — exposing what ACTUALLY beat that channel’s own median (`outlierScore`), winning title vocabulary by format (`Long` vs `Short`), cadence, and publishing schedule.',
    parameters: {
      channelAnalyzerTargets:
        'Array of verified `UC...` channel IDs, `@handles`, or full `youtube.com` channel URLs (recommend 2–5 strong channels; `[]` enables auto-discovery from local engine results)',
      channelAnalyzerMaxTargets:
        'Optional integer 1 to 10 controlling total channels audited (omit to match supplied targets or default 3 auto-discovered channels)',
      channelAnalyzerMaxVideosPerChannel:
        'Optional integer 20 to 200 (default 200) recent uploads inspected per channel for median/skew/outlier accuracy; reduce to 50–100 when saving quota or focusing on recent format shifts',
    },
    outputFields: [
      'channelId',
      'title',
      'subscriberCount',
      'sampleSize (20 to 200 uploads per channel, controlled by channelAnalyzerMaxVideosPerChannel)',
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
      'topOutliers (up to 30 top breakout videos)',
      'analyzedVideos (compact full upload sample up to 200 rows with outlierRatio)',
    ],
    limitations: [
      'Only real, verified `UC...` IDs, `@handles`, or `youtube.com` channel URLs are accepted; display names are rejected.',
      'Internal Space News and YouTube News tabs are permanently excluded — conduct all live news, paper, and trend discovery independently via your own web search.',
    ],
  },
];

export function formatEngineCatalogForPackage(): string {
  const lines: string[] = [
    `## Available Local Research Engines (Catalog ${ENGINE_CATALOG_VERSION})`,
    'All four engines execute locally on the user’s device using the user’s YouTube Data API v3 key. Internal app news tabs (Space News / YouTube News) are permanently EXCLUDED — you own all live scientific, news, and web-trend research independently.',
    'Because standard web search CANNOT access Opportunity Radar baselines, Python Scout multi-column Excel data, or Channel Analyzer 200-upload DNA audits, treat these four engines as your proprietary growth-intelligence toolkit — and intentionally set fetch-volume counts across ALL 4 engines (`youtubeSearch.count`, `opportunityRadar.count`, `pythonScout.maxResults`, `channelAnalyzerMaxTargets`, `channelAnalyzerMaxVideosPerChannel`).',
    '',
  ];
  for (const entry of RESEARCH_ENGINE_CATALOG) {
    lines.push(`### ${entry.name} (\`${entry.engineId}\`)`);
    lines.push(`- **Platform**: ${entry.platformSupport}`);
    lines.push(`- **Purpose**: ${entry.purpose}`);
    lines.push(`- **Viral Strategy Tip**: ${entry.viralStrategyTip}`);
    lines.push(`- **Unique Edge vs. Web Search**: ${entry.uniqueValueVsWeb}`);
    lines.push('- **Parameters**:');
    for (const [k, v] of Object.entries(entry.parameters)) {
      lines.push(`  - \`${k}\`: ${v}`);
    }
    lines.push(`- **Outputs**: ${entry.outputFields.join(' | ')}`);
    lines.push(`- **Notes**: ${entry.limitations.join(' ')}`);
    lines.push('');
  }
  return lines.join('\n');
}
