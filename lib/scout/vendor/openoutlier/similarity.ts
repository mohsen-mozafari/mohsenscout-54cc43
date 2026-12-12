/** Upstream source: https://github.com/theograe/open-outlier/tree/84e4e1fdfe5a9b15009a958cb99d8bfecfc696ce/packages/core/src/similarity.ts */
import { tokenizeTitle } from "./ai";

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

export function titleFormat(title: string): string {
  if (/^\d+/.test(title)) {
    return "number-led";
  }
  if (title.includes("?")) {
    return "question";
  }
  if (/how /i.test(title)) {
    return "how-to";
  }
  if (/I /i.test(title)) {
    return "personal-story";
  }
  return "statement";
}
