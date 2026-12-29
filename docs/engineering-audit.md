> **Historical Record:** This document describes Release 1.0.3 (an earlier codebase state) and is retained only for historical reference. Manual Backup & Transfer was permanently removed in Release 1.0.5; see `docs/final-audit-1.0.5.md` for the current architecture.

# MOHSEN SCOUT — Full Engineering Audit & Release 1.0.3 Architecture Report

- **Repository**: `mohsen-mozafari/mohsenscout-54cc43`
- **Branch**: `main`
- **Audited Base SHA**: `ab5cb99a398db8973a2cfd688839b2eeabe752d7`
- **Android Package ID**: `me.bilt.mohsenscout.standalone` (preserved)
- **Target Release**: `versionName: 1.0.3`, `versionCode: 4` (upgraded from `1.0.2` / `3`)

---

## 1. Repository Inventory & Classification

### Runtime Source (Screens, Layouts & Components)

- `app/_layout.tsx` — Root layout, font loading, splash control, notification categories, session bootstrap.
- `app/+not-found.tsx` — Fallback route.
- `app/(tabs)/_layout.tsx` — Bottom tab shell, tab gestures, shared backdrop.
- `app/(tabs)/index.tsx` — Space News tab entry.
- `app/(tabs)/youtube-news.tsx` — YouTube News tab entry.
- `app/(tabs)/youtube-search.tsx` — YouTube Data API v3 Search screen.
- `app/(tabs)/library.tsx` — Saved library, projects, notes, backup/restore, settings, diagnostics.
- `components/InstallPrompt.tsx`, `components/MapView.tsx`, `components/MapView.types.ts`, `components/MapView.web.tsx`
- `components/ui/Screen.tsx`, `components/ui/Sheet.tsx`, `components/ui/sheetPlatform.ts`, `components/ui/sheetPlatform.ios.ts`
- `components/ui/primitives/{AnimatedView,GesturePressable,LinearGradient,SafeAreaView,Svg}.tsx`
- `components/scout/{AnnotationEditor,ArticleReaderModal,CosmicBackdrop,DeskUI,LiquidGlassTabBar,NewsCard,NewsDesk,NewsStoryImage,ProjectPickerModal,StoryPhotoViewer,VideoCard,VideoPlayerModal,YouTubeAuthModal,YouTubeAuthModal.web,YouTubeEmbed,YouTubeEmbed.web}.tsx`
- `components/scout/library/{AccordionCard,DiagnosticsCard,NotesHub}.tsx`
- `components/scout/youtube/SearchFiltersPanel.tsx`

### Runtime Source (Business Logic, Stores, Database & Platform)

- `lib/scout/db-types.ts`, `lib/scout/db.ts`, `lib/scout/db.native.ts` — SQLite (native) and AsyncStorage (web) persistence layer.
- `lib/scout/research-store.ts` — Research sections store (9 persisted sections), backup/restore, settings.
- `lib/scout/news-store.ts` — Space & YouTube News desk store, `useSaved` saved stories store, staged bootstrap.
- `lib/scout/sources.ts` — Canonical 24 Space sources + 21 YouTube News sources (including reference-only resources).
- `lib/scout/network.ts` — Feed HTTP fetching, typed outcomes, fallback chains, response bounds.
- `lib/scout/feed.ts`, `lib/scout/feed-worker.ts`, `lib/scout/feed-worker.native.ts`, `lib/scout/feed-cache.ts` — RSS/Atom/RDF/JSON Feed parsing, canonical URL deduplication, newest-first ordering.
- `lib/scout/youtube.ts`, `lib/scout/youtube-links.ts`, `lib/scout/connection.ts` — YouTube Data API v3 search, enrichment, quota buckets, SecureStore key management.
- `lib/scout/research-utils.ts` — Pacific Time quota key, clustering, watchlist matching, Daily Briefing, view velocity.
- `lib/scout/article-reader.ts` — Bounded HTML reader, content-type validation, race-safe forced refresh.
- `lib/scout/image-recovery.ts`, `lib/scout/photo-quality.ts`, `lib/scout/save-photo.ts` — Staged image recovery, placeholder detection, media saving.
- `lib/scout/storage-manager.ts` — Cache pruning & maintenance with strict user-data protection.
- `lib/scout/translation.ts`, `lib/scout/online-translate.ts`, `lib/scout/translation-text.ts` — Offline ML Kit + UTF-8 MyMemory online translation, glossary protection.
- `lib/scout/scheduler.ts`, `lib/scout/perf-metrics.ts`, `lib/scout/crash-log.ts` — Priority task pools, startup/frame instrumentation, diagnostic logging.
- `lib/scout/archive.ts`, `lib/scout/format-count.ts`, `lib/scout/theme.ts`, `lib/scout/urls.ts`, `lib/scout/urls.native.ts`
- `lib/{expoGoAssets,navigation,notifications,posthog,registerColorTokens,registerServiceWorker,reportPreviewError,utils}.ts`
- `hooks/useAsyncStorage.tsx`

### Native Source (Android / Kotlin)

- `modules/scout-translation/expo-module.config.json` — Expo Android module autolinking manifest.
- `modules/scout-translation/android/build.gradle` — Android Gradle module configuration (ML Kit Translate, Play Services, JUnit).
- `modules/scout-translation/android/src/main/AndroidManifest.xml`
- `modules/scout-translation/android/src/main/java/me/bilt/scout/translation/ScoutFeedParserCore.kt` — Native XML/JSON feed parser.
- `modules/scout-translation/android/src/main/java/me/bilt/scout/translation/ScoutFeedParserModule.kt` — Expo module bridge & executor cancellation.
- `modules/scout-translation/android/src/main/java/me/bilt/scout/translation/ScoutTranslationModule.kt` — Native ML Kit Persian translation & Android immersive mode.

### Tests

- `tests/scout.test.ts` — Node `node:test` regression suite.
- `modules/scout-translation/android/src/test/java/me/bilt/scout/translation/ScoutFeedParserCoreTest.kt` — Kotlin JUnit parser tests.

### Scripts, CI & Automation

- `.github/workflows/checks.yml` — Lint, CSS lint, Expo check, tests, autolinking check, feed-health check.
- `.github/workflows/android-release-primary.yml` — Primary signed ARM64 Release APK workflow.
- `.github/workflows/android-release.yml` — Manual fallback signed ARM64 Release APK workflow.
- `scripts/android-release.sh` — Local/CI signed release APK build script.
- `scripts/check-feeds.mjs` — Live feed health validator.
- `scripts/lint-css.mjs`, `scripts/scout-icons.mjs`

### Configuration, Styles, Assets & Lockfiles

- `app.config.ts`, `package.json`, `package-lock.json`, `tsconfig.json`, `metro.config.cjs`, `workbox-config.js`, `.oxlintrc.json`, `.oxfmtrc.json`, `.env.example`, `.gitignore`, `global.css`, `global.d.ts`, `uniwind-types.d.ts`
- `eslint-rules/*.js`, `patches/heroui-native+1.1.1.patch`
- `assets/images/cosmic-backdrop.png`, `public/icons/*`, `public/index.html`, `public/manifest.json`
- `README.md`, `docs/engineering-audit.md`

---

## 2. Confirmed Root Causes & Implemented Fixes

### P0 — Data Integrity & Persistence

1. **ResearchStore (`lib/scout/research-store.ts`, `lib/scout/db.ts`, `lib/scout/db.native.ts`)**:
   - _Root causes_: `flushDirtySections()` cleared `dirtySections` before durable write confirmation and swallowed rejections; `readAllResearchSections()` returned `{}` on DB read error (indistinguishable from empty DB); `load()` marked `ready: true` on failure; pre-hydration mutations were only partially merged; one malformed section caused `persistedSchema.safeParse` to wipe all valid sections; legacy AsyncStorage blob could be removed even if migration write failed.
   - _Fixes_: Structured DB read/write results distinguishing empty vs error; dirty sections are only cleared for sections whose write succeeded (and only if not re-dirtied during the write); bounded retry with exponential backoff; per-section independent validation/recovery preserving valid sections; quarantine copy of corrupt legacy data before cleanup; legacy key removed strictly after verified write; full pre-hydration merge across all 9 sections (`sources`, `watchlist`, `search`, `saved_videos`, `annotations`, `projects`, `glossary`, `timestamp_notes`, `settings`); persistent `storageError` surfaced to UI and diagnostics.
2. **Atomic Backup & Restore (`lib/scout/research-store.ts`, `lib/scout/db.native.ts`, `lib/scout/db.ts`, `app/(tabs)/library.tsx`)**:
   - _Root causes_: Backup schema was v1-only, omitted settings (`themeMode`, `dailyReminderEnabled`, `dailyReminderHour`, `watchlistAlertsEnabled`), did not merge `lastSearch`, mutated Zustand before confirming persistence, wrote Research and Saved Stories in separate non-transactional steps, and displayed "Invalid backup JSON" for storage failures.
   - _Fixes_: Versioned backup format (`version: 2`, backward-compatible with `version: 1`) validating full payload before mutating state; excludes API keys/secrets and transient caches explicitly; deduplicates incoming records within the import payload as well as against existing state; atomic single-transaction database restore (`restoreLibrarySnapshot`) for both Research sections and Saved Stories before updating in-memory state; accurate error classification distinguishing JSON/schema errors from DB persistence errors.
3. **Saved Stories Race Conditions (`lib/scout/news-store.ts`)**:
   - _Root causes_: `toggle()`, `merge()`, and `replace()` ran before `load()` finished, allowing load to clobber newer mutations; concurrent `toggle()` calls snapshotted stale lists; rollback overwrote newer successful mutations; `merge()`/`replace()` had no rollback on DB failure; `readSavedStories` returned `[]` on error.
   - _Fixes_: Serialized mutation queue awaiting initial hydration; per-mutation delta/re-read reconciliation so failed writes roll back only the failed mutation; `readSavedStoriesDetailed()` distinguishing empty vs read failure; explicit `error` state and retryable `load()`.

### P0 — Staged Startup & Performance Instrumentation

- _Root causes_: `bootstrapSession()` hydrated Space and YouTube sequentially and depended on Research hydration before refresh; `app/_layout.tsx` had a 600ms unconditional splash fallback racing font load; `perf-metrics.ts` relied only on a 500ms timer-drift loop.
- _Fixes_: Staged startup: Stage 1 mounts shell & Space tab immediately and hides splash exactly once when fonts/shell are ready; Stage 2 hydrates only Space cache immediately; Stage 3 refreshes Space in background after interactive frame and defers YouTube desk hydration/refresh to idle or first tab visit; Stage 4 lazy-loads Research sections when needed. Added phase timing instrumentation (root mount, font ready, first frame, DB open, Space cache read, JSON parse, Research hydration, initial Space refresh, storage queue wait, frame drop/long-task tracking) with honest labeling in Diagnostics.

### P1 — Feed Reliability, Ordering & JS/Kotlin Parser Parity

- _Root causes_: `fetchAndParseFeed` treated 0 usable stories as success, skipping fallbacks and overwriting good cache; canonical URL dedupe didn't strip fragments/all tracking params or sort query params; Kotlin `ScoutFeedParserCore.kt` picked XML dates by document order instead of semantic priority (`pubDate` > `published` > `updated`) and let `JSONObject.NULL` short-circuit Elvis chains; `ScoutFeedParserModule.kt` could leave cancelled queued futures unsettled; `scripts/check-feeds.mjs` checked only 8 hardcoded feeds.
- _Fixes_: Typed feed fetch outcomes (`ok`, `empty_feed`, `filtered_empty`, `invalid_response`, `http_error`, `timeout`, `parse_error`, `cancelled`); fallback chains continue on empty/filtered-empty when source has fallbacks; last-known-good cache & timestamp preserved on failure with explicit source health status (`healthy`, `stale`, `degraded`, `reference_only`); unified semantic XML/JSON date priority and `JSONObject.NULL` handling across JS & Kotlin; queued native cancellation settles promise with `CANCELLED`; `check-feeds.mjs` dynamically checks all configured active sources from `lib/scout/sources.ts` while recognizing reference-only sources.

### P1 — YouTube Search, Quota & Research Date Correctness

- _Root causes_: `videos.list` failure discarded `search.list` hits; fixed `quotaCost: 101` overcounted and re-counted cache hits; `todayKey()` used UTC instead of `America/Los_Angeles` (Pacific Time with DST); search/filter/pagination/API-key changes raced without generation tokens and left loading spinners stuck; `buildDailyBriefing` counted undated & future-dated stories as "Last 24h"; `computeViewVelocity` treated future videos as 1 hour old; clustering stripped non-ASCII (Persian) tokens.
- _Fixes_: Preserve search hits on enrichment failure (`partiallyEnriched: true`, `enrichmentWarning`); separate quota buckets (`searchQueries`, `videoDetails`, `directLookups`, `keyTests`, `paginationRequests`) with exact `America/Los_Angeles` midnight reset and zero cost on cache hits; generation-guarded race-safe search/pagination with disabled Load More during active requests and full paginated session persistence; explicit "Short-duration (<4m)" terminology; Pacific Time & deterministic date checks in `research-utils.ts` excluding undated/future stories from 24h counts, Unicode-aware clustering tokenizer, and bounded view velocity.

### P1 — Article Reader, Images, Storage Maintenance & Translation

- _Root causes_: `article-reader.ts` and `image-recovery.ts` called `res.text()` without size bounds or content-type validation; forced and regular article refreshes raced in `inFlightArticles`; `ArticleReaderModal` translation state was not story-scoped; `StoryPhotoViewer` accepted 120×90 YouTube placeholders on the last candidate and didn't persist saved-photo URIs; `storage-manager.ts` aggressive sweep could delete protected legacy cache entries and didn't protect annotation/timestamp-note items; `ScoutTranslationModule.kt` deleted the working Persian model before replacement download succeeded; `online-translate.ts` split MyMemory chunks by UTF-16 length instead of UTF-8 bytes; glossary placeholder loss was silent.
- _Fixes_: `Content-Length` + streaming byte cap + `Content-Type` validation in Article Reader and Image Recovery; generation-tracked forced refresh in `article-reader.ts`; story-scoped translation state in `ArticleReaderModal`; 120×90 placeholder rejection on all candidates + persistent saved-photo URIs in `save-photo.ts`; `storage-manager.ts` protects saved stories/videos, project items, annotations, timestamp notes, and skips destructive cleanup on load failure or active import; `ScoutTranslationModule.kt` verifies network/Play Services and downloads/verifies before any destructive reset; UTF-8 byte-aware surrogate-safe splitting in `online-translate.ts`; glossary restoration verification.

### P1 — Player, Notifications, Gestures, Scheduler & Diagnostics

- _Root causes_: `YouTubeEmbed` lacked generation tagging for bridge messages; `VideoPlayerModal` had untracked restore timers, async fullscreen orientation/cutout race, and missing external fallback on sign-in restriction; `declareCategories` had unhandled rejection; `library.tsx` persisted reminder enabled before `setLocal` succeeded and didn't reconcile on startup; `app/(tabs)/_layout.tsx` global horizontal pan competed with child horizontal rails; `scheduler.ts` storage pool could block critical user writes behind a low-priority UI-idle wait; `DiagnosticsCard` had unhandled promise rejections.
- _Fixes_: Player generation tagging, tracked & cleaned timers, generation-guarded fullscreen/orientation/cutout restoration, direct "Watch on YouTube" fallback in sign-in notice, consistent back/close handling; caught `declareCategories` errors, transactional reminder toggle + startup reconciliation, clean handling of `watchlistAlertsEnabled`; constrained tab swipe gesture (`activeOffsetX` / `failOffsetY` / edge threshold) so child horizontal scrolls work smoothly; storage pool skips UI-idle stall when critical/high tasks are queued; caught DiagnosticsCard log calls and expanded diagnostics report.

---

## 3. Release 1.0.3 Verification & Environment Boundaries

- All version references aligned to `1.0.3` and Android `versionCode: 4` while preserving `me.bilt.mohsenscout.standalone` and the existing signing certificate configuration.
- Workspace checks executed directly: `lint` (`oxlint --type-aware --type-check`, `lint:css`) and `expo-doctor`.
- Checks requiring local/CI shell & Android toolchain (documented with exact commands in the final report): `npm test`, `./gradlew :scout-translation:testDebugUnitTest`, `bash scripts/android-release.sh`, real-device Galaxy S23 Ultra / slower Android Macrobenchmark & Perfetto traces, and `git push` to trigger GitHub Actions.
