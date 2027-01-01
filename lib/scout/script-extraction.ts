import { COSYVOICE_INSTRUCTIONS, OUTPUT_DELIMITERS } from './channel-blueprint';

export interface CleanScriptExtractionResult {
  cleanText: string;
  extracted: boolean;
  extractionMode: 'delimiter' | 'stripped_meta' | 'raw';
  strippedReasonsFa: string[];
  strippedChars: number;
  hasExplicitCleanSection?: boolean;
}

export interface CosyVoiceTimedExtractionResult {
  text: string;
  extracted: boolean;
  sectionCount: number;
}

const COSY_STRUCTURAL_STOP_RE =
  /^(?:===|-{3,}|\*{3,}|(?:[-*•]\s*|\*{1,2}|#{1,4}\s*)*(?:BOTTOM(?:\s*\([^)]+\))?\s*(?::|$)|TOP\s*\([^)]+\)\s*:?|Compact\s+Production\s+Card\b|Production\s+Card\b|SEO\s+Package\s*:)|#{1,4}\s*(?:SEO|BOTTOM|TOP|DESCRIPTION|TAGS|HASHTAGS|CHAPTERS|COMPACT\s+PRODUCTION\s+CARD|PRODUCTION\s+CARD)\b)/i;
const COSY_SOFT_FOOTER_LABEL_RE =
  /^(?:[-*•]\s*)?\*{0,2}(?:YouTube\s+Description|SEO\s+Description|Description|Chapters?|Tags?|Hashtags?|Pinned\s+Comment|Alternate\s+Titles?|Winning\s+Title|Title|Thumbnail(?:\s+Text|\s+Visual)?|AI\s+Disclosure|Evidence\s+Labels?|ESA\/Webb(?:\s+CC\s+BY\s+4\.0)?(?:\s+credit\s+check)?|Asset\s+Log)\*{0,2}\s*:/i;
const COSY_UNCONDITIONAL_FOOTER_LABEL_RE =
  /^(?:[-*•]\s*)?\*{0,2}(?:YouTube\s+Description|SEO\s+Description|Chapters?|Tags?|Hashtags?|Pinned\s+Comment|SEO\s+Package|AI\s+Disclosure|Evidence\s+Labels?|Asset\s+Log)\*{0,2}\s*:/i;
const COSY_CHAPTER_TIMESTAMP_STOP_RE = /^\d{1,2}:\d{2}(?::\d{2})?\s+\S+/;
const COSY_SPOKEN_CLOCK_LINE_RE =
  /^\d{1,2}:\d{2}(?::\d{2})?\s+(?:midnight|noon|am|pm|a\.m\.|p\.m\.|utc|gmt|est|edt|cst|cdt|mst|mdt|pst|pdt|cet|cest|ist|jst|o['’]?clock|in\s+the\s+(?:morning|afternoon|evening|night)|on\s+|at\s+|of\s+|the\s+|when\s+|after\s+|before\s+|every\s+|each\s+|is\s+|was\s+|were\s+)\b/i;

const COSY_SECTION_HEADER_RE =
  /^(?:[-*•]\s*|\*{1,2}|#{1,4}\s*)*(?:Section\s+\d+\s+)?\[\s*(\d{1,2}:\d{2}(?::\d{2})?)\s*[–—-]\s*(\d{1,2}:\d{2}(?::\d{2})?)\s*\]/i;
const COSY_INLINE_CODE_RE = /\[COSYVOICE\s+([A-Z0-9]+)\]/i;
const TIMESTAMP_RANGE_RE = /\[\s*\d{1,2}:\d{2}(?::\d{2})?\s*[–—-]\s*\d{1,2}:\d{2}(?::\d{2})?\s*\]/;
const TIMESTAMP_RANGE_GLOBAL_RE =
  /\[\s*\d{1,2}:\d{2}(?::\d{2})?\s*[–—-]\s*\d{1,2}:\d{2}(?::\d{2})?\s*\]/g;
const BARE_LINE_START_TIMESTAMP_RANGE_RE =
  /^\s*\d{1,2}:\d{2}(?::\d{2})?\s*[–—-]\s*\d{1,2}:\d{2}(?::\d{2})?\s*/;
const MARKDOWN_CODE_FENCE_LINE_RE = /^```[a-z0-9_-]*\s*$/i;
const OUTPUT_DELIMITER_LINE_RE =
  /^\*{0,2}===\s*(?:CLEAN_TTS_SCRIPT|COSYVOICE_TIMED_SCRIPT|PACKAGING_AND_HOOKS|DIRECTOR_SCRIPT_AND_EDIT_CUES|RESEARCH_AND_SOURCES|COSYVOICE\s+PRODUCTION\s+SCRIPT)(?:_(?:START|END))?\s*===\*{0,2}$/i;
const CLEAN_FILE_HEADER_STOP_RE =
  /^(?:[*_`#>\s=-]*)(?:(?:File|Part|Output)\s*(?:#?\d+\s*[:—–-]\s*)?)?(?:clean_tts_script(?:\.txt)?|Clean\s+TTS\s+Script(?:\s*\([^)\n]*\))?)(?:\s*\([^)\n]*\))?(?:[*_`\s=-]*)\s*:?\s*$/i;
const COSY_FILE_HEADER_STOP_RE =
  /^(?:[*_`#>\s=-]*)(?:(?:File|Part|Output)\s*(?:#?\d+\s*[:—–-]\s*)?)?(?:cosyvoice_production_script(?:\.txt)?|CosyVoice(?:\s+3)?(?:\s+Timed)?(?:\s+Production)?\s+Script(?:\s*\([^)\n]*\))?)(?:\s*\([^)\n]*\))?(?:[*_`\s=-]*)\s*:?\s*$/i;
const SCRIPT_FILENAME_HEADER_LINE_RE = new RegExp(
  `(?:${CLEAN_FILE_HEADER_STOP_RE.source})|(?:${COSY_FILE_HEADER_STOP_RE.source})`,
  'i',
);
const ANY_OUTPUT_DELIMITER_STOP_RE =
  /(?:^|\n)[ \t]*\*{0,2}===\s*(?:CLEAN_TTS_SCRIPT|COSYVOICE_TIMED_SCRIPT|PACKAGING_AND_HOOKS|DIRECTOR_SCRIPT_AND_EDIT_CUES|RESEARCH_AND_SOURCES)_(?:START|END)\s*===\*{0,2}/i;
const CLEAN_TTS_METADATA_LINE_RE =
  /^(?:[*_]{0,2}|#{1,4}\s*)?(?:Winning\s+Title|Alternate\s+Titles?|Title|Thumbnail(?:\s+(?:Text|Visual|Concept))?|YouTube\s+Description|SEO\s+Description|Description|Chapters?|Tags?|Hashtags?|Pinned\s+Comment|SEO\s+Package|AI\s+Disclosure|Evidence\s+Labels?|Asset\s+Log|Sources?|References?|Speaker|Speed|Code|Section|Instruction)[*_]{0,2}\s*:\s*[*_]{0,2}\s*\S/i;

const EDITING_CUE_RE =
  /\[(?:B-ROLL|ON-SCREEN\s*TEXT|SFX|PAUSE|MUSIC\s*SHIFT|PATTERN\s*INTERRUPT|EVIDENCE\s*OVERLAY|COSYVOICE|INSTRUCTION|OBSERVED\s*IMAGE|MEASURED\s*DATA|MODEL\s*\/?\s*SIMULATION|ARTIST'?S?\s*CONCEPT|RECONSTRUCTION|CUT|VISUAL|CHAPTER|SCENE|NOTE)(?:[:\s][^\]]*)?\]/gi;

const AI_META_OPENING_LINE_RE =
  /^(?:sure[!,.]|certainly[!,.]|of course[!,.]|great[!,.]|absolutely[!,.]|below is|here(?:'s|’s| is) (?:the|your|a)\b|i(?:'ve|’ve| have) (?:written|revised|rewritten|updated|prepared|polished)\b|\[WEB SEARCH UNAVAILABLE\])/i;

const AI_META_CLOSING_LINE_RE =
  /^(?:i hope this helps|let me know if|would you like me to|feel free to ask|(?:[*_]{0,2}|#{1,4}\s*)(?:notes?(?:\s+for\s+(?:mohsen|the\s+editor|editor|narrator|producer|production|speaker|voiceover|[a-z][a-z0-9_-]*))?|producer\s+notes?|production\s+notes?|editor(?:'s|’s)?\s+notes?)(?:[*_]{0,2})\s*:|disclaimer:|sources?:|references?:|claim\s*\||seo package|seo keywords?:|primary seo keyword:|keywords?:|pinned comment|chapter timestamps|alternate titles?:|final audit report|audit report|human audit|self-audit|===\s*research_and_sources_start\s*===|research_and_sources_start)/i;
const STRONG_PRODUCER_NOTE_LINE_RE =
  /^\s*(?:[*_]{1,2}|#{1,4}\s*)?(?:notes?\s+for\s+[a-z][a-z0-9 _-]{1,32}|producer\s+notes?|production\s+notes?|editor(?:'s|’s)?\s+notes?|notes?)\s*(?:[*_]{0,2})\s*:/i;

const MARKDOWN_TABLE_LINE_RE = /^\s*\|.+\|\s*$/;
const MARKDOWN_DIVIDER_RE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const MARKDOWN_SECTION_STOP_RE =
  /^(?:#{1,4}\s*(?:\d+\.\s*)?(?:source|fact|verification|seo|chapter|pinned comment|pre-recording|asset|license|packaging|research|angle delta|winning triangle|claim[–-]evidence|final audit report|audit report|human audit|self-audit)|===\s*research_and_sources_start\s*===)/i;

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

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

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

function parseHeaderSpeakerSpeed(line: string): {
  speaker?: string;
  speed?: string;
} {
  const speakerMatch = line.match(/\bSpeaker\*{0,2}\s*:\*{0,2}\s*([^|\n]+)/i);
  const speedMatch = line.match(/\bSpeed\*{0,2}\s*:\*{0,2}\s*([^|\n]+)/i);
  const speaker = cleanHeaderMetaValue(speakerMatch?.[1]);
  const speed = cleanHeaderMetaValue(speedMatch?.[1]);
  return {
    ...(speaker ? { speaker } : {}),
    ...(speed ? { speed } : {}),
  };
}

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
      prevLineBlank = !trimmed;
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
        sectionLabel:
          cleanHeaderMetaValue(secMatch?.[1]) ||
          cleanHeaderMetaValue(trimmed.slice(0, 60)) ||
          'Section',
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
      if (
        sections.length > 0 &&
        /^(?:[-*•]{1,3}\s*|\*{1,2}|#{1,4}\s*)*(?:BOTTOM(?:\s*\([^)]+\))?\s*(?::|$)|Compact\s+Production\s+Card\b|Production\s+Card\b|SEO\s+Package\s*:)|#{1,4}\s*(?:BOTTOM|SEO)\b/i.test(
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
      const val = cleanHeaderMetaValue(headerMetaMatch[2]);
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

/**
 * Pure structural detector for CosyVoice 3 production script files (file 1),
 * resilient to missing delimiters or pasted raw text. Performs zero quality judgment.
 */
export function isLikelyCosyVoiceProductionScript(raw: string): boolean {
  const normalized = raw.replace(/\r\n/g, '\n').trim();
  if (!normalized) return false;
  const hasTimestamp = TIMESTAMP_RANGE_RE.test(normalized);
  const hasInstruction = /^\s*\*{0,2}Instruction\*{0,2}\s*:\*{0,2}/im.test(normalized);
  const hasTextToSynth = /^\s*\*{0,2}Text(?:\s+to\s+synthesize)?\*{0,2}\s*:\*{0,2}/im.test(
    normalized,
  );
  const hasCosyCode = /\[COSYVOICE\s+[A-Q0-9]+\]/i.test(normalized);
  const hasStartDelim = normalized
    .toLowerCase()
    .includes(OUTPUT_DELIMITERS.cosyTimedScriptStart.toLowerCase());
  return (
    hasStartDelim ||
    (hasTimestamp && (hasInstruction || hasTextToSynth || hasCosyCode)) ||
    (hasInstruction && hasTextToSynth)
  );
}

/**
 * Pure extractor for the CosyVoice 3 timed production script block from raw AI output.
 */
const COSY_INSTRUCTION_MAP = new Map(
  COSYVOICE_INSTRUCTIONS.map((entry) => [entry.code.toUpperCase(), entry.enInstruction]),
);
const COSY_INSTRUCTION_SHORTHAND_RE =
  /^(\s*\*{0,2}Instruction\*{0,2}\s*:\*{0,2}\s*)(?:\*{1,2}|`)?(?:Code\s*[:-]?\s*)?(?:\[\s*COSYVOICE\s+([A-Q])(?:\s*[—–-][^\]]*)?\s*\]|COSYVOICE\s+([A-Q])|([A-Q]))(?:\*{1,2}|`)?(?:\s*\([^)\n]{1,60}\))?\.?\s*$/i;

/**
 * Expands unambiguous bare shorthand lines like `Instruction: [COSYVOICE B]`,
 * `**Instruction:** [COSYVOICE B]`, ``Instruction: `[COSYVOICE B]` ``, or `Instruction: K`
 * into the canonical verbatim A–Q CosyVoice 3 instruction text. Leaves full prose instructions
 * and spoken `Text to synthesize:` narration untouched.
 */
export function hydrateCosyVoiceInstructions(rawText: string): {
  text: string;
  expandedCount: number;
} {
  if (!rawText) return { text: '', expandedCount: 0 };
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  let expandedCount = 0;
  let inSpokenText = false;
  let prevLineBlank = true;

  const out = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed) {
      prevLineBlank = true;
      return line;
    }
    if (
      COSY_SECTION_HEADER_RE.test(trimmed) ||
      /^\s*(?:[-*•]\s*)?\*{0,2}Section\*{0,2}\s*:\*{0,2}/i.test(trimmed) ||
      /^\s*\*{0,2}Instruction\*{0,2}\s*:\*{0,2}/i.test(trimmed)
    ) {
      if (
        /^\s*\*{0,2}Instruction\*{0,2}\s*:\*{0,2}/i.test(trimmed) &&
        (!inSpokenText || prevLineBlank)
      ) {
        const match = COSY_INSTRUCTION_SHORTHAND_RE.exec(line);
        const code = (match?.[2] ?? match?.[3] ?? match?.[4] ?? '').toUpperCase();
        const canonical = code ? COSY_INSTRUCTION_MAP.get(code) : undefined;
        if (match && canonical) {
          expandedCount += 1;
          inSpokenText = false;
          prevLineBlank = false;
          return `${match[1]}${canonical}`;
        }
      }
      if (
        COSY_SECTION_HEADER_RE.test(trimmed) ||
        /^\s*(?:[-*•]\s*)?\*{0,2}Section\*{0,2}\s*:\*{0,2}/i.test(trimmed)
      ) {
        inSpokenText = false;
      }
      prevLineBlank = false;
      return line;
    }
    if (/^\s*\*{0,2}Text(?:\s+to\s+synthesize)?\*{0,2}\s*:\*{0,2}/i.test(trimmed)) {
      inSpokenText = true;
      prevLineBlank = false;
      return line;
    }
    prevLineBlank = false;
    return line;
  });

  return {
    text: expandedCount > 0 ? out.join('\n') : rawText,
    expandedCount,
  };
}

export function extractCosyVoiceTimedScriptFromAiOutput(
  rawInput: string,
): CosyVoiceTimedExtractionResult {
  const normalized = rawInput.replace(/\r\n/g, '\n').trim();
  if (!normalized) return { text: '', extracted: false, sectionCount: 0 };

  const startRe = new RegExp(escapeRegExp(OUTPUT_DELIMITERS.cosyTimedScriptStart), 'i');
  const startMatch = startRe.exec(normalized);
  if (startMatch) {
    const afterStart = normalized.slice(startMatch.index + startMatch[0].length);
    const inner = sliceDelimitedBody(afterStart, OUTPUT_DELIMITERS.cosyTimedScriptEnd);
    if (inner) {
      const sectionCount = (inner.match(TIMESTAMP_RANGE_GLOBAL_RE) ?? []).length;
      return {
        text: hydrateCosyVoiceInstructions(inner).text,
        extracted: true,
        sectionCount,
      };
    }
  }

  // If AI omitted === COSYVOICE_TIMED_SCRIPT_START ===, slice from an explicit CosyVoice file header (or start)
  // and drop leading chatter + any subsequent Clean TTS / Research section.
  const rawLines = normalized.split('\n');
  let startSliceIdx = 0;
  const explicitCosyIdx = rawLines.findIndex((ln) => COSY_FILE_HEADER_STOP_RE.test(ln.trim()));
  if (explicitCosyIdx >= 0) {
    startSliceIdx = explicitCosyIdx + 1;
  } else {
    while (startSliceIdx < Math.min(8, rawLines.length)) {
      const t = (rawLines[startSliceIdx] ?? '').trim();
      if (!t || AI_META_OPENING_LINE_RE.test(t) || COSY_FILE_HEADER_STOP_RE.test(t)) {
        startSliceIdx += 1;
        continue;
      }
      break;
    }
  }
  let endSliceIdx = rawLines.length;
  let sawCosyMarker = false;
  for (let i = startSliceIdx; i < rawLines.length; i += 1) {
    const t = (rawLines[i] ?? '').trim();
    if (
      COSY_SECTION_HEADER_RE.test(t) ||
      /^\*{0,2}(?:Instruction|Text(?:\s+to\s+synthesize)?)\*{0,2}\s*:/i.test(t)
    ) {
      sawCosyMarker = true;
    }
    if (
      sawCosyMarker &&
      (CLEAN_FILE_HEADER_STOP_RE.test(t) ||
        /^\*{0,2}===\s*(?:CLEAN_TTS_SCRIPT|DIRECTOR_SCRIPT_AND_EDIT_CUES|RESEARCH_AND_SOURCES)_START\s*===\*{0,2}$/i.test(
          t,
        ))
    ) {
      endSliceIdx = i;
      break;
    }
  }
  let rawWorking = rawLines.slice(startSliceIdx, endSliceIdx).join('\n').trim();
  const fencedCosyMatch = rawWorking.match(
    /^```(?:text|txt|markdown|md)?\s*\n([\s\S]+?)\n```\s*$/i,
  );
  if (fencedCosyMatch?.[1]) {
    rawWorking = fencedCosyMatch[1].trim();
  } else {
    rawWorking = rawWorking
      .split('\n')
      .filter((line) => !MARKDOWN_CODE_FENCE_LINE_RE.test(line.trim()))
      .join('\n')
      .trim();
  }

  const timestampMatches = rawWorking.match(TIMESTAMP_RANGE_GLOBAL_RE) ?? [];
  const sectionLineMatches =
    rawWorking.match(/^\s*(?:[-*•]\s*)?\*{0,2}Section\*{0,2}\s*:\*{0,2}/gim) ?? [];
  const hasInstructionLine = /^\s*\*{0,2}Instruction\*{0,2}\s*:\*{0,2}/im.test(rawWorking);
  const hasTextToSynthLine = /^\s*\*{0,2}Text(?:\s+to\s+synthesize)?\*{0,2}\s*:\*{0,2}/im.test(
    rawWorking,
  );
  if (
    (timestampMatches.length > 0 && (hasInstructionLine || hasTextToSynthLine)) ||
    (hasInstructionLine && hasTextToSynthLine)
  ) {
    return {
      text: hydrateCosyVoiceInstructions(rawWorking).text,
      extracted: true,
      sectionCount: Math.max(timestampMatches.length, sectionLineMatches.length, 1),
    };
  }

  return { text: '', extracted: false, sectionCount: 0 };
}

function extractSpokenLinesFromRawCosyFile(rawText: string): string {
  const parsedSections = parseCosyVoiceSections(rawText);
  if (parsedSections.length > 0) {
    const joinedFromSections = parsedSections
      .map((s) => s.spokenText.trim())
      .filter(Boolean)
      .join('\n\n')
      .trim();
    if (joinedFromSections) return joinedFromSections;
  }
  const lines = rawText.replace(/\r\n/g, '\n').split('\n');
  const spokenBlocks: string[] = [];
  let inTextBlock = false;
  let currentPara: string[] = [];

  const flushPara = () => {
    const joined = currentPara.join(' ').replace(/\s+/g, ' ').trim();
    if (joined) spokenBlocks.push(joined);
    currentPara = [];
  };

  let prevLineBlank = true;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    const synthMatch = trimmed.match(
      /^\*{0,2}Text(?:\s+to\s+synthesize)?\*{0,2}\s*:\*{0,2}\s*(.*)$/i,
    );
    if (synthMatch) {
      flushPara();
      inTextBlock = true;
      const firstPart = (synthMatch[1] ?? '').trim();
      if (firstPart) currentPara.push(firstPart);
      prevLineBlank = false;
      continue;
    }
    let nextNonEmptyLine = '';
    for (let j = i + 1; j < lines.length; j += 1) {
      const candidate = lines[j]?.trim() ?? '';
      if (candidate) {
        nextNonEmptyLine = candidate;
        break;
      }
    }
    const tsLooksLikeHeader =
      COSY_SECTION_HEADER_RE.test(trimmed) &&
      (!inTextBlock ||
        COSY_INLINE_CODE_RE.test(trimmed) ||
        /\|\s*(?:Section|Code|Speaker|Speed)\s*:/i.test(trimmed) ||
        /^\*{0,2}(?:Instruction|Section|Code|Speaker|Speed|Text(?:\s+to\s+synthesize)?)\*{0,2}\s*:\*{0,2}/i.test(
          nextNonEmptyLine,
        ));
    const isHardHeader =
      tsLooksLikeHeader ||
      /^\*{0,2}Instruction\*{0,2}\s*:\*{0,2}/i.test(trimmed) ||
      ((prevLineBlank || !inTextBlock) &&
        /^\*{0,2}(?:Section|Code|Speaker|Speed)\*{0,2}\s*:\*{0,2}/i.test(trimmed));
    if (
      CLEAN_FILE_HEADER_STOP_RE.test(trimmed) &&
      (spokenBlocks.length > 0 || currentPara.length > 0)
    ) {
      flushPara();
      break;
    }
    if (
      isHardHeader ||
      isCosyStopFooterLine(trimmed, prevLineBlank, inTextBlock, nextNonEmptyLine)
    ) {
      flushPara();
      inTextBlock = false;
      prevLineBlank = false;
      continue;
    }
    if (inTextBlock) {
      if (!trimmed) {
        flushPara();
      } else {
        currentPara.push(trimmed);
      }
    }
    prevLineBlank = !trimmed;
  }
  flushPara();
  return spokenBlocks.join('\n\n').trim();
}

/**
 * Pure extractor for the Clean TTS Script narration text from raw AI output.
 * Strips delimiters, AI meta chatter, source tables, editing cues, and CosyVoice headers.
 * Performs zero quality scoring or script auditing.
 */
const CLEAN_TTS_INLINE_TAG_RE =
  /\*{0,2}\[(?:B-ROLL|ON-SCREEN\s*TEXT|SFX|PAUSE|MUSIC\s*SHIFT|PATTERN\s*INTERRUPT|EVIDENCE\s*OVERLAY|COSYVOICE|INSTRUCTION|OBSERVED\s*IMAGE|MEASURED\s*DATA|MODEL\s*\/?\s*SIMULATION|ARTIST'?S?\s*CONCEPT|RECONSTRUCTION|CUT|VISUAL|CHAPTER|SCENE|NOTE|BREATH|QUICK_BREATH|SIGH|LAUGHTER|COUGH|HISSING|VOCALIZED-NOISE|LIPSMACK|CLUCKING|NOISE)(?:[:\s][^\]]*)?\]\*{0,2}/gi;
const CLEAN_TTS_HTML_TAG_RE = /<\/?(?:strong|laughter|em|b|i|span|div|br)\b[^>]*>/gi;

function sanitizeCleanTtsText(raw: string): { text: string; strippedCount: number } {
  const originalLen = raw.length;
  const lines = raw.split('\n');
  const cleanedLines: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      cleanedLines.push('');
      continue;
    }
    if (
      MARKDOWN_CODE_FENCE_LINE_RE.test(trimmed) ||
      OUTPUT_DELIMITER_LINE_RE.test(trimmed) ||
      SCRIPT_FILENAME_HEADER_LINE_RE.test(trimmed) ||
      MARKDOWN_TABLE_LINE_RE.test(trimmed) ||
      MARKDOWN_DIVIDER_RE.test(trimmed) ||
      CLEAN_TTS_METADATA_LINE_RE.test(trimmed)
    ) {
      continue;
    }
    const stripped = line
      .replace(/[\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF]/g, '')
      .replace(/^\s*\*{0,2}Text(?:\s+to\s+synthesize)?\*{0,2}\s*:\*{0,2}\s*/i, '')
      .replace(/^#{1,6}\s+/, '')
      .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/gi, '$1')
      .replace(/https?:\/\/\S+/gi, ' ')
      .replace(BARE_LINE_START_TIMESTAMP_RANGE_RE, '')
      .replace(TIMESTAMP_RANGE_GLOBAL_RE, ' ')
      .replace(/\[\s*\d{1,2}:\d{2}(?::\d{2})?\s*\]/g, ' ')
      .replace(
        new RegExp(`([ \\t]*)(?:${CLEAN_TTS_INLINE_TAG_RE.source})([ \\t]*)(?=[,.!?;:])`, 'gi'),
        '',
      )
      .replace(CLEAN_TTS_INLINE_TAG_RE, ' ')
      .replace(CLEAN_TTS_HTML_TAG_RE, '')
      .replace(/\*{2,}/g, '')
      .replace(/[ \t]{2,}/g, ' ')
      .trim();
    if (stripped) {
      cleanedLines.push(stripped);
    }
  }
  const text = cleanedLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return {
    text,
    strippedCount: Math.max(0, originalLen - text.length),
  };
}

export function extractCleanScriptFromAiOutput(rawInput: string): CleanScriptExtractionResult {
  const normalized = rawInput.replace(/\r\n/g, '\n').trim();
  if (!normalized) {
    return {
      cleanText: '',
      extracted: false,
      extractionMode: 'raw',
      strippedReasonsFa: [],
      strippedChars: 0,
    };
  }

  const strippedReasonsFa: string[] = [];

  const startRe = new RegExp(escapeRegExp(OUTPUT_DELIMITERS.cleanScriptStart), 'i');
  const startMatch = startRe.exec(normalized);
  if (startMatch) {
    const afterStart = normalized.slice(startMatch.index + startMatch[0].length);
    const inner = sliceDelimitedBody(afterStart, OUTPUT_DELIMITERS.cleanScriptEnd);
    if (inner.length > 0) {
      const sanitized = sanitizeCleanTtsText(inner);
      const finalClean = sanitized.text;
      strippedReasonsFa.push('بلوک ایزوله Clean TTS Script از بین توضیحات و منابع جدا شد');
      if (sanitized.strippedCount > 0) {
        strippedReasonsFa.push('تگ‌های تولیدی/غیرگفتاری و جداول Markdown از فایل تمیز TTS پاک شدند');
      }
      return {
        cleanText: finalClean,
        extracted: true,
        extractionMode: 'delimiter',
        strippedReasonsFa,
        strippedChars: Math.max(0, normalized.length - finalClean.length),
        hasExplicitCleanSection: true,
      };
    }
  }

  let working = normalized;
  let didStrip = false;
  let hasExplicitCleanHeader = false;

  const cosyBlockRe = new RegExp(
    `${escapeRegExp(OUTPUT_DELIMITERS.cosyTimedScriptStart)}[\\s\\S]*?(?:${escapeRegExp(OUTPUT_DELIMITERS.cosyTimedScriptEnd)}|(?=${ANY_OUTPUT_DELIMITER_STOP_RE.source})|$)`,
    'gi',
  );
  if (cosyBlockRe.test(working)) {
    const withoutCosy = working.replace(cosyBlockRe, '\n').trim();
    if (withoutCosy.length >= 20) {
      working = withoutCosy;
      didStrip = true;
      strippedReasonsFa.push('بلوک تایم‌استمپ‌شده CosyVoice جدا شد');
    } else {
      const recovered = extractSpokenLinesFromRawCosyFile(working);
      if (recovered) {
        const sanitizedRecovered = sanitizeCleanTtsText(recovered).text;
        if (sanitizedRecovered) {
          return {
            cleanText: sanitizedRecovered,
            extracted: true,
            extractionMode: 'stripped_meta',
            strippedReasonsFa: [
              'فقط متن‌های «Text to synthesize» از فایل CosyVoice جدا و پاک‌سازی شد',
            ],
            strippedChars: Math.max(0, normalized.length - sanitizedRecovered.length),
          };
        }
      }
    }
  }

  // When AI omits === CLEAN_TTS_SCRIPT_START === and uses an explicit Clean file heading
  // (e.g. "### File 2 — Clean TTS Script (clean_tts_script.txt)"), isolate that Clean block
  // before falling back to CosyVoice spoken-line extraction.
  const workingLines = working.split('\n');
  const cleanHeaderLineIdx = workingLines.findIndex((ln) =>
    CLEAN_FILE_HEADER_STOP_RE.test(ln.trim()),
  );
  if (cleanHeaderLineIdx >= 0) {
    let endCleanIdx = workingLines.length;
    for (let i = cleanHeaderLineIdx + 1; i < workingLines.length; i += 1) {
      const t = (workingLines[i] ?? '').trim();
      if (COSY_FILE_HEADER_STOP_RE.test(t) || ANY_OUTPUT_DELIMITER_STOP_RE.test(`\n${t}`)) {
        endCleanIdx = i;
        break;
      }
    }
    const cleanSlice = workingLines
      .slice(cleanHeaderLineIdx + 1, endCleanIdx)
      .join('\n')
      .trim();
    if (cleanSlice.length >= 10) {
      working = cleanSlice;
      didStrip = true;
      hasExplicitCleanHeader = true;
      strippedReasonsFa.push('بخش Clean TTS بر اساس تیتر فایل از خروجی جدا شد');
    }
  }

  if (
    (/\*{0,2}(?:Instruction|Section)\*{0,2}\s*:\*{0,2}/im.test(working) ||
      TIMESTAMP_RANGE_RE.test(working)) &&
    /^\s*\*{0,2}Text(?:\s+to\s+synthesize)?\*{0,2}\s*:\*{0,2}/im.test(working)
  ) {
    const recovered = extractSpokenLinesFromRawCosyFile(working);
    if (recovered) {
      const sanitizedRecovered = sanitizeCleanTtsText(recovered).text;
      if (sanitizedRecovered) {
        return {
          cleanText: sanitizedRecovered,
          extracted: true,
          extractionMode: 'stripped_meta',
          strippedReasonsFa: ['فقط متن‌های «Text to synthesize» از فایل CosyVoice جدا و پاک‌سازی شد'],
          strippedChars: Math.max(0, normalized.length - sanitizedRecovered.length),
        };
      }
    }
  }

  const fencedOnlyMatch = working.match(/^```(?:text|txt|markdown|md)?\s*\n([\s\S]+?)\n```\s*$/i);
  if (fencedOnlyMatch?.[1]) {
    working = fencedOnlyMatch[1].trim();
    didStrip = true;
    strippedReasonsFa.push('کادر کد Markdown (```) حذف شد');
  }

  const lines = working.split('\n');
  const keptLines: string[] = [];
  let skippedTableRows = 0;
  let skippedMetaLines = 0;
  let hitTrailingMetaSection = false;

  let startIdx = 0;
  while (startIdx < Math.min(6, lines.length)) {
    const line = (lines[startIdx] ?? '').trim();
    if (!line) {
      startIdx += 1;
      continue;
    }
    if (
      AI_META_OPENING_LINE_RE.test(line) ||
      SCRIPT_FILENAME_HEADER_LINE_RE.test(line) ||
      MARKDOWN_CODE_FENCE_LINE_RE.test(line) ||
      OUTPUT_DELIMITER_LINE_RE.test(line)
    ) {
      startIdx += 1;
      skippedMetaLines += 1;
      didStrip = true;
      continue;
    }
    break;
  }

  for (let i = startIdx; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const trimmedLine = line.trim();

    if (hitTrailingMetaSection) {
      skippedMetaLines += 1;
      continue;
    }

    if (
      /^\s*===\s*research_and_sources_start\s*===/i.test(trimmedLine) ||
      (MARKDOWN_SECTION_STOP_RE.test(trimmedLine) && keptLines.join(' ').split(/\s+/).length >= 35)
    ) {
      hitTrailingMetaSection = true;
      didStrip = true;
      skippedMetaLines += 1;
      continue;
    }

    if (MARKDOWN_TABLE_LINE_RE.test(trimmedLine)) {
      skippedTableRows += 1;
      didStrip = true;
      continue;
    }

    if (MARKDOWN_DIVIDER_RE.test(trimmedLine)) {
      didStrip = true;
      continue;
    }

    const collectedWordCount = keptLines.join(' ').split(/\s+/).filter(Boolean).length;
    if (
      (collectedWordCount >= 8 && STRONG_PRODUCER_NOTE_LINE_RE.test(trimmedLine)) ||
      (collectedWordCount >= 35 && AI_META_CLOSING_LINE_RE.test(trimmedLine))
    ) {
      hitTrailingMetaSection = true;
      didStrip = true;
      skippedMetaLines += 1;
      continue;
    }

    const lineWithoutCues = trimmedLine.replace(EDITING_CUE_RE, '').trim();
    if (trimmedLine.length > 0 && lineWithoutCues.length === 0) {
      didStrip = true;
      continue;
    }

    keptLines.push(line);
  }

  if (skippedTableRows > 0) {
    strippedReasonsFa.push(`${skippedTableRows} ردیف جدول منابع/فکت‌چک حذف شد`);
  }
  if (skippedMetaLines > 0) {
    strippedReasonsFa.push(`${skippedMetaLines} خط توضیحات/مقدمه یا مؤخره AI حذف شد`);
  }

  const candidate = keptLines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (!didStrip || !candidate) {
    const rawSanitized = sanitizeCleanTtsText(normalized);
    return {
      cleanText: rawSanitized.text || normalized,
      extracted: rawSanitized.strippedCount > 0,
      extractionMode: rawSanitized.strippedCount > 0 ? 'stripped_meta' : 'raw',
      strippedReasonsFa:
        rawSanitized.strippedCount > 0 ? ['تگ‌های تولیدی/غیرگفتاری از فایل تمیز TTS پاک شدند'] : [],
      strippedChars: rawSanitized.strippedCount,
    };
  }

  const sanitizedCandidate = sanitizeCleanTtsText(candidate);
  const finalCandidate = sanitizedCandidate.text;
  if (sanitizedCandidate.strippedCount > 0) {
    strippedReasonsFa.push('تگ‌های تولیدی/غیرگفتاری، لینک‌ها و متادیتا از فایل تمیز TTS پاک شدند');
  }
  return {
    cleanText: finalCandidate || candidate,
    extracted: true,
    extractionMode: 'stripped_meta',
    strippedReasonsFa,
    strippedChars: Math.max(0, normalized.length - (finalCandidate || candidate).length),
    ...(hasExplicitCleanHeader ? { hasExplicitCleanSection: true } : {}),
  };
}
