import { memo, type ReactNode } from 'react';
import {
  Pressable,
  StyleSheet,
  type PressableProps,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

export interface FastPressableProps extends Omit<PressableProps, 'style' | 'children'> {
  children?: ReactNode;
  style?: StyleProp<ViewStyle> | ((state: { pressed: boolean }) => StyleProp<ViewStyle>);
  isDisabled?: boolean;
  pressedOpacity?: number;
  pressedScale?: number;
}

/**
 * Lightweight native Pressable with instant tactile feedback.
 * Avoids allocating Reanimated shared values and UI-thread worklets per chip/button
 * inside dense multi-tab workspaces like ProjectPromptStudio.
 */
export const FastPressable = memo(function FastPressable({
  children,
  style,
  disabled,
  isDisabled,
  pressedOpacity = 0.72,
  pressedScale = 0.985,
  ...rest
}: FastPressableProps) {
  const effectivelyDisabled = Boolean(disabled || isDisabled);

  return (
    <Pressable
      {...rest}
      disabled={effectivelyDisabled}
      style={(state) => {
        const baseStyle = typeof style === 'function' ? style(state) : style;
        if (!state.pressed || effectivelyDisabled) {
          return baseStyle;
        }
        return [
          baseStyle,
          {
            opacity: pressedOpacity,
            transform: [{ scale: pressedScale }],
          },
          styles.pressed,
        ];
      }}
    >
      {children}
    </Pressable>
  );
});

const styles = StyleSheet.create({
  pressed: {
    backfaceVisibility: 'hidden',
  },
});
