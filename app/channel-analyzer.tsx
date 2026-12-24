import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image } from 'expo-image';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import {
  ArrowLeft,
  ArrowRight,
  BarChart3,
  ChevronDown,
  ChevronUp,
  Clock,
  Film,
  Flame,
  Hash,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  TrendingUp,
  Users,
  X,
} from 'lucide-react-native';
import { Input, PressableFeedback } from 'heroui-native';
import {
  ActivityIndicator,
  FlatList,
  I18nManager,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  Text,
  View,
} from 'react-native';
import Animated, { FadeInDown, FadeOutUp } from 'react-native-reanimated';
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
import {
  ChannelTrendChart,
  UploadHeatmapChart,
  ViewDistributionChart,
} from '@/components/scout/charts/ChannelCharts';
import { VideoCard } from '@/components/scout/VideoCard';
import { VideoPlayerModal } from '@/components/scout/VideoPlayerModal';
import { goBackOrReplace } from '@/lib/navigation';
import {
  buildChannelAnalysis,
  type ChannelAnalysis,
  type RankedChannelVideo,
} from '@/lib/scout/channel-analysis';
import {
  buildChannelTrendSeries,
  buildDistributionChartBars,
  buildUploadHeatmapMatrix,
} from '@/lib/scout/channel-charts';
import { useConnection } from '@/lib/scout/connection';
import { useGeminiConnection } from '@/lib/scout/gemini-connection';
import { useResearch } from '@/lib/scout/research-store';
import { useScanCoordinator } from '@/lib/scout/scan-coordinator';
import { markUiBusy } from '@/lib/scout/scheduler';
import { faFont, type ScoutPalette } from '@/lib/scout/theme';
import { createThemedStyles, useScoutPalette } from '@/lib/scout/use-theme';
import type { ScoreBand } from '@/lib/scout/vendor/openoutlier-scoring';
import { type Video } from '@/lib/scout/youtube';

type ChannelBandFilter = 'all' | ScoreBand | 'unscored';
type ChannelLengthFilter = 'all' | 'long' | 'short';
type ChannelSortMode = 'momentum' | 'velocity' | 'outlier' | 'views' | 'engagement' | 'newest';

const BAND_CHOICES: Array<{ label: string; value: ChannelBandFilter }> = [
  { label: 'All', value: 'all' },
  { label: 'Breakout', value: 'fire' },
  { label: 'Momentum', value: 'hot' },
  { label: 'Baseline', value: 'warm' },
];

const LENGTH_CHOICES: Array<{ label: string; value: ChannelLengthFilter }> = [
  { label: 'All', value: 'all' },
  { label: 'Long-form', value: 'long' },
  { label: 'Shorts ≤3m', value: 'short' },
];

const WINDOW_CHOICES: Array<{ label: string; value: number }> = [
  { label: 'All time', value: 0 },
  { label: '30 days', value: 30 },
  { label: '90 days', value: 90 },
  { label: '6 months', value: 180 },
  { label: '1 year', value: 365 },
];

const CANDIDATE_PAGE_SIZE = 16;
const EMPTY_QUEUE: Video[] = [];

interface CandidateEntry {
  candidate: RankedChannelVideo;
  video: Video;
  publishedMs: number;
}

let cachedAnalysisEntry: {
  dataset: ChannelAnalysis['dataset'];
  channelId: string;
  windowDays: number;
  savedAt?: number;
  analysis: ChannelAnalysis;
} | null = null;

function getCachedChannelAnalysis(
  dataset: ChannelAnalysis['dataset'],
  channelId: string,
  savedAt?: number,
  windowDays = 0,
): ChannelAnalysis {
  if (
    cachedAnalysisEntry &&
    cachedAnalysisEntry.channelId === channelId &&
    cachedAnalysisEntry.dataset === dataset &&
    cachedAnalysisEntry.windowDays === windowDays &&
    (savedAt === undefined || cachedAnalysisEntry.savedAt === savedAt)
  ) {
    return cachedAnalysisEntry.analysis;
  }
  const analysis = buildChannelAnalysis(dataset, channelId, {
    windowDays: windowDays > 0 ? windowDays : null,
  });
  cachedAnalysisEntry = { dataset, channelId, windowDays, savedAt, analysis };
  return analysis;
}

const SORT_CHOICES: Array<{ label: string; value: ChannelSortMode }> = [
  { label: 'Momentum', value: 'momentum' },
  { label: 'Views/day', value: 'velocity' },
  { label: 'Outlier ×', value: 'outlier' },
  { label: 'Views', value: 'views' },
  { label: 'Engagement', value: 'engagement' },
  { label: 'Newest', value: 'newest' },
];

function compactCount(value: number): string {
  if (!Number.isFinite(value)) return '—';
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)}B`;
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return String(Math.round(value));
}

function formatBadgeDuration(seconds: number): string | undefined {
  if (!Number.isFinite(seconds) || seconds <= 0) return undefined;
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function channelVideoToCardVideo(candidate: RankedChannelVideo, channelTitle: string): Video {
  const { row } = candidate;
  const stats: Array<{ label: string; count: string }> = [];
  if (row.viewsAvailable !== false) stats.push({ label: 'views', count: String(row.viewCount) });
  if (row.likesAvailable !== false) stats.push({ label: 'likes', count: String(row.likeCount) });
  if (row.commentsAvailable !== false) {
    stats.push({ label: 'comments', count: String(row.commentCount) });
  }
  return {
    id: row.videoId,
    title: row.title,
    description: row.description ?? '',
    channel: channelTitle,
    date: row.publishedAt,
    duration: formatBadgeDuration(row.durationSeconds),
    image: row.thumbnail || undefined,
    stats,
  };
}

function bandLabel(band: RankedChannelVideo['band']): string {
  if (band === 'fire') return 'Breakout';
  if (band === 'hot') return 'Momentum';
  if (band === 'warm') return 'Baseline';
  return 'Unscored';
}

function bandTone(band: RankedChannelVideo['band'], p: ScoutPalette) {
  if (band === 'fire') return { color: p.live, bg: p.liveSoft, border: p.liveBorder };
  if (band === 'hot') return { color: p.amber, bg: p.amberSoft, border: p.amberBorder };
  if (band === 'warm') return { color: p.accent, bg: p.accentSoft, border: p.accentBorder };
  return { color: p.quiet, bg: p.raised, border: p.line };
}

function formatDurationSeconds(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    return `${hrs}h ${mins % 60}m`;
  }
  return mins > 0 ? `${mins}m ${secs}s` : `${secs}s`;
}

interface CandidateCardProps {
  candidate: RankedChannelVideo;
  video: Video;
  saved: boolean;
  onPlay: (video: Video) => void;
  onToggleSave: (video: Video) => void;
}

const CandidateCard = memo(function CandidateCard({
  candidate,
  video,
  saved,
  onPlay,
  onToggleSave,
}: CandidateCardProps) {
  const palette = useScoutPalette();
  const styles = getStyles(palette.mode);
  const tone = bandTone(candidate.band, palette);
  return (
    <View style={styles.candidateCard}>
      <View style={styles.candidateTop}>
        <View style={styles.candidateBadges}>
          <View style={[styles.bandPill, { backgroundColor: tone.bg, borderColor: tone.border }]}>
            <Text numberOfLines={1} style={[styles.bandText, { color: tone.color }]}>
              {bandLabel(candidate.band)}
            </Text>
            {candidate.momentumScore !== null && (
              <Text style={[styles.bandScore, { color: tone.color }]}>
                {candidate.momentumScore.toFixed(1)}
              </Text>
            )}
          </View>
          {candidate.contentType === 'short' && (
            <View style={styles.shortBadge}>
              <Text numberOfLines={1} style={styles.shortBadgeText}>
                Short
              </Text>
            </View>
          )}
        </View>
        <View style={styles.candidateRight}>
          {candidate.row.viewsAvailable !== false && (
            <Text numberOfLines={1} style={styles.candidateMeta}>
              {compactCount(Math.round(candidate.row.viewsPerDay))}/day
            </Text>
          )}
          {candidate.row.viewsAvailable !== false &&
            (candidate.row.peerOutlierScore ?? candidate.row.outlierScore) > 0 && (
              <Text numberOfLines={1} style={styles.candidateMultiplier}>
                {(candidate.row.peerOutlierScore ?? candidate.row.outlierScore).toFixed(1)}×{' '}
                {candidate.baselineKind === 'short'
                  ? 'short'
                  : candidate.baselineKind === 'long'
                    ? 'long'
                    : 'med'}
              </Text>
            )}
        </View>
      </View>
      <VideoCard video={video} saved={saved} onPlay={onPlay} onToggleSave={onToggleSave} />
    </View>
  );
});

interface ChannelHeroCardProps {
  title: string;
  subscriberCountAvailable?: boolean;
  subscriberCount: number;
  videoCount: number;
  uploadsPerMonth: number | null;
}

const ChannelHeroCard = memo(function ChannelHeroCard({
  title,
  subscriberCountAvailable,
  subscriberCount,
  videoCount,
  uploadsPerMonth,
}: ChannelHeroCardProps) {
  const palette = useScoutPalette();
  const styles = getStyles(palette.mode);
  const hasFa = hasPersianScript(title);
  return (
    <View style={styles.channelHero}>
      <Text style={[styles.channelName, hasFa && styles.faRtlText]}>
        {hasFa ? displayFaText(title) : title}
      </Text>
      <View style={styles.heroPills}>
        <View style={styles.heroPill}>
          <Users size={12} color={palette.accent} strokeWidth={2} />
          <Text numberOfLines={1} style={styles.heroPillText}>
            {subscriberCountAvailable === false
              ? 'Subs hidden'
              : `${compactCount(subscriberCount)} subs`}
          </Text>
        </View>
        <View style={styles.heroPill}>
          <Film size={12} color={palette.secondary} strokeWidth={2} />
          <Text numberOfLines={1} style={styles.heroPillText}>
            {videoCount} {videoCount === 1 ? 'upload' : 'uploads'} analyzed
          </Text>
        </View>
        {uploadsPerMonth !== null && (
          <View style={styles.heroPill}>
            <TrendingUp size={12} color={palette.live} strokeWidth={2} />
            <Text numberOfLines={1} style={styles.heroPillText}>
              {uploadsPerMonth.toFixed(1)}/mo
            </Text>
          </View>
        )}
      </View>
    </View>
  );
});

interface KpiGridProps {
  hasViews: boolean;
  medianViews: number;
  meanViews: number;
  avgEngagement: number | null;
  viewsSkew: number | null;
  consistencyCV: number | null;
  medianDuration: number;
}

const KpiGrid = memo(function KpiGrid({
  hasViews,
  medianViews,
  meanViews,
  avgEngagement,
  viewsSkew,
  consistencyCV,
  medianDuration,
}: KpiGridProps) {
  const palette = useScoutPalette();
  const styles = getStyles(palette.mode);
  return (
    <View style={styles.kpiGrid}>
      <View style={styles.kpiRow}>
        <View style={styles.kpiCell}>
          <Text numberOfLines={1} style={styles.kpiLabel}>
            Median views
          </Text>
          <Text numberOfLines={1} style={styles.kpiValue}>
            {hasViews ? compactCount(medianViews) : '—'}
          </Text>
        </View>
        <View style={styles.kpiCell}>
          <Text numberOfLines={1} style={styles.kpiLabel}>
            Average views
          </Text>
          <Text numberOfLines={1} style={styles.kpiValue}>
            {hasViews ? compactCount(meanViews) : '—'}
          </Text>
        </View>
      </View>

      <View style={styles.kpiRow}>
        <View style={styles.kpiCell}>
          <Text numberOfLines={1} style={styles.kpiLabel}>
            Engagement
          </Text>
          <Text numberOfLines={1} style={styles.kpiValue}>
            {avgEngagement !== null ? `${avgEngagement.toFixed(2)}%` : '—'}
          </Text>
        </View>
        <View style={styles.kpiCell}>
          <Text numberOfLines={1} style={styles.kpiLabel}>
            Views skew
          </Text>
          <Text numberOfLines={1} style={styles.kpiValue}>
            {viewsSkew === null ? '—' : `${viewsSkew.toFixed(2)}×`}
          </Text>
        </View>
      </View>

      <View style={styles.kpiRow}>
        <View style={styles.kpiCell}>
          <Text numberOfLines={1} style={styles.kpiLabel}>
            Consistency (CV)
          </Text>
          <Text numberOfLines={1} style={styles.kpiValue}>
            {consistencyCV === null ? '—' : consistencyCV.toFixed(2)}
          </Text>
        </View>
        <View style={styles.kpiCell}>
          <Text numberOfLines={1} style={styles.kpiLabel}>
            Median length
          </Text>
          <Text numberOfLines={1} style={styles.kpiValue}>
            {medianDuration > 0 ? formatDurationSeconds(medianDuration) : '—'}
          </Text>
        </View>
      </View>
    </View>
  );
});

interface DurationSplitCardProps {
  durationSplit: ChannelAnalysis['durationSplit'];
}

const DurationSplitCard = memo(function DurationSplitCard({
  durationSplit,
}: DurationSplitCardProps) {
  const palette = useScoutPalette();
  const styles = getStyles(palette.mode);
  return (
    <View style={styles.panel}>
      <Text style={styles.panelTitle}>Format split</Text>
      <View style={styles.kpiRow}>
        <View style={styles.splitCard}>
          <Text numberOfLines={1} style={styles.splitHeading}>
            Shorts ≤3m
          </Text>
          <Text style={styles.splitCount}>
            {durationSplit.shorts.count} {durationSplit.shorts.count === 1 ? 'video' : 'videos'}
          </Text>
          <Text numberOfLines={1} style={styles.splitSub}>
            {durationSplit.shorts.count === 0
              ? 'No uploads'
              : durationSplit.shorts.measurableCount > 0
                ? `${compactCount(durationSplit.shorts.medianViews)} median`
                : 'Views hidden'}
          </Text>
        </View>
        <View style={styles.splitCard}>
          <Text numberOfLines={1} style={styles.splitHeading}>
            Long-form &gt;3m
          </Text>
          <Text style={styles.splitCount}>
            {durationSplit.long.count} {durationSplit.long.count === 1 ? 'video' : 'videos'}
          </Text>
          <Text numberOfLines={1} style={styles.splitSub}>
            {durationSplit.long.count === 0
              ? 'No uploads'
              : durationSplit.long.measurableCount > 0
                ? `${compactCount(durationSplit.long.medianViews)} median`
                : 'Views hidden'}
          </Text>
        </View>
      </View>
    </View>
  );
});

interface BestUploadTimesPanelProps {
  bestTimes: ChannelAnalysis['bestTimes'];
  videos: ChannelAnalysis['dataset']['videos'];
}

const BestUploadTimesPanel = memo(function BestUploadTimesPanel({
  bestTimes,
  videos,
}: BestUploadTimesPanelProps) {
  const palette = useScoutPalette();
  const styles = getStyles(palette.mode);
  const heatmapMatrix = useMemo(() => buildUploadHeatmapMatrix(videos), [videos]);
  if (bestTimes.length === 0 && heatmapMatrix.totalMeasuredUploads === 0) return null;
  return (
    <View style={styles.panel}>
      <View style={styles.panelHead}>
        <Clock size={15} color={palette.accent} strokeWidth={1.9} />
        <Text style={styles.panelTitle}>Best upload windows (UTC)</Text>
      </View>
      <UploadHeatmapChart matrix={heatmapMatrix} />
      {bestTimes.length > 0 && (
        <View style={styles.listStack}>
          {bestTimes.map((slot) => (
            <View key={`${slot.day}-${slot.hourUtc}`} style={styles.slotRow}>
              <Text style={styles.slotTime}>
                {slot.day} {String(slot.hourUtc).padStart(2, '0')}:00
              </Text>
              <Text style={styles.slotMetric}>
                {compactCount(Math.round(slot.medianViews))} med · {slot.uploadCount}{' '}
                {slot.lowSample ? 'upload · low sample' : 'uploads'}
              </Text>
            </View>
          ))}
        </View>
      )}
    </View>
  );
});

interface TitleWordsAndTagsPanelProps {
  winningTitleWords: ChannelAnalysis['winningTitleWords'];
  winningTitleWordsLong: ChannelAnalysis['winningTitleWordsLong'];
  winningTitleWordsShort: ChannelAnalysis['winningTitleWordsShort'];
  topTags: ChannelAnalysis['topTags'];
  titlePatterns: ChannelAnalysis['titlePatterns'];
  titlePhrases: ChannelAnalysis['titlePhrases'];
}

const TitleWordsAndTagsPanel = memo(function TitleWordsAndTagsPanel({
  winningTitleWords,
  winningTitleWordsLong,
  winningTitleWordsShort,
  topTags,
  titlePatterns,
  titlePhrases,
}: TitleWordsAndTagsPanelProps) {
  const palette = useScoutPalette();
  const styles = getStyles(palette.mode);
  if (
    winningTitleWords.length === 0 &&
    winningTitleWordsLong.length === 0 &&
    winningTitleWordsShort.length === 0 &&
    topTags.length === 0
  ) {
    return null;
  }
  const hooks = [...titlePhrases, ...titlePatterns];
  const hasSeparatePeers = winningTitleWordsLong.length > 0 && winningTitleWordsShort.length > 0;
  return (
    <View style={styles.panel}>
      <View style={styles.panelHead}>
        <Hash size={15} color={palette.accent} strokeWidth={1.9} />
        <Text style={styles.panelTitle}>Title words & tags</Text>
      </View>
      {hasSeparatePeers ? (
        <>
          <View style={styles.chipSection}>
            <Text style={styles.chipSectionLabel}>Long-form winners</Text>
            <View style={styles.tagWrap}>
              {winningTitleWordsLong.slice(0, 8).map((item) => {
                const wordFa = hasPersianScript(item.word);
                return (
                  <View key={`long-${item.word}`} style={styles.wordPill}>
                    <Text
                      numberOfLines={1}
                      style={[styles.wordPillText, wordFa && styles.faRtlText]}
                    >
                      {wordFa ? displayFaText(item.word) : item.word}
                    </Text>
                    <Text numberOfLines={1} style={styles.wordPillMeta}>
                      ×{item.count}
                    </Text>
                  </View>
                );
              })}
            </View>
          </View>
          <View style={styles.chipSection}>
            <Text style={styles.chipSectionLabel}>Shorts winners (≤3m)</Text>
            <View style={styles.tagWrap}>
              {winningTitleWordsShort.slice(0, 8).map((item) => {
                const wordFa = hasPersianScript(item.word);
                return (
                  <View key={`short-${item.word}`} style={styles.wordPill}>
                    <Text
                      numberOfLines={1}
                      style={[styles.wordPillText, wordFa && styles.faRtlText]}
                    >
                      {wordFa ? displayFaText(item.word) : item.word}
                    </Text>
                    <Text numberOfLines={1} style={styles.wordPillMeta}>
                      ×{item.count}
                    </Text>
                  </View>
                );
              })}
            </View>
          </View>
        </>
      ) : (
        winningTitleWords.length > 0 && (
          <View style={styles.chipSection}>
            <Text style={styles.chipSectionLabel}>High-performing title words</Text>
            <View style={styles.tagWrap}>
              {winningTitleWords.slice(0, 10).map((item) => {
                const wordFa = hasPersianScript(item.word);
                return (
                  <View key={item.word} style={styles.wordPill}>
                    <Text
                      numberOfLines={1}
                      style={[styles.wordPillText, wordFa && styles.faRtlText]}
                    >
                      {wordFa ? displayFaText(item.word) : item.word}
                    </Text>
                    <Text numberOfLines={1} style={styles.wordPillMeta}>
                      ×{item.count}
                    </Text>
                  </View>
                );
              })}
            </View>
          </View>
        )
      )}
      {topTags.length > 0 && (
        <View style={styles.chipSection}>
          <Text style={styles.chipSectionLabel}>Frequent tags</Text>
          <View style={styles.tagWrap}>
            {topTags.slice(0, 12).map((item) => {
              const tagFa = hasPersianScript(item.tag);
              return (
                <View key={item.tag} style={styles.tagPill}>
                  <Text numberOfLines={1} style={[styles.tagPillText, tagFa && styles.faRtlText]}>
                    #{tagFa ? displayFaText(item.tag) : item.tag} · {item.count}
                  </Text>
                </View>
              );
            })}
          </View>
        </View>
      )}
      {hooks.length > 0 && (
        <Text
          style={[styles.patternNote, hooks.some((p) => hasPersianScript(p)) && styles.faRtlText]}
        >
          Recurring hooks: {hooks.join(' · ')}
        </Text>
      )}
    </View>
  );
});

interface RelatedTitlePairsPanelProps {
  relatedTitlePairs: ChannelAnalysis['relatedTitlePairs'];
}

const RelatedTitlePairsPanel = memo(function RelatedTitlePairsPanel({
  relatedTitlePairs,
}: RelatedTitlePairsPanelProps) {
  const palette = useScoutPalette();
  const styles = getStyles(palette.mode);
  if (relatedTitlePairs.length === 0) return null;
  return (
    <View style={styles.panel}>
      <View style={styles.panelHead}>
        <Sparkles size={15} color={palette.accent} strokeWidth={1.9} />
        <Text style={styles.panelTitle}>Related title structures</Text>
      </View>
      <View style={styles.listStack}>
        {(() => {
          const seenPairKeys = new Map<string, number>();
          return relatedTitlePairs.map((pair) => {
            const baseKey = `${pair.firstTitle}::${pair.secondTitle}`;
            const occurrence = (seenPairKeys.get(baseKey) ?? 0) + 1;
            seenPairKeys.set(baseKey, occurrence);
            const pairKey = occurrence === 1 ? baseKey : `${baseKey}#${occurrence}`;
            const firstFa = hasPersianScript(pair.firstTitle);
            const secondFa = hasPersianScript(pair.secondTitle);
            return (
              <View key={pairKey} style={styles.pairCard}>
                <View style={styles.pairHeader}>
                  <Text style={styles.pairScore}>{Math.round(pair.similarity * 100)}% overlap</Text>
                </View>
                <Text numberOfLines={2} style={[styles.pairTitle, firstFa && styles.faRtlText]}>
                  {firstFa ? displayFaText(pair.firstTitle) : pair.firstTitle}
                </Text>
                <Text
                  numberOfLines={2}
                  style={[styles.pairTitleMuted, secondFa && styles.faRtlText]}
                >
                  {secondFa ? displayFaText(pair.secondTitle) : pair.secondTitle}
                </Text>
              </View>
            );
          });
        })()}
      </View>
    </View>
  );
});

interface ViewDistributionPanelProps {
  distribution: ChannelAnalysis['distribution'];
}

const ViewDistributionPanel = memo(function ViewDistributionPanel({
  distribution,
}: ViewDistributionPanelProps) {
  const palette = useScoutPalette();
  const styles = getStyles(palette.mode);
  const bars = useMemo(() => buildDistributionChartBars(distribution), [distribution]);
  if (bars.length === 0) return null;
  return (
    <View style={styles.panel}>
      <View style={styles.panelHead}>
        <BarChart3 size={15} color={palette.accent} strokeWidth={1.9} />
        <Text style={styles.panelTitle}>View distribution</Text>
      </View>
      <ViewDistributionChart bars={bars} />
    </View>
  );
});

interface ChannelTrendPanelProps {
  analysis: ChannelAnalysis;
}

const ChannelTrendPanel = memo(function ChannelTrendPanel({ analysis }: ChannelTrendPanelProps) {
  const palette = useScoutPalette();
  const styles = getStyles(palette.mode);
  const series = useMemo(() => {
    const bandMap = new Map(analysis.candidates.map((c) => [c.row.videoId, c.band] as const));
    return buildChannelTrendSeries(
      analysis.dataset.videos,
      analysis.dataset.summary.medianViews,
      bandMap,
    );
  }, [analysis]);
  if (!series) return null;
  return (
    <View style={styles.panel}>
      <View style={styles.panelHead}>
        <TrendingUp size={15} color={palette.accent} strokeWidth={1.9} />
        <Text style={styles.panelTitle}>Upload performance trend</Text>
      </View>
      <ChannelTrendChart series={series} />
    </View>
  );
});

interface ChannelAnalyticsPanelsProps {
  analysis: ChannelAnalysis;
  summaryStats: {
    hasViews: boolean;
    avgEngagement: number | null;
    medianDuration: number;
  };
  showMetricGuide: boolean;
  onToggleMetricGuide: () => void;
}

const ChannelAnalyticsPanels = memo(function ChannelAnalyticsPanels({
  analysis,
  summaryStats,
  showMetricGuide,
  onToggleMetricGuide,
}: ChannelAnalyticsPanelsProps) {
  const palette = useScoutPalette();
  const styles = getStyles(palette.mode);
  return (
    <View style={styles.resultsStack}>
      {/* Channel Identity Banner */}
      <ChannelHeroCard
        title={analysis.dataset.channel.title}
        subscriberCountAvailable={analysis.dataset.channel.subscriberCountAvailable}
        subscriberCount={analysis.dataset.channel.subscriberCount}
        videoCount={analysis.dataset.videos.length}
        uploadsPerMonth={analysis.uploadsPerMonth}
      />

      {/* 2-column flex-1 KPI Grid (320pt safe) */}
      <KpiGrid
        hasViews={summaryStats.hasViews}
        medianViews={analysis.dataset.summary.medianViews}
        meanViews={analysis.dataset.summary.meanViews}
        avgEngagement={summaryStats.avgEngagement}
        viewsSkew={analysis.viewsSkew}
        consistencyCV={analysis.consistencyCV}
        medianDuration={summaryStats.medianDuration}
      />

      {/* Chronological Views & Outlier Trend */}
      <ChannelTrendPanel analysis={analysis} />

      {/* Collapsible Metric Guide */}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: showMetricGuide }}
        hitSlop={{ top: 4, bottom: 4 }}
        onPress={onToggleMetricGuide}
        style={({ pressed }) => [styles.guideToggle, pressed && styles.pressedSoft]}
      >
        <Text style={styles.guideToggleText}>How to read these metrics</Text>
        {showMetricGuide ? (
          <ChevronUp size={15} color={palette.accent} strokeWidth={2} />
        ) : (
          <ChevronDown size={15} color={palette.accent} strokeWidth={2} />
        )}
      </Pressable>
      {showMetricGuide && (
        <View style={styles.guideCard}>
          <Text style={styles.guideText}>
            Median views shows a typical upload without viral spikes. Views skew compares average to
            median (above 1.5× means breakout hits drive the channel). Consistency CV measures
            upload spacing stability (lower is steadier). Breakout scores weight channel-relative
            views and engagement against subscriber scale.
          </Text>
        </View>
      )}

      {/* Shorts vs Long-Form */}
      <DurationSplitCard durationSplit={analysis.durationSplit} />

      {/* Best Upload Windows (Heatmap + Top Slots) */}
      <BestUploadTimesPanel bestTimes={analysis.bestTimes} videos={analysis.dataset.videos} />

      {/* Winning Title Words & Top Tags */}
      <TitleWordsAndTagsPanel
        winningTitleWords={analysis.winningTitleWords}
        winningTitleWordsLong={analysis.winningTitleWordsLong}
        winningTitleWordsShort={analysis.winningTitleWordsShort}
        topTags={analysis.topTags}
        titlePatterns={analysis.titlePatterns}
        titlePhrases={analysis.titlePhrases}
      />

      {/* Related Title Structures */}
      <RelatedTitlePairsPanel relatedTitlePairs={analysis.relatedTitlePairs} />

      {/* View Distribution */}
      <ViewDistributionPanel distribution={analysis.distribution} />
    </View>
  );
});

interface ChannelDashboardProps {
  analysis: ChannelAnalysis;
  summaryStats: {
    hasViews: boolean;
    avgEngagement: number | null;
    medianDuration: number;
  };
  showMetricGuide: boolean;
  onToggleMetricGuide: () => void;
  candidateCount: number;
  activeFilterCount: number;
}

const ChannelDashboard = memo(function ChannelDashboard({
  analysis,
  summaryStats,
  showMetricGuide,
  onToggleMetricGuide,
  candidateCount,
  activeFilterCount,
}: ChannelDashboardProps) {
  const palette = useScoutPalette();
  const styles = getStyles(palette.mode);
  return (
    <View style={styles.resultsStack}>
      <ChannelAnalyticsPanels
        analysis={analysis}
        summaryStats={summaryStats}
        showMetricGuide={showMetricGuide}
        onToggleMetricGuide={onToggleMetricGuide}
      />

      {/* Breakout Candidates Header */}
      <View style={styles.candidatesHeader}>
        <Flame size={16} color={palette.live} strokeWidth={2} />
        <Text style={styles.candidatesTitle}>
          Breakout candidates ({candidateCount}
          {activeFilterCount > 0 && candidateCount < analysis.candidates.length
            ? ` of ${analysis.candidates.length}`
            : ''}
          )
        </Text>
      </View>
    </View>
  );
});

const ChannelProgressCard = memo(function ChannelProgressCard() {
  const palette = useScoutPalette();
  const styles = getStyles(palette.mode);
  const progress = useScanCoordinator((s) => s.channel.progress);
  const progressRatio = progress ? progress.ratio : 0;

  return (
    <View style={styles.progressCard}>
      <View style={styles.progressTop}>
        <ActivityIndicator size="small" color={palette.accent} />
        <Text style={styles.progressLabel}>
          {progress
            ? progress.phase === 'details'
              ? `Loading video metrics (${progress.fetched}/${progress.total})`
              : `Indexing uploads (${progress.fetched}/${progress.total})`
            : 'Resolving channel and recent uploads...'}
        </Text>
      </View>
      <View style={styles.progressTrack}>
        <View
          style={[
            styles.progressFill,
            { width: `${Math.round((progress ? progressRatio : 0.18) * 100)}%` },
          ]}
        />
      </View>
    </View>
  );
});

interface ChannelFilterDrawerProps {
  bandChoices: Array<{ label: string; value: ChannelBandFilter }>;
  bandFilter: ChannelBandFilter;
  lengthFilter: ChannelLengthFilter;
  windowDays: number;
  sortMode: ChannelSortMode;
  activeFilterCount: number;
  onBandChange: (val: ChannelBandFilter) => void;
  onLengthChange: (val: ChannelLengthFilter) => void;
  onWindowChange: (val: number) => void;
  onSortChange: (val: ChannelSortMode) => void;
  onResetFilters: () => void;
}

const ChannelFilterDrawer = memo(function ChannelFilterDrawer({
  bandChoices,
  bandFilter,
  lengthFilter,
  windowDays,
  sortMode,
  activeFilterCount,
  onBandChange,
  onLengthChange,
  onWindowChange,
  onSortChange,
  onResetFilters,
}: ChannelFilterDrawerProps) {
  const palette = useScoutPalette();
  const styles = getStyles(palette.mode);

  return (
    <Animated.View
      entering={FadeInDown.duration(170)}
      exiting={FadeOutUp.duration(130)}
      style={styles.filterPanel}
    >
      <View style={styles.drawerHeader}>
        <Text style={styles.drawerTitle}>Filter & sort videos</Text>
        {activeFilterCount > 0 && (
          <PressableFeedback
            accessibilityRole="button"
            onPress={onResetFilters}
            hitSlop={10}
            style={styles.resetBtn}
          >
            <RotateCcw size={12} color={palette.accent} strokeWidth={2} />
            <Text style={styles.resetText}>Reset</Text>
          </PressableFeedback>
        )}
      </View>

      <Choices
        label="Momentum band"
        choices={bandChoices}
        value={bandFilter}
        onChange={onBandChange}
        scrollable
      />
      <Choices
        label="Duration"
        choices={LENGTH_CHOICES}
        value={lengthFilter}
        onChange={onLengthChange}
        scrollable
      />
      <Choices
        label="Uploaded"
        choices={WINDOW_CHOICES}
        value={windowDays}
        onChange={onWindowChange}
        scrollable
      />
      <Choices
        label="Sort videos"
        choices={SORT_CHOICES}
        value={sortMode}
        onChange={onSortChange}
        scrollable
      />
    </Animated.View>
  );
});

interface ChannelSearchBarProps {
  syncedInput: { value: string; seq: number };
  loading: boolean;
  showFilters: boolean;
  activeFilterCount: number;
  onSyncText: (text: string) => void;
  onToggleFilters: () => void;
  onAnalyze: (input: string) => void;
  onCancel: () => void;
}

const ChannelSearchBar = memo(function ChannelSearchBar({
  syncedInput,
  loading,
  showFilters,
  activeFilterCount,
  onSyncText,
  onToggleFilters,
  onAnalyze,
  onCancel,
}: ChannelSearchBarProps) {
  const palette = useScoutPalette();
  const styles = getStyles(palette.mode);
  const [draft, setDraft] = useState(syncedInput.value);
  const lastSeqRef = useRef(syncedInput.seq);

  useEffect(() => {
    if (syncedInput.seq !== lastSeqRef.current) {
      lastSeqRef.current = syncedInput.seq;
      setDraft(syncedInput.value);
    }
  }, [syncedInput]);

  const trimmedEmpty = !draft.trim();

  return (
    <View style={styles.searchRow}>
      <View style={styles.searchBox}>
        <Search size={15} color={palette.quiet} strokeWidth={2} />
        <Input
          aria-label="YouTube channel handle, ID, or URL"
          value={draft}
          onChangeText={(text) => {
            setDraft(text);
            onSyncText(text);
          }}
          editable={!loading}
          placeholder="@handle, channel ID, or link..."
          placeholderTextColor={palette.quiet}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          onSubmitEditing={() => onAnalyze(draft)}
          style={styles.queryInput}
        />
        {draft.length > 0 && !loading && (
          <PressableFeedback
            accessibilityRole="button"
            accessibilityLabel="Clear channel input"
            onPress={() => {
              setDraft('');
              onSyncText('');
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
          accessibilityLabel="Toggle video filters and sort"
          accessibilityState={{ expanded: showFilters }}
          onPress={onToggleFilters}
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

      {loading ? (
        <PressableFeedback
          accessibilityRole="button"
          accessibilityLabel="Cancel channel analysis"
          onPress={onCancel}
          style={styles.cancelBtn}
        >
          <X size={17} color={palette.danger} strokeWidth={2.2} />
        </PressableFeedback>
      ) : (
        <PressableFeedback
          isDisabled={trimmedEmpty}
          accessibilityRole="button"
          accessibilityLabel="Analyze channel"
          accessibilityState={{ disabled: trimmedEmpty, busy: false }}
          onPress={() => onAnalyze(draft)}
          style={[styles.scanBtn, trimmedEmpty && styles.scanBtnDisabled]}
        >
          <Search size={17} color={palette.black} strokeWidth={2.2} />
        </PressableFeedback>
      )}
    </View>
  );
});

interface ChannelPlayerModalHostProps {
  video: Video | null;
  candidateQueue: Video[];
  onClose: () => void;
  onSelect: (video: Video | null) => void;
  onToggleSave: (video: Video) => void;
}

const ChannelPlayerModalHost = memo(function ChannelPlayerModalHost({
  video,
  candidateQueue,
  onClose,
  onSelect,
  onToggleSave,
}: ChannelPlayerModalHostProps) {
  const savedVideos = useResearch((s) => s.savedVideos);
  const saved = useMemo(
    () => (video ? savedVideos.some((entry) => entry.id === video.id) : false),
    [savedVideos, video],
  );
  return (
    <VideoPlayerModal
      video={video}
      queue={candidateQueue.length > 0 ? candidateQueue : savedVideos}
      onClose={onClose}
      onSelect={onSelect}
      saved={saved}
      onToggleSave={onToggleSave}
    />
  );
});

interface ChannelListHeaderProps {
  configured: boolean;
  connectionStatus: string;
  geminiConfigured: boolean;
  geminiStatus: string;
  keyReady: boolean;
  hasInput: boolean;
  syncedInput: { value: string; seq: number };
  loading: boolean;
  error: string;
  showFilters: boolean;
  activeFilterCount: number;
  bandChoices: Array<{ label: string; value: ChannelBandFilter }>;
  bandFilter: ChannelBandFilter;
  lengthFilter: ChannelLengthFilter;
  windowDays: number;
  sortMode: ChannelSortMode;
  analysis: ChannelAnalysis | null;
  summaryStats: {
    hasViews: boolean;
    avgEngagement: number | null;
    medianDuration: number;
  };
  showMetricGuide: boolean;
  candidateCount: number;
  onBack: () => void;
  onOpenSettings: () => void;
  onOpenGeminiSettings: () => void;
  onSyncText: (text: string) => void;
  onToggleFilters: () => void;
  onAnalyzeFromBar: (input: string) => void;
  onRetryAnalyze: () => void;
  onCancel: () => void;
  onBandChange: (val: ChannelBandFilter) => void;
  onLengthChange: (val: ChannelLengthFilter) => void;
  onWindowChange: (val: number) => void;
  onSortChange: (val: ChannelSortMode) => void;
  onResetFilters: () => void;
  onToggleMetricGuide: () => void;
}

const ChannelListHeader = memo(function ChannelListHeader({
  configured,
  connectionStatus,
  geminiConfigured,
  geminiStatus,
  keyReady,
  hasInput,
  syncedInput,
  loading,
  error,
  showFilters,
  activeFilterCount,
  bandChoices,
  bandFilter,
  lengthFilter,
  windowDays,
  sortMode,
  analysis,
  summaryStats,
  showMetricGuide,
  candidateCount,
  onBack,
  onOpenSettings,
  onOpenGeminiSettings,
  onSyncText,
  onToggleFilters,
  onAnalyzeFromBar,
  onRetryAnalyze,
  onCancel,
  onBandChange,
  onLengthChange,
  onWindowChange,
  onSortChange,
  onResetFilters,
  onToggleMetricGuide,
}: ChannelListHeaderProps) {
  const palette = useScoutPalette();
  const styles = getStyles(palette.mode);
  const BackIcon = I18nManager.isRTL ? ArrowRight : ArrowLeft;

  return (
    <View style={styles.headerStack}>
      {/* Top Bar */}
      <View style={styles.topBar}>
        <PressableFeedback
          accessibilityRole="button"
          accessibilityLabel="Back to Opportunity Radar"
          onPress={onBack}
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
            onPress={onOpenGeminiSettings}
          />
          <ApiKeyStatusPill
            configured={configured}
            status={connectionStatus}
            accessibilityLabel="Configure YouTube API key in YouTube Search"
            onPress={onOpenSettings}
          />
        </View>
      </View>

      {/* Screen Title */}
      <View style={styles.titleRow}>
        <BarChart3 size={21} color={palette.accent} strokeWidth={1.9} />
        <Text accessibilityRole="header" style={styles.pageTitle}>
          Channel Analyzer
        </Text>
      </View>

      {/* Glass Search Capsule + Filter + Scan */}
      <ChannelSearchBar
        syncedInput={syncedInput}
        loading={loading}
        showFilters={showFilters}
        activeFilterCount={activeFilterCount}
        onSyncText={onSyncText}
        onToggleFilters={onToggleFilters}
        onAnalyze={onAnalyzeFromBar}
        onCancel={onCancel}
      />

      {/* Collapsible Video Filter & Sort Panel */}
      {showFilters && (
        <ChannelFilterDrawer
          bandChoices={bandChoices}
          bandFilter={bandFilter}
          lengthFilter={lengthFilter}
          windowDays={windowDays}
          sortMode={sortMode}
          activeFilterCount={activeFilterCount}
          onBandChange={onBandChange}
          onLengthChange={onLengthChange}
          onWindowChange={onWindowChange}
          onSortChange={onSortChange}
          onResetFilters={onResetFilters}
        />
      )}

      {/* Loading Progress Card (isolated subscription so Screen/Dashboard never re-render on progress ticks) */}
      {loading && <ChannelProgressCard />}

      {!!error && (
        <ErrorBanner
          actionLabel={!keyReady ? 'Open API Key Settings' : hasInput ? 'Retry' : undefined}
          onAction={!keyReady ? onOpenSettings : hasInput ? onRetryAnalyze : undefined}
        >
          {error}
        </ErrorBanner>
      )}

      {/* Empty State */}
      {!analysis && !loading && (
        <View style={styles.emptyCard}>
          <BarChart3 size={28} color={palette.accent} strokeWidth={1.7} />
          <Text style={styles.emptyTitle}>Analyze up to 200 uploads</Text>
          <Text style={styles.emptyBody}>
            Enter a @handle, UC channel ID, or YouTube channel link.
          </Text>
        </View>
      )}

      {/* Results Dashboard */}
      {analysis && (
        <ChannelDashboard
          analysis={analysis}
          summaryStats={summaryStats}
          showMetricGuide={showMetricGuide}
          onToggleMetricGuide={onToggleMetricGuide}
          candidateCount={candidateCount}
          activeFilterCount={activeFilterCount}
        />
      )}
    </View>
  );
});

export default function ChannelAnalyzerScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { channelQuery } = useLocalSearchParams<{ channelQuery?: string }>();
  const palette = useScoutPalette();
  const styles = getStyles(palette.mode);

  const configured = useConnection((s) => s.configured);
  const connectionStatus = useConnection((s) => s.status);
  const keyRevision = useConnection((s) => s.revision);
  const initializeConnection = useConnection((s) => s.initialize);
  const geminiConfigured = useGeminiConnection((s) => s.configured);
  const geminiStatus = useGeminiConnection((s) => s.status);
  const toggleSavedVideo = useResearch((s) => s.toggleSavedVideo);
  const savedVideos = useResearch((s) => s.savedVideos);
  const savedIdSet = useMemo(() => new Set(savedVideos.map((v) => v.id)), [savedVideos]);
  const lastChannelAnalysis = useResearch((s) => s.lastChannelAnalysis);

  const loading = useScanCoordinator((s) => s.channel.active);
  const error = useScanCoordinator((s) => s.channel.error);
  const activeTarget = useScanCoordinator((s) => s.channel.target);
  const startChannelScan = useScanCoordinator((s) => s.startChannelScan);
  const cancelChannelScan = useScanCoordinator((s) => s.cancelChannelScan);
  const abortChannelOnKeyChange = useScanCoordinator((s) => s.abortChannelOnKeyChange);
  const clearChannelError = useScanCoordinator((s) => s.clearChannelError);

  const initialInput = (() => {
    const incoming = typeof channelQuery === 'string' ? channelQuery.trim() : '';
    if (incoming) return incoming;
    if (loading && activeTarget) {
      return activeTarget;
    }
    return lastChannelAnalysis?.input ?? '';
  })();

  const [syncedInput, setSyncedInput] = useState<{ value: string; seq: number }>(() => ({
    value: initialInput,
    seq: 0,
  }));
  const [hasInput, setHasInput] = useState(() => initialInput.trim().length > 0);
  const latestInputRef = useRef(initialInput);
  const userEditedRef = useRef(false);

  const [baseSnapshot, setBaseSnapshot] = useState<{
    dataset: ChannelAnalysis['dataset'];
    channelId: string;
    savedAt: number;
  } | null>(() =>
    lastChannelAnalysis
      ? {
          dataset: lastChannelAnalysis.dataset,
          channelId: lastChannelAnalysis.channelId,
          savedAt: lastChannelAnalysis.savedAt,
        }
      : null,
  );
  // Stage mounting candidate VideoCards by 1 animation frame so the screen/dashboard renders instantaneously.
  const [candidatesReady, setCandidatesReady] = useState(() => !lastChannelAnalysis);
  const [playingVideo, setPlayingVideo] = useState<Video | null>(null);
  const [showMetricGuide, setShowMetricGuide] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [bandFilter, setBandFilter] = useState<ChannelBandFilter>('all');
  const [lengthFilter, setLengthFilter] = useState<ChannelLengthFilter>('all');
  const [windowDays, setWindowDays] = useState<number>(0);
  const [sortMode, setSortMode] = useState<ChannelSortMode>('momentum');
  const [visibleCount, setVisibleCount] = useState(CANDIDATE_PAGE_SIZE);
  const [hydratedFrom, setHydratedFrom] = useState<number | null>(
    () => lastChannelAnalysis?.savedAt ?? null,
  );
  const analysis = useMemo<ChannelAnalysis | null>(
    () =>
      baseSnapshot
        ? getCachedChannelAnalysis(
            baseSnapshot.dataset,
            baseSnapshot.channelId,
            baseSnapshot.savedAt,
            windowDays,
          )
        : null,
    [baseSnapshot, windowDays],
  );

  const runSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const lastKeyRevisionRef = useRef(keyRevision);
  const lastParamRef = useRef<string | null>(
    typeof channelQuery === 'string' && channelQuery.trim() ? channelQuery.trim() : null,
  );

  useEffect(() => {
    if (candidatesReady) return undefined;
    const frame = requestAnimationFrame(() => {
      if (mountedRef.current) setCandidatesReady(true);
    });
    return () => cancelAnimationFrame(frame);
  }, [candidatesReady]);

  // Apply Radar -> Channel Analyzer creator handoff without clobbering manual edits or auto-burning quota.
  useEffect(() => {
    const incoming = typeof channelQuery === 'string' ? channelQuery.trim() : '';
    if (!incoming || incoming === lastParamRef.current || loading) return;
    lastParamRef.current = incoming;
    userEditedRef.current = true;
    latestInputRef.current = incoming;
    setHasInput(true);
    setSyncedInput((prev) => ({ value: incoming, seq: prev.seq + 1 }));
    clearChannelError();
  }, [channelQuery, clearChannelError, loading]);

  // Sync newly completed analyses (foreground or background) and initial store hydration.
  useEffect(() => {
    if (!lastChannelAnalysis || lastChannelAnalysis.savedAt === hydratedFrom) return undefined;
    const isInitialHydration = hydratedFrom === null;
    const frame = requestAnimationFrame(() => {
      if (!mountedRef.current) return;
      setHydratedFrom(lastChannelAnalysis.savedAt);
      setBaseSnapshot({
        dataset: lastChannelAnalysis.dataset,
        channelId: lastChannelAnalysis.channelId,
        savedAt: lastChannelAnalysis.savedAt,
      });
      setCandidatesReady(true);
      if (!isInitialHydration) {
        setBandFilter('all');
        setLengthFilter('all');
        setWindowDays(0);
        setSortMode('momentum');
        setVisibleCount(CANDIDATE_PAGE_SIZE);
      }
      if (!userEditedRef.current && !lastParamRef.current && !(loading && activeTarget)) {
        const nextInput = lastChannelAnalysis.input;
        latestInputRef.current = nextInput;
        setHasInput(nextInput.trim().length > 0);
        setSyncedInput((prev) => ({ value: nextInput, seq: prev.seq + 1 }));
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [activeTarget, hydratedFrom, lastChannelAnalysis, loading]);

  // Only count active filtering criteria (exclude sortMode).
  const activeFilterCount =
    (bandFilter !== 'all' ? 1 : 0) + (lengthFilter !== 'all' ? 1 : 0) + (windowDays !== 0 ? 1 : 0);

  const handleResetFilters = useCallback(() => {
    setBandFilter('all');
    setLengthFilter('all');
    setWindowDays(0);
    setSortMode('momentum');
    setVisibleCount(CANDIDATE_PAGE_SIZE);
  }, []);

  const handleBandChange = useCallback((val: ChannelBandFilter) => {
    setBandFilter(val);
    setVisibleCount(CANDIDATE_PAGE_SIZE);
  }, []);

  const handleLengthChange = useCallback((val: ChannelLengthFilter) => {
    setLengthFilter(val);
    setVisibleCount(CANDIDATE_PAGE_SIZE);
  }, []);

  const handleWindowChange = useCallback((val: number) => {
    setWindowDays(val);
    setVisibleCount(CANDIDATE_PAGE_SIZE);
  }, []);

  const handleSortChange = useCallback((val: ChannelSortMode) => {
    setSortMode(val);
    setVisibleCount(CANDIDATE_PAGE_SIZE);
  }, []);

  const handleToggleMetricGuide = useCallback(() => {
    setShowMetricGuide((prev) => !prev);
  }, []);

  const handleToggleFilters = useCallback(() => {
    setShowFilters((prev) => !prev);
  }, []);

  const handleInputSync = useCallback((text: string) => {
    userEditedRef.current = true;
    latestInputRef.current = text;
    setHasInput(text.trim().length > 0);
  }, []);

  const handleBack = useCallback(() => {
    goBackOrReplace('/opportunity-radar');
  }, []);

  const handleOpenSettings = useCallback(() => {
    router.navigate({ pathname: '/youtube-search', params: { setupKey: '1' } });
  }, [router]);
  const handleOpenGeminiSettings = useCallback(() => {
    router.navigate({ pathname: '/library', params: { setupGemini: '1' } });
  }, [router]);

  useEffect(() => {
    if (keyRevision === lastKeyRevisionRef.current) return;
    lastKeyRevisionRef.current = keyRevision;
    runSeqRef.current += 1;
    abortChannelOnKeyChange(keyRevision);
  }, [abortChannelOnKeyChange, keyRevision]);

  useEffect(() => {
    mountedRef.current = true;
    void initializeConnection();
    return () => {
      mountedRef.current = false;
      runSeqRef.current += 1;
    };
  }, [initializeConnection]);

  useFocusEffect(
    useCallback(() => {
      void initializeConnection();
    }, [initializeConnection]),
  );

  const handleCancel = useCallback(() => {
    runSeqRef.current += 1;
    cancelChannelScan();
  }, [cancelChannelScan]);

  const handleAnalyze = useCallback(
    async (overrideInput?: string) => {
      runSeqRef.current += 1;
      await startChannelScan(overrideInput ?? latestInputRef.current);
    },
    [startChannelScan],
  );

  const handleRetryAnalyze = useCallback(() => {
    void handleAnalyze();
  }, [handleAnalyze]);

  const handleAnalyzeFromBar = useCallback(
    (input: string) => {
      latestInputRef.current = input;
      setHasInput(input.trim().length > 0);
      runSeqRef.current += 1;
      void startChannelScan(input);
    },
    [startChannelScan],
  );

  const handlePlay = useCallback((video: Video) => setPlayingVideo(video), []);
  const handleClosePlayer = useCallback(() => setPlayingVideo(null), []);
  const handleScrollActive = useCallback(() => {
    markUiBusy(280);
  }, []);

  // Pre-build Video card payloads once per analysis so filter/sort toggles preserve VideoCard prop identity.
  const allCandidateEntries = useMemo<CandidateEntry[]>(() => {
    if (!analysis) return [];
    const channelTitle = analysis.dataset.channel.title;
    return analysis.candidates.map((candidate) => ({
      candidate,
      video: channelVideoToCardVideo(candidate, channelTitle),
      publishedMs: Date.parse(candidate.row.publishedAt),
    }));
  }, [analysis]);

  const unscoredCount = useMemo(
    () => allCandidateEntries.filter((entry) => entry.candidate.band === null).length,
    [allCandidateEntries],
  );

  const bandChoices = useMemo(
    () =>
      unscoredCount > 0
        ? [...BAND_CHOICES, { label: 'Unscored', value: 'unscored' as const }]
        : BAND_CHOICES,
    [unscoredCount],
  );

  const candidateItems = useMemo(() => {
    if (!analysis) return [];
    const baseMs = Date.parse(analysis.dataset.generatedAt);
    const cutoffMs =
      windowDays > 0 && Number.isFinite(baseMs) ? baseMs - windowDays * 86_400_000 : 0;
    const filtered = allCandidateEntries.filter((entry) => {
      const item = entry.candidate;
      if (bandFilter === 'unscored') {
        if (item.band !== null) return false;
      } else if (bandFilter !== 'all' && item.band !== bandFilter) {
        return false;
      }
      if (lengthFilter !== 'all' && item.contentType !== lengthFilter) return false;
      if (cutoffMs > 0) {
        if (!Number.isFinite(entry.publishedMs) || entry.publishedMs < cutoffMs) return false;
      }
      return true;
    });
    if (sortMode === 'momentum') return filtered;
    return [...filtered].sort((a, b) => {
      const rowA = a.candidate.row;
      const rowB = b.candidate.row;
      if (sortMode === 'velocity') {
        return (
          (rowB.viewsAvailable === false ? -1 : rowB.viewsPerDay) -
          (rowA.viewsAvailable === false ? -1 : rowA.viewsPerDay)
        );
      }
      if (sortMode === 'outlier') {
        const scoreA =
          rowA.viewsAvailable === false ? -1 : (rowA.peerOutlierScore ?? rowA.outlierScore);
        const scoreB =
          rowB.viewsAvailable === false ? -1 : (rowB.peerOutlierScore ?? rowB.outlierScore);
        return scoreB - scoreA;
      }
      if (sortMode === 'views') {
        return (
          (rowB.viewsAvailable === false ? -1 : rowB.viewCount) -
          (rowA.viewsAvailable === false ? -1 : rowA.viewCount)
        );
      }
      if (sortMode === 'engagement') {
        return (
          (rowB.viewsAvailable === false ? -1 : rowB.engagementRate) -
          (rowA.viewsAvailable === false ? -1 : rowA.engagementRate)
        );
      }
      return (
        (Number.isFinite(b.publishedMs) ? b.publishedMs : 0) -
        (Number.isFinite(a.publishedMs) ? a.publishedMs : 0)
      );
    });
  }, [allCandidateEntries, analysis, bandFilter, lengthFilter, sortMode, windowDays]);

  const candidateCount = candidateItems.length;

  const displayedCandidateItems = useMemo(
    () => (candidatesReady ? candidateItems.slice(0, visibleCount) : []),
    [candidateItems, candidatesReady, visibleCount],
  );

  const candidateQueue = useMemo(
    () => (playingVideo ? candidateItems.map((item) => item.video) : EMPTY_QUEUE),
    [candidateItems, playingVideo],
  );

  useEffect(() => {
    if (!analysis || analysis.candidates.length === 0) return undefined;
    const urls = analysis.candidates
      .slice(0, 8)
      .map((item) => item.row.thumbnail)
      .filter((uri): uri is string => Boolean(uri));
    if (urls.length === 0) return undefined;
    const timer = setTimeout(() => {
      if (mountedRef.current) {
        void Image.prefetch(urls, 'memory-disk').catch(() => undefined);
      }
    }, 180);
    return () => clearTimeout(timer);
  }, [analysis]);

  const handleLoadMoreCandidates = useCallback(() => {
    setVisibleCount((prev) =>
      prev >= candidateItems.length
        ? prev
        : Math.min(candidateItems.length, prev + CANDIDATE_PAGE_SIZE),
    );
  }, [candidateItems.length]);

  const summaryStats = useMemo(() => {
    if (!analysis) {
      return {
        hasViews: false,
        avgEngagement: null as number | null,
        medianDuration: 0,
      };
    }
    const videos = analysis.dataset.videos;
    const withViews = videos.filter((v) => v.viewsAvailable !== false);
    const withEngagement = withViews.filter(
      (v) => v.viewCount > 0 && v.likesAvailable !== false && v.commentsAvailable !== false,
    );
    const avgEngagement =
      withEngagement.length > 0
        ? (withEngagement.reduce((acc, v) => acc + v.engagementRate, 0) / withEngagement.length) *
          100
        : null;
    const durations = videos
      .map((v) => v.durationSeconds)
      .filter((d) => Number.isFinite(d) && d > 0)
      .sort((a, b) => a - b);
    const mid = Math.floor(durations.length / 2);
    const medianDuration =
      durations.length === 0
        ? 0
        : durations.length % 2 === 1
          ? (durations[mid] ?? 0)
          : Math.round(((durations[mid - 1] ?? 0) + (durations[mid] ?? 0)) / 2);
    return {
      hasViews: withViews.length > 0,
      avgEngagement,
      medianDuration,
    };
  }, [analysis]);

  const candidateKeyExtractor = useCallback(
    (item: CandidateEntry) => item.candidate.row.videoId,
    [],
  );

  const renderCandidate = useCallback(
    ({ item }: { item: CandidateEntry }) => (
      <CandidateCard
        candidate={item.candidate}
        video={item.video}
        saved={savedIdSet.has(item.video.id)}
        onPlay={handlePlay}
        onToggleSave={toggleSavedVideo}
      />
    ),
    [handlePlay, savedIdSet, toggleSavedVideo],
  );

  const keyReady = configured && connectionStatus !== 'Invalid';

  const listHeader = useMemo(
    () => (
      <ChannelListHeader
        configured={configured}
        connectionStatus={connectionStatus}
        geminiConfigured={geminiConfigured}
        geminiStatus={geminiStatus}
        keyReady={keyReady}
        hasInput={hasInput}
        syncedInput={syncedInput}
        loading={loading}
        error={error}
        showFilters={showFilters}
        activeFilterCount={activeFilterCount}
        bandChoices={bandChoices}
        bandFilter={bandFilter}
        lengthFilter={lengthFilter}
        windowDays={windowDays}
        sortMode={sortMode}
        analysis={analysis}
        summaryStats={summaryStats}
        showMetricGuide={showMetricGuide}
        candidateCount={candidateCount}
        onBack={handleBack}
        onOpenSettings={handleOpenSettings}
        onOpenGeminiSettings={handleOpenGeminiSettings}
        onSyncText={handleInputSync}
        onToggleFilters={handleToggleFilters}
        onAnalyzeFromBar={handleAnalyzeFromBar}
        onRetryAnalyze={handleRetryAnalyze}
        onCancel={handleCancel}
        onBandChange={handleBandChange}
        onLengthChange={handleLengthChange}
        onWindowChange={handleWindowChange}
        onSortChange={handleSortChange}
        onResetFilters={handleResetFilters}
        onToggleMetricGuide={handleToggleMetricGuide}
      />
    ),
    [
      activeFilterCount,
      analysis,
      bandChoices,
      bandFilter,
      candidateCount,
      configured,
      connectionStatus,
      geminiConfigured,
      geminiStatus,
      error,
      handleAnalyzeFromBar,
      handleBack,
      handleBandChange,
      handleCancel,
      handleInputSync,
      handleLengthChange,
      handleOpenGeminiSettings,
      handleOpenSettings,
      handleResetFilters,
      handleRetryAnalyze,
      handleSortChange,
      handleToggleFilters,
      handleToggleMetricGuide,
      handleWindowChange,
      hasInput,
      keyReady,
      lengthFilter,
      loading,
      showFilters,
      showMetricGuide,
      sortMode,
      summaryStats,
      syncedInput,
      windowDays,
    ],
  );

  const listEmpty = useMemo(() => {
    if (candidatesReady && analysis && activeFilterCount > 0) {
      return (
        <View style={styles.emptyCard}>
          <SlidersHorizontal size={24} color={palette.quiet} strokeWidth={1.7} />
          <Text style={styles.emptyTitle}>No videos match these filters</Text>
          <Action title="Reset filters" onPress={handleResetFilters} />
        </View>
      );
    }
    return undefined;
  }, [activeFilterCount, analysis, candidatesReady, handleResetFilters, palette.quiet, styles]);

  const listFooter = useMemo(() => {
    if (!candidatesReady) return undefined;
    const remaining = candidateItems.length - displayedCandidateItems.length;
    if (remaining <= 0) return undefined;
    const nextBatch = Math.min(CANDIDATE_PAGE_SIZE, remaining);
    return (
      <View style={styles.loadMoreWrap}>
        <Pressable
          accessibilityRole="button"
          onPress={handleLoadMoreCandidates}
          style={({ pressed }) => [styles.loadMoreBtn, pressed && styles.pressedSoft]}
        >
          <Text style={styles.loadMoreText}>
            Show {nextBatch} more ({remaining} left)
          </Text>
        </Pressable>
      </View>
    );
  }, [
    candidateItems.length,
    candidatesReady,
    displayedCandidateItems.length,
    handleLoadMoreCandidates,
    styles,
  ]);

  const contentContainerStyle = useMemo(
    () => [styles.listContent, ui.screenFrame, { paddingBottom: Math.max(insets.bottom, 20) + 20 }],
    [insets.bottom, styles.listContent],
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
            data={displayedCandidateItems}
            keyExtractor={candidateKeyExtractor}
            renderItem={renderCandidate}
            ListHeaderComponent={listHeader}
            ListEmptyComponent={listEmpty}
            ListFooterComponent={listFooter}
            contentContainerStyle={contentContainerStyle}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            removeClippedSubviews={false}
            onScrollBeginDrag={handleScrollActive}
            onMomentumScrollBegin={handleScrollActive}
            scrollEventThrottle={16}
            onEndReached={handleLoadMoreCandidates}
            onEndReachedThreshold={0.4}
            initialNumToRender={3}
            maxToRenderPerBatch={3}
            updateCellsBatchingPeriod={50}
            windowSize={5}
          />
        </KeyboardAvoidingView>
        <ChannelPlayerModalHost
          video={playingVideo}
          candidateQueue={candidateQueue}
          onClose={handleClosePlayer}
          onSelect={setPlayingVideo}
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
    overflow: 'visible',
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
    backgroundColor: p.panel,
    borderWidth: 1,
    borderColor: p.line,
  },
  backPillText: {
    color: p.text,
    fontSize: 13.5,
    fontWeight: '600',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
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
    position: 'relative',
    overflow: 'visible',
  },
  filterBtn: {
    width: 46,
    height: 46,
    borderRadius: 15,
    backgroundColor: p.panel,
    borderWidth: 1,
    borderColor: p.line,
    alignItems: 'center',
    justifyContent: 'center',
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
  filterPanel: {
    padding: 14,
    borderRadius: 18,
    backgroundColor: p.panel,
    borderWidth: 1,
    borderColor: p.lineStrong,
    gap: 10,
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
  resetBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 2,
    paddingHorizontal: 4,
  },
  resetText: {
    color: p.accent,
    fontSize: 12,
    fontWeight: '700',
  },
  scanBtn: {
    width: 46,
    height: 46,
    borderRadius: 15,
    backgroundColor: p.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scanBtnDisabled: {
    opacity: 0.4,
  },
  cancelBtn: {
    width: 46,
    height: 46,
    borderRadius: 15,
    backgroundColor: p.dangerSoft,
    borderWidth: 1,
    borderColor: p.dangerBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  progressCard: {
    padding: 14,
    borderRadius: 16,
    backgroundColor: p.panel,
    borderWidth: 1,
    borderColor: p.accentBorder,
    gap: 10,
  },
  progressTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  progressLabel: {
    flex: 1,
    color: p.text,
    fontSize: 13,
    fontWeight: '600',
  },
  progressTrack: {
    height: 5,
    borderRadius: 999,
    backgroundColor: p.raised,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 999,
    backgroundColor: p.accent,
  },
  emptyCard: {
    alignItems: 'center',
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
    fontWeight: '700',
  },
  emptyBody: {
    color: p.secondary,
    fontSize: 13.5,
    lineHeight: 20,
    textAlign: 'center',
  },
  resultsStack: {
    gap: 14,
  },
  channelHero: {
    padding: 16,
    borderRadius: 18,
    backgroundColor: p.panel,
    borderWidth: 1,
    borderColor: p.lineStrong,
    gap: 10,
  },
  channelName: {
    color: p.text,
    fontSize: 18,
    fontWeight: '800',
    letterSpacing: -0.2,
  },
  heroPills: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  heroPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: p.raised,
    borderWidth: 1,
    borderColor: p.line,
  },
  heroPillText: {
    color: p.secondary,
    fontSize: 12,
    fontWeight: '600',
  },
  kpiGrid: {
    gap: 10,
  },
  kpiRow: {
    flexDirection: 'row',
    gap: 10,
  },
  kpiCell: {
    flex: 1,
    padding: 13,
    borderRadius: 16,
    backgroundColor: p.panel,
    borderWidth: 1,
    borderColor: p.line,
    gap: 4,
  },
  kpiLabel: {
    color: p.quiet,
    fontSize: 11.5,
    fontWeight: '600',
  },
  kpiValue: {
    color: p.text,
    fontSize: 18,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  guideToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: 14,
    backgroundColor: p.panel,
    borderWidth: 1,
    borderColor: p.line,
  },
  guideToggleText: {
    color: p.accent,
    fontSize: 13,
    fontWeight: '600',
  },
  guideCard: {
    padding: 13,
    borderRadius: 14,
    backgroundColor: p.raised,
    borderWidth: 1,
    borderColor: p.line,
  },
  guideText: {
    color: p.secondary,
    fontSize: 12.5,
    lineHeight: 19,
  },
  panel: {
    padding: 15,
    borderRadius: 18,
    backgroundColor: p.panel,
    borderWidth: 1,
    borderColor: p.line,
    gap: 11,
  },
  panelHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  panelTitle: {
    color: p.text,
    fontSize: 15,
    fontWeight: '700',
  },
  splitCard: {
    flex: 1,
    padding: 12,
    borderRadius: 14,
    backgroundColor: p.raised,
    borderWidth: 1,
    borderColor: p.line,
    gap: 4,
  },
  splitHeading: {
    color: p.quiet,
    fontSize: 12,
    fontWeight: '600',
  },
  splitCount: {
    color: p.text,
    fontSize: 16,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  splitSub: {
    color: p.accent,
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  listStack: {
    gap: 8,
  },
  slotRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: p.raised,
    borderWidth: 1,
    borderColor: p.line,
  },
  slotTime: {
    color: p.text,
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  slotMetric: {
    color: p.secondary,
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  chipSection: {
    gap: 7,
  },
  chipSectionLabel: {
    color: p.quiet,
    fontSize: 12,
    fontWeight: '600',
  },
  tagWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  wordPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: p.accentSoft,
    borderWidth: 1,
    borderColor: p.accentBorder,
  },
  wordPillText: {
    color: p.text,
    fontSize: 12,
    fontWeight: '700',
  },
  wordPillMeta: {
    color: p.accent,
    fontSize: 11.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  tagPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: p.raised,
    borderWidth: 1,
    borderColor: p.line,
  },
  tagPillText: {
    color: p.secondary,
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  patternNote: {
    color: p.quiet,
    fontSize: 12,
    lineHeight: 18,
  },
  pairCard: {
    padding: 11,
    borderRadius: 12,
    backgroundColor: p.raised,
    borderWidth: 1,
    borderColor: p.line,
    gap: 4,
  },
  pairHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  pairScore: {
    color: p.accent,
    fontSize: 11.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  pairTitle: {
    color: p.text,
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 18,
  },
  pairTitleMuted: {
    color: p.secondary,
    fontSize: 12.5,
    lineHeight: 18,
  },
  candidatesHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingTop: 4,
  },
  candidatesTitle: {
    color: p.text,
    fontSize: 16,
    fontWeight: '800',
  },
  candidateCard: {
    gap: 8,
  },
  candidateTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  candidateBadges: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  bandPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  bandText: {
    fontSize: 11.5,
    fontWeight: '700',
  },
  bandScore: {
    fontSize: 11.5,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  shortBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: p.raised,
    borderWidth: 1,
    borderColor: p.line,
  },
  shortBadgeText: {
    color: p.secondary,
    fontSize: 11,
    fontWeight: '600',
  },
  candidateRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  candidateMeta: {
    color: p.quiet,
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  candidateMultiplier: {
    color: p.accent,
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  loadMoreWrap: {
    alignItems: 'center',
    paddingVertical: 8,
  },
  loadMoreBtn: {
    paddingHorizontal: 18,
    paddingVertical: 11,
    borderRadius: 999,
    backgroundColor: p.panel,
    borderWidth: 1,
    borderColor: p.accentBorder,
  },
  loadMoreText: {
    color: p.accent,
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  pressedSoft: {
    opacity: 0.82,
  },
  faRtlText: {
    fontFamily: faFont.medium,
    writingDirection: 'rtl',
    textAlign: 'right',
  },
}));
