import { Tabs } from 'expo-router';
import { Text, useWindowDimensions } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Bookmark, CirclePlay, Search, Telescope } from 'lucide-react-native';
import { ink } from '@/lib/scout/theme';
import { selection } from '@/components/scout/DeskUI';

const views = [
  { name: 'index', title: 'Space News', icon: Telescope },
  { name: 'youtube-news', title: 'YouTube News', icon: CirclePlay },
  { name: 'youtube-search', title: 'YouTube Search', icon: Search },
  { name: 'library', title: 'Library', icon: Bookmark },
];
export default function TabLayout() {
  const { width } = useWindowDimensions();
  return (
    <>
      <StatusBar style="light" />
      <Tabs
        backBehavior="history"
        screenOptions={{
          headerShown: false,
          sceneStyle: { backgroundColor: ink.bg },
          tabBarLabelPosition: 'below-icon',
          tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
          tabBarStyle: {
            backgroundColor: ink.panel,
            borderTopColor: ink.line,
            shadowColor: ink.bg,
            shadowRadius: 0,
            shadowOpacity: 0,
            elevation: 0,
          },
          tabBarActiveTintColor: ink.accent,
          tabBarInactiveTintColor: ink.secondary,
        }}
      >
        {views.map(({ name, title, icon: Icon }) => (
          <Tabs.Screen
            key={name}
            name={name}
            options={{
              title,
              tabBarAccessibilityLabel: title,
              tabBarLabel: ({ color }) => (
                <Text
                  numberOfLines={1}
                  maxFontSizeMultiplier={1.1}
                  style={{ color, fontSize: 11, fontWeight: '600', textAlign: 'center' }}
                >
                  {width < 380 && name === 'youtube-news'
                    ? 'YT News'
                    : width < 380 && name === 'youtube-search'
                      ? 'Search'
                      : title}
                </Text>
              ),
              tabBarIcon: ({ color, size }) => (
                <Icon color={color} size={size ?? 22} strokeWidth={1.75} />
              ),
            }}
            listeners={({ navigation }) => ({
              tabPress: () => {
                if (!navigation.isFocused()) selection();
              },
            })}
          />
        ))}
      </Tabs>
    </>
  );
}
