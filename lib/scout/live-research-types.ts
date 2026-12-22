import type { GlossaryEntry, ItemAnnotation, ResearchProject } from './research-utils';
import type { Story } from './feed';
import { normalizeResearchText, tokenizeTitle } from './vendor/openoutlier/ai';
import type { Video } from './youtube';

export type LiveResearchStage =
  | 'query'
  | 'news'
  | 'articles'
  | 'youtube'
  | 'transcripts'
  | 'channel'
  | 'done';

export interface LiveResearchProgress {
  stage: LiveResearchStage;
  messageFa: string;
  progressPct: number;
}

export interface LiveResearchSummary {
  topicQuery: string;
  liveNewsCount: number;
  fullArticlesCount: number;
  radarVideoCount: number;
  pythonRowCount: number;
  transcriptCount: number;
  chapterVideoCount: number;
  commentVideoCount: number;
  channelAnalyzedTitle: string;
  searchCallsSpent: number;
  generalUnitsSpent: number;
  completedAt: number;
  warnings: string[];
}

const PERSIAN_SCRIPT_RE = /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

/**
 * Pure helper that builds clean English search terms from project title, custom focus,
 * glossary entries, and linked story/video titles.
 */
export function deriveEnglishSeedTerms(params: {
  project: ResearchProject;
  stories: Story[];
  videos: Video[];
  annotations: Record<string, ItemAnnotation>;
  glossary?: GlossaryEntry[];
  customFocus?: string;
}): { seedQuery: string; needsOnlineTranslation: boolean; rawPersianInput: string } {
  const { project, stories, videos, annotations, glossary = [], customFocus = '' } = params;
  const primaryText = [project.name, project.description ?? '', customFocus].join(' ').trim();
  const normPrimary = normalizeResearchText(primaryText);
  const englishWords: string[] = [];
  const seen = new Set<string>();

  const pushTerm = (term: string) => {
    const clean = term
      .replace(/[^\w\s-]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    englishWords.push(clean);
  };

  for (const entry of glossary) {
    const src = entry.source.trim();
    const tgt = entry.target.trim();
    if (!src || !tgt) continue;
    const normSrc = normalizeResearchText(src);
    const normTgt = normalizeResearchText(tgt);
    if ((normSrc && normPrimary.includes(normSrc)) || (normTgt && normPrimary.includes(normTgt))) {
      pushTerm(src);
    }
  }

  const latinMatches = primaryText.match(/[A-Za-z][A-Za-z0-9'-]{1,28}(?:\s+\d{1,4})?/g) ?? [];
  for (const match of latinMatches) {
    pushTerm(match);
  }

  if (englishWords.length < 2) {
    const linkedTitles = [...stories.map((s) => s.title), ...videos.map((v) => v.title)].join(' ');
    for (const tok of tokenizeTitle(linkedTitles)) {
      if (/^[a-z0-9]{3,}$/i.test(tok)) {
        pushTerm(tok);
      }
      if (englishWords.length >= 6) break;
    }
    const extraAnn = stories
      .map((s) => annotations[`story:${s.id}`]?.note ?? '')
      .concat(videos.map((v) => annotations[`video:${v.id}`]?.note ?? ''))
      .join(' ');
    const annLatin = extraAnn.match(/[A-Za-z][A-Za-z0-9-]{2,20}/g) ?? [];
    for (const m of annLatin) {
      if (englishWords.length >= 6) break;
      pushTerm(m);
    }
  }

  const hasPersianPrimary = PERSIAN_SCRIPT_RE.test(primaryText);
  const seedQuery = englishWords.slice(0, 6).join(' ').trim();
  const needsOnlineTranslation = hasPersianPrimary && englishWords.length < 2;

  return {
    seedQuery,
    needsOnlineTranslation,
    rawPersianInput: [project.name, customFocus]
      .filter((s) => s.trim())
      .join(' — ')
      .slice(0, 140),
  };
}

const QUERY_STOPWORDS = new Set([
  'the',
  'a',
  'an',
  'of',
  'in',
  'on',
  'at',
  'to',
  'for',
  'from',
  'by',
  'with',
  'and',
  'or',
  'is',
  'are',
  'about',
  'into',
  'between',
]);

export function finalizeSearchQuery(raw: string): string {
  const cleaned = raw
    .replace(/[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/g, ' ')
    .replace(/[^\w\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const rawWords = cleaned.split(' ').filter(Boolean);
  const seen = new Set<string>();
  const deduped: string[] = [];
  for (const word of rawWords) {
    const key = word.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(word);
  }
  const contentWords = deduped.filter((w) => !QUERY_STOPWORDS.has(w.toLowerCase()));
  const chosen = contentWords.length >= 2 ? contentWords : deduped;
  return chosen.slice(0, 7).join(' ');
}

/**
 * Checks whether two topic queries refer to closely overlapping research subjects
 * (prevents loose single-word collisions across unrelated Radar/Python scans).
 */
export function sameTopicRecent(a: string, b: string): boolean {
  const tokA = new Set(tokenizeTitle(a));
  const tokB = new Set(tokenizeTitle(b));
  if (tokA.size === 0 || tokB.size === 0) return false;
  let shared = 0;
  for (const t of tokA) {
    if (tokB.has(t)) shared += 1;
  }
  const smaller = Math.min(tokA.size, tokB.size);
  if (smaller === 1) return shared === 1;
  return shared >= 2 && shared / smaller >= 0.6;
}

export function isGoogleNewsWrapperUrl(url: string): boolean {
  return /^https?:\/\/news\.google\.com\/rss\/articles\//i.test(url.trim());
}

export function isArxivUrl(url: string): boolean {
  return /^https?:\/\/(?:export\.)?arxiv\.org\//i.test(url.trim());
}

/**
 * Formats a multi-word research query for arXiv's Atom API using explicit AND clauses
 * so unrelated preprints that match only one word are filtered out.
 */
export function buildArxivSearchQuery(topicQuery: string): string {
  const tokens = topicQuery
    .replace(/[^\w\s-]/g, ' ')
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
  const unique = [...new Set(tokens.map((t) => t.toLowerCase()))].slice(0, 4);
  if (unique.length === 0) return '';
  if (unique.length === 1) return `all:${encodeURIComponent(unique[0] ?? '')}`;
  return unique.map((t) => `all:${encodeURIComponent(t)}`).join('+AND+');
}
