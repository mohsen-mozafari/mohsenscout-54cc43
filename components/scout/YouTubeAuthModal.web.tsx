import { useEffect, useRef, useState } from 'react';
import { Button } from 'heroui-native';
import { ExternalLink, X } from 'lucide-react-native';
import { Linking, Modal, StyleSheet, Text, View } from 'react-native';
import { ink } from '@/lib/scout/theme';
import { Action, ErrorText, ui } from './DeskUI';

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
            <Text style={ui.heading}>YouTube Sign-In</Text>
            <Button
              isIconOnly
              variant="secondary"
              size="sm"
              accessibilityLabel="Close"
              onPress={handleClose}
            >
              <X size={16} color={ink.text} strokeWidth={2} />
            </Button>
          </View>
          <Text style={ui.text}>
            In the Android app, YouTube Sign-In runs inside the app WebView. On web, sign in on
            youtube.com in your browser.
          </Text>
          {error ? <ErrorText>{error}</ErrorText> : null}
          <View style={ui.wrap}>
            <Action
              title="Open YouTube"
              primary
              icon={<ExternalLink size={14} color={ink.black} strokeWidth={1.85} />}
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

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: ink.panel,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: ink.lineStrong,
    padding: 18,
    gap: 14,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
});
