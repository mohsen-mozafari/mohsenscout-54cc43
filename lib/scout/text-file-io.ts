import * as FileSystem from 'expo-file-system/legacy';
import { Platform, Share } from 'react-native';

export interface SaveTextFileResult {
  ok: boolean;
  uri?: string;
  method: 'web-download' | 'native-share' | 'failed';
  error?: string;
}

/**
 * Zero-dependency UTF-8 text/markdown/json exporter.
 * Web uses Blob + anchor download; Android/iOS writes to cacheDirectory via
 * `expo-file-system/legacy` and opens the native Share sheet.
 */
export async function exportUtf8TextFile(
  fileName: string,
  content: string,
  mimeType = 'text/plain;charset=utf-8',
): Promise<SaveTextFileResult> {
  const safeName = fileName.replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 120) || 'research-package.md';
  if (Platform.OS === 'web') {
    try {
      if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
        return { ok: false, method: 'failed', error: 'محیط مرورگر از دانلود فایل پشتیبانی نمی‌کند.' };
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
      return { ok: true, method: 'web-download', uri: safeName };
    } catch (err: unknown) {
      return {
        ok: false,
        method: 'failed',
        error: err instanceof Error ? err.message : 'خطا در دانلود فایل.',
      };
    }
  }

  try {
    const baseDir = FileSystem.cacheDirectory ?? FileSystem.documentDirectory;
    if (!baseDir) {
      return { ok: false, method: 'failed', error: 'مسیر ذخیره موقت روی دستگاه در دسترس نیست.' };
    }
    const uri = `${baseDir}${safeName}`;
    await FileSystem.writeAsStringAsync(uri, content, { encoding: FileSystem.EncodingType.UTF8 });
    await Share.share({
      title: safeName,
      url: uri,
      message: content.length <= 16_000 ? content : `MOHSEN SCOUT Package: ${safeName}`,
    });
    return { ok: true, method: 'native-share', uri };
  } catch (err: unknown) {
    return {
      ok: false,
      method: 'failed',
      error: err instanceof Error ? err.message : 'خطا در ذخیره‌سازی یا اشتراک فایل.',
    };
  }
}

export interface PickTextFileResult {
  ok: boolean;
  cancelled?: boolean;
  fileName?: string;
  content?: string;
  error?: string;
}

/**
 * Zero-dependency Web `<input type="file">` picker for JSON/TXT/MD responses.
 * On native Android/iOS, callers use the Paste JSON fallback without adding
 * extra un-locked native dependencies.
 */
export async function pickUtf8TextFileOnWeb(): Promise<PickTextFileResult> {
  if (Platform.OS !== 'web' || typeof document === 'undefined') {
    return {
      ok: false,
      error: 'انتخاب فایل مستقیم روی موبایل از طریق چسباندن متن JSON (Paste) انجام می‌شود.',
    };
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
        if (file.size > 4_000_000) {
          finish({ ok: false, error: 'حجم فایل انتخاب‌شده بیش از ۴ مگابایت است.' });
          return;
        }
        const reader = new FileReader();
        reader.addEventListener(
          'load',
          () => {
            const text = typeof reader.result === 'string' ? reader.result : '';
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

    input.addEventListener('cancel', () => finish({ ok: false, cancelled: true }), { once: true });
    document.body.appendChild(input);
    input.click();
  });
}
