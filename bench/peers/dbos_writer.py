"""DBOS 3.9.0 with a local SQLite system database and transactional draft datasource."""
import json
import os
import sqlite3
import sys
import time
from contextlib import closing
from importlib.metadata import version
from pathlib import Path


def local_only(event, args):
    if event in {"socket.bind", "socket.connect", "socket.getaddrinfo", "socket.sendto"}:
        raise RuntimeError("This benchmark runs offline")


def configure_sqlite(db, record):
    db.execute("PRAGMA synchronous=FULL")
    if (db.execute("PRAGMA journal_mode").fetchone() != ("wal",) or
            db.execute("PRAGMA synchronous").fetchone() != (2,)):
        raise RuntimeError("Expected SQLite WAL and FULL synchronization")


def main(directory, mode):
    os.umask(0o077)
    directory.mkdir(parents=True, exist_ok=True, mode=0o700)
    os.chdir(directory)
    os.environ.update(HOME=str(directory), PWD=str(directory), TMPDIR=str(directory))
    for name in list(os.environ):
        if name.startswith(("DBOS_", "OTEL_")):
            del os.environ[name]
    sys.addaudithook(local_only)
    if version("dbos") != "3.9.0":
        raise RuntimeError("Expected DBOS 3.9.0")

    import sqlalchemy as sa
    from dbos import DBOS, SQLAlchemyDatasource, SetWorkflowID

    system = directory / "system.db"
    drafts = directory / "drafts.db"
    for path in (system, drafts):
        with closing(sqlite3.connect(path)) as db:
            db.execute("PRAGMA journal_mode=WAL")
            configure_sqlite(db, None)
    # Apply FULL to every connection DBOS opens, including pooled connections.
    sa.event.listen(sa.engine.Engine, "connect", configure_sqlite)
    DBOS(config={
        "name": "local-draft-benchmark",
        "application_version": "1",
        "system_database_url": f"sqlite:///{system}",
        "log_level": "ERROR",
        "enable_otlp": False,
        "auto_upgrade": False,
    })
    source = SQLAlchemyDatasource.create(f"sqlite:///{drafts}")
    cases = [(f"op-{i}", "Message", f"Draft {i}") for i in range(500)]
    with source.engine.begin() as conn:
        conn.exec_driver_sql("CREATE TABLE IF NOT EXISTS drafts("
                             "id TEXT PRIMARY KEY, subject TEXT NOT NULL, body TEXT NOT NULL)")
        n = conn.exec_driver_sql("SELECT count(*) FROM drafts").scalar_one()
        if n != (len(cases) if mode == "repeat" else 0):
            raise RuntimeError("Wrong starting draft count")

    @source.transaction()
    def save(subject, body):
        # DBOS commits the step checkpoint and the draft in the same transaction.
        conn = source.sql_session().connection()
        n = conn.exec_driver_sql("SELECT count(*) FROM drafts").scalar_one()
        key = f"d-{n + 1:03d}"
        conn.exec_driver_sql("INSERT INTO drafts VALUES(?,?,?)", (key, subject, body))
        return key

    @DBOS.workflow()
    def create(subject, body):
        return save(subject, body)

    try:
        DBOS.launch()
        for phase in (("first", "repeat") if mode == "both" else (mode,)):
            ids = []
            start = time.perf_counter_ns()
            for operation, subject, body in cases:
                with SetWorkflowID(operation):
                    ids.append(create(subject, body))
            elapsed = time.perf_counter_ns() - start
            with closing(sqlite3.connect(drafts)) as db:
                rows = db.execute("SELECT id, subject, body FROM drafts ORDER BY rowid").fetchall()
            expected = [(f"d-{i + 1:03d}", s, b) for i, (_, s, b) in enumerate(cases)]
            if rows != expected or ids != [r[0] for r in rows]:
                raise RuntimeError("DBOS returned an unexpected draft ID or saved incorrect rows")
            print(json.dumps(dict(phase=phase, ns=elapsed, ids=ids)), flush=True)
    finally:
        DBOS.destroy()
        source.engine.dispose()


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[2] not in {"first", "repeat", "both"}:
        raise SystemExit("Usage: dbos_writer.py DIR first|repeat|both")
    main(Path(sys.argv[1]).resolve(), sys.argv[2])
