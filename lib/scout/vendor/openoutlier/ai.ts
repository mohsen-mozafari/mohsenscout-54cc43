const STOP_WORDS = new Set([
  'about',
  'after',
  'before',
  'from',
  'have',
  'into',
  'just',
  'like',
  'made',
  'more',
  'than',
  'that',
  'their',
  'them',
  'they',
  'this',
  'what',
  'when',
  'with',
  'your',
  'you',
  'how',
  'why',
  'video',
  'youtube',
  'برای',
  'درباره',
  'چگونه',
  'چطور',
  'ویدیو',
  'یوتیوب',
  'این',
  'است',
  'هست',
  'باید',
  'چرا',
]);

export function tokenizeTitle(title: string): string[] {
  return title
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\u200c\s]+/gu, ' ')
    .split(/\s+/)
    .map((token) => token.replace(/^\u200c+|\u200c+$/g, ''))
    .filter((token) => token.length >= 3)
    .filter((token) => !STOP_WORDS.has(token));
}

export function summarizePatterns(videos: Array<{ title: string }>): string[] {
  const counts = new Map<string, number>();

  for (const video of videos) {
    for (const token of tokenizeTitle(video.title)) {
      counts.set(token, (counts.get(token) ?? 0) + 1);
    }
  }

  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([token]) => token);
}
