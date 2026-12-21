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
  Share2,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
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
import { useNews, useSaved } from '@/lib/scout/news-store';
import { collectOfflineProjectIntel } from '@/lib/scout/offline-prompt-intel';
import {
  buildProjectPrompt,
  LONG_LENGTH_OPTIONS,
  PROMPT_MODES,
  PROMPT_TONES,
  SHORT_LENGTH_OPTIONS,
  type CachedArticleSnippet,
  type LongPromptLength,
  type ProjectPromptMode,
  type ProjectPromptTone,
  type ShortPromptLength,
} from '@/lib/scout/project-prompt';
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

type PreviewTab = 'main' | 'persian';
type CopyTarget = 'main' | 'persian' | null;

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
  const [longLength, setLongLength] = useState<LongPromptLength>('12-15m');
  const [shortLength, setShortLength] = useState<ShortPromptLength>('45-60s');
  const [requireWebVerification, setRequireWebVerification] = useState(true);
  const [includeOfflineNewsIntel, setIncludeOfflineNewsIntel] = useState(true);
  const [includeRadarIntel, setIncludeRadarIntel] = useState(true);
  const [includeChannelIntel, setIncludeChannelIntel] = useState(true);
  const [customFocus, setCustomFocus] = useState('');
  const [auditExpanded, setAuditExpanded] = useState(false);
  const [previewTab, setPreviewTab] = useState<PreviewTab>('main');
  const [cachedArticles, setCachedArticles] = useState<Record<string, CachedArticleSnippet>>({});
  const [copiedTarget, setCopiedTarget] = useState<CopyTarget>(null);
  const [copyError, setCopyError] = useState('');
  const mountedRef = useRef(true);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const spaceDeskStories = useNews((s) => s.space.items);
  const youtubeDeskStories = useNews((s) => s.youtube.items);
  const savedStoriesAll = useSaved((s) => s.items);
  const savedVideosAll = useResearch((s) => s.savedVideos);
  const lastRadarSearch = useResearch((s) => s.lastRadarSearch);
  const radarHistory = useResearch((s) => s.radarHistory);
  const lastPythonScout = useResearch((s) => s.lastPythonScout);
  const lastChannelAnalysis = useResearch((s) => s.lastChannelAnalysis);
  const lastSearch = useResearch((s) => s.lastSearch);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    };
  }, []);

  const offlineIntel = useMemo(() => {
    if (!visible) return null;
    const mergedSpace = [...spaceDeskStories, ...savedStoriesAll];
    return collectOfflineProjectIntel({
      project,
      projectStories: stories,
      projectVideos: videos,
      annotations,
      glossary,
      spaceDeskStories: mergedSpace,
      youtubeDeskStories,
      savedVideos: savedVideosAll,
      lastRadarSearch,
      radarHistory,
      lastPythonScout,
      lastChannelAnalysis,
      lastSearch,
    });
  }, [
    annotations,
    glossary,
    lastChannelAnalysis,
    lastPythonScout,
    lastRadarSearch,
    lastSearch,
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
      if (!cancelled && mountedRef.current) {
        setCachedArticles(next);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [storiesToHydrate, visible]);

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
        offlineIntel,
        includeOfflineNewsIntel,
        includeRadarIntel,
        includeChannelIntel,
        mode,
        tone,
        targetLength: mode === 'long' || mode === 'short' ? activeTargetLength : undefined,
        requireWebVerification,
        customFocus,
      }),
    [
      activeCachedArticles,
      activeTargetLength,
      annotations,
      customFocus,
      glossary,
      includeChannelIntel,
      includeOfflineNewsIntel,
      includeRadarIntel,
      mode,
      offlineIntel,
      project,
      requireWebVerification,
      stories,
      timestampNotes,
      tone,
      videos,
    ],
  );

  const activeModeMeta = PROMPT_MODES.find((entry) => entry.id === mode) ?? PROMPT_MODES[0];
  const activeToneMeta = PROMPT_TONES.find((entry) => entry.id === tone) ?? PROMPT_TONES[0];

  const activePreviewText = previewTab === 'main' ? built.prompt : built.persianAuditPrompt;
  const activePreviewChars = activePreviewText.length;
  const activePreviewWords = activePreviewText.trim()
    ? activePreviewText.trim().split(/\s+/).length
    : 0;

  const resetFeedback = () => {
    setCopiedTarget(null);
    setCopyError('');
    if (copiedTimerRef.current) {
      clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  };

  const handleCopyText = async (target: 'main' | 'persian') => {
    setCopyError('');
    const text = target === 'main' ? built.prompt : built.persianAuditPrompt;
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

  const handleClose = () => {
    resetFeedback();
    onClose();
  };

  const summaryBits: string[] = [`${built.storyCount} خبر`, `${built.videoCount} ویدئو`];
  if (built.cachedArticleCount > 0) {
    summaryBits.push(`${built.cachedArticleCount} متن کامل آفلاین`);
  }
  if (built.offlineIntelSummary.matchedSpaceCount > 0) {
    summaryBits.push(`${built.offlineIntelSummary.matchedSpaceCount} خبر خودکار فضایی`);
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
    (offlineIntel?.counts.radarVideoCount ?? 0) + (offlineIntel?.counts.pythonRowCount ?? 0);
  const channelIntelCount = offlineIntel?.counts.channelVideoCount ?? 0;
  const hasAnyLocalSource = newsIntelCount > 0 || radarIntelCount > 0 || channelIntelCount > 0;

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
                        رادار + پایتون اسکواد ({radarIntelCount})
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
                  هنوز کش آفلاین خبری یا رادار/تحلیل کانالی در حافظه نیست؛ یک بار تب‌های خبر یا رادار
                  را باز کنی خودکار به پرامپت اضافه می‌شوند.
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
              <View style={styles.langBadge}>
                <Languages size={13} color={palette.accent} strokeWidth={2} />
                <Text style={[styles.langBadgeText, styles.faRtl]}>
                  پیام ۱ انگلیسی · پیام ۲ فارسی
                </Text>
              </View>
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
                      پرامپت اصلی (۱۰۰٪ انگلیسی)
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
                      پیام ۲: ممیزی فارسی
                    </Text>
                  </PressableFeedback>
                </View>
                <Text style={styles.previewCount}>
                  {activePreviewWords.toLocaleString()}w · {activePreviewChars.toLocaleString()}c
                </Text>
              </View>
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
                  {previewTab === 'persian' ? displayFaText(activePreviewText) : activePreviewText}
                </Text>
              </ScrollView>
            </View>
          </ScrollView>

          {!!copyError && <ErrorBanner>{copyError}</ErrorBanner>}

          <View style={styles.footer}>
            <Action
              title={copiedTarget === 'main' ? 'کپی شد' : 'کپی پرامپت اصلی'}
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
              title={copiedTarget === 'persian' ? 'کپی شد' : 'پیام ۲ (فارسی)'}
              onPress={() => void handleCopyText('persian')}
              icon={
                copiedTarget === 'persian' ? (
                  <Check size={14} color={palette.live} strokeWidth={2.2} />
                ) : (
                  <Languages size={14} color={palette.accent} strokeWidth={2} />
                )
              }
            />
            {Platform.OS !== 'web' && (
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
      padding: 14,
      gap: 10,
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
      gap: 10,
      paddingBottom: 2,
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
    group: {
      gap: 5,
    },
    groupHead: {
      flexDirection: 'row',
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
      flexDirection: 'row',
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
      flexDirection: 'row',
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
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderBottomWidth: 1,
      borderBottomColor: palette.line,
      backgroundColor: palette.surfaceSoft,
    },
    previewTabs: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    previewTab: {
      paddingHorizontal: 9,
      paddingVertical: 4,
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
