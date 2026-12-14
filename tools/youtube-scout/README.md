# YouTube Scout — Android and Windows

YouTube Scout is the original MIT-licensed Python research engine from AgriciDaniel/youtube-scout, pinned at commit 8edb2b66cb2da969d54ece257d0a81047f5f8c8e. Its MIT license is retained in this folder.

## Android app integration

The Android app embeds Python 3.11 using Chaquopy and includes openpyxl. Open Opportunity Radar → Python YouTube Scout to run the Python research pipeline on Android.

The Android flow uses the YouTube Data API key already stored by MOHSEN SCOUT in Android SecureStore. It runs the core topic search, video/channel metadata collection, ranking, and Excel workbook export. The generated workbook is saved in the app's private files and can be shared through Android's share sheet. No separate Python installation or API-key entry is needed on Android.

The Android build intentionally exposes only the core research pipeline. The desktop-only hooks, downloads, and transcription options depend on yt-dlp, FFmpeg and/or local Whisper models. Those optional tools are not bundled into the APK.

## Windows desktop setup

Requirements:

- Windows 10/11.
- Python 3.11 installed with the Windows py launcher.
- A YouTube Data API v3 key with the API enabled in its Google Cloud project.

From this directory, create a local .env file containing:

    YOUTUBE_API_KEY=YOUR_YOUTUBE_DATA_API_V3_KEY

Then run these commands from PowerShell:

    py -3.11 -m venv .venv
    .\.venv\Scripts\Activate.ps1
    python -m pip install -r requirements.txt
    python scripts\scout.py --help
    python scripts\scout.py "space science" --max 50 --sort views --out space-research.xlsx

The standalone CLI supports the full desktop options, including comments, hooks, downloads, and transcription where their optional dependencies are installed. The CLI loads YOUTUBE_API_KEY from the process environment or its documented local .env locations.

## Dependencies and runtime

The required workbook dependency is openpyxl>=3.1.5,<4.0.0. It is installed into the Android Python runtime by the Gradle build through requirements.txt; the same file is used for Windows setup. Python source and package versions are checked in CI. The Android app's release package targets ARM64.
