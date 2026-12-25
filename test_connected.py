"""Regression coverage for a scoped SQLite connection and the local stdio option."""
import json
import sqlite3
import subprocess
import sys
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from contextlib import nullcontext
from pathlib import Path
from unittest.mock import patch

import latch
from test_mcp import ROOT, INIT, DRAFT, call, notify, rpc


def create(store, key, body="Text"):
    return store.invoke("writer", "draft.create", key, subject="Notes", body=body)


class ConnectedStore(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "local.db"
        self.store = latch.Store(self.path, limit=1, task_id="a")

    def test_private_handle_reused_then_closed_even_on_exception(self):
        with self.assertRaisesRegex(ValueError, "end session"):
            with self.store.connected() as store:
                with store.transaction() as db:
                    for name, expected in (("trusted_schema", 0), ("secure_delete", 1), ("synchronous", 2)):
                        self.assertEqual(db.execute("PRAGMA " + name).fetchone(), (expected,))
                    self.assertTrue(db.in_transaction)
                self.assertFalse(db.in_transaction)
                with store.transaction() as again:
                    self.assertIs(again, db)
                raise ValueError("end session")
        with self.assertRaises(sqlite3.ProgrammingError):
            db.execute("SELECT 1")
        with self.store.connected(), self.store.transaction() as reopened:
            self.assertIsNot(reopened, db)
        with self.assertRaises(sqlite3.ProgrammingError):
            reopened.execute("SELECT 1")

    def test_two_owners_cannot_enter_while_opening(self):
        opening, resume = threading.Event(), threading.Event()
        original = self.store._open

        def paused_open():
            if not opening.is_set():
                opening.set()
                self.assertTrue(resume.wait(timeout=5))
            return original()

        def owner():
            with self.store.connected():
                return self.store.status()["spent"]

        with ThreadPoolExecutor(1) as pool, patch.object(self.store, "_open", paused_open):
            first = pool.submit(owner)
            try:
                self.assertTrue(opening.wait(timeout=5))
                with self.assertRaises(RuntimeError):
                    owner()
            finally:
                resume.set()
            self.assertEqual(first.result(timeout=5), 0)

    def test_owner_and_nested_guards(self):
        with self.store.connected():
            with self.assertRaises(RuntimeError), self.store.connected():
                self.fail("Nested connection")
            with self.store.transaction(), self.assertRaises(RuntimeError):
                self.store.status()
            with ThreadPoolExecutor(1) as pool, self.assertRaises(RuntimeError):
                pool.submit(self.store.status).result(timeout=3)
            with patch("latch.os.getpid", return_value=-1), self.assertRaises(RuntimeError):
                self.store.status()
            self.assertEqual(self.store.status()["spent"], 0)

    def test_replacement_and_symlink_rejected(self):
        original = self.path.with_name("original.db")
        with self.store.connected():
            self.path.rename(original)
            self.path.symlink_to(original)
            with self.assertRaises(RuntimeError):
                self.store.status()
            self.path.unlink()
            latch.Store(self.path, limit=2)
            with self.assertRaises(RuntimeError):
                self.store.status()
        self.assertEqual(latch.Store(original).status()["limit"], 1)
        self.assertEqual(latch.Store(self.path).status()["limit"], 2)

    def test_permissions_checked_before_use_and_commit(self):
        with self.store.connected():
            for mode in (0o640, 0o400, 0o200):
                with self.subTest(mode=oct(mode)):
                    try:
                        with self.assertRaises(RuntimeError), self.store.transaction() as db:
                            db.execute("UPDATE settings SET spent=1")
                            self.path.chmod(mode)
                        self.assertFalse(db.in_transaction)
                        with self.assertRaises(RuntimeError):
                            self.store.status()
                    finally:
                        self.path.chmod(0o600)
                    self.assertEqual(latch.Store(self.path).status()["spent"], 0)

    @unittest.skipUnless(latch.BINARY.is_file(), "Build the policy first")
    def test_trace_parity_and_immediate_visibility_to_another_host(self):
        def run(path, reuse):
            s = latch.Store(path, limit=1, task_id="a")
            with s.connected() if reuse else nullcontext():
                self.assertEqual(create(s, "first")["outcome"], "created")
                other = latch.Store(path, task_id="a")
                self.assertEqual(other.status()["spent"], 1)
                self.assertEqual(create(other, "fresh")["outcome"], "reused")
                self.assertEqual(create(s, "fresh", "Edited")["reason"], "idempotency_conflict")
                self.assertEqual(create(s, "extra", "New")["reason"], "budget_exceeded")
                self.assertEqual(s.invoke("writer", "draft.delete", "erase", "d-001")["decision"], "pending")
                self.assertEqual(other.approve("erase", "d-001")["outcome"], "deleted")
                self.assertEqual(create(s, "late")["target"], "d-001")
                self.assertEqual(s.status()["drafts"], [])
                return s.trace()
        baseline = run(self.path.with_name("default.db"), False)
        self.assertEqual(run(self.path, True), baseline)
        self.assertEqual(latch.replay(baseline)["spent"], 1)

    @unittest.skipUnless(latch.BINARY.is_file(), "Build the policy first")
    def test_journal_abort_rolls_back_all_tables_and_next_call_commits(self):
        with self.store.connected() as store:
            with store.transaction() as db:
                db.execute("CREATE TEMP TRIGGER abort_log BEFORE INSERT ON journal "
                           "BEGIN SELECT RAISE(ABORT,'test'); END")
            with self.assertRaises(sqlite3.IntegrityError):
                create(store, "first")
            with store.transaction() as db:
                for table in ("journal", "drafts", "receipts", "task_attempts"):
                    self.assertEqual(db.execute("SELECT count(*) FROM " + table).fetchone(), (0,))
                self.assertEqual(db.execute("SELECT spent FROM settings").fetchone(), (0,))
                db.execute("DROP TRIGGER abort_log")
            self.assertEqual(create(store, "first", "Changed")["outcome"], "created")
            self.assertEqual(latch.Store(self.path).status()["spent"], 1)

    @unittest.skipUnless(latch.BINARY.is_file(), "Build the policy first")
    def test_task_and_database_isolation(self):
        b = latch.Store(self.path, task_id="b")
        separate = latch.Store(self.path.with_name("other.db"), task_id="a")
        with self.store.connected(), b.connected(), separate.connected():
            self.assertEqual(create(self.store, "same")["outcome"], "created")
            self.assertEqual(create(b, "same")["reason"], "budget_exceeded")
            self.assertEqual(create(separate, "same")["outcome"], "created")
            self.assertEqual(create(self.store, "fresh")["outcome"], "reused")

    @unittest.skipUnless(latch.BINARY.is_file(), "Build the policy first")
    def test_stdio_bridge_role_task_quota_and_retry_across_restarts(self):
        def run(options, *requests):
            messages = [rpc("initialize", INIT, rid=1), notify("notifications/initialized")]
            messages.extend(dict(req, id=n) for n, req in enumerate(requests, 2))
            wire = "".join(json.dumps(m) + "\n" for m in messages)
            command = [sys.executable, "-IB", str(ROOT / "mcp_stdio.py"), "--db", str(self.path),
                       "--reuse-db", *options]
            lines = subprocess.check_output(command, input=wire, text=True, timeout=15).splitlines()
            self.assertEqual(len(lines), len(requests) + 1)
            return [json.loads(line) for line in lines[1:]]

        def event(reply):
            return json.loads(reply["result"]["content"][0]["text"])

        writer = ["--agent", "writer", "--task-id", "a"]
        create_call = call("draft_create", **DRAFT)
        self.assertEqual(run([], create_call)[0]["error"]["code"], -32602)
        first, retry, over, forged = run(
            writer + ["--policy-session"], create_call, call("draft_create", **dict(DRAFT, key="new")),
            call("draft_create", **dict(DRAFT, key="extra", body="New")),
            call("draft_create", **DRAFT, task_id="b"))
        self.assertEqual(event(first)["outcome"], "created")
        self.assertEqual(event(retry)["outcome"], "reused")
        self.assertEqual(event(over)["reason"], "budget_exceeded")
        self.assertTrue(forged["result"]["isError"])
        late = event(run(writer, call("draft_create", **dict(DRAFT, key="again")))[0])
        self.assertEqual((late["outcome"], late["target"]), ("reused", event(first)["target"]))
        self.assertEqual(self.store.status()["spent"], 1)
