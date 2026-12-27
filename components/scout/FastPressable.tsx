import { memo, type ReactNode } from 'react';
import {
  Pressable,
  StyleSheet,
  type GestureResponderEvent,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { recordException } from '@/lib/scout/crash-log';

export interface FastPressableProps extends Omit<PressableProps, 'style' | 'children'> {
  children?: ReactNode;
  style?: StyleProp<ViewStyle> | ((state: { pressed: boolean }) => StyleProp<ViewStyle>);
  isDisabled?: boolean;
  pressedOpacity?: number;
  pressedScale?: number;
}

const DEFAULT_PRESSED_OPACITY = 0.72;

/**
 * Lightweight native Pressable with crash-safe tactile feedback for dense Android Fabric screens.
 * Uses 'use no memo' to opt out of React Compiler wrapper generation, avoids backfaceVisibility
 * and press-time transform mutations inside Uniwind's nested Pressable style wrapper, merges
 * accessibilityState.disabled, and isolates handler exceptions so a single tap never exits the app.
 */
export const FastPressable = memo(function FastPressable({
  children,
  style,
  disabled,
  isDisabled,
  accessibilityState,
  pressedOpacity = DEFAULT_PRESSED_OPACITY,
  // Kept for backwards API compatibility; press-time scale transforms are intentionally skipped
  // on Android Fabric to avoid Uniwind nested style-array mutation crashes.
  pressedScale: _pressedScale,
  onPress,
  onPressIn,
  onPressOut,
  ...rest
}: FastPressableProps) {
  'use no memo';

  const effectivelyDisabled = Boolean(disabled || isDisabled);
  const mergedAccessibilityState = accessibilityState
    ? {
        ...accessibilityState,
        disabled: effectivelyDisabled || Boolean(accessibilityState.disabled),
      }
    : { disabled: effectivelyDisabled };

  const handlePress = (event: GestureResponderEvent) => {
    if (effectivelyDisabled || !onPress) return;
    try {
      onPress(event);
    } catch (err) {
      recordException('runtime', err, 'Studio button press failed');
    }
  };

  const handlePressIn = (event: GestureResponderEvent) => {
    if (effectivelyDisabled || !onPressIn) return;
    try {
      onPressIn(event);
    } catch (err) {
      recordException('runtime', err, 'Studio button pressIn failed');
    }
  };

  const handlePressOut = (event: GestureResponderEvent) => {
    if (effectivelyDisabled || !onPressOut) return;
    try {
      onPressOut(event);
    } catch (err) {
      recordException('runtime', err, 'Studio button pressOut failed');
    }
  };

  return (
    <Pressable
      {...rest}
      disabled={effectivelyDisabled}
      accessibilityState={mergedAccessibilityState}
      onPress={onPress ? handlePress : undefined}
      onPressIn={onPressIn ? handlePressIn : undefined}
      onPressOut={onPressOut ? handlePressOut : undefined}
      style={
        typeof style === 'function'
          ? (state) => {
              const baseStyle = style(state);
              if (effectivelyDisabled) {
                return [baseStyle, styles.disabled];
              }
              if (!state.pressed) {
                return baseStyle;
              }
              return [
                baseStyle,
                pressedOpacity === DEFAULT_PRESSED_OPACITY
                  ? styles.pressed
                  : { opacity: pressedOpacity },
              ];
            }
          : (state) => {
              if (effectivelyDisabled) {
                return [style, styles.disabled];
              }
              if (!state.pressed) {
                return style;
              }
              return [
                style,
                pressedOpacity === DEFAULT_PRESSED_OPACITY
                  ? styles.pressed
                  : { opacity: pressedOpacity },
              ];
            }
      }
    >
      {children}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  pressed: {
    opacity: DEFAULT_PRESSED_OPACITY,
  },
  disabled: {
    opacity: 0.45,
  },
});
