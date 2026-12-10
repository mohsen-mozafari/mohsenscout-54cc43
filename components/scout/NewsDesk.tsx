import { Button, PressableFeedback, Skeleton, Spinner } from 'heroui-native';
import {
  ArrowUpRight,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  CircleAlert,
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
import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import Animated, { FadeIn } from 'react-native-reanimated';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from 'expo-router';
import { subscribeActiveTabPress } from '@/lib/navigation';
import { CosmicBackdrop } from '@/components/scout/CosmicBackdrop';
import { useNews, useSaved } from '@/lib/scout/news-store';
import { matches, type Filters } from '@/lib/scout/feed';
import { feedProblem, fetchAndParseFeed } from '@/lib/scout/network';
import {
  buildDailyBriefing,
  clusterStories,
  matchingKeywords,
  normalizeCustomFeedInput,
  useResearch,
} from '@/lib/scout/research-store';
import { sources, spaceTopics, topics, type Desk } from '@/lib/scout/sources';
import { webbArchive } from '@/lib/scout/archive';
import { ink } from '@/lib/scout/theme';
import { Action, Choices, Empty, ErrorText, openLink, SearchBar, ui } from './DeskUI';
import { NewsCard } from './NewsCard';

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

export function NewsDesk({ desk }: { desk: Desk }) {
  const isSpace = desk === 'space';
  const insets = useSafeAreaInsets();
  const state = useNews((s) => s[desk]);
  const hydrate = useNews((s) => s.hydrate);
  const refresh = useNews((s) => s.refresh);
  const refreshSource = useNews((s) => s.refreshSource);
  const loadSaved = useSaved((s) => s.load);
  const loadResearch = useResearch((s) => s.load);
  const readIds = useResearch((s) => s.readIds);
  const readSet = useResearch((s) => s.readIdSet);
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
  const [compactView, setCompactView] = useState(false);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [watchlistOnly, setWatchlistOnly] = useState(false);
  const [trendingOnly, setTrendingOnly] = useState(false);
  const [showBriefingDrawer, setShowBriefingDrawer] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [showSources, setShowSources] = useState(false);
  const [showWatchlist, setShowWatchlist] = useState(false);
  const [showRadar, setShowRadar] = useState(false);
  const [keywordDraft, setKeywordDraft] = useState('');
  const [newSourceName, setNewSourceName] = useState('');
  const [newSourceUrl, setNewSourceUrl] = useState('');
  const [addingSource, setAddingSource] = useState(false);
  const [sourceFormError, setSourceFormError] = useState('');
  const [linkError, setLinkError] = useState('');
  const listRef = useRef<FlatList>(null);
  const navigation = useNavigation();

  useEffect(() => {
    return subscribeActiveTabPress(navigation, () => {
      listRef.current?.scrollToOffset({ offset: 0, animated: true });
    });
  }, [navigation]);

  useFocusEffect(
    useCallback(() => {
      // Hydrate from local SQLite cache only; feeds refresh once per session on launch
      // or manually via pull-to-refresh / Sources drawer.
      void loadResearch().then(() => hydrate(desk));
      void loadSaved();
    }, [desk, hydrate, loadSaved, loadResearch]),
  );

  const set = <K extends keyof Filters>(key: K, value: Filters[K]) =>
    setFilters((f) => ({ ...f, [key]: value }));

  const allDeskSources = useMemo(() => [...sources[desk], ...customList], [desk, customList]);
  const disabledSet = useMemo(() => new Set(disabledList), [disabledList]);

  const baseList = useMemo(() => {
    const raw = !state.items.length && isSpace ? [webbArchive] : state.items;
    return raw;
  }, [state.items, isSpace]);

  const baseClusters = useMemo(() => clusterStories(baseList), [baseList]);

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

  const briefing = useMemo(
    () => buildDailyBriefing(baseList, readIds, watchlist, undefined, baseClusters),
    [baseList, readIds, watchlist, baseClusters],
  );
  const hasBriefing = baseList.length > 0 && !baseList[0]?.archive;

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

  const deskTopics = isSpace ? spaceTopics : topics;

  const filtered = !!(
    filters.query.trim() ||
    filters.days ||
    filters.kind ||
    filters.publisher ||
    filters.topic ||
    unreadOnly ||
    watchlistOnly ||
    trendingOnly
  );

  const items = useMemo(() => {
    if (!filtered) return baseList;
    const topic = deskTopics[filters.topic];
    return baseList.filter((story) => {
      if (unreadOnly && readSet.has(story.id)) return false;
      if (watchlistOnly && matchingKeywords(story, watchlist).length === 0) return false;
      if (trendingOnly && !trendingMap.has(story.id)) return false;
      return matches(story, filters, topic);
    });
  }, [
    filtered,
    deskTopics,
    filters,
    baseList,
    unreadOnly,
    readSet,
    watchlistOnly,
    watchlist,
    trendingOnly,
    trendingMap,
  ]);

  const clusteredItems = useMemo(() => {
    if (!filtered) return baseClusters;
    if (filters.publisher || filters.query.trim()) {
      return items.map((story) => ({ story, related: [] as typeof items }));
    }
    return clusterStories(items);
  }, [filtered, baseClusters, items, filters.publisher, filters.query]);

  const pageKey = `${desk}|${JSON.stringify(filters)}|${unreadOnly}|${watchlistOnly}|${trendingOnly}`;
  const [pageState, setPageState] = useState({ key: pageKey, count: PAGE_SIZE });
  const visibleCount = pageState.key === pageKey ? pageState.count : PAGE_SIZE;

  const visibleItems = useMemo(
    () => clusteredItems.slice(0, visibleCount),
    [clusteredItems, visibleCount],
  );
  const remainingCount = Math.max(0, clusteredItems.length - visibleItems.length);

  const { availability, errors, active } = useMemo(() => {
    const avail = allDeskSources.filter(
      (source) => source.feed && !disabledSet.has(source.name),
    );
    let errCount = 0;
    let actCount = 0;
    for (const source of avail) {
      const snap = state.snapshots[source.name];
      if (snap?.problem) errCount += 1;
      else if (snap?.updated) actCount += 1;
    }
    return { availability: avail, errors: errCount, active: actCount };
  }, [allDeskSources, disabledSet, state.snapshots]);

  const clearAllFilters = () => {
    setFilters(defaults);
    setUnreadOnly(false);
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
    try {
      const candidate = {
        name,
        official: false,
        site: normalized.site,
        feed: normalized.feed,
      };
      const { stories: parsed, resolvedUrl } = await fetchAndParseFeed(candidate, candidate.feed);
      if (!parsed.length) {
        setSourceFormError('Feed responded, but no stories were found.');
        return;
      }
      addCustomSource(desk, { ...candidate, feed: resolvedUrl });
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

  const dotColor = state.pending ? ink.accent : active ? ink.live : errors ? ink.danger : ink.quiet;

  const togglePanel = (panel: 'briefing' | 'filters' | 'sources' | 'watchlist' | 'radar') => {
    setShowBriefingDrawer((v) => (panel === 'briefing' ? !v : false));
    setShowFilters((v) => (panel === 'filters' ? !v : false));
    setShowSources((v) => (panel === 'sources' ? !v : false));
    setShowWatchlist((v) => (panel === 'watchlist' ? !v : false));
    setShowRadar((v) => (panel === 'radar' ? !v : false));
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
        contentContainerStyle={styles.chipStrip}
      >
        {kinds.map((option) => {
          const isActive = option.value === filters.kind;
          return (
            <PressableFeedback
              key={option.value || 'all'}
              accessibilityRole="button"
              accessibilityState={{ selected: isActive }}
              onPress={() => {
                if (!isActive) {
                  set('kind', option.value);
                }
              }}
              style={[ui.chip, isActive && ui.chipActive]}
            >
              <Text numberOfLines={1} style={[ui.chipText, isActive && ui.chipTextActive]}>
                {option.label}
              </Text>
            </PressableFeedback>
          );
        })}
        <View style={styles.chipDivider} />

        <PressableFeedback
          accessibilityRole="button"
          accessibilityState={{ selected: unreadOnly }}
          onPress={() => {
            setUnreadOnly((v) => !v);
          }}
          style={[ui.chip, unreadOnly && ui.chipActive]}
        >
          <Text numberOfLines={1} style={[ui.chipText, unreadOnly && ui.chipTextActive]}>
            Unread{unreadCount > 0 ? ` · ${unreadCount}` : ''}
          </Text>
        </PressableFeedback>

        {trendingClusters.length > 0 && (
          <PressableFeedback
            accessibilityRole="button"
            accessibilityState={{ selected: trendingOnly }}
            onPress={() => {
              setTrendingOnly((v) => !v);
            }}
            style={[ui.chip, trendingOnly && styles.watchChipActive]}
          >
            <View style={styles.chipInner}>
              <Flame
                size={12}
                color={trendingOnly ? ink.amber : ink.secondary}
                strokeWidth={1.9}
              />
              <Text
                numberOfLines={1}
                style={[ui.chipText, trendingOnly && styles.watchChipTextActive]}
              >
                Trending · {trendingClusters.length}
              </Text>
            </View>
          </PressableFeedback>
        )}

        <PressableFeedback
          accessibilityRole="button"
          accessibilityState={{ selected: watchlistOnly }}
          onPress={() => {
            if (!watchlist.length) {
              togglePanel('watchlist');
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
              Watchlist{watchlist.length ? ` · ${watchlistCount}` : ''}
            </Text>
          </View>
        </PressableFeedback>

        {trendingClusters.length > 0 && (
          <PressableFeedback
            accessibilityRole="button"
            accessibilityState={{ expanded: showRadar }}
            onPress={() => togglePanel('radar')}
            style={[ui.chip, showRadar && ui.chipActive]}
          >
            <Text numberOfLines={1} style={[ui.chipText, showRadar && ui.chipTextActive]}>
              Radar
            </Text>
          </PressableFeedback>
        )}

        <PressableFeedback
          accessibilityRole="button"
          accessibilityState={{ expanded: showWatchlist }}
          onPress={() => togglePanel('watchlist')}
          style={[ui.chip, showWatchlist && ui.chipActive]}
        >
          <Text numberOfLines={1} style={[ui.chipText, showWatchlist && ui.chipTextActive]}>
            Keywords
          </Text>
        </PressableFeedback>

        {unreadCount > 0 && (
          <PressableFeedback
            accessibilityRole="button"
            onPress={() => {
              markAllRead(items.map((s) => s.id));
            }}
            style={ui.chip}
          >
            <View style={styles.chipInner}>
              <CheckCheck size={12.5} color={ink.secondary} strokeWidth={1.85} />
              <Text numberOfLines={1} style={ui.chipText}>
                Mark read
              </Text>
            </View>
          </PressableFeedback>
        )}

        {filtered && (
          <PressableFeedback
            accessibilityRole="button"
            accessibilityLabel="Reset all filters"
            onPress={clearAllFilters}
            style={[ui.chip, ui.chipActive]}
          >
            <View style={styles.chipInner}>
              <X size={12} color={ink.accent} strokeWidth={2.2} />
              <Text numberOfLines={1} style={[ui.chipText, ui.chipTextActive]}>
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
              onPress={() => set('publisher', '')}
              style={[ui.chip, ui.chipActive]}
            >
              <View style={styles.chipInner}>
                <Text numberOfLines={1} style={[ui.chipText, ui.chipTextActive]}>
                  {filters.publisher}
                </Text>
                <X size={11.5} color={ink.accent} strokeWidth={2.2} />
              </View>
            </PressableFeedback>
          ) : null}
          {filters.topic ? (
            <PressableFeedback
              accessibilityRole="button"
              accessibilityLabel={`Clear topic filter ${filters.topic}`}
              onPress={() => set('topic', '')}
              style={[ui.chip, ui.chipActive]}
            >
              <View style={styles.chipInner}>
                <Text numberOfLines={1} style={[ui.chipText, ui.chipTextActive]}>
                  {filters.topic}
                </Text>
                <X size={11.5} color={ink.accent} strokeWidth={2.2} />
              </View>
            </PressableFeedback>
          ) : null}
          {filters.days ? (
            <PressableFeedback
              accessibilityRole="button"
              accessibilityLabel="Clear date filter"
              onPress={() => set('days', 0)}
              style={[ui.chip, ui.chipActive]}
            >
              <View style={styles.chipInner}>
                <Text numberOfLines={1} style={[ui.chipText, ui.chipTextActive]}>
                  {dateOptions.find((d) => d.value === filters.days)?.label ?? 'Filtered date'}
                </Text>
                <X size={11.5} color={ink.accent} strokeWidth={2.2} />
              </View>
            </PressableFeedback>
          ) : null}
        </View>
      )}

      {/* Expandable Daily Briefing Drawer */}
      {showBriefingDrawer && hasBriefing && (
        <Animated.View entering={FadeIn.duration(160)} style={styles.drawer}>
          <View style={styles.drawerHead}>
            <View style={styles.statusStart}>
              <Radio size={14} color={ink.accent} strokeWidth={2} />
              <Text style={styles.drawerTitle}>Daily Briefing</Text>
            </View>
            <PressableFeedback
              accessibilityRole="button"
              accessibilityLabel="Close daily briefing"
              onPress={() => setShowBriefingDrawer(false)}
              hitSlop={8}
            >
              <X size={14} color={ink.quiet} strokeWidth={2} />
            </PressableFeedback>
          </View>
          <View style={styles.briefingMetrics}>
            <View style={styles.briefingStat}>
              <Text style={styles.briefingNum}>{briefing.recentUnreadCount}</Text>
              <Text style={styles.briefingLabel}>24h unread</Text>
            </View>
            <View style={styles.briefingStat}>
              <Text style={styles.briefingNum}>{unreadCount}</Text>
              <Text style={styles.briefingLabel}>Total unread</Text>
            </View>
            <View style={styles.briefingStat}>
              <Text style={[styles.briefingNum, { color: ink.amber }]}>
                {briefing.watchlistHitCount}
              </Text>
              <Text style={styles.briefingLabel}>Watchlist</Text>
            </View>
            <View style={styles.briefingStat}>
              <Text style={[styles.briefingNum, { color: ink.nebula }]}>
                {briefing.trendingClusterCount}
              </Text>
              <Text style={styles.briefingLabel}>Trending</Text>
            </View>
          </View>
          {trendingClusters[0] && (
            <PressableFeedback
              accessibilityRole="button"
              onPress={() => {
                setTrendingOnly((v) => !v);
                setShowBriefingDrawer(false);
              }}
              style={styles.briefingHighlight}
            >
              <Flame size={13} color={ink.amber} strokeWidth={2} />
              <Text numberOfLines={1} style={styles.briefingHighlightText}>
                Top cluster ({trendingClusters[0].sources.length} sources):{' '}
                {trendingClusters[0].headline}
              </Text>
            </PressableFeedback>
          )}
        </Animated.View>
      )}

      {/* Expandable Radar Drawer */}
      {showRadar && trendingClusters.length > 0 && (
        <Animated.View entering={FadeIn.duration(160)} style={styles.drawer}>
          <View style={styles.drawerHead}>
            <View style={styles.statusStart}>
              <Flame size={14} color={ink.amber} strokeWidth={2} />
              <Text style={styles.drawerTitle}>Trending Radar</Text>
            </View>
            <PressableFeedback
              accessibilityRole="button"
              accessibilityLabel="Close radar"
              onPress={() => setShowRadar(false)}
              hitSlop={8}
            >
              <X size={14} color={ink.quiet} strokeWidth={2} />
            </PressableFeedback>
          </View>
          {trendingClusters.slice(0, 5).map((cluster) => (
            <PressableFeedback
              key={cluster.id}
              accessibilityRole="button"
              onPress={() => {
                set('query', cluster.headline.split(/\s+/).slice(0, 3).join(' '));
                setShowRadar(false);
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
          ))}
        </Animated.View>
      )}

      {/* Expandable Watchlist Keywords Drawer */}
      {showWatchlist && (
        <Animated.View entering={FadeIn.duration(160)} style={styles.drawer}>
          <View style={styles.drawerHead}>
            <Text style={styles.drawerTitle}>Watchlist keywords</Text>
            <PressableFeedback
              accessibilityRole="button"
              accessibilityLabel="Close keywords"
              onPress={() => setShowWatchlist(false)}
              hitSlop={8}
            >
              <X size={14} color={ink.quiet} strokeWidth={2} />
            </PressableFeedback>
          </View>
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
                  onPress={() => {
                    removeKeyword(word);
                  }}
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
        </Animated.View>
      )}

      {/* Expandable Filters Drawer */}
      {showFilters && (
        <Animated.View entering={FadeIn.duration(160)} style={styles.drawer}>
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
        <Animated.View entering={FadeIn.duration(160)} style={styles.drawer}>
          <View style={styles.drawerHead}>
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={styles.drawerTitle}>
                Feed health · {active}/{availability.length} live
                {errors > 0 ? ` · ${errors} issues` : ''}
              </Text>
              {state.updated ? (
                <Text style={ui.small}>Last sync {latestTime(state.updated)}</Text>
              ) : null}
            </View>
            <View style={styles.statusStart}>
              <Button
                accessibilityLabel="Refresh all sources"
                variant="secondary"
                size="sm"
                isIconOnly
                isDisabled={state.pending}
                style={styles.sourceOpen}
                onPress={() => void refresh(desk, true)}
              >
                {state.pending ? (
                  <Spinner size="sm" />
                ) : (
                  <RefreshCw size={14} strokeWidth={1.9} color={ink.accent} />
                )}
              </Button>
              <PressableFeedback
                accessibilityRole="button"
                accessibilityLabel="Close sources"
                onPress={() => setShowSources(false)}
                hitSlop={8}
              >
                <X size={14} color={ink.quiet} strokeWidth={2} />
              </PressableFeedback>
            </View>
          </View>
          {allDeskSources.map((source) => {
            const isCustom = customList.some((c) => c.name === source.name);
            const enabled = !disabledSet.has(source.name);
            const snap = state.snapshots[source.name];
            const isRetrying = state.retryingSources.includes(source.name);
            const sourceDot = !source.feed || !enabled
              ? ink.quiet
              : snap?.problem
                ? ink.danger
                : snap?.updated
                  ? ink.live
                  : ink.quiet;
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
                    <Text numberOfLines={1} style={[ui.label, !enabled && styles.disabledLabel]}>
                      {source.name}
                      {isCustom ? ' · Custom' : ''}
                    </Text>
                  </View>
                  <Text
                    numberOfLines={2}
                    style={[ui.small, snap?.problem && enabled ? { color: ink.danger } : null]}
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
                    {isRetrying ? (
                      <Spinner size="sm" />
                    ) : (
                      <RefreshCw
                        size={14}
                        strokeWidth={1.85}
                        color={snap?.problem ? ink.amber : ink.secondary}
                      />
                    )}
                  </Button>
                )}
                {source.feed && (
                  <Switch
                    value={enabled}
                    onValueChange={() => {
                      toggleSourceEnabled(desk, source.name);
                      void refresh(desk);
                    }}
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
        </Animated.View>
      )}

      {/* Active Filter Summary when Filter Drawer is Closed */}
      {activeFilterLabels.length > 0 && !showFilters && (
        <View style={ui.wrap}>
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

      {state.storageError && <ErrorText>Could not read or save the feed cache.</ErrorText>}

      {!state.pending && errors > 0 && (
        <View style={styles.notice}>
          <CircleAlert size={13} color={ink.quiet} strokeWidth={1.8} />
          <Text style={[ui.small, { flex: 1 }]}>
            {errors === 1 ? '1 feed unavailable.' : `${errors} feeds unavailable.`}{' '}
            {active ? 'Other sources still shown.' : 'Pull down to refresh.'}
          </Text>
        </View>
      )}

      {state.updated && !items[0]?.archive && (
        <View style={styles.metaCaption}>
          <Text style={styles.metaCaptionText}>
            {clusteredItems.length === 1 ? '1 story' : `${clusteredItems.length} stories`} · Updated{' '}
            {latestTime(state.updated)}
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
      <CosmicBackdrop />
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
        <View style={styles.pinnedBar}>
          <Text accessibilityRole="header" style={styles.title}>
            {isSpace ? 'Space' : 'YT News'}
          </Text>
          <View style={styles.headerRight}>
            <PressableFeedback
              accessibilityRole="button"
              accessibilityLabel={compactView ? 'Switch to card view' : 'Switch to compact view'}
              accessibilityState={{ selected: compactView }}
              onPress={() => {
                void Haptics.selectionAsync().catch(() => undefined);
                setCompactView((v) => !v);
              }}
              style={[styles.iconPill, compactView && styles.headerPillActive]}
            >
              {compactView ? (
                <Rows3 size={14} color={ink.accent} strokeWidth={2} />
              ) : (
                <LayoutList size={14} color={ink.secondary} strokeWidth={2} />
              )}
            </PressableFeedback>
            {hasBriefing && (
              <PressableFeedback
                accessibilityRole="button"
                accessibilityLabel="Toggle daily briefing"
                accessibilityState={{ expanded: showBriefingDrawer }}
                onPress={() => {
                  togglePanel('briefing');
                  listRef.current?.scrollToOffset({ offset: 0, animated: true });
                }}
                style={[styles.headerPill, showBriefingDrawer && styles.headerPillActive]}
              >
                <Radio
                  size={12}
                  color={showBriefingDrawer ? ink.accent : ink.secondary}
                  strokeWidth={2}
                />
                <Text
                  numberOfLines={1}
                  style={[styles.headerPillText, showBriefingDrawer && styles.headerPillTextActive]}
                >
                  {unreadCount > 0 ? `${unreadCount} new` : 'Brief'}
                </Text>
              </PressableFeedback>
            )}
            <PressableFeedback
              accessibilityRole="button"
              accessibilityLabel="Toggle sources status"
              accessibilityState={{ expanded: showSources }}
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
                <ChevronUp size={12} color={ink.accent} strokeWidth={2.2} />
              ) : (
                <ChevronDown size={12} color={ink.quiet} strokeWidth={2} />
              )}
            </PressableFeedback>
          </View>
        </View>
        {state.pending && (
          <View style={styles.syncTrack} accessibilityLabel="Refreshing feeds">
            <View style={styles.syncBar} />
          </View>
        )}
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
                    onPress={() =>
                      setPageState((prev) => ({
                        key: pageKey,
                        count: (prev.key === pageKey ? prev.count : PAGE_SIZE) + PAGE_SIZE,
                      }))
                    }
                    icon={<ChevronDown size={15} color={ink.accent} strokeWidth={2} />}
                  />
                </View>
              ) : undefined
            }
            contentContainerStyle={[
              styles.list,
              { paddingBottom: Math.max(insets.bottom, 16) + 92 },
            ]}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            initialNumToRender={compactView ? 8 : 4}
            maxToRenderPerBatch={compactView ? 8 : 4}
            updateCellsBatchingPeriod={50}
            windowSize={5}
            refreshControl={
              <RefreshControl
                refreshing={state.pending && state.items.length > 0}
                onRefresh={() => void refresh(desk, true)}
                tintColor={ink.accent}
                colors={[ink.accent]}
                progressBackgroundColor={ink.panel}
              />
            }
            ItemSeparatorComponent={compactView ? CompactListGap : ListGap}
            ListEmptyComponent={
              state.pending || !state.hydrated ? (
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

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: ink.bg,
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
    borderBottomColor: ink.line,
  },
  syncTrack: {
    height: 2,
    width: '100%',
    backgroundColor: ink.surfaceSoft,
    overflow: 'hidden',
  },
  syncBar: {
    height: '100%',
    width: '45%',
    backgroundColor: ink.accent,
  },
  iconPill: {
    width: 32,
    height: 30,
    borderRadius: 999,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.lineStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  header: {
    gap: 10,
    marginBottom: 12,
  },
  title: {
    color: ink.text,
    fontSize: 23,
    fontWeight: '800',
    letterSpacing: -0.4,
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
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.lineStrong,
  },
  headerPillActive: {
    borderColor: ink.accentBorder,
    backgroundColor: ink.accentSoft,
  },
  headerPillText: {
    color: ink.secondary,
    fontSize: 11.5,
    fontWeight: '700',
  },
  headerPillTextActive: {
    color: ink.accent,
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
    paddingRight: 8,
  },
  chipDivider: {
    width: 1,
    height: 18,
    backgroundColor: ink.lineStrong,
    marginHorizontal: 2,
  },
  chipInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  watchChipActive: {
    borderColor: ink.amberBorder,
    backgroundColor: ink.amberSoft,
  },
  watchChipTextActive: {
    color: ink.amber,
    fontWeight: '700',
  },
  drawer: {
    borderRadius: 16,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.lineStrong,
    padding: 13,
    gap: 10,
  },
  drawerHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  drawerTitle: {
    color: ink.text,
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
    backgroundColor: ink.surfaceSoft,
    borderWidth: 1,
    borderColor: ink.line,
    alignItems: 'center',
    gap: 2,
  },
  briefingNum: {
    color: ink.text,
    fontSize: 16,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  briefingLabel: {
    color: ink.quiet,
    fontSize: 10.5,
    fontWeight: '600',
  },
  briefingHighlight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 11,
    backgroundColor: ink.amberSoft,
    borderWidth: 1,
    borderColor: ink.amberBorder,
  },
  briefingHighlightText: {
    flex: 1,
    color: ink.amber,
    fontSize: 12,
    fontWeight: '600',
  },
  radarRow: {
    padding: 10,
    borderRadius: 12,
    backgroundColor: ink.surfaceSoft,
    borderWidth: 1,
    borderColor: ink.line,
    gap: 4,
  },
  radarHeadline: {
    color: ink.text,
    fontSize: 13,
    fontWeight: '700',
    lineHeight: 18,
  },
  radarSources: {
    color: ink.amber,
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
    backgroundColor: ink.raised,
    borderColor: ink.lineStrong,
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    color: ink.text,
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
    borderRadius: 999,
    backgroundColor: ink.surfaceSoft,
    borderWidth: 1,
    borderColor: ink.lineStrong,
  },
  addSourceBox: {
    marginTop: 6,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: ink.line,
    gap: 8,
  },
  disabledLabel: {
    color: ink.quiet,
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
    color: ink.quiet,
    fontSize: 11.5,
    fontWeight: '500',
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
});
