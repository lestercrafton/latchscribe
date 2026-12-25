"""Record completed operations as observed by clients, plus final SQL state."""
import argparse
import concurrent.futures
import json
import random
import sqlite3
import sys
import tempfile
import threading
import time
from contextlib import closing, nullcontext
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3]))
from latch import PolicySession, Store

# (role, task, attempt key, draft body). The subject is fixed.
FIRST = [
    ("writer", "A", "x", "one"), ("writer", "A", "y", "one"),
    ("writer", "A", "x", "two"), ("writer", "B", "x", "one"),
    ("writer", "B", "y", "one"), ("writer", "C", "x", "one"),
    ("writer", "C", "y", "one"), ("reviewer", "A", "x", "one"),
]
SECOND = [
    ("writer", task, "y", text) for task in "ABC" for text in ("one", "two")
] + [("writer", "A", "z", "one"), ("researcher", "C", "y", "one")]


def snapshot(path):
    # One query transaction after all clients return. Check the durable rows
    # independently of the Store's status and replay methods.
    with closing(sqlite3.connect(path)) as db:
        db.execute("BEGIN")
        cap, spent = db.execute("SELECT cap, spent FROM settings").fetchone()
        drafts = db.execute("SELECT id, subject, body FROM drafts ORDER BY id").fetchall()
        receipts = db.execute("SELECT actor, op, target, state FROM receipts").fetchall()
        bindings = db.execute("SELECT actor, task, attempt, op FROM task_attempts").fetchall()
        count, = db.execute("SELECT count(*) FROM journal").fetchone()
    if count != 17 or len(receipts) != len(drafts) or len(drafts) != spent:
        raise ValueError("Unexpected journal, receipt or draft count")
    targets = {op: t for role, op, t, state in receipts if role == "writer" and state == "applied"}
    if len(targets) != spent or sorted(targets.values()) != [d[0] for d in drafts]:
        raise ValueError("Receipts disagree with draft IDs")
    owners, aliases = {}, []
    for actor, task, key, op in bindings:
        target = targets[op]
        if actor != "writer" or owners.setdefault(target, task) != task:
            raise ValueError("Inconsistent task binding")
        aliases.append(f"{task}/{key}={target}")
    if any(s != "Example" for _, s, _ in drafts):
        raise ValueError("Unexpected subject")
    return dict(cap=cap, spent=spent, aliases=",".join(sorted(aliases)),
                drafts=",".join(f"{t}={owners[t]}/{b}" for t, _, b in drafts))


def capture(seed, pool, path, session):
    cap = seed % 3 + 1
    rng = random.Random(seed)
    origin = time.monotonic_ns()

    def record(client, store, action, barrier=None):
        role, task, key, body = action
        if barrier is not None:
            barrier.wait(timeout=30)
        call = time.monotonic_ns() - origin
        reply = store.invoke(role, "draft.create", key, subject="Example", body=body)
        end = time.monotonic_ns() - origin
        return dict(client=client, call=call, end=end, request=dict(
            role=role, task=task, key=key, body=body), reply={
                k: reply[k] for k in ("spent", "decision", "reason", "outcome", "target")})

    ops = []
    for wave in (FIRST, SECOND):
        actions = rng.sample(wave, len(wave))
        stores = [Store(path, cap, task_id=action[1], session=session) for action in actions]
        start = threading.Barrier(len(actions))
        futures = [pool.submit(record, i, stores[i], action, start)
                   for i, action in enumerate(actions)]
        ops.extend(f.result() for f in futures)
    # A new store instance asks for the first committed operation with a fresh key.
    first = next(op["request"] for op in ops if op["reply"]["outcome"] == "created"
                 and op["reply"]["target"] == "d-001")
    retry = ("writer", first["task"], "fresh", first["body"])
    ops.append(record(0, Store(path, cap, task_id=first["task"], session=session), retry))
    call = time.monotonic_ns() - origin
    final = snapshot(path)
    ops.append(dict(client=0, call=call, end=time.monotonic_ns() - origin,
                    request=dict(role="snapshot"), reply=final))
    return dict(seed=seed, cap=cap, ops=ops)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--session", action="store_true", help="Share one Blood child across clients")
    args = parser.parse_args()
    process = PolicySession() if args.session else nullcontext()
    with process as session, concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        for seed in range(48):
            with tempfile.TemporaryDirectory() as tmp:
                history = capture(seed, pool, Path(tmp) / "sample.db", session)
            print(json.dumps(history, separators=(",", ":")), flush=True)
