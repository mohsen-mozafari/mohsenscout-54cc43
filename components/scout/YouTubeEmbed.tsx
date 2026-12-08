import { useEffect, useRef, type ComponentRef } from 'react';
import { StyleSheet } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { ink } from '@/lib/scout/theme';

export type PlayerMode = 'watch' | 'embed';

export type YouTubeEmbedProps = {
  videoId: string;
  mode?: PlayerMode;
  seekRequest?: { seconds: number; key: number } | null;
  onLoadStart?: () => void;
  onLoadEnd?: () => void;
  onError?: () => void;
  onEmbedRestricted?: () => void;
  onSignInRequired?: () => void;
  onTimeUpdate?: (seconds: number) => void;
};

const CINEMA_ISOLATION_JS = `
(function() {
  var STYLE_ID = 'scout-cinema-isolation';
  var css = [
    'html, body { background: #000 !important; margin: 0 !important; padding: 0 !important; overflow: hidden !important; width: 100vw !important; height: 100vh !important; }',
    'ytm-mobile-topbar-renderer, header, ytm-pivot-bar-renderer, ytm-item-section-renderer, ytm-single-column-watch-next-results-renderer > :not(.player-container):not(#player-container-id), ytm-watch-metadata, ytm-slim-video-metadata-section-renderer, ytm-engagement-panel-section-list-renderer, .mobile-topbar-header, .watch-below-the-player, .ytm-autonav-bar, .open-app-button, .upsell-dialog, ytm-mealbar-promo-renderer, ytm-consent-bump-v2-renderer { display: none !important; visibility: hidden !important; height: 0 !important; max-height: 0 !important; overflow: hidden !important; pointer-events: none !important; }',
    '#player-container-id, .player-container, #player, #movie_player, .html5-video-player { position: fixed !important; top: 0 !important; left: 0 !important; right: 0 !important; bottom: 0 !important; width: 100vw !important; height: 100vh !important; max-width: 100vw !important; max-height: 100vh !important; min-height: 100vh !important; margin: 0 !important; padding: 0 !important; z-index: 2147483640 !important; background: #000 !important; }',
    '.player-size, .html5-video-container, video.html5-main-video { width: 100vw !important; height: 100vh !important; max-width: 100vw !important; max-height: 100vh !important; left: 0 !important; top: 0 !important; object-fit: contain !important; background: #000 !important; }'
  ].join('\\n');

  function applyStyle() {
    if (!document.head && !document.documentElement) return;
    if (!document.getElementById(STYLE_ID)) {
      var style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = css;
      (document.head || document.documentElement).appendChild(style);
    }
    window.scrollTo(0, 0);
  }

  applyStyle();
  document.addEventListener('DOMContentLoaded', applyStyle);
  window.addEventListener('load', applyStyle);

  var lastTime = -1;
  var signInNotified = false;
  setInterval(function() {
    applyStyle();
    var video = document.querySelector('video');
    if (video && Number.isFinite(video.currentTime)) {
      var sec = Math.floor(video.currentTime);
      if (sec !== lastTime) {
        lastTime = sec;
        window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'time', seconds: sec }));
      }
    }
    if (!signInNotified) {
      var text = (document.body && document.body.innerText) || '';
      if (/sign in to confirm you.?re not a bot/i.test(text) || /confirm your age/i.test(text)) {
        signInNotified = true;
        window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'signin_required' }));
      }
    }
  }, 1000);
})();
true;
`;

const EMBED_WATCH_JS = `
(function() {
  var notified = false;
  var lastTime = -1;
  setInterval(function() {
    var video = document.querySelector('video');
    if (video && Number.isFinite(video.currentTime)) {
      var sec = Math.floor(video.currentTime);
      if (sec !== lastTime) {
        lastTime = sec;
        window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'time', seconds: sec }));
      }
    }
    if (notified) return;
    var text = (document.body && document.body.innerText) || '';
    if (/sign in to confirm/i.test(text) || /confirm you.?re not a bot/i.test(text)) {
      notified = true;
      window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'signin_required' }));
      return;
    }
    if (/error\\s*15[0-9]/i.test(text) || /152-4/i.test(text) || /watch on youtube/i.test(text) || /video unavailable/i.test(text)) {
      notified = true;
      window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({ type: 'embed_restricted' }));
    }
  }, 1100);
})();
true;
`;

export const YOUTUBE_MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

export function YouTubeEmbed({
  videoId,
  mode = 'watch',
  seekRequest,
  onLoadStart,
  onLoadEnd,
  onError,
  onEmbedRestricted,
  onSignInRequired,
  onTimeUpdate,
}: YouTubeEmbedProps) {
  const webRef = useRef<ComponentRef<typeof WebView>>(null);

  useEffect(() => {
    if (!seekRequest) return;
    const sec = Math.max(0, Math.floor(seekRequest.seconds));
    webRef.current?.injectJavaScript(`
      (function() {
        var v = document.querySelector('video');
        if (v) {
          v.currentTime = ${sec};
          v.play && v.play().catch(function(){});
        }
      })();
      true;
    `);
  }, [seekRequest]);

  const source =
    mode === 'watch'
      ? {
          uri: `https://m.youtube.com/watch?v=${encodeURIComponent(videoId)}&playsinline=1`,
        }
      : {
          uri: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1&playsinline=1&rel=0&modestbranding=1&enablejsapi=1`,
          headers: { Referer: 'https://www.youtube.com/' },
        };

  return (
    <WebView
      ref={webRef}
      key={`${videoId}:${mode}`}
      source={source}
      style={styles.webview}
      userAgent={YOUTUBE_MOBILE_UA}
      allowsFullscreenVideo
      allowsInlineMediaPlayback
      mediaPlaybackRequiresUserAction={false}
      javaScriptEnabled
      domStorageEnabled
      sharedCookiesEnabled
      thirdPartyCookiesEnabled
      scrollEnabled={false}
      bounces={false}
      setSupportMultipleWindows={false}
      injectedJavaScriptBeforeContentLoaded={mode === 'watch' ? CINEMA_ISOLATION_JS : ''}
      injectedJavaScript={mode === 'watch' ? CINEMA_ISOLATION_JS : EMBED_WATCH_JS}
      onLoadStart={() => onLoadStart?.()}
      onLoadEnd={() => onLoadEnd?.()}
      onError={() => onError?.()}
      onHttpError={(event) => {
        if (event.nativeEvent.statusCode >= 400) {
          onError?.();
        }
      }}
      onMessage={(event: WebViewMessageEvent) => {
        try {
          const parsed: unknown = JSON.parse(event.nativeEvent.data);
          if (!parsed || typeof parsed !== 'object') return;
          const type = 'type' in parsed ? parsed.type : undefined;
          const seconds = 'seconds' in parsed ? parsed.seconds : undefined;
          if (type === 'signin_required') {
            onSignInRequired?.();
          } else if (type === 'embed_restricted') {
            onEmbedRestricted?.();
          } else if (type === 'time' && typeof seconds === 'number') {
            onTimeUpdate?.(seconds);
          }
        } catch {
          // Ignore non-JSON messages
        }
      }}
    />
  );
}

const styles = StyleSheet.create({
  webview: {
    flex: 1,
    backgroundColor: ink.black,
  },
});
