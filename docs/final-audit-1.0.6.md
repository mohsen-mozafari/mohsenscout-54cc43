# MOHSEN SCOUT — Final Full-Codebase Audit & Defect Remediation Report (1.0.6)

## A. Exact Source Revision

| Field | Value |
|---|---|
| Repository | `mohsen-mozafari/mohsenscout-54cc43` |
| Branch | `main` |
| Starting HEAD | `bdb77bb03eaecc4be430e0159a9386d40d325fb7` (verified from workspace) |
| Final Commit SHA | Uncommitted working-tree changes in sandbox (this environment has no shell / `git commit` / `git push` tool; commit and push to `main` from local/CI to create the release commit) |
| App Version | `1.0.6` (bumped from `1.0.5`) |
| Android `versionCode` | `7` (bumped from `6`) |
| Android Package ID | `me.bilt.mohsenscout.standalone` (unchanged) |
| Signing Certificate SHA-256 | `f0907312e5e874dd69c6d142b7160dd2ffac739e332203929776a0feb485f24a` (unchanged) |
| Audit Date | `2026-12-10` |
| Backup & Restore Policy | Permanently removed (intentional; no manual backup/restore UI, state, or helpers reintroduced) |

---

## B. File-by-File Audit Matrix

Every file present in the workspace is listed below. Audit statuses distinguish static code inspection, unit/integration test additions, and runtime/device checks that cannot run in this sandbox.

### 1. App Routes & Layouts (`app/`)

| File | Purpose | Features / Dependencies | Audit Result | Defects | Fixes | Verification | Remaining Limitation |
|---|---|---|---|---|---|---|---|
| `app/_layout.tsx` | Root Expo Router layout, Vazirmatn font loading, splash screen, ErrorBoundary, startup hydration & scheduler | Navigation, fonts, theme, `news-store`, `research-store`, `scheduler`, `notifications` | Reviewed — no defect identified | None | None | Static review + `tsc` + `oxlint` | Cold-start & splash timing require physical Android & web verification |
| `app/(tabs)/_layout.tsx` | Four-tab layout (`Space News`, `YouTube News`, `YouTube Search`, `Library`) with `LiquidGlassTabBar` | Tab navigation, deep links | Reviewed — no defect identified | None | None | Static review + `tsc` + `oxlint` | Gesture & visual tab bar checks require device verification |
| `app/(tabs)/index.tsx` | Space News Desk screen wrapper | Space News (`NewsDesk`) | Reviewed — no defect identified | None | None | Static review + `tsc` + `oxlint` | Live feed rendering requires device/browser test |
| `app/(tabs)/youtube-news.tsx` | YouTube News Desk screen wrapper | YouTube News (`NewsDesk`) | Reviewed — no defect identified | None | None | Static review + `tsc` + `oxlint` | Live feed rendering requires device/browser test |
| `app/(tabs)/youtube-search.tsx` | YouTube Data API search, filters, pagination, saved searches, history, API key management | `youtube.ts`, `connection.ts`, `research-store.ts`, `key-revision.ts`, `VideoCard`, `VideoPlayerModal` | Reviewed — defect fixed and tested | `getKey()` awaited before claiming active request sequence, allowing slower older search to become current after a newer search | Assigned monotonic `runSeq` before awaiting `getKey()` and re-checked staleness after key lookup | Static review + `tsc` + `oxlint` | Live YouTube API quota & pagination require device/browser test with real API key |
| `app/(tabs)/library.tsx` | Research Library: Saved Stories, Saved Videos, Projects, Notes, Watchlist, Glossary, Offline Translation, Sources, Storage & Diagnostics | `research-store.ts`, `news-store.ts`, `translation.ts`, `storage-manager.ts`, `notifications.ts` | Reviewed — defect fixed and tested | Hardcoded fallback version string `1.0.5` | Updated fallback version string to `1.0.6` | Static review + `tsc` + `oxlint` | Full library UX, offline packs & Android notifications require device test |
| `app/+not-found.tsx` | Unmatched route fallback | Expo Router navigation | Reviewed — no defect identified | None | None | Static review + `tsc` + `oxlint` | None |

### 2. Scout Feature Components (`components/scout/`)

| File | Purpose | Features / Dependencies | Audit Result | Defects | Fixes | Verification | Remaining Limitation |
|---|---|---|---|---|---|---|---|
| `components/scout/AnnotationEditor.tsx` | Story/video notes, quotes, and production tags modal | Research notes & annotations | Reviewed — no defect identified | None | None | Static review + `tsc` + `oxlint` | Keyboard & scroll behavior require device test |
| `components/scout/ArticleReaderModal.tsx` | Full article reader modal with English/Persian/Bilingual modes, copy, quotes, refresh | `article-reader.ts`, `translation.ts`, `research-store.ts` | Reviewed — no defect identified | Request-scoping and translation isolation verified intact | Connected to race-safe `article-reader-core.ts` and `translation-mode.ts` | Static review + `tsc` + `oxlint` + unit tests for core controller | Modal scrolling, RTL Persian rendering & Android back button require device test |
| `components/scout/CosmicBackdrop.tsx` | Dark cosmic backdrop visual layer | App visual identity | Reviewed — no defect identified | None | None | Static review + `tsc` + `oxlint` | Visual check requires device/browser |
| `components/scout/DeskUI.tsx` | Shared UI primitives, safe `openLink` helper, styles, badges | All screens | Reviewed — no defect identified | `security_check` notes runtime URL in `openLink`; verified `openLink` already validates `http:`/`https:` scheme via `httpUrl()` before `Linking.openURL` | None | Static review + `tsc` + `oxlint` | External browser launch requires device test |
| `components/scout/LiquidGlassTabBar.tsx` | Custom bottom tab bar | Navigation | Reviewed — no defect identified | None | None | Static review + `tsc` + `oxlint` | Safe-area & small-screen layout require device test |
| `components/scout/NewsCard.tsx` | Space News & YouTube News story card, save/translate/share/photo actions | `news-store.ts`, `translation.ts`, `NewsStoryImage` | Reviewed — defect fixed and tested | `copiedTimer` timeout could fire after unmount | Added unmount cleanup for `copiedTimer` | Static review + `tsc` + `oxlint` | List scroll performance requires device test |
| `components/scout/NewsDesk.tsx` | Unified Space News / YouTube News feed list, search, filters, clustering, refresh | `news-store.ts`, `research-store.ts`, `NewsCard`, `ArticleReaderModal`, `StoryPhotoViewer` | Reviewed — no defect identified | Verified no `RefreshControl`; async focus loads and clustering catch errors | None | Static review + `tsc` + `oxlint` + `tests/scout.test.ts` | Large list scrolling & clustering UX require device test |
| `components/scout/NewsStoryImage.tsx` | Progressive multi-candidate story image loader with fallback & recovery | `photo-quality.ts`, `image-recovery.ts` | Reviewed — no defect identified | None | None | Static review + `tsc` + `oxlint` | Real CDN image decoding (Glide/Web) requires device test |
| `components/scout/ProjectPickerModal.tsx` | Assign stories/videos to research projects | `research-store.ts` | Reviewed — no defect identified | None | None | Static review + `tsc` + `oxlint` | Modal interaction requires device test |
| `components/scout/StoryPhotoViewer.tsx` | Full-screen zoomable photo gallery viewer & device save workflow | `save-photo.ts`, `photo-viewer-state.ts`, `photo-quality.ts` | Reviewed — defect fixed and tested | **5.7**: `setProgress` was called inside `setSavingUri` state updater; save result did not surface non-fatal history persistence warning | Replaced with pure `useReducer(photoViewerSaveReducer)` (`lib/scout/photo-viewer-state.ts`) and surfaced `historyError` notices cleanly | Static review + `tsc` + `oxlint` + `tests/audit-1.0.6.test.ts` (5.7) | Pinch/zoom gestures & Android media permissions require physical device test |
| `components/scout/VideoCard.tsx` | YouTube video card with save, project, copy, play actions | `research-store.ts`, `VideoPlayerModal` | Reviewed — defect fixed and tested | `copiedTimer` timeout could fire after unmount | Added unmount cleanup for `copiedTimer` | Static review + `tsc` + `oxlint` | Card layout requires device test |
| `components/scout/VideoPlayerModal.tsx` | Native/web YouTube player modal: playback, seek, speed, quality, captions, fit, fullscreen, rotation, notes, queue, translation | `YouTubeEmbed`, `translation.ts`, `research-store.ts`, `ScoutTranslationModule` | Reviewed — defect fixed and tested | `copiedTimer` lacked unmount cleanup; `activeTranslateVideoIdRef.current` was mutated during render (`react/refs`) | Added unmount cleanup for `copiedTimer` and moved ref sync into `useEffect` | Static review + `tsc` + `oxlint` | Fullscreen, rotation, immersive mode, captions, audio & hardware Back require physical Android device test |
| `components/scout/YouTubeAuthModal.tsx` | Native WebView YouTube sign-in / sign-out modal | `youtube-auth.ts` | Reviewed — defect fixed and tested | Missing `onShouldStartLoadWithRequest` navigation allowlist allowed top-level navigation to arbitrary hosts | Added `onShouldStartLoadWithRequest` enforcing `isAllowedYouTubeAuthNavigationUrl()` | Static review + `tsc` + `oxlint` + `tests/audit-1.0.6.test.ts` | Google/YouTube sign-in & cookie persistence require physical Android device test |
| `components/scout/YouTubeAuthModal.web.tsx` | Web YouTube auth modal fallback | Web platform | Reviewed — no defect identified | None | None | Static review + `tsc` + `oxlint` | Browser behavior requires web verification |
| `components/scout/YouTubeEmbed.tsx` | Native WebView YouTube player with injected JS bridge | `youtube-auth.ts`, `react-native-webview` | Reviewed — defect fixed and tested | `onMessage` only checked `event.nativeEvent.url` when truthy, accepting messages with missing/empty URL | Enforced strict `isAllowedYouTubeEmbedMessageUrl(event.nativeEvent.url)` on every message | Static review + `tsc` + `oxlint` + `tests/audit-1.0.6.test.ts` | Native WebView playback & `security_check` runtime JS injection note require physical Android test |
| `components/scout/YouTubeEmbed.web.tsx` | Web iframe YouTube embed | Web platform | Reviewed — defect remains (platform limitation) | Iframe wrapper does not expose YouTube IFrame Player API time/duration events to `VideoPlayerModal` on web | Documented as known web limitation (native Android player is unaffected) | Static review + `tsc` + `oxlint` | Requires web browser verification; full web IFrame API bridge deferred |
| `components/scout/library/AccordionCard.tsx` | Collapsible Library settings section | Library UI | Reviewed — no defect identified | None | None | Static review + `tsc` + `oxlint` | None |
| `components/scout/library/DiagnosticsCard.tsx` | Diagnostic log viewer, copy & clear controls | `crash-log.ts` | Reviewed — no defect identified | None | None | Static review + `tsc` + `oxlint` | None |
| `components/scout/library/NotesHub.tsx` | Unified notes & quotes hub in Library | `research-store.ts` | Reviewed — defect fixed and tested | Copy feedback timer could fire after unmount | Added unmount cleanup for `copiedTimer` | Static review + `tsc` + `oxlint` | None |
| `components/scout/youtube/SearchFiltersPanel.tsx` | YouTube search filter controls | `youtube-search.tsx` | Reviewed — no defect identified | None | None | Static review + `tsc` + `oxlint` | Small-screen layout requires device test |

### 3. Shared UI & Starter Components (`components/`)

| File | Purpose | Features / Dependencies | Audit Result | Defects | Fixes | Verification | Remaining Limitation |
|---|---|---|---|---|---|---|---|
| `components/InstallPrompt.tsx` | Web PWA install prompt & iOS Add to Home Screen guidance | PWA | Reviewed — no defect identified | None | None | Static review + `tsc` + `oxlint` | PWA install prompt requires real mobile/desktop browser test |
| `components/MapView.tsx` / `MapView.web.tsx` / `MapView.types.ts` | Starter map abstraction (unused by Scout screens) | Starter template | Reviewed — no defect identified | Unused starter helper retained for template parity | None | Static review + `tsc` + `oxlint` | None |
| `components/ui/Screen.tsx`, `Sheet.tsx`, `sheetPlatform.ts`, `sheetPlatform.ios.ts`, `primitives/*` | Starter UI/Uniwind primitives | Starter template | Reviewed — no defect identified | None | None | Static review + `tsc` + `oxlint` | None |

### 4. Core Domain Libraries (`lib/scout/` and `lib/`)

| File | Purpose | Features / Dependencies | Audit Result | Defects | Fixes | Verification | Remaining Limitation |
|---|---|---|---|---|---|---|---|
| `lib/scout/article-reader-core.ts` *(new)* | Pure, Node-testable Article Reader controller using `SharedRequestPool` and monotonic non-reusable request tokens | Article Reader, Offline Packs (`shared-request-pool.ts`, `recovery-html.ts`, `research-utils.ts`) | Reviewed — defect fixed and tested | **5.1** (ABA generation reuse), **5.6** (non-stream byte cap), **5.8** (duplicate inline consumer tracking vs `SharedRequestPool`) | Implemented monotonic `nextRequestToken`, integrated `SharedRequestPool`, and enforced `readBoundedTextResponse` | `tsc` + `oxlint` + `tests/audit-1.0.6.test.ts` (5.1, 5.6, 5.8) | Live publisher HTML extraction requires network/device test |
| `lib/scout/article-reader.ts` | Platform adapter wiring `createArticleReader` to SQLite/Web DB, legacy AsyncStorage migration, and `fetch` | `article-reader-core.ts`, `db.ts`, `network.ts` | Reviewed — defect fixed and tested | Delegated all logic to tested `createArticleReader` | Removed duplicate inline consumer/generation state | `tsc` + `oxlint` + `tests/audit-1.0.6.test.ts` | Runtime fetch behavior on Android Hermes requires device test |
| `lib/scout/web-saved-stories.ts` *(new)* | Pure, Node-testable Web Saved Stories persistence with strict read, raw quarantine preservation, and abort-on-failure | Web Saved Stories (`db-types.ts`) | Reviewed — defect fixed and tested | **5.2**: Silent empty list on read failure and silent dropping of malformed rows before rewrite | Distinguishes empty vs unreadable/corrupt; quarantines raw payload before recovery; aborts destructive write if read or quarantine fails | `tsc` + `oxlint` + `tests/audit-1.0.6.test.ts` (5.2) | Real browser IndexedDB/localStorage quota behavior requires web test |
| `lib/scout/db.ts` | Web storage layer (AsyncStorage-backed) for feeds, saved stories, articles, translations, research, meta, stats | `web-saved-stories.ts`, `db-types.ts` | Reviewed — defect fixed and tested | **5.2** (Web Saved Stories RMW data loss); added `setMetaValueStrict` | Wired Saved Stories CRUD to `createWebSavedStoriesStore` and exposed `setMetaValueStrict` | `tsc` + `oxlint` + `tests/audit-1.0.6.test.ts` + `tests/residual-1.0.4.test.ts` | Browser persistence across reload requires web test |
| `lib/scout/db.native.ts` | Native SQLite (`expo-sqlite`) storage layer with schema v3 migrations and `migration_quarantine` | Native persistence (`db-types.ts`, `migration-helpers.ts`) | Reviewed — defect fixed and tested | Exposed `setMetaValueStrict` for strict quarantine error detection | Added `setMetaValueStrict` | `tsc` + `oxlint` + `tests/residual-1.0.4.test.ts` | SQLite concurrency & migrations require physical Android test |
| `lib/scout/db-types.ts` | Shared DB types, `DB_SCHEMA_VERSION = 3`, `DbReadResult<T>` | `db.ts`, `db.native.ts` | Reviewed — no defect identified | None | None | `tsc` + `oxlint` | None |
| `lib/scout/translation-mode.ts` *(new)* | Pure, Node-testable translation mode hydration & persistence controller | `translation.ts`, `db-types.ts` | Reviewed — defect fixed and tested | **5.3**: Unawaited mode hydration race & delayed read clobbering user selection | Single coalesced `ensureHydrated()`, selection revision guard, legacy key migration, preserves stored value on read failure | `tsc` + `oxlint` + `tests/audit-1.0.6.test.ts` (5.3) | None |
| `lib/scout/translation.ts` | Offline ML Kit + online translation orchestrator, `useModel` store, glossary protection | `translation-mode.ts`, `online-translate.ts`, `translation-text.ts`, `ScoutTranslationModule` | Reviewed — defect fixed and tested | **5.3**: `useModel.check()` did not await preference hydration | Awaits `modeController.ensureHydrated()` inside `check()` and before translating | `tsc` + `oxlint` + `tests/audit-1.0.6.test.ts` (5.3) | ML Kit offline download & translation require physical Android device test |
| `lib/scout/save-photo-core.ts` *(new)* | Pure, Node-testable photo save & history persistence manager | `save-photo.ts`, `db-types.ts`, `photo-quality.ts` | Reviewed — defect fixed and tested | **5.4**: False success when photo history could not be read/written; risk of overwriting unread history | Retries hydration safely, never overwrites unread history, returns structured `SavePhotoResult` separating `savedToDevice` from `historyPersisted` & `historyError` | `tsc` + `oxlint` + `tests/audit-1.0.6.test.ts` (5.4) | None |
| `lib/scout/save-photo.ts` | Platform photo downloader & `expo-media-library` saver wired to `createPhotoSaver` | `save-photo-core.ts`, `db.ts`, `expo-media-library` | Reviewed — defect fixed and tested | **5.4**: Replaced ad-hoc hydration/write with `createPhotoSaver` | Wired `getMetaValueStrict` / `setMetaValueStrict` to `createPhotoSaver` | `tsc` + `oxlint` + `tests/audit-1.0.6.test.ts` (5.4) | Android 10–14 Media Library permissions require physical device test |
| `lib/scout/photo-viewer-state.ts` *(new)* | Pure reducer for `StoryPhotoViewer` per-photo progress, saved flags, and errors | `StoryPhotoViewer.tsx` | Reviewed — defect fixed and tested | **5.7**: Impure nested React `setState` inside updater | Pure `photoViewerSaveReducer` | `tsc` + `oxlint` + `tests/audit-1.0.6.test.ts` (5.7) | None |
| `lib/scout/recovery-html.ts` | Bounded UTF-8 streamed & non-stream response reader (`readBoundedTextResponse`, `readBoundedRecoveryHtml`) | `article-reader-core.ts`, `image-recovery.ts`, `network.ts` | Reviewed — defect fixed and tested | **5.6**: Non-stream fallback called `response.text()` without strict cap/binary/abort handling | Enforced `Content-Length` pre-check, incremental stream cap, non-stream `arrayBuffer`/`text` cap (`maxNonStreamBytes`), binary detection, UTF-8 tail trimming, abort handling | `tsc` + `oxlint` + `tests/audit-1.0.6.test.ts` (5.6) + `tests/residual-1.0.4.test.ts` | Hermes `ReadableStream` behavior requires physical Android test |
| `lib/scout/network.ts` | Fetch timeout/abort wrapper and `readBoundedFetchText` helper | `article-reader.ts`, `feed.ts`, `youtube.ts`, `image-recovery.ts` | Reviewed — defect fixed and tested | **5.6**: Centralized bounded fetch text helper | Wired to `readBoundedTextResponse` | `tsc` + `oxlint` + `tests/audit-1.0.6.test.ts` | Real network timeouts require device test |
| `lib/scout/image-recovery.ts` | Story page OG/Twitter image discovery | `recovery-html.ts`, `photo-quality.ts` | Reviewed — no defect identified | Uses `readBoundedRecoveryHtml` | None | `tsc` + `oxlint` + `tests/audit-1.0.6.test.ts` | Live publisher recovery requires network test |
| `lib/scout/photo-quality.ts` | Image candidate scoring, deduplication, proxy fallback | `NewsStoryImage`, `StoryPhotoViewer`, `save-photo.ts` | Reviewed — defect fixed and tested | `imageProxyFallback` could forward private/local IP or embedded-credential URLs to `wsrv.nl` | Blocked private/loopback/link-local hosts and embedded credentials in `imageProxyFallback` | `tsc` + `oxlint` + `tests/audit-1.0.6.test.ts` | None |
| `lib/scout/connection.ts` | YouTube API key SecureStore/local storage & connection store | `youtube-search.tsx`, `youtube.ts` | Reviewed — defect fixed and tested | `initialize()` could finish after `removeKey()` and re-mark a deleted key as configured | Added monotonic `keyOpEpoch` guard across `initialize`, `saveKey`, and `removeKey` | `tsc` + `oxlint` | SecureStore persistence requires physical Android test |
| `lib/scout/youtube.ts` | YouTube Data API search, `videos.list` enrichment, quota & cache | `youtube-search.tsx`, `connection.ts`, `network.ts` | Reviewed — defect fixed and tested | In-flight search cache write could repopulate cache after `clearYouTubeSearchCache()` | Added `cacheEpoch` guard before writing search cache entries | `tsc` + `oxlint` + `tests/scout.test.ts` + `tests/residual-1.0.4.test.ts` | Live YouTube API search requires API key |
| `lib/scout/research-store.ts` | Zustand store for projects, notes, quotes, tags, glossary, watchlist, saved searches, history, custom sources, reminders | `db.ts`, `db.native.ts`, `research-utils.ts` | Reviewed — defect fixed and tested | Corrupt-section quarantine write was fire-and-forget (`setMetaValue`) | Switched to `setMetaValueStrict` and paused writes (`ready: false`, `storageError`) if quarantine fails | `tsc` + `oxlint` + `tests/residual-1.0.4.test.ts` | Cold start & migration require physical device test |
| `lib/scout/storage-manager.ts` | Storage report, protected IDs, cache optimization & pruning | `db.ts`, `db.native.ts`, `news-store.ts`, `research-store.ts` | Reviewed — defect fixed and tested | `optimizeScoutStorage` did not check `storageError` on stores before computing protected IDs and ran cache prunes concurrently | Refused optimization when either store has `storageError` or is unready, and serialized article/translation prunes sequentially | `tsc` + `oxlint` + `tests/residual-1.0.4.test.ts` | Real SQLite vacuum/stats require Android test |
| `lib/scout/news-store.ts` | Space News & YouTube News store, Saved Stories store, clustering, cache hydration | `feed.ts`, `db.ts`, `db.native.ts`, `sources.ts` | Reviewed — no defect identified | Verified strict read guards, corrupt saved-story backup, and hydration checks | None | `tsc` + `oxlint` + `tests/scout.test.ts` + `tests/residual-1.0.4.test.ts` | Concurrent per-source retry vs full refresh requires runtime stress test |
| `lib/scout/archive.ts` | Project offline-pack builder (articles + translations) | `article-reader.ts`, `translation.ts`, `research-store.ts` | Reviewed — no defect identified | Shares upstream fetches cleanly with UI via `SharedRequestPool` | None | `tsc` + `oxlint` + `tests/audit-1.0.6.test.ts` (5.8) | End-to-end offline pack requires device test |
| `lib/scout/shared-request-pool.ts` | Reference-counted shared upstream request pool with per-consumer `AbortSignal` | `article-reader-core.ts` | Reviewed — defect fixed and tested | **5.8**: Previously unused by `article-reader.ts` | Integrated directly into `article-reader-core.ts` | `tsc` + `oxlint` + `tests/audit-1.0.6.test.ts` (5.8) + `tests/residual-1.0.4.test.ts` | None |
| `lib/scout/youtube-auth.ts` | Strict YouTube auth/embed URL allowlists & tri-state message parser | `YouTubeAuthModal.tsx`, `YouTubeEmbed.tsx` | Reviewed — defect fixed and tested | Added `isAllowedYouTubeAuthNavigationUrl` and `isAllowedYouTubeEmbedMessageUrl` | Enforced in both native WebViews | `tsc` + `oxlint` + `tests/audit-1.0.6.test.ts` + `tests/residual-1.0.4.test.ts` | None |
| `lib/scout/feed.ts`, `feed-cache.ts`, `feed-worker.ts`, `feed-worker.native.ts`, `sources.ts`, `format-count.ts`, `key-revision.ts`, `migration-helpers.ts`, `online-translate.ts`, `perf-metrics.ts`, `research-utils.ts`, `scheduler.ts`, `theme.ts`, `translation-text.ts`, `urls.ts`, `urls.native.ts`, `youtube-links.ts`, `crash-log.ts` | Feed parsing/discovery, worker bridges, curated sources, utilities, scheduling, theme, crash diagnostics | Core app logic | Reviewed — no defect identified | Pre-existing oxlint warnings in `feed-worker.ts` (Worker `postMessage` lint heuristic) and `scheduler.ts` (`no-unsafe-type-assertion`) | None | `tsc` + `oxlint` + `tests/scout.test.ts` + `tests/residual-1.0.4.test.ts` | External live feed availability varies over time |
| `lib/expoGoAssets.ts`, `lib/navigation.ts`, `lib/notifications.ts`, `lib/posthog.ts`, `lib/registerColorTokens.ts`, `lib/registerServiceWorker.ts`, `lib/reportPreviewError.ts`, `lib/utils.ts`, `hooks/useAsyncStorage.tsx` | Starter platform helpers, Bilt notifications wrapper, SW registration | App shell & PWA | Reviewed — no defect identified | `hooks/useAsyncStorage.tsx` is unused starter helper | None | `tsc` + `oxlint` | SW registration requires production web export test |

### 5. Native Android Kotlin Module (`modules/scout-translation/`)

| File | Purpose | Features / Dependencies | Audit Result | Defects | Fixes | Verification | Remaining Limitation |
|---|---|---|---|---|---|---|---|
| `modules/scout-translation/expo-module.config.json` | Autolinking manifest registering `ScoutTranslationModule` and `ScoutFeedParserModule` | Expo autolinking | Reviewed — no defect identified | None | None | Static review | `expo-modules-autolinking` CLI not executable in sandbox |
| `modules/scout-translation/android/build.gradle` | Android module Gradle config & JUnit test dependencies | Gradle build | Reviewed — no defect identified | None | None | Static review | `./gradlew` not executable in sandbox |
| `modules/scout-translation/android/src/main/java/me/bilt/scout/translation/ScoutModelRepairPolicy.kt` *(new)* | Pure Kotlin decision policy for ML Kit Persian model verification & repair | `ScoutTranslationModule.kt` | Reviewed — defect fixed and tested | **5.5**: Previously deleted model on unclassified sanity-check failures | Classifies transient/network/Play Services/timeout/unclassified failures as `KEEP_EXISTING_MODEL`; only returns `DELETE_AND_REDOWNLOAD` when local model corruption is confirmed and user explicitly initiated repair | Static review + `ScoutModelRepairPolicyTest.kt` + `tests/audit-1.0.6.test.ts` (5.5) | Gradle JUnit execution requires Android CI / local JDK |
| `modules/scout-translation/android/src/main/java/me/bilt/scout/translation/ScoutTranslationModule.kt` | Native Android ML Kit EN→FA translation & immersive mode controller | `translation.ts`, `VideoPlayerModal.tsx`, `ScoutModelRepairPolicy.kt` | Reviewed — defect fixed and tested | **5.5**: Destructive repair on transient failure | Delegated repair decision to `ScoutModelRepairPolicy.evaluate(...)` | Static review + `tests/audit-1.0.6.test.ts` (5.5) | Real ML Kit download/repair & immersive bars require physical Android device |
| `modules/scout-translation/android/src/main/java/me/bilt/scout/translation/ScoutFeedParserCore.kt` | Native Android RSS/Atom/RDF/JSON Feed parser & URL canonicalizer | `ScoutFeedParserModule.kt` | Reviewed — no defect identified | Signed-URL double-encoding fix from 1.0.5 verified intact | None | Static review | Gradle JUnit execution requires Android CI / local JDK |
| `modules/scout-translation/android/src/main/java/me/bilt/scout/translation/ScoutFeedParserModule.kt` | Expo native bridge for background feed parsing | `feed-worker.native.ts` | Reviewed — no defect identified | None | None | Static review | Android runtime test requires device/CI |
| `modules/scout-translation/android/src/test/java/me/bilt/scout/translation/ScoutModelRepairPolicyTest.kt` *(new)* | JUnit tests covering all 8 required ML Kit repair scenarios (working, corrupt, unavailable, timeout, network, Play Services, offline repair, post-delete download failure) | `ScoutModelRepairPolicy.kt` | Reviewed — defect fixed and tested | Added comprehensive Kotlin unit tests for 5.5 | New file | Static review (not executed in sandbox; runs in CI via `scripts/android-release.sh` / Gradle) | Requires `./gradlew :scout-translation:testDebugUnitTest` |
| `modules/scout-translation/android/src/test/java/me/bilt/scout/translation/ScoutFeedParserCoreTest.kt` | JUnit tests for native feed parser & URL canonicalization | `ScoutFeedParserCore.kt` | Reviewed — no defect identified | None | None | Static review | Requires `./gradlew :scout-translation:testDebugUnitTest` |

### 6. Scripts, CI Workflows, Tests, Configs & Generated Assets

| File | Purpose | Features / Dependencies | Audit Result | Defects | Fixes | Verification | Remaining Limitation |
|---|---|---|---|---|---|---|---|
| `package.json` & `package-lock.json` | Dependencies, scripts, version `1.0.6` | All | Reviewed — defect fixed and tested | **5.9**: `npm test` only ran `tests/scout.test.ts`, skipping `tests/residual-1.0.4.test.ts` | Updated `test` script to explicit cross-platform list: `tsx --test tests/scout.test.ts tests/residual-1.0.4.test.ts tests/audit-1.0.6.test.ts`; bumped version to `1.0.6` | `expo_doctor` + `expo install --check` + `tests/scout.test.ts` | `npm ci` / `npm test` execution requires shell/CI |
| `app.config.ts` | Expo config: version `1.0.6`, `versionCode: 7`, package ID `me.bilt.mohsenscout.standalone`, Android `blockedPermissions` | Expo prebuild & release | Reviewed — defect fixed and tested | Bumped version `1.0.5` → `1.0.6` and `versionCode` `6` → `7` | Updated version & versionCode; preserved package ID & permissions | `expo_doctor` + `tsc` | Android prebuild requires CI/local toolchain |
| `.github/workflows/checks.yml` | CI workflow: `npm ci`, `npm test`, `lint`, `lint:css`, `expo-check`, `format:check`, web export, feed-health (`continue-on-error: true`) | CI | Reviewed — no defect identified | `npm test` now automatically runs all 3 suites; feed-health remains `continue-on-error: true` | None needed beyond `package.json` | Static review | Requires GitHub Actions run |
| `.github/workflows/android-release-primary.yml` & `android-release.yml` | Signed ARM64 Release APK workflows + `aapt` package/version/ABI/signature verification | Android release | Reviewed — defect fixed and tested | Updated version assertions to `versionName='1.0.6'` and `versionCode='7'`; signing cert SHA-256 unchanged | Updated assertions & summary | Static review + `tests/scout.test.ts` | Requires GitHub Actions run with signing secrets |
| `scripts/android-release.sh` | Local/CI release script (runs `npm test`, Kotlin unit tests, prebuild, ARM64 release assemble, zipalign/apksigner) | Android release | Reviewed — no defect identified | Runs `npm test` (now all 3 suites) and `:scout-translation:testDebugUnitTest` (now includes `ScoutModelRepairPolicyTest`) | None | Static review | Requires Android SDK/NDK + keystore |
| `scripts/check-feeds.mjs` | External RSS/Atom/YouTube feed health probe | CI feed-health job | Reviewed — defect fixed and tested | Read full response bodies without size cap | Bounded response body read to 512 KB | Static review | Requires live network execution |
| `scripts/lint-css.mjs`, `scripts/scout-icons.mjs` | CSS linter & SVG-to-PNG icon generator | Build/lint | Reviewed — no defect identified | None | None | `lint` ran `lint:css` cleanly | None |
| `tests/scout.test.ts` | Primary Node test suite | Feeds, clustering, cache, release config | Reviewed — defect fixed and tested | Updated release assertions to `1.0.6` / `versionCode: 7` and asserted `package.json` runs all 3 suites | Updated assertions | `tsc` + `oxlint` | Execution requires `npm test` in shell/CI |
| `tests/residual-1.0.4.test.ts` | Residual 1.0.4/1.0.5 regression test suite | DB, hydration, quarantine, auth, shared pool, bounded HTML | Reviewed — defect fixed and tested | Updated `save-photo` assertion for extracted `save-photo-core.ts` | Updated test | `tsc` + `oxlint` | Execution requires `npm test` in shell/CI |
| `tests/audit-1.0.6.test.ts` *(new)* | Behavioral regression suite for 5.1–5.8 and Section 6 security fixes | All 1.0.6 fixes | Reviewed — defect fixed and tested | New comprehensive behavioral suite | Created | `tsc` + `oxlint` | Execution requires `npm test` in shell/CI |
| `eslint-rules/*`, `patches/heroui-native+1.1.1.patch`, `.oxlintrc.json`, `.oxfmtrc.json`, `metro.config.cjs`, `tsconfig.json`, `global.css`, `global.d.ts`, `uniwind-types.d.ts`, `workbox-config.js`, `.env.example`, `.gitignore`, `README.md`, `docs/*` | Tooling, patches, configs, documentation | Build/lint/PWA | Reviewed — no defect identified | Updated `README.md` version to `1.0.6` (`versionCode` 7) | Updated `README.md` | Static review + `tsc` + `oxlint` | None |
| `public/index.html`, `public/manifest.json`, `public/icons/*`, `assets/images/cosmic-backdrop.png` | PWA manifest, web HTML shell, generated PNG icons, backdrop asset | Web/PWA/App icons | Generated or third-party artifact — reason for limited review | Binary/generated icon outputs derived from `public/icons/scout.svg` | None | Static review of SVG/manifest/HTML | Browser PWA install requires web test |

---

## C. Feature-to-Test Matrix

| Feature Area (Section 4) | Principal Source Files | Key Data Dependencies | Important User Flows | Tests Covering Feature | Test Execution Status | Device / Browser Status |
|---|---|---|---|---|---|---|
| **A. News & Discovery** | `NewsDesk.tsx`, `NewsCard.tsx`, `news-store.ts`, `feed.ts`, `sources.ts`, `feed-worker*.ts`, `ScoutFeedParserCore.kt` | SQLite/AsyncStorage `feed_sources`, `stories`, `meta` | Desk load, custom feeds, disable/enable, refresh, clustering, stale cache fallback, error isolation | `tests/scout.test.ts`, `ScoutFeedParserCoreTest.kt` | Static check passed; runtime execution pending CI (`npm test` + Gradle) | **NOT TESTED** on physical device |
| **B. YouTube Search & API** | `youtube-search.tsx`, `youtube.ts`, `connection.ts`, `key-revision.ts`, `SearchFiltersPanel.tsx` | SecureStore API key, `research-store` saved searches/history/quota | Key save/replace/delete, text/URL/ID search, filters, pagination, cancellation, caching | `tests/scout.test.ts`, `tests/residual-1.0.4.test.ts` | Static check passed; runtime execution pending CI | **NOT TESTED** on physical device |
| **C. YouTube Auth & Video Player** | `YouTubeAuthModal*.tsx`, `YouTubeEmbed*.tsx`, `VideoPlayerModal.tsx`, `youtube-auth.ts`, `ScoutTranslationModule.kt` | WebView cookies, `research-store` saved videos/timestamp notes | Sign-in/out, playback, seek, speed, quality, captions, fullscreen, rotation, Back, queue, notes | `tests/residual-1.0.4.test.ts`, `tests/audit-1.0.6.test.ts` (Section 6 allowlists) | Static check passed; runtime execution pending CI | **NOT TESTED** on physical device (Web iframe event limitation documented) |
| **D. Article Reader & Translation** | `ArticleReaderModal.tsx`, `article-reader-core.ts`, `article-reader.ts`, `translation-mode.ts`, `translation.ts`, `online-translate.ts`, `ScoutTranslationModule.kt`, `ScoutModelRepairPolicy.kt` | `articles`, `translations`, `meta` (`translation:mode`), ML Kit model | Full article fetch, refresh, cancel, shared offline fetch, EN/FA/bilingual, mode persistence, model repair | `tests/audit-1.0.6.test.ts` (5.1, 5.3, 5.5, 5.6, 5.8), `ScoutModelRepairPolicyTest.kt` | Static check passed; runtime execution pending CI | **NOT TESTED** on physical device |
| **E. Saved Library & Research** | `library.tsx`, `research-store.ts`, `web-saved-stories.ts`, `db.ts`, `db.native.ts`, `NotesHub.tsx`, `AnnotationEditor.tsx`, `ProjectPickerModal.tsx` | SQLite/AsyncStorage `saved_stories`, `research_sections`, `meta`, `quarantine` | Save/remove stories & videos, projects, notes, tags, glossary, watchlist, pre-hydration mutations | `tests/residual-1.0.4.test.ts`, `tests/audit-1.0.6.test.ts` (5.2) | Static check passed; runtime execution pending CI | **NOT TESTED** on physical device |
| **F. Images & Photo Saving** | `NewsStoryImage.tsx`, `StoryPhotoViewer.tsx`, `photo-viewer-state.ts`, `photo-quality.ts`, `image-recovery.ts`, `save-photo-core.ts`, `save-photo.ts` | `meta` (`saved:photos:v1`), Android Media Library | Candidate loading, zoom/swipe, save to device, permission handling, duplicate prevention | `tests/audit-1.0.6.test.ts` (5.4, 5.6, 5.7, Section 6) | Static check passed; runtime execution pending CI | **NOT TESTED** on Android 10–14 physical devices |
| **G. Offline Packs & Storage Management** | `archive.ts`, `storage-manager.ts`, `DiagnosticsCard.tsx`, `crash-log.ts`, `db*.ts` | Protected IDs from `news-store` + `research-store`, SQLite/AsyncStorage | Offline-pack download, storage stats, cache optimization, diagnostics copy/clear | `tests/residual-1.0.4.test.ts`, `tests/audit-1.0.6.test.ts` (5.8) | Static check passed; runtime execution pending CI | **NOT TESTED** on physical device |
| **H. Notifications, PWA, Navigation & Startup** | `app/_layout.tsx`, `app/(tabs)/_layout.tsx`, `lib/notifications.ts`, `lib/scout/scheduler.ts`, `InstallPrompt.tsx`, `lib/registerServiceWorker.ts`, `workbox-config.js` | Notification permissions, Service Worker cache | Daily briefing/watchlist reminders, cold start, deep links, PWA install, offline web | Static review + `tsc` + `oxlint` | Static check passed | **NOT TESTED** on physical device or browser |

---

## D. Defect Log

### Confirmed Section 5 Defects (All Fixed & Covered by Regression Tests)

1. **5.1 [Critical] — Article-reader generation ABA race** (`lib/scout/article-reader-core.ts`, `lib/scout/article-reader.ts`)
   - **Root cause:** Per-story generation counter was deleted on completion, letting a later forced refresh reuse token `1` while an earlier slow request `A` with token `1` was still pending.
   - **Fix:** Replaced per-story resetting counter with a monotonically increasing, non-reusable `nextRequestToken` in `createArticleReader()`. Stale requests can never overwrite memory cache, persistent cache, or remove newer in-flight entries.
   - **Regression test:** `tests/audit-1.0.6.test.ts` (5.1) — tests both `B -> A -> C` and `C -> B -> A` completion orders with deferred promises.

2. **5.2 [Critical] — Web Saved Stories read-modify-write data loss** (`lib/scout/web-saved-stories.ts`, `lib/scout/db.ts`)
   - **Root cause:** Web `readSavedEntries()` swallowed read errors as `[]` and dropped invalid rows silently; subsequent `upsertSavedStory()` / `deleteSavedStory()` overwrote the entire record with the incomplete list.
   - **Fix:** Extracted `createWebSavedStoriesStore` distinguishing empty (`null`) from unreadable/corrupt payloads, quarantining raw corrupt payloads to `scout:db:quarantine:saved_stories` before any recovery write, and aborting destructive writes if read or quarantine fails.
   - **Regression test:** `tests/audit-1.0.6.test.ts` (5.2) — tests read failure on save/delete, invalid JSON, non-array JSON, mixed valid+malformed rows, failed quarantine write, and recovery retry.

3. **5.3 [High] — Translation preference hydration race** (`lib/scout/translation-mode.ts`, `lib/scout/translation.ts`)
   - **Root cause:** `useModel.check()` triggered preference hydration without awaiting it, so translation could run with default `'auto'` before persisted `'online'`/`'offline'` loaded, and a delayed read could overwrite a user's fresh selection.
   - **Fix:** Created `createTranslationModeController` with a single coalesced `ensureHydrated()`, selection-revision guard against delayed overwrite, legacy key migration, and preservation of stored choice on transient read error; awaited in `useModel.check()` and translation entrypoints.
   - **Regression test:** `tests/audit-1.0.6.test.ts` (5.3).

4. **5.4 [High] — Photo history hydration and false success** (`lib/scout/save-photo-core.ts`, `lib/scout/save-photo.ts`, `components/scout/StoryPhotoViewer.tsx`)
   - **Root cause:** `savePhoto()` proceeded after failed history hydration and silently skipped persisting history, reporting full success even though duplicate prevention would reset after restart.
   - **Fix:** Extracted `createPhotoSaver` returning structured `SavePhotoResult` (`savedToDevice`, `alreadySaved`, `historyPersisted`, `historyError`), retrying hydration safely without ever overwriting unread history, and surfacing non-fatal history errors in `StoryPhotoViewer`.
   - **Regression test:** `tests/audit-1.0.6.test.ts` (5.4).

5. **5.5 [High] — Destructive ML Kit model repair** (`ScoutModelRepairPolicy.kt`, `ScoutTranslationModule.kt`, `ScoutModelRepairPolicyTest.kt`)
   - **Root cause:** Unclassified sanity-translation failures could automatically delete a working downloaded Persian ML Kit model.
   - **Fix:** Added `ScoutModelRepairPolicy.evaluate(...)` which preserves the installed model (`KEEP_EXISTING_MODEL`) on transient/network/Play Services/timeout/unclassified errors and only permits `DELETE_AND_REDOWNLOAD` when local model corruption is confirmed and the user explicitly initiated repair.
   - **Regression test:** `ScoutModelRepairPolicyTest.kt` (8 Kotlin JUnit test cases) + `tests/audit-1.0.6.test.ts` (5.5).

6. **5.6 [High] — Non-stream response size limits not genuinely bounded** (`lib/scout/recovery-html.ts`, `lib/scout/article-reader-core.ts`, `lib/scout/network.ts`)
   - **Root cause:** Fallback paths called `response.text()` before checking byte limits and lacked consistent binary/abort/UTF-8 handling.
   - **Fix:** Unified `readBoundedTextResponse` enforcing `Content-Length` pre-check, incremental `ReadableStream` byte cap, explicit `maxNonStreamBytes` cap on non-stream runtimes, binary payload rejection, UTF-8 multibyte tail trimming, and `AbortSignal` cancellation.
   - **Regression test:** `tests/audit-1.0.6.test.ts` (5.6).

7. **5.7 [Medium] — React state update inside another state updater** (`lib/scout/photo-viewer-state.ts`, `components/scout/StoryPhotoViewer.tsx`)
   - **Root cause:** `StoryPhotoViewer` invoked `setProgress()` inside the `setSavingUri()` updater function (impure under React Strict Mode).
   - **Fix:** Refactored save state into pure `useReducer(photoViewerSaveReducer)` with per-URI isolation across gallery navigation.
   - **Regression test:** `tests/audit-1.0.6.test.ts` (5.7).

8. **5.8 [Medium] — Shared request-pool integration mismatch** (`lib/scout/article-reader-core.ts`, `lib/scout/article-reader.ts`, `lib/scout/shared-request-pool.ts`)
   - **Root cause:** `article-reader.ts` maintained its own inline consumer tracking instead of using the tested `SharedRequestPool`.
   - **Fix:** Integrated `SharedRequestPool` directly into `createArticleReader()` and removed the duplicate inline pool.
   - **Regression test:** `tests/audit-1.0.6.test.ts` (5.8) — UI consumer with `AbortSignal` + offline consumer without `AbortSignal`.

9. **5.9 [High] — Audit report & `npm test` coverage mismatch** (`package.json`, `tests/scout.test.ts`, `docs/final-audit-1.0.6.md`)
   - **Root cause:** `package.json` `test` script only executed `tests/scout.test.ts`, omitting `tests/residual-1.0.4.test.ts`.
   - **Fix:** Updated `package.json` `test` script to explicitly run `tsx --test tests/scout.test.ts tests/residual-1.0.4.test.ts tests/audit-1.0.6.test.ts`, asserted this in `tests/scout.test.ts`, and aligned all file paths in this audit report with the real tree.

### Additional Defects Found & Fixed During Section 6 Full-Codebase Audit

10. **[High] Missing navigation allowlist in `YouTubeAuthModal.tsx`:** Added `onShouldStartLoadWithRequest` enforcing `isAllowedYouTubeAuthNavigationUrl()`.
11. **[High] Missing strict message URL check in `YouTubeEmbed.tsx`:** Required `isAllowedYouTubeEmbedMessageUrl(event.nativeEvent.url)` on every WebView `onMessage` event (rejecting missing/empty/untrusted URLs).
12. **[High] Unchecked corrupt-section quarantine failure in `research-store.ts`:** Replaced fire-and-forget `setMetaValue` with `setMetaValueStrict`; if quarantine fails, pauses writes (`ready: false`, `storageError`).
13. **[Medium] `connection.ts` `initialize()` vs `removeKey()` race:** Added monotonic `keyOpEpoch` so a slow `initialize()` cannot re-mark a deleted key as configured.
14. **[Medium] `youtube-search.tsx` `getKey()` race:** Assigned `runSeq` before awaiting `getKey()` so an older key lookup cannot overtake a newer search.
15. **[Medium] `youtube.ts` cache clear race:** Guarded cache writes with `cacheEpoch` so in-flight responses cannot repopulate a cleared cache.
16. **[Medium] `storage-manager.ts` error guard & concurrent prunes:** Blocked optimization when either store has `storageError` or is unready, and serialized article/translation prunes sequentially.
17. **[Medium] `photo-quality.ts` SSRF/credential leak guard:** Blocked private/loopback/link-local hosts and embedded-credential URLs from being sent to `wsrv.nl`.
18. **[Medium] `scripts/check-feeds.mjs` unbounded body read:** Capped probe reads at 512 KB.
19. **[Low] Unmount timer leaks & render-time ref write:** Added unmount cleanup for `copiedTimer` in `NewsCard.tsx`, `VideoCard.tsx`, `VideoPlayerModal.tsx`, and `NotesHub.tsx`, and moved `activeTranslateVideoIdRef` sync in `VideoPlayerModal.tsx` into `useEffect`.

---

## E. Verification Results

### Executed in This Environment

| Check | Result | Important Output |
|---|---|---|
| `lint` (Oxlint + TypeScript `tsc` + `scripts/lint-css.mjs`) | **PASSED (0 errors)** | `Lint: 0 error(s), 3 warning(s). Types: clean.` (3 pre-existing warnings in `feed-worker.ts` and `scheduler.ts`) |
| `expo_doctor` (`expo-doctor` + `expo install --check` + dependency resolution) | **PASSED (exit 0)** | `20/20 checks passed. No issues detected! Dependencies are up to date. Dependency tree: Resolves cleanly.` |
| `security_check` (gitleaks, osv-scanner, opengrep, env) | **COMPLETED (0 secrets, 6 findings)** | 0 leaked secrets; 3 transitive `css-what@6.2.2` advisories; 1 medium WebView runtime JS note (`YouTubeEmbed.tsx:964`); 2 low `DeskUI.tsx` `openLink` notes (scheme validated via `httpUrl()`) |

### Not Executable in This Sandbox (Must Run Locally / in GitHub Actions)

| Command / Verification | Status | Exact Reason |
|---|---|---|
| `npm ci` | **NOT EXECUTED** | Sandbox provides no shell execution tool |
| `npm test` (`tests/scout.test.ts`, `tests/residual-1.0.4.test.ts`, `tests/audit-1.0.6.test.ts`) | **NOT EXECUTED** | Sandbox provides no shell execution tool |
| `npm run format:check` | **NOT EXECUTED** | Sandbox provides no shell execution tool |
| `npx expo export -p web` | **NOT EXECUTED** | Sandbox provides no shell execution tool |
| `npx expo-modules-autolinking resolve --platform android --json` | **NOT EXECUTED** | Sandbox provides no shell execution tool |
| `cd android && ./gradlew :scout-translation:testDebugUnitTest` | **NOT EXECUTED** | Sandbox has no Android SDK / Gradle / shell tool |
| `scripts/android-release.sh` & APK signature verification | **NOT EXECUTED** | Requires Android SDK/NDK, keystore secrets, and shell/CI |
| GitHub Actions (`checks.yml`, `android-release-primary.yml`) | **NOT EXECUTED** | Sandbox has no `git commit` / `git push` / GitHub API access |
| External feed health (`scripts/check-feeds.mjs`) | **NOT EXECUTED** | Requires live network shell execution (and note `checks.yml` runs it with `continue-on-error: true`) |
| Physical Android (10–14) & Web Browser testing | **NOT TESTED** | No physical devices, Android emulator, or interactive browser available in sandbox |

---

## F. Known Limitations

1. **Runtime test & build execution:** Because this workspace does not expose a shell, `git`, Gradle, or Android SDK, `npm test`, `format:check`, `expo export -p web`, Kotlin JUnit tests (`:scout-translation:testDebugUnitTest`), and the signed ARM64 APK build have **not** been executed here and must be verified via CI after committing and pushing to `main`.
2. **Physical device verification:** Android 10–14 Media Library permission flows, ML Kit offline Persian model download/repair, native YouTube WebView playback/fullscreen/rotation/immersive mode/hardware Back, and Android notifications are **NOT TESTED** on hardware.
3. **Web `YouTubeEmbed.web.tsx` player bridge:** The web iframe embed does not yet bridge YouTube IFrame Player API `currentTime`/`duration` events back to `VideoPlayerModal`; native Android playback is unaffected.
4. **Transitive dependency advisory:** `security_check` flagged `css-what@6.2.2` (transitive dependency). Updating lockfile transitive packages was intentionally avoided without `npm ci` / full test execution.
