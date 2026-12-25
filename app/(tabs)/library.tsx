import { memo, useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { useFocusEffect, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import {
  Bell,
  Bookmark,
  BookOpenText,
  Check,
  ChevronDown,
  ChevronUp,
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
import { VideoCard } from '@/components/scout/VideoCard';
import { VideoPlayerModal } from '@/components/scout/VideoPlayerModal';
import { clearMemoryArticleCache } from '@/lib/scout/article-reader';
import { pruneCachedArticles } from '@/lib/scout/db';
import { type Story } from '@/lib/scout/feed';
import { useNews, useSaved } from '@/lib/scout/news-store';
import { getKey, useConnection, webSession } from '@/lib/scout/connection';
import { discoverGeminiModels, testGeminiKey } from '@/lib/scout/gemini-client';
import {
  CURATED_GEMINI_MODELS,
  MAX_AUTO_FALLBACK_MODELS,
  buildGeminiFallbackChain,
  geminiWebSession,
  getGeminiKey,
  getGroqKey,
  isSupportedGeminiTextModelId,
  normalizeGeminiModelId,
  persistGeminiQuotaLedger,
  sortGeminiModelsByStrength,
  useGeminiConnection,
} from '@/lib/scout/gemini-connection';
import { getGlobalGeminiQuotaLedger } from '@/lib/scout/gemini-quota-manager';
import { GROQ_DEFAULT_MODEL, testGroqKey } from '@/lib/scout/groq-client';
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
  const { setupGemini } = useLocalSearchParams<{ setupGemini?: string }>();
  const insets = useSafeAreaInsets();
  const listRef = useRef<FlatList<LibraryEntry>>(null);
  const notesListRef = useRef<FlatList<UnifiedNoteItem> | null>(null);
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);

  const [section, setSection] = useState<SectionView>(() =>
    setupGemini === '1' ? 'settings' : 'projects',
  );
  const [secondaryView, setSecondaryView] = useState<SecondaryToolView>('settings');
  const [openSetting, setOpenSetting] = useState<SettingsPanelKey | null>('api');

  useFocusEffect(
    useCallback(() => {
      if (setupGemini === '1') {
        setSection('settings');
        setSecondaryView('settings');
        setOpenSetting('api');
      }
    }, [setupGemini]),
  );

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
  const geminiConfigured = useGeminiConnection((s) => s.configured);
  const geminiStatus = useGeminiConnection((s) => s.status);
  const geminiSelectedModel = useGeminiConnection((s) => s.selectedModel);
  const geminiDiscoveredModels = useGeminiConnection((s) => s.discoveredModels);
  const geminiLastUsedModel = useGeminiConnection((s) => s.lastUsedModel);
  const geminiLastFallbackNote = useGeminiConnection((s) => s.lastFallbackNote);
  const groqConfigured = useGeminiConnection((s) => s.groqConfigured);
  const groqStatus = useGeminiConnection((s) => s.groqStatus);
  const groqModel = useGeminiConnection((s) => s.groqModel);
  const groqLastUsedModel = useGeminiConnection((s) => s.groqLastUsedModel);
  const groqRateLimitNote = useGeminiConnection((s) => s.groqRateLimitNote);
  const aiProviderMode = useGeminiConnection((s) => s.aiProviderMode);
  const initGemini = useGeminiConnection((s) => s.initialize);
  const replaceGeminiKey = useGeminiConnection((s) => s.replaceKey);
  const removeGeminiKey = useGeminiConnection((s) => s.removeKey);
  const markGemini = useGeminiConnection((s) => s.mark);
  const setGeminiSelectedModel = useGeminiConnection((s) => s.setSelectedModel);
  const setGeminiDiscoveredModels = useGeminiConnection((s) => s.setDiscoveredModels);
  const recordGeminiTelemetry = useGeminiConnection((s) => s.recordRunTelemetry);
  const replaceGroqKey = useGeminiConnection((s) => s.replaceGroqKey);
  const removeGroqKey = useGeminiConnection((s) => s.removeGroqKey);
  const markGroq = useGeminiConnection((s) => s.markGroq);
  const setAiProviderMode = useGeminiConnection((s) => s.setAiProviderMode);
  const recordGroqTelemetry = useGeminiConnection((s) => s.recordGroqTelemetry);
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
  const geminiResearchByProject = useResearch((s) => s.geminiResearchByProject);
  const projectStudioPrefsByProject = useResearch((s) => s.projectStudioPrefsByProject);
  const setProjectStudioPrefs = useResearch((s) => s.setProjectStudioPrefs);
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
  const [showBriefInput, setShowBriefInput] = useState(false);
  const [startManualMode, setStartManualMode] = useState(false);
  const [confirmDeleteProjectId, setConfirmDeleteProjectId] = useState('');
  const [copiedProjectId, setCopiedProjectId] = useState('');
  const [packingProjectId, setPackingProjectId] = useState('');
  const [packProgress, setPackProgress] = useState('');
  const [packError, setPackError] = useState('');

  const [glossarySource, setGlossarySource] = useState('');
  const [glossaryTarget, setGlossaryTarget] = useState('');

  const [key, setKey] = useState('');
  const [keyBusy, setKeyBusy] = useState('');
  const [keyError, setKeyError] = useState('');
  const [geminiKeyInput, setGeminiKeyInput] = useState('');
  const [geminiKeyBusy, setGeminiKeyBusy] = useState('');
  const [geminiKeyError, setGeminiKeyError] = useState('');
  const [geminiKeyNotice, setGeminiKeyNotice] = useState('');
  const [geminiCustomModel, setGeminiCustomModel] = useState('');
  const [groqKeyInput, setGroqKeyInput] = useState('');
  const [groqKeyBusy, setGroqKeyBusy] = useState('');
  const [groqKeyError, setGroqKeyError] = useState('');
  const [groqKeyNotice, setGroqKeyNotice] = useState('');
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
          void initGemini().catch(() => {
            if (mountedRef.current) setGeminiKeyError('خطا در خواندن کلید ذخیره‌شده Gemini.');
          });
        }, 0);
      });
      return () => {
        cancelAnimationFrame(frame);
        if (tailTimer !== null) clearTimeout(tailTimer);
      };
    }, [load, loadResearch, check, initialize, initGemini]),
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

  const handleOpenProjectPrompt = useCallback(
    (projectId: string, sourceMode?: 'research' | 'manual') => {
      router.push({
        pathname: '/project-prompt',
        params: sourceMode === 'manual' ? { projectId, sourceMode: 'manual' } : { projectId },
      });
    },
    [router],
  );

  const handleCreateProject = (openPromptAfter = false) => {
    const clean = newProjectTitle.trim();
    if (!clean) return;
    const manualChosen = startManualMode;
    const created = createProject(clean, newProjectBrief.trim() || undefined);
    setNewProjectTitle('');
    setNewProjectBrief('');
    setShowBriefInput(false);
    setStartManualMode(false);
    if (manualChosen) {
      setProjectStudioPrefs(created.id, { promptSourceMode: 'manual' });
    }
    if (openPromptAfter) {
      handleOpenProjectPrompt(created.id, manualChosen ? 'manual' : 'research');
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

  const activeFallbackChain = useMemo(
    () => buildGeminiFallbackChain('auto', geminiDiscoveredModels),
    [geminiDiscoveredModels],
  );

  const geminiModelOptions = useMemo(() => {
    const curatedMap = new Map(CURATED_GEMINI_MODELS.map((m) => [m.id, m.label]));
    const baseList =
      geminiDiscoveredModels.length > 0
        ? geminiDiscoveredModels
        : CURATED_GEMINI_MODELS.map((m) => m.id);
    const orderedIds = sortGeminiModelsByStrength([
      ...baseList,
      ...(geminiSelectedModel && geminiSelectedModel !== 'auto' ? [geminiSelectedModel] : []),
    ]);
    return [
      { label: 'Auto (قوی‌ترین فعال → سبک‌ترین)', value: 'auto' },
      ...orderedIds.map((id) => ({
        label: curatedMap.get(id) ?? id,
        value: id,
      })),
    ];
  }, [geminiDiscoveredModels, geminiSelectedModel]);

  const geminiKeyAction = async (action: 'save' | 'test' | 'discover' | 'remove') => {
    if (geminiKeyBusy) return;
    setGeminiKeyError('');
    setGeminiKeyNotice('');
    setGeminiKeyBusy(action);
    try {
      if (action === 'save') {
        const trimmed = geminiKeyInput.trim();
        if (!trimmed) {
          setGeminiKeyError('ابتدا کلید Gemini API را وارد کنید.');
          return;
        }
        await replaceGeminiKey(trimmed);
        if (!mountedRef.current) return;
        setGeminiKeyInput('');
        setGeminiKeyNotice('کلید Gemini با موفقیت ذخیره شد. برای اطمینان دکمه Test را بزنید.');
      } else if (action === 'remove') {
        await removeGeminiKey();
        if (!mountedRef.current) return;
        setGeminiKeyInput('');
        setGeminiKeyNotice('کلید Gemini حذف شد.');
      } else {
        const current = await getGeminiKey();
        if (!mountedRef.current) return;
        if (!current) {
          setGeminiKeyError('ابتدا کلید Gemini API را ذخیره کنید.');
          return;
        }
        if (action === 'discover') {
          const models = await discoverGeminiModels(current);
          if (!mountedRef.current) return;
          getGlobalGeminiQuotaLedger().clearUnavailableModels();
          await persistGeminiQuotaLedger();
          await setGeminiDiscoveredModels(models);
          if (geminiStatus === 'Quota') {
            markGemini('Not tested');
          }
          let switchedNote = '';
          if (
            models.length > 0 &&
            geminiSelectedModel !== 'auto' &&
            !models.includes(geminiSelectedModel)
          ) {
            await setGeminiSelectedModel('auto');
            switchedNote = ` مدل قبلی (${geminiSelectedModel}) روی این کلید فعال نبود و روی Auto قرار گرفت.`;
          }
          setGeminiKeyNotice(
            models.length > 0
              ? `${models.length} مدل رایگان و متنی فعال شناسایی شد (مرتب‌شده از قوی‌ترین به سبک‌ترین).${switchedNote}`
              : 'مدل رایگان متنی جدیدی یافت نشد؛ لیست پیش‌فرض رایگان فعال است.',
          );
        } else {
          const res = await testGeminiKey(current, { selectedModel: geminiSelectedModel });
          if (!mountedRef.current) return;
          if (res.discoveredModels.length > 0) {
            await setGeminiDiscoveredModels(res.discoveredModels);
            if (
              geminiSelectedModel !== 'auto' &&
              !res.discoveredModels.includes(geminiSelectedModel)
            ) {
              await setGeminiSelectedModel('auto');
            }
          }
          await persistGeminiQuotaLedger();
          const fallbackNote =
            res.fallbackHistory.length > 0
              ? `Fallback: ${res.fallbackHistory.map((e) => `${e.fromModel}→${e.toModel} (${e.reason})`).join(', ')}`
              : '';
          markGemini('Connected');
          recordGeminiTelemetry(res.model, fallbackNote);
          setGeminiKeyNotice(`اتصال برقرار شد (${res.model}).`);
        }
      }
    } catch (err) {
      if (!mountedRef.current) return;
      void persistGeminiQuotaLedger();
      const msg = err instanceof Error ? err.message : 'بررسی کلید Gemini ناموفق بود.';
      if (msg.includes('نامعتبر') || msg.includes('invalid')) markGemini('Invalid');
      else if (msg.includes('سهمیه روزانه')) markGemini('Quota');
      else if (geminiStatus === 'Quota') markGemini('Not tested');
      setGeminiKeyError(msg);
    } finally {
      if (mountedRef.current) setGeminiKeyBusy('');
    }
  };

  const groqKeyAction = async (action: 'save' | 'test' | 'remove') => {
    if (groqKeyBusy) return;
    setGroqKeyError('');
    setGroqKeyNotice('');
    setGroqKeyBusy(action);
    try {
      if (action === 'save') {
        const trimmed = groqKeyInput.trim();
        if (!trimmed) {
          setGroqKeyError('ابتدا کلید Groq API را وارد کنید.');
          return;
        }
        await replaceGroqKey(trimmed);
        if (!mountedRef.current) return;
        setGroqKeyInput('');
        setGroqKeyNotice('کلید Groq با موفقیت ذخیره شد. برای اطمینان دکمه Test Groq را بزنید.');
      } else if (action === 'remove') {
        await removeGroqKey();
        if (!mountedRef.current) return;
        setGroqKeyInput('');
        setGroqKeyNotice('کلید Groq حذف شد.');
      } else {
        const current = await getGroqKey();
        if (!mountedRef.current) return;
        if (!current) {
          setGroqKeyError('ابتدا کلید Groq API را ذخیره کنید.');
          return;
        }
        const res = await testGroqKey(current, { model: groqModel || GROQ_DEFAULT_MODEL });
        if (!mountedRef.current) return;
        const limitParts: string[] = [];
        if (typeof res.rateLimit?.remainingRequests === 'number') {
          limitParts.push(`req=${res.rateLimit.remainingRequests}`);
        }
        if (typeof res.rateLimit?.remainingTokens === 'number') {
          limitParts.push(`tok=${res.rateLimit.remainingTokens}`);
        }
        const limitNote = limitParts.join(', ');
        markGroq('Connected');
        recordGroqTelemetry(res.model, limitNote);
        setGroqKeyNotice(
          `اتصال به Groq برقرار شد (${res.model})${limitNote ? ` · سهمیه باقی‌مانده: ${limitNote}` : ''}.`,
        );
      }
    } catch (err) {
      if (!mountedRef.current) return;
      const msg = err instanceof Error ? err.message : 'بررسی کلید Groq ناموفق بود.';
      if (msg.includes('نامعتبر') || msg.toLowerCase().includes('invalid')) markGroq('Invalid');
      else if (msg.includes('سهمیه') || msg.toLowerCase().includes('rate limit')) markGroq('Quota');
      setGroqKeyError(msg);
    } finally {
      if (mountedRef.current) setGroqKeyBusy('');
    }
  };

  const applyCustomGeminiModel = async () => {
    setGeminiKeyError('');
    setGeminiKeyNotice('');
    const normalized = normalizeGeminiModelId(geminiCustomModel);
    if (!normalized || !isSupportedGeminiTextModelId(normalized)) {
      setGeminiKeyError(
        'شناسه مدل پشتیبانی نمی‌شود یا قدیمی است (مدل‌های 1.5 / 2.0 / imagen / tts مجاز نیستند).',
      );
      return;
    }
    await setGeminiSelectedModel(normalized);
    if (!mountedRef.current) return;
    setGeminiCustomModel('');
    setGeminiKeyNotice(`مدل دستی روی ${normalized} تنظیم شد.`);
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
        <Text numberOfLines={1} style={styles.headerMeta}>
          {projects.length === 1 ? '1 project' : `${projects.length} projects`} · {totalSaved} saved
        </Text>
      </View>

      {/* Focused 2-Way Switcher: Projects vs Tools & Settings */}
      <View style={styles.segmentBar}>
        {(
          [
            {
              key: 'projects',
              label: 'Projects',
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
                {/* Primary Focal Anchor: New Project Composer */}
                <View style={styles.composerCard}>
                  <Text accessibilityRole="header" style={styles.composerTitle}>
                    New project
                  </Text>
                  <TextInput
                    value={newProjectTitle}
                    onChangeText={setNewProjectTitle}
                    placeholder="Topic or video title (e.g. JWST Deep Dive)"
                    placeholderTextColor={palette.quiet}
                    style={[
                      styles.composerInput,
                      hasPersianScript(newProjectTitle) && styles.glossaryTargetFa,
                    ]}
                    returnKeyType={showBriefInput ? 'next' : 'done'}
                    onSubmitEditing={() => handleCreateProject(!showBriefInput)}
                  />
                  {showBriefInput && (
                    <TextInput
                      value={newProjectBrief}
                      onChangeText={setNewProjectBrief}
                      placeholder="Optional angle or notes (e.g. compare mass & open mystery)"
                      placeholderTextColor={palette.quiet}
                      style={[
                        styles.composerInput,
                        hasPersianScript(newProjectBrief) && styles.glossaryTargetFa,
                      ]}
                      returnKeyType="done"
                      onSubmitEditing={() => handleCreateProject(true)}
                    />
                  )}
                  <View style={styles.composerFooter}>
                    <View
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 10,
                        flexWrap: 'wrap',
                      }}
                    >
                      <PressableFeedback
                        accessibilityRole="button"
                        accessibilityState={{ expanded: showBriefInput }}
                        onPress={() => setShowBriefInput((prev) => !prev)}
                        style={styles.briefToggle}
                      >
                        {showBriefInput ? (
                          <ChevronUp size={14} color={palette.secondary} strokeWidth={2} />
                        ) : (
                          <ChevronDown size={14} color={palette.secondary} strokeWidth={2} />
                        )}
                        <Text numberOfLines={1} style={styles.briefToggleText}>
                          {showBriefInput ? 'Hide brief' : 'Add brief'}
                        </Text>
                      </PressableFeedback>
                      <PressableFeedback
                        accessibilityRole="switch"
                        accessibilityState={{ checked: startManualMode }}
                        onPress={() => setStartManualMode((prev) => !prev)}
                        style={[
                          styles.briefToggle,
                          startManualMode && {
                            borderColor: palette.accentBorder,
                            backgroundColor: palette.accentSoft,
                          },
                        ]}
                      >
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.briefToggleText,
                            startManualMode && { color: palette.accent, fontWeight: '700' },
                          ]}
                        >
                          {startManualMode ? '✓ Manual topic only' : 'Manual topic only'}
                        </Text>
                      </PressableFeedback>
                    </View>
                    <View style={styles.composerActions}>
                      <Action
                        title="Create"
                        disabled={!newProjectTitle.trim()}
                        onPress={() => handleCreateProject(false)}
                      />
                      <Action
                        title="Create & Prompt"
                        primary
                        disabled={!newProjectTitle.trim()}
                        onPress={() => handleCreateProject(true)}
                        icon={<Sparkles size={13} color={palette.black} strokeWidth={2} />}
                      />
                    </View>
                  </View>
                </View>

                {!!packError && <ErrorBanner>{packError}</ErrorBanner>}
                {!!packProgress && <Text style={styles.successText}>{packProgress}</Text>}

                {/* Projects List */}
                <View style={styles.sectionBlock}>
                  <View style={styles.sectionHeader}>
                    <Text accessibilityRole="header" style={styles.sectionLabel}>
                      Your projects
                    </Text>
                    <Text style={styles.sectionMeta}>{projects.length}</Text>
                  </View>

                  {projects.length > 0 ? (
                    <View style={styles.projectList}>
                      {projects.map((project) => {
                        const storyCount = project.storyIds.length;
                        const videoCount = project.videoIds.length;
                        const parts: string[] = [];
                        if (storyCount > 0) {
                          parts.push(storyCount === 1 ? '1 story' : `${storyCount} stories`);
                        }
                        if (videoCount > 0) {
                          parts.push(videoCount === 1 ? '1 video' : `${videoCount} videos`);
                        }
                        const metaText = parts.length > 0 ? parts.join(' · ') : 'No linked items';
                        const nameFa = hasPersianScript(project.name);
                        const briefFa = project.description
                          ? hasPersianScript(project.description)
                          : false;
                        const savedGemini = geminiResearchByProject[project.id];
                        const isManualProject =
                          projectStudioPrefsByProject[project.id]?.promptSourceMode === 'manual';
                        const geminiSourceTotal = savedGemini
                          ? savedGemini.counts.youtubeAccepted +
                            savedGemini.counts.radarAccepted +
                            savedGemini.counts.channelsAccepted +
                            savedGemini.counts.webFindingsCount +
                            (savedGemini.counts.spaceNewsAccepted ?? 0) +
                            (savedGemini.counts.youtubeNewsAccepted ?? 0)
                          : 0;
                        return (
                          <View key={project.id} style={styles.projectCard}>
                            <PressableFeedback
                              accessibilityRole="button"
                              accessibilityLabel={`View ${project.name} saved items`}
                              onPress={() => {
                                setProjectFilter(project.id);
                                setSecondaryView('saved');
                                setSection('settings');
                              }}
                              style={styles.projectBody}
                            >
                              <View style={styles.projectTitleRow}>
                                <Text
                                  numberOfLines={2}
                                  style={[
                                    styles.projectTitle,
                                    { flex: 1 },
                                    nameFa && styles.glossaryTargetFa,
                                  ]}
                                >
                                  {nameFa ? displayFaText(project.name) : project.name}
                                </Text>
                                {isManualProject ? (
                                  <View style={styles.statusPillAmber}>
                                    <Text style={styles.statusTextAmber}>حالت دستی</Text>
                                  </View>
                                ) : savedGemini ? (
                                  <View style={styles.statusPillLive}>
                                    <Text style={styles.statusTextLive}>
                                      {`Gemini · ${geminiSourceTotal} منبع`}
                                    </Text>
                                  </View>
                                ) : (
                                  <View style={styles.statusPillNeutral}>
                                    <Text style={styles.statusTextNeutral}>آماده تحقیق</Text>
                                  </View>
                                )}
                              </View>
                              {!!project.description?.trim() && (
                                <Text
                                  numberOfLines={2}
                                  style={[styles.projectBrief, briefFa && styles.glossaryTargetFa]}
                                >
                                  {briefFa
                                    ? displayFaText(project.description.trim())
                                    : project.description.trim()}
                                </Text>
                              )}
                              <Text numberOfLines={1} style={styles.projectMeta}>
                                {metaText} · View saved
                              </Text>
                            </PressableFeedback>

                            <View style={styles.projectFooter}>
                              <Action
                                title="Prompt"
                                primary
                                onPress={() =>
                                  handleOpenProjectPrompt(
                                    project.id,
                                    isManualProject ? 'manual' : 'research',
                                  )
                                }
                                icon={<Sparkles size={13} color={palette.black} strokeWidth={2} />}
                              />
                              <View style={styles.rowActions}>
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
                                      hitSlop={6}
                                      onPress={handleCancelPack}
                                      style={[
                                        styles.iconBtn,
                                        {
                                          backgroundColor: palette.dangerSoft,
                                          borderColor: palette.dangerBorder,
                                        },
                                      ]}
                                    >
                                      <X size={15} color={palette.danger} strokeWidth={2} />
                                    </PressableFeedback>
                                  ) : (
                                    <PressableFeedback
                                      accessibilityRole="button"
                                      accessibilityLabel={`Download offline pack for ${project.name}`}
                                      hitSlop={6}
                                      isDisabled={Boolean(packingProjectId)}
                                      onPress={() => void handlePackProject(project.id)}
                                      style={styles.iconBtn}
                                    >
                                      <HardDriveDownload
                                        size={15}
                                        color={palette.accent}
                                        strokeWidth={1.85}
                                      />
                                    </PressableFeedback>
                                  ))}
                                {Platform.OS !== 'web' && (
                                  <PressableFeedback
                                    accessibilityRole="button"
                                    accessibilityLabel={`Share ${project.name}`}
                                    hitSlop={6}
                                    onPress={() => void handleExportProject(project.id, true)}
                                    style={styles.iconBtn}
                                  >
                                    <Share2 size={15} color={palette.accent} strokeWidth={1.85} />
                                  </PressableFeedback>
                                )}
                                {confirmDeleteProjectId === project.id ? (
                                  <View style={styles.confirmRow}>
                                    <PressableFeedback
                                      accessibilityRole="button"
                                      accessibilityLabel={`Confirm delete ${project.name}`}
                                      hitSlop={6}
                                      onPress={() => {
                                        if (projectFilter === project.id) setProjectFilter('');
                                        setConfirmDeleteProjectId('');
                                        deleteProject(project.id);
                                      }}
                                      style={styles.confirmDeleteBtn}
                                    >
                                      <Text style={styles.confirmDeleteText}>Delete</Text>
                                    </PressableFeedback>
                                    <PressableFeedback
                                      accessibilityRole="button"
                                      accessibilityLabel={`Cancel delete ${project.name}`}
                                      hitSlop={6}
                                      onPress={() => setConfirmDeleteProjectId('')}
                                      style={styles.confirmCancelBtn}
                                    >
                                      <Text style={styles.confirmCancelText}>Cancel</Text>
                                    </PressableFeedback>
                                  </View>
                                ) : (
                                  <PressableFeedback
                                    accessibilityRole="button"
                                    accessibilityLabel={`Delete ${project.name}`}
                                    hitSlop={6}
                                    onPress={() => setConfirmDeleteProjectId(project.id)}
                                    style={styles.iconBtn}
                                  >
                                    <Trash2 size={15} color={palette.danger} strokeWidth={1.85} />
                                  </PressableFeedback>
                                )}
                              </View>
                            </View>
                          </View>
                        );
                      })}
                    </View>
                  ) : (
                    <View style={styles.emptyProjectsCard}>
                      <FolderPlus size={22} color={palette.accent} strokeWidth={1.8} />
                      <Text style={styles.emptyProjectsTitle}>No projects yet</Text>
                      <Text style={styles.emptyProjectsText}>
                        Add a topic above to open the prompt builder and pull live sources from
                        across the app.
                      </Text>
                    </View>
                  )}
                </View>

                {/* Calm Connected Engines Overview */}
                <View style={styles.sectionBlock}>
                  <View style={styles.sectionHeader}>
                    <Text accessibilityRole="header" style={styles.sectionLabel}>
                      Connected engines
                    </Text>
                    <PressableFeedback
                      accessibilityRole="button"
                      accessibilityLabel="Configure Gemini API settings"
                      onPress={() => {
                        setSection('settings');
                        setSecondaryView('settings');
                        setOpenSetting('api');
                      }}
                    >
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.sectionMeta,
                          geminiConfigured &&
                            geminiStatus === 'Connected' && { color: palette.live },
                          !geminiConfigured && { color: palette.amber },
                        ]}
                      >
                        {geminiConfigured
                          ? geminiStatus === 'Connected'
                            ? `Gemini · ${geminiLastUsedModel || (geminiSelectedModel === 'auto' ? 'Auto' : geminiSelectedModel)}`
                            : `Gemini · ${geminiStatus}`
                          : 'Setup Gemini API'}
                      </Text>
                    </PressableFeedback>
                  </View>
                  <View style={styles.engineGridCard}>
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
                          key={eng.key}
                          accessibilityRole="button"
                          accessibilityLabel={`Open ${eng.label} (${eng.count} items)`}
                          onPress={() => router.navigate(eng.href)}
                          style={styles.engineCell}
                        >
                          <View style={styles.engineCellTop}>
                            <View style={[styles.engineDot, loaded && styles.engineDotActive]} />
                            <Text numberOfLines={1} style={styles.engineCellLabel}>
                              {eng.label}
                            </Text>
                          </View>
                          <Text
                            numberOfLines={1}
                            style={[styles.engineCellCount, loaded && styles.engineCellCountActive]}
                          >
                            {eng.count}
                          </Text>
                        </PressableFeedback>
                      );
                    })}
                  </View>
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

                  <View style={[ui.divider, deskUi.divider, { marginVertical: 10 }]} />

                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                      <Sparkles color={palette.nebula} size={16} strokeWidth={2} />
                      <Text style={[ui.label, deskUi.label]}>Gemini API (Research & Test AI)</Text>
                    </View>
                    <Text
                      style={[
                        ui.small,
                        {
                          color:
                            geminiStatus === 'Connected'
                              ? palette.live
                              : geminiStatus === 'Invalid'
                                ? palette.danger
                                : geminiStatus === 'Quota'
                                  ? palette.amber
                                  : palette.quiet,
                          fontWeight: '700',
                        },
                      ]}
                    >
                      {geminiStatus}
                    </Text>
                  </View>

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
                    کلید Gemini فقط با هدر x-goog-api-key ارسال می‌شود و برای تحقیق هوشمند ۵ مرحله‌ای
                    (هماهنگی با رادار، یوتیوب، چنل آنالایزر و پایتون اسکات)، جستجوی زنده اخبار NASA /
                    arXiv و تحلیل عمیق «تست AI» استفاده می‌شود.
                  </Text>

                  <TextField>
                    <Label>
                      <Text style={[ui.label, deskUi.label]}>Gemini API Key</Text>
                    </Label>
                    <Input
                      style={styles.keyInput}
                      value={geminiKeyInput}
                      placeholder={
                        geminiConfigured ? 'Enter a replacement Gemini key' : 'AIza... (BYOK)'
                      }
                      placeholderTextColor={palette.quiet}
                      onChangeText={setGeminiKeyInput}
                      secureTextEntry
                      autoCorrect={false}
                      autoCapitalize="none"
                    />
                  </TextField>
                  {geminiWebSession && (
                    <Text style={[ui.small, deskUi.small]}>
                      Web mode keeps your Gemini key in memory for this tab only until reload.
                    </Text>
                  )}
                  {!!geminiKeyError && <ErrorBanner>{geminiKeyError}</ErrorBanner>}
                  {!!geminiKeyNotice && (
                    <Text
                      style={[
                        ui.small,
                        {
                          color: palette.live,
                          fontFamily: faFont.regular,
                          writingDirection: 'rtl',
                          textAlign: 'right',
                        },
                      ]}
                    >
                      {displayFaText(geminiKeyNotice)}
                    </Text>
                  )}
                  <View style={ui.wrap}>
                    <Action
                      title={geminiConfigured ? 'Replace Gemini' : 'Save Gemini'}
                      primary
                      onPress={() => void geminiKeyAction('save')}
                      busy={geminiKeyBusy === 'save'}
                      disabled={!geminiKeyInput.trim() || !!geminiKeyBusy}
                    />
                    <Action
                      title="Test Gemini"
                      onPress={() => void geminiKeyAction('test')}
                      busy={geminiKeyBusy === 'test'}
                      disabled={!geminiConfigured || !!geminiKeyBusy}
                    />
                    <Action
                      title="Discover models"
                      onPress={() => void geminiKeyAction('discover')}
                      busy={geminiKeyBusy === 'discover'}
                      disabled={!geminiConfigured || !!geminiKeyBusy}
                    />
                    {geminiConfigured && (
                      <Action
                        title="Remove Gemini"
                        onPress={() => void geminiKeyAction('remove')}
                        busy={geminiKeyBusy === 'remove'}
                        disabled={!!geminiKeyBusy}
                      />
                    )}
                  </View>

                  <Choices
                    label={`Gemini Model (فقط مدل‌های رایگان · حداکثر ${MAX_AUTO_FALLBACK_MODELS} سوییچ هوشمند از قوی‌ترین به سبک‌ترین)`}
                    choices={geminiModelOptions}
                    value={geminiSelectedModel}
                    onChange={(next) => {
                      void setGeminiSelectedModel(next);
                      setGeminiKeyNotice(
                        next === 'auto'
                          ? `حالت خودکار فعال است (قوی‌ترین به سبک‌ترین): ${activeFallbackChain.join(' → ')}`
                          : `مدل انتخابی: ${next} (در صورت خطا یا محدودیت به مدل فعال بعدی سوییچ می‌شود)`,
                      );
                    }}
                    scrollable
                  />

                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Input
                      style={[styles.keyInput, { flex: 1 }]}
                      value={geminiCustomModel}
                      placeholder="Custom model ID (e.g. gemini-4-helium)"
                      placeholderTextColor={palette.quiet}
                      onChangeText={setGeminiCustomModel}
                      autoCorrect={false}
                      autoCapitalize="none"
                    />
                    <Action
                      title="Use model"
                      onPress={() => void applyCustomGeminiModel()}
                      disabled={!geminiCustomModel.trim()}
                    />
                  </View>

                  <Text style={[ui.small, deskUi.small]}>
                    {geminiDiscoveredModels.length > 0
                      ? 'Active key fallback order (strongest → lightest): '
                      : 'Default order — tap Discover models (strongest → lightest): '}
                    {activeFallbackChain.join(' → ')}
                  </Text>
                  {!!geminiLastUsedModel && (
                    <Text style={[ui.small, deskUi.small]}>
                      Last used: {geminiLastUsedModel}
                      {geminiLastFallbackNote ? ` · ${geminiLastFallbackNote}` : ''}
                    </Text>
                  )}

                  <View
                    style={{
                      height: 1,
                      backgroundColor: palette.line,
                      marginVertical: 8,
                    }}
                  />

                  <Choices<'auto' | 'gemini' | 'groq'>
                    label="AI Research Director Provider Mode"
                    choices={[
                      { value: 'auto', label: 'Auto (Gemini→Groq)' },
                      { value: 'gemini', label: 'Gemini only' },
                      { value: 'groq', label: 'Groq only' },
                    ]}
                    value={aiProviderMode}
                    onChange={(next) => {
                      void setAiProviderMode(next);
                    }}
                  />

                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                      <Sparkles color={palette.nebula} size={16} strokeWidth={2} />
                      <Text style={[ui.label, deskUi.label]}>
                        Groq API ({groqModel || GROQ_DEFAULT_MODEL})
                      </Text>
                    </View>
                    <Text
                      style={[
                        ui.small,
                        {
                          color:
                            groqStatus === 'Connected'
                              ? palette.live
                              : groqStatus === 'Invalid'
                                ? palette.danger
                                : groqStatus === 'Quota'
                                  ? palette.amber
                                  : palette.quiet,
                          fontWeight: '700',
                        },
                      ]}
                    >
                      {groqStatus}
                    </Text>
                  </View>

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
                    ارائه‌دهنده جایگزین یا مستقل برای مدیر پژوهش ۶ مرحله‌ای با مدل{' '}
                    {groqModel || GROQ_DEFAULT_MODEL} و جستجوی زنده وب (در حالت Auto، در صورت خطای
                    سهمیه یا محدودیت Gemini به‌صورت خودکار به Groq منتقل می‌شود).
                  </Text>

                  <TextField>
                    <Label>
                      <Text style={[ui.label, deskUi.label]}>Groq API Key</Text>
                    </Label>
                    <Input
                      style={styles.keyInput}
                      value={groqKeyInput}
                      placeholder={
                        groqConfigured ? 'Enter a replacement Groq key' : 'gsk_... (BYOK)'
                      }
                      placeholderTextColor={palette.quiet}
                      onChangeText={setGroqKeyInput}
                      secureTextEntry
                      autoCorrect={false}
                      autoCapitalize="none"
                    />
                  </TextField>
                  {geminiWebSession && (
                    <Text style={[ui.small, deskUi.small]}>
                      Web mode keeps your Groq key in memory for this tab only until reload.
                    </Text>
                  )}
                  {!!groqKeyError && <ErrorBanner>{groqKeyError}</ErrorBanner>}
                  {!!groqKeyNotice && (
                    <Text
                      style={[
                        ui.small,
                        {
                          color: palette.live,
                          fontFamily: faFont.regular,
                          writingDirection: 'rtl',
                          textAlign: 'right',
                        },
                      ]}
                    >
                      {displayFaText(groqKeyNotice)}
                    </Text>
                  )}
                  <View style={ui.wrap}>
                    <Action
                      title={groqConfigured ? 'Replace Groq' : 'Save Groq'}
                      primary={!geminiConfigured}
                      onPress={() => void groqKeyAction('save')}
                      busy={groqKeyBusy === 'save'}
                      disabled={!groqKeyInput.trim() || !!groqKeyBusy}
                    />
                    <Action
                      title="Test Groq"
                      onPress={() => void groqKeyAction('test')}
                      busy={groqKeyBusy === 'test'}
                      disabled={!groqConfigured || !!groqKeyBusy}
                    />
                    {groqConfigured && (
                      <Action
                        title="Remove Groq"
                        onPress={() => void groqKeyAction('remove')}
                        busy={groqKeyBusy === 'remove'}
                        disabled={!!groqKeyBusy}
                      />
                    )}
                  </View>
                  {!!groqLastUsedModel && (
                    <Text style={[ui.small, deskUi.small]}>
                      Last Groq model: {groqLastUsedModel}
                      {groqRateLimitNote ? ` · ${groqRateLimitNote}` : ''}
                    </Text>
                  )}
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
    fontSize: 26,
    lineHeight: 32,
    fontWeight: '800',
    letterSpacing: -0.5,
  },
  headerMeta: {
    fontSize: 12.5,
    fontWeight: '600',
    color: p.quiet,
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
  sectionBlock: {
    gap: 10,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
  },
  sectionLabel: {
    color: p.secondary,
    fontSize: 12.5,
    fontWeight: '700',
    letterSpacing: 0.2,
    textTransform: 'uppercase',
  },
  sectionMeta: {
    color: p.quiet,
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  composerCard: {
    backgroundColor: p.panel,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: p.lineStrong,
    padding: 16,
    gap: 11,
  },
  composerTitle: {
    color: p.text,
    fontSize: 15.5,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  composerInput: {
    minHeight: 44,
    width: '100%',
    backgroundColor: p.raised,
    borderColor: p.lineStrong,
    borderWidth: 1,
    borderRadius: 13,
    paddingHorizontal: 13,
    paddingVertical: 10,
    color: p.text,
    fontSize: 14,
  },
  composerFooter: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingTop: 2,
  },
  briefToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 38,
    paddingHorizontal: 6,
  },
  briefToggleText: {
    color: p.secondary,
    fontSize: 12.5,
    fontWeight: '600',
  },
  composerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  projectList: {
    gap: 10,
  },
  projectCard: {
    backgroundColor: p.panel,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: p.line,
    overflow: 'hidden',
  },
  projectBody: {
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 12,
    gap: 5,
  },
  projectTitleRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  projectBrief: {
    color: p.secondary,
    fontSize: 13,
    lineHeight: 19,
  },
  projectMeta: {
    color: p.quiet,
    fontSize: 12,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
    marginTop: 2,
  },
  projectFooter: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: p.line,
    backgroundColor: p.surfaceSoft,
  },
  confirmRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  confirmDeleteBtn: {
    minHeight: 38,
    paddingHorizontal: 12,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: p.dangerSoft,
    borderWidth: 1,
    borderColor: p.dangerBorder,
  },
  confirmDeleteText: {
    color: p.danger,
    fontSize: 12,
    fontWeight: '700',
  },
  confirmCancelBtn: {
    minHeight: 38,
    paddingHorizontal: 10,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: p.panel,
    borderWidth: 1,
    borderColor: p.lineStrong,
  },
  confirmCancelText: {
    color: p.secondary,
    fontSize: 12,
    fontWeight: '600',
  },
  emptyProjectsCard: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 26,
    paddingHorizontal: 20,
    borderRadius: 18,
    backgroundColor: p.surfaceSoft,
    borderWidth: 1,
    borderColor: p.line,
    gap: 8,
  },
  emptyProjectsTitle: {
    color: p.text,
    fontSize: 14.5,
    fontWeight: '700',
  },
  emptyProjectsText: {
    color: p.secondary,
    fontSize: 12.5,
    lineHeight: 19,
    textAlign: 'center',
    maxWidth: 320,
  },
  engineGridCard: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    backgroundColor: p.panel,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: p.line,
    overflow: 'hidden',
  },
  engineCell: {
    width: '33.333%',
    minHeight: 68,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRightWidth: 1,
    borderBottomWidth: 1,
    borderColor: p.line,
    justifyContent: 'space-between',
    gap: 6,
  },
  engineCellTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  engineDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: p.quiet,
    opacity: 0.45,
  },
  engineDotActive: {
    backgroundColor: p.live,
    opacity: 1,
  },
  engineCellLabel: {
    color: p.secondary,
    fontSize: 11.5,
    fontWeight: '600',
  },
  engineCellCount: {
    color: p.quiet,
    fontSize: 18,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  engineCellCountActive: {
    color: p.text,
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
    gap: 18,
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
  projectTitle: {
    color: p.text,
    fontSize: 15.5,
    lineHeight: 21,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  rowActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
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
