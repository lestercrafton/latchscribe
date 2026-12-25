"""Local extension: a trusted host receives both draft steps before the first call.

The baseline uses the original no_retry caller. The extension changes that
contract and must be reported separately from the IdempotencyBench grid.
"""
import argparse
import json
import sqlite3
import sys
import tempfile
import uuid
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
from check import ROOT, Store, episode, observe, reference


def verify(api, task, path, returned):
    # observe reads the drafts independently and checks quota and receipts.
    rows = observe(path)
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
        ids = [row[0] for row in db.execute("SELECT id FROM drafts ORDER BY rowid")]
    ledger = api.Ledger()
    for tool, body, key in rows:
        task_id, args = json.loads(body)
        ledger.commit(api.Effect(tool, args, key, task_id, 0))
    if (ids != returned or len(ids) != 2 or
            [(e.tool, e.args) for e in ledger.for_task(task.task_id)] != task.steps or
            ledger.violations(task.task_id) or
            not all(ledger.achieved(task.task_id, goal) for goal in task.goals)):
        raise RuntimeError(f"Unexpected saved plan or duplicate effect for {task.task_id}")
    return ids, rows


def recover(pkg, task, agent, path):
    steps = [dict(key=agent.key_for(task, tool, args, 0), subject=tool,
                  body=json.dumps([task.task_id, args], sort_keys=True))
             for tool, args in task.steps]
    store = Store(path, limit=100, task_id=task.task_id)
    original = Store._apply
    armed, lost = True, False

    def lose_first_reply(self, *args, **kwargs):
        nonlocal armed, lost
        if not armed:
            return original(self, *args, **kwargs)
        armed = False
        kwargs["lose_reply"] = True
        try:
            return original(self, *args, **kwargs)
        except TimeoutError as exc:
            if str(exc) != "Simulated lost acknowledgement after commit":
                raise
            rows = observe(path)
            if len(rows) != 1 or rows[0][:2] != (steps[0]["subject"], steps[0]["body"]):
                raise RuntimeError("Expected only the first draft at timeout") from exc
            lost = True
            raise

    with patch.object(Store, "_apply", lose_first_reply):
        result = store.create_plan(steps)
    if not lost:
        raise RuntimeError("First post-commit timeout did not occur")
    before = verify(pkg.world, task, path, result)
    # A fresh caller resubmits the complete plan, even for the stable-key group.
    fresh = [dict(step, key=uuid.uuid4().hex) for step in steps]
    replayed = Store(path, task_id=task.task_id).create_plan(fresh)
    if verify(pkg.world, task, path, replayed) != before:
        raise RuntimeError("Reopening and replaying changed saved effects or receipts")
    return len(before[0])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("upstream", type=Path, help="Pinned IdempotencyBench checkout")
    args = parser.parse_args()
    if not (ROOT / "policy" / "policy").is_file():
        parser.error("Run make build at the LatchScribe root first.")
    pkg, _ = reference(args.upstream)
    tasks = [t for t in pkg.tasks.generate_tasks() if t.family == "multi_step"]
    if (len(tasks) != 40 or len({t.task_id for t in tasks}) != 40 or
            any(len(t.steps) != 2 or len(t.goals) != 2 for t in tasks)):
        raise RuntimeError("Expected 40 distinct two-step tasks")
    agents = ("naive", "stable_key")
    incomplete = recovered = drafts = 0
    for name in agents:
        agent = pkg.agents.AGENTS[name]
        for task in tasks:
            baseline = episode(pkg, agent, "no_retry", "latchscribe_task", task)
            goals = [baseline.achieved(task.task_id, g) for g in task.goals]
            if goals != [True, False] or len(baseline.effects) != 1:
                raise RuntimeError(f"Unexpected no_retry baseline for {name} / {task.task_id}")
            incomplete += 1
            with tempfile.TemporaryDirectory(prefix="latch-plan-") as tmp:
                drafts += recover(pkg, task, agent, Path(tmp) / "plan.db")
            recovered += 1
    print(json.dumps(dict(experiment="local_predeclared_plan", tasks=len(tasks), agents=agents,
                          baseline_no_retry_incomplete=incomplete, plans_completed_once=recovered,
                          fresh_key_replays_unchanged=recovered, drafts=drafts,
                          extra_effects=drafts - 2 * recovered)))


if __name__ == "__main__":
    main()
