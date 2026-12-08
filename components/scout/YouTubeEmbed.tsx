import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { WebView as RNWebView, type WebViewNavigation } from 'react-native-webview';
import { ink } from '@/lib/scout/theme';

const VALID_VIDEO_ID = /^[\w-]{11}$/;
const ALLOWED_HOSTS = [
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
  'accounts.google.com',
  'google.com',
  'www.google.com',
];

function isAllowedEmbedUrl(rawUrl: string) {
  if (rawUrl === 'about:blank') return true;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    return ALLOWED_HOSTS.some(
      (host) => parsed.hostname === host || parsed.hostname.endsWith(`.${host}`),
    );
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

  const source = useMemo(() => {
    if (!validId) return null;
    return {
      uri: `https://www.youtube.com/embed/${validId}?autoplay=1&playsinline=1&rel=0&modestbranding=1&fs=1`,
      headers: {
        Referer: 'https://www.youtube.com/',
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
      startInLoadingState={false}
      onLoadEnd={onReady}
      onError={onError}
      onHttpError={onError}
      onShouldStartLoadWithRequest={(request: WebViewNavigation) => isAllowedEmbedUrl(request.url)}
    />
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    backgroundColor: ink.bg,
  },
});
