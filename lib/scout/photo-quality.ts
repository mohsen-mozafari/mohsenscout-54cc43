import { URL } from './urls';

export type PhotoSize = { width: number; height: number };
export type LoadedPhoto = PhotoSize & { uri: string; mimeType?: string };

// Avoid advertising image/avif: Fastly/Future CDN (Space.com) and Cloudflare Polish
// auto-negotiate AVIF even on .jpg URLs, which fails to decode on many Android Glide builds.
export const NATIVE_IMAGE_HEADERS: Readonly<Record<string, string>> = {
  'User-Agent':
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  Accept: 'image/webp,image/jpeg,image/png,image/*;q=0.8',
};

export function nativeImageHeadersFor(uri: string, articleUrl?: string): Record<string, string> {
  const refererSource = articleUrl || uri;
  try {
    const parsed = new URL(refererSource);
    return {
      ...NATIVE_IMAGE_HEADERS,
      Referer: `${parsed.origin}/`,
    };
  } catch {
    return { ...NATIVE_IMAGE_HEADERS };
  }
}

const PROXY_HOST = 'wsrv.nl';

function isPrivateOrReservedHost(host: string): boolean {
  const clean = host
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '');
  if (
    !clean ||
    clean === 'localhost' ||
    clean.endsWith('.localhost') ||
    clean.endsWith('.local') ||
    clean.endsWith('.internal') ||
    clean === '::1' ||
    clean === '::' ||
    /^fe[89a-f][0-9a-f]:/.test(clean) ||
    /^f[cd][0-9a-f]{0,2}:/.test(clean) ||
    /^ff[0-9a-f]{2}:/.test(clean) ||
    clean.startsWith('::ffff:')
  ) {
    return true;
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(clean);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return true;
    }
  }
  return false;
}

export function imageProxyFallback(uri: string, width = 1000, bustAttempt = 0): string | null {
  try {
    const parsed = new URL(uri);
    const host = parsed.hostname.toLowerCase();
    if (
      (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') ||
      parsed.username ||
      parsed.password ||
      host === PROXY_HOST ||
      isPrivateOrReservedHost(host)
    ) {
      return null;
    }
    const bust = bustAttempt > 0 ? `&cb=${bustAttempt}` : '';
    return `https://${PROXY_HOST}/?url=${encodeURIComponent(parsed.href)}&w=${width}&output=jpg&q=84&we${bust}`;
  } catch {
    return null;
  }
}

const PHYS_IMAGE_HOSTS = new Set(['scx1.b-cdn.net', 'scx2.b-cdn.net']);

export function cardPhotoCandidates(uris: string[]): string[] {
  const primary: string[] = [];
  const backups: string[] = [];

  for (const uri of uris) {
    try {
      const url = new URL(uri);
      const wasHttp = url.protocol === 'http:';
      const rawHttp = wasHttp ? url.href : null;
      if (wasHttp) url.protocol = 'https:';
      const host = url.hostname.toLowerCase();
      const original = url.href;

      if (host.endsWith('ytimg.com')) {
        const ytMatch = url.pathname.match(/\/(?:vi|vi_webp)\/([^/]+)\//i);
        if (ytMatch?.[1]) {
          const videoId = ytMatch[1];
          primary.push(original);
          backups.push(
            `https://i.ytimg.com/vi/${videoId}/sddefault.jpg`,
            `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
            `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
          );
          continue;
        }
      }

      if (PHYS_IMAGE_HOSTS.has(host) && !url.search) {
        const match = url.pathname.match(/^\/(?:csz|gfx)\/news\/(?:hires|tmb|\d+a?)\/(.+)$/i);
        if (match?.[1]) {
          const asset = match[1];
          primary.push(`https://scx1.b-cdn.net/csz/news/800a/${asset}`);
          (url.pathname.includes('/hires/') ? backups : primary).push(original);
          backups.push(`https://scx1.b-cdn.net/csz/news/tmb/${asset}`);
          continue;
        }
      }

      if (host.endsWith('.futurecdn.net') && !url.search) {
        const match = url.pathname.match(
          /^\/(.+)-(\d{2,4})-(\d{2})\.(?:jpe?g|png|webp|avif)(?:\.webp)?$/i,
        );
        if (match && (Number(match[2]) > 900 || /\.(?:avif|webp)$/i.test(url.pathname))) {
          primary.push(`https://${host}/${match[1]}-768-${match[3]}.jpg`);
        }
      }

      primary.push(original);
      if (rawHttp && rawHttp !== original) {
        backups.push(rawHttp);
      }
    } catch {
      // Invalid image URLs are not candidates.
    }
  }
  return [...new Set([...primary, ...backups])];
}

export type ImageFailureReason =
  | 'timeout'
  | 'network_error'
  | 'tiny_pixel'
  | 'yt_placeholder'
  | 'cdn_error'
  | 'deadline_exceeded';

type FailedImageEntry = {
  reason: ImageFailureReason;
  expiresAt: number;
};

const DEFAULT_FAILURE_TTL_MS = 5 * 60 * 1000;
const MAX_FAILED_IMAGE_ENTRIES = 400;
const failedImageCache = new Map<string, FailedImageEntry>();

const MAX_RESOLVED_PHOTO_ENTRIES = 800;
const resolvedPhotoCache = new Map<string, LoadedPhoto>();

export function getResolvedPhoto(key: string): LoadedPhoto | undefined {
  const hit = resolvedPhotoCache.get(key);
  if (!hit) return undefined;
  // Refresh LRU recency so actively scrolled stories stay hot in memory.
  resolvedPhotoCache.delete(key);
  resolvedPhotoCache.set(key, hit);
  return hit;
}

export function rememberResolvedPhoto(key: string, photo: LoadedPhoto): void {
  if (!key || !photo.uri) return;
  resolvedPhotoCache.delete(key);
  resolvedPhotoCache.set(key, photo);
  if (resolvedPhotoCache.size > MAX_RESOLVED_PHOTO_ENTRIES) {
    const oldest = resolvedPhotoCache.keys().next().value;
    if (oldest) resolvedPhotoCache.delete(oldest);
  }
}

export function evictResolvedPhoto(key: string): void {
  if (!key) return;
  resolvedPhotoCache.delete(key);
}

export function clearResolvedPhotos(): void {
  resolvedPhotoCache.clear();
}

export function exportResolvedPhotos(limit = 600): string {
  const entries = [...resolvedPhotoCache.entries()].slice(-Math.max(1, limit));
  return JSON.stringify(entries);
}

function isLoadedPhoto(value: unknown): value is LoadedPhoto {
  if (!value || typeof value !== 'object') return false;
  return (
    'uri' in value &&
    typeof value.uri === 'string' &&
    value.uri.length > 0 &&
    'width' in value &&
    typeof value.width === 'number' &&
    'height' in value &&
    typeof value.height === 'number'
  );
}

export function hydrateResolvedPhotos(raw: string | null | undefined): number {
  if (!raw) return 0;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return 0;
    let count = 0;
    for (const item of parsed) {
      if (!Array.isArray(item) || item.length !== 2) continue;
      const key: unknown = item[0];
      const value: unknown = item[1];
      if (typeof key === 'string' && key.length > 0 && isLoadedPhoto(value)) {
        if (!resolvedPhotoCache.has(key)) {
          rememberResolvedPhoto(key, {
            uri: value.uri,
            width: value.width,
            height: value.height,
            ...(typeof value.mimeType === 'string' ? { mimeType: value.mimeType } : {}),
          });
          count += 1;
        }
      }
    }
    return count;
  } catch {
    return 0;
  }
}

const imageStats = {
  loaded: 0,
  failed: 0,
  retries: 0,
  ogRecoveries: 0,
  ytPlaceholdersRejected: 0,
};

export type ImageTelemetry = Readonly<typeof imageStats> & {
  failedCacheSize: number;
};

export function recordImageLoaded(): void {
  imageStats.loaded += 1;
}

export function recordImageRetry(): void {
  imageStats.retries += 1;
}

export function recordImageOgRecovery(): void {
  imageStats.ogRecoveries += 1;
}

export function getImageTelemetry(): ImageTelemetry {
  return {
    ...imageStats,
    failedCacheSize: failedImageCache.size,
  };
}

export function isYouTubePlaceholderPhoto(uri: string, width: number, height: number): boolean {
  if (!(width > 0 && width <= 120 && height > 0 && height <= 90)) return false;
  const lower = uri.toLowerCase();
  return lower.includes('ytimg.com') || lower.includes('ytimg%2ecom');
}

export function validateLoadedPhoto(
  uri: string,
  width: number,
  height: number,
): ImageFailureReason | null {
  if (
    (width > 0 && width <= 2) ||
    (height > 0 && height <= 2) ||
    (width > 0 && height > 0 && width <= 24 && height <= 24)
  ) {
    return 'tiny_pixel';
  }
  if (isYouTubePlaceholderPhoto(uri, width, height)) {
    return 'yt_placeholder';
  }
  return null;
}

export function recordImageFailure(
  uri: string,
  reason: ImageFailureReason,
  ttlMs = DEFAULT_FAILURE_TTL_MS,
  now = Date.now(),
): void {
  if (!uri) return;
  imageStats.failed += 1;
  if (reason === 'yt_placeholder') {
    imageStats.ytPlaceholdersRejected += 1;
  }
  failedImageCache.delete(uri);
  failedImageCache.set(uri, { reason, expiresAt: now + Math.max(1_000, ttlMs) });
  if (failedImageCache.size > MAX_FAILED_IMAGE_ENTRIES) {
    const oldest = failedImageCache.keys().next().value;
    if (oldest) failedImageCache.delete(oldest);
  }
}

export function splitCardPhotoStages(
  uris: string[],
  bustAttempt = 0,
  maxTotal = 8,
): { direct: string[]; proxy: string[] } {
  const allDirect = cardPhotoCandidates(uris);
  const proxy: string[] = [];
  const seenProxyIdentities = new Set<string>();

  for (const candidate of allDirect) {
    if (proxy.length >= 2) break;
    try {
      const host = new URL(candidate).hostname.toLowerCase();
      if (host.endsWith('ytimg.com')) continue;
    } catch {
      continue;
    }
    const identity = photoIdentityKey(candidate);
    if (seenProxyIdentities.has(identity) && allDirect.length > 2) continue;
    seenProxyIdentities.add(identity);
    const proxied = imageProxyFallback(candidate, 1000, bustAttempt);
    if (proxied && !allDirect.includes(proxied)) {
      proxy.push(proxied);
    }
  }

  const limit = Math.max(proxy.length + 1, maxTotal);
  const directBudget = Math.max(1, limit - proxy.length);
  return {
    direct: allDirect.slice(0, directBudget),
    proxy,
  };
}

export function isImageRecentlyFailed(uri: string, now = Date.now()): boolean {
  const entry = failedImageCache.get(uri);
  if (!entry) return false;
  if (now >= entry.expiresAt) {
    failedImageCache.delete(uri);
    return false;
  }
  return true;
}

export function getImageFailureReason(
  uri: string,
  now = Date.now(),
): ImageFailureReason | undefined {
  const entry = failedImageCache.get(uri);
  if (!entry) return undefined;
  if (now >= entry.expiresAt) {
    failedImageCache.delete(uri);
    return undefined;
  }
  return entry.reason;
}

export function clearImageFailures(uris?: string[]): void {
  if (!uris) {
    failedImageCache.clear();
    return;
  }
  for (const uri of uris) {
    failedImageCache.delete(uri);
  }
}

export function pruneExpiredImageFailures(now = Date.now()): number {
  let pruned = 0;
  for (const [uri, entry] of failedImageCache.entries()) {
    if (now >= entry.expiresAt) {
      failedImageCache.delete(uri);
      pruned += 1;
    }
  }
  return pruned;
}

export function cardPhotoCandidatesWithProxy(
  uris: string[],
  bustAttempt = 0,
  maxTotal = 8,
): string[] {
  const direct = cardPhotoCandidates(uris);
  const proxyCandidates: string[] = [];
  const seenProxyIdentities = new Set<string>();

  for (const candidate of direct) {
    if (proxyCandidates.length >= 2) break;
    try {
      const host = new URL(candidate).hostname.toLowerCase();
      if (host.endsWith('ytimg.com')) continue;
    } catch {
      continue;
    }
    const identity = photoIdentityKey(candidate);
    if (seenProxyIdentities.has(identity) && direct.length > 2) continue;
    seenProxyIdentities.add(identity);
    const proxied = imageProxyFallback(candidate, 1000, bustAttempt);
    if (proxied && !direct.includes(proxied)) {
      proxyCandidates.push(proxied);
    }
  }

  // Always reserve slots for proxy fallbacks so direct CDN variants never silently push
  // independent recovery URLs past the candidate cap.
  const limit = Math.max(proxyCandidates.length + 1, maxTotal);
  const directBudget = Math.max(1, limit - proxyCandidates.length);
  return [...new Set([...direct.slice(0, directBudget), ...proxyCandidates])];
}

export function highResPhotoVariants(uri: string): string[] {
  const upgrades: string[] = [];
  try {
    const parsed = new URL(uri);
    // Upgrade cleartext http:// image URLs to https:// first so Android cleartext policy never blocks them.
    if (parsed.protocol === 'http:') {
      const secure = new URL(parsed.href);
      secure.protocol = 'https:';
      upgrades.push(secure.href);
    }
    const host = parsed.hostname.toLowerCase();

    // Phys.org RSS feeds only ship tiny /csz/news/tmb/ thumbnails; their CDN serves 800px and full-res hires at sibling paths.
    if (
      host === 'scx1.b-cdn.net' ||
      host === 'scx2.b-cdn.net' ||
      host === 'phys.org' ||
      host.endsWith('.phys.org')
    ) {
      const physMatch = parsed.pathname.match(/^\/csz\/news\/(?:tmb|\d+a?)\/(.+)$/i);
      if (physMatch?.[1]) {
        const assetPath = physMatch[1];
        upgrades.push(`https://scx2.b-cdn.net/gfx/news/hires/${assetPath}`);
        upgrades.push(`https://scx1.b-cdn.net/csz/news/800a/${assetPath}`);
      }
    }

    // Future CDN (Space.com, LiveScience, etc.): strip double .jpg.webp/.png.webp suffix and upgrade tiny widths.
    if (host === 'cdn.mos.cms.futurecdn.net' || host.endsWith('.futurecdn.net')) {
      const cleanPath = parsed.pathname.replace(/(\.(?:jpe?g|png))\.webp$/i, '$1');
      if (cleanPath !== parsed.pathname) {
        const nonWebp = new URL(parsed.href);
        nonWebp.pathname = cleanPath;
        upgrades.push(nonWebp.href);
      }
      const smallFuture = cleanPath.match(/^(.+)-(\d{2,3})-(\d{2})(\.(?:jpe?g|png))$/i);
      if (smallFuture && Number(smallFuture[2]) <= 650) {
        const larger = new URL(parsed.href);
        larger.pathname = `${smallFuture[1]}-1200-${smallFuture[3]}${smallFuture[4]}`;
        upgrades.push(larger.href);
      }
    }

    // WordPress & common CMS feeds often embed cropped -150x150 / -300x200 thumbnails; try the original upload first.
    const wpThumb = parsed.pathname.match(/^(.+)-(\d{2,3})x(\d{2,3})(\.(?:jpe?g|png|webp))$/i);
    if (wpThumb && (Number(wpThumb[2]) <= 480 || Number(wpThumb[3]) <= 480)) {
      const full = new URL(parsed.href);
      full.pathname = `${wpThumb[1]}${wpThumb[4]}`;
      upgrades.push(full.href);
    }

    // CDN resize query params (w=150, width=300, resize=300,200)
    const widthParam = parsed.searchParams.get('w') ?? parsed.searchParams.get('width');
    if (
      widthParam &&
      /^\d+$/.test(widthParam) &&
      Number(widthParam) > 0 &&
      Number(widthParam) <= 480
    ) {
      const larger = new URL(parsed.href);
      if (larger.searchParams.has('w')) larger.searchParams.set('w', '1200');
      if (larger.searchParams.has('width')) larger.searchParams.set('width', '1200');
      upgrades.push(larger.href);
    }
    const resizeParam = parsed.searchParams.get('resize');
    if (resizeParam) {
      const resizeMatch = resizeParam.match(/^(\d+),(\d+)$/);
      if (resizeMatch && (Number(resizeMatch[1]) <= 480 || Number(resizeMatch[2]) <= 480)) {
        const larger = new URL(parsed.href);
        larger.searchParams.delete('resize');
        upgrades.push(larger.href);
      }
    }
  } catch {
    return [uri];
  }
  return [...new Set([...upgrades, uri])];
}

export function expandHighResCandidates(uris: string[]): string[] {
  const expanded: string[] = [];
  const originals: string[] = [];
  for (const uri of uris) {
    const variants = highResPhotoVariants(uri);
    for (const variant of variants) {
      if (variant === uri) originals.push(variant);
      else expanded.push(variant);
    }
  }
  return [...new Set([...expanded, ...originals])];
}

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

export function photoIdentityKey(uri: string): string {
  try {
    const parsed = new URL(uri);
    const host = parsed.hostname.toLowerCase();

    // All YouTube thumbnail resolutions (maxresdefault, sddefault, hqdefault, mqdefault, default, 0..3)
    // represent the exact same single thumbnail for a video.
    if (host.endsWith('ytimg.com') || host.endsWith('youtube.com')) {
      const ytMatch = parsed.pathname.match(/\/(?:vi|vi_webp)\/([^/]+)\//i);
      if (ytMatch?.[1]) return `yt:${ytMatch[1]}`;
    }

    // Phys.org CDN variants (/csz/news/tmb/..., /csz/news/800a/..., /gfx/news/hires/...)
    if (
      host === 'scx1.b-cdn.net' ||
      host === 'scx2.b-cdn.net' ||
      host === 'phys.org' ||
      host.endsWith('.phys.org')
    ) {
      const physMatch = parsed.pathname.match(/^\/(?:csz|gfx)\/news\/(?:tmb|hires|\d+a?)\/(.+)$/i);
      if (physMatch?.[1]) return `phys:${physMatch[1].toLowerCase()}`;
    }

    if (host.endsWith('.futurecdn.net')) {
      const asset = parsed.pathname.match(
        /^(.+)-\d{2,4}-\d{2}\.(?:jpe?g|png|webp|avif)(?:\.webp)?$/i,
      );
      if (asset?.[1]) return `future:${host}:${asset[1]}`;
    }

    const segments = parsed.pathname.split('/');
    const file = segments.pop() ?? parsed.pathname;
    const parentPath = segments.join('/').toLowerCase();
    const normalizedFile = file
      .toLowerCase()
      .replace(/\.(?:jpe?g|png|webp|avif|gif)$/i, '')
      .replace(
        /(?:[-_]\d{2,4}x\d{2,4}|[-_](?:scaled|thumb|thumbnail|small|medium|large|orig|original|pillars|article|preview|\d{3,4}w?))+$/i,
        '',
      );

    return `${host}:${normalizedFile ? `${parentPath}/${normalizedFile}` : parsed.pathname.toLowerCase()}`;
  } catch {
    return uri;
  }
}

export function dedupeGalleryUris(primary: string | undefined, uris: string[]): string[] {
  const seenKeys = new Set<string>();
  const out: string[] = [];
  const push = (u: string | undefined) => {
    if (!u) return;
    const key = photoIdentityKey(u);
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    out.push(u);
  };
  push(primary);
  for (const u of uris) push(u);
  return out;
}

export function shouldDismissPhoto(y: number, x: number, velocity: number) {
  'worklet';
  return y > Math.abs(x) && (y >= 112 || (y >= 32 && velocity >= 850));
}
