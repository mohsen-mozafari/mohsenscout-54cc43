import { useFocusEffect, useNavigation, useRouter } from 'expo-router';
import { PressableFeedback, Skeleton } from 'heroui-native';
import { Bookmark, Clock, Gauge, Pin, X } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Platform, StyleSheet, Text, View } from 'react-native';
import { subscribeActiveTabPress } from '@/lib/navigation';
import { SafeAreaView } from '@/components/ui/primitives/SafeAreaView';
import { CosmicBackdrop } from '@/components/scout/CosmicBackdrop';
import {
  Action,
  Choices,
  DeskHeader,
  Empty,
  ErrorText,
  SearchBar,
  ui,
  type Choice,
} from '@/components/scout/DeskUI';
import { VideoCard } from '@/components/scout/VideoCard';
import { VideoPlayerModal } from '@/components/scout/VideoPlayerModal';
import { getKey } from '@/lib/scout/connection';
import {
  DAILY_YOUTUBE_QUOTA_LIMIT,
  useResearch,
} from '@/lib/scout/research-store';
import { ink } from '@/lib/scout/theme';
import {
  apiProblem,
  defaultOptions,
  searchVideos,
  type Options,
  type Video,
} from '@/lib/scout/youtube';

const orders: Choice<Options['order']>[] = [
  { label: 'Relevance', value: 'relevance' },
  { label: 'Newest', value: 'date' },
  { label: 'Most viewed', value: 'viewCount' },
];
const durations: Choice<Options['duration']>[] = [
  { label: 'Any', value: 'any' },
  { label: 'Under 4 min', value: 'short' },
  { label: '4 to 20 min', value: 'medium' },
  { label: 'Over 20 min', value: 'long' },
];
const dates: Choice<number>[] = [
  { label: 'Any time', value: 0 },
  { label: 'Today', value: 1 },
  { label: 'Week', value: 7 },
  { label: 'Month', value: 30 },
  { label: 'Year', value: 365 },
];

export default function YouTubeSearch() {
  const router = useRouter();
  const navigation = useNavigation();
  const listRef = useRef<FlatList<Video>>(null);

  useEffect(() => {
    return subscribeActiveTabPress(navigation, () => {
      listRef.current?.scrollToOffset({ offset: 0, animated: true });
    });
  }, [navigation]);
  const [key, setKey] = useState('');
  const [checking, setChecking] = useState(true);
  const [query, setQuery] = useState('');
  const [options, setOptions] = useState<Options>(defaultOptions);
  const [filters, setFilters] = useState(false);
  const [items, setItems] = useState<Video[]>([]);
  const [next, setNext] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const [searched, setSearched] = useState(false);
  const [error, setError] = useState('');
  const [playing, setPlaying] = useState<Video | null>(null);
  const hydrated = useRef(false);
  const userInteracted = useRef(false);
  const runId = useRef(0);
  const loadingMore = useRef(false);

  const loadResearch = useResearch((s) => s.load);
  const searchHistory = useResearch((s) => s.searchHistory);
  const savedSearches = useResearch((s) => s.savedSearches);
  const savedVideos = useResearch((s) => s.savedVideos);
  const quota = useResearch((s) => s.quota);
  const pushSearchHistory = useResearch((s) => s.pushSearchHistory);
  const removeSearchHistory = useResearch((s) => s.removeSearchHistory);
  const clearSearchHistory = useResearch((s) => s.clearSearchHistory);
  const saveSearch = useResearch((s) => s.saveSearch);
  const removeSavedSearch = useResearch((s) => s.removeSavedSearch);
  const setLastSearch = useResearch((s) => s.setLastSearch);
  const toggleSavedVideo = useResearch((s) => s.toggleSavedVideo);
  const recordQuotaUsage = useResearch((s) => s.recordQuotaUsage);

  useEffect(() => {
    void loadResearch().then(() => {
      if (hydrated.current || userInteracted.current) return;
      hydrated.current = true;
      const savedSession = useResearch.getState().lastSearch;
      if (savedSession) {
        setQuery(savedSession.query);
        setOptions(savedSession.options);
        setItems(savedSession.items);
        setNext(savedSession.next);
        setSearched(savedSession.items.length > 0);
      }
    });
  }, [loadResearch]);

  const savedIds = useMemo(() => new Set(savedVideos.map((v) => v.id)), [savedVideos]);
  const quotaPct = Math.min(100, Math.round((quota.used / DAILY_YOUTUBE_QUOTA_LIMIT) * 100));

  useFocusEffect(
    useCallback(() => {
      let active = true;
      void getKey()
        .then((saved: string) => {
          if (active) setKey(saved);
        })
        .catch(() => {
          if (active) setError('Could not read the saved YouTube API key.');
        })
        .finally(() => {
          if (active) setChecking(false);
        });
      return () => {
        active = false;
      };
    }, []),
  );

  const configured = !!key;

  const activeFilters = [
    options.order !== 'relevance'
      ? orders.find((o) => o.value === options.order)?.label
      : undefined,
    options.duration !== 'any'
      ? durations.find((d) => d.value === options.duration)?.label
      : undefined,
    options.days !== 0 ? dates.find((d) => d.value === options.days)?.label : undefined,
    options.count !== defaultOptions.count ? `${options.count} per page` : undefined,
  ].filter((x): x is string => Boolean(x));

  const run = async (more = false, override?: { query?: string; options?: Options }) => {
    userInteracted.current = true;
    const activeQuery = (override?.query ?? query).trim();
    const activeOptions = override?.options ?? options;
    if (override?.query !== undefined) setQuery(override.query);
    if (override?.options !== undefined) setOptions(override.options);
    if (!configured || !activeQuery) return;
    if (more && loadingMore.current) return;
    const id = ++runId.current;
    loadingMore.current = more;
    setBusy(true);
    setError('');
    try {
      const page = await searchVideos(
        activeQuery,
        activeOptions,
        key,
        more ? next : undefined,
      );
      if (id !== runId.current) return;
      // YouTube Data API search.list = 100 units, videos.list = 1 unit
      recordQuotaUsage(101);
      const nextItems = more
        ? [...items, ...page.items.filter((v) => !items.some((x) => x.id === v.id))]
        : page.items;
      setItems(nextItems);
      setNext(page.next);
      setSearched(true);
      if (!more) {
        pushSearchHistory(activeQuery);
      }
      setLastSearch({
        query: activeQuery,
        options: activeOptions,
        items: nextItems,
        next: page.next,
        savedAt: Date.now(),
      });
    } catch (e) {
      if (id !== runId.current) return;
      setError(apiProblem(e));
    } finally {
      if (id === runId.current) {
        loadingMore.current = false;
        setBusy(false);
      }
    }
  };

  const set = <K extends keyof Options>(field: K, value: Options[K]) => {
    userInteracted.current = true;
    setOptions((prev) => ({ ...prev, [field]: value }));
  };

  return (
    <SafeAreaView style={ui.root} edges={['top', 'left', 'right']}>
      <CosmicBackdrop />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1 }}
      >
        <FlatList
          ref={listRef}
          data={items}
          keyExtractor={(item) => item.id}
          contentContainerStyle={ui.frame}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          ItemSeparatorComponent={() => <View style={{ height: 14 }} />}
          renderItem={({ item }) => (
            <VideoCard
              video={item}
              onPlay={() => setPlaying(item)}
              saved={savedIds.has(item.id)}
              onToggleSave={() => toggleSavedVideo(item)}
            />
          )}
          ListHeaderComponent={
            <>
              <DeskHeader
                title="YouTube Search"
                right={
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7 }}>
                    {configured && (
                      <View
                        style={[
                          styles.quotaBadge,
                          quotaPct >= 80 ? styles.quotaBadgeHigh : null,
                        ]}
                      >
                        <Gauge
                          size={12}
                          color={quotaPct >= 80 ? ink.amber : ink.accent}
                          strokeWidth={2}
                        />
                        <Text
                          style={[
                            styles.quotaText,
                            quotaPct >= 80 ? { color: ink.amber } : null,
                          ]}
                        >
                          {quotaPct}%
                        </Text>
                      </View>
                    )}
                    <PressableFeedback
                      accessibilityRole="button"
                      onPress={() => router.navigate('/library')}
                      style={[styles.apiBadge, configured ? styles.apiBadgeLive : null]}
                    >
                      <View
                        style={[
                          styles.apiDot,
                          { backgroundColor: configured ? ink.live : ink.amber },
                        ]}
                      />
                      <Text
                        numberOfLines={1}
                        style={[styles.apiBadgeText, configured ? styles.apiBadgeTextLive : null]}
                      >
                        {checking ? 'Checking' : configured ? 'API Ready' : 'Add Key'}
                      </Text>
                    </PressableFeedback>
                  </View>
                }
              />
              <SearchBar
                value={query}
                onChange={(nextQuery) => {
                  userInteracted.current = true;
                  setQuery(nextQuery);
                }}
                placeholder="Search YouTube videos"
                submit={() => void run()}
                submitBusy={busy}
                showSubmitButton={configured && query.trim().length > 0}
                filters={() => setFilters((v) => !v)}
                expanded={filters}
                hasActiveFilters={activeFilters.length > 0}
              />
              {activeFilters.length > 0 && !filters && (
                <View style={[ui.wrap, { marginBottom: 10 }]}>
                  {activeFilters.map((label) => (
                    <View key={label} style={[ui.chip, ui.chipActive]}>
                      <Text numberOfLines={1} style={[ui.chipText, ui.chipTextActive]}>
                        {label}
                      </Text>
                    </View>
                  ))}
                  <Action title="Reset" onPress={() => setOptions(defaultOptions)} />
                </View>
              )}
              {filters && (
                <View style={[ui.panel, { marginBottom: 12 }]}>
                  <Choices
                    label="Sort by"
                    choices={orders}
                    value={options.order}
                    onChange={(v) => set('order', v)}
                  />
                  <Choices
                    label="Duration"
                    choices={durations}
                    value={options.duration}
                    onChange={(v) => set('duration', v)}
                  />
                  <Choices
                    label="Published"
                    choices={dates}
                    value={options.days}
                    onChange={(v) => set('days', v)}
                  />
                  <Choices
                    label="Results per page"
                    choices={[10, 15, 25, 50].map((value) => ({ value, label: String(value) }))}
                    value={options.count}
                    onChange={(v) => set('count', v)}
                  />
                </View>
              )}
              {!!query.trim() && (
                <View style={ui.wrap}>
                  <Action
                    title="Pin search"
                    onPress={() => saveSearch(query, options)}
                    icon={<Pin color={ink.accent} size={14} strokeWidth={1.85} />}
                  />
                </View>
              )}

              {savedSearches.length > 0 && (
                <View style={styles.historyBlock}>
                  <View style={styles.historyHeader}>
                    <Bookmark size={13} color={ink.accent} strokeWidth={1.8} />
                    <Text style={ui.small}>Pinned searches</Text>
                  </View>
                  <View style={ui.wrap}>
                    {savedSearches.map((saved) => (
                      <View key={saved.id} style={[ui.chip, ui.chipActive, styles.chipWithRemove]}>
                        <PressableFeedback
                          accessibilityRole="button"
                          onPress={() =>
                            void run(false, { query: saved.query, options: saved.options })
                          }
                        >
                          <Text numberOfLines={1} style={[ui.chipText, ui.chipTextActive]}>
                            {saved.query}
                          </Text>
                        </PressableFeedback>
                        <PressableFeedback
                          accessibilityRole="button"
                          accessibilityLabel={`Remove pinned search ${saved.query}`}
                          onPress={() => removeSavedSearch(saved.id)}
                          hitSlop={6}
                        >
                          <X size={12} color={ink.accent} strokeWidth={2} />
                        </PressableFeedback>
                      </View>
                    ))}
                  </View>
                </View>
              )}

              {searchHistory.length > 0 && (
                <View style={styles.historyBlock}>
                  <View style={styles.historyHeaderRow}>
                    <View style={styles.historyHeader}>
                      <Clock size={13} color={ink.quiet} strokeWidth={1.8} />
                      <Text style={ui.small}>Recent</Text>
                    </View>
                    <PressableFeedback accessibilityRole="button" onPress={clearSearchHistory}>
                      <Text style={styles.clearLink}>Clear</Text>
                    </PressableFeedback>
                  </View>
                  <View style={ui.wrap}>
                    {searchHistory.map((term) => (
                      <View key={term} style={[ui.chip, styles.chipWithRemove]}>
                        <PressableFeedback
                          accessibilityRole="button"
                          onPress={() => void run(false, { query: term })}
                        >
                          <Text numberOfLines={1} style={ui.chipText}>
                            {term}
                          </Text>
                        </PressableFeedback>
                        <PressableFeedback
                          accessibilityRole="button"
                          accessibilityLabel={`Remove ${term} from history`}
                          onPress={() => removeSearchHistory(term)}
                          hitSlop={6}
                        >
                          <X size={12} color={ink.quiet} strokeWidth={2} />
                        </PressableFeedback>
                      </View>
                    ))}
                  </View>
                </View>
              )}

              {!!error && (items.length > 0 || !configured) && (
                <View style={{ marginTop: 14 }}>
                  <ErrorText>{error}</ErrorText>
                </View>
              )}
              {items.length > 0 && (
                <Text style={[ui.heading, { marginTop: 22, marginBottom: 12 }]}>
                  {items.length === 1 ? '1 video' : `${items.length} videos`}
                </Text>
              )}
            </>
          }
          ListEmptyComponent={
            <View style={{ marginTop: 18 }}>
              {busy || checking ? (
                <View style={{ gap: 12 }}>
                  <Skeleton className="h-44 w-full rounded-3xl" />
                  <Skeleton className="h-5 w-4/5 rounded-md" />
                </View>
              ) : !configured ? (
                <Empty
                  text="Add your YouTube Data API key to search public videos."
                  action="Open Library"
                  onPress={() => router.navigate('/library')}
                />
              ) : searched ? (
                <Empty
                  text="No videos matched your search."
                  action="Clear search"
                  onPress={() => {
                    setQuery('');
                    setSearched(false);
                    setNext(undefined);
                    setItems([]);
                    setOptions(defaultOptions);
                    setLastSearch(null);
                  }}
                />
              ) : error ? (
                <Empty
                  text={error}
                  action={query.trim() ? 'Retry' : undefined}
                  onPress={query.trim() ? () => void run() : undefined}
                  error
                />
              ) : (
                <Empty text="Find public videos on YouTube." />
              )}
            </View>
          }
          ListFooterComponent={
            next ? (
              <View style={{ marginTop: 14 }}>
                <Action title="Load more" onPress={() => void run(true)} busy={busy} />
              </View>
            ) : undefined
          }
        />
      </KeyboardAvoidingView>
      <VideoPlayerModal
        video={playing}
        queue={items}
        onSelect={setPlaying}
        onClose={() => setPlaying(null)}
        saved={playing ? savedIds.has(playing.id) : false}
        onToggleSave={toggleSavedVideo}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  quotaBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    height: 32,
    paddingHorizontal: 9,
    borderRadius: 999,
    backgroundColor: ink.accentSoft,
    borderWidth: 1,
    borderColor: ink.accentBorder,
  },
  quotaBadgeHigh: {
    backgroundColor: ink.amberSoft,
    borderColor: ink.amberBorder,
  },
  quotaText: {
    fontSize: 11,
    fontWeight: '700',
    color: ink.accent,
    fontVariant: ['tabular-nums'],
  },
  apiBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 32,
    paddingHorizontal: 11,
    borderRadius: 999,
    backgroundColor: ink.amberSoft,
    borderWidth: 1,
    borderColor: ink.amberBorder,
  },
  apiBadgeLive: {
    backgroundColor: ink.liveSoft,
    borderColor: ink.liveBorder,
  },
  apiDot: {
    width: 7,
    height: 7,
    borderRadius: 999,
  },
  apiBadgeText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: ink.amber,
  },
  apiBadgeTextLive: {
    color: ink.live,
  },
  historyBlock: {
    marginTop: 14,
    gap: 8,
  },
  historyHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  historyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  clearLink: {
    color: ink.accent,
    fontSize: 12,
    fontWeight: '600',
  },
  chipWithRemove: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
});
