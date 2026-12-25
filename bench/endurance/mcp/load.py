"""JSLEEKR/mcpbench adapter. Disposable local drafts, real stdio Session, Blood and SQLite."""
import csv
import io
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve()
ROOT = HERE.parents[3]
sys.path.insert(0, str(ROOT))
from latch import PolicySession, Store
from mcp_stdio import Session, serve

COUNT = 120


def bridge(policy_session=None, reuse=False):
    # mcpbench sends only tools/call. Complete a real handshake on this same Session.
    os.umask(0o077)
    session = Session(Store("scratch.db", limit=COUNT, task_id="local-load", session=policy_session), "writer")
    version = "2025-11-25"
    init = {"jsonrpc": "2.0", "id": "init", "method": "initialize",
            "params": {"protocolVersion": version, "capabilities": {},
                       "clientInfo": {"name": "mcpbench-adapter", "version": "1"}}}
    notified = {"jsonrpc": "2.0", "method": "notifications/initialized"}
    preface = "\n".join(map(json.dumps, [init, notified])) + "\n"
    reply = io.BytesIO()
    serve(session, io.BytesIO(preface.encode()), reply)
    assert json.loads(reply.getvalue())["result"]["protocolVersion"] == version
    assert session.state == "ready"
    if reuse:
        with session.store.connected():
            serve(session, sys.stdin.buffer, CheckedOutput())
    else:
        serve(session, sys.stdin.buffer, CheckedOutput())


class CheckedOutput:
    # mcpbench measures JSON-RPC errors only. Reject application errors too.
    def write(self, line):
        result = json.loads(line)["result"]
        assert result["isError"] is False
        outcome = json.loads(result["content"][0]["text"])["outcome"]
        assert outcome in ("created", "reused")
        sys.stdout.buffer.write(line)

    def flush(self):
        sys.stdout.buffer.flush()


def run(binary, concurrency, repeated, mode):
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        scenario = {
            "name": "retry" if repeated else "distinct",
            "transport": {"type": "stdio", "cmd": sys.executable, "args": ["-IB", str(HERE), "--bridge", mode]},
            "workload": {"requests": COUNT, "concurrency": concurrency, "timeout": "10s"},
            "tools": [{"name": "draft_create", "weight": 1,
                       "args": {"key": "k{{.Iter}}", "subject": "Local test",
                                "body": "Identical" if repeated else "Synthetic {{.Iter}}"}}],
        }
        (folder / "run.yml").write_text(json.dumps(scenario))
        raw = subprocess.check_output([binary, "run", "--scenario", "run.yml", "--output", "json"],
                                      cwd=folder, timeout=60)
        report = json.loads(raw)
        with sqlite3.connect(folder / "scratch.db") as db:
            saved = 1 if repeated else COUNT
            assert db.execute("SELECT spent FROM settings").fetchone() == (saved,)
            assert db.execute("SELECT count(*) FROM receipts WHERE state='applied'").fetchone() == (saved,)
            assert db.execute("SELECT count(*),count(distinct body) FROM drafts").fetchone() == (saved, saved)
            assert db.execute("SELECT count(*) FROM task_attempts").fetchone() == (COUNT,)
            rows = [json.loads(r[0]) for r in db.execute("SELECT event FROM journal ORDER BY seq")]
            assert len(rows) == COUNT
            assert [e["outcome"] for e in rows] == ["created"]*saved + ["reused"]*(COUNT-saved)
            assert {e["target"] for e in rows} == {f"d-{n+1:03d}" for n in range(saved)}
        summary = report["summary"]["overall"]
        assert summary["ok"] == COUNT and summary["errors"] == 0
        latency = summary["latency"]
        assert latency["sample_count"] == COUNT
        return [mode, scenario["name"], concurrency, summary["ok"], summary["errors"], saved, COUNT-saved,
                round(report["throughput_per_sec"], 4), latency["p50"], latency["p95"], latency["p99"]]


def measure(binary, paired=False):
    writer = csv.writer(sys.stdout, lineterminator="\n")
    writer.writerow(["trial", "policy", "workload", "concurrency", "ok", "errors", "created", "reused",
                     "calls_per_second", "p50_ns", "p95_ns", "p99_ns"])
    cases = [(1, False), (16, True), (1, True), (16, False)]
    for trial in range(6 if paired else 3):
        for concurrency, repeated in cases[trial:] + cases[:trial]:
            modes = ["session", "connected"] if paired else ["process", "session"]
            if trial % 2:
                modes.reverse()
            for mode in modes:
                writer.writerow([trial + 1, *run(binary, concurrency, repeated, mode)])
                sys.stdout.flush()


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Enable assertions")
    if sys.argv[1:] == ["--bridge", "process"]:
        bridge()
    elif sys.argv[1:] == ["--bridge", "session"]:
        with PolicySession() as p:
            bridge(p)
    elif sys.argv[1:] == ["--bridge", "connected"]:
        with PolicySession() as p:
            bridge(p, True)
    elif len(sys.argv) == 3 and sys.argv[1] == "--compare-db":
        measure(str(Path(sys.argv[2]).resolve()), paired=True)
    elif len(sys.argv) == 2:
        measure(str(Path(sys.argv[1]).resolve()))
    else:
        raise SystemExit("Pass path to mcpbench")
