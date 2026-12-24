import { useLocalSearchParams, useRouter } from 'expo-router';
import { Input, PressableFeedback } from 'heroui-native';
import { Clock, Pin, Search, SlidersHorizontal, X } from 'lucide-react-native';
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Platform, ScrollView, Text, View } from 'react-native';
import Animated, {
  Easing,
  FadeInDown,
  FadeOutUp,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Action,
  ApiKeyStatusPill,
  ErrorBanner,
  GeminiApiStatusPill,
  ui,
  useDeskUi,
} from '@/components/scout/DeskUI';
import { VideoCard } from '@/components/scout/VideoCard';
import { VideoPlayerModal } from '@/components/scout/VideoPlayerModal';
import { SearchFiltersPanel } from '@/components/scout/youtube/SearchFiltersPanel';
import { SafeAreaView } from '@/components/ui/primitives/SafeAreaView';
import { getKey, useConnection } from '@/lib/scout/connection';
import { useGeminiConnection } from '@/lib/scout/gemini-connection';
import { createKeyRevisionController } from '@/lib/scout/key-revision';
import {
  currentQuotaDay,
  DAILY_YOUTUBE_QUOTA_LIMIT,
  DAILY_YOUTUBE_SEARCH_LIMIT,
  isSameSavedSearch,
  quotaUsageToday,
  releaseQuotaReservation,
  tryReserveQuota,
  useResearch,
} from '@/lib/scout/research-store';
import { suppressTabSwipe } from '@/lib/scout/scheduler';
import { createThemedStyles, useScoutPalette } from '@/lib/scout/use-theme';
import {
  apiProblem,
  defaultOptions,
  invalidKey,
  searchVideos,
  type Options,
  type Video,
} from '@/lib/scout/youtube';

const STARTER_QUERIES = [
  'SpaceX Starship',
  'James Webb discovery',
  'NASA Artemis',
  'Mars rover Perseverance',
  'Rocket Lab Neutron',
];

const SearchVideoRow = memo(function SearchVideoRow({
  item,
  onPlay,
  onToggleSave,
}: {
  item: Video;
  onPlay: (video: Video) => void;
  onToggleSave: (video: Video) => void;
}) {
  const saved = useResearch((s) => s.savedVideos.some((v) => v.id === item.id));
  return <VideoCard video={item} saved={saved} onPlay={onPlay} onToggleSave={onToggleSave} />;
});

const YouTubeApiKeyPanel = memo(function YouTubeApiKeyPanel({
  configured,
  onSave,
  onClear,
}: {
  configured: boolean;
  onSave: (key: string) => Promise<boolean>;
  onClear: () => Promise<boolean>;
}) {
  const palette = useScoutPalette();
  const styles = getStyles(palette.mode);
  const [keyInput, setKeyInput] = useState('');

  return (
    <Animated.View
      entering={FadeInDown.duration(170)}
      exiting={FadeOutUp.duration(130)}
      style={styles.keyCard}
    >
      <Text style={styles.keyHint}>
        Paste your YouTube Data API v3 key (stored securely on this device).
      </Text>
      <View style={styles.keyRow}>
        <Input
          aria-label="YouTube API Key"
          value={keyInput}
          onChangeText={setKeyInput}
          placeholder={configured ? 'Enter new key to replace...' : 'AIza...'}
          placeholderTextColor={palette.quiet}
          autoCapitalize="none"
          autoCorrect={false}
          secureTextEntry
          style={styles.keyInput}
        />
        <Action
          title="Save"
          primary
          onPress={() => {
            void onSave(keyInput).then((ok) => {
              if (ok) setKeyInput('');
            });
          }}
        />
        {configured && (
          <Action
            title="Clear"
            onPress={() => {
              void onClear().then((ok) => {
                if (ok) setKeyInput('');
              });
            }}
          />
        )}
      </View>
    </Animated.View>
  );
});

export default function YouTubeSearchScreen() {
  const palette = useScoutPalette();
  const deskUi = useDeskUi();
  const styles = getStyles(palette.mode);
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { setupKey } = useLocalSearchParams<{ setupKey?: string }>();
  const configured = useConnection((s) => s.configured);
  const status = useConnection((s) => s.status);
  const keyRevision = useConnection((s) => s.revision);
  const initializeConnection = useConnection((s) => s.initialize);
  const replaceKey = useConnection((s) => s.replace);
  const removeKey = useConnection((s) => s.remove);
  const markConnection = useConnection((s) => s.mark);
  const geminiConfigured = useGeminiConnection((s) => s.configured);
  const geminiStatus = useGeminiConnection((s) => s.status);

  const savedVideos = useResearch((s) => s.savedVideos);
  const toggleSavedVideo = useResearch((s) => s.toggleSavedVideo);
  const savedSearches = useResearch((s) => s.savedSearches);
  const saveSearch = useResearch((s) => s.saveSearch);
  const removeSavedSearch = useResearch((s) => s.removeSavedSearch);
  const searchHistory = useResearch((s) => s.searchHistory);
  const pushSearchHistory = useResearch((s) => s.pushSearchHistory);
  const lastSearch = useResearch((s) => s.lastSearch);
  const setLastSearch = useResearch((s) => s.setLastSearch);
  const quota = useResearch((s) => s.quota);
  const recordQuotaUsage = useResearch((s) => s.recordQuotaUsage);

  const [showKeyEditor, setShowKeyEditor] = useState(() => setupKey === '1');
  const [showFilters, setShowFilters] = useState(false);

  const [query, setQuery] = useState(() => lastSearch?.query ?? '');
  const [options, setOptions] = useState<Options>(() =>
    lastSearch ? { ...defaultOptions, ...lastSearch.options } : defaultOptions,
  );
  const [items, setItems] = useState<Video[]>(() => lastSearch?.items ?? []);
  const [nextPage, setNextPage] = useState<string | undefined>(() => lastSearch?.next);
  const [searching, setSearching] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [enrichmentWarning, setEnrichmentWarning] = useState('');
  const [searchedOnce, setSearchedOnce] = useState(() => (lastSearch?.items.length ?? 0) > 0);
  const [playing, setPlaying] = useState<Video | null>(null);
  const [hydratedFrom, setHydratedFrom] = useState<number | null>(
    () => lastSearch?.savedAt ?? null,
  );
  const [userEdited, setUserEdited] = useState(false);
  const [listReady, setListReady] = useState(() => (lastSearch?.items.length ?? 0) === 0);

  const requestCtrlRef = useRef(createKeyRevisionController());
  const runSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const searchingRef = useRef(false);
  const loadingMoreRef = useRef(false);
  const activeSearchSigRef = useRef<string>(
    lastSearch ? JSON.stringify([lastSearch.query.trim().toLowerCase(), lastSearch.options]) : '',
  );
  const activeDateAnchorRef = useRef<number | null>(null);
  const itemsRef = useRef<Video[]>(items);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  // Hydrate saved search asynchronously if it arrives after initial mount.
  useEffect(() => {
    if (userEdited || hydratedFrom !== null || !lastSearch) return undefined;
    const frame = requestAnimationFrame(() => {
      if (!mountedRef.current) return;
      const hydratedOptions = { ...defaultOptions, ...lastSearch.options };
      activeSearchSigRef.current = JSON.stringify([
        lastSearch.query.trim().toLowerCase(),
        hydratedOptions,
      ]);
      activeDateAnchorRef.current = lastSearch.savedAt ?? null;
      setHydratedFrom(lastSearch.savedAt);
      setQuery(lastSearch.query);
      setOptions(hydratedOptions);
      setItems(lastSearch.items);
      setNextPage(lastSearch.next);
      if (lastSearch.items.length > 0) setSearchedOnce(true);
    });
    return () => cancelAnimationFrame(frame);
  }, [userEdited, hydratedFrom, lastSearch]);

  // Let the tab transition and pinned top bar paint on frame 1 before mounting rich VideoCards.
  useEffect(() => {
    if (listReady) return undefined;
    const frame = requestAnimationFrame(() => {
      setListReady(true);
    });
    return () => cancelAnimationFrame(frame);
  }, [listReady]);

  const deferredItems = useDeferredValue(listReady ? items : []);

  useEffect(() => {
    mountedRef.current = true;
    void initializeConnection();
    const ctrl = requestCtrlRef.current;
    return () => {
      mountedRef.current = false;
      runSeqRef.current += 1;
      searchingRef.current = false;
      loadingMoreRef.current = false;
      ctrl.cancelAll();
    };
  }, [initializeConnection]);

  useEffect(() => {
    if (setupKey !== '1') return undefined;
    const frame = requestAnimationFrame(() => {
      if (!mountedRef.current) return;
      setShowKeyEditor(true);
      router.setParams({ setupKey: undefined });
    });
    return () => cancelAnimationFrame(frame);
  }, [router, setupKey]);

  // Cancel any in-flight search request belonging to an older API-key revision,
  // without cancelling a fresh search already started with the new revision.
  useEffect(() => {
    if (keyRevision === 0) return;
    if (requestCtrlRef.current.onKeyRevisionChanged(keyRevision)) {
      searchingRef.current = false;
      loadingMoreRef.current = false;
      setSearching(false);
      setLoadingMore(false);
    }
  }, [keyRevision]);

  const activeFilterCount = useMemo(() => {
    let count = 0;
    if (options.order !== 'relevance') count++;
    if (options.days !== 0) count++;
    if (options.count !== defaultOptions.count) count++;
    if (options.duration !== 'any') count++;
    if (options.definition === 'high') count++;
    if (options.caption === 'closedCaption') count++;
    if (options.eventType && options.eventType !== 'any') count++;
    if (options.language) count++;
    if (options.regionCode) count++;
    return count;
  }, [options]);

  const playingSaved = useResearch((s) =>
    playing ? s.savedVideos.some((v) => v.id === playing.id) : false,
  );

  const matchedPinned = useMemo(
    () => savedSearches.find((p) => isSameSavedSearch(p, { query: query.trim(), options })),
    [savedSearches, query, options],
  );

  const quotaUsage = quotaUsageToday(quota);
  const todayGeneralUnits = quotaUsage.knownGeneralUnits;
  const todaySearchCalls = quotaUsage.knownSearchCalls;
  const uncertainSearchToday = quotaUsage.uncertainSearchCalls;
  const uncertainGeneralToday = quotaUsage.uncertainGeneralRequests;

  const runSearch = useCallback(
    async (
      nextQuery = query,
      nextOpts = options,
      pageToken?: string,
      keyOverride?: string,
      keyRevisionOverride?: number,
    ) => {
      const cleanQuery = nextQuery.trim();
      if (!cleanQuery) return;
      const searchSig = JSON.stringify([cleanQuery.toLowerCase(), nextOpts]);
      // Prevent stale page tokens from being used with a changed query or filter set.
      const effectiveToken =
        pageToken && activeSearchSigRef.current === searchSig ? pageToken : undefined;
      if (effectiveToken && (loadingMoreRef.current || searchingRef.current)) {
        return;
      }

      const requestKeyRev = keyRevisionOverride ?? useConnection.getState().revision;
      const myRunSeq = ++runSeqRef.current;
      // Supersede any older in-flight search immediately so a failed getKey() on the new intent
      // can never allow stale results from a previous query to overwrite the screen.
      if (!effectiveToken) {
        requestCtrlRef.current.cancelAll();
        searchingRef.current = true;
        loadingMoreRef.current = false;
        setItems([]);
        setEnrichmentWarning('');
        setNextPage(undefined);
        setSearching(false);
        setLoadingMore(false);
      } else {
        loadingMoreRef.current = true;
      }
      let activeKey = '';
      try {
        activeKey = (keyOverride ?? (await getKey())).trim();
      } catch (err) {
        if (!mountedRef.current || runSeqRef.current !== myRunSeq) return;
        searchingRef.current = false;
        loadingMoreRef.current = false;
        setSearching(false);
        setLoadingMore(false);
        setError(
          err instanceof Error
            ? err.message
            : 'Could not access the saved YouTube API key. Try again.',
        );
        return;
      }
      if (!mountedRef.current || runSeqRef.current !== myRunSeq) return;
      if (!activeKey) {
        searchingRef.current = false;
        loadingMoreRef.current = false;
        setSearching(false);
        setLoadingMore(false);
        setShowKeyEditor(true);
        setError('Add your YouTube Data API v3 key to search.');
        return;
      }
      // If the key revision changed while awaiting getKey(), abort before dispatching.
      if (useConnection.getState().revision !== requestKeyRev) {
        searchingRef.current = false;
        loadingMoreRef.current = false;
        return;
      }

      if (!useResearch.getState().ready) {
        await useResearch
          .getState()
          .load()
          .catch(() => undefined);
        if (
          !mountedRef.current ||
          runSeqRef.current !== myRunSeq ||
          useConnection.getState().revision !== requestKeyRev
        ) {
          searchingRef.current = false;
          loadingMoreRef.current = false;
          return;
        }
      }
      const researchReadyState = useResearch.getState();
      if (!researchReadyState.ready || researchReadyState.storageError) {
        searchingRef.current = false;
        loadingMoreRef.current = false;
        setSearching(false);
        setLoadingMore(false);
        setError(
          researchReadyState.storageError ||
            'Could not load research storage before checking today’s API budget.',
        );
        return;
      }

      const reqToken = requestCtrlRef.current.begin(requestKeyRev);

      setError('');
      if (!effectiveToken) {
        setItems([]);
        setEnrichmentWarning('');
        setNextPage(undefined);
        setLoadingMore(false);
        setSearching(true);
      } else {
        setLoadingMore(true);
      }

      const requestDateAnchor =
        effectiveToken && activeDateAnchorRef.current !== null
          ? activeDateAnchorRef.current
          : Date.now();
      if (!effectiveToken || activeDateAnchorRef.current === null) {
        activeDateAnchorRef.current = requestDateAnchor;
      }

      const quotaDay = currentQuotaDay();
      try {
        const res = await searchVideos(
          cleanQuery,
          nextOpts,
          activeKey,
          effectiveToken,
          reqToken.signal,
          requestDateAnchor,
          (units, buckets) => {
            const hasBucket =
              (buckets.searchRequests ?? 0) > 0 ||
              (buckets.detailRequests ?? 0) > 0 ||
              (buckets.directLookups ?? 0) > 0 ||
              (buckets.keyTests ?? 0) > 0 ||
              (buckets.paginationRequests ?? 0) > 0 ||
              (buckets.uncertainRequests ?? 0) > 0 ||
              (buckets.uncertainSearchCalls ?? 0) > 0 ||
              (buckets.uncertainGeneralRequests ?? 0) > 0;
            if (units > 0 || hasBucket) recordQuotaUsage(units, buckets);
          },
          (kind) => tryReserveQuota(kind),
          (kind) => releaseQuotaReservation(kind, 1, quotaDay),
        );

        if (
          runSeqRef.current !== myRunSeq ||
          !requestCtrlRef.current.isCurrent(reqToken, useConnection.getState().revision)
        ) {
          return;
        }

        markConnection('Connected');
        setEnrichmentWarning(res.partiallyEnriched ? (res.enrichmentWarning ?? '') : '');
        activeSearchSigRef.current = searchSig;

        let merged: Video[];
        if (!effectiveToken) {
          merged = res.items;
        } else {
          const prev = itemsRef.current;
          const seen = new Set(prev.map((v) => v.id));
          merged = [...prev, ...res.items.filter((v) => !seen.has(v.id))];
        }
        setItems(merged);
        setNextPage(res.next);
        setSearchedOnce(true);

        if (!effectiveToken) {
          pushSearchHistory(cleanQuery);
        }
        // Persist the paginated session (capped at 150 items). Only keep the next-page token
        // when all fetched items fit within the persisted cap so restore never skips results.
        setLastSearch({
          query: cleanQuery,
          options: nextOpts,
          items: merged.slice(0, 150),
          next: merged.length <= 150 ? res.next : undefined,
          savedAt: Date.now(),
        });
      } catch (err) {
        if (
          runSeqRef.current !== myRunSeq ||
          !requestCtrlRef.current.isCurrent(reqToken, useConnection.getState().revision)
        ) {
          return;
        }
        if (invalidKey(err)) markConnection('Invalid');
        setError(apiProblem(err));
      } finally {
        if (requestCtrlRef.current.finish(reqToken) && runSeqRef.current === myRunSeq) {
          searchingRef.current = false;
          loadingMoreRef.current = false;
          if (mountedRef.current) {
            setSearching(false);
            setLoadingMore(false);
          }
        }
      }
    },
    [markConnection, options, pushSearchHistory, query, recordQuotaUsage, setLastSearch],
  );

  const handleSaveKey = useCallback(
    async (rawKey: string): Promise<boolean> => {
      const clean = rawKey.trim();
      if (!clean || /\s/.test(clean)) {
        setError('Enter a valid API key without spaces.');
        return false;
      }
      try {
        await replaceKey(clean);
        const nextRev = useConnection.getState().revision;
        setShowKeyEditor(false);
        setError('');
        if (query.trim()) void runSearch(query, options, undefined, clean, nextRev);
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not save the API key. Try again.');
        return false;
      }
    },
    [options, query, replaceKey, runSearch],
  );

  const handleClearKey = useCallback(async (): Promise<boolean> => {
    runSeqRef.current += 1;
    searchingRef.current = false;
    loadingMoreRef.current = false;
    requestCtrlRef.current.cancelAll();
    setSearching(false);
    setLoadingMore(false);
    try {
      await removeKey();
      if (!mountedRef.current) return false;
      setShowKeyEditor(true);
      setError('');
      return true;
    } catch (err) {
      if (!mountedRef.current) return false;
      setError(err instanceof Error ? err.message : 'Could not remove the API key. Try again.');
      return false;
    }
  }, [removeKey]);

  const handleSelectFilter = useCallback(
    <K extends keyof Options>(field: K, value: Options[K]) => {
      setUserEdited(true);
      const next = { ...options, [field]: value };
      // Live/Upcoming eventType cannot be combined with videoDuration in YouTube API v3.
      if (field === 'eventType' && value !== 'any') {
        next.duration = 'any';
      } else if (field === 'duration' && value !== 'any') {
        next.eventType = 'any';
      }
      setOptions(next);
      if (query.trim() && configured) {
        void runSearch(query, next);
      }
    },
    [configured, options, query, runSearch],
  );

  const handleResetFilters = useCallback(() => {
    setUserEdited(true);
    setOptions(defaultOptions);
    if (query.trim() && configured) {
      void runSearch(query, defaultOptions);
    }
  }, [configured, query, runSearch]);

  const handleQuickQuery = useCallback(
    (q: string, opts: Options = options) => {
      setUserEdited(true);
      setQuery(q);
      setOptions(opts);
      setShowFilters(false);
      void runSearch(q, opts);
    },
    [options, runSearch],
  );

  const handleTogglePin = useCallback(() => {
    const clean = query.trim();
    if (!clean) return;
    if (matchedPinned) {
      removeSavedSearch(matchedPinned.id);
    } else {
      saveSearch(clean, options);
    }
  }, [matchedPinned, options, query, removeSavedSearch, saveSearch]);

  const handlePlay = useCallback((video: Video) => setPlaying(video), []);
  const handleClosePlayer = useCallback(() => setPlaying(null), []);
  const handleLoadMore = useCallback(() => {
    if (!nextPage || loadingMore || searching || loadingMoreRef.current || searchingRef.current) {
      return;
    }
    void runSearch(query, options, nextPage);
  }, [loadingMore, nextPage, options, query, runSearch, searching]);

  const searchBarProgress = useSharedValue(0);
  useEffect(() => {
    if (searching) {
      searchBarProgress.value = 0.15;
      searchBarProgress.value = withRepeat(
        withSequence(
          withTiming(0.88, { duration: 900, easing: Easing.out(Easing.cubic) }),
          withTiming(0.28, { duration: 600, easing: Easing.inOut(Easing.ease) }),
        ),
        -1,
        false,
      );
    } else {
      searchBarProgress.value = withTiming(0, { duration: 180 });
    }
  }, [searching, searchBarProgress]);

  const searchBarStyle = useAnimatedStyle(() => ({
    width: `${Math.round(searchBarProgress.value * 100)}%`,
    opacity: searchBarProgress.value > 0.01 ? 1 : 0,
  }));

  const renderVideo = useCallback(
    ({ item }: { item: Video }) => (
      <SearchVideoRow item={item} onPlay={handlePlay} onToggleSave={toggleSavedVideo} />
    ),
    [handlePlay, toggleSavedVideo],
  );

  const handleCancelSearch = useCallback(() => {
    runSeqRef.current += 1;
    requestCtrlRef.current.cancelAll();
    searchingRef.current = false;
    loadingMoreRef.current = false;
    setSearching(false);
    setLoadingMore(false);
  }, []);

  const header = (
    <View style={styles.header}>
      {/* Collapsible API Key Editor */}
      {showKeyEditor && (
        <YouTubeApiKeyPanel
          configured={configured}
          onSave={handleSaveKey}
          onClear={handleClearKey}
        />
      )}

      {/* Unified Search Bar + Filter Toggle */}
      <View style={styles.searchRow}>
        <View style={styles.searchBox}>
          <Search size={16} color={palette.quiet} strokeWidth={1.9} />
          <Input
            aria-label="Search YouTube videos"
            value={query}
            onChangeText={(text) => {
              setUserEdited(true);
              setQuery(text);
            }}
            placeholder="Search or paste URL"
            placeholderTextColor={palette.quiet}
            returnKeyType="search"
            onSubmitEditing={() => void runSearch()}
            style={styles.searchInput}
          />
          {!!query && (
            <PressableFeedback
              accessibilityRole="button"
              accessibilityLabel="Clear search query"
              onPress={() => {
                setUserEdited(true);
                setQuery('');
              }}
              hitSlop={10}
            >
              <X size={15} color={palette.quiet} strokeWidth={2} />
            </PressableFeedback>
          )}
        </View>

        <View style={styles.filterBtnWrap}>
          <PressableFeedback
            accessibilityRole="button"
            accessibilityLabel="Search filters"
            onPress={() => setShowFilters((v) => !v)}
            style={[
              styles.filterBtn,
              (showFilters || activeFilterCount > 0) && styles.filterBtnActive,
            ]}
          >
            <SlidersHorizontal
              size={16}
              color={showFilters || activeFilterCount > 0 ? palette.accent : palette.secondary}
              strokeWidth={1.9}
            />
          </PressableFeedback>
          {activeFilterCount > 0 && (
            <View pointerEvents="none" style={styles.filterBadge}>
              <Text maxFontSizeMultiplier={1.05} style={styles.filterBadgeText}>
                {activeFilterCount}
              </Text>
            </View>
          )}
        </View>

        {searching ? (
          <PressableFeedback
            accessibilityRole="button"
            accessibilityLabel="Cancel search"
            onPress={handleCancelSearch}
            style={[styles.goBtn, styles.cancelBtn]}
          >
            <X size={16} color={palette.danger} strokeWidth={2.2} />
          </PressableFeedback>
        ) : (
          <PressableFeedback
            accessibilityRole="button"
            accessibilityLabel="Run search"
            onPress={() => void runSearch()}
            isDisabled={!query.trim()}
            style={[styles.goBtn, !query.trim() && { opacity: 0.5 }]}
          >
            <Search size={16} color={palette.black} strokeWidth={2.2} />
          </PressableFeedback>
        )}
      </View>

      {/* Expandable Filter Panel */}
      {showFilters && (
        <Animated.View entering={FadeInDown.duration(170)} exiting={FadeOutUp.duration(130)}>
          <SearchFiltersPanel
            options={options}
            activeFilterCount={activeFilterCount}
            onSelectFilter={handleSelectFilter}
            onReset={handleResetFilters}
          />
        </Animated.View>
      )}

      {/* Compact Horizontal Discovery Strip (Pinned + Recent or Starters) */}
      {(savedSearches.length > 0 || searchHistory.length > 0 || !searchedOnce) && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          onScrollBeginDrag={() => suppressTabSwipe(650)}
          onScrollEndDrag={() => suppressTabSwipe(400)}
          contentContainerStyle={styles.quickRail}
        >
          {savedSearches.map((p) => (
            <View key={p.id} style={styles.pinnedChip}>
              <PressableFeedback
                accessibilityRole="button"
                hitSlop={{ top: 7, bottom: 7 }}
                onPress={() => handleQuickQuery(p.query, p.options)}
                style={styles.pinnedChipMain}
              >
                <Pin size={11} color={palette.accent} strokeWidth={2} />
                <Text numberOfLines={1} style={styles.pinnedChipText}>
                  {p.query}
                </Text>
              </PressableFeedback>
              <PressableFeedback
                accessibilityRole="button"
                accessibilityLabel={`Unpin ${p.query}`}
                onPress={() => removeSavedSearch(p.id)}
                hitSlop={12}
              >
                <X size={12} color={palette.quiet} strokeWidth={2} />
              </PressableFeedback>
            </View>
          ))}

          {searchHistory.slice(0, 6).map((q) => (
            <PressableFeedback
              key={`recent:${q}`}
              accessibilityRole="button"
              hitSlop={{ top: 7, bottom: 7 }}
              onPress={() => handleQuickQuery(q)}
              style={styles.recentChip}
            >
              <Clock size={11} color={palette.quiet} strokeWidth={1.9} />
              <Text numberOfLines={1} style={styles.recentChipText}>
                {q}
              </Text>
            </PressableFeedback>
          ))}

          {savedSearches.length === 0 &&
            searchHistory.length === 0 &&
            STARTER_QUERIES.map((q) => (
              <PressableFeedback
                key={`starter:${q}`}
                accessibilityRole="button"
                hitSlop={{ top: 7, bottom: 7 }}
                onPress={() => handleQuickQuery(q)}
                style={styles.recentChip}
              >
                <Text numberOfLines={1} style={styles.recentChipText}>
                  {q}
                </Text>
              </PressableFeedback>
            ))}
        </ScrollView>
      )}

      {!!error && (
        <ErrorBanner
          actionLabel={
            (!configured || status === 'Invalid') && !showKeyEditor
              ? 'Open API Key Editor'
              : query.trim()
                ? 'Retry'
                : undefined
          }
          onAction={
            (!configured || status === 'Invalid') && !showKeyEditor
              ? () => setShowKeyEditor(true)
              : query.trim()
                ? () => void runSearch()
                : undefined
          }
        >
          {error}
        </ErrorBanner>
      )}
      {!!enrichmentWarning && <ErrorBanner tone="amber">{enrichmentWarning}</ErrorBanner>}

      {/* Results Summary Strip */}
      {items.length > 0 && (
        <View style={styles.resultsBar}>
          <Text style={[ui.small, deskUi.small, styles.tabularText]}>
            {items.length} {items.length === 1 ? 'video' : 'videos'}
            {todaySearchCalls > 0 || uncertainSearchToday > 0
              ? ` · ${uncertainSearchToday > 0 ? `~${todaySearchCalls}+ (${uncertainSearchToday} uncertain)` : todaySearchCalls}/${DAILY_YOUTUBE_SEARCH_LIMIT} searches`
              : ''}
            {todayGeneralUnits > 0 || uncertainGeneralToday > 0
              ? ` · ${uncertainGeneralToday > 0 ? `~${todayGeneralUnits.toLocaleString()}+ (${uncertainGeneralToday} uncertain)` : todayGeneralUnits.toLocaleString()}/${DAILY_YOUTUBE_QUOTA_LIMIT.toLocaleString()} units`
              : ''}
          </Text>
          {!!query.trim() && (
            <PressableFeedback
              accessibilityRole="button"
              hitSlop={{ top: 9, bottom: 9, left: 6, right: 6 }}
              onPress={handleTogglePin}
              style={[styles.pinAction, matchedPinned && styles.pinActionActive]}
            >
              <Pin
                size={12}
                color={matchedPinned ? palette.accent : palette.secondary}
                strokeWidth={2}
              />
              <Text style={[styles.pinActionText, matchedPinned && { color: palette.accent }]}>
                {matchedPinned ? 'Pinned' : 'Pin query'}
              </Text>
            </PressableFeedback>
          )}
        </View>
      )}
    </View>
  );

  return (
    <View style={styles.screen}>
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
        {/* Pinned Top Bar: paints immediately on frame 1 without waiting for list cards */}
        <View style={[styles.pinnedBar, ui.screenFrame]}>
          <Text accessibilityRole="header" style={styles.pageTitle}>
            YouTube
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <GeminiApiStatusPill
              compact
              configured={geminiConfigured}
              status={geminiStatus}
              accessibilityLabel="Configure Gemini API key in Settings"
              onPress={() =>
                router.navigate({ pathname: '/library', params: { setupGemini: '1' } })
              }
            />
            <ApiKeyStatusPill
              configured={configured}
              status={status}
              onPress={() => setShowKeyEditor((v) => !v)}
            />
          </View>
        </View>
        {searching && (
          <View pointerEvents="none" style={styles.searchProgressTrack}>
            <Animated.View style={[styles.searchProgressFill, searchBarStyle]} />
          </View>
        )}
        <FlatList
          data={deferredItems}
          keyExtractor={videoKeyExtractor}
          renderItem={renderVideo}
          ListHeaderComponent={header}
          removeClippedSubviews={Platform.OS === 'android'}
          initialNumToRender={4}
          maxToRenderPerBatch={5}
          updateCellsBatchingPeriod={60}
          windowSize={7}
          contentContainerStyle={[
            styles.list,
            ui.screenFrame,
            { paddingBottom: Math.max(insets.bottom, 16) + 92 },
          ]}
          ItemSeparatorComponent={ListGap}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          ListEmptyComponent={
            !searching ? (
              searchedOnce ? (
                error ? undefined : (
                  <View style={styles.emptyBox}>
                    <Search size={24} color={palette.quiet} strokeWidth={1.6} />
                    <Text style={styles.emptyText}>No videos matched that search.</Text>
                  </View>
                )
              ) : (
                <View style={styles.discoveryWrap}>
                  {savedVideos.length > 0 ? (
                    <View style={styles.savedSection}>
                      <Text style={styles.sectionLabel}>Recently saved</Text>
                      <View style={styles.savedList}>
                        {savedVideos.slice(0, 3).map((v) => (
                          <VideoCard
                            key={v.id}
                            video={v}
                            saved
                            onPlay={handlePlay}
                            onToggleSave={toggleSavedVideo}
                          />
                        ))}
                      </View>
                    </View>
                  ) : (
                    <View style={styles.emptyBox}>
                      <Search size={24} color={palette.accent} strokeWidth={1.6} />
                      <Text style={styles.emptyTitle}>Space & science video search</Text>
                      <Text style={styles.emptyText}>
                        Tap a topic above or paste any YouTube URL to watch in Cinema mode.
                      </Text>
                      {!configured && (
                        <Action
                          title="Set YouTube API Key"
                          primary
                          onPress={() => setShowKeyEditor(true)}
                        />
                      )}
                    </View>
                  )}
                </View>
              )
            ) : undefined
          }
          ListFooterComponent={
            nextPage ? (
              <View style={styles.footerWrap}>
                {!!error && items.length > 0 && !loadingMore && (
                  <ErrorBanner actionLabel="Retry" onAction={handleLoadMore}>
                    {error}
                  </ErrorBanner>
                )}
                <View style={styles.footerRow}>
                  <Action
                    title={loadingMore ? 'Loading...' : 'Load more videos'}
                    busy={loadingMore}
                    onPress={handleLoadMore}
                  />
                  {loadingMore && <Action title="Cancel" onPress={handleCancelSearch} />}
                </View>
              </View>
            ) : undefined
          }
        />

        <VideoPlayerModal
          video={playing}
          queue={items.length > 0 ? items : savedVideos}
          onSelect={setPlaying}
          onClose={handleClosePlayer}
          saved={playingSaved}
          onToggleSave={toggleSavedVideo}
        />
      </SafeAreaView>
    </View>
  );
}

function videoKeyExtractor(item: Video) {
  return item.id;
}

function ListGap() {
  return <View style={{ height: 14 }} />;
}

const getStyles = createThemedStyles((p) => ({
  screen: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  safeArea: {
    flex: 1,
  },
  pinnedBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 6,
  },
  searchProgressTrack: {
    height: 2.5,
    width: '100%',
    backgroundColor: p.surfaceSoft,
    overflow: 'hidden',
  },
  searchProgressFill: {
    height: '100%',
    backgroundColor: p.accent,
  },
  list: {
    paddingHorizontal: 14,
    paddingTop: 10,
  },
  header: {
    gap: 11,
    marginBottom: 14,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  pageTitle: {
    color: p.text,
    fontSize: 24,
    lineHeight: 30,
    fontWeight: '800',
    letterSpacing: -0.45,
  },
  tabularText: {
    fontVariant: ['tabular-nums'],
  },
  keyCard: {
    backgroundColor: p.panel,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: p.line,
    padding: 12,
    gap: 9,
  },
  keyHint: {
    color: p.secondary,
    fontSize: 12.5,
    lineHeight: 18,
  },
  keyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  keyInput: {
    flex: 1,
    minHeight: 38,
    paddingHorizontal: 11,
    borderRadius: 11,
    backgroundColor: p.raised,
    borderWidth: 1,
    borderColor: p.line,
    color: p.text,
    fontSize: 13,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    overflow: 'visible',
  },
  searchBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    height: 44,
    paddingHorizontal: 12,
    borderRadius: 14,
    backgroundColor: p.panel,
    borderWidth: 1,
    borderColor: p.lineStrong,
  },
  searchInput: {
    flex: 1,
    height: 42,
    color: p.text,
    fontSize: 14,
    backgroundColor: 'transparent',
    borderWidth: 0,
    paddingHorizontal: 0,
  },
  filterBtnWrap: {
    position: 'relative',
    overflow: 'visible',
  },
  filterBtn: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: p.panel,
    borderWidth: 1,
    borderColor: p.line,
  },
  filterBtnActive: {
    backgroundColor: p.accentSoft,
    borderColor: p.accentBorder,
  },
  filterBadge: {
    position: 'absolute',
    top: -5,
    end: -5,
    minWidth: 20,
    minHeight: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: p.bg,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: p.accent,
    paddingHorizontal: 4.5,
    paddingVertical: 1.5,
    zIndex: 2,
  },
  filterBadgeText: {
    color: p.black,
    fontSize: 10.5,
    fontWeight: '800',
    textAlign: 'center',
    includeFontPadding: false,
    fontVariant: ['tabular-nums'],
  },
  goBtn: {
    width: 44,
    height: 44,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: p.accent,
  },
  cancelBtn: {
    backgroundColor: p.dangerSoft,
    borderWidth: 1,
    borderColor: p.dangerBorder,
  },
  filterPanel: {
    backgroundColor: p.panel,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: p.line,
    padding: 12,
    gap: 10,
  },
  filterFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingTop: 2,
  },
  filterToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 7,
    flex: 1,
  },
  filterTogglePill: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: p.raised,
    borderWidth: 1,
    borderColor: p.line,
  },
  filterTogglePillActive: {
    backgroundColor: p.accentSoft,
    borderColor: p.accentBorder,
  },
  filterToggleText: {
    color: p.secondary,
    fontSize: 12,
    fontWeight: '600',
  },
  filterToggleTextActive: {
    color: p.accent,
  },
  resetBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: p.accentSoft,
    borderWidth: 1,
    borderColor: p.accentBorder,
  },
  resetBtnText: {
    color: p.accent,
    fontSize: 11.5,
    fontWeight: '700',
  },
  quickRail: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingEnd: 8,
  },
  pinnedChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingStart: 10,
    paddingEnd: 8,
    height: 31,
    borderRadius: 999,
    backgroundColor: p.accentSoft,
    borderWidth: 1,
    borderColor: p.accentBorder,
  },
  pinnedChipMain: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  pinnedChipText: {
    color: p.accent,
    fontSize: 12,
    fontWeight: '600',
    maxWidth: 150,
  },
  recentChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    height: 31,
    borderRadius: 999,
    backgroundColor: p.panel,
    borderWidth: 1,
    borderColor: p.line,
  },
  recentChipText: {
    color: p.secondary,
    fontSize: 12,
    fontWeight: '500',
    maxWidth: 150,
  },
  resultsBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  pinAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: p.panel,
    borderWidth: 1,
    borderColor: p.line,
  },
  pinActionActive: {
    backgroundColor: p.accentSoft,
    borderColor: p.accentBorder,
  },
  pinActionText: {
    color: p.secondary,
    fontSize: 11.5,
    fontWeight: '600',
  },
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingVertical: 40,
    paddingHorizontal: 20,
    borderRadius: 20,
    backgroundColor: p.panel,
    borderWidth: 1,
    borderColor: p.line,
  },
  emptyTitle: {
    color: p.text,
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
  },
  emptyText: {
    color: p.secondary,
    fontSize: 13.5,
    lineHeight: 20,
    textAlign: 'center',
  },
  discoveryWrap: {
    gap: 14,
  },
  savedSection: {
    gap: 10,
  },
  sectionLabel: {
    color: p.secondary,
    fontSize: 13,
    fontWeight: '700',
    paddingHorizontal: 2,
  },
  savedList: {
    gap: 14,
  },
  footerWrap: {
    width: '100%',
    gap: 10,
    paddingTop: 16,
    paddingBottom: 6,
  },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 10,
  },
}));
