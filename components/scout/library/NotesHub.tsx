import * as Clipboard from 'expo-clipboard';
import { PressableFeedback } from 'heroui-native';
import {
  BookOpen,
  Check,
  Clock,
  Copy,
  Edit3,
  Highlighter,
  Play,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react-native';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  FlatList,
  I18nManager,
  Platform,
  ScrollView,
  Text,
  TextInput,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { ArticleReaderModal } from '@/components/scout/ArticleReaderModal';
import {
  displayFaText,
  Empty,
  ErrorBanner,
  hasPersianScript,
  SearchBar,
  ui,
  useDeskUi,
} from '@/components/scout/DeskUI';
import type { Story } from '@/lib/scout/feed';
import { useNews, useSaved } from '@/lib/scout/news-store';
import {
  formatTimestamp,
  useResearch,
  type ItemAnnotation,
  type TimestampNote,
} from '@/lib/scout/research-store';
import { suppressTabSwipe } from '@/lib/scout/scheduler';
import { faFont } from '@/lib/scout/theme';
import { createThemedStyles, useScoutPalette, useThemeMode } from '@/lib/scout/use-theme';
import type { Video } from '@/lib/scout/youtube';

type NoteFilter = 'all' | 'notes' | 'quotes' | 'timestamps';

export interface UnifiedNoteItem {
  key: string;
  kind: 'story' | 'video';
  itemId: string;
  title: string;
  subtitle: string;
  story?: Story;
  video?: Video;
  annotation?: ItemAnnotation;
  timestamps: TimestampNote[];
  updatedAt: number;
}

function NoteGap() {
  return <View style={{ height: 12 }} />;
}

export function NotesHub({
  onPlayVideo,
  header,
  contentContainerStyle,
  listRef,
}: {
  onPlayVideo: (video: Video) => void;
  header?: ReactNode;
  contentContainerStyle?: StyleProp<ViewStyle>;
  listRef?: RefObject<FlatList<UnifiedNoteItem> | null>;
}) {
  const palette = useScoutPalette();
  const styles = getStyles(useThemeMode());
  const deskUi = useDeskUi();
  const annotations = useResearch((s) => s.annotations);
  const timestampNotes = useResearch((s) => s.timestampNotes);
  const savedVideos = useResearch((s) => s.savedVideos);
  const setAnnotation = useResearch((s) => s.setAnnotation);
  const toggleStoryQuote = useResearch((s) => s.toggleStoryQuote);
  const removeTimestampNote = useResearch((s) => s.removeTimestampNote);

  const savedStories = useSaved((s) => s.items);
  const spaceStories = useNews((s) => s.space.items);
  const ytStories = useNews((s) => s.youtube.items);

  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<NoteFilter>('all');
  const [editingKey, setEditingKey] = useState('');
  const [editDraft, setEditDraft] = useState('');
  const [copiedKey, setCopiedKey] = useState('');
  const [copyError, setCopyError] = useState('');
  const [readerStory, setReaderStory] = useState<Story | null>(null);

  const storyMap = useMemo(() => {
    const map = new Map<string, Story>();
    for (const s of spaceStories) map.set(s.id, s);
    for (const s of ytStories) map.set(s.id, s);
    for (const s of savedStories) map.set(s.id, s);
    return map;
  }, [savedStories, spaceStories, ytStories]);

  const videoMap = useMemo(() => {
    const map = new Map<string, Video>();
    for (const v of savedVideos) map.set(v.id, v);
    return map;
  }, [savedVideos]);

  const allItems = useMemo<UnifiedNoteItem[]>(() => {
    const map = new Map<string, UnifiedNoteItem>();

    for (const [key, ann] of Object.entries(annotations)) {
      const hasNote = Boolean(ann.note?.trim());
      const hasQuotes = Boolean(ann.quotes && ann.quotes.length > 0);
      if (!hasNote && !hasQuotes) continue;

      if (key.startsWith('story:')) {
        const storyId = key.slice(6);
        const story = storyMap.get(storyId);
        map.set(key, {
          key,
          kind: 'story',
          itemId: storyId,
          title: story?.title ?? 'Saved story note',
          subtitle: story ? story.source : 'Story',
          story,
          annotation: ann,
          timestamps: [],
          updatedAt: ann.updatedAt ?? 0,
        });
      } else if (key.startsWith('video:')) {
        const videoId = key.slice(6);
        const video = videoMap.get(videoId);
        map.set(key, {
          key,
          kind: 'video',
          itemId: videoId,
          title: video?.title ?? 'Video research note',
          subtitle: video ? video.channel : 'YouTube video',
          video,
          annotation: ann,
          timestamps: [],
          updatedAt: ann.updatedAt ?? 0,
        });
      }
    }

    for (const [videoId, tsList] of Object.entries(timestampNotes)) {
      if (!tsList || tsList.length === 0) continue;
      const key = `video:${videoId}`;
      const existing = map.get(key);
      let latestTs = 0;
      for (const t of tsList) {
        if ((t.createdAt || 0) > latestTs) latestTs = t.createdAt || 0;
      }
      if (existing) {
        existing.timestamps = tsList;
        existing.updatedAt = Math.max(existing.updatedAt, latestTs);
      } else {
        const video = videoMap.get(videoId);
        map.set(key, {
          key,
          kind: 'video',
          itemId: videoId,
          title: video?.title ?? 'Video timestamp notes',
          subtitle: video ? video.channel : 'YouTube video',
          video,
          annotation: annotations[key],
          timestamps: tsList,
          updatedAt: latestTs,
        });
      }
    }

    return Array.from(map.values()).sort((a, b) => b.updatedAt - a.updatedAt);
  }, [annotations, timestampNotes, storyMap, videoMap]);

  const counts = useMemo(() => {
    let notes = 0;
    let quotes = 0;
    let timestamps = 0;
    for (const item of allItems) {
      if (item.annotation?.note?.trim()) notes += 1;
      quotes += item.annotation?.quotes?.length ?? 0;
      timestamps += item.timestamps.length;
    }
    return { all: allItems.length, notes, quotes, timestamps };
  }, [allItems]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return allItems.filter((item) => {
      if (filter === 'notes' && !item.annotation?.note?.trim()) return false;
      if (filter === 'quotes' && !item.annotation?.quotes?.length) return false;
      if (filter === 'timestamps' && item.timestamps.length === 0) return false;
      if (!q) return true;
      const hay = [
        item.title,
        item.subtitle,
        item.annotation?.note ?? '',
        item.annotation?.tag ?? '',
        ...(item.annotation?.quotes ?? []),
        ...item.timestamps.map((t) => t.text),
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [allItems, filter, query]);

  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
    };
  }, []);

  const handleCopyItem = useCallback(async (item: UnifiedNoteItem) => {
    const parts = [
      item.title,
      item.subtitle,
      item.annotation?.note?.trim() ? `Note: ${item.annotation.note.trim()}` : '',
      ...(item.annotation?.quotes ?? []).map((q) => `> "${q}"`),
      ...item.timestamps.map((t) => `[${formatTimestamp(t.seconds)}] ${t.text}`),
    ].filter(Boolean);
    setCopyError('');
    try {
      await Clipboard.setStringAsync(parts.join('\n\n'));
      if (!mountedRef.current) return;
      setCopiedKey(item.key);
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setCopiedKey('');
      }, 1800);
    } catch {
      if (mountedRef.current) {
        setCopyError('Could not copy note to clipboard.');
      }
    }
  }, []);

  const handleSaveEdit = useCallback(
    (item: UnifiedNoteItem) => {
      setAnnotation(item.key, { note: editDraft.trim() });
      setEditingKey('');
    },
    [editDraft, setAnnotation],
  );

  const handleClearNote = useCallback(
    (item: UnifiedNoteItem) => {
      setAnnotation(item.key, { note: '' });
    },
    [setAnnotation],
  );

  const listHeader = (
    <View style={styles.wrap}>
      {header}
      {!!copyError && <ErrorBanner>{copyError}</ErrorBanner>}
      {allItems.length > 0 && (
        <View style={styles.controls}>
          <SearchBar
            value={query}
            onChange={setQuery}
            placeholder="Search notes, quotes & timestamps"
          />
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            onScrollBeginDrag={() => suppressTabSwipe(650)}
            onScrollEndDrag={() => suppressTabSwipe(400)}
            contentContainerStyle={styles.chipRow}
          >
            {(
              [
                { value: 'all', label: `All (${counts.all})` },
                { value: 'notes', label: `Notes (${counts.notes})` },
                { value: 'quotes', label: `Quotes (${counts.quotes})` },
                { value: 'timestamps', label: `Timestamps (${counts.timestamps})` },
              ] as const
            ).map((chip) => {
              const active = filter === chip.value;
              return (
                <PressableFeedback
                  key={chip.value}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  hitSlop={{ top: 5, bottom: 5 }}
                  onPress={() => {
                    setFilter(chip.value);
                  }}
                  style={[ui.chip, deskUi.chip, active && [ui.chipActive, deskUi.chipActive]]}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      ui.chipText,
                      deskUi.chipText,
                      active && [ui.chipTextActive, deskUi.chipTextActive],
                    ]}
                  >
                    {chip.label}
                  </Text>
                </PressableFeedback>
              );
            })}
          </ScrollView>
        </View>
      )}
    </View>
  );

  const renderNoteCard = useCallback(
    ({ item }: { item: UnifiedNoteItem }) => {
      const isEditing = editingKey === item.key;
      const isCopied = copiedKey === item.key;
      const quotes = item.annotation?.quotes ?? [];
      const noteText = item.annotation?.note?.trim() ?? '';
      const subtitleIsFa = hasPersianScript(item.subtitle);
      const titleIsFa = hasPersianScript(item.title);
      const draftIsFa = hasPersianScript(editDraft);

      return (
        <View style={styles.card}>
          <View style={styles.cardHeader}>
            <View style={styles.cardHeaderLeft}>
              <View style={styles.sourceRow}>
                <StickyNote size={12.5} color={palette.amber} strokeWidth={2} />
                <Text
                  numberOfLines={1}
                  style={[styles.sourceText, subtitleIsFa && styles.faRtlInline]}
                >
                  {subtitleIsFa ? displayFaText(item.subtitle) : item.subtitle}
                </Text>
                {!!item.annotation?.tag && (
                  <View style={styles.tagBadge}>
                    <Text numberOfLines={1} style={styles.tagText}>
                      {item.annotation.tag}
                    </Text>
                  </View>
                )}
              </View>
              <Text numberOfLines={2} style={[styles.cardTitle, titleIsFa && styles.faRtlText]}>
                {titleIsFa ? displayFaText(item.title) : item.title}
              </Text>
            </View>
          </View>

          {/* Note Content or Inline Editor */}
          {isEditing ? (
            <View style={styles.editBox}>
              <TextInput
                value={editDraft}
                onChangeText={setEditDraft}
                placeholder="Update your research note…"
                placeholderTextColor={palette.quiet}
                multiline
                style={[styles.editInput, draftIsFa && styles.faRtlInput]}
              />
              <View style={styles.editActions}>
                <PressableFeedback
                  accessibilityRole="button"
                  hitSlop={{ top: 6, bottom: 6 }}
                  onPress={() => setEditingKey('')}
                  style={styles.smallBtn}
                >
                  <X size={13} color={palette.secondary} strokeWidth={2} />
                  <Text style={styles.smallBtnText}>Cancel</Text>
                </PressableFeedback>
                <PressableFeedback
                  accessibilityRole="button"
                  hitSlop={{ top: 6, bottom: 6 }}
                  onPress={() => handleSaveEdit(item)}
                  style={[styles.smallBtn, styles.smallBtnPrimary]}
                >
                  <Check size={13} color={palette.accent} strokeWidth={2.2} />
                  <Text style={[styles.smallBtnText, { color: palette.accent }]}>Save</Text>
                </PressableFeedback>
              </View>
            </View>
          ) : noteText ? (
            <View style={styles.noteBubble}>
              <Text
                selectable
                style={[styles.noteBody, hasPersianScript(noteText) && styles.faRtlText]}
              >
                {hasPersianScript(noteText) ? displayFaText(noteText) : noteText}
              </Text>
            </View>
          ) : null}

          {/* Highlighted Quotes */}
          {quotes.length > 0 && (
            <View style={styles.quotesWrap}>
              {quotes.map((quote) => {
                const quoteFa = hasPersianScript(quote);
                return (
                  <View key={quote} style={styles.quoteRow}>
                    <Highlighter
                      size={12}
                      color={palette.accent}
                      strokeWidth={2}
                      style={{ marginTop: 3 }}
                    />
                    <Text selectable style={[styles.quoteText, quoteFa && styles.faRtlText]}>
                      “{quoteFa ? displayFaText(quote) : quote}”
                    </Text>
                    <PressableFeedback
                      accessibilityRole="button"
                      accessibilityLabel={`Remove quote from ${item.title}`}
                      onPress={() => {
                        toggleStoryQuote(item.itemId, quote);
                      }}
                      style={styles.iconMini}
                    >
                      <Trash2 size={14} color={palette.quiet} strokeWidth={1.9} />
                    </PressableFeedback>
                  </View>
                );
              })}
            </View>
          )}

          {/* Video Timestamp Notes */}
          {item.timestamps.length > 0 && (
            <View style={styles.quotesWrap}>
              {item.timestamps.map((ts) => {
                const tsFa = hasPersianScript(ts.text);
                return (
                  <View key={ts.id} style={styles.tsRow}>
                    <View style={styles.tsBadge}>
                      <Clock size={10.5} color={palette.accent} strokeWidth={2} />
                      <Text style={styles.tsBadgeText}>{formatTimestamp(ts.seconds)}</Text>
                    </View>
                    <Text selectable style={[styles.tsText, tsFa && styles.faRtlText]}>
                      {tsFa ? displayFaText(ts.text) : ts.text}
                    </Text>
                    <PressableFeedback
                      accessibilityRole="button"
                      accessibilityLabel={`Delete timestamp note at ${formatTimestamp(ts.seconds)}`}
                      onPress={() => {
                        removeTimestampNote(item.itemId, ts.id);
                      }}
                      style={styles.iconMini}
                    >
                      <Trash2 size={14} color={palette.quiet} strokeWidth={1.9} />
                    </PressableFeedback>
                  </View>
                );
              })}
            </View>
          )}

          {/* Card Footer Actions */}
          <View style={styles.cardFooter}>
            {item.story && (
              <PressableFeedback
                accessibilityRole="button"
                hitSlop={{ top: 6, bottom: 6 }}
                onPress={() => setReaderStory(item.story ?? null)}
                style={[styles.smallBtn, styles.smallBtnPrimary]}
              >
                <BookOpen size={12.5} color={palette.accent} strokeWidth={2} />
                <Text style={[styles.smallBtnText, { color: palette.accent }]}>Read</Text>
              </PressableFeedback>
            )}
            {item.video && (
              <PressableFeedback
                accessibilityRole="button"
                hitSlop={{ top: 6, bottom: 6 }}
                onPress={() => {
                  if (item.video) onPlayVideo(item.video);
                }}
                style={[styles.smallBtn, styles.smallBtnPrimary]}
              >
                <Play size={12.5} color={palette.accent} strokeWidth={2} />
                <Text style={[styles.smallBtnText, { color: palette.accent }]}>Watch</Text>
              </PressableFeedback>
            )}
            <PressableFeedback
              accessibilityRole="button"
              hitSlop={{ top: 6, bottom: 6 }}
              onPress={() => {
                setEditDraft(noteText);
                setEditingKey(item.key);
              }}
              style={styles.smallBtn}
            >
              <Edit3 size={12.5} color={palette.secondary} strokeWidth={1.9} />
              <Text style={styles.smallBtnText}>{noteText ? 'Edit' : 'Add note'}</Text>
            </PressableFeedback>
            <PressableFeedback
              accessibilityRole="button"
              hitSlop={{ top: 6, bottom: 6 }}
              onPress={() => void handleCopyItem(item)}
              style={styles.smallBtn}
            >
              {isCopied ? (
                <Check size={12.5} color={palette.live} strokeWidth={2.2} />
              ) : (
                <Copy size={12.5} color={palette.secondary} strokeWidth={1.9} />
              )}
              <Text style={[styles.smallBtnText, isCopied && { color: palette.live }]}>
                {isCopied ? 'Copied' : 'Copy'}
              </Text>
            </PressableFeedback>
            {noteText ? (
              <PressableFeedback
                accessibilityRole="button"
                accessibilityLabel={`Delete note for ${item.title}`}
                hitSlop={{ top: 6, bottom: 6 }}
                onPress={() => handleClearNote(item)}
                style={styles.smallBtn}
              >
                <Trash2 size={14} color={palette.danger} strokeWidth={1.9} />
              </PressableFeedback>
            ) : null}
          </View>
        </View>
      );
    },
    [
      copiedKey,
      editDraft,
      editingKey,
      handleClearNote,
      handleCopyItem,
      handleSaveEdit,
      onPlayVideo,
      palette.accent,
      palette.amber,
      palette.danger,
      palette.live,
      palette.quiet,
      palette.secondary,
      removeTimestampNote,
      styles,
      toggleStoryQuote,
    ],
  );

  return (
    <>
      <FlatList
        ref={listRef}
        data={filtered}
        keyExtractor={(item) => item.key}
        renderItem={renderNoteCard}
        ItemSeparatorComponent={NoteGap}
        ListHeaderComponent={listHeader}
        ListHeaderComponentStyle={styles.listHeader}
        contentContainerStyle={contentContainerStyle}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        initialNumToRender={12}
        maxToRenderPerBatch={10}
        windowSize={7}
        ListEmptyComponent={
          <Empty
            text={
              allItems.length === 0
                ? 'No notes or highlights yet. Add a note on any saved item or highlight a paragraph in the Article Reader.'
                : 'No notes match this filter.'
            }
            action={allItems.length > 0 ? 'Clear filters' : undefined}
            onPress={
              allItems.length > 0
                ? () => {
                    setQuery('');
                    setFilter('all');
                  }
                : undefined
            }
          />
        }
      />

      {readerStory && (
        <ArticleReaderModal visible story={readerStory} onClose={() => setReaderStory(null)} />
      )}
    </>
  );
}

const getStyles = createThemedStyles((p) => ({
  wrap: {
    gap: 12,
  },
  listHeader: {
    marginBottom: 12,
  },
  controls: {
    gap: 10,
  },
  chipRow: {
    flexDirection: 'row',
    gap: 7,
    paddingVertical: 1,
  },
  list: {
    gap: 12,
  },
  card: {
    borderRadius: 18,
    backgroundColor: p.panel,
    borderWidth: 1,
    borderColor: p.line,
    borderTopColor: p.specular,
    padding: 14,
    gap: 10,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  cardHeaderLeft: {
    flex: 1,
    gap: 4,
    minWidth: 0,
  },
  sourceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  sourceText: {
    color: p.amber,
    fontSize: 11.5,
    fontWeight: '700',
  },
  tagBadge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    backgroundColor: p.accentSoft,
    borderWidth: 1,
    borderColor: p.accentBorder,
  },
  tagText: {
    color: p.accent,
    fontSize: 10.5,
    fontWeight: '700',
  },
  cardTitle: {
    color: p.text,
    fontSize: 15,
    fontWeight: '700',
    lineHeight: 20,
  },
  noteBubble: {
    padding: 11,
    borderRadius: 12,
    backgroundColor: p.amberSoft,
    borderWidth: 1,
    borderColor: p.amberBorder,
  },
  noteBody: {
    color: p.text,
    fontSize: 13.5,
    lineHeight: 20,
  },
  quotesWrap: {
    gap: 7,
  },
  quoteRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    padding: 10,
    borderRadius: 12,
    backgroundColor: p.accentSoft,
    borderWidth: 1,
    borderColor: p.accentBorder,
  },
  quoteText: {
    flex: 1,
    color: p.secondary,
    fontSize: 12.8,
    lineHeight: 19,
  },
  tsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 9,
    borderRadius: 12,
    backgroundColor: p.raised,
    borderWidth: 1,
    borderColor: p.line,
  },
  tsBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: p.accentSoft,
  },
  tsBadgeText: {
    color: p.accent,
    fontSize: 11,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  tsText: {
    flex: 1,
    color: p.text,
    fontSize: 12.8,
    lineHeight: 18,
  },
  faRtlText: {
    writingDirection: 'rtl',
    textAlign: I18nManager.isRTL && Platform.OS === 'android' ? 'left' : 'right',
    fontFamily: faFont.regular,
    letterSpacing: 0,
  },
  faRtlInline: {
    writingDirection: 'rtl',
    fontFamily: faFont.regular,
    letterSpacing: 0,
  },
  faRtlInput: {
    writingDirection: 'rtl',
    textAlign: 'right',
    fontFamily: faFont.regular,
    letterSpacing: 0,
  },
  iconMini: {
    minWidth: 44,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    marginVertical: -10,
    marginEnd: -10,
  },
  editBox: {
    gap: 8,
  },
  editInput: {
    minHeight: 68,
    borderRadius: 12,
    backgroundColor: p.raised,
    borderWidth: 1,
    borderColor: p.lineStrong,
    paddingHorizontal: 11,
    paddingVertical: 9,
    color: p.text,
    fontSize: 13.5,
    lineHeight: 20,
    textAlignVertical: 'top',
  },
  editActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 8,
  },
  cardFooter: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 7,
    paddingTop: 4,
    borderTopWidth: 1,
    borderTopColor: p.line,
  },
  smallBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: p.surfaceSoft,
    borderWidth: 1,
    borderColor: p.line,
  },
  smallBtnPrimary: {
    backgroundColor: p.accentSoft,
    borderColor: p.accentBorder,
  },
  smallBtnText: {
    color: p.secondary,
    fontSize: 12,
    fontWeight: '600',
  },
}));
