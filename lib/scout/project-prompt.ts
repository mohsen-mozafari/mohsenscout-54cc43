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
  shortHint: string;
  voiceProfile: string;
  avoid: string;
}> = [
  {
    id: 'cinematic',
    label: 'سینمایی و حماسه‌ای',
    shortHint: 'تصویری، باشکوه و عمیق (سبک Lemmino / Astrum)',
    voiceProfile:
      'Cinematic, awe-inspiring documentary narration (in the craft spirit of Astrum / Lemmino / Melodysheep). Use evocative yet concrete physical imagery, measured pacing, deliberate [PAUSE] beats before huge scale reveals, and dignified emotional gravity.',
    avoid:
      'Do NOT turn poetic into vague purple prose or empty sci-fi buzzwords. Every epic image must remain physically accurate.',
  },
  {
    id: 'scientific',
    label: 'مستند و علمی',
    shortHint: 'دقیق، مستدل و قابل‌استناد (سبک Veritasium / PBS Space Time)',
    voiceProfile:
      'Sharp, evidence-first science communicator (in the craft spirit of Veritasium / PBS Space Time). Lead with intriguing questions, build reasoning step-by-step, clearly state uncertainty ranges and what scientists actually know vs. infer, and speak with calm intellectual authority.',
    avoid:
      'Do NOT sound like a dry textbook or academic abstract. Keep explanations vivid, intuitive, and spoken aloud.',
  },
  {
    id: 'storytelling',
    label: 'داستانی و معمایی',
    shortHint: 'روایت‌محور با تعلیق و گره‌گشایی (سبک Kurzgesagt / Johnny Harris)',
    voiceProfile:
      'Investigative, story-driven narrator. Open inside a concrete moment or paradox, plant open loops that demand resolution, frame discoveries around real scientists/missions/mysteries, and escalate tension organically toward a satisfying payoff.',
    avoid: 'Do NOT invent fictional quotes, fake drama, or fabricated historical reactions.',
  },
  {
    id: 'casual',
    label: 'صمیمی و محاوره‌ای',
    shortHint: 'روان، گفتاری و نزدیک به مخاطب (سبک Cleo Abram / Scott Manley)',
    voiceProfile:
      'Warm, smart, conversational YouTube creator talking directly to one curious friend ("you", "we", natural contractions like "it\'s", "don\'t", "here\'s the wild part"). Friendly energy, crystal-clear everyday analogies, crisp short spoken sentences, zero stiffness.',
    avoid: 'Do NOT use cringe slang, forced meme spam, or robotic "Hey guys welcome back" filler.',
  },
  {
    id: 'news',
    label: 'خبری و فوری',
    shortHint: 'مستقیم، دقیق و زمان‌مند (سبک گزارش علمی روز)',
    voiceProfile:
      'Fast, authoritative science news anchor (in the craft spirit of breaking astronomy desks). Put the core finding, exact date, telescope/agency, and why it matters right up front. Crisp broadcast rhythm, zero padding, crystal separation of confirmed news vs. preliminary preprints.',
    avoid:
      'Do NOT exaggerate preliminary findings into "confirmed breakthroughs" or invent breaking urgency without verified dates.',
  },
  {
    id: 'mindblowing',
    label: 'شوکه‌کننده و کنجکاوی',
    shortHint: 'مقایسه‌های عظیم مقیاس و حفظ مخاطب بالا (بدون کلیک‌بیت دروغ)',
    voiceProfile:
      'High-retention, curiosity-charged explainer built around real jaw-dropping scale comparisons, counterintuitive physics, and rapid perspective shifts. Grab attention relentlessly using TRUE, mind-stretching numbers and concrete visual analogies that make viewers want to share the video immediately.',
    avoid:
      'Do NOT exaggerate facts, drop uncertainty qualifiers on extreme objects (e.g., black hole mass estimates), or write deceptive clickbait that risks demonetization.',
  },
  {
    id: 'calm',
    label: 'آرام و خواب‌آور',
    shortHint: 'ریتم نرم، آرامش‌بخش و عمیق برای ویدیوهای طولانی شبانه',
    voiceProfile:
      'Soothing, meditative, late-night cosmic deep-dive voice (in the craft spirit of calm science sleepers). Flowing, gentle cadence, smooth transitions, warm wonder, zero shouting, zero abrupt hype spikes, subtle soundscape and slow visual cues.',
    avoid:
      'Do NOT use loud exclamation marks, rapid-fire jump-cut pacing, or anxious/alarmist phrasing.',
  },
  {
    id: 'debunk',
    label: 'تحلیلی و رد باور غلط',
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
  for (const story of stories) {
    const u = story.url.trim();
    if (u && !seenUrls.has(u)) {
      seenUrls.add(u);
      allowlistedUrls.push(`${u} — ${story.source} (${story.official ? 'Official' : 'News'})`);
    }
  }
  for (const video of videos) {
    if (!video.id.trim()) continue;
    const u = `https://www.youtube.com/watch?v=${video.id.trim()}`;
    if (!seenUrls.has(u)) {
      seenUrls.add(u);
      allowlistedUrls.push(`${u} — YouTube ref: ${video.channel}`);
    }
  }

  const lines: string[] = [
    `### Project: ${project.name}`,
    `- **Packet Snapshot Date:** ${capturedAtIso} (video stats recorded at/before this snapshot; always verify whether newer papers or measurements exist).`,
    `- **Contents:** ${stories.length} news/research article(s), ${videos.length} reference YouTube video(s).`,
    `- **Source Diversity:** ${uniqueOutlets.length} article outlet(s) (${officialOutlets.length} official agency source(s)), ${uniqueChannels.length} reference YouTube channel(s), ${allowlistedUrls.length} verified packet URL(s).`,
  ];
  if (project.description?.trim()) {
    lines.push(`- **Creator Project Brief:** ${project.description.trim()}`);
  }
  if (allowlistedUrls.length > 0) {
    lines.push('', '### Verified URL Allowlist (ONLY Links Provided in This Packet)');
    for (const entry of allowlistedUrls.slice(0, 40)) {
      lines.push(`- ${entry}`);
    }
  }

  if (stories.length === 0 && videos.length === 0) {
    lines.push(
      '',
      '_NO articles or reference videos are currently linked to this project. Build an initial research blueprint and viral angle strictly from verified science / web research, and clearly flag every claim for double-checking._',
    );
    return lines.join('\n');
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

  if (matchedGlossary.length > 0) {
    lines.push('', '### Bilingual Terminology Lock (Use Exact Terms)');
    for (const entry of matchedGlossary.slice(0, 25)) {
      lines.push(
        `- English: **${entry.source.trim()}** ↔ Persian (Part 2): **${entry.target.trim()}**`,
      );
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
    `**Selected Voice / Tone — ${toneCfg.id.toUpperCase()} (${toneCfg.label}):**`,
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

function buildHumanEnglishAndViralRules(mode: ProjectPromptMode): string {
  const lines = [
    '# 2. HUMAN-WRITTEN ENGLISH & VIRAL RETENTION RULES (CRITICAL)',
    '- **Output Language for YouTube (Part 1):** Native, idiomatic, spoken **ENGLISH** built for global YouTube audiences. ZERO Persian mixed into Part 1.',
    '- **Zero AI-Sounding Writing (FORENSIC HUMAN-EDITOR PASS):**',
    '  - BANNED clichés & robotic tells: *"delve", "tapestry", "testament to", "embark on a journey", "unlock the secrets", "in the vast expanse of", "mind-boggling", "buckle up", "let\'s dive in", "game-changer", "realm", "symphony", "whispers of", "echoes through time", "a cosmic dance", "it\'s not just X — it\'s Y", "not only X, but also Y", "here\'s the kicker", "think about that for a second", "it begs the question", "in a world where", "at its core", "from X to Y", "furthermore", "moreover", "in conclusion", "fascinating"* (limit dramatic adjectives; prove awe with concrete scale and evidence instead).',
    '  - Kill AI structural fingerprints: NO uniform paragraph lengths, NO triple-adjective stacks, NO breathless exclamation spam, NO robotic "First / Second / Third" transitions, NO neat bow-tie summary sentence at the end of every paragraph.',
    "  - Write for the **ear**, not the page: mix punchy 3–6 word lines with longer narrative beats. Use natural contractions (*it's, don't, we're, can't, that's*), concrete sensory verbs, and occasional conversational pivots. Cut throat-clearing filler.",
    '  - **Mandatory Internal Rewrite:** Before outputting Part 1, re-read every line as a ruthless human YouTube script editor. Replace ANY sentence that sounds generated by an LLM with tighter, more specific human phrasing.',
    '  - Strictly adapt diction, sentence rhythm, and emotional temperature to the selected tone above — changing the tone must noticeably transform how the English sounds.',
    '- **Zero Reused Content / Originality:** NEVER copy or closely paraphrase any attached reference YouTube video. Craft a fresh, transformative angle, original structure, and original analogies.',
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
    '# 3. TRIPLE-PASS FACT-CHECK & ANTI-DEMONETIZATION PROTOCOL (ZERO ERRORS ALLOWED)',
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
    '- **Link Allowlist Rule:** You may ONLY output a `https://...` URL if **(a)** it appears verbatim in the **Verified URL Allowlist** in Section 5 below, OR **(b)** you actually retrieved and verified it live using web search right now. Otherwise, write `[SEARCH QUERY: exact NASA / ESA / STScI / arXiv search terms]` instead of guessing any URL.',
    '- NEVER pretend to quote what was said inside reference YouTube videos whose transcripts are not attached.',
    '- NEVER present viral pop-science myths or sci-fi speculation as proven fact (clearly separate direct observations, mathematical models, simulations, and open hypotheses).',
    '- Run **3 internal verification passes** before finalizing your answer:',
    '  1. *Numbers, Dates & Physics Pass:* Re-check every mass, distance, diameter, temperature, light-year figure, unit (solar masses, parsecs, AU), date, and acronym — ensure internal consistency across the whole script.',
    '  2. *YouTube Monetization & Policy Pass:* Confirm transformative originality (zero reused/template feel), zero misleading/false claims, zero exaggerated absolutes (*"Scientists PROVED..."* when preliminary), and clear disclosure of uncertainty/speculation.',
    '  3. *Source & Link Traceability Pass:* Verify every cited URL exists in the Allowlist or live search output, and build a concrete `Claim | Source/URL or [SEARCH QUERY] | Status | Safest Spoken Wording` verification table before finishing.',
  ];

  if (requireWebVerification) {
    lines.push(
      '',
      '**WEB SEARCH & LIVE CHECK (MANDATORY IF ENABLED IN YOUR TOOL):**',
      '- If you have web search / browsing enabled, **actively search and cross-check** primary sources (NASA, ESA, STScI, Event Horizon Telescope, arXiv, Nature, ApJ, NASA ADS, peer-reviewed observatories) and latest updates BEFORE writing the final script.',
      '- Check exact dates, latest revised measurements, and unresolved controversies.',
      '- If web search is **NOT** available in your current environment, state that clearly at the top of Part 2 (Persian), avoid asserting unverified post-cutoff numbers as settled fact, and mark every item requiring live lookup as `[NEEDS VERIFICATION]`.',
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

function buildDualMessageOutputContract(
  mode: ProjectPromptMode,
  targetMeta: { label: string; targetWords: string },
  matchedGlossary: GlossaryEntry[],
): string {
  const part1Deliverables = (() => {
    if (mode === 'short') {
      return [
        '1. **3 Viral Short Title Options** (max 55 chars each, scored 1–10 for Curiosity, Clarity, Fact-Safety)',
        '2. **0–3s Opening Hook** (spoken line + exact opening visual)',
        `3. **Complete Spoken English Short Script** (${targetMeta.targetWords}), split into fast visual beats with separate \`[B-ROLL]\`, \`[ON-SCREEN TEXT]\`, \`[SFX]\`, \`[PAUSE]\` cues and a **seamless loop ending**`,
        '4. **Pinned Comment Prompt + Short Caption** (spark real debate without spam)',
        '5. **Fact-Check Ledger & Source List** (every key number/claim labeled `[VERIFIED]` / `[ESTIMATE]` / `[NEEDS VERIFICATION]` + primary institution/paper to verify)',
        "6. **Pre-Recording Checklist (`[ ]` / `[x]`)** tailored to this project's actual data gaps",
      ].join('\n');
    }
    if (mode === 'titles') {
      return [
        '1. **15 High-CTR English Titles** across 5 proven viral archetypes (3 each): Curiosity Paradox, Scale/Extreme Contrast, Myth-Busting, Breaking/Discovery Angle, Human/Consequence Angle. Give each title a score (1–10) for **Curiosity Gap**, **Clarity**, **Trend Potential**, and **Fact-Safety** + 1-line why it works.',
        '2. **5 Thumbnail Concepts + Short Text Pairings** (max 2–4 punchy words on thumbnail; describe exact visual focal point & contrast; NEVER repeat title words).',
        '3. **6 Spoken Opening Hooks (First 10–15s)** in natural English matching the selected tone (each 2–4 spoken sentences + opening visual cue).',
        "4. **Top 3 Complete Viral Packages (Title + Thumbnail + Hook)** ranked #1, #2, #3 for A/B testing, explaining which beats the attached reference videos' angle and why.",
        '5. **Monetization / Clickbait Risk Check** on the top picks + **Pre-Recording Source Checklist (`[ ]` / `[x]`)**.',
      ].join('\n');
    }
    if (mode === 'audit') {
      return [
        '1. **Executive Data-Gap Verdict** — exact strengths & missing evidence in this project packet.',
        '2. **Primary-Source Research Targets** — specific NASA/ESA/STScI/EHT/arXiv/Nature/ApJ papers, missions, researchers, and search queries to gather before recording (do NOT fabricate non-existent paper titles — mark suggested search topics clearly if no web tool).',
        '3. **Key Facts vs. Estimates vs. Unresolved Physics Table** — major claims, exact uncertainty ranges, and common pop-sci myths to avoid (protecting against misinformation/demonetization).',
        '4. **Recommended Viral Video Angle & Chapter Architecture** — how to beat the attached reference videos with a genuinely original, higher-retention structure (no copying).',
        '5. **Complete Pre-Recording Checklist (`[ ]` / `[x]`)** covering transcripts/subtitles, timestamps, primary papers, updated numbers, publish/stats dates, and policy review.',
      ].join('\n');
    }
    return [
      '1. **Top 3 Viral Packaging Options** (Title + Thumbnail Text [2–4 words] + Visual Concept) — scored for CTR & Fact-Safety, explaining how this angle outperforms the reference videos.',
      '2. **First 25–35 Seconds (Cold Open Hook + Stakes + Open Loop)** — ZERO slow intro.',
      `3. **Full Chapter-by-Chapter Spoken English Script** (${targetMeta.targetWords}) — ready to read directly into a mic, with natural human cadence, 60–90s re-hooks, and cleanly separated \`[B-ROLL]\`, \`[ON-SCREEN TEXT]\`, \`[SFX]\`, \`[MUSIC SHIFT]\`, \`[PATTERN INTERRUPT]\`, \`[PAUSE]\` cues.`,
      '4. **Satisfying Payoff Ending + Natural Bridge** (subtle curiosity bridge to next video + natural comment question — zero robotic begging).',
      '5. **YouTube SEO Package** — short human description (with honest disclaimer if needed), chapter timestamps placeholder list, 5–8 focused tags, and 1 pinned comment.',
      '6. **Complete Fact-Check Ledger** — table of every major number, date, object, and claim labeled `[VERIFIED]` / `[ESTIMATE]` / `[NEEDS VERIFICATION]` with source institution/year.',
      "7. **Pre-Recording Verification Checklist (`[ ]` / `[x]`)** tailored directly to this project's actual data gaps.",
    ].join('\n');
  })();

  const glossaryRule =
    matchedGlossary.length > 0
      ? `\n- Use the exact bilingual terms from the **Terminology Lock** in the data packet (English source in Part 1, Persian target in Part 2).`
      : '';

  return [
    '# 4. MANDATORY TWO-PART DELIVERY (ENGLISH OUTPUT + SEPARATE PERSIAN VERIFICATION)',
    'The channel creator publishes in **ENGLISH**, but does **NOT** read English fluently. A single translation mistake or missed scientific exaggeration could destroy the channel or trigger demonetization.',
    'Therefore, you MUST deliver **BOTH** parts cleanly separated:',
    '',
    '## PART 1 — COPY-PASTE READY ENGLISH YOUTUBE OUTPUT',
    part1Deliverables,
    '',
    '## PART 2 — پیام جداگانه فارسی (ترجمه دقیق و بازبینی ایمنی کانال)',
    'Deliver Part 2 as a **clearly separated Persian section (or the very next separate message if Part 1 is long)** so the creator understands 100% of what they are publishing:',
    '- **ترجمه دقیق و کامل فارسی (NOT a short summary!):** Faithfully translate EVERY title, hook, chapter, spoken paragraph, thumbnail text, description, and key claim from Part 1 into clear, natural, accurate Persian — preserving numbers, units, qualifiers ("roughly", "possibly", "debated"), and tone nuances.',
    '- **گزارش ایمنی و دی‌مانیتایز (Risk & Accuracy Audit):** Explicitly list in simple Persian:',
    '  1. کدام جملات/اعداد **۱۰۰٪ مطمئن** هستند و منبعشان چیست.',
    '  2. کدام بخش‌ها **تخمینی، نظری یا هنوز حل‌نشده** هستند و آیا لحن انگلیسی درست هشدار داده است.',
    '  3. آیا هیچ تیتر، تامنیل یا جمله‌ای ریسک **کلیک‌بیت گمراه‌کننده، اطلاعات غلط یا شباهت کپی‌رایتی/محتوای تکراری (Reused Content)** دارد یا نه.',
    '  4. آیا جست‌وجوی وب انجام شد یا نه (صادقانه بنویس).',
    '- **چک‌لیست نهایی پیش از ضبط به فارسی** (واضح و عملی).',
    glossaryRule.trim(),
    '- **CRITICAL LENGTH SAFEGUARD:** NEVER truncate, skip, or summarize Part 2 to squeeze both parts into one response. If the full English output + full faithful Persian translation cannot both fit cleanly in one message, output **ALL of Part 1 (English)** first and end with the exact line:',
    '  `برای دریافت ترجمه دقیق و کامل فارسی و گزارش ایمنی کانال (بخش ۲)، بنویس: فارسی`',
    '  Wait for the user to reply `فارسی`, then deliver the COMPLETE, uncompressed Part 2.',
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
    `لطفاً کل خروجی انگلیسی بالا برای پروژهٔ «${params.projectName}» را در این پیام جداگانه و فقط به **فارسی دقیق و کامل** بررسی و ترجمه کن (من انگلیسی را کامل متوجه نمی‌شوم و سلامت و مانیتایز شدن کانالم به دقت این ترجمه وابسته است):`,
    '',
    '۱. **ترجمه خط‌به‌خط / بخش‌به‌بخش و وفادار (خلاصه‌سازی ممنوع!):**',
    '   - تمام تیترها، متن تامنیل، قلاب‌ها، تک‌تک بندهای سناریو، توضیحات یوتیوب و کامنت پین‌شده را کامل، دقیق و بدون حذف هیچ عدد یا قید احتیاطی (مثل «احتمالاً»، «تخمین زده می‌شود»، «بحث‌برانگیز است») به فارسی روان ترجمه کن.',
    '   - اگر بخشی بیش از حد طولانی است، به چند پیام پشت‌سرهم تقسیم کن تا هیچ جمله‌ای حذف یا خلاصه نشود.',
    '',
    '۲. **گزارش دقیق خطا، لینک‌ها، ابهام و ریسک دی‌مانیتایز:**',
    '   - هر عدد، تاریخ، نام مقاله/نویسنده/مؤسسه، DOI، لینک (`https://...`) و ادعای علمی را جداگانه بررسی کن و وضعیت آن را بنویس: **[قطعی و تأییدشده]** / **[تخمینی یا نظری]** / **[نیاز به بررسی دوباره]**.',
    '   - **هشدار قرمز لینک‌ها و منابع:** دقیقاً مشخص کن کدام لینک‌ها در داده‌های اولیه پروژه بوده‌اند و کدام‌ها ممکن است ناقص، حدس‌زده‌شده یا نیازمند باز کردن و بررسی دستی در مرورگر باشند. هیچ لینک حدس‌زده‌شده‌ای را معتبر اعلام نکن.',
    '   - اگر تیتر یا تامنیلی زیادی بزرگ‌نمایی یا کلیک‌بیت گمراه‌کننده است، صریح هشدار بده و جایگزین امن‌تر پیشنهاد بده.',
    '   - بررسی کن که هیچ بخشی شبیه کپی یا بازنویسی نزدیک از ویدئوهای مرجع نباشد (خطر Reused Content).',
    '   - اگر جمله‌ای در متن انگلیسی حتی کمی بوی هوش مصنوعی، کلیشه یا رباتیک بودن می‌دهد، صریح علامت بزن و نسخهٔ انسانی‌ترش را پیشنهاد بده و مطمئن شو دقیقاً با لحن انتخابی هماهنگ است.',
    '',
    '۳. **چک‌لیست نهایی قبل از ضبط (به زبان ساده و عملی):**',
    '   - دقیقاً بگو قبل از فشردن دکمهٔ ضبط، کدام موارد را هنوز باید حتماً چک کنم (`[ ]`) و کدام موارد تأیید شده‌اند (`[x]`).',
    glossaryLines,
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * Deterministically builds a production-grade, English-output YouTube prompt with:
 * - Real project data enrichment (publish dates, descriptions, captions metadata, cached article text, real velocity benchmarks)
 * - Automatic data-gap readiness audit (so the AI addresses missing transcripts, official sources, timestamps, quotes, etc.)
 * - 8 distinct human-sounding creator tones & anti-AI cliché rules
 * - 3-pass scientific accuracy & YouTube anti-demonetization protocol
 * - Mandatory two-part output (English YouTube deliverable + separate faithful Persian verification message)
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
    quoteCount,
    timestampCount,
    capturedAtMs,
  });

  const isEmpty = stories.length === 0 && videos.length === 0;
  const targetMeta = resolveTargetLengthMeta(mode, targetLength);

  const dataPacket = formatEnrichedDataPacket({
    project,
    stories,
    videos,
    annotations,
    timestampNotes,
    cachedArticles,
    matchedGlossary,
    capturedAtMs,
    capturedAtIso: audit.capturedAtIso,
  });

  const sections = [
    buildRoleSection(mode, tone, project.name, targetMeta, customFocus),
    buildHumanEnglishAndViralRules(mode),
    buildFactCheckAndSafetyRules(audit, requireWebVerification),
    buildDualMessageOutputContract(mode, targetMeta, matchedGlossary),
    `# 5. VERIFIED PROJECT DATA PACKET (SNAPSHOT: ${audit.capturedAtIso})\n${dataPacket}`,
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
    isEmpty,
    isLarge: charCount >= LARGE_PROMPT_CHAR_LIMIT,
    audit,
  };
}
