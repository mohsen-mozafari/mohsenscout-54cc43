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
});

export type AndroidPythonScoutResponse = z.infer<typeof responseSchema>;

type NativeScoutPythonModule = {
  analyzeTopic(
    topic: string,
    apiKey: string,
    maxResults: number,
    since: string,
    length: string,
    sort: string,
  ): Promise<string>;
  openWorkbook(fileName: string): Promise<boolean>;
  shareWorkbook(fileName: string): Promise<boolean>;
};

function nativeModule(): NativeScoutPythonModule {
  if (Platform.OS !== 'android') {
    throw new Error('The embedded Python YouTube Scout is available in the Android app only.');
  }
  return requireNativeModule<NativeScoutPythonModule>('ScoutPython');
}

export async function runAndroidPythonScout(
  topic: string,
  apiKey: string,
  options: { maxResults?: number; since?: string; length?: string; sort?: string } = {},
): Promise<AndroidPythonScoutResponse> {
  const raw = await nativeModule().analyzeTopic(
    topic,
    apiKey,
    options.maxResults ?? 50,
    options.since ?? 'week',
    options.length ?? 'any',
    options.sort ?? 'breakout',
  );
  let decoded: unknown;
  try {
    decoded = JSON.parse(raw);
  } catch {
    throw new Error('The Python Scout returned an invalid response. Try the scan again.');
  }
  return responseSchema.parse(decoded);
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
