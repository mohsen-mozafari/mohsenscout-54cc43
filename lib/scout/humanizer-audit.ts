export type AuditSeverity = 'critical' | 'warning' | 'info';

export interface ScriptAuditFinding {
  id: string;
  category: 'human' | 'tts';
  severity: AuditSeverity;
  titleFa: string;
  detailFa: string;
  examples: string[];
  fixInstructionEn: string;
}

export interface ScriptAuditReport {
  wordCount: number;
  sentenceCount: number;
  avgWordsPerSentence: number;
  humanScore: number;
  ttsScore: number;
  overallScore: number;
  verdict: 'pass' | 'tweak' | 'rewrite';
  verdictLabelFa: string;
  findings: ScriptAuditFinding[];
  targetedFixPrompt: string;
}

const AI_CLICHE_PATTERNS: readonly { label: string; regex: RegExp }[] = [
  { label: 'delve', regex: /\bdelv(?:e|es|ing|ed)\b/gi },
  { label: 'tapestry', regex: /\btapestries\b|\btapestry\b/gi },
  { label: 'testament to', regex: /\btestament\s+to\b/gi },
  { label: 'embark on a journey', regex: /\bembark(?:s|ing|ed)?\s+on\s+a\s+journey\b/gi },
  { label: 'unlock the secrets', regex: /\bunlock(?:s|ing|ed)?\s+the\s+secrets?\b/gi },
  { label: 'vast expanse', regex: /\bin\s+the\s+vast\s+expanse\b|\bvast\s+expanse\b/gi },
  { label: 'mind-boggling', regex: /\bmind[-\s]boggling\b/gi },
  { label: 'buckle up', regex: /\bbuckle\s+up\b/gi },
  { label: "let's dive in", regex: /\blet(?:'s|\s+us)\s+dive\s+in\b/gi },
  { label: 'game-changer', regex: /\bgame[-\s]changer\b/gi },
  { label: 'realm / cosmic dance', regex: /\b(?:realm\s+of|cosmic\s+dance|symphony\s+of)\b/gi },
  {
    label: 'stiff transitions (furthermore / moreover / additionally)',
    regex: /\b(?:furthermore|moreover|additionally|consequently|in\s+conclusion)\b/gi,
  },
  {
    label: 'mic-drop clichés (let that sink in / changes everything)',
    regex: /\blet\s+that\s+sink\s+in\b|\band\s+that\s+changes\s+everything\b/gi,
  },
  {
    label: 'filler openers (in today’s world / at its core / here’s the kicker)',
    regex:
      /\bin\s+today(?:'s|’s)?\s+(?:fast[-\s]paced\s+)?world\b|\bat\s+its\s+core\b|\bhere(?:'s|’s)?\s+the\s+kicker\b|\bin\s+a\s+world\s+where\b/gi,
  },
  {
    label: 'marble/sand/beach stock analogy',
    regex: /\bsize\s+of\s+a\s+(?:marble|soccer\s+ball)\b|\bgrain\s+of\s+sand\b/gi,
  },
];

const CONTRACTION_RE =
  /\b(?:it's|don't|doesn't|didn't|we're|they're|you're|that's|what's|here's|there's|can't|won't|couldn't|wouldn't|shouldn't|isn't|aren't|wasn't|weren't|haven't|hasn't|i'm|i've|we've|you've|you'd|we'd|they'll|we'll|you'll|it'll)\b/gi;

function stripCueTags(raw: string): string {
  return raw
    .replace(
      /\[(?:B-ROLL|ON-SCREEN\s*TEXT|SFX|PAUSE|MUSIC\s*SHIFT|PATTERN\s*INTERRUPT|CUT|VISUAL)(?::[^\]]*)?\]/gi,
      ' ',
    )
    .replace(/\r\n/g, '\n');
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

export function auditEnglishScriptForHumanAndTts(rawScript: string): ScriptAuditReport {
  const trimmed = rawScript.trim();
  if (!trimmed) {
    return {
      wordCount: 0,
      sentenceCount: 0,
      avgWordsPerSentence: 0,
      humanScore: 0,
      ttsScore: 0,
      overallScore: 0,
      verdict: 'rewrite',
      verdictLabelFa: 'متن خالی است — سناریوی انگلیسی را اینجا بچسبان',
      findings: [],
      targetedFixPrompt: '',
    };
  }

  const spokenText = stripCueTags(trimmed)
    .replace(/[ \t]+/g, ' ')
    .trim();
  const words = spokenText.split(/\s+/).filter(Boolean);
  const wordCount = words.length;
  const sentences = splitSentences(spokenText);
  const sentenceCount = Math.max(sentences.length, wordCount > 0 ? 1 : 0);
  const sentenceLengths = sentences.map((s) => s.split(/\s+/).filter(Boolean).length);
  const avgWordsPerSentence =
    sentenceLengths.length > 0
      ? Number((sentenceLengths.reduce((a, b) => a + b, 0) / sentenceLengths.length).toFixed(1))
      : wordCount;

  let humanScore = 100;
  let ttsScore = 100;
  const findings: ScriptAuditFinding[] = [];

  // 1. AI Cliché & Slop detection
  const clicheHits: string[] = [];
  for (const item of AI_CLICHE_PATTERNS) {
    const matches = spokenText.match(item.regex);
    if (matches && matches.length > 0) {
      clicheHits.push(`${item.label} (${matches.length}×)`);
    }
  }
  if (clicheHits.length > 0) {
    const penalty = Math.min(42, clicheHits.length * 9 + 5);
    humanScore -= penalty;
    findings.push({
      id: 'ai-cliches',
      category: 'human',
      severity: clicheHits.length >= 2 ? 'critical' : 'warning',
      titleFa: `${clicheHits.length} الگوی کلیشه‌ای لو‌دهنده هوش مصنوعی پیدا شد`,
      detailFa:
        'این عبارت‌ها باعث می‌شوند شنونده و الگوریتم یوتیوب سریع متوجه شوند متن ماشینی است و لحن مستند را مصنوعی می‌کنند.',
      examples: clicheHits.slice(0, 5),
      fixInstructionEn: `Remove every banned AI cliché and stiff transition detected (${clicheHits
        .slice(0, 5)
        .join(', ')}) and replace them with plain, direct human speech.`,
    });
  }

  // 2. Em-dash density
  const emDashCount = (spokenText.match(/—/g) ?? []).length;
  const allowedEmDashes = Math.max(2, Math.ceil((wordCount / 500) * 2));
  if (emDashCount > allowedEmDashes) {
    const excess = emDashCount - allowedEmDashes;
    humanScore -= Math.min(20, 8 + excess * 4);
    ttsScore -= Math.min(12, excess * 3);
    findings.push({
      id: 'em-dash-density',
      category: 'human',
      severity: excess >= 3 ? 'critical' : 'warning',
      titleFa: `استفاده زیاد از خط تیره بلند (${emDashCount} بار — سقف مجاز ${allowedEmDashes})`,
      detailFa:
        'تکرار خط تیره بلند (—) هم امضای معروف متن‌های هوش مصنوعی است و هم مکث‌های گوینده AI را به هم می‌ریزد.',
      examples: [`${emDashCount}× "—"`],
      fixInstructionEn: `Cut em-dashes (—) down to at most ${allowedEmDashes}; split broken clauses into crisp spoken sentences or periods instead.`,
    });
  }

  // 3. Markdown formatting & raw URLs (TTS hazard + copy-paste slop)
  const mdBoldMatches = trimmed.match(/\*\*[^*\n]{2,80}\*\*/g) ?? [];
  const mdHeaderMatches = trimmed.match(/^#{1,6}\s+.+$/gm) ?? [];
  const urlMatches = trimmed.match(/https?:\/\/\S+/gi) ?? [];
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
        'اگر این متن را مستقیم به هوش مصنوعی صداگذاری (TTS) بدهی، علامت‌های `**` یا آدرس `https://` را خراب یا نامفهوم می‌خواند.',
      examples,
      fixInstructionEn:
        'Strip all markdown formatting (**bold**, # headings, bullet symbols) and remove raw URLs from spoken narration lines so TTS reads pure clean text.',
    });
  }

  // 4. Long breathless TTS sentences (>25 words)
  const longSentences = sentences.filter((s) => s.split(/\s+/).filter(Boolean).length > 25);
  if (longSentences.length > 0) {
    ttsScore -= Math.min(34, 10 + longSentences.length * 9);
    humanScore -= Math.min(16, longSentences.length * 4);
    findings.push({
      id: 'long-tts-sentences',
      category: 'tts',
      severity:
        longSentences.length >= 2 || longSentences.some((s) => s.split(/\s+/).length > 34)
          ? 'critical'
          : 'warning',
      titleFa: `${longSentences.length} جمله بیش از حد طولانی برای صداگذاری AI (بالای ۲۵ کلمه)`,
      detailFa:
        'جمله‌های بلند و تو در تو باعث می‌شوند گوینده هوش مصنوعی بی‌نفس، یکنواخت یا بدون حس درست بخواند. باید به جمله‌های کوتاه ۱۲ تا ۲۰ کلمه‌ای شکسته شوند.',
      examples: longSentences.slice(0, 2).map((s) => {
        const wc = s.split(/\s+/).filter(Boolean).length;
        return `(${wc}w) "${s.slice(0, 85)}${s.length > 85 ? '...' : ''}"`;
      }),
      fixInstructionEn:
        'Break every sentence over 22 words into short 8–18 word spoken beats with clear periods and natural breath pauses for AI voiceover.',
    });
  }

  // 5. Unspeakable symbols, shorthand math, units & parenthetical asides for TTS
  const symbolExamples: string[] = [];
  const parenAsides = spokenText.match(/\([^()\n]{2,60}\)/g) ?? [];
  const tildeApprox = spokenText.match(/~\s*\d[\d,.]*/g) ?? [];
  const sciNotation = spokenText.match(/\b\d+(?:\.\d+)?\s*(?:\^|\*\*)\s*-?\d+\b/g) ?? [];
  const slashUnits = spokenText.match(/\b(?:km|m|cm|kg|g|mi)\/(?:s|hr?|day|yr)\b/gi) ?? [];
  const pctSymbols = spokenText.match(/\b\d+(?:\.\d+)?%/g) ?? [];

  if (parenAsides.length > 0) symbolExamples.push(...parenAsides.slice(0, 2));
  if (tildeApprox.length > 0) symbolExamples.push(...tildeApprox.slice(0, 2));
  if (sciNotation.length > 0) symbolExamples.push(...sciNotation.slice(0, 2));
  if (slashUnits.length > 0) symbolExamples.push(...slashUnits.slice(0, 2));
  if (pctSymbols.length >= 2) symbolExamples.push(...pctSymbols.slice(0, 2));

  const symbolHazardCount =
    parenAsides.length +
    tildeApprox.length +
    sciNotation.length +
    slashUnits.length +
    (pctSymbols.length >= 2 ? 1 : 0);

  if (symbolHazardCount > 0) {
    ttsScore -= Math.min(32, 8 + symbolHazardCount * 8);
    findings.push({
      id: 'tts-symbols-and-parens',
      category: 'tts',
      severity: symbolHazardCount >= 2 ? 'critical' : 'warning',
      titleFa: `نمادها، واحدهای علامتی یا پرانتزهای خطرناک برای TTS (${symbolHazardCount} مورد)`,
      detailFa:
        'گوینده هوش مصنوعی علامت‌هایی مثل `~`، `10^`، `km/s` یا توضیح داخل پرانتز را غلط یا رباتیک تلفظ می‌کند. باید به حروف خوانا مثل «roughly» و «kilometers per second» تبدیل شوند.',
      examples: symbolExamples.slice(0, 5),
      fixInstructionEn:
        'Convert every symbol, slash unit, power notation, percentage, and parenthetical aside into spoken English words ("~" -> "roughly", "km/s" -> "kilometers per second", "10^4" -> "ten thousand", no parentheses in spoken narration).',
    });
  }

  // 6. Monotone rhythm / low burstiness
  if (sentenceLengths.length >= 5) {
    const dev = stdDev(sentenceLengths);
    if (dev < 3.4) {
      humanScore -= 12;
      ttsScore -= 8;
      findings.push({
        id: 'monotone-rhythm',
        category: 'human',
        severity: 'warning',
        titleFa: 'ریتم یکنواخت جمله‌ها (کمبود تنوع کوتاه و بلند)',
        detailFa:
          'طول جمله‌ها خیلی شبیه هم است که هم حس رباتیک می‌دهد و هم صدای گوینده AI را یکنواخت و خسته‌کننده می‌کند.',
        examples: [`انحراف معیار طول جمله‌ها: ${dev.toFixed(1)}`],
        fixInstructionEn:
          'Add spoken burstiness: mix crisp 3–6 word punches next to 14–18 word explanation beats so narration rises and drops naturally.',
      });
    }
  }

  // 7. Missing contractions in spoken narration
  const contractionMatches = spokenText.match(CONTRACTION_RE) ?? [];
  if (wordCount >= 45 && contractionMatches.length === 0) {
    humanScore -= 12;
    ttsScore -= 8;
    findings.push({
      id: 'no-contractions',
      category: 'human',
      severity: 'warning',
      titleFa: 'نبودِ مخفف‌های محاوره‌ای (متن زیادی کتابی است)',
      detailFa:
        'در نریشن واقعی یوتیوب به جای عبارت‌های خشک مثل «it is» یا «do not» از فرم‌های طبیعی مثل «it’s» و «don’t» استفاده می‌شود.',
      examples: ['0× contractions (it’s / don’t / we’re)'],
      fixInstructionEn:
        "Use natural spoken contractions (it's, don't, we're, can't, that's) wherever a human host wouldn't speak stiffly.",
    });
  }

  // 8. Pause markers guidance for TTS pacing
  const pauseCount = (trimmed.match(/\[PAUSE\]/gi) ?? []).length;
  if (wordCount >= 90 && pauseCount === 0) {
    ttsScore -= 6;
    findings.push({
      id: 'no-pause-cues',
      category: 'tts',
      severity: 'info',
      titleFa: 'بدون علامت مکث `[PAUSE]` برای تنفس گوینده',
      detailFa:
        'در متن‌های بالای ۹۰ کلمه، گذاشتن مکث کوتاه `[PAUSE]` یا سه‌نقطه قبل از افشاگری‌های مهم کمک می‌کند گوینده AI روی نکات کلیدی مکث دراماتیک بدهد.',
      examples: ['0× [PAUSE]'],
      fixInstructionEn:
        'Insert brief [PAUSE] markers only at dramatic reveals and beat transitions so the AI narrator breathes before major facts.',
    });
  }

  humanScore = Math.max(0, Math.min(100, Math.round(humanScore)));
  ttsScore = Math.max(0, Math.min(100, Math.round(ttsScore)));
  const overallScore = Math.round(humanScore * 0.52 + ttsScore * 0.48);

  const verdict: ScriptAuditReport['verdict'] =
    overallScore >= 82 && !findings.some((f) => f.severity === 'critical')
      ? 'pass'
      : overallScore >= 58
        ? 'tweak'
        : 'rewrite';

  const verdictLabelFa =
    verdict === 'pass'
      ? 'عالی و طبیعی — آماده صداگذاری هوش مصنوعی (TTS)'
      : verdict === 'tweak'
        ? 'خوب است ولی چند جای آن نیاز به روتوش سریع دارد'
        : 'بوی AI یا ریسک خوانش غلط TTS بالاست — دکمه اصلاح زیر را بزن';

  const targetedFixPrompt =
    findings.length > 0
      ? [
          'Rewrite ONLY the flawed lines in the English script below while keeping all verified science facts, numbers, uncertainty caveats, and bracketed editing cues intact.',
          'Output 100% pure speakable English ready for an AI voiceover (TTS) generator — zero markdown formatting inside spoken lines.',
          '',
          'Fix these specific issues detected in the draft:',
          ...findings.map((f, idx) => `${idx + 1}. ${f.fixInstructionEn}`),
          '',
          'Keep the rest of the script crisp, natural, and unmistakable as human spoken YouTube narration.',
          '',
          '--- DRAFT TO POLISH ---',
          trimmed,
        ].join('\n')
      : '';

  return {
    wordCount,
    sentenceCount,
    avgWordsPerSentence,
    humanScore,
    ttsScore,
    overallScore,
    verdict,
    verdictLabelFa,
    findings,
    targetedFixPrompt,
  };
}
