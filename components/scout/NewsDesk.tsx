import { Button, PressableFeedback, Skeleton } from 'heroui-native';
import {
  AlertTriangle,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Flame,
  LayoutList,
  Plus,
  Radio,
  RefreshCw,
  Rows3,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react-native';
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  FadeInDown,
  FadeOut,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from 'expo-router';
import { subscribeActiveTabPress } from '@/lib/navigation';
import { markStartupPhase } from '@/lib/scout/perf-metrics';
import { useNews, useSaved } from '@/lib/scout/news-store';
import { matches, type Filters } from '@/lib/scout/feed';
import { feedProblem, fetchAndParseFeed } from '@/lib/scout/network';
import { setActiveDesk, suppressTabSwipe } from '@/lib/scout/scheduler';
import {
  buildDailyBriefing,
  clusterStories,
  matchingKeywords,
  normalizeCustomFeedInput,
  useResearch,
} from '@/lib/scout/research-store';
import {
  clusterStoriesAsync,
  getCachedClusters,
  type ClusteredStory,
} from '@/lib/scout/research-utils';
import { sources, spaceTopics, topics, type Desk } from '@/lib/scout/sources';
import { webbArchive } from '@/lib/scout/archive';
import { createThemedStyles, useScoutPalette, useThemeMode } from '@/lib/scout/use-theme';
import { Action, Choices, Empty, ErrorBanner, openLink, SearchBar, ui, useDeskUi } from './DeskUI';
import { NewsCard } from './NewsCard';
import { SettingsGearButton } from './SettingsGearButton';

const PAGE_SIZE = 15;
const defaults: Filters = { query: '', publisher: '', kind: '', days: 0, topic: '' };
const dateOptions = [
  { value: 0, label: 'Any Time' },
  { value: 1, label: 'Last 24 Hours' },
  { value: 7, label: 'Last 7 Days' },
  { value: 30, label: 'Last 30 Days' },
  { value: 90, label: 'Last 90 Days' },
];
const kinds = [
  { label: 'All', value: '' },
  { label: 'Official', value: 'official' },
  { label: 'Independent', value: 'independent' },
];

const latestTimeFormatter = new Intl.DateTimeFormat('en', {
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});

const latestTime = (time: number) => latestTimeFormatter.format(time);

const storyKeyExtractor = (entry: { story: { id: string } }) => entry.story.id;

function ListGap() {
  return <View style={{ height: 14 }} />;
}

function CompactListGap() {
  return <View style={{ height: 9 }} />;
}

/**
 * Isolated progress bar subscribed ONLY to `pending` and `progress` so
 * background sync progress updates never re-render NewsDesk or its FlatList.
 */
const DeskSyncProgressBar = memo(function DeskSyncProgressBar({ desk }: { desk: Desk }) {
  const styles = getStyles(useThemeMode());
  const pending = useNews((s) => s[desk].pending);
  const progress = useNews((s) => s[desk].progress);
  const barProgress = useSharedValue(0);

  useEffect(() => {
    const target = pending ? Math.max(0.12, Math.min(1, progress || 0.12)) : 0;
    barProgress.value = withTiming(target, {
      duration: pending ? 260 : 160,
      easing: Easing.out(Easing.cubic),
    });
  }, [barProgress, pending, progress]);

  const syncBarStyle = useAnimatedStyle(() => ({
    width: `${Math.round(barProgress.value * 100)}%`,
  }));

  if (!pending) return null;
  return (
    <View style={styles.syncTrack} accessibilityLabel="Refreshing feeds">
      <Animated.View style={[styles.syncBar, syncBarStyle]} />
    </View>
  );
});

const DeskRefreshButton = memo(function DeskRefreshButton({
  desk,
  onRefresh,
}: {
  desk: Desk;
  onRefresh: () => void;
}) {
  const palette = useScoutPalette();
  const styles = getStyles(palette.mode);
  const pending = useNews((s) => s[desk].pending);
  const spinDeg = useSharedValue(0);

  useEffect(() => {
    if (pending) {
      spinDeg.value = 0;
      spinDeg.value = withRepeat(
        withTiming(360, { duration: 1100, easing: Easing.linear }),
        -1,
        false,
      );
    } else {
      cancelAnimation(spinDeg);
      spinDeg.value = withTiming(0, { duration: 160 });
    }
  }, [spinDeg, pending]);

  const refreshSpinStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${spinDeg.value}deg` }],
  }));

  return (
    <PressableFeedback
      accessibilityRole="button"
      accessibilityLabel="Refresh feeds"
      hitSlop={{ top: 7, bottom: 7, left: 6, right: 6 }}
      isDisabled={pending}
      onPress={onRefresh}
      style={[styles.iconPill, pending && styles.iconPillBusy]}
    >
      <Animated.View style={refreshSpinStyle}>
        <RefreshCw
          size={13.5}
          color={pending ? palette.accent : palette.secondary}
          strokeWidth={2}
        />
      </Animated.View>
    </PressableFeedback>
  );
});

export function NewsDesk({ desk }: { desk: Desk }) {
  const mode = useThemeMode();
  const styles = getStyles(mode);
  const palette = useScoutPalette();
  const deskUi = useDeskUi();
  const isSpace = desk === 'space';
  const insets = useSafeAreaInsets();
  const deskItems = useNews((s) => s[desk].items);
  const deskSnapshots = useNews((s) => s[desk].snapshots);
  const deskUpdated = useNews((s) => s[desk].updated);
  const deskPending = useNews((s) => s[desk].pending);
  const deskHydrated = useNews((s) => s[desk].hydrated);
  const deskStorageError = useNews((s) => s[desk].storageError);
  const deskRetryingSources = useNews((s) => s[desk].retryingSources);
  const ensureDeskStarted = useNews((s) => s.ensureDeskStarted);
  const refresh = useNews((s) => s.refresh);
  const refreshSource = useNews((s) => s.refreshSource);
  const loadSaved = useSaved((s) => s.load);
  const disabledList = useResearch((s) => s.disabledSources[desk]);
  const customList = useResearch((s) => s.customSources[desk]);
  const toggleSourceEnabled = useResearch((s) => s.toggleSourceEnabled);
  const addCustomSource = useResearch((s) => s.addCustomSource);
  const removeCustomSource = useResearch((s) => s.removeCustomSource);
  const watchlist = useResearch((s) => s.watchlist);
  const addKeyword = useResearch((s) => s.addKeyword);
  const removeKeyword = useResearch((s) => s.removeKeyword);

  const [filters, setFilters] = useState(defaults);
  const deferredQuery = useDeferredValue(filters.query);
  const [compactView, setCompactView] = useState(false);
  const [watchlistOnly, setWatchlistOnly] = useState(false);
  const [trendingOnly, setTrendingOnly] = useState(false);
  const [showBriefingDrawer, setShowBriefingDrawer] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [showSources, setShowSources] = useState(false);
  const [showWatchlist, setShowWatchlist] = useState(false);
  const [keywordDraft, setKeywordDraft] = useState('');
  const [newSourceName, setNewSourceName] = useState('');
  const [newSourceUrl, setNewSourceUrl] = useState('');
  const [addingSource, setAddingSource] = useState(false);
  const [sourceFormError, setSourceFormError] = useState('');
  const [linkError, setLinkError] = useState('');
  const listRef = useRef<FlatList>(null);
  const mountedRef = useRef(true);
  const addSourceCtrlRef = useRef<AbortController | null>(null);
  const navigation = useNavigation();
  const handleForceRefresh = useCallback(() => {
    void refresh(desk, true);
  }, [desk, refresh]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      addSourceCtrlRef.current?.abort();
      addSourceCtrlRef.current = null;
    };
  }, []);

  useEffect(() => {
    return subscribeActiveTabPress(navigation, () => {
      listRef.current?.scrollToOffset({ offset: 0, animated: true });
    });
  }, [navigation]);

  const [listMounted, setListMounted] = useState(false);

  useEffect(() => {
    if (listMounted) return undefined;
    const frame = requestAnimationFrame(() => {
      if (desk === 'space') markStartupPhase('firstFrame');
      setListMounted(true);
    });
    return () => cancelAnimationFrame(frame);
  }, [desk, listMounted]);

  useFocusEffect(
    useCallback(() => {
      // Elevate this desk's priority in the global scheduler immediately on tab focus.
      setActiveDesk(desk);
      // Hydrate desk cache directly (without blocking on full Research load);
      // for YouTube News, first tab visit also starts its once-per-session refresh if deferred.
      void ensureDeskStarted(desk);
      void loadSaved();
    }, [desk, ensureDeskStarted, loadSaved]),
  );

  const set = <K extends keyof Filters>(key: K, value: Filters[K]) =>
    setFilters((f) => ({ ...f, [key]: value }));

  const allDeskSources = useMemo(() => [...sources[desk], ...customList], [desk, customList]);
  const disabledSet = useMemo(() => new Set(disabledList), [disabledList]);

  // Defer heavy list clustering/filtering behind urgent UI updates AND wait 1 frame on cold mount
  // so the pinned top bar (Refresh, Compact, Brief, Feeds) always paints immediately on frame 1.
  const deferredDeskItems = useDeferredValue(listMounted ? deskItems : []);

  const baseList = useMemo(() => {
    const raw = !deferredDeskItems.length && isSpace ? [webbArchive] : deferredDeskItems;
    return raw;
  }, [deferredDeskItems, isSpace]);

  // Compute story clusters incrementally off the synchronous render path for large desks
  // so refresh flushes never block touch handling or drawer toggles.
  const [asyncClusterState, setAsyncClusterState] = useState<{
    source: typeof baseList;
    clusters: ClusteredStory[];
  } | null>(null);

  useEffect(() => {
    if (baseList.length <= 48 || getCachedClusters(baseList)) {
      return undefined;
    }
    const ctrl = new AbortController();
    void clusterStoriesAsync(baseList, ctrl.signal, 48).then((clusters) => {
      if (!ctrl.signal.aborted) {
        setAsyncClusterState({ source: baseList, clusters });
      }
    });
    return () => ctrl.abort();
  }, [baseList]);

  const baseClusters = useMemo<ClusteredStory[]>(() => {
    if (baseList.length <= 48) return clusterStories(baseList);
    const cached = getCachedClusters(baseList);
    if (cached) return cached;
    if (asyncClusterState?.source === baseList) return asyncClusterState.clusters;
    // Immediate flat fallback for the ~1 frame while chunked clustering finishes.
    return baseList.map((story) => ({ story, related: [] }));
  }, [baseList, asyncClusterState]);

  const trendingClusters = useMemo(
    () =>
      baseClusters
        .filter((c) => c.related.length > 0)
        .map((c) => {
          const stories = [c.story, ...c.related];
          const sourceNames = [...new Set(stories.map((s) => s.source))];
          return {
            id: c.story.id,
            headline: c.story.title,
            stories,
            sources: sourceNames,
          };
        }),
    [baseClusters],
  );
  const trendingMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const cluster of trendingClusters) {
      for (const story of cluster.stories) {
        map.set(story.id, Math.max(map.get(story.id) ?? 0, cluster.sources.length));
      }
    }
    return map;
  }, [trendingClusters]);

  // Compute daily briefing lazily only when the drawer is open so startup/refresh never pays for it.
  const briefing = useMemo(
    () =>
      showBriefingDrawer ? buildDailyBriefing(baseList, watchlist, undefined, baseClusters) : null,
    [showBriefingDrawer, baseList, watchlist, baseClusters],
  );

  // Compute watchlist matches once and reuse for both badge count and watchlistOnly filter.
  const watchlistHitIds = useMemo(() => {
    const ids = new Set<string>();
    if (!watchlist.length) return ids;
    for (const story of baseList) {
      if (matchingKeywords(story, watchlist).length > 0) {
        ids.add(story.id);
      }
    }
    return ids;
  }, [baseList, watchlist]);
  const watchlistCount = watchlistHitIds.size;

  const deskTopics = isSpace ? spaceTopics : topics;

  const effectiveFilters = useMemo(
    () => ({ ...filters, query: deferredQuery }),
    [filters, deferredQuery],
  );

  const filtered = !!(
    deferredQuery.trim() ||
    filters.days ||
    filters.kind ||
    filters.publisher ||
    filters.topic ||
    watchlistOnly ||
    trendingOnly
  );

  const items = useMemo(() => {
    if (!filtered) return baseList;
    const topic = deskTopics[effectiveFilters.topic];
    return baseList.filter((story) => {
      if (watchlistOnly && !watchlistHitIds.has(story.id)) return false;
      if (trendingOnly && !trendingMap.has(story.id)) return false;
      return matches(story, effectiveFilters, topic);
    });
  }, [
    filtered,
    deskTopics,
    effectiveFilters,
    baseList,
    watchlistOnly,
    watchlistHitIds,
    trendingOnly,
    trendingMap,
  ]);

  const clusteredItems = useMemo(() => {
    if (!filtered) return baseClusters;
    if (effectiveFilters.publisher || effectiveFilters.query.trim()) {
      return items.map((story) => ({ story, related: [] as typeof items }));
    }
    // Reuse precomputed baseClusters in O(N) instead of re-running full clustering on every filter tap.
    const matchedIds = new Set(items.map((story) => story.id));
    const filteredClusters: ClusteredStory[] = [];
    for (const cluster of baseClusters) {
      const members = [cluster.story, ...cluster.related].filter((story) =>
        matchedIds.has(story.id),
      );
      if (members.length > 0) {
        filteredClusters.push({ story: members[0], related: members.slice(1) });
      }
    }
    return filteredClusters;
  }, [filtered, baseClusters, items, effectiveFilters.publisher, effectiveFilters.query]);

  const pageKey = `${desk}|${JSON.stringify(effectiveFilters)}|${watchlistOnly}|${trendingOnly}`;
  const [pageState, setPageState] = useState({ key: pageKey, count: PAGE_SIZE });
  const visibleCount = pageState.key === pageKey ? pageState.count : PAGE_SIZE;

  const visibleItems = useMemo(
    () => clusteredItems.slice(0, visibleCount),
    [clusteredItems, visibleCount],
  );
  const remainingCount = Math.max(0, clusteredItems.length - visibleItems.length);

  const { availability, errors, active } = useMemo(() => {
    const avail = allDeskSources.filter((source) => source.feed && !disabledSet.has(source.name));
    let errCount = 0;
    let actCount = 0;
    for (const source of avail) {
      const snap = deskSnapshots[source.name];
      if (snap?.problem) errCount += 1;
      else if (snap?.updated) actCount += 1;
    }
    return { availability: avail, errors: errCount, active: actCount };
  }, [allDeskSources, disabledSet, deskSnapshots]);

  const clearAllFilters = () => {
    setFilters(defaults);
    setWatchlistOnly(false);
    setTrendingOnly(false);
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
    const ctrl = new AbortController();
    addSourceCtrlRef.current = ctrl;
    try {
      const candidate = {
        name,
        official: false,
        site: normalized.site,
        feed: normalized.feed,
      };
      const { stories: parsed, resolvedUrl } = await fetchAndParseFeed(
        candidate,
        candidate.feed,
        ctrl.signal,
      );
      if (!mountedRef.current) return;
      if (!parsed.length) {
        setSourceFormError('Feed responded, but no stories were found.');
        return;
      }
      addCustomSource(desk, { ...candidate, feed: resolvedUrl });
      setNewSourceName('');
      setNewSourceUrl('');
      void refresh(desk, true);
    } catch (e) {
      if (!mountedRef.current) return;
      setSourceFormError(feedProblem(e));
    } finally {
      if (addSourceCtrlRef.current === ctrl) {
        addSourceCtrlRef.current = null;
      }
      if (mountedRef.current) {
        setAddingSource(false);
      }
    }
  };

  const handleAddKeyword = () => {
    const clean = keywordDraft.trim();
    if (!clean) return;
    addKeyword(clean);
    setKeywordDraft('');
  };

  const activeFilterLabels: string[] = [];
  if (filters.publisher) {
    activeFilterLabels.push(filters.publisher);
  }
  if (filters.days) {
    const label = dateOptions.find((d) => d.value === filters.days)?.label;
    if (label) activeFilterLabels.push(label);
  }
  if (filters.topic) {
    activeFilterLabels.push(filters.topic);
  }
  const hasDrawerFilters = Boolean(filters.days || filters.topic || filters.publisher);

  const dotColor = deskPending
    ? palette.accent
    : active
      ? palette.live
      : errors
        ? palette.danger
        : palette.quiet;

  const togglePanel = (panel: 'briefing' | 'filters' | 'sources' | 'watchlist') => {
    setShowBriefingDrawer((v) => (panel === 'briefing' ? !v : false));
    setShowFilters((v) => (panel === 'filters' ? !v : false));
    setShowSources((v) => (panel === 'sources' ? !v : false));
    setShowWatchlist((v) => (panel === 'watchlist' ? !v : false));
  };

  const header = (
    <View style={styles.header}>
      {/* Unified Search + Filter bar — scrolls naturally with list for maximum reading space */}
      <SearchBar
        value={filters.query}
        onChange={(value) => set('query', value)}
        placeholder={isSpace ? 'Search space news' : 'Search YouTube news'}
        filters={() => togglePanel('filters')}
        expanded={showFilters}
        hasActiveFilters={hasDrawerFilters || activeFilterLabels.length > 0}
      />

      {/* Single sleek horizontal chip strip (replaces stacked multi-row chrome) */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        onScrollBeginDrag={() => suppressTabSwipe(650)}
        onScrollEndDrag={() => suppressTabSwipe(400)}
        contentContainerStyle={styles.chipStrip}
      >
        {kinds.map((option) => {
          const isActive = option.value === filters.kind;
          return (
            <PressableFeedback
              key={option.value || 'all'}
              accessibilityRole="button"
              accessibilityState={{ selected: isActive }}
              hitSlop={{ top: 6, bottom: 6 }}
              onPress={() => {
                if (!isActive) {
                  set('kind', option.value);
                }
              }}
              style={[ui.chip, deskUi.chip, isActive && [ui.chipActive, deskUi.chipActive]]}
            >
              <Text
                numberOfLines={1}
                style={[
                  ui.chipText,
                  deskUi.chipText,
                  isActive && [ui.chipTextActive, deskUi.chipTextActive],
                ]}
              >
                {option.label}
              </Text>
            </PressableFeedback>
          );
        })}
        <View style={styles.chipDivider} />

        <PressableFeedback
          accessibilityRole="button"
          accessibilityState={{ selected: trendingOnly }}
          hitSlop={{ top: 6, bottom: 6 }}
          onPress={() => {
            if (trendingClusters.length > 0) {
              setTrendingOnly((v) => !v);
            } else {
              togglePanel('briefing');
            }
          }}
          style={[ui.chip, deskUi.chip, trendingOnly && styles.watchChipActive]}
        >
          <View style={styles.chipInner}>
            <Flame size={12} color={palette.amber} strokeWidth={1.9} />
            <Text
              numberOfLines={1}
              style={[ui.chipText, deskUi.chipText, trendingOnly && styles.watchChipTextActive]}
            >
              Trending{trendingClusters.length > 0 ? ` · ${trendingClusters.length}` : ''}
            </Text>
          </View>
        </PressableFeedback>

        <PressableFeedback
          accessibilityRole="button"
          accessibilityState={{ selected: watchlistOnly, expanded: showWatchlist }}
          hitSlop={{ top: 6, bottom: 6 }}
          onPress={() => togglePanel('watchlist')}
          style={[ui.chip, deskUi.chip, (watchlistOnly || showWatchlist) && styles.watchChipActive]}
        >
          <View style={styles.chipInner}>
            <Sparkles size={12} color={palette.amber} strokeWidth={1.85} />
            <Text
              numberOfLines={1}
              style={[
                ui.chipText,
                deskUi.chipText,
                (watchlistOnly || showWatchlist) && styles.watchChipTextActive,
              ]}
            >
              Watchlist{watchlist.length ? ` · ${watchlistCount}` : ''}
            </Text>
          </View>
        </PressableFeedback>

        {filtered && (
          <PressableFeedback
            accessibilityRole="button"
            accessibilityLabel="Reset all filters"
            hitSlop={{ top: 6, bottom: 6 }}
            onPress={clearAllFilters}
            style={[ui.chip, deskUi.chip, styles.dangerChipActive]}
          >
            <View style={styles.chipInner}>
              <X size={12} color={palette.danger} strokeWidth={2.2} />
              <Text
                numberOfLines={1}
                style={[ui.chipText, deskUi.chipText, styles.dangerChipTextActive]}
              >
                Reset
              </Text>
            </View>
          </PressableFeedback>
        )}
      </ScrollView>

      {/* Active drawer filter pills for instant visibility & one-tap removal */}
      {hasDrawerFilters && !showFilters && (
        <View style={ui.wrap}>
          {filters.publisher ? (
            <PressableFeedback
              accessibilityRole="button"
              accessibilityLabel={`Clear publisher filter ${filters.publisher}`}
              hitSlop={{ top: 6, bottom: 6 }}
              onPress={() => set('publisher', '')}
              style={[ui.chip, deskUi.chip, ui.chipActive, deskUi.chipActive]}
            >
              <View style={styles.chipInner}>
                <Text
                  numberOfLines={1}
                  style={[ui.chipText, deskUi.chipText, ui.chipTextActive, deskUi.chipTextActive]}
                >
                  {filters.publisher}
                </Text>
                <X size={11.5} color={palette.accent} strokeWidth={2.2} />
              </View>
            </PressableFeedback>
          ) : null}
          {filters.topic ? (
            <PressableFeedback
              accessibilityRole="button"
              accessibilityLabel={`Clear topic filter ${filters.topic}`}
              hitSlop={{ top: 6, bottom: 6 }}
              onPress={() => set('topic', '')}
              style={[ui.chip, deskUi.chip, ui.chipActive, deskUi.chipActive]}
            >
              <View style={styles.chipInner}>
                <Text
                  numberOfLines={1}
                  style={[ui.chipText, deskUi.chipText, ui.chipTextActive, deskUi.chipTextActive]}
                >
                  {filters.topic}
                </Text>
                <X size={11.5} color={palette.accent} strokeWidth={2.2} />
              </View>
            </PressableFeedback>
          ) : null}
          {filters.days ? (
            <PressableFeedback
              accessibilityRole="button"
              accessibilityLabel="Clear date filter"
              hitSlop={{ top: 6, bottom: 6 }}
              onPress={() => set('days', 0)}
              style={[ui.chip, deskUi.chip, ui.chipActive, deskUi.chipActive]}
            >
              <View style={styles.chipInner}>
                <Text
                  numberOfLines={1}
                  style={[ui.chipText, deskUi.chipText, ui.chipTextActive, deskUi.chipTextActive]}
                >
                  {dateOptions.find((d) => d.value === filters.days)?.label ?? 'Filtered date'}
                </Text>
                <X size={11.5} color={palette.accent} strokeWidth={2.2} />
              </View>
            </PressableFeedback>
          ) : null}
        </View>
      )}

      {/* Unified Daily Briefing & Trending Radar Drawer */}
      {showBriefingDrawer && briefing && (
        <Animated.View
          entering={FadeInDown.duration(160).easing(Easing.out(Easing.cubic))}
          exiting={FadeOut.duration(110)}
          style={styles.drawer}
        >
          <View style={styles.drawerHead}>
            <View style={styles.statusStart}>
              <Radio size={14} color={palette.accent} strokeWidth={2} />
              <Text style={styles.drawerTitle}>Brief & Radar</Text>
            </View>
            <PressableFeedback
              accessibilityRole="button"
              accessibilityLabel="Close daily briefing"
              onPress={() => setShowBriefingDrawer(false)}
              hitSlop={15}
            >
              <X size={14} color={palette.quiet} strokeWidth={2} />
            </PressableFeedback>
          </View>
          <View style={styles.briefingMetrics}>
            <View style={styles.briefingStat}>
              <Text style={[styles.briefingNum, { color: palette.accent }]}>
                {briefing.recentCount}
              </Text>
              <Text style={styles.briefingLabel}>Last 24h</Text>
            </View>
            <View style={styles.briefingStat}>
              <Text style={[styles.briefingNum, { color: palette.blue }]}>{baseList.length}</Text>
              <Text style={styles.briefingLabel}>Stories</Text>
            </View>
            <PressableFeedback
              accessibilityRole="button"
              accessibilityLabel="Filter by watchlist"
              onPress={() => {
                if (watchlist.length > 0) {
                  setWatchlistOnly((v) => !v);
                  setShowBriefingDrawer(false);
                } else {
                  togglePanel('watchlist');
                }
              }}
              style={[styles.briefingStat, watchlistOnly && styles.briefingStatActive]}
            >
              <Text style={[styles.briefingNum, { color: palette.amber }]}>
                {briefing.watchlistHitCount}
              </Text>
              <Text style={styles.briefingLabel}>Watchlist</Text>
            </PressableFeedback>
            <PressableFeedback
              accessibilityRole="button"
              accessibilityLabel="Filter trending stories"
              onPress={() => {
                if (trendingClusters.length > 0) {
                  setTrendingOnly((v) => !v);
                  setShowBriefingDrawer(false);
                }
              }}
              style={[styles.briefingStat, trendingOnly && styles.briefingStatActive]}
            >
              <Text style={[styles.briefingNum, { color: palette.nebula }]}>
                {briefing.trendingClusterCount}
              </Text>
              <Text style={styles.briefingLabel}>Trending</Text>
            </PressableFeedback>
          </View>

          <View style={styles.radarSection}>
            <View style={styles.drawerHead}>
              <View style={styles.statusStart}>
                <Flame size={13} color={palette.amber} strokeWidth={2} />
                <Text style={styles.radarSectionTitle}>Trending Radar</Text>
              </View>
              {trendingClusters.length > 0 && (
                <PressableFeedback
                  accessibilityRole="button"
                  accessibilityState={{ selected: trendingOnly }}
                  onPress={() => {
                    setTrendingOnly((v) => !v);
                    setShowBriefingDrawer(false);
                  }}
                  style={[ui.chip, deskUi.chip, trendingOnly && styles.watchChipActive]}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      ui.chipText,
                      deskUi.chipText,
                      trendingOnly && styles.watchChipTextActive,
                    ]}
                  >
                    {trendingOnly ? 'Showing trending' : 'Filter trending'}
                  </Text>
                </PressableFeedback>
              )}
            </View>
            {trendingClusters.length > 0 ? (
              trendingClusters.slice(0, 5).map((cluster) => (
                <PressableFeedback
                  key={cluster.id}
                  accessibilityRole="button"
                  onPress={() => {
                    set('query', cluster.headline.split(/\s+/).slice(0, 3).join(' '));
                    setShowBriefingDrawer(false);
                  }}
                  style={styles.radarRow}
                >
                  <Text numberOfLines={2} style={styles.radarHeadline}>
                    {cluster.headline}
                  </Text>
                  <Text numberOfLines={1} style={styles.radarSources}>
                    {cluster.sources.length} sources · {cluster.sources.join(' · ')}
                  </Text>
                </PressableFeedback>
              ))
            ) : (
              <Text style={[ui.small, deskUi.small]}>
                Multi-source trending stories will appear here as feeds sync.
              </Text>
            )}
          </View>
        </Animated.View>
      )}

      {/* Unified Watchlist Filter & Keywords Drawer */}
      {showWatchlist && (
        <Animated.View
          entering={FadeInDown.duration(160).easing(Easing.out(Easing.cubic))}
          exiting={FadeOut.duration(110)}
          style={styles.drawer}
        >
          <View style={styles.drawerHead}>
            <View style={styles.statusStart}>
              <Sparkles size={14} color={palette.amber} strokeWidth={2} />
              <Text style={styles.drawerTitle}>Watchlist</Text>
            </View>
            <View style={styles.statusStart}>
              {watchlist.length > 0 && (
                <PressableFeedback
                  accessibilityRole="button"
                  accessibilityState={{ selected: watchlistOnly }}
                  onPress={() => setWatchlistOnly((v) => !v)}
                  style={[ui.chip, deskUi.chip, watchlistOnly && styles.watchChipActive]}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      ui.chipText,
                      deskUi.chipText,
                      watchlistOnly && styles.watchChipTextActive,
                    ]}
                  >
                    {watchlistOnly
                      ? `Filtering · ${watchlistCount}`
                      : `Filter feed · ${watchlistCount}`}
                  </Text>
                </PressableFeedback>
              )}
              <PressableFeedback
                accessibilityRole="button"
                accessibilityLabel="Close watchlist"
                onPress={() => setShowWatchlist(false)}
                hitSlop={15}
              >
                <X size={14} color={palette.quiet} strokeWidth={2} />
              </PressableFeedback>
            </View>
          </View>
          <View style={styles.inlineForm}>
            <TextInput
              value={keywordDraft}
              onChangeText={setKeywordDraft}
              placeholder="e.g. Starship, JWST, Shorts, Monetization"
              placeholderTextColor={palette.quiet}
              style={styles.textInput}
              returnKeyType="done"
              onSubmitEditing={handleAddKeyword}
            />
            <Action
              title="Add"
              primary
              onPress={handleAddKeyword}
              icon={<Plus size={14} color={palette.black} strokeWidth={2} />}
            />
          </View>
          {watchlist.length > 0 ? (
            <View style={ui.wrap}>
              {watchlist.map((word) => (
                <PressableFeedback
                  key={word}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove keyword ${word}`}
                  onPress={() => {
                    removeKeyword(word);
                  }}
                  style={[ui.chip, deskUi.chip, ui.chipActive, deskUi.chipActive]}
                >
                  <View style={styles.chipInner}>
                    <Text
                      numberOfLines={1}
                      style={[
                        ui.chipText,
                        deskUi.chipText,
                        ui.chipTextActive,
                        deskUi.chipTextActive,
                      ]}
                    >
                      {word}
                    </Text>
                    <X size={12} color={palette.accent} strokeWidth={2} />
                  </View>
                </PressableFeedback>
              ))}
            </View>
          ) : (
            <Text style={[ui.small, deskUi.small]}>
              Add topics you track. Matching stories are highlighted automatically.
            </Text>
          )}
        </Animated.View>
      )}

      {/* Expandable Filters Drawer */}
      {showFilters && (
        <Animated.View
          entering={FadeInDown.duration(160).easing(Easing.out(Easing.cubic))}
          exiting={FadeOut.duration(110)}
          style={styles.drawer}
        >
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
          <Choices
            label="Topic"
            choices={[
              { label: 'All topics', value: '' },
              ...Object.keys(deskTopics).map((value) => ({ label: value, value })),
            ]}
            value={filters.topic}
            onChange={(value) => set('topic', value)}
          />
          <View style={styles.drawerFooter}>
            <Action title="Clear filters" onPress={clearAllFilters} />
            <Action title="Done" primary onPress={() => setShowFilters(false)} />
          </View>
        </Animated.View>
      )}

      {/* Expandable Sources & Feed Health Drawer */}
      {showSources && (
        <Animated.View
          entering={FadeInDown.duration(160).easing(Easing.out(Easing.cubic))}
          exiting={FadeOut.duration(110)}
          style={styles.drawer}
        >
          <View style={styles.drawerHead}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.drawerTitle}>
                Feed health · {active}/{availability.length} live
                {errors > 0 ? ` · ${errors} issues` : ''}
              </Text>
              {deskUpdated ? (
                <Text style={[ui.small, deskUi.small]}>Last sync {latestTime(deskUpdated)}</Text>
              ) : null}
            </View>
            <View style={styles.statusStart}>
              <Button
                accessibilityLabel="Refresh all sources"
                variant="secondary"
                size="sm"
                isIconOnly
                isDisabled={deskPending}
                style={styles.sourceOpen}
                onPress={() => void refresh(desk, true)}
              >
                <RefreshCw
                  size={14}
                  strokeWidth={1.9}
                  color={deskPending ? palette.quiet : palette.accent}
                />
              </Button>
              <PressableFeedback
                accessibilityRole="button"
                accessibilityLabel="Close sources"
                onPress={() => setShowSources(false)}
                hitSlop={15}
              >
                <X size={14} color={palette.quiet} strokeWidth={2} />
              </PressableFeedback>
            </View>
          </View>
          {allDeskSources.map((source) => {
            const isCustom = customList.some((c) => c.name === source.name);
            const enabled = !disabledSet.has(source.name);
            const snap = deskSnapshots[source.name];
            const isRetrying = deskRetryingSources.includes(source.name);
            const sourceDot =
              !source.feed || !enabled
                ? palette.quiet
                : snap?.problem
                  ? palette.danger
                  : snap?.updated
                    ? palette.live
                    : palette.quiet;
            const latencyText =
              typeof snap?.latencyMs === 'number'
                ? snap.latencyMs >= 1000
                  ? `${(snap.latencyMs / 1000).toFixed(1)}s`
                  : `${snap.latencyMs}ms`
                : '';
            const statusText = !enabled
              ? 'Disabled'
              : source.feed
                ? snap?.problem
                  ? `${snap.problem}${snap.stories.length ? ` · ${snap.stories.length} cached` : ''}`
                  : snap?.updated
                    ? [
                        snap.stories.length === 1 ? '1 story' : `${snap.stories.length} stories`,
                        latencyText,
                        latestTime(snap.updated),
                      ]
                        .filter(Boolean)
                        .join(' · ')
                    : 'Not checked yet'
                : 'Official page · no feed configured';

            return (
              <View key={source.name} style={styles.sourceRow}>
                <View style={{ flex: 1, gap: 2 }}>
                  <View style={styles.statusStart}>
                    <View style={[styles.dot, { backgroundColor: sourceDot }]} />
                    <Text
                      numberOfLines={1}
                      style={[ui.label, deskUi.label, !enabled && styles.disabledLabel]}
                    >
                      {source.name}
                      {isCustom ? ' · Custom' : ''}
                    </Text>
                  </View>
                  <Text
                    numberOfLines={2}
                    style={[
                      ui.small,
                      deskUi.small,
                      snap?.problem && enabled ? { color: palette.danger } : null,
                    ]}
                  >
                    {statusText}
                  </Text>
                </View>
                {source.feed && enabled && (
                  <Button
                    accessibilityLabel={`Retry ${source.name}`}
                    variant="secondary"
                    size="sm"
                    isIconOnly
                    isDisabled={isRetrying}
                    style={styles.sourceOpen}
                    onPress={() => void refreshSource(desk, source.name)}
                  >
                    <RefreshCw
                      size={14}
                      strokeWidth={1.85}
                      color={
                        isRetrying
                          ? palette.quiet
                          : snap?.problem
                            ? palette.amber
                            : palette.secondary
                      }
                    />
                  </Button>
                )}
                {source.feed && (
                  <Switch
                    value={enabled}
                    onValueChange={() => {
                      toggleSourceEnabled(desk, source.name);
                      void refresh(desk);
                    }}
                    trackColor={{ false: palette.lineStrong, true: palette.accentBorder }}
                    thumbColor={enabled ? palette.accent : palette.quiet}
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
                    <Trash2 size={15} strokeWidth={1.8} color={palette.danger} />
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
                  <ArrowUpRight size={16} strokeWidth={1.8} color={palette.accent} />
                </Button>
              </View>
            );
          })}

          <View style={styles.addSourceBox}>
            <Text style={[ui.label, deskUi.label]}>Add RSS feed or YouTube channel</Text>
            <TextInput
              value={newSourceName}
              onChangeText={setNewSourceName}
              placeholder="Source name (e.g. Everyday Astronaut)"
              placeholderTextColor={palette.quiet}
              style={styles.textInput}
            />
            <TextInput
              value={newSourceUrl}
              onChangeText={setNewSourceUrl}
              placeholder="RSS URL or YouTube channel URL / UC... ID"
              placeholderTextColor={palette.quiet}
              autoCapitalize="none"
              autoCorrect={false}
              style={styles.textInput}
            />
            {!!sourceFormError && <ErrorBanner>{sourceFormError}</ErrorBanner>}
            <View style={ui.wrap}>
              <Action
                title="Test & Add Source"
                primary
                busy={addingSource}
                onPress={() => void handleAddSource()}
                icon={<Plus size={14} color={palette.black} strokeWidth={2} />}
              />
            </View>
          </View>

          {!!linkError && <ErrorBanner>{linkError}</ErrorBanner>}
        </Animated.View>
      )}

      {!!deskStorageError && (
        <ErrorBanner
          actionLabel="Retry"
          onAction={() => {
            void useResearch
              .getState()
              .load()
              .then(() => refresh(desk, true));
          }}
        >
          {deskStorageError}
        </ErrorBanner>
      )}

      {!deskPending && errors > 0 && (
        <View style={styles.notice}>
          <AlertTriangle size={13} color={palette.amber} strokeWidth={1.9} />
          <Text style={[ui.small, deskUi.small, { flex: 1 }]}>
            {errors === 1 ? '1 feed unavailable.' : `${errors} feeds unavailable.`}{' '}
            {active ? 'Other sources still shown.' : 'Tap Refresh to retry.'}
          </Text>
          <Action
            title={!active ? 'Refresh' : 'Sources'}
            onPress={!active ? handleForceRefresh : () => togglePanel('sources')}
          />
        </View>
      )}

      {deskUpdated && !items[0]?.archive && (
        <View style={styles.metaCaption}>
          <Text style={styles.metaCaptionText}>
            {clusteredItems.length === 1 ? '1 story' : `${clusteredItems.length} stories`} · Updated{' '}
            {latestTime(deskUpdated)}
          </Text>
        </View>
      )}
    </View>
  );

  const renderStoryItem = useCallback(
    ({ item: entry, index }: { item: (typeof visibleItems)[number]; index: number }) => (
      <NewsCard
        story={entry.story}
        featured={index === 0 && !compactView}
        compact={compactView}
        trendingSources={trendingMap.get(entry.story.id) ?? 0}
        relatedStories={entry.related}
      />
    ),
    [compactView, trendingMap],
  );

  return (
    <View style={styles.screen}>
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
        <View style={[styles.pinnedBar, ui.screenFrame]}>
          <Text accessibilityRole="header" style={styles.title}>
            {isSpace ? 'Space' : 'YT News'}
          </Text>
          <View style={styles.headerRight}>
            <DeskRefreshButton desk={desk} onRefresh={handleForceRefresh} />
            <PressableFeedback
              accessibilityRole="button"
              accessibilityLabel={compactView ? 'Switch to card view' : 'Switch to compact view'}
              accessibilityState={{ selected: compactView }}
              hitSlop={{ top: 7, bottom: 7, left: 6, right: 6 }}
              onPress={() => {
                setCompactView((v) => !v);
              }}
              style={[styles.iconPill, compactView && styles.headerPillActive]}
            >
              {compactView ? (
                <Rows3 size={14} color={palette.accent} strokeWidth={2} />
              ) : (
                <LayoutList size={14} color={palette.secondary} strokeWidth={2} />
              )}
            </PressableFeedback>
            <PressableFeedback
              accessibilityRole="button"
              accessibilityLabel="Toggle daily briefing and radar"
              accessibilityState={{ expanded: showBriefingDrawer }}
              hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
              onPress={() => {
                togglePanel('briefing');
                listRef.current?.scrollToOffset({ offset: 0, animated: true });
              }}
              style={[styles.headerPill, showBriefingDrawer && styles.nebulaChipActive]}
            >
              <Radio size={12} color={palette.nebula} strokeWidth={2} />
              <Text
                numberOfLines={1}
                style={[styles.headerPillText, showBriefingDrawer && styles.nebulaChipTextActive]}
              >
                Brief
              </Text>
            </PressableFeedback>
            <PressableFeedback
              accessibilityRole="button"
              accessibilityLabel="Toggle sources status"
              accessibilityState={{ expanded: showSources }}
              hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
              onPress={() => {
                togglePanel('sources');
                listRef.current?.scrollToOffset({ offset: 0, animated: true });
              }}
              style={[styles.headerPill, showSources && styles.headerPillActive]}
            >
              <View style={[styles.dot, { backgroundColor: dotColor }]} />
              <Text
                numberOfLines={1}
                style={[styles.headerPillText, showSources && styles.headerPillTextActive]}
              >
                {active ? `${active}` : errors ? 'Off' : 'Feeds'}
              </Text>
              {showSources ? (
                <ChevronUp size={12} color={palette.accent} strokeWidth={2.2} />
              ) : (
                <ChevronDown size={12} color={palette.quiet} strokeWidth={2} />
              )}
            </PressableFeedback>
            <SettingsGearButton />
          </View>
        </View>
        <DeskSyncProgressBar desk={desk} />
        <KeyboardAvoidingView
          style={styles.safeArea}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <FlatList
            ref={listRef}
            data={visibleItems}
            keyExtractor={storyKeyExtractor}
            renderItem={renderStoryItem}
            ListHeaderComponent={header}
            ListFooterComponent={
              remainingCount > 0 ? (
                <View style={styles.loadMoreWrap}>
                  <Action
                    title={`Load more (${remainingCount} more)`}
                    tone="blue"
                    onPress={() =>
                      setPageState((prev) => ({
                        key: pageKey,
                        count: (prev.key === pageKey ? prev.count : PAGE_SIZE) + PAGE_SIZE,
                      }))
                    }
                    icon={<ChevronDown size={15} color={palette.blue} strokeWidth={2} />}
                  />
                </View>
              ) : undefined
            }
            contentContainerStyle={[
              styles.list,
              ui.screenFrame,
              { paddingBottom: Math.max(insets.bottom, 16) + 92 },
            ]}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            removeClippedSubviews={Platform.OS === 'android'}
            initialNumToRender={compactView ? 7 : 4}
            maxToRenderPerBatch={compactView ? 5 : 3}
            updateCellsBatchingPeriod={60}
            windowSize={7}
            ItemSeparatorComponent={compactView ? CompactListGap : ListGap}
            ListEmptyComponent={
              deskPending || !deskHydrated ? (
                <View style={styles.skeleton}>
                  <Skeleton className="h-44 w-full rounded-2xl" />
                  <Skeleton className="h-5 w-4/5 rounded-md" />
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
    </View>
  );
}

const getStyles = createThemedStyles((p) => ({
  screen: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  safeArea: {
    flex: 1,
  },
  list: {
    paddingHorizontal: 14,
    paddingTop: 8,
  },
  pinnedBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 14,
    paddingTop: 8,
    paddingBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: p.line,
  },
  syncTrack: {
    height: 2.5,
    width: '100%',
    backgroundColor: p.surfaceSoft,
    overflow: 'hidden',
  },
  syncBar: {
    height: '100%',
    backgroundColor: p.accent,
  },
  iconPill: {
    width: 32,
    height: 30,
    borderRadius: 999,
    backgroundColor: p.panel,
    borderWidth: 1,
    borderColor: p.lineStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconPillBusy: {
    opacity: 0.65,
    borderColor: p.accentBorder,
    backgroundColor: p.accentSoft,
  },
  header: {
    gap: 10,
    marginBottom: 12,
  },
  title: {
    color: p.text,
    fontSize: 24,
    lineHeight: 30,
    fontWeight: '800',
    letterSpacing: -0.45,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  headerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 34,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: p.panel,
    borderWidth: 1,
    borderColor: p.lineStrong,
  },
  headerPillActive: {
    borderColor: p.accentBorder,
    backgroundColor: p.accentSoft,
  },
  headerPillText: {
    color: p.secondary,
    fontSize: 11.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  headerPillTextActive: {
    color: p.accent,
  },
  dot: {
    width: 6.5,
    height: 6.5,
    borderRadius: 999,
  },
  chipStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingEnd: 8,
  },
  chipDivider: {
    width: 1,
    height: 18,
    backgroundColor: p.lineStrong,
    marginHorizontal: 2,
  },
  chipInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  watchChipActive: {
    borderColor: p.amberBorder,
    backgroundColor: p.amberSoft,
  },
  watchChipTextActive: {
    color: p.amber,
    fontWeight: '700',
  },
  nebulaChipActive: {
    borderColor: p.nebulaBorder,
    backgroundColor: p.nebulaSoft,
  },
  nebulaChipTextActive: {
    color: p.nebula,
    fontWeight: '700',
  },
  blueChipActive: {
    borderColor: p.blueBorder,
    backgroundColor: p.blueSoft,
  },
  blueChipTextActive: {
    color: p.blue,
    fontWeight: '700',
  },
  dangerChipActive: {
    borderColor: p.dangerBorder,
    backgroundColor: p.dangerSoft,
  },
  dangerChipTextActive: {
    color: p.danger,
    fontWeight: '700',
  },
  drawer: {
    borderRadius: 18,
    backgroundColor: p.panel,
    borderWidth: 1,
    borderColor: p.lineStrong,
    padding: 13,
    gap: 10,
  },
  drawerHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  drawerTitle: {
    color: p.text,
    fontSize: 13,
    fontWeight: '700',
  },
  drawerFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 8,
    paddingTop: 2,
  },
  briefingMetrics: {
    flexDirection: 'row',
    gap: 8,
  },
  briefingStat: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: 12,
    backgroundColor: p.surfaceSoft,
    borderWidth: 1,
    borderColor: p.line,
    alignItems: 'center',
    gap: 2,
  },
  briefingStatActive: {
    borderColor: p.amberBorder,
    backgroundColor: p.amberSoft,
  },
  briefingNum: {
    color: p.text,
    fontSize: 16,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  briefingLabel: {
    color: p.quiet,
    fontSize: 10.5,
    fontWeight: '600',
  },
  radarSection: {
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: p.line,
    gap: 8,
  },
  radarSectionTitle: {
    color: p.secondary,
    fontSize: 12,
    fontWeight: '700',
  },
  radarRow: {
    padding: 10,
    borderRadius: 12,
    backgroundColor: p.surfaceSoft,
    borderWidth: 1,
    borderColor: p.line,
    gap: 4,
  },
  radarHeadline: {
    color: p.text,
    fontSize: 13,
    fontWeight: '700',
    lineHeight: 18,
  },
  radarSources: {
    color: p.amber,
    fontSize: 11,
    fontWeight: '600',
  },
  inlineForm: {
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
  },
  textInput: {
    flex: 1,
    minHeight: 40,
    backgroundColor: p.raised,
    borderColor: p.lineStrong,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    color: p.text,
    fontSize: 13,
  },
  statusStart: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flexShrink: 1,
  },
  sourceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sourceOpen: {
    minWidth: 40,
    minHeight: 40,
    borderRadius: 999,
    backgroundColor: p.surfaceSoft,
    borderWidth: 1,
    borderColor: p.lineStrong,
  },
  addSourceBox: {
    marginTop: 6,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: p.line,
    gap: 8,
  },
  disabledLabel: {
    color: p.quiet,
  },
  notice: {
    flexDirection: 'row',
    gap: 6,
    alignItems: 'center',
    paddingHorizontal: 2,
  },
  metaCaption: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 2,
  },
  metaCaptionText: {
    color: p.quiet,
    fontSize: 11.5,
    fontWeight: '500',
    fontVariant: ['tabular-nums'],
  },
  loadMoreWrap: {
    alignItems: 'center',
    paddingTop: 16,
    paddingBottom: 8,
  },
  skeleton: {
    gap: 12,
    marginTop: 6,
  },
}));
