import { Image } from 'expo-image';
import * as FileSystem from 'expo-file-system/legacy';
import { Album, requestPermissionsAsync } from 'expo-media-library';
import { Platform } from 'react-native';
import { getMetaValueStrict, setMetaValueStrict } from './db';
import type { LoadedPhoto } from './photo-quality';
import { createPhotoSaver, type SavePhotoResult } from './save-photo-core';
import { URL } from './urls';

export type { SavePhotoResult };

const formats: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/avif': 'avif',
  'image/bmp': 'bmp',
};
const PHOTO_DOWNLOAD_TIMEOUT_MS = 30_000;
const MAX_PHOTO_BYTES = 25 * 1024 * 1024; // 25 MB

const photoSaver = createPhotoSaver({
  storage: {
    getMetaStrict: getMetaValueStrict,
    setMetaStrict: setMetaValueStrict,
  },
  saveOriginal,
});

export function ensureSavedPhotosHydrated(): Promise<void> {
  return photoSaver.ensureSavedPhotosHydrated().then(() => undefined);
}

void ensureSavedPhotosHydrated();

export function isPhotoSaved(uri: string) {
  return photoSaver.isPhotoSaved(uri);
}

export function savePhoto(
  photo: LoadedPhoto,
  onProgress: (value: number | null) => void,
): Promise<SavePhotoResult> {
  return photoSaver.savePhoto(photo, onProgress);
}

async function saveOriginal(photo: LoadedPhoto, onProgress: (value: number | null) => void) {
  if (Platform.OS !== 'android' || !FileSystem.cacheDirectory)
    throw new Error('Photo saving is unavailable.');
  if (Platform.Version < 30) {
    const permission = await requestPermissionsAsync(true, []);
    if (!permission.granted)
      throw new Error('Allow photo saving in your device settings and try again.');
  }

  const base = `${FileSystem.cacheDirectory}MOHSEN-SCOUT-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const temporary = `${base}.download`;
  let local: string | undefined;
  let timedOut = false;
  let tooLarge = false;
  try {
    const download = FileSystem.createDownloadResumable(photo.uri, temporary, {}, (event) => {
      const total = event.totalBytesExpectedToWrite;
      if (event.totalBytesWritten > MAX_PHOTO_BYTES || (total > 0 && total > MAX_PHOTO_BYTES)) {
        tooLarge = true;
        void download.cancelAsync().catch(() => undefined);
        return;
      }
      onProgress(
        total > 0 ? Math.min(99, Math.round((event.totalBytesWritten * 100) / total)) : null,
      );
    });
    const timer = setTimeout(() => {
      timedOut = true;
      void download.cancelAsync().catch(() => undefined);
    }, PHOTO_DOWNLOAD_TIMEOUT_MS);
    let result: FileSystem.FileSystemDownloadResult | undefined;
    try {
      result = await download.downloadAsync();
    } finally {
      clearTimeout(timer);
    }
    if (tooLarge) throw new Error('This photo exceeds the 25 MB download limit.');
    if (timedOut) throw new Error('Photo download timed out. Try again on a faster connection.');
    if (!result || result.status !== 200) throw new Error('Could not download the photo.');
    const contentType = Object.entries(result.headers).find(
      ([key]) => key.toLowerCase() === 'content-type',
    )?.[1];
    const mediaType = contentType?.split(';')[0].trim().toLowerCase();
    let photoPathname = '';
    try {
      photoPathname = new URL(photo.uri).pathname;
    } catch {
      photoPathname = '';
    }
    const extension =
      (mediaType ? formats[mediaType] : undefined) ??
      (photo.mimeType ? formats[photo.mimeType] : undefined) ??
      /\.(jpe?g|png|webp|gif|heic|heif|avif|bmp)$/i.exec(photoPathname)?.[1]?.toLowerCase();
    if (
      !extension ||
      (mediaType && !mediaType.startsWith('image/') && mediaType !== 'application/octet-stream')
    ) {
      throw new Error('This photo format cannot be saved.');
    }
    local = `${base}.${extension}`;
    await FileSystem.moveAsync({ from: temporary, to: local });
    const decoded = await Image.loadAsync(local);
    if (decoded.width < photo.width || decoded.height < photo.height) {
      throw new Error('The original photo is no longer available.');
    }
    await Album.create('MOHSEN SCOUT', [local]);
  } finally {
    await Promise.all(
      [temporary, ...(local ? [local] : [])].map((file) =>
        FileSystem.deleteAsync(file, { idempotent: true }).catch(() => undefined),
      ),
    );
  }
}
