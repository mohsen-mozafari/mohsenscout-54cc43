import { Button, Input, PressableFeedback, Spinner } from 'heroui-native';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import {
  AlertCircle,
  Radar,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Telescope,
  X,
} from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { ink } from '@/lib/scout/theme';
import { httpUrl } from '@/lib/scout/feed';
import { sources } from '@/lib/scout/sources';
import { URL } from '@/lib/scout/urls';

const companionHosts = [
  'youtu.be',
  'google.com',
  'doi.org',
  'springernature.com',
  'rdcu.be',
  'feedproxy.google.com',
  'feeds.feedburner.com',
  'hubblesite.org',
  'stsci.edu',
];

const trustedHosts = [
  ...new Set([
    ...Object.values(sources)
      .flat()
      .flatMap(({ site, feed }) =>
        [site, feed]
          .filter((entry): entry is string => Boolean(entry))
          .map((entry) => new URL(entry).hostname.replace(/^www\./, '').toLowerCase()),
      ),
    ...companionHosts,
  ]),
];

export async function openLink(url: string) {
  const safe = httpUrl(url);
  if (!safe) throw new Error('This link is not valid.');
  const target = new URL(safe);
  const scheme = target.protocol;
  const host = target.hostname;
  if (
    (scheme !== 'https:' && scheme !== 'http:') ||
    target.port ||
    target.username ||
    target.password ||
    !trustedHosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`))
  ) {
    throw new Error('This link is outside the supported publisher sites.');
  }
  const verifiedUrl = `${scheme}//${host}${target.pathname}${target.search}${target.hash}`;
  try {
    await Linking.openURL(verifiedUrl);
  } catch {
    throw new Error('Could not open this link.');
  }
}

export function ScreenBackdrop() {
  return (
    <LinearGradient
      pointerEvents="none"
      colors={[ink.bgGlow, ink.bg, ink.bg]}
      locations={[0, 0.36, 1]}
      start={{ x: 0.5, y: 0 }}
      end={{ x: 0.5, y: 1 }}
      style={StyleSheet.absoluteFill}
    />
  );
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
            <Radar size={18} color={ink.accent} strokeWidth={1.85} />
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
              <RefreshCw size={16} color={ink.accent} strokeWidth={1.85} />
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
  hasActiveFilters,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  submit?: () => void;
  filters?: () => void;
  expanded?: boolean;
  hasActiveFilters?: boolean;
}) {
  return (
    <View style={ui.searchRow}>
      <View style={ui.searchBox}>
        <Search size={17} strokeWidth={1.8} color={ink.quiet} />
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
        {value.length > 0 && (
          <PressableFeedback
            onPress={() => onChange('')}
            accessibilityRole="button"
            accessibilityLabel="Clear search"
            style={ui.clearBtn}
          >
            <X size={15} strokeWidth={1.9} color={ink.secondary} />
          </PressableFeedback>
        )}
      </View>
      {filters && (
        <View style={{ position: 'relative' }}>
          <Button
            isIconOnly
            variant="secondary"
            onPress={filters}
            accessibilityLabel="Filters"
            accessibilityState={{ expanded }}
            style={[ui.filterButton, expanded || hasActiveFilters ? ui.filterButtonActive : null]}
          >
            <SlidersHorizontal size={18} color={ink.accent} strokeWidth={1.8} />
          </Button>
          {hasActiveFilters && <View pointerEvents="none" style={ui.filterDot} />}
        </View>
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
        {choices.map((option) => {
          const active = option.value === value;
          return (
            <PressableFeedback
              key={option.value}
              onPress={() => {
                if (!active) onChange(option.value);
              }}
              accessibilityRole="button"
              accessibilityState={{ selected: active }}
              style={[ui.chip, active ? ui.chipActive : null]}
            >
              <Text numberOfLines={1} style={[ui.chipText, active ? ui.chipTextActive : null]}>
                {option.label}
              </Text>
            </PressableFeedback>
          );
        })}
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
      <Icon size={24} strokeWidth={1.8} color={error ? ink.danger : ink.accent} />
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
    <View style={{ position: 'relative' }}>
      <Image
        source={{ uri }}
        cachePolicy="memory-disk"
        recyclingKey={uri}
        onError={() => setBroken(uri)}
        contentFit="cover"
        contentPosition={featured ? { top: '47%', left: '50%' } : 'center'}
        style={{ width: '100%', height: featured ? 228 : 172, backgroundColor: ink.raised }}
      />
      <LinearGradient
        pointerEvents="none"
        colors={['transparent', 'rgba(14, 21, 36, 0.85)']}
        style={ui.imageFade}
      />
    </View>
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
    paddingHorizontal: 18,
    paddingBottom: 112,
  },
  header: { gap: 14, paddingTop: 14, paddingBottom: 16 },
  topline: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: 40,
  },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  mark: {
    width: 34,
    height: 34,
    borderRadius: 12,
    borderColor: ink.accentBorder,
    borderWidth: 1,
    backgroundColor: ink.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  wordmark: { fontSize: 12, letterSpacing: 1.6, color: ink.text, fontWeight: '800' },
  title: {
    fontSize: 34,
    letterSpacing: -1.1,
    lineHeight: 40,
    color: ink.text,
    fontWeight: '800',
  },
  icon: {
    width: 40,
    height: 40,
    borderRadius: 999,
    backgroundColor: ink.glass,
    borderColor: ink.lineStrong,
    borderWidth: 1,
  },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 14 },
  searchBox: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 14,
    paddingRight: 8,
    gap: 6,
    backgroundColor: ink.glass,
    borderRadius: 18,
    borderColor: ink.lineStrong,
    borderWidth: 1,
  },
  clearBtn: {
    width: 30,
    height: 30,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
  },
  input: {
    flex: 1,
    minWidth: 0,
    color: ink.text,
    backgroundColor: 'transparent',
    borderWidth: 0,
    fontSize: 14,
    minHeight: 46,
    paddingHorizontal: 6,
  },
  filterButton: {
    width: 48,
    height: 48,
    borderRadius: 18,
    backgroundColor: ink.glass,
    borderColor: ink.lineStrong,
    borderWidth: 1,
  },
  filterButtonActive: {
    borderColor: ink.accentBorder,
    backgroundColor: ink.accentSoft,
  },
  filterDot: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 8,
    height: 8,
    borderRadius: 999,
    backgroundColor: ink.accent,
  },
  choicesGroup: { gap: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    minHeight: 36,
    justifyContent: 'center',
    borderColor: ink.line,
    borderWidth: 1,
    borderRadius: 999,
    backgroundColor: ink.glass,
  },
  chipActive: { borderColor: ink.accentBorder, backgroundColor: ink.accentSoft },
  chipText: { fontSize: 12, color: ink.secondary, fontWeight: '600' },
  chipTextActive: { color: ink.accent, fontWeight: '700' },
  label: { fontSize: 13, fontWeight: '700', color: ink.text },
  panel: {
    backgroundColor: ink.panel,
    borderColor: ink.line,
    borderWidth: 1,
    borderRadius: 24,
    padding: 18,
    gap: 14,
  },
  empty: {
    borderWidth: 1,
    borderColor: ink.line,
    borderRadius: 24,
    backgroundColor: ink.panel,
    padding: 28,
    gap: 12,
    alignItems: 'center',
  },
  emptyText: { fontSize: 14, color: ink.secondary, textAlign: 'center', lineHeight: 20 },
  action: {
    backgroundColor: 'rgba(255, 255, 255, 0.05)',
    borderColor: ink.lineStrong,
    borderWidth: 1,
    borderRadius: 999,
    minHeight: 36,
    paddingHorizontal: 13,
  },
  actionLabel: { fontSize: 12, fontWeight: '700' },
  primary: {
    backgroundColor: ink.accent,
    borderRadius: 999,
    minHeight: 38,
    paddingHorizontal: 16,
  },
  imageFade: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 44,
  },
  error: { color: ink.danger, fontSize: 13, lineHeight: 19 },
  small: { color: ink.secondary, fontSize: 12, lineHeight: 17 },
  text: { color: ink.secondary, fontSize: 14, lineHeight: 21 },
  heading: { color: ink.text, fontSize: 19, fontWeight: '700', letterSpacing: -0.3 },
  divider: { height: 1, backgroundColor: ink.line },
});
