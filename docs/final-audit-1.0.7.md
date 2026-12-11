# ممیزی مستقل نهایی MOHSEN SCOUT 1.0.7

**وضعیت این سند: ممیزی جزئیِ مبتنی بر شواهد؛ تأیید انتشار صادر نشده است.**

## 1) هویت مخزن و مرز ممیزی

| مورد | مقدار |
|---|---|
| مخزن | [mohsen-mozafari/mohsenscout-54cc43](https://github.com/mohsen-mozafari/mohsenscout-54cc43) |
| شاخه مبنا | `main` |
| HEAD مبنای ممیزی | `0b75b4dff1b1c555dc3fa4bc7fbee1c9eb76d8e3` |
| والد HEAD مبنا | `d9b9dc67f8058b80bfe2a4d46e2b4fc8be9d2100` |
| شاخه اصلاحات ممیزی | `audit/1.0.7-integrity-tdd` |
| SHA نهایی کدِ بررسی‌شده و CI سبز | `7b972cc8473a99658b5849d9d38964e50d6ae624` |
| سند ممیزی | `docs/final-audit-1.0.7.md`؛ commit مستندات پس از SHA کد و بدون تغییر source |
| نسخه package / Expo | `1.0.7` |
| Android versionCode | `8` |
| Android applicationId | `me.bilt.mohsenscout.standalone` |
| Certificate SHA-256 مورد انتظار | `f0907312e5e874dd69c6d142b7160dd2ffac739e332203929776a0feb485f24a` |
| تعداد فایل‌های tracked در HEAD مبنا | **140** |
| تعداد فایل‌های tracked در شاخه ممیزی پس از افزودن این سند | **141** (140 فایل قبلی + همین گزارش) |
| تغییر نسخه | انجام نشد |
| تغییر package ID یا کلید امضا | انجام نشد |
| انتشار یا merge به main | انجام نشد؛ main دست‌نخورده باقی ماند |

توجه: SHA کد بررسی‌شده `7b972cc…` است. commit مستندات پس از آن فقط این Markdown را تغییر می‌دهد؛ هیچ source/config/script/test اجرایی بعد از SHA کد تغییر نکرده است. این سند ادعای اینکه تمام 140 فایل اولیه line-by-line خوانده شده‌اند ندارد.

## 2) خلاصه نتیجه

در بررسی اولیه، 140 فایل درخت مخزن شمارش شد. سه نقص concurrency/data-integrity با تست‌های deferred-promise و fake storage به‌صورت رفتاری بازتولید شدند: دو race در Article Reader و overwrite در quarantine ذخیره‌های وب. برای این موارد اصلاح و تست رگرسیون اضافه شد. علاوه بر آن، چند نقص source-confirmed در read-failure handling، quarantine feed/research، pruning، URL validation و CI پیدا و اصلاح شد.

**تعداد نقص‌های مستقلِ ثبت‌شده در این pass: 10 مورد اصلی** (سه مورد با RED رفتاری، هفت مورد source/config-confirmed). برخی اصلاحات زیرمجموعه‌های ریشه مشترک‌اند؛ بنابراین این عدد را نباید تعداد crashهای مستقل یا اثبات‌شده در دستگاه تعبیر کرد.

| شاخص | نتیجه |
|---|---:|
| نقص‌های رفتاری بازتولیدشده با تست قرمز | 3 |
| نقص‌های additional source/config-confirmed | 7 |
| اصلاحات اعمال‌شده روی شاخه ممیزی | 10 مورد اصلی، به‌علاوه سخت‌سازی‌های مرتبط |
| نقص حل‌نشده / ریسک باقیمانده | چند مورد مهم در بخش 7 |
| تست‌های JavaScript در CI | 118 مورد؛ اجرای موفق روی SHA `1b53c021c4fdec23f6d12500e1171979be5f36f5` |
| native Kotlin JUnit | **PASS** روی SHA `7b972cc…`: Parser 11/11 + ModelRepairPolicy 9/9 = **20/20**، بدون skip/failure |
| Production Web export + Workbox | **PASS** روی run `48838793364` (SHA `7b972cc…`)؛ artifact وب تولید شد |
| Android Release APK روی SHA اصلاحات | انجام نشده |
| Android Release APK روی HEAD مرجع | run اصلی با موفقیت build/sign/verify شد |
| تست Android روی دستگاه واقعی | NOT TESTED |
| تست مرورگر تعاملی/PWA نصب واقعی | NOT TESTED |

## 3) نقص‌های اصلی و اصلاحات

### 3.1 Article Reader: cache hydration race

**فایل:** `lib/scout/article-reader-core.ts`

**علت:** درخواست عادی می‌توانست `readCachedArticle()` را شروع کند؛ سپس force refresh مقاله تازه را در حافظه و storage بنویسد؛ بعد خواندن قدیمی تمام شود و `rememberInMemory()` را با داده کهنه اجرا کند. مالکیت token قبلاً فقط مسیر شبکه را محافظت می‌کرد، نه cache hydration.

**بازآزمایی:** تست deferred promise ابتدا fail شد و دقیقاً `STALE CACHE CONTENT` به‌جای پاراگراف تازه در memory cache نشان داد.

**اصلاح:** generation جداگانه برای cache؛ force refresh آن را از همان لحظه شروع invalidate می‌کند. خواندن کهنه در صورت نیاز فقط به مصرف‌کننده خودش به‌عنوان fallback آفلاین برمی‌گردد و اجازه تغییر حافظه مشترک یا storage ندارد. نوشتن‌های هر story در صف سریالی قرار می‌گیرند و قبل از write مالکیت generation/token را دوباره بررسی می‌کنند.

**رگرسیون‌ها:** hydration دیررس، legacy دیررس، refresh ناموفق، cache hit عادی، چند reader همزمان و cancellation.

### 3.2 Article Reader: legacy migration overwrite race

**فایل:** `lib/scout/article-reader-core.ts`

**علت:** legacy read آهسته می‌توانست بعد از force refresh اجرا شود و رکورد تازه DB را با داده قدیمی جایگزین کند؛ سپس کلید legacy را حذف کند.

**بازآزمایی:** تست deferred legacy read fail شد و متن `STALE LEGACY CONTENT` در payload پایدار مشاهده شد.

**اصلاح:** generation مالک migration؛ قبل از write و بعد از آن generation بررسی می‌شود؛ حذف legacy فقط بعد از write موفق و زمانی انجام می‌شود که migration هنوز مالک generation باشد.

**رگرسیون:** تست تأخیر legacy، force refresh جدید، عدم overwrite رکورد جدید و عدم حذف legacy.

### 3.3 Saved Stories: quarantine overwrite

**فایل:** `lib/scout/web-saved-stories.ts`

**علت:** raw corrupted payload همیشه زیر یک کلید ثابت ذخیره می‌شد؛ رخداد خرابی دوم backup قبلی را جایگزین می‌کرد.

**بازآزمایی:** تست دو payload متمایز نشان داد بعد از رخداد دوم، payload اول دیگر در کلید quarantine نبود.

**اصلاح:** `createAppendOnlyQuarantineStore` با قفل سریالی در همان JS runtime، کلیدهای یکتا، duplicate-idempotency، سقف 25 رکورد و 4 MiB، محاسبه بایت UTF-8 و abort در read/write/quota/retention failure. هیچ رکورد قبلی به‌صورت خودکار حذف نمی‌شود. در adapter بدون `getAllKeys`، اگر رکورد موجود باشد و payload جدید متفاوت باشد، بازیابی مخرب abort می‌شود.

**رگرسیون‌ها:** دو خرابی مستقل، عملیات concurrent، duplicate retry، محدودیت retention، quota error و جلوگیری از overwrite store اصلی.

### 3.4 فساد داده و migration در Feed و Research

**فایل‌ها:** `lib/scout/db.ts`, `lib/scout/db.native.ts`, `lib/scout/news-store.ts`, `lib/scout/research-store.ts`

**علت:** برخی مسیرها raw corrupted payload را در metadata ثابت ذخیره می‌کردند یا خطای quarantine را swallow می‌کردند؛ بعضی migrationها می‌توانستند بدون backup موفق marker را ثبت کنند.

**اصلاح:** Web از append-only quarantine per feed/research namespace استفاده می‌کند؛ Native از جدول موجود `migration_quarantine` با transaction و cap محدود استفاده می‌کند. Feed hydration و Research hydration تا زمانی که backup پایدار موفق نشود ادامه نمی‌یابد. Legacy saved-story migration فقط پس از quarantine موفق و persist داده معتبر، marker می‌زند و کلید legacy را حذف می‌کند.

**وضعیت تست:** تست generic append-only و retention برای Web اضافه شد؛ تست‌های قبلی store و research نیز اجرا شدند. مسیرهای SQLite و migration بومی به JUnit/Gradle و runtime دستگاه نیاز دارند.

### 3.5 Read failure به‌جای cache miss / دیتابیس خالی

**فایل‌ها:** `lib/scout/db.ts`, `lib/scout/db.native.ts`, `lib/scout/article-reader-core.ts`, `lib/scout/translation.ts`

**علت:** برخی wrapperها خطای read را به `null`, `[]`, `{}` یا zero تبدیل می‌کردند؛ Article Reader/Translation نیز ممکن بود storage error را cache miss بداند و شبکه/ترجمه/migration جدید اجرا کند.

**اصلاح:** wrapperهای convenience اکنون read failure را throw می‌کنند؛ مقدار null فقط برای key واقعاً غایب استفاده می‌شود. Article Reader و Translation cache lookup خطای storage را به‌جای miss عبور می‌دهند. Read failure نباید به write جدید، legacy migration یا خالی دانستن مخزن منجر شود. Storage stats و prune نیز خطا را به‌صورت صفر مورد حذف گزارش نمی‌کنند.

**محدودیت:** برای همه این مسیرها تست behavioral اختصاصی fail-first اضافه نشده است؛ بخشی از این مورد source-confirmed است، نه RED مستقل.

### 3.6 Quarantine و cache prune گزارش موفقیت کاذب

**فایل‌ها:** `lib/scout/db.ts`, `lib/scout/db.native.ts`, `lib/scout/storage-manager.ts`

**علت:** بعضی pruneها در catch مقدار `{removedCount:0, freedBytes:0}` می‌دادند و maintenance نیز می‌توانست delete/metadata failure را swallow کند.

**اصلاح:** خطای prune به caller منتقل می‌شود؛ تعداد حذف و بایت آزادشده فقط بعد از delete موفق شمرده می‌شود؛ maintenance خطا را در diagnostics ثبت می‌کند. در صورت وضعیت نامطمئن storage، prune مخرب شروع نمی‌شود.

### 3.7 SSRF / URL validation

**فایل‌ها:** `lib/scout/feed.ts`, `lib/scout/feed-worker.ts`, `lib/scout/photo-quality.ts`, `lib/scout/network.ts`, `lib/scout/image-recovery.ts`, `lib/scout/youtube-auth.ts`, native `ScoutFeedParserCore.kt`

**اصلاحات:** رد embedded credentials، private/reserved IPv4، شکل‌های numeric/octal/hex/shortened IPv4، IPv6 loopback/ULA/link-local/multicast/mapped/compatible و URLهای نامعتبر. Worker با parser اصلی هم‌راستا شد. Image proxy از validator عمومی استفاده می‌کند. Shared network request redirect را به‌صورت غیرقابل override به `error` تنظیم می‌کند. WebView auth پیام بدون source URL معتبر، با credential یا port غیرstandard را رد می‌کند. Native parser برای IPv6 expanded به byte parsing تغییر کرد و تست‌های تصویر مخرب اضافه شدند.

**محدودیت امنیتی مهم:** این اصلاحات یک دفاع client-side هستند؛ redirect/DNS-rebinding در تمام transportهای native تضمین نشده است. `fetch`های native، Expo FileSystem downloader و Image pipeline ممکن است transport جدا داشته باشند. بدون interceptor بومی OkHttp/transport و تست شبکه با redirect واقعی، نمی‌توان ادعا کرد SSRF به‌طور کامل بسته شده است.

### 3.8 CI کامل نبود

**فایل‌ها:** `.github/workflows/checks.yml`, release workflows.

- Kotlin unit test از قبل در `scripts/android-release.sh` و primary release workflow اجرا می‌شد، اما Checks عمومی آن را اجرا نمی‌کرد. یک job اجباری با JDK 17، Android SDK، prebuild، دستور Gradle دقیق و retention گزارش‌ها اضافه شد.
- Production web export و Workbox قبلاً در Checks اجباری نبود. job اجباری web export و PWA verification اضافه شد؛ release workflows نیز به export گیت شدند.
- دو ماژول Native با خروجی JSON autolinking بررسی می‌شوند.
- External feed health دیگر نتیجه degraded را در سبز کلی پنهان نمی‌کند: شکست ناشر non-blocking است، اما در job step و summary صریحاً Degraded نمایش داده می‌شود.

### 3.9 Audit documentation و version alignment

**فایل‌ها:** `README.md`, `docs/final-audit-1.0.6.md`, این گزارش.

README به version 1.0.7/versionCode 8 هم‌تراز شد. گزارش قبلی 1.0.6 همچنان تاریخی و منسوخ است. این گزارش وضعیت دقیق محدوده ممیزی را ثبت می‌کند؛ ادعاهای runtime یا line-by-line کامل را که انجام نشده‌اند، مطرح نمی‌کند.

### 3.10 YouTube WebView message validation

**فایل‌ها:** `lib/scout/youtube-auth.ts`, `tests/residual-1.0.4.test.ts`

پیام auth بدون source URL واقعی و معتبر HTTPS YouTube رد می‌شود؛ تست منفی اضافه شده است. Credentials و port غیرstandard نیز رد می‌شوند.

## 4) دستورهای CI و نتیجه

نتایج به SHAهای مشخص وابسته‌اند. لینک run و SHA را قبل از نتیجه نهایی مقایسه کنید.

| بررسی | نتیجه مستند |
|---|---|
| `npm ci` | در Checks چند run موفق |
| `npm test` | **118 tests / 118 pass / 0 fail** در run `48838793364` روی SHA `7b972cc…` |
| `npm run lint` | موفق در run 48837534481 و run 48837785395 |
| `npm run lint:css` | موفق در همان runs |
| `npm run expo-check` | موفق در همان runs |
| `npx expo export -p web` | موفق در run 48837534481 و run 48837785395 |
| `npx workbox generateSW workbox-config.js` | موفق در run 48837534481 و run 48837785395 |
| SPA shell / manifest / service worker checks | موفق در همان runs |
| `npx expo-modules-autolinking resolve --platform android --json` | هر دو `ScoutTranslationModule` و `ScoutFeedParserModule` در Checks موفق |
| `cd android && ./gradlew :scout-translation:testDebugUnitTest` | در حال اجرا در runهای جدید؛ نتیجه نهایی را فقط از step نتیجه‌دار Gradle اعلام کنید |
| `npm run format:check` | baseline non-conforming؛ در run نهایی formatter **58 فایل** را گزارش کرد؛ به‌صورت informational ثبت می‌شود و pass فرمت محسوب نمی‌شود |
| `scripts/android-release.sh` روی SHA اصلاحات | هنوز اجرا نشده |
| Android Release build/signature روی HEAD مرجع `0b75b4d...` | در run 48816156896 موفق |

### نتایج Release مرجع (نه SHA اصلاحات)

در run اصلی Primary Signed Release APK، build بومی روی HEAD مرجع موفق بود؛ Kotlin JUnit نیز اجرا شد و Gradle موفق گزارش شد. APK نهایی arm64-v8a تنها بود، package identity و versionCode 8 بررسی شدند و fingerprint امضا با مقدار مورد انتظار برابر بود. Artifact و SHA256 همان APK در workflow run موجود است. این نتیجه به SHA اصلاحات تعمیم داده نمی‌شود؛ build امضاشده روی SHA `7b972cc…` هنوز اجرا نشده است.

## 5) Feature verification matrix

| قابلیت | فایل‌های اصلی | persistence / dependency | automated verification | Native runtime | Browser runtime | محدودیت فعلی |
|---|---|---|---|---|---|---|
| Startup و navigation | `app/_layout.tsx`, `app/(tabs)/_layout.tsx`, `lib/navigation.ts` | Expo Router، providers | lint/type/export | NOT TESTED | NOT TESTED | cold start/deep links لازم است |
| Space News و YouTube News | `NewsDesk.tsx`, `news-store.ts`, `feed.ts`, `sources.ts` | feed snapshots، SQLite/AsyncStorage | parser/feed unit suite و feed health | NOT TESTED | export فقط | feed health وابسته به publisher است |
| RSS/Atom/RDF/JSON Feed | `feed.ts`, `feed-worker.ts`, `ScoutFeedParserCore.kt` | parser JS/Worker/Kotlin | JS tests؛ Kotlin JUnit gate در CI | NOT TESTED | export فقط | parity و live sources باید runtime شوند |
| Custom feeds و discovery | `sources.ts`, `network.ts`, `news-store.ts` | custom sources, feed cache | تست‌های parser/store و feed probe | NOT TESTED | NOT TESTED | redirect/DNS transport risk باقی است |
| Images و image viewer | `NewsStoryImage.tsx`, `image-recovery.ts`, `photo-quality.ts`, `StoryPhotoViewer.tsx` | image recovery/cache | تست‌های image selection و URL | NOT TESTED | NOT TESTED | native image transport redirect نیازمند hardening |
| YouTube API/key/search | `connection.ts`, `youtube.ts`, `youtube-search.tsx`, `key-revision.ts` | SecureStore، quota و search cache | تست‌های key races/quota/search در JS suite | NOT TESTED | NOT TESTED | key switching، quota live نیازمند device/browser |
| YouTube Auth | `YouTubeAuthModal*.tsx`, `youtube-auth.ts` | WebView session state | تست پیام/origin/source URL | NOT TESTED | NOT TESTED | Google sign-in و cookie runtime لازم |
| Video playback/player commands | `YouTubeEmbed*.tsx`, `VideoPlayerModal.tsx` | WebView/iframe bridge | تست‌های logic محدود و static lint | NOT TESTED | NOT TESTED | fullscreen، rotate، captions، quality runtime لازم |
| Article Reader | `ArticleReaderModal.tsx`, `article-reader-core.ts`, `article-reader.ts` | article cache، legacy cache، network | race tests deferred، cache hit/offline/cancel | NOT TESTED | NOT TESTED | publisher HTML و abort native runtime |
| Translation / ML Kit | `translation.ts`, `translation-mode.ts`, `ScoutTranslationModule.kt`, `ScoutModelRepairPolicy.kt` | translation cache، glossary، ML Kit model | JS tests؛ Kotlin JUnit gate | NOT TESTED | NOT TESTED | دانلود/repair مدل و ترجمه واقعی device لازم |
| Saved Stories/Videos | `news-store.ts`, `research-store.ts`, `web-saved-stories.ts` | AsyncStorage/SQLite | JS store/quarantine tests | NOT TESTED | export فقط | cross-tab storage race نیازمند browser test |
| Projects/Notes/Annotations/Glossary | `research-store.ts`, `NotesHub.tsx`, `AnnotationEditor.tsx`, `ProjectPickerModal.tsx` | research sections/meta | migration/static + JS suites | NOT TESTED | NOT TESTED | تمام تعاملات ترکیبی end-to-end نشده |
| Photo saving/history | `save-photo.ts`, `save-photo-core.ts`, `StoryPhotoViewer.tsx` | Media Library و meta history | core saver/history tests | NOT TESTED | N/A | مجوز و ذخیره واقعی device لازم |
| Offline packs / Storage maintenance | `storage-manager.ts`, `db.ts`, `db.native.ts` | article/translation cache، offline data | code/tests محدود | NOT TESTED | NOT TESTED | download واقعی و quota exhaustion کامل شبیه‌سازی نشده |
| Diagnostics / crash logs | `crash-log.ts`, `DiagnosticsCard.tsx`, DB | metadata/log store | static و suite محدود | NOT TESTED | NOT TESTED | persistence restart/runtime نیازمند device |
| Notifications | `notifications.ts`, `scheduler.ts` | permissions/background scheduler | static/lint | NOT TESTED | NOT TESTED | زمان‌بندی و permission runtime لازم |
| PWA install / service worker | `registerServiceWorker.ts`, `InstallPrompt.tsx`, `workbox-config.js`, `public/manifest.json` | Workbox cache | production export و SW generation پاس | N/A | مرورگر واقعی NOT TESTED | نصب، offline navigation، SW lifecycle نیازمند browser |

## 6) File-by-file audit matrix (140 فایل tracked)

مفهوم وضعیت‌ها:
- **بازبینی ایستا:** فایل یا بخش‌های مربوط به آن بررسی شده، ولی اجرای runtime کامل نشده است.
- **ایراد بازتولید/اصلاح:** defect در تست رفتاری fail شد، سپس implementation اصلاح شد.
- **فهرست‌برداری:** وجود/نقش فایل شناسایی شد؛ بازبینی خط‌به‌خط کامل نشده است.
- **Runtime لازم:** نتیجه‌ی واقعی به دستگاه یا مرورگر وابسته است.

| فایل | نقش / ناحیه وابستگی | وضعیت صریح |
|---|---|---|
| `.env.example` | نمونه متغیرهای محیطی | فقط فهرست‌برداری؛ بازبینی خط‌به‌خط انجام نشده |
| `.github/workflows/android-release-primary.yml` | جریان انتشار APK امضاشده؛ نصب SDK، تست‌ها، build و امضا | بازبینی ایستا؛ اصلاح CI انجام شد |
| `.github/workflows/android-release.yml` | جریان انتشار دستی جایگزین | بازبینی ایستا؛ اصلاح CI انجام شد |
| `.github/workflows/checks.yml` | گیت‌های عمومی CI، Feed Health، Kotlin و Web | بازبینی ایستا؛ اصلاح CI انجام شد |
| `.gitignore` | قواعد فایل‌های نادیده‌گرفته‌شده | فقط فهرست‌برداری |
| `.oxfmtrc.json` | پیکربندی formatter | فقط فهرست‌برداری؛ baseline فرمت ناسازگار است |
| `.oxlintrc.json` | پیکربندی linter | فقط فهرست‌برداری |
| `README.md` | مستندات نصب و هویت نسخه | بازبینی ایستا؛ نسخه 1.0.7 هم‌تراز شد |
| `app.config.ts` | پیکربندی Expo، package و versionCode | بازبینی ایستا؛ هویت نسخه بررسی شد |
| `app/(tabs)/_layout.tsx` | چیدمان و ناوبری تب‌ها | فقط فهرست‌برداری |
| `app/(tabs)/index.tsx` | صفحه اصلی / Space News | فقط فهرست‌برداری |
| `app/(tabs)/library.tsx` | کتابخانه، ذخیره‌ها، پژوهش و تنظیمات | بازبینی ایستا؛ نه E2E |
| `app/(tabs)/youtube-news.tsx` | صفحه اخبار یوتیوب | فقط فهرست‌برداری |
| `app/(tabs)/youtube-search.tsx` | جست‌وجو، فیلتر و pagination یوتیوب | بازبینی ایستا؛ تست runtime نشده |
| `app/+not-found.tsx` | مسیر ناموجود Router | فقط فهرست‌برداری |
| `app/_layout.tsx` | Root layout، startup و providerها | فقط فهرست‌برداری؛ device runtime لازم |
| `assets/images/cosmic-backdrop.png` | تصویر پس‌زمینه اصلی | فقط موجودی asset |
| `components/InstallPrompt.tsx` | نصب PWA | فقط فهرست‌برداری؛ مرورگر واقعی تست نشده |
| `components/MapView.tsx` | کامپوننت نقشه native/shared | فقط فهرست‌برداری |
| `components/MapView.types.ts` | انواع نقشه | فقط فهرست‌برداری |
| `components/MapView.web.tsx` | پیاده‌سازی نقشه وب | فقط فهرست‌برداری؛ مرورگر واقعی تست نشده |
| `components/scout/AnnotationEditor.tsx` | ویرایش annotation و quote | فقط فهرست‌برداری |
| `components/scout/ArticleReaderModal.tsx` | رابط Article Reader و ترجمه | بازبینی ایستا؛ runtime لازم |
| `components/scout/CosmicBackdrop.tsx` | پس‌زمینه UI فضایی | فقط فهرست‌برداری |
| `components/scout/DeskUI.tsx` | اجزای مشترک میز اخبار و لینک‌ها | فقط فهرست‌برداری |
| `components/scout/LiquidGlassTabBar.tsx` | نوار تب‌ها | فقط فهرست‌برداری |
| `components/scout/NewsCard.tsx` | کارت خبر | بازبینی محدود؛ device/browser لازم |
| `components/scout/NewsDesk.tsx` | میز اخبار و refresh | فقط فهرست‌برداری |
| `components/scout/NewsStoryImage.tsx` | تصویر خبر، fallback و جلوگیری از callback کهنه | بازبینی ایستا |
| `components/scout/ProjectPickerModal.tsx` | انتخاب پروژه و عضویت محتوا | فقط فهرست‌برداری |
| `components/scout/StoryPhotoViewer.tsx` | نمایشگر عکس و ذخیره | بازبینی ایستا؛ Android media runtime لازم |
| `components/scout/VideoCard.tsx` | کارت ویدیو | بازبینی محدود |
| `components/scout/VideoPlayerModal.tsx` | رابط player، queue، rotation و fullscreen | بازبینی ایستا؛ runtime native لازم |
| `components/scout/YouTubeAuthModal.tsx` | ورود/خروج YouTube در WebView | بازبینی ایستا؛ device لازم |
| `components/scout/YouTubeAuthModal.web.tsx` | fallback ورود YouTube در وب | فقط فهرست‌برداری؛ browser لازم |
| `components/scout/YouTubeEmbed.tsx` | player native و command bridge | بازبینی ایستا؛ device لازم |
| `components/scout/YouTubeEmbed.web.tsx` | player iframe وب | بازبینی ایستا؛ browser لازم |
| `components/scout/library/AccordionCard.tsx` | کارت بازشونده کتابخانه | فقط فهرست‌برداری |
| `components/scout/library/DiagnosticsCard.tsx` | diagnostics و crash logs | بازبینی محدود |
| `components/scout/library/NotesHub.tsx` | یادداشت‌ها و نقل‌قول‌ها | بازبینی محدود |
| `components/scout/youtube/SearchFiltersPanel.tsx` | پنل فیلتر جست‌وجوی یوتیوب | فقط فهرست‌برداری |
| `components/ui/Screen.tsx` | قاب صفحه مشترک | فقط فهرست‌برداری |
| `components/ui/Sheet.tsx` | sheet مشترک | فقط فهرست‌برداری |
| `components/ui/primitives/AnimatedView.tsx` | primitive انیمیشن | فقط فهرست‌برداری |
| `components/ui/primitives/GesturePressable.tsx` | primitive ژست و کلیک | فقط فهرست‌برداری |
| `components/ui/primitives/LinearGradient.tsx` | primitive گرادیان | فقط فهرست‌برداری |
| `components/ui/primitives/SafeAreaView.tsx` | primitive safe area | فقط فهرست‌برداری |
| `components/ui/primitives/Svg.tsx` | primitive SVG | فقط فهرست‌برداری |
| `components/ui/sheetPlatform.ios.ts` | پیاده‌سازی sheet iOS | فقط فهرست‌برداری |
| `components/ui/sheetPlatform.ts` | پیاده‌سازی پیش‌فرض sheet | فقط فهرست‌برداری |
| `docs/engineering-audit.md` | یادداشت‌های مهندسی/ممیزی قبلی | بازبینی متادیتا؛ صحت کل ادعاها تأیید نشده |
| `docs/final-audit-1.0.5.md` | گزارش ممیزی قدیمی 1.0.5 | محتوای کامل بازبینی نشده؛ منبع نسخه جاری نیست |
| `docs/final-audit-1.0.6.md` | گزارش ممیزی قدیمی 1.0.6 | تاریخچه‌ای/منسوخ نسبت به 1.0.7 |
| `docs/final-audit-1.0.7.md` | گزارش همین ممیزی | سند جدید؛ فقط مستندات، روی SHA کد بررسی‌شده تأثیر ندارد |
| `docs/residual-audit-1.0.4.md` | ممیزی باقیمانده قدیمی | محتوای کامل بازبینی نشده |
| `eslint-rules/expo-env-vars.js` | قانون lint متغیر Expo | فقط فهرست‌برداری |
| `eslint-rules/no-to-sorted.js` | قانون lint برای toSorted | فقط فهرست‌برداری |
| `eslint-rules/no-unstable-zustand-selector.js` | قانون lint selector Zustand | فقط فهرست‌برداری |
| `eslint-rules/require-asset-exists.js` | قانون وجود asset | فقط فهرست‌برداری |
| `eslint-rules/require-explicit-image-size.js` | قانون اندازه تصویر | فقط فهرست‌برداری |
| `eslint-rules/require-horizontal-safe-area.js` | قانون safe area افقی | فقط فهرست‌برداری |
| `global.css` | CSS سراسری | lint اجرا شد؛ visual browser test نشده |
| `global.d.ts` | تعریف نوع‌های global | فقط فهرست‌برداری |
| `hooks/useAsyncStorage.tsx` | hook AsyncStorage و revision guard | فقط فهرست‌برداری |
| `lib/expoGoAssets.ts` | دارایی‌های سازگاری Expo Go | فقط فهرست‌برداری |
| `lib/navigation.ts` | لینک و ناوبری | فقط فهرست‌برداری |
| `lib/notifications.ts` | ثبت و زمان‌بندی اعلان‌ها | فقط فهرست‌برداری؛ runtime notification تست نشده |
| `lib/posthog.ts` | تحلیل رویداد/telemetry | فقط فهرست‌برداری |
| `lib/registerColorTokens.ts` | ثبت رنگ‌ها | فقط فهرست‌برداری |
| `lib/registerServiceWorker.ts` | ثبت service worker | بازبینی ایستا؛ export در CI پاس، browser runtime تست نشده |
| `lib/reportPreviewError.ts` | گزارش خطای preview | فقط فهرست‌برداری |
| `lib/scout/archive.ts` | داده نمونه archive | بازبینی ایستا |
| `lib/scout/article-reader-core.ts` | هسته Article Reader و cache/network generation | ایراد race بازتولید، اصلاح و تست رگرسیون |
| `lib/scout/article-reader.ts` | adapter و fetch Article Reader | بازبینی ایستا |
| `lib/scout/connection.ts` | مدیریت API key و وضعیت اتصال | بازبینی ایستا |
| `lib/scout/crash-log.ts` | ذخیره crash log | فقط فهرست‌برداری |
| `lib/scout/db-types.ts` | نوع‌های persistence | بازبینی ایستا |
| `lib/scout/db.native.ts` | لایه SQLite native، migration و quarantine | بازبینی ایستا؛ اصلاح خطای read و quarantine |
| `lib/scout/db.ts` | لایه AsyncStorage/Web، cache و quarantine | بازبینی ایستا؛ اصلاح fail-closed read/prune/quarantine |
| `lib/scout/feed-cache.ts` | cache feed | فقط فهرست‌برداری |
| `lib/scout/feed-worker.native.ts` | adapter parser بومی | فقط فهرست‌برداری |
| `lib/scout/feed-worker.ts` | Web Worker parser | بازبینی ایستا؛ validator URL هم‌راستا شد |
| `lib/scout/feed.ts` | مدل Story، parser و URL validation | بازبینی ایستا؛ تست host/IP اضافه شد |
| `lib/scout/format-count.ts` | فرمت اعداد | فقط فهرست‌برداری |
| `lib/scout/image-recovery.ts` | استخراج OG/Twitter و image recovery | بازبینی ایستا؛ redirect reject اضافه شد |
| `lib/scout/key-revision.ts` | نسخه‌بندی API key request | فقط فهرست‌برداری |
| `lib/scout/migration-helpers.ts` | کمک‌تابع migration | فقط فهرست‌برداری |
| `lib/scout/network.ts` | لایه request، timeout، feed fetch | بازبینی ایستا؛ redirect reject اضافه شد |
| `lib/scout/news-store.ts` | Zustand خبرها، ذخیره و feed persistence | بازبینی ایستا؛ quarantine قبل از rewrite |
| `lib/scout/online-translate.ts` | ترجمه آنلاین | فقط فهرست‌برداری |
| `lib/scout/perf-metrics.ts` | شاخص‌های performance و storage | فقط فهرست‌برداری |
| `lib/scout/photo-quality.ts` | رتبه‌بندی تصویر و proxy fallback | بازبینی ایستا؛ private URL proxy guard اضافه شد |
| `lib/scout/photo-viewer-state.ts` | reducer وضعیت viewer عکس | بازبینی ایستا |
| `lib/scout/recovery-html.ts` | خواندن محدود HTML | فقط فهرست‌برداری |
| `lib/scout/research-store.ts` | پروژه، یادداشت، annotation، glossary و persistence | بازبینی ایستا؛ append-only quarantine |
| `lib/scout/research-utils.ts` | ابزارهای استخراج متن و glossary | فقط فهرست‌برداری |
| `lib/scout/save-photo-core.ts` | هسته تاریخچه ذخیره عکس | بازبینی ایستا |
| `lib/scout/save-photo.ts` | ذخیره عکس در Media Library | بازبینی ایستا؛ runtime Android لازم |
| `lib/scout/scheduler.ts` | صف‌بندی و concurrency task | بازبینی محدود؛ unit coverage موجود در تست‌ها |
| `lib/scout/shared-request-pool.ts` | اشتراک request و ref-count cancellation | بازبینی ایستا |
| `lib/scout/sources.ts` | منابع و feed config | فقط فهرست‌برداری |
| `lib/scout/storage-manager.ts` | prune و offline packs و storage report | بازبینی ایستا؛ خطای prune/maintenance اصلاح شد |
| `lib/scout/theme.ts` | توکن‌های تم | فقط فهرست‌برداری |
| `lib/scout/translation-mode.ts` | کنترل حالت ترجمه | فقط فهرست‌برداری |
| `lib/scout/translation-text.ts` | تبدیل متن ترجمه | فقط فهرست‌برداری |
| `lib/scout/translation.ts` | ترجمه، cache و migration | بازبینی ایستا؛ خطای read دیگر cache miss نیست |
| `lib/scout/urls.native.ts` | انتخاب پیاده‌سازی URL native | فقط فهرست‌برداری |
| `lib/scout/urls.ts` | انتخاب پیاده‌سازی URL وب | فقط فهرست‌برداری |
| `lib/scout/web-saved-stories.ts` | ذخیره Story در وب و quarantine | ایراد overwrite quarantine بازتولید، اصلاح و تست رگرسیون |
| `lib/scout/youtube-auth.ts` | اعتبارسنجی پیام و origin احراز هویت | بازبینی ایستا؛ source URL/credentials/port سخت‌سازی شد |
| `lib/scout/youtube-links.ts` | ساخت لینک YouTube | فقط فهرست‌برداری |
| `lib/scout/youtube.ts` | YouTube API، quota، cache و pagination | بازبینی محدود |
| `lib/utils.ts` | ابزارهای عمومی | فقط فهرست‌برداری |
| `metro.config.cjs` | پیکربندی Metro و platform resolve | فقط فهرست‌برداری |
| `modules/scout-translation/android/build.gradle` | ماژول Android و JUnit dependencies | بازبینی ایستا |
| `modules/scout-translation/android/src/main/AndroidManifest.xml` | Manifest ماژول native | فقط فهرست‌برداری |
| `modules/scout-translation/android/src/main/java/me/bilt/scout/translation/ScoutFeedParserCore.kt` | native RSS/Atom/RDF/JSON parser و URL guard | بازبینی ایستا؛ تست expanded IPv6 افزوده، JUnit نهایی لازم |
| `modules/scout-translation/android/src/main/java/me/bilt/scout/translation/ScoutFeedParserModule.kt` | Expo module/parser threading | بازبینی محدود |
| `modules/scout-translation/android/src/main/java/me/bilt/scout/translation/ScoutModelRepairPolicy.kt` | سیاست repair مدل ML Kit | بازبینی محدود؛ JUnit موجود |
| `modules/scout-translation/android/src/main/java/me/bilt/scout/translation/ScoutTranslationModule.kt` | پل ML Kit native | بازبینی ایستا؛ device runtime لازم |
| `modules/scout-translation/android/src/test/java/me/bilt/scout/translation/ScoutFeedParserCoreTest.kt` | تست‌های parser native | تغییر و تست اضافه شده؛ نتیجه JUnit در انتظار |
| `modules/scout-translation/android/src/test/java/me/bilt/scout/translation/ScoutModelRepairPolicyTest.kt` | تست سیاست repair مدل | در workflow تست Kotlin اجرا می‌شود |
| `modules/scout-translation/expo-module.config.json` | ثبت ماژول‌های Expo | بازبینی ایستا؛ autolinking CI پاس |
| `package-lock.json` | قفل dependency graph | npm ci پاس؛ همه dependencyها audit نشده |
| `package.json` | scripts، dependencies و test set | بازبینی ایستا؛ npm test پنج suite را اجرا کرد |
| `patches/heroui-native+1.1.1.patch` | patch dependency HeroUI | فقط فهرست‌برداری |
| `public/icons/scout.svg` | منبع آیکون برند | فقط فهرست‌برداری |
| `public/index.html` | SPA web shell | export production پاس |
| `public/manifest.json` | PWA manifest | export/manifest check پاس |
| `scripts/android-release.sh` | ساخت، align، sign و verify APK | بازبینی ایستا؛ نسخه فعلی روی HEAD مرجع قبلی موفق |
| `scripts/check-feeds.mjs` | probe feedهای بیرونی | بازبینی ایستا؛ feed-health job اطلاع‌رسانی موفق |
| `scripts/lint-css.mjs` | CSS linter | اجرا و پاس |
| `scripts/scout-icons.mjs` | تولید PNG آیکون از SVG | npm ci postinstall پاس |
| `tests/audit-1.0.6.test.ts` | رگرسیون‌های audit 1.0.6 | در npm test اجرا شد؛ 118 total suite count includes all |
| `tests/audit-1.0.7.test.ts` | رگرسیون‌های audit 1.0.7 | در npm test اجرا شد |
| `tests/audit-1.0.8.test.ts` | رگرسیون‌های audit 1.0.8 و تست‌های جدید race/security | در npm test اجرا شد |
| `tests/residual-1.0.4.test.ts` | تست‌های حفظ داده و auth و DB | در npm test اجرا شد؛ assertion quarantine به مسیر جدید تغییر کرد |
| `tests/scout.test.ts` | تست‌های اصلی برنامه | در npm test اجرا شد |
| `tsconfig.json` | پیکربندی TypeScript | lint/type-aware check پاس |
| `uniwind-types.d.ts` | انواع Uniwind | فقط فهرست‌برداری |
| `workbox-config.js` | پیکربندی service worker | Workbox build و verify در CI پاس |

## 7) ریسک‌های باز و کارهای لازم پیش از انتشار

1. **Kotlin JUnit روی آخرین SHA:** اجرای Gradle باید در GitHub Actions به نتیجه نهایی برسد و گزارش XML حفظ‌شده بررسی شود. تا پایان این gate، تست Kotlin پاس اعلام نمی‌شود.
2. **Signed Release روی SHA اصلاحات:** Release موفق موجود مربوط به HEAD مرجع است، نه شاخه اصلاحات. باید بعد از حل موارد باز، release workflow روی همان SHA نهایی اجرا و certificate/package/version/ABI مجدداً verify شود.
3. **Transport-level SSRF و DNS rebinding:** redirect reject در JS یک لایه دفاعی است؛ تضمین همه transportهای native/Image/FileSystem، redirect chains و DNS rebinding نیازمند interceptor بومی و تست شبکه است.
4. **Native device testing:** cold start/restart، SQLite، ML Kit model، media permissions، WebView auth/player، fullscreen/rotation/Back، notification، offline pack و background/foreground انجام نشده‌اند.
5. **Browser runtime testing:** route navigation، storage quota/failure، PWA install، service worker offline navigation، iframe YouTube، ترجمه و Article Reader در browser واقعی انجام نشده است.
6. **Formatter baseline:** `format:check` در baseline روی 57 فایل اختلاف قالب‌بندی گزارش می‌کند؛ این gate informational است، نه green format verification.
7. **Cross-context quarantine concurrency:** تست concurrency برای چند operation در همان JS runtime وجود دارد؛ رقابت multi-tab / multi-runtime روی AsyncStorage وب هنوز با browser E2E اثبات نشده است.
8. **Feature combination tests:** ماتریس تعاملات ترکیبی کاربر در درخواست، به‌صورت کامل E2E اجرا نشده است؛ به‌ویژه حذف saved story همزمان با offline pack، جابه‌جایی player command، background/foreground و cache clear همزمان با translation.
9. **پوشش کامل 140 فایل:** این pass برای تمام فایل‌ها وضعیت صریح ثبت کرده، اما فقط فایل‌های مرکزی تغییرکرده و subsetهای مربوط به concurrency/security/persistence بازبینی عمیق شده‌اند. فایل‌هایی که «فقط فهرست‌برداری» دارند، هنوز ممیزی خط‌به‌خط کامل نیاز دارند.

## 8) Release decision

- نسخه روی **1.0.7 / versionCode 8** باقی مانده است.
- package ID و signing identity تغییر نکرده‌اند.
- هیچ داده کاربری پاک یا reset نشده است.
- Manual Backup & Restore دوباره اضافه نشده است.
- Debug APK تولید نشده است.
- تغییرات روی شاخه ممیزی نگه داشته شده‌اند؛ **به main merge یا commit نشده‌اند**.
- این شاخه را در وضعیت فعلی release-ready تلقی نمی‌کنم؛ علت‌ها در بخش 7 ثبت شده‌اند.
- ادعای bug-free بودن وجود ندارد.

## 9) GitHub Actions و منابع قابل بررسی

- [Checks نهایی روی SHA 7b972cc…؛ شامل JS 118/118، Kotlin 20/20 و Web/PWA](https://github.com/mohsen-mozafari/mohsenscout-54cc43/actions/runs/48838793364)

- [Checks روی HEAD مبنا](https://github.com/mohsen-mozafari/mohsenscout-54cc43/actions/runs/48816156864)
- [Primary Signed Release روی HEAD مبنا](https://github.com/mohsen-mozafari/mohsenscout-54cc43/actions/runs/48816156896)
- [Checks شاخه ممیزی روی SHA f3b395a](https://github.com/mohsen-mozafari/mohsenscout-54cc43/actions/runs/48837785395)
- [شاخه اصلاحات ممیزی](https://github.com/mohsen-mozafari/mohsenscout-54cc43/tree/audit/1.0.7-integrity-tdd)

