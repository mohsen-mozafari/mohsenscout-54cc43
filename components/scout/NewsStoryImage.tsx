import { memo, useEffect, useMemo, useState } from 'react';
import { Image } from 'expo-image';
import { PressableFeedback } from 'heroui-native';
import { ImageOff } from 'lucide-react-native';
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
import {
  cardPhotoCandidates,
  dedupeGalleryUris,
  expandHighResCandidates,
  NATIVE_IMAGE_HEADERS,
  photoIdentityKey,
  type LoadedPhoto,
} from '@/lib/scout/photo-quality';
import { ink } from '@/lib/scout/theme';
import { Action, ui } from './DeskUI';
import { StoryPhotoViewer } from './StoryPhotoViewer';

const MAX_CARD_ATTEMPTS = 5;
const ATTEMPT_TIMEOUT_MS = 4_000;
const preferredImages = new Map<string, string>();

export const NewsStoryImage = memo(function NewsStoryImage({
  uri,
  alternatives,
  featured,
  compact = false,
}: {
  uri?: string;
  alternatives?: string[];
  featured: boolean;
  compact?: boolean;
}) {
  const originals = useMemo(() => {
    return [...new Set([uri, ...(alternatives ?? [])].flatMap((value) => (value ? (httpUrl(value) ?? []) : [])))];
  }, [uri, alternatives]);
  if (!originals.length) return null;
  return <Photo key={originals.join('\n')} originals={originals} featured={featured} compact={compact} />;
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

function Photo({ originals, featured, compact }: { originals: string[]; featured: boolean; compact: boolean }) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{ index: number; loaded?: LoadedPhoto }>({ index: 0 });
  const [viewerOpen, setViewerOpen] = useState(false);
  const key = originals[0];
  const [candidates] = useState(() => {
    const urls = cardPhotoCandidates(originals);
    const preferred = preferredImages.get(key);
    return (preferred && urls.includes(preferred) ? [preferred, ...urls.filter((u) => u !== preferred)] : urls).slice(0, MAX_CARD_ATTEMPTS);
  });
  const { index, loaded } = state;
  const uri = candidates[index];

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

  useEffect(() => {
    if (loaded) return undefined;
    if (!uri) {
      recordDiagnostic('image', `Image unavailable after ${candidates.length} attempts: ${key}`, {
        level: 'warn',
      });
      return undefined;
    }
    const timer = setTimeout(() => {
      setState((current) => current.index === index && !current.loaded ? { index: index + 1 } : current);
    }, ATTEMPT_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [candidates.length, index, key, loaded, uri]);

  useEffect(() => {
    if (!loaded) return;
    preferredImages.delete(key);
    preferredImages.set(key, loaded.uri);
    if (preferredImages.size > 350) {
      const oldest = preferredImages.keys().next().value;
      if (oldest) preferredImages.delete(oldest);
    }
  }, [key, loaded]);

  if (!uri) {
    if (compact) {
      return (
        <View style={styles.compactPlaceholder}>
          <ImageOff size={16} color={ink.quiet} strokeWidth={1.8} />
        </View>
      );
    }
    return (
      <View style={[styles.placeholder, { aspectRatio: featured ? 16 / 10 : 16 / 9 }]}>
        <ImageOff size={22} color={ink.quiet} strokeWidth={1.8} />
        <Text style={ui.small}>Image unavailable</Text>
        <Action title="Retry image" onPress={() => {
          setAttempt((a) => a + 1);
          setState({ index: 0 });
        }} />
      </View>
    );
  }

  const nextImage = () => {
    setState((current) => current.index === index ? { index: index + 1 } : current);
  };
  const viewer = viewerOpen && loaded ? (() => {
    const identity = photoIdentityKey(loaded.uri);
    const matching = originals.filter((original) => photoIdentityKey(original) === identity);
    const fallbacks = expandHighResCandidates(matching).concat(loaded.uri);
    return (
      <StoryPhotoViewer
        photo={{ ...loaded, uri: fallbacks[0] }}
        uris={dedupeGalleryUris(loaded.uri, originals).slice(1)}
        fallbacks={fallbacks}
        onClose={() => setViewerOpen(false)}
      />
    );
  })() : null;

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
          key={`${attempt}:${index}`}
          source={Platform.OS === 'web' ? { uri } : { uri, headers: NATIVE_IMAGE_HEADERS }}
          recyclingKey={uri}
          cachePolicy="disk"
          priority={featured ? 'high' : 'normal'}
          contentFit={contentFit}
          contentPosition={contentPosition}
          transition={120}
          style={styles.image}
          onLoad={({ source }) => {
            const { width, height: imageHeight } = source;
            const isTinyPixel = (width > 0 && width <= 2) || (imageHeight > 0 && imageHeight <= 2);
            const isYtPlaceholder = width > 0 && width <= 120 && imageHeight > 0 && imageHeight <= 90 && uri.includes('ytimg.com');
            if (isTinyPixel || (isYtPlaceholder && index + 1 < candidates.length)) {
              nextImage();
              return;
            }
            setState((current) => current.index === index ? {
              index,
              loaded: {
                uri,
                width: width || 1280,
                height: imageHeight || 720,
                mimeType: source.mediaType ?? undefined,
              },
            } : current);
          }}
          onError={nextImage}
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
