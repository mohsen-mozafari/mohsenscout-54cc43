import {
  COSYVOICE_INSTRUCTIONS,
  INANIMATE_TRAGEDY_CONTEXT_RE,
  OUTPUT_DELIMITERS,
} from './channel-blueprint';

export type AuditSeverity = 'critical' | 'warning' | 'info';

const COSY_NON_SPOKEN_TAG_RE =
  /\[(?:breath|quick_breath|laughter|sigh|cough|hissing|vocalized-noise|lipsmack|clucking|noise)\]/gi;

const COSY_STRUCTURAL_STOP_RE =
  /^(?:===|-{3,}|\*{3,}|(?:[-*•]\s*|\*{1,2}|#{1,4}\s*)*(?:BOTTOM(?:\s*\([^)]+\))?\s*(?::|$)|TOP\s*\([^)]+\)\s*:?|Compact\s+Production\s+Card\b|Production\s+Card\b|SEO\s+Package\s*:)|#{1,4}\s*(?:SEO|BOTTOM|TOP|DESCRIPTION|TAGS|HASHTAGS|CHAPTERS|COMPACT\s+PRODUCTION\s+CARD|PRODUCTION\s+CARD)\b)/i;
const COSY_SOFT_FOOTER_LABEL_RE =
  /^(?:[-*•]\s*)?\*{0,2}(?:YouTube\s+Description|SEO\s+Description|Description|Chapters?|Tags?|Hashtags?|Pinned\s+Comment|Alternate\s+Titles?|Winning\s+Title|Title|Thumbnail(?:\s+Text|\s+Visual)?|AI\s+Disclosure|Evidence\s+Labels?|ESA\/Webb(?:\s+CC\s+BY\s+4\.0)?(?:\s+credit\s+check)?|Asset\s+Log)\*{0,2}\s*:/i;
const COSY_UNCONDITIONAL_FOOTER_LABEL_RE =
  /^(?:[-*•]\s*)?\*{0,2}(?:YouTube\s+Description|SEO\s+Description|Chapters?|Tags?|Hashtags?|Pinned\s+Comment|SEO\s+Package|AI\s+Disclosure|Evidence\s+Labels?|Asset\s+Log)\*{0,2}\s*:/i;
const COSY_CHAPTER_TIMESTAMP_STOP_RE = /^\d{1,2}:\d{2}(?::\d{2})?\s+\S+/;
const COSY_SPOKEN_CLOCK_LINE_RE =
  /^\d{1,2}:\d{2}(?::\d{2})?\s+(?:midnight|noon|am|pm|a\.m\.|p\.m\.|utc|gmt|est|edt|cst|cdt|mst|mdt|pst|pdt|cet|cest|ist|jst|o['’]?clock|in\s+the\s+(?:morning|afternoon|evening|night)|on\s+|at\s+|of\s+|the\s+|when\s+|after\s+|before\s+|every\s+|each\s+|is\s+|was\s+|were\s+)\b/i;

function isCosyStopFooterLine(
  trimmed: string,
  prevLineBlank: boolean,
  insideTextMode = false,
  nextNonEmptyLine = '',
): boolean {
  if (!trimmed) return false;
  if (COSY_STRUCTURAL_STOP_RE.test(trimmed)) return true;
  if (COSY_UNCONDITIONAL_FOOTER_LABEL_RE.test(trimmed)) return true;
  if (
    prevLineBlank &&
    COSY_CHAPTER_TIMESTAMP_STOP_RE.test(trimmed) &&
    !COSY_SPOKEN_CLOCK_LINE_RE.test(trimmed)
  ) {
    // Inside spoken text blocks, prose sentences starting with a clock time (e.g., "10:30 UTC on April 14...")
    // end with sentence punctuation or contain lowercase prose; real chapter lines are short labels without trailing periods.
    if (insideTextMode && (/[.!?,;]$/.test(trimmed) || trimmed.split(/\s+/).length > 10)) {
      return false;
    }
    return true;
  }
  if (/^(?:[-*•]\s*)?\*{0,2}Description\*{0,2}\s*:/i.test(trimmed)) {
    if (!insideTextMode) return true;
    const nextIsChapter =
      Boolean(nextNonEmptyLine) &&
      COSY_CHAPTER_TIMESTAMP_STOP_RE.test(nextNonEmptyLine) &&
      !COSY_SPOKEN_CLOCK_LINE_RE.test(nextNonEmptyLine);
    const nextLooksLikeFooter =
      !nextNonEmptyLine ||
      COSY_STRUCTURAL_STOP_RE.test(nextNonEmptyLine) ||
      COSY_UNCONDITIONAL_FOOTER_LABEL_RE.test(nextNonEmptyLine) ||
      COSY_SOFT_FOOTER_LABEL_RE.test(nextNonEmptyLine) ||
      nextIsChapter;
    return nextLooksLikeFooter;
  }
  if (prevLineBlank && COSY_SOFT_FOOTER_LABEL_RE.test(trimmed)) {
    return true;
  }
  return false;
}

/**
 * Structural detector for CosyVoice 3 production script files (file 1),
 * resilient to missing delimiters or pasted raw text.
 */

const EDITING_CUE_RE =
  /\[(?:B-ROLL|ON-SCREEN\s*TEXT|SFX|PAUSE|MUSIC\s*SHIFT|PATTERN\s*INTERRUPT|EVIDENCE\s*OVERLAY|COSYVOICE|INSTRUCTION|OBSERVED\s*IMAGE|MEASURED\s*DATA|MODEL\s*\/?\s*SIMULATION|ARTIST'?S?\s*CONCEPT|RECONSTRUCTION|CUT|VISUAL|CHAPTER|SCENE|NOTE)(?:[:\s][^\]]*)?\]/gi;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const SERIOUS_TONE_RE =
  /\b(?:died?|death|dead|kill(?:ed|s|ing)?|didn['’]t\s+survive|never\s+survived|fatal(?:ly|ities)?|tragic|tragedy|disaster|casualt(?:y|ies)|funeral|crash(?:ed)?|extinct(?:ion)?|suffer(?:ed|ing)?|suffocat(?:e|ed|ing)|radiation\s+sickness|catastrophic\s+loss|catastrophe|lost\s+their\s+lives|loss\s+of\s+life|lose\s+their\s+lives|crew\s+lost|perish(?:ed|ing|es)?|victims?|memorial|mourning|challenger|columbia|apollo\s+1|nuclear(?!\s+(?:fusion|burning|reaction|synthesis|process|core|furnace|fuel|physics|forces?|fission\s+power))\b|explosion|blast|tsunami|earthquake|war|famine|pandemic|plague|suicide|massacre|genocide)\b/i;

const DEAD_INANIMATE_SANITIZER_RE =
  /\bdead\s+(?:system|planet|moon|star|world|zone|core|silence|giveaway|end|weight|battery|signal|space|rock|ice|galaxy|nebula|atmosphere|orbit|surface|ocean|magnetic\s+field|interior|volcano|crater)\b/gi;

function sanitizeSeriousToneText(raw: string): string {
  return raw
    .replace(INANIMATE_TRAGEDY_CONTEXT_RE, 'cosmic astrophysics context')
    .replace(DEAD_INANIMATE_SANITIZER_RE, 'inactive feature');
}

function findSeriousLaughterSnippets(
  text: string,
  extraContext = '',
  snippetMaxChars = 95,
): string[] {
  const laughterRe = /\[laughter\]|<laughter>/gi;
  const snippets: string[] = [];
  const topicHasSeriousTone = Boolean(
    extraContext.trim() && SERIOUS_TONE_RE.test(sanitizeSeriousToneText(extraContext)),
  );
  let match: RegExpExecArray | null;
  while ((match = laughterRe.exec(text)) !== null) {
    const prevBreak = text.lastIndexOf('\n\n', match.index);
    const nextBreak = text.indexOf('\n\n', match.index);
    const paraStart = prevBreak >= 0 ? prevBreak + 2 : Math.max(0, match.index - 350);
    const paraEnd = nextBreak >= 0 ? nextBreak : Math.min(text.length, match.index + 350);
    const start = Math.min(paraStart, Math.max(0, match.index - 180));
    const end = Math.max(paraEnd, Math.min(text.length, match.index + 180));
    const windowText = text.slice(start, end);
    const sanitizedWindow = sanitizeSeriousToneText(windowText);
    if (topicHasSeriousTone || SERIOUS_TONE_RE.test(sanitizedWindow)) {
      const compact = windowText.replace(/\s+/g, ' ').trim();
      const quoted =
        compact.length > snippetMaxChars ? `${compact.slice(0, snippetMaxChars - 1)}…` : compact;
      snippets.push(`"${quoted}"`);
    }
  }
  return snippets;
}

function stripCueAndCosyTagsForProse(raw: string): string {
  return raw
    .replace(EDITING_CUE_RE, ' ')
    .replace(COSY_NON_SPOKEN_TAG_RE, ' ')
    .replace(/<\/?(?:strong|laughter)>/gi, '')
    .replace(/\r\n/g, '\n');
}

const ABBREV_DOT_PLACEHOLDER = '\uE000';
const COMMON_ABBREV_RE =
  /\b(?:Dr|Mr|Mrs|Ms|Prof|Sr|Jr|St|Mt|Fig|Eq|Ref|Ch|Vol|No|vs|etc|approx|ca|al|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\./gi;
const DOTTED_ACRONYM_RE = /\b(?:(?:[A-Za-z]\.){2,})/g;

function protectAbbreviationsForSplit(input: string): string {
  return input
    .replace(DOTTED_ACRONYM_RE, (m) => m.replace(/\./g, ABBREV_DOT_PLACEHOLDER))
    .replace(COMMON_ABBREV_RE, (m) => m.replace(/\./g, ABBREV_DOT_PLACEHOLDER));
}

function restoreAbbreviations(input: string): string {
  return input.replaceAll(ABBREV_DOT_PLACEHOLDER, '.');
}

function truncateQuote(sentence: string, maxLen = 110): string {
  const clean = sentence.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 3).trim()}...`;
}

/**
 * Legacy offline heuristic audit for English scripts (not used by the Stage D
 * zero-bias external AI deep audit package, which sends raw scripts directly).
 */

export interface TwoFileConsistencyOptions {
  /** Relax full-verbatim CosyVoice A-Q length check when testing short synthetic scripts */
  allowBriefInstructions?: boolean;
  /** Optional episode topic/title context for tragic/serious tone checks */
  topic?: string;
}

export interface TwoFileConsistencyIssue {
  id:
    | 'missing-cosy-sections'
    | 'missing-clean-text'
    | 'short-or-code-only-instruction'
    | 'pause-tag-present'
    | 'unbalanced-strong-tag'
    | 'laughter-in-serious-context'
    | 'missing-top-or-bottom-layout'
    | 'seo-tags-cap-exceeded'
    | 'seo-tags-char-limit-exceeded'
    | 'seo-hashtags-cap-exceeded'
    | 'clean-metadata-leak'
    | 'forbidden-cosy-inline-tag'
    | 'unverified-cosy-inline-tag'
    | 'unknown-cosy-bracket-tag'
    | 'sentence-count-mismatch'
    | 'missing-in-clean'
    | 'extra-in-clean'
    | 'order-or-wording-mismatch'
    | 'exact-text-mismatch'
    | 'cosy-speaker-mismatch'
    | 'cosy-speed-mismatch'
    | 'cosy-missing-header-meta'
    | 'cosy-timestamp-order-invalid'
    | 'cosy-timestamp-gap-warning'
    | 'cosy-wpm-drift-critical'
    | 'cosy-wpm-drift-warning'
    | 'cosy-total-duration-drift'
    | 'chapter-body-mismatch'
    | 'youtube-chapter-rules-invalid';
  severity: AuditSeverity;
  titleFa: string;
  detailFa: string;
  examples: string[];
}

export interface TwoFileTextMismatchDetail {
  offset: number;
  cosySnippet: string;
  cleanSnippet: string;
  reason: string;
  sectionIndex?: number;
  sectionLabel?: string;
  sentenceIndex?: number;
  cleanLine?: string;
  cosyLine?: string;
}

export interface TwoFileNarrationConsistencyReport {
  ok: boolean;
  exactOrderedMatch: boolean;
  normalizedCosyLength: number;
  normalizedCleanLength: number;
  firstMismatch?: TwoFileTextMismatchDetail;
  cosySectionCount: number;
  cosySentenceCount: number;
  cleanSentenceCount: number;
  matchedSentenceCount: number;
  missingInClean: string[];
  extraInClean: string[];
  orderMismatchCount: number;
  invalidInstructions: Array<{
    sectionLabel: string;
    code: string;
    instruction: string;
  }>;
  pauseTagCount: number;
  cleanMetadataLeaks: string[];
  issues: TwoFileConsistencyIssue[];
  summaryFa: string;
}

interface ParsedCosySection {
  sectionLabel: string;
  code: string;
  instruction: string;
  spokenText: string;
  startSec?: number;
  endSec?: number;
  speaker?: string;
  speed?: string;
}

const COSY_SECTION_HEADER_RE =
  /^(?:[-*•]\s*|\*{1,2}|#{1,4}\s*)*(?:Section\s+\d+\s+)?\[\s*(\d{1,2}:\d{2}(?::\d{2})?)\s*[–—-]\s*(\d{1,2}:\d{2}(?::\d{2})?)\s*\]/i;
const COSY_INLINE_CODE_RE = /\[COSYVOICE\s+([A-Z0-9]+)\]/i;
const MARKDOWN_CODE_FENCE_LINE_RE = /^```[a-z0-9_-]*\s*$/i;
const ANY_OUTPUT_DELIMITER_STOP_RE =
  /(?:^|\n)[ \t]*\*{0,2}===\s*(?:CLEAN_TTS_SCRIPT|COSYVOICE_TIMED_SCRIPT|PACKAGING_AND_HOOKS|DIRECTOR_SCRIPT_AND_EDIT_CUES|RESEARCH_AND_SOURCES)_(?:START|END)\s*===\*{0,2}/i;
const CLEAN_FILE_HEADER_STOP_RE =
  /^(?:[*_`#>\s=-]*)(?:(?:File|Part|Output)\s*(?:#?\d+\s*[:—–-]\s*)?)?(?:clean_tts_script(?:\.txt)?|Clean\s+TTS\s+Script(?:\s*\([^)\n]*\))?)(?:\s*\([^)\n]*\))?(?:[*_`\s=-]*)\s*:?\s*$/i;
const CLEAN_METADATA_PATTERNS: ReadonlyArray<{ label: string; regex: RegExp }> = [
  {
    label: 'timestamp',
    regex: /\[\s*\d{1,2}:\d{2}(?::\d{2})?(?:\s*[–—-]\s*\d{1,2}:\d{2}(?::\d{2})?)?\s*\]/g,
  },
  {
    label: 'File header / filename leak',
    regex:
      /^\s*(?:[*_`#>\s=-]*)(?:(?:File|Part|Output)\s*(?:#?\d+\s*[:—–-]\s*)?)?(?:clean_tts_script(?:\.txt)?|cosyvoice_production_script(?:\.txt)?|Clean\s+TTS\s+Script(?:\s*\([^)\n]*\))?|CosyVoice(?:\s+3)?(?:\s+Timed)?(?:\s+Production)?\s+Script(?:\s*\([^)\n]*\))?)(?:[*_`\s=-]*)\s*:?\s*$/gim,
  },
  { label: '[COSYVOICE X]', regex: /\[COSYVOICE\s+[A-Z0-9]+\]/gi },
  { label: 'Instruction:', regex: /^\s*\*{0,2}Instruction\*{0,2}\s*:\*{0,2}/gim },
  {
    label: 'Text to synthesize:',
    regex: /^\s*\*{0,2}Text(?:\s+to\s+synthesize)?\*{0,2}\s*:\*{0,2}/gim,
  },
  {
    label: 'Visual/SFX/Cue tag',
    regex:
      /\[(?:B-ROLL|SFX|PAUSE|ON-SCREEN\s*TEXT|EVIDENCE\s*OVERLAY|MUSIC\s*SHIFT|PATTERN\s*INTERRUPT|OBSERVED\s*IMAGE|MEASURED\s*DATA|MODEL\s*\/?\s*SIMULATION|ARTIST'?S?\s*CONCEPT|RECONSTRUCTION|CUT|VISUAL|CHAPTER|SCENE|NOTE)(?:[:\s][^\]]*)?\]/gi,
  },
  {
    label: 'Experimental/non-clean CosyVoice tag',
    regex:
      /\[(?:quick_breath|sigh|cough|hissing|vocalized-noise|lipsmack|clucking|noise)\]|<\/?laughter>/gi,
  },
  {
    label: 'Unknown uppercase bracket tag',
    regex:
      /\[(?!(?:COSYVOICE\s+[A-Z0-9]+|PAUSE)\b)(?![A-Z]+\s+\d{4}\])[A-Z][A-Z0-9_]*(?:[_:\s-][A-Z0-9_ -]+|:[^\]]+)\]/g,
  },
  { label: 'Markdown heading', regex: /^#{1,6}\s+.+$/gm },
  { label: 'Markdown bold', regex: /\*\*[\s\S]+?\*\*|\*\*/g },
  {
    label: 'Markdown italic',
    regex: /(^|[^*A-Za-z0-9])\*(?!\s)(?:[^\s*\n]|[^\s*\n][^*\n]*[^\s*\n])\*(?![*A-Za-z0-9])/g,
  },
  { label: 'Markdown inline code', regex: /`[^`\n]+`/g },
  { label: 'Markdown bullet line', regex: /^\s*[-*•]\s+\S+/gm },
  { label: 'URL', regex: /https?:\/\/\S+/gi },
  {
    label: 'Packaging/SEO/Producer header',
    regex:
      /^\s*(?:[*_]{0,2}|#{1,4}\s*)?(?:Title|Winning Title|Thumbnail|Thumbnail Text|Thumbnail Visual|Description|YouTube Description|SEO Description|SEO Keywords?|Primary SEO Keyword|Keywords?|Chapters|Tags|Hashtags|Pinned Comment|Alternate Titles?|SEO Package|Speaker|Speed|Code|Section|Notes?(?:\s+for\s+[a-z][a-z0-9 _-]*)?|Producer\s+Notes?|Production\s+Notes?|Editor(?:'s|’s)?\s+Notes?|AI\s+Disclosure|Evidence\s+Labels?|Asset\s+Log)[*_]{0,2}\s*:\s*[*_]{0,2}/gim,
  },
];

function parseClockToSeconds(raw: string): number | undefined {
  const parts = raw
    .trim()
    .split(':')
    .map((p) => Number.parseInt(p, 10));
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return undefined;
  if (parts.length === 2) return (parts[0] ?? 0) * 60 + (parts[1] ?? 0);
  if (parts.length === 3) return (parts[0] ?? 0) * 3600 + (parts[1] ?? 0) * 60 + (parts[2] ?? 0);
  return undefined;
}

function cleanHeaderMetaValue(value?: string): string | undefined {
  const cleaned = value
    ?.trim()
    .replace(/^\*{1,2}|\*{1,2}$/g, '')
    .trim();
  return cleaned || undefined;
}

function parseHeaderSpeakerSpeed(line: string): { speaker?: string; speed?: string } {
  const speakerMatch = line.match(/\bSpeaker\*{0,2}\s*:\*{0,2}\s*([^|\n]+)/i);
  const speedMatch = line.match(/\bSpeed\*{0,2}\s*:\*{0,2}\s*([^|\n]+)/i);
  const speaker = cleanHeaderMetaValue(speakerMatch?.[1]);
  const speed = cleanHeaderMetaValue(speedMatch?.[1]);
  return {
    ...(speaker ? { speaker } : {}),
    ...(speed ? { speed } : {}),
  };
}

const COSY_FORBIDDEN_INLINE_TAG_RE =
  /\[(?:B-ROLL|SFX|ON-SCREEN\s*TEXT|EVIDENCE\s*OVERLAY|MUSIC\s*SHIFT|PATTERN\s*INTERRUPT|OBSERVED\s*IMAGE|MEASURED\s*DATA|MODEL\s*\/?\s*SIMULATION|ARTIST'?S?\s*CONCEPT|RECONSTRUCTION|CUT|VISUAL|CHAPTER|SCENE|NOTE)(?:[:\s][^\]]*)?\]/gi;
const COSY_UNVERIFIED_TOKENIZER_TAG_RE =
  /\[(?:quick_breath|sigh|cough|hissing|vocalized-noise|lipsmack|clucking|noise)\]|<\/?laughter>/gi;
const UNKNOWN_UPPERCASE_BRACKET_TAG_RE =
  /\[(?!(?:COSYVOICE\s+[A-Z0-9]+|PAUSE)\b)(?![A-Z]+\s+\d{4}\])[A-Z][A-Z0-9_]*(?:[_:\s-][A-Z0-9_ -]+|:[^\]]+)\]/g;

function sliceDelimitedBody(afterStart: string, endDelim: string): string {
  const endRe = new RegExp(escapeRegExp(endDelim), 'i');
  const endMatch = endRe.exec(afterStart);
  const nextDelimMatch = ANY_OUTPUT_DELIMITER_STOP_RE.exec(afterStart);
  let stopIdx = afterStart.length;
  if (endMatch) stopIdx = Math.min(stopIdx, endMatch.index);
  if (nextDelimMatch) stopIdx = Math.min(stopIdx, nextDelimMatch.index);
  return afterStart
    .slice(0, stopIdx)
    .replace(/^\*{0,2}\s*(?:```(?:text|txt|markdown|md)?\s*\n?)?/i, '')
    .replace(/\n?```\s*(?:\*{0,2})?$/, '')
    .trim();
}

function unwrapDelimiterIfPresent(raw: string, startDelim: string, endDelim: string): string {
  const normalized = raw.replace(/\r\n/g, '\n').trim();
  const startRe = new RegExp(escapeRegExp(startDelim), 'i');
  const startMatch = startRe.exec(normalized);
  if (!startMatch) return normalized;
  const afterStart = normalized.slice(startMatch.index + startMatch[0].length);
  return sliceDelimitedBody(afterStart, endDelim);
}

function parseCosyVoiceSections(rawCosyText: string): ParsedCosySection[] {
  const text = unwrapDelimiterIfPresent(
    rawCosyText,
    OUTPUT_DELIMITERS.cosyTimedScriptStart,
    OUTPUT_DELIMITERS.cosyTimedScriptEnd,
  );
  if (!text) return [];

  const lines = text.split('\n');
  const sections: ParsedCosySection[] = [];
  let current: ParsedCosySection | null = null;
  let mode: 'none' | 'instruction' | 'text' = 'none';
  let instrLines: string[] = [];
  let textLines: string[] = [];

  const flushCurrent = () => {
    if (!current) return;
    current.instruction = instrLines.join(' ').replace(/\s+/g, ' ').trim();
    current.spokenText = textLines
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (current.instruction || current.spokenText || current.code) {
      sections.push(current);
    }
    current = null;
    mode = 'none';
    instrLines = [];
    textLines = [];
  };

  let prevLineBlank = true;
  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();
    if (MARKDOWN_CODE_FENCE_LINE_RE.test(trimmed)) {
      prevLineBlank = true;
      continue;
    }

    let nextNonEmptyLine = '';
    for (let j = i + 1; j < lines.length; j += 1) {
      const candidate = lines[j]?.trim() ?? '';
      if (candidate && !MARKDOWN_CODE_FENCE_LINE_RE.test(candidate)) {
        nextNonEmptyLine = candidate;
        break;
      }
    }
    const isExplicitSectionHeader =
      COSY_SECTION_HEADER_RE.test(trimmed) &&
      (mode !== 'text' ||
        COSY_INLINE_CODE_RE.test(trimmed) ||
        /\|\s*\*{0,2}(?:Section|Code|Speaker|Speed)\*{0,2}\s*:/i.test(trimmed) ||
        /^\*{0,2}(?:Instruction|Section|Code|Speaker|Speed|Text(?:\s+to\s+synthesize)?)\*{0,2}\s*:/i.test(
          nextNonEmptyLine,
        ));

    if (
      isExplicitSectionHeader ||
      (/^(?:[-*•]\s*)?\*{0,2}Section\*{0,2}\s*:/i.test(trimmed) && mode !== 'text')
    ) {
      flushCurrent();
      const tsMatch = trimmed.match(COSY_SECTION_HEADER_RE);
      const startSec = tsMatch?.[1] ? parseClockToSeconds(tsMatch[1]) : undefined;
      const endSec = tsMatch?.[2] ? parseClockToSeconds(tsMatch[2]) : undefined;
      const codeMatch = trimmed.match(COSY_INLINE_CODE_RE);
      const secMatch = trimmed.match(/\bSection\*{0,2}\s*:\*{0,2}\s*([^|\n]+)/i);
      const headerMeta = parseHeaderSpeakerSpeed(trimmed);
      current = {
        sectionLabel: cleanHeaderMetaValue(secMatch?.[1]) || trimmed.slice(0, 60),
        code: codeMatch?.[1]?.toUpperCase() ?? '',
        instruction: '',
        spokenText: '',
        ...(startSec !== undefined ? { startSec } : {}),
        ...(endSec !== undefined ? { endSec } : {}),
        ...headerMeta,
      };
      prevLineBlank = false;
      continue;
    }

    const instrMatch = trimmed.match(/^\*{0,2}Instruction\*{0,2}\s*:\*{0,2}\s*(.*)$/i);
    if (instrMatch) {
      if (!current) {
        current = {
          sectionLabel: `Section ${sections.length + 1}`,
          code: '',
          instruction: '',
          spokenText: '',
        };
      }
      mode = 'instruction';
      if (instrMatch[1]?.trim()) instrLines.push(instrMatch[1].trim());
      prevLineBlank = false;
      continue;
    }

    const textMatch = trimmed.match(
      /^\*{0,2}Text(?:\s+to\s+synthesize)?\*{0,2}\s*:\*{0,2}\s*(.*)$/i,
    );
    if (textMatch) {
      if (!current) {
        current = {
          sectionLabel: `Section ${sections.length + 1}`,
          code: '',
          instruction: '',
          spokenText: '',
        };
      }
      mode = 'text';
      if (textMatch[1]?.trim()) textLines.push(textMatch[1].trim());
      prevLineBlank = false;
      continue;
    }

    if (CLEAN_FILE_HEADER_STOP_RE.test(trimmed) && (sections.length > 0 || current)) {
      if (current && mode === 'text') {
        flushCurrent();
      }
      if (sections.length > 0) break;
    }

    if (isCosyStopFooterLine(trimmed, prevLineBlank, mode === 'text', nextNonEmptyLine)) {
      if (current && mode === 'text') {
        flushCurrent();
      } else {
        mode = 'none';
      }
      // Once we enter the BOTTOM/SEO/Compact Production Card footer after at least one
      // spoken section, stop accumulating so footer labels never leak into spokenText.
      if (
        sections.length > 0 &&
        /^(?:[-*•]\s*|\*{1,2}|#{1,4}\s*)*(?:BOTTOM\s*(?:\(|:|$)|Compact\s+Production\s+Card\b|Production\s+Card\b|SEO\s+Package\s*:|SEO\b)/i.test(
          trimmed,
        )
      ) {
        break;
      }
      prevLineBlank = false;
      continue;
    }

    if (!current) {
      prevLineBlank = !trimmed;
      continue;
    }
    const headerMetaMatch = trimmed.match(
      /^\*{0,2}(Code|Speaker|Speed)\*{0,2}\s*:\*{0,2}\s*(.*)$/i,
    );
    if (headerMetaMatch && mode !== 'text') {
      const key = headerMetaMatch[1].toLowerCase();
      const val = cleanHeaderMetaValue(headerMetaMatch[2]) ?? '';
      const cMatch = trimmed.match(COSY_INLINE_CODE_RE);
      if (cMatch && !current.code) current.code = cMatch[1].toUpperCase();
      if (key === 'speaker' && val && !current.speaker) current.speaker = val;
      if (key === 'speed' && val && !current.speed) current.speed = val;
      prevLineBlank = false;
      continue;
    }

    if (mode === 'instruction') {
      if (!trimmed) {
        mode = 'none';
      } else {
        instrLines.push(trimmed);
      }
    } else if (mode === 'text') {
      textLines.push(trimmed);
    }
    prevLineBlank = !trimmed;
  }
  flushCurrent();
  return sections;
}

function normalizeSpokenSentenceKey(sentence: string): string {
  return sentence
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\[[^\]]+\]/g, ' ')
    .replace(/<\/?(?:strong|laughter)>/gi, ' ')
    .replace(/[^\p{L}\p{N}'"-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractNormalizedSentences(text: string): Array<{ raw: string; key: string }> {
  const cleaned = stripCueAndCosyTagsForProse(text)
    .replace(/[ \t]+/g, ' ')
    .trim();
  if (!cleaned) return [];
  const protectedText = protectAbbreviationsForSplit(cleaned.replace(/\n+/g, ' '));
  const rawSentences = protectedText
    .split(/(?<=[.!?])\s+/)
    .map((s) => restoreAbbreviations(s).trim())
    .filter((s) => /\p{L}|\p{N}/u.test(s));
  return rawSentences
    .map((raw) => ({ raw, key: normalizeSpokenSentenceKey(raw) }))
    .filter((item) => item.key.length > 0);
}

function normalizeInstructionTokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[^a-z0-9']+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

function matchesCanonicalInstruction(trimmed: string, canonicalRaw: string): boolean {
  const canonical = canonicalRaw.replace(/\s+/g, ' ').trim().toLowerCase();
  const norm = trimmed.toLowerCase();
  if (norm === canonical) return true;

  // Allow ONLY tiny punctuation/whitespace differences with strict ORDERED LCS parity >= 90%
  // so scrambled, reversed, or partial-prefix hijacks fail deterministically.
  const candTokens = normalizeInstructionTokens(norm);
  const refTokens = normalizeInstructionTokens(canonical);
  const m = candTokens.length;
  const n = refTokens.length;
  if (m === 0 || n === 0) return false;
  const lengthRatio = Math.min(m, n) / Math.max(m, n);
  if (lengthRatio < 0.9) return false;

  let prev = Array.from({ length: n + 1 }, () => 0);
  let curr = Array.from({ length: n + 1 }, () => 0);
  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      if (candTokens[i - 1] === refTokens[j - 1]) {
        curr[j] = (prev[j - 1] ?? 0) + 1;
      } else {
        curr[j] = Math.max(prev[j] ?? 0, curr[j - 1] ?? 0);
      }
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
    curr.fill(0);
  }
  const lcs = prev[n] ?? 0;
  const orderedOverlap = lcs / Math.max(m, n);
  return orderedOverlap >= 0.9;
}

function isCosyInstructionValid(code: string, instruction: string, allowBrief: boolean): boolean {
  const trimmed = instruction.replace(/\s+/g, ' ').trim();
  if (!trimmed) return false;
  if (/^(?:\[?\s*cosyvoice\s*)?[a-z]\s*\]?$/i.test(trimmed)) return false;
  if (/^(?:same as before|as above|see profile|verbatim)$/i.test(trimmed)) return false;

  const cleanCode = code.trim();
  const hasExplicitCode = cleanCode.length > 0 && cleanCode !== '?';
  // Reject any explicit out-of-range code (must strictly be A..Q)
  if (hasExplicitCode && !/^[A-Q]$/i.test(cleanCode)) return false;

  const words = trimmed.split(/\s+/).filter(Boolean).length;
  if (allowBrief) {
    return words >= 4 && trimmed.length >= 16;
  }

  if (words < 18 || trimmed.length < 90) return false;

  if (hasExplicitCode) {
    const upper = cleanCode.toUpperCase();
    const matchedDef = COSYVOICE_INSTRUCTIONS.find((item) => item.code === upper);
    if (!matchedDef) return false;
    return matchesCanonicalInstruction(trimmed, matchedDef.enInstruction);
  }

  return COSYVOICE_INSTRUCTIONS.some((item) =>
    matchesCanonicalInstruction(trimmed, item.enInstruction),
  );
}

/**
 * Deterministic normalization for strict exact ordered spoken-text comparison.
 * Strips ONLY explicitly approved CosyVoice 3 non-spoken control tokens
 * (`[breath]`, `[laughter]`, `<strong>`/`</strong>`, `<laughter>`/`</laughter>` —
 * keeping inner spoken words), normalizes line endings, and collapses whitespace runs.
 * Preserves casing, punctuation, numbers, wording, arbitrary `[...]` tags, and order.
 */
function normalizeForExactSpokenComparison(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(
      new RegExp(`([ \\t]*)(?:${COSY_NON_SPOKEN_TAG_RE.source})([ \\t]*)(?=[,.!?;:])`, 'gi'),
      '',
    )
    .replace(
      new RegExp(`([ \\t]*)(?:${COSY_NON_SPOKEN_TAG_RE.source})([ \\t]*)`, 'gi'),
      (_m, pre: string, post: string) => (pre || post ? ' ' : ''),
    )
    .replace(/<\/?(?:strong|laughter)>/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function findFirstTextMismatch(
  cosyNorm: string,
  cleanNorm: string,
): TwoFileTextMismatchDetail | undefined {
  if (cosyNorm === cleanNorm) return undefined;
  const maxShared = Math.min(cosyNorm.length, cleanNorm.length);
  let offset = 0;
  while (offset < maxShared && cosyNorm[offset] === cleanNorm[offset]) {
    offset += 1;
  }
  const start = Math.max(0, offset - 20);
  const cosySnippet = cosyNorm.slice(start, Math.min(cosyNorm.length, offset + 40));
  const cleanSnippet = cleanNorm.slice(start, Math.min(cleanNorm.length, offset + 40));
  const reason =
    offset === cosyNorm.length
      ? 'Clean TTS contains extra trailing text.'
      : offset === cleanNorm.length
        ? 'Clean TTS is missing trailing spoken text from CosyVoice.'
        : `Character mismatch at offset ${offset} (CosyVoice "${cosyNorm[offset]}" vs Clean "${cleanNorm[offset]}").`;
  return { offset, cosySnippet, cleanSnippet, reason };
}

export function validateTwoFileNarrationConsistency(
  cosyText: string,
  cleanTtsText: string,
  options: TwoFileConsistencyOptions = {},
): TwoFileNarrationConsistencyReport {
  const allowBrief = Boolean(options.allowBriefInstructions);
  const sections = parseCosyVoiceSections(cosyText);
  const unwrappedCosy = unwrapDelimiterIfPresent(
    cosyText,
    OUTPUT_DELIMITERS.cosyTimedScriptStart,
    OUTPUT_DELIMITERS.cosyTimedScriptEnd,
  );
  const unwrappedClean = unwrapDelimiterIfPresent(
    cleanTtsText,
    OUTPUT_DELIMITERS.cleanScriptStart,
    OUTPUT_DELIMITERS.cleanScriptEnd,
  );

  const cosyCombinedSpoken = sections
    .map((s) => s.spokenText)
    .filter(Boolean)
    .join('\n\n');
  const cosyExactNorm = normalizeForExactSpokenComparison(cosyCombinedSpoken);
  const cleanExactNorm = normalizeForExactSpokenComparison(unwrappedClean);
  const exactOrderedMatch =
    cosyExactNorm.length > 0 && cleanExactNorm.length > 0 && cosyExactNorm === cleanExactNorm;
  const rawFirstMismatch = findFirstTextMismatch(cosyExactNorm, cleanExactNorm);
  const cosySentences = extractNormalizedSentences(cosyCombinedSpoken);
  const cleanSentences = extractNormalizedSentences(unwrappedClean);

  let firstMismatch: TwoFileTextMismatchDetail | undefined = rawFirstMismatch;
  if (rawFirstMismatch) {
    let cursor = 0;
    let foundSectionIdx: number | undefined;
    let foundSectionLabel: string | undefined;
    for (let sIdx = 0; sIdx < sections.length; sIdx += 1) {
      const sec = sections[sIdx];
      const secNorm = normalizeForExactSpokenComparison(sec.spokenText);
      if (!secNorm) continue;
      const nextCursor = cursor + secNorm.length;
      if (rawFirstMismatch.offset <= nextCursor + 1) {
        foundSectionIdx = sIdx + 1;
        foundSectionLabel = sec.sectionLabel;
        break;
      }
      cursor = nextCursor + 1;
    }
    let foundSentenceIdx: number | undefined;
    let cosyMismatchLine: string | undefined;
    let cleanMismatchLine: string | undefined;
    const maxCheck = Math.min(cosySentences.length, cleanSentences.length);
    for (let j = 0; j < maxCheck; j += 1) {
      if (
        cosySentences[j]?.key !== cleanSentences[j]?.key ||
        cosySentences[j]?.raw !== cleanSentences[j]?.raw
      ) {
        foundSentenceIdx = j + 1;
        cosyMismatchLine = cosySentences[j]?.raw;
        cleanMismatchLine = cleanSentences[j]?.raw;
        break;
      }
    }
    firstMismatch = {
      ...rawFirstMismatch,
      ...(foundSectionIdx !== undefined ? { sectionIndex: foundSectionIdx } : {}),
      ...(foundSectionLabel ? { sectionLabel: foundSectionLabel } : {}),
      ...(foundSentenceIdx !== undefined ? { sentenceIndex: foundSentenceIdx } : {}),
      ...(cosyMismatchLine ? { cosyLine: truncateQuote(cosyMismatchLine, 120) } : {}),
      ...(cleanMismatchLine ? { cleanLine: truncateQuote(cleanMismatchLine, 120) } : {}),
    };
  }

  const invalidInstructions: Array<{
    sectionLabel: string;
    code: string;
    instruction: string;
  }> = [];
  for (const sec of sections) {
    if (!isCosyInstructionValid(sec.code, sec.instruction, allowBrief)) {
      invalidInstructions.push({
        sectionLabel: sec.sectionLabel,
        code: sec.code || '?',
        instruction: sec.instruction || '(empty)',
      });
    }
  }

  const pauseMatchesCosy = unwrappedCosy.match(/\[PAUSE\]/gi) ?? [];
  const pauseMatchesClean = unwrappedClean.match(/\[PAUSE\]/gi) ?? [];
  const pauseTagCount = pauseMatchesCosy.length + pauseMatchesClean.length;

  const cleanMetadataLeaks: string[] = [];
  for (const pat of CLEAN_METADATA_PATTERNS) {
    const matches = unwrappedClean.match(pat.regex) ?? [];
    for (const m of matches.slice(0, 3)) {
      cleanMetadataLeaks.push(`${pat.label}: "${truncateQuote(m, 64)}"`);
    }
  }
  // Bug 1 fix + V2 #20 parity: scan parsed `Text to synthesize:` bodies strictly,
  // PLUS stray unparsed lines that are NOT inside TOP/BOTTOM/Compact Production Card metadata sections.
  const strayLinesForTagScan: string[] = [];
  let insideMetadataBlock = false;
  let insideSpokenBlock = false;
  for (const rawLine of unwrappedCosy.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (insideMetadataBlock) continue;
      insideSpokenBlock = false;
      continue;
    }
    if (MARKDOWN_CODE_FENCE_LINE_RE.test(trimmed)) {
      continue;
    }
    if (
      /^(?:[-*•]\s*)?\*{0,2}(?:TOP|BOTTOM)(?:\s*\([^)]+\))?\s*\*{0,2}\s*[:—\-–]/i.test(trimmed) ||
      /^(?:#{1,4}\s*)?(?:\*\*)?(?:Compact\s+Production\s+Card|SEO(?:\s+Package)?|Packaging|AI\s+Disclosure|Evidence\s+Labels?|ESA\s*\/\s*Webb|Asset\s+Log|Description|Chapters?|Tags?|Hashtags?|Winning\s+Title|A\/B\s+Titles?|Thumbnail(?:\s+(?:Text|Visual|Concept))?|Opening\s+Hook|Primary\s+Source)\s*(?:\*\*)?\s*:/i.test(
        trimmed,
      )
    ) {
      insideMetadataBlock = true;
      insideSpokenBlock = false;
      continue;
    }
    if (
      /^(?:[-*•]\s*|\*{1,2}|#{1,4}\s*)*\[?\d{1,2}:\d{2}\s*[–\-—]\s*\d{1,2}:\d{2}\]?/.test(
        trimmed,
      ) &&
      /(?:Section\*{0,2}:|Code\*{0,2}:|\[COSYVOICE)/i.test(trimmed)
    ) {
      insideMetadataBlock = false;
      insideSpokenBlock = false;
      continue;
    }
    if (
      /^\*{0,2}Instruction\*{0,2}\s*:\*{0,2}/i.test(trimmed) ||
      /^\*{0,2}Text(?:\s+to\s+synthesize)?\*{0,2}\s*:\*{0,2}/i.test(trimmed)
    ) {
      insideMetadataBlock = false;
      insideSpokenBlock = /^\*{0,2}Text(?:\s+to\s+synthesize)?\*{0,2}\s*:\*{0,2}/i.test(trimmed);
      continue;
    }
    if (insideMetadataBlock || insideSpokenBlock) continue;
    strayLinesForTagScan.push(trimmed);
  }
  const tagScanCorpus = [cosyCombinedSpoken, strayLinesForTagScan.join('\n')]
    .filter(Boolean)
    .join('\n');
  const forbiddenCosyTags = Array.from(
    new Set(tagScanCorpus.match(COSY_FORBIDDEN_INLINE_TAG_RE) ?? []),
  ).slice(0, 6);
  const unverifiedCosyTags = Array.from(
    new Set(tagScanCorpus.match(COSY_UNVERIFIED_TOKENIZER_TAG_RE) ?? []),
  ).slice(0, 9);
  const forbiddenTagSet = new Set(forbiddenCosyTags.map((t) => t.toLowerCase()));
  const unknownBracketTags = Array.from(
    new Set(
      (tagScanCorpus.match(UNKNOWN_UPPERCASE_BRACKET_TAG_RE) ?? []).filter(
        (t) => !forbiddenTagSet.has(t.toLowerCase()),
      ),
    ),
  ).slice(0, 6);

  // Exact multiset + LCS alignment for missing, extra, and out-of-order sentences
  const cleanCounts = new Map<string, number>();
  for (const item of cleanSentences) {
    cleanCounts.set(item.key, (cleanCounts.get(item.key) ?? 0) + 1);
  }
  const missingInClean: string[] = [];
  const remainingCleanForMissing = new Map(cleanCounts);
  for (const item of cosySentences) {
    const rem = remainingCleanForMissing.get(item.key) ?? 0;
    if (rem > 0) {
      remainingCleanForMissing.set(item.key, rem - 1);
    } else {
      missingInClean.push(item.raw);
    }
  }

  const cosyCounts = new Map<string, number>();
  for (const item of cosySentences) {
    cosyCounts.set(item.key, (cosyCounts.get(item.key) ?? 0) + 1);
  }
  const extraInClean: string[] = [];
  const remainingCosyForExtra = new Map(cosyCounts);
  for (const item of cleanSentences) {
    const rem = remainingCosyForExtra.get(item.key) ?? 0;
    if (rem > 0) {
      remainingCosyForExtra.set(item.key, rem - 1);
    } else {
      extraInClean.push(item.raw);
    }
  }

  // LCS length over sentence keys to find exact in-order matches
  const m = cosySentences.length;
  const n = cleanSentences.length;
  let lcs = 0;
  if (m > 0 && n > 0 && m * n <= 250_000) {
    let prev = Array.from({ length: n + 1 }, () => 0);
    let curr = Array.from({ length: n + 1 }, () => 0);
    for (let i = 1; i <= m; i += 1) {
      for (let j = 1; j <= n; j += 1) {
        if (cosySentences[i - 1]?.key === cleanSentences[j - 1]?.key) {
          curr[j] = (prev[j - 1] ?? 0) + 1;
        } else {
          curr[j] = Math.max(prev[j] ?? 0, curr[j - 1] ?? 0);
        }
      }
      const tmp = prev;
      prev = curr;
      curr = tmp;
      curr.fill(0);
    }
    lcs = prev[n] ?? 0;
  } else {
    let idx = 0;
    for (let i = 0; i < Math.min(m, n); i += 1) {
      if (cosySentences[i]?.key === cleanSentences[i]?.key) idx += 1;
    }
    lcs = idx;
  }

  const totalSharedMultiset = cosySentences.length - missingInClean.length;
  const orderMismatchCount = Math.max(0, totalSharedMultiset - lcs);
  const matchedSentenceCount = lcs;

  const issues: TwoFileConsistencyIssue[] = [];
  if (sections.length === 0) {
    issues.push({
      id: 'missing-cosy-sections',
      severity: 'critical',
      titleFa: 'بخش‌های استاندارد CosyVoice 3 پیدا نشد',
      detailFa:
        'فایل `cosyvoice_production_script.txt` باید شامل هدر تایم‌استمپ‌شده، `Instruction:` کامل و `Text to synthesize:` باشد.',
      examples: [],
    });
  }
  if (cleanSentences.length === 0) {
    issues.push({
      id: 'missing-clean-text',
      severity: 'critical',
      titleFa: 'متن گفتاری `clean_tts_script.txt` خالی است',
      detailFa: 'برای مقایسه دو فایل، متن گفتاری فایل دوم هم لازم است.',
      examples: [],
    });
  }
  if (invalidInstructions.length > 0) {
    issues.push({
      id: 'short-or-code-only-instruction',
      severity: 'critical',
      titleFa: `${invalidInstructions.length} بخش دستور CosyVoice کوتاه یا فقط کد حرفی است`,
      detailFa:
        'خط `Instruction:` باید متن کامل و کلمه-به-کلمه یکی از دستورهای A تا Q باشد، نه فقط حرف کد یا عنوان کوتاه.',
      examples: invalidInstructions
        .slice(0, 4)
        .map((i) => `${i.sectionLabel} [${i.code}]: "${truncateQuote(i.instruction, 60)}"`),
    });
  }
  if (pauseTagCount > 0) {
    issues.push({
      id: 'pause-tag-present',
      severity: 'critical',
      titleFa: `توکن ممنوع [PAUSE] دیده شد (${pauseTagCount} بار)`,
      detailFa:
        'CosyVoice 3 توکن [PAUSE] را پشتیبانی نمی‌کند و ممکن است آن را با صدا بخواند؛ در هر دو فایل باید حذف شود.',
      examples: [`${pauseTagCount}× "[PAUSE]"`],
    });
  }
  if (cleanMetadataLeaks.length > 0) {
    issues.push({
      id: 'clean-metadata-leak',
      severity: 'critical',
      titleFa: `نشت متادیتا به فایل Clean TTS (${cleanMetadataLeaks.length} مورد)`,
      detailFa:
        'فایل `clean_tts_script.txt` فقط باید متن خالص گفتاری باشد (بدون تایم‌استمپ، تیتر، تگ، لینک یا دستور تدوین).',
      examples: cleanMetadataLeaks.slice(0, 5),
    });
  }
  if (forbiddenCosyTags.length > 0) {
    issues.push({
      id: 'forbidden-cosy-inline-tag',
      severity: 'critical',
      titleFa: `تگ غیرپشتیبانی‌شده داخل Text to synthesize فایل CosyVoice (${forbiddenCosyTags.length} مورد)`,
      detailFa:
        'در خط `Text to synthesize:` فقط تگ‌های تاییدشده CosyVoice 3 (`[breath]`، `[laughter]` و `<strong>...</strong>` متعادل) بدون نیاز به تست محلی مجاز هستند؛ تگ‌های تصویری یا معرفتی مثل `[OBSERVED IMAGE]` و `[B-ROLL]` باید بیرون از متن گفتاری باشند.',
      examples: forbiddenCosyTags,
    });
  }
  if (unverifiedCosyTags.length > 0) {
    issues.push({
      id: 'unverified-cosy-inline-tag',
      severity: 'critical',
      titleFa: `تگ توکنایزر تاییدنشده داخل CosyVoice (${unverifiedCosyTags.length} مورد)`,
      detailFa:
        'طبق راهنمای CosyVoice 3 v4.0 (GGUF Q5_K_M / cosyvoice.cpp v0.2.1)، این تگ‌ها ممکن است به‌صورت لفظی خوانده شوند و پیش از تولید نهایی باید با فایل صوتی محلی تست شوند.',
      examples: unverifiedCosyTags,
    });
  }
  if (unknownBracketTags.length > 0) {
    issues.push({
      id: 'unknown-cosy-bracket-tag',
      severity: 'critical',
      titleFa: `تگ کروشه‌دار ناشناخته داخل متن گفتاری (${unknownBracketTags.length} مورد)`,
      detailFa:
        'تگ‌های سفارشی یا تدوینی (مثل `[SOUND_DESIGN: boom]` یا `[MUSIC_BED]`) در `Text to synthesize:` مجاز نیستند و ممکن است توسط TTS با صدای بلند خوانده شوند.',
      examples: unknownBracketTags,
    });
  }
  if (
    sections.length > 0 &&
    cleanSentences.length > 0 &&
    cosySentences.length !== cleanSentences.length
  ) {
    issues.push({
      id: 'sentence-count-mismatch',
      severity: 'warning',
      titleFa: `اختلاف تعداد جمله‌ها (CosyVoice: ${cosySentences.length} · Clean TTS: ${cleanSentences.length})`,
      detailFa:
        'جمله‌های گفتاری `Text to synthesize:` در فایل CosyVoice باید دقیقاً برابر با جمله‌های `clean_tts_script.txt` باشد.',
      examples: [`CosyVoice=${cosySentences.length}`, `Clean=${cleanSentences.length}`],
    });
  }
  if (missingInClean.length > 0) {
    issues.push({
      id: 'missing-in-clean',
      severity: 'critical',
      titleFa: `${missingInClean.length} جمله از CosyVoice در Clean TTS جا افتاده است`,
      detailFa:
        'این جمله‌ها در بخش `Text to synthesize:` هستند ولی در فایل `clean_tts_script.txt` وجود ندارند.',
      examples: missingInClean.slice(0, 4).map((s) => truncateQuote(s, 85)),
    });
  }
  if (extraInClean.length > 0) {
    issues.push({
      id: 'extra-in-clean',
      severity: 'critical',
      titleFa: `${extraInClean.length} جمله اضافه در Clean TTS وجود دارد`,
      detailFa:
        'این جمله‌ها در `clean_tts_script.txt` هستند ولی در `Text to synthesize:` فایل CosyVoice نیستند.',
      examples: extraInClean.slice(0, 4).map((s) => truncateQuote(s, 85)),
    });
  }
  if (orderMismatchCount > 0) {
    issues.push({
      id: 'order-or-wording-mismatch',
      severity: 'warning',
      titleFa: `ترتیب ${orderMismatchCount} جمله بین دو فایل جابه‌جا شده است`,
      detailFa: 'ترتیب خوانش بخش‌های CosyVoice باید خط‌به‌خط هم‌تراز با Clean TTS باشد.',
      examples: [`${orderMismatchCount} جابه‌جایی ترتیب`],
    });
  }

  if (sections.length > 0 && cleanExactNorm.length > 0 && !exactOrderedMatch && firstMismatch) {
    const locParts = [
      firstMismatch.sectionIndex
        ? `Section ${firstMismatch.sectionIndex}${firstMismatch.sectionLabel ? ` (${firstMismatch.sectionLabel})` : ''}`
        : '',
      firstMismatch.sentenceIndex ? `Sentence #${firstMismatch.sentenceIndex}` : '',
    ]
      .filter(Boolean)
      .join(' · ');
    issues.push({
      id: 'exact-text-mismatch',
      severity: 'critical',
      titleFa: `عدم تطابق دقیق کاراکتربه‌کاراکتر متن گفتاری دو فایل (آفست ${firstMismatch.offset}${locParts ? ` — ${locParts}` : ''})`,
      detailFa:
        'متن گفتاری `Text to synthesize:` و `clean_tts_script.txt` باید پس از حذف فقط تگ‌های مجاز CosyVoice (`[breath]`, `[laughter]`, `<strong>`, `<laughter>`) و نرمال‌سازی فاصله‌ها دقیقاً برابر و هم‌ترتیب باشد (حروف بزرگ/کوچک، اعداد و علائم نگارشی هم باید کاملاً یکسان باشد).',
      examples: [
        ...(locParts ? [locParts] : []),
        firstMismatch.reason,
        `CosyVoice: "${firstMismatch.cosySnippet}"`,
        `Clean TTS: "${firstMismatch.cleanSnippet}"`,
      ],
    });
  }

  const strongOpenCosy = (cosyCombinedSpoken.match(/<strong>/gi) ?? []).length;
  const strongCloseCosy = (cosyCombinedSpoken.match(/<\/strong>/gi) ?? []).length;
  const strongOpenClean = (unwrappedClean.match(/<strong>/gi) ?? []).length;
  const strongCloseClean = (unwrappedClean.match(/<\/strong>/gi) ?? []).length;
  const hasUnbalancedStrong =
    strongOpenCosy !== strongCloseCosy || strongOpenClean !== strongCloseClean;

  if (hasUnbalancedStrong) {
    issues.push({
      id: 'unbalanced-strong-tag',
      severity: 'critical',
      titleFa: 'تگ <strong> باز یا بسته‌نشده در یکی از فایل‌ها دیده شد',
      detailFa:
        'هر تگ <strong> باید حتماً با </strong> بسته شود تا CosyVoice 3 ادامه متن را خراب نخواند.',
      examples: [
        `CosyVoice: ${strongOpenCosy} open / ${strongCloseCosy} close`,
        `Clean TTS: ${strongOpenClean} open / ${strongCloseClean} close`,
      ],
    });
  }

  const seriousLaughterInFiles = [
    ...findSeriousLaughterSnippets(cosyCombinedSpoken, options.topic ?? ''),
    ...findSeriousLaughterSnippets(unwrappedClean, options.topic ?? ''),
  ];
  if (seriousLaughterInFiles.length > 0) {
    issues.push({
      id: 'laughter-in-serious-context',
      severity: 'critical',
      titleFa: `استفاده نامناسب از [laughter] در متن جدی/تراژیک (${seriousLaughterInFiles.length} مورد)`,
      detailFa:
        'طبق قاعده هویت کانال V2.1، به‌کاربردن تگ خنده (`[laughter]` / `<laughter>`) در موضوعات یا جمله‌های تراژیک و حساس مجاز نیست.',
      examples: Array.from(new Set(seriousLaughterInFiles)).slice(0, 3),
    });
  }

  const hasTopTitle =
    /^(?:[-*•]\s*)?(?:\*\*)?(?:Winning\s+Title|Title)(?:\s*\([^)]*\))?\*{0,2}\s*:\*{0,2}\s*\S/im.test(
      unwrappedCosy,
    ) || /(?:Winning\s+Title|Title)[^\n:]{0,20}:\s*\S/i.test(unwrappedCosy);
  const hasTopThumb =
    /^(?:[-*•]\s*)?(?:\*\*)?Thumbnail(?:\s+(?:Text|Visual|Concept))?(?:\s*\([^)]*\))?\*{0,2}\s*:\*{0,2}\s*\S/im.test(
      unwrappedCosy,
    ) || /Thumbnail(?:\s+(?:Text|Visual|Concept))?[^\n:]{0,30}:\s*\S/i.test(unwrappedCosy);
  const hasBottomDesc =
    /^(?:[-*•]\s*)?(?:\*\*)?(?:YouTube\s+|SEO\s+)?Description(?:\s*\([^)]*\))?\*{0,2}\s*:\*{0,2}/im.test(
      unwrappedCosy,
    );
  const hasExplicitChaptersHeader =
    /^(?:[-*•]\s*)?(?:\*\*)?Chapters?(?:\s*\([^)]*\))?\*{0,2}\s*:\*{0,2}/im.test(unwrappedCosy);
  const hasBottomChapters = hasExplicitChaptersHeader || /^\s*00:00\b/im.test(unwrappedCosy);

  // Enforce YouTube Tags (<= 5 & <= 500 chars) and Hashtags (<= 5; >60 across Description + Hashtags invalidates all hashtags)
  const tagsLineMatch = unwrappedCosy.match(
    /^\s*(?:[-*•]\s*)?(?:\*\*)?Tags?(?:\s*\([^)]*\))?\*{0,2}\s*:\s*\*{0,2}\s*(.+)$/im,
  );
  if (tagsLineMatch?.[1]) {
    const rawTagsStr = tagsLineMatch[1].trim();
    const tagItems = rawTagsStr
      .split(/(?<!\d),(?!\d)|[;|]/)
      .map((item) => item.trim())
      .filter(Boolean);
    if (tagItems.length > 5) {
      issues.push({
        id: 'seo-tags-cap-exceeded',
        severity: 'warning',
        titleFa: `تعداد تگ‌های SEO بیش از سقف ۵ مورد است (${tagItems.length} تگ)`,
        detailFa:
          'طبق خط‌پایه رسمی YouTube SEO و هویت V2.1 (پیش از آپلود سیاست روز یوتیوب را به‌صورت زنده در وب بررسی کنید)، حداکثر ۳ تا ۵ تگ برای ابهام‌زدایی و غلط‌های املایی مجاز است.',
        examples: [`Tags=${tagItems.length}`, tagItems.slice(0, 6).join(', ')],
      });
    }
    if (rawTagsStr.length > 500) {
      issues.push({
        id: 'seo-tags-char-limit-exceeded',
        severity: 'warning',
        titleFa: `طول کل فیلد Tags از سقف ۵۰۰ کاراکتر یوتیوب بیشتر است (${rawTagsStr.length} کاراکتر)`,
        detailFa:
          'محدودیت رسمی فیلد Video Tags در یوتیوب حداکثر ۵۰۰ کاراکتر در مجموع است؛ تگ‌ها را کوتاه و متمرکز کنید (پیش از آپلود سیاست زنده یوتیوب را چک کنید).',
        examples: [`Tags chars=${rawTagsStr.length} (max 500)`],
      });
    }
  }

  const descBlockMatch = unwrappedCosy.match(
    /(?:^|\n)\s*(?:[-*•]\s*)?(?:\*\*)?(?:YouTube\s+|SEO\s+)?Description(?:\s*\([^)]*\))?\*{0,2}\s*:\*{0,2}\s*([\s\S]*?)(?=\n\s*(?:[-*•]\s*)?(?:\*\*)?(?:Chapters?|Tags?|Hashtags?|Pinned\s+Comment|Sources?|References?|Compact\s+Production|AI\s+Disclosure|Evidence\s+Labels?|Asset\s+Log|===|---)\*{0,2}\s*(?::|\n)|$)/im,
  );
  const descWithoutUrls = (descBlockMatch?.[1] ?? '').replace(/https?:\/\/\S+/gi, ' ');
  const descInlineHashtags =
    descWithoutUrls.match(/#(?=[a-z0-9_\p{L}]*[a-z_\p{L}])[a-z0-9_\p{L}]+/giu) ?? [];
  const hashtagsLineMatch = unwrappedCosy.match(
    /^\s*(?:[-*•]\s*)?(?:\*\*)?Hashtags?(?:\s*\([^)]*\))?\*{0,2}\s*:\s*\*{0,2}\s*(.+)$/im,
  );
  const rawHashtagLine = hashtagsLineMatch?.[1]?.trim() ?? '';
  const lineHashMatches = rawHashtagLine ? rawHashtagLine.match(/#[^\s,;#]+/g) : null;
  const hashtagLineItems = rawHashtagLine
    ? lineHashMatches
      ? lineHashMatches
      : rawHashtagLine
          .split(/[\s,;|]+/)
          .map((item) => item.trim())
          .filter(Boolean)
    : [];
  const totalHashtagCount = hashtagLineItems.length + descInlineHashtags.length;
  if (totalHashtagCount > 60) {
    issues.push({
      id: 'seo-hashtags-cap-exceeded',
      severity: 'critical',
      titleFa: `مجموع هشتگ‌ها در Description و Hashtags از ۶۰ مورد عبور کرده و همه را باطل می‌کند (${totalHashtagCount})`,
      detailFa:
        'یوتیوب در صورت وجود بیش از ۶۰ هشتگ در ویدیو (به‌ویژه داخل Description)، تمام هشتگ‌ها را نادیده می‌گیرد. سقف مجاز کانال ۳ تا ۵ هشتگ است (پیش از آپلود سیاست زنده یوتیوب را بررسی کنید).',
      examples: [
        `Total hashtags=${totalHashtagCount} (Hashtags line=${hashtagLineItems.length}, Description=${descInlineHashtags.length})`,
      ],
    });
  } else if (hashtagLineItems.length > 5 || totalHashtagCount > 5) {
    issues.push({
      id: 'seo-hashtags-cap-exceeded',
      severity: 'warning',
      titleFa: `تعداد هشتگ‌های SEO بیش از سقف ۵ مورد است (${totalHashtagCount} هشتگ)`,
      detailFa:
        'فقط ۳ هشتگ اول بالای عنوان نمایش داده می‌شوند و سقف استاندارد کانال ۳ تا ۵ هشتگ است (پیش از آپلود سیاست زنده یوتیوب را بررسی کنید).',
      examples: [
        `Hashtags=${totalHashtagCount}`,
        [...hashtagLineItems, ...descInlineHashtags].slice(0, 6).join(' '),
      ],
    });
  }

  // Enforce CosyVoice 3 Speaker (Mohsen), Speed (1.00x), monotonic timestamps, and realistic WPM math (~152 WPM)
  const speakerMismatches: string[] = [];
  const speedMismatches: string[] = [];
  const missingHeaderMeta: string[] = [];
  const timestampOrderIssues: string[] = [];
  const timestampGapIssues: string[] = [];
  const wpmIssuesCritical: string[] = [];
  const wpmIssuesWarning: string[] = [];
  let prevEndSec: number | undefined;
  let maxEndSec: number | undefined;
  let totalTimedWords = 0;
  const timedSectionStarts: number[] = [];

  for (const sec of sections) {
    if (sec.speaker && sec.speaker.toLowerCase() !== 'mohsen') {
      speakerMismatches.push(`${sec.sectionLabel}: "${sec.speaker}"`);
    }
    if (sec.speed) {
      const speedVal = Number.parseFloat(sec.speed.replace(/x$/i, '').trim());
      if (!Number.isFinite(speedVal) || Math.abs(speedVal - 1.0) > 0.05) {
        speedMismatches.push(`${sec.sectionLabel}: "${sec.speed}"`);
      }
    }
    if (sec.startSec !== undefined && sec.endSec !== undefined) {
      const missingFields: string[] = [];
      if (!sec.speaker) missingFields.push('Speaker:');
      if (!sec.speed) missingFields.push('Speed:');
      if (missingFields.length > 0) {
        missingHeaderMeta.push(`${sec.sectionLabel} (missing ${missingFields.join(' & ')})`);
      }
      timedSectionStarts.push(sec.startSec);
      const durationSec = sec.endSec - sec.startSec;
      if (durationSec <= 0) {
        timestampOrderIssues.push(
          `${sec.sectionLabel}: مدت زمان نامعتبر (${sec.startSec}s→${sec.endSec}s)`,
        );
      } else {
        if (prevEndSec !== undefined && sec.startSec < prevEndSec - 2) {
          timestampOrderIssues.push(
            `${sec.sectionLabel}: هم‌پوشانی/برگشت تایم‌استمپ (${sec.startSec}s < ${prevEndSec}s)`,
          );
        } else if (prevEndSec !== undefined && sec.startSec - prevEndSec > 10) {
          timestampGapIssues.push(
            `${sec.sectionLabel}: شکاف زمانی ${sec.startSec - prevEndSec}s (${prevEndSec}s → ${sec.startSec}s)`,
          );
        }
        const words = normalizeForExactSpokenComparison(sec.spokenText)
          .split(/\s+/)
          .filter(Boolean).length;
        totalTimedWords += words;
        const wpm = (words / durationSec) * 60;
        if ((words >= 6 && wpm > 260) || (words >= 10 && wpm > 225)) {
          wpmIssuesCritical.push(
            `${sec.sectionLabel}: ${words} کلمه در ${durationSec}s (${Math.round(wpm)} WPM — غیرممکن نسبت به ~152 WPM)`,
          );
        } else if (words >= 12 && wpm > 185) {
          wpmIssuesWarning.push(
            `${sec.sectionLabel}: ${words} کلمه در ${durationSec}s (${Math.round(wpm)} WPM — سریع‌تر از ~152 WPM)`,
          );
        } else if (words >= 25 && wpm < 115) {
          wpmIssuesWarning.push(
            `${sec.sectionLabel}: ${words} کلمه در ${durationSec}s (${Math.round(wpm)} WPM — کندتر از ~152 WPM)`,
          );
        }
      }
      prevEndSec = sec.endSec;
      maxEndSec = maxEndSec === undefined ? sec.endSec : Math.max(maxEndSec, sec.endSec);
    }
  }

  const isLikelyShortScript =
    sections.length > 0 &&
    totalTimedWords >= 35 &&
    totalTimedWords <= 210 &&
    maxEndSec !== undefined &&
    maxEndSec >= 20 &&
    maxEndSec <= 95 &&
    !hasExplicitChaptersHeader;
  const hasTopPackaging = hasTopTitle && (isLikelyShortScript || hasTopThumb);
  const hasBottomSeo = hasBottomDesc && (isLikelyShortScript || hasBottomChapters);
  if (sections.length > 0 && (!hasTopPackaging || !hasBottomSeo)) {
    const missingParts = [
      ...(!hasTopTitle ? ['Title در بخش TOP'] : []),
      ...(!isLikelyShortScript && !hasTopThumb ? ['Thumbnail در بخش TOP'] : []),
      ...(!hasBottomDesc ? ['Description در بخش BOTTOM'] : []),
      ...(!isLikelyShortScript && !hasBottomChapters
        ? ['Chapters با شروع 00:00 در بخش BOTTOM']
        : []),
    ];
    issues.push({
      id: 'missing-top-or-bottom-layout',
      severity: 'info',
      titleFa: `بخش بسته‌بندی/سئو در فایل تولیدی ناقص است: ${missingParts.join('، ')}`,
      detailFa: isLikelyShortScript
        ? 'فایل نهایی Shorts باید دست‌کم Title و Description (#Shorts) را در بخش‌های بالا و پایین داشته باشد.'
        : 'فایل نهایی `cosyvoice_production_script.txt` باید چیدمان ۳بخشی (بالا: Title و Thumbnail، بدنه: تایم‌استمپ و A–Q، پایین: Description و Chapters با 00:00) را کامل داشته باشد.',
      examples: missingParts,
    });
  }

  if (speakerMismatches.length > 0) {
    issues.push({
      id: 'cosy-speaker-mismatch',
      severity: 'critical',
      titleFa: `گوینده نادرست در هدر CosyVoice (${speakerMismatches.length} بخش)`,
      detailFa: 'طبق مشخصات CosyVoice 3 v4.0، مقدار `Speaker:` باید دقیقاً `Mohsen` باشد.',
      examples: speakerMismatches.slice(0, 4),
    });
  }
  if (speedMismatches.length > 0) {
    issues.push({
      id: 'cosy-speed-mismatch',
      severity: 'critical',
      titleFa: `سرعت نادرست در هدر CosyVoice (${speedMismatches.length} بخش)`,
      detailFa: 'طبق مشخصات CosyVoice 3 v4.0، مقدار `Speed:` باید دقیقاً `1.00x` باشد.',
      examples: speedMismatches.slice(0, 4),
    });
  }
  if (missingHeaderMeta.length > 0) {
    issues.push({
      id: 'cosy-missing-header-meta',
      severity: 'warning',
      titleFa: `هدر ناقص CosyVoice (${missingHeaderMeta.length} بخش بدون Speaker/Speed)`,
      detailFa:
        'هر بخش تایم‌استمپ‌شده باید صراحتاً `Speaker: Mohsen | Speed: 1.00x` داشته باشد تا تنظیمات کلون صدا در تولید گم نشود.',
      examples: missingHeaderMeta.slice(0, 4),
    });
  }
  if (timestampOrderIssues.length > 0) {
    issues.push({
      id: 'cosy-timestamp-order-invalid',
      severity: 'critical',
      titleFa: `خطای ترتیب یا مدت تایم‌استمپ‌ها (${timestampOrderIssues.length} مورد)`,
      detailFa: 'تایم‌استمپ‌های بدنه باید صعودی، بدون برگشت و دارای مدت زمان مثبت باشند.',
      examples: timestampOrderIssues.slice(0, 4),
    });
  }
  if (timestampGapIssues.length > 0) {
    issues.push({
      id: 'cosy-timestamp-gap-warning',
      severity: 'warning',
      titleFa: `شکاف زمانی بزرگ بین بخش‌های CosyVoice (${timestampGapIssues.length} مورد)`,
      detailFa: 'بین پایان یک بخش و شروع بخش بعدی بیش از ۱۰ ثانیه فاصله افتاده است.',
      examples: timestampGapIssues.slice(0, 4),
    });
  }
  if (wpmIssuesCritical.length > 0) {
    issues.push({
      id: 'cosy-wpm-drift-critical',
      severity: 'critical',
      titleFa: `انحراف غیرممکن زمان‌بندی WPM (${wpmIssuesCritical.length} بخش)`,
      detailFa:
        'تایم‌استمپ‌های CosyVoice باید از فرمول ریاضی `کلمات گفتاری ÷ 152 WPM` محاسبه شوند (بیش از 225 WPM غیرقابل‌خواندن است).',
      examples: wpmIssuesCritical.slice(0, 4),
    });
  }
  if (wpmIssuesWarning.length > 0) {
    issues.push({
      id: 'cosy-wpm-drift-warning',
      severity: 'warning',
      titleFa: `انحراف زمان‌بندی WPM نسبت به ~152 WPM (${wpmIssuesWarning.length} بخش)`,
      detailFa: 'مدت تخمینی این بخش‌ها نسبت به نرخ استاندارد ~152 WPM خیلی سریع یا خیلی کند است.',
      examples: wpmIssuesWarning.slice(0, 4),
    });
  }
  if (totalTimedWords >= 35 && maxEndSec !== undefined && maxEndSec > 0) {
    const expectedSec = (totalTimedWords / 152) * 60;
    const driftRatio = Math.abs(maxEndSec - expectedSec) / expectedSec;
    if (driftRatio > 0.25) {
      issues.push({
        id: 'cosy-total-duration-drift',
        severity: 'warning',
        titleFa: `انحراف مدت کل ویدیو (${maxEndSec}s در برابر تخمین ${Math.round(expectedSec)}s برای ${totalTimedWords} کلمه)`,
        detailFa:
          'جمع تایم‌استمپ‌های بدنه بیش از ۲۵٪ با زمان گفتار واقعی در نرخ ~152 WPM اختلاف دارد.',
        examples: [
          `Actual end=${maxEndSec}s`,
          `Expected@152WPM=${Math.round(expectedSec)}s`,
          `Drift=${Math.round(driftRatio * 100)}%`,
        ],
      });
    }
  }

  // Verify BODY vs BOTTOM Chapters timestamp alignment & YouTube chapter rules when a Chapters: block exists
  const chaptersSectionMatch = unwrappedCosy.match(
    /(?:^|\n)\s*(?:[-*•]\s*)?(?:\*\*)?Chapters?(?:\s*\([^)]*\))?\*{0,2}\s*:\*{0,2}\s*\n([\s\S]{1,2500})/i,
  );
  if (chaptersSectionMatch?.[1]) {
    const chapterLines = chaptersSectionMatch[1].split('\n');
    const parsedChapters: Array<{ sec: number; line: string }> = [];
    const mismatchedChapters: string[] = [];
    for (const rawLine of chapterLines) {
      const chTrim = rawLine.trim();
      if (!chTrim) {
        if (parsedChapters.length > 0) break;
        continue;
      }
      if (
        /^(?:[-*•]\s*)?\*{0,2}(?:Tags?|Hashtags?|Pinned\s+Comment|AI\s+Disclosure|Evidence\s+Labels?|Asset|ESA|Compact\s+Production|===|---)/i.test(
          chTrim,
        )
      ) {
        break;
      }
      const chMatch = chTrim.match(/^(\d{1,2}:\d{2}(?::\d{2})?)\s+\S+/);
      if (!chMatch?.[1]) {
        if (parsedChapters.length > 0) break;
        continue;
      }
      const chSec = parseClockToSeconds(chMatch[1]);
      if (chSec === undefined) continue;
      parsedChapters.push({ sec: chSec, line: chTrim.slice(0, 60) });
      if (timedSectionStarts.length > 0) {
        const hasBodyMatch = timedSectionStarts.some((s) => Math.abs(s - chSec) <= 2);
        if (!hasBodyMatch) {
          mismatchedChapters.push(chTrim.slice(0, 60));
        }
      }
    }
    if (mismatchedChapters.length > 0) {
      issues.push({
        id: 'chapter-body-mismatch',
        severity: 'critical',
        titleFa: `عدم تطابق چپترهای BOTTOM با تایم‌استمپ‌های BODY (${mismatchedChapters.length} مورد)`,
        detailFa:
          'تمام زمان‌های `Chapters:` در پایین فایل باید با زمان شروع بخش‌های بدنه (با تلرانس حداکثر ۲ ثانیه) یکسان باشند.',
        examples: mismatchedChapters.slice(0, 4),
      });
    }
    if (parsedChapters.length > 0) {
      const ytViolations: string[] = [];
      if (parsedChapters[0].sec !== 0) {
        ytViolations.push(`اولین چپتر باید 00:00 باشد (الان ${parsedChapters[0].line})`);
      }
      if (parsedChapters.length < 3) {
        ytViolations.push(`حداقل ۳ چپتر لازم است (الان ${parsedChapters.length})`);
      }
      for (let i = 1; i < parsedChapters.length; i += 1) {
        const prev = parsedChapters[i - 1];
        const curr = parsedChapters[i];
        if (curr.sec <= prev.sec) {
          ytViolations.push(`ترتیب صعودی نیست: "${curr.line}" پس از "${prev.line}"`);
        } else if (curr.sec - prev.sec < 10) {
          ytViolations.push(`فاصله کمتر از ۱۰ ثانیه (${curr.sec - prev.sec}s): "${curr.line}"`);
        }
      }
      if (ytViolations.length > 0) {
        issues.push({
          id: 'youtube-chapter-rules-invalid',
          severity: 'warning',
          titleFa: `نقض قواعد چپتر یوتیوب (${ytViolations.length} مورد)`,
          detailFa:
            'طبق قواعد نمایش چپتر یوتیوب (پیش از آپلود سیاست روز را چک کنید)، چپترها باید با `00:00` شروع شوند، حداقل ۳ مورد باشند، صعودی باشند و حداقل ۱۰ ثانیه فاصله داشته باشند.',
          examples: ytViolations.slice(0, 4),
        });
      }
    }
  }

  const hasCriticalIssue = issues.some((i) => i.severity === 'critical');
  const ok =
    !hasCriticalIssue &&
    sections.length > 0 &&
    exactOrderedMatch &&
    cosySentences.length > 0 &&
    cleanSentences.length > 0 &&
    cosySentences.length === cleanSentences.length &&
    missingInClean.length === 0 &&
    extraInClean.length === 0 &&
    orderMismatchCount === 0 &&
    invalidInstructions.length === 0 &&
    pauseTagCount === 0 &&
    forbiddenCosyTags.length === 0 &&
    unverifiedCosyTags.length === 0 &&
    unknownBracketTags.length === 0 &&
    !hasUnbalancedStrong &&
    cleanMetadataLeaks.length === 0;

  const summaryFa = ok
    ? `هم‌ترازی دقیق دو فایل تأیید شد (${sections.length} بخش CosyVoice، ${matchedSentenceCount}/${cosySentences.length} جمله منطبق، تطابق کاراکتربه‌کاراکتر 100٪، بدون [PAUSE] و بدون نشت متادیتا).`
    : `ناهماهنگی در دو فایل شناسایی شد (${issues.length} مورد — ${matchedSentenceCount}/${Math.max(cosySentences.length, cleanSentences.length)} جمله هم‌تراز${exactOrderedMatch ? '' : '، عدم تطابق دقیق متنی'}).`;

  return {
    ok,
    exactOrderedMatch,
    normalizedCosyLength: cosyExactNorm.length,
    normalizedCleanLength: cleanExactNorm.length,
    ...(firstMismatch ? { firstMismatch } : {}),
    cosySectionCount: sections.length,
    cosySentenceCount: cosySentences.length,
    cleanSentenceCount: cleanSentences.length,
    matchedSentenceCount,
    missingInClean,
    extraInClean,
    orderMismatchCount,
    invalidInstructions,
    pauseTagCount,
    cleanMetadataLeaks,
    issues,
    summaryFa,
  };
}
