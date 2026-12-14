# Upstream engines and licenses

## TubeScope

- Source: https://github.com/konnen916/tubescope
- Pinned source commit: c71295f88e4c599d5f85d5a3aff3461bc212fb10
- Vendored original modules: types, YouTube API channel/video collection, metrics, channel summary, report metrics, and report insights.
- The collector is adapted to support AbortSignal and a 200-upload ceiling so a single app scan cannot fetch an unbounded channel history.
- The upstream metrics implementation's `toReversed()` call is adapted to `slice().reverse()` because the target React Native Hermes runtime does not guarantee `toReversed`; result ordering is preserved and covered by a compatibility regression test.
- The local ChannelMeta type adds explicit availability flags for subscriber, total-view, and upload counts; the YouTube response adapter preserves whether public statistics were withheld rather than treating missing fields as zero.
- The separate app-facing Channel Analyzer adapter bounds requests, tracks confirmed/uncertain quota usage, sends API keys in the `X-Goog-Api-Key` header, and filters unscored videos from winner/similarity insights. The upstream scoring/reporting algorithms remain independently attributed and are not replaced.
- License: ../LICENSE.tubescope

## OpenOutlier

- Source: https://github.com/theograe/open-outlier
- Pinned source commit: 84e4e1fdfe5a9b15009a958cb99d8bfecfc696ce
- Vendored original core modules: types, scoring, title tokenization/patterns, title similarity and exports.
- The existing Opportunity Radar scoring import now re-exports these original modules rather than maintaining a second local implementation.
- License: ../LICENSE.open-outlier

## youtube-scout

- Source: https://github.com/AgriciDaniel/youtube-scout
- Pinned source commit: 8edb2b66cb2da969d54ece257d0a81047f5f8c8e
- Original Python research engine copied to tools/youtube-scout/scripts/scout.py, with its requirements file and MIT license.
- This is a desktop/CLI companion. It uses Python and openpyxl (with optional yt-dlp/Whisper); it is not misrepresented as executing inside the Expo Android runtime. The Android app's equivalent discovery path remains native TypeScript.

All original license notices are preserved in the adjacent files. Third-party source is kept separate from MOHSEN SCOUT's adapters and presentation layer.
