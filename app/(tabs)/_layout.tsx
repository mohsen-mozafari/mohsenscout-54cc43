import { Tabs } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { LiquidGlassTabBar } from '@/components/scout/LiquidGlassTabBar';
import { ink } from '@/lib/scout/theme';

const views = [
  { name: 'index', title: 'Space News' },
  { name: 'youtube-news', title: 'YouTube News' },
  { name: 'youtube-search', title: 'YouTube Search' },
  { name: 'library', title: 'Library' },
];

export default function TabLayout() {
  return (
    <>
      <StatusBar style="light" />
      <Tabs
        backBehavior="history"
        tabBar={(props) => <LiquidGlassTabBar {...props} />}
        screenOptions={{
          headerShown: false,
          sceneStyle: { backgroundColor: ink.bg },
        }}
      >
        {views.map(({ name, title }) => (
          <Tabs.Screen
            key={name}
            name={name}
            options={{
              title,
              tabBarAccessibilityLabel: title,
            }}
          />
        ))}
      </Tabs>
    </>
  );
}
