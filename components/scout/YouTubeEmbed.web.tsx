import { createElement, useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { ink } from '@/lib/scout/theme';
import type { YouTubeEmbedProps } from './YouTubeEmbed';

const VALID_VIDEO_ID = /^[\w-]{11}$/;

export function YouTubeEmbed({ videoId, reloadKey, onReady, onError }: YouTubeEmbedProps) {
  const validId = VALID_VIDEO_ID.test(videoId) ? videoId : null;

  useEffect(() => {
    if (!validId) onError();
  }, [validId, onError]);

  if (!validId) {
    return <View style={styles.fill} />;
  }

  const src = `https://www.youtube-nocookie.com/embed/${validId}?autoplay=1&playsinline=1&rel=0&modestbranding=1`;

  return (
    <View style={styles.fill}>
      {createElement('iframe', {
        key: `${validId}-${reloadKey}`,
        src,
        title: 'YouTube video player',
        allow:
          'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen',
        sandbox: 'allow-scripts allow-same-origin allow-presentation allow-popups',
        allowFullScreen: true,
        referrerPolicy: 'strict-origin-when-cross-origin',
        onLoad: onReady,
        onError,
        style: {
          width: '100%',
          height: '100%',
          border: 'none',
          display: 'block',
          backgroundColor: ink.bg,
        },
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    backgroundColor: ink.bg,
  },
});
