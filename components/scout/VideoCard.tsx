import { useState } from 'react';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { Card, PressableFeedback } from 'heroui-native';
import { ArrowUpRight, Bookmark, FileText, Play } from 'lucide-react-native';
import { Linking, Platform, StyleSheet, Text, View } from 'react-native';
import { type Video } from '@/lib/scout/youtube';
import { launchYouTube } from '@/lib/scout/youtube-links';
import { ink } from '@/lib/scout/theme';
import { Action, ErrorText, prettyDate, StoryImage, ui } from './DeskUI';
import { formatVideoBrief } from './VideoPlayerModal';

export function VideoCard({
  video,
  onPlay,
  saved,
  onToggleSave,
}: {
  video: Video;
  onPlay: (video: Video) => void;
  saved?: boolean;
  onToggleSave?: (video: Video) => void;
}) {
  const [error, setError] = useState('');
  const [copiedBrief, setCopiedBrief] = useState(false);

  const copyBrief = async () => {
    setError('');
    try {
      if (!(await Clipboard.setStringAsync(formatVideoBrief(video)))) throw new Error();
      setCopiedBrief(true);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch {
      setError('Could not copy video brief.');
    }
  };

  return (
    <Card style={styles.card}>
      <PressableFeedback
        onPress={() => onPlay(video)}
        accessibilityRole="button"
        accessibilityLabel={`Play ${video.title}`}
        style={styles.thumbWrap}
      >
        {video.image ? <StoryImage uri={video.image} /> : <View style={styles.thumbFallback} />}
        <View pointerEvents="none" style={styles.playOverlay}>
          <View style={styles.playCircle}>
            <Play size={22} color={ink.text} fill={ink.text} strokeWidth={1.8} />
          </View>
        </View>
        {video.duration && <Text style={styles.duration}>{video.duration}</Text>}
      </PressableFeedback>
      <Card.Body style={styles.body}>
        <Text style={ui.heading}>{video.title}</Text>
        <Text style={ui.small}>
          {video.channel} · {prettyDate(video.date ? Date.parse(video.date) : null)}
        </Text>
        {video.stats.length > 0 && (
          <View style={ui.wrap}>
            {video.stats.map(({ count, label }) => (
              <View key={label} style={styles.statPill}>
                <Text numberOfLines={1} style={styles.stat}>
                  {count.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}{' '}
                  {count === '1' ? label.slice(0, -1) : label}
                </Text>
              </View>
            ))}
          </View>
        )}
        {!!video.description && (
          <Text numberOfLines={3} style={ui.text}>
            {video.description}
          </Text>
        )}
        <View style={ui.wrap}>
          <Action
            title="Watch"
            primary
            icon={<Play size={14} color={ink.black} fill={ink.black} strokeWidth={1.85} />}
            onPress={() => onPlay(video)}
          />
          {onToggleSave && (
            <Action
              title={saved ? 'Saved' : 'Save'}
              icon={
                <Bookmark
                  size={14}
                  color={ink.accent}
                  fill={saved ? ink.accent : 'transparent'}
                  strokeWidth={1.85}
                />
              }
              onPress={() => onToggleSave(video)}
            />
          )}
          <Action
            title={copiedBrief ? 'Brief copied' : 'Copy Brief'}
            icon={<FileText size={14} color={ink.secondary} strokeWidth={1.8} />}
            onPress={() => void copyBrief()}
          />
          <Action
            title="Open in YouTube"
            icon={<ArrowUpRight size={15} color={ink.accent} strokeWidth={1.8} />}
            onPress={() => {
              setError('');
              void launchYouTube(video.id, (url) => Linking.openURL(url), Platform.OS === 'android').catch(
                () => setError('Could not open YouTube. Open video details to copy the link.'),
              );
            }}
          />
        </View>
        {!!error && <ErrorText>{error}</ErrorText>}
      </Card.Body>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: ink.panel,
    padding: 0,
    gap: 0,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: ink.line,
    overflow: 'hidden',
  },
  thumbWrap: {
    position: 'relative',
    minHeight: 172,
    backgroundColor: ink.raised,
  },
  thumbFallback: {
    width: '100%',
    height: 172,
    backgroundColor: ink.raised,
  },
  playOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(6, 9, 17, 0.18)',
  },
  playCircle: {
    width: 54,
    height: 54,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    paddingLeft: 3,
    backgroundColor: 'rgba(6, 9, 17, 0.72)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.24)',
  },
  body: { padding: 18, gap: 10 },
  duration: {
    position: 'absolute',
    right: 12,
    bottom: 12,
    backgroundColor: 'rgba(6, 9, 17, 0.84)',
    color: ink.text,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: ink.lineStrong,
    paddingHorizontal: 8,
    paddingVertical: 3,
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  statPill: {
    backgroundColor: ink.accentSoft,
    borderRadius: 999,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  stat: { color: ink.accent, fontSize: 12, fontWeight: '600' },
});
