import { Button, Input, PressableFeedback, Spinner } from 'heroui-native';
import { Image } from 'expo-image';
import {
  AlertCircle,
  Radar,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Telescope,
} from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { ink } from '@/lib/scout/theme';
import { httpUrl } from '@/lib/scout/feed';
import { sources } from '@/lib/scout/sources';
import { URL } from '@/lib/scout/urls';

export const selection = () => {
  void Haptics.selectionAsync();
};
export const success = () => {
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
};
export const failure = () => {
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
};
const trustedHosts = [
  ...new Set(
    Object.values(sources)
      .flat()
      .map(({ site }) => new URL(site).hostname.replace(/^www\./, '')),
  ),
];
export async function openLink(url: string) {
  const safe = httpUrl(url);
  if (!safe) throw new Error('This link is not valid.');
  const target = new URL(safe);
  if (
    target.port ||
    !trustedHosts.some((host) => target.hostname === host || target.hostname.endsWith(`.${host}`))
  ) {
    throw new Error('This link is outside the supported publisher sites.');
  }
  try {
    await Linking.openURL(target.href);
  } catch {
    throw new Error('Could not open this link.');
  }
}
export function DeskHeader({
  title,
  refresh,
  busy,
}: {
  title: string;
  refresh?: () => void;
  busy?: boolean;
}) {
  return (
    <View style={ui.header}>
      <View style={ui.topline}>
        <View style={ui.brand}>
          <View style={ui.mark}>
            <Radar size={20} color={ink.accent} strokeWidth={1.75} />
          </View>
          <Text style={ui.wordmark}>
            MOHSEN <Text style={{ color: ink.accent }}>SCOUT</Text>
          </Text>
        </View>
        {refresh && (
          <Button
            isIconOnly
            variant="secondary"
            size="sm"
            accessibilityLabel="Refresh news"
            onPress={refresh}
            isDisabled={busy}
            style={ui.icon}
          >
            {busy ? (
              <Spinner size="sm" color={ink.accent} />
            ) : (
              <RefreshCw size={17} color={ink.accent} strokeWidth={1.75} />
            )}
          </Button>
        )}
      </View>
      <Text accessibilityRole="header" style={ui.title}>
        {title}
      </Text>
    </View>
  );
}
export function SearchBar({
  value,
  onChange,
  placeholder,
  submit,
  filters,
  expanded,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  submit?: () => void;
  filters?: () => void;
  expanded?: boolean;
}) {
  return (
    <View style={ui.searchRow}>
      <View style={ui.searchBox}>
        <Search size={18} strokeWidth={1.75} color={ink.quiet} />
        <Input
          aria-label={placeholder}
          value={value}
          onChangeText={onChange}
          placeholder={placeholder}
          placeholderTextColor={ink.quiet}
          returnKeyType="search"
          onSubmitEditing={submit}
          autoCorrect={false}
          style={ui.input}
        />
      </View>
      {filters && (
        <Button
          isIconOnly
          variant="secondary"
          onPress={filters}
          accessibilityLabel="Filters"
          accessibilityState={{ expanded }}
          style={[ui.filterButton, expanded ? { borderColor: ink.accent } : null]}
        >
          <SlidersHorizontal size={19} color={ink.accent} strokeWidth={1.75} />
        </Button>
      )}
    </View>
  );
}
export type Choice<T> = { label: string; value: T };
export function Choices<T extends string | number>({
  label,
  choices,
  value,
  onChange,
}: {
  label?: string;
  choices: Choice<T>[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <View style={ui.choicesGroup}>
      {label && <Text style={ui.label}>{label}</Text>}
      <View style={ui.wrap}>
        {choices.map((option) => (
          <PressableFeedback
            key={option.value}
            onPress={() => {
              if (option.value !== value) {
                selection();
                onChange(option.value);
              }
            }}
            accessibilityRole="button"
            accessibilityState={{ selected: option.value === value }}
            style={[ui.chip, option.value === value ? ui.chipActive : null]}
          >
            <Text
              numberOfLines={1}
              style={[ui.chipText, option.value === value ? { color: ink.accent } : null]}
            >
              {option.label}
            </Text>
          </PressableFeedback>
        ))}
      </View>
    </View>
  );
}
export function Empty({
  text,
  action,
  onPress,
  error = false,
}: {
  text: string;
  action?: string;
  onPress?: () => void;
  error?: boolean;
}) {
  const Icon = error ? AlertCircle : Telescope;
  return (
    <View style={ui.empty}>
      <Icon size={24} strokeWidth={1.75} color={error ? ink.danger : ink.accent} />
      <Text style={ui.emptyText}>{text}</Text>
      {action && <Action title={action} onPress={onPress} />}
    </View>
  );
}
export function ErrorText({ children }: { children: ReactNode }) {
  return (
    <Text accessibilityRole="alert" style={ui.error}>
      {children}
    </Text>
  );
}
export function Action({
  title,
  onPress,
  busy,
  disabled,
  primary,
  icon,
}: {
  title: string;
  onPress?: () => void;
  busy?: boolean;
  disabled?: boolean;
  primary?: boolean;
  icon?: ReactNode;
}) {
  return (
    <Button
      size="sm"
      variant={primary ? 'primary' : 'secondary'}
      isDisabled={busy || disabled}
      onPress={onPress}
      style={primary ? ui.primary : ui.action}
    >
      {busy ? <Spinner size="sm" color={primary ? ink.black : ink.accent} /> : icon}
      <Button.Label style={[ui.actionLabel, { color: primary ? ink.black : ink.text }]}>
        {title}
      </Button.Label>
    </Button>
  );
}
export function StoryImage({ uri, featured = false }: { uri?: string; featured?: boolean }) {
  const [broken, setBroken] = useState('');
  if (!uri || broken === uri) return null;
  return (
    <Image
      source={{ uri }}
      cachePolicy="memory-disk"
      recyclingKey={uri}
      onError={() => setBroken(uri)}
      contentFit="cover"
      contentPosition={featured ? { top: '47%', left: '50%' } : 'center'}
      style={{ width: '100%', height: featured ? 232 : 170, backgroundColor: ink.raised }}
    />
  );
}
export function prettyDate(date: number | null | undefined) {
  return date && Number.isFinite(date)
    ? new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' }).format(
        date,
      )
    : 'Date unavailable';
}
export const ui = StyleSheet.create({
  root: { flex: 1, backgroundColor: ink.bg },
  frame: {
    width: '100%',
    maxWidth: 740,
    alignSelf: 'center',
    paddingHorizontal: 20,
    paddingBottom: 28,
  },
  header: { gap: 19, paddingTop: 18, paddingBottom: 17 },
  topline: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: 42,
  },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  mark: {
    width: 36,
    height: 36,
    borderRadius: 11,
    borderColor: '#2b5267',
    borderWidth: 1,
    backgroundColor: '#10212e',
    alignItems: 'center',
    justifyContent: 'center',
  },
  wordmark: { fontSize: 13, letterSpacing: 1.5, color: ink.text, fontWeight: '800' },
  title: { fontSize: 38, letterSpacing: -1.6, lineHeight: 45, color: ink.text, fontWeight: '800' },
  icon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: ink.panel,
    borderColor: ink.line,
    borderWidth: 1,
  },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 9, marginBottom: 13 },
  searchBox: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 13,
    gap: 5,
    backgroundColor: ink.panel,
    borderRadius: 13,
    borderColor: ink.line,
    borderWidth: 1,
  },
  input: {
    flex: 1,
    minWidth: 0,
    color: ink.text,
    backgroundColor: 'transparent',
    borderWidth: 0,
    fontSize: 14,
    minHeight: 46,
    paddingHorizontal: 7,
  },
  filterButton: {
    width: 48,
    height: 48,
    borderRadius: 13,
    backgroundColor: ink.panel,
    borderColor: ink.line,
    borderWidth: 1,
  },
  choicesGroup: { gap: 7 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, alignItems: 'center' },
  chip: {
    paddingHorizontal: 13,
    paddingVertical: 8,
    minHeight: 35,
    justifyContent: 'center',
    borderColor: ink.line,
    borderWidth: 1,
    borderRadius: 9,
    backgroundColor: ink.panel,
  },
  chipActive: { borderColor: '#34617b', backgroundColor: '#13283a' },
  chipText: { fontSize: 12, color: ink.secondary, fontWeight: '600' },
  label: { fontSize: 13, fontWeight: '700', color: ink.text },
  panel: {
    backgroundColor: ink.panel,
    borderColor: ink.line,
    borderWidth: 1,
    borderRadius: 16,
    padding: 15,
    gap: 13,
  },
  empty: {
    borderWidth: 1,
    borderColor: ink.line,
    borderRadius: 16,
    backgroundColor: ink.panel,
    padding: 24,
    gap: 12,
    alignItems: 'center',
  },
  emptyText: { fontSize: 14, color: ink.secondary, textAlign: 'center' },
  action: {
    backgroundColor: ink.raised,
    borderColor: ink.line,
    borderWidth: 1,
    borderRadius: 9,
    minHeight: 37,
    paddingHorizontal: 10,
  },
  actionLabel: { fontSize: 12, fontWeight: '700' },
  primary: { backgroundColor: ink.accent, borderRadius: 10, minHeight: 39, paddingHorizontal: 14 },
  error: { color: ink.danger, fontSize: 13, lineHeight: 19 },
  small: { color: ink.secondary, fontSize: 12, lineHeight: 17 },
  text: { color: ink.secondary, fontSize: 14, lineHeight: 21 },
  heading: { color: ink.text, fontSize: 21, fontWeight: '700', letterSpacing: -0.35 },
  divider: { height: 1, backgroundColor: ink.line },
});
