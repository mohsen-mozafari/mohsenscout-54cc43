import type {
  EngineId,
  ExternalResearchSession,
  FourEngineResearchSnapshot,
  ProjectStudioPrefs,
} from './research-types';
import { derivePipelineStepperState, verifyPromptGenerationAuthorization } from './pipeline-guard';
import {
  extractChannelTargetFromPythonRow,
  extractVideoIdFromPythonRow,
  isLikelyShortsFarmOrOffTopicCandidate,
  stripPersianForEnglishQuery,
} from './research-quality-helpers';
import type {
  LastChannelAnalysisSession,
  LastPythonScoutSession,
  LastRadarSession,
  LastSearchSession,
  ResearchProject,
} from './research-utils';

/**
 * Deterministic Local Research Advisor ("Internal Brain").
 *
 * 100% on-device heuristic intelligence: ZERO LLM calls, ZERO external API keys,
 * ZERO fabricated metrics or invented IDs. Scores semantic topic coherence across
 * bilingual Persian/English briefs, synthesizes cross-engine consensus signals,
 * detects stale or mismatched tab caches, and recommends the exact next action.
 */

const STOP_WORDS = new Set([
  'the',
  'a',
  'an',
  'and',
  'or',
  'but',
  'of',
  'in',
  'on',
  'at',
  'to',
  'for',
  'from',
  'by',
  'with',
  'into',
  'about',
  'as',
  'is',
  'are',
  'was',
  'were',
  'be',
  'been',
  'how',
  'why',
  'what',
  'when',
  'where',
  'who',
  'which',
  'that',
  'this',
  'these',
  'those',
  'can',
  'could',
  'would',
  'should',
  'will',
  'does',
  'did',
  'has',
  'have',
  'had',
  'its',
  'their',
  'our',
  'your',
  'explained',
  'documentary',
  'video',
  'episode',
  'science',
  'space',
  'astronomy',
  'astrophysics',
  'nasa',
  'esa',
  'در',
  'به',
  'از',
  'با',
  'برای',
  'که',
  'این',
  'آن',
  'یک',
  'یا',
  'و',
  'تا',
  'هم',
  'را',
  'است',
  'چرا',
  'چطور',
  'چگونه',
  'آیا',
  'درباره',
  'مورد',
]);

const BILINGUAL_CONCEPT_MAP: ReadonlyArray<{
  faPattern: RegExp;
  enTokens: readonly string[];
  queryPhrase: string;
}> = [
  { faPattern: /ماده\s*تاریک/, enTokens: ['dark', 'matter'], queryPhrase: 'dark matter' },
  { faPattern: /انرژی\s*تاریک/, enTokens: ['dark', 'energy'], queryPhrase: 'dark energy' },
  { faPattern: /سیاه\s*چاله|سیاهچاله/, enTokens: ['black', 'hole'], queryPhrase: 'black hole' },
  {
    faPattern: /تلسکوپ\s*(?:جیمز\s*)?وب|جیمز\s*وب/,
    enTokens: ['jwst', 'webb', 'telescope'],
    queryPhrase: 'James Webb Space Telescope JWST',
  },
  { faPattern: /تلسکوپ\s*هابل|هابل/, enTokens: ['hubble'], queryPhrase: 'Hubble Space Telescope' },
  { faPattern: /مریخ/, enTokens: ['mars', 'martian'], queryPhrase: 'Mars' },
  {
    faPattern: /قمر\s*اروپا|اروپا/,
    enTokens: ['europa', 'jupiter', 'ocean'],
    queryPhrase: 'Europa moon',
  },
  { faPattern: /تیتان/, enTokens: ['titan', 'saturn'], queryPhrase: 'Titan moon Saturn' },
  { faPattern: /انسلادوس/, enTokens: ['enceladus', 'plume'], queryPhrase: 'Enceladus moon' },
  { faPattern: /زحل/, enTokens: ['saturn', 'rings'], queryPhrase: 'Saturn' },
  { faPattern: /مشتری/, enTokens: ['jupiter'], queryPhrase: 'Jupiter' },
  { faPattern: /زهره|ناهید/, enTokens: ['venus'], queryPhrase: 'Venus atmosphere' },
  { faPattern: /عطارد/, enTokens: ['mercury'], queryPhrase: 'Mercury planet' },
  { faPattern: /اورانوس/, enTokens: ['uranus'], queryPhrase: 'Uranus planet' },
  { faPattern: /نپتون/, enTokens: ['neptune'], queryPhrase: 'Neptune planet' },
  { faPattern: /پلوتو/, enTokens: ['pluto'], queryPhrase: 'Pluto dwarf planet' },
  {
    faPattern: /فراخورشیدی|سیاره\s*فراخورشیدی/,
    enTokens: ['exoplanet', 'habitable'],
    queryPhrase: 'exoplanet',
  },
  { faPattern: /ابرنواختر|سوپرنوا/, enTokens: ['supernova'], queryPhrase: 'supernova' },
  { faPattern: /ستاره\s*نوترونی/, enTokens: ['neutron', 'star'], queryPhrase: 'neutron star' },
  { faPattern: /مگنتار/, enTokens: ['magnetar'], queryPhrase: 'magnetar' },
  { faPattern: /تپ[\s‌]*اختر|پولسار/, enTokens: ['pulsar'], queryPhrase: 'pulsar' },
  { faPattern: /اختروش|کوازار/, enTokens: ['quasar'], queryPhrase: 'quasar' },
  { faPattern: /کهکشان/, enTokens: ['galaxy', 'galaxies'], queryPhrase: 'galaxy' },
  { faPattern: /سحابی/, enTokens: ['nebula'], queryPhrase: 'nebula' },
  {
    faPattern: /بیگ\s*بنگ|مهبانگ/,
    enTokens: ['big', 'bang', 'cosmology'],
    queryPhrase: 'Big Bang',
  },
  {
    faPattern: /امواج\s*گرانشی/,
    enTokens: ['gravitational', 'waves', 'ligo'],
    queryPhrase: 'gravitational waves LIGO',
  },
  { faPattern: /کرم\s*چاله|کرمچاله/, enTokens: ['wormhole'], queryPhrase: 'wormhole physics' },
  {
    faPattern: /اتساع\s*زمان|نسبیت/,
    enTokens: ['relativity', 'time', 'dilation'],
    queryPhrase: 'relativity time dilation',
  },
  {
    faPattern: /حیات\s*فرازمینی|موجودات\s*فضایی/,
    enTokens: ['astrobiology', 'biosignature', 'alien'],
    queryPhrase: 'astrobiology biosignatures',
  },
  {
    faPattern: /خورشید|تاج\s*خورشیدی/,
    enTokens: ['sun', 'solar', 'parker'],
    queryPhrase: 'Sun solar physics',
  },
  { faPattern: /ماه/, enTokens: ['moon', 'lunar', 'artemis'], queryPhrase: 'Moon lunar science' },
  {
    faPattern: /شفق\s*قطبی/,
    enTokens: ['aurora', 'geomagnetic'],
    queryPhrase: 'aurora solar storm',
  },
  { faPattern: /دنباله[\s‌]*دار/, enTokens: ['comet'], queryPhrase: 'comet' },
  { faPattern: /سیارک/, enTokens: ['asteroid'], queryPhrase: 'asteroid' },
  {
    faPattern: /وویجر|ویجر/,
    enTokens: ['voyager', 'interstellar'],
    queryPhrase: 'Voyager spacecraft',
  },
  {
    faPattern: /تایم\s*لاین|تاریخ\s*کیهان/,
    enTokens: ['universe', 'timeline'],
    queryPhrase: 'cosmic timeline',
  },
  { faPattern: /کیهان|عالم/, enTokens: ['cosmos', 'universe'], queryPhrase: 'universe cosmology' },
  { faPattern: /افق\s*رویداد/, enTokens: ['event', 'horizon', 'black', 'hole'], queryPhrase: 'event horizon black hole' },
  { faPattern: /تابش\s*هاوکینگ/, enTokens: ['hawking', 'radiation', 'evaporation'], queryPhrase: 'Hawking radiation' },
  { faPattern: /سیاه\s*چاله\s*اولیه/, enTokens: ['primordial', 'black', 'hole'], queryPhrase: 'primordial black hole' },
  { faPattern: /کمان\s*ای|ساجیتاریوس/, enTokens: ['sagittarius', 'sgr'], queryPhrase: 'Sagittarius A* black hole' },
  { faPattern: /همگرایی\s*گرانشی|عدسی\s*گرانشی/, enTokens: ['gravitational', 'lensing'], queryPhrase: 'gravitational lensing' },
  { faPattern: /انفجار\s*سریع\s*رادیویی|رادیویی\s*سریع/, enTokens: ['fast', 'radio', 'burst', 'frb'], queryPhrase: 'fast radio burst FRB' },
  { faPattern: /انفجار\s*پرتو\s*گاما|پرتو\s*گاما/, enTokens: ['gamma', 'ray', 'burst', 'grb'], queryPhrase: 'gamma-ray burst GRB' },
  { faPattern: /کیلونوا/, enTokens: ['kilonova', 'neutron', 'merger'], queryPhrase: 'kilonova neutron star merger' },
  { faPattern: /کوتوله\s*سفید/, enTokens: ['white', 'dwarf'], queryPhrase: 'white dwarf star' },
  { faPattern: /کوتوله\s*قهوه[\s‌]*ای/, enTokens: ['brown', 'dwarf'], queryPhrase: 'brown dwarf' },
  { faPattern: /کوتوله\s*سرخ/, enTokens: ['red', 'dwarf', 'trappist'], queryPhrase: 'red dwarf flare habitability' },
  { faPattern: /غول\s*سرخ/, enTokens: ['red', 'giant'], queryPhrase: 'red giant star' },
  { faPattern: /بیتلجوس|ابط\s*الجوزا/, enTokens: ['betelgeuse', 'supernova'], queryPhrase: 'Betelgeuse dimming supernova' },
  { faPattern: /سیاره\s*سرگردان|سیارات\s*یتیم/, enTokens: ['rogue', 'planet'], queryPhrase: 'rogue planet interstellar' },
  { faPattern: /مشتری\s*داغ/, enTokens: ['hot', 'jupiter'], queryPhrase: 'hot Jupiter exoplanet' },
  { faPattern: /پارادوکس\s*فرمی/, enTokens: ['fermi', 'paradox', 'alien'], queryPhrase: 'Fermi paradox' },
  { faPattern: /کره\s*دایسون|دایسون/, enTokens: ['dyson', 'sphere', 'technosignature'], queryPhrase: 'Dyson sphere technosignature' },
  { faPattern: /اومواموا|اوموآموا/, enTokens: ['oumuamua', 'interstellar'], queryPhrase: 'Oumuamua interstellar object' },
  { faPattern: /سیگنال\s*واو/, enTokens: ['wow', 'signal', 'seti'], queryPhrase: 'Wow signal SETI' },
  { faPattern: /زیست[\s‌]*نشانگر|بایوسیگنیچر/, enTokens: ['biosignature', 'dms', 'methane'], queryPhrase: 'exoplanet biosignature' },
  { faPattern: /فنا[\s‌]*نشانگر|تکنوسیگنیچر/, enTokens: ['technosignature', 'seti'], queryPhrase: 'technosignature SETI' },
  { faPattern: /طیف[\s‌]*سنجی|اسپکتروسکوپی/, enTokens: ['spectroscopy', 'spectrum', 'transmission'], queryPhrase: 'transmission spectroscopy' },
  { faPattern: /تراپیست|تراپست/, enTokens: ['trappist', 'exoplanet'], queryPhrase: 'TRAPPIST-1 exoplanets' },
  { faPattern: /کی\s*۲[\s-]*۱۸|k2-18/, enTokens: ['k2-18b', 'hycean', 'dms'], queryPhrase: 'K2-18b JWST DMS' },
  { faPattern: /تابش\s*زمینه\s*کیهانی|پس[\s‌]*زمینه\s*کیهانی/, enTokens: ['cmb', 'cosmic', 'microwave'], queryPhrase: 'cosmic microwave background CMB' },
  { faPattern: /تورم\s*کیهانی/, enTokens: ['inflation', 'early', 'universe'], queryPhrase: 'cosmic inflation' },
  { faPattern: /تنش\s*هابل|بحران\s*هابل/, enTokens: ['hubble', 'tension', 'expansion'], queryPhrase: 'Hubble tension cosmology' },
  { faPattern: /تار\s*کیهانی|وب\s*کیهانی/, enTokens: ['cosmic', 'web', 'filament'], queryPhrase: 'cosmic web filaments' },
  { faPattern: /تهی[\s‌]*جای\s*بوتس|خلاء\s*بزرگ/, enTokens: ['bootes', 'void'], queryPhrase: 'Bootes void cosmic void' },
  { faPattern: /جذاب[\s‌]*کننده\s*بزرگ/, enTokens: ['great', 'attractor', 'laniakea'], queryPhrase: 'Great Attractor Laniakea' },
  { faPattern: /زوال\s*خلأ|خلاء\s*کاذب/, enTokens: ['vacuum', 'decay', 'false'], queryPhrase: 'vacuum decay quantum field' },
  { faPattern: /آرتمیس/, enTokens: ['artemis', 'lunar', 'moon'], queryPhrase: 'Artemis lunar mission' },
  { faPattern: /اروپا\s*کلیپر/, enTokens: ['europa', 'clipper', 'plume'], queryPhrase: 'Europa Clipper mission' },
  { faPattern: /دراگون[\s‌]*فلای/, enTokens: ['dragonfly', 'titan'], queryPhrase: 'Dragonfly Titan mission' },
  { faPattern: /ورا\s*روبین|روبین/, enTokens: ['rubin', 'lsst', 'survey'], queryPhrase: 'Vera Rubin Observatory LSST' },
  { faPattern: /نانسی\s*گریس\s*رومن|تلسکوپ\s*رومن/, enTokens: ['roman', 'telescope', 'nasa'], queryPhrase: 'Nancy Grace Roman telescope' },
  { faPattern: /یوکلید/, enTokens: ['euclid', 'esa', 'dark'], queryPhrase: 'Euclid ESA telescope' },
  { faPattern: /پان[\s‌]*اسپرمیا|پانسپرمیا/, enTokens: ['panspermia', 'life', 'origin'], queryPhrase: 'panspermia astrobiology' },
  { faPattern: /اکستریموفیل|سخت[\s‌]*زیست/, enTokens: ['extremophile', 'subsurface', 'ocean'], queryPhrase: 'extremophiles ocean worlds' },
  { faPattern: /زمینی[\s‌]*سازی|ترافورمینگ/, enTokens: ['terraforming', 'mars', 'atmosphere'], queryPhrase: 'terraforming Mars' },
  { faPattern: /کمربند\s*کوپر|کایپر/, enTokens: ['kuiper', 'belt', 'trans-neptunian'], queryPhrase: 'Kuiper belt' },
  { faPattern: /ابر\s*اورت/, enTokens: ['oort', 'cloud', 'comet'], queryPhrase: 'Oort cloud' },
  { faPattern: /نقاط\s*لاگرانژ|لاگرانژ/, enTokens: ['lagrange', 'point', 'l2'], queryPhrase: 'Lagrange points L2' },
  { faPattern: /حد\s*روش/, enTokens: ['roche', 'limit', 'tidal'], queryPhrase: 'Roche limit tidal disruption' },
  { faPattern: /میدان\s*مغناطیسی|مگنتوسفر/, enTokens: ['magnetosphere', 'magnetic', 'field'], queryPhrase: 'planetary magnetosphere' },
  { faPattern: /طوفان\s*خورشیدی|فوران\s*خورشیدی/, enTokens: ['solar', 'flare', 'cme'], queryPhrase: 'solar flare CME' },
  { faPattern: /کهکشان\s*آندرومدا|آندرومدا/, enTokens: ['andromeda', 'milky', 'collision'], queryPhrase: 'Andromeda Milky Way merger' },
  { faPattern: /راه\s*شیری/, enTokens: ['milky', 'way', 'galaxy'], queryPhrase: 'Milky Way galaxy' },
  { faPattern: /دیسک\s*برافزایشی|برافزایش/, enTokens: ['accretion', 'disk', 'jet'], queryPhrase: 'accretion disk relativistic jet' },
  { faPattern: /موج\s*تداخلی|تداخل[\s‌]*سنجی/, enTokens: ['interferometry', 'eht', 'vlbi'], queryPhrase: 'interferometry Event Horizon Telescope' },
  { faPattern: /پالایش\s*داده|نویز/, enTokens: ['signal', 'noise', 'detection'], queryPhrase: 'signal detection astrophysics' },
  { faPattern: /ستاره\s*تابی|تابی/, enTokens: ['tabby', 'star', 'boyajian'], queryPhrase: 'Tabbys star dimming mystery' },
  { faPattern: /آریل/, enTokens: ['ariel', 'esa', 'exoplanet'], queryPhrase: 'ESA Ariel exoplanet mission' },
  { faPattern: /جویس/, enTokens: ['juice', 'esa', 'ganymede'], queryPhrase: 'ESA JUICE Jupiter moons' },
  { faPattern: /اکسیوم|اکسیون/, enTokens: ['axion', 'dark', 'matter'], queryPhrase: 'axion dark matter' },
  { faPattern: /دیسی|desi/, enTokens: ['desi', 'dark', 'energy'], queryPhrase: 'DESI dark energy evolving' },
  { faPattern: /آتشفشان\s*یخی|کریوولکان/, enTokens: ['cryovolcano', 'plume', 'ice'], queryPhrase: 'cryovolcanism icy moons' },
];

const SCIENCE_ANCHOR_RE =
  /\b(nasa|esa|jpl|stsci|eso|ligo|cern|jwst|webb|hubble|parker|voyager|cassini|europa clipper|astrophysics|astronomy|cosmology|planetary|exoplanet|supernova|black hole|neutron star|magnetar|pulsar|quasar|spectroscopy|telescope|spacecraft|relativity|quantum|cosmos|universe|galaxy|nebula|physics|documentary|explained)\b/i;

const HOMONYM_OR_OFFTOPIC_NOISE_RE =
  /\b(europa league|champions league|premier league|world cup|football|soccer|match highlights|goals|fifa|nba|nfl|ufc|gaming pc|gameplay|walkthrough|reaction video|unboxing|cooking|recipe|makeup|vlog)\b/i;

const QUESTION_TITLE_RE = /\b(why|how|what|could|did|does|will|is|are|can)\b|\?/i;
const PARADOX_TITLE_RE =
  /\b(paradox|impossible|strange|weird|mystery|hidden|secret|wrong|broke|terrifying|extreme|nobody|unexpected|defies)\b/i;
const NUMBER_TITLE_RE =
  /\b\d+(?:[.,]\d+)?\s*(?:x|%|years?|days?|hours?|billion|million|light[- ]years?|times|km|k|m)?\b/i;

export interface TopicSemanticProfile {
  rawTopic: string;
  rawBrief: string;
  englishTopicSeed: string;
  coreTerms: string[];
  anchorTerms: string[];
  allTerms: string[];
  hasPersianInput: boolean;
  mappedConcepts: string[];
}

function tokenizeNormalized(text: string): string[] {
  return (text || '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .split(/[^a-z0-9\u0600-\u06ff-]+/i)
    .map((t) => t.replace(/^-+|-+$/g, ''))
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

export function buildTopicSemanticProfile(topic: string, brief = ''): TopicSemanticProfile {
  const safeTopic = typeof topic === 'string' ? topic : '';
  const safeBrief = typeof brief === 'string' ? brief : '';
  const combined = `${safeTopic} ${safeBrief}`.trim();
  const hasPersianInput = /[\u0600-\u06FF]/.test(combined);
  const mappedTokens: string[] = [];
  const mappedConcepts: string[] = [];

  for (const entry of BILINGUAL_CONCEPT_MAP) {
    if (entry.faPattern.test(combined)) {
      mappedConcepts.push(entry.queryPhrase);
      for (const tok of entry.enTokens) mappedTokens.push(tok);
    }
  }

  const topicLatin = stripPersianForEnglishQuery(safeTopic, '');
  const topicEnTokens = tokenizeNormalized(topicLatin).filter((t) => /[a-z0-9]/i.test(t));
  const briefLatin = stripPersianForEnglishQuery(safeBrief, '');
  const briefEnTokens = tokenizeNormalized(briefLatin).filter((t) => /[a-z0-9]/i.test(t));

  const coreTerms = Array.from(new Set([...topicEnTokens, ...mappedTokens])).slice(0, 14);
  const anchorTerms = Array.from(
    new Set(briefEnTokens.filter((t) => !coreTerms.includes(t))),
  ).slice(0, 12);
  const allTerms = Array.from(new Set([...coreTerms, ...anchorTerms]));

  const englishTopicSeed =
    mappedConcepts.length > 0 && topicEnTokens.length < 2
      ? Array.from(new Set([...mappedConcepts, ...topicEnTokens]))
          .join(' ')
          .trim()
      : topicLatin && topicLatin !== 'astrophysics space science'
        ? topicLatin
        : mappedConcepts.join(' ').trim() || 'deep space astrophysics';

  return {
    rawTopic: safeTopic.trim(),
    rawBrief: safeBrief.trim(),
    englishTopicSeed,
    coreTerms,
    anchorTerms,
    allTerms,
    hasPersianInput,
    mappedConcepts,
  };
}

/**
 * Produces topic-anchored English fallback queries that stay clean even when the
 * user named their project in Persian.
 */
export function buildSmartEnglishFallbackQueries(
  topic: string,
  brief = '',
  alreadyTried: readonly string[] = [],
): string[] {
  const profile = buildTopicSemanticProfile(topic, brief);
  const triedSet = new Set(alreadyTried.map((q) => q.trim().toLowerCase()));
  const base = profile.englishTopicSeed || 'deep space astrophysics';
  const concise = base.split(/\s+/).slice(0, 4).join(' ');

  const candidates = [
    `${base} astrophysics explained`,
    `${concise} NASA ESA discovery`,
    `${concise} space documentary`,
    `${concise} physics breakdown`,
    profile.anchorTerms.length > 0 ? `${concise} ${profile.anchorTerms[0]} science` : '',
  ].filter(Boolean);

  const out: string[] = [];
  for (const c of candidates) {
    const clean = c.trim().replace(/\s+/g, ' ');
    const key = clean.toLowerCase();
    if (!clean || triedSet.has(key)) continue;
    triedSet.add(key);
    out.push(clean);
  }
  return out;
}

export interface CandidateCoherenceScore {
  score: number;
  isRelevant: boolean;
  isNoise: boolean;
  matchedTerms: string[];
  reasons: string[];
}

export function scoreCandidateCoherence(
  profile: TopicSemanticProfile,
  candidate: {
    title?: string | null;
    channel?: string | null;
    description?: string | null;
    durationSec?: number | null;
    views?: number | null;
    viewsPerSub?: number | null;
    momentumScore?: number | null;
  },
): CandidateCoherenceScore {
  const title = (candidate.title ?? '').trim();
  const channel = (candidate.channel ?? '').trim();
  const desc = (candidate.description ?? '').trim();
  const titleLower = title.toLowerCase();
  const corpusLower = `${title} ${channel} ${desc.slice(0, 300)}`.toLowerCase();
  const hardNoise =
    isLikelyShortsFarmOrOffTopicCandidate({
      channelTitle: channel,
      videoTitle: title,
      durationSec: candidate.durationSec,
    }) ||
    (!SCIENCE_ANCHOR_RE.test(corpusLower) && HOMONYM_OR_OFFTOPIC_NOISE_RE.test(corpusLower));
  const matchedTerms: string[] = [];
  const reasons: string[] = [];
  let score = 0;

  let coreHitsTitle = 0;
  let coreHitsCorpus = 0;
  for (const term of profile.coreTerms) {
    if (titleLower.includes(term)) {
      coreHitsTitle += 1;
      matchedTerms.push(term);
    } else if (corpusLower.includes(term)) {
      coreHitsCorpus += 1;
      matchedTerms.push(term);
    }
  }

  let anchorHits = 0;
  for (const term of profile.anchorTerms) {
    if (corpusLower.includes(term)) {
      anchorHits += 1;
      if (!matchedTerms.includes(term)) matchedTerms.push(term);
    }
  }

  if (profile.coreTerms.length > 0) {
    const titleRatio = coreHitsTitle / Math.min(3, profile.coreTerms.length);
    const corpusRatio =
      (coreHitsTitle + coreHitsCorpus * 0.65) / Math.min(4, profile.coreTerms.length);
    score += Math.min(35, Math.round(titleRatio * 35));
    score += Math.min(20, Math.round(corpusRatio * 20));
    if (coreHitsTitle > 0) reasons.push(`title_match:${coreHitsTitle}`);
  } else {
    // Generic fallback when topic has zero extractable Latin/mapped terms
    score += SCIENCE_ANCHOR_RE.test(corpusLower) ? 35 : 15;
  }

  if (anchorHits > 0) {
    score += Math.min(10, anchorHits * 4);
    reasons.push(`brief_anchor:${anchorHits}`);
  }

  if (SCIENCE_ANCHOR_RE.test(corpusLower)) {
    score += 15;
    reasons.push('science_context');
  }

  if (typeof candidate.durationSec === 'number' && Number.isFinite(candidate.durationSec)) {
    if (candidate.durationSec >= 240) {
      score += 12;
      reasons.push('documentary_length');
    } else if (candidate.durationSec > 90) {
      score += 5;
    } else if (candidate.durationSec > 0 && candidate.durationSec <= 75) {
      score -= 30;
      reasons.push('short_clip_penalty');
    }
  }

  if (
    (typeof candidate.viewsPerSub === 'number' && candidate.viewsPerSub >= 2.5) ||
    (typeof candidate.momentumScore === 'number' && candidate.momentumScore >= 60)
  ) {
    score += 8;
    reasons.push('breakout_signal');
  } else if (typeof candidate.views === 'number' && candidate.views >= 50_000) {
    score += 4;
  }

  if (hardNoise) {
    score = Math.max(0, score - 55);
    reasons.push('off_topic_or_shorts_noise');
  }

  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const minThreshold = profile.coreTerms.length > 0 ? 32 : 30;
  const isRelevant =
    !hardNoise &&
    clamped >= minThreshold &&
    (profile.coreTerms.length === 0 ||
      matchedTerms.length > 0 ||
      SCIENCE_ANCHOR_RE.test(titleLower));
  const isNoise =
    hardNoise ||
    (profile.coreTerms.length >= 2 &&
      matchedTerms.length === 0 &&
      !SCIENCE_ANCHOR_RE.test(titleLower));

  return {
    score: clamped,
    isRelevant,
    isNoise,
    matchedTerms,
    reasons,
  };
}

export interface EngineCoherenceMetrics {
  engineId: EngineId;
  total: number;
  relevantCount: number;
  noiseCount: number;
  avgCoherence: number;
  noiseRatePct: number;
  suggestedRefinementQuery?: string;
}

export interface CorroboratedVideoSignal {
  videoId: string;
  title: string;
  channel: string;
  channelId?: string | null;
  engines: EngineId[];
  coherenceScore: number;
  views?: number | null;
  viewsPerSub?: number | null;
  momentumScore?: number | null;
}

export interface RankedChannelSignal {
  target: string;
  title: string;
  engines: EngineId[];
  appearanceCount: number;
  avgCoherence: number;
  compositeScore: number;
}

export interface BrainSynthesisReport {
  topicProfile: TopicSemanticProfile;
  overallCoherence: number;
  engineMetrics: Record<EngineId, EngineCoherenceMetrics>;
  corroboratedVideos: CorroboratedVideoSignal[];
  rankedChannels: RankedChannelSignal[];
  titleArchetypes: Array<{ pattern: string; count: number; exampleTitle: string }>;
  audienceQuestions: string[];
  recommendedNextQueries: string[];
  insightsFa: string[];
  warningsFa: string[];
}

function parseDurationToSecondsSimple(raw?: string | number | null): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
  if (typeof raw !== 'string') return null;
  const parts = raw.trim().split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n) || n < 0)) return null;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return null;
}

function numOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function classifyTitleArchetype(title: string): string {
  if (PARADOX_TITLE_RE.test(title)) return 'Paradox / Mystery';
  if (QUESTION_TITLE_RE.test(title)) return 'Curiosity Question';
  if (NUMBER_TITLE_RE.test(title)) return 'Quantitative Scale';
  return 'Mechanism / Discovery';
}

export function synthesizeFourEngineBrain(params: {
  snapshot: FourEngineResearchSnapshot;
  topic: string;
  brief?: string;
}): BrainSynthesisReport {
  const { snapshot, topic, brief = '' } = params;
  const profile = buildTopicSemanticProfile(topic, brief);

  const videoMap = new Map<
    string,
    {
      videoId: string;
      title: string;
      channel: string;
      channelId?: string | null;
      engines: Set<EngineId>;
      coherenceScore: number;
      views?: number | null;
      viewsPerSub?: number | null;
      momentumScore?: number | null;
    }
  >();

  const channelStats = new Map<
    string,
    {
      target: string;
      title: string;
      engines: Set<EngineId>;
      appearances: number;
      coherenceSum: number;
    }
  >();

  const recordChannelAppearance = (
    targetRaw: string | null | undefined,
    title: string,
    engineId: EngineId,
    coherence: number,
  ) => {
    const target = (targetRaw ?? '').trim();
    if (!target) return;
    const key = target.toLowerCase();
    const existing = channelStats.get(key) ?? {
      target,
      title: title || target,
      engines: new Set<EngineId>(),
      appearances: 0,
      coherenceSum: 0,
    };
    existing.engines.add(engineId);
    existing.appearances += 1;
    existing.coherenceSum += coherence;
    if (title && existing.title === existing.target) existing.title = title;
    channelStats.set(key, existing);
  };

  const trackVideo = (item: {
    videoId: string;
    title: string;
    channel: string;
    channelId?: string | null;
    engineId: EngineId;
    coherenceScore: number;
    views?: number | null;
    viewsPerSub?: number | null;
    momentumScore?: number | null;
  }) => {
    if (!item.videoId) return;
    const existing = videoMap.get(item.videoId);
    if (existing) {
      existing.engines.add(item.engineId);
      existing.coherenceScore = Math.max(existing.coherenceScore, item.coherenceScore);
      existing.views = existing.views ?? item.views;
      existing.viewsPerSub = existing.viewsPerSub ?? item.viewsPerSub;
      existing.momentumScore = existing.momentumScore ?? item.momentumScore;
      return;
    }
    videoMap.set(item.videoId, {
      videoId: item.videoId,
      title: item.title,
      channel: item.channel,
      channelId: item.channelId,
      engines: new Set([item.engineId]),
      coherenceScore: item.coherenceScore,
      views: item.views,
      viewsPerSub: item.viewsPerSub,
      momentumScore: item.momentumScore,
    });
  };

  const relevantTitlesForArchetypes: Array<{ title: string; weight: number }> = [];

  // 1. YouTube Search metrics
  const ytRecords = snapshot.youtubeSearch.records;
  let ytRel = 0;
  let ytNoise = 0;
  let ytScoreSum = 0;
  for (const r of ytRecords) {
    const sc = scoreCandidateCoherence(profile, {
      title: r.title,
      channel: r.channel,
      durationSec: parseDurationToSecondsSimple(r.duration),
      views: r.views,
    });
    ytScoreSum += sc.score;
    if (sc.isRelevant) {
      ytRel += 1;
      relevantTitlesForArchetypes.push({ title: r.title, weight: sc.score });
    }
    if (sc.isNoise) ytNoise += 1;
    trackVideo({
      videoId: r.videoId,
      title: r.title,
      channel: r.channel,
      channelId: r.channelId,
      engineId: 'youtubeSearch',
      coherenceScore: sc.score,
      views: r.views,
    });
    if (!sc.isNoise && r.channelId) {
      recordChannelAppearance(r.channelId, r.channel, 'youtubeSearch', sc.score);
    }
  }

  // 2. Opportunity Radar metrics
  const radRecords = snapshot.opportunityRadar.records;
  let radRel = 0;
  let radNoise = 0;
  let radScoreSum = 0;
  for (const r of radRecords) {
    const sc = scoreCandidateCoherence(profile, {
      title: r.title,
      channel: r.channel,
      durationSec: r.durationSeconds,
      views: r.views,
      viewsPerSub: r.viewsPerSub,
      momentumScore: r.momentumScore,
    });
    radScoreSum += sc.score;
    if (sc.isRelevant) {
      radRel += 1;
      relevantTitlesForArchetypes.push({ title: r.title, weight: sc.score + 10 });
    }
    if (sc.isNoise) radNoise += 1;
    trackVideo({
      videoId: r.videoId,
      title: r.title,
      channel: r.channel,
      channelId: r.channelId,
      engineId: 'opportunityRadar',
      coherenceScore: sc.score,
      views: r.views,
      viewsPerSub: r.viewsPerSub,
      momentumScore: r.momentumScore,
    });
    if (!sc.isNoise && r.channelId) {
      recordChannelAppearance(r.channelId, r.channel, 'opportunityRadar', sc.score + 10);
    }
  }

  // 3. Python Scout metrics
  const pyRecords = snapshot.pythonScout.records;
  let pyRel = 0;
  let pyNoise = 0;
  let pyScoreSum = 0;
  for (const row of pyRecords) {
    const title = typeof row.Title === 'string' ? row.Title : '';
    const creator = typeof row.Creator === 'string' ? row.Creator : '';
    const dur = numOrNull(row['Duration s']);
    const views = numOrNull(row.Views);
    const vps = numOrNull(row['Views/Sub']);
    const mom = numOrNull(row['Momentum Score']);
    const sc = scoreCandidateCoherence(profile, {
      title,
      channel: creator,
      durationSec: dur,
      views,
      viewsPerSub: vps,
      momentumScore: mom,
    });
    pyScoreSum += sc.score;
    if (sc.isRelevant) {
      pyRel += 1;
      if (title) relevantTitlesForArchetypes.push({ title, weight: sc.score + 12 });
    }
    if (sc.isNoise) pyNoise += 1;
    const vid = extractVideoIdFromPythonRow(row);
    const extractedCh = extractChannelTargetFromPythonRow(row);
    if (vid) {
      trackVideo({
        videoId: vid,
        title,
        channel: creator,
        channelId: extractedCh?.target ?? null,
        engineId: 'pythonScout',
        coherenceScore: sc.score,
        views,
        viewsPerSub: vps,
        momentumScore: mom,
      });
    }
    if (!sc.isNoise && extractedCh) {
      recordChannelAppearance(extractedCh.target, creator, 'pythonScout', sc.score + 12);
    }
  }

  // 4. Channel Analyzer metrics
  const chList = snapshot.channelAnalyzer.channels;
  let chRel = 0;
  let chNoise = 0;
  let chScoreSum = 0;
  for (const ch of chList) {
    const outlierTitles = ch.topOutliers.map((o) => o.title).join(' ');
    const sc = scoreCandidateCoherence(profile, {
      title: `${ch.title} ${outlierTitles}`,
      channel: ch.title,
      views: ch.medianViews,
    });
    chScoreSum += sc.score;
    if (sc.isRelevant || sc.score >= 25) chRel += 1;
    else if (sc.isNoise) chNoise += 1;
    recordChannelAppearance(ch.channelId, ch.title, 'channelAnalyzer', sc.score + 15);
    for (const o of ch.topOutliers.slice(0, 5)) {
      const osc = scoreCandidateCoherence(profile, {
        title: o.title,
        channel: ch.title,
        views: o.views,
        momentumScore: o.momentumScore,
      });
      if (osc.isRelevant) {
        relevantTitlesForArchetypes.push({ title: o.title, weight: osc.score + 8 });
      }
    }
  }

  const triedQueries = [
    snapshot.youtubeSearch.query,
    snapshot.opportunityRadar.query,
    snapshot.pythonScout.topic,
  ].filter(Boolean);
  const recoveryPool = buildSmartEnglishFallbackQueries(topic, brief, triedQueries);

  const buildMetric = (
    engineId: EngineId,
    total: number,
    relevantCount: number,
    noiseCount: number,
    scoreSum: number,
    recoveryIdx: number,
  ): EngineCoherenceMetrics => {
    const avgCoherence = total > 0 ? Math.round(scoreSum / total) : 0;
    const noiseRatePct = total > 0 ? Math.round((noiseCount / total) * 100) : 0;
    const needsRefinement = total === 0 || noiseRatePct >= 45 || (total >= 3 && relevantCount <= 1);
    return {
      engineId,
      total,
      relevantCount,
      noiseCount,
      avgCoherence,
      noiseRatePct,
      ...(needsRefinement && recoveryPool[recoveryIdx]
        ? { suggestedRefinementQuery: recoveryPool[recoveryIdx] }
        : {}),
    };
  };

  const engineMetrics: Record<EngineId, EngineCoherenceMetrics> = {
    youtubeSearch: buildMetric('youtubeSearch', ytRecords.length, ytRel, ytNoise, ytScoreSum, 0),
    opportunityRadar: buildMetric(
      'opportunityRadar',
      radRecords.length,
      radRel,
      radNoise,
      radScoreSum,
      1,
    ),
    pythonScout: buildMetric('pythonScout', pyRecords.length, pyRel, pyNoise, pyScoreSum, 2),
    channelAnalyzer: buildMetric('channelAnalyzer', chList.length, chRel, chNoise, chScoreSum, 0),
  };

  const corroboratedVideos: CorroboratedVideoSignal[] = [...videoMap.values()]
    .filter((v) => v.engines.size >= 2 && v.coherenceScore >= 25)
    .map((v) => ({
      videoId: v.videoId,
      title: v.title,
      channel: v.channel,
      channelId: v.channelId,
      engines: [...v.engines],
      coherenceScore: v.coherenceScore,
      views: v.views,
      viewsPerSub: v.viewsPerSub,
      momentumScore: v.momentumScore,
    }))
    .sort(
      (a, b) =>
        b.engines.length * 40 + b.coherenceScore - (a.engines.length * 40 + a.coherenceScore),
    )
    .slice(0, 12);

  const rankedChannels: RankedChannelSignal[] = [...channelStats.values()]
    .map((ch) => {
      const avg = Math.round(ch.coherenceSum / Math.max(1, ch.appearances));
      const composite = avg + ch.engines.size * 22 + Math.min(20, ch.appearances * 5);
      return {
        target: ch.target,
        title: ch.title,
        engines: [...ch.engines],
        appearanceCount: ch.appearances,
        avgCoherence: avg,
        compositeScore: composite,
      };
    })
    .sort((a, b) => b.compositeScore - a.compositeScore)
    .slice(0, 8);

  // Title archetypes across top relevant hits
  const archetypeBuckets = new Map<
    string,
    { count: number; bestWeight: number; exampleTitle: string }
  >();
  for (const item of relevantTitlesForArchetypes) {
    const pattern = classifyTitleArchetype(item.title);
    const cur = archetypeBuckets.get(pattern) ?? {
      count: 0,
      bestWeight: -1,
      exampleTitle: item.title,
    };
    cur.count += 1;
    if (item.weight > cur.bestWeight) {
      cur.bestWeight = item.weight;
      cur.exampleTitle = item.title;
    }
    archetypeBuckets.set(pattern, cur);
  }
  const titleArchetypes = [...archetypeBuckets.entries()]
    .map(([pattern, val]) => ({ pattern, count: val.count, exampleTitle: val.exampleTitle }))
    .sort((a, b) => b.count - a.count);

  // Extract audience curiosity questions from Video Intelligence comments
  const audienceQuestions: string[] = [];
  for (const vi of snapshot.videoIntelligence?.records ?? []) {
    for (const c of vi.topComments) {
      const clean = c.replace(/\s+/g, ' ').trim();
      if (!clean || clean.length < 18 || clean.length > 220) continue;
      if (/\?|why|how|what if|wonder|confused|explain/i.test(clean)) {
        if (!audienceQuestions.includes(clean)) audienceQuestions.push(clean);
      }
      if (audienceQuestions.length >= 6) break;
    }
    if (audienceQuestions.length >= 6) break;
  }

  const totalCount = ytRecords.length + radRecords.length + pyRecords.length + chList.length;
  const weightedSum = ytScoreSum + radScoreSum + pyScoreSum + chScoreSum;
  const overallCoherence = totalCount > 0 ? Math.round(weightedSum / totalCount) : 0;

  const insightsFa: string[] = [];
  const warningsFa: string[] = [];

  if (corroboratedVideos.length > 0) {
    insightsFa.push(
      `${corroboratedVideos.length} ویدئوی مشترک هم‌زمان در چند موتور با همبستگی موضوعی بالا شناسایی شد.`,
    );
  }
  if (rankedChannels.length > 0) {
    const topCh = rankedChannels[0];
    insightsFa.push(
      `قوی‌ترین کانال همسو: ${topCh.title} (انطباق ${topCh.avgCoherence}٪ · ${topCh.engines.length} موتور).`,
    );
  }
  if (titleArchetypes.length > 0) {
    insightsFa.push(
      `الگوی غالب تیترهای همسو: ${titleArchetypes[0].pattern} (${titleArchetypes[0].count} نمونه مرتبط).`,
    );
  }
  if (audienceQuestions.length > 0) {
    insightsFa.push(
      `${audienceQuestions.length} پرسش/کنجکاوی واقعی مخاطبان از کامنت‌های ویدئوها استخراج شد.`,
    );
  }

  for (const m of Object.values(engineMetrics)) {
    if (m.total > 0 && m.noiseRatePct >= 45) {
      warningsFa.push(
        `در موتور ${m.engineId} حدود ${m.noiseRatePct}٪ نتایج نویز/غیرمرتبط است${m.suggestedRefinementQuery ? `؛ کوئری پیشنهادی: "${m.suggestedRefinementQuery}"` : '.'}`,
      );
    }
  }

  return {
    topicProfile: profile,
    overallCoherence,
    engineMetrics,
    corroboratedVideos,
    rankedChannels,
    titleArchetypes,
    audienceQuestions,
    recommendedNextQueries: recoveryPool,
    insightsFa,
    warningsFa,
  };
}

/**
 * Compact, strictly English structural pre-analysis for external AI Stage B curation.
 * Marked advisory-only so external AI still inspects and verifies every snapshot record itself.
 */
export function buildCompactSnapshotBrainSummaryForAi(params: {
  snapshot: FourEngineResearchSnapshot;
  topic?: string;
  brief?: string;
}): Record<string, unknown> | undefined {
  const { snapshot, topic = '', brief = '' } = params;
  const total =
    snapshot.youtubeSearch.records.length +
    snapshot.opportunityRadar.records.length +
    snapshot.pythonScout.records.length +
    snapshot.channelAnalyzer.channels.length;
  if (total === 0) return undefined;

  const seedTopic =
    topic.trim() ||
    snapshot.youtubeSearch.query ||
    snapshot.opportunityRadar.query ||
    snapshot.pythonScout.topic;
  if (!seedTopic) return undefined;

  const report = synthesizeFourEngineBrain({ snapshot, topic: seedTopic, brief });
  return {
    advisoryNote:
      'Deterministic local heuristic pre-analysis ONLY; inspect every raw snapshot record and verify independently.',
    overallTopicCoherenceScore: report.overallCoherence,
    corroboratedVideoIds: report.corroboratedVideos.map((v) => ({
      videoId: v.videoId,
      engines: v.engines,
      coherenceScore: v.coherenceScore,
    })),
    topRankedChannels: report.rankedChannels.slice(0, 5).map((c) => ({
      target: c.target,
      title: c.title,
      engines: c.engines,
      avgCoherence: c.avgCoherence,
    })),
    engineNoiseRatesPct: {
      youtubeSearch: report.engineMetrics.youtubeSearch.noiseRatePct,
      opportunityRadar: report.engineMetrics.opportunityRadar.noiseRatePct,
      pythonScout: report.engineMetrics.pythonScout.noiseRatePct,
      channelAnalyzer: report.engineMetrics.channelAnalyzer.noiseRatePct,
    },
    detectedTitleArchetypes: report.titleArchetypes.slice(0, 4).map((a) => ({
      pattern: a.pattern,
      count: a.count,
    })),
    audienceHookQuestionsCount: report.audienceQuestions.length,
  };
}

export type TabCacheStatus = 'matched_fresh' | 'matched_stale' | 'different_topic' | 'empty';

export interface EngineTabCacheMatch {
  engineId: EngineId;
  labelFa: string;
  status: TabCacheStatus;
  count: number;
  queryOrTarget: string;
  coherenceScore: number;
  ageHours: number | null;
}

export interface WorkspaceBrainNextAction {
  target:
    | 'api_key'
    | 'stage1_export'
    | 'stage1_import'
    | 'stage2_run'
    | 'stage2_followup_run'
    | 'stage3_export'
    | 'stage3_import'
    | 'stage4_followup_or_override'
    | 'ready_for_settings'
    | 'ready_manual';
  labelFa: string;
  detailFa: string;
  priority: 'blocker' | 'recommended' | 'ready';
}

export interface WorkspaceBrainAssessment {
  mode: 'research' | 'manual';
  readinessScore: number;
  readinessLabelFa: string;
  topicDriftDetected: boolean;
  topicDriftDetailFa?: string;
  matchedCacheCount: number;
  engineTabMatches: EngineTabCacheMatch[];
  diagnosticsFa: string[];
  insightsFa: string[];
  nextAction: WorkspaceBrainNextAction;
  synthesis: BrainSynthesisReport | null;
}

const STALE_CACHE_HOURS = 48;

function evaluateTabCacheMatch(params: {
  engineId: EngineId;
  labelFa: string;
  profile: TopicSemanticProfile;
  queryOrTarget?: string | null;
  titles?: string[];
  count: number;
  savedAt?: number;
  nowMs: number;
}): EngineTabCacheMatch {
  const query = (params.queryOrTarget ?? '').trim();
  if (params.count <= 0 || !query) {
    return {
      engineId: params.engineId,
      labelFa: params.labelFa,
      status: 'empty',
      count: 0,
      queryOrTarget: query,
      coherenceScore: 0,
      ageHours: null,
    };
  }

  const sampleText = `${query} ${(params.titles ?? []).slice(0, 6).join(' ')}`;
  const sc = scoreCandidateCoherence(params.profile, { title: sampleText });
  const ageHours =
    typeof params.savedAt === 'number' && Number.isFinite(params.savedAt)
      ? Math.max(0, Math.round((params.nowMs - params.savedAt) / 3_600_000))
      : null;

  const isTopicMatch = sc.score >= 34 && !sc.isNoise;
  const isFresh = ageHours === null || ageHours <= STALE_CACHE_HOURS;
  const status: TabCacheStatus = isTopicMatch
    ? isFresh
      ? 'matched_fresh'
      : 'matched_stale'
    : 'different_topic';

  return {
    engineId: params.engineId,
    labelFa: params.labelFa,
    status,
    count: params.count,
    queryOrTarget: query,
    coherenceScore: sc.score,
    ageHours,
  };
}

export function assessWorkspaceBrainState(params: {
  project: Pick<ResearchProject, 'id' | 'name' | 'description' | 'storyIds' | 'videoIds'>;
  prefs?: ProjectStudioPrefs;
  session?: ExternalResearchSession | null;
  currentFingerprint: string;
  isAndroid?: boolean;
  hasYtKey?: boolean;
  nowMs?: number;
  tabCaches?: {
    lastSearch?: LastSearchSession | null;
    lastRadar?: LastRadarSession | null;
    lastPython?: LastPythonScoutSession | null;
    lastChannel?: LastChannelAnalysisSession | null;
  };
}): WorkspaceBrainAssessment {
  const nowMs = params.nowMs ?? Date.now();
  const mode = params.prefs?.promptSourceMode ?? 'research';
  const topic = (params.prefs?.manualTopic?.trim() || params.project.name).trim();
  const brief = (
    params.prefs?.manualBrief?.trim() ||
    params.project.description?.trim() ||
    ''
  ).trim();
  const profile = buildTopicSemanticProfile(topic, brief);
  const session = params.session;
  const gateSufficiencyMet = Boolean(session?.sufficiencyMet);

  const stepper = derivePipelineStepperState({
    session,
    currentFingerprint: params.currentFingerprint,
    gateSufficiencyMet,
  });
  const promptAuth = verifyPromptGenerationAuthorization({
    promptSourceMode: mode,
    session,
    currentFingerprint: params.currentFingerprint,
    gateSufficiencyMet,
  });

  // Evaluate coherence of standalone 4 engine tabs against this project
  const caches = params.tabCaches;
  const engineTabMatches: EngineTabCacheMatch[] = [
    evaluateTabCacheMatch({
      engineId: 'youtubeSearch',
      labelFa: 'یوتیوب سرچ',
      profile,
      queryOrTarget: caches?.lastSearch?.query,
      titles: caches?.lastSearch?.items.map((v) => v.title),
      count: caches?.lastSearch?.items.length ?? 0,
      savedAt: caches?.lastSearch?.savedAt,
      nowMs,
    }),
    evaluateTabCacheMatch({
      engineId: 'opportunityRadar',
      labelFa: 'رادار فرصت',
      profile,
      queryOrTarget: caches?.lastRadar?.query,
      titles: caches?.lastRadar?.items.map((v) => v.title),
      count: caches?.lastRadar?.items.length ?? 0,
      savedAt: caches?.lastRadar?.savedAt,
      nowMs,
    }),
    evaluateTabCacheMatch({
      engineId: 'pythonScout',
      labelFa: 'پایتون اسکات',
      profile,
      queryOrTarget: caches?.lastPython?.topic,
      titles: caches?.lastPython?.response.ok
        ? caches.lastPython.response.rows
            .map((r) => (typeof r.Title === 'string' ? r.Title : ''))
            .filter(Boolean)
        : [],
      count: caches?.lastPython?.response.ok ? caches.lastPython.response.rows.length : 0,
      savedAt: caches?.lastPython?.savedAt,
      nowMs,
    }),
    evaluateTabCacheMatch({
      engineId: 'channelAnalyzer',
      labelFa: 'تحلیل کانال',
      profile,
      queryOrTarget: caches?.lastChannel?.dataset.channel.title || caches?.lastChannel?.input,
      titles: caches?.lastChannel?.dataset.videos.slice(0, 6).map((v) => v.title),
      count: caches?.lastChannel?.dataset.videos.length ?? 0,
      savedAt: caches?.lastChannel?.savedAt,
      nowMs,
    }),
  ];
  const matchedCacheCount = engineTabMatches.filter(
    (m) => m.status === 'matched_fresh' || m.status === 'matched_stale',
  ).length;

  const synthesis =
    session?.researchSnapshot && stepper.hasStep2Done
      ? synthesizeFourEngineBrain({
          snapshot: session.researchSnapshot,
          topic,
          brief,
        })
      : null;

  // Detect topic drift (either fingerprint stale OR active plan query poorly matches updated brief)
  let topicDriftDetected = stepper.stage1Stale;
  let topicDriftDetailFa: string | undefined = stepper.stage1Stale
    ? 'موضوع یا تنظیمات پژوهش تغییر کرده و نشست قبلی با پروژه فعلی هم‌خوان نیست؛ مرحله ۱ باید تازه شود.'
    : undefined;
  if (!topicDriftDetected && session && stepper.hasStep1Done && profile.coreTerms.length > 0) {
    const planScore = scoreCandidateCoherence(profile, {
      title: `${session.topic} ${session.plan.youtubeSearch.query} ${session.plan.opportunityRadar.query}`,
    });
    if (planScore.score < 24 && planScore.matchedTerms.length === 0) {
      topicDriftDetected = true;
      topicDriftDetailFa =
        'کوئری‌های پلان فعلی هم‌خوانی ضعیفی با عنوان جدید پروژه دارند؛ بازنگری پلان مرحله ۱ پیشنهاد می‌شود.';
    }
  }

  const diagnosticsFa: string[] = [];
  const insightsFa: string[] = [];

  if (topicDriftDetailFa) diagnosticsFa.push(topicDriftDetailFa);
  if (mode === 'research' && params.hasYtKey === false) {
    diagnosticsFa.push('کلید YouTube Data API ثبت نشده است — موتورهای محلی اجرا نمی‌شوند.');
  }
  if (matchedCacheCount > 0) {
    insightsFa.push(
      `${matchedCacheCount} تب موتور مستقل از قبل داده هم‌موضوع با این پروژه دارد (${engineTabMatches
        .filter((m) => m.status === 'matched_fresh' || m.status === 'matched_stale')
        .map((m) => `${m.labelFa}: ${m.count}`)
        .join(' · ')}).`,
    );
  }
  if (synthesis) {
    insightsFa.push(...synthesis.insightsFa);
    diagnosticsFa.push(...synthesis.warningsFa);
  }
  if (profile.hasPersianInput && profile.mappedConcepts.length > 0) {
    insightsFa.push(
      `مفهوم علمی استخراج‌شده برای جست‌وجوی جهانی: ${profile.mappedConcepts.slice(0, 3).join(' · ')}`,
    );
  }

  // Manual mode assessment
  if (mode === 'manual') {
    const hasRichBrief =
      brief.length >= 25 ||
      (params.project.storyIds.length + params.project.videoIds.length > 0 &&
        params.prefs?.includeProjectLinksInManual);
    const readinessScore = !topic ? 20 : hasRichBrief ? 92 : 68;
    const readinessLabelFa = !topic
      ? 'نیازمند عنوان موضوع'
      : hasRichBrief
        ? 'آماده تولید پرامپت دستی'
        : 'آماده (افزودن توضیح کوتاه کیفیت را بالا می‌برد)';
    return {
      mode: 'manual',
      readinessScore,
      readinessLabelFa,
      topicDriftDetected: false,
      matchedCacheCount,
      engineTabMatches,
      diagnosticsFa,
      insightsFa,
      nextAction: {
        target: 'ready_manual',
        labelFa: 'پرامپت دستی آماده است',
        detailFa: 'برای دریافت پرامپت نهایی می‌توانید به تنظیمات و خروجی بروید.',
        priority: 'ready',
      },
      synthesis: null,
    };
  }

  // Research mode readiness & next best action
  let readinessScore = 5;
  if (stepper.hasStep1Done) readinessScore += 22;
  if (stepper.hasStep2Done) readinessScore += 28;
  if (stepper.hasStep3Done) readinessScore += 25;
  if (stepper.hasStep4Done) readinessScore += 20;
  if (synthesis && synthesis.overallCoherence > 0) {
    readinessScore = Math.min(100, readinessScore + (synthesis.overallCoherence >= 55 ? 0 : -6));
  }
  readinessScore = Math.max(0, Math.min(100, readinessScore));

  let nextAction: WorkspaceBrainNextAction;
  const hasExportedStage1 = Boolean(session?.packages?.some((p) => p.stage === 'discovery'));
  const hasExportedStage3 = Boolean(session?.packages?.some((p) => p.stage === 'curation'));
  const followupNeedsRun = Boolean(session?.plan.followupUpdatedEngines?.length);

  if (params.hasYtKey === false && stepper.hasStep1Done && !stepper.hasStep2Done) {
    nextAction = {
      target: 'api_key',
      labelFa: 'تنظیم کلید YouTube API',
      detailFa:
        'برای اجرای ۴ موتور داخلی در مرحله ۲، ابتدا کلید API را در Library → Settings ثبت کنید.',
      priority: 'blocker',
    };
  } else if (!stepper.hasStep1Done) {
    nextAction =
      hasExportedStage1 && !stepper.stage1Stale
        ? {
            target: 'stage1_import',
            labelFa: 'Import پاسخ مرحله ۱',
            detailFa:
              'بسته مرحله ۱ ساخته شده است؛ پاسخ JSON هوش مصنوعی را در مرحله ۱ بچسبانید یا آپلود کنید.',
            priority: 'blocker',
          }
        : {
            target: 'stage1_export',
            labelFa: 'شروع مرحله ۱ (دریافت بسته پلان)',
            detailFa:
              'بسته مرحله ۱ را دریافت/کپی کنید و به هوش مصنوعی بدهید تا کوئری ۴ موتور را طراحی کند.',
            priority: 'blocker',
          };
  } else if (followupNeedsRun) {
    nextAction = {
      target: 'stage2_followup_run',
      labelFa: 'اجرای هدفمند کوئری‌های پیگیری',
      detailFa: 'پاسخ پیگیری کوئری جدید دارد؛ در مرحله ۲ دکمه «اجرای هدفمند پیگیری» را بزنید.',
      priority: 'recommended',
    };
  } else if (!stepper.hasStep2Done || session?.pendingRecuration) {
    if (!stepper.hasStep2Done) {
      nextAction = {
        target: 'stage2_run',
        labelFa: 'اجرای ۴ موتور داخلی (مرحله ۲)',
        detailFa:
          'پلان مرحله ۱ معتبر است؛ حالا «اجرای ۴ موتور» را بزنید تا داده‌های بومی وایرال جمع‌آوری شوند.',
        priority: 'blocker',
      };
    } else {
      nextAction = {
        target: 'stage3_export',
        labelFa: 'ممیزی مجدد Stage B',
        detailFa:
          'داده‌های موتور پس از ممیزی به‌روزرسانی شدند؛ بسته مرحله ۳ را دوباره به هوش مصنوعی بدهید.',
        priority: 'recommended',
      };
    }
  } else if (!stepper.hasStep3Done) {
    nextAction = hasExportedStage3
      ? {
          target: 'stage3_import',
          labelFa: 'Import پاسخ ممیزی مرحله ۳',
          detailFa: 'بسته Stage B صادر شده؛ پاسخ JSON ممیزی و منابع علمی وب را Import کنید.',
          priority: 'blocker',
        }
      : {
          target: 'stage3_export',
          labelFa: 'اجرای مرحله ۳ (ممیزی و وب علمی)',
          detailFa:
            'داده‌های واقعی ۴ موتور آماده است؛ بسته Stage B را برای غربال نویز و منابع علمی به AI بدهید.',
          priority: 'blocker',
        };
  } else if (!promptAuth.authorized) {
    nextAction = {
      target: 'stage4_followup_or_override',
      labelFa: 'تکمیل دروازه مرحله ۴',
      detailFa:
        'بسته پیگیری (Follow-up) را اجرا کنید یا با ذکر دلیل معتبر تایید دستی (Override) ثبت کنید.',
      priority: 'blocker',
    };
  } else {
    nextAction = {
      target: 'ready_for_settings',
      labelFa: 'پژوهش کامل — آماده تنظیمات و خروجی نهایی',
      detailFa:
        'هر ۴ مرحله و دروازه علمی تایید شدند؛ می‌توانید به تنظیمات و دریافت پرامپت نهایی بروید.',
      priority: 'ready',
    };
  }

  const readinessLabelFa = promptAuth.authorized
    ? 'آماده تولید پرامپت'
    : readinessScore >= 70
      ? 'در آستانه تکمیل'
      : readinessScore >= 40
        ? 'در حال گردآوری داده'
        : 'نیازمند شروع/تکمیل مرحله ۱';

  return {
    mode: 'research',
    readinessScore,
    readinessLabelFa,
    topicDriftDetected,
    topicDriftDetailFa,
    matchedCacheCount,
    engineTabMatches,
    diagnosticsFa,
    insightsFa,
    nextAction,
    synthesis,
  };
}
