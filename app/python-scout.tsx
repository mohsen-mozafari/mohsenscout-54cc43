import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  Platform,
  ActivityIndicator,
  FlatList,
  I18nManager,
  KeyboardAvoidingView,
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
  GeminiApiStatusPill,
  hasPersianScript,
  ui,
} from '@/components/scout/DeskUI';
import { VideoCard } from '@/components/scout/VideoCard';
import { VideoPlayerModal } from '@/components/scout/VideoPlayerModal';
import { goBackOrReplace } from '@/lib/navigation';
import { useConnection } from '@/lib/scout/connection';
import { useGeminiConnection } from '@/lib/scout/gemini-connection';
import {
  isPythonScoutInvalidKey,
  openAndroidPythonWorkbook,
  shareAndroidPythonWorkbook,
  type AndroidPythonScoutResponse,
} from '@/lib/scout/python-scout';
import { useResearch } from '@/lib/scout/research-store';
import { useScanCoordinator } from '@/lib/scout/scan-coordinator';
import { faFont } from '@/lib/scout/theme';
import { createThemedStyles, useScoutPalette } from '@/lib/scout/use-theme';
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
  const rawChannelUrl = stringField(row, 'Channel URL').trim();
  const chIdMatch = rawChannelUrl.match(/\/channel\/(UC[\w-]{20,})/i);
  return {
    id,
    title: stringField(row, 'Title') || id,
    description: stringField(row, 'Description'),
    channel: stringField(row, 'Creator') || stringField(row, 'Channel'),
    ...(chIdMatch?.[1] ? { channelId: chIdMatch[1] } : {}),
    date: stringField(row, 'Published') || stringField(row, 'Published (UTC)'),
    ...(duration ? { duration } : {}),
    image: stringField(row, 'Thumbnail') || stringField(row, 'Thumbnail URL') || undefined,
    stats,
  };
}

type PythonResultEntry = {
  video: Video;
  breakout: number | null;
  viewsPerDay: number | null;
  engagementPct: number | null;
  format: string;
};

const PythonVideoRow = memo(function PythonVideoRow({
  item,
  onPlay,
  onToggleSave,
}: {
  item: PythonResultEntry;
  onPlay: (video: Video) => void;
  onToggleSave: (video: Video) => void;
}) {
  const palette = useScoutPalette();
  const styles = getStyles(palette.mode);
  const saved = useResearch((s) => s.savedVideos.some((v) => v.id === item.video.id));

  return (
    <View style={styles.resultItem}>
      <View style={styles.resultTop}>
        {item.breakout !== null && (
          <View style={styles.breakoutPill}>
            <Sparkles size={11.5} color={palette.live} strokeWidth={2} />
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
      <VideoCard video={item.video} saved={saved} onPlay={onPlay} onToggleSave={onToggleSave} />
    </View>
  );
});

export default function PythonScoutScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const palette = useScoutPalette();
  const styles = getStyles(palette.mode);
  const configured = useConnection((s) => s.configured);
  const connectionStatus = useConnection((s) => s.status);
  const initializeConnection = useConnection((s) => s.initialize);
  const geminiConfigured = useGeminiConnection((s) => s.configured);
  const geminiStatus = useGeminiConnection((s) => s.status);
  const savedVideos = useResearch((s) => s.savedVideos);
  const toggleSavedVideo = useResearch((s) => s.toggleSavedVideo);
  const lastPythonScout = useResearch((s) => s.lastPythonScout);

  const pythonJob = useScanCoordinator((s) => s.python);
  const startPythonScan = useScanCoordinator((s) => s.startPythonScan);
  const cancelPythonScan = useScanCoordinator((s) => s.cancelPythonScan);
  const abortPythonOnKeyChange = useScanCoordinator((s) => s.abortPythonOnKeyChange);
  const clearPythonError = useScanCoordinator((s) => s.clearPythonError);

  const loading = pythonJob.active;
  const cancelling = pythonJob.cancelling;
  const error = pythonJob.error;
  const lastRunFailed = pythonJob.lastRunFailed;

  const [topic, setTopic] = useState(() =>
    pythonJob.active ? pythonJob.topic : (lastPythonScout?.topic ?? ''),
  );
  const [since, setSince] = useState<SinceOption>(() =>
    pythonJob.active ? pythonJob.since : (lastPythonScout?.since ?? DEFAULT_SINCE),
  );
  const [length, setLength] = useState<LengthOption>(() =>
    pythonJob.active ? pythonJob.length : (lastPythonScout?.length ?? DEFAULT_LENGTH),
  );
  const [sort, setSort] = useState<SortOption>(() =>
    pythonJob.active ? pythonJob.sort : (lastPythonScout?.sort ?? DEFAULT_SORT),
  );
  const [maxResults, setMaxResults] = useState<number>(() =>
    pythonJob.active ? pythonJob.maxResults : (lastPythonScout?.maxResults ?? DEFAULT_MAX_RESULTS),
  );
  const [showFilters, setShowFilters] = useState(false);
  const [opening, setOpening] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [localError, setLocalError] = useState('');
  const [result, setResult] = useState<AndroidPythonScoutResponse | null>(
    () => lastPythonScout?.response ?? null,
  );
  const [playingVideo, setPlayingVideo] = useState<Video | null>(null);
  const [hydratedFrom, setHydratedFrom] = useState<number | null>(
    () => lastPythonScout?.savedAt ?? null,
  );
  const [userEdited, setUserEdited] = useState(false);

  const mountedRef = useRef(true);
  const runningRef = useRef(loading);
  const wasActiveRef = useRef(loading);
  const playingSaved = useResearch((s) =>
    playingVideo ? s.savedVideos.some((v) => v.id === playingVideo.id) : false,
  );
  const isAndroid = Platform.OS === 'android';

  useEffect(() => {
    runningRef.current = loading;
    if (loading) {
      wasActiveRef.current = true;
    }
  }, [loading]);

  useEffect(() => {
    if (!lastPythonScout) return undefined;
    const backgroundCompleted = wasActiveRef.current && !loading;
    if (lastPythonScout.savedAt === hydratedFrom) return undefined;
    if (userEdited && !backgroundCompleted && hydratedFrom !== null) return undefined;
    const frame = requestAnimationFrame(() => {
      if (!mountedRef.current) return;
      wasActiveRef.current = false;
      setHydratedFrom(lastPythonScout.savedAt);
      setTopic(lastPythonScout.topic);
      setSince(lastPythonScout.since);
      setLength(lastPythonScout.length);
      setSort(lastPythonScout.sort);
      setMaxResults(lastPythonScout.maxResults);
      setResult(lastPythonScout.response);
    });
    return () => cancelAnimationFrame(frame);
  }, [userEdited, hydratedFrom, lastPythonScout, loading]);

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

  useEffect(() => {
    abortPythonOnKeyChange(connectionRevision);
  }, [abortPythonOnKeyChange, connectionRevision]);

  useEffect(() => {
    mountedRef.current = true;
    void initializeConnection();
    return () => {
      mountedRef.current = false;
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
    cancelPythonScan();
  }, [cancelPythonScan, cancelling, loading]);

  const handleRun = useCallback(
    async (overrideTopic?: string) => {
      if (runningRef.current || loading || cancelling) return;
      setLocalError('');
      clearPythonError();
      const target = (overrideTopic ?? topic).trim();
      wasActiveRef.current = true;
      await startPythonScan({
        topic: target,
        since,
        length,
        sort,
        maxResults,
      });
    },
    [
      cancelling,
      clearPythonError,
      length,
      loading,
      maxResults,
      since,
      sort,
      startPythonScan,
      topic,
    ],
  );

  const handleOpenWorkbook = useCallback(async () => {
    const fileName = result?.workbookFileName;
    if (!fileName || opening || sharing) return;
    setOpening(true);
    setLocalError('');
    try {
      await openAndroidPythonWorkbook(fileName);
    } catch (err) {
      if (!mountedRef.current) return;
      setLocalError(err instanceof Error ? err.message : 'Could not open the Excel workbook.');
    } finally {
      if (mountedRef.current) setOpening(false);
    }
  }, [opening, result?.workbookFileName, sharing]);

  const handleShareWorkbook = useCallback(async () => {
    const fileName = result?.workbookFileName;
    if (!fileName || sharing || opening) return;
    setSharing(true);
    setLocalError('');
    try {
      await shareAndroidPythonWorkbook(fileName);
    } catch (err) {
      if (!mountedRef.current) return;
      setLocalError(err instanceof Error ? err.message : 'Could not share the Excel workbook.');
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
      const rawFormat = stringField(row, 'Format');
      const liveState = stringField(row, 'Live').trim().toLowerCase();
      list.push({
        video,
        breakout: numberField(row, 'Views/Sub') ?? numberField(row, 'Breakout'),
        viewsPerDay: numberField(row, 'Views/day'),
        engagementPct: numberField(row, 'Engagement %'),
        format: liveState === 'upcoming' && rawFormat === 'Live' ? 'Upcoming' : rawFormat,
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

  const handlePlay = useCallback((video: Video) => setPlayingVideo(video), [setPlayingVideo]);

  const renderVideoItem = useCallback(
    ({ item }: { item: PythonResultEntry }) => (
      <PythonVideoRow item={item} onPlay={handlePlay} onToggleSave={toggleSavedVideo} />
    ),
    [handlePlay, toggleSavedVideo],
  );

  const BackIcon = I18nManager.isRTL ? ArrowRight : ArrowLeft;
  const keyReady = configured && connectionStatus !== 'Invalid';
  const needsKeySetup =
    !keyReady || Boolean(result && !result.ok && isPythonScoutInvalidKey(result));
  const displayedError = localError || error;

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
          <BackIcon size={15} color={palette.text} strokeWidth={2} />
          <Text numberOfLines={1} style={styles.backPillText}>
            Radar
          </Text>
        </PressableFeedback>

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <GeminiApiStatusPill
            compact
            configured={geminiConfigured}
            status={geminiStatus}
            accessibilityLabel="Configure Gemini API key in Settings"
            onPress={() => router.navigate({ pathname: '/library', params: { setupGemini: '1' } })}
          />
          <ApiKeyStatusPill
            configured={configured}
            status={connectionStatus}
            accessibilityLabel="Configure YouTube API key in YouTube Search"
            onPress={() =>
              router.navigate({ pathname: '/youtube-search', params: { setupKey: '1' } })
            }
          />
        </View>
      </View>

      {/* Screen Title */}
      <View style={styles.titleRow}>
        <FileSpreadsheet size={21} color={palette.live} strokeWidth={1.9} />
        <Text accessibilityRole="header" style={styles.pageTitle}>
          Python Scout
        </Text>
      </View>

      {/* Android-only Notice on Web/iOS */}
      {!isAndroid && (
        <View style={styles.platformBanner}>
          <Smartphone size={16} color={palette.amber} strokeWidth={1.9} />
          <Text style={styles.platformBannerText}>
            Embedded Excel report generation runs inside the Android APK.
          </Text>
        </View>
      )}

      {/* Search Capsule + Filters + Scan */}
      <View style={styles.searchRow}>
        <View style={styles.searchBox}>
          <Search size={15} color={palette.quiet} strokeWidth={2} />
          <Input
            aria-label="YouTube research topic"
            value={topic}
            onChangeText={(text) => {
              setUserEdited(true);
              setTopic(text);
            }}
            editable={!loading}
            placeholder="Scan a research topic..."
            placeholderTextColor={palette.quiet}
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
              <X size={14} color={palette.quiet} strokeWidth={2} />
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
              color={showFilters || activeFilterCount > 0 ? palette.live : palette.secondary}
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
                backgroundColor: palette.dangerSoft,
                borderWidth: 1,
                borderColor: palette.dangerBorder,
                opacity: cancelling ? 0.6 : 1,
              },
            ]}
          >
            {cancelling ? (
              <ActivityIndicator size="small" color={palette.danger} />
            ) : (
              <X size={17} color={palette.danger} strokeWidth={2.2} />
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
            <Search size={17} color={palette.black} strokeWidth={2.2} />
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
                <RotateCcw size={12} color={palette.live} strokeWidth={2} />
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
            <ActivityIndicator size="small" color={palette.live} />
            <Text style={[styles.warningText, { color: palette.text, flex: 1 }]}>
              Running Python Scout and building the Excel workbook...
            </Text>
          </View>
        </View>
      )}

      {!!displayedError && (
        <ErrorBanner
          actionLabel={
            needsKeySetup
              ? 'Open API Key Settings'
              : topic.trim() && isAndroid
                ? 'Retry'
                : undefined
          }
          onAction={
            needsKeySetup
              ? () => router.navigate({ pathname: '/youtube-search', params: { setupKey: '1' } })
              : topic.trim() && isAndroid
                ? () => void handleRun()
                : undefined
          }
        >
          {displayedError}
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
                  icon={<ExternalLink size={14} color={palette.black} strokeWidth={2} />}
                />
              </View>
              <View style={styles.workbookActionCell}>
                <Action
                  title={sharing ? 'Sharing...' : 'Share .xlsx'}
                  busy={sharing}
                  disabled={opening}
                  onPress={() => void handleShareWorkbook()}
                  icon={<Share2 size={14} color={palette.text} strokeWidth={2} />}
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
          <FileSpreadsheet size={28} color={palette.live} strokeWidth={1.7} />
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
    <View style={styles.screenRoot}>
      <CosmicBackdrop />
      <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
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
            removeClippedSubviews={Platform.OS === 'android'}
            initialNumToRender={4}
            maxToRenderPerBatch={6}
            updateCellsBatchingPeriod={50}
            windowSize={7}
          />
        </KeyboardAvoidingView>
        <VideoPlayerModal
          video={playingVideo}
          queue={videoQueue.length > 0 ? videoQueue : savedVideos}
          onClose={() => setPlayingVideo(null)}
          onSelect={setPlayingVideo}
          saved={playingSaved}
          onToggleSave={toggleSavedVideo}
        />
      </SafeAreaView>
    </View>
  );
}

const getStyles = createThemedStyles((p) => ({
  screenRoot: {
    flex: 1,
    backgroundColor: p.bg,
  },
  root: {
    flex: 1,
    backgroundColor: 'transparent',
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
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    gap: 10,
  },
  backPill: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    minHeight: 38,
    borderRadius: 999,
    backgroundColor: p.panel,
    borderWidth: 1,
    borderColor: p.line,
  },
  backPillText: {
    color: p.text,
    fontSize: 13.5,
    fontWeight: '600' as const,
  },
  titleRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 9,
  },
  pageTitle: {
    color: p.text,
    fontSize: 24,
    lineHeight: 30,
    fontWeight: '800' as const,
    letterSpacing: -0.45,
  },
  platformBanner: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 9,
    paddingHorizontal: 13,
    paddingVertical: 11,
    borderRadius: 14,
    backgroundColor: p.amberSoft,
    borderWidth: 1,
    borderColor: p.amberBorder,
  },
  platformBannerText: {
    flex: 1,
    color: p.amber,
    fontSize: 12.5,
    fontWeight: '600' as const,
    lineHeight: 18,
  },
  searchRow: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 8,
    overflow: 'visible' as const,
  },
  searchBox: {
    flex: 1,
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 8,
    minHeight: 46,
    paddingHorizontal: 13,
    borderRadius: 15,
    backgroundColor: p.panel,
    borderWidth: 1,
    borderColor: p.lineStrong,
  },
  queryInput: {
    flex: 1,
    color: p.text,
    fontSize: 14.5,
    paddingVertical: 8,
    backgroundColor: 'transparent',
    borderWidth: 0,
  },
  clearBtn: {
    padding: 6,
  },
  filterBtnWrap: {
    position: 'relative' as const,
    overflow: 'visible' as const,
  },
  filterBtn: {
    width: 46,
    height: 46,
    borderRadius: 15,
    backgroundColor: p.panel,
    borderWidth: 1,
    borderColor: p.line,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  filterBtnActive: {
    backgroundColor: p.liveSoft,
    borderColor: p.liveBorder,
  },
  filterBadge: {
    position: 'absolute' as const,
    top: -5,
    end: -5,
    minWidth: 20,
    minHeight: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    borderColor: p.bg,
    paddingHorizontal: 4.5,
    paddingVertical: 1.5,
    backgroundColor: p.live,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
    zIndex: 2,
  },
  filterBadgeText: {
    color: p.black,
    fontSize: 10.5,
    fontWeight: '800' as const,
    textAlign: 'center' as const,
    includeFontPadding: false,
    fontVariant: ['tabular-nums' as const],
  },
  filterSummaryText: {
    color: p.quiet,
    fontSize: 12,
    fontWeight: '600' as const,
    marginTop: -4,
    fontVariant: ['tabular-nums' as const],
  },
  scanBtn: {
    width: 46,
    height: 46,
    borderRadius: 15,
    backgroundColor: p.live,
    alignItems: 'center' as const,
    justifyContent: 'center' as const,
  },
  scanBtnDisabled: {
    opacity: 0.4,
  },
  progressTrack: {
    height: 2.5,
    borderRadius: 1.5,
    overflow: 'hidden' as const,
    backgroundColor: 'transparent',
    marginTop: -6,
  },
  progressBar: {
    height: 2.5,
    width: '100%' as const,
    backgroundColor: p.live,
  },
  controlsCard: {
    padding: 14,
    borderRadius: 18,
    backgroundColor: p.panel,
    borderWidth: 1,
    borderColor: p.lineStrong,
    gap: 10,
  },
  drawerHeader: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
  },
  drawerTitle: {
    color: p.text,
    fontSize: 13,
    fontWeight: '700' as const,
  },
  resetBtn: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 4,
    paddingVertical: 2,
    paddingHorizontal: 4,
  },
  resetText: {
    color: p.live,
    fontSize: 12,
    fontWeight: '700' as const,
  },
  controlDisabled: {
    opacity: 0.5,
  },
  workbookActions: {
    flexDirection: 'row' as const,
    gap: 10,
  },
  workbookActionCell: {
    flex: 1,
  },
  warningCard: {
    padding: 12,
    borderRadius: 14,
    backgroundColor: p.amberSoft,
    borderWidth: 1,
    borderColor: p.amberBorder,
    gap: 6,
  },
  warningText: {
    color: p.amber,
    fontSize: 12.5,
    lineHeight: 18,
  },
  summaryCard: {
    padding: 15,
    borderRadius: 18,
    backgroundColor: p.panel,
    borderWidth: 1,
    borderColor: p.lineStrong,
    gap: 12,
  },
  summaryHeader: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    justifyContent: 'space-between' as const,
    gap: 8,
  },
  summaryTopic: {
    flex: 1,
    color: p.text,
    fontSize: 14,
    fontWeight: '700' as const,
  },
  staleBadge: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: p.amberSoft,
    borderWidth: 1,
    borderColor: p.amberBorder,
  },
  staleBadgeText: {
    color: p.amber,
    fontSize: 11,
    fontWeight: '700' as const,
  },
  statRow: {
    flexDirection: 'row' as const,
    gap: 10,
  },
  statCell: {
    flex: 1,
    padding: 11,
    borderRadius: 13,
    backgroundColor: p.raised,
    borderWidth: 1,
    borderColor: p.line,
    gap: 3,
  },
  statLabel: {
    color: p.quiet,
    fontSize: 11.5,
    fontWeight: '600' as const,
  },
  statValue: {
    color: p.text,
    fontSize: 17,
    fontWeight: '800' as const,
    fontVariant: ['tabular-nums' as const],
  },
  emptyResultText: {
    color: p.secondary,
    fontSize: 13,
    lineHeight: 19,
  },
  emptyCard: {
    alignItems: 'center' as const,
    paddingVertical: 32,
    paddingHorizontal: 22,
    borderRadius: 20,
    backgroundColor: p.panel,
    borderWidth: 1,
    borderColor: p.line,
    gap: 10,
  },
  emptyTitle: {
    color: p.text,
    fontSize: 16,
    fontWeight: '700' as const,
  },
  emptyBody: {
    color: p.secondary,
    fontSize: 13.5,
    lineHeight: 20,
    textAlign: 'center' as const,
  },
  resultItem: {
    gap: 8,
  },
  resultTop: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    flexWrap: 'wrap' as const,
    gap: 8,
  },
  breakoutPill: {
    flexDirection: 'row' as const,
    alignItems: 'center' as const,
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: p.liveSoft,
    borderWidth: 1,
    borderColor: p.liveBorder,
  },
  breakoutText: {
    color: p.live,
    fontSize: 11.5,
    fontWeight: '700' as const,
    fontVariant: ['tabular-nums' as const],
  },
  metricPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: p.surfaceSoft,
    borderWidth: 1,
    borderColor: p.line,
  },
  metricPillText: {
    color: p.secondary,
    fontSize: 11,
    fontWeight: '600' as const,
    fontVariant: ['tabular-nums' as const],
  },
  formatPill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: p.raised,
    borderWidth: 1,
    borderColor: p.line,
  },
  formatText: {
    color: p.secondary,
    fontSize: 11,
    fontWeight: '600' as const,
  },
  faRtlText: {
    fontFamily: faFont.medium,
    writingDirection: 'rtl' as const,
    textAlign: 'right' as const,
  },
}));
