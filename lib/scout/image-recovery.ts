import { decodeHTML } from 'entities';
import { Platform } from 'react-native';
import { recordDiagnostic } from './crash-log';
import { httpUrl } from './feed';
import { readBoundedRecoveryHtml } from './recovery-html';
import { imagePool } from './scheduler';
import { URL } from './urls';

export { readBoundedRecoveryHtml };

const RECOVERY_TIMEOUT_MS = 5_500;
const MAX_CACHE_ENTRIES = 150;
const POSITIVE_CACHE_TTL_MS = 30 * 60 * 1000;
const NEGATIVE_CACHE_TTL_MS = 5 * 60 * 1000;

function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const a = Number(ipv4Match[1]);
    const b = Number(ipv4Match[2]);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  if (host.includes(':')) {
    if (host === '::' || host === '::1' || host.startsWith('fe80:') || host.startsWith('fc') || host.startsWith('fd')) {
      return true;
    }
    if (host.startsWith('::ffff:')) {
      return isPrivateOrLocalHostname(host.slice(7));
    }
  }
  return false;
}

function isPublicRecoveryUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return !isPrivateOrLocalHostname(parsed.hostname);
  } catch {
    return false;
  }
}

type RecoveryCacheEntry = {
  images: string[];
  expiresAt: number;
};

const cache = new Map<string, RecoveryCacheEntry>();
const recoveryGeneration = new Map<string, number>();
let globalGeneration = 0;

function bumpUrlGeneration(normalized: string): number {
  const next = (recoveryGeneration.get(normalized) ?? 0) + 1;
  recoveryGeneration.delete(normalized);
  recoveryGeneration.set(normalized, next);
  if (recoveryGeneration.size > MAX_CACHE_ENTRIES) {
    const oldest = recoveryGeneration.keys().next().value;
    if (oldest) recoveryGeneration.delete(oldest);
  }
  return next;
}

export function clearRecoveryCache(articleUrl?: string): void {
  if (!articleUrl) {
    globalGeneration += 1;
    cache.clear();
    recoveryGeneration.clear();
    return;
  }
  const normalized = httpUrl(articleUrl);
  if (normalized) {
    cache.delete(normalized);
    bumpUrlGeneration(normalized);
  }
}

function remember(articleUrl: string, images: string[]) {
  cache.delete(articleUrl);
  cache.set(articleUrl, {
    images,
    expiresAt: Date.now() + (images.length > 0 ? POSITIVE_CACHE_TTL_MS : NEGATIVE_CACHE_TTL_MS),
  });
  if (cache.size > MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
}

function readCache(articleUrl: string): string[] | undefined {
  const entry = cache.get(articleUrl);
  if (!entry) return undefined;
  if (Date.now() >= entry.expiresAt) {
    cache.delete(articleUrl);
    return undefined;
  }
  return entry.images;
}

function extractMetaImages(html: string, baseUrl: string): string[] {
  const headSlice = html;
  const found: string[] = [];
  const metaPattern = /<meta\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = metaPattern.exec(headSlice))) {
    const tag = match[0];
    const keyMatch = tag.match(/\b(?:property|name)\s*=\s*["']([^"']+)["']/i);
    if (!keyMatch) continue;
    const key = keyMatch[1].toLowerCase();
    if (
      key !== 'og:image' &&
      key !== 'og:image:secure_url' &&
      key !== 'og:image:url' &&
      key !== 'twitter:image' &&
      key !== 'twitter:image:src'
    ) {
      continue;
    }
    const contentMatch = tag.match(/\bcontent\s*=\s*["']([^"']+)["']/i);
    const raw = contentMatch?.[1]?.trim();
    if (!raw) continue;
    const resolved = httpUrl(decodeHTML(raw), baseUrl);
    if (resolved) found.push(resolved);
  }

  const linkMatch = headSlice.match(
    /<link\b[^>]*\brel\s*=\s*["']image_src["'][^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>/i,
  );
  if (linkMatch?.[1]) {
    const resolved = httpUrl(decodeHTML(linkMatch[1].trim()), baseUrl);
    if (resolved) found.push(resolved);
  }

  return [...new Set(found)];
}

/**
 * Lazily fetches an article page's OpenGraph / Twitter Card image metadata when RSS image
 * candidates all fail. Runs through the bounded `imagePool`, supports AbortSignal cancellation
 * when a card unmounts, and caches failures with a 5-minute TTL.
 */
export async function recoverArticleImages(
  articleUrl: string,
  forceRefresh = false,
  signal?: AbortSignal,
): Promise<string[]> {
  if (signal?.aborted) return [];
  const normalized = httpUrl(articleUrl);
  if (!normalized || !isPublicRecoveryUrl(normalized)) return [];

  if (forceRefresh) {
    cache.delete(normalized);
    bumpUrlGeneration(normalized);
  } else {
    const cached = readCache(normalized);
    if (cached !== undefined) return cached;
  }
  const myGlobalGen = globalGeneration;
  const myGen = recoveryGeneration.get(normalized) ?? 0;
  const isCurrentGeneration = () =>
    globalGeneration === myGlobalGen && (recoveryGeneration.get(normalized) ?? 0) === myGen;

  return imagePool
    .enqueue(
      async (jobSignal) => {
        if (jobSignal.aborted) return [];
        const controller = new AbortController();
        const onAbort = () => controller.abort();
        jobSignal.addEventListener('abort', onAbort, { once: true });
        const timer = setTimeout(() => controller.abort(), RECOVERY_TIMEOUT_MS);
        try {
          const origin = (() => {
            try {
              return new URL(normalized).origin;
            } catch {
              return undefined;
            }
          })();
          const headers: Record<string, string> =
            Platform.OS === 'web'
              ? { Accept: 'text/html,application/xhtml+xml' }
              : {
                  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
                  'User-Agent':
                    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
                  ...(origin ? { Referer: `${origin}/` } : {}),
                };
          const response = await fetch(normalized, {
            signal: controller.signal,
            headers,
          });
          if (response.url && !isPublicRecoveryUrl(response.url)) {
            if (isCurrentGeneration()) remember(normalized, []);
            return [];
          }
          if (!response.ok) {
            if (isCurrentGeneration()) remember(normalized, []);
            return [];
          }
          const bounded = await readBoundedRecoveryHtml(response, undefined, controller.signal);
          if (!bounded.ok) {
            recordDiagnostic('image', `OG recovery rejected (${bounded.reason})`, { level: 'warn' });
            return [];
          }
          const images = extractMetaImages(bounded.html, normalized);
          if (isCurrentGeneration()) remember(normalized, images);
          return images;
        } catch {
          if (!jobSignal.aborted && isCurrentGeneration()) {
            remember(normalized, []);
          }
          return [];
        } finally {
          clearTimeout(timer);
          jobSignal.removeEventListener('abort', onAbort);
        }
      },
      {
        priority: forceRefresh ? 'high' : 'normal',
        signal,
        // Independent ref-counted deduplication in imagePool; bypass on manual retry.
        dedupeKey: forceRefresh ? undefined : `og:${normalized}`,
      },
    )
    .catch(() => []);
}
