"""Run with Python 3.10+ to exercise a synthetic three-node hold offline.

The operator supplies identity and approvals. Each approval binds one request
ID and the exact terms. Periods are half-open UTC seconds. Prices are invented
thousandths of a dollar per GPU-hour. Nothing runs on GPUs or moves money.

All writers use one local SQLite file and this transaction path. This example
does not coordinate separate suppliers, remote effects or distributed locks.
"""
import json
import sqlite3
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing, contextmanager
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Barrier
from typing import NamedTuple


class Request(NamedTuple):
    request_id: str
    buyer: str
    supplier: str
    start_s: int
    end_s: int
    mills_per_gpu_hour: int
    model: str = "B300"
    nodes: int = 3

    def terms(self):
        return json.dumps(self._asdict(), sort_keys=True, separators=(",", ":"))


@contextmanager
def connect(path):
    # Exiting the inner context commits or rolls back before the connection closes.
    with closing(sqlite3.connect(path, isolation_level=None, timeout=10)) as db, db:
        db.execute("PRAGMA foreign_keys = ON")
        yield db


def prepare(path, *approved):
    """Create only a fresh test store. The caller cannot issue approvals at hold time."""
    with connect(path) as db:
        db.executescript("""
            CREATE TABLE nodes(id TEXT PRIMARY KEY, online INTEGER NOT NULL);
            INSERT INTO nodes VALUES ('n1',1), ('n2',1), ('n3',1);
            CREATE TABLE approvals(request_id TEXT PRIMARY KEY, terms TEXT NOT NULL);
            CREATE TABLE holds(
                id INTEGER PRIMARY KEY,
                request_id TEXT NOT NULL UNIQUE REFERENCES approvals,
                terms TEXT NOT NULL, start_s INTEGER NOT NULL, end_s INTEGER NOT NULL,
                CHECK(start_s < end_s)
            );
            CREATE TABLE allocations(
                hold_id INTEGER NOT NULL REFERENCES holds,
                node_id TEXT NOT NULL REFERENCES nodes,
                PRIMARY KEY(hold_id, node_id)
            );
        """)
        for r in approved:
            if r.model != "B300" or r.nodes != 3 or r.start_s >= r.end_s or r.mills_per_gpu_hour <= 0:
                raise ValueError("Unsupported synthetic offer")
            db.execute("INSERT INTO approvals VALUES (?, ?)", (r.request_id, r.terms()))


def available(db, r):
    return db.execute("""
        SELECT id FROM nodes n WHERE online = 1 AND NOT EXISTS (
            SELECT 1 FROM allocations a JOIN holds h ON h.id = a.hold_id
            WHERE a.node_id = n.id AND h.start_s < ? AND h.end_s > ?
        ) ORDER BY id
    """, (r.end_s, r.start_s)).fetchall()


def reserve(path, r):
    with connect(path) as db:
        # Take the writer lock BEFORE reading availability, even on a fresh screen.
        db.execute("BEGIN IMMEDIATE")
        key = (r.request_id,)
        prior = db.execute("SELECT id,terms FROM holds WHERE request_id=?", key).fetchone()
        if prior:
            return ("reuse", prior[0]) if prior[1] == r.terms() else ("conflict", None)
        grant = db.execute("SELECT terms FROM approvals WHERE request_id=?", key).fetchone()
        if not grant:
            return "unapproved_key", None
        if grant[0] != r.terms():
            return "changed_terms", None
        free = available(db, r)
        if len(free) != r.nodes:
            return "unavailable", None
        receipt = db.execute("INSERT INTO holds(request_id,terms,start_s,end_s) VALUES (?,?,?,?)",
                             (r.request_id, r.terms(), r.start_s, r.end_s)).lastrowid
        db.executemany("INSERT INTO allocations VALUES (?,?)", [(receipt, n) for n, in free])
        return "accepted", receipt


def observe(path):
    """Read committed inventory on a separate connection, independent of replies."""
    with connect(path) as db:
        ids = [i for i, in db.execute("SELECT id FROM holds ORDER BY id")]
        rows = db.execute("SELECT hold_id,node_id FROM allocations ORDER BY 1,2").fetchall()
        if rows != [(i, n) for i in ids for n in ("n1", "n2", "n3")]:
            raise AssertionError("Partial or stray allocation")
        return ids, {"holds": len(ids), "rows": len(rows)}


def read_receipt(path, hold):
    with connect(path) as db:
        terms, = db.execute("SELECT terms FROM holds WHERE id=?", (hold,)).fetchone()
        r = json.loads(terms)
        ids = [n for n, in db.execute(
            "SELECT node_id FROM allocations WHERE hold_id=? ORDER BY node_id", (hold,))]
        return {"hold": hold, "request": r["request_id"], "supplier": r["supplier"],
                "ids": ids, "start": r["start_s"], "end": r["end_s"],
                "price_mills": r["mills_per_gpu_hour"]}


def demo(root):
    # 2027-02-01 through 2028-02-01, exclusive of the ending midnight UTC.
    a = Request("req-a", "buyer-a", "supplier-a", 1_801_440_000, 1_832_976_000, 3000)
    b = a._replace(request_id="req-b", buyer="buyer-b")
    tests = []

    def check(name, passed):
        if not passed:
            raise AssertionError(name)
        tests.append(name)

    race = root / "race.db"
    prepare(race, a, b)
    ready = Barrier(2, timeout=10)

    def compete(r):
        with connect(race) as db:
            screen_says_yes = len(available(db, r)) == r.nodes
        ready.wait()  # Both buyers see the old inventory before either writes.
        return screen_says_yes, reserve(race, r)

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(compete, [a, b]))
    stale = sum(ok for ok, _ in results)
    winners = [i for _, (status, i) in results if status == "accepted"]
    ids, race_counts = observe(race)
    check("two_stale_candidates", stale == 2)
    check("one_atomic_winner", ids == winners and len(ids) == 1 and
          sum(reply == ("unavailable", None) for _, reply in results) == 1)

    retry = root / "retry.db"
    prepare(retry, a)
    changes = [a._replace(**change) for change in (
        {"buyer": "buyer-b"}, {"supplier": "supplier-b"}, {"mills_per_gpu_hour": 3001},
        {"start_s": a.start_s + 1}, {"end_s": a.end_s + 1}, {"nodes": 2}, {"model": "other"}
    )]
    check("changed_terms_before_commit", all(reserve(retry, r) == ("changed_terms", None)
                                              for r in changes) and observe(retry)[0] == [])
    reserve(retry, a)  # Drop the reply after commit. No connection or caller receipt survives.
    before, _ = observe(retry)
    verdict, receipt = reserve(retry, a)
    check("lost_reply_reuses_id", verdict == "reuse" and before == [receipt])
    check("changed_terms_after_commit", all(reserve(retry, r) == ("conflict", None) for r in changes))
    new_key, _ = reserve(retry, a._replace(request_id="fresh"))
    after, retry_counts = observe(retry)
    check("fresh_key_requires_approval", new_key == "unapproved_key" and after == before)

    periods = root / "periods.db"
    overlap = b._replace(start_s=a.end_s - 1, end_s=a.end_s + 3600)
    next_hour = overlap._replace(request_id="next", start_s=a.end_s)
    prepare(periods, a, overlap, next_hour)
    check("partial_overlap", reserve(periods, a)[0] == "accepted" and
          reserve(periods, overlap) == ("unavailable", None) and len(observe(periods)[0]) == 1)
    check("back_to_back", reserve(periods, next_hour)[0] == "accepted" and
          len(observe(periods)[0]) == 2)

    fault = root / "fault.db"
    prepare(fault, a)
    with connect(fault) as db:
        db.execute("UPDATE nodes SET online=0 WHERE id='n3'")
    check("two_nodes_insufficient", reserve(fault, a) == ("unavailable", None) and
          observe(fault)[0] == [])
    with connect(fault) as db:
        db.execute("UPDATE nodes SET online=1 WHERE id='n3'")
        db.execute("""CREATE TRIGGER interrupted BEFORE INSERT ON allocations WHEN NEW.node_id='n3'
                      BEGIN SELECT RAISE(ABORT, 'third row interrupted'); END""")
    try:
        reserve(fault, a)
    except sqlite3.IntegrityError as error:
        check("third_insert_rollback", str(error) == "third row interrupted" and observe(fault)[0] == [])
    else:
        raise AssertionError("Expected simulated interruption")

    return {"verdict": "pass", "synthetic": True, "model": a.model, "nodes": a.nodes,
            "mills_per_gpu_hour": a.mills_per_gpu_hour,
            "race": {"stale_screen_candidates": stale, "accepted": len(winners), **race_counts},
            "retry": {"decision": verdict, "original_id": before[0], "receipt_id": receipt,
                      "new_key": new_key, **retry_counts},
            "receipt": read_receipt(retry, receipt),
            "tests_passed": len(tests), "tests": tests}


if __name__ == "__main__":
    with TemporaryDirectory() as directory:
        print(json.dumps(demo(Path(directory)), separators=(",", ":")))
