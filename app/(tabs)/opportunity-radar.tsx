import { Image } from 'expo-image';
import { router } from 'expo-router';
import { Input, PressableFeedback } from 'heroui-native';
import {
  BarChart3,
  ChevronLeft,
  ChevronRight,
  FileSpreadsheet,
  Radar,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react-native';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  I18nManager,
  Platform,
  ScrollView,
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
import {
  Action,
  ApiKeyStatusPill,
  Choices,
  ErrorBanner,
  GeminiApiStatusPill,
  ui,
} from '@/components/scout/DeskUI';
import { VideoCard } from '@/components/scout/VideoCard';
import { VideoPlayerModal } from '@/components/scout/VideoPlayerModal';
import {
  formatTitleFormatLabel,
  RadarInsightsPanel,
} from '@/components/scout/radar/RadarInsightsPanel';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SafeAreaView } from '@/components/ui/primitives/SafeAreaView';
import { getKey, useConnection } from '@/lib/scout/connection';
import { useGeminiConnection } from '@/lib/scout/gemini-connection';
import { classifyNewsContentGaps } from '@/lib/scout/content-gap';
import { useNews } from '@/lib/scout/news-store';
import {
  analyzeOpportunityVideos,
  type OpportunityCandidate,
  type OpportunityContentType,
} from '@/lib/scout/opportunity';
import {
  currentQuotaDay,
  releaseQuotaReservation,
  tryReserveQuota,
  useResearch,
} from '@/lib/scout/research-store';
import { suppressTabSwipe } from '@/lib/scout/scheduler';
import { useScanCoordinator } from '@/lib/scout/scan-coordinator';
import { type ScoutPalette } from '@/lib/scout/theme';
import { createThemedStyles, useScoutPalette } from '@/lib/scout/use-theme';
import type { ScoreBand, TitleFormat } from '@/lib/scout/vendor/openoutlier-scoring';
import {
  apiProblem,
  defaultOptions,
  fetchChannelSubscribers,
  invalidKey,
  searchVideos,
  type Options,
  type Video,
} from '@/lib/scout/youtube';

type RadarSearchOrder = 'date' | 'relevance' | 'viewCount';
type RadarDuration = Options['duration'];
type RadarLanguage = NonNullable<Options['language']>;
type RadarRegion = NonNullable<Options['regionCode']>;

const PERIOD_CHOICES: Array<{ label: string; value: number }> = [
  { label: '24h', value: 1 },
  { label: '7 days', value: 7 },
  { label: '30 days', value: 30 },
  { label: '90 days', value: 90 },
  { label: '1 year', value: 365 },
];

const FETCH_ORDER_CHOICES: Array<{ label: string; value: RadarSearchOrder }> = [
  { label: 'Newest', value: 'date' },
  { label: 'Relevance', value: 'relevance' },
  { label: 'Most viewed', value: 'viewCount' },
];

const LANGUAGE_CHOICES: Array<{ label: string; value: RadarLanguage }> = [
  { label: 'Any', value: '' },
  { label: 'English', value: 'en' },
  { label: 'Persian', value: 'fa' },
];

const REGION_CHOICES: Array<{ label: string; value: RadarRegion }> = [
  { label: 'Any', value: '' },
  { label: 'US', value: 'US' },
  { label: 'UK', value: 'GB' },
  { label: 'DE', value: 'DE' },
  { label: 'JP', value: 'JP' },
  { label: 'IR', value: 'IR' },
];

const COUNT_CHOICES: Array<{ label: string; value: number }> = [
  { label: '25', value: 25 },
  { label: '50', value: 50 },
];

const SCAN_LENGTH_CHOICES: Array<{ label: string; value: RadarDuration }> = [
  { label: 'Any', value: 'any' },
  { label: 'Short (<4m)', value: 'short' },
  { label: 'Medium (4–20m)', value: 'medium' },
  { label: 'Long (>20m)', value: 'long' },
];

const DEFAULT_RADAR_DAYS = 30;
const DEFAULT_RADAR_ORDER: RadarSearchOrder = 'date';
const DEFAULT_RADAR_DURATION: RadarDuration = 'any';
const DEFAULT_RADAR_COUNT = 50;

type BandFilter = 'all' | ScoreBand | 'unscored';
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

function bandColor(band: OpportunityCandidate['band'], p: ScoutPalette): string {
  if (band === 'fire') return p.live;
  if (band === 'hot') return p.amber;
  return p.accent;
}

function bandSurface(
  band: OpportunityCandidate['band'],
  p: ScoutPalette,
): { bg: string; border: string } {
  if (band === 'fire') return { bg: p.liveSoft, border: p.liveBorder };
  if (band === 'hot') return { bg: p.amberSoft, border: p.amberBorder };
  return { bg: p.accentSoft, border: p.accentBorder };
}

function bandLabel(band: OpportunityCandidate['band']): string {
  if (band === 'fire') return 'Breakout';
  if (band === 'hot') return 'Momentum';
  if (band === 'warm') return 'Baseline';
  return 'Unscored';
}

const RadarCandidateRow = memo(function RadarCandidateRow({
  item,
  onPlay,
  onToggleSave,
}: {
  item: OpportunityCandidate;
  onPlay: (video: Video) => void;
  onToggleSave: (video: Video) => void;
}) {
  const palette = useScoutPalette();
  const styles = getStyles(palette.mode);
  const saved = useResearch((s) => s.savedVideos.some((v) => v.id === item.video.id));
  const color = bandColor(item.band, palette);
  const surface = bandSurface(item.band, palette);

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
              <Text style={[styles.signalScore, { color }]}>{item.momentumScore.toFixed(1)}</Text>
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
              {item.relativeToMedian.toFixed(1)}×{' '}
              {item.baselineKind === 'short'
                ? 'short'
                : item.baselineKind === 'long'
                  ? 'long'
                  : 'med'}
            </Text>
          )}
        </View>
      </View>

      <VideoCard video={item.video} saved={saved} onPlay={onPlay} onToggleSave={onToggleSave} />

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
        {item.channelSubscribers !== null && (
          <>
            <Text style={styles.detailDot}>·</Text>
            <Text numberOfLines={1} style={styles.detailText}>
              {compactCount(item.channelSubscribers)} subs
            </Text>
          </>
        )}
        {item.viewsDelta !== null && item.viewsDelta > 0 && (
          <>
            <Text style={styles.detailDot}>·</Text>
            <Text
              numberOfLines={1}
              style={[styles.detailText, { color: palette.live, fontWeight: '700' }]}
            >
              +{compactCount(item.viewsDelta)}
              {item.velocityDeltaPerDay !== null
                ? ` (${compactCount(item.velocityDeltaPerDay)}/d)`
                : ' since last scan'}
            </Text>
          </>
        )}
        {item.scoreReasons.length > 0 && (
          <>
            <Text style={styles.detailDot}>·</Text>
            <Text numberOfLines={1} style={[styles.detailText, { flexShrink: 1 }]}>
              {item.scoreReasons.join(' · ')}
            </Text>
          </>
        )}
      </View>
    </View>
  );
});

export default function OpportunityRadarScreen() {
  const insets = useSafeAreaInsets();
  const palette = useScoutPalette();
  const styles = getStyles(palette.mode);
  const channelScanning = useScanCoordinator((state) => state.channel.active);
  const pythonScanning = useScanCoordinator((state) => state.python.active);
  const configured = useConnection((state) => state.configured);
  const connectionStatus = useConnection((state) => state.status);
  const connectionRevision = useConnection((state) => state.revision);
  const initializeConnection = useConnection((state) => state.initialize);
  const markConnection = useConnection((state) => state.mark);
  const geminiConfigured = useGeminiConnection((state) => state.configured);
  const geminiStatus = useGeminiConnection((state) => state.status);
  const savedVideos = useResearch((state) => state.savedVideos);
  const glossary = useResearch((state) => state.glossary);
  const lastSearchItems = useResearch((state) => state.lastSearch?.items);
  const toggleSavedVideo = useResearch((state) => state.toggleSavedVideo);
  const recordQuotaUsage = useResearch((state) => state.recordQuotaUsage);
  const pushSearchHistory = useResearch((state) => state.pushSearchHistory);
  const lastRadarSearch = useResearch((state) => state.lastRadarSearch);
  const setLastRadarSearch = useResearch((state) => state.setLastRadarSearch);

  const [query, setQuery] = useState(() => lastRadarSearch?.query ?? '');
  const [days, setDays] = useState<number>(() => lastRadarSearch?.days ?? DEFAULT_RADAR_DAYS);
  const [searchOrder, setSearchOrder] = useState<RadarSearchOrder>(
    () => lastRadarSearch?.order ?? DEFAULT_RADAR_ORDER,
  );
  const [scanDuration, setScanDuration] = useState<RadarDuration>(
    () => lastRadarSearch?.duration ?? DEFAULT_RADAR_DURATION,
  );
  const [language, setLanguage] = useState<RadarLanguage>(() => lastRadarSearch?.language ?? '');
  const [regionCode, setRegionCode] = useState<RadarRegion>(
    () => lastRadarSearch?.regionCode ?? '',
  );
  const [sampleCount, setSampleCount] = useState<number>(
    () => lastRadarSearch?.count ?? DEFAULT_RADAR_COUNT,
  );
  const [scannedSig, setScannedSig] = useState<string | null>(() =>
    lastRadarSearch
      ? JSON.stringify([
          lastRadarSearch.query.trim().toLowerCase(),
          lastRadarSearch.days,
          lastRadarSearch.order ?? DEFAULT_RADAR_ORDER,
          lastRadarSearch.duration ?? DEFAULT_RADAR_DURATION,
          lastRadarSearch.language ?? '',
          lastRadarSearch.regionCode ?? '',
          lastRadarSearch.count ?? DEFAULT_RADAR_COUNT,
        ])
      : null,
  );
  const spaceStories = useNews((state) => state.space.items);
  const [videos, setVideos] = useState<Video[]>(() => lastRadarSearch?.items ?? []);
  const [subscriberCounts, setSubscriberCounts] = useState<Record<string, number>>(
    () => lastRadarSearch?.subscriberCounts ?? {},
  );
  const [baselineSnapshots, setBaselineSnapshots] = useState<
    Record<string, { views: number; capturedAt: number }>
  >(() => useResearch.getState().radarHistory);
  const [scannedAt, setScannedAt] = useState<number | undefined>(() => lastRadarSearch?.savedAt);
  const [scannedQuery, setScannedQuery] = useState(() => lastRadarSearch?.query ?? '');
  const [searched, setSearched] = useState(() => Boolean(lastRadarSearch));
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [warning, setWarning] = useState(() => lastRadarSearch?.warning ?? '');
  const [playing, setPlaying] = useState<Video | null>(null);
  const playingSaved = useResearch((state) =>
    playing ? state.savedVideos.some((v) => v.id === playing.id) : false,
  );
  const [hydratedFrom, setHydratedFrom] = useState<number | null>(
    () => lastRadarSearch?.savedAt ?? null,
  );
  const [userEdited, setUserEdited] = useState(false);

  const [showControls, setShowControls] = useState(false);
  const [bandFilter, setBandFilter] = useState<BandFilter>('all');
  const [lengthFilter, setLengthFilter] = useState<LengthFilter>('all');
  const [formatFilter, setFormatFilter] = useState<TitleFormat | 'all'>('all');
  const [sortMode, setSortMode] = useState<SortMode>('momentum');

  const mountedRef = useRef(true);
  const loadingRef = useRef(false);
  const sequenceRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);

  // Hydrate saved radar scan asynchronously if store loads after initial mount.
  useEffect(() => {
    if (userEdited || hydratedFrom !== null || !lastRadarSearch) return undefined;
    const frame = requestAnimationFrame(() => {
      if (!mountedRef.current) return;
      const restoredOrder = lastRadarSearch.order ?? DEFAULT_RADAR_ORDER;
      const restoredDuration = lastRadarSearch.duration ?? DEFAULT_RADAR_DURATION;
      const restoredLang = lastRadarSearch.language ?? '';
      const restoredRegion = lastRadarSearch.regionCode ?? '';
      const restoredCount = lastRadarSearch.count ?? DEFAULT_RADAR_COUNT;
      setHydratedFrom(lastRadarSearch.savedAt);
      setQuery(lastRadarSearch.query);
      setDays(lastRadarSearch.days);
      setSearchOrder(restoredOrder);
      setScanDuration(restoredDuration);
      setLanguage(restoredLang);
      setRegionCode(restoredRegion);
      setSampleCount(restoredCount);
      setScannedSig(
        JSON.stringify([
          lastRadarSearch.query.trim().toLowerCase(),
          lastRadarSearch.days,
          restoredOrder,
          restoredDuration,
          restoredLang,
          restoredRegion,
          restoredCount,
        ]),
      );
      setVideos(lastRadarSearch.items);
      setSubscriberCounts(lastRadarSearch.subscriberCounts ?? {});
      setScannedAt(lastRadarSearch.savedAt);
      setScannedQuery(lastRadarSearch.query);
      setWarning(lastRadarSearch.warning ?? '');
      setSearched(true);
    });
    return () => cancelAnimationFrame(frame);
  }, [userEdited, hydratedFrom, lastRadarSearch]);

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
    loadingRef.current = false;
    setLoading(false);
  }, [connectionRevision]);

  const analysis = useMemo(
    () =>
      analyzeOpportunityVideos(videos, scannedAt, {
        query: scannedQuery,
        subscriberCounts,
        previousSnapshots: baselineSnapshots,
      }),
    [videos, scannedAt, scannedQuery, subscriberCounts, baselineSnapshots],
  );
  const extraCoverageVideos = useMemo(
    () => (lastSearchItems ? [...savedVideos, ...lastSearchItems] : savedVideos),
    [savedVideos, lastSearchItems],
  );
  const classifiedGaps = useMemo(
    () =>
      classifyNewsContentGaps(spaceStories, videos, {
        query: scannedQuery,
        glossary,
        extraVideos: extraCoverageVideos,
        maxItems: 4,
      }),
    [spaceStories, videos, scannedQuery, glossary, extraCoverageVideos],
  );

  const currentScanSig = useMemo(
    () =>
      JSON.stringify([
        query.trim().toLowerCase(),
        days,
        searchOrder,
        scanDuration,
        language,
        regionCode,
        sampleCount,
      ]),
    [days, language, query, regionCode, sampleCount, scanDuration, searchOrder],
  );

  // Only count active filtering criteria (exclude fetch sorting and sample size).
  const scanFilterCount =
    (days !== DEFAULT_RADAR_DAYS ? 1 : 0) +
    (scanDuration !== DEFAULT_RADAR_DURATION ? 1 : 0) +
    (language !== '' ? 1 : 0) +
    (regionCode !== '' ? 1 : 0);

  const resultFilterCount =
    (bandFilter !== 'all' ? 1 : 0) +
    (lengthFilter !== 'all' ? 1 : 0) +
    (formatFilter !== 'all' ? 1 : 0);

  const activeFilterCount = scanFilterCount + resultFilterCount;

  const filteredCandidates = useMemo(() => {
    const filtered = analysis.candidates.filter((item) => {
      if (
        bandFilter === 'unscored'
          ? item.band !== null
          : bandFilter !== 'all' && item.band !== bandFilter
      )
        return false;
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

  useEffect(() => {
    const urls = filteredCandidates
      .slice(0, 6)
      .map((item) => item.video.image)
      .filter((uri): uri is string => Boolean(uri));
    if (urls.length > 0) {
      void Image.prefetch(urls, 'memory-disk').catch(() => undefined);
    }
  }, [filteredCandidates]);

  const resetResultFilters = useCallback(() => {
    setBandFilter('all');
    setLengthFilter('all');
    setFormatFilter('all');
    setSortMode('momentum');
  }, [setBandFilter, setFormatFilter, setLengthFilter, setSortMode]);

  const resetAllFilters = useCallback(() => {
    setUserEdited(true);
    setDays(DEFAULT_RADAR_DAYS);
    setSearchOrder(DEFAULT_RADAR_ORDER);
    setScanDuration(DEFAULT_RADAR_DURATION);
    setLanguage('');
    setRegionCode('');
    setSampleCount(DEFAULT_RADAR_COUNT);
    setBandFilter('all');
    setLengthFilter('all');
    setFormatFilter('all');
    setSortMode('momentum');
  }, [
    setBandFilter,
    setDays,
    setFormatFilter,
    setLanguage,
    setLengthFilter,
    setRegionCode,
    setSampleCount,
    setScanDuration,
    setSearchOrder,
    setSortMode,
    setUserEdited,
  ]);

  const runSearch = useCallback(
    async (requestedQuery = query) => {
      const cleanQuery = requestedQuery.trim();
      if (!cleanQuery || loadingRef.current) return;
      loadingRef.current = true;
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      const requestId = ++sequenceRef.current;
      const keyRevision = useConnection.getState().revision;
      const nextScanSig = JSON.stringify([
        cleanQuery.toLowerCase(),
        days,
        searchOrder,
        scanDuration,
        language,
        regionCode,
        sampleCount,
      ]);
      setUserEdited(true);
      setLoading(true);
      setError('');
      setWarning('');
      try {
        const key = (await getKey()).trim();
        if (!mountedRef.current || requestId !== sequenceRef.current || controller.signal.aborted) {
          return;
        }
        if (!key) {
          setError('Add your YouTube Data API v3 key in YouTube Search first.');
          return;
        }
        if (keyRevision !== useConnection.getState().revision) return;
        if (!useResearch.getState().ready) {
          await useResearch
            .getState()
            .load()
            .catch(() => undefined);
          if (
            !mountedRef.current ||
            requestId !== sequenceRef.current ||
            controller.signal.aborted ||
            keyRevision !== useConnection.getState().revision
          ) {
            return;
          }
        }
        const researchReadyState = useResearch.getState();
        if (!researchReadyState.ready || researchReadyState.storageError) {
          setError(
            researchReadyState.storageError ||
              'Could not load research storage before checking today’s API budget.',
          );
          return;
        }
        const quotaDay = currentQuotaDay();
        const result = await searchVideos(
          cleanQuery,
          {
            ...defaultOptions,
            order: searchOrder,
            duration: scanDuration,
            days,
            count: sampleCount,
            language,
            regionCode,
          },
          key,
          undefined,
          controller.signal,
          Date.now(),
          (units, buckets) => {
            const hasBucket = Object.values(buckets).some((value) => (value ?? 0) > 0);
            if (units > 0 || hasBucket) recordQuotaUsage(units, buckets);
          },
          (kind) => tryReserveQuota(kind),
          (kind) => releaseQuotaReservation(kind, 1, quotaDay),
        );
        if (
          !mountedRef.current ||
          requestId !== sequenceRef.current ||
          controller.signal.aborted ||
          keyRevision !== useConnection.getState().revision
        ) {
          return;
        }
        const nextWarning = result.partiallyEnriched ? (result.enrichmentWarning ?? '') : '';
        const channelIds = result.items
          .map((item) => item.channelId)
          .filter((id): id is string => Boolean(id));
        const nextSubscriberCounts =
          channelIds.length > 0
            ? await fetchChannelSubscribers(
                channelIds,
                key,
                controller.signal,
                (units, buckets) => {
                  const hasBucket = Object.values(buckets).some((value) => (value ?? 0) > 0);
                  if (units > 0 || hasBucket) recordQuotaUsage(units, buckets);
                },
                (kind) => tryReserveQuota(kind),
                (kind) => releaseQuotaReservation(kind, 1, quotaDay),
              )
            : {};
        if (
          !mountedRef.current ||
          requestId !== sequenceRef.current ||
          controller.signal.aborted ||
          keyRevision !== useConnection.getState().revision
        ) {
          return;
        }
        const savedAt = Date.now();
        // Capture pre-scan history so returning videos show real growth since the previous scan.
        setBaselineSnapshots({ ...useResearch.getState().radarHistory });
        setScannedAt(savedAt);
        setVideos(result.items);
        setSubscriberCounts(nextSubscriberCounts);
        setScannedQuery(cleanQuery);
        setSearched(true);
        setScannedSig(nextScanSig);
        setBandFilter('all');
        setLengthFilter('all');
        setFormatFilter('all');
        setWarning(nextWarning);
        setHydratedFrom(savedAt);
        markConnection('Connected');
        pushSearchHistory(cleanQuery);
        setLastRadarSearch({
          query: cleanQuery,
          days,
          order: searchOrder,
          duration: scanDuration,
          language,
          regionCode,
          count: sampleCount,
          items: result.items.slice(0, 50),
          ...(Object.keys(nextSubscriberCounts).length > 0
            ? { subscriberCounts: nextSubscriberCounts }
            : {}),
          warning: nextWarning || undefined,
          savedAt,
        });
      } catch (requestError) {
        if (
          !mountedRef.current ||
          requestId !== sequenceRef.current ||
          controller.signal.aborted ||
          keyRevision !== useConnection.getState().revision
        ) {
          return;
        }
        if (invalidKey(requestError)) markConnection('Invalid');
        setError(apiProblem(requestError));
      } finally {
        if (mountedRef.current && requestId === sequenceRef.current) {
          loadingRef.current = false;
          setLoading(false);
          controllerRef.current = null;
        }
      }
    },
    [
      days,
      language,
      markConnection,
      pushSearchHistory,
      query,
      recordQuotaUsage,
      regionCode,
      sampleCount,
      scanDuration,
      searchOrder,
      setBandFilter,
      setError,
      setFormatFilter,
      setHydratedFrom,
      setLastRadarSearch,
      setLengthFilter,
      setLoading,
      setScannedSig,
      setSearched,
      setUserEdited,
      setVideos,
      setWarning,
    ],
  );

  const handlePlay = useCallback((video: Video) => setPlaying(video), [setPlaying]);
  const handleClosePlayer = useCallback(() => setPlaying(null), [setPlaying]);
  const handleOpenChannelAnalyzer = useCallback((channelTarget?: string) => {
    const trimmed = typeof channelTarget === 'string' ? channelTarget.trim() : '';
    if (trimmed) {
      router.push({ pathname: '/channel-analyzer', params: { channelQuery: trimmed } });
      return;
    }
    router.push('/channel-analyzer');
  }, []);
  const handleOpenPythonScout = useCallback(() => {
    router.push('/python-scout');
  }, []);
  const handleSelectPattern = useCallback(
    (pattern: string) => {
      if (loading) return;
      setQuery(pattern);
      void runSearch(pattern);
    },
    [loading, runSearch, setQuery],
  );

  const playerQueue = useMemo(
    () =>
      filteredCandidates.length > 0
        ? filteredCandidates.map((candidate) => candidate.video)
        : videos.length > 0
          ? videos
          : savedVideos,
    [filteredCandidates, videos, savedVideos],
  );

  const renderCandidate = useCallback(
    ({ item }: { item: OpportunityCandidate }) => (
      <RadarCandidateRow item={item} onPlay={handlePlay} onToggleSave={toggleSavedVideo} />
    ),
    [handlePlay, toggleSavedVideo],
  );

  const keyReady = configured && connectionStatus !== 'Invalid';
  const hasResults = searched && videos.length > 0;
  const EngineChevron = I18nManager.isRTL ? ChevronLeft : ChevronRight;

  const header = (
    <View style={styles.header}>
      {/* Top Bar — matches YouTube Search & Space Desk rhythm */}
      <View style={styles.topBar}>
        <View style={styles.brandRow}>
          <Radar size={20} color={palette.accent} strokeWidth={1.9} />
          <Text accessibilityRole="header" style={styles.pageTitle}>
            Radar
          </Text>
        </View>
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

      {/* Glass Search Capsule + Filter + Scan */}
      <View style={styles.searchRow}>
        <View style={styles.searchBox}>
          <Search size={15} color={palette.quiet} strokeWidth={2} />
          <Input
            aria-label="Opportunity topic"
            value={query}
            onChangeText={(text) => {
              setUserEdited(true);
              setQuery(text);
            }}
            editable={!loading}
            placeholder="Scan a topic..."
            placeholderTextColor={palette.quiet}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            onSubmitEditing={() => void runSearch()}
            style={styles.queryInput}
          />
          {query.length > 0 && !loading && (
            <PressableFeedback
              accessibilityRole="button"
              accessibilityLabel="Clear topic"
              onPress={() => {
                setUserEdited(true);
                setQuery('');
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
            accessibilityLabel="Toggle radar filters and sort"
            accessibilityState={{ expanded: showControls }}
            onPress={() => {
              setShowControls((prev) => !prev);
            }}
            style={[
              styles.iconBtn,
              (showControls || activeFilterCount > 0) && styles.iconBtnActive,
            ]}
          >
            <SlidersHorizontal
              size={16}
              color={showControls || activeFilterCount > 0 ? palette.accent : palette.secondary}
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
            accessibilityRole="button"
            accessibilityLabel="Cancel topic scan"
            onPress={() => {
              sequenceRef.current += 1;
              controllerRef.current?.abort();
              controllerRef.current = null;
              loadingRef.current = false;
              setLoading(false);
            }}
            style={[
              styles.scanBtn,
              {
                backgroundColor: palette.dangerSoft,
                borderWidth: 1,
                borderColor: palette.dangerBorder,
              },
            ]}
          >
            <X size={17} color={palette.danger} strokeWidth={2.2} />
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
              <ActivityIndicator size="small" color={palette.black} />
            ) : (
              <Search size={17} color={palette.black} strokeWidth={2.2} />
            )}
          </PressableFeedback>
        )}
      </View>

      {/* Slim animated progress line */}
      <View style={styles.progressTrack}>
        <Animated.View style={[styles.progressBar, progressStyle]} />
      </View>

      {videos.length > 0 && scannedSig !== null && scannedSig !== currentScanSig ? (
        <Text style={styles.staleHint}>Scan filters updated · tap Scan to refresh results.</Text>
      ) : null}

      {/* Expandable Filter & Sort Panel (inspired by YouTube Search) */}
      {showControls && (
        <Animated.View
          entering={FadeInDown.duration(170)}
          exiting={FadeOutUp.duration(130)}
          style={styles.controlsDrawer}
        >
          <View style={styles.drawerHeader}>
            <Text style={styles.drawerTitle}>Scan & result filters</Text>
            {activeFilterCount > 0 && (
              <PressableFeedback
                accessibilityRole="button"
                onPress={resetAllFilters}
                hitSlop={10}
                style={styles.resetBtn}
              >
                <RotateCcw size={12} color={palette.accent} strokeWidth={2} />
                <Text style={styles.resetText}>Reset</Text>
              </PressableFeedback>
            )}
          </View>

          <View
            style={loading ? styles.controlDisabled : undefined}
            pointerEvents={loading ? 'none' : 'auto'}
          >
            <View style={styles.scanFiltersStack}>
              <Choices
                label="Published"
                choices={PERIOD_CHOICES}
                value={days}
                onChange={(val) => {
                  setUserEdited(true);
                  setDays(val);
                }}
                scrollable
              />
              <Choices
                label="Length (scan)"
                choices={SCAN_LENGTH_CHOICES}
                value={scanDuration}
                onChange={(val) => {
                  setUserEdited(true);
                  setScanDuration(val);
                }}
                scrollable
              />
              <Choices
                label="Fetch order"
                choices={FETCH_ORDER_CHOICES}
                value={searchOrder}
                onChange={(val) => {
                  setUserEdited(true);
                  setSearchOrder(val);
                }}
                scrollable
              />
              <Choices
                label="Language"
                choices={LANGUAGE_CHOICES}
                value={language}
                onChange={(val) => {
                  setUserEdited(true);
                  setLanguage(val);
                }}
                scrollable
              />
              <Choices
                label="Region"
                choices={REGION_CHOICES}
                value={regionCode}
                onChange={(val) => {
                  setUserEdited(true);
                  setRegionCode(val);
                }}
                scrollable
              />
              <Choices
                label="Results"
                choices={COUNT_CHOICES}
                value={sampleCount}
                onChange={(val) => {
                  setUserEdited(true);
                  setSampleCount(val);
                }}
                scrollable
              />
            </View>
          </View>

          <View style={styles.drawerDivider} />

          <View style={styles.controlGroup}>
            <Text style={styles.controlLabel}>Momentum band</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipRow}
              onScrollBeginDrag={() => suppressTabSwipe(650)}
              onScrollEndDrag={() => suppressTabSwipe(400)}
            >
              {[
                { id: 'all' as const, label: 'All', count: analysis.analyzedVideos },
                { id: 'fire' as const, label: 'Breakout', count: analysis.bandCounts.fire },
                { id: 'hot' as const, label: 'Momentum', count: analysis.bandCounts.hot },
                { id: 'warm' as const, label: 'Baseline', count: analysis.bandCounts.warm },
                ...(bandFilter === 'unscored' || analysis.bandCounts.unscored > 0
                  ? [
                      {
                        id: 'unscored' as const,
                        label: 'Unscored',
                        count: analysis.bandCounts.unscored,
                      },
                    ]
                  : []),
              ].map((opt) => {
                const active = bandFilter === opt.id;
                return (
                  <PressableFeedback
                    key={opt.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => {
                      setBandFilter(opt.id);
                    }}
                    hitSlop={{ top: 9, bottom: 9 }}
                    style={[styles.filterChip, active && styles.filterChipActive]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[styles.filterChipText, active && styles.filterChipTextActive]}
                    >
                      {opt.label}
                      {hasResults ? ` · ${opt.count}` : ''}
                    </Text>
                  </PressableFeedback>
                );
              })}
            </ScrollView>
          </View>

          <View style={styles.controlGroup}>
            <Text style={styles.controlLabel}>Format in results</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipRow}
              onScrollBeginDrag={() => suppressTabSwipe(650)}
              onScrollEndDrag={() => suppressTabSwipe(400)}
            >
              {(
                [
                  { id: 'all', label: 'All', count: analysis.analyzedVideos },
                  {
                    id: 'long',
                    label: 'Long-form >3m',
                    count: analysis.lengthSplit.longCount,
                  },
                  {
                    id: 'short',
                    label: 'Shorts ≤3m',
                    count: analysis.lengthSplit.shortCount,
                  },
                ] as const
              ).map((opt) => {
                const active = lengthFilter === opt.id;
                return (
                  <PressableFeedback
                    key={opt.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => {
                      setLengthFilter(opt.id);
                    }}
                    hitSlop={{ top: 9, bottom: 9 }}
                    style={[styles.filterChip, active && styles.filterChipActive]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[styles.filterChipText, active && styles.filterChipTextActive]}
                    >
                      {opt.label}
                      {hasResults ? ` · ${opt.count}` : ''}
                    </Text>
                  </PressableFeedback>
                );
              })}
            </ScrollView>
            {hasResults &&
              analysis.lengthSplit.longCount + analysis.lengthSplit.shortCount <
                analysis.analyzedVideos && (
                <Text style={styles.staleHint}>
                  {analysis.analyzedVideos -
                    analysis.lengthSplit.longCount -
                    analysis.lengthSplit.shortCount}{' '}
                  video(s) have no duration metadata (LIVE or missing stats).
                </Text>
              )}
          </View>

          <View style={styles.controlGroup}>
            <Text style={styles.controlLabel}>Sort results</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.chipRow}
              onScrollBeginDrag={() => suppressTabSwipe(650)}
              onScrollEndDrag={() => suppressTabSwipe(400)}
            >
              {SORT_OPTIONS.map((opt) => {
                const active = sortMode === opt.id;
                return (
                  <PressableFeedback
                    key={opt.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    onPress={() => {
                      setSortMode(opt.id);
                    }}
                    hitSlop={{ top: 9, bottom: 9 }}
                    style={[styles.filterChip, active && styles.filterChipActive]}
                  >
                    <Text
                      numberOfLines={1}
                      style={[styles.filterChipText, active && styles.filterChipTextActive]}
                    >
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
          onPress={() => handleOpenChannelAnalyzer()}
          style={[styles.engineTile, styles.engineTileChannel]}
        >
          <View style={styles.engineTop}>
            <BarChart3 size={15} color={palette.accent} strokeWidth={1.9} />
            <EngineChevron size={14} color={palette.accent} strokeWidth={2} />
          </View>
          <Text numberOfLines={1} style={styles.engineTitle}>
            Channel Analyzer
          </Text>
          <Text
            numberOfLines={1}
            style={[styles.engineMeta, channelScanning && styles.engineMetaActive]}
          >
            {channelScanning ? 'Scanning…' : 'Up to 200 uploads'}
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
              <FileSpreadsheet size={15} color={palette.live} strokeWidth={1.9} />
              <EngineChevron size={14} color={palette.live} strokeWidth={2} />
            </View>
            <Text numberOfLines={1} style={[styles.engineTitle, styles.engineTitlePython]}>
              Python Scout
            </Text>
            <Text
              numberOfLines={1}
              style={[styles.engineMeta, pythonScanning && styles.engineMetaLive]}
            >
              {pythonScanning ? 'Scanning…' : 'Excel .xlsx report'}
            </Text>
          </PressableFeedback>
        )}
      </View>

      {!!error && (
        <ErrorBanner
          actionLabel={!keyReady ? 'Open API Key Settings' : query.trim() ? 'Retry' : undefined}
          onAction={
            !keyReady
              ? () => router.navigate({ pathname: '/youtube-search', params: { setupKey: '1' } })
              : query.trim()
                ? () => void runSearch()
                : undefined
          }
        >
          {error}
        </ErrorBanner>
      )}

      {!!warning && <ErrorBanner tone="amber">{warning}</ErrorBanner>}

      {/* Topic Intelligence Card (OpenOutlier + sample analytics + news gaps) */}
      {hasResults && (
        <RadarInsightsPanel
          analysis={analysis}
          contentGaps={classifiedGaps.allGaps}
          onTopicGaps={classifiedGaps.onTopicGaps}
          freshHeadlines={classifiedGaps.freshHeadlines}
          activeFormat={formatFilter}
          onSelectFormat={setFormatFilter}
          onSelectPattern={handleSelectPattern}
          onOpenChannelAnalyzer={handleOpenChannelAnalyzer}
          scanning={loading}
        />
      )}

      {/* Active filter summary strip — only visible when results are filtered down */}
      {hasResults &&
        resultFilterCount > 0 &&
        filteredCandidates.length < analysis.analyzedVideos && (
          <View style={styles.activeStrip}>
            <Text numberOfLines={1} style={styles.activeStripText}>
              Showing {filteredCandidates.length} of {analysis.analyzedVideos}
              {formatFilter !== 'all' ? ` · ${formatTitleFormatLabel(formatFilter)}` : ''}
            </Text>
            <PressableFeedback accessibilityRole="button" hitSlop={10} onPress={resetResultFilters}>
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
                <ActivityIndicator color={palette.accent} />
                <Text style={styles.emptyTitle}>Scanning topic signals</Text>
              </View>
            ) : searched && videos.length > 0 && filteredCandidates.length === 0 ? (
              <View style={styles.emptyCard}>
                <SlidersHorizontal size={24} color={palette.quiet} strokeWidth={1.7} />
                <Text style={styles.emptyTitle}>No videos match these filters</Text>
                <Action title="Reset filters" onPress={resetResultFilters} />
              </View>
            ) : searched ? (
              <View style={styles.emptyCard}>
                <Radar size={24} color={palette.quiet} strokeWidth={1.7} />
                <Text style={styles.emptyTitle}>No recent videos found for this topic</Text>
              </View>
            ) : (
              <View style={styles.emptyCard}>
                <Radar size={26} color={palette.accent} strokeWidth={1.7} />
                <Text style={styles.emptyTitle}>Outlier & momentum radar</Text>
                <Text style={styles.emptyBody}>
                  Scan a space topic to rank breakout videos, recurring title hooks, and active
                  creators.
                </Text>
                {!keyReady && (
                  <Action
                    title="Set YouTube API Key"
                    primary
                    onPress={() =>
                      router.navigate({ pathname: '/youtube-search', params: { setupKey: '1' } })
                    }
                  />
                )}
              </View>
            )
          }
          ListFooterComponent={
            filteredCandidates.length > 0 ? (
              <Text style={styles.footerNote}>
                Scores compare videos against this topic sample median — not a forecast or channel
                baseline. Missing or hidden metrics are never estimated. Save videos to your
                Library.
              </Text>
            ) : undefined
          }
          contentContainerStyle={[
            styles.listContent,
            ui.screenFrame,
            { paddingBottom: Math.max(insets.bottom, 16) + 92 },
          ]}
          removeClippedSubviews={Platform.OS === 'android'}
          initialNumToRender={4}
          maxToRenderPerBatch={5}
          updateCellsBatchingPeriod={60}
          windowSize={7}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        />
        <VideoPlayerModal
          video={playing}
          queue={playerQueue}
          onSelect={setPlaying}
          onClose={handleClosePlayer}
          saved={playingSaved}
          onToggleSave={toggleSavedVideo}
        />
      </SafeAreaView>
    </View>
  );
}

const getStyles = createThemedStyles((p) => ({
  screen: { flex: 1, backgroundColor: 'transparent' },
  safeArea: { flex: 1 },
  listContent: { paddingHorizontal: 14, paddingTop: 10, paddingBottom: 112 },
  header: { gap: 11, marginBottom: 12, overflow: 'visible' },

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
    color: p.text,
    fontSize: 24,
    lineHeight: 30,
    fontWeight: '800',
    letterSpacing: -0.45,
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
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: p.line,
    backgroundColor: p.glass,
  },
  queryInput: {
    flex: 1,
    minWidth: 0,
    borderWidth: 0,
    backgroundColor: 'transparent',
    paddingHorizontal: 0,
    color: p.text,
    fontSize: 14,
  },
  clearBtn: {
    padding: 4,
  },
  filterBtnWrap: {
    position: 'relative',
    overflow: 'visible',
  },
  iconBtn: {
    width: 44,
    height: 44,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: p.line,
    backgroundColor: p.glass,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBtnActive: {
    borderColor: p.accentBorder,
    backgroundColor: p.accentSoft,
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
    paddingHorizontal: 4.5,
    paddingVertical: 1.5,
    backgroundColor: p.accent,
    alignItems: 'center',
    justifyContent: 'center',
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
  scanBtn: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: p.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scanBtnDisabled: {
    opacity: 0.45,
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
    backgroundColor: p.accent,
  },

  controlDisabled: {
    opacity: 0.45,
  },
  staleHint: {
    color: p.quiet,
    fontSize: 11.5,
  },
  scanFiltersStack: {
    gap: 10,
  },
  drawerDivider: {
    height: 1,
    backgroundColor: p.line,
    marginVertical: 2,
  },
  resetBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 4,
    paddingHorizontal: 6,
  },

  controlsDrawer: {
    borderRadius: 18,
    borderWidth: 1,
    borderColor: p.lineStrong,
    borderTopColor: p.specular,
    backgroundColor: p.panel,
    padding: 13,
    gap: 11,
  },
  drawerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  drawerTitle: {
    color: p.text,
    fontSize: 13,
    fontWeight: '700',
  },
  resetText: {
    color: p.accent,
    fontSize: 12,
    fontWeight: '700',
  },
  controlGroup: {
    gap: 6,
  },
  controlLabel: {
    color: p.quiet,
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
    borderColor: p.line,
    backgroundColor: p.surfaceSoft,
    paddingHorizontal: 11,
    paddingVertical: 5,
  },
  filterChipActive: {
    borderColor: p.accentBorder,
    backgroundColor: p.accentSoft,
  },
  filterChipText: {
    color: p.secondary,
    fontSize: 11.5,
    fontWeight: '600',
  },
  filterChipTextActive: {
    color: p.accent,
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
    borderColor: p.accentBorder,
    backgroundColor: p.isObsidian ? 'rgba(99, 235, 255, 0.08)' : 'rgba(99, 235, 255, 0.065)',
  },
  engineTilePython: {
    borderColor: p.liveBorder,
    backgroundColor: p.isObsidian ? 'rgba(59, 227, 164, 0.08)' : 'rgba(59, 227, 164, 0.065)',
  },
  engineTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 2,
  },
  engineTitle: {
    color: p.text,
    fontSize: 13,
    fontWeight: '700',
  },
  engineTitlePython: {
    color: p.text,
  },
  engineMeta: {
    color: p.quiet,
    fontSize: 11,
    fontWeight: '600',
  },
  engineMetaActive: {
    color: p.accent,
  },
  engineMetaLive: {
    color: p.live,
  },

  errorBlock: {
    gap: 8,
  },
  warning: {
    color: p.amber,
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
    color: p.quiet,
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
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
    borderColor: p.nebulaBorder,
    backgroundColor: p.nebulaSoft,
  },
  shortBadgeText: {
    color: p.nebula,
    fontSize: 11,
    fontWeight: '700',
  },
  signalRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  velocityText: {
    color: p.secondary,
    fontSize: 11.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  medianMultText: {
    color: p.quiet,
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
    color: p.quiet,
    fontSize: 11.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  detailDot: {
    color: p.quiet,
    fontSize: 11.5,
  },

  emptyCard: {
    borderRadius: 20,
    borderWidth: 1,
    borderColor: p.line,
    borderTopColor: p.specular,
    backgroundColor: p.panel,
    paddingHorizontal: 22,
    paddingVertical: 30,
    alignItems: 'center',
    gap: 10,
    marginTop: 4,
  },
  emptyTitle: {
    color: p.text,
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
  },
  emptyBody: {
    color: p.quiet,
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
  footerNote: {
    color: p.quiet,
    fontSize: 11.5,
    lineHeight: 17,
    textAlign: 'center',
    paddingVertical: 8,
  },
}));
