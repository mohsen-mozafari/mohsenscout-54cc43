import { PressableFeedback } from 'heroui-native';
import { ArrowLeft, ArrowRight, FileSpreadsheet, Play, Share2 } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, I18nManager, StyleSheet, Text, TextInput, View } from 'react-native';
import { VideoCard } from '@/components/scout/VideoCard';
import { VideoPlayerModal } from '@/components/scout/VideoPlayerModal';
import { SafeAreaView } from '@/components/ui/primitives/SafeAreaView';
import { goBackOrReplace } from '@/lib/navigation';
import { getKey, useConnection } from '@/lib/scout/connection';
import {
  DAILY_YOUTUBE_QUOTA_LIMIT,
  DAILY_YOUTUBE_SEARCH_LIMIT,
  quotaUsageToday,
  useResearch,
} from '@/lib/scout/research-store';
import {
  runAndroidPythonScout,
  shareAndroidPythonWorkbook,
  type AndroidPythonScoutResponse,
} from '@/lib/scout/python-scout';
import type { Video } from '@/lib/scout/youtube';
import { ink } from '@/lib/scout/theme';

function stringValue(row: Record<string, unknown>, key: string): string {
  const value = row[key];
  return typeof value === 'string' || typeof value === 'number' ? String(value) : '';
}

function durationLabel(value: string): string {
  const seconds = Number(value);
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  const safe = Math.floor(seconds);
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const remainder = safe % 60;
  return hours > 0
    ? hours + ':' + String(minutes).padStart(2, '0') + ':' + String(remainder).padStart(2, '0')
    : minutes + ':' + String(remainder).padStart(2, '0');
}

function formatCount(value: string): string {
  const count = Number(value);
  return Number.isFinite(count) ? Math.round(count).toLocaleString() : value;
}

function toScoutVideo(row: Record<string, unknown>): Video {
  const stats = ([
    ['views', 'Views'],
    ['likes', 'Likes'],
    ['comments', 'Comments'],
  ] as const).flatMap(([label, key]) => {
    const value = stringValue(row, key);
    return value ? [{ label, count: formatCount(value) }] : [];
  });
  const image = stringValue(row, 'Thumbnail');
  const hd = stringValue(row, 'HD').toLowerCase();
  const captions = stringValue(row, 'Captions').toLowerCase();
  return {
    id: stringValue(row, 'Video ID'),
    title: stringValue(row, 'Title') || 'Untitled YouTube video',
    description: stringValue(row, 'Description'),
    channel: stringValue(row, 'Creator') || stringValue(row, 'Handle') || 'Unknown creator',
    date: stringValue(row, 'Published'),
    image: image.startsWith('https://') || image.startsWith('http://') ? image : undefined,
    duration: durationLabel(stringValue(row, 'Duration s')),
    isHd: hd === 'yes',
    hasCaptions: captions === 'yes',
    stats,
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Python Scout could not complete this scan.';
}

export default function PythonScoutScreen() {
  const initializeConnection = useConnection((state) => state.initialize);
  const savedVideos = useResearch((state) => state.savedVideos);
  const toggleSavedVideo = useResearch((state) => state.toggleSavedVideo);
  const recordQuotaUsage = useResearch((state) => state.recordQuotaUsage);
  const [topic, setTopic] = useState('James Webb Space Telescope');
  const [loading, setLoading] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<AndroidPythonScoutResponse | null>(null);
  const [playing, setPlaying] = useState<Video | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    void initializeConnection();
    return () => {
      mountedRef.current = false;
    };
  }, [initializeConnection]);

  const videos = useMemo(
    () => (result?.rows ?? []).map(toScoutVideo).filter((video) => video.id.length > 0),
    [result],
  );
  const savedSet = useMemo(() => new Set(savedVideos.map((video) => video.id)), [savedVideos]);

  const runAnalysis = useCallback(async () => {
    const cleanTopic = topic.trim();
    if (!cleanTopic || loading) return;

    const currentUsage = quotaUsageToday(useResearch.getState().quota);
    if (currentUsage.searchCalls >= DAILY_YOUTUBE_SEARCH_LIMIT) {
      setError('The daily YouTube search-call quota has been reached. Try again after it resets.');
      return;
    }
    if (currentUsage.generalUnits + 3 > DAILY_YOUTUBE_QUOTA_LIMIT) {
      setError('Not enough YouTube API quota remains for a full Python Scout scan.');
      return;
    }

    setLoading(true);
    setError('');
    setResult(null);
    try {
      const key = (await getKey()).trim();
      if (!mountedRef.current) return;
      if (!key) {
        setError('Add your YouTube Data API v3 key in YouTube Search settings first.');
        return;
      }
      const response = await runAndroidPythonScout(cleanTopic, key, {
        maxResults: 50,
        since: 'week',
        length: 'any',
        sort: 'breakout',
      });
      if (response.quota.searchCalls > 0 || response.quota.generalUnits > 0) {
        recordQuotaUsage(response.quota.generalUnits, {
          searchRequests: response.quota.searchCalls,
          detailRequests: response.quota.generalUnits,
        });
      }
      if (!mountedRef.current) return;
      if (!response.ok) {
        setError(response.error || 'Python Scout could not complete this scan.');
        return;
      }
      setResult(response);
      if (response.rows.length === 0) {
        setError('No matching videos were returned for this topic and time filter.');
      }
    } catch (requestError) {
      if (mountedRef.current) setError(errorMessage(requestError));
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [loading, recordQuotaUsage, topic]);

  const shareWorkbook = useCallback(async () => {
    const fileName = result?.workbookFileName;
    if (!fileName || sharing) return;
    setSharing(true);
    setError('');
    try {
      await shareAndroidPythonWorkbook(fileName);
    } catch (shareError) {
      if (mountedRef.current) setError(errorMessage(shareError));
    } finally {
      if (mountedRef.current) setSharing(false);
    }
  }, [result, sharing]);

  const header = (
    <View style={styles.header}>
      <PressableFeedback
        onPress={() => goBackOrReplace('/(tabs)/opportunity-radar')}
        accessibilityRole="button"
        hitSlop={10}
        style={styles.backButton}
      >
        {I18nManager.isRTL ? (
          <ArrowRight size={16} color={ink.secondary} />
        ) : (
          <ArrowLeft size={16} color={ink.secondary} />
        )}
        <Text style={styles.backText}>Back to Opportunity Radar</Text>
      </PressableFeedback>
      <View style={styles.titleBlock}>
        <Text style={styles.title}>Python YouTube Scout</Text>
        <Text style={styles.subtitle}>
          The original Python research engine runs inside Android. Search results are ranked locally and exported to an Excel workbook.
        </Text>
      </View>
      <View style={styles.panel}>
        <Text style={styles.label}>Search topic</Text>
        <TextInput
          value={topic}
          onChangeText={setTopic}
          onSubmitEditing={() => void runAnalysis()}
          editable={!loading}
          placeholder="e.g. James Webb discoveries"
          placeholderTextColor={ink.quiet}
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          style={styles.input}
        />
        <PressableFeedback
          accessibilityRole="button"
          accessibilityState={{ disabled: loading || !topic.trim() }}
          isDisabled={loading || !topic.trim()}
          onPress={() => void runAnalysis()}
          style={[styles.runButton, (loading || !topic.trim()) && styles.disabled]}
        >
          {loading ? <ActivityIndicator size="small" color={ink.black} /> : <Play size={15} color={ink.black} />}
          <Text style={styles.runText}>{loading ? 'Running Python engine…' : 'Run Python research scan'}</Text>
        </PressableFeedback>
        <Text style={styles.note}>
          Up to 50 recent videos · Last 7 days · Breakout ranking · YouTube API quota is tracked in the app.
        </Text>
      </View>
      {result && (
        <View style={styles.resultPanel}>
          <View style={styles.resultTitleRow}>
            <View style={styles.resultTitleCopy}>
              <Text style={styles.resultTitle}>Research results</Text>
              <Text style={styles.resultMeta}>{videos.length} videos · {result.quota.searchCalls} search calls · {result.quota.generalUnits} API units</Text>
            </View>
            <FileSpreadsheet size={22} color={ink.live} />
          </View>
          {!!result.workbookFileName && (
            <PressableFeedback
              accessibilityRole="button"
              accessibilityState={{ disabled: sharing }}
              isDisabled={sharing}
              onPress={() => void shareWorkbook()}
              style={[styles.shareButton, sharing && styles.disabled]}
            >
              {sharing ? <ActivityIndicator size="small" color={ink.live} /> : <Share2 size={15} color={ink.live} />}
              <Text style={styles.shareText}>{sharing ? 'Opening share sheet…' : 'Share Excel workbook'}</Text>
            </PressableFeedback>
          )}
          {!!result.warnings.length && result.warnings.map((warning) => (
            <Text key={warning} style={styles.warning}>{warning}</Text>
          ))}
        </View>
      )}
      {!!error && (
        <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>
          {error}
        </Text>
      )}
    </View>
  );

  const closePlayer = useCallback(() => setPlaying(null), []);
  const keyExtractor = useCallback((video: Video) => video.id, []);
  const renderVideoItem = useCallback(
    ({ item }: { item: Video }) => (
      <View style={styles.video}>
        <VideoCard
          video={item}
          saved={savedSet.has(item.id)}
          onPlay={setPlaying}
          onToggleSave={toggleSavedVideo}
        />
      </View>
    ),
    [savedSet, toggleSavedVideo],
  );
  return (
    <View style={styles.screen}>
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right', 'bottom']}>
        <FlatList
          data={videos}
          keyExtractor={keyExtractor}
          ListHeaderComponent={header}
          renderItem={renderVideoItem}
          ListEmptyComponent={loading ? (
            <View style={styles.loadingBlock}>
              <ActivityIndicator color={ink.accent} />
              <Text style={styles.emptyText}>Python is collecting and ranking YouTube data…</Text>
            </View>
          ) : undefined}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        />
        <VideoPlayerModal
          video={playing}
          queue={videos.length > 0 ? videos : savedVideos}
          onSelect={setPlaying}
          onClose={closePlayer}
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
  content: { paddingHorizontal: 14, paddingTop: 10, paddingBottom: 36 },
  header: { gap: 13, marginBottom: 12 },
  backButton: { flexDirection: 'row', alignItems: 'center', gap: 7, alignSelf: 'flex-start', minHeight: 44, paddingVertical: 8 },
  backText: { color: ink.secondary, fontSize: 11, fontWeight: '600' },
  titleBlock: { gap: 6 },
  title: { color: ink.text, fontSize: 23, fontWeight: '800', letterSpacing: -0.5 },
  subtitle: { color: ink.secondary, fontSize: 12, lineHeight: 18 },
  panel: { padding: 14, borderRadius: 17, backgroundColor: ink.panel, borderWidth: 1, borderColor: ink.line, gap: 10 },
  label: { color: ink.text, fontSize: 12, fontWeight: '700' },
  input: { color: ink.text, fontSize: 14, paddingHorizontal: 12, paddingVertical: 11, borderRadius: 12, borderWidth: 1, borderColor: ink.line, backgroundColor: ink.surfaceSoft },
  runButton: { minHeight: 42, borderRadius: 999, backgroundColor: ink.accent, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8, paddingHorizontal: 14 },
  runText: { color: ink.black, fontSize: 12, fontWeight: '800' },
  disabled: { opacity: 0.45 },
  note: { color: ink.quiet, fontSize: 10.5, lineHeight: 16 },
  resultPanel: { padding: 13, borderRadius: 16, backgroundColor: ink.panel, borderWidth: 1, borderColor: ink.line, gap: 9 },
  resultTitleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  resultTitleCopy: { flex: 1, gap: 3 },
  resultTitle: { color: ink.text, fontSize: 13, fontWeight: '800' },
  resultMeta: { color: ink.secondary, fontSize: 10.5 },
  shareButton: { minHeight: 36, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1, borderColor: ink.live, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 7 },
  shareText: { color: ink.live, fontSize: 11, fontWeight: '800' },
  warning: { color: ink.amber, fontSize: 10.5, lineHeight: 15 },
  error: { color: ink.danger, fontSize: 12, lineHeight: 18 },
  video: { marginBottom: 13 },
  loadingBlock: { alignItems: 'center', justifyContent: 'center', paddingVertical: 30, gap: 10 },
  emptyText: { color: ink.secondary, textAlign: 'center', fontSize: 12, lineHeight: 18 },
});
