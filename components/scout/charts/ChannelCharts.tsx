import { memo, useCallback, useMemo, useState } from 'react';
import { Text, View, useWindowDimensions } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Rect, Stop, Text as SvgText } from 'react-native-svg';
import type {
  ChannelTrendSeries,
  DistributionChartBar,
  UploadHeatmapMatrix,
} from '@/lib/scout/channel-charts';
import { createThemedStyles, useScoutPalette } from '@/lib/scout/use-theme';

function useChartWidth(): [number, (measured: number) => void] {
  const { width: windowWidth } = useWindowDimensions();
  // Matches Channel Analyzer frame: 16*2 list padding + 15*2 panel padding + 2 panel border = 64px.
  const fallbackWidth = Math.max(240, Math.floor(Math.min(windowWidth, 740) - 64));
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const width = measuredWidth > 0 ? measuredWidth : fallbackWidth;

  const handleLayoutWidth = useCallback(
    (next: number) => {
      const rounded = Math.floor(next);
      if (rounded > 0 && Math.abs(rounded - width) > 2) {
        setMeasuredWidth(rounded);
      }
    },
    [width],
  );

  return [width, handleLayoutWidth];
}

function compactAxisValue(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '0';
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)}B`;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 100_000 ? 0 : 1)}K`;
  return String(Math.round(value));
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return hex;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  if ([r, g, b].some((n) => Number.isNaN(n))) return hex;
  return `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(3)})`;
}

function circleSubpath(cx: number, cy: number, r: number): string {
  const x0 = (cx - r).toFixed(1);
  const cyStr = cy.toFixed(1);
  const rStr = r.toFixed(1);
  const dStr = (r * 2).toFixed(1);
  return `M ${x0} ${cyStr} a ${rStr},${rStr} 0 1,0 ${dStr},0 a ${rStr},${rStr} 0 1,0 -${dStr},0`;
}

export const ChannelTrendChart = memo(function ChannelTrendChart({
  series,
}: {
  series: ChannelTrendSeries;
}) {
  const palette = useScoutPalette();
  const styles = getStyles(palette.mode);
  const [width, setMeasuredWidth] = useChartWidth();

  const height = 176;
  const padTop = 14;
  const padRight = 14;
  const padBottom = 26;
  const padLeft = 42;
  const plotW = Math.max(10, width - padLeft - padRight);
  const plotH = Math.max(10, height - padTop - padBottom);
  const upperBound = Math.max(series.maxViews, series.medianViews, 1);

  const geometry = useMemo(() => {
    if (width <= 0 || series.points.length < 2) return null;
    const coords = series.points.map((pt) => {
      const x = padLeft + pt.xRatio * plotW;
      const y = padTop + (1 - pt.yRatio) * plotH;
      return { band: pt.band, x, y };
    });
    const linePath = coords
      .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x.toFixed(1)} ${pt.y.toFixed(1)}`)
      .join(' ');
    const first = coords[0];
    const last = coords[coords.length - 1];
    if (!first || !last) return null;
    const baseY = padTop + plotH;
    const areaPath = `${linePath} L ${last.x.toFixed(1)} ${baseY.toFixed(1)} L ${first.x.toFixed(1)} ${baseY.toFixed(1)} Z`;
    const medianY = padTop + (1 - series.medianRatio) * plotH;
    const rightX = (width - padRight).toFixed(1);
    const gridPath = [0, 0.5, 1]
      .map((tick) => {
        const y = (padTop + (1 - tick) * plotH).toFixed(1);
        return `M ${padLeft} ${y} L ${rightX} ${y}`;
      })
      .join(' ');

    // Batch up to ~80 individual SVG circle views into at most 5 grouped Path primitives.
    const fireHaloSubpaths: string[] = [];
    const hotHaloSubpaths: string[] = [];
    const fireDotSubpaths: string[] = [];
    const hotDotSubpaths: string[] = [];
    const baseDotSubpaths: string[] = [];
    for (const pt of coords) {
      if (pt.band === 'fire') {
        fireHaloSubpaths.push(circleSubpath(pt.x, pt.y, 5.8));
        fireDotSubpaths.push(circleSubpath(pt.x, pt.y, 3.8));
      } else if (pt.band === 'hot') {
        hotHaloSubpaths.push(circleSubpath(pt.x, pt.y, 5.8));
        hotDotSubpaths.push(circleSubpath(pt.x, pt.y, 3.2));
      } else {
        baseDotSubpaths.push(circleSubpath(pt.x, pt.y, 2.3));
      }
    }

    return {
      linePath,
      areaPath,
      medianY,
      gridPath,
      fireHaloPath: fireHaloSubpaths.join(' '),
      hotHaloPath: hotHaloSubpaths.join(' '),
      fireDotPath: fireDotSubpaths.join(' '),
      hotDotPath: hotDotSubpaths.join(' '),
      baseDotPath: baseDotSubpaths.join(' '),
    };
  }, [plotH, plotW, series.medianRatio, series.points, width]);

  return (
    <View style={styles.wrap}>
      <View
        renderToHardwareTextureAndroid
        shouldRasterizeIOS
        style={styles.canvasWrap}
        onLayout={(e) => setMeasuredWidth(e.nativeEvent.layout.width)}
      >
        {geometry && (
          <Svg width={width} height={height}>
            <Defs>
              <LinearGradient id="channelTrendArea" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0%" stopColor={palette.accent} stopOpacity="0.26" />
                <Stop offset="100%" stopColor={palette.accent} stopOpacity="0.01" />
              </LinearGradient>
            </Defs>

            <Path d={geometry.gridPath} fill="none" stroke={palette.line} strokeWidth={1} />

            {[0, 0.5, 1].map((tick) => {
              const y = padTop + (1 - tick) * plotH;
              const val = tick * upperBound;
              return (
                <SvgText
                  key={tick}
                  x={padLeft - 6}
                  y={y + 3.5}
                  fill={palette.quiet}
                  fontSize={9.5}
                  fontWeight="600"
                  textAnchor="end"
                >
                  {compactAxisValue(val)}
                </SvgText>
              );
            })}

            {series.medianViews > 0 && (
              <>
                <Path
                  d={`M ${padLeft} ${geometry.medianY.toFixed(1)} L ${(width - padRight).toFixed(1)} ${geometry.medianY.toFixed(1)}`}
                  fill="none"
                  stroke={palette.amber}
                  strokeWidth={1.2}
                  strokeDasharray="4 4"
                />
                <SvgText
                  x={width - padRight}
                  y={Math.max(padTop + 9, geometry.medianY - 4)}
                  fill={palette.amber}
                  fontSize={9.5}
                  fontWeight="700"
                  textAnchor="end"
                >
                  {`Med ${compactAxisValue(series.medianViews)}`}
                </SvgText>
              </>
            )}

            <Path d={geometry.areaPath} fill="url(#channelTrendArea)" />
            <Path
              d={geometry.linePath}
              fill="none"
              stroke={palette.accent}
              strokeWidth={2}
              strokeLinejoin="round"
              strokeLinecap="round"
            />

            {!!geometry.hotHaloPath && (
              <Path d={geometry.hotHaloPath} fill={palette.amber} fillOpacity={0.22} />
            )}
            {!!geometry.fireHaloPath && (
              <Path d={geometry.fireHaloPath} fill={palette.live} fillOpacity={0.22} />
            )}

            {!!geometry.baseDotPath && <Path d={geometry.baseDotPath} fill={palette.accent} />}
            {!!geometry.hotDotPath && (
              <Path
                d={geometry.hotDotPath}
                fill={palette.amber}
                stroke={palette.panel}
                strokeWidth={1}
              />
            )}
            {!!geometry.fireDotPath && (
              <Path
                d={geometry.fireDotPath}
                fill={palette.live}
                stroke={palette.panel}
                strokeWidth={1}
              />
            )}

            {Boolean(series.startLabel) && (
              <SvgText
                x={padLeft}
                y={height - 6}
                fill={palette.quiet}
                fontSize={10}
                fontWeight="600"
                textAnchor="start"
              >
                {series.startLabel}
              </SvgText>
            )}
            <SvgText
              x={padLeft + plotW / 2}
              y={height - 6}
              fill={palette.quiet}
              fontSize={9.5}
              fontWeight="600"
              textAnchor="middle"
            >
              {`Last ${series.points.length} uploads (oldest → newest)`}
            </SvgText>
            {Boolean(series.endLabel) && (
              <SvgText
                x={width - padRight}
                y={height - 6}
                fill={palette.quiet}
                fontSize={10}
                fontWeight="600"
                textAnchor="end"
              >
                {series.endLabel}
              </SvgText>
            )}
          </Svg>
        )}
      </View>

      <View style={styles.legendRow}>
        <View style={styles.legendItem}>
          <View style={[styles.legendDot, { backgroundColor: palette.live }]} />
          <Text style={styles.legendText}>Breakout</Text>
        </View>
        <View style={styles.legendItem}>
          <View style={[styles.legendDot, { backgroundColor: palette.amber }]} />
          <Text style={styles.legendText}>Momentum / Median</Text>
        </View>
        <View style={styles.legendItem}>
          <View style={[styles.legendDot, { backgroundColor: palette.accent }]} />
          <Text style={styles.legendText}>Baseline</Text>
        </View>
      </View>
    </View>
  );
});

export const ViewDistributionChart = memo(function ViewDistributionChart({
  bars,
}: {
  bars: DistributionChartBar[];
}) {
  const palette = useScoutPalette();
  const styles = getStyles(palette.mode);
  const [width, setMeasuredWidth] = useChartWidth();

  const height = 166;
  const padTop = 20;
  const padRight = 8;
  const padBottom = 30;
  const padLeft = 8;
  const plotW = Math.max(20, width - padLeft - padRight);
  const plotH = Math.max(20, height - padTop - padBottom);
  const slotW = bars.length > 0 ? plotW / bars.length : plotW;
  const barW = Math.max(14, Math.min(38, slotW * 0.62));
  const gridPath = useMemo(() => {
    const rightX = (width - padRight).toFixed(1);
    return [0, 0.5, 1]
      .map((tick) => {
        const y = (padTop + (1 - tick) * plotH).toFixed(1);
        return `M ${padLeft} ${y} L ${rightX} ${y}`;
      })
      .join(' ');
  }, [plotH, width]);

  if (bars.length === 0) return null;

  return (
    <View style={styles.wrap}>
      <View
        renderToHardwareTextureAndroid
        shouldRasterizeIOS
        style={styles.canvasWrap}
        onLayout={(e) => setMeasuredWidth(e.nativeEvent.layout.width)}
      >
        {width > 0 && (
          <Svg width={width} height={height}>
            <Path d={gridPath} fill="none" stroke={palette.line} strokeWidth={1} />

            {bars.map((bar, idx) => {
              const cx = padLeft + slotW * idx + slotW / 2;
              const barH = bar.count > 0 ? Math.max(6, bar.heightRatio * plotH) : 2;
              const x = cx - barW / 2;
              const y = padTop + plotH - barH;
              const fill =
                bar.count === 0 ? palette.line : bar.isPeak ? palette.live : palette.accent;
              const fillOpacity = bar.count === 0 ? 0.5 : bar.isPeak ? 0.92 : 0.72;
              return (
                <Rect
                  key={`bar-${bar.label}`}
                  x={x}
                  y={y}
                  width={barW}
                  height={barH}
                  rx={Math.min(6, barW / 2)}
                  fill={fill}
                  fillOpacity={fillOpacity}
                />
              );
            })}

            {bars.map((bar, idx) => {
              const cx = padLeft + slotW * idx + slotW / 2;
              const barH = bar.count > 0 ? Math.max(6, bar.heightRatio * plotH) : 2;
              const y = padTop + plotH - barH;
              return (
                <SvgText
                  key={`cnt-${bar.label}`}
                  x={cx}
                  y={Math.max(12, y - 5)}
                  fill={bar.isPeak ? palette.live : palette.text}
                  fontSize={10.5}
                  fontWeight="700"
                  textAnchor="middle"
                >
                  {bar.count}
                </SvgText>
              );
            })}

            {bars.map((bar, idx) => {
              const cx = padLeft + slotW * idx + slotW / 2;
              return (
                <SvgText
                  key={`lbl-${bar.label}`}
                  x={cx}
                  y={height - 10}
                  fill={palette.quiet}
                  fontSize={9}
                  fontWeight="600"
                  textAnchor="middle"
                >
                  {bar.shortLabel}
                </SvgText>
              );
            })}
          </Svg>
        )}
      </View>
    </View>
  );
});

export const UploadHeatmapChart = memo(function UploadHeatmapChart({
  matrix,
}: {
  matrix: UploadHeatmapMatrix;
}) {
  const palette = useScoutPalette();
  const styles = getStyles(palette.mode);

  const cellsByRow = useMemo(() => {
    const blockCount = matrix.blockLabels.length;
    return matrix.dayLabels.map((dayLabel, dayIndex) => ({
      dayLabel,
      dayIndex,
      cells: matrix.blockLabels.map((blockLabel, blockIndex) => {
        const indexed = matrix.cells[dayIndex * blockCount + blockIndex];
        const cell =
          indexed && indexed.dayIndex === dayIndex && indexed.blockIndex === blockIndex
            ? indexed
            : (matrix.cells.find((c) => c.dayIndex === dayIndex && c.blockIndex === blockIndex) ?? {
                dayIndex,
                blockIndex,
                dayLabel,
                blockLabel,
                uploadCount: 0,
                averageViews: 0,
                intensity: 0,
                isBest: false,
                lowSample: false,
              });
        const active = cell.uploadCount > 0;
        const baseColor = cell.isBest ? palette.live : palette.accent;
        const bg = active ? hexToRgba(baseColor, 0.16 + cell.intensity * 0.72) : palette.raised;
        const border = cell.isBest ? palette.live : active ? palette.accentBorder : palette.line;
        return {
          ...cell,
          active,
          cellStyle: {
            backgroundColor: bg,
            borderColor: border,
            borderWidth: cell.isBest ? 1.4 : 0.8,
          },
          textColor: cell.intensity > 0.65 ? palette.black : palette.text,
        };
      }),
    }));
  }, [
    matrix.blockLabels,
    matrix.cells,
    matrix.dayLabels,
    palette.accent,
    palette.accentBorder,
    palette.black,
    palette.line,
    palette.live,
    palette.raised,
    palette.text,
  ]);

  if (matrix.totalMeasuredUploads === 0) return null;

  return (
    <View style={styles.wrap}>
      <View renderToHardwareTextureAndroid shouldRasterizeIOS style={styles.heatmapGrid}>
        <View style={styles.heatmapHeaderRow}>
          <View style={styles.heatmapDayCol} />
          {matrix.blockLabels.map((lbl) => (
            <Text key={lbl} numberOfLines={1} style={styles.heatmapBlockLabel}>
              {lbl}
            </Text>
          ))}
        </View>

        {cellsByRow.map((row) => (
          <View key={row.dayLabel} style={styles.heatmapRow}>
            <Text numberOfLines={1} style={styles.heatmapDayLabel}>
              {row.dayLabel}
            </Text>
            {row.cells.map((cell) => (
              <View
                key={`${cell.dayIndex}-${cell.blockIndex}`}
                style={[styles.heatmapCell, cell.cellStyle]}
              >
                {cell.active && (
                  <Text
                    numberOfLines={1}
                    style={[styles.heatmapCellText, { color: cell.textColor }]}
                  >
                    {cell.uploadCount}
                  </Text>
                )}
              </View>
            ))}
          </View>
        ))}
      </View>

      <View style={styles.heatmapFooter}>
        <View style={styles.legendItem}>
          <View
            style={[styles.swatch, { backgroundColor: palette.raised, borderColor: palette.line }]}
          />
          <View
            style={[
              styles.swatch,
              { backgroundColor: palette.accentSoft, borderColor: palette.accentBorder },
            ]}
          />
          <View
            style={[
              styles.swatch,
              { backgroundColor: palette.accent, borderColor: palette.accent },
            ]}
          />
          <View
            style={[styles.swatch, { backgroundColor: palette.live, borderColor: palette.live }]}
          />
          <Text style={styles.legendText}>Avg views intensity (count inside cell)</Text>
        </View>
      </View>
    </View>
  );
});

const getStyles = createThemedStyles((p) => ({
  wrap: {
    gap: 8,
  },
  canvasWrap: {
    width: '100%',
    minHeight: 166,
  },
  heatmapGrid: {
    width: '100%',
    gap: 4,
  },
  heatmapHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingBottom: 2,
  },
  heatmapDayCol: {
    width: 32,
  },
  heatmapBlockLabel: {
    flex: 1,
    color: p.quiet,
    fontSize: 9.5,
    fontWeight: '600',
    textAlign: 'center',
    fontVariant: ['tabular-nums'],
  },
  heatmapRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  heatmapDayLabel: {
    width: 32,
    color: p.secondary,
    fontSize: 10,
    fontWeight: '600',
    textAlign: 'right',
    paddingEnd: 4,
  },
  heatmapCell: {
    flex: 1,
    height: 22,
    borderRadius: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heatmapCellText: {
    fontSize: 9.5,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  legendRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 12,
    paddingTop: 2,
  },
  heatmapFooter: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingTop: 2,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  legendDot: {
    width: 7,
    height: 7,
    borderRadius: 999,
  },
  swatch: {
    width: 10,
    height: 10,
    borderRadius: 3,
    borderWidth: 1,
  },
  legendText: {
    color: p.quiet,
    fontSize: 11,
    fontWeight: '600',
  },
}));
