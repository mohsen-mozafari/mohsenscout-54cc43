import { Platform, StyleSheet, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { ink } from '@/lib/scout/theme';

export type PlayerMode = 'embed' | 'web';

// Clean mobile Chrome UA without "; wv)" so Google/YouTube Sign-In & embeds work reliably on Android.
export const YOUTUBE_MOBILE_UA =
  Platform.OS === 'ios'
    ? 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
    : 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

const BOT_OR_RESTRICT_DETECT_JS = `
(function() {
  if (window.__scoutWatcher) return;
  window.__scoutWatcher = true;
  function check() {
    try {
      var text = (document.body && document.body.innerText || '').toLowerCase();
      if (text.indexOf('sign in to confirm') !== -1 || text.indexOf('confirm you’re not a bot') !== -1 || text.indexOf("confirm you're not a bot") !== -1) {
        window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'signin_required' }));
      } else if (text.indexOf('video unavailable') !== -1 || text.indexOf('playback on other websites has been disabled') !== -1) {
        window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'embed_restricted' }));
      }
    } catch (e) {}
  }
  setTimeout(check, 1800);
  setTimeout(check, 4200);
})();
true;
`;

export function YouTubeEmbed({
  videoId,
  mode,
  reloadKey,
  onLoaded,
  onError,
  onSignInRequired,
  onEmbedRestricted,
}: {
  videoId: string;
  mode: PlayerMode;
  reloadKey: number;
  onLoaded?: () => void;
  onError?: (message: string) => void;
  onSignInRequired?: () => void;
  onEmbedRestricted?: () => void;
}) {
  const uri =
    mode === 'embed'
      ? `https://www.youtube.com/embed/${videoId}?autoplay=1&playsinline=1&rel=0&modestbranding=1&fs=1&enablejsapi=1`
      : `https://m.youtube.com/watch?v=${videoId}`;

  const handleMessage = (event: WebViewMessageEvent) => {
    try {
      const payload: unknown = JSON.parse(event.nativeEvent.data);
      if (typeof payload !== 'object' || payload === null) return;
      const msgType = 'type' in payload ? payload.type : undefined;
      if (msgType === 'signin_required') onSignInRequired?.();
      if (msgType === 'embed_restricted') onEmbedRestricted?.();
    } catch {
      // Ignore unrelated postMessage frames.
    }
  };

  const source =
    mode === 'embed'
      ? { uri, headers: { Referer: 'https://www.youtube.com/' } }
      : { uri };

  return (
    <View style={styles.container}>
      <WebView
        key={`${videoId}:${mode}:${reloadKey}`}
        source={source}
        userAgent={YOUTUBE_MOBILE_UA}
        style={styles.webview}
        allowsFullscreenVideo
        allowsInlineMediaPlayback
        mediaPlaybackRequiresUserAction={false}
        javaScriptEnabled
        domStorageEnabled
        sharedCookiesEnabled
        thirdPartyCookiesEnabled
        setSupportMultipleWindows={false}
        mixedContentMode="compatibility"
        injectedJavaScript={BOT_OR_RESTRICT_DETECT_JS}
        onMessage={handleMessage}
        onLoadEnd={() => onLoaded?.()}
        onError={(event) => {
          onError?.(
            event.nativeEvent.description || 'Could not load the in-app YouTube player.',
          );
        }}
        onHttpError={(event) => {
          if (event.nativeEvent.statusCode >= 400) {
            onError?.(`YouTube player returned HTTP ${event.nativeEvent.statusCode}.`);
          }
        }}
        onShouldStartLoadWithRequest={(request) => {
          const url = request.url.toLowerCase();
          // Keep Google/YouTube auth & playback inside the WebView.
          if (
            url.startsWith('https://www.youtube.com/') ||
            url.startsWith('https://m.youtube.com/') ||
            url.startsWith('https://youtube.com/') ||
            url.startsWith('https://accounts.google.com/') ||
            url.startsWith('https://accounts.youtube.com/') ||
            url.startsWith('https://consent.youtube.com/') ||
            url.startsWith('https://consent.google.com/') ||
            url.startsWith('about:')
          ) {
            return true;
          }
          return false;
        }}
      />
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
  webview: {
    flex: 1,
    backgroundColor: ink.black,
  },
});
