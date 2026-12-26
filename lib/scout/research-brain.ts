import {
  classifyAudienceComments,
  clusterTitlesSemantically,
  cosineSimilarityVectors,
  detectTopicDisambiguation,
  encodeSemanticVector,
  normalizeTextForBrain,
  scoreHomonymDisambiguation,
  stemBrainToken,
  tokenizeStemmedForBrain,
  type AudienceSignalClassification,
  type SemanticAxisId,
  type SemanticClusterSummary,
  type TopicDisambiguationProfile,
} from './brain-semantic-engine';
import {
  detectChannelPillarDetailed,
  detectNarrativeMode,
  getChannelPillarMeta,
  getNarrativeModeMeta,
  getProductionLevelMeta,
  selectContextCosyVoiceCodes,
  TIMELY_DISCOVERY_RE,
  type CosyVoiceInstructionCode,
  type ProductionLevelId,
  type ResolvedChannelPillarId,
  type ResolvedNarrativeModeId,
} from './channel-blueprint';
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
  {
    faPattern: /ماده\s*تاریک/,
    enTokens: ['dark', 'matter'],
    queryPhrase: 'dark matter',
  },
  {
    faPattern: /انرژی\s*تاریک/,
    enTokens: ['dark', 'energy'],
    queryPhrase: 'dark energy',
  },
  {
    faPattern: /سیاه\s*چاله|سیاهچاله/,
    enTokens: ['black', 'hole'],
    queryPhrase: 'black hole',
  },
  {
    faPattern: /تلسکوپ\s*(?:جیمز\s*)?وب|جیمز\s*وب/,
    enTokens: ['jwst', 'webb', 'telescope'],
    queryPhrase: 'James Webb Space Telescope JWST',
  },
  {
    faPattern: /تلسکوپ\s*هابل|هابل/,
    enTokens: ['hubble'],
    queryPhrase: 'Hubble Space Telescope',
  },
  { faPattern: /مریخ/, enTokens: ['mars', 'martian'], queryPhrase: 'Mars' },
  {
    faPattern: /قمر\s*اروپا|اروپا/,
    enTokens: ['europa', 'jupiter', 'ocean'],
    queryPhrase: 'Europa moon',
  },
  {
    faPattern: /تیتان/,
    enTokens: ['titan', 'saturn'],
    queryPhrase: 'Titan moon Saturn',
  },
  {
    faPattern: /انسلادوس/,
    enTokens: ['enceladus', 'plume'],
    queryPhrase: 'Enceladus moon',
  },
  { faPattern: /زحل/, enTokens: ['saturn', 'rings'], queryPhrase: 'Saturn' },
  { faPattern: /مشتری/, enTokens: ['jupiter'], queryPhrase: 'Jupiter' },
  {
    faPattern: /زهره|ناهید/,
    enTokens: ['venus'],
    queryPhrase: 'Venus atmosphere',
  },
  { faPattern: /عطارد/, enTokens: ['mercury'], queryPhrase: 'Mercury planet' },
  { faPattern: /اورانوس/, enTokens: ['uranus'], queryPhrase: 'Uranus planet' },
  { faPattern: /نپتون/, enTokens: ['neptune'], queryPhrase: 'Neptune planet' },
  {
    faPattern: /پلوتو/,
    enTokens: ['pluto'],
    queryPhrase: 'Pluto dwarf planet',
  },
  {
    faPattern: /فراخورشیدی|سیاره\s*فراخورشیدی/,
    enTokens: ['exoplanet', 'habitable'],
    queryPhrase: 'exoplanet',
  },
  {
    faPattern: /ابرنواختر|سوپرنوا/,
    enTokens: ['supernova'],
    queryPhrase: 'supernova',
  },
  {
    faPattern: /ستاره\s*نوترونی/,
    enTokens: ['neutron', 'star'],
    queryPhrase: 'neutron star',
  },
  { faPattern: /مگنتار/, enTokens: ['magnetar'], queryPhrase: 'magnetar' },
  {
    faPattern: /تپ[\s‌]*اختر|پولسار/,
    enTokens: ['pulsar'],
    queryPhrase: 'pulsar',
  },
  { faPattern: /اختروش|کوازار/, enTokens: ['quasar'], queryPhrase: 'quasar' },
  {
    faPattern: /کهکشان/,
    enTokens: ['galaxy', 'galaxies'],
    queryPhrase: 'galaxy',
  },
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
  {
    faPattern: /کرم\s*چاله|کرمچاله/,
    enTokens: ['wormhole'],
    queryPhrase: 'wormhole physics',
  },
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
  {
    faPattern: /ماه/,
    enTokens: ['moon', 'lunar', 'artemis'],
    queryPhrase: 'Moon lunar science',
  },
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
  {
    faPattern: /کیهان|عالم/,
    enTokens: ['cosmos', 'universe'],
    queryPhrase: 'universe cosmology',
  },
  {
    faPattern: /افق\s*رویداد/,
    enTokens: ['event', 'horizon', 'black', 'hole'],
    queryPhrase: 'event horizon black hole',
  },
  {
    faPattern: /تابش\s*هاوکینگ/,
    enTokens: ['hawking', 'radiation', 'evaporation'],
    queryPhrase: 'Hawking radiation',
  },
  {
    faPattern: /سیاه\s*چاله\s*اولیه/,
    enTokens: ['primordial', 'black', 'hole'],
    queryPhrase: 'primordial black hole',
  },
  {
    faPattern: /کمان\s*ای|ساجیتاریوس/,
    enTokens: ['sagittarius', 'sgr'],
    queryPhrase: 'Sagittarius A* black hole',
  },
  {
    faPattern: /همگرایی\s*گرانشی|عدسی\s*گرانشی/,
    enTokens: ['gravitational', 'lensing'],
    queryPhrase: 'gravitational lensing',
  },
  {
    faPattern: /انفجار\s*سریع\s*رادیویی|رادیویی\s*سریع/,
    enTokens: ['fast', 'radio', 'burst', 'frb'],
    queryPhrase: 'fast radio burst FRB',
  },
  {
    faPattern: /انفجار\s*پرتو\s*گاما|پرتو\s*گاما/,
    enTokens: ['gamma', 'ray', 'burst', 'grb'],
    queryPhrase: 'gamma-ray burst GRB',
  },
  {
    faPattern: /کیلونوا/,
    enTokens: ['kilonova', 'neutron', 'merger'],
    queryPhrase: 'kilonova neutron star merger',
  },
  {
    faPattern: /کوتوله\s*سفید/,
    enTokens: ['white', 'dwarf'],
    queryPhrase: 'white dwarf star',
  },
  {
    faPattern: /کوتوله\s*قهوه[\s‌]*ای/,
    enTokens: ['brown', 'dwarf'],
    queryPhrase: 'brown dwarf',
  },
  {
    faPattern: /کوتوله\s*سرخ/,
    enTokens: ['red', 'dwarf', 'trappist'],
    queryPhrase: 'red dwarf flare habitability',
  },
  {
    faPattern: /غول\s*سرخ/,
    enTokens: ['red', 'giant'],
    queryPhrase: 'red giant star',
  },
  {
    faPattern: /بیتلجوس|ابط\s*الجوزا/,
    enTokens: ['betelgeuse', 'supernova'],
    queryPhrase: 'Betelgeuse dimming supernova',
  },
  {
    faPattern: /سیاره\s*سرگردان|سیارات\s*یتیم/,
    enTokens: ['rogue', 'planet'],
    queryPhrase: 'rogue planet interstellar',
  },
  {
    faPattern: /مشتری\s*داغ/,
    enTokens: ['hot', 'jupiter'],
    queryPhrase: 'hot Jupiter exoplanet',
  },
  {
    faPattern: /پارادوکس\s*فرمی/,
    enTokens: ['fermi', 'paradox', 'alien'],
    queryPhrase: 'Fermi paradox',
  },
  {
    faPattern: /کره\s*دایسون|دایسون/,
    enTokens: ['dyson', 'sphere', 'technosignature'],
    queryPhrase: 'Dyson sphere technosignature',
  },
  {
    faPattern: /اومواموا|اوموآموا/,
    enTokens: ['oumuamua', 'interstellar'],
    queryPhrase: 'Oumuamua interstellar object',
  },
  {
    faPattern: /سیگنال\s*واو/,
    enTokens: ['wow', 'signal', 'seti'],
    queryPhrase: 'Wow signal SETI',
  },
  {
    faPattern: /زیست[\s‌]*نشانگر|بایوسیگنیچر/,
    enTokens: ['biosignature', 'dms', 'methane'],
    queryPhrase: 'exoplanet biosignature',
  },
  {
    faPattern: /فنا[\s‌]*نشانگر|تکنوسیگنیچر/,
    enTokens: ['technosignature', 'seti'],
    queryPhrase: 'technosignature SETI',
  },
  {
    faPattern: /طیف[\s‌]*سنجی|اسپکتروسکوپی/,
    enTokens: ['spectroscopy', 'spectrum', 'transmission'],
    queryPhrase: 'transmission spectroscopy',
  },
  {
    faPattern: /تراپیست|تراپست/,
    enTokens: ['trappist', 'exoplanet'],
    queryPhrase: 'TRAPPIST-1 exoplanets',
  },
  {
    faPattern: /کی\s*۲[\s-]*۱۸|k2-18/,
    enTokens: ['k2-18b', 'hycean', 'dms'],
    queryPhrase: 'K2-18b JWST DMS',
  },
  {
    faPattern: /تابش\s*زمینه\s*کیهانی|پس[\s‌]*زمینه\s*کیهانی/,
    enTokens: ['cmb', 'cosmic', 'microwave'],
    queryPhrase: 'cosmic microwave background CMB',
  },
  {
    faPattern: /تورم\s*کیهانی/,
    enTokens: ['inflation', 'early', 'universe'],
    queryPhrase: 'cosmic inflation',
  },
  {
    faPattern: /تنش\s*هابل|بحران\s*هابل/,
    enTokens: ['hubble', 'tension', 'expansion'],
    queryPhrase: 'Hubble tension cosmology',
  },
  {
    faPattern: /تار\s*کیهانی|وب\s*کیهانی/,
    enTokens: ['cosmic', 'web', 'filament'],
    queryPhrase: 'cosmic web filaments',
  },
  {
    faPattern: /تهی[\s‌]*جای\s*بوتس|خلاء\s*بزرگ/,
    enTokens: ['bootes', 'void'],
    queryPhrase: 'Bootes void cosmic void',
  },
  {
    faPattern: /جذاب[\s‌]*کننده\s*بزرگ/,
    enTokens: ['great', 'attractor', 'laniakea'],
    queryPhrase: 'Great Attractor Laniakea',
  },
  {
    faPattern: /زوال\s*خلأ|خلاء\s*کاذب/,
    enTokens: ['vacuum', 'decay', 'false'],
    queryPhrase: 'vacuum decay quantum field',
  },
  {
    faPattern: /آرتمیس/,
    enTokens: ['artemis', 'lunar', 'moon'],
    queryPhrase: 'Artemis lunar mission',
  },
  {
    faPattern: /اروپا\s*کلیپر/,
    enTokens: ['europa', 'clipper', 'plume'],
    queryPhrase: 'Europa Clipper mission',
  },
  {
    faPattern: /دراگون[\s‌]*فلای/,
    enTokens: ['dragonfly', 'titan'],
    queryPhrase: 'Dragonfly Titan mission',
  },
  {
    faPattern: /ورا\s*روبین|روبین/,
    enTokens: ['rubin', 'lsst', 'survey'],
    queryPhrase: 'Vera Rubin Observatory LSST',
  },
  {
    faPattern: /نانسی\s*گریس\s*رومن|تلسکوپ\s*رومن/,
    enTokens: ['roman', 'telescope', 'nasa'],
    queryPhrase: 'Nancy Grace Roman telescope',
  },
  {
    faPattern: /یوکلید/,
    enTokens: ['euclid', 'esa', 'dark'],
    queryPhrase: 'Euclid ESA telescope',
  },
  {
    faPattern: /پان[\s‌]*اسپرمیا|پانسپرمیا/,
    enTokens: ['panspermia', 'life', 'origin'],
    queryPhrase: 'panspermia astrobiology',
  },
  {
    faPattern: /اکستریموفیل|سخت[\s‌]*زیست/,
    enTokens: ['extremophile', 'subsurface', 'ocean'],
    queryPhrase: 'extremophiles ocean worlds',
  },
  {
    faPattern: /زمینی[\s‌]*سازی|ترافورمینگ/,
    enTokens: ['terraforming', 'mars', 'atmosphere'],
    queryPhrase: 'terraforming Mars',
  },
  {
    faPattern: /کمربند\s*کوپر|کایپر/,
    enTokens: ['kuiper', 'belt', 'trans-neptunian'],
    queryPhrase: 'Kuiper belt',
  },
  {
    faPattern: /ابر\s*اورت/,
    enTokens: ['oort', 'cloud', 'comet'],
    queryPhrase: 'Oort cloud',
  },
  {
    faPattern: /نقاط\s*لاگرانژ|لاگرانژ/,
    enTokens: ['lagrange', 'point', 'l2'],
    queryPhrase: 'Lagrange points L2',
  },
  {
    faPattern: /حد\s*روش/,
    enTokens: ['roche', 'limit', 'tidal'],
    queryPhrase: 'Roche limit tidal disruption',
  },
  {
    faPattern: /میدان\s*مغناطیسی|مگنتوسفر/,
    enTokens: ['magnetosphere', 'magnetic', 'field'],
    queryPhrase: 'planetary magnetosphere',
  },
  {
    faPattern: /طوفان\s*خورشیدی|فوران\s*خورشیدی/,
    enTokens: ['solar', 'flare', 'cme'],
    queryPhrase: 'solar flare CME',
  },
  {
    faPattern: /کهکشان\s*آندرومدا|آندرومدا/,
    enTokens: ['andromeda', 'milky', 'collision'],
    queryPhrase: 'Andromeda Milky Way merger',
  },
  {
    faPattern: /راه\s*شیری/,
    enTokens: ['milky', 'way', 'galaxy'],
    queryPhrase: 'Milky Way galaxy',
  },
  {
    faPattern: /دیسک\s*برافزایشی|برافزایش/,
    enTokens: ['accretion', 'disk', 'jet'],
    queryPhrase: 'accretion disk relativistic jet',
  },
  {
    faPattern: /موج\s*تداخلی|تداخل[\s‌]*سنجی/,
    enTokens: ['interferometry', 'eht', 'vlbi'],
    queryPhrase: 'interferometry Event Horizon Telescope',
  },
  {
    faPattern: /پالایش\s*داده|نویز/,
    enTokens: ['signal', 'noise', 'detection'],
    queryPhrase: 'signal detection astrophysics',
  },
  {
    faPattern: /ستاره\s*تابی|تابی/,
    enTokens: ['tabby', 'star', 'boyajian'],
    queryPhrase: 'Tabbys star dimming mystery',
  },
  {
    faPattern: /آریل/,
    enTokens: ['ariel', 'esa', 'exoplanet'],
    queryPhrase: 'ESA Ariel exoplanet mission',
  },
  {
    faPattern: /جویس/,
    enTokens: ['juice', 'esa', 'ganymede'],
    queryPhrase: 'ESA JUICE Jupiter moons',
  },
  {
    faPattern: /اکسیوم|اکسیون/,
    enTokens: ['axion', 'dark', 'matter'],
    queryPhrase: 'axion dark matter',
  },
  {
    faPattern: /دیسی|desi/,
    enTokens: ['desi', 'dark', 'energy'],
    queryPhrase: 'DESI dark energy evolving',
  },
  {
    faPattern: /آتشفشان\s*یخی|کریوولکان/,
    enTokens: ['cryovolcano', 'plume', 'ice'],
    queryPhrase: 'cryovolcanism icy moons',
  },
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
  stemmedCoreTerms: string[];
  anchorTerms: string[];
  allTerms: string[];
  hasPersianInput: boolean;
  mappedConcepts: string[];
  semanticVector: number[];
  matchedAxes: Array<{
    id: SemanticAxisId;
    labelFa: string;
    enLabel: string;
    weight: number;
  }>;
  disambiguation: TopicDisambiguationProfile;
}

function tokenizeNormalized(text: string): string[] {
  return normalizeTextForBrain(text)
    .split(/[^a-z0-9\u0600-\u06ff-]+/i)
    .map((t) => t.replace(/^-+|-+$/g, ''))
    .filter((t) => t.length >= 2 && !STOP_WORDS.has(t));
}

const SEMANTIC_PROFILE_CACHE_MAX = 64;
const semanticProfileCache = new Map<string, TopicSemanticProfile>();

export function buildTopicSemanticProfile(topic: string, brief = ''): TopicSemanticProfile {
  const safeTopic = typeof topic === 'string' ? topic : '';
  const safeBrief = typeof brief === 'string' ? brief : '';
  const cacheKey = JSON.stringify([safeTopic, safeBrief]);
  const cached = semanticProfileCache.get(cacheKey);
  if (cached) {
    semanticProfileCache.delete(cacheKey);
    semanticProfileCache.set(cacheKey, cached);
    return cached;
  }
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

  const disambiguation = detectTopicDisambiguation(safeTopic, safeBrief);
  const topicLatin = stripPersianForEnglishQuery(safeTopic, '');
  const topicEnTokens = tokenizeNormalized(topicLatin).filter((t) => /[a-z0-9]/i.test(t));
  const briefLatin = stripPersianForEnglishQuery(safeBrief, '');
  const briefEnTokens = tokenizeNormalized(briefLatin).filter((t) => /[a-z0-9]/i.test(t));

  const coreTerms = Array.from(new Set([...topicEnTokens, ...mappedTokens])).slice(0, 14);
  const stemmedCoreTerms = Array.from(
    new Set(coreTerms.map((t) => stemBrainToken(t)).filter((t) => t.length >= 2)),
  );
  const anchorTerms = Array.from(
    new Set(briefEnTokens.filter((t) => !coreTerms.includes(t))),
  ).slice(0, 12);
  const allTerms = Array.from(new Set([...coreTerms, ...anchorTerms]));

  let englishTopicSeed =
    mappedConcepts.length > 0 && topicEnTokens.length < 2
      ? Array.from(new Set([...mappedConcepts, ...topicEnTokens]))
          .join(' ')
          .trim()
      : topicLatin && topicLatin !== 'astrophysics space science'
        ? topicLatin
        : mappedConcepts.join(' ').trim() || 'deep space astrophysics';

  if (
    disambiguation.isAmbiguous &&
    disambiguation.canonicalDomainPhrase &&
    topicEnTokens.length <= 2
  ) {
    const seedWords = englishTopicSeed.toLowerCase().split(/\s+/);
    const extraAnchorWords = disambiguation.canonicalDomainPhrase
      .split(/\s+/)
      .filter((w) => !seedWords.includes(w.toLowerCase()))
      .slice(0, 3);
    if (extraAnchorWords.length > 0) {
      englishTopicSeed = `${englishTopicSeed} ${extraAnchorWords.join(' ')}`.trim();
    }
  }

  const semEncoded = encodeSemanticVector(
    `${safeTopic} ${safeBrief} ${mappedConcepts.join(' ')} ${disambiguation.canonicalDomainPhrase}`,
  );

  const result: TopicSemanticProfile = {
    rawTopic: safeTopic.trim(),
    rawBrief: safeBrief.trim(),
    englishTopicSeed,
    coreTerms,
    stemmedCoreTerms,
    anchorTerms,
    allTerms,
    hasPersianInput,
    mappedConcepts,
    semanticVector: semEncoded.vector,
    matchedAxes: semEncoded.matchedAxes.slice(0, 4).map((a) => ({
      id: a.id,
      labelFa: a.labelFa,
      enLabel: a.enLabel,
      weight: a.weight,
    })),
    disambiguation,
  };
  if (semanticProfileCache.size >= SEMANTIC_PROFILE_CACHE_MAX) {
    const oldestKey = semanticProfileCache.keys().next().value;
    if (oldestKey !== undefined) semanticProfileCache.delete(oldestKey);
  }
  semanticProfileCache.set(cacheKey, result);
  return result;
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
  const titleLower = normalizeTextForBrain(title);
  const corpusLower = normalizeTextForBrain(`${title} ${channel} ${desc.slice(0, 300)}`);
  const disambiguation =
    profile.disambiguation ?? detectTopicDisambiguation(profile.rawTopic, profile.rawBrief);
  const homonymEval = scoreHomonymDisambiguation(disambiguation, corpusLower);

  const hardNoise =
    isLikelyShortsFarmOrOffTopicCandidate({
      channelTitle: channel,
      videoTitle: title,
      durationSec: candidate.durationSec,
    }) ||
    homonymEval.isHomonymNoise ||
    (!SCIENCE_ANCHOR_RE.test(corpusLower) && HOMONYM_OR_OFFTOPIC_NOISE_RE.test(corpusLower));

  const titleStemSet = new Set(tokenizeStemmedForBrain(titleLower));
  const corpusStemSet = new Set(tokenizeStemmedForBrain(corpusLower));
  const matchedTerms: string[] = [];
  const reasons: string[] = [];
  let score = 0;

  let coreHitsTitle = 0;
  let coreHitsCorpus = 0;
  for (const term of profile.coreTerms) {
    const stemmedTerm = stemBrainToken(term);
    if (titleLower.includes(term) || (stemmedTerm && titleStemSet.has(stemmedTerm))) {
      coreHitsTitle += 1;
      matchedTerms.push(term);
    } else if (corpusLower.includes(term) || (stemmedTerm && corpusStemSet.has(stemmedTerm))) {
      coreHitsCorpus += 1;
      matchedTerms.push(term);
    }
  }

  let anchorHits = 0;
  for (const term of profile.anchorTerms) {
    const stemmedTerm = stemBrainToken(term);
    if (corpusLower.includes(term) || (stemmedTerm && corpusStemSet.has(stemmedTerm))) {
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

  const candVec = encodeSemanticVector(corpusLower);
  const topicVec =
    profile.semanticVector && profile.semanticVector.length > 0
      ? profile.semanticVector
      : encodeSemanticVector(`${profile.rawTopic} ${profile.rawBrief}`).vector;
  const semanticSim = cosineSimilarityVectors(topicVec, candVec.vector);
  if (semanticSim >= 0.25) {
    const simPoints = Math.min(18, Math.round(semanticSim * 18));
    score += simPoints;
    if (semanticSim >= 0.45) reasons.push(`semantic_vector:${semanticSim.toFixed(2)}`);
  }

  if (homonymEval.boost > 0) {
    score += homonymEval.boost;
    reasons.push(`homonym_anchored:${homonymEval.matchedPositiveAnchors.length}`);
  } else if (homonymEval.penalty > 0 && !homonymEval.isHomonymNoise) {
    score -= homonymEval.penalty;
    reasons.push('ambiguous_unanchored');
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
    } else if (candidate.durationSec > 182) {
      score += 5;
    } else if (candidate.durationSec > 0 && candidate.durationSec <= 75) {
      score -= 30;
      reasons.push('short_clip_penalty');
    } else if (candidate.durationSec > 75 && candidate.durationSec <= 182) {
      score -= 12;
      reasons.push('youtube_short_penalty');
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
  const conceptualAlignment =
    semanticSim >= 0.48 && candVec.matchedAxes.length > 0 && homonymEval.penalty === 0;
  const isRelevant =
    !hardNoise &&
    clamped >= minThreshold &&
    (profile.coreTerms.length === 0 ||
      matchedTerms.length > 0 ||
      conceptualAlignment ||
      SCIENCE_ANCHOR_RE.test(titleLower));
  const isNoise =
    hardNoise ||
    (profile.coreTerms.length >= 2 &&
      matchedTerms.length === 0 &&
      !conceptualAlignment &&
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
  titleArchetypes: Array<{
    pattern: string;
    count: number;
    exampleTitle: string;
  }>;
  semanticClusters: SemanticClusterSummary[];
  audienceQuestions: string[];
  audienceSignals: AudienceSignalClassification;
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
      relevantTitlesForArchetypes.push({
        title: r.title,
        weight: sc.score + 10,
      });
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
    const safeOutliers = Array.isArray(ch.topOutliers) ? ch.topOutliers : [];
    const outlierTitles = safeOutliers.map((o) => o.title).join(' ');
    const sc = scoreCandidateCoherence(profile, {
      title: `${ch.title} ${outlierTitles}`.trim(),
      channel: ch.title,
      views: ch.medianViews,
    });
    const isUnpopulatedChannelRecord =
      safeOutliers.length === 0 && !sc.reasons.includes('off_topic_or_shorts_noise');
    const adjustedScore = isUnpopulatedChannelRecord ? Math.max(sc.score, 45) : sc.score;
    chScoreSum += adjustedScore;
    if (sc.isRelevant || adjustedScore >= 25) chRel += 1;
    else if (sc.isNoise && !isUnpopulatedChannelRecord) chNoise += 1;
    recordChannelAppearance(ch.channelId, ch.title, 'channelAnalyzer', adjustedScore + 15);
    for (const o of safeOutliers.slice(0, 5)) {
      const osc = scoreCandidateCoherence(profile, {
        title: o.title,
        channel: ch.title,
        views: o.views,
        momentumScore: o.momentumScore,
      });
      if (osc.isRelevant) {
        relevantTitlesForArchetypes.push({
          title: o.title,
          weight: osc.score + 8,
        });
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
    .map(([pattern, val]) => ({
      pattern,
      count: val.count,
      exampleTitle: val.exampleTitle,
    }))
    .sort((a, b) => b.count - a.count);

  const allViComments: string[] = [];
  for (const vi of snapshot.videoIntelligence?.records ?? []) {
    for (const c of vi.topComments) {
      allViComments.push(c);
    }
  }
  const audienceSignals = classifyAudienceComments(allViComments);
  const audienceQuestions = audienceSignals.curiosityQuestions;
  const semanticClusters = clusterTitlesSemantically(
    relevantTitlesForArchetypes.map((t) => t.title),
    4,
  );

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
  if (semanticClusters.length > 0) {
    insightsFa.push(
      `خوشه مفهومی مسلط رقبا: ${semanticClusters[0].labelFa} (${semanticClusters[0].count} عنوان مرتبط).`,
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
  if (audienceSignals.misconceptions.length > 0) {
    insightsFa.push(
      `${audienceSignals.misconceptions.length} باور غلط رایج مخاطبان در کامنت‌ها کشف شد (مناسب برای قلاب ابطال در ابتدای سناریو).`,
    );
  }
  if (audienceSignals.skepticChallenges.length > 0) {
    insightsFa.push(
      `${audienceSignals.skepticChallenges.length} چالش روش‌شناسی/خطای اندازه‌گیری در دیدگاه مخاطبان شناسایی شد.`,
    );
  }
  if (profile.disambiguation.isAmbiguous && profile.disambiguation.disambiguationHintFa) {
    insightsFa.push(profile.disambiguation.disambiguationHintFa);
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
    semanticClusters,
    audienceQuestions,
    audienceSignals,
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

  const report = synthesizeFourEngineBrain({
    snapshot,
    topic: seedTopic,
    brief,
  });
  return {
    advisoryNote:
      'Deterministic local heuristic pre-analysis ONLY; inspect every raw snapshot record and verify independently.',
    overallTopicCoherenceScore: report.overallCoherence,
    ...(report.topicProfile.disambiguation.isAmbiguous
      ? {
          homonymDisambiguationLock: {
            headwords: report.topicProfile.disambiguation.matchedHeadwords,
            canonicalDomain: report.topicProfile.disambiguation.canonicalDomainPhrase,
            excludeTerms: report.topicProfile.disambiguation.exclusionTermsEn,
          },
        }
      : {}),
    topSemanticAxes: report.topicProfile.matchedAxes.slice(0, 3).map((a) => ({
      axis: a.enLabel,
      weight: a.weight,
    })),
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
    semanticTitleClusters: report.semanticClusters.slice(0, 3).map((c) => ({
      cluster: c.enLabel,
      count: c.count,
    })),
    audienceSignalsSummary: {
      curiosityQuestionsCount: report.audienceQuestions.length,
      misconceptionsCount: report.audienceSignals.misconceptions.length,
      skepticChallengesCount: report.audienceSignals.skepticChallenges.length,
      sampleQuestions: report.audienceQuestions.slice(0, 3),
      sampleMisconceptions: report.audienceSignals.misconceptions.slice(0, 2),
      sampleSkepticChallenges: report.audienceSignals.skepticChallenges.slice(0, 2),
    },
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

export interface ChannelEditorialBrainEvaluation {
  detectedPillarId: ResolvedChannelPillarId;
  resolvedPillarId: ResolvedChannelPillarId;
  pillarLabelFa: string;
  pillarConfidence: 'high' | 'medium' | 'low';
  pillarPinnedMismatch: boolean;
  detectedNarrativeMode: ResolvedNarrativeModeId;
  resolvedNarrativeMode: ResolvedNarrativeModeId;
  narrativeModeLabelFa: string;
  narrativeModeMismatch: boolean;
  productionLevel: ProductionLevelId;
  isTimelyDiscoveryTopic: boolean;
  isSensitiveOrSpeculativeLifeTopic: boolean;
  esaWebbAttributionNeeded: boolean;
  recommendedCosyCodes: CosyVoiceInstructionCode[];
  editorialFitScore: number;
  crossTabSynthesisFa: string;
  stageVerdictFa: string;
  editorialWarningsFa: string[];
  editorialInsightsFa: string[];
}

export interface SmartSettingDiffItem {
  key: keyof ProjectStudioPrefs;
  labelFa: string;
  currentLabelFa: string;
  recommendedLabelFa: string;
  reasonFa: string;
}

export interface SmartStudioSettingsRecommendation {
  recommendedPrefs: Partial<ProjectStudioPrefs>;
  applyPatch: Partial<ProjectStudioPrefs>;
  diffs: SmartSettingDiffItem[];
  diffCount: number;
  summaryFa: string;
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
  channelIdentity: ChannelEditorialBrainEvaluation;
  recommendedSettings: SmartStudioSettingsRecommendation;
  disambiguation: TopicDisambiguationProfile;
  semanticAxes: TopicSemanticProfile['matchedAxes'];
}

const STALE_CACHE_HOURS = 48;

const SENSITIVE_TRAGEDY_RE =
  /\b(apollo 1|challenger|columbia|disaster|tragedy|fatal|crew lost|death toll|died|extinction)\b|فاجعه|مرگ|کشته‌شد|انقراض/i;
const SPECULATIVE_LIFE_UAP_RE =
  /\b(alien|extraterrestrial|uap|ufo|biosignature|technosignature|dms|k2-18b|fermi paradox|dyson|seti|wow signal)\b|حیات\s*فرازمینی|موجودات\s*فضایی|زیست[\s‌]*نشانگر|فرازمینی/i;
const ESA_WEBB_LICENSE_RE =
  /\b(esa|esa\/webb|esawebb|euclid|juice|ariel|gaia)\b|esawebb\.org|esa\.int/i;
const VISUAL_2D_EVIDENCE_RE =
  /\b(spectrum|orbit|scale|size|layer|comparison|diagram|curve|wave|plume|horizon|disk|chart|jwst|hubble|alma|ligo|chandra|clipper)\b/i;

function parseVideoViews(v: LastRadarSession['items'][number]): number {
  const stat = v.stats.find((s) => /view/i.test(s.label)) ?? v.stats[0];
  if (!stat?.count) return 0;
  const raw = stat.count.replace(/,/g, '').trim().toUpperCase();
  const match = raw.match(/([0-9]+(?:\.[0-9]+)?)\s*([KMB])?/);
  if (!match) return 0;
  const num = Number(match[1]);
  if (!Number.isFinite(num)) return 0;
  const mult = match[2] === 'B' ? 1e9 : match[2] === 'M' ? 1e6 : match[2] === 'K' ? 1e3 : 1;
  return Math.round(num * mult);
}

function evaluateChannelIdentityForBrain(params: {
  topic: string;
  brief: string;
  prefs?: ProjectStudioPrefs;
  mode: 'research' | 'manual';
  stepper: ReturnType<typeof derivePipelineStepperState>;
  session?: ExternalResearchSession | null;
  synthesis: BrainSynthesisReport | null;
  engineTabMatches: EngineTabCacheMatch[];
  tabCaches?: {
    lastSearch?: LastSearchSession | null;
    lastRadar?: LastRadarSession | null;
    lastPython?: LastPythonScoutSession | null;
    lastChannel?: LastChannelAnalysisSession | null;
  };
  profile: TopicSemanticProfile;
}): ChannelEditorialBrainEvaluation {
  const {
    topic,
    brief,
    prefs,
    mode,
    stepper,
    session,
    synthesis,
    engineTabMatches,
    tabCaches,
    profile,
  } = params;

  const matchedTexts: string[] = [];
  for (const m of engineTabMatches) {
    if (m.status === 'matched_fresh' || m.status === 'matched_stale') {
      matchedTexts.push(m.queryOrTarget);
    }
  }
  const snapCorroborated = synthesis?.corroboratedVideos.slice(0, 4).map((v) => v.title) ?? [];
  const externalTitles = (session?.externalSources ?? [])
    .slice(0, 6)
    .map((s) => `${s.title} ${s.domain ?? s.url}`);
  const unfairAngle = session?.audit?.episodeBrief?.unfairAdvantageAngle ?? '';

  const identityCorpus = [
    topic,
    brief,
    ...profile.mappedConcepts,
    ...matchedTexts,
    ...snapCorroborated,
    ...externalTitles,
    unfairAngle,
  ]
    .filter(Boolean)
    .join(' ');

  const pillarDetection = detectChannelPillarDetailed(identityCorpus);
  const pinnedPillar = prefs?.pillar && prefs.pillar !== 'auto' ? prefs.pillar : null;
  const resolvedPillarId: ResolvedChannelPillarId = pinnedPillar ?? pillarDetection.id;
  const pillarPinnedMismatch = Boolean(
    pinnedPillar && pinnedPillar !== pillarDetection.id && pillarDetection.confidence === 'high',
  );
  const pillarMeta = getChannelPillarMeta(resolvedPillarId);

  const detectedNarrativeMode = detectNarrativeMode(identityCorpus, resolvedPillarId);
  const pinnedNarrative =
    prefs?.narrativeMode && prefs.narrativeMode !== 'auto' ? prefs.narrativeMode : null;
  const resolvedNarrativeMode: ResolvedNarrativeModeId = pinnedNarrative ?? detectedNarrativeMode;
  const narrativeModeMismatch = Boolean(
    pinnedNarrative &&
    pinnedNarrative !== detectedNarrativeMode &&
    (SPECULATIVE_LIFE_UAP_RE.test(identityCorpus) || pillarDetection.confidence === 'high'),
  );
  const narrativeMeta = getNarrativeModeMeta(resolvedNarrativeMode);

  const isTimelyDiscoveryTopic = TIMELY_DISCOVERY_RE.test(identityCorpus);
  const autoProductionLevel: ProductionLevelId = isTimelyDiscoveryTopic
    ? 'discovery_update'
    : 'standard';
  const productionLevel: ProductionLevelId =
    !prefs?.productionLevel || prefs.productionLevel === 'auto'
      ? autoProductionLevel
      : prefs.productionLevel;
  const prodMeta = getProductionLevelMeta(productionLevel);

  const isSensitiveOrSpeculativeLifeTopic =
    SENSITIVE_TRAGEDY_RE.test(identityCorpus) || SPECULATIVE_LIFE_UAP_RE.test(identityCorpus);
  const isTragicTopic = SENSITIVE_TRAGEDY_RE.test(identityCorpus);
  const isLifeUapTopic = SPECULATIVE_LIFE_UAP_RE.test(identityCorpus);

  const esaWebbAttributionNeeded =
    ESA_WEBB_LICENSE_RE.test(identityCorpus) ||
    (session?.externalSources ?? []).some((s) =>
      ESA_WEBB_LICENSE_RE.test(`${s.url} ${s.publisher}`),
    );

  const tone = prefs?.tone ?? 'entertainment';
  const promptMode = prefs?.mode ?? 'long';
  const recommendedCosyCodes = selectContextCosyVoiceCodes({
    tone,
    pillar: resolvedPillarId,
    narrativeMode: resolvedNarrativeMode,
    mode: promptMode,
  });

  // Cross-tab signal mining across standalone tabs + snapshot
  const radarMatched = engineTabMatches.find(
    (m) =>
      m.engineId === 'opportunityRadar' &&
      (m.status === 'matched_fresh' || m.status === 'matched_stale'),
  );
  const searchMatched = engineTabMatches.find(
    (m) =>
      m.engineId === 'youtubeSearch' &&
      (m.status === 'matched_fresh' || m.status === 'matched_stale'),
  );
  const pythonMatched = engineTabMatches.find(
    (m) =>
      m.engineId === 'pythonScout' &&
      (m.status === 'matched_fresh' || m.status === 'matched_stale'),
  );
  const channelMatched = engineTabMatches.find(
    (m) =>
      m.engineId === 'channelAnalyzer' &&
      (m.status === 'matched_fresh' || m.status === 'matched_stale'),
  );

  const radarItems = radarMatched ? (tabCaches?.lastRadar?.items ?? []) : [];
  const searchItems = searchMatched ? (tabCaches?.lastSearch?.items ?? []) : [];
  const breakoutRadarCount = radarItems.filter((item) => {
    const subs = item.channelId
      ? (tabCaches?.lastRadar?.subscriberCounts?.[item.channelId] ?? 0)
      : 0;
    const views = parseVideoViews(item);
    return subs > 0 && views > 0 && views / subs >= 2.5;
  }).length;
  const searchDurations = searchItems
    .map((v) => parseDurationToSecondsSimple(v.duration))
    .filter((d): d is number => d !== null && d > 0);
  const searchShortRatioPct =
    searchDurations.length >= 3
      ? Math.round((searchDurations.filter((d) => d <= 182).length / searchDurations.length) * 100)
      : 0;
  const staleTabLabels = engineTabMatches
    .filter((m) => m.status === 'matched_stale')
    .map((m) => m.labelFa);
  const differentTopicTabs = engineTabMatches
    .filter((m) => m.status === 'different_topic')
    .map((m) => m.labelFa);

  const editorialWarningsFa: string[] = [];
  const editorialInsightsFa: string[] = [];

  if (pillarPinnedMismatch) {
    const detectedMeta = getChannelPillarMeta(pillarDetection.id);
    editorialWarningsFa.push(
      `ناهماهنگی ستون V2.1: موضوع بیشتر به «${detectedMeta.labelFa}» می‌خورد نه «${pillarMeta.labelFa}».`,
    );
  }
  if (narrativeModeMismatch) {
    editorialWarningsFa.push(
      resolvedNarrativeMode === 'mechanism_scale' && isLifeUapTopic
        ? 'برای موضوعات شواهدِ باز/حیات فرازمینی، هویت V2.1 حالت «تحقیقی» و ارزیابی فرضیه‌های رقیب را توصیه می‌کند.'
        : `حالت روایت «${narrativeMeta.labelFa}» با الگوی شواهد موضوع ناهمخوان است؛ از ایجاد فرضیه رقیب ساختگی پرهیز کنید.`,
    );
  }
  if (isTragicTopic && (tone === 'casual' || tone === 'mindblowing')) {
    editorialWarningsFa.push(
      'طبق هویت V2.1، در موضوعات حساس/فاجعه لحن شوخ یا هیجان‌زده ممنوع است (لحن علمی یا آرام انتخاب کنید).',
    );
  }
  if (isLifeUapTopic && tone === 'mindblowing') {
    editorialWarningsFa.push(
      'قاعده V2.1 حیات/UAP: «ناشناخته ≠ بیگانه» — لحن Mindblowing ممکن است خطر کلیک‌بیت و خطای معرفتی بسازد.',
    );
  }
  if (esaWebbAttributionNeeded) {
    editorialWarningsFa.push(
      'مجوز ESA/Webb (CC BY 4.0): اعتبار فقط در دیسکریپشن کافی نیست — ذکر نام روی تصویر یا تیتراژ الزامی است.',
    );
  }
  if (searchShortRatioPct >= 55 && promptMode === 'long') {
    editorialWarningsFa.push(
      `در تب یوتیوب سرچ ${searchShortRatioPct}٪ نتایج شورتس است؛ برای سناریوی بلند به شواهد عمیق و دیاگرام ۲D نیاز دارید.`,
    );
  }
  if (staleTabLabels.length > 0) {
    editorialWarningsFa.push(
      `داده تب ${staleTabLabels.join(' و ')} قدیمی‌تر از ۴۸ ساعت است؛ برای کشف تازه رفرش پیشنهاد می‌شود.`,
    );
  }

  // Positive Channel Identity Insights
  const cosyPreview = recommendedCosyCodes.slice(0, 4).join(', ');
  editorialInsightsFa.push(
    `هویت V2.1: «${pillarMeta.labelFa}» · ${narrativeMeta.labelFa} · سطح ${prodMeta.labelFa} · CosyVoice: ${cosyPreview}`,
  );
  if (unfairAngle) {
    editorialInsightsFa.push(
      `زاویه برنده در برابر الگوهای تکراری یوتیوب: ${unfairAngle.slice(0, 95)}`,
    );
  } else if (synthesis?.corroboratedVideos[0]) {
    editorialInsightsFa.push(
      `قاعده Show How We Know: با ابزار اندازه‌گیری واقعی از «${synthesis.corroboratedVideos[0].title.slice(0, 52)}» فراتر بروید.`,
    );
  }
  if (VISUAL_2D_EVIDENCE_RE.test(identityCorpus)) {
    editorialInsightsFa.push(
      'ظرفیت ۲D (Cavalry/Natron): موضوع از نمودار طیف/مدار/مقیاس و برچسب بصری [OBSERVED IMAGE]/[MEASURED DATA] پشتیبانی می‌کند.',
    );
  }
  if (isTimelyDiscoveryTopic && productionLevel !== 'discovery_update') {
    editorialInsightsFa.push(
      'اصل ۷۵/۲۵ ماندگاری V2.1: خبر تازه را به یک بینش فیزیکی پایدار گره بزنید تا ویدیو تاریخ‌مصرف نگیرد.',
    );
  }

  // Concise Cross-Tab Synthesis Verdict (fits cleanly in 1-2 lines)
  const matchedFreshTabs = engineTabMatches.filter((m) => m.status === 'matched_fresh');
  const matchedStaleTabs = engineTabMatches.filter((m) => m.status === 'matched_stale');
  const matchedTabs = [...matchedFreshTabs, ...matchedStaleTabs];
  let crossTabSynthesisFa: string;
  if (matchedTabs.length > 0) {
    const signalParts: string[] = [];
    if (breakoutRadarCount > 0) {
      signalParts.push(`${breakoutRadarCount} جهش وایرال (Views/Sub بالا) در رادار`);
    }
    if (pythonMatched) {
      signalParts.push(`${pythonMatched.count} داده پایتون اسکات`);
    }
    if (channelMatched) {
      signalParts.push(`الگوی کانال ${channelMatched.queryOrTarget.slice(0, 26)}`);
    }
    if (searchMatched && breakoutRadarCount === 0) {
      signalParts.push(
        `${searchMatched.count} نتیجه سرچ با انطباق ${searchMatched.coherenceScore}٪`,
      );
    }
    const offTopicNote =
      differentTopicTabs.length > 0 && differentTopicTabs.length < 4
        ? ` (${differentTopicTabs.slice(0, 2).join('، ')} روی موضوع دیگری است)`
        : '';
    const leadAngle = synthesis?.titleArchetypes[0]
      ? `تیتر غالب رقبا «${synthesis.titleArchetypes[0].pattern}» است — برتری با ${pillarMeta.centralQuestionFa}`
      : `مناسب ستون «${pillarMeta.enLabel}» با تمرکز بر Show How We Know`;
    crossTabSynthesisFa = `${signalParts.join(' + ') || `${matchedTabs.length} تب هم‌موضوع`}${offTopicNote}؛ ${leadAngle}.`;
  } else if (synthesis && synthesis.corroboratedVideos.length > 0) {
    const topArch = synthesis.titleArchetypes[0]?.pattern ?? 'Mechanism / Discovery';
    crossTabSynthesisFa = `هم‌ترازی ${synthesis.corroboratedVideos.length} ویدئوی ۴موتوره روی الگوی «${topArch}»؛ بهترین تمایز V2.1: «${pillarMeta.centralQuestionFa}».`;
  } else if (differentTopicTabs.length > 0) {
    crossTabSynthesisFa = `تب‌های باز فعلی (${differentTopicTabs.slice(0, 2).join('، ')}) مربوط به پروژه دیگری هستند؛ اسکن رادار/سرچ روی «${profile.englishTopicSeed}» دید رقابتی V2.1 را باز می‌کند.`;
  } else {
    crossTabSynthesisFa = `تشخیص مغز برای این موضوع: «${pillarMeta.labelFa}» با روایت «${narrativeMeta.labelFa}» — تمرکز بر شواهد ابزارمحور برای فرار از محتوای تکراری یوتیوب.`;
  }

  // Editorial Fit Score (0-100)
  const peerCount = (session?.externalSources ?? []).filter(
    (s) => s.peerReviewed && !s.isPreprint,
  ).length;
  const instCount = (session?.externalSources ?? []).filter(
    (s) => s.sourceType === 'institutional' || s.sourceType === 'primary',
  ).length;
  let editorialFitScore = 62;
  if (pillarDetection.confidence === 'high') editorialFitScore += 10;
  else if (pillarDetection.confidence === 'medium') editorialFitScore += 5;
  if (!pillarPinnedMismatch) editorialFitScore += 5;
  else editorialFitScore -= 12;
  if (!narrativeModeMismatch) editorialFitScore += 5;
  else editorialFitScore -= 10;
  if (VISUAL_2D_EVIDENCE_RE.test(identityCorpus)) editorialFitScore += 5;
  if (unfairAngle) editorialFitScore += 7;
  if (peerCount > 0 || instCount > 0) editorialFitScore += 6;
  if (matchedFreshTabs.length > 0 || (synthesis?.corroboratedVideos.length ?? 0) > 0) {
    editorialFitScore += 4;
  } else if (matchedStaleTabs.length > 0) {
    editorialFitScore -= 3;
  }
  if (isTragicTopic && (tone === 'casual' || tone === 'mindblowing')) editorialFitScore -= 18;
  if (isLifeUapTopic && tone === 'mindblowing') editorialFitScore -= 12;
  if (mode === 'manual' && brief.length < 20 && !topic) editorialFitScore -= 15;
  editorialFitScore = Math.max(25, Math.min(100, editorialFitScore));

  // Stage-aware editorial mentor line
  let stageVerdictFa: string;
  if (mode === 'manual') {
    stageVerdictFa =
      brief.length >= 25
        ? `آماده تولید در چارچوب «${pillarMeta.labelFa}» (${narrativeMeta.labelFa}) با کدهای CosyVoice ${cosyPreview}.`
        : `موضوع به ستون «${pillarMeta.labelFa}» نگاشت شد؛ افزودن ۱ جمله توضیح علمی، ریسک کلیشه‌شدن پرامپت دستی را کم می‌کند.`;
  } else if (!stepper.hasStep1Done) {
    stageVerdictFa = `پیشنهاد مرحله ۱: کوئری‌های AI را دقیقاً برای «${pillarMeta.enLabel}» (${narrativeMeta.enLabel}) قفل کنید تا دیتای همنام وارد نشود.`;
  } else if (!stepper.hasStep2Done) {
    stageVerdictFa = `آماده استخراج سیگنال‌های وایرال و پرسش‌های مخاطب برای «${pillarMeta.labelFa}».`;
  } else if (!stepper.hasStep3Done) {
    stageVerdictFa = isLifeUapTopic
      ? 'در مرحله ۳ حتمأ منابع داوری‌شده متعارض و caveats خطا را ثبت کنید تا مرز «شواهد vs فرضیه» رعایت شود.'
      : `در ممیزی Stage B زاویه غیرتکراری (فراتر از noun-swap) را برای «${pillarMeta.labelFa}» قفل کنید.`;
  } else if (!stepper.hasStep4Done) {
    stageVerdictFa =
      'در مرحله ۴ شکاف شواهد و تعادل علم/داستان را کامل کنید تا امتیاز انسانی‌سازی پرامپت افت نکند.';
  } else {
    stageVerdictFa = `تأیید هویت V2.1 (${editorialFitScore}٪): آماده نگاشت «شواهد ← مکانیزم ← ابهام باز» و خروجی دوفایلی CosyVoice (${cosyPreview}).`;
  }

  return {
    detectedPillarId: pillarDetection.id,
    resolvedPillarId,
    pillarLabelFa: pillarMeta.labelFa,
    pillarConfidence: pillarDetection.confidence,
    pillarPinnedMismatch,
    detectedNarrativeMode,
    resolvedNarrativeMode,
    narrativeModeLabelFa: narrativeMeta.labelFa,
    narrativeModeMismatch,
    productionLevel,
    isTimelyDiscoveryTopic,
    isSensitiveOrSpeculativeLifeTopic,
    esaWebbAttributionNeeded,
    recommendedCosyCodes,
    editorialFitScore,
    crossTabSynthesisFa,
    stageVerdictFa,
    editorialWarningsFa,
    editorialInsightsFa,
  };
}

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

const TONE_LABELS_FA: Record<NonNullable<ProjectStudioPrefs['tone']>, string> = {
  entertainment: 'سرگرمی فضایی + علم سبک',
  cinematic: 'سینمایی',
  scientific: 'علمی دقیق',
  storytelling: 'قصه‌گو',
  casual: 'صمیمی',
  news: 'خبری/فوری',
  mindblowing: 'شگفت‌انگیز',
  calm: 'آرام و مستند',
  debunk: 'راستی‌آزمایی و ابطال',
};

const AUDIENCE_DEPTH_LABELS_FA: Record<NonNullable<ProjectStudioPrefs['audienceDepth']>, string> = {
  broad: 'عمومی هوشمند',
  deep: 'تحلیلی و عمیق',
  story: 'داستان‌محور',
};

export function recommendSmartStudioSettings(params: {
  topic: string;
  brief?: string;
  prefs?: ProjectStudioPrefs;
  channelIdentity: ChannelEditorialBrainEvaluation;
  synthesis?: BrainSynthesisReport | null;
  semanticAxes?: TopicSemanticProfile['matchedAxes'];
}): SmartStudioSettingsRecommendation {
  const { topic, brief = '', prefs, channelIdentity, synthesis, semanticAxes = [] } = params;
  const corpus = `${topic} ${brief}`.trim();
  const isTragic = SENSITIVE_TRAGEDY_RE.test(corpus);
  const isLifeUap = SPECULATIVE_LIFE_UAP_RE.test(corpus);
  const isTimely = channelIdentity.isTimelyDiscoveryTopic;
  const hasMisconceptions = (synthesis?.audienceSignals?.misconceptions?.length ?? 0) > 0;
  const hasSkeptics = (synthesis?.audienceSignals?.skepticChallenges?.length ?? 0) > 0;
  const isTechnicalInstrument = semanticAxes.some(
    (a) => a.id === 'instrumentation_measurement' || a.id === 'quantum_relativity',
  );

  // Determine smart tone based on topic semantics, V2.1 guardrails, and viewer comments
  let recTone: NonNullable<ProjectStudioPrefs['tone']> = 'entertainment';
  let toneReasonFa = 'هویت اصلی کانال: سرگرمی فضایی + علم سبک، زنده و پرکشش.';
  if (isTragic) {
    recTone = 'calm';
    toneReasonFa = 'برای موضوعات حساس/فاجعه، لحن آرام و محترمانه قفل شد.';
  } else if (hasMisconceptions) {
    recTone = 'debunk';
    toneReasonFa = 'به دلیل وجود باورهای غلط در کامنت‌ها، لحن راستی‌آزمایی/ابطال پیشنهاد شد.';
  } else if (isTimely) {
    recTone = 'news';
    toneReasonFa = 'موضوع رصد تازه است؛ لحن خبری/تحلیلی فوری با اصل ۷۵/۲۵ ماندگاری پیشنهاد شد.';
  } else if (channelIdentity.detectedNarrativeMode === 'investigation') {
    recTone = 'storytelling';
    toneReasonFa = 'بر پایه حالت روایت تحقیقی V2.1، لحن قصه‌گوی مبتنی بر شواهد انتخاب شد.';
  } else if (
    semanticAxes.some((a) => a.id === 'compact_objects_gravity' || a.id === 'cosmology_dark')
  ) {
    recTone = 'cinematic';
    toneReasonFa = 'موضوع کیهان‌شناسی/اجرام فشرده ظرفیت سینمایی و مقیاس‌بندی بالا دارد.';
  }

  const recPillar = channelIdentity.detectedPillarId;
  const recNarrativeMode = channelIdentity.detectedNarrativeMode;
  const recProductionLevel: ProductionLevelId = isTimely
    ? 'discovery_update'
    : semanticAxes.length >= 2 || isTechnicalInstrument || hasSkeptics
      ? 'signature'
      : 'standard';

  const recAudienceDepth: NonNullable<ProjectStudioPrefs['audienceDepth']> =
    isTechnicalInstrument || hasSkeptics
      ? 'deep'
      : recNarrativeMode === 'investigation'
        ? 'story'
        : 'broad';

  const recLongLength: NonNullable<ProjectStudioPrefs['longLength']> =
    recProductionLevel === 'signature' ? '18-25m' : isTimely ? '8-10m' : '12-15m';
  const recShortLength: NonNullable<ProjectStudioPrefs['shortLength']> = '45-60s';

  const recommendedPrefs: Partial<ProjectStudioPrefs> = {
    pillar: recPillar,
    narrativeMode: recNarrativeMode,
    productionLevel: recProductionLevel,
    tone: recTone,
    audienceDepth: recAudienceDepth,
    longLength: recLongLength,
    shortLength: recShortLength,
    requireWebVerification: true,
    includeChannelIdentity: true,
    includeCosyVoicePlan: true,
  };

  // Never touch mode/manualTopic/manualBrief/promptSourceMode so research fingerprint stays intact!
  const applyPatch: Partial<ProjectStudioPrefs> = {};
  const diffs: SmartSettingDiffItem[] = [];

  const curPillar = prefs?.pillar ?? 'auto';
  if (curPillar !== 'auto' && curPillar !== recPillar) {
    applyPatch.pillar = recPillar;
    diffs.push({
      key: 'pillar',
      labelFa: 'ستون محتوایی V2.1',
      currentLabelFa: getChannelPillarMeta(curPillar).labelFa,
      recommendedLabelFa: getChannelPillarMeta(recPillar).labelFa,
      reasonFa: 'تناسب معنایی بالاتر با محورهای موضوع.',
    });
  } else if (curPillar === 'auto') {
    // Keep pillar as 'auto' when unset or let resolved detection work cleanly; recommend explicitly if needed
  }

  const curNarrative = prefs?.narrativeMode ?? 'auto';
  if (curNarrative !== 'auto' && curNarrative !== recNarrativeMode) {
    applyPatch.narrativeMode = recNarrativeMode;
    diffs.push({
      key: 'narrativeMode',
      labelFa: 'حالت روایت',
      currentLabelFa: getNarrativeModeMeta(curNarrative).labelFa,
      recommendedLabelFa: getNarrativeModeMeta(recNarrativeMode).labelFa,
      reasonFa: isLifeUap
        ? 'برای موضوعات شواهدِ باز باید فرضیه رقیب بررسی شود.'
        : 'هماهنگ با ساختار علمی موضوع.',
    });
  }

  const curProd = prefs?.productionLevel ?? 'auto';
  if (curProd !== 'auto' && curProd !== recProductionLevel) {
    applyPatch.productionLevel = recProductionLevel;
    diffs.push({
      key: 'productionLevel',
      labelFa: 'سطح تولید',
      currentLabelFa: getProductionLevelMeta(curProd).labelFa,
      recommendedLabelFa: getProductionLevelMeta(recProductionLevel).labelFa,
      reasonFa: isTimely
        ? 'موضوع رصد تازه (Discovery Update) است.'
        : 'عمق داده‌های موضوع سطح پرچم‌دار را پشتیبانی می‌کند.',
    });
  }

  const curTone = prefs?.tone ?? 'entertainment';
  if (curTone !== recTone) {
    applyPatch.tone = recTone;
    diffs.push({
      key: 'tone',
      labelFa: 'لحن روایت',
      currentLabelFa: TONE_LABELS_FA[curTone],
      recommendedLabelFa: TONE_LABELS_FA[recTone],
      reasonFa: toneReasonFa,
    });
  }

  const curDepth = prefs?.audienceDepth ?? 'broad';
  if (curDepth !== recAudienceDepth) {
    applyPatch.audienceDepth = recAudienceDepth;
    diffs.push({
      key: 'audienceDepth',
      labelFa: 'عمق مخاطب',
      currentLabelFa: AUDIENCE_DEPTH_LABELS_FA[curDepth],
      recommendedLabelFa: AUDIENCE_DEPTH_LABELS_FA[recAudienceDepth],
      reasonFa: 'تنظیم بر اساس پیچیدگی ابزار و شواهد موضوع.',
    });
  }

  const curLongLen = prefs?.longLength ?? '12-15m';
  if ((prefs?.mode ?? 'long') === 'long' && curLongLen !== recLongLength) {
    applyPatch.longLength = recLongLength;
    diffs.push({
      key: 'longLength',
      labelFa: 'زمان ویدئوی بلند',
      currentLabelFa: curLongLen,
      recommendedLabelFa: recLongLength,
      reasonFa: 'متناسب با سطح تولید پیشنهادی و کشش داستانی موضوع.',
    });
  }

  if (prefs?.requireWebVerification === false) {
    applyPatch.requireWebVerification = true;
    diffs.push({
      key: 'requireWebVerification',
      labelFa: 'راستی‌آزمایی وب',
      currentLabelFa: 'غیرفعال',
      recommendedLabelFa: 'فعال',
      reasonFa: 'حفظ استاندارد منابع داوری‌شده V2.1.',
    });
  }
  if (prefs?.includeChannelIdentity === false) {
    applyPatch.includeChannelIdentity = true;
    diffs.push({
      key: 'includeChannelIdentity',
      labelFa: 'هویت کانال V2.1',
      currentLabelFa: 'غیرفعال',
      recommendedLabelFa: 'فعال',
      reasonFa: 'قفل کیفیت سناریو و هویت یکپارچه کانال.',
    });
  }
  if (prefs?.includeCosyVoicePlan === false) {
    applyPatch.includeCosyVoicePlan = true;
    diffs.push({
      key: 'includeCosyVoicePlan',
      labelFa: 'پلن CosyVoice',
      currentLabelFa: 'غیرفعال',
      recommendedLabelFa: 'فعال',
      reasonFa: 'الزامی برای خروجی استاندارد دوفایلی گویندگی.',
    });
  }

  const diffCount = diffs.length;
  const summaryFa =
    diffCount > 0
      ? `${diffCount} تنظیم استودیو قابل بهینه‌سازی با تحلیل موضوع است (${diffs
          .slice(0, 2)
          .map((d) => `${d.labelFa} ← ${d.recommendedLabelFa}`)
          .join(' · ')}).`
      : `تنظیمات فعلی استودیو با هویت و محور معنایی موضوع کاملاً هم‌تراز است (${TONE_LABELS_FA[recTone]} · ${getProductionLevelMeta(recProductionLevel).labelFa}).`;

  return {
    recommendedPrefs,
    applyPatch,
    diffs,
    diffCount,
    summaryFa,
  };
}

export function resolveActiveProjectTopicAndBrief(
  project: Pick<ResearchProject, 'name' | 'description'>,
  prefs?: Pick<ProjectStudioPrefs, 'promptSourceMode' | 'manualTopic' | 'manualBrief'>,
): { mode: 'research' | 'manual'; topic: string; brief: string } {
  const mode = prefs?.promptSourceMode ?? 'research';
  const topic = (
    mode === 'manual' ? prefs?.manualTopic?.trim() || project.name : project.name
  ).trim();
  const brief = (
    mode === 'manual'
      ? prefs?.manualBrief?.trim() || project.description?.trim() || ''
      : project.description?.trim() || ''
  ).trim();
  return { mode, topic, brief };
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
  const { mode, topic, brief } = resolveActiveProjectTopicAndBrief(params.project, params.prefs);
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
  const freshCacheCount = engineTabMatches.filter((m) => m.status === 'matched_fresh').length;
  const staleCacheCount = engineTabMatches.filter((m) => m.status === 'matched_stale').length;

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

  const channelIdentity = evaluateChannelIdentityForBrain({
    topic,
    brief,
    prefs: params.prefs,
    mode,
    stepper,
    session,
    synthesis,
    engineTabMatches,
    tabCaches: params.tabCaches,
    profile,
  });

  const recommendedSettings = recommendSmartStudioSettings({
    topic,
    brief,
    prefs: params.prefs,
    channelIdentity,
    synthesis,
    semanticAxes: profile.matchedAxes,
  });

  const diagnosticsFa: string[] = [];
  const insightsFa: string[] = [];

  if (topicDriftDetailFa) diagnosticsFa.push(topicDriftDetailFa);
  if (mode === 'research' && params.hasYtKey === false) {
    diagnosticsFa.push('کلید YouTube Data API ثبت نشده است — موتورهای محلی اجرا نمی‌شوند.');
  }
  diagnosticsFa.push(...channelIdentity.editorialWarningsFa);
  if (matchedCacheCount > 0) {
    insightsFa.push(
      `${matchedCacheCount} تب موتور مستقل از قبل داده هم‌موضوع با این پروژه دارد (${engineTabMatches
        .filter((m) => m.status === 'matched_fresh' || m.status === 'matched_stale')
        .map((m) => `${m.labelFa}: ${m.count}`)
        .join(' · ')}).`,
    );
  }
  if (profile.matchedAxes.length > 0) {
    insightsFa.push(
      `محورهای معنایی فعال: ${profile.matchedAxes
        .slice(0, 2)
        .map((a) => a.labelFa)
        .join(' · ')}`,
    );
  }
  insightsFa.push(...channelIdentity.editorialInsightsFa);
  if (synthesis) {
    insightsFa.push(...synthesis.insightsFa);
    diagnosticsFa.push(...synthesis.warningsFa);
  } else if (profile.disambiguation.isAmbiguous && profile.disambiguation.disambiguationHintFa) {
    insightsFa.push(profile.disambiguation.disambiguationHintFa);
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
        detailFa: channelIdentity.stageVerdictFa,
        priority: 'ready',
      },
      synthesis: null,
      channelIdentity,
      recommendedSettings,
      disambiguation: profile.disambiguation,
      semanticAxes: profile.matchedAxes,
    };
  }

  // Research mode readiness & next best action
  let readinessScore = 5;
  if (stepper.hasStep1Done) readinessScore += 22;
  if (stepper.hasStep2Done) readinessScore += 28;
  if (stepper.hasStep3Done) readinessScore += 25;
  if (stepper.hasStep4Done) readinessScore += 20;
  if (!stepper.hasStep2Done && staleCacheCount > 0 && freshCacheCount === 0) {
    readinessScore = Math.max(0, readinessScore - 4);
  }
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
        'برای اجرای ۴ موتور داخلی در مرحله ۲، ابتدا کلید API را از آیکون چرخ‌دنده (تنظیمات و ابزارها) در نوار بالای برنامه ثبت کنید.',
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
    channelIdentity,
    recommendedSettings,
    disambiguation: profile.disambiguation,
    semanticAxes: profile.matchedAxes,
  };
}
