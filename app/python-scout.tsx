import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import {
  ArrowLeft,
  ArrowRight,
  FileSpreadsheet,
  KeyRound,
  Search,
  Share2,
  Smartphone,
  Sparkles,
  X,
} from 'lucide-react-native';
import * as Haptics from 'expo-haptics';
import { Input, PressableFeedback } from 'heroui-native';
import {
  ActivityIndicator,
  FlatList,
  I18nManager,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CosmicBackdrop } from '@/components/scout/CosmicBackdrop';
import { Action, ErrorText } from '@/components/scout/DeskUI';
import { VideoCard } from '@/components/scout/VideoCard';
import { VideoPlayerModal } from '@/components/scout/VideoPlayerModal';
import { goBackOrReplace } from '@/lib/navigation';
import { getKey, useConnection } from '@/lib/scout/connection';
import {
  runAndroidPythonScout,
  shareAndroidPythonWorkbook,
  type AndroidPythonScoutResponse,
} from '@/lib/scout/python-scout';
import { useResearch } from '@/lib/scout/research-store';
import {
  DAILY_YOUTUBE_QUOTA_LIMIT,
  DAILY_YOUTUBE_SEARCH_LIMIT,
  quotaUsageToday,
} from '@/lib/scout/research-utils';
import { ink } from '@/lib/scout/theme';
import type { Video } from '@/lib/scout/youtube';

type SinceOption = 'week' | 'month' | 'quarter';
type LengthOption = 'any' | 'short' | 'long';
type SortOption = 'breakout' | 'views' | 'recent';

const QUICK_TOPICS = [
  'James Webb Space Telescope',
  'SpaceX Starship',
  'Black holes',
  'Mars exploration',
  'NASA Artemis',
] as const;

const SINCE_OPTIONS: ReadonlyArray<{ id: SinceOption; label: string }> = [
  { id: 'week', label: '7 days' },
  { id: 'month', label: '30 days' },
  { id: 'quarter', label: '90 days' },
];

const LENGTH_OPTIONS: ReadonlyArray<{ id: LengthOption; label: string }> = [
  { id: 'any', label: 'Any length' },
  { id: 'long', label: 'Long-form' },
  { id: 'short', label: 'Shorts' },
];

const SORT_OPTIONS: ReadonlyArray<{ id: SortOption; label: string }> = [
  { id: 'breakout', label: 'Breakout' },
  { id: 'views', label: 'Views' },
  { id: 'recent', label: 'Recent' },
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
  return {
    id,
    title: stringField(row, 'Title') || id,
    description: stringField(row, 'Description'),
    channel: stringField(row, 'Creator') || stringField(row, 'Channel'),
    date: stringField(row, 'Published') || stringField(row, 'Published (UTC)'),
    image: stringField(row, 'Thumbnail') || stringField(row, 'Thumbnail URL') || undefined,
    stats,
  };
}

export default function PythonScoutScreen() {
  const router = useRouter();
  const [topic, setTopic] = useState('');
  const [since, setSince] = useState<SinceOption>('week');
  const [length, setLength] = useState<LengthOption>('any');
  const [sort, setSort] = useState<SortOption>('breakout');
  const [loading, setLoading] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [error, setError] = useState('');
  const [result, setResult] = useState<AndroidPythonScoutResponse | null>(null);
  const [playingVideo, setPlayingVideo] = useState<Video | null>(null);
  const [apiKeyReady, setApiKeyReady] = useState<boolean | null>(null);

  const savedVideos = useResearch((s) => s.savedVideos);
  const toggleSavedVideo = useResearch((s) => s.toggleSavedVideo);
  const recordQuotaUsage = useResearch((s) => s.recordQuotaUsage);

  const mountedRef = useRef(true);
  const scanTokenRef = useRef(0);
  const savedSet = useMemo(() => new Set(savedVideos.map((video) => video.id)), [savedVideos]);
  const isAndroid = Platform.OS === 'android';

  const checkApiKey = useCallback(async () => {
    const key = await getKey();
    if (mountedRef.current) setApiKeyReady(Boolean(key));
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void checkApiKey();
    return () => {
      mountedRef.current = false;
      scanTokenRef.current += 1;
    };
  }, [checkApiKey]);

  useFocusEffect(
    useCallback(() => {
      void checkApiKey();
    }, [checkApiKey]),
  );

  const handleRun = useCallback(
    async (overrideTopic?: string) => {
      const target = (overrideTopic ?? topic).trim();
      if (!target) {
        setError('Enter a topic to scan with Python Scout.');
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        return;
      }

      if (!isAndroid) {
        setError('Python Scout runs on Android devices only.');
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        return;
      }

      const key = await getKey();
      const keyRevision = useConnection.getState().revision;
      if (!mountedRef.current) return;
      if (!key) {
        setApiKeyReady(false);
        setError('Add a YouTube Data API v3 key in YouTube Search first.');
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        return;
      }
      setApiKeyReady(true);

      const usage = quotaUsageToday(useResearch.getState().quota);
      if (usage.searchCalls >= DAILY_YOUTUBE_SEARCH_LIMIT) {
        setError('Today’s YouTube search budget is reached. Wait for the Pacific midnight reset.');
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        return;
      }
      if (usage.generalUnits >= DAILY_YOUTUBE_QUOTA_LIMIT) {
        setError('Today’s YouTube API unit budget is reached. Wait for the Pacific midnight reset.');
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        return;
      }

      const token = scanTokenRef.current + 1;
      scanTokenRef.current = token;
      setLoading(true);
      setError('');

      try {
        const response = await runAndroidPythonScout(target, key, {
          maxResults: 50,
          since,
          length,
          sort,
        });
        // Native Python scans continue after navigation, so always record real API quota spent.
        if (response.quota.searchCalls > 0 || response.quota.generalUnits > 0) {
          recordQuotaUsage(response.quota.generalUnits, {
            searchRequests: response.quota.searchCalls,
            detailRequests: response.quota.generalUnits,
          });
        }
        if (!mountedRef.current || scanTokenRef.current !== token) return;
        if (useConnection.getState().revision !== keyRevision) {
          setError('The YouTube API key changed during this scan. Run the scan again.');
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
          return;
        }
        setResult(response);
        if (!response.ok) {
          setError(response.error ?? 'Python Scout could not complete this scan.');
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        } else {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        }
      } catch (err) {
        if (!mountedRef.current || scanTokenRef.current !== token) return;
        setError(err instanceof Error ? err.message : 'Python Scout could not complete this scan.');
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
      } finally {
        if (mountedRef.current && scanTokenRef.current === token) {
          setLoading(false);
        }
      }
    },
    [isAndroid, length, recordQuotaUsage, since, sort, topic],
  );

  const handleShareWorkbook = useCallback(async () => {
    const fileName = result?.workbookFileName;
    if (!fileName) return;
    setSharing(true);
    setError('');
    try {
      await shareAndroidPythonWorkbook(fileName);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : 'Could not share the Excel workbook.');
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
    } finally {
      if (mountedRef.current) setSharing(false);
    }
  }, [result?.workbookFileName]);

  const videos = useMemo(() => {
    if (!result) return [];
    const list: Array<{ video: Video; breakout: number | null; format: string }> = [];
    for (const row of result.rows) {
      const video = pythonRowToVideo(row);
      if (!video) continue;
      list.push({
        video,
        breakout: numberField(row, 'Views/Sub') ?? numberField(row, 'Breakout'),
        format: stringField(row, 'Format'),
      });
    }
    return list;
  }, [result]);

  const handlePlay = useCallback((video: Video) => setPlayingVideo(video), []);

  const renderVideoItem = useCallback(
    ({ item }: { item: { video: Video; breakout: number | null; format: string } }) => (
      <View style={styles.resultItem}>
        <View style={styles.resultTop}>
          {item.breakout !== null && (
            <View style={styles.breakoutPill}>
              <Sparkles size={11.5} color={ink.live} strokeWidth={2} />
              <Text style={styles.breakoutText}>Breakout {item.breakout.toFixed(1)}×</Text>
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
  const keyReady = apiKeyReady === true;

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

        <PressableFeedback
          accessibilityRole="button"
          accessibilityLabel="Configure YouTube API key in YouTube Search"
          onPress={() => router.navigate('/youtube-search')}
          style={[styles.keyPill, keyReady ? styles.keyPillReady : styles.keyPillMissing]}
        >
          <KeyRound size={12.5} color={keyReady ? ink.live : ink.amber} strokeWidth={2} />
          <Text
            numberOfLines={1}
            style={[styles.keyPillText, { color: keyReady ? ink.live : ink.amber }]}
          >
            {keyReady ? 'API Ready' : 'Set API Key'}
          </Text>
        </PressableFeedback>
      </View>

      {/* Screen Title */}
      <View style={styles.titleRow}>
        <FileSpreadsheet size={21} color={ink.live} strokeWidth={1.9} />
        <Text style={styles.pageTitle}>Python Scout</Text>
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

      {/* Search Capsule */}
      <View style={styles.searchRow}>
        <View style={styles.searchBox}>
          <Search size={15} color={ink.quiet} strokeWidth={2} />
          <Input
            aria-label="YouTube research topic"
            value={topic}
            onChangeText={setTopic}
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
              onPress={() => setTopic('')}
              style={styles.clearBtn}
            >
              <X size={14} color={ink.quiet} strokeWidth={2} />
            </PressableFeedback>
          )}
        </View>

        <PressableFeedback
          isDisabled={!topic.trim() || loading || !isAndroid}
          accessibilityRole="button"
          accessibilityLabel="Run Python Scout"
          accessibilityState={{ disabled: !topic.trim() || loading || !isAndroid, busy: loading }}
          onPress={() => void handleRun()}
          style={[
            styles.scanBtn,
            (!topic.trim() || loading || !isAndroid) && styles.scanBtnDisabled,
          ]}
        >
          {loading ? (
            <ActivityIndicator size="small" color={ink.black} />
          ) : (
            <Search size={17} color={ink.black} strokeWidth={2.2} />
          )}
        </PressableFeedback>
      </View>

      {/* Quick Topics */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.quickRow}
      >
        {QUICK_TOPICS.map((item) => {
          const active = topic.trim().toLowerCase() === item.toLowerCase();
          return (
            <PressableFeedback
              key={item}
              isDisabled={loading}
              accessibilityRole="button"
              accessibilityState={{ selected: active, disabled: loading }}
              onPress={() => {
                void Haptics.selectionAsync();
                setTopic(item);
                if (isAndroid) void handleRun(item);
              }}
              style={[
                styles.quickChip,
                active && styles.quickChipActive,
                loading && styles.controlDisabled,
              ]}
            >
              <Text
                numberOfLines={1}
                style={[styles.quickChipText, active && styles.quickChipTextActive]}
              >
                {item}
              </Text>
            </PressableFeedback>
          );
        })}
      </ScrollView>

      {/* Interactive Scan Parameters */}
      <View style={styles.controlsCard}>
        <View style={styles.controlGroup}>
          <Text style={styles.controlLabel}>Window</Text>
          <View style={styles.chipRow}>
            {SINCE_OPTIONS.map((opt) => {
              const active = since === opt.id;
              return (
                <PressableFeedback
                  key={opt.id}
                  isDisabled={loading}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active, disabled: loading }}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setSince(opt.id);
                  }}
                  style={[
                    styles.paramChip,
                    active && styles.paramChipActive,
                    loading && styles.controlDisabled,
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={[styles.paramChipText, active && styles.paramChipTextActive]}
                  >
                    {opt.label}
                  </Text>
                </PressableFeedback>
              );
            })}
          </View>
        </View>

        <View style={styles.controlGroup}>
          <Text style={styles.controlLabel}>Length</Text>
          <View style={styles.chipRow}>
            {LENGTH_OPTIONS.map((opt) => {
              const active = length === opt.id;
              return (
                <PressableFeedback
                  key={opt.id}
                  isDisabled={loading}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active, disabled: loading }}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setLength(opt.id);
                  }}
                  style={[
                    styles.paramChip,
                    active && styles.paramChipActive,
                    loading && styles.controlDisabled,
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={[styles.paramChipText, active && styles.paramChipTextActive]}
                  >
                    {opt.label}
                  </Text>
                </PressableFeedback>
              );
            })}
          </View>
        </View>

        <View style={styles.controlGroup}>
          <Text style={styles.controlLabel}>Ranking</Text>
          <View style={styles.chipRow}>
            {SORT_OPTIONS.map((opt) => {
              const active = sort === opt.id;
              return (
                <PressableFeedback
                  key={opt.id}
                  isDisabled={loading}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active, disabled: loading }}
                  onPress={() => {
                    void Haptics.selectionAsync();
                    setSort(opt.id);
                  }}
                  style={[
                    styles.paramChip,
                    active && styles.paramChipActive,
                    loading && styles.controlDisabled,
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={[styles.paramChipText, active && styles.paramChipTextActive]}
                  >
                    {opt.label}
                  </Text>
                </PressableFeedback>
              );
            })}
          </View>
        </View>
      </View>

      {!!error && <ErrorText>{error}</ErrorText>}

      {result && result.warnings.length > 0 && (
        <View style={styles.warningCard}>
          {result.warnings.map((warning) => (
            <Text key={warning} style={styles.warningText}>
              {warning}
            </Text>
          ))}
        </View>
      )}

      {/* Results Summary */}
      {result && result.ok && (
        <View style={styles.summaryCard}>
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
            <Action
              title={sharing ? 'Opening share sheet...' : 'Share Excel workbook (.xlsx)'}
              primary
              busy={sharing}
              onPress={() => void handleShareWorkbook()}
              icon={<Share2 size={14} color={ink.black} strokeWidth={2} />}
            />
          )}

          {videos.length === 0 && (
            <Text style={styles.emptyResultText}>
              No public videos matched this filter window. Try expanding to 30 or 90 days.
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
            Scans up to 50 videos, ranks breakout signals, and builds a 3-sheet .xlsx workbook
            ready to share.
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
          contentContainerStyle={styles.listContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          initialNumToRender={5}
          maxToRenderPerBatch={6}
          windowSize={7}
          removeClippedSubviews={Platform.OS === 'android'}
        />
      </KeyboardAvoidingView>
      <VideoPlayerModal
        video={playingVideo}
        onClose={() => setPlayingVideo(null)}
        onSelect={setPlayingVideo}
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
  keyPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 7,
    minHeight: 36,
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
    fontSize: 12,
    fontWeight: '700',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  pageTitle: {
    color: ink.text,
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: -0.3,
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
  quickRow: {
    gap: 8,
    paddingVertical: 2,
  },
  quickChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.line,
  },
  quickChipActive: {
    backgroundColor: ink.liveSoft,
    borderColor: ink.liveBorder,
  },
  quickChipText: {
    color: ink.secondary,
    fontSize: 12.5,
    fontWeight: '600',
  },
  quickChipTextActive: {
    color: ink.live,
  },
  controlsCard: {
    padding: 14,
    borderRadius: 18,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.line,
    gap: 12,
  },
  controlGroup: {
    gap: 7,
  },
  controlLabel: {
    color: ink.quiet,
    fontSize: 11.5,
    fontWeight: '700',
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  paramChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.line,
  },
  paramChipActive: {
    backgroundColor: ink.liveSoft,
    borderColor: ink.liveBorder,
  },
  paramChipText: {
    color: ink.secondary,
    fontSize: 12.5,
    fontWeight: '600',
  },
  paramChipTextActive: {
    color: ink.live,
    fontWeight: '700',
  },
  controlDisabled: {
    opacity: 0.5,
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
});
