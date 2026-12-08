export function splitForTranslation(text: string): string[] {
  return text.split(/(\n+)/).flatMap((paragraph) => {
    if (paragraph.length <= 750 || /^\s+$/.test(paragraph)) return [paragraph];
    const out: string[] = [];
    let remaining = paragraph;
    while (remaining.length > 750) {
      const window = remaining.slice(0, 750);
      const breaks = [...window.matchAll(/[.!?][”"']?\s+|\s+/g)];
      const sentence = breaks.findLast((m) => /^[.!?]/.test(m[0]) && m.index >= 250);
      const breakpoint = sentence ?? breaks.at(-1);
      const n =
        breakpoint && breakpoint.index >= 1
          ? breakpoint.index + breakpoint[0].trimEnd().length
          : /[\uD800-\uDBFF]/.test(window.at(-1) ?? '')
            ? 749
            : 750;
      out.push(remaining.slice(0, n));
      remaining = remaining.slice(n);
      const space = remaining.match(/^\s+/)?.[0];
      if (space) {
        out.push(space);
        remaining = remaining.slice(space.length);
      }
    }
    if (remaining) out.push(remaining);
    return out;
  });
}
