import { z } from 'zod';
import { httpUrl, isPublicHttpUrl, type Story } from './feed';
import { readBoundedTextResponse } from './recovery-html';
import { extractArticleFromHtml } from './research-utils';
import { SharedRequestPool } from './shared-request-pool';

export const MAX_ARTICLE_HTML_BYTES = 2 * 1024 * 1024; // 2 MB cap
const MEMORY_CACHE_LIMIT = 30;
const LATEST_TOKEN_LIMIT = 500;

export const cachedArticleSchema = z.object({
  title: z.string(),
  paragraphs: z.array(z.string()),
  fetchedAt: z.number(),
  url: z.string(),
});

export type FullArticle = z.infer<typeof cachedArticleSchema>;

export type CachedArticleRecord = {
  storyId: string;
  title: string;
  url: string;
  paragraphsJson: string;
  fetchedAt: number;
};

export type ArticleReaderDeps = {
  readCachedArticle: (storyId: string) => Promise<CachedArticleRecord | null>;
  writeCachedArticle: (record: CachedArticleRecord) => Promise<void>;
  readLegacyArticle?: (storyId: string) => Promise<string | null>;
  removeLegacyArticle?: (storyId: string) => Promise<void>;
  fetchArticleHtml: (url: string, signal: AbortSignal) => Promise<string>;
};

export function makeArticleAbortError(): Error {
  const err = new Error('Article request was canceled.');
  err.name = 'AbortError';
  return err;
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
  signal?: AbortSignal,
): Promise<string> {
  const contentType = res.headers?.get?.('content-type') ?? null;
  if (!isAcceptableArticleContentType(contentType)) {
    throw new Error(
      `Unsupported content type (${contentType?.split(';')[0]?.trim() || 'binary'}). Open the publisher link in your browser instead.`,
    );
  }

  const result = await readBoundedTextResponse(res, {
    maxBytes,
    mode: 'reject',
    maxNonStreamBytes: maxBytes,
    rejectBinary: true,
    signal,
  });

  if (!result.ok) {
    if (result.reason === 'aborted') {
      throw makeArticleAbortError();
    }
    if (result.reason === 'binary_payload') {
      throw new Error(
        'Unsupported content type (binary). Open the publisher link in your browser instead.',
      );
    }
    if (result.reason === 'oversized_content_length') {
      throw new Error(
        'This publisher page is too large for reader mode. Open the publisher link in your browser instead.',
      );
    }
    throw new Error(
      'This publisher page exceeded the reader size limit. Open the publisher link in your browser instead.',
    );
  }

  return result.text;
}

/**
 * Creates an article reader backed by SharedRequestPool and a monotonically increasing,
 * non-reusable request token. Because tokens are never reset or reused across requests,
 * an older in-flight request can never become valid again (eliminating the ABA race).
 */
export function createArticleReader(deps: ArticleReaderDeps) {
  const memoryCache = new Map<string, FullArticle>();
  const requestPool = new SharedRequestPool<FullArticle>();
  const latestStoryToken = new Map<string, number>();
  const cacheGeneration = new Map<string, number>();
  const articleWriteQueues = new Map<string, Promise<void>>();
  let nextRequestToken = 0;
  let nextCacheGeneration = 0;
  let cacheEpoch = 0;

  function allocateStoryToken(storyId: string): number {
    nextRequestToken += 1;
    // Refresh insertion order for bounded LRU eviction of idle keys.
    latestStoryToken.delete(storyId);
    latestStoryToken.set(storyId, nextRequestToken);
    if (latestStoryToken.size > LATEST_TOKEN_LIMIT) {
      for (const candidateKey of latestStoryToken.keys()) {
        if (candidateKey !== storyId && requestPool.getActiveConsumerCount(candidateKey) === 0) {
          latestStoryToken.delete(candidateKey);
          break;
        }
      }
    }
    return nextRequestToken;
  }

  function rememberInMemory(storyId: string, article: FullArticle) {
    if (memoryCache.has(storyId)) memoryCache.delete(storyId);
    memoryCache.set(storyId, article);
    if (memoryCache.size > MEMORY_CACHE_LIMIT) {
      const oldest = memoryCache.keys().next().value;
      if (oldest) memoryCache.delete(oldest);
    }
  }

  function currentCacheGeneration(storyId: string): string {
    return `${cacheEpoch}:${cacheGeneration.get(storyId) ?? 0}`;
  }

  function invalidateCacheHydration(storyId: string): string {
    nextCacheGeneration += 1;
    cacheGeneration.set(storyId, nextCacheGeneration);
    return currentCacheGeneration(storyId);
  }

  function isCacheGenerationCurrent(storyId: string, generation: string): boolean {
    return currentCacheGeneration(storyId) === generation;
  }

  function enqueueArticleWrite<T>(storyId: string, task: () => Promise<T>): Promise<T> {
    const previous = articleWriteQueues.get(storyId) ?? Promise.resolve();
    const next = previous.then(task, task);
    const settled = next.then(() => undefined, () => undefined);
    articleWriteQueues.set(storyId, settled);
    void settled.finally(() => {
      if (articleWriteQueues.get(storyId) === settled) articleWriteQueues.delete(storyId);
    });
    return next;
  }

  function toCachedRecord(storyId: string, article: FullArticle): CachedArticleRecord {
    return {
      storyId,
      title: article.title,
      url: article.url,
      paragraphsJson: JSON.stringify(article.paragraphs),
      fetchedAt: article.fetchedAt,
    };
  }

  async function getCachedArticleForGeneration(
    storyId: string,
    generation: string,
  ): Promise<FullArticle | undefined> {
    const mem = memoryCache.get(storyId);
    if (mem) {
      rememberInMemory(storyId, mem);
      return mem;
    }

    try {
      const row = await deps.readCachedArticle(storyId);
      if (row) {
        const parsedParagraphs = z.array(z.string()).parse(JSON.parse(row.paragraphsJson));
        const article: FullArticle = {
          title: row.title,
          paragraphs: parsedParagraphs,
          fetchedAt: row.fetchedAt,
          url: row.url,
        };
        if (!isCacheGenerationCurrent(storyId, generation)) {
          // A reader that lost ownership may still serve its snapshot to its caller
          // (stale-while-refresh/offline fallback), but must never hydrate shared memory.
          return memoryCache.get(storyId) ?? article;
        }
        rememberInMemory(storyId, article);
        return article;
      }

      if (deps.readLegacyArticle) {
        const raw = await deps.readLegacyArticle(storyId);
        if (!raw) return undefined;
        const legacy = cachedArticleSchema.parse(JSON.parse(raw));
        if (!isCacheGenerationCurrent(storyId, generation)) {
          return memoryCache.get(storyId) ?? legacy;
        }

        let migrated = false;
        try {
          migrated = await enqueueArticleWrite(storyId, async () => {
            if (!isCacheGenerationCurrent(storyId, generation)) return false;
            await deps.writeCachedArticle(toCachedRecord(storyId, legacy));
            return isCacheGenerationCurrent(storyId, generation);
          });
        } catch {
          // Keep legacy cache entry intact if durable migration write fails.
        }

        if (migrated && isCacheGenerationCurrent(storyId, generation)) {
          rememberInMemory(storyId, legacy);
          await deps.removeLegacyArticle?.(storyId).catch(() => undefined);
        }
        return isCacheGenerationCurrent(storyId, generation)
          ? (memoryCache.get(storyId) ?? legacy)
          : (memoryCache.get(storyId) ?? legacy);
      }
      return undefined;
    } catch {
      return undefined;
    }
  }

  async function getCachedArticle(storyId: string): Promise<FullArticle | undefined> {
    const generation = currentCacheGeneration(storyId);
    return getCachedArticleForGeneration(storyId, generation);
  }

  async function fetchFullArticle(
    story: Story,
    forceRefreshOrOptions:
      | boolean
      | { forceRefresh?: boolean; signal?: AbortSignal; requirePersist?: boolean } = false,
  ): Promise<FullArticle> {
    const forceRefresh =
      typeof forceRefreshOrOptions === 'boolean'
        ? forceRefreshOrOptions
        : Boolean(forceRefreshOrOptions.forceRefresh);
    const signal =
      typeof forceRefreshOrOptions === 'object' ? forceRefreshOrOptions.signal : undefined;
    const requirePersist =
      typeof forceRefreshOrOptions === 'object'
        ? Boolean(forceRefreshOrOptions.requirePersist)
        : false;

    if (signal?.aborted) {
      throw makeArticleAbortError();
    }

    // A force refresh owns a newer cache generation immediately, not only after its
    // network request starts. This invalidates any older delayed DB/legacy hydration.
    const requestCacheGeneration = forceRefresh
      ? invalidateCacheHydration(story.id)
      : currentCacheGeneration(story.id);

    if (!forceRefresh) {
      const cached = await getCachedArticleForGeneration(story.id, requestCacheGeneration);
      if (signal?.aborted) {
        throw makeArticleAbortError();
      }
      if (cached && cached.paragraphs.length > 0) return cached;
    }

    return requestPool.acquire(
      story.id,
      async (upstreamSignal) => {
        const token = allocateStoryToken(story.id);
        const safeUrl = httpUrl(story.url);
        if (!safeUrl || !isPublicHttpUrl(safeUrl)) {
          throw new Error('This story does not have a valid public web address.');
        }

        const html = await deps.fetchArticleHtml(safeUrl, upstreamSignal);
        if (upstreamSignal.aborted) {
          throw makeArticleAbortError();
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

        // Guard against any stale request (including ABA-reordered completions) overwriting
        // memory cache or persistent cache.
        if (
          latestStoryToken.get(story.id) === token &&
          isCacheGenerationCurrent(story.id, requestCacheGeneration)
        ) {
          const writePromise = enqueueArticleWrite(story.id, async () => {
            if (
              latestStoryToken.get(story.id) !== token ||
              !isCacheGenerationCurrent(story.id, requestCacheGeneration)
            ) {
              return false;
            }
            await deps.writeCachedArticle(toCachedRecord(story.id, article));
            return true;
          });
          if (requirePersist) {
            const persisted = await writePromise;
            if (persisted && isCacheGenerationCurrent(story.id, requestCacheGeneration)) {
              rememberInMemory(story.id, article);
            }
          } else {
            if (isCacheGenerationCurrent(story.id, requestCacheGeneration)) {
              rememberInMemory(story.id, article);
            }
            await writePromise.catch(() => false);
          }
        }

        return article;
      },
      signal,
      forceRefresh,
    );
  }

  function clearMemoryCache() {
    cacheEpoch += 1;
    memoryCache.clear();
  }

  return {
    getCachedArticle,
    fetchFullArticle,
    clearMemoryCache,
    getActiveConsumerCount: (storyId: string) => requestPool.getActiveConsumerCount(storyId),
    getMemoryCachedArticle: (storyId: string) => memoryCache.get(storyId),
  };
}
