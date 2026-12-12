# Upstream implementation provenance

This directory contains source-derived modules integrated into MOHSEN SCOUT. The implementations are not presented as original algorithms.

## TubeScope

- Repository: https://github.com/konnen916/tubescope
- Pinned upstream commit: c71295f88e4c599d5f85d5a3aff3461bc212fb10
- Source modules ported: `src/lib/metrics.ts`, `src/lib/report-metrics.ts`, and `src/lib/report-insights.ts`.
- Integrated module: `lib/scout/vendor/tubescope-analysis.ts`.
- Functions include median, views skew, consistency coefficient of variation, logarithmic view-distribution buckets, upload cadence, duration split, publish-time heatmap, title-word counts, velocity leaders, and tag counts.
- Data types were adapted to the app's current YouTube search result model. Channel-wide reports are not claimed because the app's current search request does not retrieve a complete channel upload catalogue.
- License: MIT; full notice in `LICENSE.tubescope`.

## OpenOutlier

- Repository: https://github.com/theograe/open-outlier
- Pinned upstream commit: 84e4e1fdfe5a9b15009a958cb99d8bfecfc696ce
- Source modules ported: `packages/core/src/scoring.ts`, `packages/core/src/ai.ts`, and `packages/core/src/similarity.ts`.
- Integrated module: `lib/scout/vendor/openoutlier-core.ts`.
- Functions include score bands, channel-size factor, momentum score, duration parsing/content type, title tokenization, title similarity, title-pattern summaries, and title-format classification.
- The current app uses a topic-search sample baseline, not a channel historical median.
- License: MIT; full notice in `LICENSE.open-outlier`.

## YouTube Scout

- Repository: https://github.com/AgriciDaniel/youtube-scout
- Pinned upstream commit: 8edb2b66cb2da969d54ece257d0a81047f5f8c8e
- Source functions ported: `scripts/scout.py` — `parse_iso_duration`, `engagement_pct`, `age_days`, `video_format`, and `sort_rows`.
- Integrated module: `lib/scout/vendor/youtube-scout-metrics.ts`.
- The Python CLI's workbook generation, yt-dlp probing, caption download, Whisper transcription, and filesystem caching are not copied into the Android app: they require a Python/desktop runtime and external executables not present in the Expo application. They are not represented as implemented features.
- License: MIT; full notice in `LICENSE.youtube-scout`.

## Integration boundary

These modules are source-derived and retain upstream license notices. App-specific YouTube API transport, UI, navigation, local storage, and platform integration continue to use MOHSEN SCOUT's existing implementation. The imported statistics describe the current returned sample only; they do not infer private YouTube Analytics metrics.
