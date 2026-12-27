import type {
  ProductionLevelId,
  ResolvedChannelPillarId,
  ResolvedNarrativeModeId,
} from './channel-blueprint';
import type {
  LongPromptLength,
  PersianOutputStyle,
  ProjectPromptMode,
  PromptAudienceDepth,
  PromptWorkflow,
  ShortPromptLength,
} from './project-prompt';

export interface StudioSettingExplanation {
  titleFa: string;
  summaryFa: string;
  detailFa?: string;
}

/**
 * Concise Persian explanations grounded strictly in:
 * - Space_Channel_Final_Strategy_Roadmap_FA_FINAL_V2_1_FINAL_QC.txt
 * - CosyVoice3_Channel_Voice_Prompt_Master_FA_v4.txt
 */
export const WORKFLOW_EXPLANATIONS: Readonly<Record<PromptWorkflow, StudioSettingExplanation>> = {
  single: {
    titleFa: '۱ پرامپت کامل (یک‌مرحله‌ای)',
    summaryFa:
      'در یک خروجی: تیتر، مفهوم تامنیل ۲D، فصل‌بندی، ۲ فایل صوتی TTS/CosyVoice 3 و نقشه بصری تولید می‌شود.',
    detailFa: 'برای وقتی که موضوع و زاویه مشخص است و کل بسته را یک‌جا از AI می‌خواهی.',
  },
  phase1: {
    titleFa: 'مرحله ۱: بسته‌بندی (تیتر و قلاب)',
    summaryFa:
      'فقط گزینه‌های تیتر، متن کوتاه تامنیل، کانسپت بصری ۲D و قلاب آغازین ۰ تا ۵ ثانیه ساخته می‌شود (بدون راهنمای CosyVoice 3).',
    detailFa:
      'مناسب وقتی می‌خواهی قبل از نوشتن سناریو، بهترین زاویه کلیک و ورود بیننده را انتخاب کنی.',
  },
  phase2: {
    titleFa: 'مرحله ۲: سناریو روی تیتر برنده',
    summaryFa:
      'سناریوی کامل و ۲ فایل TTS/CosyVoice 3 دقیقاً روی تیتر، تامنیل و قلاب انتخاب‌شده از مرحله ۱ قفل می‌شود.',
    detailFa:
      'فیلدهای مرحله ۱ را می‌توانی با یک کلیک از پاسخ AI استخراج کنی تا تناقضی بین تیتر و متن نباشد.',
  },
};

export const MODE_EXPLANATIONS: Readonly<Record<ProjectPromptMode, StudioSettingExplanation>> = {
  long: {
    titleFa: 'سناریوی بلند (Long-form)',
    summaryFa:
      'اپیزود کامل مستند-علمی با روایت «Show How We Know»، برچسب‌های شواهد (OBSERVED IMAGE / MEASURED DATA / MODEL / ARTIST CONCEPT) و ۲ فایل TTS.',
    detailFa:
      'شامل ساختار فصل‌بندی، نکات تدوین ۲D (Cavalry / Natron / Affinity / Filmora) و چک‌لیست حقوقی.',
  },
  short: {
    titleFa: 'Shorts (۳۰ تا ۶۰ ثانیه)',
    summaryFa:
      'سناریوی کوتاه و پرکشش با قلاب فوری، ریتم فشرده، حلقه بازگشت طبیعی و ۲ فایل TTS سازگار با CosyVoice 3.',
    detailFa: 'بدون زیاده‌گویی و بدون ادعای تأییدنشده — مناسب معرفی یک شگفتی یا کشف مشخص.',
  },
  titles: {
    titleFa: 'عنوان، قلاب و تامنیل',
    summaryFa:
      'مجموعه تیترهای امتیازدار، قلاب‌های آغازین و پیشنهادهای تامنیل ۲D خوانا روی تلویزیون و موبایل بدون کلیک‌بیت فریبنده.',
    detailFa: 'مخصوص مرحله ایده‌پردازی و آزمون زاویه‌های مختلف پیش از نوشتن متن کامل.',
  },
  audit: {
    titleFa: 'پژوهش و فکت‌چک',
    summaryFa:
      'شناسایی شکاف‌های منابع علمی، تفکیک «چه می‌دانیم / چه معنا دارد / چه نمی‌دانیم»، بررسی لایسنس NASA/ESA و نقشه ضبط.',
    detailFa: 'برای کاهش خطای علمی و چک‌لیست انتشار مطابق استاندارد صداقت معرفتی (V2.1).',
  },
};

export const LENGTH_EXPLANATIONS: Readonly<
  Record<LongPromptLength | ShortPromptLength, StudioSettingExplanation>
> = {
  '8-10m': {
    titleFa: '۸ تا ۱۰ دقیقه · ۱٬۲۰۰ تا ۱٬۵۵۰ کلمه',
    summaryFa: 'سرعت مرجع حدود ۱۵۲ کلمه در دقیقه؛ متمرکز روی یک پرسش اصلی بدون شاخه‌زنی اضافه.',
  },
  '12-15m': {
    titleFa: '۱۲ تا ۱۵ دقیقه · ۱٬۸۰۰ تا ۲٬۳۰۰ کلمه',
    summaryFa: 'مدت متعادل کانال برای باز کردن پرسش، نمایش نحوه کشف، شواهد و نتیجه‌گیری صادقانه.',
  },
  '18-25m': {
    titleFa: '۱۸ تا ۲۵ دقیقه · ۲٬۷۰۰ تا ۳٬۸۰۰ کلمه',
    summaryFa:
      'اپیزود عمیق و پرونده‌محور با فصل‌بندی کامل، بررسی فرضیه‌های رقیب واقعی و مقیاس‌سازی بصری.',
  },
  '30-45s': {
    titleFa: '۳۰ تا ۴۵ ثانیه · ۷۵ تا ۱۱۵ کلمه',
    summaryFa: 'شورت بسیار سریع با یک تضاد یا کشف روشن و پایان قابل‌اتصال به ابتدای ویدئو.',
  },
  '45-60s': {
    titleFa: '۴۵ تا ۶۰ ثانیه · ۱۱۵ تا ۱۵۵ کلمه',
    summaryFa:
      'شورت با فضای کافی برای طرح پرسش، اشاره کوتاه به مدرک علمی و یک جمع‌بندی به‌یادماندنی.',
  },
};

export const AUDIENCE_DEPTH_EXPLANATIONS: Readonly<
  Record<PromptAudienceDepth, StudioSettingExplanation>
> = {
  broad: {
    titleFa: 'عمومی با عمق علمی (استاندارد V2.1)',
    summaryFa:
      'قابل‌فهم برای هر مخاطب کنجکاو بدون ساده‌سازی مخرب؛ تشبیه ملموس مقیاس انسانی و پرهیز از اصطلاحات خشک ریاضی.',
  },
  deep: {
    titleFa: 'علمی عمیق',
    summaryFa:
      'تمرکز بیشتر روی روش رصد، بازه خطا، مدل‌های رقیب اخترفیزیکی و ابزارهای مأموریت‌ها (همچنان روان برای خواندن صوتی).',
  },
  story: {
    titleFa: 'تحقیقی و معمایی',
    summaryFa:
      'چیدمان به‌شکل پرونده علمی: مشاهده → پرسش → توضیح‌های معتبر → بررسی شواهد → ابهام‌های باقی‌مانده (بدون تعلیق ساختگی).',
  },
};

export const PILLAR_EXPLANATIONS: Readonly<
  Record<ResolvedChannelPillarId, StudioSettingExplanation>
> = {
  defies_expectations: {
    titleFa: 'پدیده‌های خلاف انتظار (~۴۰٪ سبد کانال)',
    summaryFa: 'پرسش محوری: چرا و چگونه جهان این‌طور عمل می‌کند؟',
    detailFa:
      'موضوعاتی مثل سیاه‌چاله‌ها، گرانش، زمان/فضا، تولد و مرگ ستارگان، انفجارهای کیهانی، کهکشان‌ها و ماده/انرژی.',
  },
  worlds_beyond_earth: {
    titleFa: 'دنیاهای بیرون از زمین (~۳۵٪ سبد کانال)',
    summaryFa: 'پرسش محوری: دنیاهای دیگر چه شکلی هستند و چه شرایطی دارند؟',
    detailFa:
      'سیارات فراخورشیدی، قمرهای منظومه شمسی، اقیانوس‌های زیرسطحی، جو و آب‌وهوای افراطی و شرایط زیست‌پذیری.',
  },
  cosmic_mysteries: {
    titleFa: 'رازها و شواهد تازه (~۲۵٪ سبد کانال)',
    summaryFa: 'پرسش محوری: شواهد چه نشان می‌دهند و چه چیزی هنوز نامعلوم است؟',
    detailFa:
      'پرسش‌های باز، رصدهای غیرعادی، سیگنال‌ها، کشف‌های تازه تلسکوپی و جست‌وجوی علمی حیات (ناشناخته مساوی فرازمینی نیست).',
  },
};

export const NARRATIVE_MODE_EXPLANATIONS: Readonly<
  Record<ResolvedNarrativeModeId, StudioSettingExplanation>
> = {
  investigation: {
    titleFa: 'حالت تحقیقی (Investigation)',
    summaryFa: 'مناسب پرسش‌های باز، داده‌های متعارض و کشف‌های هنوز حل‌نشده.',
    detailFa:
      'مسیر: مشاهده ← پرسش دقیق ← فرضیه‌های معتبر ← ارزیابی شواهد و محدودیت‌ها ← جمع‌بندی و آنچه هنوز نمی‌دانیم.',
  },
  mechanism_scale: {
    titleFa: 'حالت مکانیزم و مقیاس (Mechanism & Scale)',
    summaryFa: 'مناسب پدیده‌های شناخته‌شده و فیزیک قطعی — بدون فرضیه رقیب ساختگی.',
    detailFa:
      'روی نحوه کارکرد فیزیکی، مقیاس‌پذیری ملموس و پیامدهای شگفت‌انگیز بر پایه مشاهدات ثبت‌شده تمرکز می‌کند.',
  },
};

export const PRODUCTION_LEVEL_EXPLANATIONS: Readonly<
  Record<ProductionLevelId, StudioSettingExplanation>
> = {
  standard: {
    titleFa: 'Standard · متعادل (۲D تک‌نفره)',
    summaryFa:
      'ترکیب فوتیج واقعی تلسکوپی، نمودار داده و قالب‌های قابل‌استفاده مجدد Cavalry / Natron / Affinity.',
  },
  signature: {
    titleFa: 'Signature · اپیزود شاخص',
    summaryFa:
      'پژوهش عمیق‌تر به همراه ۳ تا ۵ صحنه توضیحی اختصاصی و برجسته ۲D (بدون وابستگی به 3D/Blender).',
  },
  discovery_update: {
    titleFa: 'Discovery Update · کشف تازه',
    summaryFa:
      'تولید سریع‌تر روی یک کشف جدید با تمرکز بر یک پرسش محوری، نمودار واضح و همان استاندارد دقت علمی.',
  },
};

export const PERSIAN_STYLE_EXPLANATIONS: Readonly<
  Record<PersianOutputStyle, StudioSettingExplanation>
> = {
  natural: {
    titleFa: 'فارسی گوش‌پسند و طبیعی',
    summaryFa:
      'ترجمه و چک فارسی را روان، محاوره‌ای-مستند و خواندنی می‌نویسد؛ مناسب بازبینی سریع حس روایت و ریتم.',
  },
  faithful: {
    titleFa: 'ترجمه وفادار به متن انگلیسی',
    summaryFa:
      'ساختار جمله‌ها و اصطلاحات علمی را تا جای ممکن دقیق و نزدیک به نسخه انگلیسی نگه می‌دارد؛ مناسب کنترل فکت.',
  },
};

export interface StudioRequiredProgress {
  completed: number;
  total: number;
  pct: number;
  modeNeedsLength: boolean;
}

export function computeStudioRequiredProgress(params: {
  missingFields: readonly string[];
  mode?: ProjectPromptMode;
}): StudioRequiredProgress {
  const modeNeedsLength = params.mode === 'long' || params.mode === 'short';
  const missingWithoutTopic = params.missingFields.filter((f) => f !== 'topic').length;
  const total = modeNeedsLength ? 8 : 7;
  const completed = Math.max(0, total - missingWithoutTopic);
  const pct = total > 0 ? Math.round((completed / total) * 100) : 0;
  return { completed, total, pct, modeNeedsLength };
}
