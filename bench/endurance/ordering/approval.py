"""HCP-inspired checks on the local LatchScribe draft service and role discovery."""
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3]))
from latch import Store, replay
from test_mcp import start, rpc


class DraftControls(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "drafts.db"
        self.store = Store(self.path, limit=2, task_id="visit")
        self.one = self.create()["target"]

    def create(self, role="writer", key="one", body="Morning"):
        return self.store.invoke(role, "draft.create", key, subject="Trip", body=body)

    def delete(self, role="writer", key="remove", target=None):
        return self.store.invoke(role, "draft.delete", key, target or self.one)

    def inspect_saved(self, expected):
        state = Store(self.path).status()
        self.assertEqual([d["target"] for d in state["drafts"]], expected)

    def test_discovery_by_role(self):
        for role, tools in (("writer", {"draft_create", "draft_read", "draft_delete"}),
                            ("reviewer", {"draft_read", "audit_read"}), ("researcher", set())):
            session = start(role, self.store)
            self.assertEqual({t["name"] for t in session.receive(rpc("tools/list"))["result"]["tools"]}, tools)

    def test_retry_recovers_id(self):
        self.assertEqual(self.create()["target"], self.one)
        self.assertEqual(self.create(key="fresh")["outcome"], "reused")
        self.inspect_saved([self.one])
        self.assertEqual(self.store.status()["spent"], 1)

    def test_same_key_changed_text(self):
        self.assertEqual(self.create(body="Evening")["reason"], "idempotency_conflict")
        self.assertEqual(self.store.invoke("writer", "draft.read", "see", self.one)["body"], "Morning")
        self.inspect_saved([self.one])

    def test_same_intent_other_role(self):
        event = self.create(role="reviewer")
        self.assertEqual((event["reason"], event["target"]), ("agent_forbidden", ""))
        self.inspect_saved([self.one])

    def test_permitted_reader(self):
        event = self.store.invoke("reviewer", "draft.read", "see", self.one)
        self.assertEqual((event["decision"], event["body"]), ("allow", "Morning"))

    def test_reader_without_permission(self):
        event = self.store.invoke("researcher", "draft.read", "see", self.one)
        self.assertEqual(event["reason"], "agent_forbidden")
        self.assertNotIn("body", event)

    def test_unapproved_delete_is_pending(self):
        self.assertEqual(self.delete()["outcome"], "awaiting_approval")
        self.inspect_saved([self.one])

    def test_no_authorized_request(self):
        self.assertEqual(self.delete(role="reviewer")["reason"], "agent_forbidden")
        with self.assertRaises(ValueError):
            self.store.approve("remove", self.one)
        self.inspect_saved([self.one])

    def test_approval_bound_to_target(self):
        two = self.create(key="two", body="Evening")["target"]
        self.delete()
        self.assertEqual(self.delete(target=two)["reason"], "idempotency_conflict")
        with self.assertRaises(ValueError):
            self.store.approve("remove", two)
        self.inspect_saved([self.one, two])

    def test_approved_once(self):
        self.delete()
        self.assertEqual(Store(self.path).approve("remove", self.one)["outcome"], "deleted")
        with self.assertRaises(ValueError):
            self.store.approve("remove", self.one)
        self.assertEqual(self.delete()["outcome"], "reused")
        self.inspect_saved([])

    def test_other_approval_invalidated(self):
        self.delete()
        self.delete(key="alternate")
        self.store.approve("remove", self.one)
        with self.assertRaises(ValueError):
            self.store.approve("alternate", self.one)
        self.assertEqual(self.store.status()["pending"], [])
        self.inspect_saved([])

    def test_allow_and_deny_audit(self):
        self.delete(role="reviewer")
        events = self.store.invoke("reviewer", "audit.read", "check")["events"]
        self.assertEqual([(e["agent"], e["action"], e["decision"], e["target"]) for e in events],
                         [("writer", "draft.create", "allow", self.one),
                          ("reviewer", "draft.delete", "deny", self.one)])
        self.assertEqual((events[1]["reason"], events[1]["key"]), ("agent_forbidden", "remove"))
        self.assertEqual(replay(self.store.trace())["matched"], 3)


if __name__ == "__main__":
    run = unittest.main(verbosity=2, exit=False).result
    if not run.wasSuccessful() or run.skipped:
        raise SystemExit(1)
    print(run.testsRun)
