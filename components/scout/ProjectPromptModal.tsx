import * as Clipboard from 'expo-clipboard';
import { Button, PressableFeedback } from 'heroui-native';
import { AlertCircle, Check, Copy, Share2, Sparkles, X } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Modal,
  Platform,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { Action, displayFaText, ErrorBanner, hasPersianScript } from '@/components/scout/DeskUI';
import type { Story } from '@/lib/scout/feed';
import {
  buildProjectPrompt,
  PROMPT_MODES,
  PROMPT_TONES,
  type ProjectPromptMode,
  type ProjectPromptTone,
} from '@/lib/scout/project-prompt';
import type {
  GlossaryEntry,
  ItemAnnotation,
  ResearchProject,
  TimestampNote,
} from '@/lib/scout/research-utils';
import { faFont, type ScoutPalette } from '@/lib/scout/theme';
import { createThemedStyles, useScoutPalette, useThemeMode } from '@/lib/scout/use-theme';
import type { Video } from '@/lib/scout/youtube';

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
  const cardMaxHeight = Math.min(Math.round(windowHeight * 0.88), Math.max(300, windowHeight - 36));
  const previewMaxHeight = Math.max(170, Math.round(cardMaxHeight * 0.44));

  const [mode, setMode] = useState<ProjectPromptMode>('long');
  const [tone, setTone] = useState<ProjectPromptTone>('scientific');
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  const mountedRef = useRef(true);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    };
  }, []);

  const built = useMemo(
    () =>
      buildProjectPrompt({
        project,
        stories,
        videos,
        annotations,
        timestampNotes,
        glossary,
        mode,
        tone,
      }),
    [annotations, glossary, mode, project, stories, timestampNotes, tone, videos],
  );

  const resetFeedback = () => {
    setCopied(false);
    setCopyError('');
    if (copiedTimerRef.current) {
      clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
  };

  const handleSelectMode = (nextMode: ProjectPromptMode) => {
    if (nextMode === mode) return;
    setMode(nextMode);
    resetFeedback();
  };

  const handleSelectTone = (nextTone: ProjectPromptTone) => {
    if (nextTone === tone) return;
    setTone(nextTone);
    resetFeedback();
  };

  const handleCopy = async () => {
    setCopyError('');
    try {
      await Clipboard.setStringAsync(built.prompt);
      if (!mountedRef.current) return;
      setCopied(true);
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setCopied(false);
      }, 2200);
    } catch {
      if (mountedRef.current) {
        setCopyError('کپی پرامپت انجام نشد. دوباره تلاش کنید.');
      }
    }
  };

  const handleShare = async () => {
    setCopyError('');
    try {
      await Share.share({
        message: built.prompt,
        title: `${project.name} — AI Prompt`,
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
  if (built.noteCount > 0) summaryBits.push(`${built.noteCount} یادداشت`);
  if (built.quoteCount > 0) summaryBits.push(`${built.quoteCount} نقل‌قول`);
  if (built.timestampCount > 0) summaryBits.push(`${built.timestampCount} تایم‌استمپ`);
  if (built.glossaryCount > 0) summaryBits.push(`${built.glossaryCount} اصطلاح واژه‌نامه`);

  const titleIsFa = hasPersianScript(project.name);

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
              <Text style={[styles.title, styles.faRtl]}>پرامپت آماده هوش مصنوعی</Text>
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

          <Text style={[styles.metaSummary, styles.faRtl]}>{summaryBits.join(' · ')}</Text>

          <View style={styles.group}>
            <Text style={[styles.groupLabel, styles.faRtl]}>نوع خروجی</Text>
            <View style={styles.chipRow}>
              {PROMPT_MODES.map((entry) => {
                const selected = mode === entry.id;
                return (
                  <PressableFeedback
                    key={entry.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => handleSelectMode(entry.id)}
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
            <Text style={[styles.groupLabel, styles.faRtl]}>لحن نگارش</Text>
            <View style={styles.chipRow}>
              {PROMPT_TONES.map((entry) => {
                const selected = tone === entry.id;
                return (
                  <PressableFeedback
                    key={entry.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    onPress={() => handleSelectTone(entry.id)}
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
          </View>

          {built.isEmpty && (
            <View style={styles.noticeBox}>
              <AlertCircle size={14} color={palette.amber} strokeWidth={2} />
              <Text style={[styles.noticeText, styles.faRtl]}>
                این پروژه هنوز خبر یا ویدئوی متصل ندارد؛ پرامپت فقط بر اساس عنوان و توضیح پروژه
                ساخته می‌شود.
              </Text>
            </View>
          )}

          {built.isLarge && (
            <View style={styles.noticeBox}>
              <AlertCircle size={14} color={palette.amber} strokeWidth={2} />
              <Text style={[styles.noticeText, styles.faRtl]}>
                این پرامپت پرحجم است ({built.charCount.toLocaleString()} کاراکتر). مدل‌های دارای
                حافظه بلند خروجی دقیق‌تری می‌دهند.
              </Text>
            </View>
          )}

          <View style={styles.previewWrap}>
            <View style={styles.previewHead}>
              <Text style={[styles.previewTitle, styles.faRtl]}>پیش‌نمایش پرامپت</Text>
              <Text style={styles.previewCount}>
                {built.wordCount.toLocaleString()} words · {built.charCount.toLocaleString()} chars
              </Text>
            </View>
            <ScrollView
              style={[styles.previewScroll, { maxHeight: previewMaxHeight }]}
              contentContainerStyle={styles.previewContent}
              nestedScrollEnabled
            >
              <Text selectable style={[styles.previewText, styles.faRtl]}>
                {displayFaText(built.prompt)}
              </Text>
            </ScrollView>
          </View>

          {!!copyError && <ErrorBanner>{copyError}</ErrorBanner>}

          <View style={styles.footer}>
            <Action
              title={copied ? 'کپی شد' : 'کپی پرامپت'}
              primary={!copied}
              onPress={() => void handleCopy()}
              icon={
                copied ? (
                  <Check size={14} color={palette.live} strokeWidth={2.2} />
                ) : (
                  <Copy size={14} color={palette.black} strokeWidth={2} />
                )
              }
            />
            {Platform.OS !== 'web' && (
              <Action
                title="اشتراک‌گذاری"
                onPress={() => void handleShare()}
                icon={<Share2 size={14} color={palette.accent} strokeWidth={1.9} />}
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
      backgroundColor: palette.isObsidian ? 'rgba(0, 0, 0, 0.84)' : 'rgba(2, 4, 10, 0.80)',
      justifyContent: 'center',
      padding: 16,
    },
    card: {
      width: '100%',
      maxWidth: 540,
      alignSelf: 'center',
      backgroundColor: palette.panel,
      borderRadius: 22,
      borderWidth: 1,
      borderColor: palette.lineStrong,
      borderTopColor: palette.specular,
      padding: 16,
      gap: 12,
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
      fontSize: 16,
      fontWeight: '700',
    },
    subtitle: {
      color: palette.quiet,
      fontSize: 12.5,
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
    metaSummary: {
      color: palette.secondary,
      fontSize: 12,
      backgroundColor: palette.surfaceSoft,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: palette.line,
      paddingHorizontal: 10,
      paddingVertical: 7,
    },
    group: {
      gap: 6,
    },
    groupLabel: {
      color: palette.quiet,
      fontSize: 11.5,
      fontWeight: '700',
    },
    chipRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 7,
    },
    chip: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.line,
      backgroundColor: palette.raised,
      paddingHorizontal: 12,
      paddingVertical: 8,
    },
    chipActive: {
      borderColor: palette.nebulaBorder,
      backgroundColor: palette.nebulaSoft,
    },
    chipText: {
      color: palette.secondary,
      fontSize: 12.5,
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
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    toneChipActive: {
      borderColor: palette.accentBorder,
      backgroundColor: palette.accentSoft,
    },
    toneText: {
      color: palette.secondary,
      fontSize: 12,
      fontWeight: '600',
    },
    toneTextActive: {
      color: palette.accent,
      fontWeight: '700',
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
      fontSize: 11.5,
      lineHeight: 18,
    },
    previewWrap: {
      borderRadius: 14,
      borderWidth: 1,
      borderColor: palette.lineStrong,
      backgroundColor: palette.raised,
      overflow: 'hidden',
      flexShrink: 1,
    },
    previewHead: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderBottomWidth: 1,
      borderBottomColor: palette.line,
      backgroundColor: palette.surfaceSoft,
    },
    previewTitle: {
      color: palette.text,
      fontSize: 12,
      fontWeight: '700',
    },
    previewCount: {
      color: palette.quiet,
      fontSize: 11,
      fontVariant: ['tabular-nums'],
    },
    previewScroll: {
      flexGrow: 0,
    },
    previewContent: {
      padding: 12,
    },
    previewText: {
      color: palette.faText,
      fontSize: 12.5,
      lineHeight: 20,
    },
    footer: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'flex-end',
      flexWrap: 'wrap',
      gap: 8,
    },
    faRtl: {
      writingDirection: 'rtl',
      textAlign: 'right',
      fontFamily: faFont.regular,
      letterSpacing: 0,
    },
  }),
);
