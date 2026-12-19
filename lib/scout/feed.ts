import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { decodeHTML } from 'entities';
import { z } from 'zod';
import { hasOffThreadFeedParser, parseFeedOffThread } from './feed-worker';
import { recordJsTaskDuration, recordParseMetric, recordParserFallback } from './perf-metrics';
import type { Source } from './sources';
import { URL } from './urls';

export const storySchema = z.object({
  id: z.string(),
  title: z.string(),
  summary: z.string(),
  body: z.string(),
  date: z.number().nullable(),
  image: z.string().optional(),
  imageAlternatives: z.array(z.string()).max(3).optional(),
  credit: z.string().optional(),
  source: z.string(),
  official: z.boolean(),
  url: z.string(),
  publisher: z.string(),
  archive: z.boolean().optional(),
});
export type Story = z.infer<typeof storySchema>;
type Node = Record<string, unknown>;
const isNode = (x: unknown): x is Node => !!x && typeof x === 'object' && !Array.isArray(x);
const node = (x: unknown): Node => (isNode(x) ? x : {});
const array = (x: unknown): unknown[] => (Array.isArray(x) ? x : x == null ? [] : [x]);

function makeAbortError(): Error {
  const err = new Error('Aborted');
  err.name = 'AbortError';
  return err;
}

function extractText(x: unknown, depth = 0): string {
  if (typeof x === 'string') return x;
  if (typeof x === 'number' || typeof x === 'boolean') return String(x);
  if (depth > 4 || !x) return '';
  if (Array.isArray(x)) {
    return x
      .map((item) => extractText(item, depth + 1))
      .filter(Boolean)
      .join(' ');
  }
  if (!isNode(x)) return '';
  if (typeof x['rendered'] === 'string') return x['rendered'];
  if (typeof x['#text'] === 'string') return x['#text'];
  if (typeof x['#cdata'] === 'string') return x['#cdata'];
  // Handle inline XHTML nodes like <content type="xhtml"><div xmlns="...">...</div></content>
  const parts: string[] = [];
  for (const [key, val] of Object.entries(x)) {
    if (key.startsWith('@_')) continue;
    const text = extractText(val, depth + 1);
    if (text) parts.push(text);
  }
  return parts.join(' ');
}

const str = (x: unknown): string => extractText(x);

function pick(obj: Node, ...keys: string[]): unknown {
  for (const key of keys) {
    if (key in obj && obj[key] != null) return obj[key];
  }
  const lowerEntries = Object.entries(obj);
  for (const key of keys) {
    const target = key.toLowerCase();
    for (const [k, v] of lowerEntries) {
      if (v != null && k.toLowerCase() === target) return v;
    }
  }
  return undefined;
}

function pickAll(obj: Node, ...keys: string[]): unknown[] {
  const results: unknown[] = [];
  const lowerSet = new Set(keys.map((k) => k.toLowerCase()));
  for (const [k, v] of Object.entries(obj)) {
    if (v != null && lowerSet.has(k.toLowerCase())) {
      results.push(...array(v));
    }
  }
  return results;
}

export const DAY = 86_400_000;
export function httpUrl(value: string, base?: string, clean = false): string | undefined {
  if (!value.trim()) return undefined;
  try {
    const url = new URL(value, base);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      !url.hostname ||
      url.username ||
      url.password
    )
      return undefined;
    if (clean) {
      url.hash = '';
      const remove: string[] = [];
      url.searchParams.forEach((_, key) => {
        if (/^utm_|^(fbclid|gclid|mc_cid|mc_eid|ref_src|ref_url|yclid|igshid)$/i.test(key)) {
          remove.push(key);
        }
      });
      if (remove.length) {
        const excluded = new Set(remove);
        url.search = url.search
          .slice(1)
          .split('&')
          .filter((pair) => {
            try {
              return !excluded.has(decodeURIComponent(pair.split('=')[0].replace(/\+/g, ' ')));
            } catch {
              return true;
            }
          })
          .join('&');
      }
    }
    return url.href;
  } catch {
    return undefined;
  }
}

export function isPrivateOrLocalHostname(hostname: string): boolean {
  const host = hostname
    .replace(/^\[|\]$/g, '')
    .replace(/\.+$/, '')
    .toLowerCase();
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
    if (
      host === '::' ||
      host === '::1' ||
      /^fe[89a-f][0-9a-f]:/.test(host) ||
      /^ff[0-9a-f]{2}:/.test(host) ||
      host.startsWith('fc') ||
      host.startsWith('fd')
    ) {
      return true;
    }
    if (host.startsWith('::ffff:')) {
      const mapped = host.slice(7);
      if (/^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(mapped)) {
        return isPrivateOrLocalHostname(mapped);
      }
      const hexPair = mapped.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
      if (hexPair) {
        const hi = parseInt(hexPair[1], 16);
        const lo = parseInt(hexPair[2], 16);
        const dotted = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return isPrivateOrLocalHostname(dotted);
      }
      return true;
    }
  }
  return false;
}

export function isPublicHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return !isPrivateOrLocalHostname(parsed.hostname);
  } catch {
    return false;
  }
}

export function canonicalStoryUrl(rawUrl: string): string {
  const cleaned = httpUrl(rawUrl, undefined, true);
  if (!cleaned) return rawUrl.split('#')[0].trim().toLowerCase();
  try {
    const parsed = new URL(cleaned);
    parsed.hostname = parsed.hostname.toLowerCase();
    parsed.hash = '';
    if (parsed.pathname.length > 1 && parsed.pathname.endsWith('/')) {
      parsed.pathname = parsed.pathname.slice(0, -1);
    }
    return parsed.href;
  } catch {
    return cleaned.split('#')[0];
  }
}
export function plain(html: string) {
  return decodeHTML(
    html
      .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '')
      .replace(/<!--[^]*?-->/g, '')
      .replace(/<\/(p|li|div|blockquote|h[1-6]|section|article|tr)\s*>|<br\b[^>]*>/gi, '\n\n')
      .replace(/<[^>]+>/g, ''),
  )
    .replace(/\r/g, '')
    .replace(/[^\S\n]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
const parser = new XMLParser({
  ignoreAttributes: false,
  parseTagValue: false,
  processEntities: false,
  stopNodes: [
    '*.content',
    '*.content:encoded',
    '*.description',
    '*.summary',
    '*.atom:content',
    '*.atom:summary',
  ],
});
const decoded = (x: unknown) => {
  const raw = str(x).trim();
  if (!raw) return '';
  const unwrapped = raw.includes('<![CDATA[')
    ? raw.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').trim()
    : raw;
  return unwrapped.startsWith('<') ? unwrapped : decodeHTML(unwrapped);
};
type ImageCandidate = { uri: string; score: number };

function size(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.min(16000, parsed) : 0;
}

function addHtmlImages(
  html: string,
  add: (raw: string, priority: number, width?: number, height?: number) => void,
) {
  const markup = html.replace(/<!--[^]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, '');
  for (const tag of markup.matchAll(/<(img|source)\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)) {
    const attributes = new Map<string, string>();
    for (const [, name, double, single, bare] of tag[2].matchAll(
      /([^\s=/'"<>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g,
    )) {
      attributes.set(name.toLowerCase(), double ?? single ?? bare ?? '');
    }
    const width = size(attributes.get('width'));
    const height = size(attributes.get('height'));
    if ((width && width <= 2) || (height && height <= 2)) continue;
    for (const key of ['data-srcset', 'srcset']) {
      // Keep commas inside URL tokens (for example signed query parameters).
      for (const candidate of (attributes.get(key) ?? '').matchAll(
        /(?:^|[\s,])([^\s]+?)(?:\s+([\d.]+)([wx])(?=\s|,|$)|(?=,\s|\s|$))/g,
      )) {
        const [, raw, value, unit] = candidate;
        const scaledWidth =
          unit === 'w' ? size(value) : unit === 'x' && width ? size(width * Number(value)) : width;
        const scaledHeight = width && height && scaledWidth ? (height * scaledWidth) / width : 0;
        add(
          raw.replace(/,+$/, ''),
          520 + (unit === 'x' && !width ? Math.min(5, size(value)) * 20 : 0),
          scaledWidth,
          scaledHeight,
        );
      }
    }
    if (tag[1].toLowerCase() === 'img') {
      add(attributes.get('data-src') ?? '', 510, width, height);
      add(attributes.get('data-lazy-src') ?? '', 505, width, height);
      add(attributes.get('src') ?? '', 460, width, height);
    }
  }
}

const JUNK_IMAGE_RE =
  /(?:s\.w\.org\/images\/core\/emoji|feeds\.feedburner\.com\/~|doubleclick\.net|gravatar\.com\/avatar|\/(?:1x1|pixel|spacer|blank|transparent)\.(?:gif|png)|\.svg(?:[?#]|$))/i;

function isUsableImageUrl(uri: string): boolean {
  return isPublicHttpUrl(uri) && !JUNK_IMAGE_RE.test(uri);
}

function storyImages(item: Node, base: string, html: string) {
  const candidates = new Map<string, ImageCandidate>();
  function add(raw: string, priority: number, width = 0, height = 0) {
    if ((width && width <= 2) || (height && height <= 2)) return;
    const uri = httpUrl(decodeHTML(raw), base);
    if (!uri || !isUsableImageUrl(uri)) return;
    const resolution = width && height ? Math.sqrt(width * height) : (width || height) * 0.8;
    // Prefer source renditions over unknown-size thumbnails; measured resolution can override that order.
    const score = (resolution || priority) + priority / 1000;
    if (score > (candidates.get(uri)?.score ?? 0)) candidates.set(uri, { uri, score });
  }
  function media(value: unknown, priority: number) {
    const entry = node(value);
    const type = str(entry['@_type']).toLowerCase();
    const medium = str(entry['@_medium']).toLowerCase();
    if ((type && !type.startsWith('image/')) || (medium && medium !== 'image')) return;
    const raw = str(entry['@_url']) || str(entry['@_href']) || str(entry.url);
    if (!type && /\.(?:mp4|mov|mp3|m4a|webm|pdf)(?:[?#]|$)/i.test(raw)) return;
    add(raw, priority, size(entry['@_width']), size(entry['@_height']));
  }
  const groups = pickAll(item, 'media:group').map(node);
  const contents = [item, ...groups].flatMap((group) => pickAll(group, 'media:content'));
  for (const content of contents) media(content, 680);
  const enclosures = pickAll(item, 'enclosure');
  const links = pickAll(item, 'link', 'atom:link');
  for (const enclosure of [...enclosures, ...links]) {
    if (
      enclosures.includes(enclosure) ||
      str(node(enclosure)['@_rel']).toLowerCase() === 'enclosure'
    ) {
      media(enclosure, 650);
    }
  }
  for (const parent of [item, ...groups, ...contents.map(node)]) {
    for (const thumb of pickAll(parent, 'media:thumbnail', 'thumbnail')) media(thumb, 180);
  }
  for (const value of pickAll(item, 'image', 'featuredImage', 'og:image')) {
    const entry = node(value);
    add(
      str(entry.url) || str(entry['@_url']) || str(entry['@_href']) || str(value),
      520,
      size(entry.width),
      size(entry.height),
    );
  }
  for (const value of pickAll(item, 'itunes:image')) {
    add(str(node(value)['@_href']) || str(value), 420);
  }

  addHtmlImages(html, add);
  const ranked = [...candidates.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, 4)
    .map(({ uri }) => uri);
  return ranked;
}

const TZ_OFFSETS: Readonly<Record<string, string>> = {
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

function isValidCalendarDate(yearStr: string, monthStr: string, dayStr: string): boolean {
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() + 1 === month &&
    check.getUTCDate() === day
  );
}

export function parseFeedDate(raw: string | number): number | null {
  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    return raw < 10_000_000_000 ? raw * 1000 : raw;
  }
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  if (!cleaned) return null;

  // Handle pure numeric epoch timestamps (seconds or milliseconds)
  if (/^\d{10,13}$/.test(cleaned)) {
    const num = Number(cleaned);
    return cleaned.length <= 10 ? num * 1000 : num;
  }

  // Handle date-only ISO strings like "2026-12-03" or "2026/12/03"
  const dateOnly = cleaned.match(/^(\d{4})[-/](\d{2})[-/](\d{2})$/);
  if (dateOnly) {
    if (!isValidCalendarDate(dateOnly[1], dateOnly[2], dateOnly[3])) return null;
    const parsed = Date.parse(`${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}T00:00:00Z`);
    if (Number.isFinite(parsed)) return parsed;
  }

  // Normalize space-separated ISO or slash dates like "2026-12-03 10:00:00" or "2026/12/03 10:00:00 +0000"
  const isoSpace = cleaned.match(
    /^(\d{4})[-/](\d{2})[-/](\d{2})[ T](\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(?:\s*(Z|[+-]\d{2}:?\d{2}|[A-Z]{2,4}))?$/i,
  );
  if (isoSpace) {
    const [, y, m, d, timePart, tz] = isoSpace;
    if (!isValidCalendarDate(y, m, d)) return null;
    const rawTz = tz ? tz.toUpperCase() : 'Z';
    const normalizedTz = TZ_OFFSETS[rawTz] ?? rawTz;
    const parsed = Date.parse(`${y}-${m}-${d}T${timePart}${normalizedTz}`);
    if (Number.isFinite(parsed)) return parsed;
  }

  // Replace named timezone abbreviations that Hermes Date.parse can reject
  const tzNormalized = cleaned.replace(/\b([A-Z]{2,4})$/, (match) => TZ_OFFSETS[match] ?? match);
  const direct = Date.parse(tzNormalized);
  if (Number.isFinite(direct)) return direct;

  const fallback = Date.parse(cleaned);
  return Number.isFinite(fallback) ? fallback : null;
}

const YOUTUBE_RELEVANCE_RE = /\byoutube\b|\byoutubers?\b|creator economy/i;

function parseJsonFeed(raw: string, source: Source): Story[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error('Invalid feed');
  }

  let items: unknown[] | null = null;
  if (Array.isArray(parsed)) {
    items = parsed;
  } else if (isNode(parsed)) {
    const candidate =
      parsed.items ??
      parsed.entries ??
      parsed.articles ??
      parsed.results ??
      parsed.posts ??
      parsed.stories ??
      node(parsed.feed).items ??
      node(parsed.feed).entries ??
      node(parsed.channel).item ??
      node(parsed.data).items ??
      node(parsed.data).articles;
    if (Array.isArray(candidate)) {
      items = candidate;
    }
  }

  if (!items) throw new Error('Not an RSS or Atom feed');

  return items.slice(0, 120).flatMap((entry) => {
    if (!isNode(entry)) return [];
    const primaryUrl = httpUrl(
      decodeHTML(
        str(entry.url) || str(entry.external_url) || str(entry.link) || str(entry.canonical_url),
      ),
      source.site,
      true,
    );
    const idUrl = !primaryUrl ? httpUrl(decodeHTML(str(entry.id)), undefined, true) : undefined;
    const url = primaryUrl || idUrl;
    const rawTitle = plain(decoded(entry.title ?? entry.headline));
    const title = rawTitle.length > 500 ? `${rawTitle.slice(0, 500)}…` : rawTitle;
    const summaryHtml = decoded(
      entry.summary ?? entry.description ?? entry.excerpt ?? entry.subtitle,
    );
    const bodyHtml = decoded(
      entry.content_html ?? entry.content_text ?? entry.content ?? entry.body,
    );
    const rawBody = plain(bodyHtml);
    const rawSummary = plain(summaryHtml);
    const body = rawBody.length > 25_000 ? `${rawBody.slice(0, 25_000)}…` : rawBody;
    const summary = rawSummary.length > 2_000 ? `${rawSummary.slice(0, 2_000)}…` : rawSummary;
    const categories = [...array(entry.tags), ...array(entry.categories), ...array(entry.category)]
      .map((c) => str(c) || str(node(c).name) || str(node(c).term) || str(node(c).label))
      .join(' ');
    if (
      !url ||
      !title ||
      (source.relevance && !YOUTUBE_RELEVANCE_RE.test(`${title} ${summary} ${body} ${categories}`))
    ) {
      return [];
    }

    const candidates = new Map<string, ImageCandidate>();
    function add(imgRaw: string, priority: number, width = 0, height = 0) {
      if ((width && width <= 2) || (height && height <= 2)) return;
      const uri = httpUrl(decodeHTML(imgRaw), url);
      if (!uri || !isUsableImageUrl(uri)) return;
      const resolution = width && height ? Math.sqrt(width * height) : (width || height) * 0.8;
      const score = (resolution || priority) + priority / 1000;
      if (score > (candidates.get(uri)?.score ?? 0)) candidates.set(uri, { uri, score });
    }

    for (const rawImg of [
      entry.image,
      entry.banner_image,
      entry.image_url,
      entry.jetpack_featured_media_url,
      entry.thumbnail,
      entry.thumbnail_url,
      node(entry.image).url,
    ]) {
      if (typeof rawImg === 'string') add(rawImg, 640);
    }
    // WordPress REST API (_embedded['wp:featuredmedia'] & yoast_head_json.og_image)
    const embedded = node(entry['_embedded']);
    for (const mediaItem of array(embedded['wp:featuredmedia'])) {
      const m = node(mediaItem);
      const details = node(m.media_details);
      const sizes = node(details.sizes);
      const large = node(sizes.large ?? sizes.medium_large ?? sizes.full);
      if (typeof large.source_url === 'string') {
        add(large.source_url, 680, size(large.width), size(large.height));
      }
      if (typeof m.source_url === 'string') {
        add(m.source_url, 660, size(details.width), size(details.height));
      }
    }
    const yoast = node(entry.yoast_head_json);
    for (const og of array(yoast.og_image)) {
      const o = node(og);
      if (typeof o.url === 'string') add(o.url, 650, size(o.width), size(o.height));
    }
    for (const att of array(entry.attachments)) {
      const a = node(att);
      const mime = str(a.mime_type ?? a.type).toLowerCase();
      if (!mime || mime.startsWith('image/')) {
        add(str(a.url), 620);
      }
    }
    addHtmlImages(`${bodyHtml}\n${summaryHtml}`, add);
    const ranked = [...candidates.values()]
      .sort((a, b) => b.score - a.score)
      .slice(0, 4)
      .map(({ uri }) => uri);
    const [image, ...alternatives] = ranked;
    const imageAlternatives = alternatives.length ? alternatives : undefined;

    const rawGmtDate = entry.date_gmt ?? entry.modified_gmt;
    const normalizedGmtDate =
      typeof rawGmtDate === 'string' && rawGmtDate.trim()
        ? /[zZ]|[+-]\d{2}:?\d{2}$/.test(rawGmtDate.trim())
          ? rawGmtDate.trim()
          : `${rawGmtDate.trim()}Z`
        : undefined;
    const dateCandidates: unknown[] = [
      entry.date_published,
      entry.published_at,
      entry.published,
      entry.pubDate,
      normalizedGmtDate,
      entry.date,
      entry.date_modified,
      entry.updated_at,
      entry.updated,
      entry.modified,
      entry.created_at,
    ];
    let date: number | null = null;
    for (const candidate of dateCandidates) {
      if (candidate === null || candidate === undefined) continue;
      const parsedDate =
        typeof candidate === 'number' ? parseFeedDate(candidate) : parseFeedDate(str(candidate));
      if (parsedDate !== null) {
        date = parsedDate;
        break;
      }
    }

    const credit =
      plain(
        decoded(entry.credit ?? node(entry.author).name ?? node(array(entry.authors)[0]).name),
      ) || undefined;

    return [
      {
        id: url,
        title,
        summary: (summary || body.split(/\n+/)[0] || '').slice(0, 2_000),
        body,
        date,
        image,
        imageAlternatives,
        credit,
        source: source.name,
        official: source.official,
        url,
        publisher: source.site,
      },
    ];
  });
}

function escapeBareAmpersands(xml: string): string {
  // Replace bare `&` outside CDATA sections that are not valid XML/HTML entity references.
  return xml
    .split(/(<!\[CDATA\[[\s\S]*?\]\]>)/g)
    .map((part, index) =>
      index % 2 === 1
        ? part
        : part.replace(/&(?!#(?:\d+|x[0-9a-fA-F]+);|[a-zA-Z][\w.-]{0,30};)/g, '&amp;'),
    )
    .join('');
}

function protectStopNodeContent(xml: string): string {
  // Wrap unescaped HTML inside description/summary/content tags in CDATA so XMLValidator and XMLParser
  // tolerate unclosed tags like <br>, <img>, <hr> that many real-world RSS feeds (including Google/YouTube blogs) emit.
  return xml.replace(
    /<((?:atom:)?(?:description|summary|content|subtitle)|content:encoded|media:description|itunes:summary|dc:description)(\b[^>]*)>([\s\S]*?)<\/\1\s*>/gi,
    (full, tag: string, attrs: string, inner: string) => {
      if (!inner || !inner.includes('<')) return full;
      if (inner.trimStart().startsWith('<![CDATA[') && inner.trimEnd().endsWith(']]>')) {
        return full;
      }
      const unwrapped = inner.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
      const safeInner = unwrapped.replace(/\]\]>/g, ']]]]><![CDATA[>');
      return `<${tag}${attrs}><![CDATA[${safeInner}]]></${tag}>`;
    },
  );
}

// Match illegal XML 1.0 control characters in a single native regex pass instead of a char-by-char loop.
// eslint-disable-next-line no-control-regex
const INVALID_XML_CHAR_RE = /[\x00-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]/g;

function stripInvalidXmlChars(input: string): string {
  INVALID_XML_CHAR_RE.lastIndex = 0;
  if (!INVALID_XML_CHAR_RE.test(input)) return input;
  INVALID_XML_CHAR_RE.lastIndex = 0;
  return input.replace(INVALID_XML_CHAR_RE, '');
}

function sanitizeXmlFeed(raw: string): string {
  // Strip UTF-8 BOM and illegal XML 1.0 control characters.
  let xml = stripInvalidXmlChars(raw.replace(/^\uFEFF/, '')).trim();

  // Strip harmless external-only DOCTYPE declarations used by RSS 0.91/0.92 feeds (never internal subsets).
  xml = xml.replace(/<!DOCTYPE\s+(?:rss|feed|rdf:RDF|RDF)\b[^[>]*>/gi, '').trim();

  // Strip leading non-XML noise before the XML declaration or feed root tag.
  const firstTag = xml.search(/<\?xml\b|<(?:rss|rss:rss|feed|atom:feed|rdf:rdf|rdf|channel)\b/i);
  if (firstTag > 0) {
    xml = xml.slice(firstTag).trim();
  }

  return escapeBareAmpersands(xml);
}

function findFeedEntries(root: Node): { foundRoot: boolean; entries: unknown[] } {
  const rss = node(pick(root, 'rss', 'rss:rss'));
  if (Object.keys(rss).length > 0) {
    const channel = node(pick(rss, 'channel'));
    if (Object.keys(channel).length > 0) {
      return { foundRoot: true, entries: pickAll(channel, 'item', 'entry') };
    }
    const directItems = pickAll(rss, 'item', 'entry');
    if (directItems.length > 0) {
      return { foundRoot: true, entries: directItems };
    }
  }

  const feed = node(pick(root, 'feed', 'atom:feed'));
  if (Object.keys(feed).length > 0) {
    return { foundRoot: true, entries: pickAll(feed, 'entry', 'atom:entry', 'item') };
  }

  const rdf = node(pick(root, 'rdf:RDF', 'RDF', 'rdf:rdf'));
  if (Object.keys(rdf).length > 0) {
    const rdfChannel = node(pick(rdf, 'channel'));
    const items = [...pickAll(rdf, 'item', 'rss:item'), ...pickAll(rdfChannel, 'item', 'rss:item')];
    if (Object.keys(rdfChannel).length > 0 || items.length > 0) {
      return { foundRoot: true, entries: items };
    }
  }

  const bareChannel = node(pick(root, 'channel'));
  if (Object.keys(bareChannel).length > 0) {
    return { foundRoot: true, entries: pickAll(bareChannel, 'item', 'entry') };
  }

  return { foundRoot: false, entries: [] };
}

const NON_ARTICLE_LINK_REL_RE =
  /\b(?:self|enclosure|replies|hub|edit|via|payment|license|related|icon|logo|stylesheet)\b/;

function extractEntryUrl(item: Node, base: string): string | undefined {
  const linkCandidates = pickAll(item, 'link', 'atom:link');
  const preferredLink = linkCandidates.find((l) => {
    if (typeof l === 'string') return true;
    const rel = str(node(l)['@_rel']).toLowerCase();
    return !rel || rel === 'alternate';
  });
  const fallbackLink = linkCandidates.find((l) => {
    if (typeof l === 'string') return true;
    const rel = str(node(l)['@_rel']).toLowerCase();
    return !rel || !NON_ARTICLE_LINK_REL_RE.test(rel);
  });

  const ytVideoId = str(pick(item, 'yt:videoId', 'videoId')).trim();
  const ytWatch =
    ytVideoId && /^[\w-]{6,20}$/.test(ytVideoId)
      ? `https://www.youtube.com/watch?v=${ytVideoId}`
      : '';

  const guidRaw = pick(item, 'guid');
  const guidIsPermaLink = str(node(guidRaw)['@_isPermaLink']).toLowerCase() !== 'false';

  const rawCandidates = [
    str(preferredLink),
    str(node(preferredLink)['@_href']),
    str(fallbackLink),
    str(node(fallbackLink)['@_href']),
    str(pick(item, 'feedburner:origLink', 'origLink')),
    str(pick(item, 'url')),
    ytWatch,
    str(item['@_rdf:about']),
    str(item['@_about']),
  ];

  for (const raw of rawCandidates) {
    if (!raw) continue;
    const cleaned = httpUrl(decodeHTML(raw), base, true);
    if (cleaned) return cleaned;
  }

  // Only treat RSS guid / Atom id as a link when it is an absolute public HTTP(S) URL
  // (never resolve opaque identifiers against the publisher base URL).
  const identifierCandidates = [guidIsPermaLink ? str(guidRaw) : '', str(pick(item, 'id'))];
  for (const raw of identifierCandidates) {
    if (!raw) continue;
    const cleaned = httpUrl(decodeHTML(raw), undefined, true);
    if (cleaned) return cleaned;
  }
  return undefined;
}

export function discoverFeedUrl(html: string, baseUrl: string): string | undefined {
  const head = html.slice(0, 120_000);
  const candidates: { url: string; priority: number }[] = [];

  for (const match of head.matchAll(/<link\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)) {
    const attrs = new Map<string, string>();
    for (const [, name, double, single, bare] of match[1].matchAll(
      /([^\s=/'"<>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g,
    )) {
      attrs.set(name.toLowerCase(), double ?? single ?? bare ?? '');
    }
    const rel = (attrs.get('rel') ?? '').toLowerCase();
    const type = (attrs.get('type') ?? '').toLowerCase();
    const href = attrs.get('href') ?? '';
    if (!href || !rel.split(/\s+/).includes('alternate')) continue;

    let priority = 0;
    if (type.includes('rss+xml')) priority = 50;
    else if (type.includes('atom+xml')) priority = 45;
    else if (type.includes('feed+json')) priority = 40;
    else if (type.includes('rdf+xml')) priority = 35;
    else if (type === 'application/xml' || type === 'text/xml') priority = 25;
    else continue;

    // Prefer main/article feeds over comments feeds.
    const title = (attrs.get('title') ?? '').toLowerCase();
    if (/comment/i.test(title) || /\/comments\/feed/i.test(href)) priority -= 20;

    const resolved = httpUrl(decodeHTML(href), baseUrl);
    if (resolved && resolved !== baseUrl && isPublicHttpUrl(resolved)) {
      candidates.push({ url: resolved, priority });
    }
  }

  if (candidates.length > 0) {
    candidates.sort((a, b) => b.priority - a.priority);
    return candidates[0].url;
  }

  // YouTube channel page fallback (e.g. https://www.youtube.com/@Handle)
  if (/^https?:\/\/(?:www\.|m\.)?youtube\.com\//i.test(baseUrl)) {
    const channelMatch = html.match(/"(?:channelId|externalId|browseId)"\s*:\s*"(UC[\w-]{18,30})"/);
    if (channelMatch) {
      return `https://www.youtube.com/feeds/videos.xml?channel_id=${channelMatch[1]}`;
    }
  }

  return undefined;
}

function extractLooseTag(block: string, tags: string[]): string {
  for (const tag of tags) {
    const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const match = block.match(
      new RegExp(
        `<${escaped}\\b(?:[^>"'/]|"[^"]*"|'[^']*'|/(?!>))*>([\\s\\S]*?)<\\/${escaped}\\s*>`,
        'i',
      ),
    );
    if (match?.[1]?.trim()) return match[1].trim();
  }
  return '';
}

function parseLooseXmlFeed(xml: string, source: Source): Story[] {
  if (!/<(?:rss|rss:rss|feed|atom:feed|rdf:rdf)\b/i.test(xml)) return [];
  const blocks = [
    ...xml.matchAll(/<(item|entry|atom:entry|rss:item)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi),
  ].slice(0, 120);
  if (!blocks.length) return [];

  return blocks.flatMap(([, , block]) => {
    const title = plain(
      decoded(extractLooseTag(block, ['title', 'atom:title', 'dc:title', 'media:title'])),
    );
    const linkTag = extractLooseTag(block, [
      'link',
      'feedburner:origLink',
      'origLink',
      'guid',
      'id',
    ]);
    const altHrefMatch =
      block.match(/<(?:atom:)?link\b[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["']/i) ??
      block.match(/<(?:atom:)?link\b[^>]*href=["']([^"']+)["'][^>]*rel=["']alternate["']/i);
    let fallbackHref = '';
    for (const lm of block.matchAll(/<(?:atom:)?link\b((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)) {
      const attrStr = lm[1] ?? '';
      const rel = (attrStr.match(/\brel=["']([^"']+)["']/i)?.[1] ?? '').toLowerCase();
      if (
        rel &&
        rel !== 'alternate' &&
        /\b(?:self|enclosure|replies|hub|edit|via|payment|license|related|icon|logo|stylesheet)\b/.test(
          rel,
        )
      ) {
        continue;
      }
      const href = attrStr.match(/\bhref=["']([^"']+)["']/i)?.[1];
      if (href) {
        fallbackHref = href;
        break;
      }
    }
    const ytMatch = block.match(/<yt:videoId\b[^>]*>([\w-]{6,20})<\/yt:videoId>/i);
    const rawUrl =
      altHrefMatch?.[1] ||
      fallbackHref ||
      decoded(linkTag) ||
      (ytMatch ? `https://www.youtube.com/watch?v=${ytMatch[1]}` : '');
    const url = httpUrl(decodeHTML(rawUrl), source.site, true);

    const summaryHtml = decoded(
      extractLooseTag(block, [
        'description',
        'summary',
        'atom:summary',
        'media:description',
        'dc:description',
        'itunes:summary',
      ]),
    );
    const bodyHtml = decoded(
      extractLooseTag(block, ['content:encoded', 'content', 'atom:content']),
    );
    const rawBody = plain(bodyHtml);
    const rawSummary = plain(summaryHtml);
    const body = rawBody.length > 25_000 ? `${rawBody.slice(0, 25_000)}…` : rawBody;
    const summary = rawSummary.length > 2_000 ? `${rawSummary.slice(0, 2_000)}…` : rawSummary;
    const safeTitle = title.length > 500 ? `${title.slice(0, 500)}…` : title;
    const looseCategories: string[] = [];
    for (const cm of block.matchAll(
      /<(?:category|atom:category|dc:subject)\b([^>]*)>([\s\S]*?)<\/(?:category|atom:category|dc:subject)\s*>/gi,
    )) {
      const attrs = cm[1] ?? '';
      const term = attrs.match(/\bterm=["']([^"']+)["']/i)?.[1];
      const label = attrs.match(/\blabel=["']([^"']+)["']/i)?.[1];
      if (term) looseCategories.push(plain(decodeHTML(term)));
      if (label) looseCategories.push(plain(decodeHTML(label)));
      if (cm[2]) looseCategories.push(plain(decodeHTML(cm[2])));
    }
    for (const cm of block.matchAll(/<(?:category|atom:category)\b([^>]*)\/\s*>/gi)) {
      const attrs = cm[1] ?? '';
      const term = attrs.match(/\bterm=["']([^"']+)["']/i)?.[1];
      const label = attrs.match(/\blabel=["']([^"']+)["']/i)?.[1];
      if (term) looseCategories.push(plain(decodeHTML(term)));
      if (label) looseCategories.push(plain(decodeHTML(label)));
    }
    const categoriesText = looseCategories.filter(Boolean).join(' ');

    if (
      !url ||
      !title ||
      (source.relevance &&
        !YOUTUBE_RELEVANCE_RE.test(`${title} ${summary} ${body} ${categoriesText}`))
    ) {
      return [];
    }

    const candidates = new Map<string, ImageCandidate>();
    function add(raw: string, priority: number, width = 0, height = 0) {
      if ((width && width <= 2) || (height && height <= 2)) return;
      const uri = httpUrl(decodeHTML(raw), url);
      if (!uri || !isUsableImageUrl(uri)) return;
      const resolution = width && height ? Math.sqrt(width * height) : (width || height) * 0.8;
      const score = (resolution || priority) + priority / 1000;
      if (score > (candidates.get(uri)?.score ?? 0)) candidates.set(uri, { uri, score });
    }
    for (const m of block.matchAll(
      /<(?:media:content|media:thumbnail|enclosure)\b[^>]*\burl=["']([^"']+)["'][^>]*>/gi,
    )) {
      add(m[1], 560);
    }
    addHtmlImages(`${bodyHtml}\n${summaryHtml}`, add);
    const ranked = [...candidates.values()]
      .sort((a, b) => b.score - a.score)
      .slice(0, 4)
      .map(({ uri }) => uri);
    const [image, ...alternatives] = ranked;

    const dateRaw = decoded(
      extractLooseTag(block, [
        'pubDate',
        'published',
        'atom:published',
        'dc:date',
        'updated',
        'atom:updated',
        'dcterms:created',
        'date',
      ]),
    );
    const date = parseFeedDate(dateRaw);

    return [
      {
        id: url,
        title: safeTitle,
        summary: (summary || body.split(/\n+/)[0] || '').slice(0, 2_000),
        body,
        date,
        image,
        imageAlternatives: alternatives.length ? alternatives : undefined,
        source: source.name,
        official: source.official,
        url,
        publisher: source.site,
      },
    ];
  });
}

function mapFeedEntry(entry: unknown, source: Source): Story | null {
  const item = node(entry);
  const url = extractEntryUrl(item, source.site);
  const mediaGroup = node(pick(item, 'media:group'));
  const title = plain(
    decoded(
      pick(item, 'title', 'atom:title', 'dc:title', 'media:title') ??
        pick(mediaGroup, 'media:title'),
    ),
  );
  const summaryHtml = decoded(
    pick(
      item,
      'description',
      'summary',
      'atom:summary',
      'subtitle',
      'dc:description',
      'itunes:summary',
      'media:description',
    ) ?? pick(mediaGroup, 'media:description'),
  );
  const bodyHtml = decoded(
    pick(item, 'content:encoded', 'content', 'atom:content', 'body', 'fulltext'),
  );
  const rawBody = plain(bodyHtml);
  const rawSummary = plain(summaryHtml);
  const body = rawBody.length > 25_000 ? `${rawBody.slice(0, 25_000)}…` : rawBody;
  const summary = rawSummary.length > 2_000 ? `${rawSummary.slice(0, 2_000)}…` : rawSummary;
  const safeTitle = title.length > 500 ? `${title.slice(0, 500)}…` : title;
  const categories = pickAll(item, 'category', 'atom:category', 'dc:subject')
    .map((c) => str(c) || str(node(c)['@_term']) || str(node(c)['@_label']))
    .join(' ');
  if (
    !url ||
    !title ||
    (source.relevance && !YOUTUBE_RELEVANCE_RE.test(`${title} ${summary} ${body} ${categories}`))
  ) {
    return null;
  }
  const [image, ...alternatives] = storyImages(item, url, `${bodyHtml}\n${summaryHtml}`);
  const imageAlternatives = alternatives.length ? alternatives : undefined;
  const credit = [item, ...pickAll(item, 'media:group').map(node)]
    .flatMap((parent) => pickAll(parent, 'media:credit'))
    .map((value) => plain(decoded(value)))
    .find(Boolean);
  const dateFields = [
    'pubDate',
    'published',
    'atom:published',
    'dc:date',
    'dcterms:created',
    'issued',
    'created',
    'date',
    'updated',
    'atom:updated',
    'a10:updated',
    'dcterms:modified',
    'modified',
  ];
  let date: number | null = null;
  for (const field of dateFields) {
    const rawVal = str(pick(item, field));
    if (!rawVal) continue;
    const parsed = parseFeedDate(rawVal);
    if (parsed !== null) {
      date = parsed;
      break;
    }
  }
  return {
    id: url,
    title: safeTitle,
    summary: summary || (body.split(/\n+/)[0] || '').slice(0, 2_000),
    body,
    date,
    image,
    imageAlternatives,
    credit,
    source: source.name,
    official: source.official,
    url,
    publisher: source.site,
  };
}

function precheckRawFeed(raw: string): { trimmed: string; isJson: boolean } {
  const trimmed = raw.replace(/^\uFEFF/, '').trim();
  if (!trimmed || trimmed.length > 5_000_000) {
    throw new Error('Invalid feed');
  }
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return { trimmed, isJson: true };
  }
  // Reject XML entity / internal DTD subset attacks outside CDATA blocks.
  const withoutCdata = trimmed.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '');
  if (/<!ENTITY/i.test(withoutCdata) || /<!DOCTYPE[^>]*\[/i.test(withoutCdata)) {
    throw new Error('Invalid feed');
  }
  // Reject plain HTML documents (error pages, Cloudflare challenges, homepages).
  if (
    /^(?:<!DOCTYPE\s+html\b|<html\b)/i.test(trimmed) &&
    !/<(?:rss|feed|atom:feed|rdf:rdf)\b/i.test(trimmed)
  ) {
    throw new Error('Invalid feed');
  }
  return { trimmed, isJson: false };
}

function parseXmlDocument(
  xmlInput: string,
  source: Source,
): {
  xml: string;
  entries?: unknown[];
  looseFallback?: Story[];
  isValidXml: boolean;
} {
  let xml = xmlInput;
  let parsedRoot: Node | undefined;
  let isValidXml = true;

  try {
    parsedRoot = node(parser.parse(xml));
  } catch {
    isValidXml = false;
  }

  let found = parsedRoot ? findFeedEntries(parsedRoot) : { foundRoot: false, entries: [] };

  // Only run heavier protectStopNodeContent + XMLValidator when the fast parse failed or yielded no entries.
  if (!found.foundRoot || found.entries.length === 0) {
    isValidXml = XMLValidator.validate(xml) === true;
    if (!isValidXml) {
      const protectedXml = protectStopNodeContent(xml);
      if (protectedXml !== xml) {
        xml = protectedXml;
        isValidXml = XMLValidator.validate(xml) === true;
      }
      try {
        parsedRoot = node(parser.parse(xml));
        found = findFeedEntries(parsedRoot);
      } catch {
        const loose = parseLooseXmlFeed(xml, source);
        if (loose.length > 0) return { xml, looseFallback: loose, isValidXml };
        throw new Error('Invalid feed');
      }
    }
  }

  if (!found.foundRoot) {
    const loose = parseLooseXmlFeed(xml, source);
    if (loose.length > 0) return { xml, looseFallback: loose, isValidXml };
    throw new Error('Not an RSS or Atom feed');
  }
  if (!isValidXml && found.entries.length === 0) {
    const loose = parseLooseXmlFeed(xml, source);
    if (loose.length > 0) return { xml, looseFallback: loose, isValidXml };
    throw new Error('Invalid feed');
  }

  return { xml, entries: found.entries, isValidXml };
}

export function parseFeed(raw: string, source: Source, maxEntries = 120): Story[] {
  const { trimmed, isJson } = precheckRawFeed(raw);
  if (isJson) {
    return parseJsonFeed(trimmed, source).slice(0, maxEntries);
  }

  const sanitized = sanitizeXmlFeed(trimmed);
  const { xml, entries, looseFallback, isValidXml } = parseXmlDocument(sanitized, source);
  if (looseFallback) return looseFallback.slice(0, maxEntries);

  const slice = (entries ?? []).slice(0, maxEntries);
  const stories: Story[] = [];
  for (let i = 0; i < slice.length; i++) {
    const mapped = mapFeedEntry(slice[i], source);
    if (mapped) stories.push(mapped);
  }

  if (
    stories.length === 0 &&
    (!isValidXml ||
      (slice.length > 0 && (!source.relevance || XMLValidator.validate(xml) !== true)))
  ) {
    const loose = parseLooseXmlFeed(xml, source);
    if (loose.length > 0) return loose.slice(0, maxEntries);
  }
  return stories;
}

const yieldParseFrame = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const MAX_JS_FALLBACK_LENGTH = 1_500_000;

/**
 * End-to-end off-thread + bounded cooperative async feed parser.
 *
 * 1. On Android native, delegates raw XML/JSON sanitization, parsing, image extraction,
 *    and Story mapping completely to Kotlin's ScoutFeedParserModule background thread pool
 *    with real request-level cancellation and structured JSI return values.
 * 2. On Web, delegates XML/JSON parsing and mapping to a real Web Worker with cancellation.
 * 3. Falls back to bounded cooperative JS parsing only when no off-thread engine exists
 *    (e.g. Node unit tests or iOS without native module). Never runs unbounded multi-MB
 *    synchronous JS fallback on invalid feeds.
 */
export async function parseFeedAsync(
  raw: string,
  source: Source,
  options: { maxEntries?: number; signal?: AbortSignal } = {},
): Promise<Story[]> {
  const maxEntries = options.maxEntries ?? 120;
  const signal = options.signal;
  const checkAborted = () => {
    if (signal?.aborted) throw makeAbortError();
  };

  checkAborted();
  const startedAt = Date.now();

  // Primary path: full end-to-end off-thread parsing (no precheck regex or JSON.parse on JS).
  if (hasOffThreadFeedParser()) {
    try {
      const offThread = await parseFeedOffThread(raw, source, maxEntries, signal);
      checkAborted();
      if (offThread) {
        recordParseMetric(offThread.nativeParseMs ?? Date.now() - startedAt, offThread.engine);
        return offThread.stories;
      }
    } catch (err) {
      if (signal?.aborted) throw err;
      const msg = err instanceof Error ? err.message : '';
      // If the native/worker parser explicitly rejected an invalid/HTML feed, do NOT fall back to JS.
      if (msg === 'Aborted' || msg === 'Invalid feed' || msg === 'Not an RSS or Atom feed') {
        throw err;
      }
      recordParserFallback(`${source.name}: ${msg || 'off-thread parser error'}`);
      // Otherwise fall through to bounded JS fallback below.
    }
  }

  // Bounded JS fallback (Node tests, iOS, or unexpected worker failure).
  if (raw.length > MAX_JS_FALLBACK_LENGTH) {
    throw new Error('Invalid feed');
  }

  const jsStart = Date.now();
  const { trimmed, isJson } = precheckRawFeed(raw);
  recordJsTaskDuration(Date.now() - jsStart);

  if (isJson) {
    await yieldParseFrame();
    checkAborted();
    const t0 = Date.now();
    const stories = parseJsonFeed(trimmed, source).slice(0, maxEntries);
    const dt = Date.now() - t0;
    recordJsTaskDuration(dt);
    recordParseMetric(Date.now() - startedAt, 'js-fallback');
    return stories;
  }

  const sanitizeStart = Date.now();
  const sanitized = sanitizeXmlFeed(trimmed);
  recordJsTaskDuration(Date.now() - sanitizeStart);
  await yieldParseFrame();
  checkAborted();

  const parseStart = Date.now();
  const { xml, entries, looseFallback, isValidXml } = parseXmlDocument(sanitized, source);
  recordJsTaskDuration(Date.now() - parseStart);
  if (looseFallback) {
    recordParseMetric(Date.now() - startedAt, 'js-fallback');
    return looseFallback.slice(0, maxEntries);
  }

  const slice = (entries ?? []).slice(0, maxEntries);
  const stories: Story[] = [];
  const CHUNK_SIZE = 6;
  for (let i = 0; i < slice.length; i++) {
    if (i > 0 && i % CHUNK_SIZE === 0) {
      await yieldParseFrame();
      checkAborted();
    }
    const mapped = mapFeedEntry(slice[i], source);
    if (mapped) stories.push(mapped);
  }

  if (
    stories.length === 0 &&
    (!isValidXml ||
      (slice.length > 0 && (!source.relevance || XMLValidator.validate(xml) !== true)))
  ) {
    await yieldParseFrame();
    checkAborted();
    const looseStart = Date.now();
    const loose = parseLooseXmlFeed(xml, source);
    recordJsTaskDuration(Date.now() - looseStart);
    if (loose.length > 0) {
      recordParseMetric(Date.now() - startedAt, 'js-fallback');
      return loose.slice(0, maxEntries);
    }
  }
  recordParseMetric(Date.now() - startedAt, 'js-fallback');
  return stories;
}
const stop = new Set([
  'the',
  'a',
  'an',
  'to',
  'of',
  'is',
  'for',
  'on',
  'and',
  'by',
  'with',
  'from',
  'in',
  'at',
  'its',
  'this',
  'new',
]);
const tokens = (title: string) =>
  new Set(
    title
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu)
      ?.filter((word) => !stop.has(word)) ?? [],
  );
const quality = (s: Story) =>
  (s.official ? 3 : 0) +
  (s.image ? 1 : 0) +
  (s.date ? 1 : 0) +
  Math.min(5, (s.body || s.summary).length / 500);
const FUTURE_SKEW_MS = 60 * 60 * 1000;
export function compareStories(a: Story, b: Story, now = Date.now()) {
  const maxAllowed = now + FUTURE_SKEW_MS;
  const rankBucket = (d: number | null) => {
    if (d === null || !Number.isFinite(d)) return 0;
    return d > maxAllowed ? 1 : 2;
  };
  const bucketDiff = rankBucket(b.date) - rankBucket(a.date);
  if (bucketDiff !== 0) return bucketDiff;
  const dateDiff = (b.date ?? Number.NEGATIVE_INFINITY) - (a.date ?? Number.NEGATIVE_INFINITY);
  if (Number.isFinite(dateDiff) && dateDiff !== 0) return dateDiff;
  return a.source.localeCompare(b.source) || a.url.localeCompare(b.url);
}
export function rankStories(items: Story[]) {
  const unique: Story[] = [];
  const sorted = [...items].sort(
    (a, b) =>
      quality(b) - quality(a) ||
      (b.date ?? 0) - (a.date ?? 0) ||
      a.source.localeCompare(b.source) ||
      a.url.localeCompare(b.url),
  );
  const seenUrls = new Set<string>();
  const byDay = new Map<number, { date: number; words: Set<string> }[]>();
  for (const item of sorted) {
    const key = canonicalStoryUrl(item.url);
    if (seenUrls.has(key)) continue;
    seenUrls.add(key);
    if (item.date === null) {
      unique.push(item);
      continue;
    }
    const date = item.date;
    const day = Math.floor(date / DAY);
    const words = tokens(item.title);
    let duplicate = false;
    for (let i = day - 4; i <= day + 4 && !duplicate; i++) {
      duplicate = (byDay.get(i) ?? []).some((other) => {
        if (Math.abs(date - other.date) > 4 * DAY) return false;
        const needed = Math.max(4, Math.ceil(Math.max(words.size, other.words.size) * 0.75));
        if (Math.min(words.size, other.words.size) < needed) return false;
        let overlap = 0;
        for (const token of words) if (other.words.has(token) && ++overlap >= needed) return true;
        return false;
      });
    }
    if (duplicate) continue;
    const group = byDay.get(day) ?? [];
    if (!byDay.has(day)) byDay.set(day, group);
    group.push({ date, words });
    unique.push(item);
  }
  return unique.sort(compareStories);
}
export type Filters = {
  query: string;
  publisher: string;
  kind: string;
  days: number;
  topic: string;
};
export function matches(story: Story, filter: Filters, topic?: RegExp, now = Date.now()) {
  const text = `${story.title} ${story.summary} ${story.body}`;
  return (
    (!filter.publisher || filter.publisher === story.source) &&
    (!filter.kind || story.official === (filter.kind === 'official')) &&
    (!filter.days ||
      (story.date !== null &&
        story.date >= now - filter.days * DAY &&
        story.date <= now + FUTURE_SKEW_MS)) &&
    (!topic || topic.test(text)) &&
    (!filter.query.trim() ||
      `${story.source} ${text}`.toLowerCase().includes(filter.query.trim().toLowerCase()))
  );
}
