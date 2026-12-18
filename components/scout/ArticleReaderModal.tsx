import * as Clipboard from 'expo-clipboard';
import { Button, PressableFeedback, Spinner } from 'heroui-native';
import {
  ArrowUpRight,
  Bookmark,
  BookmarkCheck,
  BookOpen,
  Check,
  Clock,
  Copy,
  Highlighter,
  Minus,
  Plus,
  RefreshCw,
  StickyNote,
  X,
} from 'lucide-react-native';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  I18nManager,
  KeyboardAvoidingView,
  Modal,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { SafeAreaView } from '@/components/ui/primitives/SafeAreaView';
import { ErrorBanner, openLink, prettyDate, ui, useDeskUi } from '@/components/scout/DeskUI';
import { NewsStoryImage } from '@/components/scout/NewsStoryImage';
import { fetchFullArticle } from '@/lib/scout/article-reader';
import type { Story } from '@/lib/scout/feed';
import { useSaved } from '@/lib/scout/news-store';
import { useResearch } from '@/lib/scout/research-store';
import { faFont } from '@/lib/scout/theme';
import { createThemedStyles, useScoutPalette } from '@/lib/scout/use-theme';
import { translateArticleText } from '@/lib/scout/translation';

type ReadMode = 'en' | 'both' | 'fa';

const EMPTY_QUOTES: string[] = [];

const displayFa = (text: string) =>
  Platform.OS === 'android' ? text.replace(/^./gm, (first) => `\u200F${first}`) : text;

const estimateMinutes = (paragraphs: string[], fallbackText: string): number => {
  const source = paragraphs.length > 0 ? paragraphs.join(' ') : fallbackText;
  const words = source.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.round(words / 210));
};

const paragraphGapStyle = { height: 14 } as const;
function ParagraphGap() {
  return <View style={paragraphGapStyle} />;
}

export function ArticleReaderModal({
  visible,
  story,
  onClose,
}: {
  visible: boolean;
  story: Story;
  onClose: () => void;
}) {
  if (!visible) return null;
  return <ArticleReaderModalInner key={story.id} visible story={story} onClose={onClose} />;
}

function ArticleReaderModalInner({
  visible,
  story,
  onClose,
}: {
  visible: boolean;
  story: Story;
  onClose: () => void;
}) {
  const palette = useScoutPalette();
  const deskUi = useDeskUi();
  const styles = getStyles(palette.mode);
  const [paragraphs, setParagraphs] = useState<string[]>([]);
  const [loadedStoryId, setLoadedStoryId] = useState<string | null>(null);
  const [faParagraphs, setFaParagraphs] = useState<string[] | null>(null);
  const [faTitle, setFaTitle] = useState('');
  const [readMode, setReadMode] = useState<ReadMode>('en');
  const [loading, setLoading] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [error, setError] = useState('');
  const [fontSize, setFontSize] = useState(16.5);
  const [copied, setCopied] = useState(false);
  const scrollProgress = useSharedValue(0);
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteSavedToast, setNoteSavedToast] = useState(false);

  const progressBarStyle = useAnimatedStyle(() => ({
    width: `${Math.round(scrollProgress.value * 100)}%`,
  }));

  const saved = useSaved((s) => s.idSet.has(story.id));
  const toggleSaved = useSaved((s) => s.toggle);

  const annotationKey = `story:${story.id}`;
  const annotation = useResearch((s) => s.annotations[annotationKey]);
  const setAnnotation = useResearch((s) => s.setAnnotation);
  const toggleStoryQuote = useResearch((s) => s.toggleStoryQuote);

  const [noteDraft, setNoteDraft] = useState(() => annotation?.note ?? '');

  const savedQuotes = annotation?.quotes ?? EMPTY_QUOTES;
  const hasNoteOrQuotes = Boolean(annotation?.note?.trim() || savedQuotes.length > 0);

  const requestIdRef = useRef(0);
  const modeIntentRef = useRef<ReadMode>('en');
  const articleAbortRef = useRef<AbortController | null>(null);
  const translateAbortRef = useRef<AbortController | null>(null);
  const savingStoryRef = useRef(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const noteToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const noteOpenRef = useRef(noteOpen);
  const noteDraftRef = useRef(noteDraft);
  const savedNoteRef = useRef(annotation?.note ?? '');
  const storyRef = useRef(story);
  useLayoutEffect(() => {
    storyRef.current = story;
  }, [story]);
  useEffect(() => {
    noteOpenRef.current = noteOpen;
  }, [noteOpen]);
  useEffect(() => {
    noteDraftRef.current = noteDraft;
  }, [noteDraft]);
  useEffect(() => {
    savedNoteRef.current = annotation?.note ?? '';
  }, [annotation?.note]);

  const isLoadingArticle = loading || (visible && loadedStoryId !== story.id);

  const readMinutes = useMemo(
    () => estimateMinutes(paragraphs, story.body || story.summary || story.title),
    [paragraphs, story.body, story.summary, story.title],
  );

  const paragraphItems = useMemo(() => {
    const counts = new Map<string, number>();
    return paragraphs.map((text, idx) => {
      const base = text.slice(0, 48);
      const seen = counts.get(base) ?? 0;
      counts.set(base, seen + 1);
      return {
        key: seen === 0 ? base : `${base}#${seen}`,
        text,
        idx,
      };
    });
  }, [paragraphs]);

  const commitNoteDraftIfChanged = useCallback(() => {
    if (!noteOpenRef.current) return;
    const clean = noteDraftRef.current.trim();
    if (clean !== savedNoteRef.current.trim()) {
      savedNoteRef.current = clean;
      setAnnotation(annotationKey, { note: clean });
    }
  }, [annotationKey, setAnnotation]);

  const commitNoteRef = useRef(commitNoteDraftIfChanged);
  useEffect(() => {
    commitNoteRef.current = commitNoteDraftIfChanged;
  }, [commitNoteDraftIfChanged]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      commitNoteRef.current();
      articleAbortRef.current?.abort();
      translateAbortRef.current?.abort();
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      if (noteToastTimerRef.current) clearTimeout(noteToastTimerRef.current);
    };
  }, []);

  const handleCloseModal = useCallback(() => {
    commitNoteDraftIfChanged();
    onClose();
  }, [commitNoteDraftIfChanged, onClose]);

  const handleSaveQuote = (text: string) => {
    toggleStoryQuote(story.id, text);
  };

  const handleSaveNote = () => {
    const clean = noteDraftRef.current.trim();
    if (clean !== savedNoteRef.current.trim()) {
      savedNoteRef.current = clean;
      setAnnotation(annotationKey, { note: clean });
    }
    setNoteSavedToast(true);
    if (noteToastTimerRef.current) clearTimeout(noteToastTimerRef.current);
    noteToastTimerRef.current = setTimeout(() => {
      if (mountedRef.current) setNoteSavedToast(false);
    }, 1800);
  };

  const handleToggleSaveStory = async () => {
    if (savingStoryRef.current) return;
    savingStoryRef.current = true;
    try {
      await toggleSaved(story);
    } catch {
      if (mountedRef.current) setError('Could not update saved stories.');
    } finally {
      savingStoryRef.current = false;
    }
  };

  const loadArticle = useCallback(async (force = false) => {
    const targetStory = storyRef.current;
    articleAbortRef.current?.abort();
    const controller = new AbortController();
    articleAbortRef.current = controller;
    const reqId = ++requestIdRef.current;
    setLoading(true);
    setTranslating(false);
    setError('');
    if (force) {
      modeIntentRef.current = 'en';
      setReadMode('en');
      setFaParagraphs(null);
      setFaTitle('');
    }
    try {
      const result = await fetchFullArticle(targetStory, {
        forceRefresh: force,
        signal: controller.signal,
      });
      if (requestIdRef.current !== reqId || controller.signal.aborted) return;
      setParagraphs(result.paragraphs);
      setLoadedStoryId(targetStory.id);
    } catch (err) {
      if (requestIdRef.current !== reqId || controller.signal.aborted) return;
      const fallback = [targetStory.body || targetStory.summary].filter(Boolean);
      setParagraphs(fallback);
      setLoadedStoryId(targetStory.id);
      setError(
        err instanceof Error
          ? `${err.message} Showing feed text instead.`
          : 'Could not extract full article. Showing feed text instead.',
      );
    } finally {
      if (requestIdRef.current === reqId) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!visible) {
      articleAbortRef.current?.abort();
      translateAbortRef.current?.abort();
      return undefined;
    }
    const latestStory = storyRef.current;
    const targetStory =
      latestStory.id === story.id && latestStory.url === story.url
        ? latestStory
        : { ...latestStory, id: story.id, url: story.url };
    articleAbortRef.current?.abort();
    translateAbortRef.current?.abort();
    const controller = new AbortController();
    articleAbortRef.current = controller;
    const reqId = ++requestIdRef.current;
    let active = true;
    void (async () => {
      try {
        const result = await fetchFullArticle(targetStory, {
          forceRefresh: false,
          signal: controller.signal,
        });
        if (!active || requestIdRef.current !== reqId || controller.signal.aborted) return;
        modeIntentRef.current = 'en';
        setReadMode('en');
        setFaTitle('');
        setFaParagraphs(null);
        setTranslating(false);
        setError('');
        scrollProgress.set(0);
        setParagraphs(result.paragraphs);
        setLoadedStoryId(targetStory.id);
      } catch (err) {
        if (!active || requestIdRef.current !== reqId || controller.signal.aborted) return;
        const fallback = [targetStory.body || targetStory.summary].filter(Boolean);
        modeIntentRef.current = 'en';
        setReadMode('en');
        setFaTitle('');
        setFaParagraphs(null);
        setTranslating(false);
        scrollProgress.set(0);
        setParagraphs(fallback);
        setLoadedStoryId(targetStory.id);
        setError(
          err instanceof Error
            ? `${err.message} Showing feed text instead.`
            : 'Could not extract full article. Showing feed text instead.',
        );
      } finally {
        if (active && requestIdRef.current === reqId) {
          setLoading(false);
        }
      }
    })();
    return () => {
      active = false;
      controller.abort();
      translateAbortRef.current?.abort();
      requestIdRef.current += 1;
    };
  }, [visible, story.id, story.url, scrollProgress]);

  const handleSelectMode = async (mode: ReadMode) => {
    modeIntentRef.current = mode;
    if (mode === 'en') {
      setReadMode('en');
      return;
    }
    if (isLoadingArticle || paragraphs.length === 0) return;
    if (faParagraphs && faParagraphs.length > 0) {
      setReadMode(mode);
      return;
    }
    const reqId = requestIdRef.current;
    const targetStoryId = story.id;
    translateAbortRef.current?.abort();
    const controller = new AbortController();
    translateAbortRef.current = controller;
    setTranslating(true);
    setError('');
    try {
      const translated = await translateArticleText(
        targetStoryId,
        story.title,
        paragraphs,
        controller.signal,
      );
      if (
        requestIdRef.current !== reqId ||
        story.id !== targetStoryId ||
        controller.signal.aborted
      ) {
        return;
      }
      setFaTitle(translated.title);
      setFaParagraphs(translated.paragraphs);
      if (modeIntentRef.current === mode) {
        setReadMode(mode);
      }
    } catch (err) {
      if (
        requestIdRef.current !== reqId ||
        story.id !== targetStoryId ||
        controller.signal.aborted
      ) {
        return;
      }
      setError(err instanceof Error ? err.message : 'Could not translate article.');
    } finally {
      if (
        requestIdRef.current === reqId &&
        story.id === targetStoryId &&
        translateAbortRef.current === controller
      ) {
        setTranslating(false);
      }
    }
  };

  const handleScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
      const maxScroll = Math.max(1, contentSize.height - layoutMeasurement.height);
      const ratio = Math.min(1, Math.max(0, contentOffset.y / maxScroll));
      scrollProgress.set(ratio);
    },
    [scrollProgress],
  );

  const handleCopyAll = async () => {
    const copyEn = readMode === 'en' || readMode === 'both';
    const copyFa = readMode !== 'en';
    const titleLines =
      readMode === 'fa' && faTitle
        ? [`# ${faTitle}`]
        : [`# ${story.title}`, copyFa && faTitle ? faTitle : ''];
    const content = [
      ...titleLines,
      `${story.source} · ${prettyDate(story.date)}`,
      '',
      ...paragraphs.map((p, idx) => {
        const fa = faParagraphs?.[idx];
        if (!copyEn && copyFa && fa) return fa;
        if (copyEn && copyFa && fa) return `${p}\n\n${fa}`;
        return p;
      }),
      '',
      `Source: ${story.url}`,
    ]
      .filter(Boolean)
      .join('\n\n');
    try {
      await Clipboard.setStringAsync(content);
      if (!mountedRef.current) return;
      setCopied(true);
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setCopied(false);
      }, 1800);
    } catch {
      if (mountedRef.current) setError('Could not copy article to clipboard.');
    }
  };

  const showEn = readMode === 'en' || readMode === 'both';
  const showFa = (readMode === 'both' || readMode === 'fa') && Boolean(faParagraphs);
  const hasImage = Boolean(story.image || story.imageAlternatives?.length);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      statusBarTranslucent={Platform.OS === 'android'}
      onRequestClose={handleCloseModal}
    >
      <SafeAreaView style={styles.root} edges={['top', 'bottom', 'left', 'right']}>
        {/* Sleek Top Header */}
        <View style={styles.topBar}>
          <View style={styles.topLeft}>
            <BookOpen size={15} color={palette.accent} strokeWidth={2} />
            <Text numberOfLines={1} style={styles.topTitle}>
              {story.source}
            </Text>
            <View style={styles.timeBadge}>
              <Clock size={10.5} color={palette.quiet} strokeWidth={2} />
              <Text style={styles.timeText}>{readMinutes} min</Text>
            </View>
          </View>

          <View style={styles.topRight}>
            <PressableFeedback
              accessibilityRole="button"
              accessibilityLabel={loading ? 'Refreshing full article' : 'Refetch full article'}
              accessibilityState={{ disabled: loading, busy: loading }}
              isDisabled={loading}
              hitSlop={6}
              onPress={() => void loadArticle(true)}
              style={[styles.topIconBtn, loading && { opacity: 0.55 }]}
            >
              {loading ? (
                <Spinner size="sm" color={palette.blue} />
              ) : (
                <RefreshCw size={14.5} color={palette.blue} strokeWidth={2} />
              )}
            </PressableFeedback>
            <PressableFeedback
              accessibilityRole="button"
              accessibilityLabel={saved ? 'Remove from saved' : 'Save story'}
              hitSlop={6}
              onPress={() => void handleToggleSaveStory()}
              style={[styles.topIconBtn, saved && styles.topIconBtnLive]}
            >
              {saved ? (
                <BookmarkCheck size={15.5} color={palette.live} strokeWidth={2} />
              ) : (
                <Bookmark size={15.5} color={palette.live} strokeWidth={1.9} />
              )}
            </PressableFeedback>
            <PressableFeedback
              accessibilityRole="button"
              accessibilityLabel="Toggle article note"
              accessibilityState={{ expanded: noteOpen }}
              hitSlop={6}
              onPress={() => {
                if (!noteOpen) {
                  const currentSaved = annotation?.note ?? '';
                  noteDraftRef.current = currentSaved;
                  setNoteDraft(currentSaved);
                  noteOpenRef.current = true;
                } else {
                  commitNoteDraftIfChanged();
                  noteOpenRef.current = false;
                }
                setNoteOpen((v) => !v);
              }}
              style={[styles.topIconBtn, (noteOpen || hasNoteOrQuotes) && styles.topIconBtnAmber]}
            >
              <StickyNote size={15.5} color={palette.amber} strokeWidth={1.9} />
            </PressableFeedback>
            <Button
              isIconOnly
              variant="secondary"
              size="sm"
              onPress={handleCloseModal}
              accessibilityLabel="Close article reader"
              style={styles.closeBtn}
            >
              <X size={16} color={palette.text} strokeWidth={2} />
            </Button>
          </View>
        </View>

        {/* Continuous Reading Progress Bar */}
        <View style={styles.progressTrack} pointerEvents="none">
          <Animated.View style={[styles.progressFill, progressBarStyle]} />
        </View>

        <KeyboardAvoidingView
          style={{ flex: 1 }}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          {/* Inline Quick Note Drawer */}
          {noteOpen && (
            <View style={styles.noteDrawer}>
              <View style={styles.noteDrawerHeader}>
                <View style={styles.noteDrawerTitleRow}>
                  <StickyNote size={13} color={palette.amber} strokeWidth={2} />
                  <Text style={styles.noteDrawerTitle}>Story note</Text>
                  <Text style={styles.noteDrawerHint}>· Saved in Library → Notes</Text>
                </View>
                <PressableFeedback
                  accessibilityRole="button"
                  accessibilityLabel="Save note"
                  hitSlop={8}
                  onPress={handleSaveNote}
                  style={styles.noteSaveBtn}
                >
                  {noteSavedToast ? (
                    <Check size={12.5} color={palette.live} strokeWidth={2.2} />
                  ) : null}
                  <Text style={[styles.noteSaveText, noteSavedToast && { color: palette.live }]}>
                    {noteSavedToast ? 'Saved' : 'Save'}
                  </Text>
                </PressableFeedback>
              </View>
              <TextInput
                value={noteDraft}
                onChangeText={(next) => {
                  noteDraftRef.current = next;
                  setNoteDraft(next);
                }}
                onEndEditing={commitNoteDraftIfChanged}
                placeholder="Write a key takeaway, hypothesis, or follow-up…"
                placeholderTextColor={palette.quiet}
                multiline
                style={styles.noteInput}
              />
              {savedQuotes.length > 0 && (
                <Text style={styles.quoteCountText}>
                  {savedQuotes.length} {savedQuotes.length === 1 ? 'quote' : 'quotes'} highlighted
                  in this article
                </Text>
              )}
            </View>
          )}

          {/* Main Article Scroll Canvas (virtualized for long bilingual articles) */}
          <FlatList
            style={{ flex: 1 }}
            contentContainerStyle={styles.content}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            onScroll={handleScroll}
            scrollEventThrottle={32}
            data={isLoadingArticle ? [] : paragraphItems}
            keyExtractor={(item) => item.key}
            initialNumToRender={10}
            maxToRenderPerBatch={8}
            windowSize={7}
            removeClippedSubviews={Platform.OS === 'android'}
            ItemSeparatorComponent={ParagraphGap}
            ListHeaderComponent={
              <View style={styles.articleHeader}>
                <View style={styles.metaStrip}>
                  <Text style={styles.metaSource}>{story.source}</Text>
                  <Text style={styles.metaDot}>·</Text>
                  <Text style={styles.metaDate}>{prettyDate(story.date)}</Text>
                  <Text style={styles.metaDot}>·</Text>
                  <Text style={styles.metaDate}>{readMinutes} min read</Text>
                </View>

                {showEn && (
                  <Text
                    selectable
                    style={[
                      styles.articleTitle,
                      { fontSize: fontSize + 6.5, lineHeight: fontSize + 13.5 },
                    ]}
                  >
                    {story.title}
                  </Text>
                )}

                {showFa && !!faTitle && (
                  <Text
                    selectable
                    style={[
                      styles.faTitle,
                      { fontSize: fontSize + 3.5, lineHeight: fontSize + 14 },
                    ]}
                  >
                    {displayFa(faTitle)}
                  </Text>
                )}

                {hasImage && (
                  <View style={styles.heroWrap}>
                    <NewsStoryImage
                      uri={story.image}
                      alternatives={story.imageAlternatives}
                      articleUrl={story.url}
                      featured
                    />
                    {!!story.credit && <Text style={styles.creditText}>Image: {story.credit}</Text>}
                  </View>
                )}

                {!!error && (
                  <ErrorBanner actionLabel="Retry" onAction={() => void loadArticle(true)}>
                    {error}
                  </ErrorBanner>
                )}

                {isLoadingArticle && (
                  <View style={styles.loadingBox}>
                    <Spinner size="md" color={palette.accent} />
                    <Text style={[ui.small, deskUi.small]}>Extracting clean article text…</Text>
                  </View>
                )}
              </View>
            }
            renderItem={({ item: { text: p, idx } }) => {
              const isSavedQuote = savedQuotes.includes(p.trim());
              const faText = faParagraphs?.[idx];
              return (
                <View style={[styles.paraBlock, isSavedQuote && styles.paraBlockHighlighted]}>
                  {showEn && (
                    <Text
                      selectable
                      style={[
                        styles.paraText,
                        { fontSize, lineHeight: Math.round(fontSize * 1.68) },
                      ]}
                    >
                      {p}
                    </Text>
                  )}

                  {showFa && !!faText && (
                    <View style={readMode === 'both' ? styles.faBox : styles.faSoloBox}>
                      <Text
                        selectable
                        style={[
                          styles.faPara,
                          {
                            fontSize: readMode === 'fa' ? fontSize + 0.5 : fontSize - 0.5,
                            lineHeight: Math.round(fontSize * 1.88),
                          },
                        ]}
                      >
                        {displayFa(faText)}
                      </Text>
                    </View>
                  )}

                  <PressableFeedback
                    accessibilityRole="button"
                    accessibilityLabel={
                      isSavedQuote ? 'Remove saved quote' : 'Highlight and save quote to notes'
                    }
                    hitSlop={8}
                    onPress={() => handleSaveQuote(p)}
                    style={styles.quoteSaveRow}
                  >
                    {isSavedQuote ? (
                      <Check size={12} color={palette.live} strokeWidth={2.2} />
                    ) : (
                      <Highlighter size={12} color={palette.quiet} strokeWidth={1.9} />
                    )}
                    <Text style={[styles.quoteSaveText, isSavedQuote && { color: palette.live }]}>
                      {isSavedQuote ? 'Saved in Notes' : 'Highlight quote'}
                    </Text>
                  </PressableFeedback>
                </View>
              );
            }}
          />

          {/* Floating Liquid-Glass Bottom Reader Dock */}
          <View style={styles.bottomDockWrap}>
            <View style={styles.bottomDock}>
              {/* Segmented Language Mode Switcher */}
              <View style={styles.modeSegment}>
                {(['en', 'both', 'fa'] as const).map((mode) => {
                  const active = readMode === mode;
                  const label = mode === 'en' ? 'EN' : mode === 'both' ? 'EN+FA' : 'FA';
                  const isBilingual = mode !== 'en';
                  return (
                    <PressableFeedback
                      key={mode}
                      accessibilityRole="button"
                      accessibilityLabel={`Switch reading mode to ${label}`}
                      accessibilityState={{ selected: active }}
                      hitSlop={{ top: 6, bottom: 6 }}
                      onPress={() => void handleSelectMode(mode)}
                      style={[
                        styles.modePill,
                        active && (isBilingual ? styles.modePillNebula : styles.modePillActive),
                      ]}
                    >
                      {translating && mode !== 'en' && !faParagraphs ? (
                        <Spinner size="sm" color={active ? palette.black : palette.nebula} />
                      ) : (
                        <Text
                          numberOfLines={1}
                          style={[styles.modePillText, active && styles.modePillTextActive]}
                        >
                          {label}
                        </Text>
                      )}
                    </PressableFeedback>
                  );
                })}
              </View>

              {/* Typography & Utility Controls */}
              <View style={styles.dockActions}>
                <PressableFeedback
                  accessibilityRole="button"
                  accessibilityLabel="Decrease font size"
                  hitSlop={6}
                  onPress={() => {
                    setFontSize((s) => Math.max(13.5, s - 1.5));
                  }}
                  style={styles.dockIconBtn}
                >
                  <Minus size={14} color={palette.secondary} strokeWidth={2.1} />
                </PressableFeedback>
                <PressableFeedback
                  accessibilityRole="button"
                  accessibilityLabel="Increase font size"
                  hitSlop={6}
                  onPress={() => {
                    setFontSize((s) => Math.min(23, s + 1.5));
                  }}
                  style={styles.dockIconBtn}
                >
                  <Plus size={14} color={palette.secondary} strokeWidth={2.1} />
                </PressableFeedback>
                <PressableFeedback
                  accessibilityRole="button"
                  accessibilityLabel="Copy article text"
                  hitSlop={6}
                  onPress={() => void handleCopyAll()}
                  style={[styles.dockIconBtn, copied && styles.dockIconBtnActive]}
                >
                  {copied ? (
                    <Check size={14} color={palette.live} strokeWidth={2.2} />
                  ) : (
                    <Copy size={13.5} color={palette.secondary} strokeWidth={1.9} />
                  )}
                </PressableFeedback>
                <PressableFeedback
                  accessibilityRole="button"
                  accessibilityLabel="Open original article on web"
                  hitSlop={6}
                  onPress={() => {
                    setError('');
                    void openLink(story.url).catch((err: unknown) => {
                      if (!mountedRef.current) return;
                      setError(err instanceof Error ? err.message : 'Could not open this link.');
                    });
                  }}
                  style={[styles.dockIconBtn, styles.dockIconBtnBlue]}
                >
                  <ArrowUpRight size={14.5} color={palette.blue} strokeWidth={2} />
                </PressableFeedback>
              </View>
            </View>
          </View>
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

const getStyles = createThemedStyles((p) => ({
  root: {
    flex: 1,
    backgroundColor: p.bg,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: p.panel,
    borderBottomWidth: 1,
    borderBottomColor: p.line,
    gap: 8,
  },
  topLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    minWidth: 0,
  },
  topTitle: {
    color: p.text,
    fontSize: 14.5,
    fontWeight: '700',
    flexShrink: 1,
  },
  timeBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 999,
    backgroundColor: p.surfaceSoft,
    borderWidth: 1,
    borderColor: p.line,
  },
  timeText: {
    color: p.quiet,
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  topRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 0,
  },
  topIconBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: p.surfaceSoft,
    borderWidth: 1,
    borderColor: p.lineStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  topIconBtnLive: {
    backgroundColor: p.liveSoft,
    borderColor: p.liveBorder,
  },
  topIconBtnAmber: {
    backgroundColor: p.amberSoft,
    borderColor: p.amberBorder,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 10,
    backgroundColor: p.raised,
    borderWidth: 1,
    borderColor: p.lineStrong,
  },
  progressTrack: {
    height: 2.5,
    width: '100%',
    backgroundColor: p.surfaceSoft,
  },
  progressFill: {
    height: '100%',
    backgroundColor: p.accent,
  },
  noteDrawer: {
    paddingHorizontal: 14,
    paddingVertical: 12,
    backgroundColor: p.panel,
    borderBottomWidth: 1,
    borderBottomColor: p.amberBorder,
    gap: 8,
  },
  noteDrawerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  noteDrawerTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
    minWidth: 0,
  },
  noteDrawerTitle: {
    color: p.amber,
    fontSize: 13,
    fontWeight: '700',
  },
  noteDrawerHint: {
    color: p.quiet,
    fontSize: 11.5,
    fontWeight: '500',
  },
  noteSaveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: p.accentSoft,
    borderWidth: 1,
    borderColor: p.accentBorder,
  },
  noteSaveText: {
    color: p.accent,
    fontSize: 12,
    fontWeight: '700',
  },
  noteInput: {
    minHeight: 68,
    maxHeight: 140,
    borderRadius: 12,
    backgroundColor: p.raised,
    borderWidth: 1,
    borderColor: p.lineStrong,
    paddingHorizontal: 12,
    paddingVertical: 10,
    color: p.text,
    fontSize: 13.5,
    lineHeight: 20,
    textAlignVertical: 'top',
  },
  quoteCountText: {
    color: p.secondary,
    fontSize: 11.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  content: {
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 96,
    maxWidth: 720,
    width: '100%',
    alignSelf: 'center',
  },
  articleHeader: {
    gap: 14,
    marginBottom: 14,
  },
  metaStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  metaSource: {
    color: p.accent,
    fontSize: 12.5,
    fontWeight: '700',
  },
  metaDot: {
    color: p.quiet,
    fontSize: 12,
  },
  metaDate: {
    color: p.quiet,
    fontSize: 12,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  articleTitle: {
    color: p.text,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  faTitle: {
    color: p.faTitle,
    fontFamily: faFont.bold,
    writingDirection: 'rtl',
    textAlign: I18nManager.isRTL && Platform.OS === 'android' ? 'left' : 'right',
  },
  heroWrap: {
    borderRadius: 16,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: p.line,
    backgroundColor: p.bg,
  },
  creditText: {
    color: p.quiet,
    fontSize: 11,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  loadingBox: {
    paddingVertical: 40,
    alignItems: 'center',
    gap: 12,
  },
  paragraphs: {
    gap: 14,
    marginTop: 4,
  },
  paraBlock: {
    gap: 9,
    padding: 12,
    borderRadius: 14,
    backgroundColor: p.isObsidian ? 'rgba(18, 18, 22, 0.72)' : 'rgba(13, 19, 30, 0.45)',
    borderWidth: 1,
    borderColor: p.line,
  },
  paraBlockHighlighted: {
    backgroundColor: p.accentSoft,
    borderColor: p.accentBorder,
  },
  quoteSaveRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    minHeight: 36,
    paddingVertical: 8,
    paddingHorizontal: 6,
  },
  quoteSaveText: {
    color: p.quiet,
    fontSize: 11.5,
    fontWeight: '600',
  },
  paraText: {
    color: p.text,
    writingDirection: 'ltr',
    textAlign: I18nManager.isRTL && Platform.OS === 'android' ? 'right' : 'left',
  },
  faBox: {
    padding: 13,
    borderRadius: 12,
    backgroundColor: p.raised,
    borderWidth: 1,
    borderColor: p.accentBorder,
  },
  faSoloBox: {
    paddingVertical: 2,
  },
  faPara: {
    color: p.faText,
    fontFamily: faFont.regular,
    writingDirection: 'rtl',
    textAlign: I18nManager.isRTL && Platform.OS === 'android' ? 'left' : 'right',
  },
  bottomDockWrap: {
    position: 'absolute',
    left: 10,
    right: 10,
    bottom: 10,
    alignItems: 'center',
  },
  bottomDock: {
    width: '100%',
    maxWidth: 680,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 7,
    borderRadius: 22,
    backgroundColor: p.glass,
    borderWidth: 1,
    borderColor: p.line,
    borderTopColor: p.specular,
    overflow: 'hidden',
  },
  modeSegment: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    padding: 3,
    borderRadius: 999,
    backgroundColor: p.raised,
    borderWidth: 1,
    borderColor: p.line,
    flexShrink: 1,
  },
  modePill: {
    minWidth: 34,
    height: 30,
    paddingHorizontal: 8,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modePillActive: {
    backgroundColor: p.accent,
  },
  modePillNebula: {
    backgroundColor: p.nebula,
  },
  modePillText: {
    color: p.secondary,
    fontSize: 11,
    fontWeight: '700',
  },
  modePillTextActive: {
    color: p.black,
  },
  dockActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 0,
  },
  dockIconBtn: {
    width: 32,
    height: 32,
    borderRadius: 999,
    backgroundColor: p.surfaceSoft,
    borderWidth: 1,
    borderColor: p.lineStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dockIconBtnActive: {
    backgroundColor: p.liveSoft,
    borderColor: p.liveBorder,
  },
  dockIconBtnBlue: {
    backgroundColor: p.blueSoft,
    borderColor: p.blueBorder,
  },
}));
