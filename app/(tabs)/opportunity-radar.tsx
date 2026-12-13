import { router } from 'expo-router';
import { Input, PressableFeedback } from 'heroui-native';
import { KeyRound, Radar, Search } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Platform, StyleSheet, Text, View } from 'react-native';
import { Action, Empty, ErrorText } from '@/components/scout/DeskUI';
import { VideoCard } from '@/components/scout/VideoCard';
import { VideoPlayerModal } from '@/components/scout/VideoPlayerModal';
import { SafeAreaView } from '@/components/ui/primitives/SafeAreaView';
import { getKey, useConnection } from '@/lib/scout/connection';
import { DAILY_YOUTUBE_QUOTA_LIMIT, DAILY_YOUTUBE_SEARCH_LIMIT, quotaUsageToday, useResearch } from '@/lib/scout/research-store';
import { analyzeOpportunityVideos, type OpportunityCandidate } from '@/lib/scout/opportunity';
import { apiProblem, defaultOptions, invalidKey, searchVideos, type Video } from '@/lib/scout/youtube';
import { ink } from '@/lib/scout/theme';

const QUICK_TOPICS = ['James Webb Space Telescope', 'SpaceX Starship', 'Black holes', 'Mars exploration'];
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
function bandLabel(band: OpportunityCandidate['band']): string {
  if (band === 'fire') return 'BREAKOUT';
  if (band === 'hot') return 'HIGH MOMENTUM';
  if (band === 'warm') return 'BASELINE SIGNAL';
  return 'NOT SCORED';
}
function formatTitleFormat(value: string): string {
  if (value === 'number-led') return 'Number-led';
  if (value === 'how-to') return 'How-to';
  if (value === 'personal-story') return 'Personal story';
  if (value === 'question') return 'Question';
  return 'Statement';
}
export default function OpportunityRadarScreen() {
  const configured = useConnection((state) => state.configured);
  const connectionStatus = useConnection((state) => state.status);
  const initializeConnection = useConnection((state) => state.initialize);
  const markConnection = useConnection((state) => state.mark);
  const savedVideos = useResearch((state) => state.savedVideos);
  const toggleSavedVideo = useResearch((state) => state.toggleSavedVideo);
  const recordQuotaUsage = useResearch((state) => state.recordQuotaUsage);
  const pushSearchHistory = useResearch((state) => state.pushSearchHistory);
  const [query, setQuery] = useState('James Webb Space Telescope');
  const [days, setDays] = useState(30);
  const [videos, setVideos] = useState<Video[]>([]);
  const [searched, setSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [warning, setWarning] = useState('');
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

  const analysis = useMemo(() => analyzeOpportunityVideos(videos), [videos]);
  const savedSet = useMemo(() => new Set(savedVideos.map((video) => video.id)), [savedVideos]);
  const runSearch = useCallback(async (requestedQuery = query) => {
    const cleanQuery = requestedQuery.trim();
    if (!cleanQuery || loading) return;
    const currentUsage = quotaUsageToday(useResearch.getState().quota);
    if (currentUsage.searchCalls >= DAILY_YOUTUBE_SEARCH_LIMIT) {
      setError('The daily YouTube search-call limit has been reached. Try again after it resets.');
      return;
    }
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    const requestId = ++sequenceRef.current;
    const keyRevision = useConnection.getState().revision;
    setLoading(true);
    setError('');
    setWarning('');
    setSearched(true);
    try {
      const key = (await getKey()).trim();
      if (!mountedRef.current || requestId !== sequenceRef.current) return;
      if (!key) {
        setError('Add your YouTube Data API v3 key in the YouTube Search tab first.');
        return;
      }
      if (keyRevision !== useConnection.getState().revision) return;
      const result = await searchVideos(
        cleanQuery, { ...defaultOptions, order: 'date', days, count: 50 }, key, undefined,
        controller.signal, Date.now(),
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
      if (!mountedRef.current || requestId !== sequenceRef.current) return;
      setVideos(result.items);
      setWarning(result.partiallyEnriched ? (result.enrichmentWarning ?? '') : '');
      markConnection('Connected');
      pushSearchHistory(cleanQuery);
    } catch (requestError) {
      if (!mountedRef.current || requestId !== sequenceRef.current) return;
      if (invalidKey(requestError)) markConnection('Invalid');
      setError(apiProblem(requestError));
    } finally {
      if (mountedRef.current && requestId === sequenceRef.current) {
        setLoading(false);
        controllerRef.current = null;
      }
    }
  }, [days, loading, markConnection, pushSearchHistory, query, recordQuotaUsage]);

  const handlePlay = useCallback((video: Video) => setPlaying(video), []);
  const handleClosePlayer = useCallback(() => setPlaying(null), []);
  const renderCandidate = useCallback(({ item }: { item: OpportunityCandidate }) => {
    const color = bandColor(item.band);
    return (
      <View style={styles.candidate}>
        <View style={styles.signalRow}>
          <View style={[styles.signalPill, { borderColor: color }]}>
            <Text style={[styles.signalText, { color }]}>{bandLabel(item.band)}</Text>
            {item.momentumScore !== null && <Text style={[styles.signalScore, { color }]}>{item.momentumScore.toFixed(1)}</Text>}
          </View>
          <Text style={styles.velocityText}>{item.viewsPerDay !== null ? compactCount(item.viewsPerDay) + ' views/day' : 'Velocity unavailable'}</Text>
        </View>
        <VideoCard video={item.video} saved={savedSet.has(item.video.id)} onPlay={handlePlay} onToggleSave={toggleSavedVideo} />
        <View style={styles.detailRow}>
          <Text style={styles.detailText}>{item.relativeToMedian !== null ? item.relativeToMedian.toFixed(1) + '× topic median' : 'No comparison baseline'}</Text>
          <Text style={styles.detailText}>{item.engagementRatePct !== null ? item.engagementRatePct.toFixed(2) + '% engagement' : 'Engagement unavailable'}</Text>
          <Text style={styles.detailText}>{formatTitleFormat(item.titleFormat)}</Text>
        </View>
      </View>
    );
  }, [handlePlay, savedSet, toggleSavedVideo]);

  const keyReady = configured && connectionStatus !== 'Invalid';
  const header = (
    <View style={styles.header}>
      <View style={styles.titleRow}>
        <View style={styles.titleCopy}>
          <View style={styles.headingLine}>
            <Radar size={21} color={ink.accent} strokeWidth={1.8} />
            <Text style={styles.pageTitle}>Opportunity Radar</Text>
          </View>
          <Text style={styles.subtitle}>Find fast-moving videos and compare performance within a recent topic sample.</Text>
        </View>
        <PressableFeedback accessibilityRole="button" accessibilityLabel="Configure YouTube API key in YouTube Search"
          onPress={() => router.navigate('/youtube-search')}
          style={[styles.keyPill, keyReady ? styles.keyPillReady : styles.keyPillMissing]}>
          <KeyRound size={12.5} color={keyReady ? ink.live : ink.amber} strokeWidth={2} />
          <Text style={[styles.keyPillText, { color: keyReady ? ink.live : ink.amber }]}>{keyReady ? 'API READY' : 'SET API KEY'}</Text>
        </PressableFeedback>
      </View>
      <PressableFeedback
        accessibilityRole="button"
        accessibilityLabel="Open full YouTube channel analysis"
        onPress={() => router.push('/channel-analyzer')}
        style={styles.channelAnalyzerLink}
      >
        <View style={styles.channelAnalyzerCopy}>
          <Text style={styles.channelAnalyzerTitle}>Analyze a YouTube channel</Text>
          <Text style={styles.channelAnalyzerSubtitle}>Channel metrics, upload patterns and breakout videos</Text>
        </View>
        <Text style={styles.channelAnalyzerArrow}>OPEN →</Text>
      </PressableFeedback>
      {Platform.OS === 'android' && (
        <PressableFeedback
          accessibilityRole="button"
          accessibilityLabel="Run the embedded Python YouTube research engine"
          onPress={() => router.push('/python-scout')}
          style={styles.pythonScoutLink}
        >
          <View style={styles.channelAnalyzerCopy}>
            <Text style={styles.pythonScoutTitle}>Python YouTube Scout</Text>
            <Text style={styles.channelAnalyzerSubtitle}>Run the embedded Python research engine and export an Excel workbook</Text>
          </View>
          <Text style={styles.pythonScoutArrow}>RUN →</Text>
        </PressableFeedback>
      )}
      <View style={styles.searchRow}>
        <Input aria-label="Opportunity topic" value={query} onChangeText={setQuery} editable={!loading}
          placeholder="Enter a space topic..." placeholderTextColor={ink.quiet}
          autoCapitalize="none" autoCorrect={false} returnKeyType="search"
          onSubmitEditing={() => void runSearch()} style={styles.queryInput} />
        <Action title={loading ? 'Scanning' : 'Scan'} primary busy={loading}
          disabled={!query.trim() || loading} onPress={() => void runSearch()}
          icon={<Search size={15} color={ink.black} strokeWidth={2} />} />
      </View>
      <View style={styles.periodRow}>
        {[7, 30].map((value) => {
          const active = days === value;
          return (
            <PressableFeedback key={value} isDisabled={loading} accessibilityRole="button" accessibilityState={{ selected: active, disabled: loading }}
              onPress={() => setDays(value)} style={[styles.periodChip, active && styles.periodChipActive, loading && styles.controlDisabled]}>
              <Text style={[styles.periodText, active && styles.periodTextActive]}>Last {value} days</Text>
            </PressableFeedback>
          );
        })}
      </View>
      <View style={styles.quickRow}>
        {QUICK_TOPICS.map((topic) => (
          <PressableFeedback key={topic} isDisabled={loading} accessibilityRole="button" accessibilityState={{ disabled: loading }}
            onPress={() => { setQuery(topic); void runSearch(topic); }} style={[styles.quickChip, loading && styles.controlDisabled]}>
            <Text style={styles.quickText}>{topic}</Text>
          </PressableFeedback>
        ))}
      </View>
      {!!error && <View style={styles.errorBlock}>
        <ErrorText>{error}</ErrorText>
        {!keyReady && <Action title="Open YouTube Search settings" onPress={() => router.navigate('/youtube-search')} />}
      </View>}
      {!!warning && <Text style={styles.warning}>{warning}</Text>}
      {searched && videos.length > 0 && (
        <View style={styles.summaryCard}>
          <Text style={styles.summaryTitle}>Topic sample</Text>
          <Text style={styles.summaryLine}>
            {analysis.analyzedVideos} recent videos
            {analysis.medianViews !== null ? ' · median ' + compactCount(analysis.medianViews) + ' views' : ' · view baseline unavailable'}
            {' · ' + analysis.scoredVideos + ' scored'}
          </Text>
          <Text style={styles.summaryFormats}>
            {Object.entries(analysis.titleFormats).filter((entry) => entry[1] > 0)
              .map((entry) => formatTitleFormat(entry[0]) + ': ' + entry[1]).join('  ·  ')}
          </Text>
          <Text style={styles.methodNote}>
            Scores compare videos in this result set using views/day and the topic sample median. FIRE starts at 10, HIGH MOMENTUM at 5, and BASELINE SIGNAL is below 5. These are ranking bands, not probabilities or forecasts.
          </Text>
        </View>
      )}
    </View>
  );
  return (
    <View style={styles.screen}>
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
        <FlatList
          data={analysis.candidates} keyExtractor={(item) => item.video.id} renderItem={renderCandidate}
          ListHeaderComponent={header}
          ListEmptyComponent={loading ? (
            <View style={styles.emptyLoading}><ActivityIndicator color={ink.accent} /><Text style={styles.emptyText}>Scanning recent topic videos...</Text></View>
          ) : searched ? (
            <Empty text="No recent videos with usable results were found for this topic." />
          ) : (
            <Empty text="Search a topic to find fast-moving videos, title patterns, and relative performance signals." />
          )}
          ListFooterComponent={videos.length > 0 ? (
            <Text style={styles.footerNote}>Missing or hidden metrics are not estimated. Save useful videos to your Research Library.</Text>
          ) : undefined}
          contentContainerStyle={styles.listContent} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}
        />
        <VideoPlayerModal video={playing} queue={videos.length > 0 ? videos : savedVideos}
          onSelect={setPlaying} onClose={handleClosePlayer}
          saved={playing ? savedSet.has(playing.id) : false} onToggleSave={toggleSavedVideo} />
      </SafeAreaView>
    </View>
  );
}
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: 'transparent' },
  safeArea: { flex: 1 },
  listContent: { paddingHorizontal: 14, paddingTop: 10, paddingBottom: 112 },
  header: { gap: 12, marginBottom: 12 },
  channelAnalyzerLink: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingHorizontal: 13, paddingVertical: 11, borderRadius: 15, borderWidth: 1, borderColor: ink.accentBorder, backgroundColor: 'rgba(114,230,255,0.055)' },
  channelAnalyzerCopy: { flex: 1, gap: 3 },
  channelAnalyzerTitle: { color: ink.accent, fontSize: 12, fontWeight: '800' },
  channelAnalyzerSubtitle: { color: ink.secondary, fontSize: 10, lineHeight: 14 },
  channelAnalyzerArrow: { color: ink.accent, fontSize: 9, fontWeight: '900' },
  pythonScoutLink: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, paddingHorizontal: 13, paddingVertical: 11, borderRadius: 15, borderWidth: 1, borderColor: 'rgba(107, 225, 180, 0.30)', backgroundColor: 'rgba(107, 225, 180, 0.055)' },
  pythonScoutTitle: { color: ink.live, fontSize: 12, fontWeight: '800' },
  pythonScoutArrow: { color: ink.live, fontSize: 9, fontWeight: '900' },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 },
  titleCopy: { flex: 1, gap: 7 },
  headingLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  pageTitle: { color: ink.text, fontSize: 22, fontWeight: '700', letterSpacing: -0.3 },
  subtitle: { color: ink.secondary, fontSize: 12.5, lineHeight: 18 },
  keyPill: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 9, paddingVertical: 6, borderRadius: 999, borderWidth: 1 },
  keyPillReady: { backgroundColor: 'rgba(91, 225, 170, 0.08)', borderColor: 'rgba(91, 225, 170, 0.22)' },
  keyPillMissing: { backgroundColor: 'rgba(255, 197, 91, 0.08)', borderColor: 'rgba(255, 197, 91, 0.22)' },
  keyPillText: { fontSize: 10, fontWeight: '700', letterSpacing: 0.25 },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  queryInput: { flex: 1, minWidth: 0 },
  periodRow: { flexDirection: 'row', gap: 8 },
  periodChip: { borderRadius: 999, borderWidth: 1, borderColor: ink.line, paddingHorizontal: 12, paddingVertical: 7, backgroundColor: 'rgba(255,255,255,0.025)' },
  periodChipActive: { borderColor: ink.accent, backgroundColor: 'rgba(114,230,255,0.10)' },
  periodText: { color: ink.secondary, fontSize: 11, fontWeight: '600' },
  periodTextActive: { color: ink.accent },
  controlDisabled: { opacity: 0.45 },
  quickRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7 },
  quickChip: { borderRadius: 999, borderWidth: 1, borderColor: ink.line, paddingHorizontal: 10, paddingVertical: 7, backgroundColor: 'rgba(255,255,255,0.025)' },
  quickText: { color: ink.secondary, fontSize: 11 },
  errorBlock: { gap: 8 },
  warning: { color: ink.amber, fontSize: 11.5, lineHeight: 17 },
  summaryCard: { padding: 13, borderRadius: 16, backgroundColor: 'rgba(16, 25, 42, 0.78)', borderWidth: 1, borderColor: ink.line, gap: 5 },
  summaryTitle: { color: ink.text, fontSize: 13, fontWeight: '700' },
  summaryLine: { color: ink.secondary, fontSize: 11.5, lineHeight: 17 },
  summaryFormats: { color: ink.accent, fontSize: 10.5, lineHeight: 16 },
  methodNote: { color: ink.quiet, fontSize: 10.5, lineHeight: 15 },
  signalRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 2, marginBottom: 6, gap: 8 },
  signalPill: { flexDirection: 'row', alignItems: 'center', gap: 7, paddingHorizontal: 9, paddingVertical: 5, borderRadius: 999, borderWidth: 1, backgroundColor: 'rgba(255,255,255,0.035)' },
  signalText: { fontSize: 9.5, fontWeight: '800', letterSpacing: 0.3 },
  signalScore: { fontSize: 10.5, fontWeight: '800' },
  velocityText: { color: ink.secondary, fontSize: 10.5, fontWeight: '600' },
  candidate: { marginBottom: 14 },
  detailRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, paddingHorizontal: 4, marginTop: 4 },
  detailText: { color: ink.quiet, fontSize: 10.5 },
  emptyLoading: { alignItems: 'center', justifyContent: 'center', paddingVertical: 34, gap: 10 },
  emptyText: { color: ink.secondary, fontSize: 12, textAlign: 'center' },
  footerNote: { color: ink.quiet, fontSize: 10.5, lineHeight: 16, textAlign: 'center', paddingHorizontal: 8, paddingVertical: 14 },
});
