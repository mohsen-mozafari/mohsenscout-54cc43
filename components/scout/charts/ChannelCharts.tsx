import { memo, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import Svg, {
  Circle,
  Defs,
  G,
  Line,
  LinearGradient,
  Path,
  Rect,
  Stop,
  Text as SvgText,
} from 'react-native-svg';
import type {
  ChannelTrendSeries,
  DistributionChartBar,
  UploadHeatmapMatrix,
} from '@/lib/scout/channel-charts';
import { createThemedStyles, useScoutPalette } from '@/lib/scout/use-theme';

function compactAxisValue(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '0';
  if (value >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1)}B`;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 100_000 ? 0 : 1)}K`;
  return String(Math.round(value));
}

function bandColor(
  band: 'fire' | 'hot' | 'warm' | null,
  palette: ReturnType<typeof useScoutPalette>,
): string {
  if (band === 'fire') return palette.live;
  if (band === 'hot') return palette.amber;
  return palette.accent;
}

export const ChannelTrendChart = memo(function ChannelTrendChart({
  series,
}: {
  series: ChannelTrendSeries;
}) {
  const palette = useScoutPalette();
  const styles = getStyles(palette.mode);
  const [width, setWidth] = useState(0);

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
      return { ...pt, x, y };
    });
    const linePath = coords
      .map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${pt.x.toFixed(2)} ${pt.y.toFixed(2)}`)
      .join(' ');
    const first = coords[0];
    const last = coords[coords.length - 1];
    if (!first || !last) return null;
    const baseY = padTop + plotH;
    const areaPath = `${linePath} L ${last.x.toFixed(2)} ${baseY.toFixed(2)} L ${first.x.toFixed(2)} ${baseY.toFixed(2)} Z`;
    const medianY = padTop + (1 - series.medianRatio) * plotH;
    return { coords, linePath, areaPath, medianY };
  }, [plotH, plotW, series.medianRatio, series.points, width]);

  return (
    <View style={styles.wrap}>
      <View
        style={styles.canvasWrap}
        onLayout={(e) => {
          const next = Math.floor(e.nativeEvent.layout.width);
          if (next > 0 && Math.abs(next - width) > 1) setWidth(next);
        }}
      >
        {geometry && (
          <Svg width={width} height={height}>
            <Defs>
              <LinearGradient id="channelTrendArea" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0%" stopColor={palette.accent} stopOpacity="0.26" />
                <Stop offset="100%" stopColor={palette.accent} stopOpacity="0.01" />
              </LinearGradient>
            </Defs>

            {[0, 0.5, 1].map((tick) => {
              const y = padTop + (1 - tick) * plotH;
              const val = tick * upperBound;
              return (
                <G key={tick}>
                  <Line
                    x1={padLeft}
                    y1={y}
                    x2={width - padRight}
                    y2={y}
                    stroke={palette.line}
                    strokeWidth={1}
                  />
                  <SvgText
                    x={padLeft - 6}
                    y={y + 3.5}
                    fill={palette.quiet}
                    fontSize={9.5}
                    fontWeight="600"
                    textAnchor="end"
                  >
                    {compactAxisValue(val)}
                  </SvgText>
                </G>
              );
            })}

            {series.medianViews > 0 && (
              <G>
                <Line
                  x1={padLeft}
                  y1={geometry.medianY}
                  x2={width - padRight}
                  y2={geometry.medianY}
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
              </G>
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

            {geometry.coords.map((pt) => {
              const fill = bandColor(pt.band, palette);
              const isOutlier = pt.band === 'fire' || pt.band === 'hot';
              return (
                <G key={pt.videoId}>
                  {isOutlier && (
                    <Circle cx={pt.x} cy={pt.y} r={6} fill={fill} fillOpacity={0.22} />
                  )}
                  <Circle
                    cx={pt.x}
                    cy={pt.y}
                    r={pt.band === 'fire' ? 3.8 : pt.band === 'hot' ? 3.2 : 2.3}
                    fill={fill}
                    stroke={palette.panel}
                    strokeWidth={1}
                  />
                </G>
              );
            })}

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
  const [width, setWidth] = useState(0);

  if (bars.length === 0) return null;

  const height = 166;
  const padTop = 20;
  const padRight = 8;
  const padBottom = 30;
  const padLeft = 8;
  const plotW = Math.max(20, width - padLeft - padRight);
  const plotH = Math.max(20, height - padTop - padBottom);
  const slotW = plotW / bars.length;
  const barW = Math.max(14, Math.min(38, slotW * 0.62));

  return (
    <View style={styles.wrap}>
      <View
        style={styles.canvasWrap}
        onLayout={(e) => {
          const next = Math.floor(e.nativeEvent.layout.width);
          if (next > 0 && Math.abs(next - width) > 1) setWidth(next);
        }}
      >
        {width > 0 && (
          <Svg width={width} height={height}>
            {[0, 0.5, 1].map((tick) => {
              const y = padTop + (1 - tick) * plotH;
              return (
                <Line
                  key={tick}
                  x1={padLeft}
                  y1={y}
                  x2={width - padRight}
                  y2={y}
                  stroke={palette.line}
                  strokeWidth={1}
                />
              );
            })}

            {bars.map((bar, idx) => {
              const cx = padLeft + slotW * idx + slotW / 2;
              const barH = bar.count > 0 ? Math.max(6, bar.heightRatio * plotH) : 2;
              const x = cx - barW / 2;
              const y = padTop + plotH - barH;
              const fill = bar.count === 0 ? palette.line : bar.isPeak ? palette.live : palette.accent;
              const fillOpacity = bar.count === 0 ? 0.5 : bar.isPeak ? 0.92 : 0.72;
              return (
                <G key={bar.label}>
                  <Rect
                    x={x}
                    y={y}
                    width={barW}
                    height={barH}
                    rx={Math.min(6, barW / 2)}
                    fill={fill}
                    fillOpacity={fillOpacity}
                  />
                  <SvgText
                    x={cx}
                    y={Math.max(12, y - 5)}
                    fill={bar.isPeak ? palette.live : palette.text}
                    fontSize={10.5}
                    fontWeight="700"
                    textAnchor="middle"
                  >
                    {bar.count}
                  </SvgText>
                  <SvgText
                    x={cx}
                    y={height - 10}
                    fill={palette.quiet}
                    fontSize={9}
                    fontWeight="600"
                    textAnchor="middle"
                  >
                    {bar.shortLabel}
                  </SvgText>
                </G>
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
  const [width, setWidth] = useState(0);

  if (matrix.totalMeasuredUploads === 0) return null;

  const padLeft = 36;
  const padRight = 6;
  const padTop = 20;
  const padBottom = 6;
  const cols = matrix.blockLabels.length;
  const rows = matrix.dayLabels.length;
  const gap = 4;
  const gridW = Math.max(60, width - padLeft - padRight);
  const cellW = Math.max(14, (gridW - gap * (cols - 1)) / cols);
  const cellH = 22;
  const height = padTop + rows * cellH + (rows - 1) * gap + padBottom;

  return (
    <View style={styles.wrap}>
      <View
        style={styles.canvasWrap}
        onLayout={(e) => {
          const next = Math.floor(e.nativeEvent.layout.width);
          if (next > 0 && Math.abs(next - width) > 1) setWidth(next);
        }}
      >
        {width > 0 && (
          <Svg width={width} height={height}>
            {matrix.blockLabels.map((lbl, c) => {
              const cx = padLeft + c * (cellW + gap) + cellW / 2;
              return (
                <SvgText
                  key={lbl}
                  x={cx}
                  y={13}
                  fill={palette.quiet}
                  fontSize={9.5}
                  fontWeight="600"
                  textAnchor="middle"
                >
                  {lbl}
                </SvgText>
              );
            })}

            {matrix.dayLabels.map((dayLbl, r) => {
              const cy = padTop + r * (cellH + gap) + cellH / 2 + 3.5;
              return (
                <SvgText
                  key={dayLbl}
                  x={padLeft - 7}
                  y={cy}
                  fill={palette.secondary}
                  fontSize={10}
                  fontWeight="600"
                  textAnchor="end"
                >
                  {dayLbl}
                </SvgText>
              );
            })}

            {matrix.cells.map((cell) => {
              const x = padLeft + cell.blockIndex * (cellW + gap);
              const y = padTop + cell.dayIndex * (cellH + gap);
              const active = cell.uploadCount > 0;
              const baseColor = cell.isBest ? palette.live : palette.accent;
              const fill = active ? baseColor : palette.raised;
              const fillOpacity = active ? 0.16 + cell.intensity * 0.72 : 1;
              const stroke = cell.isBest
                ? palette.live
                : active
                  ? palette.accentBorder
                  : palette.line;

              return (
                <G key={`${cell.dayIndex}-${cell.blockIndex}`}>
                  <Rect
                    x={x}
                    y={y}
                    width={cellW}
                    height={cellH}
                    rx={5}
                    fill={fill}
                    fillOpacity={fillOpacity}
                    stroke={stroke}
                    strokeWidth={cell.isBest ? 1.4 : 0.8}
                  />
                  {active && cellW >= 24 && (
                    <SvgText
                      x={x + cellW / 2}
                      y={y + cellH / 2 + 3.5}
                      fill={cell.intensity > 0.65 ? palette.black : palette.text}
                      fontSize={9.5}
                      fontWeight="700"
                      textAnchor="middle"
                    >
                      {cell.uploadCount}
                    </SvgText>
                  )}
                </G>
              );
            })}
          </Svg>
        )}
      </View>

      <View style={styles.heatmapFooter}>
        <View style={styles.legendItem}>
          <View style={[styles.swatch, { backgroundColor: palette.raised, borderColor: palette.line }]} />
          <View style={[styles.swatch, { backgroundColor: palette.accentSoft, borderColor: palette.accentBorder }]} />
          <View style={[styles.swatch, { backgroundColor: palette.accent, borderColor: palette.accent }]} />
          <View style={[styles.swatch, { backgroundColor: palette.live, borderColor: palette.live }]} />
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
    minHeight: 120,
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
