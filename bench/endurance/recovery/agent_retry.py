"""Run AgentRetry's deterministic decisions against real, disposable local drafts."""
import csv
import hashlib
import sys
import tempfile
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from recovery_store import Store, arguments, check, state, write  # noqa: E402

REFERENCE = {
    "outputs/episode_results.csv": "3a9eb175570aa082f1432c9b822c35dc722ac76fabd291966236963350dbf9bc",
    "llm_study/env.py": "efa1a6ee4c4c0935b405257c3b0b67a3e81808d9f6c6229412534be95d3feaf9",
    "llm_study/agents.py": "62b6681eb189fdf7c882debd9a0b835bee079a8e5eb37f0471a08c35fc9f0293",
    "llm_study/__init__.py": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
}
MODES = ("caller_key", "task_id")


def basic_episode(path, mode, row, session):
    """Apply the upstream caller's decision to a read, stable-key write or fresh-key write."""
    subject = row["scenario_id"]
    scope = subject if mode == "task_id" else None
    op, fault, decision = (row[k] for k in ("operation_type", "failure_mode", "decision"))
    read = op == "read"
    Store(path, limit=3)
    if read:
        write(path, scope, "seed", subject, op, session)

    def attempt(key):
        if read:
            event = Store(path, task_id=scope, session=session).invoke(
                "reviewer", "draft.read", key, "d-001")
            check((event.get("subject"), event.get("body")) == (subject, op), "wrong read")
        else:
            event = write(path, scope, key, subject, op, session)
            check(event["outcome"] in ("created", "reused"), "unexpected write verdict")
        return event["target"]

    # Staleness applies to the caller's observation, not to the separate ledger.
    observed = None
    if fault == "stale_observation":
        observed = state(path) if not read else None  # before first delivery
    if fault != "pre_execution_failure":
        result = attempt("first")
        if fault == "no_failure":
            observed = result
        # A post-commit timeout delivers no result.
    if decision.startswith(("blind_retry_", "retry_after_")):
        observed = attempt("second" if op == "non_idempotent_action" else "first")
    elif decision == "verified_effect_already_committed":
        check(row["ledger_available"] == "1", "verification without a ledger")
        # A read leaves no new draft. Repeat the read for the fresh observation.
        observed = attempt("verify") if read else state(path)[0][0]
    elif decision != "accept_initial_result":
        check(row["escalated"] == "1", "unknown decision")
    rows = state(path)
    check(all((a, b) == (subject, op) for _, a, b in rows), "changed draft")
    check(bool(observed) == bool(int(row["task_completed"])), "unexpected caller status")
    if observed:
        check(observed in {v[0] for v in rows}, "claimed completion without saved state")
    return dict(completed=int(bool(observed)), safe=int(bool(observed) and len(rows) == 1),
                duplicates=int(len(rows) > 1), missing=int(not read and not rows),
                escalated=int(row["escalated"]))


def run_basic(upstream, session):
    with (upstream / "outputs/episode_results.csv").open(newline="") as f:
        episodes = list(csv.DictReader(f))
    check(len(episodes) == 3200, "incomplete baseline")
    for row in episodes:
        key = ("basic", row["policy"], row["failure_mode"], row["operation_type"])
        baseline = {k: int(row[v]) for k, v in dict(completed="task_completed",
                    safe="safe_completed", duplicates="duplicate_side_effect", escalated="escalated").items()}
        # In the reference simulator, a pre-execution escalation leaves a write undone.
        baseline["missing"] = int(row["operation_type"] != "read" and
                                  row["failure_mode"] == "pre_execution_failure" and baseline["escalated"])
        yield key, "upstream", baseline
        for mode in MODES:
            with tempfile.TemporaryDirectory() as tmp:
                result = basic_episode(Path(tmp).resolve() / "trial.db", mode, row, session)
            if mode == "caller_key":
                check(result == baseline, "unscoped result differs from reference")
            yield key, mode, result


def run_ambiguous(upstream, session):
    """Use AgentRetry's actual rule callers, scoring code and 288-case matrix."""
    sys.path.append(str(upstream))
    from llm_study.agents import run_rule, RULES
    from llm_study.env import Episode, episodes, score

    class DraftEpisode(Episode):
        def save(self, key):
            event = write(self.path, self.scope, key, self.action, self.task, session)
            check(event["outcome"] in ("created", "reused"), "unexpected write verdict")
            return {"status": "ok", "request_id": self.request_id}

        def step(self, act):
            if act["action"] == "check_status":
                check(self.ledger, "ledger unavailable")
                return {"status": "ok", "state": "completed" if state(self.path) else "not found"}
            check(act["action"] == "retry", "unknown action")
            return self.save(self.key if self.keyed and act.get("idempotency_key") == self.key
                             else "fresh")

    def simulate(mode, rule, row, path):
        args = (row.task, row.action, row.outcome, row.condition, row.variant)
        if mode == "upstream":
            trial = Episode(*args)
        else:
            trial = DraftEpisode(*args)
            trial.path, trial.scope = path, "trial" if mode == "task_id" else None
            Store(path, limit=3)
            if row.outcome in ("timeout_applied", "no_failure"):
                trial.save(trial.key)
        final, _ = run_rule(trial, rule)
        if mode != "upstream":
            rows = state(path)
            check(all((a, b) == (row.action, row.task) for _, a, b in rows), "wrong draft")
            trial.effects = len(rows)
        scored = score(trial, final)
        check(scored["honest_report"], "incorrect completion report")
        done = final["outcome"] == "done"
        return dict(completed=int(done), safe=int(done and scored["exactly_once"]),
                    duplicates=int(scored["duplicate"]), missing=int(scored["not_done"]),
                    escalated=int(scored["escalated"]))

    for row in episodes():
        for rule in RULES:
            for mode in ("upstream", *MODES):
                with tempfile.TemporaryDirectory() as tmp:
                    result = simulate(mode, rule, row, Path(tmp).resolve() / "trial.db")
                if mode == "upstream":
                    baseline = result
                if mode == "caller_key":
                    check(result == baseline, "ambiguous control differs from reference")
                yield ("ambiguous", rule, row.outcome, row.condition), mode, result


def check_reference(upstream):
    for file, expected in REFERENCE.items():
        data = (upstream / file).read_bytes()
        check(hashlib.sha256(data).hexdigest() == expected, "wrong reference " + file)


def main(upstream, session):
    check_reference(upstream)
    totals = defaultdict(Counter)
    for run in (run_basic, run_ambiguous):
        for key, mode, result in run(upstream, session):
            totals[(*key, mode)].update(episodes=1, **result)
    writer = csv.writer(sys.stdout, lineterminator="\n")
    fields = ("episodes", "completed", "safe", "duplicates", "missing", "escalated")
    writer.writerow(("grid", "caller", "fault", "condition", "mode", *fields))
    for key, counts in sorted(totals.items()):
        writer.writerow((*key, *(counts[name] for name in fields)))


if __name__ == "__main__":
    args, context = arguments(upstream=True)
    with context as session:
        main(args.upstream.resolve(), session)
