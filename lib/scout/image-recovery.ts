import { Platform } from 'react-native';
import { httpUrl } from './feed';
import { URL } from './urls';

const RECOVERY_TIMEOUT_MS = 6_000;
const MAX_CACHE_ENTRIES = 150;
const MAX_HTML_SLICE = 64_000;

const cache = new Map<string, string[]>();
const inFlight = new Map<string, Promise<string[]>>();

function remember(articleUrl: string, images: string[]) {
  cache.delete(articleUrl);
  cache.set(articleUrl, images);
  if (cache.size > MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
}

function extractMetaImages(html: string, baseUrl: string): string[] {
  const headSlice = html.slice(0, MAX_HTML_SLICE);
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
    const resolved = httpUrl(raw, baseUrl);
    if (resolved) found.push(resolved);
  }

  const linkMatch = headSlice.match(
    /<link\b[^>]*\brel\s*=\s*["']image_src["'][^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>/i,
  );
  if (linkMatch?.[1]) {
    const resolved = httpUrl(linkMatch[1].trim(), baseUrl);
    if (resolved) found.push(resolved);
  }

  return [...new Set(found)];
}

/**
 * Lazily fetches an article page's OpenGraph / Twitter Card image metadata when RSS image
 * candidates all fail. Memoized per article URL and deduplicated across concurrent cards.
 */
export async function recoverArticleImages(
  articleUrl: string,
  forceRefresh = false,
): Promise<string[]> {
  const normalized = httpUrl(articleUrl);
  if (!normalized) return [];

  if (!forceRefresh && cache.has(normalized)) {
    return cache.get(normalized) ?? [];
  }
  const existing = inFlight.get(normalized);
  if (existing) return existing;

  const task = (async () => {
    const controller = new AbortController();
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
      if (!response.ok) {
        remember(normalized, []);
        return [];
      }
      const html = await response.text();
      const images = extractMetaImages(html, normalized);
      remember(normalized, images);
      return images;
    } catch {
      remember(normalized, []);
      return [];
    } finally {
      clearTimeout(timer);
      inFlight.delete(normalized);
    }
  })();

  inFlight.set(normalized, task);
  return task;
}
