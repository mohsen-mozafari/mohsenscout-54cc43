import { decodeHTML } from 'entities';
import { compareStories, DAY, httpUrl, isPublicHttpUrl, type Story } from './feed';
import { URL } from './urls';
import type { Options, Video } from './youtube';
import type { AndroidPythonScoutResponse } from './python-scout';
import type { LiveResearchSummary } from './live-research-types';
import type { ChannelDataset } from './vendor/tubescope/types';

export const PRODUCTION_TAGS = ['Video Idea', 'Shorts', 'Script', 'Needs Check', 'Done'] as const;

export type ProductionTag = (typeof PRODUCTION_TAGS)[number];

export type ItemAnnotation = {
  tag?: ProductionTag;
  note?: string;
  quotes?: string[];
  updatedAt?: number;
};

export type SavedSearch = {
  id: string;
  query: string;
  options: Options;
};

export type LastSearchSession = {
  query: string;
  options: Options;
  items: Video[];
  next?: string;
  savedAt: number;
};

export type LastRadarSession = {
  query: string;
  days: number;
  order?: 'date' | 'relevance' | 'viewCount';
  duration?: 'any' | 'short' | 'medium' | 'long';
  language?: '' | 'en' | 'fa';
  regionCode?: '' | 'US' | 'GB' | 'DE' | 'JP' | 'IR';
  count?: number;
  items: Video[];
  subscriberCounts?: Record<string, number>;
  warning?: string;
  savedAt: number;
};

export type LastPythonScoutSession = {
  topic: string;
  since: 'any' | 'hour' | 'today' | 'week' | 'month' | 'year';
  length: 'any' | 'short' | 'medium' | 'long';
  sort: 'breakout' | 'momentum' | 'views' | 'engagement' | 'likes' | 'recent';
  maxResults: number;
  response: AndroidPythonScoutResponse;
  savedAt: number;
};

export type LastChannelAnalysisSession = {
  input: string;
  channelId: string;
  dataset: ChannelDataset;
  savedAt: number;
};

export type ResearchProject = {
  id: string;
  name: string;
  description?: string;
  storyIds: string[];
  videoIds: string[];
  createdAt: number;
  updatedAt: number;
};

export type ProjectLiveResearchCacheEntry = {
  stories: Story[];
  summary: LiveResearchSummary;
  savedAt: number;
};

export type GlossaryEntry = {
  id: string;
  source: string;
  target: string;
};

export type TimestampNote = {
  id: string;
  seconds: number;
  text: string;
  createdAt: number;
};

export type QuotaBuckets = {
  searchRequests: number;
  detailRequests: number;
  directLookups: number;
  keyTests: number;
  paginationRequests: number;
  uncertainRequests: number;
  uncertainSearchCalls?: number;
  uncertainGeneralRequests?: number;
};

export type QuotaTracker = {
  date: string;
  /** General YouTube Data API v3 units consumed today (default 10,000 units/day). */
  used: number;
  /** Independent Search Queries calls consumed today (default 100 calls/day). */
  searchCalls?: number;
  buckets?: QuotaBuckets;
};

export function emptyQuotaBuckets(): QuotaBuckets {
  return {
    searchRequests: 0,
    detailRequests: 0,
    directLookups: 0,
    keyTests: 0,
    paginationRequests: 0,
    uncertainRequests: 0,
    uncertainSearchCalls: 0,
    uncertainGeneralRequests: 0,
  };
}

export type ThemeMode = 'cosmic' | 'obsidian';

/** Google's default daily allocation for general YouTube Data API v3 units (videos.list, etc.). */
export const DAILY_YOUTUBE_QUOTA_LIMIT = 10_000;
/** Google's default daily allocation for YouTube Data API v3 Search Queries (search.list). */
export const DAILY_YOUTUBE_SEARCH_LIMIT = 100;

/**
 * Builds a deterministic, collision-safe normalized identity key for a saved YouTube search
 * across every meaningful filter option using a structured serialized tuple (safe even when
 * query text contains delimiter characters like `|`).
 */
export function savedSearchKey(query: string, options: Options): string {
  return JSON.stringify([
    query.trim().toLowerCase(),
    options.order,
    options.duration,
    options.days,
    options.count,
    options.definition ?? 'any',
    options.caption ?? 'any',
    options.eventType ?? 'any',
    options.language ?? '',
    options.regionCode ?? '',
  ]);
}

export function isSameSavedSearch(
  a: { query: string; options: Options },
  b: { query: string; options: Options },
): boolean {
  return savedSearchKey(a.query, a.options) === savedSearchKey(b.query, b.options);
}

export const DEFAULT_GLOSSARY: GlossaryEntry[] = [
  { id: 'exoplanet', source: 'Exoplanet', target: 'سیاره فراخورشیدی' },
  { id: 'redshift', source: 'Redshift', target: 'انتقال به سرخ' },
  { id: 'jwst', source: 'JWST', target: 'تلسکوپ جیمز وب' },
  { id: 'starship', source: 'Starship', target: 'استارشیپ' },
  { id: 'dark-matter', source: 'Dark Matter', target: 'ماده تاریک' },
  { id: 'shorts', source: 'Shorts', target: 'شورتس' },
  { id: 'rpm', source: 'RPM', target: 'RPM' },
  { id: 'monetization', source: 'Monetization', target: 'درآمدزایی' },
];

export type PacificDateResult = {
  key: string;
  exact: boolean;
  isDst?: boolean;
};

function nthSundayOfMonthUtcDay(year: number, monthIndex0: number, nth: number): number {
  const firstDow = new Date(Date.UTC(year, monthIndex0, 1)).getUTCDay();
  const firstSunday = 1 + ((7 - firstDow) % 7);
  return firstSunday + (nth - 1) * 7;
}

/**
 * US Pacific DST rules (2007+):
 * - Starts 2nd Sunday in March at 02:00 PST (= 10:00 UTC)
 * - Ends 1st Sunday in November at 02:00 PDT (= 09:00 UTC)
 */
export function isPacificDstFallback(timestampMs: number): boolean {
  const probe = new Date(timestampMs);
  const year = probe.getUTCFullYear();
  const marchSecondSunday = nthSundayOfMonthUtcDay(year, 2, 2);
  const novFirstSunday = nthSundayOfMonthUtcDay(year, 10, 1);
  const dstStartUtc = Date.UTC(year, 2, marchSecondSunday, 10, 0, 0);
  const dstEndUtc = Date.UTC(year, 10, novFirstSunday, 9, 0, 0);
  return timestampMs >= dstStartUtc && timestampMs < dstEndUtc;
}

/**
 * Returns the current date key (YYYY-MM-DD) in America/Los_Angeles (Pacific Time),
 * matching YouTube Data API v3's midnight PT daily quota reset including DST transitions.
 * When Intl timezone data is unavailable, uses a DST-aware Pacific fallback and marks `exact: false`.
 */
export function pacificDateKey(
  now = Date.now(),
  options?: { forceFallback?: boolean },
): PacificDateResult {
  const safeNow = Number.isFinite(now) ? now : Date.now();
  if (!options?.forceFallback) {
    try {
      const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Los_Angeles',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).formatToParts(new Date(safeNow));
      const y = parts.find((p) => p.type === 'year')?.value;
      const m = parts.find((p) => p.type === 'month')?.value;
      const day = parts.find((p) => p.type === 'day')?.value;
      if (y && m && day) return { key: `${y}-${m}-${day}`, exact: true };
    } catch {
      // Fall through to DST-aware Pacific fallback.
    }
  }
  const isDst = isPacificDstFallback(safeNow);
  const offsetHours = isDst ? 7 : 8;
  const d = new Date(safeNow - offsetHours * 60 * 60 * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return { key: `${y}-${m}-${day}`, exact: false, isDst };
}

export function todayKey(now = Date.now()): string {
  return pacificDateKey(now).key;
}

export interface QuotaUsageToday {
  knownGeneralUnits: number;
  knownSearchCalls: number;
  uncertainGeneralRequests: number;
  uncertainSearchCalls: number;
  generalUnits: number;
  searchCalls: number;
}

function safeQuotaCount(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

/** Conservative quota usage for the current Pacific calendar day, including uncertain requests. */
export function quotaUsageToday(quota: QuotaTracker, now = Date.now()): QuotaUsageToday {
  if (quota.date !== todayKey(now)) {
    return {
      knownGeneralUnits: 0,
      knownSearchCalls: 0,
      uncertainGeneralRequests: 0,
      uncertainSearchCalls: 0,
      generalUnits: 0,
      searchCalls: 0,
    };
  }
  const knownGeneralUnits = safeQuotaCount(quota.used);
  const knownSearchCalls = safeQuotaCount(quota.searchCalls ?? quota.buckets?.searchRequests);
  const uncertainGeneralRequests = safeQuotaCount(quota.buckets?.uncertainGeneralRequests);
  const uncertainSearchCalls = safeQuotaCount(quota.buckets?.uncertainSearchCalls);
  return {
    knownGeneralUnits,
    knownSearchCalls,
    uncertainGeneralRequests,
    uncertainSearchCalls,
    generalUnits: knownGeneralUnits + uncertainGeneralRequests,
    searchCalls: knownSearchCalls + uncertainSearchCalls,
  };
}

export function normalizeCustomFeedInput(raw: string): {
  feed: string;
  site: string;
  isYouTube: boolean;
} {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error('Enter an RSS/Atom URL or YouTube channel ID/URL.');

  if (/^UC[\w-]{18,30}$/.test(trimmed)) {
    return {
      feed: `https://www.youtube.com/feeds/videos.xml?channel_id=${trimmed}`,
      site: `https://www.youtube.com/channel/${trimmed}`,
      isYouTube: true,
    };
  }

  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const valid = httpUrl(withScheme);
  if (!valid || !isPublicHttpUrl(valid)) {
    throw new Error('Enter a valid public http(s) feed URL or YouTube channel URL.');
  }
  const parsed = new URL(valid);
  const host = parsed.hostname.replace(/^www\./, '').toLowerCase();

  if (host === 'youtube.com' || host === 'm.youtube.com') {
    if (
      parsed.pathname === '/feeds/videos.xml' &&
      (parsed.searchParams.get('channel_id') || parsed.searchParams.get('playlist_id'))
    ) {
      const channelId = parsed.searchParams.get('channel_id');
      if (channelId) {
        return {
          feed: `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`,
          site: `https://www.youtube.com/channel/${encodeURIComponent(channelId)}`,
          isYouTube: true,
        };
      }
      const playlistId = parsed.searchParams.get('playlist_id') ?? '';
      return {
        feed: `https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent(playlistId)}`,
        site: `https://www.youtube.com/playlist?list=${encodeURIComponent(playlistId)}`,
        isYouTube: true,
      };
    }
    const channelMatch = parsed.pathname.match(/^\/channel\/(UC[\w-]{18,30})(?:\/|$)/);
    if (channelMatch) {
      const channelId = channelMatch[1];
      return {
        feed: `https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`,
        site: `https://www.youtube.com/channel/${channelId}`,
        isYouTube: true,
      };
    }
    const listId = parsed.searchParams.get('list');
    if (listId && /^[\w-]{10,}$/.test(listId)) {
      return {
        feed: `https://www.youtube.com/feeds/videos.xml?playlist_id=${encodeURIComponent(listId)}`,
        site: `https://www.youtube.com/playlist?list=${encodeURIComponent(listId)}`,
        isYouTube: true,
      };
    }
    if (/^\/(?:@[\w.-]+|c\/[\w.-]+|user\/[\w.-]+)/i.test(parsed.pathname)) {
      return {
        feed: valid,
        site: valid,
        isYouTube: true,
      };
    }
    throw new Error(
      'For YouTube channels, paste a channel URL (/channel/UC... or /@handle), playlist URL, or the UC... channel ID.',
    );
  }

  return {
    feed: valid,
    site: `${parsed.protocol}//${parsed.hostname}/`,
    isYouTube: false,
  };
}

export function matchingKeywords(
  story: Pick<Story, 'title' | 'summary' | 'body' | 'source'>,
  watchlist: string[],
): string[] {
  if (!watchlist.length) return [];
  const haystack = `${story.title} ${story.summary} ${story.body} ${story.source}`.toLowerCase();
  const seen = new Set<string>();
  const hits: string[] = [];
  for (const word of watchlist) {
    const clean = word.trim().toLowerCase();
    if (!clean || seen.has(clean)) continue;
    if (haystack.includes(clean)) {
      seen.add(clean);
      hits.push(word.trim());
    }
  }
  return hits;
}

export function formatTimestamp(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const seconds = safe % 60;
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function parseTimestampInput(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const segments = trimmed.split(':');
  if (segments.length > 3 || segments.some((p) => !/^\d+$/.test(p))) return null;
  const parts = segments.map((p) => Number(p));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 1) return Math.floor(parts[0]);
  if (parts.length === 2) {
    if (parts[1] >= 60) return null;
    return Math.floor(parts[0] * 60 + parts[1]);
  }
  if (parts.length === 3) {
    if (parts[1] >= 60 || parts[2] >= 60) return null;
    return Math.floor(parts[0] * 3600 + parts[1] * 60 + parts[2]);
  }
  return null;
}

export function formatStoryBrief(
  story: Story,
  translated?: { title: string; summary: string; body: string },
): string {
  const lines: string[] = [story.title];
  if (translated?.title && translated.title !== story.title) {
    lines.push(translated.title);
  }
  const dateText = story.date
    ? new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' }).format(
        story.date,
      )
    : 'Unknown date';
  lines.push(`Source: ${story.source} (${dateText})`);
  if (story.summary) {
    lines.push('', story.summary);
  }
  if (translated?.summary) {
    lines.push('', translated.summary);
  }
  lines.push('', `Link: ${story.url}`);
  return lines.join('\n');
}

export function formatVideoBrief(video: Video, notes?: TimestampNote[]): string {
  const lines: string[] = [video.title, `Channel: ${video.channel}`];
  if (video.duration) lines.push(`Duration: ${video.duration}`);
  if (video.stats.length) {
    lines.push(`Stats: ${video.stats.map((s) => `${s.count} ${s.label}`).join(' · ')}`);
  }
  if (notes?.length) {
    lines.push('', 'Timestamp notes:');
    for (const note of notes) {
      lines.push(`- [${formatTimestamp(note.seconds)}] ${note.text}`);
    }
  }
  lines.push(`Link: https://www.youtube.com/watch?v=${video.id}`);
  return lines.join('\n');
}

export function formatProjectMarkdown({
  project,
  stories,
  videos,
  annotations,
  timestampNotes,
  translations,
  glossary,
}: {
  project: ResearchProject;
  stories: Story[];
  videos: Video[];
  annotations: Record<string, ItemAnnotation>;
  timestampNotes: Record<string, TimestampNote[]>;
  translations?: Record<string, { title?: string; summary?: string }>;
  glossary?: GlossaryEntry[];
}): string {
  const tagCounts = new Map<string, number>();
  let noteCount = 0;
  let quoteCount = 0;
  let timestampCount = 0;
  const corpusParts: string[] = [project.name];
  if (project.description?.trim()) corpusParts.push(project.description.trim());

  for (const story of stories) {
    const ann = annotations[`story:${story.id}`];
    const tr = translations?.[story.id];
    corpusParts.push(story.title, story.summary);
    if (tr?.title) corpusParts.push(tr.title);
    if (ann?.tag) tagCounts.set(ann.tag, (tagCounts.get(ann.tag) ?? 0) + 1);
    if (ann?.note?.trim()) {
      noteCount += 1;
      corpusParts.push(ann.note.trim());
    }
    if (ann?.quotes?.length) {
      const cleanQuotes = ann.quotes.map((q) => q.trim()).filter(Boolean);
      quoteCount += cleanQuotes.length;
      corpusParts.push(...cleanQuotes);
    }
  }
  for (const video of videos) {
    const ann = annotations[`video:${video.id}`];
    const notes = timestampNotes[video.id] ?? [];
    corpusParts.push(video.title, video.channel);
    if (ann?.tag) tagCounts.set(ann.tag, (tagCounts.get(ann.tag) ?? 0) + 1);
    if (ann?.note?.trim()) {
      noteCount += 1;
      corpusParts.push(ann.note.trim());
    }
    if (ann?.quotes?.length) {
      const cleanQuotes = ann.quotes.map((q) => q.trim()).filter(Boolean);
      quoteCount += cleanQuotes.length;
      corpusParts.push(...cleanQuotes);
    }
    if (notes.length > 0) {
      timestampCount += notes.length;
      for (const n of notes) corpusParts.push(n.text);
    }
  }

  const lines: string[] = [`# ${project.name}`];
  if (project.description?.trim()) {
    lines.push('', project.description.trim());
  }
  lines.push(
    '',
    `> Generated by MOHSEN SCOUT · ${stories.length} ${stories.length === 1 ? 'story' : 'stories'}, ${videos.length} ${videos.length === 1 ? 'video' : 'videos'}`,
  );

  const summaryBits: string[] = [];
  if (noteCount > 0) summaryBits.push(`${noteCount} ${noteCount === 1 ? 'note' : 'notes'}`);
  if (quoteCount > 0) summaryBits.push(`${quoteCount} ${quoteCount === 1 ? 'quote' : 'quotes'}`);
  if (timestampCount > 0) {
    summaryBits.push(`${timestampCount} ${timestampCount === 1 ? 'timestamp' : 'timestamps'}`);
  }
  if (summaryBits.length > 0 || tagCounts.size > 0) {
    lines.push('', '## Research Summary');
    if (summaryBits.length > 0) {
      lines.push(`- **Research items:** ${summaryBits.join(' · ')}`);
    }
    if (tagCounts.size > 0) {
      const tagBreakdown = [...tagCounts.entries()]
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
        .map(([tag, count]) => `${tag}: ${count}`)
        .join(' · ');
      lines.push(`- **Production tags:** ${tagBreakdown}`);
    }
  }

  if (stories.length > 0) {
    lines.push('', '## Stories & Articles');
    for (const story of stories) {
      const ann = annotations[`story:${story.id}`];
      const tr = translations?.[story.id];
      const cleanQuotes = (ann?.quotes ?? []).map((q) => q.trim()).filter(Boolean);
      const published =
        typeof story.date === 'number' && Number.isFinite(story.date)
          ? new Date(story.date).toISOString().slice(0, 10)
          : '';
      lines.push('', `### ${story.title}`);
      if (tr?.title && tr.title !== story.title) {
        lines.push(`**فارسی:** ${tr.title}`);
      }
      lines.push(
        `- **Source:** ${story.source}${published ? ` · ${published}` : ''}${ann?.tag ? ` · **Tag:** ${ann.tag}` : ''}`,
      );
      lines.push(`- **Link:** [${story.url}](${story.url})`);
      if (story.summary) lines.push('', story.summary);
      if (tr?.summary) lines.push('', `> ${tr.summary}`);
      if (ann?.note?.trim()) lines.push('', `**Note:** ${ann.note.trim()}`);
      if (cleanQuotes.length > 0) {
        lines.push('', '**Quotes:**');
        for (const quote of cleanQuotes) {
          lines.push(`> "${quote}"`);
        }
      }
    }
  }

  if (videos.length > 0) {
    lines.push('', '## Reference Videos');
    for (const video of videos) {
      const ann = annotations[`video:${video.id}`];
      const notes = timestampNotes[video.id] ?? [];
      const cleanQuotes = (ann?.quotes ?? []).map((q) => q.trim()).filter(Boolean);
      const videoUrl = `https://www.youtube.com/watch?v=${video.id}`;
      lines.push('', `### ${video.title}`);
      lines.push(
        `- **Channel:** ${video.channel}${video.duration ? ` · ${video.duration}` : ''}${ann?.tag ? ` · **Tag:** ${ann.tag}` : ''}`,
      );
      if (video.stats.length) {
        lines.push(`- **Stats:** ${video.stats.map((s) => `${s.count} ${s.label}`).join(' · ')}`);
      }
      lines.push(`- **Link:** [${videoUrl}](${videoUrl})`);
      if (ann?.note?.trim()) lines.push('', `**Note:** ${ann.note.trim()}`);
      if (cleanQuotes.length > 0) {
        lines.push('', '**Quotes:**');
        for (const quote of cleanQuotes) {
          lines.push(`> "${quote}"`);
        }
      }
      if (notes.length > 0) {
        lines.push('', '**Timestamps:**');
        for (const n of notes) {
          lines.push(`- \`${formatTimestamp(n.seconds)}\` ${n.text}`);
        }
      }
    }
  }

  if (glossary && glossary.length > 0) {
    const corpusLower = corpusParts.join(' ').toLowerCase();
    const matchedGlossary = glossary.filter((entry) => {
      const src = entry.source.trim().toLowerCase();
      const tgt = entry.target.trim().toLowerCase();
      if (!src || !tgt) return false;
      return corpusLower.includes(src) || corpusLower.includes(tgt);
    });
    if (matchedGlossary.length > 0) {
      lines.push('', '## Key Glossary Terms');
      for (const entry of matchedGlossary.slice(0, 20)) {
        lines.push(`- **${entry.source.trim()}** → ${entry.target.trim()}`);
      }
    }
  }

  return lines.join('\n');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Replaces glossary terms with neutral numeric tokens before translation
 * so neither offline ML Kit nor online translation alters technical terms.
 */
export function protectGlossaryTerms(
  parts: string[],
  glossary: GlossaryEntry[],
): { parts: string[]; tokens: { token: string; target: string }[] } {
  const active = glossary
    .filter((entry) => entry.source.trim().length > 0 && entry.target.trim().length > 0)
    .sort((a, b) => b.source.trim().length - a.source.trim().length);
  if (!active.length) return { parts, tokens: [] };

  const tokens: { token: string; target: string }[] = [];
  let tokenPrefix = 'XGLOSS';
  let salt = 0;
  while (parts.some((p) => p.toUpperCase().includes(tokenPrefix))) {
    salt += 1;
    tokenPrefix = `XGLOSS${salt}Q`;
  }
  const wordCharStart = /^[\p{L}\p{N}_]/u;
  const wordCharEnd = /[\p{L}\p{N}_]$/u;
  const nextParts = parts.map((text) => {
    let current = text;
    for (const entry of active) {
      const source = entry.source.trim();
      const leftBound = wordCharStart.test(source) ? '(?<![\\p{L}\\p{N}_])' : '';
      const rightBound = wordCharEnd.test(source) ? '(?![\\p{L}\\p{N}_])' : '';
      const pattern = new RegExp(`${leftBound}${escapeRegExp(source)}${rightBound}`, 'giu');
      if (pattern.test(current)) {
        const index = tokens.length;
        const token = `${tokenPrefix}${index}X`;
        tokens.push({ token, target: entry.target.trim() });
        current = current.replace(pattern, token);
      }
    }
    return current;
  });

  return { parts: nextParts, tokens };
}

export function restoreGlossaryTerms(
  parts: string[],
  tokens: { token: string; target: string }[],
): string[] {
  if (!tokens.length) return parts;
  return parts.map((text) => {
    let current = text;
    for (const { token, target } of tokens) {
      const pattern = new RegExp(escapeRegExp(token), 'gi');
      current = current.replace(pattern, () => target);
    }
    return current;
  });
}

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'into',
  'over',
  'about',
  'after',
  'before',
  'under',
  'near',
  'new',
  'will',
  'has',
  'have',
  'are',
  'was',
  'were',
  'its',
  'our',
  'your',
  'how',
  'why',
  'what',
  'when',
  'where',
  'says',
  'could',
  'may',
  'more',
  'first',
]);

const tokenCache = new WeakMap<Story, Set<string>>();

function headlineTokensForStory(story: Story): Set<string> {
  const cached = tokenCache.get(story);
  if (cached) return cached;
  const words = story.title
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
  const set = new Set(words);
  tokenCache.set(story, set);
  return set;
}

export type ClusteredStory = {
  story: Story;
  related: Story[];
};

const clusterCache = new WeakMap<Story[], ClusteredStory[]>();

export function getCachedClusters(stories: Story[]): ClusteredStory[] | undefined {
  return clusterCache.get(stories);
}

function clusterStep(
  story: Story,
  clusters: { primary: Story; tokenCount: number; related: Story[] }[],
  tokenToClusters: Map<string, number[]>,
): void {
  const tokens = headlineTokensForStory(story);
  let matchedIndex = -1;

  if (tokens.size >= 3) {
    const overlapByCluster = new Map<number, number>();
    for (const token of tokens) {
      const list = tokenToClusters.get(token);
      if (!list) continue;
      for (const clusterIdx of list) {
        overlapByCluster.set(clusterIdx, (overlapByCluster.get(clusterIdx) ?? 0) + 1);
      }
    }

    if (overlapByCluster.size > 0) {
      let bestIdx = Number.POSITIVE_INFINITY;
      for (const [clusterIdx, overlap] of overlapByCluster) {
        if (overlap < 3 || clusterIdx >= bestIdx) continue;
        const cluster = clusters[clusterIdx];
        if (cluster.primary.source === story.source) continue;
        if (
          cluster.primary.date &&
          story.date &&
          Math.abs(cluster.primary.date - story.date) > 3 * DAY
        ) {
          continue;
        }
        const union = tokens.size + cluster.tokenCount - overlap;
        const jaccard = union > 0 ? overlap / union : 0;
        if (jaccard >= 0.34) {
          bestIdx = clusterIdx;
        }
      }
      if (bestIdx !== Number.POSITIVE_INFINITY) {
        matchedIndex = bestIdx;
      }
    }
  }

  if (matchedIndex !== -1) {
    clusters[matchedIndex].related.push(story);
  } else {
    const newIdx = clusters.length;
    clusters.push({ primary: story, tokenCount: tokens.size, related: [] });
    if (tokens.size >= 3) {
      for (const token of tokens) {
        const list = tokenToClusters.get(token);
        if (list) list.push(newIdx);
        else tokenToClusters.set(token, [newIdx]);
      }
    }
  }
}

export function clusterStories(stories: Story[]): ClusteredStory[] {
  const cached = clusterCache.get(stories);
  if (cached) return cached;
  const ordered = [...stories].sort(compareStories);
  const clusters: { primary: Story; tokenCount: number; related: Story[] }[] = [];
  const tokenToClusters = new Map<string, number[]>();

  for (const story of ordered) {
    clusterStep(story, clusters, tokenToClusters);
  }

  const result = clusters
    .map((c) => ({ story: c.primary, related: c.related.sort(compareStories) }))
    .sort((a, b) => compareStories(a.story, b.story));
  clusterCache.set(stories, result);
  return result;
}

/**
 * Chunked, non-blocking clustering for large desks (300+ stories) so UI interactions
 * (tapping Brief, Filters, Watchlist, Cards) never stall during refresh updates.
 */
export async function clusterStoriesAsync(
  stories: Story[],
  signal?: AbortSignal,
  chunkSize = 48,
): Promise<ClusteredStory[]> {
  const cached = clusterCache.get(stories);
  if (cached) return cached;
  if (stories.length <= chunkSize) {
    return clusterStories(stories);
  }
  const ordered = [...stories].sort(compareStories);
  const clusters: { primary: Story; tokenCount: number; related: Story[] }[] = [];
  const tokenToClusters = new Map<string, number[]>();

  for (let i = 0; i < ordered.length; i++) {
    if (signal?.aborted) return [];
    clusterStep(ordered[i], clusters, tokenToClusters);
    if ((i + 1) % chunkSize === 0 && i + 1 < ordered.length) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }
  if (signal?.aborted) return [];

  const result = clusters
    .map((c) => ({ story: c.primary, related: c.related.sort(compareStories) }))
    .sort((a, b) => compareStories(a.story, b.story));
  clusterCache.set(stories, result);
  return result;
}

export type ViewVelocity = {
  label: string;
  trending: boolean;
  perDay: number;
};

function compactCount(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return String(Math.round(value));
}

export function computeViewVelocity(video: Video, now = Date.now()): ViewVelocity | null {
  const viewsEntry = video.stats.find((s) => s.label === 'views');
  if (!viewsEntry || !video.date) return null;
  const views = Number(viewsEntry.count);
  const published = Date.parse(video.date);
  if (!Number.isFinite(views) || !Number.isFinite(published) || views <= 0) return null;
  // Reject future-dated videos so clock skew or upcoming premieres never inflate velocity.
  if (published > now + 60_000) return null;

  const ageHours = Math.max(1, (now - published) / (60 * 60 * 1000));
  const perDay = (views / ageHours) * 24;
  if (ageHours < 48) {
    const perHour = views / ageHours;
    return {
      label: `${compactCount(perHour)}/hr`,
      trending: perHour >= 500 || perDay >= 10_000,
      perDay,
    };
  }
  return {
    label: `${compactCount(perDay)}/day`,
    trending: perDay >= 10_000,
    perDay,
  };
}

export type DailyBriefing = {
  recentCount: number;
  undatedCount: number;
  watchlistHitCount: number;
  trendingClusterCount: number;
  topHeadline?: string;
};

export function buildDailyBriefing(
  stories: Story[],
  watchlist: string[],
  now = Date.now(),
  precomputedClusters?: ClusteredStory[],
): DailyBriefing {
  const cutoff = now - DAY;
  const maxAllowed = now + 10 * 60_000;
  // Only count stories with a valid timestamp inside [now - 24h, now + 10m] as recent.
  const recentStories = stories.filter(
    (s) =>
      typeof s.date === 'number' &&
      Number.isFinite(s.date) &&
      s.date >= cutoff &&
      s.date <= maxAllowed,
  );
  const undatedCount = stories.filter(
    (s) => typeof s.date !== 'number' || !Number.isFinite(s.date) || s.date <= 0,
  ).length;
  const watchlistHits = recentStories.filter((s) => matchingKeywords(s, watchlist).length > 0);
  const clusters = precomputedClusters ?? clusterStories(stories);
  const trendingClusters = clusters.filter((c) => c.related.length > 0);
  const topHeadline =
    watchlistHits[0]?.title ?? trendingClusters[0]?.story.title ?? recentStories[0]?.title;

  return {
    recentCount: recentStories.length,
    undatedCount,
    watchlistHitCount: watchlistHits.length,
    trendingClusterCount: trendingClusters.length,
    topHeadline,
  };
}

export function extractArticleFromHtml(html: string): {
  title?: string;
  paragraphs: string[];
} {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? decodeHTML(titleMatch[1].replace(/\s+/g, ' ').trim()) : undefined;

  // Prefer <article> or <main> when available to avoid nav/footer noise.
  const articleMatch =
    html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i) ??
    html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  const scope = articleMatch ? articleMatch[1] : html;

  const cleaned = scope
    .replace(
      /<(script|style|noscript|svg|nav|header|footer|aside|form|iframe)\b[^>]*>[\s\S]*?<\/\1>/gi,
      ' ',
    )
    .replace(/<!--[\s\S]*?-->/g, ' ');

  const rawParagraphs = [...cleaned.matchAll(/<(p|h2|h3|blockquote)\b[^>]*>([\s\S]*?)<\/\1>/gi)]
    .map((m) =>
      decodeHTML(
        m[2]
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim(),
      ),
    )
    .filter((text) => {
      if (text.length < 35) return false;
      const lower = text.toLowerCase();
      if (
        lower.includes('cookie policy') ||
        lower.includes('all rights reserved') ||
        lower.includes('subscribe to our newsletter') ||
        lower.includes('accept cookies')
      ) {
        return false;
      }
      return true;
    });

  const seen = new Set<string>();
  const paragraphs: string[] = [];
  for (const p of rawParagraphs) {
    if (seen.has(p)) continue;
    seen.add(p);
    paragraphs.push(p);
    if (paragraphs.length >= 60) break;
  }

  return { title, paragraphs };
}
