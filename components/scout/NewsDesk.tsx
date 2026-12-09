import { Button, PressableFeedback, Skeleton } from 'heroui-native';
import {
  Activity,
  ArrowUpRight,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  Flame,
  Globe2,
  Plus,
  Radio,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react-native';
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
import { SafeAreaView } from 'react-native-safe-area-context';
import { useFocusEffect, useNavigation } from 'expo-router';
import { subscribeActiveTabPress } from '@/lib/navigation';
import { CosmicBackdrop } from '@/components/scout/CosmicBackdrop';
import { useNews, useSaved } from '@/lib/scout/news-store';
import { matches, parseFeed, type Filters } from '@/lib/scout/feed';
import { feedProblem, feedText } from '@/lib/scout/network';
import {
  buildDailyBriefing,
  clusterStories,
  matchingKeywords,
  normalizeCustomFeedInput,
  useResearch,
} from '@/lib/scout/research-store';
import { sources, topics, type Desk } from '@/lib/scout/sources';
import { webbArchive } from '@/lib/scout/archive';
import { ink } from '@/lib/scout/theme';
import { Action, Choices, DeskHeader, Empty, ErrorText, openLink, SearchBar, ui } from './DeskUI';
import { NewsCard } from './NewsCard';

const PAGE_SIZE = 30;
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
  const [briefingDismissed, setBriefingDismissed] = useState(false);

  const [filters, setFilters] = useState(defaults);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [watchlistOnly, setWatchlistOnly] = useState(false);
  const [trendingOnly, setTrendingOnly] = useState(false);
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
      void loadResearch().then(() => refresh(desk));
      void loadSaved();
    }, [desk, refresh, loadSaved, loadResearch]),
  );

  const set = <K extends keyof Filters>(key: K, value: Filters[K]) =>
    setFilters((f) => ({ ...f, [key]: value }));

  const allDeskSources = useMemo(() => [...sources[desk], ...customList], [desk, customList]);
  const disabledSet = useMemo(() => new Set(disabledList), [disabledList]);
  const readSet = useMemo(() => new Set(readIds), [readIds]);

  const baseList = useMemo(() => {
    const raw = !state.items.length && isSpace ? [webbArchive] : state.items;
    return [...raw].sort((a, b) => (b.date ?? 0) - (a.date ?? 0));
  }, [state.items, isSpace]);

  const trendingClusters = useMemo(
    () =>
      clusterStories(baseList)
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
    [baseList],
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
    () => buildDailyBriefing(baseList, readIds, watchlist),
    [baseList, readIds, watchlist],
  );
  const showBriefing = baseList.length > 0 && !baseList[0]?.archive && !briefingDismissed;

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
    return baseList
      .filter((story) => {
        if (unreadOnly && readSet.has(story.id)) return false;
        if (watchlistOnly && matchingKeywords(story, watchlist).length === 0) return false;
        if (trendingOnly && !trendingMap.has(story.id)) return false;
        return matches(story, filters, topic);
      })
      .sort((a, b) => (b.date ?? 0) - (a.date ?? 0));
  }, [filters, baseList, unreadOnly, readSet, watchlistOnly, watchlist, trendingOnly, trendingMap]);

  // Cluster duplicate coverage when viewing the full feed so cards stay uncluttered
  const clusteredItems = useMemo(() => {
    if (filters.publisher || filters.query.trim()) {
      return items.map((story) => ({ story, related: [] as typeof items }));
    }
    return clusterStories(items);
  }, [items, filters.publisher, filters.query]);

  // Reset visible pagination to 30 whenever desk or filters change (derived, no effect setState)
  const pageKey = `${desk}|${JSON.stringify(filters)}|${unreadOnly}|${watchlistOnly}|${trendingOnly}`;
  const [pageState, setPageState] = useState({ key: pageKey, count: PAGE_SIZE });
  const visibleCount = pageState.key === pageKey ? pageState.count : PAGE_SIZE;

  const visibleItems = useMemo(
    () => clusteredItems.slice(0, visibleCount),
    [clusteredItems, visibleCount],
  );
  const remainingCount = Math.max(0, clusteredItems.length - visibleItems.length);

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
    watchlistOnly ||
    trendingOnly
  );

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
        right={
          <PressableFeedback
            accessibilityRole="button"
            accessibilityLabel="Toggle sources status"
            onPress={() => setShowSources(!showSources)}
            style={styles.livePill}
          >
            <View style={[styles.dot, { backgroundColor: dotColor }]} />
            <Text numberOfLines={1} style={styles.livePillText}>
              {state.pending ? 'Syncing' : active ? `${active} live` : errors ? 'Offline' : 'Sources'}
            </Text>
          </PressableFeedback>
        }
      />

      {showBriefing && (
        <View style={styles.briefingCard}>
          <View style={styles.briefingHeader}>
            <View style={styles.statusStart}>
              <Radio size={14} color={ink.accent} strokeWidth={2} />
              <Text style={styles.briefingTitle}>Daily Briefing</Text>
            </View>
            <PressableFeedback
              accessibilityRole="button"
              accessibilityLabel="Dismiss daily briefing"
              onPress={() => setBriefingDismissed(true)}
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
              onPress={() => setTrendingOnly((v) => !v)}
              style={styles.briefingHighlight}
            >
              <Flame size={13} color={ink.amber} strokeWidth={2} />
              <Text numberOfLines={1} style={styles.briefingHighlightText}>
                Top cluster ({trendingClusters[0].sources.length} sources):{' '}
                {trendingClusters[0].headline}
              </Text>
            </PressableFeedback>
          )}
        </View>
      )}

      <SearchBar
        value={filters.query}
        onChange={(value) => set('query', value)}
        placeholder={isSpace ? 'Search space news' : 'Search YouTube news'}
        filters={() => setShowFilters(!showFilters)}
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
          onPress={() => setUnreadOnly((v) => !v)}
          style={[ui.chip, unreadOnly && ui.chipActive]}
        >
          <Text numberOfLines={1} style={[ui.chipText, unreadOnly && ui.chipTextActive]}>
            Unread ({unreadCount})
          </Text>
        </PressableFeedback>

        {trendingClusters.length > 0 && (
          <PressableFeedback
            accessibilityRole="button"
            accessibilityState={{ selected: trendingOnly }}
            onPress={() => setTrendingOnly((v) => !v)}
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
                Trending ({trendingClusters.length})
              </Text>
            </View>
          </PressableFeedback>
        )}

        {trendingClusters.length > 0 && (
          <PressableFeedback
            accessibilityRole="button"
            onPress={() => setShowRadar((v) => !v)}
            style={[ui.chip, showRadar && ui.chipActive]}
          >
            <Text numberOfLines={1} style={[ui.chipText, showRadar && ui.chipTextActive]}>
              {showRadar ? 'Hide radar' : 'Radar'}
            </Text>
          </PressableFeedback>
        )}

        <PressableFeedback
          accessibilityRole="button"
          accessibilityState={{ selected: watchlistOnly }}
          onPress={() => {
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
          onPress={() => setShowWatchlist((v) => !v)}
          style={[ui.chip, showWatchlist && ui.chipActive]}
        >
          <Text numberOfLines={1} style={[ui.chipText, showWatchlist && ui.chipTextActive]}>
            {showWatchlist ? 'Hide keywords' : 'Keywords'}
          </Text>
        </PressableFeedback>

        {unreadCount > 0 && (
          <PressableFeedback
            accessibilityRole="button"
            onPress={() => markAllRead(items.map((s) => s.id))}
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

      {showRadar && trendingClusters.length > 0 && (
        <View style={[ui.panel, styles.controls]}>
          <View style={styles.statusStart}>
            <Flame size={15} color={ink.amber} strokeWidth={2} />
            <Text style={ui.label}>Trending Radar · Multi-source stories</Text>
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
                {cluster.sources.length} sources: {cluster.sources.join(' · ')}
              </Text>
            </PressableFeedback>
          ))}
        </View>
      )}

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
            {active ? 'Other sources are still shown.' : 'Pull down to refresh.'}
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
      <CosmicBackdrop />
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <FlatList
          ref={listRef}
          data={visibleItems}
          keyExtractor={(entry) => entry.story.id}
          renderItem={({ item: entry, index }) => (
            <NewsCard
              story={entry.story}
              featured={index === 0}
              trendingSources={trendingMap.get(entry.story.id) ?? 0}
              relatedStories={entry.related}
            />
          )}
          ListHeaderComponent={sections}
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
  loadMoreWrap: {
    alignItems: 'center',
    paddingTop: 16,
    paddingBottom: 8,
  },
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
  briefingCard: {
    marginBottom: 12,
    padding: 14,
    borderRadius: 18,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.accentBorder,
    gap: 10,
  },
  briefingHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  briefingTitle: {
    color: ink.accent,
    fontSize: 12.5,
    fontWeight: '800',
    letterSpacing: 0.2,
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
    padding: 11,
    borderRadius: 12,
    backgroundColor: ink.surfaceSoft,
    borderWidth: 1,
    borderColor: ink.line,
    gap: 4,
  },
  radarHeadline: {
    color: ink.text,
    fontSize: 13.5,
    fontWeight: '700',
    lineHeight: 18.5,
  },
  radarSources: {
    color: ink.amber,
    fontSize: 11.5,
    fontWeight: '600',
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
