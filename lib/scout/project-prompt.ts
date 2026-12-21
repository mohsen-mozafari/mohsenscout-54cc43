import type { OfflineProjectIntel } from './offline-prompt-intel';
import type { Story } from './feed';
import {
  formatTimestamp,
  type GlossaryEntry,
  type ItemAnnotation,
  type ResearchProject,
  type TimestampNote,
} from './research-utils';
import type { Video } from './youtube';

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
  offlineIntel?: OfflineProjectIntel | null;
  includeOfflineNewsIntel?: boolean;
  includeRadarIntel?: boolean;
  includeChannelIntel?: boolean;
  mode: ProjectPromptMode;
  tone: ProjectPromptTone;
  targetLength?: PromptTargetLength;
  requireWebVerification?: boolean;
  customFocus?: string;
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
  offlineIntelSummary: {
    matchedSpaceCount: number;
    gapCount: number;
    youtubeUpdateCount: number;
    radarVideoCount: number;
    pythonRowCount: number;
    channelVideoCount: number;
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

  for (const video of videos) {
    if (video.date && Number.isFinite(Date.parse(video.date))) videosWithDateCount += 1;
    if (video.description.trim().length >= 40) videosWithDescriptionCount += 1;
    if (video.hasCaptions) videosWithCaptionsFlagCount += 1;
    if ((timestampNotes[video.id]?.length ?? 0) > 0) videosWithTimestampsCount += 1;
    if (annotations[`video:${video.id}`]?.tag === 'Needs Check') needsCheckCount += 1;
  }

  const gaps: ProjectDataGap[] = [];
  let score = 0;

  if (stories.length > 0) {
    score += 20;
  } else {
    gaps.push({
      id: 'no-stories',
      severity: 'critical',
      resolved: false,
      labelFa: 'هیچ خبر یا مقاله پژوهشی به پروژه متصل نشده است (۰ خبر).',
      promptNoteEn:
        'NO research articles/news stories are attached (0 stories). Primary-source verification is mandatory before recording.',
    });
  }

  if (officialStoryCount > 0) {
    score += 20;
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
  }

  if (videos.length > 0) {
    score += 10;
    // Transcripts are never stored locally inside YouTube Data API metadata.
    gaps.push({
      id: 'no-video-transcripts',
      severity: 'critical',
      resolved: false,
      labelFa: `متن کامل یا زیرنویس ${videos.length} ویدئوی مرجع در بسته موجود نیست.`,
      promptNoteEn: `Full transcripts/subtitles of the ${videos.length} reference YouTube video(s) are NOT attached (only metadata${videosWithDescriptionCount > 0 ? ', descriptions' : ''}${videosWithTimestampsCount > 0 ? ', and manual timestamp notes' : ''}). Do NOT pretend to quote what was said inside those videos.`,
    });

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
    } else {
      gaps.push({
        id: 'no-timestamps',
        severity: 'warning',
        resolved: false,
        labelFa: 'هیچ تایم‌استمپ یا یادداشت فصلی برای ویدئوها ثبت نشده است.',
        promptNoteEn: 'No manual timestamp notes are attached for reference video chapters.',
      });
    }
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
  } else {
    gaps.push({
      id: 'no-quotes',
      severity: 'warning',
      resolved: false,
      labelFa: 'هیچ نقل‌قول مستقیم تأییدشده یا استناد مشخصی ذخیره نشده است.',
      promptNoteEn: 'No saved direct quotes or verified paper excerpts are attached.',
    });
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
        ? 'آمادگی متوسط — نیازمند بررسی منابع اولیه'
        : 'داده ناقص — قبل از ضبط حتماً پژوهش و فکت‌چک کامل شود';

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

  return {
    readinessScore,
    readinessLevel,
    readinessLabelFa,
    officialStoryCount,
    articlesWithFullTextCount,
    videosWithDateCount,
    videosWithDescriptionCount,
    videosWithCaptionsFlagCount,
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

  const lines: string[] = [
    `### Project: ${project.name}`,
    `- **Packet Snapshot Date:** ${capturedAtIso} (video stats recorded at/before this snapshot; always verify whether newer papers or measurements exist).`,
    `- **Contents:** ${stories.length} linked news/research article(s), ${videos.length} linked reference YouTube video(s).`,
    `- **Source Diversity:** ${uniqueOutlets.length} linked outlet(s) (${officialOutlets.length} official agency source(s)), ${uniqueChannels.length} linked channel(s), ${allowlistedUrls.length} verified packet URL(s).`,
  ];
  if (project.description?.trim()) {
    lines.push(`- **Creator Project Brief:** ${project.description.trim()}`);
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
      const cleanQuotes = (ann?.quotes ?? []).map((q) => q.trim()).filter(Boolean);
      const metrics = computeVideoMetrics(video, capturedAtMs);
      const videoUrl = `https://www.youtube.com/watch?v=${video.id}`;
      const metaParts = [
        `**Channel:** ${video.channel}`,
        `**Published:** ${metrics.isoDate || 'Unknown'}`,
        ...(video.duration ? [`**Duration:** ${video.duration}`] : []),
        `**CC Metadata:** ${video.hasCaptions ? 'Yes (transcript text NOT attached)' : 'Unknown/No'}`,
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
      lines.push(
        '',
        '### Auto-Matched Offline Space News (Zero-Quota App Cache — Supplementary Research)',
      );
      for (const match of offlineIntel.matchedSpaceStories) {
        const s = match.story;
        const pub =
          typeof s.date === 'number' && Number.isFinite(s.date)
            ? new Date(s.date).toISOString().slice(0, 10)
            : 'Unknown';
        lines.push('', `#### ${s.title}`);
        lines.push(
          `- **Source:** ${s.source} (${s.official ? 'Official Agency/Institution' : 'Space News Outlet'}) · **Published:** ${pub} · **Matched keywords:** ${match.matchedTerms.join(', ')}`,
        );
        lines.push(`- **URL:** ${s.url}`);
        if (s.summary.trim()) {
          lines.push(`- **Summary:** ${s.summary.trim()}`);
        }
        const cached = cachedArticles?.[s.id];
        const cachedText =
          cached && cached.paragraphs.length > 0 ? cached.paragraphs.join('\n\n').trim() : '';
        const bodyText = s.body.trim();
        if (cachedText && cachedText !== s.summary.trim()) {
          const trimmed = trimCleanly(cachedText, 1_100);
          lines.push(
            `- **Offline Excerpt (cached full article${trimmed.truncated ? ', trimmed' : ''}):**\n${trimmed.text}`,
          );
        } else if (bodyText.length > s.summary.trim().length + 60) {
          const trimmed = trimCleanly(bodyText, 1_100);
          lines.push(
            `- **Offline Excerpt (feed body${trimmed.truncated ? ', trimmed' : ''}):**\n${trimmed.text}`,
          );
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
          if (c.subscribers !== null)
            metricsBits.push(`${formatCompactNumber(c.subscribers)} subs`);
          if (c.engagementRatePct !== null)
            metricsBits.push(`${c.engagementRatePct.toFixed(2)}% eng`);
          lines.push(
            `  - "${c.title}" (${c.channel}${c.contentType ? ` · ${c.contentType}` : ''}) — ${metricsBits.join(' · ')} — ${c.url}`,
          );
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
  projectName: string,
  targetMeta: { label: string; targetWords: string },
  customFocus?: string,
): string {
  const toneCfg = getToneConfig(tone);
  const roleHeadline =
    mode === 'short'
      ? `You are an elite English YouTube Shorts showrunner, retention architect, and space-science fact-checker.`
      : mode === 'titles'
        ? `You are an elite English YouTube packaging strategist (high-CTR titles, thumbnails, and opening hooks) specializing in space, astronomy, and astrophysics channels.`
        : mode === 'audit'
          ? `You are a senior astrophysics research editor, primary-source fact-checker, and YouTube monetization-safety auditor.`
          : `You are an elite English YouTube documentary writer, viral retention strategist, and space-science fact-checker.`;

  const missionLine =
    mode === 'short'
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
    `**Tone Guardrail:** ${toneCfg.avoid}`,
    'Push yourself to deliver top-1% YouTube craft — do NOT give a lazy generic outline, shallow summary, or safe cliché script. Every beat, comparison, visual cue, title, and transition must earn the viewer’s attention while staying strictly truthful.',
  ];

  const focusClean = customFocus?.trim();
  if (focusClean) {
    lines.push('', `**CREATOR PRIORITY / CUSTOM ANGLE:** ${focusClean}`);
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
    '1. **Go Deeper on Primary Science (Beyond the Packet):**',
    '   - Independently investigate peer-reviewed papers, NASA/ESA/STScI/EHT/CERN/arXiv releases, updated measurements, dissenting hypotheses, physical paradoxes, and surprising lesser-known facts that surface-level YouTube explainers gloss over.',
    '   - Look specifically for the *second-order insight* — the "wait, almost nobody realizes *this* part" fact that makes viewers pause and share the video.',
    '2. **Research CURRENT Viral Packaging Trends (Do NOT Reuse Stale Patterns):**',
    '   - Actively examine what title structures, thumbnail visual tensions, hook shapes, and pacing norms are winning high CTR and watch time in English space/science YouTube **right now**.',
    '   - Attached reference videos may be older or use tired formulas — do NOT blindly imitate their titles or opening hooks. Upgrade the packaging for today’s viewer psychology while keeping clickbait 100% honest.',
    '3. **Competitor White-Space & Outperform Audit:**',
    hasVideos
      ? '   - Compare the attached reference videos (titles, dates, metrics, visible framing) against what curious viewers still crave. Explicitly pinpoint: *(a) what is outdated or oversimplified*, *(b) what angle competitors likely rushed or missed*, and *(c) the single sharpest **Unfair Advantage Angle** that beats them without copying a single beat*.'
      : '   - Map out the standard predictable video most creators make on this topic, explicitly reject that generic outline, and build a sharper **Unfair Advantage Angle** driven by a concrete paradox, fresh evidence, or surprising scale shift.',
    '4. **Retention & Shareability Engineering:**',
    '   - Engineer deliberate cognitive tension: open with an unignorable curiosity gap, escalate stakes every 60–90s, alternate concrete human-scale analogies with cosmic extremes, include at least one genuine midpoint perspective flip, and land an ending payoff worthy of the title promise.',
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
    '- **100% Native English Output:** Write exclusively in natural, idiomatic, spoken **ENGLISH** built for global YouTube audiences. ZERO Persian or non-English commentary anywhere in this response.',
    '- **Zero AI-Sounding Writing (FORENSIC ANTI-DETECTION & HUMAN-EDITOR STANDARD):**',
    '  - This script must feel unmistakably written and spoken by a thoughtful human creator — NEVER like mass-produced, templated, or AI-generated content (critical for audience trust AND YouTube Partner Program inauthentic/low-effort content safety).',
    '  - **BANNED AI vocabulary & clichés:** *"delve", "tapestry", "testament to", "embark on a journey", "unlock the secrets", "in the vast expanse of", "mind-boggling", "buckle up", "let\'s dive in", "game-changer", "realm", "symphony", "whispers of", "echoes through time", "a cosmic dance", "breathtaking", "jaw-dropping", "extraordinary", "groundbreaking", "paradigm shift", "unravel", "unveil", "illuminate", "marvel", "enigmatic", "elusive", "relentless", "seamlessly", "intricately", "crucially", "ultimately", "essentially", "notably", "remarkably", "furthermore", "moreover", "additionally", "consequently", "in conclusion", "fascinating", "stunning", "awe-inspiring", "it\'s not just X — it\'s Y", "not only X, but also Y", "here\'s the kicker", "think about that for a second", "it begs the question", "in a world where", "at its core", "from X to Y", "the truth is", "the reality is", "what if I told you", "brace yourself"*.',
    '  - **Kill AI structural fingerprints:** NO uniform paragraph lengths, NO three consecutive sentences of the same length or rhythm, NO triple-adjective stacks, NO breathless exclamation spam, NO robotic "First / Second / Third" signposting, NO neat bow-tie summary line at the end of every paragraph, NO synthetic hype.',
    "  - **Real Spoken Burstiness & Human Texture:** Write for the **ear**, not an essay. Alternate crisp 2–5 word punches with longer narrative beats. Use natural contractions (*it's, don't, we're, can't, that's, you'd*). Include genuine editorial restraint, concrete sensory verbs, occasional natural pivots (*\"Wait — pause there.\"*, *\"Well, sort of.\"*, *\"Here's where it stops behaving.\"*), and sharp specificity instead of vague adjectives.",
    '  - **Mandatory 2-Pass Internal Rewrite:**',
    '    - *Pass A (Internal Draft):* Build maximum scientific depth, curiosity tension, and viral pacing.',
    '    - *Pass B (Ruthless Human Script-Doctor Rewrite):* Re-read every single sentence aloud mentally. Strip any phrase that smells like an LLM, generic YouTube guru, or Wikipedia summary. Replace vague intensity with concrete, verifiable scale or evidence. Output ONLY the polished Pass B version.',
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
    '  1. *Numbers, Dates & Physics Pass:* Re-check every mass, distance, diameter, temperature, light-year figure, unit (solar masses, parsecs, AU), date, and acronym — ensure internal consistency across the whole script.',
    '  2. *YouTube Monetization & Policy Pass:* Confirm transformative originality (zero reused/template/mass-produced feel), zero misleading/false claims, zero exaggerated absolutes (*"Scientists PROVED..."* when preliminary), and clear disclosure of uncertainty/speculation.',
    '  3. *Source & Link Traceability Pass:* Verify every cited URL exists in the Allowlist or live search output, and build a concrete `Claim | Source/URL or [SEARCH QUERY] | Status | Safest Spoken Wording` verification table before finishing.',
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
): string {
  const deliverables = (() => {
    if (mode === 'short') {
      return [
        '1. **Research & Outperform Snapshot** — live web findings beyond the packet (or `[WEB SEARCH UNAVAILABLE]` + exact `[SEARCH QUERY: ...]`) and how this Short beats generic/manual takes in 1–2 crisp bullets.',
        '2. **3 Viral Short Title Options** (max 55 chars each, scored 1–10 for Curiosity, Clarity, Trend Fit, Fact-Safety).',
        '3. **0–3s Opening Hook** (spoken line + exact opening visual pattern interrupt).',
        `4. **Complete Spoken English Short Script** (${targetMeta.targetWords}), split into fast visual beats with separate \`[B-ROLL]\`, \`[ON-SCREEN TEXT]\`, \`[SFX]\`, \`[PAUSE]\` cues and a **seamless loop ending**.`,
        '5. **Pinned Comment Prompt + Short Caption** (spark genuine debate without spam).',
        '6. **Source & Link Verification Table** (`Claim | Source/URL or [SEARCH QUERY] | Status | Safest Spoken Wording`).',
        "7. **Pre-Recording Checklist (`[ ]` / `[x]`)** tailored to this project's actual data gaps.",
      ].join('\n');
    }
    if (mode === 'titles') {
      return [
        '1. **Current Trend & Competitor Outperform Brief** — live trend findings for high-CTR space/science packaging right now (vs. stale reference patterns), plus our #1 Unfair Advantage Angle.',
        '2. **15 High-CTR English Titles** across 5 proven viral archetypes (3 each): Curiosity Paradox, Scale/Extreme Contrast, Myth-Busting, Breaking/Discovery Angle, Human/Consequence Angle. Give each title a score (1–10) for **Curiosity Gap**, **Clarity**, **Trend Potential**, and **Fact-Safety** + 1-line why it outperforms a standard manual title.',
        '3. **5 Thumbnail Concepts + Short Text Pairings** (max 2–4 punchy words on thumbnail; describe exact visual focal point & contrast; NEVER repeat title words).',
        '4. **6 Spoken Opening Hooks (First 10–15s)** in natural human English matching the selected tone (each 2–4 spoken sentences + opening visual cue).',
        '5. **Top 3 Complete Viral Packages (Title + Thumbnail + Hook)** ranked #1, #2, #3 for A/B testing, with honest payoff check.',
        '6. **Monetization / Clickbait Risk Check** on the top picks + **Source & Link Verification Table** + **Pre-Recording Checklist (`[ ]` / `[x]`)**.',
      ].join('\n');
    }
    if (mode === 'audit') {
      return [
        '1. **Executive Data-Gap Verdict** — exact strengths & missing evidence in this project packet.',
        '2. **Deep Primary-Source Research Dossier (Beyond Packet)** — specific NASA/ESA/STScI/EHT/arXiv/Nature/ApJ missions, measurements, controversies, and exact `[SEARCH QUERY: ...]` lookups to gather before recording (NEVER fabricate URLs or unverified paper titles).',
        '3. **Competitor Outperform Matrix** — table comparing `Attached Ref Angle / Generic Take | What Is Stale, Missing, or Oversimplified | Our Unfair Advantage Angle`.',
        '4. **Key Facts vs. Estimates vs. Unresolved Physics Table** — major claims, uncertainty ranges, and pop-sci myths to avoid (protecting against misinformation/demonetization).',
        '5. **Recommended Viral Video Architecture** — chapter-by-chapter retention blueprint + current title/thumbnail direction.',
        '6. **Complete Pre-Recording Checklist (`[ ]` / `[x]`)** covering transcripts/subtitles, timestamps, primary papers, updated numbers, publish/stats dates, and policy review.',
      ].join('\n');
    }
    return [
      '1. **Independent Research & Outperform Brief** — *(a)* key science insights found beyond the packet (or `[WEB SEARCH UNAVAILABLE]` + `[SEARCH QUERY: ...]`), *(b)* current English YouTube packaging trends right now, and *(c)* **Outperform Matrix** (`Attached Ref / Generic Manual Take | Weak Spot or Gap | Our Unfair Advantage Angle`).',
      '2. **Top 3 Viral Packaging Options** (Title + Thumbnail Text [2–4 words] + Visual Concept) — scored 1–10 for Curiosity Gap, Trend Fit, Clarity, and Fact-Safety + honest payoff verification.',
      '3. **Retention Architecture Map** — 1 concise bullet plan covering 0–5s pattern interrupt, 15–30s stakes lock, 60–90s re-hooks, midpoint perspective flip, and final payoff.',
      '4. **First 25–35 Seconds (Cold Open Hook + Stakes + Open Loop)** — ZERO slow intro.',
      `5. **Full Chapter-by-Chapter Spoken English Script** (${targetMeta.targetWords}) — Pass-B human-polished, ready to read directly into a mic, with authentic spoken burstiness, 60–90s re-hooks, and cleanly separated \`[B-ROLL]\`, \`[ON-SCREEN TEXT]\`, \`[SFX]\`, \`[MUSIC SHIFT]\`, \`[PATTERN INTERRUPT]\`, \`[PAUSE]\` cues.`,
      '6. **Satisfying Payoff Ending + Natural Bridge** (subtle curiosity bridge to next video + natural comment question — zero robotic begging).',
      '7. **YouTube SEO Package** — short human description (with honest disclaimer if needed), chapter timestamps placeholder list, 5–8 focused tags, and 1 pinned comment.',
      '8. **Source & Link Verification Table** (`Claim | Source/URL or [SEARCH QUERY] | Status | Safest Spoken Wording`) covering every major number, date, object, and claim.',
      "9. **Pre-Recording Verification Checklist (`[ ]` / `[x]`)** tailored directly to this project's actual data gaps.",
    ].join('\n');
  })();

  const glossaryRule =
    matchedGlossary.length > 0
      ? '\n- Keep the exact English terminology listed under **Preferred English Terminology** in Section 6.'
      : '';

  return [
    '# 5. COPY-PASTE READY ENGLISH OUTPUT CONTRACT',
    '**Language Rule:** Deliver the ENTIRE response strictly in **ENGLISH** (no Persian translation inside this message; the creator runs a separate Persian translation & safety audit prompt immediately after reviewing your English output).',
    '',
    deliverables,
    glossaryRule.trim(),
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildPersianAuditFollowUpPrompt(params: {
  projectName: string;
  matchedGlossary: GlossaryEntry[];
}): string {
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

  return [
    `لطفاً کل خروجی انگلیسی بالا برای پروژهٔ «${params.projectName}» را در این پیام جداگانه و فقط به **فارسی دقیق و کامل** بررسی و ترجمه کن (من انگلیسی را کامل متوجه نمی‌شوم و سلامت و درآمدزایی کانالم به دقت این ترجمه و ممیزی وابسته است):`,
    '',
    '۱. **ترجمه خط‌به‌خط / بخش‌به‌بخش و وفادار (خلاصه‌سازی ممنوع!):**',
    '   - تمام تیترها، متن تامنیل، قلاب‌ها، تک‌تک بندهای سناریو، توضیحات یوتیوب و کامنت پین‌شده را کامل، دقیق و بدون حذف هیچ عدد یا قید احتیاطی (مثل «احتمالاً»، «تخمین زده می‌شود»، «بحث‌برانگیز است») به فارسی روان ترجمه کن.',
    '   - اگر خروجی طولانی است، به چند پیام پشت‌سرهم تقسیم کن تا هیچ جمله‌ای حذف یا خلاصه نشود.',
    '',
    '۲. **گزارش دقیق خطا، لینک‌ها، ابهام و ریسک دی‌مانیتایز:**',
    '   - هر عدد، تاریخ، نام مقاله/نویسنده/مؤسسه، DOI، لینک (`https://...`) و ادعای علمی را جداگانه بررسی کن و وضعیت آن را بنویس: **[قطعی و تأییدشده]** / **[تخمینی یا نظری]** / **[نیاز به بررسی دوباره]**.',
    '   - **هشدار قرمز لینک‌ها و منابع:** دقیقاً مشخص کن کدام لینک‌ها در داده‌های اولیه پروژه بوده‌اند، کدام‌ها واقعاً با جست‌وجوی وب باز و تأیید شده‌اند و کدام‌ها ممکن است ناقص، حدس‌زده‌شده یا نیازمند بررسی دستی باشند. هیچ لینک حدس‌زده‌شده‌ای را معتبر اعلام نکن.',
    '   - صادقانه بگو آیا در پیام قبلی **جست‌وجوی زندهٔ وب انجام شد یا نه**.',
    '   - اگر تیتر یا تامنیلی زیادی بزرگ‌نمایی یا کلیک‌بیت گمراه‌کننده است، صریح هشدار بده و جایگزین امن‌تر پیشنهاد بده.',
    '',
    '۳. **ممیزی «ضد هوش مصنوعی» و «برتری نسبت به کار دستی و رقبا»:**',
    '   - **آیا بوی هوش مصنوعی می‌دهد؟** هر جملهٔ انگلیسی که حتی کمی رباتیک، کلیشه‌ای، قالبی یا شبیه متن هوش مصنوعی است را صریح نشان بده و نسخهٔ کاملاً انسانی و طبیعی‌اش را جایگزین کن.',
    '   - **آیا از کار دستی و رقبا جلوتر است؟** صریح و بی‌تعارف بگو آیا این خروجی واقعاً از دیدن دو ویدیوی رقیب در ۲۰ دقیقه عمیق‌تر، تازه‌تر و غیرکپی (بدون خطر Reused Content) هست یا هنوز ساده و تکراری مانده.',
    '',
    '۴. **چک‌لیست نهایی قبل از ضبط (به زبان ساده و عملی):**',
    '   - دقیقاً بگو قبل از فشردن دکمهٔ ضبط، کدام موارد را هنوز باید حتماً چک کنم (`[ ]`) و کدام موارد تأیید شده‌اند (`[x]`).',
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
    offlineIntel = null,
    includeOfflineNewsIntel = true,
    includeRadarIntel = true,
    includeChannelIntel = true,
    mode,
    tone,
    targetLength,
    requireWebVerification = true,
    customFocus,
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
    gapCount: offlineIntel && includeOfflineNewsIntel ? offlineIntel.counts.gapCount : 0,
    youtubeUpdateCount:
      offlineIntel && includeOfflineNewsIntel ? offlineIntel.counts.youtubeUpdateCount : 0,
    radarVideoCount: offlineIntel && includeRadarIntel ? offlineIntel.counts.radarVideoCount : 0,
    pythonRowCount: offlineIntel && includeRadarIntel ? offlineIntel.counts.pythonRowCount : 0,
    channelVideoCount:
      offlineIntel && includeChannelIntel ? offlineIntel.counts.channelVideoCount : 0,
  };

  const hasAnyOfflineIntel =
    offlineIntelSummary.matchedSpaceCount > 0 ||
    offlineIntelSummary.gapCount > 0 ||
    offlineIntelSummary.youtubeUpdateCount > 0 ||
    offlineIntelSummary.radarVideoCount > 0 ||
    offlineIntelSummary.pythonRowCount > 0 ||
    offlineIntelSummary.channelVideoCount > 0;

  const isEmpty = stories.length === 0 && videos.length === 0 && !hasAnyOfflineIntel;
  const targetMeta = resolveTargetLengthMeta(mode, targetLength);

  const dataPacket = formatEnrichedDataPacket({
    project,
    stories,
    videos,
    annotations,
    timestampNotes,
    cachedArticles,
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
    offlineIntelSummary.channelVideoCount > 0;

  const sections = [
    buildRoleSection(mode, tone, project.name, targetMeta, customFocus),
    buildIndependentResearchSection(requireWebVerification, hasBenchmarkVideos),
    buildHumanEnglishAndViralRules(mode),
    buildFactCheckAndSafetyRules(audit, requireWebVerification),
    buildEnglishOutputContract(mode, targetMeta, matchedGlossary),
    `# 6. VERIFIED PROJECT DATA PACKET (SNAPSHOT: ${audit.capturedAtIso})\n${dataPacket}`,
  ];

  const prompt = sections.join('\n\n');
  const persianAuditPrompt = buildPersianAuditFollowUpPrompt({
    projectName: project.name,
    matchedGlossary,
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
    offlineIntelSummary,
    isEmpty,
    isLarge: charCount >= LARGE_PROMPT_CHAR_LIMIT,
    audit,
  };
}
