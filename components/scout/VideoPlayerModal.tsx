import * as Clipboard from 'expo-clipboard';
import { Image } from 'expo-image';
import * as ScreenOrientation from 'expo-screen-orientation';
import { Button, Input, PressableFeedback, Spinner } from 'heroui-native';
import {
  ArrowUpRight,
  Bookmark,
  Captions,
  CaptionsOff,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  FileText,
  FolderPlus,
  Image as ImageIcon,
  Languages,
  LogIn,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Settings2,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Smartphone,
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
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from '@/components/ui/primitives/SafeAreaView';
import { Action, ErrorText, openLink, ui } from '@/components/scout/DeskUI';
import { ProjectPickerModal } from '@/components/scout/ProjectPickerModal';
import { StoryPhotoViewer } from '@/components/scout/StoryPhotoViewer';
import { YouTubeAuthModal } from '@/components/scout/YouTubeAuthModal';
import {
  YouTubeEmbed,
  type PlayerCommand,
  type PlayerMode,
} from '@/components/scout/YouTubeEmbed';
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
      supportedOrientations={['portrait', 'landscape', 'landscape-left', 'landscape-right']}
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
  const { height: winHeight } = useWindowDimensions();
  const [mode, setMode] = useState<PlayerMode>('embed');
  const [playerKey, setPlayerKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [isPlaying, setIsPlaying] = useState(true);
  const [captionsOn, setCaptionsOn] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [isVertical, setIsVertical] = useState(false);
  const [showPlayerOptions, setShowPlayerOptions] = useState(false);
  const [playerCommand, setPlayerCommand] = useState<PlayerCommand | null>(null);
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

  // Auto-Landscape Fullscreen for horizontal videos; keep Portrait for vertical Shorts/Reels
  useEffect(() => {
    if (Platform.OS === 'web') return;
    if (fullscreen) {
      const lock = isVertical
        ? ScreenOrientation.OrientationLock.PORTRAIT_UP
        : ScreenOrientation.OrientationLock.LANDSCAPE;
      void ScreenOrientation.lockAsync(lock).catch(() => undefined);
    } else {
      void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(
        () => undefined,
      );
    }
  }, [fullscreen, isVertical]);

  useEffect(() => {
    return () => {
      if (Platform.OS !== 'web') {
        void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(
          () => undefined,
        );
      }
    };
  }, []);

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

  useEffect(() => {
    if (!loading) return undefined;
    const timer = setTimeout(() => {
      setLoading(false);
    }, 3500);
    return () => clearTimeout(timer);
  }, [loading]);

  const sendCommand = useCallback(
    (
      cmd:
        | { type: 'togglePlay' }
        | { type: 'seekBy'; seconds: number }
        | { type: 'toggleCaptions' }
        | { type: 'openSettings' },
    ) => {
      setPlayerCommand({ ...cmd, key: Date.now() });
    },
    [],
  );

  const watchUrl = youtubeWatchUrl(video.id);
  const velocity = useMemo(() => computeViewVelocity(video), [video]);
  const thumbGallery = useMemo(() => {
    const urls = youtubeThumbnails(video.id).map((t) => t.uri);
    if (video.image && !urls.includes(video.image)) urls.push(video.image);
    return urls;
  }, [video.id, video.image]);
  const hdThumbUri = thumbGallery[0] ?? '';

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

  const handleVideoDimensions = useCallback((w: number, h: number) => {
    if (w > 0 && h > 0) {
      setIsVertical(h > w * 1.05);
    }
  }, []);

  const handleLoadStart = useCallback(() => setLoading(true), []);
  const handleLoadEnd = useCallback(() => setLoading(false), []);
  const handleReady = useCallback(() => setLoading(false), []);
  const handleError = useCallback(() => {
    setLoading(false);
    setPlayerError(true);
  }, []);
  const handleEmbedRestricted = useCallback(() => {
    setMode('watch');
    setPlayerError(false);
    setLoading(true);
    setPlayerKey((k) => k + 1);
  }, []);
  const handleSignInRequired = useCallback(() => {
    setLoading(false);
    setSignInPrompt(true);
  }, []);
  const handleTimeUpdate = useCallback((sec: number) => {
    setLoading(false);
    setCurrentTime(sec);
  }, []);
  const handlePlaybackChange = useCallback((playingNow: boolean) => {
    setLoading(false);
    setIsPlaying(playingNow);
  }, []);
  const handleToggleFullscreen = useCallback(() => {
    setFullscreen((v) => !v);
  }, []);

  const verticalStageHeight = Math.min(Math.round(winHeight * 0.54), 440);

  return (
    <SafeAreaView
      style={[styles.root, fullscreen && styles.rootFullscreen]}
      edges={fullscreen ? ['left', 'right'] : ['top', 'bottom', 'left', 'right']}
    >
      {!fullscreen && (
        <View style={styles.topBar}>
          <View style={styles.topLeft}>
            <View style={styles.liveBadge}>
              <Play size={11} color={ink.accent} fill={ink.accent} strokeWidth={1.8} />
              <Text style={styles.liveText}>{mode === 'watch' ? 'Cinema' : 'Embed'}</Text>
            </View>
            <Text numberOfLines={1} style={styles.channelTop}>
              {video.channel}
            </Text>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <PressableFeedback
              accessibilityRole="button"
              accessibilityLabel={isVertical ? 'Switch to 16:9 frame' : 'Switch to vertical frame'}
              onPress={() => setIsVertical((v) => !v)}
              style={[styles.topIconBtn, isVertical && styles.topIconBtnActive]}
            >
              <Smartphone size={15} color={isVertical ? ink.accent : ink.secondary} strokeWidth={1.9} />
            </PressableFeedback>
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
        </View>
      )}

      {/* Video Stage: strictly centered & clipped to exact frame, adaptive for vertical Shorts */}
      <View style={[styles.stageWrap, fullscreen && styles.stageWrapFullscreen]}>
        <View
          style={[
            styles.stage,
            !fullscreen && isVertical && { aspectRatio: undefined, height: verticalStageHeight },
            fullscreen && styles.stageFullscreen,
          ]}
        >
          <YouTubeEmbed
            key={playerKey}
            videoId={video.id}
            mode={mode}
            seekRequest={seekRequest}
            command={playerCommand}
            onLoadStart={handleLoadStart}
            onLoadEnd={handleLoadEnd}
            onReady={handleReady}
            onError={handleError}
            onEmbedRestricted={handleEmbedRestricted}
            onSignInRequired={handleSignInRequired}
            onTimeUpdate={handleTimeUpdate}
            onPlaybackChange={handlePlaybackChange}
            onCaptionsChange={setCaptionsOn}
            onVideoDimensions={handleVideoDimensions}
            onRequestFullscreenToggle={handleToggleFullscreen}
          />
          {loading && (
            <View pointerEvents="none" style={styles.loadingOverlay}>
              <Spinner size="md" color={ink.accent} />
            </View>
          )}
          {fullscreen && (
            <PressableFeedback
              accessibilityRole="button"
              accessibilityLabel="Exit fullscreen"
              onPress={() => setFullscreen(false)}
              style={styles.exitFsBtn}
            >
              <Minimize2 size={15} color={ink.text} strokeWidth={2} />
              <Text style={styles.exitFsText}>Exit</Text>
            </PressableFeedback>
          )}
        </View>
      </View>

      {!fullscreen && (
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
            {/* Unified Minimal Controls + Timestamp Notes Card right under the player */}
            <View style={styles.deckCard}>
              <View style={styles.transportRow}>
                {Platform.OS !== 'web' && (
                  <>
                    <PressableFeedback
                      accessibilityRole="button"
                      accessibilityLabel="Rewind 10 seconds"
                      onPress={() => sendCommand({ type: 'seekBy', seconds: -10 })}
                      style={styles.transportBtn}
                    >
                      <RotateCcw size={14} color={ink.text} strokeWidth={1.9} />
                      <Text style={styles.transportText}>10</Text>
                    </PressableFeedback>
                    <PressableFeedback
                      accessibilityRole="button"
                      accessibilityLabel={isPlaying ? 'Pause video' : 'Play video'}
                      onPress={() => {
                        setIsPlaying((p) => !p);
                        sendCommand({ type: 'togglePlay' });
                      }}
                      style={[styles.transportBtn, styles.transportBtnPrimary]}
                    >
                      {isPlaying ? (
                        <Pause size={14} color={ink.black} fill={ink.black} strokeWidth={2} />
                      ) : (
                        <Play size={14} color={ink.black} fill={ink.black} strokeWidth={2} />
                      )}
                    </PressableFeedback>
                    <PressableFeedback
                      accessibilityRole="button"
                      accessibilityLabel="Forward 10 seconds"
                      onPress={() => sendCommand({ type: 'seekBy', seconds: 10 })}
                      style={styles.transportBtn}
                    >
                      <RotateCw size={14} color={ink.text} strokeWidth={1.9} />
                      <Text style={styles.transportText}>10</Text>
                    </PressableFeedback>
                    <PressableFeedback
                      accessibilityRole="button"
                      accessibilityLabel={captionsOn ? 'Disable subtitles' : 'Enable subtitles'}
                      onPress={() => {
                        setCaptionsOn((v) => !v);
                        sendCommand({ type: 'toggleCaptions' });
                      }}
                      style={[styles.transportBtn, captionsOn && styles.transportBtnActive]}
                    >
                      {captionsOn ? (
                        <Captions size={14} color={ink.accent} strokeWidth={1.9} />
                      ) : (
                        <CaptionsOff size={14} color={ink.secondary} strokeWidth={1.9} />
                      )}
                    </PressableFeedback>
                    <PressableFeedback
                      accessibilityRole="button"
                      accessibilityLabel="Video quality and settings"
                      onPress={() => sendCommand({ type: 'openSettings' })}
                      style={styles.transportBtn}
                    >
                      <Settings2 size={14} color={ink.secondary} strokeWidth={1.9} />
                    </PressableFeedback>
                  </>
                )}
                <PressableFeedback
                  accessibilityRole="button"
                  accessibilityLabel="Fullscreen video"
                  onPress={() => setFullscreen(true)}
                  style={styles.transportBtn}
                >
                  <Maximize2 size={14} color={ink.text} strokeWidth={1.9} />
                </PressableFeedback>
                <PressableFeedback
                  accessibilityRole="button"
                  accessibilityLabel="Player mode options"
                  onPress={() => setShowPlayerOptions((v) => !v)}
                  style={[styles.transportBtn, showPlayerOptions && styles.transportBtnActive]}
                >
                  <SlidersHorizontal
                    size={14}
                    color={showPlayerOptions ? ink.accent : ink.secondary}
                    strokeWidth={1.9}
                  />
                </PressableFeedback>
                <View style={{ flex: 1 }} />
                <View style={styles.liveTimePill}>
                  <Clock size={11} color={ink.accent} strokeWidth={2} />
                  <Text style={styles.liveTimeText}>{formatTimestamp(currentTime)}</Text>
                </View>
              </View>

              {showPlayerOptions && (
                <View style={styles.optionsStrip}>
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
              )}

              {signInPrompt && Platform.OS !== 'web' && (
                <View style={styles.noticeBox}>
                  <Text style={[ui.small, { color: ink.text, flex: 1 }]}>
                    YouTube requested sign-in for in-app playback.
                  </Text>
                  <Action
                    title="Sign in"
                    primary
                    onPress={() => setAuthVisible(true)}
                    icon={<LogIn size={13} color={ink.black} strokeWidth={2} />}
                  />
                </View>
              )}

              {playerError && (
                <View style={styles.noticeBox}>
                  <Text style={[ui.small, { color: ink.danger, flex: 1 }]}>
                    Player failed to load.
                  </Text>
                  <Action title="Open YouTube" onPress={handleOpenExternal} />
                </View>
              )}

              <View style={styles.deckDivider} />

              {/* Inline Timestamp Note Capture */}
              <View style={styles.noteInputRow}>
                <PressableFeedback
                  accessibilityRole="button"
                  accessibilityLabel="Capture current video time"
                  onPress={() => setManualTime(formatTimestamp(currentTime))}
                  style={styles.nowChip}
                >
                  <Text style={styles.nowChipText}>
                    {manualTime.trim() ? manualTime.trim() : formatTimestamp(currentTime)}
                  </Text>
                </PressableFeedback>
                <Input
                  aria-label="Note at current timestamp"
                  value={noteText}
                  onChangeText={setNoteText}
                  placeholder="Timestamp note..."
                  placeholderTextColor={ink.quiet}
                  onSubmitEditing={handleAddTimestampNote}
                  style={styles.noteInput}
                />
                <PressableFeedback
                  accessibilityRole="button"
                  accessibilityLabel="Add timestamp note"
                  onPress={handleAddTimestampNote}
                  isDisabled={!noteText.trim()}
                  style={[styles.addNoteBtn, !noteText.trim() && { opacity: 0.45 }]}
                >
                  <Plus size={16} color={ink.black} strokeWidth={2.2} />
                </PressableFeedback>
              </View>

              {notes.length > 0 && (
                <View style={{ gap: 6 }}>
                  {notes.map((note) => (
                    <View key={note.id} style={styles.noteRow}>
                      <PressableFeedback
                        accessibilityRole="button"
                        accessibilityLabel={`Jump to ${formatTimestamp(note.seconds)}`}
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

            {/* Video Metadata & Actions */}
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
                    title="HD Thumb"
                    onPress={() => setThumbOpen(true)}
                    icon={<ImageIcon size={14} color={ink.secondary} strokeWidth={1.85} />}
                  />
                )}
                <Action
                  title={copied === 'brief' ? 'Copied' : 'Brief'}
                  onPress={() => void copyText(formatVideoBrief(video, notes), 'brief')}
                  icon={<FileText size={14} color={ink.accent} strokeWidth={1.8} />}
                />
                {watchUrl && (
                  <Action
                    title={copied === 'link' ? 'Copied' : 'Link'}
                    onPress={() => void copyText(watchUrl, 'link')}
                    icon={<Copy size={14} color={ink.secondary} strokeWidth={1.8} />}
                  />
                )}
                <Action
                  title="YouTube"
                  onPress={handleOpenExternal}
                  icon={<ArrowUpRight size={14} color={ink.secondary} strokeWidth={1.8} />}
                />
                {prevVideo && (
                  <Action
                    title="Prev"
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
      )}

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
          uris={thumbGallery}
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
  rootFullscreen: {
    backgroundColor: '#000000',
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: ink.line,
  },
  topLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minWidth: 0,
  },
  liveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: ink.accentSoft,
    borderWidth: 1,
    borderColor: ink.accentBorder,
  },
  liveText: {
    color: ink.accent,
    fontSize: 11,
    fontWeight: '700',
  },
  channelTop: {
    flex: 1,
    color: ink.secondary,
    fontSize: 13,
    fontWeight: '600',
  },
  topIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.line,
  },
  topIconBtnActive: {
    backgroundColor: ink.accentSoft,
    borderColor: ink.accentBorder,
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.lineStrong,
  },
  stageWrap: {
    width: '100%',
    backgroundColor: '#000000',
    borderBottomWidth: 1,
    borderBottomColor: ink.line,
    overflow: 'hidden',
  },
  stageWrapFullscreen: {
    flex: 1,
    borderBottomWidth: 0,
    backgroundColor: '#000000',
  },
  stage: {
    width: '100%',
    aspectRatio: 16 / 9,
    maxHeight: 340,
    backgroundColor: '#000000',
    alignSelf: 'center',
    position: 'relative',
    overflow: 'hidden',
  },
  stageFullscreen: {
    flex: 1,
    aspectRatio: undefined,
    maxHeight: undefined,
    backgroundColor: '#000000',
  },
  exitFsBtn: {
    position: 'absolute',
    top: 14,
    right: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(6, 9, 17, 0.78)',
    borderWidth: 1,
    borderColor: ink.lineStrong,
  },
  exitFsText: {
    color: ink.text,
    fontSize: 12,
    fontWeight: '700',
  },
  loadingOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(6, 9, 17, 0.4)',
  },
  scroll: {
    flex: 1,
  },
  content: {
    padding: 14,
    gap: 12,
    paddingBottom: 32,
  },
  deckCard: {
    backgroundColor: ink.panel,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: ink.line,
    padding: 11,
    gap: 9,
  },
  transportRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  transportBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 9,
    minWidth: 34,
    minHeight: 32,
    borderRadius: 10,
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.line,
  },
  transportBtnPrimary: {
    backgroundColor: ink.accent,
    borderColor: ink.accent,
    paddingHorizontal: 12,
  },
  transportBtnActive: {
    backgroundColor: ink.accentSoft,
    borderColor: ink.accentBorder,
  },
  transportText: {
    color: ink.text,
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  liveTimePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.line,
  },
  liveTimeText: {
    color: ink.accent,
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  optionsStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    paddingTop: 2,
  },
  deckDivider: {
    height: 1,
    backgroundColor: ink.line,
  },
  noteInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  nowChip: {
    paddingHorizontal: 10,
    minHeight: 36,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: ink.accentSoft,
    borderWidth: 1,
    borderColor: ink.accentBorder,
  },
  nowChipText: {
    color: ink.accent,
    fontSize: 12,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  noteInput: {
    flex: 1,
    minHeight: 36,
    paddingHorizontal: 11,
    borderRadius: 11,
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.line,
    color: ink.text,
    fontSize: 13,
  },
  addNoteBtn: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: ink.accent,
  },
  noteRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 9,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: ink.raised,
  },
  tsBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    backgroundColor: ink.accentSoft,
    borderWidth: 1,
    borderColor: ink.accentBorder,
  },
  tsBadgeText: {
    color: ink.accent,
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  noticeBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 9,
    borderRadius: 12,
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.lineStrong,
  },
  infoCard: {
    backgroundColor: ink.panel,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: ink.line,
    padding: 15,
    gap: 11,
  },
  title: {
    color: ink.text,
    fontSize: 17,
    fontWeight: '700',
    lineHeight: 23,
  },
  faText: {
    textAlign: 'right',
    writingDirection: 'rtl',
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
    fontSize: 13,
    fontWeight: '700',
  },
  durationText: {
    color: ink.secondary,
    fontSize: 12,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  statPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.line,
  },
  velocityTrending: {
    backgroundColor: ink.amberSoft,
    borderColor: 'rgba(246, 185, 75, 0.36)',
  },
  velocityNormal: {
    backgroundColor: ink.accentSoft,
    borderColor: ink.accentBorder,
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
    gap: 7,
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
    fontWeight: '600',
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
    gap: 9,
  },
  upNextRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    padding: 9,
    borderRadius: 15,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.line,
  },
  thumbWrap: {
    width: 112,
    height: 64,
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: ink.raised,
    position: 'relative',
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
    right: 4,
    bottom: 4,
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 5,
    backgroundColor: 'rgba(6, 9, 17, 0.85)',
    color: ink.text,
    fontSize: 10,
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
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 18,
  },
});
