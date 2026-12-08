import { useState } from 'react';
import { Card } from 'heroui-native';
import { ArrowUpRight } from 'lucide-react-native';
import { StyleSheet, Text, View } from 'react-native';
import { type Video } from '@/lib/scout/youtube';
import { ink } from '@/lib/scout/theme';
import { Action, ErrorText, failure, openLink, prettyDate, StoryImage, ui } from './DeskUI';

export function VideoCard({ video }: { video: Video }) {
  const [error, setError] = useState('');
  return (
    <Card style={styles.card}>
      <View>
        <StoryImage uri={video.image} />
        {video.duration && <Text style={styles.duration}>{video.duration}</Text>}
      </View>
      <Card.Body style={styles.body}>
        <Text style={ui.heading}>{video.title}</Text>
        <Text style={ui.small}>
          {video.channel} · {prettyDate(video.date ? Date.parse(video.date) : null)}
        </Text>
        {video.stats.length > 0 && (
          <View style={ui.wrap}>
            {video.stats.map(({ count, label }) => (
              <Text key={label} style={styles.stat}>
                {count.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}{' '}
                {count === '1' ? label.slice(0, -1) : label}
              </Text>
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
            title="Open in YouTube"
            icon={<ArrowUpRight size={15} color={ink.accent} strokeWidth={1.75} />}
            onPress={() => {
              setError('');
              void openLink(`https://www.youtube.com/watch?v=${video.id}`).catch(() => {
                setError('Could not open YouTube.');
                failure();
              });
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
    borderRadius: 17,
    borderWidth: 1,
    borderColor: ink.line,
    overflow: 'hidden',
  },
  body: { padding: 15, gap: 8 },
  duration: {
    position: 'absolute',
    right: 8,
    bottom: 8,
    backgroundColor: ink.bg,
    color: ink.text,
    borderRadius: 5,
    padding: 4,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  stat: { color: ink.accent, fontSize: 12, fontWeight: '600' },
});
