import { StyleSheet, type ImageStyle, type TextStyle, type ViewStyle } from 'react-native';
import { useResearch } from './research-store';
import { getScoutPalette, type ScoutPalette, type ScoutThemeMode } from './theme';

type StyleEntry = ViewStyle | TextStyle | ImageStyle;
type NamedStyles<T> = { [P in keyof T]: StyleEntry };

export function useThemeMode(): ScoutThemeMode {
  return useResearch((state) => state.themeMode);
}

export function useScoutPalette(): ScoutPalette {
  const mode = useThemeMode();
  return getScoutPalette(mode);
}

export function createThemedStyles<T extends NamedStyles<T> | NamedStyles<Record<string, StyleEntry>>>(
  factory: (palette: ScoutPalette) => T,
) {
  const cache = new Map<ScoutThemeMode, T>();
  return (mode: ScoutThemeMode): T => {
    let cached = cache.get(mode);
    if (!cached) {
      cached = StyleSheet.create(factory(getScoutPalette(mode)));
      cache.set(mode, cached);
    }
    return cached;
  };
}
