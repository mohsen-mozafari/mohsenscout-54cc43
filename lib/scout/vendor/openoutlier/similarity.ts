import { tokenizeTitle } from './ai';

export function similarityScore(left: string, right: string): number {
  const leftTokens = new Set(tokenizeTitle(left));
  const rightTokens = new Set(tokenizeTitle(right));

  if (leftTokens.size === 0 || rightTokens.size === 0) {
    return 0;
  }

  let overlap = 0;
  for (const token of leftTokens) {
    if (rightTokens.has(token)) {
      overlap += 1;
    }
  }

  return overlap / new Set([...leftTokens, ...rightTokens]).size;
}

export type TitleFormat = 'number-led' | 'question' | 'how-to' | 'personal-story' | 'statement';

export function titleFormat(title: string): TitleFormat {
  const trimmed = title.trimStart();
  if (/^[\d۰-۹٠-٩]+/.test(trimmed)) {
    return 'number-led';
  }
  if (trimmed.includes('?') || trimmed.includes('؟')) {
    return 'question';
  }
  if (/(?:\bhow(?:\s+to)?\b|(?:^|\s)(?:چگونه|چطور|آموزش|راهنمای)(?:\s|$))/iu.test(trimmed)) {
    return 'how-to';
  }
  if (/\bI(?:\s|['’]m\b)/i.test(trimmed)) {
    return 'personal-story';
  }
  return 'statement';
}
