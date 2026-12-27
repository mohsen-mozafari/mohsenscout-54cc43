import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { useFocusEffect, useLocalSearchParams, useNavigation, useRouter } from 'expo-router';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  FolderPlus,
  HardDriveDownload,
  Share2,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react-native';
import * as Clipboard from 'expo-clipboard';
import { PressableFeedback } from 'heroui-native';
import {
  ActivityIndicator,
  I18nManager,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Share,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { subscribeActiveTabPress } from '@/lib/navigation';
import {
  Action,
  displayFaText,
  ErrorBanner,
  hasPersianScript,
  ui,
} from '@/components/scout/DeskUI';
import { SettingsGearButton } from '@/components/scout/SettingsGearButton';
import { useConnection } from '@/lib/scout/connection';
import { computeResearchIdentityFingerprintFromPrefs } from '@/lib/scout/external-research-package';
import { useNews, useSaved } from '@/lib/scout/news-store';
import { cancelPipelineRun, usePipelineRuntime } from '@/lib/scout/pipeline-runtime-store';
import {
  assessWorkspaceBrainState,
  resolveActiveProjectTopicAndBrief,
} from '@/lib/scout/research-brain';
import { formatProjectMarkdown, useResearch } from '@/lib/scout/research-store';
import { downloadProjectOfflinePack } from '@/lib/scout/storage-manager';
import { faFont } from '@/lib/scout/theme';
import { createThemedStyles, useScoutPalette } from '@/lib/scout/use-theme';

const projectBrainCache = new Map<
  string,
  {
    name: string;
    description: string | undefined;
    storyCount: number;
    videoCount: number;
    prefs: unknown;
    session: unknown;
    hasYtKey: boolean;
    isAndroid: boolean;
    lastSearch: unknown;
    lastRadar: unknown;
    lastPython: unknown;
    lastChannel: unknown;
    value: ReturnType<typeof assessWorkspaceBrainState>;
  }
>();

export default function ProjectsScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const { openSettings } = useLocalSearchParams<{ openSettings?: string }>();
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const isWide = windowWidth >= 860;
  const scrollRef = useRef<ComponentRef<typeof ScrollView>>(null);

  useFocusEffect(
    useCallback(() => {
      if (openSettings === '1') {
        router.replace({
          pathname: '/tools-settings',
          params: { tab: 'settings', panel: 'api' },
        });
      }
    }, [openSettings, router]),
  );

  useEffect(() => {
    return subscribeActiveTabPress(navigation, () => {
      scrollRef.current?.scrollTo({ y: 0, animated: true });
    });
  }, [navigation]);

  const items = useSaved((s) => s.items);
  const load = useSaved((s) => s.load);

  const configured = useConnection((s) => s.configured);
  const connection = useConnection((s) => s.status);
  const initialize = useConnection((s) => s.initialize);

  const spaceItems = useNews((s) => s.space.items);
  const youtubeItems = useNews((s) => s.youtube.items);

  const loadResearch = useResearch((s) => s.load);
  const savedVideos = useResearch((s) => s.savedVideos);
  const annotations = useResearch((s) => s.annotations);
  const projects = useResearch((s) => s.projects);
  const createProject = useResearch((s) => s.createProject);
  const deleteProject = useResearch((s) => s.deleteProject);
  const researchSessionsByProject = useResearch((s) => s.researchSessionsByProject);
  const pipelineRuntimeByProject = usePipelineRuntime((s) => s.byProject);
  const activeRunsByProject = usePipelineRuntime((s) => s.activeRunsByProject);
  const activeRunsList = useMemo(
    () => Object.values(activeRunsByProject).sort((a, b) => a.startedAt - b.startedAt),
    [activeRunsByProject],
  );
  const projectStudioPrefsByProject = useResearch((s) => s.projectStudioPrefsByProject);
  const setProjectStudioPrefs = useResearch((s) => s.setProjectStudioPrefs);
  const glossary = useResearch((s) => s.glossary);
  const lastSearchSession = useResearch((s) => s.lastSearch);
  const lastRadarSearch = useResearch((s) => s.lastRadarSearch);
  const lastPythonScout = useResearch((s) => s.lastPythonScout);
  const lastChannelAnalysis = useResearch((s) => s.lastChannelAnalysis);
  const timestampNotes = useResearch((s) => s.timestampNotes);
  const themeMode = useResearch((s) => s.themeMode);
  const storageError = useResearch((s) => s.storageError);
  const retryPersist = useResearch((s) => s.retryPersist);

  const palette = useScoutPalette();
  const styles = getStyles(themeMode);
  const packAbortRef = useRef<AbortController | null>(null);

  const [newProjectTitle, setNewProjectTitle] = useState('');
  const [newProjectBrief, setNewProjectBrief] = useState('');
  const [showBriefInput, setShowBriefInput] = useState(false);
  const [startManualMode, setStartManualMode] = useState(false);
  const [confirmDeleteProjectId, setConfirmDeleteProjectId] = useState('');
  const [copiedProjectId, setCopiedProjectId] = useState('');
  const [packingProjectId, setPackingProjectId] = useState('');
  const [packProgress, setPackProgress] = useState('');
  const [packError, setPackError] = useState('');

  const [isScreenFocused, setIsScreenFocused] = useState(true);
  const mountedRef = useRef(true);
  const copiedProjectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [brainInputs, setBrainInputs] = useState(() => ({
    projects,
    projectStudioPrefsByProject,
    researchSessionsByProject,
    configured,
    lastSearchSession,
    lastRadarSearch,
    lastPythonScout,
    lastChannelAnalysis,
  }));

  useEffect(() => {
    if (!isScreenFocused) return undefined;
    const timer = setTimeout(() => {
      setBrainInputs({
        projects,
        projectStudioPrefsByProject,
        researchSessionsByProject,
        configured,
        lastSearchSession,
        lastRadarSearch,
        lastPythonScout,
        lastChannelAnalysis,
      });
    }, 0);
    return () => clearTimeout(timer);
  }, [
    isScreenFocused,
    projects,
    projectStudioPrefsByProject,
    researchSessionsByProject,
    configured,
    lastSearchSession,
    lastRadarSearch,
    lastPythonScout,
    lastChannelAnalysis,
  ]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      packAbortRef.current?.abort();
      packAbortRef.current = null;
      if (copiedProjectTimerRef.current) clearTimeout(copiedProjectTimerRef.current);
    };
  }, []);

  useFocusEffect(
    useCallback(() => {
      setIsScreenFocused(true);
      void load();
      void loadResearch();
      const timer = setTimeout(() => {
        void initialize().catch(() => undefined);
      }, 0);
      return () => {
        setIsScreenFocused(false);
        clearTimeout(timer);
      };
    }, [load, loadResearch, initialize]),
  );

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

  const totalSaved = items.length + savedVideos.length;
  const bottomPad = Math.max(insets.bottom, 16) + 92;
  const radarCount = lastRadarSearch?.items.length ?? 0;
  const pythonCount = lastPythonScout?.response.ok ? lastPythonScout.response.rows.length : 0;
  const channelCount = lastChannelAnalysis?.dataset.videos.length ?? 0;
  const searchCount = lastSearchSession?.items.length ?? 0;

  const projectBrains = useMemo(() => {
    const {
      projects: activeProjects,
      projectStudioPrefsByProject: activePrefsMap,
      researchSessionsByProject: activeSessionsMap,
      configured: activeConfigured,
      lastSearchSession: activeSearch,
      lastRadarSearch: activeRadar,
      lastPythonScout: activePython,
      lastChannelAnalysis: activeChannel,
    } = brainInputs;
    const map: Record<string, ReturnType<typeof assessWorkspaceBrainState>> = {};
    const tabCaches = {
      lastSearch: activeSearch,
      lastRadar: activeRadar,
      lastPython: activePython,
      lastChannel: activeChannel,
    };
    const isAndroid = Platform.OS === 'android';
    for (const p of activeProjects) {
      const savedPrefs = activePrefsMap[p.id];
      const savedSession = activeSessionsMap[p.id];
      const prevEntry = projectBrainCache.get(p.id);
      if (
        prevEntry &&
        prevEntry.name === p.name &&
        prevEntry.description === p.description &&
        prevEntry.storyCount === p.storyIds.length &&
        prevEntry.videoCount === p.videoIds.length &&
        prevEntry.prefs === savedPrefs &&
        prevEntry.session === savedSession &&
        prevEntry.hasYtKey === activeConfigured &&
        prevEntry.isAndroid === isAndroid &&
        prevEntry.lastSearch === activeSearch &&
        prevEntry.lastRadar === activeRadar &&
        prevEntry.lastPython === activePython &&
        prevEntry.lastChannel === activeChannel
      ) {
        map[p.id] = prevEntry.value;
        continue;
      }
      const { topic: topicForFp, brief: briefForFp } = resolveActiveProjectTopicAndBrief(
        p,
        savedPrefs,
      );
      const fp = computeResearchIdentityFingerprintFromPrefs({
        projectId: p.id,
        topic: topicForFp,
        brief: briefForFp,
        prefs: savedPrefs ?? {
          promptSourceMode: 'research',
          persianStyle: 'natural',
          includeProjectLinksInManual: false,
          customFocus: '',
          selectedAngle: '',
          manualTopic: p.name,
          manualBrief: p.description ?? '',
        },
      });
      const value = assessWorkspaceBrainState({
        project: p,
        prefs: savedPrefs,
        session: savedSession,
        currentFingerprint: fp,
        isAndroid,
        hasYtKey: activeConfigured,
        tabCaches,
      });
      projectBrainCache.set(p.id, {
        name: p.name,
        description: p.description,
        storyCount: p.storyIds.length,
        videoCount: p.videoIds.length,
        prefs: savedPrefs,
        session: savedSession,
        hasYtKey: activeConfigured,
        isAndroid,
        lastSearch: activeSearch,
        lastRadar: activeRadar,
        lastPython: activePython,
        lastChannel: activeChannel,
        value,
      });
      map[p.id] = value;
    }
    const activeIds = new Set(activeProjects.map((p) => p.id));
    for (const id of projectBrainCache.keys()) {
      if (!activeIds.has(id)) projectBrainCache.delete(id);
    }
    return map;
  }, [brainInputs]);

  const featuredStripProject = useMemo(
    () =>
      projects.find((p) => projectStudioPrefsByProject[p.id]?.promptSourceMode !== 'manual') ??
      projects[0] ??
      null,
    [projects, projectStudioPrefsByProject],
  );
  const featuredStripBrain = featuredStripProject ? projectBrains[featuredStripProject.id] : null;

  return (
    <View style={styles.screen}>
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
        <KeyboardAvoidingView
          style={styles.safeArea}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <ScrollView
            ref={scrollRef}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            contentContainerStyle={[
              styles.list,
              ui.screenFrame,
              isWide && styles.projectsWideFrame,
              { paddingBottom: bottomPad },
            ]}
          >
            {/* Clean Projects-only Top Header */}
            <View style={styles.topChrome}>
              <View style={styles.titleRow}>
                <View style={styles.titleGroup}>
                  <Text accessibilityRole="header" style={styles.title}>
                    Projects
                  </Text>
                  <Text numberOfLines={1} style={styles.headerMeta}>
                    {projects.length === 1 ? '1 workspace' : `${projects.length} workspaces`} ·{' '}
                    {totalSaved} saved
                  </Text>
                </View>
                <SettingsGearButton />
              </View>

              {!!storageError && (
                <View style={styles.storageAlert}>
                  <Text style={styles.storageAlertText}>{storageError}</Text>
                  <Action title="Retry save" onPress={() => void retryPersist()} />
                </View>
              )}
            </View>

            <View style={styles.sectionStack}>
              {/* Streamlined New Project Composer */}
              <View style={styles.composerCard}>
                <View style={styles.composerHead}>
                  <View style={styles.composerTitleGroup}>
                    <FolderPlus size={16} color={palette.accent} strokeWidth={2} />
                    <Text accessibilityRole="header" style={styles.composerTitle}>
                      New project
                    </Text>
                  </View>
                  <View style={styles.modeSwitch}>
                    <PressableFeedback
                      accessibilityRole="tab"
                      accessibilityState={{ selected: !startManualMode }}
                      onPress={() => setStartManualMode(false)}
                      style={[
                        styles.modeSwitchItem,
                        !startManualMode && styles.modeSwitchItemActive,
                      ]}
                    >
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.modeSwitchText,
                          !startManualMode && styles.modeSwitchTextActive,
                        ]}
                      >
                        4-Engine
                      </Text>
                    </PressableFeedback>
                    <PressableFeedback
                      accessibilityRole="tab"
                      accessibilityState={{ selected: startManualMode }}
                      onPress={() => setStartManualMode(true)}
                      style={[styles.modeSwitchItem, startManualMode && styles.modeSwitchItemAmber]}
                    >
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.modeSwitchText,
                          startManualMode && styles.modeSwitchTextAmber,
                        ]}
                      >
                        Manual
                      </Text>
                    </PressableFeedback>
                  </View>
                </View>

                <View style={[styles.composerInputRow, isWide && styles.composerInputRowWide]}>
                  <TextInput
                    value={newProjectTitle}
                    onChangeText={setNewProjectTitle}
                    placeholder="Topic or video title (e.g. JWST Deep Dive)"
                    placeholderTextColor={palette.quiet}
                    style={[
                      styles.composerInput,
                      isWide && { flex: 1 },
                      hasPersianScript(newProjectTitle) && styles.glossaryTargetFa,
                    ]}
                    returnKeyType={showBriefInput ? 'next' : 'done'}
                    onSubmitEditing={() => handleCreateProject(!showBriefInput)}
                  />
                  {isWide && (
                    <Action
                      title="Create & Open"
                      primary
                      disabled={!newProjectTitle.trim()}
                      onPress={() => handleCreateProject(true)}
                      icon={<Sparkles size={13} color={palette.black} strokeWidth={2} />}
                    />
                  )}
                </View>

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
                      {showBriefInput ? 'Hide brief' : 'Add brief / angle'}
                    </Text>
                  </PressableFeedback>
                  <View style={styles.composerActions}>
                    <Action
                      title="Save"
                      disabled={!newProjectTitle.trim()}
                      onPress={() => handleCreateProject(false)}
                    />
                    {!isWide && (
                      <Action
                        title="Create & Open"
                        primary
                        disabled={!newProjectTitle.trim()}
                        onPress={() => handleCreateProject(true)}
                        icon={<Sparkles size={13} color={palette.black} strokeWidth={2} />}
                      />
                    )}
                  </View>
                </View>
              </View>

              {!!packError && <ErrorBanner>{packError}</ErrorBanner>}
              {!!packProgress && <Text style={styles.successText}>{packProgress}</Text>}

              {activeRunsList.length > 0 && (
                <View style={styles.activeRunsStrip}>
                  <Text style={[styles.activeRunsHeading, styles.faRtlInline]}>
                    {displayFaText(`${activeRunsList.length} تحقیق همزمان در پس‌زمینه فعال است:`)}
                  </Text>
                  <View style={styles.activeRunsRow}>
                    {activeRunsList.map((run) => {
                      const runProject = projects.find((p) => p.id === run.projectId);
                      const runLabel = runProject?.name || run.topic || 'پروژه تحقیق';
                      const runFa = hasPersianScript(runLabel);
                      const metaFa =
                        run.status === 'cancelling'
                          ? 'در حال لغو…'
                          : run.status === 'queued'
                            ? `در صف · ${run.completedCount}/${run.totalCount}`
                            : `${run.completedCount}/${run.totalCount}`;
                      return (
                        <View key={`bg-run-${run.projectId}`} style={styles.activeRunChip}>
                          <PressableFeedback
                            accessibilityRole="button"
                            accessibilityLabel={`Open running project ${runLabel}`}
                            onPress={() => {
                              router.push({
                                pathname: '/project-prompt',
                                params: { projectId: run.projectId },
                              });
                            }}
                            style={styles.activeRunChipMain}
                          >
                            <ActivityIndicator
                              size="small"
                              color={
                                run.status === 'cancelling'
                                  ? palette.danger
                                  : run.status === 'queued'
                                    ? palette.amber
                                    : palette.accent
                              }
                            />
                            <Text
                              numberOfLines={1}
                              style={[styles.activeRunTitle, runFa && styles.faRtlInline]}
                            >
                              {runFa ? displayFaText(runLabel) : runLabel}
                            </Text>
                            <Text style={styles.activeRunMeta}>{metaFa}</Text>
                          </PressableFeedback>
                          <PressableFeedback
                            accessibilityRole="button"
                            accessibilityLabel={`Cancel running project ${runLabel}`}
                            hitSlop={6}
                            isDisabled={run.status === 'cancelling'}
                            onPress={() => {
                              cancelPipelineRun(run.projectId);
                            }}
                            style={styles.activeRunCancelBtn}
                          >
                            <X size={12} color={palette.danger} strokeWidth={2.2} />
                          </PressableFeedback>
                        </View>
                      );
                    })}
                  </View>
                </View>
              )}

              {/* Projects List */}
              <View style={styles.sectionBlock}>
                <View style={styles.sectionHeader}>
                  <Text accessibilityRole="header" style={styles.sectionLabel}>
                    Workspaces
                  </Text>
                  <Text style={styles.sectionMeta}>
                    {projects.length === 1 ? '1 project' : `${projects.length} projects`}
                  </Text>
                </View>

                {projects.length > 0 ? (
                  <View style={[styles.projectList, isWide && styles.projectGridWide]}>
                    {projects.map((project) => {
                      const storyCount = project.storyIds.length;
                      const videoCount = project.videoIds.length;
                      const linkedTotal = storyCount + videoCount;
                      const linkedLabel =
                        linkedTotal === 0
                          ? 'No linked items'
                          : `${linkedTotal} saved ${linkedTotal === 1 ? 'item' : 'items'}`;
                      const nameFa = hasPersianScript(project.name);
                      const briefFa = project.description
                        ? hasPersianScript(project.description)
                        : false;
                      const savedSession = researchSessionsByProject[project.id];
                      const isManualProject =
                        projectStudioPrefsByProject[project.id]?.promptSourceMode === 'manual';
                      const brain = projectBrains[project.id];
                      const sessionSourceTotal = savedSession
                        ? savedSession.counts.youtubeAccepted +
                          savedSession.counts.radarAccepted +
                          savedSession.counts.pythonAccepted +
                          savedSession.counts.channelsAccepted +
                          Math.max(
                            savedSession.counts.externalSourcesAccepted,
                            savedSession.audit.webFindings.length,
                          )
                        : 0;
                      const hasCuratedSession =
                        savedSession !== undefined && sessionSourceTotal > 0;

                      const runtime = pipelineRuntimeByProject[project.id];
                      const activeRun = activeRunsByProject[project.id];
                      const isBackgroundRunning = Boolean(activeRun || runtime?.busy);
                      const readinessPct = Math.max(
                        0,
                        Math.min(100, brain?.readinessScore ?? (isManualProject ? 100 : 5)),
                      );
                      const statusLabel = isBackgroundRunning
                        ? activeRun?.status === 'cancelling'
                          ? 'در حال لغو…'
                          : activeRun?.status === 'queued'
                            ? `در صف همزمان (${activeRun.completedCount}/${activeRun.totalCount})`
                            : activeRun
                              ? `در حال اجرا (${activeRun.completedCount}/${activeRun.totalCount})`
                              : runtime?.progress
                                ? `در حال اجرا (${runtime.progress.completedCount}/${runtime.progress.totalCount})`
                                : 'در حال اجرا در پس‌زمینه…'
                        : isManualProject
                          ? 'حالت دستی'
                          : brain?.nextAction.target === 'complete_settings'
                            ? 'نیازمند تنظیمات دستی'
                            : brain?.nextAction.priority === 'ready'
                              ? `آماده پرامپت (${readinessPct}٪)`
                              : hasCuratedSession
                                ? `پژوهش · ${readinessPct}٪`
                                : savedSession
                                  ? `در جریان · ${readinessPct}٪`
                                  : `آماده تحقیق · ${readinessPct}٪`;
                      const statusColor = isBackgroundRunning
                        ? activeRun?.status === 'cancelling'
                          ? palette.danger
                          : activeRun?.status === 'queued'
                            ? palette.amber
                            : palette.accent
                        : isManualProject
                          ? palette.amber
                          : brain?.nextAction.priority === 'ready'
                            ? palette.live
                            : savedSession || (brain?.matchedCacheCount ?? 0) > 0
                              ? palette.amber
                              : palette.quiet;

                      return (
                        <View
                          key={project.id}
                          style={[styles.projectCard, isWide && styles.projectCardWide]}
                        >
                          {/* Top Status + Quiet Utility Row */}
                          <View style={styles.projectTopRow}>
                            <View style={styles.projectStatusInline}>
                              <View style={[styles.statusDot, { backgroundColor: statusColor }]} />
                              <Text
                                numberOfLines={1}
                                style={[
                                  styles.projectStatusText,
                                  styles.faRtlInline,
                                  { color: statusColor },
                                ]}
                              >
                                {statusLabel}
                              </Text>
                            </View>
                            <View style={styles.projectIconRow}>
                              {project.storyIds.length > 0 &&
                                (packingProjectId === project.id ? (
                                  <PressableFeedback
                                    accessibilityRole="button"
                                    accessibilityLabel={`Cancel offline pack download for ${project.name}`}
                                    hitSlop={6}
                                    onPress={handleCancelPack}
                                    style={[
                                      styles.quietIconBtn,
                                      { borderColor: palette.dangerBorder },
                                    ]}
                                  >
                                    <X size={14} color={palette.danger} strokeWidth={2} />
                                  </PressableFeedback>
                                ) : (
                                  <PressableFeedback
                                    accessibilityRole="button"
                                    accessibilityLabel={`Download offline pack for ${project.name}`}
                                    hitSlop={6}
                                    isDisabled={Boolean(packingProjectId)}
                                    onPress={() => void handlePackProject(project.id)}
                                    style={styles.quietIconBtn}
                                  >
                                    <HardDriveDownload
                                      size={14}
                                      color={palette.secondary}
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
                                  style={styles.quietIconBtn}
                                >
                                  <Share2 size={14} color={palette.secondary} strokeWidth={1.85} />
                                </PressableFeedback>
                              )}
                              {confirmDeleteProjectId === project.id ? (
                                <View style={styles.confirmRow}>
                                  <PressableFeedback
                                    accessibilityRole="button"
                                    accessibilityLabel={`Confirm delete ${project.name}`}
                                    hitSlop={6}
                                    onPress={() => {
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
                                  style={styles.quietIconBtn}
                                >
                                  <Trash2 size={14} color={palette.quiet} strokeWidth={1.85} />
                                </PressableFeedback>
                              )}
                            </View>
                          </View>

                          {/* Readiness Progress Hairline */}
                          {!isManualProject && (
                            <View style={styles.progressTrack}>
                              <View
                                style={[
                                  styles.progressFill,
                                  {
                                    width: `${readinessPct}%`,
                                    backgroundColor: statusColor,
                                  },
                                ]}
                              />
                            </View>
                          )}

                          {/* Tappable Project Body */}
                          <PressableFeedback
                            accessibilityRole="button"
                            accessibilityLabel={`Open ${project.name} in prompt studio`}
                            onPress={() =>
                              handleOpenProjectPrompt(
                                project.id,
                                isManualProject ? 'manual' : 'research',
                              )
                            }
                            style={styles.projectBody}
                          >
                            <Text
                              numberOfLines={2}
                              style={[styles.projectTitle, nameFa && styles.glossaryTargetFa]}
                            >
                              {nameFa ? displayFaText(project.name) : project.name}
                            </Text>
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
                            {brain && !isManualProject && (
                              <View style={styles.brainHintBar}>
                                <Text
                                  numberOfLines={1}
                                  style={[styles.projectBrainHint, styles.glossaryTargetFa]}
                                >
                                  {displayFaText(
                                    `${brain.nextAction.labelFa}${brain.matchedCacheCount > 0 ? ` · ${brain.matchedCacheCount} موتور همسو` : ''}`,
                                  )}
                                </Text>
                              </View>
                            )}
                          </PressableFeedback>

                          {/* Clean Bottom Bar */}
                          <View style={styles.projectBottomRow}>
                            <PressableFeedback
                              accessibilityRole="button"
                              accessibilityLabel={`View ${project.name} saved items`}
                              onPress={() =>
                                router.push({
                                  pathname: '/tools-settings',
                                  params: {
                                    tab: 'saved',
                                    projectId: project.id,
                                  },
                                })
                              }
                              style={styles.savedLinkBtn}
                            >
                              <Text numberOfLines={1} style={styles.projectMeta}>
                                {linkedLabel}
                              </Text>
                            </PressableFeedback>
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
                              <Action
                                title="Open Studio"
                                primary
                                onPress={() =>
                                  handleOpenProjectPrompt(
                                    project.id,
                                    isManualProject ? 'manual' : 'research',
                                  )
                                }
                                icon={<Sparkles size={13} color={palette.black} strokeWidth={2} />}
                              />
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
                      Add a topic above to open the research and prompt studio.
                    </Text>
                  </View>
                )}
              </View>

              {/* Workspace Sources & Engines Overview */}
              <View style={styles.sectionBlock}>
                <View style={styles.sectionHeader}>
                  <Text accessibilityRole="header" style={styles.sectionLabel}>
                    Sources & engines
                  </Text>
                  <PressableFeedback
                    accessibilityRole="button"
                    accessibilityLabel="Configure YouTube Data API settings"
                    onPress={() =>
                      router.push({
                        pathname: '/tools-settings',
                        params: { tab: 'settings', panel: 'api' },
                      })
                    }
                  >
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.sectionMeta,
                        configured && connection === 'Connected' && { color: palette.live },
                        !configured && { color: palette.amber },
                      ]}
                    >
                      {configured ? `YouTube API · ${connection}` : 'Setup YouTube API'}
                    </Text>
                  </PressableFeedback>
                </View>
                <View style={[styles.enginesCard, isWide && styles.enginesCardWide]}>
                  <View style={styles.engineGroupCol}>
                    <Text style={styles.engineGroupLabel}>News Desks</Text>
                    <View style={styles.engineRowList}>
                      {(
                        [
                          {
                            key: 'space',
                            label: 'Space News',
                            count: spaceItems.length,
                            href: '/',
                          },
                          {
                            key: 'yt-news',
                            label: 'YouTube News',
                            count: youtubeItems.length,
                            href: '/youtube-news',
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
                            style={styles.engineRowItem}
                          >
                            <View style={[styles.engineDot, loaded && styles.engineDotActive]} />
                            <Text numberOfLines={1} style={styles.engineCellLabel}>
                              {eng.label}
                            </Text>
                            <Text
                              numberOfLines={1}
                              style={[
                                styles.engineRowCount,
                                loaded && styles.engineCellCountActive,
                              ]}
                            >
                              {eng.count}
                            </Text>
                          </PressableFeedback>
                        );
                      })}
                    </View>
                  </View>
                  <View style={isWide ? styles.engineGroupDividerV : styles.engineGroupDividerH} />
                  <View style={[styles.engineGroupCol, isWide && { flex: 1.5 }]}>
                    <Text style={styles.engineGroupLabel}>4 Research Engines</Text>
                    <View style={styles.engineRowList}>
                      {(
                        [
                          {
                            key: 'search',
                            engineId: 'youtubeSearch',
                            label: 'Search',
                            count: searchCount,
                            href: '/youtube-search',
                          },
                          {
                            key: 'radar',
                            engineId: 'opportunityRadar',
                            label: 'Radar',
                            count: radarCount,
                            href: '/opportunity-radar',
                          },
                          {
                            key: 'python',
                            engineId: 'pythonScout',
                            label: 'Python',
                            count: pythonCount,
                            href: '/opportunity-radar',
                          },
                          {
                            key: 'channel',
                            engineId: 'channelAnalyzer',
                            label: 'Channel',
                            count: channelCount,
                            href: '/opportunity-radar',
                          },
                        ] as const
                      ).map((eng) => {
                        const loaded = eng.count > 0;
                        const cacheMatch = featuredStripBrain?.engineTabMatches.find(
                          (m) => m.engineId === eng.engineId,
                        );
                        const matchedActive =
                          cacheMatch?.status === 'matched_fresh' ||
                          cacheMatch?.status === 'matched_stale';
                        return (
                          <PressableFeedback
                            key={eng.key}
                            accessibilityRole="button"
                            accessibilityLabel={`Open ${eng.label} (${eng.count} items)`}
                            onPress={() => router.navigate(eng.href)}
                            style={[
                              styles.engineRowItem,
                              matchedActive && {
                                borderColor: palette.accentBorder,
                              },
                            ]}
                          >
                            <View
                              style={[
                                styles.engineDot,
                                loaded && styles.engineDotActive,
                                matchedActive && {
                                  backgroundColor: palette.accent,
                                },
                              ]}
                            />
                            <Text
                              numberOfLines={1}
                              style={[
                                styles.engineCellLabel,
                                matchedActive && { color: palette.accent },
                              ]}
                            >
                              {matchedActive ? `${eng.label} · همسو` : eng.label}
                            </Text>
                            <Text
                              numberOfLines={1}
                              style={[
                                styles.engineRowCount,
                                loaded && styles.engineCellCountActive,
                              ]}
                            >
                              {eng.count}
                            </Text>
                          </PressableFeedback>
                        );
                      })}
                    </View>
                  </View>
                </View>
              </View>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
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
  projectsWideFrame: {
    maxWidth: 1020,
  },
  topChrome: {
    gap: 10,
    marginBottom: 14,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  titleGroup: {
    flex: 1,
    gap: 2,
  },
  title: {
    color: p.text,
    fontSize: 26,
    lineHeight: 31,
    fontWeight: '800',
    letterSpacing: -0.5,
  },
  headerMeta: {
    fontSize: 12,
    fontWeight: '600',
    color: p.quiet,
    fontVariant: ['tabular-nums'],
  },
  sectionStack: {
    gap: 18,
  },
  sectionBlock: {
    gap: 10,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  sectionLabel: {
    color: p.secondary,
    fontSize: 11.5,
    fontWeight: '700',
    letterSpacing: 0.5,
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
    borderRadius: 18,
    borderWidth: 1,
    borderColor: p.lineStrong,
    borderTopColor: p.specular,
    padding: 15,
    gap: 11,
  },
  composerHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  composerTitleGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  composerTitle: {
    color: p.text,
    fontSize: 15,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  modeSwitch: {
    flexDirection: 'row',
    backgroundColor: p.raised,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: p.line,
    padding: 2,
    gap: 2,
  },
  modeSwitchItem: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  modeSwitchItemActive: {
    backgroundColor: p.accentSoft,
    borderWidth: 1,
    borderColor: p.accentBorder,
  },
  modeSwitchItemAmber: {
    backgroundColor: p.amberSoft,
    borderWidth: 1,
    borderColor: p.amberBorder,
  },
  modeSwitchText: {
    color: p.quiet,
    fontSize: 11.5,
    fontWeight: '600',
  },
  modeSwitchTextActive: {
    color: p.accent,
    fontWeight: '700',
  },
  modeSwitchTextAmber: {
    color: p.amber,
    fontWeight: '700',
  },
  composerInputRow: {
    gap: 10,
  },
  composerInputRowWide: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  composerInput: {
    minHeight: 44,
    width: '100%',
    backgroundColor: p.raised,
    borderColor: p.lineStrong,
    borderWidth: 1,
    borderRadius: 12,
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
  },
  briefToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    minHeight: 34,
    paddingHorizontal: 2,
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
    gap: 12,
  },
  projectGridWide: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 14,
    alignItems: 'stretch',
  },
  projectCard: {
    backgroundColor: p.panel,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: p.line,
    borderTopColor: p.specular,
    padding: 15,
    gap: 11,
    justifyContent: 'space-between',
  },
  projectCardWide: {
    width: '48.8%',
  },
  projectTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  projectStatusInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
    minWidth: 0,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  projectStatusText: {
    fontSize: 12,
    fontWeight: '700',
  },
  progressTrack: {
    height: 3,
    borderRadius: 999,
    backgroundColor: p.raised,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 999,
  },
  projectIconRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  quietIconBtn: {
    width: 30,
    height: 30,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: p.surfaceSoft,
    borderWidth: 1,
    borderColor: p.line,
  },
  projectBody: {
    flex: 1,
    justifyContent: 'flex-start',
    gap: 6,
  },
  projectTitle: {
    color: p.text,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  projectBrief: {
    color: p.secondary,
    fontSize: 13,
    lineHeight: 19,
  },
  brainHintBar: {
    marginTop: 2,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: p.accentSoft,
    borderWidth: 1,
    borderColor: p.accentBorder,
  },
  projectBrainHint: {
    color: p.accent,
    fontSize: 11.5,
    fontWeight: '600',
    lineHeight: 17,
  },
  projectMeta: {
    color: p.quiet,
    fontSize: 12,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  projectBottomRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingTop: 11,
    borderTopWidth: 1,
    borderTopColor: p.line,
  },
  savedLinkBtn: {
    paddingVertical: 4,
    flexShrink: 1,
  },
  rowActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  confirmRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  confirmDeleteBtn: {
    minHeight: 30,
    paddingHorizontal: 10,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: p.dangerSoft,
    borderWidth: 1,
    borderColor: p.dangerBorder,
  },
  confirmDeleteText: {
    color: p.danger,
    fontSize: 11.5,
    fontWeight: '700',
  },
  confirmCancelBtn: {
    minHeight: 30,
    paddingHorizontal: 9,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: p.panel,
    borderWidth: 1,
    borderColor: p.lineStrong,
  },
  confirmCancelText: {
    color: p.secondary,
    fontSize: 11.5,
    fontWeight: '600',
  },
  emptyProjectsCard: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 28,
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
  enginesCard: {
    backgroundColor: p.panel,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: p.line,
    padding: 14,
    gap: 12,
  },
  enginesCardWide: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 16,
  },
  engineGroupCol: {
    flex: 1,
    gap: 8,
  },
  engineGroupLabel: {
    color: p.quiet,
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.3,
    textTransform: 'uppercase',
  },
  engineGroupDividerH: {
    height: 1,
    backgroundColor: p.line,
  },
  engineGroupDividerV: {
    width: 1,
    backgroundColor: p.line,
  },
  engineRowList: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  engineRowItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: p.raised,
    borderWidth: 1,
    borderColor: p.line,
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
    fontSize: 12,
    fontWeight: '600',
  },
  engineRowCount: {
    color: p.quiet,
    fontSize: 12.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  engineCellCountActive: {
    color: p.text,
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
  successText: {
    color: p.live,
    fontSize: 12,
    fontWeight: '600',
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
  activeRunsStrip: {
    borderRadius: 14,
    borderWidth: 1,
    borderColor: p.accentBorder,
    backgroundColor: p.accentSoft,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  activeRunsHeading: {
    color: p.text,
    fontSize: 12,
    fontWeight: '700',
  },
  activeRunsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  activeRunChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: '100%',
    paddingVertical: 5,
    paddingHorizontal: 9,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: p.lineStrong,
    backgroundColor: p.panel,
  },
  activeRunChipMain: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
  },
  activeRunTitle: {
    color: p.text,
    fontSize: 11.5,
    fontWeight: '700',
    maxWidth: 160,
  },
  activeRunMeta: {
    color: p.accent,
    fontSize: 10.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  activeRunCancelBtn: {
    padding: 2,
    borderRadius: 6,
  },
}));
