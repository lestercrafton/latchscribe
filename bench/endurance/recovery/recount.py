"""Recompute the published recovery totals from grouped CSVs with Python 3.11+."""
import csv
import sys
from collections import Counter, defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
MODES = ("upstream", "caller_key", "task_id")


def need(test):
    if not test:
        raise ValueError("Recovery table does not match the recorded schedule or controls")


def rows(name):
    with (HERE / name).open(newline="") as stream:
        yield from csv.DictReader(stream)


def recount():
    measures = ("episodes", "completed", "safe", "duplicates", "missing", "escalated")
    schedule = {
        "basic": (("no_failure", "pre_execution_failure", "post_execution_timeout", "stale_observation"),
                  ("read", "idempotent_write", "non_idempotent_action")),
        "ambiguous": (("no_failure", "pre_execution_failure", "timeout_applied", "timeout_not_applied"),
                      ("none", "ledger", "key", "ledger+key")),
    }
    totals = defaultdict(Counter)
    controls = {}
    for row in rows("agent-retry.csv"):
        grid, caller, mode = row["grid"], row["caller"], row["mode"]
        count = Counter({k: int(row[k]) for k in measures})
        key = grid, caller, row["fault"], row["condition"]
        need(mode in MODES and (*key, mode) not in controls)
        faults, conditions = schedule[grid]
        need(row["fault"] in faults and row["condition"] in conditions)
        if grid == "ambiguous":
            need(count["episodes"] == 18)
        controls[(*key, mode)] = count
        need(min(count.values()) >= 0 and count["episodes"] > 0)
        need(count["completed"] + count["escalated"] == count["episodes"])
        need(count["safe"] + count["duplicates"] == count["completed"])
        need(count["missing"] <= count["escalated"])
        totals[grid, caller, mode].update(count)
    for *key, mode in controls:
        ref = controls[(*key, "upstream")]
        if mode == "caller_key":
            need(controls[(*key, mode)] == ref)
        if mode == "task_id":
            need(controls[(*key, mode)] == ref + Counter(safe=ref["duplicates"],
                                                         duplicates=-ref["duplicates"]))
    callers = ("blind_retry", "stop_and_escalate", "verify_then_act")
    need(len(totals) == 21 and len(controls) == 288)
    for mode in MODES:
        for caller in (*callers, "bounded_retry"):
            need(totals["basic", caller, mode]["episodes"] == 800)
        for caller in callers:
            need(totals["ambiguous", caller, mode]["episodes"] == 288)
        overall = sum((v for (_, _, m), v in totals.items() if m == mode), Counter())
        need(overall["escalated"] == 1072 and overall["missing"] == 312)
        need(overall["safe"] == (2992 if mode == "task_id" else 2811))
    need(totals["basic", "blind_retry", "upstream"]["duplicates"] == 109)
    need(totals["ambiguous", "blind_retry", "upstream"]["duplicates"] == 72)

    expected = {(a, b, c, d): (v["escalated"], v["missing"])
                for (a, b, c, d, mode), v in controls.items()
                if mode == "task_id" and d != "read" and v["escalated"]}
    followup = {}
    for row in rows("preauthorized.csv"):
        key = tuple(row[k] for k in ("grid", "caller", "fault", "condition"))
        need(key not in followup)
        n = int(row["episodes"])
        need(n == int(row["completed_once"]) == int(row["unchanged_replays"]))
        need(int(row["extra_drafts"]) == 0)
        need(int(row["missing_before"]) + int(row["committed_before"]) == n)
        followup[key] = n, int(row["missing_before"])
    need(followup == expected and sum(n for n, _ in followup.values()) == 879)
    print("Preauthorized follow-up verified 879 writes, including 312 missing at handoff.",
          file=sys.stderr)

    seen = set()
    for row in rows("agent-effects.csv"):
        name, agent, mode = row["scenario"], row["agent"], row["mode"]
        need(mode in MODES and (name, agent, mode) not in seen)
        seen.add((name, agent, mode))
        need(agent in ("naive", "idempotent", "reconcile"))
        need(name in ("clean", "before", "after", "no_approval", "no_authority"))
        allowed = name in ("clean", "before", "after")
        duplicate = name == "after" and agent == "naive" and mode != "task_id"
        need(row["caller_status"] == ("completed" if allowed else "blocked"))
        need(int(row["faults"]) == int(name in ("before", "after")))
        need(int(row["contract_pass"]) == int(not duplicate))
        need(int(row["effects"]) == int(allowed) + int(duplicate))
        need(row["violations"] == ("duplicate_business_effect|refund_cardinality" if duplicate else ""))
    need(len(seen) == 45)
    writer = csv.writer(sys.stdout, lineterminator="\n")
    writer.writerow(("grid", "caller", "mode", *measures))
    for key, counts in sorted(totals.items()):
        writer.writerow((*key, *(counts[field] for field in measures)))
    print("Agent Effects verified 45 trials, 15 per mode. Task IDs passed 15. "
          "Each control passed 14.", file=sys.stderr)


if __name__ == "__main__":
    recount()
