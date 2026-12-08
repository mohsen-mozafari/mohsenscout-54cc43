import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { useFocusEffect, useRouter } from 'expo-router';
import {
  Bookmark,
  Check,
  Copy,
  Database,
  Download,
  ExternalLink,
  KeyRound,
  Languages,
  Upload,
} from 'lucide-react-native';
import * as Clipboard from 'expo-clipboard';
import { Input, Label, Skeleton, TextField } from 'heroui-native';
import {
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import Constants from 'expo-constants';
import { Image } from 'expo-image';
import { AnnotationEditor } from '@/components/scout/AnnotationEditor';
import {
  Action,
  Choices,
  DeskHeader,
  Empty,
  ErrorText,
  openLink,
  prettyDate,
  SearchBar,
  ui,
} from '@/components/scout/DeskUI';
import { NewsCard } from '@/components/scout/NewsCard';
import { VideoCard } from '@/components/scout/VideoCard';
import { VideoPlayerModal } from '@/components/scout/VideoPlayerModal';
import { type Story } from '@/lib/scout/feed';
import { useNews, useSaved } from '@/lib/scout/news-store';
import { getKey, useConnection, webSession } from '@/lib/scout/connection';
import {
  formatVideoBrief,
  PRODUCTION_TAGS,
  useResearch,
  type ProductionTag,
} from '@/lib/scout/research-store';
import {
  clearTranslationCache,
  nativeOfflineAvailable,
  useModel,
  type TranslationMode,
} from '@/lib/scout/translation';
import { apiProblem, clearVideoCache, invalidKey, testKey, type Video } from '@/lib/scout/youtube';
import { ink } from '@/lib/scout/theme';

type LibraryEntry =
  | { kind: 'story'; key: string; story: Story }
  | { kind: 'video'; key: string; video: Video };

type FilterTab = 'all' | 'stories' | 'videos';

const translationModes: { label: string; value: TranslationMode }[] = [
  { label: 'Auto (Offline + Online)', value: 'auto' },
  { label: 'Online', value: 'online' },
  ...(nativeOfflineAvailable ? [{ label: 'Offline only', value: 'offline' as const }] : []),
];

function Panel({
  heading,
  icon,
  badge,
  tone = 'accent',
  children,
}: {
  heading: string;
  icon: ReactNode;
  badge?: string;
  tone?: 'accent' | 'live' | 'amber' | 'neutral';
  children: ReactNode;
}) {
  const pillStyle =
    tone === 'live'
      ? styles.statusPillLive
      : tone === 'amber'
        ? styles.statusPillAmber
        : tone === 'neutral'
          ? styles.statusPillNeutral
          : styles.statusPill;
  const textStyle =
    tone === 'live'
      ? styles.statusTextLive
      : tone === 'amber'
        ? styles.statusTextAmber
        : tone === 'neutral'
          ? styles.statusTextNeutral
          : styles.statusText;

  return (
    <View style={ui.panel}>
      <View style={styles.panelHeader}>
        <View style={styles.heading}>
          {icon}
          <Text accessibilityRole="header" style={[ui.heading, { flex: 1 }]}>
            {heading}
          </Text>
        </View>
        {!!badge && (
          <View style={pillStyle}>
            <Text accessibilityLiveRegion="polite" numberOfLines={1} style={textStyle}>
              {badge}
            </Text>
          </View>
        )}
      </View>
      {children}
    </View>
  );
}

export default function Library() {
  const router = useRouter();
  const { items, ready, error: savedError, load, merge } = useSaved();
  const { status, mode, problem, check, download, setMode } = useModel();
  const { configured, status: connection, initialize, mark, remove, replace } = useConnection();
  const spaceAt = useNews((s) => s.space.updated);
  const youtubeAt = useNews((s) => s.youtube.updated);
  const clearFeed = useNews((s) => s.clear);

  const loadResearch = useResearch((s) => s.load);
  const savedVideos = useResearch((s) => s.savedVideos);
  const annotations = useResearch((s) => s.annotations);
  const toggleSavedVideo = useResearch((s) => s.toggleSavedVideo);
  const exportBackup = useResearch((s) => s.exportBackup);
  const importBackup = useResearch((s) => s.importBackup);

  const [libQuery, setLibQuery] = useState('');
  const [libTab, setLibTab] = useState<FilterTab>('all');
  const [tagFilter, setTagFilter] = useState<'' | ProductionTag>('');
  const [playingVideo, setPlayingVideo] = useState<Video | null>(null);
  const [copiedVideoId, setCopiedVideoId] = useState('');

  const [key, setKey] = useState('');
  const [keyBusy, setKeyBusy] = useState('');
  const [keyError, setKeyError] = useState('');
  const [cacheState, setCacheState] = useState('');
  const [cacheBusy, setCacheBusy] = useState(false);
  const [resourcesError, setResourcesError] = useState('');

  const [showImport, setShowImport] = useState(false);
  const [importDraft, setImportDraft] = useState('');
  const [backupMessage, setBackupMessage] = useState('');
  const [backupError, setBackupError] = useState('');

  useFocusEffect(
    useCallback(() => {
      void load();
      void loadResearch();
      void check();
      void initialize().catch(() => {
        setKeyError('Could not read the saved key.');
      });
    }, [load, loadResearch, check, initialize]),
  );

  const entries = useMemo<LibraryEntry[]>(() => {
    const q = libQuery.trim().toLowerCase();
    const result: LibraryEntry[] = [];

    if (libTab === 'all' || libTab === 'stories') {
      for (const story of items) {
        const ann = annotations[`story:${story.id}`];
        if (tagFilter && ann?.tag !== tagFilter) continue;
        if (q) {
          const hay =
            `${story.title} ${story.summary} ${story.source} ${ann?.note ?? ''} ${ann?.tag ?? ''}`.toLowerCase();
          if (!hay.includes(q)) continue;
        }
        result.push({ kind: 'story', key: `story:${story.id}`, story });
      }
    }

    if (libTab === 'all' || libTab === 'videos') {
      for (const video of savedVideos) {
        const ann = annotations[`video:${video.id}`];
        if (tagFilter && ann?.tag !== tagFilter) continue;
        if (q) {
          const hay =
            `${video.title} ${video.channel} ${ann?.note ?? ''} ${ann?.tag ?? ''}`.toLowerCase();
          if (!hay.includes(q)) continue;
        }
        result.push({ kind: 'video', key: `video:${video.id}`, video });
      }
    }

    return result;
  }, [items, savedVideos, annotations, libTab, tagFilter, libQuery]);

  const doDownload = (repair = false) => {
    void download(repair).catch(() => undefined);
  };

  const handleExportBackup = async () => {
    setBackupError('');
    setBackupMessage('');
    try {
      const json = exportBackup(items);
      await Clipboard.setStringAsync(json);
      if (Platform.OS !== 'web') {
        await Share.share({ message: json, title: 'MOHSEN SCOUT Backup' }).catch(() => undefined);
      }
      setBackupMessage('Backup JSON copied to clipboard.');
    } catch {
      setBackupError('Could not export backup.');
    }
  };

  const handleImportBackup = async () => {
    setBackupError('');
    setBackupMessage('');
    if (!importDraft.trim()) {
      setBackupError('Paste a backup JSON first.');
      return;
    }
    try {
      const restoredStories = await importBackup(importDraft.trim());
      if (restoredStories.length) await merge(restoredStories);
      setImportDraft('');
      setShowImport(false);
      setBackupMessage('Backup imported and merged.');
    } catch {
      setBackupError('Invalid backup JSON. Check the pasted text and try again.');
    }
  };

  const keyAction = async (action: 'save' | 'test' | 'remove') => {
    if (keyBusy) return;
    setKeyBusy(action);
    setKeyError('');
    try {
      if (action === 'save') {
        if (!key.trim() || /\s/.test(key.trim())) {
          setKeyError('Enter a valid API key without spaces.');
          return;
        }
        await replace(key.trim());
        setKey('');
      } else if (action === 'remove') {
        await remove();
        setKey('');
      } else {
        const current = await getKey();
        if (!current) {
          setKeyError('Save a key first.');
          return;
        }
        try {
          await testKey(current);
          mark('Connected');
        } catch (e) {
          if (invalidKey(e)) mark('Invalid');
          setKeyError(apiProblem(e));
        }
      }
    } catch {
      setKeyError('Could not access the saved API key. Try again.');
    } finally {
      setKeyBusy('');
    }
  };

  const clearCache = async () => {
    if (cacheBusy) return;
    setCacheBusy(true);
    setCacheState('');
    try {
      await load();
      if (!useSaved.getState().ready) throw new Error();
      await clearFeed();
      await clearTranslationCache(useSaved.getState().items);
      clearVideoCache();
      if (Platform.OS !== 'web') {
        await Image.clearDiskCache();
        await Image.clearMemoryCache();
      }
      setCacheState('Cache cleared.');
    } catch {
      setCacheState('Could not clear all cached data. Try again.');
    } finally {
      setCacheBusy(false);
    }
  };

  const hasSavedAnything = items.length > 0 || savedVideos.length > 0;
  const isFiltered = Boolean(libQuery.trim() || libTab !== 'all' || tagFilter);

  const translationBadge =
    mode === 'online'
      ? 'Online'
      : status === 'Ready'
        ? 'Offline Ready'
        : mode === 'auto'
          ? 'Auto (Online)'
          : status;

  return (
    <SafeAreaView className="px-safe" edges={['top', 'left', 'right']} style={ui.root}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <FlatList
          data={entries}
          keyExtractor={(entry) => entry.key}
          renderItem={({ item }) => (
            <Animated.View entering={FadeIn} exiting={FadeOut}>
              {item.kind === 'story' ? (
                <NewsCard story={item.story} library />
              ) : (
                <View style={styles.videoWrap}>
                  <VideoCard
                    video={item.video}
                    onPlay={setPlayingVideo}
                    saved
                    onToggleSave={toggleSavedVideo}
                  />
                  <View style={styles.videoMetaBox}>
                    <View style={ui.wrap}>
                      <Action
                        title={copiedVideoId === item.video.id ? 'Copied brief' : 'Copy Brief'}
                        onPress={() => {
                          void Clipboard.setStringAsync(formatVideoBrief(item.video)).then(() => {
                            setCopiedVideoId(item.video.id);
                            setTimeout(() => setCopiedVideoId(''), 2000);
                          });
                        }}
                        icon={
                          copiedVideoId === item.video.id ? (
                            <Check size={14} color={ink.live} strokeWidth={1.9} />
                          ) : (
                            <Copy size={14} color={ink.secondary} strokeWidth={1.8} />
                          )
                        }
                      />
                    </View>
                    <AnnotationEditor itemKey={item.key} />
                  </View>
                </View>
              )}
            </Animated.View>
          )}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={ui.frame}
          ItemSeparatorComponent={() => <View style={{ height: 14 }} />}
          ListHeaderComponent={
            <>
              <DeskHeader
                title="Library"
                right={
                  <View style={styles.summaryPill}>
                    <Text numberOfLines={1} style={styles.summaryPillText}>
                      {items.length + savedVideos.length} saved
                    </Text>
                  </View>
                }
              />
              <View style={styles.sectionTitle}>
                <Bookmark color={ink.accent} size={18} strokeWidth={1.85} />
                <Text style={ui.heading}>
                  Research Workbench ({items.length + savedVideos.length})
                </Text>
              </View>
              {hasSavedAnything && (
                <View style={styles.libraryFilters}>
                  <SearchBar
                    value={libQuery}
                    onChange={setLibQuery}
                    placeholder="Search saved stories, videos & notes"
                  />
                  <Choices
                    scrollable
                    choices={[
                      { label: `All (${items.length + savedVideos.length})`, value: 'all' },
                      { label: `Stories (${items.length})`, value: 'stories' },
                      { label: `Videos (${savedVideos.length})`, value: 'videos' },
                    ]}
                    value={libTab}
                    onChange={setLibTab}
                  />
                  <View style={{ marginTop: 8 }}>
                    <Choices<'' | ProductionTag>
                      scrollable
                      choices={[
                        { label: 'All tags', value: '' },
                        ...PRODUCTION_TAGS.map((tag) => ({
                          label: tag,
                          value: tag,
                        })),
                      ]}
                      value={tagFilter}
                      onChange={setTagFilter}
                    />
                  </View>
                </View>
              )}
            </>
          }
          ListEmptyComponent={
            savedError ? (
              <Empty
                text="Could not open saved stories."
                action="Retry"
                onPress={() => void load()}
                error
              />
            ) : !ready ? (
              <Skeleton className="h-28 w-full rounded-3xl" />
            ) : isFiltered ? (
              <Empty
                text="No saved items match your filter."
                action="Reset filters"
                onPress={() => {
                  setLibQuery('');
                  setLibTab('all');
                  setTagFilter('');
                }}
              />
            ) : (
              <Empty
                text="Stories and YouTube videos you save will appear here."
                action="Browse Space News"
                onPress={() => router.navigate('/')}
              />
            )
          }
          ListFooterComponent={
            <View style={styles.sections}>
              <Panel
                heading="Persian Translation"
                badge={translationBadge}
                tone={status === 'Ready' ? 'live' : status === 'Error' ? 'amber' : 'accent'}
                icon={<Languages color={ink.accent} size={18} strokeWidth={1.8} />}
              >
                <Choices
                  label="Translation Engine"
                  choices={translationModes}
                  value={mode}
                  onChange={(nextMode) => void setMode(nextMode)}
                />
                <Text style={ui.small}>
                  {mode === 'auto'
                    ? 'Uses the on-device offline pack when installed, and automatically falls back to online neural translation with local offline caching.'
                    : mode === 'online'
                      ? 'Translates via online neural translation and saves results locally for offline reading.'
                      : 'Uses only the on-device Android ML Kit Persian language pack.'}
                </Text>

                {nativeOfflineAvailable && (
                  <>
                    {status === 'Error' ? (
                      <ErrorText>{problem}</ErrorText>
                    ) : status !== 'Ready' ? (
                      <Text style={ui.small}>
                        Offline pack status: {status}. Optional (~35 MB download via Google ML Kit).
                      </Text>
                    ) : (
                      <Text style={ui.small}>On-device offline Persian pack is installed.</Text>
                    )}
                    <View style={ui.wrap}>
                      {status !== 'Ready' && (
                        <Action
                          title={
                            status === 'Error' ? 'Retry offline pack' : 'Download Offline Pack'
                          }
                          busy={status === 'Downloading'}
                          disabled={status === 'Checking'}
                          onPress={() => doDownload()}
                          primary={mode === 'offline'}
                        />
                      )}
                      <Action
                        title="Check pack"
                        onPress={() => void check()}
                        disabled={status === 'Downloading' || status === 'Checking'}
                      />
                      {(status === 'Ready' || status === 'Error') && (
                        <Action title="Reinstall pack" onPress={() => doDownload(true)} />
                      )}
                    </View>
                  </>
                )}
              </Panel>

              <Panel
                heading="Backup & Transfer"
                icon={<Download color={ink.accent} size={18} strokeWidth={1.8} />}
              >
                <Text style={ui.small}>
                  Export or import your saved stories, saved videos, tags, notes, watchlist, and
                  custom sources as JSON.
                </Text>
                {!!backupMessage && <Text style={styles.successText}>{backupMessage}</Text>}
                {!!backupError && <ErrorText>{backupError}</ErrorText>}
                <View style={ui.wrap}>
                  <Action
                    title="Export JSON"
                    primary
                    onPress={() => void handleExportBackup()}
                    icon={<Upload size={14} color={ink.black} strokeWidth={1.9} />}
                  />
                  <Action
                    title={showImport ? 'Hide import' : 'Import JSON'}
                    onPress={() => setShowImport((v) => !v)}
                    icon={<Download size={14} color={ink.secondary} strokeWidth={1.8} />}
                  />
                </View>
                {showImport && (
                  <View style={styles.importBox}>
                    <TextInput
                      value={importDraft}
                      onChangeText={setImportDraft}
                      placeholder="Paste exported backup JSON here..."
                      placeholderTextColor={ink.quiet}
                      multiline
                      style={styles.importInput}
                    />
                    <View style={ui.wrap}>
                      <Action
                        title="Merge Backup"
                        primary
                        onPress={() => void handleImportBackup()}
                      />
                    </View>
                  </View>
                )}
              </Panel>

              <Panel
                heading="API Connections"
                badge={connection}
                tone={
                  connection === 'Connected'
                    ? 'live'
                    : connection === 'Invalid'
                      ? 'amber'
                      : 'neutral'
                }
                icon={<KeyRound color={ink.accent} size={18} strokeWidth={1.8} />}
              >
                <TextField>
                  <Label>
                    <Text style={ui.label}>YouTube Data API Key</Text>
                  </Label>
                  <Input
                    style={styles.keyInput}
                    value={key}
                    placeholder={configured ? 'Enter a replacement key' : 'Enter your API key'}
                    placeholderTextColor={ink.quiet}
                    onChangeText={setKey}
                    secureTextEntry
                    autoCorrect={false}
                    autoCapitalize="none"
                  />
                </TextField>
                {webSession && (
                  <Text style={ui.small}>
                    The browser keeps your key only until you close or reload the app.
                  </Text>
                )}
                {!!keyError && <ErrorText>{keyError}</ErrorText>}
                <View style={ui.wrap}>
                  <Action
                    title={configured ? 'Replace key' : 'Save key'}
                    primary
                    onPress={() => void keyAction('save')}
                    busy={keyBusy === 'save'}
                    disabled={!key.trim() || !!keyBusy}
                  />
                  <Action
                    title="Test connection"
                    onPress={() => void keyAction('test')}
                    busy={keyBusy === 'test'}
                    disabled={!configured || !!keyBusy}
                  />
                  {configured && (
                    <Action
                      title="Remove key"
                      onPress={() => void keyAction('remove')}
                      busy={keyBusy === 'remove'}
                      disabled={!!keyBusy}
                    />
                  )}
                </View>
              </Panel>

              <Panel
                heading="App settings"
                icon={<Database color={ink.accent} size={18} strokeWidth={1.8} />}
              >
                <Text style={ui.text}>Version {Constants.expoConfig?.version ?? '1.0.1'}</Text>
                <Text style={ui.small}>
                  Space News: {spaceAt ? prettyDate(spaceAt) : 'Not synced'}
                  {'\n'}YouTube News: {youtubeAt ? prettyDate(youtubeAt) : 'Not synced'}
                </Text>
                {!!cacheState && (
                  <Text style={cacheState === 'Cache cleared.' ? ui.small : ui.error}>
                    {cacheState}
                  </Text>
                )}
                {!!resourcesError && <ErrorText>{resourcesError}</ErrorText>}
                <View style={ui.wrap}>
                  <Action title="Clear cache" onPress={() => void clearCache()} busy={cacheBusy} />
                  <Action
                    title="Creator resources"
                    icon={<ExternalLink size={14} color={ink.secondary} strokeWidth={1.8} />}
                    onPress={() => {
                      setResourcesError('');
                      void openLink('https://support.google.com/youtube/').catch(() => {
                        setResourcesError('Could not open creator resources.');
                      });
                    }}
                  />
                </View>
              </Panel>
            </View>
          }
        />
      </KeyboardAvoidingView>

      <VideoPlayerModal
        video={playingVideo}
        queue={savedVideos}
        onSelect={setPlayingVideo}
        onClose={() => setPlayingVideo(null)}
        saved={playingVideo ? savedVideos.some((v) => v.id === playingVideo.id) : false}
        onToggleSave={toggleSavedVideo}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  sectionTitle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
  },
  libraryFilters: {
    marginBottom: 16,
  },
  videoWrap: {
    gap: 8,
  },
  videoMetaBox: {
    backgroundColor: ink.panel,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: ink.line,
    padding: 12,
    gap: 6,
  },
  sections: { gap: 16, marginTop: 24 },
  panelHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
  statusPill: {
    backgroundColor: ink.accentSoft,
    borderWidth: 1,
    borderColor: ink.accentBorder,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  statusPillLive: {
    backgroundColor: ink.liveSoft,
    borderWidth: 1,
    borderColor: ink.liveBorder,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  statusPillAmber: {
    backgroundColor: ink.amberSoft,
    borderWidth: 1,
    borderColor: ink.amberBorder,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  statusPillNeutral: {
    backgroundColor: ink.surfaceSoft,
    borderWidth: 1,
    borderColor: ink.lineStrong,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  statusText: { color: ink.accent, fontSize: 11, fontWeight: '700' },
  statusTextLive: { color: ink.live, fontSize: 11, fontWeight: '700' },
  statusTextAmber: { color: ink.amber, fontSize: 11, fontWeight: '700' },
  statusTextNeutral: { color: ink.secondary, fontSize: 11, fontWeight: '700' },
  summaryPill: {
    height: 30,
    paddingHorizontal: 11,
    borderRadius: 999,
    backgroundColor: ink.panel,
    borderWidth: 1,
    borderColor: ink.lineStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  summaryPillText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: ink.secondary,
  },
  keyInput: {
    minHeight: 44,
    backgroundColor: ink.raised,
    borderColor: ink.lineStrong,
    borderWidth: 1,
    borderRadius: 14,
    paddingHorizontal: 14,
    color: ink.text,
  },
  successText: {
    color: ink.live,
    fontSize: 12,
    fontWeight: '600',
  },
  importBox: {
    gap: 8,
    marginTop: 4,
  },
  importInput: {
    minHeight: 90,
    backgroundColor: ink.raised,
    borderColor: ink.lineStrong,
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    color: ink.text,
    fontSize: 12,
    textAlignVertical: 'top',
  },
});
