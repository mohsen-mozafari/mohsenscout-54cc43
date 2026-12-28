# MOHSEN SCOUT

MOHSEN SCOUT is an Android-first research reader for space news and YouTube intelligence. The English interface combines live publisher feeds, public YouTube search, channel analysis, saved research, and offline English-to-Persian translation. The app does not require an external backend.

## Application features

- **Space News** — publisher RSS/Atom feeds, date and publisher filters, search, source health, cached results, and fallback/archive presentation when live feeds are unavailable.
- **YouTube News** — official and independent sources, topic/date filters, and relevance filtering.
- **Opportunity Radar** — topic-based public YouTube discovery, view-velocity and relative-performance analysis, breakout scoring, save/play flows, and entry to Channel Analyzer.
- **YouTube Search** — YouTube Data API v3 search, video metadata/statistics enrichment, filters, ordering, publication windows, and pagination.
- **Channel Analyzer** — resolves channel IDs and @handles, analyzes up to 200 recent public uploads, and presents channel metrics, view distribution, upload-time observations, tag/title patterns, title similarity, and ranked candidates. Metrics with unavailable public data are not treated as actual zeroes. The scoring indicators are ranking aids, not forecasts or probabilities.
- **Manual External-AI Research Pipeline** — zero external LLM API calls inside the app. Exports self-contained UTF-8 Markdown packages for Stage A (discovery/query planning), Stage B (complete four-engine curation + web research), Follow-up rounds, and Script Audit. Users run these packages in any external AI tool and import validated JSON responses back into the app (file picker on web or paste JSON on web/Android). Space News and YouTube News tabs remain independent and excluded from automatic project research packages.
- **Research Library** — saved stories and videos, cached Persian translations, notes/projects, YouTube API-key management, diagnostics, and storage controls.
- **Offline Persian translation** — Android-native ML Kit language-pack workflow; the original article remains available alongside the Persian translation.

The separate `tools/youtube-scout` directory contains a Python/CLI research companion. On Android, Python Scout can also execute inside the app via the local research coordinator when configured.

## Setup and development

Use Node.js 24 (20.19.4 or newer), npm, JDK 17, and the Android toolchain used by the release workflow: Android SDK Platform 37, Build Tools 37.0.0, and NDK 27.1.12297006.

```sh
npm ci
npm run lint
npm run lint:css
npm test
npm run expo-check
```

The Android app includes the custom native module in `modules/scout-translation`; Expo autolinks it. Expo Go and the web preview do not include the native translation implementation. A real Android development/release build is required to verify native behavior.

## YouTube API key

Enable **YouTube Data API v3** in Google Cloud and create a key restricted to that API. Enter it in **Library → Data Connections**, then select **Test connection**. Android stores the key with SecureStore. YouTube requests send it in the `X-Goog-Api-Key` HTTPS header; it is not embedded in request URLs. The browser preview keeps the key in session memory only. A client-held key is not a backend secret: restrict the key to the required API and rotate it if exposed. News, saved research, and manual prompt assembly work without a key.

The app tracks YouTube read quota and search-call usage as separate daily budgets. Under the quota model introduced by YouTube on June 1, 2026, `search.list` uses a separate 100-call daily budget, while `videos.list`, `channels.list`, and `playlistItems.list` consume the general 10,000-unit daily budget at one unit per read request. The app conservatively includes requests whose outcome is uncertain after a timeout, blocks requests that would exceed a known local budget, and can still show primary YouTube search results without optional detail enrichment when only the general budget is exhausted. Quota day rolls over at midnight Pacific Time. Channel analysis uses public channel, upload-playlist, and video-list endpoints and is limited to the latest 200 uploads per scan. Check the current Google Cloud quota page before relying on these default limits.

## Offline Persian translation

On Android, open **Library → Offline Persian Translation** and download the Persian language pack while connected to the internet. Wait for **Ready**, then choose **Translate to Persian** on a story. **Show Original** and **Show Persian** switch between the source and translation. A pack repair requires internet; story text is not sent to an external translation service.

## Signed Android release

- Android package: `me.bilt.mohsenscout.standalone`
- Current version: `1.0.10`
- Current Android `versionCode`: `11`
- Release architecture: ARM64 (`arm64-v8a`)

A push to `main` triggers the primary GitHub Actions release workflow. It restores and checks the dedicated release keystore, generates the Android project, runs tests and native autolinking checks, builds the release APK, aligns and signs it, verifies package identity and certificate, and uploads a single `MOHSEN-SCOUT-release.apk` artifact. The APK is available from the workflow run's Artifacts section. Do not commit keystores, passwords, API keys, or signing credentials.

For a controlled local build, configure `ANDROID_SDK_ROOT`, `ANDROID_BUILD_TOOLS`, `SCOUT_SIGNING_KEYSTORE`, `SCOUT_SIGNING_ALIAS`, `SCOUT_STORE_PASSWORD`, and `SCOUT_KEY_PASSWORD`, then run:

```sh
bash scripts/android-release.sh
```

## Verification scope and limitations

The repository test suite covers pure logic, API adapters with mocked responses, feed parsing, storage, translation helpers, Android native-module unit tests, and regression cases. CI also checks lint, CSS, Expo dependency compatibility (advisory), and Android native-module autolinking. The signed release workflow verifies packaging, ARM64 ABI, package/version identity, and signing certificate.

A green automated test suite does not prove that every external publisher feed is currently healthy, that a user's YouTube API key has the correct permissions/quota, or that all flows have been exercised on every physical Android device. Live YouTube requests, offline language-pack operation, fresh-install behavior, media permissions, and real-device UI interactions should be checked on a device before public distribution.
