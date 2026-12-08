import { Button, PressableFeedback, Skeleton } from 'heroui-native';
import {
  Activity,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  Globe2,
  Radio,
} from 'lucide-react-native';
import { useCallback, useMemo, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect } from 'expo-router';
import { useNews, useSaved } from '@/lib/scout/news-store';
import { matches, type Filters } from '@/lib/scout/feed';
import { sources, topics, type Desk } from '@/lib/scout/sources';
import { webbArchive } from '@/lib/scout/archive';
import { ink } from '@/lib/scout/theme';
import {
  Action,
  Choices,
  DeskHeader,
  Empty,
  ErrorText,
  openLink,
  ScreenBackdrop,
  SearchBar,
  ui,
} from './DeskUI';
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
  const [filters, setFilters] = useState(defaults);
  const [showFilters, setShowFilters] = useState(false);
  const [showSources, setShowSources] = useState(false);
  const [linkError, setLinkError] = useState('');

  useFocusEffect(
    useCallback(() => {
      void refresh(desk);
      void loadSaved();
    }, [desk, refresh, loadSaved]),
  );

  const set = <K extends keyof Filters>(key: K, value: Filters[K]) =>
    setFilters((f) => ({ ...f, [key]: value }));

  const items = useMemo(() => {
    const topic = topics[filters.topic];
    const list = !state.items.length && isSpace ? [webbArchive] : state.items;
    return list.filter((story) => matches(story, filters, topic));
  }, [filters, state.items, isSpace]);

  const availability = sources[desk].filter((source) => source.feed);
  const errors = availability.filter((source) => !!state.snapshots[source.name]?.problem).length;
  const active = availability.filter(
    (source) => state.snapshots[source.name]?.updated && !state.snapshots[source.name]?.problem,
  ).length;
  const filtered = !!(
    filters.query.trim() ||
    filters.days ||
    filters.kind ||
    filters.publisher ||
    filters.topic
  );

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
      />
      <SearchBar
        value={filters.query}
        onChange={(value) => set('query', value)}
        placeholder={isSpace ? 'Search space news' : 'Search YouTube news'}
        filters={() => setShowFilters(!showFilters)}
        expanded={showFilters}
        hasActiveFilters={hasDrawerFilters || activeFilterLabels.length > 0}
      />
      <Choices
        choices={isSpace ? spaceQuick : kinds}
        value={isSpace ? filters.publisher : filters.kind}
        onChange={(value) => set(isSpace ? 'publisher' : 'kind', value)}
      />
      {activeFilterLabels.length > 0 && !showFilters && (
        <View style={[ui.wrap, { marginTop: 10 }]}>
          {activeFilterLabels.map((label) => (
            <View key={label} style={[ui.chip, ui.chipActive]}>
              <Text numberOfLines={1} style={[ui.chipText, ui.chipTextActive]}>
                {label}
              </Text>
            </View>
          ))}
          <Action title="Reset" onPress={() => setFilters(defaults)} />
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
          <Action title="Clear filters" onPress={() => setFilters(defaults)} />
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
          <Text style={styles.statusLabel}>Source status</Text>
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
          {sources[desk].map((source) => {
            const snap = state.snapshots[source.name];
            const sourceDot = !source.feed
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
                    <Text style={ui.label}>{source.name}</Text>
                  </View>
                  <Text style={ui.small}>
                    {source.feed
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
      <ScreenBackdrop />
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
                onPress={filtered ? () => setFilters(defaults) : () => void refresh(desk, true)}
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
  controls: { marginTop: 12 },
  status: {
    marginTop: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 15,
    minHeight: 46,
    borderWidth: 1,
    borderColor: ink.line,
    borderRadius: 18,
    backgroundColor: ink.glass,
  },
  statusStart: { flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 1 },
  statusEnd: { flexDirection: 'row', gap: 7, alignItems: 'center', flexShrink: 1 },
  dot: { width: 7, height: 7, borderRadius: 999 },
  statusLabel: { fontSize: 13, color: ink.text, fontWeight: '600' },
  sourceRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  sourceOpen: {
    borderRadius: 999,
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderWidth: 1,
    borderColor: ink.lineStrong,
  },
  notice: {
    flexDirection: 'row',
    gap: 7,
    alignItems: 'center',
    marginTop: 10,
    paddingHorizontal: 4,
  },
  section: {
    marginTop: 22,
    marginBottom: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  time: { fontSize: 12, color: ink.quiet, textAlign: 'right', flexShrink: 1 },
  skeleton: { gap: 12, marginTop: 10 },
});
