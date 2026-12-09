import { BlurView } from 'expo-blur';
import { Bookmark, Orbit, Search, Tv } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ink } from '@/lib/scout/theme';

interface TabRoute {
  key: string;
  name: string;
  params?: object;
}

interface TabDescriptor {
  options: {
    tabBarLabel?: unknown;
    title?: string;
    tabBarAccessibilityLabel?: string;
  };
}

interface TabBarProps {
  state: {
    index: number;
    routes: TabRoute[];
  };
  descriptors: Record<string, TabDescriptor>;
  emitter?: {
    emit: (event: {
      type: 'tabPress' | 'tabLongPress';
      target?: string;
      canPreventDefault?: boolean;
    }) => unknown;
  };
  navigateToTab?: (routeKey: string) => void;
  navigation?: {
    emit: (event: {
      type: 'tabPress' | 'tabLongPress';
      target: string;
      canPreventDefault?: boolean;
    }) => { defaultPrevented?: boolean };
    navigate: (name: string, params?: object) => void;
  };
}

const HORIZONTAL_PADDING = 5;

function TabIcon({ name, color, focused }: { name: string; color: string; focused: boolean }) {
  const strokeWidth = focused ? 2.1 : 1.75;
  const size = 19;
  if (name === 'youtube-news') return <Tv size={size} color={color} strokeWidth={strokeWidth} />;
  if (name === 'youtube-search') return <Search size={size} color={color} strokeWidth={strokeWidth} />;
  if (name === 'library') return <Bookmark size={size} color={color} strokeWidth={strokeWidth} />;
  return <Orbit size={size} color={color} strokeWidth={strokeWidth} />;
}

export function LiquidGlassTabBar({
  state,
  descriptors,
  emitter,
  navigateToTab,
  navigation,
}: TabBarProps) {
  const insets = useSafeAreaInsets();
  const [innerWidth, setInnerWidth] = useState(0);
  const count = state.routes.length || 1;
  const tabWidth = innerWidth > 0 ? innerWidth / count : 0;

  const activeX = useSharedValue(0);

  useEffect(() => {
    if (tabWidth > 0) {
      activeX.value = withTiming(state.index * tabWidth, { duration: 220 });
    }
  }, [activeX, state.index, tabWidth]);

  const pillStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: activeX.value }],
  }));

  const bottomOffset = Math.max(insets.bottom, 10);

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.outer,
        {
          bottom: bottomOffset,
          paddingLeft: Math.max(insets.left, 14),
          paddingRight: Math.max(insets.right, 14),
        },
      ]}
    >
      <View style={styles.shadowShell}>
        <View
          className={
            Platform.OS === 'web'
              ? 'backdrop-blur-2xl backdrop-saturate-150'
              : undefined
          }
          style={styles.glassCapsule}
        >
          {Platform.OS !== 'web' && (
            <BlurView
              intensity={48}
              tint="dark"
              experimentalBlurMethod="dimezisBlurView"
              style={StyleSheet.absoluteFill}
            />
          )}

          {/* Flat translucent liquid-glass tint layer (no 3D bevel or specular ridge) */}
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              {
                backgroundColor:
                  Platform.OS === 'web' ? 'rgba(10, 14, 22, 0.84)' : 'rgba(10, 14, 22, 0.68)',
              },
            ]}
          />

          <View
            style={styles.row}
            onLayout={(event) => {
              const width = event.nativeEvent.layout.width - HORIZONTAL_PADDING * 2;
              if (width > 0 && Math.abs(width - innerWidth) > 1) {
                setInnerWidth(width);
              }
            }}
          >
            {tabWidth > 0 && (
              <Animated.View
                pointerEvents="none"
                style={[styles.activePill, { width: tabWidth }, pillStyle]}
              />
            )}

            {state.routes.map((route, index) => {
              const { options } = descriptors[route.key];
              const isFocused = state.index === index;
              const rawLabel =
                typeof options.tabBarLabel === 'string'
                  ? options.tabBarLabel
                  : typeof options.title === 'string'
                    ? options.title
                    : route.name;
              const color = isFocused ? ink.accent : 'rgba(205, 218, 240, 0.66)';

              const onPress = () => {
                const event = emitter
                  ? emitter.emit({
                      type: 'tabPress',
                      target: route.key,
                      canPreventDefault: true,
                    })
                  : navigation?.emit({
                      type: 'tabPress',
                      target: route.key,
                      canPreventDefault: true,
                    });
                const prevented = Boolean(
                  event &&
                    typeof event === 'object' &&
                    'defaultPrevented' in event &&
                    event.defaultPrevented === true,
                );
                if (!isFocused && !prevented) {
                  if (navigateToTab) {
                    navigateToTab(route.key);
                  } else {
                    navigation?.navigate(route.name, route.params);
                  }
                }
              };

              const onLongPress = () => {
                if (emitter) {
                  emitter.emit({
                    type: 'tabLongPress',
                    target: route.key,
                  });
                } else {
                  navigation?.emit({
                    type: 'tabLongPress',
                    target: route.key,
                  });
                }
              };

              return (
                <Pressable
                  key={route.key}
                  accessibilityRole="button"
                  accessibilityState={isFocused ? { selected: true } : {}}
                  accessibilityLabel={options.tabBarAccessibilityLabel ?? rawLabel}
                  onPress={onPress}
                  onLongPress={onLongPress}
                  style={styles.tab}
                >
                  <TabIcon name={route.name} color={color} focused={isFocused} />
                  <Text
                    numberOfLines={1}
                    maxFontSizeMultiplier={1.15}
                    style={[
                      styles.label,
                      {
                        color,
                        fontWeight: isFocused ? '700' : '500',
                      },
                    ]}
                  >
                    {rawLabel}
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
  outer: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    zIndex: 40,
  },
  shadowShell: {
    width: '100%',
    maxWidth: 460,
    borderRadius: 26,
    ...Platform.select({
      ios: {
        shadowColor: '#000000',
        shadowOpacity: 0.35,
        shadowRadius: 16,
        shadowOffset: { width: 0, height: 6 },
      },
      android: {
        elevation: 8,
      },
      web: {
        boxShadow: '0 8px 24px rgba(0, 0, 0, 0.45)',
      },
    }),
  },
  glassCapsule: {
    borderRadius: 26,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: 'rgba(180, 210, 255, 0.14)',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: HORIZONTAL_PADDING,
    paddingVertical: 5,
    minHeight: 60,
    position: 'relative',
  },
  activePill: {
    position: 'absolute',
    left: HORIZONTAL_PADDING,
    top: 5,
    bottom: 5,
    borderRadius: 20,
    backgroundColor: 'rgba(125, 211, 252, 0.15)',
    borderWidth: 1,
    borderColor: 'rgba(125, 211, 252, 0.28)',
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingVertical: 6,
    paddingHorizontal: 4,
    zIndex: 2,
  },
  label: {
    fontSize: 11,
    letterSpacing: -0.1,
  },
});
