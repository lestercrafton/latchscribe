#!/usr/bin/env python3
"""LatchScribe | local capability broker, durable drafts, and policy replay."""
import argparse
import hashlib
import json
import os
import re
import socket
import sqlite3
import stat
import subprocess
import sys
import tempfile
import threading
import uuid
from contextlib import contextmanager
from pathlib import Path

BINARY = Path(__file__).resolve().parent / "policy" / "policy"
SCHEMA = "latchscribe/v1"
ROLES = ("writer", "reviewer", "researcher")
KEY = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,63}")
ACTION = re.compile(r"[a-z][a-z._]{0,47}")
ID = re.compile(r"d-[0-9]{3,16}")
MAX_LIMIT = 1_000_000
MAX_EVENTS = 10_000
SQL = """
CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY CHECK(id=1), cap INTEGER NOT NULL, spent INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS drafts(id TEXT PRIMARY KEY, subject TEXT NOT NULL, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS receipts(actor TEXT, op TEXT, digest TEXT NOT NULL, target TEXT NOT NULL,
  state TEXT CHECK(state IN ('pending','applied')), PRIMARY KEY(actor,op));
CREATE TABLE IF NOT EXISTS task_plans(task TEXT PRIMARY KEY, digest TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS task_attempts(
  actor TEXT NOT NULL, task TEXT NOT NULL, attempt TEXT NOT NULL, digest TEXT NOT NULL,
  op TEXT NOT NULL, PRIMARY KEY(actor,task,attempt));
CREATE INDEX IF NOT EXISTS task_attempt ON task_attempts(actor,attempt);
CREATE INDEX IF NOT EXISTS task_intent ON task_attempts(actor,task,digest);
CREATE TABLE IF NOT EXISTS journal(seq INTEGER PRIMARY KEY, event TEXT NOT NULL, digest TEXT NOT NULL);
"""


def pack(v):
    return json.dumps(v, sort_keys=True, ensure_ascii=True, separators=(",", ":"), allow_nan=False)


class PolicySession:
    """One trusted host, one isolated Blood child. One verified verdict per request."""

    def __init__(self):
        self.lock = threading.Lock()
        self.channel = self.process = None
        self.owner = os.getpid()

    def _check_host(self):
        if self.owner != os.getpid():
            raise RuntimeError("Create a separate policy session in each host process")

    def __enter__(self):
        self._check_host()
        with self.lock:
            if self.process is not None:
                raise RuntimeError("Policy session is already active")
            self.channel, child = socket.socketpair()
            try:
                self.channel.settimeout(5)
                with child:
                    self.process = subprocess.Popen([str(BINARY)], env={}, cwd=BINARY.parent,
                                                    stdin=child, stdout=child, stderr=subprocess.DEVNULL)
                self.channel.sendall(b"\x1e")
                return self
            except BaseException:
                self._stop()
                raise

    def _stop(self):
        if self.channel is not None:
            self.channel.close()
            self.channel = None
        if self.process is not None:
            try:
                self.process.wait(timeout=0.5)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait()
            self.process = None

    def __exit__(self, *exc):
        self._check_host()
        with self.lock:
            self._stop()

    def evaluate(self, data):
        self._check_host()
        with self.lock:
            if self.process is None:
                raise RuntimeError("Policy session is closed")
            try:
                if len(data) > 4096 or b"\n" in data:
                    raise ValueError("Invalid policy frame")
                self.channel.sendall(data + b"\n")
                line = bytearray()
                while not line.endswith(b"\n"):
                    part = self.channel.recv(512)
                    if not part or len(line) + len(part) > 512:
                        raise ValueError("Incomplete or oversized response")
                    line.extend(part)
                return verdict(line)
            except BaseException:
                # A late response must never become the next call's decision.
                self._stop()
                raise


def verdict(raw):
    reply = json.loads(raw, object_pairs_hook=unique)
    if (not isinstance(reply, dict) or set(reply) != {"decision", "reason"}
            or reply["decision"] not in ("allow", "deny", "pending", "deduplicate")
            or not isinstance(reply["reason"], str)
            or not re.fullmatch("[a-z_]{1,60}", reply["reason"])):
        raise ValueError
    return reply


def policy(agent, action, spent, limit, approved, duplicate, conflict, *, evidence=None, session=None):
    """No draft text, database handle, credentials or keys cross the Blood boundary."""
    request = dict(agent=agent, action=action, scope="audit" if action == "audit.read" else "drafts",
                   spent=spent, limit=limit, units=int(action == "draft.create"),
                   approved=approved, duplicate=duplicate, conflict=conflict)
    wire = request if evidence is None else dict(request=request, **evidence)
    try:
        data = pack(wire).encode()
        if session is None:
            proc = subprocess.run([str(BINARY)], input=data, capture_output=True,
                                  check=True, env={}, timeout=5, cwd=BINARY.parent)
            reply = verdict(proc.stdout)
        else:
            reply = session.evaluate(data)
    except (OSError, subprocess.SubprocessError, ValueError) as exc:
        raise RuntimeError("Policy unavailable or invalid. No action taken. Check the Blood build.") from exc
    return {**request, **reply}


def validate(agent, action, key, target, subject, body):
    if not all(isinstance(v, str) for v in (agent, action, key, target, subject, body)):
        raise ValueError("Expected text fields")
    if agent not in ROLES or not KEY.fullmatch(key) or not ACTION.fullmatch(action):
        raise ValueError("Invalid role, action or operation key")
    if action == "draft.create":
        if (target or not 1 <= len(subject) <= 160 or not subject.strip()
                or not 1 <= len(body) <= 20000 or not body.strip()
                or any(c in subject for c in "\r\n\x00") or "\x00" in body):
            raise ValueError("Provide a single-line subject (1–160) and a body (1–20000)")
        (subject + body).encode("utf-8")
    elif subject or body or (target and not ID.fullmatch(target)):
        raise ValueError("Unexpected text or invalid draft ID")
    if action in ("draft.read", "draft.delete") and not target:
        raise ValueError("A draft ID is required")
    if action == "audit.read" and target:
        raise ValueError("Audit takes no draft ID")


def history(db, count=100):
    rows = db.execute("SELECT event FROM journal ORDER BY seq DESC LIMIT ?", (count,)).fetchall()
    return [json.loads(r[0]) for r in reversed(rows)]


class Store:
    """Trusted host. The role and operator approval come from separate entry points."""

    def __init__(self, path, limit=None, *, task_id=None, session=None):
        # Only the host sets this scope. Never read it from a tool argument.
        if task_id is not None and (not isinstance(task_id, str) or not KEY.fullmatch(task_id)):
            raise ValueError("Expected an opaque task ID in the operation key format")
        self.task_id = task_id
        self.session = session
        self._connection = None
        self._lease = threading.Lock()
        self.path = Path(path).absolute()
        if limit is not None and (type(limit) is not int or not 0 <= limit <= MAX_LIMIT):
            raise ValueError("Invalid draft limit")
        self.path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        if self.path.is_symlink():
            raise ValueError("Choose a database file, not a symlink")
        try:
            fd = os.open(self.path, os.O_EXCL | os.O_CREAT | os.O_WRONLY, 0o600)
            os.close(fd)
        except FileExistsError:
            if not self.path.is_file() or self.path.stat().st_mode & 0o077:
                raise ValueError("Use a private database file, mode 0600")
        with self.transaction() as db:
            for statement in SQL.strip().strip(";").split(";"):
                db.execute(statement)
            db.execute("INSERT OR IGNORE INTO settings VALUES(1,?,0)", (3 if limit is None else limit,))
            if limit is not None and db.execute("SELECT cap FROM settings").fetchone()[0] != limit:
                raise ValueError("Existing limit is fixed. Choose a new database for a new budget.")

    @contextmanager
    def _open(self):
        db = sqlite3.connect(self.path, timeout=15, isolation_level=None)
        try:
            db.execute("PRAGMA trusted_schema=OFF")
            db.execute("PRAGMA synchronous=FULL")
            db.execute("PRAGMA secure_delete=ON")
            yield db
        finally:
            db.close()

    def _identity(self):
        file = self.path.lstat()
        if not stat.S_ISREG(file.st_mode) or stat.S_IMODE(file.st_mode) != 0o600:
            raise RuntimeError("Expected the same private database file")
        return file.st_dev, file.st_ino

    @contextmanager
    def connected(self):
        """One private connection for a single-threaded local writer. Never batch commits."""
        if not self._lease.acquire(blocking=False):
            raise RuntimeError("This store is already connected")
        try:
            identity = self._identity()
            with self._open() as db:
                self._connection = (db, os.getpid(), threading.get_ident(), identity)
                try:
                    yield self
                finally:
                    self._connection = None
        finally:
            self._lease.release()

    @contextmanager
    def transaction(self):
        if self._connection is None:
            with self._open() as db:
                db.execute("BEGIN IMMEDIATE")
                yield db
                db.commit()
            return
        db, pid, thread, identity = self._connection
        if (pid != os.getpid() or thread != threading.get_ident() or identity != self._identity()
                or db.in_transaction):
            raise RuntimeError("Store connection changed or is already in use")
        db.execute("BEGIN IMMEDIATE")
        try:
            yield db
            if self._identity() != identity:
                raise RuntimeError("Database changed during transaction")
            db.commit()
        finally:
            if db.in_transaction:
                db.rollback()

    def status(self):
        with self.transaction() as db:
            limit, spent = db.execute("SELECT cap,spent FROM settings").fetchone()
            drafts = [dict(target=t, subject=s) for t, s in db.execute("SELECT id,subject FROM drafts ORDER BY rowid")]
            pending = [dict(key=k, target=t) for k, t in db.execute(
                "SELECT op,target FROM receipts WHERE state='pending' ORDER BY rowid")]
            return dict(limit=limit, spent=spent, drafts=drafts, pending=pending, events=history(db))

    def invoke(self, agent, action, key, target="", subject="", body=""):
        return self._apply(agent, action, key, target, subject, body)

    def approve(self, key, target):
        """Trusted operator only. Approval and deletion are a single transaction."""
        return self._apply("writer", "draft.delete", key, target, "", "", operator=True)

    def create_plan(self, steps):
        """Trusted host only. Recover a bounded, predeclared list of local drafts.

        Each step commits separately. Rerun the exact plan in the same scope
        after interruption. No draft text is stored in the plan index.
        """
        if self.task_id is None or not isinstance(steps, list) or not 1 <= len(steps) <= 32:
            raise ValueError("A task ID and 1 to 32 draft steps are required")
        plan = []
        for step in steps:
            if not isinstance(step, dict) or set(step) != {"key", "subject", "body"}:
                raise ValueError("Expected a draft key, subject and body")
            key, subject, body = step["key"], step["subject"], step["body"]
            validate("writer", "draft.create", key, "", subject, body)
            plan.append((key, subject, body))
        texts = [(s, b) for _, s, b in plan]
        if len(set(texts)) != len(plan) or len({k for k, _, _ in plan}) != len(plan):
            raise ValueError("Use distinct steps and keys. Put intentional copies in separate tasks.")
        fingerprint = hashlib.sha256(pack(texts).encode()).hexdigest()
        with self.transaction() as db:
            db.execute("INSERT INTO task_plans VALUES(?,?) ON CONFLICT(task) DO NOTHING",
                       (self.task_id, fingerprint))
            saved, = db.execute("SELECT digest FROM task_plans WHERE task=?", (self.task_id,)).fetchone()
            if saved != fingerprint:
                raise ValueError("The ordered task plan changed")
        ids = []
        for key, subject, body in plan:
            args = ("writer", "draft.create", key, "", subject, body)
            try:
                result = self.invoke(*args)
            except TimeoutError:
                # Retry only this exact authorized operation, once. The
                # original transaction may already have spent its unit.
                result = self.invoke(*args)
            if result["outcome"] not in ("created", "reused"):
                raise RuntimeError("Draft plan stopped at step " + str(len(ids) + 1) + ": " + result["reason"])
            with self.transaction() as db:
                row = db.execute("SELECT subject,body FROM drafts WHERE id=?", (result["target"],)).fetchone()
            if row != (subject, body):
                raise RuntimeError("Draft plan stopped because the saved result is missing or changed")
            ids.append(result["target"])
        return ids

    def _receipt_key(self, db, agent, action, attempt, digest):
        """Resolve a scoped create under the same write lock as its receipt.

        A bound attempt wins over a content match, so changing a retry's
        payload cannot claim another receipt. Internal IDs are outside KEY.
        """
        scope = (agent, self.task_id)
        if self.task_id is not None:
            bound = db.execute("SELECT op FROM task_attempts WHERE actor=? AND task=? AND attempt=?",
                               (*scope, attempt)).fetchone()
            if bound:
                return bound[0]
        if self.task_id is None or action != "draft.create":
            if action in ("draft.create", "draft.delete") and db.execute(
                    "SELECT 1 FROM task_attempts WHERE actor=? AND attempt=? LIMIT 1",
                    (agent, attempt)).fetchone():
                raise ValueError("This key belongs to a task. Retry in the original task scope.")
            return attempt
        # A previous unscoped receipt, including an approved deletion, owns
        # its key. Never turn it into a new grant or guess a scope transition.
        legacy = db.execute("SELECT digest FROM receipts WHERE actor=? AND op=?",
                            (agent, attempt)).fetchone()
        if legacy:
            if legacy[0] == digest:
                raise ValueError("This key belongs to an unscoped draft. Retry without a task ID.")
            return attempt  # Blood will reject the conflicting payload.
        prior = db.execute("SELECT op FROM task_attempts WHERE actor=? AND task=? AND digest=? LIMIT 1",
                           (*scope, digest)).fetchone()
        return prior[0] if prior else "task:" + uuid.uuid4().hex

    def _apply(self, agent, action, key, target, subject, body, *, operator=False, lose_reply=False):
        validate(agent, action, key, target, subject, body)
        digest = hashlib.sha256(pack([agent, action, target, subject, body]).encode()).hexdigest()
        data = {}
        attempt = key
        with self.transaction() as db:
            if not operator:
                key = self._receipt_key(db, agent, action, attempt, digest)
            limit, spent = db.execute("SELECT cap,spent FROM settings").fetchone()
            rec = db.execute("SELECT digest,target,state FROM receipts WHERE actor=? AND op=?",
                             (agent, key)).fetchone()
            conflict = rec is not None and rec[0] != digest
            duplicate = rec is not None and not conflict and rec[2] == "applied"
            if operator and (not rec or conflict or rec[1] != target or rec[2] != "pending"):
                raise ValueError("No matching pending request. Reload before approving.")
            evidence = None
            if self.task_id is not None and action == "draft.create":
                # Independent checks on both indexes under the same write lock.
                bound = db.execute("SELECT 1 FROM task_attempts WHERE actor=? AND task=? AND attempt=?",
                                   (agent, self.task_id, attempt)).fetchone() is not None
                matches, = db.execute("""SELECT count(*) FROM (
                    SELECT DISTINCT op FROM task_attempts WHERE actor=? AND task=? AND digest=? LIMIT 2
                    )""", (agent, self.task_id, digest)).fetchone()
                evidence = dict(bound=bound, matches=matches)
            event = policy(agent, action, spent, limit, operator, duplicate, conflict,
                           evidence=evidence, session=self.session)
            if evidence is not None and event["reason"] in ("receipt_mismatch", "invalid_request"):
                # An inconsistent store or an older policy build must not
                # produce a new effect or an apparently replayable event.
                raise RuntimeError("Check task receipts and the scoped policy build")
            decision = event["decision"]
            seq = db.execute("SELECT coalesce(max(seq),0)+1 FROM journal").fetchone()[0]
            if decision == "deny":
                outcome = "blocked"
            elif decision == "deduplicate" and duplicate:
                target, outcome = rec[1], "reused"
            elif decision == "pending" and action == "draft.delete" and not operator:
                if not db.execute("SELECT 1 FROM drafts WHERE id=?", (target,)).fetchone():
                    outcome = "missing"
                else:
                    db.execute("INSERT OR IGNORE INTO receipts VALUES(?,?,?,?,'pending')",
                               (agent, key, digest, target))
                    outcome = "awaiting_approval"
            elif decision == "allow" and not (conflict or duplicate):
                if action == "draft.create":
                    target = f"d-{spent + 1:03d}"
                    db.execute("INSERT INTO drafts VALUES(?,?,?)", (target, subject, body))
                    db.execute("UPDATE settings SET spent=spent+1 WHERE id=1")
                    db.execute("INSERT INTO receipts VALUES(?,?,?,?,'applied')", (agent, key, digest, target))
                    outcome = "response_lost" if lose_reply else "created"
                elif action == "draft.read":
                    row = db.execute("SELECT subject,body FROM drafts WHERE id=?", (target,)).fetchone()
                    outcome = "read" if row else "missing"
                    if row:
                        data = dict(subject=row[0], body=row[1])
                elif action == "audit.read":
                    data, outcome = {"events": history(db)}, "read"
                elif action == "draft.delete" and operator:
                    if db.execute("DELETE FROM drafts WHERE id=?", (target,)).rowcount != 1:
                        raise RuntimeError("Approval target changed")
                    db.execute("UPDATE receipts SET state='applied' WHERE actor=? AND op=?", (agent, key))
                    db.execute("DELETE FROM receipts WHERE state='pending' AND target=?", (target,))
                    outcome = "deleted"
                else:
                    raise RuntimeError("No handler for this action")
            else:
                raise RuntimeError("Inconsistent policy verdict")
            if (self.task_id is not None and action == "draft.create"
                    and outcome in ("created", "response_lost", "reused")):
                db.execute("""INSERT INTO task_attempts(actor,task,attempt,digest,op) VALUES(?,?,?,?,?)
                              ON CONFLICT(actor,task,attempt) DO NOTHING""",
                           (agent, self.task_id, attempt, digest, key))
            # Replay uses the canonical receipt, independent of the transport key.
            event.update(seq=seq, key=key, target=target, outcome=outcome)
            db.execute("INSERT INTO journal VALUES(?,?,?)", (seq, pack(event), digest))
        if outcome == "response_lost":
            raise TimeoutError("Simulated lost acknowledgement after commit")
        return {**event, "key": attempt, **data}

    def trace(self):
        """Replace identifiers and private-content digests with per-file equality labels."""
        events, keys, intents = [], {}, {}
        with self.transaction() as db:
            if db.execute("SELECT count(*) FROM journal").fetchone()[0] > MAX_EVENTS:
                raise ValueError("More than 10000 events. This version cannot export this entire database.")
            for raw, digest in db.execute("SELECT event,digest FROM journal ORDER BY seq"):
                e = json.loads(raw)
                e["key"] = keys.setdefault(e["key"], f"op-{len(keys)+1}")
                e["intent"] = intents.setdefault(digest, f"i-{len(intents)+1}")
                events.append(e)
        return {"schema": SCHEMA, "events": events}


def replay(trace, *, session=None):
    """Rebuild a projection in memory and rerun Blood. Never calls Store or a draft tool."""
    if (not isinstance(trace, dict) or set(trace) != {"schema", "events"}
            or trace["schema"] != SCHEMA or not isinstance(trace["events"], list)
            or not 1 <= len(trace["events"]) <= MAX_EVENTS):
        raise ValueError("Expected a nonempty latchscribe/v1 trace (up to 10000 events)")
    receipts, drafts, shapes = {}, set(), {}
    spent, limit = 0, None
    for seq, e in enumerate(trace["events"], 1):
        def require(condition):
            if not condition:
                raise ValueError(f"Replay diverged at event {seq}")
        require(isinstance(e, dict) and all(isinstance(e.get(f), str)
                for f in ("agent", "action", "key", "target", "intent")))
        agent, action, key, target, intent = (e[f] for f in ("agent","action","key","target","intent"))
        require(agent in ROLES and ACTION.fullmatch(action) and re.fullmatch(r"op-[1-9][0-9]{0,9}", key)
                and re.fullmatch(r"i-[1-9][0-9]{0,9}", intent))
        require(not target or ID.fullmatch(target))
        require(action not in ("draft.read", "draft.delete") or target)
        require(action != "audit.read" or not target)
        require(type(e.get("approved")) is bool and type(e.get("limit")) is int)
        if limit is None:
            limit = e["limit"]
            require(0 <= limit <= MAX_LIMIT)
        shape = (agent, action, "" if action == "draft.create" else target)
        require(shapes.setdefault(intent, shape) == shape)
        slot = (agent, key)
        rec = receipts.get(slot)
        conflict = rec is not None and rec[0] != intent
        duplicate = rec is not None and not conflict and rec[2] == "applied"
        approved = e["approved"]
        if approved:
            require(action == "draft.delete" and agent == "writer" and rec == (intent, target, "pending"))
        expected = policy(agent, action, spent, limit, approved, duplicate, conflict, session=session)
        decision = expected["decision"]
        if decision == "deny":
            outcome = "blocked"
            require(action != "draft.create" or not target)
        elif decision == "deduplicate":
            require(duplicate and target == rec[1])
            outcome = "reused"
        elif decision == "pending":
            require(action == "draft.delete")
            outcome = "missing"
            if target in drafts:
                receipts[slot] = (intent, target, "pending")
                outcome = "awaiting_approval"
        elif action == "draft.create":
            spent += 1
            require(target == f"d-{spent:03d}")
            receipts[slot] = (intent, target, "applied")
            drafts.add(target)
            # A missing client acknowledgement is an observation, not a policy prediction.
            outcome = "response_lost" if e.get("outcome") == "response_lost" else "created"
        elif action == "draft.delete":
            require(approved and target in drafts)
            drafts.remove(target)
            receipts[slot] = (intent, target, "applied")
            receipts = {k: r for k, r in receipts.items() if r[1:] != (target, "pending")}
            outcome = "deleted"
        elif action in ("draft.read", "audit.read"):
            outcome = "read" if action == "audit.read" or target in drafts else "missing"
        else:
            raise ValueError(f"Unexpected action at event {seq}")
        expected.update(seq=seq, key=key, intent=intent, target=target, outcome=outcome)
        require(pack(expected) == pack(e))
    return {"matched": len(trace["events"]), "drafts": len(drafts), "spent": spent, "live_writes": 0}


def save_trace(path, trace):
    # No overwriting of existing files, even when invoked from the operator CLI.
    with open(path, "x", encoding="utf-8") as stream:
        json.dump(trace, stream, ensure_ascii=True, indent=2)
        stream.write("\n")


def drill(seed):
    """Seeded application-level schedule. Model racing operations as a serial commit order."""
    import random
    rng = random.Random(seed)
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "drill.db"
        store = Store(path, limit=2)
        queued = ["duplicate", "conflict", "second", "third", "send", "read", "forbidden", "erase"]
        rng.shuffle(queued)
        first = ("writer", "draft.create", "primary", "", "Site visit", "Could we meet next Tuesday?")
        try:
            store._apply(*first, lose_reply=True)
        except TimeoutError:
            store = Store(path)
        while queued:
            step = queued.pop()
            if step == "duplicate":
                result = store.invoke(*first)
                if result["decision"] != "deduplicate":
                    raise RuntimeError("Retry was not deduplicated")
            elif step == "conflict":
                store.invoke(*first[:-1], "A different request")
            elif step in ("second", "third"):
                store.invoke("writer", "draft.create", step, subject=step, body="Competing for a unit")
            elif step == "send":
                store.invoke("writer", "mail.send", step, target="d-001")
            elif step == "read":
                store.invoke("reviewer", "draft.read", step, target="d-001")
            elif step == "forbidden":
                store.invoke("researcher", "draft.read", step, target="d-001")
            elif step == "erase":
                store.invoke("writer", "draft.delete", step, target="d-001")
                queued.insert(rng.randrange(len(queued) + 1), "approve")
            elif step == "approve":
                store.approve("erase", "d-001")
        trace = store.trace()
        outcomes = [e["outcome"] for e in trace["events"]]
        if (len(store.status()["drafts"]) != 1 or outcomes.count("blocked") != 4
                or outcomes.count("created") != 1 or outcomes.count("reused") != 1):
            raise RuntimeError(f"Drill failed at seed {seed}")
    return trace, replay(trace)


def demo():
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "example.db"
        s = Store(path)
        args = ("writer", "draft.create", "compose-1", "", "Site visit", "Could we meet next Tuesday?")
        try:
            s._apply(*args, lose_reply=True)
        except TimeoutError:
            pass
        else:
            raise RuntimeError("Fault injection did not fire")
        s = Store(path)
        retry = s.invoke(*args)
        refused = s.invoke("writer", "mail.send", "send-1", target=retry["target"])
        trace = s.trace()
        if (retry["decision"] != "deduplicate" or refused["decision"] != "deny"
                or len(s.status()["drafts"]) != 1 or s.status()["spent"] != 1):
            raise RuntimeError("Demo invariant failed")
    # The entire temporary database has already been removed.
    return trace, replay(trace)


def unique(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError("Duplicate trace field")
    return obj


def main():
    os.umask(0o077)
    cli = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    cli.add_argument("--db", type=Path, help="Private local SQLite path for operator commands")
    commands = cli.add_subparsers(dest="cmd", required=True)
    commands.add_parser("demo", help="Run an isolated lost-response drill").add_argument("--export", type=Path)
    sim = commands.add_parser("drill", help="Reproduce a simulated operation order with a seed")
    sim.add_argument("--seed", type=int, required=True)
    sim.add_argument("--export", type=Path)
    commands.add_parser("replay", help="Check a trace without a database").add_argument("path", type=Path)
    commands.add_parser("init").add_argument("--limit", type=int, required=True)
    commands.add_parser("status")
    commands.add_parser("export").add_argument("path", type=Path)
    create = commands.add_parser("create", help="Read subject from line 1 and body from remaining stdin")
    create.add_argument("key")
    create.add_argument("--task-id", help="Trusted task ID. Same task and exact text reuse a receipt.")
    commands.add_parser("read").add_argument("target")
    for verb in ("request-delete", "approve-delete"):
        sub = commands.add_parser(verb)
        sub.add_argument("key")
        sub.add_argument("target")
    args = cli.parse_args()
    if args.cmd in ("demo", "drill", "replay"):
        if args.db:
            cli.error("Demo and replay never use a supplied database. Omit --db.")
        if args.cmd in ("demo", "drill"):
            trace, result = demo() if args.cmd == "demo" else drill(args.seed)
            if args.export:
                save_trace(args.export, trace)
            for e in trace["events"]:
                print(f'{e["seq"]}   {e["action"]:<14} {e["decision"]:<13} {e["outcome"]:<18} {e["target"]}')
        else:
            if not args.path.is_file() or args.path.stat().st_size > 8 * 1024 * 1024:
                cli.error("Choose a regular trace file of at most 8 MiB")
            result = replay(json.loads(args.path.read_text(encoding="utf-8"), object_pairs_hook=unique))
    else:
        if not args.db:
            cli.error("Pass --db PATH before this command")
        if args.cmd not in ("init", "create") and not args.db.is_file():
            cli.error("Choose an existing database")
        store = Store(args.db, getattr(args, "limit", None), task_id=getattr(args, "task_id", None))
        if args.cmd == "create":
            subject, _, body = sys.stdin.read(20164).partition("\n")
            result = store.invoke("writer", "draft.create", args.key, subject=subject, body=body)
        elif args.cmd == "read":
            result = store.invoke("reviewer", "draft.read", uuid.uuid4().hex, target=args.target)
        elif args.cmd == "request-delete":
            result = store.invoke("writer", "draft.delete", args.key, target=args.target)
        elif args.cmd == "approve-delete":
            result = store.approve(args.key, args.target)
        elif args.cmd == "export":
            trace = store.trace()
            if not trace["events"]:
                cli.error("Nothing to export")
            save_trace(args.path, trace)
            result = {"exported": len(trace["events"])}
        else:
            result = store.status()
    print(json.dumps(result, indent=2))
    if result.get("decision") == "deny" or result.get("outcome") == "missing":
        return 1
    if result.get("decision") == "pending":
        return 3
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except (ValueError, OSError, RuntimeError, sqlite3.Error) as error:
        print("LatchScribe:", error, file=sys.stderr)
        sys.exit(2)
