import { PressableFeedback } from 'heroui-native';
import { ChevronDown, ChevronUp } from 'lucide-react-native';
import { type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { type ScoutPalette } from '@/lib/scout/theme';
import { createThemedStyles, useScoutPalette, useThemeMode } from '@/lib/scout/use-theme';

export function AccordionCard({
  heading,
  icon,
  badge,
  tone = 'accent',
  expanded,
  onToggle,
  children,
}: {
  heading: string;
  icon: ReactNode;
  badge?: string;
  tone?: 'accent' | 'live' | 'amber' | 'neutral';
  expanded: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const themeMode = useThemeMode();
  const palette = useScoutPalette();
  const styles = getStyles(themeMode);

  const pillStyle =
    tone === 'live'
      ? styles.statusPillLive
      : tone === 'amber'
        ? styles.statusPillAmber
        : tone === 'neutral'
          ? styles.statusPillNeutral
          : styles.statusPill;
  const textStyle =
    tone === 'live'
      ? styles.statusTextLive
      : tone === 'amber'
        ? styles.statusTextAmber
        : tone === 'neutral'
          ? styles.statusTextNeutral
          : styles.statusText;

  return (
    <View style={[styles.accordionCard, expanded && styles.accordionCardOpen]}>
      <PressableFeedback
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={onToggle}
        style={styles.accordionHeader}
      >
        <View style={styles.heading}>
          {icon}
          <Text numberOfLines={1} style={styles.accordionTitle}>
            {heading}
          </Text>
        </View>
        <View style={styles.accordionRight}>
          {!!badge && (
            <View style={pillStyle}>
              <Text accessibilityLiveRegion="polite" numberOfLines={1} style={textStyle}>
                {badge}
              </Text>
            </View>
          )}
          {expanded ? (
            <ChevronUp size={16} color={palette.accent} strokeWidth={2} />
          ) : (
            <ChevronDown size={16} color={palette.quiet} strokeWidth={2} />
          )}
        </View>
      </PressableFeedback>
      {expanded && (
        <Animated.View entering={FadeIn.duration(160)} style={styles.accordionBody}>
          {children}
        </Animated.View>
      )}
    </View>
  );
}

const getStyles = createThemedStyles((palette: ScoutPalette) =>
  StyleSheet.create({
    accordionCard: {
      backgroundColor: palette.panel,
      borderRadius: 18,
      borderWidth: 1,
      borderColor: palette.line,
      borderTopColor: palette.specular,
      overflow: 'hidden',
    },
    accordionCardOpen: {
      borderColor: palette.lineStrong,
    },
    accordionHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      paddingHorizontal: 15,
      paddingVertical: 14,
    },
    heading: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      flex: 1,
    },
    accordionTitle: {
      color: palette.text,
      fontSize: 15,
      fontWeight: '700',
      flexShrink: 1,
    },
    accordionRight: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    accordionBody: {
      paddingHorizontal: 15,
      paddingBottom: 15,
      gap: 11,
      borderTopWidth: 1,
      borderTopColor: palette.line,
      paddingTop: 12,
    },
    statusPill: {
      paddingHorizontal: 9,
      paddingVertical: 3,
      borderRadius: 999,
      backgroundColor: palette.accentSoft,
      borderWidth: 1,
      borderColor: palette.accentBorder,
    },
    statusText: {
      fontSize: 11,
      fontWeight: '700',
      color: palette.accent,
    },
    statusPillLive: {
      paddingHorizontal: 9,
      paddingVertical: 3,
      borderRadius: 999,
      backgroundColor: palette.liveSoft,
      borderWidth: 1,
      borderColor: palette.liveBorder,
    },
    statusTextLive: {
      fontSize: 11,
      fontWeight: '700',
      color: palette.live,
    },
    statusPillAmber: {
      paddingHorizontal: 9,
      paddingVertical: 3,
      borderRadius: 999,
      backgroundColor: palette.amberSoft,
      borderWidth: 1,
      borderColor: palette.amberBorder,
    },
    statusTextAmber: {
      fontSize: 11,
      fontWeight: '700',
      color: palette.amber,
    },
    statusPillNeutral: {
      paddingHorizontal: 9,
      paddingVertical: 3,
      borderRadius: 999,
      backgroundColor: palette.raised,
      borderWidth: 1,
      borderColor: palette.lineStrong,
    },
    statusTextNeutral: {
      fontSize: 11,
      fontWeight: '700',
      color: palette.secondary,
    },
  }),
);
