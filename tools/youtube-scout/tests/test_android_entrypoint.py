from __future__ import annotations

import importlib.util
import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "scout.py"
SPEC = importlib.util.spec_from_file_location("youtube_scout_engine", SCRIPT)
if SPEC is None or SPEC.loader is None:
    raise RuntimeError(f"Could not load Python Scout source: {SCRIPT}")
scout = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = scout
SPEC.loader.exec_module(scout)


class AndroidEntryPointTests(unittest.TestCase):
    def test_android_scan_uses_the_python_pipeline_and_writes_an_xlsx(self) -> None:
        video = {
            "id": "vid00000001",
            "snippet": {
                "title": "James Webb finds a new galaxy",
                "description": "A test description for bilingual translation.",
                "channelId": "UC1234567890123456789012",
                "channelTitle": "NASA",
                "publishedAt": "2026-12-01T10:00:00Z",
                "categoryId": "28",
                "tags": ["NASA", "space"],
                "thumbnails": {
                    "high": {"url": "https://i.ytimg.com/vi/vid00000001/hqdefault.jpg"}
                },
            },
            "statistics": {"viewCount": "1200", "likeCount": "80", "commentCount": "9"},
            "contentDetails": {"duration": "PT5M", "definition": "hd", "caption": "true"},
        }

        def fake_search(topic, max_results, since, length, api_key, quota):
            quota.searches += 1
            return ["vid00000001"]

        def fake_videos(ids, api_key, quota):
            quota.units += 1
            return [video]

        def fake_channels(channel_ids, api_key, quota):
            quota.units += 1
            return {}

        def fake_categories(api_key, quota):
            quota.units += 1
            return {"28": "Science"}

        with tempfile.TemporaryDirectory() as output:
            with (
                patch.object(scout, "search_ids", side_effect=fake_search) as search,
                patch.object(scout, "fetch_videos", side_effect=fake_videos) as fetch_videos,
                patch.object(scout, "fetch_channels", side_effect=fake_channels) as fetch_channels,
                patch.object(scout, "fetch_categories", side_effect=fake_categories) as fetch_categories,
            ):
                raw = scout.run_for_android(
                    "space science", "test-api-key", 50, "week", "any", "breakout", output
                )

            result = json.loads(raw)
            self.assertTrue(result["ok"])
            self.assertEqual(len(result["rows"]), 1)
            self.assertEqual(result["rows"][0]["Description"], "A test description for bilingual translation.")
            self.assertEqual(result["quota"]["searchCalls"], 1)
            self.assertEqual(result["quota"]["generalUnits"], 3)
            workbook = Path(output) / result["workbookFileName"]
            self.assertTrue(workbook.is_file())

            from openpyxl import load_workbook
            book = load_workbook(workbook, read_only=True)
            try:
                self.assertIn("Videos", book.sheetnames)
                self.assertIn("Channels", book.sheetnames)
                self.assertIn("Summary", book.sheetnames)
            finally:
                book.close()

            search.assert_called_once()
            fetch_videos.assert_called_once()
            fetch_channels.assert_called_once()
            fetch_categories.assert_called_once()

    def test_android_scan_rejects_missing_api_key_without_network_calls(self) -> None:
        with patch.object(scout, "search_ids") as search:
            result = json.loads(
                scout.run_for_android("space science", "", 50, "week", "any", "breakout", ".")
            )
        self.assertFalse(result["ok"])
        self.assertIn("API v3 key", result["error"])
        self.assertEqual(result["quota"]["searchCalls"], 0)
        search.assert_not_called()

    def test_android_scan_returns_an_empty_success_without_creating_a_workbook(self) -> None:
        def fake_search(topic, max_results, since, length, api_key, quota):
            quota.searches += 1
            return []

        with tempfile.TemporaryDirectory() as output:
            with patch.object(scout, "search_ids", side_effect=fake_search) as search:
                result = json.loads(
                    scout.run_for_android("space science", "test-api-key", 50, "week", "any", "breakout", output)
                )
            self.assertTrue(result["ok"])
            self.assertEqual(result["rows"], [])
            self.assertIsNone(result["workbookFileName"])
            self.assertEqual(result["quota"]["searchCalls"], 1)
            self.assertEqual(list(Path(output).iterdir()), [])
            search.assert_called_once()

    def test_android_scan_honors_cancel_flag_before_network_calls(self) -> None:
        class FakeChaquopyAtomicBoolean:
            # Chaquopy proxies implement __call__ on every Java object, making
            # callable(obj) True even when calling obj() raises TypeError.
            def __call__(self):
                raise TypeError("AtomicBoolean is not callable because it implements no functional interfaces")

            def get(self) -> bool:
                return True

        with patch.object(scout, "search_ids") as search:
            result = json.loads(
                scout.run_for_android(
                    "space science", "test-api-key", 50, "week", "any", "breakout", ".",
                    cancel_flag=FakeChaquopyAtomicBoolean(),
                )
            )
        self.assertFalse(result["ok"])
        self.assertIn("cancelled", result["error"].lower())
        self.assertEqual(result["quota"]["searchCalls"], 0)
        search.assert_not_called()

    def test_android_scan_returns_quota_on_unexpected_exception(self) -> None:
        def fake_search_ids(_topic, _max_results, _since, _length, _api_key, quota, **_kwargs):
            quota.searches += 1
            return ["vid-err-1"]

        with (
            patch.object(scout, "search_ids", side_effect=fake_search_ids),
            patch.object(scout, "fetch_videos", side_effect=RuntimeError("unexpected parser crash")),
        ):
            result = json.loads(
                scout.run_for_android(
                    "space science", "test-api-key", 50, "week", "any", "breakout", "."
                )
            )
        self.assertFalse(result["ok"])
        self.assertIn("unexpected parser crash", result["error"])
        self.assertEqual(result["quota"]["searchCalls"], 1)

    def test_yt_get_charges_quota_on_http_error_response(self) -> None:
        import io
        import urllib.error

        quota = scout.Quota()
        http_err = urllib.error.HTTPError(
            url="https://www.googleapis.com/youtube/v3/channels",
            code=403,
            msg="Forbidden",
            hdrs=None,
            fp=io.BytesIO(b'{"error":{"errors":[{"reason":"quotaExceeded","message":"Quota exceeded"}]}}'),
        )
        with patch.object(scout.urllib.request, "urlopen", side_effect=http_err):
            with self.assertRaises(scout.ScoutError):
                scout.fetch_channels(["UC1234567890123456789012"], "test-api-key", quota)
        self.assertEqual(quota.units, 1)

    def test_android_scan_emits_structured_error_codes(self) -> None:
        no_key = json.loads(
            scout.run_for_android("space science", "", 50, "week", "any", "breakout", ".")
        )
        self.assertEqual(no_key["errorCode"], "NO_KEY")

        with patch.object(
            scout, "search_ids", side_effect=scout.ScoutError("YouTube rejected the API key", code=scout.EXIT_BAD_KEY)
        ):
            bad_key = json.loads(
                scout.run_for_android("space science", "bad-key", 50, "hour", "any", "breakout", ".")
            )
        self.assertFalse(bad_key["ok"])
        self.assertEqual(bad_key["errorCode"], "BAD_KEY")

        with patch.object(
            scout, "search_ids", side_effect=scout.ScoutError("Quota exhausted", code=scout.EXIT_QUOTA)
        ):
            quota_err = json.loads(
                scout.run_for_android("space science", "valid-key", 50, "week", "any", "breakout", ".")
            )
        self.assertFalse(quota_err["ok"])
        self.assertEqual(quota_err["errorCode"], "QUOTA")

    def test_save_writes_atomically_via_temp_file_and_cleans_up_temp(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            target = Path(tmpdir) / "report.xlsx"
            target.write_bytes(b"existing-valid-workbook")
            seen_save_paths: list[Path] = []

            class FakeWorkbook:
                def save(self, out_path: Path) -> None:
                    seen_save_paths.append(Path(out_path))
                    Path(out_path).write_bytes(b"new-atomic-workbook")

            scout._save(FakeWorkbook(), target)
            self.assertEqual(len(seen_save_paths), 1)
            self.assertNotEqual(seen_save_paths[0], target)
            self.assertTrue(seen_save_paths[0].name.endswith(".tmp"))
            self.assertEqual(target.read_bytes(), b"new-atomic-workbook")
            self.assertEqual(list(Path(tmpdir).glob("*.tmp")), [])

    def test_save_preserves_original_and_unlinks_temp_on_write_failure(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            target = Path(tmpdir) / "report.xlsx"
            target.write_bytes(b"original-intact")

            class FailingWorkbook:
                def save(self, out_path: Path) -> None:
                    Path(out_path).write_bytes(b"partial-corrupt")
                    raise OSError("disk full")

            with self.assertRaises(scout.ScoutError):
                scout._save(FailingWorkbook(), target)

            self.assertEqual(target.read_bytes(), b"original-intact")
            self.assertEqual(list(Path(tmpdir).glob("*.tmp")), [])

    def test_yt_get_uses_header_key_and_redacts_secret_from_network_errors(self) -> None:
        import urllib.error

        seen_requests: list[object] = []

        def fake_urlopen(req, timeout=None):
            seen_requests.append(req)
            raise urllib.error.URLError("dial failed for secret-test-key-999")

        with patch.object(scout.urllib.request, "urlopen", side_effect=fake_urlopen):
            with self.assertRaises(scout.ScoutError) as ctx:
                scout.yt_get(
                    "search",
                    {"part": "snippet", "q": "space"},
                    "secret-test-key-999",
                    retries=0,
                )

        self.assertEqual(len(seen_requests), 1)
        req = seen_requests[0]
        self.assertNotIn("key=", req.full_url)
        headers = {k.lower(): v for k, v in req.header_items()}
        self.assertEqual(headers.get("x-goog-api-key"), "secret-test-key-999")
        self.assertNotIn("secret-test-key-999", str(ctx.exception))
        self.assertIn("[REDACTED]", str(ctx.exception))

    def test_redact_secret_skips_short_strings(self) -> None:
        self.assertEqual(
            scout._redact_secret("YouTube rejected the API key.", "k"),
            "YouTube rejected the API key.",
        )
        self.assertEqual(
            scout._redact_secret("Failed for AIzaSyTestKey123", "AIzaSyTestKey123"),
            "Failed for [REDACTED]",
        )

    def test_upcoming_livestream_is_classified_as_live_not_short(self) -> None:
        upcoming = {
            "id": "up00000001",
            "snippet": {
                "title": "Upcoming Launch Broadcast",
                "description": "",
                "channelId": "UC1234567890123456789012",
                "channelTitle": "NASA",
                "publishedAt": "2026-12-19T10:00:00Z",
                "liveBroadcastContent": "upcoming",
            },
            "statistics": {},
            "contentDetails": {"duration": "P0D"},
        }
        rows = scout.build_rows([upcoming], {})
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["Format"], "Live")
        self.assertEqual(rows[0]["Live"], "upcoming")


if __name__ == "__main__":
    unittest.main()
