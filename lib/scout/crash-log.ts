import {
  appendCrashLog,
  clearCrashLogs,
  readCrashLogs,
  type CrashLogEntry,
} from './db';

export type { CrashLogEntry };

const recentSignatures = new Map<string, number>();
const DEDUPE_WINDOW_MS = 10_000;
const MAX_RECENT_SIGNATURES = 100;

function truncate(value: string | undefined, max: number): string | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.length > max ? `${trimmed.slice(0, max)}…` : trimmed;
}

export function recordDiagnostic(
  category: CrashLogEntry['category'],
  message: string,
  options?: string | { level?: CrashLogEntry['level']; detail?: string },
): void {
  const opts = typeof options === 'string' ? { detail: options } : options;
  const cleanMessage = truncate(message, 240) ?? 'Unknown error';
  const now = Date.now();
  const signature = `${category}:${cleanMessage}`;
  const lastSeen = recentSignatures.get(signature);
  if (lastSeen && now - lastSeen < DEDUPE_WINDOW_MS) return;
  recentSignatures.set(signature, now);
  if (recentSignatures.size > 80) {
    const cutoff = now - DEDUPE_WINDOW_MS;
    for (const [key, ts] of recentSignatures) {
      if (ts < cutoff) recentSignatures.delete(key);
    }
    while (recentSignatures.size > MAX_RECENT_SIGNATURES) {
      const oldestKey = recentSignatures.keys().next().value;
      if (!oldestKey) break;
      recentSignatures.delete(oldestKey);
    }
  }

  const entry: CrashLogEntry = {
    id: `${now}-${Math.random().toString(36).slice(2, 8)}`,
    level: opts?.level ?? 'error',
    category,
    message: cleanMessage,
    detail: truncate(opts?.detail, 600),
    createdAt: now,
  };
  void appendCrashLog(entry);
}

function formatUnknownError(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  if (typeof error === 'number' || typeof error === 'boolean') return String(error);
  try {
    return JSON.stringify(error) ?? 'Unknown error';
  } catch {
    return 'Unknown error';
  }
}

export function recordException(
  category: CrashLogEntry['category'],
  error: unknown,
  context?: string,
): void {
  const errMessage = formatUnknownError(error);
  const stack = error instanceof Error ? error.stack : undefined;
  const message = context ? `${context}: ${errMessage}` : errMessage;
  recordDiagnostic(category, message, { detail: stack });
}

export async function getDiagnosticLogs(limit = 50): Promise<CrashLogEntry[]> {
  return readCrashLogs(limit);
}

export async function clearDiagnosticLogs(): Promise<void> {
  recentSignatures.clear();
  await clearCrashLogs();
}

export function formatDiagnosticsReport(logs: CrashLogEntry[], meta?: { engine?: string }): string {
  const header = [
    'MOHSEN SCOUT — On-Device Diagnostics',
    `Generated: ${new Date().toISOString()}`,
    meta?.engine ? `Storage engine: ${meta.engine}` : undefined,
    `Entries: ${logs.length}`,
    '',
  ]
    .filter(Boolean)
    .join('\n');

  if (!logs.length) return `${header}No errors recorded.`;

  const body = logs
    .map((entry) => {
      const time = new Date(entry.createdAt).toISOString();
      const lines = [`[${time}] [${entry.category.toUpperCase()}/${entry.level}] ${entry.message}`];
      if (entry.detail) lines.push(entry.detail);
      return lines.join('\n');
    })
    .join('\n\n');

  return `${header}${body}`;
}
