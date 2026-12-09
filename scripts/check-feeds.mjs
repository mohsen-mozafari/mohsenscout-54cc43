#!/usr/bin/env node
/**
 * CI Feed Health Check for MOHSEN SCOUT.
 * Verifies that critical official Space & YouTube feeds respond with valid RSS/Atom/JSON
 * across their configured primary + fallback URL chains.
 */

const CRITICAL_FEEDS = [
  {
    name: 'NASA',
    urls: [
      'https://www.nasa.gov/news-release/feed/',
      'https://www.nasa.gov/rss/dyn/breaking_news.rss',
      'https://www.nasa.gov/wp-json/wp/v2/news-release?per_page=5&_embed=wp:featuredmedia',
      'https://news.google.com/rss/search?q=site:nasa.gov/news-release&hl=en-US&gl=US&ceid=US:en',
    ],
  },
  {
    name: 'NASA — All News',
    urls: [
      'https://www.nasa.gov/feed/',
      'https://www.nasa.gov/wp-json/wp/v2/posts?per_page=5&_embed=wp:featuredmedia',
      'https://news.google.com/rss/search?q=site:nasa.gov&hl=en-US&gl=US&ceid=US:en',
    ],
  },
  {
    name: 'NASA Image of the Day',
    urls: [
      'https://www.nasa.gov/feeds/iotd-feed/',
      'https://www.nasa.gov/rss/dyn/lg_image_of_the_day.rss',
      'https://news.google.com/rss/search?q=site:nasa.gov/image-of-the-day&hl=en-US&gl=US&ceid=US:en',
    ],
  },
  {
    name: 'NASA JPL',
    urls: [
      'https://www.jpl.nasa.gov/feeds/news/',
      'https://www.jpl.nasa.gov/feeds/news',
      'https://news.google.com/rss/search?q=site:jpl.nasa.gov&hl=en-US&gl=US&ceid=US:en',
    ],
  },
  {
    name: 'ESA',
    urls: ['https://www.esa.int/rssfeed/Our_Activities', 'https://www.esa.int/rssfeed/TopNews'],
  },
  {
    name: 'Space.com',
    urls: ['https://www.space.com/feeds/all', 'https://www.space.com/feeds.xml'],
  },
  {
    name: 'YouTube Official Blog',
    urls: [
      'https://blog.google/products-and-platforms/products/youtube/rss/',
      'https://blog.youtube/rss/',
    ],
  },
  {
    name: 'YouTube Creators',
    urls: [
      'https://www.youtube.com/feeds/videos.xml?playlist_id=UUkRfArvrzheW2E7b6SVT7vQ',
      'https://www.youtube.com/feeds/videos.xml?channel_id=UCkRfArvrzheW2E7b6SVT7vQ',
    ],
  },
];

const READER_UA = 'MOHSEN-SCOUT/1.0 (+https://github.com; RSS/Atom Reader)';

function looksLikeFeed(text) {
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
  return /<(?:rss|feed|rdf:RDF|item|entry)\b/i.test(trimmed);
}

async function checkUrl(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  const started = Date.now();
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': READER_UA,
        Accept: 'application/rss+xml, application/atom+xml, application/xml, application/json, */*',
        Cookie: 'SOCS=CAI',
      },
    });
    const text = await res.text();
    return {
      ok: res.ok && looksLikeFeed(text),
      status: res.status,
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

async function main() {
  let failures = 0;
  for (const feed of CRITICAL_FEEDS) {
    let passedUrl = null;
    let passedMs = 0;
    let lastStatus = 'no response';

    for (const url of feed.urls) {
      const result = await checkUrl(url);
      lastStatus = String(result.status);
      if (result.ok) {
        passedUrl = url;
        passedMs = result.ms;
        break;
      }
    }

    if (passedUrl) {
      console.log(`PASS  ${feed.name.padEnd(24)} ${String(passedMs).padStart(5)}ms  ${passedUrl}`);
    } else {
      failures += 1;
      console.error(`FAIL  ${feed.name.padEnd(24)} last=${lastStatus}`);
    }
  }

  if (failures > 0) {
    console.error(`\n${failures} critical feed(s) failed all fallbacks.`);
    process.exit(1);
  }
  console.log(`\nAll ${CRITICAL_FEEDS.length} critical feeds verified.`);
}

void main();
