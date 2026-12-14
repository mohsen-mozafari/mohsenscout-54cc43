import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image } from 'expo-image';
import { useFocusEffect, useRouter } from 'expo-router';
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
  StyleSheet,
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
  hasPersianScript,
  ui,
} from '@/components/scout/DeskUI';
import { VideoCard } from '@/components/scout/VideoCard';
import { VideoPlayerModal } from '@/components/scout/VideoPlayerModal';
import { goBackOrReplace } from '@/lib/navigation';
import {
  buildChannelAnalysis,
  createChannelFetchJson,
  loadChannelAnalysis,
  type ChannelAnalysis,
  type RankedChannelVideo,
} from '@/lib/scout/channel-analysis';
import { getKey, useConnection } from '@/lib/scout/connection';
import {
  currentQuotaDay,
  releaseQuotaReservation,
  tryReserveQuota,
  useResearch,
} from '@/lib/scout/research-store';
import { DAILY_YOUTUBE_QUOTA_LIMIT, quotaUsageToday } from '@/lib/scout/research-utils';
import { faFont, ink } from '@/lib/scout/theme';
import type { CollectPhase } from '@/lib/scout/vendor/tubescope/lib/collect';
import type { ScoreBand } from '@/lib/scout/vendor/openoutlier-scoring';
import { invalidKey, type Video } from '@/lib/scout/youtube';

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
  { label: '1 year', value: 365 },
];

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

function bandTone(band: RankedChannelVideo['band']) {
  if (band === 'fire') return { color: ink.live, bg: ink.liveSoft, border: ink.liveBorder };
  if (band === 'hot') return { color: ink.amber, bg: ink.amberSoft, border: ink.amberBorder };
  if (band === 'warm') return { color: ink.accent, bg: ink.accentSoft, border: ink.accentBorder };
  return { color: ink.quiet, bg: ink.raised, border: ink.line };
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
  const tone = bandTone(candidate.band);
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
          {candidate.row.viewsAvailable !== false && candidate.row.outlierScore > 0 && (
            <Text numberOfLines={1} style={styles.candidateMultiplier}>
              {candidate.row.outlierScore.toFixed(1)}× med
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
  const hasFa = hasPersianScript(title);
  return (
    <View style={styles.channelHero}>
      <Text style={[styles.channelName, hasFa && styles.faRtlText]}>
        {hasFa ? displayFaText(title) : title}
      </Text>
      <View style={styles.heroPills}>
        <View style={styles.heroPill}>
          <Users size={12} color={ink.accent} strokeWidth={2} />
          <Text numberOfLines={1} style={styles.heroPillText}>
            {subscriberCountAvailable === false
              ? 'Subs hidden'
              : `${compactCount(subscriberCount)} subs`}
          </Text>
        </View>
        <View style={styles.heroPill}>
          <Film size={12} color={ink.secondary} strokeWidth={2} />
          <Text numberOfLines={1} style={styles.heroPillText}>
            {videoCount} {videoCount === 1 ? 'upload' : 'uploads'} analyzed
          </Text>
        </View>
        {uploadsPerMonth !== null && (
          <View style={styles.heroPill}>
            <TrendingUp size={12} color={ink.live} strokeWidth={2} />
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
              : durationSplit.shorts.medianViews !== null
                ? `${compactCount(durationSplit.shorts.medianViews)} median`
                : 'No views'}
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
              : durationSplit.long.medianViews !== null
                ? `${compactCount(durationSplit.long.medianViews)} median`
                : 'No views'}
          </Text>
        </View>
      </View>
    </View>
  );
});

interface BestUploadTimesPanelProps {
  bestTimes: ChannelAnalysis['bestTimes'];
}

const BestUploadTimesPanel = memo(function BestUploadTimesPanel({
  bestTimes,
}: BestUploadTimesPanelProps) {
  if (bestTimes.length === 0) return null;
  return (
    <View style={styles.panel}>
      <View style={styles.panelHead}>
        <Clock size={15} color={ink.accent} strokeWidth={1.9} />
        <Text style={styles.panelTitle}>Best upload windows (UTC)</Text>
      </View>
      <View style={styles.listStack}>
        {bestTimes.map((slot) => (
          <View key={`${slot.day}-${slot.hourUtc}`} style={styles.slotRow}>
            <Text style={styles.slotTime}>
              {slot.day} {String(slot.hourUtc).padStart(2, '0')}:00
            </Text>
            <Text style={styles.slotMetric}>
              {compactCount(Math.round(slot.averageViews))} avg · {slot.uploadCount}{' '}
              {slot.uploadCount === 1 ? 'upload · low sample' : 'uploads'}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
});

interface TitleWordsAndTagsPanelProps {
  winningTitleWords: ChannelAnalysis['winningTitleWords'];
  topTags: ChannelAnalysis['topTags'];
  titlePatterns: ChannelAnalysis['titlePatterns'];
}

const TitleWordsAndTagsPanel = memo(function TitleWordsAndTagsPanel({
  winningTitleWords,
  topTags,
  titlePatterns,
}: TitleWordsAndTagsPanelProps) {
  if (winningTitleWords.length === 0 && topTags.length === 0) return null;
  return (
    <View style={styles.panel}>
      <View style={styles.panelHead}>
        <Hash size={15} color={ink.accent} strokeWidth={1.9} />
        <Text style={styles.panelTitle}>Title words & tags</Text>
      </View>
      {winningTitleWords.length > 0 && (
        <View style={styles.chipSection}>
          <Text style={styles.chipSectionLabel}>High-performing title words</Text>
          <View style={styles.tagWrap}>
            {winningTitleWords.slice(0, 10).map((item) => {
              const wordFa = hasPersianScript(item.word);
              return (
                <View key={item.word} style={styles.wordPill}>
                  <Text numberOfLines={1} style={[styles.wordPillText, wordFa && styles.faRtlText]}>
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
      {titlePatterns.length > 0 && (
        <Text
          style={[
            styles.patternNote,
            titlePatterns.some((p) => hasPersianScript(p)) && styles.faRtlText,
          ]}
        >
          Recurring hooks: {titlePatterns.join(' · ')}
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
  if (relatedTitlePairs.length === 0) return null;
  return (
    <View style={styles.panel}>
      <View style={styles.panelHead}>
        <Sparkles size={15} color={ink.accent} strokeWidth={1.9} />
        <Text style={styles.panelTitle}>Related title structures</Text>
      </View>
      <View style={styles.listStack}>
        {relatedTitlePairs.map((pair) => {
          const firstFa = hasPersianScript(pair.firstTitle);
          const secondFa = hasPersianScript(pair.secondTitle);
          return (
            <View key={`${pair.firstTitle}::${pair.secondTitle}`} style={styles.pairCard}>
              <View style={styles.pairHeader}>
                <Text style={styles.pairScore}>{Math.round(pair.similarity * 100)}% overlap</Text>
              </View>
              <Text numberOfLines={2} style={[styles.pairTitle, firstFa && styles.faRtlText]}>
                {firstFa ? displayFaText(pair.firstTitle) : pair.firstTitle}
              </Text>
              <Text numberOfLines={2} style={[styles.pairTitleMuted, secondFa && styles.faRtlText]}>
                {secondFa ? displayFaText(pair.secondTitle) : pair.secondTitle}
              </Text>
            </View>
          );
        })}
      </View>
    </View>
  );
});

interface ViewDistributionPanelProps {
  distribution: ChannelAnalysis['distribution'];
  maxBucket: number;
}

const ViewDistributionPanel = memo(function ViewDistributionPanel({
  distribution,
  maxBucket,
}: ViewDistributionPanelProps) {
  return (
    <View style={styles.panel}>
      <Text style={styles.panelTitle}>View distribution</Text>
      <View style={styles.listStack}>
        {distribution.map((bucket) => (
          <View key={bucket.label} style={styles.bucketRow}>
            <Text numberOfLines={1} style={styles.bucketLabel}>
              {bucket.label}
            </Text>
            <View style={styles.bucketTrack}>
              <View
                style={[
                  styles.bucketFill,
                  { width: `${Math.round((bucket.count / maxBucket) * 100)}%` },
                ]}
              />
            </View>
            <Text style={styles.bucketCount}>{bucket.count}</Text>
          </View>
        ))}
      </View>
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
  maxBucket: number;
  showMetricGuide: boolean;
  onToggleMetricGuide: () => void;
  candidates: RankedChannelVideo[];
  activeFilterCount: number;
}

const ChannelDashboard = memo(function ChannelDashboard({
  analysis,
  summaryStats,
  maxBucket,
  showMetricGuide,
  onToggleMetricGuide,
  candidates,
  activeFilterCount,
}: ChannelDashboardProps) {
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

      {/* Collapsible Metric Guide */}
      <PressableFeedback
        accessibilityRole="button"
        accessibilityState={{ expanded: showMetricGuide }}
        hitSlop={{ top: 4, bottom: 4 }}
        onPress={onToggleMetricGuide}
        style={styles.guideToggle}
      >
        <Text style={styles.guideToggleText}>How to read these metrics</Text>
        {showMetricGuide ? (
          <ChevronUp size={15} color={ink.accent} strokeWidth={2} />
        ) : (
          <ChevronDown size={15} color={ink.accent} strokeWidth={2} />
        )}
      </PressableFeedback>
      {showMetricGuide && (
        <View style={styles.guideCard}>
          <Text style={styles.guideText}>
            Median views shows a typical upload without viral spikes. Views skew compares average to
            median (above 1.5× means breakout hits drive the channel). Consistency CV measures upload
            spacing stability (lower is steadier). Breakout scores weight channel-relative views
            and engagement against subscriber scale.
          </Text>
        </View>
      )}

      {/* Shorts vs Long-Form */}
      <DurationSplitCard durationSplit={analysis.durationSplit} />

      {/* Best Upload Windows */}
      <BestUploadTimesPanel bestTimes={analysis.bestTimes} />

      {/* Winning Title Words & Top Tags */}
      <TitleWordsAndTagsPanel
        winningTitleWords={analysis.winningTitleWords}
        topTags={analysis.topTags}
        titlePatterns={analysis.titlePatterns}
      />

      {/* Related Title Structures */}
      <RelatedTitlePairsPanel relatedTitlePairs={analysis.relatedTitlePairs} />

      {/* View Distribution */}
      <ViewDistributionPanel distribution={analysis.distribution} maxBucket={maxBucket} />

      {/* Breakout Candidates Header */}
      <View style={styles.candidatesHeader}>
        <Flame size={16} color={ink.live} strokeWidth={2} />
        <Text style={styles.candidatesTitle}>
          Breakout candidates ({candidates.length}
          {activeFilterCount > 0 && candidates.length < analysis.candidates.length
            ? ` of ${analysis.candidates.length}`
            : ''}
          )
        </Text>
      </View>
    </View>
  );
});

export default function ChannelAnalyzerScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const configured = useConnection((s) => s.configured);
  const connectionStatus = useConnection((s) => s.status);
  const keyRevision = useConnection((s) => s.revision);
  const initializeConnection = useConnection((s) => s.initialize);
  const markConnection = useConnection((s) => s.mark);
  const savedVideos = useResearch((s) => s.savedVideos);
  const toggleSavedVideo = useResearch((s) => s.toggleSavedVideo);
  const recordQuotaUsage = useResearch((s) => s.recordQuotaUsage);
  const lastChannelAnalysis = useResearch((s) => s.lastChannelAnalysis);
  const setLastChannelAnalysis = useResearch((s) => s.setLastChannelAnalysis);

  const [channelInput, setChannelInput] = useState(() => lastChannelAnalysis?.input ?? '');
  const [analysis, setAnalysis] = useState<ChannelAnalysis | null>(() =>
    lastChannelAnalysis
      ? buildChannelAnalysis(lastChannelAnalysis.dataset, lastChannelAnalysis.channelId)
      : null,
  );
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<{
    fetched: number;
    total: number;
    phase: CollectPhase;
    ratio: number;
  } | null>(null);
  const [error, setError] = useState('');
  const [playingVideo, setPlayingVideo] = useState<Video | null>(null);
  const [showMetricGuide, setShowMetricGuide] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [bandFilter, setBandFilter] = useState<ChannelBandFilter>('all');
  const [lengthFilter, setLengthFilter] = useState<ChannelLengthFilter>('all');
  const [windowDays, setWindowDays] = useState<number>(0);
  const [sortMode, setSortMode] = useState<ChannelSortMode>('momentum');
  const [hydratedFrom, setHydratedFrom] = useState<number | null>(
    () => lastChannelAnalysis?.savedAt ?? null,
  );
  const [userEdited, setUserEdited] = useState(false);

  const abortRef = useRef<AbortController | null>(null);
  const runSeqRef = useRef(0);
  const mountedRef = useRef(true);
  const lastKeyRevisionRef = useRef(keyRevision);
  const savedSet = useMemo(() => new Set(savedVideos.map((video) => video.id)), [savedVideos]);

  useEffect(() => {
    if (userEdited || hydratedFrom !== null || !lastChannelAnalysis) return undefined;
    const frame = requestAnimationFrame(() => {
      if (!mountedRef.current) return;
      setHydratedFrom(lastChannelAnalysis.savedAt);
      setChannelInput(lastChannelAnalysis.input);
      setAnalysis(buildChannelAnalysis(lastChannelAnalysis.dataset, lastChannelAnalysis.channelId));
    });
    return () => cancelAnimationFrame(frame);
  }, [userEdited, hydratedFrom, lastChannelAnalysis]);

  // Only count active filtering criteria (exclude sortMode).
  const activeFilterCount =
    (bandFilter !== 'all' ? 1 : 0) + (lengthFilter !== 'all' ? 1 : 0) + (windowDays !== 0 ? 1 : 0);

  const handleResetFilters = useCallback(() => {
    setBandFilter('all');
    setLengthFilter('all');
    setWindowDays(0);
    setSortMode('momentum');
  }, []);

  const handleToggleMetricGuide = useCallback(() => {
    setShowMetricGuide((prev) => !prev);
  }, []);

  useEffect(() => {
    if (keyRevision === lastKeyRevisionRef.current) return;
    lastKeyRevisionRef.current = keyRevision;
    if (abortRef.current) {
      runSeqRef.current += 1;
      abortRef.current.abort();
      abortRef.current = null;
      setLoading(false);
      setProgress(null);
      setError('The YouTube API key changed. Run the channel scan again.');
    }
  }, [keyRevision]);

  useEffect(() => {
    mountedRef.current = true;
    void initializeConnection();
    return () => {
      mountedRef.current = false;
      runSeqRef.current += 1;
      abortRef.current?.abort();
    };
  }, [initializeConnection]);

  useFocusEffect(
    useCallback(() => {
      void initializeConnection();
    }, [initializeConnection]),
  );

  const handleCancel = useCallback(() => {
    runSeqRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    setLoading(false);
    setProgress(null);
  }, []);

  const handleAnalyze = useCallback(
    async (overrideInput?: string) => {
      const target = (overrideInput ?? channelInput).trim();
      if (!target) {
        setError('Enter a YouTube @handle, channel ID, or channel link.');
        return;
      }

      const myRunSeq = ++runSeqRef.current;
      const scanKeyRevision = useConnection.getState().revision;
      let key = '';
      try {
        key = (await getKey()).trim();
      } catch (err) {
        if (!mountedRef.current || myRunSeq !== runSeqRef.current) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Could not read the saved YouTube API key from secure storage.',
        );
        return;
      }
      if (
        !mountedRef.current ||
        myRunSeq !== runSeqRef.current ||
        useConnection.getState().revision !== scanKeyRevision
      ) {
        return;
      }
      if (!key) {
        markConnection('Not configured');
        setError('Add a YouTube Data API v3 key in YouTube Search first.');
        return;
      }

      const usage = quotaUsageToday(useResearch.getState().quota);
      if (usage.generalUnits >= DAILY_YOUTUBE_QUOTA_LIMIT) {
        setError(
          'Today’s local YouTube API unit budget is reached. Wait for the Pacific midnight reset.',
        );
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setLoading(true);
      setError('');
      setProgress(null);

      const fetchJson = createChannelFetchJson<string>(
        (units, buckets) => recordQuotaUsage(units, buckets),
        15_000,
        () => {
          if (useConnection.getState().revision !== scanKeyRevision) {
            throw new Error(
              'The YouTube API key changed during this channel scan. Run the scan again.',
            );
          }
          const reservedDay = currentQuotaDay();
          if (!tryReserveQuota('details')) {
            throw new Error('Daily YouTube API unit budget reached during channel collection.');
          }
          return reservedDay;
        },
        (reservedDay) => {
          if (reservedDay) releaseQuotaReservation('details', 1, reservedDay);
        },
      );

      try {
        const result = await loadChannelAnalysis(
          target,
          key,
          fetchJson,
          (fetched, total, phase = 'ids') => {
            if (!mountedRef.current || controller.signal.aborted) return;
            const rawFraction = total > 0 ? Math.min(1, Math.max(0, fetched / total)) : 0;
            const phaseRatio =
              phase === 'details' ? 0.46 + 0.52 * rawFraction : 0.06 + 0.4 * rawFraction;
            setProgress((prev) => ({
              fetched,
              total,
              phase,
              ratio: Math.min(1, Math.max(prev?.ratio ?? 0.06, phaseRatio)),
            }));
          },
          controller.signal,
        );
        if (
          !mountedRef.current ||
          myRunSeq !== runSeqRef.current ||
          controller.signal.aborted ||
          useConnection.getState().revision !== scanKeyRevision
        ) {
          return;
        }
        const savedAt = Date.now();
        markConnection('Connected');
        setAnalysis(result);
        setHydratedFrom(savedAt);
        setBandFilter('all');
        setLengthFilter('all');
        setWindowDays(0);
        setSortMode('momentum');
        setLastChannelAnalysis({
          input: target,
          channelId: result.channelId,
          dataset: result.dataset,
          savedAt,
        });
      } catch (err) {
        if (!mountedRef.current || myRunSeq !== runSeqRef.current || controller.signal.aborted) {
          return;
        }
        if (invalidKey(err)) markConnection('Invalid');
        const message =
          err instanceof Error ? err.message : 'Could not analyze this YouTube channel.';
        setError(message);
      } finally {
        if (
          mountedRef.current &&
          myRunSeq === runSeqRef.current &&
          abortRef.current === controller
        ) {
          setLoading(false);
          abortRef.current = null;
        }
      }
    },
    [channelInput, markConnection, recordQuotaUsage, setLastChannelAnalysis],
  );

  const handlePlay = useCallback((video: Video) => setPlayingVideo(video), []);

  const unscoredCount = useMemo(
    () => (analysis ? analysis.candidates.filter((item) => item.band === null).length : 0),
    [analysis],
  );

  const bandChoices = useMemo(
    () =>
      unscoredCount > 0
        ? [...BAND_CHOICES, { label: 'Unscored', value: 'unscored' as const }]
        : BAND_CHOICES,
    [unscoredCount],
  );

  const candidates = useMemo(() => {
    if (!analysis) return [];
    const baseMs = Date.parse(analysis.dataset.generatedAt);
    const cutoffMs =
      windowDays > 0 && Number.isFinite(baseMs) ? baseMs - windowDays * 86_400_000 : 0;
    const filtered = analysis.candidates.filter((item) => {
      if (bandFilter === 'unscored') {
        if (item.band !== null) return false;
      } else if (bandFilter !== 'all' && item.band !== bandFilter) {
        return false;
      }
      if (lengthFilter !== 'all' && item.contentType !== lengthFilter) return false;
      if (cutoffMs > 0) {
        const publishedMs = Date.parse(item.row.publishedAt);
        if (!Number.isFinite(publishedMs) || publishedMs < cutoffMs) return false;
      }
      return true;
    });
    const sorted =
      sortMode === 'momentum'
        ? filtered
        : [...filtered].sort((a, b) => {
            if (sortMode === 'velocity') {
              return (
                (b.row.viewsAvailable === false ? -1 : b.row.viewsPerDay) -
                (a.row.viewsAvailable === false ? -1 : a.row.viewsPerDay)
              );
            }
            if (sortMode === 'outlier') {
              return (
                (b.row.viewsAvailable === false ? -1 : b.row.outlierScore) -
                (a.row.viewsAvailable === false ? -1 : a.row.outlierScore)
              );
            }
            if (sortMode === 'views') {
              return (
                (b.row.viewsAvailable === false ? -1 : b.row.viewCount) -
                (a.row.viewsAvailable === false ? -1 : a.row.viewCount)
              );
            }
            if (sortMode === 'engagement') {
              return (
                (b.row.viewsAvailable === false ? -1 : b.row.engagementRate) -
                (a.row.viewsAvailable === false ? -1 : a.row.engagementRate)
              );
            }
            return (Date.parse(b.row.publishedAt) || 0) - (Date.parse(a.row.publishedAt) || 0);
          });
    return sorted;
  }, [analysis, bandFilter, lengthFilter, sortMode, windowDays]);

  const candidateItems = useMemo(() => {
    if (!analysis) return [];
    const channelTitle = analysis.dataset.channel.title;
    return candidates.map((candidate) => ({
      candidate,
      video: channelVideoToCardVideo(candidate, channelTitle),
    }));
  }, [analysis, candidates]);

  const candidateQueue = useMemo(() => candidateItems.map((item) => item.video), [candidateItems]);

  useEffect(() => {
    const urls = candidateItems
      .slice(0, 6)
      .map((item) => item.video.image)
      .filter((uri): uri is string => Boolean(uri));
    if (urls.length > 0) {
      void Image.prefetch(urls, 'memory-disk').catch(() => undefined);
    }
  }, [candidateItems]);

  const maxBucket = useMemo(
    () => Math.max(1, ...(analysis?.distribution.map((bucket) => bucket.count) ?? [1])),
    [analysis],
  );

  const progressRatio = progress ? progress.ratio : 0;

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

  const renderCandidate = useCallback(
    ({ item }: { item: { candidate: RankedChannelVideo; video: Video } }) => (
      <CandidateCard
        candidate={item.candidate}
        video={item.video}
        saved={savedSet.has(item.video.id)}
        onPlay={handlePlay}
        onToggleSave={toggleSavedVideo}
      />
    ),
    [handlePlay, savedSet, toggleSavedVideo],
  );

  const BackIcon = I18nManager.isRTL ? ArrowRight : ArrowLeft;
  const keyReady = configured && connectionStatus !== 'Invalid';

  const listHeader = useMemo(
    () => (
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
          <BarChart3 size={21} color={ink.accent} strokeWidth={1.9} />
          <Text accessibilityRole="header" style={styles.pageTitle}>
            Channel Analyzer
          </Text>
        </View>

        {/* Glass Search Capsule + Filter + Scan */}
        <View style={styles.searchRow}>
          <View style={styles.searchBox}>
            <Search size={15} color={ink.quiet} strokeWidth={2} />
            <Input
              aria-label="YouTube channel handle, ID, or URL"
              value={channelInput}
              onChangeText={(text) => {
                setUserEdited(true);
                setChannelInput(text);
              }}
              editable={!loading}
              placeholder="@handle, channel ID, or link..."
              placeholderTextColor={ink.quiet}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              onSubmitEditing={() => void handleAnalyze()}
              style={styles.queryInput}
            />
            {channelInput.length > 0 && !loading && (
              <PressableFeedback
                accessibilityRole="button"
                accessibilityLabel="Clear channel input"
                onPress={() => {
                  setUserEdited(true);
                  setChannelInput('');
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
              accessibilityLabel="Toggle video filters and sort"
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
                color={showFilters || activeFilterCount > 0 ? ink.accent : ink.secondary}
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
              accessibilityRole="button"
              accessibilityLabel="Cancel channel analysis"
              onPress={handleCancel}
              style={styles.cancelBtn}
            >
              <X size={17} color={ink.danger} strokeWidth={2.2} />
            </PressableFeedback>
          ) : (
            <PressableFeedback
              isDisabled={!channelInput.trim()}
              accessibilityRole="button"
              accessibilityLabel="Analyze channel"
              accessibilityState={{ disabled: !channelInput.trim(), busy: false }}
              onPress={() => void handleAnalyze()}
              style={[styles.scanBtn, !channelInput.trim() && styles.scanBtnDisabled]}
            >
              <Search size={17} color={ink.black} strokeWidth={2.2} />
            </PressableFeedback>
          )}
        </View>

        {/* Collapsible Video Filter & Sort Panel (inspired by YouTube Search) */}
        {showFilters && (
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
                  onPress={handleResetFilters}
                  hitSlop={10}
                  style={styles.resetBtn}
                >
                  <RotateCcw size={12} color={ink.accent} strokeWidth={2} />
                  <Text style={styles.resetText}>Reset</Text>
                </PressableFeedback>
              )}
            </View>

            <Choices
              label="Momentum band"
              choices={bandChoices}
              value={bandFilter}
              onChange={(val) => {
                setBandFilter(val);
              }}
              scrollable
            />
            <Choices
              label="Duration"
              choices={LENGTH_CHOICES}
              value={lengthFilter}
              onChange={(val) => {
                setLengthFilter(val);
              }}
              scrollable
            />
            <Choices
              label="Uploaded"
              choices={WINDOW_CHOICES}
              value={windowDays}
              onChange={(val) => {
                setWindowDays(val);
              }}
              scrollable
            />
            <Choices
              label="Sort videos"
              choices={SORT_CHOICES}
              value={sortMode}
              onChange={(val) => {
                setSortMode(val);
              }}
              scrollable
            />
          </Animated.View>
        )}

        {/* Loading Progress Card */}
        {loading && (
          <View style={styles.progressCard}>
            <View style={styles.progressTop}>
              <ActivityIndicator size="small" color={ink.accent} />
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
        )}

        {!!error && (
          <ErrorBanner
            actionLabel={
              !keyReady ? 'Open API Key Settings' : channelInput.trim() ? 'Retry' : undefined
            }
            onAction={
              !keyReady
                ? () => router.navigate({ pathname: '/youtube-search', params: { setupKey: '1' } })
                : channelInput.trim()
                  ? () => void handleAnalyze()
                  : undefined
            }
          >
            {error}
          </ErrorBanner>
        )}

        {/* Empty State */}
        {!analysis && !loading && (
          <View style={styles.emptyCard}>
            <BarChart3 size={28} color={ink.accent} strokeWidth={1.7} />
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
            maxBucket={maxBucket}
            showMetricGuide={showMetricGuide}
            onToggleMetricGuide={handleToggleMetricGuide}
            candidates={candidates}
            activeFilterCount={activeFilterCount}
          />
        )}
      </View>
    ),
    [
      BackIcon,
      activeFilterCount,
      analysis,
      bandChoices,
      bandFilter,
      candidates,
      channelInput,
      configured,
      connectionStatus,
      error,
      handleAnalyze,
      handleCancel,
      handleResetFilters,
      handleToggleMetricGuide,
      keyReady,
      lengthFilter,
      loading,
      maxBucket,
      progress,
      progressRatio,
      router,
      showFilters,
      showMetricGuide,
      sortMode,
      summaryStats,
      windowDays,
    ],
  );

  const listEmpty = useMemo(() => {
    if (analysis && activeFilterCount > 0) {
      return (
        <View style={styles.emptyCard}>
          <SlidersHorizontal size={24} color={ink.quiet} strokeWidth={1.7} />
          <Text style={styles.emptyTitle}>No videos match these filters</Text>
          <Action title="Reset filters" onPress={handleResetFilters} />
        </View>
      );
    }
    return undefined;
  }, [analysis, activeFilterCount, handleResetFilters]);

  return (
    <SafeAreaView style={styles.root} edges={['top', 'left', 'right']}>
      <CosmicBackdrop />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <FlatList
          data={candidateItems}
          keyExtractor={(item) => item.candidate.row.videoId}
          renderItem={renderCandidate}
          ListHeaderComponent={listHeader}
          ListEmptyComponent={listEmpty}
          contentContainerStyle={[
            styles.listContent,
            ui.screenFrame,
            { paddingBottom: Math.max(insets.bottom, 20) + 20 },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          removeClippedSubviews={Platform.OS === 'android'}
          initialNumToRender={4}
          maxToRenderPerBatch={5}
          updateCellsBatchingPeriod={60}
          windowSize={7}
        />
      </KeyboardAvoidingView>
      <VideoPlayerModal
        video={playingVideo}
        queue={candidateQueue.length > 0 ? candidateQueue : savedVideos}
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
    backgroundColor: ink.accentSoft,
    borderColor: ink.accentBorder,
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
    backgroundColor: ink.accent,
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
  filterPanel: {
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
    color: ink.accent,
    fontSize: 12,
    fontWeight: '700',
  },
  scanBtn: {
    width: 46,
    height: 46,
    borderRadius: 15,
    backgroundColor: ink.accent,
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
    backgroundColor: ink.dangerSoft,
    borderWidth: 1,
    borderColor: ink.dangerBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  progressCard: {
    padding: 14,
    borderRadius: 16,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.accentBorder,
    gap: 10,
  },
  progressTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  progressLabel: {
    flex: 1,
    color: ink.text,
    fontSize: 13,
    fontWeight: '600',
  },
  progressTrack: {
    height: 5,
    borderRadius: 999,
    backgroundColor: ink.raised,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 999,
    backgroundColor: ink.accent,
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
  resultsStack: {
    gap: 14,
  },
  channelHero: {
    padding: 16,
    borderRadius: 18,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.lineStrong,
    gap: 10,
  },
  channelName: {
    color: ink.text,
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
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.line,
  },
  heroPillText: {
    color: ink.secondary,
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
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.line,
    gap: 4,
  },
  kpiLabel: {
    color: ink.quiet,
    fontSize: 11.5,
    fontWeight: '600',
  },
  kpiValue: {
    color: ink.text,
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
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.line,
  },
  guideToggleText: {
    color: ink.accent,
    fontSize: 13,
    fontWeight: '600',
  },
  guideCard: {
    padding: 13,
    borderRadius: 14,
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.line,
  },
  guideText: {
    color: ink.secondary,
    fontSize: 12.5,
    lineHeight: 19,
  },
  panel: {
    padding: 15,
    borderRadius: 18,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.line,
    gap: 11,
  },
  panelHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  panelTitle: {
    color: ink.text,
    fontSize: 15,
    fontWeight: '700',
  },
  splitCard: {
    flex: 1,
    padding: 12,
    borderRadius: 14,
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.line,
    gap: 4,
  },
  splitHeading: {
    color: ink.quiet,
    fontSize: 12,
    fontWeight: '600',
  },
  splitCount: {
    color: ink.text,
    fontSize: 16,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  splitSub: {
    color: ink.accent,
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
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.line,
  },
  slotTime: {
    color: ink.text,
    fontSize: 13,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  slotMetric: {
    color: ink.secondary,
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  chipSection: {
    gap: 7,
  },
  chipSectionLabel: {
    color: ink.quiet,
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
    backgroundColor: ink.accentSoft,
    borderWidth: 1,
    borderColor: ink.accentBorder,
  },
  wordPillText: {
    color: ink.text,
    fontSize: 12,
    fontWeight: '700',
  },
  wordPillMeta: {
    color: ink.accent,
    fontSize: 11.5,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  tagPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.line,
  },
  tagPillText: {
    color: ink.secondary,
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  patternNote: {
    color: ink.quiet,
    fontSize: 12,
    lineHeight: 18,
  },
  pairCard: {
    padding: 11,
    borderRadius: 12,
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.line,
    gap: 4,
  },
  pairHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  pairScore: {
    color: ink.accent,
    fontSize: 11.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  pairTitle: {
    color: ink.text,
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 18,
  },
  pairTitleMuted: {
    color: ink.secondary,
    fontSize: 12.5,
    lineHeight: 18,
  },
  bucketRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  bucketLabel: {
    width: 82,
    color: ink.secondary,
    fontSize: 11.5,
    fontVariant: ['tabular-nums'],
  },
  bucketTrack: {
    flex: 1,
    height: 8,
    borderRadius: 999,
    backgroundColor: ink.raised,
    overflow: 'hidden',
  },
  bucketFill: {
    height: '100%',
    borderRadius: 999,
    backgroundColor: ink.accent,
  },
  bucketCount: {
    width: 28,
    textAlign: 'right',
    color: ink.text,
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  candidatesHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingTop: 4,
  },
  candidatesTitle: {
    color: ink.text,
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
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.line,
  },
  shortBadgeText: {
    color: ink.secondary,
    fontSize: 11,
    fontWeight: '600',
  },
  candidateRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  candidateMeta: {
    color: ink.quiet,
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  candidateMultiplier: {
    color: ink.accent,
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  faRtlText: {
    fontFamily: faFont.medium,
    writingDirection: 'rtl',
    textAlign: 'right',
  },
});
