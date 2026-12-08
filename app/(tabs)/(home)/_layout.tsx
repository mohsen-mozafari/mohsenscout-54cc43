import { Stack } from 'expo-router';
import { useThemeColor } from 'heroui-native';

export default function HomeLayout() {
  const [background, foreground] = useThemeColor(['background', 'foreground']);

  return (
    <Stack
      screenOptions={{
        headerStyle: { backgroundColor: background },
        headerTintColor: foreground,
        headerTitleStyle: { color: foreground },
        headerShadowVisible: false,
        contentStyle: { backgroundColor: background },
      }}
    />
  );
}
