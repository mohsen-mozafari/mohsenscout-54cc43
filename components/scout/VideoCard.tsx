import * as Clipboard from 'expo-clipboard';
import { Image } from 'expo-image';
import {
  ArrowUpRight,
  Bookmark,
  Check,
  FileText,
  FolderPlus,
  Image as ImageIcon,
  Languages,
  Play,
  RotateCw,
  TrendingUp,
} from 'lucide-react-native';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { I18nManager, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  Action,
  ErrorBanner,
  formatVideoDateLabel,
  openYouTubeUrl,
  ui,
  useDeskUi,
} from '@/components/scout/DeskUI';
import { ProjectPickerModal } from '@/components/scout/ProjectPickerModal';
import { StoryPhotoViewer } from '@/components/scout/StoryPhotoViewer';
import { recordDiagnostic } from '@/lib/scout/crash-log';
import { formatCount } from '@/lib/scout/format-count';
import {
  clearImageFailures,
  evictResolvedPhoto,
  getResolvedPhoto,
  imageProxyFallback,
  isImageRecentlyFailed,
  nativeImageHeadersFor,
  recordImageFailure,
  recordImageLoaded,
  recordImageRetry,
  rememberResolvedPhoto,
  validateLoadedPhoto,
} from '@/lib/scout/photo-quality';
import {
  areResolvedPhotosReady,
  ensureResolvedPhotosHydrated,
  schedulePersistResolvedPhotos,
  subscribeResolvedPhotos,
} from '@/lib/scout/resolved-photos';
import { computeViewVelocity, formatVideoBrief, useResearch } from '@/lib/scout/research-store';
import { suppressTabSwipe } from '@/lib/scout/scheduler';
import { faFont } from '@/lib/scout/theme';
import { createThemedStyles, useScoutPalette, useThemeMode } from '@/lib/scout/use-theme';
import { translateVideo, type TranslatedVideo } from '@/lib/scout/translation';
import type { Video } from '@/lib/scout/youtube';
import { launchYouTube, youtubeThumbnails } from '@/lib/scout/youtube-links';

const displayFa = (text: string) =>
  Platform.OS === 'android' ? text.replace(/^./gm, (first) => `\u200F${first}`) : text;

const EMPTY_NOTES: never[] = [];
const THUMB_ATTEMPT_TIMEOUT_MS = 9_000;
const THUMB_RETRY_TIMEOUT_MS = 11_000;
const THUMB_OVERALL_DEADLINE_MS = 24_000;
const THUMB_RETRY_DEADLINE_MS = 30_000;

export const VideoCard = memo(function VideoCard({
  video,
  saved,
  onPlay,
  onToggleSave,
}: {
  video: Video;
  saved: boolean;
  onPlay: (video: Video) => void;
  onToggleSave: (video: Video) => void;
}) {
  return (
    <VideoCardInner
      key={video.id}
      video={video}
      saved={saved}
      onPlay={onPlay}
      onToggleSave={onToggleSave}
    />
  );
});

function VideoCardInner({
  video,
  saved,
  onPlay,
  onToggleSave,
}: {
  video: Video;
  saved: boolean;
  onPlay: (video: Video) => void;
  onToggleSave: (video: Video) => void;
}) {
  const themeMode = useThemeMode();
  const palette = useScoutPalette();
  const deskUi = useDeskUi();
  const styles = getStyles(themeMode);
  const [linkError, setLinkError] = useState('');
  const [bilingual, setBilingual] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [translation, setTranslation] = useState<TranslatedVideo | undefined>(undefined);
  const [translateError, setTranslateError] = useState('');
  const thumbCacheKey = `yt:${video.id}`;
  const initialCachedThumb = useMemo(() => getResolvedPhoto(thumbCacheKey), [thumbCacheKey]);
  const [thumbOpen, setThumbOpen] = useState(false);
  const [pinnedThumbUri, setPinnedThumbUri] = useState<string | undefined>(
    () => initialCachedThumb?.uri,
  );
  const [thumbIndex, setThumbIndex] = useState(0);
  const [thumbAttempt, setThumbAttempt] = useState(0);
  const [thumbLoaded, setThumbLoaded] = useState(() => Boolean(initialCachedThumb));
  const [thumbDeadlineHit, setThumbDeadlineHit] = useState(false);
  const thumbLoadedRef = useRef(Boolean(initialCachedThumb));
  const pinnedThumbUriRef = useRef<string | undefined>(initialCachedThumb?.uri);
  const attemptTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const deadlineTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const activeVideoIdRef = useRef(video.id);
  const translateAbortRef = useRef<AbortController | null>(null);
  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSaveTapRef = useRef(0);

  useEffect(() => {
    if (areResolvedPhotosReady()) return undefined;
    const unsubscribe = subscribeResolvedPhotos(() => {
      const hydrated = getResolvedPhoto(thumbCacheKey);
      if (!hydrated || thumbLoadedRef.current) return;
      thumbLoadedRef.current = true;
      pinnedThumbUriRef.current = hydrated.uri;
      setPinnedThumbUri((prev) => prev ?? hydrated.uri);
      setThumbLoaded(true);
    });
    ensureResolvedPhotosHydrated();
    return unsubscribe;
  }, [thumbCacheKey]);
  const [projectOpen, setProjectOpen] = useState(false);
  const [copiedBrief, setCopiedBrief] = useState(false);

  const notes = useResearch((s) => s.timestampNotes[video.id]) ?? EMPTY_NOTES;
  const velocity = useMemo(() => computeViewVelocity(video), [video]);
  const thumbGallery = useMemo(() => {
    const urls = youtubeThumbnails(video.id).map((t) => t.uri);
    if (video.image && !urls.includes(video.image)) urls.push(video.image);
    return urls;
  }, [video.id, video.image]);
  const cardThumbCandidates = useMemo(() => {
    const list: string[] = [];
    if (video.image) list.push(video.image);
    // Prefer guaranteed-to-exist fast YouTube resolutions (hqdefault, mqdefault) before
    // optional higher resolutions (sddefault, maxresdefault) so fallbacks succeed on the first hop.
    const orderedGallery = [
      ...thumbGallery.filter((u) => u.includes('/hqdefault.')),
      ...thumbGallery.filter((u) => u.includes('/mqdefault.')),
      ...thumbGallery.filter((u) => u.includes('/sddefault.')),
      ...thumbGallery.filter((u) => u.includes('/maxresdefault.')),
      ...thumbGallery,
    ];
    for (const u of orderedGallery) {
      if (!list.includes(u)) list.push(u);
    }
    const primary = list[0];
    if (primary) {
      const proxied = imageProxyFallback(primary, 800, thumbAttempt);
      if (proxied && !list.includes(proxied)) list.push(proxied);
    }
    if (thumbAttempt === 0) {
      const healthy = list.filter((u) => !isImageRecentlyFailed(u));
      if (healthy.length > 0) return healthy;
    }
    return list;
  }, [video.image, thumbGallery, thumbAttempt]);
  const activeThumbUri =
    pinnedThumbUri ?? (thumbDeadlineHit ? undefined : cardThumbCandidates[thumbIndex]);
  const activeThumbCandidateRef = useRef({
    videoId: video.id,
    thumbAttempt,
    thumbIndex,
    uri: activeThumbUri,
  });
  useLayoutEffect(() => {
    activeThumbCandidateRef.current = {
      videoId: video.id,
      thumbAttempt,
      thumbIndex,
      uri: activeThumbUri,
    };
  }, [activeThumbUri, thumbAttempt, thumbIndex, video.id]);
  const thumbSource = useMemo(() => {
    if (!activeThumbUri) return undefined;
    return Platform.OS === 'web'
      ? { uri: activeThumbUri }
      : {
          uri: activeThumbUri,
          headers: nativeImageHeadersFor(activeThumbUri),
          cacheKey: activeThumbUri,
        };
  }, [activeThumbUri]);
  const hdThumbUri = thumbGallery[0] ?? '';

  // Per-candidate thumbnail timeout so a stalled CDN/ytimg socket never blocks the card.
  useEffect(() => {
    if (thumbLoaded || thumbLoadedRef.current || !activeThumbUri) return undefined;
    const timeoutMs = thumbAttempt > 0 ? THUMB_RETRY_TIMEOUT_MS : THUMB_ATTEMPT_TIMEOUT_MS;
    const timer = setTimeout(() => {
      attemptTimerRef.current = null;
      if (!mountedRef.current || thumbLoadedRef.current) return;
      recordImageFailure(activeThumbUri, 'timeout');
      setThumbIndex((i) => i + 1);
    }, timeoutMs);
    attemptTimerRef.current = timer;
    return () => {
      if (attemptTimerRef.current === timer) attemptTimerRef.current = null;
      clearTimeout(timer);
    };
  }, [activeThumbUri, thumbAttempt, thumbLoaded]);

  // Hard overall deadline for video thumbnail loading.
  useEffect(() => {
    if (thumbLoaded || thumbLoadedRef.current || thumbDeadlineHit) return undefined;
    const deadlineMs = thumbAttempt > 0 ? THUMB_RETRY_DEADLINE_MS : THUMB_OVERALL_DEADLINE_MS;
    const timer = setTimeout(() => {
      deadlineTimerRef.current = null;
      if (!mountedRef.current || thumbLoadedRef.current) return;
      setThumbDeadlineHit(true);
      recordDiagnostic('image', `YouTube thumbnail deadline exceeded for ${video.id}`, {
        level: 'warn',
      });
    }, deadlineMs);
    deadlineTimerRef.current = timer;
    return () => {
      if (deadlineTimerRef.current === timer) deadlineTimerRef.current = null;
      clearTimeout(timer);
    };
  }, [thumbAttempt, thumbDeadlineHit, thumbLoaded, video.id]);

  useEffect(() => {
    activeVideoIdRef.current = video.id;
    translateAbortRef.current?.abort();
  }, [video.id]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      translateAbortRef.current?.abort();
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      if (attemptTimerRef.current) clearTimeout(attemptTimerRef.current);
      if (deadlineTimerRef.current) clearTimeout(deadlineTimerRef.current);
    };
  }, []);

  const handleToggleBilingual = useCallback(async () => {
    if (bilingual) {
      setBilingual(false);
      return;
    }
    setTranslateError('');
    if (translation) {
      setBilingual(true);
      return;
    }
    const targetId = video.id;
    translateAbortRef.current?.abort();
    const controller = new AbortController();
    translateAbortRef.current = controller;
    setTranslating(true);
    try {
      const next = await translateVideo(video, controller.signal);
      if (
        !mountedRef.current ||
        activeVideoIdRef.current !== targetId ||
        controller.signal.aborted
      ) {
        return;
      }
      setTranslation(next);
      setBilingual(true);
    } catch (err) {
      if (
        !mountedRef.current ||
        activeVideoIdRef.current !== targetId ||
        controller.signal.aborted
      ) {
        return;
      }
      setTranslateError(err instanceof Error ? err.message : 'Could not translate this video.');
    } finally {
      if (
        mountedRef.current &&
        activeVideoIdRef.current === targetId &&
        translateAbortRef.current === controller
      ) {
        setTranslating(false);
      }
    }
  }, [bilingual, translation, video]);

  const handleOpenExternal = useCallback(() => {
    setLinkError('');
    void launchYouTube(video.id, openYouTubeUrl, Platform.OS !== 'web').catch((err: unknown) => {
      if (mountedRef.current) {
        setLinkError(err instanceof Error ? err.message : 'Could not open YouTube.');
      }
    });
  }, [video.id]);

  const handleCopyBrief = useCallback(async () => {
    try {
      await Clipboard.setStringAsync(formatVideoBrief(video, notes));
      if (!mountedRef.current) return;
      setCopiedBrief(true);
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => {
        if (mountedRef.current) setCopiedBrief(false);
      }, 1600);
    } catch {
      if (mountedRef.current) setLinkError('Could not copy brief.');
    }
  }, [notes, video]);

  const handlePlayPress = useCallback(() => {
    onPlay(video);
  }, [onPlay, video]);

  const handleToggleSavePress = useCallback(() => {
    const now = Date.now();
    if (now - lastSaveTapRef.current < 260) return;
    lastSaveTapRef.current = now;
    onToggleSave(video);
  }, [onToggleSave, video]);

  return (
    <View style={styles.card}>
      {/* Tapping anywhere on the thumbnail plays the video directly (no redundant Play button) */}
      <View style={styles.thumbWrap}>
        {activeThumbUri && thumbSource ? (
          <Pressable
            onPress={handlePlayPress}
            accessibilityRole="button"
            accessibilityLabel={`Play ${video.title}`}
            style={({ pressed }) => [styles.thumbPress, pressed && styles.thumbPressed]}
          >
            <Image
              key={`${thumbAttempt}:${activeThumbUri}`}
              source={thumbSource}
              recyclingKey={`${video.id}:${activeThumbUri}`}
              cachePolicy={thumbAttempt > 0 && !pinnedThumbUri ? 'none' : 'memory-disk'}
              contentFit="cover"
              priority="normal"
              transition={initialCachedThumb ? 0 : 60}
              style={styles.thumbImage}
              onLoad={({ source }) => {
                const current = activeThumbCandidateRef.current;
                if (
                  current.videoId !== video.id ||
                  current.thumbAttempt !== thumbAttempt ||
                  current.thumbIndex !== thumbIndex ||
                  current.uri !== activeThumbUri
                ) {
                  return;
                }
                if (attemptTimerRef.current) {
                  clearTimeout(attemptTimerRef.current);
                  attemptTimerRef.current = null;
                }
                if (deadlineTimerRef.current) {
                  clearTimeout(deadlineTimerRef.current);
                  deadlineTimerRef.current = null;
                }
                const invalidReason = validateLoadedPhoto(
                  activeThumbUri,
                  source.width,
                  source.height,
                );
                if (invalidReason) {
                  // Always reject tiny pixels and 120x90 YouTube gray placeholders, even on the last candidate.
                  thumbLoadedRef.current = false;
                  if (pinnedThumbUri || pinnedThumbUriRef.current) {
                    evictResolvedPhoto(thumbCacheKey);
                    schedulePersistResolvedPhotos();
                    pinnedThumbUriRef.current = undefined;
                    setPinnedThumbUri(undefined);
                    setThumbLoaded(false);
                  }
                  recordImageFailure(activeThumbUri, invalidReason);
                  setThumbIndex((i) => i + 1);
                  return;
                }
                rememberResolvedPhoto(thumbCacheKey, {
                  uri: activeThumbUri,
                  width: source.width || 480,
                  height: source.height || 360,
                });
                schedulePersistResolvedPhotos();
                if (!pinnedThumbUriRef.current) {
                  recordImageLoaded();
                }
                thumbLoadedRef.current = true;
                pinnedThumbUriRef.current = activeThumbUri;
                // Avoid mid-scroll setState re-renders when the initial candidate loaded cleanly.
                if (thumbIndex > 0 || thumbAttempt > 0) {
                  setPinnedThumbUri(activeThumbUri);
                  setThumbLoaded(true);
                }
              }}
              onError={() => {
                const current = activeThumbCandidateRef.current;
                if (
                  current.videoId !== video.id ||
                  current.thumbAttempt !== thumbAttempt ||
                  current.thumbIndex !== thumbIndex ||
                  current.uri !== activeThumbUri
                ) {
                  return;
                }
                if (attemptTimerRef.current) {
                  clearTimeout(attemptTimerRef.current);
                  attemptTimerRef.current = null;
                }
                thumbLoadedRef.current = false;
                if (pinnedThumbUri || pinnedThumbUriRef.current) {
                  evictResolvedPhoto(thumbCacheKey);
                  schedulePersistResolvedPhotos();
                  pinnedThumbUriRef.current = undefined;
                  setPinnedThumbUri(undefined);
                  setThumbLoaded(false);
                  setThumbIndex(0);
                  return;
                }
                recordImageFailure(activeThumbUri, 'network_error');
                setThumbIndex((i) => i + 1);
              }}
            />
          </Pressable>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Reload video thumbnail"
            onPress={() => {
              recordImageRetry();
              evictResolvedPhoto(thumbCacheKey);
              schedulePersistResolvedPhotos();
              clearImageFailures(cardThumbCandidates);
              thumbLoadedRef.current = false;
              pinnedThumbUriRef.current = undefined;
              setPinnedThumbUri(undefined);
              setThumbDeadlineHit(false);
              setThumbLoaded(false);
              setThumbAttempt((a) => a + 1);
              setThumbIndex(0);
            }}
            style={({ pressed }) => [
              styles.thumbImage,
              styles.thumbFallback,
              pressed && styles.thumbPressed,
            ]}
          >
            <Play size={22} color={palette.accent} strokeWidth={1.8} />
            <View style={styles.thumbRetryRow}>
              <RotateCw size={12} color={palette.quiet} strokeWidth={2} />
              <Text style={[ui.small, deskUi.small]}>Reload thumbnail</Text>
            </View>
          </Pressable>
        )}

        {!!hdThumbUri && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Inspect HD thumbnail"
            hitSlop={8}
            onPress={() => setThumbOpen(true)}
            style={({ pressed }) => [styles.hdThumbBtn, pressed && styles.thumbPressed]}
          >
            <ImageIcon size={13} color={palette.text} strokeWidth={2} />
          </Pressable>
        )}

        {velocity && (
          <View
            pointerEvents="none"
            style={[
              styles.velocityOverlay,
              velocity.trending ? styles.velocityTrending : styles.velocityNormal,
            ]}
          >
            <TrendingUp
              size={10.5}
              color={velocity.trending ? palette.amber : palette.accent}
              strokeWidth={2.2}
            />
            <Text
              numberOfLines={1}
              style={[
                styles.velocityText,
                { color: velocity.trending ? palette.amber : palette.accent },
              ]}
            >
              {velocity.label}
            </Text>
          </View>
        )}

        {!!video.duration && (
          <View pointerEvents="none" style={styles.durationBadge}>
            <Text numberOfLines={1} style={styles.durationText}>
              {video.duration}
            </Text>
          </View>
        )}
      </View>

      <View style={styles.body}>
        <Pressable
          onPress={handlePlayPress}
          accessibilityRole="button"
          accessibilityLabel={`Play ${video.title}`}
          style={({ pressed }) => [styles.titleBlock, pressed && styles.thumbPressed]}
        >
          <Text numberOfLines={2} style={styles.title}>
            {video.title}
          </Text>
          {bilingual && !!translation?.title && (
            <Text numberOfLines={2} style={[styles.title, styles.faTitle]}>
              {displayFa(translation.title)}
            </Text>
          )}
        </Pressable>

        <View style={styles.metaRow}>
          <Text numberOfLines={1} style={styles.channel}>
            {video.channel}
          </Text>
          {Boolean(formatVideoDateLabel(video.date)) && (
            <Text style={[ui.small, deskUi.small]}>· {formatVideoDateLabel(video.date)}</Text>
          )}
          {video.stats.slice(0, 2).map((stat) => (
            <Text key={stat.label} style={[ui.small, deskUi.small]}>
              · {formatCount(stat.count)} {stat.label}
            </Text>
          ))}
        </View>

        {bilingual && !!translation?.description && (
          <Text numberOfLines={2} style={[ui.small, deskUi.small, styles.faText]}>
            {displayFa(translation.description)}
          </Text>
        )}

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.actions}
          onScrollBeginDrag={() => suppressTabSwipe(650)}
          onScrollEndDrag={() => suppressTabSwipe(400)}
        >
          <Action
            title={bilingual ? 'EN + FA' : 'Bilingual'}
            active={bilingual}
            busy={translating}
            onPress={() => void handleToggleBilingual()}
            icon={<Languages size={13} color={palette.accent} strokeWidth={1.85} />}
          />
          <Action
            title={saved ? 'Saved' : 'Save'}
            primary={saved}
            onPress={handleToggleSavePress}
            icon={
              <Bookmark
                size={13}
                color={saved ? palette.black : palette.accent}
                fill={saved ? palette.black : 'transparent'}
                strokeWidth={1.85}
              />
            }
          />
          <Action
            title="Project"
            onPress={() => setProjectOpen(true)}
            icon={<FolderPlus size={13} color={palette.nebula} strokeWidth={1.85} />}
          />
          <Action
            title={copiedBrief ? 'Copied' : 'Brief'}
            onPress={() => void handleCopyBrief()}
            icon={
              copiedBrief ? (
                <Check size={13} color={palette.live} strokeWidth={2.2} />
              ) : (
                <FileText size={13} color={palette.secondary} strokeWidth={1.8} />
              )
            }
          />
          <Action
            title="YouTube"
            onPress={handleOpenExternal}
            icon={<ArrowUpRight size={13} color={palette.secondary} strokeWidth={1.8} />}
          />
        </ScrollView>

        {!!translateError && (
          <ErrorBanner actionLabel="Retry" onAction={() => void handleToggleBilingual()}>
            {translateError}
          </ErrorBanner>
        )}
        {!!linkError && <ErrorBanner>{linkError}</ErrorBanner>}
      </View>

      {thumbOpen && !!hdThumbUri && (
        <StoryPhotoViewer
          visible={thumbOpen}
          uri={hdThumbUri}
          fallbacks={thumbGallery.slice(1)}
          title={video.title}
          credit={video.channel}
          onClose={() => setThumbOpen(false)}
        />
      )}

      {projectOpen && (
        <ProjectPickerModal
          visible={projectOpen}
          kind="video"
          itemId={video.id}
          itemTitle={video.title}
          video={video}
          onClose={() => setProjectOpen(false)}
        />
      )}
    </View>
  );
}

const getStyles = createThemedStyles((palette) =>
  StyleSheet.create({
    card: {
      backgroundColor: palette.panel,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: palette.line,
      borderTopColor: palette.specular,
      overflow: 'hidden',
    },
    thumbWrap: {
      width: '100%',
      aspectRatio: 16 / 9,
      backgroundColor: '#000000',
      position: 'relative',
    },
    thumbPress: {
      width: '100%',
      height: '100%',
      backgroundColor: '#000000',
    },
    thumbPressed: {
      opacity: 0.84,
    },
    thumbImage: {
      width: '100%',
      height: '100%',
      backgroundColor: '#000000',
    },
    thumbFallback: {
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: '#000000',
      gap: 6,
    },
    thumbRetryRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
    },
    hdThumbBtn: {
      position: 'absolute',
      top: 9,
      left: 9,
      width: 30,
      height: 30,
      borderRadius: 9,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: palette.isObsidian ? 'rgba(10, 10, 12, 0.84)' : 'rgba(6, 9, 17, 0.72)',
      borderWidth: 1,
      borderColor: 'rgba(255, 255, 255, 0.14)',
    },
    velocityOverlay: {
      position: 'absolute',
      top: 9,
      right: 9,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 8,
      paddingVertical: 3.5,
      borderRadius: 999,
      borderWidth: 1,
    },
    velocityTrending: {
      backgroundColor: palette.isObsidian ? 'rgba(20, 16, 10, 0.88)' : 'rgba(28, 20, 8, 0.85)',
      borderColor: palette.amberBorder,
    },
    velocityNormal: {
      backgroundColor: palette.isObsidian ? 'rgba(12, 12, 15, 0.88)' : 'rgba(7, 17, 29, 0.84)',
      borderColor: palette.accentBorder,
    },
    velocityText: {
      fontSize: 10.5,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
    },
    durationBadge: {
      position: 'absolute',
      right: 9,
      bottom: 9,
      paddingHorizontal: 7,
      paddingVertical: 3,
      borderRadius: 7,
      backgroundColor: palette.isObsidian ? 'rgba(10, 10, 12, 0.90)' : 'rgba(6, 9, 17, 0.86)',
    },
    durationText: {
      color: palette.text,
      fontSize: 11,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
    },
    body: {
      padding: 13,
      gap: 8,
    },
    titleBlock: {
      gap: 4,
    },
    title: {
      color: palette.text,
      fontSize: 15.5,
      fontWeight: '700',
      lineHeight: 21.5,
    },
    faTitle: {
      writingDirection: 'rtl',
      textAlign: I18nManager.isRTL && Platform.OS === 'android' ? 'left' : 'right',
      fontFamily: faFont.bold,
      color: palette.faTitle,
      letterSpacing: 0,
    },
    faText: {
      writingDirection: 'rtl',
      textAlign: I18nManager.isRTL && Platform.OS === 'android' ? 'left' : 'right',
      fontFamily: faFont.regular,
      color: palette.faText,
      letterSpacing: 0,
    },
    metaRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 5,
    },
    channel: {
      color: palette.accent,
      fontSize: 12.5,
      fontWeight: '700',
      flexShrink: 1,
    },
    actions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingTop: 2,
      paddingEnd: 6,
    },
  }),
);
