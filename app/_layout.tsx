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
import { Platform } from 'react-native';
import { useEffect } from 'react';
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
import { recordException } from '@/lib/scout/crash-log';
import { useNews } from '@/lib/scout/news-store';
import { startPerfMonitor, stopPerfMonitor } from '@/lib/scout/perf-metrics';
import { storagePool } from '@/lib/scout/scheduler';
import { runStorageMaintenance } from '@/lib/scout/storage-manager';
import { ink } from '@/lib/scout/theme';

void declareCategories(['Daily Briefing', 'Watchlist Alerts']);

const scoutTheme = {
  ...DarkTheme,
  colors: { ...DarkTheme.colors, background: ink.bg, card: ink.panel },
};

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

void SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const { theme } = useUniwind();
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
      void SplashScreen.hideAsync();
    }
  }, [fontsLoaded, fontError]);

  useEffect(() => {
    startPerfMonitor();
    const fallbackSplash = setTimeout(() => {
      void SplashScreen.hideAsync();
    }, 600);
    // Refresh all feeds once per session on launch; switching tabs afterwards never auto-refreshes.
    void useNews.getState().bootstrapSession();
    const timer = setTimeout(() => {
      void storagePool
        .enqueue(() => runStorageMaintenance(), {
          priority: 'background',
          dedupeKey: 'storage:maintenance',
        })
        .catch(() => undefined);
    }, 8000);
    return () => {
      stopPerfMonitor();
      clearTimeout(fallbackSplash);
      clearTimeout(timer);
    };
  }, []);

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: ink.bg }}>
      <KeyboardProvider>
        <HeroUINativeProvider>
          <ThemeProvider value={theme === 'dark' ? scoutTheme : DefaultTheme}>
            <Stack>
              <Stack.Screen name="(tabs)" options={{ title: 'Home', headerShown: false }} />
            </Stack>
            <VideoPlayerPortalHost />
          </ThemeProvider>
          <InstallPrompt />
        </HeroUINativeProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  );
}
