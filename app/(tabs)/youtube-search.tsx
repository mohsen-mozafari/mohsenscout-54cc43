import { useCallback, useRef, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { Bookmark, Clock, Pin, X } from 'lucide-react-native';
import {
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { PressableFeedback, Skeleton } from 'heroui-native';
import {
  Action,
  Choices,
  DeskHeader,
  Empty,
  ErrorText,
  SearchBar,
  ui,
} from '@/components/scout/DeskUI';
import { VideoCard } from '@/components/scout/VideoCard';
import { VideoPlayerModal } from '@/components/scout/VideoPlayerModal';
import { getKey, useConnection } from '@/lib/scout/connection';
import { useResearch } from '@/lib/scout/research-store';
import {
  apiProblem,
  defaultOptions,
  invalidKey,
  searchVideos,
  type Options,
  type Video,
} from '@/lib/scout/youtube';
import { ink } from '@/lib/scout/theme';

const orders: { label: string; value: Options['order'] }[] = [
  { label: 'Relevance', value: 'relevance' },
  { label: 'Most Recent', value: 'date' },
  { label: 'Most Viewed', value: 'viewCount' },
];
const durations: { label: string; value: Options['duration'] }[] = [
  { label: 'Any length', value: 'any' },
  { label: 'Short', value: 'short' },
  { label: 'Medium', value: 'medium' },
  { label: 'Long', value: 'long' },
];
const dates = [
  { label: 'Any Time', value: 0 },
  { label: 'Last 24 Hours', value: 1 },
  { label: 'Last Week', value: 7 },
  { label: 'Last Month', value: 30 },
  { label: 'Last 3 Months', value: 90 },
  { label: 'Last Year', value: 365 },
];

export default function YouTubeSearch() {
  const revision = useConnection((s) => s.revision);
  return <SearchScreen key={revision} />;
}

function SearchScreen() {
  const router = useRouter();
  const configured = useConnection((s) => s.configured);
  const mark = useConnection((s) => s.mark);
  const init = useConnection((s) => s.initialize);

  const loadResearch = useResearch((s) => s.load);
  const searchHistory = useResearch((s) => s.searchHistory);
  const savedSearches = useResearch((s) => s.savedSearches);
  const savedVideos = useResearch((s) => s.savedVideos);
  const pushSearchHistory = useResearch((s) => s.pushSearchHistory);
  const removeSearchHistory = useResearch((s) => s.removeSearchHistory);
  const clearSearchHistory = useResearch((s) => s.clearSearchHistory);
  const saveSearch = useResearch((s) => s.saveSearch);
  const removeSavedSearch = useResearch((s) => s.removeSavedSearch);
  const setLastSearch = useResearch((s) => s.setLastSearch);
  const toggleSavedVideo = useResearch((s) => s.toggleSavedVideo);

  const [query, setQuery] = useState('');
  const [options, setOptions] = useState(defaultOptions);
  const [filters, setFilters] = useState(false);
  const [items, setItems] = useState<Video[]>([]);
  const [playing, setPlaying] = useState<Video | null>(null);
  const [next, setNext] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [searched, setSearched] = useState(false);
  const [checking, setChecking] = useState(true);
  const restoredRef = useRef(false);
  const active = useRef<AbortController | null>(null);
  const submitted = useRef<{ query: string; options: Options; date: number } | null>(null);

  useFocusEffect(
    useCallback(() => {
      void loadResearch().then(() => {
        if (restoredRef.current) return;
        restoredRef.current = true;
        const saved = useResearch.getState().lastSearch;
        if (saved && saved.items.length > 0) {
          setQuery(saved.query);
          setOptions(saved.options);
          setItems(saved.items);
          setNext(saved.next);
          setSearched(true);
          submitted.current = {
            query: saved.query,
            options: saved.options,
            date: saved.savedAt,
          };
        }
      });
      void init()
        .catch(() => {
          setError('Could not read the saved key. Check Library.');
        })
        .finally(() => setChecking(false));
      return () => {
        active.current?.abort();
        active.current = null;
        setBusy(false);
      };
    }, [init, loadResearch]),
  );

  const run = async (more = false, override?: { query: string; options?: Options }) => {
    if (active.current) return;
    const activeQuery = (override?.query ?? query).trim();
    const activeOptions = override?.options ?? options;

    if (!activeQuery && !more) {
      setError('Enter a search term.');
      return;
    }
    if (!configured) {
      setError('Add a YouTube API key in Library first.');
      return;
    }
    const params = more
      ? submitted.current
      : { query: activeQuery, options: activeOptions, date: Date.now() };
    if (!params || (more && !next)) return;

    if (override) {
      setQuery(override.query);
      if (override.options) setOptions(override.options);
    }

    Keyboard.dismiss();
    setBusy(true);
    setError('');
    const controller = new AbortController();
    active.current = controller;
    if (!more) {
      setNext(undefined);
      setSearched(false);
    }
    try {
      let key: string;
      try {
        key = await getKey();
      } catch {
        if (!controller.signal.aborted) {
          setError('Could not read the saved key. Check Library.');
        }
        return;
      }
      if (!key) {
        if (!controller.signal.aborted) {
          setError('Add a YouTube API key in Library first.');
        }
        return;
      }
      const page = await searchVideos(
        params.query,
        params.options,
        key,
        more ? next : undefined,
        controller.signal,
        params.date,
      );
      if (controller.signal.aborted) return;
      mark('Connected');
      submitted.current = params;
      if (!more) pushSearchHistory(params.query);

      let mergedItems: Video[] = page.items;
      setItems((previous) => {
        if (!more) {
          mergedItems = page.items;
          return page.items;
        }
        const ids = new Set(previous.map((v) => v.id));
        mergedItems = [...previous, ...page.items.filter((v) => !ids.has(v.id))];
        return mergedItems;
      });
      const nextToken = page.next === next && more ? undefined : page.next;
      setSearched(true);
      setNext(nextToken);
      setLastSearch({
        query: params.query,
        options: params.options,
        items: mergedItems.slice(0, 50),
        next: nextToken,
        savedAt: params.date,
      });
    } catch (issue) {
      if (!controller.signal.aborted) {
        if (invalidKey(issue)) mark('Invalid');
        setError(apiProblem(issue));
      }
    } finally {
      if (active.current === controller) {
        active.current = null;
        setBusy(false);
      }
    }
  };

  const set = <K extends keyof Options>(field: K, value: Options[K]) =>
    setOptions((old) => ({ ...old, [field]: value }));

  const activeFilters: string[] = [];
  if (options.order !== defaultOptions.order) {
    const label = orders.find((o) => o.value === options.order)?.label;
    if (label) activeFilters.push(label);
  }
  if (options.duration !== defaultOptions.duration) {
    const label = durations.find((d) => d.value === options.duration)?.label;
    if (label) activeFilters.push(label);
  }
  if (options.days !== defaultOptions.days) {
    const label = dates.find((d) => d.value === options.days)?.label;
    if (label) activeFilters.push(label);
  }
  if (options.count !== defaultOptions.count) {
    activeFilters.push(`${options.count} per page`);
  }

  const savedIds = new Set(savedVideos.map((v) => v.id));

  return (
    <SafeAreaView className="px-safe" edges={['top', 'left', 'right']} style={ui.root}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1 }}
      >
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <VideoCard
              video={item}
              onPlay={setPlaying}
              saved={savedIds.has(item.id)}
              onToggleSave={toggleSavedVideo}
            />
          )}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={ui.frame}
          ItemSeparatorComponent={() => <View style={{ height: 14 }} />}
          ListHeaderComponent={
            <>
              <DeskHeader
                title="YouTube Search"
                right={
                  <PressableFeedback
                    accessibilityRole="button"
                    accessibilityLabel="API key settings"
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
                      {configured ? 'API Ready' : 'Set API Key'}
                    </Text>
                  </PressableFeedback>
                }
              />
              <SearchBar
                value={query}
                onChange={setQuery}
                placeholder="Search public videos"
                submit={() => void run()}
                submitBusy={busy}
                showSubmitButton
                filters={() => setFilters(!filters)}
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
