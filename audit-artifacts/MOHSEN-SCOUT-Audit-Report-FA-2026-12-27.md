# ممیزی ریشه‌ای، شبیه‌سازی سرتاسری و Red-Team
## MOHSEN SCOUT — موتور پژوهش و تولید سناریو (نسخه 1.0.10)

- **تاریخ ممیزی:** 2026-12-27
- **حالت اجرا:** Report-Only (هیچ فایل کد پروژه تغییر نکرد؛ `git status --short` فقط پوشه جدید `audit-artifacts/` را نشان می‌دهد)
- **مبنای مرجع:** کد زنده مخزن + دو فایل پیوست‌شده (`Space_Channel_Final_Strategy_Roadmap_FA_FINAL_V2_1_FINAL_QC` و `CosyVoice3_Channel_Voice_Prompt_Master_FA_v4`)
- **خروجی‌های خام شبیه‌سازی و پرامپت‌های تولیدشده:** پوشه `audit-artifacts/sim/out/`

> یادداشت صداقت: این محیط دسترسی زنده به اینترنت/YouTube API، دستگاه اندروید واقعی، خروجی صوتی واقعی CosyVoice و صدای `.wav` ندارد. هرچه در این گزارش «اجرا شد» با کد واقعی مخزن اجرا شده است؛ هرچه قابل اجرا نبود، صریحاً جدا شده است. پاسخ‌های «هوش مصنوعی خارجی» در شبیه‌سازی را خودم به‌عنوان نقش AI خارجی ساختم و از اعتبارسنج‌های واقعی برنامه عبور دادم.

---

## ۱) نقشه معماری کشف‌شده (ممیزی زنده کد)

### ۱-۱) پشته و ساختار
| لایه | مسیر | نقش واقعی |
|---|---|---|
| اپلیکیشن Expo Router | `app/` | صفحات پروژه، `app/project-prompt.tsx` برای استودیوی پرامپت |
| کتابخانه هسته | `lib/scout/` (~۶۰ ماژول TS) | هویت کانل، پرامپت‌ساز، بسته‌های تبادل AI، اعتبارسنجی ورود، ممیزی متن/TTS، موتورهای پژوهش، ذخیره‌سازی |
| رابط کاربری | `components/scout/` | `ProjectPromptStudio.tsx` (۵٬۹۶۳ خط)، `ManualResearchPipelineCard.tsx` (۳٬۷۴۹ خط) و ~۶۰ کامپوننت دیگر |
| موتور پایتون | `tools/youtube-scout/` | `scripts/scout.py` + ۵ فایل تست؛ تولید XLSX و خروجی JSON برای اندروید |
| ماژول‌های بومی | `modules/scout-translation`، `modules/scout-python` | پل Kotlin/Android برای ترجمه ML Kit و اجرای اسکریپت پایتون |
| تست و CI | `tests/` (۳۱ فایل، همه در اسکریپت `npm test`)، `.github/workflows` | ۳۷۸ تست TS + ۱۵ تست پایتون |
| مستندات قبلی | `docs/` | گزارش‌های ممیزی نسخه‌های 1.0.4 تا 1.0.6 (مبنای این گزارش کد فعلی است) |

### ۱-۲) ماژول‌های کلیدی چرخه (با نقش دقیق)
| ماژول | نقش |
|---|---|
| `lib/scout/channel-blueprint.ts` | `CHANNEL_IDENTITY` (V2.1)، ۳ ستون، حالت‌های روایت، `COSYVOICE_INSTRUCTIONS` (کتابخانه A–Q)، `buildOptimizedChannelIdentityMasterText` / `buildOptimizedCosyVoiceMasterText`، بلوک ترکیبی `buildChannelAndCosyVoiceBlock`، قواعد مشترک ضدکلیشه |
| `lib/scout/project-prompt.ts` (۴٬۱۱۳ خط) | `buildProjectPrompt` برای `mode`های `long/short/titles/audit` و `workflow`های `single/phase1/phase2`؛ `parsePhase1PackagingResponse`؛ `buildDataAudit` (امتیاز ۰–۱۰۰ آمادگی)؛ `formatEnrichedDataPacket` (بسته داده غنی‌شده با برچسب منبع)؛ `buildEnglishOutputContract`؛ `buildPersianAuditFollowUpPrompt` |
| `lib/scout/external-research-package.ts` (۱٬۶۸۹ خط) | ساخت بسته Stage A (کشف/ابهام‌زدایی)، Stage B (پالایش)، Stage C (پیگیری کمبودها)، Stage D (ممیزی ۱۲بعدی اسکریپت) با `requestId`، `projectFingerprint` (`fp_v2_*`)، `researchFingerprint` (`fp_r1_*`)، `roundIndex`، `scriptContentHash` |
| `lib/scout/external-research-import.ts` (۲٬۶۶۰ خط) | اعتبارسنجی صفراعتماد پاسخ‌های AI: هم‌خوانی پاکت (requestId/fingerprint/roundIndex/schema)، Zod، رد `__proto__`، رد URL ناامن، رد شناسه جعلی، تطبیق `engineCoverage` با اسنپ‌شات، برچسب اجباری `ai_reported_unverified`، یکپارچگی ممیزی Stage D |
| `lib/scout/humanizer-audit.ts` (۲٬۹۹۰ خط) | استخراج متن پاک (`extractCleanScriptFromAiOutput`)، ممیزی آفلاین ۲۲+ گروه قاعده (`auditEnglishScriptForHumanAndTts`)، اعتبارسنجی هم‌ترازی دو فایل (`validateTwoFileNarrationConsistency`) |
| `lib/scout/four-engine-research.ts` (۱٬۶۹۷ خط) | `buildFourEngineSnapshot` از ۴ موتور: YouTube Search، Opportunity Radar، Python Scout، Channel Analyzer؛ `formatEnrichedDataPacket` بخش §۶ از همین اسنپ‌شات تغذیه می‌شود |
| `lib/scout/research-brain.ts` (۲٬۰۴۰+ خط) | `synthesizeFourEngineBrain`: انسجام بین‌موتوری، نویز، هم‌پوشانی ویدئوها، کانال‌های همسو، کهن‌الگوی تیتر، خوشه‌های معنایی، کوئری‌های بعدی، هشدارهای چندمعنایی (مثل «sun» / «corona») |
| `lib/scout/research-coordinator.ts` | `evaluateLocalCompletenessGate`: ۷ بررسی (YouTube ≥۵، Radar ≥۳، Python ≥۱، کانال ≥۱، منابع وب ≥۲ دامنه، پوشش Stage B، گزینش معتبر) |
| `lib/scout/research-store.ts` (۲٬۴۲۲ خط) | ذخیره‌سازی بخش‌بندی‌شده SQLite با مهاجرت از AsyncStorage، `hydrateResearchSections` برای بخش‌های خراب |
| `lib/scout/prompt-studio.ts` | `resolveTwoFileAuditPair`، `buildFilteredExternalFixPrompt` (فقط issues واقعی و stale-aware) |
| `lib/scout/voice-card.ts` / `studio-settings-meta.ts` | کارت صدا و توضیحات متای استودیو |
| `components/scout/ProjectPromptStudio.tsx` | چرخه UI: ساخت بسته ← کپی به AI خارجی ← Import پاسخ ← ساخت پرامپت نهایی ← کپی پرامپت دومرحله‌ای ← ساخت بسته ممیزی ← Import ممیزی، با state جدا به‌ازای هر `projectId` |

### ۱-۳) جریان واقعی داده (ورودی ← خروجی)
```
Project + StudioPrefs (mode/workflow/tone/pillar/length...)
        │  ← computeResearchIdentityFingerprintFromPrefs  (fp_v2_* / fp_r1_*)
        ▼
Stage A: buildDiscoveryRequestPackage → [AI خارجی] → JSON
        ▼  validateAndImportDiscoveryResponse (requestId/fingerprint/roundIndex/schema + honesty)
Plan تأییدشده (approvedRequestId, approvedRoundIndex, approvedFingerprint)
        ▼
۴ موتور محلی: YouTube Search | Opportunity Radar | Python Scout | Channel Analyzer
        ▼  buildFourEngineSnapshot (local_verified)
        ▼  synthesizeFourEngineBrain (coherence, clusters, archetypes, channel ranking)
Stage B: buildCurationRequestPackage → [AI خارجی] → JSON (engineCoverage + selected/rejected + externalSources + factClaims + episodeBrief)
        ▼  validateAndImportCurationResponse (counts، شناسه‌ها، URL، پیش‌پرینت=peerReviewed:false، evidenceRefs)
ExternalResearchSession (workflowState=ready_for_prompt) + Completeness Gate
        ▼
buildProjectPrompt:
   single  → پرامپت کامل (Long یا Short)
   phase1  → انتخاب ۳ گزینه پکیجینگ + کد CosyVoice (خروجی قفل‌شده)
   phase2  → پرامپت نوشتن با LOCKED WINNER CONTRACT از فیلدهای فاز ۱
   titles  → پکیجینگ و تیتر
   audit   → ممیزی داده/علمی و نقشه راه
   + buildPersianAuditFollowUpPrompt (همیشه)
        ▼
[AI خارجی] → دو فایل: clean_tts_script.txt + cosyvoice_production_script.txt (+ پکیجینگ/سئو)
        ▼
auditEnglishScriptForHumanAndTts  +  validateTwoFileNarrationConsistency
        ▼
Stage D: buildScriptAuditRequestPackage → [AI خارجی] → JSON 12 بعد
        ▼  validateAndImportScriptAuditResponse (+ fixPromptEn loop)
ممیزی ذخیره‌شده با auditedContentHash (تشخیص Stale در UI)
```

---

## ۲) چک وضعیت سلامت فنی (اجرای واقعی)

### ۲-۱) موارد اجراشده و نتیجه دقیق
| دستور | نتیجه واقعی |
|---|---|
| `npm ci` | موفق (exit 0) پس از اجرای همگام |
| `npm test` | **موفق: 378 pass / 0 fail** — ۳۱ فایل تست، حدود ۲۷٫۳ ثانیه |
| `npm run lint` (oxlint --type-aware --type-check) | **موفق: 0 error، 4 warning** روی ۱۹۱ فایل (هشدارها در تست‌ها: narrowing با `assert`) |
| `npm run lint:css` | موفق (exit 0) |
| `npx tsc --noEmit` | موفق (exit 0) |
| `npm run build` (`expo export -p web`) | موفق: `dist/` حدود ۲۱MB با `index.html` و `metadata.json` |
| پایتون: `python3 -m compileall tools/youtube-scout` | موفق (exit 0) |
| پایتون: `pytest tools/youtube-scout/tests` | ابتدا ۱ شکست به‌دلیل نبود `openpyxl` در محیط؛ پس از نصب `requirements.txt` در venv موقت: **15 passed** |
| بررسی هم‌خوانی فایل‌های تست | هر ۳۱ فایل تست در `npm test` هستند؛ تست جاافتاده‌ای خارج از اسکریپت نیست |

### ۲-۲) مواردی که در این محیط قابل تست زنده نبود (صادقانه)
- جستجوی زنده YouTube Data API و جستجوی وب (همه فلگ‌های `liveYouTubeSearchAvailable` / `liveWebSearchAvailable` در شبیه‌سازی `false` هستند).
- بیلد و اجرای ماژول‌های بومی اندروید (`scout-translation` با ML Kit، `scout-python` با Chaquopy) — نیاز به Android SDK/دستگاه واقعی.
- اجرای واقعی CosyVoice 3 / GGUF/C++ و گوش‌دادن به فایل `.wav` (کیفیت شنیداری، مکث‌ها، تلفظ نام‌ها و خستگی شنونده در ۱۰–۱۵ دقیقه تست نشده).
- تعامل واقعی با یک مدل AI خارجی در چت (پرامپت‌ها فقط از نظر شکل/کامل‌بودن/تناقض بررسی شدند و پاسخ‌ها را خودم نوشتم).
- بررسی بصری صفحات UI و کلیک‌به‌کلیک (در این ممیزی انجام نشد؛ فقط کد UI/state خوانده شد).
- استعلام زنده قوانین روز یوتیوب (SEO، YPP/Inauthentic، افشای محتوای مصنوعی، EDSA، لایسنس‌ها) — پرامپت‌ها این را به AI خارجی الزام می‌کنند و در ممیزی Stage D «جستجوی زنده» را درخواست می‌کنند؛ اما خودم در این محیط وب‌سرچ زنده انجام ندادم.

---

## ۳) شبیه‌سازی کامل سرتاسری (End-to-End)

### ۳-۱) موضوع و تنظیمات انتخابی
- **موضوع:** «چرا تاج خورشید صدها برابر از سطح داغ‌تر است» (مسئله گرمایش تاج خورشیدی) — معمای علمی اثبات‌پذیر، دارای اندازه‌گیری مستقیم فضاپیما و مکانیزم‌های رقیب؛ مناسب ستون `defies_expectations`.
- **تنظیمات:** `mode=long`، `workflow` = single / phase1 / phase2 (جدا شبیه‌سازی شد)، `tone=scientific`، `audienceDepth=broad`، `targetLength=8-10m`، `pillar=defies_expectations`، `narrativeMode=investigation`، `productionLevel=standard`، Short/Titles/Audit هم با همین تنظیمات تولید شدند.
- **تاریخ اسنپ‌شات:** 2026-12-27.

### ۳-۲) خلاصه خروجی هر مرحله (اعداد واقعی از اجرای کد)
| مرحله | نتیجه واقعی |
|---|---|
| **Stage A** (Discovery) | بسته ۲۷٬۹۷۶ کاراکتر؛ `requestId=disc_r1_my6i1sb1_4skbvt`؛ `fp_v2_87d652b4`؛ Import **موفق**؛ ۰ خطا؛ ۲ هشدار صادقانه درباره نبود دسترسی زنده؛ Plan تأییدشده شامل کوئری‌ها و fan-out و اهداف کانال |
| **موتورهای محلی** | YouTube=8، Radar=8، Python=4، Channel=1؛ همه در اسنپ‌شات با `local_verified` |
| **Brain Synthesis** | انسجام کلی **89**؛ انسجام موتورها: YouTube 100، Radar 98، Python **49**، Channel 90؛ ۸ ویدئوی مشترک در ≥۲ موتور؛ ۲ کانال همسو؛ کهن‌الگوی غالب `Curiosity Question` (۲۰ مورد)؛ خوشه غالب `Solar Physics & Heliosphere`؛ هشدار چندمعنایی «sun» و «corona» به‌درستی فعال |
| **Stage B** (Curation) | بسته ۳۵٬۲۳۱ کاراکتر؛ Import **موفق**؛ ۰ خطا؛ ۲ هشدار تعارض بین‌موتوری (ویدئو در یک موتور انتخاب و در موتور دیگر رد شده)؛ `acceptedVideos=3`، `acceptedChannels=1`، `webFindings=4`، `invalidRefsRejected=0`، `unresolvedClaimRefs=0` |
| **Completeness Gate** | `status=complete`، `sufficiencyMet=true`؛ همه ۷ بررسی پاس؛ ۱ هشدار: نمونه Channel Analyzer فقط ۴ آپلود (<۱۰) ضعیف برای DNA کانال |
| **پرامپت‌ها** | در جدول ۳-۳ |
| **دو فایل خروجی N=1** | سناریوی شبیه‌سازی‌شده با ۶ بخش (B/G/D/O/F/Q)؛ **۸۲۷ کلمه**؛ متن پاک در `clean_tts_script.txt` و فایل CosyVoice با تایم‌استمپ‌های `تجمعی کلمات ÷ 152` در `cosyvoice_production_script.txt` |
| **ممیزی آفلاین (کد واقعی)** | `overall=77`، حکم **`tweak`**؛ امتیازها: Human 80، Rhythm 74، Structure 90، Epistemic 100، TTS 58؛ یافته‌ها: `critical: long-tts-sentences` (۴ جمله >۲۲ کلمه؛ بدترین ۳۳ کلمه)، `warning: uniform-sentence-run` (۴ جمله پیاپی هم‌طول)، `warning: no-contractions` (۰ مخفف)، `warning: tricolon-stacking` (۲ مورد: "bend, break, and deposit"، "narrow, brief, and driven")، `warning: target-word-count-out-of-range` (۸۲۷ کلمه در برابر بازه ۸–۱۰ دقیقه؛ ~5:26 @152WPM)، `info: breath-tag-portability` (۵ `[breath]`)، `info: oov-scientific-acronyms` (NASA) |
| **هم‌ترازی دو فایل (کد واقعی)** | **`ok=true`، `exactOrderedMatch=true`**؛ ۶ بخش CosyVoice؛ ۷۴/۷۴ جمله منطبق؛ ۰ Instruction نامعتبر؛ ۰ `[PAUSE]`؛ ۰ نشت متادیتا؛ خلاصه: «تطابق کاراکتربه‌کاراکتر 100٪» |
| **استخراج متن پاک** | حالت `delimiter`، تطابق کامل با ورودی |
| **Stage D** (ممیزی اسکریپت AI) | بسته ۵۴٬۸۴۷ کاراکتر؛ `scriptContentHash=sh1_8d5d7487`؛ Import **موفق**؛ امتیاز ۸۸؛ ۱ issue هشدار (نبود ارجاع نویسنده/سال برای مطالعه پیکوفلر) |
| **پرامپت ممیزی فارسی** | ۸٬۶۱۸ کاراکتر؛ شامل چک‌لیست TTS، جدول ادعاها، دو فایل، هویت، سیاست زنده و «متن آماده ضبط فارسی»؛ **۰ نشت فارسی در پرامپت‌های انگلیسی** |

> نکته صادقانه درباره سناریوی شبیه‌سازی: متن ۸۲۷ کلمه‌ای عمداً یک خروجی «واقع‌گرایانه و ناقص» بود تا عملکرد ممیز سنجیده شود. ممیز کد واقعاً ایرادها را گرفت (طول، جملات بلند، نبود مخفف، تکرار سه‌تایی). یعنی سناریوی خروجی به‌تنهایی ۱۰/۱۰ نیست و ممیزی آفلاین آن را به درستی `tweak` کرد؛ اما همان‌طور که در BUG-09 می‌آید، ممیزی آفلاین روی متن‌های بسیار بدتر (کلیشه‌های کلیک‌بیتی) هم به‌اندازه کافی سخت‌گیر نیست.

### ۳-۳) جدول پرامپت‌های تولیدشده (همه حالت‌ها)
| حالت | کاراکتر | کلمات | > سقف ۴۸k | Identity | CosyVoice A–Q | قاعده منع `[PAUSE]` | نشت فارسی | ممیزی فارسی |
|---|---:|---:|:---:|:---:|:---:|:---:|:---:|---:|
| Long / single | 51,773 | 7,072 | **بله** | دارد | دارد (کدهای B,A,D,O,G,F,P) | دارد | ۰ | 8,618 |
| Long / phase1 | 29,089 | 3,829 | خیر | دارد (فشرده) | **ندارد** | ندارد | ۰ | 7,039 |
| Long / phase2 | 52,943 | 7,269 | **بله** | دارد | دارد | دارد | ۰ | 8,618 |
| Short / single | 42,110 | 5,633 | خیر | دارد | دارد (B,G,F) | دارد | ۰ | 8,625 |
| Titles | 36,669 | 4,884 | خیر | دارد (فشرده) | ندارد | ندارد | ۰ | 7,052 |
| Audit | 40,521 | 5,371 | خیر | دارد (فشرده) | ندارد | ندارد | ۰ | 7,053 |

بررسی‌های ساختاری تأییدشده:
- **فاز ۲ به‌درستی قفل می‌کند:** بلوک `LOCKED PHASE 1 PACKAGING HANDOFF` با تیتر، تامبنیل، هوک ۰–۵ ثانیه و کد بازکن `[COSYVOICE B]` و قرارداد `LOCKED WINNER CONTRACT (ZERO RE-PITCHING)` در پرامپت فاز ۲ درج شد.
- **هشدار فالبک:** اگر فاز ۲ بدون فیلدهای قفل‌شده ساخته شود، `PHASE 2 HANDOFF FALLBACK WARNING` درج می‌شود.
- **Short:** قرارداد ۲ فایل با بازه ۱۱۵–۱۵۵ کلمه، سه تیتر <۵۵ کاراکتر، فریم ۰–۳ ثانیه، کپشن و چپتر مناسب Short.
- **Titles:** ۱۵ تیتر (<۶۰ کاراکتر) در ۵ کهن‌الگو، ۵ طرح تامبنیل ۲بعدی، ۳ ترکیب A/B، ولی **هدر «Format & Target» اشتباهاً بودجه کلمات حالت بلند (1,200–1,550 spoken words) را نشان می‌دهد** (BUG-07).
- **Long/Single:** دو فایل + TOP/BODY/BOTTOM + چپتر + تگ/هشتگ + ممیزی فشرده + قاعده ضدکلیک‌بیت + Show How We Know + سیاست «وب زنده» (۲۰۲۵/۲۰۲۶ فقط خط‌پایه).

### ۳-۴) جدول امتیازدهی صادقانه (۰ تا ۱۰)
امتیازها بر اساس کد واقعی، خروجی‌های شبیه‌سازی و مقایسه با دو فایل پیوست‌شده است؛ نه بر اساس «سبز شدن تست‌ها».

| # | محور | امتیاز | دلایل کسر نمره |
|---|---|---:|---|
| ۱ | بسته/پرامپت کشف اولیه و ابهام‌زدایی | **8.7** | پاکت JSON دقیق، الزام صداقت درباره جستجوی زنده، اعتبارسنجی سخت‌گیر (رد fingerpint/round/پروتوتایپ/فلگ دروغین). کسر: Plan خروجی به فیلدهای ثابت وابسته است و کیفیت تفسیر موضوع کاملاً به AI خارجی است؛ در این محیط جستجوی زنده واقعی تست نشد (۰٫۵)؛ بخشی از داده‌های کشف (trendSignals) غیرقابل راستی‌آزمایی و صرفاً `ai_reported_unverified` است و در امتیاز آمادگی اثر می‌گذارد (۰٫۸). |
| ۲ | موتورهای داخلی و لایه ترکیب مغز پژوهش | **8.0** | اسنپ‌شات ۴ موتوری، انسجام ۸۹، تشخیص همنامی «sun/corona»، کهن‌الگو و خوشه معنایی کار می‌کند؛ خالی‌بودن موتورها کرش نکرد. کسر: انسجام Python Scout با داده معتبر ۴۹ (ناهم‌خوانی واژگانی عنوان‌ها با موضوع)، قالب `Views/Sub: n/ax` برای مقادیر null، `warningsFa` خالی وقتی همه موتورها خالی‌اند و انسجام ۰ است، Radar بدون views باعث n/a شدن ستون‌های کلیدی همان ویدئو شد (نیازمند بازبینی نگاشت میدان‌ها). |
| ۳ | بسته‌های پالایش، فکت‌چک و پیگیری کمبودها | **8.6** | کنترل تطابق کامل engineCoverage (تعداد + طبقه‌بندی همه رکوردها)، رد شناسه جعلی، رد URL `javascript:`، حذف تکراری‌ها، اجبار `peerReviewed=false` برای پیش‌پرینت، برچسب `ai_reported_unverified`، بررسی `evidenceRefs`، بسته Follow-up با `roundIndex=2` و `parentRequestId` درست. کسر: تعارض «انتخاب در یک موتور و رد در موتور دیگر» فقط هشدار است (آن هم برای هر دو ویدئو رخ داد)، اعتبارسنجی `evidenceRefs` فقط Allowlist است و تناسب معنایی ادعا↔منبع را چک نمی‌کند (در شبیه‌سازی ادعای ۵۸۰۰ کلوین به صفحه کلی مأموریت ارجاع داده شد و پذیرفته شد). |
| ۴ | کیفیت پرامپت کامل (تک‌مرحله‌ای Long) | **8.3** | پوشش کامل هویت + CosyVoice A–Q + فکت‌چک + وب زنده + قرارداد دو فایل + آنکر ضد رانش. کسر: **۵۱٬۷۷۳ کاراکتر > سقف ۴۸٬۰۰۰** حتی پس از فشرده‌سازی؛ تکرار دوباره فهرست منابع خارجی در دو بخش (§E و Registry)؛ قاعده «۷۰/۲۰/۱۰» و «حداکثر ۱ آمار سنگین در هر ۶۰ ثانیه» در سند هویت پیوست‌شده وجود ندارد ولی به‌عنوان هویت V2.1 تزریق شده؛ امتیاز آمادگی ۱۰۰ با منابع کاملاً AI-reported. |
| ۵ | کیفیت و اتصال منطقی پرامپت دو مرحله‌ای (فاز ۱ → فاز ۲) | **7.9** | قرارداد قفل فاز ۲ شفاف و کامل است؛ فالبک هشدار دارد؛ فاز ۱ سه گزینه با تیتر/تامبنیل/هوک می‌خواهد. کسر اصلی: **فاز ۱ کد `A–Q` CosyVoice را می‌خواهد ولی کتابخانه یا توضیح کدها را در پرامپت ندارد** (تنها یک بند درباره CosyVoice در کل ۲۹هزار کاراکتر) → AI خارجی کد را حدس می‌زند/اختراع می‌کند و فاز ۲ همان را قفل می‌کند؛ پارسر فاز ۱ به برچسب‌ها حساس و شکننده است (خروجی بدون هشدار خالی می‌ماند)؛ فاز ۲ با ۵۲٬۹۴۳ کاراکتر از سقف عبور می‌کند. |
| ۶ | پرامپت Short و Titles/Packaging | **7.8** | Short: قرارداد دقیق ۱۱۵–۱۵۵ کلمه، ۳ تیتر <۵۵، فریم ۰–۳ثانیه، دو فایل و ممیزی TTS. Titles: ۱۵ تیتر، ۵ تامبنیل، ۳ ترکیب A/B. کسر: هدر اشتباه «1,200–1,550 spoken words» در حالت Titles (کپی متای Long)؛ پرامپت Short با ۴۲٬۱۱۰ کاراکتر برای یک ویدئوی ۶۰ ثانیه‌ای بیش‌ازحد سنگین و شامل کل بسته داده ۴ موتوری است؛ Titles ۳۶٬۶۶۹ کاراکتر؛ هیچ‌کدام محدودیت «کوتاه‌سازی بسته داده برای Short/Titles» ندارند. |
| ۷ | پرامپت ممیزی فارسی و پرامپت تست/ممیزی AI | **8.8** | پرامپت فارسی ۸٬۶۱۸ کاراکتری با ۵ بند دقیق (جدول ادعاها، ۴ نقطه جراحی، TTS Audit با ۹ تگ تأییدنشده، چک دو فایل و ریاضی ۱۵۲ WPM، ممیزی هویت/سیاست زنده، نسخه فارسی آماده ضبط)؛ Stage D با روبریک ۱۲بعدی، بررسی تناقض امتیاز/خطای بحرانی، اجبار `fixPromptEn` برای خطاهای بحرانی. کسر: نمایش «امتیاز آمادگی: 100/100 — آماده تولید» وقتی همه ۴ منبع AI-reported و تأییدنشده هستند؛ در پرامپت فارسی چند فیلد انگلیسی/داده خام تکراری بدون ترجمه می‌ماند؛ Import ممیزی، هش `auditedContentHash` را اعتبارسنجی نمی‌کند و UI آن را با هش بسته بازنویسی می‌کند (BUG-02). |
| ۸ | کیفیت واقعی سناریوی خروجی نهایی (هوک، ریتم، وایرال، صداقت معرفتی) | **6.8** | هوک ۰–۵ ثانیه قوی و غیرکلیک‌بیتی؛ میانه روایت با سؤال باز و «این عدد نباید ممکن باشد» تعلیق طبیعی دارد؛ تفکیک «می‌دانیم / معنا / نمی‌دانیم» و تفکیک اندازه‌گیری از فرضیه رعایت شد؛ پایان با سؤال باز (بدون کلیشه «But the biggest mystery is still ahead»). کسر: ۸۲۷ کلمه برای ۸–۱۰ دقیقه کافی نیست (~5:26)؛ صفر مخفف محاوره‌ای → لحن کتابی؛ ۴ جمله بالای ۲۲ کلمه (تا ۳۳ کلمه) برای TTS؛ ۲ تریکولون؛ ریتم جملات کوتاه پشت‌سرهم یکنواخت. (نمره ممیزی آفلاین خود برنامه: ۷۷/tweak). |
| ۹ | پکیجینگ و سئو (تیتر، تامبنیل، دیسکریپشن، چپتر، تگ/هشتگ) | **7.7** | تیتر <۶۰ کاراکتر، سه هشتگ (<۶۰ مجموع)، ۵ تگ، چپترهای ۶گانه از ۰۰:۰۰ با فواصل >۱۰ثانیه و منطبق با BODY، دیسکریپشن با کلیدواژه ابتدایی و ارجاع منبع و هشدار افشا. کسر: پکیجینگ نهایی در محیط زنده با SERP و سیاست روز یوتیوب سنجیده نشد؛ ارجاع پیکوفلر «2023 study» بدون نویسنده/ژورنال (خود ممیز Stage D هم آن را warning گرفت)؛ «AI Disclosure: NO ...» نیازمند تأیید سیاست زنده Studio است (پرامپت درست هشدار می‌دهد ولی خروجی نهایی قطعی نویسی شده)؛ عنوان/تامبنیل شبیه‌سازی‌شده از الگوی رقبا الهام دارد و آزمون CTR واقعی ندارد. |
| ۱۰ | انطباق با فایل هویت کانل + فایل CosyVoice | **8.6** | تطابق کامل دو فایل ۷۴/۷۴ جمله و ۱۰۰٪ کاراکتربه‌کاراکتر؛ `Speaker: Mohsen`، `Speed: 1.00x`، دو فایل جدا، منع `[PAUSE]`، تگ‌های تأییدنشده فقط هشدار، هشدار خنده در موضوع جدی، ریاضی ۱۵۲ WPM و تشخیص drift. کسر: قواعد تزریق‌شده ۷۰/۲۰/۱۰ و «۱ آمار/۶۰ثانیه» در سند هویت نیست؛ فاز ۱ کتابخانه A–Q را ندارد؛ حلقه خودترمیمی ممیزی آفلاین نسبت به کلیشه‌ها سخت‌گیر نیست؛ در سند CosyVoice آمده «نمونه پیوسته ۱۰ تا ۱۵ دقیقه گوش کن» که در پرامپت‌ها به‌عنوان چک‌لیست پیش از انتشار وجود دارد ولی خروجی ممیزی آفلاین آن را نمی‌سنجد (ذاتاً شنیداری است). |

**میانگین ساده ۱۰ محور: 8.0 / 10.** جمع‌بندی: موتور مهندسی و اعتبارسنجی ورودی قوی است (۸٫۵+)، اما شکاف‌های «انطباق با سند مرجع»، «فاز ۱ بدون کتابخانه کد»، «اعتبار هش ممیزی»، «تورم پرامپت» و «سخت‌گیری ممیزی آفلاین» مانع ۱۰/۱۰ واقعی‌اند.

---

## ۴) نتایج Red-Team و ریشه‌یابی باگ‌ها

> همه پروب‌های زیر با کد واقعی برنامه اجرا شدند (`audit-artifacts/sim/run.ts`, `probes2.ts`, `probes3.ts`). نتایج خام در `audit-artifacts/sim/out/sim-report.json`، `probes2.json`، `probes3.json`.

### ۴-۱) باگ‌ها و شکاف‌ها

| ID | شدت | مسیر دقیق | ریشه واقعی (Root Cause) | بازتولید / شواهد | تاثیر |
|---|---|---|---|---|---|
| **BUG-01** | **High** | `project-prompt.ts:3207` (درخواست «Recommended CosyVoice Opening Code (A–Q)») در برابر `project-prompt.ts:3572,3819` (`effectiveIncludeCosyVoicePlan = isFullProductionWorkflow` → فاز ۱ کتابخانه A–Q را نمی‌گیرد) | فاز ۱ در گروه «full production» نیست پس بلوک CosyVoice Master حذف می‌شود، ولی قرارداد خروجی فاز ۱ همان AI را ملزم به انتخاب کد `A–Q` می‌کند؛ هیچ تعریفی از کدها در پرامپت نیست. | در `prompt-phase1.md` کل عبارت «CosyVoice» فقط **۱ بار** آمده (خط ۶۴) و `hasCosyVoiceMaster=false`. | انتخاب کد تصادفی/اختراعی در فاز ۱ → قفل‌شدن کد اشتباه در فاز ۲ → لحن بخش اول (هوک) با محتوا هم‌خوان نیست؛ مستقیم روی هوک ۰–۱۵ ثانیه و CosyVoice اثر دارد. |
| **BUG-02** | **High** | `external-research-import.ts:1043, 2620-2621` (فقط echo هش) و `ProjectPromptStudio.tsx:1514-1521` (بازنویسی `auditedContentHash` با `stampedHash` بسته) | اعتبارسنج Stage D هش `auditedContentHash` را با هیچ هش مورد انتظاری مقایسه نمی‌کند و UI به‌جای اعتماد به هش اعلامی AI، هش بسته را روی نتیجه می‌نشاند. | پروب: پاسخ Stage D با `auditedContentHash: "sh1_00000000"` در برابر بسته با `sh1_8d5d7487` → **`ok=true`، `errors=[]`**. | ممیزی متن قدیمی/ویرایش‌شده یا کپی‌شده از جای دیگر، به‌عنوان ممیزی نسخه فعلی ثبت می‌شود؛ تشخیص Stale در UI خنثی می‌شود؛ ریسک تصمیم انتشار بر پایه ممیزی بی‌اعتبار. |
| **BUG-03** | **High** | `project-prompt.ts:945-963` (اعطای ۱۸ امتیاز برای `sessionOfficialCount` از منابع AI-reported)، `1141-1148` (+۸ امتیاز و تکمیل گپ `external-web-sources`)، `1131-1137` (+۱۲ امتیاز موتورهای محلی) | `buildDataAudit` بین «منبع تأییدشده محلی» و «منبع اعلامی AI خارجی» در محاسبه آمادگی تمایز وزنی قائل نمی‌شود؛ گپ `no-stories` هم وقتی منابع وب خارجی وجود دارد بسته می‌شود. | شبیه‌سازی: هر ۴ منبع `ai_reported_unverified`، ۰ خبر محلی، ۰ ویدئوی متصل → `readinessScore=100`، وضعیت «قوی/آماده تولید» و در پرامپت فارسی «امتیاز آمادگی: 100/100». | اعتماد کاذب سازنده؛ توصیه «آماده تولید» بدون منبع مستقلاً تأییدشده؛ ریسک خطای علمی/فکت‌چک در سناریو. |
| **BUG-04** | **Medium** | `channel-blueprint.ts:1216` و `1279` (قاعده ۷۰/۲۰/۱۰ و «حداکثر ۱ آمار سنگین در هر ۶۰ ثانیه») | قواعد عددی سخت به‌عنوان «CHANNEL IDENTITY V2.1» در کد تزریق شده‌اند که در سند پیوست‌شده V2.1 وجود ندارند. | `grep` روی سند پیوست: «70/20»، «۷۰ درصد»، «۶۰ ثانیه/stat per 60s» → **۰ نتیجه**؛ فقط در `channel-blueprint.ts` پیدا می‌شود. (نکته: قانون پایلوت ۵/۴/۳ در سند هست و مشکلی ندارد.) | انحراف تدریجی خروجی از هویت تأییدشده؛ AI خارجی سهمیه خشک «۲۰٪ علم» را رعایت می‌کند و ممکن است برخلاف ساختار واقعی سند (Wonder→Question→Evidence→Discovery→Understanding) عمل کند. |
| **BUG-05** | **Medium** | `humanizer-audit.ts:340-510` (مسیر `stripped_meta`) و `1832-1890` (`CLEAN_METADATA_PATTERNS`) | الگوهای توقف برای «FINAL AUDIT REPORT»/عنوان‌های پایان وجود ندارد و الگوی نشت متادیتا فقط کلیدواژه‌های محدود (`SEO Description`/`SEO Package`) را دارد نه `SEO keywords:`/`Keywords:`. | پروب `extractUnwrapped`: خروجی `mode=stripped_meta` با متن «...FINAL AUDIT REPORT\nHuman 88. Fact check passed.» در انتهای متن پاک (`leaksTitle=true`). پروب دو فایل: متن پاک حاوی «SEO keywords: ...» → `cleanMetadataLeaks=[]`. | اگر AI خروجی را بدون Delimiter بدهد یا کاربر فایل را دستی کپی کند، متادیتا/ممیزی وارد متن TTS می‌شود یا از دید چک‌های ضد نشت پنهان می‌ماند؛ برای متن پاک فایل دوم یعنی خوانده‌شدن متن ممیزی توسط گوینده. |
| **BUG-06** | **Medium** | `project-prompt.ts:238` (`LARGE_PROMPT_CHAR_LIMIT=48_000`)، `4035-4053` (فشرده‌سازی فقط تا سطح ۱ مگر >۵۲k)، `formatEnrichedDataPacket` (ساختار §۶) | بخش استاتیک پرامپت (هویت + CosyVoice کامل + قواعد) ~۲۱k کاراکتر است؛ داده‌های §۶ هم ~۲۰k؛ سقف ۴۸k صرفاً یک برچسب `isLarge` است و جلوی عبور را نمی‌گیرد؛ منابع خارجی دو بار کامل تکرار می‌شوند (§E و Registry). | `prompt-long-single.md`: ۵۱٬۷۷۳ کاراکتر، `isLarge=true`؛ phase2: ۵۲٬۹۴۳؛ short: ۴۲٬۱۱۰؛ titles: ۳۶٬۶۶۹؛ audit: ۴۰٬۵۲۱. | رقیق‌شدن توجه مدل روی قواعد حیاتی (Anti-clickbait، دو فایل، حقایق)، هزینه توکن، ریسک بریدگی در چت‌های با محدودیت کوچک‌تر؛ در Short ۶۰ثانیه‌ای ۴۲k کاراکتر متناسب نیست. |
| **BUG-07** | **Medium** | `project-prompt.ts:2868` (`Format & Target: ... (${targetMeta.targetWords})`) بدون شرط `mode` | `resolveTargetLengthMeta` برای Titles هم بودجه کلمات Long را برمی‌گرداند و در هدر نقش درج می‌شود. | `prompt-titles.md` خط ۷: «Viral Packaging & Titles (1,200–1,550 spoken words (~152 wpm))». | AI ممکن است در حالت Titles سناریوی کامل بنویسد یا بین «فقط پکیجینگ» و «متن گفتاری» سردرگم شود؛ هدر بی‌معنا اعتماد را کم می‌کند. |
| **BUG-08** | **Medium** | `project-prompt.ts:424-517` (`parsePhase1PackagingResponse` / `extractPhase1Field`) | پارسر به فهرست برچسب‌ها و الگوی سرفصل (`Option|Triangle|Pick|Concept|Idea|Package` + A-C/1-3) گره خورده؛ نه هشدار می‌دهد نه فالبک برای «Idea #1»، «CosyVoice Opening:»، یا برچسب‌های فارسی. | `probes2`: «**Idea #1: Hotter Outside**» → یک گزینه با `openingCode=""`؛ «**CosyVoice Opening:** [B]» → `openingCode=""`؛ «گزینه A / عنوان: / کد بازکن:» → `[]`. در حالی که «Option A/B/C» استاندارد کامل پارس شد. | خطای خاموش در انتقال فاز ۱→۲: فیلدهای قفل خالی می‌مانند و کاربر باید دستی پر کند یا فاز ۲ بدون قفل ساخته می‌شود (فالبک هشدار دارد ولی قفل از دست رفته). |
| **BUG-09** | **Medium** | `humanizer-audit.ts:1651-1655` (آستانه حکم) و شدت‌دهی یافته‌ها | حکم `rewrite` فقط اگر `overall<58` یا `criticalCount>=2` یا `actionable>=6`؛ ده کلیشه ممنوعهٔ پشت‌سرهم فقط یک یافته `critical` می‌سازد و جریمه امتیازی آن کم است. | پروب `clicheAudit` (متن ۹۵ کلمه‌ای پر از کلیشه‌های ممنوع: "biggest mystery is still ahead"، "this changes everything"، "universe has a secret"، "truth is more shocking"، "it's a revolution"، "you won't believe"، [laughter] ...): **`overall=81`، حکم `tweak`** نه `rewrite`. | اگر ممیزی آفلاین مبنای تصمیم باشد، اسکریپت کلیک‌بیتی/رباتیک به‌عنوان «نزدیک به عالی» برچسب می‌خورد؛ ریسک Inauthentic Content و افت کیفیت. (Stage D مبتنی بر AI خارجی است، اما ممیزی آفلاین هم در UI نمایش داده می‌شود.) |
| **BUG-10** | **Medium** | `external-research-import.ts:1580` (`params.snapshot.pythonScout.records.length` بدون optional chaining؛ همچنین دسترسی‌های مشابه به `youtubeSearch.records` و ...). | اعتبارسنجی ورودی به شکل کامل اسنپ‌شات فعلی فرض شده؛ اسنپ‌شات قدیمی/ذخیره‌شده ناقص (بدون `records`) باعث استثنای مدیریت‌نشده می‌شود نه خطای تمیز Import. | پروب: اسنپ‌شات با `pythonScout` بدون `records` → `TypeError: Cannot read properties of undefined (reading 'length')` در `validateAndImportCurationResponse`. | برای پروژه‌های ذخیره‌شده قدیمی یا داده ناقص مهاجرت‌نشده، Import کرش می‌کند (ریسک از دست رفتن پاسخ AI/تجربه کاربر). |
| **BUG-11** | **Low** | `four-engine-research.ts:77-80, 1389` | `fmtDec(null)` مقدار `'n/a'` برمی‌گرداند و قالب `${...}x` بدون شرط به آن الصاق می‌شود. | خروجی پرامپت Long: «Views/Sub: **n/ax**» در بخش Radar. | خروجی داده برای AI خارجی بدشکل و مبهم؛ اعتبار بسته داده را کم می‌کند. (همچنین در همان بخش Radar برای ویدئویی که در YouTube Views=1,300,000 دارد، Views برابر n/a ثبت شد؛ نیازمند بررسی نگاشت داده ورودی Radar به رکورد اسنپ‌شات.) |
| **BUG-12** | **Low** | `research-brain.ts` (خروجی `warningsFa`) | وقتی همه موتورها خالی‌اند، انسجام ۰ می‌شود و `warningsFa=[]` برمی‌گردد؛ هشدار «داده صفر است» وجود ندارد. | `probes3`: اسنپ‌شات کاملاً خالی → `brainCoherence=0، warningsFa=[]`؛ تنها یک insight همنامی برگشت. | تشخیص کاربر/UI به گیت کامل‌بودن تکیه می‌کند؛ در صورت دور زدن گیت یا نمایش مغز، صفر بودن داده بی‌صدا می‌ماند. |
| **BUG-13** | **Low** | `README.md:45-46` در برابر `package.json:3` و `app.config.ts:19,57` | README به‌روز نشده. | README: version 1.0.8، versionCode 9؛ کد: 1.0.10 و versionCode 11. | سردرگمی نسخه‌بندی در گزارش باگ/انتشار. |
| **BUG-14** | **Low** | `external-research-import.ts` (منطق تعارض بین‌موتوری) | تعارض رکورد «انتخاب در یک موتور، رد در موتور دیگر» هیچ‌وقت خطا نمی‌شود؛ فقط برای هر طرف هشدار می‌دهد. | `run.ts` Stage B: ۲ هشدار تعارض بین‌موتوری؛ Import موفق. | بسته نهایی هم‌زمان یک ویدئو را در «شواهد منتخب» و «نویز حذف‌شده» دارد؛ ابهام برای AI خارجی. |
| **BUG-15** | **Low** | `external-research-import.ts` (بررسی evidenceRefs) + بسته داده | اعتبارسنجی evidenceRef تنها وجود URL در Allowlist را چک می‌کند؛ پشتیبانی معنایی متن منبع از ادعا را بررسی نمی‌کند. | ادعای «۵۸۰۰ کلوین / ۱ تا ۳ میلیون» با ارجاع به صفحه کلی مأموریت Parker Solar Probe پذیرفته و با برچسب `measured` ثبت شد. | توهم ارجاع (Citation Hallucination) توسط AI خارجی می‌تواند از فیلتر بگذرد؛ اتکا به `ai_reported_unverified` و بازبینی انسانی لازم است. |
| **BUG-16** | **Low** | مستندات/تست‌ها | تست‌های موجود ۳۷۸سبز روی داده مصنوعی ایده‌آل؛ هیچ تستی برای BUG-01، BUG-02، BUG-04، BUG-05 (نشت پایان ممیزی)، BUG-07، BUG-08 (برچسب‌های غیراستاندارد)، BUG-10 (اسنپ‌شات قدیمی) وجود ندارد. | پروب‌های این ممیزی با وجود ۳۷۸ تست سبز، این شکاف‌ها را نشان دادند. | حس امنیت کاذب؛ رگرسیون‌ها دوباره برمی‌گردند. |

### ۴-۲) پروب‌های امنیتی/اعتبارسنجی که **درست** عمل کردند
| پروب | نتیجه |
|---|---|
| `__proto__` در JSON پاسخ | رد شد: «کلید ناامن (__proto__) ... مسدود شد» |
| Fingerprint پروژه دیگر (`fp_v2_deadbeef`) | رد شد: «این پاسخ متعلق به پروژه دیگری است» |
| `liveWebSearchAvailable=true` بدون شاهد وب | رد شد: «هیچ شاهد واقعی وب ... وجود ندارد» |
| `roundIndex` نادرست در Follow-up | رد شد: «شماره راند نامنطبق است (انتظار 2 | دریافت 1)» |
| شناسه جعلی `FAKE_ID_999` در Stage B | رد شد و در `invalidRefsRejected=1` ثبت شد؛ Import ادامه یافت |
| URL ناامن `javascript:alert(1)` | رد شد: «لینک ناامن یا نامعتبر»؛ URL تکراری حذف شد |
| `qualityPassed=true` با رکوردهای طبقه‌بندی‌نشده | رد شد: «همه رکوردهای youtubeSearch باید طبقه‌بندی شوند (1+0 < 8)» |
| تناقض Stage D: overall=95 با ۲ خطای critical | رد شد: «با وجود 2 خطای بحرانی، امتیاز کل 95 نمی‌تواند ۹۰ یا بالاتر باشد» |
| یک کلمه تغییر در فایل CosyVoice | رد شد: `exact-text-mismatch` + `missing-in-clean` + `extra-in-clean` (۷۳/۷۴) |
| `[PAUSE]` + `Speaker: Ali` + تایم‌استمپ غلط | رد شد: `pause-tag-present`, `cosy-speaker-mismatch`, `cosy-wpm-drift-critical`, `cosy-timestamp-gap-warning` |
| تگ ناشناخته `[sigh]` در فایل تولیدی | هشدار `unverified-cosy-inline-tag` |
| موضوع فارسی در بسته انگلیسی | متن جایگزین انگلیسی درج شد؛ نشت فارسی در بسته = ۰ |
| نشست قدیمی بدون `researchSnapshot` | کرش نکرد؛ `readiness=0` و گپ‌های باز نمایش داده شد |
| سقف‌های سئو در ممیزی دو فایل | تگ >۵/۵۰۰ کاراکتر، هشتگ >۵/۶۰ مجموع، چپترها <۳/بدون ۰۰:۰۰/فاصله <۱۰ثانیه، تایم‌استمپ غیرصعودی، drift >۲۵٪ مدت کل — کد دارد (بررسی کد + تست‌های موجود) |
| امنیت وب/وب‌ویو | `dangerouslySetInnerHTML` / `eval` / `new Function` در کد اپ یافت نشد؛ URLهای پاسخ AI اعتبارسنجی می‌شوند |

---

## ۵) نقشه راه اصلاح دقیق (Actionable Fix Blueprint) — پس از تأیید شما

> ترتیب بر اساس اثر روی «کیفیت خروجی و وایرال‌شدن» و «حذف ریسک‌های اعتبار» است. هیچ قابلیت جدید تزئینی پیشنهاد نمی‌شود؛ همه تغییرات حداقلی و ریشه‌ای‌اند.

### P0 — بدون این‌ها خروجی نمی‌تواند ۱۰/۱۰ باشد

1. **رفع BUG-01 (کتابخانه کد در فاز ۱):**
   - در `channel-blueprint.ts` یک تابع سبک `buildCosyVoiceCodeMenuText()` بسازید که فقط **نام کد + کاربرد هر کد A–Q** (یک خط برای هر کد، بدون متن کامل Instruction) را برگرداند (~۱ تا ۲ هزار کاراکتر).
   - در `project-prompt.ts` هنگام `workflow === 'phase1'` این منوی کد را در بخش قرارداد خروجی تزریق کنید و صراحتاً بنویسید: «کد را فقط از این فهرست انتخاب کن و نام کد را دقیقاً مطابق فهرست بنویس».
   - در `parsePhase1PackagingResponse` (BUG-08 را هم پوشش می‌دهد) الگوهای رایج‌تر را اضافه کنید: `CosyVoice Opening`, `Opening Voice`, `Voice Code`, سرفصل‌های `Idea #?\d+`, `Option [ABC123]`, حذف و نرمال‌سازی `#` و شماره؛ و اگر هیچ کدی پیدا نشد هشدار متنی برگردانید (نه خاموش).
   - **معیار پذیرش:** پرامپت فاز ۱ شامل هر ۱۷ کد با معنی باشد؛ خروجی فاز ۱ با هر دو قالب استاندارد و «Idea #1» کد را درست پارس کند؛ تست جدید برای هر دو.

2. **رفع BUG-02 (یکپارچگی هش ممیزی Stage D):**
   - در `validateAndImportScriptAuditResponse` پارامتر `expectedScriptContentHash` اضافه کنید؛ اگر پاسخ `auditedContentHash` داشت و با هش مورد انتظار برابر نبود، **رد یا هشدار blocker** بدهید (حداقل: `ok=false` با پیام «ممیزی برای نسخه دیگری از اسکریپت است»). اگر خالی بود، هش بسته را در UI مهر کنید اما در `notice` صراحتاً «هش توسط AI اعلام نشده» بنویسید.
   - در `ProjectPromptStudio.tsx:1514-1521` مهر زدن کورکورانه `stampedHash` را حذف کنید؛ فقط وقتی هش پاسخ با هش بسته/`requestHashes` بخواند بپذیرید.
   - **معیار پذیرش:** پروب `sh1_00000000` در برابر `sh1_8d5d7487` دیگر `ok=true` ندهد؛ تست واحد.

3. **رفع BUG-03 (صداقت امتیاز آمادگی):**
   - در `buildDataAudit` امتیاز منابع AI-reported را از «کامل» به «مشروط» تبدیل کنید: مثلاً `sessionOfficialCount` حداکثر +۶ (نه ۱۸) و با پرچم `provisional: true`؛ گپ `external-web-sources` را `resolved:false` با severity `warning` بگذارید تا وقتی منبع مستقلاً تأیید نشده، آمادگی از ~۷۰ بالاتر نرود؛ دسته «strong» را فقط وقتی اعطا کنید که حداقل یک منبع محلی/خبری/داوری‌شده تأییدشده وجود داشته باشد.
   - برچسب UI/پرامپت فارسی را از «آماده تولید — داده‌های تحقیق کافی است» به «آماده تولید با راستی‌آزمایی انسانی اجباری منابع AI» تغییر دهید.
   - **معیار پذیرش:** سناریوی شبیه‌سازی با ۴ منبع صرفاً AI-reported دیگر ۱۰۰/۱۰۰ نگیرد؛ تست جدید.

### P1 — اثر مستقیم روی کیفیت وایرال، TTS و انطباق با اسناد مرجع

4. **رفع BUG-04 (انطباق با هویت V2.1):**
   - عبارت «70 / 20 / 10 Balance» و «max 1 heavy stat per ~60s» را از `CHANNEL_IDENTITY` و متن‌های Master حذف کنید و جای آن ساختار واقعی سند (Wonder→Question→Evidence→Discovery→Understanding؛ Show How We Know؛ طنز بدون سهمیه اجباری) را حفظ/تقویت کنید. اگر سهمیه عددی مدنظر سازنده است، باید اول در سند مرجع تصویب شود، نه در کد.
   - تست هم‌خوانی سند↔کد اضافه کنید (لیست قواعد عددی مجاز فقط از سند).

5. **رفع BUG-06 (کنترل تورم پرامپت و Short سبک):**
   - تکرار فهرست منابع خارجی در §۶ را حذف کنید (یکی از دو بخش Registry یا لینک‌های §E کافی است؛ اطلاعات «Supports/Caveat» را فقط یک بار نگه دارید).
   - در `formatEnrichedDataPacket` سطح بودجه مشخص برای `short`/`titles` بدهید (مثلاً Short: فقط ۳ ویدئوی بنچمارک، خلاصه مغز، ۴ منبع + ۴ fact claim؛ حذف جدول‌های کامل Radar/Channel).
   - سقف نرم واقعی اضافه کنید: برای Long اگر پس از سطح ۲ هنوز >۴۸k است، متن بلوک‌های تکراری/قابل بازنویسی را کوتاه کنید و در خروجی `isLarge` راست بماند ولی متن هشدار «پرامپت فشرده شد» ثبت شود. هدف عملی: Long ≤۴۸k، Short ≤۲۶k، Titles ≤۲۴k.
   - **معیار پذیرش:** اجرای همین شبیه‌سازی: long و phase2 زیر ۴۸k، short زیر ۲۶k، بدون حذف حقایق/کاویات/هشدارهای الزامی.

6. **رفع BUG-07 (متای Titles):**
   - در `project-prompt.ts:2868` برای `mode === 'titles'` به‌جای `targetMeta.targetWords` عبارت «Packaging only (no full spoken script)» و برای `mode === 'audit'` «Audit & pre-recording blueprint» چاپ کنید. تست اسنپ‌شات روی پرامپت Titles.

7. **رفع BUG-05 (استخراج/نشت متادیتا):**
   - به الگوهای توقف استخراج `stripped_meta` اضافه کنید: `FINAL AUDIT REPORT`, `AUDIT REPORT`, `HUMAN AUDIT`, `SELF-AUDIT`, `=== RESEARCH_AND_SOURCES_START ===` و هر بلوکی که با «Audit/Scores/Red Team» شروع شود. در `CLEAN_METADATA_PATTERNS` الگوهای `SEO keywords:`, `Keywords:`, `Description:`, `Pinned comment:`, `Alternate titles:` را اضافه کنید.
   - **معیار پذیرش:** پروب `extractUnwrapped` دیگر «FINAL AUDIT REPORT» را در متن پاک نداشته باشد و خط «SEO keywords» در `cleanMetadataLeaks` ثبت شود.

8. **رفع BUG-09 (سخت‌گیری ممیزی آفلاین):**
   - در `auditEnglishScriptForHumanAndTts`: هر کلیشه/کلیک‌بیت متمایز یک یافته جدا یا جریمه تجمعی (humanScore/rhythm) بگیرد؛ اگر `ai-cliches` و `empty-clickbait-hype` هر دو فعال‌اند یا criticalCount ≥۱ با overall ناشی از کلیشه، حکم `rewrite` شود؛ کف امتیاز TTS/Human برای متن کلیشه‌ای پایین‌تر بیاید.
   - **معیار پذیرش:** متن `clicheAudit` باید `rewrite` و امتیاز <۵۸ بگیرد؛ سناریوی ۸۲۷ کلمه‌ای شبیه‌سازی همچنان `tweak` با دلیل‌های درست بماند.

9. **رفع BUG-10 (Null-safety اعتبارسنج Import):**
   - در `validateAndImportCurationResponse` و مسیرهای مشابه، شمارش‌ها را با `?.records?.length ?? 0` و `?.channels?.length ?? 0` بگیرید؛ در صورت نبود ساختار کامل اسنپ‌شات، خطای تمیز «اسنپ‌شات قدیمی/ناقص است — تحقیق محلی را دوباره اجرا کنید» برگردانید (بدون پرتاب استثنا).
   - تست واحد با اسنپ‌شات بدون `records`.

10. **رفع BUG-14 و BUG-15 (کیفیت داده بسته):**
   - برای تعارض انتخاب/رد بین موتورها: رکورد را از `selectedRecords` خودکار حذف کنید یا حداقل آن را یک خطای blocker در `qualityPassed=true` کنید تا بسته متناقض ساخته نشود.
   - کنار هر `factClaim` در بسته داده و ممیزی فارسی، برچسب صریح «منبع ادعا را فقط Allowlist چک کرده؛ تطابق متن منبع با ادعا را خودت تأیید کن» اضافه کنید و در `formatEnrichedDataPacket` شماره/عنوان ادعا را به بخش «Supports» منبع متصل نشان دهید (بدون تغییر اسکیما).

### P2 — پاک‌سازی و جلوگیری از رگرسیون

11. **BUG-11:** در `fmtDec` یا قالب Radar، برای null خروجی `n/a` بدهید نه `n/ax` (مثلاً `fmtDec(r.viewsPerSub,2) === 'n/a' ? 'n/a' : \`${...}x\``). همچنین نگاشت `views` Radar را بررسی کنید تا نبود آن باعث n/a شدن ستون کلیدی ویدئویی که در YouTube Search views دارد نشود (یا در بخش Radar صراحتاً بنویسید views برای این موتور در دسترس نیست).
12. **BUG-12:** در `synthesizeFourEngineBrain` وقتی مجموع رکوردها ۰ است `warningsFa` با متن «هیچ رکوردی در موتورها نیست؛ انسجام قابل محاسبه نیست» برگردانید.
13. **BUG-13:** README را با نسخه ۱٫۰٫۱۰ / versionCode 11 هم‌خوان کنید.
14. **BUG-16 (تست‌های ضد رگرسیون):** تست‌های جدید برای: کتابخانه کد در فاز ۱ (semantic presence)، پارس فاز ۱ برچسب‌های غیراستاندارد، رد هش ناهم‌خوان Stage D، عدم ۱۰۰ شدن آمادگی با منابع صرفاً AI-reported، نبود نشت «FINAL AUDIT REPORT»/«SEO keywords» در متن پاک، حکم rewrite برای کلیشه‌ها، عدم کرش اسنپ‌شات قدیمی، محدوده کاراکتر پرامپت‌ها در هر ۶ حالت، و متای درست Titles/Short.

### چیزهایی که نباید تغییر کنند (نقاط قوت تأییدشده)
- معماری اعتبارسنجی صفراعتماد ورودی‌ها (هم‌خوانی پاکت، رد prototype pollution، URL ناامن، شناسه جعلی، فلگ دروغین، engineCoverage، اجبار `ai_reported_unverified` و `peerReviewed=false` برای پیش‌پرینت) — قوی و مؤثر.
- قرارداد قفل فاز ۱→۲ و هشدار فالبک آن.
- اعتبارسنجی دو فایل CosyVoice↔Clean (تطابق کاراکتربه‌کاراکتر، Instruction، `[PAUSE]`، Speaker/Speed، WPM drift، چپتر Body↔BOTTOM، سقف تگ/هشتگ) — دقیق و کارآمد.
- صراحت «وب زنده = خط‌پایه ۲۰۲۵/۲۰۲۶، نه قانون منجمد» در پرامپت‌های Long/Short/Titles/Audit/Stage D.
- Hمان نبودن زبان فارسی در پرامپت‌های انگلیسی و جایگزینی امن موضوع فارسی در بسته انگلیسی.
- مقاومت نسبی برابر نشست قدیمی بدون اسنپ‌شات در ساخت پرامپت و مهاجرت/بازیابی بخش‌های خراب در ذخیره‌سازی.

---

## پیوست: فایل‌های شواهد قابل بازبینی
| فایل | توضیح |
|---|---|
| `audit-artifacts/sim/run.ts` | درایور اصلی شبیه‌سازی E2E (Stage A/B/D، اسنپ‌شات، مغز، ۶ پرامپت، ممیزی، دو فایل، ۱۱ پروب) |
| `audit-artifacts/sim/probes2.ts` | پروب‌های پارسر فاز ۱، استخراج متن پاک، حکم کلیشه‌ها، منابع تکراری/ناامن، Follow-up، نشست قدیمی، هش Stage D |
| `audit-artifacts/sim/probes3.ts` | پروب موتورهای خالی و مغز |
| `audit-artifacts/sim/script-data.ts` | متن سناریوی شبیه‌سازی‌شده (۶ بخش B/G/D/O/F/Q) |
| `audit-artifacts/sim/out/sim-report.json` | نتایج عددی کامل مرحله‌به‌مرحله |
| `audit-artifacts/sim/out/probes2.json` و `probes3.json` | نتایج خام پروب‌های Red-Team |
| `audit-artifacts/sim/out/prompt-*.md` | پرامپت‌های واقعی تولیدشده برای همه حالت‌ها + پرامپت ممیزی فارسی |
| `audit-artifacts/sim/out/clean_tts_script.txt` و `cosyvoice_production_script.txt` | دو فایل خروجی N=1 شبیه‌سازی |
| `audit-artifacts/sim/out/stage-*.md` | بسته‌های Stage A/B/D تولیدشده با کد برنامه |
| `audit-artifacts/sim/out/four-engine-snapshot.json` | اسنپ‌شات ۴ موتوری شبیه‌سازی |

**دستور بازتولید:**
```bash
npx tsx audit-artifacts/sim/run.ts
npx tsx audit-artifacts/sim/probes2.ts
npx tsx audit-artifacts/sim/probes3.ts
```

**پایان گزارش — هیچ فایل کد پروژه تغییر نکرد. منتظر دستور شما برای اجرای اصلاحات (P0 → P1 → P2) هستم.**
