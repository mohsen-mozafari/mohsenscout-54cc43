import { memo, useEffect, useMemo, useRef, type ComponentRef } from 'react';
import { StyleSheet } from 'react-native';
import {
  WebView,
  type WebViewMessageEvent,
  type WebViewNavigation,
} from 'react-native-webview';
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
  onVideoDimensions?: (width: number, height: number) => void;
  onRequestFullscreenToggle?: () => void;
};

/**
 * Clean, lightweight Cinema isolation for m.youtube.com/watch.
 * Critical rules:
 * - NEVER hide .sticky-player (YouTube puts that class on #player-container-id itself).
 * - NEVER set position:fixed on html/body (breaks YouTube's layout & IntersectionObserver).
 * - NEVER read document.body.innerText in a fast interval (causes main-thread reflow stalls).
 * - Drive time/playback/dimension updates from native <video> events.
 */
const CINEMA_ISOLATION_JS = `
(function() {
  if (window.__scoutCinemaInit) return;
  window.__scoutCinemaInit = true;

  var STYLE_ID = 'scout-cinema-isolation';
  var css = [
    'html, body { background: #000 !important; margin: 0 !important; padding: 0 !important; width: 100% !important; height: 100% !important; overflow: hidden !important; }',
    'ytm-mobile-topbar-renderer, .mobile-topbar-header, ytm-pivot-bar-renderer, ytm-watch-metadata, ytm-slim-video-metadata-section-renderer, ytm-item-section-renderer, ytm-engagement-panel-section-list-renderer, ytm-comments-entry-point-header-renderer, ytm-related-chip-cloud-renderer, .watch-below-the-player, .ytm-autonav-bar, .open-app-button, .upsell-dialog, ytm-mealbar-promo-renderer, ytm-consent-bump-v2-renderer, #header-bar { display: none !important; }',
    '#player-container-id { position: fixed !important; inset: 0 !important; top: 0 !important; left: 0 !important; right: 0 !important; bottom: 0 !important; width: 100vw !important; height: 100vh !important; max-width: 100vw !important; max-height: 100vh !important; margin: 0 !important; padding: 0 !important; background: #000 !important; z-index: 100 !important; display: flex !important; align-items: center !important; justify-content: center !important; }',
    '#player, #movie_player, .html5-video-player, .player-size { width: 100% !important; height: 100% !important; max-width: 100% !important; max-height: 100% !important; background: #000 !important; }',
    '.html5-video-container { width: 100% !important; height: 100% !important; }',
    'video.html5-main-video { width: 100% !important; height: 100% !important; left: 0 !important; top: 0 !important; object-fit: contain !important; background: #000 !important; }',
    'ytm-bottom-sheet-renderer, .bottom-sheet-container, ytm-dialog, .dialog-container, tp-yt-paper-dialog, .ytp-popup, .ytp-settings-menu { z-index: 500 !important; }'
  ].join('\\n');

  function post(payload) {
    try {
      window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify(payload));
    } catch (e) {}
  }

  function ensureStyle() {
    var root = document.head || document.documentElement;
    if (!root || document.getElementById(STYLE_ID)) return;
    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = css;
    root.appendChild(style);
  }

  ensureStyle();
  document.addEventListener('DOMContentLoaded', ensureStyle);
  window.addEventListener('load', ensureStyle);

  // Intercept YouTube's fullscreen button so our RN Auto-Landscape fullscreen handles it cleanly
  document.addEventListener('click', function(ev) {
    var target = ev.target;
    if (!target || !target.closest) return;
    var fsBtn = target.closest(
      '.fullscreen-icon, .ytp-fullscreen-button, button[aria-label*="Full screen" i], button[aria-label*="fullscreen" i], button[aria-label*="Exit full screen" i]'
    );
    if (fsBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      post({ type: 'toggle_fullscreen' });
    }
  }, true);

  var readySent = false;
  var lastTime = -1;
  var lastPlaying = null;
  var lastCaptions = null;
  var lastDims = '';
  var signInNotified = false;
  var autoplayTried = false;

  function markReady() {
    if (!readySent) {
      readySent = true;
      post({ type: 'ready' });
    }
  }

  function reportDimensions(video) {
    if (!video || !video.videoWidth || !video.videoHeight) return;
    var key = video.videoWidth + 'x' + video.videoHeight;
    if (key !== lastDims) {
      lastDims = key;
      post({ type: 'dimensions', width: video.videoWidth, height: video.videoHeight });
    }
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

  function reportTime(video) {
    if (!video || !Number.isFinite(video.currentTime)) return;
    var sec = Math.floor(video.currentTime);
    if (sec !== lastTime) {
      lastTime = sec;
      post({ type: 'time', seconds: sec });
    }
  }

  function bindVideo(video) {
    if (!video || video.__scoutBound) return;
    video.__scoutBound = true;
    ['loadedmetadata', 'loadeddata', 'canplay', 'playing', 'resize'].forEach(function(evt) {
      video.addEventListener(evt, function() {
        markReady();
        reportDimensions(video);
      });
    });
    video.addEventListener('timeupdate', function() {
      reportTime(video);
    });
    video.addEventListener('play', function() {
      markReady();
      if (lastPlaying !== true) {
        lastPlaying = true;
        post({ type: 'playback', playing: true });
      }
    });
    video.addEventListener('pause', function() {
      if (lastPlaying !== false) {
        lastPlaying = false;
        post({ type: 'playback', playing: false });
      }
    });
    if (!autoplayTried) {
      autoplayTried = true;
      if (video.paused && video.play) {
        video.play().catch(function() {});
      }
    }
  }

  // Lightweight watcher (only binds new <video> elements & checks captions/sign-in)
  var ticks = 0;
  setInterval(function() {
    ticks++;
    ensureStyle();
    var video = document.querySelector('video');
    if (video) {
      bindVideo(video);
      reportDimensions(video);
      if (video.readyState >= 2 || video.currentTime > 0 || !video.paused) {
        markReady();
      }
      var captionsOn = detectCaptions(video);
      if (captionsOn !== lastCaptions) {
        lastCaptions = captionsOn;
        post({ type: 'captions', enabled: captionsOn });
      }
    }
    // Only check for bot/sign-in wall occasionally and using textContent (no layout reflow)
    if (!signInNotified && ticks % 3 === 0 && (!video || video.readyState < 2)) {
      var text = (document.body && document.body.textContent) || '';
      if (/sign in to confirm you.?re not a bot/i.test(text) || /confirm your age/i.test(text)) {
        signInNotified = true;
        markReady();
        post({ type: 'signin_required' });
      }
    }
  }, 1000);
})();
true;
`;

/**
 * Clean Embed watcher for youtube.com/embed.
 * Critical rules:
 * - NEVER match "watch on youtube" globally (every normal embed has that button!).
 * - Only report embed_restricted when YouTube's actual .ytp-error overlay is shown.
 * - Use native <video> events for smooth playback without main-thread reflows.
 */
const EMBED_WATCH_JS = `
(function() {
  if (window.__scoutEmbedInit) return;
  window.__scoutEmbedInit = true;

  var STYLE_ID = 'scout-embed-fit';
  function ensureStyle() {
    var root = document.head || document.documentElement;
    if (!root || document.getElementById(STYLE_ID)) return;
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = 'html, body, #player, .html5-video-player { width: 100% !important; height: 100% !important; margin: 0 !important; padding: 0 !important; background: #000 !important; overflow: hidden !important; } video { width: 100% !important; height: 100% !important; object-fit: contain !important; left: 0 !important; top: 0 !important; }';
    root.appendChild(st);
  }
  ensureStyle();

  var readySent = false;
  var notified = false;
  var lastTime = -1;
  var lastPlaying = null;
  var lastCaptions = null;
  var lastDims = '';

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

  document.addEventListener('click', function(ev) {
    var target = ev.target;
    if (!target || !target.closest) return;
    var fsBtn = target.closest('.ytp-fullscreen-button, button[aria-label*="Full screen" i], button[aria-label*="Exit full screen" i]');
    if (fsBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      post({ type: 'toggle_fullscreen' });
    }
  }, true);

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

  function reportDimensions(video) {
    if (!video || !video.videoWidth || !video.videoHeight) return;
    var key = video.videoWidth + 'x' + video.videoHeight;
    if (key !== lastDims) {
      lastDims = key;
      post({ type: 'dimensions', width: video.videoWidth, height: video.videoHeight });
    }
  }

  function bindVideo(video) {
    if (!video || video.__scoutBound) return;
    video.__scoutBound = true;
    ['loadedmetadata', 'loadeddata', 'canplay', 'playing', 'resize'].forEach(function(evt) {
      video.addEventListener(evt, function() {
        markReady();
        reportDimensions(video);
      });
    });
    video.addEventListener('timeupdate', function() {
      if (!Number.isFinite(video.currentTime)) return;
      var sec = Math.floor(video.currentTime);
      if (sec !== lastTime) {
        lastTime = sec;
        post({ type: 'time', seconds: sec });
      }
    });
    video.addEventListener('play', function() {
      markReady();
      if (lastPlaying !== true) {
        lastPlaying = true;
        post({ type: 'playback', playing: true });
      }
    });
    video.addEventListener('pause', function() {
      if (lastPlaying !== false) {
        lastPlaying = false;
        post({ type: 'playback', playing: false });
      }
    });
  }

  setInterval(function() {
    ensureStyle();
    var video = document.querySelector('video');
    if (video) {
      bindVideo(video);
      reportDimensions(video);
      if (video.readyState >= 2 || video.currentTime > 0 || !video.paused) {
        markReady();
      }
      var captionsOn = detectCaptions(video);
      if (captionsOn !== lastCaptions) {
        lastCaptions = captionsOn;
        post({ type: 'captions', enabled: captionsOn });
      }
    }
    if (notified) return;
    var errEl = document.querySelector('.ytp-error, .ytp-error-content-wrap-reason');
    if (errEl) {
      var errText = (errEl.textContent || '').trim();
      if (errText) {
        if (/sign in to confirm/i.test(errText) || /not a bot/i.test(errText)) {
          notified = true;
          markReady();
          post({ type: 'signin_required' });
          return;
        }
        if (
          /error\\s*15[0-9]/i.test(errText) ||
          /152-4/i.test(errText) ||
          /playback on other websites/i.test(errText) ||
          /video unavailable/i.test(errText) ||
          /disabled by the video owner/i.test(errText)
        ) {
          notified = true;
          markReady();
          post({ type: 'embed_restricted' });
        }
      }
    }
  }, 1000);
})();
true;
`;

export const YOUTUBE_MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

const EMBED_REFERER = 'https://www.mohsenscout.app/';

function isAllowedNavigation(req: WebViewNavigation, mode: PlayerMode): boolean {
  const url = req.url || '';
  if (!url) return false;
  // Always allow subframes (YouTube player scripts, analytics, captions, ads/consent iframes)
  if ('isTopFrame' in req && req.isTopFrame === false) return true;
  if (url === 'about:blank') return true;
  // Never let intent:// or vnd.youtube: hijack the player into external apps/browsers
  if (!/^https?:\/\//i.test(url)) return false;

  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const isGoogleAuth =
      host === 'accounts.google.com' ||
      host === 'consent.youtube.com' ||
      host === 'consent.google.com';
    if (isGoogleAuth) return true;

    const isYouTube =
      host === 'www.youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'youtube.com' ||
      host === 'www.youtube-nocookie.com';
    if (!isYouTube) return false;

    if (mode === 'embed') {
      // Keep embed locked to the embed URL so clicking the YouTube watermark never opens a full page or browser
      return parsed.pathname.startsWith('/embed/');
    }
    return parsed.pathname.startsWith('/watch') || parsed.pathname.startsWith('/shorts/');
  } catch {
    return false;
  }
}

export const YouTubeEmbed = memo(function YouTubeEmbed({
  videoId,
  mode = 'embed',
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
  onVideoDimensions,
  onRequestFullscreenToggle,
}: YouTubeEmbedProps) {
  const webRef = useRef<ComponentRef<typeof WebView>>(null);
  const loadedKeyRef = useRef<string | null>(null);
  const currentKey = `${videoId}:${mode}`;

  // Store latest callbacks in a ref so parent re-renders (e.g. every-second currentTime updates)
  // NEVER cause WebView prop churn or playback stalls.
  const callbacksRef = useRef({
    onLoadStart,
    onLoadEnd,
    onReady,
    onError,
    onEmbedRestricted,
    onSignInRequired,
    onTimeUpdate,
    onPlaybackChange,
    onCaptionsChange,
    onVideoDimensions,
    onRequestFullscreenToggle,
  });
  callbacksRef.current = {
    onLoadStart,
    onLoadEnd,
    onReady,
    onError,
    onEmbedRestricted,
    onSignInRequired,
    onTimeUpdate,
    onPlaybackChange,
    onCaptionsChange,
    onVideoDimensions,
    onRequestFullscreenToggle,
  };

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

  // Memoize source so <WebView> never receives a new object reference on parent state updates
  const source = useMemo(
    () =>
      mode === 'watch'
        ? {
            uri: `https://m.youtube.com/watch?v=${encodeURIComponent(videoId)}&playsinline=1`,
          }
        : {
            uri: `https://www.youtube.com/embed/${encodeURIComponent(videoId)}?autoplay=1&playsinline=1&controls=1&fs=1&rel=0&modestbranding=1&iv_load_policy=3&cc_load_policy=0&enablejsapi=1&origin=${encodeURIComponent('https://www.mohsenscout.app')}`,
            headers: { Referer: EMBED_REFERER },
          },
    [videoId, mode],
  );

  const injectedJs = mode === 'watch' ? CINEMA_ISOLATION_JS : EMBED_WATCH_JS;

  return (
    <WebView
      ref={webRef}
      key={currentKey}
      source={source}
      style={styles.webview}
      userAgent={YOUTUBE_MOBILE_UA}
      allowsFullscreenVideo={false}
      allowsInlineMediaPlayback
      mediaPlaybackRequiresUserAction={false}
      javaScriptEnabled
      domStorageEnabled
      sharedCookiesEnabled
      thirdPartyCookiesEnabled
      androidLayerType="hardware"
      scrollEnabled={false}
      bounces={false}
      setSupportMultipleWindows={false}
      injectedJavaScript={injectedJs}
      onShouldStartLoadWithRequest={(req) => isAllowedNavigation(req, mode)}
      onLoadStart={() => {
        if (loadedKeyRef.current !== currentKey) {
          callbacksRef.current.onLoadStart?.();
        }
      }}
      onLoadProgress={(event) => {
        if (event.nativeEvent.progress >= 0.85) {
          loadedKeyRef.current = currentKey;
          callbacksRef.current.onReady?.();
        }
      }}
      onLoad={() => {
        loadedKeyRef.current = currentKey;
        callbacksRef.current.onLoadEnd?.();
      }}
      onLoadEnd={() => {
        loadedKeyRef.current = currentKey;
        callbacksRef.current.onLoadEnd?.();
      }}
      onError={() => callbacksRef.current.onError?.()}
      onHttpError={(event) => {
        if (event.nativeEvent.statusCode >= 400) {
          callbacksRef.current.onError?.();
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
          const width = 'width' in parsed ? parsed.width : undefined;
          const height = 'height' in parsed ? parsed.height : undefined;
          const cb = callbacksRef.current;
          if (type === 'ready') {
            loadedKeyRef.current = currentKey;
            cb.onReady?.();
          }
          if (type === 'embed_restricted') cb.onEmbedRestricted?.();
          if (type === 'signin_required') cb.onSignInRequired?.();
          if (type === 'time' && typeof seconds === 'number') {
            loadedKeyRef.current = currentKey;
            cb.onTimeUpdate?.(seconds);
          }
          if (type === 'playback' && typeof playing === 'boolean') {
            loadedKeyRef.current = currentKey;
            cb.onPlaybackChange?.(playing);
          }
          if (type === 'captions' && typeof enabled === 'boolean') {
            cb.onCaptionsChange?.(enabled);
          }
          if (type === 'dimensions' && typeof width === 'number' && typeof height === 'number') {
            cb.onVideoDimensions?.(width, height);
          }
          if (type === 'toggle_fullscreen') {
            cb.onRequestFullscreenToggle?.();
          }
        } catch {
          // Ignore malformed bridge messages
        }
      }}
    />
  );
});

const styles = StyleSheet.create({
  webview: {
    flex: 1,
    width: '100%',
    height: '100%',
    backgroundColor: ink.black,
  },
});
