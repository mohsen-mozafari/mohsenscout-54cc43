import type { LiveResearchSummary } from './live-research-types';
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

export const AUDIENCE_DEPTH_OPTIONS: ReadonlyArray<{
  id: PromptAudienceDepth;
  label: string;
  enDirective: string;
}> = [
  {
    id: 'broad',
    label: 'وایرال عمومی',
    enDirective:
      'Broad Curiosity Mass-Appeal (accessible to any curious viewer without sacrificing accuracy; clear human-scale analogies, zero unnecessary math jargon, high shareability).',
  },
  {
    id: 'deep',
    label: 'علمی عمیق',
    enDirective:
      'Rigorous Science Enthusiast (keep equations intuitive in speech, but cite exact observational methods, error bars, competing astrophysical models, and primary mission instruments).',
  },
  {
    id: 'story',
    label: 'معمایی و داستانی',
    enDirective:
      'Mystery-First Narrative Arc (organize around detective-style unanswered puzzles, historical discovery pivots, scientist dilemmas, and escalating reveals).',
  },
];

export const PROMPT_MODES: ReadonlyArray<{
  id: ProjectPromptMode;
  label: string;
  hint: string;
}> = [
  { id: 'long', label: 'سناریوی بلند', hint: 'ساختار وایرال + فصل‌بندی + تدوین' },
  { id: 'short', label: 'Shorts', hint: '۳۰ تا ۶۰ ثانیه با قلاب و حلقه' },
  { id: 'titles', label: 'عنوان و قلاب', hint: '۱۵ تیتر امتیازدار + ۶ قلاب + تامنیل' },
  { id: 'audit', label: 'پژوهش و فکت‌چک', hint: 'پر کردن شکاف منابع + نقشه ضبط' },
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
    label: 'سینمایی و حماسه‌ای',
    enLabel: 'Cinematic & Epic Documentary',
    shortHint: 'تصویری، باشکوه و عمیق (سبک Lemmino / Astrum)',
    voiceProfile:
      'Cinematic, awe-inspiring documentary narration (in the craft spirit of Astrum / Lemmino / Melodysheep). Use evocative yet concrete physical imagery, measured pacing, deliberate [PAUSE] beats before huge scale reveals, and dignified emotional gravity.',
    avoid:
      'Do NOT turn poetic into vague purple prose or empty sci-fi buzzwords. Every epic image must remain physically accurate.',
  },
  {
    id: 'scientific',
    label: 'مستند و علمی',
    enLabel: 'Evidence-First Science Documentary',
    shortHint: 'دقیق، مستدل و قابل‌استناد (سبک Veritasium / PBS Space Time)',
    voiceProfile:
      'Sharp, evidence-first science communicator (in the craft spirit of Veritasium / PBS Space Time). Lead with intriguing questions, build reasoning step-by-step, clearly state uncertainty ranges and what scientists actually know vs. infer, and speak with calm intellectual authority.',
    avoid:
      'Do NOT sound like a dry textbook or academic abstract. Keep explanations vivid, intuitive, and spoken aloud.',
  },
  {
    id: 'storytelling',
    label: 'داستانی و معمایی',
    enLabel: 'Investigative Mystery Storytelling',
    shortHint: 'روایت‌محور با تعلیق و گره‌گشایی (سبک Kurzgesagt / Johnny Harris)',
    voiceProfile:
      'Investigative, story-driven narrator. Open inside a concrete moment or paradox, plant open loops that demand resolution, frame discoveries around real scientists/missions/mysteries, and escalate tension organically toward a satisfying payoff.',
    avoid: 'Do NOT invent fictional quotes, fake drama, or fabricated historical reactions.',
  },
  {
    id: 'casual',
    label: 'صمیمی و محاوره‌ای',
    enLabel: 'Warm Conversational Creator',
    shortHint: 'روان، گفتاری و نزدیک به مخاطب (سبک Cleo Abram / Scott Manley)',
    voiceProfile:
      'Warm, smart, conversational YouTube creator talking directly to one curious friend ("you", "we", natural contractions like "it\'s", "don\'t", "here\'s the wild part"). Friendly energy, crystal-clear everyday analogies, crisp short spoken sentences, zero stiffness.',
    avoid: 'Do NOT use cringe slang, forced meme spam, or robotic "Hey guys welcome back" filler.',
  },
  {
    id: 'news',
    label: 'خبری و فوری',
    enLabel: 'Breaking Science News Desk',
    shortHint: 'مستقیم، دقیق و زمان‌مند (سبک گزارش علمی روز)',
    voiceProfile:
      'Fast, authoritative science news anchor (in the craft spirit of breaking astronomy desks). Put the core finding, exact date, telescope/agency, and why it matters right up front. Crisp broadcast rhythm, zero padding, crystal separation of confirmed news vs. preliminary preprints.',
    avoid:
      'Do NOT exaggerate preliminary findings into "confirmed breakthroughs" or invent breaking urgency without verified dates.',
  },
  {
    id: 'mindblowing',
    label: 'شوکه‌کننده و کنجکاوی',
    enLabel: 'High-Retention Scale & Curiosity',
    shortHint: 'مقایسه‌های عظیم مقیاس و حفظ مخاطب بالا (بدون کلیک‌بیت دروغ)',
    voiceProfile:
      'High-retention, curiosity-charged explainer built around real jaw-dropping scale comparisons, counterintuitive physics, and rapid perspective shifts. Grab attention relentlessly using TRUE, mind-stretching numbers and concrete visual analogies that make viewers want to share the video immediately.',
    avoid:
      'Do NOT exaggerate facts, drop uncertainty qualifiers on extreme objects (e.g., black hole mass estimates), or write deceptive clickbait that risks demonetization.',
  },
  {
    id: 'calm',
    label: 'آرام و خواب‌آور',
    enLabel: 'Calm Late-Night Cosmic Deep Dive',
    shortHint: 'ریتم نرم، آرامش‌بخش و عمیق برای ویدیوهای طولانی شبانه',
    voiceProfile:
      'Soothing, meditative, late-night cosmic deep-dive voice (in the craft spirit of calm science sleepers). Flowing, gentle cadence, smooth transitions, warm wonder, zero shouting, zero abrupt hype spikes, subtle soundscape and slow visual cues.',
    avoid:
      'Do NOT use loud exclamation marks, rapid-fire jump-cut pacing, or anxious/alarmist phrasing.',
  },
  {
    id: 'debunk',
    label: 'تحلیلی و رد باور غلط',
    enLabel: 'Skeptical Myth-Buster Analysis',
    shortHint: 'مقابله با شایعات و افسانه‌های رایج علمی با مدرک',
    voiceProfile:
      'Skeptical, sharp myth-buster. Directly contrast viral pop-science misconceptions against peer-reviewed physics and actual observational data. Respect the audience, expose common oversights clearly, and reward viewers with the cooler true explanation.',
    avoid:
      'Do NOT mock creators or make personal attacks; attack inaccurate claims with verifiable evidence only.',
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

export const LARGE_PROMPT_CHAR_LIMIT = 24_000;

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
  offlineIntel?: OfflineProjectIntel | null;
  includeOfflineNewsIntel?: boolean;
  includeRadarIntel?: boolean;
  includeChannelIntel?: boolean;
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
  capturedAt?: number;
}

export interface BuiltProjectPrompt {
  prompt: string;
  persianAuditPrompt: string;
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

function buildDataAudit(params: {
  stories: Story[];
  videos: Video[];
  annotations: Record<string, ItemAnnotation>;
  timestampNotes: Record<string, TimestampNote[]>;
  cachedArticles?: Record<string, CachedArticleSnippet | undefined>;
  videoTranscripts?: Record<string, VideoTranscriptBundle | undefined>;
  offlineIntel?: OfflineProjectIntel | null;
  includeOfflineNewsIntel?: boolean;
  includeRadarIntel?: boolean;
  includeChannelIntel?: boolean;
  quoteCount: number;
  timestampCount: number;
  capturedAtMs: number;
}): ProjectDataAudit {
  const {
    stories,
    videos,
    annotations,
    timestampNotes,
    cachedArticles,
    videoTranscripts,
    offlineIntel,
    includeOfflineNewsIntel = true,
    includeRadarIntel = true,
    includeChannelIntel = true,
    quoteCount,
    timestampCount,
    capturedAtMs,
  } = params;
  const capturedAtIso = new Date(capturedAtMs).toISOString().slice(0, 10);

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

  if (stories.length > 0) {
    score += 20;
  } else if (autoMatchedSpaceCount > 0) {
    score += Math.min(18, 10 + autoMatchedSpaceCount * 2);
    gaps.push({
      id: 'no-stories',
      severity: 'info',
      resolved: true,
      labelFa: `خبر مستقیمی به پروژه وصل نیست، اما ${autoMatchedSpaceCount} خبر هم‌موضوع از موتورهای داخلی برنامه (${autoMatchedFullTextCount} با متن کامل) اضافه شد.`,
      promptNoteEn: `0 directly linked stories, BUT ${autoMatchedSpaceCount} auto-matched Space/Science signal(s) (${autoMatchedFullTextCount} with full text) are included in Section 6 — do NOT claim the packet has zero sources.`,
    });
  } else {
    gaps.push({
      id: 'no-stories',
      severity: 'critical',
      resolved: false,
      labelFa: 'هیچ خبر یا مقاله پژوهشی به پروژه متصل نشده است (روی «تحقیق خودکار» بزن).',
      promptNoteEn:
        'NO research articles/news stories are attached (0 stories). Primary-source verification is mandatory before recording.',
    });
  }

  if (officialStoryCount > 0) {
    score += 20;
  } else if (autoMatchedOfficialCount > 0) {
    score += 16;
    gaps.push({
      id: 'no-official-source',
      severity: 'info',
      resolved: true,
      labelFa: `${autoMatchedOfficialCount} منبع رسمی خودکار (مثل NASA/ESA/arXiv) از موتور اخبار اضافه شد.`,
      promptNoteEn: `0 directly linked official stories, BUT ${autoMatchedOfficialCount} official auto-matched source(s) are included in Section 6. Verify key claims against primary papers.`,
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
    score += 8;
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
    score += Math.min(13, 8 + autoMatchedFullTextCount * 2);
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
    score += 12;
    if (autoTranscriptCount > 0) {
      score += Math.min(10, 6 + autoTranscriptCount * 2);
    }
    if (autoChapterOrCommentCount > 0) {
      score += Math.min(8, 4 + autoChapterOrCommentCount * 2);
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
  } else {
    gaps.push({
      id: 'no-videos',
      severity: 'info',
      resolved: false,
      labelFa: 'هیچ ویدئوی مرجع یوتیوبی متصل نیست (بنچمارک رقبا ساخته نشد).',
      promptNoteEn: 'No reference YouTube videos are attached for competitor/angle benchmarking.',
    });
  }

  if (quoteCount > 0) {
    score += 10;
  } else if (autoMatchedFullTextCount === 0) {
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

  const activeEnginesCount = offlineIntel?.brainSynthesis?.activeEngines.length ?? 0;
  if (stories.length === 0 && videos.length === 0 && activeEnginesCount >= 2) {
    score += 10;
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
      ? 'آمادگی خوب (همچنان قبل از ضبط فکت‌چک کن)'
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
  matchedGlossary: GlossaryEntry[];
  offlineIntel?: OfflineProjectIntel | null;
  includeOfflineNewsIntel: boolean;
  includeRadarIntel: boolean;
  includeChannelIntel: boolean;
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
    matchedGlossary,
    offlineIntel,
    includeOfflineNewsIntel,
    includeRadarIntel,
    includeChannelIntel,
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

  const lines: string[] = [
    `### Project: ${project.name}`,
    `- **Packet Snapshot Date:** ${capturedAtIso} (video stats recorded at/before this snapshot; always verify whether newer papers or measurements exist).`,
    `- **Contents:** ${stories.length} linked news/research article(s), ${videos.length} linked reference YouTube video(s).`,
    `- **Source Diversity:** ${uniqueOutlets.length} linked outlet(s) (${officialOutlets.length} official agency source(s)), ${uniqueChannels.length} linked channel(s), ${allowlistedUrls.length} verified packet URL(s).`,
  ];
  if (project.description?.trim()) {
    lines.push(`- **Creator Project Brief:** ${project.description.trim()}`);
  }
  if (liveResearchSummary) {
    lines.push(
      `- **Live In-App Research Sweep:** Topic query "${liveResearchSummary.topicQuery}" · ${liveResearchSummary.liveNewsCount} live science feed hit(s) · ${liveResearchSummary.fullArticlesCount} full article(s) downloaded · ${liveResearchSummary.transcriptCount} video transcript(s) · ${liveResearchSummary.chapterVideoCount} chapter map(s) · ${liveResearchSummary.commentVideoCount} audience comment thread(s).`,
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
  if (allowlistedUrls.length > 0) {
    lines.push('', '### Verified URL Allowlist (ONLY Links Provided in This Packet)');
    for (const entry of allowlistedUrls.slice(0, 60)) {
      lines.push(`- ${entry}`);
    }
  }

  if (stories.length === 0 && videos.length === 0) {
    lines.push(
      '',
      '_NO articles or reference videos are currently linked directly inside this project. Use any auto-matched Offline App Intelligence below plus independent primary-source verification, and flag every unverified claim._',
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
      const scopeTag = r.topicMatchesProject
        ? 'Direct Topic Match'
        : 'Adjacent Niche Benchmark Scan';
      const fmtList = Object.entries(r.titleFormats)
        .filter(([, count]) => count > 0)
        .sort((a, b) => b[1] - a[1])
        .map(([fmt, count]) => `${fmt}:${count}`)
        .join(', ');
      lines.push(
        '',
        `### Opportunity Radar Market & Breakout Signals (${scopeTag} · Query: "${r.query}" · ${r.savedAtIso})`,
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

    if (offlineIntel.pythonScoutIntel) {
      const py = offlineIntel.pythonScoutIntel;
      const scopeTag = py.topicMatchesProject ? 'Direct Topic Match' : 'Adjacent Niche Python Scan';
      lines.push(
        '',
        `### Python Scout Breakout Leaderboard (${scopeTag} · Topic: "${py.topic}" · ${py.rowCount} rows · ${py.savedAtIso})`,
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

  if (offlineIntel && includeChannelIntel && offlineIntel.channelIntel) {
    const ch = offlineIntel.channelIntel;
    const scopeTag = ch.topicMatchesProject
      ? 'Relevant Channel Benchmark'
      : 'Reference Channel DNA Benchmark';
    lines.push(
      '',
      `### Channel Analyzer Benchmark & Title DNA (${scopeTag} · Channel: ${ch.channelTitle})`,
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

  if (offlineIntel && includeRadarIntel && offlineIntel.searchIntel) {
    const si = offlineIntel.searchIntel;
    const scopeTag = si.topicMatchesProject ? 'Direct Topic Match' : 'Adjacent Search Sample';
    lines.push(
      '',
      `### YouTube Search Session Benchmark (${scopeTag} · Query: "${si.query}" · ${si.totalItems} results · ${si.savedAtIso})`,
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
): string {
  const lines = [
    '# 2. INDEPENDENT DEEP-RESEARCH, TREND & OUTPERFORM PROTOCOL (BEYOND MANUAL WORK)',
    '**THE NON-NEGOTIABLE STANDARD:** If a human creator could reach this same title, angle, hook, and script in 20 minutes by watching the attached reference videos and skimming their subtitles, **you have failed.**',
    'Treat the attached Project Data Packet as a **starting seed ONLY** — never as the ceiling of your research or creativity.',
    '',
    requireWebVerification
      ? '**4 Mandatory Independent Research Tracks (USE LIVE WEB SEARCH FIRST):**'
      : '**4 Mandatory Strategic Differentiation Tracks (Use Deep Domain Synthesis + Flag Live Checks):**',
    '1. **Exploit the App Brain Synthesis + Go Deeper on Primary Science:**',
    '   - Start with the **App Brain Cross-Engine Synthesis** in Section 6 (Format Verdict, Convergence Signals, Proven Hook Words, Competitor Opening Hooks, and Viewer Questions from comments). Exploit every uncovered News-vs-YouTube gap and answer real comment objections directly in the narrative.',
    '   - Independently investigate peer-reviewed papers, NASA/ESA/STScI/EHT/CERN/arXiv releases, updated measurements, dissenting hypotheses, physical paradoxes, and surprising lesser-known facts that surface-level YouTube explainers gloss over.',
    '   - Look specifically for the *second-order insight* — the "wait, almost nobody realizes *this* part" fact that makes viewers pause and share the video.',
    '2. **Research CURRENT Viral Packaging Trends (Do NOT Reuse Stale Patterns):**',
    '   - Actively examine what title structures, thumbnail visual tensions, hook shapes, and pacing norms are winning high CTR and watch time in English space/science YouTube **right now**.',
    '   - Attached reference videos may be older or use tired formulas — do NOT blindly imitate their titles or opening hooks. Upgrade the packaging for today’s viewer psychology while keeping clickbait 100% honest.',
    '3. **Competitor White-Space & Outperform Audit:**',
    hasVideos
      ? '   - Compare the attached reference videos (titles, dates, metrics, extracted 0–20s hooks, and chapters) against what curious viewers still crave. Explicitly pinpoint: *(a) what is outdated or oversimplified*, *(b) what angle competitors rushed or missed*, and *(c) the single sharpest **Unfair Advantage Angle** that beats them without copying a single beat*.'
      : '   - Map out the standard predictable video most creators make on this topic, explicitly reject that generic outline, and build a sharper **Unfair Advantage Angle** driven by a concrete paradox, fresh evidence, or surprising scale shift.',
    '4. **Retention & Shareability Engineering:**',
    '   - Engineer deliberate cognitive tension: open with an unignorable curiosity gap, escalate stakes every 60–90s, vary visual/storytelling rhythm every 25–40s, alternate concrete human-scale analogies with cosmic extremes, include at least one genuine midpoint perspective flip, and land an ending payoff worthy of the title promise.',
  ];

  if (requireWebVerification) {
    lines.push(
      '',
      '**Live Search Honesty Rule:** Run actual web searches when browsing/search is enabled in your tool and cite what you confirmed. If your current environment has NO live web search, declare `[WEB SEARCH UNAVAILABLE]` right at the top of your Research Snapshot and provide exact `[SEARCH QUERY: ...]` strings for every trend and primary-science lookup the creator should verify.',
    );
  }
  return lines.join('\n');
}

function buildHumanEnglishAndViralRules(mode: ProjectPromptMode): string {
  const lines = [
    '# 3. UNDETECTABLE HUMAN-VOICE & VIRAL RETENTION RULES (ZERO AI FINGERPRINT)',
    '- **100% Native English Output & ZERO Image Embeds:** Write exclusively in natural, idiomatic, spoken **ENGLISH** built for global YouTube audiences. ZERO Persian/non-English commentary anywhere. **NEVER insert markdown image embeds (`![...](...)`), stock/scraped image URLs, or AI image links** (describe visual concepts in plain text only).',
    '- **Zero AI-Sounding Writing (FORENSIC ANTI-DETECTION & HUMAN-EDITOR STANDARD):**',
    '  - This script must feel unmistakably written and spoken by a thoughtful human creator — NEVER like mass-produced, templated, or AI-generated content (critical for audience trust AND YouTube Partner Program inauthentic/low-effort content safety).',
    '  - **BANNED AI vocabulary & clichés:** *"delve", "tapestry", "testament to", "embark on a journey", "unlock the secrets", "in the vast expanse of", "mind-boggling", "buckle up", "let\'s dive in", "game-changer", "realm", "symphony", "whispers of", "echoes through time", "a cosmic dance", "breathtaking", "jaw-dropping", "extraordinary", "groundbreaking", "paradigm shift", "unravel", "unveil", "illuminate", "marvel", "enigmatic", "elusive", "relentless", "seamlessly", "intricately", "crucially", "ultimately", "essentially", "notably", "remarkably", "furthermore", "moreover", "additionally", "consequently", "in conclusion", "fascinating", "stunning", "awe-inspiring", "it\'s not just X — it\'s Y", "not only X, but also Y", "here\'s the kicker", "think about that for a second", "it begs the question", "in a world where", "at its core", "from X to Y", "the truth is", "the reality is", "what if I told you", "brace yourself", "that number needs one important footnote", "that is where the next mystery begins", "now take the idea", "the first surprise is hidden in", "and the same story is unfolding", "that\'s the distinction", "and perhaps the strangest part is", "and here is where it gets even", "so what does this actually mean"*.',
    '  - **Kill AI structural fingerprints:** NO uniform paragraph lengths, NO three consecutive sentences of the same length or rhythm, NO triple-adjective stacks, NO breathless exclamation spam, NO robotic "First / Second / Third" signposting, NO synthetic hype, NO padded meta-tables stealing space from the script.',
    '  - **No Bow-Tie Paragraph Closers (CRITICAL):** At least **60% of paragraphs must NOT end with a neat wrap-up sentence.** Pull forward into the next beat with an exception, sharp question, contradiction, or sudden shift in scale.',
    '  - **No False Agency & No Inflated `-ing` Tails:** Never let inanimate concepts act human (*"the data tells us"*, *"gravity refuses"*, *"the paper whispers"*) — name the actual team, instrument, or mechanism. Never tack faux-profound `-ing` clauses onto facts (*"...releasing the catalog, marking a pivotal moment"*); end the sentence cleanly on the fact.',
    '  - **Hard Em-Dash Cap & No Mic-Drop Slop:** Max **2 em-dashes (`—`) per ~500 words** (en-dashes for numeric ranges like `12–15m` are fine). Ban fake-profound one-liners (*"Let that sink in."*, *"And that changes everything."*, *"The future isn\'t coming. It\'s already here."*) and sweeping unmeasured absolutes (*"every scientist"*, *"always"*, *"never"*).',
    '  - **No Staging, Hollow Pivots, or Vague Attributions:** Never argue with an unprompted strawman (*"I\'m not saying X, but..."*), skip empty pivots (*"the part that matters is..."*), cut redundant context loops, and never hide behind *"experts agree"* / *"many scientists believe"* — name the actual paper, mission, or researcher.',
    '  - **Adjective Cap & Banned Stock Analogies:** Cut ~80% of filler intensifiers. Avoid tired AI analogies (*"Earth the size of a marble/soccer ball"*, *"grain of sand on a beach"*, *"cosmic neighborhood"*). Prefer concrete, less-expected real-world comparisons tied directly to the actual number.',
    '  - **Soft Editorial Honesty (Human Trust Signal):** Sound like a smart creator who admits uncertainty plainly (*"this part is still mostly on paper"*, *"that headline looks huge until you check the error bar"*) instead of sounding artificially neutral and polished.',
    "  - **Real Spoken Burstiness & Human Texture:** Write for the **ear**, not an essay. Alternate crisp 2–5 word punches with longer narrative beats. Use natural contractions (*it's, don't, we're, can't, that's, you'd*). No sentence should leave a narrator breathless when read aloud.",
    '  - **AI VOICEOVER (TTS) NARRATION READINESS — ZERO UNSPEAKABLE SYMBOLS (CRITICAL):**',
    '    - This English script will be fed into an **AI voiceover (TTS) narrator** by a non-native creator who relies on your prose sounding effortlessly human when spoken aloud.',
    '    - Write **100% speakable plain text** inside voiceover lines: replace symbols and shorthand with how humans speak (*"~" → "roughly"*, *"10^9" → "a billion"*, *"km/s" → "kilometers per second"*, *"%" → "percent"*, *"vs." → "versus"*).',
    '    - **NEVER** put `**bold**`, headings, bullet points, raw URLs, stacked uppercase acronyms without phonetic context, or parenthetical asides `(...)` inside spoken narration lines.',
    '    - Keep every spoken sentence compact (`8–18 words`, never exceeding ~24 words), end every beat with crisp punctuation so TTS intonation drops naturally, and place short `[PAUSE]` markers only before genuine curiosity reveals.',
    '  - **Mandatory 2-Pass Internal Rewrite + 50-Point Human & TTS Rubric:**',
    '    - *Pass A (Internal Draft):* Build maximum scientific depth, curiosity tension, and viral pacing.',
    '    - *Pass B (Ruthless Human Script-Doctor & TTS Rewrite):* Score internally from 1–10 on **Directness, Rhythm, Trust, Authenticity, and TTS Speakability**. If total is **below 38/50**, rewrite the weakest paragraphs until every sentence sounds natural through an AI voiceover with zero LLM residue. Output ONLY the polished Pass B version (do not print the rubric table).',
    '  - Strictly adapt diction, sentence rhythm, and emotional temperature to the selected tone above — changing the tone must noticeably transform how the English sounds.',
    '- **Zero Reused Content / Copyright Safety:** NEVER copy, mirror beat-for-beat, or closely paraphrase any attached reference YouTube video. Craft a transformative, wholly original angle, structure, and analogies.',
  ];

  if (mode === 'long' || mode === 'short') {
    lines.push(
      '- **Retention Engineering:**',
      mode === 'short'
        ? '  - **0–3s Hook:** Immediate pattern interrupt — visual + surprising true fact in the very first line. NO greeting, NO logo intro.'
        : '  - **0–5s Hook:** Immediate pattern interrupt & curiosity gap in the very first sentence. NO "Hey guys", NO "Welcome back", NO slow channel intro.',
      mode === 'short'
        ? '  - **Loop Ending:** Connect the final spoken clause cleanly back into the first line so viewers re-watch seamlessly.'
        : '  - **Re-Hooks Every 60–90s:** Introduce fresh tension, perspective shifts, scale comparisons, or "wait — that part breaks down when..." pivots to prevent mid-video drop-off.',
      '  - **Pattern-Interrupt Self-Audit:** Score your own opening 5s hook, 30s stakes, and midpoint re-hook (1–10 internally) and rewrite the weakest beat before delivering the final answer.',
      '  - **Editing Cue Separation:** Keep spoken voiceover 100% clean. Put editor directions in separate bracketed tags: `[B-ROLL: ...]`, `[ON-SCREEN TEXT: ...]`, `[SFX: ...]`, `[MUSIC SHIFT: ...]`, `[PATTERN INTERRUPT: ...]`, `[PAUSE]`.',
    );
  }
  if (mode === 'titles' || mode === 'long') {
    lines.push(
      '- **Viral Packaging Synergy:** Title + Thumbnail Text + First 5 Seconds must lock onto ONE sharp curiosity gap using *different* words (never repeat the title verbatim on the thumbnail). Keep clickbait honest: the payoff MUST match the promise so viewers never bounce or report misleading metadata.',
    );
  }
  return lines.join('\n');
}

function buildFactCheckAndSafetyRules(
  audit: ProjectDataAudit,
  requireWebVerification: boolean,
): string {
  const lines = [
    '# 4. TRIPLE-PASS FACT-CHECK, ZERO FAKE LINKS & MONETIZATION SAFETY',
    "The creator's channel monetization and reputation depend on scientific accuracy. One wrong number, invented citation, sensational falsehood, or copied script risks viewer backlash, misinformation claims, or demonetization.",
    '',
    '**Evidence Classification (REQUIRED):**',
    '- **[PACKET]** = Directly stated inside the attached project data below.',
    '- **[VERIFIED]** = Confirmed by primary institutional/peer-reviewed science (cite institution/telescope/paper + year — e.g., NASA, ESA, STScI, EHT, arXiv, Nature, ApJ, NASA ADS).',
    '- **[ESTIMATE / DEBATED]** = Measurements with large error bars, model-dependent estimates (e.g., ultra-massive black hole masses like TON 618), or active research debates — ALWAYS frame carefully with qualifiers (*"estimates suggest"*, *"roughly"*, *"one widely cited calculation"*).',
    '- **[NEEDS VERIFICATION]** = Any claim, number, date, transcript line, or quote NOT yet confirmed. NEVER hide uncertainty — flag it explicitly!',
    '',
    '**Hard Anti-Hallucination & ZERO Fake Links Rules:**',
    "- **NEVER fabricate or guess URLs, DOIs, arXiv IDs, journal volume/page numbers, paper titles, author names, or quotes.** A single broken/hallucinated link or wrong study citation puts the creator's monetized channel at serious risk.",
    '- **Link Allowlist Rule:** You may ONLY output a `https://...` URL if **(a)** it appears verbatim in the **Verified URL Allowlist** in Section 6 below, OR **(b)** you actually retrieved and verified it live using web search right now. Otherwise, write `[SEARCH QUERY: exact NASA / ESA / STScI / arXiv search terms]` instead of guessing any URL.',
    '- NEVER pretend to quote what was said inside reference YouTube videos whose transcripts are not attached.',
    '- NEVER present viral pop-science myths or sci-fi speculation as proven fact (clearly separate direct observations, mathematical models, simulations, and open hypotheses).',
    '- Run **3 internal verification passes** before finalizing your answer:',
    '  1. *Numbers, Dates & Physics Precision Pass:* Re-check every mass, distance, **diameter vs. radius** (Schwarzschild arithmetic: $r_s = 2GM/c^2$, diameter $= 2r_s$), temperature, light-year figure, unit (solar masses, parsecs, AU), date, and acronym. Explicitly distinguish **projected separation** vs. **gravitationally bound**, **candidates** vs. **confirmed**, and **model estimates** vs. **direct orbital measurements**.',
    '  2. *YouTube Monetization & Policy Pass:* Confirm transformative originality (zero reused/template/mass-produced feel), zero misleading/false claims, zero exaggerated absolutes (*"Scientists PROVED..."* when preliminary), and clear disclosure of uncertainty/speculation.',
    '  3. *Source & Link Traceability Pass:* Verify every cited URL exists in the Allowlist or live search output, and build a tight `Claim | Source/URL or [SEARCH QUERY] | Status | Safest Spoken Wording` table covering key factual claims ONLY (no filler rows).',
  ];

  if (requireWebVerification) {
    lines.push(
      '',
      '**WEB SEARCH & LIVE CHECK (MANDATORY WHEN ENABLED IN YOUR TOOL):**',
      '- Actively search and cross-check primary sources (NASA, ESA, STScI, Event Horizon Telescope, arXiv, Nature, ApJ, NASA ADS, peer-reviewed observatories) AND current YouTube packaging/trend benchmarks BEFORE writing the final deliverable.',
      '- Check exact dates, latest revised measurements, and unresolved controversies.',
      '- If web search is **NOT** available in your current environment, state `[WEB SEARCH UNAVAILABLE]` clearly at the top of your Research Snapshot, avoid asserting unverified post-cutoff numbers as settled fact, and mark every item requiring live lookup as `[NEEDS VERIFICATION]`.',
    );
  }

  if (audit.gaps.some((g) => !g.resolved)) {
    lines.push('', '**Known Data Gaps Automatically Detected in This Project:**');
    for (const gap of audit.gaps) {
      lines.push(`- ${gap.resolved ? '[x]' : '[ ]'} ${gap.promptNoteEn}`);
    }
  }
  return lines.join('\n');
}

function buildEnglishOutputContract(
  mode: ProjectPromptMode,
  targetMeta: { label: string; targetWords: string },
  matchedGlossary: GlossaryEntry[],
  workflow: PromptWorkflow = 'single',
): string {
  const deliverables = (() => {
    if (workflow === 'phase1') {
      return [
        '**ULTRA-CRISP OUTPUT RULE:** Keep the ENTIRE answer under ~450 words so the creator can pick ONE winner immediately. ZERO essays, ZERO full script yet, **NO markdown image embeds (`![...](...)`)**.',
        '',
        '1. **What Most Channels Say — And What We Refuse to Copy (3 short lines max)** — based on live trends + Section 6 benchmarks/gaps.',
        '2. **3 Locked Viral Packaging Triangles** (Option A, B, C — each built on a DIFFERENT curiosity paradox):',
        '   - **Title** (45–58 chars, natural human phrasing, zero clickbait lies)',
        '   - **Thumbnail Text** (2–4 punchy words — **ZERO content-word overlap with Title**)',
        '   - **Thumbnail Visual** (1 plain-text line: foreground + background tension, NO image links)',
        '   - **0–5s Spoken Hook** (exact first 1–2 sentences confirming the promise + opening a fresh question)',
        '   - **Scores (1–10):** Curiosity / Clarity / Trend Fit / Fact-Safety',
        '3. **#1 Pick + 1-Line Reason** (plus `[WEB SEARCH UNAVAILABLE]` if browsing was unavailable).',
      ].join('\n');
    }
    if (workflow === 'phase2') {
      return [
        '**PURE-SCRIPT RULE:** Spend **90%+ of your entire response on item 1 (the finished spoken English script)**. ZERO title brainstorms, ZERO essays, **NO markdown image embeds (`![...](...)`)**.',
        '',
        `1. **Finished Spoken English Script** (${targetMeta.targetWords}) — locked onto the winning Title/Angle in Section 1. Starts immediately with a zero-intro 0–5s hook + stakes lock. Pass-B human voice: contractions, varied sentence burstiness, no bow-tie paragraph closers, 60–90s re-hooks, 1 genuine midpoint flip, honest caveats where evidence is uncertain, crisp payoff ending + 1 natural viewer question. Keep inline cues in brackets (\`[B-ROLL]\`, \`[ON-SCREEN TEXT]\`, \`[SFX]\`, \`[PAUSE]\`, \`[PATTERN INTERRUPT]\`).`,
        '2. **Tiny Fact & Link Guardrail Table (max 6 key rows):** `Claim/Number | Source/URL or [SEARCH QUERY] | Status | Safest Spoken Wording`.',
        '3. **1 Pinned Comment + Chapter Timestamps** (5 lines max).',
      ].join('\n');
    }
    if (mode === 'short') {
      return [
        '1. **Research & Outperform Snapshot** — live web findings beyond the packet (or `[WEB SEARCH UNAVAILABLE]` + exact `[SEARCH QUERY: ...]`) and how this Short beats generic/manual takes in 1–2 crisp bullets.',
        '2. **3 Viral Short Title Options** (max 55 chars each, scored 1–10 for Curiosity, Clarity, Trend Fit, Fact-Safety).',
        '3. **0–3s Opening Frame + First 6 Spoken Words** (exact visual pattern interrupt + immediate spoken hook).',
        `4. **Complete Spoken English Short Script** (${targetMeta.targetWords}), split into 2–4s visual beats with separate \`[B-ROLL]\`, \`[ON-SCREEN TEXT]\`, \`[SFX]\`, \`[PAUSE]\` cues and a **verified seamless loop ending** (final clause flows directly back into line 1).`,
        '5. **Pinned Comment Debate Trigger + Short Caption + 4 Hashtags** (spark genuine viewer comments without spam).',
        '6. **Source & Link Verification Table** (`Claim | Source/URL or [SEARCH QUERY] | Status | Safest Spoken Wording`).',
        "7. **Pre-Recording Checklist (`[ ]` / `[x]`)** tailored to this project's actual data gaps.",
      ].join('\n');
    }
    if (mode === 'titles') {
      return [
        '1. **Current Trend & Competitor Outperform Brief** — live trend findings for high-CTR space/science packaging right now + Cross-Engine Brain hook patterns adapted cleanly (vs. stale reference titles), plus our #1 Unfair Advantage Angle.',
        '2. **15 High-CTR English Titles** across 5 proven viral archetypes (3 each): Curiosity Paradox, Scale/Extreme Contrast, Myth-Busting, Breaking/Discovery Angle, Human/Consequence Angle. Score each title (1–10) for **Curiosity Gap**, **Clarity**, **Trend Potential**, and **Fact-Safety** + 1-line why it outperforms a standard manual title.',
        '3. **5 Distinct Thumbnail Blueprints** (Foreground Subject / Background Contrast / Visual Tension / 2–4 Punchy Overlay Words that NEVER repeat the title verbatim).',
        '4. **6 Spoken Cold-Open Hooks (First 10–15s)** in natural human English matching the selected tone & depth (each 2–4 spoken sentences + opening `[B-ROLL]`/`[SFX]` cue).',
        '5. **Top 3 Complete A/B Test Packaging Combos (Title + Thumbnail + 0–5s Hook)** ranked #1, #2, #3 with honest payoff alignment check.',
        '6. **Monetization / Clickbait Risk Check** + **Source & Link Verification Table** + **Pre-Recording Checklist (`[ ]` / `[x]`)**.',
      ].join('\n');
    }
    if (mode === 'audit') {
      return [
        '1. **Executive Data-Gap & Cross-Engine Verdict** — exact strengths, App Brain signals, and missing evidence in this project packet.',
        '2. **Deep Primary-Source Research Dossier (Beyond Packet)** — specific NASA/ESA/STScI/EHT/arXiv/Nature/ApJ missions, measurements, error bars, dissenting hypotheses, and exact `[SEARCH QUERY: ...]` lookups to verify before recording (NEVER fabricate URLs or unverified paper titles).',
        '3. **Competitor Outperform Matrix** — table comparing `Attached Ref / Competitor Hook | What Is Stale, Missing, or Oversimplified | Our Unfair Advantage Angle`.',
        '4. **3-Tier Claim Triage & Safe Wording Swaps** — table categorizing `Claim | Confirmed Primary vs. Model Estimate vs. Open Controversy | Pop-Sci Myth to Avoid | Script-Ready Safe Wording`.',
        '5. **Recommended Viral Video Architecture** — chapter-by-chapter retention blueprint, visual asset plan, and top title/thumbnail direction.',
        '6. **Complete Pre-Recording Checklist (`[ ]` / `[x]`)** covering transcripts/subtitles, timestamps, primary papers, updated numbers, publish/stats dates, and policy review.',
      ].join('\n');
    }
    return [
      '**TOKEN-BUDGET RULE (SCRIPT-FIRST, NO 1,000-WORD FLUFF):** Spend **~75%+ of your entire response on item 3 (the finished, filmable English script)**. Keep items 1, 2, 4, and 5 razor-short and scannable. **NO markdown image embeds (`![...](...)`) anywhere.**',
      '',
      '1. **Angle Delta (MAX 3 crisp lines):** *(a)* what most channels say that we refuse to repeat, *(b)* new primary-science finding (or `[WEB SEARCH UNAVAILABLE]` + `[SEARCH QUERY]`), *(c)* real viewer question/objection we answer.',
      '2. **Winning Triangle + 2 A/B Alternates (compact):** 1 winning **Title (45–58 chars) + Thumbnail Text (2–4 words, zero overlap) + plain-text Thumbnail Concept + 0–5s line** + 2 concise alternates, scored 1–10 on Curiosity / Clarity / Fact-Safety.',
      `3. **Finished Chapter-by-Chapter Spoken English Script** (${targetMeta.targetWords}) — **THE CENTERPIECE.** Zero-intro 0–5s cold open + stakes lock. Pass-B human-polished for the ear: contractions, varied burstiness, no bow-tie paragraph closers, 60–90s re-hooks, 1 genuine midpoint flip, honest caveats, crisp payoff ending + 1 natural comment question. Weave cues inline in brackets (\`[B-ROLL]\`, \`[ON-SCREEN TEXT]\`, \`[SFX]\`, \`[PAUSE]\`, \`[PATTERN INTERRUPT]\`).`,
      '4. **Tight Source & Link Verification Table** — factual claims, numbers, and dates ONLY (`Claim | Source/URL or [SEARCH QUERY] | Status | Safest Spoken Wording`).',
      '5. **Compact YouTube SEO Package** — human description, chapter timestamps, 6 focused tags, 1 pinned comment, and a short `[ ]`/`[x]` gap checklist.',
    ].join('\n');
  })();

  const glossaryRule =
    matchedGlossary.length > 0
      ? '\n- Keep the exact English terminology listed under **Preferred English Terminology** in Section 6.'
      : '';

  return [
    '# 5. COPY-PASTE READY ENGLISH OUTPUT CONTRACT',
    '**Language Rule:** Deliver the ENTIRE response strictly in **ENGLISH** (no Persian translation inside this message; the creator runs a separate Persian translation & safety audit prompt immediately after). **NO markdown images (`![...](...)`).**',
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
  workflow?: PromptWorkflow;
  persianStyle?: PersianOutputStyle;
}): string {
  const persianStyle: PersianOutputStyle = params.persianStyle ?? 'natural';
  const workflow: PromptWorkflow = params.workflow ?? 'single';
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
      ? 'تیتر/تامنیل **برنده** + **متن کامل سناریو** را به **فارسی محاوره‌ای، گوش‌پسند و آمادهٔ خواندن جلوی میکروفون** بازنویسی کن (نه ترجمه لفظی و کتابی)، ولی هیچ عدد، قید احتیاط («حدوداً»، «تخمینی») یا دستور داخل کروشه (`[B-ROLL]`، `[ON-SCREEN TEXT]`، `[SFX]`، `[PAUSE]`) را حذف نکن.'
      : 'تیتر و متن تامنیل **برنده** + **تک‌تک بندهای سناریو** و دستورهای داخل کروشه (`[B-ROLL]`، `[ON-SCREEN TEXT]`، `[SFX]`، `[PAUSE]`) را وفادار، خط‌به‌خط و بدون حذف عدد یا قید احتیاط («حدوداً»، «تخمینی») به فارسی روان ترجمه کن.';

  const dynamicGapLines =
    params.audit && params.audit.gaps.length > 0
      ? [
          '',
          `وضعیت واقعی داده‌های این پروژه در برنامه (امتیاز آمادگی: ${params.audit.readinessScore}/100):`,
          ...params.audit.gaps.map((g) => `- ${g.resolved ? '[x]' : '[ ]'} ${g.labelFa}`),
        ].join('\n')
      : '';

  const liveSweepLine = params.liveResearchSummary
    ? `\nخلاصه تحقیق زنده داخلی انجام‌شده در برنامه روی «${params.liveResearchSummary.topicQuery}»: ${params.liveResearchSummary.liveNewsCount} خبر زنده، ${params.liveResearchSummary.fullArticlesCount} مقاله کامل، ${params.liveResearchSummary.transcriptCount} زیرنویس، ${params.liveResearchSummary.chapterVideoCount} نقشه فصل، ${params.liveResearchSummary.commentVideoCount} رشته کامنت.`
    : '';

  return [
    `خروجی انگلیسی بالا برای پروژهٔ «${params.projectName}» را در این پیام جداگانه **فشرده، شفاف و ۱۰۰٪ به فارسی** ممیزی و آمادهٔ ضبط کن (بدون پرگویی و بدون هیچ تصویر Markdown مثل \`![...](...)\` یا لینک عکس):`,
    modeTaskNote,
    liveSweepLine,
    '',
    '۱. **وضعیت جست‌وجوی وب + هشدار قرمز لینک‌ها و منابع (ابتدای پاسخ):**',
    '   - اول صادقانه بگو آیا در پاسخ انگلیسی قبلی **جست‌وجوی زنده وب انجام شده است یا نه**.',
    '   - **هشدار قرمز لینک‌ها و منابع:** فقط ادعاها، اعداد، تاریخ‌ها و لینک‌های مهم را در یک جدول کوتاه بررسی کن: `ادعا/عدد | وضعیت ([قطعی] / [تخمینی] / [نیاز به بررسی]) | منبع در Allowlist یا [SEARCH QUERY] | اصلاح پیشنهادی`. لینک ساختگی را معتبر ننویس.',
    '',
    '۲. **جراحی ۴ نقطهٔ لو رفتن هوش مصنوعی + چک تخصصی TTS (از ۱۰):**',
    '   - به این ۵ معیار از ۱ تا ۱۰ نمره بده (با یک خط دلیل): **(۱) صراحت و چگالی بدون حاشیه، (۲) ریتم گفتاری طبیعی، (۳) عمق علمی و تازگی، (۴) انسانی بودن لحن، (۵) قدرت تیتر/قلاب/کشش میانه** (جمع امتیاز از ۵۰).',
    '   - **پاس جراحی مفاصل متن:** دقیقاً **۴ نقطهٔ اصلی** (قلاب ۳۰ ثانیه اول، انتقال بین فصل‌ها، جملات پایانی پاراگراف‌ها، بند آخر) را چک کن و حداکثر ۵ جمله انگلیسی که بوی هوش مصنوعی، خط تیره اضافه، فاعل انسانی جعلی یا جمع‌بندی ماشینی می‌دهد را با نسخهٔ کوتاه و انسانی جایگزین کن.',
    '   - **چک تخصصی صداگذاری هوش مصنوعی (TTS Audit — مخصوص خروجی برای گوینده AI):** چون قرار است سناریوی انگلیسی را یک هوش مصنوعی صداگذاری بخواند، هر جمله بالای ۲۲ کلمه، پرانتز اضافه، نماد نامأنوس (`~`, `10^`, `km/s`)، یا مخفف گنگ را مشخص کن و نسخهٔ کوتاه و کاملاً تلفظ‌پذیر آن را بده.',
    '',
    '۳. **نسخهٔ فارسی آمادهٔ ضبط (فقط تیتر/تامنیل برنده + سناریو):**',
    `   - ${translationDirective}`,
    '   - **جداول متای تکراری، گزینه‌های جایگزین و دیسکریپشن بلند را دوباره ترجمه نکن** تا پاسخ کوتاه، تمیز و قابل استفاده بماند.',
    '',
    '۴. **چک‌لیست نهایی قبل از ضبط (کوتاه و اولویت‌بندی‌شده):**',
    '   - بر اساس داده‌های پایین و خروجی انگلیسی بالا، فقط کارهای انجام‌شده (`[x]`) و کارهای باقی‌مانده (`[ ]`) را قبل از ضبط لیست کن:',
    dynamicGapLines,
    glossaryLines,
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Deterministically builds a pure-English, production-grade YouTube prompt paired with a
 * separate pure-Persian audit & translation follow-up prompt:
 * - Real project data enrichment (publish dates, descriptions, captions metadata, cached article text, real velocity benchmarks, Verified URL Allowlist)
 * - Automatic data-gap readiness audit (flags missing transcripts, official sources, timestamps, quotes, etc.)
 * - Independent 4-track deep-research, current trend packaging & competitor outperform protocol (beyond manual 20-minute work)
 * - 8 distinct human-sounding creator tones & forensic anti-AI-detection 2-pass rewrite rules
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
    offlineIntel = null,
    includeOfflineNewsIntel = true,
    includeRadarIntel = true,
    includeChannelIntel = true,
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
    capturedAt,
  } = input;

  const capturedAtMs =
    typeof capturedAt === 'number' && Number.isFinite(capturedAt) ? capturedAt : Date.now();

  let noteCount = 0;
  let quoteCount = 0;
  let timestampCount = 0;
  let cachedArticleCount = 0;
  const corpusParts: string[] = [project.name];
  if (project.description?.trim()) corpusParts.push(project.description.trim());

  for (const story of stories) {
    const ann = annotations[`story:${story.id}`];
    corpusParts.push(story.title, story.summary);
    const cached = cachedArticles?.[story.id];
    if (cached && cached.paragraphs.length > 0) {
      cachedArticleCount += 1;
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

  if (offlineIntel && includeOfflineNewsIntel) {
    for (const match of offlineIntel.matchedSpaceStories) {
      corpusParts.push(match.story.title, match.story.summary);
    }
  }

  for (const video of videos) {
    const ann = annotations[`video:${video.id}`];
    const notes = timestampNotes[video.id] ?? [];
    corpusParts.push(video.title, video.channel);
    if (video.description.trim()) corpusParts.push(video.description.slice(0, 800));
    const vt = videoTranscripts?.[video.id];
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
  for (const vt of Object.values(videoTranscripts ?? {})) {
    if (vt?.excerpt?.trim()) transcriptVideoCount += 1;
  }

  const corpusLower = corpusParts.join(' ').toLowerCase();
  const matchedGlossary = (glossary ?? []).filter((entry) => {
    const src = entry.source.trim().toLowerCase();
    const tgt = entry.target.trim().toLowerCase();
    if (!src || !tgt) return false;
    return corpusLower.includes(src) || corpusLower.includes(tgt);
  });

  const audit = buildDataAudit({
    stories,
    videos,
    annotations,
    timestampNotes,
    cachedArticles,
    videoTranscripts,
    offlineIntel,
    includeOfflineNewsIntel,
    includeRadarIntel,
    includeChannelIntel,
    quoteCount,
    timestampCount,
    capturedAtMs,
  });

  const offlineIntelSummary = {
    matchedSpaceCount:
      offlineIntel && includeOfflineNewsIntel ? offlineIntel.counts.matchedSpaceCount : 0,
    liveMatchCount:
      offlineIntel && includeOfflineNewsIntel ? (offlineIntel.counts.liveMatchCount ?? 0) : 0,
    gapCount: offlineIntel && includeOfflineNewsIntel ? offlineIntel.counts.gapCount : 0,
    youtubeUpdateCount:
      offlineIntel && includeOfflineNewsIntel ? offlineIntel.counts.youtubeUpdateCount : 0,
    radarVideoCount: offlineIntel && includeRadarIntel ? offlineIntel.counts.radarVideoCount : 0,
    pythonRowCount: offlineIntel && includeRadarIntel ? offlineIntel.counts.pythonRowCount : 0,
    channelVideoCount:
      offlineIntel && includeChannelIntel ? offlineIntel.counts.channelVideoCount : 0,
    searchVideoCount: offlineIntel && includeRadarIntel ? offlineIntel.counts.searchVideoCount : 0,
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

  const isEmpty = stories.length === 0 && videos.length === 0 && !hasAnyOfflineIntel;
  const targetMeta = resolveTargetLengthMeta(mode, targetLength);

  const dataPacket = formatEnrichedDataPacket({
    project,
    stories,
    videos,
    annotations,
    timestampNotes,
    cachedArticles,
    videoTranscripts,
    liveResearchSummary,
    matchedGlossary,
    offlineIntel,
    includeOfflineNewsIntel,
    includeRadarIntel,
    includeChannelIntel,
    capturedAtMs,
    capturedAtIso: audit.capturedAtIso,
  });

  const hasBenchmarkVideos =
    videos.length > 0 ||
    offlineIntelSummary.radarVideoCount > 0 ||
    offlineIntelSummary.pythonRowCount > 0 ||
    offlineIntelSummary.channelVideoCount > 0 ||
    offlineIntelSummary.searchVideoCount > 0;

  const sections = [
    buildRoleSection(
      mode,
      tone,
      audienceDepth,
      project.name,
      targetMeta,
      customFocus,
      workflow,
      selectedAngle,
      voiceCard,
    ),
    buildIndependentResearchSection(requireWebVerification, hasBenchmarkVideos),
    buildHumanEnglishAndViralRules(mode),
    buildFactCheckAndSafetyRules(audit, requireWebVerification),
    buildEnglishOutputContract(mode, targetMeta, matchedGlossary, workflow),
    `# 6. VERIFIED PROJECT DATA PACKET (SNAPSHOT: ${audit.capturedAtIso})\n${dataPacket}`,
  ];

  const prompt = sections.join('\n\n');
  const persianAuditPrompt = buildPersianAuditFollowUpPrompt({
    projectName: project.name,
    mode,
    matchedGlossary,
    audit,
    liveResearchSummary,
    workflow,
    persianStyle,
  });
  const charCount = prompt.length;

  return {
    prompt,
    persianAuditPrompt,
    wordCount: countWords(prompt),
    charCount,
    storyCount: stories.length,
    videoCount: videos.length,
    noteCount,
    quoteCount,
    timestampCount,
    glossaryCount: matchedGlossary.length,
    cachedArticleCount,
    transcriptVideoCount,
    offlineIntelSummary,
    isEmpty,
    isLarge: charCount >= LARGE_PROMPT_CHAR_LIMIT,
    audit,
  };
}
