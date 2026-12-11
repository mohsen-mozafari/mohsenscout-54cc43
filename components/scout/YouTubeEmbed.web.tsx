import { useCallback, useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import type { YouTubeEmbedProps } from './YouTubeEmbed';

export type { PlayerCommand, VideoFitMode, YouTubeEmbedProps } from './YouTubeEmbed';

const ALLOWED_YT_ORIGINS = new Set([
  'https://www.youtube-nocookie.com',
  'https://www.youtube.com',
]);

export function YouTubeEmbed({
  videoId,
  initialTime = 0,
  seekRequest,
  command,
  onLoadEnd,
  onReady,
  onTimeUpdate,
  onDurationChange,
  onPlaybackChange,
  onEnded,
  onSpeedChange,
}: YouTubeEmbedProps) {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const currentTimeRef = useRef(Math.max(0, Math.floor(initialTime)));
  const isPlayingRef = useRef(false);
  const callbacksRef = useRef({
    onLoadEnd,
    onReady,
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
      onTimeUpdate,
      onDurationChange,
      onPlaybackChange,
      onEnded,
      onSpeedChange,
    };
  }, [
    onLoadEnd,
    onReady,
    onTimeUpdate,
    onDurationChange,
    onPlaybackChange,
    onEnded,
    onSpeedChange,
  ]);

  const postYouTubeCommand = useCallback((func: string, args: unknown[] = []) => {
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

  useEffect(() => {
    currentTimeRef.current = Math.max(0, Math.floor(initialTime));
    isPlayingRef.current = false;
  }, [initialTime]);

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
        callbacksRef.current.onReady?.();
        return;
      }
      if (msg.event === 'onStateChange' && typeof msg.info === 'number') {
        const playing = msg.info === 1;
        isPlayingRef.current = playing;
        callbacksRef.current.onPlaybackChange?.(playing);
        if (msg.info === 0) callbacksRef.current.onEnded?.();
        return;
      }
      if (msg.event === 'infoDelivery' && msg.info && typeof msg.info === 'object') {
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
  }, []);

  useEffect(() => {
    if (!seekRequest) return;
    const sec = Math.max(0, Math.floor(seekRequest.seconds));
    currentTimeRef.current = sec;
    postYouTubeCommand('seekTo', [sec, true]);
  }, [seekRequest, postYouTubeCommand]);

  useEffect(() => {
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

  const startSec = Math.max(0, Math.floor(initialTime));
  const startParam = startSec > 0 ? `&start=${startSec}` : '';
  const originParam =
    typeof window !== 'undefined' && window.location?.origin
      ? `&origin=${encodeURIComponent(window.location.origin)}`
      : '';
  const src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}?autoplay=1&playsinline=1&controls=1&fs=1&rel=0&modestbranding=1&cc_load_policy=0&enablejsapi=1${originParam}${startParam}`;

  return (
    <View style={styles.container}>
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
          try {
            iframeRef.current?.contentWindow?.postMessage(
              JSON.stringify({ event: 'listening' }),
              'https://www.youtube-nocookie.com',
            );
          } catch {
            // Frame may not accept postMessage yet
          }
          callbacksRef.current.onLoadEnd?.();
          callbacksRef.current.onReady?.();
        }}
        style={{
          width: '100%',
          height: '100%',
          border: 'none',
          backgroundColor: '#000000',
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
  },
});
