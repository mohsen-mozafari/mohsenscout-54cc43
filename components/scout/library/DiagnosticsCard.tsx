import * as Clipboard from 'expo-clipboard';
import { Activity, Copy, RefreshCw, Trash2 } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Action, ui } from '@/components/scout/DeskUI';
import { AccordionCard } from '@/components/scout/library/AccordionCard';
import {
  clearDiagnosticLogs,
  formatDiagnosticsReport,
  getDiagnosticLogs,
  type CrashLogEntry,
} from '@/lib/scout/crash-log';
import { storageEngine } from '@/lib/scout/db';
import { ink } from '@/lib/scout/theme';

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

export function DiagnosticsCard({ expanded, onToggle }: DiagnosticsCardProps) {
  const [logs, setLogs] = useState<CrashLogEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');

  const refresh = useCallback(async () => {
    setBusy(true);
    try {
      const rows = await getDiagnosticLogs(30);
      setLogs(rows);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => {
    if (!expanded) return undefined;
    let active = true;
    void getDiagnosticLogs(30).then((rows) => {
      if (active) setLogs(rows);
    });
    return () => {
      active = false;
    };
  }, [expanded]);

  const handleCopy = useCallback(async () => {
    try {
      const rows = await getDiagnosticLogs(50);
      const report = formatDiagnosticsReport(rows, { engine: storageEngine });
      await Clipboard.setStringAsync(report);
      setStatusMessage('Diagnostics report copied to clipboard.');
    } catch {
      setStatusMessage('Could not copy diagnostics report.');
    }
  }, []);

  const handleClear = useCallback(async () => {
    setBusy(true);
    try {
      await clearDiagnosticLogs();
      setLogs([]);
      setStatusMessage('Diagnostics log cleared.');
    } finally {
      setBusy(false);
    }
  }, []);

  const engineLabel = storageEngine === 'sqlite' ? 'SQLite' : 'Web Storage';
  const badge = logs.length > 0 ? `${logs.length} logged` : engineLabel;

  return (
    <AccordionCard
      heading="Diagnostics & Storage Engine"
      icon={<Activity size={17} color={ink.accent} strokeWidth={1.9} />}
      badge={badge}
      tone={logs.length > 0 ? 'amber' : 'live'}
      expanded={expanded}
      onToggle={onToggle}
    >
      <View style={styles.engineRow}>
        <Text style={styles.engineLabel}>Local DB Engine</Text>
        <Text style={styles.engineValue}>
          {storageEngine === 'sqlite' ? 'SQLite v2 WAL (On-Device)' : 'AsyncStorage v2 (Web)'}
        </Text>
      </View>

      <Text style={ui.small}>
        All feeds, crash logs, and diagnostics stay 100% on this device. No external servers are
        used.
      </Text>

      {!!statusMessage && <Text style={styles.statusMsg}>{statusMessage}</Text>}

      <View style={ui.wrap}>
        <Action
          title="Refresh"
          icon={<RefreshCw size={14} color={ink.secondary} strokeWidth={1.8} />}
          onPress={() => void refresh()}
          busy={busy}
        />
        <Action
          title="Copy report"
          icon={<Copy size={14} color={ink.secondary} strokeWidth={1.8} />}
          onPress={() => void handleCopy()}
        />
        {logs.length > 0 && (
          <Action
            title="Clear logs"
            icon={<Trash2 size={14} color={ink.secondary} strokeWidth={1.8} />}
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

const styles = StyleSheet.create({
  engineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.line,
  },
  engineLabel: {
    color: ink.quiet,
    fontSize: 12,
    fontWeight: '600',
  },
  engineValue: {
    color: ink.accent,
    fontSize: 12.5,
    fontWeight: '700',
  },
  statusMsg: {
    color: ink.live,
    fontSize: 12,
    fontWeight: '600',
  },
  emptyBox: {
    padding: 12,
    borderRadius: 12,
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.line,
  },
  emptyText: {
    color: ink.quiet,
    fontSize: 12.5,
  },
  logList: {
    gap: 8,
  },
  logItem: {
    padding: 10,
    borderRadius: 10,
    backgroundColor: ink.raised,
    borderWidth: 1,
    borderColor: ink.line,
    gap: 4,
  },
  logHead: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  logCategory: {
    color: ink.amber,
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.4,
  },
  logTime: {
    color: ink.quiet,
    fontSize: 11,
  },
  logMessage: {
    color: ink.secondary,
    fontSize: 12,
    lineHeight: 16,
  },
});
