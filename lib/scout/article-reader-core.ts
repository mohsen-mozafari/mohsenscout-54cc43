import { z } from 'zod';
import { httpUrl, isPublicHttpUrl, type Story } from './feed';
import { readBoundedTextResponse } from './recovery-html';
import { extractArticleFromHtml } from './research-utils';
import { SharedRequestPool } from './shared-request-pool';

export const MAX_ARTICLE_HTML_BYTES = 2 * 1024 * 1024; // 2 MB cap
const MEMORY_CACHE_LIMIT = 30;
const MEMORY_CACHE_MAX_BYTES = 6 * 1024 * 1024; // 6 MiB total RAM budget for extracted articles
const MEMORY_CACHE_MAX_ENTRY_BYTES = 1.5 * 1024 * 1024; // 1.5 MiB single-article RAM cap
const LATEST_TOKEN_LIMIT = 500;

function estimateArticleBytes(article: FullArticle): number {
  let chars = article.title.length + article.url.length;
  for (const p of article.paragraphs) {
    chars += p.length;
  }
  return chars * 2 + 128;
}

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
  const memoryCacheEntryBytes = new Map<string, number>();
  let memoryCacheBytes = 0;
  const persistedArticles = new WeakSet<FullArticle>();
  const requestPool = new SharedRequestPool<FullArticle>();
  const latestStoryToken = new Map<string, number>();
  const storyWriteEpoch = new Map<string, number>();
  let nextRequestToken = 0;
  let clearEpoch = 0;

  function bumpStoryWriteEpoch(storyId: string): number {
    const next = (storyWriteEpoch.get(storyId) ?? 0) + 1;
    storyWriteEpoch.delete(storyId);
    storyWriteEpoch.set(storyId, next);
    if (storyWriteEpoch.size > LATEST_TOKEN_LIMIT) {
      const oldest = storyWriteEpoch.keys().next().value;
      if (oldest && oldest !== storyId) storyWriteEpoch.delete(oldest);
    }
    return next;
  }

  function allocateStoryToken(storyId: string): number {
    nextRequestToken += 1;
    // Refresh insertion order for bounded LRU eviction of idle keys.
    latestStoryToken.delete(storyId);
    latestStoryToken.set(storyId, nextRequestToken);
    if (latestStoryToken.size > LATEST_TOKEN_LIMIT) {
      for (const candidateKey of latestStoryToken.keys()) {
        if (latestStoryToken.size <= LATEST_TOKEN_LIMIT) break;
        if (candidateKey !== storyId && requestPool.getActiveConsumerCount(candidateKey) === 0) {
          latestStoryToken.delete(candidateKey);
        }
      }
    }
    return nextRequestToken;
  }

  function deleteFromMemory(storyId: string) {
    const prevBytes = memoryCacheEntryBytes.get(storyId);
    if (prevBytes !== undefined) {
      memoryCacheBytes = Math.max(0, memoryCacheBytes - prevBytes);
      memoryCacheEntryBytes.delete(storyId);
    }
    memoryCache.delete(storyId);
  }

  function rememberInMemory(storyId: string, article: FullArticle) {
    deleteFromMemory(storyId);
    const entryBytes = estimateArticleBytes(article);
    if (entryBytes > MEMORY_CACHE_MAX_ENTRY_BYTES) {
      return;
    }
    memoryCache.set(storyId, article);
    memoryCacheEntryBytes.set(storyId, entryBytes);
    memoryCacheBytes += entryBytes;
    while (memoryCache.size > MEMORY_CACHE_LIMIT || memoryCacheBytes > MEMORY_CACHE_MAX_BYTES) {
      const oldest = memoryCache.keys().next().value;
      if (!oldest) break;
      deleteFromMemory(oldest);
    }
  }

  async function getCachedArticle(storyId: string): Promise<FullArticle | undefined> {
    const mem = memoryCache.get(storyId);
    if (mem) {
      rememberInMemory(storyId, mem);
      return mem;
    }

    const readClearEpoch = clearEpoch;
    const readStoryEpoch = storyWriteEpoch.get(storyId) ?? 0;

    try {
      const row = await deps.readCachedArticle(storyId);
      if (
        clearEpoch !== readClearEpoch ||
        (storyWriteEpoch.get(storyId) ?? 0) !== readStoryEpoch
      ) {
        return memoryCache.get(storyId);
      }
      if (row) {
        const parsedParagraphs = z.array(z.string()).parse(JSON.parse(row.paragraphsJson));
        const article: FullArticle = {
          title: row.title,
          paragraphs: parsedParagraphs,
          fetchedAt: row.fetchedAt,
          url: row.url,
        };
        persistedArticles.add(article);
        rememberInMemory(storyId, article);
        return article;
      }

      if (deps.readLegacyArticle) {
        const raw = await deps.readLegacyArticle(storyId);
        if (
          clearEpoch !== readClearEpoch ||
          (storyWriteEpoch.get(storyId) ?? 0) !== readStoryEpoch
        ) {
          return memoryCache.get(storyId);
        }
        if (!raw) return undefined;
        const legacy = cachedArticleSchema.parse(JSON.parse(raw));
        rememberInMemory(storyId, legacy);
        let migrated = false;
        try {
          await deps.writeCachedArticle({
            storyId,
            title: legacy.title,
            url: legacy.url,
            paragraphsJson: JSON.stringify(legacy.paragraphs),
            fetchedAt: legacy.fetchedAt,
          });
          migrated = true;
          persistedArticles.add(legacy);
        } catch {
          // Keep legacy cache entry intact if durable migration write fails.
        }
        if (migrated) {
          await deps.removeLegacyArticle?.(storyId).catch(() => undefined);
        }
        return legacy;
      }
      return undefined;
    } catch {
      return undefined;
    }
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

    if (!forceRefresh) {
      const cached = await getCachedArticle(story.id);
      if (signal?.aborted) {
        throw makeArticleAbortError();
      }
      if (cached && cached.paragraphs.length > 0) {
        if (requirePersist && !persistedArticles.has(cached)) {
          const persistClearEpoch = clearEpoch;
          const persistStoryEpoch = storyWriteEpoch.get(story.id) ?? 0;
          await deps.writeCachedArticle({
            storyId: story.id,
            title: cached.title,
            url: cached.url,
            paragraphsJson: JSON.stringify(cached.paragraphs),
            fetchedAt: cached.fetchedAt,
          });
          persistedArticles.add(cached);
          if (
            clearEpoch === persistClearEpoch &&
            (storyWriteEpoch.get(story.id) ?? 0) === persistStoryEpoch
          ) {
            rememberInMemory(story.id, cached);
          }
        }
        return cached;
      }
    }

    const fetchClearEpoch = clearEpoch;
    const article = await requestPool.acquire(
      story.id,
      async (upstreamSignal) => {
        const runClearEpoch = clearEpoch;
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
        if (!extracted.paragraphs.length) {
          throw new Error(
            'Could not extract readable text from this page. Open the publisher link instead.',
          );
        }

        const extractedArticle: FullArticle = {
          title: story.title || extracted.title || 'Article',
          paragraphs: extracted.paragraphs,
          fetchedAt: Date.now(),
          url: safeUrl,
        };

        // Guard against any stale request (including ABA-reordered completions or an intervening
        // cache clear) overwriting memory cache or persistent cache.
        if (latestStoryToken.get(story.id) === token && clearEpoch === runClearEpoch) {
          bumpStoryWriteEpoch(story.id);
          const writePromise = deps.writeCachedArticle({
            storyId: story.id,
            title: extractedArticle.title,
            url: extractedArticle.url,
            paragraphsJson: JSON.stringify(extractedArticle.paragraphs),
            fetchedAt: extractedArticle.fetchedAt,
          });
          if (requirePersist) {
            await writePromise;
            persistedArticles.add(extractedArticle);
            if (clearEpoch === runClearEpoch) {
              rememberInMemory(story.id, extractedArticle);
            }
          } else {
            rememberInMemory(story.id, extractedArticle);
            await writePromise
              .then(() => {
                persistedArticles.add(extractedArticle);
              })
              .catch(() => undefined);
          }
        }

        return extractedArticle;
      },
      signal,
      forceRefresh,
    );

    // If a requirePersist caller joined an in-flight non-persisting request whose write failed,
    // guarantee durable persistence before resolving (unless the user cleared the cache meanwhile).
    if (requirePersist && !persistedArticles.has(article) && clearEpoch === fetchClearEpoch) {
      if (signal?.aborted) throw makeArticleAbortError();
      await deps.writeCachedArticle({
        storyId: story.id,
        title: article.title,
        url: article.url,
        paragraphsJson: JSON.stringify(article.paragraphs),
        fetchedAt: article.fetchedAt,
      });
      persistedArticles.add(article);
      if (clearEpoch === fetchClearEpoch) {
        rememberInMemory(story.id, article);
      }
    }

    return article;
  }

  function clearMemoryCache() {
    clearEpoch += 1;
    memoryCache.clear();
    memoryCacheEntryBytes.clear();
    memoryCacheBytes = 0;
  }

  return {
    getCachedArticle,
    fetchFullArticle,
    clearMemoryCache,
    getActiveConsumerCount: (storyId: string) => requestPool.getActiveConsumerCount(storyId),
    getMemoryCachedArticle: (storyId: string) => memoryCache.get(storyId),
  };
}
