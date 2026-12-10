import { compareStories, type Story } from './feed';

export const MAX_STORIES_PER_DESK = 350;

export type Snapshot = {
  stories: Story[];
  updated?: number;
  problem?: string;
  latencyMs?: number;
  resolvedUrl?: string;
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

  const seen = new Set<string>();
  const items: Story[] = [];
  for (const bucket of [enabled, inactive]) {
    bucket.sort((a, b) => compareStories(a.story, b.story));
    for (const { source, story } of bucket) {
      if (seen.size === MAX_STORIES_PER_DESK) break;
      if (seen.has(story.id)) continue;
      seen.add(story.id);
      snapshots[source].stories.push(story);
      if (bucket === enabled) items.push(story);
    }
  }
  return { snapshots, items };
}
