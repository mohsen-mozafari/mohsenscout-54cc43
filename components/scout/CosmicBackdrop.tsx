import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { useResearch } from '@/lib/scout/research-store';
import { ink } from '@/lib/scout/theme';

const STARS = [
  { x: 26, y: 34, r: 1.1, o: 0.42 },
  { x: 92, y: 18, r: 0.8, o: 0.3 },
  { x: 164, y: 52, r: 1.2, o: 0.48 },
  { x: 238, y: 24, r: 0.9, o: 0.35 },
  { x: 312, y: 44, r: 1.3, o: 0.44 },
  { x: 374, y: 20, r: 0.8, o: 0.28 },
  { x: 58, y: 112, r: 0.9, o: 0.26 },
  { x: 196, y: 132, r: 1.0, o: 0.32 },
  { x: 342, y: 108, r: 0.9, o: 0.28 },
  { x: 122, y: 186, r: 0.8, o: 0.22 },
  { x: 288, y: 174, r: 1.1, o: 0.26 },
] as const;

export function CosmicBackdrop() {
  const themeMode = useResearch((s) => s.themeMode);

  if (themeMode === 'obsidian') {
    return <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: ink.bgObsidian }]} />;
  }

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <LinearGradient
        colors={['#081024', '#050814', ink.bg]}
        locations={[0, 0.38, 1]}
        start={{ x: 0.15, y: 0 }}
        end={{ x: 0.85, y: 0.9 }}
        style={StyleSheet.absoluteFill}
      />
      <LinearGradient
        colors={['rgba(114, 230, 255, 0.075)', 'rgba(155, 140, 255, 0.045)', 'transparent']}
        locations={[0, 0.45, 1]}
        start={{ x: 0.85, y: 0 }}
        end={{ x: 0.2, y: 0.45 }}
        style={styles.nebulaBand}
      />
      <Svg
        viewBox="0 0 400 220"
        preserveAspectRatio="xMidYMin slice"
        style={styles.orbitalSvg}
      >
        {/* Subtle observatory orbital arcs */}
        <Path
          d="M -40 165 Q 190 20 440 115"
          fill="none"
          stroke="rgba(114, 230, 255, 0.085)"
          strokeWidth={1}
        />
        <Path
          d="M -20 198 Q 210 68 430 156"
          fill="none"
          stroke="rgba(155, 140, 255, 0.065)"
          strokeWidth={0.85}
          strokeDasharray="3 6"
        />
        <Circle
          cx={318}
          cy={82}
          r={2.4}
          fill="rgba(114, 230, 255, 0.42)"
        />
        {STARS.map((star) => (
          <Circle
            key={`${star.x}-${star.y}-${star.r}`}
            cx={star.x}
            cy={star.y}
            r={star.r}
            fill={`rgba(232, 244, 255, ${star.o})`}
          />
        ))}
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  nebulaBand: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 300,
  },
  orbitalSvg: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    width: '100%',
    height: 220,
  },
});
