import {
  ArrowUpRight,
  Bookmark,
  BookmarkCheck,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Circle,
  CircleCheck,
  Copy,
  Flame,
  FolderPlus,
  Languages,
  ShieldCheck,
  Sparkles,
} from 'lucide-react-native';
import * as Clipboard from 'expo-clipboard';
import { type ComponentType, useEffect, useMemo, useRef, useState } from 'react';
import { I18nManager, Platform, StyleSheet, Text, View, type TextProps } from 'react-native';
import { Card, PressableFeedback } from 'heroui-native';
import { Link } from 'expo-router';
import { type Story } from '@/lib/scout/feed';
import { ink } from '@/lib/scout/theme';
import { useSaved } from '@/lib/scout/news-store';
import {
  formatStoryBrief,
  matchingKeywords,
  useResearch,
} from '@/lib/scout/research-store';
import {
  cachedTranslation,
  translateStory,
  translationAvailable,
  type Translated,
} from '@/lib/scout/translation';
import { AnnotationEditor } from './AnnotationEditor';
import { ArticleReaderModal } from './ArticleReaderModal';
import { Action, ErrorText, IconAction, openLink, prettyDate, ui } from './DeskUI';
import { NewsStoryImage } from './NewsStoryImage';
import { ProjectPickerModal } from './ProjectPickerModal';

// React Native Text omits the standard HTML lang prop from its shared type;
// preserve it for React Native Web without changing native rendering.
const TextWithLanguage = Text as ComponentType<TextProps & { lang?: string }>;

// Two modes only: English ('en') and Bilingual ('both')
type LangView = 'en' | 'both';

const displayFa = (text: string) =>
  Platform.OS === 'android' ? text.replace(/^./gm, (first) => `\u200F${first}`) : text;

export function NewsCard({
  story,
  featured = false,
  library = false,
  trendingSources = 0,
  relatedStories = [],
}: {
  story: Story;
  featured?: boolean;
  library?: boolean;
  trendingSources?: number;
  relatedStories?: Story[];
}) {
  const [expanded, setExpanded] = useState(false);
  const [clusterOpen, setClusterOpen] = useState(false);
  const [readerOpen, setReaderOpen] = useState(false);
  const [projectOpen, setProjectOpen] = useState(false);
  const [translated, setTranslated] = useState<Translated>();
  const [langView, setLangView] = useState<LangView>('en');
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [copiedBrief, setCopiedBrief] = useState(false);
  const [error, setError] = useState('');

  const saved = useSaved((state) => state.items.some((item) => item.id === story.id));
  const store = useSaved((state) => state.toggle);
  const isRead = useResearch((state) => state.readIds.includes(story.id));
  const markRead = useResearch((state) => state.markRead);
  const toggleRead = useResearch((state) => state.toggleRead);
  const watchlist = useResearch((state) => state.watchlist);

  const matchedWords = useMemo(() => matchingKeywords(story, watchlist), [story, watchlist]);

  const storyKey = `${story.id}\n${story.title}\n${story.summary}\n${story.body}`;
  const activeKeyRef = useRef(storyKey);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let live = true;
    if (activeKeyRef.current !== storyKey) {
      activeKeyRef.current = storyKey;
      setTranslated(undefined);
      setLangView('en');
      setError('');
      setBusy(false);
    }
    void cachedTranslation(story)
      .then((t) => {
        if (!live) return;
        if (t) setTranslated((current) => current ?? t);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [story, storyKey]);

  const source = (url: string) => {
    setError('');
    markRead(story.id);
    void openLink(url).catch((e: Error) => setError(e.message));
  };

  const translate = async () => {
    setError('');
    if (translated) {
      setLangView((current) => (current === 'en' ? 'both' : 'en'));
      return;
    }
    if (busy) return;
    const requestedKey = storyKey;
    setBusy(true);
    try {
      const output = await translateStory(story);
      if (!mountedRef.current || activeKeyRef.current !== requestedKey) return;
      setTranslated(output);
      setLangView('both');
    } catch (e) {
      if (!mountedRef.current || activeKeyRef.current !== requestedKey) return;
      setError(e instanceof Error ? e.message : 'Could not translate this story.');
    } finally {
      if (mountedRef.current && activeKeyRef.current === requestedKey) {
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
      setError('Could not change saved stories. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const copyBrief = async () => {
    setError('');
    try {
      const text = formatStoryBrief(story, translated);
      await Clipboard.setStringAsync(text);
      setCopiedBrief(true);
      setTimeout(() => {
        if (mountedRef.current) setCopiedBrief(false);
      }, 2200);
    } catch {
      setError('Could not copy the research brief.');
    }
  };

  const toggleExpand = () => {
    const next = !expanded;
    setExpanded(next);
    if (next) markRead(story.id);
  };

  const showFa = langView === 'both' && Boolean(translated);
  const translateLabel = showFa ? 'EN + FA' : 'Bilingual';

  return (
    <>
      <Card style={[styles.card, isRead && !library && styles.cardRead]}>
        <NewsStoryImage
          uri={story.image}
          alternatives={story.imageAlternatives}
          featured={featured}
        />
        <Card.Body style={styles.body}>
          <View style={styles.meta}>
            {!isRead && !library && <View style={styles.unreadDot} />}
            <Text
              onPress={() => source(story.publisher)}
              accessibilityRole="link"
              style={styles.publisher}
            >
              {story.source}
            </Text>
            <View style={[styles.badge, !story.official && styles.badgeIndependent]}>
              {story.official && <ShieldCheck size={12} color={ink.accent} strokeWidth={1.85} />}
              <Text
                numberOfLines={1}
                style={[styles.badgeText, { color: story.official ? ink.accent : ink.secondary }]}
              >
                {story.official ? 'Official' : 'Independent'}
              </Text>
            </View>
            {trendingSources >= 2 && (
              <View style={styles.trendingBadge}>
                <Flame size={11} color={ink.amber} strokeWidth={2} />
                <Text numberOfLines={1} style={styles.trendingText}>
                  {trendingSources} sources
                </Text>
              </View>
            )}
            <Text style={ui.small}>{prettyDate(story.date)}</Text>
          </View>

          {matchedWords.length > 0 && (
            <View style={styles.watchlistRow}>
              <Sparkles size={12} color={ink.amber} strokeWidth={1.85} />
              {matchedWords.slice(0, 4).map((word) => (
                <View key={word} style={styles.watchBadge}>
                  <Text numberOfLines={1} style={styles.watchBadgeText}>
                    {word}
                  </Text>
                </View>
              ))}
            </View>
          )}

          <TextWithLanguage
            accessibilityRole="header"
            lang={Platform.OS === 'web' ? 'en' : undefined}
            style={[styles.title, featured && styles.featureTitle, styles.en]}
          >
            {story.title}
          </TextWithLanguage>

          {!!story.summary && (
            <TextWithLanguage
              lang={Platform.OS === 'web' ? 'en' : undefined}
              numberOfLines={expanded ? undefined : featured ? 3 : 2}
              style={[ui.text, styles.en]}
            >
              {story.summary}
            </TextWithLanguage>
          )}

          {showFa && translated && (
            <View style={styles.faPanel}>
              <TextWithLanguage
                lang={Platform.OS === 'web' ? 'fa' : undefined}
                style={[styles.title, styles.bilingualTitle, styles.fa]}
              >
                {displayFa(translated.title)}
              </TextWithLanguage>
              {!!translated.summary && (
                <TextWithLanguage
                  lang={Platform.OS === 'web' ? 'fa' : undefined}
                  numberOfLines={expanded ? undefined : featured ? 3 : 2}
                  style={[ui.text, styles.fa, styles.bilingualSummary]}
                >
                  {displayFa(translated.summary)}
                </TextWithLanguage>
              )}
            </View>
          )}

          {expanded && !!story.body && story.body !== story.summary && (
            <>
              <Text style={styles.publisher}>
                {story.archive ? 'Available excerpt' : 'Available feed text'}
              </Text>
              <TextWithLanguage
                lang={Platform.OS === 'web' ? 'en' : undefined}
                style={[ui.text, styles.en]}
              >
                {story.body}
              </TextWithLanguage>
              {showFa && translated && !!translated.body && (
                <View style={styles.faPanel}>
                  <TextWithLanguage
                    lang={Platform.OS === 'web' ? 'fa' : undefined}
                    style={[ui.text, styles.fa]}
                  >
                    {displayFa(translated.body)}
                  </TextWithLanguage>
                </View>
              )}
            </>
          )}

          {expanded && !story.body && (
            <Text style={ui.small}>The publisher supplied a summary only.</Text>
          )}
          {!!story.credit && expanded && <Text style={ui.small}>Image: {story.credit}</Text>}

          <View style={styles.actionBar}>
            <View style={styles.primaryActions}>
              <Action
                title={translateLabel}
                active={showFa}
                onPress={() => void translate()}
                busy={busy}
                icon={<Languages size={14} color={ink.accent} strokeWidth={1.85} />}
              />
              <Action
                title="Reader"
                onPress={() => {
                  markRead(story.id);
                  setReaderOpen(true);
                }}
                icon={<BookOpen size={14} color={ink.nebula} strokeWidth={1.85} />}
              />
              <Action
                title={library ? 'Remove' : saved ? 'Saved' : 'Save'}
                active={saved && !library}
                onPress={() => void save()}
                busy={saving}
                icon={
                  saved ? (
                    <BookmarkCheck size={14} color={ink.accent} strokeWidth={1.85} />
                  ) : (
                    <Bookmark size={14} color={ink.secondary} strokeWidth={1.85} />
                  )
                }
              />
              <Action
                title={expanded ? 'Hide' : 'Details'}
                onPress={toggleExpand}
                icon={
                  expanded ? (
                    <ChevronUp size={14} color={ink.secondary} strokeWidth={1.85} />
                  ) : (
                    <ChevronDown size={14} color={ink.secondary} strokeWidth={1.85} />
                  )
                }
              />
            </View>
            <View style={styles.utilityActions}>
              <IconAction
                label="Add to project"
                onPress={() => setProjectOpen(true)}
                icon={<FolderPlus size={14} color={ink.nebula} strokeWidth={1.85} />}
              />
              <IconAction
                label={copiedBrief ? 'Brief copied' : 'Copy research brief'}
                active={copiedBrief}
                onPress={() => void copyBrief()}
                icon={
                  copiedBrief ? (
                    <Check size={14} color={ink.live} strokeWidth={2} />
                  ) : (
                    <Copy size={14} color={ink.secondary} strokeWidth={1.85} />
                  )
                }
              />
              {!library && (
                <IconAction
                  label={isRead ? 'Mark as unread' : 'Mark as read'}
                  active={!isRead}
                  onPress={() => toggleRead(story.id)}
                  icon={
                    isRead ? (
                      <CircleCheck size={14} color={ink.quiet} strokeWidth={1.85} />
                    ) : (
                      <Circle size={14} color={ink.accent} strokeWidth={1.85} />
                    )
                  }
                />
              )}
              <IconAction
                label="Open original source"
                onPress={() => source(story.url)}
                icon={<ArrowUpRight size={15} color={ink.secondary} strokeWidth={1.85} />}
              />
            </View>
          </View>

          {relatedStories.length > 0 && (
            <View style={styles.clusterBox}>
              <PressableFeedback
                accessibilityRole="button"
                accessibilityState={{ expanded: clusterOpen }}
                onPress={() => setClusterOpen((v) => !v)}
                style={styles.clusterHeader}
              >
                <Text style={styles.clusterLabel}>
                  Also covered by {relatedStories.length}{' '}
                  {relatedStories.length === 1 ? 'other source' : 'other sources'}
                </Text>
                {clusterOpen ? (
                  <ChevronUp size={14} color={ink.accent} strokeWidth={2} />
                ) : (
                  <ChevronDown size={14} color={ink.accent} strokeWidth={2} />
                )}
              </PressableFeedback>
              {clusterOpen && (
                <View style={styles.clusterList}>
                  {relatedStories.map((rel) => (
                    <PressableFeedback
                      key={rel.id}
                      accessibilityRole="link"
                      onPress={() => source(rel.url)}
                      style={styles.clusterItem}
                    >
                      <View style={{ flex: 1, gap: 2 }}>
                        <Text style={styles.clusterSource}>{rel.source}</Text>
                        <Text numberOfLines={2} style={styles.clusterTitle}>
                          {rel.title}
                        </Text>
                      </View>
                      <ArrowUpRight size={14} color={ink.accent} strokeWidth={1.9} />
                    </PressableFeedback>
                  ))}
                </View>
              )}
            </View>
          )}

          {library && <AnnotationEditor itemKey={`story:${story.id}`} />}

          {!!error && (
            <>
              <ErrorText>{error}</ErrorText>
              {translationAvailable && /pack/i.test(error) && (
                <Link href="/library" style={styles.publisher}>
                  Go to Library
                </Link>
              )}
            </>
          )}
        </Card.Body>
      </Card>

      <ArticleReaderModal
        visible={readerOpen}
        story={story}
        onClose={() => setReaderOpen(false)}
      />

      <ProjectPickerModal
        visible={projectOpen}
        kind="story"
        itemId={story.id}
        itemTitle={story.title}
        onClose={() => setProjectOpen(false)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: ink.panel,
    padding: 0,
    gap: 0,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: ink.line,
    overflow: 'hidden',
  },
  cardRead: {
    opacity: 0.86,
  },
  body: { padding: 18, gap: 11 },
  meta: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  unreadDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    backgroundColor: ink.accent,
  },
  publisher: { fontSize: 12, fontWeight: '700', color: ink.accent },
  badge: {
    backgroundColor: ink.accentSoft,
    borderWidth: 1,
    borderColor: ink.accentBorder,
    borderRadius: 999,
    flexDirection: 'row',
    gap: 4,
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  badgeIndependent: {
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderColor: ink.line,
  },
  badgeText: { fontSize: 11, fontWeight: '700' },
  trendingBadge: {
    backgroundColor: ink.amberSoft,
    borderWidth: 1,
    borderColor: ink.amberBorder,
    borderRadius: 999,
    flexDirection: 'row',
    gap: 4,
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  trendingText: {
    fontSize: 11,
    fontWeight: '700',
    color: ink.amber,
  },
  watchlistRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  watchBadge: {
    backgroundColor: ink.amberSoft,
    borderWidth: 1,
    borderColor: ink.amberBorder,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  watchBadgeText: {
    color: ink.amber,
    fontSize: 11,
    fontWeight: '700',
  },
  title: {
    color: ink.text,
    fontSize: 18.5,
    lineHeight: 25,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  featureTitle: { fontSize: 21, lineHeight: 28 },
  faPanel: {
    backgroundColor: ink.raised,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: ink.line,
    padding: 12,
    gap: 6,
  },
  bilingualTitle: {
    fontSize: 16.5,
    lineHeight: 24,
    color: ink.accent,
  },
  bilingualSummary: {
    color: ink.secondary,
  },
  actionBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginTop: 4,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: ink.line,
  },
  primaryActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    alignItems: 'center',
  },
  utilityActions: {
    flexDirection: 'row',
    gap: 6,
    alignItems: 'center',
  },
  clusterBox: {
    borderRadius: 14,
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.line,
    overflow: 'hidden',
  },
  clusterHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  clusterLabel: {
    color: ink.accent,
    fontSize: 12,
    fontWeight: '700',
  },
  clusterList: {
    borderTopWidth: 1,
    borderTopColor: ink.line,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 8,
  },
  clusterItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  clusterSource: {
    color: ink.accent,
    fontSize: 11,
    fontWeight: '700',
  },
  clusterTitle: {
    color: ink.secondary,
    fontSize: 12.5,
    lineHeight: 17,
  },
  fa: {
    writingDirection: 'rtl',
    textAlign: I18nManager.isRTL && Platform.OS === 'android' ? 'left' : 'right',
    letterSpacing: 0,
  },
  en: {
    writingDirection: 'ltr',
    textAlign: I18nManager.isRTL && Platform.OS === 'android' ? 'right' : 'left',
  },
});
