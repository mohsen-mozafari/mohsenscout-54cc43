import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  createArticleReader,
  isAcceptableArticleContentType,
  makeArticleAbortError,
  MAX_ARTICLE_HTML_BYTES,
  readBoundedResponseText,
  type FullArticle,
} from './article-reader-core';
import { readCachedArticle, writeCachedArticle } from './db';
import { isPublicHttpUrl } from './feed';
import { HttpError, request, TimeoutError } from './network';
import { networkPool } from './scheduler';

export {
  isAcceptableArticleContentType,
  MAX_ARTICLE_HTML_BYTES,
  readBoundedResponseText,
  type FullArticle,
};

const LEGACY_CACHE_PREFIX = 'scout:article:v1:';

const defaultReader = createArticleReader({
  readCachedArticle,
  writeCachedArticle,
  readLegacyArticle: (storyId) => AsyncStorage.getItem(`${LEGACY_CACHE_PREFIX}${storyId}`),
  removeLegacyArticle: (storyId) => AsyncStorage.removeItem(`${LEGACY_CACHE_PREFIX}${storyId}`),
  fetchArticleHtml: async (safeUrl, upstreamSignal) => {
    try {
      const headers: Record<string, string> = {
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
      };
      if (typeof document === 'undefined') {
        headers['User-Agent'] =
          'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
      }
      return await networkPool.enqueue(
        (pooledSignal) =>
          request(
            safeUrl,
            async (res, requestSignal) => {
              if (res.url && !isPublicHttpUrl(res.url)) {
                throw new Error('Article redirected to a non-public address.');
              }
              if (!res.ok) throw new HttpError(res.status);
              return readBoundedResponseText(res, MAX_ARTICLE_HTML_BYTES, requestSignal);
            },
            { headers, signal: pooledSignal },
            14000,
          ),
        { priority: 'high', signal: upstreamSignal },
      );
    } catch (error) {
      if (upstreamSignal.aborted) {
        throw makeArticleAbortError();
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
        (error.message.includes('content type') ||
          error.message.includes('size limit') ||
          error.message.includes('too large') ||
          error.message.includes('non-public address'))
      ) {
        throw error;
      }
      throw new Error(
        'Could not load the full article directly. Open the publisher link in your browser instead.',
        { cause: error },
      );
    }
  },
});

export const getCachedArticle = defaultReader.getCachedArticle;
export const fetchFullArticle = defaultReader.fetchFullArticle;
export const clearMemoryArticleCache = defaultReader.clearMemoryCache;
