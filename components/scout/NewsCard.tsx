import {
  ArrowUpRight,
  Bookmark,
  BookmarkCheck,
  ChevronDown,
  ChevronUp,
  Languages,
  ShieldCheck,
} from 'lucide-react-native';
import { type ComponentType, useEffect, useRef, useState } from 'react';
import { I18nManager, Platform, StyleSheet, Text, View, type TextProps } from 'react-native';
import { Card } from 'heroui-native';
import { type Story } from '@/lib/scout/feed';
import { ink } from '@/lib/scout/theme';
import { useSaved } from '@/lib/scout/news-store';
import {
  cachedTranslation,
  translateStory,
  translationAvailable,
  type Translated,
} from '@/lib/scout/translation';
import { Action, ErrorText, openLink, prettyDate, ui } from './DeskUI';
import { NewsStoryImage } from './NewsStoryImage';
import { Link } from 'expo-router';

// React Native Text omits the standard HTML lang prop from its shared type;
// preserve it for React Native Web without changing native rendering.
const TextWithLanguage = Text as ComponentType<TextProps & { lang?: string }>;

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
  const [persian, setPersian] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const saved = useSaved((state) => state.items.some((item) => item.id === story.id));
  const store = useSaved((state) => state.toggle);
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
      setPersian(false);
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
    void openLink(url).catch((e: Error) => setError(e.message));
  };

  const translate = async () => {
    setError('');
    if (persian || translated) {
      setPersian(!persian);
      return;
    }
    if (busy) return;
    const requestedKey = storyKey;
    setBusy(true);
    try {
      const output = await translateStory(story);
      if (!mountedRef.current || activeKeyRef.current !== requestedKey) return;
      setTranslated(output);
      setPersian(true);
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

  const current = persian && translated ? translated : story;
  const direction = persian ? styles.fa : styles.en;
  const display = (text: string) =>
    persian && Platform.OS === 'android' ? text.replace(/^./gm, (first) => `\u200F${first}`) : text;

  return (
    <Card style={styles.card}>
      <NewsStoryImage
        uri={story.image}
        alternatives={story.imageAlternatives}
        featured={featured}
      />
      <Card.Body style={styles.body}>
        <View style={styles.meta}>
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
        <TextWithLanguage
          accessibilityRole="header"
          lang={Platform.OS === 'web' ? (persian ? 'fa' : 'en') : undefined}
          style={[styles.title, featured && styles.featureTitle, direction]}
        >
          {display(current.title)}
        </TextWithLanguage>
        {!!current.summary && (
          <TextWithLanguage
            lang={Platform.OS === 'web' ? (persian ? 'fa' : 'en') : undefined}
            numberOfLines={expanded ? undefined : featured ? 3 : 2}
            style={[ui.text, direction]}
          >
            {display(current.summary)}
          </TextWithLanguage>
        )}
        {expanded && !!current.body && current.body !== current.summary && (
          <>
            <Text style={styles.publisher}>
              {story.archive ? 'Available excerpt' : 'Available feed text'}
            </Text>
            <TextWithLanguage
              lang={Platform.OS === 'web' ? (persian ? 'fa' : 'en') : undefined}
              style={[ui.text, direction]}
            >
              {display(current.body)}
            </TextWithLanguage>
          </>
        )}
        {expanded && !current.body && (
          <Text style={ui.small}>The publisher supplied a summary only.</Text>
        )}
        {!!story.credit && expanded && <Text style={ui.small}>Image: {story.credit}</Text>}
        <View style={styles.actions}>
          <Action
            title={persian ? 'Show Original' : translated ? 'Show Persian' : 'Translate'}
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
            title="Source"
            onPress={() => source(story.url)}
            icon={<ArrowUpRight size={15} color={ink.secondary} strokeWidth={1.8} />}
          />
          <Action
            title={expanded ? 'Hide' : 'Details'}
            onPress={() => setExpanded(!expanded)}
            icon={
              expanded ? (
                <ChevronUp size={15} color={ink.secondary} strokeWidth={1.8} />
              ) : (
                <ChevronDown size={15} color={ink.secondary} strokeWidth={1.8} />
              )
            }
          />
        </View>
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
  body: { padding: 18, gap: 11 },
  meta: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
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
  title: {
    color: ink.text,
    fontSize: 19,
    lineHeight: 26,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  featureTitle: { fontSize: 22, lineHeight: 29 },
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
