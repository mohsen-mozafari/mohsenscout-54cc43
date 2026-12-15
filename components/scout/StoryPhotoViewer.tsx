import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import { Image } from 'expo-image';
import { PressableFeedback, Spinner } from 'heroui-native';
import { ChevronLeft, ChevronRight, Download, ZoomIn, ZoomOut } from 'lucide-react-native';
import { Modal, Platform, StyleSheet, Text, View } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { SafeAreaView } from '@/components/ui/primitives/SafeAreaView';
import {
  cardPhotoCandidates,
  highResPhotoVariants,
  NATIVE_IMAGE_HEADERS,
  photoIdentityKey,
  shouldDismissPhoto,
  validateLoadedPhoto,
  type LoadedPhoto,
  type PhotoSize as Size,
} from '@/lib/scout/photo-quality';
import {
  initialPhotoViewerSaveState,
  photoViewerSaveReducer,
} from '@/lib/scout/photo-viewer-state';
import { isPhotoSaved, savePhoto } from '@/lib/scout/save-photo';
import { createThemedStyles, useScoutPalette, useThemeMode } from '@/lib/scout/use-theme';
import { Action } from './DeskUI';

const maxZoom = 4;
const controlsHeight = 56;
const CANDIDATE_TIMEOUT_MS = 7_000;

type GalleryEntry = {
  photo: LoadedPhoto;
  candidates: string[];
};

function buildGalleryCandidates(uri: string, extra?: string[]): string[] {
  const ordered = [
    ...(extra ?? []),
    ...cardPhotoCandidates([uri]),
    ...highResPhotoVariants(uri),
    uri,
  ];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of ordered) {
    if (item && !seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out;
}

function clamp(value: number, image: number, area: number, zoom: number) {
  'worklet';
  const limit = Math.max(0, (image * zoom - area) / 2);
  const clamped = Math.max(-limit, Math.min(limit, value));
  return Number.isFinite(clamped) ? clamped : 0;
}

export type StoryPhotoViewerProps = {
  photo?: LoadedPhoto;
  uri?: string;
  uris?: string[];
  fallbacks?: string[];
  visible?: boolean;
  title?: string;
  credit?: string;
  onClose: () => void;
};

export function StoryPhotoViewer({
  photo,
  uri: rawUri,
  uris,
  fallbacks,
  visible = true,
  title,
  credit,
  onClose,
}: StoryPhotoViewerProps) {
  const gallery = useMemo<GalleryEntry[]>(() => {
    const primary = photo ?? (rawUri ? { uri: rawUri, width: 1280, height: 720 } : undefined);
    const list: GalleryEntry[] = [];
    const seenKeys = new Set<string>();
    if (primary) {
      const primaryCandidates = buildGalleryCandidates(primary.uri, [
        primary.uri,
        ...(fallbacks ?? []),
      ]);
      list.push({
        photo: { ...primary, uri: primaryCandidates[0] ?? primary.uri },
        candidates: primaryCandidates,
      });
      seenKeys.add(photoIdentityKey(primary.uri));
    }
    if (uris) {
      for (const u of uris) {
        if (!u) continue;
        const key = photoIdentityKey(u);
        if (!seenKeys.has(key)) {
          seenKeys.add(key);
          const itemCandidates = buildGalleryCandidates(u);
          list.push({
            photo: { uri: itemCandidates[0] ?? u, width: 1280, height: 720 },
            candidates: itemCandidates,
          });
        }
      }
    }
    return list;
  }, [fallbacks, photo, rawUri, uris]);

  if (!visible || gallery.length === 0) return null;

  return (
    <StoryPhotoViewerInner gallery={gallery} title={title} credit={credit} onClose={onClose} />
  );
}

function StoryPhotoViewerInner({
  gallery,
  title,
  credit,
  onClose,
}: {
  gallery: GalleryEntry[];
  title?: string;
  credit?: string;
  onClose: () => void;
}) {
  const [activeIndex, setActiveIndex] = useState(0);
  const entry = gallery[activeIndex] ?? gallery[0];
  const photo = entry.photo;
  const { uri } = photo;
  const [viewport, setViewport] = useState<Size>({ width: 0, height: 0 });
  const [saveState, dispatchSave] = useReducer(photoViewerSaveReducer, initialPhotoViewerSaveState);
  const [displayed, setDisplayed] = useState<LoadedPhoto>();
  const prefetchedRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Prefetch adjacent and remaining gallery photos immediately so swiping past photo #1 is instant.
  useEffect(() => {
    if (gallery.length <= 1) return;
    const priorityIndices: number[] = [];
    if (activeIndex + 1 < gallery.length) priorityIndices.push(activeIndex + 1);
    if (activeIndex - 1 >= 0) priorityIndices.push(activeIndex - 1);
    for (let i = 0; i < gallery.length; i++) {
      if (i !== activeIndex && !priorityIndices.includes(i)) {
        priorityIndices.push(i);
      }
    }
    const urlsToPrefetch: string[] = [];
    for (const idx of priorityIndices) {
      const primaryCandidate = gallery[idx]?.candidates[0];
      if (primaryCandidate && !prefetchedRef.current.has(primaryCandidate)) {
        prefetchedRef.current.add(primaryCandidate);
        urlsToPrefetch.push(primaryCandidate);
      }
    }
    if (!urlsToPrefetch.length) return;
    void Image.prefetch(
      urlsToPrefetch,
      Platform.OS === 'web'
        ? { cachePolicy: 'memory-disk' }
        : { cachePolicy: 'memory-disk', headers: { ...NATIVE_IMAGE_HEADERS } },
    ).catch(() => undefined);
  }, [activeIndex, gallery]);

  const palette = useScoutPalette();
  const styles = getStyles(useThemeMode());
  const activeUri = displayed?.uri ?? uri;
  const isSaved =
    (saveState.savedUris[activeUri] ?? false) ||
    (saveState.savedUris[uri] ?? false) ||
    isPhotoSaved(activeUri) ||
    isPhotoSaved(uri) ||
    entry.candidates.some((cand) => isPhotoSaved(cand));
  const isSaving =
    Object.prototype.hasOwnProperty.call(saveState.savingByUri, activeUri) ||
    Object.prototype.hasOwnProperty.call(saveState.savingByUri, uri);
  const progress = isSaving
    ? (saveState.savingByUri[activeUri] ?? saveState.savingByUri[uri] ?? null)
    : null;
  const saveError = saveState.errorsByUri[activeUri] ?? saveState.errorsByUri[uri] ?? '';

  const handleSave = async () => {
    if (!displayed || isSaving || isSaved) return;
    const targetUri = displayed.uri;
    dispatchSave({ type: 'start', uri: targetUri });
    try {
      const result = await savePhoto(displayed, (value) => {
        if (!mountedRef.current) return;
        dispatchSave({ type: 'progress', uri: targetUri, progress: value });
      });
      if (!mountedRef.current) return;
      dispatchSave({
        type: 'success',
        uri: targetUri,
        historyError: result.historyError,
      });
    } catch (error) {
      if (!mountedRef.current) return;
      dispatchSave({
        type: 'error',
        uri: targetUri,
        message:
          error instanceof Error && error.message.startsWith('Allow photo saving')
            ? error.message
            : 'Could not save the photo. Try again.',
      });
    }
  };

  const goPrev = () => {
    if (activeIndex > 0) {
      dispatchSave({ type: 'clear-error', uri: activeUri });
      setDisplayed(undefined);
      setActiveIndex((i) => i - 1);
    }
  };

  const goNext = () => {
    if (activeIndex < gallery.length - 1) {
      dispatchSave({ type: 'clear-error', uri: activeUri });
      setDisplayed(undefined);
      setActiveIndex((i) => i + 1);
    }
  };

  return (
    <Modal
      visible
      animationType="fade"
      presentationStyle="fullScreen"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <GestureHandlerRootView style={styles.root}>
        <SafeAreaView edges={['top', 'bottom', 'left', 'right']} style={styles.root}>
          <View style={styles.header}>
            {gallery.length > 1 && (
              <View style={styles.counterPill}>
                <Text style={styles.counterText}>
                  {activeIndex + 1} / {gallery.length}
                </Text>
              </View>
            )}
            <View style={{ flex: 1 }} />
            {Platform.OS === 'android' && (
              <Action
                title={
                  isSaving
                    ? progress === null
                      ? 'Saving'
                      : `Saving ${progress}%`
                    : isSaved
                      ? 'Saved'
                      : 'Save photo'
                }
                busy={isSaving}
                disabled={!displayed || isSaved}
                onPress={() => void handleSave()}
                icon={<Download size={15} color={palette.accent} strokeWidth={1.8} />}
              />
            )}
            <Action title="Close" onPress={onClose} />
          </View>
          {(!!title || !!credit) && (
            <View style={styles.captionBar}>
              {!!title && (
                <Text numberOfLines={1} style={styles.captionTitle}>
                  {title}
                </Text>
              )}
              {!!credit && (
                <Text numberOfLines={1} style={styles.captionCredit}>
                  {credit}
                </Text>
              )}
            </View>
          )}
          <View
            style={styles.root}
            onLayout={({
              nativeEvent: {
                layout: { width, height },
              },
            }) => setViewport({ width, height })}
          >
            {viewport.width > 0 && viewport.height > 0 && (
              <ZoomablePhoto
                key={`${activeIndex}:${uri}`}
                uri={uri}
                candidates={entry.candidates}
                dimensions={photo}
                viewport={viewport}
                canPrev={activeIndex > 0}
                canNext={activeIndex < gallery.length - 1}
                onPrev={goPrev}
                onNext={goNext}
                onClose={onClose}
                onLoad={setDisplayed}
              />
            )}
            {saveError !== '' && (
              <Text accessibilityRole="alert" style={styles.saveError}>
                {saveError}
              </Text>
            )}
          </View>
        </SafeAreaView>
      </GestureHandlerRootView>
    </Modal>
  );
}

function ZoomablePhoto({
  uri,
  candidates,
  dimensions,
  viewport,
  canPrev,
  canNext,
  onPrev,
  onNext,
  onClose,
  onLoad,
}: {
  uri: string;
  candidates: string[];
  dimensions: Size;
  viewport: Size;
  canPrev: boolean;
  canNext: boolean;
  onPrev: () => void;
  onNext: () => void;
  onClose: () => void;
  onLoad: (photo: LoadedPhoto | undefined) => void;
}) {
  const palette = useScoutPalette();
  const styles = getStyles(useThemeMode());
  const candidateUris = useMemo(() => (candidates.length ? candidates : [uri]), [candidates, uri]);
  const [fallbackIndex, setFallbackIndex] = useState(0);
  const activeUri = candidateUris[fallbackIndex] ?? uri;
  const [intrinsic, setIntrinsic] = useState(dimensions);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
  const activeCandidateRef = useRef({ attempt, fallbackIndex, uri: activeUri });
  useLayoutEffect(() => {
    activeCandidateRef.current = { attempt, fallbackIndex, uri: activeUri };
  }, [attempt, fallbackIndex, activeUri]);

  // Advance to the next candidate if the current CDN URL stalls while loading.
  useEffect(() => {
    if (state !== 'loading') return undefined;
    const timer = setTimeout(() => {
      if (fallbackIndex + 1 < candidateUris.length) {
        setFallbackIndex((i) => i + 1);
      } else {
        onLoad(undefined);
        setState('error');
      }
    }, CANDIDATE_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [candidateUris.length, fallbackIndex, onLoad, state]);
  const scale = useSharedValue(1);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const panX = useSharedValue(0);
  const panY = useSharedValue(0);
  const initialZoom = useSharedValue(1);
  const pinchX = useSharedValue(0);
  const pinchY = useSharedValue(0);
  const focalX = useSharedValue(0);
  const focalY = useSharedValue(0);
  const pinching = useSharedValue(false);
  const drag = useSharedValue(0);
  const canDismiss = useSharedValue(false);
  const closing = useSharedValue(false);
  const drawingWidth = Math.max(1, Number.isFinite(viewport.width) ? viewport.width : 1);
  const drawingHeight = Math.max(
    1,
    Number.isFinite(viewport.height) ? viewport.height - controlsHeight : 1,
  );
  const safeIntrinsicW =
    Number.isFinite(intrinsic.width) && intrinsic.width > 0 ? intrinsic.width : 1280;
  const safeIntrinsicH =
    Number.isFinite(intrinsic.height) && intrinsic.height > 0 ? intrinsic.height : 720;
  const ratio = Math.max(0.1, Math.min(10, safeIntrinsicW / safeIntrinsicH));
  const width = Math.max(1, Math.min(drawingWidth, drawingHeight * ratio));
  const height = Math.max(1, width / ratio);
  const halfWidth = drawingWidth / 2;
  const halfHeight = drawingHeight / 2;
  const isReady = state === 'ready';

  const handleStepZoom = useCallback(
    (delta: number) => {
      const current = Number.isFinite(scale.value) && scale.value > 0 ? scale.value : 1;
      const next = Math.max(1, Math.min(maxZoom, Math.round(current) + delta));
      const multiplier = next / current;
      const nextX = Math.max(
        -Math.max(0, (width * next - drawingWidth) / 2),
        Math.min(Math.max(0, (width * next - drawingWidth) / 2), x.value * multiplier),
      );
      const nextY = Math.max(
        -Math.max(0, (height * next - drawingHeight) / 2),
        Math.min(Math.max(0, (height * next - drawingHeight) / 2), y.value * multiplier),
      );
      x.set(withTiming(Number.isFinite(nextX) ? nextX : 0));
      y.set(withTiming(Number.isFinite(nextY) ? nextY : 0));
      scale.set(withTiming(next));
    },
    [drawingHeight, drawingWidth, height, scale, width, x, y],
  );

  const composedGesture = useMemo(() => {
    const pan = Gesture.Pan()
      .enabled(isReady)
      .maxPointers(1)
      .onStart(() => {
        'worklet';
        panX.set(x.value);
        panY.set(y.value);
        canDismiss.set(scale.value === 1 && !pinching.value && !closing.value);
      })
      .onUpdate((event) => {
        'worklet';
        if (pinching.value || event.numberOfPointers !== 1 || closing.value) return;
        if (scale.value > 1) {
          x.set(clamp(panX.value + event.translationX, width, drawingWidth, scale.value));
          y.set(clamp(panY.value + event.translationY, height, drawingHeight, scale.value));
        } else if (canDismiss.value) {
          drag.set(Math.max(0, event.translationY - Math.abs(event.translationX)));
        }
      })
      .onEnd((event, success) => {
        'worklet';
        if (!success || pinching.value || scale.value !== 1 || closing.value) return;
        // Horizontal swipe navigates between gallery photos when not zoomed
        if (
          Math.abs(event.translationX) > 64 &&
          Math.abs(event.translationX) > Math.abs(event.translationY) * 1.4
        ) {
          if (event.translationX < 0 && canNext) {
            scheduleOnRN(onNext);
            return;
          }
          if (event.translationX > 0 && canPrev) {
            scheduleOnRN(onPrev);
            return;
          }
        }
        if (
          !canDismiss.value ||
          !shouldDismissPhoto(event.translationY, event.translationX, event.velocityY)
        )
          return;
        closing.set(true);
        drag.set(
          withTiming(drawingHeight + height, { duration: 170 }, (finished) => {
            if (finished) scheduleOnRN(onClose);
          }),
        );
      })
      .onFinalize(() => {
        'worklet';
        canDismiss.set(false);
        if (!closing.value) drag.set(withTiming(0, { duration: 160 }));
      });

    const pinch = Gesture.Pinch()
      .enabled(isReady)
      .onStart((event) => {
        'worklet';
        if (closing.value) return;
        pinching.set(true);
        canDismiss.set(false);
        drag.set(0);
        initialZoom.set(scale.value > 0 ? scale.value : 1);
        pinchX.set(x.value);
        pinchY.set(y.value);
        focalX.set(event.focalX - halfWidth);
        focalY.set(event.focalY - halfHeight);
      })
      .onUpdate((event) => {
        'worklet';
        if (!pinching.value || closing.value) return;
        const baseZoom = initialZoom.value > 0 ? initialZoom.value : 1;
        const zoom = Math.max(1, Math.min(maxZoom, baseZoom * event.scale));
        const multiplier = zoom / baseZoom;
        scale.set(zoom);
        x.set(
          clamp(
            event.focalX - halfWidth - (focalX.value - pinchX.value) * multiplier,
            width,
            drawingWidth,
            zoom,
          ),
        );
        y.set(
          clamp(
            event.focalY - halfHeight - (focalY.value - pinchY.value) * multiplier,
            height,
            drawingHeight,
            zoom,
          ),
        );
      })
      .onFinalize(() => {
        'worklet';
        pinching.set(false);
      });

    const doubleTap = Gesture.Tap()
      .enabled(isReady)
      .numberOfTaps(2)
      .onEnd((event, success) => {
        'worklet';
        if (!success) return;
        const current = scale.value > 0 ? scale.value : 1;
        const next = current > 1 ? 1 : 2.5;
        const centerX = event.x - halfWidth;
        const centerY = event.y - halfHeight;
        const multiplier = next / current;
        x.set(
          withTiming(clamp(centerX - (centerX - x.value) * multiplier, width, drawingWidth, next)),
        );
        y.set(
          withTiming(
            clamp(centerY - (centerY - y.value) * multiplier, height, drawingHeight, next),
          ),
        );
        scale.set(withTiming(next));
      });

    return Gesture.Simultaneous(pan, pinch, doubleTap);
  }, [
    canDismiss,
    canNext,
    canPrev,
    closing,
    drag,
    drawingHeight,
    drawingWidth,
    focalX,
    focalY,
    halfHeight,
    halfWidth,
    height,
    initialZoom,
    isReady,
    onClose,
    onNext,
    onPrev,
    panX,
    panY,
    pinchX,
    pinchY,
    pinching,
    scale,
    width,
    x,
    y,
  ]);

  const animated = useAnimatedStyle(() => ({
    transform: [
      { translateX: Number.isFinite(x.value) ? x.value : 0 },
      { translateY: Number.isFinite(y.value + drag.value) ? y.value + drag.value : 0 },
      { scale: Number.isFinite(scale.value) && scale.value > 0 ? scale.value : 1 },
    ],
  }));

  return (
    <>
      <GestureDetector gesture={composedGesture} touchAction="none">
        <View collapsable={false} style={styles.stage}>
          <Animated.View style={[{ width, height }, animated]} pointerEvents="none">
            <Image
              key={`${attempt}:${fallbackIndex}`}
              source={
                Platform.OS === 'web'
                  ? { uri: activeUri }
                  : { uri: activeUri, headers: NATIVE_IMAGE_HEADERS }
              }
              cachePolicy="memory-disk"
              priority="high"
              contentFit="contain"
              style={[styles.image, state !== 'ready' && styles.hidden]}
              onLoad={({ source }) => {
                const current = activeCandidateRef.current;
                if (
                  current.attempt !== attempt ||
                  current.fallbackIndex !== fallbackIndex ||
                  current.uri !== activeUri
                ) {
                  return;
                }
                const w = source.width || 0;
                const h = source.height || 0;
                if (validateLoadedPhoto(activeUri, w, h)) {
                  if (fallbackIndex + 1 < candidateUris.length) {
                    setFallbackIndex(fallbackIndex + 1);
                  } else {
                    onLoad(undefined);
                    setState('error');
                  }
                  return;
                }
                const loaded = {
                  uri: activeUri,
                  width: w > 0 ? w : safeIntrinsicW,
                  height: h > 0 ? h : safeIntrinsicH,
                };
                setIntrinsic(loaded);
                setState('ready');
                onLoad({ ...loaded, mimeType: source.mediaType ?? undefined });
              }}
              onError={() => {
                const current = activeCandidateRef.current;
                if (
                  current.attempt !== attempt ||
                  current.fallbackIndex !== fallbackIndex ||
                  current.uri !== activeUri
                ) {
                  return;
                }
                if (fallbackIndex + 1 < candidateUris.length) {
                  setFallbackIndex(fallbackIndex + 1);
                  return;
                }
                onLoad(undefined);
                setState('error');
              }}
            />
          </Animated.View>
          {state === 'loading' && (
            <View accessibilityLabel="Loading photo" style={styles.center}>
              <Spinner color={palette.accent} />
            </View>
          )}
          {state === 'error' && (
            <View style={styles.center}>
              <Text accessibilityRole="alert" style={styles.error}>
                Could not load this photo.
              </Text>
              <Action
                title="Retry photo"
                onPress={() => {
                  setFallbackIndex(0);
                  setState('loading');
                  setAttempt((a) => a + 1);
                }}
              />
            </View>
          )}
        </View>
      </GestureDetector>
      <View style={styles.controls}>
        {(canPrev || canNext) && (
          <PressableFeedback
            accessibilityRole="button"
            accessibilityLabel="Previous photo"
            hitSlop={6}
            isDisabled={!canPrev}
            onPress={onPrev}
            style={[styles.navBtn, !canPrev && { opacity: 0.35 }]}
          >
            <ChevronLeft size={18} color={palette.text} strokeWidth={2} />
          </PressableFeedback>
        )}
        {state === 'ready' && (
          <>
            <Action
              title="Zoom out"
              onPress={() => handleStepZoom(-1)}
              icon={<ZoomOut size={15} color={palette.accent} strokeWidth={1.8} />}
            />
            <Action
              title="Zoom in"
              onPress={() => handleStepZoom(1)}
              icon={<ZoomIn size={15} color={palette.accent} strokeWidth={1.8} />}
            />
          </>
        )}
        {(canPrev || canNext) && (
          <PressableFeedback
            accessibilityRole="button"
            accessibilityLabel="Next photo"
            hitSlop={6}
            isDisabled={!canNext}
            onPress={onNext}
            style={[styles.navBtn, !canNext && { opacity: 0.35 }]}
          >
            <ChevronRight size={18} color={palette.text} strokeWidth={2} />
          </PressableFeedback>
        )}
      </View>
    </>
  );
}

const getStyles = createThemedStyles((p) => ({
  root: { flex: 1, backgroundColor: p.black },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
  },
  counterPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: p.raised,
    borderWidth: 1,
    borderColor: p.line,
  },
  counterText: {
    color: p.text,
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  captionBar: {
    paddingHorizontal: 18,
    paddingBottom: 6,
    gap: 2,
  },
  captionTitle: {
    color: p.text,
    fontSize: 13.5,
    fontWeight: '600',
  },
  captionCredit: {
    color: p.quiet,
    fontSize: 12,
  },
  stage: { flex: 1, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  image: { width: '100%', height: '100%' },
  hidden: { opacity: 0 },
  center: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', gap: 12 },
  controls: {
    height: controlsHeight,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingHorizontal: 16,
  },
  navBtn: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: p.raised,
    borderWidth: 1,
    borderColor: p.line,
  },
  error: { color: p.danger, fontSize: 14, textAlign: 'center', paddingHorizontal: 24 },
  saveError: {
    position: 'absolute',
    left: 24,
    right: 24,
    bottom: controlsHeight + 10,
    color: p.danger,
    fontSize: 13,
    textAlign: 'center',
  },
}));
