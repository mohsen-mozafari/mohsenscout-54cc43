import {
  BOW_TIE_CLOSER_RE,
  CONTRACTION_RE,
  COSYVOICE_INSTRUCTIONS,
  COSYVOICE_META,
  EPISTEMIC_OVERCLAIM_RE,
  FALSE_AGENCY_PATTERNS,
  FILLER_DISFLUENCY_RE,
  getCosyVoiceInstruction,
  INFLATED_ING_TAIL_RE,
  OUTPUT_DELIMITERS,
  SHARED_AI_CLICHE_RULES,
  SHARED_SCRIPT_RULES,
  STAGING_AND_VAGUE_ATTRIBUTION_RE,
  TARGET_WORD_BUDGETS,
  type CosyVoiceInstructionCode,
} from './channel-blueprint';

export type AuditSeverity = 'critical' | 'warning' | 'info';
export type AuditCategory = 'human' | 'rhythm' | 'structure' | 'epistemic' | 'tts';

export interface ScriptAuditFinding {
  id: string;
  category: AuditCategory;
  severity: AuditSeverity;
  titleFa: string;
  detailFa: string;
  examples: string[];
  fixInstructionEn: string;
}

export interface CleanScriptExtractionResult {
  cleanText: string;
  extracted: boolean;
  extractionMode: 'delimiter' | 'stripped_meta' | 'raw';
  strippedReasonsFa: string[];
  strippedChars: number;
}

export interface CosyVoiceTimedExtractionResult {
  text: string;
  extracted: boolean;
  sectionCount: number;
}

export interface ScriptAuditReport {
  wordCount: number;
  sentenceCount: number;
  paragraphCount: number;
  avgWordsPerSentence: number;
  burstinessStdDev: number;
  contractionCount: number;
  humanScore: number;
  rhythmScore: number;
  structureScore: number;
  epistemicScore: number;
  ttsScore: number;
  overallScore: number;
  verdict: 'pass' | 'tweak' | 'rewrite';
  verdictLabelFa: string;
  extraction: CleanScriptExtractionResult;
  findings: ScriptAuditFinding[];
  targetedFixPrompt: string;
}

export interface AuditScriptOptions {
  useRawInput?: boolean;
  includeCosyVoiceFile?: boolean;
  cosyVoiceCodes?: readonly CosyVoiceInstructionCode[];
  targetLength?: string;
  expectedLength?: string;
  targetWordRange?: { min: number; max: number; label?: string };
  mode?: 'long' | 'short' | 'titles' | 'audit';
  lockedTitle?: string;
  lockedThumbnailText?: string;
  lockedOpeningHook?: string;
}

const COSY_NON_SPOKEN_TAG_RE =
  /\[(?:breath|quick_breath|laughter|sigh|cough|hissing|vocalized-noise|lipsmack|clucking|noise)\]/gi;

const COSY_STRUCTURAL_STOP_RE =
  /^(?:===|-{3,}|\*{3,}|#{1,4}\s*(?:SEO|BOTTOM|TOP|DESCRIPTION|TAGS|HASHTAGS|CHAPTERS|COMPACT\s+PRODUCTION\s+CARD|PRODUCTION\s+CARD)\b|(?:TOP|BOTTOM)\s*\([^)]+\)\s*:?|BOTTOM\s*:|Compact\s+Production\s+Card\b|SEO\s+Package\s*:)/i;
const COSY_SOFT_FOOTER_LABEL_RE =
  /^(?:YouTube\s+Description|SEO\s+Description|Description|Chapters?|Tags?|Hashtags?|Pinned\s+Comment|Alternate\s+Titles?|Winning\s+Title|Title|Thumbnail(?:\s+Text|\s+Visual)?|AI\s+Disclosure|Evidence\s+Labels?|ESA\/Webb(?:\s+CC\s+BY\s+4\.0)?(?:\s+credit\s+check)?|Asset\s+Log)\s*:/i;
const COSY_UNCONDITIONAL_FOOTER_LABEL_RE =
  /^(?:YouTube\s+Description|SEO\s+Description|Chapters?|Tags?|Hashtags?|Pinned\s+Comment|SEO\s+Package|AI\s+Disclosure|Evidence\s+Labels?|Asset\s+Log)\s*:/i;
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
  if (/^Description\s*:/i.test(trimmed)) {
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
export function isLikelyCosyVoiceProductionScript(raw: string): boolean {
  const normalized = raw.replace(/\r\n/g, '\n').trim();
  if (!normalized) return false;
  const hasTimestamp = /\[\s*\d{1,2}:\d{2}\s*[–—-]\s*\d{1,2}:\d{2}\s*\]/.test(normalized);
  const hasInstruction = /^\s*Instruction\s*:/im.test(normalized);
  const hasTextToSynth = /^\s*Text(?:\s+to\s+synthesize)?\s*:/im.test(normalized);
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

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const SERIOUS_TONE_RE =
  /\b(?:died?|death|dead|kill(?:ed|s|ing)?|didn['’]t\s+survive|never\s+survived|fatal(?:ly|ities)?|tragic|tragedy|disaster|casualt(?:y|ies)|funeral|crash(?:ed)?|extinct(?:ion)?|suffer(?:ed|ing)?|suffocat(?:e|ed|ing)|radiation\s+sickness|catastrophic\s+loss|catastrophe|lost\s+their\s+lives|loss\s+of\s+life|lose\s+their\s+lives|crew\s+lost|perish(?:ed|ing|es)?|victims?|memorial|mourning|challenger|columbia|apollo\s+1|nuclear|explosion|blast|tsunami|earthquake|war|famine|pandemic|plague|suicide|massacre|genocide)\b/i;

const DEAD_INANIMATE_SANITIZER_RE =
  /\bdead\s+(?:system|planet|moon|star|world|zone|core|silence|giveaway|end|weight|battery|signal|space|rock|ice|galaxy|nebula|atmosphere|orbit|surface|ocean|magnetic\s+field|interior|volcano|crater)\b/gi;

const ASTROPHYSICS_NON_TRAGIC_SANITIZER_RE =
  /\b(?:(?:massive|giant|old|ancient|dying|bright)?\s*stars?\s+(?:died?|dies|dying|death)|blast\s+waves?|shock\s+waves?|nuclear\s+(?:fusion|fission|reactions?|burning|furnace|cores?|physics)|supernova\s+(?:explosion|blast)|gamma[- ]ray\s+burst|solar\s+(?:flare|wind)\s+blast|big\s+bang\s+explosion|cosmic\s+(?:blast|explosion|catastrophe))\b/gi;

function sanitizeSeriousToneText(raw: string): string {
  return raw
    .replace(DEAD_INANIMATE_SANITIZER_RE, 'inactive feature')
    .replace(ASTROPHYSICS_NON_TRAGIC_SANITIZER_RE, 'astrophysical process');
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

export function extractCosyVoiceTimedScriptFromAiOutput(
  rawInput: string,
): CosyVoiceTimedExtractionResult {
  const normalized = rawInput.replace(/\r\n/g, '\n').trim();
  if (!normalized) return { text: '', extracted: false, sectionCount: 0 };

  const startRe = new RegExp(escapeRegExp(OUTPUT_DELIMITERS.cosyTimedScriptStart), 'i');
  const endRe = new RegExp(escapeRegExp(OUTPUT_DELIMITERS.cosyTimedScriptEnd), 'i');
  const startMatch = startRe.exec(normalized);
  if (startMatch) {
    const afterStart = normalized.slice(startMatch.index + startMatch[0].length);
    const endMatch = endRe.exec(afterStart);
    const inner = (endMatch ? afterStart.slice(0, endMatch.index) : afterStart)
      .replace(/^```(?:text|txt|markdown|md)?\s*\n?/i, '')
      .replace(/\n?```\s*$/, '')
      .trim();
    if (inner) {
      const sectionCount = (inner.match(/\[\s*\d{1,2}:\d{2}\s*[–—-]\s*\d{1,2}:\d{2}\s*\]/g) ?? [])
        .length;
      return { text: inner, extracted: true, sectionCount };
    }
  }

  // Priority 2: Raw downloaded cosyvoice_production_script.txt pasted without delimiters
  const timestampMatches =
    normalized.match(/\[\s*\d{1,2}:\d{2}\s*[–—-]\s*\d{1,2}:\d{2}\s*\]/g) ?? [];
  const sectionLineMatches = normalized.match(/^\s*Section\s*:/gim) ?? [];
  const hasInstructionLine = /^\s*Instruction\s*:/im.test(normalized);
  const hasTextToSynthLine = /^\s*Text(?:\s+to\s+synthesize)?\s*:/im.test(normalized);
  if (
    (timestampMatches.length > 0 && (hasInstructionLine || hasTextToSynthLine)) ||
    (hasInstructionLine && hasTextToSynthLine)
  ) {
    return {
      text: normalized,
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
    const synthMatch = trimmed.match(/^Text(?:\s+to\s+synthesize)?\s*:\s*(.*)$/i);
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
      /^\[\s*\d{1,2}:\d{2}\s*[–—-]\s*\d{1,2}:\d{2}\s*\]/.test(trimmed) &&
      (!inTextBlock ||
        COSY_INLINE_CODE_RE.test(trimmed) ||
        /\|\s*(?:Section|Code|Speaker|Speed)\s*:/i.test(trimmed) ||
        /^(?:Instruction|Section|Code|Speaker|Speed|Text(?:\s+to\s+synthesize)?)\s*:/i.test(
          nextNonEmptyLine,
        ));
    const isHardHeader =
      tsLooksLikeHeader ||
      /^Instruction\s*:/i.test(trimmed) ||
      ((prevLineBlank || !inTextBlock) && /^(?:Section|Code|Speaker|Speed)\s*:/i.test(trimmed));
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

  // Priority 1: Exact machine-extractable Clean TTS Script delimiters
  const startRe = new RegExp(escapeRegExp(OUTPUT_DELIMITERS.cleanScriptStart), 'i');
  const endRe = new RegExp(escapeRegExp(OUTPUT_DELIMITERS.cleanScriptEnd), 'i');
  const startMatch = startRe.exec(normalized);
  if (startMatch) {
    const afterStart = normalized.slice(startMatch.index + startMatch[0].length);
    const endMatch = endRe.exec(afterStart);
    const inner = (endMatch ? afterStart.slice(0, endMatch.index) : afterStart)
      .replace(/^```(?:text|txt|markdown|md)?\s*\n?/i, '')
      .replace(/\n?```\s*$/, '')
      .trim();
    if (inner.length > 0) {
      strippedReasonsFa.push('بلوک ایزوله Clean TTS Script از بین توضیحات و منابع جدا شد');
      return {
        cleanText: inner,
        extracted: true,
        extractionMode: 'delimiter',
        strippedReasonsFa,
        strippedChars: Math.max(0, normalized.length - inner.length),
      };
    }
  }

  // Priority 2: Smart stripping of wrapper AI chatter, CosyVoice timed blocks, source tables, and editing cues
  let working = normalized;
  let didStrip = false;

  // Strip COSYVOICE_TIMED_SCRIPT block if pasted without CLEAN_TTS_SCRIPT delimiters
  const cosyBlockRe = new RegExp(
    `${escapeRegExp(OUTPUT_DELIMITERS.cosyTimedScriptStart)}[\\s\\S]*?(?:${escapeRegExp(OUTPUT_DELIMITERS.cosyTimedScriptEnd)}|$)`,
    'gi',
  );
  if (cosyBlockRe.test(working)) {
    const withoutCosy = working.replace(cosyBlockRe, '\n').trim();
    if (withoutCosy.length >= 20) {
      working = withoutCosy;
      didStrip = true;
      strippedReasonsFa.push('بلوک تایم‌استمپ‌شده CosyVoice جدا شد تا امتیاز متن خالص را خراب نکند');
    } else {
      const recovered = extractSpokenLinesFromRawCosyFile(working);
      if (recovered) {
        return {
          cleanText: recovered,
          extracted: true,
          extractionMode: 'stripped_meta',
          strippedReasonsFa: [
            'فقط متن‌های «Text to synthesize» از فایل CosyVoice جدا شد تا Instruction امتیاز را خراب نکند',
          ],
          strippedChars: Math.max(0, normalized.length - recovered.length),
        };
      }
    }
  }

  // Handle raw downloaded cosyvoice_production_script.txt pasted standalone without delimiters
  if (
    (/\b(?:Instruction|Section)\s*:/im.test(working) ||
      /\[\s*\d{1,2}:\d{2}\s*[–—-]\s*\d{1,2}:\d{2}\s*\]/.test(working)) &&
    /^\s*Text(?:\s+to\s+synthesize)?\s*:/im.test(working)
  ) {
    const recovered = extractSpokenLinesFromRawCosyFile(working);
    if (recovered) {
      return {
        cleanText: recovered,
        extracted: true,
        extractionMode: 'stripped_meta',
        strippedReasonsFa: [
          'فقط متن‌های «Text to synthesize» از فایل CosyVoice جدا شد تا Instruction و تایم‌استمپ امتیاز را خراب نکند',
        ],
        strippedChars: Math.max(0, normalized.length - recovered.length),
      };
    }
  }

  // Unwrap isolated fenced code block if the whole paste is wrapped in ```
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

  // Check leading AI intro chatter
  let startIdx = 0;
  while (startIdx < Math.min(4, lines.length)) {
    const line = (lines[startIdx] ?? '').trim();
    if (!line) {
      startIdx += 1;
      continue;
    }
    if (AI_META_OPENING_LINE_RE.test(line)) {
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

    // Keep line for spoken prose inspection; strip pure cue-only lines so they don't distort stats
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
    return {
      cleanText: normalized,
      extracted: false,
      extractionMode: 'raw',
      strippedReasonsFa: [],
      strippedChars: 0,
    };
  }

  return {
    cleanText: candidate,
    extracted: true,
    extractionMode: 'stripped_meta',
    strippedReasonsFa,
    strippedChars: Math.max(0, normalized.length - candidate.length),
  };
}

function stripCueAndCosyTagsForProse(raw: string): string {
  return raw
    .replace(EDITING_CUE_RE, ' ')
    .replace(COSY_NON_SPOKEN_TAG_RE, ' ')
    .replace(/<\/?(?:strong|laughter)>/gi, '')
    .replace(/\r\n/g, '\n');
}

function splitParagraphs(text: string): string[] {
  const blocks = text.includes('\n\n') ? text.split(/\n{2,}/) : text.split(/\n/);
  return blocks
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter((p) => p.split(/\s+/).filter(Boolean).length >= 2);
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

function splitSentences(text: string): string[] {
  const normalizedParagraphs = text
    .replace(/\r\n?/g, '\n')
    .replace(/([.!?…])\s*\n{2,}/g, '$1 ')
    .replace(/\n{2,}/g, '. ')
    .replace(/\n/g, ' ');
  const protectedText = protectAbbreviationsForSplit(normalizedParagraphs);
  return protectedText
    .split(/(?<=[.!?])\s+/)
    .map((s) => restoreAbbreviations(s).trim())
    .filter((s) => s.split(/\s+/).filter(Boolean).length >= 2);
}

function normalizeAuditWordTokens(txt: string): Set<string> {
  return new Set(
    txt
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 4),
  );
}

function stdDev(nums: number[]): number {
  if (nums.length < 2) return 0;
  const mean = nums.reduce((acc, n) => acc + n, 0) / nums.length;
  const variance = nums.reduce((acc, n) => acc + (n - mean) ** 2, 0) / nums.length;
  return Math.sqrt(variance);
}

function collectSnippets(text: string, regex: RegExp, maxItems = 4, radius = 26): string[] {
  const flags = regex.flags.includes('g') ? regex.flags : `${regex.flags}g`;
  const re = new RegExp(regex.source, flags);
  const out: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = re.exec(text)) !== null && out.length < maxItems) {
    const start = Math.max(0, match.index - radius);
    const end = Math.min(text.length, match.index + match[0].length + radius);
    const snippet = text.slice(start, end).replace(/\s+/g, ' ').trim();
    out.push(`"${start > 0 ? '...' : ''}${snippet}${end < text.length ? '...' : ''}"`);
    if (match[0].length === 0) re.lastIndex += 1;
  }
  return out;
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
export function auditEnglishScriptForHumanAndTts(
  rawScript: string,
  options: AuditScriptOptions = {},
): ScriptAuditReport {
  const trimmed = rawScript.trim();
  if (!trimmed) {
    return {
      wordCount: 0,
      sentenceCount: 0,
      paragraphCount: 0,
      avgWordsPerSentence: 0,
      burstinessStdDev: 0,
      contractionCount: 0,
      humanScore: 0,
      rhythmScore: 0,
      structureScore: 0,
      epistemicScore: 0,
      ttsScore: 0,
      overallScore: 0,
      verdict: 'rewrite',
      verdictLabelFa: 'متن خالی است — سناریوی انگلیسی (یا کل خروجی AI) را اینجا بچسبان',
      extraction: {
        cleanText: '',
        extracted: false,
        extractionMode: 'raw',
        strippedReasonsFa: [],
        strippedChars: 0,
      },
      findings: [],
      targetedFixPrompt: '',
    };
  }

  const extraction = options.useRawInput
    ? {
        cleanText: trimmed,
        extracted: false,
        extractionMode: 'raw' as const,
        strippedReasonsFa: [],
        strippedChars: 0,
      }
    : extractCleanScriptFromAiOutput(trimmed);

  const scriptToAudit = extraction.cleanText || trimmed;
  const spokenText = stripCueAndCosyTagsForProse(scriptToAudit)
    .replace(/[ \t]+/g, ' ')
    .trim();
  const words = spokenText.split(/\s+/).filter(Boolean);
  const wordCount = words.length;
  const paragraphs = splitParagraphs(scriptToAudit.replace(EDITING_CUE_RE, ' '));
  const paragraphCount = paragraphs.length;
  const sentences = splitSentences(spokenText);
  const sentenceCount = Math.max(sentences.length, wordCount > 0 ? 1 : 0);
  const sentenceLengths = sentences.map((s) => s.split(/\s+/).filter(Boolean).length);
  const avgWordsPerSentence =
    sentenceLengths.length > 0
      ? Number((sentenceLengths.reduce((a, b) => a + b, 0) / sentenceLengths.length).toFixed(1))
      : wordCount;
  const burstinessStdDev = Number(stdDev(sentenceLengths).toFixed(2));
  const contractionMatches = spokenText.match(CONTRACTION_RE) ?? [];
  const contractionCount = contractionMatches.length;

  let humanScore = 100;
  let rhythmScore = 100;
  let structureScore = 100;
  let epistemicScore = 100;
  let ttsScore = 100;
  const findings: ScriptAuditFinding[] = [];
  const rules = SHARED_SCRIPT_RULES;

  // 1. AI Cliché & Slop detection (synced directly with channel-blueprint.ts)
  const clicheHits: string[] = [];
  const clicheReplacements: string[] = [];
  for (const item of SHARED_AI_CLICHE_RULES) {
    const matches = spokenText.match(item.regex);
    if (matches && matches.length > 0) {
      const exactForms = Array.from(new Set(matches.map((m) => m.trim()))).slice(0, 3);
      clicheHits.push(`${item.label} (${matches.length}×)`);
      clicheReplacements.push(`"${exactForms.join('" / "')}" → ${item.replacementEn}`);
    }
  }
  if (clicheHits.length > 0) {
    const penalty =
      clicheHits.length >= 4
        ? Math.min(72, clicheHits.length * 12 + 12)
        : Math.min(56, clicheHits.length * 10 + 6);
    humanScore -= penalty;
    structureScore -=
      clicheHits.length >= 4
        ? Math.min(34, clicheHits.length * 6)
        : Math.min(24, clicheHits.length * 5);
    rhythmScore -=
      clicheHits.length >= 4
        ? Math.min(24, clicheHits.length * 4)
        : Math.min(16, clicheHits.length * 3);
    findings.push({
      id: 'ai-cliches',
      category: 'human',
      severity: clicheHits.length >= 2 ? 'critical' : 'warning',
      titleFa: `${clicheHits.length} عبارت کلیشه‌ای و ماشینی پیدا شد`,
      detailFa:
        'این عبارت‌ها در راهنمای CosyVoice 3 و استاندارد نگارش طبیعی ممنوع هستند و لحن مستند را ماشینی یا شبیه تریلر تبلیغاتی می‌کنند.',
      examples: clicheHits.slice(0, 6),
      fixInstructionEn: `Replace these exact banned AI clichés / stiff transitions: ${clicheReplacements
        .slice(0, 8)
        .join(' | ')}.`,
    });
  }

  // 2. Em-dash density
  const emDashCount = (spokenText.match(/—/g) ?? []).length;
  const allowedEmDashes = Math.max(
    rules.maxEmDashesPer500Words,
    Math.ceil((wordCount / 500) * rules.maxEmDashesPer500Words),
  );
  if (emDashCount > allowedEmDashes) {
    const excess = emDashCount - allowedEmDashes;
    const emSnippets = collectSnippets(spokenText, /—/g, 5, 22);
    humanScore -= Math.min(20, 7 + excess * 4);
    ttsScore -= Math.min(12, excess * 3);
    findings.push({
      id: 'em-dash-density',
      category: 'human',
      severity: excess >= 3 ? 'critical' : 'warning',
      titleFa: `استفاده زیاد از خط تیره بلند (${emDashCount} بار — سقف مجاز ${allowedEmDashes})`,
      detailFa:
        'تکرار خط تیره بلند (—) هم امضای معروف متن‌های هوش مصنوعی است و هم مکث‌های گوینده CosyVoice 3 را به هم می‌ریزد.',
      examples: [`${emDashCount}× "—"`, ...emSnippets.slice(0, 2)],
      fixInstructionEn: `Cut em-dashes (—) from ${emDashCount} down to at most ${allowedEmDashes} by replacing em-dashes with periods or commas in these lines: ${emSnippets.join(' | ')}.`,
    });
  }

  // 3. Markdown formatting & raw URLs (TTS hazard + copy-paste slop)
  const mdBoldMatches = scriptToAudit.match(/\*\*[^*\n]{2,80}\*\*/g) ?? [];
  const mdHeaderMatches = scriptToAudit.match(/^#{1,6}\s+.+$/gm) ?? [];
  const urlMatches = scriptToAudit.match(/https?:\/\/\S+/gi) ?? [];
  const mdTotal = mdBoldMatches.length + mdHeaderMatches.length + urlMatches.length;
  if (mdTotal > 0) {
    const examples = [
      ...mdBoldMatches.slice(0, 2),
      ...mdHeaderMatches.slice(0, 1),
      ...urlMatches.slice(0, 2),
    ];
    humanScore -= Math.min(24, 8 + mdTotal * 5);
    ttsScore -= Math.min(34, 14 + mdTotal * 8);
    findings.push({
      id: 'markdown-or-urls',
      category: 'tts',
      severity: 'critical',
      titleFa: `وجود فرمت Markdown یا لینک خام در متن گفتاری (${mdTotal} مورد)`,
      detailFa:
        'اگر این متن را مستقیم به CosyVoice 3 بدهی، علامت‌های `**` یا `#` یا آدرس `https://` را خراب یا نامفهوم می‌خواند.',
      examples,
      fixInstructionEn: `Strip ALL markdown formatting (**bold**, # headings, bullets) and raw URLs from spoken narration lines — specifically fix: ${examples.map((e) => `"${truncateQuote(e, 70)}"`).join(' | ')}.`,
    });
  }

  // 4. Long breathless TTS sentences (>24 words, critical >34)
  const longSentences = sentences.filter(
    (s) => s.split(/\s+/).filter(Boolean).length > rules.maxSpokenSentenceWords,
  );
  if (longSentences.length > 0) {
    ttsScore -= Math.min(34, 10 + longSentences.length * 8);
    rhythmScore -= Math.min(18, longSentences.length * 4);
    const maxListed = 20;
    const longFormatted = longSentences.slice(0, maxListed).map((s) => {
      const wc = s.split(/\s+/).filter(Boolean).length;
      return `(${wc}w) "${truncateQuote(s, 120)}"`;
    });
    const extraLongCount = Math.max(0, longSentences.length - maxListed);
    findings.push({
      id: 'long-tts-sentences',
      category: 'tts',
      severity:
        longSentences.length >= 2 ||
        longSentences.some(
          (s) => s.split(/\s+/).filter(Boolean).length > rules.criticalSentenceWords,
        )
          ? 'critical'
          : 'warning',
      titleFa: `${longSentences.length} جمله بیش از حد طولانی برای صداگذاری (بالای ${rules.maxSpokenSentenceWords} کلمه)`,
      detailFa:
        'جمله‌های بلند باعث می‌شوند CosyVoice 3 بی‌نفس، یکنواخت یا با آهنگ تکراری بخواند. آن‌ها را به جمله‌های ۸ تا ۱۸ کلمه‌ای بشکن.',
      examples: longFormatted.slice(0, 3),
      fixInstructionEn: `Split EACH of these ${longSentences.length} sentence(s) over ${rules.maxSpokenSentenceWords} words into two crisp ${rules.targetSentenceWordsMin}–${rules.targetSentenceWordsMax} word spoken sentences with clean periods: ${longFormatted.join(' | ')}${extraLongCount > 0 ? ` (+${extraLongCount} more over ${rules.maxSpokenSentenceWords} words)` : ''}.`,
    });
  }

  // 5. Unspeakable symbols, shorthand math, units & parenthetical asides for TTS
  const symbolExamples: string[] = [];
  const parenAsides = spokenText.match(/\([^()\n]{2,80}\)/g) ?? [];
  const tildeApprox = spokenText.match(/~\s*\d[\d,.]*/g) ?? [];
  const sciNotation =
    spokenText.match(/\b\d+(?:\.\d+)?\s*(?:(?:\^|\*\*)\s*-?\d+|[eE][+-]?\d+)\b/g) ?? [];
  const unitExponent = spokenText.match(/\b(?:[a-z]+\/)?[a-z]+\^-?\d+\b/gi) ?? [];
  const slashUnits =
    spokenText.match(
      /\b(?:km|m|cm|mm|kg|g|mi|au|pc|ev|kev|mev|gev|tev)\/(?:s|hr?|day|yr)(?:\^-?\d+)?\b/gi,
    ) ?? [];
  const attachedScienceUnits =
    spokenText.match(
      /\b\d+(?:\.\d+)?\s*(?:Gyr|Myr|kyr|gyr|myr|kyr|Mpc|kpc|pc|AU|MHz|GHz|kHz|Hz|mas|μas|µas|dex|arcsec|arcmin|deg|km|ppm|ppb|TeV|GeV|MeV|keV|eV|nm|μm|µm|M☉|L☉|R☉|R⊕|M⊕)\b|\b\d+(?:\.\d+)?\s*(?:M☉|L☉|R☉|R⊕|M⊕)/g,
    ) ?? [];
  const unicodeSuperscripts =
    spokenText.match(/(?:[A-Za-z0-9)]+[²³¹⁰⁴⁵⁶⁷⁸⁹⁻⁺]+|[²³¹⁰⁴⁵⁶⁷⁸⁹⁻⁺]{2,})/g) ?? [];
  const unicodeSubscripts =
    spokenText.match(/(?:[A-Za-z0-9)]+[₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎]+|[₀₁₂₃₄₅₆₇₈₉]{2,})/g) ?? [];
  const greekAndMathSymbols = spokenText.match(/(?:[ΔαβγλμσΩ][A-Za-z0-9]*|[≈≃∝∞])/g) ?? [];
  const shortEquations =
    spokenText.match(/\b[A-Za-z][A-Za-z0-9]{0,5}\s*=\s*-?\d+(?:\.\d+)?\b/g) ?? [];
  const toleranceAndCompare = spokenText.match(/(?:±|[≤≥<>])\s*\d[\d,.]*/g) ?? [];
  const pctSymbols = spokenText.match(/\b\d+(?:\.\d+)?%/g) ?? [];
  const vsAbbr = spokenText.match(/\b(?:vs|e\.g|i\.e)\./gi) ?? [];
  const tempShorthand =
    spokenText.match(/(?:^|[\s(])-?\d[\d,]*(?:\.\d+)?\s*(?:°\s*[CFK]|[CFK])(?=$|[\s.,;:!?)]+)/g) ??
    [];
  const lyShorthand = spokenText.match(/\b\d+(?:\.\d+)?\s*ly\b/gi) ?? [];
  const multiplierShorthand = spokenText.match(/\b\d+(?:\.\d+)?x\b/gi) ?? [];

  if (parenAsides.length > 0) symbolExamples.push(...parenAsides.slice(0, 2));
  if (tildeApprox.length > 0) symbolExamples.push(...tildeApprox.slice(0, 2));
  if (sciNotation.length > 0) symbolExamples.push(...sciNotation.slice(0, 2));
  if (unitExponent.length > 0) symbolExamples.push(...unitExponent.slice(0, 2));
  if (slashUnits.length > 0) symbolExamples.push(...slashUnits.slice(0, 2));
  if (attachedScienceUnits.length > 0) symbolExamples.push(...attachedScienceUnits.slice(0, 2));
  if (unicodeSuperscripts.length > 0) symbolExamples.push(...unicodeSuperscripts.slice(0, 2));
  if (unicodeSubscripts.length > 0) symbolExamples.push(...unicodeSubscripts.slice(0, 2));
  if (greekAndMathSymbols.length > 0) symbolExamples.push(...greekAndMathSymbols.slice(0, 2));
  if (shortEquations.length > 0) symbolExamples.push(...shortEquations.slice(0, 2));
  if (toleranceAndCompare.length > 0) symbolExamples.push(...toleranceAndCompare.slice(0, 2));
  if (pctSymbols.length >= 1) symbolExamples.push(...pctSymbols.slice(0, 2));
  if (vsAbbr.length > 0) symbolExamples.push(...vsAbbr.slice(0, 2));
  if (tempShorthand.length > 0)
    symbolExamples.push(...tempShorthand.map((s) => s.trim()).slice(0, 2));
  if (lyShorthand.length > 0) symbolExamples.push(...lyShorthand.slice(0, 2));
  if (multiplierShorthand.length > 0) symbolExamples.push(...multiplierShorthand.slice(0, 2));

  const symbolHazardCount =
    parenAsides.length +
    tildeApprox.length +
    sciNotation.length +
    unitExponent.length +
    slashUnits.length +
    attachedScienceUnits.length +
    unicodeSuperscripts.length +
    unicodeSubscripts.length +
    greekAndMathSymbols.length +
    shortEquations.length +
    toleranceAndCompare.length +
    vsAbbr.length +
    pctSymbols.length +
    tempShorthand.length +
    lyShorthand.length +
    multiplierShorthand.length;

  if (symbolHazardCount > 0) {
    ttsScore -= Math.min(36, 8 + symbolHazardCount * 6);
    const exactTokens = Array.from(new Set(symbolExamples)).slice(0, 10).join(', ');
    findings.push({
      id: 'tts-symbols-and-parens',
      category: 'tts',
      severity: symbolHazardCount >= 2 ? 'critical' : 'warning',
      titleFa: `نمادها، فرمول‌ها یا پرانتزهای خطرناک برای TTS (${symbolHazardCount} مورد)`,
      detailFa:
        'گوینده CosyVoice 3 علامت‌هایی مثل `~`، `≈`، `ΔT`، `z = 11.1`، فرمول‌های زیرنویس‌دار `CO₂`/`CH₄`، `10^`، `1e5`، `m/s^2`، `Gyr`/`AU`/`Mpc`، توان یونیکد، `±`، `ly`، `-180C`، `3x`، `e.g.` یا توضیح داخل پرانتز را غلط یا رباتیک تلفظ می‌کند. به کلمه خوانا تبدیل شوند.',
      examples: Array.from(new Set(symbolExamples)).slice(0, 6),
      fixInstructionEn: `Fix these exact TTS-unsafe tokens/asides: [${exactTokens}]. Spell them out into natural spoken English ("~" / "≈" -> "roughly", "CO2/CO₂" -> "carbon dioxide", "CH4/CH₄" -> "methane", "ΔT" -> "temperature change", "z = 11.1" -> "at redshift eleven point one", "km/s" -> "kilometers per second", "m/s^2" -> "meters per second squared", "Gyr/Myr/AU/Mpc" -> "billion years / million years / astronomical units / megaparsecs", "±" -> "plus or minus", "ly" -> "light-years", "-180C" -> "minus 180 degrees Celsius", "3x" -> "three times", "10^4 / 1e4" -> "ten thousand", "%" -> "percent", "vs." -> "versus", "e.g." -> "for example"), and remove parenthetical asides.`,
    });
  }

  // 6. Monotone rhythm / low burstiness
  if (sentenceLengths.length >= 5 && burstinessStdDev < rules.minBurstinessStdDev) {
    const minLen = Math.min(...sentenceLengths);
    const maxLen = Math.max(...sentenceLengths);
    rhythmScore -= 18;
    ttsScore -= 8;
    findings.push({
      id: 'monotone-rhythm',
      category: 'rhythm',
      severity: 'warning',
      titleFa: `ریتم یکنواخت جمله‌ها (انحراف معیار ${burstinessStdDev} — هدف حداقل ${rules.minBurstinessStdDev})`,
      detailFa:
        'طول جمله‌ها بیش از حد شبیه هم است که هم امضای AI است و هم خروجی صداگذاری را یکنواخت و خسته‌کننده می‌کند.',
      examples: [
        `std dev = ${burstinessStdDev} (min=${minLen}w, avg=${avgWordsPerSentence}w, max=${maxLen}w)`,
      ],
      fixInstructionEn: `Raise spoken burstiness from std dev ${burstinessStdDev} to >= ${rules.minBurstinessStdDev} (current sentence lengths: min ${minLen}w, avg ${avgWordsPerSentence}w, max ${maxLen}w): shorten ~1 in every 4–5 medium sentences to a punchy 3–6 word beat, and combine a few choppy pairs into crisp 15–19 word explanations.`,
    });
  }

  // 7. Consecutive similar-length sentence runs — stay within paragraph boundaries so natural section resets aren't falsely flagged
  if (sentenceLengths.length >= 4) {
    const uniformRuns: Array<{
      startIdx: number;
      endIdx: number;
      avgWords: number;
    }> = [];
    let globalOffset = 0;
    const paraList = paragraphs.length > 0 ? paragraphs : [spokenText];
    for (const para of paraList) {
      const paraClean = stripCueAndCosyTagsForProse(para)
        .replace(/[ \t]+/g, ' ')
        .trim();
      const paraSents = splitSentences(paraClean);
      const paraLens = paraSents.map((s) => s.split(/\s+/).filter(Boolean).length);
      if (paraLens.length >= 4) {
        const pushRun = (startLocal: number, endLocal: number) => {
          const slice = paraLens.slice(startLocal, endLocal + 1);
          const avg = slice.reduce((a, b) => a + b, 0) / Math.max(1, slice.length);
          uniformRuns.push({
            startIdx: globalOffset + startLocal,
            endIdx: globalOffset + endLocal,
            avgWords: Number(avg.toFixed(1)),
          });
        };
        let runStart = 0;
        let runLen = 1;
        for (let i = 1; i < paraLens.length; i += 1) {
          const prev = paraLens[i - 1] ?? 0;
          const curr = paraLens[i] ?? 0;
          if (Math.abs(curr - prev) <= rules.similarLengthToleranceWords) {
            runLen += 1;
          } else {
            if (runLen > rules.maxConsecutiveSimilarLengthRun) pushRun(runStart, i - 1);
            runStart = i;
            runLen = 1;
          }
        }
        if (runLen > rules.maxConsecutiveSimilarLengthRun) {
          pushRun(runStart, paraLens.length - 1);
        }
      }
      globalOffset += paraSents.length;
    }

    // Fallback when paragraph split count diverges from flat splitSentences (e.g. inline delimiters)
    if (uniformRuns.length === 0 && globalOffset !== sentences.length) {
      let runStartIdx = 0;
      let runLen = 1;
      for (let i = 1; i < sentenceLengths.length; i += 1) {
        const prev = sentenceLengths[i - 1] ?? 0;
        const curr = sentenceLengths[i] ?? 0;
        if (Math.abs(curr - prev) <= rules.similarLengthToleranceWords) {
          runLen += 1;
        } else {
          if (runLen > rules.maxConsecutiveSimilarLengthRun) {
            const slice = sentenceLengths.slice(runStartIdx, i);
            const avg = slice.reduce((a, b) => a + b, 0) / Math.max(1, slice.length);
            uniformRuns.push({
              startIdx: runStartIdx,
              endIdx: i - 1,
              avgWords: Number(avg.toFixed(1)),
            });
          }
          runStartIdx = i;
          runLen = 1;
        }
      }
      if (runLen > rules.maxConsecutiveSimilarLengthRun) {
        const slice = sentenceLengths.slice(runStartIdx);
        const avg = slice.reduce((a, b) => a + b, 0) / Math.max(1, slice.length);
        uniformRuns.push({
          startIdx: runStartIdx,
          endIdx: sentenceLengths.length - 1,
          avgWords: Number(avg.toFixed(1)),
        });
      }
    }

    if (uniformRuns.length > 0) {
      const maxRun = Math.max(...uniformRuns.map((r) => r.endIdx - r.startIdx + 1));
      rhythmScore -= Math.min(20, 10 + (uniformRuns.length - 1) * 4);
      const formattedRuns = uniformRuns.slice(0, 6).map((r, idx) => {
        const items: string[] = [];
        for (let k = r.startIdx; k <= r.endIdx; k += 1) {
          const sent = sentences[k] ?? '';
          const wc = sentenceLengths[k] ?? 0;
          items.push(`(${wc}w) "${truncateQuote(sent, 72)}"`);
        }
        const actionHint =
          r.avgWords <= 9 ? 'lengthen ONE sentence to 12–16w' : 'shorten ONE sentence to 3–6w';
        return `Run ${idx + 1} (${r.endIdx - r.startIdx + 1} consecutive sentences within ±${rules.similarLengthToleranceWords}w, avg ${r.avgWords}w — ${actionHint}): ${items.join(' | ')}`;
      });
      const firstRun = uniformRuns[0];
      const exampleItems: string[] = [];
      if (firstRun) {
        for (
          let k = firstRun.startIdx;
          k <= Math.min(firstRun.endIdx, firstRun.startIdx + 3);
          k += 1
        ) {
          exampleItems.push(
            `(${sentenceLengths[k] ?? 0}w) "${truncateQuote(sentences[k] ?? '', 58)}"`,
          );
        }
      }
      const hasShortRun = uniformRuns.some((r) => r.avgWords <= 9);
      const hasLongRun = uniformRuns.some((r) => r.avgWords > 9);
      const generalFixDirective =
        hasShortRun && hasLongRun
          ? 'lengthen ONE sentence (12–16w) in short runs and shorten ONE sentence (3–6w) in medium/long runs'
          : hasShortRun
            ? 'lengthen ONE sentence inside EACH short run to a flowing 12–16 word explanation'
            : 'shorten ONE sentence inside EACH run to a punchy 3–6 word beat';
      findings.push({
        id: 'uniform-sentence-run',
        category: 'rhythm',
        severity: uniformRuns.length >= 2 ? 'critical' : 'warning',
        titleFa:
          uniformRuns.length > 1
            ? `${uniformRuns.length} بخش با جمله‌های هم‌طول پیاپی (بدترین: ${maxRun} جمله پشت سر هم)`
            : `${maxRun} جمله پشت سر هم با طول تقریباً یکسان`,
        detailFa:
          'شنونده تکرار طول یکنواخت در ۴ جمله پیاپی را به‌عنوان ریتم ماشینی و خسته‌کننده حس می‌کند. همه بخش‌های زیر دقیقاً با نقل‌قول داخل دستور اصلاح قرار گرفته‌اند.',
        examples: exampleItems,
        fixInstructionEn: `Break ALL ${uniformRuns.length} consecutive same-length run(s) below — ${generalFixDirective} (do NOT merely swap two similar-length sentences, or you will keep the run alive): ${formattedRuns.join(' || ')}.`,
      });
    }
  }

  // 8. Repetitive sentence starters
  if (sentences.length >= 6) {
    const starterCounts = new Map<string, number>();
    for (const s of sentences) {
      const first = s
        .toLowerCase()
        .replace(/^[^a-z]+/, '')
        .split(/\s+/)[0];
      if (!first) continue;
      starterCounts.set(first, (starterCounts.get(first) ?? 0) + 1);
    }
    const topStarter = Array.from(starterCounts.entries()).sort((a, b) => b[1] - a[1])[0];
    if (
      topStarter &&
      topStarter[1] >= 4 &&
      topStarter[1] / sentences.length > rules.maxRepeatedStarterRatio
    ) {
      rhythmScore -= Math.min(18, 10 + Math.max(0, topStarter[1] - 4) * 3);
      findings.push({
        id: 'repetitive-starters',
        category: 'rhythm',
        severity: topStarter[1] >= 5 ? 'critical' : 'warning',
        titleFa: `شروع تکراری جمله‌ها با کلمه «${topStarter[0]}» (${topStarter[1]} از ${sentences.length} جمله)`,
        detailFa: 'تکرار یک شروع در جمله‌های زیاد ریتم نریشن را خشک و مکانیکی می‌کند.',
        examples: [`"${topStarter[0]}..." × ${topStarter[1]}`],
        fixInstructionEn: `Vary sentence openings — "${topStarter[0]}" starts ${topStarter[1]} of ${sentences.length} sentences.`,
      });
    }
  }

  // 9. Missing contractions in spoken narration
  if (wordCount >= rules.minContractionWordsThreshold && contractionCount === 0) {
    humanScore -= 12;
    ttsScore -= 8;
    findings.push({
      id: 'no-contractions',
      category: 'human',
      severity: 'warning',
      titleFa: 'نبودِ مخفف‌های محاوره‌ای (متن زیادی کتابی است)',
      detailFa:
        'در نریشن طبیعی انگلیسی یوتیوب (و CosyVoice 3) به‌جای «it is» یا «do not» از فرم‌های گفتاری مثل «it’s» و «don’t» استفاده می‌شود.',
      examples: ["0× contractions (it's / don't / we're / doesn't)"],
      fixInstructionEn:
        "Add natural spoken contractions (it's, don't, doesn't, we're, can't, that's) where a human host wouldn't sound stiff.",
    });
  }

  // 10. False agency (inanimate objects acting human)
  const falseAgencyHits: string[] = [];
  for (const re of FALSE_AGENCY_PATTERNS) {
    const matches = spokenText.match(re);
    if (matches) {
      falseAgencyHits.push(...matches.slice(0, 2));
    }
  }
  if (falseAgencyHits.length > 0) {
    structureScore -= Math.min(18, falseAgencyHits.length * 7);
    findings.push({
      id: 'false-agency',
      category: 'structure',
      severity: 'warning',
      titleFa: `فاعل انسانی جعلی برای اشیا و مفاهیم (${falseAgencyHits.length} مورد)`,
      detailFa:
        'تعبیرهایی مثل «the data refuses» یا «gravity decides» امضای رایج نوشتار AI هستند؛ به‌جایش تیم پژوهش، ابزار یا سازوکار واقعی را نام ببر.',
      examples: falseAgencyHits.slice(0, 4),
      fixInstructionEn: `Replace false agency (${falseAgencyHits.slice(0, 4).join(', ')}) by naming the real instrument, team, or physical mechanism.`,
    });
  }

  // 11. Inflated -ing participle tails
  const ingTailMatches = spokenText.match(INFLATED_ING_TAIL_RE) ?? [];
  if (ingTailMatches.length > 0) {
    const ingSnippets = collectSnippets(spokenText, INFLATED_ING_TAIL_RE, 4, 24);
    structureScore -= Math.min(18, ingTailMatches.length * 8);
    findings.push({
      id: 'inflated-ing-tail',
      category: 'structure',
      severity: 'warning',
      titleFa: `دمِ شعاری با فعل -ing در پایان جمله (${ingTailMatches.length} مورد)`,
      detailFa:
        'افزودن عبارت‌هایی مثل «, highlighting a pivotal shift» به انتهای فکت، امضای کلاسیک متن هوش مصنوعی است.',
      examples: ingTailMatches.slice(0, 3).map((m) => m.trim()),
      fixInstructionEn: `Delete these inflated participle tails and end each sentence cleanly on the fact: ${ingSnippets.join(' | ')}.`,
    });
  }

  // 12. Staging & vague attributions ("experts agree", "many scientists believe")
  const vagueMatches = spokenText.match(STAGING_AND_VAGUE_ATTRIBUTION_RE) ?? [];
  if (vagueMatches.length > 0) {
    const vagueSnippets = collectSnippets(spokenText, STAGING_AND_VAGUE_ATTRIBUTION_RE, 4, 22);
    structureScore -= Math.min(14, vagueMatches.length * 6);
    epistemicScore -= Math.min(10, vagueMatches.length * 4);
    findings.push({
      id: 'staging-vague-attribution',
      category: 'structure',
      severity: 'warning',
      titleFa: `ارجاع مبهم یا موضع‌گیری نمایشی (${vagueMatches.length} مورد)`,
      detailFa:
        'عبارت‌هایی مثل «experts agree» یا «I’m not saying X, but...» از استاندارد Show How We Know دور است؛ نام منبع یا مأموریت را بگو.',
      examples: vagueMatches.slice(0, 3),
      fixInstructionEn: `Replace these vague attributions / strawman stagings with the exact mission, team, or measurement: ${vagueSnippets.join(' | ')}.`,
    });
  }

  // 13. Bow-tie paragraph closers
  if (paragraphs.length >= 3) {
    const bowTieClosers: string[] = [];
    for (const p of paragraphs) {
      const sents = splitSentences(p);
      const last = sents[sents.length - 1] ?? '';
      if (BOW_TIE_CLOSER_RE.test(last)) {
        bowTieClosers.push(`"${truncateQuote(last, 95)}"`);
      }
    }
    const bowTieCount = bowTieClosers.length;
    if (bowTieCount / paragraphs.length > rules.maxBowTieCloserRatio && bowTieCount >= 2) {
      structureScore -= 14;
      findings.push({
        id: 'bow-tie-closers',
        category: 'structure',
        severity: 'warning',
        titleFa: `بستن قالبی پاراگراف‌ها با جمله نتیجه‌گیر (${bowTieCount} از ${paragraphs.length} پاراگراف)`,
        detailFa:
          'وقتی بیشتر پاراگراف‌ها با جمله‌هایی مثل «Ultimately...» یا «Only time will tell» تمام شوند، متن خیلی هوش‌مصنوعی به نظر می‌رسد.',
        examples: bowTieClosers.slice(0, 3),
        fixInstructionEn: `Rewrite these exact bow-tie paragraph closers so they pull forward with a concrete shift, exception, or next clue instead of wrapping up neatly: ${bowTieClosers.slice(0, 5).join(' | ')}.`,
      });
    }
  }

  // 14. Epistemic Overclaims (V2.1 Channel Trust Rule)
  const overclaimMatches = spokenText.match(EPISTEMIC_OVERCLAIM_RE) ?? [];
  if (overclaimMatches.length > 0) {
    const overSnippets = collectSnippets(spokenText, EPISTEMIC_OVERCLAIM_RE, 4, 24);
    epistemicScore -= Math.min(35, 14 + overclaimMatches.length * 10);
    findings.push({
      id: 'epistemic-overclaim',
      category: 'epistemic',
      severity: 'critical',
      titleFa: `ادعای قطعی یا بزرگ‌نمایی علمی بدون قید عدم قطعیت (${overclaimMatches.length} مورد)`,
      detailFa:
        'طبق قاعده Epistemic Honesty در سند V2.1 کانال، بیان قطعیت ۱۰۰٪ یا «قطعاً بیگانه‌ها هستند» به اعتماد مخاطب و درآمدزایی لطمه می‌زند.',
      examples: overSnippets.slice(0, 3),
      fixInstructionEn: `Qualify these exact overclaims with honest evidence framing ("estimates suggest", "current observations support", "researchers have not confirmed"): ${overSnippets.join(' | ')}.`,
    });
  }

  // 15. Rhetorical question spam & Exclamation spam
  const questionSentences = sentences.filter((s) => s.trim().endsWith('?'));
  const questionCount = (spokenText.match(/\?/g) ?? []).length;
  const maxAllowedQuestions = Math.max(
    rules.maxRhetoricalQuestionsPer150Words,
    Math.ceil((wordCount / 150) * rules.maxRhetoricalQuestionsPer150Words),
  );
  if (wordCount >= 120 && questionCount > maxAllowedQuestions) {
    rhythmScore -= Math.min(14, (questionCount - maxAllowedQuestions) * 4);
    const qExamples = questionSentences.slice(0, 5).map((s) => `"${truncateQuote(s, 75)}"`);
    findings.push({
      id: 'rhetorical-question-spam',
      category: 'rhythm',
      severity: 'warning',
      titleFa: `تکرار زیاد سؤال بلاغی (${questionCount} سؤال — سقف پیشنهادی ${maxAllowedQuestions})`,
      detailFa:
        'در راهنمای CosyVoice 3 تاکید شده که سؤال بلاغی در هر پاراگراف آهنگ صدا را مصنوعی و تکراری می‌کند.',
      examples: qExamples.slice(0, 3),
      fixInstructionEn: `Trim rhetorical questions from ${questionCount} down to at most ${maxAllowedQuestions} by turning weak ones into clean statements (found: ${qExamples.join(' | ')}).`,
    });
  }

  const exclamationCount = (spokenText.match(/!/g) ?? []).length;
  const maxAllowedExclamations = Math.max(
    rules.maxExclamationsPer500Words,
    Math.ceil((wordCount / 500) * rules.maxExclamationsPer500Words),
  );
  if (exclamationCount > maxAllowedExclamations) {
    const exSnippets = collectSnippets(spokenText, /!/g, 5, 22);
    rhythmScore -= Math.min(12, (exclamationCount - maxAllowedExclamations) * 4);
    ttsScore -= 5;
    findings.push({
      id: 'exclamation-spam',
      category: 'rhythm',
      severity: 'warning',
      titleFa: `علامت تعجب بیش از حد (${exclamationCount} بار — سقف مجاز ${maxAllowedExclamations})`,
      detailFa:
        'تکرار علامت تعجب باعث هیجان مصنوعی در صدای CosyVoice 3 می‌شود و از وقار مستند علمی کم می‌کند.',
      examples: [`${exclamationCount}× "!"`, ...exSnippets.slice(0, 2)],
      fixInstructionEn: `Replace excess exclamation marks (!) so at most ${maxAllowedExclamations} remain (change "!" to "." in: ${exSnippets.join(' | ')}).`,
    });
  }

  // 16. Filler disfluencies ("um", "uh") — CosyVoice 3 Section 10 rule
  const fillerMatches = spokenText.match(FILLER_DISFLUENCY_RE) ?? [];
  if (fillerMatches.length > 0) {
    ttsScore -= Math.min(12, fillerMatches.length * 4);
    humanScore -= 5;
    findings.push({
      id: 'filler-speech',
      category: 'tts',
      severity: 'warning',
      titleFa: `کلمات پرکننده مصنوعی (${fillerMatches.length} مورد مثل um/uh)`,
      detailFa:
        'در بخش ۱۰ راهنمای CosyVoice 3 توصیه شده از um/uh مصنوعی برای طبیعی‌نمایی استفاده نشود.',
      examples: fillerMatches.slice(0, 4),
      fixInstructionEn:
        'Remove artificial filler sounds (um, uh, er, hmm) from the narration text.',
    });
  }

  // 17. CosyVoice 3 inline tag overuse check ([breath], [laughter], unverified tokenizer tags, <strong>)
  const breathTags = (
    scriptToAudit.match(
      /\[(?:breath|quick_breath|sigh|laughter|cough|hissing|vocalized-noise|lipsmack|clucking|noise)\]|<laughter>/gi,
    ) ?? []
  ).length;
  const strongTags = (scriptToAudit.match(/<strong>[\s\S]*?<\/strong>/gi) ?? []).length;
  const maxAllowedBreath = Math.max(
    rules.maxBreathTagsPer300Words,
    Math.ceil((wordCount / 300) * rules.maxBreathTagsPer300Words),
  );
  const maxAllowedStrong = Math.max(
    rules.maxStrongTagsPer300Words,
    Math.ceil((wordCount / 300) * rules.maxStrongTagsPer300Words),
  );
  if (breathTags > maxAllowedBreath || strongTags > maxAllowedStrong) {
    ttsScore -= 10;
    findings.push({
      id: 'tts-inline-tag-overuse',
      category: 'tts',
      severity: 'warning',
      titleFa: 'استفاده بیش از حد از برچسب‌های محلی CosyVoice 3',
      detailFa:
        'تگ‌های [breath] و <strong> فقط برای مرزهای واقعی و تأکیدهای کلیدی هستند؛ زیاده‌روی باعث مصنوعی شدن صدا می‌شود.',
      examples: [
        `[breath/emotion]: ${breathTags} (max ${maxAllowedBreath})`,
        `<strong>: ${strongTags} (max ${maxAllowedStrong})`,
      ],
      fixInstructionEn: `Reduce [breath] / audio tags to max ${maxAllowedBreath} and <strong> emphasis tags to max ${maxAllowedStrong}.`,
    });
  }

  // 17a. Unbalanced <strong> / </strong> tags (TTS frontend hazard)
  const strongOpenCount = (scriptToAudit.match(/<strong>/gi) ?? []).length;
  const strongCloseCount = (scriptToAudit.match(/<\/strong>/gi) ?? []).length;
  if (strongOpenCount !== strongCloseCount) {
    ttsScore -= 18;
    findings.push({
      id: 'unbalanced-strong-tag',
      category: 'tts',
      severity: 'critical',
      titleFa: `تگ <strong> نامتقارن پیدا شد (${strongOpenCount} باز / ${strongCloseCount} بسته)`,
      detailFa:
        'تگ <strong> باز یا بسته‌نشده باعث می‌شود موتور CosyVoice 3 باقی متن را با تأکید اشتباه یا به‌صورت متن خام بخواند.',
      examples: [`<strong>: ${strongOpenCount}, </strong>: ${strongCloseCount}`],
      fixInstructionEn:
        'Close every <strong> tag cleanly with </strong> around a short 2–5 word phrase (or remove stray <strong>/</strong> tags).',
    });
  }

  // 17b. Unsupported [PAUSE] tag (CosyVoice 3 v4.0 warns [PAUSE] may be read aloud!)
  const unsupportedPauseMatches = scriptToAudit.match(/\[PAUSE\]/gi) ?? [];
  if (unsupportedPauseMatches.length > 0) {
    ttsScore -= Math.min(12, unsupportedPauseMatches.length * 4);
    findings.push({
      id: 'unsupported-pause-tag',
      category: 'tts',
      severity: 'warning',
      titleFa: `توکن پشتیبانی‌نشده [PAUSE] پیدا شد (${unsupportedPauseMatches.length} بار)`,
      detailFa:
        'در راهنمای CosyVoice 3 (نسخه ۴) آمده است که `[PAUSE]` پشتیبانی نمی‌شود و ممکن است با صدا خوانده شود. به‌جایش از نقطه‌گذاری، پاراگراف جدید یا `[breath]` کم‌تعداد استفاده کن.',
      examples: [`${unsupportedPauseMatches.length}× "[PAUSE]"`],
      fixInstructionEn:
        'Remove EVERY [PAUSE] tag (CosyVoice 3 does NOT support it and may read it aloud). Use natural periods/paragraph breaks or at most 1–2 [breath] cues.',
    });
  }

  // 17c. [laughter] / <laughter> inside tragic or serious passages
  const seriousLaughterSnippets = findSeriousLaughterSnippets(
    scriptToAudit,
    options.lockedTitle ?? '',
  );
  if (seriousLaughterSnippets.length > 0) {
    humanScore -= Math.min(18, seriousLaughterSnippets.length * 10);
    ttsScore -= Math.min(14, seriousLaughterSnippets.length * 8);
    findings.push({
      id: 'laughter-in-serious-context',
      category: 'human',
      severity: 'critical',
      titleFa: `استفاده نامناسب از [laughter] در بخش جدی/تراژیک (${seriousLaughterSnippets.length} مورد)`,
      detailFa:
        'طبق قاعده طنز هویت کانال V2.1، استفاده از خنده در بخش‌های مربوط به مرگ، حادثه یا موضوعات حساس به‌شدت به اعتماد مخاطب ضربه می‌زند.',
      examples: seriousLaughterSnippets.slice(0, 3),
      fixInstructionEn: `Remove [laughter] / <laughter> from serious or tragic passages: ${seriousLaughterSnippets.slice(0, 3).join(' | ')}.`,
    });
  }

  // 18. Optional pacing info (0 penalty so clean Pass-B scripts still score 100/100!)
  const breathPauseCount = (scriptToAudit.match(/\[breath\]/gi) ?? []).length;
  if (breathPauseCount > 0) {
    findings.push({
      id: 'breath-tag-portability',
      category: 'tts',
      severity: 'info',
      titleFa: `یادآوری سازگاری: ${breathPauseCount} تگ [breath] در متن دیده شد`,
      detailFa:
        'تگ `[breath]` فقط برای CosyVoice 3 مجاز است (امتیازی کسر نشده). اگر این فایل را به موتور TTS دیگری (مثل ElevenLabs یا OpenAI) می‌دهید، قبل از صداگذاری این تگ‌ها را حذف کنید.',
      examples: [`${breathPauseCount}× [breath] (CosyVoice 3 only)`],
      fixInstructionEn:
        'Keep [breath] only when rendering directly with CosyVoice 3; strip before sending to non-CosyVoice TTS engines.',
    });
  } else if (wordCount >= 180) {
    findings.push({
      id: 'no-pause-cues',
      category: 'tts',
      severity: 'info',
      titleFa: 'پیشنهاد اختیاری: بدون `[breath]`',
      detailFa:
        'در متون بلند بالای ۱۸۰ کلمه، قرار دادن ۱ یا ۲ تگ `[breath]` فقط قبل از افشاگری‌های اصلی می‌تواند حس مستند را بهتر کند (امتیازی کسر نشده و از `[PAUSE]` استفاده نکن).',
      examples: ['Optional tip only — 0 penalty (never use [PAUSE])'],
      fixInstructionEn:
        'Optionally place 1–2 [breath] cues only at major thought boundaries before key reveals (never use [PAUSE]).',
    });
  }

  // 19. BUG-24: Viral hook / throat-clearing / empty hype / flat monotone retention stretch
  const openerWindow = sentences.slice(0, 2).join(' ');
  const THROAT_CLEARING_OPENER_RE =
    /\b(?:in\s+(?:this|today(?:'s|’s))\s+video|today\s+we(?:'re|’re|\s+are|\s+will)\s+(?:going\s+to\s+|gonna\s+)?(?:look|talk|explore|dive|discuss)|welcome\s+back\s+to|hey\s+guys|let(?:'s|’s)\s+(?:dive\s+into|talk\s+about|take\s+a\s+look\s+at))\b/gi;
  const throatHits = openerWindow.match(THROAT_CLEARING_OPENER_RE) ?? [];
  if (throatHits.length > 0) {
    structureScore -= 14;
    rhythmScore -= 8;
    findings.push({
      id: 'throat-clearing-opener',
      category: 'structure',
      severity: 'warning',
      titleFa: 'مقدمه‌چینی کند در ۰ تا ۵ ثانیه اول (Throat-Clearing Opener)',
      detailFa:
        'شروع ویدیو با عباراتی مثل «In this video» یا «Today we are going to» باعث ریزش مخاطب در ۵ ثانیه اول (Hook Drop) می‌شود؛ مستقیماً با پارادوکس یا داده تکان‌دهنده شروع کن.',
      examples: throatHits.slice(0, 3),
      fixInstructionEn: `Delete the throat-clearing opener ("${throatHits[0]}") and open immediately in seconds 0–5 with the concrete anomaly, measurement contrast, or unresolved physical tension.`,
    });
  }

  const EMPTY_CLICKBAIT_RE =
    /\b(?:will\s+blow\s+your\s+mind|scientists\s+(?:(?:don['’]?t|do\s+not|never)\s+want\s+you\s+to\s+know|are\s+hiding(?:\s+this|\s+the\s+truth)?)|wait\s+until\s+you\s+hear|you\s+won(?:'t|’t)\s+believe\s+what\s+happened)\b/gi;
  const clickbaitHits = spokenText.match(EMPTY_CLICKBAIT_RE) ?? [];
  if (clickbaitHits.length > 0) {
    humanScore -= 12;
    structureScore -= 10;
    findings.push({
      id: 'empty-clickbait-hype',
      category: 'structure',
      severity: 'warning',
      titleFa: `هیجان‌سازی توخالی و کلیک‌بیت کلیشه‌ای (${clickbaitHits.length} مورد)`,
      detailFa:
        'عبارت‌هایی مثل «will blow your mind» یا «scientists don’t want you to know» هم مصنوعی هستند و هم اعتماد مخاطب علمی را می‌سوزانند.',
      examples: clickbaitHits.slice(0, 3),
      fixInstructionEn: `Replace empty clickbait phrases (${clickbaitHits.slice(0, 3).join(' | ')}) with the specific physical surprise or measurement anomaly itself.`,
    });
  }

  if (wordCount >= 350 && sentences.length >= 12) {
    let monotoneStreak = 0;
    let maxMonotoneStreak = 0;
    for (let i = 0; i < sentences.length; i += 1) {
      const s = sentences[i] ?? '';
      const wc = sentenceLengths[i] ?? 0;
      const hasTurn =
        s.includes('?') ||
        wc <= 6 ||
        /\b(?:however|yet|except|wait|instead|strangely|wrong|twist|paradox)\b/i.test(s);
      if (hasTurn) {
        monotoneStreak = 0;
      } else {
        monotoneStreak += 1;
        if (monotoneStreak > maxMonotoneStreak) maxMonotoneStreak = monotoneStreak;
      }
    }
    if (maxMonotoneStreak >= 10) {
      rhythmScore -= 10;
      structureScore -= 6;
      findings.push({
        id: 'monotone-expository-stretch',
        category: 'rhythm',
        severity: 'warning',
        titleFa: `بخش توضیحی یکنواخت طولانی (${maxMonotoneStreak} جمله پیاپی بدون چرخش کنجکاوی/Re-hook)`,
        detailFa:
          'در ادامه ویدیو، جمله‌های توضیحی طولانی بدون قلاب کنجکاوی یا ضرباهنگ کوتاه کنار هم چیده شده‌اند و خطر افت Retention را بالا می‌برند.',
        examples: [
          `${maxMonotoneStreak} consecutive declarative sentences without a curiosity turn`,
        ],
        fixInstructionEn: `Insert a sharp 3–6 word pattern-break or curiosity pivot inside the ${maxMonotoneStreak}-sentence declarative stretch to keep viewer retention active.`,
      });
    }
  }

  // 20. BUG-25: Repeated Tricolon / Rule-of-Three AI stacking & sterile low lexical diversity
  const FACTUAL_SCI_ACRONYM_RE = /^[A-Z]{2,6}$/;
  const FACTUAL_SCI_NOUN_RE =
    /^(?:hydrogen|helium|lithium|carbon|nitrogen|oxygen|neon|sodium|magnesium|silicon|sulfur|iron|nickel|methane|ammonia|water|argon|mercury|venus|earth|mars|jupiter|saturn|uranus|neptune|pluto|europa|titan|enceladus|ganymede|callisto|io)$/i;
  const isFactualSciListToken = (tok: string): boolean =>
    FACTUAL_SCI_ACRONYM_RE.test(tok) || FACTUAL_SCI_NOUN_RE.test(tok);
  const TRICOLON_PATTERN_RE =
    /\b([A-Za-z][A-Za-z'-]{2,20}),\s+([A-Za-z][A-Za-z'-]{2,20}),\s+and\s+([A-Za-z][A-Za-z'-]{2,20})\b/g;
  const tricolonMatches: string[] = [];
  for (const m of spokenText.matchAll(TRICOLON_PATTERN_RE)) {
    const a = m[1] ?? '';
    const b = m[2] ?? '';
    const c = m[3] ?? '';
    if (!(isFactualSciListToken(a) && isFactualSciListToken(b) && isFactualSciListToken(c))) {
      tricolonMatches.push(m[0]);
    }
  }
  if (tricolonMatches.length >= 2) {
    humanScore -= Math.min(14, tricolonMatches.length * 4);
    findings.push({
      id: 'tricolon-stacking',
      category: 'human',
      severity: 'warning',
      titleFa: `تکرار الگوی سه‌تایی AI یا Tricolon (${tricolonMatches.length} مورد)`,
      detailFa:
        'فهرست‌های سه‌تایی پیاپی («X, Y, and Z») از امضاهای رایج WP:AISIGNS در متن‌های هوش مصنوعی هستند.',
      examples: tricolonMatches.slice(0, 4),
      fixInstructionEn: `Break repeated three-item "X, Y, and Z" tricolon stacks (${tricolonMatches.slice(0, 3).join(' | ')}) by picking the two strongest concrete details or stating a single direct comparison.`,
    });
  }

  if (wordCount >= 140) {
    const contentWords = words
      .map((w) => w.toLowerCase().replace(/[^a-z']/g, ''))
      .filter((w) => w.length >= 4);
    if (contentWords.length >= 60) {
      const uniqueRatio = new Set(contentWords).size / contentWords.length;
      if (uniqueRatio < 0.42) {
        humanScore -= 10;
        findings.push({
          id: 'low-lexical-diversity',
          category: 'human',
          severity: 'warning',
          titleFa: `تنوع واژگانی پایین و تکرار چرخه‌ای کلمات (نسبت ${(uniqueRatio * 100).toFixed(0)}٪)`,
          detailFa:
            'تکرار مداوم چند واژه محدود در متن طولانی، نشانه نگارش تکراری و یکنواخت هوش مصنوعی است.',
          examples: [`Content-word uniqueness: ${(uniqueRatio * 100).toFixed(1)}% (< 42%)`],
          fixInstructionEn:
            'Replace repeated adjectives/nouns in adjacent paragraphs with specific instrument names, physical measurements, or fresh concrete phrasing.',
        });
      }
    }
  }

  // 21. BUG-26: Missing epistemic hedging / "Show How We Know" grounding in assertive long prose
  if (wordCount >= 180) {
    const assertiveClaimHits =
      spokenText.match(
        /\b(?:is\s+caused\s+by|means\s+that|shows\s+that|proves?\s+that|contains?\s+(?:an?\s+)?ocean|has\s+(?:liquid|hidden)\s+water|travels?\s+at|formed\s+when)\b/gi,
      ) ?? [];
    const hedgingHits =
      spokenText.match(
        /\b(?:suggests?|indicates?|estimates?|measured|observed|according\s+to|models?\s+predict|simulations?\s+show|data\s+from|telescope|spectrum|spectra|uncertain|unknown|open\s+question|don't\s+know|not\s+yet\s+confirmed|could\s+be|may\s+be|appears\s+to)\b/gi,
      ) ?? [];
    const requiredHedges = Math.max(1, Math.ceil(assertiveClaimHits.length / 3));
    if (assertiveClaimHits.length >= 3 && hedgingHits.length < requiredHedges) {
      epistemicScore -= hedgingHits.length === 0 ? 16 : 9;
      findings.push({
        id: 'missing-epistemic-hedging',
        category: 'epistemic',
        severity: 'warning',
        titleFa: `ادعاهای علمی پشت‌سرهم بدون نسبت کافی از روش‌شناسی یا عدم قطعیت (${assertiveClaimHits.length} ادعا / ${hedgingHits.length} نشانگر)`,
        detailFa:
          'در متن‌های بالای ۱۸۰ کلمه نباید فکت‌های تفسیری را بدون اشاره متناسب به ابزار/تلسکوپ/مدل یا قید عدم قطعیت بیان کرد.',
        examples: assertiveClaimHits.slice(0, 4),
        fixInstructionEn: `Ground assertive causal/measurement claims (${assertiveClaimHits.slice(0, 3).join(', ')}) by naming the actual mission, instrument, model assumption, or open uncertainty.`,
      });
    }
  }

  // 22. Red-Team #50: Paragraph-opener repetition, harsh sibilance clusters, OOV scientific acronyms, packaging overlap
  if (paragraphs.length >= 5) {
    const openerCounts = new Map<string, number>();
    for (const p of paragraphs) {
      const firstWord = p
        .split(/\s+/)[0]
        ?.toLowerCase()
        .replace(/[^a-z']/g, '');
      if (firstWord && firstWord.length >= 2) {
        openerCounts.set(firstWord, (openerCounts.get(firstWord) ?? 0) + 1);
      }
    }
    let topOpener = '';
    let topCount = 0;
    for (const [w, count] of openerCounts.entries()) {
      if (count > topCount) {
        topOpener = w;
        topCount = count;
      }
    }
    if (topOpener && topCount / paragraphs.length > 0.35 && topCount >= 3) {
      humanScore -= 8;
      rhythmScore -= 6;
      findings.push({
        id: 'paragraph-opener-repetition',
        category: 'rhythm',
        severity: 'warning',
        titleFa: `تکرار شروع پاراگراف‌ها با «${topOpener}» (${topCount} از ${paragraphs.length})`,
        detailFa: 'شروع بیش از ۳۵٪ پاراگراف‌ها با یک واژه تکراری حس قالبی و ماشینی ایجاد می‌کند.',
        examples: [`"${topOpener}..." × ${topCount}`],
        fixInstructionEn: `Vary paragraph openings: "${topOpener}" starts ${topCount}/${paragraphs.length} paragraphs.`,
      });
    }
  }

  const sibilantHits: string[] = [];
  for (const s of sentences) {
    const sWords = s.split(/\s+/).filter(Boolean);
    let streak = 0;
    let strongSibilantCount = 0;
    for (let i = 0; i < sWords.length; i += 1) {
      const clean = sWords[i].replace(/[^a-z]/gi, '');
      const hasSibilant = /^(?:s|sh|z|ch|c[ei])|ss|sh|z/i.test(clean);
      const isStrongSibilant = /^(?:sh|ch|ss|z)|sh|ss|z/i.test(clean);
      if (hasSibilant) {
        streak += 1;
        if (isStrongSibilant) strongSibilantCount += 1;
        if (streak === 5 || (streak === 4 && strongSibilantCount >= 2)) {
          sibilantHits.push(sWords.slice(Math.max(0, i - streak + 1), i + 1).join(' '));
        }
      } else {
        streak = 0;
        strongSibilantCount = 0;
      }
    }
  }
  if (sibilantHits.length > 0) {
    ttsScore -= Math.min(8, sibilantHits.length * 3);
    findings.push({
      id: 'harsh-sibilance-cluster',
      category: 'tts',
      severity: 'info',
      titleFa: `تراکم صدای صفیری (s/sh/z) برای TTS (${sibilantHits.length} مورد)`,
      detailFa:
        'توالی چند واژه پیاپی با صدای س/ش/ز می‌تواند در کلون صدای CosyVoice 3 تیز یا خش‌دار شنیده شود.',
      examples: sibilantHits.slice(0, 3),
      fixInstructionEn: `Soften dense sibilant runs for smoother TTS delivery: ${sibilantHits.slice(0, 2).join(' | ')}.`,
    });
  }

  const oovAcronyms = Array.from(
    new Set(
      spokenText.match(
        /\b(?:JWST|NASA|ESA|JPL|STScI|HST|TESS|SETI|FRB|RFI|SDSS|BAO|NGC|PSR|SNR|TRAPPIST-?1|K2-18b|Sgr\s*A\*?|M87\*?|Gaia\s+DR[1-4]|HD\s+\d+|HIP\s+\d+|TOI[- ]\d+|GJ\s+\d+|PSR\s+[JB]\d+[+-]\d+|CMB|EHT|LIGO|ESO|ALMA|VLT|CHIME|GRB)\b|ΛCDM/g,
      ) ?? [],
    ),
  );
  if (oovAcronyms.length > 0) {
    findings.push({
      id: 'oov-scientific-acronyms',
      category: 'tts',
      severity: 'info',
      titleFa: `مخفف/نام علمی نیازمند بررسی تلفظ TTS (${oovAcronyms.length} مورد)`,
      detailFa:
        'مخفف‌هایی مثل JWST یا نام‌های کاتالوگی ممکن است در TTS حرف‌به‌حرف یا اشتباه خوانده شوند؛ در فایل Clean TTS املای آوایی یا نام کامل را تست کن.',
      examples: oovAcronyms.slice(0, 6),
      fixInstructionEn: `Verify TTS pronunciation for scientific labels/acronyms: ${oovAcronyms.slice(0, 6).join(', ')}.`,
    });
  }

  if (options.lockedTitle?.trim() && options.lockedThumbnailText?.trim()) {
    const titleWords = normalizeAuditWordTokens(options.lockedTitle);
    const thumbWords = normalizeAuditWordTokens(options.lockedThumbnailText);
    const cleanTitle = options.lockedTitle.toLowerCase().replace(/[^a-z0-9]/g, '');
    const cleanThumb = options.lockedThumbnailText.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (cleanTitle && cleanThumb && cleanTitle === cleanThumb) {
      structureScore -= 8;
      findings.push({
        id: 'packaging-verbatim-duplication',
        category: 'structure',
        severity: 'warning',
        titleFa: 'تیتر و متن تامنیل کاملاً تکراری هستند',
        detailFa: 'متن تامنیل باید مکمل تیتر باشد نه تکرار کلمه‌به‌کلمه آن.',
        examples: [options.lockedTitle, options.lockedThumbnailText],
        fixInstructionEn:
          'Rewrite the thumbnail text so it complements rather than duplicates the title verbatim.',
      });
    } else if (titleWords.size > 0 && thumbWords.size > 0) {
      const hookWords = options.lockedOpeningHook?.trim()
        ? normalizeAuditWordTokens(options.lockedOpeningHook)
        : new Set<string>();
      const thumbMatchesTitle = [...thumbWords].some((w) => titleWords.has(w));
      const hookMatchesTitle =
        hookWords.size === 0 || [...hookWords].some((w) => titleWords.has(w));
      if (!thumbMatchesTitle && !hookMatchesTitle) {
        structureScore -= 6;
        findings.push({
          id: 'packaging-zero-overlap',
          category: 'structure',
          severity: 'info',
          titleFa: 'تیتر، تامنیل و قلاب آغازین هیچ واژه محتوایی مشترکی ندارند',
          detailFa:
            'این ممکن است نشان‌دهنده گسست وعده کلیک (Click Promise) باشد؛ مطمئن شو مخاطب از تامنیل به قلاب ۵ ثانیه اول پل واضحی می‌بیند.',
          examples: [options.lockedTitle.slice(0, 60), options.lockedThumbnailText.slice(0, 40)],
          fixInstructionEn:
            'Ensure the title, thumbnail text, and opening hook share the same core mystery promise.',
        });
      }
    }
  }

  humanScore = Math.max(0, Math.min(100, Math.round(humanScore)));
  rhythmScore = Math.max(0, Math.min(100, Math.round(rhythmScore)));
  structureScore = Math.max(0, Math.min(100, Math.round(structureScore)));
  epistemicScore = Math.max(0, Math.min(100, Math.round(epistemicScore)));
  // 18. Optional expected-length / target word-count budget check (~152 WPM)
  const budgetKey = (options.expectedLength ?? options.targetLength)?.trim();
  const resolvedBudget = options.targetWordRange
    ? {
        min: options.targetWordRange.min,
        max: options.targetWordRange.max,
        labelFa:
          options.targetWordRange.label ??
          `${options.targetWordRange.min}–${options.targetWordRange.max} کلمه`,
      }
    : budgetKey
      ? TARGET_WORD_BUDGETS[budgetKey]
      : undefined;
  if (
    resolvedBudget &&
    wordCount > 0 &&
    (wordCount < resolvedBudget.min || wordCount > resolvedBudget.max)
  ) {
    const isShortfall = wordCount < resolvedBudget.min;
    const distanceRatio = isShortfall
      ? (resolvedBudget.min - wordCount) / resolvedBudget.min
      : (wordCount - resolvedBudget.max) / resolvedBudget.max;
    const severity: AuditSeverity =
      distanceRatio > 0.35 ? 'critical' : distanceRatio > 0.1 ? 'warning' : 'info';
    if (severity === 'critical') {
      structureScore -= 18;
    } else if (severity === 'warning') {
      structureScore -= 10;
    } else {
      structureScore -= 4;
    }
    const wpm = rules.defaultSpeakerWpm;
    const estTotalSec = Math.round((wordCount / wpm) * 60);
    const estMin = Math.floor(estTotalSec / 60);
    const estSec = estTotalSec % 60;
    const estTimeLabel = `${estMin}:${String(estSec).padStart(2, '0')} دقیقه`;
    const budgetLabel = budgetKey ?? 'custom';
    findings.push({
      id: 'target-word-count-out-of-range',
      category: 'structure',
      severity,
      titleFa: isShortfall
        ? `طول اسکریپت کوتاه‌تر از هدف ${resolvedBudget.labelFa} است (${wordCount} کلمه · حدود ${estTimeLabel} در ~${wpm} WPM)`
        : `طول اسکریپت بلندتر از هدف ${resolvedBudget.labelFa} است (${wordCount} کلمه · حدود ${estTimeLabel} در ~${wpm} WPM)`,
      detailFa: isShortfall
        ? `بازه استاندارد برای «${resolvedBudget.labelFa}» بین ${resolvedBudget.min} تا ${resolvedBudget.max} کلمه گفتاری است (~${wpm} WPM). این متن حدود ${Math.round(distanceRatio * 100)}٪ پایین‌تر از حداقل هدف است.`
        : `بازه استاندارد برای «${resolvedBudget.labelFa}» بین ${resolvedBudget.min} تا ${resolvedBudget.max} کلمه گفتاری است (~${wpm} WPM). این متن حدود ${Math.round(distanceRatio * 100)}٪ بالاتر از حداکثر هدف است.`,
      examples: [
        `Words: ${wordCount}`,
        `Est. runtime (~${wpm} WPM): ${estMin}:${String(estSec).padStart(2, '0')}`,
        `Target (${budgetLabel}): ${resolvedBudget.min}–${resolvedBudget.max}`,
      ],
      fixInstructionEn: isShortfall
        ? `Expand the spoken script naturally from ${wordCount} words (~${estMin}:${String(estSec).padStart(2, '0')} at ~${wpm} WPM) into ${resolvedBudget.min}–${resolvedBudget.max} words for target length ${budgetLabel} without fluff.`
        : `Tighten the spoken script from ${wordCount} words (~${estMin}:${String(estSec).padStart(2, '0')} at ~${wpm} WPM) down to ${resolvedBudget.min}–${resolvedBudget.max} words for target length ${budgetLabel} by removing repetition.`,
    });
  }

  ttsScore = Math.max(0, Math.min(100, Math.round(ttsScore)));

  const overallScore = Math.round(
    humanScore * 0.25 +
      rhythmScore * 0.17 +
      structureScore * 0.16 +
      epistemicScore * 0.14 +
      ttsScore * 0.28,
  );

  const actionableFindings = findings.filter((f) => f.severity !== 'info');
  const criticalCount = findings.filter((f) => f.severity === 'critical').length;
  const hasHeavyClichSlop =
    clicheHits.length >= 4 ||
    (clicheHits.length >= 2 && clickbaitHits.length >= 1) ||
    (clicheHits.length >= 2 && falseAgencyHits.length >= 1);
  const hasCombinedRhythmFailure =
    findings.some((f) => f.id === 'repetitive-starters') &&
    (findings.some((f) => f.id === 'uniform-sentence-run') ||
      findings.some((f) => f.id === 'monotone-rhythm'));
  const verdict: ScriptAuditReport['verdict'] =
    overallScore >= 82 &&
    criticalCount === 0 &&
    !hasHeavyClichSlop &&
    !hasCombinedRhythmFailure &&
    rhythmScore >= 75
      ? 'pass'
      : overallScore < 58 ||
          criticalCount >= 2 ||
          actionableFindings.length >= 6 ||
          hasHeavyClichSlop
        ? 'rewrite'
        : 'tweak';

  const verdictLabelFa =
    verdict === 'pass'
      ? overallScore >= 95
        ? 'فوق‌العاده (۹۵–۱۰۰) — طبیعی، مستند و آماده مستقیم CosyVoice 3'
        : 'عالی و طبیعی — آماده صداگذاری CosyVoice 3'
      : verdict === 'tweak'
        ? 'نزدیک به عالی — با یک بار اصلاح هدفمند به ۱۰۰ می‌رسد'
        : 'بوی AI یا ریسک خوانش غلط TTS بالاست — دستور اصلاح یک‌مرحله‌ای زیر را بزن';
  const includeCosyVoiceFile = options.includeCosyVoiceFile !== false;
  const activeCosyCodesLine =
    includeCosyVoiceFile && options.cosyVoiceCodes && options.cosyVoiceCodes.length > 0
      ? `Active section codes for this video: ${options.cosyVoiceCodes
          .map((code) => {
            const entry = getCosyVoiceInstruction(code);
            return `[COSYVOICE ${entry.code}] (${entry.useForEn})`;
          })
          .join(', ')}.`
      : 'Keep the exact `[COSYVOICE X]` section codes used earlier in this chat (default baseline codes: [COSYVOICE A] Default narration, [COSYVOICE B] Hook, [COSYVOICE D] Evidence/mechanism, [COSYVOICE P] Conclusion).';

  const targetedFixPrompt =
    actionableFindings.length > 0
      ? [
          'Do a SINGLE surgical polish pass on the English script below to hit 100/100 on human voice, rhythm, scientific honesty, and CosyVoice 3 TTS readiness.',
          'CRITICAL LOCK RULE: Edit ONLY the exact flagged lines listed below. Keep ALL unflagged sentences verbatim so you do NOT accidentally create new same-length runs or errors elsewhere.',
          'Preserve ALL verified facts, numbers, and uncertainty caveats. Do NOT add meta-commentary, explanations, or [PAUSE] tags inside any output file.',
          '',
          `Fix these specific issues detected (${actionableFindings.length}):`,
          ...actionableFindings.map((f, idx) => `${idx + 1}. ${f.fixInstructionEn}`),
          '',
          'Strict deliverable rules (FILE-ONLY — DO NOT BLOAT CHAT CONTEXT):',
          includeCosyVoiceFile
            ? '- Deliver **EXACTLY TWO downloadable UTF-8 `.txt` files** (and do **NOT** paste, quote, or duplicate the full text of either script inline inside the chat message — keep the chat reply to 1–3 short lines confirming what was fixed so follow-up conversation context stays free!):'
            : '- Deliver **EXACTLY ONE downloadable UTF-8 `.txt` file** (and do **NOT** paste or duplicate the full script inline inside the chat message — keep the chat reply to 1–3 short lines confirming what was fixed!):',
          '  1. `clean_tts_script.txt` — 100% pure polished spoken English prose ONLY (zero timestamps, zero `[COSYVOICE X]` codes, zero `[PAUSE]` tags, zero markdown, zero URLs, zero delimiter headers inside the file).',
          ...(includeCosyVoiceFile
            ? [
                '  2. `cosyvoice_production_script.txt` — FULLY SYNCHRONIZED updated CosyVoice 3 WebUI production script preserving ALL 3 sections:',
                '     - **TOP:** Winning Title + A/B Titles, Thumbnail Visual + Text, and Opening Hook (`0–5s`).',
                '     - **BODY:** Update timestamps if any edited section changed length (strictly from cumulative spoken words ÷ ~152 WPM across `00:00` to end):',
                `       - ${activeCosyCodesLine}`,
                '       - Format EVERY section as:',
                '         `[MM:SS–MM:SS] | Section: <name> | Code: [COSYVOICE X] | Speaker: Mohsen | Speed: 1.00x`',
                '         `Instruction: <ONE FULL verbatim ready-to-copy Instruction copied from our earlier Voice Synthesis Profile — NEVER write only the code letter or "same as before">`',
                '         `Text to synthesize: <exact verbatim UPDATED spoken lines matching clean_tts_script.txt line-for-line>`',
                options.mode === 'short'
                  ? '     - **BOTTOM:** Preserve description, source, 3–5 hashtags, `AI Disclosure: YES/NO (live-verified)`, and ESA/ESA-Webb commercial/attribution notes.'
                  : '     - **BOTTOM:** Preserve synced Description (200–250w), `00:00` Chapters matching BODY section starts, Sources, `Tags:` (3–5 items, <=500 chars), `Hashtags:` (3–5 items, <=60 total including description), and Compact Production Card.',
                `     - **Inline Token Guard:** Pre-verified safe tokens ONLY: sparse \`[breath]\`, earned \`[laughter]\` (NEVER in serious/tragic passages), balanced \`<strong>2–5 words</strong>\`. Do NOT inject unverified tokenizer tags (${COSYVOICE_META.testRequiredTokenizerTags.join(', ')}) unless locally tested in GGUF/C++ first.`,
              ]
            : []),
          `- ONLY if your environment truly cannot create downloadable \`.txt\` files, output ${includeCosyVoiceFile ? 'each block ONCE' : 'the script ONCE'} wrapped in \`${OUTPUT_DELIMITERS.cleanScriptStart}\` ... \`${OUTPUT_DELIMITERS.cleanScriptEnd}\`${includeCosyVoiceFile ? ` and \`${OUTPUT_DELIMITERS.cosyTimedScriptStart}\` ... \`${OUTPUT_DELIMITERS.cosyTimedScriptEnd}\`` : ''} (NEVER output both downloadable files AND inline script text!).`,
          `- Target ${rules.targetSentenceWordsMin}–${rules.targetSentenceWordsMax} words per sentence (hard max ${rules.maxSpokenSentenceWords}). Mix short 3–6 word beats with 14–18 word explanations (std dev >= ${rules.minBurstinessStdDev}; never ${rules.maxConsecutiveSimilarLengthRun + 1}+ consecutive sentences within ±${rules.similarLengthToleranceWords} words).`,
          `- Max ${allowedEmDashes} em-dashes (—), zero markdown (**bold**, # headings), zero URLs, zero parentheses, zero [PAUSE] tags, zero unspeakable symbols (~, 10^, km/s, %, vs.).`,
          '',
          '--- DRAFT TO POLISH ---',
          scriptToAudit,
        ].join('\n')
      : '';

  return {
    wordCount,
    sentenceCount,
    paragraphCount,
    avgWordsPerSentence,
    burstinessStdDev,
    contractionCount,
    humanScore,
    rhythmScore,
    structureScore,
    epistemicScore,
    ttsScore,
    overallScore,
    verdict,
    verdictLabelFa,
    extraction,
    findings,
    targetedFixPrompt,
  };
}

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
  /^\[\s*(\d{1,2}:\d{2}(?::\d{2})?)\s*[–—-]\s*(\d{1,2}:\d{2}(?::\d{2})?)\s*\]/;
const COSY_INLINE_CODE_RE = /\[COSYVOICE\s+([A-Z0-9]+)\]/i;
const CLEAN_METADATA_PATTERNS: ReadonlyArray<{ label: string; regex: RegExp }> = [
  {
    label: 'timestamp',
    regex: /\[\s*\d{1,2}:\d{2}\s*[–—-]\s*\d{1,2}:\d{2}\s*\]/g,
  },
  { label: '[COSYVOICE X]', regex: /\[COSYVOICE\s+[A-Z0-9]+\]/gi },
  { label: 'Instruction:', regex: /^\s*Instruction\s*:/gim },
  { label: 'Text to synthesize:', regex: /^\s*Text to synthesize\s*:/gim },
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
  { label: 'Markdown italic', regex: /(^|[^*])\*[^*\n]+\*(?!\*)/g },
  { label: 'Markdown inline code', regex: /`[^`\n]+`/g },
  { label: 'Markdown bullet line', regex: /^\s*[-*•]\s+\S+/gm },
  { label: 'URL', regex: /https?:\/\/\S+/gi },
  {
    label: 'Packaging/SEO/Producer header',
    regex:
      /^\s*(?:[*_]{0,2}|#{1,4}\s*)?(?:Title|Winning Title|Thumbnail|Thumbnail Text|Thumbnail Visual|Description|YouTube Description|SEO Description|SEO Keywords?|Primary SEO Keyword|Keywords?|Chapters|Tags|Hashtags|Pinned Comment|Alternate Titles?|SEO Package|Speaker|Speed|Code|Section|Notes?(?:\s+for\s+[a-z][a-z0-9 _-]*)?|Producer\s+Notes?|Production\s+Notes?|Editor(?:'s|’s)?\s+Notes?|AI\s+Disclosure|Evidence\s+Labels?|Asset\s+Log)\s*(?:[*_]{0,2})\s*:/gim,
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

function parseHeaderSpeakerSpeed(line: string): {
  speaker?: string;
  speed?: string;
} {
  const speakerMatch = line.match(/\bSpeaker\s*:\s*([^|\n]+)/i);
  const speedMatch = line.match(/\bSpeed\s*:\s*([^|\n]+)/i);
  return {
    ...(speakerMatch?.[1]?.trim() ? { speaker: speakerMatch[1].trim() } : {}),
    ...(speedMatch?.[1]?.trim() ? { speed: speedMatch[1].trim() } : {}),
  };
}

const COSY_FORBIDDEN_INLINE_TAG_RE =
  /\[(?:B-ROLL|SFX|ON-SCREEN\s*TEXT|EVIDENCE\s*OVERLAY|MUSIC\s*SHIFT|PATTERN\s*INTERRUPT|OBSERVED\s*IMAGE|MEASURED\s*DATA|MODEL\s*\/?\s*SIMULATION|ARTIST'?S?\s*CONCEPT|RECONSTRUCTION|CUT|VISUAL|CHAPTER|SCENE|NOTE)(?:[:\s][^\]]*)?\]/gi;
const COSY_UNVERIFIED_TOKENIZER_TAG_RE =
  /\[(?:quick_breath|sigh|cough|hissing|vocalized-noise|lipsmack|clucking|noise)\]|<\/?laughter>/gi;
const UNKNOWN_UPPERCASE_BRACKET_TAG_RE =
  /\[(?!(?:COSYVOICE\s+[A-Z0-9]+|PAUSE)\b)(?![A-Z]+\s+\d{4}\])[A-Z][A-Z0-9_]*(?:[_:\s-][A-Z0-9_ -]+|:[^\]]+)\]/g;

function unwrapDelimiterIfPresent(raw: string, startDelim: string, endDelim: string): string {
  const normalized = raw.replace(/\r\n/g, '\n').trim();
  const startRe = new RegExp(escapeRegExp(startDelim), 'i');
  const endRe = new RegExp(escapeRegExp(endDelim), 'i');
  const startMatch = startRe.exec(normalized);
  if (!startMatch) return normalized;
  const afterStart = normalized.slice(startMatch.index + startMatch[0].length);
  const endMatch = endRe.exec(afterStart);
  return (endMatch ? afterStart.slice(0, endMatch.index) : afterStart)
    .replace(/^```(?:text|txt|markdown|md)?\s*\n?/i, '')
    .replace(/\n?```\s*$/, '')
    .trim();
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

    let nextNonEmptyLine = '';
    for (let j = i + 1; j < lines.length; j += 1) {
      const candidate = lines[j]?.trim() ?? '';
      if (candidate) {
        nextNonEmptyLine = candidate;
        break;
      }
    }
    const isExplicitSectionHeader =
      COSY_SECTION_HEADER_RE.test(trimmed) &&
      (mode !== 'text' ||
        COSY_INLINE_CODE_RE.test(trimmed) ||
        /\|\s*(?:Section|Code|Speaker|Speed)\s*:/i.test(trimmed) ||
        /^(?:Instruction|Section|Code|Speaker|Speed|Text(?:\s+to\s+synthesize)?)\s*:/i.test(
          nextNonEmptyLine,
        ));

    if (isExplicitSectionHeader || (/^\s*Section\s*:/i.test(trimmed) && mode !== 'text')) {
      flushCurrent();
      const tsMatch = trimmed.match(COSY_SECTION_HEADER_RE);
      const startSec = tsMatch?.[1] ? parseClockToSeconds(tsMatch[1]) : undefined;
      const endSec = tsMatch?.[2] ? parseClockToSeconds(tsMatch[2]) : undefined;
      const codeMatch = trimmed.match(COSY_INLINE_CODE_RE);
      const secMatch = trimmed.match(/Section\s*:\s*([^|\n]+)/i);
      const headerMeta = parseHeaderSpeakerSpeed(trimmed);
      current = {
        sectionLabel: secMatch?.[1]?.trim() || trimmed.slice(0, 60),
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

    const instrMatch = trimmed.match(/^Instruction\s*:\s*(.*)$/i);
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

    const textMatch = trimmed.match(/^Text(?:\s+to\s+synthesize)?\s*:\s*(.*)$/i);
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
        /^(?:[-*]{3,}\s*BOTTOM|#{1,4}\s*BOTTOM|BOTTOM\s*(?:\(|:)|Compact\s+Production\s+Card\b|#{1,4}\s*SEO\b|SEO\s+Package\s*:)/i.test(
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
    const headerMetaMatch = trimmed.match(/^(Code|Speaker|Speed)\s*:\s*(.*)$/i);
    if (headerMetaMatch && mode !== 'text') {
      const key = headerMetaMatch[1].toLowerCase();
      const val = headerMetaMatch[2]?.trim() ?? '';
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
    .replace(COSY_NON_SPOKEN_TAG_RE, ' ')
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
    if (
      /^(?:TOP|BOTTOM)\s*[:—\-–]/i.test(trimmed) ||
      /^(?:\*\*)?(?:Compact Production Card|SEO|Packaging|AI Disclosure|Evidence Labels?|ESA\s*\/\s*Webb|Asset Log|Description|Chapters?|Tags?|Hashtags?|Winning Title|A\/B Titles?|Thumbnail|Opening Hook|Primary Source)/i.test(
        trimmed,
      )
    ) {
      insideMetadataBlock = true;
      insideSpokenBlock = false;
      continue;
    }
    if (
      /^\[?\d{1,2}:\d{2}\s*[–\-—]\s*\d{1,2}:\d{2}\]?/.test(trimmed) &&
      /(?:Section:|Code:|\[COSYVOICE)/i.test(trimmed)
    ) {
      insideMetadataBlock = false;
      insideSpokenBlock = false;
      continue;
    }
    if (/^Instruction\s*:/i.test(trimmed) || /^Text to synthesize\s*:/i.test(trimmed)) {
      insideMetadataBlock = false;
      insideSpokenBlock = /^Text to synthesize\s*:/i.test(trimmed);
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
      severity: 'warning',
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
    /^(?:[-*•]\s*)?(?:\*\*)?(?:Winning\s+Title|Title)(?:\s*\([^)]*\))?\s*:?(?:\*\*)?\s*[:-]?\s*\S/im.test(
      unwrappedCosy,
    ) || /(?:Winning\s+Title|Title)[^\n:]{0,20}:\s*\S/i.test(unwrappedCosy);
  const hasTopThumb =
    /^(?:[-*•]\s*)?(?:\*\*)?Thumbnail(?:\s+(?:Text|Visual|Concept))?(?:\s*\([^)]*\))?\s*:?(?:\*\*)?\s*[:-]?\s*\S/im.test(
      unwrappedCosy,
    ) || /Thumbnail(?:\s+(?:Text|Visual|Concept))?[^\n:]{0,30}:\s*\S/i.test(unwrappedCosy);
  const hasTopPackaging = hasTopTitle && hasTopThumb;
  const hasBottomDesc =
    /^(?:[-*•]\s*)?(?:\*\*)?(?:YouTube\s+)?Description(?:\s*\([^)]*\))?\s*:?(?:\*\*)?/im.test(
      unwrappedCosy,
    );
  const hasBottomChapters = /(?:^(?:[-*•]\s*)?(?:\*\*)?Chapters?\s*:|^\s*00:00\b)/im.test(
    unwrappedCosy,
  );
  const hasBottomSeo = hasBottomDesc && hasBottomChapters;
  if (sections.length > 0 && (!hasTopPackaging || !hasBottomSeo)) {
    const missingParts = [
      ...(!hasTopTitle ? ['Title در بخش TOP'] : []),
      ...(!hasTopThumb ? ['Thumbnail در بخش TOP'] : []),
      ...(!hasBottomDesc ? ['Description در بخش BOTTOM'] : []),
      ...(!hasBottomChapters ? ['Chapters با شروع 00:00 در بخش BOTTOM'] : []),
    ];
    issues.push({
      id: 'missing-top-or-bottom-layout',
      severity: 'info',
      titleFa: `بخش بسته‌بندی/سئو در فایل تولیدی ناقص است: ${missingParts.join('، ')}`,
      detailFa:
        'فایل نهایی `cosyvoice_production_script.txt` باید چیدمان ۳بخشی (بالا: Title و Thumbnail، بدنه: تایم‌استمپ و A–Q، پایین: Description و Chapters با 00:00) را کامل داشته باشد.',
      examples: missingParts,
    });
  }

  // Enforce YouTube Tags (<= 5 & <= 500 chars) and Hashtags (<= 5; >60 across Description + Hashtags invalidates all hashtags)
  const tagsLineMatch = unwrappedCosy.match(
    /^\s*(?:[-*•]\s*)?(?:\*\*)?Tags?(?:\s*\([^)]*\))?(?:\*\*)?\s*:\s*(?:\*\*)?\s*(.+)$/im,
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
          'طبق خط‌پایه YouTube SEO 2025/2026 و هویت V2.1 (پیش از آپلود سیاست روز یوتیوب را به‌صورت زنده در وب بررسی کنید)، حداکثر ۳ تا ۵ تگ برای ابهام‌زدایی و غلط‌های املایی مجاز است.',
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
    /(?:^|\n)\s*(?:[-*•]\s*)?(?:\*\*)?(?:YouTube\s+|SEO\s+)?Description(?:\s*\([^)]*\))?(?:\*\*)?\s*:\s*([\s\S]*?)(?=\n\s*(?:[-*•]\s*)?(?:\*\*)?(?:Chapters?|Tags?|Hashtags?|Pinned\s+Comment|Sources?|References?|Compact\s+Production|AI\s+Disclosure|Evidence\s+Labels?|Asset\s+Log|===|---)\s*(?::|\n)|$)/im,
  );
  const descInlineHashtags = descBlockMatch?.[1]?.match(/#[^\s,;#]+/g) ?? [];
  const hashtagsLineMatch = unwrappedCosy.match(
    /^\s*(?:[-*•]\s*)?(?:\*\*)?Hashtags?(?:\s*\([^)]*\))?(?:\*\*)?\s*:\s*(?:\*\*)?\s*(.+)$/im,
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
  if (totalTimedWords >= 120 && maxEndSec !== undefined && maxEndSec > 0) {
    const defaultWpm = SHARED_SCRIPT_RULES.defaultSpeakerWpm;
    const expectedSec = (totalTimedWords / defaultWpm) * 60;
    const driftRatio = Math.abs(maxEndSec - expectedSec) / expectedSec;
    if (driftRatio > 0.25) {
      issues.push({
        id: 'cosy-total-duration-drift',
        severity: 'warning',
        titleFa: `انحراف مدت کل ویدیو (${maxEndSec}s در برابر تخمین ${Math.round(expectedSec)}s برای ${totalTimedWords} کلمه)`,
        detailFa: `جمع تایم‌استمپ‌های بدنه بیش از ۲۵٪ با زمان گفتار واقعی در نرخ ~${defaultWpm} WPM اختلاف دارد.`,
        examples: [
          `Actual end=${maxEndSec}s`,
          `Expected@${defaultWpm}WPM=${Math.round(expectedSec)}s`,
          `Drift=${Math.round(driftRatio * 100)}%`,
        ],
      });
    }
  }

  // Verify BODY vs BOTTOM Chapters timestamp alignment & YouTube chapter rules when a Chapters: block exists
  const chaptersSectionMatch = unwrappedCosy.match(
    /(?:^|\n)\s*(?:[-*•]\s*)?(?:\*\*)?Chapters?(?:\s*\([^)]*\))?(?:\*\*)?\s*:\s*\n([\s\S]{1,2500})/i,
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
        /^(?:Tags?|Hashtags?|Pinned\s+Comment|AI\s+Disclosure|Evidence\s+Labels?|Asset|ESA|Compact\s+Production|===|---)/i.test(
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
