import { LinearGradient } from 'expo-linear-gradient';
import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Line, Path } from 'react-native-svg';
import { useResearch } from '@/lib/scout/research-store';
import { ink } from '@/lib/scout/theme';

const STARS = [
  { x: 18, y: 22, r: 0.95, o: 0.42 },
  { x: 54, y: 58, r: 0.75, o: 0.28 },
  { x: 88, y: 18, r: 1.1, o: 0.5 },
  { x: 128, y: 42, r: 0.7, o: 0.24 },
  { x: 162, y: 28, r: 1.25, o: 0.56 },
  { x: 204, y: 66, r: 0.8, o: 0.3 },
  { x: 238, y: 19, r: 0.95, o: 0.44 },
  { x: 276, y: 48, r: 0.75, o: 0.26 },
  { x: 314, y: 34, r: 1.35, o: 0.54 },
  { x: 356, y: 16, r: 0.85, o: 0.36 },
  { x: 386, y: 52, r: 1.0, o: 0.38 },
  { x: 32, y: 108, r: 0.85, o: 0.26 },
  { x: 96, y: 94, r: 0.7, o: 0.2 },
  { x: 146, y: 118, r: 1.0, o: 0.28 },
  { x: 198, y: 102, r: 0.8, o: 0.22 },
  { x: 262, y: 116, r: 0.95, o: 0.26 },
  { x: 336, y: 96, r: 1.05, o: 0.3 },
  { x: 378, y: 126, r: 0.75, o: 0.18 },
  { x: 66, y: 158, r: 0.8, o: 0.18 },
  { x: 124, y: 168, r: 0.9, o: 0.16 },
  { x: 224, y: 154, r: 0.75, o: 0.14 },
  { x: 292, y: 162, r: 1.0, o: 0.18 },
  { x: 352, y: 176, r: 0.7, o: 0.12 },
  { x: 84, y: 208, r: 0.75, o: 0.1 },
  { x: 184, y: 218, r: 0.85, o: 0.1 },
  { x: 268, y: 212, r: 0.8, o: 0.08 },
] as const;

export const CosmicBackdrop = memo(function CosmicBackdrop() {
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
    <View
      pointerEvents="none"
      renderToHardwareTextureAndroid
      shouldRasterizeIOS
      style={[StyleSheet.absoluteFill, styles.base]}
    >
      {/* Deep zenith space gradient dissolving cleanly into pure AMOLED black */}
      <LinearGradient
        colors={['#0d1d3e', '#071128', '#030815', '#000000', '#000000']}
        locations={[0, 0.2, 0.42, 0.66, 1]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={StyleSheet.absoluteFill}
      />

      {/* Upper-right cyan-teal ionosphere luminescence */}
      <LinearGradient
        colors={[
          'rgba(114, 230, 255, 0.13)',
          'rgba(82, 174, 255, 0.055)',
          'rgba(16, 30, 62, 0.015)',
          'transparent',
        ]}
        locations={[0, 0.32, 0.68, 1]}
        start={{ x: 0.85, y: 0 }}
        end={{ x: 0.35, y: 1 }}
        style={styles.nebulaBand}
      />

      {/* Subtle upper-left deep nebula violet wash */}
      <LinearGradient
        colors={['rgba(155, 140, 255, 0.09)', 'rgba(104, 88, 214, 0.03)', 'transparent']}
        locations={[0, 0.45, 1]}
        start={{ x: 0.1, y: 0 }}
        end={{ x: 0.65, y: 0.9 }}
        style={styles.violetWash}
      />

      {/* Observatory orbital geometry & starfield */}
      <Svg
        viewBox="0 0 400 260"
        preserveAspectRatio="xMidYMin slice"
        style={styles.orbitalSvg}
      >
        {/* Primary ecliptic arc */}
        <Path
          d="M -45 176 Q 190 14 445 122"
          fill="none"
          stroke="rgba(114, 230, 255, 0.11)"
          strokeWidth={1}
        />
        {/* Secondary dashed apogee trajectory */}
        <Path
          d="M -25 212 Q 212 68 435 166"
          fill="none"
          stroke="rgba(155, 140, 255, 0.075)"
          strokeWidth={0.85}
          strokeDasharray="3 6"
        />
        {/* Subtle zenith meridian ring segment */}
        <Path
          d="M 210 -20 Q 285 95 420 185"
          fill="none"
          stroke="rgba(200, 224, 255, 0.045)"
          strokeWidth={0.75}
        />

        {/* Orbital node waypoint with faint halo */}
        <Circle cx={316} cy={80} r={6} fill="rgba(114, 230, 255, 0.08)" />
        <Circle cx={316} cy={80} r={2.2} fill="rgba(114, 230, 255, 0.55)" />

        {/* Faint stellar crosshair on brightest star */}
        <Line x1={157} y1={28} x2={167} y2={28} stroke="rgba(220, 242, 255, 0.25)" strokeWidth={0.6} />
        <Line x1={162} y1={23} x2={162} y2={33} stroke="rgba(220, 242, 255, 0.25)" strokeWidth={0.6} />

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

      {/* Smooth dissolve so upper sky melts seamlessly into AMOLED black */}
      <LinearGradient
        colors={['transparent', 'rgba(0, 0, 0, 0.55)', '#000000', '#000000']}
        locations={[0, 0.28, 0.55, 1]}
        start={{ x: 0.5, y: 0 }}
        end={{ x: 0.5, y: 1 }}
        style={styles.amoledDissolve}
      />
    </View>
  );
});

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
  violetWash: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 280,
  },
  orbitalSvg: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    width: '100%',
    height: 260,
  },
  amoledDissolve: {
    position: 'absolute',
    top: 165,
    left: 0,
    right: 0,
    bottom: 0,
  },
});
