import { memo, useEffect, useMemo, useRef, type ComponentRef } from 'react';
import { StyleSheet } from 'react-native';
import {
  WebView,
  type WebViewMessageEvent,
  type WebViewNavigation,
} from 'react-native-webview';

export type VideoFitMode = 'contain' | 'cover';

export type PlayerCommand =
  | { type: 'togglePlay'; key: number }
  | { type: 'seekBy'; seconds: number; key: number }
  | { type: 'toggleCaptions'; key: number }
  | { type: 'setSpeed'; rate: number; key: number }
  | { type: 'setFitMode'; fit: VideoFitMode; key: number }
  | { type: 'openSettings'; key: number };

export type YouTubeEmbedProps = {
  videoId: string;
  seekRequest?: { seconds: number; key: number } | null;
  command?: PlayerCommand | null;
  onLoadStart?: () => void;
  onLoadEnd?: () => void;
  onReady?: () => void;
  onError?: () => void;
  onSignInRequired?: () => void;
  onTimeUpdate?: (seconds: number) => void;
  onDurationChange?: (seconds: number) => void;
  onPlaybackChange?: (playing: boolean) => void;
  onCaptionsChange?: (enabled: boolean) => void;
  onSpeedChange?: (rate: number) => void;
  onVideoDimensions?: (width: number, height: number) => void;
  onRequestFullscreenToggle?: () => void;
  onUserActivity?: () => void;
};

/**
 * Dedicated Cinema-mode YouTube engine for m.youtube.com/watch.
 *
 * Key guarantees:
 * - Uses % sizing (never 100vw/100vh) so Android WebView resizes (16:9 <-> 9:16 Shorts <-> Landscape Fullscreen)
 *   stay centered with zero offset or dead margins.
 * - Uses a guarded MutationObserver on <video> inline styles to override YouTube's dynamic pixel offsets.
 * - Guards against YouTube's spurious resize/visibility auto-pause when toggling Shorts or rotating.
 * - Controls captions, speed, seek, and settings via #movie_player API with mobile DOM fallbacks.
 * - Keeps YouTube bottom sheets/dialogs above the player layer so native settings/captions menus work.
 * - Emits passive user_activity events so fullscreen overlays auto-hide cleanly.
 */
const CINEMA_ISOLATION_JS = `
(function() {
  if (window.__scoutCinemaInit) return;
  window.__scoutCinemaInit = true;

  var STYLE_ID = 'scout-cinema-isolation';
  window.__scoutFitMode = 'contain';
  window.__scoutUserPaused = false;
  window.__scoutLastResizeAt = 0;
  window.__scoutResizeRetries = 0;
  window.__scoutEnforcingStyle = false;

  var css = [
    'html, body { background: #000 !important; margin: 0 !important; padding: 0 !important; width: 100% !important; height: 100% !important; overflow: hidden !important; -webkit-tap-highlight-color: transparent !important; }',
    'ytm-mobile-topbar-renderer, .mobile-topbar-header, ytm-pivot-bar-renderer, ytm-watch-metadata, ytm-slim-video-metadata-section-renderer, ytm-item-section-renderer, ytm-engagement-panel-section-list-renderer, ytm-comments-entry-point-header-renderer, ytm-related-chip-cloud-renderer, .watch-below-the-player, .ytm-autonav-bar, .open-app-button, .upsell-dialog, ytm-mealbar-promo-renderer, ytm-consent-bump-v2-renderer, #header-bar { display: none !important; }',
    '#player-container-id { position: fixed !important; inset: 0 !important; top: 0 !important; left: 0 !important; right: 0 !important; bottom: 0 !important; width: 100% !important; height: 100% !important; max-width: 100% !important; max-height: 100% !important; margin: 0 !important; padding: 0 !important; background: #000 !important; z-index: 100 !important; }',
    '#player, #movie_player, .html5-video-player, .player-size, .html5-video-container { position: relative !important; width: 100% !important; height: 100% !important; max-width: 100% !important; max-height: 100% !important; top: 0 !important; left: 0 !important; margin: 0 !important; padding: 0 !important; background: #000 !important; }',
    'video.html5-main-video { position: absolute !important; top: 0 !important; left: 0 !important; right: 0 !important; bottom: 0 !important; width: 100% !important; height: 100% !important; margin: auto !important; transform: none !important; background: #000 !important; }',
    'ytm-bottom-sheet-renderer, .bottom-sheet-container, ytm-dialog, .dialog-container, tp-yt-paper-dialog, tp-yt-iron-overlay-backdrop, .ytp-popup, .ytp-settings-menu, .ytm-menu-popup, ytm-menu-renderer, div[role="dialog"], div[role="menu"], .yt-spec-bottom-sheet-layout { z-index: 9999 !important; }'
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

  function getPlayer() {
    return document.getElementById('movie_player') || document.querySelector('.html5-video-player');
  }

  function getVideo() {
    return document.querySelector('video.html5-main-video') || document.querySelector('video');
  }

  function enforceVideoLayout(video) {
    if (!video || window.__scoutEnforcingStyle) return;
    window.__scoutEnforcingStyle = true;
    try {
      video.style.setProperty('position', 'absolute', 'important');
      video.style.setProperty('top', '0', 'important');
      video.style.setProperty('left', '0', 'important');
      video.style.setProperty('right', '0', 'important');
      video.style.setProperty('bottom', '0', 'important');
      video.style.setProperty('width', '100%', 'important');
      video.style.setProperty('height', '100%', 'important');
      video.style.setProperty('max-width', '100%', 'important');
      video.style.setProperty('max-height', '100%', 'important');
      video.style.setProperty('margin', 'auto', 'important');
      video.style.setProperty('transform', 'none', 'important');
      video.style.setProperty('object-fit', window.__scoutFitMode || 'contain', 'important');
    } finally {
      window.__scoutEnforcingStyle = false;
    }
  }

  ensureStyle();
  document.addEventListener('DOMContentLoaded', ensureStyle);
  window.addEventListener('load', ensureStyle);

  // Passive user activity signal for auto-hiding fullscreen HUD
  var lastActivityAt = 0;
  function notifyActivity() {
    var now = Date.now();
    if (now - lastActivityAt > 250) {
      lastActivityAt = now;
      post({ type: 'user_activity' });
    }
  }
  document.addEventListener('touchstart', notifyActivity, { passive: true, capture: true });
  document.addEventListener('pointerdown', notifyActivity, { passive: true, capture: true });

  // Intercept YouTube's fullscreen button & track explicit play/pause clicks
  document.addEventListener('click', function(ev) {
    notifyActivity();
    var target = ev.target;
    if (!target || !target.closest) return;

    var fsBtn = target.closest(
      '.fullscreen-icon, .ytp-fullscreen-button, button[aria-label*="Full screen" i], button[aria-label*="fullscreen" i], button[aria-label*="Exit full screen" i]'
    );
    if (fsBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      post({ type: 'toggle_fullscreen' });
      return;
    }

    var playPauseBtn = target.closest(
      '.player-controls-middle button, .ytp-play-button, button[aria-label*="Pause" i], button[aria-label*="Play" i]'
    );
    if (playPauseBtn) {
      var label = (playPauseBtn.getAttribute('aria-label') || '').toLowerCase();
      if (label.indexOf('pause') !== -1) {
        window.__scoutUserPaused = true;
      } else if (label.indexOf('play') !== -1) {
        window.__scoutUserPaused = false;
      }
    }
  }, true);

  // Handle container resizes (16:9 <-> 9:16 Shorts <-> Landscape Fullscreen) cleanly without stalling
  var resizeTimer = null;
  window.addEventListener('resize', function() {
    window.__scoutLastResizeAt = Date.now();
    window.__scoutResizeRetries = 0;
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function() {
      try { window.scrollTo(0, 0); } catch (e) {}
      var video = getVideo();
      if (video) {
        enforceVideoLayout(video);
        if (!window.__scoutUserPaused && video.paused && !video.ended && video.readyState >= 2) {
          video.play && video.play().catch(function() {});
        }
      }
    }, 80);
  });

  var readySent = false;
  var lastTime = -1;
  var lastDuration = -1;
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
    var player = getPlayer();
    if (player && typeof player.getOption === 'function') {
      try {
        var track = player.getOption('captions', 'track');
        if (track && (track.languageCode || track.vss_id || track.displayName)) {
          return true;
        }
        if (track && typeof track === 'object' && Object.keys(track).length === 0) {
          return false;
        }
      } catch (e) {}
    }
    var ccBtn = document.querySelector(
      'ytm-closed-captioning-button button, .ytp-subtitles-button, button[aria-label*="Captions" i], button[aria-label*="Subtitles" i], button[aria-label*="زیرنویس"]'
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
    if (Number.isFinite(video.duration) && video.duration > 0) {
      var dur = Math.floor(video.duration);
      if (dur !== lastDuration) {
        lastDuration = dur;
        post({ type: 'duration', seconds: dur });
      }
    }
  }

  function bindVideo(video) {
    if (!video || video.__scoutBound) return;
    video.__scoutBound = true;
    enforceVideoLayout(video);

    if (typeof MutationObserver !== 'undefined') {
      var obs = new MutationObserver(function() {
        enforceVideoLayout(video);
      });
      obs.observe(video, { attributes: true, attributeFilter: ['style', 'class'] });
    }

    ['loadedmetadata', 'loadeddata', 'canplay', 'playing', 'resize'].forEach(function(evt) {
      video.addEventListener(evt, function() {
        markReady();
        enforceVideoLayout(video);
        reportDimensions(video);
        reportTime(video);
      });
    });

    video.addEventListener('timeupdate', function() {
      reportTime(video);
    });

    video.addEventListener('play', function() {
      markReady();
      window.__scoutUserPaused = false;
      if (lastPlaying !== true) {
        lastPlaying = true;
        post({ type: 'playback', playing: true });
      }
    });

    video.addEventListener('pause', function() {
      // Guard against YouTube's spurious auto-pause right after container resize / Shorts toggle
      var sinceResize = Date.now() - window.__scoutLastResizeAt;
      if (sinceResize < 1800 && !window.__scoutUserPaused && !video.ended && window.__scoutResizeRetries < 3) {
        window.__scoutResizeRetries++;
        setTimeout(function() {
          if (!window.__scoutUserPaused && video.paused && !video.ended) {
            video.play && video.play().catch(function() {});
          }
        }, 60);
        return;
      }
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

  function wakeMobileControls() {
    var overlay = document.querySelector('#player-control-overlay, .player-controls-background, #movie_player');
    if (overlay && typeof overlay.click === 'function') {
      overlay.click();
    }
  }

  function applyCaptionsApi(player, enable) {
    if (!player || typeof player.setOption !== 'function') return false;
    try {
      if (!enable) {
        player.setOption('captions', 'track', {});
        if (typeof player.unloadModule === 'function') {
          try { player.unloadModule('captions'); } catch (e) {}
        }
        return true;
      }
      if (typeof player.loadModule === 'function') {
        try { player.loadModule('captions'); } catch (e) {}
      }
      var list = typeof player.getOption === 'function' ? player.getOption('captions', 'tracklist') : null;
      if (Array.isArray(list) && list.length > 0) {
        player.setOption('captions', 'track', list[0]);
        return true;
      }
      // Tracklist may populate asynchronously after loadModule('captions')
      setTimeout(function() {
        try {
          var retryList = typeof player.getOption === 'function' ? player.getOption('captions', 'tracklist') : null;
          if (Array.isArray(retryList) && retryList.length > 0) {
            player.setOption('captions', 'track', retryList[0]);
            lastCaptions = true;
            post({ type: 'captions', enabled: true });
          }
        } catch (e) {}
      }, 220);
      return true;
    } catch (e) {
      return false;
    }
  }

  // Unified command bridge called from React Native
  window.__scoutCmd = function(cmd) {
    var player = getPlayer();
    var video = getVideo();

    if (cmd.type === 'seekTo') {
      var targetSec = Math.max(0, Math.floor(cmd.seconds || 0));
      window.__scoutUserPaused = false;
      if (player && typeof player.seekTo === 'function') {
        try { player.seekTo(targetSec, true); } catch (e) {}
        if (typeof player.playVideo === 'function') {
          try { player.playVideo(); } catch (e) {}
        }
      } else if (video) {
        video.currentTime = targetSec;
        video.play && video.play().catch(function() {});
      }
      return;
    }

    if (cmd.type === 'togglePlay') {
      var isCurrentlyPaused = video ? (video.paused || video.ended) : true;
      if (isCurrentlyPaused) {
        window.__scoutUserPaused = false;
        if (player && typeof player.playVideo === 'function') {
          try { player.playVideo(); } catch (e) {}
        }
        if (video && video.paused && video.play) {
          video.play().catch(function() {});
        }
      } else {
        window.__scoutUserPaused = true;
        if (player && typeof player.pauseVideo === 'function') {
          try { player.pauseVideo(); } catch (e) {}
        }
        if (video && !video.paused && video.pause) {
          video.pause();
        }
      }
      return;
    }

    if (cmd.type === 'seekBy') {
      var delta = Number(cmd.seconds) || 0;
      var cur = (player && typeof player.getCurrentTime === 'function')
        ? player.getCurrentTime()
        : (video ? video.currentTime : 0);
      var dur = (player && typeof player.getDuration === 'function')
        ? player.getDuration()
        : (video ? video.duration : 0);
      if (!Number.isFinite(cur)) return;
      var next = Math.max(0, cur + delta);
      if (Number.isFinite(dur) && dur > 0) next = Math.min(dur, next);
      if (player && typeof player.seekTo === 'function') {
        try { player.seekTo(next, true); } catch (e) {}
      } else if (video) {
        video.currentTime = next;
      }
      return;
    }

    if (cmd.type === 'setSpeed') {
      var rate = Number(cmd.rate) || 1;
      if (player && typeof player.setPlaybackRate === 'function') {
        try { player.setPlaybackRate(rate); } catch (e) {}
      }
      if (video) {
        video.playbackRate = rate;
      }
      post({ type: 'speed', rate: rate });
      return;
    }

    if (cmd.type === 'setFitMode') {
      window.__scoutFitMode = cmd.fit === 'cover' ? 'cover' : 'contain';
      if (video) enforceVideoLayout(video);
      return;
    }

    if (cmd.type === 'toggleCaptions') {
      var currentlyOn = detectCaptions(video);
      var wantOn = !currentlyOn;
      var apiHandled = applyCaptionsApi(player, wantOn);

      // Also click mobile YouTube's CC button if available so visual badge stays synced
      var ccBtn = document.querySelector(
        'ytm-closed-captioning-button button, .ytp-subtitles-button, button[aria-label*="Captions" i], button[aria-label*="Subtitles" i], button[aria-label*="زیرنویس"]'
      );
      if (!apiHandled) {
        if (ccBtn) {
          ccBtn.click();
        } else {
          wakeMobileControls();
          setTimeout(function() {
            var delayedBtn = document.querySelector(
              'ytm-closed-captioning-button button, .ytp-subtitles-button, button[aria-label*="Captions" i], button[aria-label*="Subtitles" i], button[aria-label*="زیرنویس"]'
            );
            if (delayedBtn) {
              delayedBtn.click();
            } else if (video && video.textTracks && video.textTracks.length > 0) {
              for (var j = 0; j < video.textTracks.length; j++) {
                video.textTracks[j].mode = wantOn ? (j === 0 ? 'showing' : 'disabled') : 'disabled';
              }
            }
          }, 140);
        }
      }
      lastCaptions = wantOn;
      post({ type: 'captions', enabled: wantOn });
      return;
    }

    if (cmd.type === 'openSettings') {
      var existing = document.querySelector(
        '.ytp-settings-button, button[aria-label*="Playback settings" i], button[aria-label*="Settings" i], .player-settings-icon, button[aria-label*="More options" i]'
      );
      if (existing) {
        existing.click();
        return;
      }
      wakeMobileControls();
      setTimeout(function() {
        var btn = document.querySelector(
          '.ytp-settings-button, button[aria-label*="Playback settings" i], button[aria-label*="Settings" i], .player-settings-icon, button[aria-label*="More options" i]'
        );
        if (btn) btn.click();
      }, 150);
    }
  };

  // Lightweight watcher (binds new <video> elements & syncs captions/sign-in state)
  var ticks = 0;
  setInterval(function() {
    ticks++;
    ensureStyle();
    var video = getVideo();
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

export const YOUTUBE_MOBILE_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

function isAllowedCinemaNavigation(req: WebViewNavigation): boolean {
  const url = req.url || '';
  if (!url) return false;
  if ('isTopFrame' in req && req.isTopFrame === false) return true;
  if (url === 'about:blank') return true;
  if (!/^https?:\/\//i.test(url)) return false;

  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'accounts.google.com' ||
      host === 'consent.youtube.com' ||
      host === 'consent.google.com'
    ) {
      return true;
    }

    const isYouTube =
      host === 'www.youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'youtube.com';
    if (!isYouTube) return false;

    return parsed.pathname.startsWith('/watch') || parsed.pathname.startsWith('/shorts/');
  } catch {
    return false;
  }
}

export const YouTubeEmbed = memo(function YouTubeEmbed({
  videoId,
  seekRequest,
  command,
  onLoadStart,
  onLoadEnd,
  onReady,
  onError,
  onSignInRequired,
  onTimeUpdate,
  onDurationChange,
  onPlaybackChange,
  onCaptionsChange,
  onSpeedChange,
  onVideoDimensions,
  onRequestFullscreenToggle,
  onUserActivity,
}: YouTubeEmbedProps) {
  const webRef = useRef<ComponentRef<typeof WebView>>(null);
  const loadedKeyRef = useRef<string | null>(null);

  const callbacksRef = useRef({
    onLoadStart,
    onLoadEnd,
    onReady,
    onError,
    onSignInRequired,
    onTimeUpdate,
    onDurationChange,
    onPlaybackChange,
    onCaptionsChange,
    onSpeedChange,
    onVideoDimensions,
    onRequestFullscreenToggle,
    onUserActivity,
  });
  callbacksRef.current = {
    onLoadStart,
    onLoadEnd,
    onReady,
    onError,
    onSignInRequired,
    onTimeUpdate,
    onDurationChange,
    onPlaybackChange,
    onCaptionsChange,
    onSpeedChange,
    onVideoDimensions,
    onRequestFullscreenToggle,
    onUserActivity,
  };

  useEffect(() => {
    if (!seekRequest) return;
    const sec = Math.max(0, Math.floor(seekRequest.seconds));
    webRef.current?.injectJavaScript(
      `window.__scoutCmd && window.__scoutCmd({ type: 'seekTo', seconds: ${sec} }); true;`,
    );
  }, [seekRequest]);

  useEffect(() => {
    if (!command) return;
    const payload = JSON.stringify(command);
    webRef.current?.injectJavaScript(
      `window.__scoutCmd && window.__scoutCmd(${payload}); true;`,
    );
  }, [command]);

  const source = useMemo(
    () => ({
      uri: `https://m.youtube.com/watch?v=${encodeURIComponent(videoId)}&playsinline=1`,
    }),
    [videoId],
  );

  return (
    <WebView
      ref={webRef}
      key={videoId}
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
      injectedJavaScript={CINEMA_ISOLATION_JS}
      onShouldStartLoadWithRequest={isAllowedCinemaNavigation}
      onLoadStart={() => {
        if (loadedKeyRef.current !== videoId) {
          callbacksRef.current.onLoadStart?.();
        }
      }}
      onLoadProgress={(event) => {
        if (event.nativeEvent.progress >= 0.85) {
          loadedKeyRef.current = videoId;
          callbacksRef.current.onReady?.();
        }
      }}
      onLoad={() => {
        loadedKeyRef.current = videoId;
        callbacksRef.current.onLoadEnd?.();
      }}
      onLoadEnd={() => {
        loadedKeyRef.current = videoId;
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
          const rate = 'rate' in parsed ? parsed.rate : undefined;
          const width = 'width' in parsed ? parsed.width : undefined;
          const height = 'height' in parsed ? parsed.height : undefined;
          const cb = callbacksRef.current;

          if (type === 'ready') {
            loadedKeyRef.current = videoId;
            cb.onReady?.();
          }
          if (type === 'signin_required') cb.onSignInRequired?.();
          if (type === 'time' && typeof seconds === 'number') {
            loadedKeyRef.current = videoId;
            cb.onTimeUpdate?.(seconds);
          }
          if (type === 'duration' && typeof seconds === 'number') {
            cb.onDurationChange?.(seconds);
          }
          if (type === 'playback' && typeof playing === 'boolean') {
            loadedKeyRef.current = videoId;
            cb.onPlaybackChange?.(playing);
          }
          if (type === 'captions' && typeof enabled === 'boolean') {
            cb.onCaptionsChange?.(enabled);
          }
          if (type === 'speed' && typeof rate === 'number') {
            cb.onSpeedChange?.(rate);
          }
          if (type === 'dimensions' && typeof width === 'number' && typeof height === 'number') {
            cb.onVideoDimensions?.(width, height);
          }
          if (type === 'toggle_fullscreen') {
            cb.onRequestFullscreenToggle?.();
          }
          if (type === 'user_activity') {
            cb.onUserActivity?.();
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
    backgroundColor: '#000000',
  },
});
