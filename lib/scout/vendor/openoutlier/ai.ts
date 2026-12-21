export const RESEARCH_STOPWORDS = new Set([
  // Common English stopwords
  'the',
  'and',
  'for',
  'are',
  'but',
  'not',
  'you',
  'your',
  'all',
  'can',
  'had',
  'her',
  'was',
  'one',
  'our',
  'out',
  'get',
  'got',
  'has',
  'him',
  'his',
  'how',
  'why',
  'who',
  'when',
  'where',
  'which',
  'what',
  'will',
  'with',
  'from',
  'that',
  'this',
  'these',
  'those',
  'they',
  'them',
  'their',
  'been',
  'into',
  'just',
  'like',
  'made',
  'more',
  'than',
  'about',
  'after',
  'before',
  'does',
  'did',
  'yes',
  'its',
  'over',
  'under',
  'also',
  'only',
  'very',
  'video',
  'youtube',
  'shorts',
  // Common Persian stopwords (normalized without Arabic yeh/kaf or diacritics)
  'است',
  'هست',
  'نیست',
  'برای',
  'درباره',
  'چگونه',
  'چطور',
  'چرا',
  'وقتی',
  'کجا',
  'باید',
  'نباید',
  'ویدیو',
  'ویدیوی',
  'یوتیوب',
  'این',
  'آن',
  'های',
  'هایی',
  'شده',
  'شود',
  'کند',
  'کنند',
  'کرد',
  'کرده',
  'بود',
  'ولی',
  'اما',
  'اگر',
  'روی',
  'زیر',
  'بین',
  'پیش',
  'همه',
  'هیچ',
  'چند',
  'خیلی',
  'بسیار',
  'فقط',
  'حتی',
  'مثل',
  'مانند',
  'توسط',
  'بدون',
  'داشت',
  'دارد',
  'دارند',
  'میشود',
  'میکند',
  'می‌شود',
  'می‌کند',
  'می‌کنند',
  'میکنند',
  'باشد',
  'باشند',
  'استفاده',
]);

const ARABIC_DIACRITICS = /[\u064b-\u065f\u0670\u0640]/g;

/** Normalizes casing and Arabic/Persian character variants for consistent matching. */
export function normalizeResearchText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u064a\u0649]/g, '\u06cc')
    .replace(/\u0643/g, '\u06a9')
    .replace(/\u0629/g, '\u0647')
    .replace(ARABIC_DIACRITICS, '');
}

function isResearchStopword(token: string): boolean {
  if (RESEARCH_STOPWORDS.has(token)) return true;
  if (token.includes('\u200c')) {
    return RESEARCH_STOPWORDS.has(token.replace(/\u200c/g, ''));
  }
  return false;
}

export function tokenizeTitle(title: string): string[] {
  return normalizeResearchText(title)
    .replace(/[^\p{L}\p{M}\p{N}\u200c\s]+/gu, ' ')
    .split(/\s+/)
    .map((token) => token.replace(/^\u200c+|\u200c+$/g, ''))
    .filter((token) => token.length >= 3)
    .filter((token) => !isResearchStopword(token));
}

export interface PatternOptions {
  /** Exclude tokens that match the user's own search query so patterns surface new hooks. */
  excludeQuery?: string;
  limit?: number;
}

export function summarizePatterns(
  videos: Array<{ title: string }>,
  options?: PatternOptions,
): string[] {
  const excluded = new Set(options?.excludeQuery ? tokenizeTitle(options.excludeQuery) : []);
  const limit = Math.max(1, options?.limit ?? 8);
  const counts = new Map<string, number>();

  for (const video of videos) {
    const seenInTitle = new Set<string>();
    for (const token of tokenizeTitle(video.title)) {
      if (excluded.has(token) || seenInTitle.has(token)) continue;
      seenInTitle.add(token);
      counts.set(token, (counts.get(token) ?? 0) + 1);
    }
  }

  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([token]) => token);
}

/** Extracts recurring 2-word phrases (bigrams) appearing in at least two distinct titles. */
export function summarizePhrases(
  videos: Array<{ title: string }>,
  options?: PatternOptions,
): string[] {
  const excludedPhrase = options?.excludeQuery ? tokenizeTitle(options.excludeQuery).join(' ') : '';
  const limit = Math.max(1, options?.limit ?? 6);
  const counts = new Map<string, number>();

  for (const video of videos) {
    const tokens = tokenizeTitle(video.title);
    const seenInTitle = new Set<string>();
    for (let i = 0; i < tokens.length - 1; i += 1) {
      const first = tokens[i];
      const second = tokens[i + 1];
      if (!first || !second || first === second) continue;
      const phrase = `${first} ${second}`;
      if (excludedPhrase && phrase === excludedPhrase) continue;
      if (seenInTitle.has(phrase)) continue;
      seenInTitle.add(phrase);
      counts.set(phrase, (counts.get(phrase) ?? 0) + 1);
    }
  }

  return [...counts.entries()]
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([phrase]) => phrase);
}
