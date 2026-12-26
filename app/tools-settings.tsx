import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  Bookmark,
  BookOpenText,
  Check,
  Copy,
  Database,
  ExternalLink,
  FolderPlus,
  KeyRound,
  Languages,
  Plus,
  SlidersHorizontal,
  Sparkles,
  StickyNote,
  Trash2,
} from 'lucide-react-native';
import * as Clipboard from 'expo-clipboard';
import { setLocal } from '@biltme/notifications-expo';
import { Input, Label, PressableFeedback, Skeleton, Switch, TextField } from 'heroui-native';
import {
  FlatList,
  I18nManager,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Constants from 'expo-constants';
import { Image } from 'expo-image';
import { AnnotationEditor } from '@/components/scout/AnnotationEditor';
import { CosmicBackdrop } from '@/components/scout/CosmicBackdrop';
import {
  Action,
  Choices,
  displayFaText,
  Empty,
  ErrorBanner,
  hasPersianScript,
  openLink,
  prettyDate,
  SearchBar,
  ui,
  useDeskUi,
} from '@/components/scout/DeskUI';
import { AccordionCard } from '@/components/scout/library/AccordionCard';
import { DiagnosticsCard } from '@/components/scout/library/DiagnosticsCard';
import { NotesHub, type UnifiedNoteItem } from '@/components/scout/library/NotesHub';
import { NewsCard } from '@/components/scout/NewsCard';
import { ProjectPickerModal } from '@/components/scout/ProjectPickerModal';
import { VideoCard } from '@/components/scout/VideoCard';
import { VideoPlayerModal } from '@/components/scout/VideoPlayerModal';
import { goBackOrReplace } from '@/lib/navigation';
import { clearMemoryArticleCache } from '@/lib/scout/article-reader';
import { pruneCachedArticles } from '@/lib/scout/db';
import { type Story } from '@/lib/scout/feed';
import { useNews, useSaved } from '@/lib/scout/news-store';
import { getKey, useConnection, webSession } from '@/lib/scout/connection';
import {
  formatVideoBrief,
  PRODUCTION_TAGS,
  releaseQuotaReservation,
  todayKey,
  tryReserveQuota,
  useResearch,
  type ProductionTag,
  type ThemeMode,
} from '@/lib/scout/research-store';
import { suppressTabSwipe } from '@/lib/scout/scheduler';
import {
  clearSavedExcelReports,
  formatBytes,
  getProtectedIds,
  getStorageReport,
  runStorageMaintenance,
  type StorageReport,
} from '@/lib/scout/storage-manager';
import {
  clearTranslationCache,
  nativeOfflineAvailable,
  useModel,
  type TranslationMode,
} from '@/lib/scout/translation';
import { apiProblem, clearVideoCache, invalidKey, testKey, type Video } from '@/lib/scout/youtube';
import { faFont } from '@/lib/scout/theme';
import { createThemedStyles, useScoutPalette } from '@/lib/scout/use-theme';

type LibraryEntry =
  | { kind: 'story'; key: string; story: Story }
  | { kind: 'video'; key: string; video: Video };

type ToolsSubView = 'settings' | 'saved' | 'notes';
type FilterTab = 'all' | 'stories' | 'videos';
type SettingsPanelKey = 'glossary' | 'translation' | 'api' | 'reminder' | 'storage' | 'diagnostics';

const translationModes: { label: string; value: TranslationMode }[] = [
  { label: 'Auto (Offline + Online)', value: 'auto' },
  { label: 'Online', value: 'online' },
  ...(nativeOfflineAvailable ? [{ label: 'Offline only', value: 'offline' as const }] : []),
];

const libraryKeyExtractor = (entry: LibraryEntry) => entry.key;

function ListGap() {
  return <View style={{ height: 14 }} />;
}

const VALID_PANELS: readonly SettingsPanelKey[] = [
  'glossary',
  'translation',
  'api',
  'reminder',
  'storage',
  'diagnostics',
];

function parseTabParam(raw: string | string[] | undefined): ToolsSubView {
  const val = Array.isArray(raw) ? raw[0] : raw;
  if (val === 'saved' || val === 'notes' || val === 'settings') return val;
  return 'settings';
}

function parsePanelParam(raw: string | string[] | undefined): SettingsPanelKey | null {
  const val = Array.isArray(raw) ? raw[0] : raw;
  return VALID_PANELS.find((panel) => panel === val) ?? null;
}

const SavedLibraryVideoCard = memo(function SavedLibraryVideoCard({
  video,
  itemKey,
  onPlay,
  onToggleSave,
  onOpenProjectPicker,
  onCopyError,
}: {
  video: Video;
  itemKey: string;
  onPlay: (video: Video) => void;
  onToggleSave: (video: Video) => void;
  onOpenProjectPicker: (item: { kind: 'video'; itemId: string; itemTitle: string }) => void;
  onCopyError: (message: string) => void;
}) {
  const palette = useScoutPalette();
  const styles = getStyles(palette.mode);
  const notes = useResearch((s) => s.timestampNotes[video.id]);
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const handleCopyBrief = () => {
    onCopyError('');
    void Clipboard.setStringAsync(formatVideoBrief(video, notes))
      .then(() => {
        if (!mountedRef.current) return;
        setCopied(true);
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => {
          if (mountedRef.current) setCopied(false);
        }, 2000);
      })
      .catch(() => {
        if (mountedRef.current) {
          onCopyError('Could not copy brief to clipboard.');
        }
      });
  };

  return (
    <View style={styles.videoWrap}>
      <VideoCard video={video} onPlay={onPlay} saved onToggleSave={onToggleSave} />
      <View style={styles.videoMetaBox}>
        <View style={ui.wrap}>
          <Action
            title={copied ? 'Copied brief' : 'Copy brief'}
            onPress={handleCopyBrief}
            icon={
              copied ? (
                <Check size={13} color={palette.live} strokeWidth={2} />
              ) : (
                <Copy size={13} color={palette.secondary} strokeWidth={1.85} />
              )
            }
          />
          <Action
            title="Project"
            onPress={() =>
              onOpenProjectPicker({
                kind: 'video',
                itemId: video.id,
                itemTitle: video.title,
              })
            }
            icon={<FolderPlus size={13} color={palette.nebula} strokeWidth={1.85} />}
          />
        </View>
        <AnnotationEditor itemKey={itemKey} />
      </View>
    </View>
  );
});

export default function ToolsSettingsScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{
    tab?: string | string[];
    panel?: string | string[];
    projectId?: string | string[];
  }>();
  const insets = useSafeAreaInsets();
  const listRef = useRef<FlatList<LibraryEntry>>(null);
  const notesListRef = useRef<FlatList<UnifiedNoteItem> | null>(null);
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const BackIcon = I18nManager.isRTL ? ArrowRight : ArrowLeft;

  const initialTab = parseTabParam(params.tab);
  const initialPanel = parsePanelParam(params.panel);
  const initialProjectId = Array.isArray(params.projectId)
    ? (params.projectId[0] ?? '')
    : (params.projectId ?? '');

  const [subView, setSubView] = useState<ToolsSubView>(initialTab);
  const [openSetting, setOpenSetting] = useState<SettingsPanelKey | null>(initialPanel ?? 'api');
  const [projectFilter, setProjectFilter] = useState(initialProjectId);

  useFocusEffect(
    useCallback(() => {
      if (params.tab) setSubView(parseTabParam(params.tab));
      const parsedPanel = parsePanelParam(params.panel);
      if (parsedPanel) setOpenSetting(parsedPanel);
      if (typeof params.projectId === 'string') {
        setProjectFilter(params.projectId);
      } else if (Array.isArray(params.projectId) && params.projectId[0]) {
        setProjectFilter(params.projectId[0]);
      }
    }, [params.tab, params.panel, params.projectId]),
  );

  const items = useSaved((s) => s.items);
  const ready = useSaved((s) => s.ready);
  const savedError = useSaved((s) => s.error);
  const load = useSaved((s) => s.load);

  const status = useModel((s) => s.status);
  const mode = useModel((s) => s.mode);
  const problem = useModel((s) => s.problem);
  const check = useModel((s) => s.check);
  const download = useModel((s) => s.download);
  const setMode = useModel((s) => s.setMode);

  const configured = useConnection((s) => s.configured);
  const connection = useConnection((s) => s.status);
  const initialize = useConnection((s) => s.initialize);
  const mark = useConnection((s) => s.mark);
  const remove = useConnection((s) => s.remove);
  const replace = useConnection((s) => s.replace);
  const spaceAt = useNews((s) => s.space.updated);
  const youtubeAt = useNews((s) => s.youtube.updated);
  const clearFeed = useNews((s) => s.clear);

  const loadResearch = useResearch((s) => s.load);
  const savedVideos = useResearch((s) => s.savedVideos);
  const annotations = useResearch((s) => s.annotations);
  const toggleSavedVideo = useResearch((s) => s.toggleSavedVideo);
  const projects = useResearch((s) => s.projects);
  const glossary = useResearch((s) => s.glossary);
  const addGlossaryEntry = useResearch((s) => s.addGlossaryEntry);
  const removeGlossaryEntry = useResearch((s) => s.removeGlossaryEntry);
  const timestampNotes = useResearch((s) => s.timestampNotes);
  const quota = useResearch((s) => s.quota);
  const recordQuotaUsage = useResearch((s) => s.recordQuotaUsage);
  const dailyReminderEnabled = useResearch((s) => s.dailyReminderEnabled);
  const setDailyReminderEnabled = useResearch((s) => s.setDailyReminderEnabled);
  const reminderHour = useResearch((s) => s.dailyReminderHour);
  const setDailyReminderHour = useResearch((s) => s.setDailyReminderHour);
  const themeMode = useResearch((s) => s.themeMode);
  const setThemeMode = useResearch((s) => s.setThemeMode);
  const storageError = useResearch((s) => s.storageError);
  const retryPersist = useResearch((s) => s.retryPersist);

  const palette = useScoutPalette();
  const styles = getStyles(themeMode);
  const deskUi = useDeskUi();

  const [libQuery, setLibQuery] = useState('');
  const [libTab, setLibTab] = useState<FilterTab>('all');
  const [tagFilter, setTagFilter] = useState<'' | ProductionTag>('');
  const [showSavedFilters, setShowSavedFilters] = useState(false);
  const [playingVideo, setPlayingVideo] = useState<Video | null>(null);
  const [savedActionError, setSavedActionError] = useState('');
  const [projectPickerItem, setProjectPickerItem] = useState<{
    kind: 'story' | 'video';
    itemId: string;
    itemTitle: string;
  } | null>(null);

  const [glossarySource, setGlossarySource] = useState('');
  const [glossaryTarget, setGlossaryTarget] = useState('');

  const [key, setKey] = useState('');
  const [keyBusy, setKeyBusy] = useState('');
  const [keyError, setKeyError] = useState('');
  const [cacheState, setCacheState] = useState('');
  const [cacheBusy, setCacheBusy] = useState(false);
  const [clearingWorkbooks, setClearingWorkbooks] = useState(false);
  const [optimizing, setOptimizing] = useState(false);
  const [storageReport, setStorageReport] = useState<StorageReport | null>(null);
  const [resourcesError, setResourcesError] = useState('');
  const [reminderMessage, setReminderMessage] = useState('');

  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refreshStorageReport = useCallback(() => {
    void getStorageReport()
      .then((report) => {
        if (mountedRef.current) setStorageReport(report);
      })
      .catch(() => undefined);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
      void loadResearch();
      let tailTimer: ReturnType<typeof setTimeout> | null = null;
      const frame = requestAnimationFrame(() => {
        tailTimer = setTimeout(() => {
          void check();
          void initialize().catch(() => {
            if (mountedRef.current) setKeyError('Could not read the saved key.');
          });
        }, 0);
      });
      return () => {
        cancelAnimationFrame(frame);
        if (tailTimer !== null) clearTimeout(tailTimer);
      };
    }, [load, loadResearch, check, initialize]),
  );

  useEffect(() => {
    if (subView === 'settings' && openSetting === 'storage') {
      refreshStorageReport();
    }
  }, [subView, openSetting, refreshStorageReport]);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === projectFilter) ?? null,
    [projects, projectFilter],
  );

  const entries = useMemo<LibraryEntry[]>(() => {
    const q = libQuery.trim().toLowerCase();
    const result: LibraryEntry[] = [];

    if (libTab === 'all' || libTab === 'stories') {
      for (const story of items) {
        const itemKey = `story:${story.id}`;
        if (activeProject && !activeProject.storyIds.includes(story.id)) continue;
        const ann = annotations[itemKey];
        if (tagFilter && ann?.tag !== tagFilter) continue;
        if (q) {
          const hay =
            `${story.title} ${story.summary} ${story.source} ${ann?.note ?? ''} ${ann?.tag ?? ''}`.toLowerCase();
          if (!hay.includes(q)) continue;
        }
        result.push({ kind: 'story', key: itemKey, story });
      }
    }

    if (libTab === 'all' || libTab === 'videos') {
      for (const video of savedVideos) {
        const itemKey = `video:${video.id}`;
        if (activeProject && !activeProject.videoIds.includes(video.id)) continue;
        const ann = annotations[itemKey];
        if (tagFilter && ann?.tag !== tagFilter) continue;
        if (q) {
          const hay =
            `${video.title} ${video.channel} ${ann?.note ?? ''} ${ann?.tag ?? ''}`.toLowerCase();
          if (!hay.includes(q)) continue;
        }
        result.push({ kind: 'video', key: itemKey, video });
      }
    }

    return result;
  }, [items, savedVideos, annotations, libTab, tagFilter, libQuery, activeProject]);

  const doDownload = (repair = false) => {
    void download(repair).catch(() => undefined);
  };

  const handleAddGlossary = () => {
    const src = glossarySource.trim();
    const tgt = glossaryTarget.trim();
    if (!src || !tgt) return;
    addGlossaryEntry(src, tgt);
    setGlossarySource('');
    setGlossaryTarget('');
  };

  const handleOptimizeStorage = async () => {
    if (optimizing) return;
    setOptimizing(true);
    setCacheState('');
    try {
      const res = await runStorageMaintenance({ force: true });
      if (!mountedRef.current) return;
      refreshStorageReport();
      setCacheState(
        res.removedKeys > 0
          ? `Optimized database: pruned ${res.removedKeys} stale cache ${
              res.removedKeys === 1 ? 'entry' : 'entries'
            } (${formatBytes(res.freedBytes)} freed).`
          : 'Database is already clean and optimized.',
      );
    } catch {
      if (mountedRef.current) setCacheState('Could not optimize storage.');
    } finally {
      if (mountedRef.current) setOptimizing(false);
    }
  };

  const syncDailyReminder = async (enabled: boolean, hour: number) => {
    setReminderMessage('');
    if (Platform.OS === 'web') {
      setDailyReminderHour(hour);
      setDailyReminderEnabled(enabled);
      setReminderMessage(enabled ? 'Reminder saved (fires on mobile devices).' : 'Reminder off.');
      return;
    }
    try {
      if (enabled) {
        await setLocal('Daily Briefing', [
          {
            id: 'daily-briefing',
            title: 'MOHSEN SCOUT — Daily Briefing',
            body: 'Check the latest Space News, YouTube updates, and Watchlist alerts.',
            url: '/',
            when: { daily: { hour, minute: 0 } },
          },
        ]);
        if (!mountedRef.current) return;
        setDailyReminderHour(hour);
        setDailyReminderEnabled(true);
        setReminderMessage(`Daily briefing scheduled for ${String(hour).padStart(2, '0')}:00.`);
      } else {
        await setLocal('Daily Briefing', []);
        if (!mountedRef.current) return;
        setDailyReminderHour(hour);
        setDailyReminderEnabled(false);
        setReminderMessage('Daily reminder turned off.');
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setReminderMessage(
        err instanceof Error && err.message
          ? `Could not update notification schedule: ${err.message}`
          : 'Could not update notification schedule. Check notification permissions in device settings.',
      );
    }
  };

  const keyAction = async (action: 'save' | 'test' | 'remove') => {
    if (keyBusy) return;
    setKeyBusy(action);
    setKeyError('');
    try {
      if (action === 'save') {
        if (!key.trim() || /\s/.test(key.trim())) {
          setKeyError('Enter a valid API key without spaces.');
          return;
        }
        await replace(key.trim());
        if (!mountedRef.current) return;
        setKey('');
      } else if (action === 'remove') {
        await remove();
        if (!mountedRef.current) return;
        setKey('');
      } else {
        const current = await getKey();
        if (!mountedRef.current) return;
        if (!current) {
          setKeyError('Save a key first.');
          return;
        }
        const quotaDay = todayKey();
        try {
          await testKey(
            current,
            undefined,
            (units, buckets) => recordQuotaUsage(units, buckets),
            () => tryReserveQuota('details'),
            () => releaseQuotaReservation('details', 1, quotaDay),
          );
          mark('Connected');
        } catch (e) {
          if (invalidKey(e)) mark('Invalid');
          if (mountedRef.current) setKeyError(apiProblem(e));
        }
      }
    } catch {
      if (mountedRef.current) setKeyError('Could not access the saved API key. Try again.');
    } finally {
      if (mountedRef.current) setKeyBusy('');
    }
  };

  const clearCache = async () => {
    if (cacheBusy) return;
    setCacheBusy(true);
    setCacheState('');
    try {
      await Promise.all([load(), useResearch.getState().load()]);
      if (!useSaved.getState().ready || !useResearch.getState().ready) throw new Error();
      const { storyIds, videoIds } = getProtectedIds();
      await clearFeed();
      await clearTranslationCache(storyIds, videoIds);
      await pruneCachedArticles(storyIds, {
        maxUnprotected: 0,
        maxAgeMs: 0,
        aggressive: true,
      });
      clearMemoryArticleCache();
      clearVideoCache();
      if (Platform.OS !== 'web') {
        await Image.clearDiskCache();
        await Image.clearMemoryCache();
      }
      if (!mountedRef.current) return;
      refreshStorageReport();
      setCacheState('Cache cleared.');
    } catch {
      if (mountedRef.current) setCacheState('Could not clear all cached data. Try again.');
    } finally {
      if (mountedRef.current) setCacheBusy(false);
    }
  };

  const handleClearWorkbooks = async () => {
    if (clearingWorkbooks || cacheBusy || optimizing) return;
    setClearingWorkbooks(true);
    setCacheState('');
    try {
      const res = await clearSavedExcelReports();
      if (!mountedRef.current) return;
      refreshStorageReport();
      setCacheState(
        res.removed > 0
          ? `Removed ${res.removed} Excel ${
              res.removed === 1 ? 'report' : 'reports'
            } (${formatBytes(res.freedBytes)} freed).`
          : 'No saved Excel reports to remove.',
      );
    } catch {
      if (mountedRef.current) setCacheState('Could not remove saved Excel reports.');
    } finally {
      if (mountedRef.current) setClearingWorkbooks(false);
    }
  };

  const totalSaved = items.length + savedVideos.length;
  const totalNotes = useMemo(() => {
    const keys = new Set<string>();
    for (const [k, ann] of Object.entries(annotations)) {
      if (!k.startsWith('story:') && !k.startsWith('video:')) continue;
      if (ann.note?.trim() || (ann.quotes && ann.quotes.length > 0)) keys.add(k);
    }
    for (const [videoId, ts] of Object.entries(timestampNotes)) {
      if (ts && ts.length > 0) keys.add(`video:${videoId}`);
    }
    return keys.size;
  }, [annotations, timestampNotes]);
  const hasSavedAnything = totalSaved > 0;
  const isFiltered = Boolean(libQuery.trim() || libTab !== 'all' || tagFilter || projectFilter);
  const hasSecondaryFilters = Boolean(tagFilter || projectFilter);
  const isQuotaToday = quota.date === todayKey();
  const quotaToday = isQuotaToday ? quota.used : 0;
  const searchCallsToday = isQuotaToday
    ? (quota.searchCalls ?? quota.buckets?.searchRequests ?? 0)
    : 0;
  const quotaBucketsToday = isQuotaToday ? quota.buckets : undefined;

  const translationBadge =
    mode === 'online'
      ? 'Online'
      : status === 'Ready'
        ? 'Offline Ready'
        : mode === 'auto'
          ? 'Auto'
          : status;

  const bottomPad = Math.max(insets.bottom, 20) + 28;

  const toggleSetting = (panel: SettingsPanelKey) => {
    setOpenSetting((current) => (current === panel ? null : panel));
  };

  const handleBack = useCallback(() => {
    goBackOrReplace('/library');
  }, []);

  const topChrome = (
    <View style={styles.topChrome}>
      <View style={styles.titleRow}>
        <View style={styles.titleLeft}>
          <PressableFeedback
            accessibilityRole="button"
            accessibilityLabel="Back"
            hitSlop={8}
            onPress={handleBack}
            style={styles.backBtn}
          >
            <BackIcon size={16} color={palette.text} strokeWidth={2} />
          </PressableFeedback>
          <Text accessibilityRole="header" style={styles.title}>
            Tools & Settings
          </Text>
        </View>
        <Text numberOfLines={1} style={styles.headerMeta}>
          {totalSaved} saved · {totalNotes} notes
        </Text>
      </View>

      <View style={styles.segmentBar}>
        {(
          [
            { key: 'settings', label: 'Settings', count: null, Icon: SlidersHorizontal },
            { key: 'saved', label: 'Saved', count: totalSaved, Icon: Bookmark },
            { key: 'notes', label: 'Notes', count: totalNotes, Icon: StickyNote },
          ] as const
        ).map(({ key: subKey, label, count, Icon }) => {
          const active = subView === subKey;
          return (
            <PressableFeedback
              key={subKey}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => setSubView(subKey)}
              style={[styles.segmentBtn, active && styles.segmentBtnActive]}
            >
              <Icon
                size={13.5}
                color={active ? palette.accent : palette.quiet}
                strokeWidth={active ? 2.1 : 1.8}
              />
              <Text
                numberOfLines={1}
                style={[styles.segmentLabel, active && styles.segmentLabelActive]}
              >
                {label}
              </Text>
              {count !== null && count > 0 && (
                <Text
                  numberOfLines={1}
                  style={[styles.segmentCount, active && styles.segmentCountActive]}
                >
                  {count}
                </Text>
              )}
            </PressableFeedback>
          );
        })}
      </View>

      {!!storageError && (
        <View style={styles.storageAlert}>
          <Text style={styles.storageAlertText}>{storageError}</Text>
          <Action title="Retry save" onPress={() => void retryPersist()} />
        </View>
      )}
    </View>
  );

  const renderLibraryItem = useCallback(
    ({ item }: { item: LibraryEntry }) =>
      item.kind === 'story' ? (
        <NewsCard story={item.story} library />
      ) : (
        <SavedLibraryVideoCard
          video={item.video}
          itemKey={item.key}
          onPlay={setPlayingVideo}
          onToggleSave={toggleSavedVideo}
          onOpenProjectPicker={setProjectPickerItem}
          onCopyError={setSavedActionError}
        />
      ),
    [setPlayingVideo, setProjectPickerItem, setSavedActionError, toggleSavedVideo],
  );

  return (
    <View style={styles.screenRoot}>
      <CosmicBackdrop />
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
        <KeyboardAvoidingView
          style={styles.safeArea}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          {subView === 'saved' && (
            <FlatList
              ref={listRef}
              data={entries}
              keyExtractor={libraryKeyExtractor}
              renderItem={renderLibraryItem}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={[styles.list, ui.screenFrame, { paddingBottom: bottomPad }]}
              ItemSeparatorComponent={ListGap}
              removeClippedSubviews={Platform.OS === 'android'}
              initialNumToRender={4}
              maxToRenderPerBatch={5}
              updateCellsBatchingPeriod={60}
              windowSize={7}
              ListHeaderComponent={
                <View style={styles.savedHeader}>
                  {topChrome}
                  {!!savedActionError && <ErrorBanner>{savedActionError}</ErrorBanner>}
                  {hasSavedAnything && (
                    <View style={styles.savedControls}>
                      <SearchBar
                        value={libQuery}
                        onChange={setLibQuery}
                        placeholder="Search saved stories, videos & notes"
                        filters={() => {
                          setShowSavedFilters((v) => !v);
                        }}
                        expanded={showSavedFilters}
                        hasActiveFilters={hasSecondaryFilters}
                      />
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        onScrollBeginDrag={() => suppressTabSwipe(650)}
                        onScrollEndDrag={() => suppressTabSwipe(400)}
                        contentContainerStyle={styles.chipRow}
                      >
                        {(
                          [
                            { label: `All (${totalSaved})`, value: 'all' },
                            { label: `Stories (${items.length})`, value: 'stories' },
                            { label: `Videos (${savedVideos.length})`, value: 'videos' },
                          ] as const
                        ).map((opt) => {
                          const active = libTab === opt.value;
                          return (
                            <PressableFeedback
                              key={opt.value}
                              accessibilityRole="button"
                              accessibilityState={{ selected: active }}
                              hitSlop={{ top: 6, bottom: 6 }}
                              onPress={() => {
                                if (!active) {
                                  setLibTab(opt.value);
                                }
                              }}
                              style={[
                                ui.chip,
                                deskUi.chip,
                                active && [ui.chipActive, deskUi.chipActive],
                              ]}
                            >
                              <Text
                                numberOfLines={1}
                                style={[
                                  ui.chipText,
                                  deskUi.chipText,
                                  active && [ui.chipTextActive, deskUi.chipTextActive],
                                ]}
                              >
                                {opt.label}
                              </Text>
                            </PressableFeedback>
                          );
                        })}
                        {activeProject && (
                          <PressableFeedback
                            accessibilityRole="button"
                            hitSlop={{ top: 6, bottom: 6 }}
                            onPress={() => {
                              setProjectFilter('');
                            }}
                            style={[ui.chip, deskUi.chip, ui.chipActive, deskUi.chipActive]}
                          >
                            <Text
                              numberOfLines={1}
                              style={[
                                ui.chipText,
                                deskUi.chipText,
                                ui.chipTextActive,
                                deskUi.chipTextActive,
                                hasPersianScript(activeProject.name) && styles.faRtlInline,
                              ]}
                            >
                              {hasPersianScript(activeProject.name)
                                ? displayFaText(activeProject.name)
                                : activeProject.name}{' '}
                              ×
                            </Text>
                          </PressableFeedback>
                        )}
                        {!!tagFilter && (
                          <PressableFeedback
                            accessibilityRole="button"
                            hitSlop={{ top: 6, bottom: 6 }}
                            onPress={() => {
                              setTagFilter('');
                            }}
                            style={[ui.chip, deskUi.chip, ui.chipActive, deskUi.chipActive]}
                          >
                            <Text
                              numberOfLines={1}
                              style={[
                                ui.chipText,
                                deskUi.chipText,
                                ui.chipTextActive,
                                deskUi.chipTextActive,
                              ]}
                            >
                              {tagFilter} ×
                            </Text>
                          </PressableFeedback>
                        )}
                      </ScrollView>

                      {showSavedFilters && (
                        <Animated.View entering={FadeIn.duration(160)} style={styles.filterDrawer}>
                          <Choices<'' | ProductionTag>
                            label="Production tag"
                            choices={[
                              { label: 'All tags', value: '' },
                              ...PRODUCTION_TAGS.map((tag) => ({ label: tag, value: tag })),
                            ]}
                            value={tagFilter}
                            onChange={(v) => {
                              setTagFilter(v);
                            }}
                          />
                          {projects.length > 0 && (
                            <Choices
                              label="Project"
                              choices={[
                                { label: 'All projects', value: '' },
                                ...projects.map((p) => ({
                                  label: `${p.name} (${p.storyIds.length + p.videoIds.length})`,
                                  value: p.id,
                                })),
                              ]}
                              value={projectFilter}
                              onChange={(v) => {
                                setProjectFilter(v);
                              }}
                            />
                          )}
                          <View style={styles.drawerFooter}>
                            <Action
                              title="Reset"
                              onPress={() => {
                                setTagFilter('');
                                setProjectFilter('');
                              }}
                            />
                            <Action
                              title="Done"
                              primary
                              onPress={() => setShowSavedFilters(false)}
                            />
                          </View>
                        </Animated.View>
                      )}
                    </View>
                  )}
                </View>
              }
              ListEmptyComponent={
                savedError ? (
                  <Empty
                    text="Could not open saved stories."
                    action="Retry"
                    onPress={() => void load()}
                    error
                  />
                ) : !ready ? (
                  <Skeleton className="h-28 w-full rounded-3xl" />
                ) : isFiltered ? (
                  <Empty
                    text="No saved items match your filter."
                    action="Reset filters"
                    onPress={() => {
                      setLibQuery('');
                      setLibTab('all');
                      setTagFilter('');
                      setProjectFilter('');
                    }}
                  />
                ) : (
                  <Empty
                    text="Stories and YouTube videos you save will appear here."
                    action="Browse Space News"
                    onPress={() => router.navigate('/')}
                  />
                )
              }
            />
          )}

          {subView === 'notes' && (
            <NotesHub
              onPlayVideo={setPlayingVideo}
              header={topChrome}
              listRef={notesListRef}
              contentContainerStyle={[styles.list, ui.screenFrame, { paddingBottom: bottomPad }]}
            />
          )}

          {subView === 'settings' && (
            <ScrollView
              ref={scrollRef}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={[styles.list, ui.screenFrame, { paddingBottom: bottomPad }]}
            >
              {topChrome}

              <Animated.View entering={FadeIn.duration(160)} style={styles.sectionStack}>
                <AccordionCard
                  heading="Translation Glossary"
                  badge={glossary.length === 1 ? '1 term' : `${glossary.length} terms`}
                  tone="accent"
                  icon={<BookOpenText color={palette.accent} size={17} strokeWidth={1.85} />}
                  expanded={openSetting === 'glossary'}
                  onToggle={() => toggleSetting('glossary')}
                >
                  <View style={styles.glossaryForm}>
                    <TextInput
                      value={glossarySource}
                      onChangeText={setGlossarySource}
                      placeholder="English term (e.g. Exoplanet)"
                      placeholderTextColor={palette.quiet}
                      style={styles.textInput}
                    />
                    <TextInput
                      value={glossaryTarget}
                      onChangeText={setGlossaryTarget}
                      placeholder="Persian or keep English (e.g. سیاره فراخورشیدی)"
                      placeholderTextColor={palette.quiet}
                      style={styles.textInput}
                      returnKeyType="done"
                      onSubmitEditing={handleAddGlossary}
                    />
                    <View style={ui.wrap}>
                      <Action
                        title="Add term"
                        primary
                        onPress={handleAddGlossary}
                        icon={<Plus size={14} color={palette.black} strokeWidth={2} />}
                      />
                    </View>
                  </View>
                  {glossary.length > 0 && (
                    <View style={styles.listStack}>
                      {glossary.map((entry) => {
                        const isFa = hasPersianScript(entry.target);
                        return (
                          <View key={entry.id} style={styles.glossaryRow}>
                            <Text style={styles.glossarySource}>{entry.source}</Text>
                            <Text style={styles.glossaryArrow}>
                              {I18nManager.isRTL ? '←' : '→'}
                            </Text>
                            <Text style={[styles.glossaryTarget, isFa && styles.glossaryTargetFa]}>
                              {isFa ? displayFaText(entry.target) : entry.target}
                            </Text>
                            <PressableFeedback
                              accessibilityRole="button"
                              accessibilityLabel={`Remove ${entry.source}`}
                              onPress={() => removeGlossaryEntry(entry.id)}
                              hitSlop={12}
                              style={styles.glossaryDeleteBtn}
                            >
                              <Trash2 size={14} color={palette.quiet} strokeWidth={1.8} />
                            </PressableFeedback>
                          </View>
                        );
                      })}
                    </View>
                  )}
                </AccordionCard>

                <AccordionCard
                  heading="Persian Translation"
                  badge={translationBadge}
                  tone={status === 'Ready' ? 'live' : status === 'Error' ? 'amber' : 'accent'}
                  icon={<Languages color={palette.accent} size={17} strokeWidth={1.85} />}
                  expanded={openSetting === 'translation'}
                  onToggle={() => toggleSetting('translation')}
                >
                  <Choices
                    label="Translation Engine"
                    choices={translationModes}
                    value={mode}
                    onChange={(nextMode) => void setMode(nextMode)}
                  />
                  <Text style={[ui.small, deskUi.small]}>
                    {mode === 'auto'
                      ? 'Uses the on-device offline pack when installed, and automatically falls back to online neural translation with local offline caching.'
                      : mode === 'online'
                        ? 'Translates via online neural translation and saves results locally for offline reading.'
                        : 'Uses only the on-device Android ML Kit Persian language pack.'}
                  </Text>

                  {nativeOfflineAvailable && (
                    <>
                      {status === 'Error' ? (
                        <ErrorBanner tone="amber">
                          {problem || 'Could not verify the offline Persian pack.'}
                        </ErrorBanner>
                      ) : status !== 'Ready' ? (
                        <Text style={[ui.small, deskUi.small]}>
                          Offline pack status: {status}. Optional (~35 MB download via Google ML
                          Kit).
                        </Text>
                      ) : (
                        <Text style={[ui.small, deskUi.small]}>
                          On-device offline Persian pack is installed.
                        </Text>
                      )}
                      <View style={ui.wrap}>
                        {status !== 'Ready' && (
                          <Action
                            title={
                              status === 'Error' ? 'Retry offline pack' : 'Download Offline Pack'
                            }
                            busy={status === 'Downloading'}
                            disabled={status === 'Checking'}
                            onPress={() => doDownload()}
                            primary={mode === 'offline'}
                          />
                        )}
                        <Action
                          title="Check pack"
                          onPress={() => void check()}
                          disabled={status === 'Downloading' || status === 'Checking'}
                        />
                        {(status === 'Ready' || status === 'Error') && (
                          <Action title="Reinstall pack" onPress={() => doDownload(true)} />
                        )}
                      </View>
                    </>
                  )}
                </AccordionCard>

                <AccordionCard
                  heading="Data Connections"
                  badge={connection}
                  tone={
                    connection === 'Connected'
                      ? 'live'
                      : connection === 'Invalid'
                        ? 'amber'
                        : 'neutral'
                  }
                  icon={<KeyRound color={palette.accent} size={17} strokeWidth={1.85} />}
                  expanded={openSetting === 'api'}
                  onToggle={() => toggleSetting('api')}
                >
                  <Text style={[ui.small, deskUi.small]}>
                    Search Queries (default daily cap):{' '}
                    {(quotaBucketsToday?.uncertainSearchCalls ?? 0) > 0
                      ? `~${searchCallsToday.toLocaleString()}+ (${quotaBucketsToday?.uncertainSearchCalls} uncertain) / 100 calls`
                      : `${searchCallsToday.toLocaleString()} / 100 calls`}
                  </Text>
                  <Text style={[ui.small, deskUi.small]}>
                    General API units (default daily cap):{' '}
                    {(quotaBucketsToday?.uncertainGeneralRequests ?? 0) > 0
                      ? `~${quotaToday.toLocaleString()}+ (${quotaBucketsToday?.uncertainGeneralRequests} uncertain) / 10,000 units`
                      : `${quotaToday.toLocaleString()} / 10,000 units`}
                  </Text>
                  {quotaBucketsToday && (
                    <Text style={[ui.small, deskUi.small]}>
                      Requests today: {quotaBucketsToday.searchRequests} search (
                      {quotaBucketsToday.paginationRequests} paged) ·{' '}
                      {quotaBucketsToday.detailRequests} details · {quotaBucketsToday.directLookups}{' '}
                      direct · {quotaBucketsToday.keyTests} key tests
                      {(quotaBucketsToday.uncertainRequests ?? 0) > 0
                        ? ` · ${quotaBucketsToday.uncertainRequests} timed-out`
                        : ''}
                    </Text>
                  )}
                  <TextField>
                    <Label>
                      <Text style={[ui.label, deskUi.label]}>YouTube Data API Key</Text>
                    </Label>
                    <Input
                      style={styles.keyInput}
                      value={key}
                      placeholder={configured ? 'Enter a replacement key' : 'Enter your API key'}
                      placeholderTextColor={palette.quiet}
                      onChangeText={setKey}
                      secureTextEntry
                      autoCorrect={false}
                      autoCapitalize="none"
                    />
                  </TextField>
                  {webSession && (
                    <Text style={[ui.small, deskUi.small]}>
                      The browser keeps your key only until you close or reload the app.
                    </Text>
                  )}
                  {!!keyError && <ErrorBanner>{keyError}</ErrorBanner>}
                  <View style={ui.wrap}>
                    <Action
                      title={configured ? 'Replace key' : 'Save key'}
                      primary
                      onPress={() => void keyAction('save')}
                      busy={keyBusy === 'save'}
                      disabled={!key.trim() || !!keyBusy}
                    />
                    <Action
                      title="Test connection"
                      onPress={() => void keyAction('test')}
                      busy={keyBusy === 'test'}
                      disabled={!configured || !!keyBusy}
                    />
                    {configured && (
                      <Action
                        title="Remove key"
                        onPress={() => void keyAction('remove')}
                        busy={keyBusy === 'remove'}
                        disabled={!!keyBusy}
                      />
                    )}
                  </View>

                  <View style={[ui.divider, deskUi.divider, { marginVertical: 10 }]} />

                  <Text
                    style={[
                      ui.small,
                      deskUi.small,
                      {
                        fontFamily: faFont.regular,
                        writingDirection: 'rtl',
                        textAlign: 'right',
                      },
                    ]}
                  >
                    این برنامه هیچ مدل هوش مصنوعی خارجی را مستقیماً از طریق API فراخوانی نمی‌کند.
                    پژوهش و ممیزی اسکریپت با خروجی‌گرفتن بسته‌های استاندارد و Import پاسخ هر AI دلخواه
                    در بخش Prompt هر پروژه انجام می‌شود.
                  </Text>
                </AccordionCard>

                <AccordionCard
                  heading="Daily Reminder"
                  badge={
                    dailyReminderEnabled ? `${String(reminderHour).padStart(2, '0')}:00` : 'Off'
                  }
                  tone={dailyReminderEnabled ? 'live' : 'neutral'}
                  icon={<Bell color={palette.accent} size={17} strokeWidth={1.85} />}
                  expanded={openSetting === 'reminder'}
                  onToggle={() => toggleSetting('reminder')}
                >
                  <View style={styles.switchRow}>
                    <Text style={[ui.text, deskUi.text, { flex: 1 }]}>
                      Local daily space news reminder
                    </Text>
                    <Switch
                      isSelected={dailyReminderEnabled}
                      onSelectedChange={(next) => void syncDailyReminder(next, reminderHour)}
                    />
                  </View>
                  {dailyReminderEnabled && (
                    <Choices<number>
                      label="Reminder time"
                      choices={[
                        { label: '08:00', value: 8 },
                        { label: '09:00', value: 9 },
                        { label: '18:00', value: 18 },
                        { label: '21:00', value: 21 },
                      ]}
                      value={reminderHour}
                      onChange={(hour) => void syncDailyReminder(true, hour)}
                    />
                  )}
                  {!!reminderMessage && <Text style={styles.successText}>{reminderMessage}</Text>}
                </AccordionCard>

                <AccordionCard
                  heading="Database & App"
                  badge={
                    storageReport
                      ? storageReport.health === 'unavailable'
                        ? 'Unavailable'
                        : `${formatBytes(storageReport.totalBytes)} · ${
                            storageReport.health === 'healthy' ? 'Healthy' : 'Optimize'
                          }`
                      : undefined
                  }
                  tone={
                    storageReport?.health === 'heavy' || storageReport?.health === 'unavailable'
                      ? 'amber'
                      : 'live'
                  }
                  icon={<Database color={palette.accent} size={17} strokeWidth={1.85} />}
                  expanded={openSetting === 'storage'}
                  onToggle={() => toggleSetting('storage')}
                >
                  <Text style={[ui.text, deskUi.text]}>
                    Version {Constants.expoConfig?.version ?? '1.0.10'}
                  </Text>
                  <Choices<ThemeMode>
                    label="Backdrop theme"
                    choices={[
                      { label: 'Cosmic', value: 'cosmic' },
                      { label: 'Obsidian (AMOLED)', value: 'obsidian' },
                    ]}
                    value={themeMode}
                    onChange={(nextTheme) => setThemeMode(nextTheme)}
                  />
                  <Text style={[ui.small, deskUi.small]}>
                    Space News: {spaceAt ? prettyDate(spaceAt) : 'Not synced'}
                    {'\n'}YouTube News: {youtubeAt ? prettyDate(youtubeAt) : 'Not synced'}
                  </Text>
                  {storageReport?.health === 'unavailable' ? (
                    <Text style={[ui.small, deskUi.small, { color: palette.amber }]}>
                      Storage statistics unavailable:{' '}
                      {storageReport.statsError || 'Database read failed.'}
                    </Text>
                  ) : storageReport ? (
                    <View style={styles.storageGrid}>
                      <View style={styles.storageCell}>
                        <Text style={styles.storageCellLabel}>Saved & Research</Text>
                        <Text style={styles.storageCellVal}>
                          {formatBytes(storageReport.libraryBytes)}
                        </Text>
                      </View>
                      <View style={styles.storageCell}>
                        <Text style={styles.storageCellLabel}>Feed Cache</Text>
                        <Text style={styles.storageCellVal}>
                          {formatBytes(storageReport.feedBytes)}
                        </Text>
                      </View>
                      <View style={styles.storageCell}>
                        <Text style={styles.storageCellLabel}>
                          Articles ({storageReport.articleCount})
                        </Text>
                        <Text style={styles.storageCellVal}>
                          {formatBytes(storageReport.articleBytes)}
                        </Text>
                      </View>
                      <View style={styles.storageCell}>
                        <Text style={styles.storageCellLabel}>
                          Translations ({storageReport.translationCount})
                        </Text>
                        <Text style={styles.storageCellVal}>
                          {formatBytes(storageReport.translationBytes)}
                        </Text>
                      </View>
                      {(Platform.OS === 'android' || storageReport.workbookCount > 0) && (
                        <View style={styles.storageCell}>
                          <Text style={styles.storageCellLabel}>
                            Excel Reports ({storageReport.workbookCount})
                          </Text>
                          <Text style={styles.storageCellVal}>
                            {formatBytes(storageReport.workbookBytes)}
                          </Text>
                        </View>
                      )}
                    </View>
                  ) : null}
                  {storageReport?.health === 'heavy' && (
                    <Text style={[ui.small, deskUi.small, { color: palette.amber }]}>
                      Storage is heavy — export finished project briefs, clear old Excel reports, or
                      run Optimize DB.
                    </Text>
                  )}
                  <Text style={[ui.small, deskUi.small]}>
                    Automatic daily maintenance prunes stale caches while protecting saved stories,
                    notes, and project offline packs.
                  </Text>
                  {!!cacheState && (
                    <Text
                      style={
                        cacheState.startsWith('Could not')
                          ? [ui.error, deskUi.error]
                          : styles.successText
                      }
                    >
                      {cacheState}
                    </Text>
                  )}
                  {!!resourcesError && <ErrorBanner>{resourcesError}</ErrorBanner>}
                  <View style={ui.wrap}>
                    <Action
                      title="Optimize DB"
                      primary
                      onPress={() => void handleOptimizeStorage()}
                      busy={optimizing}
                      icon={<Sparkles size={14} color={palette.black} strokeWidth={1.9} />}
                    />
                    <Action
                      title="Clear cache"
                      onPress={() => void clearCache()}
                      busy={cacheBusy}
                    />
                    {storageReport && storageReport.workbookCount > 0 && (
                      <Action
                        title="Clear Excel reports"
                        onPress={() => void handleClearWorkbooks()}
                        busy={clearingWorkbooks}
                      />
                    )}
                    <Action
                      title="Creator resources"
                      icon={<ExternalLink size={14} color={palette.secondary} strokeWidth={1.8} />}
                      onPress={() => {
                        setResourcesError('');
                        void openLink('https://support.google.com/youtube/').catch(() => {
                          if (mountedRef.current)
                            setResourcesError('Could not open creator resources.');
                        });
                      }}
                    />
                  </View>
                </AccordionCard>

                <DiagnosticsCard
                  expanded={openSetting === 'diagnostics'}
                  onToggle={() =>
                    setOpenSetting((prev) => (prev === 'diagnostics' ? null : 'diagnostics'))
                  }
                />
              </Animated.View>
            </ScrollView>
          )}
        </KeyboardAvoidingView>

        <VideoPlayerModal
          video={playingVideo}
          queue={savedVideos}
          onSelect={setPlayingVideo}
          onClose={() => setPlayingVideo(null)}
          saved={playingVideo ? savedVideos.some((v) => v.id === playingVideo.id) : false}
          onToggleSave={toggleSavedVideo}
        />

        {projectPickerItem && (
          <ProjectPickerModal
            visible
            kind={projectPickerItem.kind}
            itemId={projectPickerItem.itemId}
            itemTitle={projectPickerItem.itemTitle}
            onClose={() => setProjectPickerItem(null)}
          />
        )}
      </SafeAreaView>
    </View>
  );
}

const getStyles = createThemedStyles((p) => ({
  screenRoot: {
    flex: 1,
    backgroundColor: p.bg,
  },
  safeArea: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  list: {
    paddingHorizontal: 14,
    paddingTop: 10,
  },
  topChrome: {
    gap: 12,
    marginBottom: 16,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  titleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flexShrink: 1,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: p.panel,
    borderWidth: 1,
    borderColor: p.lineStrong,
    borderTopColor: p.specular,
  },
  title: {
    color: p.text,
    fontSize: 22,
    lineHeight: 28,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  headerMeta: {
    fontSize: 12,
    fontWeight: '600',
    color: p.quiet,
    fontVariant: ['tabular-nums'],
  },
  segmentBar: {
    flexDirection: 'row',
    backgroundColor: p.panel,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: p.lineStrong,
    padding: 4,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    paddingHorizontal: 8,
    borderRadius: 10,
  },
  segmentBtnActive: {
    backgroundColor: p.accentSoft,
    borderWidth: 1,
    borderColor: p.accentBorder,
  },
  segmentLabel: {
    color: p.quiet,
    fontSize: 12.5,
    fontWeight: '600',
  },
  segmentLabelActive: {
    color: p.accent,
    fontWeight: '700',
  },
  segmentCount: {
    color: p.quiet,
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  segmentCountActive: {
    color: p.accent,
  },
  savedHeader: {
    marginBottom: 12,
  },
  savedControls: {
    gap: 10,
  },
  chipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingEnd: 8,
  },
  filterDrawer: {
    borderRadius: 18,
    backgroundColor: p.panel,
    borderWidth: 1,
    borderColor: p.lineStrong,
    padding: 13,
    gap: 10,
  },
  drawerFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
    paddingTop: 2,
  },
  videoWrap: {
    gap: 8,
  },
  videoMetaBox: {
    backgroundColor: p.panel,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: p.line,
    padding: 12,
    gap: 6,
  },
  sectionStack: {
    gap: 12,
  },
  glossaryForm: {
    gap: 8,
  },
  textInput: {
    flex: 1,
    minWidth: 0,
    flexShrink: 1,
    minHeight: 42,
    backgroundColor: p.raised,
    borderColor: p.lineStrong,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    color: p.text,
    fontSize: 13.5,
  },
  listStack: {
    gap: 8,
  },
  glossaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 11,
    backgroundColor: p.surfaceSoft,
    borderWidth: 1,
    borderColor: p.line,
  },
  glossarySource: {
    color: p.accent,
    fontSize: 12.5,
    fontWeight: '700',
  },
  glossaryArrow: {
    color: p.quiet,
    fontSize: 12,
  },
  glossaryTarget: {
    flex: 1,
    color: p.text,
    fontSize: 12.5,
    fontWeight: '600',
  },
  glossaryTargetFa: {
    writingDirection: 'rtl',
    textAlign: I18nManager.isRTL && Platform.OS === 'android' ? 'left' : 'right',
    fontFamily: faFont.regular,
    letterSpacing: 0,
  },
  glossaryDeleteBtn: {
    minWidth: 36,
    minHeight: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  faRtlInline: {
    writingDirection: 'rtl',
    fontFamily: faFont.regular,
    letterSpacing: 0,
  },
  keyInput: {
    minHeight: 44,
    backgroundColor: p.raised,
    borderColor: p.lineStrong,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    color: p.text,
  },
  successText: {
    color: p.live,
    fontSize: 12,
    fontWeight: '600',
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  storageGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  storageCell: {
    flexGrow: 1,
    flexBasis: '45%',
    padding: 10,
    borderRadius: 12,
    backgroundColor: p.raised,
    borderWidth: 1,
    borderColor: p.line,
    gap: 3,
  },
  storageCellLabel: {
    color: p.quiet,
    fontSize: 11,
    fontWeight: '600',
  },
  storageCellVal: {
    color: p.text,
    fontSize: 13.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  storageAlert: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
    backgroundColor: p.dangerSoft,
    borderWidth: 1,
    borderColor: p.dangerBorder,
  },
  storageAlertText: {
    flex: 1,
    color: p.danger,
    fontSize: 12,
    lineHeight: 17,
    fontWeight: '600',
  },
}));
