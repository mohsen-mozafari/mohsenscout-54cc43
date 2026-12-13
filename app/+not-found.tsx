import { router, Stack } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { ArrowLeft, Compass } from 'lucide-react-native';
import { StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from '@/components/ui/primitives/SafeAreaView';
import { ink } from '@/lib/scout/theme';

export default function NotFoundScreen() {
  return (
    <>
      <Stack.Screen
        options={{
          title: 'Page not found',
          headerStyle: { backgroundColor: ink.bg },
          headerTintColor: ink.text,
          headerShadowVisible: false,
        }}
      />
      <SafeAreaView style={styles.screen} edges={['top', 'bottom', 'left', 'right']}>
        <View style={styles.card}>
          <View style={styles.iconWrap}>
            <Compass size={26} color={ink.accent} strokeWidth={1.8} />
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
            <ArrowLeft size={15} color={ink.black} strokeWidth={2.2} />
            <Text style={styles.buttonText}>Back to Space News</Text>
          </PressableFeedback>
        </View>
      </SafeAreaView>
    </>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: ink.bg,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: ink.panel,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: ink.line,
    padding: 22,
    alignItems: 'center',
    gap: 12,
  },
  iconWrap: {
    width: 48,
    height: 48,
    borderRadius: 14,
    backgroundColor: ink.accentSoft,
    borderWidth: 1,
    borderColor: ink.accentBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    color: ink.text,
    fontSize: 18,
    fontWeight: '700',
    textAlign: 'center',
  },
  body: {
    color: ink.secondary,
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
    backgroundColor: ink.accent,
  },
  buttonText: {
    color: ink.black,
    fontSize: 13.5,
    fontWeight: '700',
  },
});
