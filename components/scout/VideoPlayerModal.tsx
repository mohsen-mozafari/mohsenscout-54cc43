import * as Clipboard from 'expo-clipboard';
import { Image } from 'expo-image';
import { Button, Input, PressableFeedback, Spinner } from 'heroui-native';
import {
  ArrowUpRight,
  Bookmark,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  FileText,
  FolderPlus,
  Image as ImageIcon,
  Languages,
  LogIn,
  Play,
  Plus,
  RefreshCw,
  SkipBack,
  SkipForward,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from '@/components/ui/primitives/SafeAreaView';
import { Action, ErrorText, openLink, ui } from '@/components/scout/DeskUI';
import { ProjectPickerModal } from '@/components/scout/ProjectPickerModal';
import { StoryPhotoViewer } from '@/components/scout/StoryPhotoViewer';
import { YouTubeAuthModal } from '@/components/scout/YouTubeAuthModal';
import { YouTubeEmbed, type PlayerMode } from '@/components/scout/YouTubeEmbed';
import {
  computeViewVelocity,
  formatTimestamp,
  formatVideoBrief,
  parseTimestampInput,
  useResearch,
} from '@/lib/scout/research-store';
import { ink } from '@/lib/scout/theme';
import {
  cachedVideoTranslation,
  translateVideo,
  type TranslatedVideo,
} from '@/lib/scout/translation';
import type { Video } from '@/lib/scout/youtube';
import { launchYouTube, youtubeThumbnails, youtubeWatchUrl } from '@/lib/scout/youtube-links';

type VideoPlayerModalProps = {
  video: Video | null;
  queue?: Video[];
  onSelect: (video: Video) => void;
  onClose: () => void;
  saved?: boolean;
  onToggleSave?: (video: Video) => void;
};

const EMPTY_NOTES: never[] = [];

export function VideoPlayerModal({
  video,
  queue = [],
  onSelect,
  onClose,
  saved = false,
  onToggleSave,
}: VideoPlayerModalProps) {
  return (
    <Modal
      visible={!!video}
      animationType="slide"
      presentationStyle="fullScreen"
      statusBarTranslucent={Platform.OS === 'android'}
      onRequestClose={onClose}
    >
      {video && (
        <VideoPlayerSheet
          key={video.id}
          video={video}
          queue={queue}
          onSelect={onSelect}
          onClose={onClose}
          saved={saved}
          onToggleSave={onToggleSave}
        />
      )}
    </Modal>
  );
}

function VideoPlayerSheet({
  video,
  queue,
  onSelect,
  onClose,
  saved,
  onToggleSave,
}: {
  video: Video;
  queue: Video[];
  onSelect: (video: Video) => void;
  onClose: () => void;
  saved: boolean;
  onToggleSave?: (video: Video) => void;
}) {
  const [mode, setMode] = useState<PlayerMode>('watch');
  const [playerKey, setPlayerKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [playerError, setPlayerError] = useState(false);
  const [signInPrompt, setSignInPrompt] = useState(false);
  const [authVisible, setAuthVisible] = useState(false);
  const [expandedDesc, setExpandedDesc] = useState(false);
  const [linkError, setLinkError] = useState('');
  const [copied, setCopied] = useState<'link' | 'brief' | null>(null);
  const [currentTime, setCurrentTime] = useState(0);
  const [seekRequest, setSeekRequest] = useState<{ seconds: number; key: number } | null>(null);
  const [noteText, setNoteText] = useState('');
  const [manualTime, setManualTime] = useState('');
  const [bilingual, setBilingual] = useState(false);
  const [translating, setTranslating] = useState(false);
  const [translation, setTranslation] = useState<TranslatedVideo | undefined>(undefined);
  const [translateError, setTranslateError] = useState('');
  const [thumbOpen, setThumbOpen] = useState(false);
  const [projectOpen, setProjectOpen] = useState(false);

  const notes = useResearch((s) => s.timestampNotes[video.id]) ?? EMPTY_NOTES;
  const addTimestampNote = useResearch((s) => s.addTimestampNote);
  const removeTimestampNote = useResearch((s) => s.removeTimestampNote);

  const copiedTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let active = true;
    void cachedVideoTranslation(video).then((cached) => {
      if (active) setTranslation(cached);
    });
    return () => {
      active = false;
    };
  }, [video]);

  useEffect(() => {
    return () => {
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
    };
  }, []);

  const watchUrl = youtubeWatchUrl(video.id);
  const velocity = useMemo(() => computeViewVelocity(video), [video]);
  const hdThumbUri = useMemo(
    () => youtubeThumbnails(video.id)[0]?.uri ?? video.image ?? '',
    [video.id, video.image],
  );
  const currentIndex = queue.findIndex((item) => item.id === video.id);
  const prevVideo = currentIndex > 0 ? queue[currentIndex - 1] : undefined;
  const nextVideo =
    currentIndex >= 0 && currentIndex < queue.length - 1 ? queue[currentIndex + 1] : undefined;
  const upNext = useMemo(
    () => queue.filter((item) => item.id !== video.id).slice(0, 8),
    [queue, video.id],
  );

  const reloadPlayer = useCallback(() => {
    setPlayerError(false);
    setSignInPrompt(false);
    setLoading(true);
    setPlayerKey((k) => k + 1);
  }, []);

  const handleOpenExternal = useCallback(() => {
    setLinkError('');
    void launchYouTube(video.id, openLink, Platform.OS !== 'web').catch((err: unknown) => {
      setLinkError(err instanceof Error ? err.message : 'Could not open YouTube.');
    });
  }, [video.id]);

  const copyText = useCallback(async (text: string, which: 'link' | 'brief') => {
    try {
      await Clipboard.setStringAsync(text);
      setCopied(which);
      if (copiedTimer.current) clearTimeout(copiedTimer.current);
      copiedTimer.current = setTimeout(() => setCopied(null), 1600);
    } catch {
      setLinkError('Could not copy to clipboard.');
    }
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
    setTranslating(true);
    try {
      const next = await translateVideo(video);
      setTranslation(next);
      setBilingual(true);
    } catch (err) {
      setTranslateError(err instanceof Error ? err.message : 'Could not translate this video.');
    } finally {
      setTranslating(false);
    }
  }, [bilingual, translation, video]);

  const handleAddTimestampNote = useCallback(() => {
    const clean = noteText.trim();
    if (!clean) return;
    const parsed = manualTime.trim() ? parseTimestampInput(manualTime) : null;
    const sec = parsed !== null ? parsed : currentTime;
    addTimestampNote(video.id, sec, clean);
    setNoteText('');
    setManualTime('');
  }, [addTimestampNote, currentTime, manualTime, noteText, video.id]);

  return (
    <SafeAreaView style={styles.root} edges={['top', 'bottom', 'left', 'right']}>
      <View style={styles.topBar}>
        <View style={styles.topLeft}>
          <View style={styles.liveBadge}>
            <Play size={12} color={ink.accent} fill={ink.accent} strokeWidth={1.8} />
            <Text style={styles.liveText}>
              {mode === 'watch' ? 'Cinema Player' : 'Embed'}
            </Text>
          </View>
          <Text numberOfLines={1} style={styles.channelTop}>
            {video.channel}
          </Text>
        </View>
        <Button
          isIconOnly
          variant="secondary"
          size="sm"
          onPress={onClose}
          accessibilityLabel="Close video player"
          style={styles.closeBtn}
        >
          <X size={18} color={ink.text} strokeWidth={2} />
        </Button>
      </View>

      <View style={styles.stageWrap}>
        <View style={styles.stage}>
          <YouTubeEmbed
            key={playerKey}
            videoId={video.id}
            mode={mode}
            seekRequest={seekRequest}
            onLoadStart={() => setLoading(true)}
            onLoadEnd={() => setLoading(false)}
            onError={() => {
              setLoading(false);
              setPlayerError(true);
            }}
            onEmbedRestricted={() => {
              // Auto-fallback from Error 152-4 / restricted embed straight into Cinema Player-Only
              setMode('watch');
              setPlayerError(false);
              setLoading(true);
              setPlayerKey((k) => k + 1);
            }}
            onSignInRequired={() => {
              setSignInPrompt(true);
            }}
            onTimeUpdate={setCurrentTime}
          />
          {loading && (
            <View pointerEvents="none" style={styles.loadingOverlay}>
              <Spinner size="md" color={ink.accent} />
            </View>
          )}
        </View>

        <View style={styles.playerControls}>
          <View style={ui.wrap}>
            <Action
              title="Cinema"
              active={mode === 'watch'}
              onPress={() => {
                setMode('watch');
                setPlayerError(false);
                setLoading(true);
              }}
            />
            <Action
              title="Embed"
              active={mode === 'embed'}
              onPress={() => {
                setMode('embed');
                setPlayerError(false);
                setLoading(true);
              }}
            />
            {Platform.OS !== 'web' && (
              <Action
                title="Sign in"
                onPress={() => setAuthVisible(true)}
                icon={<LogIn size={13} color={ink.accent} strokeWidth={1.85} />}
              />
            )}
            <Action
              title="Reload"
              onPress={reloadPlayer}
              icon={<RefreshCw size={13} color={ink.secondary} strokeWidth={1.85} />}
            />
          </View>

          {signInPrompt && Platform.OS !== 'web' && (
            <View style={styles.noticeBox}>
              <Text style={[ui.small, { color: ink.text, flex: 1 }]}>
                YouTube requested sign-in to play this video inside the app.
              </Text>
              <Action
                title="Sign in now"
                primary
                onPress={() => setAuthVisible(true)}
                icon={<LogIn size={13} color={ink.black} strokeWidth={2} />}
              />
            </View>
          )}

          {playerError && (
            <View style={styles.noticeBox}>
              <Text style={[ui.small, { color: ink.danger, flex: 1 }]}>
                The player had trouble loading. Reload or open in YouTube.
              </Text>
              <Action title="Open YouTube" onPress={handleOpenExternal} />
            </View>
          )}
        </View>
      </View>

      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1 }}
      >
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.infoCard}>
            <Text style={styles.title}>{video.title}</Text>
            {bilingual && translation?.title && (
              <Text style={[styles.title, styles.faText]}>{translation.title}</Text>
            )}

            <View style={styles.metaRow}>
              <Text style={styles.channel}>{video.channel}</Text>
              {!!video.date && <Text style={ui.small}>· {video.date}</Text>}
              {!!video.duration && <Text style={styles.durationText}>· {video.duration}</Text>}
            </View>

            {(video.stats.length > 0 || velocity) && (
              <View style={ui.wrap}>
                {video.stats.map((stat) => (
                  <View key={stat.label} style={styles.statPill}>
                    <Text style={styles.statText}>
                      {stat.count} {stat.label}
                    </Text>
                  </View>
                ))}
                {velocity && (
                  <View
                    style={[
                      styles.statPill,
                      velocity.trending ? styles.velocityTrending : styles.velocityNormal,
                    ]}
                  >
                    <TrendingUp
                      size={12}
                      color={velocity.trending ? ink.amber : ink.accent}
                      strokeWidth={2}
                    />
                    <Text
                      style={[
                        styles.statText,
                        { color: velocity.trending ? ink.amber : ink.accent },
                      ]}
                    >
                      {velocity.label}
                    </Text>
                  </View>
                )}
              </View>
            )}

            <View style={styles.actionsRow}>
              <Action
                title={bilingual ? 'EN + FA' : 'Bilingual'}
                active={bilingual}
                busy={translating}
                onPress={() => void handleToggleBilingual()}
                icon={<Languages size={14} color={ink.accent} strokeWidth={1.85} />}
              />
              {onToggleSave && (
                <Action
                  title={saved ? 'Saved' : 'Save'}
                  primary={saved}
                  onPress={() => onToggleSave(video)}
                  icon={
                    <Bookmark
                      size={14}
                      color={saved ? ink.black : ink.accent}
                      fill={saved ? ink.black : 'transparent'}
                      strokeWidth={1.85}
                    />
                  }
                />
              )}
              <Action
                title="Project"
                onPress={() => setProjectOpen(true)}
                icon={<FolderPlus size={14} color={ink.nebula} strokeWidth={1.85} />}
              />
              {!!hdThumbUri && (
                <Action
                  title="Thumbnail"
                  onPress={() => setThumbOpen(true)}
                  icon={<ImageIcon size={14} color={ink.secondary} strokeWidth={1.85} />}
                />
              )}
              <Action
                title={copied === 'brief' ? 'Brief copied' : 'Copy Brief'}
                onPress={() => void copyText(formatVideoBrief(video, notes), 'brief')}
                icon={<FileText size={14} color={ink.accent} strokeWidth={1.8} />}
              />
              {watchUrl && (
                <Action
                  title={copied === 'link' ? 'Link copied' : 'Copy link'}
                  onPress={() => void copyText(watchUrl, 'link')}
                  icon={<Copy size={14} color={ink.secondary} strokeWidth={1.8} />}
                />
              )}
              <Action
                title="Open in YouTube"
                onPress={handleOpenExternal}
                icon={<ArrowUpRight size={14} color={ink.secondary} strokeWidth={1.8} />}
              />
              {prevVideo && (
                <Action
                  title="Previous"
                  onPress={() => onSelect(prevVideo)}
                  icon={<SkipBack size={14} color={ink.secondary} strokeWidth={1.8} />}
                />
              )}
              {nextVideo && (
                <Action
                  title="Next"
                  onPress={() => onSelect(nextVideo)}
                  icon={<SkipForward size={14} color={ink.accent} strokeWidth={1.8} />}
                />
              )}
            </View>
            {!!translateError && <ErrorText>{translateError}</ErrorText>}
            {!!linkError && <ErrorText>{linkError}</ErrorText>}

            {/* Timestamp Notes for Video Research */}
            <View style={styles.notesSection}>
              <View style={styles.notesHeader}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Clock size={14} color={ink.accent} strokeWidth={1.85} />
                  <Text style={ui.label}>Timestamp Notes</Text>
                </View>
                <Text style={styles.liveTime}>{formatTimestamp(currentTime)}</Text>
              </View>
              <View style={styles.noteInputRow}>
                <Input
                  aria-label="Timestamp"
                  value={manualTime}
                  onChangeText={setManualTime}
                  placeholder={formatTimestamp(currentTime)}
                  placeholderTextColor={ink.quiet}
                  style={styles.timeInput}
                />
                <Input
                  aria-label="Note at timestamp"
                  value={noteText}
                  onChangeText={setNoteText}
                  placeholder="Quote, B-roll cue, or stat..."
                  placeholderTextColor={ink.quiet}
                  onSubmitEditing={handleAddTimestampNote}
                  style={styles.noteInput}
                />
                <Action
                  title="Add"
                  primary
                  onPress={handleAddTimestampNote}
                  disabled={!noteText.trim()}
                  icon={<Plus size={14} color={ink.black} strokeWidth={2.2} />}
                />
              </View>
              {notes.length > 0 && (
                <View style={{ gap: 7 }}>
                  {notes.map((note) => (
                    <View key={note.id} style={styles.noteRow}>
                      <PressableFeedback
                        accessibilityRole="button"
                        onPress={() =>
                          setSeekRequest({ seconds: note.seconds, key: Date.now() })
                        }
                        style={styles.tsBadge}
                      >
                        <Text style={styles.tsBadgeText}>{formatTimestamp(note.seconds)}</Text>
                      </PressableFeedback>
                      <Text style={[ui.small, { flex: 1, color: ink.text }]}>{note.text}</Text>
                      <PressableFeedback
                        accessibilityRole="button"
                        accessibilityLabel="Delete timestamp note"
                        onPress={() => removeTimestampNote(video.id, note.id)}
                        hitSlop={6}
                      >
                        <Trash2 size={14} color={ink.quiet} strokeWidth={1.8} />
                      </PressableFeedback>
                    </View>
                  ))}
                </View>
              )}
            </View>

            {!!video.description && (
              <View style={styles.descBox}>
                <Text numberOfLines={expandedDesc ? undefined : 4} style={ui.text}>
                  {video.description}
                </Text>
                {bilingual && !!translation?.description && (
                  <Text
                    numberOfLines={expandedDesc ? undefined : 4}
                    style={[ui.text, styles.faText]}
                  >
                    {translation.description}
                  </Text>
                )}
                {video.description.length > 160 && (
                  <PressableFeedback
                    onPress={() => setExpandedDesc((v) => !v)}
                    accessibilityRole="button"
                    style={styles.descToggle}
                  >
                    {expandedDesc ? (
                      <ChevronUp size={15} color={ink.accent} strokeWidth={1.85} />
                    ) : (
                      <ChevronDown size={15} color={ink.accent} strokeWidth={1.85} />
                    )}
                    <Text style={styles.descToggleText}>
                      {expandedDesc ? 'Show less' : 'Show full description'}
                    </Text>
                  </PressableFeedback>
                )}
              </View>
            )}
          </View>

          {upNext.length > 0 && (
            <View style={styles.upNextSection}>
              <Text style={styles.upNextHeading}>More from this search</Text>
              <View style={styles.upNextList}>
                {upNext.map((item) => (
                  <PressableFeedback
                    key={item.id}
                    onPress={() => onSelect(item)}
                    accessibilityRole="button"
                    accessibilityLabel={`Play ${item.title}`}
                    style={styles.upNextRow}
                  >
                    <View style={styles.thumbWrap}>
                      {item.image ? (
                        <Image
                          source={{ uri: item.image }}
                          contentFit="cover"
                          style={styles.thumb}
                        />
                      ) : (
                        <View style={[styles.thumb, styles.thumbFallback]}>
                          <Play size={16} color={ink.accent} strokeWidth={1.8} />
                        </View>
                      )}
                      {!!item.duration && (
                        <Text numberOfLines={1} style={styles.thumbDuration}>
                          {item.duration}
                        </Text>
                      )}
                    </View>
                    <View style={styles.upNextMeta}>
                      <Text numberOfLines={2} style={styles.upNextTitle}>
                        {item.title}
                      </Text>
                      <Text numberOfLines={1} style={ui.small}>
                        {item.channel}
                      </Text>
                    </View>
                  </PressableFeedback>
                ))}
              </View>
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>

      <YouTubeAuthModal
        visible={authVisible}
        onClose={() => {
          setAuthVisible(false);
          reloadPlayer();
        }}
        onSignedIn={() => {
          setSignInPrompt(false);
        }}
      />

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
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: ink.bg,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: ink.line,
  },
  topLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minWidth: 0,
  },
  liveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: ink.accentSoft,
    borderWidth: 1,
    borderColor: ink.accentBorder,
  },
  liveText: {
    color: ink.accent,
    fontSize: 12,
    fontWeight: '700',
  },
  channelTop: {
    flex: 1,
    color: ink.secondary,
    fontSize: 13,
    fontWeight: '600',
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 12,
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.lineStrong,
  },
  stageWrap: {
    width: '100%',
    backgroundColor: ink.black,
    borderBottomWidth: 1,
    borderBottomColor: ink.line,
  },
  stage: {
    width: '100%',
    aspectRatio: 16 / 9,
    maxHeight: 340,
    backgroundColor: ink.black,
    alignSelf: 'center',
    position: 'relative',
  },
  loadingOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(6, 9, 17, 0.45)',
  },
  playerControls: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    gap: 8,
    backgroundColor: ink.panel,
    borderBottomWidth: 1,
    borderBottomColor: ink.line,
  },
  noticeBox: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 10,
    padding: 10,
    borderRadius: 14,
    backgroundColor: ink.accentSoft,
    borderWidth: 1,
    borderColor: ink.accentBorder,
  },
  scroll: {
    flex: 1,
  },
  content: {
    padding: 16,
    gap: 18,
    paddingBottom: 36,
  },
  infoCard: {
    backgroundColor: ink.panel,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: ink.lineStrong,
    padding: 16,
    gap: 12,
  },
  title: {
    color: ink.text,
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '700',
  },
  faText: {
    writingDirection: 'rtl',
    textAlign: 'right',
    color: ink.secondary,
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  channel: {
    color: ink.accent,
    fontSize: 13.5,
    fontWeight: '700',
  },
  durationText: {
    color: ink.text,
    fontSize: 12.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  statPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.line,
  },
  velocityNormal: {
    backgroundColor: ink.accentSoft,
    borderColor: ink.accentBorder,
  },
  velocityTrending: {
    backgroundColor: ink.amberSoft,
    borderColor: ink.amberBorder,
  },
  statText: {
    color: ink.secondary,
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  actionsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  notesSection: {
    gap: 9,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: ink.line,
  },
  notesHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  liveTime: {
    color: ink.accent,
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: ink.accentSoft,
    borderWidth: 1,
    borderColor: ink.accentBorder,
  },
  noteInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  timeInput: {
    width: 66,
    color: ink.text,
    backgroundColor: ink.raised,
    borderColor: ink.lineStrong,
    borderWidth: 1,
    borderRadius: 11,
    paddingHorizontal: 8,
    minHeight: 38,
    fontSize: 12.5,
    fontVariant: ['tabular-nums'],
    textAlign: 'center',
  },
  noteInput: {
    flex: 1,
    minWidth: 0,
    color: ink.text,
    backgroundColor: ink.raised,
    borderColor: ink.lineStrong,
    borderWidth: 1,
    borderRadius: 11,
    paddingHorizontal: 10,
    minHeight: 38,
    fontSize: 13,
  },
  noteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    padding: 9,
    borderRadius: 12,
    backgroundColor: ink.surfaceSoft,
    borderWidth: 1,
    borderColor: ink.line,
  },
  tsBadge: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    backgroundColor: ink.accentSoft,
    borderWidth: 1,
    borderColor: ink.accentBorder,
  },
  tsBadgeText: {
    color: ink.accent,
    fontSize: 11.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  descBox: {
    gap: 8,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: ink.line,
  },
  descToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    alignSelf: 'flex-start',
    paddingVertical: 4,
  },
  descToggleText: {
    color: ink.accent,
    fontSize: 13,
    fontWeight: '700',
  },
  upNextSection: {
    gap: 10,
  },
  upNextHeading: {
    color: ink.text,
    fontSize: 15,
    fontWeight: '700',
  },
  upNextList: {
    gap: 10,
  },
  upNextRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 10,
    borderRadius: 16,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.line,
  },
  thumbWrap: {
    position: 'relative',
    width: 116,
    height: 66,
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: ink.raised,
  },
  thumb: {
    width: '100%',
    height: '100%',
  },
  thumbFallback: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbDuration: {
    position: 'absolute',
    right: 5,
    bottom: 5,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(6, 9, 17, 0.88)',
    color: ink.text,
    fontSize: 10.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  upNextMeta: {
    flex: 1,
    gap: 4,
    minWidth: 0,
  },
  upNextTitle: {
    color: ink.text,
    fontSize: 13.5,
    lineHeight: 18,
    fontWeight: '600',
  },
});
