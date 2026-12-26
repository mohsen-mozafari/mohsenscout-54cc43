import * as FileSystem from 'expo-file-system/legacy';
import { Platform, Share } from 'react-native';

import {
  pickAndroidTextFile,
  saveAndroidTextToDownloads,
  shareAndroidTextFile,
} from './python-scout';

export interface SaveTextFileResult {
  ok: boolean;
  cancelled?: boolean;
  uri?: string;
  bytesWritten?: number;
  method: 'web-download' | 'android-downloads' | 'android-saf' | 'native-share' | 'failed';
  error?: string;
}

export interface PickTextFileCandidate {
  uri: string;
  name: string;
}

export interface PickTextFileResult {
  ok: boolean;
  cancelled?: boolean;
  fileName?: string;
  content?: string;
  candidates?: PickTextFileCandidate[];
  error?: string;
}

const MAX_IMPORT_BYTES = 4_000_000;
const ANDROID_SHARE_TEXT_LIMIT = 16_000;

export function computeUtf8ByteSize(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  return Buffer.byteLength(text, 'utf8');
}

export function sanitizeExportFileName(fileName: string): string {
  return fileName.replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 120) || 'research-package.md';
}

function stripUtf8Bom(text: string): string {
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
}

export function isSupportedTextResponseFileName(nameOrUri: string): boolean {
  let decoded = nameOrUri;
  try {
    decoded = decodeURIComponent(nameOrUri);
  } catch {
    decoded = nameOrUri;
  }
  const withoutQueryOrHash = decoded.split(/[?#]/)[0] ?? decoded;
  const trimmed = withoutQueryOrHash.trim();
  return /\.(?:json|txt|md)(?:\.txt)?$/i.test(trimmed);
}

export function extractSafDisplayName(uri: string): string {
  let decoded = uri;
  try {
    decoded = decodeURIComponent(uri);
  } catch {
    decoded = uri;
  }
  const withoutQueryOrHash = decoded.split(/[?#]/)[0] ?? decoded;
  const slashParts = withoutQueryOrHash.split(/[/:]/).filter(Boolean);
  return slashParts[slashParts.length - 1] || 'response.json';
}

function normalizeSafMimeType(fileName: string, mimeType: string): string {
  if (/\.json$/i.test(fileName)) return 'application/json';
  const base = mimeType.split(';')[0]?.trim().toLowerCase();
  if (base === 'text/markdown' || base === 'text/plain' || base === 'application/json') {
    return base;
  }
  return 'text/plain';
}

/**
 * Exports full UTF-8 content without truncation:
 * - Web: Blob + `<a download>`
 * - Android: (1) Permission-free MediaStore.Downloads direct save (API 29+, no folder picker),
 *   (2) Native FileProvider `EXTRA_STREAM` share sheet (no 16KB limit, no folder picker),
 *   (3) SAF fallback only on older APK builds without the updated native module.
 * - iOS: writes UTF-8 file to document/cache directory + `Share.share({ url })`
 */
export async function exportUtf8TextFile(
  fileName: string,
  content: string,
  mimeType = 'text/plain;charset=utf-8',
): Promise<SaveTextFileResult> {
  const safeName = sanitizeExportFileName(fileName);
  const bytesWritten = computeUtf8ByteSize(content);

  if (Platform.OS === 'web') {
    try {
      if (
        typeof document === 'undefined' ||
        typeof Blob === 'undefined' ||
        typeof URL === 'undefined'
      ) {
        return {
          ok: false,
          method: 'failed',
          error: 'محیط مرورگر از دانلود فایل پشتیبانی نمی‌کند.',
        };
      }
      const blob = new Blob([content], { type: mimeType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = safeName;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      return { ok: true, method: 'web-download', uri: safeName, bytesWritten };
    } catch (err: unknown) {
      return {
        ok: false,
        method: 'failed',
        error: err instanceof Error ? err.message : 'خطا در دانلود فایل.',
      };
    }
  }

  if (Platform.OS === 'android') {
    const cleanMime = normalizeSafMimeType(safeName, mimeType);
    // 1. Direct MediaStore.Downloads save (Android 10+, zero permission, zero folder picker)
    try {
      const directRes = await saveAndroidTextToDownloads(safeName, content, cleanMime);
      if (directRes.ok) {
        return {
          ok: true,
          method: 'android-downloads',
          uri: directRes.uri,
          bytesWritten: directRes.bytesWritten ?? bytesWritten,
        };
      }
    } catch {
      // Fall through to FileProvider share sheet or SAF
    }

    // 2. Native FileProvider EXTRA_STREAM share sheet (zero 16KB limit, zero folder picker)
    try {
      const streamRes = await shareAndroidTextFile(safeName, content, cleanMime);
      if (streamRes.ok) {
        return {
          ok: true,
          method: 'native-share',
          uri: streamRes.uri,
          bytesWritten: streamRes.bytesWritten ?? bytesWritten,
        };
      }
    } catch {
      // Fall through to SAF / Share fallback
    }

    // 3. Legacy SAF fallback (only reached on older APK binaries before native rebuild)
    const saf = FileSystem.StorageAccessFramework;
    if (saf?.requestDirectoryPermissionsAsync && saf?.createFileAsync) {
      try {
        const perm = await saf.requestDirectoryPermissionsAsync();
        if (perm.granted && perm.directoryUri) {
          const targetUri = await saf.createFileAsync(perm.directoryUri, safeName, cleanMime);
          await saf.writeAsStringAsync(targetUri, content, {
            encoding: FileSystem.EncodingType.UTF8,
          });
          return {
            ok: true,
            method: 'android-saf',
            uri: targetUri,
            bytesWritten,
          };
        }
        if (bytesWritten > ANDROID_SHARE_TEXT_LIMIT) {
          return {
            ok: false,
            cancelled: true,
            method: 'failed',
            error:
              'ذخیره مستقیم در این بیلد اندروید در دسترس نبود و انتخاب پوشه لغو شد. متن کامل در کلیپ‌بورد کپی شد (برای دانلود تک‌کلیک، اپ را با بیلد جدید آپدیت کنید).',
          };
        }
      } catch (err: unknown) {
        if (bytesWritten > ANDROID_SHARE_TEXT_LIMIT) {
          return {
            ok: false,
            method: 'failed',
            error:
              err instanceof Error
                ? `خطا در ذخیره فایل اندروید: ${err.message}`
                : 'خطا در ذخیره فایل کامل روی اندروید.',
          };
        }
      }
    } else if (bytesWritten > ANDROID_SHARE_TEXT_LIMIT) {
      return {
        ok: false,
        method: 'failed',
        error:
          'قابلیت ذخیره مستقیم در این نسخه در دسترس نیست و حجم فایل بیش از ۱۶ کیلوبایت است؛ متن کامل در کلیپ‌بورد کپی شد.',
      };
    }
  }

  try {
    const baseDir = FileSystem.documentDirectory ?? FileSystem.cacheDirectory;
    if (!baseDir) {
      return { ok: false, method: 'failed', error: 'مسیر ذخیره روی دستگاه در دسترس نیست.' };
    }
    const uri = `${baseDir}${safeName}`;
    await FileSystem.writeAsStringAsync(uri, content, { encoding: FileSystem.EncodingType.UTF8 });
    const shareRes = await Share.share({
      title: safeName,
      url: uri,
      ...(Platform.OS === 'android' ? { message: content } : {}),
    });
    if (shareRes.action === Share.dismissedAction) {
      return {
        ok: false,
        cancelled: true,
        uri,
        method: 'failed',
        error: 'اشتراک‌گذاری فایل توسط کاربر لغو شد.',
      };
    }
    return { ok: true, method: 'native-share', uri, bytesWritten };
  } catch (err: unknown) {
    return {
      ok: false,
      method: 'failed',
      error: err instanceof Error ? err.message : 'خطا در ذخیره‌سازی یا اشتراک فایل.',
    };
  }
}

export async function readAndroidSafTextFile(uri: string): Promise<PickTextFileResult> {
  try {
    const saf = FileSystem.StorageAccessFramework;
    const rawContent = saf?.readAsStringAsync
      ? await saf.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.UTF8 })
      : await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.UTF8 });
    const content = stripUtf8Bom(rawContent);
    if (!content.trim()) {
      return { ok: false, error: 'فایل انتخاب‌شده خالی است.' };
    }
    const bytes = computeUtf8ByteSize(content);
    if (bytes > MAX_IMPORT_BYTES) {
      return { ok: false, error: 'حجم فایل انتخاب‌شده بیش از ۴ مگابایت UTF-8 است.' };
    }
    return {
      ok: true,
      fileName: extractSafDisplayName(uri),
      content,
    };
  } catch (err: unknown) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'خطا در خواندن فایل انتخاب‌شده.',
    };
  }
}

/**
 * Cross-platform UTF-8 file picker for `.json` / `.txt` / `.md` response files:
 * - Web: `<input type="file">`
 * - Android: StorageAccessFramework folder access + filters matching response files
 */
export async function pickUtf8TextFile(): Promise<PickTextFileResult> {
  if (Platform.OS === 'web') {
    if (typeof document === 'undefined') {
      return { ok: false, error: 'مرورگر از انتخاب فایل پشتیبانی نمی‌کند.' };
    }
    return new Promise<PickTextFileResult>((resolve) => {
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.json,.txt,.md,application/json,text/plain,text/markdown';
      input.style.display = 'none';
      let settled = false;
      const finish = (result: PickTextFileResult) => {
        if (settled) return;
        settled = true;
        input.remove();
        resolve(result);
      };

      input.addEventListener(
        'change',
        () => {
          const file = input.files?.[0];
          if (!file) {
            finish({ ok: false, cancelled: true });
            return;
          }
          if (file.size > MAX_IMPORT_BYTES) {
            finish({ ok: false, error: 'حجم فایل انتخاب‌شده بیش از ۴ مگابایت است.' });
            return;
          }
          const reader = new FileReader();
          reader.addEventListener(
            'load',
            () => {
              const text = stripUtf8Bom(typeof reader.result === 'string' ? reader.result : '');
              if (!text.trim()) {
                finish({ ok: false, error: 'فایل انتخاب‌شده خالی است.' });
                return;
              }
              if (computeUtf8ByteSize(text) > MAX_IMPORT_BYTES) {
                finish({ ok: false, error: 'حجم فایل انتخاب‌شده بیش از ۴ مگابایت UTF-8 است.' });
                return;
              }
              finish({ ok: true, fileName: file.name, content: text });
            },
            { once: true },
          );
          reader.addEventListener(
            'error',
            () => {
              finish({ ok: false, error: 'خواندن فایل ناموفق بود.' });
            },
            { once: true },
          );
          reader.readAsText(file, 'utf-8');
        },
        { once: true },
      );

      input.addEventListener('cancel', () => finish({ ok: false, cancelled: true }), {
        once: true,
      });
      document.body.appendChild(input);
      input.click();
    });
  }

  if (Platform.OS === 'android') {
    // 1. Native single-file system picker (ACTION_OPEN_DOCUMENT / ACTION_GET_CONTENT).
    // Lets the user tap a single .json / .txt / .md file directly in Downloads or any folder.
    let nativePick: Awaited<ReturnType<typeof pickAndroidTextFile>> = {
      ok: false,
      unsupported: true,
    };
    try {
      nativePick = await pickAndroidTextFile();
    } catch {
      nativePick = { ok: false, unsupported: true };
    }
    if (!nativePick.unsupported) {
      if (nativePick.cancelled) {
        return { ok: false, cancelled: true };
      }
      if (nativePick.ok && typeof nativePick.content === 'string') {
        const cleaned = stripUtf8Bom(nativePick.content);
        if (!cleaned.trim()) {
          return { ok: false, error: 'فایل انتخاب‌شده خالی است.' };
        }
        if (computeUtf8ByteSize(cleaned) > MAX_IMPORT_BYTES) {
          return { ok: false, error: 'حجم فایل انتخاب‌شده بیش از ۴ مگابایت UTF-8 است.' };
        }
        return {
          ok: true,
          fileName: nativePick.fileName || 'response.json',
          content: cleaned,
        };
      }
      return {
        ok: false,
        error:
          nativePick.error ??
          'خواندن فایل انتخاب‌شده انجام نشد؛ لطفاً از Paste متن JSON استفاده کنید.',
      };
    }

    // 2. Legacy SAF folder fallback (only reached on older APK binaries before native rebuild).
    const saf = FileSystem.StorageAccessFramework;
    if (!saf?.requestDirectoryPermissionsAsync || !saf?.readDirectoryAsync) {
      return {
        ok: false,
        error:
          'انتخاب فایل در این نسخه پشتیبانی نمی‌شود؛ لطفاً از چسباندن متن JSON (Paste) استفاده کنید.',
      };
    }
    try {
      const perm = await saf.requestDirectoryPermissionsAsync();
      if (!perm.granted || !perm.directoryUri) {
        return { ok: false, cancelled: true };
      }
      const entries = await saf.readDirectoryAsync(perm.directoryUri);
      const candidates: PickTextFileCandidate[] = entries
        .filter((uri) => isSupportedTextResponseFileName(uri))
        .map((uri) => ({ uri, name: extractSafDisplayName(uri) }))
        .sort((a, b) => b.name.localeCompare(a.name));

      if (candidates.length === 0) {
        return {
          ok: false,
          error:
            'هیچ فایل .json یا .txt یا .md در پوشه انتخاب‌شده پیدا نشد. اگر روی APK قدیمی هستید، پس از آپدیت بیلد می‌توانید فایل را مستقیم انتخاب کنید یا متن را Paste کنید.',
        };
      }
      if (candidates.length === 1 && candidates[0]) {
        return readAndroidSafTextFile(candidates[0].uri);
      }
      return {
        ok: false,
        candidates,
      };
    } catch (err: unknown) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'خطا در دسترسی به فایل‌های پوشه.',
      };
    }
  }

  return {
    ok: false,
    error: 'انتخاب فایل مستقیم روی این پلتفرم پشتیبانی نمی‌شود؛ از Paste JSON استفاده کنید.',
  };
}

/** Backwards-compatible alias delegating to cross-platform `pickUtf8TextFile`. */
export async function pickUtf8TextFileOnWeb(): Promise<PickTextFileResult> {
  return pickUtf8TextFile();
}
