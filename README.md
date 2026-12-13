# Mohsen Scout

Native Android (Kotlin + Jetpack Compose) research workspace for space-science news, YouTube creator intelligence, EN -> FA translation, and Excel workbook exports.

## Features

- **Space News & YouTube News Desks**: Curated official agency, astrophysics, and creator-economy feeds parsed with pure-Kotlin RSS/Atom/RDF/JSON Feed parsing (`FeedParserCore`), cached locally in Room, and filterable by source or saved/archived state.
- **Bilingual EN -> FA Reader**: In-app reader with original/Persian/bilingual display, custom glossary substitution, Google ML Kit offline Persian pack management (with deterministic corruption verification), and online fallback translation.
- **Opportunity Radar & YouTube Search**: YouTube Data API v3 search and creator momentum scoring (`OpenOutlierScorer`) plus resilient public search fallback when unauthenticated.
- **Channel Analyzer & Scout Workbook**: Full-channel upload performance telemetry (`TubeScopeAnalyzer`) and pure-Kotlin multi-sheet `.xlsx` report generation (`ScoutWorkbookEngine`) shareable via Android `FileProvider`.
- **Research Library**: Encrypted storage of your YouTube Data API v3 key (Android KeyStore AES-GCM in DataStore), custom feed normalization, Room-backed research projects/notes/glossary/bookmarks, source health diagnostics, and WorkManager daily briefing notifications.

## Setup

1. Build and run via Android Gradle (`./gradlew :app:assembleDebug` / `testDebugUnitTest`).
2. Open **Library -> API & Diagnostics** inside the app to save your YouTube Data API v3 key (encrypted locally via Android KeyStore).
3. Optionally download the offline Persian ML Kit pack from **Library -> Translation Pack** for offline EN -> FA translation.
