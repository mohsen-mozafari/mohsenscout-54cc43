package com.example.mohsenscout.ui.modals

import android.annotation.SuppressLint
import android.graphics.Color as AndroidColor
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.Shield
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.example.mohsenscout.ui.theme.ScoutTheme
import org.json.JSONObject

const val YOUTUBE_MOBILE_UA =
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"

class CinemaPlayerController {
    internal var webView: WebView? = null
    internal var bridgeReady: Boolean = false
    private val pendingScripts = ArrayDeque<String>()

    fun sendCommand(jsonCommand: String) {
        val js = "window.__scoutCmd && window.__scoutCmd($jsonCommand); true;"
        val wv = webView
        if (wv == null || !bridgeReady) {
            if (pendingScripts.size > 16) pendingScripts.removeFirst()
            pendingScripts.addLast(js)
            return
        }
        wv.post { wv.evaluateJavascript(js, null) }
    }

    fun seekTo(seconds: Int) = sendCommand("""{"type":"seekTo","seconds":${maxOf(0, seconds)}}""")
    fun seekBy(seconds: Int) = sendCommand("""{"type":"seekBy","seconds":$seconds}""")
    fun togglePlay() = sendCommand("""{"type":"togglePlay"}""")
    fun pause() = sendCommand("""{"type":"pause"}""")
    fun toggleCaptions() = sendCommand("""{"type":"toggleCaptions"}""")
    fun setSpeed(rate: Float) = sendCommand("""{"type":"setSpeed","rate":$rate}""")
    fun setQuality(q: String) = sendCommand("""{"type":"setQuality","quality":"$q"}""")
    fun setFitMode(fit: String) = sendCommand("""{"type":"setFitMode","fit":"$fit"}""")
    fun openSettings() = sendCommand("""{"type":"openSettings"}""")

    internal fun flushPending() {
        val wv = webView ?: return
        while (pendingScripts.isNotEmpty()) {
            val js = pendingScripts.removeFirst()
            wv.post { wv.evaluateJavascript(js, null) }
        }
    }
}

private val SUBFRAME_ALLOW_DOMAINS = setOf(
    "youtube.com", "youtube-nocookie.com", "google.com", "gstatic.com", "googlevideo.com", "doubleclick.net"
)
private val AUTH_NAV_ALLOW_HOSTS = setOf(
    "accounts.google.com", "accounts.youtube.com", "m.youtube.com", "www.youtube.com", "youtube.com",
    "consent.youtube.com", "consent.google.com", "myaccount.google.com", "gds.google.com"
)

fun isAllowedCinemaUrl(url: String, isMainFrame: Boolean, expectedVideoId: String): Boolean {
    if (url.isBlank()) return false
    if (url == "about:blank") return true
    if (!url.startsWith("https://", ignoreCase = true)) return false
    val uri = runCatching { Uri.parse(url) }.getOrNull() ?: return false
    val host = (uri.host ?: "").lowercase()
    if (!isMainFrame) {
        return SUBFRAME_ALLOW_DOMAINS.any { d -> host == d || host.endsWith(".$d") }
    }
    if (host in setOf("accounts.google.com", "consent.youtube.com", "consent.google.com")) return true
    if (host !in setOf("www.youtube.com", "m.youtube.com", "youtube.com")) return false
    val path = uri.path ?: ""
    if (path.startsWith("/watch")) return uri.getQueryParameter("v") == expectedVideoId
    if (path.startsWith("/shorts/")) return path.removePrefix("/shorts/").substringBefore('/') == expectedVideoId
    return false
}

private const val CINEMA_ISOLATION_JS = """
(function() {
  if (window.__scoutCinemaInit) return;
  window.__scoutCinemaInit = true;
  if (!window.ReactNativeWebView && window.ScoutAndroidBridge) {
    window.ReactNativeWebView = {
      postMessage: function(msg) { window.ScoutAndroidBridge.postMessage(String(msg)); }
    };
  }
  var STYLE_ID = 'scout-cinema-isolation';
  var FIT_STYLE_ID = 'scout-cinema-fit';
  window.__scoutFitMode = 'contain';
  window.__scoutUserPaused = false;
  window.__scoutUserMuted = false;
  window.__scoutTargetRate = 1;
  var unmuteWindowUntil = Date.now() + 9000;
  var css = [
    'html, body { background: #000 !important; margin: 0 !important; padding: 0 !important; width: 100% !important; height: 100% !important; overflow: hidden !important; -webkit-tap-highlight-color: transparent !important; }',
    'ytm-mobile-topbar-renderer, .mobile-topbar-header, ytm-pivot-bar-renderer, ytm-watch-metadata, ytm-slim-video-metadata-section-renderer, ytm-item-section-renderer, ytm-engagement-panel-section-list-renderer, ytm-comments-entry-point-header-renderer, ytm-related-chip-cloud-renderer, .watch-below-the-player, .ytm-autonav-bar, .open-app-button, .upsell-dialog, ytm-mealbar-promo-renderer, ytm-consent-bump-v2-renderer, #header-bar { display: none !important; }',
    '#player-container-id { position: fixed !important; inset: 0 !important; top: 0 !important; left: 0 !important; right: 0 !important; bottom: 0 !important; width: 100% !important; height: 100% !important; max-width: 100% !important; max-height: 100% !important; margin: 0 !important; padding: 0 !important; background: #000 !important; z-index: 10 !important; }',
    '#player, #movie_player, .html5-video-player, .player-size, .html5-video-container { position: relative !important; width: 100% !important; height: 100% !important; max-width: 100% !important; max-height: 100% !important; top: 0 !important; left: 0 !important; margin: 0 !important; padding: 0 !important; background: #000 !important; }',
    'video.html5-main-video { position: absolute !important; top: 0 !important; left: 0 !important; right: 0 !important; bottom: 0 !important; width: 100% !important; height: 100% !important; max-width: 100% !important; max-height: 100% !important; margin: auto !important; transform: none !important; background: #000 !important; }',
    'ytm-bottom-sheet-renderer, .bottom-sheet-container, ytm-dialog, .dialog-container, .ytp-popup, .ytp-settings-menu, .ytm-menu-popup, ytm-menu-renderer, div[role="dialog"], div[role="menu"] { z-index: 99999 !important; max-height: 100vh !important; overflow-y: auto !important; }'
  ].join('\n');

  function post(payload) {
    try { window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify(payload)); } catch (e) {}
  }
  function ensureFitStyle() {
    var root = document.head || document.documentElement; if (!root) return;
    var el = document.getElementById(FIT_STYLE_ID);
    if (!el) { el = document.createElement('style'); el.id = FIT_STYLE_ID; root.appendChild(el); }
    var fit = window.__scoutFitMode === 'cover' ? 'cover' : 'contain';
    var nextRule = 'video.html5-main-video { object-fit: ' + fit + ' !important; }';
    if (el.textContent !== nextRule) el.textContent = nextRule;
  }
  function ensureStyle() {
    var root = document.head || document.documentElement; if (!root) return;
    if (!document.getElementById(STYLE_ID)) {
      var s = document.createElement('style'); s.id = STYLE_ID; s.textContent = css; root.appendChild(s);
    }
    ensureFitStyle();
  }
  function getPlayer() { return document.getElementById('movie_player') || document.querySelector('.html5-video-player'); }
  function getVideo() { return document.querySelector('video.html5-main-video') || document.querySelector('video'); }
  function playViaPlayer() {
    var p = getPlayer(); var v = getVideo();
    if (p && typeof p.playVideo === 'function') { try { p.playVideo(); return; } catch (e) {} }
    if (v && v.paused && !v.ended && v.play) v.play().catch(function(){});
  }
  function pauseViaPlayer() {
    var p = getPlayer(); var v = getVideo();
    if (p && typeof p.pauseVideo === 'function') { try { p.pauseVideo(); return; } catch (e) {} }
    if (v && !v.paused && v.pause) v.pause();
  }
  function findCCButton() {
    return document.querySelector('ytm-closed-captioning-button button, .ytp-subtitles-button, button.captions-icon, button[aria-label*="Captions" i], button[aria-label*="Subtitles" i]');
  }
  function findSettingsButton() {
    return document.querySelector('.ytp-settings-button, ytm-settings-button button, button.player-settings-icon, button[aria-label*="Settings" i], button[aria-label*="Quality" i]');
  }
  function ensureUnmuted(v) {
    if (window.__scoutUserMuted || Date.now() > unmuteWindowUntil) return;
    var p = getPlayer();
    try { if (p && p.unMute) p.unMute(); if (p && p.setVolume) p.setVolume(100); } catch (e) {}
    if (v) { try { v.muted = false; if (v.volume === 0) v.volume = 1; } catch (e) {} }
    var btn = document.querySelector('.ytp-unmute, button.ytp-unmute, button[aria-label*="Unmute" i]');
    if (btn && btn.click) { try { btn.click(); } catch (e) {} }
  }
  function disableAutonav() {
    var p = getPlayer(); if (!p) return;
    try { if (p.setAutonav) p.setAutonav(false); if (p.setAutonavState) p.setAutonavState(1); } catch (e) {}
  }

  ensureStyle();
  var lastActivityAt = 0;
  function notifyActivity() {
    var now = Date.now();
    if (now - lastActivityAt > 250) { lastActivityAt = now; post({ type: 'user_activity' }); }
  }
  document.addEventListener('touchstart', notifyActivity, { passive: true, capture: true });
  document.addEventListener('click', function(ev) {
    notifyActivity();
    var target = ev.target; if (!target || !target.closest) return;
    var fs = target.closest('.fullscreen-icon, .ytp-fullscreen-button, button[aria-label*="Full screen" i], button[aria-label*="Exit full screen" i]');
    if (fs) { ev.preventDefault(); ev.stopPropagation(); post({ type: 'toggle_fullscreen' }); }
  }, true);

  var readySent = false, endedSent = false, lastTime = -1, lastDur = -1, lastPlaying = null, lastCaptions = null, lastDims = '', lastQualSig = '', signInNotified = false, autoplayTried = false;
  function markReady() { if (!readySent) { readySent = true; post({ type: 'ready' }); } }
  function detectCaptions(v) {
    var p = getPlayer();
    if (p && p.getOption) {
      try {
        var mods = ['captions', 'cc'];
        for (var m = 0; m < mods.length; m++) {
          var t = p.getOption(mods[m], 'track');
          if (t && (t.languageCode || t.vss_id || t.displayName)) return true;
        }
      } catch (e) {}
    }
    if (v && v.textTracks) {
      for (var i = 0; i < v.textTracks.length; i++) { if (v.textTracks[i].mode === 'showing') return true; }
    }
    return false;
  }
  function reportTime(v) {
    if (!v || !Number.isFinite(v.currentTime)) return;
    var sec = Math.floor(v.currentTime);
    if (sec !== lastTime) { lastTime = sec; post({ type: 'time', seconds: sec }); }
    if (Number.isFinite(v.duration) && v.duration > 0) {
      var dur = Math.floor(v.duration);
      if (dur !== lastDur) { lastDur = dur; post({ type: 'duration', seconds: dur }); }
    }
  }
  function reportQualities() {
    var p = getPlayer(); if (!p) return;
    var levels = [], cur = 'auto';
    try {
      if (p.getAvailableQualityLevels) {
        var raw = p.getAvailableQualityLevels();
        if (Array.isArray(raw)) raw.forEach(function(q){ if (q && q !== 'auto' && q !== 'default' && levels.indexOf(q) === -1) levels.push(q); });
      }
      if (p.getPlaybackQuality) { var c = p.getPlaybackQuality(); if (c && c !== 'unknown') cur = c; }
    } catch (e) {}
    if (!levels.length && cur === 'auto') return;
    var sig = levels.join(',') + '|' + cur;
    if (sig !== lastQualSig) { lastQualSig = sig; post({ type: 'qualities', available: levels, current: cur }); }
  }
  function bindVideo(v) {
    if (!v || v.__scoutBound) return;
    v.__scoutBound = true; ensureStyle();
    ['loadedmetadata','loadeddata','canplay','playing'].forEach(function(evt){
      v.addEventListener(evt, function(){
        markReady(); reportTime(v);
        if (v.videoWidth && v.videoHeight) {
          var k = v.videoWidth + 'x' + v.videoHeight;
          if (k !== lastDims) { lastDims = k; post({ type: 'dimensions', width: v.videoWidth, height: v.videoHeight }); }
        }
        if (evt !== 'loadedmetadata') ensureUnmuted(v);
        if (window.__scoutTargetRate && Math.abs(v.playbackRate - window.__scoutTargetRate) > 0.01) v.playbackRate = window.__scoutTargetRate;
      });
    });
    v.addEventListener('timeupdate', function(){ reportTime(v); });
    v.addEventListener('play', function(){ markReady(); disableAutonav(); ensureUnmuted(v); endedSent = false; if (lastPlaying !== true) { lastPlaying = true; post({ type: 'playback', playing: true }); } });
    v.addEventListener('pause', function(){ if (lastPlaying !== false) { lastPlaying = false; post({ type: 'playback', playing: false }); } });
    v.addEventListener('ended', function(){ disableAutonav(); pauseViaPlayer(); if (!endedSent) { endedSent = true; post({ type: 'ended' }); } });
    disableAutonav();
    if (!autoplayTried) { autoplayTried = true; if (v.paused) playViaPlayer(); }
  }

  window.__scoutCmd = function(cmd) {
    var p = getPlayer(); var v = getVideo();
    if (cmd.type === 'seekTo') {
      var s = Math.max(0, Math.floor(cmd.seconds || 0));
      if (p && p.seekTo) { try { p.seekTo(s, true); } catch (e) {} playViaPlayer(); } else if (v) { v.currentTime = s; playViaPlayer(); }
      lastTime = s; post({ type: 'time', seconds: s });
    } else if (cmd.type === 'pause') { pauseViaPlayer(); }
    else if (cmd.type === 'togglePlay') { if (v && (v.paused || v.ended)) playViaPlayer(); else pauseViaPlayer(); }
    else if (cmd.type === 'seekBy') {
      var cur = (p && p.getCurrentTime) ? p.getCurrentTime() : (v ? v.currentTime : 0);
      var next = Math.max(0, cur + (Number(cmd.seconds) || 0));
      if (p && p.seekTo) { try { p.seekTo(next, true); } catch (e) {} } else if (v) { v.currentTime = next; }
      lastTime = Math.floor(next); post({ type: 'time', seconds: lastTime });
    } else if (cmd.type === 'setSpeed') {
      var rate = Number(cmd.rate) || 1; window.__scoutTargetRate = rate;
      if (p && p.setPlaybackRate) try { p.setPlaybackRate(rate); } catch (e) {}
      if (v) v.playbackRate = rate;
      post({ type: 'speed', rate: rate });
    } else if (cmd.type === 'setQuality') {
      var q = cmd.quality || 'auto';
      if (p) {
        try {
          if (q === 'auto') { if (p.setPlaybackQualityRange) p.setPlaybackQualityRange('tiny', 'highres'); if (p.setPlaybackQuality) p.setPlaybackQuality('default'); }
          else { if (p.setPlaybackQualityRange) p.setPlaybackQualityRange(q, q); if (p.setPlaybackQuality) p.setPlaybackQuality(q); }
        } catch (e) {}
      }
      lastQualSig = ''; setTimeout(reportQualities, 350);
    } else if (cmd.type === 'setFitMode') { window.__scoutFitMode = cmd.fit === 'cover' ? 'cover' : 'contain'; ensureFitStyle(); }
    else if (cmd.type === 'toggleCaptions') {
      var on = detectCaptions(v);
      if (on) {
        if (p && p.setOption) { ['captions','cc'].forEach(function(m){ try { p.setOption(m, 'track', {}); } catch (e) {} }); }
        lastCaptions = false; post({ type: 'captions', enabled: false });
      } else {
        var btn = findCCButton();
        if (btn) { btn.click(); setTimeout(function(){ var a = detectCaptions(getVideo()); lastCaptions = a; post({ type: 'captions', enabled: a }); if (!a) post({ type: 'captions_unavailable' }); }, 250); }
        else post({ type: 'captions_unavailable' });
      }
    } else if (cmd.type === 'openSettings') {
      var sb = findSettingsButton(); if (sb) sb.click();
    }
  };

  var ticks = 0;
  setInterval(function() {
    ticks++; ensureStyle();
    var v = getVideo();
    if (v) {
      bindVideo(v);
      if (v.readyState >= 2 || v.currentTime > 0 || !v.paused) { markReady(); reportQualities(); if (!v.paused && ticks <= 8) ensureUnmuted(v); }
      var cOn = detectCaptions(v);
      if (cOn !== lastCaptions) { lastCaptions = cOn; post({ type: 'captions', enabled: cOn }); }
    }
    if (!signInNotified && ticks % 3 === 0 && (!v || v.readyState < 2)) {
      var txt = (document.body && document.body.textContent) || '';
      if (/sign in to confirm you.?re not a bot/i.test(txt) || /confirm your age/i.test(txt)) {
        signInNotified = true; markReady(); post({ type: 'signin_required' });
      }
    }
  }, 900);
})(); true;
"""

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun YouTubeCinemaWebView(
    videoId: String,
    initialTime: Int,
    controller: CinemaPlayerController,
    onReady: () -> Unit,
    onError: () -> Unit,
    onSignInRequired: () -> Unit,
    onTimeUpdate: (Int) -> Unit,
    onDurationChange: (Int) -> Unit,
    onPlaybackChange: (Boolean) -> Unit,
    onEnded: () -> Unit,
    onCaptionsChange: (Boolean) -> Unit,
    onCaptionsUnavailable: () -> Unit,
    onSpeedChange: (Float) -> Unit,
    onQualitiesChange: (List<String>, String) -> Unit,
    onDimensions: (Int, Int) -> Unit,
    onRequestFullscreenToggle: () -> Unit,
    onUserActivity: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val mainHandler = remember { Handler(Looper.getMainLooper()) }
    val targetUrl = remember(videoId, initialTime) {
        if (initialTime > 0) "https://m.youtube.com/watch?v=${Uri.encode(videoId)}&playsinline=1&t=${initialTime}s"
        else "https://m.youtube.com/watch?v=${Uri.encode(videoId)}&playsinline=1"
    }

    var webViewRef by remember { mutableStateOf<WebView?>(null) }

    DisposableEffect(videoId) {
        onDispose {
            controller.webView = null
            controller.bridgeReady = false
            webViewRef?.apply {
                runCatching { evaluateJavascript("try{var p=document.getElementById('movie_player');if(p&&p.pauseVideo)p.pauseVideo();}catch(e){}", null) }
                stopLoading()
                loadUrl("about:blank")
                destroy()
            }
            webViewRef = null
        }
    }

    AndroidView(
        factory = { ctx ->
            WebView(ctx).apply {
                setBackgroundColor(AndroidColor.BLACK)
                layoutParams = ViewGroup.LayoutParams(
                    ViewGroup.LayoutParams.MATCH_PARENT,
                    ViewGroup.LayoutParams.MATCH_PARENT,
                )
                isVerticalScrollBarEnabled = false
                isHorizontalScrollBarEnabled = false
                overScrollMode = WebView.OVER_SCROLL_NEVER

                settings.apply {
                    javaScriptEnabled = true
                    domStorageEnabled = true
                    mediaPlaybackRequiresUserGesture = false
                    userAgentString = YOUTUBE_MOBILE_UA
                    cacheMode = WebSettings.LOAD_DEFAULT
                    mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
                    setSupportMultipleWindows(false)
                }

                val targetWebView = this
                CookieManager.getInstance().apply {
                    setAcceptCookie(true)
                    setAcceptThirdPartyCookies(targetWebView, true)
                }

                addJavascriptInterface(
                    object {
                        @JavascriptInterface
                        fun postMessage(raw: String) {
                            mainHandler.post {
                                val urlNow = this@apply.url.orEmpty()
                                val hostOk = runCatching {
                                    val h = Uri.parse(urlNow).host?.lowercase().orEmpty()
                                    h in setOf("m.youtube.com", "www.youtube.com", "youtube.com")
                                }.getOrDefault(false)
                                if (!hostOk) return@post

                                val obj = runCatching { JSONObject(raw) }.getOrNull() ?: return@post
                                if (!controller.bridgeReady) {
                                    controller.bridgeReady = true
                                    controller.flushPending()
                                }
                                when (obj.optString("type")) {
                                    "ready" -> onReady()
                                    "signin_required" -> onSignInRequired()
                                    "time" -> onTimeUpdate(obj.optInt("seconds", 0))
                                    "duration" -> onDurationChange(obj.optInt("seconds", 0))
                                    "playback" -> onPlaybackChange(obj.optBoolean("playing", false))
                                    "ended" -> onEnded()
                                    "captions" -> onCaptionsChange(obj.optBoolean("enabled", false))
                                    "captions_unavailable" -> onCaptionsUnavailable()
                                    "speed" -> onSpeedChange(obj.optDouble("rate", 1.0).toFloat())
                                    "dimensions" -> onDimensions(obj.optInt("width", 0), obj.optInt("height", 0))
                                    "toggle_fullscreen" -> onRequestFullscreenToggle()
                                    "user_activity" -> onUserActivity()
                                    "qualities" -> {
                                        val arr = obj.optJSONArray("available")
                                        val list = buildList {
                                            if (arr != null) {
                                                for (i in 0 until arr.length()) {
                                                    val q = arr.optString(i)
                                                    if (q.isNotBlank()) add(q)
                                                }
                                            }
                                        }
                                        val cur = obj.optString("current", "auto")
                                        onQualitiesChange(list, cur)
                                    }
                                }
                            }
                        }
                    },
                    "ScoutAndroidBridge",
                )

                webChromeClient = WebChromeClient()
                webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                        return !isAllowedCinemaUrl(request.url.toString(), request.isForMainFrame, videoId)
                    }

                    override fun onPageFinished(view: WebView, url: String) {
                        view.evaluateJavascript(CINEMA_ISOLATION_JS, null)
                    }

                    override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
                        if (request.isForMainFrame) onError()
                    }
                }

                controller.webView = this
                webViewRef = this
                loadUrl(targetUrl)
            }
        },
        modifier = modifier,
    )
}

@SuppressLint("SetJavaScriptEnabled")
@Composable
fun YouTubeAuthDialog(
    onSignedIn: () -> Unit,
    onDismiss: () -> Unit,
) {
    val c = ScoutTheme.colors
    val mainHandler = remember { Handler(Looper.getMainLooper()) }
    var loading by remember { mutableStateOf(true) }
    var completed by remember { mutableStateOf(false) }

    val signInUrl =
        "https://accounts.google.com/ServiceLogin?service=youtube&uilel=3&passive=true&continue=https%3A%2F%2Fm.youtube.com%2Fsignin%3Faction_handle_signin%3Dtrue%26app%3Dm%26next%3Dhttps%253A%252F%252Fm.youtube.com%252F"

    val probeJs = """
        (function(){
          try {
            var loc = window.location;
            if (!loc || loc.protocol !== 'https:') return;
            var h = (loc.hostname || '').toLowerCase();
            if (h !== 'm.youtube.com' && h !== 'www.youtube.com') return;
            var val = window.ytcfg && window.ytcfg.get ? window.ytcfg.get('LOGGED_IN') : undefined;
            if (typeof val === 'boolean' && val === true && window.ScoutAuthBridge) {
              window.ScoutAuthBridge.onVerified(loc.href);
            }
          } catch (e) {}
        })(); true;
    """.trimIndent()

    LaunchedEffect(completed) {
        if (completed) {
            onSignedIn()
        }
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .background(c.bg)
                .statusBarsPadding()
                .navigationBarsPadding(),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier
                    .fillMaxWidth()
                    .background(c.panel)
                    .padding(horizontal = 12.dp, vertical = 8.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Icon(Icons.Outlined.Shield, contentDescription = null, tint = c.accent, modifier = Modifier.size(18.dp))
                    Text("Sign in to YouTube", style = MaterialTheme.typography.titleMedium, color = c.text)
                }
                IconButton(onClick = onDismiss) {
                    Icon(Icons.Outlined.Close, contentDescription = "Close", tint = c.text)
                }
            }

            Surface(
                color = c.panel,
                border = BorderStroke(1.dp, c.line),
                modifier = Modifier.fillMaxWidth(),
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                ) {
                    if (completed) {
                        Icon(Icons.Outlined.CheckCircle, contentDescription = null, tint = c.live, modifier = Modifier.size(18.dp))
                        Text("YouTube session active.", style = MaterialTheme.typography.bodySmall, color = c.text, modifier = Modifier.weight(1f))
                        Button(
                            onClick = onDismiss,
                            colors = ButtonDefaults.buttonColors(containerColor = c.accent, contentColor = c.onAccent),
                            shape = RoundedCornerShape(10.dp),
                        ) {
                            Text("Done")
                        }
                    } else {
                        Text(
                            "Sign in once so the in-app player avoids YouTube bot checks.",
                            style = MaterialTheme.typography.bodySmall,
                            color = c.secondary,
                        )
                    }
                }
            }

            Box(modifier = Modifier.weight(1f)) {
                AndroidView(
                    factory = { ctx ->
                        WebView(ctx).apply {
                            setBackgroundColor(AndroidColor.BLACK)
                            settings.apply {
                                javaScriptEnabled = true
                                domStorageEnabled = true
                                userAgentString = YOUTUBE_MOBILE_UA
                            }
                            val authWebView = this
                            CookieManager.getInstance().apply {
                                setAcceptCookie(true)
                                setAcceptThirdPartyCookies(authWebView, true)
                            }
                            addJavascriptInterface(
                                object {
                                    @JavascriptInterface
                                    fun onVerified(href: String) {
                                        mainHandler.post {
                                            val h = runCatching { Uri.parse(href).host?.lowercase() }.getOrNull()
                                            if (h == "m.youtube.com" || h == "www.youtube.com") {
                                                completed = true
                                            }
                                        }
                                    }
                                },
                                "ScoutAuthBridge",
                            )
                            webViewClient = object : WebViewClient() {
                                override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                                    val u = request.url.toString()
                                    if (u == "about:blank") return false
                                    if (!u.startsWith("https://", ignoreCase = true)) return true
                                    val h = request.url.host?.lowercase().orEmpty()
                                    return h !in AUTH_NAV_ALLOW_HOSTS
                                }

                                override fun onPageFinished(view: WebView, url: String) {
                                    loading = false
                                    view.evaluateJavascript(probeJs, null)
                                }
                            }
                            loadUrl(signInUrl)
                        }
                    },
                    modifier = Modifier.fillMaxSize(),
                )
                if (loading) {
                    Box(contentAlignment = Alignment.Center, modifier = Modifier.fillMaxSize()) {
                        CircularProgressIndicator(color = c.accent)
                    }
                }
            }
        }
    }
}
