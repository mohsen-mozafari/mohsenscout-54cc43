import { useEffect, useRef, useState } from 'react';
import { Button } from 'heroui-native';
import { ExternalLink, X } from 'lucide-react-native';
import { Linking, Modal, StyleSheet, Text, View } from 'react-native';
import { type ScoutPalette } from '@/lib/scout/theme';
import { createThemedStyles, useScoutPalette, useThemeMode } from '@/lib/scout/use-theme';
import { Action, ErrorText, ui, useDeskUi } from './DeskUI';

export function YouTubeAuthModal({
  visible,
  onClose,
}: {
  visible: boolean;
  mode?: 'signin' | 'signout';
  onClose: () => void;
  onSignedIn?: () => void;
  onSignedOut?: () => void;
}) {
  const themeMode = useThemeMode();
  const palette = useScoutPalette();
  const deskUi = useDeskUi();
  const styles = getStyles(themeMode);
  const [error, setError] = useState('');
  const visibleRef = useRef(visible);

  useEffect(() => {
    visibleRef.current = visible;
  }, [visible]);

  const handleClose = () => {
    setError('');
    onClose();
  };

  if (!visible) return null;

  return (
    <Modal visible transparent animationType="fade" onRequestClose={handleClose}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.header}>
            <Text style={[ui.heading, deskUi.heading]}>YouTube Sign-In</Text>
            <Button
              isIconOnly
              variant="secondary"
              size="sm"
              accessibilityLabel="Close"
              onPress={handleClose}
            >
              <X size={16} color={palette.text} strokeWidth={2} />
            </Button>
          </View>
          <Text style={[ui.text, deskUi.text]}>
            In the Android app, YouTube Sign-In runs inside the app WebView. On web, sign in on
            youtube.com in your browser.
          </Text>
          {error ? <ErrorText>{error}</ErrorText> : null}
          <View style={ui.wrap}>
            <Action
              title="Open YouTube"
              primary
              icon={<ExternalLink size={14} color={palette.black} strokeWidth={1.85} />}
              onPress={() => {
                setError('');
                void Linking.openURL('https://www.youtube.com/')
                  .then(() => {
                    if (visibleRef.current) handleClose();
                  })
                  .catch(() => {
                    if (visibleRef.current) {
                      setError('Could not open YouTube in your browser.');
                    }
                  });
              }}
            />
            <Action title="Close" onPress={handleClose} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const getStyles = createThemedStyles((palette: ScoutPalette) =>
  StyleSheet.create({
    backdrop: {
      flex: 1,
      backgroundColor: palette.isObsidian ? 'rgba(0, 0, 0, 0.82)' : 'rgba(0, 0, 0, 0.72)',
      alignItems: 'center',
      justifyContent: 'center',
      padding: 20,
    },
    card: {
      width: '100%',
      maxWidth: 420,
      backgroundColor: palette.panel,
      borderRadius: 22,
      borderWidth: 1,
      borderColor: palette.lineStrong,
      borderTopColor: palette.specular,
      padding: 18,
      gap: 14,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
  }),
);
