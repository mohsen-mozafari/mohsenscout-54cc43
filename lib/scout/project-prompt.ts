import { collectSnapshotUrls, formatFourEngineSnapshotForPrompt } from './four-engine-research';
import type { GeminiResearchResult } from './gemini-types';
import type { LiveResearchSummary } from './live-research-types';
import {
  buildChannelAndCosyVoiceBlock,
  buildSharedExactConstraintsText,
  detectChannelPillarDetailed,
  detectNarrativeMode,
  getChannelPillarMeta,
  getNarrativeModeMeta,
  getProductionLevelMeta,
  OUTPUT_DELIMITERS,
  type ChannelPillarId,
  type CosyVoiceInstructionCode,
  type NarrativeModeId,
  type ProductionLevelId,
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
  { id: 'long', label: 'سناریوی بلند', hint: '۲ فایل TTS + فصل‌بندی + تدوین ۲D' },
  { id: 'short', label: 'Shorts', hint: '۳۰ تا ۶۰ ثانیه + حلقه + ۲ فایل TTS' },
  { id: 'titles', label: 'عنوان و قلاب', hint: '۱۵ تیتر امتیازدار + ۶ قلاب + تامنیل ۲D' },
  { id: 'audit', label: 'پژوهش و فکت‌چک', hint: 'شکاف منابع + لایسنس + نقشه ضبط' },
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
    label: 'مستند و علمی (پیش‌فرض)',
    enLabel: 'Show-How-We-Know Science Documentary',
    shortHint: 'هویت اصلی کانال: دقیق، مستدل و صمیمی (کد A·D·O·P)',
    voiceProfile:
      'Warm, trustworthy, evidence-first science communicator (the channel baseline voice). Open with a real question, trace what was observed vs. inferred, state error bars and uncertainty naturally, and speak with calm intellectual clarity.',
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
  { id: '8-10m', label: '۸ تا ۱۰ دقیقه', targetWords: '1,200–1,550 spoken words (~150 wpm)' },
  { id: '12-15m', label: '۱۲ تا ۱۵ دقیقه', targetWords: '1,800–2,300 spoken words (~150 wpm)' },
  { id: '18-25m', label: '۱۸ تا ۲۵ دقیقه', targetWords: '2,700–3,800 spoken words (~150 wpm)' },
];

export const SHORT_LENGTH_OPTIONS: ReadonlyArray<{
  id: ShortPromptLength;
  label: string;
  targetWords: string;
}> = [
  { id: '30-45s', label: '۳۰ تا ۴۵ ثانیه', targetWords: '75–115 spoken words (~155 wpm)' },
  { id: '45-60s', label: '۴۵ تا ۶۰ ثانیه', targetWords: '115–155 spoken words (~155 wpm)' },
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
  geminiResearch?: GeminiResearchResult | null;
  offlineIntel?: OfflineProjectIntel | null;
  includeOfflineNewsIntel?: boolean;
  includeRadarIntel?: boolean;
  includeChannelIntel?: boolean;
  includeChannelIdentity?: boolean;
  includeCosyVoicePlan?: boolean;
  pillar?: ChannelPillarId;
  narrativeMode?: NarrativeModeId;
  productionLevel?: ProductionLevelId;
  mode: ProjectPromptMode;
  tone: ProjectPromptTone;
  audienceDepth?: PromptAudienceDepth;
  targetLength?: PromptTargetLength;
  requireWebVerification?: boolean;
  customFocus?: string;
  workflow?: PromptWorkflow;
  selectedAngle?: string;
  voiceCard?: CreatorVoiceCard | null;
  persianStyle?: PersianOutputStyle;
  promptSourceMode?: PromptSourceMode;
  manualTopic?: string;
  manualBrief?: string;
  includeProjectLinksInManual?: boolean;
  capturedAt?: number;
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

function isOfficialSpaceFindingUrl(url: string, sourceName: string): boolean {
  return (
    /(?:nasa\.gov|esa\.int|webbtelescope\.org|hubblesite\.org|stsci\.edu|jpl\.nasa\.gov|arxiv\.org|nature\.com|science\.org|iopscience\.iop\.org|eso\.org|cern\.ch)/i.test(
      url,
    ) || /\b(?:nasa|esa|stsci|jpl|arxiv|nature|science|eso|cern)\b/i.test(sourceName)
  );
}

function buildDataAudit(params: {
  stories: Story[];
  videos: Video[];
  annotations: Record<string, ItemAnnotation>;
  timestampNotes: Record<string, TimestampNote[]>;
  cachedArticles?: Record<string, CachedArticleSnippet | undefined>;
  videoTranscripts?: Record<string, VideoTranscriptBundle | undefined>;
  geminiResearch?: GeminiResearchResult | null;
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
    geminiResearch = null,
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

  const geminiAcceptedNews = geminiResearch?.audit.acceptedNews ?? [];
  const geminiWebFindings = geminiResearch?.audit.webFindings ?? [];
  const geminiAcceptedVideos = geminiResearch?.audit.acceptedVideos ?? [];
  const geminiAcceptedChannels = geminiResearch?.audit.acceptedChannels ?? [];
  const geminiYouTubeUpdates = geminiResearch?.audit.acceptedYouTubeUpdates ?? [];
  const geminiOfficialCount =
    geminiAcceptedNews.filter((n) => n.official).length +
    geminiWebFindings.filter((w) => isOfficialSpaceFindingUrl(w.url, w.sourceName)).length;
  const geminiSourceTotal = geminiWebFindings.length + geminiAcceptedNews.length;
  const geminiMechanismsCount =
    geminiResearch?.audit.episodeBrief?.keyPhysicalMechanisms.length ?? 0;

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
  } else if (geminiSourceTotal > 0) {
    score += Math.min(22, 14 + geminiSourceTotal * 2);
    gaps.push({
      id: 'no-stories',
      severity: 'info',
      resolved: true,
      labelFa: `${geminiWebFindings.length} یافته وب و ${geminiAcceptedNews.length} خبر علمی توسط Gemini تأیید شد.`,
      promptNoteEn: `${geminiWebFindings.length} Gemini web finding(s) and ${geminiAcceptedNews.length} noise-filtered Space News item(s) are included in Section 6.`,
    });
  } else {
    gaps.push({
      id: 'no-stories',
      severity: 'critical',
      resolved: false,
      labelFa: 'هیچ خبر یا مقاله پژوهشی به پروژه متصل نشده است (روی «تحقیق هوشمند» بزن).',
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
      labelFa: `${autoMatchedOfficialCount} منبع رسمی خودکار (مثل NASA/ESA/arXiv) از موتور اخبار اضافه شد.`,
      promptNoteEn: `0 directly linked official stories, BUT ${autoMatchedOfficialCount} official auto-matched source(s) are included in Section 6. Verify key claims against primary papers.`,
    });
  } else if (geminiOfficialCount > 0) {
    score += 20;
    gaps.push({
      id: 'no-official-source',
      severity: 'info',
      resolved: true,
      labelFa: `${geminiOfficialCount} منبع رسمی (NASA/ESA/arXiv/...) توسط Gemini پیدا و تأیید شد.`,
      promptNoteEn: `${geminiOfficialCount} official institutional source(s) were verified and attached by Gemini in Section 6.`,
    });
  } else {
    gaps.push({
      id: 'no-official-source',
      severity: 'critical',
      resolved: false,
      labelFa: 'هیچ منبع علمی رسمی (مثل NASA، ESA، JPL یا arXiv) ثبت نشده است.',
      promptNoteEn:
        'NO official institutional sources (NASA, ESA, JPL, STScI, EHT, CERN, peer-reviewed journals) are attached in the packet.',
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
  } else if (geminiWebFindings.length > 0 || geminiMechanismsCount > 0) {
    score += 15;
    gaps.push({
      id: 'auto-full-text',
      severity: 'info',
      resolved: true,
      labelFa: `خلاصه علمی، مکانیزم‌های فیزیکی (${geminiMechanismsCount}) و نکات کلیدی توسط Gemini استخراج شد.`,
      promptNoteEn: `Core physical mechanisms (${geminiMechanismsCount}) and verified findings were synthesized by Gemini in Section 6.`,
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
  } else if (geminiAcceptedVideos.length > 0 || geminiAcceptedChannels.length > 0) {
    score += Math.min(24, 10 + geminiAcceptedVideos.length * 3 + geminiAcceptedChannels.length * 4);
    gaps.push({
      id: 'no-videos',
      severity: 'info',
      resolved: true,
      labelFa: `${geminiAcceptedVideos.length} ویدئوی بنچمارک و ${geminiAcceptedChannels.length} کانال مرجع با فیلتر نویز Gemini تأیید شد.`,
      promptNoteEn: `${geminiAcceptedVideos.length} noise-filtered YouTube benchmark video(s) and ${geminiAcceptedChannels.length} authority channel(s) verified by Gemini are included in Section 6.`,
    });
  } else {
    gaps.push({
      id: 'no-videos',
      severity: 'info',
      resolved: false,
      labelFa:
        geminiResearch && geminiResearch.warnings.some((w) => w.includes('YouTube Data API'))
          ? 'کلید YouTube Data API تنظیم نشده — تحقیق علمی وب انجام شد ولی بنچمارک ویدئو بررسی نشد.'
          : 'هیچ ویدئوی مرجع یوتیوبی متصل نیست (بنچمارک رقبا ساخته نشد).',
      promptNoteEn: 'No reference YouTube videos are attached for competitor/angle benchmarking.',
    });
  }

  if (quoteCount > 0) {
    score += 10;
  } else if (autoMatchedFullTextCount === 0 && geminiWebFindings.length === 0) {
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

  if (geminiResearch) {
    if (geminiResearch.grounded) {
      score += 8;
      gaps.push({
        id: 'gemini-grounding',
        severity: 'info',
        resolved: true,
        labelFa: `جستجوی زنده وب (Google Search Grounding) با مدل ${geminiResearch.modelUsed} تأیید شد.`,
        promptNoteEn: `Live Google Search Grounding succeeded via Gemini (${geminiResearch.modelUsed}).`,
      });
    }
    if (geminiResearch.audit.episodeBrief?.unfairAdvantageAngle) {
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
    geminiSourceTotal +
    geminiAcceptedVideos.length;
  if (
    verifiedUrlsPreviewCount >= 8 &&
    autoMatchedOfficialCount + officialStoryCount + geminiOfficialCount >= 2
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
  if (geminiResearch) {
    for (const w of geminiWebFindings) {
      if (w.url) verifiedUrls.add(w.url);
      if (w.sourceName) uniqueStorySources.add(w.sourceName);
    }
    for (const n of geminiAcceptedNews) {
      if (n.url) verifiedUrls.add(n.url);
      if (n.source) uniqueStorySources.add(n.source);
    }
    for (const u of geminiYouTubeUpdates) {
      if (u.url) verifiedUrls.add(u.url);
      if (u.source) uniqueStorySources.add(u.source);
    }
    for (const v of geminiAcceptedVideos) {
      if (v.url) verifiedUrls.add(v.url);
      if (v.channel) uniqueVideoChannels.add(v.channel);
    }
    for (const c of geminiAcceptedChannels) {
      if (c.title) uniqueVideoChannels.add(c.title);
    }
    for (const gs of geminiResearch.groundedSources) {
      if (gs.url) verifiedUrls.add(gs.url);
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

function formatEnrichedDataPacket(params: {
  project: ResearchProject;
  stories: Story[];
  videos: Video[];
  annotations: Record<string, ItemAnnotation>;
  timestampNotes: Record<string, TimestampNote[]>;
  cachedArticles?: Record<string, CachedArticleSnippet | undefined>;
  videoTranscripts?: Record<string, VideoTranscriptBundle | undefined>;
  liveResearchSummary?: LiveResearchSummary | null;
  geminiResearch?: GeminiResearchResult | null;
  matchedGlossary: GlossaryEntry[];
  offlineIntel?: OfflineProjectIntel | null;
  includeOfflineNewsIntel: boolean;
  includeRadarIntel: boolean;
  includeChannelIntel: boolean;
  isManualMode?: boolean;
  capturedAtMs: number;
  capturedAtIso: string;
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
    geminiResearch = null,
    matchedGlossary,
    offlineIntel,
    includeOfflineNewsIntel,
    includeRadarIntel,
    includeChannelIntel,
    isManualMode = false,
    capturedAtMs,
    capturedAtIso,
  } = params;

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
  const pushAllowUrl = (url: string, label: string) => {
    const clean = url.trim();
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
  if (geminiResearch && !isManualMode) {
    if (geminiResearch.researchSnapshot) {
      for (const u of collectSnapshotUrls(geminiResearch.researchSnapshot)) {
        pushAllowUrl(u, 'Four-Engine Research Snapshot');
      }
      for (const wf of geminiResearch.audit.webFindings) {
        pushAllowUrl(wf.url, `Gemini Web Finding: ${wf.sourceName}`);
      }
      for (const vid of geminiResearch.audit.acceptedVideos) {
        pushAllowUrl(vid.url, `Gemini YouTube (${vid.tab}): ${vid.channel || 'YouTube'}`);
      }
      for (const src of geminiResearch.groundedSources) {
        pushAllowUrl(src.url, `Google Search Grounded: ${src.title}`);
      }
    } else {
      for (const wf of geminiResearch.audit.webFindings) {
        pushAllowUrl(wf.url, `Gemini Web Finding: ${wf.sourceName}`);
      }
      for (const news of geminiResearch.audit.acceptedNews ?? []) {
        pushAllowUrl(
          news.url,
          `Gemini Space News: ${news.source}${news.official ? ' (Official)' : ''}`,
        );
      }
      for (const ytUp of geminiResearch.audit.acceptedYouTubeUpdates ?? []) {
        pushAllowUrl(ytUp.url, `Gemini YT News: ${ytUp.source}`);
      }
      for (const vid of geminiResearch.audit.acceptedVideos) {
        pushAllowUrl(vid.url, `Gemini YouTube (${vid.tab}): ${vid.channel || 'YouTube'}`);
      }
      for (const src of geminiResearch.groundedSources) {
        pushAllowUrl(src.url, `Google Search Grounded: ${src.title}`);
      }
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
        ...(geminiResearch
          ? [
              geminiResearch.researchSnapshot
                ? `- **Gemini 4-Engine Research (${geminiResearch.modelUsed}):** YouTube=${geminiResearch.researchSnapshot.youtubeSearch.status} (${geminiResearch.researchSnapshot.youtubeSearch.includedCount}) · Radar=${geminiResearch.researchSnapshot.opportunityRadar.status} (${geminiResearch.researchSnapshot.opportunityRadar.includedCount}) · Python=${geminiResearch.researchSnapshot.pythonScout.status} (${geminiResearch.researchSnapshot.pythonScout.includedCount}) · Channels=${geminiResearch.researchSnapshot.channelAnalyzer.status} (${geminiResearch.researchSnapshot.channelAnalyzer.includedCount}) · Live Web Research: ${(geminiResearch.liveResearchStatus ?? (geminiResearch.grounded ? 'grounded' : 'ungrounded')).toUpperCase()} (${geminiResearch.audit.webFindings.length} finding(s)) · ${geminiResearch.audit.rejectedItems.length} noise item(s) rejected.`
                : `- **Gemini Audited Intelligence (${geminiResearch.modelUsed}):** ${geminiResearch.audit.webFindings.length} verified web finding(s) · ${(geminiResearch.audit.acceptedNews ?? []).length} space news match(es) · ${(geminiResearch.audit.acceptedYouTubeUpdates ?? []).length} YouTube update(s) · ${geminiResearch.audit.acceptedVideos.length} YouTube benchmark(s) · ${geminiResearch.audit.acceptedChannels.length} authority channel(s) · ${geminiResearch.audit.rejectedItems.length} off-topic noise item(s) rejected · Google Search Grounding: ${geminiResearch.grounded ? 'ACTIVE' : 'FALLBACK'}.`,
            ]
          : []),
        `- **Source Diversity:** ${uniqueOutlets.length} linked outlet(s) (${officialOutlets.length} official agency source(s)), ${uniqueChannels.length} linked channel(s), ${allowlistedUrls.length} verified packet URL(s).`,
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
  if (!isManualPacket) {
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
  if (allowlistedUrls.length > 0 && !(geminiResearch?.researchSnapshot && !isManualMode)) {
    lines.push('', '### Verified URL Allowlist (ONLY Links Provided in This Packet)');
    for (const entry of allowlistedUrls.slice(0, 60)) {
      lines.push(`- ${entry}`);
    }
  }

  if (geminiResearch && !isManualMode) {
    if (geminiResearch.researchSnapshot) {
      const snap = geminiResearch.researchSnapshot;
      const liveStatus =
        geminiResearch.liveResearchStatus ??
        (geminiResearch.grounded && geminiResearch.groundedSources.length > 0
          ? 'grounded'
          : 'ungrounded');

      const directorPlan = geminiResearch.initialPlan;
      const budget = geminiResearch.budgetSummary;
      if (
        directorPlan ||
        budget ||
        geminiResearch.stopReason ||
        geminiResearch.orchestrationMode ||
        geminiResearch.providerUsed ||
        geminiResearch.failoverEvent ||
        geminiResearch.schedulerStats ||
        geminiResearch.tokenBudgetReport
      ) {
        lines.push('', '### Research Director Orchestration & Execution Telemetry');
        const modeLabel = geminiResearch.orchestrationMode ?? 'function_calling';
        const stopLabel = geminiResearch.stopReason ?? 'completed';
        const cycles = geminiResearch.refinementCyclesCompleted ?? 0;
        const rounds = geminiResearch.roundsCompleted;
        const suffLabel = geminiResearch.sufficiencyStatus ?? (geminiResearch.sufficiencyMet ? 'sufficient' : 'incomplete');
        const execSource =
          geminiResearch.lastPlan.executionSource ??
          (geminiResearch.fallbackUsed ? 'fallback' : (geminiResearch.providerUsed ?? 'gemini'));
        const providerLabel = (geminiResearch.providerUsed ?? 'gemini').toUpperCase();
        const modelLabel =
          geminiResearch.modelUsed || (providerLabel === 'GROQ' ? 'openai/gpt-oss-120b' : 'unknown');
        lines.push(
          `- **AI Provider & Model:** ${providerLabel} (\`${modelLabel}\`)${geminiResearch.aiProviderMode ? ` | **Provider Mode:** \`${geminiResearch.aiProviderMode}\`` : ''}${geminiResearch.failoverEvent ? ` | **Failover:** ${geminiResearch.failoverEvent.fromProvider.toUpperCase()}→${geminiResearch.failoverEvent.toProvider.toUpperCase()} at \`${geminiResearch.failoverEvent.stage}\` (${geminiResearch.failoverEvent.errorKind})` : ''}`,
        );
        lines.push(
          `- **Mode:** \`${modeLabel}\` | **Execution Source:** \`${execSource}\`${geminiResearch.fallbackUsed ? ` (FALLBACK: ${geminiResearch.fallbackReason ?? 'deterministic engine fallback'})` : ''} | **Stop Reason:** \`${stopLabel}\` | **Sufficiency:** \`${suffLabel}\`${geminiResearch.sufficiencyReason ? ` (${geminiResearch.sufficiencyReason})` : ''} | **Refinement Cycles:** ${cycles} | **Rounds:** ${rounds} | **Live Web Grounding:** \`${liveStatus}\``,
        );
        if (geminiResearch.schedulerStats) {
          const st = geminiResearch.schedulerStats;
          const waitsCount = st.waitsCount ?? st.waitEvents.length;
          lines.push(
            `- **Scheduler:** ${st.totalScheduledCalls} calls (min interval ${Math.round(st.minIntervalMs / 1000)}s, waits ${waitsCount}, total waited ${Math.round(st.totalWaitMs / 1000)}s)`,
          );
        }
        if (geminiResearch.tokenBudgetReport) {
          const tb = geminiResearch.tokenBudgetReport;
          const peak =
            tb.peakCallTokens ?? Math.max(0, ...tb.calls.map((c) => c.estimatedPromptTokens));
          const compactions = tb.compactionsApplied ?? tb.calls.filter((c) => c.compacted).length;
          lines.push(
            `- **Est. AI prompt tokens:** ${tb.totalEstimatedPromptTokens.toLocaleString('en-US')} total across ${tb.calls.length} calls (peak ${peak.toLocaleString('en-US')}, compactions ${compactions})`,
          );
        }
        if (budget) {
          const attemptsUsed = budget.httpAttemptsUsed ?? budget.httpAttempts ?? 0;
          const geminiCalls = budget.geminiApiCalls ?? attemptsUsed;
          const groqCalls = budget.groqApiCalls ?? 0;
          const turns = budget.logicalGeminiTurns ?? rounds;
          const fcCount = budget.functionCallInvocations ?? 0;
          const totalCalls = budget.localToolExecutions ?? budget.totalToolCalls ?? budget.toolCallsTotal ?? 0;
          const counts = budget.toolCounts ?? {};
          const ytCalls = counts.search_youtube_videos ?? budget.youtubeRuns ?? 0;
          const radCalls = counts.run_opportunity_radar ?? budget.radarRuns ?? 0;
          const pyCalls = counts.run_python_scout ?? budget.pythonRuns ?? 0;
          const chCalls = counts.analyze_youtube_channel ?? budget.channelRuns ?? 0;
          const viCalls = counts.fetch_video_intelligence ?? budget.videoIntelCalls ?? 0;
          const ytQuotaUsed = budget.youtubeSearchCallsUsed ?? ytCalls + radCalls;
          const ytQuotaMax = budget.maxYoutubeSearchCalls ?? 6;
          const extUsed = budget.externalHydrationsUsed ?? budget.externalHydratedCount ?? 0;
          const extMax = budget.maxExternalHydrations ?? 3;
          const extCalls = budget.externalHydrationCalls ?? extUsed;
          const groqStatPart = groqCalls > 0 || providerLabel === 'GROQ' ? ` | Groq API calls: ${groqCalls}` : '';
          lines.push(
            `- **Execution Budget:** HTTP transport attempts ${attemptsUsed}/${budget.maxHttpAttempts} | Gemini API calls: ${geminiCalls}${groqStatPart} (turns: ${turns}, fn invocations: ${fcCount}) | Local tool executions: ${totalCalls} (YT=${ytCalls}, Radar=${radCalls}, Python=${pyCalls}, Channel=${chCalls}, VideoIntel=${viCalls}) | YouTube search calls: ${ytQuotaUsed}/${ytQuotaMax} | External hydrations: ${extUsed}/${extMax} (${extCalls} transport calls)`,
          );
          if (geminiResearch.accumulationMeta && geminiResearch.accumulationMeta.accumulatedRunsCount > 1) {
            lines.push(
              `- **Accumulated Research:** ${geminiResearch.accumulationMeta.accumulatedRunsCount} merged runs (providers: ${geminiResearch.accumulationMeta.providersContributed.join(', ')}; preserved prior data on latest run: ${geminiResearch.accumulationMeta.preservedPriorDataOnLatestRun ? 'yes' : 'no'})`,
            );
          }
          if (geminiResearch.failureDomains && geminiResearch.failureDomains.length > 0) {
            lines.push(`- **Failure Domains:** ${geminiResearch.failureDomains.join(', ')}`);
          }
          if (typeof geminiResearch.verifiedWebDomainsCount === 'number' && geminiResearch.verifiedWebDomainsCount > 0) {
            lines.push(
              `- **Verified Web Domains:** ${geminiResearch.verifiedWebDomainsCount} (${geminiResearch.webVerificationMetadataStatus ?? 'verified_retrieval_metadata'})`,
            );
          }
          if (geminiResearch.channelExtractionNote) {
            lines.push(`- **Channel Extraction Note:** ${geminiResearch.channelExtractionNote}`);
          }
        }
        if (directorPlan) {
          lines.push(
            `- **Topic Interpretation:** ${directorPlan.topicInterpretation}`,
            ...(directorPlan.disambiguationRisk
              ? [`- **Disambiguation Risk:** ${directorPlan.disambiguationRisk}`]
              : []),
            ...(directorPlan.initialYoutubeQuery
              ? [`- **Planned YT Query:** "${directorPlan.initialYoutubeQuery}"`]
              : []),
            ...(directorPlan.initialRadarQuery
              ? [`- **Planned Radar Query:** "${directorPlan.initialRadarQuery}"`]
              : []),
            ...(directorPlan.initialPythonTopic
              ? [`- **Planned Python Topic:** "${directorPlan.initialPythonTopic}"`]
              : []),
            ...(Array.isArray(directorPlan.expectedChannelTypes) &&
            directorPlan.expectedChannelTypes.length > 0
              ? [`- **Expected Channel Types:** ${directorPlan.expectedChannelTypes.join(', ')}`]
              : []),
            ...(Array.isArray(directorPlan.groundingQueriesPlanned) &&
            directorPlan.groundingQueriesPlanned.length > 0
              ? [
                  `- **Planned Grounding Queries:** ${directorPlan.groundingQueriesPlanned.join(' | ')}`,
                ]
              : []),
            ...(directorPlan.sufficiencyTarget
              ? [`- **Sufficiency Target:** ${directorPlan.sufficiencyTarget}`]
              : []),
          );
        }
      }

      lines.push(
        '',
        '### Four-Engine Internal Research Snapshot (Engines 1–4 Only — Zero App News Tabs)',
        ...formatFourEngineSnapshotForPrompt(snap),
      );

      // E0. External YouTube Video Discovery Candidates (Strict separation from internal 4 engines)
      const extVideos = geminiResearch.externalVideoCandidates ?? [];
      lines.push(
        '',
        `#### E0. External YouTube Video Discovery Candidates (Web-Discovered — Zero Fake Radar Scores)`,
      );
      if (extVideos.length > 0) {
        lines.push(
          '- _Note: These candidates were discovered via Gemini live web search outside the internal YouTube Search / Opportunity Radar / Python Scout engines and hydrated strictly via public YouTube Data API stats. They have NO Opportunity Radar `momentumScore`, `band`, or `relativeToMedian`._',
        );
        for (const ev of extVideos) {
          const viewsStr =
            typeof ev.views === 'number' && Number.isFinite(ev.views)
              ? ev.views.toLocaleString('en-US')
              : 'n/a';
          const subsStr =
            typeof ev.subscribers === 'number' && Number.isFinite(ev.subscribers)
              ? ev.subscribers.toLocaleString('en-US')
              : 'n/a';
          const likesStr =
            typeof ev.likes === 'number' && Number.isFinite(ev.likes)
              ? ev.likes.toLocaleString('en-US')
              : 'n/a';
          lines.push(
            `- **${ev.title}** | ID: \`${ev.videoId}\` | Channel: ${ev.channel}${ev.channelId ? ` (\`${ev.channelId}\`)` : ''} | Views: ${viewsStr} | Subs: ${subsStr} | Likes: ${likesStr} | Duration: ${ev.duration ?? 'n/a'} | Date: ${ev.publishedAt ?? 'n/a'} | YouTube API Verified: ${ev.verifiedByYouTubeApi ? 'yes' : 'no'}${ev.discoverySourceUrl ? ` | Discovery Source: ${ev.discoverySourceUrl}` : ''} | ${ev.url}`,
          );
        }
      } else {
        lines.push('- No external web-discovered YouTube candidates hydrated in this run.');
      }

      // E. Gemini Independent Scientific Findings
      lines.push('', `#### E. Gemini Independent Scientific Findings (live status: ${liveStatus})`);
      if (geminiResearch.audit.webFindings.length > 0) {
        for (const wf of geminiResearch.audit.webFindings.slice(0, 12)) {
          const label = wf.evidenceClassification ?? wf.epistemicStatus;
          const peerNote =
            wf.isPreprint === true
              ? ' | PREPRINT (NOT peer-reviewed)'
              : wf.peerReviewed === true
                ? ' | Peer-reviewed'
                : '';
          lines.push(
            `- [${label}${peerNote}] **${wf.title}** (${wf.sourceName}${wf.publishedOrYear ? `, ${wf.publishedOrYear}` : ''}): ${wf.keyFact} | ${wf.url}`,
          );
        }
      } else {
        lines.push(
          liveStatus === 'grounded'
            ? `- No additional primary findings extracted. Independently verify NASA, ESA, JPL, STScI, NSO, EHT, CERN, peer-reviewed journals, and arXiv preprints for "${project.name}".`
            : `- Gemini live web grounding status is \`${liveStatus}\`${geminiResearch.groundingWarning ? ` (${geminiResearch.groundingWarning})` : geminiResearch.errorMessage ? ` (${geminiResearch.errorMessage})` : ''}. External AI MUST verify primary scientific sources independently before citing exact measurements, error bars, or dates.`,
        );
      }

      // F. Gemini Competitor Synthesis, Content Opportunity & Packaging
      lines.push('', '#### F. Gemini Competitor Synthesis & Content Opportunity');
      const ca = geminiResearch.competitorAnalysis;
      if (ca) {
        if (ca.strongestBreakouts.length > 0) {
          lines.push(`- **Strongest Breakouts:** ${ca.strongestBreakouts.join(' · ')}`);
        }
        if (ca.channelOutperformers.length > 0) {
          lines.push(`- **Channel Outperformers:** ${ca.channelOutperformers.join(' · ')}`);
        }
        if (ca.commonTitlePatterns.length > 0) {
          lines.push(`- **Common Title Patterns:** ${ca.commonTitlePatterns.join(' · ')}`);
        }
        if (ca.contentSaturation) {
          lines.push(`- **Content Saturation:** ${ca.contentSaturation}`);
        }
        if (ca.audienceSignals.length > 0) {
          lines.push(`- **Audience Signals:** ${ca.audienceSignals.join(' · ')}`);
        }
        if (ca.overlookedGaps.length > 0) {
          lines.push(`- **Overlooked Gaps:** ${ca.overlookedGaps.join(' · ')}`);
        }
      }
      const co = geminiResearch.contentOpportunity;
      if (co) {
        if (co.competitorsAlreadyCovered.length > 0) {
          lines.push(
            `- **Competitors Already Covered:** ${co.competitorsAlreadyCovered.join(' · ')}`,
          );
        }
        if (co.oversimplifiedAreas.length > 0) {
          lines.push(`- **Oversimplified Areas:** ${co.oversimplifiedAreas.join(' · ')}`);
        }
        if (co.unansweredQuestions.length > 0) {
          lines.push(`- **Unanswered Questions:** ${co.unansweredQuestions.join(' · ')}`);
        }
        if (co.differentiatedFinding) {
          lines.push(`- **Differentiated Finding:** ${co.differentiatedFinding}`);
        }
        if (co.unfairAdvantageAngle) {
          lines.push(`- **Unfair Advantage Angle:** ${co.unfairAdvantageAngle}`);
        }
        if (co.whyStronger) {
          lines.push(`- **Why Stronger:** ${co.whyStronger}`);
        }
      }
      const rp = geminiResearch.recommendedPackaging;
      if (rp) {
        if (rp.titleDirection) lines.push(`- **Title Direction:** ${rp.titleDirection}`);
        if (rp.alternativeTitles.length > 0) {
          lines.push(`- **Alternative Titles:** ${rp.alternativeTitles.join(' | ')}`);
        }
        if (rp.thumbnailTension) lines.push(`- **Thumbnail Tension:** ${rp.thumbnailTension}`);
        if (rp.openingHookConcept)
          lines.push(`- **Opening Hook Concept:** ${rp.openingHookConcept}`);
        if (rp.firstScientificReveal) {
          lines.push(`- **First Scientific Reveal:** ${rp.firstScientificReveal}`);
        }
        if (rp.seoKeywords.length > 0) {
          lines.push(`- **SEO Keywords:** ${rp.seoKeywords.join(', ')}`);
        }
      }
      const brief = geminiResearch.audit.episodeBrief;
      if (brief) {
        if (brief.unfairAdvantageAngle && !co?.unfairAdvantageAngle) {
          lines.push(`- **Episode Brief Angle:** ${brief.unfairAdvantageAngle}`);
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
      }
      if (geminiResearch.audit.acceptedVideos.length > 0) {
        lines.push(
          '',
          `- **Featured Strategic Shortlist (${geminiResearch.audit.acceptedVideos.length} highlighted by Gemini — complete relevant engine dataset preserved separately in Sections A–D above):**`,
        );
        for (const v of geminiResearch.audit.acceptedVideos) {
          lines.push(
            `  * [${v.tab}] **${v.title}** — ${v.channel} (${v.views ?? 'n/a'} views${v.viewsPerSub ? `, ${v.viewsPerSub}` : ''}) | ${v.url} — ${v.reason}`,
          );
        }
      }
      if (geminiResearch.audit.rejectedItems.length > 0) {
        lines.push('', '- **Filtered Noise & Homonyms to Avoid:**');
        for (const r of geminiResearch.audit.rejectedItems.slice(0, 8)) {
          lines.push(`  * Rejected [${r.tab}] "${r.label}" — ${r.reason}`);
        }
      }

      // G. Verified URL Allowlist (strictly ONLY 4-engine URLs + hydrated external videos + Gemini groundedSources)
      const verifiedUrls = [
        ...new Set(
          [
            ...collectSnapshotUrls(snap),
            ...extVideos.map((v) => v.url),
            ...geminiResearch.groundedSources.map((g) => g.url),
          ].filter((u) => /^https?:\/\//i.test(u)),
        ),
      ];
      lines.push('', '#### G. Verified URL Allowlist (Do Not Cite Unverified Links)');
      if (verifiedUrls.length > 0) {
        for (const u of verifiedUrls.slice(0, 48)) {
          lines.push(`- ${u}`);
        }
      } else {
        lines.push(
          '- None verified — external AI must verify from primary sources (NASA, ESA, JPL, STScI, NSO, EHT, CERN, peer-reviewed journals, or clearly labeled arXiv preprints).',
        );
      }

      // H. Data Limitations & External Verification Queries
      lines.push('', '#### H. Data Limitations & Recommended External Verification Queries');
      const lims = geminiResearch.dataLimitations ?? [];
      if (lims.length > 0) {
        for (const lim of lims) lines.push(`- Limitation: ${lim}`);
      } else {
        lines.push('- No additional engine skips or missing-metric limitations flagged.');
      }
      const extQ = geminiResearch.externalSearchQueries ?? [];
      if (extQ.length > 0) {
        lines.push(`- **External Search Queries:** ${extQ.map((q) => `\`${q}\``).join(' | ')}`);
      }

      // Section-by-Section (A-H) Independent External-AI Web Research Mandates
      lines.push(
        '',
        '#### Independent External-AI Web Research Mandates (Section-by-Section A–H)',
        '- **Section A (YouTube Search Data):** Treat these search results as a baseline relevance snapshot only. Run live web/YouTube searches for newer breakthroughs, fresh mission announcements, and higher-performing framing published after these captures.',
        '- **Section B (Opportunity Radar Data):** Respect each Radar Run’s OWN independent sample baseline (`Median Views`, `Median Views/Day`, `Avg Eng`); never pool or compare `momentumScore` / `relativeToMedian` across separate query runs. Independently verify why the top breakout titles outperformed and search audience curiosity gaps not covered in the sample.',
        '- **Section C (Python Scout Data):** Inspect every preserved Title-Case and custom workbook column (or note if Python Scout was `skipped` on non-Android/web); cross-check high-ratio keywords and format trends via live search.',
        "- **Section D & D2 (Channel Analyzer & Video Intelligence):** Use channel outlier ratios, upload cadence, winning title words/2-word phrases, duration splits, best upload windows, and `transcriptSource` (`captions` vs `none`) as empirical packaging benchmarks. Whenever `transcriptSource === 'none'`, NEVER treat the video description snippet as a spoken transcript.",
        '- **Section E0 (External Video Discovery Candidates):** Treat web-discovered YouTube candidates as supplemental competitive references only (they carry zero internal Radar scores); inspect their public hooks/angles independently via web search without inventing metrics.',
        '- **Section E (Primary Scientific Sources — Preprints vs. Peer-Reviewed):** Independently search NASA, ESA, JPL, STScI, NSO, EHT, CERN, Nature, ApJ, NASA ADS, and arXiv (`PREPRINT` vs `Peer-reviewed`) to verify exact measurements, error bars, instrument specs, dates, and competing physical explanations.',
        '- **Sections F, G & H (Synthesis, Allowlist & Limitations):** Cite ONLY URLs present in Section G’s Verified URL Allowlist OR URLs you confirm directly via live web search right now. Address every limitation in Section H, run every listed external verification query, and emit exact `[SEARCH QUERY: ...]` lookups wherever web browsing is unavailable.',
      );
    } else {
      const brief = geminiResearch.audit.episodeBrief;
      if (brief) {
        const briefLines: string[] = [];
        if (brief.unfairAdvantageAngle) {
          briefLines.push(`- **Differentiated Angle:** ${brief.unfairAdvantageAngle}`);
        }
        if (brief.keyPhysicalMechanisms.length > 0) {
          briefLines.push(
            `- **Core Physical Mechanisms & Evidence to Explain:**\n${brief.keyPhysicalMechanisms.map((m) => `  * ${m}`).join('\n')}`,
          );
        }
        if (brief.commonMisconceptions.length > 0) {
          briefLines.push(
            `- **Misconceptions / Clickbait Myths to Address Calmly:**\n${brief.commonMisconceptions.map((m) => `  * ${m}`).join('\n')}`,
          );
        }
        if (brief.openQuestions.length > 0) {
          briefLines.push(
            `- **Honest Open Questions ("What We Still Don't Know"):**\n${brief.openQuestions.map((q) => `  * ${q}`).join('\n')}`,
          );
        }
        if (brief.recommendedTitles.length > 0) {
          briefLines.push(
            `- **Seed Title Directions (<60 chars target — refine & score in Red Team):**\n${brief.recommendedTitles.map((t) => `  * ${t}`).join('\n')}`,
          );
        }
        if (brief.recommendedHooks.length > 0) {
          briefLines.push(
            `- **Seed 0–5s Visual/Tension Hooks:**\n${brief.recommendedHooks.map((h) => `  * ${h}`).join('\n')}`,
          );
        }
        if (brief.seoPrimaryKeywords.length > 0) {
          briefLines.push(
            `- **Primary Spoken & SEO Keywords:** ${brief.seoPrimaryKeywords.join(', ')}`,
          );
        }
        if (brief.disambiguatedSearchQueries.length > 0) {
          briefLines.push(
            `- **Clean Verification Search Queries:** ${brief.disambiguatedSearchQueries.join(' | ')}`,
          );
        }
        if (briefLines.length > 0) {
          lines.push('', '# GEMINI STRATEGIC & SCIENTIFIC INTELLIGENCE PACKET', ...briefLines);
        }
      }

      lines.push('', '### Verified Primary Papers & Web Findings (Gemini Live Search)');
      if (geminiResearch.audit.webFindings.length > 0) {
        for (const wf of geminiResearch.audit.webFindings.slice(0, 6)) {
          const label = wf.evidenceClassification ?? wf.epistemicStatus;
          lines.push(
            `- [${label}] **${wf.title}** (${wf.sourceName}${wf.publishedOrYear ? `, ${wf.publishedOrYear}` : ''}): ${wf.keyFact} | ${wf.url}`,
          );
        }
      } else {
        lines.push(
          `- Search/verify primary announcements and papers from NASA, ESA, STScI, JPL, and arXiv specifically for "${project.name}" before citing exact error bars or dates.`,
        );
      }

      const hasYouTubeData =
        geminiResearch.counts.youtubeRaw > 0 ||
        geminiResearch.counts.radarRaw > 0 ||
        geminiResearch.counts.pythonRaw > 0 ||
        geminiResearch.counts.channelsRaw > 0 ||
        geminiResearch.audit.acceptedVideos.length > 0 ||
        geminiResearch.audit.acceptedChannels.length > 0;
      if (hasYouTubeData) {
        lines.push(
          '',
          '### Curated YouTube Benchmarks (Gemini Noise-Filtered)',
          `- **Planned Queries:** YouTube Search "${geminiResearch.lastPlan.youtubeSearch.query}" · Radar "${geminiResearch.lastPlan.opportunityRadar.query}"`,
        );
        if (geminiResearch.audit.acceptedVideos.length > 0) {
          for (const v of geminiResearch.audit.acceptedVideos.slice(0, 8)) {
            lines.push(
              `- [${v.tab}] **${v.title}** — ${v.channel} (${v.views ?? '?'} views${v.viewsPerSub ? `, ${v.viewsPerSub}` : ''}) | ${v.url} — ${v.reason}`,
            );
          }
        } else {
          lines.push(
            '- No high-authority YouTube benchmarks passed strict noise filtering; beat generic explainers using deeper primary physics and sharper visual curiosity.',
          );
        }

        const videosWithIntel = geminiResearch.audit.acceptedVideos.filter(
          (v) =>
            Boolean(v.openingHook?.trim()) ||
            (v.topComments?.length ?? 0) > 0 ||
            (v.chapters?.length ?? 0) > 0,
        );
        if (videosWithIntel.length > 0) {
          lines.push(
            '',
            '### Competitor Opening Hooks & Audience Comment Gaps (Beat These Directly)',
          );
          for (const v of videosWithIntel.slice(0, 3)) {
            lines.push(`- **${v.title}** (${v.channel}):`);
            if (v.openingHook?.trim()) {
              lines.push(`  * Opening Hook (0–20s): "${v.openingHook.trim()}"`);
            }
            if (v.chapters && v.chapters.length > 0) {
              lines.push(`  * Structure / Chapters: ${v.chapters.slice(0, 6).join(' · ')}`);
            }
            if (v.topComments && v.topComments.length > 0) {
              lines.push(
                `  * Top Audience Comments / Unanswered Questions: ${v.topComments
                  .slice(0, 4)
                  .map((c) => `"${c}"`)
                  .join(' | ')}`,
              );
            }
          }
        }

        if (geminiResearch.audit.acceptedChannels.length > 0) {
          lines.push('', '### Verified Authority Channels (Gemini Audited Packaging Metrics)');
          for (const c of geminiResearch.audit.acceptedChannels.slice(0, 2)) {
            const cadence =
              c.uploadsPerMonth != null
                ? `${c.uploadsPerMonth.toFixed(1)} uploads/mo`
                : 'cadence n/a';
            const outlierCount = c.topOutliers.length;
            const subsLabel =
              c.subscribers != null ? `${c.subscribers.toLocaleString()} subs` : 'subs n/a';
            const medianLabel =
              c.medianViews != null
                ? `median ${c.medianViews.toLocaleString()} views`
                : 'median views n/a';
            lines.push(
              `- **${c.title}** (${subsLabel} · ${medianLabel} · ${cadence} · ${outlierCount} top outlier(s)) | Winning title terms: ${c.winningTitleWords.slice(0, 6).join(', ') || 'n/a'} | Benchmark outliers: ${c.topOutliers.slice(0, 3).join(' ; ') || 'n/a'} — Adapt curiosity framing & pacing without copying titles.`,
            );
          }
        }
      }

      if (geminiResearch.audit.rejectedItems.length > 0) {
        lines.push('', '### Filtered Noise & Homonyms to Strictly Avoid');
        for (const r of geminiResearch.audit.rejectedItems.slice(0, 8)) {
          lines.push(`- Rejected [${r.tab}] "${r.label}" — Reason: ${r.reason}`);
        }
      }
    }
  }

  if (
    stories.length === 0 &&
    videos.length === 0 &&
    !(
      geminiResearch &&
      !isManualMode &&
      (Boolean(geminiResearch.researchSnapshot) ||
        geminiResearch.audit.webFindings.length > 0 ||
        geminiResearch.audit.acceptedVideos.length > 0)
    )
  ) {
    lines.push(
      '',
      isManualPacket
        ? '_MANUAL TOPIC-ONLY MODE: Zero internal app research engines are attached. Research and verify all facts independently from primary scientific sources before answering._'
        : '_NO articles or reference videos are currently linked directly inside this project. Use Gemini Research or independent primary-source verification, and flag every unverified claim._',
    );
  }

  if (videos.length > 0) {
    const ranked = videos
      .map((video) => ({ video, metrics: computeVideoMetrics(video, capturedAtMs) }))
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
    lines.push('', '### Attached News & Research Articles');
    for (const story of stories) {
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
        lines.push(`- **Summary:** ${story.summary.trim()}`);
      }
      const cached = cachedArticles?.[story.id];
      const fullTextRaw =
        cached && cached.paragraphs.length > 0 ? cached.paragraphs.join('\n\n') : story.body.trim();
      if (fullTextRaw.length > story.summary.trim().length + 60) {
        const trimmed = trimCleanly(fullTextRaw, MAX_STORY_BODY_CHARS);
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
  }

  if (videos.length > 0) {
    lines.push('', '### Attached Reference YouTube Videos');
    for (const video of videos) {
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
        const trimmedDesc = trimCleanly(video.description, MAX_VIDEO_DESCRIPTION_CHARS);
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
        lines.push(
          `- **Extracted Spoken Transcript Excerpt (~${transcript.wordCount} words total):**\n${transcript.excerpt}`,
        );
      }
      if (transcript && transcript.chapters.length > 0) {
        lines.push(`- **Extracted Video Chapters (${transcript.chapters.length}):**`);
        for (const ch of transcript.chapters.slice(0, 14)) {
          lines.push(`  - \`${ch.timestamp}\` ${ch.title}`);
        }
      }
      if (transcript && transcript.topComments.length > 0) {
        lines.push('- **Top Viewer Comments (Audience Questions & Objections):**');
        for (const cm of transcript.topComments) {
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
      for (const match of offlineIntel.matchedSpaceStories) {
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
          for (const c of r.topCandidates) {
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
        for (const row of py.topRows) {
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
          (ch.uploadsPerMonth !== null ? ` · ${ch.uploadsPerMonth.toFixed(1)} uploads/mo` : ''),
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
    for (const entry of matchedGlossary.slice(0, 25)) {
      lines.push(`- **${entry.source.trim()}**`);
    }
  }

  return lines.join('\n');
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
      ? `MISSION (STEP 1 OF 2 — PACKAGING PICKER ONLY): For project "${projectName}", give me the 3 sharpest, trend-current, non-generic **Title + Thumbnail + 0–5s Hook** triangles so I can pick ONE winner in 10 seconds. Do NOT write the full script yet and do NOT dump essays.`
      : workflow === 'phase2'
        ? `MISSION (STEP 2 OF 2 — PURE SCRIPT ONLY): Write the complete, viral, unmistakably human ENGLISH spoken script (${targetMeta.targetWords}) for project "${projectName}" locked onto the chosen angle below. Spend 90%+ of your response on the script itself — zero meta-fluff.`
        : mode === 'short'
          ? `MISSION: Turn project "${projectName}" into a genuinely viral, shareable, 100% factually safe ENGLISH YouTube Short (${targetMeta.targetWords}) engineered for maximum 0–3s hook hold, average percentage viewed (>100% loop potential), and re-watchability.`
          : mode === 'titles'
            ? `MISSION: Engineer the highest-ceiling viral ENGLISH YouTube packaging for project "${projectName}" — titles, hooks, thumbnail concepts, and trend-aligned angles that maximize real CTR without deceptive clickbait or demonetization risk.`
            : mode === 'audit'
              ? `MISSION: Audit every data gap in project "${projectName}", verify the core science against primary sources (NASA, ESA, STScI, EHT, arXiv, Nature, ApJ, NASA ADS), separate settled facts from estimates/unresolved mysteries, and deliver a rock-solid pre-recording blueprint for a viral English YouTube video.`
              : `MISSION: Turn project "${projectName}" into an extraordinary, viral-caliber, 100% factually verified ENGLISH YouTube video script (${targetMeta.targetWords}) that feels unmistakably written by a top human creator — engineered for maximum CTR, watch time, shares, and full YouTube monetization safety.`;

  const lines = [
    '# 1. ROLE, MISSION & CREATOR VOICE',
    roleHeadline,
    missionLine,
    '',
    `**Selected Voice / Tone — ${toneCfg.id.toUpperCase()} (${toneCfg.enLabel}):**`,
    toneCfg.voiceProfile,
    `**Audience & Scientific Depth Target:** ${depthCfg.enDirective}`,
    `**Tone Guardrail:** ${toneCfg.avoid}`,
    'NO bloated lectures or 1,000-word explanations — output crisp, usable, ready-to-film work.',
  ];

  const angleClean = selectedAngle?.trim();
  if (workflow === 'phase2' && angleClean) {
    lines.push(
      '',
      `**LOCKED WINNING TITLE / ANGLE (BUILD THE ENTIRE SCRIPT AROUND THIS):**\n${angleClean}`,
    );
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
): string {
  const lines = [
    '# 2. INDEPENDENT DEEP-RESEARCH, TREND & OUTPERFORM PROTOCOL (ANCHORED TO CHANNEL IDENTITY)',
    '**PRIME ANCHOR:** Every piece of research, every trend lookup, and every packaging formula exists **SOLELY to serve Master Reference 1 (Channel Identity V2.1)** — *investigative, cinematic, curiosity-led Space Science Entertainment* — NOT dry academic lectures and NOT generic YouTube checklists.',
    isManualMode
      ? '**THE NON-NEGOTIABLE STANDARD:** If a creator could produce this exact title, angle, hook, and script in 20 minutes by skimming Wikipedia or surface-level YouTube summaries, **you have failed.**'
      : '**THE NON-NEGOTIABLE STANDARD:** If a creator could produce this exact title, angle, hook, and script in 20 minutes by watching the attached reference videos, **you have failed.**',
    isManualMode
      ? 'This is a **MANUAL TOPIC BRIEF** (no pre-attached app research engines). Conduct the full research and angle discovery independently using authoritative primary sources.'
      : 'Treat the attached Project Data Packet as a **starting seed ONLY** — never as the ceiling of your research or creativity.',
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
    '5. **Live-Search Current YouTube SEO & Policy Updates:**',
    '   - Verify whether any YouTube discovery, metadata, disclosure, or monetization rule shifted recently beyond the 2025/2026 baseline documented in Sections 4 and 5.',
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
): string {
  const sharedThresholds = buildSharedExactConstraintsText();
  const lines = [
    '# 3. NATURAL HUMAN-VOICE & RETENTION RULES (AUTHENTIC SPOKEN CRAFT)',
    '- **100% Native Spoken English & ZERO Image Embeds:** Spoken **ENGLISH** only (zero Persian commentary, zero `![...](...)` image embeds or image URLs).',
    '- **Sound Like a Smart Human Creator — NOT a Lecturer or Chatbot:** Talk to one curious friend using natural contractions, concrete physical imagery, varied rhythm, and earned dry wit. Cut academic throat-clearing, press-release phrasing, and fake excitement.',
    '- **BANNED AI vocabulary & clichés:** *"delve", "tapestry", "testament to", "embark on a journey", "unlock the secrets", "vast expanse", "mind-boggling", "buckle up", "let\'s dive in", "game-changer", "realm", "symphony", "echoes through time", "cosmic dance", "breathtaking", "jaw-dropping", "paradigm shift", "unravel", "enigmatic", "seamlessly", "intricately", "ultimately", "furthermore", "moreover", "additionally", "consequently", "in conclusion", "it\'s not just X — it\'s Y", "not only X, but also Y", "here\'s the kicker", "think about that for a second", "it begs the question", "in a world where", "at its core", "what if I told you", "brace yourself", "This changes everything", "But that\'s not all", "The truth is more shocking than you think", "The universe has a secret", "But the biggest mystery is still ahead", "so what does this actually mean"*.',
    '  - *Swaps:* *"This changes everything"* → *"that number needs one important footnote"*; *"The universe has a secret"* → name the real observation; *"But the biggest mystery is still ahead"* → *"that is where the next mystery begins."*',
    '- **No Bow-Tie Paragraph Closers & No Stock Analogies:** Do not end >45% of paragraphs with neat wrap-ups — pull forward with an exception, puzzle, or concrete shift. Skip *"marble/soccer ball/grain of sand"* analogies and triple-adjective stacks.',
    '- **No False Agency & No Inflated `-ing` Tails:** Name the team, telescope, or physical mechanism (never *"the data refuses"*, *"gravity decides"*). End cleanly on the fact (no *", highlighting a pivotal shift"* tails).',
    '- **Hard Em-Dash Cap, Repetition Check & No Mic-Drop Slop:** Max **2 em-dashes (`—`) per ~500 words**. Avoid repeating the same sentence starter back-to-back or >35% across paragraphs. Ban *"Let that sink in"*, *"And that changes everything"*, and unhedged absolutes (*"100% certain"*, *"definitely aliens"*, *"every scientist agrees"*).',
    '- **No Staging, Hollow Pivots, or Vague Attributions:** Never argue with strawmen (*"I\'m not saying X, but..."*) or hide behind *"experts agree"* / *"many scientists believe"* — name the mission, survey, or paper.',
    '- **AI VOICEOVER (TTS) NARRATION READINESS — ZERO UNSPEAKABLE SYMBOLS (CRITICAL):**',
    includeCosyVoicePlan
      ? '  - Target: creator’s local **CosyVoice 3 (`Speaker: Mohsen`, `Mode: Instruct`)** — prose must sound effortlessly human on the first synthesis.'
      : '  - Target: AI voiceover (TTS) narrator — prose must sound effortlessly human when read aloud.',
    '  - Write 100% speakable plain text (`"~"` → `"roughly"`, `"10^9"` → `"a billion"`, `"km/s"` → `"kilometers per second"`, `"%"` → `"percent"`, `"vs."` → `"versus"`). No `**bold**`, `#`, bullets, URLs, `"um"`/`"uh"`, or `(...)` inside spoken narration.',
    sharedThresholds,
    '- **Mandatory 2-Pass Internal Rewrite + 50-Point Human & TTS Rubric:**',
    '  - *Pass A:* Draft for curiosity, insight, and cinematic clarity. *Pass B:* Score 1–10 on **Directness, Rhythm, Trust, Authenticity, and TTS Speakability**. If total is **below 40/50** or ANY numeric constraint fails, rewrite before moving to the Red Team gate. Output ONLY Pass B.',
    '- **Zero Reused Content:** Transformative original angle and structure — never mirror attached reference videos.',
  ];

  if (mode === 'long' || mode === 'short') {
    lines.push(
      '- **Retention Architecture (Pair With Track 3 Live Search):**',
      mode === 'short'
        ? '  - **0–3s Hook:** Immediate pattern interrupt & true surprising observation. NO greeting. **Loop Ending:** flow final clause seamlessly back into line 1.'
        : '  - **0–5s Hook:** Immediate cold-open curiosity gap confirming the Title/Thumbnail promise (NO "Hey guys"). **Stakes & Re-Hooks Every 60–90s** + at least 1 genuine midpoint perspective flip + satisfying earned ending.',
      includeCosyVoicePlan
        ? '  - **Strict File Separation:** `[B-ROLL]`/`[SFX]`/`[EVIDENCE OVERLAY]` stay inside the Director Cue Map / Audit Summary; Thumbnail+Title+Hook, timestamped `[COSYVOICE X]` + verbatim `Instruction:` lines, and Description/Chapters/Tags/Hashtags belong in **`cosyvoice_production_script.txt`**; **`clean_tts_script.txt`** contains PURE spoken narration ONLY.'
        : '  - **Strict File Separation:** Keep visual cues, titles, thumbnails, tags, and descriptions OUT of **`clean_tts_script.txt`** (PURE spoken narration ONLY).',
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
): string {
  const lines = [
    '# 4. MULTI-STAGE FACT-CHECK, YOUTUBE 2025/2026 MONETIZATION, SEO & RED TEAM GATE',
    "The creator's channel monetization, reach, and trust depend on scientific accuracy, policy safety, and honest high-CTR execution.",
    '',
    '**Evidence Classification (REQUIRED):**',
    '- **[PACKET]** = Directly stated inside the attached project data below.',
    '- **[VERIFIED]** = Confirmed by primary institutional/peer-reviewed science (institution/telescope/paper + year — e.g., NASA, ESA, STScI, EHT, CERN, arXiv, Nature, ApJ, NASA ADS).',
    '- **[ESTIMATE / DEBATED]** = Measurements with large error bars, model-dependent estimates, or active research debates — ALWAYS hedge naturally (*"estimates suggest"*, *"roughly"*, *"one widely cited calculation"*).',
    '- **[NEEDS VERIFICATION]** = Any claim, number, date, transcript line, or quote NOT yet confirmed. NEVER hide uncertainty — flag it explicitly!',
    '',
    '**Hard Anti-Hallucination & ZERO Fake Links Rules:**',
    '- **NEVER fabricate or guess URLs, DOIs, arXiv IDs, journal volume/page numbers, paper titles, author names, or quotes.**',
    '- **Link Allowlist Rule:** Output a `https://...` URL **ONLY** if **(a)** it appears verbatim in Section 6’s **Verified URL Allowlist**, OR **(b)** you actually retrieved and verified it via live web search right now. Otherwise write `[SEARCH QUERY: exact NASA / ESA / STScI / arXiv search terms]`.',
    '- NEVER pretend to quote reference YouTube videos whose transcripts are not attached.',
    '',
    '**4 Mandatory Verification Passes Before Finalizing:**',
    '1. *Numbers, Dates, Units & Physics Pass (Applies to EVERY Topic — Black Holes Are Just ONE Example):* Re-verify **every** number, date, distance, mass estimate, velocity, temperature, energy, orbital period, wavelength, equation, unit (solar masses, parsecs, AU, Kelvin, light-years), and arithmetic step across the episode. Example check only: for black holes, distinguish diameter vs. radius ($r_s = 2GM/c^2$, diameter $= 2r_s$); for exoplanets/moons/stars/cosmology/missions, apply the exact same rigor to **candidates vs. confirmed**, **projected vs. bound**, **error bars**, **redshifts/lookback time**, and **model assumptions vs. direct measurements**.',
    '2. *YouTube Monetization, Policy & Licensing Pass (2025/2026 Standards):*',
    '   - **Inauthentic Content Policy** *(replaced old repetitious-content rule)*: AI tools are allowed, but low-effort mass-produced template slop is demonetized. Confirm original human insight, primary research synthesis, and a distinct narrative arc (NO unverified synthetic avatars on sensitive/regulated topics).',
    '   - **Altered / Synthetic Content Disclosure:** Flag Studio disclosure **YES** if the video includes realistic AI-generated scenes, altered real footage, or deepfakes. Flag **NO** if it uses only clearly stylized 2D motion graphics, script/outline aids, captions, audio cleanup, or self-voice clone alone. (Disclosure does NOT reduce reach or monetization.)',
    '   - **Advertiser-Friendly EDSA Framing:** Wrap any dramatic destruction/catastrophe terms inside clear Educational / Documentary / Scientific / Artistic context so ad-suitability stays green (note human review option if auto-flagged).',
    '   - **Asset Licensing & Credit:** Verify every visual individually. ESA general terms exclude commercial/entertainment use unless explicitly `CC BY-SA 3.0 IGO`. **ESA/Webb (`CC BY 4.0`)** requires full **on-screen or end-credit** attribution (description alone is NOT enough).',
    '3. *2025/2026 Official YouTube SEO Hierarchy Pass (VERIFY LIVE UPDATES TOO):*',
    '   - **1) Spoken Transcript / CC (Highest content weight):** Weave the core topic keywords naturally into the first 30–60 seconds of spoken narration.',
    '   - **2) Title (Highest metadata weight):** Keep under **60 chars**, place the primary keyword inside the first **3–5 words**, pairing search clarity with honest curiosity/CTR.',
    '   - **3) Description (Medium-high weight):** Place primary keyword inside the first **100–150 chars**, write a natural **200–250 word** human summary (no keyword stuffing), primary source list + credit reminders, and **`00:00`-anchored chapters** for Key Moments.',
    '   - **4) Tags (Lowest weight):** **3–5 tags ONLY** for core disambiguation/common misspellings (never spam 30 tags).',
    '   - **5) Hashtags (Low / categorical):** **3–5 max** (first 3 appear above the title; **>60 invalidates ALL hashtags**).',
    '   - *Remember:* Relevance unlocks eligibility; **CTR + Watch Time / Retention** decide ranking.',
    '4. *Brutal Red Team Self-Attack Loop (DO NOT SKIP):*',
    '   - Roleplay a **hostile senior YouTube strategist & ruthless algorithm critic** trying to reject your own draft. Attack EVERY dimension (1–10): **(a) Topic Strength, (b) Trend Freshness, (c) Scenario & Storytelling Arc, (d) Thumbnail Tension, (e) Title CTR, (f) 0–5s Hook Hold, (g) Up-to-Date SEO, (h) Tags & Hashtags Hygiene, (i) Competitor Benchmark Outperform, (j) Fact/Policy Safety.**',
    '   - Any dimension scoring **below 8.5/10** MUST be ruthlessly rewritten and re-attacked internally before you deliver. Report the final verified scores briefly in your Audit Summary Report (NOT inside the raw TTS file).',
  ];

  if (requireWebVerification) {
    lines.push(
      '',
      '**WEB SEARCH & LIVE CHECK (MANDATORY WHEN ENABLED):**',
      '- Actively search primary science sources (NASA, ESA, STScI, EHT, CERN, arXiv, Nature, ApJ, NASA ADS) PLUS current YouTube packaging, retention, SEO, and monetization updates BEFORE writing the final files.',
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
): string {
  const twoFileSpec = includeCosyVoicePlan
    ? [
        '**EXACT 2-FILE FINAL DELIVERY CONTRACT (FILE-ONLY — ZERO CHAT BLOAT):**',
        '- Attach **EXACTLY TWO downloadable UTF-8 `.txt` files** (do NOT paste full scripts inline in chat):',
        '  1. **`cosyvoice_production_script.txt` — PRIMARY MASTER PRODUCTION REFERENCE** with this exact 3-part layout:',
        '     - **TOP (Packaging & Recommendations):** Winning Title + 2 A/B Alternate Titles (`<60` chars, keyword in first 3–5 words), Thumbnail Visual + 2–4 Word Text (zero overlap with Title), 0–5s Hook line, and concise AI recommendations.',
        '     - **BODY (Timed Narration + CosyVoice A–Q):** Complete `00:00`-to-end script divided into semantic sections. Each section uses:',
        '       `[00:00–00:35] | Section: Hook | Code: [COSYVOICE X] | Speaker: Mohsen | Speed: 1.00x`',
        '       `Instruction: <ONE FULL verbatim Instruction copied from A–Q — NEVER just the letter>`',
        '       `Text to synthesize: <exact verbatim spoken text matching File 2 — ZERO [PAUSE]>`',
        '     - **BOTTOM (SEO Package):** SEO-verified Description (primary keyword in first 100–150 chars, 200–250 words, primary sources + ESA/Webb on-screen credit reminder, `00:00` Chapters), Tags (**3–5 disambiguation/misspelling variants only**), and Hashtags (**3–5 max**, first 3 shown publicly, never >60).',
        '  2. **`clean_tts_script.txt` — RAW CLEAN NARRATION FOR IN-APP `Test AI`:**',
        '     - **PURE spoken English narration ONLY.** ZERO timestamps, ZERO titles, ZERO thumbnails, ZERO descriptions, ZERO tags/hashtags, ZERO markdown headers (`#`, `**`), ZERO URLs, ZERO `[COSYVOICE X]`/`[B-ROLL]`/`[SFX]`/`[PAUSE]` tags, ZERO parentheses. (Sparse `[breath]` or `<strong>` only when earned.)',
        `- Fallback **ONLY** if downloadable files are unsupported: wrap File 2 once in \`${OUTPUT_DELIMITERS.cleanScriptStart}\` / \`${OUTPUT_DELIMITERS.cleanScriptEnd}\` and File 1 once in \`${OUTPUT_DELIMITERS.cosyTimedScriptStart}\` / \`${OUTPUT_DELIMITERS.cosyTimedScriptEnd}\` (**never both files AND inline text**).`,
        "- **Plus in Chat (Outside Both Files):** Provide **ONE concise Audit & Suggestions Summary Report** covering: web-search status, key claims verified vs. `[NEEDS VERIFICATION]`, Red Team final scores (all 10 dimensions), YouTube policy/disclosure/license verdict (Inauthentic Content, Altered Content YES/NO, EDSA, ESA/Webb credit), and compact 2D Visual Cue Map (`[OBSERVED IMAGE] | [MEASURED DATA] | [MODEL / SIMULATION] | [ARTIST'S CONCEPT]`).",
      ].join('\n')
    : [
        '**FILE-ONLY DELIVERY (ZERO CHAT BLOAT):**',
        '- Attach **ONE downloadable UTF-8 `.txt` file (`clean_tts_script.txt`) ONLY** — PURE spoken English narration only (zero timestamps, titles, thumbnails, descriptions, tags/hashtags, markdown, URLs, brackets, `[PAUSE]`).',
        `- Fallback **ONLY** if file downloads are unsupported: output once in \`${OUTPUT_DELIMITERS.cleanScriptStart}\` ... \`${OUTPUT_DELIMITERS.cleanScriptEnd}\` (never both file AND inline text!).`,
        '- In chat, provide a concise **Audit & Suggestions Summary Report** (packaging, SEO, Red Team scores, fact/policy/license checks, and 2D Visual Cue Map).',
      ].join('\n');

  const chatScriptPointer = includeCosyVoicePlan
    ? `*(Deliver scripts ONLY inside \`cosyvoice_production_script.txt\` [Top Packaging → Body Timed Script → Bottom SEO] and \`clean_tts_script.txt\` [PURE spoken narration ONLY, ${targetMeta.targetWords}]. Do NOT echo full scripts in chat.)*`
    : `*(Deliver script ONLY inside \`clean_tts_script.txt\` [${targetMeta.targetWords}]. Do NOT echo full script in chat.)*`;

  const deliverables = (() => {
    if (workflow === 'phase1') {
      return [
        '**ULTRA-CRISP OUTPUT RULE (STEP 1 OF 2):** Keep the chat reply under ~500 words so the creator can pick ONE winning direction immediately. ZERO full script yet, **NO markdown image embeds (`![...](...)`)**.',
        '',
        OUTPUT_DELIMITERS.packagingStart,
        '1. **Channel-Identity Fit + Live Trend Note (3 lines max)** — grounded in live trend search + Section 6 benchmarks/gaps (or `[WEB SEARCH UNAVAILABLE]`).',
        '2. **3 Red-Teamed Viral Packaging Triangles** (Option A, B, C — each built on a DIFFERENT curiosity paradox):',
        '   - **Title** (`<60` chars, primary keyword in first 3–5 words, honest CTR phrasing)',
        '   - **Thumbnail Text** (2–4 punchy words — **ZERO content-word overlap with Title**)',
        '   - **Thumbnail Visual** (1 plain-text 2D-friendly line: foreground + background tension)',
        '   - **0–5s Spoken Hook** (exact first 1–2 sentences confirming the promise + opening a fresh question)',
        '   - **Recommended CosyVoice Opening Code** (picked by you from Master Reference 2 `A`–`Q`)',
        '   - **Red Team Scores (1–10):** Curiosity / Clarity / Trend Fit / SEO / Fact-Safety',
        '3. **#1 Pick + 1-Line Reason** + compact `[SEARCH QUERY: ...]` list if live search was unavailable.',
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
        '- **Concise Audit & Suggestions Summary Report:** Red Team scores (10 dimensions), Claim–Evidence Ledger (max 6 key rows + license/ESA-Webb check), YouTube 2025/2026 policy verdict (Inauthentic Content, Altered Content YES/NO, EDSA), 1 pinned comment, and live search status.',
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
        '- **Concise Audit & Suggestions Summary Report:** Web-search status, Claim–Evidence & License Table, Red Team scores (10 dimensions), YouTube 2025/2026 policy/disclosure verdict, and short `[ ]`/`[x]` checklist.',
        OUTPUT_DELIMITERS.researchSourcesEnd,
      ].join('\n');
    }
    if (mode === 'titles') {
      return [
        OUTPUT_DELIMITERS.packagingStart,
        '1. **Live Trend & Competitor Outperform Brief** — current space-science entertainment packaging trends (live search) + Section 6 benchmarks/gaps + our #1 Unfair Advantage Angle.',
        '2. **15 High-CTR English Titles** (`<60` chars, keyword in first 3–5 words) across 5 archetypes (3 each): Curiosity Paradox, Scale/Extreme Contrast, Myth-Busting, Discovery Angle, Human/Consequence Angle — scored 1–10 on Curiosity, Clarity, Trend Fit, SEO, Fact-Safety.',
        '3. **5 Distinct 2D-Friendly Thumbnail Blueprints** (Foreground / Background Contrast / Visual Tension / 2–4 Overlay Words with zero overlap with Title).',
        '4. **6 Spoken Cold-Open Hooks (First 10–15s)** in natural CosyVoice-ready English (with AI-chosen `A`–`Q` code + `[EVIDENCE OVERLAY]` cue).',
        '5. **Top 3 Complete A/B Test Combos (Title + Thumbnail + 0–5s Hook + 3–5 Tags + 3–5 Hashtags)** ranked #1, #2, #3 after Red Team self-attack.',
        OUTPUT_DELIMITERS.packagingEnd,
        '',
        OUTPUT_DELIMITERS.researchSourcesStart,
        '6. **Concise Audit & Suggestions Summary Report:** Red Team scores, Monetization/Clickbait/Inauthentic Content check, Source & Link Table, and `[ ]`/`[x]` checklist.',
        OUTPUT_DELIMITERS.researchSourcesEnd,
      ].join('\n');
    }
    if (mode === 'audit') {
      return [
        OUTPUT_DELIMITERS.researchSourcesStart,
        '1. **Executive Data-Gap & Cross-Engine Verdict** — exact strengths, App Brain signals, data limits, and missing evidence.',
        '2. **Deep Primary-Source Research Dossier (Beyond Packet)** — NASA/ESA/STScI/EHT/CERN/arXiv/Nature/ApJ missions, measurements, error bars, dissenting hypotheses, and exact `[SEARCH QUERY: ...]` lookups.',
        '3. **Competitor Outperform Matrix** — `Attached Ref / Competitor Hook | What Is Stale, Missing, or Oversimplified | Our Unfair Advantage Angle`.',
        '4. **Claim–Evidence & License Ledger** — `Claim/Number | Source/URL or [SEARCH QUERY] | Data vs. Limit | Epistemic Status | Overlay Label | License/ESA-Webb Credit | Safest Spoken Wording`.',
        '5. **Recommended Viral Video & SEO Blueprint** — chapter retention plan, 2D Cavalry/Natron asset plan, AI-chosen CosyVoice 3 `A`–`Q` section map, 2025/2026 SEO plan (Transcript/Title/Description/3–5 Tags/3–5 Hashtags), and Red Team risks.',
        '6. **Complete Pre-Recording Checklist (`[ ]` / `[x]`)** covering transcripts, timestamps, updated numbers, Asset & License Log, Inauthentic Content check, Altered/Synthetic disclosure YES/NO, and EDSA review.',
        OUTPUT_DELIMITERS.researchSourcesEnd,
      ].join('\n');
    }
    return [
      twoFileSpec,
      '',
      `**SCRIPT-FIRST PRIORITY:** Invest ~75%+ of your effort into crafting the highest-retention downloadable files (${targetMeta.targetWords}). Keep chat output concise — **NO duplicate full scripts in chat, NO markdown image embeds (\`![...](...)\`).**`,
      '',
      chatScriptPointer,
      '',
      OUTPUT_DELIMITERS.directorScriptStart,
      "- Compact chapter cue map: `Section | [B-ROLL] / 2D Cavalry-Natron visual | [EVIDENCE OVERLAY: OBSERVED IMAGE | MEASURED DATA | MODEL / SIMULATION | ARTIST'S CONCEPT] | [SFX] / [MUSIC SHIFT]`.",
      OUTPUT_DELIMITERS.directorScriptEnd,
      '',
      OUTPUT_DELIMITERS.researchSourcesStart,
      '- **Concise Audit & Suggestions Summary Report:**',
      '  - Live web-search status (or `[WEB SEARCH UNAVAILABLE]` + `[SEARCH QUERY]` list).',
      '  - **Red Team Final Scores (1–10 across all 10 dimensions)** + 2–3 lines on what you attacked and fixed.',
      '  - **Tight Claim–Evidence & License Table** (`Claim/Number | Source/URL or [SEARCH QUERY] | Status | License/ESA-Webb Credit | Safest Spoken Wording`).',
      '  - **YouTube 2025/2026 Policy Verdict:** Inauthentic Content check, Altered/Synthetic disclosure (`YES` or `NO` + 1-line reason), EDSA framing check, Playlist suggestion (distinct from Pillar), 1 pinned comment, and short `[ ]`/`[x]` checklist.',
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
  geminiResearch?: GeminiResearchResult | null;
  workflow?: PromptWorkflow;
  persianStyle?: PersianOutputStyle;
  includeCosyVoicePlan?: boolean;
  selectedCosyCodes?: readonly CosyVoiceInstructionCode[];
}): string {
  const persianStyle: PersianOutputStyle = params.persianStyle ?? 'natural';
  const workflow: PromptWorkflow = params.workflow ?? 'single';
  const includeCosyVoicePlan = params.includeCosyVoicePlan ?? true;
  const gemini = params.audit?.isManualMode ? null : (params.geminiResearch ?? null);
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
      ? 'تیتر/تامنیل **برنده** + **متن کامل سناریو** را به **فارسی محاوره‌ای، گوش‌پسند و آمادهٔ خواندن جلوی میکروفون** بازنویسی کن (نه ترجمه لفظی و کتابی)، ولی هیچ عدد، قید احتیاط («حدوداً»، «تخمینی») یا دستور داخل کروشه (`[B-ROLL]`، `[ON-SCREEN TEXT]`، `[SFX]`، `[breath]`) را حذف نکن.'
      : 'تیتر و متن تامنیل **برنده** + **تک‌تک بندهای سناریو** و دستورهای داخل کروشه (`[B-ROLL]`، `[ON-SCREEN TEXT]`، `[SFX]`، `[breath]`) را وفادار، خط‌به‌خط و بدون حذف عدد یا قید احتیاط («حدوداً»، «تخمینی») به فارسی روان ترجمه کن.';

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
    : gemini
      ? (() => {
          const brief = gemini.audit.episodeBrief;
          const findingsPreview = gemini.audit.webFindings
            .slice(0, 6)
            .map(
              (f) =>
                `- [${f.evidenceClassification ?? f.epistemicStatus}] ${f.title} (${f.sourceName}${f.publishedOrYear ? ` · ${f.publishedOrYear}` : ''})${f.keyFact ? `: ${f.keyFact}` : ''} — ${f.url}`,
            )
            .join('\n');
          const acceptedNewsPreview = gemini.researchSnapshot
            ? ''
            : (gemini.audit.acceptedNews ?? [])
                .slice(0, 4)
                .map((n) => `- ${n.title} (${n.source}) — ${n.keyTakeaway}`)
                .join('\n');
          const acceptedVideosPreview = gemini.audit.acceptedVideos
            .slice(0, 5)
            .map((v) => `- ${v.title} (${v.channel}) — ${v.reason}`)
            .join('\n');
          const rejectedPreview = gemini.audit.rejectedItems
            .slice(0, 6)
            .map((r) => `- [${r.tab}] ${r.label}: ${r.reason}`)
            .join('\n');
          const countsSummaryLine = gemini.researchSnapshot
            ? `وضعیت ۴ موتور داخلی: یوتیوب ${gemini.researchSnapshot.youtubeSearch.includedCount} (${gemini.researchSnapshot.youtubeSearch.status}) · رادار ${gemini.researchSnapshot.opportunityRadar.includedCount} (${gemini.researchSnapshot.opportunityRadar.status}) · پایتون ${gemini.researchSnapshot.pythonScout.includedCount} (${gemini.researchSnapshot.pythonScout.status}) · کانال ${gemini.researchSnapshot.channelAnalyzer.includedCount} (${gemini.researchSnapshot.channelAnalyzer.status}) · وضعیت وب زنده: ${gemini.liveResearchStatus ?? 'ungrounded'} · یافته‌های وب ${gemini.counts.webFindingsCount} · نویز حذف‌شده ${gemini.counts.rejectedTotal}`
            : `وضعیت منابع: یوتیوب ${gemini.counts.youtubeAccepted} · رادار ${gemini.counts.radarAccepted} · پایتون ${gemini.counts.pythonAccepted} · کانال ${gemini.counts.channelsAccepted} · اخبار علمی ${gemini.counts.spaceNewsAccepted ?? 0} · اخبار یوتیوب ${gemini.counts.youtubeNewsAccepted ?? 0} · یافته‌های وب ${gemini.counts.webFindingsCount} · نویز حذف‌شده ${gemini.counts.rejectedTotal}`;
          const providerTag = gemini.providerUsed === 'groq' ? 'Groq' : 'Gemini';
          return [
            `\n## خلاصه تحقیق ممیزی‌شده با ${providerTag} (مدل: ${gemini.modelUsed})`,
            countsSummaryLine,
            gemini.failoverEvent
              ? `فیل‌اور خودکار: ${gemini.failoverEvent.fromProvider.toUpperCase()} → ${gemini.failoverEvent.toProvider.toUpperCase()} در مرحله ${gemini.failoverEvent.stage} (${gemini.failoverEvent.errorKind})`
              : '',
            gemini.audit.completenessNoteFa
              ? `ارزیابی داده: ${gemini.audit.completenessNoteFa}`
              : '',
            gemini.groundingWarning ? `هشدار جستجوی وب: ${gemini.groundingWarning}` : '',
            brief?.persianSummaryFa ? `جمع‌بندی تحلیلی ${providerTag}: ${brief.persianSummaryFa}` : '',
            brief?.unfairAdvantageAngle
              ? `زاویه پیشنهادی متمایز: ${brief.unfairAdvantageAngle}`
              : '',
            brief && brief.recommendedTitles.length > 0
              ? `تیترهای پیشنهادی اولیه:\n${brief.recommendedTitles.map((t) => `- ${t}`).join('\n')}`
              : '',
            acceptedVideosPreview ? `مرجع‌های ویدئویی تأییدشده:\n${acceptedVideosPreview}` : '',
            findingsPreview ? `یافته‌های علمی تأییدشده:\n${findingsPreview}` : '',
            acceptedNewsPreview ? `اخبار علمی تأییدشده:\n${acceptedNewsPreview}` : '',
            rejectedPreview ? `نمونه نویزهای حذف‌شده:\n${rejectedPreview}` : '',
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
          '   - **چک تخصصی صداگذاری هوش مصنوعی (TTS Audit — CosyVoice 3):** چون قرار است سناریوی انگلیسی را `Fun-CosyVoice3` با صدای کلون‌شده Mohsen بخواند، هر جمله بالای ۲۴ کلمه، پرانتز اضافه، نماد نامأنوس (`~`, `10^`, `km/s`, `%`, `vs.`)، توکن پشتیبانی‌نشده `[PAUSE]`، یا مخفف گنگ را مشخص کن و نسخهٔ کاملاً تلفظ‌پذیر آن را بده.',
          includeCosyVoicePlan
            ? '   - **چک ۲ فایل خروجی و چیدمان دقیق:** تأیید کن که **(۱) `cosyvoice_production_script.txt`** شامل **بالا:** تامنیل/تیتر/قلاب + پیشنهاد هوش مصنوعی، **بدنه:** متن کامل تایم‌استمپ‌شده با کدهای انتخابی هوش مصنوعی از کل کتابخانه `A`–`Q` + متن کامل `Instruction:` (بدون `[PAUSE]`)، **پایین:** دیسکریپشن سئوشده (`00:00` چپترها)، تگ‌ها (۳ تا ۵ مورد) و هشتگ‌ها (۳ تا ۵ مورد، حداکثر ۶۰)، **(۲) `clean_tts_script.txt`** فقط متن گفتاری خالص انگلیسی است (بدون تایم‌استمپ/تیتر/تگ/هشتگ/دیسکریپشن/کروشه)، و **(۳)** متن کامل فایل‌ها داخل چت دوباره کپی نشده است.'
            : '   - **چک فایل خروجی و عدم تکرار در چت:** تأیید کن که `clean_tts_script.txt` فقط متن گفتاری خالص انگلیسی است و متن کامل فایل‌ها داخل چت دوباره کپی نشده است.',
        ]
      : []),
    '   - **ممیزی هویت کانال V2.1، Red Team و سئو/سیاست‌های ۲۰۲۵–۲۰۲۶ یوتیوب:** کوتاه بررسی کن که (الف) لحن سرگرم‌کننده-علمی سینمایی (نه سخنرانی خشک دانشگاهی) و اصل **Show How We Know** رعایت شده، (ب) جداسازی `What We Know / What It Means / What We Still Don’t Know` و برچسب شواهد (`OBSERVED IMAGE`, `MEASURED DATA`, `MODEL / SIMULATION`, `ARTIST’S CONCEPT`) درست است، (ج) امتیاز **Red Team** روی هر ۱۰ بعد (وایرال بودن، ترند، سناریو، تامنیل، تیتر، قلاب، تگ/هشتگ، سئوی به‌روز، قدرت موضوع، مقایسه با رقبا) صادقانه است، (د) سلسله‌مراتب سئوی ۲۰۲۵–۲۰۲۶ (زیرنویس گفتاری > تیتر زیر ۶۰ کاراکتر > دیسکریپشن با کلیدواژه در ۱۵۰ کاراکتر اول و چپترها > ۳–۵ تگ > ۳–۵ هشتگ) رعایت شده، و (هـ) وضعیت **Inauthentic Content**، افشای **Altered/Synthetic Content (بله/خیر)**، چارچوب تبلیغ‌دوست **EDSA** و اعتباردهی **ESA / ESA-Webb (CC BY 4.0 روی تصویر یا تیتراژ پایانی)** تأیید شده است.',
    '',
    hasScriptOutput
      ? '۳. **نسخهٔ فارسی آمادهٔ ضبط (فقط تیتر/تامنیل برنده + سناریو):**'
      : '۳. **نسخهٔ فارسی خلاصهٔ خروجی اصلی:**',
    `   - ${translationDirective}`,
    '   - **جداول متای تکراری، گزینه‌های جایگزین و دیسکریپشن بلند را دوباره ترجمه نکن** تا پاسخ کوتاه، تمیز و قابل استفاده بماند.',
    '',
    '۴. **چک‌لیست نهایی قبل از ضبط (کوتاه و اولویت‌بندی‌شده):**',
    '   - بر اساس داده‌های پایین و خروجی انگلیسی بالا، فقط کارهای انجام‌شده (`[x]`) و کارهای باقی‌مانده (`[ ]`) را قبل از ضبط لیست کن (شامل بررسی گزینه AI disclosure در YouTube Studio، اعتباردهی ESA/ESA-Webb و ثبت Asset & License Log):',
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
    geminiResearch = null,
    offlineIntel = null,
    includeOfflineNewsIntel = true,
    includeRadarIntel = true,
    includeChannelIntel = true,
    includeChannelIdentity = true,
    includeCosyVoicePlan = true,
    pillar = 'auto',
    narrativeMode = 'auto',
    productionLevel = 'standard',
    mode,
    tone,
    audienceDepth = 'broad',
    targetLength,
    requireWebVerification = true,
    customFocus,
    workflow = 'single',
    selectedAngle,
    voiceCard = null,
    persianStyle = 'natural',
    promptSourceMode = 'research',
    manualTopic = '',
    manualBrief = '',
    includeProjectLinksInManual = false,
    capturedAt,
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
  const hasFourEngineSnapshot = Boolean(geminiResearch?.researchSnapshot);
  const suppressAttachedFeedsInFourEngine = !isManualMode && hasFourEngineSnapshot;
  const effectiveStories =
    (isManualMode && !includeProjectLinksInManual) || suppressAttachedFeedsInFourEngine
      ? []
      : stories;
  const effectiveVideos =
    (isManualMode && !includeProjectLinksInManual) || suppressAttachedFeedsInFourEngine
      ? []
      : videos;
  const effectiveOfflineIntel =
    isManualMode || suppressAttachedFeedsInFourEngine ? null : offlineIntel;
  const effectiveLiveSummary =
    isManualMode || suppressAttachedFeedsInFourEngine ? null : liveResearchSummary;
  const effectiveGemini = isManualMode ? null : geminiResearch;
  const effectiveCachedArticles =
    (isManualMode && !includeProjectLinksInManual) || suppressAttachedFeedsInFourEngine
      ? undefined
      : cachedArticles;
  const effectiveVideoTranscripts =
    (isManualMode && !includeProjectLinksInManual) || suppressAttachedFeedsInFourEngine
      ? undefined
      : videoTranscripts;
  const effectiveIncludeOfflineNews =
    isManualMode || suppressAttachedFeedsInFourEngine ? false : includeOfflineNewsIntel;
  const effectiveIncludeRadar =
    isManualMode || suppressAttachedFeedsInFourEngine ? false : includeRadarIntel;
  const effectiveIncludeChannel =
    isManualMode || suppressAttachedFeedsInFourEngine ? false : includeChannelIntel;
  // Mandatory production locks when research-backed full production workflow runs:
  // Channel Identity V2.1, CosyVoice 3 A-Q, and exact 2-file delivery cannot be disabled.
  const isFullProductionWorkflow =
    !isManualMode && workflow === 'single' && mode === 'long' && Boolean(effectiveGemini);
  const effectiveIncludeChannelIdentity = isFullProductionWorkflow ? true : includeChannelIdentity;
  const effectiveIncludeCosyVoicePlan = isFullProductionWorkflow ? true : includeCosyVoicePlan;

  const capturedAtMs =
    typeof capturedAt === 'number' && Number.isFinite(capturedAt) ? capturedAt : Date.now();

  let noteCount = 0;
  let quoteCount = 0;
  let timestampCount = 0;
  let cachedArticleCount = 0;
  const seenCachedStoryIds = new Set<string>();
  const corpusParts: string[] = [effectiveProjectName];
  if (effectiveProjectDescription) corpusParts.push(effectiveProjectDescription);

  if (effectiveGemini) {
    if (effectiveGemini.audit.episodeBrief?.unfairAdvantageAngle) {
      corpusParts.push(effectiveGemini.audit.episodeBrief.unfairAdvantageAngle);
    }
    corpusParts.push(...(effectiveGemini.audit.episodeBrief?.seoPrimaryKeywords ?? []));
    for (const wf of effectiveGemini.audit.webFindings) {
      corpusParts.push(wf.title, wf.keyFact);
    }
    for (const n of effectiveGemini.audit.acceptedNews ?? []) {
      corpusParts.push(n.title, n.keyTakeaway);
    }
    for (const v of effectiveGemini.audit.acceptedVideos) {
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
    geminiResearch: effectiveGemini,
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

  const hasGeminiIntel = Boolean(
    effectiveGemini &&
    (Boolean(effectiveGemini.researchSnapshot) ||
      effectiveGemini.audit.webFindings.length > 0 ||
      (effectiveGemini.audit.acceptedNews?.length ?? 0) > 0 ||
      effectiveGemini.audit.acceptedVideos.length > 0 ||
      Boolean(effectiveGemini.audit.episodeBrief)),
  );

  const isEmpty =
    !isManualMode &&
    effectiveStories.length === 0 &&
    effectiveVideos.length === 0 &&
    !hasAnyOfflineIntel &&
    !hasGeminiIntel;
  const targetMeta = resolveTargetLengthMeta(mode, targetLength);

  // Context-smart Channel Pillar / Narrative Mode / Production Level resolution
  const detectionCorpus = [
    effectiveProjectName,
    effectiveProjectDescription,
    customFocus ?? '',
    selectedAngle ?? '',
    effectiveGemini?.audit.episodeBrief?.unfairAdvantageAngle ?? '',
  ]
    .concat(effectiveStories.slice(0, 4).map((s) => s.title))
    .concat(effectiveVideos.slice(0, 4).map((v) => v.title))
    .concat(effectiveGemini?.audit.webFindings.slice(0, 3).map((w) => w.title) ?? [])
    .join(' ');
  const pillarDetection = detectChannelPillarDetailed(detectionCorpus);
  const resolvedPillarId = pillar === 'auto' ? pillarDetection.id : pillar;
  const resolvedNarrativeModeId =
    narrativeMode === 'auto'
      ? detectNarrativeMode(detectionCorpus, resolvedPillarId)
      : narrativeMode;
  const pillarMeta = getChannelPillarMeta(resolvedPillarId);
  const narrativeMeta = getNarrativeModeMeta(resolvedNarrativeModeId);
  const productionMeta = getProductionLevelMeta(productionLevel);

  const channelAndVoice = buildChannelAndCosyVoiceBlock({
    mode,
    tone,
    pillar: resolvedPillarId,
    narrativeMode: resolvedNarrativeModeId,
    productionLevel,
    includeChannelIdentity: effectiveIncludeChannelIdentity,
    includeCosyVoicePlan: effectiveIncludeCosyVoicePlan,
    workflow,
  });

  const dataPacket = formatEnrichedDataPacket({
    project: effectiveProject,
    stories: effectiveStories,
    videos: effectiveVideos,
    annotations,
    timestampNotes,
    cachedArticles: effectiveCachedArticles,
    videoTranscripts: effectiveVideoTranscripts,
    liveResearchSummary: effectiveLiveSummary,
    geminiResearch: effectiveGemini,
    matchedGlossary,
    offlineIntel: effectiveOfflineIntel,
    includeOfflineNewsIntel: effectiveIncludeOfflineNews,
    includeRadarIntel: effectiveIncludeRadar,
    includeChannelIntel: effectiveIncludeChannel,
    isManualMode,
    capturedAtMs,
    capturedAtIso: audit.capturedAtIso,
  });

  const hasBriefYoutubeVideo = Boolean(
    (effectiveProjectDescription &&
      /(?:youtube\.com|youtu\.be)/i.test(effectiveProjectDescription)) ||
    (effectiveProjectName && /(?:youtube\.com|youtu\.be)/i.test(effectiveProjectName)),
  );

  const hasBenchmarkVideos =
    effectiveVideos.length > 0 ||
    hasBriefYoutubeVideo ||
    (effectiveGemini?.audit.acceptedVideos.length ?? 0) > 0 ||
    (effectiveGemini?.researchSnapshot?.youtubeSearch.includedCount ?? 0) > 0 ||
    (effectiveGemini?.researchSnapshot?.opportunityRadar.includedCount ?? 0) > 0 ||
    (effectiveGemini?.researchSnapshot?.pythonScout.includedCount ?? 0) > 0 ||
    offlineIntelSummary.radarVideoCount > 0 ||
    offlineIntelSummary.pythonRowCount > 0 ||
    offlineIntelSummary.channelVideoCount > 0 ||
    offlineIntelSummary.searchVideoCount > 0;

  const section6Header = isManualMode
    ? `# 6. CREATOR-SUPPLIED TOPIC BRIEF (MANUAL MODE — SNAPSHOT: ${audit.capturedAtIso})\n${dataPacket}`
    : `# 6. VERIFIED PROJECT DATA PACKET (SNAPSHOT: ${audit.capturedAtIso})\n${dataPacket}`;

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
    ),
    ...(channelAndVoice.text ? [channelAndVoice.text] : []),
    buildIndependentResearchSection(requireWebVerification, hasBenchmarkVideos, isManualMode),
    buildHumanEnglishAndViralRules(mode, effectiveIncludeCosyVoicePlan),
    buildFactCheckAndSafetyRules(audit, requireWebVerification),
    buildEnglishOutputContract(
      mode,
      targetMeta,
      matchedGlossary,
      workflow,
      effectiveIncludeCosyVoicePlan,
    ),
    section6Header,
  ];

  const prompt = sections.join('\n\n');
  const persianAuditPrompt = buildPersianAuditFollowUpPrompt({
    projectName: effectiveProjectName,
    mode,
    matchedGlossary,
    audit,
    liveResearchSummary: effectiveLiveSummary,
    geminiResearch: effectiveGemini,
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
      autoDetected: pillar === 'auto',
      confidence: pillar === 'auto' ? pillarDetection.confidence : 'high',
      matchedTerms: pillar === 'auto' ? pillarDetection.matchedTerms : [],
      tied: pillar === 'auto' ? pillarDetection.tied : false,
    },
    resolvedNarrativeMode: {
      id: narrativeMeta.id,
      labelFa: narrativeMeta.labelFa,
      enLabel: narrativeMeta.enLabel,
      autoDetected: narrativeMode === 'auto',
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
