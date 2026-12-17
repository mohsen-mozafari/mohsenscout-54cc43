import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import type { VideoFitMode, YouTubeEmbedProps } from './YouTubeEmbed';

export type { PlayerCommand, VideoFitMode, YouTubeEmbedProps } from './YouTubeEmbed';

const ALLOWED_YT_ORIGINS = new Set(['https://www.youtube-nocookie.com', 'https://www.youtube.com']);

export function YouTubeEmbed(props: YouTubeEmbedProps) {
  return <YouTubeEmbedInner key={props.videoId} {...props} />;
}

function computeCoverScale(fit: VideoFitMode, width: number, height: number): number {
  if (fit !== 'cover') return 1;
  if (width <= 0 || height <= 0) return 1.33;
  const containerRatio = width / height;
  const videoRatio = 16 / 9;
  const ratio =
    containerRatio > videoRatio ? containerRatio / videoRatio : videoRatio / containerRatio;
  return Math.min(2.2, Math.max(1.01, ratio));
}

function YouTubeEmbedInner({
  videoId,
  initialTime = 0,
  initialAutoplay = true,
  fitMode: propFitMode = 'contain',
  seekRequest,
  command,
  onLoadEnd,
  onReady,
  onError,
  onSignInRequired,
  onTimeUpdate,
  onDurationChange,
  onPlaybackChange,
  onEnded,
  onSpeedChange,
}: YouTubeEmbedProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const currentTimeRef = useRef(Math.max(0, Math.floor(initialTime)));
  const isPlayingRef = useRef(false);
  const readyReportedRef = useRef(false);
  const erroredRef = useRef(false);
  const readyFallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listenRetryTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const [layoutSize, setLayoutSize] = useState({ width: 0, height: 0 });
  const layoutSizeRef = useRef(layoutSize);
  const activeFitModeRef = useRef<VideoFitMode>(propFitMode);
  const callbacksRef = useRef({
    onLoadEnd,
    onReady,
    onError,
    onSignInRequired,
    onTimeUpdate,
    onDurationChange,
    onPlaybackChange,
    onEnded,
    onSpeedChange,
  });

  useEffect(() => {
    callbacksRef.current = {
      onLoadEnd,
      onReady,
      onError,
      onSignInRequired,
      onTimeUpdate,
      onDurationChange,
      onPlaybackChange,
      onEnded,
      onSpeedChange,
    };
  }, [
    onLoadEnd,
    onReady,
    onError,
    onSignInRequired,
    onTimeUpdate,
    onDurationChange,
    onPlaybackChange,
    onEnded,
    onSpeedChange,
  ]);

  const pendingCommandsRef = useRef<{ func: string; args: unknown[] }[]>([]);

  const dispatchYouTubeCommand = useCallback((func: string, args: unknown[] = []) => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage(
        JSON.stringify({ event: 'command', func, args }),
        'https://www.youtube-nocookie.com',
      );
    } catch {
      // Cross-origin frame not ready yet
    }
  }, []);

  const postYouTubeCommand = useCallback(
    (func: string, args: unknown[] = []) => {
      if (!readyReportedRef.current) {
        if (pendingCommandsRef.current.length >= 12) {
          pendingCommandsRef.current.shift();
        }
        pendingCommandsRef.current.push({ func, args });
        return;
      }
      dispatchYouTubeCommand(func, args);
    },
    [dispatchYouTubeCommand],
  );

  const clearLoadTimers = useCallback(() => {
    if (readyFallbackTimerRef.current) {
      clearTimeout(readyFallbackTimerRef.current);
      readyFallbackTimerRef.current = null;
    }
    for (const t of listenRetryTimersRef.current) clearTimeout(t);
    listenRetryTimersRef.current = [];
  }, []);

  useEffect(() => {
    currentTimeRef.current = Math.max(0, Math.floor(initialTime));
    isPlayingRef.current = false;
    readyReportedRef.current = false;
    erroredRef.current = false;
    pendingCommandsRef.current = [];
    clearLoadTimers();
    return clearLoadTimers;
  }, [clearLoadTimers, initialTime]);

  const sendListening = useCallback(() => {
    if (readyReportedRef.current || erroredRef.current) return;
    try {
      iframeRef.current?.contentWindow?.postMessage(
        JSON.stringify({ event: 'listening', id: 1, channel: 'widget' }),
        'https://www.youtube-nocookie.com',
      );
    } catch {
      // Frame may not accept postMessage yet
    }
  }, []);

  const signalReadyOnce = useCallback(() => {
    if (readyReportedRef.current || erroredRef.current) return;
    readyReportedRef.current = true;
    clearLoadTimers();
    const queued = pendingCommandsRef.current.splice(0);
    for (const cmd of queued) {
      dispatchYouTubeCommand(cmd.func, cmd.args);
    }
    callbacksRef.current.onLoadEnd?.();
    callbacksRef.current.onReady?.();
  }, [clearLoadTimers, dispatchYouTubeCommand]);

  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const handleMessage = (event: MessageEvent) => {
      if (!ALLOWED_YT_ORIGINS.has(event.origin)) return;
      if (iframeRef.current && event.source !== iframeRef.current.contentWindow) return;
      let payload: unknown = event.data;
      if (typeof payload === 'string') {
        try {
          payload = JSON.parse(payload);
        } catch {
          return;
        }
      }
      if (!payload || typeof payload !== 'object') return;
      const msg = payload as { event?: string; info?: unknown };
      if (msg.event === 'onReady') {
        signalReadyOnce();
        return;
      }
      if (msg.event === 'onError') {
        erroredRef.current = true;
        clearLoadTimers();
        callbacksRef.current.onError?.();
        return;
      }
      if (msg.event === 'onStateChange' && typeof msg.info === 'number') {
        signalReadyOnce();
        const playing = msg.info === 1;
        isPlayingRef.current = playing;
        callbacksRef.current.onPlaybackChange?.(playing);
        if (msg.info === 0) callbacksRef.current.onEnded?.();
        return;
      }
      if (msg.event === 'infoDelivery' && msg.info && typeof msg.info === 'object') {
        signalReadyOnce();
        const info = msg.info as {
          currentTime?: unknown;
          duration?: unknown;
          playerState?: unknown;
          playbackRate?: unknown;
        };
        if (typeof info.currentTime === 'number' && Number.isFinite(info.currentTime)) {
          currentTimeRef.current = info.currentTime;
          callbacksRef.current.onTimeUpdate?.(info.currentTime);
        }
        if (
          typeof info.duration === 'number' &&
          Number.isFinite(info.duration) &&
          info.duration > 0
        ) {
          callbacksRef.current.onDurationChange?.(info.duration);
        }
        if (typeof info.playerState === 'number') {
          const playing = info.playerState === 1;
          isPlayingRef.current = playing;
          callbacksRef.current.onPlaybackChange?.(playing);
          if (info.playerState === 0) callbacksRef.current.onEnded?.();
        }
        if (typeof info.playbackRate === 'number' && Number.isFinite(info.playbackRate)) {
          callbacksRef.current.onSpeedChange?.(info.playbackRate);
        }
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [clearLoadTimers, signalReadyOnce]);

  useEffect(() => {
    if (!seekRequest) return;
    const sec = Math.max(0, Math.floor(seekRequest.seconds));
    currentTimeRef.current = sec;
    postYouTubeCommand('seekTo', [sec, true]);
  }, [seekRequest, postYouTubeCommand]);

  useEffect(() => {
    layoutSizeRef.current = layoutSize;
  }, [layoutSize]);

  useEffect(() => {
    activeFitModeRef.current = propFitMode;
  }, [propFitMode]);

  useEffect(() => {
    if (command?.type === 'setFitMode') {
      activeFitModeRef.current = command.fit;
      const frame = iframeRef.current;
      if (frame) {
        const nextScale = computeCoverScale(
          command.fit,
          layoutSizeRef.current.width,
          layoutSizeRef.current.height,
        );
        frame.style.transform = nextScale > 1 ? `scale(${nextScale.toFixed(3)})` : '';
      }
      return;
    }
    if (!command) return;
    switch (command.type) {
      case 'togglePlay':
        postYouTubeCommand(isPlayingRef.current ? 'pauseVideo' : 'playVideo');
        break;
      case 'seekBy': {
        const nextSec = Math.max(0, currentTimeRef.current + command.seconds);
        currentTimeRef.current = nextSec;
        postYouTubeCommand('seekTo', [nextSec, true]);
        break;
      }
      case 'setSpeed':
        postYouTubeCommand('setPlaybackRate', [command.rate]);
        break;
      default:
        break;
    }
  }, [command, postYouTubeCommand]);

  const coverScale = computeCoverScale(propFitMode, layoutSize.width, layoutSize.height);

  const startSec = Math.max(0, Math.floor(initialTime));
  const startParam = startSec > 0 ? `&start=${startSec}` : '';
  const originParam =
    typeof window !== 'undefined' && window.location?.origin
      ? `&origin=${encodeURIComponent(window.location.origin)}`
      : '';
  const autoplayParam = initialAutoplay ? 1 : 0;
  const src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=${autoplayParam}&playsinline=1&controls=1&fs=1&rel=0&modestbranding=1&cc_load_policy=0&enablejsapi=1${originParam}${startParam}`;

  return (
    <View
      style={styles.container}
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        setLayoutSize((prev) =>
          Math.abs(prev.width - width) < 1 && Math.abs(prev.height - height) < 1
            ? prev
            : { width, height },
        );
      }}
    >
      <iframe
        ref={iframeRef}
        key={videoId}
        src={src}
        title="YouTube video player"
        // oxlint-disable-next-line react/iframe-missing-sandbox -- YouTube embed requires scripts and same-origin inside its own cross-origin frame
        sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen; web-share"
        allowFullScreen
        referrerPolicy="strict-origin-when-cross-origin"
        onLoad={() => {
          clearLoadTimers();
          sendListening();
          listenRetryTimersRef.current = [
            setTimeout(sendListening, 350),
            setTimeout(sendListening, 900),
          ];
          readyFallbackTimerRef.current = setTimeout(() => {
            readyFallbackTimerRef.current = null;
            if (readyReportedRef.current || erroredRef.current) return;
            // Frame loaded cleanly without emitting an error; stop the overlay spinner so native iframe controls remain usable.
            callbacksRef.current.onLoadEnd?.();
          }, 8000);
        }}
        onError={() => {
          erroredRef.current = true;
          clearLoadTimers();
          callbacksRef.current.onLoadEnd?.();
          callbacksRef.current.onError?.();
        }}
        style={{
          width: '100%',
          height: '100%',
          border: 'none',
          backgroundColor: '#000000',
          transform: coverScale > 1 ? `scale(${coverScale.toFixed(3)})` : undefined,
          transformOrigin: 'center center',
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    overflow: 'hidden',
    backgroundColor: '#000000',
  },
});
