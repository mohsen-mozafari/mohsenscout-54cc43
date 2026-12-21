import {
  ArrowUpRight,
  Bookmark,
  BookmarkCheck,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Flame,
  FolderPlus,
  Languages,
  MoreHorizontal,
  ShieldCheck,
  Sparkles,
  StickyNote,
} from 'lucide-react-native';
import * as Clipboard from 'expo-clipboard';
import { type ComponentType, memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  I18nManager,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type TextProps,
} from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useRouter } from 'expo-router';
import { type Story } from '@/lib/scout/feed';
import { faFont } from '@/lib/scout/theme';
import { createThemedStyles, useScoutPalette, useThemeMode } from '@/lib/scout/use-theme';
import { useSaved } from '@/lib/scout/news-store';
import { formatStoryBrief, matchingKeywords, useResearch } from '@/lib/scout/research-store';
import {
  cachedTranslation,
  translateStory,
  translationAvailable,
  type Translated,
} from '@/lib/scout/translation';
import { AnnotationEditor } from './AnnotationEditor';
import { ArticleReaderModal } from './ArticleReaderModal';
import { Action, ErrorBanner, openLink, prettyDate, ui, useDeskUi } from './DeskUI';
import { NewsStoryImage } from './NewsStoryImage';
import { ProjectPickerModal } from './ProjectPickerModal';

// React Native Text omits the standard HTML lang prop from its shared type;
// preserve it for React Native Web without changing native rendering.
const TextWithLanguage = Text as ComponentType<TextProps & { lang?: string }>;

// Two modes only: English ('en') and Bilingual ('both')
type LangView = 'en' | 'both';

const displayFa = (text: string) =>
  Platform.OS === 'android' ? text.replace(/^./gm, (first) => `\u200F${first}`) : text;

const EMPTY_STORIES: Story[] = [];

export const NewsCard = memo(function NewsCard(props: {
  story: Story;
  featured?: boolean;
  compact?: boolean;
  library?: boolean;
  trendingSources?: number;
  relatedStories?: Story[];
}) {
  return <NewsCardInner key={props.story.id} {...props} />;
});

function NewsCardInner({
  story,
  featured = false,
  compact = false,
  library = false,
  trendingSources = 0,
  relatedStories = EMPTY_STORIES,
}: {
  story: Story;
  featured?: boolean;
  compact?: boolean;
  library?: boolean;
  trendingSources?: number;
  relatedStories?: Story[];
}) {
  const themeMode = useThemeMode();
  const palette = useScoutPalette();
  const deskUi = useDeskUi();
  const styles = getStyles(themeMode);
  const router = useRouter();
  const [expanded, setExpanded] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [clusterOpen, setClusterOpen] = useState(false);
  const [readerOpen, setReaderOpen] = useState(false);
  const [projectOpen, setProjectOpen] = useState(false);
  const [translated, setTranslated] = useState<Translated>();
  const [langView, setLangView] = useState<LangView>('en');
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [copiedBrief, setCopiedBrief] = useState(false);
  const [error, setError] = useState('');

  const saved = useSaved((state) => state.idSet.has(story.id));
  const store = useSaved((state) => state.toggle);
  const hasNote = useResearch((state) => {
    const ann = state.annotations[`story:${story.id}`];
    return Boolean(ann && (ann.note?.trim() || (ann.quotes && ann.quotes.length > 0)));
  });
  const watchlist = useResearch((state) => state.watchlist);

  const matchedWords = useMemo(() => matchingKeywords(story, watchlist), [story, watchlist]);
  const hasImage = Boolean(story.image || story.imageAlternatives?.length);

  const storyKey = `${story.id}\n${story.title}\n${story.summary}\n${story.body}`;
  const activeKeyRef = useRef(storyKey);
  const mountedRef = useRef(true);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const translateAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      translateAbortRef.current?.abort();
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (activeKeyRef.current !== storyKey) {
      activeKeyRef.current = storyKey;
      translateAbortRef.current?.abort();
      setTranslated(undefined);
      setLangView('en');
      setError('');
      setBusy(false);
    }
  }, [storyKey]);

  const openSource = (url: string) => {
    setError('');
    void openLink(url).catch((e: Error) => {
      if (mountedRef.current) setError(e.message);
    });
  };

  const openReader = () => {
    setReaderOpen(true);
  };

  const translate = async () => {
    setError('');
    if (translated) {
      setLangView((current) => (current === 'en' ? 'both' : 'en'));
      return;
    }
    if (busy) return;
    const requestedKey = storyKey;
    translateAbortRef.current?.abort();
    const controller = new AbortController();
    translateAbortRef.current = controller;
    setBusy(true);
    try {
      const output = await translateStory(story, controller.signal);
      if (
        !mountedRef.current ||
        activeKeyRef.current !== requestedKey ||
        controller.signal.aborted
      ) {
        return;
      }
      setTranslated(output);
      setLangView('both');
    } catch (e) {
      if (
        !mountedRef.current ||
        activeKeyRef.current !== requestedKey ||
        controller.signal.aborted
      ) {
        return;
      }
      setError(e instanceof Error ? e.message : 'Could not translate this story.');
    } finally {
      if (
        mountedRef.current &&
        activeKeyRef.current === requestedKey &&
        translateAbortRef.current === controller
      ) {
        setBusy(false);
      }
    }
  };

  const save = async () => {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      await store(story);
    } catch {
      if (mountedRef.current) setError('Could not change saved stories. Try again.');
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };

  const copyBrief = async () => {
    setError('');
    const requestedKey = storyKey;
    try {
      const currentTranslation =
        translated ?? (await cachedTranslation(story).catch(() => undefined));
      if (!mountedRef.current || activeKeyRef.current !== requestedKey) return;
      const text = formatStoryBrief(story, currentTranslation);
      await Clipboard.setStringAsync(text);
      if (!mountedRef.current || activeKeyRef.current !== requestedKey) return;
      setCopiedBrief(true);
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setCopiedBrief(false);
      }, 1800);
    } catch {
      if (mountedRef.current) setError('Could not copy the research brief.');
    }
  };

  const toggleExpand = () => {
    setExpanded((v) => !v);
  };

  const showFa = langView === 'both' && Boolean(translated);
  const translateLabel = showFa ? 'EN + FA' : 'Bilingual';

  const secondaryActions = moreOpen && (
    <Animated.View entering={FadeIn.duration(140)} style={styles.secondaryActions}>
      <Action
        title="Project"
        tone="nebula"
        onPress={() => setProjectOpen(true)}
        icon={<FolderPlus size={13} color={palette.nebula} strokeWidth={1.85} />}
      />
      <Action
        title={copiedBrief ? 'Copied' : 'Brief'}
        tone={copiedBrief ? 'live' : 'default'}
        onPress={() => void copyBrief()}
        icon={
          copiedBrief ? (
            <Check size={13} color={palette.live} strokeWidth={2} />
          ) : (
            <Copy size={13} color={palette.secondary} strokeWidth={1.85} />
          )
        }
      />
      <Action
        title="Source"
        tone="blue"
        onPress={() => openSource(story.url)}
        icon={<ArrowUpRight size={13} color={palette.blue} strokeWidth={1.85} />}
      />
    </Animated.View>
  );

  if (compact && !library) {
    return (
      <>
        <View style={styles.compactCard}>
          <View style={styles.compactRow}>
            <Pressable
              onPress={openReader}
              accessibilityRole="button"
              accessibilityLabel={`Read ${story.title}`}
              style={({ pressed }) => [styles.compactTextCol, pressed && styles.pressed]}
            >
              <View style={styles.metaRow}>
                <Text numberOfLines={1} style={styles.publisher}>
                  {story.source}
                </Text>
                {story.official && <ShieldCheck size={11} color={palette.accent} strokeWidth={2} />}
                <Text style={[ui.small, deskUi.small]}>· {prettyDate(story.date)}</Text>
                {hasNote && <StickyNote size={11} color={palette.amber} strokeWidth={2} />}
              </View>
              <TextWithLanguage
                accessibilityRole="header"
                lang={Platform.OS === 'web' ? 'en' : undefined}
                numberOfLines={2}
                style={[styles.compactTitle, styles.en]}
              >
                {story.title}
              </TextWithLanguage>
              {showFa && translated && (
                <TextWithLanguage
                  lang={Platform.OS === 'web' ? 'fa' : undefined}
                  numberOfLines={2}
                  style={[styles.compactFaTitle, styles.fa]}
                >
                  {displayFa(translated.title)}
                </TextWithLanguage>
              )}
              {(trendingSources >= 2 || matchedWords.length > 0) && (
                <View style={styles.metaRow}>
                  {trendingSources >= 2 && (
                    <Text style={styles.trendingInline}>{trendingSources} sources</Text>
                  )}
                  {matchedWords.slice(0, 2).map((word) => (
                    <View key={word} style={styles.watchBadge}>
                      <Text numberOfLines={1} style={styles.watchBadgeText}>
                        {word}
                      </Text>
                    </View>
                  ))}
                </View>
              )}
            </Pressable>
            {hasImage && (
              <NewsStoryImage
                uri={story.image}
                alternatives={story.imageAlternatives}
                articleUrl={story.url}
                featured={false}
                compact
              />
            )}
          </View>

          <View style={styles.primaryActions}>
            <Action
              title={translateLabel}
              tone={showFa ? 'nebula' : 'default'}
              onPress={() => void translate()}
              busy={busy}
              icon={<Languages size={12.5} color={palette.nebula} strokeWidth={1.85} />}
            />
            <Action
              title={saved ? 'Saved' : 'Save'}
              tone={saved ? 'live' : 'default'}
              onPress={() => void save()}
              busy={saving}
              icon={
                saved ? (
                  <BookmarkCheck size={12.5} color={palette.live} strokeWidth={2} />
                ) : (
                  <Bookmark size={12.5} color={palette.live} strokeWidth={1.85} />
                )
              }
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="More story actions"
              accessibilityState={{ expanded: moreOpen }}
              hitSlop={6}
              onPress={() => {
                setMoreOpen((v) => !v);
              }}
              style={({ pressed }) => [
                styles.moreButton,
                moreOpen && styles.moreButtonActive,
                pressed && styles.pressed,
              ]}
            >
              <MoreHorizontal
                size={15}
                color={moreOpen ? palette.accent : palette.secondary}
                strokeWidth={2}
              />
            </Pressable>
          </View>

          {secondaryActions}
          {!!error && <ErrorBanner>{error}</ErrorBanner>}
        </View>

        {readerOpen && (
          <ArticleReaderModal
            visible={readerOpen}
            story={story}
            onClose={() => setReaderOpen(false)}
          />
        )}

        {projectOpen && (
          <ProjectPickerModal
            visible={projectOpen}
            kind="story"
            itemId={story.id}
            itemTitle={story.title}
            story={story}
            onClose={() => setProjectOpen(false)}
          />
        )}
      </>
    );
  }

  return (
    <>
      <View style={styles.card}>
        {hasImage && (
          <View style={styles.mediaWrap}>
            <NewsStoryImage
              uri={story.image}
              alternatives={story.imageAlternatives}
              articleUrl={story.url}
              featured={featured}
            />
            {trendingSources >= 2 && (
              <View pointerEvents="none" style={styles.trendingOverlay}>
                <Flame size={10.5} color={palette.amber} strokeWidth={2.2} />
                <Text numberOfLines={1} style={styles.trendingOverlayText}>
                  {trendingSources} sources
                </Text>
              </View>
            )}
          </View>
        )}

        <View style={styles.body}>
          {/* Tappable headline opens clean Reader directly, mirroring VideoCard */}
          <Pressable
            onPress={openReader}
            accessibilityRole="button"
            accessibilityLabel={`Read ${story.title}`}
            style={({ pressed }) => [styles.titleBlock, pressed && styles.pressed]}
          >
            <TextWithLanguage
              accessibilityRole="header"
              lang={Platform.OS === 'web' ? 'en' : undefined}
              numberOfLines={expanded ? undefined : 3}
              style={[styles.title, featured && styles.featureTitle, styles.en]}
            >
              {story.title}
            </TextWithLanguage>
            {showFa && translated && (
              <TextWithLanguage
                lang={Platform.OS === 'web' ? 'fa' : undefined}
                numberOfLines={expanded ? undefined : 3}
                style={[styles.bilingualTitle, styles.fa]}
              >
                {displayFa(translated.title)}
              </TextWithLanguage>
            )}
          </Pressable>

          {/* Compact single-line metadata row, mirroring VideoCard */}
          <View style={styles.metaRow}>
            <Text
              onPress={() => openSource(story.publisher)}
              accessibilityRole="link"
              numberOfLines={1}
              style={styles.publisher}
            >
              {story.source}
            </Text>
            {story.official && <ShieldCheck size={12} color={palette.accent} strokeWidth={2} />}
            <Text style={[ui.small, deskUi.small]}>· {prettyDate(story.date)}</Text>
            {hasNote && (
              <View style={styles.noteChip}>
                <StickyNote size={10.5} color={palette.amber} strokeWidth={2} />
                <Text style={styles.noteChipText}>Note</Text>
              </View>
            )}
            {!hasImage && trendingSources >= 2 && (
              <Text style={styles.trendingInline}>· {trendingSources} sources</Text>
            )}
          </View>

          {matchedWords.length > 0 && (
            <View style={styles.watchlistRow}>
              <Sparkles size={11} color={palette.amber} strokeWidth={2} />
              {matchedWords.slice(0, 4).map((word) => (
                <View key={word} style={styles.watchBadge}>
                  <Text numberOfLines={1} style={styles.watchBadgeText}>
                    {word}
                  </Text>
                </View>
              ))}
            </View>
          )}

          {!!story.summary && (
            <TextWithLanguage
              lang={Platform.OS === 'web' ? 'en' : undefined}
              numberOfLines={expanded ? undefined : 2}
              style={[styles.summary, styles.en]}
            >
              {story.summary}
            </TextWithLanguage>
          )}

          {showFa && translated && !!translated.summary && (
            <Animated.View entering={FadeIn.duration(150)} style={styles.faPanel}>
              <TextWithLanguage
                lang={Platform.OS === 'web' ? 'fa' : undefined}
                numberOfLines={expanded ? undefined : 3}
                style={[styles.summary, styles.fa, styles.bilingualSummary]}
              >
                {displayFa(translated.summary)}
              </TextWithLanguage>
            </Animated.View>
          )}

          {expanded && (
            <Animated.View entering={FadeIn.duration(160)} style={styles.expandedBlock}>
              {!!story.body && story.body !== story.summary ? (
                <>
                  <Text style={styles.excerptLabel}>
                    {story.archive ? 'Available excerpt' : 'Available feed text'}
                  </Text>
                  <TextWithLanguage
                    lang={Platform.OS === 'web' ? 'en' : undefined}
                    style={[styles.summary, styles.en]}
                  >
                    {story.body}
                  </TextWithLanguage>
                  {showFa && translated && !!translated.body && (
                    <View style={styles.faPanel}>
                      <TextWithLanguage
                        lang={Platform.OS === 'web' ? 'fa' : undefined}
                        style={[styles.summary, styles.fa]}
                      >
                        {displayFa(translated.body)}
                      </TextWithLanguage>
                    </View>
                  )}
                </>
              ) : (
                !story.body && (
                  <Text style={[ui.small, deskUi.small]}>
                    The publisher supplied a summary only.
                  </Text>
                )
              )}
              {!!story.credit && (
                <Text style={[ui.small, deskUi.small]}>Image: {story.credit}</Text>
              )}
            </Animated.View>
          )}

          {/* Clean 3-action primary bar + More toggle (no horizontal edge cutoff) */}
          <View style={styles.primaryActions}>
            <Action
              title={translateLabel}
              tone={showFa ? 'nebula' : 'default'}
              onPress={() => void translate()}
              busy={busy}
              icon={<Languages size={13} color={palette.nebula} strokeWidth={1.85} />}
            />
            <Action
              title={library ? 'Remove' : saved ? 'Saved' : 'Save'}
              tone={library ? 'danger' : saved ? 'live' : 'default'}
              onPress={() => void save()}
              busy={saving}
              icon={
                saved ? (
                  <BookmarkCheck
                    size={13}
                    color={library ? palette.danger : palette.live}
                    strokeWidth={2}
                  />
                ) : (
                  <Bookmark size={13} color={palette.live} strokeWidth={1.85} />
                )
              }
            />
            <Action
              title={expanded ? 'Hide' : 'Details'}
              tone={expanded ? 'blue' : 'default'}
              onPress={toggleExpand}
              icon={
                expanded ? (
                  <ChevronUp size={13} color={palette.blue} strokeWidth={1.9} />
                ) : (
                  <ChevronDown size={13} color={palette.blue} strokeWidth={1.9} />
                )
              }
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="More story actions"
              accessibilityState={{ expanded: moreOpen }}
              hitSlop={6}
              onPress={() => {
                setMoreOpen((v) => !v);
              }}
              style={({ pressed }) => [
                styles.moreButton,
                moreOpen && styles.moreButtonActive,
                pressed && styles.pressed,
              ]}
            >
              <MoreHorizontal
                size={15}
                color={moreOpen ? palette.accent : palette.secondary}
                strokeWidth={2}
              />
            </Pressable>
          </View>

          {secondaryActions}

          {relatedStories.length > 0 && (
            <View style={styles.clusterBox}>
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: clusterOpen }}
                onPress={() => {
                  setClusterOpen((v) => !v);
                }}
                style={({ pressed }) => [styles.clusterHeader, pressed && styles.pressed]}
              >
                <Text style={styles.clusterLabel}>
                  Also covered by {relatedStories.length}{' '}
                  {relatedStories.length === 1 ? 'other source' : 'other sources'}
                </Text>
                {clusterOpen ? (
                  <ChevronUp size={13} color={palette.accent} strokeWidth={2} />
                ) : (
                  <ChevronDown size={13} color={palette.accent} strokeWidth={2} />
                )}
              </Pressable>
              {clusterOpen && (
                <Animated.View entering={FadeIn.duration(150)} style={styles.clusterList}>
                  {relatedStories.map((rel) => (
                    <Pressable
                      key={rel.id}
                      accessibilityRole="link"
                      onPress={() => openSource(rel.url)}
                      style={({ pressed }) => [styles.clusterItem, pressed && styles.pressed]}
                    >
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text style={styles.clusterSource}>{rel.source}</Text>
                        <Text numberOfLines={2} style={styles.clusterTitle}>
                          {rel.title}
                        </Text>
                      </View>
                      <ArrowUpRight size={13} color={palette.accent} strokeWidth={1.9} />
                    </Pressable>
                  ))}
                </Animated.View>
              )}
            </View>
          )}

          {library && <AnnotationEditor itemKey={`story:${story.id}`} />}

          {!!error && (
            <ErrorBanner
              actionLabel={
                translationAvailable && /pack/i.test(error) ? 'Go to Projects' : undefined
              }
              onAction={
                translationAvailable && /pack/i.test(error)
                  ? () => router.push('/library')
                  : undefined
              }
            >
              {error}
            </ErrorBanner>
          )}
        </View>
      </View>

      {readerOpen && (
        <ArticleReaderModal
          visible={readerOpen}
          story={story}
          onClose={() => setReaderOpen(false)}
        />
      )}

      {projectOpen && (
        <ProjectPickerModal
          visible={projectOpen}
          kind="story"
          itemId={story.id}
          itemTitle={story.title}
          story={story}
          onClose={() => setProjectOpen(false)}
        />
      )}
    </>
  );
}

const getStyles = createThemedStyles((palette) =>
  StyleSheet.create({
    pressed: {
      opacity: 0.72,
    },
    card: {
      borderRadius: 20,
      backgroundColor: palette.panel,
      borderWidth: 1,
      borderColor: palette.line,
      borderTopColor: palette.specular,
      overflow: 'hidden',
    },
    compactCard: {
      borderRadius: 18,
      backgroundColor: palette.panel,
      borderWidth: 1,
      borderColor: palette.line,
      borderTopColor: palette.specular,
      padding: 12,
      gap: 9,
    },
    compactRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 11,
    },
    compactTextCol: {
      flex: 1,
      gap: 5,
    },
    compactTitle: {
      color: palette.text,
      fontSize: 14.5,
      lineHeight: 20,
      fontWeight: '700',
      letterSpacing: -0.2,
    },
    compactFaTitle: {
      color: palette.faTitle,
      fontSize: 13.5,
      lineHeight: 21,
      fontFamily: faFont.bold,
    },
    mediaWrap: {
      position: 'relative',
      backgroundColor: '#000000',
    },
    trendingOverlay: {
      position: 'absolute',
      top: 8,
      start: 8,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: palette.isObsidian ? 'rgba(10, 10, 12, 0.88)' : 'rgba(10, 12, 20, 0.84)',
      borderWidth: 1,
      borderColor: palette.amberBorder,
    },
    trendingOverlayText: {
      fontSize: 10.5,
      fontWeight: '700',
      color: palette.amber,
      fontVariant: ['tabular-nums'],
    },
    body: {
      padding: 13,
      gap: 7,
    },
    titleBlock: {
      gap: 4,
    },
    title: {
      color: palette.text,
      fontSize: 16,
      lineHeight: 22,
      fontWeight: '700',
      letterSpacing: -0.25,
    },
    featureTitle: {
      fontSize: 17.5,
      lineHeight: 23.5,
    },
    bilingualTitle: {
      fontSize: 15,
      lineHeight: 24,
      fontFamily: faFont.bold,
      color: palette.faTitle,
    },
    noteChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 3,
      paddingHorizontal: 6,
      paddingVertical: 1.5,
      borderRadius: 999,
      backgroundColor: palette.amberSoft,
      borderWidth: 1,
      borderColor: palette.amberBorder,
    },
    noteChipText: {
      color: palette.amber,
      fontSize: 10,
      fontWeight: '700',
    },
    metaRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 5,
    },
    publisher: {
      color: palette.accent,
      fontSize: 12,
      fontWeight: '700',
      flexShrink: 1,
    },
    trendingInline: {
      color: palette.amber,
      fontSize: 11.5,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
    },
    watchlistRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 5,
    },
    watchBadge: {
      backgroundColor: palette.amberSoft,
      borderWidth: 1,
      borderColor: palette.amberBorder,
      borderRadius: 999,
      paddingHorizontal: 7,
      paddingVertical: 1.5,
    },
    watchBadgeText: {
      color: palette.amber,
      fontSize: 10.5,
      fontWeight: '700',
    },
    summary: {
      color: palette.secondary,
      fontSize: 13.5,
      lineHeight: 19.5,
    },
    faPanel: {
      backgroundColor: palette.raised,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.accentBorder,
      paddingHorizontal: 12,
      paddingVertical: 10,
      gap: 5,
    },
    bilingualSummary: {
      color: palette.faText,
      fontFamily: faFont.regular,
      fontSize: 13.5,
      lineHeight: 23,
    },
    expandedBlock: {
      gap: 7,
      paddingTop: 2,
    },
    excerptLabel: {
      color: palette.accent,
      fontSize: 11.5,
      fontWeight: '700',
    },
    primaryActions: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 7,
      paddingTop: 4,
    },
    secondaryActions: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 7,
      paddingTop: 6,
      borderTopWidth: 1,
      borderTopColor: palette.line,
    },
    moreButton: {
      minHeight: 34,
      minWidth: 36,
      paddingHorizontal: 9,
      borderRadius: 999,
      backgroundColor: palette.surfaceSoft,
      borderWidth: 1,
      borderColor: palette.lineStrong,
      alignItems: 'center',
      justifyContent: 'center',
      marginStart: 'auto',
    },
    moreButtonActive: {
      borderColor: palette.accentBorder,
      backgroundColor: palette.accentSoft,
    },
    clusterBox: {
      marginTop: 2,
      borderRadius: 12,
      backgroundColor: palette.raised,
      borderWidth: 1,
      borderColor: palette.line,
      overflow: 'hidden',
    },
    clusterHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: 40,
      paddingHorizontal: 11,
      paddingVertical: 8,
    },
    clusterLabel: {
      color: palette.accent,
      fontSize: 11.5,
      fontWeight: '700',
    },
    clusterList: {
      borderTopWidth: 1,
      borderTopColor: palette.line,
      paddingHorizontal: 11,
      paddingVertical: 8,
      gap: 8,
    },
    clusterItem: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    clusterSource: {
      color: palette.accent,
      fontSize: 11,
      fontWeight: '700',
    },
    clusterTitle: {
      color: palette.secondary,
      fontSize: 12.5,
      lineHeight: 17,
    },
    fa: {
      writingDirection: 'rtl',
      textAlign: I18nManager.isRTL && Platform.OS === 'android' ? 'left' : 'right',
      fontFamily: faFont.regular,
      color: palette.faText,
      letterSpacing: 0,
    },
    en: {
      writingDirection: 'ltr',
      textAlign: I18nManager.isRTL && Platform.OS === 'android' ? 'right' : 'left',
    },
  }),
);
