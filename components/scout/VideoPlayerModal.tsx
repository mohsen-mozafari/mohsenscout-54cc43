import { useState } from 'react';
import * as Clipboard from 'expo-clipboard';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { Button, PressableFeedback, Spinner } from 'heroui-native';
import {
  ArrowUpRight,
  Bookmark,
  ChevronDown,
  ChevronUp,
  Copy,
  FileText,
  Globe,
  Play,
  RefreshCw,
  ShieldCheck,
  SkipBack,
  SkipForward,
  X,
} from 'lucide-react-native';
import { Linking, Modal, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ink } from '@/lib/scout/theme';
import { type Video } from '@/lib/scout/youtube';
import { launchYouTube, youtubeWatchUrl } from '@/lib/scout/youtube-links';
import { Action, ErrorText, prettyDate, ui } from './DeskUI';
import { YouTubeAuthModal } from './YouTubeAuthModal';
import { type PlayerMode, YouTubeEmbed } from './YouTubeEmbed';

type VideoPlayerModalProps = {
  video: Video | null;
  queue: Video[];
  onClose: () => void;
  onSelect: (video: Video) => void;
  saved?: boolean;
  onToggleSave?: (video: Video) => void;
};

export function formatVideoBrief(video: Video): string {
  const watchUrl = youtubeWatchUrl(video.id);
  const statsLine = video.stats
    .map(({ count, label }) => `${count} ${label}`)
    .join(' · ');
  const parts = [
    video.title,
    `Channel: ${video.channel}${video.duration ? ` · ${video.duration}` : ''}`,
    video.date ? `Date: ${prettyDate(Date.parse(video.date))}` : '',
    statsLine ? `Stats: ${statsLine}` : '',
    video.description ? `\n${video.description.slice(0, 420)}` : '',
    `\nLink: ${watchUrl}`,
  ];
  return parts.filter(Boolean).join('\n');
}

export function VideoPlayerModal({
  video,
  queue,
  onClose,
  onSelect,
  saved,
  onToggleSave,
}: VideoPlayerModalProps) {
  if (!video) return null;

  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle={Platform.OS === 'ios' ? 'pageSheet' : 'fullScreen'}
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <VideoPlayerBody
        key={video.id}
        video={video}
        queue={queue}
        onClose={onClose}
        onSelect={onSelect}
        saved={saved}
        onToggleSave={onToggleSave}
      />
    </Modal>
  );
}

function VideoPlayerBody({
  video,
  queue,
  onClose,
  onSelect,
  saved,
  onToggleSave,
}: {
  video: Video;
  queue: Video[];
  onClose: () => void;
  onSelect: (video: Video) => void;
  saved?: boolean;
  onToggleSave?: (video: Video) => void;
}) {
  const [mode, setMode] = useState<PlayerMode>('embed');
  const [reloadKey, setReloadKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [playerError, setPlayerError] = useState('');
  const [signInPrompt, setSignInPrompt] = useState(false);
  const [embedRestricted, setEmbedRestricted] = useState(false);
  const [authVisible, setAuthVisible] = useState(false);
  const [expandedDesc, setExpandedDesc] = useState(false);
  const [linkError, setLinkError] = useState('');
  const [copied, setCopied] = useState<'link' | 'brief' | ''>('');
  const watchUrl = youtubeWatchUrl(video.id);

  const currentIndex = queue.findIndex((item) => item.id === video.id);
  const prevVideo = currentIndex > 0 ? queue[currentIndex - 1] : undefined;
  const nextVideo =
    currentIndex >= 0 && currentIndex < queue.length - 1 ? queue[currentIndex + 1] : undefined;
  const upNext = queue.filter((item) => item.id !== video.id).slice(0, 15);

  const switchMode = (nextMode: PlayerMode) => {
    void Haptics.selectionAsync();
    setMode(nextMode);
    setLoading(true);
    setPlayerError('');
    setEmbedRestricted(false);
    setReloadKey((k) => k + 1);
  };

  const reloadPlayer = () => {
    setLoading(true);
    setPlayerError('');
    setSignInPrompt(false);
    setEmbedRestricted(false);
    setReloadKey((k) => k + 1);
  };

  const handleOpenExternal = () => {
    setLinkError('');
    void launchYouTube(video.id, (url) => Linking.openURL(url), Platform.OS === 'android').catch(
      (error: Error) => setLinkError(error.message),
    );
  };

  const copyText = async (text: string, kind: 'link' | 'brief') => {
    setLinkError('');
    try {
      if (!(await Clipboard.setStringAsync(text))) throw new Error();
      setCopied(kind);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch {
      setLinkError('Could not copy to clipboard.');
    }
  };

  return (
    <SafeAreaView edges={['top', 'bottom', 'left', 'right']} style={styles.root}>
      <View style={styles.topBar}>
        <View style={styles.topLeft}>
          <View style={styles.liveBadge}>
            <Play size={11} color={ink.accent} fill={ink.accent} strokeWidth={1.8} />
            <Text numberOfLines={1} style={styles.liveText}>
              In-App Player
            </Text>
          </View>
          {!!video.channel && (
            <Text numberOfLines={1} style={styles.channelTop}>
              {video.channel}
            </Text>
          )}
        </View>
        <Button
          isIconOnly
          variant="secondary"
          size="sm"
          accessibilityLabel="Close player"
          onPress={onClose}
          style={styles.closeBtn}
        >
          <X size={18} color={ink.text} strokeWidth={2} />
        </Button>
      </View>

      <View style={styles.stageWrap}>
        <View style={styles.stage}>
          <YouTubeEmbed
            videoId={video.id}
            mode={mode}
            reloadKey={reloadKey}
            onLoaded={() => setLoading(false)}
            onError={(msg) => {
              setLoading(false);
              setPlayerError(msg);
            }}
            onSignInRequired={() => setSignInPrompt(true)}
            onEmbedRestricted={() => setEmbedRestricted(true)}
          />
          {loading && (
            <View pointerEvents="none" style={styles.loadingOverlay}>
              <Spinner size="md" color={ink.accent} />
            </View>
          )}
        </View>
      </View>

      <View style={styles.playerControls}>
        <View style={ui.wrap}>
          <Action
            title="Embed"
            primary={mode === 'embed'}
            onPress={() => switchMode('embed')}
          />
          <Action
            title="YouTube Web"
            primary={mode === 'web'}
            icon={
              <Globe
                size={13}
                color={mode === 'web' ? ink.black : ink.secondary}
                strokeWidth={1.85}
              />
            }
            onPress={() => switchMode('web')}
          />
          <Action
            title="Sign in"
            icon={<ShieldCheck size={14} color={ink.accent} strokeWidth={1.85} />}
            onPress={() => setAuthVisible(true)}
          />
          <Action
            title="Reload"
            icon={<RefreshCw size={13} color={ink.secondary} strokeWidth={1.85} />}
            onPress={reloadPlayer}
          />
        </View>

        {signInPrompt && (
          <View style={styles.noticeBox}>
            <Text style={[ui.small, { color: ink.text, flex: 1 }]}>
              YouTube asked to sign in to verify playback. Sign in once inside the app and the
              player will reload automatically.
            </Text>
            <Action
              title="Sign in now"
              primary
              onPress={() => setAuthVisible(true)}
            />
          </View>
        )}

        {embedRestricted && mode === 'embed' && (
          <View style={styles.noticeBox}>
            <Text style={[ui.small, { color: ink.text, flex: 1 }]}>
              The video owner disabled embed playback. Switch to YouTube Web to watch inside the
              app.
            </Text>
            <Action
              title="Watch in Web mode"
              primary
              onPress={() => switchMode('web')}
            />
          </View>
        )}

        {!!playerError && <ErrorText>{playerError}</ErrorText>}
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.infoCard}>
          <Text style={styles.title}>{video.title}</Text>
          <View style={styles.metaRow}>
            <Text style={styles.channel}>{video.channel}</Text>
            <Text style={ui.small}>·</Text>
            <Text style={ui.small}>{prettyDate(video.date ? Date.parse(video.date) : null)}</Text>
            {!!video.duration && (
              <>
                <Text style={ui.small}>·</Text>
                <Text style={styles.durationText}>{video.duration}</Text>
              </>
            )}
          </View>

          {video.stats.length > 0 && (
            <View style={ui.wrap}>
              {video.stats.map(({ count, label }) => (
                <View key={label} style={styles.statPill}>
                  <Text numberOfLines={1} style={styles.statText}>
                    {count.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}{' '}
                    {count === '1' ? label.slice(0, -1) : label}
                  </Text>
                </View>
              ))}
            </View>
          )}

          <View style={styles.actionsRow}>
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
              title={copied === 'brief' ? 'Brief copied' : 'Copy Brief'}
              onPress={() => void copyText(formatVideoBrief(video), 'brief')}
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
          </View>
          {!!linkError && <ErrorText>{linkError}</ErrorText>}

          {!!video.description && (
            <View style={styles.descBox}>
              <Text numberOfLines={expandedDesc ? undefined : 4} style={ui.text}>
                {video.description}
              </Text>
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
                      <Image source={{ uri: item.image }} contentFit="cover" style={styles.thumb} />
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
    paddingVertical: 10,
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
    paddingBottom: 32,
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
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.line,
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
    fontSize: 16,
    fontWeight: '700',
    paddingHorizontal: 2,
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
    width: 112,
    height: 64,
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: ink.raised,
    position: 'relative',
  },
  thumb: {
    width: 112,
    height: 64,
  },
  thumbFallback: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbDuration: {
    position: 'absolute',
    right: 5,
    bottom: 5,
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 5,
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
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
