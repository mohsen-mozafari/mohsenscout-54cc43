import * as Clipboard from 'expo-clipboard';
import { FastPressable } from '@/components/scout/FastPressable';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  Copy,
  Download,
  FileText,
  FolderKanban,
  Languages,
  Lock,
  Mic,
  Newspaper,
  PenLine,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react-native';
import {
  memo,
  startTransition,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentRef,
} from 'react';
import {
  ActivityIndicator,
  FlatList,
  I18nManager,
  Platform,
  ScrollView,
  type StyleProp,
  Text,
  type TextStyle,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BufferedTextInput, flushRegisteredInputs } from '@/components/scout/BufferedTextInput';
import { Action, displayFaText, ErrorBanner, hasPersianScript } from '@/components/scout/DeskUI';
import { ManualResearchPipelineCard } from '@/components/scout/ManualResearchPipelineCard';
import { SettingsGearButton } from '@/components/scout/SettingsGearButton';
import {
  buildChannelIdentityExportText,
  buildCosyVoiceExportText,
  CHANNEL_PILLARS,
  COSYVOICE_FIX_SNIPPETS,
  COSYVOICE_INSTRUCTIONS,
  COSYVOICE_META,
  hasSensitiveTragedyContext,
  NARRATIVE_MODES,
  PRODUCTION_LEVELS,
  type ProductionLevelId,
  type ResolvedChannelPillarId,
  type ResolvedNarrativeModeId,
} from '@/lib/scout/channel-blueprint';
import { getCachedArticle } from '@/lib/scout/article-reader';
import { getKey } from '@/lib/scout/connection';
import type { Story } from '@/lib/scout/feed';
import { validateAndImportScriptAuditResponse } from '@/lib/scout/external-research-import';
import {
  buildScriptAuditRequestPackage,
  computeResearchIdentityFingerprintFromPrefs,
  computeScriptContentHash,
  type CreatorSeedReference,
} from '@/lib/scout/external-research-package';
import {
  exportUtf8TextFile,
  pickUtf8TextFile,
  readAndroidSafTextFile,
  type PickTextFileCandidate,
} from '@/lib/scout/text-file-io';
import {
  extractCleanScriptFromAiOutput,
  extractCosyVoiceTimedScriptFromAiOutput,
} from '@/lib/scout/script-extraction';
import { translateToEnglishOnline } from '@/lib/scout/online-translate';
import {
  AUDIENCE_DEPTH_OPTIONS,
  buildProjectPrompt,
  LONG_LENGTH_OPTIONS,
  parsePhase1PackagingResponse,
  PROMPT_MODES,
  PROMPT_TONES,
  SHORT_LENGTH_OPTIONS,
  type CachedArticleSnippet,
  type LongPromptLength,
  type ParsedPhase1PackagingOption,
  type PersianOutputStyle,
  type ProjectPromptMode,
  type ProjectPromptTone,
  type PromptAudienceDepth,
  type PromptSourceMode,
  type PromptWorkflow,
  type ShortPromptLength,
} from '@/lib/scout/project-prompt';
import {
  buildFilteredExternalFixPrompt,
  buildStudioMetaParts,
  resolveTwoFileAuditPair,
  resolveWorkflowCopyLabel,
  splitPromptIntoRenderChunks,
} from '@/lib/scout/prompt-studio';
import {
  verifyPromptGenerationAuthorization,
  verifyStage1SettingsGate,
} from '@/lib/scout/pipeline-guard';
import {
  cancelPipelineRun,
  EMPTY_PIPELINE_RUNTIME,
  EMPTY_PROJECT_TASKS,
  runStudioConcurrentTask,
  usePipelineRuntime,
  type ExternalScriptAuditState,
  type ScriptAuditPackageMeta,
} from '@/lib/scout/pipeline-runtime-store';
import {
  assessWorkspaceBrainState,
  resolveActiveProjectTopicAndBrief,
} from '@/lib/scout/research-brain';
import { evaluateLocalCompletenessGate } from '@/lib/scout/research-coordinator';
import {
  AUDIENCE_DEPTH_EXPLANATIONS,
  computeStudioRequiredProgress,
  LENGTH_EXPLANATIONS,
  MODE_EXPLANATIONS,
  NARRATIVE_MODE_EXPLANATIONS,
  PERSIAN_STYLE_EXPLANATIONS,
  PILLAR_EXPLANATIONS,
  PRODUCTION_LEVEL_EXPLANATIONS,
  WORKFLOW_EXPLANATIONS,
  type StudioSettingExplanation,
} from '@/lib/scout/studio-settings-meta';
import { useResearch } from '@/lib/scout/research-store';
import type { ExternalResearchSession, ProjectStudioPrefs } from '@/lib/scout/research-types';
import type {
  GlossaryEntry,
  ItemAnnotation,
  ResearchProject,
  TimestampNote,
} from '@/lib/scout/research-utils';
import { faFont, type ScoutPalette } from '@/lib/scout/theme';
import { createThemedStyles, useScoutPalette, useThemeMode } from '@/lib/scout/use-theme';
import {
  EMPTY_VOICE_CARD,
  hasVoiceCardContent,
  loadCreatorVoiceCard,
  saveCreatorVoiceCard,
  VOICE_CARD_PRESETS,
  type CreatorVoiceCard,
} from '@/lib/scout/voice-card';
import type { Video } from '@/lib/scout/youtube';
import {
  getCachedVideoTranscript,
  type VideoTranscriptBundle,
} from '@/lib/scout/youtube-transcripts';

type PreviewTab = 'main' | 'persian' | 'check';
type StudioStepTab = 'research' | 'settings' | 'workspace';
type CopyTarget = 'main' | 'persian' | 'fix' | 'clean' | 'cosyTimed' | null;

export interface ProjectPromptStudioProps {
  project: ResearchProject;
  projects: readonly ResearchProject[];
  stories: Story[];
  videos: Video[];
  annotations: Record<string, ItemAnnotation>;
  timestampNotes: Record<string, TimestampNote[]>;
  glossary: GlossaryEntry[];
  initialSourceMode?: PromptSourceMode;
  onBack: () => void;
  onSelectProject: (projectId: string) => void;
}

function patchStudioRuntime(
  targetProjectId: string,
  patch:
    | Partial<typeof EMPTY_PIPELINE_RUNTIME>
    | ((prev: typeof EMPTY_PIPELINE_RUNTIME) => Partial<typeof EMPTY_PIPELINE_RUNTIME>),
) {
  usePipelineRuntime.getState().patchProject(targetProjectId, patch);
}

function setProjectAuditPackageMeta(
  targetProjectId: string,
  updater: (prev: ScriptAuditPackageMeta | null) => ScriptAuditPackageMeta | null,
) {
  patchStudioRuntime(targetProjectId, (prev) => ({
    scriptAuditPackageMeta: updater(prev.scriptAuditPackageMeta),
  }));
}

function setProjectExternalAuditState(
  targetProjectId: string,
  updater: (prev: ExternalScriptAuditState | null) => ExternalScriptAuditState | null,
) {
  patchStudioRuntime(targetProjectId, (prev) => ({
    externalScriptAudit: updater(prev.externalScriptAudit),
  }));
}

const PromptChunkBlock = memo(function PromptChunkBlock({
  chunk,
  isPersian,
  textStyle,
  dirStyle,
}: {
  chunk: string;
  isPersian: boolean;
  textStyle: StyleProp<TextStyle>;
  dirStyle: StyleProp<TextStyle>;
}) {
  return (
    <Text selectable style={[textStyle, dirStyle]}>
      {isPersian ? displayFaText(chunk) : chunk}
    </Text>
  );
});

export function ProjectPromptStudio({
  project,
  projects,
  stories,
  videos,
  annotations,
  timestampNotes,
  glossary,
  initialSourceMode = 'research',
  onBack,
  onSelectProject,
}: ProjectPromptStudioProps) {
  const palette = useScoutPalette();
  const styles = getStyles(useThemeMode());
  const insets = useSafeAreaInsets();
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const isWideDesktop = windowWidth >= 1020;
  const BackIcon = I18nManager.isRTL ? ArrowRight : ArrowLeft;

  const [studioBodyHydrated, setStudioBodyHydrated] = useState(false);
  const [studioStep, setStudioStep] = useState<StudioStepTab>('research');
  const [projectMenuOpen, setProjectMenuOpen] = useState(false);
  const [translatingManual, setTranslatingManual] = useState(false);
  const [manualTranslateNote, setManualTranslateNote] = useState('');
  const [voiceCard, setVoiceCard] = useState<CreatorVoiceCard>(EMPTY_VOICE_CARD);
  const [identityExpanded, setIdentityExpanded] = useState(true);
  const [voiceExpanded, setVoiceExpanded] = useState(false);
  const [cosyExpanded, setCosyExpanded] = useState(false);
  const [showAllCosy, setShowAllCosy] = useState(false);
  const [copiedCosyId, setCopiedCosyId] = useState<string | null>(null);
  const [voiceSavedFlash, setVoiceSavedFlash] = useState(false);
  const [auditExpanded, setAuditExpanded] = useState(false);
  const [hasYtKey, setHasYtKey] = useState(true);
  const [previewTab, setPreviewTab] = useState<PreviewTab>('main');
  const [cachedArticles, setCachedArticles] = useState<Record<string, CachedArticleSnippet>>({});
  const [videoTranscripts, setVideoTranscripts] = useState<Record<string, VideoTranscriptBundle>>(
    {},
  );
  const [scriptAuditSafCandidates, setScriptAuditSafCandidates] = useState<
    PickTextFileCandidate[] | null
  >(null);
  const [copiedState, setCopiedState] = useState<{
    projectId: string;
    target: CopyTarget;
  } | null>(null);
  const [copyErrorState, setCopyErrorState] = useState<{
    projectId: string;
    message: string;
  } | null>(null);
  const [phase1ParsedOptions, setPhase1ParsedOptions] = useState<ParsedPhase1PackagingOption[]>([]);
  const [phase1SafCandidates, setPhase1SafCandidates] = useState<PickTextFileCandidate[] | null>(
    null,
  );
  const [scriptCheckSafCandidates, setScriptCheckSafCandidates] = useState<{
    target: 'primary' | 'pair';
    candidates: PickTextFileCandidate[];
  } | null>(null);

  const copiedTarget: CopyTarget =
    copiedState && copiedState.projectId === project.id ? copiedState.target : null;
  const copyError =
    copyErrorState && copyErrorState.projectId === project.id ? copyErrorState.message : '';
  const setCopiedTarget = useCallback(
    (target: CopyTarget, targetProjectId = project.id) =>
      setCopiedState(target ? { projectId: targetProjectId, target } : null),
    [project.id],
  );
  const setCopyError = useCallback(
    (message: string, targetProjectId = project.id) =>
      setCopyErrorState(message ? { projectId: targetProjectId, message } : null),
    [project.id],
  );

  // Transient local inputs, notices, and file-picker candidates reset cleanly when switching
  // projects because app/project-prompt.tsx mounts <ProjectPromptStudio key={activeProject.id} />.

  const storedResearchSession = useResearch((s) => s.researchSessionsByProject[project.id] ?? null);
  const otherEpisodeTitlesSignature = useResearch((s) =>
    Object.entries(s.researchSessionsByProject)
      .filter(([pid, sess]) => pid !== project.id && Boolean(sess))
      .map(([, sess]) => {
        const candidates = [
          sess?.audit?.episodeBrief?.recommendedTitles?.[0]?.trim(),
          sess?.topic?.trim(),
        ];
        return (
          candidates.find((c) => Boolean(c) && /[A-Za-z0-9]{2,}/.test(c ?? '')) ??
          sess?.topic?.trim() ??
          ''
        );
      })
      .filter(Boolean)
      .slice(0, 5)
      .join('\u0001'),
  );
  const previousEpisodeTitles = useMemo(
    () => (otherEpisodeTitlesSignature ? otherEpisodeTitlesSignature.split('\u0001') : []),
    [otherEpisodeTitlesSignature],
  );
  const storedPrefs = useResearch((s) => s.projectStudioPrefsByProject[project.id]);
  const setProjectResearchSession = useResearch((s) => s.setProjectResearchSession);
  const setProjectStudioPrefs = useResearch((s) => s.setProjectStudioPrefs);
  const lastSearch = useResearch((s) => s.lastSearch);
  const lastRadarSearch = useResearch((s) => s.lastRadarSearch);
  const lastPythonScout = useResearch((s) => s.lastPythonScout);
  const lastChannelAnalysis = useResearch((s) => s.lastChannelAnalysis);

  const persistPrefs = useCallback(
    (patch: Partial<ProjectStudioPrefs>, targetProjectId = project.id) => {
      setProjectStudioPrefs(targetProjectId, patch);
    },
    [setProjectStudioPrefs, project.id],
  );

  const promptSourceMode: PromptSourceMode = storedPrefs?.promptSourceMode ?? initialSourceMode;
  const workflowChoice: PromptWorkflow | undefined = storedPrefs?.workflow;
  const modeChoice: ProjectPromptMode | undefined = storedPrefs?.mode;
  const includeProjectLinksInManual = storedPrefs?.includeProjectLinksInManual ?? false;
  const persianStyleChoice: PersianOutputStyle | undefined = storedPrefs?.persianStyle;
  const persianStyle: PersianOutputStyle = persianStyleChoice ?? 'natural';
  const customFocus = storedPrefs?.customFocus ?? '';
  const selectedAngle = storedPrefs?.selectedAngle ?? '';
  const selectedThumbnailText = storedPrefs?.selectedThumbnailText ?? '';
  const selectedThumbnailVisual = storedPrefs?.selectedThumbnailVisual ?? '';
  const selectedOpeningHook = storedPrefs?.selectedOpeningHook ?? '';
  const selectedOpeningCode = storedPrefs?.selectedOpeningCode ?? '';
  const manualTopic = storedPrefs?.manualTopic ?? project.name;
  const manualBrief = storedPrefs?.manualBrief ?? project.description ?? '';
  const isManualMode = promptSourceMode === 'manual';

  const identityPrefsForFingerprint = useMemo<ProjectStudioPrefs>(
    () => ({
      promptSourceMode,
      mode: modeChoice,
      manualTopic,
      manualBrief,
      updatedAt: 0,
    }),
    [promptSourceMode, modeChoice, manualTopic, manualBrief],
  );

  const projectRuntime = usePipelineRuntime(
    (s) => s.byProject[project.id] ?? EMPTY_PIPELINE_RUNTIME,
  );
  const activeRunsByProject = usePipelineRuntime((s) => s.activeRunsByProject);
  const activeProjectTasksMap = usePipelineRuntime(
    (s) => s.tasksByProject[project.id] ?? EMPTY_PROJECT_TASKS,
  );
  const activeRunsList = useMemo(
    () => Object.values(activeRunsByProject).sort((a, b) => a.startedAt - b.startedAt),
    [activeRunsByProject],
  );
  const activeSubTasks = useMemo(
    () => Object.values(activeProjectTasksMap).filter((t) => t.kind !== 'research_pipeline'),
    [activeProjectTasksMap],
  );
  const scriptCheckInput = projectRuntime.scriptCheckInput;
  const cosyPairInput = projectRuntime.cosyPairInput;
  const showCosyPairInput = projectRuntime.showCosyPairInput;
  const scriptAuditImportOpen = projectRuntime.scriptAuditImportOpen;
  const scriptAuditImportDraft = projectRuntime.scriptAuditImportDraft;
  const phase1ImportOpen = projectRuntime.phase1ImportOpen;
  const phase1RawInput = projectRuntime.phase1RawInput;
  const phase1ImportNotice = projectRuntime.phase1ImportNotice;
  const currentAuditPkgMeta = projectRuntime.scriptAuditPackageMeta;
  const currentExternalAuditState = projectRuntime.externalScriptAudit;

  const setPromptSourceMode = (value: PromptSourceMode) =>
    persistPrefs({ promptSourceMode: value });
  const setWorkflow = (value: PromptWorkflow) => persistPrefs({ workflow: value });
  const setMode = (value: ProjectPromptMode) => persistPrefs({ mode: value });
  const setTone = (value: ProjectPromptTone) => persistPrefs({ tone: value });
  const setAudienceDepth = (value: PromptAudienceDepth) => persistPrefs({ audienceDepth: value });
  const setLongLength = (value: LongPromptLength) => persistPrefs({ longLength: value });
  const setShortLength = (value: ShortPromptLength) => persistPrefs({ shortLength: value });
  const setPillar = (value: ResolvedChannelPillarId) => persistPrefs({ pillar: value });
  const setNarrativeMode = (value: ResolvedNarrativeModeId) =>
    persistPrefs({ narrativeMode: value });
  const setProductionLevel = (value: ProductionLevelId) => persistPrefs({ productionLevel: value });
  const setPersianStyle = (value: PersianOutputStyle) => persistPrefs({ persianStyle: value });
  const setIncludeProjectLinksInManual = (value: boolean) =>
    persistPrefs({ includeProjectLinksInManual: value });
  const setCustomFocus = (value: string) => persistPrefs({ customFocus: value });
  const setSelectedAngle = (value: string) => persistPrefs({ selectedAngle: value });
  const setManualTopic = (value: string) => persistPrefs({ manualTopic: value });
  const setManualBrief = (value: string) => persistPrefs({ manualBrief: value });
  const setScriptCheckInput = (value: string) =>
    patchStudioRuntime(project.id, { scriptCheckInput: value });
  const setCosyPairInput = (value: string) =>
    patchStudioRuntime(project.id, { cosyPairInput: value });
  const setShowCosyPairInput = (val: boolean | ((prev: boolean) => boolean)) =>
    patchStudioRuntime(project.id, (prev) => ({
      showCosyPairInput: typeof val === 'function' ? val(prev.showCosyPairInput) : val,
    }));
  const setScriptAuditImportOpen = (val: boolean | ((prev: boolean) => boolean)) =>
    patchStudioRuntime(project.id, (prev) => ({
      scriptAuditImportOpen: typeof val === 'function' ? val(prev.scriptAuditImportOpen) : val,
    }));
  const setScriptAuditImportDraft = (val: string) =>
    patchStudioRuntime(project.id, { scriptAuditImportDraft: val });
  const setPhase1ImportOpen = (
    val: boolean | ((prev: boolean) => boolean),
    targetProjectId = project.id,
  ) =>
    patchStudioRuntime(targetProjectId, (prev) => ({
      phase1ImportOpen: typeof val === 'function' ? val(prev.phase1ImportOpen) : val,
    }));
  const setPhase1RawInput = (val: string, targetProjectId = project.id) =>
    patchStudioRuntime(targetProjectId, { phase1RawInput: val });
  const setPhase1ImportNotice = (val: string, targetProjectId = project.id) =>
    patchStudioRuntime(targetProjectId, { phase1ImportNotice: val });

  const mountedRef = useRef(true);
  const studioInputFlushRef = useRef(new Set<() => void>());
  const latestProjectIdRef = useRef(project.id);
  const isSameActiveProject = (targetProjectId: string) =>
    mountedRef.current && latestProjectIdRef.current === targetProjectId;
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cosyCopiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const voiceSavedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const researchScrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const settingsScrollRef = useRef<ComponentRef<typeof ScrollView>>(null);
  const workspaceScrollRef = useRef<ComponentRef<typeof ScrollView>>(null);

  useEffect(() => {
    if (studioBodyHydrated) return undefined;
    const rafId = requestAnimationFrame(() => {
      startTransition(() => {
        setStudioBodyHydrated(true);
      });
    });
    return () => cancelAnimationFrame(rafId);
  }, [studioBodyHydrated]);

  useEffect(() => {
    latestProjectIdRef.current = project.id;
  }, [project.id]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      if (cosyCopiedTimerRef.current) clearTimeout(cosyCopiedTimerRef.current);
      if (voiceSavedTimerRef.current) clearTimeout(voiceSavedTimerRef.current);
    };
  }, [mountedRef]);

  useEffect(() => {
    let cancelled = false;
    void loadCreatorVoiceCard().then((loaded) => {
      if (!cancelled) setVoiceCard(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let active = true;
    void getKey().then((k) => {
      if (active) setHasYtKey(Boolean(k));
    });
    return () => {
      active = false;
    };
  }, []);

  const researchSession = storedResearchSession;
  const researchFingerprint = useMemo(
    () =>
      computeResearchIdentityFingerprintFromPrefs({
        projectId: project.id,
        topic: project.name.trim(),
        brief: (project.description ?? '').trim(),
        prefs: identityPrefsForFingerprint,
      }),
    [project.id, project.name, project.description, identityPrefsForFingerprint],
  );
  const gateForStudio = useMemo(() => {
    if (!researchSession) return null;
    const snapData = researchSession.researchSnapshot;
    const snapQuotaLimited = snapData
      ? /quota|resource exhausted|limit exceeded|403/i.test(
          [
            snapData.youtubeSearch.error,
            snapData.opportunityRadar.error,
            snapData.pythonScout.error,
            ...snapData.channelAnalyzer.errors,
          ]
            .filter(Boolean)
            .join(' '),
        )
      : false;
    return evaluateLocalCompletenessGate({
      snapshot: snapData,
      session: researchSession,
      isAndroid: Platform.OS === 'android',
      hasYouTubeApiKey: hasYtKey,
      quotaLimited: snapQuotaLimited,
      userOverride: researchSession.completenessOverride,
      currentFingerprint: researchFingerprint,
    });
  }, [researchSession, researchFingerprint, hasYtKey]);
  // Strict manual-only stored selections (undefined until user explicitly selects them)
  const toneChoice: ProjectPromptTone | undefined = storedPrefs?.tone;
  const audienceDepthChoice: PromptAudienceDepth | undefined = storedPrefs?.audienceDepth;
  const longLengthChoice: LongPromptLength | undefined = storedPrefs?.longLength;
  const shortLengthChoice: ShortPromptLength | undefined = storedPrefs?.shortLength;
  const pillarChoice: ResolvedChannelPillarId | undefined =
    (storedPrefs?.pillar as string | undefined) === 'auto' ? undefined : storedPrefs?.pillar;
  const narrativeModeChoice: ResolvedNarrativeModeId | undefined =
    (storedPrefs?.narrativeMode as string | undefined) === 'auto'
      ? undefined
      : storedPrefs?.narrativeMode;
  const productionLevelChoice: ProductionLevelId | undefined =
    (storedPrefs?.productionLevel as string | undefined) === 'auto'
      ? undefined
      : storedPrefs?.productionLevel;

  const effectivePrefs: ProjectStudioPrefs = useMemo(
    () => ({
      ...storedPrefs,
      promptSourceMode,
      workflow: workflowChoice,
      mode: modeChoice,
      tone: toneChoice,
      audienceDepth: audienceDepthChoice,
      longLength: longLengthChoice,
      shortLength: shortLengthChoice,
      pillar: pillarChoice,
      narrativeMode: narrativeModeChoice,
      productionLevel: productionLevelChoice,
      persianStyle: persianStyleChoice,
      includeProjectLinksInManual,
      customFocus,
      selectedAngle,
      selectedThumbnailText,
      selectedThumbnailVisual,
      selectedOpeningHook,
      selectedOpeningCode,
      manualTopic,
      manualBrief,
      settingsConfirmedAt: storedPrefs?.settingsConfirmedAt,
      updatedAt: storedPrefs?.updatedAt ?? 0,
    }),
    [
      storedPrefs,
      promptSourceMode,
      workflowChoice,
      modeChoice,
      toneChoice,
      audienceDepthChoice,
      longLengthChoice,
      shortLengthChoice,
      pillarChoice,
      narrativeModeChoice,
      productionLevelChoice,
      persianStyleChoice,
      includeProjectLinksInManual,
      customFocus,
      selectedAngle,
      selectedThumbnailText,
      selectedThumbnailVisual,
      selectedOpeningHook,
      selectedOpeningCode,
      manualTopic,
      manualBrief,
    ],
  );
  const resolvedProjectCopy = useMemo(
    () => resolveActiveProjectTopicAndBrief(project, effectivePrefs),
    [project, effectivePrefs],
  );
  const isTragicTopic = useMemo(
    () =>
      hasSensitiveTragedyContext(
        [
          resolvedProjectCopy.topic,
          resolvedProjectCopy.brief,
          project.name,
          project.description,
          customFocus,
          selectedAngle,
          selectedOpeningHook,
          selectedThumbnailText,
          selectedThumbnailVisual,
          researchSession?.audit.episodeBrief?.unfairAdvantageAngle,
        ]
          .filter(Boolean)
          .join(' '),
      ),
    [
      resolvedProjectCopy.topic,
      resolvedProjectCopy.brief,
      project.name,
      project.description,
      customFocus,
      selectedAngle,
      selectedOpeningHook,
      selectedThumbnailText,
      selectedThumbnailVisual,
      researchSession,
    ],
  );
  const stage1SettingsGate = useMemo(
    () =>
      verifyStage1SettingsGate({
        topic: resolvedProjectCopy.topic,
        prefs: effectivePrefs,
      }),
    [resolvedProjectCopy.topic, effectivePrefs],
  );
  const promptAuth = useMemo(
    () =>
      verifyPromptGenerationAuthorization({
        promptSourceMode,
        session: researchSession,
        currentFingerprint: researchFingerprint,
        gateSufficiencyMet: Boolean(gateForStudio?.sufficiencyMet),
        stage1SettingsUnlocked: stage1SettingsGate.unlocked,
        settingsReasonFa: stage1SettingsGate.reasonFa,
      }),
    [
      promptSourceMode,
      researchSession,
      researchFingerprint,
      gateForStudio,
      stage1SettingsGate.unlocked,
      stage1SettingsGate.reasonFa,
    ],
  );
  const brainState = useMemo(
    () =>
      assessWorkspaceBrainState({
        project,
        prefs: effectivePrefs,
        session: researchSession,
        currentFingerprint: researchFingerprint,
        isAndroid: Platform.OS === 'android',
        hasYtKey,
        tabCaches: {
          lastSearch,
          lastRadar: lastRadarSearch,
          lastPython: lastPythonScout,
          lastChannel: lastChannelAnalysis,
        },
      }),
    [
      project,
      effectivePrefs,
      researchSession,
      researchFingerprint,
      hasYtKey,
      lastSearch,
      lastRadarSearch,
      lastPythonScout,
      lastChannelAnalysis,
    ],
  );

  // Fallback values used strictly when rendering an already-authorized prompt (never bypasses settings gate)
  const workflow: PromptWorkflow = workflowChoice ?? 'single';
  const mode: ProjectPromptMode = modeChoice ?? 'long';
  const tone: ProjectPromptTone = toneChoice ?? 'casual';
  const audienceDepth: PromptAudienceDepth = audienceDepthChoice ?? 'broad';
  const longLength: LongPromptLength = longLengthChoice ?? '12-15m';
  const shortLength: ShortPromptLength = shortLengthChoice ?? '45-60s';
  const resolvedPillarChoice: ResolvedChannelPillarId =
    pillarChoice ?? brainState.channelIdentity.resolvedPillarId;
  const resolvedNarrativeChoice: ResolvedNarrativeModeId =
    narrativeModeChoice ?? brainState.channelIdentity.resolvedNarrativeMode;
  const resolvedProductionLevel: ProductionLevelId =
    productionLevelChoice ?? brainState.channelIdentity.productionLevel;

  // Fixed channel injection rules:
  // - Channel Identity V2.1: ALWAYS injected
  // - Web verification: ALWAYS mandatory
  // - CosyVoice 3: injected ONLY on full script workflows (single / phase2) in long / short modes
  const effectiveIncludeChannelIdentity = true;
  const effectiveIncludeCosyVoicePlan =
    (workflow === 'single' || workflow === 'phase2') && (mode === 'long' || mode === 'short');
  const manualHasPersian = hasPersianScript(manualTopic) || hasPersianScript(manualBrief);
  const hasMissingIdentitySetting = !pillarChoice || !narrativeModeChoice || !productionLevelChoice;
  const effectiveIdentityExpanded = identityExpanded || hasMissingIdentitySetting;

  const effectivePairText = effectiveIncludeCosyVoicePlan ? cosyPairInput.trim() : '';
  const currentScriptHash = useMemo(() => {
    const trimmedMain = scriptCheckInput.trim();
    if (!trimmedMain) return '';
    const pair = resolveTwoFileAuditPair(trimmedMain, effectivePairText);
    return computeScriptContentHash(
      pair.hasBothFiles ? pair.cleanScriptText : pair.cosyVoiceScriptText || trimmedMain,
      pair.hasBothFiles ? pair.cosyVoiceScriptText : '',
    );
  }, [scriptCheckInput, effectivePairText]);

  const activeExternalScriptAudit = currentExternalAuditState?.result ?? null;
  const isExternalScriptAuditStale = Boolean(
    activeExternalScriptAudit?.auditedContentHash &&
    currentScriptHash &&
    activeExternalScriptAudit.auditedContentHash !== currentScriptHash,
  );
  const externalScriptAuditError = currentExternalAuditState?.error ?? '';
  const externalScriptAuditNotice = currentExternalAuditState?.notice ?? '';
  const filteredExternalFixPrompt = useMemo(() => {
    const trimmedMain = scriptCheckInput.trim();
    const resolved = trimmedMain ? resolveTwoFileAuditPair(trimmedMain, effectivePairText) : null;
    return buildFilteredExternalFixPrompt(
      activeExternalScriptAudit,
      resolved
        ? {
            cleanScriptText:
              resolved.cleanScriptText || (resolved.cosyVoiceScriptText ? undefined : trimmedMain),
            cosyVoiceScriptText: resolved.cosyVoiceScriptText || undefined,
          }
        : undefined,
      { isStale: isExternalScriptAuditStale },
    );
  }, [activeExternalScriptAudit, scriptCheckInput, effectivePairText, isExternalScriptAuditStale]);

  const storiesToHydrate = useMemo(() => {
    const seen = new Set<string>();
    const out: Story[] = [];
    for (const s of stories) {
      if (s.id && !seen.has(s.id)) {
        seen.add(s.id);
        out.push(s);
      }
    }
    return out;
  }, [stories]);

  const videoIdsKey = useMemo(() => {
    const seen = new Set<string>();
    const ids: string[] = [];
    for (const v of videos) {
      if (v.id && !seen.has(v.id)) {
        seen.add(v.id);
        ids.push(v.id);
      }
    }
    return ids.join(',');
  }, [videos]);

  useEffect(() => {
    if (storiesToHydrate.length === 0) return undefined;
    let cancelled = false;
    const rafId = requestAnimationFrame(() => {
      void (async () => {
        const next: Record<string, CachedArticleSnippet> = {};
        await Promise.all(
          storiesToHydrate.map(async (story) => {
            try {
              const cached = await getCachedArticle(story.id);
              if (cached && cached.paragraphs.length > 0) {
                next[story.id] = {
                  title: cached.title,
                  paragraphs: cached.paragraphs,
                  fetchedAt: cached.fetchedAt,
                };
              }
            } catch {
              // Ignore cache read miss.
            }
          }),
        );
        if (!cancelled && Object.keys(next).length > 0) {
          setCachedArticles((prev) => ({ ...prev, ...next }));
        }
      })();
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, [storiesToHydrate]);

  useEffect(() => {
    if (!videoIdsKey) return undefined;
    const ids = videoIdsKey.split(',').filter(Boolean);
    if (ids.length === 0) return undefined;
    let cancelled = false;
    const rafId = requestAnimationFrame(() => {
      void (async () => {
        const next: Record<string, VideoTranscriptBundle> = {};
        await Promise.all(
          ids.map(async (videoId) => {
            try {
              const cached = await getCachedVideoTranscript(videoId);
              if (cached) {
                next[videoId] = cached;
              }
            } catch {
              // Ignore cache read miss.
            }
          }),
        );
        if (!cancelled && Object.keys(next).length > 0) {
          setVideoTranscripts((prev) => ({ ...prev, ...next }));
        }
      })();
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, [videoIdsKey]);

  const activeCachedArticles = useMemo(
    () => (storiesToHydrate.length > 0 ? cachedArticles : {}),
    [cachedArticles, storiesToHydrate.length],
  );

  const creatorSeedReferences = useMemo<CreatorSeedReference[]>(() => {
    const refs: CreatorSeedReference[] = [];
    for (const story of stories) {
      const ann = annotations[`story:${story.id}`];
      const cached = activeCachedArticles[story.id];
      const excerpt = cached?.paragraphs.slice(0, 2).join(' ').slice(0, 320);
      refs.push({
        kind: 'article',
        id: story.id,
        title: story.title,
        sourceOrChannel: story.source || story.publisher || 'Project article',
        url: story.url || undefined,
        note: ann?.note?.trim() || undefined,
        excerpt: excerpt || undefined,
      });
    }
    for (const video of videos) {
      const ann = annotations[`video:${video.id}`];
      const tNotes = (timestampNotes[video.id] ?? []).slice(0, 6).map((n) => {
        const mins = Math.floor(Math.max(0, n.seconds) / 60);
        const secs = Math.floor(Math.max(0, n.seconds) % 60);
        return `${mins}:${String(secs).padStart(2, '0')} ${n.text}`;
      });
      refs.push({
        kind: 'video',
        id: video.id,
        title: video.title,
        sourceOrChannel: video.channel || 'Project video',
        url: video.id ? `https://www.youtube.com/watch?v=${video.id}` : undefined,
        note: ann?.note?.trim() || undefined,
        timestampNotes: tNotes.length > 0 ? tNotes : undefined,
      });
    }
    return refs;
  }, [stories, videos, annotations, timestampNotes, activeCachedArticles]);

  const activeTargetLength = mode === 'short' ? shortLength : longLength;

  const wantsFullPrompt =
    studioBodyHydrated && promptAuth.authorized && (isWideDesktop || studioStep === 'workspace');
  const workspaceKey = wantsFullPrompt
    ? isWideDesktop
      ? 'desktop'
      : `${project.id}:${studioStep}`
    : '';
  const [hydratedWorkspaceKey, setHydratedWorkspaceKey] = useState('');
  useEffect(() => {
    if (!wantsFullPrompt || !workspaceKey || hydratedWorkspaceKey === workspaceKey) {
      return undefined;
    }
    const rafId = requestAnimationFrame(() => {
      startTransition(() => {
        setHydratedWorkspaceKey(workspaceKey);
      });
    });
    return () => cancelAnimationFrame(rafId);
  }, [wantsFullPrompt, workspaceKey, hydratedWorkspaceKey]);

  const deferredTone = useDeferredValue(tone);
  const deferredAudienceDepth = useDeferredValue(audienceDepth);
  const deferredActiveTargetLength = useDeferredValue(activeTargetLength);
  const deferredCustomFocus = useDeferredValue(customFocus);
  const deferredWorkflow = useDeferredValue(workflow);
  const deferredMode = useDeferredValue(mode);
  const deferredPillar = useDeferredValue(resolvedPillarChoice);
  const deferredNarrativeMode = useDeferredValue(resolvedNarrativeChoice);
  const deferredProductionLevel = useDeferredValue(resolvedProductionLevel);
  const deferredPersianStyle = useDeferredValue(persianStyle);
  const deferredPromptSourceMode = useDeferredValue(promptSourceMode);
  const deferredManualTopic = useDeferredValue(manualTopic);
  const deferredManualBrief = useDeferredValue(manualBrief);
  const deferredIncludeProjectLinksInManual = useDeferredValue(includeProjectLinksInManual);
  const deferredSelectedAngle = useDeferredValue(selectedAngle);
  const deferredSelectedThumbnailText = useDeferredValue(selectedThumbnailText);
  const deferredSelectedThumbnailVisual = useDeferredValue(selectedThumbnailVisual);
  const deferredSelectedOpeningHook = useDeferredValue(selectedOpeningHook);
  const deferredSelectedOpeningCode = useDeferredValue(selectedOpeningCode);

  const shouldBuildPromptText =
    promptAuth.authorized && wantsFullPrompt && hydratedWorkspaceKey === workspaceKey;

  const built = useMemo(() => {
    return buildProjectPrompt({
      project,
      stories,
      videos,
      annotations,
      timestampNotes,
      glossary,
      cachedArticles: activeCachedArticles,
      videoTranscripts,
      liveResearchSummary: null,
      researchSession: deferredPromptSourceMode === 'manual' ? null : researchSession,
      pillar: deferredPillar,
      narrativeMode: deferredNarrativeMode,
      productionLevel: deferredProductionLevel,
      mode: deferredMode,
      tone: deferredTone,
      audienceDepth: deferredAudienceDepth,
      targetLength:
        deferredMode === 'long' || deferredMode === 'short'
          ? deferredActiveTargetLength
          : undefined,
      customFocus: deferredCustomFocus,
      workflow: deferredWorkflow,
      selectedAngle: deferredSelectedAngle,
      selectedThumbnailText: deferredSelectedThumbnailText,
      selectedThumbnailVisual: deferredSelectedThumbnailVisual,
      selectedOpeningHook: deferredSelectedOpeningHook,
      selectedOpeningCode: deferredSelectedOpeningCode,
      voiceCard,
      persianStyle: deferredPersianStyle,
      promptSourceMode: deferredPromptSourceMode,
      manualTopic: deferredManualTopic,
      manualBrief: deferredManualBrief,
      includeProjectLinksInManual: deferredIncludeProjectLinksInManual,
      previousEpisodeTitles,
      currentFingerprint: researchFingerprint,
      hasYouTubeApiKey: hasYtKey,
      includePromptText: shouldBuildPromptText,
    });
  }, [
    shouldBuildPromptText,
    activeCachedArticles,
    deferredActiveTargetLength,
    annotations,
    deferredAudienceDepth,
    deferredCustomFocus,
    researchFingerprint,
    researchSession,
    glossary,
    deferredIncludeProjectLinksInManual,
    deferredManualBrief,
    deferredManualTopic,
    deferredMode,
    deferredNarrativeMode,
    deferredPersianStyle,
    deferredPillar,
    previousEpisodeTitles,
    deferredProductionLevel,
    project,
    deferredPromptSourceMode,
    deferredSelectedAngle,
    deferredSelectedOpeningCode,
    deferredSelectedOpeningHook,
    deferredSelectedThumbnailText,
    deferredSelectedThumbnailVisual,
    stories,
    timestampNotes,
    deferredTone,
    videoTranscripts,
    videos,
    voiceCard,
    deferredWorkflow,
    hasYtKey,
  ]);

  const activeToneMeta = toneChoice
    ? PROMPT_TONES.find((entry) => entry.id === toneChoice)
    : undefined;

  const resolvedMainPrompt = built.prompt;
  const resolvedPersianPrompt = built.persianAuditPrompt;

  const activePreviewText = previewTab === 'main' ? resolvedMainPrompt : resolvedPersianPrompt;
  const activePreviewChars = activePreviewText.length;
  const shouldComputePreviewWords =
    (studioStep === 'workspace' || isWideDesktop) && previewTab !== 'check';
  const activePreviewWords = useMemo(() => {
    if (!shouldComputePreviewWords) return 0;
    if (previewTab === 'main' && built.wordCount > 0) return built.wordCount;
    const trimmed = activePreviewText.trim();
    return trimmed ? trimmed.split(/\s+/).length : 0;
  }, [shouldComputePreviewWords, previewTab, built.wordCount, activePreviewText]);

  const previewChunks = useMemo(() => {
    if (!shouldBuildPromptText || previewTab === 'check') return [];
    const rawChunks = splitPromptIntoRenderChunks(activePreviewText, 1600);
    let offset = 0;
    return rawChunks.map((text) => {
      const start = offset;
      offset += text.length + 1;
      return {
        key: `${previewTab}:${start}:${text.slice(0, 16)}`,
        text,
      };
    });
  }, [shouldBuildPromptText, previewTab, activePreviewText]);

  const [revealedMobileChunks, setRevealedMobileChunks] = useState<{
    key: string;
    limit: number;
  }>({ key: '', limit: 10 });
  const mobileRevealKey = `${project.id}:${previewTab}:${previewChunks.length}`;
  useEffect(() => {
    if (
      isWideDesktop ||
      previewTab === 'check' ||
      studioStep !== 'workspace' ||
      previewChunks.length <= 10
    ) {
      return undefined;
    }
    let cancelled = false;
    let rafId = 0;
    const stepReveal = () => {
      if (cancelled) return;
      let shouldContinue = false;
      setRevealedMobileChunks((prev) => {
        const base = prev.key === mobileRevealKey ? prev.limit : 10;
        const next = Math.min(previewChunks.length, base + 12);
        shouldContinue = next < previewChunks.length;
        return { key: mobileRevealKey, limit: next };
      });
      if (shouldContinue) {
        rafId = requestAnimationFrame(stepReveal);
      }
    };
    rafId = requestAnimationFrame(stepReveal);
    return () => {
      cancelled = true;
      cancelAnimationFrame(rafId);
    };
  }, [isWideDesktop, previewTab, studioStep, previewChunks.length, mobileRevealKey]);

  const visibleMobileChunkLimit =
    previewChunks.length <= 10
      ? previewChunks.length
      : revealedMobileChunks.key === mobileRevealKey
        ? revealedMobileChunks.limit
        : 10;

  const cleanExtraction = useMemo(
    () =>
      previewTab === 'check' && scriptCheckInput.trim()
        ? extractCleanScriptFromAiOutput(scriptCheckInput)
        : null,
    [previewTab, scriptCheckInput],
  );

  const cosyTimedExtraction = useMemo(
    () =>
      previewTab === 'check' && scriptCheckInput.trim()
        ? extractCosyVoiceTimedScriptFromAiOutput(scriptCheckInput)
        : null,
    [previewTab, scriptCheckInput],
  );

  const resetFeedback = useCallback(() => {
    setCopiedTarget(null);
    setCopyError('');
    if (copiedTimerRef.current) {
      clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  }, [setCopiedTarget, setCopyError]);

  const handleSaveResearchSession = useCallback(
    (nextSession: ExternalResearchSession) => {
      setProjectResearchSession(project.id, nextSession);
    },
    [setProjectResearchSession, project.id],
  );

  const resolveActiveBuiltForExport = () => {
    flushRegisteredInputs(studioInputFlushRef);
    const latestPrefs = useResearch.getState().projectStudioPrefsByProject[project.id];
    const latestCustomFocus = latestPrefs?.customFocus ?? customFocus;
    const latestSelectedAngle = latestPrefs?.selectedAngle ?? selectedAngle;
    const latestSelectedThumbnailText = latestPrefs?.selectedThumbnailText ?? selectedThumbnailText;
    const latestSelectedThumbnailVisual =
      latestPrefs?.selectedThumbnailVisual ?? selectedThumbnailVisual;
    const latestSelectedOpeningHook = latestPrefs?.selectedOpeningHook ?? selectedOpeningHook;
    const latestSelectedOpeningCode = latestPrefs?.selectedOpeningCode ?? selectedOpeningCode;
    const latestManualTopic = latestPrefs?.manualTopic ?? manualTopic;
    const latestManualBrief = latestPrefs?.manualBrief ?? manualBrief;
    const isPromptDeferredStale =
      deferredTone !== tone ||
      deferredAudienceDepth !== audienceDepth ||
      deferredActiveTargetLength !== activeTargetLength ||
      deferredCustomFocus !== latestCustomFocus ||
      deferredWorkflow !== workflow ||
      deferredMode !== mode ||
      deferredPillar !== resolvedPillarChoice ||
      deferredNarrativeMode !== resolvedNarrativeChoice ||
      deferredProductionLevel !== resolvedProductionLevel ||
      deferredPersianStyle !== persianStyle ||
      deferredPromptSourceMode !== promptSourceMode ||
      deferredManualTopic !== latestManualTopic ||
      deferredManualBrief !== latestManualBrief ||
      deferredIncludeProjectLinksInManual !== includeProjectLinksInManual ||
      deferredSelectedAngle !== latestSelectedAngle ||
      deferredSelectedThumbnailText !== latestSelectedThumbnailText ||
      deferredSelectedThumbnailVisual !== latestSelectedThumbnailVisual ||
      deferredSelectedOpeningHook !== latestSelectedOpeningHook ||
      deferredSelectedOpeningCode !== latestSelectedOpeningCode;
    return shouldBuildPromptText && built.prompt && !isPromptDeferredStale
      ? built
      : buildProjectPrompt({
          project,
          stories,
          videos,
          annotations,
          timestampNotes,
          glossary,
          cachedArticles: activeCachedArticles,
          videoTranscripts,
          liveResearchSummary: null,
          researchSession: promptSourceMode === 'manual' ? null : researchSession,
          pillar: resolvedPillarChoice,
          narrativeMode: resolvedNarrativeChoice,
          productionLevel: resolvedProductionLevel,
          mode,
          tone,
          audienceDepth,
          targetLength: mode === 'long' || mode === 'short' ? activeTargetLength : undefined,
          customFocus: latestCustomFocus,
          workflow,
          selectedAngle: latestSelectedAngle,
          selectedThumbnailText: latestSelectedThumbnailText,
          selectedThumbnailVisual: latestSelectedThumbnailVisual,
          selectedOpeningHook: latestSelectedOpeningHook,
          selectedOpeningCode: latestSelectedOpeningCode,
          voiceCard,
          persianStyle,
          promptSourceMode,
          manualTopic: latestManualTopic,
          manualBrief: latestManualBrief,
          includeProjectLinksInManual,
          previousEpisodeTitles,
          currentFingerprint: researchFingerprint,
          hasYouTubeApiKey: hasYtKey,
          includePromptText: promptAuth.authorized,
        });
  };

  const handleCopyText = async (target: 'main' | 'persian' | 'fix' | 'clean' | 'cosyTimed') => {
    flushRegisteredInputs(studioInputFlushRef);
    const targetProjectId = project.id;
    setCopyError('', targetProjectId);
    if ((target === 'main' || target === 'persian') && !promptAuth.authorized) {
      setCopyError(promptAuth.reasonFa, targetProjectId);
      return;
    }
    const activeBuilt =
      target === 'main' || target === 'persian' ? resolveActiveBuiltForExport() : built;
    const latestRuntime = usePipelineRuntime.getState().byProject[targetProjectId];
    const latestMainScript = (latestRuntime?.scriptCheckInput ?? scriptCheckInput).trim();
    const latestPairScript = effectiveIncludeCosyVoicePlan
      ? (latestRuntime?.cosyPairInput ?? cosyPairInput).trim()
      : '';
    const latestCleanExtraction =
      target === 'clean' && latestMainScript
        ? extractCleanScriptFromAiOutput(latestMainScript)
        : cleanExtraction;
    const latestCosyTimedExtraction =
      target === 'cosyTimed' && latestMainScript
        ? extractCosyVoiceTimedScriptFromAiOutput(latestMainScript)
        : cosyTimedExtraction;
    const latestFilteredFix =
      target === 'fix'
        ? (() => {
            const pair = latestMainScript
              ? resolveTwoFileAuditPair(latestMainScript, latestPairScript)
              : null;
            return buildFilteredExternalFixPrompt(
              activeExternalScriptAudit,
              pair
                ? {
                    cleanScriptText:
                      pair.cleanScriptText ||
                      (pair.cosyVoiceScriptText ? undefined : latestMainScript),
                    cosyVoiceScriptText: pair.cosyVoiceScriptText || undefined,
                  }
                : undefined,
              { isStale: isExternalScriptAuditStale },
            );
          })()
        : filteredExternalFixPrompt;
    const text =
      target === 'main'
        ? activeBuilt.prompt
        : target === 'persian'
          ? activeBuilt.persianAuditPrompt
          : target === 'clean'
            ? latestCleanExtraction?.cleanText || latestMainScript
            : target === 'cosyTimed'
              ? (latestCosyTimedExtraction?.text ?? '')
              : latestFilteredFix;
    if (!text) return;
    try {
      await Clipboard.setStringAsync(text);
      if (!mountedRef.current) return;
      setCopiedTarget(target, targetProjectId);
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setCopiedTarget(null, targetProjectId);
      }, 2200);
    } catch {
      if (mountedRef.current) {
        setCopyError('کپی متن انجام نشد. دوباره تلاش کنید.', targetProjectId);
      }
    }
  };

  const handleCopyCosySnippet = async (id: string, text: string) => {
    const targetProjectId = project.id;
    setCopyError('', targetProjectId);
    try {
      await Clipboard.setStringAsync(text);
      if (!isSameActiveProject(targetProjectId)) return;
      setCopiedCosyId(id);
      if (cosyCopiedTimerRef.current) clearTimeout(cosyCopiedTimerRef.current);
      cosyCopiedTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setCopiedCosyId(null);
      }, 1800);
    } catch {
      if (mountedRef.current) {
        setCopyError('کپی دستور CosyVoice انجام نشد.', targetProjectId);
      }
    }
  };

  const handleDownloadTxt = async (
    kind: 'prompt' | 'persian' | 'clean' | 'cosyTimed' | 'identity' | 'cosyvoice' | 'fix',
  ) => {
    flushRegisteredInputs(studioInputFlushRef);
    const targetProjectId = project.id;
    setCopyError('', targetProjectId);
    if ((kind === 'prompt' || kind === 'persian') && !promptAuth.authorized) {
      setCopyError(promptAuth.reasonFa, targetProjectId);
      return;
    }
    const activeBuilt =
      kind === 'prompt' || kind === 'persian' || kind === 'identity' || kind === 'cosyvoice'
        ? resolveActiveBuiltForExport()
        : built;
    const latestRuntime = usePipelineRuntime.getState().byProject[targetProjectId];
    const latestMainScript = (latestRuntime?.scriptCheckInput ?? scriptCheckInput).trim();
    const latestPairScript = effectiveIncludeCosyVoicePlan
      ? (latestRuntime?.cosyPairInput ?? cosyPairInput).trim()
      : '';
    const latestCleanExtraction =
      kind === 'clean' && latestMainScript
        ? extractCleanScriptFromAiOutput(latestMainScript)
        : cleanExtraction;
    const latestCosyTimedExtraction =
      kind === 'cosyTimed' && latestMainScript
        ? extractCosyVoiceTimedScriptFromAiOutput(latestMainScript)
        : cosyTimedExtraction;
    const latestFilteredFix =
      kind === 'fix'
        ? (() => {
            const pair = latestMainScript
              ? resolveTwoFileAuditPair(latestMainScript, latestPairScript)
              : null;
            return buildFilteredExternalFixPrompt(
              activeExternalScriptAudit,
              pair
                ? {
                    cleanScriptText:
                      pair.cleanScriptText ||
                      (pair.cosyVoiceScriptText ? undefined : latestMainScript),
                    cosyVoiceScriptText: pair.cosyVoiceScriptText || undefined,
                  }
                : undefined,
              { isStale: isExternalScriptAuditStale },
            );
          })()
        : filteredExternalFixPrompt;
    const content =
      kind === 'identity'
        ? buildChannelIdentityExportText({
            pillar: activeBuilt.resolvedPillar.id,
            narrativeMode: activeBuilt.resolvedNarrativeMode.id,
            productionLevel: activeBuilt.resolvedProductionLevel.id,
            isSensitiveTragedy: isTragicTopic,
          })
        : kind === 'cosyvoice'
          ? buildCosyVoiceExportText(activeBuilt.embeddedCosyVoiceCodes, {
              isSensitiveTragedy: isTragicTopic,
            })
          : kind === 'cosyTimed'
            ? (latestCosyTimedExtraction?.text ?? '')
            : kind === 'clean'
              ? latestCleanExtraction?.cleanText || latestMainScript
              : kind === 'persian'
                ? activeBuilt.persianAuditPrompt
                : kind === 'fix'
                  ? latestFilteredFix
                  : activeBuilt.prompt;
    if (!content) return;
    const slug =
      project.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 32) || 'project';
    const filename =
      kind === 'identity'
        ? 'channel-identity-v2-1.txt'
        : kind === 'cosyvoice'
          ? 'cosyvoice3-voice-guide-v4.txt'
          : kind === 'cosyTimed'
            ? `${slug}-cosyvoice-production-script.txt`
            : kind === 'clean'
              ? `${slug}-clean-tts-script.txt`
              : kind === 'persian'
                ? `${slug}-persian-audit.txt`
                : kind === 'fix'
                  ? `${slug}-fix-prompt.txt`
                  : `${slug}-prompt.txt`;
    try {
      const saved = await exportUtf8TextFile(filename, content, 'text/plain;charset=utf-8');
      if (!mountedRef.current) return;
      if (!saved.ok) {
        await Clipboard.setStringAsync(content).catch(() => undefined);
        setCopyError(
          saved.error ??
            (Platform.OS === 'web'
              ? 'دانلود فایل .txt در این مرورگر انجام نشد.'
              : 'ذخیره فایل انجام نشد؛ متن کامل در کلیپ‌بورد کپی شد.'),
          targetProjectId,
        );
      }
    } catch (err: unknown) {
      await Clipboard.setStringAsync(content).catch(() => undefined);
      if (mountedRef.current) {
        setCopyError(
          err instanceof Error
            ? `خطا در خروجی فایل (${err.message}) — متن در کلیپ‌بورد کپی شد.`
            : 'ذخیره فایل با خطا مواجه شد؛ متن کامل در کلیپ‌بورد کپی شد.',
          targetProjectId,
        );
      }
    }
  };

  const handlePasteScriptFromClipboard = async () => {
    const targetProjectId = project.id;
    setCopyError('', targetProjectId);
    try {
      const clip = await Clipboard.getStringAsync();
      if (!clip.trim()) {
        if (mountedRef.current) {
          setCopyError('کلیپ‌بورد خالی است — اول خروجی انگلیسی AI را کپی کن.', targetProjectId);
        }
        return;
      }
      if (isSameActiveProject(targetProjectId)) {
        setScriptCheckSafCandidates(null);
      }
      patchStudioRuntime(targetProjectId, { scriptCheckInput: clip });
    } catch {
      if (mountedRef.current) {
        setCopyError(
          'خواندن کلیپ‌بورد در این مرورگر مجاز نیست؛ داخل کادر زیر Paste کن.',
          targetProjectId,
        );
      }
    }
  };

  const handlePastePairFromClipboard = async () => {
    const targetProjectId = project.id;
    setCopyError('', targetProjectId);
    try {
      const clip = await Clipboard.getStringAsync();
      if (!clip.trim()) {
        if (mountedRef.current) setCopyError('کلیپ‌بورد خالی است.', targetProjectId);
        return;
      }
      if (isSameActiveProject(targetProjectId)) {
        setScriptCheckSafCandidates(null);
      }
      patchStudioRuntime(targetProjectId, {
        cosyPairInput: clip,
        showCosyPairInput: true,
      });
    } catch {
      if (mountedRef.current) {
        setCopyError(
          'خواندن کلیپ‌بورد در این مرورگر مجاز نیست؛ داخل کادر فایل جفت Paste کن.',
          targetProjectId,
        );
      }
    }
  };

  const handleUploadScriptToTarget = async (target: 'primary' | 'pair') => {
    const targetProjectId = project.id;
    setCopyError('', targetProjectId);
    try {
      const picked = await pickUtf8TextFile();
      if (picked.cancelled) return;
      if (picked.candidates && picked.candidates.length > 0) {
        if (isSameActiveProject(targetProjectId)) {
          setScriptCheckSafCandidates({
            target,
            candidates: picked.candidates,
          });
        }
        return;
      }
      if (picked.ok && picked.content) {
        if (isSameActiveProject(targetProjectId)) {
          setScriptCheckSafCandidates(null);
          resetFeedback();
        }
        patchStudioRuntime(
          targetProjectId,
          target === 'pair'
            ? { cosyPairInput: picked.content, showCosyPairInput: true }
            : { scriptCheckInput: picked.content },
        );
        return;
      }
      if (isSameActiveProject(targetProjectId)) {
        setScriptCheckSafCandidates(null);
      }
      if (mountedRef.current) {
        setCopyError(picked.error ?? 'خواندن فایل انتخاب‌شده انجام نشد.', targetProjectId);
      }
    } catch (err: unknown) {
      if (mountedRef.current) {
        setCopyError(
          err instanceof Error ? err.message : 'خواندن فایل انتخاب‌شده با خطا مواجه شد.',
          targetProjectId,
        );
      }
    }
  };

  const handleExportScriptAuditPackage = async (copyOnly = false) => {
    flushRegisteredInputs(studioInputFlushRef);
    const targetProjectId = project.id;
    const rt = usePipelineRuntime.getState().byProject[targetProjectId];
    const text = (rt?.scriptCheckInput ?? scriptCheckInput).trim();
    if (!text) {
      setProjectExternalAuditState(targetProjectId, (prev) => ({
        result: prev?.result ?? null,
        error: 'ابتدا متن اسکریپت را وارد کنید.',
        notice: '',
      }));
      return;
    }
    const pairText = effectiveIncludeCosyVoicePlan
      ? (rt?.cosyPairInput ?? cosyPairInput).trim()
      : '';
    const resolvedPair = resolveTwoFileAuditPair(text, pairText);
    if (resolvedPair.pairErrorFa) {
      setProjectExternalAuditState(targetProjectId, (prev) => ({
        result: prev?.result ?? null,
        error: resolvedPair.pairErrorFa ?? '',
        notice: '',
      }));
      return;
    }
    const { cleanScriptText, cosyVoiceScriptText, hasBothFiles } = resolvedPair;
    const singleFileCosy = !hasBothFiles && cosyVoiceScriptText.trim().length > 0;
    const contentHash = computeScriptContentHash(
      hasBothFiles ? cleanScriptText : singleFileCosy ? cosyVoiceScriptText : text,
      hasBothFiles ? cosyVoiceScriptText : '',
    );
    const auditPayloadText = hasBothFiles
      ? `${cleanScriptText}\n\n=== COSYVOICE PRODUCTION SCRIPT ===\n${cosyVoiceScriptText}`
      : singleFileCosy
        ? cosyVoiceScriptText
        : text;
    const unifiedAuditTopic = resolvedProjectCopy.topic;
    const unifiedAuditBrief = resolvedProjectCopy.brief;
    const nextFingerprint = computeResearchIdentityFingerprintFromPrefs({
      projectId: targetProjectId,
      topic: unifiedAuditTopic,
      brief: unifiedAuditBrief,
      prefs: effectivePrefs,
    });
    const prevMeta = currentAuditPkgMeta;
    const reuseId =
      prevMeta &&
      prevMeta.fingerprint === nextFingerprint &&
      prevMeta.scriptContentHash === contentHash
        ? prevMeta.requestId
        : undefined;
    const pkg = buildScriptAuditRequestPackage({
      projectId: targetProjectId,
      topic: unifiedAuditTopic,
      brief: unifiedAuditBrief || undefined,
      scriptText: auditPayloadText,
      cleanScriptText: hasBothFiles ? cleanScriptText : undefined,
      cosyVoiceScriptText: hasBothFiles ? cosyVoiceScriptText : undefined,
      scriptVariant: hasBothFiles
        ? 'both'
        : cosyVoiceScriptText.trim()
          ? 'cosyvoice_timed'
          : 'clean_tts',
      prefs: effectivePrefs,
      resolvedProductionLevel,
      useResearchIdentityFingerprint: true,
      requestId: reuseId,
      factClaims:
        !isManualMode && researchSession?.audit.factClaims
          ? researchSession.audit.factClaims.map((fc) => ({
              claim: fc.claim,
              epistemicStatus: fc.epistemicStatus,
              caveats: fc.caveats,
              unresolvedEvidenceRefs: fc.unresolvedEvidenceRefs,
            }))
          : undefined,
      episodeBrief:
        !isManualMode && researchSession?.audit.episodeBrief
          ? {
              unfairAdvantageAngle: researchSession.audit.episodeBrief.unfairAdvantageAngle,
              keyPhysicalMechanisms: researchSession.audit.episodeBrief.keyPhysicalMechanisms,
              commonMisconceptions: researchSession.audit.episodeBrief.commonMisconceptions,
            }
          : undefined,
      keyFacts:
        !isManualMode && researchSession
          ? [
              ...researchSession.audit.webFindings.map((w) => w.keyFact),
              ...(researchSession.audit.episodeBrief?.keyPhysicalMechanisms ?? []),
            ].filter(Boolean)
          : undefined,
      referenceUrls:
        !isManualMode && researchSession
          ? Array.from(new Set(researchSession.externalSources.map((s) => s.url).filter(Boolean)))
          : undefined,
    });
    const pkgFp = pkg.metadata.researchFingerprint ?? pkg.metadata.projectFingerprint;
    setProjectAuditPackageMeta(targetProjectId, (existing) => {
      const priorIds =
        existing && existing.fingerprint === pkgFp ? existing.acceptedRequestIds : [];
      const acceptedRequestIds = priorIds.includes(pkg.metadata.requestId)
        ? priorIds
        : [...priorIds, pkg.metadata.requestId];
      const priorHashes =
        existing && existing.fingerprint === pkgFp ? (existing.requestHashes ?? {}) : {};
      const savedHash = pkg.metadata.scriptContentHash ?? contentHash;
      return {
        requestId: pkg.metadata.requestId,
        acceptedRequestIds,
        fileName: pkg.fileName,
        fingerprint: pkgFp,
        scriptContentHash: savedHash,
        requestHashes: {
          ...priorHashes,
          [pkg.metadata.requestId]: savedHash,
        },
      };
    });
    const hasPersianSourcesInAudit =
      !isManualMode &&
      Boolean(
        researchSession &&
        (researchSession.audit.factClaims?.some(
          (fc) => hasPersianScript(fc.claim) || (fc.caveats ? hasPersianScript(fc.caveats) : false),
        ) ||
          researchSession.audit.webFindings.some((w) => hasPersianScript(w.keyFact)) ||
          (researchSession.audit.episodeBrief?.unfairAdvantageAngle
            ? hasPersianScript(researchSession.audit.episodeBrief.unfairAdvantageAngle)
            : false) ||
          researchSession.audit.episodeBrief?.keyPhysicalMechanisms?.some((m) =>
            hasPersianScript(m),
          ) ||
          researchSession.audit.episodeBrief?.commonMisconceptions?.some((m) =>
            hasPersianScript(m),
          )),
      );
    const persianSourceNotice = hasPersianSourcesInAudit
      ? ' · توجه: بخشی از منابع/ادعاها فارسی بود و با برچسب مرجع غیرانگلیسی ارسال شد'
      : '';
    const swapNotice = resolvedPair.swappedNoticeFa ? ` · ${resolvedPair.swappedNoticeFa}` : '';
    const bundleDesc =
      (hasBothFiles
        ? 'هر ۲ فایل خام (Clean TTS + CosyVoice) + ممیزی ۱۲بعدی با جستجوی زنده AI خارجی (بدون بررسی آفلاین)'
        : 'اسکریپت خام + ممیزی ۱۲بعدی با جستجوی زنده AI خارجی (بدون بررسی آفلاین)') +
      persianSourceNotice +
      swapNotice;
    patchStudioRuntime(targetProjectId, { scriptAuditImportOpen: true });
    try {
      await runStudioConcurrentTask({
        projectId: targetProjectId,
        kind: 'script_audit_export',
        labelFa: 'ساخت بسته ممیزی اسکریپت',
        execute: async () => {
          if (copyOnly) {
            await Clipboard.setStringAsync(pkg.content);
            setProjectExternalAuditState(targetProjectId, (prev) => ({
              result: prev?.result ?? null,
              error: '',
              notice: `بسته ممیزی «${pkg.fileName}» (${bundleDesc}) کپی شد؛ به AI خارجی بدهید و فایل پاسخ JSON را Import کنید.`,
            }));
            return;
          }
          const saved = await exportUtf8TextFile(
            pkg.fileName,
            pkg.content,
            'text/markdown;charset=utf-8',
          );
          if (saved.ok) {
            setProjectExternalAuditState(targetProjectId, (prev) => ({
              result: prev?.result ?? null,
              error: '',
              notice:
                saved.method === 'android-downloads'
                  ? `بسته کامل ممیزی «${pkg.fileName}» (${bundleDesc}) در Downloads ذخیره شد؛ به AI خارجی بدهید و JSON را Import کنید.`
                  : saved.method === 'android-saf'
                    ? `بسته کامل ممیزی «${pkg.fileName}» (${bundleDesc}) در پوشه اندروید ذخیره شد؛ به AI خارجی بدهید و JSON را Import کنید.`
                    : `بسته ممیزی «${pkg.fileName}» (${bundleDesc}) آماده شد؛ به AI خارجی بدهید و JSON را Import کنید.`,
            }));
          } else {
            await Clipboard.setStringAsync(pkg.content).catch(() => undefined);
            setProjectExternalAuditState(targetProjectId, (prev) => ({
              result: prev?.result ?? null,
              error: saved.error ?? 'دانلود فایل انجام نشد؛ متن بسته در کلیپ‌بورد کپی شد.',
              notice: '',
            }));
          }
        },
      });
    } catch (err: unknown) {
      await Clipboard.setStringAsync(pkg.content).catch(() => undefined);
      setProjectExternalAuditState(targetProjectId, (prev) => ({
        result: prev?.result ?? null,
        error:
          err instanceof Error
            ? `خطا در آماده‌سازی فایل ممیزی (${err.message}) — متن در کلیپ‌بورد کپی شد.`
            : 'خطا در آماده‌سازی بسته ممیزی؛ متن در کلیپ‌بورد کپی شد.',
        notice: '',
      }));
    }
  };

  const handleImportScriptAuditResponse = async (
    rawOverride?: string,
    targetProjectIdOverride?: string,
  ) => {
    flushRegisteredInputs(studioInputFlushRef);
    const targetProjectId = targetProjectIdOverride ?? project.id;
    const rt = usePipelineRuntime.getState().byProject[targetProjectId];
    const fallbackDraft = targetProjectId === project.id ? scriptAuditImportDraft : '';
    const rawText = (rawOverride ?? rt?.scriptAuditImportDraft ?? fallbackDraft).trim();
    if (!rawText) {
      setProjectExternalAuditState(targetProjectId, (prev) => ({
        result: prev?.result ?? null,
        error: 'پاسخ JSON ممیزی خالی است.',
        notice: '',
      }));
      return;
    }
    const pkgMeta = rt?.scriptAuditPackageMeta;
    const expectedFingerprint =
      pkgMeta?.fingerprint ??
      computeResearchIdentityFingerprintFromPrefs({
        projectId: targetProjectId,
        topic: resolvedProjectCopy.topic,
        brief: resolvedProjectCopy.brief,
        prefs: effectivePrefs,
      });
    if (!pkgMeta?.requestId) {
      setProjectExternalAuditState(targetProjectId, (prev) => ({
        result: prev?.result ?? null,
        error: 'ابتدا «ساخت بسته ممیزی AI» را بزنید تا شناسه درخواست ثبت شود.',
        notice: '',
      }));
      return;
    }
    await runStudioConcurrentTask({
      projectId: targetProjectId,
      kind: 'script_audit_import',
      labelFa: 'اعتبارسنجی پاسخ ممیزی',
      execute: async () => {
        const knownExpectedHash =
          pkgMeta.requestHashes?.[pkgMeta.requestId] ?? pkgMeta.scriptContentHash;
        const res = validateAndImportScriptAuditResponse({
          rawText,
          expectedRequestId: pkgMeta.requestId,
          acceptedRequestIds: pkgMeta.acceptedRequestIds,
          expectedProjectFingerprint: expectedFingerprint,
          ...(knownExpectedHash &&
          (!pkgMeta.acceptedRequestIds || pkgMeta.acceptedRequestIds.length <= 1)
            ? { expectedScriptContentHash: knownExpectedHash }
            : {}),
        });
        if (!res.ok || !res.result) {
          setProjectExternalAuditState(targetProjectId, (prev) => ({
            result: prev?.result ?? null,
            error: `پاسخ ممیزی رد شد: ${res.errors.join(' | ')}`,
            notice: '',
          }));
          return;
        }
        const matchedId = res.matchedRequestId ?? pkgMeta.requestId;
        const isOlderRequest = matchedId !== pkgMeta.requestId;
        const stampedHash =
          pkgMeta.requestHashes?.[matchedId] ??
          (matchedId === pkgMeta.requestId ? pkgMeta.scriptContentHash : undefined);
        const reportedHash = res.result.auditedContentHash?.trim() ?? '';
        if (stampedHash && reportedHash && reportedHash !== stampedHash) {
          setProjectExternalAuditState(targetProjectId, (prev) => ({
            result: prev?.result ?? null,
            error: `پاسخ ممیزی رد شد: هش نسخه اسکریپت (${reportedHash}) با بسته requestId انتخاب‌شده (${stampedHash}) مطابقت ندارد.`,
            notice: '',
          }));
          return;
        }
        const hashFallbackNote =
          stampedHash && !reportedHash
            ? ' · هش توسط AI اعلام نشده (پیش از اعمال اصلاحات، نسخه فایل را دستی بررسی کنید)'
            : '';
        const importedResult = { ...res.result };
        const staleImportWarning = isOlderRequest
          ? ' · توجه: این پاسخ مربوط به بسته requestId قدیمی‌تر است و ممکن است منقضی (Stale) باشد'
          : '';
        setProjectExternalAuditState(targetProjectId, () => ({
          result: importedResult,
          error: '',
          notice: `پاسخ ممیزی Import شد (${importedResult.issues.length} مورد بررسی‌شدنی${res.warnings.length > 0 ? ` · ${res.warnings.length} هشدار` : ''}${hashFallbackNote}${staleImportWarning}).`,
        }));
        patchStudioRuntime(targetProjectId, {
          scriptAuditImportDraft: '',
          scriptAuditImportOpen: false,
        });
      },
    });
  };

  const handleToggleAuditIssueStatus = (issueId: string, decision: 'accepted' | 'rejected') => {
    const targetProjectId = project.id;
    setProjectExternalAuditState(targetProjectId, (current) => {
      if (!current?.result) return current;
      return {
        ...current,
        result: {
          ...current.result,
          issues: current.result.issues.map((iss) =>
            iss.id === issueId
              ? {
                  ...iss,
                  decision: iss.decision === decision ? 'pending' : decision,
                }
              : iss,
          ),
        },
      };
    });
  };

  const handleTranslateManualToEnglish = async () => {
    if (translatingManual) return;
    flushRegisteredInputs(studioInputFlushRef);
    const targetProjectId = project.id;
    const latestPrefsSnapshot = useResearch.getState().projectStudioPrefsByProject[targetProjectId];
    const topicToTranslate = latestPrefsSnapshot?.manualTopic ?? manualTopic;
    const briefToTranslate = latestPrefsSnapshot?.manualBrief ?? manualBrief;
    setManualTranslateNote('');
    setCopyError('', targetProjectId);
    setTranslatingManual(true);
    try {
      await runStudioConcurrentTask({
        projectId: targetProjectId,
        kind: 'manual_translate',
        labelFa: 'ترجمه خودکار موضوع به انگلیسی',
        execute: async () => {
          let topicUpdated = false;
          let briefUpdated = false;
          let topicUnchangedOrPersian = false;
          let briefUnchangedOrPersian = false;
          if (hasPersianScript(topicToTranslate)) {
            const enTopic = (await translateToEnglishOnline(topicToTranslate)).trim();
            const latestPrefs = useResearch.getState().projectStudioPrefsByProject[targetProjectId];
            if (enTopic && enTopic !== topicToTranslate.trim() && !hasPersianScript(enTopic)) {
              persistPrefs(
                {
                  ...(latestPrefs ? { manualBrief: latestPrefs.manualBrief } : {}),
                  manualTopic: enTopic,
                },
                targetProjectId,
              );
              topicUpdated = true;
            } else {
              topicUnchangedOrPersian = true;
            }
          }
          if (hasPersianScript(briefToTranslate)) {
            const enBrief = (await translateToEnglishOnline(briefToTranslate)).trim();
            const latestPrefs = useResearch.getState().projectStudioPrefsByProject[targetProjectId];
            if (enBrief && enBrief !== briefToTranslate.trim() && !hasPersianScript(enBrief)) {
              persistPrefs(
                {
                  ...(latestPrefs ? { manualTopic: latestPrefs.manualTopic } : {}),
                  manualBrief: enBrief,
                },
                targetProjectId,
              );
              briefUpdated = true;
            } else {
              briefUnchangedOrPersian = true;
            }
          }
          if (isSameActiveProject(targetProjectId)) {
            if (
              (topicUpdated || briefUpdated) &&
              !topicUnchangedOrPersian &&
              !briefUnchangedOrPersian
            ) {
              setManualTranslateNote('موضوع/توضیحات با موتور داخلی به انگلیسی ترجمه شد.');
              resetFeedback();
            } else if (topicUpdated || briefUpdated) {
              setManualTranslateNote(
                'بخشی از متن به انگلیسی ترجمه شد، اما بخش دیگر هنوز شامل فارسی یا بدون تغییر است.',
              );
            } else {
              setManualTranslateNote(
                'ترجمه انگلیسی کامل برگردانده نشد؛ لطفاً متن را مستقیم به انگلیسی بازنویسی کنید.',
              );
            }
          }
        },
      });
    } catch {
      if (isSameActiveProject(targetProjectId)) {
        setManualTranslateNote(
          'ترجمه آنلاین در دسترس نبود؛ می‌توانید موضوع را مستقیم انگلیسی بنویسید.',
        );
      }
    } finally {
      if (mountedRef.current) setTranslatingManual(false);
    }
  };

  const handleBackNavigation = () => {
    flushRegisteredInputs(studioInputFlushRef);
    resetFeedback();
    onBack();
  };

  const summaryBits = isManualMode
    ? !stage1SettingsGate.unlocked
      ? [
          'حالت موضوع دستی (بدون موتورهای تحقیق)',
          !stage1SettingsGate.fieldsComplete
            ? `نیازمند تکمیل ${stage1SettingsGate.missingFieldsFa.length} تنظیم در تب تنظیمات`
            : 'آماده ثبت تنظیمات و باز کردن خروجی',
        ]
      : [
          'حالت موضوع دستی (بدون رادار، اخبار، پایتون و API یوتیوب)',
          effectiveIncludeChannelIdentity ? 'هویت کانال V2.1' : 'بدون تزریق هویت',
          effectiveIncludeCosyVoicePlan
            ? `CosyVoice (${built.embeddedCosyVoiceCodes.join('·')})`
            : 'بدون کد صدا',
          ...(includeProjectLinksInManual && (built.storyCount > 0 || built.videoCount > 0)
            ? [`${built.storyCount} خبر · ${built.videoCount} ویدئو پروژه`]
            : []),
        ]
    : researchSession
      ? [
          `نشست پژوهش دستی (دور ${Math.max(1, researchSession.roundsCompleted)})`,
          `${researchSession.researchSnapshot ? researchSession.researchSnapshot.youtubeSearch.records.length : researchSession.counts.youtubeAccepted} یوتیوب`,
          `${researchSession.researchSnapshot ? researchSession.researchSnapshot.opportunityRadar.records.length + researchSession.researchSnapshot.pythonScout.records.length : researchSession.counts.radarAccepted + researchSession.counts.pythonAccepted} رادار/پایتون`,
          `${researchSession.researchSnapshot ? researchSession.researchSnapshot.channelAnalyzer.channels.length : researchSession.counts.channelsAccepted} کانال`,
          `${researchSession.externalSources.length} منبع وب AI`,
          ...(researchSession.audit.rejectedItems.length > 0
            ? [`${researchSession.audit.rejectedItems.length} نویز حذف‌شده`]
            : []),
        ]
      : [
          ...buildStudioMetaParts({
            storyCount: built.storyCount,
            videoCount: built.videoCount,
            cachedArticleCount: built.cachedArticleCount,
            transcriptVideoCount: built.transcriptVideoCount,
            liveMatchCount: 0,
            matchedSpaceCount: 0,
            gapCount: 0,
            radarVideoCount: 0,
            pythonRowCount: 0,
            channelVideoCount: 0,
            searchVideoCount: 0,
            noteCount: built.noteCount,
            quoteCount: built.quoteCount,
            timestampCount: built.timestampCount,
            glossaryCount: built.glossaryCount,
            verifiedUrlCount: built.audit.verifiedUrlCount,
          }),
          'آماده ساخت بسته مرحله ۱ (خط لوله دستی)',
        ];

  const titleIsFa = hasPersianScript(project.name);
  const briefText = project.description?.trim() ?? '';
  const briefIsFa = briefText ? hasPersianScript(briefText) : false;

  const auditToneColor = isManualMode
    ? stage1SettingsGate.unlocked
      ? palette.live
      : palette.amber
    : built.audit.readinessLevel === 'strong'
      ? palette.live
      : built.audit.readinessLevel === 'moderate'
        ? palette.amber
        : palette.danger;

  const unresolvedGapsCount = built.audit.gaps.filter((g) => !g.resolved).length;
  const desktopColumnsHeight = Math.max(540, Math.min(860, windowHeight - 210));
  const activeDesktopTab: 'research' | 'settings' =
    studioStep === 'workspace' ? 'settings' : studioStep;

  const resetTabScrolls = useCallback(() => {
    try {
      researchScrollRef.current?.scrollTo({ y: 0, animated: false });
    } catch {
      // ignore detached/hidden ScrollView refs on Android Fabric
    }
    try {
      settingsScrollRef.current?.scrollTo({ y: 0, animated: false });
    } catch {
      // ignore detached/hidden ScrollView refs on Android Fabric
    }
    try {
      workspaceScrollRef.current?.scrollTo({ y: 0, animated: false });
    } catch {
      // ignore detached/hidden ScrollView refs on Android Fabric
    }
  }, []);

  const switchStudioStep = useCallback((next: StudioStepTab) => {
    flushRegisteredInputs(studioInputFlushRef);
    setStudioStep(next);
  }, []);

  // Single contextual primary action for the current workspace view — zero duplicate buttons
  const renderPrimaryOutputButton = () => {
    if (previewTab === 'persian') {
      return (
        <Action
          title={copiedTarget === 'persian' ? 'چک فارسی کپی شد' : 'کپی پیام چک فارسی'}
          primary={promptAuth.authorized && copiedTarget !== 'persian'}
          tone={copiedTarget === 'persian' ? 'live' : 'default'}
          disabled={!promptAuth.authorized}
          onPress={() => void handleCopyText('persian')}
          icon={
            !promptAuth.authorized ? (
              <Lock size={14} color={palette.quiet} strokeWidth={2} />
            ) : copiedTarget === 'persian' ? (
              <Check size={14} color={palette.live} strokeWidth={2.2} />
            ) : (
              <Languages size={14} color={palette.black} strokeWidth={2} />
            )
          }
        />
      );
    }
    if (previewTab === 'check') {
      if (filteredExternalFixPrompt) {
        return (
          <Action
            title={
              isExternalScriptAuditStale
                ? 'ممیزی منقضی است (بازتولید)'
                : copiedTarget === 'fix'
                  ? 'دستور اصلاح کپی شد'
                  : effectiveIncludeCosyVoicePlan
                    ? 'کپی اصلاح (۲ فایل .txt)'
                    : 'کپی اصلاح (۱ فایل .txt)'
            }
            primary={!isExternalScriptAuditStale && copiedTarget !== 'fix'}
            tone={copiedTarget === 'fix' ? 'live' : 'default'}
            disabled={isExternalScriptAuditStale}
            onPress={() => void handleCopyText('fix')}
            icon={
              isExternalScriptAuditStale ? (
                <Lock size={14} color={palette.quiet} strokeWidth={2} />
              ) : copiedTarget === 'fix' ? (
                <Check size={14} color={palette.live} strokeWidth={2.2} />
              ) : (
                <Copy size={14} color={palette.black} strokeWidth={2} />
              )
            }
          />
        );
      }
      return null;
    }
    return (
      <Action
        title={resolveWorkflowCopyLabel(workflow, copiedTarget === 'main')}
        primary={promptAuth.authorized && copiedTarget !== 'main'}
        tone={copiedTarget === 'main' ? 'live' : 'default'}
        disabled={!promptAuth.authorized}
        onPress={() => void handleCopyText('main')}
        icon={
          !promptAuth.authorized ? (
            <Lock size={14} color={palette.quiet} strokeWidth={2} />
          ) : copiedTarget === 'main' ? (
            <Check size={14} color={palette.live} strokeWidth={2.2} />
          ) : (
            <Copy size={14} color={palette.black} strokeWidth={2} />
          )
        }
      />
    );
  };

  const renderResearchStep = () => (
    <View style={styles.controlsStack}>
      {/* Source Mode Switcher */}
      <View style={styles.glassCard}>
        <View style={styles.group}>
          <View style={styles.groupHead}>
            <Text style={[styles.groupLabel, styles.faRtl]}>مسیر گردآوری شواهد</Text>
            <Text style={[styles.groupHint, styles.faRtl]}>
              {isManualMode ? 'فقط موضوع دستی' : 'تحقیق ۴ موتوره + وب علمی'}
            </Text>
          </View>
          <View style={styles.segmentTrack}>
            <FastPressable
              accessibilityRole="button"
              accessibilityState={{ selected: !isManualMode }}
              onPress={() => {
                setPromptSourceMode('research');
                resetFeedback();
              }}
              style={[styles.segmentOption, !isManualMode && styles.segmentOptionActive]}
            >
              <Text
                numberOfLines={1}
                style={[
                  styles.segmentOptionText,
                  styles.faRtl,
                  !isManualMode && styles.segmentOptionTextActive,
                ]}
              >
                تحقیق کامل برنامه
              </Text>
            </FastPressable>
            <FastPressable
              accessibilityRole="button"
              accessibilityState={{ selected: isManualMode }}
              onPress={() => {
                setPromptSourceMode('manual');
                resetFeedback();
              }}
              style={[styles.segmentOption, isManualMode && styles.segmentOptionLive]}
            >
              <Text
                numberOfLines={1}
                style={[
                  styles.segmentOptionText,
                  styles.faRtl,
                  isManualMode && styles.segmentOptionTextLive,
                ]}
              >
                موضوع دستی (بدون تحقیق)
              </Text>
            </FastPressable>
          </View>
        </View>
      </View>

      {isManualMode ? (
        <View style={styles.glassCard}>
          <View style={styles.cardHeaderRow}>
            <View style={styles.cardTitleGroup}>
              <PenLine size={16} color={palette.live} strokeWidth={2} />
              <Text style={[styles.cardTitle, styles.faRtl]}>موضوع دستی — بدون موتورهای تحقیق</Text>
            </View>
          </View>
          <Text style={[styles.cardSubtext, styles.faRtl]}>
            موضوع و زاویه دلخواه را وارد کنید؛ هویت کانال V2.1، CosyVoice 3 و تنظیمات خروجی مستقیم
            روی آن اعمال می‌شوند.
          </Text>
          {!stage1SettingsGate.fieldsComplete ? (
            <View style={{ gap: 6 }}>
              <Text style={[styles.toneHint, styles.faRtl, { color: palette.amber }]}>
                {displayFaText(
                  `پرامپت خروجی تا انتخاب و ثبت تنظیمات دستی قفل است (موارد باقی‌مانده: ${stage1SettingsGate.missingFieldsFa.join('، ')}).`,
                )}
              </Text>
              {!isWideDesktop && (
                <View style={styles.chipRow}>
                  <Action
                    title="تکمیل تنظیمات در تب ۲"
                    onPress={() => switchStudioStep('settings')}
                    icon={<SlidersHorizontal size={13} color={palette.text} strokeWidth={2} />}
                  />
                </View>
              )}
            </View>
          ) : !stage1SettingsGate.unlocked ? (
            <View style={{ gap: 6 }}>
              <Text style={[styles.toneHint, styles.faRtl, { color: palette.live }]}>
                {displayFaText(
                  'همه تنظیمات انتخاب شده‌اند؛ برای باز کردن خروجی، دکمه «ثبت تنظیمات و تولید پرامپت خروجی» را در تب تنظیمات بزنید.',
                )}
              </Text>
              {!isWideDesktop && (
                <View style={styles.chipRow}>
                  <Action
                    title="ثبت تنظیمات در تب ۲"
                    primary
                    onPress={() => switchStudioStep('settings')}
                    icon={<ShieldCheck size={13} color={palette.black} strokeWidth={2} />}
                  />
                </View>
              )}
            </View>
          ) : null}
          <View style={styles.group}>
            <Text style={[styles.groupLabel, styles.faRtl]}>
              عنوان یا موضوع دلخواه (انگلیسی یا فارسی)
            </Text>
            <BufferedTextInput
              flushRegistryRef={studioInputFlushRef}
              value={manualTopic}
              onChangeText={(val) => {
                setManualTopic(val);
                setManualTranslateNote('');
                resetFeedback();
              }}
              placeholder="e.g. Why Black Holes Slowly Evaporate (Hawking Radiation)"
              placeholderTextColor={palette.quiet}
              style={[
                styles.focusInput,
                hasPersianScript(manualTopic) ? styles.faRtl : styles.enLtr,
              ]}
              maxLength={240}
            />
          </View>
          <View style={styles.group}>
            <Text style={[styles.groupLabel, styles.faRtl]}>
              توضیحات، زاویه، متن خبر یا لینک یوتیوب (اختیاری)
            </Text>
            <BufferedTextInput
              flushRegistryRef={studioInputFlushRef}
              value={manualBrief}
              onChangeText={(val) => {
                setManualBrief(val);
                setManualTranslateNote('');
                resetFeedback();
              }}
              placeholder="Optional: paste a short brief, news paragraph, or YouTube URL..."
              placeholderTextColor={palette.quiet}
              style={[
                styles.focusInput,
                styles.multilineFocusInput,
                hasPersianScript(manualBrief) ? styles.faRtl : styles.enLtr,
              ]}
              multiline
              textAlignVertical="top"
              maxLength={2000}
            />
          </View>
          {manualHasPersian && (
            <View style={styles.optionsRow}>
              <FastPressable
                accessibilityRole="button"
                accessibilityLabel="ترجمه خودکار موضوع به انگلیسی"
                isDisabled={translatingManual}
                onPress={() => void handleTranslateManualToEnglish()}
                style={[styles.toggleChip, styles.toggleChipActive]}
              >
                {translatingManual ? (
                  <ActivityIndicator size="small" color={palette.live} />
                ) : (
                  <Languages size={14} color={palette.live} strokeWidth={2} />
                )}
                <Text style={[styles.toggleText, styles.faRtl, styles.toggleTextActive]}>
                  {translatingManual
                    ? 'در حال ترجمه به انگلیسی…'
                    : 'ترجمه خودکار به انگلیسی (موتور داخلی)'}
                </Text>
              </FastPressable>
            </View>
          )}
          {!!manualTranslateNote && (
            <Text style={[styles.toneHint, styles.faRtl]}>{manualTranslateNote}</Text>
          )}
          {(stories.length > 0 || videos.length > 0) && (
            <FastPressable
              accessibilityRole="switch"
              accessibilityState={{ checked: includeProjectLinksInManual }}
              onPress={() => {
                const next = !includeProjectLinksInManual;
                setIncludeProjectLinksInManual(next);
                resetFeedback();
              }}
              style={[styles.toggleChip, includeProjectLinksInManual && styles.toggleChipActive]}
            >
              <Newspaper
                size={14}
                color={includeProjectLinksInManual ? palette.live : palette.quiet}
                strokeWidth={2}
              />
              <Text
                style={[
                  styles.toggleText,
                  styles.faRtl,
                  includeProjectLinksInManual && styles.toggleTextActive,
                ]}
              >
                {`افزودن لینک‌های ذخیره‌شده همین پروژه (${stories.length} خبر · ${videos.length} ویدئو)`}
              </Text>
            </FastPressable>
          )}
        </View>
      ) : (
        <ManualResearchPipelineCard
          projectId={project.id}
          projectName={project.name}
          projectDescription={project.description ?? ''}
          prefs={effectivePrefs}
          resolvedPillar={resolvedPillarChoice}
          resolvedNarrativeMode={resolvedNarrativeChoice}
          selectedCosyCodes={brainState.channelIdentity.recommendedCosyCodes}
          creatorSeedReferences={creatorSeedReferences}
          session={researchSession}
          brainAssessment={brainState}
          completenessGate={gateForStudio}
          onSaveSession={handleSaveResearchSession}
          onOpenSettings={() => switchStudioStep('settings')}
          onClearNotice={resetFeedback}
        />
      )}
    </View>
  );

  const handleConfirmManualSettings = () => {
    flushRegisteredInputs(studioInputFlushRef);
    const latestPrefs = useResearch.getState().projectStudioPrefsByProject[project.id];
    const latestMergedPrefs: ProjectStudioPrefs = {
      ...effectivePrefs,
      ...latestPrefs,
    };
    const latestCopy = resolveActiveProjectTopicAndBrief(project, latestMergedPrefs);
    const latestGate = verifyStage1SettingsGate({
      topic: latestCopy.topic,
      prefs: latestMergedPrefs,
    });
    if (!latestGate.fieldsComplete) return;
    persistPrefs({ settingsConfirmedAt: Date.now() });
    resetFeedback();
    switchStudioStep(isManualMode ? (isWideDesktop ? 'research' : 'workspace') : 'research');
  };

  const hasAnyManualSelection = Boolean(
    workflowChoice ||
    modeChoice ||
    longLengthChoice ||
    shortLengthChoice ||
    toneChoice ||
    audienceDepthChoice ||
    pillarChoice ||
    narrativeModeChoice ||
    productionLevelChoice ||
    persianStyleChoice ||
    storedPrefs?.settingsConfirmedAt,
  );

  const handleResetManualSettings = () => {
    persistPrefs({
      workflow: undefined,
      mode: undefined,
      longLength: undefined,
      shortLength: undefined,
      tone: undefined,
      audienceDepth: undefined,
      pillar: undefined,
      narrativeMode: undefined,
      productionLevel: undefined,
      persianStyle: undefined,
      settingsConfirmedAt: undefined,
    });
    resetFeedback();
  };

  const handleApplyStandardPreset = () => {
    persistPrefs({
      workflow: 'phase1',
      mode: 'long',
      longLength: '12-15m',
      tone: 'casual',
      audienceDepth: 'broad',
      pillar: brainState.channelIdentity.resolvedPillarId,
      narrativeMode: brainState.channelIdentity.resolvedNarrativeMode,
      productionLevel: 'standard',
      persianStyle: 'natural',
      settingsConfirmedAt: undefined,
    });
    resetFeedback();
  };

  const requiredProgress = computeStudioRequiredProgress({
    missingFields: stage1SettingsGate.missingFields,
    mode: modeChoice,
  });

  const renderSettingExplanation = (
    info: StudioSettingExplanation | undefined,
    unselectedHintFa: string,
  ) => {
    if (!info) {
      return <Text style={[styles.toneHint, styles.faRtl]}>{displayFaText(unselectedHintFa)}</Text>;
    }
    return (
      <View style={styles.explainBox}>
        <Text style={[styles.explainTitle, styles.faRtl]}>{displayFaText(info.titleFa)}</Text>
        <Text style={[styles.explainBody, styles.faRtl]}>{displayFaText(info.summaryFa)}</Text>
        {info.detailFa ? (
          <Text style={[styles.explainDetail, styles.faRtl]}>{displayFaText(info.detailFa)}</Text>
        ) : null}
      </View>
    );
  };

  const renderSettingsStep = () => (
    <View style={styles.controlsStack}>
      {/* Single clean completion summary (zero duplicate action buttons) */}
      <View style={styles.settingsProgressCard}>
        <View style={styles.settingsHeaderRow}>
          <View style={styles.settingsHeaderTitleRow}>
            {stage1SettingsGate.unlocked ? (
              <CheckCircle2 size={14} color={palette.live} strokeWidth={2.2} />
            ) : (
              <SlidersHorizontal size={14} color={palette.accent} strokeWidth={2} />
            )}
            <Text style={[styles.groupLabel, styles.faRtl, styles.settingsHeaderTitle]}>
              {stage1SettingsGate.unlocked
                ? 'تنظیمات دستی ثبت شده است'
                : 'تنظیمات دستی پروژه (هیچ گزینه‌ای پیش‌فرض نیست)'}
            </Text>
          </View>
          <View style={styles.chipRow}>
            {!stage1SettingsGate.fieldsComplete ? (
              <FastPressable
                accessibilityRole="button"
                onPress={handleApplyStandardPreset}
                style={[styles.resetLinkBtn, { borderColor: palette.accentBorder }]}
              >
                <Sparkles size={12} color={palette.accent} strokeWidth={2} />
                <Text style={[styles.resetLinkText, styles.faRtl, { color: palette.accent }]}>
                  چیدمان آماده (۱۲–۱۵د)
                </Text>
              </FastPressable>
            ) : null}
            {hasAnyManualSelection ? (
              <FastPressable
                accessibilityRole="button"
                onPress={handleResetManualSettings}
                style={styles.resetLinkBtn}
              >
                <RotateCcw size={12} color={palette.secondary} strokeWidth={2} />
                <Text style={[styles.resetLinkText, styles.faRtl]}>بازنشانی</Text>
              </FastPressable>
            ) : null}
          </View>
        </View>
        <View style={styles.settingsProgressRow}>
          <View style={styles.settingsProgressTrack}>
            <View
              style={[
                styles.settingsProgressFill,
                {
                  width: `${requiredProgress.pct}%`,
                  backgroundColor: stage1SettingsGate.fieldsComplete
                    ? palette.live
                    : palette.accent,
                },
              ]}
            />
          </View>
          <Text style={[styles.settingsProgressCount, styles.faRtl]}>
            {requiredProgress.completed} از {requiredProgress.total}
          </Text>
        </View>
        {!stage1SettingsGate.fieldsComplete && (
          <Text style={[styles.toneHint, styles.faRtl]}>
            {displayFaText(`باقی‌مانده: ${stage1SettingsGate.missingFieldsFa.join('، ')}`)}
          </Text>
        )}
        {stage1SettingsGate.fieldsComplete && !stage1SettingsGate.unlocked && (
          <Text style={[styles.toneHint, styles.faRtl, { color: palette.live }]}>
            {isManualMode
              ? 'همه موارد انتخاب شدند؛ دکمه «ثبت تنظیمات و تولید پرامپت خروجی» در پایین صفحه را بزنید.'
              : 'همه موارد انتخاب شدند؛ دکمه «ثبت تنظیمات و باز کردن مرحله ۱» در پایین صفحه را بزنید.'}
          </Text>
        )}
      </View>
      {/* Core Script & Format Essentials (Strict Manual Control) */}
      <View style={styles.glassCard}>
        <View style={styles.group}>
          <View style={styles.groupHead}>
            <Text style={[styles.groupLabel, styles.faRtl]}>۱. روش گرفتن خروجی</Text>
            <Text style={[styles.groupHint, styles.faRtl]}>
              {modeChoice === 'titles' || modeChoice === 'audit'
                ? 'تک‌مرحله‌ای (خودکار برای این قالب)'
                : workflowChoice === 'single'
                  ? 'یک‌جا: تیتر + تامنیل + ۲ فایل TTS'
                  : workflowChoice === 'phase1'
                    ? 'اول ۳ تیتر و قلاب ۲D بگیر'
                    : workflowChoice === 'phase2'
                      ? '۲ فایل TTS روی تیتر انتخابی'
                      : 'انتخاب نشده'}
            </Text>
          </View>
          <View style={styles.segmentTrack}>
            {(
              [
                { id: 'single', label: '۱ پرامپت کامل' },
                { id: 'phase1', label: 'مرحله ۱: تیتر' },
                { id: 'phase2', label: 'مرحله ۲: سناریو' },
              ] as const
            ).map((entry) => {
              const selected = workflowChoice === entry.id;
              return (
                <FastPressable
                  key={entry.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => {
                    setWorkflow(entry.id);
                    resetFeedback();
                  }}
                  style={[styles.segmentOption, selected && styles.segmentOptionActive]}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.segmentOptionText,
                      styles.faRtl,
                      selected && styles.segmentOptionTextActive,
                    ]}
                  >
                    {entry.label}
                  </Text>
                </FastPressable>
              );
            })}
          </View>
          {renderSettingExplanation(
            workflowChoice ? WORKFLOW_EXPLANATIONS[workflowChoice] : undefined,
            'روش تولید پرامپت را انتخاب کنید (۱ پرامپت یک‌جا، یا دو‌مرحله‌ای: اول تیتر و قلاب، بعد سناریو).',
          )}
          {workflowChoice === 'single' &&
            (!modeChoice || modeChoice === 'long') &&
            (longLengthChoice === '12-15m' || longLengthChoice === '18-25m') && (
              <View
                style={[
                  styles.explainBox,
                  { borderColor: palette.amberBorder, backgroundColor: palette.amberSoft },
                ]}
              >
                <Text style={[styles.explainTitle, styles.faRtl, { color: palette.amber }]}>
                  {displayFaText('توصیه برای سناریوهای ۱۲ تا ۲۵ دقیقه')}
                </Text>
                <Text style={[styles.explainBody, styles.faRtl]}>
                  {displayFaText(
                    'در حالت «۱ پرامپت کامل»، مدل گاهی میانه سناریو را خلاصه می‌کند. برای بالاترین CTR و عمق کامل، حالت «مرحله ۱: تیتر ← مرحله ۲: سناریو» پیشنهاد می‌شود (گارد ضدخلاصه‌سازی در تک‌مرحله‌ای نیز فعال است).',
                  )}
                </Text>
              </View>
            )}
          {workflowChoice === 'phase2' && (
            <View style={{ gap: 7 }}>
              <Action
                title="استخراج خودکار ۵ فیلد از پاسخ مرحله ۱ (۱-کلیک)"
                onPress={() => {
                  setPhase1ImportOpen((prev) => !prev);
                  setPhase1ImportNotice('');
                }}
              />
              {phase1ImportOpen && (
                <View style={{ gap: 6, paddingVertical: 6 }}>
                  <View style={styles.chipRow}>
                    <Action
                      title="تحلیل و پر کردن گزینه‌ها"
                      primary
                      disabled={!phase1RawInput.trim()}
                      onPress={() => {
                        flushRegisteredInputs(studioInputFlushRef);
                        const latestRaw =
                          usePipelineRuntime.getState().byProject[project.id]?.phase1RawInput ??
                          phase1RawInput;
                        const parsed = parsePhase1PackagingResponse(latestRaw);
                        setPhase1ParsedOptions(parsed);
                        if (parsed.length === 0) {
                          setPhase1ImportNotice(
                            'گزینه معتبری (Title / Thumbnail / Hook) پیدا نشد؛ ساختار پاسخ مرحله ۱ را بررسی کن.',
                          );
                          return;
                        }
                        const first = parsed[0];
                        persistPrefs({
                          selectedAngle: first.title || '',
                          selectedThumbnailText: first.thumbnailText || '',
                          selectedThumbnailVisual: first.thumbnailVisual || '',
                          selectedOpeningHook: first.openingHook || '',
                          selectedOpeningCode: first.openingCode || '',
                        });
                        resetFeedback();
                        const missingLabels: string[] = [];
                        if (!first.title?.trim()) missingLabels.push('تیتر');
                        if (!first.thumbnailText?.trim()) missingLabels.push('متن تامنیل');
                        if (!first.thumbnailVisual?.trim()) missingLabels.push('تصویر تامنیل');
                        if (!first.openingHook?.trim()) missingLabels.push('قلاب');
                        if (!first.openingCode?.trim()) missingLabels.push('کد CosyVoice');
                        const filledFields = 5 - missingLabels.length;
                        const missingWarn =
                          missingLabels.length > 0
                            ? ` · توجه: فیلد(های) خالی پاک شدند (${missingLabels.join('، ')}).`
                            : '';
                        setPhase1ImportNotice(
                          `${parsed.length} گزینه استخراج شد و «${first.label}» روی ${filledFields} از ۵ فیلد اعمال گردید.${missingWarn}`,
                        );
                      }}
                    />
                    <Action
                      title="چسباندن"
                      onPress={() => {
                        const targetProjectId = project.id;
                        void Clipboard.getStringAsync()
                          .then((clip) => {
                            if (!isSameActiveProject(targetProjectId)) return;
                            if (!clip.trim()) {
                              setPhase1ImportNotice('کلیپ‌بورد خالی است.');
                              return;
                            }
                            setPhase1RawInput(clip);
                            setPhase1ImportNotice(
                              `متن از کلیپ‌بورد چسبانده شد (${clip.length.toLocaleString()} کاراکتر).`,
                            );
                          })
                          .catch(() => {
                            if (isSameActiveProject(targetProjectId)) {
                              setPhase1ImportNotice('خواندن کلیپ‌بورد مجاز نیست.');
                            }
                          });
                      }}
                    />
                    <Action
                      title="آپلود"
                      onPress={() => {
                        const targetProjectId = project.id;
                        void pickUtf8TextFile().then((picked) => {
                          if (!isSameActiveProject(targetProjectId) || picked.cancelled) return;
                          if (picked.candidates && picked.candidates.length > 0) {
                            setPhase1SafCandidates(picked.candidates);
                            setPhase1ImportNotice('');
                            return;
                          }
                          if (picked.ok && picked.content) {
                            setPhase1SafCandidates(null);
                            setPhase1RawInput(picked.content);
                            setPhase1ImportNotice(
                              `فایل «${picked.fileName || 'response.txt'}» بارگذاری شد (${picked.content.length.toLocaleString()} کاراکتر).`,
                            );
                            return;
                          }
                          setPhase1SafCandidates(null);
                          setPhase1ImportNotice(picked.error ?? 'خواندن فایل انجام نشد.');
                        });
                      }}
                    />
                    <Action
                      title="بستن"
                      onPress={() => {
                        setPhase1ImportOpen(false);
                        setPhase1ImportNotice('');
                      }}
                    />
                  </View>
                  {!!phase1ImportNotice && (
                    <Text style={[styles.toneHint, styles.faRtl]}>
                      {displayFaText(phase1ImportNotice)}
                    </Text>
                  )}
                  {phase1SafCandidates && phase1SafCandidates.length > 0 && (
                    <View style={{ gap: 6 }}>
                      <Text style={[styles.toneHint, styles.faRtl]}>
                        چند فایل در پوشه پیدا شد — فایل پاسخ مرحله ۱ را انتخاب کنید:
                      </Text>
                      <View style={styles.chipRow}>
                        {phase1SafCandidates.slice(0, 8).map((cand) => (
                          <FastPressable
                            key={cand.uri}
                            accessibilityRole="button"
                            onPress={() => {
                              const targetProjectId = project.id;
                              void readAndroidSafTextFile(cand.uri).then((loaded) => {
                                if (!isSameActiveProject(targetProjectId)) return;
                                if (loaded.ok && loaded.content) {
                                  setPhase1SafCandidates(null);
                                  setPhase1RawInput(loaded.content);
                                  setPhase1ImportNotice(
                                    `فایل «${loaded.fileName || cand.name}» بارگذاری شد.`,
                                  );
                                  return;
                                }
                                setPhase1ImportNotice(
                                  loaded.error ?? 'خواندن فایل انتخاب‌شده انجام نشد.',
                                );
                              });
                            }}
                            style={styles.lenChip}
                          >
                            <Text style={[styles.lenText, styles.enLtr]}>{cand.name}</Text>
                          </FastPressable>
                        ))}
                      </View>
                    </View>
                  )}
                  <BufferedTextInput
                    flushRegistryRef={studioInputFlushRef}
                    value={phase1RawInput}
                    onChangeText={(val) => {
                      setPhase1RawInput(val);
                      setPhase1ImportNotice('');
                    }}
                    placeholder="کل پاسخ مرحله ۱ (Option A / B / C یا 1 / 2 / 3) را اینجا بچسبان..."
                    placeholderTextColor={palette.quiet}
                    style={[styles.focusInput, styles.faRtl, { height: 140, maxHeight: 180 }]}
                    multiline
                    scrollEnabled
                    textAlignVertical="top"
                  />
                  {phase1ParsedOptions.length > 1 && (
                    <View style={styles.chipRow}>
                      {phase1ParsedOptions.map((opt) => (
                        <FastPressable
                          key={`${opt.label}-${opt.title}`}
                          accessibilityRole="button"
                          onPress={() => {
                            persistPrefs({
                              selectedAngle: opt.title || '',
                              selectedThumbnailText: opt.thumbnailText || '',
                              selectedThumbnailVisual: opt.thumbnailVisual || '',
                              selectedOpeningHook: opt.openingHook || '',
                              selectedOpeningCode: opt.openingCode || '',
                            });
                            resetFeedback();
                            const missingLabels: string[] = [];
                            if (!opt.title?.trim()) missingLabels.push('تیتر');
                            if (!opt.thumbnailText?.trim()) missingLabels.push('متن تامنیل');
                            if (!opt.thumbnailVisual?.trim()) missingLabels.push('تصویر تامنیل');
                            if (!opt.openingHook?.trim()) missingLabels.push('قلاب');
                            if (!opt.openingCode?.trim()) missingLabels.push('کد CosyVoice');
                            const filledFields = 5 - missingLabels.length;
                            const missingWarn =
                              missingLabels.length > 0
                                ? ` · فیلدهای خالی پاک شدند: ${missingLabels.join('، ')}.`
                                : '';
                            setPhase1ImportNotice(
                              `«${opt.label}» روی ${filledFields} از ۵ فیلد قفل شد.${missingWarn}`,
                            );
                          }}
                          style={[
                            styles.toneChip,
                            selectedAngle.trim() === opt.title.trim() && styles.toneChipActive,
                          ]}
                        >
                          <Text
                            style={[
                              styles.toneText,
                              styles.enLtr,
                              selectedAngle.trim() === opt.title.trim() && styles.toneTextActive,
                            ]}
                          >
                            {`${opt.label}${opt.title ? `: ${opt.title.slice(0, 32)}` : ''}`}
                          </Text>
                        </FastPressable>
                      ))}
                    </View>
                  )}
                </View>
              )}
              {!isManualMode &&
                (researchSession?.audit.episodeBrief?.recommendedTitles.length ?? 0) > 0 && (
                  <View style={{ gap: 5 }}>
                    <Text style={[styles.toneHint, styles.faRtl]}>
                      انتخاب سریع از تیترهای پیشنهادی (یا تیتر خودت را پایین بچسبان):
                    </Text>
                    <View style={styles.chipRow}>
                      {researchSession?.audit.episodeBrief?.recommendedTitles.map((titleSeed) => {
                        const chosen = selectedAngle.trim() === titleSeed.trim();
                        return (
                          <FastPressable
                            key={titleSeed}
                            accessibilityRole="button"
                            accessibilityState={{ selected: chosen }}
                            onPress={() => {
                              setSelectedAngle(titleSeed);
                              resetFeedback();
                            }}
                            style={[styles.toneChip, chosen && styles.toneChipActive]}
                          >
                            <Text
                              style={[
                                styles.toneText,
                                styles.enLtr,
                                chosen && styles.toneTextActive,
                              ]}
                            >
                              {titleSeed}
                            </Text>
                          </FastPressable>
                        );
                      })}
                    </View>
                  </View>
                )}
              <BufferedTextInput
                flushRegistryRef={studioInputFlushRef}
                value={selectedAngle}
                onChangeText={(val) => {
                  setSelectedAngle(val);
                  resetFeedback();
                }}
                placeholder="تیتر برنده مرحله ۱ را اینجا بچسبان تا سناریو روی همان قفل شود..."
                placeholderTextColor={palette.quiet}
                style={[styles.focusInput, styles.faRtl]}
                maxLength={320}
              />
              <BufferedTextInput
                flushRegistryRef={studioInputFlushRef}
                value={selectedThumbnailText}
                onChangeText={(val) => {
                  persistPrefs({ selectedThumbnailText: val });
                  resetFeedback();
                }}
                placeholder="اختیاری — متن ۲ تا ۴ کلمه‌ای تامنیل برنده..."
                placeholderTextColor={palette.quiet}
                style={[styles.focusInput, styles.faRtl]}
                maxLength={120}
              />
              <BufferedTextInput
                flushRegistryRef={studioInputFlushRef}
                value={selectedThumbnailVisual}
                onChangeText={(val) => {
                  persistPrefs({ selectedThumbnailVisual: val });
                  resetFeedback();
                }}
                placeholder="اختیاری — توضیح کوتاه تصویر تامنیل برنده..."
                placeholderTextColor={palette.quiet}
                style={[styles.focusInput, styles.faRtl]}
                maxLength={240}
              />
              <BufferedTextInput
                flushRegistryRef={studioInputFlushRef}
                value={selectedOpeningHook}
                onChangeText={(val) => {
                  persistPrefs({ selectedOpeningHook: val });
                  resetFeedback();
                }}
                placeholder="اختیاری — قلاب ۰ تا ۵ ثانیه برنده..."
                placeholderTextColor={palette.quiet}
                style={[styles.focusInput, styles.faRtl]}
                maxLength={360}
              />
              <BufferedTextInput
                flushRegistryRef={studioInputFlushRef}
                value={selectedOpeningCode}
                onChangeText={(val) => {
                  persistPrefs({ selectedOpeningCode: val });
                  resetFeedback();
                }}
                placeholder="اختیاری — کد آغازین CosyVoice (مثلاً [COSYVOICE D])..."
                placeholderTextColor={palette.quiet}
                style={[styles.focusInput, styles.faRtl]}
                maxLength={60}
              />
            </View>
          )}
        </View>

        <View style={styles.hairlineDivider} />

        <View style={styles.group}>
          <View style={styles.groupHead}>
            <Text style={[styles.groupLabel, styles.faRtl]}>۲. قالب خروجی ویدئو</Text>
            {!modeChoice && <Text style={[styles.groupHint, styles.faRtl]}>انتخاب نشده</Text>}
          </View>
          <View style={styles.modeGrid}>
            {PROMPT_MODES.map((entry) => {
              const selected = modeChoice === entry.id;
              return (
                <FastPressable
                  key={entry.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => {
                    setMode(entry.id);
                    if (
                      (entry.id === 'titles' || entry.id === 'audit') &&
                      (!workflowChoice ||
                        workflowChoice === 'phase1' ||
                        workflowChoice === 'phase2')
                    ) {
                      setWorkflow('single');
                    }
                    resetFeedback();
                  }}
                  style={[styles.modeTile, selected && styles.modeTileActive]}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.modeTileTitle,
                      styles.faRtl,
                      selected && styles.modeTileTitleActive,
                    ]}
                  >
                    {entry.label}
                  </Text>
                  <Text numberOfLines={2} style={[styles.modeTileHint, styles.faRtl]}>
                    {entry.hint}
                  </Text>
                </FastPressable>
              );
            })}
          </View>
          {renderSettingExplanation(
            modeChoice ? MODE_EXPLANATIONS[modeChoice] : undefined,
            'قالب خروجی را انتخاب کنید تا توضیح دقیق و تعداد کلمات استاندارد (بر اساس V2.1) نمایش داده شود.',
          )}
        </View>

        {(modeChoice === 'long' || modeChoice === 'short') && (
          <>
            <View style={styles.hairlineDivider} />
            <View style={styles.group}>
              <View style={styles.groupHead}>
                <Text style={[styles.groupLabel, styles.faRtl]}>مدت هدف ویدئو</Text>
                {((modeChoice === 'long' && !longLengthChoice) ||
                  (modeChoice === 'short' && !shortLengthChoice)) && (
                  <Text style={[styles.groupHint, styles.faRtl]}>انتخاب نشده</Text>
                )}
              </View>
              <View style={styles.segmentTrack}>
                {modeChoice === 'short'
                  ? SHORT_LENGTH_OPTIONS.map((opt) => {
                      const selected = shortLengthChoice === opt.id;
                      return (
                        <FastPressable
                          key={opt.id}
                          accessibilityRole="button"
                          accessibilityState={{ selected }}
                          onPress={() => {
                            setShortLength(opt.id);
                            resetFeedback();
                          }}
                          style={[styles.segmentOption, selected && styles.segmentOptionLive]}
                        >
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.segmentOptionText,
                              styles.faRtl,
                              selected && styles.segmentOptionTextLive,
                            ]}
                          >
                            {opt.label}
                          </Text>
                        </FastPressable>
                      );
                    })
                  : LONG_LENGTH_OPTIONS.map((opt) => {
                      const selected = longLengthChoice === opt.id;
                      return (
                        <FastPressable
                          key={opt.id}
                          accessibilityRole="button"
                          accessibilityState={{ selected }}
                          onPress={() => {
                            setLongLength(opt.id);
                            resetFeedback();
                          }}
                          style={[styles.segmentOption, selected && styles.segmentOptionLive]}
                        >
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.segmentOptionText,
                              styles.faRtl,
                              selected && styles.segmentOptionTextLive,
                            ]}
                          >
                            {opt.label}
                          </Text>
                        </FastPressable>
                      );
                    })}
              </View>
              {renderSettingExplanation(
                modeChoice === 'short'
                  ? shortLengthChoice
                    ? LENGTH_EXPLANATIONS[shortLengthChoice]
                    : undefined
                  : longLengthChoice
                    ? LENGTH_EXPLANATIONS[longLengthChoice]
                    : undefined,
                'مدت هدف ویدئو را انتخاب کنید (سرعت مرجع CosyVoice حدود ۱۵۲ کلمه در دقیقه است).',
              )}
            </View>
          </>
        )}

        <View style={styles.hairlineDivider} />

        <View style={styles.group}>
          <View style={styles.groupHead}>
            <Text style={[styles.groupLabel, styles.faRtl]}>۳. لحن انگلیسی یوتیوب</Text>
            <Text style={[styles.groupHint, styles.faRtl]}>
              {activeToneMeta ? activeToneMeta.label : 'انتخاب نشده'}
            </Text>
          </View>
          <View style={styles.toneGrid}>
            {PROMPT_TONES.map((entry) => {
              const selected = toneChoice === entry.id;
              return (
                <FastPressable
                  key={entry.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => {
                    setTone(entry.id);
                    resetFeedback();
                  }}
                  style={[styles.toneTile, selected && styles.toneTileActive]}
                >
                  <Text
                    numberOfLines={2}
                    style={[styles.toneText, styles.faRtl, selected && styles.toneTextActive]}
                  >
                    {entry.label}
                  </Text>
                </FastPressable>
              );
            })}
          </View>
          {activeToneMeta
            ? renderSettingExplanation(
                {
                  titleFa: `${activeToneMeta.label} (${activeToneMeta.enLabel})`,
                  summaryFa: activeToneMeta.shortHint,
                  detailFa:
                    'بر اساس راهنمای CosyVoice 3 (v4.0): کدهای پیشنهادی به صورت کامل و جداگانه در بخش‌های سناریو اعمال می‌شوند و از توکن نامعتبر [PAUSE] استفاده نمی‌شود.',
                },
                '',
              )
            : renderSettingExplanation(
                undefined,
                'لحن اصلی گویندگی و روایت انگلیسی ویدئو را دستی انتخاب کنید.',
              )}
        </View>

        <View style={styles.hairlineDivider} />

        <View style={styles.group}>
          <View style={styles.groupHead}>
            <Text style={[styles.groupLabel, styles.faRtl]}>سطح مخاطب و عمق علمی</Text>
            {!audienceDepthChoice && (
              <Text style={[styles.groupHint, styles.faRtl]}>انتخاب نشده</Text>
            )}
          </View>
          <View style={styles.segmentTrack}>
            {AUDIENCE_DEPTH_OPTIONS.map((opt) => {
              const selected = audienceDepthChoice === opt.id;
              return (
                <FastPressable
                  key={opt.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => {
                    setAudienceDepth(opt.id);
                    resetFeedback();
                  }}
                  style={[styles.segmentOption, selected && styles.segmentOptionActive]}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.segmentOptionText,
                      styles.faRtl,
                      selected && styles.segmentOptionTextActive,
                    ]}
                  >
                    {opt.label}
                  </Text>
                </FastPressable>
              );
            })}
          </View>
          {renderSettingExplanation(
            audienceDepthChoice ? AUDIENCE_DEPTH_EXPLANATIONS[audienceDepthChoice] : undefined,
            'عمق علمی و شیوه توضیح‌دادن موضوع را مطابق مخاطب هدف انتخاب کنید.',
          )}
        </View>

        <View style={styles.hairlineDivider} />

        <View style={styles.group}>
          <Text style={[styles.groupLabel, styles.faRtl]}>زاویه یا تمرکز دلخواه (اختیاری)</Text>
          <BufferedTextInput
            flushRegistryRef={studioInputFlushRef}
            value={customFocus}
            onChangeText={(val) => {
              setCustomFocus(val);
              resetFeedback();
            }}
            placeholder="مثلاً: مقایسه دقیق TON 618 با Phoenix A یا تاکید روی مسائل حل‌نشده..."
            placeholderTextColor={palette.quiet}
            style={[styles.focusInput, styles.faRtl]}
            maxLength={240}
          />
        </View>
      </View>

      {/* Progressive Disclosure Drawers: Identity V2.1, Voice Card, CosyVoice 3 */}
      <View style={styles.glassCard}>
        {/* 1. Channel Identity V2.1 & Strategy Accordion */}
        <View style={styles.voiceBox}>
          <FastPressable
            accessibilityRole="button"
            accessibilityState={{ expanded: effectiveIdentityExpanded }}
            onPress={() => {
              if (!hasMissingIdentitySetting) {
                setIdentityExpanded((prev) => !prev);
              }
            }}
            style={styles.voiceHeader}
          >
            <View style={styles.voiceTitleRow}>
              <Compass size={15} color={palette.accent} strokeWidth={2} />
              <View style={styles.accordionTitleCol}>
                <Text style={[styles.voiceTitle, styles.faRtl]}>
                  هویت کانال (V2.1)، ستون و فکت‌چک
                  {hasMissingIdentitySetting ? ' · الزامی' : ''}
                </Text>
                <Text numberOfLines={1} style={[styles.accordionSub, styles.faRtl]}>
                  {`${pillarChoice ? CHANNEL_PILLARS.find((p) => p.id === pillarChoice)?.labelFa : 'ستون انتخاب‌نشده'} · ${narrativeModeChoice ? (narrativeModeChoice === 'investigation' ? 'تحقیقی' : 'مکانیزم/مقیاس') : 'روایت انتخاب‌نشده'} · ${productionLevelChoice ? 'تولید انتخاب‌شده' : 'سطح تولید انتخاب‌نشده'}`}
                </Text>
              </View>
            </View>
            {effectiveIdentityExpanded ? (
              <ChevronUp size={16} color={palette.secondary} strokeWidth={2} />
            ) : (
              <ChevronDown size={16} color={palette.secondary} strokeWidth={2} />
            )}
          </FastPressable>
          {effectiveIdentityExpanded && (
            <View style={styles.voiceFields}>
              <Text style={[styles.toneHint, styles.faRtl]}>
                تزریق مرجع‌ها به‌صورت ثابت و خودکار طبق ساختار برنامه انجام می‌شود: هویت کانال V2.1 در
                مرحله ۱ تحقیق، ممیزی/پیگیری و همه پرامپت‌های نهایی حضور دارد؛ راهنمای CosyVoice 3
                (نسخه ۴) فقط در تولید سناریوی کامل (۱ پرامپت کامل یا مرحله ۲ دو‌مرحله‌ای) و ممیزی
                اسکریپت تزریق می‌شود؛ فکت‌چک وب نیز همیشه اجباری است.
              </Text>

              <View style={styles.group}>
                <View style={styles.groupHead}>
                  <Text style={[styles.groupLabel, styles.faRtl]}>ستون محتوایی کانال</Text>
                  <Text style={[styles.groupHint, styles.faRtl]}>
                    {pillarChoice
                      ? CHANNEL_PILLARS.find((p) => p.id === pillarChoice)?.labelFa
                      : 'انتخاب نشده'}
                  </Text>
                </View>
                <View style={styles.chipRow}>
                  {CHANNEL_PILLARS.map((p) => {
                    const selected = pillarChoice === p.id;
                    return (
                      <FastPressable
                        key={p.id}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        onPress={() => {
                          setPillar(p.id);
                          resetFeedback();
                        }}
                        style={[styles.toneChip, selected && styles.toneChipActive]}
                      >
                        <Text
                          style={[styles.toneText, styles.faRtl, selected && styles.toneTextActive]}
                        >
                          {p.labelFa}
                        </Text>
                      </FastPressable>
                    );
                  })}
                </View>
                {renderSettingExplanation(
                  pillarChoice ? PILLAR_EXPLANATIONS[pillarChoice] : undefined,
                  'یکی از ۳ ستون محتوایی سند هویت V2.1 را انتخاب کنید تا زاویه و پرسش محوری قفل شود.',
                )}
              </View>

              <View style={styles.group}>
                <View style={styles.groupHead}>
                  <Text style={[styles.groupLabel, styles.faRtl]}>
                    حالت روایت (Show How We Know)
                  </Text>
                  <Text style={[styles.groupHint, styles.faRtl]}>
                    {narrativeModeChoice
                      ? narrativeModeChoice === 'investigation'
                        ? 'تحقیقی'
                        : 'مکانیزم/مقیاس'
                      : 'انتخاب نشده'}
                  </Text>
                </View>
                <View style={styles.segmentTrack}>
                  {NARRATIVE_MODES.map((nm) => {
                    const selected = narrativeModeChoice === nm.id;
                    return (
                      <FastPressable
                        key={nm.id}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        onPress={() => {
                          setNarrativeMode(nm.id);
                          resetFeedback();
                        }}
                        style={[styles.segmentOption, selected && styles.segmentOptionActive]}
                      >
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.segmentOptionText,
                            styles.faRtl,
                            selected && styles.segmentOptionTextActive,
                          ]}
                        >
                          {nm.id === 'investigation' ? 'تحقیقی' : 'مکانیزم/مقیاس'}
                        </Text>
                      </FastPressable>
                    );
                  })}
                </View>
                {renderSettingExplanation(
                  narrativeModeChoice
                    ? NARRATIVE_MODE_EXPLANATIONS[narrativeModeChoice]
                    : undefined,
                  'حالت روایت را انتخاب کنید: «تحقیقی» برای پرسش‌های باز، یا «مکانیزم و مقیاس» برای فیزیک شناخته‌شده.',
                )}
              </View>

              <View style={styles.group}>
                <View style={styles.groupHead}>
                  <Text style={[styles.groupLabel, styles.faRtl]}>سطح پیچیدگی تولید (۲D)</Text>
                  {!productionLevelChoice && (
                    <Text style={[styles.groupHint, styles.faRtl]}>انتخاب نشده</Text>
                  )}
                </View>
                <View style={styles.segmentTrack}>
                  {PRODUCTION_LEVELS.map((lv) => {
                    const selected = productionLevelChoice === lv.id;
                    return (
                      <FastPressable
                        key={lv.id}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        onPress={() => {
                          setProductionLevel(lv.id);
                          resetFeedback();
                        }}
                        style={[styles.segmentOption, selected && styles.segmentOptionLive]}
                      >
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.segmentOptionText,
                            styles.faRtl,
                            selected && styles.segmentOptionTextLive,
                          ]}
                        >
                          {lv.id === 'standard'
                            ? 'Standard'
                            : lv.id === 'signature'
                              ? 'Signature'
                              : 'Update'}
                        </Text>
                      </FastPressable>
                    );
                  })}
                </View>
                {renderSettingExplanation(
                  productionLevelChoice
                    ? PRODUCTION_LEVEL_EXPLANATIONS[productionLevelChoice]
                    : undefined,
                  'سطح پیچیدگی تولید ۲D (تک‌نفره: Cavalry / Natron / Affinity / Filmora) را مشخص کنید.',
                )}
              </View>

              <View style={styles.group}>
                <View style={styles.groupHead}>
                  <Text style={[styles.groupLabel, styles.faRtl]}>سبک چک فارسی (اختیاری)</Text>
                  <Text style={[styles.groupHint, styles.faRtl]}>
                    {persianStyleChoice
                      ? persianStyleChoice === 'natural'
                        ? 'گوش‌پسند'
                        : 'ترجمه وفادار'
                      : 'انتخاب نشده'}
                  </Text>
                </View>
                <View style={styles.segmentTrack}>
                  {(
                    [
                      { id: 'natural', label: 'گوش‌پسند و طبیعی' },
                      { id: 'faithful', label: 'ترجمه وفادار' },
                    ] as const
                  ).map((opt) => {
                    const selected = persianStyleChoice === opt.id;
                    return (
                      <FastPressable
                        key={opt.id}
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        onPress={() => {
                          setPersianStyle(opt.id);
                          resetFeedback();
                        }}
                        style={[styles.segmentOption, selected && styles.segmentOptionActive]}
                      >
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.segmentOptionText,
                            styles.faRtl,
                            selected && styles.segmentOptionTextActive,
                          ]}
                        >
                          {opt.label}
                        </Text>
                      </FastPressable>
                    );
                  })}
                </View>
                {renderSettingExplanation(
                  persianStyleChoice ? PERSIAN_STYLE_EXPLANATIONS[persianStyleChoice] : undefined,
                  'اختیاری: مشخص کنید پیام «ترجمه و چک فارسی» روان و گوش‌پسند باشد یا وفادار به ساختار انگلیسی.',
                )}
              </View>
            </View>
          )}
        </View>

        <View style={styles.hairlineDivider} />

        {/* 2. Creator Voice Card */}
        <View style={styles.voiceBox}>
          <FastPressable
            accessibilityRole="button"
            accessibilityState={{ expanded: voiceExpanded }}
            onPress={() => setVoiceExpanded((prev) => !prev)}
            style={styles.voiceHeader}
          >
            <View style={styles.voiceTitleRow}>
              <Mic
                size={15}
                color={hasVoiceCardContent(voiceCard) ? palette.live : palette.secondary}
                strokeWidth={2}
              />
              <View style={styles.accordionTitleCol}>
                <Text style={[styles.voiceTitle, styles.faRtl]}>
                  کارت صدای کانال (متنی و آماده TTS)
                </Text>
                <Text numberOfLines={1} style={[styles.accordionSub, styles.faRtl]}>
                  {hasVoiceCardContent(voiceCard)
                    ? 'فعال · لحن اختصاصی گوینده ذخیره شده'
                    : 'اختیاری · انتخاب سبک بیان یا نمونه متن'}
                </Text>
              </View>
            </View>
            {voiceExpanded ? (
              <ChevronUp size={16} color={palette.secondary} strokeWidth={2} />
            ) : (
              <ChevronDown size={16} color={palette.secondary} strokeWidth={2} />
            )}
          </FastPressable>
          {voiceExpanded && (
            <View style={styles.voiceFields}>
              <Text style={[styles.toneHint, styles.faRtl]}>
                این بخش فقط متنی است (نیازی به ضبط صدا نیست) — کمک می‌کند متن انگلیسی شبیه سبک بیان
                تو و آماده صداگذاری هوش مصنوعی (TTS) شود، یا یکی از سبک‌های آماده را انتخاب کن:
              </Text>
              <View style={styles.chipRow}>
                {VOICE_CARD_PRESETS.map((preset) => {
                  const isActive = voiceCard.sampleHook.trim() === preset.card.sampleHook.trim();
                  return (
                    <FastPressable
                      key={preset.id}
                      accessibilityRole="button"
                      accessibilityState={{ selected: isActive }}
                      onPress={() => {
                        setVoiceCard({ ...preset.card, updatedAt: Date.now() });
                        resetFeedback();
                      }}
                      style={[styles.toneChip, isActive && styles.toneChipActive]}
                    >
                      <Text
                        style={[styles.toneText, styles.faRtl, isActive && styles.toneTextActive]}
                      >
                        {preset.labelFa}
                      </Text>
                    </FastPressable>
                  );
                })}
              </View>
              <BufferedTextInput
                flushRegistryRef={studioInputFlushRef}
                value={voiceCard.sampleHook}
                onChangeText={(val) => {
                  setVoiceCard((prev) => ({ ...prev, sampleHook: val }));
                  resetFeedback();
                }}
                placeholder="۱ یا ۲ خط قلاب انگلیسی که سبک خودت را نشان می‌دهد (متنی)..."
                placeholderTextColor={palette.quiet}
                style={[styles.focusInput, styles.multilineFocusInput, styles.enLtr]}
                multiline
                textAlignVertical="top"
                maxLength={600}
              />
              <BufferedTextInput
                flushRegistryRef={studioInputFlushRef}
                value={voiceCard.sampleVoice}
                onChangeText={(val) => {
                  setVoiceCard((prev) => ({ ...prev, sampleVoice: val }));
                  resetFeedback();
                }}
                placeholder="یک پاراگراف کوتاه نمونه لحن انگلیسی دلخواه برای گویندگی AI..."
                placeholderTextColor={palette.quiet}
                style={[styles.focusInput, styles.multilineFocusInputLarge, styles.enLtr]}
                multiline
                textAlignVertical="top"
                maxLength={1200}
              />
              <BufferedTextInput
                flushRegistryRef={studioInputFlushRef}
                value={voiceCard.avoidPhrases}
                onChangeText={(val) => {
                  setVoiceCard((prev) => ({ ...prev, avoidPhrases: val }));
                  resetFeedback();
                }}
                placeholder="کلمات یا تشبیه‌هایی که دوست نداری (با ویرگول جدا کن)..."
                placeholderTextColor={palette.quiet}
                style={[styles.focusInput, styles.multilineFocusInput, styles.faRtl]}
                multiline
                textAlignVertical="top"
                maxLength={400}
              />
              <View style={styles.voiceSaveRow}>
                <Text style={[styles.toneHint, styles.faRtl, { flex: 1 }]}>
                  فقط روی دستگاه ذخیره می‌شود (بدون AI API).
                </Text>
                {hasVoiceCardContent(voiceCard) && (
                  <FastPressable
                    accessibilityRole="button"
                    onPress={() => {
                      setCopyError('');
                      setVoiceCard({ ...EMPTY_VOICE_CARD });
                      void saveCreatorVoiceCard(EMPTY_VOICE_CARD);
                      resetFeedback();
                    }}
                    style={styles.lenChip}
                  >
                    <Text style={[styles.lenText, styles.faRtl]}>پاک کردن</Text>
                  </FastPressable>
                )}
                <FastPressable
                  accessibilityRole="button"
                  onPress={() => {
                    flushRegisteredInputs(studioInputFlushRef);
                    setCopyError('');
                    void saveCreatorVoiceCard(voiceCard).then((ok) => {
                      if (!mountedRef.current) return;
                      if (!ok) {
                        setCopyError('ذخیره کارت صدا روی دستگاه ناموفق بود.');
                        return;
                      }
                      setVoiceSavedFlash(true);
                      if (voiceSavedTimerRef.current) clearTimeout(voiceSavedTimerRef.current);
                      voiceSavedTimerRef.current = setTimeout(() => {
                        if (mountedRef.current) setVoiceSavedFlash(false);
                      }, 1800);
                    });
                  }}
                  style={[styles.lenChip, voiceSavedFlash && styles.lenChipActive]}
                >
                  <Text
                    style={[styles.lenText, styles.faRtl, voiceSavedFlash && styles.lenTextActive]}
                  >
                    {voiceSavedFlash ? 'ذخیره شد' : 'ذخیره'}
                  </Text>
                </FastPressable>
              </View>
            </View>
          )}
        </View>

        <View style={styles.hairlineDivider} />

        {/* 3. CosyVoice 3 v4.0 Quick-Copy Instructions & Section 9 Fixes */}
        <View style={styles.voiceBox}>
          <FastPressable
            accessibilityRole="button"
            accessibilityState={{ expanded: cosyExpanded }}
            onPress={() => setCosyExpanded((prev) => !prev)}
            style={styles.voiceHeader}
          >
            <View style={styles.voiceTitleRow}>
              <Volume2 size={15} color={palette.nebula} strokeWidth={2} />
              <View style={styles.accordionTitleCol}>
                <Text style={[styles.voiceTitle, styles.faRtl]}>
                  دستورهای آماده CosyVoice 3 (نسخه ۴)
                </Text>
                <Text numberOfLines={1} style={[styles.accordionSub, styles.faRtl]}>
                  {effectiveIncludeCosyVoicePlan
                    ? `کدهای پیشنهادی همین پرامپت: ${built.embeddedCosyVoiceCodes.join('، ')}`
                    : 'در حالت بسته‌بندی/ممیزی در پرامپت تزریق نمی‌شود (فقط برای سناریوی کامل)'}
                </Text>
              </View>
            </View>
            {cosyExpanded ? (
              <ChevronUp size={16} color={palette.secondary} strokeWidth={2} />
            ) : (
              <ChevronDown size={16} color={palette.secondary} strokeWidth={2} />
            )}
          </FastPressable>
          {cosyExpanded && (
            <View style={styles.voiceFields}>
              <Text style={[styles.toneHint, styles.enLtr]}>
                Speaker: {COSYVOICE_META.speaker} · Mode: {COSYVOICE_META.mode} · Speed:{' '}
                {COSYVOICE_META.speed}
              </Text>
              <Text style={[styles.toneHint, styles.faRtl]}>
                برای هر بخش معنایی فقط یک Instruction کامل کپی کن (هرگز چند دستور را به هم نچسبان).
              </Text>
              <Text style={[styles.toneHint, styles.faRtl, { color: palette.amber }]}>
                هشدار: توکن [PAUSE] در CosyVoice 3 پشتیبانی نمی‌شود و ممکن است با صدا خوانده شود؛ از
                نقطه‌گذاری یا [breath] کم‌تعداد استفاده کن.
              </Text>
              {isTragicTopic ? (
                <Text style={[styles.toneHint, styles.faRtl, { color: palette.amber }]}>
                  محافظ موضوعات تراژیک فعال است: کدهای طنز خشک (I و J) برای این اپیزود غیرمجاز و حذف
                  شده‌اند.
                </Text>
              ) : null}
              <View style={styles.chipRow}>
                <FastPressable
                  accessibilityRole="button"
                  onPress={() =>
                    void handleCopyCosySnippet(
                      'identity-v21',
                      buildChannelIdentityExportText({
                        pillar: built.resolvedPillar.id,
                        narrativeMode: built.resolvedNarrativeMode.id,
                        productionLevel: built.resolvedProductionLevel.id,
                        isSensitiveTragedy: isTragicTopic,
                      }),
                    )
                  }
                  style={[styles.lenChip, copiedCosyId === 'identity-v21' && styles.lenChipActive]}
                >
                  <Text
                    style={[
                      styles.lenText,
                      styles.faRtl,
                      copiedCosyId === 'identity-v21' && styles.lenTextActive,
                    ]}
                  >
                    {copiedCosyId === 'identity-v21' ? 'مرجع هویت کپی شد ✓' : 'کپی مرجع هویت V2.1'}
                  </Text>
                </FastPressable>
                <FastPressable
                  accessibilityRole="button"
                  onPress={() => void handleDownloadTxt('identity')}
                  style={styles.lenChip}
                >
                  <Text style={[styles.lenText, styles.faRtl]}>دریافت مرجع هویت V2.1</Text>
                </FastPressable>
                <FastPressable
                  accessibilityRole="button"
                  onPress={() =>
                    void handleCopyCosySnippet(
                      'cosyvoice-v4',
                      buildCosyVoiceExportText(built.embeddedCosyVoiceCodes, {
                        isSensitiveTragedy: isTragicTopic,
                      }),
                    )
                  }
                  style={[styles.lenChip, copiedCosyId === 'cosyvoice-v4' && styles.lenChipActive]}
                >
                  <Text
                    style={[
                      styles.lenText,
                      styles.faRtl,
                      copiedCosyId === 'cosyvoice-v4' && styles.lenTextActive,
                    ]}
                  >
                    {copiedCosyId === 'cosyvoice-v4'
                      ? 'راهنمای صدا کپی شد ✓'
                      : 'کپی راهنمای صدای v4'}
                  </Text>
                </FastPressable>
                <FastPressable
                  accessibilityRole="button"
                  onPress={() => void handleDownloadTxt('cosyvoice')}
                  style={styles.lenChip}
                >
                  <Text style={[styles.lenText, styles.faRtl]}>دریافت راهنمای صدای v4</Text>
                </FastPressable>
              </View>
              {COSYVOICE_INSTRUCTIONS.filter(
                (i) =>
                  !(isTragicTopic && (i.code === 'I' || i.code === 'J')) &&
                  (showAllCosy || built.embeddedCosyVoiceCodes.includes(i.code)),
              ).map((entry) => {
                const isCopied = copiedCosyId === `ins-${entry.code}`;
                return (
                  <View key={entry.code} style={styles.cosyRow}>
                    <View style={styles.cosyMeta}>
                      <Text style={[styles.cosyTitle, styles.faRtl]}>
                        کد {entry.code} — {entry.labelFa}
                      </Text>
                      <Text style={[styles.cosySub, styles.faRtl]}>{entry.useForFa}</Text>
                    </View>
                    <FastPressable
                      accessibilityRole="button"
                      onPress={() =>
                        void handleCopyCosySnippet(`ins-${entry.code}`, entry.enInstruction)
                      }
                      style={[styles.lenChip, isCopied && styles.lenChipActive]}
                    >
                      <Text
                        style={[styles.lenText, styles.faRtl, isCopied && styles.lenTextActive]}
                      >
                        {isCopied ? 'کپی شد' : 'کپی دستور'}
                      </Text>
                    </FastPressable>
                  </View>
                );
              })}
              <FastPressable
                accessibilityRole="button"
                onPress={() => setShowAllCosy((prev) => !prev)}
                style={styles.lenChip}
              >
                <Text style={[styles.lenText, styles.faRtl]}>
                  {showAllCosy
                    ? 'فقط کدهای پیشنهادی همین پرامپت'
                    : isTragicTopic
                      ? 'نمایش کدهای مجاز (بدون I و J)'
                      : 'نمایش همه ۱۷ کد (A تا Q)'}
                </Text>
              </FastPressable>
              <Text style={[styles.groupLabel, styles.faRtl]}>
                اصلاح یک‌خطی بخش ۹ (فقط اگر ایراد صوتی شنیدی):
              </Text>
              <View style={styles.chipRow}>
                {COSYVOICE_FIX_SNIPPETS.map((fix) => {
                  const isCopied = copiedCosyId === `fix-${fix.id}`;
                  return (
                    <FastPressable
                      key={fix.id}
                      accessibilityRole="button"
                      onPress={() => void handleCopyCosySnippet(`fix-${fix.id}`, fix.enSnippet)}
                      style={[styles.toneChip, isCopied && styles.lenChipActive]}
                    >
                      <Text
                        style={[styles.toneText, styles.faRtl, isCopied && styles.lenTextActive]}
                      >
                        {isCopied ? 'کپی شد ✓' : fix.issueFa}
                      </Text>
                    </FastPressable>
                  );
                })}
              </View>
            </View>
          )}
        </View>
      </View>

      <View style={styles.glassCard}>
        <View style={styles.groupHead}>
          <Text style={[styles.groupLabel, styles.faRtl]}>
            {isManualMode ? 'تأیید تنظیمات و تولید پرامپت دستی' : 'تأیید تنظیمات دستی تحقیق'}
          </Text>
          <Text
            style={[
              styles.groupHint,
              styles.faRtl,
              stage1SettingsGate.unlocked ? { color: palette.live } : { color: palette.amber },
            ]}
          >
            {stage1SettingsGate.unlocked
              ? isManualMode
                ? 'خروجی دستی باز است'
                : 'مرحله ۱ باز است'
              : stage1SettingsGate.fieldsComplete
                ? 'آماده ثبت نهایی'
                : `${stage1SettingsGate.missingFieldsFa.length} مورد باقی‌مانده`}
          </Text>
        </View>
        <Text style={[styles.toneHint, styles.faRtl]}>
          {displayFaText(
            isManualMode && !stage1SettingsGate.fieldsComplete
              ? `خروجی دستی قفل است — ابتدا این تنظیمات را مشخص و ثبت کنید: ${stage1SettingsGate.missingFieldsFa.join('، ')}.`
              : isManualMode && !stage1SettingsGate.confirmed
                ? 'تنظیمات دستی انتخاب شده‌اند — برای باز شدن پرامپت خروجی، دکمه پایین را بزنید.'
                : isManualMode && stage1SettingsGate.unlocked
                  ? 'تنظیمات دستی ثبت شده است و پرامپت خروجی آماده است.'
                  : stage1SettingsGate.reasonFa,
          )}
        </Text>
        <Action
          title={
            stage1SettingsGate.unlocked
              ? isManualMode
                ? 'به‌روزرسانی تنظیمات و مشاهده خروجی'
                : 'به‌روزرسانی تنظیمات و رفتن به مرحله ۱'
              : isManualMode
                ? 'ثبت تنظیمات و تولید پرامپت خروجی'
                : 'ثبت تنظیمات و باز کردن مرحله ۱'
          }
          primary
          disabled={!stage1SettingsGate.fieldsComplete}
          onPress={handleConfirmManualSettings}
          icon={
            <ShieldCheck
              size={14}
              color={stage1SettingsGate.fieldsComplete ? palette.black : palette.quiet}
              strokeWidth={2}
            />
          }
        />
      </View>
    </View>
  );

  const renderWorkspacePane = () => {
    const curatedRefCount = researchSession
      ? researchSession.audit.acceptedVideos.length + researchSession.audit.acceptedChannels.length
      : 0;

    const statusNotice = !promptAuth.authorized
      ? previewTab !== 'check'
        ? {
            tone: 'amber' as const,
            text: promptAuth.reasonFa,
          }
        : null
      : !isManualMode && researchSession && curatedRefCount > 0
        ? {
            tone: 'live' as const,
            text: `پرامپت متصل به پژوهش دستی (دور ${Math.max(1, researchSession.roundsCompleted)} · ${curatedRefCount} ارجاع معتبر · ${researchSession.externalSources.length} منبع وب) — تغییرات تنظیمات آنی اعمال می‌شوند.`,
          }
        : !isManualMode
          ? {
              tone: 'info' as const,
              text: 'برای تزریق داده‌های ۴ موتور و منابع وب علمی، از مرحله «تحقیق و موضوع» بسته را به AI بدهید و پاسخ را Import کنید.',
            }
          : built.isEmpty
            ? {
                tone: 'amber' as const,
                text: 'هنوز توضیح دستی وارد نشده؛ پرامپت فعلاً بر اساس عنوان پروژه ساخته شده است.',
              }
            : built.isLarge
              ? {
                  tone: 'amber' as const,
                  text: `این پرامپت پرحجم است (${built.charCount.toLocaleString()} کاراکتر). از مدل با پنجره متن بلند استفاده کنید.`,
                }
              : null;

    return (
      <View style={[styles.workspaceWrap, isWideDesktop && styles.workspaceWrapDesktop]}>
        {statusNotice && (
          <View
            style={[
              styles.noticeBox,
              statusNotice.tone === 'live'
                ? {
                    borderColor: palette.liveBorder,
                    backgroundColor: palette.liveSoft,
                  }
                : statusNotice.tone === 'info'
                  ? {
                      borderColor: palette.accentBorder,
                      backgroundColor: palette.accentSoft,
                    }
                  : null,
            ]}
          >
            {statusNotice.tone === 'live' ? (
              <CheckCircle2 size={14} color={palette.live} strokeWidth={2} />
            ) : statusNotice.tone === 'info' ? (
              <Sparkles size={14} color={palette.accent} strokeWidth={2} />
            ) : (
              <AlertCircle size={14} color={palette.amber} strokeWidth={2} />
            )}
            <Text
              style={[
                styles.noticeText,
                styles.faRtl,
                statusNotice.tone === 'live'
                  ? { color: palette.live }
                  : statusNotice.tone === 'info'
                    ? { color: palette.accent }
                    : null,
              ]}
            >
              {displayFaText(statusNotice.text)}
            </Text>
          </View>
        )}

        {!!copyError && <ErrorBanner>{copyError}</ErrorBanner>}

        <View style={[styles.previewCard, isWideDesktop && styles.previewCardDesktop]}>
          <View style={styles.previewHead}>
            <View style={styles.previewTabs}>
              <FastPressable
                accessibilityRole="tab"
                accessibilityState={{ selected: previewTab === 'main' }}
                onPress={() => setPreviewTab('main')}
                style={[
                  styles.previewTab,
                  !isWideDesktop && styles.previewTabCompact,
                  previewTab === 'main' && styles.previewTabActive,
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    styles.previewTabText,
                    styles.faRtl,
                    previewTab === 'main' && styles.previewTabTextActive,
                  ]}
                >
                  {isWideDesktop ? 'پرامپت اصلی (انگلیسی)' : 'پرامپت اصلی'}
                </Text>
              </FastPressable>
              <FastPressable
                accessibilityRole="tab"
                accessibilityState={{ selected: previewTab === 'persian' }}
                onPress={() => setPreviewTab('persian')}
                style={[
                  styles.previewTab,
                  !isWideDesktop && styles.previewTabCompact,
                  previewTab === 'persian' && styles.previewTabActive,
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    styles.previewTabText,
                    styles.faRtl,
                    previewTab === 'persian' && styles.previewTabTextActive,
                  ]}
                >
                  {isWideDesktop ? 'ترجمه و چک فارسی' : 'چک فارسی'}
                </Text>
              </FastPressable>
              <FastPressable
                accessibilityRole="tab"
                accessibilityState={{ selected: previewTab === 'check' }}
                onPress={() => setPreviewTab('check')}
                style={[
                  styles.previewTab,
                  !isWideDesktop && styles.previewTabCompact,
                  previewTab === 'check' && styles.previewTabActive,
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    styles.previewTabText,
                    styles.faRtl,
                    previewTab === 'check' && styles.previewTabTextActive,
                  ]}
                >
                  {isWideDesktop ? 'تست خروجی AI' : 'تست AI'}
                </Text>
              </FastPressable>
            </View>

            <View style={styles.previewMetaActions}>
              <View style={styles.desktopActionRow}>
                {renderPrimaryOutputButton()}
                {previewTab !== 'check' ? (
                  <Action
                    title="دریافت"
                    disabled={!promptAuth.authorized}
                    onPress={() =>
                      void handleDownloadTxt(previewTab === 'persian' ? 'persian' : 'prompt')
                    }
                    icon={
                      <Download
                        size={14}
                        color={promptAuth.authorized ? palette.secondary : palette.quiet}
                        strokeWidth={1.9}
                      />
                    }
                  />
                ) : filteredExternalFixPrompt ? (
                  <Action
                    title="دریافت"
                    disabled={isExternalScriptAuditStale}
                    onPress={() => void handleDownloadTxt('fix')}
                    icon={
                      <Download
                        size={14}
                        color={isExternalScriptAuditStale ? palette.quiet : palette.secondary}
                        strokeWidth={1.9}
                      />
                    }
                  />
                ) : null}
              </View>
              {previewTab !== 'check' ? (
                <Text style={[styles.previewCount, styles.faRtl]}>
                  {!promptAuth.authorized
                    ? isManualMode
                      ? 'قفل تا انتخاب و ثبت تنظیمات'
                      : 'قفل تا تکمیل مراحل تحقیق'
                    : !shouldBuildPromptText
                      ? 'در حال آماده‌سازی پیش‌نمایش پرامپت…'
                      : `${researchSession && !isManualMode ? 'پژوهش متصل · ' : ''}${activePreviewWords.toLocaleString()}w · ${activePreviewChars.toLocaleString()}c`}
                </Text>
              ) : (
                <Text style={[styles.previewCount, styles.faRtl]}>
                  ممیزی عمیق AI خارجی (بدون بررسی آفلاین)
                </Text>
              )}
            </View>
          </View>

          <View key={previewTab} style={isWideDesktop ? styles.desktopOutputScroll : undefined}>
            {previewTab === 'check' ? (
              (() => {
                const checkerContent = (
                  <>
                    <Text style={[styles.toneHint, styles.faRtl]}>
                      ۱) متن خام اسکریپت TTS را در کادر اول (و در صورت داشتن نسخه CosyVoice 3، آن را
                      در کادر هم‌ترازی پایین) وارد کنید. ۲) بسته ممیزی انگلیسی را بدون هیچ بررسی
                      آفلاینی برای هوش مصنوعی خارجی دانلود یا کپی کنید (شامل ۱۲ بعد امتیازدهی، جستجوی
                      زنده سیاست یوتیوب و ضدتشخیص AI، و هم‌ترازی مستقیم دو فایل). ۳) پاسخ JSON را
                      Import کنید و با حلقه پرامپت اصلاح تا رسیدن به امتیاز ۱۰۰/۱۰۰ جلو بروید:
                    </Text>
                    <View style={styles.checkerActionsRow}>
                      <FastPressable
                        accessibilityRole="button"
                        onPress={() => void handlePasteScriptFromClipboard()}
                        style={styles.lenChip}
                      >
                        <Text style={[styles.lenText, styles.faRtl]}>
                          {scriptCheckInput.trim().length > 0 ? 'چسباندن (جایگزینی)' : 'چسباندن'}
                        </Text>
                      </FastPressable>
                      <FastPressable
                        accessibilityRole="button"
                        onPress={() => void handleUploadScriptToTarget('primary')}
                        style={styles.lenChip}
                      >
                        <Text style={[styles.lenText, styles.faRtl]}>آپلود</Text>
                      </FastPressable>
                      {scriptCheckInput.trim().length > 0 && (
                        <>
                          <FastPressable
                            accessibilityRole="button"
                            onPress={() => {
                              setScriptCheckInput('');
                              setScriptCheckSafCandidates(null);
                              resetFeedback();
                            }}
                            style={styles.lenChip}
                          >
                            <Text style={[styles.lenText, styles.faRtl]}>پاک کردن متن</Text>
                          </FastPressable>
                          <FastPressable
                            accessibilityRole="button"
                            onPress={() => void handleExportScriptAuditPackage(true)}
                            style={styles.lenChip}
                          >
                            <Text style={[styles.lenText, styles.faRtl]}>
                              {effectivePairText.length > 0
                                ? 'کپی بسته ممیزی AI (۲ فایل)'
                                : 'کپی بسته ممیزی AI'}
                            </Text>
                          </FastPressable>
                          <FastPressable
                            accessibilityRole="button"
                            onPress={() => void handleExportScriptAuditPackage(false)}
                            style={[styles.lenChip, styles.lenChipActive]}
                          >
                            <Text style={[styles.lenText, styles.faRtl, styles.lenTextActive]}>
                              {effectivePairText.length > 0
                                ? 'دریافت بسته ممیزی AI (۲ فایل)'
                                : 'دریافت بسته ممیزی AI'}
                            </Text>
                          </FastPressable>
                          <FastPressable
                            accessibilityRole="button"
                            onPress={() => setScriptAuditImportOpen((v) => !v)}
                            style={styles.lenChip}
                          >
                            <Text style={[styles.lenText, styles.faRtl]}>Import پاسخ ممیزی</Text>
                          </FastPressable>
                          {cleanExtraction?.extracted && (
                            <>
                              <FastPressable
                                accessibilityRole="button"
                                onPress={() => void handleCopyText('clean')}
                                style={[
                                  styles.lenChip,
                                  copiedTarget === 'clean' && styles.lenChipActive,
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.lenText,
                                    styles.faRtl,
                                    copiedTarget === 'clean' && styles.lenTextActive,
                                  ]}
                                >
                                  {copiedTarget === 'clean'
                                    ? 'متن خالص کپی شد'
                                    : 'کپی متن خالص TTS'}
                                </Text>
                              </FastPressable>
                              <FastPressable
                                accessibilityRole="button"
                                onPress={() => void handleDownloadTxt('clean')}
                                style={styles.lenChip}
                              >
                                <Text style={[styles.lenText, styles.faRtl]}>
                                  {cosyTimedExtraction?.extracted
                                    ? 'دریافت Clean .txt'
                                    : 'دریافت .txt'}
                                </Text>
                              </FastPressable>
                            </>
                          )}
                          {cosyTimedExtraction?.extracted && (
                            <>
                              <FastPressable
                                accessibilityRole="button"
                                onPress={() => void handleCopyText('cosyTimed')}
                                style={[
                                  styles.lenChip,
                                  copiedTarget === 'cosyTimed' && styles.lenChipActive,
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.lenText,
                                    styles.faRtl,
                                    copiedTarget === 'cosyTimed' && styles.lenTextActive,
                                  ]}
                                >
                                  {copiedTarget === 'cosyTimed'
                                    ? 'فایل CosyVoice کپی شد'
                                    : 'کپی فایل CosyVoice'}
                                </Text>
                              </FastPressable>
                              <FastPressable
                                accessibilityRole="button"
                                onPress={() => void handleDownloadTxt('cosyTimed')}
                                style={styles.lenChip}
                              >
                                <Text style={[styles.lenText, styles.faRtl]}>
                                  دریافت CosyVoice .txt
                                </Text>
                              </FastPressable>
                            </>
                          )}
                        </>
                      )}
                    </View>
                    {scriptCheckSafCandidates?.target === 'primary' &&
                      scriptCheckSafCandidates.candidates.length > 0 && (
                        <View style={{ gap: 6 }}>
                          <Text style={[styles.toneHint, styles.faRtl]}>
                            چند فایل در پوشه پیدا شد — فایل اسکریپت را انتخاب کنید:
                          </Text>
                          <View style={styles.checkerActionsRow}>
                            {scriptCheckSafCandidates.candidates.slice(0, 8).map((cand) => (
                              <FastPressable
                                key={cand.uri}
                                accessibilityRole="button"
                                onPress={() => {
                                  const targetProjectId = project.id;
                                  void readAndroidSafTextFile(cand.uri).then((loaded) => {
                                    if (loaded.ok && loaded.content) {
                                      if (isSameActiveProject(targetProjectId)) {
                                        setScriptCheckSafCandidates(null);
                                        resetFeedback();
                                      }
                                      patchStudioRuntime(targetProjectId, {
                                        scriptCheckInput: loaded.content,
                                      });
                                      return;
                                    }
                                    if (mountedRef.current) {
                                      setCopyError(
                                        loaded.error ?? 'خواندن فایل انتخاب‌شده ناموفق بود.',
                                        targetProjectId,
                                      );
                                    }
                                  });
                                }}
                                style={styles.lenChip}
                              >
                                <Text style={[styles.lenText, styles.enLtr]}>{cand.name}</Text>
                              </FastPressable>
                            ))}
                          </View>
                        </View>
                      )}
                    <BufferedTextInput
                      flushRegistryRef={studioInputFlushRef}
                      value={scriptCheckInput}
                      onChangeText={(val) => {
                        setScriptCheckInput(val);
                        resetFeedback();
                      }}
                      placeholder="Paste clean_tts_script.txt, cosyvoice_production_script.txt, or full AI output here..."
                      placeholderTextColor={palette.quiet}
                      multiline
                      textAlignVertical="top"
                      style={[
                        styles.checkerInput,
                        isWideDesktop && styles.checkerInputDesktop,
                        styles.enLtr,
                      ]}
                    />
                    {effectiveIncludeCosyVoicePlan && (
                      <View style={{ gap: 6 }}>
                        <View style={styles.checkerActionsRow}>
                          <FastPressable
                            accessibilityRole="button"
                            accessibilityState={{ expanded: showCosyPairInput }}
                            onPress={() => setShowCosyPairInput((prev) => !prev)}
                            style={[
                              styles.lenChip,
                              (showCosyPairInput || cosyPairInput.trim().length > 0) &&
                                styles.lenChipActive,
                            ]}
                          >
                            <Text
                              style={[
                                styles.lenText,
                                styles.faRtl,
                                (showCosyPairInput || cosyPairInput.trim().length > 0) &&
                                  styles.lenTextActive,
                              ]}
                            >
                              {showCosyPairInput
                                ? 'بستن کادر فایل جفت (CosyVoice / Clean)'
                                : 'چک هم‌ترازی دو فایل (جفت CosyVoice + Clean TTS)'}
                            </Text>
                          </FastPressable>
                          {(showCosyPairInput || cosyPairInput.trim().length > 0) && (
                            <>
                              <FastPressable
                                accessibilityRole="button"
                                onPress={() => void handlePastePairFromClipboard()}
                                style={styles.lenChip}
                              >
                                <Text style={[styles.lenText, styles.faRtl]}>چسباندن</Text>
                              </FastPressable>
                              <FastPressable
                                accessibilityRole="button"
                                onPress={() => void handleUploadScriptToTarget('pair')}
                                style={styles.lenChip}
                              >
                                <Text style={[styles.lenText, styles.faRtl]}>آپلود</Text>
                              </FastPressable>
                            </>
                          )}
                          {cosyPairInput.trim().length > 0 && (
                            <FastPressable
                              accessibilityRole="button"
                              onPress={() => setCosyPairInput('')}
                              style={styles.lenChip}
                            >
                              <Text style={[styles.lenText, styles.faRtl]}>پاک کردن فایل جفت</Text>
                            </FastPressable>
                          )}
                        </View>
                        {scriptCheckSafCandidates?.target === 'pair' &&
                          scriptCheckSafCandidates.candidates.length > 0 && (
                            <View style={{ gap: 6 }}>
                              <Text style={[styles.toneHint, styles.faRtl]}>
                                چند فایل در پوشه پیدا شد — فایل جفت را انتخاب کنید:
                              </Text>
                              <View style={styles.checkerActionsRow}>
                                {scriptCheckSafCandidates.candidates.slice(0, 8).map((cand) => (
                                  <FastPressable
                                    key={cand.uri}
                                    accessibilityRole="button"
                                    onPress={() => {
                                      const targetProjectId = project.id;
                                      void readAndroidSafTextFile(cand.uri).then((loaded) => {
                                        if (loaded.ok && loaded.content) {
                                          if (isSameActiveProject(targetProjectId)) {
                                            setScriptCheckSafCandidates(null);
                                            resetFeedback();
                                          }
                                          patchStudioRuntime(targetProjectId, {
                                            cosyPairInput: loaded.content,
                                            showCosyPairInput: true,
                                          });
                                          return;
                                        }
                                        if (mountedRef.current) {
                                          setCopyError(
                                            loaded.error ?? 'خواندن فایل انتخاب‌شده ناموفق بود.',
                                            targetProjectId,
                                          );
                                        }
                                      });
                                    }}
                                    style={styles.lenChip}
                                  >
                                    <Text style={[styles.lenText, styles.enLtr]}>{cand.name}</Text>
                                  </FastPressable>
                                ))}
                              </View>
                            </View>
                          )}
                        {(showCosyPairInput || cosyPairInput.trim().length > 0) && (
                          <BufferedTextInput
                            flushRegistryRef={studioInputFlushRef}
                            value={cosyPairInput}
                            onChangeText={(val) => {
                              setCosyPairInput(val);
                              resetFeedback();
                            }}
                            placeholder="Optional pair file: paste cosyvoice_production_script.txt (or clean_tts_script.txt) to validate 1-to-1 sentence alignment, full instructions, and zero [PAUSE]/metadata leaks..."
                            placeholderTextColor={palette.quiet}
                            multiline
                            textAlignVertical="top"
                            style={[styles.checkerInput, styles.enLtr, { minHeight: 110 }]}
                          />
                        )}
                      </View>
                    )}
                    {scriptAuditImportOpen && (
                      <View style={[styles.checkerScoreCard, { gap: 8 }]}>
                        <Text style={[styles.checkerFindingTitle, styles.faRtl]}>
                          Import پاسخ JSON ممیزی اسکریپت (بدون API)
                        </Text>
                        <View style={styles.checkerActionsRow}>
                          <FastPressable
                            accessibilityRole="button"
                            onPress={() => {
                              const targetProjectId = project.id;
                              void Clipboard.getStringAsync()
                                .then((clip) => {
                                  if (!clip.trim()) {
                                    setProjectExternalAuditState(targetProjectId, (prev) => ({
                                      result: prev?.result ?? null,
                                      error: 'کلیپ‌بورد خالی است.',
                                      notice: '',
                                    }));
                                    return;
                                  }
                                  patchStudioRuntime(targetProjectId, {
                                    scriptAuditImportDraft: clip,
                                  });
                                  setProjectExternalAuditState(targetProjectId, (prev) => ({
                                    result: prev?.result ?? null,
                                    error: '',
                                    notice: '',
                                  }));
                                })
                                .catch(() => {
                                  setProjectExternalAuditState(targetProjectId, (prev) => ({
                                    result: prev?.result ?? null,
                                    error: 'خواندن کلیپ‌بورد مجاز نیست؛ داخل کادر بچسبانید.',
                                    notice: '',
                                  }));
                                });
                            }}
                            style={styles.lenChip}
                          >
                            <Text style={[styles.lenText, styles.faRtl]}>چسباندن</Text>
                          </FastPressable>
                          <FastPressable
                            accessibilityRole="button"
                            onPress={() => {
                              const targetProjectId = project.id;
                              void pickUtf8TextFile().then((picked) => {
                                if (picked.cancelled) return;
                                if (picked.candidates && picked.candidates.length > 0) {
                                  if (isSameActiveProject(targetProjectId)) {
                                    setScriptAuditSafCandidates(picked.candidates);
                                  }
                                  return;
                                }
                                if (picked.ok && picked.content) {
                                  if (isSameActiveProject(targetProjectId)) {
                                    setScriptAuditSafCandidates(null);
                                  }
                                  void handleImportScriptAuditResponse(
                                    picked.content,
                                    targetProjectId,
                                  );
                                  return;
                                }
                                if (isSameActiveProject(targetProjectId)) {
                                  setScriptAuditSafCandidates(null);
                                }
                                setProjectExternalAuditState(targetProjectId, (prev) => ({
                                  result: prev?.result ?? null,
                                  error: picked.error ?? 'خواندن فایل ممیزی ناموفق بود.',
                                  notice: '',
                                }));
                              });
                            }}
                            style={styles.lenChip}
                          >
                            <Text style={[styles.lenText, styles.faRtl]}>آپلود</Text>
                          </FastPressable>
                          <FastPressable
                            accessibilityRole="button"
                            onPress={() => void handleImportScriptAuditResponse()}
                            style={[styles.lenChip, styles.lenChipActive]}
                          >
                            <Text style={[styles.lenText, styles.faRtl, styles.lenTextActive]}>
                              اعتبارسنجی و ثبت پاسخ
                            </Text>
                          </FastPressable>
                        </View>
                        {scriptAuditSafCandidates && scriptAuditSafCandidates.length > 0 && (
                          <View style={{ gap: 6 }}>
                            <Text style={[styles.toneHint, styles.faRtl]}>
                              چند فایل در پوشه پیدا شد — فایل پاسخ ممیزی را انتخاب کنید:
                            </Text>
                            <View style={styles.checkerActionsRow}>
                              {scriptAuditSafCandidates.slice(0, 8).map((cand) => (
                                <FastPressable
                                  key={cand.uri}
                                  accessibilityRole="button"
                                  onPress={() => {
                                    const targetProjectId = project.id;
                                    void readAndroidSafTextFile(cand.uri).then((loaded) => {
                                      if (loaded.ok && loaded.content) {
                                        if (isSameActiveProject(targetProjectId)) {
                                          setScriptAuditSafCandidates(null);
                                        }
                                        void handleImportScriptAuditResponse(
                                          loaded.content,
                                          targetProjectId,
                                        );
                                        return;
                                      }
                                      setProjectExternalAuditState(targetProjectId, (prev) => ({
                                        result: prev?.result ?? null,
                                        error: loaded.error ?? 'خواندن فایل انتخاب‌شده ناموفق بود.',
                                        notice: '',
                                      }));
                                    });
                                  }}
                                  style={styles.lenChip}
                                >
                                  <Text style={[styles.lenText, styles.enLtr]}>{cand.name}</Text>
                                </FastPressable>
                              ))}
                            </View>
                          </View>
                        )}
                        <BufferedTextInput
                          flushRegistryRef={studioInputFlushRef}
                          value={scriptAuditImportDraft}
                          onChangeText={setScriptAuditImportDraft}
                          placeholder="Paste script_audit JSON response from your external AI here..."
                          placeholderTextColor={palette.quiet}
                          multiline
                          scrollEnabled
                          textAlignVertical="top"
                          style={[
                            styles.checkerInput,
                            styles.enLtr,
                            { height: 140, maxHeight: 180 },
                          ]}
                        />
                      </View>
                    )}
                    {!!externalScriptAuditNotice && (
                      <Text style={[styles.toneHint, styles.faRtl, { color: palette.live }]}>
                        {displayFaText(externalScriptAuditNotice)}
                      </Text>
                    )}
                    {!!externalScriptAuditError && (
                      <ErrorBanner>{externalScriptAuditError}</ErrorBanner>
                    )}
                    {isExternalScriptAuditStale && (
                      <Text style={[styles.toneHint, styles.faRtl, { color: palette.amber }]}>
                        {displayFaText(
                          'متن اسکریپت پس از آخرین ممیزی تغییر کرده است؛ برای اعتبارسنجی نسخه جدید، بسته ممیزی را دوباره بسازید و پاسخ جدید را Import کنید.',
                        )}
                      </Text>
                    )}
                    {activeExternalScriptAudit && (
                      <View style={styles.checkerResults}>
                        <View style={styles.extractionBanner}>
                          <View style={styles.extractionBannerTextCol}>
                            <Text style={[styles.extractionTitle, styles.faRtl]}>
                              {displayFaText(
                                `ممیزی واردشده از AI خارجی — امتیاز ${activeExternalScriptAudit.overallScore}/100`,
                              )}
                            </Text>
                            <Text style={[styles.checkerMetricsText, styles.faRtl]}>
                              {displayFaText(
                                `انسانی: ${activeExternalScriptAudit.humanScore} · ریتم: ${activeExternalScriptAudit.rhythmScore} · صداقت علمی: ${activeExternalScriptAudit.epistemicScore} · CosyVoice: ${activeExternalScriptAudit.ttsScore}` +
                                  (typeof activeExternalScriptAudit.policyRiskScore === 'number'
                                    ? ` · سیاست یوتیوب: ${activeExternalScriptAudit.policyRiskScore}/100 (۱۰۰=امن)`
                                    : '') +
                                  (typeof activeExternalScriptAudit.detectionRiskScore === 'number'
                                    ? ` · ضدتشخیص AI: ${activeExternalScriptAudit.detectionRiskScore}/100 (۱۰۰=انسانی)`
                                    : '') +
                                  (typeof activeExternalScriptAudit.parityScore === 'number'
                                    ? ` · هم‌ترازی: ${activeExternalScriptAudit.parityScore}/100`
                                    : ''),
                              )}
                            </Text>
                            {!!activeExternalScriptAudit.verdictLabelFa && (
                              <Text
                                style={[
                                  styles.extractionSub,
                                  hasPersianScript(activeExternalScriptAudit.verdictLabelFa)
                                    ? styles.faRtl
                                    : styles.enLtr,
                                ]}
                              >
                                {hasPersianScript(activeExternalScriptAudit.verdictLabelFa)
                                  ? displayFaText(activeExternalScriptAudit.verdictLabelFa)
                                  : activeExternalScriptAudit.verdictLabelFa}
                              </Text>
                            )}
                            {!!activeExternalScriptAudit.summaryFa && (
                              <Text
                                style={[
                                  styles.checkerFindingDetail,
                                  hasPersianScript(activeExternalScriptAudit.summaryFa)
                                    ? styles.faRtl
                                    : styles.enLtr,
                                ]}
                              >
                                {hasPersianScript(activeExternalScriptAudit.summaryFa)
                                  ? displayFaText(activeExternalScriptAudit.summaryFa)
                                  : activeExternalScriptAudit.summaryFa}
                              </Text>
                            )}
                            {activeExternalScriptAudit.warnings &&
                              activeExternalScriptAudit.warnings.length > 0 && (
                                <Text
                                  style={[
                                    styles.checkerExampleText,
                                    styles.faRtl,
                                    { color: palette.amber },
                                  ]}
                                >
                                  {displayFaText(
                                    `هشدارهای ممیزی: ${activeExternalScriptAudit.warnings.join(' · ')}`,
                                  )}
                                </Text>
                              )}
                            {activeExternalScriptAudit.dimensionScores &&
                              Object.keys(activeExternalScriptAudit.dimensionScores).length > 0 && (
                                <Text style={[styles.checkerExampleText, styles.enLtr]}>
                                  12D:{' '}
                                  {Object.entries(activeExternalScriptAudit.dimensionScores)
                                    .map(([key, score]) => `${key}=${Math.round(score)}`)
                                    .join(' · ')}
                                </Text>
                              )}
                            {activeExternalScriptAudit.livePolicyChecks &&
                              activeExternalScriptAudit.livePolicyChecks.length > 0 && (
                                <Text style={[styles.checkerExampleText, styles.enLtr]}>
                                  Live checks:{' '}
                                  {activeExternalScriptAudit.livePolicyChecks
                                    .slice(0, 4)
                                    .join(' · ')}
                                </Text>
                              )}
                            {activeExternalScriptAudit.postProductionNotes &&
                              activeExternalScriptAudit.postProductionNotes.length > 0 && (
                                <Text style={[styles.checkerExampleText, styles.enLtr]}>
                                  DAW / post notes:{' '}
                                  {activeExternalScriptAudit.postProductionNotes
                                    .slice(0, 5)
                                    .join(' · ')}
                                </Text>
                              )}
                          </View>
                        </View>
                        {activeExternalScriptAudit.issues.map((issue) => (
                          <View key={issue.id} style={styles.checkerFinding}>
                            <View style={styles.auditRow}>
                              {issue.severity === 'critical' ? (
                                <AlertCircle size={14} color={palette.danger} strokeWidth={2} />
                              ) : issue.severity === 'warning' ? (
                                <AlertTriangle size={14} color={palette.amber} strokeWidth={2} />
                              ) : (
                                <CheckCircle2 size={14} color={palette.accent} strokeWidth={2} />
                              )}
                              <Text
                                style={[
                                  styles.checkerFindingTitle,
                                  hasPersianScript(issue.titleFa) ? styles.faRtl : styles.enLtr,
                                ]}
                              >
                                {hasPersianScript(issue.titleFa)
                                  ? displayFaText(issue.titleFa)
                                  : issue.titleFa}
                              </Text>
                            </View>
                            {!!issue.detailFa && (
                              <Text
                                style={[
                                  styles.checkerFindingDetail,
                                  hasPersianScript(issue.detailFa) ? styles.faRtl : styles.enLtr,
                                ]}
                              >
                                {hasPersianScript(issue.detailFa)
                                  ? displayFaText(issue.detailFa)
                                  : issue.detailFa}
                              </Text>
                            )}
                            {issue.lineOrSegment ? (
                              <Text style={[styles.checkerExampleText, styles.enLtr]}>
                                Location: {issue.lineOrSegment}
                              </Text>
                            ) : null}
                            {issue.excerpt ? (
                              <Text style={[styles.checkerExampleText, styles.enLtr]}>
                                {issue.excerpt}
                              </Text>
                            ) : null}
                            {issue.suggestedFix ? (
                              <Text style={[styles.checkerFindingDetail, styles.enLtr]}>
                                Suggested fix: {issue.suggestedFix}
                              </Text>
                            ) : null}
                            <View style={styles.checkerActionsRow}>
                              <FastPressable
                                accessibilityRole="button"
                                onPress={() => handleToggleAuditIssueStatus(issue.id, 'accepted')}
                                style={[
                                  styles.lenChip,
                                  issue.decision === 'accepted' && styles.lenChipActive,
                                ]}
                              >
                                <Text
                                  style={[
                                    styles.lenText,
                                    styles.faRtl,
                                    issue.decision === 'accepted' && styles.lenTextActive,
                                  ]}
                                >
                                  {issue.decision === 'accepted' ? 'پذیرفته شد' : 'پذیرش'}
                                </Text>
                              </FastPressable>
                              <FastPressable
                                accessibilityRole="button"
                                onPress={() => handleToggleAuditIssueStatus(issue.id, 'rejected')}
                                style={styles.lenChip}
                              >
                                <Text style={[styles.lenText, styles.faRtl]}>
                                  {issue.decision === 'rejected' ? 'رد شد' : 'رد'}
                                </Text>
                              </FastPressable>
                              {issue.suggestedFix ? (
                                <FastPressable
                                  accessibilityRole="button"
                                  onPress={() =>
                                    void Clipboard.setStringAsync(issue.suggestedFix ?? '')
                                  }
                                  style={styles.lenChip}
                                >
                                  <Text style={[styles.lenText, styles.faRtl]}>کپی اصلاح</Text>
                                </FastPressable>
                              ) : null}
                            </View>
                          </View>
                        ))}
                        {!filteredExternalFixPrompt &&
                        activeExternalScriptAudit.issues.length > 0 &&
                        activeExternalScriptAudit.issues.every(
                          (iss) => iss.decision === 'rejected',
                        ) ? (
                          <Text style={[styles.toneHint, styles.faRtl]}>
                            {displayFaText(
                              'همه موارد ممیزی توسط شما «رد» شده‌اند؛ برای ساخت پرامپت اصلاح، حداقل یک مورد را در وضعیت پذیرفته یا باز نگه دارید.',
                            )}
                          </Text>
                        ) : null}
                      </View>
                    )}
                  </>
                );
                return isWideDesktop ? (
                  <ScrollView
                    style={styles.desktopOutputScroll}
                    contentContainerStyle={styles.checkerBody}
                    keyboardShouldPersistTaps="handled"
                  >
                    {checkerContent}
                  </ScrollView>
                ) : (
                  <View style={styles.checkerBody}>{checkerContent}</View>
                );
              })()
            ) : !promptAuth.authorized ? (
              <View style={styles.previewContent}>
                <View style={styles.lockedPromptCard}>
                  <View style={styles.brainBannerTitleRow}>
                    <Lock size={18} color={palette.amber} strokeWidth={2} />
                    <Text style={[styles.lockedPromptTitle, styles.faRtl]}>
                      {displayFaText(
                        isManualMode
                          ? 'پرامپت نهایی در حالت «موضوع دستی» قفل است — ابتدا تنظیمات را کامل و ثبت کنید'
                          : `پرامپت نهایی در حالت «تحقیق کامل» قفل است (مرحله ${promptAuth.missingStage ?? 1} انجام نشده)`,
                      )}
                    </Text>
                  </View>
                  <Text style={[styles.brainBannerSubText, styles.faRtl]}>
                    {displayFaText(promptAuth.reasonFa)}
                  </Text>
                  <Text style={[styles.brainBannerNextText, styles.faRtl]}>
                    {displayFaText(`پیشنهاد مغز داخلی: ${brainState.nextAction.labelFa}`)}
                  </Text>
                  {!(
                    isWideDesktop &&
                    (activeDesktopTab === 'research' ||
                      (!stage1SettingsGate.unlocked && activeDesktopTab === 'settings'))
                  ) && (
                    <View style={styles.chipRow}>
                      <Action
                        title={
                          !stage1SettingsGate.unlocked
                            ? 'تکمیل تنظیمات دستی'
                            : 'رفتن به مرحله تحقیق'
                        }
                        primary
                        onPress={() =>
                          switchStudioStep(!stage1SettingsGate.unlocked ? 'settings' : 'research')
                        }
                        icon={
                          !stage1SettingsGate.unlocked ? (
                            <SlidersHorizontal size={13} color={palette.black} strokeWidth={2} />
                          ) : (
                            <Search size={13} color={palette.black} strokeWidth={2} />
                          )
                        }
                      />
                    </View>
                  )}
                </View>
              </View>
            ) : !shouldBuildPromptText ? (
              <View style={styles.previewContent}>
                <View style={styles.studioHydratingCard}>
                  <ActivityIndicator size="small" color={palette.accent} />
                  <Text style={[styles.toneHint, styles.faRtl]}>
                    در حال آماده‌سازی پیش‌نمایش پرامپت…
                  </Text>
                </View>
              </View>
            ) : isWideDesktop ? (
              <FlatList
                data={previewChunks}
                keyExtractor={(item) => item.key}
                style={styles.desktopOutputScroll}
                contentContainerStyle={[styles.previewContent, styles.previewChunksWrap]}
                initialNumToRender={8}
                maxToRenderPerBatch={8}
                windowSize={5}
                removeClippedSubviews={Platform.OS === 'android'}
                renderItem={({ item }) => (
                  <PromptChunkBlock
                    chunk={item.text}
                    isPersian={previewTab === 'persian'}
                    textStyle={styles.previewText}
                    dirStyle={previewTab === 'persian' ? styles.faRtl : styles.enLtr}
                  />
                )}
              />
            ) : (
              <View style={[styles.previewContent, styles.previewChunksWrap]}>
                {previewChunks.slice(0, visibleMobileChunkLimit).map((item) => (
                  <PromptChunkBlock
                    key={item.key}
                    chunk={item.text}
                    isPersian={previewTab === 'persian'}
                    textStyle={styles.previewText}
                    dirStyle={previewTab === 'persian' ? styles.faRtl : styles.enLtr}
                  />
                ))}
              </View>
            )}
          </View>
        </View>
      </View>
    );
  };

  const renderTopChrome = () => (
    <View style={[styles.topHeaderBlock, isWideDesktop && styles.studioFrameWide]}>
      <View style={styles.topBar}>
        <FastPressable
          accessibilityRole="button"
          accessibilityLabel="بازگشت به پروژه‌ها"
          onPress={handleBackNavigation}
          style={styles.backLink}
        >
          <BackIcon size={15} color={palette.text} strokeWidth={2} />
          <Text numberOfLines={1} style={[styles.backLinkText, styles.faRtl]}>
            پروژه‌ها
          </Text>
        </FastPressable>

        <View style={styles.topBarRightGroup}>
          {projects.length > 1 && (
            <FastPressable
              accessibilityRole="button"
              accessibilityState={{ expanded: projectMenuOpen }}
              accessibilityLabel="تغییر پروژه فعال"
              onPress={() => setProjectMenuOpen((prev) => !prev)}
              style={styles.projectSwitchBtn}
            >
              <FolderKanban size={13} color={palette.secondary} strokeWidth={1.9} />
              <Text numberOfLines={1} style={[styles.projectSwitchBtnText, styles.faRtl]}>
                تغییر پروژه ({projects.length})
              </Text>
              {projectMenuOpen ? (
                <ChevronUp size={13} color={palette.quiet} strokeWidth={2} />
              ) : (
                <ChevronDown size={13} color={palette.quiet} strokeWidth={2} />
              )}
            </FastPressable>
          )}

          {/* Unboxed clean readiness status button */}
          <FastPressable
            accessibilityRole="button"
            accessibilityState={{ expanded: auditExpanded }}
            accessibilityLabel="بررسی چک‌لیست آمادگی داده‌های پروژه"
            onPress={() => setAuditExpanded((prev) => !prev)}
            style={styles.readinessBtn}
          >
            <ShieldCheck size={14} color={auditToneColor} strokeWidth={2} />
            {isManualMode ? (
              <Text
                numberOfLines={1}
                style={[styles.readinessLabel, styles.faRtl, { color: auditToneColor }]}
              >
                {stage1SettingsGate.unlocked ? 'موضوع دستی · آماده' : 'موضوع دستی · قفل'}
              </Text>
            ) : (
              <Text numberOfLines={1} style={[styles.readinessScore, { color: auditToneColor }]}>
                {built.audit.readinessScore}/100 ·{' '}
                {built.audit.readinessLevel === 'strong'
                  ? 'آماده'
                  : built.audit.readinessLevel === 'moderate'
                    ? 'متوسط'
                    : 'ناقص'}
              </Text>
            )}
            {auditExpanded ? (
              <ChevronUp size={13} color={auditToneColor} strokeWidth={2} />
            ) : (
              <ChevronDown size={13} color={auditToneColor} strokeWidth={2} />
            )}
          </FastPressable>
          <SettingsGearButton accessibilityLabel="تنظیمات و ابزارها" />
        </View>
      </View>

      {projectMenuOpen && projects.length > 1 && (
        <View style={styles.auditDrawer}>
          <Text style={[styles.auditDrawerTitle, styles.faRtl, { color: palette.secondary }]}>
            انتخاب پروژه دیگر:
          </Text>
          <View style={styles.chipRow}>
            {projects.map((candidate) => {
              const selected = candidate.id === project.id;
              const candidateFa = hasPersianScript(candidate.name);
              const candidateRun = activeRunsByProject[candidate.id];
              return (
                <FastPressable
                  key={candidate.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => {
                    flushRegisteredInputs(studioInputFlushRef);
                    setProjectMenuOpen(false);
                    if (!selected) {
                      resetFeedback();
                      resetTabScrolls();
                      onSelectProject(candidate.id);
                    }
                  }}
                  style={[styles.projectChip, selected && styles.projectChipActive]}
                >
                  {candidateRun && (
                    <View
                      style={[
                        styles.activeDot,
                        {
                          backgroundColor:
                            candidateRun.status === 'cancelling'
                              ? palette.danger
                              : candidateRun.status === 'queued'
                                ? palette.amber
                                : palette.accent,
                        },
                      ]}
                    />
                  )}
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.projectChipText,
                      candidateFa && styles.faRtl,
                      selected && styles.projectChipTextActive,
                    ]}
                  >
                    {candidateFa ? displayFaText(candidate.name) : candidate.name}
                    {candidateRun
                      ? ` (${candidateRun.completedCount}/${candidateRun.totalCount})`
                      : ''}
                  </Text>
                </FastPressable>
              );
            })}
          </View>
        </View>
      )}

      {auditExpanded && (
        <View style={styles.auditDrawer}>
          <Text style={[styles.auditDrawerTitle, styles.faRtl, { color: auditToneColor }]}>
            {built.audit.readinessLabelFa}
            {unresolvedGapsCount > 0 ? ` (${unresolvedGapsCount} مورد قابل تکمیل)` : ''}
          </Text>
          <View style={styles.auditList}>
            {built.audit.gaps.map((gap) => (
              <View key={gap.id} style={styles.auditRow}>
                {gap.resolved ? (
                  <CheckCircle2 size={14} color={palette.live} strokeWidth={2} />
                ) : (
                  <AlertTriangle
                    size={14}
                    color={gap.severity === 'critical' ? palette.danger : palette.amber}
                    strokeWidth={2}
                  />
                )}
                <Text style={[styles.auditRowText, styles.faRtl]}>{gap.labelFa}</Text>
              </View>
            ))}
          </View>
        </View>
      )}

      <View style={styles.heroHeaderContent}>
        <Text
          numberOfLines={2}
          accessibilityRole="header"
          style={[styles.projectMainTitle, titleIsFa ? styles.faRtl : styles.enTitleAnchored]}
        >
          {titleIsFa ? displayFaText(project.name) : project.name}
        </Text>
        {!!briefText && (
          <Text
            numberOfLines={1}
            style={[styles.projectBrief, briefIsFa ? styles.faRtl : styles.enTitleAnchored]}
          >
            {briefIsFa ? displayFaText(briefText) : briefText}
          </Text>
        )}
        <Text style={[styles.metaSummaryLine, styles.faRtl]}>{summaryBits.join(' · ')}</Text>
      </View>

      {!isWideDesktop && (
        <View style={styles.mobileSegmentBar}>
          <FastPressable
            accessibilityRole="tab"
            accessibilityState={{ selected: studioStep === 'research' }}
            onPress={() => switchStudioStep('research')}
            style={[
              styles.mobileSegmentBtn,
              studioStep === 'research' && styles.mobileSegmentBtnActive,
            ]}
          >
            {promptAuth.authorized && !isManualMode ? (
              <CheckCircle2 size={12.5} color={palette.live} strokeWidth={2.2} />
            ) : (
              <Search
                size={12.5}
                color={studioStep === 'research' ? palette.accent : palette.quiet}
                strokeWidth={2}
              />
            )}
            <Text
              numberOfLines={1}
              style={[
                styles.mobileSegmentLabel,
                styles.faRtl,
                studioStep === 'research' && styles.mobileSegmentLabelActive,
              ]}
            >
              ۱. تحقیق
            </Text>
          </FastPressable>
          <FastPressable
            accessibilityRole="tab"
            accessibilityState={{ selected: studioStep === 'settings' }}
            onPress={() => switchStudioStep('settings')}
            style={[
              styles.mobileSegmentBtn,
              studioStep === 'settings' && styles.mobileSegmentBtnActive,
            ]}
          >
            <SlidersHorizontal
              size={12.5}
              color={studioStep === 'settings' ? palette.accent : palette.quiet}
              strokeWidth={2}
            />
            <Text
              numberOfLines={1}
              style={[
                styles.mobileSegmentLabel,
                styles.faRtl,
                studioStep === 'settings' && styles.mobileSegmentLabelActive,
              ]}
            >
              ۲. تنظیمات
            </Text>
          </FastPressable>
          <FastPressable
            accessibilityRole="tab"
            accessibilityState={{ selected: studioStep === 'workspace' }}
            onPress={() => switchStudioStep('workspace')}
            style={[
              styles.mobileSegmentBtn,
              studioStep === 'workspace' && styles.mobileSegmentBtnActive,
            ]}
          >
            {!promptAuth.authorized ? (
              <Lock size={12} color={palette.quiet} strokeWidth={2} />
            ) : (
              <FileText
                size={12.5}
                color={studioStep === 'workspace' ? palette.accent : palette.quiet}
                strokeWidth={2}
              />
            )}
            <Text
              numberOfLines={1}
              style={[
                styles.mobileSegmentLabel,
                styles.faRtl,
                studioStep === 'workspace' && styles.mobileSegmentLabelActive,
              ]}
            >
              ۳. خروجی
            </Text>
          </FastPressable>
        </View>
      )}

      {(activeRunsList.length > 0 || activeSubTasks.length > 0) && (
        <View style={styles.multitaskBar}>
          {activeRunsList.map((run) => {
            const isCurrent = run.projectId === project.id;
            const runTitle =
              projects.find((p) => p.id === run.projectId)?.name || run.topic || 'پروژه تحقیق';
            const runFa = hasPersianScript(runTitle);
            const runStatusFa =
              run.status === 'cancelling'
                ? 'در حال لغو…'
                : run.status === 'queued'
                  ? `در صف (${run.completedCount}/${run.totalCount})`
                  : `${run.completedCount}/${run.totalCount}`;
            return (
              <View
                key={`run-${run.projectId}`}
                style={[styles.multitaskChip, isCurrent && styles.multitaskChipCurrent]}
              >
                <FastPressable
                  accessibilityRole="button"
                  accessibilityLabel={`رفتن به پروژه در حال اجرا ${runTitle}`}
                  onPress={() => {
                    if (!isCurrent) {
                      resetFeedback();
                      resetTabScrolls();
                      onSelectProject(run.projectId);
                    }
                  }}
                  style={styles.multitaskChipMain}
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
                    style={[styles.multitaskChipTitle, runFa && styles.faRtl]}
                  >
                    {runFa ? displayFaText(runTitle) : runTitle}
                  </Text>
                  <Text style={styles.multitaskChipMeta}>{runStatusFa}</Text>
                </FastPressable>
                <FastPressable
                  accessibilityRole="button"
                  accessibilityLabel={`لغو اجرای ${runTitle}`}
                  hitSlop={6}
                  isDisabled={run.status === 'cancelling'}
                  onPress={() => {
                    cancelPipelineRun(run.projectId);
                  }}
                  style={styles.multitaskCancelBtn}
                >
                  <X size={12} color={palette.danger} strokeWidth={2.2} />
                </FastPressable>
              </View>
            );
          })}
          {activeSubTasks.map((task) => (
            <View key={task.id} style={styles.multitaskSubTaskPill}>
              <ActivityIndicator size="small" color={palette.amber} />
              <Text numberOfLines={1} style={[styles.multitaskSubTaskText, styles.faRtl]}>
                {displayFaText(
                  task.queuePosition ? `${task.labelFa} (صف ${task.queuePosition})` : task.labelFa,
                )}
              </Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );

  if (isWideDesktop) {
    return (
      <View style={styles.screenRoot}>
        <View style={styles.desktopContainer}>
          {renderTopChrome()}
          {!studioBodyHydrated ? (
            <View
              style={[
                styles.desktopSplit,
                styles.studioFrameWide,
                { height: desktopColumnsHeight },
              ]}
            >
              <View style={styles.studioHydratingCard}>
                <ActivityIndicator size="small" color={palette.accent} />
                <Text style={[styles.toneHint, styles.faRtl]}>
                  در حال آماده‌سازی میز کار استودیو…
                </Text>
              </View>
            </View>
          ) : (
            <View
              style={[
                styles.desktopSplit,
                styles.studioFrameWide,
                { height: desktopColumnsHeight },
              ]}
            >
              <View style={styles.desktopControlsColumn}>
                <View style={styles.desktopControlsTabs}>
                  <FastPressable
                    accessibilityRole="tab"
                    accessibilityState={{
                      selected: activeDesktopTab === 'research',
                    }}
                    onPress={() => switchStudioStep('research')}
                    style={[
                      styles.mobileSegmentBtn,
                      activeDesktopTab === 'research' && styles.mobileSegmentBtnActive,
                    ]}
                  >
                    <Search
                      size={13}
                      color={activeDesktopTab === 'research' ? palette.accent : palette.quiet}
                      strokeWidth={2}
                    />
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.mobileSegmentLabel,
                        styles.faRtl,
                        activeDesktopTab === 'research' && styles.mobileSegmentLabelActive,
                      ]}
                    >
                      ۱. تحقیق و موضوع
                    </Text>
                  </FastPressable>
                  <FastPressable
                    accessibilityRole="tab"
                    accessibilityState={{
                      selected: activeDesktopTab === 'settings',
                    }}
                    onPress={() => switchStudioStep('settings')}
                    style={[
                      styles.mobileSegmentBtn,
                      activeDesktopTab === 'settings' && styles.mobileSegmentBtnActive,
                    ]}
                  >
                    <SlidersHorizontal
                      size={13}
                      color={activeDesktopTab === 'settings' ? palette.accent : palette.quiet}
                      strokeWidth={2}
                    />
                    <Text
                      numberOfLines={1}
                      style={[
                        styles.mobileSegmentLabel,
                        styles.faRtl,
                        activeDesktopTab === 'settings' && styles.mobileSegmentLabelActive,
                      ]}
                    >
                      ۲. تنظیمات سناریو و صدا
                    </Text>
                  </FastPressable>
                </View>
                <ScrollView
                  style={styles.desktopControlsScroll}
                  contentContainerStyle={styles.desktopControlsContent}
                  keyboardShouldPersistTaps="handled"
                  showsVerticalScrollIndicator={false}
                >
                  {activeDesktopTab === 'research' ? renderResearchStep() : renderSettingsStep()}
                </ScrollView>
              </View>
              <View style={styles.desktopWorkspaceColumn}>{renderWorkspacePane()}</View>
            </View>
          )}
        </View>
      </View>
    );
  }

  const mobileBottomPad = Math.max(insets.bottom, 16) + 20;

  return (
    <View style={styles.screenRoot}>
      <View style={styles.mobileHeaderWrap}>{renderTopChrome()}</View>

      <View style={styles.mobileBodyWrap}>
        {!studioBodyHydrated ? (
          <View style={[styles.mobileScrollContent, { paddingBottom: mobileBottomPad }]}>
            <View style={styles.studioHydratingCard}>
              <ActivityIndicator size="small" color={palette.accent} />
              <Text style={[styles.toneHint, styles.faRtl]}>در حال آماده‌سازی میز کار استودیو…</Text>
            </View>
          </View>
        ) : (
          <>
            {studioStep === 'research' && (
              <ScrollView
                ref={researchScrollRef}
                style={styles.mobileScroll}
                contentContainerStyle={[
                  styles.mobileScrollContent,
                  { paddingBottom: mobileBottomPad },
                ]}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
              >
                <View>{renderResearchStep()}</View>
              </ScrollView>
            )}

            {studioStep === 'settings' && (
              <ScrollView
                ref={settingsScrollRef}
                style={styles.mobileScroll}
                contentContainerStyle={[
                  styles.mobileScrollContent,
                  { paddingBottom: mobileBottomPad },
                ]}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
              >
                <View>{renderSettingsStep()}</View>
              </ScrollView>
            )}

            {studioStep === 'workspace' && (
              <ScrollView
                ref={workspaceScrollRef}
                style={styles.mobileScroll}
                contentContainerStyle={[
                  styles.mobileScrollContent,
                  { paddingBottom: mobileBottomPad },
                ]}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
              >
                <View>{renderWorkspacePane()}</View>
              </ScrollView>
            )}
          </>
        )}
      </View>
    </View>
  );
}

const getStyles = createThemedStyles((palette: ScoutPalette) => {
  const glassSurface = palette.isObsidian ? palette.panel : 'rgba(10, 17, 30, 0.72)';
  const glassSurfaceElevated = palette.isObsidian ? palette.raised : 'rgba(16, 26, 46, 0.78)';

  return {
    screenRoot: {
      flex: 1,
      backgroundColor: 'transparent',
    },
    desktopContainer: {
      flex: 1,
      paddingTop: 12,
      paddingBottom: 14,
      paddingHorizontal: 20,
      gap: 12,
    },
    studioFrameWide: {
      width: '100%',
      maxWidth: 1180,
      alignSelf: 'center',
    },
    desktopSplit: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'stretch',
      gap: 16,
      minHeight: 0,
    },
    desktopControlsColumn: {
      width: 460,
      flexGrow: 0,
      flexShrink: 0,
      gap: 10,
      minHeight: 0,
    },
    desktopControlsTabs: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      backgroundColor: glassSurface,
      borderRadius: 13,
      borderWidth: 1,
      borderColor: palette.lineStrong,
      padding: 4,
      gap: 4,
    },
    desktopControlsScroll: {
      flex: 1,
      minHeight: 0,
    },
    desktopControlsContent: {
      paddingBottom: 24,
    },
    desktopWorkspaceColumn: {
      flex: 1,
      minWidth: 0,
      minHeight: 0,
    },
    mobileHeaderWrap: {
      paddingHorizontal: 14,
      paddingTop: 8,
      paddingBottom: 6,
      maxWidth: 740,
      width: '100%',
      alignSelf: 'center',
      zIndex: 4,
    },
    mobileBodyWrap: {
      flex: 1,
      minHeight: 0,
    },
    hiddenPane: {
      display: 'none',
    },
    mobileScroll: {
      flex: 1,
      backgroundColor: 'transparent',
    },
    mobileScrollContent: {
      paddingHorizontal: 14,
      paddingTop: 6,
      gap: 12,
      maxWidth: 740,
      width: '100%',
      alignSelf: 'center',
    },
    topHeaderBlock: {
      gap: 10,
    },
    topBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
    },
    topBarRightGroup: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      flexShrink: 1,
    },
    backLink: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      minHeight: 36,
      paddingHorizontal: 11,
      borderRadius: 10,
      backgroundColor: glassSurface,
      borderWidth: 1,
      borderColor: palette.lineStrong,
    },
    backLinkText: {
      color: palette.text,
      fontSize: 12.5,
      fontWeight: '700',
    },
    projectSwitchBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      minHeight: 36,
      paddingHorizontal: 10,
      borderRadius: 10,
      backgroundColor: glassSurface,
      borderWidth: 1,
      borderColor: palette.line,
    },
    projectSwitchBtnText: {
      color: palette.secondary,
      fontSize: 12,
      fontWeight: '600',
    },
    readinessBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      flexShrink: 1,
      minHeight: 36,
      paddingHorizontal: 10,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.line,
      backgroundColor: glassSurface,
    },
    readinessScore: {
      fontSize: 12,
      fontWeight: '800',
      fontVariant: ['tabular-nums'],
    },
    readinessLabel: {
      fontSize: 11.5,
      fontWeight: '700',
      flexShrink: 1,
    },
    auditDrawer: {
      borderRadius: 14,
      borderWidth: 1,
      borderColor: palette.lineStrong,
      backgroundColor: glassSurface,
      padding: 13,
      gap: 8,
    },
    auditDrawerTitle: {
      fontSize: 12.5,
      fontWeight: '700',
    },
    auditList: {
      gap: 6,
      paddingTop: 6,
      borderTopWidth: 1,
      borderTopColor: palette.line,
    },
    auditRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 7,
    },
    auditRowText: {
      flex: 1,
      color: palette.faText,
      fontSize: 11.5,
      lineHeight: 17,
    },
    heroHeaderContent: {
      gap: 4,
      paddingVertical: 2,
    },
    projectMainTitle: {
      color: palette.text,
      fontSize: 20,
      fontWeight: '800',
      lineHeight: 26,
      letterSpacing: -0.3,
    },
    projectBrief: {
      color: palette.secondary,
      fontSize: 12.5,
      lineHeight: 18,
    },
    projectSwitcherRow: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      gap: 7,
      alignItems: 'center',
      paddingVertical: 2,
    },
    projectChip: {
      minHeight: 36,
      paddingHorizontal: 13,
      paddingVertical: 7,
      borderRadius: 999,
      borderWidth: 1,
      borderColor: palette.line,
      backgroundColor: glassSurface,
      justifyContent: 'center',
      maxWidth: 220,
    },
    projectChipActive: {
      borderColor: palette.accentBorder,
      backgroundColor: palette.accentSoft,
    },
    projectChipText: {
      color: palette.secondary,
      fontSize: 12,
      fontWeight: '600',
    },
    projectChipTextActive: {
      color: palette.accent,
      fontWeight: '700',
    },
    metaSummaryLine: {
      color: palette.quiet,
      fontSize: 12,
      lineHeight: 18,
      fontVariant: ['tabular-nums'],
    },
    mobileSegmentBar: {
      position: 'relative',
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      backgroundColor: glassSurface,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: palette.lineStrong,
      borderTopColor: palette.specular,
      padding: 4,
      overflow: 'hidden',
    },
    mobileSegmentBtn: {
      flex: 1,
      zIndex: 1,
      minHeight: 38,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 5,
      borderRadius: 10,
      paddingHorizontal: 6,
    },
    mobileSegmentBtnActive: {
      backgroundColor: palette.accentSoft,
      borderWidth: 1,
      borderColor: palette.accentBorder,
    },
    mobileSegmentLabel: {
      color: palette.quiet,
      fontSize: 12,
      fontWeight: '600',
    },
    mobileSegmentLabelActive: {
      color: palette.accent,
      fontWeight: '700',
    },
    controlsStack: {
      gap: 10,
    },
    glassCard: {
      borderRadius: 20,
      borderWidth: 1,
      borderColor: palette.line,
      borderTopColor: palette.specular,
      backgroundColor: glassSurface,
      padding: 13,
      gap: 10,
    },
    cardHeaderRow: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
    },
    cardTitleGroup: {
      flex: 1,
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      gap: 7,
    },
    cardTitle: {
      color: palette.text,
      fontSize: 13.5,
      fontWeight: '700',
    },
    cardSubtext: {
      color: palette.secondary,
      fontSize: 12,
      lineHeight: 18,
    },
    engineStrip: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      borderRadius: 14,
      borderWidth: 1,
      borderColor: palette.line,
      backgroundColor: glassSurfaceElevated,
      paddingVertical: 10,
      paddingHorizontal: 6,
    },
    engineCell: {
      flex: 1,
      alignItems: 'center',
      gap: 2,
    },
    engineVal: {
      color: palette.text,
      fontSize: 15,
      fontWeight: '800',
      fontVariant: ['tabular-nums'],
    },
    engineKey: {
      color: palette.quiet,
      fontSize: 10.5,
      fontWeight: '600',
    },
    engineDivider: {
      width: 1,
      height: 26,
      backgroundColor: palette.line,
    },
    liveBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      minHeight: 38,
      borderRadius: 999,
      borderWidth: 1,
      paddingHorizontal: 13,
      paddingVertical: 7,
    },
    liveBtnStart: {
      borderColor: palette.nebulaBorder,
      backgroundColor: palette.nebulaSoft,
    },
    liveBtnStop: {
      borderColor: palette.dangerBorder,
      backgroundColor: palette.dangerSoft,
    },
    liveBtnText: {
      fontSize: 12,
      fontWeight: '700',
    },
    liveProgressWrap: {
      gap: 6,
    },
    liveProgressTop: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
    },
    liveProgressText: {
      flex: 1,
      color: palette.faText,
      fontSize: 11.5,
    },
    liveProgressPct: {
      color: palette.nebula,
      fontSize: 12,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
    },
    liveTrack: {
      height: 5,
      borderRadius: 3,
      backgroundColor: palette.raised,
      overflow: 'hidden',
    },
    liveFill: {
      height: 5,
      borderRadius: 3,
      backgroundColor: palette.nebula,
    },
    liveSummaryWrap: {
      gap: 5,
      paddingTop: 8,
      borderTopWidth: 1,
      borderTopColor: palette.line,
    },
    liveSummaryRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 7,
    },
    liveQueryText: {
      color: palette.secondary,
      fontSize: 11,
      fontWeight: '600',
    },
    liveSummaryText: {
      color: palette.live,
      fontSize: 11.5,
      lineHeight: 17,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
    },
    liveWarnText: {
      color: palette.amber,
      fontSize: 11,
      lineHeight: 16,
    },
    researchHighlightCard: {
      marginTop: 4,
      padding: 10,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.nebulaBorder,
      backgroundColor: palette.nebulaSoft,
      gap: 4,
    },
    researchHighlightTitle: {
      color: palette.text,
      fontSize: 11.5,
      fontWeight: '700',
      lineHeight: 16,
    },
    researchHighlightSummary: {
      color: palette.faText,
      fontSize: 11.5,
      lineHeight: 17,
    },
    hairlineDivider: {
      height: 1,
      backgroundColor: palette.line,
    },
    group: {
      gap: 8,
    },
    groupHead: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      flexWrap: 'wrap',
    },
    groupLabel: {
      color: palette.text,
      fontSize: 12.5,
      fontWeight: '700',
    },
    groupHint: {
      color: palette.nebula,
      fontSize: 11.5,
      fontWeight: '600',
    },
    segmentTrack: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      gap: 4,
      padding: 4,
      borderRadius: 13,
      borderWidth: 1,
      borderColor: palette.line,
      backgroundColor: glassSurfaceElevated,
    },
    segmentOption: {
      flex: 1,
      minHeight: 38,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 9,
      paddingHorizontal: 6,
    },
    segmentOptionActive: {
      backgroundColor: palette.accentSoft,
      borderWidth: 1,
      borderColor: palette.accentBorder,
    },
    segmentOptionLive: {
      backgroundColor: palette.liveSoft,
      borderWidth: 1,
      borderColor: palette.liveBorder,
    },
    segmentOptionText: {
      color: palette.secondary,
      fontSize: 11.5,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
    },
    segmentOptionTextActive: {
      color: palette.accent,
      fontWeight: '700',
    },
    segmentOptionTextLive: {
      color: palette.live,
      fontWeight: '700',
    },
    modeGrid: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      flexWrap: 'wrap',
      gap: 8,
    },
    modeTile: {
      width: '48.5%',
      minHeight: 60,
      justifyContent: 'center',
      borderRadius: 14,
      borderWidth: 1,
      borderColor: palette.line,
      backgroundColor: glassSurfaceElevated,
      paddingHorizontal: 10,
      paddingVertical: 7,
      gap: 2,
    },
    modeTileActive: {
      borderColor: palette.nebulaBorder,
      backgroundColor: palette.nebulaSoft,
    },
    modeTileTitle: {
      color: palette.text,
      fontSize: 12.5,
      fontWeight: '700',
    },
    modeTileTitleActive: {
      color: palette.nebula,
    },
    modeTileHint: {
      color: palette.secondary,
      fontSize: 10.5,
      lineHeight: 15,
    },
    toneGrid: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      flexWrap: 'wrap',
      gap: 6,
    },
    toneTile: {
      width: '48.5%',
      minHeight: 36,
      justifyContent: 'center',
      borderRadius: 11,
      borderWidth: 1,
      borderColor: palette.line,
      backgroundColor: glassSurfaceElevated,
      paddingHorizontal: 9,
      paddingVertical: 6,
    },
    toneTileActive: {
      borderColor: palette.accentBorder,
      backgroundColor: palette.accentSoft,
    },
    chipRow: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      flexWrap: 'wrap',
      gap: 7,
    },
    toneChip: {
      minHeight: 36,
      justifyContent: 'center',
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.line,
      backgroundColor: glassSurfaceElevated,
      paddingHorizontal: 11,
      paddingVertical: 6,
    },
    toneChipActive: {
      borderColor: palette.accentBorder,
      backgroundColor: palette.accentSoft,
    },
    toneText: {
      color: palette.secondary,
      fontSize: 11.5,
      fontWeight: '600',
    },
    toneTextActive: {
      color: palette.accent,
      fontWeight: '700',
    },
    toneHint: {
      color: palette.secondary,
      fontSize: 11.5,
      lineHeight: 17,
    },
    brainSummaryText: {
      color: palette.accent,
      fontSize: 11.5,
      lineHeight: 17,
      fontWeight: '600',
    },
    lenChip: {
      minHeight: 38,
      justifyContent: 'center',
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.line,
      backgroundColor: glassSurfaceElevated,
      paddingHorizontal: 12,
      paddingVertical: 7,
    },
    lenChipActive: {
      borderColor: palette.liveBorder,
      backgroundColor: palette.liveSoft,
    },
    lenText: {
      color: palette.secondary,
      fontSize: 12,
      fontWeight: '600',
    },
    lenTextActive: {
      color: palette.live,
      fontWeight: '700',
    },
    optionsRow: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 7,
    },
    toggleChip: {
      minHeight: 38,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      borderRadius: 11,
      borderWidth: 1,
      borderColor: palette.line,
      backgroundColor: glassSurfaceElevated,
      paddingHorizontal: 11,
      paddingVertical: 7,
    },
    toggleChipActive: {
      borderColor: palette.liveBorder,
      backgroundColor: palette.liveSoft,
    },
    toggleText: {
      color: palette.secondary,
      fontSize: 11.5,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
    },
    toggleTextActive: {
      color: palette.live,
      fontWeight: '700',
    },
    langBadge: {
      minHeight: 38,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      borderRadius: 11,
      borderWidth: 1,
      borderColor: palette.accentBorder,
      backgroundColor: palette.accentSoft,
      paddingHorizontal: 11,
      paddingVertical: 7,
    },
    langBadgeText: {
      color: palette.accent,
      fontSize: 11.5,
      fontWeight: '700',
    },
    focusInput: {
      minHeight: 42,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.lineStrong,
      backgroundColor: palette.raised,
      paddingHorizontal: 12,
      paddingVertical: 9,
      color: palette.text,
      fontSize: 12.5,
    },
    multilineFocusInput: {
      minHeight: 64,
      maxHeight: 120,
      lineHeight: 19,
    },
    multilineFocusInputLarge: {
      minHeight: 116,
      maxHeight: 190,
      lineHeight: 19,
    },
    voiceBox: {
      gap: 8,
    },
    voiceHeader: {
      minHeight: 44,
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    voiceTitleRow: {
      flex: 1,
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      gap: 9,
    },
    accordionTitleCol: {
      flex: 1,
      gap: 2,
    },
    voiceTitle: {
      color: palette.text,
      fontSize: 13,
      fontWeight: '700',
    },
    accordionSub: {
      color: palette.quiet,
      fontSize: 11,
      fontWeight: '600',
    },
    voiceFields: {
      gap: 10,
      paddingTop: 4,
    },
    voiceSaveRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    workspaceWrap: {
      gap: 10,
    },
    workspaceWrapDesktop: {
      flex: 1,
      minHeight: 0,
    },
    noticeBox: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 8,
      paddingHorizontal: 12,
      paddingVertical: 9,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: palette.amberBorder,
      backgroundColor: palette.amberSoft,
    },
    noticeText: {
      flex: 1,
      color: palette.amber,
      fontSize: 11.5,
      lineHeight: 17,
    },
    previewCard: {
      borderRadius: 20,
      borderWidth: 1,
      borderColor: palette.lineStrong,
      borderTopColor: palette.specular,
      backgroundColor: glassSurface,
      overflow: 'hidden',
    },
    previewCardDesktop: {
      flex: 1,
      minHeight: 0,
    },
    previewHead: {
      gap: 10,
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderBottomWidth: 1,
      borderBottomColor: palette.line,
      backgroundColor: glassSurfaceElevated,
    },
    previewTabs: {
      width: '100%',
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      gap: 6,
      borderBottomWidth: 1,
      borderBottomColor: palette.line,
      paddingBottom: 2,
    },
    previewTab: {
      minHeight: 38,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderBottomWidth: 2,
      borderBottomColor: 'transparent',
    },
    previewTabCompact: {
      flex: 1,
      paddingHorizontal: 6,
    },
    previewTabActive: {
      borderBottomColor: palette.accent,
    },
    previewTabText: {
      color: palette.secondary,
      fontSize: 12,
      fontWeight: '600',
    },
    previewTabTextActive: {
      color: palette.accent,
      fontWeight: '700',
    },
    previewMetaActions: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: 8,
    },
    previewCount: {
      color: palette.quiet,
      fontSize: 11.5,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
    },
    desktopActionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 8,
    },
    desktopOutputScroll: {
      flex: 1,
      minHeight: 0,
    },
    mobileOutputScroll: {
      minHeight: 380,
    },
    previewContent: {
      padding: 16,
    },
    previewChunksWrap: {
      gap: 4,
    },
    studioHydratingCard: {
      flex: 1,
      minHeight: 120,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: palette.line,
      backgroundColor: glassSurface,
      alignItems: 'center',
      justifyContent: 'center',
      padding: 20,
      gap: 10,
    },
    previewText: {
      color: palette.faText,
      fontSize: 12.5,
      lineHeight: 22,
    },
    checkerBody: {
      padding: 14,
      gap: 10,
    },
    checkerActionsRow: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      flexWrap: 'wrap',
      gap: 7,
    },
    checkerInput: {
      minHeight: 160,
      maxHeight: 280,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: palette.lineStrong,
      backgroundColor: palette.raised,
      paddingHorizontal: 12,
      paddingVertical: 10,
      color: palette.text,
      fontSize: 12.5,
      lineHeight: 20,
    },
    checkerInputDesktop: {
      minHeight: 200,
      maxHeight: 320,
    },
    checkerResults: {
      gap: 9,
    },
    checkerScoreCard: {
      borderRadius: 14,
      borderWidth: 1,
      paddingHorizontal: 12,
      paddingVertical: 10,
      gap: 5,
    },
    checkerScoreTop: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: 8,
    },
    auditScore: {
      fontSize: 13.5,
      fontWeight: '800',
      fontVariant: ['tabular-nums'],
    },
    checkerMetricsText: {
      color: palette.secondary,
      fontSize: 12,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
    },
    checkerVerdictText: {
      color: palette.faText,
      fontSize: 12,
      fontWeight: '600',
      lineHeight: 18,
    },
    checkerFinding: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.line,
      backgroundColor: glassSurfaceElevated,
      paddingHorizontal: 11,
      paddingVertical: 9,
      gap: 4,
    },
    checkerFindingTitle: {
      flex: 1,
      color: palette.text,
      fontSize: 12,
      fontWeight: '700',
    },
    checkerFindingDetail: {
      color: palette.secondary,
      fontSize: 11.5,
      lineHeight: 17,
    },
    checkerExampleText: {
      color: palette.amber,
      fontSize: 11,
      lineHeight: 16,
    },
    cosyRow: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.line,
      backgroundColor: glassSurfaceElevated,
      paddingHorizontal: 11,
      paddingVertical: 8,
    },
    cosyMeta: {
      flex: 1,
      gap: 2,
    },
    cosyTitle: {
      color: palette.text,
      fontSize: 12,
      fontWeight: '700',
    },
    cosySub: {
      color: palette.secondary,
      fontSize: 11,
      lineHeight: 16,
    },
    extractionBanner: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      borderRadius: 13,
      borderWidth: 1,
      borderColor: palette.accentBorder,
      backgroundColor: palette.accentSoft,
      paddingHorizontal: 12,
      paddingVertical: 9,
    },
    extractionBannerTextCol: {
      flex: 1,
      gap: 2,
    },
    extractionTitle: {
      color: palette.accent,
      fontSize: 12,
      fontWeight: '700',
    },
    extractionSub: {
      color: palette.faText,
      fontSize: 11,
      lineHeight: 16,
    },
    lockStrip: {
      borderRadius: 14,
      borderWidth: 1,
      borderColor: palette.amberBorder,
      backgroundColor: palette.amberSoft,
      paddingHorizontal: 12,
      paddingVertical: 10,
      gap: 8,
    },
    lockStripTop: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      gap: 7,
    },
    lockStripTitle: {
      flex: 1,
      color: palette.amber,
      fontSize: 12,
      fontWeight: '700',
      lineHeight: 17,
    },
    lockStripActions: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      gap: 8,
    },
    lockStripBtnPrimary: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      minHeight: 32,
      paddingHorizontal: 12,
      borderRadius: 9,
      backgroundColor: palette.accent,
    },
    lockStripBtnPrimaryText: {
      color: palette.black,
      fontSize: 11.5,
      fontWeight: '700',
    },
    lockStripBtnGhost: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      minHeight: 32,
      paddingHorizontal: 11,
      borderRadius: 9,
      borderWidth: 1,
      borderColor: palette.lineStrong,
      backgroundColor: glassSurfaceElevated,
    },
    lockStripBtnGhostText: {
      color: palette.secondary,
      fontSize: 11.5,
      fontWeight: '600',
    },
    enLtr: {
      writingDirection: 'ltr',
      textAlign: 'left',
    },
    enTitleAnchored: {
      writingDirection: 'ltr',
      textAlign: I18nManager.isRTL ? 'left' : 'right',
    },
    faRtl: {
      writingDirection: 'rtl',
      textAlign: 'right',
      fontFamily: faFont.regular,
      letterSpacing: 0,
    },
    brainBannerCard: {
      borderRadius: 15,
      borderWidth: 1,
      paddingHorizontal: 13,
      paddingVertical: 10,
      gap: 6,
    },
    brainBannerHead: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    brainBannerTitleRow: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      gap: 7,
      flexShrink: 1,
    },
    brainBannerTitle: {
      color: palette.text,
      fontSize: 12.5,
      fontWeight: '700',
      flexShrink: 1,
    },
    brainBannerBadge: {
      color: palette.live,
      fontSize: 11,
      fontWeight: '700',
    },
    brainBannerNextText: {
      color: palette.accent,
      fontSize: 12,
      fontWeight: '600',
      lineHeight: 18,
    },
    brainBannerWarnText: {
      color: palette.amber,
      fontSize: 11.5,
      lineHeight: 17,
    },
    brainBannerSubText: {
      color: palette.secondary,
      fontSize: 11.5,
      lineHeight: 18,
    },
    lockedPromptCard: {
      borderRadius: 16,
      borderWidth: 1,
      borderColor: palette.amberBorder,
      backgroundColor: palette.amberSoft,
      padding: 16,
      gap: 10,
    },
    lockedPromptTitle: {
      color: palette.amber,
      fontSize: 13.5,
      fontWeight: '700',
      flex: 1,
    },
    settingsProgressCard: {
      borderRadius: 15,
      borderWidth: 1,
      borderColor: palette.lineStrong,
      backgroundColor: glassSurface,
      paddingHorizontal: 14,
      paddingVertical: 12,
      gap: 8,
    },
    settingsHeaderRow: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    settingsHeaderTitleRow: {
      flex: 1,
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      gap: 7,
      minWidth: 0,
    },
    settingsHeaderTitle: {
      flex: 1,
    },
    settingsProgressRow: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      gap: 10,
    },
    settingsProgressTrack: {
      flex: 1,
      height: 6,
      borderRadius: 999,
      backgroundColor: palette.line,
      overflow: 'hidden',
    },
    settingsProgressFill: {
      height: '100%',
      borderRadius: 999,
    },
    settingsProgressCount: {
      color: palette.text,
      fontSize: 11.5,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
    },
    resetLinkBtn: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: palette.line,
    },
    resetLinkText: {
      color: palette.secondary,
      fontSize: 11,
      fontWeight: '600',
    },
    explainBox: {
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.accentBorder,
      backgroundColor: palette.accentSoft,
      paddingHorizontal: 11,
      paddingVertical: 8,
      gap: 3,
      marginTop: 2,
    },
    explainTitle: {
      color: palette.accent,
      fontSize: 11.5,
      fontWeight: '700',
      lineHeight: 17,
    },
    explainBody: {
      color: palette.faText,
      fontSize: 11.5,
      lineHeight: 18,
    },
    explainDetail: {
      color: palette.secondary,
      fontSize: 11,
      lineHeight: 17,
    },
    activeDot: {
      width: 6,
      height: 6,
      borderRadius: 3,
      marginEnd: 5,
    },
    multitaskBar: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 6,
      paddingTop: 2,
    },
    multitaskChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      maxWidth: '100%',
      paddingVertical: 4,
      paddingHorizontal: 8,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.lineStrong,
      backgroundColor: glassSurface,
    },
    multitaskChipCurrent: {
      borderColor: palette.accentBorder,
      backgroundColor: palette.accentSoft,
    },
    multitaskChipMain: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      flexShrink: 1,
    },
    multitaskChipTitle: {
      color: palette.text,
      fontSize: 11.5,
      fontWeight: '700',
      maxWidth: 150,
    },
    multitaskChipMeta: {
      color: palette.accent,
      fontSize: 10.5,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
    },
    multitaskCancelBtn: {
      padding: 2,
      borderRadius: 6,
    },
    multitaskSubTaskPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      paddingVertical: 4,
      paddingHorizontal: 8,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.line,
      backgroundColor: glassSurfaceElevated,
    },
    multitaskSubTaskText: {
      color: palette.secondary,
      fontSize: 11,
      fontWeight: '600',
    },
  };
});
