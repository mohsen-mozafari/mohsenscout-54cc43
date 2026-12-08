import { StyleSheet, View } from 'react-native';
import { ink } from '@/lib/scout/theme';
import type { YouTubeEmbedProps } from './YouTubeEmbed';

export type { PlayerMode, YouTubeEmbedProps } from './YouTubeEmbed';

export function YouTubeEmbed({
  videoId,
  seekRequest,
  onLoadEnd,
}: YouTubeEmbedProps) {
  const startParam = seekRequest ? `&start=${Math.max(0, Math.floor(seekRequest.seconds))}` : '';
  const src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1&playsinline=1&rel=0&modestbranding=1${startParam}`;

  return (
    <View style={styles.container}>
      <iframe
        key={`${videoId}:${seekRequest?.key ?? 0}`}
        src={src}
        title="YouTube video player"
        sandbox="allow-scripts allow-presentation allow-popups"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
        onLoad={() => onLoadEnd?.()}
        style={{
          width: '100%',
          height: '100%',
          border: 'none',
          backgroundColor: ink.black,
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: ink.black,
  },
});
