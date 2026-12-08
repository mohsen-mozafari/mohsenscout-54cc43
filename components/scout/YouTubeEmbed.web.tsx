import { createElement } from 'react';
import { StyleSheet, View } from 'react-native';
import { ink } from '@/lib/scout/theme';

export type PlayerMode = 'embed' | 'web';

export function YouTubeEmbed({
  videoId,
  mode,
  reloadKey,
  onLoaded,
}: {
  videoId: string;
  mode: PlayerMode;
  reloadKey: number;
  onLoaded?: () => void;
  onError?: (message: string) => void;
  onSignInRequired?: () => void;
  onEmbedRestricted?: () => void;
}) {
  const src =
    mode === 'embed'
      ? `https://www.youtube.com/embed/${videoId}?autoplay=1&playsinline=1&rel=0&modestbranding=1`
      : `https://www.youtube-nocookie.com/embed/${videoId}?autoplay=1&playsinline=1&rel=0`;

  return (
    <View style={styles.container}>
      {createElement('iframe', {
        key: `${videoId}:${mode}:${reloadKey}`,
        src,
        title: 'YouTube video player',
        allow:
          'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen',
        allowFullScreen: true,
        sandbox: 'allow-scripts allow-presentation allow-popups allow-forms',
        onLoad: () => onLoaded?.(),
        style: {
          width: '100%',
          height: '100%',
          border: 'none',
          backgroundColor: '#000000',
        },
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    width: '100%',
    height: '100%',
    backgroundColor: ink.black,
  },
});
