import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { useResearch } from '@/lib/scout/research-store';
import { ink } from '@/lib/scout/theme';

const STARS = [
  { x: 26, y: 28, r: 1.1, o: 0.44 },
  { x: 92, y: 16, r: 0.85, o: 0.34 },
  { x: 164, y: 46, r: 1.2, o: 0.48 },
  { x: 238, y: 22, r: 0.9, o: 0.38 },
  { x: 312, y: 40, r: 1.3, o: 0.44 },
  { x: 374, y: 18, r: 0.8, o: 0.3 },
  { x: 58, y: 102, r: 0.9, o: 0.26 },
  { x: 196, y: 122, r: 1.0, o: 0.28 },
  { x: 342, y: 98, r: 0.9, o: 0.24 },
  { x: 122, y: 164, r: 0.8, o: 0.16 },
  { x: 288, y: 158, r: 1.0, o: 0.18 },
  { x: 74, y: 204, r: 0.75, o: 0.1 },
  { x: 244, y: 214, r: 0.8, o: 0.08 },
] as const;

export function CosmicBackdrop() {
  const themeMode = useResearch((s) => s.themeMode);

  if (themeMode === 'obsidian') {
    return (
      <View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { backgroundColor: ink.bgObsidian }]}
      />
    );
  }

  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.base]}>
      {/* Deep space top that gradually dissolves into pure AMOLED black (#000000) */}
      <LinearGradient
        colors={['#0b1630', '#060c1c', '#02050d', '#000000', '#000000']}
        locations={[0, 0.22, 0.44, 0.68, 1]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={StyleSheet.absoluteFill}
      />

      {/* Soft cosmic nebula glow at the top, fading smoothly to transparent */}
      <LinearGradient
        colors={[
          'rgba(114, 230, 255, 0.095)',
          'rgba(155, 140, 255, 0.05)',
          'rgba(12, 22, 48, 0.018)',
          'transparent',
        ]}
        locations={[0, 0.34, 0.72, 1]}
        start={{ x: 0.75, y: 0 }}
        end={{ x: 0.45, y: 1 }}
        style={styles.nebulaBand}
      />

      {/* Observatory orbital arcs & starfield in the upper region */}
      <Svg
        viewBox="0 0 400 240"
        preserveAspectRatio="xMidYMin slice"
        style={styles.orbitalSvg}
      >
        <Path
          d="M -40 165 Q 190 20 440 115"
          fill="none"
          stroke="rgba(114, 230, 255, 0.085)"
          strokeWidth={1}
        />
        <Path
          d="M -20 198 Q 210 68 430 156"
          fill="none"
          stroke="rgba(155, 140, 255, 0.06)"
          strokeWidth={0.85}
          strokeDasharray="3 6"
        />
        <Circle cx={318} cy={82} r={2.3} fill="rgba(114, 230, 255, 0.42)" />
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

      {/* Smooth veil over the lower half of the upper sky so stars/orbits melt into AMOLED black */}
      <LinearGradient
        colors={['transparent', 'rgba(0, 0, 0, 0.42)', '#000000']}
        locations={[0, 0.58, 1]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={styles.amoledDissolve}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  base: {
    backgroundColor: '#000000',
  },
  nebulaBand: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 360,
  },
  orbitalSvg: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    width: '100%',
    height: 240,
  },
  amoledDissolve: {
    position: 'absolute',
    top: 150,
    left: 0,
    right: 0,
    height: 220,
  },
});
