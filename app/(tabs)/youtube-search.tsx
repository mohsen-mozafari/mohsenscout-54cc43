import { useCallback, useRef, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import { Search } from 'lucide-react-native';
import { FlatList, Keyboard, KeyboardAvoidingView, Platform, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Skeleton } from 'heroui-native';
import {
  Action,
  Choices,
  DeskHeader,
  Empty,
  ErrorText,
  ScreenBackdrop,
  SearchBar,
  ui,
} from '@/components/scout/DeskUI';
import { VideoCard } from '@/components/scout/VideoCard';
import { VideoPlayerModal } from '@/components/scout/VideoPlayerModal';
import { getKey, useConnection } from '@/lib/scout/connection';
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
  const active = useRef<AbortController | null>(null);
  const submitted = useRef<{ query: string; options: Options; date: number } | null>(null);

  useFocusEffect(
    useCallback(() => {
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
    }, [init]),
  );

  const run = async (more = false) => {
    if (active.current) return;
    const term = query.trim();
    if (!term && !more) {
      setError('Enter a search term.');
      return;
    }
    if (!configured) {
      setError('Add a YouTube API key in Library first.');
      return;
    }
    const params = more ? submitted.current : { query: term, options, date: Date.now() };
    if (!params || (more && !next)) return;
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
      setItems((previous) => {
        if (!more) return page.items;
        const ids = new Set(previous.map((v) => v.id));
        return [...previous, ...page.items.filter((v) => !ids.has(v.id))];
      });
      setSearched(true);
      setNext(page.next === next && more ? undefined : page.next);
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

  return (
    <SafeAreaView className="px-safe" edges={['top', 'left', 'right']} style={ui.root}>
      <ScreenBackdrop />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1 }}
      >
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => <VideoCard video={item} onPlay={setPlaying} />}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={ui.frame}
          ItemSeparatorComponent={() => <View style={{ height: 14 }} />}
          ListHeaderComponent={
            <>
              <DeskHeader title="YouTube Search" />
              <SearchBar
                value={query}
                onChange={setQuery}
                placeholder="Search public videos"
                submit={() => void run()}
                filters={() => setFilters(!filters)}
                expanded={filters}
                hasActiveFilters={activeFilters.length > 0}
              />
              {activeFilters.length > 0 && !filters && (
                <View style={[ui.wrap, { marginBottom: 12 }]}>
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
                <View style={[ui.panel, { marginBottom: 14 }]}>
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
              <View style={ui.wrap}>
                <Action
                  title="Search"
                  onPress={() => void run()}
                  busy={busy}
                  primary
                  icon={<Search color={ink.black} size={15} strokeWidth={1.85} />}
                />
              </View>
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
                    setOptions(defaultOptions);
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
                <Action title="Load next page" busy={busy} onPress={() => void run(true)} />
              </View>
            ) : undefined
          }
        />
      </KeyboardAvoidingView>
      <VideoPlayerModal
        video={playing}
        queue={items}
        onClose={() => setPlaying(null)}
        onSelect={setPlaying}
      />
    </SafeAreaView>
  );
}
