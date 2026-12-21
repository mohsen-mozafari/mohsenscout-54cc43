import { Tabs, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useMemo } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { scheduleOnRN } from 'react-native-worklets';
import { CosmicBackdrop } from '@/components/scout/CosmicBackdrop';
import { LiquidGlassTabBar } from '@/components/scout/LiquidGlassTabBar';
import { isTabSwipeSuppressed, markUiBusy, setActiveDesk } from '@/lib/scout/scheduler';
import { useScoutPalette } from '@/lib/scout/use-theme';

const views = [
  { name: 'index', href: '/', title: 'Space', label: 'Space News' },
  { name: 'youtube-news', href: '/youtube-news', title: 'YT News', label: 'YouTube News' },
  {
    name: 'opportunity-radar',
    href: '/opportunity-radar',
    title: 'Radar',
    label: 'Opportunity Radar',
  },
  { name: 'library', href: '/library', title: 'Projects', label: 'Projects & Prompt Brain' },
  { name: 'youtube-search', href: '/youtube-search', title: 'YouTube', label: 'YouTube Search' },
] as const;

let currentTabIndex = 0;

function createTabSwipeGesture(onDelta: (delta: number) => void) {
  return Gesture.Pan()
    .activeOffsetX([-96, 96])
    .failOffsetY([-10, 10])
    .minDistance(64)
    .onEnd((event) => {
      'worklet';
      if (Math.abs(event.translationY) > Math.abs(event.translationX) * 0.35) return;
      if (event.translationX <= -120 || (event.translationX <= -72 && event.velocityX <= -1000)) {
        scheduleOnRN(onDelta, 1);
      } else if (
        event.translationX >= 120 ||
        (event.translationX >= 72 && event.velocityX >= 1000)
      ) {
        scheduleOnRN(onDelta, -1);
      }
    });
}

export default function TabLayout() {
  const router = useRouter();
  const segments: readonly string[] = useSegments();
  const palette = useScoutPalette();

  const tabSegment = segments[1] ?? 'index';
  const foundIndex = views.findIndex((view) => view.name === tabSegment);
  const activeIndex = foundIndex >= 0 ? foundIndex : 0;

  useEffect(() => {
    currentTabIndex = activeIndex;
    const scope =
      tabSegment === 'index' ? 'space' : tabSegment === 'youtube-news' ? 'youtube' : 'other';
    setActiveDesk(scope);
  }, [activeIndex, tabSegment]);

  // Keep gesture callback identity 100% stable across tab switches so GestureDetector
  // never tears down and recreates its native Pan recognizer on navigation.
  const switchTabByDelta = useCallback(
    (delta: number) => {
      if (isTabSwipeSuppressed()) return;
      const nextIndex = currentTabIndex + delta;
      if (nextIndex < 0 || nextIndex >= views.length) return;
      const target = views[nextIndex];
      if (!target) return;
      markUiBusy(320);
      router.navigate(target.href);
    },
    [router],
  );

  const swipeGesture = useMemo(() => createTabSwipeGesture(switchTabByDelta), [switchTabByDelta]);

  return (
    <View style={[styles.root, { backgroundColor: palette.bg }]}>
      <StatusBar style="light" />
      <CosmicBackdrop />
      <GestureDetector gesture={swipeGesture}>
        <View style={styles.tabsHost}>
          <Tabs
            backBehavior="history"
            tabBar={(props) => <LiquidGlassTabBar {...props} />}
            screenOptions={({ route }) => ({
              headerShown: false,
              lazy: false,
              freezeOnBlur: Platform.OS !== 'web',
              sceneStyle: {
                backgroundColor: 'transparent',
                ...(Platform.OS === 'web' && route.name !== tabSegment
                  ? { display: 'none' }
                  : null),
              },
            })}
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
        </View>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  tabsHost: {
    flex: 1,
    backgroundColor: 'transparent',
  },
});
