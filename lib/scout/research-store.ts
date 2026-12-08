import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { z } from 'zod';
import { httpUrl, storySchema, type Story } from './feed';
import { sources, type Desk, type Source } from './sources';
import { URL } from './urls';
import { defaultOptions, type Options, type Video } from './youtube';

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

const STORAGE_KEY = 'scout:research:v1';
const MAX_READ_IDS = 800;
const MAX_HISTORY = 15;

const customSourceSchema = z.object({
  name: z.string().min(1),
  official: z.boolean(),
  site: z.string().min(1),
  feed: z.string().min(1),
  relevance: z.boolean().optional(),
});

const optionsSchema = z.object({
  order: z.enum(['relevance', 'date', 'viewCount']),
  duration: z.enum(['any', 'short', 'medium', 'long']),
  days: z.number(),
  count: z.number(),
});

const videoSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().default(''),
  channel: z.string(),
  date: z.string().optional(),
  image: z.string().optional(),
  duration: z.string().optional(),
  stats: z.array(
    z.object({
      label: z.string(),
      count: z.string(),
    }),
  ),
});

const annotationSchema = z.object({
  tag: z.enum(PRODUCTION_TAGS).optional(),
  note: z.string().optional(),
});

const persistedSchema = z.object({
  readIds: z.array(z.string()).default([]),
  disabledSources: z
    .object({
      space: z.array(z.string()).default([]),
      youtube: z.array(z.string()).default([]),
    })
    .default({ space: [], youtube: [] }),
  customSources: z
    .object({
      space: z.array(customSourceSchema).default([]),
      youtube: z.array(customSourceSchema).default([]),
    })
    .default({ space: [], youtube: [] }),
  watchlist: z.array(z.string()).default([]),
  searchHistory: z.array(z.string()).default([]),
  savedSearches: z
    .array(
      z.object({
        id: z.string(),
        query: z.string(),
        options: optionsSchema,
      }),
    )
    .default([]),
  lastSearch: z
    .object({
      query: z.string(),
      options: optionsSchema,
      items: z.array(videoSchema),
      next: z.string().optional(),
      savedAt: z.number(),
    })
    .nullable()
    .default(null),
  savedVideos: z.array(videoSchema).default([]),
  annotations: z.record(z.string(), annotationSchema).default({}),
});

type Persisted = z.infer<typeof persistedSchema>;

const emptyPersisted: Persisted = {
  readIds: [],
  disabledSources: { space: [], youtube: [] },
  customSources: { space: [], youtube: [] },
  watchlist: [],
  searchHistory: [],
  savedSearches: [],
  lastSearch: null,
  savedVideos: [],
  annotations: {},
};

const backupSchema = persistedSchema.extend({
  version: z.literal(1).default(1),
  exportedAt: z.number().optional(),
  savedStories: z.array(storySchema).default([]),
});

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

type ResearchStore = Persisted & {
  ready: boolean;
  load: () => Promise<void>;
  markRead: (id: string) => void;
  toggleRead: (id: string) => void;
  markAllRead: (ids: string[]) => void;
  toggleSourceEnabled: (desk: Desk, name: string) => void;
  addCustomSource: (desk: Desk, source: Source) => void;
  removeCustomSource: (desk: Desk, name: string) => void;
  getAllSources: (desk: Desk) => Source[];
  getActiveSources: (desk: Desk) => Source[];
  addKeyword: (keyword: string) => void;
  removeKeyword: (keyword: string) => void;
  pushSearchHistory: (query: string) => void;
  removeSearchHistory: (query: string) => void;
  clearSearchHistory: () => void;
  saveSearch: (query: string, options: Options) => void;
  removeSavedSearch: (id: string) => void;
  setLastSearch: (session: LastSearchSession | null) => void;
  toggleSavedVideo: (video: Video) => void;
  setAnnotation: (key: string, patch: ItemAnnotation) => void;
  exportBackup: (savedStories: Story[]) => string;
  importBackup: (raw: string) => Promise<Story[]>;
};

let loadJob: Promise<void> | undefined;

function persist(state: Persisted) {
  const payload: Persisted = {
    readIds: state.readIds,
    disabledSources: state.disabledSources,
    customSources: state.customSources,
    watchlist: state.watchlist,
    searchHistory: state.searchHistory,
    savedSearches: state.savedSearches,
    lastSearch: state.lastSearch,
    savedVideos: state.savedVideos,
    annotations: state.annotations,
  };
  void AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(payload)).catch(() => undefined);
}

export const useResearch = create<ResearchStore>((set, get) => ({
  ...emptyPersisted,
  ready: false,

  load() {
    if (get().ready) return Promise.resolve();
    loadJob ??= (async () => {
      try {
        const json = await AsyncStorage.getItem(STORAGE_KEY);
        if (json) {
          const parsed = persistedSchema.parse(JSON.parse(json));
          set({ ...parsed, ready: true });
        } else {
          set({ ready: true });
        }
      } catch {
        set({ ready: true });
      }
    })().finally(() => {
      loadJob = undefined;
    });
    return loadJob;
  },

  markRead(id) {
    const current = get().readIds;
    if (current.includes(id)) return;
    const next = [id, ...current].slice(0, MAX_READ_IDS);
    set({ readIds: next });
    persist(get());
  },

  toggleRead(id) {
    const current = get().readIds;
    const next = current.includes(id)
      ? current.filter((item) => item !== id)
      : [id, ...current].slice(0, MAX_READ_IDS);
    set({ readIds: next });
    persist(get());
  },

  markAllRead(ids) {
    if (!ids.length) return;
    const existing = new Set(get().readIds);
    const merged = [...ids.filter((id) => !existing.has(id)), ...get().readIds].slice(
      0,
      MAX_READ_IDS,
    );
    set({ readIds: merged });
    persist(get());
  },

  toggleSourceEnabled(desk, name) {
    const current = get().disabledSources[desk];
    const nextDesk = current.includes(name)
      ? current.filter((item) => item !== name)
      : [...current, name];
    set({
      disabledSources: {
        ...get().disabledSources,
        [desk]: nextDesk,
      },
    });
    persist(get());
  },

  addCustomSource(desk, source) {
    const existing = get().customSources[desk].filter(
      (item) => item.name.toLowerCase() !== source.name.toLowerCase(),
    );
    set({
      customSources: {
        ...get().customSources,
        [desk]: [...existing, source],
      },
    });
    persist(get());
  },

  removeCustomSource(desk, name) {
    set({
      customSources: {
        ...get().customSources,
        [desk]: get().customSources[desk].filter((item) => item.name !== name),
      },
      disabledSources: {
        ...get().disabledSources,
        [desk]: get().disabledSources[desk].filter((item) => item !== name),
      },
    });
    persist(get());
  },

  getAllSources(desk) {
    return [...sources[desk], ...get().customSources[desk]];
  },

  getActiveSources(desk) {
    const disabled = new Set(get().disabledSources[desk]);
    return [...sources[desk], ...get().customSources[desk]].filter(
      (source) => Boolean(source.feed) && !disabled.has(source.name),
    );
  },

  addKeyword(keyword) {
    const clean = keyword.trim();
    if (!clean) return;
    const exists = get().watchlist.some((w) => w.toLowerCase() === clean.toLowerCase());
    if (exists) return;
    set({ watchlist: [clean, ...get().watchlist].slice(0, 30) });
    persist(get());
  },

  removeKeyword(keyword) {
    set({ watchlist: get().watchlist.filter((w) => w !== keyword) });
    persist(get());
  },

  pushSearchHistory(query) {
    const clean = query.trim();
    if (!clean) return;
    const filtered = get().searchHistory.filter((q) => q.toLowerCase() !== clean.toLowerCase());
    set({ searchHistory: [clean, ...filtered].slice(0, MAX_HISTORY) });
    persist(get());
  },

  removeSearchHistory(query) {
    set({ searchHistory: get().searchHistory.filter((q) => q !== query) });
    persist(get());
  },

  clearSearchHistory() {
    set({ searchHistory: [] });
    persist(get());
  },

  saveSearch(query, options) {
    const clean = query.trim();
    if (!clean) return;
    const id = `${clean.toLowerCase()}|${options.order}|${options.duration}|${options.days}`;
    const existing = get().savedSearches.filter((s) => s.id !== id);
    set({
      savedSearches: [{ id, query: clean, options: { ...defaultOptions, ...options } }, ...existing],
    });
    persist(get());
  },

  removeSavedSearch(id) {
    set({ savedSearches: get().savedSearches.filter((s) => s.id !== id) });
    persist(get());
  },

  setLastSearch(session) {
    set({ lastSearch: session });
    persist(get());
  },

  toggleSavedVideo(video) {
    const exists = get().savedVideos.some((v) => v.id === video.id);
    const next = exists
      ? get().savedVideos.filter((v) => v.id !== video.id)
      : [video, ...get().savedVideos];
    set({ savedVideos: next });
    persist(get());
  },

  setAnnotation(key, patch) {
    const prev = get().annotations[key] ?? {};
    const merged: ItemAnnotation = { ...prev, ...patch };
    if (!merged.tag) delete merged.tag;
    if (!merged.note?.trim()) delete merged.note;
    const next = { ...get().annotations };
    if (!merged.tag && !merged.note) {
      delete next[key];
    } else {
      next[key] = merged;
    }
    set({ annotations: next });
    persist(get());
  },

  exportBackup(savedStories) {
    const state = get();
    return JSON.stringify(
      {
        version: 1,
        exportedAt: Date.now(),
        savedStories,
        savedVideos: state.savedVideos,
        annotations: state.annotations,
        watchlist: state.watchlist,
        disabledSources: state.disabledSources,
        customSources: state.customSources,
        savedSearches: state.savedSearches,
        searchHistory: state.searchHistory,
        readIds: state.readIds,
        lastSearch: state.lastSearch,
      },
      null,
      2,
    );
  },

  async importBackup(raw) {
    const parsed = backupSchema.parse(JSON.parse(raw));
    const current = get();
    const mergeUnique = (a: string[], b: string[], limit?: number) => {
      const merged = [...new Set([...a, ...b])];
      return limit ? merged.slice(0, limit) : merged;
    };
    const videoIds = new Set(current.savedVideos.map((v) => v.id));
    const mergedVideos = [
      ...current.savedVideos,
      ...parsed.savedVideos.filter((v) => !videoIds.has(v.id)),
    ];
    const mergeCustom = (desk: Desk) => {
      const names = new Set(current.customSources[desk].map((s) => s.name.toLowerCase()));
      return [
        ...current.customSources[desk],
        ...parsed.customSources[desk].filter((s) => !names.has(s.name.toLowerCase())),
      ];
    };
    const searchIds = new Set(current.savedSearches.map((s) => s.id));
    const mergedSavedSearches = [
      ...current.savedSearches,
      ...parsed.savedSearches.filter((s) => !searchIds.has(s.id)),
    ];

    set({
      readIds: mergeUnique(parsed.readIds, current.readIds, MAX_READ_IDS),
      disabledSources: {
        space: mergeUnique(parsed.disabledSources.space, current.disabledSources.space),
        youtube: mergeUnique(parsed.disabledSources.youtube, current.disabledSources.youtube),
      },
      customSources: {
        space: mergeCustom('space'),
        youtube: mergeCustom('youtube'),
      },
      watchlist: mergeUnique(parsed.watchlist, current.watchlist, 30),
      searchHistory: mergeUnique(parsed.searchHistory, current.searchHistory, MAX_HISTORY),
      savedSearches: mergedSavedSearches,
      savedVideos: mergedVideos,
      annotations: { ...parsed.annotations, ...current.annotations },
    });
    persist(get());
    return parsed.savedStories;
  },
}));

export function getCustomTrustedHosts(): string[] {
  const { customSources } = useResearch.getState();
  const hosts: string[] = [];
  for (const list of Object.values(customSources)) {
    for (const source of list) {
      for (const entry of [source.site, source.feed]) {
        if (!entry) continue;
        try {
          hosts.push(new URL(entry).hostname.replace(/^www\./, '').toLowerCase());
        } catch {
          // Ignore malformed host
        }
      }
    }
  }
  return hosts;
}
