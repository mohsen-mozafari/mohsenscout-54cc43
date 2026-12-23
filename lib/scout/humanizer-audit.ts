import {
  BOW_TIE_CLOSER_RE,
  CONTRACTION_RE,
  EPISTEMIC_OVERCLAIM_RE,
  FALSE_AGENCY_PATTERNS,
  FILLER_DISFLUENCY_RE,
  INFLATED_ING_TAIL_RE,
  OUTPUT_DELIMITERS,
  SHARED_AI_CLICHE_RULES,
  SHARED_SCRIPT_RULES,
  STAGING_AND_VAGUE_ATTRIBUTION_RE,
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
}

const EDITING_CUE_RE =
  /\[(?:B-ROLL|ON-SCREEN\s*TEXT|SFX|PAUSE|MUSIC\s*SHIFT|PATTERN\s*INTERRUPT|EVIDENCE\s*OVERLAY|COSYVOICE|INSTRUCTION|OBSERVED\s*IMAGE|MEASURED\s*DATA|MODEL\s*\/?\s*SIMULATION|ARTIST'?S?\s*CONCEPT|RECONSTRUCTION|CUT|VISUAL|CHAPTER|SCENE|NOTE)(?:[:\s][^\]]*)?\]/gi;

const AI_META_OPENING_LINE_RE =
  /^(?:sure[!,.]|certainly[!,.]|of course[!,.]|great[!,.]|absolutely[!,.]|below is|here(?:'s|’s| is) (?:the|your|a)\b|i(?:'ve|’ve| have) (?:written|revised|rewritten|updated|prepared|polished)\b|\[WEB SEARCH UNAVAILABLE\])/i;

const AI_META_CLOSING_LINE_RE =
  /^(?:i hope this helps|let me know if|would you like me to|feel free to ask|note:|disclaimer:|sources?:|references?:|claim\s*\||seo package|pinned comment|chapter timestamps)/i;

const MARKDOWN_TABLE_LINE_RE = /^\s*\|.+\|\s*$/;
const MARKDOWN_DIVIDER_RE = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const MARKDOWN_SECTION_STOP_RE =
  /^#{1,4}\s*(?:\d+\.\s*)?(?:source|fact|verification|seo|chapter|pinned comment|pre-recording|asset|license|packaging|research|angle delta|winning triangle|claim[–-]evidence)/i;

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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

  // Priority 2: Smart stripping of wrapper AI chatter, source tables, and editing cues
  let working = normalized;
  let didStrip = false;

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
      MARKDOWN_SECTION_STOP_RE.test(trimmedLine) &&
      keptLines.join(' ').split(/\s+/).length >= 35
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

    if (
      keptLines.join(' ').split(/\s+/).length >= 35 &&
      AI_META_CLOSING_LINE_RE.test(trimmedLine)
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
    .replace(
      /\[(?:breath|quick_breath|laughter|sigh|cough|hissing|vocalized-noise|lipsmack|clucking|noise)\]/gi,
      ' ',
    )
    .replace(/<\/?(?:strong|laughter)>/gi, '')
    .replace(/\r\n/g, '\n');
}

function splitParagraphs(text: string): string[] {
  return text
    .split(/\n{2,}|\n/)
    .map((p) => p.trim())
    .filter((p) => p.split(/\s+/).filter(Boolean).length >= 5);
}

function splitSentences(text: string): string[] {
  return text
    .replace(/\n+/g, '. ')
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.split(/\s+/).filter(Boolean).length >= 2);
}

function stdDev(nums: number[]): number {
  if (nums.length < 2) return 0;
  const mean = nums.reduce((acc, n) => acc + n, 0) / nums.length;
  const variance = nums.reduce((acc, n) => acc + (n - mean) ** 2, 0) / nums.length;
  return Math.sqrt(variance);
}

function snippetFromMatch(text: string, regex: RegExp, maxLen = 78): string | null {
  const re = new RegExp(regex.source, regex.flags.replace('g', ''));
  const m = re.exec(text);
  if (!m) return null;
  const start = Math.max(0, m.index - 22);
  const end = Math.min(text.length, m.index + m[0].length + 28);
  const raw = text.slice(start, end).replace(/\s+/g, ' ').trim();
  return `"${start > 0 ? '...' : ''}${raw.slice(0, maxLen)}${end < text.length ? '...' : ''}"`;
}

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
      clicheHits.push(`${item.label} (${matches.length}×)`);
      clicheReplacements.push(`"${item.label}" → ${item.replacementEn}`);
    }
  }
  if (clicheHits.length > 0) {
    const penalty = Math.min(44, clicheHits.length * 8 + 4);
    humanScore -= penalty;
    structureScore -= Math.min(18, clicheHits.length * 4);
    findings.push({
      id: 'ai-cliches',
      category: 'human',
      severity: clicheHits.length >= 2 ? 'critical' : 'warning',
      titleFa: `${clicheHits.length} الگوی کلیشه‌ای لو‌دهنده هوش مصنوعی پیدا شد`,
      detailFa:
        'این عبارت‌ها در راهنمای CosyVoice 3 و لیست ضد-AI ممنوع هستند و لحن مستند را ماشینی یا شبیه تریلر تبلیغاتی می‌کنند.',
      examples: clicheHits.slice(0, 6),
      fixInstructionEn: `Remove every banned AI cliché / stiff transition and apply these natural swaps: ${clicheReplacements
        .slice(0, 6)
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
    humanScore -= Math.min(20, 7 + excess * 4);
    ttsScore -= Math.min(12, excess * 3);
    findings.push({
      id: 'em-dash-density',
      category: 'human',
      severity: excess >= 3 ? 'critical' : 'warning',
      titleFa: `استفاده زیاد از خط تیره بلند (${emDashCount} بار — سقف مجاز ${allowedEmDashes})`,
      detailFa:
        'تکرار خط تیره بلند (—) هم امضای معروف متن‌های هوش مصنوعی است و هم مکث‌های گوینده CosyVoice 3 را به هم می‌ریزد.',
      examples: [`${emDashCount}× "—"`],
      fixInstructionEn: `Cut em-dashes (—) down to at most ${allowedEmDashes}; split clauses into crisp periods or natural commas.`,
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
      fixInstructionEn:
        'Strip all markdown formatting (**bold**, # headings, bullets) and raw URLs from spoken narration lines so Text to synthesize contains pure spoken prose.',
    });
  }

  // 4. Long breathless TTS sentences (>24 words, critical >34)
  const longSentences = sentences.filter(
    (s) => s.split(/\s+/).filter(Boolean).length > rules.maxSpokenSentenceWords,
  );
  if (longSentences.length > 0) {
    ttsScore -= Math.min(34, 10 + longSentences.length * 8);
    rhythmScore -= Math.min(18, longSentences.length * 4);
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
      examples: longSentences.slice(0, 3).map((s) => {
        const wc = s.split(/\s+/).filter(Boolean).length;
        return `(${wc}w) "${s.slice(0, 82)}${s.length > 82 ? '...' : ''}"`;
      }),
      fixInstructionEn: `Split every sentence over ${rules.maxSpokenSentenceWords} words into crisp ${rules.targetSentenceWordsMin}–${rules.targetSentenceWordsMax} word spoken beats with clean periods.`,
    });
  }

  // 5. Unspeakable symbols, shorthand math, units & parenthetical asides for TTS
  const symbolExamples: string[] = [];
  const parenAsides = spokenText.match(/\([^()\n]{2,80}\)/g) ?? [];
  const tildeApprox = spokenText.match(/~\s*\d[\d,.]*/g) ?? [];
  const sciNotation = spokenText.match(/\b\d+(?:\.\d+)?\s*(?:\^|\*\*)\s*-?\d+\b/g) ?? [];
  const slashUnits = spokenText.match(/\b(?:km|m|cm|kg|g|mi)\/(?:s|hr?|day|yr)\b/gi) ?? [];
  const pctSymbols = spokenText.match(/\b\d+(?:\.\d+)?%/g) ?? [];
  const vsAbbr = spokenText.match(/\bvs\./gi) ?? [];

  if (parenAsides.length > 0) symbolExamples.push(...parenAsides.slice(0, 2));
  if (tildeApprox.length > 0) symbolExamples.push(...tildeApprox.slice(0, 2));
  if (sciNotation.length > 0) symbolExamples.push(...sciNotation.slice(0, 2));
  if (slashUnits.length > 0) symbolExamples.push(...slashUnits.slice(0, 2));
  if (pctSymbols.length >= 2) symbolExamples.push(...pctSymbols.slice(0, 2));
  if (vsAbbr.length > 0) symbolExamples.push(...vsAbbr.slice(0, 2));

  const symbolHazardCount =
    parenAsides.length +
    tildeApprox.length +
    sciNotation.length +
    slashUnits.length +
    vsAbbr.length +
    (pctSymbols.length >= 2 ? 1 : 0);

  if (symbolHazardCount > 0) {
    ttsScore -= Math.min(32, 8 + symbolHazardCount * 7);
    findings.push({
      id: 'tts-symbols-and-parens',
      category: 'tts',
      severity: symbolHazardCount >= 2 ? 'critical' : 'warning',
      titleFa: `نمادها، واحدهای علامتی یا پرانتزهای خطرناک برای TTS (${symbolHazardCount} مورد)`,
      detailFa:
        'گوینده CosyVoice 3 علامت‌هایی مثل `~`، `10^`، `km/s`، `vs.` یا توضیح داخل پرانتز را غلط یا رباتیک تلفظ می‌کند. به کلمه خوانا تبدیل شوند.',
      examples: symbolExamples.slice(0, 5),
      fixInstructionEn:
        'Spell out every symbol, shorthand unit, power notation, percentage, and vs. abbreviation into spoken English ("~" -> "roughly", "km/s" -> "kilometers per second", "10^4" -> "ten thousand", "%" -> "percent", "vs." -> "versus"), and remove parenthetical asides from spoken narration.',
    });
  }

  // 6. Monotone rhythm / low burstiness
  if (sentenceLengths.length >= 5 && burstinessStdDev < rules.minBurstinessStdDev) {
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
        `std dev = ${burstinessStdDev} (lengths: ${sentenceLengths.slice(0, 7).join(', ')})`,
      ],
      fixInstructionEn: `Raise spoken burstiness (std dev >= ${rules.minBurstinessStdDev}): alternate short 3–6 word punches with 14–18 word explanation sentences.`,
    });
  }

  // 7. Consecutive similar-length sentence run
  if (sentenceLengths.length >= 4) {
    let run = 1;
    let maxRun = 1;
    let runStartIdx = 0;
    let worstStartIdx = 0;
    for (let i = 1; i < sentenceLengths.length; i += 1) {
      const prev = sentenceLengths[i - 1] ?? 0;
      const curr = sentenceLengths[i] ?? 0;
      if (Math.abs(curr - prev) <= rules.similarLengthToleranceWords) {
        run += 1;
        if (run > maxRun) {
          maxRun = run;
          worstStartIdx = runStartIdx;
        }
      } else {
        run = 1;
        runStartIdx = i;
      }
    }
    if (maxRun > rules.maxConsecutiveSimilarLengthRun) {
      rhythmScore -= 12;
      const sampleSlice = sentences.slice(worstStartIdx, worstStartIdx + 2);
      findings.push({
        id: 'uniform-sentence-run',
        category: 'rhythm',
        severity: 'warning',
        titleFa: `${maxRun} جمله پشت سر هم با طول تقریباً یکسان`,
        detailFa:
          'شنونده و سیستم‌های تشخیص متن، تکرار طول یکنواخت در ۴ جمله پیاپی را به‌عنوان الگوی ماشینی حس می‌کنند.',
        examples: sampleSlice.map((s) => `"${s.slice(0, 62)}${s.length > 62 ? '...' : ''}"`),
        fixInstructionEn:
          'Break up consecutive same-length sentences by shortening one to 3–6 words or merging a crisp natural beat.',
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
      rhythmScore -= 10;
      findings.push({
        id: 'repetitive-starters',
        category: 'rhythm',
        severity: 'warning',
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
    structureScore -= Math.min(18, ingTailMatches.length * 8);
    findings.push({
      id: 'inflated-ing-tail',
      category: 'structure',
      severity: 'warning',
      titleFa: `دمِ شعاری با فعل -ing در پایان جمله (${ingTailMatches.length} مورد)`,
      detailFa:
        'افزودن عبارت‌هایی مثل «, highlighting a pivotal shift» به انتهای فکت، امضای کلاسیک متن هوش مصنوعی است.',
      examples: ingTailMatches.slice(0, 3).map((m) => m.trim()),
      fixInstructionEn:
        'Delete inflated ", highlighting/underscoring/marking a pivotal..." participle tails and end the sentence cleanly on the fact.',
    });
  }

  // 12. Staging & vague attributions ("experts agree", "many scientists believe")
  const vagueMatches = spokenText.match(STAGING_AND_VAGUE_ATTRIBUTION_RE) ?? [];
  if (vagueMatches.length > 0) {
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
      fixInstructionEn:
        'Replace vague attributions ("experts agree", "many scientists believe") and strawman staging with the exact mission, team, or measurement.',
    });
  }

  // 13. Bow-tie paragraph closers
  if (paragraphs.length >= 3) {
    const bowTieCount = paragraphs.filter((p) => {
      const sents = splitSentences(p);
      const last = sents[sents.length - 1] ?? '';
      return BOW_TIE_CLOSER_RE.test(last);
    }).length;
    if (bowTieCount / paragraphs.length > rules.maxBowTieCloserRatio && bowTieCount >= 2) {
      structureScore -= 14;
      findings.push({
        id: 'bow-tie-closers',
        category: 'structure',
        severity: 'warning',
        titleFa: `بستن قالبی پاراگراف‌ها با جمله نتیجه‌گیر (${bowTieCount} از ${paragraphs.length} پاراگراف)`,
        detailFa:
          'وقتی بیشتر پاراگراف‌ها با جمله‌هایی مثل «Ultimately...» یا «Only time will tell» تمام شوند، متن خیلی هوش‌مصنوعی به نظر می‌رسد.',
        examples: [`${bowTieCount}/${paragraphs.length} paragraphs end with bow-tie wrap-up`],
        fixInstructionEn:
          'Rewrite bow-tie paragraph closers so most paragraphs pull forward with an exception, concrete shift, or next clue instead of wrapping up neatly.',
      });
    }
  }

  // 14. Epistemic Overclaims (V2.1 Channel Trust Rule)
  const overclaimMatches = spokenText.match(EPISTEMIC_OVERCLAIM_RE) ?? [];
  if (overclaimMatches.length > 0) {
    const sample = snippetFromMatch(spokenText, EPISTEMIC_OVERCLAIM_RE);
    epistemicScore -= Math.min(35, 14 + overclaimMatches.length * 10);
    findings.push({
      id: 'epistemic-overclaim',
      category: 'epistemic',
      severity: 'critical',
      titleFa: `ادعای قطعی یا بزرگ‌نمایی علمی بدون قید عدم قطعیت (${overclaimMatches.length} مورد)`,
      detailFa:
        'طبق قاعده Epistemic Honesty در سند V2.1 کانال، بیان قطعیت ۱۰۰٪ یا «قطعاً بیگانه‌ها هستند» به اعتماد مخاطب و درآمدزایی لطمه می‌زند.',
      examples: sample ? [sample, ...overclaimMatches.slice(0, 2)] : overclaimMatches.slice(0, 3),
      fixInstructionEn:
        'Qualify every overclaim with honest evidence framing ("estimates suggest", "current observations support", "researchers have not confirmed").',
    });
  }

  // 15. Rhetorical question spam & Exclamation spam
  const questionCount = (spokenText.match(/\?/g) ?? []).length;
  const maxAllowedQuestions = Math.max(
    rules.maxRhetoricalQuestionsPer150Words,
    Math.ceil((wordCount / 150) * rules.maxRhetoricalQuestionsPer150Words),
  );
  if (wordCount >= 120 && questionCount > maxAllowedQuestions) {
    rhythmScore -= Math.min(14, (questionCount - maxAllowedQuestions) * 4);
    findings.push({
      id: 'rhetorical-question-spam',
      category: 'rhythm',
      severity: 'warning',
      titleFa: `تکرار زیاد سؤال بلاغی (${questionCount} سؤال — سقف پیشنهادی ${maxAllowedQuestions})`,
      detailFa:
        'در راهنمای CosyVoice 3 تاکید شده که سؤال بلاغی در هر پاراگراف آهنگ صدا را مصنوعی و تکراری می‌کند.',
      examples: [`${questionCount}× "?" in ${wordCount} words`],
      fixInstructionEn: `Trim rhetorical questions down to at most ${maxAllowedQuestions}; turn weak questions into clean declarative statements.`,
    });
  }

  const exclamationCount = (spokenText.match(/!/g) ?? []).length;
  const maxAllowedExclamations = Math.max(
    rules.maxExclamationsPer500Words,
    Math.ceil((wordCount / 500) * rules.maxExclamationsPer500Words),
  );
  if (exclamationCount > maxAllowedExclamations) {
    rhythmScore -= Math.min(12, (exclamationCount - maxAllowedExclamations) * 4);
    ttsScore -= 5;
    findings.push({
      id: 'exclamation-spam',
      category: 'rhythm',
      severity: 'warning',
      titleFa: `علامت تعجب بیش از حد (${exclamationCount} بار — سقف مجاز ${maxAllowedExclamations})`,
      detailFa:
        'تکرار علامت تعجب باعث هیجان مصنوعی در صدای CosyVoice 3 می‌شود و از وقار مستند علمی کم می‌کند.',
      examples: [`${exclamationCount}× "!"`],
      fixInstructionEn: `Replace excess exclamation marks (!) with periods so at most ${maxAllowedExclamations} remain.`,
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

  // 17. CosyVoice 3 inline tag overuse check ([breath], <strong>)
  const breathTags = (scriptToAudit.match(/\[(?:breath|quick_breath|sigh|laughter)\]/gi) ?? [])
    .length;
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

  // 18. Optional pacing info (0 penalty so clean Pass-B scripts still score 100/100!)
  const pauseCount = (scriptToAudit.match(/\[PAUSE\]|\[breath\]/gi) ?? []).length;
  if (wordCount >= 180 && pauseCount === 0) {
    findings.push({
      id: 'no-pause-cues',
      category: 'tts',
      severity: 'info',
      titleFa: 'پیشنهاد اختیاری: بدون `[breath]` یا `[PAUSE]`',
      detailFa:
        'در متون بلند بالای ۱۸۰ کلمه، قرار دادن ۱ یا ۲ مکث/نفس فقط قبل از افشاگری‌های اصلی می‌تواند حس مستند را بهتر کند (امتیازی کسر نشده است).',
      examples: ['Optional tip only — 0 penalty'],
      fixInstructionEn:
        'Optionally place 1–2 [breath] cues only at major thought boundaries before key reveals.',
    });
  }

  humanScore = Math.max(0, Math.min(100, Math.round(humanScore)));
  rhythmScore = Math.max(0, Math.min(100, Math.round(rhythmScore)));
  structureScore = Math.max(0, Math.min(100, Math.round(structureScore)));
  epistemicScore = Math.max(0, Math.min(100, Math.round(epistemicScore)));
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
  const verdict: ScriptAuditReport['verdict'] =
    overallScore >= 82 && criticalCount === 0
      ? 'pass'
      : overallScore < 58 || criticalCount >= 2 || actionableFindings.length >= 6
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
  const targetedFixPrompt =
    actionableFindings.length > 0
      ? [
          'Do a SINGLE surgical polish pass on the English script below to hit 100/100 on human voice, rhythm, scientific honesty, and CosyVoice 3 TTS readiness.',
          'Preserve ALL verified facts, numbers, and uncertainty caveats. Do NOT add meta-commentary, explanations, or editing cues inside the output block.',
          '',
          `Fix these specific issues detected (${actionableFindings.length}):`,
          ...actionableFindings.map((f, idx) => `${idx + 1}. ${f.fixInstructionEn}`),
          '',
          'Strict output rules:',
          `- Return ONLY the polished pure spoken English script wrapped between:`,
          `  ${OUTPUT_DELIMITERS.cleanScriptStart}`,
          `  ${OUTPUT_DELIMITERS.cleanScriptEnd}`,
          `- Target ${rules.targetSentenceWordsMin}–${rules.targetSentenceWordsMax} words per sentence (hard max ${rules.maxSpokenSentenceWords}). Mix short 3–6 word beats with 14–18 word explanations (std dev >= ${rules.minBurstinessStdDev}).`,
          `- Max ${allowedEmDashes} em-dashes (—), zero markdown (**bold**, # headings), zero URLs, zero parentheses, zero unspeakable symbols (~, 10^, km/s, %, vs.).`,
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
