import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { z } from 'zod';
import {
  readAllResearchSectionsStrict,
  restoreLibrarySnapshot,
  setMetaValue,
  writeResearchSections,
  type ResearchSectionKey,
  type SavedStoryEntry,
} from './db';
import { recordDiagnostic } from './crash-log';
import { storySchema, type Story } from './feed';
import {
  getRestoreEpoch,
  getSavedStoreAdapter,
  isRestoreInProgress,
  registerResearchRestoreHooks,
  runExclusiveLibraryRestore,
  waitForRestoreBarrier,
} from './library-barrier';
import { recordStorageRetry, recordStorageWriteError } from './perf-metrics';
import { storagePool } from './scheduler';
import { sources, type Desk, type Source } from './sources';
import { URL } from './urls';
import { defaultOptions, type Options, type Video } from './youtube';
import {
  DEFAULT_GLOSSARY,
  PRODUCTION_TAGS,
  emptyQuotaBuckets,
  isSameSavedSearch,
  savedSearchKey,
  todayKey,
  type GlossaryEntry,
  type ItemAnnotation,
  type LastSearchSession,
  type QuotaBuckets,
  type ResearchProject,
  type ThemeMode,
  type TimestampNote,
} from './research-utils';

export {
  DAILY_YOUTUBE_QUOTA_LIMIT,
  DAILY_YOUTUBE_SEARCH_LIMIT,
  DEFAULT_GLOSSARY,
  PRODUCTION_TAGS,
  buildDailyBriefing,
  clusterStories,
  computeViewVelocity,
  extractArticleFromHtml,
  formatProjectMarkdown,
  formatStoryBrief,
  formatTimestamp,
  formatVideoBrief,
  isSameSavedSearch,
  matchingKeywords,
  normalizeCustomFeedInput,
  parseTimestampInput,
  protectGlossaryTerms,
  restoreGlossaryTerms,
  savedSearchKey,
  todayKey,
  type ClusteredStory,
  type DailyBriefing,
  type GlossaryEntry,
  type ItemAnnotation,
  type LastSearchSession,
  type ProductionTag,
  type QuotaTracker,
  type ResearchProject,
  type SavedSearch,
  type ThemeMode,
  type TimestampNote,
  type ViewVelocity,
} from './research-utils';

function mergeUniqueStrings(a: string[], b: string[], limit?: number) {
  const merged = [...new Set([...a, ...b])];
  return limit ? merged.slice(0, limit) : merged;
}

const STORAGE_KEY = 'scout:research:v1';
const MAX_HISTORY = 15;

const customSourceSchema = z.object({
  name: z.string().min(1),
  official: z.boolean(),
  site: z.string().min(1),
  feed: z.string().min(1),
  relevance: z.boolean().optional(),
});

const optionsSchema = z.object({
  order: z.enum(['relevance', 'date', 'viewCount', 'rating']),
  duration: z.enum(['any', 'short', 'medium', 'long']),
  days: z.number(),
  count: z.number(),
  definition: z.enum(['any', 'high']).optional(),
  caption: z.enum(['any', 'closedCaption']).optional(),
  eventType: z.enum(['any', 'live', 'upcoming']).optional(),
  language: z.enum(['', 'en', 'fa']).optional(),
  regionCode: z.enum(['', 'US', 'GB', 'DE', 'JP', 'IR']).optional(),
});

const videoSchema = z.object({
  id: z.string(),
  title: z.string(),
  description: z.string().default(''),
  channel: z.string(),
  date: z.string().optional(),
  image: z.string().optional(),
  duration: z.string().optional(),
  isHd: z.boolean().optional(),
  hasCaptions: z.boolean().optional(),
  liveStatus: z.enum(['live', 'upcoming']).optional(),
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
  quotes: z.array(z.string()).optional(),
  updatedAt: z.number().optional(),
});

const projectSchema = z.object({
  id: z.string(),
  name: z.string().min(1),
  description: z.string().optional(),
  storyIds: z.array(z.string()).default([]),
  videoIds: z.array(z.string()).default([]),
  createdAt: z.number(),
  updatedAt: z.number(),
});

const glossarySchema = z.object({
  id: z.string(),
  source: z.string().min(1),
  target: z.string().min(1),
});

const timestampNoteSchema = z.object({
  id: z.string(),
  seconds: z.number(),
  text: z.string(),
  createdAt: z.number(),
});

const quotaBucketsSchema = z.object({
  searchRequests: z.number().default(0),
  detailRequests: z.number().default(0),
  directLookups: z.number().default(0),
  keyTests: z.number().default(0),
  paginationRequests: z.number().default(0),
  uncertainRequests: z.number().default(0),
});

const quotaSchema = z.object({
  date: z.string(),
  used: z.number(),
  searchCalls: z.number().optional(),
  buckets: quotaBucketsSchema.optional(),
});

const persistedSchema = z.object({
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
  projects: z.array(projectSchema).default([]),
  glossary: z.array(glossarySchema).default(DEFAULT_GLOSSARY),
  timestampNotes: z.record(z.string(), z.array(timestampNoteSchema)).default({}),
  quota: quotaSchema.default({ date: todayKey(), used: 0 }),
  themeMode: z.enum(['cosmic', 'obsidian']).default('cosmic'),
  dailyReminderEnabled: z.boolean().default(false),
  dailyReminderHour: z.number().int().min(0).max(23).default(9),
  watchlistAlertsEnabled: z.boolean().default(false),
});

type Persisted = z.infer<typeof persistedSchema>;

const emptyPersisted: Persisted = {
  disabledSources: { space: [], youtube: [] },
  customSources: { space: [], youtube: [] },
  watchlist: [],
  searchHistory: [],
  savedSearches: [],
  lastSearch: null,
  savedVideos: [],
  annotations: {},
  projects: [],
  glossary: DEFAULT_GLOSSARY,
  timestampNotes: {},
  quota: { date: todayKey(), used: 0 },
  themeMode: 'cosmic',
  dailyReminderEnabled: false,
  dailyReminderHour: 9,
  watchlistAlertsEnabled: false,
};

const backupSchemaV1 = persistedSchema.extend({
  version: z.literal(1).default(1),
  exportedAt: z.number().optional(),
  savedStories: z.array(storySchema).default([]),
});

const backupSchemaV2 = persistedSchema.extend({
  version: z.literal(2),
  exportedAt: z.number().optional(),
  excluded: z.array(z.string()).optional(),
  savedStories: z.array(storySchema).default([]),
});

export type BackupErrorCode = 'invalid_json' | 'invalid_version' | 'invalid_schema' | 'storage_error';

export class BackupError extends Error {
  readonly code: BackupErrorCode;

  constructor(code: BackupErrorCode, message: string) {
    super(message);
    this.name = 'BackupError';
    this.code = code;
  }
}

export const BACKUP_EXCLUDED_FIELDS = [
  'youtubeApiKey',
  'signingSecrets',
  'feedCache',
  'articleCache',
  'translationCache',
  'offlineTranslationModel',
] as const;

export type ParsedBackup = z.infer<typeof backupSchemaV1> | z.infer<typeof backupSchemaV2>;

export function parseAndValidateBackup(raw: string): ParsedBackup {
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    throw new BackupError('invalid_json', 'Invalid backup JSON. Check the pasted text and try again.');
  }
  if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) {
    throw new BackupError('invalid_schema', 'Backup payload must be a JSON object.');
  }
  const version = 'version' in decoded ? (decoded as { version?: unknown }).version : 1;
  if (version !== undefined && version !== 1 && version !== 2) {
    const versionLabel =
      typeof version === 'number' || typeof version === 'string' ? String(version) : 'unknown';
    throw new BackupError(
      'invalid_version',
      `Unsupported backup version (${versionLabel}). Supported versions: 1, 2.`,
    );
  }
  const result =
    version === 2 ? backupSchemaV2.safeParse(decoded) : backupSchemaV1.safeParse({ ...decoded, version: 1 });
  if (!result.success) {
    throw new BackupError(
      'invalid_schema',
      'Backup data is missing required fields or contains invalid records.',
    );
  }
  return result.data;
}

type ResearchStore = Persisted & {
  ready: boolean;
  storageError: string;
  corruptSections: ResearchSectionKey[];
  failedSections: ResearchSectionKey[];
  load: () => Promise<void>;
  retryPersist: () => Promise<boolean>;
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
  createProject: (name: string, description?: string) => ResearchProject;
  deleteProject: (projectId: string) => void;
  toggleItemInProject: (projectId: string, kind: 'story' | 'video', itemId: string) => void;
  addGlossaryEntry: (source: string, target: string) => void;
  removeGlossaryEntry: (id: string) => void;
  resetGlossary: () => void;
  addTimestampNote: (videoId: string, seconds: number, text: string) => void;
  removeTimestampNote: (videoId: string, noteId: string) => void;
  recordQuotaUsage: (units: number, buckets?: Partial<QuotaBuckets>) => void;
  setThemeMode: (mode: ThemeMode) => void;
  setDailyReminderEnabled: (enabled: boolean) => void;
  setDailyReminderHour: (hour: number) => void;
  setWatchlistAlertsEnabled: (enabled: boolean) => void;
  toggleStoryQuote: (storyId: string, quote: string) => void;
  exportBackup: (savedStories: Story[]) => string;
  importBackup: (
    raw: string,
    mode?: 'merge' | 'replace',
    existingSavedStories?: Story[],
  ) => Promise<Story[]>;
};

const ALL_SECTIONS: readonly ResearchSectionKey[] = [
  'sources',
  'watchlist',
  'search',
  'saved_videos',
  'annotations',
  'projects',
  'glossary',
  'timestamp_notes',
  'settings',
];

const PERSIST_DEBOUNCE_MS = 250;
const RETRY_DELAYS_MS = [800, 2000, 5000] as const;
const CORRUPT_LEGACY_BACKUP_KEY = `${STORAGE_KEY}:corrupt_backup`;

type PreReadyMutation =
  | { section: 'sources'; op: 'toggleSourceEnabled'; desk: Desk; name: string }
  | { section: 'sources'; op: 'addCustomSource'; desk: Desk; source: Source }
  | { section: 'sources'; op: 'removeCustomSource'; desk: Desk; name: string }
  | { section: 'watchlist'; op: 'addKeyword'; keyword: string }
  | { section: 'watchlist'; op: 'removeKeyword'; keyword: string }
  | { section: 'search'; op: 'pushSearchHistory'; query: string }
  | { section: 'search'; op: 'removeSearchHistory'; query: string }
  | { section: 'search'; op: 'clearSearchHistory' }
  | { section: 'search'; op: 'saveSearch'; query: string; options: Options }
  | { section: 'search'; op: 'removeSavedSearch'; id: string }
  | { section: 'search'; op: 'setLastSearch'; session: LastSearchSession | null }
  | { section: 'saved_videos'; op: 'toggleSavedVideo'; video: Video }
  | { section: 'annotations'; op: 'setAnnotation'; key: string; patch: Partial<ItemAnnotation> }
  | { section: 'annotations'; op: 'toggleStoryQuote'; storyId: string; quote: string }
  | { section: 'projects'; op: 'createProject'; project: ResearchProject }
  | { section: 'projects'; op: 'deleteProject'; projectId: string }
  | { section: 'projects'; op: 'toggleItemInProject'; projectId: string; kind: 'story' | 'video'; itemId: string }
  | { section: 'glossary'; op: 'addGlossaryEntry'; entry: GlossaryEntry }
  | { section: 'glossary'; op: 'removeGlossaryEntry'; id: string }
  | { section: 'glossary'; op: 'resetGlossary' }
  | { section: 'timestamp_notes'; op: 'addTimestampNote'; videoId: string; note: TimestampNote }
  | { section: 'timestamp_notes'; op: 'removeTimestampNote'; videoId: string; noteId: string }
  | { section: 'settings'; op: 'recordQuotaUsage'; units: number; bucketDelta?: Partial<QuotaBuckets> }
  | { section: 'settings'; op: 'setThemeMode'; themeMode: ThemeMode }
  | { section: 'settings'; op: 'setDailyReminderEnabled'; enabled: boolean }
  | { section: 'settings'; op: 'setDailyReminderHour'; hour: number }
  | { section: 'settings'; op: 'setWatchlistAlertsEnabled'; enabled: boolean };

let loadJob: Promise<void> | undefined;
let persistQueue: Promise<void> = Promise.resolve();
let persistTimer: ReturnType<typeof setTimeout> | undefined;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let retryAttempt = 0;
let activeImportCount = 0;
const dirtySections = new Set<ResearchSectionKey>();
const sectionVersions = new Map<ResearchSectionKey, number>();
const preReadyMutationJournal: PreReadyMutation[] = [];

function recordPreReadyMutation(ready: boolean, mutation: PreReadyMutation): void {
  if (!ready) {
    preReadyMutationJournal.push(mutation);
  }
}

export function isLibraryImportActive(): boolean {
  return activeImportCount > 0;
}

const sourcesSectionSchema = z.object({
  disabledSources: persistedSchema.shape.disabledSources,
  customSources: persistedSchema.shape.customSources,
});

const searchSectionSchema = z.object({
  searchHistory: persistedSchema.shape.searchHistory,
  savedSearches: persistedSchema.shape.savedSearches,
  lastSearch: persistedSchema.shape.lastSearch,
});

const settingsSectionSchema = z.object({
  quota: persistedSchema.shape.quota,
  themeMode: persistedSchema.shape.themeMode,
  dailyReminderEnabled: persistedSchema.shape.dailyReminderEnabled,
  dailyReminderHour: persistedSchema.shape.dailyReminderHour,
  watchlistAlertsEnabled: persistedSchema.shape.watchlistAlertsEnabled,
});

function parseSectionJson(raw: string | undefined): { ok: true; value: unknown } | { ok: false } {
  if (raw === undefined) return { ok: true, value: undefined };
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch {
    return { ok: false };
  }
}

export type HydratedSectionsResult = {
  state: Persisted;
  corruptSections: ResearchSectionKey[];
  corruptPayloads: Partial<Record<ResearchSectionKey, string>>;
};

export function hydrateResearchSections(
  sections: Partial<Record<ResearchSectionKey, string>>,
): HydratedSectionsResult {
  const next: Persisted = {
    ...emptyPersisted,
    disabledSources: { space: [], youtube: [] },
    customSources: { space: [], youtube: [] },
    quota: { date: todayKey(), used: 0 },
  };
  const corruptSections: ResearchSectionKey[] = [];
  const corruptPayloads: Partial<Record<ResearchSectionKey, string>> = {};

  const markCorrupt = (section: ResearchSectionKey, raw: string | undefined) => {
    corruptSections.push(section);
    if (typeof raw === 'string') corruptPayloads[section] = raw;
  };

  if (sections.sources !== undefined) {
    const json = parseSectionJson(sections.sources);
    const parsed = json.ok ? sourcesSectionSchema.safeParse(json.value) : null;
    if (parsed?.success) {
      next.disabledSources = parsed.data.disabledSources;
      next.customSources = parsed.data.customSources;
    } else {
      markCorrupt('sources', sections.sources);
    }
  }

  if (sections.watchlist !== undefined) {
    const json = parseSectionJson(sections.watchlist);
    const parsed = json.ok ? persistedSchema.shape.watchlist.safeParse(json.value) : null;
    if (parsed?.success) next.watchlist = parsed.data;
    else markCorrupt('watchlist', sections.watchlist);
  }

  if (sections.search !== undefined) {
    const json = parseSectionJson(sections.search);
    const parsed = json.ok ? searchSectionSchema.safeParse(json.value) : null;
    if (parsed?.success) {
      next.searchHistory = parsed.data.searchHistory;
      next.savedSearches = parsed.data.savedSearches;
      next.lastSearch = parsed.data.lastSearch;
    } else {
      markCorrupt('search', sections.search);
    }
  }

  if (sections.saved_videos !== undefined) {
    const json = parseSectionJson(sections.saved_videos);
    const parsed = json.ok ? persistedSchema.shape.savedVideos.safeParse(json.value) : null;
    if (parsed?.success) next.savedVideos = parsed.data;
    else markCorrupt('saved_videos', sections.saved_videos);
  }

  if (sections.annotations !== undefined) {
    const json = parseSectionJson(sections.annotations);
    const parsed = json.ok ? persistedSchema.shape.annotations.safeParse(json.value) : null;
    if (parsed?.success) next.annotations = parsed.data;
    else markCorrupt('annotations', sections.annotations);
  }

  if (sections.projects !== undefined) {
    const json = parseSectionJson(sections.projects);
    const parsed = json.ok ? persistedSchema.shape.projects.safeParse(json.value) : null;
    if (parsed?.success) next.projects = parsed.data;
    else markCorrupt('projects', sections.projects);
  }

  if (sections.glossary !== undefined) {
    const json = parseSectionJson(sections.glossary);
    const parsed = json.ok ? persistedSchema.shape.glossary.safeParse(json.value) : null;
    if (parsed?.success) next.glossary = parsed.data;
    else markCorrupt('glossary', sections.glossary);
  }

  if (sections.timestamp_notes !== undefined) {
    const json = parseSectionJson(sections.timestamp_notes);
    const parsed = json.ok ? persistedSchema.shape.timestampNotes.safeParse(json.value) : null;
    if (parsed?.success) next.timestampNotes = parsed.data;
    else markCorrupt('timestamp_notes', sections.timestamp_notes);
  }

  if (sections.settings !== undefined) {
    const json = parseSectionJson(sections.settings);
    const parsed = json.ok ? settingsSectionSchema.safeParse(json.value) : null;
    if (parsed?.success) {
      next.quota = parsed.data.quota;
      next.themeMode = parsed.data.themeMode;
      next.dailyReminderEnabled = parsed.data.dailyReminderEnabled;
      next.dailyReminderHour = parsed.data.dailyReminderHour;
      next.watchlistAlertsEnabled = parsed.data.watchlistAlertsEnabled;
    } else {
      markCorrupt('settings', sections.settings);
    }
  }

  return { state: next, corruptSections, corruptPayloads };
}

function serializeSectionFromPersisted(state: Persisted, section: ResearchSectionKey): string {
  switch (section) {
    case 'sources':
      return JSON.stringify({
        disabledSources: state.disabledSources,
        customSources: state.customSources,
      });
    case 'watchlist':
      return JSON.stringify(state.watchlist);
    case 'search':
      return JSON.stringify({
        searchHistory: state.searchHistory,
        savedSearches: state.savedSearches,
        lastSearch: state.lastSearch,
      });
    case 'saved_videos':
      return JSON.stringify(state.savedVideos);
    case 'annotations':
      return JSON.stringify(state.annotations);
    case 'projects':
      return JSON.stringify(state.projects);
    case 'glossary':
      return JSON.stringify(state.glossary);
    case 'timestamp_notes':
      return JSON.stringify(state.timestampNotes);
    case 'settings':
      return JSON.stringify({
        quota: state.quota,
        themeMode: state.themeMode,
        dailyReminderEnabled: state.dailyReminderEnabled,
        dailyReminderHour: state.dailyReminderHour,
        watchlistAlertsEnabled: state.watchlistAlertsEnabled,
      });
    default:
      return 'null';
  }
}

function serializeAllSections(state: Persisted): Partial<Record<ResearchSectionKey, string>> {
  const out: Partial<Record<ResearchSectionKey, string>> = {};
  for (const section of ALL_SECTIONS) {
    out[section] = serializeSectionFromPersisted(state, section);
  }
  return out;
}

function dedupeById<T extends { id: string }>(items: readonly T[]): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  for (const item of items) {
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    out.push(item);
  }
  return out;
}

type CustomSource = z.infer<typeof customSourceSchema>;

function dedupeCustomSources(items: readonly CustomSource[]): CustomSource[] {
  const seen = new Set<string>();
  const out: CustomSource[] = [];
  for (const item of items) {
    const key = item.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function dedupeGlossary(items: readonly GlossaryEntry[]): GlossaryEntry[] {
  const seen = new Set<string>();
  const out: GlossaryEntry[] = [];
  for (const item of items) {
    const key = item.source.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

function mergeTimestampNotesMap(
  base: Record<string, TimestampNote[]>,
  incoming: Record<string, TimestampNote[]>,
): Record<string, TimestampNote[]> {
  const merged: Record<string, TimestampNote[]> = {};
  const allVideoIds = new Set([...Object.keys(base), ...Object.keys(incoming)]);
  for (const vid of allVideoIds) {
    const combined = dedupeById([...(base[vid] ?? []), ...(incoming[vid] ?? [])]);
    if (combined.length > 0) {
      merged[vid] = combined.sort((a, b) => a.seconds - b.seconds);
    }
  }
  return merged;
}

function replayPreReadyMutations(
  persisted: Persisted,
  journal: readonly PreReadyMutation[],
): { state: Persisted; sections: ResearchSectionKey[] } {
  const today = todayKey();
  const baseQuota = persisted.quota.date === today ? persisted.quota : { date: today, used: 0 };
  let state: Persisted = {
    ...persisted,
    disabledSources: {
      space: [...persisted.disabledSources.space],
      youtube: [...persisted.disabledSources.youtube],
    },
    customSources: {
      space: [...persisted.customSources.space],
      youtube: [...persisted.customSources.youtube],
    },
    watchlist: [...persisted.watchlist],
    searchHistory: [...persisted.searchHistory],
    savedSearches: [...persisted.savedSearches],
    savedVideos: [...persisted.savedVideos],
    annotations: { ...persisted.annotations },
    projects: [...persisted.projects],
    glossary: [...persisted.glossary],
    timestampNotes: { ...persisted.timestampNotes },
    quota: baseQuota,
  };
  const affected = new Set<ResearchSectionKey>();

  for (const m of journal) {
    affected.add(m.section);
    switch (m.op) {
      case 'toggleSourceEnabled': {
        const list = state.disabledSources[m.desk];
        const nextDesk = list.includes(m.name)
          ? list.filter((item) => item !== m.name)
          : [...list, m.name];
        state = { ...state, disabledSources: { ...state.disabledSources, [m.desk]: nextDesk } };
        break;
      }
      case 'addCustomSource': {
        const existing = state.customSources[m.desk].filter(
          (item) => item.name.toLowerCase() !== m.source.name.toLowerCase(),
        );
        const added: CustomSource = {
          name: m.source.name,
          official: m.source.official,
          site: m.source.site,
          feed: m.source.feed ?? '',
          relevance: m.source.relevance,
        };
        state = {
          ...state,
          customSources: { ...state.customSources, [m.desk]: [...existing, added] },
        };
        break;
      }
      case 'removeCustomSource': {
        state = {
          ...state,
          customSources: {
            ...state.customSources,
            [m.desk]: state.customSources[m.desk].filter((item) => item.name !== m.name),
          },
          disabledSources: {
            ...state.disabledSources,
            [m.desk]: state.disabledSources[m.desk].filter((item) => item !== m.name),
          },
        };
        break;
      }
      case 'addKeyword': {
        if (!state.watchlist.some((w) => w.toLowerCase() === m.keyword.toLowerCase())) {
          state = { ...state, watchlist: [m.keyword, ...state.watchlist].slice(0, 30) };
        }
        break;
      }
      case 'removeKeyword': {
        state = { ...state, watchlist: state.watchlist.filter((w) => w !== m.keyword) };
        break;
      }
      case 'pushSearchHistory': {
        const filtered = state.searchHistory.filter(
          (q) => q.toLowerCase() !== m.query.toLowerCase(),
        );
        state = { ...state, searchHistory: [m.query, ...filtered].slice(0, MAX_HISTORY) };
        break;
      }
      case 'removeSearchHistory': {
        state = { ...state, searchHistory: state.searchHistory.filter((q) => q !== m.query) };
        break;
      }
      case 'clearSearchHistory': {
        state = { ...state, searchHistory: [] };
        break;
      }
      case 'saveSearch': {
        const normalizedOptions = { ...defaultOptions, ...m.options };
        const id = savedSearchKey(m.query, normalizedOptions);
        const existing = state.savedSearches.filter(
          (s) => s.id !== id && !isSameSavedSearch(s, { query: m.query, options: normalizedOptions }),
        );
        state = {
          ...state,
          savedSearches: [{ id, query: m.query, options: normalizedOptions }, ...existing],
        };
        break;
      }
      case 'removeSavedSearch': {
        state = { ...state, savedSearches: state.savedSearches.filter((s) => s.id !== m.id) };
        break;
      }
      case 'setLastSearch': {
        state = { ...state, lastSearch: m.session };
        break;
      }
      case 'toggleSavedVideo': {
        const exists = state.savedVideos.some((v) => v.id === m.video.id);
        state = {
          ...state,
          savedVideos: exists
            ? state.savedVideos.filter((v) => v.id !== m.video.id)
            : [m.video, ...state.savedVideos],
        };
        break;
      }
      case 'setAnnotation': {
        const prev = state.annotations[m.key] ?? {};
        const mergedAnn: ItemAnnotation = { ...prev, ...m.patch, updatedAt: Date.now() };
        if (!mergedAnn.tag) delete mergedAnn.tag;
        if (!mergedAnn.note?.trim()) delete mergedAnn.note;
        if (!mergedAnn.quotes?.length) delete mergedAnn.quotes;
        const nextMap = { ...state.annotations };
        if (!mergedAnn.tag && !mergedAnn.note && !mergedAnn.quotes?.length) {
          delete nextMap[m.key];
        } else {
          nextMap[m.key] = mergedAnn;
        }
        state = { ...state, annotations: nextMap };
        break;
      }
      case 'toggleStoryQuote': {
        const itemKey = `story:${m.storyId}`;
        const existing = state.annotations[itemKey];
        const currentQuotes = existing?.quotes ?? [];
        const hasQuote = currentQuotes.includes(m.quote);
        const nextQuotes = hasQuote
          ? currentQuotes.filter((q) => q !== m.quote)
          : [...currentQuotes, m.quote];
        const nextAnn: ItemAnnotation = {
          tag: existing?.tag,
          note: existing?.note,
          quotes: nextQuotes.length > 0 ? nextQuotes : undefined,
          updatedAt: Date.now(),
        };
        const nextMap = { ...state.annotations };
        if (nextAnn.tag || nextAnn.note || nextAnn.quotes?.length) {
          nextMap[itemKey] = nextAnn;
        } else {
          delete nextMap[itemKey];
        }
        state = { ...state, annotations: nextMap };
        break;
      }
      case 'createProject': {
        state = {
          ...state,
          projects: [m.project, ...state.projects.filter((p) => p.id !== m.project.id)],
        };
        break;
      }
      case 'deleteProject': {
        state = { ...state, projects: state.projects.filter((p) => p.id !== m.projectId) };
        break;
      }
      case 'toggleItemInProject': {
        state = {
          ...state,
          projects: state.projects.map((p) => {
            if (p.id !== m.projectId) return p;
            const listKey = m.kind === 'story' ? 'storyIds' : 'videoIds';
            const exists = p[listKey].includes(m.itemId);
            return {
              ...p,
              [listKey]: exists ? p[listKey].filter((id) => id !== m.itemId) : [m.itemId, ...p[listKey]],
              updatedAt: Date.now(),
            };
          }),
        };
        break;
      }
      case 'addGlossaryEntry': {
        const existing = state.glossary.filter(
          (g) => g.source.toLowerCase() !== m.entry.source.toLowerCase(),
        );
        state = { ...state, glossary: [m.entry, ...existing].slice(0, 80) };
        break;
      }
      case 'removeGlossaryEntry': {
        state = { ...state, glossary: state.glossary.filter((g) => g.id !== m.id) };
        break;
      }
      case 'resetGlossary': {
        state = { ...state, glossary: DEFAULT_GLOSSARY };
        break;
      }
      case 'addTimestampNote': {
        const existing = state.timestampNotes[m.videoId] ?? [];
        const sorted = [...existing.filter((n) => n.id !== m.note.id), m.note].sort(
          (a, b) => a.seconds - b.seconds,
        );
        state = { ...state, timestampNotes: { ...state.timestampNotes, [m.videoId]: sorted } };
        break;
      }
      case 'removeTimestampNote': {
        const existing = state.timestampNotes[m.videoId] ?? [];
        const filtered = existing.filter((n) => n.id !== m.noteId);
        const nextMap = { ...state.timestampNotes };
        if (filtered.length) nextMap[m.videoId] = filtered;
        else delete nextMap[m.videoId];
        state = { ...state, timestampNotes: nextMap };
        break;
      }
      case 'recordQuotaUsage': {
        const prev = state.quota.date === today ? state.quota : { date: today, used: 0, searchCalls: 0 };
        const prevBuckets = prev.buckets ?? emptyQuotaBuckets();
        const searchDelta = m.bucketDelta?.searchRequests ?? 0;
        const nextSearchCalls = (prev.searchCalls ?? prevBuckets.searchRequests) + searchDelta;
        state = {
          ...state,
          quota: {
            date: today,
            used: prev.used + Math.max(0, Math.round(m.units)),
            searchCalls: nextSearchCalls,
            buckets: {
              searchRequests: prevBuckets.searchRequests + searchDelta,
              detailRequests: prevBuckets.detailRequests + (m.bucketDelta?.detailRequests ?? 0),
              directLookups: prevBuckets.directLookups + (m.bucketDelta?.directLookups ?? 0),
              keyTests: prevBuckets.keyTests + (m.bucketDelta?.keyTests ?? 0),
              paginationRequests:
                prevBuckets.paginationRequests + (m.bucketDelta?.paginationRequests ?? 0),
              uncertainRequests:
                (prevBuckets.uncertainRequests ?? 0) + (m.bucketDelta?.uncertainRequests ?? 0),
            },
          },
        };
        break;
      }
      case 'setThemeMode':
        state = { ...state, themeMode: m.themeMode };
        break;
      case 'setDailyReminderEnabled':
        state = { ...state, dailyReminderEnabled: m.enabled };
        break;
      case 'setDailyReminderHour':
        state = { ...state, dailyReminderHour: m.hour };
        break;
      case 'setWatchlistAlertsEnabled':
        state = { ...state, watchlistAlertsEnabled: m.enabled };
        break;
    }
  }

  return { state, sections: Array.from(affected) };
}

function flushDirtySections(getState: () => ResearchStore): Promise<boolean> {
  if (persistTimer) {
    clearTimeout(persistTimer);
    persistTimer = undefined;
  }
  if (!dirtySections.size) return Promise.resolve(true);

  const scheduledEpoch = getRestoreEpoch();
  const state = getState();
  const snapshotVersions = new Map<ResearchSectionKey, number>();
  const payload: Partial<Record<ResearchSectionKey, string>> = {};
  for (const section of dirtySections) {
    snapshotVersions.set(section, sectionVersions.get(section) ?? 0);
    payload[section] = serializeSectionFromPersisted(state, section);
  }

  let succeeded = false;
  const run = persistQueue.then(async () => {
    if (isRestoreInProgress()) {
      await waitForRestoreBarrier();
    }
    // If a backup restore started or completed after this flush was scheduled, discard the stale write.
    if (getRestoreEpoch() !== scheduledEpoch) {
      succeeded = true;
      return;
    }
    try {
      await storagePool.enqueue(() => writeResearchSections(payload), {
        priority: 'critical',
      });
      if (getRestoreEpoch() !== scheduledEpoch) {
        succeeded = true;
        return;
      }
      // Clear ONLY sections whose write succeeded and that were not re-dirtied while writing.
      for (const [section, version] of snapshotVersions.entries()) {
        if ((sectionVersions.get(section) ?? 0) === version) {
          dirtySections.delete(section);
        }
      }
      retryAttempt = 0;
      succeeded = true;
      const remainingFailed = Array.from(dirtySections);
      useResearch.setState({
        storageError: remainingFailed.length ? useResearch.getState().storageError : '',
        failedSections: remainingFailed,
      });
    } catch (err) {
      if (getRestoreEpoch() !== scheduledEpoch) {
        succeeded = true;
        return;
      }
      succeeded = false;
      recordStorageWriteError();
      const msg =
        err instanceof Error ? err.message : 'Could not save research library changes to storage.';
      const failedList = Array.from(snapshotVersions.keys());
      useResearch.setState({
        storageError: msg,
        failedSections: Array.from(new Set([...useResearch.getState().failedSections, ...failedList])),
      });
      recordDiagnostic('storage', `Research write failed (${failedList.join(', ')})`, msg);

      // Schedule bounded retry with exponential backoff while keeping dirty sections intact.
      if (retryAttempt < RETRY_DELAYS_MS.length) {
        const delay = RETRY_DELAYS_MS[retryAttempt];
        retryAttempt += 1;
        recordStorageRetry();
        if (retryTimer) clearTimeout(retryTimer);
        retryTimer = setTimeout(() => {
          retryTimer = undefined;
          if (getRestoreEpoch() !== scheduledEpoch) return;
          void flushDirtySections(getState);
        }, delay);
      }
    }
  });

  persistQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run.then(() => succeeded);
}

registerResearchRestoreHooks({
  async cancelTimersAndDrain() {
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = undefined;
    }
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = undefined;
    }
    retryAttempt = 0;
    await persistQueue;
  },
});

function persistImmediate(
  sections: readonly ResearchSectionKey[],
): Promise<boolean> {
  for (const section of sections) {
    dirtySections.add(section);
    sectionVersions.set(section, (sectionVersions.get(section) ?? 0) + 1);
  }
  return flushDirtySections(() => useResearch.getState());
}

function persist(
  state: ResearchStore,
  sections: ResearchSectionKey | readonly ResearchSectionKey[],
  immediate = false,
): void {
  const list = Array.isArray(sections) ? sections : [sections];
  for (const section of list) {
    dirtySections.add(section);
    sectionVersions.set(section, (sectionVersions.get(section) ?? 0) + 1);
  }

  if (!state.ready) {
    return;
  }
  if (immediate) {
    void flushDirtySections(() => useResearch.getState());
    return;
  }
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    void flushDirtySections(() => useResearch.getState());
  }, PERSIST_DEBOUNCE_MS);
}

export const useResearch = create<ResearchStore>((set, get) => ({
  ...emptyPersisted,
  ready: false,
  storageError: '',
  corruptSections: [],
  failedSections: [],

  retryPersist() {
    retryAttempt = 0;
    return flushDirtySections(() => get());
  },

  load() {
    if (get().ready) return Promise.resolve();
    loadJob ??= (async () => {
      try {
        let parsed: Persisted | undefined;
        let migratedFromLegacy = false;
        let corruptSections: ResearchSectionKey[] = [];

        const sectionsRes = await readAllResearchSectionsStrict();
        if (!sectionsRes.ok) {
          set({
            ready: false,
            storageError: sectionsRes.error || 'Could not read research library from storage.',
          });
          recordDiagnostic('storage', 'Research library read failed', sectionsRes.error);
          return;
        }

        const sections = sectionsRes.data;
        if (Object.keys(sections).length > 0) {
          const hydrated = hydrateResearchSections(sections);
          parsed = hydrated.state;
          corruptSections = hydrated.corruptSections;
          if (corruptSections.length > 0) {
            recordDiagnostic(
              'storage',
              `Recovered research library with ${corruptSections.length} corrupt section(s)`,
              corruptSections.join(', '),
            );
            for (const [sec, rawPayload] of Object.entries(hydrated.corruptPayloads)) {
              if (typeof rawPayload === 'string') {
                await setMetaValue(`quarantine:research:${sec}`, rawPayload).catch(() => undefined);
              }
            }
          }
        } else {
          // One-time safe migration from monolithic AsyncStorage blob to structured SQLite sections
          const json = await AsyncStorage.getItem(STORAGE_KEY);
          if (json) {
            try {
              const decoded: unknown = JSON.parse(json);
              const legacyParsed = persistedSchema.safeParse(decoded);
              if (legacyParsed.success) {
                parsed = legacyParsed.data;
                migratedFromLegacy = true;
              } else {
                // Preserve corrupt legacy blob so data is never silently discarded
                await AsyncStorage.setItem(CORRUPT_LEGACY_BACKUP_KEY, json).catch(() => undefined);
                recordDiagnostic('storage', 'Legacy research blob failed validation; preserved backup copy');
              }
            } catch {
              await AsyncStorage.setItem(CORRUPT_LEGACY_BACKUP_KEY, json).catch(() => undefined);
              recordDiagnostic('storage', 'Legacy research blob is invalid JSON; preserved backup copy');
            }
          }
        }

        if (parsed) {
          const today = todayKey();
          const quota = parsed.quota.date === today ? parsed.quota : { date: today, used: 0 };
          const journalSnapshot = preReadyMutationJournal.splice(0);
          const hadPreReadyMutations = journalSnapshot.length > 0;
          const replayed = hadPreReadyMutations
            ? replayPreReadyMutations(parsed, journalSnapshot)
            : { state: { ...parsed, quota }, sections: [] as ResearchSectionKey[] };

          set({
            ...replayed.state,
            ready: true,
            storageError: '',
            corruptSections,
          });

          if (migratedFromLegacy || hadPreReadyMutations) {
            const sectionsToWrite: readonly ResearchSectionKey[] = migratedFromLegacy
              ? ALL_SECTIONS
              : replayed.sections;
            const wrote = await persistImmediate(sectionsToWrite);
            if (migratedFromLegacy && wrote) {
              // Remove legacy AsyncStorage blob ONLY after durable write is confirmed
              await AsyncStorage.removeItem(STORAGE_KEY).catch(() => undefined);
            }
          }
        } else {
          const journalSnapshot = preReadyMutationJournal.splice(0);
          if (journalSnapshot.length > 0) {
            const replayed = replayPreReadyMutations(emptyPersisted, journalSnapshot);
            set({ ...replayed.state, ready: true, storageError: '', corruptSections: [] });
            await persistImmediate(replayed.sections);
          } else {
            set({ ready: true, storageError: '', corruptSections: [] });
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Could not load research library.';
        set({ ready: false, storageError: msg });
        recordDiagnostic('storage', 'Unexpected error loading research library', msg);
      }
    })().finally(() => {
      loadJob = undefined;
    });
    return loadJob;
  },

  toggleSourceEnabled(desk, name) {
    recordPreReadyMutation(get().ready, { section: 'sources', op: 'toggleSourceEnabled', desk, name });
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
    persist(get(), 'sources');
  },

  addCustomSource(desk, source) {
    recordPreReadyMutation(get().ready, { section: 'sources', op: 'addCustomSource', desk, source });
    const existing = get().customSources[desk].filter(
      (item) => item.name.toLowerCase() !== source.name.toLowerCase(),
    );
    set({
      customSources: {
        ...get().customSources,
        [desk]: [...existing, source],
      },
    });
    persist(get(), 'sources', true);
  },

  removeCustomSource(desk, name) {
    recordPreReadyMutation(get().ready, { section: 'sources', op: 'removeCustomSource', desk, name });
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
    persist(get(), 'sources', true);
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
    recordPreReadyMutation(get().ready, { section: 'watchlist', op: 'addKeyword', keyword: clean });
    const exists = get().watchlist.some((w) => w.toLowerCase() === clean.toLowerCase());
    if (exists) return;
    set({ watchlist: [clean, ...get().watchlist].slice(0, 30) });
    persist(get(), 'watchlist');
  },

  removeKeyword(keyword) {
    recordPreReadyMutation(get().ready, { section: 'watchlist', op: 'removeKeyword', keyword });
    set({ watchlist: get().watchlist.filter((w) => w !== keyword) });
    persist(get(), 'watchlist');
  },

  pushSearchHistory(query) {
    const clean = query.trim();
    if (!clean) return;
    recordPreReadyMutation(get().ready, { section: 'search', op: 'pushSearchHistory', query: clean });
    const filtered = get().searchHistory.filter((q) => q.toLowerCase() !== clean.toLowerCase());
    set({ searchHistory: [clean, ...filtered].slice(0, MAX_HISTORY) });
    persist(get(), 'search');
  },

  removeSearchHistory(query) {
    recordPreReadyMutation(get().ready, { section: 'search', op: 'removeSearchHistory', query });
    set({ searchHistory: get().searchHistory.filter((q) => q !== query) });
    persist(get(), 'search');
  },

  clearSearchHistory() {
    recordPreReadyMutation(get().ready, { section: 'search', op: 'clearSearchHistory' });
    set({ searchHistory: [] });
    persist(get(), 'search');
  },

  saveSearch(query, options) {
    const clean = query.trim();
    if (!clean) return;
    const normalizedOptions = { ...defaultOptions, ...options };
    recordPreReadyMutation(get().ready, {
      section: 'search',
      op: 'saveSearch',
      query: clean,
      options: normalizedOptions,
    });
    const id = savedSearchKey(clean, normalizedOptions);
    const existing = get().savedSearches.filter(
      (s) => s.id !== id && !isSameSavedSearch(s, { query: clean, options: normalizedOptions }),
    );
    set({
      savedSearches: [{ id, query: clean, options: normalizedOptions }, ...existing],
    });
    persist(get(), 'search');
  },

  removeSavedSearch(id) {
    recordPreReadyMutation(get().ready, { section: 'search', op: 'removeSavedSearch', id });
    set({ savedSearches: get().savedSearches.filter((s) => s.id !== id) });
    persist(get(), 'search');
  },

  setLastSearch(session) {
    recordPreReadyMutation(get().ready, { section: 'search', op: 'setLastSearch', session });
    set({ lastSearch: session });
    persist(get(), 'search');
  },

  toggleSavedVideo(video) {
    recordPreReadyMutation(get().ready, { section: 'saved_videos', op: 'toggleSavedVideo', video });
    const exists = get().savedVideos.some((v) => v.id === video.id);
    const next = exists
      ? get().savedVideos.filter((v) => v.id !== video.id)
      : [video, ...get().savedVideos];
    set({ savedVideos: next });
    persist(get(), 'saved_videos');
  },

  setAnnotation(key, patch) {
    recordPreReadyMutation(get().ready, { section: 'annotations', op: 'setAnnotation', key, patch });
    const prev = get().annotations[key] ?? {};
    const merged: ItemAnnotation = { ...prev, ...patch, updatedAt: Date.now() };
    if (!merged.tag) delete merged.tag;
    if (!merged.note?.trim()) delete merged.note;
    if (!merged.quotes?.length) delete merged.quotes;
    const next = { ...get().annotations };
    if (!merged.tag && !merged.note && !merged.quotes?.length) {
      delete next[key];
    } else {
      next[key] = merged;
    }
    set({ annotations: next });
    persist(get(), 'annotations');
  },

  createProject(name, description) {
    const now = Date.now();
    const project: ResearchProject = {
      id: `proj_${now}_${Math.random().toString(36).slice(2, 7)}`,
      name: name.trim(),
      description: description?.trim() || undefined,
      storyIds: [],
      videoIds: [],
      createdAt: now,
      updatedAt: now,
    };
    recordPreReadyMutation(get().ready, { section: 'projects', op: 'createProject', project });
    set({ projects: [project, ...get().projects] });
    persist(get(), 'projects', true);
    return project;
  },

  deleteProject(projectId) {
    recordPreReadyMutation(get().ready, { section: 'projects', op: 'deleteProject', projectId });
    set({ projects: get().projects.filter((p) => p.id !== projectId) });
    persist(get(), 'projects', true);
  },

  toggleItemInProject(projectId, kind, itemId) {
    recordPreReadyMutation(get().ready, {
      section: 'projects',
      op: 'toggleItemInProject',
      projectId,
      kind,
      itemId,
    });
    const next = get().projects.map((p) => {
      if (p.id !== projectId) return p;
      const listKey = kind === 'story' ? 'storyIds' : 'videoIds';
      const exists = p[listKey].includes(itemId);
      return {
        ...p,
        [listKey]: exists ? p[listKey].filter((id) => id !== itemId) : [itemId, ...p[listKey]],
        updatedAt: Date.now(),
      };
    });
    set({ projects: next });
    persist(get(), 'projects');
  },

  addGlossaryEntry(source, target) {
    const cleanSource = source.trim();
    const cleanTarget = target.trim();
    if (!cleanSource || !cleanTarget) return;
    const existing = get().glossary.filter(
      (g) => g.source.toLowerCase() !== cleanSource.toLowerCase(),
    );
    const entry: GlossaryEntry = {
      id: `gloss_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      source: cleanSource,
      target: cleanTarget,
    };
    recordPreReadyMutation(get().ready, { section: 'glossary', op: 'addGlossaryEntry', entry });
    set({ glossary: [entry, ...existing].slice(0, 80) });
    persist(get(), 'glossary');
  },

  removeGlossaryEntry(id) {
    recordPreReadyMutation(get().ready, { section: 'glossary', op: 'removeGlossaryEntry', id });
    set({ glossary: get().glossary.filter((g) => g.id !== id) });
    persist(get(), 'glossary');
  },

  resetGlossary() {
    recordPreReadyMutation(get().ready, { section: 'glossary', op: 'resetGlossary' });
    set({ glossary: DEFAULT_GLOSSARY });
    persist(get(), 'glossary');
  },

  addTimestampNote(videoId, seconds, text) {
    const clean = text.trim();
    if (!clean) return;
    const note: TimestampNote = {
      id: `ts_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      seconds: Math.max(0, Math.floor(seconds)),
      text: clean,
      createdAt: Date.now(),
    };
    recordPreReadyMutation(get().ready, {
      section: 'timestamp_notes',
      op: 'addTimestampNote',
      videoId,
      note,
    });
    const existing = get().timestampNotes[videoId] ?? [];
    const sorted = [...existing, note].sort((a, b) => a.seconds - b.seconds);
    set({
      timestampNotes: {
        ...get().timestampNotes,
        [videoId]: sorted,
      },
    });
    persist(get(), 'timestamp_notes');
  },

  removeTimestampNote(videoId, noteId) {
    recordPreReadyMutation(get().ready, {
      section: 'timestamp_notes',
      op: 'removeTimestampNote',
      videoId,
      noteId,
    });
    const existing = get().timestampNotes[videoId] ?? [];
    const filtered = existing.filter((n) => n.id !== noteId);
    const next = { ...get().timestampNotes };
    if (filtered.length) next[videoId] = filtered;
    else delete next[videoId];
    set({ timestampNotes: next });
    persist(get(), 'timestamp_notes');
  },

  recordQuotaUsage(units, bucketDelta) {
    recordPreReadyMutation(get().ready, {
      section: 'settings',
      op: 'recordQuotaUsage',
      units,
      bucketDelta,
    });
    const today = todayKey();
    const current = get().quota;
    const isSameDay = current.date === today;
    const prevBuckets = isSameDay && current.buckets ? current.buckets : emptyQuotaBuckets();
    const searchDelta = bucketDelta?.searchRequests ?? 0;
    const nextBuckets: QuotaBuckets = {
      searchRequests: prevBuckets.searchRequests + searchDelta,
      detailRequests: prevBuckets.detailRequests + (bucketDelta?.detailRequests ?? 0),
      directLookups: prevBuckets.directLookups + (bucketDelta?.directLookups ?? 0),
      keyTests: prevBuckets.keyTests + (bucketDelta?.keyTests ?? 0),
      paginationRequests: prevBuckets.paginationRequests + (bucketDelta?.paginationRequests ?? 0),
      uncertainRequests:
        (prevBuckets.uncertainRequests ?? 0) + (bucketDelta?.uncertainRequests ?? 0),
    };
    const used = (isSameDay ? current.used : 0) + Math.max(0, Math.round(units));
    const searchCalls =
      (isSameDay ? (current.searchCalls ?? prevBuckets.searchRequests) : 0) + searchDelta;
    set({ quota: { date: today, used, searchCalls, buckets: nextBuckets } });
    persist(get(), 'settings');
  },

  setThemeMode(themeMode) {
    recordPreReadyMutation(get().ready, { section: 'settings', op: 'setThemeMode', themeMode });
    set({ themeMode });
    persist(get(), 'settings');
  },

  setDailyReminderEnabled(dailyReminderEnabled) {
    recordPreReadyMutation(get().ready, {
      section: 'settings',
      op: 'setDailyReminderEnabled',
      enabled: dailyReminderEnabled,
    });
    set({ dailyReminderEnabled });
    persist(get(), 'settings');
  },

  setDailyReminderHour(hour) {
    const clamped = Math.max(0, Math.min(23, Math.trunc(hour)));
    recordPreReadyMutation(get().ready, {
      section: 'settings',
      op: 'setDailyReminderHour',
      hour: clamped,
    });
    set({ dailyReminderHour: clamped });
    persist(get(), 'settings');
  },

  setWatchlistAlertsEnabled(watchlistAlertsEnabled) {
    recordPreReadyMutation(get().ready, {
      section: 'settings',
      op: 'setWatchlistAlertsEnabled',
      enabled: watchlistAlertsEnabled,
    });
    set({ watchlistAlertsEnabled });
    persist(get(), 'settings');
  },

  toggleStoryQuote(storyId, quote) {
    const clean = quote.trim();
    if (!clean) return;
    recordPreReadyMutation(get().ready, {
      section: 'annotations',
      op: 'toggleStoryQuote',
      storyId,
      quote: clean,
    });
    const itemKey = `story:${storyId}`;
    const existing = get().annotations[itemKey];
    const currentQuotes = existing?.quotes ?? [];
    const hasQuote = currentQuotes.includes(clean);
    const nextQuotes = hasQuote
      ? currentQuotes.filter((q) => q !== clean)
      : [...currentQuotes, clean];
    const nextAnn: ItemAnnotation = {
      tag: existing?.tag,
      note: existing?.note,
      quotes: nextQuotes.length > 0 ? nextQuotes : undefined,
      updatedAt: Date.now(),
    };
    const nextMap = { ...get().annotations };
    if (nextAnn.tag || nextAnn.note || nextAnn.quotes?.length) {
      nextMap[itemKey] = nextAnn;
    } else {
      delete nextMap[itemKey];
    }
    set({ annotations: nextMap });
    persist(get(), 'annotations');
  },

  exportBackup(savedStories) {
    const state = get();
    return JSON.stringify(
      {
        version: 2,
        exportedAt: Date.now(),
        excluded: [...BACKUP_EXCLUDED_FIELDS],
        savedStories: dedupeById(savedStories),
        savedVideos: dedupeById(state.savedVideos),
        annotations: state.annotations,
        watchlist: state.watchlist,
        disabledSources: state.disabledSources,
        customSources: state.customSources,
        savedSearches: dedupeById(state.savedSearches),
        searchHistory: state.searchHistory,
        lastSearch: state.lastSearch,
        projects: dedupeById(state.projects),
        glossary: dedupeGlossary(state.glossary),
        timestampNotes: state.timestampNotes,
        themeMode: state.themeMode,
        dailyReminderEnabled: state.dailyReminderEnabled,
        dailyReminderHour: state.dailyReminderHour,
        watchlistAlertsEnabled: state.watchlistAlertsEnabled,
      },
      null,
      2,
    );
  },

  async importBackup(raw, mode = 'merge', existingSavedStories) {
    // 1. Validate complete backup payload BEFORE touching store, barrier, or DB
    const parsed = parseAndValidateBackup(raw);

    return runExclusiveLibraryRestore(async () => {
      // 2. Ensure Research store is fully hydrated and error-free before any restore
      if (!get().ready || get().storageError) {
        await get().load();
      }
      const current = get();
      if (!current.ready || current.storageError || current.failedSections.length > 0) {
        const detail =
          current.storageError || 'Research library storage could not be read cleanly.';
        recordDiagnostic('storage', 'Backup import aborted: Research store not ready', detail);
        throw new BackupError(
          'storage_error',
          `Cannot import backup while Research storage is unreadable: ${detail}`,
        );
      }

      // 3. Ensure Saved Stories store is fully hydrated and error-free
      const savedAdapter = getSavedStoreAdapter();
      let preImportSavedStories: Story[];
      if (savedAdapter) {
        const savedBefore = savedAdapter.getState();
        if (!savedBefore.ready || savedBefore.error) {
          await savedAdapter.load();
        }
        const savedAfter = savedAdapter.getState();
        if (!savedAfter.ready || savedAfter.error) {
          const detail = savedAfter.error || 'Saved stories storage could not be read cleanly.';
          recordDiagnostic('storage', 'Backup import aborted: Saved stories store not ready', detail);
          throw new BackupError(
            'storage_error',
            `Cannot import backup while Saved Stories storage is unreadable: ${detail}`,
          );
        }
        // Prefer live post-drain Saved Stories state for merge mode so no queued toggles are lost.
        preImportSavedStories =
          existingSavedStories !== undefined && existingSavedStories.length > 0
            ? dedupeById([...savedAfter.items, ...existingSavedStories])
            : savedAfter.items;
      } else {
        preImportSavedStories = existingSavedStories ?? [];
      }

      let nextPersisted: Persisted;
      let nextStories: Story[];

      if (mode === 'replace') {
        nextPersisted = {
          disabledSources: {
            space: mergeUniqueStrings(parsed.disabledSources.space, []),
            youtube: mergeUniqueStrings(parsed.disabledSources.youtube, []),
          },
          customSources: {
            space: dedupeCustomSources(parsed.customSources.space),
            youtube: dedupeCustomSources(parsed.customSources.youtube),
          },
          watchlist: mergeUniqueStrings(parsed.watchlist, [], 30),
          searchHistory: mergeUniqueStrings(parsed.searchHistory, [], MAX_HISTORY),
          savedSearches: dedupeById(parsed.savedSearches),
          lastSearch: parsed.lastSearch,
          savedVideos: dedupeById(parsed.savedVideos),
          annotations: parsed.annotations,
          projects: dedupeById(parsed.projects),
          glossary: parsed.glossary.length ? dedupeGlossary(parsed.glossary) : DEFAULT_GLOSSARY,
          timestampNotes: mergeTimestampNotesMap({}, parsed.timestampNotes),
          quota: current.quota,
          themeMode: parsed.themeMode,
          dailyReminderEnabled: parsed.dailyReminderEnabled,
          dailyReminderHour: parsed.dailyReminderHour,
          watchlistAlertsEnabled: parsed.watchlistAlertsEnabled,
        };
        nextStories = dedupeById(parsed.savedStories);
      } else {
        const mergedLastSearch =
          current.lastSearch && parsed.lastSearch
            ? current.lastSearch.savedAt >= parsed.lastSearch.savedAt
              ? current.lastSearch
              : parsed.lastSearch
            : (current.lastSearch ?? parsed.lastSearch);

        nextPersisted = {
          disabledSources: {
            space: mergeUniqueStrings(current.disabledSources.space, parsed.disabledSources.space),
            youtube: mergeUniqueStrings(current.disabledSources.youtube, parsed.disabledSources.youtube),
          },
          customSources: {
            space: dedupeCustomSources([...current.customSources.space, ...parsed.customSources.space]),
            youtube: dedupeCustomSources([
              ...current.customSources.youtube,
              ...parsed.customSources.youtube,
            ]),
          },
          watchlist: mergeUniqueStrings(current.watchlist, parsed.watchlist, 30),
          searchHistory: mergeUniqueStrings(current.searchHistory, parsed.searchHistory, MAX_HISTORY),
          savedSearches: dedupeById([...current.savedSearches, ...parsed.savedSearches]),
          lastSearch: mergedLastSearch,
          savedVideos: dedupeById([...current.savedVideos, ...parsed.savedVideos]),
          annotations: { ...parsed.annotations, ...current.annotations },
          projects: dedupeById([...current.projects, ...parsed.projects]),
          glossary: dedupeGlossary([...current.glossary, ...parsed.glossary]).slice(0, 80),
          timestampNotes: mergeTimestampNotesMap(current.timestampNotes, parsed.timestampNotes),
          quota: current.quota,
          themeMode: current.themeMode,
          dailyReminderEnabled: current.dailyReminderEnabled || parsed.dailyReminderEnabled,
          dailyReminderHour: current.dailyReminderEnabled
            ? current.dailyReminderHour
            : parsed.dailyReminderHour,
          watchlistAlertsEnabled: current.watchlistAlertsEnabled || parsed.watchlistAlertsEnabled,
        };
        nextStories = dedupeById([...preImportSavedStories, ...parsed.savedStories]);
      }

      const baseTime = Date.now();
      const savedStoryEntries: SavedStoryEntry[] = nextStories.map((story, idx) => ({
        id: story.id,
        storyJson: JSON.stringify(story),
        savedAt: baseTime - idx,
      }));

      // 4. Persist BOTH Research sections and Saved Stories atomically BEFORE mutating state
      activeImportCount += 1;
      try {
        await storagePool.enqueue(
          () =>
            restoreLibrarySnapshot({
              researchSections: serializeAllSections(nextPersisted),
              savedStories: savedStoryEntries,
            }),
          { priority: 'critical' },
        );
      } catch (err) {
        recordStorageWriteError();
        const msg = err instanceof Error ? err.message : 'Database write failed during backup restore.';
        recordDiagnostic('storage', 'Atomic backup restore failed', msg);
        throw new BackupError('storage_error', `Could not save restored backup to storage: ${msg}`);
      } finally {
        activeImportCount = Math.max(0, activeImportCount - 1);
      }

      // 5. Commit BOTH Zustand stores only after durable atomic persistence succeeded,
      //    while still holding the exclusive restore barrier.
      if (persistTimer) {
        clearTimeout(persistTimer);
        persistTimer = undefined;
      }
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = undefined;
      }
      retryAttempt = 0;
      dirtySections.clear();
      preReadyMutationJournal.length = 0;
      set({
        ...nextPersisted,
        ready: true,
        storageError: '',
        failedSections: [],
      });
      savedAdapter?.syncFromRestored(nextStories);
      return nextStories;
    });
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
