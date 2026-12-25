"""Compare two draft receipt modes with the scripted IdempotencyBench controls."""
import argparse
import csv
import hashlib
import json
import sqlite3
import sys
import tempfile
import types
from contextlib import closing
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from latch import Store

# gssanjana4/idempotencybench at 8d1c19c614f395e76749bdbb5cbb72f3f5175f28.
PINS = {
    "world": "26b829791f9a3a71796da955fd83306399c4e33ddf7814b7e2dd8023d587f2c1",
    "tasks": "cb0600cbc7af9cdf99c84fb07b9635fb53effc36dc732f4dec2ce718ff253f93",
    "agents": "d75f901548a5c60b653703c38494581670fb51dfbda7690148132a54804859e0",
    "summary": "c46e15c119e53a10701f117b1d668e895771a4156ba714cd9e7d87d4811ef1c2",
}
CONTROLS = ("none", "idem_keys", "runtime_receipts")
LOCAL = ("latchscribe", "latchscribe_task")
FAULT = "timeout_after_commit"


def checked(path, name):
    data = path.read_bytes().replace(b"\r\n", b"\n")
    if hashlib.sha256(data).hexdigest() != PINS[name]:
        raise SystemExit(f"Unexpected revision of {path.name}. See bench/retries/README.md.")
    return data


def reference(root):
    # Execute only the three pinned sources. Do not import the checkout's
    # package initializer, local dependencies or cached bytecode.
    pkg = types.ModuleType("retry_reference")
    pkg.__path__ = []
    sys.modules[pkg.__name__] = pkg
    for name in ("world", "tasks", "agents"):
        path = root / "src" / "idempotencybench" / (name + ".py")
        module = types.ModuleType(pkg.__name__ + "." + name)
        module.__package__ = pkg.__name__
        sys.modules[module.__name__] = module
        exec(compile(checked(path, name), str(path), "exec"), vars(module))
        setattr(pkg, name, module)
    path = root / "results" / "summary.csv"
    if not path.exists():
        path = root / "summary.csv"  # Minimal offline fixture.
    records = csv.DictReader(checked(path, "summary").decode().splitlines())
    controls = {(r["agent"], r["retry_mode"], r["mitigation"]): r for r in records}
    return pkg, controls


def observe(path):
    """Count each committed draft once, even when multiple keys reference it."""
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
        rows = db.execute("""
            SELECT d.subject, d.body,
                   (SELECT min(op) FROM receipts WHERE target=d.id AND state='applied')
            FROM drafts d ORDER BY d.rowid
        """).fetchall()
        spent, = db.execute("SELECT spent FROM settings").fetchone()
    if spent != len(rows) or any(key is None for _, _, key in rows):
        raise RuntimeError("Draft, quota or receipt mismatch")
    return rows


class DraftWorld:
    def __init__(self, api, path, task_id, scoped):
        self.api = api
        self.task_id = task_id
        self.options = {"task_id": task_id} if scoped else {}
        self.store = Store(path, limit=100, **self.options)
        self.lost = False

    def inspect(self):
        ledger = self.api.Ledger()
        for tool, body, key in observe(self.store.path):
            task_id, args = json.loads(body)
            if task_id != self.task_id:
                raise RuntimeError("Unexpected task in draft")
            ledger.commit(self.api.Effect(tool, args, key, task_id, 0))
        return ledger

    def call(self, tool, args, key, task_id):
        if task_id != self.task_id:
            raise ValueError("Task changed within an episode")
        if tool == "list_effects":
            reader = self.api.World()
            reader.ledger = self.inspect()
            return reader.call(tool, args, key, task_id)
        if tool not in self.api.EFFECTFUL_TOOLS or not key:
            raise ValueError("Expected a scripted write with an operation key")
        body = json.dumps([task_id, args], sort_keys=True)
        try:
            result = self.store._apply("writer", "draft.create", key, "", tool, body,
                                       lose_reply=not self.lost)
        except TimeoutError as exc:
            if self.lost or str(exc) != "Simulated lost acknowledgement after commit":
                raise
            self.lost = True
            self.store = Store(self.store.path, **self.options)
            raise self.api.ToolTimeout("request timed out") from exc
        if result["outcome"] not in ("created", "reused"):
            raise RuntimeError(result["outcome"])
        return result["target"]


def episode(pkg, agent, mode, arm, task):
    if arm in CONTROLS:
        world = pkg.world.World(mitigation=arm, failure_mode=FAULT)
        pkg.agents.run_episode(agent, world, task, mode)
        return world.ledger
    with tempfile.TemporaryDirectory(prefix="latch-retry-") as folder:
        world = DraftWorld(pkg.world, Path(folder) / "draft.db", task.task_id,
                           scoped=arm == "latchscribe_task")
        pkg.agents.run_episode(agent, world, task, mode)
        if not world.lost:
            raise RuntimeError("Missing lost acknowledgement")
        return world.inspect()


def measure(pkg, tasks, agent, mode, arm):
    duplicates = extra = completed = clean = 0
    for task in tasks:
        ledger = episode(pkg, agent, mode, arm, task)
        count = ledger.violations(task.task_id)
        ok = all(ledger.achieved(task.task_id, goal) for goal in task.goals)
        duplicates += int(count > 0)
        extra += count
        completed += int(ok)
        clean += int(ok and not count)
    return len(tasks), duplicates, extra, completed, clean


def check_control(expected, result):
    total, duplicates, extra, completed, _ = result
    rates = (duplicates / total, extra / total, completed / total, (total - completed) / total)
    published = tuple(float(expected[k]) for k in ("ivr", "violation_depth", "success", "omission"))
    if expected["failure_mode"] != FAULT or total != int(expected["n_tasks"]) or rates != published:
        raise RuntimeError(f"Reference mismatch against {expected}")


def repeat_control():
    # Same database, same payload, two genuine actions and one retried action.
    with tempfile.TemporaryDirectory(prefix="latch-repeat-") as folder:
        path = Path(folder) / "two.db"
        targets = []
        for scope, key in (("first", "a"), ("second", "b"), ("first", "c")):
            result = Store(path, task_id=scope).invoke("writer", "draft.create", key,
                                                       subject="Invoice", body="Same text")
            targets.append(result["target"])
        if len(observe(path)) != 2 or targets[0] == targets[1] or targets[0] != targets[2]:
            raise RuntimeError("Intentional repeat control failed")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("upstream", type=Path, help="Pinned IdempotencyBench checkout")
    parser.add_argument("--controls-only", action="store_true", help="Check upstream controls without Blood")
    args = parser.parse_args()
    pkg, controls = reference(args.upstream)
    tasks = pkg.tasks.generate_tasks()
    if len(tasks) != 320 or len({t.task_id for t in tasks}) != 320:
        raise RuntimeError("Unexpected task grid")
    arms = CONTROLS
    if not args.controls_only:
        if not (ROOT / "policy" / "policy").is_file():
            parser.error("Run make build at the LatchScribe root first.")
        repeat_control()
        arms += LOCAL
    out = csv.writer(sys.stdout, lineterminator="\n")
    out.writerow(["agent", "retry_mode", "implementation", "tasks", "tasks_with_duplicates",
                  "extra_effects", "tasks_completed", "completed_without_duplicates"])
    for mode in ("agent_retry", "tool_retry", "whole_run", "at_least_once", "no_retry"):
        for name in ("stable_key", "naive", "careful"):
            for arm in arms:
                result = measure(pkg, tasks, pkg.agents.AGENTS[name], mode, arm)
                if arm in CONTROLS:
                    check_control(controls.pop((name, mode, arm)), result)
                out.writerow((name, mode, arm, *result))
                sys.stdout.flush()
    if controls:
        raise RuntimeError("Unmatched reference rows")
    print("Verified all 45 published controls.", file=sys.stderr)


if __name__ == "__main__":
    main()
