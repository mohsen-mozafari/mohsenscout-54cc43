import { PressableFeedback } from 'heroui-native';
import { Check, StickyNote, Tag } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { I18nManager, Platform, StyleSheet, Text, TextInput, View } from 'react-native';
import { PRODUCTION_TAGS, useResearch, type ProductionTag } from '@/lib/scout/research-store';
import { faFont, type ScoutPalette } from '@/lib/scout/theme';
import { createThemedStyles, useScoutPalette, useThemeMode } from '@/lib/scout/use-theme';
import { displayFaText, hasPersianScript, ui, useDeskUi } from './DeskUI';

export function AnnotationEditor({ itemKey }: { itemKey: string }) {
  return <AnnotationEditorInner key={itemKey} itemKey={itemKey} />;
}

function AnnotationEditorInner({ itemKey }: { itemKey: string }) {
  const themeMode = useThemeMode();
  const palette = useScoutPalette();
  const deskUi = useDeskUi();
  const styles = getStyles(themeMode);
  const annotation = useResearch((s) => s.annotations[itemKey]);
  const setAnnotation = useResearch((s) => s.setAnnotation);
  const [editingNote, setEditingNote] = useState(false);
  const [draft, setDraft] = useState(() => annotation?.note ?? '');
  const [justSaved, setJustSaved] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const committingRef = useRef(false);
  const editingNoteRef = useRef(editingNote);
  const draftRef = useRef(draft);
  const savedNoteRef = useRef(annotation?.note ?? '');
  const itemKeyRef = useRef(itemKey);
  const setAnnotationRef = useRef(setAnnotation);

  useEffect(() => {
    editingNoteRef.current = editingNote;
  }, [editingNote]);
  useEffect(() => {
    draftRef.current = draft;
  }, [draft]);
  useEffect(() => {
    savedNoteRef.current = annotation?.note ?? '';
  }, [annotation?.note]);
  useEffect(() => {
    itemKeyRef.current = itemKey;
    setAnnotationRef.current = setAnnotation;
  }, [itemKey, setAnnotation]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current) clearTimeout(timerRef.current);
      if (editingNoteRef.current && !committingRef.current) {
        const clean = draftRef.current.trim();
        if (clean !== savedNoteRef.current.trim()) {
          setAnnotationRef.current(itemKeyRef.current, { note: clean });
        }
      }
    };
  }, []);

  const selectTag = (tag: ProductionTag) => {
    setAnnotation(itemKey, {
      tag: annotation?.tag === tag ? undefined : tag,
    });
  };

  const commitNote = () => {
    if (!editingNote || committingRef.current) return;
    committingRef.current = true;
    editingNoteRef.current = false;
    const clean = draftRef.current.trim();
    savedNoteRef.current = clean;
    setAnnotation(itemKey, { note: clean });
    setEditingNote(false);
    if (clean) {
      setJustSaved(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        if (mountedRef.current) setJustSaved(false);
      }, 2400);
    }
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.tagRow}>
        <Tag size={13} color={palette.quiet} strokeWidth={1.8} />
        {PRODUCTION_TAGS.map((tag) => {
          const active = annotation?.tag === tag;
          return (
            <PressableFeedback
              key={tag}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              onPress={() => selectTag(tag)}
              style={[styles.tagChip, active && styles.tagChipActive]}
            >
              <Text numberOfLines={1} style={[styles.tagText, active && styles.tagTextActive]}>
                {tag}
              </Text>
            </PressableFeedback>
          );
        })}
      </View>

      {editingNote ? (
        <View style={styles.noteEdit}>
          <TextInput
            value={draft}
            onChangeText={(next) => {
              draftRef.current = next;
              setDraft(next);
            }}
            placeholder="Add a short research note or video angle..."
            placeholderTextColor={palette.quiet}
            multiline
            style={[styles.noteInput, hasPersianScript(draft) && styles.faRtlInput]}
            onBlur={commitNote}
            returnKeyType="done"
            onSubmitEditing={commitNote}
          />
          <PressableFeedback
            accessibilityRole="button"
            onPress={commitNote}
            style={styles.saveNoteBtn}
          >
            <Text style={styles.saveNoteText}>Save note</Text>
          </PressableFeedback>
        </View>
      ) : (
        <PressableFeedback
          accessibilityRole="button"
          onPress={() => {
            const existing = annotation?.note ?? '';
            committingRef.current = false;
            draftRef.current = existing;
            editingNoteRef.current = true;
            setDraft(existing);
            setEditingNote(true);
          }}
          style={styles.noteRow}
        >
          <StickyNote
            size={13}
            color={annotation?.note ? palette.amber : palette.quiet}
            strokeWidth={1.9}
          />
          <Text
            numberOfLines={2}
            style={[
              annotation?.note ? styles.noteText : [ui.small, deskUi.small],
              !!annotation?.note && hasPersianScript(annotation.note) && styles.faRtlText,
            ]}
          >
            {annotation?.note
              ? hasPersianScript(annotation.note)
                ? displayFaText(annotation.note)
                : annotation.note
              : 'Add note'}
          </Text>
          {justSaved && (
            <View style={styles.savedPill}>
              <Check size={11} color={palette.live} strokeWidth={2.2} />
              <Text style={styles.savedPillText}>Library → Notes</Text>
            </View>
          )}
        </PressableFeedback>
      )}
    </View>
  );
}

const getStyles = createThemedStyles((palette: ScoutPalette) =>
  StyleSheet.create({
    wrap: {
      marginTop: 4,
      paddingTop: 10,
      borderTopWidth: 1,
      borderTopColor: palette.line,
      gap: 8,
    },
    tagRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      gap: 6,
    },
    tagChip: {
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 999,
      backgroundColor: palette.surfaceSoft,
      borderWidth: 1,
      borderColor: palette.line,
    },
    tagChipActive: {
      backgroundColor: palette.accentSoft,
      borderColor: palette.accentBorder,
    },
    tagText: {
      color: palette.secondary,
      fontSize: 11,
      fontWeight: '600',
    },
    tagTextActive: {
      color: palette.accent,
      fontWeight: '700',
    },
    noteRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      paddingVertical: 4,
    },
    noteText: {
      color: palette.text,
      fontSize: 13,
      lineHeight: 19,
      flex: 1,
    },
    noteEdit: {
      gap: 8,
    },
    noteInput: {
      backgroundColor: palette.raised,
      borderColor: palette.lineStrong,
      borderWidth: 1,
      borderRadius: 12,
      paddingHorizontal: 11,
      paddingVertical: 8,
      color: palette.text,
      fontSize: 13,
      minHeight: 54,
      textAlignVertical: 'top',
    },
    faRtlInput: {
      writingDirection: 'rtl',
      textAlign: 'right',
      fontFamily: faFont.regular,
      letterSpacing: 0,
    },
    faRtlText: {
      writingDirection: 'rtl',
      textAlign: I18nManager.isRTL && Platform.OS === 'android' ? 'left' : 'right',
      fontFamily: faFont.regular,
      letterSpacing: 0,
    },
    saveNoteBtn: {
      alignSelf: 'flex-start',
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 999,
      backgroundColor: palette.accentSoft,
      borderWidth: 1,
      borderColor: palette.accentBorder,
    },
    saveNoteText: {
      color: palette.accent,
      fontSize: 12,
      fontWeight: '700',
    },
    savedPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      paddingHorizontal: 7,
      paddingVertical: 2.5,
      borderRadius: 999,
      backgroundColor: palette.liveSoft,
      borderWidth: 1,
      borderColor: palette.liveBorder,
    },
    savedPillText: {
      color: palette.live,
      fontSize: 10.5,
      fontWeight: '700',
    },
  }),
);
