"""Separate follow-up for escalated writes. A trusted host knows the exact plan up front."""
import csv
import sys
import tempfile
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from agent_retry import check_reference  # noqa: E402
from recovery_store import Store, arguments, check, state  # noqa: E402


class HandOff(Exception):
    """The original caller stopped. Leave the plan for another process to resume."""


def write_cases(upstream):
    with (upstream / "outputs/episode_results.csv").open(newline="") as stream:
        for row in csv.DictReader(stream):
            kind, fault = row["operation_type"], row["failure_mode"]
            if row["escalated"] == "1" and kind != "read":
                group = "basic", row["policy"], fault, kind
                task = row["scenario_id"]
                yield group, task, dict(key="first", subject=task, body=kind)

    sys.path.append(str(upstream))
    from llm_study.agents import RULES, run_rule
    from llm_study.env import episodes

    for rule in RULES:
        for row in episodes():
            result, _ = run_rule(row, rule)
            if result["outcome"] == "escalate":
                group = "ambiguous", rule, row.outcome, row.condition
                yield group, "trial", dict(key=row.key, subject=row.action, body=row.task)


def recover(path, session, fault, scope, step):
    before = fault in ("pre_execution_failure", "timeout_not_applied")
    check(before or fault in ("post_execution_timeout", "stale_observation", "timeout_applied"),
          "unexpected escalation")

    class FirstAttempt(Store):
        def invoke(self, *args, **kwargs):
            # create_plan has already bound the ordered text and task to disk.
            # A handoff stops this caller before its own retry logic can take over.
            if not before:
                first = super().invoke(*args, **kwargs)
                check(first["outcome"] == "created", "first write failed")
            raise HandOff()

    first = FirstAttempt(path, limit=3, task_id=scope, session=session)
    try:
        first.create_plan([step])
    except HandOff:
        pass
    else:
        raise RuntimeError("first call was not interrupted")

    with first.transaction() as db:
        check(db.execute("SELECT count(*) FROM task_plans WHERE task=?", (scope,)).fetchone() == (1,),
              "plan missing at handoff")
    initial = state(path)
    check(len(initial) == int(not before), "wrong initial effect count")
    expected = (step["subject"], step["body"])
    if initial:
        check(initial[0][1:] == expected, "wrong initial content")

    def resume(key):
        store = Store(path, task_id=scope, session=session)
        return store.create_plan([{**step, "key": key}])

    targets = resume("resumed")
    saved = state(path)
    check(len(targets) == 1 and saved == [(targets[0], *expected)], "unexpected final state")
    check(not initial or initial == saved, "replaced existing draft")
    check(resume("replayed") == targets and state(path) == saved, "fresh-key replay changed state")
    return dict(episodes=1, missing_before=int(not initial), committed_before=len(initial),
                completed_once=1, extra_drafts=len(saved) - 1, unchanged_replays=1)


def main(upstream, session):
    check_reference(upstream)
    counts = defaultdict(Counter)
    for group, task, step in write_cases(upstream):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp).resolve() / "trial.db"
            counts[group].update(recover(path, session, group[2], task, step))

    with Path(__file__).with_name("agent-retry.csv").open(newline="") as source:
        baseline = {
            (r["grid"], r["caller"], r["fault"], r["condition"]):
            (int(r["escalated"]), int(r["missing"]))
            for r in csv.DictReader(source) if r["mode"] == "task_id"
            and r["condition"] != "read" and int(r["escalated"])
        }
    check({k: (v["episodes"], v["missing_before"]) for k, v in counts.items()} == baseline,
          "interrupted states differ from original escalations")
    fields = ("episodes", "missing_before", "committed_before", "completed_once",
              "extra_drafts", "unchanged_replays")
    writer = csv.writer(sys.stdout, lineterminator="\n")
    writer.writerow(("grid", "caller", "fault", "condition", *fields))
    for group, result in sorted(counts.items()):
        writer.writerow((*group, *(result[name] for name in fields)))
    print(dict(sum(counts.values(), Counter())), file=sys.stderr)


if __name__ == "__main__":
    args, context = arguments(upstream=True)
    with context as session:
        main(args.upstream.resolve(), session)
