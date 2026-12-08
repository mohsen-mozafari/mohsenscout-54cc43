import * as Clipboard from 'expo-clipboard';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { PressableFeedback } from 'heroui-native';
import {
  ArrowUpRight,
  Bookmark,
  Check,
  FileText,
  FolderPlus,
  Image as ImageIcon,
  Languages,
  Play,
  Tag,
  TrendingUp,
} from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { AnnotationEditor } from '@/components/scout/AnnotationEditor';
import { Action, ErrorText, IconAction, openLink, ui } from '@/components/scout/DeskUI';
import { ProjectPickerModal } from '@/components/scout/ProjectPickerModal';
import { StoryPhotoViewer } from '@/components/scout/StoryPhotoViewer';
import {
  computeViewVelocity,
  formatVideoBrief,
  useResearch,
} from '@/lib/scout/research-store';
import { ink } from '@/lib/scout/theme';
import {
  cachedVideoTranslation,
  translateVideo,
  type TranslatedVideo,
} from '@/lib/scout/translation';
import type { Video } from '@/lib/scout/youtube';
import { launchYouTube, youtubeThumbnails } from '@/lib/scout/youtube-links';

export function VideoCard({
  video,
  onPlay,
  saved,
  onToggleSave,
}: {
  video: Video;
  onPlay: () => void;
  saved?: boolean;
  onToggleSave?: () => void;
}) {
  const [error, setError] = useState('');
  const [copiedBrief, setCopiedBrief] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [thumbOpen, setThumbOpen] = useState(false);
  const [projectOpen, setProjectOpen] = useState(false);
  const [bilingual, setBilingual] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [translation, setTranslation] = useState<TranslatedVideo | undefined>(undefined);

  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const annotation = useResearch((s) => s.annotations[`video:${video.id}`]);
  const noteCount = useResearch((s) => s.timestampNotes[video.id]?.length ?? 0);
  const velocity = useMemo(() => computeViewVelocity(video), [video]);
  const hdThumbUri = useMemo(
    () => youtubeThumbnails(video.id)[0]?.uri ?? video.image ?? '',
    [video.id, video.image],
  );

  useEffect(() => {
    let active = true;
    void cachedVideoTranslation(video).then((cached) => {
      if (active && cached) setTranslation(cached);
    });
    return () => {
      active = false;
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
    };
  }, [video]);

  const handleOpenExternal = () => {
    setError('');
    void launchYouTube(video.id, openLink, Platform.OS !== 'web').catch((err: unknown) => {
      setError(err instanceof Error ? err.message : 'Could not open YouTube.');
    });
  };

  const handleCopyBrief = () => {
    void Clipboard.setStringAsync(formatVideoBrief(video))
      .then(() => {
        setCopiedBrief(true);
        if (copiedTimer.current) clearTimeout(copiedTimer.current);
        copiedTimer.current = setTimeout(() => setCopiedBrief(false), 1600);
      })
      .catch(() => setError('Could not copy to clipboard.'));
  };

  const handleToggleBilingual = async () => {
    if (bilingual) {
      setBilingual(false);
      return;
    }
    setError('');
    if (translation) {
      setBilingual(true);
      return;
    }
    setTranslating(true);
    try {
      const next = await translateVideo(video);
      setTranslation(next);
      setBilingual(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not translate this video.');
    } finally {
      setTranslating(false);
    }
  };

  return (
    <View style={styles.card}>
      {video.image ? (
        <PressableFeedback
          onPress={onPlay}
          accessibilityRole="button"
          accessibilityLabel={`Play ${video.title}`}
          style={styles.thumbBox}
        >
          <Image
            source={{ uri: video.image }}
            cachePolicy="memory-disk"
            recyclingKey={video.image}
            contentFit="cover"
            style={styles.thumb}
          />
          <LinearGradient
            pointerEvents="none"
            colors={['transparent', 'rgba(6, 9, 17, 0.72)']}
            style={styles.thumbShade}
          />
          <View pointerEvents="none" style={styles.playPill}>
            <Play size={14} color={ink.black} fill={ink.black} strokeWidth={2} />
            <Text style={styles.playPillText}>Play</Text>
          </View>
          {video.duration && (
            <Text numberOfLines={1} style={styles.duration}>
              {video.duration}
            </Text>
          )}
        </PressableFeedback>
      ) : null}

      <View style={styles.body}>
        <View style={styles.metaRow}>
          <Text style={styles.channel} numberOfLines={1}>
            {video.channel}
          </Text>
          {video.date && <Text style={ui.small}>· {video.date}</Text>}
          {velocity && (
            <View
              style={[
                styles.velocityBadge,
                velocity.trending ? styles.velocityTrending : null,
              ]}
            >
              <TrendingUp
                size={11}
                color={velocity.trending ? ink.amber : ink.accent}
                strokeWidth={2}
              />
              <Text
                style={[
                  styles.velocityText,
                  velocity.trending ? { color: ink.amber } : null,
                ]}
              >
                {velocity.label}
              </Text>
            </View>
          )}
          {annotation?.tag && (
            <View style={styles.tagBadge}>
              <Text style={styles.tagBadgeText}>{annotation.tag}</Text>
            </View>
          )}
          {noteCount > 0 && (
            <View style={styles.noteCountBadge}>
              <Text style={styles.noteCountText}>
                {noteCount === 1 ? '1 cue' : `${noteCount} cues`}
              </Text>
            </View>
          )}
        </View>

        <Text style={styles.title}>{video.title}</Text>
        {bilingual && translation?.title && (
          <Text style={[styles.title, styles.faText]}>{translation.title}</Text>
        )}

        {!!annotation?.note && (
          <View style={styles.notePreview}>
            <Text numberOfLines={2} style={styles.notePreviewText}>
              {annotation.note}
            </Text>
          </View>
        )}

        {video.stats.length > 0 && (
          <View style={styles.statsRow}>
            {video.stats.map((stat) => (
              <View key={stat.label} style={styles.statPill}>
                <Text style={styles.statCount}>{stat.count}</Text>
                <Text style={styles.statLabel}>{stat.label}</Text>
              </View>
            ))}
          </View>
        )}

        <View style={styles.actionsRow}>
          <Action
            title="Watch"
            primary
            onPress={onPlay}
            icon={<Play color={ink.black} fill={ink.black} size={13} strokeWidth={2} />}
          />
          <Action
            title={bilingual ? 'EN + FA' : 'Bilingual'}
            active={bilingual}
            busy={translating}
            onPress={() => void handleToggleBilingual()}
            icon={<Languages color={ink.accent} size={14} strokeWidth={1.85} />}
          />
          {onToggleSave && (
            <IconAction
              label={saved ? 'Remove saved video' : 'Save video'}
              active={saved}
              onPress={onToggleSave}
              icon={
                <Bookmark
                  size={15}
                  color={saved ? ink.accent : ink.secondary}
                  fill={saved ? ink.accent : 'transparent'}
                  strokeWidth={1.85}
                />
              }
            />
          )}
          <IconAction
            label="Add to project"
            onPress={() => setProjectOpen(true)}
            icon={<FolderPlus size={15} color={ink.nebula} strokeWidth={1.85} />}
          />
          <IconAction
            label="Tag and note"
            active={Boolean(annotation?.tag || annotation?.note)}
            onPress={() => setNoteOpen((v) => !v)}
            icon={
              <Tag
                size={15}
                color={annotation?.tag || annotation?.note ? ink.accent : ink.secondary}
                strokeWidth={1.85}
              />
            }
          />
          {!!hdThumbUri && (
            <IconAction
              label="Inspect HD thumbnail"
              onPress={() => setThumbOpen(true)}
              icon={<ImageIcon size={15} color={ink.secondary} strokeWidth={1.85} />}
            />
          )}
          <IconAction
            label="Copy research brief"
            active={copiedBrief}
            onPress={handleCopyBrief}
            icon={
              copiedBrief ? (
                <Check size={15} color={ink.live} strokeWidth={2.2} />
              ) : (
                <FileText size={15} color={ink.secondary} strokeWidth={1.85} />
              )
            }
          />
          <IconAction
            label="Open in YouTube"
            onPress={handleOpenExternal}
            icon={<ArrowUpRight size={15} color={ink.secondary} strokeWidth={1.85} />}
          />
        </View>

        {noteOpen && <AnnotationEditor itemKey={`video:${video.id}`} />}
        {!!error && <ErrorText>{error}</ErrorText>}
      </View>

      {!!hdThumbUri && (
        <StoryPhotoViewer
          visible={thumbOpen}
          uri={hdThumbUri}
          title={video.title}
          credit={video.channel}
          onClose={() => setThumbOpen(false)}
        />
      )}

      <ProjectPickerModal
        visible={projectOpen}
        kind="video"
        itemId={video.id}
        itemTitle={video.title}
        onClose={() => setProjectOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 22,
    borderWidth: 1,
    borderColor: ink.line,
    backgroundColor: ink.panel,
    overflow: 'hidden',
  },
  thumbBox: {
    position: 'relative',
    width: '100%',
    height: 188,
    backgroundColor: ink.raised,
  },
  thumb: {
    width: '100%',
    height: '100%',
  },
  thumbShade: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 68,
  },
  playPill: {
    position: 'absolute',
    left: 12,
    bottom: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: ink.accent,
  },
  playPillText: {
    color: ink.black,
    fontSize: 12,
    fontWeight: '800',
  },
  duration: {
    position: 'absolute',
    right: 10,
    bottom: 10,
    backgroundColor: 'rgba(6, 9, 17, 0.88)',
    borderColor: ink.lineStrong,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 3,
    color: ink.text,
    fontSize: 11.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  body: {
    padding: 16,
    gap: 10,
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  channel: {
    color: ink.accent,
    fontSize: 12.5,
    fontWeight: '700',
    maxWidth: '55%',
  },
  velocityBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: ink.accentSoft,
    borderWidth: 1,
    borderColor: ink.accentBorder,
  },
  velocityTrending: {
    backgroundColor: ink.amberSoft,
    borderColor: ink.amberBorder,
  },
  velocityText: {
    color: ink.accent,
    fontSize: 10.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  tagBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: ink.amberSoft,
    borderWidth: 1,
    borderColor: ink.amberBorder,
  },
  tagBadgeText: {
    color: ink.amber,
    fontSize: 10.5,
    fontWeight: '700',
  },
  noteCountBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: ink.nebulaSoft,
    borderWidth: 1,
    borderColor: ink.nebulaBorder,
  },
  noteCountText: {
    color: ink.nebula,
    fontSize: 10.5,
    fontWeight: '700',
  },
  title: {
    color: ink.text,
    fontSize: 16.5,
    lineHeight: 22.5,
    fontWeight: '700',
    letterSpacing: -0.2,
  },
  faText: {
    writingDirection: 'rtl',
    textAlign: 'right',
    color: ink.secondary,
  },
  notePreview: {
    paddingHorizontal: 11,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: ink.surfaceSoft,
    borderWidth: 1,
    borderColor: ink.line,
  },
  notePreviewText: {
    color: ink.secondary,
    fontSize: 12.5,
    lineHeight: 18,
  },
  statsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 7,
  },
  statPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: ink.surfaceSoft,
    borderWidth: 1,
    borderColor: ink.line,
  },
  statCount: {
    color: ink.text,
    fontSize: 11.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  statLabel: {
    color: ink.quiet,
    fontSize: 11,
    fontWeight: '500',
  },
  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    paddingTop: 4,
  },
});
