/**
 * Embedded Pure-TypeScript Semantic Vector, Morphological & Disambiguation Engine.
 *
 * Replaces fragile multi-megabyte ONNX/WASM HuggingFace downloads (which fail on
 * React Native Hermes / offline Android builds) with a zero-dependency 16-axis
 * astrophysics concept vector space, morphological stemmer, homonym disambiguator,
 * and audience signal classifier. Runs in <1ms cleanly across Web, Android, and Node.
 */

export type SemanticAxisId =
  | 'solar_physics'
  | 'compact_objects_gravity'
  | 'cosmology_dark'
  | 'exoplanets_habitability'
  | 'solar_system_worlds'
  | 'stars_transients'
  | 'astrobiology_seti_uap'
  | 'telescopes_missions'
  | 'quantum_relativity'
  | 'planetary_geophysics_weather'
  | 'small_bodies_impacts'
  | 'tragedy_safety'
  | 'timely_breaking_discovery'
  | 'instrumentation_measurement'
  | 'scale_mechanism_explained'
  | 'human_spaceflight';

export interface SemanticAxisMeta {
  id: SemanticAxisId;
  labelFa: string;
  enLabel: string;
  terms: ReadonlyArray<readonly [string, number]>;
}

export const SEMANTIC_AXES: readonly SemanticAxisMeta[] = [
  {
    id: 'solar_physics',
    labelFa: 'فیزیک خورشید و هلیوسفر',
    enLabel: 'Solar Physics & Heliosphere',
    terms: [
      ['sun', 2.2],
      ['solar', 2.6],
      ['sunlight', 1.6],
      ['sunspot', 2.4],
      ['corona', 2.5],
      ['coronal', 2.5],
      ['photosphere', 2.6],
      ['chromosphere', 2.6],
      ['heliosphere', 2.6],
      ['heliopause', 2.5],
      ['solar flare', 2.8],
      ['flare', 1.8],
      ['cme', 2.6],
      ['coronal mass ejection', 3.0],
      ['solar wind', 2.8],
      ['parker solar probe', 3.0],
      ['parker', 1.9],
      ['nuclear fusion', 2.4],
      ['fusion', 1.8],
      ['plasma', 1.7],
      ['prominence', 2.1],
      ['geomagnetic', 2.2],
      ['carrington', 2.5],
      ['خورشید', 2.5],
      ['تاج خورشیدی', 2.9],
      ['طوفان خورشیدی', 2.8],
      ['فوران خورشیدی', 2.7],
      ['لکه خورشیدی', 2.6],
    ],
  },
  {
    id: 'compact_objects_gravity',
    labelFa: 'اجرام فشرده و گرانش',
    enLabel: 'Compact Objects & Gravity',
    terms: [
      ['black hole', 3.0],
      ['event horizon', 2.8],
      ['singularity', 2.6],
      ['schwarzschild', 2.7],
      ['accretion', 2.4],
      ['accretion disk', 2.8],
      ['hawking radiation', 2.8],
      ['neutron star', 2.7],
      ['magnetar', 2.7],
      ['pulsar', 2.6],
      ['quasar', 2.6],
      ['blazar', 2.6],
      ['gravitational wave', 2.9],
      ['gravitational lensing', 2.7],
      ['gravity', 1.9],
      ['ligo', 2.6],
      ['eht', 2.5],
      ['ton 618', 2.8],
      ['phoenix a', 2.8],
      ['sagittarius a', 2.8],
      ['m87', 2.5],
      ['tidal disruption', 2.6],
      ['spaghettification', 2.7],
      ['سیاهچاله', 3.0],
      ['افق رویداد', 2.8],
      ['ستاره نوترونی', 2.7],
      ['امواج گرانشی', 2.8],
      ['همگرایی گرانشی', 2.7],
      ['تپ اختر', 2.6],
      ['مگنتار', 2.7],
    ],
  },
  {
    id: 'cosmology_dark',
    labelFa: 'کیهان‌شناسی و بخش تاریک',
    enLabel: 'Cosmology & Dark Sector',
    terms: [
      ['universe', 2.0],
      ['cosmos', 2.0],
      ['cosmology', 2.5],
      ['big bang', 2.8],
      ['dark matter', 2.9],
      ['dark energy', 2.9],
      ['hubble tension', 2.9],
      ['cmb', 2.7],
      ['cosmic microwave background', 3.0],
      ['cosmic web', 2.7],
      ['inflation', 2.3],
      ['redshift', 2.4],
      ['expansion', 2.0],
      ['filament', 2.1],
      ['void', 1.8],
      ['bootes void', 2.8],
      ['great attractor', 2.8],
      ['laniakea', 2.6],
      ['desi', 2.6],
      ['euclid', 2.5],
      ['axion', 2.5],
      ['wimp', 2.3],
      ['کیهان', 2.2],
      ['مهبانگ', 2.8],
      ['بیگ بنگ', 2.8],
      ['ماده تاریک', 2.9],
      ['انرژی تاریک', 2.9],
      ['تنش هابل', 2.9],
      ['تابش زمینه کیهانی', 2.9],
      ['کهکشان', 2.1],
    ],
  },
  {
    id: 'exoplanets_habitability',
    labelFa: 'سیارات فراخورشیدی و زیست‌پذیری',
    enLabel: 'Exoplanets & Habitability',
    terms: [
      ['exoplanet', 2.9],
      ['habitable', 2.5],
      ['habitability', 2.6],
      ['biosignature', 2.9],
      ['k2-18b', 3.0],
      ['dms', 2.5],
      ['hycean', 2.7],
      ['trappist', 2.8],
      ['kepler', 2.3],
      ['proxima', 2.4],
      ['super-earth', 2.7],
      ['hot jupiter', 2.7],
      ['rogue planet', 2.7],
      ['goldilocks', 2.4],
      ['transmission spectroscopy', 2.8],
      ['atmosphere', 2.0],
      ['ocean world', 2.6],
      ['diamond rain', 2.5],
      ['glass rain', 2.5],
      ['فراخورشیدی', 2.9],
      ['زیست پذیر', 2.6],
      ['زیست نشانگر', 2.9],
      ['بایوسیگنیچر', 2.8],
      ['مشتری داغ', 2.6],
      ['سیاره سرگردان', 2.6],
    ],
  },
  {
    id: 'solar_system_worlds',
    labelFa: 'اجرام منظومه شمسی و قمرها',
    enLabel: 'Solar System Worlds & Moons',
    terms: [
      ['solar system', 2.6],
      ['mars', 2.5],
      ['martian', 2.4],
      ['venus', 2.5],
      ['mercury', 2.4],
      ['jupiter', 2.5],
      ['saturn', 2.5],
      ['uranus', 2.5],
      ['neptune', 2.5],
      ['pluto', 2.5],
      ['europa', 2.5],
      ['enceladus', 2.7],
      ['titan', 2.5],
      ['ganymede', 2.6],
      ['io', 2.0],
      ['triton', 2.5],
      ['subsurface ocean', 2.8],
      ['rings', 1.8],
      ['red spot', 2.4],
      ['moon', 1.8],
      ['lunar', 2.2],
      ['مریخ', 2.6],
      ['زهره', 2.5],
      ['عطارد', 2.5],
      ['مشتری', 2.4],
      ['زحل', 2.5],
      ['اورانوس', 2.5],
      ['نپتون', 2.5],
      ['پلوتو', 2.5],
      ['اروپا', 2.4],
      ['تیتان', 2.5],
      ['انسلادوس', 2.7],
      ['اقیانوس زیرسطحی', 2.8],
    ],
  },
  {
    id: 'stars_transients',
    labelFa: 'ستارگان و پدیده‌های گذرا',
    enLabel: 'Stars & High-Energy Transients',
    terms: [
      ['star', 1.8],
      ['stellar', 2.2],
      ['supernova', 2.8],
      ['hypernova', 2.8],
      ['kilonova', 2.9],
      ['gamma ray burst', 2.9],
      ['grb', 2.6],
      ['fast radio burst', 2.9],
      ['frb', 2.7],
      ['red giant', 2.6],
      ['white dwarf', 2.6],
      ['brown dwarf', 2.6],
      ['red dwarf', 2.6],
      ['betelgeuse', 2.8],
      ['nebula', 2.4],
      ['protostar', 2.6],
      ['main sequence', 2.4],
      ['nuclear', 1.7],
      ['ابرنواختر', 2.8],
      ['کیلونوا', 2.9],
      ['انفجار سریع رادیویی', 2.9],
      ['پرتو گاما', 2.8],
      ['کوتوله سفید', 2.6],
      ['کوتوله سرخ', 2.6],
      ['غول سرخ', 2.6],
      ['سحابی', 2.4],
    ],
  },
  {
    id: 'astrobiology_seti_uap',
    labelFa: 'حیات فرازمینی، SETI و معماها',
    enLabel: 'Astrobiology, SETI & Open Anomalies',
    terms: [
      ['astrobiology', 2.8],
      ['alien', 2.4],
      ['extraterrestrial', 2.7],
      ['seti', 2.8],
      ['technosignature', 2.9],
      ['fermi paradox', 2.9],
      ['dyson sphere', 2.9],
      ['oumuamua', 2.9],
      ['wow signal', 2.9],
      ['uap', 2.5],
      ['ufo', 2.2],
      ['drake equation', 2.8],
      ['panspermia', 2.7],
      ['kardashev', 2.8],
      ['tabby star', 2.8],
      ['حیات فرازمینی', 2.9],
      ['موجودات فضایی', 2.7],
      ['پارادوکس فرمی', 2.9],
      ['کره دایسون', 2.9],
      ['اومواموا', 2.8],
      ['فنانشانگر', 2.8],
    ],
  },
  {
    id: 'telescopes_missions',
    labelFa: 'تلسکوپ‌ها و مأموریت‌های فضایی',
    enLabel: 'Observatories & Space Missions',
    terms: [
      ['jwst', 2.9],
      ['james webb', 2.9],
      ['hubble', 2.6],
      ['vera rubin', 2.9],
      ['lsst', 2.7],
      ['voyager', 2.8],
      ['cassini', 2.7],
      ['new horizons', 2.8],
      ['juno', 2.5],
      ['europa clipper', 2.9],
      ['dragonfly', 2.6],
      ['chandra', 2.5],
      ['alma', 2.5],
      ['gaia', 2.5],
      ['roman', 2.3],
      ['ariel', 2.3],
      ['esa', 1.8],
      ['nasa', 1.6],
      ['جیمز وب', 2.9],
      ['هابل', 2.6],
      ['وویجر', 2.8],
      ['ورا روبین', 2.9],
      ['کاسینی', 2.7],
    ],
  },
  {
    id: 'quantum_relativity',
    labelFa: 'فیزیک نظری، نسبیت و زمان',
    enLabel: 'Relativity, Quantum & Time',
    terms: [
      ['relativity', 2.7],
      ['time dilation', 2.9],
      ['spacetime', 2.8],
      ['wormhole', 2.8],
      ['speed of light', 2.6],
      ['quantum', 2.3],
      ['entanglement', 2.5],
      ['hawking', 2.5],
      ['entropy', 2.4],
      ['multiverse', 2.4],
      ['string theory', 2.4],
      ['vacuum decay', 2.8],
      ['false vacuum', 2.8],
      ['tachyon', 2.5],
      ['alcubierre', 2.7],
      ['نسبیت', 2.7],
      ['اتساع زمان', 2.9],
      ['فضازمان', 2.8],
      ['کرمچاله', 2.8],
      ['سرعت نور', 2.6],
      ['کوانتوم', 2.4],
    ],
  },
  {
    id: 'planetary_geophysics_weather',
    labelFa: 'اقلیم و زمین‌فیزیک سیاره‌ای',
    enLabel: 'Planetary Geophysics & Extreme Weather',
    terms: [
      ['magnetic field', 2.5],
      ['magnetosphere', 2.7],
      ['aurora', 2.5],
      ['olympus mons', 2.8],
      ['great red spot', 2.8],
      ['hexagonal storm', 2.8],
      ['geyser', 2.4],
      ['cryovolcano', 2.8],
      ['dust storm', 2.4],
      ['tidally locked', 2.8],
      ['eyeball planet', 2.8],
      ['runaway greenhouse', 2.9],
      ['شفق قطبی', 2.6],
      ['میدان مغناطیسی', 2.5],
      ['قفل کشندی', 2.8],
      ['آتشفشان یخی', 2.8],
    ],
  },
  {
    id: 'small_bodies_impacts',
    labelFa: 'سیارک‌ها، دنباله‌دارها و برخوردها',
    enLabel: 'Asteroids, Comets & Impacts',
    terms: [
      ['asteroid', 2.7],
      ['comet', 2.6],
      ['meteor', 2.3],
      ['meteorite', 2.5],
      ['oort cloud', 2.8],
      ['kuiper belt', 2.8],
      ['apophis', 2.9],
      ['bennu', 2.8],
      ['dart', 2.5],
      ['chicxulub', 2.9],
      ['psyche', 2.6],
      ['interstellar', 2.2],
      ['سیارک', 2.7],
      ['دنباله دار', 2.6],
      ['ابر اورت', 2.8],
      ['کمربند کویپر', 2.8],
    ],
  },
  {
    id: 'tragedy_safety',
    labelFa: 'مأموریت‌های پرریسک و ایمنی فضایی',
    enLabel: 'Spaceflight Failures & Safety History',
    terms: [
      ['apollo 1', 3.0],
      ['apollo 13', 2.9],
      ['challenger', 2.9],
      ['columbia', 2.7],
      ['soyuz 1', 2.9],
      ['soyuz 11', 2.9],
      ['tragedy', 2.5],
      ['disaster', 2.5],
      ['fatal', 2.4],
      ['crew lost', 2.7],
      ['kessler syndrome', 2.9],
      ['space debris', 2.6],
      ['فاجعه', 2.6],
      ['آپولو ۱', 3.0],
      ['چلنجر', 2.9],
      ['سندرم کسلر', 2.9],
    ],
  },
  {
    id: 'timely_breaking_discovery',
    labelFa: 'کشف تازه و رصدهای روز',
    enLabel: 'Timely Breaking Discovery',
    terms: [
      [String(new Date().getUTCFullYear() - 1), 2.0],
      [String(new Date().getUTCFullYear()), 2.2],
      [String(new Date().getUTCFullYear() + 1), 2.2],
      ['breaking', 2.5],
      ['just discovered', 2.7],
      ['just announced', 2.7],
      ['new discovery', 2.5],
      ['preprint', 2.4],
      ['arxiv', 2.4],
      ['latest', 1.8],
      ['retracted', 2.6],
      ['کشف تازه', 2.7],
      ['خبر جدید', 2.5],
      ['پری پرینت', 2.4],
    ],
  },
  {
    id: 'instrumentation_measurement',
    labelFa: 'ابزار دقیق، طیف‌سنجی و اندازه‌گیری',
    enLabel: 'Instrumentation, Spectroscopy & Limits',
    terms: [
      ['spectroscopy', 2.8],
      ['spectrum', 2.5],
      ['interferometry', 2.8],
      ['coronagraph', 2.8],
      ['infrared', 2.4],
      ['x-ray', 2.4],
      ['radio telescope', 2.7],
      ['error bar', 2.7],
      ['calibration', 2.6],
      ['detection limit', 2.8],
      ['sigma', 2.5],
      ['light curve', 2.7],
      ['طیف سنجی', 2.8],
      ['تداخل سنجی', 2.8],
      ['منحنی نور', 2.6],
      ['خطای اندازه گیری', 2.5],
    ],
  },
  {
    id: 'scale_mechanism_explained',
    labelFa: 'مکانیزم فیزیکی و درک مقیاس',
    enLabel: 'Physical Mechanism & Scale Comparison',
    terms: [
      ['how does', 1.8],
      ['why does', 1.8],
      ['inside', 1.7],
      ['scale', 2.2],
      ['size comparison', 2.6],
      ['mechanism', 2.4],
      ['explained', 1.9],
      ['physics of', 2.3],
      ['core', 1.8],
      ['layers', 2.1],
      ['temperature', 2.0],
      ['pressure', 2.0],
      ['density', 2.1],
      ['مکانیزم', 2.4],
      ['مقیاس', 2.4],
      ['درون', 1.9],
      ['چگونه', 1.7],
      ['چرا', 1.7],
    ],
  },
  {
    id: 'human_spaceflight',
    labelFa: 'مأموریت‌های سرنشین‌دار و فناوری',
    enLabel: 'Human Spaceflight & Spacecraft Engineering',
    terms: [
      ['artemis', 2.7],
      ['apollo', 2.3],
      ['starship', 2.5],
      ['iss', 2.4],
      ['astronaut', 2.5],
      ['spacesuit', 2.5],
      ['propulsion', 2.4],
      ['ion drive', 2.5],
      ['lagrange point', 2.6],
      ['آرتمیس', 2.7],
      ['آپولو', 2.4],
      ['فضانورد', 2.6],
      ['استارشیپ', 2.5],
      ['ایستگاه فضایی', 2.5],
    ],
  },
];

const STEM_SUFFIX_RE =
  /(ations?|ments?|nesses?|ities|izing|ises?|ized|ising|ingly|edly|able|ible|ally|ical|ings?|ers?|est|ful|less|ous|ive|ies|ed|es|s)$/i;

const IRREGULAR_STEMS: Readonly<Record<string, string>> = {
  galaxies: 'galaxy',
  galactic: 'galaxy',
  supernovae: 'supernova',
  supernovas: 'supernova',
  nebulae: 'nebula',
  nebulas: 'nebula',
  quasars: 'quasar',
  pulsars: 'pulsar',
  magnetars: 'magnetar',
  exoplanets: 'exoplanet',
  planetary: 'planet',
  planets: 'planet',
  solar: 'solar',
  coronal: 'corona',
  coronas: 'corona',
  gravitational: 'gravity',
  gravitation: 'gravity',
  relativistic: 'relativity',
  spectroscopic: 'spectroscopy',
  spectra: 'spectrum',
  spectral: 'spectrum',
  lunar: 'moon',
  martian: 'mars',
  jovian: 'jupiter',
  venusian: 'venus',
  mercurian: 'mercury',
  asteroids: 'asteroid',
  comets: 'comet',
  auroras: 'aurora',
  aurorae: 'aurora',
  moons: 'moon',
  stars: 'star',
  stellar: 'star',
  flares: 'flare',
  flaring: 'flare',
  flared: 'flare',
  orbiting: 'orbit',
  orbited: 'orbit',
  merging: 'merge',
  merged: 'merge',
  lensing: 'lens',
  sunspots: 'sunspot',
  telescopes: 'telescope',
  blackholes: 'blackhole',
};

export function normalizeTextForBrain(text: string): string {
  return (text || '')
    .toLowerCase()
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[\u200c\u200f]/g, ' ')
    .replace(/['’`]/g, '')
    .replace(/\bblack\s*holes?\b/g, 'black hole')
    .replace(/\bevent\s*horizons?\b/g, 'event horizon')
    .replace(/\bdark\s*matter\b/g, 'dark matter')
    .replace(/\bdark\s*energy\b/g, 'dark energy')
    .replace(/\bneutron\s*stars?\b/g, 'neutron star')
    .replace(/\bwhite\s*dwarfs?\b/g, 'white dwarf')
    .replace(/\bred\s*giants?\b/g, 'red giant')
    .replace(/\bbrown\s*dwarfs?\b/g, 'brown dwarf')
    .replace(/\bbig\s*bang\b/g, 'big bang')
    .replace(/\bworm\s*holes?\b/g, 'wormhole')
    .replace(/\bsolar\s*system\b/g, 'solar system')
    .replace(/\s+/g, ' ')
    .trim();
}

export function stemBrainToken(token: string): string {
  const clean = token.toLowerCase().trim();
  if (!clean) return '';
  if (IRREGULAR_STEMS[clean]) return IRREGULAR_STEMS[clean];
  if (clean.length <= 3 || /[\u0600-\u06FF]/.test(clean)) return clean;
  if (/[^a-z]/i.test(clean)) return clean;
  const stripped = clean.replace(STEM_SUFFIX_RE, '');
  if (stripped.length >= 3) return stripped;
  return clean;
}

export function tokenizeStemmedForBrain(text: string): string[] {
  const norm = normalizeTextForBrain(text);
  return norm
    .split(/[^a-z0-9\u0600-\u06ff-]+/i)
    .map((t) => stemBrainToken(t.replace(/^-+|-+$/g, '')))
    .filter((t) => t.length >= 2);
}

export interface SemanticVectorResult {
  vector: number[];
  norm: number;
  matchedAxes: Array<{
    id: SemanticAxisId;
    labelFa: string;
    enLabel: string;
    weight: number;
    matchedTerms: string[];
  }>;
}

export function encodeSemanticVector(text: string): SemanticVectorResult {
  const normText = normalizeTextForBrain(text);
  const stemmedSet = new Set(tokenizeStemmedForBrain(normText));
  const rawScores = Array.from({ length: SEMANTIC_AXES.length }, () => 0);
  const axisHits: SemanticVectorResult['matchedAxes'] = [];

  for (let i = 0; i < SEMANTIC_AXES.length; i += 1) {
    const axis = SEMANTIC_AXES[i];
    let weightSum = 0;
    const matchedTerms: string[] = [];

    for (const [term, w] of axis.terms) {
      const termLower = term.toLowerCase();
      let matched = false;
      if (termLower.includes(' ') || /[\u0600-\u06FF]/.test(termLower)) {
        const escaped = termLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const boundaryRe = /[\u0600-\u06FF]/.test(termLower)
          ? new RegExp(escaped, 'i')
          : new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, 'i');
        matched = boundaryRe.test(normText);
      } else {
        const stemmedTerm = stemBrainToken(termLower);
        if (stemmedSet.has(stemmedTerm)) {
          matched = true;
        } else {
          const escaped = termLower.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          matched = new RegExp(`\\b${escaped}\\b`, 'i').test(normText);
        }
      }
      if (matched) {
        weightSum += w;
        matchedTerms.push(term);
      }
    }

    rawScores[i] = weightSum;
    if (weightSum > 0) {
      axisHits.push({
        id: axis.id,
        labelFa: axis.labelFa,
        enLabel: axis.enLabel,
        weight: Number(weightSum.toFixed(2)),
        matchedTerms: matchedTerms.slice(0, 6),
      });
    }
  }

  let sqSum = 0;
  for (let i = 0; i < rawScores.length; i += 1) {
    sqSum += rawScores[i] * rawScores[i];
  }
  const norm = Math.sqrt(sqSum);
  const vector = norm > 0 ? rawScores.map((s) => s / norm) : rawScores;
  axisHits.sort((a, b) => b.weight - a.weight);

  return { vector, norm, matchedAxes: axisHits };
}

export function cosineSimilarityVectors(a: readonly number[], b: readonly number[]): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  for (let i = 0; i < len; i += 1) {
    dot += a[i] * b[i];
  }
  return Math.max(0, Math.min(1, dot));
}

interface HomonymRule {
  headword: string;
  triggerRe: RegExp;
  canonicalDomainPhrase: string;
  positiveAnchors: readonly string[];
  noisePatterns: readonly RegExp[];
  exclusionTermsEn: readonly string[];
  hintFa: string;
}

const HOMONYM_DISAMBIGUATION_RULES: readonly HomonymRule[] = [
  {
    headword: 'sun',
    triggerRe: /(?:^|\b)(?:sun|خورشید)(?:\b|$)/i,
    canonicalDomainPhrase: 'Sun star solar corona photosphere astrophysics',
    positiveAnchors: [
      'solar',
      'corona',
      'coronal',
      'photosphere',
      'chromosphere',
      'heliosphere',
      'sunspot',
      'flare',
      'cme',
      'parker',
      'fusion',
      'star',
      'plasma',
      'earth',
      'planet',
      'nasa',
      'esa',
      'astrophysics',
      'astronomy',
      'space',
      'orbit',
      'magnetic',
      'خورشید',
    ],
    noisePatterns: [
      /\b(?:the sun newspaper|sun uk|sun sports?|sun showbiz|daily sun|sun online)\b/i,
      /\b(?:sun microsystems|oracle sun|sun java|sparc)\b/i,
      /\b(?:sunglass(?:es)?|sunscreen|sunblock|sunburn|tanning|capri sun|sunbed|suntan)\b/i,
      /\b(?:sunrise yoga|sunset chill|sunny day|sunday service|sunflower)\b/i,
    ],
    exclusionTermsEn: ['newspaper', 'sunglasses', 'sunscreen', 'sunflower', 'sunday'],
    hintFa:
      'واژه «sun» چندمعناست؛ مغز داخلی نتایج غیرنجومی (روزنامه The Sun، شرکت Sun، عینک آفتابی و موسیقی) را خودکار حذف می‌کند.',
  },
  {
    headword: 'mercury',
    triggerRe: /(?:^|\b)(?:mercury|عطارد)(?:\b|$)/i,
    canonicalDomainPhrase: 'Mercury planet messenger bepicolombo solar system',
    positiveAnchors: [
      'planet',
      'solar system',
      'messenger',
      'bepicolombo',
      'orbit',
      'crater',
      'sun',
      'nasa',
      'esa',
      'space',
      'astronomy',
    ],
    noisePatterns: [
      /\b(?:freddie mercury|queen band|bohemian rhapsody)\b/i,
      /\b(?:mercury thermometer|mercury poisoning|liquid metal mercury|quicksilver|element 80)\b/i,
      /\b(?:mercury retrograde|astrology|horoscope|zodiac|tarot)\b/i,
      /\b(?:ford mercury|mercury marine|outboard motor)\b/i,
    ],
    exclusionTermsEn: ['freddie', 'thermometer', 'poisoning', 'astrology', 'horoscope'],
    hintFa:
      'واژه «Mercury» همنام دارد (فردی مرکوری، فلز جیوه، طالع‌بینی)؛ مغز تنها معنای سیاره عطارد را نگه می‌دارد.',
  },
  {
    headword: 'europa',
    triggerRe: /(?:^|\b)(?:europa|اروپا)(?:\b|$)/i,
    canonicalDomainPhrase: 'Europa moon Jupiter subsurface ocean Clipper',
    positiveAnchors: [
      'moon',
      'jupiter',
      'jovian',
      'clipper',
      'ocean',
      'ice',
      'plume',
      'galilean',
      'nasa',
      'juice',
      'space',
    ],
    noisePatterns: [
      /\b(?:europa league|uefa|football|soccer|champions league|match highlights|goals|club)\b/i,
      /\b(?:europa park|roller coaster|europapark|hotel europa)\b/i,
      /\b(?:europacorp|eastern europe travel|europe tour)\b/i,
    ],
    exclusionTermsEn: ['uefa', 'league', 'football', 'soccer', 'park'],
    hintFa:
      '«Europa» با لیگ اروپا و پارک اروپا هم‌نام است؛ مغز نتایج فوتبال/گردشگری را برای حفظ قمر مشتری فیلتر می‌کند.',
  },
  {
    headword: 'titan',
    triggerRe: /(?:^|\b)(?:titan|تیتان)(?:\b|$)/i,
    canonicalDomainPhrase: 'Titan moon Saturn methane lakes Huygens Dragonfly',
    positiveAnchors: [
      'saturn',
      'moon',
      'methane',
      'dragonfly',
      'huygens',
      'cassini',
      'atmosphere',
      'nasa',
      'esa',
      'space',
    ],
    noisePatterns: [
      /\b(?:attack on titan|aot|eren|levi|anime|manga)\b/i,
      /\b(?:titanfall|tennessee titans|nfl|teen titans|titanic|titan watch|submersible)\b/i,
    ],
    exclusionTermsEn: ['anime', 'attack', 'titanfall', 'nfl', 'titanic'],
    hintFa:
      '«Titan» همنام انیمه Attack on Titan و بازی Titanfall است؛ مغز معنای قمر زحل را قفل می‌کند.',
  },
  {
    headword: 'galaxy',
    triggerRe: /(?:^|\b)(?:galaxy|کهکشان)(?:\b|$)/i,
    canonicalDomainPhrase: 'galaxy astrophysics stars dark matter telescope',
    positiveAnchors: [
      'stars',
      'milky way',
      'andromeda',
      'jwst',
      'hubble',
      'cosmology',
      'universe',
      'redshift',
      'black hole',
      'space',
    ],
    noisePatterns: [
      /\b(?:samsung galaxy|galaxy s\d+|galaxy z|galaxy buds|unboxing|camera test)\b/i,
      /\b(?:guardians of the galaxy|marvel|super mario galaxy|star wars galaxy)\b/i,
    ],
    exclusionTermsEn: ['samsung', 'smartphone', 'guardians', 'marvel'],
    hintFa:
      '«Galaxy» با گوشی Samsung Galaxy و فیلم Marvel هم‌نام است؛ مغز نتایج فناوری/سینمایی را غربال می‌کند.',
  },
  {
    headword: 'corona',
    triggerRe: /(?:^|\b)(?:corona|تاج خورشیدی)(?:\b|$)/i,
    canonicalDomainPhrase: 'solar corona astrophysics sun Parker Solar Probe plasma',
    positiveAnchors: [
      'solar',
      'sun',
      'plasma',
      'parker',
      'magnetic',
      'flare',
      'space',
      'astrophysics',
    ],
    noisePatterns: [/\b(?:coronavirus|covid|covid-19|pandemic|vaccine|corona beer|modelo)\b/i],
    exclusionTermsEn: ['covid', 'coronavirus', 'virus', 'beer'],
    hintFa:
      '«Corona» همنام ویروس و نوشیدنی است؛ مغز فقط معنای تاج خورشیدی و فیزیک پلاسما را معتبر می‌داند.',
  },
  {
    headword: 'methuselah',
    triggerRe: /(?:^|\b)(?:methuselah|hd\s*140283|متوشالح|متوسالح)(?:\b|$)/i,
    canonicalDomainPhrase: 'HD 140283 Methuselah star age universe Hubble Gaia astrophysics',
    positiveAnchors: [
      'star',
      'hd 140283',
      'hd140283',
      'subgiant',
      'metal-poor',
      'population ii',
      'older than the universe',
      'universe',
      'big bang',
      'hubble',
      'gaia',
      'parallax',
      'billion years',
      'globular cluster',
      'astrophysics',
      'astronomy',
      'cosmology',
      'space',
      'telescope',
      'nasa',
      'esa',
    ],
    noisePatterns: [
      /\b(?:genesis|bible|biblical|patriarch|old testament|lived 969|969 years|enoch|lamech|noah)\b/i,
      /\b(?:bristlecone pine|methuselah tree|oldest tree|ancient tree|white mountains|inyo national forest)\b/i,
      /\b(?:methuselah foundation|anti[- ]aging|longevity prize|wine bottle|champagne 6 liter)\b/i,
    ],
    exclusionTermsEn: ['bible', 'genesis', 'patriarch', 'bristlecone', 'tree', 'wine'],
    hintFa:
      '«Methuselah / HD 140283» با شخصیت کتاب مقدس متوشالح، درخت کاج ۴۸۵۰ ساله و بطری شراب هم‌نام است؛ مغز تنها معنای ستاره شگفت‌انگیز HD 140283 را نگه می‌دارد.',
  },
  {
    headword: 'venus',
    triggerRe: /(?:^|\b)(?:venus|زهره)(?:\b|$)/i,
    canonicalDomainPhrase: 'Venus planet atmosphere clouds sulfuric acid phosphine',
    positiveAnchors: [
      'planet',
      'atmosphere',
      'clouds',
      'phosphine',
      'sulfuric',
      'greenhouse',
      'davinci',
      'veritas',
      'envision',
      'nasa',
      'esa',
      'space',
      'orbit',
      'solar system',
    ],
    noisePatterns: [
      /\b(?:venus williams|tennis|wimbledon|serena|gillette venus|razor|shaving)\b/i,
      /\b(?:venus de milo|botticelli|birth of venus|statue|painting|venus flytrap)\b/i,
    ],
    exclusionTermsEn: ['williams', 'tennis', 'razor', 'flytrap', 'botticelli'],
    hintFa: '«Venus» با تنیس، تیغ اصلاح و مجسمه هم‌نام است؛ مغز معنای سیاره زهره را قفل می‌کند.',
  },
  {
    headword: 'mars',
    triggerRe: /(?:^|\b)(?:mars|مریخ)(?:\b|$)/i,
    canonicalDomainPhrase: 'Mars planet rover perseverance curiosity jezero',
    positiveAnchors: [
      'planet',
      'rover',
      'perseverance',
      'curiosity',
      'ingenuity',
      'jezero',
      'crater',
      'olympus mons',
      'nasa',
      'esa',
      'orbit',
      'space',
      'red planet',
    ],
    noisePatterns: [
      /\b(?:bruno mars|mars bar|mars chocolate|mars wrigley|30 seconds to mars|veronica mars)\b/i,
    ],
    exclusionTermsEn: ['bruno', 'chocolate', 'wrigley', 'veronica'],
    hintFa: '«Mars» با برونو مارس و شکلات هم‌نام است؛ مغز تنها معنای سیاره مریخ را نگه می‌دارد.',
  },
  {
    headword: 'jupiter',
    triggerRe: /(?:^|\b)(?:jupiter|مشتری)(?:\b|$)/i,
    canonicalDomainPhrase: 'Jupiter gas giant great red spot juno moons',
    positiveAnchors: [
      'planet',
      'gas giant',
      'great red spot',
      'juno',
      'galilean',
      'europa',
      'io',
      'ganymede',
      'nasa',
      'esa',
      'space',
      'orbit',
    ],
    noisePatterns: [
      /\b(?:jupiter florida|jupiter island|jupiter real estate|jupiter notebook|jupyter)\b/i,
      /\b(?:jupiter ascending|roman god jupiter|jupiter motorcycle|tvs jupiter)\b/i,
    ],
    exclusionTermsEn: ['florida', 'notebook', 'jupyter', 'tvs', 'ascending'],
    hintFa: '«Jupiter» با شهر، نوت‌بوک و برند هم‌نام است؛ مغز معنای سیاره مشتری را قفل می‌کند.',
  },
  {
    headword: 'saturn',
    triggerRe: /(?:^|\b)(?:saturn|زحل)(?:\b|$)/i,
    canonicalDomainPhrase: 'Saturn planet rings cassini enceladus titan',
    positiveAnchors: [
      'planet',
      'rings',
      'cassini',
      'enceladus',
      'titan',
      'hexagon',
      'nasa',
      'esa',
      'space',
      'orbit',
      'gas giant',
    ],
    noisePatterns: [
      /\b(?:sega saturn|saturn car|saturn ion|saturn vue|general motors saturn|saturn return astrology)\b/i,
    ],
    exclusionTermsEn: ['sega', 'car', 'astrology', 'vue'],
    hintFa: '«Saturn» با کنسول سگا و خودرو هم‌نام است؛ مغز معنای سیاره زحل را نگه می‌دارد.',
  },
  {
    headword: 'voyager',
    triggerRe: /(?:^|\b)(?:voyager|وویجر)(?:\b|$)/i,
    canonicalDomainPhrase: 'Voyager 1 2 NASA spacecraft interstellar heliopause',
    positiveAnchors: [
      'nasa',
      'jpl',
      'spacecraft',
      'interstellar',
      'heliopause',
      'golden record',
      'pale blue dot',
      'deep space network',
      'probe',
      'space',
    ],
    noisePatterns: [
      /\b(?:star trek voyager|janeway|seven of nine|episode|season|hotel voyager|voyager crypto|voyager digital|honda voyager|chrysler voyager)\b/i,
    ],
    exclusionTermsEn: ['trek', 'janeway', 'crypto', 'chrysler', 'hotel'],
    hintFa: '«Voyager» با سریال Star Trek و رمزارز هم‌نام است؛ مغز فضاپیمای ناسا را قفل می‌کند.',
  },
  {
    headword: 'aurora',
    triggerRe: /(?:^|\b)(?:aurora|شفق)(?:\b|$)/i,
    canonicalDomainPhrase: 'aurora borealis australis solar wind magnetosphere',
    positiveAnchors: [
      'borealis',
      'australis',
      'solar wind',
      'geomagnetic',
      'magnetosphere',
      'cme',
      'northern lights',
      'space weather',
      'nasa',
      'ionosphere',
    ],
    noisePatterns: [
      /\b(?:aurora singer|aurora aksnes|disney aurora|sleeping beauty|princess aurora|aurora colorado|aurora illinois|aurora kinase|aurora software)\b/i,
    ],
    exclusionTermsEn: ['disney', 'princess', 'colorado', 'singer', 'kinase'],
    hintFa:
      '«Aurora» با خواننده، پرنسس دیزنی و نام شهر هم‌نام است؛ مغز شفق قطبی/مغناطیسی را نگه می‌دارد.',
  },
  {
    headword: 'pluto',
    triggerRe: /(?:^|\b)(?:pluto|پلوتو)(?:\b|$)/i,
    canonicalDomainPhrase: 'Pluto dwarf planet kuiper belt new horizons',
    positiveAnchors: [
      'dwarf planet',
      'kuiper',
      'new horizons',
      'charon',
      'sputnik planitia',
      'nitrogen ice',
      'nasa',
      'space',
      'orbit',
    ],
    noisePatterns: [
      /\b(?:pluto tv|disney pluto|mickey mouse|pluto dog|pluto rapper|future pluto|pluto astrology)\b/i,
    ],
    exclusionTermsEn: ['tv', 'disney', 'mickey', 'dog', 'astrology'],
    hintFa: '«Pluto» با Pluto TV و سگ دیزنی هم‌نام است؛ مغز سیاره کوتوله پلوتو را فیلتر می‌کند.',
  },
  {
    headword: 'pulsar',
    triggerRe: /(?:^|\b)(?:pulsar|تپ‌اختر)(?:\b|$)/i,
    canonicalDomainPhrase: 'pulsar neutron star radio beam millisecond astrophysics',
    positiveAnchors: [
      'neutron star',
      'radio',
      'millisecond',
      'magnetar',
      'supernova',
      'timing array',
      'nanograv',
      'beam',
      'spin',
      'astrophysics',
      'telescope',
    ],
    noisePatterns: [
      /\b(?:bajaj pulsar|pulsar motorcycle|pulsar bike|pulsar watch|pulsar thermal|pulsar scope|nissan pulsar)\b/i,
    ],
    exclusionTermsEn: ['bajaj', 'motorcycle', 'bike', 'watch', 'nissan'],
    hintFa: '«Pulsar» با موتورسیکلت باجاج و ساعت هم‌نام است؛ مغز معنای ستاره نوترونی را نگه می‌دارد.',
  },
  {
    headword: 'nova',
    triggerRe: /(?:^|\b)(?:nova|نواختر)(?:\b|$)/i,
    canonicalDomainPhrase: 'nova star white dwarf eruption astronomy supernova',
    positiveAnchors: [
      'star',
      'white dwarf',
      'eruption',
      'binary',
      'supernova',
      'kilonova',
      'telescope',
      'astronomy',
      'light curve',
      'nasa',
    ],
    noisePatterns: [
      /\b(?:chevy nova|fashion nova|nova launcher|pbs nova tv guide|huawei nova|bossa nova|nova scotia|villanova|supernova sneaker)\b/i,
    ],
    exclusionTermsEn: ['chevy', 'fashion', 'launcher', 'huawei', 'bossa', 'scotia'],
    hintFa: '«Nova» با برند مد، لانچر و گوشی هم‌نام است؛ مغز پدیده نجومی نواختر را فیلتر می‌کند.',
  },
  {
    headword: 'eclipse',
    triggerRe: /(?:^|\b)(?:eclipse|خورشیدگرفتگی|ماهگرفتگی)(?:\b|$)/i,
    canonicalDomainPhrase: 'solar lunar eclipse totality corona shadow astronomy',
    positiveAnchors: [
      'solar',
      'lunar',
      'totality',
      'corona',
      'umbra',
      'penumbra',
      'saros',
      'nasa',
      'moon',
      'sun',
      'orbit',
    ],
    noisePatterns: [
      /\b(?:eclipse ide|java eclipse|mitsubishi eclipse|twilight eclipse|eclipse gum|eclipse cross)\b/i,
    ],
    exclusionTermsEn: ['ide', 'java', 'mitsubishi', 'twilight', 'gum'],
    hintFa:
      '«Eclipse» با محیط برنامه‌نویسی و خودرو میتسوبیشی هم‌نام است؛ مغز کسوف/خسوف را نگه می‌دارد.',
  },
  {
    headword: 'horizon',
    triggerRe: /(?:^|\b)(?:horizon|افق)(?:\b|$)/i,
    canonicalDomainPhrase: 'event horizon black hole telescope cosmology',
    positiveAnchors: [
      'event horizon',
      'black hole',
      'eht',
      'schwarzschild',
      'hawking',
      'cosmology',
      'new horizons',
      'relativity',
      'accretion',
      'space',
    ],
    noisePatterns: [
      /\b(?:forza horizon|horizon zero dawn|horizon forbidden west|horizon organic|horizon airlines|horizon blue)\b/i,
    ],
    exclusionTermsEn: ['forza', 'zero', 'forbidden', 'organic', 'airlines'],
    hintFa:
      '«Horizon» با بازی Forza و Horizon Zero Dawn هم‌نام است؛ مغز افق رویداد/ماموریت فضایی را قفل می‌کند.',
  },
  {
    headword: 'roman',
    triggerRe: /(?:^|\b)(?:roman\s+telescope|nancy\s+grace\s+roman|roman)(?:\b|$)/i,
    canonicalDomainPhrase: 'Nancy Grace Roman Space Telescope NASA infrared',
    positiveAnchors: [
      'telescope',
      'nancy grace',
      'nasa',
      'infrared',
      'coronagraph',
      'exoplanet',
      'dark energy',
      'wfirst',
      'microlensing',
      'space',
    ],
    noisePatterns: [
      /\b(?:roman empire|roman history|roman reigns|wwe|roman numerals|roman catholic|roman polanski|roman holiday)\b/i,
    ],
    exclusionTermsEn: ['empire', 'reigns', 'wwe', 'numerals', 'catholic'],
    hintFa:
      '«Roman» با تاریخ روم و کشتی‌کج هم‌نام است؛ مغز تلسکوپ فضایی نانسی گریس رومن را قفل می‌کند.',
  },
  {
    headword: 'ariel',
    triggerRe: /(?:^|\b)(?:ariel)(?:\b|$)/i,
    canonicalDomainPhrase: 'ESA Ariel exoplanet mission Uranus moon astronomy',
    positiveAnchors: [
      'esa',
      'exoplanet',
      'atmosphere',
      'uranus',
      'moon',
      'telescope',
      'infrared',
      'spectroscopy',
      'mission',
      'space',
    ],
    noisePatterns: [
      /\b(?:little mermaid|disney ariel|ariel detergent|ariel laundry|ariel atom|ariel winter|ariel helwani)\b/i,
    ],
    exclusionTermsEn: ['mermaid', 'disney', 'detergent', 'laundry', 'helwani'],
    hintFa:
      '«Ariel» با پودر لباس‌شویی و شخصیت دیزنی هم‌نام است؛ مغز مأموریت ESA یا قمر اورانوس را نگه می‌دارد.',
  },
  {
    headword: 'juice',
    triggerRe: /(?:^|\b)(?:juice)(?:\b|$)/i,
    canonicalDomainPhrase: 'ESA JUICE Jupiter Icy Moons Explorer spacecraft',
    positiveAnchors: [
      'esa',
      'jupiter',
      'icy moons',
      'ganymede',
      'europa',
      'callisto',
      'spacecraft',
      'mission',
      'flyby',
      'space',
    ],
    noisePatterns: [
      /\b(?:juice wrld|orange juice|apple juice|juice cleanse|juicer|smoothie|fruit juice|juice recipe|beetlejuice)\b/i,
    ],
    exclusionTermsEn: ['wrld', 'orange', 'apple', 'cleanse', 'juicer', 'smoothie'],
    hintFa:
      '«JUICE» با آب‌میوه و Juice WRLD هم‌نام است؛ مغز مأموریت کاوشگر قمرهای یخی مشتری (ESA) را نگه می‌دارد.',
  },
];

export interface TopicDisambiguationProfile {
  isAmbiguous: boolean;
  matchedHeadwords: string[];
  canonicalDomainPhrase: string;
  positiveAnchors: string[];
  exclusionTermsEn: string[];
  disambiguationHintFa?: string;
}

export function detectTopicDisambiguation(topic: string, brief = ''): TopicDisambiguationProfile {
  const combined = `${topic} ${brief}`.trim();
  const matchedRules = HOMONYM_DISAMBIGUATION_RULES.filter((r) => r.triggerRe.test(combined));
  if (matchedRules.length === 0) {
    return {
      isAmbiguous: false,
      matchedHeadwords: [],
      canonicalDomainPhrase: '',
      positiveAnchors: [],
      exclusionTermsEn: [],
    };
  }
  const positiveAnchors = Array.from(new Set(matchedRules.flatMap((r) => r.positiveAnchors)));
  const exclusionTermsEn = Array.from(new Set(matchedRules.flatMap((r) => r.exclusionTermsEn)));
  return {
    isAmbiguous: true,
    matchedHeadwords: matchedRules.map((r) => r.headword),
    canonicalDomainPhrase: matchedRules.map((r) => r.canonicalDomainPhrase).join(' '),
    positiveAnchors,
    exclusionTermsEn,
    disambiguationHintFa: matchedRules[0].hintFa,
  };
}

export function scoreHomonymDisambiguation(
  disambig: TopicDisambiguationProfile,
  candidateText: string,
): {
  isHomonymNoise: boolean;
  matchedPositiveAnchors: string[];
  penalty: number;
  boost: number;
} {
  if (!disambig.isAmbiguous) {
    return {
      isHomonymNoise: false,
      matchedPositiveAnchors: [],
      penalty: 0,
      boost: 0,
    };
  }
  const norm = normalizeTextForBrain(candidateText);
  const matchedRules = HOMONYM_DISAMBIGUATION_RULES.filter((r) =>
    disambig.matchedHeadwords.includes(r.headword),
  );
  const matchedPositiveAnchors = disambig.positiveAnchors.filter((anchor) => norm.includes(anchor));
  const hitExplicitNoise = matchedRules.some((r) => r.noisePatterns.some((re) => re.test(norm)));

  if (hitExplicitNoise && matchedPositiveAnchors.length === 0) {
    return {
      isHomonymNoise: true,
      matchedPositiveAnchors: [],
      penalty: 60,
      boost: 0,
    };
  }
  if (matchedPositiveAnchors.length >= 2) {
    return {
      isHomonymNoise: false,
      matchedPositiveAnchors,
      penalty: 0,
      boost: 10,
    };
  }
  if (matchedPositiveAnchors.length === 1) {
    return {
      isHomonymNoise: false,
      matchedPositiveAnchors,
      penalty: 0,
      boost: 5,
    };
  }
  return {
    isHomonymNoise: false,
    matchedPositiveAnchors: [],
    penalty: hitExplicitNoise ? 35 : 8,
    boost: 0,
  };
}

export interface AudienceSignalClassification {
  curiosityQuestions: string[];
  misconceptions: string[];
  skepticChallenges: string[];
}

const MISCONCEPTION_RE =
  /\b(made of fire|on fire|burning fire|burning(?: without)? oxygen|without oxygen|sucks? like a vacuum|no gravity in space|dark side of the moon|flat earth|fake cgi|sound in space|summer closer to sun|always wrong|myth|actually false|misconception)\b/i;
const SKEPTIC_CHALLENGE_RE =
  /\b(error bar|calibration|systematic|noise floor|artifact|contamination|abiotic|statistical significance|sigma|retracted|overstated|alternative explanation|model dependent|could just be|uncertainty|instrumental|how do we know|not convinced|doubt it)\b/i;

export function classifyAudienceComments(
  comments: readonly string[],
): AudienceSignalClassification {
  const curiosityQuestions: string[] = [];
  const misconceptions: string[] = [];
  const skepticChallenges: string[] = [];

  for (const raw of comments) {
    const clean = (raw || '').replace(/\s+/g, ' ').trim();
    if (!clean || clean.length < 18 || clean.length > 240) continue;

    if (SKEPTIC_CHALLENGE_RE.test(clean) && skepticChallenges.length < 4) {
      if (!skepticChallenges.includes(clean)) skepticChallenges.push(clean);
      continue;
    }
    if (MISCONCEPTION_RE.test(clean) && misconceptions.length < 4) {
      if (!misconceptions.includes(clean)) misconceptions.push(clean);
      continue;
    }
    if (
      /\?|why|how|what if|wonder|confused|explain/i.test(clean) &&
      curiosityQuestions.length < 6
    ) {
      if (!curiosityQuestions.includes(clean)) curiosityQuestions.push(clean);
    }
  }

  return {
    curiosityQuestions,
    misconceptions,
    skepticChallenges,
  };
}

export interface SemanticClusterSummary {
  axisId: SemanticAxisId;
  labelFa: string;
  enLabel: string;
  count: number;
  avgWeight: number;
}

export function clusterTitlesSemantically(
  titles: readonly string[],
  maxClusters = 4,
): SemanticClusterSummary[] {
  const agg = new Map<
    SemanticAxisId,
    { labelFa: string; enLabel: string; count: number; totalWeight: number }
  >();

  for (const title of titles) {
    const enc = encodeSemanticVector(title);
    const primary = enc.matchedAxes[0];
    if (!primary) continue;
    const prev = agg.get(primary.id) ?? {
      labelFa: primary.labelFa,
      enLabel: primary.enLabel,
      count: 0,
      totalWeight: 0,
    };
    prev.count += 1;
    prev.totalWeight += primary.weight;
    agg.set(primary.id, prev);
  }

  return [...agg.entries()]
    .map(([axisId, v]) => ({
      axisId,
      labelFa: v.labelFa,
      enLabel: v.enLabel,
      count: v.count,
      avgWeight: Number((v.totalWeight / v.count).toFixed(2)),
    }))
    .sort((a, b) => b.count - a.count || b.avgWeight - a.avgWeight)
    .slice(0, maxClusters);
}
