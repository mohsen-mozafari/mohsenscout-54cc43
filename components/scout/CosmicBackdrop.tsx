import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, Line, Path } from 'react-native-svg';
import { useResearch } from '@/lib/scout/research-store';
import { ink } from '@/lib/scout/theme';

const COSMIC_SKY_ASSET = require('../../assets/images/cosmic-backdrop.png');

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
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.base]}>
      {/* High-resolution dithered astrophotography zenith — zero 8-bit gradient banding */}
      <Image
        source={COSMIC_SKY_ASSET}
        contentFit="cover"
        contentPosition="top"
        cachePolicy="memory"
        transition={0}
        style={styles.skyImage}
      />

      {/* Crisp native-DPI observatory orbital geometry (never pre-rasterized to low-res texture) */}
      <Svg
        viewBox="0 0 400 260"
        preserveAspectRatio="xMidYMin slice"
        style={styles.orbitalSvg}
      >
        {/* Primary ecliptic arc */}
        <Path
          d="M -45 176 Q 190 14 445 122"
          fill="none"
          stroke="rgba(114, 230, 255, 0.14)"
          strokeWidth={0.9}
        />
        {/* Secondary dashed apogee trajectory */}
        <Path
          d="M -25 212 Q 212 68 435 166"
          fill="none"
          stroke="rgba(165, 152, 255, 0.095)"
          strokeWidth={0.75}
          strokeDasharray="3 6"
        />
        {/* Subtle zenith meridian ring segment */}
        <Path
          d="M 210 -20 Q 285 95 420 185"
          fill="none"
          stroke="rgba(210, 232, 255, 0.06)"
          strokeWidth={0.65}
        />

        {/* Orbital node waypoint with crisp halo */}
        <Circle cx={316} cy={80} r={6.5} fill="rgba(114, 230, 255, 0.10)" />
        <Circle cx={316} cy={80} r={2.1} fill="rgba(114, 230, 255, 0.68)" />

        {/* Subtle observatory crosshair */}
        <Line x1={157} y1={28} x2={167} y2={28} stroke="rgba(220, 242, 255, 0.28)" strokeWidth={0.6} />
        <Line x1={162} y1={23} x2={162} y2={33} stroke="rgba(220, 242, 255, 0.28)" strokeWidth={0.6} />
      </Svg>

      {/* Subtle legibility veil near the bottom of the sky so scrolling cards meet pure AMOLED black */}
      <LinearGradient
        colors={['transparent', 'rgba(0, 0, 0, 0.42)', '#000000']}
        locations={[0, 0.55, 1]}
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
  skyImage: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: '100%',
    height: '100%',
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
    top: 220,
    left: 0,
    right: 0,
    height: 190,
  },
});
