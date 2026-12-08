import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { decodeHTML } from 'entities';
import { z } from 'zod';
import type { Source } from './sources';
import { URL } from './urls';

export const storySchema = z.object({
  id: z.string(),
  title: z.string(),
  summary: z.string(),
  body: z.string(),
  date: z.number().nullable(),
  image: z.string().optional(),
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
const str = (x: unknown): string =>
  typeof x === 'string' ? x : typeof node(x)['#text'] === 'string' ? String(node(x)['#text']) : '';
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
      const remove: string[] = [];
      url.searchParams.forEach((_, key) => {
        if (/^utm_|^(fbclid|gclid|mc_cid|mc_eid)$/i.test(key)) remove.push(key);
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
  stopNodes: ['*.content', '*.content:encoded', '*.description', '*.summary'],
});
const decoded = (x: unknown) => {
  const text = str(x).trim();
  return text.startsWith('<![CDATA[') && text.endsWith(']]>')
    ? text.slice(9, -3)
    : text.startsWith('<')
      ? text
      : decodeHTML(text);
};
export function parseFeed(xml: string, source: Source): Story[] {
  xml = xml.replace(/^\uFEFF/, '').trim();
  if (
    xml.length > 5_000_000 ||
    /<!DOCTYPE|<!ENTITY/i.test(xml) ||
    XMLValidator.validate(xml) !== true
  )
    throw new Error('Invalid feed');
  const root = node(parser.parse(xml));
  const rss = node(root.rss);
  const rdf = node(root['rdf:RDF']);
  if (!rss.channel && !('feed' in root) && !rdf.channel) throw new Error('Not an RSS or Atom feed');
  return array(node(rss.channel).item ?? node(root.feed).entry ?? rdf.item)
    .slice(0, 120)
    .flatMap((entry) => {
      const item = node(entry);
      const link = array(item.link).find(
        (l) => typeof l === 'string' || !node(l)['@_rel'] || node(l)['@_rel'] === 'alternate',
      );
      const atomLink = array(item['atom:link']).find(
        (l) => typeof l === 'string' || !node(l)['@_rel'] || node(l)['@_rel'] === 'alternate',
      );
      const url = httpUrl(
        decodeHTML(
          str(link) ||
            str(node(link)['@_href']) ||
            str(atomLink) ||
            str(node(atomLink)['@_href']) ||
            str(item.guid) ||
            str(item.id),
        ),
        source.site,
        true,
      );
      const title = plain(decoded(item.title));
      const summaryHtml = decoded(
        item.description ?? item.summary ?? node(item['media:group'])['media:description'],
      );
      const bodyHtml = decoded(item['content:encoded'] ?? item.content);
      const body = plain(bodyHtml);
      const summary = plain(summaryHtml);
      const categories = array(item.category)
        .map((c) => str(c) || str(node(c)['@_term']) || str(node(c)['@_label']))
        .join(' ');
      if (
        !url ||
        !title ||
        (source.relevance &&
          !/\byoutube\b|\byoutubers?\b|creator economy/i.test(
            `${title} ${summary} ${body} ${categories}`,
          ))
      )
        return [];
      const media = node(item['media:group']);
      const mediaContent = [...array(item['media:content']), ...array(media['media:content'])];
      const image =
        [
          ...array(item['media:thumbnail']),
          ...array(media['media:thumbnail']),
          ...mediaContent.flatMap((m) => array(node(m)['media:thumbnail'])),
          ...mediaContent,
          ...array(item.enclosure),
        ]
          .flatMap((m) => {
            const o = node(m),
              raw = str(o['@_url']),
              type = str(o['@_type']);
            if ((type && !type.startsWith('image/')) || o['@_medium'] === 'video') return [];
            return [httpUrl(decodeHTML(raw), url)];
          })
          .find(Boolean) ??
        httpUrl(
          decodeHTML(
            str(node(item.image).url) ||
              str(node(item['itunes:image'])['@_href']) ||
              (bodyHtml + summaryHtml).match(/<img\b[^>]*\b(?:src|data-src)=["']([^"']+)/i)?.[1] ||
              '',
          ),
          url,
        );
      const timestamp = Date.parse(
        str(item.pubDate ?? item.published ?? item['dc:date'] ?? item.updated),
      );
      return [
        {
          id: url,
          title,
          summary: summary || body.split(/\n+/)[0] || '',
          body,
          date: Number.isFinite(timestamp) ? timestamp : null,
          image,
          source: source.name,
          official: source.official,
          url,
          publisher: source.site,
        },
      ];
    });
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
export function rankStories(items: Story[]) {
  const unique: Story[] = [];
  const sorted = [...items].sort(
    (a, b) => quality(b) - quality(a) || (b.date ?? 0) - (a.date ?? 0),
  );
  const seenUrls = new Set<string>();
  const byDay = new Map<number, { date: number; words: Set<string> }[]>();
  for (const item of sorted) {
    const key = item.url.split('#')[0];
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
  return unique.sort((a, b) => (b.date ?? 0) - (a.date ?? 0));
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
      (story.date !== null && story.date >= now - filter.days * DAY && story.date <= now)) &&
    (!topic || topic.test(text)) &&
    (!filter.query.trim() ||
      `${story.source} ${text}`.toLowerCase().includes(filter.query.trim().toLowerCase()))
  );
}
