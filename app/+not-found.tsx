import { router, Stack } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { ArrowLeft, ArrowRight, Compass } from 'lucide-react-native';
import { I18nManager, Text, View } from 'react-native';
import { CosmicBackdrop } from '@/components/scout/CosmicBackdrop';
import { SafeAreaView } from '@/components/ui/primitives/SafeAreaView';
import { createThemedStyles, useScoutPalette } from '@/lib/scout/use-theme';

export default function NotFoundScreen() {
  const palette = useScoutPalette();
  const styles = getStyles(palette.mode);
  const BackIcon = I18nManager.isRTL ? ArrowRight : ArrowLeft;

  return (
    <>
      <Stack.Screen
        options={{
          title: 'Page not found',
          headerStyle: { backgroundColor: palette.bg },
          headerTintColor: palette.text,
          headerShadowVisible: false,
        }}
      />
      <View style={styles.root}>
        <CosmicBackdrop />
        <SafeAreaView style={styles.screen} edges={['top', 'bottom', 'left', 'right']}>
          <View style={styles.card}>
            <View style={styles.iconWrap}>
              <Compass size={26} color={palette.accent} strokeWidth={1.8} />
            </View>
            <Text style={styles.title}>This route does not exist</Text>
            <Text style={styles.body}>
              The link or destination could not be resolved inside MOHSEN SCOUT. Return to Space News
              to continue reading.
            </Text>
            <PressableFeedback
              accessibilityRole="button"
              accessibilityLabel="Return to Space News"
              onPress={() => router.replace('/')}
              style={styles.button}
            >
              <BackIcon size={15} color={palette.black} strokeWidth={2.2} />
              <Text style={styles.buttonText}>Back to Space News</Text>
            </PressableFeedback>
          </View>
        </SafeAreaView>
      </View>
    </>
  );
}

const getStyles = createThemedStyles((p) => ({
  root: {
    flex: 1,
    backgroundColor: p.bg,
  },
  screen: {
    flex: 1,
    backgroundColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: p.panel,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: p.line,
    borderTopColor: p.specular,
    padding: 22,
    alignItems: 'center',
    gap: 12,
  },
  iconWrap: {
    width: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: p.accentSoft,
    borderWidth: 1,
    borderColor: p.accentBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    color: p.text,
    fontSize: 18,
    fontWeight: '700',
    textAlign: 'center',
  },
  body: {
    color: p.secondary,
    fontSize: 13.5,
    lineHeight: 20,
    textAlign: 'center',
  },
  button: {
    marginTop: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 16,
    paddingVertical: 11,
    borderRadius: 12,
    backgroundColor: p.accent,
  },
  buttonText: {
    color: p.black,
    fontSize: 13.5,
    fontWeight: '700',
  },
}));
