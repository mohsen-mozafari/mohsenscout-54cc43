import { useRouter, type Tabs } from 'expo-router';
import { BlurView } from 'expo-blur';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { Bookmark, CirclePlay, Search, Telescope } from 'lucide-react-native';
import { useEffect, useState, type ComponentProps } from 'react';
import { Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ink } from '@/lib/scout/theme';

type TabBarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0];

const tabMeta: Record<string, { label: string; compact: string; icon: typeof Telescope }> = {
  index: { label: 'Space', compact: 'Space', icon: Telescope },
  'youtube-news': { label: 'YT News', compact: 'YT News', icon: CirclePlay },
  'youtube-search': { label: 'Search', compact: 'Search', icon: Search },
  library: { label: 'Library', compact: 'Library', icon: Bookmark },
};

const PADDING = 5;

export function LiquidGlassTabBar({ state, descriptors }: TabBarProps) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const reducedMotion = useReducedMotion();
  const [innerWidth, setInnerWidth] = useState(0);

  const count = state.routes.length;
  const slotWidth = innerWidth > 0 && count > 0 ? (innerWidth - PADDING * 2) / count : 0;
  const translateX = useSharedValue(0);

  useEffect(() => {
    if (slotWidth <= 0) return;
    const target = state.index * slotWidth;
    translateX.value = reducedMotion
      ? target
      : withTiming(target, { duration: 240, easing: Easing.out(Easing.cubic) });
  }, [state.index, slotWidth, reducedMotion, translateX]);

  const indicatorStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: translateX.value }],
  }));

  const bottomOffset = Math.max(insets.bottom, 12);

  return (
    <View pointerEvents="box-none" style={[styles.dock, { bottom: bottomOffset }]}>
      <View style={styles.shadowShell}>
        <View
          className="web:backdrop-blur-2xl web:backdrop-saturate-150"
          style={styles.glassCapsule}
          onLayout={(event) => {
            const nextWidth = event.nativeEvent.layout.width;
            if (nextWidth !== innerWidth) setInnerWidth(nextWidth);
          }}
        >
          {Platform.OS !== 'web' && (
            <BlurView
              intensity={68}
              tint="dark"
              experimentalBlurMethod="dimezisBlurView"
              style={StyleSheet.absoluteFill}
            />
          )}
          <LinearGradient
            colors={[
              'rgba(255, 255, 255, 0.14)',
              'rgba(14, 22, 38, 0.62)',
              'rgba(105, 223, 239, 0.08)',
            ]}
            locations={[0, 0.45, 1]}
            start={{ x: 0.5, y: 0 }}
            end={{ x: 0.5, y: 1 }}
            style={StyleSheet.absoluteFill}
          />
          <View pointerEvents="none" style={styles.topSpecular} />

          {slotWidth > 0 && (
            <Animated.View
              pointerEvents="none"
              style={[styles.activeLens, { width: slotWidth, left: PADDING }, indicatorStyle]}
            >
              <LinearGradient
                colors={['rgba(125, 236, 250, 0.24)', 'rgba(255, 255, 255, 0.07)']}
                start={{ x: 0.5, y: 0 }}
                end={{ x: 0.5, y: 1 }}
                style={StyleSheet.absoluteFill}
              />
            </Animated.View>
          )}

          <View style={styles.row}>
            {state.routes.map((route, index) => {
              const descriptor = descriptors[route.key];
              const isFocused = state.index === index;
              const meta = tabMeta[route.name] ?? {
                label: descriptor?.options.title ?? route.name,
                compact: descriptor?.options.title ?? route.name,
                icon: Telescope,
              };
              const Icon = meta.icon;
              const labelText = width < 360 ? meta.compact : meta.label;

              const onPress = () => {
                if (!isFocused) {
                  void Haptics.selectionAsync();
                  const href =
                    route.name === 'index'
                      ? '/'
                      : route.name === 'youtube-news'
                        ? '/youtube-news'
                        : route.name === 'youtube-search'
                          ? '/youtube-search'
                          : '/library';
                  router.navigate(href);
                }
              };

              return (
                <Pressable
                  key={route.key}
                  accessibilityRole="tab"
                  accessibilityState={isFocused ? { selected: true } : {}}
                  accessibilityLabel={descriptor?.options.tabBarAccessibilityLabel ?? meta.label}
                  onPress={onPress}
                  style={({ pressed }) => [styles.item, pressed && styles.itemPressed]}
                >
                  <Icon
                    size={21}
                    strokeWidth={isFocused ? 2 : 1.7}
                    color={isFocused ? ink.accent : 'rgba(209, 221, 242, 0.68)'}
                  />
                  <Text
                    numberOfLines={1}
                    maxFontSizeMultiplier={1.1}
                    style={[styles.label, isFocused ? styles.labelActive : styles.labelInactive]}
                  >
                    {labelText}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  dock: {
    position: 'absolute',
    left: 16,
    right: 16,
    alignItems: 'center',
  },
  shadowShell: {
    width: '100%',
    maxWidth: 420,
    borderRadius: 32,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 14 },
    shadowOpacity: 0.52,
    shadowRadius: 26,
    elevation: 18,
  },
  glassCapsule: {
    width: '100%',
    borderRadius: 32,
    overflow: 'hidden',
    backgroundColor: Platform.OS === 'web' ? 'rgba(13, 21, 36, 0.72)' : 'rgba(12, 20, 34, 0.45)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.17)',
    padding: PADDING,
  },
  topSpecular: {
    position: 'absolute',
    top: 0,
    left: 24,
    right: 24,
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.28)',
  },
  activeLens: {
    position: 'absolute',
    top: PADDING,
    bottom: PADDING,
    borderRadius: 27,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(133, 236, 250, 0.34)',
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  item: {
    flex: 1,
    minHeight: 54,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingHorizontal: 4,
    borderRadius: 27,
  },
  itemPressed: {
    opacity: 0.78,
  },
  label: {
    fontSize: 11,
    textAlign: 'center',
    letterSpacing: 0.1,
  },
  labelActive: {
    color: '#f4f9ff',
    fontWeight: '700',
  },
  labelInactive: {
    color: 'rgba(209, 221, 242, 0.68)',
    fontWeight: '500',
  },
});
