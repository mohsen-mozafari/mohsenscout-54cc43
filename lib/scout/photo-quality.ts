export type PhotoSize = { width: number; height: number };
export type LoadedPhoto = PhotoSize & { uri: string; mimeType?: string };

export function photoQuality(size: PhotoSize, card: PhotoSize, viewer: PhotoSize) {
  if (size.width <= 2 || size.height <= 2 || !Number.isFinite(size.width * size.height)) return 0;
  // Cover needs both axes to fit; contain needs only its limiting axis to fit.
  const cardQuality = Math.min(size.width / card.width, size.height / card.height);
  const viewerQuality = Math.max(size.width / viewer.width, size.height / viewer.height);
  return Math.min(cardQuality, viewerQuality);
}

export function preferPhoto(
  current: LoadedPhoto | undefined,
  candidate: LoadedPhoto,
  card: PhotoSize,
  viewer: PhotoSize,
) {
  const quality = photoQuality(candidate, card, viewer);
  return quality > (current ? photoQuality(current, card, viewer) : 0) ? candidate : current;
}

export function shouldDismissPhoto(y: number, x: number, velocity: number) {
  'worklet';
  return y > Math.abs(x) && (y >= 112 || (y >= 32 && velocity >= 850));
}
