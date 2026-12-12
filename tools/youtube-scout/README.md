# youtube-scout (upstream desktop companion)

This directory contains the original MIT-licensed Python CLI engine from https://github.com/AgriciDaniel/youtube-scout, pinned at commit `8edb2b66cb2da969d54ece257d0a81047f5f8c8e`.

Run it with Python 3.10+ on a desktop environment. Install `requirements.txt`, set `YOUTUBE_API_KEY`, then execute `python scripts/scout.py <topic>` (see the upstream README for the full supported flags and optional yt-dlp/Whisper setup).

This script is kept as a standalone desktop tool; it is not called from the Expo/Android application because that runtime does not include Python or openpyxl.
