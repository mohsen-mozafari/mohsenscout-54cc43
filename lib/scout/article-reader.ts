import AsyncStorage from '@react-native-async-storage/async-storage';
import { z } from 'zod';
import { readCachedArticle, writeCachedArticle } from './db';
import { httpUrl, type Story } from './feed';
import { HttpError, request, TimeoutError } from './network';
import { extractArticleFromHtml } from './research-utils';

const LEGACY_CACHE_PREFIX = 'scout:article:v1:';
const MEMORY_CACHE_LIMIT = 30;
export const MAX_ARTICLE_HTML_BYTES = 2 * 1024 * 1024; // 2 MB cap

const cachedArticleSchema = z.object({
  title: z.string(),
  paragraphs: z.array(z.string()),
  fetchedAt: z.number(),
  url: z.string(),
});

export type FullArticle = z.infer<typeof cachedArticleSchema>;

const memoryCache = new Map<string, FullArticle>();
const inFlightArticles = new Map<string, { generation: number; promise: Promise<FullArticle> }>();
const storyGeneration = new Map<string, number>();

function nextStoryGeneration(storyId: string): number {
  const next = (storyGeneration.get(storyId) ?? 0) + 1;
  storyGeneration.set(storyId, next);
  return next;
}

function rememberInMemory(storyId: string, article: FullArticle) {
  if (memoryCache.has(storyId)) memoryCache.delete(storyId);
  memoryCache.set(storyId, article);
  if (memoryCache.size > MEMORY_CACHE_LIMIT) {
    const oldest = memoryCache.keys().next().value;
    if (oldest) memoryCache.delete(oldest);
  }
}

export function isAcceptableArticleContentType(contentType: string | null): boolean {
  if (!contentType) return true;
  const mediaType = contentType.split(';')[0].trim().toLowerCase();
  if (!mediaType) return true;
  return (
    mediaType === 'text/html' ||
    mediaType === 'application/xhtml+xml' ||
    mediaType === 'text/plain' ||
    mediaType === 'application/xml' ||
    mediaType === 'text/xml'
  );
}

export async function readBoundedResponseText(
  res: Response,
  maxBytes = MAX_ARTICLE_HTML_BYTES,
): Promise<string> {
  const contentType = res.headers?.get?.('content-type') ?? null;
  if (!isAcceptableArticleContentType(contentType)) {
    throw new Error(
      `Unsupported content type (${contentType?.split(';')[0]?.trim() || 'binary'}). Open the publisher link in your browser instead.`,
    );
  }

  const contentLengthRaw = res.headers?.get?.('content-length');
  if (contentLengthRaw) {
    const declaredBytes = Number(contentLengthRaw);
    if (Number.isFinite(declaredBytes) && declaredBytes > maxBytes) {
      throw new Error(
        'This publisher page is too large for reader mode. Open the publisher link in your browser instead.',
      );
    }
  }

  // Stream-safe incremental read when ReadableStream is available
  const body = res.body as ReadableStream<Uint8Array> | null | undefined;
  if (body && typeof body.getReader === 'function') {
    const reader = body.getReader();
    const decoder = new TextDecoder('utf-8');
    let totalBytes = 0;
    let html = '';
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > maxBytes) {
            await reader.cancel().catch(() => undefined);
            throw new Error(
              'This publisher page exceeded the reader size limit. Open the publisher link in your browser instead.',
            );
          }
          html += decoder.decode(value, { stream: true });
        }
      }
      html += decoder.decode();
      return html;
    } finally {
      reader.releaseLock();
    }
  }

  // Fallback for environments without ReadableStream
  const text = await res.text();
  if (text.length > maxBytes) {
    throw new Error(
      'This publisher page exceeded the reader size limit. Open the publisher link in your browser instead.',
    );
  }
  return text;
}

export async function getCachedArticle(storyId: string): Promise<FullArticle | undefined> {
  const mem = memoryCache.get(storyId);
  if (mem) {
    rememberInMemory(storyId, mem);
    return mem;
  }

  try {
    const row = await readCachedArticle(storyId);
    if (row) {
      const parsedParagraphs = z.array(z.string()).parse(JSON.parse(row.paragraphsJson));
      const article: FullArticle = {
        title: row.title,
        paragraphs: parsedParagraphs,
        fetchedAt: row.fetchedAt,
        url: row.url,
      };
      rememberInMemory(storyId, article);
      return article;
    }

    // Lazy migration from legacy AsyncStorage key if present
    const legacyKey = `${LEGACY_CACHE_PREFIX}${storyId}`;
    const raw = await AsyncStorage.getItem(legacyKey);
    if (!raw) return undefined;
    const legacy = cachedArticleSchema.parse(JSON.parse(raw));
    rememberInMemory(storyId, legacy);
    await writeCachedArticle({
      storyId,
      title: legacy.title,
      url: legacy.url,
      paragraphsJson: JSON.stringify(legacy.paragraphs),
      fetchedAt: legacy.fetchedAt,
    }).catch(() => undefined);
    await AsyncStorage.removeItem(legacyKey).catch(() => undefined);
    return legacy;
  } catch {
    return undefined;
  }
}

export async function fetchFullArticle(
  story: Story,
  forceRefreshOrOptions: boolean | { forceRefresh?: boolean; signal?: AbortSignal } = false,
): Promise<FullArticle> {
  const forceRefresh =
    typeof forceRefreshOrOptions === 'boolean'
      ? forceRefreshOrOptions
      : Boolean(forceRefreshOrOptions.forceRefresh);
  const signal =
    typeof forceRefreshOrOptions === 'object' ? forceRefreshOrOptions.signal : undefined;

  if (!forceRefresh) {
    const cached = await getCachedArticle(story.id);
    if (cached && cached.paragraphs.length > 0) return cached;
  }

  const existing = !forceRefresh ? inFlightArticles.get(story.id) : undefined;
  if (existing) return existing.promise;

  const generation = nextStoryGeneration(story.id);

  const job = (async () => {
    const safeUrl = httpUrl(story.url);
    if (!safeUrl) {
      throw new Error('This story does not have a valid web address.');
    }

    let html: string;
    try {
      const headers: Record<string, string> = {
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      };
      if (typeof document === 'undefined') {
        headers['User-Agent'] =
          'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
      }
      html = await request(
        safeUrl,
        async (res) => {
          if (!res.ok) throw new HttpError(res.status);
          return readBoundedResponseText(res, MAX_ARTICLE_HTML_BYTES);
        },
        { headers, signal },
        14000,
      );
    } catch (error) {
      if (signal?.aborted) {
        const abortErr = new Error('Article request was canceled.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      if (error instanceof TimeoutError) {
        throw new Error(
          'The publisher page took too long to respond. Try opening it in your browser.',
          { cause: error },
        );
      }
      if (error instanceof HttpError) {
        throw new Error(
          `The publisher returned HTTP ${error.status}. Some sites block reader mode; open the source link instead.`,
          { cause: error },
        );
      }
      if (
        error instanceof Error &&
        (error.message.includes('content type') || error.message.includes('size limit') || error.message.includes('too large'))
      ) {
        throw error;
      }
      throw new Error(
        'Could not load the full article directly. Open the publisher link in your browser instead.',
        { cause: error },
      );
    }

    const extracted = extractArticleFromHtml(html);
    const fallbackParagraphs = [story.body || story.summary].filter(Boolean);
    const paragraphs = extracted.paragraphs.length ? extracted.paragraphs : fallbackParagraphs;

    if (!paragraphs.length) {
      throw new Error(
        'Could not extract readable text from this page. Open the publisher link instead.',
      );
    }

    const article: FullArticle = {
      title: story.title || extracted.title || 'Article',
      paragraphs,
      fetchedAt: Date.now(),
      url: safeUrl,
    };

    // Guard against stale regular request overwriting a newer forced refresh
    if (storyGeneration.get(story.id) === generation) {
      rememberInMemory(story.id, article);
      await writeCachedArticle({
        storyId: story.id,
        title: article.title,
        url: article.url,
        paragraphsJson: JSON.stringify(article.paragraphs),
        fetchedAt: article.fetchedAt,
      }).catch(() => undefined);
    }

    return article;
  })().finally(() => {
    const current = inFlightArticles.get(story.id);
    if (current && current.generation === generation) {
      inFlightArticles.delete(story.id);
    }
  });

  inFlightArticles.set(story.id, { generation, promise: job });
  return job;
}
