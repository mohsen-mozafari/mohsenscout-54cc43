import { requireNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';
import { z } from 'zod';

const rowSchema = z.record(z.string(), z.unknown());

const responseSchema = z.object({
  ok: z.boolean(),
  topic: z.string(),
  rows: z.array(rowSchema),
  workbookFileName: z.string().nullable(),
  quota: z.object({
    searchCalls: z.number().int().nonnegative(),
    generalUnits: z.number().int().nonnegative(),
  }),
  warnings: z.array(z.string()),
  error: z.string().nullable(),
  errorCode: z.enum(['NO_KEY', 'BAD_KEY', 'QUOTA', 'API']).optional(),
});

export type AndroidPythonScoutResponse = z.infer<typeof responseSchema>;

export function isPythonScoutInvalidKey(response: AndroidPythonScoutResponse): boolean {
  if (response.ok) return false;
  if (response.errorCode === 'BAD_KEY') return true;
  const err = (response.error ?? '').toLowerCase();
  return /rejected the api key|api key not valid|keyinvalid|accessnotconfigured|service_disabled|forbidden/.test(
    err,
  );
}

type NativeScoutPythonModule = {
  analyzeTopic(
    topic: string,
    apiKey: string,
    maxResults: number,
    since: string,
    length: string,
    sort: string,
    requestId: string,
  ): Promise<string>;
  cancelScan(requestId: string): Promise<boolean>;
  openWorkbook(fileName: string): Promise<boolean>;
  shareWorkbook(fileName: string): Promise<boolean>;
  pruneWorkbooks?: () => Promise<number>;
  getWorkbookStats?: () => Promise<{ count: number; bytes: number }>;
  clearWorkbooks?: (retainLatest: number) => Promise<{ removed: number; freedBytes: number }>;
  saveTextToDownloads?: (
    fileName: string,
    content: string,
    mimeType: string,
  ) => Promise<{ ok: boolean; uri?: string; bytesWritten?: number; unsupported?: boolean }>;
  shareTextFile?: (
    fileName: string,
    content: string,
    mimeType: string,
  ) => Promise<{ ok: boolean; uri?: string; bytesWritten?: number }>;
  pickTextFile?: () => Promise<{
    ok: boolean;
    cancelled?: boolean;
    fileName?: string;
    content?: string;
    bytesRead?: number;
    error?: string;
    unsupported?: boolean;
  }>;
};

let pythonScanCounter = 0;

function nextScanId(): string {
  pythonScanCounter += 1;
  return `pyscan_${Date.now()}_${pythonScanCounter}`;
}

function makeAbortError(): Error {
  const err = new Error('Python Scout scan cancelled.');
  err.name = 'AbortError';
  return err;
}

function nativeModule(): NativeScoutPythonModule {
  if (Platform.OS !== 'android') {
    throw new Error('The embedded Python YouTube Scout is available in the Android app only.');
  }
  return requireNativeModule<NativeScoutPythonModule>('ScoutPython');
}

export async function cancelAndroidPythonScout(requestId: string): Promise<boolean> {
  if (!requestId || Platform.OS !== 'android') return false;
  try {
    return await nativeModule().cancelScan(requestId);
  } catch {
    return false;
  }
}

export async function runAndroidPythonScout(
  topic: string,
  apiKey: string,
  options: {
    maxResults?: number;
    since?: string;
    length?: string;
    sort?: string;
    signal?: AbortSignal;
  } = {},
): Promise<AndroidPythonScoutResponse> {
  const { signal } = options;
  if (signal?.aborted) throw makeAbortError();

  const requestId = nextScanId();
  const onAbort = () => {
    void cancelAndroidPythonScout(requestId);
  };
  signal?.addEventListener('abort', onAbort, { once: true });

  let raw: string;
  try {
    raw = await nativeModule().analyzeTopic(
      topic,
      apiKey,
      options.maxResults ?? 50,
      options.since ?? 'week',
      options.length ?? 'any',
      options.sort ?? 'breakout',
      requestId,
    );
  } catch (err) {
    if (signal?.aborted) throw makeAbortError();
    throw err;
  } finally {
    signal?.removeEventListener('abort', onAbort);
  }

  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    if (signal?.aborted) throw makeAbortError();
    throw new Error('The Python Scout returned an invalid response. Try the scan again.');
  }
  const parsed = responseSchema.parse(decoded);
  if (signal?.aborted) {
    // Preserve accurate quota spent before abort while ensuring callers never treat an aborted scan as successful.
    return {
      ...parsed,
      ok: false,
      error: parsed.error ?? 'Python Scout scan cancelled.',
    };
  }
  return parsed;
}

export async function openAndroidPythonWorkbook(fileName: string): Promise<boolean> {
  if (!fileName || fileName.includes('/') || fileName.includes('\\')) {
    throw new Error('Invalid Excel workbook name.');
  }
  return nativeModule().openWorkbook(fileName);
}

export async function shareAndroidPythonWorkbook(fileName: string): Promise<boolean> {
  if (!fileName || fileName.includes('/') || fileName.includes('\\')) {
    throw new Error('Invalid Excel workbook name.');
  }
  return nativeModule().shareWorkbook(fileName);
}

export async function pruneAndroidPythonWorkbooks(): Promise<number> {
  if (Platform.OS !== 'android') return 0;
  try {
    const mod = nativeModule();
    if (typeof mod.pruneWorkbooks !== 'function') return 0;
    const removed = await mod.pruneWorkbooks();
    return typeof removed === 'number' && Number.isFinite(removed) ? removed : 0;
  } catch {
    return 0;
  }
}

export async function getAndroidPythonWorkbookStats(): Promise<{ count: number; bytes: number }> {
  if (Platform.OS !== 'android') return { count: 0, bytes: 0 };
  try {
    const mod = nativeModule();
    if (typeof mod.getWorkbookStats !== 'function') return { count: 0, bytes: 0 };
    const stats = await mod.getWorkbookStats();
    const count =
      typeof stats?.count === 'number' && Number.isFinite(stats.count)
        ? Math.max(0, Math.round(stats.count))
        : 0;
    const bytes =
      typeof stats?.bytes === 'number' && Number.isFinite(stats.bytes)
        ? Math.max(0, Math.round(stats.bytes))
        : 0;
    return { count, bytes };
  } catch {
    return { count: 0, bytes: 0 };
  }
}

export async function clearAndroidPythonWorkbooks(
  retainLatest = 0,
): Promise<{ removed: number; freedBytes: number }> {
  if (Platform.OS !== 'android') return { removed: 0, freedBytes: 0 };
  try {
    const mod = nativeModule();
    if (typeof mod.clearWorkbooks !== 'function') return { removed: 0, freedBytes: 0 };
    const result = await mod.clearWorkbooks(Math.max(0, Math.round(retainLatest)));
    const removed =
      typeof result?.removed === 'number' && Number.isFinite(result.removed)
        ? Math.max(0, Math.round(result.removed))
        : 0;
    const freedBytes =
      typeof result?.freedBytes === 'number' && Number.isFinite(result.freedBytes)
        ? Math.max(0, Math.round(result.freedBytes))
        : 0;
    return { removed, freedBytes };
  } catch {
    return { removed: 0, freedBytes: 0 };
  }
}

export async function saveAndroidTextToDownloads(
  fileName: string,
  content: string,
  mimeType: string,
): Promise<{ ok: boolean; uri?: string; bytesWritten?: number; unsupported?: boolean }> {
  if (Platform.OS !== 'android') return { ok: false, unsupported: true };
  try {
    const mod = nativeModule();
    if (typeof mod.saveTextToDownloads !== 'function') return { ok: false, unsupported: true };
    const result = await mod.saveTextToDownloads(fileName, content, mimeType);
    return {
      ok: result.ok,
      uri: typeof result.uri === 'string' ? result.uri : undefined,
      bytesWritten:
        typeof result.bytesWritten === 'number' && Number.isFinite(result.bytesWritten)
          ? result.bytesWritten
          : undefined,
      unsupported: result.unsupported === true,
    };
  } catch {
    return { ok: false };
  }
}

export async function shareAndroidTextFile(
  fileName: string,
  content: string,
  mimeType: string,
): Promise<{ ok: boolean; uri?: string; bytesWritten?: number }> {
  if (Platform.OS !== 'android') return { ok: false };
  try {
    const mod = nativeModule();
    if (typeof mod.shareTextFile !== 'function') return { ok: false };
    const result = await mod.shareTextFile(fileName, content, mimeType);
    return {
      ok: result.ok,
      uri: typeof result.uri === 'string' ? result.uri : undefined,
      bytesWritten:
        typeof result.bytesWritten === 'number' && Number.isFinite(result.bytesWritten)
          ? result.bytesWritten
          : undefined,
    };
  } catch {
    return { ok: false };
  }
}

export async function pickAndroidTextFile(): Promise<{
  ok: boolean;
  cancelled?: boolean;
  fileName?: string;
  content?: string;
  bytesRead?: number;
  error?: string;
  unsupported?: boolean;
}> {
  if (Platform.OS !== 'android') return { ok: false, unsupported: true };
  let mod: NativeScoutPythonModule;
  try {
    mod = nativeModule();
  } catch {
    return { ok: false, unsupported: true };
  }
  if (typeof mod.pickTextFile !== 'function') return { ok: false, unsupported: true };
  try {
    const result = await mod.pickTextFile();
    return {
      ok: result.ok,
      cancelled: result.cancelled === true,
      fileName: typeof result.fileName === 'string' ? result.fileName : undefined,
      content: typeof result.content === 'string' ? result.content : undefined,
      bytesRead:
        typeof result.bytesRead === 'number' && Number.isFinite(result.bytesRead)
          ? result.bytesRead
          : undefined,
      error: typeof result.error === 'string' ? result.error : undefined,
      unsupported: result.unsupported === true,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'خطا در باز کردن انتخاب‌گر فایل اندروید.',
    };
  }
}
