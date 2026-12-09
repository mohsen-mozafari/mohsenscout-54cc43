import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useFocusEffect, useNavigation, useRouter } from 'expo-router';
import {
  Bell,
  Bookmark,
  BookOpenText,
  Check,
  Copy,
  Database,
  Download,
  ExternalLink,
  FolderPlus,
  HardDriveDownload,
  KeyRound,
  Languages,
  Plus,
  Share2,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react-native';
import * as Clipboard from 'expo-clipboard';
import { setLocal } from '@biltme/notifications-expo';
import { Input, Label, PressableFeedback, Skeleton, Switch, TextField } from 'heroui-native';
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import Constants from 'expo-constants';
import { Image } from 'expo-image';
import { AnnotationEditor } from '@/components/scout/AnnotationEditor';
import { subscribeActiveTabPress } from '@/lib/navigation';
import { CosmicBackdrop } from '@/components/scout/CosmicBackdrop';
import {
  Action,
  Choices,
  DeskHeader,
  Empty,
  ErrorText,
  openLink,
  prettyDate,
  SearchBar,
  ui,
} from '@/components/scout/DeskUI';
import { NewsCard } from '@/components/scout/NewsCard';
import { ProjectPickerModal } from '@/components/scout/ProjectPickerModal';
import { VideoCard } from '@/components/scout/VideoCard';
import { VideoPlayerModal } from '@/components/scout/VideoPlayerModal';
import { type Story } from '@/lib/scout/feed';
import { useNews, useSaved } from '@/lib/scout/news-store';
import { getKey, useConnection, webSession } from '@/lib/scout/connection';
import {
  formatProjectMarkdown,
  formatVideoBrief,
  PRODUCTION_TAGS,
  todayKey,
  useResearch,
  type ProductionTag,
} from '@/lib/scout/research-store';
import {
  downloadProjectOfflinePack,
  formatBytes,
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
import { ink } from '@/lib/scout/theme';

type LibraryEntry =
  | { kind: 'story'; key: string; story: Story }
  | { kind: 'video'; key: string; video: Video };

type FilterTab = 'all' | 'stories' | 'videos';

const translationModes: { label: string; value: TranslationMode }[] = [
  { label: 'Auto (Offline + Online)', value: 'auto' },
  { label: 'Online', value: 'online' },
  ...(nativeOfflineAvailable ? [{ label: 'Offline only', value: 'offline' as const }] : []),
];

function Panel({
  heading,
  icon,
  badge,
  tone = 'accent',
  children,
}: {
  heading: string;
  icon: ReactNode;
  badge?: string;
  tone?: 'accent' | 'live' | 'amber' | 'neutral';
  children: ReactNode;
}) {
  const pillStyle =
    tone === 'live'
      ? styles.statusPillLive
      : tone === 'amber'
        ? styles.statusPillAmber
        : tone === 'neutral'
          ? styles.statusPillNeutral
          : styles.statusPill;
  const textStyle =
    tone === 'live'
      ? styles.statusTextLive
      : tone === 'amber'
        ? styles.statusTextAmber
        : tone === 'neutral'
          ? styles.statusTextNeutral
          : styles.statusText;

  return (
    <View style={ui.panel}>
      <View style={styles.panelHeader}>
        <View style={styles.heading}>
          {icon}
          <Text accessibilityRole="header" style={[ui.heading, { flex: 1 }]}>
            {heading}
          </Text>
        </View>
        {!!badge && (
          <View style={pillStyle}>
            <Text accessibilityLiveRegion="polite" numberOfLines={1} style={textStyle}>
              {badge}
            </Text>
          </View>
        )}
      </View>
      {children}
    </View>
  );
}

export default function Library() {
  const router = useRouter();
  const navigation = useNavigation();
  const listRef = useRef<FlatList<LibraryEntry>>(null);

  useEffect(() => {
    return subscribeActiveTabPress(navigation, () => {
      listRef.current?.scrollToOffset({ offset: 0, animated: true });
    });
  }, [navigation]);
  const { items, ready, error: savedError, load, merge, replace: replaceStories } = useSaved();
  const { status, mode, problem, check, download, setMode } = useModel();
  const { configured, status: connection, initialize, mark, remove, replace } = useConnection();
  const spaceAt = useNews((s) => s.space.updated);
  const youtubeAt = useNews((s) => s.youtube.updated);
  const clearFeed = useNews((s) => s.clear);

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
  const timestampNotes = useResearch((s) => s.timestampNotes);
  const quota = useResearch((s) => s.quota);
  const dailyReminderEnabled = useResearch((s) => s.dailyReminderEnabled);
  const setDailyReminderEnabled = useResearch((s) => s.setDailyReminderEnabled);
  const reminderHour = useResearch((s) => s.dailyReminderHour);
  const setDailyReminderHour = useResearch((s) => s.setDailyReminderHour);
  const exportBackup = useResearch((s) => s.exportBackup);
  const importBackup = useResearch((s) => s.importBackup);

  const [libQuery, setLibQuery] = useState('');
  const [libTab, setLibTab] = useState<FilterTab>('all');
  const [tagFilter, setTagFilter] = useState<'' | ProductionTag>('');
  const [projectFilter, setProjectFilter] = useState('');
  const [playingVideo, setPlayingVideo] = useState<Video | null>(null);
  const [copiedVideoId, setCopiedVideoId] = useState('');
  const [projectPickerItem, setProjectPickerItem] = useState<{
    kind: 'story' | 'video';
    itemId: string;
    itemTitle: string;
  } | null>(null);

  const [newProjectTitle, setNewProjectTitle] = useState('');
  const [copiedProjectId, setCopiedProjectId] = useState('');
  const [packingProjectId, setPackingProjectId] = useState('');
  const [packProgress, setPackProgress] = useState('');

  const [glossarySource, setGlossarySource] = useState('');
  const [glossaryTarget, setGlossaryTarget] = useState('');

  const [key, setKey] = useState('');
  const [keyBusy, setKeyBusy] = useState('');
  const [keyError, setKeyError] = useState('');
  const [cacheState, setCacheState] = useState('');
  const [cacheBusy, setCacheBusy] = useState(false);
  const [optimizing, setOptimizing] = useState(false);
  const [storageReport, setStorageReport] = useState<StorageReport | null>(null);
  const [resourcesError, setResourcesError] = useState('');

  const [showImport, setShowImport] = useState(false);
  const [importDraft, setImportDraft] = useState('');
  const [importMode, setImportMode] = useState<'merge' | 'replace'>('merge');
  const [backupMessage, setBackupMessage] = useState('');
  const [backupError, setBackupError] = useState('');
  const [reminderMessage, setReminderMessage] = useState('');

  const refreshStorageReport = useCallback(() => {
    void getStorageReport()
      .then((report) => setStorageReport(report))
      .catch(() => undefined);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
      void loadResearch();
      void check();
      refreshStorageReport();
      void initialize().catch(() => {
        setKeyError('Could not read the saved key.');
      });
    }, [load, loadResearch, check, initialize, refreshStorageReport]),
  );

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

  const handleCreateProject = () => {
    const clean = newProjectTitle.trim();
    if (!clean) return;
    createProject(clean);
    setNewProjectTitle('');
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
    });
    try {
      await Clipboard.setStringAsync(md);
      if (share && Platform.OS !== 'web') {
        await Share.share({ message: md, title: project.name }).catch(() => undefined);
      }
      setCopiedProjectId(projectId);
      setTimeout(() => setCopiedProjectId(''), 2200);
    } catch {
      setPackProgress('Could not copy project Markdown to clipboard.');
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

  const handleExportBackup = async () => {
    setBackupError('');
    setBackupMessage('');
    try {
      const json = exportBackup(items);
      await Clipboard.setStringAsync(json);
      if (Platform.OS === 'web' && typeof document !== 'undefined') {
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = `mohsen-scout-backup-${todayKey()}.json`;
        anchor.click();
        URL.revokeObjectURL(url);
        setBackupMessage('Backup file downloaded & copied to clipboard.');
      } else {
        await Share.share({ message: json, title: 'MOHSEN SCOUT Backup' }).catch(() => undefined);
        setBackupMessage('Backup JSON shared & copied to clipboard.');
      }
    } catch {
      setBackupError('Could not export backup.');
    }
  };

  const handlePackProject = async (projectId: string) => {
    if (packingProjectId) return;
    const project = projects.find((p) => p.id === projectId);
    if (!project) return;
    const projectStories = items.filter((s) => project.storyIds.includes(s.id));
    if (!projectStories.length) {
      setPackProgress('Link at least one story to download an offline pack.');
      return;
    }
    setPackingProjectId(projectId);
    setPackProgress(`Packing 0/${projectStories.length}...`);
    try {
      const result = await downloadProjectOfflinePack(projectStories, (progress) => {
        setPackProgress(`Packing ${progress.done}/${progress.total}...`);
      });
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
      setPackProgress('Could not finish downloading the offline pack.');
    } finally {
      setPackingProjectId('');
    }
  };

  const handleImportBackup = async () => {
    setBackupError('');
    setBackupMessage('');
    if (!importDraft.trim()) {
      setBackupError('Paste a backup JSON first.');
      return;
    }
    try {
      const restoredStories = await importBackup(importDraft.trim(), importMode);
      if (importMode === 'replace') {
        await replaceStories(restoredStories);
      } else if (restoredStories.length) {
        await merge(restoredStories);
      }
      setImportDraft('');
      setShowImport(false);
      refreshStorageReport();
      setBackupMessage(
        importMode === 'replace'
          ? 'Backup restored (replaced previous data).'
          : 'Backup imported and merged safely.',
      );
    } catch {
      setBackupError('Invalid backup JSON. Check the pasted text and try again.');
    }
  };

  const handleOptimizeStorage = async () => {
    if (optimizing) return;
    setOptimizing(true);
    setCacheState('');
    try {
      const res = await runStorageMaintenance({ force: true });
      refreshStorageReport();
      setCacheState(
        res.removedKeys > 0
          ? `Optimized database: pruned ${res.removedKeys} stale cache ${
              res.removedKeys === 1 ? 'entry' : 'entries'
            } (${formatBytes(res.freedBytes)} freed).`
          : 'Database is already clean and optimized.',
      );
    } catch {
      setCacheState('Could not optimize storage.');
    } finally {
      setOptimizing(false);
    }
  };

  const syncDailyReminder = async (enabled: boolean, hour: number) => {
    setReminderMessage('');
    setDailyReminderHour(hour);
    setDailyReminderEnabled(enabled);
    if (Platform.OS === 'web') {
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
        setReminderMessage(`Daily briefing scheduled for ${String(hour).padStart(2, '0')}:00.`);
      } else {
        await setLocal('Daily Briefing', []);
        setReminderMessage('Daily reminder turned off.');
      }
    } catch {
      setReminderMessage('Could not update notification schedule.');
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
        setKey('');
      } else if (action === 'remove') {
        await remove();
        setKey('');
      } else {
        const current = await getKey();
        if (!current) {
          setKeyError('Save a key first.');
          return;
        }
        try {
          await testKey(current);
          mark('Connected');
        } catch (e) {
          if (invalidKey(e)) mark('Invalid');
          setKeyError(apiProblem(e));
        }
      }
    } catch {
      setKeyError('Could not access the saved API key. Try again.');
    } finally {
      setKeyBusy('');
    }
  };

  const clearCache = async () => {
    if (cacheBusy) return;
    setCacheBusy(true);
    setCacheState('');
    try {
      await load();
      if (!useSaved.getState().ready) throw new Error();
      await clearFeed();
      await clearTranslationCache(useSaved.getState().items);
      clearVideoCache();
      if (Platform.OS !== 'web') {
        await Image.clearDiskCache();
        await Image.clearMemoryCache();
      }
      refreshStorageReport();
      setCacheState('Cache cleared.');
    } catch {
      setCacheState('Could not clear all cached data. Try again.');
    } finally {
      setCacheBusy(false);
    }
  };

  const hasSavedAnything = items.length > 0 || savedVideos.length > 0;
  const isFiltered = Boolean(libQuery.trim() || libTab !== 'all' || tagFilter || projectFilter);
  const quotaToday = quota.date === todayKey() ? quota.used : 0;

  const translationBadge =
    mode === 'online'
      ? 'Online'
      : status === 'Ready'
        ? 'Offline Ready'
        : mode === 'auto'
          ? 'Auto (Online)'
          : status;

  return (
    <SafeAreaView className="px-safe" edges={['top', 'left', 'right']} style={ui.root}>
      <CosmicBackdrop />
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <FlatList
          ref={listRef}
          data={entries}
          keyExtractor={(entry) => entry.key}
          renderItem={({ item }) => (
            <Animated.View entering={FadeIn} exiting={FadeOut}>
              {item.kind === 'story' ? (
                <NewsCard story={item.story} library />
              ) : (
                <View style={styles.videoWrap}>
                  <VideoCard
                    video={item.video}
                    onPlay={() => setPlayingVideo(item.video)}
                    saved
                    onToggleSave={() => toggleSavedVideo(item.video)}
                  />
                  <View style={styles.videoMetaBox}>
                    <View style={ui.wrap}>
                      <Action
                        title={copiedVideoId === item.video.id ? 'Copied brief' : 'Copy Brief'}
                        onPress={() => {
                          void Clipboard.setStringAsync(formatVideoBrief(item.video))
                            .then(() => {
                              setCopiedVideoId(item.video.id);
                              setTimeout(() => setCopiedVideoId(''), 2000);
                            })
                            .catch(() => undefined);
                        }}
                        icon={
                          copiedVideoId === item.video.id ? (
                            <Check size={14} color={ink.live} strokeWidth={1.9} />
                          ) : (
                            <Copy size={14} color={ink.secondary} strokeWidth={1.8} />
                          )
                        }
                      />
                      <Action
                        title="Project"
                        onPress={() =>
                          setProjectPickerItem({
                            kind: 'video',
                            itemId: item.video.id,
                            itemTitle: item.video.title,
                          })
                        }
                        icon={<FolderPlus size={14} color={ink.secondary} strokeWidth={1.8} />}
                      />
                    </View>
                    <AnnotationEditor itemKey={item.key} />
                  </View>
                </View>
              )}
            </Animated.View>
          )}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={ui.frame}
          ItemSeparatorComponent={() => <View style={{ height: 14 }} />}
          ListHeaderComponent={
            <>
              <DeskHeader
                title="Library"
                right={
                  <View style={styles.summaryPill}>
                    <Text numberOfLines={1} style={styles.summaryPillText}>
                      {items.length + savedVideos.length} saved
                    </Text>
                  </View>
                }
              />
              <View style={styles.sectionTitle}>
                <Bookmark color={ink.accent} size={18} strokeWidth={1.85} />
                <Text style={ui.heading}>
                  Research Workbench ({items.length + savedVideos.length})
                </Text>
              </View>
              {hasSavedAnything && (
                <View style={styles.libraryFilters}>
                  <SearchBar
                    value={libQuery}
                    onChange={setLibQuery}
                    placeholder="Search saved stories, videos & notes"
                  />
                  <Choices
                    scrollable
                    choices={[
                      { label: `All (${items.length + savedVideos.length})`, value: 'all' },
                      { label: `Stories (${items.length})`, value: 'stories' },
                      { label: `Videos (${savedVideos.length})`, value: 'videos' },
                    ]}
                    value={libTab}
                    onChange={setLibTab}
                  />
                  <View style={{ marginTop: 8 }}>
                    <Choices<'' | ProductionTag>
                      scrollable
                      choices={[
                        { label: 'All tags', value: '' },
                        ...PRODUCTION_TAGS.map((tag) => ({
                          label: tag,
                          value: tag,
                        })),
                      ]}
                      value={tagFilter}
                      onChange={setTagFilter}
                    />
                  </View>
                  {projects.length > 0 && (
                    <View style={{ marginTop: 8 }}>
                      <Choices
                        scrollable
                        choices={[
                          { label: 'All projects', value: '' },
                          ...projects.map((p) => ({
                            label: `${p.name} (${p.storyIds.length + p.videoIds.length})`,
                            value: p.id,
                          })),
                        ]}
                        value={projectFilter}
                        onChange={setProjectFilter}
                      />
                    </View>
                  )}
                </View>
              )}
            </>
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
          ListFooterComponent={
            <View style={styles.sections}>
              <Panel
                heading="Research Projects"
                badge={`${projects.length}`}
                tone={projects.length > 0 ? 'accent' : 'neutral'}
                icon={<FolderPlus color={ink.accent} size={18} strokeWidth={1.8} />}
              >
                <View style={styles.inlineRow}>
                  <TextInput
                    value={newProjectTitle}
                    onChangeText={setNewProjectTitle}
                    placeholder="New video project (e.g. JWST Deep Dive)"
                    placeholderTextColor={ink.quiet}
                    style={styles.textInput}
                    returnKeyType="done"
                    onSubmitEditing={handleCreateProject}
                  />
                  <Action
                    title="Create"
                    primary
                    onPress={handleCreateProject}
                    icon={<Plus size={14} color={ink.black} strokeWidth={2} />}
                  />
                </View>
                {projects.length > 0 ? (
                  <View style={styles.listStack}>
                    {projects.map((project) => {
                      const count = project.storyIds.length + project.videoIds.length;
                      return (
                        <View key={project.id} style={styles.projectRow}>
                          <View style={{ flex: 1, gap: 2 }}>
                            <Text style={styles.projectTitle}>{project.name}</Text>
                            <Text style={ui.small}>
                              {count === 1 ? '1 linked item' : `${count} linked items`}
                            </Text>
                          </View>
                          <View style={styles.rowActions}>
                            <Action
                              title={copiedProjectId === project.id ? 'Copied' : 'Markdown'}
                              onPress={() => void handleExportProject(project.id, false)}
                              icon={
                                copiedProjectId === project.id ? (
                                  <Check size={13} color={ink.live} strokeWidth={2} />
                                ) : (
                                  <Copy size={13} color={ink.secondary} strokeWidth={1.8} />
                                )
                              }
                            />
                            {project.storyIds.length > 0 && (
                              <PressableFeedback
                                accessibilityRole="button"
                                accessibilityLabel={`Download offline pack for ${project.name}`}
                                isDisabled={Boolean(packingProjectId)}
                                onPress={() => void handlePackProject(project.id)}
                                style={styles.iconBtn}
                              >
                                <HardDriveDownload
                                  size={14}
                                  color={
                                    packingProjectId === project.id ? ink.live : ink.accent
                                  }
                                  strokeWidth={1.8}
                                />
                              </PressableFeedback>
                            )}
                            {Platform.OS !== 'web' && (
                              <PressableFeedback
                                accessibilityRole="button"
                                accessibilityLabel={`Share ${project.name}`}
                                onPress={() => void handleExportProject(project.id, true)}
                                style={styles.iconBtn}
                              >
                                <Share2 size={14} color={ink.accent} strokeWidth={1.8} />
                              </PressableFeedback>
                            )}
                            <PressableFeedback
                              accessibilityRole="button"
                              accessibilityLabel={`Delete ${project.name}`}
                              onPress={() => {
                                if (projectFilter === project.id) setProjectFilter('');
                                deleteProject(project.id);
                              }}
                              style={styles.iconBtn}
                            >
                              <Trash2 size={14} color={ink.danger} strokeWidth={1.8} />
                            </PressableFeedback>
                          </View>
                        </View>
                      );
                    })}
                  </View>
                ) : (
                  <Text style={ui.small}>
                    Group multiple stories and YouTube videos into one project and export a unified
                    Markdown script brief.
                  </Text>
                )}
                {!!packProgress && <Text style={styles.successText}>{packProgress}</Text>}
              </Panel>

              <Panel
                heading="Translation Glossary"
                badge={`${glossary.length} terms`}
                tone="neutral"
                icon={<BookOpenText color={ink.accent} size={18} strokeWidth={1.8} />}
              >
                <View style={styles.glossaryForm}>
                  <TextInput
                    value={glossarySource}
                    onChangeText={setGlossarySource}
                    placeholder="English term (e.g. Exoplanet)"
                    placeholderTextColor={ink.quiet}
                    style={styles.textInput}
                  />
                  <TextInput
                    value={glossaryTarget}
                    onChangeText={setGlossaryTarget}
                    placeholder="Persian or keep English (e.g. سیاره فراخورشیدی)"
                    placeholderTextColor={ink.quiet}
                    style={styles.textInput}
                    returnKeyType="done"
                    onSubmitEditing={handleAddGlossary}
                  />
                  <View style={ui.wrap}>
                    <Action
                      title="Add term"
                      primary
                      onPress={handleAddGlossary}
                      icon={<Plus size={14} color={ink.black} strokeWidth={2} />}
                    />
                  </View>
                </View>
                {glossary.length > 0 && (
                  <View style={styles.listStack}>
                    {glossary.map((entry) => (
                      <View key={entry.id} style={styles.glossaryRow}>
                        <Text style={styles.glossarySource}>{entry.source}</Text>
                        <Text style={styles.glossaryArrow}>→</Text>
                        <Text style={styles.glossaryTarget}>{entry.target}</Text>
                        <PressableFeedback
                          accessibilityRole="button"
                          accessibilityLabel={`Remove ${entry.source}`}
                          onPress={() => removeGlossaryEntry(entry.id)}
                          hitSlop={8}
                        >
                          <Trash2 size={14} color={ink.quiet} strokeWidth={1.8} />
                        </PressableFeedback>
                      </View>
                    ))}
                  </View>
                )}
              </Panel>

              <Panel
                heading="Persian Translation"
                badge={translationBadge}
                tone={status === 'Ready' ? 'live' : status === 'Error' ? 'amber' : 'accent'}
                icon={<Languages color={ink.accent} size={18} strokeWidth={1.8} />}
              >
                <Choices
                  label="Translation Engine"
                  choices={translationModes}
                  value={mode}
                  onChange={(nextMode) => void setMode(nextMode)}
                />
                <Text style={ui.small}>
                  {mode === 'auto'
                    ? 'Uses the on-device offline pack when installed, and automatically falls back to online neural translation with local offline caching.'
                    : mode === 'online'
                      ? 'Translates via online neural translation and saves results locally for offline reading.'
                      : 'Uses only the on-device Android ML Kit Persian language pack.'}
                </Text>

                {nativeOfflineAvailable && (
                  <>
                    {status === 'Error' ? (
                      <ErrorText>{problem}</ErrorText>
                    ) : status !== 'Ready' ? (
                      <Text style={ui.small}>
                        Offline pack status: {status}. Optional (~35 MB download via Google ML Kit).
                      </Text>
                    ) : (
                      <Text style={ui.small}>On-device offline Persian pack is installed.</Text>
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
              </Panel>

              <Panel
                heading="Backup & Transfer"
                icon={<Download color={ink.accent} size={18} strokeWidth={1.8} />}
              >
                <Text style={ui.small}>
                  Export or import your saved stories, saved videos, projects, glossary, timestamp
                  notes, tags, watchlist, and custom sources as JSON.
                </Text>
                {!!backupMessage && <Text style={styles.successText}>{backupMessage}</Text>}
                {!!backupError && <ErrorText>{backupError}</ErrorText>}
                <View style={ui.wrap}>
                  <Action
                    title="Export JSON"
                    primary
                    onPress={() => void handleExportBackup()}
                    icon={<Upload size={14} color={ink.black} strokeWidth={1.9} />}
                  />
                  <Action
                    title={showImport ? 'Hide import' : 'Import JSON'}
                    onPress={() => setShowImport((v) => !v)}
                    icon={<Download size={14} color={ink.secondary} strokeWidth={1.8} />}
                  />
                </View>
                {showImport && (
                  <View style={styles.importBox}>
                    <Choices<'merge' | 'replace'>
                      label="Import mode"
                      choices={[
                        { label: 'Merge safely', value: 'merge' },
                        { label: 'Replace all', value: 'replace' },
                      ]}
                      value={importMode}
                      onChange={setImportMode}
                    />
                    <TextInput
                      value={importDraft}
                      onChangeText={setImportDraft}
                      placeholder="Paste exported backup JSON here..."
                      placeholderTextColor={ink.quiet}
                      multiline
                      style={styles.importInput}
                    />
                    <View style={ui.wrap}>
                      <Action
                        title={importMode === 'replace' ? 'Replace with Backup' : 'Merge Backup'}
                        primary
                        onPress={() => void handleImportBackup()}
                      />
                    </View>
                  </View>
                )}
              </Panel>

              <Panel
                heading="API Connections"
                badge={connection}
                tone={
                  connection === 'Connected'
                    ? 'live'
                    : connection === 'Invalid'
                      ? 'amber'
                      : 'neutral'
                }
                icon={<KeyRound color={ink.accent} size={18} strokeWidth={1.8} />}
              >
                <Text style={ui.small}>
                  Daily YouTube API quota estimate: {quotaToday.toLocaleString()} / 10,000 units
                </Text>
                <TextField>
                  <Label>
                    <Text style={ui.label}>YouTube Data API Key</Text>
                  </Label>
                  <Input
                    style={styles.keyInput}
                    value={key}
                    placeholder={configured ? 'Enter a replacement key' : 'Enter your API key'}
                    placeholderTextColor={ink.quiet}
                    onChangeText={setKey}
                    secureTextEntry
                    autoCorrect={false}
                    autoCapitalize="none"
                  />
                </TextField>
                {webSession && (
                  <Text style={ui.small}>
                    The browser keeps your key only until you close or reload the app.
                  </Text>
                )}
                {!!keyError && <ErrorText>{keyError}</ErrorText>}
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
              </Panel>

              <Panel
                heading="Daily Briefing Reminder"
                badge={dailyReminderEnabled ? `${String(reminderHour).padStart(2, '0')}:00` : 'Off'}
                tone={dailyReminderEnabled ? 'live' : 'neutral'}
                icon={<Bell color={ink.accent} size={18} strokeWidth={1.8} />}
              >
                <View style={styles.switchRow}>
                  <Text style={[ui.text, { flex: 1 }]}>Local daily space news reminder</Text>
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
              </Panel>

              <Panel
                heading="Database & App Settings"
                badge={
                  storageReport
                    ? `${formatBytes(storageReport.totalBytes)} · ${
                        storageReport.health === 'healthy' ? 'Healthy' : 'Optimize'
                      }`
                    : undefined
                }
                tone={storageReport?.health === 'heavy' ? 'amber' : 'live'}
                icon={<Database color={ink.accent} size={18} strokeWidth={1.8} />}
              >
                <Text style={ui.text}>Version {Constants.expoConfig?.version ?? '1.0.1'}</Text>
                <Text style={ui.small}>
                  Space News: {spaceAt ? prettyDate(spaceAt) : 'Not synced'}
                  {'\n'}YouTube News: {youtubeAt ? prettyDate(youtubeAt) : 'Not synced'}
                </Text>
                {storageReport && (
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
                      <Text style={styles.storageCellLabel}>Articles ({storageReport.articleCount})</Text>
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
                  </View>
                )}
                <Text style={ui.small}>
                  Automatic daily maintenance prunes stale caches while protecting saved stories,
                  notes, and project offline packs.
                </Text>
                {!!cacheState && (
                  <Text
                    style={
                      cacheState.startsWith('Could not') ? ui.error : styles.successText
                    }
                  >
                    {cacheState}
                  </Text>
                )}
                {!!resourcesError && <ErrorText>{resourcesError}</ErrorText>}
                <View style={ui.wrap}>
                  <Action
                    title="Optimize DB"
                    primary
                    onPress={() => void handleOptimizeStorage()}
                    busy={optimizing}
                    icon={<Sparkles size={14} color={ink.black} strokeWidth={1.9} />}
                  />
                  <Action title="Clear cache" onPress={() => void clearCache()} busy={cacheBusy} />
                  <Action
                    title="Creator resources"
                    icon={<ExternalLink size={14} color={ink.secondary} strokeWidth={1.8} />}
                    onPress={() => {
                      setResourcesError('');
                      void openLink('https://support.google.com/youtube/').catch(() => {
                        setResourcesError('Could not open creator resources.');
                      });
                    }}
                  />
                </View>
              </Panel>
            </View>
          }
        />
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
  );
}

const styles = StyleSheet.create({
  sectionTitle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
  },
  libraryFilters: {
    marginBottom: 16,
  },
  videoWrap: {
    gap: 8,
  },
  videoMetaBox: {
    backgroundColor: ink.panel,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: ink.line,
    padding: 12,
    gap: 6,
  },
  sections: { gap: 16, marginTop: 24 },
  panelHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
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
    minHeight: 40,
    backgroundColor: ink.raised,
    borderColor: ink.lineStrong,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    color: ink.text,
    fontSize: 13,
  },
  listStack: {
    gap: 8,
  },
  projectRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 11,
    borderRadius: 13,
    backgroundColor: ink.surfaceSoft,
    borderWidth: 1,
    borderColor: ink.line,
  },
  projectTitle: {
    color: ink.text,
    fontSize: 13.5,
    fontWeight: '700',
  },
  rowActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.lineStrong,
  },
  glossaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 11,
    backgroundColor: ink.surfaceSoft,
    borderWidth: 1,
    borderColor: ink.line,
  },
  glossarySource: {
    color: ink.accent,
    fontSize: 12.5,
    fontWeight: '700',
  },
  glossaryArrow: {
    color: ink.quiet,
    fontSize: 12,
  },
  glossaryTarget: {
    flex: 1,
    color: ink.text,
    fontSize: 12.5,
    fontWeight: '600',
  },
  statusPill: {
    backgroundColor: ink.accentSoft,
    borderWidth: 1,
    borderColor: ink.accentBorder,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  statusPillLive: {
    backgroundColor: ink.liveSoft,
    borderWidth: 1,
    borderColor: ink.liveBorder,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  statusPillAmber: {
    backgroundColor: ink.amberSoft,
    borderWidth: 1,
    borderColor: ink.amberBorder,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  statusPillNeutral: {
    backgroundColor: ink.surfaceSoft,
    borderWidth: 1,
    borderColor: ink.lineStrong,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  statusText: { color: ink.accent, fontSize: 11, fontWeight: '700' },
  statusTextLive: { color: ink.live, fontSize: 11, fontWeight: '700' },
  statusTextAmber: { color: ink.amber, fontSize: 11, fontWeight: '700' },
  statusTextNeutral: { color: ink.secondary, fontSize: 11, fontWeight: '700' },
  summaryPill: {
    height: 30,
    paddingHorizontal: 11,
    borderRadius: 999,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.lineStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  summaryPillText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: ink.secondary,
  },
  keyInput: {
    minHeight: 44,
    backgroundColor: ink.raised,
    borderColor: ink.lineStrong,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    color: ink.text,
  },
  successText: {
    color: ink.live,
    fontSize: 12,
    fontWeight: '600',
  },
  importBox: {
    gap: 8,
    marginTop: 4,
  },
  importInput: {
    minHeight: 90,
    backgroundColor: ink.raised,
    borderColor: ink.lineStrong,
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    color: ink.text,
    fontSize: 12,
    textAlignVertical: 'top',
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
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.line,
    gap: 3,
  },
  storageCellLabel: {
    color: ink.quiet,
    fontSize: 11,
    fontWeight: '600',
  },
  storageCellVal: {
    color: ink.text,
    fontSize: 13.5,
    fontWeight: '700',
  },
});
