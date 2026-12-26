import { router } from 'expo-router';
import { PressableFeedback } from 'heroui-native';
import { Settings } from 'lucide-react-native';
import { memo } from 'react';
import { createThemedStyles, useScoutPalette } from '@/lib/scout/use-theme';

export interface SettingsGearButtonProps {
  tab?: 'settings' | 'saved' | 'notes';
  panel?: 'glossary' | 'translation' | 'api' | 'reminder' | 'storage' | 'diagnostics';
  accessibilityLabel?: string;
}

export const SettingsGearButton = memo(function SettingsGearButton({
  tab = 'settings',
  panel,
  accessibilityLabel = 'Tools and settings',
}: SettingsGearButtonProps) {
  const palette = useScoutPalette();
  const styles = getStyles(palette.mode);

  const handlePress = () => {
    if (panel) {
      router.push({ pathname: '/tools-settings', params: { tab, panel } });
    } else if (tab !== 'settings') {
      router.push({ pathname: '/tools-settings', params: { tab } });
    } else {
      router.push('/tools-settings');
    }
  };

  return (
    <PressableFeedback
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      hitSlop={{ top: 7, bottom: 7, left: 6, right: 6 }}
      onPress={handlePress}
      style={styles.gearBtn}
    >
      <Settings size={15} color={palette.secondary} strokeWidth={1.9} />
    </PressableFeedback>
  );
});

const getStyles = createThemedStyles((p) => ({
  gearBtn: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: p.panel,
    borderWidth: 1,
    borderColor: p.lineStrong,
    borderTopColor: p.specular,
  },
}));
