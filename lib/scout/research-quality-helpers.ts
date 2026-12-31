import type {
  ChannelAnalyzerEngineRecord,
  DetailedEngineOutcome,
  ExternalResearchSession,
  ExternalWebSource,
  FourEngineResearchSnapshot,
  OpportunityRadarEngineRecord,
  ResearchAccumulationMeta,
  VideoIntelligenceRecord,
  YouTubeSearchEngineRecord,
} from './research-types';

export function resolveTargetYouTubeDuration(
  mode: string | undefined,
  longLength?: string,
  _shortLength?: string,
): 'any' | 'short' | 'medium' | 'long' {
  if (mode === 'short') return 'short';
  if (longLength === '18-25m') return 'any';
  if (longLength === '8-10m' || longLength === '12-15m') return 'medium';
  return 'any';
}

const AMBIGUOUS_SINGLE_WORDS = new Set([
  'sun',
  'moon',
  'mars',
  'venus',
  'mercury',
  'jupiter',
  'saturn',
  'uranus',
  'neptune',
  'pluto',
  'titan',
  'europa',
  'nova',
  'eclipse',
  'horizon',
  'star',
  'stars',
  'galaxy',
  'orbit',
  'comet',
  'void',
  'dark',
  'aurora',
  'pulsar',
  'quasar',
  'cosmos',
  'nebula',
  'space',
  'time',
  'gravity',
  'light',
  'ring',
  'rings',
  'probe',
  'voyager',
]);

const STRONG_SCIENCE_ANCHOR_RE =
  /\b(nasa|esa|jpl|stsci|eso|jwst|webb|hubble|voyager|cassini|parker solar|astrophysics|astronomy|cosmology|planetary science|solar physics|heliophysics|solar system|coronal|exoplanet|supernova|black hole|neutron star|neutrino|spectroscopy|telescope|spacecraft|mission|flyby|orbiter|astrophysicist|documentary|explainer|physics|science|mystery|tilted|orbit|magnetic field|magnetosphere)\b/i;

const HOMONYM_SPACE_WORD_RE =
  /\b(sun|solar|moon|lunar|mars|mercury|venus|jupiter|saturn|uranus|neptune|pluto|titan|europa|enceladus|nova|eclipse|horizon|galaxy|star|aurora|pulsar|quasar|orbit|comet|asteroid|cosmos|nebula|universe|space)\b/i;

const NOISE_QUERY_TERM_RE =
  /\b(lyrics|karaoke|soundtrack|official music video|guitar cover|fortnite|minecraft|roblox|trailer 4k|skincare|makeup|horoscope|zodiac|tarot)\b/i;

export interface QueryValidationResult {
  query: string;
  adjusted: boolean;
  reasons: string[];
  yearContradictionFixed?: boolean;
  suggestedDays?: number;
}

/**
 * Validates and disambiguates an engine search query against the episode topic.
 * Rejects bare generic single-word terms (e.g. "Sun"), removes obvious non-science
 * homonym noise, and resolves contradictions between explicit years in the query
 * and an overly narrow `days` window.
 */
export function validateAndDisambiguateQuery(params: {
  query: string;
  topic: string;
  days?: number;
  currentYear?: number;
}): QueryValidationResult {
  const currentYear = params.currentYear ?? new Date().getFullYear();
  let q = (params.query || params.topic || '').trim().replace(/\s+/g, ' ');
  const reasons: string[] = [];
  let adjusted = false;
  let yearContradictionFixed = false;
  let suggestedDays = params.days;

  if (!q) {
    q = `${params.topic.trim() || 'deep space'} astrophysics astronomy NASA`;
    adjusted = true;
    reasons.push('empty_query_fallback');
  }

  // Preserve pure non-English (e.g. Persian) queries untouched so callers translate them
  // rather than mutating them with English anchor tokens.
  const hasLatin = /[a-z]/i.test(q);
  const hasNonLatin = /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(q);
  if (hasNonLatin && !hasLatin) {
    return {
      query: q,
      adjusted: false,
      reasons: ['non_english_query_preserved_for_translation'],
    };
  }

  if (NOISE_QUERY_TERM_RE.test(q)) {
    q = q.replace(NOISE_QUERY_TERM_RE, '').replace(/\s+/g, ' ').trim();
    adjusted = true;
    reasons.push('removed_non_science_noise_term');
  }

  const tokens = q.toLowerCase().split(/\s+/).filter(Boolean);
  const isBareAmbiguous =
    tokens.length === 1 && (AMBIGUOUS_SINGLE_WORDS.has(tokens[0]) || tokens[0].length <= 5);
  const lacksScienceContext = !STRONG_SCIENCE_ANCHOR_RE.test(q);

  if (isBareAmbiguous) {
    q = `${q} NASA astronomy astrophysics explained`;
    adjusted = true;
    reasons.push('disambiguated_single_generic_term');
  } else if (lacksScienceContext && HOMONYM_SPACE_WORD_RE.test(q)) {
    q = `${q} astronomy astrophysics NASA`;
    adjusted = true;
    reasons.push('anchored_homonym_space_term');
  } else if (lacksScienceContext && tokens.length <= 3) {
    q = `${q} space science astrophysics`;
    adjusted = true;
    reasons.push('anchored_short_topic_query');
  }

  // Detect explicit historical year (>=2 years ago) contradicting narrow `days` filter.
  // Ignore future years and 1-year-old years (e.g. "2025" in 2026) so intentional recent filters stay intact.
  const yearMatches = q.match(/\b(19\d\d|20[0-2]\d)\b/g);
  if (yearMatches && typeof params.days === 'number' && params.days > 0) {
    const pastYears = yearMatches
      .map((y) => Number.parseInt(y, 10))
      .filter((y) => Number.isFinite(y) && y <= currentYear);
    if (pastYears.length > 0) {
      const oldestMentioned = Math.min(...pastYears);
      const ageYears = currentYear - oldestMentioned;
      if (ageYears >= 2 && params.days < ageYears * 365 + 180) {
        suggestedDays = 0; // Remove restrictive date filter so older benchmark videos can match
        yearContradictionFixed = true;
        adjusted = true;
        reasons.push(`widened_days_for_year_${oldestMentioned}`);
      }
    }
  }

  return {
    query: q,
    adjusted,
    reasons,
    ...(yearContradictionFixed ? { yearContradictionFixed, suggestedDays } : {}),
  };
}

/**
 * Generates genuinely distinct recovery query variants that never duplicate
 * any query already executed.
 */
export function buildRecoveryQueryVariants(
  topic: string,
  alreadyTried: readonly string[],
): string[] {
  const cleanTopic = topic.trim().replace(/\s+/g, ' ');
  const triedSet = new Set(alreadyTried.map((q) => q.trim().toLowerCase()));
  const baseCandidates = [
    `${cleanTopic} documentary explained`,
    `${cleanTopic} NASA ESA discovery`,
    `${cleanTopic} astrophysics breakdown`,
    `${cleanTopic} science video`,
    cleanTopic.split(/\s+/).slice(0, 3).join(' ') + ' astronomy',
  ];
  const out: string[] = [];
  for (const cand of baseCandidates) {
    const normalized = cand.trim().replace(/\s+/g, ' ');
    if (!normalized) continue;
    if (triedSet.has(normalized.toLowerCase())) continue;
    triedSet.add(normalized.toLowerCase());
    out.push(normalized);
  }
  return out;
}

const PERSIAN_CHARS_RE = /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]+/g;

export function stripPersianForEnglishQuery(raw: string, fallback: string): string {
  const stripped = (raw || '').replace(PERSIAN_CHARS_RE, ' ').replace(/\s+/g, ' ').trim();
  if (stripped.length >= 2) return stripped;
  const fallbackClean = (fallback || '').replace(PERSIAN_CHARS_RE, ' ').replace(/\s+/g, ' ').trim();
  return fallbackClean || 'astrophysics space science';
}

const SPAM_CLIP_FARM_CHANNEL_RE =
  /\b(short clips|daily clips|clips daily|daily shorts|shorts daily|viral shorts|shorts farm|clip farm|reels|tiktok|viral clips|memes?|memeclips|edits)\b/i;
const SHORTS_ONLY_CHANNEL_RE = /\bshorts\b/i;
const SHORTS_HASH_OR_MEME_RE =
  /(?:^|\s)#shorts\b|\bjoke\s+compilation\b|\bmeme\s+compilation\b|\bfunny\s+clips?\b/i;
const SHORT_CLIP_TITLE_RE = /\bshort\s+clip\b/i;
const OFF_TOPIC_NOISE_RE =
  /\b(lyrics|karaoke|music video|soundtrack|fortnite|minecraft|roblox|horoscope|zodiac|tarot|astrology|joke\s+compilation|meme\s+compilation)\b/i;

export function isLikelyShortsFarmOrOffTopicCandidate(params: {
  channelTitle?: string | null;
  videoTitle?: string | null;
  durationSec?: number | null;
  allowShorts?: boolean;
}): boolean {
  const ch = (params.channelTitle ?? '').trim();
  const title = (params.videoTitle ?? '').trim();
  if (OFF_TOPIC_NOISE_RE.test(title) || OFF_TOPIC_NOISE_RE.test(ch)) return true;
  if (SPAM_CLIP_FARM_CHANNEL_RE.test(ch)) return true;
  if (!params.allowShorts && SHORTS_ONLY_CHANNEL_RE.test(ch)) return true;
  if (SHORTS_HASH_OR_MEME_RE.test(title)) {
    if (
      params.allowShorts &&
      /(?:^|\s)#shorts\b/i.test(title) &&
      !/\b(?:joke|meme|funny)\s+compilations?\b|\bfunny\s+clips?\b/i.test(title)
    ) {
      // Allow legitimate science #shorts when Shorts mode is active
    } else if (
      typeof params.durationSec !== 'number' ||
      !Number.isFinite(params.durationSec) ||
      params.durationSec <= 180
    ) {
      return true;
    }
  }
  if (
    !params.allowShorts &&
    typeof params.durationSec === 'number' &&
    Number.isFinite(params.durationSec)
  ) {
    if (params.durationSec > 0 && params.durationSec <= 90 && SHORT_CLIP_TITLE_RE.test(title)) {
      return true;
    }
    if (params.durationSec > 0 && params.durationSec <= 65) {
      return true;
    }
  }
  return false;
}

export interface TwoTrackFilterPlan {
  duration: 'any' | 'short' | 'medium' | 'long';
  /** Evergreen track for YouTube Search (0 = all time unless user set explicit days or query demands recent). */
  ytDays: number;
  /** Recent breakout velocity track for Opportunity Radar. */
  radarDays: number;
  pythonSince: 'any' | 'hour' | 'today' | 'week' | 'month' | 'year';
  isEvergreenDefault: boolean;
}

/**
 * Two-track YouTube filter resolver:
 * - Maps 8–10m / 12–15m episodes to YouTube API `medium` (4–20m), NOT `long` (>20m)!
 * - Maps 18–25m episodes to `'any'` so both `medium` (18–20m) and `long` (>20m) competitors appear.
 * - Uses evergreen window (`0` = all time) for YouTube Search benchmarks and a recent window for Radar
 *   unless the user explicitly selected `searchDays`.
 */
export function resolveTwoTrackYouTubeFilters(params: {
  mode: string;
  lengthLabel?: string;
  longLength?: '8-10m' | '12-15m' | '18-25m';
  explicitDays?: number;
  topic: string;
}): TwoTrackFilterPlan {
  const duration = resolveTargetYouTubeDuration(params.mode, params.lengthLabel, params.longLength);
  const hasExplicitDays =
    typeof params.explicitDays === 'number' &&
    Number.isFinite(params.explicitDays) &&
    params.explicitDays > 0;
  const currentYear = new Date().getUTCFullYear();
  const hasRecentYearCue = (params.topic.match(/\b20\d{2}\b/g) ?? []).some((token) => {
    const year = Number(token);
    return year >= currentYear - 1 && year <= currentYear + 1;
  });
  const recentCue =
    hasRecentYearCue ||
    /\b(latest|breaking|this week|this month|just discovered|new discovery)\b/i.test(params.topic);

  if (hasExplicitDays) {
    const days = Math.round(params.explicitDays!);
    const pythonSince: TwoTrackFilterPlan['pythonSince'] =
      days <= 1 ? 'today' : days <= 7 ? 'week' : days <= 31 ? 'month' : 'year';
    return {
      duration,
      ytDays: days,
      radarDays: Math.min(days, 365),
      pythonSince,
      isEvergreenDefault: false,
    };
  }

  return {
    duration,
    ytDays: recentCue ? 365 : 0, // Evergreen benchmarks by default (0 = all time)
    radarDays: 365, // Recent breakout/velocity track
    pythonSince: 'year',
    isEvergreenDefault: !recentCue,
  };
}

export interface ExtractedPythonChannelTarget {
  target: string;
  kind: 'channel_id' | 'handle';
  sourceField: 'Channel ID' | 'Channel URL' | 'Handle';
}

function trimmedString(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function pythonRowDedupeKey(row: Record<string, unknown>, fallbackIdx: number): string {
  const title = typeof row.Title === 'string' ? row.Title : '';
  return extractVideoIdFromPythonRow(row) ?? `py_row_${fallbackIdx}_${title}`;
}

/**
 * Extracts a real YouTube channel ID (`UC...`) or handle (`@handle`) from a Python Scout row.
 * Note: `tools/youtube-scout/scripts/scout.py` emits `"Channel URL"` and `"Handle"` (not `"Channel ID"`).
 * NEVER treats a display name (`"Creator"`) as a channel ID.
 */
export function extractChannelTargetFromPythonRow(
  row: Record<string, unknown>,
): ExtractedPythonChannelTarget | null {
  // 1. Direct Channel ID if present
  const directId = trimmedString(row['Channel ID'] ?? row.channel_id ?? row.channelId);
  if (/^UC[a-zA-Z0-9_-]{22}$/.test(directId)) {
    return { target: directId, kind: 'channel_id', sourceField: 'Channel ID' };
  }

  // 2. Parse Channel URL (e.g., https://www.youtube.com/channel/UC... or /@handle)
  const rawUrl = trimmedString(row['Channel URL'] ?? row.channel_url ?? row.channelUrl);
  if (rawUrl) {
    const idMatch = rawUrl.match(/youtube\.com\/channel\/(UC[a-zA-Z0-9_-]{22})/i);
    if (idMatch?.[1]) {
      return {
        target: idMatch[1],
        kind: 'channel_id',
        sourceField: 'Channel URL',
      };
    }
    const handleMatch = rawUrl.match(/youtube\.com\/(@[a-zA-Z0-9._-]{3,40})/i);
    if (handleMatch?.[1]) {
      return {
        target: handleMatch[1],
        kind: 'handle',
        sourceField: 'Channel URL',
      };
    }
  }

  // 3. Explicit Handle column emitted by scout.py
  const rawHandle = trimmedString(row.Handle ?? row.handle);
  if (rawHandle) {
    const normalized = rawHandle.startsWith('@') ? rawHandle : `@${rawHandle}`;
    if (/^@[a-zA-Z0-9._-]{3,40}$/.test(normalized) && !/\s/.test(normalized)) {
      return { target: normalized, kind: 'handle', sourceField: 'Handle' };
    }
  }

  return null;
}

export function extractVideoIdFromPythonRow(row: Record<string, unknown>): string | null {
  const raw =
    typeof row['Video ID'] === 'string'
      ? row['Video ID']
      : typeof row.VideoID === 'string'
        ? row.VideoID
        : typeof row.Video_ID === 'string'
          ? row.Video_ID
          : typeof row.video_id === 'string'
            ? row.video_id
            : typeof row.videoId === 'string'
              ? row.videoId
              : typeof row.id === 'string'
                ? row.id
                : '';
  const clean = raw.trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(clean)) return clean;

  const linkRaw =
    typeof row['Video Link'] === 'string'
      ? row['Video Link']
      : typeof row.URL === 'string'
        ? row.URL
        : typeof row.url === 'string'
          ? row.url
          : '';
  const linkMatch = linkRaw.match(/(?:v=|youtu\.be\/|shorts\/)([a-zA-Z0-9_-]{11})(?:[?&/]|$)/);
  return linkMatch?.[1] ?? null;
}

export function canonicalizeWebUrl(url: string): string {
  try {
    const u = new URL(url.trim());
    if (u.protocol === 'http:') u.protocol = 'https:';
    u.hostname = u.hostname.replace(/^www\./i, '').toLowerCase();
    if (u.pathname.length > 1) {
      u.pathname = u.pathname.replace(/\/+$/, '') || '/';
    }
    u.hash = '';
    const dropParams = [
      'utm_source',
      'utm_medium',
      'utm_campaign',
      'utm_term',
      'utm_content',
      'utm_id',
      'fbclid',
      'gclid',
      'mc_cid',
      'mc_eid',
      'ref',
      'si',
    ];
    for (const p of dropParams) u.searchParams.delete(p);
    u.searchParams.sort();
    return u.toString().replace(/\/+$/, '').toLowerCase();
  } catch {
    return url.trim().toLowerCase().replace(/\/+$/, '');
  }
}

export function countUniqueWebDomains(sources: readonly ExternalWebSource[]): number {
  const domains = new Set<string>();
  for (const s of sources) {
    try {
      const host = new URL(s.url).hostname.replace(/^www\./i, '').toLowerCase();
      if (host) {
        domains.add(host);
        continue;
      }
    } catch {
      // fall back to declared domain below
    }
    if (s.domain) {
      domains.add(s.domain.replace(/^www\./i, '').toLowerCase());
    }
  }
  return domains.size;
}

const AUTHORITATIVE_SCIENCE_DOMAIN_RE =
  /(?:^|\.)(?:nasa\.gov|esa\.int|esahubble\.org|esawebb\.org|jpl\.nasa\.gov|stsci\.edu|webbtelescope\.org|hubblesite\.org|eso\.org|noirlab\.edu|cern\.ch|ligo\.caltech\.edu|almaobservatory\.org|eventhorizontelescope\.org|nso\.edu|nature\.com|science\.org|iopscience\.iop\.org|academic\.oup\.com|adsabs\.harvard\.edu|ui\.adsabs\.harvard\.edu|aanda\.org|aps\.org|agu\.org|pnas\.org|arxiv\.org)$/i;

const PREPRINT_HOSTS = [
  'arxiv.org',
  'biorxiv.org',
  'medrxiv.org',
  'chemrxiv.org',
  'ssrn.com',
  'researchsquare.com',
  'eartharxiv.org',
  'preprints.org',
  'zenodo.org',
] as const;

const INSTITUTIONAL_PRESS_HOST_RE =
  /(?:^|\.)(?:esahubble\.org|esawebb\.org|nasa\.gov|esa\.int|eso\.org|stsci\.edu|webbtelescope\.org|hubblesite\.org|noirlab\.edu|chandra\.harvard\.edu|almaobservatory\.org|eventhorizontelescope\.org|nso\.edu|jpl\.nasa\.gov|cern\.ch|ligo\.caltech\.edu)$/i;

const PRESS_RELEASE_PATH_RE = /\/(?:news|press-releases?|press|releases?|news-releases?)(?:\/|$)/i;
const STANDARD_DOI_RE = /^10\.\d{4,9}\/[-._;()/:A-Z0-9]+$/i;
const NON_PEER_REVIEWED_DOI_RE =
  /^10\.(?:48550\/arXiv\.|5281\/zenodo\.|6084\/m9\.figshare\.|31234\/|31219\/|1101\/|21203\/|2139\/ssrn\.|20944\/preprints|17605\/osf\.io|9999\/)/i;

export function hasValidPeerReviewedJournalDoi(rawDoi: string | undefined | null): boolean {
  if (!rawDoi) return false;
  const cleaned = rawDoi
    .trim()
    .replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, '')
    .replace(/^doi:\s*/i, '')
    .trim();
  if (!cleaned) return false;
  if (NON_PEER_REVIEWED_DOI_RE.test(cleaned)) return false;
  return STANDARD_DOI_RE.test(cleaned);
}

export function isPreprintHostPath(host: string, pathname = ''): boolean {
  const h = host.replace(/^www\./i, '').toLowerCase();
  const p = pathname.toLowerCase();
  if (!h) return false;
  if (PREPRINT_HOSTS.some((ph) => h === ph || h.endsWith(`.${ph}`))) return true;
  if ((h === 'osf.io' || h.endsWith('.osf.io')) && p.startsWith('/preprints/')) return true;
  return false;
}

export function isInstitutionalNewsPressPath(host: string, pathname = ''): boolean {
  const h = host.replace(/^www\./i, '').toLowerCase();
  const p = pathname.toLowerCase();
  if (!h || !p) return false;
  return INSTITUTIONAL_PRESS_HOST_RE.test(h) && PRESS_RELEASE_PATH_RE.test(p);
}

export interface ScientificSourceClassification {
  host: string;
  pathname: string;
  isPreprintHost: boolean;
  hasJournalDoi: boolean;
  isPreprint: boolean;
  peerReviewed: boolean;
  isInstitutionalPressRelease: boolean;
  isInstitutional: boolean;
  normalizedSourceType?: ExternalWebSource['sourceType'];
  adjustedReasonFa?: string;
  adjustedReasonEn?: string;
}

const VERIFIED_INSTITUTIONAL_HOST_RE =
  /(?:^|\.)(?:nasa\.gov|esa\.int|esahubble\.org|esawebb\.org|jpl\.nasa\.gov|stsci\.edu|webbtelescope\.org|hubblesite\.org|eso\.org|noirlab\.edu|cern\.ch|ligo\.caltech\.edu|caltech\.edu|mit\.edu|harvard\.edu|stanford\.edu|cam\.ac\.uk|ox\.ac\.uk|ethz\.ch|mpg\.de|csiro\.au|seti\.org|bigear\.org|iau\.org|noaa\.gov|jaxa\.jp|asc-csa\.gc\.ca|nist\.gov|almaobservatory\.org|eventhorizontelescope\.org|nso\.edu|nature\.com|science\.org|aaas\.org|iop\.org|iopscience\.iop\.org|oup\.com|academic\.oup\.com|springer\.com|adsabs\.harvard\.edu|ui\.adsabs\.harvard\.edu|aanda\.org|aps\.org|agu\.org|pnas\.org|arxiv\.org|royalsocietypublishing\.org|onlinelibrary\.wiley\.com|cell\.com|sciencedirect\.com|annualreviews\.org)$/i;

const PEER_REVIEWED_JOURNAL_HOST_RE =
  /(?:^|\.)(?:nature\.com|science\.org|aaas\.org|iop\.org|iopscience\.iop\.org|aps\.org|springer\.com|oup\.com|academic\.oup\.com|adsabs\.harvard\.edu|ui\.adsabs\.harvard\.edu|aanda\.org|agu\.org|pnas\.org|royalsocietypublishing\.org|onlinelibrary\.wiley\.com|cell\.com|sciencedirect\.com|annualreviews\.org)$/i;

export function isVerifiedInstitutionalHost(host: string): boolean {
  const clean = host
    .replace(/^www\./i, '')
    .trim()
    .toLowerCase();
  if (!clean) return false;
  return (
    INSTITUTIONAL_PRESS_HOST_RE.test(clean) ||
    AUTHORITATIVE_SCIENCE_DOMAIN_RE.test(clean) ||
    VERIFIED_INSTITUTIONAL_HOST_RE.test(clean)
  );
}

export function isPeerReviewedJournalHost(host: string): boolean {
  const clean = host
    .replace(/^www\./i, '')
    .trim()
    .toLowerCase();
  if (!clean) return false;
  return PEER_REVIEWED_JOURNAL_HOST_RE.test(clean);
}

/**
 * Single Source of Truth for preprint vs. peer-reviewed vs. institutional press release classification.
 * - arXiv (or other preprint host) WITH a valid peer-reviewed journal DOI (NOT 10.48550/arXiv.*)
 *   AND explicit `isPreprint: false` is NOT treated as an unpublished preprint; `peerReviewed` may stay true.
 * - arXiv without a journal DOI (or with arXiv self-DOI / `isPreprint !== false`) is forced `peerReviewed: false`.
 * - Institutional `/news/`, `/press-release/`, `/releases/` pages without a journal DOI are forced `peerReviewed: false`.
 * - Self-declared `sourceType: "institutional" | "primary"` on unverified non-institutional hosts
 *   without a valid peer-reviewed journal DOI is downgraded to `'other'` to prevent epistemic spoofing.
 */
export function classifyScientificWebSource(src: {
  url: string;
  domain?: string;
  sourceType?: ExternalWebSource['sourceType'];
  doi?: string;
  isPreprint?: boolean;
  peerReviewed?: boolean;
  title?: string;
}): ScientificSourceClassification {
  let urlHost = '';
  let pathname = '';
  try {
    const parsed = new URL(src.url);
    urlHost = parsed.hostname.replace(/^www\./i, '').toLowerCase();
    pathname = parsed.pathname.toLowerCase();
  } catch {
    pathname = '';
  }
  const host = urlHost || (src.domain ?? '').replace(/^www\./i, '').toLowerCase();

  const isPreprintHost = isPreprintHostPath(host, pathname);
  const hasJournalDoi = hasValidPeerReviewedJournalDoi(src.doi);
  const isInstitutionalPressRelease = isInstitutionalNewsPressPath(host, pathname);
  const hasVerifiedInstitutionalHost = isVerifiedInstitutionalHost(host);
  const isInstitutional = hasVerifiedInstitutionalHost && !isPreprintHost;

  const explicitlyPublishedFromPreprint =
    isPreprintHost && src.isPreprint === false && hasJournalDoi;

  const isPreprint = explicitlyPublishedFromPreprint
    ? false
    : Boolean(src.isPreprint) || src.sourceType === 'preprint' || isPreprintHost;

  let peerReviewed = Boolean(src.peerReviewed);
  let adjustedReasonFa: string | undefined;
  let adjustedReasonEn: string | undefined;
  let normalizedSourceType = src.sourceType;
  const label = src.title?.trim() || src.url;

  if (isPreprint) {
    if (peerReviewed) {
      peerReviewed = false;
      adjustedReasonFa = `منبع پری‌پرینت (${label}) به‌صورت peerReviewed: false اصلاح شد.`;
      adjustedReasonEn = `Preprint source (${label}) was normalized to peerReviewed: false.`;
    }
    if (!normalizedSourceType || normalizedSourceType === 'peer_reviewed') {
      normalizedSourceType = 'preprint';
    }
  } else if (isInstitutionalPressRelease && !hasJournalDoi) {
    if (peerReviewed) {
      peerReviewed = false;
      adjustedReasonFa = `بیانیه مطبوعاتی نهادی (${label}) فاقد DOI ژورنال داوری‌شده است و به‌صورت peerReviewed: false اصلاح شد.`;
      adjustedReasonEn = `Institutional press release (${label}) lacks a peer-reviewed journal DOI and was normalized to peerReviewed: false.`;
    }
    if (!normalizedSourceType || normalizedSourceType === 'peer_reviewed') {
      normalizedSourceType = 'institutional';
    }
  } else if (isInstitutional && src.sourceType === 'institutional' && !hasJournalDoi) {
    if (peerReviewed) {
      peerReviewed = false;
      adjustedReasonFa = `صفحه نهادی (${label}) فاقد DOI ژورنال داوری‌شده است و به‌صورت peerReviewed: false اصلاح شد.`;
      adjustedReasonEn = `Institutional page (${label}) lacks a peer-reviewed journal DOI and was normalized to peerReviewed: false.`;
    }
  }

  const isVerifiedJournalHost = isPeerReviewedJournalHost(host);
  if (
    (normalizedSourceType === 'institutional' ||
      normalizedSourceType === 'primary' ||
      normalizedSourceType === 'peer_reviewed') &&
    !hasVerifiedInstitutionalHost &&
    !isVerifiedJournalHost &&
    !hasJournalDoi
  ) {
    const prevType = normalizedSourceType;
    normalizedSourceType = isPreprint ? 'preprint' : 'other';
    peerReviewed = false;
    const downgradeFa = `دامنه (${host || label}) در فهرست مراجع نهادی/علمی تأییدشده نیست و از «${prevType}» به «${normalizedSourceType}» تنزل داده شد.`;
    const downgradeEn = `Host (${host || label}) is not a verified institutional/academic domain and was downgraded from "${prevType}" to "${normalizedSourceType}".`;
    adjustedReasonFa = adjustedReasonFa ? `${adjustedReasonFa} ${downgradeFa}` : downgradeFa;
    adjustedReasonEn = adjustedReasonEn ? `${adjustedReasonEn} ${downgradeEn}` : downgradeEn;
  } else if (peerReviewed && !isVerifiedJournalHost && !hasJournalDoi) {
    peerReviewed = false;
    const downgradeFa = `دامنه (${host || label}) ژورنال داوری‌شده تأییدشده نیست و فاقد DOI معتبر است؛ به‌صورت peerReviewed: false اصلاح شد.`;
    const downgradeEn = `Host (${host || label}) is not a verified peer-reviewed journal host and lacks a valid journal DOI; normalized to peerReviewed: false.`;
    adjustedReasonFa = adjustedReasonFa ? `${adjustedReasonFa} ${downgradeFa}` : downgradeFa;
    adjustedReasonEn = adjustedReasonEn ? `${adjustedReasonEn} ${downgradeEn}` : downgradeEn;
  }

  if (!normalizedSourceType && isPreprint) {
    normalizedSourceType = 'preprint';
  } else if (!normalizedSourceType && explicitlyPublishedFromPreprint && peerReviewed) {
    normalizedSourceType = 'peer_reviewed';
  }

  return {
    host,
    pathname,
    isPreprintHost,
    hasJournalDoi,
    isPreprint,
    peerReviewed,
    isInstitutionalPressRelease,
    isInstitutional,
    normalizedSourceType,
    adjustedReasonFa,
    adjustedReasonEn,
  };
}

const PERSIAN_TEXT_RE = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;
const PERSIAN_STRIP_GLOBAL_RE = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]+/g;

/**
 * Converts Persian/mixed diagnostic warnings and limitations into faithful,
 * pure-English lines for injection into English-only LLM prompts.
 * Never alters original Persian strings stored for the creator UI.
 */
function stripResidue(text: string): string {
  return text
    .replace(PERSIAN_STRIP_GLOBAL_RE, ' ')
    .replace(/[«»]/g, '"')
    .replace(/\s+/g, ' ')
    .replace(/^[\s:;\-,—–]+|[\s:;\-,—–]+$/g, '')
    .trim();
}

export function toEnglishPromptDiagnostic(raw: string | undefined | null): string {
  const input = (raw ?? '').trim();
  if (!input) return '';
  if (!PERSIAN_TEXT_RE.test(input)) return input;

  // Exact/high-precision pattern mappings preserving embedded English tokens & numbers
  const channelIgnored = input.match(/^هدف کانال نامعتبر نادیده گرفته شد:\s*(.+)$/);
  if (channelIgnored) return `Invalid channel target ignored: ${channelIgnored[1].trim()}`;

  const unsafeUrl = input.match(/^لینک ناامن یا نامعتبر رد شد:\s*(.+)$/);
  if (unsafeUrl) return `Unsafe or invalid URL rejected: ${unsafeUrl[1].trim()}`;

  const unsafeDisc = input.match(/^لینک ناامن در شواهد Discovery نادیده گرفته شد:\s*(.+)$/);
  if (unsafeDisc) return `Unsafe URL in Discovery evidence ignored: ${unsafeDisc[1].trim()}`;

  const unsafeSignal = input.match(/^لینک ناامن در webDiscoverySignals نادیده گرفته شد:\s*(.+)$/);
  if (unsafeSignal) return `Unsafe URL in webDiscoverySignals ignored: ${unsafeSignal[1].trim()}`;

  const preprintFixed = input.match(
    /^منبع پری‌پرینت \((.+)\) به‌صورت peerReviewed: false اصلاح شد\.?$/,
  );
  if (preprintFixed) {
    return `Preprint source (${stripResidue(preprintFixed[1]) || 'source'}) normalized to peerReviewed: false.`;
  }

  const pressFixed = input.match(
    /^بیانیه مطبوعاتی نهادی \((.+)\) فاقد DOI ژورنال داوری‌شده است و به‌صورت peerReviewed: false اصلاح شد\.?$/,
  );
  if (pressFixed) {
    return `Institutional press release (${stripResidue(pressFixed[1]) || 'source'}) lacks a peer-reviewed journal DOI and was normalized to peerReviewed: false.`;
  }

  if (input.includes('دسترسی زنده به جستجوی یوتیوب نداشته است')) {
    return 'External AI did not have live YouTube search access; local engine results serve as primary benchmark.';
  }
  if (input.includes('دسترسی زنده به وب نداشته است')) {
    return 'External AI did not have live web search access; verify and add primary scientific sources in Stage B.';
  }
  if (input.includes('موضوع پروژه انگلیسی معتبر نداشت')) {
    return 'Project topic lacked a valid English query; disabled Python Scout fallback topic left blank.';
  }
  if (input.includes('فیلد refinementNeeded به‌طور خودکار با qualityPassed=true')) {
    return 'Field refinementNeeded was auto-aligned to false to match qualityPassed=true.';
  }

  const missingRej = input.match(/^شناسه ناموجود در rejectedRecords \(([^)]+)\) رد شد:\s*(.+)$/);
  if (missingRej) {
    return `Unknown ID in rejectedRecords (${missingRej[1]}) rejected: ${missingRej[2].trim()}`;
  }

  const missingRejFollow = input.match(
    /^شناسه ناموجود در rejectedRecords تکمیلی \(([^)]+)\) رد شد:\s*(.+)$/,
  );
  if (missingRejFollow) {
    return `Unknown ID in follow-up rejectedRecords (${missingRejFollow[1]}) rejected: ${missingRejFollow[2].trim()}`;
  }

  const dupSel = input.match(/^رکورد تکراری در selectedRecords نادیده گرفته شد:\s*(.+)$/);
  if (dupSel) return `Duplicate record in selectedRecords ignored: ${dupSel[1].trim()}`;

  const conflictSel = input.match(
    /^تعارض انتخاب\/رد هم‌زمان برای (\S+) شناسایی و از selectedRecords رد شد\.?$/,
  );
  if (conflictSel) {
    return `Simultaneous select/reject conflict detected for ${conflictSel[1]} and dropped from selectedRecords.`;
  }

  const fakeEngine = input.match(
    /^شناسه جعلی\/ناموجود در (YouTube Search|Opportunity Radar|Python Scout)(?: \(([^)]+)\))? رد شد:\s*(.+)$/,
  );
  if (fakeEngine) {
    return `Unmatched/invalid ID in ${fakeEngine[1]}${fakeEngine[2] ? ` (${fakeEngine[2]})` : ''} rejected: ${fakeEngine[3].trim()}`;
  }

  const fakeChannel = input.match(/^شناسه کانال جعلی\/ناموجود رد شد:\s*(.+)$/);
  if (fakeChannel) return `Unmatched/invalid channel ID rejected: ${fakeChannel[1].trim()}`;

  const coverageWarn = input.match(
    /^هشدار Stage B برای (\S+): relevantCount \((\d+)\) از تعداد selectedRecords معتبر \((\d+)\) بیشتر است\.?$/,
  );
  if (coverageWarn) {
    return `Stage B warning for ${coverageWarn[1]}: relevantCount (${coverageWarn[2]}) exceeds valid selectedRecords (${coverageWarn[3]}).`;
  }

  const unresolvedFollow = input.match(/^(\d+)\s+ارجاع ادعا \(evidenceRef\) در Follow-up/);
  if (unresolvedFollow) {
    return `${unresolvedFollow[1]} follow-up claim evidenceRef(s) did not match verified sources or snapshot IDs and were flagged.`;
  }

  const unresolvedClaim = input.match(/^(\d+)\s+ارجاع ادعا \(evidenceRef\)/);
  if (unresolvedClaim) {
    return `${unresolvedClaim[1]} claim evidenceRef(s) did not match verified sources or snapshot IDs and were flagged.`;
  }

  const droppedGap = input.match(/^(\d+)\s+ردیف خالیِ قالبِ gapProgress نادیده گرفته شد\.?$/);
  if (droppedGap) {
    return `${droppedGap[1]} blank gapProgress template row(s) ignored.`;
  }

  if (input.includes('فقط روی نسخه اندروید')) {
    return 'Python Scout is only available on the native Android build and was skipped on this platform.';
  }
  if (input.includes('کلید API')) {
    return 'YouTube Data API key missing or unavailable in local session.';
  }
  if (input.includes('ردیفی برنگرداند') || input.includes('نتیجه‌ای یافت نشد')) {
    const clean = stripResidue(input);
    return clean ? `No records returned (${clean}).` : 'No records returned in local engine run.';
  }

  const coverageMismatch = input.match(
    /^تعارض engineCoverage برای (\S+): relevantCount \((\d+)\).*selectedRecords \((\d+)\)/,
  );
  if (coverageMismatch) {
    return `engineCoverage mismatch for ${coverageMismatch[1]}: relevantCount (${coverageMismatch[2]}) does not match selectedRecords (${coverageMismatch[3]}).`;
  }

  // Generic safe fallback preserving any ASCII/numeric diagnostic context
  const residue = stripResidue(input);
  if (residue && /[A-Za-z0-9]/.test(residue)) {
    return `Local session diagnostic: ${residue}`;
  }
  return 'Local session diagnostic note recorded.';
}

export interface WebSourceQualityAssessment {
  uniqueDomains: number;
  authoritativeCount: number;
  preprintOnlyCount: number;
  newsOrOtherCount: number;
  hasPrimaryOrPeerEvidence: boolean;
}

export function assessExternalWebSourceQuality(
  sources: readonly ExternalWebSource[],
): WebSourceQualityAssessment {
  const domains = new Set<string>();
  let authoritativeCount = 0;
  let preprintOnlyCount = 0;
  let newsOrOtherCount = 0;

  for (const s of sources) {
    const cls = classifyScientificWebSource(s);
    if (cls.host) domains.add(cls.host);

    const isAuthoritativeHost = cls.host ? AUTHORITATIVE_SCIENCE_DOMAIN_RE.test(cls.host) : false;
    const isPeerOrPrimaryDomain =
      isAuthoritativeHost ||
      cls.hasJournalDoi ||
      (cls.normalizedSourceType === 'institutional' && isAuthoritativeHost);

    if (
      cls.isPreprint &&
      !cls.peerReviewed &&
      !cls.hasJournalDoi &&
      !/(?:^|\.)(?:nasa\.gov|esa\.int|nature\.com|science\.org)$/i.test(cls.host)
    ) {
      preprintOnlyCount += 1;
    } else if (isPeerOrPrimaryDomain) {
      authoritativeCount += 1;
    } else {
      newsOrOtherCount += 1;
    }
  }

  return {
    uniqueDomains: domains.size,
    authoritativeCount,
    preprintOnlyCount,
    newsOrOtherCount,
    hasPrimaryOrPeerEvidence:
      authoritativeCount >= 1 || authoritativeCount + preprintOnlyCount >= 2,
  };
}

export function classifyDetailedEngineOutcome(params: {
  status: 'ok' | 'skipped' | 'failed' | 'empty';
  itemCount: number;
  fromCache?: boolean;
  error?: string;
}): DetailedEngineOutcome {
  if (params.status === 'skipped') return 'skipped';
  if (params.status === 'failed') {
    const err = (params.error ?? '').toLowerCase();
    if (/quota|403|daily limit/.test(err)) return 'quota_limited';
    if (/timeout|network|econnreset|enotfound|etimedout|502|503|504|429|rate/.test(err)) {
      return 'failed_transient';
    }
    return 'failed_permanent';
  }
  if (params.itemCount === 0 || params.status === 'empty') return 'success_empty';
  return params.fromCache ? 'cached_with_data' : 'success_with_data';
}

function preferDefined<T>(
  newer: T | null | undefined,
  older: T | null | undefined,
): T | null | undefined {
  if (newer !== null && newer !== undefined && newer !== '') return newer;
  return older;
}

function mergeYtRecord(
  older: YouTubeSearchEngineRecord,
  newer: YouTubeSearchEngineRecord,
): YouTubeSearchEngineRecord {
  return {
    ...older,
    ...newer,
    views: preferDefined(newer.views, older.views) ?? null,
    likes: preferDefined(newer.likes, older.likes) ?? null,
    comments: preferDefined(newer.comments, older.comments) ?? null,
    subscribers: preferDefined(newer.subscribers, older.subscribers) ?? null,
    viewsPerDay: preferDefined(newer.viewsPerDay, older.viewsPerDay) ?? null,
    engagementRatePct: preferDefined(newer.engagementRatePct, older.engagementRatePct) ?? null,
    publishedAt: preferDefined(newer.publishedAt, older.publishedAt) ?? null,
    duration: preferDefined(newer.duration, older.duration) ?? null,
    channelId: preferDefined(newer.channelId, older.channelId) ?? null,
    seenInQueries: Array.from(
      new Set([
        ...(older.seenInQueries ?? [older.query]),
        ...(newer.seenInQueries ?? [newer.query]),
      ]),
    ).filter(Boolean),
  };
}

function mergeRadarRecord(
  older: OpportunityRadarEngineRecord,
  newer: OpportunityRadarEngineRecord,
): OpportunityRadarEngineRecord {
  return {
    ...older,
    ...newer,
    views: preferDefined(newer.views, older.views) ?? null,
    subscribers: preferDefined(newer.subscribers, older.subscribers) ?? null,
    viewsPerSub: preferDefined(newer.viewsPerSub, older.viewsPerSub) ?? null,
    viewsPerDay: preferDefined(newer.viewsPerDay, older.viewsPerDay) ?? null,
    momentumScore: preferDefined(newer.momentumScore, older.momentumScore) ?? null,
    engagementRatePct: preferDefined(newer.engagementRatePct, older.engagementRatePct) ?? null,
    durationSeconds: preferDefined(newer.durationSeconds, older.durationSeconds) ?? null,
    titleFormat: preferDefined(newer.titleFormat, older.titleFormat) ?? null,
    channelId: preferDefined(newer.channelId, older.channelId) ?? null,
    scoreReasons:
      newer.scoreReasons && newer.scoreReasons.length > 0 ? newer.scoreReasons : older.scoreReasons,
  };
}

function mergeChannelRecord(
  older: ChannelAnalyzerEngineRecord,
  newer: ChannelAnalyzerEngineRecord,
): ChannelAnalyzerEngineRecord {
  const newerAnalyzed = newer.analyzedVideos ?? [];
  const olderAnalyzed = older.analyzedVideos ?? [];
  return {
    ...older,
    ...newer,
    subscriberCount: preferDefined(newer.subscriberCount, older.subscriberCount) ?? null,
    medianViews: preferDefined(newer.medianViews, older.medianViews) ?? null,
    meanViews: preferDefined(newer.meanViews, older.meanViews) ?? null,
    uploadsPerMonth: preferDefined(newer.uploadsPerMonth, older.uploadsPerMonth) ?? null,
    viewsSkew: preferDefined(newer.viewsSkew, older.viewsSkew) ?? null,
    consistencyCV: preferDefined(newer.consistencyCV, older.consistencyCV) ?? null,
    topTags: newer.topTags && newer.topTags.length > 0 ? newer.topTags : older.topTags,
    titlePhrases:
      newer.titlePhrases && newer.titlePhrases.length > 0 ? newer.titlePhrases : older.titlePhrases,
    winningTitleWordsLong:
      newer.winningTitleWordsLong && newer.winningTitleWordsLong.length > 0
        ? newer.winningTitleWordsLong
        : older.winningTitleWordsLong,
    winningTitleWordsShort:
      newer.winningTitleWordsShort && newer.winningTitleWordsShort.length > 0
        ? newer.winningTitleWordsShort
        : older.winningTitleWordsShort,
    topOutliers:
      newer.topOutliers.length >= older.topOutliers.length ? newer.topOutliers : older.topOutliers,
    analyzedVideos:
      newerAnalyzed.length >= olderAnalyzed.length ? newer.analyzedVideos : older.analyzedVideos,
    recordsIncluded:
      newerAnalyzed.length >= olderAnalyzed.length ? newer.recordsIncluded : older.recordsIncluded,
    recordsOmitted:
      newerAnalyzed.length >= olderAnalyzed.length ? newer.recordsOmitted : older.recordsOmitted,
    sampleScopeNote: newer.sampleScopeNote ?? older.sampleScopeNote,
  };
}

function mergeVideoIntelRecord(
  older: VideoIntelligenceRecord,
  newer: VideoIntelligenceRecord,
): VideoIntelligenceRecord {
  // Always prefer real captions over 'none'
  if (older.transcriptSource === 'captions' && newer.transcriptSource !== 'captions') {
    return {
      ...newer,
      ...older,
      topComments:
        newer.topComments.length > older.topComments.length ? newer.topComments : older.topComments,
      chapters: newer.chapters.length > older.chapters.length ? newer.chapters : older.chapters,
    };
  }
  return {
    ...older,
    ...newer,
    openingHook: preferDefined(newer.openingHook, older.openingHook) ?? null,
    transcriptExcerpt: preferDefined(newer.transcriptExcerpt, older.transcriptExcerpt) ?? null,
    description: newer.description || older.description,
    topComments:
      newer.topComments.length >= older.topComments.length ? newer.topComments : older.topComments,
    chapters: newer.chapters.length >= older.chapters.length ? newer.chapters : older.chapters,
  };
}

function pythonRowNumber(row: Record<string, unknown>, key: string): number {
  const v = row[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : -1;
}

export const MERGED_ENGINE_RECORD_CAP = 200;

export function mergeSnapshots(
  prevSnap: FourEngineResearchSnapshot | undefined,
  nextSnap: FourEngineResearchSnapshot | undefined,
): FourEngineResearchSnapshot | undefined {
  if (!prevSnap) return nextSnap;
  if (!nextSnap) return prevSnap;

  // YouTube Search records (dedupe by videoId, preserve up to 200 prioritized by views)
  const ytMap = new Map<string, YouTubeSearchEngineRecord>();
  for (const r of prevSnap.youtubeSearch.records) ytMap.set(r.videoId, r);
  for (const r of nextSnap.youtubeSearch.records) {
    const existing = ytMap.get(r.videoId);
    ytMap.set(r.videoId, existing ? mergeYtRecord(existing, r) : r);
  }
  const mergedYtRecords = [...ytMap.values()]
    .sort((a, b) => (b.views ?? -1) - (a.views ?? -1))
    .slice(0, MERGED_ENGINE_RECORD_CAP);
  const mergedYtRuns = [
    ...(prevSnap.youtubeSearch.runs ?? []),
    ...(nextSnap.youtubeSearch.runs ?? []).filter(
      (nr) =>
        !(prevSnap.youtubeSearch.runs ?? []).some(
          (pr) => pr.retrievedAt === nr.retrievedAt && pr.query === nr.query,
        ),
    ),
  ].map((run, idx) => ({ ...run, runIndex: idx + 1 }));

  // Opportunity Radar records (dedupe by videoId, priority by momentum/views) + preserve separate Radar runs/baselines
  const radMap = new Map<string, OpportunityRadarEngineRecord>();
  for (const r of prevSnap.opportunityRadar.records) radMap.set(r.videoId, r);
  for (const r of nextSnap.opportunityRadar.records) {
    const existing = radMap.get(r.videoId);
    radMap.set(r.videoId, existing ? mergeRadarRecord(existing, r) : r);
  }
  const mergedRadRecords = [...radMap.values()]
    .sort(
      (a, b) =>
        (b.momentumScore ?? -1) - (a.momentumScore ?? -1) || (b.views ?? -1) - (a.views ?? -1),
    )
    .slice(0, MERGED_ENGINE_RECORD_CAP);
  const mergedRadRuns = [
    ...(prevSnap.opportunityRadar.runs ?? []),
    ...(nextSnap.opportunityRadar.runs ?? []).filter(
      (nr) =>
        !(prevSnap.opportunityRadar.runs ?? []).some(
          (pr) => pr.retrievedAt === nr.retrievedAt && pr.query === nr.query,
        ),
    ),
  ].map((run, idx) => ({ ...run, runIndex: idx + 1 }));

  // Python Scout records (dedupe by Video ID, priority by Momentum/Views) + preserve separate runs
  const pyMap = new Map<string, Record<string, unknown>>();
  prevSnap.pythonScout.records.forEach((r, i) => pyMap.set(pythonRowDedupeKey(r, i), r));
  nextSnap.pythonScout.records.forEach((r, i) => {
    const k = pythonRowDedupeKey(r, i + 1000);
    const existing = pyMap.get(k);
    pyMap.set(k, existing ? { ...existing, ...r } : r);
  });
  const mergedPyRecords = [...pyMap.values()]
    .sort(
      (a, b) =>
        pythonRowNumber(b, 'Momentum Score') - pythonRowNumber(a, 'Momentum Score') ||
        pythonRowNumber(b, 'Views') - pythonRowNumber(a, 'Views'),
    )
    .slice(0, MERGED_ENGINE_RECORD_CAP);
  const mergedPyRuns = [
    ...(prevSnap.pythonScout.runs ?? []),
    ...(nextSnap.pythonScout.runs ?? []).filter(
      (nr) =>
        !(prevSnap.pythonScout.runs ?? []).some(
          (pr) => pr.retrievedAt === nr.retrievedAt && pr.topic === nr.topic,
        ),
    ),
  ].map((run, idx) => ({ ...run, runIndex: idx + 1 }));

  // Channel Analyzer records (dedupe by channelId)
  const chMap = new Map<string, ChannelAnalyzerEngineRecord>();
  for (const c of prevSnap.channelAnalyzer.channels) chMap.set(c.channelId, c);
  for (const c of nextSnap.channelAnalyzer.channels) {
    const existing = chMap.get(c.channelId);
    chMap.set(c.channelId, existing ? mergeChannelRecord(existing, c) : c);
  }
  const mergedChannels = [...chMap.values()].slice(0, 20);

  // Video Intelligence (dedupe by videoId, prefer captions)
  const viMap = new Map<string, VideoIntelligenceRecord>();
  for (const v of prevSnap.videoIntelligence?.records ?? []) {
    if (!v || typeof v !== 'object' || typeof v.videoId !== 'string') continue;
    viMap.set(v.videoId, v);
  }
  for (const v of nextSnap.videoIntelligence?.records ?? []) {
    if (!v || typeof v !== 'object' || typeof v.videoId !== 'string') continue;
    const existing = viMap.get(v.videoId);
    viMap.set(v.videoId, existing ? mergeVideoIntelRecord(existing, v) : v);
  }
  const mergedVi = [...viMap.values()].slice(0, 30);

  const resolvedPlanRequestId = nextSnap.planRequestId ?? prevSnap.planRequestId;
  const resolvedPlanFingerprint = nextSnap.planFingerprint ?? prevSnap.planFingerprint;
  const resolvedPlanSource = nextSnap.planSource ?? prevSnap.planSource;

  return {
    ...(resolvedPlanRequestId ? { planRequestId: resolvedPlanRequestId } : {}),
    ...(resolvedPlanFingerprint ? { planFingerprint: resolvedPlanFingerprint } : {}),
    ...(resolvedPlanSource ? { planSource: resolvedPlanSource } : {}),
    collectedAt: nextSnap.collectedAt || prevSnap.collectedAt,
    freshness: prevSnap.freshness === 'live' && nextSnap.freshness === 'live' ? 'live' : 'mixed',
    youtubeSearch: {
      ...(mergedYtRecords.length > 0 && nextSnap.youtubeSearch.records.length === 0
        ? prevSnap.youtubeSearch
        : nextSnap.youtubeSearch),
      status: mergedYtRecords.length > 0 ? 'ok' : nextSnap.youtubeSearch.status,
      includedCount: mergedYtRecords.length,
      totalAvailable: Math.max(
        prevSnap.youtubeSearch.totalAvailable,
        nextSnap.youtubeSearch.totalAvailable,
        ytMap.size,
      ),
      omittedCount: Math.max(
        0,
        Math.max(
          prevSnap.youtubeSearch.totalAvailable,
          nextSnap.youtubeSearch.totalAvailable,
          ytMap.size,
        ) - mergedYtRecords.length,
      ),
      records: mergedYtRecords,
      ...(mergedYtRuns.length > 0 ? { runs: mergedYtRuns } : {}),
    },
    opportunityRadar: {
      ...(mergedRadRecords.length > 0 && nextSnap.opportunityRadar.records.length === 0
        ? prevSnap.opportunityRadar
        : nextSnap.opportunityRadar),
      status: mergedRadRecords.length > 0 ? 'ok' : nextSnap.opportunityRadar.status,
      includedCount: mergedRadRecords.length,
      totalAvailable: Math.max(
        prevSnap.opportunityRadar.totalAvailable,
        nextSnap.opportunityRadar.totalAvailable,
        radMap.size,
      ),
      omittedCount: Math.max(
        0,
        Math.max(
          prevSnap.opportunityRadar.totalAvailable,
          nextSnap.opportunityRadar.totalAvailable,
          radMap.size,
        ) - mergedRadRecords.length,
      ),
      records: mergedRadRecords,
      ...(mergedRadRuns.length > 0 ? { runs: mergedRadRuns } : {}),
    },
    pythonScout: {
      ...(mergedPyRecords.length > 0 && nextSnap.pythonScout.records.length === 0
        ? prevSnap.pythonScout
        : nextSnap.pythonScout),
      status: mergedPyRecords.length > 0 ? 'ok' : nextSnap.pythonScout.status,
      ok: mergedPyRecords.length > 0 || nextSnap.pythonScout.ok,
      includedCount: mergedPyRecords.length,
      totalAvailable: Math.max(
        prevSnap.pythonScout.totalAvailable,
        nextSnap.pythonScout.totalAvailable,
        pyMap.size,
      ),
      omittedCount: Math.max(
        0,
        Math.max(
          prevSnap.pythonScout.totalAvailable,
          nextSnap.pythonScout.totalAvailable,
          pyMap.size,
        ) - mergedPyRecords.length,
      ),
      records: mergedPyRecords,
      ...(mergedPyRuns.length > 0 ? { runs: mergedPyRuns } : {}),
    },
    channelAnalyzer: {
      ...(mergedChannels.length > 0 && nextSnap.channelAnalyzer.channels.length === 0
        ? prevSnap.channelAnalyzer
        : nextSnap.channelAnalyzer),
      status: mergedChannels.length > 0 ? 'ok' : nextSnap.channelAnalyzer.status,
      targetIds: Array.from(
        new Set([...prevSnap.channelAnalyzer.targetIds, ...nextSnap.channelAnalyzer.targetIds]),
      ),
      includedCount: mergedChannels.length,
      totalAvailable: Math.max(
        prevSnap.channelAnalyzer.totalAvailable,
        nextSnap.channelAnalyzer.totalAvailable,
        chMap.size,
      ),
      omittedCount: Math.max(
        0,
        Math.max(
          prevSnap.channelAnalyzer.totalAvailable,
          nextSnap.channelAnalyzer.totalAvailable,
          chMap.size,
        ) - mergedChannels.length,
      ),
      channels: mergedChannels,
    },
    ...(mergedVi.length > 0 || nextSnap.videoIntelligence
      ? {
          videoIntelligence: {
            status: mergedVi.length > 0 ? 'ok' : (nextSnap.videoIntelligence?.status ?? 'empty'),
            records: mergedVi,
            errors: nextSnap.videoIntelligence?.errors ?? prevSnap.videoIntelligence?.errors ?? [],
          },
        }
      : {}),
  };
}

/**
 * Accumulates validated research data across rounds for the same project.
 * - Never wipes prior collected snapshots or external sources on follow-up imports.
 * - Deduplicates videos by `videoId`, channels by `channelId`, and URLs by canonical URL.
 * - Keeps separate Radar run baselines and Python run records intact.
 */
export function mergeProjectResearchSessions(
  prev: ExternalResearchSession | null | undefined,
  next: ExternalResearchSession,
): ExternalResearchSession {
  const nowMs = Date.parse(next.completedAt) || Date.now();
  if (!prev) {
    const latestRunStatus: ResearchAccumulationMeta['latestRunStatus'] = next.sufficiencyMet
      ? 'ok'
      : 'partial';
    return {
      ...next,
      accumulationMeta: {
        accumulatedRunsCount: 1,
        firstCollectedAt: nowMs,
        lastUpdatedAt: nowMs,
        latestRunStatus,
        latestRunCompletedAt: nowMs,
        preservedPriorDataOnLatestRun: false,
        sourceRunHistory: [
          {
            runId: `${nowMs}_1`,
            completedAt: nowMs,
            status: latestRunStatus,
            youtubeCount: next.researchSnapshot?.youtubeSearch.includedCount ?? 0,
            radarCount: next.researchSnapshot?.opportunityRadar.includedCount ?? 0,
            pythonCount: next.researchSnapshot?.pythonScout.includedCount ?? 0,
            channelCount: next.researchSnapshot?.channelAnalyzer.includedCount ?? 0,
            externalSourcesCount: next.externalSources.length,
          },
        ],
      },
    };
  }

  const mergedSnapshot = mergeSnapshots(prev.researchSnapshot, next.researchSnapshot);

  const prevImportIds = new Set((prev.imports ?? []).map((imp) => imp.requestId));
  const hasNewCurationImport = (next.imports ?? []).some(
    (imp) => imp.stage === 'curation' && imp.valid && !prevImportIds.has(imp.requestId),
  );
  const hasNewFollowupImport = (next.imports ?? []).some(
    (imp) => imp.stage === 'followup' && imp.valid && !prevImportIds.has(imp.requestId),
  );
  const isCurationWorkflow =
    next.workflowState === 'curation_response_validated' ||
    next.workflowState === 'ready_for_prompt';
  const isCurationRefresh =
    hasNewCurationImport ||
    (isCurationWorkflow &&
      !hasNewFollowupImport &&
      next.pendingRecuration !== true &&
      next.audit !== prev.audit);
  const isRecurationAdditive = Boolean(prev.pendingRecuration && isCurationRefresh);

  const rejectedIds = new Set<string>();
  for (const r of next.audit.rejectedItems) {
    if (r.idOrHandle?.trim()) {
      const rawId = r.idOrHandle.trim();
      rejectedIds.add(rawId.toLowerCase());
      if (/^https?:\/\//i.test(rawId)) {
        rejectedIds.add(canonicalizeWebUrl(rawId).toLowerCase());
      }
    }
  }

  const sourceMap = new Map<string, ExternalWebSource>();
  if (!isCurationRefresh || isRecurationAdditive) {
    for (const s of prev.externalSources) {
      const canon = canonicalizeWebUrl(s.url);
      if (rejectedIds.has(canon.toLowerCase()) || rejectedIds.has(s.url.toLowerCase())) continue;
      sourceMap.set(canon, s);
    }
  }
  for (const s of next.externalSources) {
    const k = canonicalizeWebUrl(s.url);
    if (rejectedIds.has(k.toLowerCase()) || rejectedIds.has(s.url.toLowerCase())) continue;
    const existing = sourceMap.get(k);
    if (!existing) {
      sourceMap.set(k, s);
    } else {
      sourceMap.set(k, {
        ...existing,
        ...s,
        snippet: s.snippet || existing.snippet,
        publishedAt: s.publishedAt || existing.publishedAt,
      });
    }
  }
  const mergedSources = [...sourceMap.values()];

  const videoMap = new Map<string, ExternalResearchSession['audit']['acceptedVideos'][number]>();
  if (!isCurationRefresh || isRecurationAdditive) {
    for (const v of prev.audit.acceptedVideos) {
      if (rejectedIds.has(v.videoId.toLowerCase())) continue;
      videoMap.set(v.videoId, v);
    }
  }
  for (const v of next.audit.acceptedVideos) videoMap.set(v.videoId, v);

  const chMap = new Map<string, ExternalResearchSession['audit']['acceptedChannels'][number]>();
  if (!isCurationRefresh || isRecurationAdditive) {
    for (const c of prev.audit.acceptedChannels) {
      if (rejectedIds.has(c.channelId.toLowerCase())) continue;
      chMap.set(c.channelId, c);
    }
  }
  for (const c of next.audit.acceptedChannels) chMap.set(c.channelId, c);

  const wfMap = new Map<string, ExternalResearchSession['audit']['webFindings'][number]>();
  if (!isCurationRefresh || isRecurationAdditive) {
    for (const w of prev.audit.webFindings) {
      const canon = canonicalizeWebUrl(w.url);
      if (rejectedIds.has(canon.toLowerCase()) || rejectedIds.has(w.url.toLowerCase())) continue;
      wfMap.set(canon, w);
    }
  }
  for (const w of next.audit.webFindings) {
    const canon = canonicalizeWebUrl(w.url);
    if (rejectedIds.has(canon.toLowerCase()) || rejectedIds.has(w.url.toLowerCase())) continue;
    wfMap.set(canon, w);
  }

  const claimMap = new Map<
    string,
    NonNullable<ExternalResearchSession['audit']['factClaims']>[number]
  >();
  if (!isCurationRefresh || isRecurationAdditive) {
    for (const fc of prev.audit.factClaims ?? []) {
      claimMap.set(fc.claim.trim().toLowerCase(), fc);
    }
  }
  for (const fc of next.audit.factClaims ?? []) {
    claimMap.set(fc.claim.trim().toLowerCase(), fc);
  }

  const mergedRejectedMap = new Map<
    string,
    ExternalResearchSession['audit']['rejectedItems'][number]
  >();
  if (isRecurationAdditive) {
    for (const r of prev.audit.rejectedItems ?? []) {
      const rk = (r.idOrHandle || r.label).trim().toLowerCase();
      if (rk) mergedRejectedMap.set(rk, r);
    }
  }
  for (const r of next.audit.rejectedItems ?? []) {
    const rk = (r.idOrHandle || r.label).trim().toLowerCase();
    if (rk) mergedRejectedMap.set(rk, r);
  }

  const mergeStringList = (prevList?: string[], nextList?: string[]) =>
    isRecurationAdditive
      ? Array.from(new Set([...(prevList ?? []), ...(nextList ?? [])]))
      : nextList;

  const mergedCandidateAngles = (() => {
    if (!isRecurationAdditive) return next.audit.candidateAngles;
    const seen = new Set<string>();
    const combined: NonNullable<ExternalResearchSession['audit']['candidateAngles']> = [];
    for (const angle of [
      ...(next.audit.candidateAngles ?? []),
      ...(prev.audit.candidateAngles ?? []),
    ]) {
      const key = angle.title.trim().toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      combined.push(angle);
    }
    return combined.length > 0 ? combined : undefined;
  })();

  const mergedAudit = {
    ...prev.audit,
    ...next.audit,
    acceptedVideos: [...videoMap.values()],
    acceptedChannels: [...chMap.values()],
    rejectedItems: isRecurationAdditive
      ? [...mergedRejectedMap.values()]
      : next.audit.rejectedItems,
    webFindings: [...wfMap.values()],
    factClaims:
      claimMap.size > 0
        ? [...claimMap.values()]
        : isCurationRefresh && !isRecurationAdditive
          ? []
          : prev.audit.factClaims,
    crossEngineInsights: mergeStringList(
      prev.audit.crossEngineInsights,
      next.audit.crossEngineInsights,
    ),
    channelInsights: mergeStringList(prev.audit.channelInsights, next.audit.channelInsights),
    titleAndHookSignals: mergeStringList(
      prev.audit.titleAndHookSignals,
      next.audit.titleAndHookSignals,
    ),
    scienceGaps: mergeStringList(prev.audit.scienceGaps, next.audit.scienceGaps),
    productionResearchNeeds: mergeStringList(
      prev.audit.productionResearchNeeds,
      next.audit.productionResearchNeeds,
    ),
    candidateAngles: mergedCandidateAngles,
    episodeBrief: next.audit.episodeBrief ?? prev.audit.episodeBrief,
    completenessNoteFa: next.audit.completenessNoteFa || prev.audit.completenessNoteFa,
  };

  const nextHasLessData =
    (next.researchSnapshot?.youtubeSearch.includedCount ?? 0) === 0 &&
    (prev.researchSnapshot?.youtubeSearch.includedCount ?? 0) > 0;
  const preservedPriorDataOnLatestRun =
    !isCurationRefresh &&
    (nextHasLessData || (next.externalSources.length === 0 && prev.externalSources.length > 0));

  const prevMeta = prev.accumulationMeta;
  const latestRunStatus: ResearchAccumulationMeta['latestRunStatus'] = next.sufficiencyMet
    ? 'ok'
    : 'partial';
  const prevHistory = prevMeta?.sourceRunHistory ?? [];
  const nextRunCount = (prevMeta?.accumulatedRunsCount ?? prevHistory.length) + 1;
  const sourceRunHistory = [
    ...prevHistory.slice(-9),
    {
      runId: `${nowMs}_${nextRunCount}`,
      completedAt: nowMs,
      status: latestRunStatus,
      youtubeCount: next.researchSnapshot?.youtubeSearch.includedCount ?? 0,
      radarCount: next.researchSnapshot?.opportunityRadar.includedCount ?? 0,
      pythonCount: next.researchSnapshot?.pythonScout.includedCount ?? 0,
      channelCount: next.researchSnapshot?.channelAnalyzer.includedCount ?? 0,
      externalSourcesCount: next.externalSources.length,
    },
  ];

  const mergedYtAccepted = mergedAudit.acceptedVideos.filter(
    (v) => v.tab === 'youtubeSearch',
  ).length;
  const mergedRadarAccepted = mergedAudit.acceptedVideos.filter(
    (v) => v.tab === 'opportunityRadar',
  ).length;
  const mergedPyAccepted = mergedAudit.acceptedVideos.filter((v) => v.tab === 'pythonScout').length;
  const mergedChannelsAccepted = mergedAudit.acceptedChannels.length;

  const mergedCounts = {
    ...next.counts,
    youtubeRaw: Math.max(
      prev.counts.youtubeRaw,
      next.counts.youtubeRaw,
      mergedSnapshot?.youtubeSearch.includedCount ?? 0,
    ),
    youtubeAccepted: isCurationRefresh
      ? mergedYtAccepted
      : Math.max(mergedYtAccepted, prev.counts.youtubeAccepted, next.counts.youtubeAccepted),
    radarRaw: Math.max(
      prev.counts.radarRaw,
      next.counts.radarRaw,
      mergedSnapshot?.opportunityRadar.includedCount ?? 0,
    ),
    radarAccepted: isCurationRefresh
      ? mergedRadarAccepted
      : Math.max(mergedRadarAccepted, prev.counts.radarAccepted, next.counts.radarAccepted),
    pythonRaw: Math.max(
      prev.counts.pythonRaw,
      next.counts.pythonRaw,
      mergedSnapshot?.pythonScout.includedCount ?? 0,
    ),
    pythonAccepted: isCurationRefresh
      ? mergedPyAccepted
      : Math.max(mergedPyAccepted, prev.counts.pythonAccepted, next.counts.pythonAccepted),
    channelsRaw: Math.max(
      prev.counts.channelsRaw,
      next.counts.channelsRaw,
      mergedSnapshot?.channelAnalyzer.includedCount ?? 0,
    ),
    channelsAccepted: isCurationRefresh
      ? mergedChannelsAccepted
      : Math.max(
          mergedChannelsAccepted,
          prev.counts.channelsAccepted,
          next.counts.channelsAccepted,
        ),
    webSources: mergedSources.length,
    externalSourcesAccepted: mergedSources.length,
  };

  const prevRawTotal =
    (prev.researchSnapshot?.youtubeSearch.includedCount ?? 0) +
    (prev.researchSnapshot?.opportunityRadar.includedCount ?? 0) +
    (prev.researchSnapshot?.pythonScout.includedCount ?? 0) +
    (prev.researchSnapshot?.channelAnalyzer.includedCount ?? 0);
  const mergedRawTotal =
    (mergedSnapshot?.youtubeSearch.includedCount ?? 0) +
    (mergedSnapshot?.opportunityRadar.includedCount ?? 0) +
    (mergedSnapshot?.pythonScout.includedCount ?? 0) +
    (mergedSnapshot?.channelAnalyzer.includedCount ?? 0);
  const snapshotCollectedAtChanged = Boolean(
    next.researchSnapshot?.collectedAt &&
    prev.researchSnapshot?.collectedAt &&
    next.researchSnapshot.collectedAt !== prev.researchSnapshot.collectedAt,
  );
  const hasPriorCuration =
    prev.workflowState === 'curation_response_validated' ||
    prev.workflowState === 'ready_for_prompt' ||
    (prev.audit.engineCoverage?.length ?? 0) > 0;
  const pendingRecuration = isCurationRefresh
    ? false
    : next.pendingRecuration !== undefined
      ? next.pendingRecuration
      : hasPriorCuration && (mergedRawTotal > prevRawTotal || snapshotCollectedAtChanged);

  return {
    ...next,
    ...(pendingRecuration
      ? {
          pendingRecuration: true,
          pendingRecurationReasonFa:
            'داده‌های جدید از موتورهای پیگیری (Follow-up) اضافه شده است — برای طبقه‌بندی کامل، بسته Stage B را دوباره Export و Import کنید.',
        }
      : { pendingRecuration: false, pendingRecurationReasonFa: undefined }),
    externalSources: mergedSources,
    searchQueries: Array.from(new Set([...prev.searchQueries, ...next.searchQueries])),
    researchSnapshot: mergedSnapshot,
    audit: mergedAudit,
    counts: mergedCounts,
    accumulationMeta: {
      accumulatedRunsCount: nextRunCount,
      firstCollectedAt: prevMeta?.firstCollectedAt ?? nowMs,
      lastUpdatedAt: nowMs,
      latestRunStatus,
      latestRunCompletedAt: nowMs,
      preservedPriorDataOnLatestRun,
      sourceRunHistory,
    },
  };
}

/**
 * Merges gapProgress entries by case-insensitive gapId, letting newer entries
 * update status/summary while preserving prior entries for unrelated gaps.
 */
export function mergeGapProgress(
  prev: ExternalResearchSession['audit']['gapProgress'],
  next: ExternalResearchSession['audit']['gapProgress'],
): NonNullable<ExternalResearchSession['audit']['gapProgress']> {
  const map = new Map<
    string,
    NonNullable<ExternalResearchSession['audit']['gapProgress']>[number]
  >();
  for (const item of prev ?? []) {
    const key = item.gapId.trim().toLowerCase();
    if (!key) continue;
    map.set(key, item);
  }
  for (const item of next ?? []) {
    const key = item.gapId.trim().toLowerCase();
    if (!key) continue;
    map.set(key, item);
  }
  return [...map.values()];
}
