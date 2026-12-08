import { useState } from 'react';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { PressableFeedback, Spinner } from 'heroui-native';
import { ImageOff, Maximize2 } from 'lucide-react-native';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { httpUrl } from '@/lib/scout/feed';
import {
  expandHighResCandidates,
  type LoadedPhoto,
  photoQuality,
  preferPhoto,
} from '@/lib/scout/photo-quality';
import { ink } from '@/lib/scout/theme';
import { Action, ui } from './DeskUI';
import { StoryPhotoViewer } from './StoryPhotoViewer';

export function NewsStoryImage({ uri, alternatives, featured }: {
  uri?: string;
  alternatives?: string[];
  featured: boolean;
}) {
  const raw = [...new Set(
    [uri, ...(alternatives ?? [])].flatMap((value) => (value ? (httpUrl(value) ?? []) : [])),
  )];
  const candidates = expandHighResCandidates(raw);
  if (!candidates.length) return null;
  return <Photo key={JSON.stringify(candidates)} candidates={candidates} featured={featured} />;
}

function Photo({ candidates, featured }: { candidates: string[]; featured: boolean }) {
  const [index, setIndex] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [best, setBest] = useState<LoadedPhoto>();
  const [settled, setSettled] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);
  const [cardWidth, setCardWidth] = useState(0);
  const window = useWindowDimensions();
  const uri = settled ? undefined : candidates[index];
  const height = featured ? 228 : 172;
  const card = { width: cardWidth * window.scale, height: height * window.scale };
  const viewer = { width: window.width * window.scale, height: window.height * window.scale };
  const contentPosition = featured ? { top: '47%', left: '50%' } as const : 'center';
  const exhausted = !uri;

  if (exhausted && !best) {
    return (
      <View style={[styles.placeholder, { height }]}>
        <ImageOff size={22} color={ink.quiet} strokeWidth={1.8} />
        <Text style={ui.small}>Image unavailable</Text>
        <Action title="Retry image" onPress={() => {
          setAttempt(attempt + 1);
          setSettled(false);
          setIndex(0);
        }} />
      </View>
    );
  }

  return (
    <>
      <PressableFeedback
        accessibilityRole="button"
        accessibilityLabel="Open news photo"
        isDisabled={!exhausted || !best}
        onPress={() => setViewerOpen(true)}
        onLayout={(event) => setCardWidth(event.nativeEvent.layout.width)}
        style={[styles.preview, { height }]}
      >
        {best && <Image source={{ uri: best.uri }} cachePolicy="memory-disk" contentFit="cover"
          contentPosition={contentPosition} style={styles.image} />}
        {uri && cardWidth > 0 && (
          <Image
            key={`${attempt}:${index}`}
            source={{ uri }}
            cachePolicy="disk"
            allowDownscaling={false}
            contentFit="cover"
            style={[styles.image, styles.probe]}
            onLoad={({ source }) => {
              const candidate = { uri, width: source.width, height: source.height, mimeType: source.mediaType ?? undefined };
              setBest((previous) => preferPhoto(previous, candidate, card, viewer));
              if (photoQuality(candidate, card, viewer) >= 1) setSettled(true);
              else setIndex(index + 1);
            }}
            onError={() => setIndex(index + 1)}
          />
        )}
        {best && (
          <>
            <LinearGradient pointerEvents="none" colors={['transparent', ink.panelFade]} style={ui.imageFade} />
            <View pointerEvents="none" style={styles.zoomHint}>
              <Maximize2 size={12} color={ink.text} strokeWidth={2} />
            </View>
          </>
        )}
        {!exhausted && !best && (
          <View pointerEvents="none" accessibilityLabel="Loading image" style={styles.loading}>
            <LinearGradient
              colors={[ink.raised, ink.panel]}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={StyleSheet.absoluteFill}
            />
            <Spinner size="sm" color={ink.accent} />
          </View>
        )}
      </PressableFeedback>
      {viewerOpen && best && <StoryPhotoViewer photo={best} onClose={() => setViewerOpen(false)} />}
    </>
  );
}

const styles = StyleSheet.create({
  preview: { width: '100%', overflow: 'hidden', backgroundColor: ink.raised },
  image: { width: '100%', height: '100%' },
  probe: { ...StyleSheet.absoluteFill, opacity: 0 },
  loading: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  zoomHint: {
    position: 'absolute',
    top: 12,
    right: 12,
    width: 30,
    height: 30,
    borderRadius: 999,
    backgroundColor: 'rgba(5, 7, 12, 0.64)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  placeholder: { backgroundColor: ink.raised, alignItems: 'center', justifyContent: 'center', gap: 8 },
});
