import type { Story } from './feed';
import type { Source } from './sources';

export type OffThreadStoriesResult = {
  stories: Story[];
  engine: 'android-native' | 'web-worker';
  format: 'xml' | 'xml-loose' | 'json';
  nativeParseMs?: number;
};

function makeAbortError(): Error {
  const err = new Error('Aborted');
  err.name = 'AbortError';
  return err;
}

/**
 * Pure Web / Node-safe off-thread feed parser.
 * - On Web browsers: runs XML & JSON Feed parsing, sanitization, HTML stripping,
 *   image scoring, and Story mapping in a real Web Worker with request-level cancellation.
 * - In Node (tests / SSR): returns null so parseFeedAsync uses the deterministic JS parser.
 * - On Android/iOS native: Metro resolves `feed-worker.native.ts` which calls the Kotlin
 *   ScoutFeedParserModule background thread pool.
 */
const WORKER_SOURCE = `
const cancelledIds = new Set();
const YT_REL_RE = /\\byoutube\\b|\\byoutubers?\\b|creator economy/i;
const JUNK_IMG_RE = /(?:s\\.w\\.org\\/images\\/core\\/emoji|feeds\\.feedburner\\.com\\/~|doubleclick\\.net|gravatar\\.com\\/avatar|\\/(?:1x1|pixel|spacer|blank|transparent)\\.(?:gif|png)|\\.svg(?:[?#]|$))/i;

const NAMED_ENTITIES = {
  nbsp: ' ',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  rsquo: '\u2019',
  lsquo: '\u2018',
  ldquo: '\u201c',
  rdquo: '\u201d',
  mdash: '\u2014',
  ndash: '\u2013',
  hellip: '\u2026',
  bull: '\u2022',
  middot: '\u00b7',
  copy: '\u00a9',
  reg: '\u00ae',
  trade: '\u2122',
  times: '\u00d7',
  minus: '\u2212',
  deg: '\u00b0',
  laquo: '\u00ab',
  raquo: '\u00bb',
  sbquo: '\u201a',
  bdquo: '\u201e',
  euro: '\u20ac',
  pound: '\u00a3',
  yen: '\u00a5',
  cent: '\u00a2',
  plusmn: '\u00b1',
  frac12: '\u00bd',
  frac14: '\u00bc',
  frac34: '\u00be',
  eacute: '\u00e9',
  egrave: '\u00e8',
  aacute: '\u00e1',
  agrave: '\u00e0',
  oacute: '\u00f3',
  uacute: '\u00fa',
  ntilde: '\u00f1',
  ccedil: '\u00e7',
  uuml: '\u00fc',
  ouml: '\u00f6',
  auml: '\u00e4',
  euml: '\u00eb',
  iuml: '\u00ef',
  iacute: '\u00ed',
  igrave: '\u00ec',
  icirc: '\u00ee',
  ecirc: '\u00ea',
  acirc: '\u00e2',
  ocirc: '\u00f4',
  ucirc: '\u00fb',
  ugrave: '\u00f9',
  ograve: '\u00f2',
  atilde: '\u00e3',
  otilde: '\u00f5',
  aring: '\u00e5',
  aelig: '\u00e6',
  oslash: '\u00f8',
  szlig: '\u00df',
  yuml: '\u00ff',
  yacute: '\u00fd',
  sect: '\u00a7',
  para: '\u00b6',
  divide: '\u00f7',
  ensp: ' ',
  emsp: ' ',
  thinsp: ' ',
};

const RSS_NAV_NOISE_RE = /^(?:APOD\\s+Science\\s+APOD[\\s\\S]*?Archive\\s+Submissions[\\s\\S]*?astronomy\\s+picture\\s+of\\s+the\\s+day\\s*|APOD:\\s*\\d{4}[\\s\\S]*?Today['’]s\\s+APOD\\s+Archive\\s+Submissions[\\s\\S]*?astronomy\\s+picture\\s+of\\s+the\\s+day\\s*|(?:Curiosity|Perseverance)\\s+Navigation[\\s\\S]*?\\b\\d+\\s+min\\s+read\\s*|\\d+\\s+min\\s+read\\s*)/i;

function cleanRssNoise(raw) {
  let text = String(raw || '')
    .replace(/\\r\\n?/g, '\\n')
    .replace(/[ \\t\\f\\v]+/g, ' ')
    .replace(/ *\\n */g, '\\n')
    .replace(/\\n{3,}/g, '\\n\\n')
    .trim();
  if (!text) return '';
  text = text.replace(RSS_NAV_NOISE_RE, '').trim();
  text = text.replace(/\\bToday['’]s APOD Archive Submissions Search APOD Calendar RSS Education About Discuss APOD\\b/gi, '');
  text = text.replace(/\\bDiscover the cosmos! Each day a different image or photograph of our fascinating universe is featured, along with a brief explanation written by a professional astronomer\\.\\s*/gi, '');
  text = text.replace(/\\b\\[…\\]|\\[\\.\\.\\.\\]/g, '…');
  return text
    .replace(/[ \\t\\f\\v]+/g, ' ')
    .replace(/ *\\n */g, '\\n')
    .replace(/\\n{3,}/g, '\\n\\n')
    .trim();
}

function decodeBasicEntities(s) {
  if (!s || s.indexOf('&') === -1) return s || '';
  return s
    .replace(/&amp;/gi, '&')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => {
      const cp = parseInt(h, 16);
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : _;
    })
    .replace(/&#(\\d+);/g, (_, d) => {
      const cp = parseInt(d, 10);
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : _;
    })
    .replace(/&([a-zA-Z0-9]+);/g, (match, name) => {
      const key = name.toLowerCase();
      return Object.prototype.hasOwnProperty.call(NAMED_ENTITIES, key) ? NAMED_ENTITIES[key] : match;
    });
}

function unwrapCdata(text) {
  if (!text) return '';
  return text.replace(/<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>/g, '$1').trim();
}

function plainText(html) {
  if (!html) return '';
  return decodeBasicEntities(
    html
      .replace(/<(script|style)\\b[^>]*>[\\s\\S]*?<\\/\\1\\s*>/gi, '')
      .replace(/<!--[\\s\\S]*?-->/g, '')
      .replace(/<\\/(p|li|div|blockquote|h[1-6]|section|article|tr)\\s*>|<br\\b[^>]*>/gi, '\\n\\n')
      .replace(/<[^>]+>/g, '')
  )
    .replace(/\\r/g, '')
    .replace(/[^\\S\\n]+/g, ' ')
    .replace(/ *\\n */g, '\\n')
    .replace(/\\n{3,}/g, '\\n\\n')
    .trim();
}

function isPrivateOrLocalHostname(hostname) {
  const host = String(hostname || '').replace(/^\\[|\\]$/g, '').replace(/\\.+$/, '').toLowerCase();
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  const ipv4Match = host.match(/^(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})$/);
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
    if (
      host === '::' ||
      host === '::1' ||
      /^fe[89a-f][0-9a-f]:/.test(host) ||
      /^ff[0-9a-f]{2}:/.test(host) ||
      /^f[cd][0-9a-f]{0,2}:/.test(host)
    ) {
      return true;
    }
    if (host.startsWith('::ffff:')) {
      const mapped = host.slice(7);
      if (/^\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}$/.test(mapped)) {
        return isPrivateOrLocalHostname(mapped);
      }
      const hexPair = mapped.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
      if (hexPair) {
        const hi = parseInt(hexPair[1], 16);
        const lo = parseInt(hexPair[2], 16);
        const dotted = ((hi >> 8) & 0xff) + '.' + (hi & 0xff) + '.' + ((lo >> 8) & 0xff) + '.' + (lo & 0xff);
        return isPrivateOrLocalHostname(dotted);
      }
      return true;
    }
  }
  return false;
}

function isPublicHttpUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return !isPrivateOrLocalHostname(parsed.hostname);
  } catch {
    return false;
  }
}

function httpUrl(value, base, clean) {
  if (!value || !String(value).trim()) return undefined;
  try {
    const u = new URL(String(value).trim(), base);
    if ((u.protocol !== 'http:' && u.protocol !== 'https:') || !u.hostname || u.username || u.password) {
      return undefined;
    }
    if (clean) {
      u.hash = '';
      for (const key of Array.from(u.searchParams.keys())) {
        if (/^utm_|^(fbclid|gclid|mc_cid|mc_eid|ref_src|ref_url|yclid|igshid)$/i.test(key)) u.searchParams.delete(key);
      }
    }
    return u.href;
  } catch {
    return undefined;
  }
}

const TZ_OFFSETS = {
  UTC: '+0000',
  GMT: '+0000',
  UT: '+0000',
  EST: '-0500',
  EDT: '-0400',
  CST: '-0600',
  CDT: '-0500',
  MST: '-0700',
  MDT: '-0600',
  PST: '-0800',
  PDT: '-0700',
  CET: '+0100',
  CEST: '+0200',
  BST: '+0100',
  IST: '+0530',
  JST: '+0900',
  AEST: '+1000',
  AEDT: '+1100',
};

function isValidCalendarDate(yStr, mStr, dStr) {
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const check = new Date(Date.UTC(y, m - 1, d));
  return check.getUTCFullYear() === y && check.getUTCMonth() + 1 === m && check.getUTCDate() === d;
}

function parseDateMs(raw) {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    return raw < 10000000000 ? raw * 1000 : raw;
  }
  const cleaned = String(raw || '').trim().replace(/\\s+/g, ' ');
  if (!cleaned) return null;
  if (/^\\d{10,13}$/.test(cleaned)) {
    const n = Number(cleaned);
    return cleaned.length <= 10 ? n * 1000 : n;
  }
  const dateOnly = cleaned.match(/^(\\d{4})[-/](\\d{2})[-/](\\d{2})$/);
  if (dateOnly) {
    if (!isValidCalendarDate(dateOnly[1], dateOnly[2], dateOnly[3])) return null;
    const parsed = Date.parse(dateOnly[1] + '-' + dateOnly[2] + '-' + dateOnly[3] + 'T00:00:00Z');
    if (Number.isFinite(parsed)) return parsed;
  }
  const isoSpace = cleaned.match(/^(\\d{4})[-/](\\d{2})[-/](\\d{2})[ T](\\d{2}:\\d{2}(?::\\d{2}(?:\\.\\d+)?)?)(?:\\s*(Z|[+-]\\d{2}:?\\d{2}|[A-Z]{2,4}))?$/i);
  if (isoSpace) {
    const y = isoSpace[1];
    const m = isoSpace[2];
    const d = isoSpace[3];
    const timePart = isoSpace[4];
    const tz = isoSpace[5];
    if (!isValidCalendarDate(y, m, d)) return null;
    const rawTz = tz ? tz.toUpperCase() : 'Z';
    const normalizedTz = TZ_OFFSETS[rawTz] || rawTz;
    const parsed = Date.parse(y + '-' + m + '-' + d + 'T' + timePart + normalizedTz);
    if (Number.isFinite(parsed)) return parsed;
  }
  const tzNormalized = cleaned.replace(/\\b([A-Z]{2,4})$/, (match) => TZ_OFFSETS[match] || match);
  const direct = Date.parse(tzNormalized);
  if (Number.isFinite(direct)) return direct;
  const fallback = Date.parse(cleaned);
  return Number.isFinite(fallback) ? fallback : null;
}

function parseAttrs(attrStr) {
  const out = {};
  const re = /([^\\s=/'"<>]+)\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))/g;
  let m;
  while ((m = re.exec(attrStr))) {
    out[m[1].toLowerCase()] = m[2] !== undefined ? m[2] : (m[3] !== undefined ? m[3] : (m[4] || ''));
  }
  return out;
}

function addFromSrcset(srcset, add, fallbackW, fallbackH) {
  const re = /(?:^|[\\s,])([^\\s]+?)(?:\\s+([\\d.]+)([wx])(?=\\s|,|$)|(?=,\\s|\\s|$))/g;
  let m;
  while ((m = re.exec(srcset))) {
    const url = (m[1] || '').replace(/,+$/, '');
    if (!url) continue;
    const value = Number.parseFloat(m[2] || '0') || 0;
    const unit = (m[3] || '').toLowerCase();
    let w = 0;
    if (unit === 'w') w = Math.round(value);
    else if (unit === 'x') w = Math.round(value * 800);
    add(url, 530, w || fallbackW, fallbackH);
  }
}

function extractImagesFromHtml(html, base, add) {
  if (!html) return;
  const markup = html.replace(/<!--[\\s\\S]*?-->|<(script|style)\\b[^>]*>[\\s\\S]*?<\\/\\1\\s*>/gi, '');
  const re = /<(img|source)\\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
  let m;
  while ((m = re.exec(markup))) {
    const attrs = parseAttrs(m[2] || '');
    const w = Number(attrs.width) || 0;
    const h = Number(attrs.height) || 0;
    if ((w && w <= 2) || (h && h <= 2)) continue;
    if (attrs['data-srcset']) {
      addFromSrcset(attrs['data-srcset'], add, w, h);
    }
    if (attrs.srcset) {
      addFromSrcset(attrs.srcset, add, w, h);
    }
    if (m[1].toLowerCase() === 'img') {
      if (attrs['data-src']) add(attrs['data-src'], 510, w, h);
      if (attrs['data-lazy-src']) add(attrs['data-lazy-src'], 505, w, h);
      if (attrs.src) add(attrs.src, 460, w, h);
    }
  }
}

function buildTagRegex(name) {
  const esc = name.replace(/:/g, '\\\\:');
  return new RegExp(
    '<' + esc + '\\\\b(?:[^>"\\\\x27/]|"[^"]*"|\\\\x27[^\\\\x27]*\\\\x27|/(?!>))*>([\\\\s\\\\S]*?)<\\\\/' + esc + '\\\\s*>',
    'i',
  );
}

function firstTagText(block, names) {
  for (const name of names) {
    const m = block.match(buildTagRegex(name));
    if (m && m[1]) {
      const v = unwrapCdata(m[1]);
      if (v) return v;
    }
  }
  return '';
}

function firstValidDateMs(block, names) {
  for (const name of names) {
    const m = block.match(buildTagRegex(name));
    if (m && m[1]) {
      const v = unwrapCdata(m[1]);
      if (v) {
        const ms = parseDateMs(v);
        if (ms !== null) return ms;
      }
    }
  }
  return null;
}

function extractXmlCategories(block) {
  const terms = [];
  const catRe = /<(?:category|atom:category|dc:subject)\\b([^>]*)>([\\s\\S]*?)<\\/(?:category|atom:category|dc:subject)\\s*>|<(?:category|atom:category|dc:subject)\\b([^>]*)\\/>/gi;
  let m;
  while ((m = catRe.exec(block))) {
    const attrStr = m[1] || m[3] || '';
    if (attrStr) {
      const attrs = parseAttrs(attrStr);
      if (attrs.term) terms.push(decodeBasicEntities(attrs.term));
      if (attrs.label) terms.push(decodeBasicEntities(attrs.label));
    }
    if (m[2]) {
      const text = plainText(decodeBasicEntities(unwrapCdata(m[2])));
      if (text) terms.push(text);
    }
  }
  return terms.join(' ');
}

function extractJsonCategories(entry) {
  const parts = [];
  for (const field of [entry.tags, entry.categories, entry.category]) {
    if (!field) continue;
    const list = Array.isArray(field) ? field : [field];
    for (const item of list) {
      if (typeof item === 'string' && item) parts.push(item);
      else if (item && typeof item === 'object') {
        const val = item.name || item.term || item.label || '';
        if (val) parts.push(val);
      }
    }
  }
  return parts.join(' ');
}

async function parseJsonFeedInWorker(id, raw, source, maxEntries) {
  const parsed = JSON.parse(raw);
  let items = null;
  if (Array.isArray(parsed)) items = parsed;
  else if (parsed && typeof parsed === 'object') {
    const cand = parsed.items || parsed.entries || parsed.articles || parsed.results || parsed.posts || parsed.stories ||
      (parsed.feed && (parsed.feed.items || parsed.feed.entries)) ||
      (parsed.channel && parsed.channel.item) ||
      (parsed.data && (parsed.data.items || parsed.data.articles));
    if (Array.isArray(cand)) items = cand;
  }
  if (!items) return { ok: false, invalid: true, error: 'Not an RSS or Atom feed' };
  const stories = [];
  const limit = Math.min(items.length, maxEntries);
  for (let i = 0; i < limit; i++) {
    if (i > 0 && i % 25 === 0) await new Promise((r) => setTimeout(r, 0));
    if (cancelledIds.has(id)) return { ok: false, cancelled: true };
    const e = items[i];
    if (!e || typeof e !== 'object') continue;
    const explicitJsonUrl = e.url || e.external_url || e.link || e.canonical_url || '';
    const jsonIdCand = typeof e.id === 'string' && /^https?:\\/\\//i.test(e.id.trim()) ? e.id : '';
    const url =
      httpUrl(decodeBasicEntities(explicitJsonUrl), source.site, true) ||
      (jsonIdCand ? httpUrl(decodeBasicEntities(jsonIdCand), undefined, true) : '');
    const titleRaw = (e.title && typeof e.title === 'object' ? e.title.rendered : e.title) || e.headline || '';
    const rawTitle = plainText(decodeBasicEntities(String(titleRaw)));
    const title = rawTitle.length > 500 ? rawTitle.slice(0, 500) + '…' : rawTitle;
    if (!url || !title) continue;
    const sumRaw = (e.summary && typeof e.summary === 'object' ? e.summary.rendered : e.summary) || e.description || e.excerpt || e.subtitle || '';
    const bodyRaw = e.content_html || e.content_text || (e.content && typeof e.content === 'object' ? e.content.rendered : e.content) || e.body || '';
    const rawSummary = cleanRssNoise(plainText(decodeBasicEntities(String(sumRaw))));
    const rawBody = cleanRssNoise(plainText(decodeBasicEntities(String(bodyRaw))));
    const summary = rawSummary.length > 2000 ? rawSummary.slice(0, 2000) + '…' : rawSummary;
    const body = rawBody.length > 25000 ? rawBody.slice(0, 25000) + '…' : rawBody;
    const categories = extractJsonCategories(e);
    if (source.relevance && !YT_REL_RE.test(title + ' ' + summary + ' ' + body + ' ' + categories)) continue;
    const cands = new Map();
    const add = (img, prio, w, h) => {
      if ((w && w <= 2) || (h && h <= 2)) return;
      const uri = httpUrl(decodeBasicEntities(img), url, false);
      if (!uri || !isPublicHttpUrl(uri) || JUNK_IMG_RE.test(uri)) return;
      const res = w && h ? Math.sqrt(w * h) : (w || h || 0) * 0.8;
      const score = (res || prio) + prio / 1000;
      if (score > (cands.get(uri) || 0)) cands.set(uri, score);
    };
    for (const rawImg of [e.image, e.banner_image, e.image_url, e.jetpack_featured_media_url, e.thumbnail, e.thumbnail_url, e.image && e.image.url]) {
      if (typeof rawImg === 'string') add(rawImg, 640, 0, 0);
    }
    const embedded = e._embedded && typeof e._embedded === 'object' ? e._embedded['wp:featuredmedia'] : null;
    if (Array.isArray(embedded)) {
      for (const fm of embedded) {
        if (!fm || typeof fm !== 'object') continue;
        const details = fm.media_details && typeof fm.media_details === 'object' ? fm.media_details : null;
        const sizes = details && details.sizes && typeof details.sizes === 'object' ? details.sizes : null;
        const large = sizes && (sizes.large || sizes.medium_large || sizes.full);
        if (large && typeof large.source_url === 'string') {
          add(large.source_url, 680, Number(large.width) || 0, Number(large.height) || 0);
        }
        if (typeof fm.source_url === 'string') {
          add(fm.source_url, 660, Number(details && details.width) || 0, Number(details && details.height) || 0);
        }
      }
    }
    const yoastOg = e.yoast_head_json && typeof e.yoast_head_json === 'object' ? e.yoast_head_json.og_image : null;
    if (Array.isArray(yoastOg)) {
      for (const og of yoastOg) {
        if (og && typeof og === 'object' && typeof og.url === 'string') {
          add(og.url, 650, Number(og.width) || 0, Number(og.height) || 0);
        }
      }
    }
    if (Array.isArray(e.attachments)) {
      for (const att of e.attachments) {
        if (!att || typeof att !== 'object') continue;
        const mime = String(att.mime_type || att.type || '').toLowerCase();
        if ((!mime || mime.startsWith('image/')) && typeof att.url === 'string') {
          add(att.url, 620, 0, 0);
        }
      }
    }
    extractImagesFromHtml(String(bodyRaw) + '\\n' + String(sumRaw), url, add);
    const ranked = Array.from(cands.entries()).sort((a, b) => b[1] - a[1]).slice(0, 4).map((x) => x[0]);
    const rawGmtDate = e.date_gmt || e.modified_gmt;
    const normalizedGmtDate =
      typeof rawGmtDate === 'string' && rawGmtDate.trim()
        ? (/[zZ]|[+-]\\d{2}:?\\d{2}$/.test(rawGmtDate.trim()) ? rawGmtDate.trim() : rawGmtDate.trim() + 'Z')
        : undefined;
    let date = null;
    for (const candDate of [e.date_published, e.published_at, e.published, e.pubDate, normalizedGmtDate, e.date, e.date_modified, e.updated_at, e.updated, e.modified, e.created_at]) {
      const ms = parseDateMs(candDate);
      if (ms !== null) {
        date = ms;
        break;
      }
    }
    const firstAuthor = Array.isArray(e.authors) && e.authors[0] && typeof e.authors[0] === 'object' ? e.authors[0].name : (Array.isArray(e.authors) && typeof e.authors[0] === 'string' ? e.authors[0] : '');
    const authorName = (e.author && typeof e.author === 'object' ? e.author.name : e.author) || firstAuthor || '';
    const credit = plainText(decodeBasicEntities(String(e.credit || authorName || ''))) || undefined;
    stories.push({
      id: url,
      title,
      summary: (summary || (body.split(/\\n+/)[0] || '')).slice(0, 2000),
      body,
      date,
      image: ranked[0],
      imageAlternatives: ranked.length > 1 ? ranked.slice(1) : undefined,
      credit,
      source: source.name,
      official: source.official,
      url,
      publisher: source.site,
    });
  }
  return { ok: true, format: 'json', stories };
}

async function parseXmlFeedInWorker(id, raw, source, maxEntries) {
  const withoutCdata = raw.replace(/<!\\[CDATA\\[[\\s\\S]*?\\]\\]>/g, '');
  if (/<!ENTITY/i.test(withoutCdata) || /<!DOCTYPE[^>]*\\[/i.test(withoutCdata)) {
    return { ok: false, invalid: true, error: 'Invalid feed' };
  }
  if (/^(?:<!DOCTYPE\\s+html\\b|<html\\b)/i.test(raw) && !/<(?:rss|feed|atom:feed|rdf:rdf|channel)\\b/i.test(raw)) {
    return { ok: false, invalid: true, error: 'Invalid feed' };
  }
  if (!/<(?:rss|rss:rss|feed|atom:feed|rdf:rdf|channel)\\b/i.test(raw)) {
    return { ok: false, invalid: true, error: 'Not an RSS or Atom feed' };
  }
  const stories = [];
  const blockRe = /<(item|entry|atom:entry|rss:item)\\b((?:[^>"']|"[^"]*"|'[^']*')*)>([\\s\\S]*?)<\\/\\1\\s*>/gi;
  let m;
  let seen = 0;
  while ((m = blockRe.exec(raw)) && seen < maxEntries) {
    if (seen > 0 && seen % 25 === 0) await new Promise((r) => setTimeout(r, 0));
    if (cancelledIds.has(id)) return { ok: false, cancelled: true };
    seen++;
    const itemAttrs = parseAttrs(m[2] || '');
    const block = m[3] || '';
    const rawTitle = plainText(decodeBasicEntities(firstTagText(block, ['title', 'atom:title', 'dc:title', 'media:title'])));
    const title = rawTitle.length > 500 ? rawTitle.slice(0, 500) + '…' : rawTitle;
    const altHrefMatch =
      block.match(/<(?:atom:)?link\\b[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["']/i) ||
      block.match(/<(?:atom:)?link\\b[^>]*href=["']([^"']+)["'][^>]*rel=["']alternate["']/i);
    let fallbackHref = '';
    const linkTagRe = /<(?:atom:)?link\\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
    let linkMatch;
    while ((linkMatch = linkTagRe.exec(block))) {
      const attrs = parseAttrs(linkMatch[1] || '');
      const rel = (attrs.rel || '').toLowerCase();
      if (
        rel &&
        rel !== 'alternate' &&
        /\\b(?:self|enclosure|replies|hub|edit|via|payment|license|related|icon|logo|stylesheet)\\b/.test(rel)
      ) {
        continue;
      }
      if (attrs.href) {
        fallbackHref = attrs.href;
        break;
      }
    }
    const ytId = firstTagText(block, ['yt:videoId', 'videoId']);
    const ytWatch = ytId && /^[\\w-]{6,20}$/.test(ytId.trim()) ? 'https://www.youtube.com/watch?v=' + ytId.trim() : '';
    const urlCandidates = [
      altHrefMatch && altHrefMatch[1],
      fallbackHref,
      firstTagText(block, ['link']),
      firstTagText(block, ['feedburner:origLink', 'origLink']),
      firstTagText(block, ['url']),
      ytWatch,
      itemAttrs['rdf:about'],
      itemAttrs.about,
    ];
    let url;
    for (const cand of urlCandidates) {
      if (!cand) continue;
      const cleaned = httpUrl(decodeBasicEntities(cand), source.site, true);
      if (cleaned) {
        url = cleaned;
        break;
      }
    }
    if (!url) {
      const guidTag = /<guid\\b([^>]*)>([\\s\\S]*?)<\\/guid>/i.exec(block);
      const guidIsPermaLinkFalse = guidTag ? /isPermaLink\\s*=\\s*["']?false["']?/i.test(guidTag[1] || '') : false;
      const idCandidates = [
        !guidIsPermaLinkFalse && firstTagText(block, ['guid']),
        firstTagText(block, ['id']),
      ];
      for (const cand of idCandidates) {
        if (!cand) continue;
        const decodedCand = decodeBasicEntities(cand).trim();
        if (!/^https?:\\/\\//i.test(decodedCand)) continue;
        const cleaned = httpUrl(decodedCand, undefined, true);
        if (cleaned) {
          url = cleaned;
          break;
        }
      }
    }
    if (!url || !title) continue;
    const sumHtml = decodeBasicEntities(firstTagText(block, ['description', 'summary', 'atom:summary', 'subtitle', 'dc:description', 'itunes:summary', 'media:description']));
    const bodyHtml = decodeBasicEntities(firstTagText(block, ['content:encoded', 'content', 'atom:content']));
    const rawSummary = cleanRssNoise(plainText(sumHtml));
    const rawBody = cleanRssNoise(plainText(bodyHtml));
    const summary = rawSummary.length > 2000 ? rawSummary.slice(0, 2000) + '…' : rawSummary;
    const body = rawBody.length > 25000 ? rawBody.slice(0, 25000) + '…' : rawBody;
    const categories = extractXmlCategories(block);
    if (source.relevance && !YT_REL_RE.test(title + ' ' + summary + ' ' + body + ' ' + categories)) continue;
    const cands = new Map();
    const add = (img, prio, w, h) => {
      if ((w && w <= 2) || (h && h <= 2)) return;
      const uri = httpUrl(decodeBasicEntities(img), url, false);
      if (!uri || !isPublicHttpUrl(uri) || JUNK_IMG_RE.test(uri)) return;
      const res = w && h ? Math.sqrt(w * h) : (w || h || 0) * 0.8;
      const score = (res || prio) + prio / 1000;
      if (score > (cands.get(uri) || 0)) cands.set(uri, score);
    };
    const mediaRe = /<(media:content|media:thumbnail|enclosure|itunes:image)\\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi;
    let mm;
    while ((mm = mediaRe.exec(block))) {
      const tagName = (mm[1] || '').toLowerCase();
      const attrs = parseAttrs(mm[2] || '');
      const type = (attrs.type || '').toLowerCase();
      const medium = (attrs.medium || '').toLowerCase();
      if ((type && !type.startsWith('image/')) || (medium && medium !== 'image')) continue;
      const u = attrs.url || attrs.href;
      if (!u) continue;
      if (!type && /\\.(?:mp4|mov|mp3|m4a|webm|pdf)(?:[?#]|$)/i.test(u)) continue;
      const prio =
        tagName === 'media:content'
          ? 680
          : tagName === 'enclosure'
            ? 650
            : tagName === 'media:thumbnail'
              ? 180
              : 420;
      add(u, prio, Number(attrs.width) || 0, Number(attrs.height) || 0);
    }
    const itemImgRe = /<(image|featuredImage|og:image)\\b((?:[^>"']|"[^"]*"|'[^']*')*)(?:\\/>|>([\\s\\S]*?)<\\/\\1>)/gi;
    let im;
    while ((im = itemImgRe.exec(block))) {
      const attrs = parseAttrs(im[2] || '');
      const inner = im[3] || '';
      const nestedUrl = firstTagText(inner, ['url']);
      const w = Number(attrs.width || firstTagText(inner, ['width'])) || 0;
      const h = Number(attrs.height || firstTagText(inner, ['height'])) || 0;
      const u = nestedUrl || attrs.url || attrs.href || plainText(decodeBasicEntities(inner));
      if (u) add(u, 520, w, h);
    }
    extractImagesFromHtml(bodyHtml + '\\n' + sumHtml, url, add);
    const ranked = Array.from(cands.entries()).sort((a, b) => b[1] - a[1]).slice(0, 4).map((x) => x[0]);
    const date = firstValidDateMs(block, ['pubDate', 'published', 'atom:published', 'dc:date', 'updated', 'atom:updated', 'dcterms:created', 'date']);
    const credit = plainText(decodeBasicEntities(firstTagText(block, ['media:credit']))) || undefined;
    stories.push({
      id: url,
      title,
      summary: (summary || (body.split(/\\n+/)[0] || '')).slice(0, 2000),
      body,
      date,
      image: ranked[0],
      imageAlternatives: ranked.length > 1 ? ranked.slice(1) : undefined,
      credit,
      source: source.name,
      official: source.official,
      url,
      publisher: source.site,
    });
  }
  return { ok: true, format: 'xml', stories };
}

self.onmessage = async function (event) {
  const msg = event.data;
  if (!msg) return;
  if (msg.type === 'cancel') {
    cancelledIds.add(msg.id);
    if (cancelledIds.size > 200) {
      const oldest = cancelledIds.values().next().value;
      if (oldest !== undefined) cancelledIds.delete(oldest);
    }
    return;
  }
  const { id, raw, source, maxEntries } = msg;
  if (cancelledIds.delete(id)) {
    self.postMessage({ id, ok: false, cancelled: true });
    return;
  }
  const t0 = Date.now();
  try {
    const trimmed = String(raw || '').replace(/^\\uFEFF/, '').trim();
    if (!trimmed || trimmed.length > 5000000) {
      self.postMessage({ id, ok: false, invalid: true, error: 'Invalid feed' });
      return;
    }
    const res = (trimmed.startsWith('{') || trimmed.startsWith('['))
      ? await parseJsonFeedInWorker(id, trimmed, source, maxEntries)
      : await parseXmlFeedInWorker(
          id,
          trimmed.replace(/[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F]/g, ''),
          source,
          maxEntries,
        );
    cancelledIds.delete(id);
    self.postMessage(Object.assign({ id, nativeParseMs: Date.now() - t0 }, res));
  } catch (err) {
    cancelledIds.delete(id);
    self.postMessage({ id, ok: false, error: String(err && err.message ? err.message : err) });
  }
};
`;

export const WORKER_SOURCE_TEMPLATE = WORKER_SOURCE;

type PendingWorkerRequest = {
  resolve: (value: OffThreadStoriesResult | null) => void;
  reject: (err: unknown) => void;
};

let workerInstance: Worker | null = null;
let workerUnavailable = false;
let requestCounter = 1;
const pendingRequests = new Map<number, PendingWorkerRequest>();

function getWebWorker(): Worker | null {
  if (workerUnavailable) return null;
  if (workerInstance) return workerInstance;
  if (
    typeof window === 'undefined' ||
    typeof Worker === 'undefined' ||
    typeof Blob === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    workerUnavailable = true;
    return null;
  }
  try {
    const blob = new Blob([WORKER_SOURCE], { type: 'application/javascript' });
    const url = URL.createObjectURL(blob);
    let worker: Worker;
    try {
      worker = new Worker(url);
    } finally {
      URL.revokeObjectURL(url);
    }
    worker.addEventListener(
      'message',
      (
        event: MessageEvent<{
          id: number;
          ok: boolean;
          cancelled?: boolean;
          invalid?: boolean;
          error?: string;
          format?: 'xml' | 'xml-loose' | 'json';
          nativeParseMs?: number;
          stories?: Story[];
        }>,
      ) => {
        const data = event.data;
        const req = pendingRequests.get(data.id);
        if (!req) return;
        pendingRequests.delete(data.id);
        if (data.cancelled) {
          req.reject(makeAbortError());
        } else if (data.invalid) {
          req.reject(new Error(data.error || 'Invalid feed'));
        } else if (data.ok && Array.isArray(data.stories)) {
          req.resolve({
            stories: data.stories,
            engine: 'web-worker',
            format: data.format ?? 'xml',
            nativeParseMs: data.nativeParseMs,
          });
        } else {
          req.resolve(null);
        }
      },
    );
    worker.addEventListener('error', () => {
      for (const req of pendingRequests.values()) {
        req.resolve(null);
      }
      pendingRequests.clear();
      worker.terminate();
      workerInstance = null;
      workerUnavailable = true;
    });
    workerInstance = worker;
    return worker;
  } catch {
    workerUnavailable = true;
    return null;
  }
}

export function hasOffThreadFeedParser(): boolean {
  return getWebWorker() !== null;
}

export async function parseFeedOffThread(
  raw: string,
  source: Source,
  maxEntries: number,
  signal?: AbortSignal,
): Promise<OffThreadStoriesResult | null> {
  if (signal?.aborted) throw makeAbortError();
  const worker = getWebWorker();
  if (!worker) return null;

  return new Promise<OffThreadStoriesResult | null>((resolve, reject) => {
    const id = requestCounter++;
    const onAbort = () => {
      try {
        // oxlint-disable-next-line unicorn/require-post-message-target-origin -- DedicatedWorker.postMessage does not accept a targetOrigin parameter
        worker.postMessage({ type: 'cancel', id });
      } catch {
        // ignore
      }
      if (pendingRequests.delete(id)) {
        reject(makeAbortError());
      }
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    pendingRequests.set(id, {
      resolve: (val) => {
        signal?.removeEventListener('abort', onAbort);
        resolve(val);
      },
      reject: (err) => {
        signal?.removeEventListener('abort', onAbort);
        reject(err);
      },
    });
    try {
      const payload = {
        type: 'parse',
        id,
        raw,
        source: {
          name: source.name,
          site: source.site,
          official: source.official,
          relevance: Boolean(source.relevance),
        },
        maxEntries,
      };
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- DedicatedWorker.postMessage does not accept a targetOrigin parameter
      worker.postMessage(payload);
    } catch (err) {
      const req = pendingRequests.get(id);
      if (req) {
        pendingRequests.delete(id);
        req.reject(err);
      } else {
        signal?.removeEventListener('abort', onAbort);
        reject(err);
      }
    }
  });
}
