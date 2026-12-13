import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { Input, PressableFeedback } from 'heroui-native';
import {
  BarChart3,
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
  KeyRound,
  Radar,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  I18nManager,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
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
import { Action, ErrorText } from '@/components/scout/DeskUI';
import { VideoCard } from '@/components/scout/VideoCard';
import { VideoPlayerModal } from '@/components/scout/VideoPlayerModal';
import {
  formatTitleFormatLabel,
  RadarInsightsPanel,
} from '@/components/scout/radar/RadarInsightsPanel';
import { SafeAreaView } from '@/components/ui/primitives/SafeAreaView';
import { getKey, useConnection } from '@/lib/scout/connection';
import {
  analyzeOpportunityVideos,
  type OpportunityCandidate,
  type OpportunityContentType,
} from '@/lib/scout/opportunity';
import {
  DAILY_YOUTUBE_QUOTA_LIMIT,
  DAILY_YOUTUBE_SEARCH_LIMIT,
  quotaUsageToday,
  useResearch,
} from '@/lib/scout/research-store';
import { ink } from '@/lib/scout/theme';
import type { ScoreBand, TitleFormat } from '@/lib/scout/vendor/openoutlier-scoring';
import {
  apiProblem,
  defaultOptions,
  invalidKey,
  searchVideos,
  type Video,
} from '@/lib/scout/youtube';

const QUICK_TOPICS = [
  'James Webb Space Telescope',
  'SpaceX Starship',
  'Black holes',
  'Mars exploration',
  'NASA Artemis',
];

const PERIOD_OPTIONS = [7, 30, 90] as const;

type BandFilter = 'all' | ScoreBand;
type LengthFilter = 'all' | OpportunityContentType;
type SortMode = 'momentum' | 'velocity' | 'engagement' | 'views' | 'newest';

const SORT_OPTIONS: Array<{ id: SortMode; label: string }> = [
  { id: 'momentum', label: 'Momentum' },
  { id: 'velocity', label: 'Views/day' },
  { id: 'engagement', label: 'Engagement' },
  { id: 'views', label: 'Views' },
  { id: 'newest', label: 'Newest' },
];

function compactCount(value: number): string {
  if (value >= 1_000_000_000) return (value / 1_000_000_000).toFixed(1) + 'B';
  if (value >= 1_000_000) return (value / 1_000_000).toFixed(1) + 'M';
  if (value >= 1_000) return (value / 1_000).toFixed(1) + 'K';
  return Math.round(value).toString();
}

function bandColor(band: OpportunityCandidate['band']): string {
  if (band === 'fire') return ink.live;
  if (band === 'hot') return ink.amber;
  return ink.accent;
}

function bandSurface(band: OpportunityCandidate['band']): { bg: string; border: string } {
  if (band === 'fire') return { bg: ink.liveSoft, border: ink.liveBorder };
  if (band === 'hot') return { bg: ink.amberSoft, border: ink.amberBorder };
  return { bg: ink.accentSoft, border: ink.accentBorder };
}

function bandLabel(band: OpportunityCandidate['band']): string {
  if (band === 'fire') return 'Breakout';
  if (band === 'hot') return 'Momentum';
  if (band === 'warm') return 'Baseline';
  return 'Unscored';
}

export default function OpportunityRadarScreen() {
  const configured = useConnection((state) => state.configured);
  const connectionStatus = useConnection((state) => state.status);
  const connectionRevision = useConnection((state) => state.revision);
  const initializeConnection = useConnection((state) => state.initialize);
  const markConnection = useConnection((state) => state.mark);
  const savedVideos = useResearch((state) => state.savedVideos);
  const toggleSavedVideo = useResearch((state) => state.toggleSavedVideo);
  const recordQuotaUsage = useResearch((state) => state.recordQuotaUsage);
  const pushSearchHistory = useResearch((state) => state.pushSearchHistory);
  const searchHistory = useResearch((state) => state.searchHistory);

  const [query, setQuery] = useState('James Webb Space Telescope');
  const [days, setDays] = useState<number>(30);
  const [scannedDays, setScannedDays] = useState<number | null>(null);
  const [videos, setVideos] = useState<Video[]>([]);
  const [searched, setSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [warning, setWarning] = useState('');
  const [playing, setPlaying] = useState<Video | null>(null);

  const [showControls, setShowControls] = useState(false);
  const [bandFilter, setBandFilter] = useState<BandFilter>('all');
  const [lengthFilter, setLengthFilter] = useState<LengthFilter>('all');
  const [formatFilter, setFormatFilter] = useState<TitleFormat | 'all'>('all');
  const [sortMode, setSortMode] = useState<SortMode>('momentum');

  const mountedRef = useRef(true);
  const sequenceRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);

  const progressPulse = useSharedValue(0.25);

  useEffect(() => {
    if (loading) {
      progressPulse.value = withRepeat(
        withSequence(
          withTiming(1, { duration: 700, easing: Easing.inOut(Easing.quad) }),
          withTiming(0.25, { duration: 700, easing: Easing.inOut(Easing.quad) }),
        ),
        -1,
        false,
      );
    } else {
      progressPulse.value = withTiming(0, { duration: 180 });
    }
  }, [loading, progressPulse]);

  const progressStyle = useAnimatedStyle(() => ({
    opacity: loading ? progressPulse.value : 0,
  }));

  useEffect(() => {
    mountedRef.current = true;
    void initializeConnection();
    return () => {
      mountedRef.current = false;
      sequenceRef.current += 1;
      controllerRef.current?.abort();
      controllerRef.current = null;
    };
  }, [initializeConnection]);

  const lastKeyRevisionRef = useRef(connectionRevision);
  useEffect(() => {
    if (lastKeyRevisionRef.current === connectionRevision) return;
    lastKeyRevisionRef.current = connectionRevision;
    // Invalidate any in-flight scan if the YouTube API key is updated or cleared.
    if (!controllerRef.current) return;
    sequenceRef.current += 1;
    controllerRef.current.abort();
    controllerRef.current = null;
    setLoading(false);
  }, [connectionRevision]);

  const analysis = useMemo(() => analyzeOpportunityVideos(videos), [videos]);
  const savedSet = useMemo(() => new Set(savedVideos.map((video) => video.id)), [savedVideos]);

  const quickTopics = useMemo(() => {
    const merged: string[] = [];
    const seen = new Set<string>();
    for (const item of [...searchHistory.slice(0, 4), ...QUICK_TOPICS]) {
      const normalized = item.trim();
      const key = normalized.toLowerCase();
      if (!normalized || seen.has(key)) continue;
      seen.add(key);
      merged.push(normalized);
    }
    return merged.slice(0, 8);
  }, [searchHistory]);

  const activeFilterCount =
    (bandFilter !== 'all' ? 1 : 0) +
    (lengthFilter !== 'all' ? 1 : 0) +
    (formatFilter !== 'all' ? 1 : 0) +
    (sortMode !== 'momentum' ? 1 : 0);

  const filteredCandidates = useMemo(() => {
    const filtered = analysis.candidates.filter((item) => {
      if (bandFilter !== 'all' && item.band !== bandFilter) return false;
      if (lengthFilter !== 'all' && item.contentType !== lengthFilter) return false;
      if (formatFilter !== 'all' && item.titleFormat !== formatFilter) return false;
      return true;
    });
    if (sortMode === 'momentum') return filtered;
    return [...filtered].sort((a, b) => {
      if (sortMode === 'velocity') {
        return (b.viewsPerDay ?? -1) - (a.viewsPerDay ?? -1);
      }
      if (sortMode === 'engagement') {
        return (b.engagementRatePct ?? -1) - (a.engagementRatePct ?? -1);
      }
      if (sortMode === 'views') {
        return (b.views ?? -1) - (a.views ?? -1);
      }
      return (Date.parse(b.video.date ?? '') || 0) - (Date.parse(a.video.date ?? '') || 0);
    });
  }, [analysis.candidates, bandFilter, formatFilter, lengthFilter, sortMode]);

  const resetFilters = useCallback(() => {
    void Haptics.selectionAsync();
    setBandFilter('all');
    setLengthFilter('all');
    setFormatFilter('all');
    setSortMode('momentum');
  }, []);

  const runSearch = useCallback(
    async (requestedQuery = query) => {
      const cleanQuery = requestedQuery.trim();
      if (!cleanQuery || loading) return;
      const currentUsage = quotaUsageToday(useResearch.getState().quota);
      if (currentUsage.searchCalls >= DAILY_YOUTUBE_SEARCH_LIMIT) {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        setError('Daily YouTube search limit reached. Try again after it resets.');
        return;
      }
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      const requestId = ++sequenceRef.current;
      const keyRevision = useConnection.getState().revision;
      setLoading(true);
      setVideos([]);
      setScannedDays(null);
      setError('');
      setWarning('');
      setSearched(true);
      try {
        const key = (await getKey()).trim();
        if (!mountedRef.current || requestId !== sequenceRef.current) return;
        if (!key) {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
          setError('Add your YouTube Data API v3 key in YouTube Search first.');
          return;
        }
        if (keyRevision !== useConnection.getState().revision) return;
        const result = await searchVideos(
          cleanQuery,
          { ...defaultOptions, order: 'date', days, count: 50 },
          key,
          undefined,
          controller.signal,
          Date.now(),
          (units, buckets) => {
            const hasBucket = Object.values(buckets).some((value) => (value ?? 0) > 0);
            if (units > 0 || hasBucket) recordQuotaUsage(units, buckets);
          },
          (kind) => {
            const usage = quotaUsageToday(useResearch.getState().quota);
            if (kind === 'search') return usage.searchCalls < DAILY_YOUTUBE_SEARCH_LIMIT;
            return usage.generalUnits < DAILY_YOUTUBE_QUOTA_LIMIT;
          },
        );
        if (
          !mountedRef.current ||
          requestId !== sequenceRef.current ||
          keyRevision !== useConnection.getState().revision
        ) {
          return;
        }
        setVideos(result.items);
        setScannedDays(days);
        setBandFilter('all');
        setLengthFilter('all');
        setFormatFilter('all');
        setWarning(result.partiallyEnriched ? (result.enrichmentWarning ?? '') : '');
        markConnection('Connected');
        pushSearchHistory(cleanQuery);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      } catch (requestError) {
        if (
          !mountedRef.current ||
          requestId !== sequenceRef.current ||
          keyRevision !== useConnection.getState().revision
        ) {
          return;
        }
        if (invalidKey(requestError)) markConnection('Invalid');
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        setError(apiProblem(requestError));
      } finally {
        if (mountedRef.current && requestId === sequenceRef.current) {
          setLoading(false);
          controllerRef.current = null;
        }
      }
    },
    [days, loading, markConnection, pushSearchHistory, query, recordQuotaUsage],
  );

  const handlePlay = useCallback((video: Video) => setPlaying(video), []);
  const handleClosePlayer = useCallback(() => setPlaying(null), []);
  const handleOpenChannelAnalyzer = useCallback(() => {
    router.push('/channel-analyzer');
  }, []);
  const handleOpenPythonScout = useCallback(() => {
    router.push('/python-scout');
  }, []);
  const handleSelectPattern = useCallback(
    (pattern: string) => {
      setQuery(pattern);
      void runSearch(pattern);
    },
    [runSearch],
  );

  const renderCandidate = useCallback(
    ({ item }: { item: OpportunityCandidate }) => {
      const color = bandColor(item.band);
      const surface = bandSurface(item.band);
      return (
        <View style={styles.candidate}>
          <View style={styles.signalRow}>
            <View style={styles.signalLeft}>
              <View
                style={[
                  styles.signalPill,
                  { backgroundColor: surface.bg, borderColor: surface.border },
                ]}
              >
                <Text numberOfLines={1} style={[styles.signalText, { color }]}>
                  {bandLabel(item.band)}
                </Text>
                {item.momentumScore !== null && (
                  <Text style={[styles.signalScore, { color }]}>
                    {item.momentumScore.toFixed(1)}
                  </Text>
                )}
              </View>
              {item.contentType === 'short' && (
                <View style={styles.shortBadge}>
                  <Text numberOfLines={1} style={styles.shortBadgeText}>
                    Short
                  </Text>
                </View>
              )}
            </View>
            <View style={styles.signalRight}>
              {item.viewsPerDay !== null && (
                <Text numberOfLines={1} style={styles.velocityText}>
                  {compactCount(item.viewsPerDay)}/day
                </Text>
              )}
              {item.relativeToMedian !== null && (
                <Text numberOfLines={1} style={styles.medianMultText}>
                  {item.relativeToMedian.toFixed(1)}× med
                </Text>
              )}
            </View>
          </View>

          <VideoCard video={item.video} saved={savedSet.has(item.video.id)} onPlay={handlePlay} onToggleSave={toggleSavedVideo} />

          <View style={styles.detailRow}>
            <Text numberOfLines={1} style={styles.detailText}>
              {item.engagementRatePct !== null
                ? `${item.engagementRatePct.toFixed(2)}% eng`
                : 'No eng data'}
            </Text>
            <Text style={styles.detailDot}>·</Text>
            <Text numberOfLines={1} style={styles.detailText}>
              {formatTitleFormatLabel(item.titleFormat)}
            </Text>
          </View>
        </View>
      );
    },
    [handlePlay, savedSet, toggleSavedVideo],
  );

  const keyReady = configured && connectionStatus !== 'Invalid';
  const hasResults = searched && videos.length > 0;
  const EngineChevron = I18nManager.isRTL ? ChevronLeft : ChevronRight;

  const header = (
    <View style={styles.header}>
      {/* Top Bar — matches YouTube Search & Space Desk rhythm */}
      <View style={styles.topBar}>
        <View style={styles.brandRow}>
          <Radar size={20} color={ink.accent} strokeWidth={1.9} />
          <Text style={styles.pageTitle}>Radar</Text>
        </View>
        <PressableFeedback
          accessibilityRole="button"
          accessibilityLabel="Configure YouTube API key in YouTube Search"
          onPress={() => router.navigate('/youtube-search')}
          style={[styles.keyPill, keyReady ? styles.keyPillReady : styles.keyPillMissing]}
        >
          <KeyRound size={12.5} color={keyReady ? ink.live : ink.amber} strokeWidth={2} />
          <Text numberOfLines={1} style={[styles.keyPillText, { color: keyReady ? ink.live : ink.amber }]}>
            {keyReady ? 'API Ready' : 'Set API Key'}
          </Text>
        </PressableFeedback>
      </View>

      {/* Glass Search Capsule + Filter + Scan */}
      <View style={styles.searchRow}>
        <View style={styles.searchBox}>
          <Search size={15} color={ink.quiet} strokeWidth={2} />
          <Input aria-label="Opportunity topic" value={query} onChangeText={setQuery} editable={!loading} placeholder="Scan a space topic..." placeholderTextColor={ink.quiet} autoCapitalize="none" autoCorrect={false} returnKeyType="search" onSubmitEditing={() => void runSearch()} style={styles.queryInput} />
          {query.length > 0 && !loading && (
            <PressableFeedback
              accessibilityRole="button"
              accessibilityLabel="Clear topic"
              onPress={() => setQuery('')}
              style={styles.clearBtn}
            >
              <X size={14} color={ink.quiet} strokeWidth={2} />
            </PressableFeedback>
          )}
        </View>

        <PressableFeedback
          accessibilityRole="button"
          accessibilityLabel="Toggle radar filters and sort"
          accessibilityState={{ expanded: showControls }}
          onPress={() => {
            void Haptics.selectionAsync();
            setShowControls((prev) => !prev);
          }}
          style={[
            styles.iconBtn,
            (showControls || activeFilterCount > 0) && styles.iconBtnActive,
          ]}
        >
          <SlidersHorizontal
            size={16}
            color={showControls || activeFilterCount > 0 ? ink.accent : ink.secondary}
            strokeWidth={1.9}
          />
          {activeFilterCount > 0 && <View style={styles.filterDot} />}
        </PressableFeedback>

        {loading ? (
          <PressableFeedback
            accessibilityRole="button"
            accessibilityLabel="Cancel topic scan"
            onPress={() => {
              controllerRef.current?.abort();
              controllerRef.current = null;
              setLoading(false);
              void Haptics.selectionAsync();
            }}
            style={[
              styles.scanBtn,
              {
                backgroundColor: ink.dangerSoft,
                borderWidth: 1,
                borderColor: ink.dangerBorder,
              },
            ]}
          >
            <X size={17} color={ink.danger} strokeWidth={2.2} />
          </PressableFeedback>
        ) : (
          <PressableFeedback
            isDisabled={!query.trim() || loading}
            accessibilityRole="button"
            accessibilityLabel="Scan topic"
            accessibilityState={{ disabled: !query.trim() || loading, busy: loading }}
            onPress={() => void runSearch()}
            style={[styles.scanBtn, (!query.trim() || loading) && styles.scanBtnDisabled]}
          >
            {loading ? (
              <ActivityIndicator size="small" color={ink.black} />
            ) : (
              <Search size={17} color={ink.black} strokeWidth={2.2} />
            )}
          </PressableFeedback>
        )}
      </View>

      {/* Slim animated progress line */}
      <View style={styles.progressTrack}>
        <Animated.View style={[styles.progressBar, progressStyle]} />
      </View>

      {/* Period Selector Row */}
      <View style={styles.periodRow}>
        {PERIOD_OPTIONS.map((value) => {
          const active = days === value;
          return (
            <PressableFeedback
              key={value}
              isDisabled={loading}
              accessibilityRole="button"
              accessibilityState={{ selected: active, disabled: loading }}
              onPress={() => {
                void Haptics.selectionAsync();
                setDays(value);
              }}
              style={[
                styles.periodChip,
                active && styles.periodChipActive,
                loading && styles.controlDisabled,
              ]}
            >
              <Text
                numberOfLines={1}
                style={[styles.periodText, active && styles.periodTextActive]}
              >
                Last {value} days
              </Text>
            </PressableFeedback>
          );
        })}
      </View>
      {videos.length > 0 && scannedDays !== null && scannedDays !== days ? (
        <Text style={{ color: ink.quiet, fontSize: 11.5 }}>
          Showing Last {scannedDays} days · tap Scan to refresh for Last {days} days.
        </Text>
      ) : null}

      {/* Quick Topics Horizontal Rail */}
      <View style={styles.quickRow}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.quickScrollContent}
        >
          {quickTopics.map((topic) => {
            const isCurrent = query.trim().toLowerCase() === topic.toLowerCase();
            return (
              <PressableFeedback
                key={topic}
                isDisabled={loading}
                accessibilityRole="button"
                accessibilityState={{ disabled: loading }}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setQuery(topic);
                  void runSearch(topic);
                }}
                style={[
                  styles.quickChip,
                  isCurrent && styles.quickChipActive,
                  loading && styles.controlDisabled,
                ]}
              >
                <Text
                  numberOfLines={1}
                  style={[styles.quickText, isCurrent && styles.quickTextActive]}
                >
                  {topic}
                </Text>
              </PressableFeedback>
            );
          })}
        </ScrollView>
      </View>

      {/* Expandable Signal Controls Drawer */}
      {showControls && (
        <Animated.View entering={FadeInDown.duration(180)} exiting={FadeOutUp.duration(140)} style={styles.controlsDrawer}>
          <View style={styles.drawerHeader}>
            <Text style={styles.drawerTitle}>Filter & sort</Text>
            {activeFilterCount > 0 && (
              <PressableFeedback accessibilityRole="button" onPress={resetFilters}>
                <Text style={styles.resetText}>Reset</Text>
              </PressableFeedback>
            )}
          </View>

          <View style={styles.controlGroup}>
            <Text style={styles.controlLabel}>Momentum band</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
              {(
                [
                  { id: 'all', label: 'All', count: analysis.analyzedVideos },
                  { id: 'fire', label: 'Breakout', count: analysis.bandCounts.fire },
                  { id: 'hot', label: 'Momentum', count: analysis.bandCounts.hot },
                  { id: 'warm', label: 'Baseline', count: analysis.bandCounts.warm },
                ] as const
              ).map((opt) => {
                const active = bandFilter === opt.id;
                return (
                  <PressableFeedback
                    key={opt.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setBandFilter(opt.id);
                    }}
                    style={[styles.filterChip, active && styles.filterChipActive]}
                  >
                    <Text numberOfLines={1} style={[styles.filterChipText, active && styles.filterChipTextActive]}>
                      {opt.label}
                      {hasResults ? ` · ${opt.count}` : ''}
                    </Text>
                  </PressableFeedback>
                );
              })}
            </ScrollView>
          </View>

          <View style={styles.controlGroup}>
            <Text style={styles.controlLabel}>Duration</Text>
            <View style={styles.chipRow}>
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'long', label: 'Long-form' },
                  { id: 'short', label: 'Shorts ≤3m' },
                ] as const
              ).map((opt) => {
                const active = lengthFilter === opt.id;
                return (
                  <PressableFeedback
                    key={opt.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setLengthFilter(opt.id);
                    }}
                    style={[styles.filterChip, active && styles.filterChipActive]}
                  >
                    <Text numberOfLines={1} style={[styles.filterChipText, active && styles.filterChipTextActive]}>
                      {opt.label}
                    </Text>
                  </PressableFeedback>
                );
              })}
            </View>
          </View>

          <View style={styles.controlGroup}>
            <Text style={styles.controlLabel}>Sort by</Text>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
              {SORT_OPTIONS.map((opt) => {
                const active = sortMode === opt.id;
                return (
                  <PressableFeedback
                    key={opt.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => {
                      void Haptics.selectionAsync();
                      setSortMode(opt.id);
                    }}
                    style={[styles.filterChip, active && styles.filterChipActive]}
                  >
                    <Text numberOfLines={1} style={[styles.filterChipText, active && styles.filterChipTextActive]}>
                      {opt.label}
                    </Text>
                  </PressableFeedback>
                );
              })}
            </ScrollView>
          </View>
        </Animated.View>
      )}

      {/* Companion Engines Dock (TubeScope + Android Python Scout) */}
      <View style={styles.engineDock}>
        <PressableFeedback
          accessibilityRole="button"
          accessibilityLabel="Open full YouTube channel analysis"
          onPress={handleOpenChannelAnalyzer}
          style={[styles.engineTile, styles.engineTileChannel]}
        >
          <View style={styles.engineTop}>
            <BarChart3 size={15} color={ink.accent} strokeWidth={1.9} />
            <EngineChevron size={14} color={ink.accent} strokeWidth={2} />
          </View>
          <Text numberOfLines={1} style={styles.engineTitle}>
            Channel Analyzer
          </Text>
          <Text numberOfLines={1} style={styles.engineMeta}>
            Up to 200 uploads
          </Text>
        </PressableFeedback>

        {Platform.OS === 'android' && (
          <PressableFeedback
            accessibilityRole="button"
            accessibilityLabel="Run the embedded Python YouTube research engine"
            onPress={handleOpenPythonScout}
            style={[styles.engineTile, styles.engineTilePython]}
          >
            <View style={styles.engineTop}>
              <FileSpreadsheet size={15} color={ink.live} strokeWidth={1.9} />
              <EngineChevron size={14} color={ink.live} strokeWidth={2} />
            </View>
            <Text numberOfLines={1} style={[styles.engineTitle, styles.engineTitlePython]}>
              Python Scout
            </Text>
            <Text numberOfLines={1} style={styles.engineMeta}>
              Excel .xlsx report
            </Text>
          </PressableFeedback>
        )}
      </View>

      {!!error && (
        <View style={styles.errorBlock}>
          <ErrorText>{error}</ErrorText>
          {!keyReady && (
            <Action
              title="Open YouTube Search settings"
              onPress={() => router.navigate('/youtube-search')}
            />
          )}
        </View>
      )}

      {!!warning && <Text style={styles.warning}>{warning}</Text>}

      {/* Topic Intelligence Card (OpenOutlier + sample analytics) */}
      {hasResults && (
        <RadarInsightsPanel
          analysis={analysis}
          activeFormat={formatFilter}
          onSelectFormat={setFormatFilter}
          onSelectPattern={handleSelectPattern}
          onOpenChannelAnalyzer={handleOpenChannelAnalyzer}
        />
      )}

      {/* Active filter summary strip */}
      {hasResults && activeFilterCount > 0 && (
        <View style={styles.activeStrip}>
          <Text numberOfLines={1} style={styles.activeStripText}>
            Showing {filteredCandidates.length} of {analysis.analyzedVideos}
            {formatFilter !== 'all' ? ` · ${formatTitleFormatLabel(formatFilter)}` : ''}
          </Text>
          <PressableFeedback accessibilityRole="button" onPress={resetFilters}>
            <Text style={styles.resetText}>Clear</Text>
          </PressableFeedback>
        </View>
      )}
    </View>
  );

  return (
    <View style={styles.screen}>
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
        <FlatList
          data={filteredCandidates}
          keyExtractor={(item) => item.video.id}
          renderItem={renderCandidate}
          ListHeaderComponent={header}
          ListEmptyComponent={
            loading ? (
              <View style={styles.emptyCard}>
                <ActivityIndicator color={ink.accent} />
                <Text style={styles.emptyTitle}>Scanning topic signals</Text>
              </View>
            ) : searched && videos.length > 0 && filteredCandidates.length === 0 ? (
              <View style={styles.emptyCard}>
                <SlidersHorizontal size={24} color={ink.quiet} strokeWidth={1.7} />
                <Text style={styles.emptyTitle}>No videos match these filters</Text>
                <Action title="Reset filters" onPress={resetFilters} />
              </View>
            ) : searched ? (
              <View style={styles.emptyCard}>
                <Radar size={24} color={ink.quiet} strokeWidth={1.7} />
                <Text style={styles.emptyTitle}>No recent videos found for this topic</Text>
              </View>
            ) : (
              <View style={styles.emptyCard}>
                <Radar size={26} color={ink.accent} strokeWidth={1.7} />
                <Text style={styles.emptyTitle}>Outlier & momentum radar</Text>
                <Text style={styles.emptyBody}>
                  Scan a space topic to rank breakout videos, recurring title hooks, and active
                  creators.
                </Text>
                {!keyReady && (
                  <Action
                    title="Set YouTube API Key"
                    primary
                    onPress={() => router.navigate('/youtube-search')}
                  />
                )}
              </View>
            )
          }
          ListFooterComponent={
            filteredCandidates.length > 0 ? (
              <Text style={styles.footerNote}>
                Missing or hidden metrics are never estimated. Save videos to your Library.
              </Text>
            ) : undefined
          }
          contentContainerStyle={styles.listContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        />
        <VideoPlayerModal
          video={playing}
          queue={videos.length > 0 ? videos : savedVideos}
          onSelect={setPlaying}
          onClose={handleClosePlayer}
          saved={playing ? savedSet.has(playing.id) : false}
          onToggleSave={toggleSavedVideo}
        />
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: 'transparent' },
  safeArea: { flex: 1 },
  listContent: { paddingHorizontal: 14, paddingTop: 10, paddingBottom: 112 },
  header: { gap: 11, marginBottom: 12 },

  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  pageTitle: {
    color: ink.text,
    fontSize: 23,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  keyPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  keyPillReady: {
    backgroundColor: ink.liveSoft,
    borderColor: ink.liveBorder,
  },
  keyPillMissing: {
    backgroundColor: ink.amberSoft,
    borderColor: ink.amberBorder,
  },
  keyPillText: {
    fontSize: 11.5,
    fontWeight: '700',
  },

  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  searchBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: ink.line,
    backgroundColor: ink.glass,
  },
  queryInput: {
    flex: 1,
    minWidth: 0,
    borderWidth: 0,
    backgroundColor: 'transparent',
    paddingHorizontal: 0,
    color: ink.text,
    fontSize: 14,
  },
  clearBtn: {
    padding: 4,
  },
  iconBtn: {
    width: 44,
    height: 44,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: ink.line,
    backgroundColor: ink.glass,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBtnActive: {
    borderColor: ink.accentBorder,
    backgroundColor: ink.accentSoft,
  },
  filterDot: {
    position: 'absolute',
    top: 9,
    right: 9,
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: ink.accent,
  },
  scanBtn: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: ink.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scanBtnDisabled: {
    opacity: 0.45,
  },

  progressTrack: {
    height: 2,
    borderRadius: 1,
    overflow: 'hidden',
    backgroundColor: 'transparent',
    marginTop: -6,
  },
  progressBar: {
    height: 2,
    width: '100%',
    backgroundColor: ink.accent,
  },

  periodRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  periodChip: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: ink.line,
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: ink.glass,
  },
  periodChipActive: {
    borderColor: ink.accentBorder,
    backgroundColor: ink.accentSoft,
  },
  periodText: {
    color: ink.quiet,
    fontSize: 12,
    fontWeight: '600',
  },
  periodTextActive: {
    color: ink.accent,
    fontWeight: '700',
  },
  controlDisabled: {
    opacity: 0.45,
  },

  quickRow: {
    marginHorizontal: -14,
  },
  quickScrollContent: {
    paddingHorizontal: 14,
    gap: 7,
  },
  quickChip: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: ink.line,
    backgroundColor: ink.glass,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  quickChipActive: {
    borderColor: ink.accentBorder,
    backgroundColor: ink.accentSoft,
  },
  quickText: {
    color: ink.secondary,
    fontSize: 12,
    fontWeight: '600',
  },
  quickTextActive: {
    color: ink.accent,
    fontWeight: '700',
  },

  controlsDrawer: {
    borderRadius: 18,
    borderWidth: 1,
    borderColor: ink.line,
    borderTopColor: ink.specular,
    backgroundColor: ink.panel,
    padding: 13,
    gap: 11,
  },
  drawerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  drawerTitle: {
    color: ink.text,
    fontSize: 13,
    fontWeight: '700',
  },
  resetText: {
    color: ink.accent,
    fontSize: 12,
    fontWeight: '700',
  },
  controlGroup: {
    gap: 6,
  },
  controlLabel: {
    color: ink.quiet,
    fontSize: 11,
    fontWeight: '700',
  },
  chipRow: {
    flexDirection: 'row',
    gap: 6,
  },
  filterChip: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: ink.line,
    backgroundColor: ink.surfaceSoft,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  filterChipActive: {
    borderColor: ink.accentBorder,
    backgroundColor: ink.accentSoft,
  },
  filterChipText: {
    color: ink.secondary,
    fontSize: 11.5,
    fontWeight: '600',
  },
  filterChipTextActive: {
    color: ink.accent,
    fontWeight: '700',
  },

  engineDock: {
    flexDirection: 'row',
    gap: 9,
  },
  engineTile: {
    flex: 1,
    borderRadius: 16,
    borderWidth: 1,
    paddingHorizontal: 13,
    paddingVertical: 11,
    gap: 4,
  },
  engineTileChannel: {
    borderColor: ink.accentBorder,
    backgroundColor: 'rgba(99, 235, 255, 0.065)',
  },
  engineTilePython: {
    borderColor: ink.liveBorder,
    backgroundColor: 'rgba(59, 227, 164, 0.065)',
  },
  engineTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 2,
  },
  engineTitle: {
    color: ink.text,
    fontSize: 13,
    fontWeight: '700',
  },
  engineTitlePython: {
    color: ink.text,
  },
  engineMeta: {
    color: ink.quiet,
    fontSize: 11,
    fontWeight: '600',
  },

  errorBlock: {
    gap: 8,
  },
  warning: {
    color: ink.amber,
    fontSize: 12,
    lineHeight: 17,
  },

  activeStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
  },
  activeStripText: {
    color: ink.quiet,
    fontSize: 12,
    fontWeight: '600',
  },

  candidate: {
    gap: 6,
    marginBottom: 16,
  },
  signalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 2,
  },
  signalLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 1,
  },
  signalPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  signalText: {
    fontSize: 11,
    fontWeight: '800',
  },
  signalScore: {
    fontSize: 11.5,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  shortBadge: {
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: ink.nebulaBorder,
    backgroundColor: ink.nebulaSoft,
  },
  shortBadgeText: {
    color: ink.nebula,
    fontSize: 11,
    fontWeight: '700',
  },
  signalRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  velocityText: {
    color: ink.secondary,
    fontSize: 11.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  medianMultText: {
    color: ink.quiet,
    fontSize: 11.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  detailRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 4,
  },
  detailText: {
    color: ink.quiet,
    fontSize: 11.5,
    fontWeight: '600',
  },
  detailDot: {
    color: ink.quiet,
    fontSize: 11.5,
  },

  emptyCard: {
    borderRadius: 20,
    borderWidth: 1,
    borderColor: ink.line,
    borderTopColor: ink.specular,
    backgroundColor: ink.panel,
    paddingHorizontal: 22,
    paddingVertical: 30,
    alignItems: 'center',
    gap: 10,
    marginTop: 4,
  },
  emptyTitle: {
    color: ink.text,
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
  },
  emptyBody: {
    color: ink.quiet,
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
  footerNote: {
    color: ink.quiet,
    fontSize: 11.5,
    lineHeight: 17,
    textAlign: 'center',
    paddingVertical: 8,
  },
});
