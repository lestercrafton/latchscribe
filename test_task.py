"""Host-selected retry scopes, with real SQLite transactions and Blood verdicts."""
import json
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import latch
from test_mcp import ROOT, INIT, DRAFT, rpc, notify, call


class TaskReceipts(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.path = Path(tmp.name) / "task.db"
        self.s = latch.Store(self.path, limit=4, task_id="first")

    @staticmethod
    def create(store, key, body="Details"):
        return store.invoke("writer", "draft.create", key, subject="Summary", body=body)

    def test_timeout_and_restart_at_limit_replay_and_deletion(self):
        store = latch.Store(self.path.with_name("single.db"), limit=1, task_id="opaque-task")
        with self.assertRaises(TimeoutError):
            store._apply("writer","draft.create","a","","Summary","Details",lose_reply=True)
        s = latch.Store(store.path, task_id="opaque-task")
        r = self.create(s, "fresh")
        self.assertEqual((r["outcome"], r["key"], r["target"]), ("reused","fresh","d-001"))
        self.assertEqual(self.create(s, "fresh", "edited")["reason"], "idempotency_conflict")
        self.assertEqual(self.create(s, "b", "edited")["reason"], "budget_exceeded")
        self.assertEqual(s.invoke("writer","draft.delete","x","d-001")["decision"], "pending")
        self.assertEqual(latch.Store(s.path).approve("x","d-001")["outcome"], "deleted")
        self.assertEqual(self.create(s, "x", "changed")["reason"], "idempotency_conflict")
        self.assertEqual(s.invoke("writer","draft.delete","x","d-001")["outcome"], "reused")
        self.assertEqual(self.create(s, "late")["target"], "d-001")
        self.assertEqual((s.status()["spent"], s.status()["drafts"]), (1, []))
        trace = s.trace()
        self.assertNotIn("opaque-task", json.dumps(trace))
        self.assertNotIn("Details", json.dumps(trace))
        self.assertNotIn("task:", json.dumps(trace))
        self.assertEqual(latch.replay(trace), dict(matched=9, drafts=0, spent=1, live_writes=0))

    def test_different_tasks_and_payloads_stay_distinct(self):
        other = latch.Store(self.path, task_id="second")
        self.assertEqual(self.create(self.s,"a")["target"], "d-001")
        self.assertEqual(self.create(other,"a")["target"], "d-002")
        self.assertEqual(self.create(self.s,"b","details")["target"], "d-003")
        self.assertEqual(self.create(self.s,"c")["target"], "d-001")
        self.assertEqual(self.create(self.s,"c","details")["reason"], "idempotency_conflict")
        self.assertEqual(self.s.invoke("writer","draft.delete","c","d-002")["reason"], "idempotency_conflict")
        self.assertEqual(self.s.invoke("reviewer","draft.create","a",subject="Summary",
                                      body="Details")["reason"], "agent_forbidden")
        self.assertEqual(latch.replay(self.s.trace())["spent"],3)

    def test_bad_scopes_and_mixing_modes_do_not_commit(self):
        for name in ("", 42, "bad scope", "_", "x"*65, "scope\n"):
            with self.assertRaises(ValueError):
                latch.Store(self.path, task_id=name)
        legacy = latch.Store(self.path)
        self.create(legacy,"legacy")
        with self.assertRaises(ValueError):
            self.create(self.s,"legacy")
        self.create(self.s,"scoped")
        self.create(self.s,"alias")
        for key in ("scoped","alias"):
            with self.assertRaises(ValueError):
                self.create(legacy,key)
            with self.assertRaises(ValueError):
                legacy.invoke("writer","draft.delete",key,"d-001")
        self.assertEqual(legacy.status()["spent"],2)

    def test_pending_approval_cannot_be_repurposed(self):
        self.create(self.s,"first")
        self.s.invoke("writer","draft.delete","delete","d-001")
        self.assertEqual(self.create(self.s,"delete")["reason"],"idempotency_conflict")
        self.assertEqual(self.s.approve("delete","d-001")["outcome"], "deleted")

    def test_rollback_does_not_reserve_key_or_spend(self):
        with self.s.transaction() as db:
            db.execute("CREATE TRIGGER abort_log BEFORE INSERT ON journal BEGIN SELECT RAISE(ABORT,'test'); END")
        with self.assertRaises(sqlite3.IntegrityError):
            self.create(self.s,"a")
        with self.s.transaction() as db:
            db.execute("DROP TRIGGER abort_log")
            for table in ("drafts","task_attempts","receipts","journal"):
                self.assertEqual(db.execute("SELECT count(*) FROM "+table).fetchone()[0],0)
        self.assertEqual(self.s.status()["spent"],0)
        self.assertEqual(self.create(self.s,"a","edited")["target"], "d-001")

    def test_parallel_fresh_keys_have_one_effect(self):
        def attempt(i):
            return self.create(latch.Store(self.path, task_id="first"), "key-"+str(i))
        with ThreadPoolExecutor(max_workers=8) as pool:
            events=list(pool.map(attempt,range(24)))
        self.assertEqual({e["target"] for e in events},{"d-001"})
        self.assertEqual(sum(e["outcome"]=="created" for e in events),1)
        self.assertEqual(sum(e["outcome"]=="reused" for e in events),23)
        self.assertEqual(self.s.status()["spent"],1)
        self.assertEqual(latch.replay(self.s.trace())["spent"],1)

    def test_missing_and_ambiguous_receipts_fail_closed(self):
        self.create(self.s, "a")
        with self.s.transaction() as db:
            receipt = db.execute("SELECT * FROM receipts").fetchone()
            db.execute("DELETE FROM receipts")
        for k in ("a", "b"):
            with self.assertRaisesRegex(RuntimeError, "task receipts"):
                self.create(self.s, k)
        with self.s.transaction() as db:
            db.execute("INSERT INTO receipts VALUES (?,?,?,?,?)", receipt)
            db.execute("""INSERT INTO task_attempts SELECT actor,task,'other',digest,'task:other'
                          FROM task_attempts WHERE attempt='a'""")
        with self.assertRaisesRegex(RuntimeError, "task receipts"):
            self.create(self.s, "a")
        self.assertEqual((self.s.status()["spent"], len(self.s.status()["events"])), (1, 1))

    def test_plans_require_explicit_steps_and_the_original_order(self):
        first = dict(key="a", subject="Ticket", body="Check the schedule")
        second = dict(key="b", subject="Confirmation", body="Schedule checked")
        for bad in ([], [first, first], [first, dict(second, key="a")],
                    [first, dict(second, approved=True)], [first, dict(second, body="")]):
            with self.assertRaises(ValueError):
                self.s.create_plan(bad)
        with self.assertRaises(ValueError):
            latch.Store(self.path).create_plan([first, second])
        self.assertEqual(self.s.status()["spent"], 0)
        ids = self.s.create_plan([first, second])
        self.assertEqual(ids, ["d-001", "d-002"])
        reopened = latch.Store(self.path, task_id="first")
        self.assertEqual(reopened.create_plan([dict(first, key="x"),dict(second, key="y")]), ids)
        for changed in ([second, first], [first, dict(second, body="Edited")], [first]):
            with self.assertRaises(ValueError):
                reopened.create_plan(changed)
        self.assertEqual(reopened.status()["spent"], 2)

    def test_plan_recovers_lost_first_reply_and_stops_at_deleted_step(self):
        from unittest.mock import patch
        steps = [dict(key=k, subject=k, body="Details") for k in ("one","two")]
        apply = self.s._apply
        seen = []
        def lose_once(*args, **kwargs):
            seen.append(args[2])
            return apply(*args, **kwargs, lose_reply=len(seen) == 1)
        with patch.object(self.s, "_apply", side_effect=lose_once):
            self.assertEqual(self.s.create_plan(steps), ["d-001","d-002"])
        self.assertEqual(seen, ["one","one","two"])
        self.assertEqual(latch.replay(self.s.trace())["spent"], 2)
        self.s.invoke("writer","draft.delete","delete","d-001")
        self.s.approve("delete","d-001")
        with self.assertRaisesRegex(RuntimeError, "missing or changed"):
            self.s.create_plan(steps)
        self.assertEqual(self.s.status()["spent"], 2)
        self.assertEqual(len(self.s.status()["drafts"]), 1)

    def test_plan_does_not_bypass_the_budget(self):
        store = latch.Store(self.path.with_name("partial.db"), limit=1, task_id="case")
        steps = [dict(key=k, subject=k, body="Details") for k in ("a","b","c")]
        with self.assertRaisesRegex(RuntimeError, "step 2: budget_exceeded"):
            store.create_plan(steps)
        self.assertEqual(store.status()["spent"], 1)
        self.assertEqual([e["outcome"] for e in store.status()["events"]], ["created","blocked"])

    def test_cli_and_mcp_share_host_scope_across_processes(self):
        args=[sys.executable,"-IB",str(ROOT/"latch.py"),"--db",str(self.path),
              "create","first-key","--task-id","first"]
        cli=subprocess.run(args,input=DRAFT["subject"]+"\n"+DRAFT["body"],text=True,
                           capture_output=True,check=True,timeout=20)
        self.assertEqual(json.loads(cli.stdout)["outcome"],"created")
        def send(scope, key, **fields):
            calls=[rpc("initialize",INIT,rid=1),notify("notifications/initialized"),
                   call("draft_create",**{**DRAFT,"key":key,**fields})]
            cmd=[sys.executable,"-IB",str(ROOT/"mcp_stdio.py"),"--db",str(self.path),
                 "--agent","writer","--task-id",scope]
            proc=subprocess.run(cmd,input="".join(json.dumps(r)+"\n" for r in calls),
                                text=True,capture_output=True,check=True,timeout=20)
            return json.loads(proc.stdout.splitlines()[-1])["result"]
        def response(scope,key):
            return json.loads(send(scope,key)["content"][0]["text"])
        self.assertEqual(response("first","fresh")["outcome"],"reused")
        self.assertTrue(send("first","attempt",task_id="second")["isError"])
        self.assertEqual(response("second","fresh")["target"],"d-002")
        self.assertEqual(self.s.status()["spent"],2)


if __name__ == "__main__":
    unittest.main()
