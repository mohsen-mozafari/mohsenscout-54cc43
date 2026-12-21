import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { useFocusEffect, useNavigation, useRouter } from 'expo-router';
import {
  Bell,
  Bookmark,
  BookOpenText,
  Check,
  Copy,
  Database,
  ExternalLink,
  FolderKanban,
  FolderPlus,
  HardDriveDownload,
  KeyRound,
  Languages,
  Plus,
  Share2,
  SlidersHorizontal,
  Sparkles,
  StickyNote,
  Trash2,
  X,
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
  Share,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import Constants from 'expo-constants';
import { Image } from 'expo-image';
import { AnnotationEditor } from '@/components/scout/AnnotationEditor';
import { subscribeActiveTabPress } from '@/lib/navigation';
import { suppressTabSwipe } from '@/lib/scout/scheduler';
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
import { ProjectPromptModal } from '@/components/scout/ProjectPromptModal';
import { VideoCard } from '@/components/scout/VideoCard';
import { VideoPlayerModal } from '@/components/scout/VideoPlayerModal';
import { clearMemoryArticleCache } from '@/lib/scout/article-reader';
import { pruneCachedArticles } from '@/lib/scout/db';
import { type Story } from '@/lib/scout/feed';
import { useNews, useSaved } from '@/lib/scout/news-store';
import { getKey, useConnection, webSession } from '@/lib/scout/connection';
import {
  formatProjectMarkdown,
  formatVideoBrief,
  PRODUCTION_TAGS,
  releaseQuotaReservation,
  todayKey,
  tryReserveQuota,
  useResearch,
  type ProductionTag,
  type ThemeMode,
} from '@/lib/scout/research-store';
import {
  clearSavedExcelReports,
  downloadProjectOfflinePack,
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

type SectionView = 'projects' | 'settings';
type SecondaryToolView = 'settings' | 'saved' | 'notes';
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

export default function Library() {
  const router = useRouter();
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const listRef = useRef<FlatList<LibraryEntry>>(null);
  const notesListRef = useRef<FlatList<UnifiedNoteItem> | null>(null);
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);

  const [section, setSection] = useState<SectionView>('projects');
  const [secondaryView, setSecondaryView] = useState<SecondaryToolView>('settings');
  const [openSetting, setOpenSetting] = useState<SettingsPanelKey | null>('api');

  useEffect(() => {
    return subscribeActiveTabPress(navigation, () => {
      listRef.current?.scrollToOffset({ offset: 0, animated: true });
      notesListRef.current?.scrollToOffset({ offset: 0, animated: true });
      scrollRef.current?.scrollTo({ y: 0, animated: true });
    });
  }, [navigation]);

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

  const spaceItems = useNews((s) => s.space.items);
  const youtubeItems = useNews((s) => s.youtube.items);
  const loadResearch = useResearch((s) => s.load);
  const savedVideos = useResearch((s) => s.savedVideos);
  const annotations = useResearch((s) => s.annotations);
  const toggleSavedVideo = useResearch((s) => s.toggleSavedVideo);
  const projects = useResearch((s) => s.projects);
  const createProject = useResearch((s) => s.createProject);
  const deleteProject = useResearch((s) => s.deleteProject);
  const glossary = useResearch((s) => s.glossary);
  const addGlossaryEntry = useResearch((s) => s.addGlossaryEntry);
  const removeGlossaryEntry = useResearch((s) => s.removeGlossaryEntry);
  const lastSearchSession = useResearch((s) => s.lastSearch);
  const lastRadarSearch = useResearch((s) => s.lastRadarSearch);
  const lastPythonScout = useResearch((s) => s.lastPythonScout);
  const lastChannelAnalysis = useResearch((s) => s.lastChannelAnalysis);
  const timestampNotes = useResearch((s) => s.timestampNotes);
  const quota = useResearch((s) => s.quota);
  const recordQuotaUsage = useResearch((s) => s.recordQuotaUsage);
  const dailyReminderEnabled = useResearch((s) => s.dailyReminderEnabled);
  const setDailyReminderEnabled = useResearch((s) => s.setDailyReminderEnabled);
  const reminderHour = useResearch((s) => s.dailyReminderHour);
  const setDailyReminderHour = useResearch((s) => s.setDailyReminderHour);
  const themeMode = useResearch((s) => s.themeMode);
  const palette = useScoutPalette();
  const styles = getStyles(themeMode);
  const deskUi = useDeskUi();
  const setThemeMode = useResearch((s) => s.setThemeMode);
  const storageError = useResearch((s) => s.storageError);
  const retryPersist = useResearch((s) => s.retryPersist);
  const packAbortRef = useRef<AbortController | null>(null);

  const [libQuery, setLibQuery] = useState('');
  const [libTab, setLibTab] = useState<FilterTab>('all');
  const [tagFilter, setTagFilter] = useState<'' | ProductionTag>('');
  const [projectFilter, setProjectFilter] = useState('');
  const [showSavedFilters, setShowSavedFilters] = useState(false);
  const [playingVideo, setPlayingVideo] = useState<Video | null>(null);
  const [savedActionError, setSavedActionError] = useState('');
  const [projectPickerItem, setProjectPickerItem] = useState<{
    kind: 'story' | 'video';
    itemId: string;
    itemTitle: string;
  } | null>(null);

  const [newProjectTitle, setNewProjectTitle] = useState('');
  const [newProjectBrief, setNewProjectBrief] = useState('');
  const [confirmDeleteProjectId, setConfirmDeleteProjectId] = useState('');
  const [copiedProjectId, setCopiedProjectId] = useState('');
  const [promptProjectId, setPromptProjectId] = useState<string | null>(null);
  const [packingProjectId, setPackingProjectId] = useState('');
  const [packProgress, setPackProgress] = useState('');
  const [packError, setPackError] = useState('');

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
  const copiedProjectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      packAbortRef.current?.abort();
      packAbortRef.current = null;
      if (copiedProjectTimerRef.current) clearTimeout(copiedProjectTimerRef.current);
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

  // Load storage stats lazily only when the user actually opens the Storage settings accordion.
  useEffect(() => {
    if (section === 'settings' && secondaryView === 'settings' && openSetting === 'storage') {
      refreshStorageReport();
    }
  }, [section, secondaryView, openSetting, refreshStorageReport]);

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

  const handleCreateProject = (openPromptAfter = false) => {
    const clean = newProjectTitle.trim();
    if (!clean) return;
    const created = createProject(clean, newProjectBrief.trim() || undefined);
    setNewProjectTitle('');
    setNewProjectBrief('');
    if (openPromptAfter) {
      setPromptProjectId(created.id);
    }
  };

  const handleExportProject = async (projectId: string, share = false) => {
    const project = projects.find((p) => p.id === projectId);
    if (!project) return;
    const projectStories = items.filter((s) => project.storyIds.includes(s.id));
    const projectVideos = savedVideos.filter((v) => project.videoIds.includes(v.id));
    const md = formatProjectMarkdown({
      project,
      stories: projectStories,
      videos: projectVideos,
      annotations,
      timestampNotes,
      glossary,
    });
    setPackError('');
    try {
      await Clipboard.setStringAsync(md);
      if (share && Platform.OS !== 'web') {
        await Share.share({ message: md, title: project.name }).catch(() => undefined);
      }
      if (!mountedRef.current) return;
      setCopiedProjectId(projectId);
      if (copiedProjectTimerRef.current) clearTimeout(copiedProjectTimerRef.current);
      copiedProjectTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setCopiedProjectId('');
      }, 2200);
    } catch {
      if (mountedRef.current) setPackError('Could not copy project Markdown to clipboard.');
    }
  };

  const handleAddGlossary = () => {
    const src = glossarySource.trim();
    const tgt = glossaryTarget.trim();
    if (!src || !tgt) return;
    addGlossaryEntry(src, tgt);
    setGlossarySource('');
    setGlossaryTarget('');
  };

  const handleCancelPack = () => {
    packAbortRef.current?.abort();
    packAbortRef.current = null;
  };

  const handlePackProject = async (projectId: string) => {
    if (packingProjectId) return;
    const project = projects.find((p) => p.id === projectId);
    if (!project) return;
    setPackError('');
    setPackProgress('');
    const projectStories = items.filter((s) => project.storyIds.includes(s.id));
    if (!projectStories.length) {
      setPackError('Link at least one story to download an offline pack.');
      return;
    }
    const controller = new AbortController();
    packAbortRef.current = controller;
    setPackingProjectId(projectId);
    setPackProgress(`Packing 0/${projectStories.length}...`);
    try {
      const result = await downloadProjectOfflinePack(
        projectStories,
        (progress) => {
          if (mountedRef.current) {
            setPackProgress(`Packing ${progress.done}/${progress.total}...`);
          }
        },
        controller.signal,
      );
      if (!mountedRef.current) return;
      if (result.cancelled) {
        setPackProgress('Offline pack download cancelled.');
        refreshStorageReport();
        return;
      }
      const ok = result.total - result.failed;
      const transNote =
        result.failedTranslations > 0
          ? ` (${result.failedTranslations} ${
              result.failedTranslations === 1 ? 'translation' : 'translations'
            } skipped)`
          : '';
      setPackProgress(
        `Offline pack ready: ${ok}/${result.total} articles cached offline${transNote}.`,
      );
      refreshStorageReport();
    } catch {
      if (mountedRef.current) {
        setPackProgress('');
        setPackError('Could not finish downloading the offline pack.');
      }
    } finally {
      if (packAbortRef.current === controller) packAbortRef.current = null;
      if (mountedRef.current) setPackingProjectId('');
    }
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

  const bottomPad = Math.max(insets.bottom, 16) + 92;
  const secondaryCount = totalSaved + totalNotes;
  const radarCount = lastRadarSearch?.items.length ?? 0;
  const pythonCount = lastPythonScout?.response.ok ? lastPythonScout.response.rows.length : 0;
  const channelCount = lastChannelAnalysis?.dataset.videos.length ?? 0;
  const searchCount = lastSearchSession?.items.length ?? 0;

  const switchSection = (next: SectionView) => {
    if (next === section) return;
    setSection(next);
  };

  const toggleSetting = (panel: SettingsPanelKey) => {
    setOpenSetting((current) => (current === panel ? null : panel));
  };

  const secondarySwitcher =
    section === 'settings' ? (
      <View style={styles.secondaryBar}>
        {(
          [
            { key: 'settings', label: 'Settings', count: null, Icon: SlidersHorizontal },
            { key: 'saved', label: 'Saved', count: totalSaved, Icon: Bookmark },
            { key: 'notes', label: 'Notes', count: totalNotes, Icon: StickyNote },
          ] as const
        ).map(({ key: subKey, label, count, Icon }) => {
          const active = secondaryView === subKey;
          return (
            <PressableFeedback
              key={subKey}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => setSecondaryView(subKey)}
              style={[styles.secondaryBtn, active && styles.secondaryBtnActive]}
            >
              <Icon
                size={13}
                color={active ? palette.accent : palette.quiet}
                strokeWidth={active ? 2.1 : 1.8}
              />
              <Text
                numberOfLines={1}
                style={[styles.secondaryLabel, active && styles.secondaryLabelActive]}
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
    ) : null;

  const topChrome = (
    <View style={styles.topChrome}>
      <View style={styles.titleRow}>
        <Text accessibilityRole="header" style={styles.title}>
          Projects
        </Text>
        <View style={styles.summaryPill}>
          <Text numberOfLines={1} style={styles.summaryPillText}>
            {projects.length === 1 ? '1 project' : `${projects.length} projects`} · {totalSaved}{' '}
            saved
          </Text>
        </View>
      </View>

      {/* Focused 2-Way Switcher: Projects vs Tools & Settings */}
      <View style={styles.segmentBar}>
        {(
          [
            {
              key: 'projects',
              label: 'Projects & Brain',
              count: projects.length,
              Icon: FolderKanban,
            },
            {
              key: 'settings',
              label: 'Tools & Settings',
              count: secondaryCount > 0 ? secondaryCount : null,
              Icon: SlidersHorizontal,
            },
          ] as const
        ).map(({ key: segKey, label, count, Icon }) => {
          const active = section === segKey;
          return (
            <PressableFeedback
              key={segKey}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              onPress={() => switchSection(segKey)}
              style={[styles.segmentBtn, active && styles.segmentBtnActive]}
            >
              <Icon
                size={14}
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
      {secondarySwitcher}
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
    <View style={styles.screen}>
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
        <KeyboardAvoidingView
          style={styles.safeArea}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          {section === 'settings' && secondaryView === 'saved' && (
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

          {section === 'settings' && secondaryView === 'notes' && (
            <NotesHub
              onPlayVideo={setPlayingVideo}
              header={topChrome}
              listRef={notesListRef}
              contentContainerStyle={[styles.list, ui.screenFrame, { paddingBottom: bottomPad }]}
            />
          )}

          {section === 'projects' && (
            <ScrollView
              ref={scrollRef}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={[styles.list, ui.screenFrame, { paddingBottom: bottomPad }]}
            >
              {topChrome}

              <Animated.View entering={FadeIn.duration(160)} style={styles.sectionStack}>
                {/* App Prompt Brain Live Signal Strip */}
                <View style={styles.brainCard}>
                  <View style={styles.cardHeader}>
                    <View style={styles.heading}>
                      <Sparkles color={palette.nebula} size={16} strokeWidth={2} />
                      <Text accessibilityRole="header" style={styles.cardTitle}>
                        Prompt Engine Brain
                      </Text>
                    </View>
                    <View style={styles.statusPill}>
                      <Text style={styles.statusText}>0 AI API</Text>
                    </View>
                  </View>
                  <Text style={[styles.brainSub, styles.glossaryTargetFa]}>
                    {displayFaText(
                      'همه موتورهای برنامه به موتور پرامپت‌نویسی وصل هستند؛ هر پروژه مستقیماً از اخبار، رادار، پایتون اسکواد، تحلیل کانال و سرچ یوتیوب تغذیه می‌شود.',
                    )}
                  </Text>
                  <View style={styles.brainGrid}>
                    {(
                      [
                        { key: 'space', label: 'Space', count: spaceItems.length, href: '/' },
                        {
                          key: 'yt-news',
                          label: 'YT News',
                          count: youtubeItems.length,
                          href: '/youtube-news',
                        },
                        {
                          key: 'radar',
                          label: 'Radar',
                          count: radarCount,
                          href: '/opportunity-radar',
                        },
                        {
                          key: 'python',
                          label: 'Python',
                          count: pythonCount,
                          href: '/opportunity-radar',
                        },
                        {
                          key: 'channel',
                          label: 'Channel',
                          count: channelCount,
                          href: '/opportunity-radar',
                        },
                        {
                          key: 'search',
                          label: 'Search',
                          count: searchCount,
                          href: '/youtube-search',
                        },
                      ] as const
                    ).map((eng) => {
                      const loaded = eng.count > 0;
                      return (
                        <PressableFeedback
                          key={eng.label}
                          accessibilityRole="button"
                          accessibilityLabel={`Open ${eng.label} (${eng.count} items)`}
                          onPress={() => router.navigate(eng.href)}
                          style={[styles.brainChip, loaded && styles.brainChipActive]}
                        >
                          <Text
                            numberOfLines={1}
                            style={[styles.brainChipText, loaded && styles.brainChipTextActive]}
                          >
                            {eng.label}: {eng.count}
                          </Text>
                        </PressableFeedback>
                      );
                    })}
                  </View>
                </View>

                {/* Research Projects */}
                <View style={styles.card}>
                  <View style={styles.cardHeader}>
                    <View style={styles.heading}>
                      <FolderPlus color={palette.accent} size={17} strokeWidth={1.85} />
                      <Text accessibilityRole="header" style={styles.cardTitle}>
                        Research Projects
                      </Text>
                    </View>
                    <View style={styles.statusPillNeutral}>
                      <Text style={styles.statusTextNeutral}>{projects.length}</Text>
                    </View>
                  </View>

                  <View style={styles.glossaryForm}>
                    <TextInput
                      value={newProjectTitle}
                      onChangeText={setNewProjectTitle}
                      placeholder="New project (e.g. JWST Deep Dive)"
                      placeholderTextColor={palette.quiet}
                      style={[
                        styles.fullTextInput,
                        hasPersianScript(newProjectTitle) && styles.glossaryTargetFa,
                      ]}
                      returnKeyType="next"
                      onSubmitEditing={() => handleCreateProject(false)}
                    />
                    <TextInput
                      value={newProjectBrief}
                      onChangeText={setNewProjectBrief}
                      placeholder="Optional brief or angle (e.g. compare mass & unanswered mystery)"
                      placeholderTextColor={palette.quiet}
                      style={[
                        styles.fullTextInput,
                        hasPersianScript(newProjectBrief) && styles.glossaryTargetFa,
                      ]}
                      returnKeyType="done"
                      onSubmitEditing={() => handleCreateProject(true)}
                    />
                    <View style={styles.createActionsRow}>
                      <Action
                        title="Create"
                        onPress={() => handleCreateProject(false)}
                        icon={<Plus size={14} color={palette.secondary} strokeWidth={2} />}
                      />
                      <Action
                        title="Create + Prompt"
                        primary
                        onPress={() => handleCreateProject(true)}
                        icon={<Sparkles size={13} color={palette.black} strokeWidth={2} />}
                      />
                    </View>
                  </View>

                  {projects.length > 0 ? (
                    <View style={styles.listStack}>
                      {projects.map((project) => {
                        const count = project.storyIds.length + project.videoIds.length;
                        const briefFa = project.description
                          ? hasPersianScript(project.description)
                          : false;
                        return (
                          <View key={project.id} style={styles.projectRow}>
                            <PressableFeedback
                              accessibilityRole="button"
                              accessibilityLabel={`View ${project.name} saved items`}
                              onPress={() => {
                                setProjectFilter(project.id);
                                setSecondaryView('saved');
                                setSection('settings');
                              }}
                              style={{ flex: 1, minWidth: 160, gap: 2 }}
                            >
                              <Text
                                style={[
                                  styles.projectTitle,
                                  hasPersianScript(project.name) && styles.glossaryTargetFa,
                                ]}
                              >
                                {hasPersianScript(project.name)
                                  ? displayFaText(project.name)
                                  : project.name}
                              </Text>
                              {!!project.description?.trim() && (
                                <Text
                                  numberOfLines={2}
                                  style={[
                                    ui.small,
                                    deskUi.small,
                                    briefFa && styles.glossaryTargetFa,
                                  ]}
                                >
                                  {briefFa
                                    ? displayFaText(project.description.trim())
                                    : project.description.trim()}
                                </Text>
                              )}
                              <Text style={[ui.small, deskUi.small]}>
                                {count === 1 ? '1 linked item' : `${count} linked items`} · Tap to
                                view saved
                              </Text>
                            </PressableFeedback>
                            <View style={styles.rowActions}>
                              <Action
                                title="Prompt"
                                primary
                                onPress={() => setPromptProjectId(project.id)}
                                icon={<Sparkles size={13} color={palette.black} strokeWidth={2} />}
                              />
                              <Action
                                title={copiedProjectId === project.id ? 'Copied' : 'MD'}
                                onPress={() => void handleExportProject(project.id, false)}
                                icon={
                                  copiedProjectId === project.id ? (
                                    <Check size={13} color={palette.live} strokeWidth={2} />
                                  ) : (
                                    <Copy size={13} color={palette.secondary} strokeWidth={1.8} />
                                  )
                                }
                              />
                              {project.storyIds.length > 0 &&
                                (packingProjectId === project.id ? (
                                  <PressableFeedback
                                    accessibilityRole="button"
                                    accessibilityLabel={`Cancel offline pack download for ${project.name}`}
                                    hitSlop={7}
                                    onPress={handleCancelPack}
                                    style={[
                                      styles.iconBtn,
                                      {
                                        backgroundColor: palette.dangerSoft,
                                        borderColor: palette.dangerBorder,
                                      },
                                    ]}
                                  >
                                    <X size={14} color={palette.danger} strokeWidth={2} />
                                  </PressableFeedback>
                                ) : (
                                  <PressableFeedback
                                    accessibilityRole="button"
                                    accessibilityLabel={`Download offline pack for ${project.name}`}
                                    hitSlop={7}
                                    isDisabled={Boolean(packingProjectId)}
                                    onPress={() => void handlePackProject(project.id)}
                                    style={styles.iconBtn}
                                  >
                                    <HardDriveDownload
                                      size={14}
                                      color={palette.accent}
                                      strokeWidth={1.85}
                                    />
                                  </PressableFeedback>
                                ))}
                              {Platform.OS !== 'web' && (
                                <PressableFeedback
                                  accessibilityRole="button"
                                  accessibilityLabel={`Share ${project.name}`}
                                  hitSlop={7}
                                  onPress={() => void handleExportProject(project.id, true)}
                                  style={styles.iconBtn}
                                >
                                  <Share2 size={14} color={palette.accent} strokeWidth={1.85} />
                                </PressableFeedback>
                              )}
                              {confirmDeleteProjectId === project.id ? (
                                <View
                                  style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}
                                >
                                  <PressableFeedback
                                    accessibilityRole="button"
                                    accessibilityLabel={`Confirm delete ${project.name}`}
                                    hitSlop={7}
                                    onPress={() => {
                                      if (projectFilter === project.id) setProjectFilter('');
                                      setConfirmDeleteProjectId('');
                                      deleteProject(project.id);
                                    }}
                                    style={[
                                      styles.iconBtn,
                                      {
                                        paddingHorizontal: 10,
                                        width: 'auto',
                                        backgroundColor: palette.dangerSoft,
                                        borderColor: palette.dangerBorder,
                                      },
                                    ]}
                                  >
                                    <Text
                                      style={{
                                        color: palette.danger,
                                        fontSize: 11.5,
                                        fontWeight: '700',
                                      }}
                                    >
                                      Delete
                                    </Text>
                                  </PressableFeedback>
                                  <PressableFeedback
                                    accessibilityRole="button"
                                    accessibilityLabel={`Cancel delete ${project.name}`}
                                    hitSlop={7}
                                    onPress={() => setConfirmDeleteProjectId('')}
                                    style={[
                                      styles.iconBtn,
                                      { paddingHorizontal: 8, width: 'auto' },
                                    ]}
                                  >
                                    <Text
                                      style={{
                                        color: palette.secondary,
                                        fontSize: 11.5,
                                        fontWeight: '600',
                                      }}
                                    >
                                      Cancel
                                    </Text>
                                  </PressableFeedback>
                                </View>
                              ) : (
                                <PressableFeedback
                                  accessibilityRole="button"
                                  accessibilityLabel={`Delete ${project.name}`}
                                  hitSlop={7}
                                  onPress={() => setConfirmDeleteProjectId(project.id)}
                                  style={styles.iconBtn}
                                >
                                  <Trash2 size={14} color={palette.danger} strokeWidth={1.85} />
                                </PressableFeedback>
                              )}
                            </View>
                          </View>
                        );
                      })}
                    </View>
                  ) : (
                    <Text style={[ui.small, deskUi.small]}>
                      Group saved stories and YouTube videos into one project — or just enter a
                      topic above and tap Prompt to let the Brain run live cross-engine research.
                    </Text>
                  )}
                  {!!packError && <ErrorBanner>{packError}</ErrorBanner>}
                  {!!packProgress && <Text style={styles.successText}>{packProgress}</Text>}
                </View>
              </Animated.View>
            </ScrollView>
          )}

          {section === 'settings' && secondaryView === 'settings' && (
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
                              style={{
                                minWidth: 36,
                                minHeight: 36,
                                alignItems: 'center',
                                justifyContent: 'center',
                              }}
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
                  heading="API Connections"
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
                    Version {Constants.expoConfig?.version ?? '1.0.8'}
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

                {/* On-Device Diagnostics */}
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

        {(() => {
          const activePromptProject = promptProjectId
            ? projects.find((p) => p.id === promptProjectId)
            : undefined;
          if (!activePromptProject) return null;
          const promptStories = items.filter((s) => activePromptProject.storyIds.includes(s.id));
          const promptVideos = savedVideos.filter((v) =>
            activePromptProject.videoIds.includes(v.id),
          );
          return (
            <ProjectPromptModal
              visible
              project={activePromptProject}
              stories={promptStories}
              videos={promptVideos}
              annotations={annotations}
              timestampNotes={timestampNotes}
              glossary={glossary}
              onClose={() => setPromptProjectId(null)}
            />
          );
        })()}
      </SafeAreaView>
    </View>
  );
}

const getStyles = createThemedStyles((p) => ({
  screen: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  safeArea: {
    flex: 1,
  },
  list: {
    paddingHorizontal: 14,
    paddingTop: 10,
  },
  topChrome: {
    gap: 12,
    marginBottom: 14,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  title: {
    color: p.text,
    fontSize: 24,
    lineHeight: 30,
    fontWeight: '800',
    letterSpacing: -0.45,
  },
  summaryPill: {
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: p.panel,
    borderWidth: 1,
    borderColor: p.lineStrong,
  },
  summaryPillText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: p.secondary,
    fontVariant: ['tabular-nums'],
  },
  segmentBar: {
    flexDirection: 'row',
    backgroundColor: p.panel,
    borderRadius: 15,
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
    gap: 5,
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: 11,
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
  secondaryBar: {
    flexDirection: 'row',
    backgroundColor: p.surfaceSoft,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: p.line,
    padding: 3,
    gap: 4,
  },
  secondaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 7,
    paddingHorizontal: 6,
    borderRadius: 9,
  },
  secondaryBtnActive: {
    backgroundColor: p.panel,
    borderWidth: 1,
    borderColor: p.lineStrong,
  },
  secondaryLabel: {
    color: p.quiet,
    fontSize: 11.5,
    fontWeight: '600',
  },
  secondaryLabelActive: {
    color: p.text,
    fontWeight: '700',
  },
  brainCard: {
    backgroundColor: p.nebulaSoft,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: p.nebulaBorder,
    padding: 14,
    gap: 9,
  },
  brainSub: {
    color: p.secondary,
    fontSize: 12,
    lineHeight: 18,
  },
  brainGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  brainChip: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: p.line,
    backgroundColor: p.panel,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  brainChipActive: {
    borderColor: p.liveBorder,
    backgroundColor: p.liveSoft,
  },
  brainChipText: {
    color: p.quiet,
    fontSize: 11.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  brainChipTextActive: {
    color: p.live,
    fontWeight: '700',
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
  card: {
    backgroundColor: p.panel,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: p.line,
    padding: 15,
    gap: 12,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardTitle: {
    color: p.text,
    fontSize: 15,
    fontWeight: '700',
    flex: 1,
  },
  accordionCard: {
    backgroundColor: p.panel,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: p.line,
    overflow: 'hidden',
  },
  accordionCardOpen: {
    borderColor: p.lineStrong,
  },
  accordionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 15,
    paddingVertical: 14,
    gap: 8,
  },
  accordionTitle: {
    color: p.text,
    fontSize: 14.5,
    fontWeight: '700',
    flex: 1,
  },
  accordionRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  accordionBody: {
    paddingHorizontal: 15,
    paddingBottom: 15,
    paddingTop: 4,
    borderTopWidth: 1,
    borderTopColor: p.line,
    gap: 10,
  },
  heading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  inlineRow: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  glossaryForm: {
    gap: 8,
  },
  createActionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8,
    paddingTop: 2,
  },
  fullTextInput: {
    minHeight: 40,
    width: '100%',
    backgroundColor: p.raised,
    borderColor: p.lineStrong,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    color: p.text,
    fontSize: 13,
  },
  textInput: {
    flex: 1,
    minWidth: 0,
    flexShrink: 1,
    minHeight: 40,
    backgroundColor: p.raised,
    borderColor: p.lineStrong,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    color: p.text,
    fontSize: 13,
  },
  listStack: {
    gap: 8,
  },
  projectRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    padding: 11,
    borderRadius: 13,
    backgroundColor: p.surfaceSoft,
    borderWidth: 1,
    borderColor: p.line,
  },
  projectTitle: {
    color: p.text,
    fontSize: 13.5,
    fontWeight: '700',
  },
  rowActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'flex-end',
    marginLeft: 'auto',
    gap: 6,
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: p.panel,
    borderWidth: 1,
    borderColor: p.lineStrong,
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
  faRtlInline: {
    writingDirection: 'rtl',
    fontFamily: faFont.regular,
    letterSpacing: 0,
  },
  statusPill: {
    backgroundColor: p.accentSoft,
    borderWidth: 1,
    borderColor: p.accentBorder,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3.5,
  },
  statusPillLive: {
    backgroundColor: p.liveSoft,
    borderWidth: 1,
    borderColor: p.liveBorder,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3.5,
  },
  statusPillAmber: {
    backgroundColor: p.amberSoft,
    borderWidth: 1,
    borderColor: p.amberBorder,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3.5,
  },
  statusPillNeutral: {
    backgroundColor: p.surfaceSoft,
    borderWidth: 1,
    borderColor: p.lineStrong,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3.5,
  },
  statusText: { color: p.accent, fontSize: 11, fontWeight: '700' },
  statusTextLive: { color: p.live, fontSize: 11, fontWeight: '700' },
  statusTextAmber: { color: p.amber, fontSize: 11, fontWeight: '700' },
  statusTextNeutral: { color: p.secondary, fontSize: 11, fontWeight: '700' },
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
