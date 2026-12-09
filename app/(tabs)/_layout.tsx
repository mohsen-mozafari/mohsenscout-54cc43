import { Tabs } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { LiquidGlassTabBar } from '@/components/scout/LiquidGlassTabBar';
import { ink } from '@/lib/scout/theme';

const views = [
  { name: 'index', title: 'Space', label: 'Space News' },
  { name: 'youtube-news', title: 'Watch', label: 'YouTube News' },
  { name: 'youtube-search', title: 'Search', label: 'YouTube Search' },
  { name: 'library', title: 'Library', label: 'Research Library' },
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
          freezeOnBlur: true,
          sceneStyle: { backgroundColor: ink.bg },
        }}
      >
        {views.map(({ name, title, label }) => (
          <Tabs.Screen
            key={name}
            name={name}
            options={{
              title,
              tabBarAccessibilityLabel: label,
            }}
          />
        ))}
      </Tabs>
    </>
  );
}
