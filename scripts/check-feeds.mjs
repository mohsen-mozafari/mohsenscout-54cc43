#!/usr/bin/env node
/**
 * CI Feed Health Check for MOHSEN SCOUT.
 * Reads the real source manifest from lib/scout/sources.ts so CI validates every configured
 * Space & YouTube active feed + fallback chain, while reporting reference-only sources separately.
 */

import { sources } from '../lib/scout/sources.ts';

const READER_UA = 'MOHSEN-SCOUT/1.0 (+https://github.com; RSS/Atom Reader)';
const BROWSER_UA =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

function looksLikeNonEmptyFeed(text) {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed);
      return Array.isArray(parsed) ? parsed.length > 0 : Boolean(parsed?.items?.length);
    } catch {
      return false;
    }
  }
  return (
    /<(?:rss|rss:rss|feed|atom:feed|rdf:RDF)\b/i.test(trimmed) &&
    /<(?:item|entry|atom:entry|rss:item)\b/i.test(trimmed)
  );
}

const MAX_FEED_HEALTH_BYTES = 5 * 1024 * 1024;

async function readBoundedText(res, maxBytes) {
  if (res.body && typeof res.body.getReader === 'function') {
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let total = 0;
    let out = '';
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new Error(`Feed response exceeded ${maxBytes} bytes`);
        }
        out += decoder.decode(value, { stream: true });
      }
      out += decoder.decode();
      return out;
    } finally {
      reader.releaseLock();
    }
  }
  const text = await res.text();
  if (Buffer.byteLength(text, 'utf8') > maxBytes) {
    throw new Error(`Feed response exceeded ${maxBytes} bytes`);
  }
  return text;
}

const GOOGLE_OR_YOUTUBE_HOSTS = ['youtube.com', 'blog.youtube', 'blog.google', 'news.google.com'];

function isGoogleOrYouTubeUrl(url) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    return GOOGLE_OR_YOUTUBE_HOSTS.some((domain) => host === domain || host.endsWith(`.${domain}`));
  } catch {
    return false;
  }
}

function isTransientStatus(status) {
  return (
    typeof status === 'string' ||
    status === 408 ||
    status === 429 ||
    (typeof status === 'number' && status >= 500)
  );
}

async function checkUrlOnce(url, profile = 'reader') {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  const started = Date.now();
  try {
    const headers = {
      'User-Agent': profile === 'browser' ? BROWSER_UA : READER_UA,
      'Accept-Language': 'en-US,en;q=0.9',
      Accept:
        profile === 'browser'
          ? 'text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,*/*;q=0.7'
          : 'application/rss+xml, application/atom+xml, application/xml, application/json, */*',
    };
    if (isGoogleOrYouTubeUrl(url)) {
      headers.Cookie = 'SOCS=CAI';
    }
    const res = await fetch(url, {
      signal: controller.signal,
      headers,
    });
    const text = await readBoundedText(res, MAX_FEED_HEALTH_BYTES);
    const ok = res.ok && looksLikeNonEmptyFeed(text);
    return {
      ok,
      status: res.ok && !ok ? `${res.status} (empty/non-feed)` : res.status,
      ms: Date.now() - started,
    };
  } catch (err) {
    return {
      ok: false,
      status: err instanceof Error ? err.message : 'Network error',
      ms: Date.now() - started,
    };
  } finally {
    clearTimeout(timer);
  }
}

const urlCheckCache = new Map();

function checkUrl(url) {
  const cached = urlCheckCache.get(url);
  if (cached) return cached;
  const promise = (async () => {
    let profile = 'reader';
    let result = await checkUrlOnce(url, profile);
    if (result.ok) return result;
    if (
      result.status === 403 ||
      result.status === 406 ||
      (typeof result.status === 'string' && result.status.includes('empty/non-feed'))
    ) {
      profile = 'browser';
      result = await checkUrlOnce(url, profile);
      if (result.ok) return result;
    }
    if (!isTransientStatus(result.status)) return result;
    await new Promise((resolve) => setTimeout(resolve, 1500));
    return checkUrlOnce(url, profile);
  })();
  urlCheckCache.set(url, promise);
  return promise;
}

async function checkSource(desk, source) {
  if (!source.feed) {
    console.log(`[REF]  [${desk}] ${source.name} -> reference-only (${source.site})`);
    return { kind: 'reference', desk, name: source.name, official: source.official };
  }

  const urls = [source.feed, ...(source.fallbackFeeds ?? [])];
  const attempts = [];
  let passedUrl = null;
  let passedMs = 0;
  let lastStatus = 'no response';

  for (const url of urls) {
    const result = await checkUrl(url);
    lastStatus = String(result.status);
    attempts.push({ url, ok: result.ok, status: lastStatus, ms: result.ms });
    if (result.ok) {
      passedUrl = url;
      passedMs = result.ms;
      break;
    }
  }

  if (passedUrl) {
    const usedFallback = passedUrl !== source.feed;
    const failedPrefix = attempts
      .filter((a) => !a.ok)
      .map((a) => `${a.url} (${a.status})`)
      .join(', ');
    console.log(
      usedFallback
        ? `[OK]   [${desk}] ${source.name} (${passedMs}ms) -> ${passedUrl} [fallback after: ${failedPrefix}]`
        : `[OK]   [${desk}] ${source.name} (${passedMs}ms) -> ${passedUrl}`,
    );
    return {
      kind: 'ok',
      desk,
      name: source.name,
      official: source.official,
      usedFallback,
      attempts,
    };
  }

  const attemptSummary = attempts.map((a) => `${a.url} => ${a.status}`).join(' | ');
  console.error(
    `[FAIL] [${desk}] ${source.name} (last status: ${lastStatus}) | attempts: ${attemptSummary}`,
  );
  return {
    kind: 'fail',
    desk,
    name: source.name,
    official: source.official,
    status: lastStatus,
    attempts,
  };
}

async function main() {
  const allEntries = [
    ...sources.space.map((s) => ({ desk: 'space', source: s })),
    ...sources.youtube.map((s) => ({ desk: 'youtube', source: s })),
  ];

  // Run with bounded concurrency of 6 so CI completes quickly without rate-limiting hosts.
  const results = [];
  let cursor = 0;
  const worker = async () => {
    while (cursor < allEntries.length) {
      const entry = allEntries[cursor++];
      results.push(await checkSource(entry.desk, entry.source));
    }
  };
  await Promise.all(Array.from({ length: 6 }, worker));

  const ok = results.filter((r) => r.kind === 'ok');
  const refs = results.filter((r) => r.kind === 'reference');
  const failed = results.filter((r) => r.kind === 'fail');
  const failedOfficial = failed.filter((r) => r.official);

  console.log(
    `\nFeed health summary: ${ok.length} healthy, ${refs.length} reference-only, ${failed.length} failed (${failedOfficial.length} official).`,
  );

  if (failed.length > 0) {
    console.warn(
      `::warning::${failed.length} active feed(s) failed health check: ${failed.map((f) => f.name).join(', ')}`,
    );
  }

  // Fail if any official source failed or if more than 25% of active feeds failed.
  const activeCount = ok.length + failed.length;
  if (failedOfficial.length > 0 || (activeCount > 0 && failed.length / activeCount > 0.25)) {
    process.exit(1);
  }
}

await main();
