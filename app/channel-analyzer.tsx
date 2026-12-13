import { ArrowLeft, ArrowRight, BarChart3, ScanSearch } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, I18nManager, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { PressableFeedback } from 'heroui-native';
import { VideoCard } from '@/components/scout/VideoCard';
import { VideoPlayerModal } from '@/components/scout/VideoPlayerModal';
import { SafeAreaView } from '@/components/ui/primitives/SafeAreaView';
import { goBackOrReplace } from '@/lib/navigation';
import { getKey, useConnection } from '@/lib/scout/connection';
import { DAILY_YOUTUBE_QUOTA_LIMIT, quotaUsageToday, useResearch } from '@/lib/scout/research-store';
import {
  createChannelFetchJson,
  loadChannelAnalysis,
  type ChannelAnalysis,
  type RankedChannelVideo,
} from '@/lib/scout/channel-analysis';
import { TimeoutError } from '@/lib/scout/network';
import type { Video } from '@/lib/scout/youtube';
import { ink } from '@/lib/scout/theme';

function compactCount(value: number): string {
  if (!Number.isFinite(value)) return '—';
  if (value >= 1_000_000_000) return (value / 1_000_000_000).toFixed(1) + 'B';
  if (value >= 1_000_000) return (value / 1_000_000).toFixed(1) + 'M';
  if (value >= 1_000) return (value / 1_000).toFixed(1) + 'K';
  return Math.round(value).toString();
}

function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const remainder = safe % 60;
  return hours > 0
    ? hours + ':' + String(minutes).padStart(2, '0') + ':' + String(remainder).padStart(2, '0')
    : minutes + ':' + String(remainder).padStart(2, '0');
}

function toScoutVideo(row: RankedChannelVideo['row'], channelName: string): Video {
  const stats: Video['stats'] = [];
  if (row.viewsAvailable !== false) stats.push({ label: 'views', count: String(row.viewCount) });
  if (row.likesAvailable !== false) stats.push({ label: 'likes', count: String(row.likeCount) });
  if (row.commentsAvailable !== false) stats.push({ label: 'comments', count: String(row.commentCount) });
  return {
    id: row.videoId,
    title: row.title,
    description: row.description ?? '',
    channel: channelName,
    date: row.publishedAt,
    image: row.thumbnail || undefined,
    duration: formatDuration(row.durationSeconds),
    isHd: row.definition === 'hd',
    hasCaptions: row.caption,
    stats,
  };
}

function errorMessage(error: unknown): string {
  if (error instanceof TimeoutError) {
    return 'YouTube took too long to respond. Check your connection and try again.';
  }
  const message = error instanceof Error ? error.message : String(error);
  if (/quotaExceeded|quota.*exhaust|dailyLimit/i.test(message)) {
    return 'YouTube API quota is exhausted. Try again after it resets.';
  }
  if (/API key|keyInvalid|forbidden|permission_denied|HTTP 401/i.test(message)) {
    return 'YouTube rejected this API key or its restrictions. Check the key in YouTube Search settings.';
  }
  if (/not found/i.test(message)) {
    return 'The channel was not found or does not expose public channel data.';
  }
  return message || 'Channel analysis failed. Check your connection and try again.';
}

export default function ChannelAnalyzerScreen() {
  const initializeConnection = useConnection((state) => state.initialize);
  const markConnection = useConnection((state) => state.mark);
  const savedVideos = useResearch((state) => state.savedVideos);
  const toggleSavedVideo = useResearch((state) => state.toggleSavedVideo);
  const recordQuotaUsage = useResearch((state) => state.recordQuotaUsage);
  const quota = useResearch((state) => state.quota);
  const [input, setInput] = useState('');
  const [analysis, setAnalysis] = useState<ChannelAnalysis | null>(null);
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState({ fetched: 0, total: 0 });
  const [error, setError] = useState('');
  const [playing, setPlaying] = useState<Video | null>(null);
  const mountedRef = useRef(true);
  const sequenceRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);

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

  const candidateVideos = useMemo(
    () => (analysis?.candidates ?? []).slice(0, 20).map((item) => toScoutVideo(item.row, analysis?.dataset.channel.title ?? '')),
    [analysis],
  );
  const savedSet = useMemo(() => new Set(savedVideos.map((video) => video.id)), [savedVideos]);

  const runAnalysis = useCallback(async () => {
    const cleanInput = input.trim();
    if (!cleanInput || loading) return;
    const quotaToday = quotaUsageToday(quota).generalUnits;
    if (quotaToday >= DAILY_YOUTUBE_QUOTA_LIMIT) {
      setError('The daily YouTube API quota has been reached. Try again after it resets.');
      return;
    }
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const requestId = ++sequenceRef.current;
    const keyRevision = useConnection.getState().revision;
    setLoading(true);
    setError('');
    setProgress({ fetched: 0, total: 0 });
    setAnalysis(null);
    try {
      const apiKey = (await getKey()).trim();
      if (!mountedRef.current || requestId !== sequenceRef.current) return;
      if (!apiKey) {
        setError('Add your YouTube Data API v3 key in the YouTube Search tab first.');
        return;
      }
      if (keyRevision !== useConnection.getState().revision) return;
      const fetchJson = createChannelFetchJson(
        (units, buckets) => recordQuotaUsage(units, buckets),
        15_000,
        () => {
          if (keyRevision !== useConnection.getState().revision) {
            throw new Error('The YouTube API key changed during this scan. Run the analysis again.');
          }
          const latestUsage = quotaUsageToday(useResearch.getState().quota);
          if (latestUsage.generalUnits >= DAILY_YOUTUBE_QUOTA_LIMIT) {
            throw new Error('YouTube API quota is exhausted.');
          }
        },
      );
      const result = await loadChannelAnalysis(
        cleanInput,
        apiKey,
        fetchJson,
        (fetched, total) => {
          if (mountedRef.current && requestId === sequenceRef.current) setProgress({ fetched, total });
        },
        controller.signal,
      );
      if (!mountedRef.current || requestId !== sequenceRef.current) return;
      if (keyRevision !== useConnection.getState().revision) {
        setError('The YouTube API key changed during this scan. Run the analysis again.');
        return;
      }
      setAnalysis(result);
      markConnection('Connected');
    } catch (requestError) {
      if (!mountedRef.current || requestId !== sequenceRef.current) return;
      const message = errorMessage(requestError);
      if (/API key|keyInvalid|forbidden|permission_denied|HTTP 401/i.test(message)) markConnection('Invalid');
      setError(message);
    } finally {
      if (mountedRef.current && requestId === sequenceRef.current) {
        setLoading(false);
        controllerRef.current = null;
      }
    }
  }, [input, loading, markConnection, quota, recordQuotaUsage]);

  const handlePlay = useCallback((video: Video) => setPlaying(video), []);
  const closePlayer = useCallback(() => setPlaying(null), []);
  const channel = analysis?.dataset.channel;
  const summary = analysis?.dataset.summary;
  const hasPublicViewCounts = analysis?.dataset.videos.some((row) => row.viewsAvailable !== false) ?? false;
  const hasShortViewCounts = analysis?.dataset.videos.some(
    (row) => row.durationSeconds > 0 && row.durationSeconds <= 180 && row.viewsAvailable !== false,
  ) ?? false;
  const hasLongViewCounts = analysis?.dataset.videos.some(
    (row) => row.durationSeconds > 180 && row.viewsAvailable !== false,
  ) ?? false;

  return (
    <View style={styles.screen}>
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right', 'bottom']}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <PressableFeedback
            onPress={() => goBackOrReplace('/(tabs)/opportunity-radar')}
            accessibilityRole="button"
            hitSlop={10}
            style={styles.backButton}
          >
            {I18nManager.isRTL ? (
              <ArrowRight size={17} color={ink.secondary} />
            ) : (
              <ArrowLeft size={17} color={ink.secondary} />
            )}
            <Text style={styles.backText}>Back to Opportunity Radar</Text>
          </PressableFeedback>
          <View style={styles.heading}>
            <View style={styles.titleLine}>
              <BarChart3 size={22} color={ink.accent} />
              <Text style={styles.title}>Channel Analyzer</Text>
            </View>
            <Text style={styles.subtitle}>Original TubeScope channel collection and reporting modules, ranked with the original OpenOutlier scoring and title-similarity core.</Text>
          </View>
          <View style={styles.form}>
            <Text style={styles.inputLabel}>YouTube channel ID, /channel/ URL, or @handle</Text>
            <TextInput
              value={input}
              onChangeText={setInput}
              onSubmitEditing={() => void runAnalysis()}
              editable={!loading}
              placeholder="UC… or https://youtube.com/@NASA"
              placeholderTextColor={ink.quiet}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              style={styles.input}
            />
            <PressableFeedback
              onPress={() => {
                if (!input.trim() || loading) return;
                void runAnalysis();
              }}
              accessibilityRole="button"
              style={[styles.scanButton, (!input.trim() || loading) && styles.disabled]}
            >
              {loading ? <ActivityIndicator size="small" color={ink.black} /> : <ScanSearch size={16} color={ink.black} />}
              <Text style={styles.scanButtonText}>{loading ? 'Analyzing…' : 'Analyze last 200 uploads'}</Text>
            </PressableFeedback>
            <Text style={styles.quotaNote}>Fetches up to 200 recent public uploads. Channel, playlist and video-list requests are counted in the existing YouTube quota tracker. No external backend.</Text>
          </View>
          {loading && (
            <View style={styles.progressCard}>
              <ActivityIndicator color={ink.accent} />
              <Text style={styles.progressText}>
                {progress.total > 0 ? 'Fetched ' + compactCount(progress.fetched) + ' of ' + compactCount(progress.total) + ' videos' : 'Loading public channel data…'}
              </Text>
            </View>
          )}
          {!!error && (
            <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>
              {error}
            </Text>
          )}
          {analysis && channel && summary && (
            <View style={styles.results}>
              <View style={styles.channelCard}>
                <Text style={styles.channelName}>{channel.title}</Text>
                <Text style={styles.channelMeta}>
                  {channel.subscriberCountAvailable === false ? 'Hidden' : compactCount(channel.subscriberCount)} subscribers · {channel.videoCountAvailable === false ? 'Unavailable' : compactCount(channel.videoCount)} uploads · {analysis.dataset.videos.length} analyzed
                </Text>
                <Text style={styles.channelDescription}>
                  Analysis covers up to the latest 200 public uploads, not the channel’s lifetime totals. Subscriber numbers may be hidden by the channel owner.
                </Text>
              </View>
              <View style={styles.metricGrid}>
                <Metric label="Median views" value={hasPublicViewCounts ? compactCount(summary.medianViews) : 'Not available'} />
                <Metric label="Mean views" value={hasPublicViewCounts ? compactCount(summary.meanViews) : 'Not available'} />
                <Metric label="Total views in sample" value={hasPublicViewCounts ? compactCount(summary.totalViews) : 'Not available'} />
                <Metric label="Upload pace" value={analysis.uploadsPerMonth === null ? 'Not enough data' : analysis.uploadsPerMonth.toFixed(1) + '/month'} />
                <Metric label="Mean / median" value={analysis.viewsSkew === null ? 'Not enough data' : analysis.viewsSkew.toFixed(2) + '×'} />
                <Metric label="Consistency CV" value={analysis.consistencyCV === null ? 'Not enough data' : analysis.consistencyCV.toFixed(2)} />
              </View>
              <Section title="How to read the channel metrics">
                <Text style={styles.bodyText}>Median views is the middle result in this sample: half the analyzed uploads have more views and half have fewer.</Text>
                <Text style={styles.bodyText}>Mean ÷ median compares the average with the middle video. A much higher average usually means a few hits are pulling the average upward.</Text>
                <Text style={styles.bodyText}>Consistency CV is standard deviation ÷ mean. Lower values mean view counts are more tightly grouped; higher values mean wider variation. It is not a quality score.</Text>
                <Text style={styles.bodyText}>Upload pace is estimated from the time span between sampled uploads. With fewer than two distinct upload dates, it is shown as unavailable.</Text>
                <Text style={styles.bodyText}>All sample totals below refer to up to 200 recent uploads, not the channel’s lifetime performance.</Text>
              </Section>
              <Section title="Video length comparison">
                <Text style={styles.bodyText}>3 minutes or less: {analysis.durationSplit.shorts.count} short-length candidates · median {analysis.durationSplit.shorts.count === 0 ? '—' : hasShortViewCounts ? compactCount(analysis.durationSplit.shorts.medianViews) : 'Not available'} views</Text>
                <Text style={styles.bodyText}>Longer than 3 minutes: {analysis.durationSplit.long.count} videos · median {analysis.durationSplit.long.count === 0 ? '—' : hasLongViewCounts ? compactCount(analysis.durationSplit.long.medianViews) : 'Not available'} views</Text>
                <Text style={styles.bodyText}>Length alone cannot confirm a YouTube Short. The public data used here does not reliably establish the video’s vertical format.</Text>
              </Section>
              <Section title="Observed upload times with higher average views">
                <Text style={styles.bodyText}>These are historical averages, not guaranteed best publishing times. Times are UTC; check the upload count before drawing a conclusion.</Text>
                {analysis.bestTimes.length === 0
                  ? <Text style={styles.bodyText}>Not enough public view data to compare upload times.</Text>
                  : analysis.bestTimes.map((slot) => (
                    <Text key={slot.day + slot.hourUtc} style={styles.bodyText}>
                      {slot.day} · {String(slot.hourUtc).padStart(2, '0')}:00 UTC · {compactCount(slot.averageViews)} average views · {slot.uploadCount} uploads{slot.uploadCount < 3 ? ' (small sample)' : ''}
                    </Text>
                  ))}
              </Section>
              <Section title="Tags and title patterns">
                <Text style={styles.microHeading}>Most-used tags</Text>
                <Text style={styles.bodyText}>How often creators used each tag in this sample; frequency does not prove that a tag caused higher views.</Text>
                <Text style={styles.bodyText}>{analysis.topTags.length ? analysis.topTags.map((tag) => tag.tag + ' (' + tag.count + ')').join(' · ') : 'Tags are not publicly available for these videos.'}</Text>
                <Text style={styles.microHeading}>Words in the highest relative-view titles</Text>
                <Text style={styles.bodyText}>Words that appear most often among the 15 videos with the highest views-to-median ratio.</Text>
                <Text style={styles.bodyText}>{analysis.winningTitleWords.length ? analysis.winningTitleWords.map((word) => word.word + ' (' + word.count + ')').join(' · ') : 'No title-word pattern detected.'}</Text>
                <Text style={styles.microHeading}>Repeated title terms</Text>
                <Text style={styles.bodyText}>Common title words across the sample, not automatically a winning formula.</Text>
                <Text style={styles.bodyText}>{analysis.titlePatterns.length ? analysis.titlePatterns.join(' · ') : 'No repeated title terms detected.'}</Text>
              </Section>
              <Section title="Related title structures">
                <Text style={styles.bodyText}>Similarity is based on shared meaningful words (token overlap), not AI understanding of the title’s meaning.</Text>
                {analysis.relatedTitlePairs.length === 0
                  ? <Text style={styles.bodyText}>No strong title-similarity pairs among the top 20 results.</Text>
                  : analysis.relatedTitlePairs.slice(0, 5).map((pair) => (
                    <View key={pair.firstTitle + '::' + pair.secondTitle} style={styles.pairCard}>
                      <Text style={styles.pairText}>{pair.firstTitle}</Text>
                      <Text style={styles.pairScore}>{Math.round(pair.similarity * 100)}% token overlap</Text>
                      <Text style={styles.pairText}>{pair.secondTitle}</Text>
                    </View>
                  ))}
              </Section>
              <Section title="View distribution">
                <Text style={styles.bodyText}>Each bar shows how many sampled uploads fall into that view range. The ranges are logarithmic so smaller and larger channels of views can both be seen.</Text>
                {analysis.distribution.length === 0
                  ? <Text style={styles.bodyText}>No public view counts were available for the distribution.</Text>
                  : analysis.distribution.map((bucket) => {
                    const maxCount = Math.max(1, ...analysis.distribution.map((item) => item.count));
                    const width = Math.max(2, (bucket.count / maxCount) * 100);
                    return (
                      <View key={bucket.label} style={styles.distributionRow}>
                        <Text style={styles.distributionRange}>{bucket.label}</Text>
                        <View style={styles.distributionTrack}>
                          <View style={[styles.distributionFill, { width: width + '%' }]} />
                        </View>
                        <Text style={styles.distributionCount}>{bucket.count}</Text>
                      </View>
                    );
                  })}
              </Section>
              <Section title="How the breakout score works">
                <Text style={styles.bodyText}>Outlier ratio = a video’s views ÷ the sample median. A value of 2× means twice the median views in this channel sample.</Text>
                <Text style={styles.bodyText}>Momentum combines that ratio, average views per day and a channel-size adjustment. It is a ranking aid, not a percentage, probability or forecast.</Text>
                <Text style={styles.bodyText}>FIRE starts at 10 points, HOT at 5 points, and WARM is below 5. These are upstream score bands, not guarantees of future growth.</Text>
                <Text style={styles.bodyText}>Videos with hidden public view counts or a zero sample median are not scored.</Text>
              </Section>
              <Section title="Breakout candidates">
                {analysis.candidates.slice(0, 20).map((candidate) => {
                  const video = toScoutVideo(candidate.row, channel.title);
                  return (
                    <View key={candidate.row.videoId} style={styles.candidate}>
                      <View style={styles.candidateHeader}>
                        <Text style={styles.candidateScore}>
                          {candidate.band === null || candidate.momentumScore === null
                            ? 'NOT SCORED · Public view data unavailable'
                            : candidate.band.toUpperCase() + ' · ' + candidate.momentumScore.toFixed(2)}
                        </Text>
                        <Text style={styles.candidateMeta}>
                          {candidate.row.viewsAvailable === false
                            ? 'Public view count unavailable'
                            : candidate.row.outlierScore.toFixed(1) + '× sample median · ' + compactCount(candidate.row.viewsPerDay) + ' views/day · ' + (candidate.contentType === 'unknown' ? 'duration unavailable' : candidate.contentType)}
                        </Text>
                      </View>
                      <VideoCard
                        video={video}
                        saved={savedSet.has(video.id)}
                        onPlay={handlePlay}
                        onToggleSave={toggleSavedVideo}
                      />
                    </View>
                  );
                })}
              </Section>
            </View>
          )}
        </ScrollView>
        <VideoPlayerModal
          video={playing}
          queue={candidateVideos}
          onSelect={setPlaying}
          onClose={closePlayer}
          saved={playing ? savedSet.has(playing.id) : false}
          onToggleSave={toggleSavedVideo}
        />
      </SafeAreaView>
    </View>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.metricCard}>
      <Text style={styles.metricLabel}>{label}</Text>
      <Text style={styles.metricValue}>{value}</Text>
    </View>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: 'transparent' },
  safeArea: { flex: 1 },
  content: { paddingHorizontal: 14, paddingTop: 10, paddingBottom: 36, gap: 13 },
  backButton: { flexDirection: 'row', alignItems: 'center', gap: 7, alignSelf: 'flex-start', minHeight: 44, paddingVertical: 8 },
  backText: { color: ink.secondary, fontSize: 12, fontWeight: '600' },
  heading: { gap: 7 },
  titleLine: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  title: { color: ink.text, fontSize: 23, fontWeight: '800', letterSpacing: -0.5 },
  subtitle: { color: ink.secondary, fontSize: 12, lineHeight: 18 },
  form: { padding: 14, borderRadius: 18, borderWidth: 1, borderColor: ink.line, backgroundColor: ink.panel, gap: 10 },
  inputLabel: { color: ink.text, fontSize: 11, fontWeight: '700' },
  input: { minHeight: 44, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: ink.lineStrong, color: ink.text, backgroundColor: 'rgba(255,255,255,0.035)', fontSize: 13 },
  scanButton: { minHeight: 42, borderRadius: 999, backgroundColor: ink.accent, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 16 },
  scanButtonText: { color: ink.black, fontSize: 12, fontWeight: '800' },
  disabled: { opacity: 0.45 },
  quotaNote: { color: ink.quiet, fontSize: 10.5, lineHeight: 15 },
  progressCard: { padding: 15, borderRadius: 15, backgroundColor: ink.panel, borderWidth: 1, borderColor: ink.line, alignItems: 'center', gap: 9 },
  progressText: { color: ink.secondary, fontSize: 11.5 },
  error: { color: ink.danger, fontSize: 12, lineHeight: 18 },
  results: { gap: 12 },
  channelCard: { padding: 15, borderRadius: 18, borderWidth: 1, borderColor: ink.line, backgroundColor: ink.panel, gap: 5 },
  channelName: { color: ink.text, fontSize: 17, fontWeight: '800' },
  channelMeta: { color: ink.accent, fontSize: 11, fontWeight: '700' },
  channelDescription: { color: ink.quiet, fontSize: 10.5, lineHeight: 15 },
  metricGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  metricCard: { width: '48%', minHeight: 70, padding: 11, borderRadius: 14, borderWidth: 1, borderColor: ink.line, backgroundColor: ink.panel, justifyContent: 'center', gap: 5 },
  metricLabel: { color: ink.quiet, fontSize: 10 },
  metricValue: { color: ink.text, fontSize: 17, fontWeight: '800' },
  section: { padding: 14, borderRadius: 17, borderWidth: 1, borderColor: ink.line, backgroundColor: ink.panel, gap: 8 },
  sectionTitle: { color: ink.text, fontSize: 13.5, fontWeight: '800' },
  bodyText: { color: ink.secondary, fontSize: 11, lineHeight: 17 },
  microHeading: { color: ink.accent, fontSize: 10.5, fontWeight: '700', marginTop: 4 },
  pairCard: { gap: 4, padding: 9, borderRadius: 10, backgroundColor: 'rgba(255,255,255,0.025)' },
  pairText: { color: ink.secondary, fontSize: 10.5, lineHeight: 15 },
  pairScore: { color: ink.amber, fontSize: 10, fontWeight: '800' },
  candidate: { gap: 5, marginTop: 8 },
  candidateHeader: { gap: 3, paddingHorizontal: 4 },
  candidateScore: { color: ink.live, fontSize: 10.5, fontWeight: '900' },
  candidateMeta: { color: ink.quiet, fontSize: 10 },
  distributionRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  distributionRange: { width: 98, color: ink.secondary, fontSize: 10 },
  distributionTrack: { flex: 1, height: 8, borderRadius: 999, overflow: 'hidden', backgroundColor: 'rgba(255,255,255,0.07)' },
  distributionFill: { height: 8, borderRadius: 999, backgroundColor: ink.accent },
  distributionCount: { width: 24, textAlign: 'right', color: ink.text, fontSize: 10, fontWeight: '700' },
});
