"""Shared checks for isolated, disposable trial databases."""
import argparse
import sqlite3
import sys
from contextlib import closing, nullcontext
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[3]))
from latch import PolicySession, Store  # noqa: E402


def arguments(*, upstream=False):
    parser = argparse.ArgumentParser()
    if upstream:
        parser.add_argument("upstream", type=Path, help="AgentRetry checkout")
    parser.add_argument("--policy-session", action="store_true",
                        help="Keep one local Blood process alive across the entire run")
    args = parser.parse_args()
    return args, PolicySession() if args.policy_session else nullcontext()


def check(ok, message):
    if not ok:
        raise RuntimeError(message)


def state(path):
    """Read current effects directly, independently of the tool's reply."""
    with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as db:
        rows = db.execute("SELECT id,subject,body FROM drafts ORDER BY id").fetchall()
        receipts = db.execute("SELECT target,state FROM receipts ORDER BY target").fetchall()
        spent, cap = db.execute("SELECT spent,cap FROM settings").fetchone()
        check(receipts == [(target, 'applied') for target, _, _ in rows], "receipt mismatch")
        check(len(rows) == spent <= cap, "quota mismatch")
        return rows


def write(path, scope, key, subject, body, session):
    """Reopen for every attempt, including the retry."""
    return Store(path, task_id=scope, session=session).invoke(
        "writer", "draft.create", key, subject=subject, body=body)
