import * as Clipboard from 'expo-clipboard';
import { Activity, Copy, RefreshCw, Trash2 } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Action, ui, useDeskUi } from '@/components/scout/DeskUI';
import { AccordionCard } from '@/components/scout/library/AccordionCard';
import {
  clearDiagnosticLogs,
  formatDiagnosticsReport,
  getDiagnosticLogs,
  type CrashLogEntry,
} from '@/lib/scout/crash-log';
import { storageEngine } from '@/lib/scout/db';
import {
  formatRuntimePerformanceReport,
  getFullRuntimeDiagnostics,
  type FullRuntimeDiagnostics,
} from '@/lib/scout/perf-metrics';
import { type ScoutPalette } from '@/lib/scout/theme';
import { createThemedStyles, useScoutPalette, useThemeMode } from '@/lib/scout/use-theme';

type DiagnosticsCardProps = {
  expanded: boolean;
  onToggle: () => void;
};

function formatTime(ts: number): string {
  try {
    return new Date(ts).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function formatMs(val: number | null | undefined): string {
  if (val === null || val === undefined) return '—';
  return `${val} ms`;
}

function MetricRow({ label, value }: { label: string; value: string }) {
  const themeMode = useThemeMode();
  const styles = getStyles(themeMode);
  return (
    <View style={styles.metricRow}>
      <Text style={styles.metricLabel}>{label}</Text>
      <Text style={styles.metricValue}>{value}</Text>
    </View>
  );
}

export function DiagnosticsCard({ expanded, onToggle }: DiagnosticsCardProps) {
  const themeMode = useThemeMode();
  const palette = useScoutPalette();
  const deskUi = useDeskUi();
  const styles = getStyles(themeMode);
  const [logs, setLogs] = useState<CrashLogEntry[]>([]);
  const [perfDiag, setPerfDiag] = useState<FullRuntimeDiagnostics | null>(null);
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const mountedRef = useRef(true);
  const loadGenRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    const gen = ++loadGenRef.current;
    setBusy(true);
    try {
      const rows = await getDiagnosticLogs(30);
      if (!mountedRef.current || gen !== loadGenRef.current) return;
      setLogs(rows);
      setPerfDiag(getFullRuntimeDiagnostics());
      setStatusMessage('');
    } catch {
      if (mountedRef.current && gen === loadGenRef.current) {
        setStatusMessage('Could not load diagnostic logs.');
      }
    } finally {
      if (mountedRef.current && gen === loadGenRef.current) setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!expanded) return undefined;
    let active = true;
    const gen = ++loadGenRef.current;
    void getDiagnosticLogs(30)
      .then((rows) => {
        if (!active || gen !== loadGenRef.current) return;
        setLogs(rows);
        setPerfDiag(getFullRuntimeDiagnostics());
      })
      .catch(() => {
        if (!active || gen !== loadGenRef.current) return;
        setPerfDiag(getFullRuntimeDiagnostics());
        setStatusMessage('Could not load diagnostic logs.');
      });
    const timer = setInterval(() => {
      if (active) setPerfDiag(getFullRuntimeDiagnostics());
    }, 1500);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [expanded]);

  const handleCopy = useCallback(async () => {
    try {
      const rows = await getDiagnosticLogs(50);
      if (!mountedRef.current) return;
      const perfText = formatRuntimePerformanceReport();
      const baseReport = formatDiagnosticsReport(rows, { engine: storageEngine });
      await Clipboard.setStringAsync(`${perfText}\n\n${baseReport}`);
      if (mountedRef.current) {
        setStatusMessage('Diagnostics & performance report copied.');
      }
    } catch {
      if (mountedRef.current) {
        setStatusMessage('Could not copy diagnostics report.');
      }
    }
  }, []);

  const handleClear = useCallback(async () => {
    const gen = ++loadGenRef.current;
    setBusy(true);
    try {
      await clearDiagnosticLogs();
      if (!mountedRef.current || gen !== loadGenRef.current) return;
      setLogs([]);
      setStatusMessage('Diagnostics log cleared.');
    } catch {
      if (mountedRef.current && gen === loadGenRef.current) {
        setStatusMessage('Could not clear diagnostic logs.');
      }
    } finally {
      if (mountedRef.current && gen === loadGenRef.current) setBusy(false);
    }
  }, []);

  const engineLabel = storageEngine === 'sqlite' ? 'SQLite' : 'Web Storage';
  const badge = logs.length > 0 ? `${logs.length} logged` : engineLabel;

  return (
    <AccordionCard
      heading="Diagnostics & Performance"
      icon={<Activity size={17} color={palette.accent} strokeWidth={1.9} />}
      badge={badge}
      tone={logs.length > 0 ? 'amber' : 'live'}
      expanded={expanded}
      onToggle={onToggle}
    >
      <View style={styles.engineRow}>
        <Text style={styles.engineLabel}>Local DB Engine</Text>
        <Text style={styles.engineValue}>
          {storageEngine === 'sqlite' ? 'SQLite v3 WAL (On-Device)' : 'AsyncStorage v3 (Web)'}
        </Text>
      </View>

      {perfDiag && (
        <View style={styles.perfCard}>
          <Text style={styles.perfHeading}>Runtime & Startup Telemetry</Text>
          <MetricRow
            label="Startup (1st frame / UI idle / 1st tap)"
            value={`${formatMs(perfDiag.perf.startup.firstFrameMs)} / ${formatMs(perfDiag.perf.startup.firstInteractiveMs)} / ${formatMs(perfDiag.perf.startup.firstInteractionLatencyMs)}`}
          />
          <MetricRow
            label="DB Open / Space Cache / Research"
            value={`${formatMs(perfDiag.perf.startup.dbOpenMs)} / ${formatMs(perfDiag.perf.startup.spaceCacheReadMs)} / ${formatMs(perfDiag.perf.startup.researchHydrationMs)}`}
          />
          <MetricRow
            label="Observed Frame Interval (avg / max / dropped)"
            value={
              perfDiag.perf.frames.samples > 0
                ? `${perfDiag.perf.frames.avgFrameMs} ms / ${perfDiag.perf.frames.maxFrameMs} ms / ${perfDiag.perf.frames.droppedFrames}`
                : 'Not measured'
            }
          />
          <MetricRow
            label="Sampled Event-Loop Drift (last / max)"
            value={
              perfDiag.perf.sampleCount > 0
                ? `${perfDiag.perf.eventLoopLagMs} ms / ${perfDiag.perf.maxEventLoopLagMs} ms`
                : 'Not measured'
            }
          />
          <MetricRow
            label="Measured JS Task (max)"
            value={
              perfDiag.perf.longestJsTaskMs === null
                ? 'Not measured'
                : `${perfDiag.perf.longestJsTaskMs} ms`
            }
          />
          <MetricRow
            label="Feed Parse (avg / last)"
            value={`${perfDiag.perf.avgParseMs} ms / ${perfDiag.perf.lastParseMs} ms`}
          />
          <MetricRow
            label="Parser Engine (native / worker / JS)"
            value={`${perfDiag.perf.nativeParseCount} / ${perfDiag.perf.webWorkerParseCount} / ${perfDiag.perf.jsParserFallbacks}`}
          />
          {!!perfDiag.perf.lastParserFallbackReason && (
            <MetricRow
              label="Last Parser Fallback"
              value={perfDiag.perf.lastParserFallbackReason}
            />
          )}
          <MetricRow
            label="Scheduler (active / queued / canceled)"
            value={`${perfDiag.scheduler.totals.active} / ${perfDiag.scheduler.totals.queued} / ${perfDiag.scheduler.totals.canceled}`}
          />
          <MetricRow
            label="Scheduler Queue Wait (max)"
            value={formatMs(perfDiag.scheduler.totals.maxQueueWaitMs)}
          />
          <MetricRow
            label="SQLite Writes (ok / err / retries)"
            value={`${perfDiag.perf.sqliteWriteCount} / ${perfDiag.perf.storageWriteErrors} / ${perfDiag.perf.storageRetries}`}
          />
          <MetricRow
            label="Refresh (Space / YT News)"
            value={`${formatMs(perfDiag.perf.lastRefreshMs.space)} / ${formatMs(perfDiag.perf.lastRefreshMs.youtube)}`}
          />
          <MetricRow
            label="Images (ok / fail / retry / OG)"
            value={`${perfDiag.images.loaded} / ${perfDiag.images.failed} / ${perfDiag.images.retries} / ${perfDiag.images.ogRecoveries}`}
          />
          <MetricRow
            label="Errors (network / translate / player)"
            value={`${perfDiag.perf.networkErrors} / ${perfDiag.perf.translationErrors} / ${perfDiag.perf.playerErrors}`}
          />
        </View>
      )}

      <Text style={[ui.small, deskUi.small]}>
        All telemetry, feeds, and logs stay on this device. No API keys or personal data are
        recorded.
      </Text>

      {!!statusMessage && <Text style={styles.statusMsg}>{statusMessage}</Text>}

      <View style={ui.wrap}>
        <Action
          title="Refresh"
          icon={<RefreshCw size={14} color={palette.secondary} strokeWidth={1.8} />}
          onPress={() => void refresh()}
          busy={busy}
        />
        <Action
          title="Copy report"
          icon={<Copy size={14} color={palette.secondary} strokeWidth={1.8} />}
          onPress={() => void handleCopy()}
        />
        {logs.length > 0 && (
          <Action
            title="Clear logs"
            icon={<Trash2 size={14} color={palette.secondary} strokeWidth={1.8} />}
            onPress={() => void handleClear()}
            busy={busy}
          />
        )}
      </View>

      {logs.length === 0 ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyText}>No recent errors or crashes recorded.</Text>
        </View>
      ) : (
        <View style={styles.logList}>
          {logs.slice(0, 12).map((row) => (
            <View key={row.id} style={styles.logItem}>
              <View style={styles.logHead}>
                <Text style={styles.logCategory}>{row.category.toUpperCase()}</Text>
                <Text style={styles.logTime}>{formatTime(row.createdAt)}</Text>
              </View>
              <Text style={styles.logMessage} numberOfLines={3}>
                {row.message}
              </Text>
            </View>
          ))}
        </View>
      )}
    </AccordionCard>
  );
}

const getStyles = createThemedStyles((palette: ScoutPalette) =>
  StyleSheet.create({
    engineRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 12,
      backgroundColor: palette.raised,
      borderWidth: 1,
      borderColor: palette.line,
    },
    engineLabel: {
      color: palette.quiet,
      fontSize: 12,
      fontWeight: '600',
    },
    engineValue: {
      color: palette.accent,
      fontSize: 12.5,
      fontWeight: '700',
      flexShrink: 1,
    },
    perfCard: {
      paddingHorizontal: 12,
      paddingVertical: 10,
      borderRadius: 12,
      backgroundColor: palette.raised,
      borderWidth: 1,
      borderColor: palette.line,
      gap: 6,
    },
    perfHeading: {
      color: palette.text,
      fontSize: 12.5,
      fontWeight: '700',
      marginBottom: 2,
    },
    metricRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 6,
    },
    metricLabel: {
      color: palette.quiet,
      fontSize: 11.5,
      flexShrink: 1,
    },
    metricValue: {
      color: palette.secondary,
      fontSize: 11.5,
      fontWeight: '700',
      fontVariant: ['tabular-nums'],
      flexShrink: 1,
    },
    statusMsg: {
      color: palette.live,
      fontSize: 12,
      fontWeight: '600',
    },
    emptyBox: {
      padding: 12,
      borderRadius: 12,
      backgroundColor: palette.raised,
      borderWidth: 1,
      borderColor: palette.line,
    },
    emptyText: {
      color: palette.quiet,
      fontSize: 12.5,
    },
    logList: {
      gap: 8,
    },
    logItem: {
      padding: 10,
      borderRadius: 10,
      backgroundColor: palette.raised,
      borderWidth: 1,
      borderColor: palette.line,
      gap: 4,
    },
    logHead: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    logCategory: {
      color: palette.amber,
      fontSize: 10.5,
      fontWeight: '800',
      letterSpacing: 0.4,
    },
    logTime: {
      color: palette.quiet,
      fontSize: 11,
      fontVariant: ['tabular-nums'],
    },
    logMessage: {
      color: palette.secondary,
      fontSize: 12,
      lineHeight: 16,
    },
  }),
);
