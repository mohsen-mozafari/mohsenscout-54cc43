import { useState } from 'react';
import { Action } from './DeskUI';
import { Image } from 'expo-image';
import { Spinner } from 'heroui-native';
import { ZoomIn, ZoomOut } from 'lucide-react-native';
import { Modal, StyleSheet, Text, View } from 'react-native';
import { GestureHandlerRootView, Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ink } from '@/lib/scout/theme';

type Size = { width: number; height: number };
const maxZoom = 4;
const controlsHeight = 56;
const { Pan: createPan, Pinch: createPinch, Tap: createTap } = Gesture;
const together = Gesture.Simultaneous.bind(Gesture);

function clamp(value: number, image: number, area: number, zoom: number) {
  'worklet';
  const limit = Math.max(0, (image * zoom - area) / 2);
  return Math.max(-limit, Math.min(limit, value));
}

export function StoryPhotoViewer({
  uri,
  dimensions,
  onClose,
}: {
  uri: string;
  dimensions: Size;
  onClose: () => void;
}) {
  const [viewport, setViewport] = useState<Size>({ width: 0, height: 0 });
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
        <SafeAreaView className="px-safe" style={styles.root}>
          <View style={styles.header}>
            <Action title="Close photo" onPress={onClose} />
          </View>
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
                key={`${uri}:${viewport.width}:${viewport.height}`}
                uri={uri}
                dimensions={dimensions}
                viewport={viewport}
              />
            )}
          </View>
        </SafeAreaView>
      </GestureHandlerRootView>
    </Modal>
  );
}

function ZoomablePhoto({
  uri,
  dimensions,
  viewport,
}: {
  uri: string;
  dimensions: Size;
  viewport: Size;
}) {
  const [intrinsic, setIntrinsic] = useState(dimensions);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [attempt, setAttempt] = useState(0);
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
  const drawingArea = {
    width: viewport.width,
    height: Math.max(1, viewport.height - controlsHeight),
  };
  const ratio =
    intrinsic.width > 0 && intrinsic.height > 0 ? intrinsic.width / intrinsic.height : 1;
  const width = Math.min(drawingArea.width, drawingArea.height * ratio);
  const height = width / ratio;
  const halfWidth = drawingArea.width / 2;
  const halfHeight = drawingArea.height / 2;

  const pan = createPan()
    .enabled(state === 'ready')
    .maxPointers(1)
    .onStart(() => {
      'worklet';
      panX.value = x.value;
      panY.value = y.value;
    })
    .onUpdate((event) => {
      'worklet';
      if (pinching.value || event.numberOfPointers !== 1 || scale.value <= 1) return;
      x.value = clamp(panX.value + event.translationX, width, drawingArea.width, scale.value);
      y.value = clamp(panY.value + event.translationY, height, drawingArea.height, scale.value);
    });

  const pinch = createPinch()
    .enabled(state === 'ready')
    .onStart((event) => {
      'worklet';
      pinching.value = true;
      initialZoom.value = scale.value;
      pinchX.value = x.value;
      pinchY.value = y.value;
      focalX.value = event.focalX - halfWidth;
      focalY.value = event.focalY - halfHeight;
    })
    .onUpdate((event) => {
      'worklet';
      const zoom = Math.max(1, Math.min(maxZoom, initialZoom.value * event.scale));
      const multiplier = zoom / initialZoom.value;
      scale.value = zoom;
      x.value = clamp(
        event.focalX - halfWidth - (focalX.value - pinchX.value) * multiplier,
        width,
        drawingArea.width,
        zoom,
      );
      y.value = clamp(
        event.focalY - halfHeight - (focalY.value - pinchY.value) * multiplier,
        height,
        drawingArea.height,
        zoom,
      );
    })
    .onFinalize(() => {
      'worklet';
      pinching.value = false;
    });

  const zoomTo = (next: number, centerX: number, centerY: number) => {
    'worklet';
    const multiplier = next / scale.value;
    x.value = withTiming(
      clamp(centerX - (centerX - x.value) * multiplier, width, drawingArea.width, next),
    );
    y.value = withTiming(
      clamp(centerY - (centerY - y.value) * multiplier, height, drawingArea.height, next),
    );
    scale.value = withTiming(next);
  };
  const doubleTap = createTap()
    .enabled(state === 'ready')
    .numberOfTaps(2)
    .onEnd((event, success) => {
      'worklet';
      if (success) zoomTo(scale.value > 1 ? 1 : 2.5, event.x - halfWidth, event.y - halfHeight);
    });
  const animated = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }, { translateY: y.value }, { scale: scale.value }],
  }));

  return (
    <>
      <GestureDetector gesture={together(pan, pinch, doubleTap)} touchAction="none">
        <View collapsable={false} style={styles.stage}>
          <Animated.View style={[{ width, height }, animated]} pointerEvents="none">
            <Image
              key={attempt}
              source={{ uri }}
              cachePolicy="memory-disk"
              contentFit="contain"
              allowDownscaling={false}
              style={[styles.image, state !== 'ready' && styles.hidden]}
              onLoad={({ source }) => {
                setIntrinsic({ width: source.width, height: source.height });
                setState('ready');
              }}
              onError={() => setState('error')}
            />
          </Animated.View>
          {state === 'loading' && (
            <View accessibilityLabel="Loading photo" style={styles.center}>
              <Spinner color={ink.accent} />
            </View>
          )}
          {state === 'error' && (
            <View style={styles.center}>
              <Text accessibilityRole="alert" style={styles.error}>
                Could not load this photo.
              </Text>
              {attempt === 0 && (
                <Action
                  title="Retry photo"
                  onPress={() => {
                    setState('loading');
                    setAttempt(1);
                  }}
                />
              )}
            </View>
          )}
        </View>
      </GestureDetector>
      <View style={styles.controls}>
        {state === 'ready' && (
          <>
            <Action
              title="Zoom out"
              onPress={() => zoomTo(Math.max(1, Math.round(scale.value) - 1), 0, 0)}
              icon={<ZoomOut size={15} color={ink.accent} strokeWidth={1.8} />}
            />
            <Action
              title="Zoom in"
              onPress={() => zoomTo(Math.min(maxZoom, Math.round(scale.value) + 1), 0, 0)}
              icon={<ZoomIn size={15} color={ink.accent} strokeWidth={1.8} />}
            />
          </>
        )}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: ink.bg },
  header: { alignItems: 'flex-end', paddingHorizontal: 16, paddingVertical: 8 },
  stage: { flex: 1, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  image: { width: '100%', height: '100%' },
  hidden: { opacity: 0 },
  center: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  error: { color: ink.text, fontSize: 14 },
  controls: {
    height: controlsHeight,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 8,
  },
});
