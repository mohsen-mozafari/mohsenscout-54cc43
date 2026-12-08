import { Button, PressableFeedback, Skeleton } from 'heroui-native';
import {
  Activity,
  ArrowUpRight,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  Globe2,
  Plus,
  Radio,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react-native';
import { useCallback, useMemo, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as Haptics from 'expo-haptics';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { useNews, useSaved } from '@/lib/scout/news-store';
import { matches, parseFeed, type Filters } from '@/lib/scout/feed';
import { feedProblem, feedText } from '@/lib/scout/network';
import {
  matchingKeywords,
  normalizeCustomFeedInput,
  useResearch,
} from '@/lib/scout/research-store';
import { sources, topics, type Desk } from '@/lib/scout/sources';
import { webbArchive } from '@/lib/scout/archive';
import { ink } from '@/lib/scout/theme';
import { Action, Choices, DeskHeader, Empty, ErrorText, openLink, SearchBar, ui } from './DeskUI';
import { NewsCard } from './NewsCard';

const defaults: Filters = { query: '', publisher: '', kind: '', days: 0, topic: '' };
const dateOptions = [
  { value: 0, label: 'Any Time' },
  { value: 1, label: 'Last 24 Hours' },
  { value: 7, label: 'Last 7 Days' },
  { value: 30, label: 'Last 30 Days' },
  { value: 90, label: 'Last 90 Days' },
];
const spaceQuick = [
  { label: 'All sources', value: '' },
  { label: 'NASA', value: 'NASA' },
  { label: 'ESA', value: 'ESA' },
  { label: 'Space.com', value: 'Space.com' },
];
const kinds = [
  { label: 'All', value: '' },
  { label: 'Official', value: 'official' },
  { label: 'Independent Media', value: 'independent' },
];

const latestTime = (time: number) =>
  new Intl.DateTimeFormat('en', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(time);

export function NewsDesk({ desk }: { desk: Desk }) {
  const isSpace = desk === 'space';
  const state = useNews((s) => s[desk]);
  const refresh = useNews((s) => s.refresh);
  const loadSaved = useSaved((s) => s.load);
  const loadResearch = useResearch((s) => s.load);
  const readIds = useResearch((s) => s.readIds);
  const markAllRead = useResearch((s) => s.markAllRead);
  const disabledList = useResearch((s) => s.disabledSources[desk]);
  const customList = useResearch((s) => s.customSources[desk]);
  const toggleSourceEnabled = useResearch((s) => s.toggleSourceEnabled);
  const addCustomSource = useResearch((s) => s.addCustomSource);
  const removeCustomSource = useResearch((s) => s.removeCustomSource);
  const watchlist = useResearch((s) => s.watchlist);
  const addKeyword = useResearch((s) => s.addKeyword);
  const removeKeyword = useResearch((s) => s.removeKeyword);

  const [filters, setFilters] = useState(defaults);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [watchlistOnly, setWatchlistOnly] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [showSources, setShowSources] = useState(false);
  const [showWatchlist, setShowWatchlist] = useState(false);
  const [keywordDraft, setKeywordDraft] = useState('');
  const [newSourceName, setNewSourceName] = useState('');
  const [newSourceUrl, setNewSourceUrl] = useState('');
  const [addingSource, setAddingSource] = useState(false);
  const [sourceFormError, setSourceFormError] = useState('');
  const [linkError, setLinkError] = useState('');

  useFocusEffect(
    useCallback(() => {
      void loadResearch().then(() => refresh(desk));
      void loadSaved();
    }, [desk, refresh, loadSaved, loadResearch]),
  );

  const set = <K extends keyof Filters>(key: K, value: Filters[K]) =>
    setFilters((f) => ({ ...f, [key]: value }));

  const allDeskSources = useMemo(() => [...sources[desk], ...customList], [desk, customList]);
  const disabledSet = useMemo(() => new Set(disabledList), [disabledList]);
  const readSet = useMemo(() => new Set(readIds), [readIds]);

  const baseList = useMemo(
    () => (!state.items.length && isSpace ? [webbArchive] : state.items),
    [state.items, isSpace],
  );

  const unreadCount = useMemo(
    () => baseList.filter((story) => !readSet.has(story.id)).length,
    [baseList, readSet],
  );

  const watchlistCount = useMemo(
    () =>
      watchlist.length
        ? baseList.filter((story) => matchingKeywords(story, watchlist).length > 0).length
        : 0,
    [baseList, watchlist],
  );

  const items = useMemo(() => {
    const topic = topics[filters.topic];
    return baseList.filter((story) => {
      if (unreadOnly && readSet.has(story.id)) return false;
      if (watchlistOnly && matchingKeywords(story, watchlist).length === 0) return false;
      return matches(story, filters, topic);
    });
  }, [filters, baseList, unreadOnly, readSet, watchlistOnly, watchlist]);

  const availability = allDeskSources.filter(
    (source) => source.feed && !disabledSet.has(source.name),
  );
  const errors = availability.filter((source) => !!state.snapshots[source.name]?.problem).length;
  const active = availability.filter(
    (source) => state.snapshots[source.name]?.updated && !state.snapshots[source.name]?.problem,
  ).length;

  const filtered = !!(
    filters.query.trim() ||
    filters.days ||
    filters.kind ||
    filters.publisher ||
    filters.topic ||
    unreadOnly ||
    watchlistOnly
  );

  const clearAllFilters = () => {
    setFilters(defaults);
    setUnreadOnly(false);
    setWatchlistOnly(false);
  };

  const handleAddSource = async () => {
    if (addingSource) return;
    setSourceFormError('');
    const name = newSourceName.trim();
    if (!name) {
      setSourceFormError('Enter a name for the source.');
      return;
    }
    if (allDeskSources.some((s) => s.name.toLowerCase() === name.toLowerCase())) {
      setSourceFormError('A source with this name already exists.');
      return;
    }

    let normalized: { feed: string; site: string; isYouTube: boolean };
    try {
      normalized = normalizeCustomFeedInput(newSourceUrl);
    } catch (e) {
      setSourceFormError(e instanceof Error ? e.message : 'Invalid feed URL.');
      return;
    }

    setAddingSource(true);
    try {
      const candidate = {
        name,
        official: false,
        site: normalized.site,
        feed: normalized.feed,
      };
      const xml = await feedText(candidate.feed);
      const parsed = parseFeed(xml, candidate);
      if (!parsed.length) {
        setSourceFormError('Feed responded, but no stories were found.');
        return;
      }
      addCustomSource(desk, candidate);
      setNewSourceName('');
      setNewSourceUrl('');
      void refresh(desk, true);
    } catch (e) {
      setSourceFormError(feedProblem(e));
    } finally {
      setAddingSource(false);
    }
  };

  const handleAddKeyword = () => {
    const clean = keywordDraft.trim();
    if (!clean) return;
    addKeyword(clean);
    setKeywordDraft('');
  };

  const activeFilterLabels: string[] = [];
  if (filters.publisher && (!isSpace || !spaceQuick.some((q) => q.value === filters.publisher))) {
    activeFilterLabels.push(filters.publisher);
  }
  if (filters.days) {
    const label = dateOptions.find((d) => d.value === filters.days)?.label;
    if (label) activeFilterLabels.push(label);
  }
  if (filters.topic) {
    activeFilterLabels.push(filters.topic);
  }
  const hasDrawerFilters = Boolean(
    filters.days || filters.topic || (filters.publisher && !isSpace),
  );

  const dotColor = state.pending ? ink.accent : active ? ink.live : errors ? ink.danger : ink.quiet;

  const sections = (
    <>
      <DeskHeader
        title={isSpace ? 'Space News' : 'YouTube News'}
        refresh={() => void refresh(desk, true)}
        busy={state.pending}
        right={
          <PressableFeedback
            accessibilityRole="button"
            accessibilityLabel="Toggle sources status"
            onPress={() => {
              void Haptics.selectionAsync();
              setShowSources(!showSources);
            }}
            style={styles.livePill}
          >
            <View style={[styles.dot, { backgroundColor: dotColor }]} />
            <Text numberOfLines={1} style={styles.livePillText}>
              {state.pending ? 'Syncing' : active ? `${active} live` : errors ? 'Offline' : 'Sources'}
            </Text>
          </PressableFeedback>
        }
      />
      <SearchBar
        value={filters.query}
        onChange={(value) => set('query', value)}
        placeholder={isSpace ? 'Search space news' : 'Search YouTube news'}
        filters={() => {
          void Haptics.selectionAsync();
          setShowFilters(!showFilters);
        }}
        expanded={showFilters}
        hasActiveFilters={hasDrawerFilters || activeFilterLabels.length > 0}
      />
      <Choices
        scrollable
        choices={isSpace ? spaceQuick : kinds}
        value={isSpace ? filters.publisher : filters.kind}
        onChange={(value) => set(isSpace ? 'publisher' : 'kind', value)}
      />

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.researchScroll}
        contentContainerStyle={styles.researchBar}
      >
        <PressableFeedback
          accessibilityRole="button"
          accessibilityState={{ selected: unreadOnly }}
          onPress={() => {
            void Haptics.selectionAsync();
            setUnreadOnly((v) => !v);
          }}
          style={[ui.chip, unreadOnly && ui.chipActive]}
        >
          <Text numberOfLines={1} style={[ui.chipText, unreadOnly && ui.chipTextActive]}>
            Unread ({unreadCount})
          </Text>
        </PressableFeedback>

        <PressableFeedback
          accessibilityRole="button"
          accessibilityState={{ selected: watchlistOnly }}
          onPress={() => {
            void Haptics.selectionAsync();
            if (!watchlist.length) {
              setShowWatchlist(true);
            } else {
              setWatchlistOnly((v) => !v);
            }
          }}
          style={[ui.chip, watchlistOnly && styles.watchChipActive]}
        >
          <View style={styles.chipInner}>
            <Sparkles
              size={12}
              color={watchlistOnly ? ink.amber : ink.secondary}
              strokeWidth={1.85}
            />
            <Text
              numberOfLines={1}
              style={[ui.chipText, watchlistOnly && styles.watchChipTextActive]}
            >
              Watchlist{watchlist.length ? ` (${watchlistCount})` : ''}
            </Text>
          </View>
        </PressableFeedback>

        <PressableFeedback
          accessibilityRole="button"
          onPress={() => {
            void Haptics.selectionAsync();
            setShowWatchlist((v) => !v);
          }}
          style={[ui.chip, showWatchlist && ui.chipActive]}
        >
          <Text numberOfLines={1} style={[ui.chipText, showWatchlist && ui.chipTextActive]}>
            {showWatchlist ? 'Hide keywords' : 'Keywords'}
          </Text>
        </PressableFeedback>

        {unreadCount > 0 && (
          <PressableFeedback
            accessibilityRole="button"
            onPress={() => {
              void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
              markAllRead(items.map((s) => s.id));
            }}
            style={ui.chip}
          >
            <View style={styles.chipInner}>
              <CheckCheck size={13} color={ink.secondary} strokeWidth={1.8} />
              <Text numberOfLines={1} style={ui.chipText}>
                Mark all read
              </Text>
            </View>
          </PressableFeedback>
        )}
      </ScrollView>

      {showWatchlist && (
        <View style={[ui.panel, styles.controls]}>
          <Text style={ui.label}>Watchlist keywords</Text>
          <View style={styles.inlineForm}>
            <TextInput
              value={keywordDraft}
              onChangeText={setKeywordDraft}
              placeholder="e.g. Starship, JWST, Shorts, Monetization"
              placeholderTextColor={ink.quiet}
              style={styles.textInput}
              returnKeyType="done"
              onSubmitEditing={handleAddKeyword}
            />
            <Action
              title="Add"
              primary
              onPress={handleAddKeyword}
              icon={<Plus size={14} color={ink.black} strokeWidth={2} />}
            />
          </View>
          {watchlist.length > 0 ? (
            <View style={ui.wrap}>
              {watchlist.map((word) => (
                <PressableFeedback
                  key={word}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove keyword ${word}`}
                  onPress={() => removeKeyword(word)}
                  style={[ui.chip, ui.chipActive]}
                >
                  <View style={styles.chipInner}>
                    <Text numberOfLines={1} style={[ui.chipText, ui.chipTextActive]}>
                      {word}
                    </Text>
                    <X size={12} color={ink.accent} strokeWidth={2} />
                  </View>
                </PressableFeedback>
              ))}
            </View>
          ) : (
            <Text style={ui.small}>
              Add topics you track. Matching stories are highlighted automatically.
            </Text>
          )}
        </View>
      )}

      {activeFilterLabels.length > 0 && !showFilters && (
        <View style={[ui.wrap, { marginTop: 10 }]}>
          {activeFilterLabels.map((label) => (
            <View key={label} style={[ui.chip, ui.chipActive]}>
              <Text numberOfLines={1} style={[ui.chipText, ui.chipTextActive]}>
                {label}
              </Text>
            </View>
          ))}
          <Action title="Reset" onPress={clearAllFilters} />
        </View>
      )}

      {showFilters && (
        <View style={[ui.panel, styles.controls]}>
          <Choices
            label="Publisher"
            choices={[
              { label: 'All publishers', value: '' },
              ...availability.map((s) => ({ label: s.name, value: s.name })),
            ]}
            value={filters.publisher}
            onChange={(value) => set('publisher', value)}
          />
          <Choices
            label="Published"
            choices={dateOptions}
            value={filters.days}
            onChange={(value) => set('days', value)}
          />
          {!isSpace && (
            <Choices
              label="Topic"
              choices={[
                { label: 'All topics', value: '' },
                ...Object.keys(topics).map((value) => ({ label: value, value })),
              ]}
              value={filters.topic}
              onChange={(value) => set('topic', value)}
            />
          )}
          <Action title="Clear filters" onPress={clearAllFilters} />
        </View>
      )}

      <PressableFeedback
        accessibilityRole="button"
        accessibilityState={{ expanded: showSources }}
        onPress={() => setShowSources(!showSources)}
        style={styles.status}
      >
        <View style={styles.statusStart}>
          <Activity size={16} strokeWidth={1.8} color={ink.accent} />
          <Text style={styles.statusLabel}>Sources ({availability.length} active)</Text>
        </View>
        <View style={styles.statusEnd}>
          <View style={[styles.dot, { backgroundColor: dotColor }]} />
          <Text numberOfLines={1} style={ui.small}>
            {state.pending
              ? 'Updating…'
              : active
                ? `${active} live`
                : errors
                  ? 'Feeds unavailable'
                  : 'Not synced'}
          </Text>
          {showSources ? (
            <ChevronUp size={15} strokeWidth={1.8} color={ink.quiet} />
          ) : (
            <ChevronDown size={15} strokeWidth={1.8} color={ink.quiet} />
          )}
        </View>
      </PressableFeedback>

      {showSources && (
        <View style={[ui.panel, { marginTop: 10 }]}>
          {allDeskSources.map((source) => {
            const isCustom = customList.some((c) => c.name === source.name);
            const enabled = !disabledSet.has(source.name);
            const snap = state.snapshots[source.name];
            const sourceDot = !source.feed || !enabled
              ? ink.quiet
              : snap?.problem
                ? ink.danger
                : snap?.updated
                  ? ink.live
                  : ink.quiet;
            return (
              <View key={source.name} style={styles.sourceRow}>
                <View style={{ flex: 1, gap: 2 }}>
                  <View style={styles.statusStart}>
                    <View style={[styles.dot, { backgroundColor: sourceDot }]} />
                    <Text style={[ui.label, !enabled && styles.disabledLabel]}>
                      {source.name}
                      {isCustom ? ' · Custom' : ''}
                    </Text>
                  </View>
                  <Text style={ui.small}>
                    {!enabled
                      ? 'Disabled'
                      : source.feed
                        ? (snap?.problem ??
                          (snap?.updated
                            ? (() => {
                                const count = snap.stories.length;
                                return count === 1 ? '1 story' : `${count} stories`;
                              })()
                            : 'Not checked yet'))
                        : 'Official page · no feed configured'}
                  </Text>
                </View>
                {source.feed && (
                  <Switch
                    value={enabled}
                    onValueChange={() => toggleSourceEnabled(desk, source.name)}
                    trackColor={{ false: ink.lineStrong, true: ink.accentBorder }}
                    thumbColor={enabled ? ink.accent : ink.quiet}
                  />
                )}
                {isCustom && (
                  <Button
                    accessibilityLabel={`Remove ${source.name}`}
                    variant="secondary"
                    size="sm"
                    isIconOnly
                    style={styles.sourceOpen}
                    onPress={() => removeCustomSource(desk, source.name)}
                  >
                    <Trash2 size={15} strokeWidth={1.8} color={ink.danger} />
                  </Button>
                )}
                <Button
                  accessibilityLabel={`Open ${source.name}`}
                  variant="secondary"
                  size="sm"
                  isIconOnly
                  style={styles.sourceOpen}
                  onPress={() => {
                    setLinkError('');
                    void openLink(source.site).catch(() => {
                      setLinkError('Could not open this source.');
                    });
                  }}
                >
                  <ArrowUpRight size={16} strokeWidth={1.8} color={ink.accent} />
                </Button>
              </View>
            );
          })}

          <View style={styles.addSourceBox}>
            <Text style={ui.label}>Add RSS feed or YouTube channel</Text>
            <TextInput
              value={newSourceName}
              onChangeText={setNewSourceName}
              placeholder="Source name (e.g. Everyday Astronaut)"
              placeholderTextColor={ink.quiet}
              style={styles.textInput}
            />
            <TextInput
              value={newSourceUrl}
              onChangeText={setNewSourceUrl}
              placeholder="RSS URL or YouTube channel URL / UC... ID"
              placeholderTextColor={ink.quiet}
              autoCapitalize="none"
              autoCorrect={false}
              style={styles.textInput}
            />
            {!!sourceFormError && <ErrorText>{sourceFormError}</ErrorText>}
            <View style={ui.wrap}>
              <Action
                title="Test & Add Source"
                primary
                busy={addingSource}
                onPress={() => void handleAddSource()}
                icon={<Plus size={14} color={ink.black} strokeWidth={2} />}
              />
            </View>
          </View>

          {!!linkError && <ErrorText>{linkError}</ErrorText>}
        </View>
      )}

      {state.storageError && <ErrorText>Could not read or save the feed cache.</ErrorText>}
      {!state.pending && errors > 0 && (
        <View style={styles.notice}>
          <CircleAlert size={14} color={ink.quiet} strokeWidth={1.8} />
          <Text style={[ui.small, { flex: 1 }]}>
            {errors === 1 ? '1 feed is unavailable.' : `${errors} feeds are unavailable.`}{' '}
            {active ? 'Other sources are still shown.' : 'Check your connection and refresh.'}
          </Text>
        </View>
      )}
      <View style={styles.section}>
        <View style={styles.statusStart}>
          {items[0]?.archive ? (
            <Globe2 size={17} strokeWidth={1.8} color={ink.accent} />
          ) : (
            <Radio size={17} strokeWidth={1.8} color={ink.accent} />
          )}
          <Text style={ui.heading}>
            {items[0]?.archive ? 'From the archive' : 'Latest stories'}
          </Text>
        </View>
        {state.updated && !items[0]?.archive ? (
          <Text numberOfLines={2} style={styles.time}>
            Updated {latestTime(state.updated)}
          </Text>
        ) : null}
      </View>
    </>
  );

  return (
    <SafeAreaView className="px-safe" edges={['top', 'left', 'right']} style={ui.root}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          renderItem={({ item, index }) => <NewsCard story={item} featured={index === 0} />}
          ListHeaderComponent={sections}
          contentContainerStyle={ui.frame}
          keyboardShouldPersistTaps="handled"
          initialNumToRender={5}
          windowSize={7}
          refreshControl={
            <RefreshControl
              refreshing={state.pending && state.items.length > 0}
              onRefresh={() => void refresh(desk, true)}
              tintColor={ink.accent}
              colors={[ink.accent]}
              progressBackgroundColor={ink.panel}
            />
          }
          ItemSeparatorComponent={() => <View style={{ height: 14 }} />}
          ListEmptyComponent={
            state.pending || !state.hydrated ? (
              <View style={styles.skeleton}>
                <Skeleton className="h-44 w-full rounded-3xl" />
                <Skeleton className="h-6 w-4/5 rounded-md" />
                <Skeleton className="h-4 w-2/3 rounded-md" />
              </View>
            ) : (
              <Empty
                text={
                  filtered
                    ? 'No stories match these filters.'
                    : errors
                      ? 'No live stories could be loaded.'
                      : 'No stories are available yet.'
                }
                action={filtered ? 'Clear filters' : 'Refresh'}
                onPress={filtered ? clearAllFilters : () => void refresh(desk, true)}
                error={!filtered && !!errors}
              />
            )
          }
        />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  controls: { marginTop: 10 },
  livePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 32,
    paddingHorizontal: 11,
    borderRadius: 999,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.lineStrong,
  },
  livePillText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: ink.secondary,
  },
  researchScroll: {
    marginTop: 8,
  },
  researchBar: {
    flexDirection: 'row',
    gap: 7,
    alignItems: 'center',
    paddingRight: 6,
  },
  watchChipActive: {
    borderColor: ink.amberBorder,
    backgroundColor: ink.amberSoft,
  },
  watchChipTextActive: {
    color: ink.amber,
    fontWeight: '700',
  },
  chipInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  inlineForm: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  textInput: {
    flex: 1,
    minHeight: 40,
    backgroundColor: ink.raised,
    borderColor: ink.lineStrong,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    color: ink.text,
    fontSize: 13,
  },
  addSourceBox: {
    marginTop: 8,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: ink.line,
    gap: 8,
  },
  disabledLabel: {
    color: ink.quiet,
  },
  status: {
    marginTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 14,
    minHeight: 40,
    borderWidth: 1,
    borderColor: ink.line,
    borderRadius: 14,
    backgroundColor: ink.panel,
  },
  statusStart: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 },
  statusEnd: { flexDirection: 'row', gap: 7, alignItems: 'center', flexShrink: 1 },
  dot: { width: 7, height: 7, borderRadius: 999 },
  statusLabel: { fontSize: 12.5, color: ink.text, fontWeight: '600' },
  sourceRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  sourceOpen: {
    borderRadius: 999,
    backgroundColor: ink.surfaceSoft,
    borderWidth: 1,
    borderColor: ink.lineStrong,
  },
  notice: {
    flexDirection: 'row',
    gap: 7,
    alignItems: 'center',
    marginTop: 8,
    paddingHorizontal: 4,
  },
  section: {
    marginTop: 16,
    marginBottom: 10,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  time: { fontSize: 12, color: ink.quiet, textAlign: 'right', flexShrink: 1 },
  skeleton: { gap: 12, marginTop: 10 },
});
