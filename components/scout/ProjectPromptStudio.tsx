import * as Clipboard from 'expo-clipboard';
import { useRouter } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  BarChart3,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Compass,
  Copy,
  Download,
  FileText,
  Globe,
  Languages,
  Mic,
  Newspaper,
  PenLine,
  RefreshCw,
  Share2,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  ActivityIndicator,
  I18nManager,
  Platform,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Action,
  displayFaText,
  ErrorBanner,
  GeminiApiStatusPill,
  hasPersianScript,
  IconAction,
} from '@/components/scout/DeskUI';
import {
  buildChannelIdentityExportText,
  buildCosyVoiceExportText,
  CHANNEL_PILLARS,
  COSYVOICE_FIX_SNIPPETS,
  COSYVOICE_INSTRUCTIONS,
  COSYVOICE_META,
  NARRATIVE_MODES,
  PRODUCTION_LEVELS,
  type ChannelPillarId,
  type NarrativeModeId,
  type ProductionLevelId,
} from '@/lib/scout/channel-blueprint';
import { getCachedArticle } from '@/lib/scout/article-reader';
import type { Story } from '@/lib/scout/feed';
import { getKey } from '@/lib/scout/connection';
import { getGeminiKey, useGeminiConnection } from '@/lib/scout/gemini-connection';
import {
  runGeminiOrchestratedResearch,
  runGeminiScriptAudit,
  type GeminiResearchProgress,
  type GeminiResearchResult,
  type GeminiScriptAuditResult,
} from '@/lib/scout/gemini-orchestrator';
import {
  auditEnglishScriptForHumanAndTts,
  extractCosyVoiceTimedScriptFromAiOutput,
} from '@/lib/scout/humanizer-audit';
import { useNews, useSaved } from '@/lib/scout/news-store';
import { collectOfflineProjectIntel } from '@/lib/scout/offline-prompt-intel';
import { translateToEnglishOnline } from '@/lib/scout/online-translate';
import {
  AUDIENCE_DEPTH_OPTIONS,
  buildProjectPrompt,
  LONG_LENGTH_OPTIONS,
  PROMPT_MODES,
  PROMPT_TONES,
  SHORT_LENGTH_OPTIONS,
  type CachedArticleSnippet,
  type LongPromptLength,
  type PersianOutputStyle,
  type ProjectPromptMode,
  type ProjectPromptTone,
  type PromptAudienceDepth,
  type PromptSourceMode,
  type PromptWorkflow,
  type ShortPromptLength,
} from '@/lib/scout/project-prompt';
import { buildStudioMetaParts, resolveWorkflowCopyLabel } from '@/lib/scout/prompt-studio';
import { useResearch } from '@/lib/scout/research-store';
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
type MobileSectionTab = 'config' | 'workspace';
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

  const [mobileTab, setMobileTab] = useState<MobileSectionTab>('config');
  const [promptSourceMode, setPromptSourceMode] = useState<PromptSourceMode>(initialSourceMode);
  const [manualTopicByProject, setManualTopicByProject] = useState<Record<string, string>>({});
  const [manualBriefByProject, setManualBriefByProject] = useState<Record<string, string>>({});
  const [includeProjectLinksInManual, setIncludeProjectLinksInManual] = useState(false);
  const [translatingManual, setTranslatingManual] = useState(false);
  const [manualTranslateNote, setManualTranslateNote] = useState('');
  const [mode, setMode] = useState<ProjectPromptMode>('long');
  const [tone, setTone] = useState<ProjectPromptTone>('scientific');
  const [audienceDepth, setAudienceDepth] = useState<PromptAudienceDepth>('broad');
  const [longLength, setLongLength] = useState<LongPromptLength>('12-15m');
  const [shortLength, setShortLength] = useState<ShortPromptLength>('45-60s');
  const [requireWebVerification, setRequireWebVerification] = useState(true);
  const [includeOfflineNewsIntel, setIncludeOfflineNewsIntel] = useState(true);
  const [includeRadarIntel, setIncludeRadarIntel] = useState(true);
  const [includeChannelIntel, setIncludeChannelIntel] = useState(true);
  const [includeChannelIdentity, setIncludeChannelIdentity] = useState(true);
  const [includeCosyVoicePlan, setIncludeCosyVoicePlan] = useState(true);
  const [pillar, setPillar] = useState<ChannelPillarId>('auto');
  const [narrativeMode, setNarrativeMode] = useState<NarrativeModeId>('auto');
  const [productionLevel, setProductionLevel] = useState<ProductionLevelId>('standard');
  const [customFocusByProject, setCustomFocusByProject] = useState<Record<string, string>>({});
  const [workflow, setWorkflow] = useState<PromptWorkflow>('single');
  const [selectedAngleByProject, setSelectedAngleByProject] = useState<Record<string, string>>({});
  const [persianStyle, setPersianStyle] = useState<PersianOutputStyle>('natural');
  const [voiceCard, setVoiceCard] = useState<CreatorVoiceCard>(EMPTY_VOICE_CARD);
  const [voiceExpanded, setVoiceExpanded] = useState(false);
  const [cosyExpanded, setCosyExpanded] = useState(false);
  const [showAllCosy, setShowAllCosy] = useState(false);
  const [copiedCosyId, setCopiedCosyId] = useState<string | null>(null);
  const [useRawAuditInput, setUseRawAuditInput] = useState(false);
  const [voiceSavedFlash, setVoiceSavedFlash] = useState(false);
  const [auditExpanded, setAuditExpanded] = useState(false);
  const [intelAuditExpanded, setIntelAuditExpanded] = useState(false);
  const [excludedAutoStoryIdsByProject, setExcludedAutoStoryIdsByProject] = useState<
    Record<string, string[]>
  >({});
  const [previewTab, setPreviewTab] = useState<PreviewTab>('main');
  const router = useRouter();
  const [cachedArticles, setCachedArticles] = useState<Record<string, CachedArticleSnippet>>({});
  const [videoTranscripts, setVideoTranscripts] = useState<Record<string, VideoTranscriptBundle>>(
    {},
  );
  const [geminiByProject, setGeminiByProject] = useState<
    Record<string, { result: GeminiResearchResult | null; error: string }>
  >({});
  const [geminiRunningProjectId, setGeminiRunningProjectId] = useState<string | null>(null);
  const [geminiProgress, setGeminiProgress] = useState<GeminiResearchProgress | null>(null);
  const [geminiProofExpanded, setGeminiProofExpanded] = useState(false);
  const [outputSourceByProject, setOutputSourceByProject] = useState<
    Record<string, 'gemini' | 'offline'>
  >({});
  const [geminiScriptAuditByProject, setGeminiScriptAuditByProject] = useState<
    Record<string, { result: GeminiScriptAuditResult | null; error: string; busy: boolean }>
  >({});
  const [copiedState, setCopiedState] = useState<{ projectId: string; target: CopyTarget } | null>(
    null,
  );
  const [copyErrorState, setCopyErrorState] = useState<{
    projectId: string;
    message: string;
  } | null>(null);
  const [scriptCheckByProject, setScriptCheckByProject] = useState<Record<string, string>>({});

  const copiedTarget: CopyTarget =
    copiedState && copiedState.projectId === project.id ? copiedState.target : null;
  const copyError =
    copyErrorState && copyErrorState.projectId === project.id ? copyErrorState.message : '';
  const setCopiedTarget = (target: CopyTarget, targetProjectId = project.id) =>
    setCopiedState(target ? { projectId: targetProjectId, target } : null);
  const setCopyError = (message: string, targetProjectId = project.id) =>
    setCopyErrorState(message ? { projectId: targetProjectId, message } : null);

  const isManualMode = promptSourceMode === 'manual';
  const manualTopic = manualTopicByProject[project.id] ?? project.name;
  const manualBrief = manualBriefByProject[project.id] ?? project.description ?? '';
  const manualHasPersian = hasPersianScript(manualTopic) || hasPersianScript(manualBrief);
  const setManualTopic = (value: string) =>
    setManualTopicByProject((prev) => ({ ...prev, [project.id]: value }));
  const setManualBrief = (value: string) =>
    setManualBriefByProject((prev) => ({ ...prev, [project.id]: value }));

  const customFocus = customFocusByProject[project.id] ?? '';
  const selectedAngle = selectedAngleByProject[project.id] ?? '';
  const scriptCheckInput = scriptCheckByProject[project.id] ?? '';
  const setCustomFocus = (value: string) =>
    setCustomFocusByProject((prev) => ({ ...prev, [project.id]: value }));
  const setSelectedAngle = (value: string) =>
    setSelectedAngleByProject((prev) => ({ ...prev, [project.id]: value }));
  const setScriptCheckInput = (value: string) =>
    setScriptCheckByProject((prev) => ({ ...prev, [project.id]: value }));
  const excludedAutoStoryIds = useMemo(
    () => excludedAutoStoryIdsByProject[project.id] ?? [],
    [excludedAutoStoryIdsByProject, project.id],
  );
  const excludeAutoStory = (storyId: string) => {
    setExcludedAutoStoryIdsByProject((prev) => {
      const current = prev[project.id] ?? [];
      if (current.includes(storyId)) return prev;
      return { ...prev, [project.id]: [...current, storyId] };
    });
    resetFeedback();
  };
  const resetExcludedAutoStories = () => {
    setExcludedAutoStoryIdsByProject((prev) => ({ ...prev, [project.id]: [] }));
    resetFeedback();
  };

  const mountedRef = useRef(true);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cosyCopiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const voiceSavedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const liveAbortRef = useRef<AbortController | null>(null);
  const geminiScriptAbortRef = useRef<AbortController | null>(null);
  const mobileScrollRef = useRef<ComponentRef<typeof ScrollView>>(null);

  const spaceDeskStories = useNews((s) => s.space.items);
  const youtubeDeskStories = useNews((s) => s.youtube.items);
  const savedStoriesAll = useSaved((s) => s.items);
  const savedVideosAll = useResearch((s) => s.savedVideos);
  const lastRadarSearch = useResearch((s) => s.lastRadarSearch);
  const radarHistory = useResearch((s) => s.radarHistory);
  const lastPythonScout = useResearch((s) => s.lastPythonScout);
  const lastChannelAnalysis = useResearch((s) => s.lastChannelAnalysis);
  const lastSearch = useResearch((s) => s.lastSearch);
  const projectLiveCache = useResearch((s) => s.projectLiveCache);
  const geminiConfigured = useGeminiConnection((s) => s.configured);
  const geminiStatus = useGeminiConnection((s) => s.status);
  const geminiSelectedModel = useGeminiConnection((s) => s.selectedModel);
  const geminiDiscoveredModels = useGeminiConnection((s) => s.discoveredModels);
  const markGemini = useGeminiConnection((s) => s.mark);
  const recordGeminiTelemetry = useGeminiConnection((s) => s.recordRunTelemetry);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      if (cosyCopiedTimerRef.current) clearTimeout(cosyCopiedTimerRef.current);
      if (voiceSavedTimerRef.current) clearTimeout(voiceSavedTimerRef.current);
      liveAbortRef.current?.abort();
      geminiScriptAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadCreatorVoiceCard().then((loaded) => {
      if (!cancelled && mountedRef.current) setVoiceCard(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const persistedLiveState = projectLiveCache[project.id];
  const liveStories = useMemo(
    () => persistedLiveState?.stories ?? [],
    [persistedLiveState?.stories],
  );
  const liveSummary = persistedLiveState?.summary ?? null;
  const currentGeminiState = geminiByProject[project.id];
  const geminiResult = currentGeminiState?.result ?? null;
  const geminiError = currentGeminiState?.error ?? '';
  const geminiRunning = geminiRunningProjectId === project.id;
  const activeOutputSource: 'gemini' | 'offline' =
    geminiResult && !isManualMode ? (outputSourceByProject[project.id] ?? 'gemini') : 'offline';
  const currentGeminiScriptState = geminiScriptAuditByProject[project.id];
  const activeGeminiScriptAudit = currentGeminiScriptState?.result ?? null;
  const geminiScriptBusy = currentGeminiScriptState?.busy ?? false;
  const geminiScriptError = currentGeminiScriptState?.error ?? '';

  const offlineIntel = useMemo(() => {
    const mergedSpace = [...spaceDeskStories, ...savedStoriesAll];
    return collectOfflineProjectIntel({
      project,
      projectStories: stories,
      projectVideos: videos,
      annotations,
      glossary,
      customFocus,
      spaceDeskStories: mergedSpace,
      liveStories,
      youtubeDeskStories,
      savedVideos: savedVideosAll,
      videoTranscripts,
      lastRadarSearch,
      radarHistory,
      lastPythonScout,
      lastChannelAnalysis,
      lastSearch,
      excludedAutoStoryIds,
    });
  }, [
    annotations,
    customFocus,
    excludedAutoStoryIds,
    glossary,
    lastChannelAnalysis,
    lastPythonScout,
    lastRadarSearch,
    lastSearch,
    liveStories,
    project,
    radarHistory,
    savedStoriesAll,
    savedVideosAll,
    spaceDeskStories,
    stories,
    videoTranscripts,
    videos,
    youtubeDeskStories,
  ]);

  const storiesToHydrate = useMemo(() => {
    const seen = new Set<string>();
    const out: Story[] = [];
    for (const s of stories) {
      if (s.id && !seen.has(s.id)) {
        seen.add(s.id);
        out.push(s);
      }
    }
    for (const m of offlineIntel.matchedSpaceStories) {
      if (m.story.id && !seen.has(m.story.id)) {
        seen.add(m.story.id);
        out.push(m.story);
      }
    }
    return out;
  }, [offlineIntel.matchedSpaceStories, stories]);

  const videoIdsKey = useMemo(() => {
    const seen = new Set<string>();
    const ids: string[] = [];
    for (const v of videos) {
      if (v.id && !seen.has(v.id)) {
        seen.add(v.id);
        ids.push(v.id);
      }
    }
    for (const c of offlineIntel.radarIntel?.topCandidates ?? []) {
      if (c.id && !seen.has(c.id)) {
        seen.add(c.id);
        ids.push(c.id);
      }
    }
    for (const r of offlineIntel.pythonScoutIntel?.topRows ?? []) {
      if (r.videoId && !seen.has(r.videoId)) {
        seen.add(r.videoId);
        ids.push(r.videoId);
      }
    }
    for (const sv of offlineIntel.searchIntel?.topVideos ?? []) {
      if (sv.id && !seen.has(sv.id)) {
        seen.add(sv.id);
        ids.push(sv.id);
      }
    }
    return ids.join(',');
  }, [
    offlineIntel.pythonScoutIntel?.topRows,
    offlineIntel.radarIntel?.topCandidates,
    offlineIntel.searchIntel?.topVideos,
    videos,
  ]);

  useEffect(() => {
    if (storiesToHydrate.length === 0) return undefined;
    let cancelled = false;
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
      if (!cancelled && mountedRef.current && Object.keys(next).length > 0) {
        setCachedArticles((prev) => ({ ...prev, ...next }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [storiesToHydrate]);

  useEffect(() => {
    if (!videoIdsKey) return undefined;
    const ids = videoIdsKey.split(',').filter(Boolean);
    if (ids.length === 0) return undefined;
    let cancelled = false;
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
      if (!cancelled && mountedRef.current && Object.keys(next).length > 0) {
        setVideoTranscripts((prev) => ({ ...prev, ...next }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [videoIdsKey]);

  const activeCachedArticles = useMemo(
    () => (storiesToHydrate.length > 0 ? cachedArticles : {}),
    [cachedArticles, storiesToHydrate.length],
  );

  const activeTargetLength = mode === 'short' ? shortLength : longLength;

  const built = useMemo(
    () =>
      buildProjectPrompt({
        project,
        stories,
        videos,
        annotations,
        timestampNotes,
        glossary,
        cachedArticles: activeCachedArticles,
        videoTranscripts,
        liveResearchSummary: liveSummary,
        offlineIntel,
        includeOfflineNewsIntel,
        includeRadarIntel,
        includeChannelIntel,
        includeChannelIdentity,
        includeCosyVoicePlan,
        pillar,
        narrativeMode,
        productionLevel,
        mode,
        tone,
        audienceDepth,
        targetLength: mode === 'long' || mode === 'short' ? activeTargetLength : undefined,
        requireWebVerification,
        customFocus,
        workflow,
        selectedAngle,
        voiceCard,
        persianStyle,
        promptSourceMode,
        manualTopic,
        manualBrief,
        includeProjectLinksInManual,
      }),
    [
      activeCachedArticles,
      activeTargetLength,
      annotations,
      audienceDepth,
      customFocus,
      glossary,
      includeChannelIdentity,
      includeChannelIntel,
      includeCosyVoicePlan,
      includeOfflineNewsIntel,
      includeProjectLinksInManual,
      includeRadarIntel,
      liveSummary,
      manualBrief,
      manualTopic,
      mode,
      narrativeMode,
      offlineIntel,
      persianStyle,
      pillar,
      productionLevel,
      project,
      promptSourceMode,
      requireWebVerification,
      selectedAngle,
      stories,
      timestampNotes,
      tone,
      videoTranscripts,
      videos,
      voiceCard,
      workflow,
    ],
  );

  const activeToneMeta = PROMPT_TONES.find((entry) => entry.id === tone) ?? PROMPT_TONES[0];

  const resolvedMainPrompt =
    activeOutputSource === 'gemini' && geminiResult?.englishPrompt
      ? geminiResult.englishPrompt
      : built.prompt;
  const resolvedPersianPrompt =
    activeOutputSource === 'gemini' && geminiResult?.persianAuditPrompt
      ? geminiResult.persianAuditPrompt
      : built.persianAuditPrompt;

  const activePreviewText = previewTab === 'main' ? resolvedMainPrompt : resolvedPersianPrompt;
  const activePreviewChars = activePreviewText.length;
  const activePreviewWords = activePreviewText.trim()
    ? activePreviewText.trim().split(/\s+/).length
    : 0;

  const scriptAudit = useMemo(
    () =>
      previewTab === 'check' && scriptCheckInput.trim()
        ? auditEnglishScriptForHumanAndTts(scriptCheckInput, {
            useRawInput: useRawAuditInput,
            includeCosyVoiceFile: includeCosyVoicePlan,
            cosyVoiceCodes: built.embeddedCosyVoiceCodes,
          })
        : null,
    [
      previewTab,
      scriptCheckInput,
      useRawAuditInput,
      includeCosyVoicePlan,
      built.embeddedCosyVoiceCodes,
    ],
  );

  const cosyTimedExtraction = useMemo(
    () =>
      previewTab === 'check' && scriptCheckInput.trim()
        ? extractCosyVoiceTimedScriptFromAiOutput(scriptCheckInput)
        : null,
    [previewTab, scriptCheckInput],
  );

  const resetFeedback = () => {
    setCopiedTarget(null);
    setCopyError('');
    if (copiedTimerRef.current) {
      clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  };

  const handleCopyText = async (target: 'main' | 'persian' | 'fix' | 'clean' | 'cosyTimed') => {
    const targetProjectId = project.id;
    setCopyError('', targetProjectId);
    const text =
      target === 'main'
        ? resolvedMainPrompt
        : target === 'persian'
          ? resolvedPersianPrompt
          : target === 'clean'
            ? (scriptAudit?.extraction.cleanText ?? '')
            : target === 'cosyTimed'
              ? (cosyTimedExtraction?.text ?? '')
              : activeGeminiScriptAudit?.fixPromptEn || scriptAudit?.targetedFixPrompt || '';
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
    setCopyError('');
    try {
      await Clipboard.setStringAsync(text);
      if (!mountedRef.current) return;
      setCopiedCosyId(id);
      if (cosyCopiedTimerRef.current) clearTimeout(cosyCopiedTimerRef.current);
      cosyCopiedTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setCopiedCosyId(null);
      }, 1800);
    } catch {
      if (mountedRef.current) setCopyError('کپی دستور CosyVoice انجام نشد.');
    }
  };

  const handleDownloadTxt = async (
    kind: 'prompt' | 'persian' | 'clean' | 'cosyTimed' | 'identity' | 'cosyvoice',
  ) => {
    setCopyError('');
    const content =
      kind === 'identity'
        ? buildChannelIdentityExportText({
            pillar: built.resolvedPillar.id,
            narrativeMode: built.resolvedNarrativeMode.id,
            productionLevel: built.resolvedProductionLevel.id,
          })
        : kind === 'cosyvoice'
          ? buildCosyVoiceExportText(built.embeddedCosyVoiceCodes)
          : kind === 'cosyTimed'
            ? (cosyTimedExtraction?.text ?? '')
            : kind === 'clean'
              ? (scriptAudit?.extraction.cleanText ?? scriptCheckInput.trim())
              : kind === 'persian'
                ? resolvedPersianPrompt
                : resolvedMainPrompt;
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
                : `${slug}-prompt.txt`;
    if (Platform.OS === 'web' && typeof document !== 'undefined' && typeof Blob !== 'undefined') {
      try {
        const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        document.body.appendChild(link);
        link.click();
        link.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        return;
      } catch {
        setCopyError('دانلود فایل .txt در این مرورگر انجام نشد.');
        return;
      }
    }
    try {
      await Share.share({ message: content, title: filename });
    } catch {
      if (mountedRef.current) setCopyError('اشتراک‌گذاری فایل متنی انجام نشد.');
    }
  };

  const handlePasteScriptFromClipboard = async () => {
    setCopyError('');
    try {
      const clip = await Clipboard.getStringAsync();
      if (!mountedRef.current) return;
      if (!clip.trim()) {
        setCopyError('کلیپ‌بورد خالی است — اول خروجی انگلیسی AI را کپی کن.');
        return;
      }
      setScriptCheckInput(clip);
    } catch {
      if (mountedRef.current) {
        setCopyError('خواندن کلیپ‌بورد در این مرورگر مجاز نیست؛ داخل کادر زیر Paste کن.');
      }
    }
  };

  const handleShare = async () => {
    setCopyError('');
    try {
      await Share.share({
        message: activePreviewText,
        title:
          previewTab === 'main'
            ? `${project.name} — Viral YouTube Prompt`
            : `${project.name} — Persian Audit Prompt`,
      });
    } catch {
      if (mountedRef.current) {
        setCopyError('اشتراک‌گذاری پرامپت انجام نشد.');
      }
    }
  };

  const handleStartGeminiResearch = async () => {
    if (geminiRunningProjectId) {
      liveAbortRef.current?.abort();
      liveAbortRef.current = null;
    }
    const targetProjectId = project.id;
    const topicText = (manualTopic.trim() || project.name).trim();
    if (!topicText) {
      setGeminiByProject((prev) => ({
        ...prev,
        [targetProjectId]: {
          result: prev[targetProjectId]?.result ?? null,
          error: 'ابتدا موضوع یا نام پروژه را مشخص کنید.',
        },
      }));
      return;
    }
    const geminiApiKey = await getGeminiKey();
    if (!mountedRef.current) return;
    if (!geminiApiKey) {
      setGeminiByProject((prev) => ({
        ...prev,
        [targetProjectId]: {
          result: prev[targetProjectId]?.result ?? null,
          error: 'ابتدا کلید Gemini API را در بخش تنظیمات ذخیره کنید.',
        },
      }));
      return;
    }
    const youtubeApiKey = await getKey();
    if (!mountedRef.current) return;

    const controller = new AbortController();
    liveAbortRef.current = controller;
    resetFeedback();
    setGeminiByProject((prev) => ({
      ...prev,
      [targetProjectId]: {
        result: prev[targetProjectId]?.result ?? null,
        error: '',
      },
    }));
    setGeminiRunningProjectId(targetProjectId);
    setGeminiProgress({
      stage: 'plan',
      round: 1,
      maxRounds: 2,
      messageFa: 'مرحله ۱/۵: برنامه‌ریزی هوشمند با Gemini…',
      progressPct: 8,
    });

    const voiceSummary = hasVoiceCardContent(voiceCard)
      ? [
          voiceCard.sampleHook.trim() ? `Hook sample: ${voiceCard.sampleHook.trim()}` : '',
          voiceCard.sampleVoice.trim() ? `Voice sample: ${voiceCard.sampleVoice.trim()}` : '',
          voiceCard.avoidPhrases.trim() ? `Avoid: ${voiceCard.avoidPhrases.trim()}` : '',
        ]
          .filter(Boolean)
          .join('\n')
      : undefined;

    try {
      const lengthLabel =
        mode === 'short'
          ? (SHORT_LENGTH_OPTIONS.find((opt) => opt.id === shortLength)?.label ?? shortLength)
          : mode === 'long'
            ? (LONG_LENGTH_OPTIONS.find((opt) => opt.id === longLength)?.label ?? longLength)
            : 'Hybrid (Long + Shorts)';

      const res = await runGeminiOrchestratedResearch(
        {
          topic: topicText,
          manualBrief: [project.description, customFocus].filter(Boolean).join('\n').trim(),
          geminiApiKey,
          youtubeApiKey: youtubeApiKey || undefined,
          selectedModel: geminiSelectedModel,
          discoveredModels: geminiDiscoveredModels,
          mode,
          workflow,
          tone,
          lengthLabel,
          audienceDepth,
          pillar,
          narrativeMode,
          productionLevel,
          voiceCard: voiceSummary,
          includeChannelIdentity,
          includeCosyVoicePlan,
          includePersianTranslations: true,
          persianOutputStyle: persianStyle,
          maxRounds: 2,
          isAndroid: Platform.OS === 'android',
        },
        {
          signal: controller.signal,
          onProgress: (prog) => {
            if (mountedRef.current && !controller.signal.aborted) {
              setGeminiProgress(prog);
            }
          },
        },
      );
      if (!mountedRef.current || controller.signal.aborted) return;
      const fallbackNote =
        res.fallbackHistory.length > 0
          ? `Fallback: ${res.fallbackHistory.map((e) => `${e.fromModel}→${e.toModel} (${e.reason})`).join(', ')}`
          : '';
      markGemini('Connected');
      recordGeminiTelemetry(res.modelUsed, fallbackNote);
      setGeminiByProject((prev) => ({
        ...prev,
        [targetProjectId]: {
          result: res,
          error: '',
        },
      }));
      setOutputSourceByProject((prev) => ({ ...prev, [targetProjectId]: 'gemini' }));
      setPreviewTab((cur) => (cur === 'check' ? 'main' : cur));
      setGeminiProofExpanded(true);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        if (mountedRef.current) setGeminiProgress(null);
        return;
      }
      const msg = err instanceof Error ? err.message : 'تحقیق هوشمند Gemini کامل نشد.';
      if (msg.includes('نامعتبر') || msg.includes('invalid')) markGemini('Invalid');
      else if (msg.includes('سهمیه') || msg.includes('Quota')) markGemini('Quota');
      if (mountedRef.current) {
        setGeminiByProject((prev) => ({
          ...prev,
          [targetProjectId]: {
            result: prev[targetProjectId]?.result ?? null,
            error: msg,
          },
        }));
      }
    } finally {
      if (liveAbortRef.current === controller) {
        liveAbortRef.current = null;
      }
      if (mountedRef.current) {
        setGeminiRunningProjectId((prev) => (prev === targetProjectId ? null : prev));
      }
    }
  };

  const handleRunGeminiScriptAudit = async () => {
    const targetProjectId = project.id;
    const text = scriptCheckInput.trim();
    if (!text) return;
    const geminiApiKey = await getGeminiKey();
    if (!mountedRef.current) return;
    if (!geminiApiKey) {
      setGeminiScriptAuditByProject((prev) => ({
        ...prev,
        [targetProjectId]: {
          result: prev[targetProjectId]?.result ?? null,
          error: 'برای تحلیل عمیق، ابتدا کلید Gemini API را در تنظیمات ذخیره کنید.',
          busy: false,
        },
      }));
      return;
    }
    geminiScriptAbortRef.current?.abort();
    const controller = new AbortController();
    geminiScriptAbortRef.current = controller;
    setGeminiScriptAuditByProject((prev) => ({
      ...prev,
      [targetProjectId]: {
        result: prev[targetProjectId]?.result ?? null,
        error: '',
        busy: true,
      },
    }));
    try {
      const lengthLabel =
        mode === 'short'
          ? (SHORT_LENGTH_OPTIONS.find((opt) => opt.id === shortLength)?.label ?? shortLength)
          : mode === 'long'
            ? (LONG_LENGTH_OPTIONS.find((opt) => opt.id === longLength)?.label ?? longLength)
            : 'Hybrid (Long + Shorts)';
      const res = await runGeminiScriptAudit(
        {
          scriptText: text,
          topic: project.name,
          geminiApiKey,
          selectedModel: geminiSelectedModel,
          discoveredModels: geminiDiscoveredModels,
          pillar: built.resolvedPillar.id,
          narrativeMode: built.resolvedNarrativeMode.id,
          productionLevel: built.resolvedProductionLevel.id,
          mode,
          tone,
          workflow,
          lengthLabel,
          audienceDepth,
          includeCosyVoicePlan,
          cosyVoiceCodes: built.embeddedCosyVoiceCodes,
          localReport: scriptAudit,
        },
        { signal: controller.signal },
      );
      if (!mountedRef.current || controller.signal.aborted) return;
      const fallbackNote =
        res.fallbackHistory.length > 0
          ? `Fallback: ${res.fallbackHistory.map((e) => `${e.fromModel}→${e.toModel} (${e.reason})`).join(', ')}`
          : '';
      markGemini('Connected');
      recordGeminiTelemetry(res.modelUsed, fallbackNote);
      setGeminiScriptAuditByProject((prev) => ({
        ...prev,
        [targetProjectId]: {
          result: res,
          error: '',
          busy: false,
        },
      }));
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      const msg = err instanceof Error ? err.message : 'تحلیل عمیق با Gemini ناموفق بود.';
      if (msg.includes('نامعتبر') || msg.includes('invalid')) markGemini('Invalid');
      else if (msg.includes('سهمیه') || msg.includes('Quota')) markGemini('Quota');
      if (mountedRef.current) {
        setGeminiScriptAuditByProject((prev) => ({
          ...prev,
          [targetProjectId]: {
            result: prev[targetProjectId]?.result ?? null,
            error: msg,
            busy: false,
          },
        }));
      }
    } finally {
      if (geminiScriptAbortRef.current === controller) {
        geminiScriptAbortRef.current = null;
      }
    }
  };

  const handleTranslateManualToEnglish = async () => {
    if (translatingManual) return;
    setManualTranslateNote('');
    setCopyError('');
    setTranslatingManual(true);
    try {
      if (hasPersianScript(manualTopic)) {
        const enTopic = await translateToEnglishOnline(manualTopic);
        if (mountedRef.current && enTopic.trim()) setManualTopic(enTopic.trim());
      }
      if (hasPersianScript(manualBrief)) {
        const enBrief = await translateToEnglishOnline(manualBrief);
        if (mountedRef.current && enBrief.trim()) setManualBrief(enBrief.trim());
      }
      if (mountedRef.current) {
        setManualTranslateNote('موضوع/توضیحات با موتور داخلی به انگلیسی ترجمه شد.');
        resetFeedback();
      }
    } catch {
      if (mountedRef.current) {
        setManualTranslateNote(
          'ترجمه آنلاین در دسترس نبود؛ می‌توانید موضوع را مستقیم انگلیسی بنویسید.',
        );
      }
    } finally {
      if (mountedRef.current) setTranslatingManual(false);
    }
  };

  const handleCancelGeminiResearch = () => {
    liveAbortRef.current?.abort();
    liveAbortRef.current = null;
    setGeminiRunningProjectId(null);
    setGeminiProgress(null);
  };

  const handleBackNavigation = () => {
    liveAbortRef.current?.abort();
    liveAbortRef.current = null;
    geminiScriptAbortRef.current?.abort();
    geminiScriptAbortRef.current = null;
    setGeminiRunningProjectId(null);
    setGeminiProgress(null);
    resetFeedback();
    onBack();
  };

  const summaryBits = isManualMode
    ? [
        'حالت موضوع دستی (بدون رادار، اخبار، پایتون و API یوتیوب)',
        includeChannelIdentity ? 'هویت کانال V2.1' : 'بدون تزریق هویت',
        includeCosyVoicePlan
          ? `CosyVoice (${built.embeddedCosyVoiceCodes.join('·')})`
          : 'بدون کد صدا',
        ...(includeProjectLinksInManual && (built.storyCount > 0 || built.videoCount > 0)
          ? [`${built.storyCount} خبر · ${built.videoCount} ویدئو پروژه`]
          : []),
      ]
    : buildStudioMetaParts({
        storyCount: built.storyCount,
        videoCount: built.videoCount,
        cachedArticleCount: built.cachedArticleCount,
        transcriptVideoCount: built.transcriptVideoCount,
        liveMatchCount: built.offlineIntelSummary.liveMatchCount,
        matchedSpaceCount: built.offlineIntelSummary.matchedSpaceCount,
        gapCount: built.offlineIntelSummary.gapCount,
        radarVideoCount: built.offlineIntelSummary.radarVideoCount,
        pythonRowCount: built.offlineIntelSummary.pythonRowCount,
        channelVideoCount: built.offlineIntelSummary.channelVideoCount,
        searchVideoCount: built.offlineIntelSummary.searchVideoCount,
        noteCount: built.noteCount,
        quoteCount: built.quoteCount,
        timestampCount: built.timestampCount,
        glossaryCount: built.glossaryCount,
        verifiedUrlCount: built.audit.verifiedUrlCount,
      });

  const newsIntelCount =
    offlineIntel.counts.matchedSpaceCount +
    offlineIntel.counts.gapCount +
    offlineIntel.counts.youtubeUpdateCount;
  const radarIntelCount =
    offlineIntel.counts.radarVideoCount +
    offlineIntel.counts.pythonRowCount +
    offlineIntel.counts.searchVideoCount;
  const channelIntelCount = offlineIntel.counts.channelVideoCount;
  const hasAnyLocalSource = newsIntelCount > 0 || radarIntelCount > 0 || channelIntelCount > 0;
  const brainSynthesis = offlineIntel.brainSynthesis;
  const brainVerdictFa =
    brainSynthesis.formatVerdict === 'long'
      ? 'اولویت سناریوی بلند'
      : brainSynthesis.formatVerdict === 'short'
        ? 'اولویت Shorts'
        : 'ترکیب بلند + Shorts';

  const titleIsFa = hasPersianScript(project.name);
  const briefText = project.description?.trim() ?? '';
  const briefIsFa = briefText ? hasPersianScript(briefText) : false;

  const auditToneColor =
    built.audit.readinessLevel === 'strong'
      ? palette.live
      : built.audit.readinessLevel === 'moderate'
        ? palette.amber
        : palette.danger;

  const unresolvedGapsCount = built.audit.gaps.filter((g) => !g.resolved).length;
  const desktopColumnsHeight = Math.max(520, Math.min(860, windowHeight - 230));

  const switchToMobileTab = (next: MobileSectionTab) => {
    setMobileTab(next);
    mobileScrollRef.current?.scrollTo({ y: 0, animated: false });
  };

  // Single contextual primary action for the current workspace view — zero duplicate buttons
  const renderPrimaryOutputButton = () => {
    if (previewTab === 'persian') {
      return (
        <Action
          title={copiedTarget === 'persian' ? 'چک فارسی کپی شد' : 'کپی پیام چک فارسی'}
          primary={copiedTarget !== 'persian'}
          tone={copiedTarget === 'persian' ? 'live' : 'default'}
          onPress={() => void handleCopyText('persian')}
          icon={
            copiedTarget === 'persian' ? (
              <Check size={14} color={palette.live} strokeWidth={2.2} />
            ) : (
              <Languages size={14} color={palette.black} strokeWidth={2} />
            )
          }
        />
      );
    }
    if (previewTab === 'check') {
      if (activeGeminiScriptAudit?.fixPromptEn || scriptAudit?.targetedFixPrompt) {
        return (
          <Action
            title={
              copiedTarget === 'fix'
                ? 'دستور اصلاح کپی شد'
                : includeCosyVoicePlan
                  ? 'کپی اصلاح (۲ فایل .txt)'
                  : 'کپی اصلاح (۱ فایل .txt)'
            }
            primary={copiedTarget !== 'fix'}
            tone={copiedTarget === 'fix' ? 'live' : 'default'}
            onPress={() => void handleCopyText('fix')}
            icon={
              copiedTarget === 'fix' ? (
                <Check size={14} color={palette.live} strokeWidth={2.2} />
              ) : (
                <Copy size={14} color={palette.black} strokeWidth={2} />
              )
            }
          />
        );
      }
      return (
        <Action
          title="چسباندن متن AI برای تست"
          primary
          onPress={() => void handlePasteScriptFromClipboard()}
          icon={<Copy size={14} color={palette.black} strokeWidth={2} />}
        />
      );
    }
    return (
      <Action
        title={resolveWorkflowCopyLabel(workflow, copiedTarget === 'main')}
        primary={copiedTarget !== 'main'}
        tone={copiedTarget === 'main' ? 'live' : 'default'}
        onPress={() => void handleCopyText('main')}
        icon={
          copiedTarget === 'main' ? (
            <Check size={14} color={palette.live} strokeWidth={2.2} />
          ) : (
            <Copy size={14} color={palette.black} strokeWidth={2} />
          )
        }
      />
    );
  };

  const renderControlsSections = () => (
    <View style={styles.controlsStack}>
      {/* Source Mode Switcher: Full App Research vs Manual Topic-Only (Zero Research Engines) */}
      <View style={styles.glassCard}>
        <View style={styles.group}>
          <View style={styles.groupHead}>
            <Text style={[styles.groupLabel, styles.faRtl]}>حالت ساخت پرامپت</Text>
            <Text style={[styles.groupHint, styles.faRtl]}>
              {isManualMode ? 'بدون دخالت موتورهای تحقیق' : 'با داده‌های تحقیق برنامه'}
            </Text>
          </View>
          <View style={styles.segmentTrack}>
            <PressableFeedback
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
            </PressableFeedback>
            <PressableFeedback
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
            </PressableFeedback>
          </View>
        </View>
      </View>

      {isManualMode ? (
        <View style={styles.glassCard}>
          <View style={styles.cardHeaderRow}>
            <View style={styles.cardTitleGroup}>
              <PenLine size={16} color={palette.live} strokeWidth={2} />
              <Text style={[styles.cardTitle, styles.faRtl]}>
                موضوع دستی — فقط پرامپت و تنظیمات کانال
              </Text>
            </View>
          </View>
          <Text style={[styles.cardSubtext, styles.faRtl]}>
            رادار، پایتون اسکواد، تحلیل کانال، اخبار و سرچ یوتیوب کاملاً خاموش هستند؛ فقط موضوع شما +
            هویت کانال V2.1 + CosyVoice 3 + تمام تنظیمات این صفحه در پرامپت اعمال می‌شوند.
          </Text>
          <View style={styles.group}>
            <Text style={[styles.groupLabel, styles.faRtl]}>
              عنوان یا موضوع دلخواه (انگلیسی یا فارسی)
            </Text>
            <TextInput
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
            <TextInput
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
              <PressableFeedback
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
              </PressableFeedback>
            </View>
          )}
          {!!manualTranslateNote && (
            <Text style={[styles.toneHint, styles.faRtl]}>{manualTranslateNote}</Text>
          )}
          {(stories.length > 0 || videos.length > 0) && (
            <PressableFeedback
              accessibilityRole="switch"
              accessibilityState={{ checked: includeProjectLinksInManual }}
              onPress={() => {
                setIncludeProjectLinksInManual((prev) => !prev);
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
            </PressableFeedback>
          )}
        </View>
      ) : (
        /* Gemini 5-Stage Research Orchestrator */
        <View style={styles.glassCard}>
          <View style={styles.cardHeaderRow}>
            <View style={styles.cardTitleGroup}>
              <Sparkles size={16} color={palette.nebula} strokeWidth={2} />
              <Text style={[styles.cardTitle, styles.faRtl]}>دستیار هوشمند Gemini (۵ مرحله‌ای)</Text>
            </View>
            {geminiRunning ? (
              <PressableFeedback
                accessibilityRole="button"
                accessibilityLabel="توقف دستیار Gemini"
                onPress={handleCancelGeminiResearch}
                style={[styles.liveBtn, styles.liveBtnStop]}
              >
                <X size={14} color={palette.danger} strokeWidth={2.2} />
                <Text style={[styles.liveBtnText, styles.faRtl, { color: palette.danger }]}>
                  توقف
                </Text>
              </PressableFeedback>
            ) : (
              <PressableFeedback
                accessibilityRole="button"
                accessibilityLabel="اجرای تحقیق ۵ مرحله‌ای با Gemini"
                onPress={() => void handleStartGeminiResearch()}
                style={[styles.liveBtn, styles.liveBtnStart]}
              >
                {geminiResult ? (
                  <RefreshCw size={14} color={palette.nebula} strokeWidth={2.1} />
                ) : (
                  <Sparkles size={14} color={palette.nebula} strokeWidth={2.1} />
                )}
                <Text style={[styles.liveBtnText, styles.faRtl, { color: palette.nebula }]}>
                  {geminiResult ? 'اجرای مجدد' : 'تحقیق با Gemini'}
                </Text>
              </PressableFeedback>
            )}
          </View>

          <Text style={[styles.cardSubtext, styles.faRtl]}>
            خبرخوان آفلاین غیرفعال است. Gemini سرچ یوتیوب، رادار، چنل آنالایزر و پایتون اسکات را
            مدیریت کرده، موزیک و کانال‌های ریز را حذف می‌کند و اخبار/مقالات علمی را با Google Search
            تأیید می‌نماید.
          </Text>

          {!geminiConfigured && (
            <View style={styles.extractionBanner}>
              <View style={styles.extractionBannerTextCol}>
                <Text style={[styles.extractionTitle, styles.faRtl]}>
                  کلید Gemini API تنظیم نشده است
                </Text>
                <Text style={[styles.extractionSub, styles.faRtl]}>
                  برای تحقیق هوشمند و تحلیل عمیق «تست AI»، کلید رایگان خود را در تنظیمات ثبت کنید.
                </Text>
              </View>
              <Action
                title="تنظیم کلید"
                tone="nebula"
                onPress={() =>
                  router.navigate({ pathname: '/library', params: { setupGemini: '1' } })
                }
              />
            </View>
          )}

          {/* 4-column summary strip */}
          <View style={styles.engineStrip}>
            <View style={styles.engineCell}>
              <Text style={styles.engineVal}>
                {geminiResult
                  ? geminiResult.counts.youtubeAccepted
                  : built.offlineIntelSummary.searchVideoCount}
              </Text>
              <Text style={[styles.engineKey, styles.faRtl]}>یوتیوب</Text>
            </View>
            <View style={styles.engineDivider} />
            <View style={styles.engineCell}>
              <Text style={styles.engineVal}>
                {geminiResult
                  ? geminiResult.counts.radarAccepted + geminiResult.counts.pythonAccepted
                  : built.offlineIntelSummary.radarVideoCount +
                    built.offlineIntelSummary.pythonRowCount}
              </Text>
              <Text style={[styles.engineKey, styles.faRtl]}>رادار/پایتون</Text>
            </View>
            <View style={styles.engineDivider} />
            <View style={styles.engineCell}>
              <Text style={styles.engineVal}>
                {geminiResult
                  ? geminiResult.counts.channelsAccepted
                  : built.offlineIntelSummary.channelVideoCount}
              </Text>
              <Text style={[styles.engineKey, styles.faRtl]}>کانال‌ها</Text>
            </View>
            <View style={styles.engineDivider} />
            <View style={styles.engineCell}>
              <Text style={styles.engineVal}>
                {geminiResult
                  ? geminiResult.counts.webFindingsCount + geminiResult.counts.groundedSourcesCount
                  : built.audit.verifiedUrlCount}
              </Text>
              <Text style={[styles.engineKey, styles.faRtl]}>منابع علمی</Text>
            </View>
          </View>

          {geminiRunning && geminiProgress && (
            <View style={styles.liveProgressWrap}>
              <View style={styles.liveProgressTop}>
                <ActivityIndicator size="small" color={palette.nebula} />
                <Text style={[styles.liveProgressText, styles.faRtl]}>
                  {geminiProgress.messageFa}
                  {geminiProgress.activeModel ? ` (${geminiProgress.activeModel})` : ''}
                </Text>
                <Text style={styles.liveProgressPct}>{geminiProgress.progressPct}%</Text>
              </View>
              <View style={styles.liveTrack}>
                <View
                  style={[
                    styles.liveFill,
                    { width: `${Math.max(6, Math.min(100, geminiProgress.progressPct))}%` },
                  ]}
                />
              </View>
            </View>
          )}

          {!geminiRunning && geminiResult && (
            <View style={styles.liveSummaryWrap}>
              <View style={styles.liveSummaryRow}>
                <CheckCircle2 size={14} color={palette.live} strokeWidth={2} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Text numberOfLines={1} style={[styles.liveQueryText, styles.enLtr]}>
                    Model: {geminiResult.modelUsed} · Rounds: {geminiResult.roundsCompleted} ·{' '}
                    {geminiResult.grounded ? 'Google Search Grounded' : 'Ungrounded Fallback'}
                  </Text>
                  <Text style={[styles.liveSummaryText, styles.faRtl]}>
                    {displayFaText(
                      geminiResult.counts.youtubeRaw === 0 &&
                        geminiResult.counts.radarRaw === 0 &&
                        geminiResult.counts.channelsRaw === 0 &&
                        geminiResult.warnings.some((w) => w.includes('YouTube Data API'))
                        ? 'حالت فقط Gemini: پرامپت علمی کامل تولید شد. برای بررسی ویدئو/کانال واقعی، کلید YouTube را هم در تنظیمات اضافه کنید.'
                        : `تأییدشده: ${geminiResult.counts.youtubeAccepted} یوتیوب · ${geminiResult.counts.radarAccepted} رادار · ${geminiResult.counts.channelsAccepted} کانال · ${geminiResult.counts.pythonAccepted} پایتون | نویز حذف‌شده: ${geminiResult.counts.rejectedTotal}`,
                    )}
                  </Text>
                </View>
                <PressableFeedback
                  accessibilityRole="button"
                  onPress={() => setGeminiProofExpanded((v) => !v)}
                  style={styles.lenChip}
                >
                  <Text style={[styles.lenText, styles.faRtl]}>
                    {geminiProofExpanded ? 'بستن جزئیات' : 'گزارش ممیزی'}
                  </Text>
                </PressableFeedback>
              </View>

              {geminiResult.groundingWarning && (
                <Text style={[styles.liveWarnText, styles.faRtl]}>
                  {displayFaText(`• ${geminiResult.groundingWarning}`)}
                </Text>
              )}
              {geminiResult.warnings.map((w) => (
                <Text key={w} style={[styles.liveWarnText, styles.faRtl]}>
                  {displayFaText(`• ${w}`)}
                </Text>
              ))}

              {geminiProofExpanded && (
                <View style={styles.auditList}>
                  <Text style={[styles.checkerFindingDetail, styles.enLtr]}>
                    Plan → YT: &quot;{geminiResult.lastPlan.youtubeSearch.query}&quot; · Radar:
                    &quot;
                    {geminiResult.lastPlan.opportunityRadar.query}&quot; · Channels:{' '}
                    {geminiResult.lastPlan.channelAnalyzerTargets.join(', ') || 'none'}
                  </Text>
                  {geminiResult.fallbackHistory.length > 0 && (
                    <Text style={[styles.liveWarnText, styles.enLtr]}>
                      Fallback ({geminiResult.fallbackHistory.length}):{' '}
                      {geminiResult.fallbackHistory
                        .slice(0, 6)
                        .map((e) => `${e.fromModel}→${e.toModel} (${e.reason})`)
                        .join(', ')}
                      {geminiResult.fallbackHistory.length > 6 ? ' …' : ''}
                    </Text>
                  )}
                  {geminiResult.audit.rejectedItems.length > 0 && (
                    <View style={{ gap: 4 }}>
                      <Text style={[styles.checkerFindingTitle, styles.faRtl]}>
                        موارد نامرتبط حذف‌شده توسط Gemini ({geminiResult.audit.rejectedItems.length}
                        ):
                      </Text>
                      {geminiResult.audit.rejectedItems.slice(0, 8).map((item) => (
                        <Text
                          key={`${item.tab}-${item.idOrHandle || item.label}-${item.reason}`}
                          style={[styles.checkerExampleText, styles.faRtl]}
                        >
                          {displayFaText(`[${item.tab}] ${item.label} — ${item.reason}`)}
                        </Text>
                      ))}
                    </View>
                  )}
                  {geminiResult.audit.webFindings.length > 0 && (
                    <View style={{ gap: 4 }}>
                      <Text style={[styles.checkerFindingTitle, styles.faRtl]}>
                        یافته‌های علمی تأییدشده ({geminiResult.audit.webFindings.length}):
                      </Text>
                      {geminiResult.audit.webFindings.slice(0, 6).map((wf) => (
                        <Text
                          key={`${wf.url}-${wf.title}`}
                          style={[styles.checkerFindingDetail, styles.enLtr]}
                        >
                          • {wf.title} ({wf.sourceName}) — {wf.url}
                        </Text>
                      ))}
                    </View>
                  )}
                </View>
              )}
            </View>
          )}

          {!geminiRunning && !!geminiError && <ErrorBanner>{geminiError}</ErrorBanner>}
        </View>
      )}

      {/* Workflow & Output Mode */}
      <View style={styles.glassCard}>
        <View style={styles.group}>
          <View style={styles.groupHead}>
            <Text style={[styles.groupLabel, styles.faRtl]}>۱. روش گرفتن خروجی</Text>
            <Text style={[styles.groupHint, styles.faRtl]}>
              {workflow === 'single'
                ? 'یک‌جا: تیتر + تامنیل + ۲ فایل TTS'
                : workflow === 'phase1'
                  ? 'اول ۳ تیتر و قلاب ۲D بگیر'
                  : '۲ فایل TTS روی تیتر انتخابی'}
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
              const selected = workflow === entry.id;
              return (
                <PressableFeedback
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
                </PressableFeedback>
              );
            })}
          </View>
          {workflow === 'phase2' && (
            <TextInput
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
          )}
        </View>

        <View style={styles.hairlineDivider} />

        <View style={styles.group}>
          <Text style={[styles.groupLabel, styles.faRtl]}>۲. قالب خروجی ویدئو</Text>
          <View style={styles.modeGrid}>
            {PROMPT_MODES.map((entry) => {
              const selected = mode === entry.id;
              return (
                <PressableFeedback
                  key={entry.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => {
                    setMode(entry.id);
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
                </PressableFeedback>
              );
            })}
          </View>
        </View>

        {(mode === 'long' || mode === 'short') && (
          <>
            <View style={styles.hairlineDivider} />
            <View style={styles.group}>
              <Text style={[styles.groupLabel, styles.faRtl]}>مدت هدف ویدئو</Text>
              <View style={styles.segmentTrack}>
                {mode === 'short'
                  ? SHORT_LENGTH_OPTIONS.map((opt) => {
                      const selected = shortLength === opt.id;
                      return (
                        <PressableFeedback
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
                        </PressableFeedback>
                      );
                    })
                  : LONG_LENGTH_OPTIONS.map((opt) => {
                      const selected = longLength === opt.id;
                      return (
                        <PressableFeedback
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
                        </PressableFeedback>
                      );
                    })}
              </View>
            </View>
          </>
        )}
      </View>

      {/* Tone & Audience */}
      <View style={styles.glassCard}>
        <View style={styles.group}>
          <View style={styles.groupHead}>
            <Text style={[styles.groupLabel, styles.faRtl]}>۳. لحن انگلیسی یوتیوب</Text>
            <Text style={[styles.groupHint, styles.faRtl]}>{activeToneMeta.label}</Text>
          </View>
          <View style={styles.toneGrid}>
            {PROMPT_TONES.map((entry) => {
              const selected = tone === entry.id;
              return (
                <PressableFeedback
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
                    numberOfLines={1}
                    style={[styles.toneText, styles.faRtl, selected && styles.toneTextActive]}
                  >
                    {entry.label}
                  </Text>
                </PressableFeedback>
              );
            })}
          </View>
          <Text style={[styles.toneHint, styles.faRtl]}>{activeToneMeta.shortHint}</Text>
        </View>

        <View style={styles.hairlineDivider} />

        <View style={styles.group}>
          <Text style={[styles.groupLabel, styles.faRtl]}>سطح مخاطب و عمق علمی</Text>
          <View style={styles.segmentTrack}>
            {AUDIENCE_DEPTH_OPTIONS.map((opt) => {
              const selected = audienceDepth === opt.id;
              return (
                <PressableFeedback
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
                </PressableFeedback>
              );
            })}
          </View>
        </View>

        <View style={styles.hairlineDivider} />

        <View style={styles.group}>
          <Text style={[styles.groupLabel, styles.faRtl]}>زاویه یا تمرکز دلخواه (اختیاری)</Text>
          <TextInput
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

      {/* Channel Identity (V2.1) & CosyVoice 3 Strategy Card */}
      <View style={styles.glassCard}>
        <View style={styles.cardHeaderRow}>
          <View style={styles.cardTitleGroup}>
            <Compass size={16} color={palette.accent} strokeWidth={2} />
            <Text style={[styles.cardTitle, styles.faRtl]}>هویت کانال (V2.1) و استراتژی صدا</Text>
          </View>
        </View>

        <View style={styles.optionsRow}>
          <PressableFeedback
            accessibilityRole="switch"
            accessibilityState={{ checked: includeChannelIdentity }}
            onPress={() => {
              setIncludeChannelIdentity((prev) => !prev);
              resetFeedback();
            }}
            style={[styles.toggleChip, includeChannelIdentity && styles.toggleChipActive]}
          >
            <Compass
              size={14}
              color={includeChannelIdentity ? palette.live : palette.quiet}
              strokeWidth={2}
            />
            <Text
              style={[
                styles.toggleText,
                styles.faRtl,
                includeChannelIdentity && styles.toggleTextActive,
              ]}
            >
              تزریق هوشمند هویت کانال
            </Text>
          </PressableFeedback>

          <PressableFeedback
            accessibilityRole="switch"
            accessibilityState={{ checked: includeCosyVoicePlan }}
            onPress={() => {
              setIncludeCosyVoicePlan((prev) => !prev);
              resetFeedback();
            }}
            style={[styles.toggleChip, includeCosyVoicePlan && styles.toggleChipActive]}
          >
            <Volume2
              size={14}
              color={includeCosyVoicePlan ? palette.live : palette.quiet}
              strokeWidth={2}
            />
            <Text
              style={[
                styles.toggleText,
                styles.faRtl,
                includeCosyVoicePlan && styles.toggleTextActive,
              ]}
            >
              پروفایل CosyVoice 3 ({built.embeddedCosyVoiceCodes.join('·')})
            </Text>
          </PressableFeedback>
        </View>

        <View style={styles.group}>
          <View style={styles.groupHead}>
            <Text style={[styles.groupLabel, styles.faRtl]}>ستون محتوایی کانال</Text>
            <Text style={[styles.groupHint, styles.faRtl]}>
              {built.resolvedPillar.autoDetected ? 'تشخیص خودکار: ' : ''}
              {built.resolvedPillar.labelFa}
            </Text>
          </View>
          <View style={styles.chipRow}>
            <PressableFeedback
              accessibilityRole="button"
              accessibilityState={{ selected: pillar === 'auto' }}
              onPress={() => {
                setPillar('auto');
                resetFeedback();
              }}
              style={[styles.toneChip, pillar === 'auto' && styles.toneChipActive]}
            >
              <Text
                style={[styles.toneText, styles.faRtl, pillar === 'auto' && styles.toneTextActive]}
              >
                خودکار
              </Text>
            </PressableFeedback>
            {CHANNEL_PILLARS.map((p) => {
              const selected = pillar === p.id;
              return (
                <PressableFeedback
                  key={p.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => {
                    setPillar(p.id);
                    resetFeedback();
                  }}
                  style={[styles.toneChip, selected && styles.toneChipActive]}
                >
                  <Text style={[styles.toneText, styles.faRtl, selected && styles.toneTextActive]}>
                    {p.labelFa}
                  </Text>
                </PressableFeedback>
              );
            })}
          </View>
          {pillar === 'auto' && (
            <Text
              style={[
                styles.toneHint,
                styles.faRtl,
                (built.resolvedPillar.confidence === 'low' || built.resolvedPillar.tied) && {
                  color: palette.amber,
                },
              ]}
            >
              {built.resolvedPillar.tied
                ? 'تشخیص بین دو ستون برابر بود؛ بهتر است ستون اصلی را دستی انتخاب کنی.'
                : built.resolvedPillar.confidence === 'low'
                  ? 'کلیدواژه قطعی برای ستون پیدا نشد (پیش‌فرض: ستون ۱) — اگر موضوع فرق دارد، دستی انتخاب کن.'
                  : `تشخیص ${built.resolvedPillar.confidence === 'high' ? 'مطمئن' : 'متوسط'} بر اساس: ${built.resolvedPillar.matchedTerms.join('، ')}`}
            </Text>
          )}
        </View>

        <View style={styles.hairlineDivider} />

        <View style={styles.group}>
          <View style={styles.groupHead}>
            <Text style={[styles.groupLabel, styles.faRtl]}>حالت روایت (Show How We Know)</Text>
            <Text style={[styles.groupHint, styles.faRtl]}>
              {built.resolvedNarrativeMode.autoDetected ? 'خودکار: ' : ''}
              {built.resolvedNarrativeMode.labelFa}
            </Text>
          </View>
          <View style={styles.segmentTrack}>
            <PressableFeedback
              accessibilityRole="button"
              accessibilityState={{ selected: narrativeMode === 'auto' }}
              onPress={() => {
                setNarrativeMode('auto');
                resetFeedback();
              }}
              style={[styles.segmentOption, narrativeMode === 'auto' && styles.segmentOptionActive]}
            >
              <Text
                numberOfLines={1}
                style={[
                  styles.segmentOptionText,
                  styles.faRtl,
                  narrativeMode === 'auto' && styles.segmentOptionTextActive,
                ]}
              >
                خودکار
              </Text>
            </PressableFeedback>
            {NARRATIVE_MODES.map((nm) => {
              const selected = narrativeMode === nm.id;
              return (
                <PressableFeedback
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
                </PressableFeedback>
              );
            })}
          </View>
        </View>

        <View style={styles.group}>
          <Text style={[styles.groupLabel, styles.faRtl]}>سطح پیچیدگی تولید (۲D)</Text>
          <View style={styles.segmentTrack}>
            {PRODUCTION_LEVELS.map((lv) => {
              const selected = productionLevel === lv.id;
              return (
                <PressableFeedback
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
                </PressableFeedback>
              );
            })}
          </View>
        </View>
      </View>

      {/* Sources, Verification & Voice Card */}
      <View style={styles.glassCard}>
        {!isManualMode && (
          <View style={styles.group}>
            <Text style={[styles.groupLabel, styles.faRtl]}>
              ۴. منابع آفلاین و بررسی کیفیت (۰ مصرف API)
            </Text>
            {hasAnyLocalSource ? (
              <View style={styles.optionsRow}>
                {newsIntelCount > 0 && (
                  <PressableFeedback
                    accessibilityRole="switch"
                    accessibilityState={{ checked: includeOfflineNewsIntel }}
                    onPress={() => {
                      setIncludeOfflineNewsIntel((prev) => !prev);
                      resetFeedback();
                    }}
                    style={[styles.toggleChip, includeOfflineNewsIntel && styles.toggleChipActive]}
                  >
                    <Newspaper
                      size={14}
                      color={includeOfflineNewsIntel ? palette.live : palette.quiet}
                      strokeWidth={2}
                    />
                    <Text
                      style={[
                        styles.toggleText,
                        styles.faRtl,
                        includeOfflineNewsIntel && styles.toggleTextActive,
                      ]}
                    >
                      اخبار + شکاف محتوا ({newsIntelCount})
                    </Text>
                  </PressableFeedback>
                )}
                {radarIntelCount > 0 && (
                  <PressableFeedback
                    accessibilityRole="switch"
                    accessibilityState={{ checked: includeRadarIntel }}
                    onPress={() => {
                      setIncludeRadarIntel((prev) => !prev);
                      resetFeedback();
                    }}
                    style={[styles.toggleChip, includeRadarIntel && styles.toggleChipActive]}
                  >
                    <Activity
                      size={14}
                      color={includeRadarIntel ? palette.live : palette.quiet}
                      strokeWidth={2}
                    />
                    <Text
                      style={[
                        styles.toggleText,
                        styles.faRtl,
                        includeRadarIntel && styles.toggleTextActive,
                      ]}
                    >
                      رادار + پایتون + سرچ ({radarIntelCount})
                    </Text>
                  </PressableFeedback>
                )}
                {channelIntelCount > 0 && (
                  <PressableFeedback
                    accessibilityRole="switch"
                    accessibilityState={{ checked: includeChannelIntel }}
                    onPress={() => {
                      setIncludeChannelIntel((prev) => !prev);
                      resetFeedback();
                    }}
                    style={[styles.toggleChip, includeChannelIntel && styles.toggleChipActive]}
                  >
                    <BarChart3
                      size={14}
                      color={includeChannelIntel ? palette.live : palette.quiet}
                      strokeWidth={2}
                    />
                    <Text
                      style={[
                        styles.toggleText,
                        styles.faRtl,
                        includeChannelIntel && styles.toggleTextActive,
                      ]}
                    >
                      تحلیل کانال ({channelIntelCount})
                    </Text>
                  </PressableFeedback>
                )}
              </View>
            ) : (
              <Text style={[styles.toneHint, styles.faRtl]}>
                هنوز کش آفلاین خبری یا رادار/تحلیل کانالی در حافظه نیست؛ دکمه تحقیق خودکار بالا را
                بزنی یا تب‌های خبر، سرچ یا رادار را باز کنی خودکار اضافه می‌شوند.
              </Text>
            )}
            {brainSynthesis.activeEngines.length > 0 && (
              <Text style={[styles.brainSummaryText, styles.faRtl]}>
                {displayFaText(
                  `جمع‌بندی مغز برنامه (${brainSynthesis.activeEngines.length} موتور مرتبط): ${brainVerdictFa}` +
                    (brainSynthesis.provenHookWords.length > 0
                      ? ` · الگوهای برنده: ${brainSynthesis.provenHookWords.slice(0, 4).join('، ')}`
                      : ''),
                )}
              </Text>
            )}
            {(hasAnyLocalSource || excludedAutoStoryIds.length > 0) && (
              <View style={styles.voiceBox}>
                <PressableFeedback
                  accessibilityRole="button"
                  accessibilityState={{ expanded: intelAuditExpanded }}
                  onPress={() => setIntelAuditExpanded((prev) => !prev)}
                  style={styles.voiceHeader}
                >
                  <View style={styles.voiceTitleRow}>
                    <Activity size={14} color={palette.accent} strokeWidth={2} />
                    <Text style={[styles.voiceTitle, styles.faRtl]}>
                      شفافیت و کنترل دقیق داده‌های خودکار
                      {excludedAutoStoryIds.length > 0
                        ? ` (${excludedAutoStoryIds.length} حذف‌شده)`
                        : ''}
                    </Text>
                  </View>
                  {intelAuditExpanded ? (
                    <ChevronUp size={15} color={palette.secondary} strokeWidth={2} />
                  ) : (
                    <ChevronDown size={15} color={palette.secondary} strokeWidth={2} />
                  )}
                </PressableFeedback>
                {intelAuditExpanded && (
                  <View style={styles.voiceFields}>
                    {offlineIntel.matchedSpaceStories.map((m) => (
                      <View key={m.story.id} style={styles.cosyRow}>
                        <View style={styles.cosyMeta}>
                          <Text numberOfLines={2} style={[styles.cosyTitle, styles.enLtr]}>
                            {m.story.title}
                          </Text>
                          <Text style={[styles.cosySub, styles.faRtl]}>
                            {`${m.matchedFromLive ? 'جست‌وجوی زنده' : 'آرشیو خبری'} · ${m.story.source} · کلید: ${m.matchedTerms.slice(0, 3).join('، ')}`}
                          </Text>
                        </View>
                        <PressableFeedback
                          accessibilityRole="button"
                          onPress={() => excludeAutoStory(m.story.id)}
                          style={styles.lenChip}
                        >
                          <Text style={[styles.lenText, styles.faRtl]}>حذف</Text>
                        </PressableFeedback>
                      </View>
                    ))}
                    {offlineIntel.radarIntel && (
                      <Text
                        style={[
                          styles.toneHint,
                          styles.faRtl,
                          !offlineIntel.radarIntel.topicMatchesProject && { color: palette.amber },
                        ]}
                      >
                        {offlineIntel.radarIntel.topicMatchesProject
                          ? `✓ رادار («${offlineIntel.radarIntel.query}»): مرتبط و وارد پرامپت شد (${offlineIntel.radarIntel.analyzedVideos} ویدئو).`
                          : `⊘ رادار («${offlineIntel.radarIntel.query}»): نامرتبط با پروژه بود و خودکار فیلتر شد.`}
                      </Text>
                    )}
                    {offlineIntel.pythonScoutIntel && (
                      <Text
                        style={[
                          styles.toneHint,
                          styles.faRtl,
                          !offlineIntel.pythonScoutIntel.topicMatchesProject && {
                            color: palette.amber,
                          },
                        ]}
                      >
                        {offlineIntel.pythonScoutIntel.topicMatchesProject
                          ? `✓ پایتون اسکواد («${offlineIntel.pythonScoutIntel.topic}»): مرتبط (${offlineIntel.pythonScoutIntel.rowCount} سطر).`
                          : `⊘ پایتون اسکواد («${offlineIntel.pythonScoutIntel.topic}»): نامرتبط بود و فیلتر شد.`}
                      </Text>
                    )}
                    {offlineIntel.channelIntel && (
                      <Text
                        style={[
                          styles.toneHint,
                          styles.faRtl,
                          !offlineIntel.channelIntel.topicMatchesProject && {
                            color: palette.amber,
                          },
                        ]}
                      >
                        {offlineIntel.channelIntel.topicMatchesProject
                          ? `✓ تحلیل کانال (${offlineIntel.channelIntel.channelTitle}): مرتبط (${offlineIntel.channelIntel.videoCount} ویدئو).`
                          : `⊘ تحلیل کانال (${offlineIntel.channelIntel.channelTitle}): نامرتبط بود و فیلتر شد.`}
                      </Text>
                    )}
                    {offlineIntel.searchIntel && (
                      <Text
                        style={[
                          styles.toneHint,
                          styles.faRtl,
                          !offlineIntel.searchIntel.topicMatchesProject && { color: palette.amber },
                        ]}
                      >
                        {offlineIntel.searchIntel.topicMatchesProject
                          ? `✓ سرچ یوتیوب («${offlineIntel.searchIntel.query}»): مرتبط (${offlineIntel.searchIntel.totalItems} نتیجه).`
                          : `⊘ سرچ یوتیوب («${offlineIntel.searchIntel.query}»): نامرتبط بود و فیلتر شد.`}
                      </Text>
                    )}
                    {excludedAutoStoryIds.length > 0 && (
                      <PressableFeedback
                        accessibilityRole="button"
                        onPress={resetExcludedAutoStories}
                        style={styles.lenChip}
                      >
                        <Text style={[styles.lenText, styles.faRtl]}>
                          بازگردانی {excludedAutoStoryIds.length} مورد حذف‌شده
                        </Text>
                      </PressableFeedback>
                    )}
                  </View>
                )}
              </View>
            )}
          </View>
        )}

        <View style={styles.optionsRow}>
          <PressableFeedback
            accessibilityRole="switch"
            accessibilityState={{ checked: requireWebVerification }}
            onPress={() => {
              setRequireWebVerification((prev) => !prev);
              resetFeedback();
            }}
            style={[styles.toggleChip, requireWebVerification && styles.toggleChipActive]}
          >
            <Globe
              size={14}
              color={requireWebVerification ? palette.live : palette.quiet}
              strokeWidth={2}
            />
            <Text
              style={[
                styles.toggleText,
                styles.faRtl,
                requireWebVerification && styles.toggleTextActive,
              ]}
            >
              جست‌وجوی وب + تحقیق مستقل و فکت‌چک
            </Text>
          </PressableFeedback>

          <PressableFeedback
            accessibilityRole="button"
            accessibilityState={{ selected: persianStyle === 'natural' }}
            onPress={() => {
              setPersianStyle((prev) => (prev === 'natural' ? 'faithful' : 'natural'));
              resetFeedback();
            }}
            style={styles.langBadge}
          >
            <Languages size={14} color={palette.accent} strokeWidth={2} />
            <Text style={[styles.langBadgeText, styles.faRtl]}>
              {persianStyle === 'natural' ? 'سبک فارسی: گوش‌پسند' : 'سبک فارسی: ترجمه وفادار'}
            </Text>
          </PressableFeedback>
        </View>

        <View style={styles.hairlineDivider} />

        {/* Creator Voice Card */}
        <View style={styles.voiceBox}>
          <PressableFeedback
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
              <Text style={[styles.voiceTitle, styles.faRtl]}>
                کارت صدای کانال (متنی و آماده صداگذاری AI)
                {hasVoiceCardContent(voiceCard) ? ' · فعال' : ''}
              </Text>
            </View>
            {voiceExpanded ? (
              <ChevronUp size={16} color={palette.secondary} strokeWidth={2} />
            ) : (
              <ChevronDown size={16} color={palette.secondary} strokeWidth={2} />
            )}
          </PressableFeedback>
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
                    <PressableFeedback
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
                    </PressableFeedback>
                  );
                })}
              </View>
              <TextInput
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
              <TextInput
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
              <TextInput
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
                  <PressableFeedback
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
                  </PressableFeedback>
                )}
                <PressableFeedback
                  accessibilityRole="button"
                  onPress={() => {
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
                </PressableFeedback>
              </View>
            </View>
          )}
        </View>

        <View style={styles.hairlineDivider} />

        {/* Collapsible CosyVoice 3 v4.0 Quick-Copy Instructions & Section 9 Fixes */}
        <View style={styles.voiceBox}>
          <PressableFeedback
            accessibilityRole="button"
            accessibilityState={{ expanded: cosyExpanded }}
            onPress={() => setCosyExpanded((prev) => !prev)}
            style={styles.voiceHeader}
          >
            <View style={styles.voiceTitleRow}>
              <Volume2 size={15} color={palette.nebula} strokeWidth={2} />
              <Text style={[styles.voiceTitle, styles.faRtl]}>
                دستورهای آماده CosyVoice 3 (نسخه ۴) · {built.embeddedCosyVoiceCodes.join('، ')}
              </Text>
            </View>
            {cosyExpanded ? (
              <ChevronUp size={16} color={palette.secondary} strokeWidth={2} />
            ) : (
              <ChevronDown size={16} color={palette.secondary} strokeWidth={2} />
            )}
          </PressableFeedback>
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
              <View style={styles.chipRow}>
                <PressableFeedback
                  accessibilityRole="button"
                  onPress={() => void handleDownloadTxt('identity')}
                  style={styles.lenChip}
                >
                  <Text style={[styles.lenText, styles.faRtl]}>دانلود مرجع هویت V2.1</Text>
                </PressableFeedback>
                <PressableFeedback
                  accessibilityRole="button"
                  onPress={() => void handleDownloadTxt('cosyvoice')}
                  style={styles.lenChip}
                >
                  <Text style={[styles.lenText, styles.faRtl]}>دانلود راهنمای صدای v4</Text>
                </PressableFeedback>
              </View>
              {(showAllCosy
                ? COSYVOICE_INSTRUCTIONS
                : COSYVOICE_INSTRUCTIONS.filter((i) =>
                    built.embeddedCosyVoiceCodes.includes(i.code),
                  )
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
                    <PressableFeedback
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
                    </PressableFeedback>
                  </View>
                );
              })}
              <PressableFeedback
                accessibilityRole="button"
                onPress={() => setShowAllCosy((prev) => !prev)}
                style={styles.lenChip}
              >
                <Text style={[styles.lenText, styles.faRtl]}>
                  {showAllCosy ? 'فقط کدهای پیشنهادی همین پرامپت' : 'نمایش همه ۱۷ کد (A تا Q)'}
                </Text>
              </PressableFeedback>
              <Text style={[styles.groupLabel, styles.faRtl]}>
                اصلاح یک‌خطی بخش ۹ (فقط اگر ایراد صوتی شنیدی):
              </Text>
              <View style={styles.chipRow}>
                {COSYVOICE_FIX_SNIPPETS.map((fix) => {
                  const isCopied = copiedCosyId === `fix-${fix.id}`;
                  return (
                    <PressableFeedback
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
                    </PressableFeedback>
                  );
                })}
              </View>
            </View>
          )}
        </View>
      </View>
    </View>
  );

  const renderWorkspacePane = () => (
    <View style={[styles.workspaceWrap, isWideDesktop && styles.workspaceWrapDesktop]}>
      {built.isEmpty && (
        <View style={styles.noticeBox}>
          <AlertCircle size={15} color={palette.amber} strokeWidth={2} />
          <Text style={[styles.noticeText, styles.faRtl]}>
            هنوز خبر یا ویدئویی به این پروژه متصل نیست؛ پرامپت از عنوان پروژه نقشه پژوهش و زاویه
            وایرال اولیه می‌سازد.
          </Text>
        </View>
      )}

      {built.isLarge && (
        <View style={styles.noticeBox}>
          <AlertCircle size={15} color={palette.amber} strokeWidth={2} />
          <Text style={[styles.noticeText, styles.faRtl]}>
            این پرامپت پرحجم است ({built.charCount.toLocaleString()} کاراکتر). برای نتیجه دقیق‌تر آن
            را به مدلی با حافظه بلند بدهید.
          </Text>
        </View>
      )}

      {!!copyError && <ErrorBanner>{copyError}</ErrorBanner>}

      <View style={[styles.previewCard, isWideDesktop && styles.previewCardDesktop]}>
        <View style={styles.previewHead}>
          <View style={styles.previewTabs}>
            <PressableFeedback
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
            </PressableFeedback>
            <PressableFeedback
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
            </PressableFeedback>
            <PressableFeedback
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
            </PressableFeedback>
          </View>

          <View style={styles.previewMetaActions}>
            {previewTab !== 'check' ? (
              <>
                {geminiResult && !isManualMode && (
                  <View style={styles.checkerActionsRow}>
                    <PressableFeedback
                      accessibilityRole="button"
                      onPress={() =>
                        setOutputSourceByProject((prev) => ({ ...prev, [project.id]: 'gemini' }))
                      }
                      style={[
                        styles.lenChip,
                        activeOutputSource === 'gemini' && styles.lenChipActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.lenText,
                          styles.faRtl,
                          activeOutputSource === 'gemini' && styles.lenTextActive,
                        ]}
                      >
                        خروجی Gemini
                      </Text>
                    </PressableFeedback>
                    <PressableFeedback
                      accessibilityRole="button"
                      onPress={() =>
                        setOutputSourceByProject((prev) => ({ ...prev, [project.id]: 'offline' }))
                      }
                      style={[
                        styles.lenChip,
                        activeOutputSource === 'offline' && styles.lenChipActive,
                      ]}
                    >
                      <Text
                        style={[
                          styles.lenText,
                          styles.faRtl,
                          activeOutputSource === 'offline' && styles.lenTextActive,
                        ]}
                      >
                        نسخه آفلاین
                      </Text>
                    </PressableFeedback>
                  </View>
                )}
                <Text style={styles.previewCount}>
                  {activePreviewWords.toLocaleString()}w · {activePreviewChars.toLocaleString()}c
                </Text>
              </>
            ) : (
              <Text style={[styles.previewCount, styles.faRtl]}>
                بررسی آفلاین + تحلیل عمیق Gemini
              </Text>
            )}
            {isWideDesktop && (
              <View style={styles.desktopActionRow}>
                {renderPrimaryOutputButton()}
                {previewTab !== 'check' && (
                  <IconAction
                    label="دانلود فایل .txt"
                    onPress={() =>
                      void handleDownloadTxt(previewTab === 'persian' ? 'persian' : 'prompt')
                    }
                    icon={<Download size={15} color={palette.secondary} strokeWidth={1.9} />}
                  />
                )}
                {Platform.OS !== 'web' && previewTab !== 'check' && (
                  <IconAction
                    label="اشتراک‌گذاری پرامپت"
                    onPress={() => void handleShare()}
                    icon={<Share2 size={15} color={palette.secondary} strokeWidth={1.9} />}
                  />
                )}
              </View>
            )}
          </View>
        </View>

        {previewTab === 'check' ? (
          <ScrollView
            style={isWideDesktop ? styles.desktopOutputScroll : undefined}
            contentContainerStyle={styles.checkerBody}
            keyboardShouldPersistTaps="handled"
          >
            <Text style={[styles.toneHint, styles.faRtl]}>
              محتوای فایل clean_tts_script.txt یا cosyvoice_production_script.txt (یا کل پاسخ AI) را
              اینجا بچسبان؛ متن خالص گوینده بررسی می‌شود و پرامپت اصلاح{' '}
              {includeCosyVoicePlan
                ? 'دوباره هر دو فایل قابل دانلود (اسکریپت خالص + CosyVoice تایم‌استمپ‌شده) را بدون پرکردن چت می‌خواهد'
                : 'فایل قابل دانلود اسکریپت خالص را بدون پرکردن چت می‌خواهد'}
              :
            </Text>
            {scriptCheckInput.trim().length > 0 && (
              <View style={styles.checkerActionsRow}>
                <PressableFeedback
                  accessibilityRole="button"
                  onPress={() => {
                    setScriptCheckInput('');
                    setUseRawAuditInput(false);
                    resetFeedback();
                  }}
                  style={styles.lenChip}
                >
                  <Text style={[styles.lenText, styles.faRtl]}>پاک کردن متن</Text>
                </PressableFeedback>
                <PressableFeedback
                  accessibilityRole="button"
                  onPress={() => void handlePasteScriptFromClipboard()}
                  style={styles.lenChip}
                >
                  <Text style={[styles.lenText, styles.faRtl]}>جایگزینی از کلیپ‌بورد</Text>
                </PressableFeedback>
                <PressableFeedback
                  accessibilityRole="button"
                  isDisabled={geminiScriptBusy}
                  onPress={() => void handleRunGeminiScriptAudit()}
                  style={[styles.lenChip, styles.lenChipActive]}
                >
                  <Text style={[styles.lenText, styles.faRtl, styles.lenTextActive]}>
                    {geminiScriptBusy ? 'در حال تحلیل Gemini…' : 'تحلیل عمیق با Gemini'}
                  </Text>
                </PressableFeedback>
                {scriptAudit?.extraction.extracted && (
                  <>
                    <PressableFeedback
                      accessibilityRole="button"
                      onPress={() => void handleCopyText('clean')}
                      style={[styles.lenChip, copiedTarget === 'clean' && styles.lenChipActive]}
                    >
                      <Text
                        style={[
                          styles.lenText,
                          styles.faRtl,
                          copiedTarget === 'clean' && styles.lenTextActive,
                        ]}
                      >
                        {copiedTarget === 'clean' ? 'متن خالص کپی شد' : 'کپی متن خالص TTS'}
                      </Text>
                    </PressableFeedback>
                    <PressableFeedback
                      accessibilityRole="button"
                      onPress={() => void handleDownloadTxt('clean')}
                      style={styles.lenChip}
                    >
                      <Text style={[styles.lenText, styles.faRtl]}>
                        {cosyTimedExtraction?.extracted ? 'دانلود Clean .txt' : 'دانلود .txt'}
                      </Text>
                    </PressableFeedback>
                  </>
                )}
                {cosyTimedExtraction?.extracted && (
                  <>
                    <PressableFeedback
                      accessibilityRole="button"
                      onPress={() => void handleCopyText('cosyTimed')}
                      style={[styles.lenChip, copiedTarget === 'cosyTimed' && styles.lenChipActive]}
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
                    </PressableFeedback>
                    <PressableFeedback
                      accessibilityRole="button"
                      onPress={() => void handleDownloadTxt('cosyTimed')}
                      style={styles.lenChip}
                    >
                      <Text style={[styles.lenText, styles.faRtl]}>دانلود CosyVoice .txt</Text>
                    </PressableFeedback>
                  </>
                )}
              </View>
            )}
            <TextInput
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
            {!!geminiScriptError && <ErrorBanner>{geminiScriptError}</ErrorBanner>}
            {activeGeminiScriptAudit && (
              <View style={styles.checkerResults}>
                <View style={styles.extractionBanner}>
                  <View style={styles.extractionBannerTextCol}>
                    <Text style={[styles.extractionTitle, styles.faRtl]}>
                      {displayFaText(
                        `تحلیل هوشمند Gemini (${activeGeminiScriptAudit.modelUsed}) — امتیاز ${activeGeminiScriptAudit.overallScore}/100`,
                      )}
                    </Text>
                    <Text style={[styles.checkerMetricsText, styles.faRtl]}>
                      {displayFaText(
                        `انسانی: ${activeGeminiScriptAudit.humanScore} · ریتم: ${activeGeminiScriptAudit.rhythmScore} · صداقت علمی: ${activeGeminiScriptAudit.epistemicScore} · CosyVoice: ${activeGeminiScriptAudit.ttsScore}`,
                      )}
                    </Text>
                    <Text style={[styles.extractionSub, styles.faRtl]}>
                      {displayFaText(activeGeminiScriptAudit.verdictLabelFa)}
                    </Text>
                    <Text style={[styles.checkerFindingDetail, styles.faRtl]}>
                      {displayFaText(activeGeminiScriptAudit.summaryFa)}
                    </Text>
                  </View>
                </View>
                {activeGeminiScriptAudit.issues.map((issue) => (
                  <View
                    key={`${issue.category}-${issue.severity}-${issue.titleFa}-${issue.example ?? ''}`}
                    style={styles.checkerFinding}
                  >
                    <View style={styles.auditRow}>
                      {issue.severity === 'critical' ? (
                        <AlertCircle size={14} color={palette.danger} strokeWidth={2} />
                      ) : issue.severity === 'warning' ? (
                        <AlertTriangle size={14} color={palette.amber} strokeWidth={2} />
                      ) : (
                        <CheckCircle2 size={14} color={palette.accent} strokeWidth={2} />
                      )}
                      <Text style={[styles.checkerFindingTitle, styles.faRtl]}>
                        {displayFaText(issue.titleFa)}
                      </Text>
                    </View>
                    <Text style={[styles.checkerFindingDetail, styles.faRtl]}>
                      {displayFaText(issue.detailFa)}
                    </Text>
                    {issue.example ? (
                      <Text style={[styles.checkerExampleText, styles.enLtr]}>{issue.example}</Text>
                    ) : null}
                  </View>
                ))}
                {!!activeGeminiScriptAudit.fixPromptEn && (
                  <Action
                    title={
                      copiedTarget === 'fix'
                        ? 'پرامپت اصلاح Gemini کپی شد'
                        : 'کپی پرامپت اصلاح جراحی Gemini'
                    }
                    tone={copiedTarget === 'fix' ? 'live' : 'nebula'}
                    onPress={() => void handleCopyText('fix')}
                  />
                )}
              </View>
            )}
            {scriptAudit && (
              <View style={styles.checkerResults}>
                {cosyTimedExtraction?.extracted && (
                  <View style={styles.extractionBanner}>
                    <View style={styles.extractionBannerTextCol}>
                      <Text style={[styles.extractionTitle, styles.faRtl]}>
                        {`فایل تولید CosyVoice 3 جدا شد${cosyTimedExtraction.sectionCount > 0 ? ` (${cosyTimedExtraction.sectionCount} بخش تایم‌استمپ‌شده)` : ''}`}
                      </Text>
                      <Text style={[styles.extractionSub, styles.faRtl]}>
                        آماده کپی یا دانلود جداگانه برای قرار دادن کنار WebUI بدون پریدن بین بخش‌ها.
                      </Text>
                    </View>
                  </View>
                )}
                {(scriptAudit.extraction.extracted || useRawAuditInput) && (
                  <View style={styles.extractionBanner}>
                    <View style={styles.extractionBannerTextCol}>
                      <Text style={[styles.extractionTitle, styles.faRtl]}>
                        {useRawAuditInput
                          ? 'در حال بررسی متن خام (بدون جداسازی خودکار)'
                          : `فقط متن خالص سناریو جدا و بررسی شد (${scriptAudit.extraction.strippedChars.toLocaleString()} کاراکتر اضافه حذف شد)`}
                      </Text>
                      {!useRawAuditInput && scriptAudit.extraction.strippedReasonsFa.length > 0 && (
                        <Text style={[styles.extractionSub, styles.faRtl]}>
                          {scriptAudit.extraction.strippedReasonsFa.join(' · ')}
                        </Text>
                      )}
                    </View>
                    <PressableFeedback
                      accessibilityRole="button"
                      onPress={() => setUseRawAuditInput((prev) => !prev)}
                      style={styles.lenChip}
                    >
                      <Text style={[styles.lenText, styles.faRtl]}>
                        {useRawAuditInput ? 'جداسازی خودکار' : 'بررسی خام'}
                      </Text>
                    </PressableFeedback>
                  </View>
                )}
                <View
                  style={[
                    styles.checkerScoreCard,
                    {
                      borderColor:
                        scriptAudit.verdict === 'pass'
                          ? palette.liveBorder
                          : scriptAudit.verdict === 'tweak'
                            ? palette.amberBorder
                            : palette.dangerBorder,
                      backgroundColor:
                        scriptAudit.verdict === 'pass'
                          ? palette.liveSoft
                          : scriptAudit.verdict === 'tweak'
                            ? palette.amberSoft
                            : palette.dangerSoft,
                    },
                  ]}
                >
                  <View style={styles.checkerScoreTop}>
                    <Text
                      style={[
                        styles.auditScore,
                        {
                          color:
                            scriptAudit.verdict === 'pass'
                              ? palette.live
                              : scriptAudit.verdict === 'tweak'
                                ? palette.amber
                                : palette.danger,
                        },
                      ]}
                    >
                      امتیاز کل: {scriptAudit.overallScore}/100
                    </Text>
                    <Text style={[styles.checkerMetricsText, styles.faRtl]}>
                      انسانی: {scriptAudit.humanScore} · ریتم: {scriptAudit.rhythmScore} · ساختار:{' '}
                      {scriptAudit.structureScore} · صداقت علمی: {scriptAudit.epistemicScore} ·
                      CosyVoice: {scriptAudit.ttsScore}
                    </Text>
                  </View>
                  <Text style={[styles.checkerVerdictText, styles.faRtl]}>
                    {scriptAudit.verdictLabelFa} ({scriptAudit.wordCount} کلمه · میانگین{' '}
                    {scriptAudit.avgWordsPerSentence} کلمه/جمله · تنوع ریتم{' '}
                    {scriptAudit.burstinessStdDev} · مخفف گفتاری {scriptAudit.contractionCount}×)
                  </Text>
                </View>

                {scriptAudit.findings.map((finding) => (
                  <View key={finding.id} style={styles.checkerFinding}>
                    <View style={styles.auditRow}>
                      {finding.severity === 'critical' ? (
                        <AlertCircle size={14} color={palette.danger} strokeWidth={2} />
                      ) : finding.severity === 'warning' ? (
                        <AlertTriangle size={14} color={palette.amber} strokeWidth={2} />
                      ) : (
                        <CheckCircle2 size={14} color={palette.accent} strokeWidth={2} />
                      )}
                      <Text style={[styles.checkerFindingTitle, styles.faRtl]}>
                        {finding.titleFa}
                      </Text>
                    </View>
                    <Text style={[styles.checkerFindingDetail, styles.faRtl]}>
                      {finding.detailFa}
                    </Text>
                    {finding.examples.length > 0 && (
                      <Text style={[styles.checkerExampleText, styles.enLtr]}>
                        {finding.examples.join('  ·  ')}
                      </Text>
                    )}
                  </View>
                ))}
              </View>
            )}
          </ScrollView>
        ) : (
          <ScrollView
            style={isWideDesktop ? styles.desktopOutputScroll : styles.mobileOutputScroll}
            contentContainerStyle={styles.previewContent}
          >
            <Text
              selectable
              style={[styles.previewText, previewTab === 'persian' ? styles.faRtl : styles.enLtr]}
            >
              {previewTab === 'persian' ? displayFaText(activePreviewText) : activePreviewText}
            </Text>
          </ScrollView>
        )}
      </View>
    </View>
  );

  const renderTopChrome = () => (
    <View style={[styles.topHeaderBlock, isWideDesktop && styles.studioFrameWide]}>
      <View style={styles.topBar}>
        <PressableFeedback
          accessibilityRole="button"
          accessibilityLabel="بازگشت به پروژه‌ها"
          onPress={handleBackNavigation}
          style={styles.backPill}
        >
          <BackIcon size={15} color={palette.text} strokeWidth={2} />
          <Text numberOfLines={1} style={[styles.backPillText, styles.faRtl]}>
            پروژه‌ها
          </Text>
        </PressableFeedback>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
          <GeminiApiStatusPill
            compact
            configured={geminiConfigured}
            status={geminiStatus}
            accessibilityLabel="Configure Gemini API key in Settings"
            onPress={() => router.navigate({ pathname: '/library', params: { setupGemini: '1' } })}
          />
          {/* Single unified interactive Readiness pill — toggles checklist drawer */}
          <PressableFeedback
            accessibilityRole="button"
            accessibilityState={{ expanded: auditExpanded }}
            accessibilityLabel="بررسی چک‌لیست آمادگی داده‌های پروژه"
            onPress={() => setAuditExpanded((prev) => !prev)}
            style={[styles.readinessPill, { borderColor: auditToneColor }]}
          >
            <ShieldCheck size={14} color={auditToneColor} strokeWidth={2} />
            {isManualMode ? (
              <Text
                numberOfLines={1}
                style={[styles.readinessLabel, styles.faRtl, { color: auditToneColor }]}
              >
                موضوع دستی · آماده پرامپت
              </Text>
            ) : (
              <>
                <Text numberOfLines={1} style={[styles.readinessScore, { color: auditToneColor }]}>
                  {built.audit.readinessScore}/100
                </Text>
                <Text
                  numberOfLines={1}
                  style={[styles.readinessLabel, styles.faRtl, { color: auditToneColor }]}
                >
                  {built.audit.readinessLevel === 'strong'
                    ? 'آماده تولید'
                    : built.audit.readinessLevel === 'moderate'
                      ? 'آمادگی متوسط'
                      : 'نیاز به داده'}
                </Text>
              </>
            )}
            {auditExpanded ? (
              <ChevronUp size={14} color={auditToneColor} strokeWidth={2} />
            ) : (
              <ChevronDown size={14} color={auditToneColor} strokeWidth={2} />
            )}
          </PressableFeedback>
        </View>
      </View>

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
        <View style={styles.heroTitleRow}>
          <View style={styles.iconBadge}>
            <Sparkles size={18} color={palette.accent} strokeWidth={2} />
          </View>
          <View style={styles.heroTitleTextCol}>
            <Text accessibilityRole="header" style={[styles.pageTitle, styles.faRtl]}>
              استودیو پرامپت وایرال یوتیوب
            </Text>
            <Text
              numberOfLines={1}
              style={[styles.projectHeading, titleIsFa ? styles.faRtl : styles.enTitleAnchored]}
            >
              {titleIsFa ? displayFaText(project.name) : project.name}
            </Text>
          </View>
        </View>
        {!!briefText && (
          <Text
            numberOfLines={2}
            style={[styles.projectBrief, briefIsFa ? styles.faRtl : styles.enTitleAnchored]}
          >
            {briefIsFa ? displayFaText(briefText) : briefText}
          </Text>
        )}
        <Text style={[styles.metaSummaryLine, styles.faRtl]}>{summaryBits.join(' · ')}</Text>
      </View>

      {projects.length > 1 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.projectSwitcherRow}
        >
          {projects.map((candidate) => {
            const selected = candidate.id === project.id;
            const candidateFa = hasPersianScript(candidate.name);
            return (
              <PressableFeedback
                key={candidate.id}
                accessibilityRole="button"
                accessibilityState={{ selected }}
                onPress={() => {
                  if (!selected) {
                    resetFeedback();
                    onSelectProject(candidate.id);
                  }
                }}
                style={[styles.projectChip, selected && styles.projectChipActive]}
              >
                <Text
                  numberOfLines={1}
                  style={[
                    styles.projectChipText,
                    candidateFa && styles.faRtl,
                    selected && styles.projectChipTextActive,
                  ]}
                >
                  {candidateFa ? displayFaText(candidate.name) : candidate.name}
                </Text>
              </PressableFeedback>
            );
          })}
        </ScrollView>
      )}

      {!isWideDesktop && (
        <View style={styles.mobileSegmentBar}>
          <PressableFeedback
            accessibilityRole="tab"
            accessibilityState={{ selected: mobileTab === 'config' }}
            onPress={() => switchToMobileTab('config')}
            style={[
              styles.mobileSegmentBtn,
              mobileTab === 'config' && styles.mobileSegmentBtnActive,
            ]}
          >
            <SlidersHorizontal
              size={14}
              color={mobileTab === 'config' ? palette.accent : palette.quiet}
              strokeWidth={2}
            />
            <Text
              numberOfLines={1}
              style={[
                styles.mobileSegmentLabel,
                styles.faRtl,
                mobileTab === 'config' && styles.mobileSegmentLabelActive,
              ]}
            >
              تنظیمات و تحقیق
            </Text>
          </PressableFeedback>
          <PressableFeedback
            accessibilityRole="tab"
            accessibilityState={{ selected: mobileTab === 'workspace' }}
            onPress={() => switchToMobileTab('workspace')}
            style={[
              styles.mobileSegmentBtn,
              mobileTab === 'workspace' && styles.mobileSegmentBtnActive,
            ]}
          >
            <FileText
              size={14}
              color={mobileTab === 'workspace' ? palette.accent : palette.quiet}
              strokeWidth={2}
            />
            <Text
              numberOfLines={1}
              style={[
                styles.mobileSegmentLabel,
                styles.faRtl,
                mobileTab === 'workspace' && styles.mobileSegmentLabelActive,
              ]}
            >
              پرامپت و تست AI
            </Text>
          </PressableFeedback>
        </View>
      )}
    </View>
  );

  if (isWideDesktop) {
    return (
      <View style={styles.screenRoot}>
        <View style={styles.desktopContainer}>
          {renderTopChrome()}
          <View
            style={[styles.desktopSplit, styles.studioFrameWide, { height: desktopColumnsHeight }]}
          >
            <ScrollView
              style={styles.desktopControlsScroll}
              contentContainerStyle={styles.desktopControlsContent}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              {renderControlsSections()}
            </ScrollView>
            <View style={styles.desktopWorkspaceColumn}>{renderWorkspacePane()}</View>
          </View>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.screenRoot}>
      <ScrollView
        ref={mobileScrollRef}
        style={styles.mobileScroll}
        contentContainerStyle={[
          styles.mobileScrollContent,
          { paddingBottom: Math.max(insets.bottom, 12) + 82 },
        ]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {renderTopChrome()}
        {mobileTab === 'config' ? renderControlsSections() : renderWorkspacePane()}
      </ScrollView>

      {/* Single clean sticky bar with ONE contextual primary CTA (plus Share icon on native) */}
      <View style={[styles.mobileStickyBar, { paddingBottom: Math.max(insets.bottom, 10) }]}>
        {mobileTab === 'config' ? (
          <Action
            title={resolveWorkflowCopyLabel(workflow, copiedTarget === 'main')}
            primary={copiedTarget !== 'main'}
            tone={copiedTarget === 'main' ? 'live' : 'default'}
            onPress={() => void handleCopyText('main')}
            icon={
              copiedTarget === 'main' ? (
                <Check size={14} color={palette.live} strokeWidth={2.2} />
              ) : (
                <Copy size={14} color={palette.black} strokeWidth={2} />
              )
            }
          />
        ) : (
          <>
            {renderPrimaryOutputButton()}
            {previewTab !== 'check' && (
              <IconAction
                label="دانلود فایل .txt"
                onPress={() =>
                  void handleDownloadTxt(previewTab === 'persian' ? 'persian' : 'prompt')
                }
                icon={<Download size={15} color={palette.secondary} strokeWidth={1.9} />}
              />
            )}
            {Platform.OS !== 'web' && previewTab !== 'check' && (
              <IconAction
                label="اشتراک‌گذاری پرامپت"
                onPress={() => void handleShare()}
                icon={<Share2 size={15} color={palette.secondary} strokeWidth={1.9} />}
              />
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

  return StyleSheet.create({
    screenRoot: {
      flex: 1,
      backgroundColor: 'transparent',
    },
    desktopContainer: {
      flex: 1,
      paddingTop: 14,
      paddingBottom: 14,
      paddingHorizontal: 20,
      gap: 14,
    },
    studioFrameWide: {
      width: '100%',
      maxWidth: 1120,
      alignSelf: 'center',
    },
    desktopSplit: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'stretch',
      gap: 16,
      minHeight: 0,
    },
    desktopControlsScroll: {
      width: 410,
      flexGrow: 0,
      flexShrink: 0,
    },
    desktopControlsContent: {
      paddingBottom: 24,
    },
    desktopWorkspaceColumn: {
      flex: 1,
      minWidth: 0,
      minHeight: 0,
    },
    mobileScroll: {
      flex: 1,
      backgroundColor: 'transparent',
    },
    mobileScrollContent: {
      paddingHorizontal: 14,
      paddingTop: 10,
      gap: 12,
      maxWidth: 740,
      width: '100%',
      alignSelf: 'center',
    },
    topHeaderBlock: {
      gap: 12,
    },
    topBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
    },
    backPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      minHeight: 38,
      paddingHorizontal: 13,
      borderRadius: 999,
      backgroundColor: glassSurface,
      borderWidth: 1,
      borderColor: palette.lineStrong,
      borderTopColor: palette.specular,
    },
    backPillText: {
      color: palette.text,
      fontSize: 13,
      fontWeight: '700',
    },
    readinessPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      flexShrink: 1,
      minHeight: 38,
      paddingHorizontal: 12,
      borderRadius: 999,
      borderWidth: 1,
      backgroundColor: glassSurface,
    },
    readinessScore: {
      fontSize: 12.5,
      fontWeight: '800',
      fontVariant: ['tabular-nums'],
    },
    readinessLabel: {
      fontSize: 11.5,
      fontWeight: '600',
      flexShrink: 1,
    },
    auditDrawer: {
      borderRadius: 16,
      borderWidth: 1,
      borderColor: palette.lineStrong,
      borderTopColor: palette.specular,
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
      gap: 6,
      paddingVertical: 2,
    },
    heroTitleRow: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      gap: 12,
    },
    heroTitleTextCol: {
      flex: 1,
      minWidth: 0,
      gap: 2,
    },
    iconBadge: {
      width: 42,
      height: 42,
      borderRadius: 13,
      backgroundColor: palette.accentSoft,
      borderWidth: 1,
      borderColor: palette.accentBorder,
      borderTopColor: palette.specular,
      alignItems: 'center',
      justifyContent: 'center',
    },
    pageTitle: {
      color: palette.text,
      fontSize: 22,
      fontWeight: '800',
      lineHeight: 28,
      letterSpacing: -0.3,
    },
    projectHeading: {
      color: palette.accent,
      fontSize: 14.5,
      fontWeight: '700',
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
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      backgroundColor: glassSurface,
      borderRadius: 15,
      borderWidth: 1,
      borderColor: palette.lineStrong,
      borderTopColor: palette.specular,
      padding: 4,
      gap: 4,
    },
    mobileSegmentBtn: {
      flex: 1,
      minHeight: 42,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      borderRadius: 11,
      paddingHorizontal: 10,
    },
    mobileSegmentBtnActive: {
      backgroundColor: palette.accentSoft,
      borderWidth: 1,
      borderColor: palette.accentBorder,
    },
    mobileSegmentLabel: {
      color: palette.quiet,
      fontSize: 12.5,
      fontWeight: '600',
    },
    mobileSegmentLabelActive: {
      color: palette.accent,
      fontWeight: '700',
    },
    controlsStack: {
      gap: 12,
    },
    glassCard: {
      borderRadius: 20,
      borderWidth: 1,
      borderColor: palette.line,
      borderTopColor: palette.specular,
      backgroundColor: glassSurface,
      padding: 15,
      gap: 12,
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
      minHeight: 68,
      justifyContent: 'center',
      borderRadius: 14,
      borderWidth: 1,
      borderColor: palette.line,
      backgroundColor: glassSurfaceElevated,
      paddingHorizontal: 11,
      paddingVertical: 9,
      gap: 3,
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
      gap: 7,
    },
    toneTile: {
      width: '48.5%',
      minHeight: 38,
      justifyContent: 'center',
      borderRadius: 11,
      borderWidth: 1,
      borderColor: palette.line,
      backgroundColor: glassSurfaceElevated,
      paddingHorizontal: 10,
      paddingVertical: 7,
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
      minHeight: 40,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    voiceTitleRow: {
      flex: 1,
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      gap: 7,
    },
    voiceTitle: {
      flex: 1,
      color: palette.text,
      fontSize: 12.5,
      fontWeight: '700',
    },
    voiceFields: {
      gap: 8,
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
      padding: 4,
      gap: 4,
      borderRadius: 13,
      borderWidth: 1,
      borderColor: palette.line,
      backgroundColor: glassSurface,
    },
    previewTab: {
      minHeight: 38,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 14,
      paddingVertical: 7,
      borderRadius: 9,
      borderWidth: 1,
      borderColor: 'transparent',
    },
    previewTabCompact: {
      flex: 1,
      paddingHorizontal: 6,
    },
    previewTabActive: {
      borderColor: palette.accentBorder,
      backgroundColor: palette.accentSoft,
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
    mobileStickyBar: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      paddingHorizontal: 14,
      paddingTop: 10,
      backgroundColor: palette.tabBarFill,
      borderTopWidth: 1,
      borderTopColor: palette.tabBarTopBorder,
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
  });
});
