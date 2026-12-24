import { XMLParser } from 'fast-xml-parser';

/**
 * Pure, keyless live primary-science & space news discovery engine.
 *
 * Queries three free, authoritative public APIs in parallel (zero API keys, zero YouTube quota):
 *   1. Spaceflight News API v4 (SNAPI): recent NASA/ESA/JPL/spaceflight articles
 *   2. arXiv API (cat:astro-ph*): recent astrophysics preprints (Atom XML via fast-xml-parser)
 *   3. OpenAlex Works API (C1276947 Astrophysics): high-impact peer-reviewed papers with DOI & abstract
 *
 * Zero React Native / Expo imports so unit tests run directly in Node.
 */

export type ScienceEvidenceStatus =
  | 'preprint'
  | 'journal_article'
  | 'institutional_release'
  | 'news_outlet';

export interface ScienceArticleItem {
  id: string;
  title: string;
  source: string;
  official: boolean;
  publishedAt?: string;
  url: string;
  summary: string;
  provider: 'snapi';
  evidenceStatus?: ScienceEvidenceStatus;
  retrievedAt?: string;
}

export interface SciencePaperItem {
  id: string;
  title: string;
  source: string;
  publishedAt?: string;
  url: string;
  doi?: string;
  authors: string[];
  citedByCount?: number;
  abstractSnippet: string;
  provider: 'arxiv' | 'openalex';
  isPreprint?: boolean;
  peerReviewed?: boolean;
  evidenceStatus?: ScienceEvidenceStatus;
  retrievedAt?: string;
}

export interface ScienceSearchResult {
  newsQuery: string;
  paperQuery: string;
  articles: ScienceArticleItem[];
  papers: SciencePaperItem[];
  errors: string[];
  retrievedAt?: string;
}

export interface ScienceSearchParams {
  newsQuery: string;
  paperQuery?: string;
  maxArticles?: number;
  maxPapersPerSource?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

const SNAPI_ENDPOINT = 'https://api.spaceflightnewsapi.net/v4/articles/';
const ARXIV_ENDPOINT = 'https://export.arxiv.org/api/query';
const OPENALEX_ENDPOINT = 'https://api.openalex.org/works';
const OPENALEX_ASTROPHYSICS_CONCEPT = 'C1276947';
const DEFAULT_TIMEOUT_MS = 12_000;

const OFFICIAL_HOST_RE =
  /(?:^|\.)(?:nasa\.gov|esa\.int|stsci\.edu|webbtelescope\.org|hubblesite\.org|jaxa\.jp|asc-csa\.gc\.ca|cern\.ch|eso\.org|noirlab\.edu|noaa\.gov|dlr\.de|isro\.gov\.in|cnes\.fr)$/i;
const OFFICIAL_SOURCE_NAME_RE =
  /^(?:nasa|esa|jpl|stsci|jaxa|csa|cern|eso|noirlab|noaa|dlr|isro|cnes)(?:\b|\s|$)/i;

function isOfficialInstitution(sourceName: string, articleUrl: string): boolean {
  if (OFFICIAL_SOURCE_NAME_RE.test(sourceName.trim())) return true;
  try {
    const parsed = new URL(articleUrl.trim());
    return OFFICIAL_HOST_RE.test(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

const xmlParser = new XMLParser({
  ignoreAttributes: false,
  parseTagValue: false,
  processEntities: false,
});

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function asStr(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return '';
}

function decodeBasicXmlEntities(input: string): string {
  return input
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function cleanSnippet(raw: string, maxLen = 280): string {
  const cleaned = decodeBasicXmlEntities(raw)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  const sliced = cleaned.slice(0, maxLen);
  const lastSpace = sliced.lastIndexOf(' ');
  return `${(lastSpace > maxLen * 0.6 ? sliced.slice(0, lastSpace) : sliced).trim()}…`;
}

function isSafePublicHttpUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (!host || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) {
      return false;
    }
    if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
      const parts = host.split('.').map(Number);
      if (
        parts[0] === 10 ||
        parts[0] === 127 ||
        (parts[0] === 169 && parts[1] === 254) ||
        (parts[0] === 192 && parts[1] === 168) ||
        (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31)
      ) {
        return false;
      }
    }
    if (host === '::1' || host.startsWith('fc') || host.startsWith('fd')) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function sanitizeQueryWords(raw: string, maxWords = 6): string {
  return raw
    .replace(/[^\p{L}\p{N}\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter((w) => w.length >= 2)
    .slice(0, maxWords)
    .join(' ');
}

function buildArxivSearchQuery(query: string): string {
  const words = sanitizeQueryWords(query, 4)
    .split(' ')
    .map((w) => w.replace(/[^a-zA-Z0-9-]/g, ''))
    .filter((w) => w.length >= 2);
  if (words.length === 0) return 'cat:astro-ph*';
  const terms = words.map((w) => `all:${w}`).join('+AND+');
  return `cat:astro-ph*+AND+(${terms})`;
}

function normalizeTitleKey(title: string): string {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function createTimedSignal(
  callerSignal: AbortSignal | undefined,
  timeoutMs: number,
): { signal: AbortSignal; dispose: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  if (callerSignal) {
    if (callerSignal.aborted) {
      clearTimeout(timer);
      controller.abort();
    } else {
      callerSignal.addEventListener('abort', onAbort, { once: true });
    }
  }
  return {
    signal: controller.signal,
    dispose: () => {
      clearTimeout(timer);
      callerSignal?.removeEventListener('abort', onAbort);
    },
  };
}

/**
 * Reconstructs readable abstract text from OpenAlex's `abstract_inverted_index`.
 */
export function reconstructOpenAlexAbstract(inverted: unknown, maxLen = 280): string {
  if (!isPlainRecord(inverted)) return '';
  const positioned: Array<{ pos: number; word: string }> = [];
  for (const [word, rawPositions] of Object.entries(inverted)) {
    if (!Array.isArray(rawPositions)) continue;
    for (const p of rawPositions) {
      if (typeof p === 'number' && Number.isFinite(p) && p >= 0 && p < 220) {
        positioned.push({ pos: p, word });
      }
    }
  }
  if (positioned.length === 0) return '';
  positioned.sort((a, b) => a.pos - b.pos);
  const text = positioned.map((item) => item.word).join(' ');
  return cleanSnippet(text, maxLen);
}

async function fetchSnapiArticles(
  query: string,
  limit: number,
  timeoutMs: number,
  callerSignal: AbortSignal | undefined,
  fetchImpl: typeof fetch,
): Promise<ScienceArticleItem[]> {
  const cleanQ = sanitizeQueryWords(query, 6);
  const url = `${SNAPI_ENDPOINT}?search=${encodeURIComponent(cleanQ)}&limit=${encodeURIComponent(String(limit))}&ordering=-published_at`;
  const timed = createTimedSignal(callerSignal, timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: timed.signal,
    });
    if (!res.ok) throw new Error(`SNAPI HTTP ${res.status}`);
    const payload: unknown = await res.json();
    const results = isPlainRecord(payload) && Array.isArray(payload.results) ? payload.results : [];
    const items: ScienceArticleItem[] = [];
    for (const raw of results) {
      if (!isPlainRecord(raw)) continue;
      const title = cleanSnippet(asStr(raw.title), 180);
      const articleUrl = asStr(raw.url).trim();
      if (!title || !isSafePublicHttpUrl(articleUrl)) continue;
      const source = asStr(raw.news_site).trim() || 'Spaceflight News';
      const publishedAt = asStr(raw.published_at).trim().slice(0, 10) || undefined;
      const summary = cleanSnippet(asStr(raw.summary), 260);
      const official = isOfficialInstitution(source, articleUrl);
      items.push({
        id: `snapi:${asStr(raw.id) || articleUrl}`,
        title,
        source,
        official,
        publishedAt,
        url: articleUrl,
        summary,
        provider: 'snapi',
        evidenceStatus: official ? 'institutional_release' : 'news_outlet',
      });
    }
    return items;
  } finally {
    timed.dispose();
  }
}

async function fetchArxivPapers(
  query: string,
  limit: number,
  timeoutMs: number,
  callerSignal: AbortSignal | undefined,
  fetchImpl: typeof fetch,
): Promise<SciencePaperItem[]> {
  const searchExpr = buildArxivSearchQuery(query);
  const url = `${ARXIV_ENDPOINT}?search_query=${searchExpr}&max_results=${encodeURIComponent(String(limit))}&sortBy=submittedDate&sortOrder=descending`;
  const timed = createTimedSignal(callerSignal, timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/atom+xml, application/xml, text/xml' },
      signal: timed.signal,
    });
    if (!res.ok) throw new Error(`arXiv HTTP ${res.status}`);
    const xml = await res.text();
    if (!xml.trim()) return [];
    const parsed: unknown = xmlParser.parse(xml);
    const feed = isPlainRecord(parsed) && isPlainRecord(parsed.feed) ? parsed.feed : null;
    if (!feed || !feed.entry) return [];
    const entries = Array.isArray(feed.entry) ? feed.entry : [feed.entry];
    const papers: SciencePaperItem[] = [];
    for (const raw of entries) {
      if (!isPlainRecord(raw)) continue;
      const title = cleanSnippet(asStr(raw.title), 200);
      const rawId = asStr(raw.id).trim().replace(/^http:\/\//i, 'https://');
      if (!title || !isSafePublicHttpUrl(rawId)) continue;
      const rawAuthors = raw.author
        ? Array.isArray(raw.author)
          ? raw.author
          : [raw.author]
        : [];
      const authors: string[] = [];
      for (const a of rawAuthors.slice(0, 3)) {
        if (isPlainRecord(a) && asStr(a.name).trim()) {
          authors.push(asStr(a.name).trim());
        }
      }
      const publishedAt = asStr(raw.published).trim().slice(0, 10) || undefined;
      const abstractSnippet = cleanSnippet(asStr(raw.summary), 280);
      const idSlug = rawId.split('/abs/').pop() || rawId;
      papers.push({
        id: `arxiv:${idSlug}`,
        title,
        source: 'arXiv Preprint (astro-ph)',
        publishedAt,
        url: rawId,
        authors,
        abstractSnippet,
        provider: 'arxiv',
        isPreprint: true,
        peerReviewed: false,
        evidenceStatus: 'preprint',
      });
    }
    return papers;
  } finally {
    timed.dispose();
  }
}

async function fetchOpenAlexPapers(
  query: string,
  limit: number,
  timeoutMs: number,
  callerSignal: AbortSignal | undefined,
  fetchImpl: typeof fetch,
): Promise<SciencePaperItem[]> {
  const cleanQ = sanitizeQueryWords(query, 6);
  const url = `${OPENALEX_ENDPOINT}?search=${encodeURIComponent(cleanQ)}&filter=concepts.id:${OPENALEX_ASTROPHYSICS_CONCEPT}&sort=cited_by_count:desc&per_page=${encodeURIComponent(String(limit))}`;
  const timed = createTimedSignal(callerSignal, timeoutMs);
  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: timed.signal,
    });
    if (!res.ok) throw new Error(`OpenAlex HTTP ${res.status}`);
    const payload: unknown = await res.json();
    const results = isPlainRecord(payload) && Array.isArray(payload.results) ? payload.results : [];
    const papers: SciencePaperItem[] = [];
    for (const raw of results) {
      if (!isPlainRecord(raw)) continue;
      const title = cleanSnippet(asStr(raw.title ?? raw.display_name), 200);
      if (!title) continue;
      const rawDoi = asStr(raw.doi).trim();
      const primaryLoc = isPlainRecord(raw.primary_location) ? raw.primary_location : null;
      const landingUrl = primaryLoc ? asStr(primaryLoc.landing_page_url).trim() : '';
      const candidateUrl = rawDoi || landingUrl || asStr(raw.id).trim();
      if (!isSafePublicHttpUrl(candidateUrl)) continue;
      const sourceObj =
        primaryLoc && isPlainRecord(primaryLoc.source) ? primaryLoc.source : null;
      const sourceName =
        (sourceObj ? asStr(sourceObj.display_name).trim() : '') || 'OpenAlex Astrophysics';
      const publishedAt =
        asStr(raw.publication_date).trim().slice(0, 10) ||
        (asStr(raw.publication_year).trim() || undefined);
      const citedByCount =
        typeof raw.cited_by_count === 'number' && Number.isFinite(raw.cited_by_count)
          ? Math.max(0, Math.round(raw.cited_by_count))
          : undefined;
      const authorships = Array.isArray(raw.authorships) ? raw.authorships : [];
      const authors: string[] = [];
      for (const item of authorships.slice(0, 3)) {
        if (isPlainRecord(item) && isPlainRecord(item.author)) {
          const name = asStr(item.author.display_name).trim();
          if (name) authors.push(name);
        }
      }
      const abstractSnippet = reconstructOpenAlexAbstract(raw.abstract_inverted_index, 280);
      const sourceType = sourceObj ? asStr(sourceObj.type).trim().toLowerCase() : '';
      const isArxivSource =
        /arxiv/i.test(sourceName) || /arxiv\.org/i.test(candidateUrl) || sourceType === 'repository';
      const isJournal =
        !isArxivSource &&
        (sourceType === 'journal' ||
          /\b(?:journal|astrophysical|astronomy & astrophysics|monthly notices|nature|science|physical review|icarus)\b/i.test(
            sourceName,
          ));
      papers.push({
        id: `openalex:${asStr(raw.id) || candidateUrl}`,
        title,
        source: sourceName,
        publishedAt,
        url: candidateUrl,
        doi: rawDoi || undefined,
        authors,
        citedByCount,
        abstractSnippet,
        provider: 'openalex',
        isPreprint: isArxivSource,
        peerReviewed: isJournal,
        evidenceStatus: isJournal ? 'journal_article' : 'preprint',
      });
    }
    return papers;
  } finally {
    timed.dispose();
  }
}

/**
 * Concurrently searches Spaceflight News API v4, arXiv (astro-ph*), and OpenAlex (Astrophysics).
 * Resilient to partial outages: never throws if 1-2 providers fail, returning structured `errors[]`.
 */
export async function searchLiveScienceAndNews(
  params: ScienceSearchParams,
): Promise<ScienceSearchResult> {
  const newsQuery = params.newsQuery.trim();
  const paperQuery = (params.paperQuery?.trim() || newsQuery).trim();
  const maxArticles = Math.max(1, Math.min(12, Math.round(params.maxArticles ?? 8)));
  const maxPapers = Math.max(1, Math.min(10, Math.round(params.maxPapersPerSource ?? 6)));
  const timeoutMs = params.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const fetchImpl = params.fetchImpl ?? fetch;

  if (!newsQuery && !paperQuery) {
    return { newsQuery: '', paperQuery: '', articles: [], papers: [], errors: [] };
  }

  const settled = await Promise.allSettled([
    fetchSnapiArticles(newsQuery || paperQuery, maxArticles, timeoutMs, params.signal, fetchImpl),
    fetchArxivPapers(paperQuery || newsQuery, maxPapers, timeoutMs, params.signal, fetchImpl),
    fetchOpenAlexPapers(paperQuery || newsQuery, maxPapers, timeoutMs, params.signal, fetchImpl),
  ]);

  if (params.signal?.aborted) {
    const err = new Error('جستجوی منابع علمی لغو شد.');
    err.name = 'AbortError';
    throw err;
  }

  const errors: string[] = [];
  const rawArticles: ScienceArticleItem[] = [];
  const rawPapers: SciencePaperItem[] = [];

  const [snapiRes, arxivRes, openAlexRes] = settled;
  if (snapiRes.status === 'fulfilled') {
    rawArticles.push(...snapiRes.value);
  } else {
    errors.push(
      `SNAPI: ${snapiRes.reason instanceof Error ? snapiRes.reason.message : 'unavailable'}`,
    );
  }
  if (arxivRes.status === 'fulfilled') {
    rawPapers.push(...arxivRes.value);
  } else {
    errors.push(
      `arXiv: ${arxivRes.reason instanceof Error ? arxivRes.reason.message : 'unavailable'}`,
    );
  }
  if (openAlexRes.status === 'fulfilled') {
    rawPapers.push(...openAlexRes.value);
  } else {
    errors.push(
      `OpenAlex: ${openAlexRes.reason instanceof Error ? openAlexRes.reason.message : 'unavailable'}`,
    );
  }

  const seenUrls = new Set<string>();
  const seenTitles = new Set<string>();
  const articles: ScienceArticleItem[] = [];
  for (const a of rawArticles) {
    const uKey = a.url.toLowerCase();
    const tKey = normalizeTitleKey(a.title);
    if (seenUrls.has(uKey) || (tKey && seenTitles.has(tKey))) continue;
    seenUrls.add(uKey);
    if (tKey) seenTitles.add(tKey);
    articles.push(a);
  }

  const papers: SciencePaperItem[] = [];
  for (const p of rawPapers) {
    const uKey = p.url.toLowerCase();
    const tKey = normalizeTitleKey(p.title);
    if (seenUrls.has(uKey) || (tKey && seenTitles.has(tKey))) continue;
    seenUrls.add(uKey);
    if (tKey) seenTitles.add(tKey);
    papers.push(p);
  }

  const retrievedAt = new Date().toISOString();
  return {
    newsQuery,
    paperQuery,
    articles: articles.map((a) => ({ ...a, retrievedAt })),
    papers: papers.map((p) => ({ ...p, retrievedAt })),
    errors,
    retrievedAt,
  };
}
