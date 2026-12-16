import { PressableFeedback } from 'heroui-native';
import { RotateCcw } from 'lucide-react-native';
import { memo } from 'react';
import { Text, View } from 'react-native';
import { Choices } from '@/components/scout/DeskUI';
import { createThemedStyles, useScoutPalette, useThemeMode } from '@/lib/scout/use-theme';
import { type Options } from '@/lib/scout/youtube';

export const ORDER_CHOICES: { label: string; value: Options['order'] }[] = [
  { label: 'Relevance', value: 'relevance' },
  { label: 'Newest', value: 'date' },
  { label: 'Most viewed', value: 'viewCount' },
  { label: 'Top rated', value: 'rating' },
];

export const DAY_CHOICES: { label: string; value: number }[] = [
  { label: 'Any time', value: 0 },
  { label: '24h', value: 1 },
  { label: '7 days', value: 7 },
  { label: '30 days', value: 30 },
  { label: '1 year', value: 365 },
];

export const DURATION_CHOICES: { label: string; value: Options['duration'] }[] = [
  { label: 'Any', value: 'any' },
  { label: 'Short-duration (<4m)', value: 'short' },
  { label: 'Medium (4–20m)', value: 'medium' },
  { label: 'Long-duration (>20m)', value: 'long' },
];

export const EVENT_CHOICES: { label: string; value: NonNullable<Options['eventType']> }[] = [
  { label: 'All', value: 'any' },
  { label: 'Live now', value: 'live' },
  { label: 'Upcoming', value: 'upcoming' },
];

export const LANGUAGE_CHOICES: { label: string; value: NonNullable<Options['language']> }[] = [
  { label: 'Any', value: '' },
  { label: 'English', value: 'en' },
  { label: 'Persian', value: 'fa' },
];

export const REGION_CHOICES: { label: string; value: NonNullable<Options['regionCode']> }[] = [
  { label: 'Any', value: '' },
  { label: 'US', value: 'US' },
  { label: 'UK', value: 'GB' },
  { label: 'DE', value: 'DE' },
  { label: 'JP', value: 'JP' },
  { label: 'IR', value: 'IR' },
];

export const COUNT_CHOICES: { label: string; value: number }[] = [
  { label: '15', value: 15 },
  { label: '25', value: 25 },
  { label: '50', value: 50 },
];

export const SearchFiltersPanel = memo(function SearchFiltersPanel({
  options,
  activeFilterCount,
  onSelectFilter,
  onReset,
}: {
  options: Options;
  activeFilterCount: number;
  onSelectFilter: <K extends keyof Options>(key: K, value: Options[K]) => void;
  onReset: () => void;
}) {
  const palette = useScoutPalette();
  const styles = getStyles(useThemeMode());
  return (
    <View style={styles.filterPanel}>
      <Choices
        label="Sort"
        choices={ORDER_CHOICES}
        value={options.order}
        onChange={(val) => onSelectFilter('order', val)}
        scrollable
      />
      <Choices
        label="Published"
        choices={DAY_CHOICES}
        value={options.days}
        onChange={(val) => onSelectFilter('days', val)}
        scrollable
      />
      <Choices
        label="Length"
        choices={DURATION_CHOICES}
        value={options.duration}
        onChange={(val) => onSelectFilter('duration', val)}
        scrollable
      />
      <Choices
        label="Broadcast"
        choices={EVENT_CHOICES}
        value={options.eventType ?? 'any'}
        onChange={(val) => onSelectFilter('eventType', val)}
        scrollable
      />
      <Choices
        label="Language"
        choices={LANGUAGE_CHOICES}
        value={options.language ?? ''}
        onChange={(val) => onSelectFilter('language', val)}
        scrollable
      />
      <Choices
        label="Region"
        choices={REGION_CHOICES}
        value={options.regionCode ?? ''}
        onChange={(val) => onSelectFilter('regionCode', val)}
        scrollable
      />
      <Choices
        label="Results"
        choices={COUNT_CHOICES}
        value={options.count}
        onChange={(val) => onSelectFilter('count', val)}
        scrollable
      />
      <View style={styles.filterFooterRow}>
        <View style={styles.filterToggleRow}>
          <PressableFeedback
            accessibilityRole="button"
            accessibilityState={{ selected: options.definition === 'high' }}
            hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
            onPress={() =>
              onSelectFilter('definition', options.definition === 'high' ? 'any' : 'high')
            }
            style={[
              styles.filterTogglePill,
              options.definition === 'high' && styles.filterTogglePillActive,
            ]}
          >
            <Text
              style={[
                styles.filterToggleText,
                options.definition === 'high' && styles.filterToggleTextActive,
              ]}
            >
              HD only
            </Text>
          </PressableFeedback>
          <PressableFeedback
            accessibilityRole="button"
            accessibilityState={{ selected: options.caption === 'closedCaption' }}
            hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
            onPress={() =>
              onSelectFilter(
                'caption',
                options.caption === 'closedCaption' ? 'any' : 'closedCaption',
              )
            }
            style={[
              styles.filterTogglePill,
              options.caption === 'closedCaption' && styles.filterTogglePillActive,
            ]}
          >
            <Text
              style={[
                styles.filterToggleText,
                options.caption === 'closedCaption' && styles.filterToggleTextActive,
              ]}
            >
              With captions (CC)
            </Text>
          </PressableFeedback>
        </View>
        {activeFilterCount > 0 && (
          <PressableFeedback
            accessibilityRole="button"
            hitSlop={{ top: 8, bottom: 8, left: 4, right: 4 }}
            onPress={onReset}
            style={styles.resetBtn}
          >
            <RotateCcw size={12} color={palette.accent} strokeWidth={2} />
            <Text style={styles.resetBtnText}>Reset</Text>
          </PressableFeedback>
        )}
      </View>
    </View>
  );
});

const getStyles = createThemedStyles((p) => ({
  filterPanel: {
    borderRadius: 18,
    backgroundColor: p.panel,
    borderWidth: 1,
    borderColor: p.lineStrong,
    padding: 13,
    gap: 10,
  },
  filterFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
    paddingTop: 2,
  },
  filterToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
  },
  filterTogglePill: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: p.lineStrong,
    backgroundColor: p.raised,
  },
  filterTogglePillActive: {
    borderColor: p.accentBorder,
    backgroundColor: p.accentSoft,
  },
  filterToggleText: {
    color: p.secondary,
    fontSize: 12,
    fontWeight: '600',
  },
  filterToggleTextActive: {
    color: p.accent,
  },
  resetBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: p.accentSoft,
    borderWidth: 1,
    borderColor: p.accentBorder,
  },
  resetBtnText: {
    color: p.accent,
    fontSize: 12,
    fontWeight: '700',
  },
}));
