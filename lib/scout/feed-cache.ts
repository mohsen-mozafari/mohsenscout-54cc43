import { canonicalStoryUrl, compareStories, type Story } from './feed';
import type { FeedOutcomeKind } from './network';

export const MAX_STORIES_PER_DESK = 350;

export type SourceHealthStatus = 'ok' | 'stale' | 'degraded' | 'unavailable' | 'reference';

export type Snapshot = {
  stories: Story[];
  updated?: number;
  lastAttempt?: number;
  problem?: string;
  latencyMs?: number;
  resolvedUrl?: string;
  outcome?: FeedOutcomeKind;
  httpStatus?: number;
  entriesParsed?: number;
  relevantCount?: number;
  healthStatus?: SourceHealthStatus;
};

const GENERIC_PATHS = new Set(['', '/', '/news', '/blog', '/articles', '/index.html', '/home']);

function isSpecificArticleUrl(canonicalUrl: string): boolean {
  try {
    const parsed = new URL(canonicalUrl);
    const pathname = parsed.pathname.replace(/\/+$/, '').toLowerCase();
    if (GENERIC_PATHS.has(pathname || '/')) {
      return parsed.search.length > 1;
    }
    return pathname.length > 1;
  } catch {
    return false;
  }
}

/**
 * Conservative cache identity key for `retainDeskCache()`.
 * - Specific article URLs deduplicate by canonical URL (tracking params & fragments stripped,
 *   meaningful query params preserved), preventing duplicates when publishers regenerate GUIDs.
 * - Generic homepage/section URLs fall back to `story.id`, preserving distinct reports that
 *   share a generic link.
 * Note: Cross-publisher title similarity deduplication is only performed in `rankStories()`
 * when explicitly called; live desk retention uses this conservative URL/ID identity.
 */
export function storyCacheIdentityKey(story: Story): string {
  const canonical = canonicalStoryUrl(story.url);
  if (story.id === story.url) return canonical;
  if (isSpecificArticleUrl(canonical)) return canonical;
  return story.id;
}

export function retainDeskCache(
  raw: Record<string, Snapshot>,
  configured: ReadonlySet<string>,
  disabled: ReadonlySet<string>,
) {
  const enabled: { source: string; story: Story }[] = [];
  const inactive: typeof enabled = [];
  const snapshots: Record<string, Snapshot> = Object.create(null);
  for (const [source, snapshot] of Object.entries(raw)) {
    if (!configured.has(source)) continue;
    snapshots[source] = { ...snapshot, stories: [] };
    const bucket = disabled.has(source) ? inactive : enabled;
    for (const story of snapshot.stories) bucket.push({ source, story });
  }

  const seenKeys = new Set<string>();
  const items: Story[] = [];
  for (const bucket of [enabled, inactive]) {
    bucket.sort((a, b) => compareStories(a.story, b.story));
    for (const { source, story } of bucket) {
      if (seenKeys.size === MAX_STORIES_PER_DESK) break;
      const dedupeKey = storyCacheIdentityKey(story);
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);
      snapshots[source].stories.push(story);
      if (bucket === enabled) items.push(story);
    }
  }
  return { snapshots, items };
}
