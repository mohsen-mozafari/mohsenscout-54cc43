import { useState } from 'react';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { PressableFeedback, Spinner } from 'heroui-native';
import { ImageOff } from 'lucide-react-native';
import { StyleSheet, Text, View } from 'react-native';
import { httpUrl } from '@/lib/scout/feed';
import { ink } from '@/lib/scout/theme';
import { Action, ui } from './DeskUI';
import { StoryPhotoViewer } from './StoryPhotoViewer';

export function NewsStoryImage({
  uri,
  alternatives,
  featured,
}: {
  uri?: string;
  alternatives?: string[];
  featured: boolean;
}) {
  const candidates = [
    ...new Set(
      [uri, ...(alternatives ?? [])].flatMap((value) => (value ? (httpUrl(value) ?? []) : [])),
    ),
  ];
  if (!candidates.length) return null;
  return <Photo key={JSON.stringify(candidates)} candidates={candidates} featured={featured} />;
}

function Photo({ candidates, featured }: { candidates: string[]; featured: boolean }) {
  const [index, setIndex] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<{ width: number; height: number }>();
  const [viewerOpen, setViewerOpen] = useState(false);
  const uri = candidates[index];
  const height = featured ? 228 : 172;

  if (!uri) {
    return (
      <View style={[styles.placeholder, { height }]}>
        <ImageOff size={22} color={ink.quiet} strokeWidth={1.8} />
        <Text style={ui.small}>Image unavailable</Text>
        {attempt === 0 && (
          <Action
            title="Retry image"
            onPress={() => {
              setAttempt(1);
              setIndex(0);
            }}
          />
        )}
      </View>
    );
  }

  return (
    <>
      <PressableFeedback
        accessibilityRole="button"
        accessibilityLabel="Open news photo"
        isDisabled={!loaded}
        onPress={() => setViewerOpen(true)}
        style={[styles.preview, { height }]}
      >
        <Image
          key={`${attempt}:${index}`}
          source={{ uri }}
          cachePolicy="memory-disk"
          recyclingKey={uri}
          contentFit="cover"
          contentPosition={featured ? { top: '47%', left: '50%' } : 'center'}
          style={[styles.image, !loaded && styles.hidden]}
          onLoad={({ source }) => setLoaded({ width: source.width, height: source.height })}
          onError={() => {
            setLoaded(undefined);
            setIndex(index + 1);
          }}
        />
        {loaded ? (
          <LinearGradient
            pointerEvents="none"
            colors={['transparent', ink.panelFade]}
            style={ui.imageFade}
          />
        ) : (
          <View pointerEvents="none" accessibilityLabel="Loading image" style={styles.loading}>
            <Spinner size="sm" color={ink.accent} />
          </View>
        )}
      </PressableFeedback>
      {viewerOpen && loaded && (
        <StoryPhotoViewer uri={uri} dimensions={loaded} onClose={() => setViewerOpen(false)} />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  preview: { width: '100%', overflow: 'hidden', backgroundColor: ink.bg },
  image: { width: '100%', height: '100%' },
  hidden: { opacity: 0 },
  loading: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  placeholder: {
    backgroundColor: ink.raised,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
});
