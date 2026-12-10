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
      const dedupeKey = story.id === story.url ? canonicalStoryUrl(story.url) : story.id;
      if (seenKeys.has(dedupeKey)) continue;
      seenKeys.add(dedupeKey);
      snapshots[source].stories.push(story);
      if (bucket === enabled) items.push(story);
    }
  }
  return { snapshots, items };
}
