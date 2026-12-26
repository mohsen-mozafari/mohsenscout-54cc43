// oxlint-disable-next-line eslint-plugin-import/no-unassigned-import
import '../global.css';
// oxlint-disable-next-line eslint-plugin-import/no-unassigned-import
import '@/lib/notifications';

import {
  useFonts,
  Vazirmatn_400Regular,
  Vazirmatn_500Medium,
  Vazirmatn_700Bold,
} from '@expo-google-fonts/vazirmatn';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { AppState, Platform } from 'react-native';
import { useEffect, useMemo } from 'react';
import { requireOptionalNativeModule } from 'expo';
import * as DevClient from 'expo-dev-client';
import { declareCategories } from '@biltme/notifications-expo';
import { HeroUINativeProvider } from 'heroui-native';
import { Uniwind, useUniwind } from 'uniwind';
import {
  DarkTheme,
  DefaultTheme,
  ErrorBoundary as ExpoErrorBoundary,
  type ErrorBoundaryProps,
  SplashScreen,
  Stack,
  ThemeProvider,
} from 'expo-router';

import { patchExpoGoAssetUrls } from '@/lib/expoGoAssets';
import { registerColorTokens } from '@/lib/registerColorTokens';
import { registerServiceWorker } from '@/lib/registerServiceWorker';
import { reportErrorToParent } from '@/lib/reportPreviewError';
import { InstallPrompt } from '@/components/InstallPrompt';
import { VideoPlayerPortalHost } from '@/components/scout/VideoPlayerModal';
import { recordDiagnostic, recordException } from '@/lib/scout/crash-log';
import { runLegacyAiProviderCleanupOnce } from '@/lib/scout/legacy-ai-migration';
import { useNews } from '@/lib/scout/news-store';
import { flushResolvedPhotosNow } from '@/lib/scout/resolved-photos';
import { flushResearchStoreNow, useResearch } from '@/lib/scout/research-store';
import {
  markStartupPhase,
  recordFirstInteraction,
  startPerfMonitor,
  stopPerfMonitor,
} from '@/lib/scout/perf-metrics';
import { runStorageMaintenance } from '@/lib/scout/storage-manager';
import { useScoutPalette } from '@/lib/scout/use-theme';

void declareCategories(['Daily Briefing', 'Watchlist Alerts']).catch((err: unknown) => {
  recordDiagnostic(
    'notifications',
    'Failed to declare notification categories',
    err instanceof Error ? err.message : String(err),
  );
});

let splashHidden = false;
function hideSplashOnce() {
  if (splashHidden) return;
  splashHidden = true;
  void SplashScreen.hideAsync().catch(() => undefined);
}

/**
 * Custom ErrorBoundary that reports React render errors to the parent window (Bilt preview iframe)
 * and then renders the default Expo error UI.
 */
function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  useEffect(() => {
    if (error) {
      recordException('crash', error, 'Screen render error');
      if (Platform.OS === 'web') {
        const message = [error.message, error.stack].filter(Boolean).join('\n');
        reportErrorToParent(message);
      }
    }
  }, [error]);
  return <ExpoErrorBoundary error={error} retry={retry} />;
}

export { ErrorBoundary };

// Before any screen renders an Image or loads a font.
patchExpoGoAssetUrls();
registerColorTokens();

Uniwind.setTheme('dark');

void SplashScreen.preventAutoHideAsync().catch(() => undefined);

export default function RootLayout() {
  const { theme } = useUniwind();
  const palette = useScoutPalette();
  const navTheme = useMemo(
    () => ({
      ...DarkTheme,
      colors: {
        ...DarkTheme.colors,
        background: palette.bg,
        card: palette.panel,
        text: palette.text,
        border: palette.line,
        primary: palette.accent,
      },
    }),
    [palette.accent, palette.bg, palette.line, palette.panel, palette.text],
  );
  const [fontsLoaded, fontError] = useFonts({
    Vazirmatn_400Regular,
    Vazirmatn_500Medium,
    Vazirmatn_700Bold,
  });

  // Report uncaught JS errors and unhandled promise rejections to parent (Bilt preview iframe)
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return undefined;

    const handleError = (event: ErrorEvent) => {
      const message = event.error?.stack ?? event.message ?? 'Unknown error';
      reportErrorToParent(message);
    };

    const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
      const err = event.reason;
      const message =
        err instanceof Error ? [err.message, err.stack].filter(Boolean).join('\n') : String(err);
      reportErrorToParent(message);
    };

    window.addEventListener('error', handleError);
    window.addEventListener('unhandledrejection', handleUnhandledRejection);
    return () => {
      window.removeEventListener('error', handleError);
      window.removeEventListener('unhandledrejection', handleUnhandledRejection);
    };
  }, []);

  useEffect(() => {
    // Not executionEnvironment: Android Expo Go 58 reports "bare" and has no dev menu module.
    if (__DEV__ && Platform.OS !== 'web' && requireOptionalNativeModule('ExpoDevMenu')) {
      const timer = setTimeout(() => {
        DevClient.closeMenu();
        DevClient.hideMenu();
      }, 1000);
      return () => clearTimeout(timer);
    }
    return undefined;
  }, []);

  useEffect(() => {
    registerServiceWorker();
  }, []);

  useEffect(() => {
    if (fontsLoaded || fontError) {
      markStartupPhase('fontReady');
      hideSplashOnce();
    }
  }, [fontsLoaded, fontError]);

  useEffect(() => {
    markStartupPhase('rootMount');
    startPerfMonitor();
    const fallbackSplash = setTimeout(() => {
      hideSplashOnce();
    }, 600);
    // Staged startup: Stage 1 mounts shell immediately; Stage 2 hydrates Space cache only;
    // Stage 3 loads Research configuration before refreshing Space; Stage 4 defers YouTube until idle or tab visit.
    void useNews
      .getState()
      .bootstrapSession()
      .catch((err: unknown) => {
        recordException('runtime', err, 'Bootstrap session failed');
      });
    void runLegacyAiProviderCleanupOnce().catch(() => undefined);
    const timer = setTimeout(() => {
      void runStorageMaintenance().catch(() => undefined);
    }, 8000);
    const flushStoresOnBackground = () => {
      void flushResearchStoreNow().catch(() => undefined);
      void flushResolvedPhotosNow().catch(() => undefined);
    };
    const appStateSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'inactive' || nextState === 'background') {
        flushStoresOnBackground();
      } else if (nextState === 'active') {
        const research = useResearch.getState();
        if (
          research.ready &&
          (research.failedSections.length > 0 || Boolean(research.storageError))
        ) {
          void research.retryPersist().catch(() => undefined);
        }
        void runStorageMaintenance().catch(() => undefined);
      }
    });
    let removeWebLifecycle: (() => void) | undefined;
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      const handleVisibilityChange = () => {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
          flushStoresOnBackground();
        }
      };
      window.addEventListener('pagehide', flushStoresOnBackground);
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', handleVisibilityChange);
      }
      removeWebLifecycle = () => {
        window.removeEventListener('pagehide', flushStoresOnBackground);
        if (typeof document !== 'undefined') {
          document.removeEventListener('visibilitychange', handleVisibilityChange);
        }
      };
    }
    return () => {
      appStateSub.remove();
      removeWebLifecycle?.();
      stopPerfMonitor();
      clearTimeout(fallbackSplash);
      clearTimeout(timer);
    };
  }, []);

  return (
    <GestureHandlerRootView
      style={{ flex: 1, backgroundColor: palette.bg }}
      onTouchStart={recordFirstInteraction}
    >
      <KeyboardProvider>
        <HeroUINativeProvider>
          <ThemeProvider value={theme === 'dark' ? navTheme : DefaultTheme}>
            <Stack screenOptions={{ contentStyle: { backgroundColor: palette.bg } }}>
              <Stack.Screen name="(tabs)" options={{ title: 'Home', headerShown: false }} />
              <Stack.Screen
                name="channel-analyzer"
                options={{ title: 'Channel Analyzer', headerShown: false }}
              />
              <Stack.Screen
                name="python-scout"
                options={{ title: 'Python Scout', headerShown: false }}
              />
              <Stack.Screen
                name="project-prompt"
                options={{
                  title: 'Prompt Studio',
                  headerShown: false,
                  animation: Platform.OS === 'ios' ? 'default' : 'fade_from_bottom',
                }}
              />
              <Stack.Screen
                name="tools-settings"
                options={{
                  title: 'Tools & Settings',
                  headerShown: false,
                  animation: Platform.OS === 'ios' ? 'default' : 'slide_from_right',
                }}
              />
            </Stack>
            <VideoPlayerPortalHost />
          </ThemeProvider>
          <InstallPrompt />
        </HeroUINativeProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}
