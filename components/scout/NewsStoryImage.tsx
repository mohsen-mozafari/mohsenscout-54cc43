import { memo, useMemo, useState } from 'react';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { PressableFeedback, Spinner } from 'heroui-native';
import { ImageOff } from 'lucide-react-native';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { recordDiagnostic } from '@/lib/scout/crash-log';
import { httpUrl } from '@/lib/scout/feed';
import {
  buildImageHeaders,
  dedupeGalleryUris,
  expandHighResCandidates,
  type LoadedPhoto,
} from '@/lib/scout/photo-quality';
import { ink } from '@/lib/scout/theme';
import { Action, ui } from './DeskUI';
import { StoryPhotoViewer } from './StoryPhotoViewer';

export const NewsStoryImage = memo(function NewsStoryImage({
  uri,
  alternatives,
  featured,
}: {
  uri?: string;
  alternatives?: string[];
  featured: boolean;
}) {
  const candidates = useMemo(() => {
    const raw = [
      ...new Set(
        [uri, ...(alternatives ?? [])].flatMap((value) => (value ? (httpUrl(value) ?? []) : [])),
      ),
    ];
    return expandHighResCandidates(raw);
  }, [uri, alternatives]);

  if (!candidates.length) return null;
  return <Photo key={candidates[0]} candidates={candidates} featured={featured} />;
});

function Photo({ candidates, featured }: { candidates: string[]; featured: boolean }) {
  const [index, setIndex] = useState(0);
  const [headerMode, setHeaderMode] = useState<'default' | 'referer' | 'minimal'>('default');
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<LoadedPhoto>();
  const [viewerOpen, setViewerOpen] = useState(false);

  const uri = candidates[index];
  const height = featured ? 264 : 214;
  const contentPosition = featured ? ({ top: '47%', left: '50%' } as const) : 'center';
  const exhausted = !uri;

  if (exhausted && !loaded) {
    return (
      <View style={[styles.placeholder, { height }]}>
        <ImageOff size={22} color={ink.quiet} strokeWidth={1.8} />
        <Text style={ui.small}>Image unavailable</Text>
        <Action
          title="Retry image"
          onPress={() => {
            setAttempt((a) => a + 1);
            setLoaded(undefined);
            setHeaderMode('default');
            setIndex(0);
          }}
        />
      </View>
    );
  }

  const imageHeaders = Platform.OS === 'web' ? undefined : buildImageHeaders(uri, headerMode);

  return (
    <>
      <PressableFeedback
        accessibilityRole="button"
        accessibilityLabel="Open news photo"
        isDisabled={!loaded}
        onPress={() => setViewerOpen(true)}
        style={[styles.preview, { height }]}
      >
        {uri && (
          <Image
            key={`${attempt}:${index}:${headerMode}`}
            source={imageHeaders ? { uri, headers: imageHeaders } : { uri }}
            recyclingKey={`${uri}:${headerMode}`}
            cachePolicy="memory-disk"
            contentFit="cover"
            contentPosition={contentPosition}
            transition={120}
            style={styles.image}
            onLoad={({ source }) => {
              const w = source.width || 0;
              const h = source.height || 0;
              // Skip 1x1 tracking pixels and YouTube's 120x90 gray placeholder for missing maxresdefault.jpg.
              const isTinyPixel = (w > 0 && w <= 2) || (h > 0 && h <= 2);
              const isYtPlaceholder =
                w > 0 && w <= 120 && h > 0 && h <= 90 && uri.includes('ytimg.com');
              if ((isTinyPixel || isYtPlaceholder) && index + 1 < candidates.length) {
                setLoaded(undefined);
                setHeaderMode('default');
                setIndex((prev) => prev + 1);
                return;
              }
              setLoaded({
                uri,
                width: w > 0 ? w : 1280,
                height: h > 0 ? h : 720,
                mimeType: source.mediaType ?? undefined,
              });
            }}
            onError={() => {
              setLoaded(undefined);
              if (Platform.OS !== 'web' && headerMode === 'default') {
                setHeaderMode('referer');
                return;
              }
              if (Platform.OS !== 'web' && headerMode === 'referer') {
                setHeaderMode('minimal');
                return;
              }
              if (index + 1 >= candidates.length && candidates[0]) {
                recordDiagnostic('image', `Image failed to load: ${candidates[0]}`, {
                  level: 'warn',
                });
              }
              setHeaderMode('default');
              setIndex((prev) => prev + 1);
            }}
          />
        )}
        {!loaded && !exhausted && (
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
      {viewerOpen && loaded && (
        <StoryPhotoViewer
          photo={loaded}
          uris={dedupeGalleryUris(loaded.uri, candidates)}
          fallbacks={candidates}
          onClose={() => setViewerOpen(false)}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  preview: { width: '100%', overflow: 'hidden', backgroundColor: ink.raised },
  image: { width: '100%', height: '100%' },
  loading: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  placeholder: {
    backgroundColor: ink.raised,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
});
