import { Button, Input, PressableFeedback, Spinner } from 'heroui-native';
import { Image } from 'expo-image';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  KeyRound,
  Orbit,
  Search,
  SlidersHorizontal,
  Telescope,
  X,
} from 'lucide-react-native';
import { memo, useState, type ReactNode } from 'react';
import { Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ink } from '@/lib/scout/theme';
import { createThemedStyles, useScoutPalette, useThemeMode } from '@/lib/scout/use-theme';
import { httpUrl, isPublicHttpUrl } from '@/lib/scout/feed';
import { getCustomTrustedHosts } from '@/lib/scout/research-store';
import { suppressTabSwipe } from '@/lib/scout/scheduler';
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
  if (!safe || !isPublicHttpUrl(safe)) throw new Error('This link is not valid.');
  const target = new URL(safe);
  const scheme = target.protocol;
  const host = target.hostname;
  const allTrustedHosts = [...trustedHosts, ...getCustomTrustedHosts()];
  if (
    (scheme !== 'https:' && scheme !== 'http:') ||
    target.port ||
    target.username ||
    target.password ||
    !allTrustedHosts.some((allowed) => host === allowed || host.endsWith(`.${allowed}`))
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

const YOUTUBE_APP_URI_RE = /^vnd\.youtube:[\w-]{11}$/;

export async function openYouTubeUrl(url: string) {
  if (YOUTUBE_APP_URI_RE.test(url)) {
    await Linking.openURL(url);
    return;
  }
  await openLink(url);
}

export function DeskHeader({ title, right }: { title: string; right?: ReactNode }) {
  return (
    <View style={ui.header}>
      <View style={ui.topline}>
        <View style={ui.brand}>
          <View style={ui.mark}>
            <Orbit size={16} color={ink.accent} strokeWidth={1.85} />
          </View>
          <Text style={ui.wordmark}>
            MOHSEN <Text style={{ color: ink.accent }}>SCOUT</Text>
          </Text>
        </View>
        {!!right && <View style={ui.headerActions}>{right}</View>}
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
  submitBusy,
  showSubmitButton,
  filters,
  expanded,
  hasActiveFilters,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  submit?: () => void;
  submitBusy?: boolean;
  showSubmitButton?: boolean;
  filters?: () => void;
  expanded?: boolean;
  hasActiveFilters?: boolean;
}) {
  const palette = useScoutPalette();
  return (
    <View style={ui.searchRow}>
      <View
        style={[
          ui.searchBox,
          {
            backgroundColor: palette.glass,
            borderColor: palette.lineStrong,
            borderTopColor: palette.specular,
          },
        ]}
      >
        <Search size={16} strokeWidth={1.85} color={ink.quiet} />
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
            hitSlop={8}
            style={[ui.clearBtn, { backgroundColor: palette.surfaceSoft }]}
          >
            <X size={14} strokeWidth={2} color={ink.secondary} />
          </PressableFeedback>
        )}
        {showSubmitButton && submit && (
          <PressableFeedback
            onPress={submit}
            isDisabled={submitBusy}
            accessibilityRole="button"
            accessibilityLabel="Run search"
            style={ui.inlineSearchBtn}
          >
            {submitBusy ? (
              <Spinner size="sm" color={ink.black} />
            ) : (
              <Text style={ui.inlineSearchText}>Go</Text>
            )}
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
            style={[
              ui.filterButton,
              { backgroundColor: palette.glass, borderColor: palette.lineStrong },
              expanded || hasActiveFilters ? ui.filterButtonActive : null,
            ]}
          >
            <SlidersHorizontal size={17} color={ink.accent} strokeWidth={1.85} />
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
  scrollable = false,
}: {
  label?: string;
  choices: Choice<T>[];
  value: T;
  onChange: (v: T) => void;
  scrollable?: boolean;
}) {
  const palette = useScoutPalette();
  const chips = choices.map((option) => {
    const active = option.value === value;
    return (
      <PressableFeedback
        key={option.value}
        onPress={() => {
          if (!active) {
            onChange(option.value);
          }
        }}
        accessibilityRole="button"
        accessibilityState={{ selected: active }}
        hitSlop={{ top: 6, bottom: 6 }}
        style={[
          ui.chip,
          { backgroundColor: palette.glass, borderColor: palette.line },
          active ? ui.chipActive : null,
        ]}
      >
        <Text numberOfLines={1} style={[ui.chipText, active ? ui.chipTextActive : null]}>
          {option.label}
        </Text>
      </PressableFeedback>
    );
  });

  return (
    <View style={ui.choicesGroup}>
      {label && <Text style={ui.label}>{label}</Text>}
      {scrollable ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={ui.horizontalRow}
          onScrollBeginDrag={() => suppressTabSwipe(650)}
          onScrollEndDrag={() => suppressTabSwipe(400)}
        >
          {chips}
        </ScrollView>
      ) : (
        <View style={ui.wrap}>{chips}</View>
      )}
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
  const palette = useScoutPalette();
  const Icon = error ? AlertCircle : Telescope;
  return (
    <View style={[ui.empty, { backgroundColor: palette.panel, borderColor: palette.line }]}>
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

export function ErrorBanner({
  children,
  actionLabel,
  onAction,
  tone = 'danger',
}: {
  children: ReactNode;
  actionLabel?: string;
  onAction?: () => void;
  tone?: 'danger' | 'amber';
}) {
  const isAmber = tone === 'amber';
  const color = isAmber ? ink.amber : ink.danger;
  const Icon = isAmber ? AlertTriangle : AlertCircle;
  return (
    <View
      accessibilityRole="alert"
      style={[
        ui.errorBanner,
        isAmber
          ? { backgroundColor: ink.amberSoft, borderColor: ink.amberBorder }
          : { backgroundColor: ink.dangerSoft, borderColor: ink.dangerBorder },
      ]}
    >
      <Icon size={15} color={color} strokeWidth={2} />
      <Text style={[ui.errorBannerText, { color }]}>{children}</Text>
      {actionLabel && onAction ? (
        <Action title={actionLabel} tone={tone} onPress={onAction} />
      ) : null}
    </View>
  );
}

export function ApiKeyStatusPill({
  configured,
  status,
  onPress,
  accessibilityLabel = 'Configure YouTube API key',
}: {
  configured: boolean;
  status: string;
  onPress: () => void;
  accessibilityLabel?: string;
}) {
  const isInvalid = configured && status === 'Invalid';
  const isReady = configured && !isInvalid;
  const color = isReady ? ink.live : isInvalid ? ink.danger : ink.amber;
  const Icon = isReady ? CheckCircle2 : isInvalid ? AlertTriangle : KeyRound;
  const label = isReady ? 'API Ready' : isInvalid ? 'Key Invalid' : 'Set API Key';
  return (
    <PressableFeedback
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      hitSlop={6}
      onPress={onPress}
      style={[
        ui.keyPill,
        isReady ? ui.keyPillReady : isInvalid ? ui.keyPillInvalid : ui.keyPillMissing,
      ]}
    >
      <Icon size={12.5} color={color} strokeWidth={2} />
      <Text numberOfLines={1} style={[ui.keyPillText, { color }]}>
        {label}
      </Text>
    </PressableFeedback>
  );
}

const PERSIAN_SCRIPT_RE = /[\u0600-\u06FF]/;
export function hasPersianScript(text: string): boolean {
  return PERSIAN_SCRIPT_RE.test(text);
}

export function displayFaText(text: string): string {
  return Platform.OS === 'android' ? text.replace(/^./gm, (first) => `\u200F${first}`) : text;
}

export type ActionTone = 'default' | 'accent' | 'live' | 'nebula' | 'amber' | 'blue' | 'danger';

const tonePalette: Record<
  Exclude<ActionTone, 'default'>,
  { bg: string; border: string; text: string }
> = {
  accent: { bg: ink.accentSoft, border: ink.accentBorder, text: ink.accent },
  live: { bg: ink.liveSoft, border: ink.liveBorder, text: ink.live },
  nebula: { bg: ink.nebulaSoft, border: ink.nebulaBorder, text: ink.nebula },
  amber: { bg: ink.amberSoft, border: ink.amberBorder, text: ink.amber },
  blue: { bg: ink.blueSoft, border: ink.blueBorder, text: ink.blue },
  danger: { bg: ink.dangerSoft, border: ink.dangerBorder, text: ink.danger },
};

export const Action = memo(function Action({
  title,
  onPress,
  busy,
  disabled,
  primary,
  active,
  tone = 'default',
  icon,
}: {
  title: string;
  onPress?: () => void;
  busy?: boolean;
  disabled?: boolean;
  primary?: boolean;
  active?: boolean;
  tone?: ActionTone;
  icon?: ReactNode;
}) {
  const theme = useScoutPalette();
  const isDisabled = Boolean(busy || disabled);
  const palette = tone !== 'default' ? tonePalette[tone] : undefined;
  const labelColor = primary ? ink.black : palette ? palette.text : active ? ink.accent : ink.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: isDisabled, selected: Boolean(active) }}
      disabled={isDisabled}
      hitSlop={{ top: 6, bottom: 6, left: 4, right: 4 }}
      onPress={onPress}
      style={({ pressed }) => [
        ui.actionBase,
        primary
          ? ui.primary
          : palette
            ? [ui.action, { backgroundColor: palette.bg, borderColor: palette.border }]
            : active
              ? ui.actionActive
              : [
                  ui.action,
                  { backgroundColor: theme.surfaceSoft, borderColor: theme.lineStrong },
                ],
        pressed && !isDisabled ? ui.actionPressed : null,
        isDisabled ? ui.actionDisabled : null,
      ]}
    >
      {busy ? <Spinner size="sm" color={primary ? ink.black : labelColor} /> : icon}
      <Text numberOfLines={1} style={[ui.actionLabel, { color: labelColor }]}>
        {title}
      </Text>
    </Pressable>
  );
});

export function IconAction({
  label,
  onPress,
  active,
  disabled,
  icon,
}: {
  label: string;
  onPress?: () => void;
  active?: boolean;
  disabled?: boolean;
  icon: ReactNode;
}) {
  const palette = useScoutPalette();
  return (
    <PressableFeedback
      onPress={onPress}
      isDisabled={disabled}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={[
        ui.iconAction,
        { backgroundColor: palette.surfaceSoft, borderColor: palette.line },
        active ? ui.iconActionActive : null,
      ]}
    >
      {icon}
    </PressableFeedback>
  );
}

export function StoryImage({ uri, featured = false }: { uri?: string; featured?: boolean }) {
  const palette = useScoutPalette();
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
        style={{ width: '100%', height: featured ? 228 : 172, backgroundColor: palette.raised }}
      />
    </View>
  );
}

const dateFormatter = new Intl.DateTimeFormat('en', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
});

export function prettyDate(date: number | null | undefined) {
  return date && Number.isFinite(date) ? dateFormatter.format(date) : 'Date unavailable';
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
  screenFrame: {
    width: '100%',
    maxWidth: 740,
    alignSelf: 'center',
  },
  pageTitle: {
    color: ink.text,
    fontSize: 24,
    lineHeight: 30,
    fontWeight: '800',
    letterSpacing: -0.45,
  },
  header: { gap: 10, paddingTop: 10, paddingBottom: 12 },
  topline: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    minHeight: 36,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 9 },
  mark: {
    width: 30,
    height: 30,
    borderRadius: 10,
    borderColor: ink.accentBorder,
    borderWidth: 1,
    backgroundColor: ink.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  wordmark: { fontSize: 11.5, letterSpacing: 1.6, color: ink.text, fontWeight: '800' },
  title: {
    fontSize: 30,
    letterSpacing: -0.9,
    lineHeight: 36,
    color: ink.text,
    fontWeight: '800',
  },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 9, marginBottom: 10 },
  searchBox: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 13,
    paddingRight: 7,
    gap: 6,
    backgroundColor: ink.glass,
    borderRadius: 16,
    borderColor: ink.lineStrong,
    borderTopColor: ink.specular,
    borderWidth: 1,
  },
  clearBtn: {
    width: 28,
    height: 28,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: ink.surfaceSoft,
  },
  inlineSearchBtn: {
    height: 32,
    paddingHorizontal: 14,
    borderRadius: 11,
    backgroundColor: ink.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  inlineSearchText: {
    color: ink.black,
    fontSize: 12.5,
    fontWeight: '800',
  },
  input: {
    flex: 1,
    minWidth: 0,
    color: ink.text,
    backgroundColor: 'transparent',
    borderWidth: 0,
    fontSize: 14,
    minHeight: 44,
    paddingHorizontal: 6,
  },
  filterButton: {
    width: 44,
    height: 44,
    borderRadius: 16,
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
    top: 7,
    right: 7,
    width: 7,
    height: 7,
    borderRadius: 999,
    backgroundColor: ink.accent,
  },
  choicesGroup: { gap: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, alignItems: 'center' },
  horizontalRow: { flexDirection: 'row', gap: 7, alignItems: 'center', paddingRight: 6 },
  chip: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    minHeight: 33,
    justifyContent: 'center',
    borderColor: ink.line,
    borderWidth: 1,
    borderRadius: 999,
    backgroundColor: ink.glass,
  },
  chipActive: { borderColor: ink.accentBorder, backgroundColor: ink.accentSoft },
  chipText: {
    fontSize: 12,
    color: ink.secondary,
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
  chipTextActive: { color: ink.accent, fontWeight: '700' },
  label: { fontSize: 13, fontWeight: '700', color: ink.text },
  panel: {
    backgroundColor: ink.panel,
    borderColor: ink.line,
    borderTopColor: ink.specular,
    borderWidth: 1,
    borderRadius: 20,
    padding: 16,
    gap: 13,
  },
  empty: {
    borderWidth: 1,
    borderColor: ink.line,
    borderRadius: 22,
    backgroundColor: ink.panel,
    padding: 26,
    gap: 12,
    alignItems: 'center',
  },
  emptyText: { fontSize: 14, color: ink.secondary, textAlign: 'center', lineHeight: 20 },
  actionBase: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  actionPressed: {
    opacity: 0.72,
  },
  actionDisabled: {
    opacity: 0.45,
  },
  action: {
    backgroundColor: ink.surfaceSoft,
    borderColor: ink.lineStrong,
    borderWidth: 1,
    borderRadius: 999,
    minHeight: 34,
    paddingHorizontal: 12,
  },
  actionActive: {
    backgroundColor: ink.accentSoft,
    borderColor: ink.accentBorder,
    borderWidth: 1,
    borderRadius: 999,
    minHeight: 34,
    paddingHorizontal: 12,
  },
  iconAction: {
    width: 34,
    height: 34,
    borderRadius: 999,
    backgroundColor: ink.surfaceSoft,
    borderColor: ink.line,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconActionActive: {
    backgroundColor: ink.accentSoft,
    borderColor: ink.accentBorder,
  },
  actionLabel: { fontSize: 12, fontWeight: '700' },
  primary: {
    backgroundColor: ink.accent,
    borderRadius: 999,
    minHeight: 36,
    paddingHorizontal: 15,
  },
  error: { color: ink.danger, fontSize: 13, lineHeight: 19 },
  errorBanner: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 14,
    borderWidth: 1,
  },
  errorBannerText: {
    flex: 1,
    minWidth: 160,
    fontSize: 12.5,
    lineHeight: 18,
    fontWeight: '600',
  },
  keyPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5.5,
    paddingHorizontal: 11,
    paddingVertical: 6.5,
    minHeight: 36,
    borderRadius: 999,
    borderWidth: 1,
  },
  keyPillReady: {
    backgroundColor: ink.liveSoft,
    borderColor: ink.liveBorder,
  },
  keyPillInvalid: {
    backgroundColor: ink.dangerSoft,
    borderColor: ink.dangerBorder,
  },
  keyPillMissing: {
    backgroundColor: ink.amberSoft,
    borderColor: ink.amberBorder,
  },
  keyPillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  small: { color: ink.secondary, fontSize: 12, lineHeight: 17 },
  text: { color: ink.secondary, fontSize: 14, lineHeight: 21 },
  heading: { color: ink.text, fontSize: 19, fontWeight: '700', letterSpacing: -0.3 },
  divider: { height: 1, backgroundColor: ink.line },
});

const getDeskUiStyles = createThemedStyles((p) => ({
  root: { backgroundColor: p.bg },
  panel: {
    backgroundColor: p.panel,
    borderColor: p.line,
    borderTopColor: p.specular,
  },
  chip: {
    backgroundColor: p.glass,
    borderColor: p.line,
  },
  divider: {
    backgroundColor: p.line,
  },
}));

export function useDeskUi() {
  return getDeskUiStyles(useThemeMode());
}
