import { useState } from 'react';
import * as Clipboard from 'expo-clipboard';
import { Image } from 'expo-image';
import { Button, PressableFeedback, Spinner } from 'heroui-native';
import {
  ArrowUpRight,
  ChevronDown,
  ChevronUp,
  Copy,
  Play,
  SkipBack,
  SkipForward,
  X,
} from 'lucide-react-native';
import { Linking, Modal, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ink } from '@/lib/scout/theme';
import { type Video } from '@/lib/scout/youtube';
import { launchYouTube, youtubeThumbnails, youtubeWatchUrl } from '@/lib/scout/youtube-links';
import { Action, ErrorText, prettyDate, ui } from './DeskUI';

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
      navigationBarTranslucent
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
  const [expandedDesc, setExpandedDesc] = useState(false);
  const [linkError, setLinkError] = useState('');
  const [copied, setCopied] = useState(false);
  const [thumbnailIndex, setThumbnailIndex] = useState(0);
  const [thumbnailReady, setThumbnailReady] = useState(false);
  const thumbnail = youtubeThumbnails(video.id)[thumbnailIndex];
  const watchUrl = youtubeWatchUrl(video.id);

  const currentIndex = queue.findIndex((item) => item.id === video.id);
  const prevVideo = currentIndex > 0 ? queue[currentIndex - 1] : undefined;
  const nextVideo =
    currentIndex >= 0 && currentIndex < queue.length - 1 ? queue[currentIndex + 1] : undefined;
  const upNext = queue.filter((item) => item.id !== video.id).slice(0, 15);

  const handleOpenExternal = () => {
    setLinkError('');
    void launchYouTube(video.id, (url) => Linking.openURL(url), Platform.OS === 'android').catch(
      (error: Error) => setLinkError(error.message),
    );
  };

  const copyLink = async () => {
    if (!watchUrl) return;
    setLinkError('');
    try {
      if (!(await Clipboard.setStringAsync(watchUrl))) throw new Error();
      setCopied(true);
    } catch {
      setLinkError('Could not copy the video link.');
    }
  };

  return (
    <SafeAreaView edges={['top', 'bottom', 'left', 'right']} style={styles.root}>
      <View style={styles.topBar}>
        <View style={styles.topLeft}>
          <View style={styles.liveBadge}>
            <Play size={11} color={ink.accent} fill={ink.accent} strokeWidth={1.8} />
            <Text numberOfLines={1} style={styles.liveText}>
              YouTube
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
        <PressableFeedback
          style={styles.stage}
          accessibilityRole="button"
          accessibilityLabel="Play in YouTube"
          onPress={handleOpenExternal}
        >
          {thumbnail && (
            <Image
              key={thumbnail.uri}
              source={{ uri: thumbnail.uri }}
              cachePolicy="memory-disk"
              allowDownscaling={false}
              contentFit="cover"
              style={[StyleSheet.absoluteFill, !thumbnailReady && { opacity: 0 }]}
              onLoad={({ source }) => {
                if (source.width < thumbnail.minWidth || source.height < 160) {
                  setThumbnailIndex(thumbnailIndex + 1);
                } else {
                  setThumbnailReady(true);
                }
              }}
              onError={() => setThumbnailIndex(thumbnailIndex + 1)}
            />
          )}
          <View pointerEvents="none" style={styles.playOverlay}>
            <View style={styles.playCircle}>
              <Play size={25} fill={ink.accent} color={ink.accent} strokeWidth={1.8} />
            </View>
            {thumbnail && !thumbnailReady && <Spinner size="sm" color={ink.accent} />}
            {!thumbnail && <Text style={ui.small}>Thumbnail unavailable</Text>}
          </View>
        </PressableFeedback>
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
              title="Open in YouTube"
              onPress={handleOpenExternal}
              icon={<ArrowUpRight size={14} color={ink.secondary} strokeWidth={1.8} />}
            />
          </View>
          {!!linkError && <ErrorText>{linkError}</ErrorText>}
          {watchUrl && (
            <View style={ui.wrap}>
              <Action
                title={copied ? 'Link copied' : 'Copy link'}
                onPress={() => void copyLink()}
                icon={<Copy size={14} color={ink.accent} strokeWidth={1.8} />}
              />
            </View>
          )}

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
    backgroundColor: ink.bg,
    borderWidth: 1,
    borderColor: ink.lineStrong,
  },
  playOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  playCircle: {
    width: 56,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 28,
    borderWidth: 1,
    borderColor: ink.accentBorder,
    backgroundColor: ink.bg,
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
