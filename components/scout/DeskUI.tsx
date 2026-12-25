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
  Sparkles,
  Telescope,
  X,
} from 'lucide-react-native';
import { memo, useState, type ReactNode } from 'react';
import { Linking, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { faFont, ink, type ScoutPalette } from '@/lib/scout/theme';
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
  const palette = useScoutPalette();
  const deskUi = useDeskUi();
  return (
    <View style={ui.header}>
      <View style={ui.topline}>
        <View style={ui.brand}>
          <View style={[ui.mark, deskUi.mark]}>
            <Orbit size={16} color={palette.accent} strokeWidth={1.85} />
          </View>
          <Text style={[ui.wordmark, deskUi.wordmark]}>
            MOHSEN <Text style={{ color: palette.accent }}>SCOUT</Text>
          </Text>
        </View>
        {!!right && <View style={ui.headerActions}>{right}</View>}
      </View>
      <Text accessibilityRole="header" style={[ui.title, deskUi.title]}>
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
  const deskUi = useDeskUi();
  return (
    <View style={ui.searchRow}>
      <View style={[ui.searchBox, deskUi.searchBox]}>
        <Search size={16} strokeWidth={1.85} color={palette.quiet} />
        <Input
          aria-label={placeholder}
          value={value}
          onChangeText={onChange}
          placeholder={placeholder}
          placeholderTextColor={palette.quiet}
          returnKeyType="search"
          onSubmitEditing={submit}
          autoCorrect={false}
          style={[ui.input, deskUi.input]}
        />
        {value.length > 0 && (
          <PressableFeedback
            onPress={() => onChange('')}
            accessibilityRole="button"
            accessibilityLabel="Clear search"
            hitSlop={8}
            style={[ui.clearBtn, deskUi.clearBtn]}
          >
            <X size={14} strokeWidth={2} color={palette.secondary} />
          </PressableFeedback>
        )}
        {showSubmitButton && submit && (
          <PressableFeedback
            onPress={submit}
            isDisabled={submitBusy}
            accessibilityRole="button"
            accessibilityLabel="Run search"
            style={[ui.inlineSearchBtn, deskUi.inlineSearchBtn]}
          >
            {submitBusy ? (
              <Spinner size="sm" color={palette.black} />
            ) : (
              <Text style={[ui.inlineSearchText, deskUi.inlineSearchText]}>Go</Text>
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
              deskUi.filterButton,
              expanded || hasActiveFilters
                ? [ui.filterButtonActive, deskUi.filterButtonActive]
                : null,
            ]}
          >
            <SlidersHorizontal size={17} color={palette.accent} strokeWidth={1.85} />
          </Button>
          {hasActiveFilters && (
            <View pointerEvents="none" style={[ui.filterDot, deskUi.filterDot]} />
          )}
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
  const deskUi = useDeskUi();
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
        style={[ui.chip, deskUi.chip, active ? [ui.chipActive, deskUi.chipActive] : null]}
      >
        <Text
          numberOfLines={1}
          style={[
            ui.chipText,
            deskUi.chipText,
            active ? [ui.chipTextActive, deskUi.chipTextActive] : null,
          ]}
        >
          {option.label}
        </Text>
      </PressableFeedback>
    );
  });

  return (
    <View style={ui.choicesGroup}>
      {label && <Text style={[ui.label, deskUi.label]}>{label}</Text>}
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
  const deskUi = useDeskUi();
  const Icon = error ? AlertCircle : Telescope;
  return (
    <View style={[ui.empty, deskUi.empty]}>
      <Icon size={24} strokeWidth={1.8} color={error ? palette.danger : palette.accent} />
      <Text style={[ui.emptyText, deskUi.emptyText]}>{text}</Text>
      {action && <Action title={action} onPress={onPress} />}
    </View>
  );
}

export function ErrorText({ children }: { children: ReactNode }) {
  const deskUi = useDeskUi();
  return (
    <Text accessibilityRole="alert" style={[ui.error, deskUi.error]}>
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
  const palette = useScoutPalette();
  const isAmber = tone === 'amber';
  const color = isAmber ? palette.amber : palette.danger;
  const Icon = isAmber ? AlertTriangle : AlertCircle;
  return (
    <View
      accessibilityRole="alert"
      style={[
        ui.errorBanner,
        isAmber
          ? { backgroundColor: palette.amberSoft, borderColor: palette.amberBorder }
          : { backgroundColor: palette.dangerSoft, borderColor: palette.dangerBorder },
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
  const palette = useScoutPalette();
  const deskUi = useDeskUi();
  const isInvalid = configured && status === 'Invalid';
  const isReady = configured && !isInvalid;
  const color = isReady ? palette.live : isInvalid ? palette.danger : palette.amber;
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
        isReady
          ? [ui.keyPillReady, deskUi.keyPillReady]
          : isInvalid
            ? [ui.keyPillInvalid, deskUi.keyPillInvalid]
            : [ui.keyPillMissing, deskUi.keyPillMissing],
      ]}
    >
      <Icon size={12.5} color={color} strokeWidth={2} />
      <Text numberOfLines={1} style={[ui.keyPillText, { color }]}>
        {label}
      </Text>
    </PressableFeedback>
  );
}

export function GeminiApiStatusPill({
  configured,
  status,
  groqConfigured = false,
  groqStatus = 'Not configured',
  aiProviderMode = 'auto',
  onPress,
  compact = false,
  accessibilityLabel = 'Configure AI Research API keys in Settings',
}: {
  configured: boolean;
  status: string;
  groqConfigured?: boolean;
  groqStatus?: string;
  aiProviderMode?: 'auto' | 'gemini' | 'groq';
  onPress: () => void;
  compact?: boolean;
  accessibilityLabel?: string;
}) {
  const palette = useScoutPalette();
  const deskUi = useDeskUi();
  const useGroqPrimary = aiProviderMode === 'groq' || (aiProviderMode === 'auto' && !configured && groqConfigured);
  const activeConfigured = useGroqPrimary ? groqConfigured : configured;
  const activeStatus = useGroqPrimary ? groqStatus : status;
  const isInvalid = activeConfigured && activeStatus === 'Invalid';
  const isQuota = activeConfigured && activeStatus === 'Quota';
  const isReady = activeConfigured && !isInvalid && !isQuota;
  const color = isReady
    ? palette.nebula
    : isInvalid
      ? palette.danger
      : isQuota
        ? palette.amber
        : palette.quiet;
  const Icon = isReady ? Sparkles : isInvalid ? AlertTriangle : isQuota ? AlertCircle : Sparkles;
  const label = useGroqPrimary
    ? isReady
      ? compact
        ? 'Groq'
        : 'Groq Ready'
      : isInvalid
        ? compact
          ? 'Groq!'
          : 'Groq Invalid'
        : isQuota
          ? compact
            ? 'Quota'
            : 'Groq Quota'
          : compact
            ? 'Set Groq'
            : 'Set Groq'
    : isReady
      ? compact
        ? groqConfigured
          ? 'AI+'
          : 'AI'
        : groqConfigured
          ? 'Gemini + Groq'
          : 'Gemini Ready'
      : isInvalid
        ? compact
          ? 'AI!'
          : 'Gemini Invalid'
        : isQuota
          ? compact
            ? 'Quota'
            : 'Gemini Quota'
          : compact
            ? 'Set AI'
            : 'Set Gemini';
  return (
    <PressableFeedback
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      hitSlop={6}
      onPress={onPress}
      style={[
        ui.keyPill,
        compact && ui.keyPillCompact,
        isReady
          ? { backgroundColor: palette.nebulaSoft, borderColor: palette.nebulaBorder }
          : isInvalid
            ? [ui.keyPillInvalid, deskUi.keyPillInvalid]
            : isQuota
              ? [ui.keyPillMissing, deskUi.keyPillMissing]
              : { backgroundColor: palette.glass, borderColor: palette.lineStrong },
      ]}
    >
      <Icon size={12} color={color} strokeWidth={2} />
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

function resolveTonePalette(
  tone: Exclude<ActionTone, 'default'>,
  p: ScoutPalette,
): { bg: string; border: string; text: string } {
  if (tone === 'accent') return { bg: p.accentSoft, border: p.accentBorder, text: p.accent };
  if (tone === 'live') return { bg: p.liveSoft, border: p.liveBorder, text: p.live };
  if (tone === 'nebula') return { bg: p.nebulaSoft, border: p.nebulaBorder, text: p.nebula };
  if (tone === 'amber') return { bg: p.amberSoft, border: p.amberBorder, text: p.amber };
  if (tone === 'blue') return { bg: p.blueSoft, border: p.blueBorder, text: p.blue };
  return { bg: p.dangerSoft, border: p.dangerBorder, text: p.danger };
}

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
  const deskUi = useDeskUi();
  const isDisabled = Boolean(busy || disabled);
  const palette = tone !== 'default' ? resolveTonePalette(tone, theme) : undefined;
  const labelColor = primary
    ? theme.black
    : palette
      ? palette.text
      : active
        ? theme.accent
        : theme.text;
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
          ? [ui.primary, deskUi.primary]
          : palette
            ? [ui.action, { backgroundColor: palette.bg, borderColor: palette.border }]
            : active
              ? [ui.actionActive, deskUi.actionActive]
              : [ui.action, { backgroundColor: theme.surfaceSoft, borderColor: theme.lineStrong }],
        pressed && !isDisabled ? ui.actionPressed : null,
        isDisabled ? ui.actionDisabled : null,
      ]}
    >
      {busy ? <Spinner size="sm" color={primary ? theme.black : labelColor} /> : icon}
      <Text
        numberOfLines={1}
        style={[ui.actionLabel, hasPersianScript(title) && ui.actionLabelFa, { color: labelColor }]}
      >
        {hasPersianScript(title) ? displayFaText(title) : title}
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
  const deskUi = useDeskUi();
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
        active ? [ui.iconActionActive, deskUi.iconActionActive] : null,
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

export function formatVideoDateLabel(raw: string | undefined): string {
  const trimmed = raw?.trim();
  if (!trimmed) return '';
  if (/^\d{4}-\d{2}-\d{2}T/.test(trimmed)) {
    const ms = Date.parse(trimmed);
    if (Number.isFinite(ms)) return prettyDate(ms);
  }
  return trimmed;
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
    paddingStart: 13,
    paddingEnd: 7,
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
    end: 7,
    width: 7,
    height: 7,
    borderRadius: 999,
    backgroundColor: ink.accent,
  },
  choicesGroup: { gap: 8 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 7, alignItems: 'center' },
  horizontalRow: { flexDirection: 'row', gap: 7, alignItems: 'center', paddingEnd: 6 },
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
  actionLabelFa: {
    fontFamily: faFont.bold,
    writingDirection: 'rtl',
    letterSpacing: 0,
  },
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
  keyPillCompact: {
    paddingHorizontal: 9,
    paddingVertical: 6,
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

const getDeskUiStyles = createThemedStyles((p: ScoutPalette) => ({
  root: { backgroundColor: p.bg },
  pageTitle: { color: p.text },
  mark: { borderColor: p.accentBorder, backgroundColor: p.accentSoft },
  wordmark: { color: p.text },
  title: { color: p.text },
  searchBox: {
    backgroundColor: p.glass,
    borderColor: p.lineStrong,
    borderTopColor: p.specular,
  },
  clearBtn: { backgroundColor: p.surfaceSoft },
  inlineSearchBtn: { backgroundColor: p.accent },
  inlineSearchText: { color: p.black },
  input: { color: p.text },
  filterButton: { backgroundColor: p.glass, borderColor: p.lineStrong },
  filterButtonActive: { borderColor: p.accentBorder, backgroundColor: p.accentSoft },
  filterDot: { backgroundColor: p.accent },
  panel: {
    backgroundColor: p.panel,
    borderColor: p.line,
    borderTopColor: p.specular,
  },
  chip: {
    backgroundColor: p.glass,
    borderColor: p.line,
  },
  chipActive: {
    borderColor: p.accentBorder,
    backgroundColor: p.accentSoft,
  },
  chipText: { color: p.secondary },
  chipTextActive: { color: p.accent },
  label: { color: p.text },
  empty: { backgroundColor: p.panel, borderColor: p.line },
  emptyText: { color: p.secondary },
  actionActive: { backgroundColor: p.accentSoft, borderColor: p.accentBorder },
  iconActionActive: { backgroundColor: p.accentSoft, borderColor: p.accentBorder },
  primary: { backgroundColor: p.accent },
  keyPillReady: { backgroundColor: p.liveSoft, borderColor: p.liveBorder },
  keyPillInvalid: { backgroundColor: p.dangerSoft, borderColor: p.dangerBorder },
  keyPillMissing: { backgroundColor: p.amberSoft, borderColor: p.amberBorder },
  error: { color: p.danger },
  small: { color: p.secondary },
  text: { color: p.secondary },
  heading: { color: p.text },
  divider: {
    backgroundColor: p.line,
  },
}));

export function useDeskUi() {
  return getDeskUiStyles(useThemeMode());
}
