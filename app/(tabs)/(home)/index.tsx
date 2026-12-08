import { useState } from 'react';
import { router, Stack } from 'expo-router';
import { Button, Typography } from 'heroui-native';
import { View } from 'react-native';

import { Screen } from '@/components/ui/Screen';
import { Sheet } from '@/components/ui/Sheet';

export default function Home() {
  return <ScreenContent />;
}

function ScreenContent() {
  const [aboutOpen, setAboutOpen] = useState(false);

  return (
    <Screen>
      <Stack.Screen
        options={{
          title: 'Home',
        }}
      />
      <View className="flex-1 items-center justify-center gap-6 px-6">
        <View className="gap-4">
          <Typography.Heading type="h2" align="center">
            Welcome to Your App
          </Typography.Heading>
          <Typography.Paragraph align="center" color="muted">
            This is your starting point. Start building something amazing!
          </Typography.Paragraph>
        </View>
        <View className="gap-3">
          <Button variant="secondary" onPress={() => setAboutOpen(true)}>
            About this app
          </Button>
          <Button variant="secondary" onPress={() => router.push('/feedback')}>
            Send feedback
          </Button>
        </View>
      </View>

      <Sheet isPresented={aboutOpen} onDismiss={() => setAboutOpen(false)}>
        <Sheet.Header title="About this app" description="Your starting point, built with Bilt." />
        <Sheet.Body>
          <Typography.Paragraph>
            Tell Bilt what you want to build, and it turns the idea into screens, navigation and
            data.
          </Typography.Paragraph>
        </Sheet.Body>
        <Sheet.Footer>
          <Button onPress={() => setAboutOpen(false)}>Start building</Button>
        </Sheet.Footer>
      </Sheet>
    </Screen>
  );
}
