import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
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
import { getMetaValueStrict, setMetaValue } from '@/lib/scout/db';
import { httpUrl } from '@/lib/scout/feed';
import { clearRecoveryCache, recoverArticleImages } from '@/lib/scout/image-recovery';
import {
  clearImageFailures,
  dedupeGalleryUris,
  evictResolvedPhoto,
  expandHighResCandidates,
  exportResolvedPhotos,
  getResolvedPhoto,
  hydrateResolvedPhotos,
  isImageRecentlyFailed,
  nativeImageHeadersFor,
  photoIdentityKey,
  recordImageFailure,
  recordImageLoaded,
  recordImageOgRecovery,
  recordImageRetry,
  rememberResolvedPhoto,
  splitCardPhotoStages,
  validateLoadedPhoto,
  type ImageFailureReason,
  type LoadedPhoto,
} from '@/lib/scout/photo-quality';
import { storagePool } from '@/lib/scout/scheduler';
import { createThemedStyles, useScoutPalette, useThemeMode } from '@/lib/scout/use-theme';
import { Action, ui, useDeskUi } from './DeskUI';
import { StoryPhotoViewer } from './StoryPhotoViewer';

const MAX_CARD_ATTEMPTS = 8;

// Dedicated per-stage time budgets so direct CDN timeouts NEVER starve proxy or OG recovery.
const DIRECT_STAGE_BUDGET_MS = 6_500;
const DIRECT_STAGE_RETRY_BUDGET_MS = 9_000;
const DIRECT_ATTEMPT_TIMEOUT_MS = 3_800;
const DIRECT_RETRY_TIMEOUT_MS = 5_500;

const PROXY_STAGE_BUDGET_MS = 5_500;
const PROXY_STAGE_RETRY_BUDGET_MS = 8_000;
const PROXY_ATTEMPT_TIMEOUT_MS = 4_000;
const PROXY_RETRY_TIMEOUT_MS = 6_000;

const OG_FETCH_BUDGET_MS = 6_000;
const OG_LOAD_BUDGET_MS = 6_000;
const OG_ATTEMPT_TIMEOUT_MS = 4_500;

const OVERALL_CEILING_MS = 22_000;
const RETRY_OVERALL_CEILING_MS = 28_000;

type ImageStage = 'direct' | 'proxy' | 'og_fetch' | 'og_load' | 'failed';

const RESOLVED_PHOTOS_META_KEY = 'resolved_photos_v1';
const preferredImages = new Map<string, string>();
let resolvedPhotosHydrationInFlight = false;
let resolvedPhotosHydratedOk = false;
let resolvedPhotosReady = false;
const resolvedPhotosListeners = new Set<() => void>();
let persistTimer: ReturnType<typeof setTimeout> | null = null;

function ensureResolvedPhotosHydrated(): void {
  if (resolvedPhotosHydratedOk || resolvedPhotosHydrationInFlight) return;
  resolvedPhotosHydrationInFlight = true;
  void getMetaValueStrict(RESOLVED_PHOTOS_META_KEY)
    .then((res) => {
      if (res.ok) {
        hydrateResolvedPhotos(res.data);
        resolvedPhotosHydratedOk = true;
      }
    })
    .catch(() => undefined)
    .finally(() => {
      resolvedPhotosHydrationInFlight = false;
      resolvedPhotosReady = true;
      for (const listener of resolvedPhotosListeners) {
        listener();
      }
      resolvedPhotosListeners.clear();
    });
}

function schedulePersistResolvedPhotos(): void {
  if (!resolvedPhotosHydratedOk) return;
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    if (!resolvedPhotosHydratedOk) return;
    const payload = exportResolvedPhotos(600);
    void storagePool
      .enqueue(() => setMetaValue(RESOLVED_PHOTOS_META_KEY, payload), {
        priority: 'background',
        dedupeKey: 'storage:resolved-photos',
      })
      .catch(() => undefined);
  }, 1500);
}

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
  const styles = getStyles(useThemeMode());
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

function filterHealthyFirst(urls: string[], key: string, attempt: number): string[] {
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
  const palette = useScoutPalette();
  const deskUi = useDeskUi();
  const styles = getStyles(useThemeMode());
  const key = originals[0];
  const initialCached = useMemo(() => getResolvedPhoto(key), [key]);
  const [attempt, setAttempt] = useState(0);
  const [stage, setStage] = useState<ImageStage>('direct');
  const [index, setIndex] = useState(0);
  const [pinnedPhoto, setPinnedPhoto] = useState<LoadedPhoto | undefined>(() => initialCached);
  const [loaded, setLoaded] = useState<LoadedPhoto | undefined>(() => initialCached);
  const [ogCandidates, setOgCandidates] = useState<string[]>([]);
  const [viewerOpen, setViewerOpen] = useState(false);
  const failureReasonsRef = useRef<ImageFailureReason[]>([]);

  useEffect(() => {
    if (resolvedPhotosReady) return undefined;
    const onHydrated = () => {
      const hydrated = getResolvedPhoto(key);
      if (!hydrated) return;
      setPinnedPhoto((prev) => prev ?? hydrated);
      setLoaded((prev) => prev ?? hydrated);
    };
    resolvedPhotosListeners.add(onHydrated);
    ensureResolvedPhotosHydrated();
    return () => {
      resolvedPhotosListeners.delete(onHydrated);
    };
  }, [key]);

  const stages = useMemo(() => {
    const split = splitCardPhotoStages(originals, attempt, MAX_CARD_ATTEMPTS);
    return {
      direct: filterHealthyFirst(split.direct, key, attempt),
      proxy: filterHealthyFirst(split.proxy, key, attempt),
    };
  }, [originals, key, attempt]);

  const allOriginals = useMemo(
    () => (ogCandidates.length ? [...new Set([...originals, ...ogCandidates])] : originals),
    [originals, ogCandidates],
  );

  const stageList =
    stage === 'direct'
      ? stages.direct
      : stage === 'proxy'
        ? stages.proxy
        : stage === 'og_load'
          ? ogCandidates
          : [];

  const uri = pinnedPhoto
    ? pinnedPhoto.uri
    : stage === 'failed' || stage === 'og_fetch'
      ? undefined
      : stageList[index];
  const activeUriRef = useRef<string | undefined>(uri);
  useLayoutEffect(() => {
    activeUriRef.current = uri;
  }, [uri]);

  const advanceStage = useCallback(
    (from: ImageStage) => {
      activeUriRef.current = undefined;
      if (from === 'direct') {
        if (stages.proxy.length > 0) {
          setStage('proxy');
          setIndex(0);
          return;
        }
        if (articleUrl) {
          setStage('og_fetch');
          setIndex(0);
          return;
        }
        setStage('failed');
        return;
      }
      if (from === 'proxy') {
        if (articleUrl) {
          setStage('og_fetch');
          setIndex(0);
          return;
        }
        setStage('failed');
        return;
      }
      setStage('failed');
    },
    [articleUrl, stages.proxy.length],
  );

  // If the current stage runs out of candidates, advance asynchronously to the next stage.
  useEffect(() => {
    if (loaded || stage === 'failed' || stage === 'og_fetch') return undefined;
    if (index < stageList.length) return undefined;
    const timer = setTimeout(() => {
      advanceStage(stage);
    }, 0);
    return () => clearTimeout(timer);
  }, [advanceStage, index, loaded, stage, stageList.length]);

  // Dedicated per-stage budget so a slow direct CDN never kills Proxy or OG recovery.
  useEffect(() => {
    if (loaded || stage === 'failed' || stage === 'og_fetch') return undefined;
    const budgetMs =
      stage === 'direct'
        ? attempt > 0
          ? DIRECT_STAGE_RETRY_BUDGET_MS
          : DIRECT_STAGE_BUDGET_MS
        : stage === 'proxy'
          ? attempt > 0
            ? PROXY_STAGE_RETRY_BUDGET_MS
            : PROXY_STAGE_BUDGET_MS
          : OG_LOAD_BUDGET_MS;
    const timer = setTimeout(() => {
      failureReasonsRef.current.push('deadline_exceeded');
      advanceStage(stage);
    }, budgetMs);
    return () => clearTimeout(timer);
  }, [advanceStage, attempt, loaded, stage]);

  // Hard overall ceiling across all 3 stages so no card can ever spin forever.
  useEffect(() => {
    if (loaded || stage === 'failed') return undefined;
    const ceilingMs = attempt > 0 ? RETRY_OVERALL_CEILING_MS : OVERALL_CEILING_MS;
    const timer = setTimeout(() => {
      activeUriRef.current = undefined;
      failureReasonsRef.current.push('deadline_exceeded');
      setStage('failed');
      recordDiagnostic(
        'image',
        `Image overall ceiling hit (${ceilingMs}ms, reasons=${failureReasonsRef.current.join(',')}): ${key}`,
        { level: 'warn' },
      );
    }, ceilingMs);
    return () => clearTimeout(timer);
  }, [attempt, key, loaded, stage]);

  // Stage 3: Automatic article OG-image recovery with dedicated budget & abort on unmount.
  useEffect(() => {
    if (loaded || stage !== 'og_fetch') return undefined;
    if (!articleUrl) {
      const failTimer = setTimeout(() => setStage('failed'), 0);
      return () => clearTimeout(failTimer);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), OG_FETCH_BUDGET_MS);
    void recoverArticleImages(articleUrl, attempt > 0, controller.signal)
      .then((found) => {
        if (controller.signal.aborted) return;
        const fresh = found.filter((u) => !originals.includes(u));
        if (fresh.length > 0) {
          recordImageOgRecovery();
          const splitOg = splitCardPhotoStages(fresh, attempt, 4);
          const merged = [...splitOg.direct, ...splitOg.proxy];
          setOgCandidates(merged);
          setIndex(0);
          setStage('og_load');
        } else {
          setStage('failed');
          recordDiagnostic(
            'image',
            `Image unavailable after direct+proxy+OG (${failureReasonsRef.current.join(',') || 'exhausted'}): ${key}`,
            { level: 'warn' },
          );
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) setStage('failed');
      })
      .finally(() => {
        clearTimeout(timer);
      });
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [articleUrl, attempt, key, loaded, originals, stage]);

  // Per-candidate load timeout.
  useEffect(() => {
    if (loaded || !uri) return undefined;
    const timeoutMs =
      stage === 'direct'
        ? attempt > 0
          ? DIRECT_RETRY_TIMEOUT_MS
          : DIRECT_ATTEMPT_TIMEOUT_MS
        : stage === 'proxy'
          ? attempt > 0
            ? PROXY_RETRY_TIMEOUT_MS
            : PROXY_ATTEMPT_TIMEOUT_MS
          : OG_ATTEMPT_TIMEOUT_MS;
    const timer = setTimeout(() => {
      activeUriRef.current = undefined;
      recordImageFailure(uri, 'timeout');
      failureReasonsRef.current.push('timeout');
      setIndex((current) => current + 1);
    }, timeoutMs);
    return () => clearTimeout(timer);
  }, [attempt, loaded, stage, uri]);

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
    activeUriRef.current = undefined;
    recordImageRetry();
    preferredImages.delete(key);
    evictResolvedPhoto(key);
    schedulePersistResolvedPhotos();
    clearImageFailures([...stages.direct, ...stages.proxy, ...ogCandidates]);
    if (articleUrl) clearRecoveryCache(articleUrl);
    failureReasonsRef.current = [];
    setPinnedPhoto(undefined);
    setLoaded(undefined);
    setOgCandidates([]);
    setStage('direct');
    setIndex(0);
    setAttempt((a) => a + 1);
  }, [articleUrl, key, ogCandidates, stages.direct, stages.proxy]);

  const source = useMemo(() => {
    if (!uri) return undefined;
    return Platform.OS === 'web'
      ? { uri }
      : { uri, headers: nativeImageHeadersFor(uri, articleUrl), cacheKey: uri };
  }, [uri, articleUrl]);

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
    !isVeryTallOrTiny && featured && !compact ? ({ top: '47%', left: '50%' } as const) : 'center';

  if (stage !== 'failed' && !uri) {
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

  if (stage === 'failed' || !uri) {
    if (compact) {
      return (
        <PressableFeedback
          accessibilityRole="button"
          accessibilityLabel="Retry image"
          onPress={handleManualRetry}
          style={styles.compactPlaceholder}
        >
          <RotateCw size={15} color={palette.quiet} strokeWidth={1.9} />
        </PressableFeedback>
      );
    }
    return (
      <View style={[styles.placeholder, { aspectRatio: featured ? 16 / 10 : 16 / 9 }]}>
        <ImageOff size={22} color={palette.quiet} strokeWidth={1.8} />
        <Text style={[ui.small, deskUi.small]}>Image unavailable</Text>
        <Action title="Retry image" onPress={handleManualRetry} />
      </View>
    );
  }

  const nextImage = (reason: ImageFailureReason, expectedUri?: string) => {
    const targetUri = expectedUri ?? uri;
    if (!targetUri || targetUri !== activeUriRef.current) return;
    activeUriRef.current = undefined;
    recordImageFailure(targetUri, reason);
    failureReasonsRef.current.push(reason);
    setIndex((current) => current + 1);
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

  const capturedUri = uri;
  const handleImageError = () => {
    if (capturedUri !== activeUriRef.current) return;
    if (pinnedPhoto) {
      activeUriRef.current = undefined;
      // Cached bitmap/URL became unavailable (e.g. OS purged disk cache while offline);
      // evict and fall back cleanly through the normal recovery stages.
      evictResolvedPhoto(key);
      preferredImages.delete(key);
      setPinnedPhoto(undefined);
      setLoaded(undefined);
      setStage('direct');
      setIndex(0);
      return;
    }
    nextImage('network_error', capturedUri);
  };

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
          key={pinnedPhoto ? `pinned:${uri}` : `${attempt}:${stage}:${index}:${uri}`}
          source={source}
          recyclingKey={pinnedPhoto ? `pinned:${uri}` : `${attempt}:${uri}`}
          cachePolicy={attempt > 0 && !pinnedPhoto ? 'none' : 'memory-disk'}
          priority={featured ? 'high' : 'normal'}
          contentFit={contentFit}
          contentPosition={contentPosition}
          transition={initialCached && pinnedPhoto ? 0 : 120}
          style={styles.image}
          onLoad={({ source: imgSource }) => {
            if (capturedUri !== activeUriRef.current) return;
            const { width, height: imageHeight } = imgSource;
            const invalidReason = validateLoadedPhoto(capturedUri, width, imageHeight);
            if (invalidReason) {
              // Unconditionally reject tiny tracking pixels and 120x90 YouTube gray placeholders,
              // even on the final candidate, so OG recovery or Retry is shown cleanly.
              if (pinnedPhoto) {
                evictResolvedPhoto(key);
                setPinnedPhoto(undefined);
                setLoaded(undefined);
              }
              nextImage(invalidReason, capturedUri);
              return;
            }
            const resolved: LoadedPhoto = {
              uri: capturedUri,
              width: width || 1280,
              height: imageHeight || 720,
              mimeType: imgSource.mediaType ?? undefined,
            };
            rememberResolvedPhoto(key, resolved);
            schedulePersistResolvedPhotos();
            if (!pinnedPhoto) {
              recordImageLoaded();
              setPinnedPhoto(resolved);
            }
            setLoaded(resolved);
          }}
          onError={handleImageError}
        />
        {!loaded && <DarkPulsePlaceholder />}
      </PressableFeedback>
      {viewer}
    </>
  );
}

const getStyles = createThemedStyles((p) => ({
  preview: { width: '100%', overflow: 'hidden', backgroundColor: '#000000' },
  compactPreview: {
    width: 84,
    height: 84,
    borderRadius: 13,
    overflow: 'hidden',
    backgroundColor: '#000000',
    borderWidth: 1,
    borderColor: p.line,
  },
  compactPlaceholder: {
    width: 84,
    height: 84,
    borderRadius: 13,
    backgroundColor: '#000000',
    borderWidth: 1,
    borderColor: p.line,
    alignItems: 'center',
    justifyContent: 'center',
  },
  image: { width: '100%', height: '100%', backgroundColor: '#000000' },
  loading: { ...StyleSheet.absoluteFill, overflow: 'hidden', backgroundColor: '#000000' },
  darkPulse: { width: '100%', height: '100%', backgroundColor: p.raised },
  placeholder: {
    width: '100%',
    backgroundColor: '#000000',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
}));
