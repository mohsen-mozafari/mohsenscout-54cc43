import { useEffect, useMemo, type ComponentProps } from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView as RNWebView } from 'react-native-webview';
import { ink } from '@/lib/scout/theme';

const VALID_VIDEO_ID = /^[\w-]{11}$/;
const EMBED_HOSTS = [
  'youtube.com',
  'www.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
];

type LoadRequest = Parameters<
  NonNullable<ComponentProps<typeof RNWebView>['onShouldStartLoadWithRequest']>
>[0];

function isAllowedEmbedNavigation(request: LoadRequest) {
  const rawUrl = request.url;
  if (rawUrl === 'about:blank') return true;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const isEmbedHost = EMBED_HOSTS.some(
      (host) => parsed.hostname === host || parsed.hostname.endsWith(`.${host}`),
    );
    if ('isTopFrame' in request && !request.isTopFrame) return true;
    return isEmbedHost && parsed.pathname.startsWith('/embed/');
  } catch {
    return false;
  }
}

export type YouTubeEmbedProps = {
  videoId: string;
  reloadKey: number;
  onReady: () => void;
  onError: () => void;
};

export function YouTubeEmbed({ videoId, reloadKey, onReady, onError }: YouTubeEmbedProps) {
  const validId = VALID_VIDEO_ID.test(videoId) ? videoId : null;

  useEffect(() => {
    if (!validId) onError();
  }, [validId, onError]);

  const source = useMemo(() => {
    if (!validId) return null;
    return {
      uri: `https://www.youtube.com/embed/${validId}?autoplay=1&playsinline=1&rel=0&modestbranding=1&fs=1`,
      headers: {
        // YouTube requires the installed application ID as the Referer host.
        Referer: 'https://me.bilt.mohsenscout.standalone/',
      },
    };
  }, [validId]);

  if (!source) {
    return <View style={styles.fill} />;
  }

  return (
    <RNWebView
      key={`${validId}-${reloadKey}`}
      source={source}
      style={styles.fill}
      originWhitelist={['https://*']}
      javaScriptEnabled
      domStorageEnabled
      allowsFullscreenVideo
      allowsInlineMediaPlayback
      mediaPlaybackRequiresUserAction={false}
      setSupportMultipleWindows={false}
      setBuiltInZoomControls={false}
      overScrollMode="never"
      mixedContentMode="compatibility"
      startInLoadingState={false}
      onLoad={onReady}
      onError={onError}
      onHttpError={(event) => {
        const { statusCode, url } = event.nativeEvent;
        if (statusCode >= 400 && url.includes(`/embed/${validId}`)) {
          onError();
        }
      }}
      onShouldStartLoadWithRequest={isAllowedEmbedNavigation}
    />
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    backgroundColor: ink.bg,
  },
});
