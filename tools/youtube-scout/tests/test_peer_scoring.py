from __future__ import annotations

import importlib.util
import sys
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "scout.py"
SPEC = importlib.util.spec_from_file_location("youtube_scout_peer_engine", SCRIPT)
if SPEC is None or SPEC.loader is None:
    raise RuntimeError(f"Could not load Python Scout source: {SCRIPT}")
scout = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = scout
SPEC.loader.exec_module(scout)


class PeerScoringTests(unittest.TestCase):
    def _row(self, vid: str, title: str, views: int, fmt: str, subs: int, eng: float, age: float = 2.0) -> dict:
        return {
            "Video ID": vid,
            "Title": title,
            "Views": views,
            "Format": fmt,
            "Subscribers": subs,
            "Engagement %": eng,
            "Age d": age,
            "Views/day": int(round(views / age)),
        }

    def test_short_and_long_peer_baselines_and_audience_factor(self) -> None:
        rows = [
            self._row("s1", "Rocket clip", 200_000, "Short", 50_000, 4.0),
            self._row("s2", "Booster catch", 200_000, "Short", 50_000, 4.0),
            self._row("s3", "Orbit burn", 180_000, "Short", 50_000, 4.0),
            self._row("s4", "Mars reel", 220_000, "Short", 50_000, 4.0),
            self._row("l1", "Artemis lunar mission deep dive", 20_000, "Video", 15_000, 6.0),
            self._row("l2", "Artemis lunar mission full guide", 20_000, "Video", 2_000_000, 3.0),
            self._row("l3", "Artemis lunar mission part 1", 18_000, "Video", 100_000, 4.0),
            self._row("l4", "Artemis lunar mission part 2", 22_000, "Video", 100_000, 4.0),
        ]
        scout.apply_peer_scores(rows)
        by_id = {r["Video ID"]: r for r in rows}
        self.assertEqual(by_id["s1"]["Peer Baseline"], "short")
        self.assertEqual(by_id["l1"]["Peer Baseline"], "long")
        self.assertGreater(by_id["l1"]["Momentum Score"], by_id["l2"]["Momentum Score"])
        self.assertIn("small-ch boost", by_id["l1"]["Score Reasons"])
        self.assertIn("high eng", by_id["l1"]["Score Reasons"])
        self.assertIn("large-ch adj", by_id["l2"]["Score Reasons"])

    def test_extract_title_phrases_excludes_query_and_matches_repeated_bigrams(self) -> None:
        rows = [
            {"Title": "James Webb discovers exoplanet clouds"},
            {"Title": "James Webb exoplanet clouds analysis"},
            {"Title": "Starship launch tower catch"},
            {"Title": "SpaceX Starship launch recap"},
        ]
        phrases = scout.extract_title_phrases(rows, exclude_query="James Webb")
        joined = ", ".join(phrases)
        self.assertNotIn("james webb", joined)
        self.assertIn("exoplanet clouds (2)", joined)
        self.assertIn("starship launch (2)", joined)

    def test_owt_columns_preserved_and_new_scoring_columns_added(self) -> None:
        self.assertEqual(len(scout.OWT_COLUMNS), 16)
        self.assertEqual(scout.OWT_COLUMNS[0], "Platform")
        for col in ("Peer Baseline", "Views/Peer", "Momentum Score", "Score Reasons"):
            self.assertIn(col, scout.EXTRA_COLUMNS)
            self.assertIn(col, scout.ALL_COLUMNS)


if __name__ == "__main__":
    unittest.main()
