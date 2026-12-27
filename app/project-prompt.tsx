import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { ArrowLeft, ArrowRight, FolderKanban } from 'lucide-react-native';
import { Component, useCallback, useMemo, type ErrorInfo, type ReactNode } from 'react';
import { I18nManager, KeyboardAvoidingView, Platform, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { CosmicBackdrop } from '@/components/scout/CosmicBackdrop';
import { Action, ErrorBanner } from '@/components/scout/DeskUI';
import { ProjectPromptStudio } from '@/components/scout/ProjectPromptStudio';
import { goBackOrReplace } from '@/lib/navigation';
import { recordException } from '@/lib/scout/crash-log';
import { useSaved } from '@/lib/scout/news-store';
import { resolveStudioProject } from '@/lib/scout/prompt-studio';
import { useResearch } from '@/lib/scout/research-store';
import { faFont, type ScoutPalette } from '@/lib/scout/theme';
import { createThemedStyles, useScoutPalette, useThemeMode } from '@/lib/scout/use-theme';

interface StudioErrorBoundaryProps {
  children: ReactNode;
  onBack: () => void;
  accentColor: string;
  textColor: string;
  secondaryColor: string;
  borderColor: string;
  backgroundColor: string;
}

interface StudioErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

class StudioErrorBoundary extends Component<StudioErrorBoundaryProps, StudioErrorBoundaryState> {
  state: StudioErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: Error): StudioErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'خطای غیرمنتظره در نمایش استودیو',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    recordException('crash', error, 'Studio render error');
    if (info?.componentStack) {
      recordException('crash', new Error(info.componentStack.slice(0, 500)), 'Studio stack');
    }
  }

  private handleRetry = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const { onBack, accentColor, textColor, secondaryColor, borderColor, backgroundColor } =
      this.props;

    return (
      <View
        style={{
          flex: 1,
          justifyContent: 'center',
          paddingHorizontal: 20,
          backgroundColor: 'transparent',
        }}
      >
        <View
          style={{
            borderRadius: 18,
            borderWidth: 1,
            borderColor,
            backgroundColor,
            padding: 22,
            gap: 12,
            alignItems: 'center',
            maxWidth: 540,
            width: '100%',
            alignSelf: 'center',
          }}
        >
          <FolderKanban size={28} color={accentColor} strokeWidth={1.7} />
          <Text
            style={{
              color: textColor,
              fontSize: 16,
              fontWeight: '700',
              textAlign: 'center',
              writingDirection: 'rtl',
              fontFamily: faFont.regular,
            }}
          >
            استودیو با یک خطای موقت متوقف شد
          </Text>
          <Text
            style={{
              color: secondaryColor,
              fontSize: 13,
              lineHeight: 20,
              textAlign: 'center',
              writingDirection: 'rtl',
              fontFamily: faFont.regular,
            }}
          >
            تحقیق‌های در حال اجرا در پس‌زمینه متوقف نشده‌اند. می‌توانید دوباره وارد استودیو شوید یا به
            پروژه‌ها برگردید.
          </Text>
          {!!this.state.errorMessage && (
            <Text
              numberOfLines={3}
              style={{
                color: secondaryColor,
                fontSize: 11,
                textAlign: 'center',
                opacity: 0.85,
              }}
            >
              {this.state.errorMessage}
            </Text>
          )}
          <View
            style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}
          >
            <Action title="تلاش مجدد" primary onPress={this.handleRetry} />
            <Action title="بازگشت به پروژه‌ها" onPress={onBack} />
          </View>
        </View>
      </View>
    );
  }
}

export default function ProjectPromptScreen() {
  const router = useRouter();
  const { projectId, sourceMode } = useLocalSearchParams<{
    projectId?: string | string[];
    sourceMode?: string | string[];
  }>();
  const initialSourceMode =
    (Array.isArray(sourceMode) ? sourceMode[0] : sourceMode) === 'manual' ? 'manual' : 'research';
  const palette = useScoutPalette();
  const styles = getStyles(useThemeMode());
  const BackIcon = I18nManager.isRTL ? ArrowRight : ArrowLeft;

  const items = useSaved((s) => s.items);
  const savedError = useSaved((s) => s.error);
  const loadSaved = useSaved((s) => s.load);

  const loadResearch = useResearch((s) => s.load);
  const projects = useResearch((s) => s.projects);
  const savedVideos = useResearch((s) => s.savedVideos);
  const annotations = useResearch((s) => s.annotations);
  const timestampNotes = useResearch((s) => s.timestampNotes);
  const glossary = useResearch((s) => s.glossary);
  const storageError = useResearch((s) => s.storageError);

  useFocusEffect(
    useCallback(() => {
      void loadSaved();
      void loadResearch();
    }, [loadResearch, loadSaved]),
  );

  const activeProject = useMemo(
    () => resolveStudioProject(projects, projectId),
    [projectId, projects],
  );

  const projectStories = useMemo(
    () => (activeProject ? items.filter((story) => activeProject.storyIds.includes(story.id)) : []),
    [activeProject, items],
  );

  const projectVideos = useMemo(
    () =>
      activeProject ? savedVideos.filter((video) => activeProject.videoIds.includes(video.id)) : [],
    [activeProject, savedVideos],
  );

  const handleBack = useCallback(() => {
    goBackOrReplace('/library');
  }, []);

  const handleSelectProject = useCallback(
    (nextProjectId: string) => {
      router.setParams({ projectId: nextProjectId });
    },
    [router],
  );

  const boundaryBg = palette.isObsidian ? palette.panel : 'rgba(10, 17, 30, 0.84)';

  return (
    <View style={styles.screenRoot}>
      <CosmicBackdrop />
      <SafeAreaView style={styles.safeArea} edges={['top', 'left', 'right']}>
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          {!!(savedError || storageError) && (
            <View style={styles.errorWrap}>
              <ErrorBanner>{savedError || storageError}</ErrorBanner>
            </View>
          )}

          {activeProject ? (
            <StudioErrorBoundary
              key={`boundary-${activeProject.id}`}
              onBack={handleBack}
              accentColor={palette.accent}
              textColor={palette.text}
              secondaryColor={palette.secondary}
              borderColor={palette.lineStrong}
              backgroundColor={boundaryBg}
            >
              <ProjectPromptStudio
                key={activeProject.id}
                project={activeProject}
                projects={projects}
                stories={projectStories}
                videos={projectVideos}
                annotations={annotations}
                timestampNotes={timestampNotes}
                glossary={glossary}
                initialSourceMode={initialSourceMode}
                onBack={handleBack}
                onSelectProject={handleSelectProject}
              />
            </StudioErrorBoundary>
          ) : (
            <View style={styles.emptyWrap}>
              <View style={styles.emptyTopBar}>
                <PressableFeedback
                  accessibilityRole="button"
                  accessibilityLabel="بازگشت به پروژه‌ها"
                  onPress={handleBack}
                  style={styles.backPill}
                >
                  <BackIcon size={15} color={palette.text} strokeWidth={2} />
                  <Text style={[styles.backPillText, styles.faRtl]}>پروژه‌ها</Text>
                </PressableFeedback>
              </View>
              <View style={styles.emptyCard}>
                <FolderKanban size={28} color={palette.accent} strokeWidth={1.7} />
                <Text style={[styles.emptyTitle, styles.faRtl]}>
                  هنوز پروژه‌ای برای ساخت پرامپت انتخاب نشده است
                </Text>
                <Text style={[styles.emptySub, styles.faRtl]}>
                  اول در تب پروژه‌ها یک پروژه بساز یا روی دکمه Prompt یکی از پروژه‌ها بزن تا استودیوی
                  پرامپت با تمام ابزارها باز شود.
                </Text>
                <Action title="رفتن به پروژه‌ها" primary onPress={handleBack} />
              </View>
            </View>
          )}
        </KeyboardAvoidingView>
      </SafeAreaView>
    </View>
  );
}

const getStyles = createThemedStyles((palette: ScoutPalette) => {
  const glassSurface = palette.isObsidian ? palette.panel : 'rgba(10, 17, 30, 0.72)';
  return {
    screenRoot: {
      flex: 1,
      backgroundColor: palette.bg,
    },
    safeArea: {
      flex: 1,
      backgroundColor: 'transparent',
    },
    flex: {
      flex: 1,
    },
    errorWrap: {
      paddingHorizontal: 16,
      paddingTop: 8,
    },
    emptyWrap: {
      flex: 1,
      paddingHorizontal: 16,
      paddingTop: 12,
      maxWidth: 680,
      width: '100%',
      alignSelf: 'center',
      gap: 18,
    },
    emptyTopBar: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    backPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      minHeight: 40,
      paddingHorizontal: 13,
      borderRadius: 999,
      backgroundColor: glassSurface,
      borderWidth: 1,
      borderColor: palette.lineStrong,
      borderTopColor: palette.specular,
    },
    backPillText: {
      color: palette.text,
      fontSize: 13,
      fontWeight: '700',
    },
    emptyCard: {
      borderRadius: 18,
      borderWidth: 1,
      borderColor: palette.lineStrong,
      borderTopColor: palette.specular,
      backgroundColor: glassSurface,
      padding: 24,
      gap: 12,
      alignItems: 'center',
    },
    emptyTitle: {
      color: palette.text,
      fontSize: 16,
      fontWeight: '700',
      textAlign: 'center',
    },
    emptySub: {
      color: palette.secondary,
      fontSize: 13,
      lineHeight: 20,
      textAlign: 'center',
    },
    faRtl: {
      writingDirection: 'rtl',
      fontFamily: faFont.regular,
      letterSpacing: 0,
    },
  };
});
