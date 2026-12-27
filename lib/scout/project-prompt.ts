import { collectSnapshotUrls, formatFourEngineSnapshotForPrompt } from './four-engine-research';
import { evaluateLocalCompletenessGate } from './research-coordinator';
import {
  canonicalizeWebUrl,
  classifyScientificWebSource,
  toEnglishPromptDiagnostic,
} from './research-quality-helpers';
import type { ExternalResearchSession } from './research-types';
import type { LiveResearchSummary } from './live-research-types';
import {
  buildChannelAndCosyVoiceBlock,
  buildSharedExactConstraintsText,
  getChannelPillarMeta,
  getNarrativeModeMeta,
  getProductionLevelMeta,
  OUTPUT_DELIMITERS,
  selectContextCosyVoiceCodes,
  TARGET_WORD_BUDGETS,
  type ChannelPillarId,
  type CosyVoiceInstructionCode,
  type NarrativeModeId,
  type ProductionLevelId,
  type ResolvedChannelPillarId,
  type ResolvedNarrativeModeId,
} from './channel-blueprint';
import {
  cleanRssNoise,
  distillFactSentences,
  type OfflineProjectIntel,
} from './offline-prompt-intel';
import type { Story } from './feed';
import { hasVoiceCardContent, type CreatorVoiceCard } from './voice-card';
import {
  formatTimestamp,
  type GlossaryEntry,
  type ItemAnnotation,
  type ResearchProject,
  type TimestampNote,
} from './research-utils';
import type { Video } from './youtube';
import type { VideoTranscriptBundle } from './youtube-transcripts';

export type ProjectPromptMode = 'long' | 'short' | 'titles' | 'audit';
export type ProjectPromptTone =
  | 'cinematic'
  | 'scientific'
  | 'storytelling'
  | 'casual'
  | 'news'
  | 'mindblowing'
  | 'calm'
  | 'debunk';
export type LongPromptLength = '8-10m' | '12-15m' | '18-25m';
export type ShortPromptLength = '30-45s' | '45-60s';
export type PromptTargetLength = LongPromptLength | ShortPromptLength;
export type PromptAudienceDepth = 'broad' | 'deep' | 'story';
export type PromptWorkflow = 'single' | 'phase1' | 'phase2';
export type PersianOutputStyle = 'natural' | 'faithful';
export type PromptSourceMode = 'research' | 'manual';

export const AUDIENCE_DEPTH_OPTIONS: ReadonlyArray<{
  id: PromptAudienceDepth;
  label: string;
  enDirective: string;
}> = [
  {
    id: 'broad',
    label: 'عمومی با عمق علمی',
    enDirective:
      'Broad Appeal, Intellectual Depth (V2.1 default: accessible to any curious viewer without dumbing down the science; concrete human-scale analogies, zero unnecessary math jargon, high shareability).',
  },
  {
    id: 'deep',
    label: 'علمی عمیق',
    enDirective:
      'Rigorous Science Enthusiast (keep equations intuitive in speech, but cite exact observational methods, error bars, competing astrophysical models, and primary mission instruments).',
  },
  {
    id: 'story',
    label: 'تحقیقی و معمایی',
    enDirective:
      'Investigative Mystery Arc (organize around observation -> question -> credible explanations -> evidence evaluation -> honest remaining unknowns; zero fake suspense).',
  },
];

export const PROMPT_MODES: ReadonlyArray<{
  id: ProjectPromptMode;
  label: string;
  hint: string;
}> = [
  {
    id: 'long',
    label: 'سناریوی بلند',
    hint: '۲ فایل TTS + فصل‌بندی + تدوین ۲D',
  },
  { id: 'short', label: 'Shorts', hint: '۳۰ تا ۶۰ ثانیه + حلقه + ۲ فایل TTS' },
  {
    id: 'titles',
    label: 'عنوان و قلاب',
    hint: '۱۵ تیتر امتیازدار + ۶ قلاب + تامنیل ۲D',
  },
  {
    id: 'audit',
    label: 'پژوهش و فکت‌چک',
    hint: 'شکاف منابع + لایسنس + نقشه ضبط',
  },
];

export const PROMPT_TONES: ReadonlyArray<{
  id: ProjectPromptTone;
  label: string;
  enLabel: string;
  shortHint: string;
  voiceProfile: string;
  avoid: string;
}> = [
  {
    id: 'cinematic',
    label: 'سینمایی و مقیاس کیهانی',
    enLabel: 'Cinematic Scale & Quiet Wonder',
    shortHint: 'تصویری، عمیق و کنترل‌شده با مکث‌های طبیعی (کد B·E·F·P)',
    voiceProfile:
      'Cinematic, evidence-led space documentary narrator guiding one curious viewer. Build awe through concrete physical scale, vivid yet accurate imagery, measured pacing, and natural punctuation pauses before major reveals — never constant movie-trailer booming.',
    avoid:
      'Do NOT write poetic purple prose, empty sci-fi buzzwords, or unsupported [PAUSE] tags (use natural punctuation and paragraph breaks instead).',
  },
  {
    id: 'scientific',
    label: 'مستند و علمی',
    enLabel: 'Show-How-We-Know Science Documentary',
    shortHint: 'تحلیلی، دقیق، مستدل و صمیمی (کد A·D·O·P)',
    voiceProfile:
      'Warm, trustworthy, evidence-first science communicator. Open with a real question, trace what was observed vs. inferred, state error bars and uncertainty naturally, and speak with calm intellectual clarity.',
    avoid:
      'Do NOT sound like a dry textbook, university lecture, or robotic abstract. Keep every technical phrase intuitive when spoken aloud.',
  },
  {
    id: 'storytelling',
    label: 'تحقیقی و معمایی',
    enLabel: 'Investigative Mystery Arc',
    shortHint: 'پرونده‌محور، سرنخ‌به-سرنخ و صادق در ابهام (کد B·G·F·Q)',
    voiceProfile:
      'Focused investigative narrator walking the viewer-as-investigator through real clues, competing credible explanations, and honest remaining unknowns. Plant real open loops rooted in actual measurements and resolve them cleanly.',
    avoid:
      'Do NOT invent fictional quotes, fake competing hypotheses, or artificial suspense where science already has a clear answer.',
  },
  {
    id: 'casual',
    label: 'صمیمی و هوشمند (طنز ظریف)',
    enLabel: 'Warm Curious & Lightly Playful',
    shortHint: 'دوستانه و روان با طنز خشک و به‌جا (کد A·J·I·P)',
    voiceProfile:
      'Warm, smart, conversational YouTube creator (off-camera guide) explaining a surprising cosmic reality to one curious viewer ("you", "we", natural contractions like "it\'s", "don\'t", "doesn\'t"). Allow occasional dry, understated wit when the fact genuinely earns it, then smoothly return to clear science.',
    avoid:
      'Do NOT use cringe slang, meme spam, "Hey guys welcome back" filler, or jokes that weaken scientific accuracy.',
  },
  {
    id: 'news',
    label: 'کشف تازه و مستند',
    enLabel: 'Composed Science-Discovery Update',
    shortHint: 'گزارش دقیق کشف جدید بدون هیاهوی زرد (کد L·D·M·P)',
    voiceProfile:
      'Composed, impartial science-news documentary style. Present the exact new observation, date, telescope/mission, and lasting scientific lesson briskly and clearly — separating preliminary findings from confirmed results.',
    avoid:
      'Do NOT use breaking-news panic, sensational headlines, or present unverified preprints as settled breakthroughs.',
  },
  {
    id: 'mindblowing',
    label: 'مقیاس و شگفتی واقعی',
    enLabel: 'True Paradox & Extreme Scale',
    shortHint: 'تضادهای واقعی و مقایسه‌های ملموس بدون کلیک‌بیت (کد C·E·F·Q)',
    voiceProfile:
      'Lively, high-retention explainer driven by verified extreme numbers, real counterintuitive physics, and concrete scale shifts. Build energy in short controlled waves so each discovery reveal lands with honest contrast.',
    avoid:
      'Do NOT exaggerate facts, drop uncertainty ranges (e.g., black hole mass estimates), shout, or use deceptive clickbait.',
  },
  {
    id: 'calm',
    label: 'آرام و تأمل‌برانگیز',
    enLabel: 'Calm Reflective Deep Dive',
    shortHint: 'ریتم نرم، متین و بدون هیجان اضافه برای موضوعات عمیق (کد A·E·O·P)',
    voiceProfile:
      'Calm, reflective, intellectually absorbing deep-dive voice. Flowing cadence, smooth transitions, warm quiet wonder, relaxed articulation around complex physics, zero abrupt hype spikes.',
    avoid:
      'Do NOT use loud exclamation marks, rapid-fire jump-cut pacing, anxious phrasing, or turn it into monotone sleep filler.',
  },
  {
    id: 'debunk',
    label: 'اصلاح باور غلط (با مدرک)',
    enLabel: 'Patient Evidence-Based Myth Correction',
    shortHint: 'مقایسه تصور رایج با داده واقعی بدون تحقیر (کد K·D·G·P)',
    voiceProfile:
      'Patient, confident, non-condescending science guide contrasting a popular misconception against actual observational evidence. Highlight the contrast cleanly, then reward the viewer with the cooler real explanation.',
    avoid:
      'Do NOT ridicule viewers or creators, sound smug, or make personal attacks — evaluate claims with verifiable evidence only.',
  },
];

export const LONG_LENGTH_OPTIONS: ReadonlyArray<{
  id: LongPromptLength;
  label: string;
  targetWords: string;
}> = [
  {
    id: '8-10m',
    label: TARGET_WORD_BUDGETS['8-10m'].labelFa,
    targetWords: TARGET_WORD_BUDGETS['8-10m'].targetWordsEn,
  },
  {
    id: '12-15m',
    label: TARGET_WORD_BUDGETS['12-15m'].labelFa,
    targetWords: TARGET_WORD_BUDGETS['12-15m'].targetWordsEn,
  },
  {
    id: '18-25m',
    label: TARGET_WORD_BUDGETS['18-25m'].labelFa,
    targetWords: TARGET_WORD_BUDGETS['18-25m'].targetWordsEn,
  },
];

export const SHORT_LENGTH_OPTIONS: ReadonlyArray<{
  id: ShortPromptLength;
  label: string;
  targetWords: string;
}> = [
  {
    id: '30-45s',
    label: TARGET_WORD_BUDGETS['30-45s'].labelFa,
    targetWords: TARGET_WORD_BUDGETS['30-45s'].targetWordsEn,
  },
  {
    id: '45-60s',
    label: TARGET_WORD_BUDGETS['45-60s'].labelFa,
    targetWords: TARGET_WORD_BUDGETS['45-60s'].targetWordsEn,
  },
];

export const LARGE_PROMPT_CHAR_LIMIT = 48_000;

const MAX_VIDEO_DESCRIPTION_CHARS = 1_200;
const MAX_STORY_BODY_CHARS = 2_200;

export interface CachedArticleSnippet {
  title?: string;
  paragraphs: string[];
  fetchedAt?: number;
}

export interface ProjectDataGap {
  id: string;
  severity: 'critical' | 'warning' | 'info';
  resolved: boolean;
  labelFa: string;
  promptNoteEn: string;
}

export interface ProjectDataAudit {
  readinessScore: number;
  readinessLevel: 'weak' | 'moderate' | 'strong';
  readinessLabelFa: string;
  officialStoryCount: number;
  articlesWithFullTextCount: number;
  videosWithDateCount: number;
  videosWithDescriptionCount: number;
  videosWithCaptionsFlagCount: number;
  videosWithTranscriptsCount: number;
  videosWithChaptersCount: number;
  needsCheckCount: number;
  verifiedUrlCount: number;
  uniqueStorySourceCount: number;
  uniqueVideoChannelCount: number;
  capturedAtIso: string;
  isManualMode?: boolean;
  gaps: ProjectDataGap[];
}

export interface BuildProjectPromptInput {
  project: ResearchProject;
  stories: Story[];
  videos: Video[];
  annotations: Record<string, ItemAnnotation>;
  timestampNotes: Record<string, TimestampNote[]>;
  glossary?: GlossaryEntry[];
  cachedArticles?: Record<string, CachedArticleSnippet | undefined>;
  videoTranscripts?: Record<string, VideoTranscriptBundle | undefined>;
  liveResearchSummary?: LiveResearchSummary | null;
  researchSession?: ExternalResearchSession | null;
  offlineIntel?: OfflineProjectIntel | null;
  includeOfflineNewsIntel?: boolean;
  includeRadarIntel?: boolean;
  includeChannelIntel?: boolean;
  /** @deprecated Ignored — Channel Identity V2.1 is always injected deterministically. */
  includeChannelIdentity?: boolean;
  /** @deprecated Ignored — CosyVoice 3 is always injected in full script workflows (`single` & `phase2`, `long`/`short`). */
  includeCosyVoicePlan?: boolean;
  pillar?: ChannelPillarId;
  narrativeMode?: NarrativeModeId;
  productionLevel?: ProductionLevelId;
  mode: ProjectPromptMode;
  tone: ProjectPromptTone;
  audienceDepth?: PromptAudienceDepth;
  targetLength?: PromptTargetLength;
  /** @deprecated Ignored — live web verification is always mandatory. */
  requireWebVerification?: boolean;
  customFocus?: string;
  workflow?: PromptWorkflow;
  selectedAngle?: string;
  selectedThumbnailText?: string;
  selectedThumbnailVisual?: string;
  selectedOpeningHook?: string;
  selectedOpeningCode?: string;
  voiceCard?: CreatorVoiceCard | null;
  persianStyle?: PersianOutputStyle;
  promptSourceMode?: PromptSourceMode;
  manualTopic?: string;
  manualBrief?: string;
  includeProjectLinksInManual?: boolean;
  previousEpisodeTitles?: readonly string[];
  currentFingerprint?: string;
  hasYouTubeApiKey?: boolean;
  capturedAt?: number;
  includePromptText?: boolean;
}

export interface BuiltProjectPrompt {
  prompt: string;
  persianAuditPrompt: string;
  sourceMode: PromptSourceMode;
  wordCount: number;
  charCount: number;
  storyCount: number;
  videoCount: number;
  noteCount: number;
  quoteCount: number;
  timestampCount: number;
  glossaryCount: number;
  cachedArticleCount: number;
  transcriptVideoCount: number;
  offlineIntelSummary: {
    matchedSpaceCount: number;
    liveMatchCount: number;
    gapCount: number;
    youtubeUpdateCount: number;
    radarVideoCount: number;
    pythonRowCount: number;
    channelVideoCount: number;
    searchVideoCount: number;
  };
  resolvedPillar: {
    id: Exclude<ChannelPillarId, 'auto'>;
    labelFa: string;
    enLabel: string;
    autoDetected: boolean;
    confidence: 'high' | 'medium' | 'low';
    matchedTerms: string[];
    tied: boolean;
  };
  resolvedNarrativeMode: {
    id: Exclude<NarrativeModeId, 'auto'>;
    labelFa: string;
    enLabel: string;
    autoDetected: boolean;
  };
  resolvedProductionLevel: {
    id: ProductionLevelId;
    labelFa: string;
    enLabel: string;
  };
  embeddedCosyVoiceCodes: CosyVoiceInstructionCode[];
  isEmpty: boolean;
  isLarge: boolean;
  audit: ProjectDataAudit;
}

function getToneConfig(tone: ProjectPromptTone) {
  return PROMPT_TONES.find((entry) => entry.id === tone) ?? PROMPT_TONES[0];
}

function readPythonScalar(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  return '';
}

function cleanPhase1FieldValue(raw: string): string {
  return raw
    .replace(/^\*{1,2}|(?:\*{1,2})$/g, '')
    .replace(/^`+|`+$/g, '')
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractPhase1Field(block: string, labels: readonly string[]): string {
  for (const label of labels) {
    const escaped = label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(
      `(?:^|\\n)\\s*(?:\\d+[.)]\\s*|[-*•]\\s*)?(?:\\*{1,2})?${escaped}(?:\\*{1,2})?\\s*[:\\-–—](?:\\*{1,2})?\\s*(?:\\*{1,2})?([^\\n]+)`,
      'i',
    );
    const match = block.match(re);
    if (match?.[1]) {
      const cleaned = cleanPhase1FieldValue(match[1]);
      if (cleaned) return cleaned;
    }
  }
  return '';
}

export interface ParsedPhase1PackagingOption {
  label: string;
  title: string;
  thumbnailText: string;
  thumbnailVisual: string;
  openingHook: string;
  openingCode: string;
}

/**
 * Parses Phase 1 AI packaging output (Option A/B/C or 1/2/3) into the 5 locked
 * Phase 2 handoff fields so the creator can populate Phase 2 in one click.
 */
export function parsePhase1PackagingResponse(rawText: string): ParsedPhase1PackagingOption[] {
  const normalized = rawText.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const optionHeaderRe =
    /(?:^|\n)\s*(?:#{1,4}\s*|\*\*\s*)?(?:Option|Triangle|Pick|Concept|Idea|Package)\s+([A-C1-3])(?:\s*[:.)\-–—]|\s+\(|\s*\*\*|\s*$)/gim;
  const matches: Array<{ label: string; index: number }> = [];
  let match: RegExpExecArray | null;
  while ((match = optionHeaderRe.exec(normalized)) !== null) {
    const key = (match[1] ?? '').toUpperCase();
    matches.push({ label: `Option ${key}`, index: match.index });
  }

  const chunks: Array<{ label: string; body: string }> =
    matches.length > 0
      ? matches.map((m, idx) => ({
          label: m.label,
          body: normalized.slice(m.index, matches[idx + 1]?.index ?? normalized.length),
        }))
      : [{ label: 'Option A', body: normalized }];

  const parsed: ParsedPhase1PackagingOption[] = [];
  for (const chunk of chunks) {
    const title = extractPhase1Field(chunk.body, [
      'Winning Title',
      'Title',
      'Title / Angle',
      'Angle',
    ]);
    const thumbnailText = extractPhase1Field(chunk.body, [
      'Thumbnail Text',
      'Thumb Text',
      'Overlay Text',
    ]);
    const thumbnailVisual = extractPhase1Field(chunk.body, [
      'Thumbnail Visual',
      'Thumbnail Concept',
      'Visual Concept',
      'Thumbnail',
    ]);
    const openingHook = extractPhase1Field(chunk.body, [
      '0–5s Spoken Hook',
      '0-5s Spoken Hook',
      '0–5s Hook',
      '0-5s Hook',
      'Spoken Hook',
      'Opening Hook',
      'Hook',
    ]);
    const rawOpeningCode = extractPhase1Field(chunk.body, [
      'Recommended CosyVoice Opening Code',
      'Recommended Opening CosyVoice Code',
      'CosyVoice Opening Code',
      'Opening CosyVoice Code',
      'Recommended Opening Code',
      'Opening Code',
      'CosyVoice Code',
      'Voice Code',
    ]);
    const explicitCosyMatch = rawOpeningCode.match(/\[?\s*COSYVOICE\s+([A-Q])\s*\]?/i);
    const cueOrSoleCodeMatch =
      explicitCosyMatch ??
      rawOpeningCode.match(
        /^\s*(?:\[\s*|\(\s*)?([A-Q])(?:\s*\]|\s*\))?\s*$|^\s*([A-Q])\s*[:—–-]\s|(?:\b(?:code|instruction)\b\s*[:-]?\s*|\[\s*)([A-Q])(?=$|[\s)\].,;—–:-])/i,
      );
    const matchedCode = cueOrSoleCodeMatch
      ? (cueOrSoleCodeMatch[1] ?? cueOrSoleCodeMatch[2] ?? cueOrSoleCodeMatch[3] ?? '')
      : '';
    const isUppercaseValid =
      Boolean(explicitCosyMatch) ||
      Boolean(matchedCode && matchedCode === matchedCode.toUpperCase());
    const openingCode = isUppercaseValid
      ? `[COSYVOICE ${matchedCode.toUpperCase()}]`
      : rawOpeningCode;

    if (title || thumbnailText || thumbnailVisual || openingHook || openingCode) {
      parsed.push({
        label: chunk.label,
        title,
        thumbnailText,
        thumbnailVisual,
        openingHook,
        openingCode,
      });
    }
  }
  return parsed;
}

function resolveTargetLengthMeta(
  mode: ProjectPromptMode,
  targetLength?: PromptTargetLength,
): { label: string; targetWords: string } {
  if (mode === 'short') {
    const found =
      SHORT_LENGTH_OPTIONS.find((item) => item.id === targetLength) ?? SHORT_LENGTH_OPTIONS[1];
    return found;
  }
  const found =
    LONG_LENGTH_OPTIONS.find((item) => item.id === targetLength) ?? LONG_LENGTH_OPTIONS[1];
  return found;
}

function trimCleanly(text: string, maxChars: number): { text: string; truncated: boolean } {
  const normalized = text
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (normalized.length <= maxChars) return { text: normalized, truncated: false };
  const slice = normalized.slice(0, maxChars);
  const lastBreak = Math.max(slice.lastIndexOf('\n'), slice.lastIndexOf('. '));
  const cut = lastBreak > maxChars * 0.65 ? slice.slice(0, lastBreak + 1).trim() : slice.trim();
  return { text: `${cut} […]`, truncated: true };
}

function parseNumericStat(video: Video, label: string): number | null {
  const entry = video.stats.find((item) => item.label.toLowerCase() === label.toLowerCase());
  if (!entry) return null;
  const cleaned = entry.count.replace(/,/g, '').trim();
  if (!cleaned) return null;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

function formatCompactNumber(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return String(Math.round(value));
}

function computeVideoMetrics(
  video: Video,
  capturedAtMs: number,
): {
  isoDate: string;
  views: number | null;
  likes: number | null;
  comments: number | null;
  viewsPerDay: number | null;
  engagementRatePct: number | null;
} {
  let isoDate = '';
  let publishedMs = NaN;
  if (video.date) {
    const parsed = Date.parse(video.date);
    if (Number.isFinite(parsed)) {
      publishedMs = parsed;
      isoDate = new Date(parsed).toISOString().slice(0, 10);
    }
  }
  const views = parseNumericStat(video, 'views');
  const likes = parseNumericStat(video, 'likes');
  const comments = parseNumericStat(video, 'comments');
  let viewsPerDay: number | null = null;
  if (views !== null && Number.isFinite(publishedMs) && publishedMs <= capturedAtMs + 60_000) {
    const ageDays = Math.max(1 / 24, (capturedAtMs - publishedMs) / (24 * 60 * 60 * 1000));
    viewsPerDay = views / ageDays;
  }
  let engagementRatePct: number | null = null;
  if (views !== null && views > 0 && (likes !== null || comments !== null)) {
    engagementRatePct = (((likes ?? 0) + (comments ?? 0)) / views) * 100;
  }
  return { isoDate, views, likes, comments, viewsPerDay, engagementRatePct };
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

const OFFICIAL_SPACE_HOST_RE =
  /(?:^|\.)(?:nasa\.gov|esa\.int|esahubble\.org|esawebb\.org|webbtelescope\.org|hubblesite\.org|stsci\.edu|jpl\.nasa\.gov|nature\.com|science\.org|iopscience\.iop\.org|academic\.oup\.com|aanda\.org|aps\.org|agu\.org|pnas\.org|eso\.org|noirlab\.edu|ligo\.caltech\.edu|almaobservatory\.org|cern\.ch)$/i;
const STRICT_OFFICIAL_PUBLISHER_RE =
  /^(?:nasa|esa|european space agency|stsci|space telescope science institute|jpl|jet propulsion laboratory|nature|science|eso|european southern observatory|cern)(?:\s*(?:\/|-|—|:)\s*.+)?$/i;

function narrowSourceType(
  raw?: string,
): ExternalResearchSession['externalSources'][number]['sourceType'] {
  if (
    raw === 'primary' ||
    raw === 'peer_reviewed' ||
    raw === 'preprint' ||
    raw === 'institutional' ||
    raw === 'news' ||
    raw === 'other'
  ) {
    return raw;
  }
  return undefined;
}

function isOfficialSpaceFindingUrl(
  url: string,
  sourceName: string,
  meta?: {
    domain?: string;
    sourceType?: ExternalResearchSession['externalSources'][number]['sourceType'];
    doi?: string;
    isPreprint?: boolean;
    peerReviewed?: boolean;
  },
): boolean {
  const trimmedUrl = url.trim();
  if (trimmedUrl) {
    const cls = classifyScientificWebSource({
      url: trimmedUrl,
      domain: meta?.domain,
      sourceType: meta?.sourceType,
      doi: meta?.doi,
      isPreprint: meta?.isPreprint,
      peerReviewed: meta?.peerReviewed,
    });
    if (cls.isPreprint) return false;
    return Boolean(cls.host) && OFFICIAL_SPACE_HOST_RE.test(cls.host);
  }
  if (meta?.isPreprint || meta?.sourceType === 'preprint') return false;
  return STRICT_OFFICIAL_PUBLISHER_RE.test(sourceName.trim());
}

function normalizeAuditSourceUrl(raw?: string | null): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) return '';
  return canonicalizeWebUrl(trimmed);
}

function buildDataAudit(params: {
  stories: Story[];
  videos: Video[];
  annotations: Record<string, ItemAnnotation>;
  timestampNotes: Record<string, TimestampNote[]>;
  cachedArticles?: Record<string, CachedArticleSnippet | undefined>;
  videoTranscripts?: Record<string, VideoTranscriptBundle | undefined>;
  researchSession?: ExternalResearchSession | null;
  offlineIntel?: OfflineProjectIntel | null;
  includeOfflineNewsIntel?: boolean;
  includeRadarIntel?: boolean;
  includeChannelIntel?: boolean;
  quoteCount: number;
  timestampCount: number;
  capturedAtMs: number;
  isManualMode?: boolean;
  hasManualBrief?: boolean;
  manualBriefText?: string;
}): ProjectDataAudit {
  const {
    stories,
    videos,
    annotations,
    timestampNotes,
    cachedArticles,
    videoTranscripts,
    researchSession = null,
    offlineIntel,
    includeOfflineNewsIntel = true,
    includeRadarIntel = true,
    includeChannelIntel = true,
    quoteCount,
    timestampCount,
    capturedAtMs,
    isManualMode = false,
    hasManualBrief = false,
    manualBriefText,
  } = params;
  const capturedAtIso = new Date(capturedAtMs).toISOString().slice(0, 10);

  if (isManualMode) {
    const manualUrls = new Set<string>();
    const uniqueManualSources = new Set<string>();
    const uniqueManualChannels = new Set<string>();
    let manualOfficialCount = 0;
    let manualFullTextCount = 0;
    for (const story of stories) {
      if (story.url?.trim()) manualUrls.add(story.url.trim());
      if (story.source?.trim()) uniqueManualSources.add(story.source.trim());
      if (story.official) manualOfficialCount += 1;
      const cached = cachedArticles?.[story.id];
      if ((cached && cached.paragraphs.length > 0) || story.body.trim().length >= 160) {
        manualFullTextCount += 1;
      }
    }
    for (const video of videos) {
      if (video.id?.trim()) manualUrls.add(`https://www.youtube.com/watch?v=${video.id.trim()}`);
      if (video.channel?.trim()) uniqueManualChannels.add(video.channel.trim());
    }
    if (manualBriefText?.trim()) {
      const urlMatches = manualBriefText.match(/https?:\/\/[^\s<>"')]+/gi) ?? [];
      for (const rawUrl of urlMatches) {
        const cleanUrl = rawUrl.replace(/[.,;!?]+$/, '').trim();
        if (cleanUrl) {
          manualUrls.add(cleanUrl);
          if (/(?:youtube\.com|youtu\.be)/i.test(cleanUrl)) {
            uniqueManualChannels.add('Creator Reference Video');
          } else {
            uniqueManualSources.add('Creator Web Reference');
          }
        }
      }
    }
    const gaps: ProjectDataGap[] = [
      {
        id: 'manual-topic-mode',
        severity: 'info',
        resolved: true,
        labelFa:
          'حالت موضوع دستی فعال است: هیچ‌کدام از موتورهای تحقیق (رادار، پایتون، اخبار، تحلیل کانال) وارد پرامپت نشده‌اند.',
        promptNoteEn:
          'Creator selected MANUAL TOPIC-ONLY MODE (zero internal research engines attached). Run independent primary-source verification before stating hard numbers.',
      },
      {
        id: 'manual-brief-status',
        severity: 'info',
        resolved: hasManualBrief || stories.length > 0 || videos.length > 0,
        labelFa: hasManualBrief
          ? 'توضیحات/زاویه دستی شما همراه با هویت کانال V2.1 و تنظیمات CosyVoice 3 درج شد.'
          : 'فقط عنوان موضوع ارسال می‌شود (در صورت نیاز می‌توانی توضیحات، متن خبر یا لینک یوتیوب هم بچسبانی).',
        promptNoteEn: hasManualBrief
          ? 'Creator-supplied manual brief/notes are attached.'
          : 'Topic title only (no extra brief text attached).',
      },
    ];
    return {
      readinessScore: 100,
      readinessLevel: 'strong',
      readinessLabelFa: 'آماده ارسال — حالت موضوع دستی (فقط موضوع شما + تمام تنظیمات کانال)',
      officialStoryCount: manualOfficialCount,
      articlesWithFullTextCount: manualFullTextCount,
      videosWithDateCount: 0,
      videosWithDescriptionCount: 0,
      videosWithCaptionsFlagCount: 0,
      videosWithTranscriptsCount: 0,
      videosWithChaptersCount: 0,
      needsCheckCount: 0,
      verifiedUrlCount: manualUrls.size,
      uniqueStorySourceCount: uniqueManualSources.size,
      uniqueVideoChannelCount: uniqueManualChannels.size,
      capturedAtIso,
      isManualMode: true,
      gaps,
    };
  }

  let officialStoryCount = 0;
  let articlesWithFullTextCount = 0;
  let needsCheckCount = 0;

  for (const story of stories) {
    if (story.official) officialStoryCount += 1;
    const cached = cachedArticles?.[story.id];
    const hasCached = Boolean(cached && cached.paragraphs.length > 0);
    const hasBody = story.body.trim().length >= 160;
    if (hasCached || hasBody) articlesWithFullTextCount += 1;
    if (annotations[`story:${story.id}`]?.tag === 'Needs Check') needsCheckCount += 1;
  }

  let videosWithDateCount = 0;
  let videosWithDescriptionCount = 0;
  let videosWithCaptionsFlagCount = 0;
  let videosWithTimestampsCount = 0;
  let videosWithTranscriptsCount = 0;
  let videosWithChaptersCount = 0;

  for (const video of videos) {
    if (video.date && Number.isFinite(Date.parse(video.date))) videosWithDateCount += 1;
    if (video.description.trim().length >= 40) videosWithDescriptionCount += 1;
    if (video.hasCaptions) videosWithCaptionsFlagCount += 1;
    const hasManualTimestamps = (timestampNotes[video.id]?.length ?? 0) > 0;
    if (hasManualTimestamps) videosWithTimestampsCount += 1;
    const t = videoTranscripts?.[video.id];
    if (t?.excerpt?.trim()) videosWithTranscriptsCount += 1;
    if (hasManualTimestamps || (t?.chapters?.length ?? 0) > 0) videosWithChaptersCount += 1;
    if (annotations[`video:${video.id}`]?.tag === 'Needs Check') needsCheckCount += 1;
  }

  const gaps: ProjectDataGap[] = [];
  let score = 0;

  const autoMatchedSpaceStories =
    includeOfflineNewsIntel && offlineIntel ? offlineIntel.matchedSpaceStories : [];
  const autoMatchedSpaceCount = autoMatchedSpaceStories.length;
  const autoMatchedOfficialCount = autoMatchedSpaceStories.filter((m) => m.story.official).length;
  const autoMatchedFullTextCount = autoMatchedSpaceStories.filter((m) => {
    const cached = cachedArticles?.[m.story.id];
    return Boolean(cached && cached.paragraphs.length > 0) || m.story.body.trim().length >= 160;
  }).length;
  const autoMatchedVideoIds = new Set<string>();
  if (offlineIntel) {
    if (includeRadarIntel) {
      for (const c of offlineIntel.radarIntel?.topCandidates ?? []) {
        if (c.id) autoMatchedVideoIds.add(c.id);
      }
      for (const r of offlineIntel.pythonScoutIntel?.topRows ?? []) {
        if (r.videoId) autoMatchedVideoIds.add(r.videoId);
      }
      for (const sv of offlineIntel.searchIntel?.topVideos ?? []) {
        if (sv.id) autoMatchedVideoIds.add(sv.id);
      }
    }
    if (includeChannelIntel) {
      for (const o of offlineIntel.channelIntel?.topOutliers ?? []) {
        if (o.videoId) autoMatchedVideoIds.add(o.videoId);
      }
    }
  }
  const autoMatchedBenchmarkVideoCount = offlineIntel
    ? (includeRadarIntel ? (offlineIntel.radarIntel?.topCandidates.length ?? 0) : 0) +
      (includeRadarIntel ? (offlineIntel.pythonScoutIntel?.topRows.length ?? 0) : 0) +
      (includeRadarIntel ? (offlineIntel.searchIntel?.topVideos.length ?? 0) : 0) +
      (includeChannelIntel ? (offlineIntel.channelIntel?.topOutliers.length ?? 0) : 0)
    : 0;
  let autoTranscriptCount = 0;
  let autoChapterOrCommentCount = 0;
  for (const vid of autoMatchedVideoIds) {
    const vt = videoTranscripts?.[vid];
    if (vt?.excerpt?.trim()) autoTranscriptCount += 1;
    if ((vt?.chapters?.length ?? 0) > 0 || (vt?.topComments?.length ?? 0) > 0) {
      autoChapterOrCommentCount += 1;
    }
  }
  if (offlineIntel && includeRadarIntel) {
    for (const r of offlineIntel.pythonScoutIntel?.topRows ?? []) {
      if (r.topComment?.trim()) autoChapterOrCommentCount += 1;
    }
  }

  const sessionWebFindings = researchSession?.audit.webFindings ?? [];
  const sessionExternalSources = researchSession?.externalSources ?? [];
  const sessionAcceptedVideos = researchSession?.audit.acceptedVideos ?? [];
  const sessionAcceptedChannels = researchSession?.audit.acceptedChannels ?? [];
  const uniqueSessionSourceKeys = new Set<string>();
  const uniqueSessionOfficialKeys = new Set<string>();
  for (const w of sessionWebFindings) {
    const key = normalizeAuditSourceUrl(w.url) || `finding:${(w.title || w.sourceName || '').trim().toLowerCase()}`;
    if (!key) continue;
    uniqueSessionSourceKeys.add(key);
    if (
      isOfficialSpaceFindingUrl(w.url, w.sourceName, {
        domain: w.domain,
        sourceType: narrowSourceType(w.sourceType),
        doi: w.doi,
        isPreprint: w.isPreprint,
        peerReviewed: w.peerReviewed,
      })
    ) {
      uniqueSessionOfficialKeys.add(key);
    }
  }
  for (const s of sessionExternalSources) {
    const key = normalizeAuditSourceUrl(s.url) || `ext:${(s.title || s.publisher || '').trim().toLowerCase()}`;
    if (!key) continue;
    uniqueSessionSourceKeys.add(key);
    if (
      isOfficialSpaceFindingUrl(s.url, s.publisher ?? s.domain ?? '', {
        domain: s.domain,
        sourceType: s.sourceType,
        doi: s.doi,
        isPreprint: s.isPreprint,
        peerReviewed: s.peerReviewed,
      })
    ) {
      uniqueSessionOfficialKeys.add(key);
    }
  }
  const sessionOfficialCount = uniqueSessionOfficialKeys.size;
  const sessionSourceTotal = uniqueSessionSourceKeys.size;
  const sessionMechanismsCount =
    researchSession?.audit.episodeBrief?.keyPhysicalMechanisms.length ?? 0;

  if (stories.length > 0) {
    score += 20;
  } else if (autoMatchedSpaceCount > 0) {
    score += Math.min(20, 12 + autoMatchedSpaceCount * 2);
    gaps.push({
      id: 'no-stories',
      severity: 'info',
      resolved: true,
      labelFa: `خبر مستقیمی به پروژه وصل نیست، اما ${autoMatchedSpaceCount} خبر هم‌موضوع از موتورهای داخلی برنامه (${autoMatchedFullTextCount} با متن کامل) اضافه شد.`,
      promptNoteEn: `0 directly linked stories, BUT ${autoMatchedSpaceCount} auto-matched Space/Science signal(s) (${autoMatchedFullTextCount} with full text) are included in Section 6 — do NOT claim the packet has zero sources.`,
    });
  } else if (sessionSourceTotal > 0) {
    score += Math.min(22, 14 + sessionSourceTotal * 2);
    gaps.push({
      id: 'no-stories',
      severity: 'info',
      resolved: true,
      labelFa: `${sessionSourceTotal} منبع یکتای وب (گزارش‌شده توسط AI خارجی — نیازمند بررسی مستقل؛ از ${sessionWebFindings.length} یافته و ${sessionExternalSources.length} رکورد خارجی) ثبت شد.`,
      promptNoteEn: `${sessionSourceTotal} unique external AI-reported source(s) are included in Section 6 (deduplicated across ${sessionWebFindings.length} web finding(s) and ${sessionExternalSources.length} external source record(s); not independently verified by app).`,
    });
  } else {
    gaps.push({
      id: 'no-stories',
      severity: 'critical',
      resolved: false,
      labelFa:
        'هیچ خبر یا مقاله پژوهشی به پروژه متصل نشده است (می‌توانی بسته تحقیق را برای AI خارجی بسازی).',
      promptNoteEn:
        'NO research articles/news stories are attached (0 stories). Primary-source verification is mandatory before recording.',
    });
  }

  if (officialStoryCount > 0) {
    score += 20;
  } else if (autoMatchedOfficialCount > 0) {
    score += 18;
    gaps.push({
      id: 'no-official-source',
      severity: 'info',
      resolved: true,
      labelFa: `${autoMatchedOfficialCount} منبع رسمی خودکار (مثل NASA/ESA/ژورنال داوری‌شده) از موتور اخبار اضافه شد.`,
      promptNoteEn: `0 directly linked official stories, BUT ${autoMatchedOfficialCount} official auto-matched source(s) are included in Section 6. Verify key claims against primary papers.`,
    });
  } else if (sessionOfficialCount > 0) {
    score += 18;
    gaps.push({
      id: 'no-official-source',
      severity: 'info',
      resolved: true,
      labelFa: `${sessionOfficialCount} منبع رسمی/داوری‌شده (NASA/ESA/ژورنال علمی؛ بدون احتساب پری‌پرینت) در پاسخ AI خارجی گزارش شده (قبل از ضبط لینک را باز و بررسی کن).`,
      promptNoteEn: `${sessionOfficialCount} institutional or peer-reviewed URL(s) (excluding unpublished preprints) were reported by the external AI in Section 6 (AI-reported; verify independently).`,
    });
  } else {
    gaps.push({
      id: 'no-official-source',
      severity: 'critical',
      resolved: false,
      labelFa: 'هیچ منبع علمی رسمی یا داوری‌شده (مثل NASA، ESA، JPL یا ژورنال علمی) ثبت نشده است.',
      promptNoteEn:
        'NO official institutional or peer-reviewed sources (NASA, ESA, JPL, STScI, EHT, CERN, peer-reviewed journals) are attached in the packet.',
    });
  }

  if (stories.length > 0 && articlesWithFullTextCount === stories.length) {
    score += 15;
  } else if (articlesWithFullTextCount > 0) {
    score += 10;
    gaps.push({
      id: 'partial-full-text',
      severity: 'warning',
      resolved: false,
      labelFa: `فقط ${articlesWithFullTextCount} از ${stories.length} خبر متن کامل ذخیره‌شده دارند.`,
      promptNoteEn: `Only ${articlesWithFullTextCount}/${stories.length} stories include full/cached article text; the rest only include headlines/summaries.`,
    });
  } else if (stories.length > 0) {
    gaps.push({
      id: 'no-full-text',
      severity: 'warning',
      resolved: false,
      labelFa: 'متن کامل خبرها ذخیره نشده (فقط عنوان و خلاصه کوتاه ارسال می‌شود).',
      promptNoteEn:
        'Attached stories only contain headlines and short RSS summaries (no full article body cached yet).',
    });
  } else if (autoMatchedFullTextCount > 0) {
    score += Math.min(16, 10 + autoMatchedFullTextCount * 2);
    gaps.push({
      id: 'auto-full-text',
      severity: 'info',
      resolved: true,
      labelFa: `متن کامل ${autoMatchedFullTextCount} مقاله علمی/خبر زنده استخراج و خلاصه شد.`,
      promptNoteEn: `Full article/abstract text was extracted and fact-distilled for ${autoMatchedFullTextCount} matched source(s).`,
    });
  } else if (sessionWebFindings.length > 0 || sessionMechanismsCount > 0) {
    score += 15;
    gaps.push({
      id: 'auto-full-text',
      severity: 'info',
      resolved: true,
      labelFa: `خلاصه علمی و مکانیزم‌های فیزیکی (${sessionMechanismsCount}) از پاسخ واردشده AI خارجی استخراج شد.`,
      promptNoteEn: `Core physical mechanisms (${sessionMechanismsCount}) and curated findings were imported from external AI research in Section 6.`,
    });
  }

  if (videos.length > 0) {
    score += 10;
    if (videosWithTranscriptsCount === videos.length) {
      score += 10;
      gaps.push({
        id: 'no-video-transcripts',
        severity: 'info',
        resolved: true,
        labelFa: `زیرنویس گفتاری همه ${videos.length} ویدئوی مرجع استخراج و در پرامپت درج شد.`,
        promptNoteEn: `Spoken transcripts/subtitles are extracted and attached for all ${videos.length} reference video(s).`,
      });
    } else if (videosWithTranscriptsCount > 0) {
      score += Math.round((videosWithTranscriptsCount / videos.length) * 10);
      gaps.push({
        id: 'no-video-transcripts',
        severity: 'warning',
        resolved: false,
        labelFa: `زیرنویس گفتاری ${videosWithTranscriptsCount} از ${videos.length} ویدئوی مرجع استخراج شد.`,
        promptNoteEn: `Spoken transcripts/subtitles are attached for ${videosWithTranscriptsCount}/${videos.length} reference video(s); do NOT pretend to quote missing video transcripts.`,
      });
    } else {
      gaps.push({
        id: 'no-video-transcripts',
        severity: 'critical',
        resolved: false,
        labelFa: `متن کامل یا زیرنویس ${videos.length} ویدئوی مرجع در بسته موجود نیست.`,
        promptNoteEn: `Full transcripts/subtitles of the ${videos.length} reference YouTube video(s) are NOT attached (only metadata${videosWithDescriptionCount > 0 ? ', descriptions' : ''}${videosWithTimestampsCount > 0 ? ', and manual timestamp notes' : ''}). Do NOT pretend to quote what was said inside those videos.`,
      });
    }

    if (videosWithDateCount < videos.length) {
      gaps.push({
        id: 'missing-video-dates',
        severity: 'warning',
        resolved: false,
        labelFa: `تاریخ انتشار ${videos.length - videosWithDateCount} ویدئو مشخص نیست.`,
        promptNoteEn: `${videos.length - videosWithDateCount}/${videos.length} reference video(s) are missing publish dates.`,
      });
    } else {
      score += 8;
    }

    if (videosWithDescriptionCount < videos.length) {
      gaps.push({
        id: 'missing-video-descriptions',
        severity: 'warning',
        resolved: false,
        labelFa: `توضیحات یوتیوب ${videos.length - videosWithDescriptionCount} ویدئو موجود نیست.`,
        promptNoteEn: `${videos.length - videosWithDescriptionCount}/${videos.length} reference video(s) have empty or minimal descriptions.`,
      });
    } else {
      score += 7;
    }

    if (timestampCount > 0) {
      score += 10;
    } else if (videosWithChaptersCount > 0) {
      score += 8;
      gaps.push({
        id: 'no-timestamps',
        severity: 'info',
        resolved: true,
        labelFa: `فصل‌ها و تایم‌استمپ‌های ${videosWithChaptersCount} ویدئو خودکار استخراج شد.`,
        promptNoteEn: `Video chapter timestamps were extracted automatically from description for ${videosWithChaptersCount} reference video(s).`,
      });
    } else {
      gaps.push({
        id: 'no-timestamps',
        severity: 'warning',
        resolved: false,
        labelFa: 'هیچ تایم‌استمپ یا یادداشت فصلی برای ویدئوها ثبت نشده است.',
        promptNoteEn: 'No manual timestamp notes are attached for reference video chapters.',
      });
    }
  } else if (autoMatchedBenchmarkVideoCount > 0) {
    score += 16;
    if (autoTranscriptCount > 0) {
      score += Math.min(10, 6 + autoTranscriptCount * 2);
    }
    if (autoChapterOrCommentCount > 0) {
      score += Math.min(8, 5 + autoChapterOrCommentCount * 2);
    }
    gaps.push({
      id: 'no-videos',
      severity: 'info',
      resolved: true,
      labelFa:
        autoTranscriptCount > 0
          ? `ویدئوی مستقیمی لینک نشده، اما ${autoMatchedBenchmarkVideoCount} ویدئوی بنچمارک (${autoTranscriptCount} با زیرنویس گفتاری) خودکار اضافه شد.`
          : `ویدئوی مستقیمی لینک نشده، اما ${autoMatchedBenchmarkVideoCount} ویدئوی بنچمارک از موتورهای رادار/پایتون/سرچ/کانال اضافه شد.`,
      promptNoteEn: `0 directly linked reference videos, BUT ${autoMatchedBenchmarkVideoCount} auto-matched benchmark video(s)${autoTranscriptCount > 0 ? ` (${autoTranscriptCount} with spoken transcripts)` : ''} from Radar/Python/Channel/Search are included in Section 6.`,
    });
  } else if (sessionAcceptedVideos.length > 0 || sessionAcceptedChannels.length > 0) {
    score += Math.min(
      24,
      10 + sessionAcceptedVideos.length * 3 + sessionAcceptedChannels.length * 4,
    );
    gaps.push({
      id: 'no-videos',
      severity: 'info',
      resolved: true,
      labelFa: `${sessionAcceptedVideos.length} ویدئوی بنچمارک و ${sessionAcceptedChannels.length} کانال مرجع پس از فیلتر نویز در بسته تحقیق قرار گرفت.`,
      promptNoteEn: `${sessionAcceptedVideos.length} curated YouTube benchmark video(s) and ${sessionAcceptedChannels.length} authority channel(s) are included in Section 6.`,
    });
  } else {
    gaps.push({
      id: 'no-videos',
      severity: 'info',
      resolved: false,
      labelFa: (researchSession?.warnings ?? []).some((w) => w.includes('YouTube Data API'))
        ? 'کلید YouTube Data API تنظیم نشده — بنچمارک ویدئو اجرا نشد.'
        : 'هیچ ویدئوی مرجع یوتیوبی متصل نیست (بنچمارک رقبا ساخته نشد).',
      promptNoteEn: 'No reference YouTube videos are attached for competitor/angle benchmarking.',
    });
  }

  if (quoteCount > 0) {
    score += 10;
  } else if (autoMatchedFullTextCount === 0 && sessionWebFindings.length === 0) {
    gaps.push({
      id: 'no-quotes',
      severity: 'warning',
      resolved: false,
      labelFa: 'هیچ نقل‌قول مستقیم تأییدشده یا استناد مشخصی ذخیره نشده است.',
      promptNoteEn: 'No saved direct quotes or verified paper excerpts are attached.',
    });
  } else {
    score += 6;
  }

  if (researchSession) {
    if (sessionExternalSources.length > 0) {
      score += 8;
      gaps.push({
        id: 'external-web-sources',
        severity: 'info',
        resolved: true,
        labelFa: `${sessionExternalSources.length} منبع وب گزارش‌شده توسط AI خارجی در جلسه تحقیق ذخیره شده (اپ مستقلاً آن را تأیید نکرده است).`,
        promptNoteEn: `${sessionExternalSources.length} external web source(s) reported by external AI (ai_reported_unverified).`,
      });
    }
    if (researchSession.audit.episodeBrief?.unfairAdvantageAngle) {
      score += 8;
    }
  }

  const activeEnginesCount = offlineIntel?.brainSynthesis?.activeEngines.length ?? 0;
  if (stories.length === 0 && videos.length === 0 && activeEnginesCount >= 2) {
    score += Math.min(12, 8 + activeEnginesCount);
  }

  // Reward strong combined source diversity (URLs + multiple outlets/channels)
  const verifiedUrlsPreviewCount =
    stories.length +
    videos.length +
    autoMatchedSpaceCount +
    autoMatchedBenchmarkVideoCount +
    sessionSourceTotal +
    sessionAcceptedVideos.length;
  if (
    verifiedUrlsPreviewCount >= 8 &&
    autoMatchedOfficialCount + officialStoryCount + sessionOfficialCount >= 2
  ) {
    score += 6;
  }

  if (needsCheckCount > 0) {
    gaps.push({
      id: 'needs-check-tags',
      severity: 'warning',
      resolved: false,
      labelFa: `${needsCheckCount} مورد با برچسب «Needs Check» نیازمند راستی‌آزمایی فوری است.`,
      promptNoteEn: `${needsCheckCount} item(s) are explicitly flagged "Needs Check" by the creator — verify them carefully.`,
    });
  }

  gaps.push({
    id: 'stats-snapshot-date',
    severity: 'info',
    resolved: true,
    labelFa: `تاریخ ثبت آمار و تهیه این بسته: ${capturedAtIso} (در پرامپت درج شد).`,
    promptNoteEn: `Stats snapshot date is explicitly stamped as ${capturedAtIso}. Note that live YouTube counts change over time.`,
  });

  const readinessScore = Math.max(0, Math.min(100, Math.round(score)));
  const readinessLevel: ProjectDataAudit['readinessLevel'] =
    readinessScore >= 65 ? 'strong' : readinessScore >= 35 ? 'moderate' : 'weak';
  const readinessLabelFa =
    readinessLevel === 'strong'
      ? 'آماده تولید — داده‌های تحقیق کافی است (فکت‌چک نهایی قبل از ضبط)'
      : readinessLevel === 'moderate'
        ? 'آمادگی متوسط — برای بالاتر رفتن، منبع یا «تحقیق خودکار» اضافه کن'
        : 'داده ناقص — روی «تحقیق خودکار» بزن تا منبع و ویدئو پیدا شود';

  const verifiedUrls = new Set<string>();
  const uniqueStorySources = new Set<string>();
  const uniqueVideoChannels = new Set<string>();
  for (const story of stories) {
    if (story.url?.trim()) verifiedUrls.add(story.url.trim());
    if (story.source?.trim()) uniqueStorySources.add(story.source.trim());
  }
  for (const video of videos) {
    if (video.id?.trim()) verifiedUrls.add(`https://www.youtube.com/watch?v=${video.id.trim()}`);
    if (video.channel?.trim()) uniqueVideoChannels.add(video.channel.trim());
  }
  if (offlineIntel && includeOfflineNewsIntel) {
    for (const m of offlineIntel.matchedSpaceStories) {
      if (m.story.url?.trim()) verifiedUrls.add(m.story.url.trim());
      if (m.story.source?.trim()) uniqueStorySources.add(m.story.source.trim());
    }
    for (const u of offlineIntel.youtubePolicyUpdates) {
      if (u.url?.trim()) verifiedUrls.add(u.url.trim());
    }
  }
  if (offlineIntel && includeRadarIntel) {
    for (const c of offlineIntel.radarIntel?.topCandidates ?? []) {
      if (c.url) verifiedUrls.add(c.url);
      if (c.channel) uniqueVideoChannels.add(c.channel);
    }
    for (const r of offlineIntel.pythonScoutIntel?.topRows ?? []) {
      if (r.url) verifiedUrls.add(r.url);
      if (r.channel) uniqueVideoChannels.add(r.channel);
    }
  }
  if (offlineIntel && includeChannelIntel && offlineIntel.channelIntel) {
    for (const o of offlineIntel.channelIntel.topOutliers) {
      if (o.url) verifiedUrls.add(o.url);
    }
    if (offlineIntel.channelIntel.channelTitle) {
      uniqueVideoChannels.add(offlineIntel.channelIntel.channelTitle);
    }
  }
  if (offlineIntel && includeRadarIntel && offlineIntel.searchIntel) {
    for (const sv of offlineIntel.searchIntel.topVideos) {
      if (sv.url) verifiedUrls.add(sv.url);
      if (sv.channel) uniqueVideoChannels.add(sv.channel);
    }
  }
  if (researchSession) {
    for (const w of sessionWebFindings) {
      if (w.url) verifiedUrls.add(w.url);
      if (w.sourceName) uniqueStorySources.add(w.sourceName);
    }
    for (const v of sessionAcceptedVideos) {
      if (v.url) verifiedUrls.add(v.url);
      if (v.channel) uniqueVideoChannels.add(v.channel);
    }
    for (const c of sessionAcceptedChannels) {
      if (c.title) uniqueVideoChannels.add(c.title);
    }
    for (const es of sessionExternalSources) {
      if (es.url) verifiedUrls.add(es.url);
      if (es.publisher) uniqueStorySources.add(es.publisher);
    }
  }

  return {
    readinessScore,
    readinessLevel,
    readinessLabelFa,
    officialStoryCount,
    articlesWithFullTextCount,
    videosWithDateCount,
    videosWithDescriptionCount,
    videosWithCaptionsFlagCount,
    videosWithTranscriptsCount,
    videosWithChaptersCount,
    needsCheckCount,
    verifiedUrlCount: verifiedUrls.size,
    uniqueStorySourceCount: uniqueStorySources.size,
    uniqueVideoChannelCount: uniqueVideoChannels.size,
    capturedAtIso,
    gaps,
  };
}

interface ResearchFilterSets {
  acceptedVideoIds: Set<string>;
  acceptedChannelIds: Set<string>;
  rejectedVideoIds: Set<string>;
  rejectedChannelIds: Set<string>;
  rejectedUrls: Set<string>;
}

function extractYouTubeVideoIdToken(raw?: string | null): string | null {
  const s = (raw ?? '').trim();
  if (!s) return null;
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  const watchMatch = s.match(/[?&]v=([A-Za-z0-9_-]{11})/);
  if (watchMatch?.[1]) return watchMatch[1];
  const shortMatch = s.match(/(?:youtu\.be\/|\/shorts\/|\/embed\/)([A-Za-z0-9_-]{11})/);
  if (shortMatch?.[1]) return shortMatch[1];
  return null;
}

function buildResearchFilterSets(session: ExternalResearchSession | null): ResearchFilterSets {
  const acceptedVideoIds = new Set<string>();
  const acceptedChannelIds = new Set<string>();
  const acceptedUrls = new Set<string>();
  const rejectedVideoIds = new Set<string>();
  const rejectedChannelIds = new Set<string>();
  const rejectedUrls = new Set<string>();

  if (!session) {
    return {
      acceptedVideoIds,
      acceptedChannelIds,
      rejectedVideoIds,
      rejectedChannelIds,
      rejectedUrls,
    };
  }

  for (const v of session.audit.acceptedVideos) {
    const vid = v.videoId?.trim() || extractYouTubeVideoIdToken(v.url);
    if (vid) acceptedVideoIds.add(vid);
    if (v.url?.trim()) acceptedUrls.add(v.url.trim().toLowerCase().replace(/\/+$/, ''));
  }
  for (const c of session.audit.acceptedChannels) {
    if (c.channelId?.trim()) acceptedChannelIds.add(c.channelId.trim());
  }

  for (const r of session.audit.rejectedItems) {
    const candidates = [r.idOrHandle, r.recordId].filter(
      (item): item is string => typeof item === 'string' && item.trim().length > 0,
    );
    const urlMatches = `${r.idOrHandle ?? ''} ${r.recordId ?? ''} ${r.label ?? ''}`.match(
      /https?:\/\/[^\s<>"')]+/gi,
    );
    for (const rawUrl of urlMatches ?? []) {
      const clean = rawUrl
        .replace(/[.,;!?]+$/, '')
        .trim()
        .toLowerCase()
        .replace(/\/+$/, '');
      if (clean && !acceptedUrls.has(clean)) rejectedUrls.add(clean);
    }

    if (r.tab === 'channelAnalyzer') {
      for (const c of candidates) {
        const clean = c.trim();
        if (clean && !acceptedChannelIds.has(clean)) rejectedChannelIds.add(clean);
      }
      continue;
    }

    for (const c of candidates) {
      const vid = extractYouTubeVideoIdToken(c);
      if (vid && !acceptedVideoIds.has(vid)) {
        rejectedVideoIds.add(vid);
        rejectedUrls.add(`https://www.youtube.com/watch?v=${vid}`.toLowerCase());
      } else if (/^UC[A-Za-z0-9_-]{22}$/.test(c.trim()) && !acceptedChannelIds.has(c.trim())) {
        rejectedChannelIds.add(c.trim());
      }
    }
  }

  // Accepted records always take precedence over rejected entries.
  for (const vid of acceptedVideoIds) rejectedVideoIds.delete(vid);
  for (const ch of acceptedChannelIds) rejectedChannelIds.delete(ch);

  return {
    acceptedVideoIds,
    acceptedChannelIds,
    rejectedVideoIds,
    rejectedChannelIds,
    rejectedUrls,
  };
}

function normalizeDiagnosticForEnglishPrompt(raw?: string | null): string {
  const s = (raw ?? '').trim();
  if (!s) return '';
  if (!/[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/.test(s)) return s;
  return toEnglishPromptDiagnostic(s);
}

function formatEnrichedDataPacket(params: {
  project: ResearchProject;
  stories: Story[];
  videos: Video[];
  annotations: Record<string, ItemAnnotation>;
  timestampNotes: Record<string, TimestampNote[]>;
  cachedArticles?: Record<string, CachedArticleSnippet | undefined>;
  videoTranscripts?: Record<string, VideoTranscriptBundle | undefined>;
  liveResearchSummary?: LiveResearchSummary | null;
  researchSession?: ExternalResearchSession | null;
  matchedGlossary: GlossaryEntry[];
  offlineIntel?: OfflineProjectIntel | null;
  includeOfflineNewsIntel: boolean;
  includeRadarIntel: boolean;
  includeChannelIntel: boolean;
  isManualMode?: boolean;
  workflow?: PromptWorkflow;
  capturedAtMs: number;
  capturedAtIso: string;
  compactBudgetLevel?: 0 | 1 | 2;
}): string {
  const {
    project,
    stories,
    videos,
    annotations,
    timestampNotes,
    cachedArticles,
    videoTranscripts,
    liveResearchSummary,
    researchSession = null,
    matchedGlossary,
    offlineIntel,
    includeOfflineNewsIntel,
    includeRadarIntel,
    includeChannelIntel,
    isManualMode = false,
    workflow = 'single',
    capturedAtMs,
    capturedAtIso,
    compactBudgetLevel = 0,
  } = params;
  const maxStoryBodyCharsBudget =
    compactBudgetLevel >= 2 ? 280 : compactBudgetLevel === 1 ? 650 : MAX_STORY_BODY_CHARS;
  const maxVideoDescCharsBudget =
    compactBudgetLevel >= 2 ? 140 : compactBudgetLevel === 1 ? 450 : MAX_VIDEO_DESCRIPTION_CHARS;
  const maxTranscriptCharsBudget =
    compactBudgetLevel >= 2 ? 200 : compactBudgetLevel === 1 ? 450 : 900;
  const maxAllowlistCount = compactBudgetLevel >= 2 ? 10 : compactBudgetLevel === 1 ? 24 : 60;
  const maxRejectedCount =
    compactBudgetLevel >= 2 ? 6 : compactBudgetLevel === 1 ? 15 : Number.POSITIVE_INFINITY;
  const maxStageASignals = compactBudgetLevel >= 2 ? 4 : 8;
  const maxExternalSourcesCount =
    compactBudgetLevel >= 2 ? 10 : compactBudgetLevel === 1 ? 24 : Number.POSITIVE_INFINITY;
  const maxOfflineMatchedStories =
    compactBudgetLevel >= 2 ? 3 : compactBudgetLevel === 1 ? 5 : Number.POSITIVE_INFINITY;
  const maxOfflineCandidates =
    compactBudgetLevel >= 2 ? 4 : compactBudgetLevel === 1 ? 8 : Number.POSITIVE_INFINITY;
  const maxAttachedStoriesCount =
    compactBudgetLevel >= 2 ? 2 : compactBudgetLevel === 1 ? 5 : Number.POSITIVE_INFINITY;
  const maxAttachedVideosCount =
    compactBudgetLevel >= 2 ? 2 : compactBudgetLevel === 1 ? 8 : Number.POSITIVE_INFINITY;
  const maxStorySummaryCharsBudget =
    compactBudgetLevel >= 2 ? 140 : compactBudgetLevel === 1 ? 340 : Number.POSITIVE_INFINITY;
  const maxGlossaryEntries = compactBudgetLevel >= 2 ? 6 : compactBudgetLevel === 1 ? 12 : 25;

  const uniqueOutlets = [...new Set(stories.map((s) => s.source.trim()).filter(Boolean))];
  const uniqueChannels = [...new Set(videos.map((v) => v.channel.trim()).filter(Boolean))];
  const officialOutlets = [
    ...new Set(
      stories
        .filter((s) => s.official)
        .map((s) => s.source.trim())
        .filter(Boolean),
    ),
  ];
  const allowlistedUrls: string[] = [];
  const seenUrls = new Set<string>();
  const pushAllowUrl = (url: string | undefined | null, label: string) => {
    const clean = typeof url === 'string' ? url.trim() : '';
    if (!clean || seenUrls.has(clean)) return;
    seenUrls.add(clean);
    allowlistedUrls.push(`${clean} — ${label}`);
  };

  for (const story of stories) {
    pushAllowUrl(story.url, `${story.source} (${story.official ? 'Official' : 'News'})`);
  }
  for (const video of videos) {
    if (!video.id.trim()) continue;
    pushAllowUrl(
      `https://www.youtube.com/watch?v=${video.id.trim()}`,
      `YouTube ref: ${video.channel}`,
    );
  }
  const researchFilters = buildResearchFilterSets(isManualMode ? null : researchSession);
  const isRejectedUrl = (url: string): boolean => {
    const norm = url.trim().toLowerCase().replace(/\/+$/, '');
    if (researchFilters.rejectedUrls.has(norm)) return true;
    const vid = extractYouTubeVideoIdToken(url);
    return Boolean(vid && researchFilters.rejectedVideoIds.has(vid));
  };

  if (researchSession && !isManualMode) {
    if (researchSession.researchSnapshot) {
      for (const u of collectSnapshotUrls(researchSession.researchSnapshot, {
        excludeVideoIds: researchFilters.rejectedVideoIds,
        excludeChannelIds: researchFilters.rejectedChannelIds,
        excludeUrls: researchFilters.rejectedUrls,
        acceptedVideoIds: researchFilters.acceptedVideoIds,
        acceptedChannelIds: researchFilters.acceptedChannelIds,
      })) {
        if (!isRejectedUrl(u)) pushAllowUrl(u, 'Four-Engine Research Snapshot');
      }
    }
    for (const wf of researchSession.audit.webFindings) {
      if (wf.url && isRejectedUrl(wf.url)) continue;
      pushAllowUrl(
        wf.url,
        `AI-reported Web Finding (unverified by app): ${wf.sourceName || wf.title || 'Source'}`,
      );
    }
    for (const vid of researchSession.audit.acceptedVideos) {
      if (vid.url) {
        pushAllowUrl(vid.url, `Curated YouTube (${vid.tab}): ${vid.channel || 'YouTube'}`);
      }
    }
    for (const src of researchSession.externalSources) {
      if (src.url && isRejectedUrl(src.url)) continue;
      pushAllowUrl(src.url, `AI-reported External Source (unverified by app): ${src.title}`);
    }
  }
  if (offlineIntel && includeOfflineNewsIntel) {
    for (const m of offlineIntel.matchedSpaceStories) {
      pushAllowUrl(
        m.story.url,
        `Offline Space match: ${m.story.source} (${m.story.official ? 'Official' : 'News'})`,
      );
    }
    for (const u of offlineIntel.youtubePolicyUpdates) {
      pushAllowUrl(u.url, `Offline YT news: ${u.source}`);
    }
  }
  if (offlineIntel && includeRadarIntel) {
    for (const c of offlineIntel.radarIntel?.topCandidates ?? []) {
      pushAllowUrl(c.url, `Radar benchmark: ${c.channel}`);
    }
    for (const r of offlineIntel.pythonScoutIntel?.topRows ?? []) {
      pushAllowUrl(r.url, `Python Scout: ${r.channel || 'YouTube'}`);
    }
  }
  if (offlineIntel && includeChannelIntel && offlineIntel.channelIntel) {
    for (const o of offlineIntel.channelIntel.topOutliers) {
      pushAllowUrl(o.url, `Channel Analyzer: ${offlineIntel.channelIntel.channelTitle}`);
    }
  }
  if (offlineIntel && includeRadarIntel && offlineIntel.searchIntel) {
    for (const sv of offlineIntel.searchIntel.topVideos) {
      pushAllowUrl(sv.url, `YouTube Search: ${sv.channel}`);
    }
  }

  const extractUrlsFromText = (text: string, defaultLabel: string) => {
    if (!text?.trim()) return;
    const urlMatches = text.match(/https?:\/\/[^\s<>"')]+/gi) ?? [];
    for (const rawUrl of urlMatches) {
      const cleanUrl = rawUrl.replace(/[.,;!?]+$/, '').trim();
      if (!cleanUrl) continue;
      const isYt = /(?:youtube\.com|youtu\.be)/i.test(cleanUrl);
      pushAllowUrl(cleanUrl, isYt ? 'Creator reference video in brief' : defaultLabel);
    }
  };

  extractUrlsFromText(project.name, 'Creator topic reference link');
  extractUrlsFromText(project.description ?? '', 'Creator brief reference link');

  const isManualPacket = isManualMode;
  const lines: string[] = isManualPacket
    ? [
        `### Creator Topic: ${project.name}`,
        `- **Mode:** Manual Topic-Only (ZERO internal app research engines attached).`,
        `- **Snapshot Date:** ${capturedAtIso}`,
        ...(stories.length > 0 || videos.length > 0 || allowlistedUrls.length > 0
          ? [
              `- **Manually Included / Allowlisted Reference Links:** ${allowlistedUrls.length} verified URL(s)${stories.length > 0 ? ` (${stories.length} article(s))` : ''}${videos.length > 0 ? ` (${videos.length} video(s))` : ''}.`,
            ]
          : []),
      ]
    : [
        `### Project: ${project.name}`,
        `- **Packet Snapshot Date:** ${capturedAtIso} (video stats recorded at/before this snapshot; always verify whether newer papers or measurements exist).`,
        `- **Linked Project Contents:** ${stories.length} linked news/research article(s), ${videos.length} linked reference YouTube video(s).`,
        ...(researchSession
          ? [
              researchSession.researchSnapshot
                ? `- **4-Engine Research Session (workflow: \`${researchSession.workflowState}\`):** YouTube=${researchSession.researchSnapshot.youtubeSearch.status} (${researchSession.researchSnapshot.youtubeSearch.includedCount}) · Radar=${researchSession.researchSnapshot.opportunityRadar.status} (${researchSession.researchSnapshot.opportunityRadar.includedCount}) · Python=${researchSession.researchSnapshot.pythonScout.status} (${researchSession.researchSnapshot.pythonScout.includedCount}) · Channels=${researchSession.researchSnapshot.channelAnalyzer.status} (${researchSession.researchSnapshot.channelAnalyzer.includedCount}) · External Sources (AI-reported): ${researchSession.externalSources.length} · Curated Findings: ${researchSession.audit.webFindings.length} · Rejected: ${researchSession.audit.rejectedItems.length}.`
                : `- **Curated Research Session (workflow: \`${researchSession.workflowState}\`):** ${researchSession.audit.webFindings.length} web finding(s) · ${researchSession.externalSources.length} external source(s) (AI-reported, not independently verified by app) · ${researchSession.audit.acceptedVideos.length} YouTube benchmark(s) · ${researchSession.audit.acceptedChannels.length} authority channel(s) · ${researchSession.audit.rejectedItems.length} rejected item(s).`,
            ]
          : []),
        `- **Source Diversity:** ${uniqueOutlets.length} linked outlet(s) (${officialOutlets.length} official agency source(s)), ${uniqueChannels.length} linked channel(s), ${allowlistedUrls.length} packet URL(s).`,
      ];
  if (project.description?.trim()) {
    lines.push(
      isManualPacket
        ? `- **Creator Brief / Angle / Notes / Pasted Material:** ${project.description.trim()}`
        : `- **Creator Project Brief:** ${project.description.trim()}`,
    );
  }
  if (liveResearchSummary) {
    lines.push(
      `- **Live In-App Research Sweep:** Topic query "${liveResearchSummary.topicQuery}" · ${liveResearchSummary.liveNewsCount} live science feed hit(s) · ${liveResearchSummary.fullArticlesCount} full article(s) downloaded · ${liveResearchSummary.transcriptCount} video transcript(s) · ${liveResearchSummary.chapterVideoCount} chapter map(s) · ${liveResearchSummary.commentVideoCount} audience comment thread(s).`,
    );
  }
  if (!isManualPacket && compactBudgetLevel < 2) {
    lines.push(
      '',
      '### In-App Data Packet Glossary & Reliability Limits (Read Before Citing)',
      '- **`Channel Analyzer`:** Audits an established benchmark YouTube channel (median views, upload cadence, `outlier ratio` = video views ÷ channel baseline, winning title words). Limits: small samples skew medians; verify whether the channel actually fits our Space Science Entertainment identity.',
      '- **`Opportunity Radar`:** Scans topic-level breakout/outlier videos (`views/sub` ratio, `views/day` velocity, `x median` multiple, sample confidence). Limits: snapshot metrics age rapidly and may still contain homonyms — audit relevance yourself.',
      '- **`Python Scout`:** Android local multi-metric YouTube breakout scraper leaderboard (`momentum`, `views/peer`, top viewer comment signal). Limits: scraped snapshot only — verify facts/comments independently.',
      '- **`YouTube Search`:** Raw query snapshot measuring current supply, framing, and competition. Limits: reflects query wording at snapshot time only.',
      '- **Independent Verification Rule:** Treat every number, title, and snippet below as a **starting clue**, NEVER as unquestionable truth. Cross-check claims, dates, and scientific details against primary sources independently.',
    );
  }
  const hasEnabledNewsForBrain =
    stories.length > 0 ||
    (includeOfflineNewsIntel &&
      Boolean(
        offlineIntel &&
        (offlineIntel.matchedSpaceStories.length > 0 ||
          offlineIntel.contentGaps.length > 0 ||
          offlineIntel.youtubePolicyUpdates.length > 0),
      ));
  const hasEnabledRadarOrSearchForBrain =
    includeRadarIntel &&
    Boolean(
      offlineIntel &&
      (offlineIntel.radarIntel || offlineIntel.pythonScoutIntel || offlineIntel.searchIntel),
    );
  const hasEnabledChannelForBrain =
    includeChannelIntel && Boolean(offlineIntel && offlineIntel.channelIntel);
  const hasEnabledDirectVideoForBrain = videos.length > 0;

  if (
    offlineIntel?.brainSynthesis &&
    (hasEnabledNewsForBrain ||
      hasEnabledRadarOrSearchForBrain ||
      hasEnabledChannelForBrain ||
      hasEnabledDirectVideoForBrain)
  ) {
    const syn = offlineIntel.brainSynthesis;
    const filteredEngines = syn.activeEngines.filter((engine) => {
      if (
        engine === 'Space & Science News' ||
        engine === 'YouTube Creator Desk' ||
        engine === 'Content Gap Detector'
      ) {
        return includeOfflineNewsIntel || stories.length > 0;
      }
      if (
        engine === 'Opportunity Radar' ||
        engine === 'Python Scout' ||
        engine === 'YouTube Search'
      ) {
        return includeRadarIntel;
      }
      if (engine === 'Channel Analyzer') {
        return includeChannelIntel;
      }
      return true;
    });
    const filteredSignals = syn.convergenceSignals.filter((sig) => {
      if (sig.startsWith('[OFFICIAL NEWS') && !includeOfflineNewsIntel && stories.length === 0) {
        return false;
      }
      if (
        (sig.startsWith('[DOUBLE BREAKOUT') || sig.startsWith('[TOPIC DEMAND')) &&
        !includeRadarIntel
      ) {
        return false;
      }
      if (sig.startsWith('[TITLE DNA MATCH]') && (!includeChannelIntel || !includeRadarIntel)) {
        return false;
      }
      return true;
    });
    const showFormatVerdict = hasEnabledRadarOrSearchForBrain || hasEnabledChannelForBrain;
    const showHookWords =
      syn.provenHookWords.length > 0 &&
      (hasEnabledRadarOrSearchForBrain || hasEnabledChannelForBrain);

    lines.push('', '### App Brain Cross-Engine Synthesis (Read First — Multi-Engine Verdict)');
    if (filteredEngines.length > 0) {
      lines.push(`- **Connected App Engines Feeding This Brief:** ${filteredEngines.join(' + ')}`);
    }
    if (showFormatVerdict) {
      lines.push(
        `- **Format Strategy Verdict (${syn.formatVerdict.toUpperCase()}):** ${syn.formatRationale}`,
      );
    }
    if (showHookWords) {
      lines.push(
        `- **Proven Breakout Hook Words (Radar + Channel DNA):** ${syn.provenHookWords.join(', ')}`,
      );
    }
    if (syn.titleDna && (hasEnabledRadarOrSearchForBrain || hasEnabledChannelForBrain)) {
      const td = syn.titleDna;
      const trigStr = td.winningTriggers.map((t) => `${t.label} (${t.count})`).join(', ');
      lines.push(
        `- **Measured Title DNA (${td.sampleCount} benchmark titles):** Target band **${td.lengthBand}** (avg ${td.avgChars} chars)` +
          (trigStr ? ` · Active triggers: ${trigStr}` : '') +
          (td.saturatedWords.length > 0
            ? ` · **Overused words to differentiate from:** ${td.saturatedWords.join(', ')}`
            : ''),
      );
    }
    if (filteredSignals.length > 0) {
      lines.push('- **Cross-Engine Convergence Signals:**');
      for (const sig of filteredSignals) lines.push(`  - ${sig}`);
    }
    if (
      syn.competitorHooks.length > 0 &&
      (hasEnabledDirectVideoForBrain || hasEnabledRadarOrSearchForBrain)
    ) {
      lines.push('- **Competitor 0–20s Spoken Hooks to Outperform (NEVER Copy):**');
      for (const ch of syn.competitorHooks) {
        lines.push(
          `  - "${ch.videoTitle}" (${ch.channel}${ch.chapterCount > 0 ? ` · ${ch.chapterCount} chapters` : ''}): "${ch.openingHook}"`,
        );
      }
    }
    if (hasEnabledDirectVideoForBrain || hasEnabledRadarOrSearchForBrain) {
      const cb = syn.commentBuckets;
      const hasBuckets =
        cb && (cb.questions.length > 0 || cb.skepticism.length > 0 || cb.highlights.length > 0);
      if (hasBuckets) {
        lines.push('- **3-Bucket Audience Comment Mining (Answer Directly in Script):**');
        if (cb.skepticism.length > 0) {
          lines.push(
            `  - *Skepticism / Corrections:* ${cb.skepticism.map((c) => `"${c}"`).join(' | ')}`,
          );
        }
        if (cb.questions.length > 0) {
          lines.push(
            `  - *Unanswered Viewer Questions:* ${cb.questions.map((c) => `"${c}"`).join(' | ')}`,
          );
        }
        if (cb.highlights.length > 0) {
          lines.push(
            `  - *High-Signal Reactions:* ${cb.highlights
              .slice(0, 2)
              .map((c) => `"${c}"`)
              .join(' | ')}`,
          );
        }
      } else if (syn.audienceQuestions.length > 0) {
        lines.push('- **Real Viewer Questions & Objections from Comments (Address Directly):**');
        for (const q of syn.audienceQuestions) lines.push(`  - "${q}"`);
      }
    }
    if (syn.creatorTagSignals.length > 0) {
      lines.push('- **Creator Editorial Tags & Priority Notes:**');
      for (const ts of syn.creatorTagSignals) {
        lines.push(
          `  - **[${ts.tag.toUpperCase()}]** ${ts.title}${ts.note ? ` — "${ts.note}"` : ''}`,
        );
      }
    }
    if (syn.recommendedUploadWindow && hasEnabledChannelForBrain) {
      lines.push(`- **Channel Analyzer Best Upload Window:** ${syn.recommendedUploadWindow}`);
    }
  }
  if (allowlistedUrls.length > 0 && !(researchSession?.researchSnapshot && !isManualMode)) {
    lines.push('', '### Verified URL Allowlist (ONLY Links Provided in This Packet)');
    for (const entry of allowlistedUrls.slice(0, maxAllowlistCount)) {
      lines.push(`- ${entry}`);
    }
    if (allowlistedUrls.length > maxAllowlistCount) {
      lines.push(
        `- _(+${allowlistedUrls.length - maxAllowlistCount} additional URLs omitted for budget compaction)_`,
      );
    }
  }

  if (researchSession && !isManualMode) {
    if (researchSession.researchSnapshot) {
      const snap = researchSession.researchSnapshot;
      const plan = researchSession.plan;

      lines.push(
        '',
        '### External-AI Research Plan Summary & Workflow Status',
        `- **Workflow State:** \`${researchSession.workflowState}\` | **Plan Source:** \`${plan.executionSource ?? 'unspecified'}\` | **Rounds Completed:** ${researchSession.roundsCompleted} | **Sufficiency:** \`${researchSession.sufficiencyStatus}\`${researchSession.sufficiencyReason && !/[\u0600-\u06FF]/.test(researchSession.sufficiencyReason) ? ` (${researchSession.sufficiencyReason})` : ''}`,
        ...(researchSession.completenessOverride?.enabled
          ? [
              `- **User Completeness Override ACTIVE:** Overridden at ${researchSession.completenessOverride.overriddenAt}${!/[\u0600-\u06FF]/.test(researchSession.completenessOverride.reason) ? ` — Reason: "${researchSession.completenessOverride.reason}"` : ''}${researchSession.completenessOverride.overriddenGaps.filter((g) => !/[\u0600-\u06FF]/.test(g)).length > 0 ? ` | Unresolved gaps: ${researchSession.completenessOverride.overriddenGaps.filter((g) => !/[\u0600-\u06FF]/.test(g)).join('; ')}` : ''}. Flag any unresolved evidence explicitly as \`[NEEDS VERIFICATION]\`.`,
            ]
          : []),
        ...(plan.liveYouTubeSearchAvailable !== undefined ||
        plan.liveWebSearchAvailable !== undefined
          ? [
              `- **Stage A Live Search Capability:** YouTube=${String(plan.liveYouTubeSearchAvailable ?? 'unspecified')} | Web=${String(plan.liveWebSearchAvailable ?? 'unspecified')}`,
            ]
          : []),
        ...(plan.topicInterpretation
          ? [`- **Topic Interpretation:** ${plan.topicInterpretation}`]
          : []),
        ...(plan.disambiguationNotes
          ? [`- **Disambiguation Notes:** ${plan.disambiguationNotes}`]
          : []),
        ...(plan.opportunityHypothesis
          ? [`- **Opportunity Hypothesis:** ${plan.opportunityHypothesis}`]
          : []),
        ...(researchSession.channelExtractionNote &&
        !/[\u0600-\u06FF]/.test(researchSession.channelExtractionNote)
          ? [`- **Channel Extraction Note:** ${researchSession.channelExtractionNote}`]
          : []),
      );

      if (plan.youtubeDiscoveryEvidence && plan.youtubeDiscoveryEvidence.length > 0) {
        lines.push('- **Stage A External YouTube Discovery Signals (ai_reported_unverified):**');
        for (const ev of plan.youtubeDiscoveryEvidence.slice(0, maxStageASignals)) {
          lines.push(
            `  * "${ev.title}"${ev.channel ? ` (${ev.channel})` : ''}${ev.url ? ` — ${ev.url}` : ''} | ${ev.notes} [ai_reported_unverified]`,
          );
        }
      }
      if (plan.trendSignals && plan.trendSignals.length > 0) {
        lines.push('- **Stage A Trend Signals (ai_reported_unverified):**');
        for (const sig of plan.trendSignals.slice(0, maxStageASignals)) {
          lines.push(`  * ${sig} [ai_reported_unverified]`);
        }
      }
      if (plan.channelCandidates && plan.channelCandidates.length > 0) {
        lines.push('- **Stage A Channel Candidates (ai_reported_unverified):**');
        for (const ch of plan.channelCandidates.slice(0, maxStageASignals)) {
          lines.push(
            `  * ${ch.target}${ch.title ? ` ("${ch.title}")` : ''}${ch.confidence ? ` [confidence=${ch.confidence}]` : ''} — ${ch.rationale} [ai_reported_unverified]`,
          );
        }
      }
      if (plan.webDiscoverySignals && plan.webDiscoverySignals.length > 0) {
        lines.push('- **Stage A External Web Discovery Signals (ai_reported_unverified):**');
        for (const ws of plan.webDiscoverySignals.slice(0, maxStageASignals)) {
          lines.push(
            `  * **${ws.title}**${ws.publisher ? ` (${ws.publisher}${ws.publishedAt ? `, ${ws.publishedAt}` : ''})` : ws.publishedAt ? ` (${ws.publishedAt})` : ''}: ${ws.summary}${ws.caveats ? ` (Caveat: ${ws.caveats})` : ''}${ws.url ? ` | ${ws.url}` : ''} [ai_reported_unverified]`,
          );
        }
      }

      // Compact Data Manifest documenting origin, counts, retrieval time, omissions, and provenance
      const omittedTotal =
        (snap.youtubeSearch.omittedCount ?? 0) +
        (snap.opportunityRadar.omittedCount ?? 0) +
        (snap.pythonScout.omittedCount ?? 0) +
        (snap.channelAnalyzer.omittedCount ?? 0);
      lines.push(
        '',
        '### Data Manifest (Origin, Counts, Retrieval Time, Omissions & Provenance)',
        `- \`youtubeSearch\`: included=${snap.youtubeSearch.records.length}, omitted=${snap.youtubeSearch.omittedCount ?? 0}, status=${snap.youtubeSearch.status}, retrievedAt=${snap.collectedAt}, provenance=\`local_verified\``,
        `- \`opportunityRadar\`: included=${snap.opportunityRadar.records.length}, omitted=${snap.opportunityRadar.omittedCount ?? 0}, status=${snap.opportunityRadar.status}, retrievedAt=${snap.collectedAt}, provenance=\`local_verified\``,
        `- \`pythonScout\`: included=${snap.pythonScout.records.length}, omitted=${snap.pythonScout.omittedCount ?? 0}, status=${snap.pythonScout.status}, retrievedAt=${snap.collectedAt}, provenance=\`local_verified\``,
        `- \`channelAnalyzer\`: included=${snap.channelAnalyzer.channels.length}, omitted=${snap.channelAnalyzer.omittedCount ?? 0}, status=${snap.channelAnalyzer.status}, retrievedAt=${snap.collectedAt}, provenance=\`local_verified\``,
        ...(snap.videoIntelligence && snap.videoIntelligence.records.length > 0
          ? [
              `- \`videoIntelligence\` (optional enrichment): included=${snap.videoIntelligence.records.length}, retrievedAt=${snap.collectedAt}, provenance=\`local_verified\``,
            ]
          : []),
        `- \`stageA_externalDiscovery\`: youtubeSignals=${plan.youtubeDiscoveryEvidence?.length ?? 0}, trendSignals=${plan.trendSignals?.length ?? 0}, channelCandidates=${plan.channelCandidates?.length ?? 0}, webSignals=${plan.webDiscoverySignals?.length ?? 0}, provenance=\`ai_reported_unverified\``,
        `- \`stageB_externalSources\`: count=${researchSession.externalSources.length}, webFindings=${researchSession.audit.webFindings.length}, provenance=\`ai_reported_unverified\``,
        `- \`snapshotOmissionsTotal\`: ${omittedTotal}`,
      );

      if (workflow === 'phase1') {
        const ytTop = snap.youtubeSearch.records
          .filter((r) => !researchFilters.rejectedVideoIds.has(r.videoId))
          .slice(0, 5);
        const radarTop = snap.opportunityRadar.records
          .filter((r) => !researchFilters.rejectedVideoIds.has(r.videoId))
          .slice(0, 5);
        const pyTop = snap.pythonScout.records
          .filter((row) => {
            const vid =
              readPythonScalar(row['Video ID']) ||
              readPythonScalar(row['videoId']) ||
              readPythonScalar(row['video_id']) ||
              extractYouTubeVideoIdToken(
                readPythonScalar(row['URL']) || readPythonScalar(row['url']),
              );
            return !vid || !researchFilters.rejectedVideoIds.has(vid);
          })
          .slice(0, 5);
        const chTop = snap.channelAnalyzer.channels
          .filter((ch) => !researchFilters.rejectedChannelIds.has(ch.channelId))
          .slice(0, 5);
        lines.push(
          '',
          '### Compact Packaging Signal Snapshot (Phase 1 — Full Raw Engine Rows Reserved for Phase 2)',
          `- **YouTube Search (${snap.youtubeSearch.status}):** ${snap.youtubeSearch.records.length} record(s), query="${snap.youtubeSearch.query}"`,
          ...ytTop.map(
            (r) =>
              `  * \`${r.videoId}\` | ${r.title} (${r.channel}${typeof r.views === 'number' && Number.isFinite(r.views) ? `, ${r.views.toLocaleString()} views` : ''})`,
          ),
          `- **Opportunity Radar (${snap.opportunityRadar.status}):** ${snap.opportunityRadar.records.length} record(s), medianViews=${snap.opportunityRadar.medianViews ?? 'n/a'}, marketSignal=${snap.opportunityRadar.marketSignal || 'n/a'}`,
          ...radarTop.map(
            (r) =>
              `  * \`${r.videoId}\` | ${r.title} (v/sub=${r.viewsPerSub ?? 'n/a'}, momentum=${r.momentumScore ?? 'n/a'})`,
          ),
          `- **Python Scout (${snap.pythonScout.status}):** ${snap.pythonScout.records.length} row(s), topic="${snap.pythonScout.topic}"`,
          ...pyTop.map((row) => {
            const title =
              readPythonScalar(row['Title']) ||
              readPythonScalar(row['title']) ||
              readPythonScalar(row['Video Title']) ||
              'Untitled';
            const channel =
              readPythonScalar(row['Channel']) ||
              readPythonScalar(row['channel']) ||
              readPythonScalar(row['Channel Name']) ||
              'n/a';
            const views = readPythonScalar(row['Views']) || readPythonScalar(row['views']);
            const vps =
              readPythonScalar(row['Views/Sub']) ||
              readPythonScalar(row['viewsPerSub']) ||
              readPythonScalar(row['views_per_sub']) ||
              readPythonScalar(row['Outlier Score']) ||
              readPythonScalar(row['outlier_score']) ||
              readPythonScalar(row['Score']);
            const videoId =
              readPythonScalar(row['Video ID']) ||
              readPythonScalar(row['videoId']) ||
              readPythonScalar(row['video_id']);
            const metrics = [views ? `views=${views}` : '', vps ? `outlier=${vps}` : ''].filter(
              Boolean,
            );
            return `  * ${videoId ? `\`${videoId}\` | ` : ''}${title} (${channel}${metrics.length > 0 ? `, ${metrics.join(', ')}` : ''})`;
          }),
          `- **Channel Analyzer (${snap.channelAnalyzer.status}):** ${snap.channelAnalyzer.channels.length} channel(s)`,
          ...chTop.map(
            (ch) =>
              `  * **${ch.title}** (median=${ch.medianViews ?? 'n/a'}) — Winning words: ${ch.winningTitleWords.slice(0, 8).join(', ') || 'n/a'} | Top outliers: ${ch.topOutliers
                .slice(0, 3)
                .map((o) => `"${o.title}"`)
                .join(' ; ')}`,
          ),
        );
        if (snap.videoIntelligence && snap.videoIntelligence.records.length > 0) {
          const viTop = snap.videoIntelligence.records
            .filter((vi) => !researchFilters.rejectedVideoIds.has(vi.videoId))
            .slice(0, 5);
          if (viTop.length > 0) {
            lines.push('', '- **Video Intelligence Opening Hooks & Angles (Top Signals):**');
            for (const vi of viTop) {
              lines.push(
                `  * \`${vi.videoId}\` — **${vi.title}** (${vi.channel})${vi.openingHook ? ` | Opening Hook: "${vi.openingHook}"` : ''}${
                  vi.chapters && vi.chapters.length > 0
                    ? ` | Chapters: ${vi.chapters
                        .slice(0, 5)
                        .map((c) => `${c.timestamp} ${c.title}`)
                        .join(' → ')}`
                    : ''
                }`,
              );
            }
          }
        }
      } else {
        lines.push(
          '',
          '### Four-Engine Internal Research Snapshot (Engines 1–4 Only — Zero App News Tabs)',
          '- **Metric Semantics Rule:** Keep `viewsPerDay`, `momentumScore`, `viewsPerSub`, `relativeToMedian`, and `channelMedianViews` strictly distinct; treat `n/a` as missing data (NEVER zero or guessed).',
          ...formatFourEngineSnapshotForPrompt(snap, {
            compactForScriptPrompt: true,
            tightCompact: compactBudgetLevel >= 2,
            acceptedVideoIds: researchFilters.acceptedVideoIds,
            acceptedChannelIds: researchFilters.acceptedChannelIds,
            rejectedVideoIds: researchFilters.rejectedVideoIds,
            rejectedChannelIds: researchFilters.rejectedChannelIds,
          }),
        );
      }
    }

    // E. External Web Sources & Curated Findings (Strictly labeled AI-reported / not independently verified by app)
    lines.push(
      '',
      '#### E. External Web Sources & Curated Findings (AI-reported — not independently verified by app)',
    );
    const visibleWebFindings = researchSession.audit.webFindings.slice(0, maxExternalSourcesCount);
    for (const wf of visibleWebFindings) {
      const label = wf.epistemicStatus;
      const peerNote =
        wf.isPreprint === true
          ? ' | PREPRINT (NOT peer-reviewed)'
          : wf.peerReviewed === true
            ? ' | Peer-reviewed'
            : '';
      const dateParts = [
        wf.publishedAt
          ? `published=${wf.publishedAt}`
          : wf.publishedOrYear
            ? `date=${wf.publishedOrYear}`
            : '',
        wf.eventDate ? `eventDate=${wf.eventDate}` : '',
        wf.doi ? `DOI=${wf.doi}` : '',
        wf.arxivId ? `arXiv=${wf.arxivId}` : '',
      ].filter(Boolean);
      lines.push(
        `- [${label}${peerNote} | ai_reported_unverified] **${wf.title}** (${wf.sourceName}${dateParts.length ? `, ${dateParts.join(', ')}` : ''}): ${wf.keyFact}${wf.caveats ? ` (Caveat: ${wf.caveats})` : ''} | ${wf.url}`,
      );
    }
    if (researchSession.externalSources.length > 0) {
      const visibleExternal = researchSession.externalSources.slice(0, maxExternalSourcesCount);
      lines.push(
        '',
        '- **External Source Registry (AI-reported, not independently verified by app):**',
      );
      for (const src of visibleExternal) {
        const statusTag = src.isPreprint
          ? 'PREPRINT'
          : src.peerReviewed
            ? 'Peer-reviewed'
            : (src.sourceType ?? 'web');
        const metaParts = [
          statusTag,
          src.verificationStatus,
          src.publishedAt ? `published=${src.publishedAt}` : '',
          src.eventDate ? `eventDate=${src.eventDate}` : '',
          src.doi ? `DOI=${src.doi}` : '',
          src.arxivId ? `arXiv=${src.arxivId}` : '',
        ].filter(Boolean);
        lines.push(
          `  * **${src.title}** [${metaParts.join(' · ')}]${src.publisher ? ` — ${src.publisher}` : ''}${src.supportsClaim ? ` | Supports: ${src.supportsClaim}` : ''}${src.caveats ? ` | Caveat: ${src.caveats}` : ''} | ${src.url}`,
        );
      }
      if (researchSession.externalSources.length > visibleExternal.length) {
        lines.push(
          `  * _(+${researchSession.externalSources.length - visibleExternal.length} lower-priority external source rows omitted for prompt budget)_`,
        );
      }
    }
    if (
      researchSession.audit.webFindings.length === 0 &&
      researchSession.externalSources.length === 0
    ) {
      lines.push(
        `- No external web findings imported yet. Independently verify primary scientific sources (NASA, ESA, JPL, STScI, NSO, EHT, CERN, peer-reviewed journals, and clearly labeled arXiv preprints) for "${project.name}".`,
      );
    }

    // F. Curated Insights, Fact Claims, Candidate Angles & Episode Brief
    lines.push('', '#### F. Curated Insights, Fact Claims & Candidate Episode Angles');
    if (
      researchSession.audit.crossEngineInsights &&
      researchSession.audit.crossEngineInsights.length > 0
    ) {
      lines.push('- **Cross-Engine Insights:**');
      for (const insight of researchSession.audit.crossEngineInsights) {
        lines.push(`  * ${insight}`);
      }
    }
    if (researchSession.audit.channelInsights && researchSession.audit.channelInsights.length > 0) {
      lines.push('- **Channel Insights:**');
      for (const insight of researchSession.audit.channelInsights) {
        lines.push(`  * ${insight}`);
      }
    }
    if (researchSession.audit.engineCoverage && researchSession.audit.engineCoverage.length > 0) {
      lines.push(
        `- **Stage B Engine Audit Coverage:** ${researchSession.audit.engineCoverage
          .map(
            (c) =>
              `${c.engineId}(received=${c.receivedCount}, relevant=${c.relevantCount}, rejected=${c.rejectedCount})`,
          )
          .join(' | ')}`,
      );
    }
    if ((researchSession.audit.unresolvedClaimRefsCount ?? 0) > 0) {
      lines.push(
        `- **Claim Evidence Reference Integrity Warning [NEEDS VERIFICATION]:** ${researchSession.audit.unresolvedClaimRefsCount} evidenceRef(s) did not match attached snapshot IDs or imported external source URLs — verify independently before asserting.`,
      );
    }
    if (researchSession.audit.factClaims && researchSession.audit.factClaims.length > 0) {
      lines.push('- **Epistemic Fact Claims (Preserve Exact Qualification & Caveats):**');
      for (const fc of researchSession.audit.factClaims) {
        const hasUnresolved = Boolean(
          fc.unresolvedEvidenceRefs && fc.unresolvedEvidenceRefs.length > 0,
        );
        lines.push(
          `  * [${fc.epistemicStatus}] ${fc.claim}${fc.caveats ? ` — Caveat: ${fc.caveats}` : ''}${fc.evidenceRefs.length ? ` (Refs: ${fc.evidenceRefs.join(', ')})` : ''}${hasUnresolved ? ` [NEEDS VERIFICATION — UNRESOLVED REFS: ${fc.unresolvedEvidenceRefs?.join(', ')}]` : ''}`,
        );
      }
    }
    if (researchSession.audit.candidateAngles && researchSession.audit.candidateAngles.length > 0) {
      lines.push('- **Candidate Episode Angles:**');
      for (const ang of researchSession.audit.candidateAngles) {
        lines.push(
          `  * **${ang.title}** — Hook: ${ang.audienceHook} | Promise: ${ang.promise} | Unfair Advantage: ${ang.unfairAdvantage}${ang.pillarFit ? ` | Pillar: ${ang.pillarFit}` : ''}`,
        );
      }
    }
    if (
      researchSession.audit.titleAndHookSignals &&
      researchSession.audit.titleAndHookSignals.length > 0
    ) {
      lines.push(
        `- **Title & Hook Signals:** ${researchSession.audit.titleAndHookSignals.join(' · ')}`,
      );
    }
    const brief = researchSession.audit.episodeBrief;
    if (brief) {
      if (brief.unfairAdvantageAngle) {
        lines.push(`- **Episode Brief Unfair Advantage Angle:** ${brief.unfairAdvantageAngle}`);
      }
      if (brief.keyPhysicalMechanisms.length > 0) {
        lines.push(
          `- **Core Physical Mechanisms:**\n${brief.keyPhysicalMechanisms.map((m) => `  * ${m}`).join('\n')}`,
        );
      }
      if (brief.commonMisconceptions.length > 0) {
        lines.push(
          `- **Misconceptions to Clarify Calmly:**\n${brief.commonMisconceptions.map((m) => `  * ${m}`).join('\n')}`,
        );
      }
      if (brief.openQuestions.length > 0) {
        lines.push(
          `- **Honest Open Questions:**\n${brief.openQuestions.map((q) => `  * ${q}`).join('\n')}`,
        );
      }
      if (brief.recommendedTitles.length > 0) {
        lines.push(
          `- **Seed Title Directions (<60 chars):** ${brief.recommendedTitles.join(' | ')}`,
        );
      }
      if (brief.recommendedHooks.length > 0) {
        lines.push(`- **Seed 0–5s Hooks:** ${brief.recommendedHooks.join(' | ')}`);
      }
      if (brief.seoPrimaryKeywords.length > 0) {
        lines.push(`- **SEO Primary Keywords:** ${brief.seoPrimaryKeywords.join(', ')}`);
      }
    }
    if (researchSession.audit.acceptedVideos.length > 0) {
      lines.push(
        '',
        `- **Featured Strategic Shortlist (${researchSession.audit.acceptedVideos.length} selected — complete relevant engine dataset preserved above):**`,
      );
      for (const v of researchSession.audit.acceptedVideos) {
        lines.push(
          `  * [${v.tab}] **${v.title}** — ${v.channel} (${v.views ?? 'n/a'} views${v.viewsPerSub ? `, ${v.viewsPerSub}` : ''}) | ${v.url} — ${v.reason}`,
        );
      }
    }
    if (researchSession.audit.acceptedChannels.length > 0) {
      lines.push('', '- **Curated Authority Channels:**');
      for (const c of researchSession.audit.acceptedChannels) {
        const subsLabel =
          c.subscribers != null ? `${c.subscribers.toLocaleString()} subs` : 'subs n/a';
        const medLabel =
          c.medianViews != null ? `median ${c.medianViews.toLocaleString()} views` : 'median n/a';
        lines.push(
          `  * **${c.title}** (${subsLabel} · ${medLabel}) — Winning words: ${(c.winningTitleWords ?? []).slice(0, 6).join(', ') || 'n/a'} — ${c.reason}`,
        );
      }
    }
    if (researchSession.audit.rejectedItems.length > 0) {
      const visibleRejected = researchSession.audit.rejectedItems.slice(0, maxRejectedCount);
      lines.push('', '- **Filtered Noise & Rejected Items to Avoid:**');
      for (const r of visibleRejected) {
        const label = normalizeDiagnosticForEnglishPrompt(r.label);
        const reason = normalizeDiagnosticForEnglishPrompt(r.reason);
        lines.push(`  * Rejected [${r.tab}] "${label}" — ${reason}`);
      }
      if (researchSession.audit.rejectedItems.length > visibleRejected.length) {
        lines.push(
          `  * _(+${researchSession.audit.rejectedItems.length - visibleRejected.length} additional rejected items tracked in store)_`,
        );
      }
    }

    // G. URL Registry (strictly separated by provenance; rejected noise excluded)
    const localVerifiedUrls = new Set<string>();
    if (researchSession.researchSnapshot) {
      for (const u of collectSnapshotUrls(researchSession.researchSnapshot, {
        excludeVideoIds: researchFilters.rejectedVideoIds,
        excludeChannelIds: researchFilters.rejectedChannelIds,
        excludeUrls: researchFilters.rejectedUrls,
        acceptedVideoIds: researchFilters.acceptedVideoIds,
        acceptedChannelIds: researchFilters.acceptedChannelIds,
      })) {
        if (/^https?:\/\//i.test(u) && !isRejectedUrl(u)) localVerifiedUrls.add(u);
      }
    }
    const aiReportedUrls = new Set<string>();
    for (const s of researchSession.externalSources) {
      if (/^https?:\/\//i.test(s.url) && !isRejectedUrl(s.url)) aiReportedUrls.add(s.url);
    }
    for (const wf of researchSession.audit.webFindings) {
      if (/^https?:\/\//i.test(wf.url) && !isRejectedUrl(wf.url)) aiReportedUrls.add(wf.url);
    }
    lines.push('', '#### G. Reference URL Registry');
    if (localVerifiedUrls.size > 0 || aiReportedUrls.size > 0) {
      const localCap = compactBudgetLevel >= 2 ? 4 : maxAllowlistCount;
      const aiCap = compactBudgetLevel >= 2 ? 6 : maxAllowlistCount;
      if (localVerifiedUrls.size > 0) {
        const localUrlList = Array.from(localVerifiedUrls);
        lines.push('- **Local Verified Snapshot URLs (`local_verified`):**');
        for (const u of localUrlList.slice(0, localCap)) {
          lines.push(`  * ${u}`);
        }
        if (localUrlList.length > localCap) {
          lines.push(`  * _(+${localUrlList.length - localCap} snapshot URLs omitted for budget)_`);
        }
      }
      if (aiReportedUrls.size > 0) {
        const aiUrlList = Array.from(aiReportedUrls);
        lines.push(
          '- **AI-Reported External URLs (`ai_reported_unverified` — Verify Independently):**',
        );
        for (const u of aiUrlList.slice(0, aiCap)) {
          lines.push(`  * ${u}`);
        }
        if (aiUrlList.length > aiCap) {
          lines.push(`  * _(+${aiUrlList.length - aiCap} external URLs omitted for budget)_`);
        }
      }
    } else {
      lines.push(
        '- No URLs attached — verify all claims against primary sources (NASA, ESA, JPL, STScI, NSO, EHT, CERN, peer-reviewed journals, or clearly labeled arXiv preprints).',
      );
    }

    // H. Honest Data Limitations & Remaining Gaps (strictly English in prompt)
    lines.push('', '#### H. Data Limitations, Science Gaps & Production Needs');
    const lims = researchSession.limitations ?? [];
    for (const lim of lims) {
      const clean = normalizeDiagnosticForEnglishPrompt(lim);
      if (clean) lines.push(`- Limitation: ${clean}`);
    }
    for (const g of researchSession.audit.scienceGaps ?? []) {
      const clean = normalizeDiagnosticForEnglishPrompt(g);
      if (clean) lines.push(`- Science Gap: ${clean}`);
    }
    for (const n of researchSession.audit.productionResearchNeeds ?? []) {
      const clean = normalizeDiagnosticForEnglishPrompt(n);
      if (clean) lines.push(`- Production Research Need: ${clean}`);
    }
    for (const mr of researchSession.audit.missingRequirements ?? []) {
      const clean = normalizeDiagnosticForEnglishPrompt(mr);
      if (clean) lines.push(`- Missing Requirement [NEEDS VERIFICATION]: ${clean}`);
    }
    for (const gp of researchSession.audit.gapProgress ?? []) {
      const clean = normalizeDiagnosticForEnglishPrompt(gp.summary);
      lines.push(`- Follow-up Gap Progress [${gp.status}]: ${gp.gapId} — ${clean}`);
    }
    const sessionWarnings = researchSession.warnings ?? [];
    for (const w of sessionWarnings) {
      const clean = normalizeDiagnosticForEnglishPrompt(w);
      if (clean) lines.push(`- Warning: ${clean}`);
    }
    if (
      lims.length === 0 &&
      (researchSession.audit.scienceGaps?.length ?? 0) === 0 &&
      (researchSession.audit.productionResearchNeeds?.length ?? 0) === 0 &&
      (researchSession.audit.missingRequirements?.length ?? 0) === 0 &&
      (researchSession.audit.gapProgress?.length ?? 0) === 0 &&
      sessionWarnings.length === 0
    ) {
      lines.push('- No additional engine skips or missing-metric limitations flagged.');
    }
    const extQueries = researchSession.plan.externalWebResearchQueries ?? [];
    if (extQueries.length > 0) {
      lines.push(
        `- **External Verification Queries:** ${extQueries.map((q) => `\`${q}\``).join(' | ')}`,
      );
    }
  }

  if (
    stories.length === 0 &&
    videos.length === 0 &&
    !(
      researchSession &&
      !isManualMode &&
      (Boolean(researchSession.researchSnapshot) ||
        researchSession.audit.webFindings.length > 0 ||
        researchSession.externalSources.length > 0 ||
        researchSession.audit.acceptedVideos.length > 0)
    )
  ) {
    lines.push(
      '',
      isManualPacket
        ? '_MANUAL TOPIC-ONLY MODE: Zero internal app research engines are attached. Research and verify all facts independently from primary scientific sources before answering._'
        : '_NO articles or reference videos are currently linked directly inside this project. Use the Manual External-AI Research Pipeline or independent primary-source verification, and flag every unverified claim._',
    );
  }

  if (videos.length > 0) {
    const ranked = videos
      .map((video) => ({
        video,
        metrics: computeVideoMetrics(video, capturedAtMs),
      }))
      .sort(
        (a, b) =>
          (b.metrics.viewsPerDay ?? -1) - (a.metrics.viewsPerDay ?? -1) ||
          (b.metrics.views ?? -1) - (a.metrics.views ?? -1),
      );
    const best = ranked[0];
    if (best && (best.metrics.views !== null || best.metrics.viewsPerDay !== null)) {
      lines.push('', '### Reference Video Performance Benchmark (Topic Demand Signals Only)');
      lines.push(
        `- **Top velocity/views in project:** "${best.video.title}" by ${best.video.channel}` +
          (best.metrics.views !== null
            ? ` · ${formatCompactNumber(best.metrics.views)} views`
            : '') +
          (best.metrics.viewsPerDay !== null
            ? ` · ~${formatCompactNumber(best.metrics.viewsPerDay)} views/day`
            : '') +
          (best.metrics.engagementRatePct !== null
            ? ` · ${best.metrics.engagementRatePct.toFixed(2)}% engagement`
            : ''),
      );
      lines.push(
        '- **Strict Rule:** Reference videos indicate audience curiosity and packaging benchmarks ONLY. NEVER copy, closely paraphrase, or mirror their script structure (YouTube Reused Content risk).',
      );
    }
  }

  if (stories.length > 0) {
    const visibleStories = stories.slice(0, maxAttachedStoriesCount);
    lines.push('', '### Attached News & Research Articles');
    for (const story of visibleStories) {
      const ann = annotations[`story:${story.id}`];
      const cleanQuotes = (ann?.quotes ?? []).map((q) => q.trim()).filter(Boolean);
      const published =
        typeof story.date === 'number' && Number.isFinite(story.date)
          ? new Date(story.date).toISOString().slice(0, 10)
          : 'Unknown';
      lines.push('', `#### ${story.title}`);
      lines.push(
        `- **Source:** ${story.source} (${story.official ? 'Official Agency/Institution' : 'News/Secondary Outlet'}) · **Publisher:** ${story.publisher} · **Published:** ${published}` +
          (ann?.tag ? ` · **Creator Tag:** ${ann.tag}` : ''),
      );
      lines.push(`- **URL:** ${story.url}`);
      if (story.summary.trim()) {
        const trimmedSummary = Number.isFinite(maxStorySummaryCharsBudget)
          ? trimCleanly(story.summary, maxStorySummaryCharsBudget).text
          : story.summary.trim();
        lines.push(`- **Summary:** ${trimmedSummary}`);
      }
      const cached = cachedArticles?.[story.id];
      const fullTextRaw =
        cached && cached.paragraphs.length > 0 ? cached.paragraphs.join('\n\n') : story.body.trim();
      if (fullTextRaw.length > story.summary.trim().length + 60) {
        const trimmed = trimCleanly(fullTextRaw, maxStoryBodyCharsBudget);
        lines.push(
          `- **Article Excerpt (${cached?.paragraphs.length ? 'cached offline full text' : 'feed body'}${trimmed.truncated ? ', trimmed' : ''}):**\n${trimmed.text}`,
        );
      }
      if (ann?.note?.trim()) {
        lines.push(`- **Creator Note:** ${ann.note.trim()}`);
      }
      if (cleanQuotes.length > 0) {
        lines.push('- **Saved Quotes:**');
        for (const quote of cleanQuotes) lines.push(`  > "${quote}"`);
      }
    }
    if (stories.length > visibleStories.length) {
      lines.push(
        '',
        `- _(+${stories.length - visibleStories.length} additional attached story item(s) omitted for prompt budget compaction)_`,
      );
    }
  }

  if (videos.length > 0) {
    const visibleVideos = videos.slice(0, maxAttachedVideosCount);
    lines.push('', '### Attached Reference YouTube Videos');
    for (const video of visibleVideos) {
      const ann = annotations[`video:${video.id}`];
      const notes = timestampNotes[video.id] ?? [];
      const transcript = videoTranscripts?.[video.id];
      const cleanQuotes = (ann?.quotes ?? []).map((q) => q.trim()).filter(Boolean);
      const metrics = computeVideoMetrics(video, capturedAtMs);
      const videoUrl = `https://www.youtube.com/watch?v=${video.id}`;
      const captionLabel = transcript?.excerpt
        ? `Extracted (${transcript.language ?? 'en'}${transcript.isAutoGenerated ? ', auto-captions' : ', manual'}, ~${transcript.wordCount} words)`
        : video.hasCaptions
          ? 'Yes (transcript text NOT attached)'
          : 'Unknown/No';
      const metaParts = [
        `**Channel:** ${video.channel}`,
        `**Published:** ${metrics.isoDate || 'Unknown'}`,
        ...(video.duration ? [`**Duration:** ${video.duration}`] : []),
        `**CC Metadata:** ${captionLabel}`,
        ...(video.liveStatus ? [`**Status:** ${video.liveStatus}`] : []),
        ...(ann?.tag ? [`**Creator Tag:** ${ann.tag}`] : []),
      ];
      lines.push('', `#### ${video.title}`);
      lines.push(`- ${metaParts.join(' · ')}`);
      const statParts: string[] = [];
      if (video.stats.length > 0) {
        statParts.push(video.stats.map((s) => `${s.count} ${s.label}`).join(' · '));
      }
      if (metrics.viewsPerDay !== null) {
        statParts.push(
          `~${formatCompactNumber(metrics.viewsPerDay)} views/day as of ${capturedAtIso}`,
        );
      }
      if (metrics.engagementRatePct !== null) {
        statParts.push(`${metrics.engagementRatePct.toFixed(2)}% likes+comments/views`);
      }
      if (statParts.length > 0) {
        lines.push(`- **Stats (snapshot ${capturedAtIso}):** ${statParts.join(' · ')}`);
      }
      lines.push(`- **URL:** ${videoUrl}`);
      if (video.description.trim()) {
        const trimmedDesc = trimCleanly(video.description, maxVideoDescCharsBudget);
        lines.push(
          `- **YouTube Description${trimmedDesc.truncated ? ' (trimmed)' : ''}:**\n${trimmedDesc.text}`,
        );
      } else {
        lines.push('- **YouTube Description:** Not available in packet.');
      }
      if (transcript?.openingHook) {
        lines.push(
          `- **Extracted Opening Hook (0–20s Spoken Transcript):** "${transcript.openingHook}"`,
        );
      }
      if (transcript?.excerpt) {
        const trimmedTr = trimCleanly(transcript.excerpt, maxTranscriptCharsBudget);
        lines.push(
          `- **Extracted Spoken Transcript Excerpt (~${transcript.wordCount} words total):**\n${trimmedTr.text}`,
        );
      }
      if (transcript && transcript.chapters.length > 0) {
        lines.push(`- **Extracted Video Chapters (${transcript.chapters.length}):**`);
        for (const ch of transcript.chapters.slice(0, compactBudgetLevel >= 2 ? 6 : 14)) {
          lines.push(`  - \`${ch.timestamp}\` ${ch.title}`);
        }
      }
      if (transcript && transcript.topComments.length > 0) {
        lines.push('- **Top Viewer Comments (Audience Questions & Objections):**');
        for (const cm of transcript.topComments.slice(
          0,
          compactBudgetLevel >= 2 ? 2 : transcript.topComments.length,
        )) {
          lines.push(`  - "${cm}"`);
        }
      }
      if (ann?.note?.trim()) {
        lines.push(`- **Creator Note:** ${ann.note.trim()}`);
      }
      if (cleanQuotes.length > 0) {
        lines.push('- **Saved Quotes / Transcript Snippets:**');
        for (const quote of cleanQuotes) lines.push(`  > "${quote}"`);
      }
      if (notes.length > 0) {
        lines.push('- **Manual Timestamp Notes:**');
        for (const n of notes) {
          lines.push(`  - \`${formatTimestamp(n.seconds)}\` ${n.text}`);
        }
      }
    }
    if (videos.length > visibleVideos.length) {
      lines.push(
        '',
        `- _(+${videos.length - visibleVideos.length} additional reference video(s) omitted for prompt budget compaction)_`,
      );
    }
  }

  if (offlineIntel && includeOfflineNewsIntel) {
    if (offlineIntel.matchedSpaceStories.length > 0) {
      const hasLiveSpace = offlineIntel.matchedSpaceStories.some((m) => m.matchedFromLive);
      lines.push(
        '',
        hasLiveSpace
          ? '### Auto-Matched Space & Official Science News (Live Search + App Cache — Supplementary Research)'
          : '### Auto-Matched Offline Space News (Zero-Quota App Cache — Supplementary Research)',
      );
      for (const match of offlineIntel.matchedSpaceStories.slice(0, maxOfflineMatchedStories)) {
        const s = match.story;
        const pub =
          typeof s.date === 'number' && Number.isFinite(s.date)
            ? new Date(s.date).toISOString().slice(0, 10)
            : 'Unknown';
        lines.push('', `#### ${s.title}`);
        lines.push(
          `- **Source:** ${s.source} (${s.official ? 'Official Agency/Institution' : 'Space News Outlet'}) · **Published:** ${pub} · **Matched keywords:** ${match.matchedTerms.join(', ')}${match.matchedFromLive ? ' · **[LIVE SEARCH HIT]**' : ''}`,
        );
        lines.push(`- **URL:** ${s.url}`);
        const cleanedSummary = cleanRssNoise(s.summary);
        if (cleanedSummary) {
          lines.push(`- **Summary:** ${cleanedSummary}`);
        }
        const cached = cachedArticles?.[s.id];
        const cachedText =
          cached && cached.paragraphs.length > 0 ? cached.paragraphs.join(' ').trim() : '';
        const bodyText = s.body.trim();
        if (cachedText && cleanRssNoise(cachedText) !== cleanedSummary) {
          const distilled = distillFactSentences(cachedText, 950);
          if (distilled) {
            lines.push(
              `- **Fact-Distilled Excerpt (${match.matchedFromLive ? 'live article' : 'cached article'}):** ${distilled}`,
            );
          }
        } else if (bodyText.length > s.summary.trim().length + 60) {
          const distilled = distillFactSentences(bodyText, 850);
          if (distilled && distilled !== cleanedSummary) {
            lines.push(`- **Fact-Distilled Excerpt (feed body):** ${distilled}`);
          }
        }
      }
    }

    if (offlineIntel.contentGaps.length > 0) {
      lines.push('', '### Untracked & Low-Coverage Content Gaps (News vs. YouTube Supply)');
      for (const gap of offlineIntel.contentGaps) {
        lines.push(
          `- **[${gap.onTopic ? 'ON-TOPIC' : 'ADJACENT'} · ${gap.coverageStatus.toUpperCase()}]** "${gap.label}" — ${gap.storyCount} news article(s) vs. ${gap.matchingVideos} matching video(s) (gap score: ${gap.gapScore})`,
        );
      }
    }

    if (offlineIntel.youtubePolicyUpdates.length > 0) {
      lines.push('', '### YouTube Platform & Monetization Radar (Offline Creator Desk Headlines)');
      for (const u of offlineIntel.youtubePolicyUpdates) {
        const pub =
          typeof u.date === 'number' && Number.isFinite(u.date)
            ? new Date(u.date).toISOString().slice(0, 10)
            : 'Recent';
        lines.push(
          `- **${u.title}** — ${u.source}${u.official ? ' (Official)' : ''} · ${pub} · ${u.url}`,
        );
      }
    }
  }

  if (offlineIntel && includeRadarIntel) {
    if (offlineIntel.radarIntel) {
      const r = offlineIntel.radarIntel;
      if (!r.topicMatchesProject) {
        lines.push(
          '',
          `### Opportunity Radar Cache Skipped (Off-Topic Filter)`,
          `- Cached Radar scan ("${r.query}", ${r.savedAtIso}) did NOT match this project's topic — excluded to avoid polluting titles/script.`,
        );
      } else {
        const fmtList = Object.entries(r.titleFormats)
          .filter(([, count]) => count > 0)
          .sort((a, b) => b[1] - a[1])
          .map(([fmt, count]) => `${fmt}:${count}`)
          .join(', ');
        lines.push(
          '',
          `### Opportunity Radar Market & Breakout Signals (Direct Topic Match · Query: "${r.query}" · ${r.savedAtIso})`,
        );
        lines.push(
          `- **Sample:** ${r.analyzedVideos} video(s) (${r.sampleConfidence} confidence) · **Shorts (≤3m):** ${r.shortCount}` +
            (r.shortMedianViews !== null
              ? ` (median ${formatCompactNumber(r.shortMedianViews)} views)`
              : '') +
            ` · **Long-form (>3m):** ${r.longCount}` +
            (r.longMedianViews !== null
              ? ` (median ${formatCompactNumber(r.longMedianViews)} views)`
              : ''),
        );
        if (r.marketSignal) {
          lines.push(`- **Market Signal:** ${r.marketSignal.label} — ${r.marketSignal.rationale}`);
        }
        if (fmtList) lines.push(`- **Title Format Mix:** ${fmtList}`);
        if (r.topPatterns.length > 0) {
          lines.push(`- **Recurring Title Hook Words:** ${r.topPatterns.join(', ')}`);
        }
        if (r.topPhrases.length > 0) {
          lines.push(`- **Winning 2-Word Title Phrases:** ${r.topPhrases.join(', ')}`);
        }
        if (r.crossChannelPairs.length > 0) {
          lines.push(
            `- **Cross-Channel Demand Signals:** ${r.crossChannelPairs.map((p) => `"${p.leftTitle}" ↔ "${p.rightTitle}"`).join(' | ')}`,
          );
        }
        if (r.topCandidates.length > 0) {
          lines.push('- **Top Radar Outliers & Velocity Leaders:**');
          for (const c of r.topCandidates.slice(0, maxOfflineCandidates)) {
            const metricsBits: string[] = [];
            if (c.band) metricsBits.push(c.band.toUpperCase());
            if (c.momentumScore !== null) metricsBits.push(`score ${c.momentumScore}`);
            if (c.views !== null) metricsBits.push(`${formatCompactNumber(c.views)} views`);
            if (c.viewsPerDay !== null) {
              metricsBits.push(`${formatCompactNumber(c.viewsPerDay)}/day`);
            }
            if (c.velocityDeltaPerDay !== null && Math.abs(c.velocityDeltaPerDay) >= 1) {
              const sign = c.velocityDeltaPerDay > 0 ? '+' : '';
              metricsBits.push(`Δ ${sign}${formatCompactNumber(c.velocityDeltaPerDay)}/day`);
            }
            if (c.relativeToMedian !== null)
              metricsBits.push(`${c.relativeToMedian.toFixed(1)}x median`);
            if (c.viewsPerSub !== null) metricsBits.push(`${c.viewsPerSub.toFixed(2)}x subs`);
            if (c.subscribers !== null)
              metricsBits.push(`${formatCompactNumber(c.subscribers)} subs`);
            if (c.engagementRatePct !== null)
              metricsBits.push(`${c.engagementRatePct.toFixed(2)}% eng`);
            lines.push(
              `  - "${c.title}" (${c.channel}${c.contentType ? ` · ${c.contentType}` : ''}) — ${metricsBits.join(' · ')} — ${c.url}`,
            );
            const rt = videoTranscripts?.[c.id];
            if (rt) {
              if (rt.openingHook) {
                lines.push(`    - *Extracted Opening Hook (0–20s):* "${rt.openingHook}"`);
              }
              if (rt.excerpt) {
                lines.push(`    - *Transcript Excerpt:* ${trimCleanly(rt.excerpt, 650).text}`);
              }
              if (rt.chapters.length > 0) {
                lines.push(
                  `    - *Chapters:* ${rt.chapters
                    .slice(0, 6)
                    .map((ch) => `${ch.timestamp} ${ch.title}`)
                    .join(' · ')}`,
                );
              }
              if (rt.topComments.length > 0) {
                lines.push(
                  `    - *Audience Comments:* ${rt.topComments
                    .slice(0, 2)
                    .map((cm) => `"${cm}"`)
                    .join(' | ')}`,
                );
              }
            }
          }
        }
      }
    }

    if (offlineIntel.pythonScoutIntel) {
      const py = offlineIntel.pythonScoutIntel;
      if (!py.topicMatchesProject) {
        lines.push(
          '',
          `### Python Scout Cache Skipped (Off-Topic Filter)`,
          `- Cached Python Scout scan ("${py.topic}", ${py.savedAtIso}) did NOT match this project's topic — excluded to avoid polluting script/packaging.`,
        );
      } else {
        lines.push(
          '',
          `### Python Scout Breakout Leaderboard (Direct Topic Match · Topic: "${py.topic}" · ${py.rowCount} rows · ${py.savedAtIso})`,
        );
        for (const row of py.topRows.slice(0, maxOfflineCandidates)) {
          const bits: string[] = [];
          if (row.format) bits.push(row.format);
          if (row.views !== null) bits.push(`${formatCompactNumber(row.views)} views`);
          if (row.viewsPerDay !== null) bits.push(`${formatCompactNumber(row.viewsPerDay)}/day`);
          if (row.viewsPerSub !== null) bits.push(`${row.viewsPerSub.toFixed(2)}x subs`);
          if (row.viewsPerPeer !== null) bits.push(`${row.viewsPerPeer.toFixed(2)}x peer`);
          if (row.engagementPct !== null) bits.push(`${row.engagementPct.toFixed(2)}% eng`);
          if (row.momentumScore !== null) bits.push(`momentum ${row.momentumScore}`);
          lines.push(
            `- "${row.title}" (${row.channel || 'YouTube'}${row.published ? ` · ${row.published}` : ''}) — ${bits.join(' · ')}${row.scoreReasons ? ` [${row.scoreReasons}]` : ''}${row.url ? ` — ${row.url}` : ''}`,
          );
          if (row.topComment) {
            lines.push(`  - *Top Viewer Comment Signal:* "${row.topComment}"`);
          }
          const pt = row.videoId ? videoTranscripts?.[row.videoId] : undefined;
          if (pt) {
            if (pt.openingHook) {
              lines.push(`  - *Extracted Opening Hook (0–20s):* "${pt.openingHook}"`);
            }
            if (pt.excerpt) {
              lines.push(`  - *Transcript Excerpt:* ${trimCleanly(pt.excerpt, 650).text}`);
            }
            if (pt.chapters.length > 0) {
              lines.push(
                `  - *Chapters:* ${pt.chapters
                  .slice(0, 6)
                  .map((ch) => `${ch.timestamp} ${ch.title}`)
                  .join(' · ')}`,
              );
            }
            if (!row.topComment && pt.topComments.length > 0) {
              lines.push(
                `  - *Audience Comments:* ${pt.topComments
                  .slice(0, 2)
                  .map((cm) => `"${cm}"`)
                  .join(' | ')}`,
              );
            }
          }
        }
      }
    }
  }

  if (offlineIntel && includeChannelIntel && offlineIntel.channelIntel) {
    const ch = offlineIntel.channelIntel;
    if (!ch.topicMatchesProject) {
      lines.push(
        '',
        `### Channel Analyzer Cache Skipped (Off-Topic Filter)`,
        `- Cached channel analysis ("${ch.channelTitle}") did NOT match this project's topic — excluded to avoid cross-topic bias.`,
      );
    } else {
      lines.push(
        '',
        `### Channel Analyzer Benchmark & Title DNA (Relevant Channel Benchmark · Channel: ${ch.channelTitle})`,
      );
      lines.push(
        `- **Channel Baseline:** ${ch.videoCount} uploads analyzed (${ch.sampleConfidence} confidence) · median ${formatCompactNumber(ch.medianViews)} views` +
          (ch.subscriberCount !== null
            ? ` · ${formatCompactNumber(ch.subscriberCount)} subscribers`
            : '') +
          (typeof ch.uploadsPerMonth === 'number' && Number.isFinite(ch.uploadsPerMonth)
            ? ` · ${ch.uploadsPerMonth.toFixed(1)} uploads/mo`
            : ''),
      );
      lines.push(
        `- **Format Performance:** Long-form (${ch.longCount}) median ${formatCompactNumber(ch.longMedianViews)} views vs. Shorts (${ch.shortCount}) median ${formatCompactNumber(ch.shortMedianViews)} views`,
      );
      if (ch.winningTitleWordsLong.length > 0) {
        lines.push(
          `- **Winning Long-Form Title Words:** ${ch.winningTitleWordsLong.map((w) => `${w.word} (${w.count})`).join(', ')}`,
        );
      }
      if (ch.winningTitleWordsShort.length > 0) {
        lines.push(
          `- **Winning Shorts Title Words:** ${ch.winningTitleWordsShort.map((w) => `${w.word} (${w.count})`).join(', ')}`,
        );
      }
      if (ch.titlePatterns.length > 0) {
        lines.push(`- **Channel Hook Patterns:** ${ch.titlePatterns.join(', ')}`);
      }
      if (ch.titlePhrases.length > 0) {
        lines.push(`- **Winning 2-Word Phrases:** ${ch.titlePhrases.join(', ')}`);
      }
      if (ch.topTags.length > 0) {
        lines.push(
          `- **Frequent Topic Tags:** ${ch.topTags.map((t) => `${t.tag} (${t.count})`).join(', ')}`,
        );
      }
      if (ch.bestTimes.length > 0) {
        lines.push(
          `- **Highest-Median Upload Windows (UTC):** ${ch.bestTimes.map((t) => `${t.day} ${String(t.hourUtc).padStart(2, '0')}:00 (${formatCompactNumber(t.medianViews)} med)`).join(' · ')}`,
        );
      }
      if (ch.topOutliers.length > 0) {
        lines.push('- **Top Channel Outlier Videos:**');
        for (const o of ch.topOutliers) {
          lines.push(
            `  - "${o.title}" (${o.contentType}) — ${formatCompactNumber(o.views)} views · ${formatCompactNumber(o.viewsPerDay)}/day · ${o.outlierRatio.toFixed(1)}x baseline — ${o.url}`,
          );
        }
      }
    }
  }

  if (offlineIntel && includeRadarIntel && offlineIntel.searchIntel) {
    const si = offlineIntel.searchIntel;
    if (!si.topicMatchesProject) {
      lines.push(
        '',
        `### YouTube Search Cache Skipped (Off-Topic Filter)`,
        `- Cached Search session ("${si.query}", ${si.savedAtIso}) did NOT match this project's topic — excluded.`,
      );
    } else {
      lines.push(
        '',
        `### YouTube Search Session Benchmark (Direct Topic Match · Query: "${si.query}" · ${si.totalItems} results · ${si.savedAtIso})`,
      );
      for (const sv of si.topVideos) {
        const bits: string[] = [];
        if (sv.duration) bits.push(sv.duration);
        if (sv.views !== null) bits.push(`${formatCompactNumber(sv.views)} views`);
        if (sv.viewsPerDay !== null) bits.push(`${formatCompactNumber(sv.viewsPerDay)}/day`);
        if (sv.engagementRatePct !== null) bits.push(`${sv.engagementRatePct.toFixed(2)}% eng`);
        lines.push(
          `- "${sv.title}" (${sv.channel})${bits.length > 0 ? ` — ${bits.join(' · ')}` : ''} — ${sv.url}`,
        );
      }
    }
  }

  if (matchedGlossary.length > 0) {
    lines.push('', '### Preferred English Terminology (Keep Consistent)');
    for (const entry of matchedGlossary.slice(0, maxGlossaryEntries)) {
      lines.push(`- **${entry.source.trim()}**`);
    }
  }

  return lines.join('\n');
}

function cleanEnLine(raw?: string, maxLen = 260): string {
  const cleaned = (raw ?? '')
    .replace(/[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned || !/[A-Za-z]{2,}/.test(cleaned)) return '';
  if (cleaned.length <= maxLen) return cleaned;
  // Cut cleanly on a word boundary so EPISODE ANCHOR never splits a word mid-token.
  const slice = cleaned.slice(0, maxLen);
  const lastSpace = slice.search(/\s+\S*$/);
  const bounded = (lastSpace > Math.floor(maxLen * 0.4) ? slice.slice(0, lastSpace) : slice)
    .replace(/[\s,;:\-–—/(.]+$/g, '')
    .trim();
  return `${bounded || slice.trim()}...`;
}

function buildRoleSection(
  mode: ProjectPromptMode,
  tone: ProjectPromptTone,
  audienceDepth: PromptAudienceDepth,
  projectName: string,
  targetMeta: { label: string; targetWords: string },
  customFocus?: string,
  workflow: PromptWorkflow = 'single',
  selectedAngle?: string,
  voiceCard?: CreatorVoiceCard | null,
  phase2Handoff?: {
    thumbnailText?: string;
    thumbnailVisual?: string;
    openingHook?: string;
    openingCode?: string;
  },
  episodeBriefFallback?: {
    unfairAdvantageAngle?: string;
    recommendedHooks?: readonly string[];
    commonMisconceptions?: readonly string[];
  },
  episodeAnchor?: {
    brief?: string;
    hasResearchSession?: boolean;
  },
): string {
  const toneCfg = getToneConfig(tone);
  const depthCfg =
    AUDIENCE_DEPTH_OPTIONS.find((item) => item.id === audienceDepth) ?? AUDIENCE_DEPTH_OPTIONS[0];
  const roleHeadline =
    workflow === 'phase1'
      ? `You are an elite English YouTube viral packaging strategist (CTR titles, thumbnails, and 0–5s hooks) for space & science channels.`
      : workflow === 'phase2'
        ? `You are a top-1% human English YouTube scriptwriter and retention editor. Your ONLY job right now is the finished spoken script.`
        : mode === 'short'
          ? `You are an elite English YouTube Shorts showrunner, retention architect, and space-science fact-checker.`
          : mode === 'titles'
            ? `You are an elite English YouTube packaging strategist (high-CTR titles, thumbnails, and opening hooks) specializing in space, astronomy, and astrophysics channels.`
            : mode === 'audit'
              ? `You are a senior astrophysics research editor, primary-source fact-checker, and YouTube monetization-safety auditor.`
              : `You are an elite English YouTube documentary writer, viral retention strategist, and space-science fact-checker.`;

  const missionLine =
    workflow === 'phase1'
      ? `MISSION (PART 1 OF 2 — CONNECTED PACKAGING PICKER ONLY): For project "${projectName}", turn this topic into the 3 highest-CTR, evidence-backed viral **Title + Thumbnail + 0–5s Hook + SEO Keyword** triangles using Section 6's breakout metrics. Hold your research and SEO choices in mind for **Part 2 (Phase 2)**. Do NOT write the full script yet.`
      : workflow === 'phase2'
        ? `MISSION (PART 2 OF 2 — CONTINUE FROM PHASE 1 & WRITE PURE SCRIPT): Continue seamlessly from Phase 1 in this same chat (everything needed is also embedded below). Write the complete, viral, unmistakably human ENGLISH spoken script (${targetMeta.targetWords}) for "${projectName}" with the **70/20/10 entertainment balance**. Spend 90%+ of your response on the two finished files — zero meta-fluff.`
        : mode === 'short'
          ? `MISSION: Turn "${projectName}" into a viral, shareable, factually safe ENGLISH YouTube Short (${targetMeta.targetWords}). Pick the sharpest paradox or anomaly from Section 6 metrics, maximize 0–2s scroll-stop hold, and close with a seamless loop.`
          : mode === 'titles'
            ? `MISSION: Extract the highest-ceiling viral sub-topics and ENGLISH YouTube packaging for "${projectName}" from Section 6's breakout/outlier metrics — honest high-CTR titles, hooks, 2D thumbnails, and SEO keywords.`
            : mode === 'audit'
              ? `MISSION: Audit every data gap in "${projectName}", verify core science against primary sources (NASA, ESA, STScI, EHT, arXiv, Nature, ApJ, NASA ADS), separate settled facts from estimates/mysteries, and deliver a pre-recording blueprint.`
              : `MISSION: Turn "${projectName}" into a viral-caliber, factually verified ENGLISH YouTube video script (${targetMeta.targetWords}) in one run. *(1) Viral Winner Lock:* mine Section 6 to compare 3 distinct angles and lock the strongest Title+Thumbnail+Hook+SEO winner. *(2) Full Production Script:* deliver the vivid, human, **70/20/10** 2-file script, SEO, and brief Red Team report.`;

  const formatLabelEn =
    workflow === 'phase1'
      ? 'Long-Form Packaging Picker (Step 1 of 2)'
      : workflow === 'phase2'
        ? 'Long-Form Documentary Script (Step 2 of 2)'
        : mode === 'short'
          ? 'YouTube Short'
          : mode === 'long'
            ? 'Long-Form Documentary'
            : mode === 'titles'
              ? 'Viral Packaging & Titles'
              : 'Research & Fact-Check Audit';
  const anchorLines: string[] = [
    `**EPISODE ANCHOR (READ FIRST — ALL RULES BELOW SERVE THIS STORY):**`,
    `- **Topic:** ${projectName}`,
    `- **Format & Target:** ${formatLabelEn} (${targetMeta.targetWords})`,
  ];
  const anchorBrief = cleanEnLine(episodeAnchor?.brief, 340);
  if (anchorBrief) anchorLines.push(`- **Creator Brief:** ${anchorBrief}`);
  const anchorAngle =
    cleanEnLine(selectedAngle, 280) || cleanEnLine(episodeBriefFallback?.unfairAdvantageAngle, 320);
  if (anchorAngle) anchorLines.push(`- **Winning Angle to Beat Competitors:** ${anchorAngle}`);
  const anchorHook =
    cleanEnLine(phase2Handoff?.openingHook, 260) ||
    cleanEnLine(episodeBriefFallback?.recommendedHooks?.[0], 260);
  if (anchorHook) anchorLines.push(`- **Seed Opening Hook:** ${anchorHook}`);
  const anchorMyth = cleanEnLine(episodeBriefFallback?.commonMisconceptions?.[0], 240);
  if (anchorMyth) anchorLines.push(`- **Key Misconception to Flip:** ${anchorMyth}`);
  if (episodeAnchor?.hasResearchSession) {
    anchorLines.push(
      '- **Research Attached:** Full 4-engine snapshot, claims, URLs & competitor hooks are in **Section 6** — mine them for concrete surprises, numbers, and audience objections.',
    );
  }

  const lines = [
    '# 1. ROLE, MISSION & CREATOR VOICE',
    roleHeadline,
    missionLine,
    '',
    ...anchorLines,
    '',
    `**Selected Voice / Tone — ${toneCfg.id.toUpperCase()} (${toneCfg.enLabel}):**`,
    toneCfg.voiceProfile,
    `**Audience & Scientific Depth Target:** ${depthCfg.enDirective}`,
    `**Tone Guardrail:** ${toneCfg.avoid}`,
    mode === 'long' && workflow !== 'phase1'
      ? 'NO meta-fluff or robotic lectures — hit the target spoken word count cleanly with crisp, ready-to-film writing.'
      : 'NO bloated lectures or filler — output crisp, usable, ready-to-film work.',
  ];

  const angleClean = selectedAngle?.trim();
  if (workflow === 'phase1') {
    lines.push(
      '',
      '**CONTINUITY CONTRACT (PART 1 -> PART 2 HANDOFF):**',
      '- Treat this message as **Part 1 of a single continuous project session**. Read Section 6 carefully, store the best verified facts, breakout video metrics, and SEO keywords in working memory, and present 3 sharp competing packaging options.',
      '- **End your reply with one explicit handoff line** asking the creator: *"Pick Option A, B, or C and paste Phase 2 next — I will carry forward the locked winning angle, verified evidence, SEO keywords, and research directly into your finished 2-file script."*',
    );
  }
  if (workflow === 'phase2') {
    const handoffLines: string[] = [];
    if (angleClean) handoffLines.push(`- **Title / Angle:** ${angleClean}`);
    if (phase2Handoff?.thumbnailText?.trim()) {
      handoffLines.push(`- **Locked Thumbnail Text:** ${phase2Handoff.thumbnailText.trim()}`);
    }
    if (phase2Handoff?.thumbnailVisual?.trim()) {
      handoffLines.push(`- **Locked Thumbnail Visual:** ${phase2Handoff.thumbnailVisual.trim()}`);
    }
    if (phase2Handoff?.openingHook?.trim()) {
      handoffLines.push(`- **Locked 0–5s Spoken Hook:** ${phase2Handoff.openingHook.trim()}`);
    }
    if (phase2Handoff?.openingCode?.trim()) {
      handoffLines.push(`- **Locked CosyVoice Opening Code:** ${phase2Handoff.openingCode.trim()}`);
    }
    lines.push(
      '',
      '**PHASE 1 -> PHASE 2 CONTINUITY (SAME CONVERSATION HANDOFF):**',
      '- If Phase 1 appears earlier in this chat, **preserve its verified research notes, competitor gaps, trend insights, and SEO keyword choices** and build straight on top of them (never waste output re-listing Phase 1 options or repeating Step 1).',
      '- If you are starting in a fresh chat without Phase 1 history, treat Section 6 below + the locked fields below as complete self-contained instructions.',
    );
    if (handoffLines.length > 0) {
      lines.push(
        '',
        '**LOCKED PHASE 1 PACKAGING HANDOFF (BUILD THE ENTIRE SCRIPT AROUND THIS):**',
        ...handoffLines,
        '- **LOCKED WINNER CONTRACT (ZERO RE-PITCHING):** The creator ALREADY selected this winning packaging in Phase 1. **DO NOT** re-pitch Option A/B/C alternatives or silently swap out the locked Title/Angle, Thumbnail Text/Visual, or 0–5s Opening Hook. Write the entire script to pay off this exact promise. *(Only exception: if live primary-source verification uncovers a direct factual error in the locked wording, flag `[LOCKED HANDOFF FACT WARNING]` in your Audit Report and keep the correction minimal.)*',
      );
    }
    if (!angleClean && !phase2Handoff?.openingHook?.trim()) {
      const briefAngle = episodeBriefFallback?.unfairAdvantageAngle?.trim();
      lines.push(
        '',
        '**PHASE 2 HANDOFF FALLBACK WARNING:**',
        briefAngle
          ? `- Neither a locked Title/Angle nor a 0–5s Opening Hook was entered from Phase 1. Anchor the opening promise and narrative arc around the Stage B \`episodeBrief.unfairAdvantageAngle\`: "${briefAngle}".`
          : '- Neither a locked Title/Angle nor a 0–5s Opening Hook was entered from Phase 1. Derive ONE sharp curiosity gap directly from Section 6 verified facts and lock Title, Thumbnail Text, and 0–5s Hook with zero content-word overlap.',
      );
    }
  }

  const focusClean = customFocus?.trim();
  if (focusClean) {
    lines.push('', `**CREATOR PRIORITY / CUSTOM ANGLE:** ${focusClean}`);
  }

  if (hasVoiceCardContent(voiceCard) && voiceCard) {
    lines.push(
      '',
      '**CREATOR VOICE DNA (FEW-SHOT STYLE MATCH — MIRROR THIS RHYTHM, NEVER COPY FACTS):**',
    );
    if (voiceCard.sampleHook.trim()) {
      lines.push(`- *Favorite Hook Style:* "${voiceCard.sampleHook.trim()}"`);
    }
    if (voiceCard.sampleVoice.trim()) {
      lines.push(`- *Natural Spoken Sample:* "${voiceCard.sampleVoice.trim()}"`);
    }
    if (voiceCard.avoidPhrases.trim()) {
      lines.push(`- *Extra Creator-Banned Phrases / Analogies:* ${voiceCard.avoidPhrases.trim()}`);
    }
  }
  return lines.join('\n');
}

function buildIndependentResearchSection(
  requireWebVerification: boolean,
  hasVideos: boolean,
  isManualMode = false,
  workflow: PromptWorkflow = 'single',
  mode: ProjectPromptMode = 'long',
  hasCompletedResearch = false,
): string {
  if (hasCompletedResearch && workflow !== 'phase1' && mode !== 'audit') {
    const compactLines = [
      '# 2. LOCKED RESEARCH EXECUTION & OUTPERFORM BRIEF',
      '**STAGES A & B ARE ALREADY COMPLETE — DO NOT RESTART DISCOVERY.** Mine Section 6 directly (accepted viral benchmarks, audience objections, verified claims, and URLs). Spend your research energy strictly on **(a) double-checking load-bearing numbers, names, dates, and spelling (e.g., proper researcher names)**, **(b) locking a 3-angle packaging tournament (Evidence/Mystery, Counterintuitive Mechanism, Scale/Human Relevance)**, **(c) live-verifying current YouTube SEO, monetization, AI disclosure, and asset-licensing updates** (treat embedded 2025/2026 rules strictly as a starting baseline, NEVER frozen truth), and **(d) writing a vivid, accurate `Show How We Know` script that beats every attached competitor**.',
      requireWebVerification
        ? '**Quick Live Verify:** Confirm exact primary numbers/names (NASA/ESA/JPL/STScI/arXiv) plus current YouTube policy/SEO/licensing updates when browsing is enabled; otherwise flag `[WEB SEARCH UNAVAILABLE]` + `[SEARCH QUERY: ...]` in the Audit Summary.'
        : '',
    ].filter(Boolean);
    return compactLines.join('\n');
  }
  if (workflow === 'phase2') {
    const p2Lines = [
      '# 2. PHASE 2 CONTINUITY, VIRAL VERIFICATION & OUTPERFORM CHECK',
      '**CONTINUE FROM PHASE 1 — DO NOT RESTART DISCOVERY:** Reuse the winning angle, live trend insights, and competitor gaps already found in Phase 1 (and Section 6). Spend your research energy strictly on **(a) verifying exact numbers, mission dates, error bars, and primary NASA/ESA/STScI/arXiv sources** for the locked angle, **(b) sharpening the second-order insight & midpoint reversal**, and **(c) checking any late-breaking YouTube retention, SEO, monetization, AI-disclosure, or licensing shift** (treat static 2025/2026 notes only as a baseline, never final truth).',
      '**Live-Search Current Retention Engineering Best Practices:** Apply up-to-date 0–30s drop-off fixes, open loops, pattern interrupts, and earned ending payoff.',
      '**Hard Rule:** Treat Section 6 as your evidence anchor — mine its audience comments, outlier titles, and verified claims so this script clearly outperforms every attached competitor video without copying a single beat.',
      requireWebVerification
        ? '**Live Search Honesty Rule:** Run live verification on load-bearing claims & numbers plus current YouTube policy/SEO updates when browsing is enabled; otherwise declare `[WEB SEARCH UNAVAILABLE]` and output exact `[SEARCH QUERY: ...]` strings in the Audit Report.'
        : '',
    ].filter(Boolean);
    return p2Lines.join('\n');
  }
  if (mode === 'short') {
    return [
      '# 2. VIRAL SUB-TOPIC LOCK & FAST VERIFICATION (SHORTS)',
      '**AI-OWNED TOPIC SELECTION (EVEN FROM A BROAD SEED):** If the creator gave a broad topic (like "Black Holes" or "The Sun"), **DO NOT make a generic "3 facts" Short.** Mine Section 6 (`views`, `viewsPerDay`, `viewsPerSub`, `relativeToMedian`, `outlierRatio`, `Top Comments`) to pick the **single sharpest paradox, anomaly, or counterintuitive visual fact** with proven viewer demand and zero competitor fatigue.',
      requireWebVerification
        ? '**Fast Live Check:** Verify the core number/mechanism against a primary source (NASA, ESA, STScI, arXiv, Nature, ApJ) AND live-check current YouTube Shorts SEO, YPP/Altered-Content disclosure, and ESA/ESA-Webb commercial licensing updates (never rely on frozen rules). If browsing is disabled, flag `[WEB SEARCH UNAVAILABLE]` + `[SEARCH QUERY: ...]`.'
        : '**Deep Verification Check:** Anchor the core mechanism strictly to verified primary science and flag any uncertain claim `[NEEDS VERIFICATION]`.',
      '**Live-Search Current Retention Engineering Best Practices:** Optimize the first 1.5 seconds visually and verbally, insert a micro-twist near 40–60%, and close with a grammatically seamless loop back into line 1.',
    ].join('\n');
  }
  const lines = [
    '# 2. AI-OWNED VIRAL TOPIC SELECTION, DEEP RESEARCH & OUTPERFORM PROTOCOL',
    '**PRIME ANCHOR:** Every piece of research, every trend lookup, and every packaging formula exists **SOLELY to serve Master Reference 1 (Channel Identity V2.1)** — *investigative, cinematic, curiosity-led Space Science Entertainment* — NOT dry academic lectures and NOT generic YouTube checklists.',
    '**YOU OWN THE VIRAL SUB-TOPIC (NEVER BLAME A BROAD SEED):** If the creator gave a broad topic (e.g., *"Black Holes"*, *"The Sun"*, *"Exoplanets"*), **your #1 job is turning it into a high-CTR, breakout-caliber sub-topic** — NOT writing *"Black Holes 101"*. Explicitly compare **3 distinct candidate angles** mined directly from Section 6 metrics (`views`, `viewsPerDay`, `viewsPerSub`, `relativeToMedian`, `outlierRatio`, `winningTitleWords`, descriptions, tags, and real audience comment objections) against 5 gates: **(1) Proven Breakout Demand, (2) Curiosity Paradox / Click Tension, (3) Competitor White-Space, (4) Primary Science Strength, (5) Channel Identity V2.1 Fit**. Reject predictable textbook angles immediately.',
    isManualMode
      ? '**THE NON-NEGOTIABLE STANDARD:** If a creator could produce this exact title, angle, hook, and script in 20 minutes by skimming Wikipedia or surface-level YouTube summaries, **you have failed.**'
      : '**THE NON-NEGOTIABLE STANDARD:** If a creator could produce this exact title, angle, hook, and script in 20 minutes by watching the attached reference videos, **you have failed.**',
    isManualMode
      ? 'This is a **MANUAL TOPIC BRIEF** (no pre-attached app research engines). Conduct the full research and winning sub-topic discovery independently using authoritative primary sources.'
      : 'Treat the attached Project Data Packet as a **high-leverage intelligence seed** — mine every breakout signal inside it, then push deeper via live primary sources.',
    '',
    requireWebVerification
      ? '**5 Mandatory Independent Research Tracks (LIVE WEB SEARCH FIRST):**'
      : '**5 Mandatory Strategic Differentiation Tracks (Use Deep Domain Synthesis + Flag Live Checks):**',
    isManualMode
      ? '1. **Deep Primary-Source Research From Scratch:**'
      : '1. **Exploit the App Brain Synthesis + Go Deeper on Primary Science:**',
    ...(isManualMode
      ? [
          '   - Build the factual spine strictly from primary space-science sources: peer-reviewed papers, NASA, ESA, STScI, EHT, CERN, arXiv, Nature, and ApJ.',
        ]
      : [
          '   - Start with the **App Brain Cross-Engine Synthesis** in Section 6 (Format Verdict, Convergence Signals, Proven Hook Words, Competitor Opening Hooks, and Viewer Questions from comments). Exploit uncovered News-vs-YouTube gaps and answer real comment objections directly in the story.',
          '   - Independently investigate peer-reviewed papers, NASA/ESA/STScI/EHT/CERN/arXiv releases, updated measurements, dissenting hypotheses, physical paradoxes, and lesser-known insights that surface-level explainers miss.',
        ]),
    '   - Hunt for the *second-order insight* — the "wait, almost nobody realizes *this* part" revelation that makes viewers stop, rethink, and share.',
    '2. **Live-Search CURRENT Viral Packaging & Scenario Patterns (Because This App Works Offline):**',
    '   - The app cannot track daily YouTube trend shifts itself. **Actively search what title structures, thumbnail visual tensions, hook openings, and narrative/scenario styles are outperforming right now in English space-science entertainment YouTube.**',
    '   - Adapt only patterns that fit our Channel Identity (curiosity + cinematic wonder + honesty — zero deceptive clickbait or breathless hype).',
    '3. **Live-Search Current Retention Engineering Best Practices:**',
    '   - Do NOT rely solely on static offline rules. **Search current YouTube retention findings** (0–30s drop-off fixes, open loops, pattern-interrupt cadence, midpoint perspective flips, ending payoff vs. bounce) and apply them cleanly to this specific episode.',
    '4. **Competitor White-Space & Outperform Audit:**',
    hasVideos
      ? '   - Compare the attached reference videos or creator-supplied benchmark URLs (titles, dates, metrics, extracted 0–20s hooks, and chapters) against what curious viewers still crave. Explicitly pinpoint: *(a) what is outdated or oversimplified*, *(b) what angle competitors rushed or missed*, and *(c) the single sharpest **Unfair Advantage Angle** that beats them without copying a single beat*.'
      : '   - Map out the predictable video most channels make on this topic, explicitly reject that generic outline, and build a sharper **Unfair Advantage Angle** driven by a concrete paradox, fresh evidence, or surprising scale shift.',
    '5. **Live-Search CURRENT YouTube SEO, Monetization, AI-Disclosure & Licensing Rules (Zero Static Assumptions):**',
    '   - Platform SEO signals, YPP enforcement (**Inauthentic Content**), **Altered / Synthetic Content** Studio disclosure, **EDSA** ad-suitability, AI writing/voice detection, and **ESA `CC BY-SA 3.0 IGO` / ESA-Webb `CC BY 4.0` / external TTS-music licensing** change continuously. Treat the 2025/2026 notes in Sections 4–5 **strictly as a starting historical baseline — NEVER as fixed final rules**. Actively search live official docs right now and apply/report the newest verified policy.',
  ];

  if (requireWebVerification) {
    lines.push(
      '',
      '**Live Search Honesty Rule (Serving Channel Identity):** Run actual live web searches tailored to an investigative space-science entertainment channel whenever browsing/search is enabled, and cite confirmed sources. If your environment has NO live web search, declare `[WEB SEARCH UNAVAILABLE]` at the top of your Audit Summary Report and provide exact `[SEARCH QUERY: ...]` strings for every trend, retention, SEO, and primary-science check the creator must run.',
    );
  }
  return lines.join('\n');
}

function buildHumanEnglishAndViralRules(
  mode: ProjectPromptMode,
  includeCosyVoicePlan: boolean,
  workflow: PromptWorkflow = 'single',
  targetLength?: PromptTargetLength,
): string {
  if (workflow === 'phase1') {
    return [
      '# 3. PACKAGING VOICE & HOOK RULES (PHASE 1 — CONCISE)',
      '- **100% Native Spoken English & ZERO Image Embeds:** English only (zero `![...](...)` embeds).',
      '- **Human-First Packaging (Zero `WP:AISIGNS` Slop):** Sharp, concrete phrasing — BAN clichés (*"delve/unlock/game-changer/mind-blowing"*), puffery (*"pivotal/testament/quietly reshaped"*), **negative parallelisms** (*"not just X, but Y"*), **"Stack of No’s"**, **Rule-of-Three** stacks, and trailer aphorisms.',
      '- **Zero Content-Word Overlap:** Title (`<60` chars, keyword in first 3–5 words), Thumbnail Text (`2–4` words), and 0–5s Hook target ONE curiosity gap using *different* words.',
      '- **YouTube Inauthentic Content Gate:** Original investigative angle (fails noun-swap test); never promise proof/aliens on debated claims.',
    ].join('\n');
  }
  const sharedThresholds = buildSharedExactConstraintsText();
  const lines = [
    '# 3. NATURAL HUMAN-VOICE & RETENTION RULES',
    "- **70 / 20 / 10 SPACE SCIENCE ENTERTAINMENT BALANCE:** **70%** vivid story, sensory scale contrast, human stakes, open loops, and `BUT / THEREFORE` momentum · **20%** simple, visual **`Show How We Know`** (max **1** heavy statistic/sigma/catalog ID per ~60s; never dump textbook jargon) · **10%** epistemic honesty (`What We Know / What It Means / What We Still Don't Know`), dry earned wit (when tone-appropriate — zero forced jokes), and one natural next-question binge bridge.",
    '- **TRUTH-BACKED DRAMA — NEVER TIMID PROSE:** Honesty governs *what you claim*, NOT *how vividly you write*. Put the viewer inside a physical scene, mission moment, or stark number contrast BEFORE explaining the physics.',
    '- **100% Native Spoken English & ZERO Image Embeds:** English only (zero Persian, zero `![...](...)`). Natural contractions, specific verbs, concrete imagery, earned dry wit (never in tragic beats), zero fake hype.',
    '- **Cold-Open Calibration:** *WEAK:* "For decades, scientists have studied Venus, a planet with extreme conditions. We will delve into why missions struggle there." → *GOOD:* "A titanium hull dropped through clouds of sulfuric acid in 1982. It took color photos from the surface, then had roughly two hours before the sky crushed and cooked it dead. The surprise is what gave out first."',
    '- **BANNED AI vocabulary & clichés (`WP:AISIGNS`):** Cut *"delve", "tapestry", "testament to", "embark on a journey", "unlock the secrets", "vast expanse", "mind-boggling", "buckle up", "let\'s dive in", "game-changer", "realm", "symphony", "cosmic dance", "breathtaking", "jaw-dropping", "paradigm shift", "unravel", "enigmatic", "furthermore", "moreover", "additionally", "consequently", "in conclusion", "here\'s the kicker", "think about that for a second", "in a world where", "what if I told you", "brace yourself", "Let that sink in", "And that changes everything"* (*swap* → *"that number needs one important footnote"* / *"that is where the next mystery begins."*), negative parallelisms (*"not just X, but Y"*), **"Stack of No\'s"**, **Rule-of-Three** stacks, and puffery (*"pivotal role", "enduring legacy"*).',
    '- **No Bow-Tie Paragraph Closers, No False Agency & No Inflated `-ing` Tails:** No neat summaries on >45% of paragraphs; name the team/telescope/mechanism (never *"the data refuses"*); end on the fact (no *", highlighting..."*).',
    '- **Hard Em-Dash Cap, Repetition Check & No Mic-Drop Slop / No Staging, Hollow Pivots, or Vague Attributions:** Mix 3–6 word beats beside 15–22 word sentences (rare clause `<=30`w); max **2 em-dashes (`—`) per ~500w**; zero absolutes (*"100% certain", "definitely aliens"*).',
    includeCosyVoicePlan
      ? '- **AI VOICEOVER (TTS) NARRATION READINESS:** Follow **Master Reference 2** verbatim (CosyVoice 3 `Speaker: Mohsen`, breath groups, spell out symbols/units/acronyms phonetically, zero `[PAUSE]`, `**`, `#`, bullets, URLs, `"um"`/`"uh"`, or `(...)`).'
      : '- **AI VOICEOVER (TTS) NARRATION READINESS:** 100% speakable plain text — zero raw symbols (`~`, `10^`, `km/s`, `%`, `vs.`), `**`, `#`, bullets, URLs, `"um"`/`"uh"`, or `(...)`.',
    sharedThresholds,
    '- **Mandatory 2-Pass Internal Rewrite + 50-Point Rubric:** *Pass A:* vivid scene-first momentum. *Pass B:* strip AI fingerprints + score 1–10 on **Directness, Burstiness/Rhythm, Trust, Authenticity, TTS Speakability**. If **below 40/50** (target **45+/50**), rewrite before Red Team. Output ONLY Pass B.',
  ];

  if (mode === 'long' || mode === 'short') {
    lines.push(
      '- **Retention & Viral Escalation (`BUT / THEREFORE`, NEVER `AND THEN`):** Connect every beat with **conflict (`BUT`)** or **consequence (`THEREFORE`)**, placing one tangible sensory/human stake or scale shift inside each beat.',
      mode === 'short'
        ? '  - **0–2s Scroll-Stop Hook:** Open mid-action or on a counterintuitive visual fact (zero greeting). **Micro-rehook every 8–12s.** **Seamless Loop Ending:** final clause snaps grammatically back into line 1 (NO "like & subscribe" CTA).'
        : "  - **0–30s Escalation Rule:** **0–5s** observation/contradiction (confirm Title+Thumb using *different* words, zero greeting) → **5–15s** concrete visual cue or evidence hint → **15–30s** stakes and central question. **Narrative Rhythm (V2.1):** weave evidence into story momentum (never stall the narrative or drop caveats needed for accuracy), re-hook every **60–90s**, allow **subtle, earned humor only when appropriate (NO fixed joke quota)**, include **1 genuine midpoint reveal** where facts support it, and close with `What We Know / What It Means / What We Still Don't Know` + ONE related-video bridge.",
      '- **Positive Viral Engineering & Retention Blueprint:**',
      ...(mode === 'short'
        ? [
            targetLength === '30-45s'
              ? '  - **Active Short Beat Map (`30-45s`):** **75–115 words** (0–3s Hook 12–18w → Escalation 30–48w → Twist 22–32w → Loop 10–16w).'
              : '  - **Active Short Beat Map (`45-60s`):** **115–155 words** (0–3s Hook 14–20w → Evidence 45–60w → Re-Hook 38–50w → Loop 16–24w).',
            "  - **2D Visual–Audio Co-Design + Epistemic Tagging (NON-SPOKEN):** Tag `[OBSERVED IMAGE] | [MEASURED DATA] | [MODEL / SIMULATION] | [ARTIST'S CONCEPT]` inside Director/Visual Cue columns ONLY (NEVER in spoken narration or `Text to synthesize:`).",
          ]
        : [
            targetLength === '8-10m'
              ? '  - **Active Act Beat Map (`8-10m`):** **1,200–1,550w** (Act 1: 120–160w → Act 2: 320–420w → Act 3: 360–460w → Act 4: 260–340w → Act 5: 140–170w).'
              : targetLength === '18-25m'
                ? '  - **Active Act Beat Map (`18-25m`):** **2,700–3,800w** (Act 1: 220–300w → Act 2: 680–950w → Act 3: 820–1,150w → Act 4: 660–920w → Act 5: 320–480w).'
                : '  - **Active Act Beat Map (`12-15m`):** **1,800–2,300w** (Act 1: 160–210w → Act 2: 450–580w → Act 3: 540–690w → Act 4: 430–560w → Act 5: 220–260w).',
            "  - **2D Visual–Audio Co-Design + Epistemic Tagging (NON-SPOKEN):** Pair each section with Cavalry/Natron 2D visual + sound shift; tag overlays `[OBSERVED IMAGE] | [MEASURED DATA] | [MODEL / SIMULATION] | [ARTIST'S CONCEPT]` — NEVER inside spoken narration (`clean_tts_script.txt` or `Text to synthesize:`).",
          ]),
      includeCosyVoicePlan
        ? '  - **Strict File Separation:** Packaging/A–Q/SEO belong in **`cosyvoice_production_script.txt`**; Director/SFX/overlays stay in the chat Cue Map; **`clean_tts_script.txt`** is PURE spoken narration ONLY.'
        : '  - **Strict File Separation:** Keep visual cues, titles, thumbnails, tags, and descriptions OUT of **`clean_tts_script.txt`**.',
    );
  }
  if (mode === 'titles' || mode === 'long') {
    lines.push(
      '- **Viral Packaging Synergy:** Title + Thumbnail Visual/Text + 0–5s Hook lock onto ONE honest curiosity gap using *different* words (zero verbatim duplication).',
    );
  }
  return lines.join('\n');
}

function buildFactCheckAndSafetyRules(
  audit: ProjectDataAudit,
  requireWebVerification: boolean,
  workflow: PromptWorkflow = 'single',
  mode: ProjectPromptMode = 'long',
): string {
  if (workflow === 'phase1') {
    const p1Lines = [
      '# 4. PACKAGING FACT-SAFETY, SEO & ANTI-HALLUCINATION GATE (PHASE 1)',
      '- **Evidence Honesty:** Classify key numbers/claims as `[PACKET]`, `[VERIFIED]`, `[ESTIMATE / DEBATED]`, or `[NEEDS VERIFICATION]`. Never invent metrics, dates, quotes, paper titles, or URLs.',
      '- **URL Allowlist Rule:** Cite a `https://...` URL ONLY if it appears under Section 6’s **Local Verified Snapshot URLs** / **Verified URL Allowlist** or was just verified via live web search. Otherwise write `[SEARCH QUERY: ...]`.',
      '- **Live SEO & Policy Hygiene (Zero Frozen Rules):** Keep Titles `<60` chars (keyword in first 3–5 words), avoid deceptive clickbait, AND live-search current YouTube packaging/SEO, **Inauthentic Content**, and **Altered / Synthetic Content** Studio updates rather than trusting static rules; flag `[WEB SEARCH UNAVAILABLE]` if browsing is disabled.',
    ];
    if (!audit.isManualMode && audit.gaps.some((g) => !g.resolved)) {
      p1Lines.push('', '**Known Data Gaps Automatically Detected:**');
      for (const gap of audit.gaps.filter((g) => !g.resolved)) {
        p1Lines.push(`- [ ] ${gap.promptNoteEn}`);
      }
    }
    return p1Lines.join('\n');
  }
  const lines = [
    '# 4. MULTI-STAGE FACT-CHECK, LIVE-VERIFIED YOUTUBE POLICY, SEO & RED TEAM GATE',
    "The creator's channel monetization, reach, and trust depend on scientific accuracy, up-to-date live-verified YouTube compliance, and honest high-CTR execution.",
    '',
    '**Evidence Classification (REQUIRED):**',
    '- **[PACKET]** = Directly stated inside the attached project data below.',
    '- **[VERIFIED]** = Confirmed by primary institutional/peer-reviewed science (institution/telescope/paper + year — e.g., NASA, ESA, STScI, EHT, CERN, arXiv, Nature, ApJ, NASA ADS).',
    '- **[ESTIMATE / DEBATED]** = Measurements with large error bars, model-dependent estimates, or active research debates — ALWAYS hedge naturally (*"estimates suggest"*, *"roughly"*, *"one widely cited calculation"*).',
    '- **[NEEDS VERIFICATION]** = Any claim, number, date, transcript line, or quote NOT yet confirmed. NEVER hide uncertainty — flag it explicitly!',
    '',
    '**Hard Anti-Hallucination & ZERO Fake Links Rules:**',
    '- **NEVER fabricate or guess URLs, DOIs, arXiv IDs, journal volume/page numbers, paper titles, author names, or quotes.**',
    '- **Link Allowlist Rule:** Output a `https://...` URL **ONLY** if **(a)** it appears verbatim in Section 6’s **Local Verified Snapshot URLs / Verified URL Allowlist**, OR **(b)** you actually retrieved and verified it via live web search right now. Otherwise write `[SEARCH QUERY: exact NASA / ESA / STScI / arXiv search terms]`.',
    '- NEVER pretend to quote reference YouTube videos whose transcripts are not attached.',
    '',
    '**4 Mandatory Verification Passes Before Finalizing:**',
    '1. *Numbers, Dates, Units & Physics Pass (Black Holes Are Just ONE Example):* Re-verify **every** number, date, distance, mass, velocity, temperature, energy, period, wavelength, equation, unit (`solar masses`, `pc`, `AU`, `K`, `ly`), and step — e.g., diameter vs. radius ($d = 2r_s$), **candidates vs. confirmed**, **projected vs. bound**, **error bars**, **redshifts/lookback time**, and **model assumptions vs. direct data**.',
    '2. *YouTube Monetization, Policy & Licensing Pass (Baseline Reference — Verify Current Live Updates First):* Enforce Master Ref 1 §12 AND **live-check official docs right now** so stale assumptions never slip through — **Inauthentic Content** (original insight + noun-swap proof), **Altered / Synthetic Content** disclosure (`YES` for realistic AI scenes, altered footage, simulated real-person speech, or prominent AI-generated music; `NO` for stylized 2D + own-voice clone alone — live-verify current Studio policy), **EDSA** framing, **ESA `CC BY-SA 3.0 IGO`** commercial/adaptation limits (unless written permission exists), **ESA/Webb `CC BY 4.0`** visible on-screen/end-credit attribution, and external AI voice/music commercial plan checks.',
    mode === 'short'
      ? '3. *2025/2026 Official YouTube SEO Hierarchy (Shorts-Tuned Baseline — Verify Live Shifts First):* **Spoken first 3s** carries core topic keyword → **Title `<55` chars** (hook + clarity, keyword upfront) → **Short Description** (1–2 punchy sentences + primary source) → **3–5 Hashtags** (`#shorts` only if natural; never >60). Apply any newer Shorts discovery/metadata updates found via live search.'
      : '3. *2025/2026 Official YouTube SEO Hierarchy (Starting Baseline — Verify Live Shifts First):* **Spoken Transcript/CC** (keyword in first 30–60s) > **Title `<60` chars** (keyword first 3–5 words) > **Description** (keyword first 100–150 chars, 200–250w human summary, sources + credits, optional `00:00` chapters when helpful for navigation — synced 1:1 to spoken timestamps) > **3–5 Tags** (disambiguation) > **3–5 Hashtags** (never >60). **CTR + Retention** decide ranking — apply any newer discovery/SEO updates found via live search.',
    '4. *Brutal Red Team Self-Attack Loop (DO NOT SKIP):*',
    '   - Attack your draft like a **hostile senior YouTube strategist** across 10 scores (1–10): **(a) Topic Strength, (b) Trend Freshness, (c) Storytelling Arc, (d) Thumbnail Tension, (e) Title CTR, (f) 0–5s Hook Hold, (g) Up-to-Date SEO, (h) Tags/Hashtags Hygiene, (i) Competitor Outperform, (j) Fact/Policy Safety.**',
    '   - Rewrite anything **<8.5/10** internally BEFORE delivering. Keep the reported summary brief inside the chat Audit Report.',
  ];

  if (requireWebVerification) {
    lines.push(
      '',
      '**WEB SEARCH & LIVE CHECK (MANDATORY WHEN ENABLED):**',
      '- Actively search primary science sources (NASA, ESA, STScI, EHT, CERN, arXiv, Nature, ApJ, NASA ADS) PLUS **latest current** YouTube **Inauthentic Content** / **Altered / Synthetic Content** disclosure / **EDSA** / SEO / AI-detection / **ESA & commercial voice licensing** updates BEFORE writing final files — never treat historical 2025/2026 guidance as frozen law.',
      '- If web search is **NOT** available in your environment, declare `[WEB SEARCH UNAVAILABLE]` at the top of your Audit Summary Report and mark items needing live verification as `[NEEDS VERIFICATION]`.',
    );
  }

  if (!audit.isManualMode && audit.gaps.some((g) => !g.resolved)) {
    lines.push('', '**Known Data Gaps Automatically Detected in This Project:**');
    for (const gap of audit.gaps) {
      lines.push(`- ${gap.resolved ? '[x]' : '[ ]'} ${gap.promptNoteEn}`);
    }
  } else if (audit.isManualMode) {
    lines.push(
      '',
      '**Manual Topic-Only Note:** No internal app research packet is attached. Verify every specific number, mission date, and paper claim independently via live search or flag `[NEEDS VERIFICATION]`.',
    );
  }
  return lines.join('\n');
}

function buildEnglishOutputContract(
  mode: ProjectPromptMode,
  targetMeta: { label: string; targetWords: string },
  matchedGlossary: GlossaryEntry[],
  workflow: PromptWorkflow = 'single',
  includeCosyVoicePlan = true,
  targetLength?: PromptTargetLength,
): string {
  const runtimeExample =
    mode === 'short'
      ? targetLength === '30-45s'
        ? 'e.g., 95w ≈ `00:38`'
        : 'e.g., 135w ≈ `00:53`'
      : targetLength === '8-10m'
        ? 'e.g., 1,350w ≈ `08:53`'
        : targetLength === '18-25m'
          ? 'e.g., 3,250w ≈ `21:23`'
          : 'e.g., 2,050w ≈ `13:29`';
  const twoFileSpec = includeCosyVoicePlan
    ? [
        '**EXACT 2-FILE FINAL DELIVERY CONTRACT (FILE-ONLY — ZERO CHAT BLOAT):**',
        '- **Anti-Compression Rule:** Spend 85%+ of your output quality on **the two files** — never rush Acts 3–5, flatten the climax, or truncate the ending to save space.',
        '- Attach **EXACTLY TWO downloadable UTF-8 `.txt` files** (do NOT paste full scripts inline in chat):',
        '  1. **`cosyvoice_production_script.txt` — PRIMARY MASTER PRODUCTION REFERENCE** (3-part layout):',
        mode === 'short'
          ? '     - **TOP (Packaging & Recommendations):** 3 Short Titles (`<55` chars), 0–3s Opening Frame, Hook line.'
          : '     - **TOP (Packaging & Recommendations):** Winning Title + 2 A/B Titles (`<60` chars, keyword first 3–5 words), Thumbnail Visual (**independent 2D Scientific Animation / real NASA-ESA visual** — one clear uncluttered idea/question, **NO fixed brand hex locked before final design**, zero competitor copying) + 2–4 Word Text (zero title overlap), 0–5s Hook, and realistic runtime at **~152 WPM**.',
        `     - **BODY (Timed Narration + CosyVoice A–Q):** \`00:00\`-to-end semantic sections calibrated strictly from **cumulative spoken words ÷ 152 WPM** (${runtimeExample}; zero guessed timestamps, zero drift vs. actual audio length). Each block:\n       \`[00:00–00:45] | Section: Hook | Code: [COSYVOICE X] | Speaker: Mohsen | Speed: 1.00x\`\n       \`Instruction: <ONE FULL verbatim A–Q Instruction — never letter alone>\`\n       \`Text to synthesize: <exact verbatim spoken text matching File 2 — ZERO [PAUSE]>\``,
        mode === 'short'
          ? '     - **BOTTOM (Shorts SEO + Policy/License Card):** 1–2 punchy description lines + primary source credit + 3–5 hashtags + concise checks (`AI Disclosure: YES/NO (live-verified)`, `ESA CC BY-SA 3.0 IGO & ESA/Webb CC BY 4.0 check`, `Pre-Upload Checks: current Shorts SEO/YPP check · external voice/music commercial license`).'
          : '     - **BOTTOM (SEO + Compact Production Card):** Description (200–250w, keyword first 150 chars) + optional `00:00` Chapters (identical to BODY cumulative-word 152 WPM timestamps when used for navigation) + primary source credits + `Tags:` (3–5) + `Hashtags:` (3–5) + **Compact Production Card** (`AI Disclosure: YES/NO + reason (live-verified)`, `Evidence Labels: OBSERVED / MEASURED / MODEL / ARTIST CONCEPT`, `ESA/Webb CC BY 4.0 & ESA CC BY-SA 3.0 IGO check`, `Asset & License Log`, `Pre-Upload Checks: native English media reviewer check · 10–15 min continuous voice test · external AI voice/music commercial license · Natron 2.5.0 export check`).',
        '  2. **`clean_tts_script.txt` — PURE SPOKEN ENGLISH NARRATION ONLY** (zero timestamps, titles, markdown, URLs, tags, brackets, `[PAUSE]`, or parentheses; sparse `[breath]`, earned `[laughter]`, or balanced `<strong>` allowed ONLY for CosyVoice 3 — keep completely tag-free if reusing with other TTS engines).',
        `- Fallback **ONLY** if downloadable files are unsupported: wrap File 1 once in \`${OUTPUT_DELIMITERS.cosyTimedScriptStart}\` / \`${OUTPUT_DELIMITERS.cosyTimedScriptEnd}\` and File 2 once in \`${OUTPUT_DELIMITERS.cleanScriptStart}\` / \`${OUTPUT_DELIMITERS.cleanScriptEnd}\` (**never both files AND inline text**).`,
        "- **Plus in Chat (Concise Audit Summary Report ONLY):** web-search status (science + live policy/SEO/licensing updates checked), key claims vs. `[NEEDS VERIFICATION]`, 10-dimension Red Team scores, live-verified YouTube policy/disclosure & ESA `CC BY-SA 3.0 IGO` / ESA-Webb `CC BY 4.0` verdict, and compact 2D Visual Cue Map (`[OBSERVED IMAGE] | [MEASURED DATA] | [MODEL / SIMULATION] | [ARTIST'S CONCEPT]`).",
      ].join('\n')
    : [
        '**FILE-ONLY DELIVERY (ZERO CHAT BLOAT):**',
        '- Attach **ONE downloadable UTF-8 `.txt` file (`clean_tts_script.txt`) ONLY** — PURE spoken English narration only (zero timestamps, titles, thumbnails, descriptions, tags/hashtags, markdown, URLs, brackets, `[PAUSE]`).',
        `- Fallback **ONLY** if file downloads are unsupported: output once in \`${OUTPUT_DELIMITERS.cleanScriptStart}\` ... \`${OUTPUT_DELIMITERS.cleanScriptEnd}\` (never both file AND inline text!).`,
        '- In chat, provide a concise **Audit & Suggestions Summary Report** (packaging, live-verified SEO, Red Team scores, fact/policy/license checks, and 2D Visual Cue Map).',
      ].join('\n');

  const chatScriptPointer = includeCosyVoicePlan
    ? `*(Deliver scripts ONLY inside \`cosyvoice_production_script.txt\` [Top Packaging → Body Timed Script → Bottom SEO] and \`clean_tts_script.txt\` [PURE spoken narration ONLY, ${targetMeta.targetWords}]. Do NOT echo full scripts in chat.)*`
    : `*(Deliver script ONLY inside \`clean_tts_script.txt\` [${targetMeta.targetWords}]. Do NOT echo full script in chat.)*`;

  const deliverables = (() => {
    if (workflow === 'phase1') {
      return [
        '**ULTRA-CRISP OUTPUT RULE (PART 1 OF 2 — CONNECTED TO PHASE 2):** Keep the chat reply tight (~550 words max) so the creator can pick ONE winning direction immediately. ZERO full script yet, **NO markdown image embeds (`![...](...)`)**.',
        '',
        OUTPUT_DELIMITERS.packagingStart,
        '1. **Channel-Identity Fit + Breakout Data Note (3 lines max)** — cite exact top metrics from Section 6 (`views`, `viewsPerDay`, `viewsPerSub`, `relativeToMedian`, `outlierRatio`, or top comment question) + live trend & current SEO/policy shift note (or `[WEB SEARCH UNAVAILABLE]`).',
        '2. **3 Red-Teamed Viral Sub-Topic & Packaging Triangles** (Option A, B, C — each built on a DIFFERENT curiosity paradox extracted from the evidence; ZERO generic "101" summaries):',
        '   - **Title** (`<60` chars, primary keyword in first 3–5 words, honest CTR phrasing)',
        '   - **Thumbnail Text** (2–4 punchy words — **ZERO content-word overlap with Title**)',
        '   - **Thumbnail Visual** (1 plain-text 2D-friendly line: foreground + background tension)',
        '   - **0–5s Spoken Hook** (exact first 1–2 sentences confirming the promise + opening a fresh question)',
        '   - **Primary SEO Keyword + 3 Seed Tags** (disambiguation only — carried directly into Phase 2)',
        '   - **Evidence Backing (1 line)** (why Section 6 metrics/gaps prove viewers will click this angle over competitors)',
        '   - **Red Team Scores (1–10):** Demand / Curiosity / Clarity / Trend Fit / SEO / Fact-Safety',
        '3. **#1 Pick + 1-Line Reason** + compact `[SEARCH QUERY: ...]` list if live search was unavailable.',
        '4. **Required Handoff Closing Line:** End with: *"Reply with A, B, or C and paste Phase 2 next — I will carry forward the locked winning angle, verified evidence, SEO keywords, and research directly into your finished 2-file production script."*',
        OUTPUT_DELIMITERS.packagingEnd,
      ].join('\n');
    }
    if (workflow === 'phase2') {
      return [
        twoFileSpec,
        '',
        '**PURE-SCRIPT RULE (STEP 2 OF 2):** Spend **90%+ of your effort on the downloadable files.** Keep the chat Audit & Suggestions Summary Report ultra-compact — **NO duplicate full scripts in chat, NO markdown image embeds (`![...](...)`)**.',
        '',
        chatScriptPointer,
        '',
        OUTPUT_DELIMITERS.directorScriptStart,
        `- Compact **2D Visual Cue Map**: \`Section | [B-ROLL] / 2D Cavalry-Natron visual | [EVIDENCE OVERLAY] | [SFX] / [MUSIC SHIFT]\`.`,
        OUTPUT_DELIMITERS.directorScriptEnd,
        '',
        OUTPUT_DELIMITERS.researchSourcesStart,
        '- **Concise Audit & Suggestions Summary Report:** Red Team scores (10 dimensions), Claim–Evidence Ledger (max 6 key rows + ESA `CC BY-SA 3.0 IGO` / ESA-Webb `CC BY 4.0` license check), live-verified YouTube policy verdict (baseline 2025/2026 + any live shifts: Inauthentic Content, Altered/Synthetic Content YES/NO, EDSA, SEO), 1 pinned comment, and live search status.',
        OUTPUT_DELIMITERS.researchSourcesEnd,
      ].join('\n');
    }
    if (mode === 'short') {
      return [
        twoFileSpec,
        '',
        chatScriptPointer,
        '',
        OUTPUT_DELIMITERS.packagingStart,
        '- **3 Viral Short Titles** (`<55` chars, Red Team scored) + **0–3s Opening Frame** + **Pinned Comment Debate Trigger**.',
        OUTPUT_DELIMITERS.packagingEnd,
        '',
        OUTPUT_DELIMITERS.directorScriptStart,
        '- Beat-by-beat 2–4s visual cues (`[B-ROLL]`, `[ON-SCREEN TEXT]`, `[SFX]`, `[EVIDENCE OVERLAY]`).',
        OUTPUT_DELIMITERS.directorScriptEnd,
        '',
        OUTPUT_DELIMITERS.researchSourcesStart,
        '- **Concise Audit & Suggestions Summary Report:** Web-search status (science + live policy/SEO updates), Claim–Evidence & License Table (`ESA CC BY-SA 3.0 IGO` & `ESA/Webb CC BY 4.0`), Red Team scores (10 dimensions), live-verified YouTube policy/disclosure verdict (2025/2026 baseline + live shifts), and short `[ ]`/`[x]` checklist.',
        OUTPUT_DELIMITERS.researchSourcesEnd,
      ].join('\n');
    }
    if (mode === 'titles') {
      return [
        OUTPUT_DELIMITERS.packagingStart,
        '1. **Live Trend & Competitor Outperform Brief** — current space-science entertainment packaging trends (live search) + Section 6 benchmarks/gaps + our #1 Unfair Advantage Angle.',
        '2. **15 High-CTR English Titles** (`<60` chars, keyword in first 3–5 words) across 5 archetypes (3 each): Curiosity Paradox, Scale/Extreme Contrast, Myth-Busting, Discovery Angle, Human/Consequence Angle — scored 1–10 on Curiosity, Clarity, Trend Fit, SEO, Fact-Safety.',
        '3. **5 Distinct 2D-Friendly Thumbnail Blueprints** (Foreground / Background Contrast / Visual Tension / 2–4 Overlay Words with zero overlap with Title).',
        '4. **6 Spoken Cold-Open Hooks (First 10–15s)** in natural conversational English (with `[EVIDENCE OVERLAY]` cue).',
        '5. **Top 3 Complete A/B Test Combos (Title + Thumbnail + 0–5s Hook + 3–5 Tags + 3–5 Hashtags)** ranked #1, #2, #3 after Red Team self-attack.',
        OUTPUT_DELIMITERS.packagingEnd,
        '',
        OUTPUT_DELIMITERS.researchSourcesStart,
        '6. **Concise Audit & Suggestions Summary Report:** Red Team scores, live-verified YouTube SEO, Inauthentic Content, Altered/Synthetic Content disclosure, EDSA, & `ESA CC BY-SA 3.0 IGO` / `ESA/Webb CC BY 4.0` checks, Source & Link Table, live web-search status, and `[ ]`/`[x]` checklist.',
        OUTPUT_DELIMITERS.researchSourcesEnd,
      ].join('\n');
    }
    if (mode === 'audit') {
      return [
        OUTPUT_DELIMITERS.researchSourcesStart,
        '1. **Executive Data-Gap & Cross-Engine Verdict** — exact strengths, App Brain signals, data limits, and missing evidence.',
        '2. **Deep Primary-Source Research Dossier (Beyond Packet)** — NASA/ESA/STScI/EHT/CERN/arXiv/Nature/ApJ missions, measurements, error bars, dissenting hypotheses, and exact `[SEARCH QUERY: ...]` lookups.',
        '3. **Competitor Outperform Matrix** — `Attached Ref / Competitor Hook | What Is Stale, Missing, or Oversimplified | Our Unfair Advantage Angle`.',
        '4. **Claim–Evidence & License Ledger** — `Claim/Number | Source/URL or [SEARCH QUERY] | Data vs. Limit | Epistemic Status | Overlay Label | License (`ESA CC BY-SA 3.0 IGO` / `ESA-Webb CC BY 4.0`) | Safest Spoken Wording`.',
        '5. **Recommended Viral Video & Live-Verified SEO Blueprint** — chapter retention plan, 2D Cavalry/Natron asset plan, pacing & emotional arc guide, current live-checked SEO plan (updating 2025/2026 baseline across Transcript/Title/Description/3–5 Tags/3–5 Hashtags), and Red Team risks.',
        '6. **Complete Pre-Recording Checklist (`[ ]` / `[x]`)** covering transcripts, timestamps, updated numbers, Asset & License Log (`ESA CC BY-SA 3.0 IGO` / `CC BY 4.0`), and live-checked Inauthentic Content, Altered/Synthetic disclosure YES/NO, and EDSA review.',
        OUTPUT_DELIMITERS.researchSourcesEnd,
      ].join('\n');
    }
    return [
      twoFileSpec,
      '',
      `**SCRIPT-FIRST PRIORITY:** Invest ~80%+ of your effort into crafting the highest-retention downloadable files (${targetMeta.targetWords}). Keep chat output concise — **NO duplicate full scripts in chat, NO markdown image embeds (\`![...](...)\`).**`,
      '',
      chatScriptPointer,
      '',
      OUTPUT_DELIMITERS.directorScriptStart,
      "- Compact chapter cue map: `Section | [B-ROLL] / 2D Cavalry-Natron visual | [EVIDENCE OVERLAY: OBSERVED IMAGE | MEASURED DATA | MODEL / SIMULATION | ARTIST'S CONCEPT] | [SFX] / [MUSIC SHIFT]`.",
      OUTPUT_DELIMITERS.directorScriptEnd,
      '',
      OUTPUT_DELIMITERS.researchSourcesStart,
      '- **Concise Audit & Suggestions Summary Report:**',
      '  - **Internal 3-Angle Winner Lock (3 lines max):** list the 2 rejected generic/weaker angles and why #1 won based on Section 6 breakout metrics (`views`, `viewsPerDay`, `viewsPerSub`, `outlierRatio`, or audience comment questions).',
      '  - Live web-search status (science + current YouTube SEO/policy/licensing checks, or `[WEB SEARCH UNAVAILABLE]` + `[SEARCH QUERY]` list).',
      '  - **Red Team Final Scores (1–10 across all 10 dimensions)** + 2–3 lines on what you attacked and fixed.',
      '  - **Tight Claim–Evidence & License Table** (`Claim/Number | Source/URL or [SEARCH QUERY] | Status | License (`ESA CC BY-SA 3.0 IGO` / `ESA-Webb CC BY 4.0`) | Safest Spoken Wording`).',
      '  - **Live-Verified YouTube Policy Verdict (2025/2026 Baseline + Live Updates):** Inauthentic Content check, Altered/Synthetic disclosure (`YES` or `NO` + 1-line reason), EDSA framing check, Playlist suggestion (distinct from Pillar), 1 pinned comment, and short `[ ]`/`[x]` checklist.',
      OUTPUT_DELIMITERS.researchSourcesEnd,
    ].join('\n');
  })();

  const glossaryRule =
    matchedGlossary.length > 0
      ? '\n- Keep the exact English terminology listed under **Preferred English Terminology** in Section 6.'
      : '';

  return [
    '# 5. FINAL DELIVERY CONTRACT (EXACT 2-FILE LAYOUT + CONCISE AUDIT REPORT)',
    '**Language Rule:** Deliver the ENTIRE response strictly in **ENGLISH** (zero Persian commentary; the creator runs a separate Persian audit/translation prompt immediately after). **NO markdown images (`![...](...)`).**',
    '',
    deliverables,
    glossaryRule.trim(),
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildPersianAuditFollowUpPrompt(params: {
  projectName: string;
  mode: ProjectPromptMode;
  matchedGlossary: GlossaryEntry[];
  audit?: ProjectDataAudit;
  liveResearchSummary?: LiveResearchSummary | null;
  researchSession?: ExternalResearchSession | null;
  workflow?: PromptWorkflow;
  persianStyle?: PersianOutputStyle;
  includeCosyVoicePlan?: boolean;
  selectedCosyCodes?: readonly CosyVoiceInstructionCode[];
}): string {
  const persianStyle: PersianOutputStyle = params.persianStyle ?? 'natural';
  const workflow: PromptWorkflow = params.workflow ?? 'single';
  const includeCosyVoicePlan = params.includeCosyVoicePlan ?? true;
  const session = params.audit?.isManualMode ? null : (params.researchSession ?? null);
  const hasScriptOutput =
    workflow !== 'phase1' && (params.mode === 'long' || params.mode === 'short');
  const glossaryLines =
    params.matchedGlossary.length > 0
      ? [
          '',
          'واژه‌های تخصصی زیر را دقیقاً با همین معادل فارسی ترجمه کن:',
          ...params.matchedGlossary
            .slice(0, 20)
            .map((entry) => `- ${entry.source.trim()} → ${entry.target.trim()}`),
        ].join('\n')
      : '';

  const modeTaskNote =
    workflow === 'phase1'
      ? 'تمرکز فقط روی ترجمه و مقایسه ۳ گزینهٔ تیتر/تامنیل/قلاب (کوتاه و شفاف تا سریع یکی را انتخاب کنم).'
      : params.mode === 'short'
        ? 'تمرکز ویژه روی ریتم ثانیه‌به‌ثانیه Shorts، هماهنگی جمله آخر با جمله اول (Loop) و وضوح زیرنویس روی صفحه.'
        : params.mode === 'titles'
          ? 'تمرکز ویژه روی مقایسه دقیق ۱۵ تیتر، توضیح روان‌شناسی کلیک هر تامنیل و علت برتری قلاب‌های ۱ تا ۶ نسبت به رقبا.'
          : params.mode === 'audit'
            ? 'تمرکز ویژه روی جدا کردن فکت قطعی از تخمین‌های نظری، ریسک دی‌مانیتایز و مشخص کردن دقیق کوئری‌های نیازمند بررسی.'
            : 'تمرکز ویژه روی تبدیل کامل و روان تمام فصل‌های سناریو و دستورهای تصویری تدوین به متن آمادهٔ اجرا.';

  const translationDirective =
    persianStyle === 'natural'
      ? 'تیتر/تامنیل **برنده** + **متن کامل سناریو** را به **فارسی محاوره‌ای، گوش‌پسند و آمادهٔ خواندن جلوی میکروفون** بازنویسی کن (نه ترجمه لفظی و کتابی)، ولی هیچ عدد یا قید احتیاط («حدوداً»، «تخمینی») را حذف نکن. دستورهای تصویری (`[B-ROLL]`، `[ON-SCREEN TEXT]`، `[SFX]`) فقط در نقشهٔ بصری جداگانه می‌مانند و نباید وارد متن گفتاری شوند.'
      : 'تیتر و متن تامنیل **برنده** + **تک‌تک بندهای سناریو** را وفادار، خط‌به‌خط و بدون حذف عدد یا قید احتیاط («حدوداً»، «تخمینی») به فارسی روان ترجمه کن. دستورهای تصویری (`[B-ROLL]`، `[ON-SCREEN TEXT]`، `[SFX]`) فقط در نقشهٔ بصری جداگانه گزارش شوند و وارد متن گفتاری نشوند.';

  const dynamicGapLines =
    params.audit && params.audit.gaps.length > 0
      ? [
          '',
          `وضعیت واقعی داده‌های این پروژه در برنامه (امتیاز آمادگی: ${params.audit.readinessScore}/100):`,
          ...params.audit.gaps.map((g) => `- ${g.resolved ? '[x]' : '[ ]'} ${g.labelFa}`),
        ].join('\n')
      : '';

  const liveSweepLine = params.audit?.isManualMode
    ? '\nحالت ساخت پرامپت: **موضوع دستی (بدون دخالت موتورهای تحقیق داخلی برنامه)** — پس همه اعداد، منابع و لینک‌های پاسخ انگلیسی را مستقل و دقیق بررسی کن.'
    : session
      ? (() => {
          const brief = session.audit.episodeBrief;
          const findingsMax = 10;
          const findingsPreviewList = session.audit.webFindings
            .slice(0, findingsMax)
            .map(
              (f) =>
                `- [${f.epistemicStatus} | گزارش AI خارجی] ${f.title} (${f.sourceName}${f.publishedOrYear ? ` · ${f.publishedOrYear}` : ''})${f.keyFact ? `: ${f.keyFact}` : ''} — ${f.url}`,
            );
          if (session.audit.webFindings.length > findingsMax) {
            findingsPreviewList.push(
              `- (+${session.audit.webFindings.length - findingsMax} مورد دیگر در پرامپت انگلیسی)`,
            );
          }
          const findingsPreview = findingsPreviewList.join('\n');

          const videosMax = 8;
          const acceptedVideosPreviewList = session.audit.acceptedVideos
            .slice(0, videosMax)
            .map((v) => `- ${v.title} (${v.channel}) — ${v.reason}`);
          if (session.audit.acceptedVideos.length > videosMax) {
            acceptedVideosPreviewList.push(
              `- (+${session.audit.acceptedVideos.length - videosMax} مورد دیگر در پرامپت انگلیسی)`,
            );
          }
          const acceptedVideosPreview = acceptedVideosPreviewList.join('\n');

          const rejectedMax = 8;
          const rejectedPreviewList = session.audit.rejectedItems
            .slice(0, rejectedMax)
            .map((r) => `- [${r.tab}] ${r.label}: ${r.reason}`);
          if (session.audit.rejectedItems.length > rejectedMax) {
            rejectedPreviewList.push(
              `- (+${session.audit.rejectedItems.length - rejectedMax} مورد دیگر در پرامپت انگلیسی)`,
            );
          }
          const rejectedPreview = rejectedPreviewList.join('\n');
          const countsSummaryLine = session.researchSnapshot
            ? `وضعیت ۴ موتور داخلی: یوتیوب ${session.researchSnapshot.youtubeSearch.includedCount} (${session.researchSnapshot.youtubeSearch.status}) · رادار ${session.researchSnapshot.opportunityRadar.includedCount} (${session.researchSnapshot.opportunityRadar.status}) · پایتون ${session.researchSnapshot.pythonScout.includedCount} (${session.researchSnapshot.pythonScout.status}) · کانال ${session.researchSnapshot.channelAnalyzer.includedCount} (${session.researchSnapshot.channelAnalyzer.status}) · منابع وب گزارش‌شده توسط AI: ${session.externalSources.length} · یافته‌ها ${session.audit.webFindings.length} · حذف‌شده ${session.audit.rejectedItems.length}`
            : `وضعیت منابع: یوتیوب ${session.counts.youtubeAccepted} · رادار ${session.counts.radarAccepted} · پایتون ${session.counts.pythonAccepted} · کانال ${session.counts.channelsAccepted} · منابع وب گزارش‌شده توسط AI: ${session.externalSources.length} · یافته‌ها ${session.audit.webFindings.length} · حذف‌شده ${session.audit.rejectedItems.length}`;
          return [
            `\n## خلاصه جلسه تحقیق (خط لوله دستی External-AI — وضعیت: ${session.workflowState})`,
            countsSummaryLine,
            session.completenessOverride?.enabled
              ? `⚠️ **تایید دستی استثنایی (Override):** «${session.completenessOverride.reason}» — هر بخش دارای کمبود داده در خروجی انگلیسی را با دقت بیشتری ممیزی کن.`
              : '',
            session.audit.completenessNoteFa
              ? `ارزیابی داده: ${session.audit.completenessNoteFa}`
              : '',
            brief?.persianSummaryFa || brief?.executiveSummary
              ? `جمع‌بندی تحلیلی: ${brief.persianSummaryFa || brief.executiveSummary}`
              : '',
            brief?.unfairAdvantageAngle
              ? `زاویه پیشنهادی متمایز: ${brief.unfairAdvantageAngle}`
              : '',
            brief && brief.recommendedTitles.length > 0
              ? `تیترهای پیشنهادی اولیه:\n${brief.recommendedTitles.map((t) => `- ${t}`).join('\n')}`
              : '',
            acceptedVideosPreview ? `مرجع‌های ویدئویی منتخب:\n${acceptedVideosPreview}` : '',
            findingsPreview
              ? `یافته‌های علمی (گزارش‌شده توسط AI خارجی — نیازمند بررسی مستقل):\n${findingsPreview}`
              : '',
            rejectedPreview ? `نمونه موارد حذف‌شده:\n${rejectedPreview}` : '',
          ]
            .filter(Boolean)
            .join('\n');
        })()
      : params.liveResearchSummary
        ? `\nخلاصه تحقیق زنده داخلی انجام‌شده در برنامه روی «${params.liveResearchSummary.topicQuery}»: ${params.liveResearchSummary.liveNewsCount} خبر زنده، ${params.liveResearchSummary.fullArticlesCount} مقاله کامل، ${params.liveResearchSummary.transcriptCount} زیرنویس، ${params.liveResearchSummary.chapterVideoCount} نقشه فصل، ${params.liveResearchSummary.commentVideoCount} رشته کامنت.`
        : '';

  return [
    `# ممیزی فارسی خروجی (${params.projectName})`,
    `خروجی انگلیسی بالا برای پروژهٔ «${params.projectName}» را در این پیام جداگانه **فشرده، شفاف و ۱۰۰٪ به فارسی** ممیزی و آمادهٔ ضبط کن (بدون پرگویی و بدون هیچ تصویر Markdown مثل \`![...](...)\` یا لینک عکس):`,
    modeTaskNote,
    liveSweepLine,
    '',
    '۱. **وضعیت جست‌وجوی وب + هشدار قرمز لینک‌ها و منابع (ابتدای پاسخ):**',
    '   - اول صادقانه بگو آیا در پاسخ انگلیسی قبلی **جست‌وجوی زنده وب انجام شده است یا نه**.',
    '   - **هشدار قرمز لینک‌ها و منابع:** فقط ادعاها، اعداد، تاریخ‌ها و لینک‌های مهم را در یک جدول کوتاه بررسی کن: `ادعا/عدد | وضعیت ([قطعی] / [تخمینی] / [نیاز به بررسی]) | منبع در Allowlist یا [SEARCH QUERY] | اصلاح پیشنهادی`. لینک ساختگی را معتبر ننویس.',
    '',
    '۲. **جراحی ۴ نقطهٔ ماشینی‌شدن متن + چک تخصصی TTS (از ۱۰):**',
    '   - به این ۵ معیار از ۱ تا ۱۰ نمره بده (با یک خط دلیل): **(۱) صراحت و چگالی بدون حاشیه، (۲) ریتم گفتاری طبیعی، (۳) عمق علمی و تازگی، (۴) انسانی بودن لحن، (۵) قدرت تیتر/قلاب/کشش میانه** (جمع امتیاز از ۵۰).',
    '   - **پاس جراحی مفاصل متن:** دقیقاً **۴ نقطهٔ اصلی** (قلاب ۳۰ ثانیه اول، انتقال بین فصل‌ها، جملات پایانی پاراگراف‌ها، بند آخر) را چک کن و حداکثر ۵ جمله انگلیسی که لحن ماشینی و قالبی، خط تیره اضافه، فاعل انسانی جعلی یا جمع‌بندی تکراری دارد را با نسخهٔ کوتاه و انسانی جایگزین کن.',
    ...(hasScriptOutput
      ? [
          '   - **چک تخصصی صداگذاری هوش مصنوعی (TTS Audit — CosyVoice 3):** چون قرار است سناریوی انگلیسی را `Fun-CosyVoice3` با صدای کلون‌شده Mohsen بخواند، هر جمله بالای ۲۲ کلمه (و جملات استثنایی بالای ۳۰ کلمه)، پرانتز اضافه، نماد نامأنوس (`~`, `10^`, `km/s`, `%`, `vs.`)، توکن پشتیبانی‌نشده `[PAUSE]`، یا مخفف گنگ را مشخص کن و نسخهٔ کاملاً تلفظ‌پذیر آن را بده.',
          includeCosyVoicePlan
            ? '   - **چک ۲ فایل خروجی، چیدمان دقیق و محاسبه ریاضی زمان‌ها:** تأیید کن که **(۱) `cosyvoice_production_script.txt`** شامل **بالا:** تامنیل/تیتر/قلاب + پیشنهاد هوش مصنوعی، **بدنه:** متن کامل با تایم‌استمپ‌های محاسبه‌شده از روی **مجموع کلمات گفتاری تقسیم بر ۱۵۲ کلمه در دقیقه** + کدهای انتخابی از کل کتابخانه `A`–`Q` و متن کامل `Instruction:` (بدون `[PAUSE]`)، **پایین:** دیسکریپشن سئوشده (با چپترهای `00:00` منطبق با بدنه در صورت کمک به ناوبری)، تگ‌ها (۳ تا ۵ مورد) و هشتگ‌ها (۳ تا ۵ مورد، حداکثر ۶۰)، **(۲) `clean_tts_script.txt`** فقط متن گفتاری خالص انگلیسی است (بدون تایم‌استمپ/تیتر/تگ/هشتگ/دیسکریپشن/کروشه‌های تدوین؛ `[breath]` کم‌تعداد یا `<strong>...</strong>` متعادل فقط در صورت نیاز)، و **(۳)** متن کامل فایل‌ها داخل چت دوباره کپی نشده است.'
            : '   - **چک فایل خروجی و عدم تکرار در چت:** تأیید کن که `clean_tts_script.txt` فقط متن گفتاری خالص انگلیسی است و متن کامل فایل‌ها داخل چت دوباره کپی نشده است.',
        ]
      : []),
    '   - **ممیزی هویت کانال V2.1، Red Team و بررسی زنده سئو/سیاست‌های یوتیوب:** کوتاه بررسی کن که (الف) لحن سرگرم‌کننده-علمی سینمایی و کنجکاوی‌محور (نه سخنرانی خشک دانشگاهی)، اصل **Show How We Know**، و طنز طبیعی **بدون سهمیه اجباری شوخی و ممنوعیت طنز در موضوعات تراژیک** رعایت شده، (ب) جداسازی `What We Know / What It Means / What We Still Don’t Know` و برچسب شواهد (`OBSERVED IMAGE`, `MEASURED DATA`, `MODEL / SIMULATION`, `ARTIST’S CONCEPT`) درست است، (ج) امتیاز **Red Team** روی هر ۱۰ بعد صادقانه است، (د) سلسله‌مراتب سئوی یوتیوب (خط‌پایه ۲۰۲۵–۲۰۲۶ به‌علاوه بررسی زنده تغییرات جدید در جست‌وجوی وب) رعایت شده، و (هـ) وضعیت به‌روز **Inauthentic Content**، افشای **Altered/Synthetic Content** (با چک سیاست زنده Studio)، چارچوب **EDSA** و لایسنس **ESA / ESA-Webb (`CC BY-SA 3.0 IGO` و `CC BY 4.0` روی تصویر یا تیتراژ پایانی)** تأیید شده است (اگر وب‌سرچ غیرفعال بوده، صراحتاً به کاربر هشدار بده سیاست روز یوتیوب و لایسنس‌ها را دستی چک کند).',
    '',
    hasScriptOutput
      ? '۳. **نسخهٔ فارسی آمادهٔ ضبط (فقط تیتر/تامنیل برنده + سناریو):**'
      : '۳. **نسخهٔ فارسی خلاصهٔ خروجی اصلی:**',
    `   - ${translationDirective}`,
    '   - **جداول متای تکراری، گزینه‌های جایگزین و دیسکریپشن بلند را دوباره ترجمه نکن** تا پاسخ کوتاه، تمیز و قابل استفاده بماند.',
    '',
    '۴. **چک‌لیست نهایی قبل از ضبط (کوتاه و اولویت‌بندی‌شده):**',
    '   - بر اساس داده‌های پایین و خروجی انگلیسی بالا، فقط کارهای انجام‌شده (`[x]`) و کارهای باقی‌مانده (`[ ]`) را قبل از ضبط لیست کن (شامل بررسی سیاست روز YouTube Studio برای AI disclosure، سئو و مانیتایز، اعتباردهی ESA / ESA-Webb با `CC BY-SA 3.0 IGO` و `CC BY 4.0` و ثبت Asset & License Log):',
    dynamicGapLines,
    glossaryLines,
  ]
    .filter(Boolean)
    .join('\n');
}

function matchesGlossaryTerm(haystack: string, term: string): boolean {
  if (term.length <= 3 && /^[a-z0-9]+$/.test(term)) {
    return new RegExp(`(?:^|[^a-z0-9])${term}(?:$|[^a-z0-9])`).test(haystack);
  }
  return haystack.includes(term);
}

/**
 * Deterministically builds a pure-English, production-grade YouTube prompt paired with a
 * separate pure-Persian audit & translation follow-up prompt:
 * - Real project data enrichment (publish dates, descriptions, captions metadata, cached article text, real velocity benchmarks, Verified URL Allowlist)
 * - Automatic data-gap readiness audit (flags missing transcripts, official sources, timestamps, quotes, etc.)
 * - Independent 4-track deep-research, current trend packaging & competitor outperform protocol (beyond manual 20-minute work)
 * - 8 distinct human-sounding creator tones & natural spoken-voice 2-pass rewrite rules
 * - 3-pass scientific accuracy, ZERO fake links & YouTube monetization safety protocol
 */
export function buildProjectPrompt(input: BuildProjectPromptInput): BuiltProjectPrompt {
  const {
    project,
    stories,
    videos,
    annotations,
    timestampNotes,
    glossary,
    cachedArticles,
    videoTranscripts,
    liveResearchSummary = null,
    researchSession = null,
    offlineIntel = null,
    includeOfflineNewsIntel = true,
    includeRadarIntel = true,
    includeChannelIntel = true,
    pillar = 'defies_expectations',
    narrativeMode = 'investigation',
    productionLevel = 'standard',
    mode,
    tone,
    audienceDepth = 'broad',
    targetLength,
    customFocus,
    workflow = 'single',
    selectedAngle,
    selectedThumbnailText,
    selectedThumbnailVisual,
    selectedOpeningHook,
    selectedOpeningCode,
    voiceCard = null,
    persianStyle = 'natural',
    promptSourceMode = 'research',
    manualTopic = '',
    manualBrief = '',
    includeProjectLinksInManual = false,
    previousEpisodeTitles,
    capturedAt,
    includePromptText = true,
  } = input;

  const isManualMode = promptSourceMode === 'manual';
  const effectiveProjectName = isManualMode ? manualTopic.trim() || project.name : project.name;
  const effectiveProjectDescription = isManualMode
    ? manualBrief.trim()
    : (project.description?.trim() ?? '');
  const effectiveProject: ResearchProject = isManualMode
    ? {
        ...project,
        name: effectiveProjectName,
        description: effectiveProjectDescription || undefined,
      }
    : project;
  const snapForCount = researchSession?.researchSnapshot;
  const hasFourEngineSnapshot = Boolean(
    snapForCount &&
    (snapForCount.youtubeSearch.records.length > 0 ||
      snapForCount.opportunityRadar.records.length > 0 ||
      snapForCount.pythonScout.records.length > 0 ||
      snapForCount.channelAnalyzer.channels.length > 0),
  );
  const suppressAutoDiscoveryFeeds = !isManualMode && hasFourEngineSnapshot;
  // Keep explicitly attached project items (stories/videos/articles/transcripts) so
  // creator-curated evidence is never silently dropped when the 4-engine snapshot exists.
  const effectiveStories = isManualMode && !includeProjectLinksInManual ? [] : stories;
  const effectiveVideos = isManualMode && !includeProjectLinksInManual ? [] : videos;
  const effectiveOfflineIntel = isManualMode || suppressAutoDiscoveryFeeds ? null : offlineIntel;
  const effectiveLiveSummary =
    isManualMode || suppressAutoDiscoveryFeeds ? null : liveResearchSummary;
  const effectiveSession = isManualMode ? null : researchSession;
  const effectiveCachedArticles =
    isManualMode && !includeProjectLinksInManual ? undefined : cachedArticles;
  const effectiveVideoTranscripts =
    isManualMode && !includeProjectLinksInManual ? undefined : videoTranscripts;
  const effectiveIncludeOfflineNews =
    isManualMode || suppressAutoDiscoveryFeeds ? false : includeOfflineNewsIntel;
  const effectiveIncludeRadar =
    isManualMode || suppressAutoDiscoveryFeeds ? false : includeRadarIntel;
  const effectiveIncludeChannel =
    isManualMode || suppressAutoDiscoveryFeeds ? false : includeChannelIntel;
  // Deterministic spec-driven injection (zero user toggle confusion):
  // - Web verification is ALWAYS mandatory.
  // - Channel Identity V2.1 is ALWAYS injected across all workflows & modes.
  // - CosyVoice 3 A-Q is ALWAYS injected for full script outputs (single/phase2 + long/short),
  //   and omitted in phase1 packaging, titles, and audit.
  const effectiveRequireWebVerification = true;
  const isFullProductionWorkflow =
    (workflow === 'single' || workflow === 'phase2') && (mode === 'long' || mode === 'short');
  const effectiveIncludeCosyVoicePlan = isFullProductionWorkflow;

  const capturedAtMs =
    typeof capturedAt === 'number' && Number.isFinite(capturedAt) ? capturedAt : Date.now();

  let noteCount = 0;
  let quoteCount = 0;
  let timestampCount = 0;
  let cachedArticleCount = 0;
  const seenCachedStoryIds = new Set<string>();
  const corpusParts: string[] = [effectiveProjectName];
  if (effectiveProjectDescription) corpusParts.push(effectiveProjectDescription);

  if (effectiveSession) {
    if (effectiveSession.audit.episodeBrief?.unfairAdvantageAngle) {
      corpusParts.push(effectiveSession.audit.episodeBrief.unfairAdvantageAngle);
    }
    corpusParts.push(...(effectiveSession.audit.episodeBrief?.seoPrimaryKeywords ?? []));
    for (const wf of effectiveSession.audit.webFindings) {
      corpusParts.push(wf.title, wf.keyFact);
    }
    for (const v of effectiveSession.audit.acceptedVideos) {
      corpusParts.push(v.title, v.channel);
    }
  }

  for (const story of effectiveStories) {
    const ann = annotations[`story:${story.id}`];
    corpusParts.push(story.title, story.summary);
    const cached = effectiveCachedArticles?.[story.id];
    if (cached && cached.paragraphs.length > 0) {
      if (!seenCachedStoryIds.has(story.id)) {
        seenCachedStoryIds.add(story.id);
        cachedArticleCount += 1;
      }
      corpusParts.push(cached.paragraphs.slice(0, 8).join(' '));
    } else if (story.body.trim()) {
      corpusParts.push(story.body.slice(0, 1200));
    }
    if (ann?.note?.trim()) {
      noteCount += 1;
      corpusParts.push(ann.note.trim());
    }
    if (ann?.quotes?.length) {
      const cleanQuotes = ann.quotes.map((q) => q.trim()).filter(Boolean);
      quoteCount += cleanQuotes.length;
      corpusParts.push(...cleanQuotes);
    }
  }

  if (effectiveOfflineIntel && effectiveIncludeOfflineNews) {
    for (const match of effectiveOfflineIntel.matchedSpaceStories) {
      corpusParts.push(match.story.title, match.story.summary);
      const cached = effectiveCachedArticles?.[match.story.id];
      if (
        ((cached && cached.paragraphs.length > 0) || match.story.body.trim().length >= 160) &&
        !seenCachedStoryIds.has(match.story.id)
      ) {
        seenCachedStoryIds.add(match.story.id);
        cachedArticleCount += 1;
      }
    }
  }

  for (const video of effectiveVideos) {
    const ann = annotations[`video:${video.id}`];
    const notes = timestampNotes[video.id] ?? [];
    corpusParts.push(video.title, video.channel);
    if (video.description.trim()) corpusParts.push(video.description.slice(0, 800));
    const vt = effectiveVideoTranscripts?.[video.id];
    if (vt?.excerpt) corpusParts.push(vt.excerpt.slice(0, 800));
    if (ann?.note?.trim()) {
      noteCount += 1;
      corpusParts.push(ann.note.trim());
    }
    if (ann?.quotes?.length) {
      const cleanQuotes = ann.quotes.map((q) => q.trim()).filter(Boolean);
      quoteCount += cleanQuotes.length;
      corpusParts.push(...cleanQuotes);
    }
    if (notes.length > 0) {
      timestampCount += notes.length;
      for (const n of notes) corpusParts.push(n.text);
    }
  }

  let transcriptVideoCount = 0;
  for (const vt of Object.values(effectiveVideoTranscripts ?? {})) {
    if (vt?.excerpt?.trim()) transcriptVideoCount += 1;
  }

  const corpusLower = corpusParts.join(' ').toLowerCase();
  const matchedGlossary = (glossary ?? []).filter((entry) => {
    const src = entry.source.trim().toLowerCase();
    const tgt = entry.target.trim().toLowerCase();
    if (!src || !tgt) return false;
    return matchesGlossaryTerm(corpusLower, src) || matchesGlossaryTerm(corpusLower, tgt);
  });

  const audit = buildDataAudit({
    stories: effectiveStories,
    videos: effectiveVideos,
    annotations,
    timestampNotes,
    cachedArticles: effectiveCachedArticles,
    videoTranscripts: effectiveVideoTranscripts,
    researchSession: effectiveSession,
    offlineIntel: effectiveOfflineIntel,
    includeOfflineNewsIntel: effectiveIncludeOfflineNews,
    includeRadarIntel: effectiveIncludeRadar,
    includeChannelIntel: effectiveIncludeChannel,
    quoteCount,
    timestampCount,
    capturedAtMs,
    isManualMode,
    hasManualBrief: Boolean(effectiveProjectDescription),
    manualBriefText: effectiveProjectDescription,
  });

  const offlineIntelSummary = {
    matchedSpaceCount:
      effectiveOfflineIntel && effectiveIncludeOfflineNews
        ? effectiveOfflineIntel.counts.matchedSpaceCount
        : 0,
    liveMatchCount:
      effectiveOfflineIntel && effectiveIncludeOfflineNews
        ? (effectiveOfflineIntel.counts.liveMatchCount ?? 0)
        : 0,
    gapCount:
      effectiveOfflineIntel && effectiveIncludeOfflineNews
        ? effectiveOfflineIntel.counts.gapCount
        : 0,
    youtubeUpdateCount:
      effectiveOfflineIntel && effectiveIncludeOfflineNews
        ? effectiveOfflineIntel.counts.youtubeUpdateCount
        : 0,
    radarVideoCount:
      effectiveOfflineIntel && effectiveIncludeRadar
        ? effectiveOfflineIntel.counts.radarVideoCount
        : 0,
    pythonRowCount:
      effectiveOfflineIntel && effectiveIncludeRadar
        ? effectiveOfflineIntel.counts.pythonRowCount
        : 0,
    channelVideoCount:
      effectiveOfflineIntel && effectiveIncludeChannel
        ? effectiveOfflineIntel.counts.channelVideoCount
        : 0,
    searchVideoCount:
      effectiveOfflineIntel && effectiveIncludeRadar
        ? effectiveOfflineIntel.counts.searchVideoCount
        : 0,
  };

  const hasAnyOfflineIntel =
    offlineIntelSummary.matchedSpaceCount > 0 ||
    offlineIntelSummary.gapCount > 0 ||
    offlineIntelSummary.youtubeUpdateCount > 0 ||
    offlineIntelSummary.radarVideoCount > 0 ||
    offlineIntelSummary.pythonRowCount > 0 ||
    offlineIntelSummary.channelVideoCount > 0 ||
    offlineIntelSummary.searchVideoCount > 0 ||
    transcriptVideoCount > 0;

  const hasResearchSessionIntel = Boolean(
    effectiveSession &&
    (Boolean(effectiveSession.researchSnapshot) ||
      effectiveSession.audit.webFindings.length > 0 ||
      effectiveSession.externalSources.length > 0 ||
      effectiveSession.audit.acceptedVideos.length > 0 ||
      Boolean(effectiveSession.audit.episodeBrief)),
  );

  const isEmpty =
    !isManualMode &&
    effectiveStories.length === 0 &&
    effectiveVideos.length === 0 &&
    !hasAnyOfflineIntel &&
    !hasResearchSessionIntel;
  const targetMeta = resolveTargetLengthMeta(mode, targetLength);

  // Strict manual-only resolution (no offline keyword guessing or 'auto' override).
  const resolvedPillarId: ResolvedChannelPillarId =
    pillar === 'worlds_beyond_earth' ||
    pillar === 'cosmic_mysteries' ||
    pillar === 'defies_expectations'
      ? pillar
      : 'defies_expectations';
  const resolvedNarrativeModeId: ResolvedNarrativeModeId =
    narrativeMode === 'investigation' || narrativeMode === 'mechanism_scale'
      ? narrativeMode
      : 'investigation';
  const pillarMeta = getChannelPillarMeta(resolvedPillarId);
  const narrativeMeta = getNarrativeModeMeta(resolvedNarrativeModeId);
  const productionMeta = getProductionLevelMeta(productionLevel);

  if (!includePromptText) {
    const selectedCosyCodes = effectiveIncludeCosyVoicePlan
      ? selectContextCosyVoiceCodes({
          tone,
          pillar: resolvedPillarId,
          narrativeMode: resolvedNarrativeModeId,
          mode,
        })
      : [];
    return {
      prompt: '',
      persianAuditPrompt: '',
      sourceMode: promptSourceMode,
      wordCount: 0,
      charCount: 0,
      storyCount: effectiveStories.length,
      videoCount: effectiveVideos.length,
      noteCount,
      quoteCount,
      timestampCount,
      glossaryCount: matchedGlossary.length,
      cachedArticleCount,
      transcriptVideoCount,
      offlineIntelSummary,
      resolvedPillar: {
        id: pillarMeta.id,
        labelFa: pillarMeta.labelFa,
        enLabel: pillarMeta.enLabel,
        autoDetected: false,
        confidence: 'high',
        matchedTerms: [],
        tied: false,
      },
      resolvedNarrativeMode: {
        id: narrativeMeta.id,
        labelFa: narrativeMeta.labelFa,
        enLabel: narrativeMeta.enLabel,
        autoDetected: false,
      },
      resolvedProductionLevel: {
        id: productionMeta.id,
        labelFa: productionMeta.labelFa,
        enLabel: productionMeta.enLabel,
      },
      embeddedCosyVoiceCodes: selectedCosyCodes,
      isEmpty,
      isLarge: false,
      audit,
    };
  }

  const channelAndVoice = buildChannelAndCosyVoiceBlock({
    mode,
    tone,
    pillar: resolvedPillarId,
    narrativeMode: resolvedNarrativeModeId,
    productionLevel,
    workflow,
  });

  const packetBaseInput = {
    project: effectiveProject,
    stories: effectiveStories,
    videos: effectiveVideos,
    annotations,
    timestampNotes,
    cachedArticles: effectiveCachedArticles,
    videoTranscripts: effectiveVideoTranscripts,
    liveResearchSummary: effectiveLiveSummary,
    researchSession: effectiveSession,
    matchedGlossary,
    offlineIntel: effectiveOfflineIntel,
    includeOfflineNewsIntel: effectiveIncludeOfflineNews,
    includeRadarIntel: effectiveIncludeRadar,
    includeChannelIntel: effectiveIncludeChannel,
    isManualMode,
    workflow,
    capturedAtMs,
    capturedAtIso: audit.capturedAtIso,
  };
  let dataPacket = formatEnrichedDataPacket({
    ...packetBaseInput,
    compactBudgetLevel: 0,
  });

  const hasBriefYoutubeVideo = Boolean(
    (effectiveProjectDescription &&
      /(?:youtube\.com|youtu\.be)/i.test(effectiveProjectDescription)) ||
    (effectiveProjectName && /(?:youtube\.com|youtu\.be)/i.test(effectiveProjectName)),
  );

  const hasBenchmarkVideos =
    effectiveVideos.length > 0 ||
    hasBriefYoutubeVideo ||
    (effectiveSession?.audit.acceptedVideos.length ?? 0) > 0 ||
    (effectiveSession?.researchSnapshot?.youtubeSearch.includedCount ?? 0) > 0 ||
    (effectiveSession?.researchSnapshot?.opportunityRadar.includedCount ?? 0) > 0 ||
    (effectiveSession?.researchSnapshot?.pythonScout.includedCount ?? 0) > 0 ||
    offlineIntelSummary.radarVideoCount > 0 ||
    offlineIntelSummary.pythonRowCount > 0 ||
    offlineIntelSummary.channelVideoCount > 0 ||
    offlineIntelSummary.searchVideoCount > 0;

  let liveGateBanner = '';
  if (effectiveSession && !isManualMode) {
    const snapForGate = effectiveSession.researchSnapshot;
    const skippedReasonText = snapForGate?.pythonScout.skippedReason ?? '';
    const inferredAndroid = Boolean(
      snapForGate &&
      snapForGate.pythonScout.status !== 'unavailable' &&
      !/android\s*build|only\s+available\s+on.*android|فقط\s+روی\s+نسخه\s+اندروید/i.test(
        skippedReasonText,
      ),
    );
    const ytErrIndicatesMissingKey =
      snapForGate?.youtubeSearch.status === 'failed' &&
      /api\s*key|missing\s+key|no\s+key|کلید\s+api/i.test(snapForGate.youtubeSearch.error ?? '');
    const inferredHasYtKey =
      typeof input.hasYouTubeApiKey === 'boolean'
        ? input.hasYouTubeApiKey
        : !ytErrIndicatesMissingKey &&
          Boolean(
            snapForGate &&
            (snapForGate.youtubeSearch.records.length > 0 ||
              snapForGate.opportunityRadar.records.length > 0 ||
              snapForGate.channelAnalyzer.channels.length > 0 ||
              snapForGate.youtubeSearch.status !== 'skipped'),
          );
    const liveGate = evaluateLocalCompletenessGate({
      snapshot: snapForGate,
      session: effectiveSession,
      currentFingerprint:
        input.currentFingerprint ??
        effectiveSession.researchFingerprint ??
        effectiveSession.projectFingerprint,
      isAndroid: inferredAndroid,
      hasYouTubeApiKey: inferredHasYtKey,
      userOverride: effectiveSession.completenessOverride,
    });
    if (!liveGate.sufficiencyMet) {
      const gapLines = liveGate.gaps.slice(0, 6).map((g) => `- [NEEDS VERIFICATION] ${g}`);
      liveGateBanner = [
        '## LIVE COMPLETENESS GATE WARNING (UNVERIFIED OR INCOMPLETE RESEARCH SESSION)',
        `Status: \`${liveGate.status}\` | Stored sufficiency flag ignored in favor of live re-evaluation.`,
        ...gapLines,
        'Flag every unsupported or missing data point explicitly as `[NEEDS VERIFICATION]` and never invent metrics, citations, or URLs.',
      ].join('\n');
    }
    if (effectiveSession.pendingRecuration) {
      const sanitizedReason = normalizeDiagnosticForEnglishPrompt(
        effectiveSession.pendingRecurationReasonFa,
      );
      const pendingLines = [
        '## PENDING STAGE B RE-CURATION WARNING',
        'A fresh engine rerun updated the local 4-engine snapshot after the previous Stage B curation import.',
        ...(sanitizedReason ? [`Reason: ${sanitizedReason}`] : []),
        'Treat newly added uncurated records cautiously until the creator exports and re-imports an updated Stage B Curation response.',
      ].join('\n');
      liveGateBanner = liveGateBanner ? `${liveGateBanner}\n\n${pendingLines}` : pendingLines;
    }
  }

  const hasAiReportedExternal = Boolean(
    effectiveSession &&
    (effectiveSession.externalSources.length > 0 ||
      effectiveSession.audit.webFindings.length > 0 ||
      (effectiveSession.plan?.webDiscoverySignals?.length ?? 0) > 0 ||
      (effectiveSession.plan?.youtubeDiscoveryEvidence?.length ?? 0) > 0),
  );
  const section6Header = isManualMode
    ? `# 6. CREATOR-SUPPLIED TOPIC BRIEF (MANUAL MODE — SNAPSHOT: ${audit.capturedAtIso})\n${dataPacket}`
    : hasAiReportedExternal
      ? `# 6. PROJECT DATA PACKET (MIXED PROVENANCE: LOCAL + AI-REPORTED UNVERIFIED — SNAPSHOT: ${audit.capturedAtIso})${liveGateBanner ? `\n\n${liveGateBanner}` : ''}\n${dataPacket}`
      : `# 6. VERIFIED PROJECT DATA PACKET (SNAPSHOT: ${audit.capturedAtIso})${liveGateBanner ? `\n\n${liveGateBanner}` : ''}\n${dataPacket}`;

  const sections = [
    buildRoleSection(
      mode,
      tone,
      audienceDepth,
      effectiveProjectName,
      targetMeta,
      customFocus,
      workflow,
      selectedAngle,
      voiceCard,
      {
        thumbnailText: selectedThumbnailText,
        thumbnailVisual: selectedThumbnailVisual,
        openingHook: selectedOpeningHook,
        openingCode: selectedOpeningCode,
      },
      effectiveSession?.audit.episodeBrief
        ? {
            unfairAdvantageAngle: effectiveSession.audit.episodeBrief.unfairAdvantageAngle,
            recommendedHooks: effectiveSession.audit.episodeBrief.recommendedHooks,
            commonMisconceptions: effectiveSession.audit.episodeBrief.commonMisconceptions,
          }
        : undefined,
      {
        brief: effectiveProjectDescription,
        hasResearchSession: Boolean(effectiveSession && !isManualMode),
      },
    ),
    ...(channelAndVoice.text ? [channelAndVoice.text] : []),
    ...(() => {
      const cleanPrior = (previousEpisodeTitles ?? [])
        .map((raw) => {
          const trimmedRaw = raw.replace(/\s+/g, ' ').trim();
          if (!trimmedRaw) return '';
          const latinCleaned = trimmedRaw
            .replace(/[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]+/g, ' ')
            .replace(/[^\p{L}\p{N}\s:,\-/'().]+/gu, ' ')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 72);
          if (/[A-Za-z0-9]{2,}/.test(latinCleaned)) {
            return latinCleaned;
          }
          if (/[\u0600-\u06FF]/.test(trimmedRaw)) {
            return `${trimmedRaw.slice(0, 72)} (non-English prior episode title)`;
          }
          return '';
        })
        .filter(Boolean)
        .slice(0, 5);
      if (cleanPrior.length === 0) return [];
      return [
        `## Prior Channel Episodes (Do NOT Repeat Angle/Hook)\nDifferentiate sharply from: ${cleanPrior.map((t) => `"${t}"`).join(' | ')}.`,
      ];
    })(),
    buildIndependentResearchSection(
      effectiveRequireWebVerification,
      hasBenchmarkVideos,
      isManualMode,
      workflow,
      mode,
      Boolean(
        effectiveSession &&
        (effectiveSession.audit.acceptedVideos.length > 0 ||
          effectiveSession.audit.acceptedChannels.length > 0 ||
          effectiveSession.audit.webFindings.length > 0),
      ),
    ),
    buildHumanEnglishAndViralRules(mode, effectiveIncludeCosyVoicePlan, workflow, targetLength),
    buildFactCheckAndSafetyRules(audit, effectiveRequireWebVerification, workflow, mode),
    buildEnglishOutputContract(
      mode,
      targetMeta,
      matchedGlossary,
      workflow,
      effectiveIncludeCosyVoicePlan,
      targetLength,
    ),
    section6Header,
  ];

  const buildAssembledPrompt = (packetBody: string): string => {
    const hdr = isManualMode
      ? `# 6. CREATOR-SUPPLIED TOPIC BRIEF (MANUAL MODE — SNAPSHOT: ${audit.capturedAtIso})\n${packetBody}`
      : hasAiReportedExternal
        ? `# 6. PROJECT DATA PACKET (MIXED PROVENANCE: LOCAL + AI-REPORTED UNVERIFIED — SNAPSHOT: ${audit.capturedAtIso})${liveGateBanner ? `\n\n${liveGateBanner}` : ''}\n${packetBody}`
        : `# 6. VERIFIED PROJECT DATA PACKET (SNAPSHOT: ${audit.capturedAtIso})${liveGateBanner ? `\n\n${liveGateBanner}` : ''}\n${packetBody}`;
    return [...sections.slice(0, -1), hdr].join('\n\n');
  };

  let prompt = buildAssembledPrompt(dataPacket);
  if (prompt.length > LARGE_PROMPT_CHAR_LIMIT) {
    dataPacket = formatEnrichedDataPacket({
      ...packetBaseInput,
      compactBudgetLevel: 1,
    });
    prompt = buildAssembledPrompt(dataPacket);
    if (prompt.length > LARGE_PROMPT_CHAR_LIMIT + 4_000) {
      dataPacket = formatEnrichedDataPacket({
        ...packetBaseInput,
        compactBudgetLevel: 2,
      });
      prompt = buildAssembledPrompt(dataPacket);
    }
  }
  if (prompt.length > LARGE_PROMPT_CHAR_LIMIT) {
    const tailReminder = [
      '## CRITICAL TAIL REMINDER (LONG PROMPT ANTI-DRIFT ANCHOR)',
      isFullProductionWorkflow
        ? 'Deliver BOTH files strictly (`cosyvoice_production_script.txt` with exact A–Q `Instruction:` blocks and NO `[PAUSE]`, plus pure spoken `clean_tts_script.txt` matching spoken text character-for-character). Never paste full script text outside the delimited/file blocks.'
        : 'Follow the exact output contract above: pure English, human spoken rhythm, zero fabricated URLs/numbers, explicit `[NEEDS VERIFICATION]` flags for unsupported claims.',
      'Epistemic rule: keep What We Know / What It Means / What We Still Don’t Know clearly separated and name the real instrument, measurement, or model behind claims.',
    ].join('\n');
    prompt = `${prompt}\n\n${tailReminder}`;
  }
  const persianAuditPrompt = buildPersianAuditFollowUpPrompt({
    projectName: effectiveProjectName,
    mode,
    matchedGlossary,
    audit,
    liveResearchSummary: effectiveLiveSummary,
    researchSession: effectiveSession,
    workflow,
    persianStyle,
    includeCosyVoicePlan: effectiveIncludeCosyVoicePlan,
    selectedCosyCodes: channelAndVoice.selectedCosyCodes,
  });
  const charCount = prompt.length;

  return {
    prompt,
    persianAuditPrompt,
    sourceMode: promptSourceMode,
    wordCount: countWords(prompt),
    charCount,
    storyCount: effectiveStories.length,
    videoCount: effectiveVideos.length,
    noteCount,
    quoteCount,
    timestampCount,
    glossaryCount: matchedGlossary.length,
    cachedArticleCount,
    transcriptVideoCount,
    offlineIntelSummary,
    resolvedPillar: {
      id: pillarMeta.id,
      labelFa: pillarMeta.labelFa,
      enLabel: pillarMeta.enLabel,
      autoDetected: false,
      confidence: 'high',
      matchedTerms: [],
      tied: false,
    },
    resolvedNarrativeMode: {
      id: narrativeMeta.id,
      labelFa: narrativeMeta.labelFa,
      enLabel: narrativeMeta.enLabel,
      autoDetected: false,
    },
    resolvedProductionLevel: {
      id: productionMeta.id,
      labelFa: productionMeta.labelFa,
      enLabel: productionMeta.enLabel,
    },
    embeddedCosyVoiceCodes: channelAndVoice.selectedCosyCodes,
    isEmpty,
    isLarge: charCount >= LARGE_PROMPT_CHAR_LIMIT,
    audit,
  };
}
