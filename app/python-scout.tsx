import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image } from 'expo-image';
import { useFocusEffect, useRouter } from 'expo-router';
import {
  ArrowLeft,
  ArrowRight,
  ExternalLink,
  FileSpreadsheet,
  RotateCcw,
  Search,
  Share2,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  X,
} from 'lucide-react-native';
import { Input, PressableFeedback } from 'heroui-native';
import {
  ActivityIndicator,
  FlatList,
  I18nManager,
  KeyboardAvoidingView,
  Platform,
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
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { CosmicBackdrop } from '@/components/scout/CosmicBackdrop';
import {
  Action,
  ApiKeyStatusPill,
  Choices,
  displayFaText,
  ErrorBanner,
  hasPersianScript,
  ui,
} from '@/components/scout/DeskUI';
import { VideoCard } from '@/components/scout/VideoCard';
import { VideoPlayerModal } from '@/components/scout/VideoPlayerModal';
import { goBackOrReplace } from '@/lib/navigation';
import { getKey, useConnection } from '@/lib/scout/connection';
import {
  isPythonScoutInvalidKey,
  openAndroidPythonWorkbook,
  runAndroidPythonScout,
  shareAndroidPythonWorkbook,
  type AndroidPythonScoutResponse,
} from '@/lib/scout/python-scout';
import {
  currentQuotaDay,
  releaseQuotaReservation,
  tryReserveQuota,
  useResearch,
} from '@/lib/scout/research-store';
import { faFont, ink } from '@/lib/scout/theme';
import type { Video } from '@/lib/scout/youtube';

type SinceOption = 'any' | 'hour' | 'today' | 'week' | 'month' | 'year';
type LengthOption = 'any' | 'short' | 'medium' | 'long';
type SortOption = 'breakout' | 'momentum' | 'views' | 'engagement' | 'likes' | 'recent';

const DEFAULT_SINCE: SinceOption = 'week';
const DEFAULT_LENGTH: LengthOption = 'any';
const DEFAULT_SORT: SortOption = 'breakout';
const DEFAULT_MAX_RESULTS = 50;

const SINCE_CHOICES: Array<{ label: string; value: SinceOption }> = [
  { label: 'Any time', value: 'any' },
  { label: '1h', value: 'hour' },
  { label: '24h', value: 'today' },
  { label: '7 days', value: 'week' },
  { label: '30 days', value: 'month' },
  { label: '1 year', value: 'year' },
];

const LENGTH_CHOICES: Array<{ label: string; value: LengthOption }> = [
  { label: 'Any', value: 'any' },
  { label: 'Short (<4m)', value: 'short' },
  { label: 'Medium (4–20m)', value: 'medium' },
  { label: 'Long (>20m)', value: 'long' },
];

const SORT_CHOICES: Array<{ label: string; value: SortOption }> = [
  { label: 'Breakout', value: 'breakout' },
  { label: 'Momentum', value: 'momentum' },
  { label: 'Views', value: 'views' },
  { label: 'Engagement', value: 'engagement' },
  { label: 'Likes', value: 'likes' },
  { label: 'Recent', value: 'recent' },
];

const COUNT_CHOICES: Array<{ label: string; value: number }> = [
  { label: '15', value: 15 },
  { label: '25', value: 25 },
  { label: '50', value: 50 },
];

function stringField(row: Record<string, unknown>, key: string): string {
  const value = row[key];
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

function numberField(row: Record<string, unknown>, key: string): number | null {
  const value = row[key];
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function compactCount(value: number): string {
  if (!Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)}B`;
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return String(Math.round(value));
}

function formatPythonDuration(seconds: number | null): string | undefined {
  if (seconds === null || !Number.isFinite(seconds) || seconds <= 0) return undefined;
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function pythonRowToVideo(row: Record<string, unknown>): Video | null {
  const id = stringField(row, 'Video ID').trim();
  if (!id) return null;
  const stats: Array<{ label: string; count: string }> = [];
  const views = numberField(row, 'Views');
  const likes = numberField(row, 'Likes');
  const comments = numberField(row, 'Comments');
  if (views !== null) stats.push({ label: 'views', count: String(Math.round(views)) });
  if (likes !== null) stats.push({ label: 'likes', count: String(Math.round(likes)) });
  if (comments !== null) stats.push({ label: 'comments', count: String(Math.round(comments)) });
  const duration = formatPythonDuration(numberField(row, 'Duration s'));
  return {
    id,
    title: stringField(row, 'Title') || id,
    description: stringField(row, 'Description'),
    channel: stringField(row, 'Creator') || stringField(row, 'Channel'),
    date: stringField(row, 'Published') || stringField(row, 'Published (UTC)'),
    ...(duration ? { duration } : {}),
    image: stringField(row, 'Thumbnail') || stringField(row, 'Thumbnail URL') || undefined,
    stats,
  };
}

export default function PythonScoutScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const configured = useConnection((s) => s.configured);
  const connectionStatus = useConnection((s) => s.status);
  const initializeConnection = useConnection((s) => s.initialize);
  const markConnection = useConnection((s) => s.mark);
  const savedVideos = useResearch((s) => s.savedVideos);
  const toggleSavedVideo = useResearch((s) => s.toggleSavedVideo);
  const recordQuotaUsage = useResearch((s) => s.recordQuotaUsage);
  const lastPythonScout = useResearch((s) => s.lastPythonScout);
  const setLastPythonScout = useResearch((s) => s.setLastPythonScout);

  const [topic, setTopic] = useState(() => lastPythonScout?.topic ?? '');
  const [since, setSince] = useState<SinceOption>(() => lastPythonScout?.since ?? DEFAULT_SINCE);
  const [length, setLength] = useState<LengthOption>(
    () => lastPythonScout?.length ?? DEFAULT_LENGTH,
  );
  const [sort, setSort] = useState<SortOption>(() => lastPythonScout?.sort ?? DEFAULT_SORT);
  const [maxResults, setMaxResults] = useState<number>(
    () => lastPythonScout?.maxResults ?? DEFAULT_MAX_RESULTS,
  );
  const [showFilters, setShowFilters] = useState(false);
  const [loading, setLoading] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [opening, setOpening] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<AndroidPythonScoutResponse | null>(
    () => lastPythonScout?.response ?? null,
  );
  const [playingVideo, setPlayingVideo] = useState<Video | null>(null);
  const [hydratedFrom, setHydratedFrom] = useState<number | null>(
    () => lastPythonScout?.savedAt ?? null,
  );
  const [userEdited, setUserEdited] = useState(false);
  const [lastRunFailed, setLastRunFailed] = useState(false);

  const mountedRef = useRef(true);
  const scanTokenRef = useRef(0);
  const runningRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const savedSet = useMemo(() => new Set(savedVideos.map((video) => video.id)), [savedVideos]);
  const isAndroid = Platform.OS === 'android';

  useEffect(() => {
    if (userEdited || hydratedFrom !== null || !lastPythonScout) return undefined;
    const frame = requestAnimationFrame(() => {
      if (!mountedRef.current) return;
      setHydratedFrom(lastPythonScout.savedAt);
      setTopic(lastPythonScout.topic);
      setSince(lastPythonScout.since);
      setLength(lastPythonScout.length);
      setSort(lastPythonScout.sort);
      setMaxResults(lastPythonScout.maxResults);
      setResult(lastPythonScout.response);
      setLastRunFailed(false);
    });
    return () => cancelAnimationFrame(frame);
  }, [userEdited, hydratedFrom, lastPythonScout]);

  // Only count active filtering criteria (exclude sort ranking and maxResults count).
  const activeFilterCount = (since !== DEFAULT_SINCE ? 1 : 0) + (length !== DEFAULT_LENGTH ? 1 : 0);

  const handleResetFilters = useCallback(() => {
    setUserEdited(true);
    setSince(DEFAULT_SINCE);
    setLength(DEFAULT_LENGTH);
    setSort(DEFAULT_SORT);
    setMaxResults(DEFAULT_MAX_RESULTS);
  }, []);

  const connectionRevision = useConnection((state) => state.revision);
  const activeKeyRevisionRef = useRef<number | null>(null);

  useEffect(() => {
    if (
      activeKeyRevisionRef.current !== null &&
      activeKeyRevisionRef.current !== connectionRevision &&
      abortRef.current
    ) {
      scanTokenRef.current += 1;
      setCancelling(true);
      abortRef.current.abort();
      setError('The YouTube API key changed during this scan. Run the scan again.');
    }
  }, [connectionRevision]);

  useEffect(() => {
    mountedRef.current = true;
    void initializeConnection();
    return () => {
      mountedRef.current = false;
      scanTokenRef.current += 1;
      activeKeyRevisionRef.current = null;
      abortRef.current?.abort();
      abortRef.current = null;
    };
  }, [initializeConnection]);

  useFocusEffect(
    useCallback(() => {
      void initializeConnection();
    }, [initializeConnection]),
  );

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

  const handleCancel = useCallback(() => {
    if (!loading || cancelling) return;
    scanTokenRef.current += 1;
    setCancelling(true);
    abortRef.current?.abort();
  }, [cancelling, loading]);

  const handleRun = useCallback(
    async (overrideTopic?: string) => {
      if (runningRef.current || loading || cancelling) return;
      const target = (overrideTopic ?? topic).trim();
      if (!target) {
        setError('Enter a topic to scan with Python Scout.');
        return;
      }

      if (!isAndroid) {
        setError('Python Scout runs on Android devices only.');
        return;
      }

      runningRef.current = true;
      const keyRevision = useConnection.getState().revision;
      let key = '';
      try {
        key = (await getKey()).trim();
      } catch (err) {
        runningRef.current = false;
        if (!mountedRef.current) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Could not read the saved YouTube API key from secure storage.',
        );
        return;
      }
      if (!mountedRef.current || useConnection.getState().revision !== keyRevision) {
        runningRef.current = false;
        return;
      }
      if (!key) {
        runningRef.current = false;
        markConnection('Not configured');
        setError('Add a YouTube Data API v3 key in YouTube Search first.');
        return;
      }

      const quotaDay = currentQuotaDay();
      if (!tryReserveQuota('search')) {
        runningRef.current = false;
        setError('Today’s YouTube search budget is reached. Wait for the Pacific midnight reset.');
        return;
      }
      // Python Scout can invoke videos.list, channels.list, and videoCategories.list (up to 3 general units).
      const reservedGeneralUnits = 3;
      if (!tryReserveQuota('details', reservedGeneralUnits)) {
        releaseQuotaReservation('search', 1, quotaDay);
        runningRef.current = false;
        setError(
          'Today’s YouTube API unit budget is reached. Wait for the Pacific midnight reset.',
        );
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      activeKeyRevisionRef.current = keyRevision;
      const token = scanTokenRef.current + 1;
      scanTokenRef.current = token;
      setLoading(true);
      setCancelling(false);
      setError('');

      try {
        const response = await runAndroidPythonScout(target, key, {
          maxResults,
          since,
          length,
          sort,
          signal: controller.signal,
        });
        // Native Python scans may have spent API quota before cancellation, so always record real quota spent.
        if (response.quota.searchCalls > 0 || response.quota.generalUnits > 0) {
          recordQuotaUsage(response.quota.generalUnits, {
            searchRequests: response.quota.searchCalls,
            detailRequests: response.quota.generalUnits,
          });
        }
        if (!mountedRef.current || scanTokenRef.current !== token || controller.signal.aborted) {
          return;
        }
        if (useConnection.getState().revision !== keyRevision) {
          setLastRunFailed(true);
          setError('The YouTube API key changed during this scan. Run the scan again.');
          return;
        }
        if (!response.ok) {
          setLastRunFailed(true);
          if (isPythonScoutInvalidKey(response)) markConnection('Invalid');
          setError(response.error ?? 'Python Scout could not complete this scan.');
        } else {
          const savedAt = Date.now();
          markConnection('Connected');
          setLastRunFailed(false);
          setResult(response);
          setHydratedFrom(savedAt);
          setLastPythonScout({
            topic: target,
            since,
            length,
            sort,
            maxResults,
            response,
            savedAt,
          });
        }
      } catch (err) {
        if (!mountedRef.current || scanTokenRef.current !== token || controller.signal.aborted) {
          return;
        }
        setLastRunFailed(true);
        setError(err instanceof Error ? err.message : 'Python Scout could not complete this scan.');
      } finally {
        releaseQuotaReservation('search', 1, quotaDay);
        releaseQuotaReservation('details', reservedGeneralUnits, quotaDay);
        runningRef.current = false;
        if (
          mountedRef.current &&
          (scanTokenRef.current === token || abortRef.current === controller)
        ) {
          setLoading(false);
          setCancelling(false);
          if (abortRef.current === controller) {
            abortRef.current = null;
            activeKeyRevisionRef.current = null;
          }
        }
      }
    },
    [
      cancelling,
      isAndroid,
      length,
      loading,
      markConnection,
      maxResults,
      recordQuotaUsage,
      setLastPythonScout,
      since,
      sort,
      topic,
    ],
  );

  const handleOpenWorkbook = useCallback(async () => {
    const fileName = result?.workbookFileName;
    if (!fileName || opening || sharing) return;
    setOpening(true);
    setError('');
    try {
      await openAndroidPythonWorkbook(fileName);
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : 'Could not open the Excel workbook.');
    } finally {
      if (mountedRef.current) setOpening(false);
    }
  }, [opening, result?.workbookFileName, sharing]);

  const handleShareWorkbook = useCallback(async () => {
    const fileName = result?.workbookFileName;
    if (!fileName || sharing || opening) return;
    setSharing(true);
    setError('');
    try {
      await shareAndroidPythonWorkbook(fileName);
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : 'Could not share the Excel workbook.');
    } finally {
      if (mountedRef.current) setSharing(false);
    }
  }, [opening, result?.workbookFileName, sharing]);

  const videos = useMemo(() => {
    if (!result) return [];
    const list: Array<{
      video: Video;
      breakout: number | null;
      viewsPerDay: number | null;
      engagementPct: number | null;
      format: string;
    }> = [];
    for (const row of result.rows) {
      const video = pythonRowToVideo(row);
      if (!video) continue;
      list.push({
        video,
        breakout: numberField(row, 'Views/Sub') ?? numberField(row, 'Breakout'),
        viewsPerDay: numberField(row, 'Views/day'),
        engagementPct: numberField(row, 'Engagement %'),
        format: stringField(row, 'Format'),
      });
    }
    return list;
  }, [result]);

  const videoQueue = useMemo(() => videos.map((item) => item.video), [videos]);

  useEffect(() => {
    const urls = videos
      .slice(0, 6)
      .map((item) => item.video.image)
      .filter((uri): uri is string => Boolean(uri));
    if (urls.length > 0) {
      void Image.prefetch(urls, 'memory-disk').catch(() => undefined);
    }
  }, [videos]);

  const handlePlay = useCallback((video: Video) => setPlayingVideo(video), []);

  const renderVideoItem = useCallback(
    ({
      item,
    }: {
      item: {
        video: Video;
        breakout: number | null;
        viewsPerDay: number | null;
        engagementPct: number | null;
        format: string;
      };
    }) => (
      <View style={styles.resultItem}>
        <View style={styles.resultTop}>
          {item.breakout !== null && (
            <View style={styles.breakoutPill}>
              <Sparkles size={11.5} color={ink.live} strokeWidth={2} />
              <Text style={styles.breakoutText}>Breakout {item.breakout.toFixed(1)}×</Text>
            </View>
          )}
          {item.viewsPerDay !== null && (
            <View style={styles.metricPill}>
              <Text numberOfLines={1} style={styles.metricPillText}>
                {compactCount(item.viewsPerDay)}/day
              </Text>
            </View>
          )}
          {item.engagementPct !== null && (
            <View style={styles.metricPill}>
              <Text numberOfLines={1} style={styles.metricPillText}>
                {item.engagementPct.toFixed(1)}% eng
              </Text>
            </View>
          )}
          {!!item.format && (
            <View style={styles.formatPill}>
              <Text numberOfLines={1} style={styles.formatText}>
                {item.format}
              </Text>
            </View>
          )}
        </View>
        <VideoCard
          video={item.video}
          saved={savedSet.has(item.video.id)}
          onPlay={handlePlay}
          onToggleSave={toggleSavedVideo}
        />
      </View>
    ),
    [handlePlay, savedSet, toggleSavedVideo],
  );

  const BackIcon = I18nManager.isRTL ? ArrowRight : ArrowLeft;
  const keyReady = configured && connectionStatus !== 'Invalid';

  const listHeader = (
    <View style={styles.headerStack}>
      {/* Top Bar */}
      <View style={styles.topBar}>
        <PressableFeedback
          accessibilityRole="button"
          accessibilityLabel="Back to Opportunity Radar"
          onPress={() => goBackOrReplace('/opportunity-radar')}
          style={styles.backPill}
        >
          <BackIcon size={15} color={ink.text} strokeWidth={2} />
          <Text numberOfLines={1} style={styles.backPillText}>
            Radar
          </Text>
        </PressableFeedback>

        <ApiKeyStatusPill
          configured={configured}
          status={connectionStatus}
          accessibilityLabel="Configure YouTube API key in YouTube Search"
          onPress={() =>
            router.navigate({ pathname: '/youtube-search', params: { setupKey: '1' } })
          }
        />
      </View>

      {/* Screen Title */}
      <View style={styles.titleRow}>
        <FileSpreadsheet size={21} color={ink.live} strokeWidth={1.9} />
        <Text accessibilityRole="header" style={styles.pageTitle}>
          Python Scout
        </Text>
      </View>

      {/* Android-only Notice on Web/iOS */}
      {!isAndroid && (
        <View style={styles.platformBanner}>
          <Smartphone size={16} color={ink.amber} strokeWidth={1.9} />
          <Text style={styles.platformBannerText}>
            Embedded Excel report generation runs inside the Android APK.
          </Text>
        </View>
      )}

      {/* Search Capsule + Filters + Scan */}
      <View style={styles.searchRow}>
        <View style={styles.searchBox}>
          <Search size={15} color={ink.quiet} strokeWidth={2} />
          <Input
            aria-label="YouTube research topic"
            value={topic}
            onChangeText={(text) => {
              setUserEdited(true);
              setTopic(text);
            }}
            editable={!loading}
            placeholder="Scan a research topic..."
            placeholderTextColor={ink.quiet}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            onSubmitEditing={() => void handleRun()}
            style={styles.queryInput}
          />
          {topic.length > 0 && !loading && (
            <PressableFeedback
              accessibilityRole="button"
              accessibilityLabel="Clear topic"
              onPress={() => {
                setUserEdited(true);
                setTopic('');
              }}
              hitSlop={10}
              style={styles.clearBtn}
            >
              <X size={14} color={ink.quiet} strokeWidth={2} />
            </PressableFeedback>
          )}
        </View>

        <View style={styles.filterBtnWrap}>
          <PressableFeedback
            accessibilityRole="button"
            accessibilityLabel="Toggle Python Scout filters"
            accessibilityState={{ expanded: showFilters }}
            onPress={() => {
              setShowFilters((prev) => !prev);
            }}
            style={[
              styles.filterBtn,
              (showFilters || activeFilterCount > 0) && styles.filterBtnActive,
            ]}
          >
            <SlidersHorizontal
              size={16}
              color={showFilters || activeFilterCount > 0 ? ink.live : ink.secondary}
              strokeWidth={1.9}
            />
          </PressableFeedback>
          {activeFilterCount > 0 && (
            <View pointerEvents="none" style={styles.filterBadge}>
              <Text style={styles.filterBadgeText}>{activeFilterCount}</Text>
            </View>
          )}
        </View>

        {loading ? (
          <PressableFeedback
            isDisabled={cancelling}
            accessibilityRole="button"
            accessibilityLabel={
              cancelling ? 'Cancelling Python Scout scan' : 'Cancel Python Scout scan'
            }
            accessibilityState={{ disabled: cancelling, busy: cancelling }}
            onPress={handleCancel}
            style={[
              styles.scanBtn,
              {
                backgroundColor: ink.dangerSoft,
                borderWidth: 1,
                borderColor: ink.dangerBorder,
                opacity: cancelling ? 0.6 : 1,
              },
            ]}
          >
            {cancelling ? (
              <ActivityIndicator size="small" color={ink.danger} />
            ) : (
              <X size={17} color={ink.danger} strokeWidth={2.2} />
            )}
          </PressableFeedback>
        ) : (
          <PressableFeedback
            isDisabled={!topic.trim() || !isAndroid}
            accessibilityRole="button"
            accessibilityLabel="Run Python Scout"
            accessibilityState={{ disabled: !topic.trim() || !isAndroid, busy: false }}
            onPress={() => void handleRun()}
            style={[styles.scanBtn, (!topic.trim() || !isAndroid) && styles.scanBtnDisabled]}
          >
            <Search size={17} color={ink.black} strokeWidth={2.2} />
          </PressableFeedback>
        )}
      </View>

      {/* Slim animated progress line */}
      <View style={styles.progressTrack}>
        <Animated.View style={[styles.progressBar, progressStyle]} />
      </View>

      {/* Compact active settings summary when filter panel is collapsed */}
      {!showFilters && (
        <Text numberOfLines={1} style={styles.filterSummaryText}>
          {SINCE_CHOICES.find((c) => c.value === since)?.label ?? since} ·{' '}
          {LENGTH_CHOICES.find((c) => c.value === length)?.label ?? length} ·{' '}
          {SORT_CHOICES.find((c) => c.value === sort)?.label ?? sort} · {maxResults} max
        </Text>
      )}

      {/* Collapsible Filter Panel (inspired by YouTube Search) */}
      {showFilters && (
        <Animated.View
          entering={FadeInDown.duration(170)}
          exiting={FadeOutUp.duration(130)}
          style={[styles.controlsCard, loading && styles.controlDisabled]}
          pointerEvents={loading ? 'none' : 'auto'}
        >
          <View style={styles.drawerHeader}>
            <Text style={styles.drawerTitle}>Scan filters</Text>
            {activeFilterCount > 0 && (
              <PressableFeedback
                accessibilityRole="button"
                onPress={handleResetFilters}
                hitSlop={10}
                style={styles.resetBtn}
              >
                <RotateCcw size={12} color={ink.live} strokeWidth={2} />
                <Text style={styles.resetText}>Reset</Text>
              </PressableFeedback>
            )}
          </View>

          <Choices
            label="Published"
            choices={SINCE_CHOICES}
            value={since}
            onChange={(val) => {
              setUserEdited(true);
              setSince(val);
            }}
            scrollable
          />
          <Choices
            label="Length"
            choices={LENGTH_CHOICES}
            value={length}
            onChange={(val) => {
              setUserEdited(true);
              setLength(val);
            }}
            scrollable
          />
          <Choices
            label="Ranking"
            choices={SORT_CHOICES}
            value={sort}
            onChange={(val) => {
              setUserEdited(true);
              setSort(val);
            }}
            scrollable
          />
          <Choices
            label="Results"
            choices={COUNT_CHOICES}
            value={maxResults}
            onChange={(val) => {
              setUserEdited(true);
              setMaxResults(val);
            }}
            scrollable
          />
        </Animated.View>
      )}

      {loading && (
        <View style={styles.warningCard}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <ActivityIndicator size="small" color={ink.live} />
            <Text style={[styles.warningText, { color: ink.text, flex: 1 }]}>
              Running Python Scout and building the Excel workbook...
            </Text>
          </View>
        </View>
      )}

      {!!error && (
        <ErrorBanner
          actionLabel={
            !keyReady ? 'Open API Key Settings' : topic.trim() && isAndroid ? 'Retry' : undefined
          }
          onAction={
            !keyReady
              ? () => router.navigate({ pathname: '/youtube-search', params: { setupKey: '1' } })
              : topic.trim() && isAndroid
                ? () => void handleRun()
                : undefined
          }
        >
          {error}
        </ErrorBanner>
      )}

      {result && result.warnings.length > 0 && (
        <View style={styles.warningCard}>
          {[...new Set(result.warnings)].map((warning) => {
            const warningFa = hasPersianScript(warning);
            return (
              <Text key={warning} style={[styles.warningText, warningFa && styles.faRtlText]}>
                {warningFa ? displayFaText(warning) : warning}
              </Text>
            );
          })}
        </View>
      )}

      {/* Results Summary */}
      {result && result.ok && (
        <View style={styles.summaryCard}>
          <View style={styles.summaryHeader}>
            <Text
              numberOfLines={1}
              style={[styles.summaryTopic, hasPersianScript(result.topic) && styles.faRtlText]}
            >
              {hasPersianScript(result.topic) ? displayFaText(result.topic) : result.topic}
            </Text>
            {(loading ||
              lastRunFailed ||
              (topic.trim().length > 0 &&
                topic.trim().toLowerCase() !== result.topic.trim().toLowerCase())) && (
              <View style={styles.staleBadge}>
                <Text numberOfLines={1} style={styles.staleBadgeText}>
                  Previous scan
                </Text>
              </View>
            )}
          </View>
          <View style={styles.statRow}>
            <View style={styles.statCell}>
              <Text numberOfLines={1} style={styles.statLabel}>
                Videos
              </Text>
              <Text style={styles.statValue}>{videos.length}</Text>
            </View>
            <View style={styles.statCell}>
              <Text numberOfLines={1} style={styles.statLabel}>
                Searches
              </Text>
              <Text style={styles.statValue}>{result.quota.searchCalls}</Text>
            </View>
            <View style={styles.statCell}>
              <Text numberOfLines={1} style={styles.statLabel}>
                API units
              </Text>
              <Text style={styles.statValue}>{result.quota.generalUnits}</Text>
            </View>
          </View>

          {result.workbookFileName && (
            <View style={styles.workbookActions}>
              <View style={styles.workbookActionCell}>
                <Action
                  title={opening ? 'Opening...' : 'Open Excel'}
                  primary
                  busy={opening}
                  disabled={sharing}
                  onPress={() => void handleOpenWorkbook()}
                  icon={<ExternalLink size={14} color={ink.black} strokeWidth={2} />}
                />
              </View>
              <View style={styles.workbookActionCell}>
                <Action
                  title={sharing ? 'Sharing...' : 'Share .xlsx'}
                  busy={sharing}
                  disabled={opening}
                  onPress={() => void handleShareWorkbook()}
                  icon={<Share2 size={14} color={ink.text} strokeWidth={2} />}
                />
              </View>
            </View>
          )}

          {videos.length === 0 && (
            <Text style={styles.emptyResultText}>
              No public videos matched this filter window. Try expanding to 30 days or 1 year.
            </Text>
          )}
        </View>
      )}

      {/* Initial Empty State */}
      {!result && !loading && (
        <View style={styles.emptyCard}>
          <FileSpreadsheet size={28} color={ink.live} strokeWidth={1.7} />
          <Text style={styles.emptyTitle}>Excel research report</Text>
          <Text style={styles.emptyBody}>
            Scans up to 50 videos, ranks breakout signals, and builds a 3-sheet .xlsx workbook ready
            to open or share.
          </Text>
        </View>
      )}
    </View>
  );

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
      <CosmicBackdrop />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <FlatList
          data={videos}
          keyExtractor={(item) => item.video.id}
          renderItem={renderVideoItem}
          ListHeaderComponent={listHeader}
          contentContainerStyle={[
            styles.listContent,
            ui.screenFrame,
            { paddingBottom: Math.max(insets.bottom, 20) + 20 },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          initialNumToRender={3}
          maxToRenderPerBatch={3}
          updateCellsBatchingPeriod={50}
          windowSize={5}
        />
      </KeyboardAvoidingView>
      <VideoPlayerModal
        video={playingVideo}
        queue={videoQueue.length > 0 ? videoQueue : savedVideos}
        onClose={() => setPlayingVideo(null)}
        onSelect={setPlayingVideo}
        saved={playingVideo ? savedSet.has(playingVideo.id) : false}
        onToggleSave={toggleSavedVideo}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: ink.bg,
  },
  flex: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 40,
    gap: 14,
  },
  headerStack: {
    gap: 14,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  backPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 38,
    borderRadius: 999,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.line,
  },
  backPillText: {
    color: ink.text,
    fontSize: 13.5,
    fontWeight: '600',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  pageTitle: {
    color: ink.text,
    fontSize: 24,
    lineHeight: 30,
    fontWeight: '800',
    letterSpacing: -0.45,
  },
  platformBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    paddingHorizontal: 13,
    paddingVertical: 11,
    borderRadius: 14,
    backgroundColor: ink.amberSoft,
    borderWidth: 1,
    borderColor: ink.amberBorder,
  },
  platformBannerText: {
    flex: 1,
    color: ink.amber,
    fontSize: 12.5,
    fontWeight: '600',
    lineHeight: 18,
  },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    overflow: 'visible',
  },
  searchBox: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 46,
    paddingHorizontal: 13,
    borderRadius: 15,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.lineStrong,
  },
  queryInput: {
    flex: 1,
    color: ink.text,
    fontSize: 14.5,
    paddingVertical: 8,
    backgroundColor: 'transparent',
    borderWidth: 0,
  },
  clearBtn: {
    padding: 6,
  },
  filterBtnWrap: {
    position: 'relative',
    overflow: 'visible',
  },
  filterBtn: {
    width: 46,
    height: 46,
    borderRadius: 15,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterBtnActive: {
    backgroundColor: ink.liveSoft,
    borderColor: ink.liveBorder,
  },
  filterBadge: {
    position: 'absolute',
    top: -5,
    right: -5,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 1.5,
    borderColor: ink.bg,
    paddingHorizontal: 4,
    backgroundColor: ink.live,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  filterBadgeText: {
    color: ink.black,
    fontSize: 10,
    lineHeight: 12,
    fontWeight: '800',
    textAlign: 'center',
    includeFontPadding: false,
    fontVariant: ['tabular-nums'],
  },
  filterSummaryText: {
    color: ink.quiet,
    fontSize: 12,
    fontWeight: '600',
    marginTop: -4,
    fontVariant: ['tabular-nums'],
  },
  scanBtn: {
    width: 46,
    height: 46,
    borderRadius: 15,
    backgroundColor: ink.live,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scanBtnDisabled: {
    opacity: 0.4,
  },
  progressTrack: {
    height: 2.5,
    borderRadius: 1.5,
    overflow: 'hidden',
    backgroundColor: 'transparent',
    marginTop: -6,
  },
  progressBar: {
    height: 2.5,
    width: '100%',
    backgroundColor: ink.live,
  },
  controlsCard: {
    padding: 14,
    borderRadius: 18,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.lineStrong,
    gap: 10,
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
  resetBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 2,
    paddingHorizontal: 4,
  },
  resetText: {
    color: ink.live,
    fontSize: 12,
    fontWeight: '700',
  },
  controlDisabled: {
    opacity: 0.5,
  },
  workbookActions: {
    flexDirection: 'row',
    gap: 10,
  },
  workbookActionCell: {
    flex: 1,
  },
  warningCard: {
    padding: 12,
    borderRadius: 14,
    backgroundColor: ink.amberSoft,
    borderWidth: 1,
    borderColor: ink.amberBorder,
    gap: 6,
  },
  warningText: {
    color: ink.amber,
    fontSize: 12.5,
    lineHeight: 18,
  },
  summaryCard: {
    padding: 15,
    borderRadius: 18,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.lineStrong,
    gap: 12,
  },
  summaryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  summaryTopic: {
    flex: 1,
    color: ink.text,
    fontSize: 14,
    fontWeight: '700',
  },
  staleBadge: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: ink.amberSoft,
    borderWidth: 1,
    borderColor: ink.amberBorder,
  },
  staleBadgeText: {
    color: ink.amber,
    fontSize: 11,
    fontWeight: '700',
  },
  statRow: {
    flexDirection: 'row',
    gap: 10,
  },
  statCell: {
    flex: 1,
    padding: 11,
    borderRadius: 13,
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.line,
    gap: 3,
  },
  statLabel: {
    color: ink.quiet,
    fontSize: 11.5,
    fontWeight: '600',
  },
  statValue: {
    color: ink.text,
    fontSize: 17,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  emptyResultText: {
    color: ink.secondary,
    fontSize: 13,
    lineHeight: 19,
  },
  emptyCard: {
    alignItems: 'center',
    paddingVertical: 32,
    paddingHorizontal: 22,
    borderRadius: 20,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.line,
    gap: 10,
  },
  emptyTitle: {
    color: ink.text,
    fontSize: 16,
    fontWeight: '700',
  },
  emptyBody: {
    color: ink.secondary,
    fontSize: 13.5,
    lineHeight: 20,
    textAlign: 'center',
  },
  resultItem: {
    gap: 8,
  },
  resultTop: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  breakoutPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: ink.liveSoft,
    borderWidth: 1,
    borderColor: ink.liveBorder,
  },
  breakoutText: {
    color: ink.live,
    fontSize: 11.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  metricPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: ink.surfaceSoft,
    borderWidth: 1,
    borderColor: ink.line,
  },
  metricPillText: {
    color: ink.secondary,
    fontSize: 11,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  formatPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.line,
  },
  formatText: {
    color: ink.secondary,
    fontSize: 11,
    fontWeight: '600',
  },
  faRtlText: {
    fontFamily: faFont.medium,
    writingDirection: 'rtl',
    textAlign: 'right',
  },
});
