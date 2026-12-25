import * as Clipboard from 'expo-clipboard';
import { useRouter } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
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
import {
  getGeminiKey,
  getGroqKey,
  persistGeminiQuotaLedger,
  useGeminiConnection,
} from '@/lib/scout/gemini-connection';
import { GROQ_DEFAULT_MODEL } from '@/lib/scout/groq-client';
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
  validateTwoFileNarrationConsistency,
} from '@/lib/scout/humanizer-audit';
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
  AiProviderMode,
  GeminiScriptAuditContext,
  ProjectStudioPrefs,
} from '@/lib/scout/gemini-types';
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
  const [translatingManual, setTranslatingManual] = useState(false);
  const [manualTranslateNote, setManualTranslateNote] = useState('');
  const [voiceCard, setVoiceCard] = useState<CreatorVoiceCard>(EMPTY_VOICE_CARD);
  const [voiceExpanded, setVoiceExpanded] = useState(false);
  const [cosyExpanded, setCosyExpanded] = useState(false);
  const [showAllCosy, setShowAllCosy] = useState(false);
  const [copiedCosyId, setCopiedCosyId] = useState<string | null>(null);
  const [useRawAuditInput, setUseRawAuditInput] = useState(false);
  const [voiceSavedFlash, setVoiceSavedFlash] = useState(false);
  const [auditExpanded, setAuditExpanded] = useState(false);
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
  const [cosyPairByProject, setCosyPairByProject] = useState<Record<string, string>>({});
  const [showCosyPairInput, setShowCosyPairInput] = useState(false);

  const copiedTarget: CopyTarget =
    copiedState && copiedState.projectId === project.id ? copiedState.target : null;
  const copyError =
    copyErrorState && copyErrorState.projectId === project.id ? copyErrorState.message : '';
  const setCopiedTarget = (target: CopyTarget, targetProjectId = project.id) =>
    setCopiedState(target ? { projectId: targetProjectId, target } : null);
  const setCopyError = (message: string, targetProjectId = project.id) =>
    setCopyErrorState(message ? { projectId: targetProjectId, message } : null);

  const storedGeminiResearch = useResearch((s) => s.geminiResearchByProject[project.id] ?? null);
  const storedPrefs = useResearch((s) => s.projectStudioPrefsByProject[project.id]);
  const setProjectGeminiResearch = useResearch((s) => s.setProjectGeminiResearch);
  const setProjectStudioPrefs = useResearch((s) => s.setProjectStudioPrefs);

  const persistPrefs = (patch: Partial<ProjectStudioPrefs>, targetProjectId = project.id) => {
    setProjectStudioPrefs(targetProjectId, patch);
  };

  const promptSourceMode: PromptSourceMode = storedPrefs?.promptSourceMode ?? initialSourceMode;
  const workflow: PromptWorkflow = storedPrefs?.workflow ?? 'single';
  const mode: ProjectPromptMode = storedPrefs?.mode ?? 'long';
  const tone: ProjectPromptTone = storedPrefs?.tone ?? 'scientific';
  const audienceDepth: PromptAudienceDepth = storedPrefs?.audienceDepth ?? 'broad';
  const longLength: LongPromptLength = storedPrefs?.longLength ?? '12-15m';
  const shortLength: ShortPromptLength = storedPrefs?.shortLength ?? '45-60s';
  const requireWebVerification = storedPrefs?.requireWebVerification ?? true;
  const includeChannelIdentity = storedPrefs?.includeChannelIdentity ?? true;
  const includeCosyVoicePlan = storedPrefs?.includeCosyVoicePlan ?? true;
  const pillar: ChannelPillarId = storedPrefs?.pillar ?? 'auto';
  const narrativeMode: NarrativeModeId = storedPrefs?.narrativeMode ?? 'auto';
  const productionLevel: ProductionLevelId = storedPrefs?.productionLevel ?? 'standard';
  const persianStyle: PersianOutputStyle = storedPrefs?.persianStyle ?? 'natural';
  const includeProjectLinksInManual = storedPrefs?.includeProjectLinksInManual ?? false;
  const customFocus = storedPrefs?.customFocus ?? '';
  const selectedAngle = storedPrefs?.selectedAngle ?? '';
  const manualTopic = storedPrefs?.manualTopic ?? project.name;
  const manualBrief = storedPrefs?.manualBrief ?? project.description ?? '';
  const isManualMode = promptSourceMode === 'manual';
  const isFullProductionWorkflow = !isManualMode && workflow === 'single' && mode === 'long';
  const effectiveIncludeChannelIdentity = isFullProductionWorkflow ? true : includeChannelIdentity;
  const effectiveIncludeCosyVoicePlan = isFullProductionWorkflow ? true : includeCosyVoicePlan;
  const manualHasPersian = hasPersianScript(manualTopic) || hasPersianScript(manualBrief);
  const scriptCheckInput = scriptCheckByProject[project.id] ?? '';
  const cosyPairInput = cosyPairByProject[project.id] ?? '';

  const setPromptSourceMode = (value: PromptSourceMode) =>
    persistPrefs({ promptSourceMode: value });
  const setWorkflow = (value: PromptWorkflow) => persistPrefs({ workflow: value });
  const setMode = (value: ProjectPromptMode) => persistPrefs({ mode: value });
  const setTone = (value: ProjectPromptTone) => persistPrefs({ tone: value });
  const setAudienceDepth = (value: PromptAudienceDepth) => persistPrefs({ audienceDepth: value });
  const setLongLength = (value: LongPromptLength) => persistPrefs({ longLength: value });
  const setShortLength = (value: ShortPromptLength) => persistPrefs({ shortLength: value });
  const setRequireWebVerification = (value: boolean) =>
    persistPrefs({ requireWebVerification: value });
  const setIncludeChannelIdentity = (value: boolean) =>
    persistPrefs({ includeChannelIdentity: value });
  const setIncludeCosyVoicePlan = (value: boolean) => persistPrefs({ includeCosyVoicePlan: value });
  const setPillar = (value: ChannelPillarId) => persistPrefs({ pillar: value });
  const setNarrativeMode = (value: NarrativeModeId) => persistPrefs({ narrativeMode: value });
  const setProductionLevel = (value: ProductionLevelId) => persistPrefs({ productionLevel: value });
  const setPersianStyle = (value: PersianOutputStyle) => persistPrefs({ persianStyle: value });
  const setIncludeProjectLinksInManual = (value: boolean) =>
    persistPrefs({ includeProjectLinksInManual: value });
  const setCustomFocus = (value: string) => persistPrefs({ customFocus: value });
  const setSelectedAngle = (value: string) => persistPrefs({ selectedAngle: value });
  const setManualTopic = (value: string) => persistPrefs({ manualTopic: value });
  const setManualBrief = (value: string) => persistPrefs({ manualBrief: value });
  const setScriptCheckInput = (value: string) =>
    setScriptCheckByProject((prev) => ({ ...prev, [project.id]: value }));
  const setCosyPairInput = (value: string) =>
    setCosyPairByProject((prev) => ({ ...prev, [project.id]: value }));

  const mountedRef = useRef(true);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cosyCopiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const voiceSavedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const liveAbortRef = useRef<AbortController | null>(null);
  const geminiScriptAbortRef = useRef<AbortController | null>(null);
  const mobileScrollRef = useRef<ComponentRef<typeof ScrollView>>(null);

  const geminiConfigured = useGeminiConnection((s) => s.configured);
  const geminiStatus = useGeminiConnection((s) => s.status);
  const geminiSelectedModel = useGeminiConnection((s) => s.selectedModel);
  const geminiDiscoveredModels = useGeminiConnection((s) => s.discoveredModels);
  const groqConfigured = useGeminiConnection((s) => s.groqConfigured);
  const groqStatus = useGeminiConnection((s) => s.groqStatus);
  const groqModel = useGeminiConnection((s) => s.groqModel);
  const aiProviderMode = useGeminiConnection((s) => s.aiProviderMode);
  const markGemini = useGeminiConnection((s) => s.mark);
  const markGroq = useGeminiConnection((s) => s.markGroq);
  const setAiProviderMode = useGeminiConnection((s) => s.setAiProviderMode);
  const setGeminiDiscoveredModels = useGeminiConnection((s) => s.setDiscoveredModels);
  const recordGeminiTelemetry = useGeminiConnection((s) => s.recordRunTelemetry);
  const recordGroqTelemetry = useGeminiConnection((s) => s.recordGroqTelemetry);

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

  const currentGeminiState = geminiByProject[project.id];
  const geminiResult = currentGeminiState?.result ?? storedGeminiResearch;
  const geminiError = currentGeminiState?.error ?? '';
  const geminiRunning = geminiRunningProjectId === project.id;
  const currentGeminiScriptState = geminiScriptAuditByProject[project.id];
  const activeGeminiScriptAudit = currentGeminiScriptState?.result ?? null;
  const geminiScriptBusy = currentGeminiScriptState?.busy ?? false;
  const geminiScriptError = currentGeminiScriptState?.error ?? '';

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
        stories: isManualMode ? stories : [],
        videos: isManualMode ? videos : [],
        annotations,
        timestampNotes,
        glossary,
        cachedArticles: isManualMode ? activeCachedArticles : undefined,
        videoTranscripts: isManualMode ? videoTranscripts : undefined,
        liveResearchSummary: null,
        geminiResearch: isManualMode ? null : geminiResult,
        offlineIntel: null,
        includeOfflineNewsIntel: false,
        includeRadarIntel: false,
        includeChannelIntel: false,
        includeChannelIdentity: effectiveIncludeChannelIdentity,
        includeCosyVoicePlan: effectiveIncludeCosyVoicePlan,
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
      effectiveIncludeChannelIdentity,
      effectiveIncludeCosyVoicePlan,
      geminiResult,
      glossary,
      includeProjectLinksInManual,
      isManualMode,
      manualBrief,
      manualTopic,
      mode,
      narrativeMode,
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

  const resolvedMainPrompt = built.prompt;
  const resolvedPersianPrompt = built.persianAuditPrompt;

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
            includeCosyVoiceFile: effectiveIncludeCosyVoicePlan,
            cosyVoiceCodes: built.embeddedCosyVoiceCodes,
          })
        : null,
    [
      previewTab,
      scriptCheckInput,
      useRawAuditInput,
      effectiveIncludeCosyVoicePlan,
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

  const twoFileConsistency = useMemo(() => {
    if (previewTab !== 'check') return null;
    const primaryTrim = scriptCheckInput.trim();
    const pairTrim = cosyPairInput.trim();
    if (pairTrim && primaryTrim) {
      const pairHasSections =
        /\[\s*\d{1,2}:\d{2}\s*[–—-]\s*\d{1,2}:\d{2}\s*\]/.test(pairTrim) ||
        /Text(?:\s+to\s+synthesize)?\s*:/i.test(pairTrim);
      return pairHasSections
        ? validateTwoFileNarrationConsistency(
            pairTrim,
            scriptAudit?.extraction.cleanText || primaryTrim,
          )
        : validateTwoFileNarrationConsistency(cosyTimedExtraction?.text || primaryTrim, pairTrim);
    }
    if (
      cosyTimedExtraction?.extracted &&
      scriptAudit?.extraction.extractionMode === 'delimiter' &&
      scriptAudit.extraction.cleanText.trim()
    ) {
      return validateTwoFileNarrationConsistency(
        cosyTimedExtraction.text,
        scriptAudit.extraction.cleanText,
      );
    }
    return null;
  }, [previewTab, scriptCheckInput, cosyPairInput, cosyTimedExtraction, scriptAudit]);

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
    const [geminiApiKey, groqApiKey] = await Promise.all([getGeminiKey(), getGroqKey()]);
    if (!mountedRef.current) return;
    if (aiProviderMode === 'groq' && !groqApiKey) {
      setGeminiByProject((prev) => ({
        ...prev,
        [targetProjectId]: {
          result: prev[targetProjectId]?.result ?? null,
          error: 'برای حالت Groq، ابتدا کلید Groq API را در بخش تنظیمات ذخیره کنید.',
        },
      }));
      return;
    }
    if (aiProviderMode === 'gemini' && !geminiApiKey) {
      setGeminiByProject((prev) => ({
        ...prev,
        [targetProjectId]: {
          result: prev[targetProjectId]?.result ?? null,
          error: 'ابتدا کلید Gemini API را در بخش تنظیمات ذخیره کنید.',
        },
      }));
      return;
    }
    if (aiProviderMode === 'auto' && !geminiApiKey && !groqApiKey) {
      setGeminiByProject((prev) => ({
        ...prev,
        [targetProjectId]: {
          result: prev[targetProjectId]?.result ?? null,
          error: 'ابتدا کلید Gemini یا Groq API را در بخش تنظیمات ذخیره کنید.',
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
    const startWithGroq = aiProviderMode === 'groq' || (aiProviderMode === 'auto' && !geminiApiKey && Boolean(groqApiKey));
    setGeminiRunningProjectId(targetProjectId);
    setGeminiProgress({
      stage: 'prepare_context',
      round: 1,
      maxRounds: 6,
      messageFa: startWithGroq
        ? `آماده‌سازی مدیر پژوهش Groq (${groqModel || GROQ_DEFAULT_MODEL})…`
        : 'آماده‌سازی مدیر پژوهش و کوئری‌های موتورهای داخلی…',
      progressPct: 8,
      activeProvider: startWithGroq ? 'groq' : 'gemini',
      activeModel: startWithGroq ? groqModel || GROQ_DEFAULT_MODEL : undefined,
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

      const combinedBrief = [project.description, customFocus].filter(Boolean).join('\n').trim();

      const res = await runGeminiOrchestratedResearch(
        {
          topic: topicText,
          manualBrief: combinedBrief,
          geminiApiKey: geminiApiKey || '',
          groqApiKey: groqApiKey || undefined,
          groqModel: groqModel || GROQ_DEFAULT_MODEL,
          aiProviderMode,
          youtubeApiKey: youtubeApiKey || undefined,
          selectedModel: geminiSelectedModel,
          discoveredModels: geminiDiscoveredModels,
          mode,
          workflow,
          tone,
          lengthLabel,
          targetLength: mode === 'long' || mode === 'short' ? activeTargetLength : undefined,
          audienceDepth,
          pillar,
          narrativeMode,
          productionLevel,
          voiceCard: voiceSummary,
          voiceCardObject: voiceCard,
          includeChannelIdentity: effectiveIncludeChannelIdentity,
          includeCosyVoicePlan: effectiveIncludeCosyVoicePlan,
          includePersianTranslations: true,
          persianOutputStyle: persianStyle,
          persianStyle,
          requireWebVerification,
          customFocus,
          selectedAngle,
          annotations,
          timestampNotes,
          glossary,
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
      if (res.discoveredModelsUsed && res.discoveredModelsUsed.length > 0) {
        void setGeminiDiscoveredModels(res.discoveredModelsUsed);
      }
      void persistGeminiQuotaLedger();
      if (res.providerUsed === 'groq') {
        markGroq('Connected');
        recordGroqTelemetry(
          res.modelUsed,
          res.failoverEvent ? `Failover from Gemini (${res.failoverEvent.stage})` : '',
        );
      } else {
        markGemini('Connected');
        recordGeminiTelemetry(res.modelUsed, fallbackNote);
      }
      setProjectGeminiResearch(targetProjectId, res);
      const accumulated =
        useResearch.getState().geminiResearchByProject[targetProjectId] ?? res;
      setGeminiByProject((prev) => ({
        ...prev,
        [targetProjectId]: {
          result: accumulated,
          error: '',
        },
      }));
      setPreviewTab((cur) => (cur === 'check' ? 'main' : cur));
      setGeminiProofExpanded(true);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        if (mountedRef.current) setGeminiProgress(null);
        return;
      }
      void persistGeminiQuotaLedger();
      const msg = err instanceof Error ? err.message : 'تحقیق هوشمند AI کامل نشد.';
      if (msg.includes('نامعتبر') || msg.includes('invalid')) {
        if (startWithGroq) markGroq('Invalid');
        else markGemini('Invalid');
      } else if (msg.includes('سهمیه روزانه')) {
        if (startWithGroq) markGroq('Quota');
        else markGemini('Quota');
      } else if (!startWithGroq && geminiStatus === 'Quota') {
        markGemini('Not tested');
      }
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
    const [geminiApiKey, groqApiKey] = await Promise.all([getGeminiKey(), getGroqKey()]);
    if (!mountedRef.current) return;
    if (aiProviderMode === 'groq' && !groqApiKey) {
      setGeminiScriptAuditByProject((prev) => ({
        ...prev,
        [targetProjectId]: {
          result: prev[targetProjectId]?.result ?? null,
          error: 'برای تحلیل با Groq، ابتدا کلید Groq API را در تنظیمات ذخیره کنید.',
          busy: false,
        },
      }));
      return;
    }
    if (aiProviderMode === 'gemini' && !geminiApiKey) {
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
    if (aiProviderMode === 'auto' && !geminiApiKey && !groqApiKey) {
      setGeminiScriptAuditByProject((prev) => ({
        ...prev,
        [targetProjectId]: {
          result: prev[targetProjectId]?.result ?? null,
          error: 'برای تحلیل عمیق، ابتدا کلید Gemini یا Groq API را در تنظیمات ذخیره کنید.',
          busy: false,
        },
      }));
      return;
    }
    geminiScriptAbortRef.current?.abort();
    const controller = new AbortController();
    geminiScriptAbortRef.current = controller;
    const auditStartsWithGroq =
      aiProviderMode === 'groq' ||
      (aiProviderMode === 'auto' && !geminiApiKey && Boolean(groqApiKey));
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
      const researchContext: GeminiScriptAuditContext | null =
        !isManualMode && geminiResult
          ? {
              unfairAdvantageAngle: geminiResult.audit.episodeBrief?.unfairAdvantageAngle,
              keyFacts: [
                ...geminiResult.audit.webFindings.slice(0, 6).map((w) => w.keyFact),
                ...geminiResult.audit.acceptedNews.slice(0, 4).map((n) => n.keyTakeaway),
                ...(geminiResult.audit.episodeBrief?.keyPhysicalMechanisms ?? []).slice(0, 4),
              ].filter(Boolean),
              misconceptions: geminiResult.audit.episodeBrief?.commonMisconceptions ?? [],
              verifiedUrls: [
                ...geminiResult.audit.webFindings.map((w) => w.url),
                ...geminiResult.audit.acceptedNews.map((n) => n.url),
                ...geminiResult.groundedSources.map((g) => g.url),
              ]
                .filter(Boolean)
                .slice(0, 12),
            }
          : null;
      const res = await runGeminiScriptAudit(
        {
          scriptText: text,
          topic: project.name,
          geminiApiKey: geminiApiKey || '',
          groqApiKey: groqApiKey || undefined,
          groqModel: groqModel || GROQ_DEFAULT_MODEL,
          aiProviderMode,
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
          includeCosyVoicePlan: effectiveIncludeCosyVoicePlan,
          cosyVoiceCodes: built.embeddedCosyVoiceCodes,
          localReport: scriptAudit,
          researchContext,
        },
        { signal: controller.signal },
      );
      if (!mountedRef.current || controller.signal.aborted) return;
      const fallbackNote =
        res.fallbackHistory.length > 0
          ? `Fallback: ${res.fallbackHistory.map((e) => `${e.fromModel}→${e.toModel} (${e.reason})`).join(', ')}`
          : '';
      void persistGeminiQuotaLedger();
      if (res.providerUsed === 'groq') {
        markGroq('Connected');
        recordGroqTelemetry(res.modelUsed, '');
      } else {
        markGemini('Connected');
        recordGeminiTelemetry(res.modelUsed, fallbackNote);
      }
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
      void persistGeminiQuotaLedger();
      const msg = err instanceof Error ? err.message : 'تحلیل عمیق با هوش مصنوعی ناموفق بود.';
      if (msg.includes('نامعتبر') || msg.includes('invalid')) {
        if (auditStartsWithGroq) markGroq('Invalid');
        else markGemini('Invalid');
      } else if (msg.includes('سهمیه روزانه')) {
        if (auditStartsWithGroq) markGroq('Quota');
        else markGemini('Quota');
      } else if (!auditStartsWithGroq && geminiStatus === 'Quota') {
        markGemini('Not tested');
      }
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
    const targetProjectId = project.id;
    const topicToTranslate = manualTopic;
    const briefToTranslate = manualBrief;
    setManualTranslateNote('');
    setCopyError('');
    setTranslatingManual(true);
    try {
      if (hasPersianScript(topicToTranslate)) {
        const enTopic = await translateToEnglishOnline(topicToTranslate);
        if (mountedRef.current && enTopic.trim()) {
          persistPrefs({ manualTopic: enTopic.trim() }, targetProjectId);
        }
      }
      if (hasPersianScript(briefToTranslate)) {
        const enBrief = await translateToEnglishOnline(briefToTranslate);
        if (mountedRef.current && enBrief.trim()) {
          persistPrefs({ manualBrief: enBrief.trim() }, targetProjectId);
        }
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
        effectiveIncludeChannelIdentity ? 'هویت کانال V2.1' : 'بدون تزریق هویت',
        effectiveIncludeCosyVoicePlan
          ? `CosyVoice (${built.embeddedCosyVoiceCodes.join('·')})`
          : 'بدون کد صدا',
        ...(includeProjectLinksInManual && (built.storyCount > 0 || built.videoCount > 0)
          ? [`${built.storyCount} خبر · ${built.videoCount} ویدئو پروژه`]
          : []),
      ]
    : geminiResult
      ? [
          `${geminiResult.providerUsed === 'groq' ? 'Groq' : 'Gemini'}: ${geminiResult.modelUsed}`,
          `${geminiResult.researchSnapshot ? geminiResult.researchSnapshot.youtubeSearch.includedCount : geminiResult.counts.youtubeAccepted} یوتیوب`,
          `${geminiResult.researchSnapshot ? geminiResult.researchSnapshot.opportunityRadar.includedCount + geminiResult.researchSnapshot.pythonScout.includedCount : geminiResult.counts.radarAccepted + geminiResult.counts.pythonAccepted} رادار/پایتون`,
          `${geminiResult.researchSnapshot ? geminiResult.researchSnapshot.channelAnalyzer.includedCount : geminiResult.counts.channelsAccepted} کانال`,
          `${geminiResult.counts.webFindingsCount} یافته زنده وب`,
          ...(geminiResult.counts.rejectedTotal > 0
            ? [`${geminiResult.counts.rejectedTotal} نویز حذف‌شده`]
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
          'موتور تحقیق آفلاین خاموش است — در انتظار «تحقیق هوشمند»',
        ];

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
                : effectiveIncludeCosyVoicePlan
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
                persistPrefs({ promptSourceMode: 'research' });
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
                persistPrefs({ promptSourceMode: 'manual' });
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
                persistPrefs({ manualTopic: val });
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
                persistPrefs({ manualBrief: val });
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
                const next = !includeProjectLinksInManual;
                setIncludeProjectLinksInManual(next);
                persistPrefs({ includeProjectLinksInManual: next });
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
        /* Gemini Research Orchestrator */
        <View style={styles.glassCard}>
          <View style={styles.cardHeaderRow}>
            <View style={styles.cardTitleGroup}>
              <Sparkles size={16} color={palette.nebula} strokeWidth={2} />
              <Text style={[styles.cardTitle, styles.faRtl]}>دستیار هوشمند تحقیق</Text>
            </View>
            {geminiRunning ? (
              <PressableFeedback
                accessibilityRole="button"
                accessibilityLabel="توقف تحقیق هوشمند"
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
                accessibilityLabel="اجرای تحقیق هوشمند"
                onPress={() => void handleStartGeminiResearch()}
                style={[styles.liveBtn, styles.liveBtnStart]}
              >
                {geminiResult ? (
                  <RefreshCw size={14} color={palette.nebula} strokeWidth={2.1} />
                ) : (
                  <Sparkles size={14} color={palette.nebula} strokeWidth={2.1} />
                )}
                <Text style={[styles.liveBtnText, styles.faRtl, { color: palette.nebula }]}>
                  {geminiResult ? 'اجرای مجدد' : 'تحقیق هوشمند'}
                </Text>
              </PressableFeedback>
            )}
          </View>

          <Text style={[styles.cardSubtext, styles.faRtl]}>
            اخبار داخلی اپ (Space News / YouTube News) به این بخش متصل نیستند. دستیار هوشمند تحقیق
            ابتدا نقشه کوئری‌ها را می‌سازد، ۴ موتور داخلی (یوتیوب، رادار، پایتون اسکات و آنالیز
            کانال) و اطلاعات ویدئو را اجرا می‌کند، نتایج را بازبینی و در صورت نیاز بازیابی می‌کند،
            تحقیق زنده وب علمی انجام می‌دهد و داده‌های جدید را بدون حذف نتایج قبلی پروژه انباشت
            می‌کند.
          </Text>

          <View style={styles.segmentTrack}>
            {(
              [
                { id: 'auto' as const, label: 'Auto (Gemini→Groq)' },
                { id: 'gemini' as const, label: 'Gemini' },
                { id: 'groq' as const, label: 'Groq (gpt-oss-120b)' },
              ] satisfies readonly { id: AiProviderMode; label: string }[]
            ).map((opt) => {
              const selected = aiProviderMode === opt.id;
              return (
                <PressableFeedback
                  key={opt.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected }}
                  onPress={() => {
                    void setAiProviderMode(opt.id);
                  }}
                  style={[styles.segmentOption, selected && styles.segmentOptionActive]}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.segmentOptionText,
                      styles.enLtr,
                      selected && styles.segmentOptionTextActive,
                    ]}
                  >
                    {opt.label}
                  </Text>
                </PressableFeedback>
              );
            })}
          </View>

          {((aiProviderMode === 'gemini' && !geminiConfigured) ||
            (aiProviderMode === 'groq' && !groqConfigured) ||
            (aiProviderMode === 'auto' && !geminiConfigured && !groqConfigured)) && (
            <View style={styles.extractionBanner}>
              <View style={styles.extractionBannerTextCol}>
                <Text style={[styles.extractionTitle, styles.faRtl]}>
                  {aiProviderMode === 'groq'
                    ? 'کلید Groq API تنظیم نشده است'
                    : aiProviderMode === 'gemini'
                      ? 'کلید Gemini API تنظیم نشده است'
                      : 'کلید Gemini یا Groq API تنظیم نشده است'}
                </Text>
                <Text style={[styles.extractionSub, styles.faRtl]}>
                  برای تحقیق هوشمند و تحلیل عمیق «تست AI»، کلید API خود را در تنظیمات ثبت کنید.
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

          {/* 4-column summary strip (strictly 0 until research runs) */}
          <View style={styles.engineStrip}>
            <View style={styles.engineCell}>
              <Text style={styles.engineVal}>
                {geminiResult
                  ? geminiResult.researchSnapshot
                    ? geminiResult.researchSnapshot.youtubeSearch.includedCount
                    : geminiResult.counts.youtubeAccepted
                  : 0}
              </Text>
              <Text style={[styles.engineKey, styles.faRtl]}>یوتیوب</Text>
            </View>
            <View style={styles.engineDivider} />
            <View style={styles.engineCell}>
              <Text style={styles.engineVal}>
                {geminiResult
                  ? geminiResult.researchSnapshot
                    ? geminiResult.researchSnapshot.opportunityRadar.includedCount +
                      geminiResult.researchSnapshot.pythonScout.includedCount
                    : geminiResult.counts.radarAccepted + geminiResult.counts.pythonAccepted
                  : 0}
              </Text>
              <Text style={[styles.engineKey, styles.faRtl]}>رادار/پایتون</Text>
            </View>
            <View style={styles.engineDivider} />
            <View style={styles.engineCell}>
              <Text style={styles.engineVal}>
                {geminiResult
                  ? geminiResult.researchSnapshot
                    ? geminiResult.researchSnapshot.channelAnalyzer.includedCount
                    : geminiResult.counts.channelsAccepted
                  : 0}
              </Text>
              <Text style={[styles.engineKey, styles.faRtl]}>کانال‌ها</Text>
            </View>
            <View style={styles.engineDivider} />
            <View style={styles.engineCell}>
              <Text style={styles.engineVal}>
                {geminiResult ? geminiResult.counts.webFindingsCount : 0}
              </Text>
              <Text style={[styles.engineKey, styles.faRtl]}>علم زنده وب</Text>
            </View>
          </View>

          {geminiRunning && geminiProgress && (
            <View style={styles.liveProgressWrap}>
              <View style={styles.liveProgressTop}>
                <ActivityIndicator size="small" color={palette.nebula} />
                <Text style={[styles.liveProgressText, styles.faRtl]}>
                  {displayFaText(geminiProgress.messageFa)}
                  {geminiProgress.activeModel
                    ? ` (${geminiProgress.activeProvider === 'groq' ? 'Groq · ' : ''}${geminiProgress.activeModel})`
                    : ''}
                </Text>
                <Text style={styles.liveProgressPct}>{geminiProgress.progressPct}%</Text>
              </View>
              <Text style={[styles.liveQueryText, styles.enLtr]}>
                Stage: {geminiProgress.stage} · Cycle {geminiProgress.round}/
                {geminiProgress.maxRounds}
                {typeof geminiProgress.schedulerWaitRemainingSec === 'number' &&
                geminiProgress.schedulerWaitRemainingSec > 0
                  ? ` · AI cooldown wait: ${geminiProgress.schedulerWaitRemainingSec}s`
                  : ''}
              </Text>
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
                  <Text style={[styles.liveQueryText, styles.enLtr]}>
                    {geminiResult.providerUsed === 'groq' ? 'GROQ · ' : ''}
                    {geminiResult.modelUsed} · R{geminiResult.roundsCompleted}
                    {typeof geminiResult.refinementCyclesCompleted === 'number'
                      ? ` (refine ${geminiResult.refinementCyclesCompleted})`
                      : ''}
                    {geminiResult.functionCallingOutcome === 'model_switched'
                      ? ' · Function Calling (Model Switched)'
                      : geminiResult.functionCallingOutcome === 'no_fc_model'
                        ? ' · No FC Model → Fallback'
                        : geminiResult.functionCallingOutcome === 'deterministic_fallback'
                          ? ' · Deterministic Fallback'
                          : geminiResult.functionCallingOutcome === 'gemini_failed'
                            ? ' · Planning Failed'
                            : geminiResult.orchestrationMode
                              ? ` · ${
                                  geminiResult.orchestrationMode === 'four_engine_direct'
                                    ? '4-Engine Direct'
                                    : geminiResult.orchestrationMode === 'function_calling'
                                      ? 'Function Calling'
                                      : 'JSON Fallback'
                                }`
                              : ''}
                    {geminiResult.stopReason ? ` · ${geminiResult.stopReason}` : ''}
                    {geminiResult.sufficiencyStatus
                      ? ` · ${geminiResult.sufficiencyStatus}`
                      : ''}
                    {geminiResult.fallbackUsed ? ' · FALLBACK' : ''}
                    {geminiResult.projectBillingBlocked
                      ? ' · Project Billing Blocked'
                      : geminiResult.groundingBillingBlocked
                        ? ' · Grounding Billing Blocked'
                        : ''}
                    {geminiResult.researchSnapshot?.freshness
                      ? ` · ${geminiResult.researchSnapshot.freshness}`
                      : ''}
                    {geminiResult.accumulationMeta &&
                    geminiResult.accumulationMeta.accumulatedRunsCount > 1
                      ? ` · accumulated(${geminiResult.accumulationMeta.accumulatedRunsCount})`
                      : ''}
                    {geminiResult.budgetSummary
                      ? ` · ${geminiResult.budgetSummary.httpAttemptsUsed}/${geminiResult.budgetSummary.maxHttpAttempts} http · ${(geminiResult.budgetSummary.geminiApiCalls ?? 0) + (geminiResult.budgetSummary.groqApiCalls ?? 0)} api · ${geminiResult.budgetSummary.totalToolCalls} tools`
                      : typeof geminiResult.httpAttempts === 'number'
                        ? ` · ${geminiResult.httpAttempts} http`
                        : ''}
                    {' · '}
                    {geminiResult.liveResearchStatus === 'grounded'
                      ? 'Web Grounded'
                      : geminiResult.liveResearchStatus === 'unavailable'
                        ? 'Web Grounding Unavailable'
                        : geminiResult.liveResearchStatus === 'failed'
                          ? 'Partial (AI Failed)'
                          : geminiResult.liveResearchStatus === 'ungrounded'
                            ? 'Ungrounded'
                            : geminiResult.sourceMode === 'google_grounded'
                              ? 'Web Grounded'
                              : '4-Engine Only'}
                  </Text>
                  <Text style={[styles.liveSummaryText, styles.faRtl]}>
                    {displayFaText(
                      geminiResult.researchSnapshot
                        ? `۴ موتور: YT=${geminiResult.researchSnapshot.youtubeSearch.status}(${geminiResult.researchSnapshot.youtubeSearch.includedCount}) · Radar=${geminiResult.researchSnapshot.opportunityRadar.status}(${geminiResult.researchSnapshot.opportunityRadar.includedCount}) · Python=${geminiResult.researchSnapshot.pythonScout.status}(${geminiResult.researchSnapshot.pythonScout.includedCount}) · Channels=${geminiResult.researchSnapshot.channelAnalyzer.status}(${geminiResult.researchSnapshot.channelAnalyzer.includedCount}) · وب زنده: ${geminiResult.counts.webFindingsCount}${geminiResult.counts.groundedSourcesCount > 0 ? ` (${geminiResult.counts.groundedSourcesCount} لینک)` : ''}${(geminiResult.verifiedWebDomainsCount ?? 0) > 0 ? ` · ${geminiResult.verifiedWebDomainsCount} دامنه` : ''}${(geminiResult.externalVideoCandidates?.length ?? 0) > 0 ? ` · کاندید وب: ${geminiResult.externalVideoCandidates?.length}` : ''} | حذف نویز: ${geminiResult.counts.rejectedTotal}`
                        : `تأییدشده: ${geminiResult.counts.youtubeAccepted}/${geminiResult.counts.youtubeRaw} یوتیوب · ${geminiResult.counts.radarAccepted}/${geminiResult.counts.radarRaw} رادار · ${geminiResult.counts.pythonAccepted}/${geminiResult.counts.pythonRaw} پایتون · ${geminiResult.counts.channelsAccepted}/${geminiResult.counts.channelsRaw} کانال · ${geminiResult.counts.webFindingsCount} یافته علمی${geminiResult.counts.groundedSourcesCount > 0 ? ` (${geminiResult.counts.groundedSourcesCount} لینک وب)` : ''} | حذف نویز: ${geminiResult.counts.rejectedTotal}`,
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

              {geminiResult.audit.episodeBrief &&
                (geminiResult.audit.episodeBrief.unfairAdvantageAngle ||
                  geminiResult.audit.episodeBrief.persianSummaryFa) && (
                  <View style={styles.geminiHighlightCard}>
                    {!!geminiResult.audit.episodeBrief.unfairAdvantageAngle && (
                      <Text style={[styles.geminiHighlightTitle, styles.enLtr]}>
                        Angle: {geminiResult.audit.episodeBrief.unfairAdvantageAngle}
                      </Text>
                    )}
                    {!!geminiResult.audit.episodeBrief.persianSummaryFa && (
                      <Text style={[styles.geminiHighlightSummary, styles.faRtl]}>
                        {displayFaText(geminiResult.audit.episodeBrief.persianSummaryFa)}
                      </Text>
                    )}
                  </View>
                )}

              {geminiResult.failoverEvent && (
                <Text style={[styles.liveWarnText, styles.enLtr]}>
                  • Auto Failover: {geminiResult.failoverEvent.fromProvider.toUpperCase()} →{' '}
                  {geminiResult.failoverEvent.toProvider.toUpperCase()} at stage{' '}
                  {geminiResult.failoverEvent.stage} ({geminiResult.failoverEvent.errorKind})
                </Text>
              )}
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
                  {geminiResult.schedulerStats && (
                    <Text style={[styles.checkerFindingDetail, styles.enLtr]}>
                      Scheduler → {geminiResult.schedulerStats.totalScheduledCalls} AI calls ·{' '}
                      {Math.round(geminiResult.schedulerStats.minIntervalMs / 1000)}s spacing ·{' '}
                      {geminiResult.schedulerStats.waitsCount ??
                        geminiResult.schedulerStats.waitEvents.length}{' '}
                      waits ({Math.round(geminiResult.schedulerStats.totalWaitMs / 1000)}s)
                      {geminiResult.tokenBudgetReport
                        ? ` · Est. tokens: ${(geminiResult.tokenBudgetReport.totalEstimatedPromptTokens ?? 0).toLocaleString('en-US')} (compactions=${geminiResult.tokenBudgetReport.compactionsApplied ?? geminiResult.tokenBudgetReport.calls.filter((c) => c.compacted).length})`
                        : ''}
                    </Text>
                  )}
                  {geminiResult.initialPlan && (
                    <Text style={[styles.checkerFindingDetail, styles.enLtr]}>
                      Initial Plan → {geminiResult.initialPlan.topicInterpretation}
                      {geminiResult.initialPlan.disambiguationRisk
                        ? ` · Risk: ${geminiResult.initialPlan.disambiguationRisk}`
                        : ''}
                    </Text>
                  )}
                  <Text style={[styles.checkerFindingDetail, styles.enLtr]}>
                    Plan ({geminiResult.lastPlan.executionSource ?? (geminiResult.fallbackUsed ? 'fallback' : 'gemini')}) →{' '}
                    {geminiResult.lastPlan.scienceSearch
                      ? `Science: "${geminiResult.lastPlan.scienceSearch.newsQuery}" · Papers: "${geminiResult.lastPlan.scienceSearch.paperQuery}" · `
                      : ''}
                    YT:{' '}
                    {geminiResult.lastPlan.executedYoutubeRuns &&
                    geminiResult.lastPlan.executedYoutubeRuns.length > 0
                      ? geminiResult.lastPlan.executedYoutubeRuns
                          .map(
                            (r) =>
                              `"${r.query}" (order=${r.order}, duration=${r.duration}, days=${r.days}, count=${r.count}, lang=${r.language || 'any'}, region=${r.region || 'global'}, src=${r.executionSource ?? 'auto'})`,
                          )
                          .join(' + ')
                      : 'not executed'}{' '}
                    · Radar:{' '}
                    {geminiResult.lastPlan.executedRadarRuns &&
                    geminiResult.lastPlan.executedRadarRuns.length > 0
                      ? geminiResult.lastPlan.executedRadarRuns
                          .map(
                            (r) =>
                              `"${r.query}" (order=${r.order}, duration=${r.duration}, days=${r.days}, count=${r.count}, lang=${r.language || 'any'}, src=${r.executionSource ?? 'auto'})`,
                          )
                          .join(' + ')
                      : 'not executed'}{' '}
                    · Python:{' '}
                    {geminiResult.lastPlan.executedPythonRuns &&
                    geminiResult.lastPlan.executedPythonRuns.length > 0
                      ? geminiResult.lastPlan.executedPythonRuns
                          .map((r) =>
                            r.enabled
                              ? `"${r.topic}" (since=${r.since}, length=${r.length}, sort=${r.sort}, maxResults=${r.maxResults}, src=${r.executionSource ?? 'auto'})`
                              : `off (src=${r.executionSource ?? 'auto'})`,
                          )
                          .join(' + ')
                      : 'not executed'}{' '}
                    · Channels:{' '}
                    {geminiResult.lastPlan.channelAnalyzerSources &&
                    geminiResult.lastPlan.channelAnalyzerSources.length > 0
                      ? geminiResult.lastPlan.channelAnalyzerSources
                          .map((c) => `${c.target} (${c.executionSource})`)
                          .join(', ')
                      : geminiResult.lastPlan.channelAnalyzerTargets.join(', ') || 'none'}
                  </Text>
                  {geminiResult.researchSnapshot?.pythonScout.status === 'skipped' &&
                    geminiResult.researchSnapshot.pythonScout.skippedReason && (
                      <Text style={[styles.liveWarnText, styles.enLtr]}>
                        Python Scout skipped:{' '}
                        {geminiResult.researchSnapshot.pythonScout.skippedReason}
                      </Text>
                    )}
                  {geminiResult.toolExecutionLog && geminiResult.toolExecutionLog.length > 0 && (
                    <View style={{ gap: 2 }}>
                      <Text style={[styles.checkerFindingTitle, styles.enLtr]}>
                        Tool calls ({geminiResult.toolExecutionLog.length}):
                      </Text>
                      {(() => {
                        const seen = new Map<string, number>();
                        return geminiResult.toolExecutionLog.slice(0, 12).map((entry) => {
                          const base = `${entry.name}-${entry.status}-${entry.argsSummary || entry.summary}`;
                          const n = (seen.get(base) ?? 0) + 1;
                          seen.set(base, n);
                          const stableKey = n === 1 ? base : `${base}#${n}`;
                          return (
                            <Text
                              key={stableKey}
                              style={[styles.checkerFindingDetail, styles.enLtr]}
                            >
                              [{entry.status}] {entry.name}: {entry.summary}
                            </Text>
                          );
                        });
                      })()}
                    </View>
                  )}
                  {(geminiResult.externalVideoCandidates?.length ?? 0) > 0 && (
                    <View style={{ gap: 3 }}>
                      <Text style={[styles.checkerFindingTitle, styles.faRtl]}>
                        کاندیدهای ویدئویی کشف‌شده از وب (بدون امتیاز ساختگی رادار ·{' '}
                        {geminiResult.externalVideoCandidates?.length}):
                      </Text>
                      {geminiResult.externalVideoCandidates?.slice(0, 4).map((ev) => (
                        <Text
                          key={`${ev.videoId}-${ev.url}`}
                          style={[styles.checkerFindingDetail, styles.enLtr]}
                        >
                          • {ev.title} ({ev.channel} · views:{' '}
                          {typeof ev.views === 'number' ? ev.views.toLocaleString('en-US') : 'n/a'})
                        </Text>
                      ))}
                    </View>
                  )}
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
                  {geminiResult.audit.acceptedNews.length > 0 && (
                    <View style={{ gap: 4 }}>
                      <Text style={[styles.checkerFindingTitle, styles.faRtl]}>
                        اخبار فضایی تأییدشده ({geminiResult.audit.acceptedNews.length}):
                      </Text>
                      {geminiResult.audit.acceptedNews.slice(0, 5).map((item) => (
                        <Text
                          key={`${item.id}-${item.url}`}
                          style={[styles.checkerFindingDetail, styles.enLtr]}
                        >
                          • [{item.source}] {item.title} — {item.keyTakeaway}
                        </Text>
                      ))}
                    </View>
                  )}
                  {geminiResult.audit.acceptedYouTubeUpdates.length > 0 && (
                    <View style={{ gap: 4 }}>
                      <Text style={[styles.checkerFindingTitle, styles.faRtl]}>
                        آپدیت‌های مرتبط یوتیوب ({geminiResult.audit.acceptedYouTubeUpdates.length}):
                      </Text>
                      {geminiResult.audit.acceptedYouTubeUpdates.slice(0, 4).map((item) => (
                        <Text
                          key={`${item.url}-${item.title}`}
                          style={[styles.checkerFindingDetail, styles.enLtr]}
                        >
                          • [{item.source}] {item.title} — {item.relevanceNote}
                        </Text>
                      ))}
                    </View>
                  )}
                  {geminiResult.audit.rejectedItems.length > 0 && (
                    <View style={{ gap: 4 }}>
                      <Text style={[styles.checkerFindingTitle, styles.faRtl]}>
                        موارد نامرتبط حذف‌شده ({geminiResult.audit.rejectedItems.length}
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
                          • [
                          {wf.isPreprint
                            ? 'PREPRINT'
                            : wf.peerReviewed
                              ? 'Peer-reviewed'
                              : wf.epistemicStatus}
                          ] {wf.title} ({wf.sourceName}) — {wf.url}
                        </Text>
                      ))}
                    </View>
                  )}
                  {(geminiResult.dataLimitations?.length ?? 0) > 0 && (
                    <View style={{ gap: 3 }}>
                      <Text style={[styles.checkerFindingTitle, styles.faRtl]}>
                        محدودیت‌های داده ({geminiResult.dataLimitations?.length}):
                      </Text>
                      {geminiResult.dataLimitations?.slice(0, 5).map((lim) => (
                        <Text key={lim} style={[styles.liveWarnText, styles.enLtr]}>
                          • {lim}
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
                    persistPrefs({ workflow: entry.id });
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
            <View style={{ gap: 7 }}>
              {!isManualMode &&
                (geminiResult?.audit.episodeBrief?.recommendedTitles.length ?? 0) > 0 && (
                  <View style={{ gap: 5 }}>
                    <Text style={[styles.toneHint, styles.faRtl]}>
                      انتخاب سریع از تیترهای پیشنهادی (یا تیتر خودت را پایین بچسبان):
                    </Text>
                    <View style={styles.chipRow}>
                      {geminiResult?.audit.episodeBrief?.recommendedTitles.map((titleSeed) => {
                        const chosen = selectedAngle.trim() === titleSeed.trim();
                        return (
                          <PressableFeedback
                            key={titleSeed}
                            accessibilityRole="button"
                            accessibilityState={{ selected: chosen }}
                            onPress={() => {
                              setSelectedAngle(titleSeed);
                              persistPrefs({ selectedAngle: titleSeed });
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
                          </PressableFeedback>
                        );
                      })}
                    </View>
                  </View>
                )}
              <TextInput
                value={selectedAngle}
                onChangeText={(val) => {
                  setSelectedAngle(val);
                  persistPrefs({ selectedAngle: val });
                  resetFeedback();
                }}
                placeholder="تیتر برنده مرحله ۱ را اینجا بچسبان تا سناریو روی همان قفل شود..."
                placeholderTextColor={palette.quiet}
                style={[styles.focusInput, styles.faRtl]}
                maxLength={320}
              />
            </View>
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
                    persistPrefs({ mode: entry.id });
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
                            persistPrefs({ shortLength: opt.id });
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
                            persistPrefs({ longLength: opt.id });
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
                    persistPrefs({ tone: entry.id });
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
                    persistPrefs({ audienceDepth: opt.id });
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
              persistPrefs({ customFocus: val });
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
            accessibilityState={{
              checked: effectiveIncludeChannelIdentity,
              disabled: isFullProductionWorkflow,
            }}
            onPress={() => {
              if (isFullProductionWorkflow) return;
              const next = !includeChannelIdentity;
              setIncludeChannelIdentity(next);
              persistPrefs({ includeChannelIdentity: next });
              resetFeedback();
            }}
            style={[styles.toggleChip, effectiveIncludeChannelIdentity && styles.toggleChipActive]}
          >
            <Compass
              size={14}
              color={effectiveIncludeChannelIdentity ? palette.live : palette.quiet}
              strokeWidth={2}
            />
            <Text
              style={[
                styles.toggleText,
                styles.faRtl,
                effectiveIncludeChannelIdentity && styles.toggleTextActive,
              ]}
            >
              تزریق هوشمند هویت کانال{isFullProductionWorkflow ? ' (قفل اجباری)' : ''}
            </Text>
          </PressableFeedback>

          <PressableFeedback
            accessibilityRole="switch"
            accessibilityState={{
              checked: effectiveIncludeCosyVoicePlan,
              disabled: isFullProductionWorkflow,
            }}
            onPress={() => {
              if (isFullProductionWorkflow) return;
              const next = !includeCosyVoicePlan;
              setIncludeCosyVoicePlan(next);
              persistPrefs({ includeCosyVoicePlan: next });
              resetFeedback();
            }}
            style={[styles.toggleChip, effectiveIncludeCosyVoicePlan && styles.toggleChipActive]}
          >
            <Volume2
              size={14}
              color={effectiveIncludeCosyVoicePlan ? palette.live : palette.quiet}
              strokeWidth={2}
            />
            <Text
              style={[
                styles.toggleText,
                styles.faRtl,
                effectiveIncludeCosyVoicePlan && styles.toggleTextActive,
              ]}
            >
              پروفایل CosyVoice 3 ({built.embeddedCosyVoiceCodes.join('·')})
              {isFullProductionWorkflow ? ' (قفل اجباری)' : ''}
            </Text>
          </PressableFeedback>
        </View>
        {isFullProductionWorkflow && (
          <Text style={[styles.toneHint, styles.faRtl]}>
            در حالت تولید کامل ویدئو (پیش‌فرض)، هویت کانال V2.1، کدهای A–Q و خروجی دقیق ۲ فایل متنی
            اجباری هستند.
          </Text>
        )}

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
                persistPrefs({ pillar: 'auto' });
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
                    persistPrefs({ pillar: p.id });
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
                persistPrefs({ narrativeMode: 'auto' });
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
                    persistPrefs({ narrativeMode: nm.id });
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
                    persistPrefs({ productionLevel: lv.id });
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
        <View style={styles.optionsRow}>
          <PressableFeedback
            accessibilityRole="switch"
            accessibilityState={{ checked: requireWebVerification }}
            onPress={() => {
              const next = !requireWebVerification;
              setRequireWebVerification(next);
              persistPrefs({ requireWebVerification: next });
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
              const next: PersianOutputStyle = persianStyle === 'natural' ? 'faithful' : 'natural';
              setPersianStyle(next);
              persistPrefs({ persianStyle: next });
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
      {!isManualMode && geminiResult && (
        <View
          style={[
            styles.noticeBox,
            { borderColor: palette.liveBorder, backgroundColor: palette.liveSoft },
          ]}
        >
          <CheckCircle2 size={15} color={palette.live} strokeWidth={2} />
          <Text style={[styles.noticeText, styles.faRtl, { color: palette.live }]}>
            {displayFaText(
              `پرامپت متصل به تحقیق تأییدشده ${geminiResult.providerUsed === 'groq' ? 'Groq' : 'Gemini'} (${geminiResult.modelUsed}) — تغییر تنظیمات پایین پرامپت را آنی به‌روز می‌کند.`,
            )}
          </Text>
        </View>
      )}
      {!isManualMode && !geminiResult && (
        <View style={styles.noticeBox}>
          <Sparkles size={15} color={palette.nebula} strokeWidth={2} />
          <Text style={[styles.noticeText, styles.faRtl]}>
            تحقیق آفلاین خودکار غیرفعال است؛ این پرامپت فعلاً بر اساس عنوان پروژه ساخته شده است. برای
            دریافت مرجع‌های ممیزی‌شده یوتیوب، رادار، پایتون اسکات، آنالیز کانال و منابع زنده وب علمی
            دکمه «تحقیق هوشمند» را بزنید.
          </Text>
        </View>
      )}
      {isManualMode && built.isEmpty && (
        <View style={styles.noticeBox}>
          <AlertCircle size={15} color={palette.amber} strokeWidth={2} />
          <Text style={[styles.noticeText, styles.faRtl]}>
            هنوز توضیح یا موضوع مشخصی وارد نشده؛ پرامپت بر پایه عنوان پروژه و استاندارد کانال آماده
            شده است.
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
                  <View style={[styles.lenChip, styles.lenChipActive]}>
                    <Text style={[styles.lenText, styles.faRtl, styles.lenTextActive]}>
                      خروجی تأییدشده تحقیق هوشمند
                    </Text>
                  </View>
                )}
                <Text style={styles.previewCount}>
                  {activePreviewWords.toLocaleString()}w · {activePreviewChars.toLocaleString()}c
                </Text>
              </>
            ) : (
              <Text style={[styles.previewCount, styles.faRtl]}>
                بررسی آفلاین + تحلیل عمیق هوشمند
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
              {effectiveIncludeCosyVoicePlan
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
                    {geminiScriptBusy ? 'در حال تحلیل عمیق…' : 'تحلیل عمیق با هوش مصنوعی'}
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
            {effectiveIncludeCosyVoicePlan && (
              <View style={{ gap: 6 }}>
                <View style={styles.checkerActionsRow}>
                  <PressableFeedback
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
                  </PressableFeedback>
                  {cosyPairInput.trim().length > 0 && (
                    <PressableFeedback
                      accessibilityRole="button"
                      onPress={() => setCosyPairInput('')}
                      style={styles.lenChip}
                    >
                      <Text style={[styles.lenText, styles.faRtl]}>پاک کردن فایل جفت</Text>
                    </PressableFeedback>
                  )}
                </View>
                {(showCosyPairInput || cosyPairInput.trim().length > 0) && (
                  <TextInput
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
            {!!geminiScriptError && <ErrorBanner>{geminiScriptError}</ErrorBanner>}
            {twoFileConsistency && (
              <View
                style={[
                  styles.checkerScoreCard,
                  {
                    borderColor: twoFileConsistency.ok ? palette.liveBorder : palette.dangerBorder,
                    backgroundColor: twoFileConsistency.ok ? palette.liveSoft : palette.dangerSoft,
                  },
                ]}
              >
                <View style={styles.checkerScoreTop}>
                  <Text
                    style={[
                      styles.auditScore,
                      { color: twoFileConsistency.ok ? palette.live : palette.danger },
                    ]}
                  >
                    {twoFileConsistency.ok
                      ? 'هم‌ترازی دو فایل: تأییدشده'
                      : `ناهماهنگی دو فایل (${twoFileConsistency.issues.length} مورد)`}
                  </Text>
                  <Text style={[styles.checkerMetricsText, styles.faRtl]}>
                    {displayFaText(
                      `بخش CosyVoice: ${twoFileConsistency.cosySectionCount} · جمله‌ها: ${twoFileConsistency.cosySentenceCount}/${twoFileConsistency.cleanSentenceCount} · منطبق: ${twoFileConsistency.matchedSentenceCount} · [PAUSE]: ${twoFileConsistency.pauseTagCount}`,
                    )}
                  </Text>
                </View>
                <Text style={[styles.checkerVerdictText, styles.faRtl]}>
                  {displayFaText(twoFileConsistency.summaryFa)}
                </Text>
                {twoFileConsistency.issues.map((issue) => (
                  <View key={issue.id} style={styles.checkerFinding}>
                    <View style={styles.auditRow}>
                      {issue.severity === 'critical' ? (
                        <AlertCircle size={14} color={palette.danger} strokeWidth={2} />
                      ) : (
                        <AlertTriangle size={14} color={palette.amber} strokeWidth={2} />
                      )}
                      <Text style={[styles.checkerFindingTitle, styles.faRtl]}>
                        {displayFaText(issue.titleFa)}
                      </Text>
                    </View>
                    <Text style={[styles.checkerFindingDetail, styles.faRtl]}>
                      {displayFaText(issue.detailFa)}
                    </Text>
                    {issue.examples.length > 0 && (
                      <Text style={[styles.checkerExampleText, styles.enLtr]}>
                        {issue.examples.join('  ·  ')}
                      </Text>
                    )}
                  </View>
                ))}
              </View>
            )}
            {activeGeminiScriptAudit && (
              <View style={styles.checkerResults}>
                <View style={styles.extractionBanner}>
                  <View style={styles.extractionBannerTextCol}>
                    <Text style={[styles.extractionTitle, styles.faRtl]}>
                      {displayFaText(
                        `تحلیل هوشمند (${activeGeminiScriptAudit.modelUsed}) — امتیاز ${activeGeminiScriptAudit.overallScore}/100`,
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
                        ? 'پرامپت اصلاح کپی شد'
                        : 'کپی پرامپت اصلاح جراحی'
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
            groqConfigured={groqConfigured}
            groqStatus={groqStatus}
            aiProviderMode={aiProviderMode}
            accessibilityLabel="Configure AI Research API keys in Settings"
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
    geminiHighlightCard: {
      marginTop: 4,
      padding: 10,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.nebulaBorder,
      backgroundColor: palette.nebulaSoft,
      gap: 4,
    },
    geminiHighlightTitle: {
      color: palette.text,
      fontSize: 11.5,
      fontWeight: '700',
      lineHeight: 16,
    },
    geminiHighlightSummary: {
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
