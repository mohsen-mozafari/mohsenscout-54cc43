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
  if (
    /^[\d۰-۹٠-٩]+/.test(trimmed) ||
    /\b(?:top|best)\s+\d+\b/i.test(trimmed) ||
    /(?:^|\s)[\d۰-۹٠-٩]+\s+(?:راز|نکته|کشف|واقعیت|چیز|دلیل|روش|راه)(?:\s|$)/u.test(trimmed)
  ) {
    return 'number-led';
  }
  if (trimmed.includes('?') || trimmed.includes('؟')) {
    return 'question';
  }
  if (/(?:\bhow(?:\s+to)?\b|(?:^|\s)(?:چگونه|چطور|آموزش|راهنمای)(?:\s|$))/iu.test(trimmed)) {
    return 'how-to';
  }
  if (
    /\bI(?:\s|['’](?:m|ve|d|ll)\b)/i.test(trimmed) ||
    /\b(?:my\s+\w+|we\s+tried)\b/i.test(trimmed) ||
    /(?:^|\s)(?:من|تجربه\s+من|سفر\s+من|داستان\s+من)(?:\s|$)/u.test(trimmed)
  ) {
    return 'personal-story';
  }
  return 'statement';
}
