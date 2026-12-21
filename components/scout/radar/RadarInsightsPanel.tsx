import { PressableFeedback } from 'heroui-native';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Sparkles,
  TrendingUp,
  Users,
} from 'lucide-react-native';
import { memo, useState } from 'react';
import { I18nManager, Text, View } from 'react-native';
import Svg, { Rect } from 'react-native-svg';
import { displayFaText, hasPersianScript } from '@/components/scout/DeskUI';
import type { ContentGapItem } from '@/lib/scout/content-gap';
import type { OpportunityAnalysis } from '@/lib/scout/opportunity';
import { faFont } from '@/lib/scout/theme';
import { createThemedStyles, useScoutPalette, useThemeMode } from '@/lib/scout/use-theme';
import type { TitleFormat } from '@/lib/scout/vendor/openoutlier-scoring';

function compactCount(value: number): string {
  if (value >= 1_000_000_000) return (value / 1_000_000_000).toFixed(1) + 'B';
  if (value >= 1_000_000) return (value / 1_000_000).toFixed(1) + 'M';
  if (value >= 1_000) return (value / 1_000).toFixed(1) + 'K';
  return Math.round(value).toString();
}

export function formatTitleFormatLabel(value: string): string {
  if (value === 'number-led') return 'Number-led';
  if (value === 'how-to') return 'How-to';
  if (value === 'personal-story') return 'Personal story';
  if (value === 'question') return 'Question';
  return 'Statement';
}

type Props = {
  analysis: OpportunityAnalysis;
  contentGaps?: ContentGapItem[];
  onTopicGaps?: ContentGapItem[];
  freshHeadlines?: ContentGapItem[];
  activeFormat: TitleFormat | 'all';
  onSelectFormat: (format: TitleFormat | 'all') => void;
  onSelectPattern: (pattern: string) => void;
  onOpenChannelAnalyzer: (channelTarget?: string) => void;
  scanning?: boolean;
};

const TITLE_FORMAT_ORDER: readonly TitleFormat[] = [
  'number-led',
  'question',
  'how-to',
  'personal-story',
  'statement',
];

export const RadarInsightsPanel = memo(function RadarInsightsPanel({
  analysis,
  contentGaps = [],
  onTopicGaps,
  freshHeadlines,
  activeFormat,
  onSelectFormat,
  onSelectPattern,
  onOpenChannelAnalyzer,
  scanning = false,
}: Props) {
  const palette = useScoutPalette();
  const styles = getStyles(useThemeMode());
  const [expanded, setExpanded] = useState(false);
  const ChannelChevron = I18nManager.isRTL ? ChevronLeft : ChevronRight;

  const toggleExpanded = () => {
    setExpanded((prev) => !prev);
  };

  const formatEntries = TITLE_FORMAT_ORDER.map((fmt): [TitleFormat, number] => [
    fmt,
    analysis.titleFormats[fmt],
  ]).filter(([, count]) => count > 0);
  const hasLengthSplit = analysis.lengthSplit.shortCount > 0 || analysis.lengthSplit.longCount > 0;

  return (
    <View style={styles.card}>
      {/* Compact 3-metric telemetry bar */}
      <View style={styles.metricsRow}>
        <View style={styles.metricCell}>
          <Text style={styles.metricValue}>
            {analysis.medianViews !== null ? compactCount(analysis.medianViews) : '—'}
          </Text>
          <Text style={styles.metricLabel}>Median views</Text>
        </View>
        <View style={styles.divider} />
        <View style={styles.metricCell}>
          <Text style={[styles.metricValue, analysis.bandCounts.fire > 0 && styles.metricLive]}>
            {analysis.bandCounts.fire}
          </Text>
          <Text style={styles.metricLabel}>
            {analysis.bandCounts.fire === 1 ? 'Breakout' : 'Breakouts'}
          </Text>
        </View>
        <View style={styles.divider} />
        <View style={styles.metricCell}>
          <Text style={styles.metricValue}>
            {analysis.medianViewsPerDay !== null
              ? compactCount(analysis.medianViewsPerDay) + '/d'
              : `${analysis.scoredVideos}/${analysis.analyzedVideos}`}
          </Text>
          <Text style={styles.metricLabel}>
            {analysis.medianViewsPerDay !== null ? 'Median pace' : 'Scored'}
          </Text>
        </View>
      </View>

      {/* Expandable intelligence trigger */}
      <PressableFeedback
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={toggleExpanded}
        style={styles.toggleRow}
      >
        <View style={styles.toggleLeft}>
          <Sparkles size={13} color={palette.accent} strokeWidth={1.9} />
          <Text style={styles.toggleTitle}>Signals, hooks & channels</Text>
          <Text numberOfLines={1} style={styles.toggleMeta}>
            {analysis.scoredVideos}/{analysis.analyzedVideos} vs sample
            {analysis.avgEngagementPct !== null
              ? ` · ${analysis.avgEngagementPct.toFixed(1)}% eng`
              : ''}
          </Text>
        </View>
        {expanded ? (
          <ChevronUp size={15} color={palette.quiet} strokeWidth={2} />
        ) : (
          <ChevronDown size={15} color={palette.quiet} strokeWidth={2} />
        )}
      </PressableFeedback>

      {expanded && (
        <View style={styles.details}>
          {/* Compact SVG band proportion bar */}
          {(() => {
            const { fire, hot, warm, unscored } = analysis.bandCounts;
            const totalBands = fire + hot + warm + unscored;
            if (totalBands <= 0) return null;
            const fireW = (fire / totalBands) * 100;
            const hotW = (hot / totalBands) * 100;
            const warmW = (warm / totalBands) * 100;
            const unscoredW = Math.max(0, 100 - fireW - hotW - warmW);
            return (
              <View style={styles.section}>
                <View style={styles.bandHeadRow}>
                  <Text style={styles.sectionLabel}>Score bands</Text>
                  <Text style={styles.bandLegendText}>
                    <Text style={{ color: palette.live }}>●</Text> {fire} ·{' '}
                    <Text style={{ color: palette.amber }}>●</Text> {hot} ·{' '}
                    <Text style={{ color: palette.accent }}>●</Text> {warm}
                    {unscored > 0 ? (
                      <>
                        {' · '}
                        <Text style={{ color: palette.quiet }}>●</Text> {unscored}
                      </>
                    ) : null}
                  </Text>
                </View>
                <View style={styles.bandTrack}>
                  <Svg
                    width="100%"
                    height={7}
                    viewBox="0 0 100 7"
                    preserveAspectRatio="none"
                    accessible={false}
                  >
                    {fireW > 0 && <Rect x={0} y={0} width={fireW} height={7} fill={palette.live} />}
                    {hotW > 0 && (
                      <Rect x={fireW} y={0} width={hotW} height={7} fill={palette.amber} />
                    )}
                    {warmW > 0 && (
                      <Rect x={fireW + hotW} y={0} width={warmW} height={7} fill={palette.accent} />
                    )}
                    {unscoredW > 0 && (
                      <Rect
                        x={fireW + hotW + warmW}
                        y={0}
                        width={unscoredW}
                        height={7}
                        fill={palette.lineStrong}
                      />
                    )}
                  </Svg>
                </View>
              </View>
            );
          })()}

          {/* Title format filter pills */}
          {formatEntries.length > 0 && (
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>Title formats</Text>
              <View style={styles.chipWrap}>
                {formatEntries.map(([fmt, count]) => {
                  const selected = activeFormat === fmt;
                  return (
                    <PressableFeedback
                      key={fmt}
                      accessibilityRole="button"
                      accessibilityState={{ selected }}
                      hitSlop={{ top: 9, bottom: 9 }}
                      onPress={() => {
                        onSelectFormat(selected ? 'all' : fmt);
                      }}
                      style={[styles.miniChip, selected && styles.miniChipActive]}
                    >
                      <Text
                        numberOfLines={1}
                        style={[styles.miniChipText, selected && styles.miniChipTextActive]}
                      >
                        {formatTitleFormatLabel(fmt)} · {count}
                      </Text>
                    </PressableFeedback>
                  );
                })}
              </View>
            </View>
          )}

          {/* Recurring title hooks (multi-word phrases + keywords) from OpenOutlier */}
          {(analysis.topPhrases.length > 0 || analysis.topPatterns.length > 0) && (
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>Recurring title hooks</Text>
              <View style={styles.chipWrap}>
                {[...analysis.topPhrases, ...analysis.topPatterns].map((word) => {
                  const isFa = hasPersianScript(word);
                  return (
                    <PressableFeedback
                      key={word}
                      isDisabled={scanning}
                      accessibilityRole="button"
                      accessibilityLabel={`Scan topic ${word}`}
                      accessibilityState={{ disabled: scanning }}
                      hitSlop={{ top: 9, bottom: 9 }}
                      onPress={() => {
                        if (!scanning) onSelectPattern(word);
                      }}
                      style={[styles.patternChip, scanning && { opacity: 0.45 }]}
                    >
                      <Text numberOfLines={1} style={[styles.patternText, isFa && styles.faRtl]}>
                        {isFa ? displayFaText(word) : word}
                      </Text>
                    </PressableFeedback>
                  );
                })}
              </View>
            </View>
          )}

          {/* News-to-YouTube Content Gaps (on-topic vs fresh headlines outside query) */}
          {(() => {
            const hasSplit = onTopicGaps !== undefined || freshHeadlines !== undefined;
            const topicList = hasSplit ? (onTopicGaps ?? []) : contentGaps;
            const freshList = hasSplit ? (freshHeadlines ?? []) : [];
            const renderGapRows = (list: ContentGapItem[]) => (
              <View style={styles.pairList}>
                {list.map((gap) => {
                  const gapFa = hasPersianScript(gap.label);
                  return (
                    <PressableFeedback
                      key={gap.id}
                      isDisabled={scanning}
                      accessibilityRole="button"
                      accessibilityLabel={`Scan news gap ${gap.query}`}
                      onPress={() => {
                        if (!scanning) onSelectPattern(gap.query);
                      }}
                      style={[styles.gapRow, scanning && { opacity: 0.45 }]}
                    >
                      <Text numberOfLines={1} style={[styles.pairText, gapFa && styles.faRtl]}>
                        {gapFa ? displayFaText(gap.label) : gap.label}
                      </Text>
                      <Text numberOfLines={1} style={styles.pairSub}>
                        {gap.coverageStatus === 'untracked'
                          ? 'No matching videos'
                          : `${gap.matchingVideos} weak/few ${gap.matchingVideos === 1 ? 'match' : 'matches'}`}{' '}
                        · {gap.storyCount} {gap.storyCount === 1 ? 'source' : 'sources'}
                      </Text>
                    </PressableFeedback>
                  );
                })}
              </View>
            );
            return (
              <>
                {topicList.length > 0 && (
                  <View style={styles.section}>
                    <Text style={styles.sectionLabel}>
                      {hasSplit ? 'On-topic news gaps' : 'Space news vs YouTube gaps'}
                    </Text>
                    {renderGapRows(topicList)}
                  </View>
                )}
                {freshList.length > 0 && (
                  <View style={styles.section}>
                    <Text style={styles.sectionLabel}>Fresh headlines to scan</Text>
                    {renderGapRows(freshList)}
                  </View>
                )}
              </>
            );
          })()}

          {/* Length split (Long vs Short <=3m) */}
          {hasLengthSplit && (
            <View style={styles.section}>
              <Text style={styles.sectionLabel}>Duration split</Text>
              <View style={styles.splitRow}>
                <View style={styles.splitBox}>
                  <Text style={styles.splitTitle}>Long-form</Text>
                  <Text style={styles.splitVal}>
                    {analysis.lengthSplit.longCount}{' '}
                    {analysis.lengthSplit.longCount === 1 ? 'video' : 'videos'}
                    {analysis.lengthSplit.longMedianViews !== null
                      ? ` · ${compactCount(analysis.lengthSplit.longMedianViews)} med`
                      : ''}
                  </Text>
                </View>
                <View style={styles.splitBox}>
                  <Text style={styles.splitTitle}>Short (≤3m)</Text>
                  <Text style={styles.splitVal}>
                    {analysis.lengthSplit.shortCount}{' '}
                    {analysis.lengthSplit.shortCount === 1 ? 'video' : 'videos'}
                    {analysis.lengthSplit.shortMedianViews !== null
                      ? ` · ${compactCount(analysis.lengthSplit.shortMedianViews)} med`
                      : ''}
                  </Text>
                </View>
              </View>
            </View>
          )}

          {/* Top channels in this topic sample */}
          {analysis.topChannels.length > 0 && (
            <View style={styles.section}>
              <View style={styles.sectionHead}>
                <View style={styles.sectionHeadLeft}>
                  <Users size={12} color={palette.accent} strokeWidth={2} />
                  <Text style={styles.sectionLabel}>Active creators in sample</Text>
                </View>
                <PressableFeedback
                  accessibilityRole="button"
                  hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}
                  onPress={() => onOpenChannelAnalyzer()}
                  style={styles.inlineLink}
                >
                  <Text style={styles.inlineLinkText}>
                    {I18nManager.isRTL ? '← Channel Analyzer' : 'Channel Analyzer →'}
                  </Text>
                </PressableFeedback>
              </View>
              <View style={styles.channelList}>
                {analysis.topChannels.map((ch) => {
                  const chFa = hasPersianScript(ch.channel);
                  const rowContent = (
                    <>
                      <Text numberOfLines={1} style={[styles.channelName, chFa && styles.faRtl]}>
                        {chFa ? displayFaText(ch.channel) : ch.channel}
                      </Text>
                      <Text numberOfLines={1} style={styles.channelStat}>
                        {ch.count} {ch.count === 1 ? 'vid' : 'vids'}
                        {ch.subscribers !== null ? ` · ${compactCount(ch.subscribers)} subs` : ''}
                        {ch.avgViewsPerDay !== null
                          ? ` · ${compactCount(ch.avgViewsPerDay)}/d`
                          : ''}
                      </Text>
                      {ch.channelId && (
                        <ChannelChevron size={13} color={palette.accent} strokeWidth={2} />
                      )}
                    </>
                  );
                  const channelKey = ch.channelId ? `id:${ch.channelId}` : `name:${ch.channel}`;
                  if (ch.channelId) {
                    const targetId = ch.channelId;
                    return (
                      <PressableFeedback
                        key={channelKey}
                        accessibilityRole="button"
                        accessibilityLabel={`Open ${ch.channel} in Channel Analyzer`}
                        onPress={() => onOpenChannelAnalyzer(targetId)}
                        style={styles.channelRow}
                      >
                        {rowContent}
                      </PressableFeedback>
                    );
                  }
                  return (
                    <View key={channelKey} style={styles.channelRow}>
                      {rowContent}
                    </View>
                  );
                })}
              </View>
            </View>
          )}

          {/* Repeated angle clusters from OpenOutlier similarityScore */}
          {analysis.similarPairs.length > 0 && (
            <View style={styles.section}>
              <View style={styles.sectionHeadLeft}>
                <TrendingUp size={12} color={palette.amber} strokeWidth={2} />
                <Text style={styles.sectionLabel}>Repeated angles</Text>
              </View>
              <View style={styles.pairList}>
                {(() => {
                  const seenPairKeys = new Map<string, number>();
                  return analysis.similarPairs.map((pair) => {
                    const baseKey = `${pair.leftTitle}::${pair.rightTitle}`;
                    const occurrence = (seenPairKeys.get(baseKey) ?? 0) + 1;
                    seenPairKeys.set(baseKey, occurrence);
                    const pairKey = occurrence === 1 ? baseKey : `${baseKey}#${occurrence}`;
                    const leftFa = hasPersianScript(pair.leftTitle);
                    const rightFa = hasPersianScript(pair.rightTitle);
                    return (
                      <View key={pairKey} style={styles.pairRow}>
                        <Text numberOfLines={1} style={[styles.pairText, leftFa && styles.faRtl]}>
                          {leftFa ? displayFaText(pair.leftTitle) : pair.leftTitle}
                        </Text>
                        <Text numberOfLines={1} style={[styles.pairSub, rightFa && styles.faRtl]}>
                          ↔ {rightFa ? displayFaText(pair.rightTitle) : pair.rightTitle} (
                          {Math.round(pair.similarity * 100)}%)
                        </Text>
                      </View>
                    );
                  });
                })()}
              </View>
            </View>
          )}

          <Text style={styles.methodNote}>
            {analysis.sampleNote}.{' '}
            {analysis.subscribersLoaded
              ? 'Subscriber-adjusted peer scores active'
              : 'Sample-relative peer scores'}
            : Breakout ≥ 10, Momentum ≥ 5, Baseline &lt; 5. Duration ≤3m is an estimate for Shorts.
          </Text>
        </View>
      )}
    </View>
  );
});

const getStyles = createThemedStyles((p) => {
  const softInset = p.isObsidian ? p.surfaceSoft : 'rgba(186, 222, 255, 0.035)';
  return {
    card: {
      borderRadius: 18,
      borderWidth: 1,
      borderColor: p.line,
      borderTopColor: p.specular,
      backgroundColor: p.panel,
      overflow: 'hidden',
    },
    metricsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 11,
      paddingHorizontal: 10,
    },
    metricCell: {
      flex: 1,
      alignItems: 'center',
      gap: 2,
    },
    metricValue: {
      color: p.text,
      fontSize: 15,
      fontWeight: '800',
      fontVariant: ['tabular-nums'],
    },
    metricLive: {
      color: p.live,
    },
    metricLabel: {
      color: p.quiet,
      fontSize: 11,
      fontWeight: '600',
    },
    divider: {
      width: 1,
      height: 24,
      backgroundColor: p.line,
    },
    toggleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      paddingHorizontal: 13,
      paddingVertical: 10,
      borderTopWidth: 1,
      borderTopColor: p.line,
      backgroundColor: softInset,
    },
    toggleLeft: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      minWidth: 0,
    },
    toggleTitle: {
      color: p.secondary,
      fontSize: 12,
      fontWeight: '700',
    },
    toggleMeta: {
      color: p.quiet,
      fontSize: 11,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
    },
    details: {
      paddingHorizontal: 13,
      paddingVertical: 12,
      gap: 13,
      borderTopWidth: 1,
      borderTopColor: p.line,
    },
    section: {
      gap: 7,
    },
    sectionHead: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    sectionHeadLeft: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    sectionLabel: {
      color: p.quiet,
      fontSize: 11,
      fontWeight: '700',
    },
    chipWrap: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 6,
    },
    miniChip: {
      borderRadius: 999,
      borderWidth: 1,
      borderColor: p.line,
      backgroundColor: p.surfaceSoft,
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    miniChipActive: {
      borderColor: p.accentBorder,
      backgroundColor: p.accentSoft,
    },
    miniChipText: {
      color: p.secondary,
      fontSize: 11.5,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
    },
    miniChipTextActive: {
      color: p.accent,
      fontWeight: '700',
    },
    patternChip: {
      borderRadius: 999,
      borderWidth: 1,
      borderColor: p.nebulaBorder,
      backgroundColor: p.nebulaSoft,
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    patternText: {
      color: p.nebula,
      fontSize: 11.5,
      fontWeight: '700',
    },
    splitRow: {
      flexDirection: 'row',
      gap: 8,
    },
    splitBox: {
      flex: 1,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: p.line,
      backgroundColor: softInset,
      paddingHorizontal: 10,
      paddingVertical: 8,
      gap: 2,
    },
    splitTitle: {
      color: p.text,
      fontSize: 12,
      fontWeight: '700',
    },
    splitVal: {
      color: p.quiet,
      fontSize: 11,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
    },
    inlineLink: {
      paddingVertical: 2,
      paddingHorizontal: 4,
    },
    inlineLinkText: {
      color: p.accent,
      fontSize: 11,
      fontWeight: '700',
    },
    channelList: {
      gap: 5,
    },
    channelRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
      paddingVertical: 5,
      paddingHorizontal: 9,
      borderRadius: 10,
      backgroundColor: softInset,
    },
    channelName: {
      flex: 1,
      color: p.text,
      fontSize: 12,
      fontWeight: '600',
    },
    channelStat: {
      color: p.quiet,
      fontSize: 11,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
    },
    pairList: {
      gap: 6,
    },
    bandHeadRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    bandLegendText: {
      color: p.quiet,
      fontSize: 11,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
    },
    bandTrack: {
      height: 7,
      borderRadius: 999,
      overflow: 'hidden',
      backgroundColor: p.surfaceSoft,
    },
    pairRow: {
      paddingVertical: 6,
      paddingHorizontal: 9,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: p.amberBorder,
      backgroundColor: p.amberSoft,
      gap: 2,
    },
    gapRow: {
      paddingVertical: 6,
      paddingHorizontal: 9,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: p.liveBorder,
      backgroundColor: p.liveSoft,
      gap: 2,
    },
    pairText: {
      color: p.text,
      fontSize: 11.5,
      fontWeight: '600',
    },
    pairSub: {
      color: p.quiet,
      fontSize: 11,
      fontVariant: ['tabular-nums'],
    },
    methodNote: {
      color: p.quiet,
      fontSize: 11,
      lineHeight: 16,
    },
    faRtl: {
      fontFamily: faFont.medium,
      writingDirection: 'rtl',
      textAlign: 'right',
    },
  };
});
