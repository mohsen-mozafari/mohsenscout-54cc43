import {
  ArrowUpRight,
  Bookmark,
  BookmarkCheck,
  ChevronDown,
  Languages,
  ShieldCheck,
} from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { I18nManager, StyleSheet, Text, View, Platform } from 'react-native';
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
import {
  Action,
  ErrorText,
  failure,
  openLink,
  prettyDate,
  selection,
  StoryImage,
  success,
  ui,
} from './DeskUI';
import { Link } from 'expo-router';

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
  useEffect(() => {
    let live = true;
    void cachedTranslation(story)
      .then((t) => {
        if (live && t) setTranslated(t);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [story]);
  const fail = (text: string) => {
    setError(text);
    failure();
  };
  const source = (url: string) => {
    setError('');
    void openLink(url).catch((e: Error) => fail(e.message));
  };
  const translate = async () => {
    setError('');
    if (persian || translated) {
      selection();
      setPersian(!persian);
      return;
    }
    if (busy) return;
    setBusy(true);
    try {
      const output = await translateStory(story);
      setTranslated(output);
      setPersian(true);
      success();
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Could not translate this story.');
    } finally {
      setBusy(false);
    }
  };
  const save = async () => {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      await store(story);
      success();
    } catch {
      fail('Could not change saved stories. Try again.');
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
      <StoryImage uri={story.image} featured={featured} />
      <Card.Body style={styles.body}>
        <View style={styles.meta}>
          <Text
            onPress={() => source(story.publisher)}
            accessibilityRole="link"
            style={styles.publisher}
          >
            {story.source}
          </Text>
          <View style={[styles.badge, !story.official && { backgroundColor: ink.raised }]}>
            {story.official && <ShieldCheck size={13} color={ink.accent} strokeWidth={1.75} />}
            <Text
              numberOfLines={1}
              style={[styles.badgeText, { color: story.official ? ink.accent : ink.secondary }]}
            >
              {story.official ? 'Official' : 'Independent Publisher'}
            </Text>
          </View>
          <Text style={ui.small}>{prettyDate(story.date)}</Text>
        </View>
        <Text
          accessibilityRole="header"
          lang={Platform.OS === 'web' ? (persian ? 'fa' : 'en') : undefined}
          style={[styles.title, featured && styles.featureTitle, direction]}
        >
          {display(current.title)}
        </Text>
        {!!current.summary && (
          <Text
            lang={Platform.OS === 'web' ? (persian ? 'fa' : 'en') : undefined}
            numberOfLines={expanded ? undefined : featured ? 3 : 2}
            style={[ui.text, direction]}
          >
            {display(current.summary)}
          </Text>
        )}
        {expanded && !!current.body && current.body !== current.summary && (
          <>
            <Text style={styles.publisher}>
              {story.archive ? 'Available excerpt' : 'Available feed text'}
            </Text>
            <Text
              lang={Platform.OS === 'web' ? (persian ? 'fa' : 'en') : undefined}
              style={[ui.text, direction]}
            >
              {display(current.body)}
            </Text>
          </>
        )}
        {expanded && !current.body && (
          <Text style={ui.small}>The publisher supplied a summary only.</Text>
        )}
        {!!story.credit && expanded && <Text style={ui.small}>Image: {story.credit}</Text>}
        <View style={styles.actions}>
          <Action
            title={persian ? 'Show Original' : translated ? 'Show Persian' : 'Translate to Persian'}
            onPress={() => void translate()}
            busy={busy}
            icon={<Languages size={15} color={ink.accent} strokeWidth={1.75} />}
          />
          <Action
            title={library ? 'Remove' : saved ? 'Saved' : 'Save'}
            onPress={() => void save()}
            busy={saving}
            icon={
              saved ? (
                <BookmarkCheck size={15} color={ink.accent} strokeWidth={1.75} />
              ) : (
                <Bookmark size={15} color={ink.secondary} strokeWidth={1.75} />
              )
            }
          />
          <Action
            title="Open Source"
            onPress={() => source(story.url)}
            icon={<ArrowUpRight size={15} color={ink.secondary} strokeWidth={1.75} />}
          />
          <Action
            title={expanded ? 'Hide details' : 'Read details'}
            onPress={() => {
              selection();
              setExpanded(!expanded);
            }}
            icon={<ChevronDown size={15} color={ink.secondary} strokeWidth={1.75} />}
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
    borderRadius: 18,
    borderWidth: 1,
    borderColor: ink.line,
    overflow: 'hidden',
  },
  body: { padding: 15, gap: 10 },
  meta: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  publisher: { fontSize: 12, fontWeight: '700', color: ink.accent },
  badge: {
    backgroundColor: '#102b37',
    borderRadius: 6,
    flexDirection: 'row',
    gap: 4,
    alignItems: 'center',
    paddingHorizontal: 6,
    paddingVertical: 3,
  },
  badgeText: { fontSize: 11, fontWeight: '700' },
  title: { color: ink.text, fontSize: 20, lineHeight: 27, fontWeight: '700', letterSpacing: -0.35 },
  featureTitle: { fontSize: 24, lineHeight: 30 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 3 },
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
