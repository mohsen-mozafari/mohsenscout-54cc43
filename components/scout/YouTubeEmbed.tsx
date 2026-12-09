import { useEffect, useRef, type ComponentRef } from 'react';
import { StyleSheet } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
import { ink } from '@/lib/scout/theme';

export type PlayerMode = 'watch' | 'embed';

export type PlayerCommand =
  | { type: 'togglePlay'; key: number }
  | { type: 'seekBy'; seconds: number; key: number }
  | { type: 'toggleCaptions'; key: number }
  | { type: 'openSettings'; key: number };

export type YouTubeEmbedProps = {
  videoId: string;
  mode?: PlayerMode;
  seekRequest?: { seconds: number; key: number } | null;
  command?: PlayerCommand | null;
  onLoadStart?: () => void;
  onLoadEnd?: () => void;
  onReady?: () => void;
  onError?: () => void;
  onEmbedRestricted?: () => void;
  onSignInRequired?: () => void;
  onTimeUpdate?: (seconds: number) => void;
  onPlaybackChange?: (playing: boolean) => void;
  onCaptionsChange?: (enabled: boolean) => void;
};

const CINEMA_ISOLATION_JS = `
(function() {
  var STYLE_ID = 'scout-cinema-isolation';
  var css = [
    'html, body { background: #000 !important; margin: 0 !important; padding: 0 !important; overflow: hidden !important; width: 100vw !important; height: 100vh !important; }',
    'ytm-mobile-topbar-renderer, .mobile-topbar-header, ytm-pivot-bar-renderer, ytm-watch-metadata, ytm-slim-video-metadata-section-renderer, ytm-item-section-renderer, ytm-engagement-panel-section-list-renderer, ytm-comments-entry-point-header-renderer, ytm-related-chip-cloud-renderer, .watch-below-the-player, .ytm-autonav-bar, .open-app-button, .upsell-dialog, ytm-mealbar-promo-renderer, ytm-consent-bump-v2-renderer { display: none !important; visibility: hidden !important; height: 0 !important; max-height: 0 !important; overflow: hidden !important; pointer-events: none !important; }',
    '#player-container-id { position: fixed !important; top: 0 !important; left: 0 !important; right: 0 !important; bottom: 0 !important; width: 100vw !important; height: 100vh !important; max-width: 100vw !important; max-height: 100vh !important; margin: 0 !important; padding: 0 !important; z-index: 100 !important; background: #000 !important; }',
    '#player, #movie_player, .html5-video-player, .player-size, .html5-video-container, video.html5-main-video { width: 100% !important; height: 100% !important; max-width: 100% !important; max-height: 100% !important; left: 0 !important; top: 0 !important; object-fit: contain !important; background: #000 !important; }',
    '#player-control-container, .player-controls-content, .player-controls-top, .player-controls-middle, .player-controls-bottom, .ytp-chrome-bottom, .ytp-chrome-top { pointer-events: auto !important; }',
    'ytm-bottom-sheet-renderer, .bottom-sheet-container, ytm-dialog, .dialog-container, tp-yt-paper-dialog, .ytp-popup, .ytp-settings-menu { z-index: 500 !important; pointer-events: auto !important; }'
  ].join('\\n');

  function post(payload) {
    try {
      window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify(payload));
    } catch (e) {}
  }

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

  var readySent = false;
  var lastTime = -1;
  var lastPlaying = null;
  var lastCaptions = null;
  var signInNotified = false;

  function markReady() {
    if (!readySent) {
      readySent = true;
      post({ type: 'ready' });
    }
  }

  function bindVideo(video) {
    if (!video || video.__scoutBound) return;
    video.__scoutBound = true;
    ['loadeddata', 'canplay', 'playing', 'timeupdate'].forEach(function(evt) {
      video.addEventListener(evt, markReady);
    });
    video.addEventListener('play', function() {
      markReady();
      lastPlaying = true;
      post({ type: 'playback', playing: true });
    });
    video.addEventListener('pause', function() {
      lastPlaying = false;
      post({ type: 'playback', playing: false });
    });
  }

  function detectCaptions(video) {
    var ccBtn = document.querySelector(
      '.ytp-subtitles-button, button[aria-label*="Captions" i], button[aria-label*="Subtitles" i], button[aria-label*="زیرنویس"]'
    );
    if (ccBtn) {
      var pressed = ccBtn.getAttribute('aria-pressed');
      if (pressed === 'true') return true;
      if (pressed === 'false') return false;
    }
    if (video && video.textTracks) {
      for (var i = 0; i < video.textTracks.length; i++) {
        if (video.textTracks[i].mode === 'showing') return true;
      }
    }
    return false;
  }

  setInterval(function() {
    applyStyle();
    var video = document.querySelector('video');
    if (video) {
      bindVideo(video);
      if (video.readyState >= 2 || video.currentTime > 0 || !video.paused) {
        markReady();
      }
      if (Number.isFinite(video.currentTime)) {
        var sec = Math.floor(video.currentTime);
        if (sec !== lastTime) {
          lastTime = sec;
          post({ type: 'time', seconds: sec });
        }
      }
      var isPlaying = !video.paused && !video.ended;
      if (isPlaying !== lastPlaying) {
        lastPlaying = isPlaying;
        post({ type: 'playback', playing: isPlaying });
      }
      var captionsOn = detectCaptions(video);
      if (captionsOn !== lastCaptions) {
        lastCaptions = captionsOn;
        post({ type: 'captions', enabled: captionsOn });
      }
    }
    if (!signInNotified) {
      var text = (document.body && document.body.innerText) || '';
      if (/sign in to confirm you.?re not a bot/i.test(text) || /confirm your age/i.test(text)) {
        signInNotified = true;
        markReady();
        post({ type: 'signin_required' });
      }
    }
  }, 600);
})();
true;
`;

const EMBED_WATCH_JS = `
(function() {
  var readySent = false;
  var notified = false;
  var lastTime = -1;
  var lastPlaying = null;
  var lastCaptions = null;

  function post(payload) {
    try {
      window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify(payload));
    } catch (e) {}
  }

  function markReady() {
    if (!readySent) {
      readySent = true;
      post({ type: 'ready' });
    }
  }

  function detectCaptions(video) {
    var ccBtn = document.querySelector('.ytp-subtitles-button');
    if (ccBtn) {
      var pressed = ccBtn.getAttribute('aria-pressed');
      if (pressed === 'true') return true;
      if (pressed === 'false') return false;
    }
    if (video && video.textTracks) {
      for (var i = 0; i < video.textTracks.length; i++) {
        if (video.textTracks[i].mode === 'showing') return true;
      }
    }
    return false;
  }

  setInterval(function() {
    var video = document.querySelector('video');
    if (video) {
      if (video.readyState >= 2 || video.currentTime > 0 || !video.paused) {
        markReady();
      }
      if (Number.isFinite(video.currentTime)) {
        var sec = Math.floor(video.currentTime);
        if (sec !== lastTime) {
          lastTime = sec;
          post({ type: 'time', seconds: sec });
        }
      }
      var isPlaying = !video.paused && !video.ended;
      if (isPlaying !== lastPlaying) {
        lastPlaying = isPlaying;
        post({ type: 'playback', playing: isPlaying });
      }
      var captionsOn = detectCaptions(video);
      if (captionsOn !== lastCaptions) {
        lastCaptions = captionsOn;
        post({ type: 'captions', enabled: captionsOn });
      }
    }
    if (notified) return;
    var text = (document.body && document.body.innerText) || '';
    if (/sign in to confirm/i.test(text) || /confirm you.?re not a bot/i.test(text)) {
      notified = true;
      markReady();
      post({ type: 'signin_required' });
      return;
    }
    if (/error\\s*15[0-9]/i.test(text) || /152-4/i.test(text) || /watch on youtube/i.test(text) || /video unavailable/i.test(text)) {
      notified = true;
      markReady();
      post({ type: 'embed_restricted' });
    }
  }, 700);
})();
true;
`;

export const YOUTUBE_MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

export function YouTubeEmbed({
  videoId,
  mode = 'watch',
  seekRequest,
  command,
  onLoadStart,
  onLoadEnd,
  onReady,
  onError,
  onEmbedRestricted,
  onSignInRequired,
  onTimeUpdate,
  onPlaybackChange,
  onCaptionsChange,
}: YouTubeEmbedProps) {
  const webRef = useRef<ComponentRef<typeof WebView>>(null);
  const loadedKeyRef = useRef<string | null>(null);
  const currentKey = `${videoId}:${mode}`;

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

  useEffect(() => {
    if (!command) return;
    if (command.type === 'togglePlay') {
      webRef.current?.injectJavaScript(`
        (function() {
          var v = document.querySelector('video');
          if (!v) return;
          if (v.paused || v.ended) {
            v.play && v.play().catch(function(){});
          } else {
            v.pause && v.pause();
          }
        })();
        true;
      `);
      return;
    }
    if (command.type === 'seekBy') {
      const delta = Math.trunc(command.seconds);
      webRef.current?.injectJavaScript(`
        (function() {
          var v = document.querySelector('video');
          if (!v || !Number.isFinite(v.currentTime)) return;
          var next = Math.max(0, v.currentTime + (${delta}));
          if (Number.isFinite(v.duration) && v.duration > 0) {
            next = Math.min(v.duration, next);
          }
          v.currentTime = next;
        })();
        true;
      `);
      return;
    }
    if (command.type === 'toggleCaptions') {
      webRef.current?.injectJavaScript(`
        (function() {
          var ccBtn = document.querySelector(
            '.ytp-subtitles-button, button[aria-label*="Captions" i], button[aria-label*="Subtitles" i], button[aria-label*="زیرنویس"]'
          );
          if (ccBtn) {
            ccBtn.click();
          } else {
            var v = document.querySelector('video');
            if (v && v.textTracks && v.textTracks.length > 0) {
              var anyShowing = false;
              for (var i = 0; i < v.textTracks.length; i++) {
                if (v.textTracks[i].mode === 'showing') anyShowing = true;
              }
              for (var j = 0; j < v.textTracks.length; j++) {
                v.textTracks[j].mode = anyShowing ? 'disabled' : (j === 0 ? 'showing' : 'disabled');
              }
            }
          }
        })();
        true;
      `);
      return;
    }
    if (command.type === 'openSettings') {
      webRef.current?.injectJavaScript(`
        (function() {
          var player = document.querySelector('#movie_player, .html5-video-player, #player-container-id');
          if (player) {
            player.click && player.click();
          }
          setTimeout(function() {
            var btn = document.querySelector(
              '.ytp-settings-button, button[aria-label*="Playback settings" i], button[aria-label*="Settings" i], button[aria-label*="More options" i]'
            );
            if (btn) btn.click();
          }, 120);
        })();
        true;
      `);
    }
  }, [command]);

  const source =
    mode === 'watch'
      ? {
          uri: `https://m.youtube.com/watch?v=${encodeURIComponent(videoId)}&playsinline=1`,
        }
      : {
          uri: `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1&playsinline=1&controls=1&fs=1&rel=0&modestbranding=1&cc_load_policy=0&enablejsapi=1`,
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
      onLoadStart={() => {
        if (loadedKeyRef.current !== currentKey) {
          onLoadStart?.();
        }
      }}
      onLoadProgress={(event) => {
        if (event.nativeEvent.progress >= 0.85) {
          loadedKeyRef.current = currentKey;
          onReady?.();
        }
      }}
      onLoad={() => {
        loadedKeyRef.current = currentKey;
        onLoadEnd?.();
      }}
      onLoadEnd={() => {
        loadedKeyRef.current = currentKey;
        onLoadEnd?.();
      }}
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
          const playing = 'playing' in parsed ? parsed.playing : undefined;
          const enabled = 'enabled' in parsed ? parsed.enabled : undefined;
          if (type === 'ready') {
            loadedKeyRef.current = currentKey;
            onReady?.();
          } else if (type === 'signin_required') {
            loadedKeyRef.current = currentKey;
            onSignInRequired?.();
          } else if (type === 'embed_restricted') {
            onEmbedRestricted?.();
          } else if (type === 'time' && typeof seconds === 'number') {
            loadedKeyRef.current = currentKey;
            onTimeUpdate?.(seconds);
          } else if (type === 'playback' && typeof playing === 'boolean') {
            loadedKeyRef.current = currentKey;
            onPlaybackChange?.(playing);
          } else if (type === 'captions' && typeof enabled === 'boolean') {
            onCaptionsChange?.(enabled);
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
