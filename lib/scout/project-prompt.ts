import type { Story } from './feed';
import {
  formatProjectMarkdown,
  type GlossaryEntry,
  type ItemAnnotation,
  type ResearchProject,
  type TimestampNote,
} from './research-utils';
import type { Video } from './youtube';

export type ProjectPromptMode = 'long' | 'short' | 'titles';
export type ProjectPromptTone = 'scientific' | 'storytelling' | 'casual' | 'news';

export const PROMPT_MODES: ReadonlyArray<{
  id: ProjectPromptMode;
  label: string;
  hint: string;
}> = [
  { id: 'long', label: 'سناریوی بلند', hint: 'فصل‌بندی کامل + B-Roll' },
  { id: 'short', label: 'Shorts', hint: '۴۵ تا ۶۰ ثانیه تند' },
  { id: 'titles', label: 'عنوان و قلاب', hint: '۱۰ تیتر + ۵ قلاب + تامنیل' },
];

export const PROMPT_TONES: ReadonlyArray<{
  id: ProjectPromptTone;
  label: string;
  instruction: string;
}> = [
  {
    id: 'scientific',
    label: 'مستند و علمی',
    instruction: 'مستند، دقیق، علمی، قابل‌استناد و به‌دور از اغراق و کلیک‌بیت.',
  },
  {
    id: 'storytelling',
    label: 'داستانی',
    instruction: 'داستانی و سینمایی، روایت‌محور با تعلیق کنترل‌شده و شروع تصویری جذاب.',
  },
  {
    id: 'casual',
    label: 'محاوره‌ای',
    instruction: 'محاوره‌ای، روان، صمیمی و نزدیک به زبان گفتاری طبیعی یوتیوب فارسی.',
  },
  {
    id: 'news',
    label: 'خبری',
    instruction: 'خبری، فوری، مستقیم، شفاف و مبتنی بر جدیدترین یافته‌ها و تاریخ رویدادها.',
  },
];

export const LARGE_PROMPT_CHAR_LIMIT = 16_000;

export interface BuildProjectPromptInput {
  project: ResearchProject;
  stories: Story[];
  videos: Video[];
  annotations: Record<string, ItemAnnotation>;
  timestampNotes: Record<string, TimestampNote[]>;
  glossary?: GlossaryEntry[];
  mode: ProjectPromptMode;
  tone: ProjectPromptTone;
}

export interface BuiltProjectPrompt {
  prompt: string;
  wordCount: number;
  charCount: number;
  storyCount: number;
  videoCount: number;
  noteCount: number;
  quoteCount: number;
  timestampCount: number;
  glossaryCount: number;
  isEmpty: boolean;
  isLarge: boolean;
}

function getToneInstruction(tone: ProjectPromptTone): string {
  return (
    PROMPT_TONES.find((entry) => entry.id === tone)?.instruction ?? PROMPT_TONES[0].instruction
  );
}

function getRoleBlock(mode: ProjectPromptMode, tone: ProjectPromptTone, name: string): string {
  const toneText = getToneInstruction(tone);
  if (mode === 'short') {
    return [
      'تو یک سناریونویس حرفه‌ای یوتیوب Shorts در حوزهٔ فضا، نجوم و علم هستی.',
      `ماموریت: بر اساس داده‌های واقعی پروژهٔ «${name}»، یک سناریوی کوتاه ۴۵ تا ۶۰ ثانیه‌ای فارسی آمادهٔ گویندگی بنویس.`,
      `لحن و سبک نگارش: ${toneText}`,
    ].join('\n');
  }
  if (mode === 'titles') {
    return [
      'تو یک متخصص بسته‌بندی و عنوان‌نویسی یوتیوب در حوزهٔ فضا، نجوم و علم هستی.',
      `ماموریت: بر اساس داده‌های واقعی پروژهٔ «${name}»، مجموعه‌ای از عنوان‌های جذاب، قلاب‌های شروع و ایدهٔ متن تامنیل فارسی طراحی کن.`,
      `لحن و سبک نگارش: ${toneText}`,
    ].join('\n');
  }
  return [
    'تو یک سناریونویس و پژوهشگر ارشد یوتیوب در حوزهٔ فضا، نجوم و علم هستی.',
    `ماموریت: بر اساس داده‌های واقعی پروژهٔ «${name}»، یک سناریوی کامل و روان فارسی برای ویدئوی بلند یوتیوب بنویس که مستقیم قابل خواندن در گویندگی باشد.`,
    `لحن و سبک نگارش: ${toneText}`,
  ].join('\n');
}

function getRulesBlock(mode: ProjectPromptMode, matchedGlossary: GlossaryEntry[]): string {
  const rules: string[] = [
    '- **فقط از داده‌های واقعی پایین استفاده کن.** هیچ آمار، تاریخ، عدد، ادعای علمی یا نقل‌قولی که در داده‌ها نیست را حدس نزن یا جعل نکن.',
    '- اگر جزئیاتی در داده‌ها وجود ندارد، آن را با صراحت «نیاز به بررسی تکمیلی» علامت بزن یا حذف کن.',
    '- زبان خروجی باید فارسی روان، طبیعی و مناسب مخاطب فارسی‌زبان یوتیوب باشد.',
    '- هنگام اشاره به یک یافته یا خبر مهم، نام منبع آن را به‌صورت کوتاه بیاور تا اعتبار علمی حفظ شود.',
  ];
  if (mode === 'long' || mode === 'short') {
    rules.push(
      '- پیشنهادهای تصویری و تدوین را با برچسب مجزای `[B-Roll: ...]` یا `[متن روی تصویر: ...]` بنویس تا با متن گویندگی قاطی نشوند.',
    );
  }
  if (matchedGlossary.length > 0) {
    const terms = matchedGlossary
      .slice(0, 20)
      .map((entry) => `«${entry.source.trim()}» → «${entry.target.trim()}»`)
      .join('، ');
    rules.push(`- در تمام متن، دقیقاً از معادل‌های واژه‌نامه استفاده کن: ${terms}.`);
  }
  return rules.join('\n');
}

function getOutputFormatBlock(mode: ProjectPromptMode): string {
  if (mode === 'short') {
    return [
      '۱. **قلاب ۳ ثانیه اول** (یک جملهٔ ضربه‌زننده و مستقیم)',
      '۲. **متن کامل گویندگی ۴۵ تا ۶۰ ثانیه‌ای** (تقسیم‌شده به بندهای کوتاه، همراه با `[B-Roll: ...]` و `[متن روی تصویر: ...]`)',
      '۳. **پایان / حلقهٔ تکرار (Loop) یا CTA کوتاه**',
      '۴. **۲ پیشنهاد تیتر کوتاه** (حداکثر ۶۰ کاراکتر)',
    ].join('\n');
  }
  if (mode === 'titles') {
    return [
      '۱. **۱۰ عنوان فارسی متنوع** در سبک‌های: سوالی، عددی، داستانی، خبری-تحلیلی و کنجکاوی‌برانگیز (بدون فریب یا کلیک‌بیت دروغین)',
      '۲. **۵ قلاب ۱۵ ثانیه اول (Hook)** برای شروع ویدئو — هرکدام در ۲ تا ۳ جملهٔ گفتاری',
      '۳. **۳ ایدهٔ متن روی تامنیل (Thumbnail Text)** (حداکثر ۲ تا ۴ کلمهٔ کوبنده، تکراری با تیتر نباشد)',
      '۴. **۱ پیشنهاد زاویهٔ اصلی (Angle)** با ذکر دلیل کوتاه بر اساس داده‌های پروژه',
    ].join('\n');
  }
  return [
    '۱. **۳ پیشنهاد عنوان اصلی** (با توضیح کوتاه زاویهٔ هرکدام)',
    '۲. **قلاب ۱۵ تا ۲۵ ثانیه اول (Hook)**',
    '۳. **مقدمهٔ کوتاه** (چرا این موضوع همین الان مهم است؟)',
    '۴. **بدنهٔ فصل‌بندی‌شده** (بخش‌های منظم با تیتر، متن کامل گویندگی فارسی، اشاره به نقل‌قول‌ها/تایم‌استمپ‌های مرتبط و `[B-Roll: ...]`)',
    '۵. **جمع‌بندی و CTA طبیعی** برای کامنت و دنبال‌کردن کانال',
    '۶. **چک‌لیست فکت‌چک** (فهرست منابع اصلی استفاده‌شده در سناریو)',
  ].join('\n');
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

/**
 * Deterministically builds a clean, anti-hallucination AI prompt from a Library project's
 * real saved stories, videos, annotations, quotes, timestamps, and matching bilingual glossary.
 */
export function buildProjectPrompt(input: BuildProjectPromptInput): BuiltProjectPrompt {
  const { project, stories, videos, annotations, timestampNotes, glossary, mode, tone } = input;

  let noteCount = 0;
  let quoteCount = 0;
  let timestampCount = 0;
  const corpusParts: string[] = [project.name];
  if (project.description?.trim()) corpusParts.push(project.description.trim());

  for (const story of stories) {
    const ann = annotations[`story:${story.id}`];
    corpusParts.push(story.title, story.summary);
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

  const isEmpty = stories.length === 0 && videos.length === 0;
  const dataPacket = isEmpty
    ? [
        `### پروژه: ${project.name}`,
        ...(project.description?.trim() ? [project.description.trim()] : []),
        '',
        '_هنوز هیچ خبر یا ویدئویی به این پروژه متصل نشده است. لطفاً با توجه به عنوان پروژه یک ساختار اولیه پیشنهاد بده و مشخص کن چه منابعی باید بررسی شوند._',
      ].join('\n')
    : formatProjectMarkdown({
        project,
        stories,
        videos,
        annotations,
        timestampNotes,
        glossary: matchedGlossary,
      });

  const sections = [
    getRoleBlock(mode, tone, project.name),
    `## قوانین مهم و فکت‌چک\n${getRulesBlock(mode, matchedGlossary)}`,
    `## قالب خروجی مورد انتظار\n${getOutputFormatBlock(mode)}`,
    `## بستهٔ داده‌های واقعی پروژه\n${dataPacket}`,
  ];

  const prompt = sections.join('\n\n');
  const charCount = prompt.length;
  return {
    prompt,
    wordCount: countWords(prompt),
    charCount,
    storyCount: stories.length,
    videoCount: videos.length,
    noteCount,
    quoteCount,
    timestampCount,
    glossaryCount: matchedGlossary.length,
    isEmpty,
    isLarge: charCount >= LARGE_PROMPT_CHAR_LIMIT,
  };
}
