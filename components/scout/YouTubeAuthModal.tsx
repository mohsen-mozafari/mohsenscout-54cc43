import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Spinner } from 'heroui-native';
import { CheckCircle2, LogOut, ShieldCheck, X } from 'lucide-react-native';
import { Modal, Platform, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { WebView, type WebViewMessageEvent, type WebViewNavigation } from 'react-native-webview';
import { type ScoutPalette } from '@/lib/scout/theme';
import { createThemedStyles, useScoutPalette, useThemeMode } from '@/lib/scout/use-theme';
import {
  AUTH_STATE_PROBE_JS,
  isAllowedYouTubeAuthNavigationUrl,
  isAllowedYouTubeAuthUrl,
  parseYouTubeAuthMessage,
} from '@/lib/scout/youtube-auth';
import { Action, ui, useDeskUi } from './DeskUI';
import { YOUTUBE_MOBILE_UA } from './YouTubeEmbed';

const SIGN_IN_URL =
  'https://accounts.google.com/ServiceLogin?service=youtube&uilel=3&passive=true&continue=https%3A%2F%2Fm.youtube.com%2Fsignin%3Faction_handle_signin%3Dtrue%26app%3Dm%26next%3Dhttps%253A%252F%252Fm.youtube.com%252F';
const SIGN_OUT_URL = 'https://accounts.google.com/Logout?continue=https%3A%2F%2Fm.youtube.com%2F';
const MAX_PROBE_RETRIES = 8;
const PROBE_RETRY_DELAY_MS = 500;

export function YouTubeAuthModal({
  visible,
  mode = 'signin',
  onClose,
  onSignedIn,
  onSignedOut,
}: {
  visible: boolean;
  mode?: 'signin' | 'signout';
  onClose: () => void;
  onSignedIn?: () => void;
  onSignedOut?: () => void;
}) {
  if (!visible) return null;

  return (
    <YouTubeAuthModalInner
      key={mode}
      mode={mode}
      onClose={onClose}
      onSignedIn={onSignedIn}
      onSignedOut={onSignedOut}
    />
  );
}

function YouTubeAuthModalInner({
  mode,
  onClose,
  onSignedIn,
  onSignedOut,
}: {
  mode: 'signin' | 'signout';
  onClose: () => void;
  onSignedIn?: () => void;
  onSignedOut?: () => void;
}) {
  const themeMode = useThemeMode();
  const palette = useScoutPalette();
  const deskUi = useDeskUi();
  const styles = getStyles(themeMode);
  const [loading, setLoading] = useState(true);
  const [completed, setCompleted] = useState(false);
  const [ambiguousRedirect, setAmbiguousRedirect] = useState(false);
  const [loadError, setLoadError] = useState('');
  const webViewRef = useRef<WebView<object> | null>(null);
  const notifiedRef = useRef(false);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryCountRef = useRef(0);

  const clearProbeTimer = useCallback(() => {
    if (retryTimerRef.current !== null) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearProbeTimer();
    };
  }, [clearProbeTimer]);

  const scheduleBoundedProbe = useCallback(() => {
    if (notifiedRef.current || retryCountRef.current >= MAX_PROBE_RETRIES) return;
    clearProbeTimer();
    retryCountRef.current += 1;
    retryTimerRef.current = setTimeout(() => {
      retryTimerRef.current = null;
      if (!notifiedRef.current) {
        webViewRef.current?.injectJavaScript(AUTH_STATE_PROBE_JS);
      }
    }, PROBE_RETRY_DELAY_MS);
  }, [clearProbeTimer]);

  const handleNavChange = (nav: WebViewNavigation) => {
    const onYouTubeHost = isAllowedYouTubeAuthUrl(nav.url);
    const lowerUrl = nav.url.toLowerCase();
    if (mode === 'signin' && onYouTubeHost && !lowerUrl.includes('/signin')) {
      // Do not assume sign-in succeeded merely from a redirect; verify LOGGED_IN session state.
      setAmbiguousRedirect(true);
      retryCountRef.current = 0;
      clearProbeTimer();
      webViewRef.current?.injectJavaScript(AUTH_STATE_PROBE_JS);
    } else if (mode === 'signout' && onYouTubeHost) {
      // Never mark sign-out complete from URL substrings alone; probe verified ytcfg state.
      retryCountRef.current = 0;
      clearProbeTimer();
      webViewRef.current?.injectJavaScript(AUTH_STATE_PROBE_JS);
    }
  };

  const handleMessage = (event: WebViewMessageEvent) => {
    if (notifiedRef.current) return;
    const result = parseYouTubeAuthMessage(event.nativeEvent.data, mode, event.nativeEvent.url);
    if (!result.valid) return;

    if (result.state === 'unknown') {
      scheduleBoundedProbe();
      return;
    }

    if (result.complete) {
      clearProbeTimer();
      notifiedRef.current = true;
      setAmbiguousRedirect(false);
      setCompleted(true);
      if (mode === 'signin') {
        onSignedIn?.();
      } else {
        onSignedOut?.();
      }
    }
  };

  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle={Platform.OS === 'ios' ? 'pageSheet' : 'fullScreen'}
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onClose}
    >
      <SafeAreaView edges={['top', 'bottom', 'left', 'right']} style={styles.root}>
        <View style={styles.header}>
          <View style={styles.titleRow}>
            {mode === 'signin' ? (
              <ShieldCheck size={18} color={palette.accent} strokeWidth={1.85} />
            ) : (
              <LogOut size={18} color={palette.accent} strokeWidth={1.85} />
            )}
            <Text numberOfLines={1} style={styles.title}>
              {mode === 'signin' ? 'Sign in to YouTube' : 'Sign out of YouTube'}
            </Text>
          </View>
          <Button
            isIconOnly
            variant="secondary"
            size="sm"
            accessibilityLabel="Close YouTube sign-in"
            onPress={onClose}
            style={styles.closeBtn}
          >
            <X size={18} color={palette.text} strokeWidth={2} />
          </Button>
        </View>

        <View style={styles.banner}>
          {completed ? (
            <View style={styles.bannerRow}>
              <CheckCircle2 size={16} color={palette.live} strokeWidth={2} />
              <Text style={[ui.small, deskUi.small, { color: palette.text, flex: 1 }]}>
                {mode === 'signin'
                  ? 'YouTube session active. Return to the player to watch.'
                  : 'Signed out of YouTube.'}
              </Text>
              <Action title="Done" primary onPress={onClose} />
            </View>
          ) : (
            <Text style={[ui.small, deskUi.small]}>
              {mode === 'signin'
                ? ambiguousRedirect
                  ? 'YouTube opened, but sign-in is not yet verified. Complete sign-in below to verify your session.'
                  : 'Sign in once so the in-app player stays verified and avoids bot checks.'
                : 'Clearing your in-app YouTube session…'}
            </Text>
          )}
        </View>

        <View style={styles.webWrap}>
          <WebView
            ref={webViewRef}
            source={{ uri: mode === 'signin' ? SIGN_IN_URL : SIGN_OUT_URL }}
            userAgent={YOUTUBE_MOBILE_UA}
            javaScriptEnabled
            domStorageEnabled
            sharedCookiesEnabled
            thirdPartyCookiesEnabled
            onLoadStart={() => {
              setLoading(true);
              setLoadError('');
            }}
            onLoadEnd={() => {
              setLoading(false);
              webViewRef.current?.injectJavaScript(AUTH_STATE_PROBE_JS);
            }}
            onError={(event) => {
              setLoading(false);
              const desc = event.nativeEvent.description?.trim();
              setLoadError(
                desc
                  ? `Could not load YouTube sign-in (${desc}).`
                  : 'Could not load YouTube sign-in. Check your connection and retry.',
              );
            }}
            onHttpError={(event) => {
              if (event.nativeEvent.statusCode >= 400) {
                setLoading(false);
                setLoadError(
                  `YouTube returned HTTP ${event.nativeEvent.statusCode}. Please try again.`,
                );
              }
            }}
            onShouldStartLoadWithRequest={(req) => {
              if (!req.url) return false;
              return isAllowedYouTubeAuthNavigationUrl(req.url);
            }}
            onNavigationStateChange={handleNavChange}
            onMessage={handleMessage}
            style={styles.webview}
          />
          {loading && (
            <View pointerEvents="none" style={styles.loading}>
              <Spinner size="md" color={palette.accent} />
            </View>
          )}
          {!!loadError && !completed && (
            <View style={styles.errorBanner}>
              <Text style={[ui.small, deskUi.small, { color: palette.danger, flex: 1 }]}>
                {loadError}
              </Text>
              <Action
                title="Retry"
                onPress={() => {
                  setLoadError('');
                  setLoading(true);
                  webViewRef.current?.reload();
                }}
              />
            </View>
          )}
        </View>
      </SafeAreaView>
    </Modal>
  );
}

const getStyles = createThemedStyles((palette: ScoutPalette) =>
  StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: palette.bg,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderBottomWidth: 1,
      borderBottomColor: palette.line,
    },
    titleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      flex: 1,
    },
    title: {
      color: palette.text,
      fontSize: 16,
      fontWeight: '700',
    },
    closeBtn: {
      width: 36,
      height: 36,
      borderRadius: 12,
      backgroundColor: palette.raised,
      borderWidth: 1,
      borderColor: palette.lineStrong,
    },
    banner: {
      paddingHorizontal: 16,
      paddingVertical: 10,
      backgroundColor: palette.panel,
      borderBottomWidth: 1,
      borderBottomColor: palette.line,
    },
    bannerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    webWrap: {
      flex: 1,
      position: 'relative',
    },
    webview: {
      flex: 1,
      backgroundColor: palette.bg,
    },
    loading: {
      position: 'absolute',
      top: 0,
      right: 0,
      bottom: 0,
      left: 0,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: palette.isObsidian ? 'rgba(0, 0, 0, 0.45)' : 'rgba(6, 9, 17, 0.35)',
    },
    errorBanner: {
      position: 'absolute',
      left: 14,
      right: 14,
      bottom: 14,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      padding: 12,
      borderRadius: 14,
      backgroundColor: palette.panel,
      borderWidth: 1,
      borderColor: palette.danger,
    },
  }),
);
