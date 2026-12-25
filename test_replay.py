"""Decision replay uses current Blood, no SQLite or remote calls."""
import json
import tempfile
import unittest
from copy import deepcopy
from pathlib import Path
from unittest.mock import patch

import latch


class ReplayTests(unittest.TestCase):
    def setUp(self):
        self.example = json.loads((Path(__file__).parent / "example.json").read_text())

    def test_stable_demo_and_replay_without_store(self):
        trace, result = latch.demo()
        self.assertEqual(self.example, trace)
        with patch("latch.sqlite3.connect", side_effect=AssertionError("replay opened a DB")):
            self.assertEqual(latch.replay(trace), result)
        self.assertEqual(result, {"matched": 3, "drafts": 1, "live_writes": 0, "spent": 1})

    def test_changed_retry_stops_at_first_mismatch(self):
        for field, value in (("key", "op-9"), ("seq", 3), ("agent", "reviewer"),
                             ("approved", True), ("decision", "allow"), ("reason", "anything"),
                             ("intent", "i-3"), ("target", "d-999"), ("scope", "audit"),
                             ("spent", 2), ("duplicate", 1), ("units", False), ("limit", 8)):
            trace = deepcopy(self.example)
            trace["events"][1][field] = value
            with self.assertRaisesRegex(ValueError, "event 2"):
                latch.replay(trace)

    def test_denied_send_must_stay_denied(self):
        self.example["events"][-1].update(decision="allow", outcome="sent")
        with self.assertRaisesRegex(ValueError, "event 3"):
            latch.replay(self.example)

    def test_invalid_file_and_duplicate_fields(self):
        for trace in (None, {}, {"schema": latch.SCHEMA, "events": []},
                      {"schema": latch.SCHEMA, "events": [None]}, {"schema": "v42", "events": [1]}):
            with self.assertRaises(ValueError):
                latch.replay(trace)
        with self.assertRaises(ValueError):
            json.loads('{"x":1,"x":2}', object_pairs_hook=latch.unique)
        with tempfile.TemporaryDirectory() as td:
            path = Path(td) / "demo.json"
            latch.save_trace(path, self.example)
            with self.assertRaises(FileExistsError):
                latch.save_trace(path, self.example)

    def test_repeatable_schedule_and_approval_binding(self):
        trace, stats = latch.drill(42)
        self.assertEqual((trace, stats), latch.drill(42))
        self.assertNotEqual(trace, latch.drill(7)[0])
        self.assertEqual(stats["drafts"], 1)
        approval = next(e for e in trace["events"] if e["approved"])
        approval["key"] = "op-99"
        with self.assertRaises(ValueError):
            latch.replay(trace)

    def test_trial_changes_result_of_read(self):
        outcomes = set()
        for seed in (0, 1, 2, 3, 4, 5, 6, 7, 8, 9):
            trace, stats = latch.drill(seed)
            self.assertEqual(stats, dict(matched=10, drafts=1, spent=2, live_writes=0))
            outcomes.add(next(e["outcome"] for e in trace["events"]
                              if e["action"] == "draft.read" and e["agent"] == "reviewer"))
        self.assertEqual(outcomes, {"read", "missing"})


if __name__ == "__main__":
    unittest.main()
