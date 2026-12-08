import { httpUrl, type Story } from './feed';
import { URL } from './urls';
import type { Options, Video } from './youtube';

export const PRODUCTION_TAGS = [
  'Video Idea',
  'Shorts',
  'Script',
  'Needs Check',
  'Done',
] as const;

export type ProductionTag = (typeof PRODUCTION_TAGS)[number];

export type ItemAnnotation = {
  tag?: ProductionTag;
  note?: string;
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

export function normalizeCustomFeedInput(raw: string): {
  feed: string;
  site: string;
  isYouTube: boolean;
} {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error('Enter an RSS/Atom URL or YouTube channel ID/URL.');

  // Direct YouTube channel ID (e.g. UCxxxxxxxxxxxxxxxxxxxxxx)
  if (/^UC[\w-]{18,30}$/.test(trimmed)) {
    return {
      feed: `https://www.youtube.com/feeds/videos.xml?channel_id=${trimmed}`,
      site: `https://www.youtube.com/channel/${trimmed}`,
      isYouTube: true,
    };
  }

  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const valid = httpUrl(withScheme);
  if (!valid) throw new Error('Enter a valid http(s) feed URL or YouTube channel URL.');
  const parsed = new URL(valid);
  const host = parsed.hostname.replace(/^www\./, '').toLowerCase();

  if (host === 'youtube.com' || host === 'm.youtube.com') {
    if (parsed.pathname === '/feeds/videos.xml' && parsed.searchParams.get('channel_id')) {
      const channelId = parsed.searchParams.get('channel_id') ?? '';
      return {
        feed: `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`,
        site: `https://www.youtube.com/channel/${encodeURIComponent(channelId)}`,
        isYouTube: true,
      };
    }
    const channelMatch = parsed.pathname.match(/^\/channel\/(UC[\w-]{18,30})/);
    if (channelMatch) {
      const channelId = channelMatch[1];
      return {
        feed: `https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`,
        site: `https://www.youtube.com/channel/${channelId}`,
        isYouTube: true,
      };
    }
    throw new Error(
      'For YouTube channels, paste a channel URL (/channel/UC...) or the UC... channel ID.',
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
  return watchlist.filter((word) => {
    const clean = word.trim().toLowerCase();
    return clean.length > 0 && haystack.includes(clean);
  });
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

export function formatVideoBrief(video: Video): string {
  const lines: string[] = [video.title, `Channel: ${video.channel}`];
  if (video.duration) lines.push(`Duration: ${video.duration}`);
  if (video.stats.length) {
    lines.push(`Stats: ${video.stats.map((s) => `${s.count} ${s.label}`).join(' · ')}`);
  }
  lines.push(`Link: https://www.youtube.com/watch?v=${video.id}`);
  return lines.join('\n');
}
