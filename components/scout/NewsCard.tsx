import {
  ArrowUpRight,
  Bookmark,
  BookmarkCheck,
  Check,
  ChevronDown,
  ChevronUp,
  Circle,
  CircleCheck,
  Copy,
  Languages,
  ShieldCheck,
  Sparkles,
} from 'lucide-react-native';
import * as Clipboard from 'expo-clipboard';
import { type ComponentType, useEffect, useMemo, useRef, useState } from 'react';
import { I18nManager, Platform, StyleSheet, Text, View, type TextProps } from 'react-native';
import { Card } from 'heroui-native';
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
import { Action, ErrorText, openLink, prettyDate, ui } from './DeskUI';
import { NewsStoryImage } from './NewsStoryImage';
import { Link } from 'expo-router';

// React Native Text omits the standard HTML lang prop from its shared type;
// preserve it for React Native Web without changing native rendering.
const TextWithLanguage = Text as ComponentType<TextProps & { lang?: string }>;

type LangView = 'en' | 'fa' | 'both';

export function NewsCard({
  story,
  featured = false,
  library = false,
}: {
  story: Story;
  featured?: boolean;
  library?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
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
      setLangView((current) => (current === 'en' ? 'fa' : current === 'fa' ? 'both' : 'en'));
      return;
    }
    if (busy) return;
    const requestedKey = storyKey;
    setBusy(true);
    try {
      const output = await translateStory(story);
      if (!mountedRef.current || activeKeyRef.current !== requestedKey) return;
      setTranslated(output);
      setLangView('fa');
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

  const showEn = langView === 'en' || langView === 'both' || !translated;
  const showFa = (langView === 'fa' || langView === 'both') && Boolean(translated);

  const displayFa = (text: string) =>
    Platform.OS === 'android' ? text.replace(/^./gm, (first) => `\u200F${first}`) : text;

  const translateLabel = !translated
    ? 'Translate'
    : langView === 'en'
      ? 'Persian'
      : langView === 'fa'
        ? 'EN + FA'
        : 'English';

  return (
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
          <Text style={ui.small}>{prettyDate(story.date)}</Text>
        </View>

        {matchedWords.length > 0 && (
          <View style={styles.watchlistRow}>
            <Sparkles size={12} color={ink.accent} strokeWidth={1.85} />
            {matchedWords.slice(0, 4).map((word) => (
              <View key={word} style={styles.watchBadge}>
                <Text numberOfLines={1} style={styles.watchBadgeText}>
                  {word}
                </Text>
              </View>
            ))}
          </View>
        )}

        {showEn && (
          <TextWithLanguage
            accessibilityRole="header"
            lang={Platform.OS === 'web' ? 'en' : undefined}
            style={[styles.title, featured && styles.featureTitle, styles.en]}
          >
            {story.title}
          </TextWithLanguage>
        )}

        {showFa && translated && (
          <TextWithLanguage
            accessibilityRole={showEn ? undefined : 'header'}
            lang={Platform.OS === 'web' ? 'fa' : undefined}
            style={[
              styles.title,
              featured && !showEn && styles.featureTitle,
              showEn && styles.bilingualTitle,
              styles.fa,
            ]}
          >
            {displayFa(translated.title)}
          </TextWithLanguage>
        )}

        {showEn && !!story.summary && (
          <TextWithLanguage
            lang={Platform.OS === 'web' ? 'en' : undefined}
            numberOfLines={expanded ? undefined : featured ? 3 : 2}
            style={[ui.text, styles.en]}
          >
            {story.summary}
          </TextWithLanguage>
        )}

        {showFa && translated && !!translated.summary && (
          <TextWithLanguage
            lang={Platform.OS === 'web' ? 'fa' : undefined}
            numberOfLines={expanded ? undefined : featured ? 3 : 2}
            style={[ui.text, styles.fa, showEn && styles.bilingualBlock]}
          >
            {displayFa(translated.summary)}
          </TextWithLanguage>
        )}

        {expanded && !!story.body && story.body !== story.summary && (
          <>
            <Text style={styles.publisher}>
              {story.archive ? 'Available excerpt' : 'Available feed text'}
            </Text>
            {showEn && (
              <TextWithLanguage
                lang={Platform.OS === 'web' ? 'en' : undefined}
                style={[ui.text, styles.en]}
              >
                {story.body}
              </TextWithLanguage>
            )}
            {showFa && translated && !!translated.body && (
              <TextWithLanguage
                lang={Platform.OS === 'web' ? 'fa' : undefined}
                style={[ui.text, styles.fa, showEn && styles.bilingualBlock]}
              >
                {displayFa(translated.body)}
              </TextWithLanguage>
            )}
          </>
        )}

        {expanded && !story.body && (
          <Text style={ui.small}>The publisher supplied a summary only.</Text>
        )}
        {!!story.credit && expanded && <Text style={ui.small}>Image: {story.credit}</Text>}

        <View style={styles.actions}>
          <Action
            title={translateLabel}
            onPress={() => void translate()}
            busy={busy}
            icon={<Languages size={15} color={ink.accent} strokeWidth={1.8} />}
          />
          <Action
            title={library ? 'Remove' : saved ? 'Saved' : 'Save'}
            onPress={() => void save()}
            busy={saving}
            icon={
              saved ? (
                <BookmarkCheck size={15} color={ink.accent} strokeWidth={1.8} />
              ) : (
                <Bookmark size={15} color={ink.secondary} strokeWidth={1.8} />
              )
            }
          />
          <Action
            title={copiedBrief ? 'Copied' : 'Brief'}
            onPress={() => void copyBrief()}
            icon={
              copiedBrief ? (
                <Check size={15} color={ink.live} strokeWidth={1.85} />
              ) : (
                <Copy size={15} color={ink.secondary} strokeWidth={1.8} />
              )
            }
          />
          {!library && (
            <Action
              title={isRead ? 'Read' : 'Unread'}
              onPress={() => toggleRead(story.id)}
              icon={
                isRead ? (
                  <CircleCheck size={15} color={ink.quiet} strokeWidth={1.8} />
                ) : (
                  <Circle size={15} color={ink.accent} strokeWidth={1.8} />
                )
              }
            />
          )}
          <Action
            title="Source"
            onPress={() => source(story.url)}
            icon={<ArrowUpRight size={15} color={ink.secondary} strokeWidth={1.8} />}
          />
          <Action
            title={expanded ? 'Hide' : 'Details'}
            onPress={toggleExpand}
            icon={
              expanded ? (
                <ChevronUp size={15} color={ink.secondary} strokeWidth={1.8} />
              ) : (
                <ChevronDown size={15} color={ink.secondary} strokeWidth={1.8} />
              )
            }
          />
        </View>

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
  watchlistRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  watchBadge: {
    backgroundColor: ink.accentSoft,
    borderWidth: 1,
    borderColor: ink.accentBorder,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  watchBadgeText: {
    color: ink.accent,
    fontSize: 11,
    fontWeight: '700',
  },
  title: {
    color: ink.text,
    fontSize: 19,
    lineHeight: 26,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  featureTitle: { fontSize: 22, lineHeight: 29 },
  bilingualTitle: {
    fontSize: 17,
    lineHeight: 25,
    color: ink.accent,
    paddingTop: 4,
  },
  bilingualBlock: {
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: ink.line,
  },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 4 },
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
