import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image } from 'expo-image';
import { PressableFeedback } from 'heroui-native';
import { ImageOff, RotateCw } from 'lucide-react-native';
import { Platform, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import { recordDiagnostic } from '@/lib/scout/crash-log';
import { httpUrl } from '@/lib/scout/feed';
import { recoverArticleImages } from '@/lib/scout/image-recovery';
import {
  cardPhotoCandidatesWithProxy,
  clearImageFailures,
  dedupeGalleryUris,
  expandHighResCandidates,
  isImageRecentlyFailed,
  nativeImageHeadersFor,
  photoIdentityKey,
  recordImageFailure,
  type ImageFailureReason,
  type LoadedPhoto,
} from '@/lib/scout/photo-quality';
import { ink } from '@/lib/scout/theme';
import { Action, ui } from './DeskUI';
import { StoryPhotoViewer } from './StoryPhotoViewer';

const MAX_CARD_ATTEMPTS = 8;
const ATTEMPT_TIMEOUT_MS = 5_500;
const RETRY_TIMEOUT_MS = 7_500;
const OVERALL_DEADLINE_MS = 16_000;
const RETRY_OVERALL_DEADLINE_MS = 22_000;
const preferredImages = new Map<string, string>();

export const NewsStoryImage = memo(function NewsStoryImage({
  uri,
  alternatives,
  articleUrl,
  featured,
  compact = false,
}: {
  uri?: string;
  alternatives?: string[];
  articleUrl?: string;
  featured: boolean;
  compact?: boolean;
}) {
  const originals = useMemo(() => {
    return [
      ...new Set(
        [uri, ...(alternatives ?? [])].flatMap((value) => (value ? (httpUrl(value) ?? []) : [])),
      ),
    ];
  }, [uri, alternatives]);
  if (!originals.length) return null;
  return (
    <Photo
      key={originals.join('\n')}
      originals={originals}
      articleUrl={articleUrl}
      featured={featured}
      compact={compact}
    />
  );
});

function DarkPulsePlaceholder() {
  const opacity = useSharedValue(0.35);
  useEffect(() => {
    opacity.value = withRepeat(
      withSequence(
        withTiming(0.75, { duration: 750, easing: Easing.inOut(Easing.ease) }),
        withTiming(0.35, { duration: 750, easing: Easing.inOut(Easing.ease) }),
      ),
      -1,
      false,
    );
  }, [opacity]);

  const pulseStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
  }));

  return (
    <View pointerEvents="none" accessibilityLabel="Loading image" style={styles.loading}>
      <Animated.View style={[styles.darkPulse, pulseStyle]} />
    </View>
  );
}

function buildCandidates(originals: string[], key: string, attempt: number): string[] {
  const urls = cardPhotoCandidatesWithProxy(originals, attempt, MAX_CARD_ATTEMPTS);
  const preferred = attempt === 0 ? preferredImages.get(key) : undefined;
  const ordered =
    preferred && urls.includes(preferred)
      ? [preferred, ...urls.filter((u) => u !== preferred)]
      : urls;
  if (attempt === 0) {
    const healthy = ordered.filter((u) => !isImageRecentlyFailed(u));
    if (healthy.length > 0) return healthy;
  }
  return ordered;
}

function Photo({
  originals,
  articleUrl,
  featured,
  compact,
}: {
  originals: string[];
  articleUrl?: string;
  featured: boolean;
  compact: boolean;
}) {
  const key = originals[0];
  const [attempt, setAttempt] = useState(0);
  const [extraOriginals, setExtraOriginals] = useState<string[]>([]);
  const [recovering, setRecovering] = useState(false);
  const [deadlineExceeded, setDeadlineExceeded] = useState(false);
  const [state, setState] = useState<{ index: number; loaded?: LoadedPhoto }>({ index: 0 });
  const [viewerOpen, setViewerOpen] = useState(false);
  const recoveryAttemptedRef = useRef(false);
  const failureReasonsRef = useRef<ImageFailureReason[]>([]);

  const allOriginals = useMemo(
    () => (extraOriginals.length ? [...new Set([...originals, ...extraOriginals])] : originals),
    [originals, extraOriginals],
  );
  const candidates = useMemo(
    () => buildCandidates(allOriginals, key, attempt),
    [allOriginals, key, attempt],
  );

  const { index, loaded } = state;
  const uri = deadlineExceeded ? undefined : candidates[index];

  const naturalRatio = loaded ? loaded.width / Math.max(1, loaded.height) : null;
  const isVeryTallOrTiny = Boolean(
    !compact &&
      loaded &&
      naturalRatio !== null &&
      (naturalRatio < 0.82 || loaded.width < 180 || loaded.height < 120),
  );
  const aspectRatio = compact
    ? 1
    : naturalRatio !== null
      ? Math.max(1.2, Math.min(2.05, naturalRatio))
      : featured
        ? 16 / 10
        : 16 / 9;
  const contentFit = isVeryTallOrTiny ? 'contain' : 'cover';
  const contentPosition =
    !isVeryTallOrTiny && featured && !compact
      ? ({ top: '47%', left: '50%' } as const)
      : 'center';

  // Hard overall deadline per image attempt so no card ever remains stuck in Loading indefinitely.
  useEffect(() => {
    if (loaded || deadlineExceeded) return undefined;
    const overallMs = attempt > 0 ? RETRY_OVERALL_DEADLINE_MS : OVERALL_DEADLINE_MS;
    const timer = setTimeout(() => {
      failureReasonsRef.current.push('deadline_exceeded');
      setDeadlineExceeded(true);
      setRecovering(false);
      recordDiagnostic(
        'image',
        `Image deadline exceeded (${overallMs}ms, reasons=${failureReasonsRef.current.join(',')}): ${key}`,
        { level: 'warn' },
      );
    }, overallMs);
    return () => clearTimeout(timer);
  }, [attempt, deadlineExceeded, key, loaded]);

  // Automatic article OG-image recovery when RSS candidates are all exhausted.
  useEffect(() => {
    if (loaded || uri || recovering || deadlineExceeded) return undefined;
    if (articleUrl && !recoveryAttemptedRef.current) {
      recoveryAttemptedRef.current = true;
      setRecovering(true);
      const controller = new AbortController();
      void recoverArticleImages(articleUrl, attempt > 0, controller.signal)
        .then((found) => {
          if (controller.signal.aborted) return;
          const fresh = found.filter((u) => !allOriginals.includes(u));
          if (fresh.length > 0) {
            setExtraOriginals((prev) => [...new Set([...prev, ...fresh])]);
          } else {
            recordDiagnostic(
              'image',
              `Image unavailable after ${candidates.length} attempts (${failureReasonsRef.current.join(',') || 'exhausted'}): ${key}`,
              { level: 'warn' },
            );
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setRecovering(false);
        });
      return () => {
        controller.abort();
      };
    }

    recordDiagnostic(
      'image',
      `Image unavailable after ${candidates.length} attempts (${failureReasonsRef.current.join(',') || 'exhausted'}): ${key}`,
      { level: 'warn' },
    );
    return undefined;
  }, [allOriginals, articleUrl, attempt, candidates.length, deadlineExceeded, key, loaded, recovering, uri]);

  // Per-candidate load timeout (longer on manual retry so slow connections can finish).
  useEffect(() => {
    if (loaded || !uri) return undefined;
    const timeoutMs = attempt > 0 ? RETRY_TIMEOUT_MS : ATTEMPT_TIMEOUT_MS;
    const timer = setTimeout(() => {
      recordImageFailure(uri, 'timeout');
      failureReasonsRef.current.push('timeout');
      setState((current) =>
        current.index === index && !current.loaded ? { index: index + 1 } : current,
      );
    }, timeoutMs);
    return () => clearTimeout(timer);
  }, [attempt, index, loaded, uri]);

  useEffect(() => {
    if (!loaded) return;
    preferredImages.delete(key);
    preferredImages.set(key, loaded.uri);
    if (preferredImages.size > 350) {
      const oldest = preferredImages.keys().next().value;
      if (oldest) preferredImages.delete(oldest);
    }
  }, [key, loaded]);

  const handleManualRetry = useCallback(() => {
    preferredImages.delete(key);
    clearImageFailures(candidates);
    failureReasonsRef.current = [];
    recoveryAttemptedRef.current = false;
    setDeadlineExceeded(false);
    setRecovering(false);
    setAttempt((a) => a + 1);
    setState({ index: 0 });
  }, [candidates, key]);

  if (!uri) {
    if (recovering) {
      return (
        <View
          style={[
            compact ? styles.compactPreview : styles.preview,
            !compact && { aspectRatio: featured ? 16 / 10 : 16 / 9 },
          ]}
        >
          <DarkPulsePlaceholder />
        </View>
      );
    }
    if (compact) {
      return (
        <PressableFeedback
          accessibilityRole="button"
          accessibilityLabel="Retry image"
          onPress={handleManualRetry}
          style={styles.compactPlaceholder}
        >
          <RotateCw size={15} color={ink.quiet} strokeWidth={1.9} />
        </PressableFeedback>
      );
    }
    return (
      <View style={[styles.placeholder, { aspectRatio: featured ? 16 / 10 : 16 / 9 }]}>
        <ImageOff size={22} color={ink.quiet} strokeWidth={1.8} />
        <Text style={ui.small}>Image unavailable</Text>
        <Action title="Retry image" onPress={handleManualRetry} />
      </View>
    );
  }

  const nextImage = (reason: ImageFailureReason) => {
    if (uri) recordImageFailure(uri, reason);
    failureReasonsRef.current.push(reason);
    setState((current) => (current.index === index ? { index: index + 1 } : current));
  };

  const viewer =
    viewerOpen && loaded
      ? (() => {
          const identity = photoIdentityKey(loaded.uri);
          const matching = allOriginals.filter(
            (original) => photoIdentityKey(original) === identity,
          );
          const fallbacks = expandHighResCandidates(matching).concat(loaded.uri);
          return (
            <StoryPhotoViewer
              photo={{ ...loaded, uri: fallbacks[0] }}
              uris={dedupeGalleryUris(loaded.uri, allOriginals).slice(1)}
              fallbacks={fallbacks}
              onClose={() => setViewerOpen(false)}
            />
          );
        })()
      : null;

  const source =
    Platform.OS === 'web'
      ? { uri }
      : { uri, headers: nativeImageHeadersFor(uri, articleUrl) };

  return (
    <>
      <PressableFeedback
        accessibilityRole="button"
        accessibilityLabel="Open news photo"
        isDisabled={!loaded}
        onPress={() => setViewerOpen(true)}
        style={[compact ? styles.compactPreview : styles.preview, !compact && { aspectRatio }]}
      >
        <Image
          key={`${attempt}:${index}:${uri}`}
          source={source}
          recyclingKey={`${attempt}:${uri}`}
          cachePolicy={attempt > 0 ? 'none' : 'memory-disk'}
          priority={featured ? 'high' : 'normal'}
          contentFit={contentFit}
          contentPosition={contentPosition}
          transition={120}
          style={styles.image}
          onLoad={({ source: imgSource }) => {
            const { width, height: imageHeight } = imgSource;
            const isTinyPixel =
              (width > 0 && width <= 2) || (imageHeight > 0 && imageHeight <= 2);
            const isYtPlaceholder =
              width > 0 &&
              width <= 120 &&
              imageHeight > 0 &&
              imageHeight <= 90 &&
              uri.includes('ytimg.com');
            if (isTinyPixel) {
              nextImage('tiny_pixel');
              return;
            }
            if (isYtPlaceholder && index + 1 < candidates.length) {
              nextImage('yt_placeholder');
              return;
            }
            setState((current) =>
              current.index === index
                ? {
                    index,
                    loaded: {
                      uri,
                      width: width || 1280,
                      height: imageHeight || 720,
                      mimeType: imgSource.mediaType ?? undefined,
                    },
                  }
                : current,
            );
          }}
          onError={() => nextImage('network_error')}
        />
        {!loaded && <DarkPulsePlaceholder />}
      </PressableFeedback>
      {viewer}
    </>
  );
}

const styles = StyleSheet.create({
  preview: { width: '100%', overflow: 'hidden', backgroundColor: '#000000' },
  compactPreview: {
    width: 84,
    height: 84,
    borderRadius: 13,
    overflow: 'hidden',
    backgroundColor: '#000000',
    borderWidth: 1,
    borderColor: ink.line,
  },
  compactPlaceholder: {
    width: 84,
    height: 84,
    borderRadius: 13,
    backgroundColor: '#000000',
    borderWidth: 1,
    borderColor: ink.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  image: { width: '100%', height: '100%', backgroundColor: '#000000' },
  loading: { ...StyleSheet.absoluteFill, overflow: 'hidden', backgroundColor: '#000000' },
  darkPulse: { width: '100%', height: '100%', backgroundColor: '#0c1322' },
  placeholder: {
    width: '100%',
    backgroundColor: '#000000',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
});
