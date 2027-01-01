export type ChannelPillarId =
  | 'auto'
  | 'defies_expectations'
  | 'worlds_beyond_earth'
  | 'cosmic_mysteries';

export type ResolvedChannelPillarId = Exclude<ChannelPillarId, 'auto'>;

export type NarrativeModeId = 'auto' | 'investigation' | 'mechanism_scale';
export type ResolvedNarrativeModeId = Exclude<NarrativeModeId, 'auto'>;

export type ProductionLevelId = 'standard' | 'signature' | 'discovery_update';
export type ProductionLevelChoice = 'auto' | ProductionLevelId;

export type CosyVoiceInstructionCode =
  | 'A'
  | 'B'
  | 'C'
  | 'D'
  | 'E'
  | 'F'
  | 'G'
  | 'H'
  | 'I'
  | 'J'
  | 'K'
  | 'L'
  | 'M'
  | 'N'
  | 'O'
  | 'P'
  | 'Q';

export interface ChannelPillarMeta {
  id: ResolvedChannelPillarId;
  labelFa: string;
  enLabel: string;
  planningRatioPct: number;
  centralQuestionFa: string;
  enDirective: string;
  keywords: readonly string[];
}

export interface NarrativeModeMeta {
  id: ResolvedNarrativeModeId;
  labelFa: string;
  enLabel: string;
  shortHintFa: string;
  enDirective: string;
}

export interface ProductionLevelMeta {
  id: ProductionLevelId;
  labelFa: string;
  enLabel: string;
  shortHintFa: string;
  enDirective: string;
}

export interface CosyVoiceInstructionEntry {
  code: CosyVoiceInstructionCode;
  labelFa: string;
  useForFa: string;
  useForEn: string;
  enInstruction: string;
}

export interface CosyVoiceFixSnippet {
  id: string;
  issueFa: string;
  enSnippet: string;
}

export interface ClicheRule {
  id: string;
  label: string;
  regex: RegExp;
  replacementEn: string;
}

export const CHANNEL_IDENTITY = {
  workingName: 'The Strange & Unexpected Universe',
  niche: 'Space Science Entertainment',
  positioning: 'Investigative Space-Science Entertainment',
  angle: 'Curiosity-Led, Evidence-First Cosmic Investigation',
  narrativeStyle: 'Cinematic, Evidence-Led, Investigation-Driven Space Storytelling',
  editorialRule: 'Show How We Know',
  promise: 'Strange Questions. Real Evidence. Clear Explanations.',
  philosophy: 'Curiosity is the engine. Evidence is the guide. Understanding is the payoff.',
  viewerExperience:
    'The Viewer Is the Investigator (off-camera narrator guide; no visual host or mandatory mascot)',
  coreValues: ['Wonder', 'Knowledge', 'Trust'] as const,
  epistemicStandard: 'Epistemic Honesty',
  personality:
    'Scientific at Its Core, Cinematic in Experience, Playful When Appropriate — curious, intelligent, trustworthy, and warm (like a smart friend explaining something fascinating), NEVER dry academic/university lecture and NEVER childish or over-the-top hype. Temporary conceptual characters and subtle humor serve understanding and pacing; no fixed visual host or mandatory mascot.',
  evergreenFreshMix:
    'Channel-wide long-term portfolio target across ALL uploads (NOT a rule for any single video): ~75% evergreen / ~25% timely discoveries. Each fresh discovery video should still carry lasting scientific insight.',
  epistemicLayers: ['What We Know', 'What It Means', "What We Still Don't Know"] as const,
  narrativeArc: [
    'Wonder',
    'The Question',
    'Evidence',
    'Discovery / Explanation',
    'Understanding',
  ] as const,
  evidenceOverlays: [
    'OBSERVED IMAGE',
    'MEASURED DATA',
    'MODEL / SIMULATION',
    "ARTIST'S CONCEPT / RECONSTRUCTION",
  ] as const,
  visualPipeline2D:
    '2D-first solo pipeline (Cavalry vector/motion graphics, Natron compositing, Affinity assets, Filmora edit, Audacity audio, Shutter Encoder, HandBrake — NO Blender or 3D dependency).',
  visualDirection:
    'Cinematic Documentary + Scientific Animation across 3 visual languages: Evidence (real telescope/mission footage, data, archives), Explanation (custom 2D vector animation, diagrams, scale comparisons, planet cutaways, orbits, fields), and Cinematic Reconstruction (clearly labeled conceptual visuals where real footage does not exist).',
  visualRules:
    'Build cinematic quality through composition, depth/layering, purposeful movement/scale, pacing, transitions, sound design, and pauses/silence — NOT mandatory 3D or high cost. No fixed footage-to-animation ratio (chosen per story); keep text/graphics readable on TV. DO NOT lock a fixed color palette, hex scheme, or icon set before final brand visual identity design. Never imitate Kurzgesagt or other competitors.',
  humorRule:
    'Gentle, intelligent, selective visual, situational, or verbal humor that serves understanding, pacing, or delight — seasoning, NOT the main dish, and NO fixed joke quota per video or per minute. Never weaken accuracy, never blur hypothesis/reconstruction with reality, no childish jokes/constant hype/fleeting memes/forced gags, never mock viewers/scientists/real groups, and skip humor on tragic, fatal, or sensitive topics.',
  uapBoundary:
    'Search for life is core science; never declare life confirmed without sufficient evidence. Cover UAP only when real scientific data/questions exist — unknown never equals alien.',
  licenseRule:
    "Verify each asset license individually against current official terms (never assume older terms stayed static). Baseline: ESA general terms exclude commercial/entertainment use without written permission unless explicitly CC BY-SA 3.0 IGO (attribution, link, changes, ShareAlike); ESA/Webb assets are CC BY 4.0 unless an exception is stated on that item's page (logos, music, papers, code, and identifiable persons are excluded) and REQUIRE full visible on-screen or end-credit attribution (description alone is NOT enough). Check current commercial plan terms for any external AI voice or music tool.",
  monetizationPolicy:
    'Historical baseline ONLY — ALWAYS live-check current YouTube Help/Studio policy before upload: (1) Inauthentic Content (verify current policy live) allows AI tools while demonetizing mass-produced template slop; every video needs original human insight, depth, and a distinct arc. (2) Altered/Synthetic Content disclosure in Studio is required for realistic AI scenes, altered real footage, simulated real-person speech, or prominent AI music — NOT for stylized 2D animation, script aids, captions, audio cleanup, or self-voice clone alone (verify live policy). (3) EDSA context framing protects dramatic space language; check current ad-suitability and appeal rules.',
} as const;

export const CHANNEL_PILLARS: readonly ChannelPillarMeta[] = [
  {
    id: 'defies_expectations',
    labelFa: 'پدیده‌های خلاف انتظار (۴۰٪)',
    enLabel: 'The Universe Defies Expectations',
    planningRatioPct: 40,
    centralQuestionFa: 'چرا و چگونه جهان این‌طور عمل می‌کند؟',
    enDirective:
      'Focus on why and how the cosmos breaks everyday intuition: black holes, gravity, time/space, star life & death, cosmic explosions, galaxies, light, matter, and energy.',
    keywords: [
      'black hole',
      'blackhole',
      'event horizon',
      'singularity',
      'schwarzschild',
      'accretion disk',
      'hawking radiation',
      'wormhole',
      'gravity',
      'gravitational wave',
      'ton 618',
      'phoenix a',
      'sagittarius a',
      'm87',
      'time',
      'time dilation',
      'spacetime',
      'relativity',
      'einstein',
      'quantum',
      'vacuum',
      'neutron star',
      'magnetar',
      'pulsar',
      'white dwarf',
      'red giant',
      'brown dwarf',
      'supernova',
      'hypernova',
      'gamma ray',
      'quasar',
      'blazar',
      'galaxy',
      'milky way',
      'andromeda',
      'dark matter',
      'dark energy',
      'light speed',
      'speed of light',
      'big bang',
      'cosmic web',
      'void',
      'sun',
      'solar flare',
      'star',
      'stellar',
      'antimatter',
      'سیاه‌چاله',
      'سیاه چاله',
      'سیاهچاله',
      'افق رویداد',
      'گرانش',
      'موج گرانشی',
      'زمان',
      'فضازمان',
      'کهکشان',
      'راه شیری',
      'ستاره',
      'ستاره نوترونی',
      'کوتوله سفید',
      'ابرنواختر',
      'نسبیت',
      'کوانتوم',
      'ماده تاریک',
      'انرژی تاریک',
      'مهبانگ',
      'بیگ بنگ',
      'کوازار',
      'اختروش',
      'کرم‌چاله',
      'کرمچاله',
      'خورشید',
    ],
  },
  {
    id: 'worlds_beyond_earth',
    labelFa: 'دنیاهای بیرون از زمین (۳۵٪)',
    enLabel: 'Worlds Beyond Earth',
    planningRatioPct: 35,
    centralQuestionFa: 'دنیاهای دیگر چه شکلی هستند و چه شرایطی دارند؟',
    enDirective:
      'Focus on worlds outside Earth: exoplanets, Solar System moons, subsurface oceans, extreme atmospheres/weather, habitability conditions, and what it takes for life to persist.',
    keywords: [
      'exoplanet',
      'solar system',
      'europa',
      'enceladus',
      'titan',
      'ganymede',
      'callisto',
      'io',
      'triton',
      'mars',
      'venus',
      'mercury',
      'jupiter',
      'saturn',
      'uranus',
      'neptune',
      'pluto',
      'ceres',
      'moon',
      'luna',
      'phobos',
      'deimos',
      'asteroid',
      'comet',
      'kuiper belt',
      'oort cloud',
      'trappist',
      'kepler',
      'proxima',
      'k2-18b',
      'subsurface ocean',
      'ocean world',
      'atmosphere',
      'habitable',
      'habitability',
      'goldilocks',
      'biosignature',
      'lava planet',
      'rogue planet',
      'glass rain',
      'diamond rain',
      'gas giant',
      'ice giant',
      'super-earth',
      'hot jupiter',
      'red spot',
      'سیاره فراخورشیدی',
      'فراخورشیدی',
      'منظومه شمسی',
      'اقیانوس زیرسطحی',
      'اروپا',
      'انسلادوس',
      'تیتان',
      'مریخ',
      'زهره',
      'عطارد',
      'مشتری',
      'زحل',
      'اورانوس',
      'نپتون',
      'پلوتو',
      'سیارک',
      'دنباله‌دار',
      'زیست‌پذیر',
      'زیست پذیر',
      'قمر',
      'ماه',
      'جو',
      'سیاره',
    ],
  },
  {
    id: 'cosmic_mysteries',
    labelFa: 'رازها و شواهد تازه (۲۵٪)',
    enLabel: 'Cosmic Mysteries & New Evidence',
    planningRatioPct: 25,
    centralQuestionFa: 'شواهد چه نشان می‌دهند و چه چیزی هنوز نامعلوم است؟',
    enDirective:
      'Focus on open scientific questions, unusual observations, radio signals, new telescope discoveries, competing credible hypotheses, and the scientific search for extraterrestrial life (unknown never equals alien).',
    keywords: [
      'mystery',
      'signal',
      'wow!',
      'wow signal',
      'frb',
      'fast radio burst',
      'anomaly',
      'seti',
      'alien',
      'extraterrestrial',
      'fermi paradox',
      'great filter',
      'dark forest',
      'dyson sphere',
      'kardashev',
      'technosignature',
      'uap',
      'tabby',
      'oumuamua',
      'interstellar object',
      'breakthrough',
      'discovery',
      'unexplained',
      'puzzle',
      'debate',
      'hubble tension',
      'new evidence',
      'james webb anomaly',
      'jwst',
      'james webb',
      'euclid',
      'roman telescope',
      'redshift',
      'early universe',
      'little red dots',
      'سیگنال',
      'راز',
      'ناشناخته',
      'حیات فرازمینی',
      'فرازمینی',
      'بیگانه',
      'کشف جدید',
      'کشف تازه',
      'شواهد',
      'تعارض',
      'معما',
      'پارادوکس فرمی',
      'جیمز وب',
      'تلسکوپ وب',
    ],
  },
];

export const NARRATIVE_MODES: readonly NarrativeModeMeta[] = [
  {
    id: 'investigation',
    labelFa: 'تحقیقی (Investigation)',
    enLabel: 'Investigation Mode',
    shortHintFa: 'برای پرسش‌های باز، داده‌های متعارض و جست‌وجوی حیات',
    enDirective:
      'Observation → Precise Question → Credible Explanations (only genuinely competing ones) → Evidence Evaluation (data limits, error bars) → Conclusion & Remaining Uncertainty.',
  },
  {
    id: 'mechanism_scale',
    labelFa: 'مکانیزم و مقیاس',
    enLabel: 'Mechanism & Scale Mode',
    shortHintFa: 'برای پدیده‌های شناخته‌شده — بدون فرضیه رقیب ساختگی',
    enDirective:
      'Focus on physical mechanism, concrete scale comparisons, and surprising implications, grounded in the key observation or measurement that established it. Do NOT invent fake competing hypotheses or artificial suspense.',
  },
];

export const PRODUCTION_LEVELS: readonly ProductionLevelMeta[] = [
  {
    id: 'standard',
    labelFa: 'Standard (پیش‌فرض)',
    enLabel: 'Standard Production',
    shortHintFa: 'ترکیب متعادل فوتیج واقعی، نمودار و انیمیشن ۲D قابل‌استفاده مجدد',
    enDirective:
      'Default balanced scope: mix real telescope/mission footage, crisp data charts, and reusable 2D Cavalry motion-graphic templates. Keep visual cues practical for a solo creator.',
  },
  {
    id: 'signature',
    labelFa: 'Signature (شاخص)',
    enLabel: 'Signature Production',
    shortHintFa: 'پژوهش عمیق‌تر + چند صحنه اختصاصی برجسته ۲D',
    enDirective:
      'Flagship scope: deeper primary-source synthesis and 3–5 memorable bespoke 2D Cavalry/Natron hero explanation sequences alongside real evidence.',
  },
  {
    id: 'discovery_update',
    labelFa: 'Discovery Update',
    enLabel: 'Discovery Update',
    shortHintFa: 'توضیح سریع کشف تازه با همان استاندارد دقیق علمی',
    enDirective:
      'Fast-turnaround fresh discovery update: lean, focused visual plan around one core question and clean evidence charts — zero compromise on scientific accuracy or uncertainty caveats.',
  },
];

export const TIMELY_DISCOVERY_RE =
  /\b(202[4-9]|20[3-9]\d|breaking|just announced|just discovered|new discovery|preprint|arxiv|this week|latest jwst|latest observation)\b|کشف\s*تازه|خبر\s*جدید|پری[\s‌]*پرینت/i;

export const INANIMATE_TRAGEDY_CONTEXT_RE =
  /\b(?:columbia\s+(?:university|college|river|pictures|basin|plateau)|(?:british|district\s+of)\s+columbia|challenger\s+(?:deep|expedition)|a\s+challenger\s+to\b|dead\s+(?:system|planet|moon|star|world|zone|core|silence|giveaway|end|weight|battery|signal|space|rock|ice|galaxy|nebula|atmosphere|orbit|surface|ocean|magnetic\s+field|interior|volcano|crater)|(?:stars?|sun|planets?|moons?|mars|venus|mercury|jupiter|saturn|uranus|neptune|pluto|galax(?:y|ies)|cores?|magnetic\s+fields?|rovers?|probes?|telescopes?|spacecraft|batter(?:y|ies)|missions?|signals?|dynamos?|cassini|voyager|kepler|spitzer|herschel|galileo|huygens|rosetta|messenger|juno|insight|opportunity|spirit|supernovas?|hypernovas?|kilonovas?|novas?)\s+(?:has\s+|have\s+|had\s+|eventually\s+|finally\s+)?died\b|(?:stars?|stellar|supernova|hypernova|kilonova|nova|cosmic|solar|gamma[-\s]?ray|magnetar|pulsar|big\s+bang)\s+(?:explosions?|blasts?|death)\b)/gi;

export const SENSITIVE_TRAGEDY_GUARD_RE =
  /\b(apollo 1|challenger|columbia|disaster|tragedy|fatal|crew lost|lost their lives|loss of life|lose their lives|perish|victims|memorial|mourning|death toll|died|extinction)\b|فاجعه|مرگ|کشته‌شد|انقراض/i;

export function hasSensitiveTragedyContext(text: string): boolean {
  if (!text || !text.trim()) return false;
  const sanitized = text.replace(INANIMATE_TRAGEDY_CONTEXT_RE, 'cosmic astrophysics context');
  return SENSITIVE_TRAGEDY_GUARD_RE.test(sanitized);
}

export const ESA_WEBB_LICENSE_GUARD_RE =
  /\b(esa\/webb|esa-webb|esawebb|euclid|juice|ariel|gaia|cc by-sa 3\.0 igo)\b|esawebb\.org|esa\.int|\besa\s+(?:image|imagery|photo|video|footage|credit|attribution|license|cc\s*by)\b/i;

export interface PillarDetectionResult {
  id: ResolvedChannelPillarId;
  confidence: 'high' | 'medium' | 'low';
  score: number;
  matchedTerms: string[];
  tied: boolean;
}

const PERSIAN_CHAR_RE = /[\u0600-\u06FF]/;
const ASCII_TOKEN_RE = /^[a-z0-9\s.'!-]+$/i;

const COMPOUND_SPACE_ALIASES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bblackholes?\b/gi, 'black hole'],
  [/\bdarkmatter\b/gi, 'dark matter'],
  [/\bdarkenergy\b/gi, 'dark energy'],
  [/\bneutronstars?\b/gi, 'neutron star'],
  [/\bwhitedwarfs?\b/gi, 'white dwarf'],
  [/\bredgiants?\b/gi, 'red giant'],
  [/\bbrowndwarfs?\b/gi, 'brown dwarf'],
  [/\beventhorizons?\b/gi, 'event horizon'],
  [/\bbigbang\b/gi, 'big bang'],
  [/\bwormholes?\b/gi, 'wormhole'],
  [/\bgammarays?\b/gi, 'gamma ray'],
  [/\blightspeed\b/gi, 'light speed'],
  [/\blightyears?\b/gi, 'light year'],
  [/\bcosmicweb\b/gi, 'cosmic web'],
  [/\bspacetimes?\b/gi, 'spacetime'],
  [/\bsolarsystem\b/gi, 'solar system'],
  [/\bmilkyway\b/gi, 'milky way'],
  [/\boceanworlds?\b/gi, 'ocean world'],
  [/\bsubsurfaceoceans?\b/gi, 'subsurface ocean'],
  [/\bradiobursts?\b/gi, 'fast radio burst'],
  [/\bjameswebb\b/gi, 'james webb jwst'],
  [/\bsagittariusa\*?\b/gi, 'sagittarius a'],
  [/\bton618\b/gi, 'ton 618'],
  [/\bphoenixa\b/gi, 'phoenix a'],
  [/\bk218b\b/gi, 'k2-18b'],
  [/سیاه[\s\u200c]*چاله/g, 'سیاه‌چاله'],
  [/کرم[\s\u200c]*چاله/g, 'کرم‌چاله'],
  [/ماده[\s\u200c]*تاریک/g, 'ماده تاریک'],
  [/انرژی[\s\u200c]*تاریک/g, 'انرژی تاریک'],
  [/فرا[\s\u200c]*خورشیدی/g, 'فراخورشیدی'],
  [/منظومه[\s\u200c]*شمسی/g, 'منظومه شمسی'],
  [/راه[\s\u200c]*شیری/g, 'راه شیری'],
  [/جیمز[\s\u200c]*وب/g, 'جیمز وب'],
  [/بیگ[\s\u200c]*بنگ/g, 'بیگ بنگ'],
  [/اقیانوس[\s\u200c]*زیر[\s\u200c]*سطحی/g, 'اقیانوس زیرسطحی'],
  [/ستاره[\s\u200c]*نوترونی/g, 'ستاره نوترونی'],
  [/کوتوله[\s\u200c]*سفید/g, 'کوتوله سفید'],
  [/زیست[\s\u200c]*پذیر/g, 'زیست‌پذیر'],
];

/**
 * Normalizes Persian/Arabic characters, hyphens, underscores, ZWNJ, and expands
 * common concatenated space-science terms (e.g. "Blackhole" -> "black hole")
 * so offline matching works reliably across both Pillar detection and Intel matching.
 */
export function expandCompoundSpaceText(text: string): string {
  let out = text
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[_/]+/g, ' ')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .toLowerCase();
  const additions: string[] = [];
  for (const [re, replacement] of COMPOUND_SPACE_ALIASES) {
    if (re.test(out)) {
      additions.push(replacement);
    }
    re.lastIndex = 0;
  }
  if (additions.length > 0) {
    out = `${out} ${additions.join(' ')}`;
  }
  return out;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const AMBIGUOUS_PLANET_NOISE_RE: Readonly<Record<string, RegExp>> = {
  mars: /\b(?:mars\s+bars?|mars\s+inc|mars\s+chocolate|mars\s+candy|mars\s+wrigley|bruno\s+mars|mars\s+food)\b/i,
  saturn:
    /\b(?:saturn\s+(?:car|cars|sedan|suv|vue|ion|aura|sky|dealer|dealership|motor|motors|corporation|auto|gm|used))\b/i,
  jupiter:
    /\b(?:jupiter\s+(?:florida|fl|beach|inlet|island|real\s+estate|homes?|resort|golf|restaurant|clinic|hotel))\b/i,
};
const PLANET_SPACE_CONTEXT_RE =
  /\b(?:planet|moon|orbit|rover|mission|nasa|esa|jwst|telescope|space|solar|atmosphere|ocean|europa|titan|enceladus|ganymede|gas\s+giant|red\s+planet|rings?|spacecraft|probe|flyby|astro|cosmos|galaxy|star)\b/i;

function keywordMatchesText(normalizedText: string, kw: string): boolean {
  const clean = kw.trim().toLowerCase().replace(/-/g, ' ');
  if (!clean) return false;
  if (ASCII_TOKEN_RE.test(clean)) {
    const noiseRe = AMBIGUOUS_PLANET_NOISE_RE[clean];
    if (noiseRe && noiseRe.test(normalizedText) && !PLANET_SPACE_CONTEXT_RE.test(normalizedText)) {
      return false;
    }
    const escaped = escapeRegExp(clean);
    const pluralSuffix =
      clean.length >= 4 && /[a-z]$/.test(clean) && !clean.endsWith('s')
        ? '(?:s|es)?'
        : clean.length >= 4 && clean.endsWith('y')
          ? ''
          : '';
    if (clean.length >= 4 && clean.endsWith('y')) {
      const stem = escapeRegExp(clean.slice(0, -1));
      const pattern = new RegExp(`(?:^|[^a-z0-9])(?:${escaped}|${stem}ies)(?:$|[^a-z0-9])`, 'i');
      return pattern.test(normalizedText);
    }
    const pattern = new RegExp(`(?:^|[^a-z0-9])${escaped}${pluralSuffix}(?:$|[^a-z0-9])`, 'i');
    return pattern.test(normalizedText);
  }
  if (PERSIAN_CHAR_RE.test(clean)) {
    const normalizedKw = clean.replace(/ي/g, 'ی').replace(/ك/g, 'ک');
    const escaped = escapeRegExp(normalizedKw);
    // Guard Persian homonyms: "اروپا" (Europa) must not match "اروپایی" (European),
    // and "مشتری" (Jupiter) must not match "مشتریان"/"مشتری‌ها" (customers).
    const suffixPattern =
      normalizedKw === 'اروپا' || normalizedKw === 'مشتری'
        ? `(?:$|[\\s.,;:!?()\\[\\]"'«»\\-_/\\u200c])`
        : `(?:$|[\\s.,;:!?()\\[\\]"'«»\\-_/\\u200c]|ها|های|هایی|ی|ای|ان|ات)`;
    // Prevent short Persian words like "جو" (atmosphere) from matching inside "نجوم", "وجود", "جستجو".
    const pattern = new RegExp(
      `(?:^|[\\s.,;:!?()\\[\\]"'«»\\-_/\\u200c])${escaped}${suffixPattern}`,
    );
    return pattern.test(normalizedText);
  }
  return normalizedText.includes(clean);
}

export function detectChannelPillarDetailed(text: string): PillarDetectionResult {
  const normalized = expandCompoundSpaceText(text);
  const scores: Record<ResolvedChannelPillarId, number> = {
    defies_expectations: 0,
    worlds_beyond_earth: 0,
    cosmic_mysteries: 0,
  };
  const matches: Record<ResolvedChannelPillarId, string[]> = {
    defies_expectations: [],
    worlds_beyond_earth: [],
    cosmic_mysteries: [],
  };
  for (const pillar of CHANNEL_PILLARS) {
    const seenDisplay = new Set<string>();
    for (const kw of pillar.keywords) {
      if (keywordMatchesText(normalized, kw)) {
        // Avoid double-counting the concatenated alias right alongside its spaced form.
        if (kw === 'blackhole' && seenDisplay.has('black hole')) continue;
        const canonical = kw === 'blackhole' ? 'black hole' : kw;
        if (seenDisplay.has(canonical)) continue;
        seenDisplay.add(canonical);
        scores[pillar.id] += canonical.includes(' ') ? 3 : 2;
        if (matches[pillar.id].length < 4) matches[pillar.id].push(canonical);
      }
    }
  }
  const ranked = CHANNEL_PILLARS.map((p) => ({
    id: p.id,
    score: scores[p.id],
    matchedTerms: matches[p.id],
  })).sort((a, b) => b.score - a.score);

  const top = ranked[0] ?? {
    id: 'defies_expectations' as const,
    score: 0,
    matchedTerms: [],
  };
  const second = ranked[1];
  const tied = top.score > 0 && second !== undefined && Math.abs(second.score - top.score) <= 0.01;
  const confidence: PillarDetectionResult['confidence'] =
    top.score >= 4 && !tied ? 'high' : top.score >= 2 && !tied ? 'medium' : 'low';

  return {
    id: top.score > 0 ? top.id : 'defies_expectations',
    confidence,
    score: top.score,
    matchedTerms: top.matchedTerms,
    tied,
  };
}

export function detectChannelPillar(text: string): ResolvedChannelPillarId {
  return detectChannelPillarDetailed(text).id;
}

export function detectNarrativeMode(
  text: string,
  pillar: ResolvedChannelPillarId,
): ResolvedNarrativeModeId {
  const normalized = expandCompoundSpaceText(text);
  const investigationTriggers = [
    'mystery',
    'anomaly',
    'signal',
    'alien',
    'extraterrestrial',
    'biosignature',
    'technosignature',
    'uap',
    'debunk',
    'debate',
    'conflicting',
    'unexplained',
    'unknown',
    'new evidence',
    'discovery',
    'search for life',
    'frb',
    'oumuamua',
    'k2-18b',
    'hubble tension',
    'fermi paradox',
    'voyager',
    'flyby',
    'reanalysis',
    'disputed',
    'controversy',
    'contested',
    'unresolved',
    'missing',
    'only visited',
    'never went back',
    'why havent we',
    "why haven't we",
    'wrong day',
    'knocked',
    'secret',
    'hidden',
    'puzzle',
    'clue',
    'suspect',
    'راز',
    'سیگنال',
    'حیات فرازمینی',
    'ناشناخته',
    'تعارض',
    'معما',
    'شواهد',
  ];
  const mechanismTriggers = [
    'how',
    'mechanism',
    'scale',
    'size comparison',
    'what happens',
    'black hole',
    'neutron star',
    'white dwarf',
    'supernova',
    'gravity',
    'time dilation',
    'wormhole',
    'event horizon',
    'inside',
    'چگونه',
    'مکانیزم',
    'مقیاس',
    'مقایسه',
    'ساختار',
    'سیاه‌چاله',
  ];
  const invScore = investigationTriggers.filter((kw) => keywordMatchesText(normalized, kw)).length;
  const mechScore = mechanismTriggers.filter((kw) => keywordMatchesText(normalized, kw)).length;
  if (invScore >= 2 || invScore > mechScore) return 'investigation';
  if (pillar === 'cosmic_mysteries' && mechScore <= invScore) return 'investigation';
  return 'mechanism_scale';
}

export function getChannelPillarMeta(id: ResolvedChannelPillarId): ChannelPillarMeta {
  return CHANNEL_PILLARS.find((p) => p.id === id) ?? CHANNEL_PILLARS[0];
}

export function getNarrativeModeMeta(id: ResolvedNarrativeModeId): NarrativeModeMeta {
  return NARRATIVE_MODES.find((m) => m.id === id) ?? NARRATIVE_MODES[1];
}

export function getProductionLevelMeta(id: ProductionLevelChoice): ProductionLevelMeta {
  if (id === 'auto') return PRODUCTION_LEVELS[0];
  return PRODUCTION_LEVELS.find((l) => l.id === id) ?? PRODUCTION_LEVELS[0];
}

// CosyVoice 3 Master v4.0 (23 Dec 2026) — Exact runtime settings & verbatim ready-to-copy instructions
export const COSYVOICE_META = {
  version: 'v4.0 (23 Dec 2026)',
  runtime: 'Fun-CosyVoice3-0.5B-2512 | GGUF Q5_K_M | cosyvoice.cpp v0.2.1',
  speaker: 'Mohsen',
  mode: 'Instruct',
  speed: '1.00x',
  settingsNote:
    'Keep Seed / Temperature / Top-K / Top-P / Win Size / Tau-R / Chunk Tokens fixed during comparisons; Fade In: ON; Text Splitting: ON; Fast Split: keep ON if no pacing/chunk issue; Text Normalization: ON is helpful for numbers, units, and symbols, but verify pronunciation on a real sample before synthesis.',
  goldenRule:
    'Use ONE complete ready-to-copy Instruction per semantic video section. NEVER concatenate multiple full prompts inside Instruction. Place inline local tokens ONLY inside "Text to synthesize", never in "Instruction".',
  verifiedInlineTags: ['[breath]', '[laughter]', '<strong>short key phrase</strong>'] as const,
  testRequiredTokenizerTags: [
    '[quick_breath]',
    '[sigh]',
    '[cough]',
    '[hissing]',
    '[vocalized-noise]',
    '[lipsmack]',
    '[clucking]',
    '[noise]',
    '<laughter>...</laughter>',
  ] as const,
} as const;

export const COSYVOICE_INSTRUCTIONS: readonly CosyVoiceInstructionEntry[] = [
  {
    code: 'A',
    labelFa: 'نریشن پایه (پیش‌فرض)',
    useForFa: 'بدنه اصلی بیشتر ویدئوها',
    useForEn: 'Default narration body',
    enInstruction:
      "Speak in a natural, warm and intelligent science-documentary style, as an informed narrator guiding one curious viewer through the universe. Preserve the selected speaker's identity and natural accent. Use clear connected phrasing, subtle pitch variation and a flexible medium pace shaped by meaning. Sound genuinely interested but composed. Let explanations remain relaxed; reserve emphasis for the key evidence, an important comparison or a real discovery. Vary sentence endings naturally and pause at thought boundaries, not mechanically at every comma. Keep technical terms and numbers clear without over-enunciating. Maintain an evidence-led, trustworthy presence rather than a newsreader, advertisement or constant movie-trailer performance. Read the supplied text faithfully; do not add, remove or rewrite words.",
  },
  {
    code: 'B',
    labelFa: 'شروع کنجکاوانه',
    useForFa: 'قلاب شروع و طرح پرسش تحقیق',
    useForEn: 'Curious opening hook',
    enInstruction:
      'Speak as a curious science-documentary narrator opening an investigation with one interested viewer. Begin with calm focus, then let genuine curiosity grow through the question and the evidence hinted at in the text. Use a natural question contour only for actual questions, connected phrasing and a measured pace. Add one thoughtful pause before the central question or reveal when appropriate. Sound inviting and intellectually engaged, not artificially mysterious. Avoid exaggerated suspense, repeated dramatic endings and generic trailer delivery. Preserve the speaker identity and read the text exactly.',
  },
  {
    code: 'C',
    labelFa: 'شروع پرانرژی باورپذیر',
    useForFa: 'شروع هیجان‌انگیز ولی کنترل‌شده',
    useForEn: 'High controlled-energy opening',
    enInstruction:
      'Deliver the opening with high but controlled excitement, as if the discovery genuinely fascinates you. Build energy in short waves rather than staying at maximum intensity. Use a lively, intelligible pace, natural pitch movement and one clear emphasis on the central discovery. Let the lead-in remain composed so the reveal has contrast. Do not shout, overact, stress every sentence ending or sound like an advertisement. Preserve the speaker identity and read every word faithfully.',
  },
  {
    code: 'D',
    labelFa: 'توضیح علمی و مکانیزم',
    useForFa: 'شواهد، داده‌ها و توضیح سازوکار',
    useForEn: 'Science explainer & evidence',
    enInstruction:
      'Use a clear, relaxed and engaging science-explainer delivery for an intelligent general audience. Explain through vocal phrasing, not classroom stiffness. Keep a steady conversational pace, articulate scientific terms, numbers and units accurately, and group related words into natural phrases. Give light emphasis to cause, mechanism, evidence and result when present in the text. Keep ordinary facts calm and sentence endings simple. Do not dramatize every statement or add explanations not written in the text.',
  },
  {
    code: 'E',
    labelFa: 'مقیاس و عظمت کیهانی',
    useForFa: 'فواصل، ابعاد و مقایسه‌های بزرگ',
    useForEn: 'Cosmic scale & distance',
    enInstruction:
      'Narrate with quiet wonder and a sense of scale. Keep the explanation clear and grounded, allowing important distances, timescales or comparisons to register with a little extra space and emphasis. Use a measured pace, subtle pitch movement and natural pauses after meaningful comparisons. Avoid making every number sound astonishing or turning the passage into an epic trailer. Preserve scientific precision and the selected voice.',
  },
  {
    code: 'F',
    labelFa: 'لحظه کشف و شگفتی',
    useForFa: 'آشکار شدن نتیجه یا داده کلیدی',
    useForEn: 'Discovery reveal moment',
    enInstruction:
      'Begin composed, then convey genuine wonder as the key evidence or discovery arrives. Use a modest increase in energy and pitch on the actual reveal, with a brief natural pause only where it helps the listener absorb the point. Keep the reaction believable and proportionate to the evidence. Avoid forced gasps, constant amazement, huge dramatic endings or added words.',
  },
  {
    code: 'G',
    labelFa: 'راز علمی و پرسش باز',
    useForFa: 'ابهام علمی و توضیح‌های رقیب',
    useForEn: 'Mystery & competing explanations',
    enInstruction:
      'Use a focused investigative tone. Sound curious and thoughtful, guiding the listener through what is known, what is uncertain and which explanations remain possible. Build interest through measured pacing and carefully placed emphasis on the evidence, not through artificial mystery. Do not imply that an unexplained observation proves an extraordinary claim. Keep competing explanations neutral and clear. Preserve the speaker identity and exact wording.',
  },
  {
    code: 'H',
    labelFa: 'تعلیق یا خطر واقعی',
    useForFa: 'بحران یا ریسک علمی واقعی',
    useForEn: 'Real tension & crisis',
    enInstruction:
      'Create controlled tension through phrase length, pacing and restrained intensity. Start measured; increase urgency only as the events or evidence in the text justify it. Use short deliberate pauses before genuinely important information, but keep every word intelligible. Avoid constant whispering, an unnaturally deep voice, horror acting or trailer clichés. Do not exaggerate the danger beyond what the script says.',
  },
  {
    code: 'I',
    labelFa: 'طنز ظریف و هوشمندانه',
    useForFa: 'شوخی کوتاه و به‌جا',
    useForEn: 'Subtle intelligent humor',
    enInstruction:
      'Use a lightly playful, intelligent and understated delivery while remaining a credible science-documentary narrator. Let a genuinely witty line land with subtle timing and a small change in intonation; then return smoothly to the scientific explanation. Do not turn every sentence into a joke, sound childish, mock the science or undermine serious evidence. Humor should feel occasional and earned.',
  },
  {
    code: 'J',
    labelFa: 'شگفتی با لبخند گرم',
    useForFa: 'فکت عجیب اما شیرین',
    useForEn: 'Surprising fact with warm smile',
    enInstruction:
      'Use warm, friendly curiosity with a hint of amused wonder. Keep the tone conversational and clear, as if sharing a surprising but delightful fact. Use gentle pitch variation and light emphasis on the unexpected detail. Avoid exaggerated laughter, childish excitement or a sales-like performance.',
  },
  {
    code: 'K',
    labelFa: 'رد تصور اشتباه',
    useForFa: 'مقایسه و اصلاح باور غلط',
    useForEn: 'Misconception debunk & contrast',
    enInstruction:
      'Use a confident, patient and non-condescending explanatory tone. Clearly distinguish the common assumption from what the evidence actually shows. Give slight emphasis to the contrast, then explain the correction calmly. Avoid sounding smug, argumentative or sensational. Do not ridicule people who hold the misconception.',
  },
  {
    code: 'L',
    labelFa: 'خبر و کشف تازه مستند',
    useForFa: 'تازه علمی بدون هیاهوی زرد',
    useForEn: 'Fresh science news documentary',
    enInstruction:
      'Use a composed, credible science-news documentary style. Sound interested but impartial. Keep a brisk, clear pace, pronounce names and measurements carefully, and distinguish the reported observation from its interpretation. Give emphasis to what is genuinely new, not to unsupported claims. Avoid breaking-news urgency or sensational headlines.',
  },
  {
    code: 'M',
    labelFa: 'مأموریت فضایی و خط زمان',
    useForFa: 'روایت مراحل یک مأموریت',
    useForEn: 'Space mission & timeline',
    enInstruction:
      'Narrate with purposeful forward motion, as a documentary guide following a real mission. Keep the sequence clear, names and technical details precise, and energy gently rising at meaningful milestones. Use natural transitions and avoid sports-commentary excitement unless the text explicitly describes a dramatic event.',
  },
  {
    code: 'N',
    labelFa: 'حیات فرازمینی و زیست‌پذیری',
    useForFa: 'سیارات فراخورشیدی و نشانه‌های حیات',
    useForEn: 'Habitability & search for life',
    enInstruction:
      'Use a curious, scientifically cautious and quietly fascinated tone. Convey the importance of the search while distinguishing habitability, possible biosignatures and confirmed life. Emphasize the evidence and the limits of what it can establish. Avoid implying that a promising environment proves life exists there.',
  },
  {
    code: 'O',
    labelFa: 'سیاه‌چاله و فیزیک دشوار',
    useForFa: 'گرانش، فضا-زمان و فیزیک سنگین',
    useForEn: 'Black holes & hard physics',
    enInstruction:
      'Use a calm, intellectually engaging delivery. Let complex ideas unfold in clear phrase groups, with slightly slower articulation around unfamiliar terms and important distinctions. Sound fascinated by the physics but never mystical or falsely certain. Give the listener time to follow the mechanism without inserting pauses after every technical word.',
  },
  {
    code: 'P',
    labelFa: 'جمع‌بندی متفکرانه',
    useForFa: 'پایان‌بندی علمی و متین',
    useForEn: 'Reflective scientific conclusion',
    enInstruction:
      'Use a warm, reflective science-documentary cadence. Bring the main takeaway into focus with gentle emphasis, then let the final thought land simply and naturally. Keep the ending proportionate to the evidence: no grand claim, forced inspiration or absolute conclusion where uncertainty remains. Do not append a new teaser or extra words unless they are in the supplied text.',
  },
  {
    code: 'Q',
    labelFa: 'پایان باز با پرسش واقعی',
    useForFa: 'خاتمه با سؤال حل‌نشده علمی',
    useForEn: 'Open unanswered-question ending',
    enInstruction:
      'Use a thoughtful, curious ending that leaves the listener considering the genuine unanswered question in the script. Keep the final question clear and natural, with a restrained lift only if it is grammatically a question. Avoid artificial cliffhangers or claims that the next discovery will change everything. Do not invent a question.',
  },
];

export const COSYVOICE_FIX_SNIPPETS: readonly CosyVoiceFixSnippet[] = [
  {
    id: 'monotone',
    issueFa: 'خروجی یکنواخت است',
    enSnippet: 'Use subtle natural pitch variation and vary the rhythm with the meaning.',
  },
  {
    id: 'dramatic-endings',
    issueFa: 'پایان همه جمله‌ها نمایشی است',
    enSnippet:
      'Vary sentence endings naturally; do not stress or dramatize the final word of every sentence.',
  },
  {
    id: 'trailer-like',
    issueFa: 'زیادی شبیه تریلر سینماست',
    enSnippet:
      'Keep the delivery informative and conversational; reserve dramatic emphasis for the actual discovery.',
  },
  {
    id: 'too-many-pauses',
    issueFa: 'مکث‌ها زیاد است',
    enSnippet:
      'Pause at meaningful thought boundaries, not mechanically after every punctuation mark.',
  },
  {
    id: 'choppy',
    issueFa: 'خیلی شمرده و هجایی است',
    enSnippet:
      'Use smooth connected phrasing; keep articulation clear without separating syllables.',
  },
  {
    id: 'too-excited',
    issueFa: 'هیجان بیش از حد است',
    enSnippet:
      'Keep the requested excitement, but let it rise and fall naturally instead of staying at maximum intensity.',
  },
  {
    id: 'unclear-science',
    issueFa: 'نام‌های علمی مبهم خوانده می‌شوند',
    enSnippet:
      'Articulate scientific names, numbers and units carefully while maintaining a natural conversational flow.',
  },
  {
    id: 'exaggerated-ending',
    issueFa: 'پایان‌بندی اغراق‌آمیز است',
    enSnippet:
      'End with a natural cadence that matches the meaning; do not add a grand or absolute-sounding finish.',
  },
];

export const COSYVOICE_SECTION_MAP_EN = [
  'Hook / opening: B or C',
  'Central question / investigation start: B or G',
  'Evidence & data: D or L',
  'Physical mechanism: D or O',
  'Scale & distance: E',
  'Exoplanets / habitability: N',
  'Key discovery: F',
  'Ambiguity / competing explanations: G',
  'Real danger / crisis: H',
  'Brief dry humor: I or J',
  'Reflective conclusion: P',
  'Open ending question: Q',
] as const;

export const TONE_TO_COSYVOICE_CODES: Readonly<
  Record<string, readonly CosyVoiceInstructionCode[]>
> = {
  cinematic: ['B', 'E', 'F', 'P'],
  scientific: ['A', 'D', 'O', 'P'],
  storytelling: ['B', 'G', 'F', 'Q'],
  casual: ['A', 'J', 'I', 'P'],
  news: ['L', 'D', 'M', 'P'],
  mindblowing: ['C', 'E', 'F', 'Q'],
  calm: ['A', 'E', 'O', 'P'],
  debunk: ['K', 'D', 'G', 'P'],
};

export function getCosyVoiceInstruction(code: CosyVoiceInstructionCode): CosyVoiceInstructionEntry {
  return COSYVOICE_INSTRUCTIONS.find((item) => item.code === code) ?? COSYVOICE_INSTRUCTIONS[0];
}

export function extractCosyVoiceCodeLetter(raw?: string): CosyVoiceInstructionCode | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  const explicit = trimmed.match(/COSYVOICE\s+([A-Q])\b/i);
  const sole =
    explicit ??
    trimmed.match(
      /^(?:\*{1,2}|`)?(?:Code\s*[:-]?\s*)?(?:\[\s*|\(\s*)?([A-Q])(?:\s*\]|\s*\))?(?:\*{1,2}|`)?(?:\s*[—–:-].*)?$/i,
    );
  const letter = (sole?.[1] ?? '').toUpperCase();
  if (!letter) return undefined;
  return COSYVOICE_INSTRUCTIONS.find((entry) => entry.code === letter)?.code;
}

export function selectContextCosyVoiceCodes(params: {
  tone: string;
  pillar: ResolvedChannelPillarId;
  narrativeMode: ResolvedNarrativeModeId;
  mode: string;
  isSensitiveTragedy?: boolean;
  lockedOpeningCode?: string;
}): CosyVoiceInstructionCode[] {
  const isSensitiveTragedy = params.isSensitiveTragedy === true;
  const lockedLetter = extractCosyVoiceCodeLetter(params.lockedOpeningCode);
  const safeLockedLetter =
    lockedLetter && !(isSensitiveTragedy && (lockedLetter === 'I' || lockedLetter === 'J'))
      ? lockedLetter
      : undefined;
  const rawBase = (TONE_TO_COSYVOICE_CODES[params.tone] ?? TONE_TO_COSYVOICE_CODES.casual).filter(
    (c) => !(isSensitiveTragedy && (c === 'I' || c === 'J')),
  );
  const safeBase: CosyVoiceInstructionCode[] = rawBase.length > 0 ? rawBase : ['A', 'G', 'P'];
  if (params.mode === 'short') {
    const hookCode: CosyVoiceInstructionCode =
      safeLockedLetter ??
      (params.tone === 'mindblowing' || safeBase.includes('C')
        ? 'C'
        : params.tone === 'scientific' || params.tone === 'casual' || params.tone === 'calm'
          ? 'A'
          : params.tone === 'news'
            ? 'L'
            : params.tone === 'debunk'
              ? 'K'
              : 'B');
    const toneCore: CosyVoiceInstructionCode =
      safeBase.find((c) => c !== hookCode && c !== 'F' && c !== 'P' && c !== 'Q') ?? 'E';
    const contextCore: CosyVoiceInstructionCode =
      params.pillar === 'worlds_beyond_earth'
        ? 'N'
        : params.narrativeMode === 'investigation'
          ? 'G'
          : toneCore;
    return Array.from(new Set<CosyVoiceInstructionCode>([hookCode, toneCore, contextCore, 'F']));
  }

  // Long-form videos ALWAYS preserve a complete vocal arc so Hook (B/C),
  // Discovery (F), and Ending (P/Q) are never evicted by pillar/mode splice/slice:
  //   1. Hook slot (locked opening code or B/C)
  //   2. Core / tone / pillar / narrative-mode slots
  //   3. Discovery / Reveal slot (F)
  //   4. Ending slot (P or Q)
  const hookCode: CosyVoiceInstructionCode =
    safeLockedLetter ?? (safeBase.includes('C') || params.tone === 'mindblowing' ? 'C' : 'B');
  const endingCode: CosyVoiceInstructionCode = safeBase.includes('Q') ? 'Q' : 'P';

  const coreSet = new Set<CosyVoiceInstructionCode>();
  for (const code of safeBase) {
    if (code !== 'B' && code !== 'C' && code !== 'F' && code !== 'P' && code !== 'Q') {
      coreSet.add(code);
    }
  }
  if (params.pillar === 'worlds_beyond_earth') coreSet.add('N');
  if (params.narrativeMode === 'investigation') coreSet.add('G');
  if (params.pillar === 'defies_expectations') coreSet.add('O');
  if (isSensitiveTragedy) {
    coreSet.delete('I');
    coreSet.delete('J');
    if (coreSet.size === 0) coreSet.add('A');
  }

  return Array.from(
    new Set<CosyVoiceInstructionCode>([hookCode, ...Array.from(coreSet), 'F', endingCode]),
  );
}

// Machine-extractable Output Isolation Delimiters — shared by prompt generator & offline AI checker
export const OUTPUT_DELIMITERS = {
  cleanScriptStart: '=== CLEAN_TTS_SCRIPT_START ===',
  cleanScriptEnd: '=== CLEAN_TTS_SCRIPT_END ===',
  cosyTimedScriptStart: '=== COSYVOICE_TIMED_SCRIPT_START ===',
  cosyTimedScriptEnd: '=== COSYVOICE_TIMED_SCRIPT_END ===',
  packagingStart: '=== PACKAGING_AND_HOOKS_START ===',
  packagingEnd: '=== PACKAGING_AND_HOOKS_END ===',
  directorScriptStart: '=== DIRECTOR_SCRIPT_AND_EDIT_CUES_START ===',
  directorScriptEnd: '=== DIRECTOR_SCRIPT_AND_EDIT_CUES_END ===',
  researchSourcesStart: '=== RESEARCH_AND_SOURCES_START ===',
  researchSourcesEnd: '=== RESEARCH_AND_SOURCES_END ===',
} as const;

// SINGLE SOURCE OF TRUTH: shared numeric thresholds + banned patterns used in
// project-prompt.ts (generation rules) and External AI Stage D audit rubric.
export const SHARED_SCRIPT_RULES = {
  targetSentenceWordsMin: 8,
  targetSentenceWordsMax: 16,
  maxSpokenSentenceWords: 22,
  criticalSentenceWords: 30,
  minBurstinessStdDev: 3.2,
  maxConsecutiveSimilarLengthRun: 3,
  similarLengthToleranceWords: 2,
  maxEmDashesPer500Words: 2,
  maxExclamationsPer500Words: 2,
  maxRhetoricalQuestionsPer150Words: 2,
  maxTricolonsPerScript: 3,
  defaultSpeakerWpm: 152,
  minContractionWordsThreshold: 45,
  maxBowTieCloserRatio: 0.45,
  maxRepeatedStarterRatio: 0.35,
  maxStrongTagsPer300Words: 2,
  maxBreathTagsPer300Words: 2,
} as const;

export interface TargetWordBudget {
  min: number;
  max: number;
  labelFa: string;
  targetWordsEn: string;
}

/**
 * Single Source of Truth for script duration word budgets at ~152 WPM.
 * Consumed by project-prompt.ts (generation targets) and External AI Stage D audit rubric.
 */
export const TARGET_WORD_BUDGETS: Readonly<Record<string, TargetWordBudget>> = {
  '8-10m': {
    min: 1200,
    max: 1550,
    labelFa: '۸ تا ۱۰ دقیقه',
    targetWordsEn: '1,200–1,550 spoken words (~152 wpm)',
  },
  '12-15m': {
    min: 1800,
    max: 2300,
    labelFa: '۱۲ تا ۱۵ دقیقه',
    targetWordsEn: '1,800–2,300 spoken words (~152 wpm)',
  },
  '18-25m': {
    min: 2700,
    max: 3800,
    labelFa: '۱۸ تا ۲۵ دقیقه',
    targetWordsEn: '2,700–3,800 spoken words (~152 wpm)',
  },
  '30-45s': {
    min: 75,
    max: 115,
    labelFa: '۳۰ تا ۴۵ ثانیه',
    targetWordsEn: '75–115 spoken words (~152 wpm)',
  },
  '45-60s': {
    min: 115,
    max: 155,
    labelFa: '۴۵ تا ۶۰ ثانیه',
    targetWordsEn: '115–155 spoken words (~152 wpm)',
  },
};

export const SHARED_AI_CLICHE_RULES: readonly ClicheRule[] = [
  {
    id: 'delve',
    label: 'delve',
    regex: /\bdelv(?:e|es|ing|ed)\b/gi,
    replacementEn: 'look closely at / examine / trace',
  },
  {
    id: 'tapestry',
    label: 'tapestry',
    regex: /\btapestries\b|\btapestry\b/gi,
    replacementEn: 'pattern / web / mix',
  },
  {
    id: 'testament-to',
    label: 'testament to',
    regex: /\btestament\s+to\b/gi,
    replacementEn: 'clear sign of / proof of',
  },
  {
    id: 'embark',
    label: 'embark on a journey',
    regex: /\bembark(?:s|ing|ed)?\s+on\s+a\s+journey\b/gi,
    replacementEn: 'follow the evidence / start looking',
  },
  {
    id: 'unlock-secrets',
    label: 'unlock the secrets',
    regex: /\bunlock(?:s|ing|ed)?\s+the\s+secrets?\b/gi,
    replacementEn: 'explain how it works / test what happened',
  },
  {
    id: 'vast-expanse',
    label: 'vast expanse',
    regex: /\bin\s+the\s+vast\s+expanse\b|\bvast\s+expanse\b/gi,
    replacementEn: 'deep space / across light-years',
  },
  {
    id: 'mind-boggling',
    label: 'mind-boggling',
    regex: /\bmind[-\s]boggling\b/gi,
    replacementEn: 'hard to picture / give the actual number',
  },
  {
    id: 'buckle-up',
    label: 'buckle up',
    regex: /\bbuckle\s+up\b/gi,
    replacementEn: 'delete and open straight on the fact',
  },
  {
    id: 'dive-in',
    label: "let's dive in",
    regex: /\blet(?:'s|\s+us)\s+dive\s+in\b/gi,
    replacementEn: 'start immediately with the first clue',
  },
  {
    id: 'game-changer',
    label: 'game-changer',
    regex: /\bgame[-\s]changer\b/gi,
    replacementEn: 'state specifically what changed',
  },
  {
    id: 'realm-dance',
    label: 'realm / cosmic dance / symphony',
    regex: /\b(?:realm\s+of|cosmic\s+dance|symphony\s+of|echoes\s+through\s+time)\b/gi,
    replacementEn: 'name the real physical process',
  },
  {
    id: 'purple-buzzwords',
    label: 'overused AI adjectives (breathtaking / jaw-dropping / paradigm shift / unravel)',
    regex:
      /\b(?:breathtaking|jaw[-\s]dropping|paradigm\s+shift|awe[-\s]inspiring|unravel(?:s|ing|ed)?|enigmatic|relentlessly|seamlessly|intricately)\b/gi,
    replacementEn: 'use plain concrete description tied to real data',
  },
  {
    id: 'stiff-transitions',
    label: 'stiff transitions (furthermore / moreover / additionally / consequently)',
    regex: /\b(?:furthermore|moreover|additionally|consequently|in\s+conclusion)\b/gi,
    replacementEn: 'use natural connectors (so, yet, still, then, and)',
  },
  {
    id: 'changes-everything',
    label: 'changes everything / let that sink in',
    regex:
      /\blet\s+that\s+sink\s+in\b|\b(?:and\s+)?that\s+changes\s+everything\b|\bthis\s+changes\s+everything\b/gi,
    replacementEn: 'The new measurements narrow the possibilities, but do not settle the question.',
  },
  {
    id: 'cosyvoice-cliches',
    label: 'trailer clichés (not all / universe has a secret / shocking truth)',
    regex:
      /\bbut\s+that(?:'s|’s|\s+is)\s+not\s+all\b|\bthe\s+universe\s+has\s+a\s+secret\b|\btruth\s+is\s+more\s+shocking\s+than\s+you\s+think\b|\bbut\s+the\s+biggest\s+mystery\s+is\s+still\s+ahead\b/gi,
    replacementEn: 'state the exact remaining question or real observation directly',
  },
  {
    id: 'filler-openers',
    label:
      "filler openers (in today's world / at its core / here's the kicker / begs the question)",
    regex:
      /\bin\s+today(?:'s|’s)?\s+(?:fast[-\s]paced\s+)?world\b|\bat\s+its\s+core\b|\bhere(?:'s|’s)?\s+the\s+kicker\b|\bin\s+a\s+world\s+where\b|\bit\s+begs\s+the\s+question\b|\bwhat\s+if\s+i\s+told\s+you\b|\bbrace\s+yourself\b/gi,
    replacementEn: 'cut the wind-up and say the fact plainly',
  },
  {
    id: 'contrast-template',
    label: "formula contrast (it's not just X — it's Y / not merely X, but Y / less about X)",
    regex:
      /\b(?:it(?:'s|’s|\s+is)\s+)?not\s+(?:just|merely|simply)\s+[^.!?\n]{2,55}(?:[—–-]|,\s*(?:but|it(?:'s|’s|\s+is)))\s*(?:also\s+)?(?:it(?:'s|’s|\s+is)|a|an|the)?\b|\bnot\s+only\s+[^.!?\n]{2,45},\s*but\s+also\b|\bless\s+about\s+[^.!?\n]{2,40}\s+and\s+more\s+about\b/gi,
    replacementEn: 'say the stronger claim in one direct sentence without antithesis formulas',
  },
  {
    id: 'wp-aisigns-puffery',
    label:
      'WP:AISIGNS puffery (pivotal role / enduring legacy / stands as a testament / intricate interplay)',
    regex:
      /\b(?:stands?\s+as\s+a\s+(?:testament|beacon|reminder)|pivotal\s+role|enduring\s+legacy|serves?\s+as\s+a\s+(?:reminder|testament|catalyst|crucial)|underscore(?:s|d|ing)?\s+the\s+importance|paramount\s+importance|rich\s+tapestry|intricate\s+(?:interplay|dance|web))\b/gi,
    replacementEn: 'state the measurable result or physical mechanism plainly',
  },
  {
    id: 'stock-analogy',
    label: 'stock marble / grain of sand analogy',
    regex:
      /\bsize\s+of\s+a\s+(?:marble|soccer\s+ball)\b|\bgrain\s+of\s+sand\b|\bcosmic\s+neighborhood\b/gi,
    replacementEn: 'use a specific real-world comparison anchored to the actual number',
  },
  {
    id: 'script-meta-crutches',
    label: 'templated pivot crutches (so what does this actually mean / where it gets even)',
    regex:
      /\bso\s+what\s+does\s+this\s+actually\s+mean\b|\band\s+here(?:'s|’s|\s+is)\s+where\s+it\s+gets\s+even\b|\bthink\s+about\s+that\s+for\s+a\s+second\b/gi,
    replacementEn: 'move directly into the next concrete beat or data limit',
  },
  {
    id: 'youtube-ai-slop-tropes',
    label:
      "YouTube-AI tropes (imagine a world / here's the truth / rewrite the textbooks / only scratching the surface)",
    regex:
      /\bimagine\s+a\s+world\b|\bhere(?:'s|’s|\s+is)\s+the\s+truth(?:\s+nobody\s+talks\s+about)?\b|\brewrite(?:s|ing)?\s+the\s+textbooks\b|\bonly\s+scratching\s+the\s+surface\b|\bleaving\s+(?:humanity|scientists|astronomers)\s+speechless\b|\blike\s+nothing\s+we(?:'ve|’ve|\s+have)\s+ever\s+seen\b|\bsounds?\s+crazy,?\s+right\?|\bwatch\s+what\s+happens\s+next\b|\bfor\s+millions\s+of\s+years,?\s+these\b/gi,
    replacementEn: 'open with the concrete observation, measurement, or team result instead',
  },
  {
    id: 'triple-negation-trailer',
    label: 'trailer cadence (Not X. Not Y. Just Z. / Stack of No’s)',
    regex:
      /\bnot\s+(?:a|an|the)?\s*[a-z]{2,20}\.\s+not\s+(?:a|an|the)?\s*[a-z]{2,20}\.\s+(?:just|only)\b|\bno\s+[a-z][a-z'’ -]{1,28}\.\s+no\s+[a-z][a-z'’ -]{1,28}\.(?:\s+no\s+[a-z][a-z'’ -]{1,28}\.)?\s+(?:just|only)\b/gi,
    replacementEn: 'state directly what the object or signal actually is',
  },
  {
    id: 'sentence-split-negative-parallelism',
    label: 'sentence-split negative parallelism ("It is not just X. It is Y.")',
    regex:
      /\b(?:it(?:'s|’s|\s+is)|this(?:'s|’s|\s+is)|that(?:'s|’s|\s+is))\s+not\s+(?:just|merely|simply|only)\s+[^.!?\n]{2,70}[.!?]\s+(?:it(?:'s|’s|\s+is)|this(?:'s|’s|\s+is)|that(?:'s|’s|\s+is))\s+/gi,
    replacementEn: 'state the stronger claim once directly without a two-sentence contrast formula',
  },
  {
    id: 'evolving-arc-template',
    label: 'formulaic transition ("what starts as X quickly evolves/turns into Y")',
    regex:
      /\bwhat\s+(?:starts?|began|begins?)\s+as\s+[^.!?\n]{2,60}\s+(?:quickly|soon|ultimately|eventually|rapidly)\s+(?:evolves?|turns?|becomes?|grows?|shifts?)\s+into\b/gi,
    replacementEn: 'state the physical progression or finding step by step without formula framing',
  },
  {
    id: 'quiet-reshaping-puffery',
    label: 'WP:AISIGNS puffery ("quietly/silently reshaped" / "stands as a quiet triumph")',
    regex:
      /\b(?:quietly|silently)\s+(?:reshap(?:e|es|ed|ing)|rewrot(?:e)|rewriting|redefin(?:e|es|ed|ing)|transform(?:s|ed|ing)?)\b|\bstands?\s+as\s+a\s+(?:[a-z]+\s+)?(?:testament|triumph|milestone|monument|beacon|reminder)\b/gi,
    replacementEn: 'describe the specific measurable result plainly',
  },
  {
    id: 'here-is-the-thing',
    label: 'crutch opener / closer ("here is the thing" / "one unavoidable truth")',
    regex:
      /\bhere(?:'s|’s|\s+is)\s+the\s+(?:thing|catch|twist)\b|\bleaving\s+us\s+with\s+(?:one|a\s+single)\s+(?:unavoidable|inescapable|clear|simple)\s+(?:truth|question|conclusion|fact)\b/gi,
    replacementEn: 'move directly into the next clue, limit, or open scientific question',
  },
];

export const FALSE_AGENCY_PATTERNS: readonly RegExp[] = [
  /\bthe\s+(?:data|paper|study|universe|math|equation|evidence|model|spectrum|signal|starlight|light|gravity|space|cosmos)\s+(?:refuses?|wants?|decides?|whispers?|screams?|tells?\s+us\s+a\s+story|demands?|chooses?|knows?|remembers?)\b/gi,
  /\b(?:the\s+)?(?:data|paper|study|universe|math|equation|evidence|model|spectrum|signal|starlight|light|gravity|space|cosmos)\s+(?:[a-z]+\s+){0,2}(?:whispering|screaming|refusing|deciding|demanding|waiting|remembering|telling\s+us)\b/gi,
  /\bhistory\s+remembers\b|\bnature\s+refuses\b|\bphysics\s+demands\b/gi,
];

export const INFLATED_ING_TAIL_RE =
  /,\s+(?:highlighting|underscoring|marking|showcasing|revealing|signaling|cementing|illustrating|emphasizing)\s+(?:a|an|the|its|their|our)\s+(?:pivotal|crucial|major|new|remarkable|profound|fundamental|groundbreaking|historic|key|broader)\b/gi;

export const EPISTEMIC_OVERCLAIM_RE =
  /\b(?:(?:100%|100\s+percent|one\s+hundred\s+percent)\s+(?:certain|confirmed|proven|sure)|proves?\s+beyond\s+(?:a|any)\s+(?:shadow\s+of\s+a\s+)?doubt|definitely\s+(?:aliens?|life|caused\s+by\s+aliens?|proves?)|confirmed\s+(?:extraterrestrial\s+)?aliens?|every\s+scientist\s+agrees|undeniably\s+proves?|conclusively\s+proves?|irrefutable\s+proof|scientifically\s+proven\s+fact\s+that|know\s+for\s+sure|zero\s+doubts?\s+left|no\s+doubt(?:s)?\s+(?:at\s+all|anywhere)|there\s+(?:is|are)\s+no\s+doubts?\b|undoubtedly\s+(?:proves?|confirms?|means?|aliens?|life)|proves?\s+(?:that\s+)?(?:alien\s+)?life\s+exists|proves?\s+once\s+and\s+for\s+all|undisputed\s+fact|settled\s+science|case\s+closed|impossible\s+to\s+be\s+wrong|completely\s+disproven|debunked\s+forever|guaranteed\s+to\s+(?:be|happen|mean|prove))\b|,\s*period\./gi;

export const STAGING_AND_VAGUE_ATTRIBUTION_RE =
  /\b(?:experts?\s+agree|many\s+scientists\s+believe|some\s+scientists\s+say|it\s+is\s+widely\s+believed|i(?:'m|’m|\s+am)\s+not\s+saying\s+[^.!?\n]{2,50}\bbut\b)\b/gi;

export const BOW_TIE_CLOSER_RE =
  /\b(?:in\s+the\s+end|ultimately|all\s+of\s+this\s+shows|and\s+that(?:'s|’s|\s+is)\s+why|this\s+is\s+what\s+makes|only\s+time\s+will\s+tell|one\s+thing\s+is\s+(?:clear|certain)|it\s+reminds\s+us\s+that|the\s+answer\s+lies\s+in|leaving\s+us\s+with)\b/i;

export const FILLER_DISFLUENCY_RE = /\b(?:um+|uh+|er+|ah+|hmm+)\b/gi;

export const CONTRACTION_RE =
  /\b(?:it's|it’s|don't|don’t|doesn't|doesn’t|didn't|didn’t|we're|we’re|they're|they’re|you're|you’re|there're|there’re|that's|that’s|what's|what’s|who's|who’s|here's|here’s|there's|there’s|can't|can’t|won't|won’t|couldn't|couldn’t|wouldn't|wouldn’t|shouldn't|shouldn’t|isn't|isn’t|aren't|aren’t|wasn't|wasn’t|weren't|weren’t|haven't|haven’t|hasn't|hasn’t|i'm|i’m|i've|i’ve|we've|we’ve|you've|you’ve|i'd|i’d|it'd|it’d|he'd|he’d|she'd|she’d|they'd|they’d|you'd|you’d|we'd|we’d|that'll|that’ll|there'll|there’ll|they'll|they’ll|we'll|we’ll|you'll|you’ll|it'll|it’ll)\b/gi;

export const CHANNEL_VOICE_ANCHOR_EN = [
  '### Voice Anchor (1 Original Calibration Passage — Match Rhythm & Reasoning, NEVER Topic/Wording)',
  "> Most people picture Saturn's tiny moon Enceladus as a dead, frozen marble. Nothing should move out there. Then, in 2005, NASA's Cassini spacecraft spotted magnetic field lines bending around its south pole. Cameras looked back and caught plumes of ice crystals shooting hundreds of kilometers into space. At first, cracked frost seemed enough to explain it. But Cassini flew straight through that spray and sampled sodium salts, tiny silica grains, and simple carbon molecules. Silica at that temperature points to hot rock meeting liquid water below the crust. Therefore, a moon narrower than Arizona hides a restless ocean in the dark. That doesn't prove anything lives down there. Cassini only caught the chemistry, leaving the deeper question open: what's kept that seafloor warm for billions of years?",
].join('\n');

export function buildOptimizedChannelIdentityMasterText(params: {
  pillar: ResolvedChannelPillarId;
  narrativeMode: ResolvedNarrativeModeId;
  productionLevel: ProductionLevelId;
  includeTopicGate?: boolean;
  isSensitiveTragedy?: boolean;
}): string {
  const pillarMeta = getChannelPillarMeta(params.pillar);
  const modeMeta = getNarrativeModeMeta(params.narrativeMode);
  const levelMeta = getProductionLevelMeta(params.productionLevel);
  const includeTopicGate = params.includeTopicGate !== false;
  const isSensitiveTragedy = params.isSensitiveTragedy === true;
  return [
    '## MASTER REFERENCE 1 — CHANNEL IDENTITY & EDITORIAL DNA (V2.1 — FULL OPTIMIZED)',
    `**HOW TO USE THIS REFERENCE:** Write **Investigative Space-Science Entertainment** (\`Show How We Know\`) — Scientific at Its Core, Cinematic in Experience, ${isSensitiveTragedy ? 'Sober & Respectful (ZERO playfulness or humor in this tragic episode)' : 'Playful When Appropriate'}; never a dry lecture. Follow \`Wonder -> Question -> Evidence -> Discovery / Explanation -> Understanding\`, ground claims with everyday analogies, and separate \`What We Know | What It Means | What We Still Don't Know\`.`,
    '',
    `- **Identity & Promise:** ${CHANNEL_IDENTITY.workingName} | **Niche:** ${CHANNEL_IDENTITY.niche} | **Signature:** **${CHANNEL_IDENTITY.editorialRule}** | **Promise:** ${CHANNEL_IDENTITY.promise} | Off-camera narrator guide (no visual host/mascot).`,
    `- **Values & Voice:** ${CHANNEL_IDENTITY.coreValues.join(', ')} (+ **${CHANNEL_IDENTITY.epistemicStandard}**). Smart-friend warmth — curious, clear, never childish, hypey, or academic. Never clone **Kurzgesagt**, **Astrum**, **SEA**, **PBS Space Time**, **Melodysheep**, **Cool Worlds**, or **Anton Petrov**.`,
    `- **Audience & Boundaries:** Global curious non-specialists (family-safe, \`Broad Appeal, Intellectual Depth\`). **IN:** astrophysics, anomalies, black holes, stars, galaxies, exoplanets/moons/oceans/habitability, open mysteries. **OUT:** routine news, standalone hardware, non-cosmic physics, kids lessons, clickbait/conspiracy/UFO-belief. ${CHANNEL_IDENTITY.uapBoundary}`,
    `- **Channel-Wide Portfolio Context (Catalog Only; Pillars != Playlists):** P1 Defies Expectations (~40%) · P2 Worlds Beyond Earth (~35%) · P3 Cosmic Mysteries (~25%) | ~75% evergreen / ~25% timely across all uploads.`,
    '',
    "### This Single Video's Active Brief",
    `- **Pillar:** **${pillarMeta.enLabel}** — ${pillarMeta.enDirective}`,
    `- **Mode:** **${modeMeta.enLabel}** — ${modeMeta.enDirective} *(Flexible, not a factory template; no fake competing hypotheses.)*`,
    `- **Scope:** **${levelMeta.enLabel}** — ${levelMeta.enDirective} *(Pilot #1 = Standard; equal rigor across tiers.)*`,
    `- **Evidence & Sources:** Priority: peer-reviewed/raw data > NASA/ESA/JPL/STScI/ESO/SETI/university > mission brief > science media (context only).`,
    `- **2D Visuals & Humor:** 3 visual languages — Evidence (real footage/data), Explanation (custom 2D vector diagrams/scale/cutaways via Cavalry/Natron/Affinity/Filmora/Audacity/Shutter Encoder/HandBrake — NO 3D dependency), Cinematic Reconstruction. No fixed footage ratio; NO fixed color palette; TV-readable overlays (non-spoken): ${CHANNEL_IDENTITY.evidenceOverlays.map((t) => `\`[${t}]\``).join(', ')}. **Humor:** ${isSensitiveTragedy ? 'ZERO wit, humor, jokes, or sarcastic asides in this tragic episode.' : 'Gentle, earned wit only (NO fixed joke quota; NEVER mock people or joke in tragic topics).'}`,
    `- **Ledger, Licensing & Policy:** **11-item Claim–Evidence Ledger** for core claims/title promises/disputes. Per-asset **Asset & License Log** mandatory. **ESA general terms exclude commercial/entertainment use** unless \`CC BY-SA 3.0 IGO\`; **ESA/Webb** \`CC BY 4.0\` requires visible on-screen/end-credit attribution (description alone insufficient; excludes logos/music/code/persons). Verify current commercial TTS/music plans, live **Inauthentic Content**, **Altered/Synthetic Content** disclosure, and **EDSA** framing (embedded notes = starting baselines only; always follow today's verified rules). **Pre-Publish QC:** ~3 min listener feedback check + 10–15 min continuous voice check, native English editor review, Natron export check. Error protocol: re-verify, update description + pinned comment, trim/re-upload if core claim breaks.`,
    ...(!includeTopicGate ? ['', CHANNEL_VOICE_ANCHOR_EN] : []),
    ...(includeTopicGate
      ? [
          '',
          '### 100-Point Topic Selection Gate (+ Vetoes)',
          '- Evidence **25**, Curiosity **20**, Storytelling **20**, Fresh Angle/`Show How We Know` **10**, 2D Visuals **10**, Evergreen/Timeliness **10**, Capacity **5** (80–100 priority; 70–79 sharpen; <70 defer). Weak evidence/clickbait = VETO. Pilot: 5/4/3 across P1/P2/P3.',
        ]
      : []),
  ].join('\n');
}

export function buildOptimizedCosyVoiceMasterText(
  activeCodes?: readonly CosyVoiceInstructionCode[],
  options?: { includeFixes?: boolean; isSensitiveTragedy?: boolean },
): string {
  const hasFilter = Array.isArray(activeCodes) && activeCodes.length > 0;
  const includeFixes = options?.includeFixes !== false;
  const isSensitiveTragedy = options?.isSensitiveTragedy === true;
  const activeSet = hasFilter ? new Set<CosyVoiceInstructionCode>(activeCodes) : null;
  const instructionLines = COSYVOICE_INSTRUCTIONS.map((e) => {
    if (isSensitiveTragedy && (e.code === 'I' || e.code === 'J')) {
      return `- **[COSYVOICE ${e.code} — AVOID IN TRAGIC EPISODES]:** Do NOT use humor, playful tone, or warm amused smile in tragic/fatal episodes; use sober, respectful delivery (\`A\`, \`G\`, \`M\`, or \`O\`) instead.`;
    }
    if (!activeSet || activeSet.has(e.code)) {
      return `- **[COSYVOICE ${e.code} — ${e.useForEn}]:** ${e.enInstruction}`;
    }
    const firstSentence = e.enInstruction.split(/\.\s/)[0]?.replace(/\.$/, '') ?? e.useForEn;
    return `- **[COSYVOICE ${e.code} — ${e.useForEn}]:** ${firstSentence}.`;
  });
  return [
    `## MASTER REFERENCE 2 — COSYVOICE 3 VOICE-DELIVERY MASTER (${COSYVOICE_META.version} — ${hasFilter ? 'ACTIVE VERBATIM + A–Q INDEX' : 'FULL A–Q'})`,
    hasFilter
      ? '**HOW TO USE:** Pick ONE code (`A`–`Q`) per semantic section in `cosyvoice_production_script.txt`. Copy full verbatim text for active codes below into `Instruction:`; for summary-only codes, write `Instruction: [COSYVOICE X]` (auto-expanded before export/audit; never concatenate two).'
      : '**HOW TO USE:** Pick ONE code (`A`–`Q`) per semantic section in `cosyvoice_production_script.txt` and copy its instruction **VERBATIM** into `Instruction:` (never code letters alone; never concatenate two).',
    `- **Runtime:** \`${COSYVOICE_META.runtime}\` | Speaker: \`${COSYVOICE_META.speaker}\` | Mode: \`${COSYVOICE_META.mode}\` | Speed: \`${COSYVOICE_META.speed}\``,
    `- **Settings & Pre-Publish Check:** ${COSYVOICE_META.settingsNote} Audit **first 45s first** (highest retention lever), then ~3 min listener check + 10–15m fatigue test.`,
    `- **Golden Rule:** ${COSYVOICE_META.goldenRule}`,
    "- **Narrator Signature:** One calm, curious off-camera science-documentary guide speaking naturally to one viewer with contractions (`it's`, `we're`, `that's`, `doesn't`) and varied sentence endings.",
    '- **Cliché Swaps:** *"This changes everything"* -> *"The new measurements narrow the possibilities, but do not settle the question."* | *"But that\'s not all"* -> state the next clue directly | *"Biggest mystery ahead"* -> name the question | *"Universe has a secret"* -> name the observation.',
    isSensitiveTragedy
      ? '- **Inline Tags (`Text to synthesize` ONLY):** **NEVER write `[PAUSE]`**. **TRAGIC TOPIC OVERRIDE: ZERO `[laughter]`, `<laughter>`, or dry wit anywhere in this episode.** Respect the **3-layer compatibility gap** (paper vs. Python tokenizer vs. quantized GGUF/C++ `cosyvoice.cpp v0.2.1`). Baseline-tested (verify locally): `[breath]`, balanced `<strong>2–5 words</strong>` (max 1–2 per ~300w). Tokenizer tags requiring local GGUF/C++ test BEFORE production: `[quick_breath]`, `[sigh]`, `[cough]`, `[hissing]`, `[vocalized-noise]`, `[lipsmack]`, `[clucking]`, `[noise]`. Do NOT concatenate the 35 supplementary style notes into `Instruction:`.'
      : '- **Inline Tags (`Text to synthesize` ONLY):** **NEVER write `[PAUSE]`**. Respect the **3-layer compatibility gap** (paper vs. Python tokenizer vs. quantized GGUF/C++ `cosyvoice.cpp v0.2.1`). Baseline-tested (verify locally): `[breath]`, `[laughter]` (no tragedy), balanced `<strong>2–5 words</strong>` (max 1–2 per ~300w). Tokenizer tags requiring local GGUF/C++ test BEFORE production: `[quick_breath]`, `[sigh]`, `[cough]`, `[hissing]`, `[vocalized-noise]`, `[lipsmack]`, `[clucking]`, `[noise]`, `<laughter>...</laughter>`. Do NOT concatenate the 35 supplementary style notes into `Instruction:`.',
    '',
    '### Section-to-Code Map',
    ...COSYVOICE_SECTION_MAP_EN.map((line) => `- ${line}`),
    '',
    '### Verbatim Instruction Library (A–Q)',
    ...instructionLines,
    ...(includeFixes
      ? [
          '',
          '### One-Line Audio Fixes (append ONE only for a real synthesis flaw)',
          ...COSYVOICE_FIX_SNIPPETS.map((f) => `- \`${f.id}\`: ${f.enSnippet}`),
        ]
      : []),
    '',
    '- **Disclosure Note:** Self-voice clone + stylized 2D graphics normally need no AI disclosure (verify current Studio exceptions on sensitive topics/C2PA live); realistic synthetic scenes, altered real footage, simulated real-person speech, or prominent AI-generated music DO require disclosure.',
  ].join('\n');
}

export function buildCosyVoiceCodeMenuText(options?: { isSensitiveTragedy?: boolean }): string {
  const isSensitiveTragedy = options?.isSensitiveTragedy === true;
  return [
    `### CosyVoice 3 Code Menu (${COSYVOICE_META.version} — Pick EXACTLY ONE Code A–Q)`,
    '- Choose strictly from the 17 codes below (never invent `R–Z` or combine two codes):',
    ...COSYVOICE_INSTRUCTIONS.map((e) => {
      if (isSensitiveTragedy && (e.code === 'I' || e.code === 'J')) {
        return `  - \`[COSYVOICE ${e.code}]\` — **AVOID IN TRAGIC EPISODES:** Do NOT pick humor, playful tone, or warm amused smile for tragic/fatal episodes; use sober, respectful codes (\`A\`, \`G\`, \`M\`, or \`O\`).`;
      }
      const firstSentence = e.enInstruction.split(/\.\s/)[0]?.replace(/\.$/, '') ?? '';
      return `  - \`[COSYVOICE ${e.code}]\` — **${e.useForEn}:** ${firstSentence}.`;
    }),
  ].join('\n');
}

export function buildCompactChannelIdentityMasterText(params: {
  pillar: ResolvedChannelPillarId;
  narrativeMode: ResolvedNarrativeModeId;
  productionLevel: ProductionLevelId;
  isSensitiveTragedy?: boolean;
}): string {
  const pillarMeta = getChannelPillarMeta(params.pillar);
  const modeMeta = getNarrativeModeMeta(params.narrativeMode);
  const levelMeta = getProductionLevelMeta(params.productionLevel);
  const isSensitiveTragedy = params.isSensitiveTragedy === true;
  return [
    '## MASTER REFERENCE 1 — CHANNEL IDENTITY & EDITORIAL DNA (V2.1 — COMPACT CORE)',
    `**HOW TO USE THIS REFERENCE:** ${CHANNEL_IDENTITY.niche} — **${CHANNEL_IDENTITY.positioning}** (\`${CHANNEL_IDENTITY.editorialRule}\`) — Scientific at Its Core, Cinematic in Experience, ${isSensitiveTragedy ? 'Sober & Respectful (ZERO playfulness or humor in this tragic episode)' : 'Playful When Appropriate'}; never a textbook or internal-label dump.`,
    `- **Identity & Boundaries:** ${CHANNEL_IDENTITY.workingName} | ${CHANNEL_IDENTITY.promise} | Audience: global curious non-specialists (family-safe, NO mascot, NO clickbait/conspiracy/UFO-belief/routine news; UAP physics-only). Never clone Kurzgesagt, Astrum, SEA, PBS Space Time, Melodysheep, Cool Worlds, or Anton Petrov.`,
    `- **Channel-Wide Portfolio Context (~75% evergreen / ~25% timely across ALL uploads, NOT per video) & This Single Video's Active Brief:** Pillar **${pillarMeta.enLabel}** (${pillarMeta.enDirective}) · Mode **${modeMeta.enLabel}** · Scope **${levelMeta.enLabel}**. Values: ${CHANNEL_IDENTITY.coreValues.join(', ')} + **${CHANNEL_IDENTITY.epistemicStandard}**. ${isSensitiveTragedy ? 'ZERO wit, humor, or jokes in this tragic episode.' : 'Dry earned wit only (zero fixed quota; NEVER in tragedy).'}`,
    `- **Arc & Sources:** ${CHANNEL_IDENTITY.narrativeArc.join(' -> ')} | Separate **${CHANNEL_IDENTITY.epistemicLayers.join(' | ')}**. Priority: peer-reviewed/raw > NASA/ESA/JPL/STScI/ESO/SETI > mission brief > news context only.`,
    `- **2D Visuals & Licensing:** Cinematic + 2D animation (DO NOT lock a fixed color palette; overlays: ${CHANNEL_IDENTITY.evidenceOverlays.map((t) => `\`[${t}]\``).join(', ')}). **ESA general terms exclude commercial/entertainment use without permission unless \`CC BY-SA 3.0 IGO\`**; **ESA/Webb \`CC BY 4.0\`** needs visible on-screen/end-credit attribution (excludes logos/music/code/identifiable persons).`,
    `- **Live Policy/SEO:** Verify **Inauthentic Content** (noun-swap test), **Altered/Synthetic Content** disclosure, **EDSA**, commercial TTS/music & live YouTube SEO before upload (embedded notes = starting baselines only; follow today's verified rules).`,
  ].join('\n');
}

export function buildCompactCosyVoiceMasterText(
  activeCodes: readonly CosyVoiceInstructionCode[],
  options?: { isSensitiveTragedy?: boolean },
): string {
  const isSensitiveTragedy = options?.isSensitiveTragedy === true;
  const chosen = COSYVOICE_INSTRUCTIONS.filter(
    (i) =>
      activeCodes.includes(i.code) && !(isSensitiveTragedy && (i.code === 'I' || i.code === 'J')),
  );
  const fallback = chosen.length > 0 ? chosen : COSYVOICE_INSTRUCTIONS.slice(0, 4);
  const chosenSet = new Set(fallback.map((e) => e.code));
  const otherSummary = COSYVOICE_INSTRUCTIONS.filter((e) => !chosenSet.has(e.code))
    .map((e) =>
      isSensitiveTragedy && (e.code === 'I' || e.code === 'J')
        ? `${e.code}=AVOID in tragic episodes`
        : `${e.code}=${e.useForEn}`,
    )
    .join('; ');
  const testTags = isSensitiveTragedy
    ? COSYVOICE_META.testRequiredTokenizerTags.filter((t) => !/laughter/i.test(t))
    : COSYVOICE_META.testRequiredTokenizerTags;
  return [
    `## MASTER REFERENCE 2 — COSYVOICE 3 VOICE-DELIVERY MASTER (${COSYVOICE_META.version} — FOCUSED SET)`,
    `**HOW TO USE:** Pick the single best instruction per semantic section inside \`cosyvoice_production_script.txt\` and copy it **VERBATIM** into \`Instruction:\` (never letter alone; never concatenate two).`,
    `- **Runtime:** \`${COSYVOICE_META.runtime}\` | Speaker: \`${COSYVOICE_META.speaker}\` | Mode: \`${COSYVOICE_META.mode}\` | Speed: \`${COSYVOICE_META.speed}\` | ${COSYVOICE_META.settingsNote}`,
    `- **Golden Rule:** ${COSYVOICE_META.goldenRule}`,
    isSensitiveTragedy
      ? `- **Hard TTS Rules (\`Text to synthesize\` ONLY):** **NEVER write \`[PAUSE]\`**. **TRAGIC TOPIC OVERRIDE: ZERO \`[laughter]\`, \`<laughter>\`, or dry wit anywhere in this episode.** Respect the 3-layer gap (paper vs. tokenizer vs. quantized GGUF/C++ \`cosyvoice.cpp v0.2.1\`). Baseline-tested (verify locally on your GGUF build): \`[breath]\`, balanced \`<strong>2–5 words</strong>\` (max 1–2 per ~300w). Tokenizer tags requiring local GGUF/C++ test BEFORE production: ${testTags.map((t) => `\`${t}\``).join(', ')}. Never concatenate supplementary styles into \`Instruction:\`. Natural contractions, one-breath sentences, zero fillers (\`um\`/\`uh\`), zero raw symbols (\`~\`, \`10^\`, \`km/s\`, \`%\`, \`vs.\`), NEVER alter words. **Disclosure Note:** Live-check YouTube Studio Altered/Synthetic Content before upload.`
      : `- **Hard TTS Rules (\`Text to synthesize\` ONLY):** **NEVER write \`[PAUSE]\`**. Respect the 3-layer gap (paper vs. tokenizer vs. quantized GGUF/C++ \`cosyvoice.cpp v0.2.1\`). Baseline-tested (verify locally on your GGUF build): \`[breath]\`, \`[laughter]\` (never tragedy), balanced \`<strong>2–5 words</strong>\` (max 1–2 per ~300w). Tokenizer tags requiring local GGUF/C++ test BEFORE production: ${testTags.map((t) => `\`${t}\``).join(', ')}. Never concatenate supplementary styles into \`Instruction:\`. Natural contractions, one-breath sentences, zero fillers (\`um\`/\`uh\`), zero raw symbols (\`~\`, \`10^\`, \`km/s\`, \`%\`, \`vs.\`), NEVER alter words. **Disclosure Note:** Live-check YouTube Studio Altered/Synthetic Content before upload.`,
    '',
    `### Active Ready-to-Copy Instructions (${fallback.map((e) => e.code).join(', ')})`,
    ...fallback.map((e) => `- **[COSYVOICE ${e.code} — ${e.useForEn}]:** ${e.enInstruction}`),
    '',
    `- **Other Codes (if needed for a specific beat):** ${otherSummary}.`,
    `- **Quick Fix (append ONE only for real audio flaw):** ${COSYVOICE_FIX_SNIPPETS.slice(0, 3)
      .map((f) => `\`${f.id}\`: ${f.enSnippet}`)
      .join(' | ')}`,
  ].join('\n');
}

export function buildChannelAndCosyVoiceBlock(params: {
  mode: string;
  tone: string;
  pillar: ResolvedChannelPillarId;
  narrativeMode: ResolvedNarrativeModeId;
  productionLevel: ProductionLevelId;
  workflow: string;
  isSensitiveTragedy?: boolean;
  lockedOpeningCode?: string;
}): { text: string; selectedCosyCodes: CosyVoiceInstructionCode[] } {
  const parts: string[] = [];
  const selectedCosyCodes = selectContextCosyVoiceCodes({
    tone: params.tone,
    pillar: params.pillar,
    narrativeMode: params.narrativeMode,
    mode: params.mode,
    isSensitiveTragedy: params.isSensitiveTragedy,
    lockedOpeningCode: params.lockedOpeningCode,
  });

  const isLongFullScript =
    params.mode === 'long' && (params.workflow === 'single' || params.workflow === 'phase2');
  const useCompactIdentity =
    params.workflow === 'phase1' || params.mode === 'short' || params.mode === 'titles';

  // Channel Identity V2.1 is ALWAYS injected across all workflows & modes (fixed by spec).
  if (useCompactIdentity) {
    parts.push(
      buildCompactChannelIdentityMasterText({
        pillar: params.pillar,
        narrativeMode: params.narrativeMode,
        productionLevel: params.productionLevel,
        isSensitiveTragedy: params.isSensitiveTragedy,
      }),
    );
  } else {
    const isLockedScriptMode = params.workflow === 'phase2' || isLongFullScript;
    parts.push(
      buildOptimizedChannelIdentityMasterText({
        pillar: params.pillar,
        narrativeMode: params.narrativeMode,
        productionLevel: params.productionLevel,
        includeTopicGate: !isLockedScriptMode,
        isSensitiveTragedy: params.isSensitiveTragedy,
      }),
    );
  }

  // CosyVoice 3 is injected ONLY for full script outputs (single or phase2 with long/short).
  // Phase 1 packaging, titles, and audit inject Channel Identity V2.1 only.
  const shouldInjectCosyVoice =
    (params.workflow === 'single' || params.workflow === 'phase2') &&
    (params.mode === 'long' || params.mode === 'short');

  if (shouldInjectCosyVoice) {
    parts.push('');
    if (params.mode === 'short') {
      parts.push(
        buildCompactCosyVoiceMasterText(selectedCosyCodes, {
          isSensitiveTragedy: params.isSensitiveTragedy,
        }),
      );
    } else {
      if (selectedCosyCodes.length > 0) {
        parts.push(
          `**Episode Voice Priority (~${SHARED_SCRIPT_RULES.defaultSpeakerWpm} WPM baseline for timestamps):** Prioritize **${selectedCosyCodes.join(', ')}** (vary naturally across hook, curiosity, evidence, and reveal beats — do NOT stay flat on A/D).`,
          '',
        );
      }
      parts.push(
        buildOptimizedCosyVoiceMasterText(selectedCosyCodes, {
          includeFixes: false,
          isSensitiveTragedy: params.isSensitiveTragedy,
        }),
      );
    }
  }

  return {
    text: parts.join('\n'),
    selectedCosyCodes: shouldInjectCosyVoice ? selectedCosyCodes : [],
  };
}

export function buildChannelIdentityExportText(params: {
  pillar: ResolvedChannelPillarId;
  narrativeMode: ResolvedNarrativeModeId;
  productionLevel: ProductionLevelId;
  isSensitiveTragedy?: boolean;
}): string {
  return buildOptimizedChannelIdentityMasterText(params).replace(
    '## MASTER REFERENCE 1 — CHANNEL IDENTITY & EDITORIAL DNA (V2.1 — FULL OPTIMIZED)',
    `# ${CHANNEL_IDENTITY.workingName} — Channel Identity Reference (V2.1)`,
  );
}

export function buildCosyVoiceExportText(
  activeCodes?: readonly CosyVoiceInstructionCode[],
  options?: { isSensitiveTragedy?: boolean },
): string {
  const isSensitiveTragedy = options?.isSensitiveTragedy === true;
  if (!activeCodes || activeCodes.length === 0) {
    return buildOptimizedCosyVoiceMasterText(undefined, { isSensitiveTragedy }).replace(
      `## MASTER REFERENCE 2 — COSYVOICE 3 VOICE-DELIVERY MASTER (${COSYVOICE_META.version} — FULL A–Q)`,
      `# CosyVoice 3 Channel Voice Master — ${COSYVOICE_META.version}`,
    );
  }
  const entries = COSYVOICE_INSTRUCTIONS.filter(
    (i) =>
      activeCodes.includes(i.code) && !(isSensitiveTragedy && (i.code === 'I' || i.code === 'J')),
  );
  const testTags = isSensitiveTragedy
    ? COSYVOICE_META.testRequiredTokenizerTags.filter((t) => !/laughter/i.test(t))
    : COSYVOICE_META.testRequiredTokenizerTags;
  return [
    `# CosyVoice 3 Channel Voice Master — ${COSYVOICE_META.version}`,
    `Runtime: ${COSYVOICE_META.runtime}`,
    `Speaker: ${COSYVOICE_META.speaker} | Mode: ${COSYVOICE_META.mode} | Speed: ${COSYVOICE_META.speed}`,
    `Settings: ${COSYVOICE_META.settingsNote}`,
    `Golden Rule: ${COSYVOICE_META.goldenRule}`,
    isSensitiveTragedy
      ? 'DO NOT use [PAUSE] inside Text to synthesize (may be read aloud). TRAGIC TOPIC OVERRIDE: ZERO [laughter], <laughter>, or dry wit/playful tone; AVOID codes I and J. Confirmed inline tokens: [breath], <strong>short phrase</strong>.'
      : 'DO NOT use [PAUSE] inside Text to synthesize (may be read aloud). Confirmed inline tokens: [breath], [laughter], <strong>short phrase</strong>.',
    `Test locally in GGUF/C++ BEFORE production before using unverified tokenizer tags: ${testTags.join(', ')}.`,
    'Disclosure Note: Self-voice clone alone + stylized 2D graphics normally need no AI disclosure; realistic synthetic scenes, altered real footage, simulated real-person speech, or prominent AI music DO require YouTube Studio Altered/Synthetic Content disclosure (live-verify current Studio policy before upload).',
    '',
    '## Section-to-Code Guide',
    ...COSYVOICE_SECTION_MAP_EN.map((line) =>
      isSensitiveTragedy && /\bI or J\b/.test(line)
        ? '- Brief dry humor: AVOID I and J in tragic episodes — use sober delivery (A, G, M, or O)'
        : `- ${line}`,
    ),
    '',
    '## Ready-to-Copy Instructions',
    ...entries.flatMap((e) => [`### ${e.code} — ${e.useForEn}`, e.enInstruction, '']),
    '## One-Line Fixes (Add ONE only if an actual audio issue is heard)',
    ...COSYVOICE_FIX_SNIPPETS.map((f) => `- ${f.id}: ${f.enSnippet}`),
  ].join('\n');
}

export function buildSharedExactConstraintsText(
  mode: 'long' | 'short' = 'long',
  options?: { isSensitiveTragedy?: boolean },
): string {
  const r = SHARED_SCRIPT_RULES;
  const isShort = mode === 'short';
  const isSensitiveTragedy = options?.isSensitiveTragedy === true;
  return [
    `  - **Exact Numeric Pass-100 Constraints (Verified by Stage D External AI Script Audit):**`,
    `    - Spoken sentence length: target **${r.targetSentenceWordsMin}–${r.targetSentenceWordsMax} words**, hard preferred cap **${r.maxSpokenSentenceWords} words** (rare dense clause max ${r.criticalSentenceWords} words; split anything longer for clean CosyVoice breath!).`,
    `    - Rhythm / burstiness: mix crisp 3–6 word beats with 12–16 word explanations (sentence-length std dev **≥ ${r.minBurstinessStdDev}**). **Per-paragraph rhythm rule:** in every paragraph of 4+ sentences, include at least ONE short 3–6 word sentence or one 15–20 word sentence — NEVER write ${r.maxConsecutiveSimilarLengthRun + 1}+ consecutive sentences within ±${r.similarLengthToleranceWords} words of each other (Bad: 11w, 10w, 12w, 11w. Good: 11w, 4w, 16w, 10w).`,
    isShort
      ? `    - Tricolon cap: max **1 "X, Y, and Z" three-item stack** across the whole Short (pick 2 vivid details instead!).`
      : `    - Tricolon cap: max **${r.maxTricolonsPerScript} "X, Y, and Z" three-item stacks** across the whole script (pick 2 vivid details instead!).`,
    ...(isShort
      ? []
      : [
          `    - Realistic chapter timestamps: compute chapter lengths using **~${r.defaultSpeakerWpm} spoken words/min** documentary estimate (not a CosyVoice engine setting; e.g., 1,350w ≈ **08:53**, 2,050w ≈ **13:29**, 3,250w ≈ **21:23** — divide words by ${r.defaultSpeakerWpm}).`,
        ]),
    isShort
      ? `    - Em-dash cap: max **1 em-dash (\`—\`)** across the entire Short.`
      : `    - Em-dash cap: max **${r.maxEmDashesPer500Words} em-dashes (\`—\`) per ~500 words**.`,
    `    - Exclamation cap: max **${r.maxExclamationsPer500Words} \`!\` per ~500 words**.`,
    `    - Rhetorical questions: max **${r.maxRhetoricalQuestionsPer150Words} per ~150 words** (never one per paragraph).`,
    `    - Natural contractions: REQUIRED in spoken English (\`it's, don't, doesn't, we're, that's, can't, wouldn't\`).`,
    `    - Bow-tie paragraph closers: keep **under ${Math.round(r.maxBowTieCloserRatio * 100)}%** of paragraphs ending with a neat summary/slogan sentence.`,
    `    - Zero markdown (\`**\`, \`#\`, bullet symbols), zero raw URLs, zero parentheses \`(...)\`, zero filler \`um\`/\`uh\`, zero unspeakable symbols (\`~\`, \`10^\`, \`m/s^2\`, \`km/s\`, \`ly\`, \`-180C\`, \`3x\`, \`%\`, \`vs.\`, \`e.g.\`) inside spoken narration. If inline CosyVoice tokens are used, keep ONLY sparse \`[breath]\`${isSensitiveTragedy ? ' (ZERO `[laughter]` in tragic episodes)' : ' / earned `[laughter]`'} or strictly balanced \`<strong>...</strong>\` — ZERO editing brackets (\`[B-ROLL]\`, \`[SFX]\`, \`[COSYVOICE X]\`, \`[PAUSE]\`).`,
    `    - Zero unhedged overclaims (*"100% certain"*, *"know for sure"*, *"definitely aliens"*, *"every scientist agrees"*, *"proves beyond a doubt"*).`,
  ].join('\n');
}
