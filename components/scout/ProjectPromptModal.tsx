import * as Clipboard from 'expo-clipboard';
import { Button, PressableFeedback } from 'heroui-native';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  BarChart3,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Globe,
  Languages,
  Newspaper,
  Radar,
  RefreshCw,
  Share2,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  I18nManager,
  Modal,
  Platform,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { Action, displayFaText, ErrorBanner, hasPersianScript } from '@/components/scout/DeskUI';
import { getCachedArticle } from '@/lib/scout/article-reader';
import type { Story } from '@/lib/scout/feed';
import {
  runAutonomousProjectResearch,
  type LiveResearchProgress,
  type LiveResearchSummary,
} from '@/lib/scout/live-project-research';
import { useNews, useSaved } from '@/lib/scout/news-store';
import { collectOfflineProjectIntel } from '@/lib/scout/offline-prompt-intel';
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
  type PromptWorkflow,
  type ShortPromptLength,
} from '@/lib/scout/project-prompt';
import { auditEnglishScriptForHumanAndTts } from '@/lib/scout/humanizer-audit';
import {
  EMPTY_VOICE_CARD,
  hasVoiceCardContent,
  loadCreatorVoiceCard,
  saveCreatorVoiceCard,
  VOICE_CARD_PRESETS,
  type CreatorVoiceCard,
} from '@/lib/scout/voice-card';
import { useResearch } from '@/lib/scout/research-store';
import type {
  GlossaryEntry,
  ItemAnnotation,
  ResearchProject,
  TimestampNote,
} from '@/lib/scout/research-utils';
import { faFont, type ScoutPalette } from '@/lib/scout/theme';
import { createThemedStyles, useScoutPalette, useThemeMode } from '@/lib/scout/use-theme';
import type { Video } from '@/lib/scout/youtube';
import {
  getCachedVideoTranscript,
  type VideoTranscriptBundle,
} from '@/lib/scout/youtube-transcripts';

type PreviewTab = 'main' | 'persian' | 'check';
type CopyTarget = 'main' | 'persian' | 'fix' | null;

interface ProjectPromptModalProps {
  visible: boolean;
  project: ResearchProject;
  stories: Story[];
  videos: Video[];
  annotations: Record<string, ItemAnnotation>;
  timestampNotes: Record<string, TimestampNote[]>;
  glossary: GlossaryEntry[];
  onClose: () => void;
}

export function ProjectPromptModal({
  visible,
  project,
  stories,
  videos,
  annotations,
  timestampNotes,
  glossary,
  onClose,
}: ProjectPromptModalProps) {
  const palette = useScoutPalette();
  const styles = getStyles(useThemeMode());
  const { height: windowHeight } = useWindowDimensions();
  const cardMaxHeight = Math.min(Math.round(windowHeight * 0.92), Math.max(360, windowHeight - 28));
  const previewMaxHeight = Math.max(150, Math.round(cardMaxHeight * 0.34));

  const [mode, setMode] = useState<ProjectPromptMode>('long');
  const [tone, setTone] = useState<ProjectPromptTone>('scientific');
  const [audienceDepth, setAudienceDepth] = useState<PromptAudienceDepth>('broad');
  const [longLength, setLongLength] = useState<LongPromptLength>('12-15m');
  const [shortLength, setShortLength] = useState<ShortPromptLength>('45-60s');
  const [requireWebVerification, setRequireWebVerification] = useState(true);
  const [includeOfflineNewsIntel, setIncludeOfflineNewsIntel] = useState(true);
  const [includeRadarIntel, setIncludeRadarIntel] = useState(true);
  const [includeChannelIntel, setIncludeChannelIntel] = useState(true);
  const [customFocus, setCustomFocus] = useState('');
  const [workflow, setWorkflow] = useState<PromptWorkflow>('single');
  const [selectedAngle, setSelectedAngle] = useState('');
  const [persianStyle, setPersianStyle] = useState<PersianOutputStyle>('natural');
  const [voiceCard, setVoiceCard] = useState<CreatorVoiceCard>(EMPTY_VOICE_CARD);
  const [voiceExpanded, setVoiceExpanded] = useState(false);
  const [voiceSavedFlash, setVoiceSavedFlash] = useState(false);
  const [advancedExpanded, setAdvancedExpanded] = useState(false);
  const [auditExpanded, setAuditExpanded] = useState(false);
  const [previewTab, setPreviewTab] = useState<PreviewTab>('main');
  const [cachedArticles, setCachedArticles] = useState<Record<string, CachedArticleSnippet>>({});
  const [liveByProject, setLiveByProject] = useState<
    Record<string, { stories: Story[]; summary: LiveResearchSummary | null; error: string }>
  >({});
  const [videoTranscripts, setVideoTranscripts] = useState<Record<string, VideoTranscriptBundle>>(
    {},
  );
  const [liveRunningProjectId, setLiveRunningProjectId] = useState<string | null>(null);
  const [liveProgress, setLiveProgress] = useState<LiveResearchProgress | null>(null);
  const [copiedTarget, setCopiedTarget] = useState<CopyTarget>(null);
  const [copyError, setCopyError] = useState('');
  const [scriptCheckInput, setScriptCheckInput] = useState('');
  const mountedRef = useRef(true);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const voiceSavedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const liveAbortRef = useRef<AbortController | null>(null);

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
  const setProjectLiveCache = useResearch((s) => s.setProjectLiveCache);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      if (voiceSavedTimerRef.current) clearTimeout(voiceSavedTimerRef.current);
      liveAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!visible) return undefined;
    let cancelled = false;
    void loadCreatorVoiceCard().then((loaded) => {
      if (!cancelled && mountedRef.current) setVoiceCard(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, [visible]);

  const currentLiveState = liveByProject[project.id];
  const persistedLiveState = projectLiveCache[project.id];
  const liveStories = useMemo(
    () => currentLiveState?.stories ?? persistedLiveState?.stories ?? [],
    [currentLiveState?.stories, persistedLiveState?.stories],
  );
  const liveSummary = currentLiveState?.summary ?? persistedLiveState?.summary ?? null;
  const liveError = currentLiveState?.error ?? '';
  const liveRunning = liveRunningProjectId === project.id;

  const activeVideoTranscripts = useMemo(
    () => (visible ? videoTranscripts : {}),
    [videoTranscripts, visible],
  );

  const offlineIntel = useMemo(() => {
    if (!visible) return null;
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
      videoTranscripts: activeVideoTranscripts,
      lastRadarSearch,
      radarHistory,
      lastPythonScout,
      lastChannelAnalysis,
      lastSearch,
    });
  }, [
    activeVideoTranscripts,
    annotations,
    customFocus,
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
    videos,
    visible,
    youtubeDeskStories,
  ]);

  const storiesToHydrate = useMemo(() => {
    if (!visible) return [];
    const seen = new Set<string>();
    const out: Story[] = [];
    for (const s of stories) {
      if (s.id && !seen.has(s.id)) {
        seen.add(s.id);
        out.push(s);
      }
    }
    for (const m of offlineIntel?.matchedSpaceStories ?? []) {
      if (m.story.id && !seen.has(m.story.id)) {
        seen.add(m.story.id);
        out.push(m.story);
      }
    }
    return out;
  }, [offlineIntel, stories, visible]);

  const videoIdsKey = useMemo(() => {
    if (!visible) return '';
    const seen = new Set<string>();
    const ids: string[] = [];
    for (const v of videos) {
      if (v.id && !seen.has(v.id)) {
        seen.add(v.id);
        ids.push(v.id);
      }
    }
    for (const c of offlineIntel?.radarIntel?.topCandidates ?? []) {
      if (c.id && !seen.has(c.id)) {
        seen.add(c.id);
        ids.push(c.id);
      }
    }
    for (const r of offlineIntel?.pythonScoutIntel?.topRows ?? []) {
      if (r.videoId && !seen.has(r.videoId)) {
        seen.add(r.videoId);
        ids.push(r.videoId);
      }
    }
    for (const sv of offlineIntel?.searchIntel?.topVideos ?? []) {
      if (sv.id && !seen.has(sv.id)) {
        seen.add(sv.id);
        ids.push(sv.id);
      }
    }
    return ids.join(',');
  }, [offlineIntel, videos, visible]);

  // Load any already-cached offline full article texts from SQLite (zero network calls).
  useEffect(() => {
    if (!visible || storiesToHydrate.length === 0) {
      return undefined;
    }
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
            // Silently ignore individual cache read misses; prompt still uses story summary/body.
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
  }, [storiesToHydrate, visible]);

  // Load any already-cached YouTube transcripts & chapters from AsyncStorage (zero network calls).
  useEffect(() => {
    if (!visible || !videoIdsKey) {
      return undefined;
    }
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
            // Ignore cache read misses.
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
  }, [videoIdsKey, visible]);

  const activeCachedArticles = useMemo(
    () => (visible && storiesToHydrate.length > 0 ? cachedArticles : {}),
    [cachedArticles, storiesToHydrate.length, visible],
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
        videoTranscripts: activeVideoTranscripts,
        liveResearchSummary: liveSummary,
        offlineIntel,
        includeOfflineNewsIntel,
        includeRadarIntel,
        includeChannelIntel,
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
      }),
    [
      activeCachedArticles,
      activeTargetLength,
      activeVideoTranscripts,
      annotations,
      audienceDepth,
      customFocus,
      glossary,
      includeChannelIntel,
      includeOfflineNewsIntel,
      includeRadarIntel,
      liveSummary,
      mode,
      offlineIntel,
      persianStyle,
      project,
      requireWebVerification,
      selectedAngle,
      stories,
      timestampNotes,
      tone,
      videos,
      voiceCard,
      workflow,
    ],
  );

  const activeModeMeta = PROMPT_MODES.find((entry) => entry.id === mode) ?? PROMPT_MODES[0];
  const activeToneMeta = PROMPT_TONES.find((entry) => entry.id === tone) ?? PROMPT_TONES[0];

  const activePreviewText = previewTab === 'main' ? built.prompt : built.persianAuditPrompt;
  const activePreviewChars = activePreviewText.length;
  const activePreviewWords = activePreviewText.trim()
    ? activePreviewText.trim().split(/\s+/).length
    : 0;

  const scriptAudit = useMemo(
    () =>
      previewTab === 'check' && scriptCheckInput.trim()
        ? auditEnglishScriptForHumanAndTts(scriptCheckInput)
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

  const handleCopyText = async (target: 'main' | 'persian' | 'fix') => {
    setCopyError('');
    const text =
      target === 'main'
        ? built.prompt
        : target === 'persian'
          ? built.persianAuditPrompt
          : (scriptAudit?.targetedFixPrompt ?? '');
    if (!text) return;
    try {
      await Clipboard.setStringAsync(text);
      if (!mountedRef.current) return;
      setCopiedTarget(target);
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setCopiedTarget(null);
      }, 2200);
    } catch {
      if (mountedRef.current) {
        setCopyError('کپی متن انجام نشد. دوباره تلاش کنید.');
      }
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

  const handleStartLiveResearch = async () => {
    if (liveRunningProjectId) {
      liveAbortRef.current?.abort();
      liveAbortRef.current = null;
    }
    const targetProjectId = project.id;
    const controller = new AbortController();
    liveAbortRef.current = controller;
    resetFeedback();
    setLiveByProject((prev) => ({
      ...prev,
      [targetProjectId]: {
        stories: prev[targetProjectId]?.stories ?? [],
        summary: prev[targetProjectId]?.summary ?? null,
        error: '',
      },
    }));
    setLiveRunningProjectId(targetProjectId);
    setLiveProgress({
      stage: 'query',
      messageFa: 'شروع تحقیق خودکار داخلی…',
      progressPct: 5,
    });

    try {
      const res = await runAutonomousProjectResearch(
        {
          project,
          stories,
          videos,
          annotations,
          glossary,
          customFocus,
        },
        {
          signal: controller.signal,
          onProgress: (prog) => {
            if (mountedRef.current && !controller.signal.aborted) {
              setLiveProgress(prog);
            }
          },
        },
      );
      if (!mountedRef.current || controller.signal.aborted) return;
      if (Object.keys(res.cachedArticlesPatch).length > 0) {
        setCachedArticles((prev) => ({ ...prev, ...res.cachedArticlesPatch }));
      }
      if (Object.keys(res.transcripts).length > 0) {
        setVideoTranscripts((prev) => ({ ...prev, ...res.transcripts }));
      }
      setLiveByProject((prev) => ({
        ...prev,
        [targetProjectId]: {
          stories: res.liveStories,
          summary: res.summary,
          error: '',
        },
      }));
      setProjectLiveCache(targetProjectId, {
        stories: res.liveStories,
        summary: res.summary,
        savedAt: Date.now(),
      });
      setIncludeOfflineNewsIntel(true);
      setIncludeRadarIntel(true);
      setIncludeChannelIntel(true);
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        if (mountedRef.current) setLiveProgress(null);
        return;
      }
      if (mountedRef.current) {
        setLiveByProject((prev) => ({
          ...prev,
          [targetProjectId]: {
            stories: prev[targetProjectId]?.stories ?? [],
            summary: prev[targetProjectId]?.summary ?? null,
            error: 'تحقیق زنده کامل نشد. اتصال اینترنت را بررسی کن و دوباره امتحان کن.',
          },
        }));
      }
    } finally {
      if (liveAbortRef.current === controller) {
        liveAbortRef.current = null;
      }
      if (mountedRef.current) {
        setLiveRunningProjectId((prev) => (prev === targetProjectId ? null : prev));
      }
    }
  };

  const handleCancelLiveResearch = () => {
    liveAbortRef.current?.abort();
    liveAbortRef.current = null;
    setLiveRunningProjectId(null);
    setLiveProgress(null);
  };

  const handleClose = () => {
    liveAbortRef.current?.abort();
    liveAbortRef.current = null;
    setLiveRunningProjectId(null);
    setLiveProgress(null);
    resetFeedback();
    onClose();
  };

  const summaryBits: string[] = [`${built.storyCount} خبر`, `${built.videoCount} ویدئو`];
  if (built.cachedArticleCount > 0) {
    summaryBits.push(`${built.cachedArticleCount} متن کامل مقاله`);
  }
  if (built.transcriptVideoCount > 0) {
    summaryBits.push(`${built.transcriptVideoCount} زیرنویس ویدئو`);
  }
  if (built.offlineIntelSummary.liveMatchCount > 0) {
    summaryBits.push(`${built.offlineIntelSummary.liveMatchCount} خبر زنده علمی`);
  }
  if (built.offlineIntelSummary.matchedSpaceCount > 0) {
    summaryBits.push(`${built.offlineIntelSummary.matchedSpaceCount} خبر هم‌موضوع`);
  }
  if (built.offlineIntelSummary.gapCount > 0) {
    summaryBits.push(`${built.offlineIntelSummary.gapCount} شکاف محتوا`);
  }
  if (built.offlineIntelSummary.radarVideoCount > 0) {
    summaryBits.push(`${built.offlineIntelSummary.radarVideoCount} ویدئوی رادار`);
  }
  if (built.offlineIntelSummary.pythonRowCount > 0) {
    summaryBits.push(`${built.offlineIntelSummary.pythonRowCount} ردیف پایتون`);
  }
  if (built.offlineIntelSummary.channelVideoCount > 0) {
    summaryBits.push(`${built.offlineIntelSummary.channelVideoCount} ویدئوی تحلیل کانال`);
  }
  if (built.offlineIntelSummary.searchVideoCount > 0) {
    summaryBits.push(`${built.offlineIntelSummary.searchVideoCount} ویدئوی سرچ یوتیوب`);
  }
  if (built.noteCount > 0) summaryBits.push(`${built.noteCount} یادداشت`);
  if (built.quoteCount > 0) summaryBits.push(`${built.quoteCount} نقل‌قول`);
  if (built.timestampCount > 0) summaryBits.push(`${built.timestampCount} تایم‌استمپ`);
  if (built.glossaryCount > 0) summaryBits.push(`${built.glossaryCount} واژه تخصصی`);
  if (built.audit.verifiedUrlCount > 0) {
    summaryBits.push(`${built.audit.verifiedUrlCount} لینک تأییدشده`);
  }

  const newsIntelCount =
    (offlineIntel?.counts.matchedSpaceCount ?? 0) +
    (offlineIntel?.counts.gapCount ?? 0) +
    (offlineIntel?.counts.youtubeUpdateCount ?? 0);
  const radarIntelCount =
    (offlineIntel?.counts.radarVideoCount ?? 0) +
    (offlineIntel?.counts.pythonRowCount ?? 0) +
    (offlineIntel?.counts.searchVideoCount ?? 0);
  const channelIntelCount = offlineIntel?.counts.channelVideoCount ?? 0;
  const hasAnyLocalSource = newsIntelCount > 0 || radarIntelCount > 0 || channelIntelCount > 0;
  const brainSynthesis = offlineIntel?.brainSynthesis ?? null;
  const brainVerdictFa =
    brainSynthesis?.formatVerdict === 'long'
      ? 'اولویت سناریوی بلند'
      : brainSynthesis?.formatVerdict === 'short'
        ? 'اولویت Shorts'
        : 'ترکیب بلند + Shorts';

  const titleIsFa = hasPersianScript(project.name);
  const auditToneColor =
    built.audit.readinessLevel === 'strong'
      ? palette.live
      : built.audit.readinessLevel === 'moderate'
        ? palette.amber
        : palette.danger;
  const auditBorderColor =
    built.audit.readinessLevel === 'strong'
      ? palette.liveBorder
      : built.audit.readinessLevel === 'moderate'
        ? palette.amberBorder
        : palette.dangerBorder;
  const auditBgColor =
    built.audit.readinessLevel === 'strong'
      ? palette.liveSoft
      : built.audit.readinessLevel === 'moderate'
        ? palette.amberSoft
        : palette.dangerSoft;

  const unresolvedGapsCount = built.audit.gaps.filter((g) => !g.resolved).length;

  return (
    <Modal
      visible={visible}
      animationType="fade"
      transparent
      onShow={resetFeedback}
      onRequestClose={handleClose}
    >
      <View style={styles.backdrop}>
        <PressableFeedback
          accessibilityRole="button"
          accessibilityLabel="بستن پنجره ساخت پرامپت"
          onPress={handleClose}
          style={StyleSheet.absoluteFill}
        />
        <View style={[styles.card, { maxHeight: cardMaxHeight, flexShrink: 1 }]}>
          <View style={styles.header}>
            <View style={styles.iconBadge}>
              <Sparkles size={16} color={palette.nebula} strokeWidth={2} />
            </View>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.title, styles.faRtl]}>موتور پرامپت وایرال یوتیوب</Text>
              <Text numberOfLines={1} style={[styles.subtitle, titleIsFa && styles.faRtl]}>
                {titleIsFa ? displayFaText(project.name) : project.name}
              </Text>
            </View>
            <Button
              isIconOnly
              variant="secondary"
              size="sm"
              onPress={handleClose}
              accessibilityLabel="بستن"
              style={styles.closeBtn}
            >
              <X size={16} color={palette.text} strokeWidth={2} />
            </Button>
          </View>

          <ScrollView
            style={styles.bodyScroll}
            contentContainerStyle={styles.bodyContent}
            nestedScrollEnabled
            keyboardShouldPersistTaps="handled"
          >
            <Text style={[styles.metaSummary, styles.faRtl]}>{summaryBits.join(' · ')}</Text>

            <PressableFeedback
              accessibilityRole="button"
              accessibilityState={{ expanded: auditExpanded }}
              onPress={() => setAuditExpanded((prev) => !prev)}
              style={[
                styles.auditCard,
                { borderColor: auditBorderColor, backgroundColor: auditBgColor },
              ]}
            >
              <View style={styles.auditTop}>
                <ShieldCheck size={15} color={auditToneColor} strokeWidth={2} />
                <Text style={[styles.auditScore, { color: auditToneColor }]}>
                  {built.audit.readinessScore}/100
                </Text>
                <Text style={[styles.auditLabel, styles.faRtl, { color: auditToneColor }]}>
                  {built.audit.readinessLabelFa}
                </Text>
                {auditExpanded ? (
                  <ChevronUp size={15} color={auditToneColor} strokeWidth={2} />
                ) : (
                  <ChevronDown size={15} color={auditToneColor} strokeWidth={2} />
                )}
              </View>
              {!auditExpanded && unresolvedGapsCount > 0 && (
                <Text style={[styles.auditSub, styles.faRtl]}>
                  {unresolvedGapsCount} شکاف داده شناسایی شد (برای دیدن چک‌لیست ضربه بزن — همگی داخل
                  پرامپت درج می‌شوند).
                </Text>
              )}
              {auditExpanded && (
                <View style={styles.auditList}>
                  {built.audit.gaps.map((gap) => (
                    <View key={gap.id} style={styles.auditRow}>
                      {gap.resolved ? (
                        <CheckCircle2 size={13} color={palette.live} strokeWidth={2} />
                      ) : (
                        <AlertTriangle
                          size={13}
                          color={gap.severity === 'critical' ? palette.danger : palette.amber}
                          strokeWidth={2}
                        />
                      )}
                      <Text style={[styles.auditRowText, styles.faRtl]}>{gap.labelFa}</Text>
                    </View>
                  ))}
                </View>
              )}
            </PressableFeedback>

            <View style={styles.liveBox}>
              <View style={styles.liveHeaderRow}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={[styles.liveTitle, styles.faRtl]}>
                    تحقیق زنده و تکمیل پرامپت (بدون API هوش مصنوعی)
                  </Text>
                  <Text style={[styles.liveSubtitle, styles.faRtl]}>
                    خودکار اخبار NASA/arXiv، متن کامل مقالات، اسکن رادار/پایتون، تحلیل کانال و
                    زیرنویس ویدئوها را می‌گیرد.
                  </Text>
                </View>
                {liveRunning ? (
                  <PressableFeedback
                    accessibilityRole="button"
                    accessibilityLabel="توقف تحقیق زنده"
                    onPress={handleCancelLiveResearch}
                    style={[styles.liveBtn, styles.liveBtnStop]}
                  >
                    <X size={13} color={palette.danger} strokeWidth={2.2} />
                    <Text style={[styles.liveBtnText, styles.faRtl, { color: palette.danger }]}>
                      توقف
                    </Text>
                  </PressableFeedback>
                ) : (
                  <PressableFeedback
                    accessibilityRole="button"
                    accessibilityLabel="شروع تحقیق زنده و تکمیل پرامپت"
                    onPress={() => void handleStartLiveResearch()}
                    style={[styles.liveBtn, styles.liveBtnStart]}
                  >
                    {liveSummary ? (
                      <RefreshCw size={13} color={palette.nebula} strokeWidth={2.1} />
                    ) : (
                      <Radar size={13} color={palette.nebula} strokeWidth={2.1} />
                    )}
                    <Text style={[styles.liveBtnText, styles.faRtl, { color: palette.nebula }]}>
                      {liveSummary ? 'به‌روزرسانی تحقیق' : 'تحقیق خودکار'}
                    </Text>
                  </PressableFeedback>
                )}
              </View>

              {liveRunning && liveProgress && (
                <View style={styles.liveProgressWrap}>
                  <View style={styles.liveProgressTop}>
                    <ActivityIndicator size="small" color={palette.nebula} />
                    <Text style={[styles.liveProgressText, styles.faRtl]}>
                      {liveProgress.messageFa}
                    </Text>
                    <Text style={styles.liveProgressPct}>{liveProgress.progressPct}%</Text>
                  </View>
                  <View style={styles.liveTrack}>
                    <View
                      style={[
                        styles.liveFill,
                        { width: `${Math.max(6, Math.min(100, liveProgress.progressPct))}%` },
                      ]}
                    />
                  </View>
                </View>
              )}

              {!liveRunning && liveSummary && (
                <View style={styles.liveSummaryWrap}>
                  <View style={styles.liveSummaryRow}>
                    <CheckCircle2 size={13} color={palette.live} strokeWidth={2} />
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text numberOfLines={1} style={[styles.liveQueryText, styles.enLtr]}>
                        Query: {liveSummary.topicQuery}
                      </Text>
                      <Text style={[styles.liveSummaryText, styles.faRtl]}>
                        {displayFaText(
                          `${liveSummary.liveNewsCount} خبر زنده · ${liveSummary.fullArticlesCount} مقاله کامل · ${liveSummary.transcriptCount} زیرنویس · ${liveSummary.chapterVideoCount} فصل · ${liveSummary.commentVideoCount} کامنت` +
                            (liveSummary.channelAnalyzedTitle
                              ? ` · کانال ${liveSummary.channelAnalyzedTitle}`
                              : ''),
                        )}
                      </Text>
                    </View>
                  </View>
                  {liveSummary.warnings.map((w) => (
                    <Text key={w} style={[styles.liveWarnText, styles.faRtl]}>
                      {displayFaText(`• ${w}`)}
                    </Text>
                  ))}
                </View>
              )}

              {!liveRunning && !!liveError && (
                <Text style={[styles.liveErrorText, styles.faRtl]}>{liveError}</Text>
              )}
            </View>

            <View style={styles.group}>
              <View style={styles.groupHead}>
                <Text style={[styles.groupLabel, styles.faRtl]}>روش گرفتن خروجی</Text>
                <Text style={[styles.groupHint, styles.faRtl]}>
                  {workflow === 'single'
                    ? 'همه چیز یک‌جا: تیتر + تامنیل + سناریو'
                    : workflow === 'phase1'
                      ? 'اول ۳ تیتر و قلاب بگیر تا یکی را انتخاب کنی'
                      : 'تیتر برنده مرحله ۱ را بده تا فقط سناریوی کامل بنویسد'}
                </Text>
              </View>
              <View style={styles.chipRow}>
                {(
                  [
                    { id: 'single', label: '۱ پرامپت (یک‌جا)' },
                    { id: 'phase1', label: 'مرحله ۱: اول تیتر/ایده' },
                    { id: 'phase2', label: 'مرحله ۲: نوشتن سناریو' },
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
                      style={[styles.chip, selected && styles.chipActive]}
                    >
                      <Text
                        numberOfLines={1}
                        style={[styles.chipText, styles.faRtl, selected && styles.chipTextActive]}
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

            <View style={styles.group}>
              <View style={styles.groupHead}>
                <Text style={[styles.groupLabel, styles.faRtl]}>نوع خروجی</Text>
                <Text style={[styles.groupHint, styles.faRtl]}>{activeModeMeta.hint}</Text>
              </View>
              <View style={styles.chipRow}>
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
                      style={[styles.chip, selected && styles.chipActive]}
                    >
                      <Text
                        numberOfLines={1}
                        style={[styles.chipText, styles.faRtl, selected && styles.chipTextActive]}
                      >
                        {entry.label}
                      </Text>
                    </PressableFeedback>
                  );
                })}
              </View>
            </View>

            <PressableFeedback
              accessibilityRole="button"
              accessibilityState={{ expanded: advancedExpanded }}
              onPress={() => setAdvancedExpanded((prev) => !prev)}
              style={styles.advancedToggle}
            >
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[styles.advancedTitle, styles.faRtl]}>
                  تنظیمات دقیق‌تر (لحن، مخاطب، منابع، کارت صدا)
                </Text>
                <Text numberOfLines={1} style={[styles.advancedSummary, styles.faRtl]}>
                  {displayFaText(
                    `${activeToneMeta.label} · ${AUDIENCE_DEPTH_OPTIONS.find((o) => o.id === audienceDepth)?.label ?? ''}` +
                      (mode === 'long' || mode === 'short' ? ` · ${activeTargetLength}` : '') +
                      (hasVoiceCardContent(voiceCard) ? ' · صدای کانال فعال' : ''),
                  )}
                </Text>
              </View>
              {advancedExpanded ? (
                <ChevronUp size={16} color={palette.accent} strokeWidth={2} />
              ) : (
                <ChevronDown size={16} color={palette.accent} strokeWidth={2} />
              )}
            </PressableFeedback>

            {advancedExpanded && (
              <View style={styles.advancedBody}>
                <View style={styles.group}>
                  <Text style={[styles.groupLabel, styles.faRtl]}>لحن انگلیسی یوتیوب (۸ سبک)</Text>
                  <View style={styles.chipRow}>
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
                          style={[styles.toneChip, selected && styles.toneChipActive]}
                        >
                          <Text
                            numberOfLines={1}
                            style={[
                              styles.toneText,
                              styles.faRtl,
                              selected && styles.toneTextActive,
                            ]}
                          >
                            {entry.label}
                          </Text>
                        </PressableFeedback>
                      );
                    })}
                  </View>
                  <Text style={[styles.toneHint, styles.faRtl]}>{activeToneMeta.shortHint}</Text>
                </View>

                <View style={styles.group}>
                  <Text style={[styles.groupLabel, styles.faRtl]}>سطح مخاطب و عمق علمی</Text>
                  <View style={styles.chipRow}>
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
                          style={[styles.lenChip, selected && styles.lenChipActive]}
                        >
                          <Text
                            numberOfLines={1}
                            style={[styles.lenText, styles.faRtl, selected && styles.lenTextActive]}
                          >
                            {opt.label}
                          </Text>
                        </PressableFeedback>
                      );
                    })}
                  </View>
                </View>

                {(mode === 'long' || mode === 'short') && (
                  <View style={styles.group}>
                    <Text style={[styles.groupLabel, styles.faRtl]}>مدت هدف ویدئو</Text>
                    <View style={styles.chipRow}>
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
                                style={[styles.lenChip, selected && styles.lenChipActive]}
                              >
                                <Text
                                  numberOfLines={1}
                                  style={[
                                    styles.lenText,
                                    styles.faRtl,
                                    selected && styles.lenTextActive,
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
                                style={[styles.lenChip, selected && styles.lenChipActive]}
                              >
                                <Text
                                  numberOfLines={1}
                                  style={[
                                    styles.lenText,
                                    styles.faRtl,
                                    selected && styles.lenTextActive,
                                  ]}
                                >
                                  {opt.label}
                                </Text>
                              </PressableFeedback>
                            );
                          })}
                    </View>
                  </View>
                )}

                <View style={styles.group}>
                  <View style={styles.groupHead}>
                    <Text style={[styles.groupLabel, styles.faRtl]}>
                      داده‌های آفلاین برنامه (۰ مصرف سهمیه API)
                    </Text>
                  </View>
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
                          style={[
                            styles.toggleChip,
                            includeOfflineNewsIntel && styles.toggleChipActive,
                          ]}
                        >
                          <Newspaper
                            size={13}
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
                            size={13}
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
                          style={[
                            styles.toggleChip,
                            includeChannelIntel && styles.toggleChipActive,
                          ]}
                        >
                          <BarChart3
                            size={13}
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
                      هنوز کش آفلاین خبری یا رادار/تحلیل کانالی در حافظه نیست؛ یک بار تب‌های خبر، سرچ
                      یا رادار را باز کنی خودکار به مغز پرامپت اضافه می‌شوند.
                    </Text>
                  )}
                  {brainSynthesis && brainSynthesis.activeEngines.length > 0 && (
                    <Text style={[styles.toneHint, styles.faRtl]}>
                      {displayFaText(
                        `جمع‌بندی مغز برنامه (${brainSynthesis.activeEngines.length} موتور فعال): ${brainVerdictFa}` +
                          (brainSynthesis.provenHookWords.length > 0
                            ? ` · الگوهای برنده: ${brainSynthesis.provenHookWords.slice(0, 4).join('، ')}`
                            : ''),
                      )}
                    </Text>
                  )}
                </View>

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
                      size={13}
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
                    <Languages size={13} color={palette.accent} strokeWidth={2} />
                    <Text style={[styles.langBadgeText, styles.faRtl]}>
                      {persianStyle === 'natural'
                        ? 'پیام ۲: فارسی گوش‌پسند'
                        : 'پیام ۲: ترجمه وفادار'}
                    </Text>
                  </PressableFeedback>
                </View>

                <View style={styles.group}>
                  <Text style={[styles.groupLabel, styles.faRtl]}>
                    زاویه یا درخواست دلخواه (اختیاری)
                  </Text>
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

                <View style={styles.voiceBox}>
                  <PressableFeedback
                    accessibilityRole="button"
                    accessibilityState={{ expanded: voiceExpanded }}
                    onPress={() => setVoiceExpanded((prev) => !prev)}
                    style={styles.voiceHeader}
                  >
                    <Text style={[styles.voiceTitle, styles.faRtl]}>
                      کارت صدای کانال (اختیاری — لحن متنی و آماده TTS)
                      {hasVoiceCardContent(voiceCard) ? ' · فعال' : ''}
                    </Text>
                    {voiceExpanded ? (
                      <ChevronUp size={14} color={palette.secondary} strokeWidth={2} />
                    ) : (
                      <ChevronDown size={14} color={palette.secondary} strokeWidth={2} />
                    )}
                  </PressableFeedback>
                  {voiceExpanded && (
                    <View style={styles.voiceFields}>
                      <Text style={[styles.toneHint, styles.faRtl]}>
                        این بخش فقط متنی است (نیازی به ضبط صدا نیست) — کمک می‌کند متن انگلیسی شبیه
                        سبک بیان تو و آماده صداگذاری هوش مصنوعی شود، یا یکی از سبک‌های آماده را بزن:
                      </Text>
                      <View style={styles.chipRow}>
                        {VOICE_CARD_PRESETS.map((preset) => {
                          const isActive =
                            voiceCard.sampleHook.trim() === preset.card.sampleHook.trim();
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
                                style={[
                                  styles.toneText,
                                  styles.faRtl,
                                  isActive && styles.toneTextActive,
                                ]}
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
                              if (voiceSavedTimerRef.current)
                                clearTimeout(voiceSavedTimerRef.current);
                              voiceSavedTimerRef.current = setTimeout(() => {
                                if (mountedRef.current) setVoiceSavedFlash(false);
                              }, 1800);
                            });
                          }}
                          style={[styles.lenChip, voiceSavedFlash && styles.lenChipActive]}
                        >
                          <Text
                            style={[
                              styles.lenText,
                              styles.faRtl,
                              voiceSavedFlash && styles.lenTextActive,
                            ]}
                          >
                            {voiceSavedFlash ? 'ذخیره شد' : 'ذخیره'}
                          </Text>
                        </PressableFeedback>
                      </View>
                    </View>
                  )}
                </View>
              </View>
            )}

            {built.isEmpty && (
              <View style={styles.noticeBox}>
                <AlertCircle size={14} color={palette.amber} strokeWidth={2} />
                <Text style={[styles.noticeText, styles.faRtl]}>
                  هنوز خبر یا ویدئویی به این پروژه متصل نیست؛ پرامپت از عنوان پروژه نقشه پژوهش و
                  زاویه وایرال اولیه می‌سازد.
                </Text>
              </View>
            )}

            {built.isLarge && (
              <View style={styles.noticeBox}>
                <AlertCircle size={14} color={palette.amber} strokeWidth={2} />
                <Text style={[styles.noticeText, styles.faRtl]}>
                  این پرامپت پرحجم است ({built.charCount.toLocaleString()} کاراکتر). برای نتیجه
                  دقیق‌تر آن را به مدلی با حافظه بلند بدهید.
                </Text>
              </View>
            )}

            <View style={styles.previewWrap}>
              <View style={styles.previewHead}>
                <View style={styles.previewTabs}>
                  <PressableFeedback
                    accessibilityRole="tab"
                    accessibilityState={{ selected: previewTab === 'main' }}
                    onPress={() => setPreviewTab('main')}
                    style={[styles.previewTab, previewTab === 'main' && styles.previewTabActive]}
                  >
                    <Text
                      style={[
                        styles.previewTabText,
                        styles.faRtl,
                        previewTab === 'main' && styles.previewTabTextActive,
                      ]}
                    >
                      پرامپت اصلی (انگلیسی)
                    </Text>
                  </PressableFeedback>
                  <PressableFeedback
                    accessibilityRole="tab"
                    accessibilityState={{ selected: previewTab === 'persian' }}
                    onPress={() => setPreviewTab('persian')}
                    style={[styles.previewTab, previewTab === 'persian' && styles.previewTabActive]}
                  >
                    <Text
                      style={[
                        styles.previewTabText,
                        styles.faRtl,
                        previewTab === 'persian' && styles.previewTabTextActive,
                      ]}
                    >
                      ترجمه و چک فارسی
                    </Text>
                  </PressableFeedback>
                  <PressableFeedback
                    accessibilityRole="tab"
                    accessibilityState={{ selected: previewTab === 'check' }}
                    onPress={() => setPreviewTab('check')}
                    style={[styles.previewTab, previewTab === 'check' && styles.previewTabActive]}
                  >
                    <Text
                      style={[
                        styles.previewTabText,
                        styles.faRtl,
                        previewTab === 'check' && styles.previewTabTextActive,
                      ]}
                    >
                      تست خروجی AI
                    </Text>
                  </PressableFeedback>
                </View>
                {previewTab !== 'check' && (
                  <Text style={styles.previewCount}>
                    {activePreviewWords.toLocaleString()}w · {activePreviewChars.toLocaleString()}c
                  </Text>
                )}
              </View>
              {previewTab === 'check' ? (
                <View style={styles.checkerBody}>
                  <Text style={[styles.toneHint, styles.faRtl]}>
                    سناریوی انگلیسی تولیدشده را اینجا بچسبان تا برنامه بدون اینترنت بوی هوش مصنوعی و
                    آمادگی خواندن توسط AI صداگذاری (TTS) را تست کند:
                  </Text>
                  <View style={styles.checkerActionsRow}>
                    <PressableFeedback
                      accessibilityRole="button"
                      onPress={() => void handlePasteScriptFromClipboard()}
                      style={styles.lenChip}
                    >
                      <Text style={[styles.lenText, styles.faRtl]}>چسباندن از کلیپ‌بورد</Text>
                    </PressableFeedback>
                    {scriptCheckInput.trim().length > 0 && (
                      <PressableFeedback
                        accessibilityRole="button"
                        onPress={() => {
                          setScriptCheckInput('');
                          resetFeedback();
                        }}
                        style={styles.lenChip}
                      >
                        <Text style={[styles.lenText, styles.faRtl]}>پاک کردن</Text>
                      </PressableFeedback>
                    )}
                  </View>
                  <TextInput
                    value={scriptCheckInput}
                    onChangeText={(val) => {
                      setScriptCheckInput(val);
                      resetFeedback();
                    }}
                    placeholder="Paste the generated English YouTube script here..."
                    placeholderTextColor={palette.quiet}
                    multiline
                    textAlignVertical="top"
                    style={[styles.checkerInput, styles.enLtr]}
                  />
                  {scriptAudit && (
                    <View style={styles.checkerResults}>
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
                            لحن انسانی: {scriptAudit.humanScore} · آمادگی صداگذاری TTS:{' '}
                            {scriptAudit.ttsScore}
                          </Text>
                        </View>
                        <Text style={[styles.checkerVerdictText, styles.faRtl]}>
                          {scriptAudit.verdictLabelFa} ({scriptAudit.wordCount} کلمه · میانگین{' '}
                          {scriptAudit.avgWordsPerSentence} کلمه در جمله)
                        </Text>
                      </View>
                      {scriptAudit.findings.map((finding) => (
                        <View key={finding.id} style={styles.checkerFinding}>
                          <View style={styles.auditRow}>
                            {finding.severity === 'critical' ? (
                              <AlertCircle size={13} color={palette.danger} strokeWidth={2} />
                            ) : finding.severity === 'warning' ? (
                              <AlertTriangle size={13} color={palette.amber} strokeWidth={2} />
                            ) : (
                              <CheckCircle2 size={13} color={palette.accent} strokeWidth={2} />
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
                      {!!scriptAudit.targetedFixPrompt && (
                        <Action
                          title={
                            copiedTarget === 'fix'
                              ? 'دستور اصلاح کپی شد'
                              : 'کپی دستور اصلاح خودکار همین ایرادها'
                          }
                          primary={copiedTarget !== 'fix'}
                          onPress={() => void handleCopyText('fix')}
                          icon={
                            copiedTarget === 'fix' ? (
                              <Check size={14} color={palette.live} strokeWidth={2.2} />
                            ) : (
                              <Copy size={14} color={palette.black} strokeWidth={2} />
                            )
                          }
                        />
                      )}
                    </View>
                  )}
                </View>
              ) : (
                <ScrollView
                  style={[styles.previewScroll, { maxHeight: previewMaxHeight }]}
                  contentContainerStyle={styles.previewContent}
                  nestedScrollEnabled
                >
                  <Text
                    selectable
                    style={[
                      styles.previewText,
                      previewTab === 'persian' ? styles.faRtl : styles.enLtr,
                    ]}
                  >
                    {previewTab === 'persian'
                      ? displayFaText(activePreviewText)
                      : activePreviewText}
                  </Text>
                </ScrollView>
              )}
            </View>
          </ScrollView>

          {!!copyError && <ErrorBanner>{copyError}</ErrorBanner>}

          <View style={styles.footer}>
            <Action
              title={
                copiedTarget === 'main'
                  ? 'کپی شد'
                  : workflow === 'phase1'
                    ? 'کپی مرحله ۱ (تیتر)'
                    : workflow === 'phase2'
                      ? 'کپی مرحله ۲ (سناریو)'
                      : 'کپی پرامپت اصلی'
              }
              primary={copiedTarget !== 'main'}
              onPress={() => void handleCopyText('main')}
              icon={
                copiedTarget === 'main' ? (
                  <Check size={14} color={palette.live} strokeWidth={2.2} />
                ) : (
                  <Copy size={14} color={palette.black} strokeWidth={2} />
                )
              }
            />
            <Action
              title={copiedTarget === 'persian' ? 'کپی شد' : 'ترجمه و چک فارسی'}
              onPress={() => void handleCopyText('persian')}
              icon={
                copiedTarget === 'persian' ? (
                  <Check size={14} color={palette.live} strokeWidth={2.2} />
                ) : (
                  <Languages size={14} color={palette.accent} strokeWidth={2} />
                )
              }
            />
            {Platform.OS !== 'web' && previewTab !== 'check' && (
              <Action
                title="اشتراک"
                onPress={() => void handleShare()}
                icon={<Share2 size={14} color={palette.secondary} strokeWidth={1.9} />}
              />
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const getStyles = createThemedStyles((palette: ScoutPalette) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: palette.isObsidian ? 'rgba(0, 0, 0, 0.86)' : 'rgba(2, 4, 10, 0.82)',
      justifyContent: 'center',
      padding: 12,
    },
    card: {
      width: '100%',
      maxWidth: 580,
      alignSelf: 'center',
      backgroundColor: palette.panel,
      borderRadius: 22,
      borderWidth: 1,
      borderColor: palette.lineStrong,
      borderTopColor: palette.specular,
      padding: 16,
      gap: 11,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    iconBadge: {
      width: 34,
      height: 34,
      borderRadius: 11,
      backgroundColor: palette.nebulaSoft,
      borderWidth: 1,
      borderColor: palette.nebulaBorder,
      alignItems: 'center',
      justifyContent: 'center',
    },
    title: {
      color: palette.text,
      fontSize: 15.5,
      fontWeight: '700',
    },
    subtitle: {
      color: palette.quiet,
      fontSize: 12,
      fontWeight: '600',
    },
    closeBtn: {
      width: 32,
      height: 32,
      borderRadius: 10,
      backgroundColor: palette.raised,
      borderColor: palette.line,
      borderWidth: 1,
    },
    bodyScroll: {
      flexGrow: 0,
      flexShrink: 1,
    },
    bodyContent: {
      gap: 11,
      paddingHorizontal: 2,
      paddingBottom: 4,
    },
    metaSummary: {
      color: palette.secondary,
      fontSize: 11.5,
      backgroundColor: palette.surfaceSoft,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.line,
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    auditCard: {
      borderRadius: 12,
      borderWidth: 1,
      paddingHorizontal: 10,
      paddingVertical: 8,
      gap: 6,
    },
    auditTop: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    auditScore: {
      fontSize: 12,
      fontWeight: '800',
      fontVariant: ['tabular-nums'],
    },
    auditLabel: {
      flex: 1,
      fontSize: 11.5,
      fontWeight: '700',
    },
    auditSub: {
      color: palette.secondary,
      fontSize: 11,
      lineHeight: 16,
    },
    auditList: {
      gap: 5,
      paddingTop: 4,
      borderTopWidth: 1,
      borderTopColor: palette.line,
    },
    auditRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 6,
    },
    auditRowText: {
      flex: 1,
      color: palette.faText,
      fontSize: 11,
      lineHeight: 16,
    },
    liveBox: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.nebulaBorder,
      backgroundColor: palette.nebulaSoft,
      paddingHorizontal: 10,
      paddingVertical: 9,
      gap: 7,
    },
    liveHeaderRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    liveTitle: {
      color: palette.text,
      fontSize: 12,
      fontWeight: '700',
    },
    liveSubtitle: {
      color: palette.secondary,
      fontSize: 10.5,
      lineHeight: 15,
    },
    liveBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      borderRadius: 10,
      borderWidth: 1,
      paddingHorizontal: 10,
      paddingVertical: 7,
    },
    liveBtnStart: {
      borderColor: palette.nebulaBorder,
      backgroundColor: palette.panel,
    },
    liveBtnStop: {
      borderColor: palette.dangerBorder,
      backgroundColor: palette.dangerSoft,
    },
    liveBtnText: {
      fontSize: 11.5,
      fontWeight: '700',
    },
    liveProgressWrap: {
      gap: 5,
    },
    liveProgressTop: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    liveProgressText: {
      flex: 1,
      color: palette.faText,
      fontSize: 11,
    },
    liveProgressPct: {
      color: palette.nebula,
      fontSize: 11,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
    },
    liveTrack: {
      height: 4,
      borderRadius: 2,
      backgroundColor: palette.raised,
      overflow: 'hidden',
    },
    liveFill: {
      height: 4,
      borderRadius: 2,
      backgroundColor: palette.nebula,
    },
    liveSummaryWrap: {
      gap: 4,
      paddingTop: 4,
      borderTopWidth: 1,
      borderTopColor: palette.line,
    },
    liveSummaryRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 6,
    },
    liveQueryText: {
      color: palette.secondary,
      fontSize: 10.5,
      fontWeight: '600',
    },
    liveSummaryText: {
      color: palette.live,
      fontSize: 11,
      lineHeight: 16,
      fontWeight: '600',
    },
    liveWarnText: {
      color: palette.amber,
      fontSize: 10.5,
      lineHeight: 15,
    },
    liveErrorText: {
      color: palette.danger,
      fontSize: 11,
      lineHeight: 16,
    },
    group: {
      gap: 5,
    },
    groupHead: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      flexWrap: 'wrap',
    },
    groupLabel: {
      color: palette.quiet,
      fontSize: 11.5,
      fontWeight: '700',
    },
    groupHint: {
      color: palette.nebula,
      fontSize: 11,
      fontWeight: '600',
    },
    chipRow: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      flexWrap: 'wrap',
      gap: 6,
    },
    chip: {
      borderRadius: 11,
      borderWidth: 1,
      borderColor: palette.line,
      backgroundColor: palette.raised,
      paddingHorizontal: 10,
      paddingVertical: 7,
    },
    chipActive: {
      borderColor: palette.nebulaBorder,
      backgroundColor: palette.nebulaSoft,
    },
    chipText: {
      color: palette.secondary,
      fontSize: 12,
      fontWeight: '600',
    },
    chipTextActive: {
      color: palette.nebula,
      fontWeight: '700',
    },
    toneChip: {
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.line,
      backgroundColor: palette.surfaceSoft,
      paddingHorizontal: 9,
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
      fontSize: 11,
      lineHeight: 16,
    },
    lenChip: {
      borderRadius: 9,
      borderWidth: 1,
      borderColor: palette.line,
      backgroundColor: palette.surfaceSoft,
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    lenChipActive: {
      borderColor: palette.liveBorder,
      backgroundColor: palette.liveSoft,
    },
    lenText: {
      color: palette.secondary,
      fontSize: 11.5,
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
      gap: 6,
    },
    toggleChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      borderRadius: 9,
      borderWidth: 1,
      borderColor: palette.line,
      backgroundColor: palette.surfaceSoft,
      paddingHorizontal: 9,
      paddingVertical: 6,
    },
    toggleChipActive: {
      borderColor: palette.liveBorder,
      backgroundColor: palette.liveSoft,
    },
    toggleText: {
      color: palette.secondary,
      fontSize: 11,
      fontWeight: '600',
    },
    toggleTextActive: {
      color: palette.live,
      fontWeight: '700',
    },
    langBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      borderRadius: 9,
      borderWidth: 1,
      borderColor: palette.accentBorder,
      backgroundColor: palette.accentSoft,
      paddingHorizontal: 9,
      paddingVertical: 6,
    },
    langBadgeText: {
      color: palette.accent,
      fontSize: 11,
      fontWeight: '700',
    },
    focusInput: {
      minHeight: 38,
      borderRadius: 11,
      borderWidth: 1,
      borderColor: palette.lineStrong,
      backgroundColor: palette.raised,
      paddingHorizontal: 10,
      paddingVertical: 7,
      color: palette.text,
      fontSize: 12,
    },
    multilineFocusInput: {
      minHeight: 56,
      maxHeight: 110,
      lineHeight: 18,
    },
    multilineFocusInputLarge: {
      minHeight: 112,
      maxHeight: 190,
      lineHeight: 18,
    },
    voiceBox: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.line,
      backgroundColor: palette.surfaceSoft,
      paddingHorizontal: 10,
      paddingVertical: 8,
      gap: 7,
    },
    voiceHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    voiceTitle: {
      flex: 1,
      color: palette.secondary,
      fontSize: 11.5,
      fontWeight: '600',
    },
    voiceFields: {
      gap: 6,
    },
    voiceSaveRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    advancedToggle: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.lineStrong,
      backgroundColor: palette.surfaceSoft,
      paddingHorizontal: 11,
      paddingVertical: 9,
    },
    advancedTitle: {
      color: palette.text,
      fontSize: 12,
      fontWeight: '700',
    },
    advancedSummary: {
      color: palette.secondary,
      fontSize: 11,
    },
    advancedBody: {
      gap: 10,
      paddingTop: 2,
    },
    noticeBox: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 8,
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.amberBorder,
      backgroundColor: palette.amberSoft,
    },
    noticeText: {
      flex: 1,
      color: palette.amber,
      fontSize: 11,
      lineHeight: 17,
    },
    previewWrap: {
      borderRadius: 14,
      borderWidth: 1,
      borderColor: palette.lineStrong,
      backgroundColor: palette.raised,
      overflow: 'hidden',
    },
    previewHead: {
      flexDirection: 'column',
      alignItems: 'stretch',
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 8,
      borderBottomWidth: 1,
      borderBottomColor: palette.line,
      backgroundColor: palette.surfaceSoft,
    },
    previewTabs: {
      width: '100%',
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 6,
    },
    previewTab: {
      paddingHorizontal: 9,
      paddingVertical: 5,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: palette.line,
      backgroundColor: palette.panel,
    },
    previewTabActive: {
      borderColor: palette.accentBorder,
      backgroundColor: palette.accentSoft,
    },
    previewTabText: {
      color: palette.secondary,
      fontSize: 11,
      fontWeight: '600',
    },
    previewTabTextActive: {
      color: palette.accent,
      fontWeight: '700',
    },
    previewCount: {
      color: palette.quiet,
      fontSize: 10.5,
      fontVariant: ['tabular-nums'],
      alignSelf: 'flex-end',
    },
    previewScroll: {
      flexGrow: 0,
    },
    previewContent: {
      padding: 11,
    },
    previewText: {
      color: palette.faText,
      fontSize: 11.5,
      lineHeight: 19,
    },
    checkerBody: {
      padding: 10,
      gap: 8,
    },
    checkerActionsRow: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      flexWrap: 'wrap',
      gap: 6,
    },
    checkerInput: {
      minHeight: 104,
      maxHeight: 180,
      borderRadius: 11,
      borderWidth: 1,
      borderColor: palette.lineStrong,
      backgroundColor: palette.panel,
      paddingHorizontal: 10,
      paddingVertical: 8,
      color: palette.text,
      fontSize: 12,
      lineHeight: 18,
    },
    checkerResults: {
      gap: 7,
    },
    checkerScoreCard: {
      borderRadius: 11,
      borderWidth: 1,
      paddingHorizontal: 10,
      paddingVertical: 8,
      gap: 4,
    },
    checkerScoreTop: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      justifyContent: 'space-between',
      flexWrap: 'wrap',
      gap: 6,
    },
    checkerMetricsText: {
      color: palette.secondary,
      fontSize: 11,
      fontWeight: '600',
    },
    checkerVerdictText: {
      color: palette.faText,
      fontSize: 11.5,
      fontWeight: '600',
      lineHeight: 17,
    },
    checkerFinding: {
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.line,
      backgroundColor: palette.panel,
      paddingHorizontal: 9,
      paddingVertical: 7,
      gap: 3,
    },
    checkerFindingTitle: {
      flex: 1,
      color: palette.text,
      fontSize: 11.5,
      fontWeight: '700',
    },
    checkerFindingDetail: {
      color: palette.secondary,
      fontSize: 10.5,
      lineHeight: 16,
    },
    checkerExampleText: {
      color: palette.amber,
      fontSize: 10.5,
      lineHeight: 15,
    },
    enLtr: {
      writingDirection: 'ltr',
      textAlign: 'left',
    },
    footer: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'flex-end',
      flexWrap: 'wrap',
      gap: 7,
      paddingTop: 2,
    },
    faRtl: {
      writingDirection: 'rtl',
      textAlign: 'right',
      fontFamily: faFont.regular,
      letterSpacing: 0,
    },
  }),
);
