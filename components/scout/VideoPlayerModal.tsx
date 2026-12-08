import { useCallback, useState } from 'react';
import { Image } from 'expo-image';
import { Button, PressableFeedback, Spinner } from 'heroui-native';
import {
  AlertCircle,
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  X,
} from 'lucide-react-native';
import { Modal, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ink } from '@/lib/scout/theme';
import { type Video } from '@/lib/scout/youtube';
import { Action, ErrorText, openLink, prettyDate, ScreenBackdrop, ui } from './DeskUI';
import { YouTubeEmbed } from './YouTubeEmbed';

type VideoPlayerModalProps = {
  video: Video | null;
  queue: Video[];
  onClose: () => void;
  onSelect: (video: Video) => void;
};

export function VideoPlayerModal({ video, queue, onClose, onSelect }: VideoPlayerModalProps) {
  if (!video) return null;

  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle={Platform.OS === 'ios' ? 'pageSheet' : 'fullScreen'}
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <VideoPlayerBody
        key={video.id}
        video={video}
        queue={queue}
        onClose={onClose}
        onSelect={onSelect}
      />
    </Modal>
  );
}

function VideoPlayerBody({
  video,
  queue,
  onClose,
  onSelect,
}: {
  video: Video;
  queue: Video[];
  onClose: () => void;
  onSelect: (video: Video) => void;
}) {
  const [loading, setLoading] = useState(true);
  const [embedError, setEmbedError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [expandedDesc, setExpandedDesc] = useState(false);
  const [linkError, setLinkError] = useState('');

  const currentIndex = queue.findIndex((item) => item.id === video.id);
  const prevVideo = currentIndex > 0 ? queue[currentIndex - 1] : undefined;
  const nextVideo =
    currentIndex >= 0 && currentIndex < queue.length - 1 ? queue[currentIndex + 1] : undefined;
  const upNext = queue.filter((item) => item.id !== video.id).slice(0, 15);

  const handleReady = useCallback(() => setLoading(false), []);
  const handleEmbedError = useCallback(() => {
    setLoading(false);
    setEmbedError(true);
  }, []);

  const handleReload = () => {
    setLoading(true);
    setEmbedError(false);
    setReloadKey((k) => k + 1);
  };

  const handleOpenExternal = () => {
    setLinkError('');
    void openLink(`https://www.youtube.com/watch?v=${video.id}`).catch(() => {
      setLinkError('Could not open YouTube.');
    });
  };

  return (
    <SafeAreaView edges={['top', 'bottom', 'left', 'right']} style={styles.root}>
      <ScreenBackdrop />

      <View style={styles.topBar}>
        <View style={styles.topLeft}>
          <View style={styles.liveBadge}>
            <Play size={11} color={ink.accent} fill={ink.accent} strokeWidth={1.8} />
            <Text numberOfLines={1} style={styles.liveText}>
              In-app player
            </Text>
          </View>
          {!!video.channel && (
            <Text numberOfLines={1} style={styles.channelTop}>
              {video.channel}
            </Text>
          )}
        </View>
        <Button
          isIconOnly
          variant="secondary"
          size="sm"
          accessibilityLabel="Close player"
          onPress={onClose}
          style={styles.closeBtn}
        >
          <X size={18} color={ink.text} strokeWidth={2} />
        </Button>
      </View>

      <View style={styles.stageWrap}>
        <View style={styles.stage}>
          {embedError ? (
            <View style={styles.stageOverlay}>
              <AlertCircle size={26} color={ink.danger} strokeWidth={1.8} />
              <Text style={styles.errorTitle}>Video could not play here</Text>
              <Text style={styles.errorSub}>
                Some creators restrict embedded playback outside YouTube.
              </Text>
              <View style={ui.wrap}>
                <Action
                  title="Retry"
                  onPress={handleReload}
                  icon={<RotateCcw size={14} color={ink.accent} strokeWidth={1.8} />}
                />
                <Action
                  title="Open in YouTube"
                  primary
                  onPress={handleOpenExternal}
                  icon={<ArrowUpRight size={14} color={ink.black} strokeWidth={1.9} />}
                />
              </View>
            </View>
          ) : (
            <>
              <YouTubeEmbed
                videoId={video.id}
                reloadKey={reloadKey}
                onReady={handleReady}
                onError={handleEmbedError}
              />
              {loading && (
                <View pointerEvents="none" style={styles.loadingOverlay}>
                  <Spinner size="md" color={ink.accent} />
                </View>
              )}
            </>
          )}
        </View>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.infoCard}>
          <Text style={styles.title}>{video.title}</Text>
          <View style={styles.metaRow}>
            <Text style={styles.channel}>{video.channel}</Text>
            <Text style={ui.small}>·</Text>
            <Text style={ui.small}>{prettyDate(video.date ? Date.parse(video.date) : null)}</Text>
            {!!video.duration && (
              <>
                <Text style={ui.small}>·</Text>
                <Text style={styles.durationText}>{video.duration}</Text>
              </>
            )}
          </View>

          {video.stats.length > 0 && (
            <View style={ui.wrap}>
              {video.stats.map(({ count, label }) => (
                <View key={label} style={styles.statPill}>
                  <Text numberOfLines={1} style={styles.statText}>
                    {count.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}{' '}
                    {count === '1' ? label.slice(0, -1) : label}
                  </Text>
                </View>
              ))}
            </View>
          )}

          <View style={styles.actionsRow}>
            {prevVideo && (
              <Action
                title="Previous"
                onPress={() => onSelect(prevVideo)}
                icon={<SkipBack size={14} color={ink.secondary} strokeWidth={1.8} />}
              />
            )}
            {nextVideo && (
              <Action
                title="Next"
                onPress={() => onSelect(nextVideo)}
                icon={<SkipForward size={14} color={ink.accent} strokeWidth={1.8} />}
              />
            )}
            <Action
              title="Reload"
              onPress={handleReload}
              icon={<RotateCcw size={14} color={ink.accent} strokeWidth={1.8} />}
            />
            <Action
              title="Open in YouTube"
              onPress={handleOpenExternal}
              icon={<ArrowUpRight size={14} color={ink.secondary} strokeWidth={1.8} />}
            />
          </View>
          {!!linkError && <ErrorText>{linkError}</ErrorText>}

          {!!video.description && (
            <View style={styles.descBox}>
              <Text numberOfLines={expandedDesc ? undefined : 4} style={ui.text}>
                {video.description}
              </Text>
              {video.description.length > 160 && (
                <PressableFeedback
                  onPress={() => setExpandedDesc((v) => !v)}
                  accessibilityRole="button"
                  style={styles.descToggle}
                >
                  {expandedDesc ? (
                    <ChevronUp size={15} color={ink.accent} strokeWidth={1.85} />
                  ) : (
                    <ChevronDown size={15} color={ink.accent} strokeWidth={1.85} />
                  )}
                  <Text style={styles.descToggleText}>
                    {expandedDesc ? 'Show less' : 'Show full description'}
                  </Text>
                </PressableFeedback>
              )}
            </View>
          )}
        </View>

        {upNext.length > 0 && (
          <View style={styles.upNextSection}>
            <Text style={styles.upNextHeading}>More from this search</Text>
            <View style={styles.upNextList}>
              {upNext.map((item) => (
                <PressableFeedback
                  key={item.id}
                  onPress={() => onSelect(item)}
                  accessibilityRole="button"
                  accessibilityLabel={`Play ${item.title}`}
                  style={styles.upNextRow}
                >
                  <View style={styles.thumbWrap}>
                    {item.image ? (
                      <Image source={{ uri: item.image }} contentFit="cover" style={styles.thumb} />
                    ) : (
                      <View style={[styles.thumb, styles.thumbFallback]}>
                        <Play size={16} color={ink.accent} strokeWidth={1.8} />
                      </View>
                    )}
                    {!!item.duration && (
                      <Text numberOfLines={1} style={styles.thumbDuration}>
                        {item.duration}
                      </Text>
                    )}
                  </View>
                  <View style={styles.upNextMeta}>
                    <Text numberOfLines={2} style={styles.upNextTitle}>
                      {item.title}
                    </Text>
                    <Text numberOfLines={1} style={ui.small}>
                      {item.channel}
                    </Text>
                  </View>
                </PressableFeedback>
              ))}
            </View>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: ink.bg,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 12,
    maxWidth: 820,
    width: '100%',
    alignSelf: 'center',
  },
  topLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  liveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: ink.accentSoft,
    borderWidth: 1,
    borderColor: ink.accentBorder,
  },
  liveText: {
    color: ink.accent,
    fontSize: 11,
    fontWeight: '700',
  },
  channelTop: {
    flex: 1,
    color: ink.secondary,
    fontSize: 13,
    fontWeight: '600',
  },
  closeBtn: {
    width: 38,
    height: 38,
    borderRadius: 999,
    backgroundColor: ink.glass,
    borderWidth: 1,
    borderColor: ink.lineStrong,
  },
  stageWrap: {
    width: '100%',
    maxWidth: 820,
    alignSelf: 'center',
    paddingHorizontal: 14,
  },
  stage: {
    width: '100%',
    aspectRatio: 16 / 9,
    borderRadius: 20,
    overflow: 'hidden',
    backgroundColor: '#020408',
    borderWidth: 1,
    borderColor: ink.lineStrong,
  },
  loadingOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(6, 9, 17, 0.72)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stageOverlay: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
    gap: 10,
    backgroundColor: ink.panel,
  },
  errorTitle: {
    color: ink.text,
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
  },
  errorSub: {
    color: ink.secondary,
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
    maxWidth: 300,
  },
  scroll: {
    flex: 1,
  },
  content: {
    width: '100%',
    maxWidth: 820,
    alignSelf: 'center',
    paddingHorizontal: 18,
    paddingTop: 16,
    paddingBottom: 32,
    gap: 18,
  },
  infoCard: {
    backgroundColor: ink.panel,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: ink.line,
    padding: 18,
    gap: 12,
  },
  title: {
    color: ink.text,
    fontSize: 20,
    lineHeight: 27,
    fontWeight: '700',
    letterSpacing: -0.35,
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  channel: {
    color: ink.accent,
    fontSize: 13,
    fontWeight: '700',
  },
  durationText: {
    color: ink.secondary,
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  statPill: {
    backgroundColor: ink.accentSoft,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  statText: {
    color: ink.accent,
    fontSize: 12,
    fontWeight: '600',
  },
  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 2,
  },
  descBox: {
    marginTop: 4,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: ink.line,
    gap: 8,
  },
  descToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    alignSelf: 'flex-start',
    paddingVertical: 4,
  },
  descToggleText: {
    color: ink.accent,
    fontSize: 12,
    fontWeight: '700',
  },
  upNextSection: {
    gap: 12,
  },
  upNextHeading: {
    color: ink.text,
    fontSize: 17,
    fontWeight: '700',
    letterSpacing: -0.25,
  },
  upNextList: {
    gap: 10,
  },
  upNextRow: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
    backgroundColor: ink.panel,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: ink.line,
    padding: 10,
  },
  thumbWrap: {
    width: 112,
    height: 64,
    borderRadius: 12,
    overflow: 'hidden',
    backgroundColor: ink.raised,
    position: 'relative',
  },
  thumb: {
    width: 112,
    height: 64,
  },
  thumbFallback: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbDuration: {
    position: 'absolute',
    right: 6,
    bottom: 6,
    backgroundColor: 'rgba(6, 9, 17, 0.86)',
    color: ink.text,
    borderRadius: 6,
    paddingHorizontal: 5,
    paddingVertical: 2,
    fontSize: 10,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  upNextMeta: {
    flex: 1,
    minWidth: 0,
    gap: 4,
  },
  upNextTitle: {
    color: ink.text,
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '600',
  },
});
