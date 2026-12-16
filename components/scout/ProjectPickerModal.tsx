import { Button, Input, PressableFeedback } from 'heroui-native';
import { Check, FolderPlus, Plus, X } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import {
  I18nManager,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  Action,
  displayFaText,
  ErrorBanner,
  hasPersianScript,
  ui,
  useDeskUi,
} from '@/components/scout/DeskUI';
import type { Story } from '@/lib/scout/feed';
import { useSaved } from '@/lib/scout/news-store';
import { useResearch } from '@/lib/scout/research-store';
import { faFont, type ScoutPalette } from '@/lib/scout/theme';
import { createThemedStyles, useScoutPalette, useThemeMode } from '@/lib/scout/use-theme';
import type { Video } from '@/lib/scout/youtube';

export function ProjectPickerModal({
  visible,
  kind,
  itemId,
  itemTitle,
  story,
  video,
  onClose,
}: {
  visible: boolean;
  kind: 'story' | 'video';
  itemId: string;
  itemTitle: string;
  story?: Story;
  video?: Video;
  onClose: () => void;
}) {
  const themeMode = useThemeMode();
  const palette = useScoutPalette();
  const deskUi = useDeskUi();
  const styles = getStyles(themeMode);
  const projects = useResearch((s) => s.projects);
  const createProject = useResearch((s) => s.createProject);
  const toggleItemInProject = useResearch((s) => s.toggleItemInProject);
  const ensureSaved = useSaved((s) => s.ensureSaved);
  const ensureSavedVideo = useResearch((s) => s.ensureSavedVideo);
  const [newName, setNewName] = useState('');
  const [linkError, setLinkError] = useState('');
  const [savingLink, setSavingLink] = useState(false);
  const mountedRef = useRef(true);
  const { height: windowHeight } = useWindowDimensions();
  const cardMaxHeight = Math.min(Math.round(windowHeight * 0.85), Math.max(180, windowHeight - 36));
  const listMaxHeight = Math.max(88, Math.round(cardMaxHeight * 0.45));

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleClose = () => {
    setNewName('');
    setLinkError('');
    onClose();
  };

  const ensureBackedUp = async () => {
    if (kind === 'story' && story) {
      await ensureSaved(story);
    } else if (kind === 'video' && video) {
      ensureSavedVideo(video);
    }
  };

  const handleCreate = async () => {
    const clean = newName.trim();
    if (!clean || savingLink) return;
    setLinkError('');
    setSavingLink(true);
    try {
      await ensureBackedUp();
      const created = createProject(clean);
      toggleItemInProject(created.id, kind, itemId);
      if (mountedRef.current) setNewName('');
    } catch (err) {
      if (mountedRef.current) {
        setLinkError(
          err instanceof Error ? err.message : 'Could not save this item to your Library.',
        );
      }
    } finally {
      if (mountedRef.current) setSavingLink(false);
    }
  };

  const handleToggleProject = async (projectId: string, included: boolean) => {
    if (savingLink) return;
    setLinkError('');
    if (!included) {
      setSavingLink(true);
      try {
        await ensureBackedUp();
      } catch (err) {
        if (mountedRef.current) {
          setLinkError(
            err instanceof Error ? err.message : 'Could not save this item to your Library.',
          );
          setSavingLink(false);
        }
        return;
      }
      if (mountedRef.current) setSavingLink(false);
    }
    toggleItemInProject(projectId, kind, itemId);
  };

  const titleIsFa = hasPersianScript(itemTitle);

  return (
    <Modal
      visible={visible}
      animationType="fade"
      transparent
      onShow={() => {
        setNewName('');
        setLinkError('');
      }}
      onRequestClose={handleClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.backdrop}
      >
        <View style={[styles.card, { maxHeight: cardMaxHeight, flexShrink: 1 }]}>
          <View style={styles.header}>
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={styles.title}>Research Projects</Text>
              <Text
                numberOfLines={1}
                style={[ui.small, deskUi.small, titleIsFa && styles.faRtlText]}
              >
                {titleIsFa ? displayFaText(itemTitle) : itemTitle}
              </Text>
            </View>
            <Button
              isIconOnly
              variant="secondary"
              size="sm"
              onPress={handleClose}
              accessibilityLabel="Close projects picker"
              style={styles.closeBtn}
            >
              <X size={16} color={palette.text} strokeWidth={2} />
            </Button>
          </View>

          <View style={styles.createRow}>
            <Input
              aria-label="New project name"
              value={newName}
              onChangeText={setNewName}
              placeholder="New project (e.g. JWST Video)"
              placeholderTextColor={palette.quiet}
              onSubmitEditing={() => void handleCreate()}
              style={[styles.input, hasPersianScript(newName) && styles.faRtlInput]}
            />
            <Action
              title="Create"
              primary
              busy={savingLink}
              onPress={() => void handleCreate()}
              disabled={!newName.trim() || savingLink}
              icon={<Plus size={14} color={palette.black} strokeWidth={2.2} />}
            />
          </View>

          {!!linkError && <ErrorBanner>{linkError}</ErrorBanner>}

          <ScrollView
            style={[styles.list, { maxHeight: listMaxHeight, flexShrink: 1 }]}
            contentContainerStyle={{ gap: 8 }}
            keyboardShouldPersistTaps="handled"
          >
            {projects.length === 0 ? (
              <View style={styles.emptyBox}>
                <FolderPlus size={20} color={palette.quiet} strokeWidth={1.8} />
                <Text style={[ui.small, deskUi.small]}>
                  Create a project above to group stories and videos for a script or brief.
                </Text>
              </View>
            ) : (
              projects.map((project) => {
                const list = kind === 'story' ? project.storyIds : project.videoIds;
                const included = list.includes(itemId);
                const total = project.storyIds.length + project.videoIds.length;
                const nameIsFa = hasPersianScript(project.name);
                return (
                  <PressableFeedback
                    key={project.id}
                    accessibilityRole="button"
                    accessibilityState={{ selected: included }}
                    onPress={() => void handleToggleProject(project.id, included)}
                    style={[styles.projectRow, included ? styles.projectRowActive : null]}
                  >
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text
                        numberOfLines={1}
                        style={[styles.projectName, nameIsFa && styles.faRtlText]}
                      >
                        {nameIsFa ? displayFaText(project.name) : project.name}
                      </Text>
                      <Text style={[ui.small, deskUi.small]}>
                        {total === 1 ? '1 item' : `${total} items`}
                      </Text>
                    </View>
                    <View style={[styles.checkBox, included ? styles.checkBoxActive : null]}>
                      {included && <Check size={14} color={palette.black} strokeWidth={2.4} />}
                    </View>
                  </PressableFeedback>
                );
              })
            )}
          </ScrollView>

          <View style={styles.footer}>
            <Action title="Done" primary onPress={handleClose} />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const getStyles = createThemedStyles((palette: ScoutPalette) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: palette.isObsidian ? 'rgba(0, 0, 0, 0.82)' : 'rgba(2, 4, 10, 0.78)',
      justifyContent: 'center',
      padding: 18,
    },
    card: {
      width: '100%',
      maxWidth: 480,
      alignSelf: 'center',
      backgroundColor: palette.panel,
      borderRadius: 22,
      borderWidth: 1,
      borderColor: palette.lineStrong,
      borderTopColor: palette.specular,
      padding: 16,
      gap: 14,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    title: {
      color: palette.text,
      fontSize: 17,
      fontWeight: '700',
    },
    closeBtn: {
      width: 32,
      height: 32,
      borderRadius: 10,
      backgroundColor: palette.raised,
      borderColor: palette.line,
      borderWidth: 1,
    },
    createRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    input: {
      flex: 1,
      minWidth: 0,
      color: palette.text,
      backgroundColor: palette.raised,
      borderColor: palette.lineStrong,
      borderWidth: 1,
      borderRadius: 12,
      paddingHorizontal: 12,
      minHeight: 40,
      fontSize: 13.5,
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
    list: {
      maxHeight: 260,
    },
    emptyBox: {
      padding: 16,
      borderRadius: 14,
      backgroundColor: palette.surfaceSoft,
      borderWidth: 1,
      borderColor: palette.line,
      alignItems: 'center',
      gap: 8,
    },
    projectRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingHorizontal: 13,
      paddingVertical: 11,
      borderRadius: 14,
      backgroundColor: palette.raised,
      borderWidth: 1,
      borderColor: palette.line,
    },
    projectRowActive: {
      backgroundColor: palette.accentSoft,
      borderColor: palette.accentBorder,
    },
    projectName: {
      color: palette.text,
      fontSize: 14,
      fontWeight: '700',
    },
    checkBox: {
      width: 24,
      height: 24,
      borderRadius: 999,
      borderWidth: 1.5,
      borderColor: palette.lineStrong,
      alignItems: 'center',
      justifyContent: 'center',
    },
    checkBoxActive: {
      backgroundColor: palette.accent,
      borderColor: palette.accent,
    },
    footer: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
    },
  }),
);
