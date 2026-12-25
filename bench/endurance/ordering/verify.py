"""Require successful, complete reference checks and verify the supplied histories."""
import csv
import json
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent
HCP = "01daaa5206a7504f89ca2582c2d1bd01d1d4a6b2"


def run(*args, payload=None):
    return subprocess.run(args, cwd=ROOT, input=payload, text=True,
                          stdout=subprocess.PIPE, check=True).stdout


def require(condition, message):
    if not condition:
        raise RuntimeError(message)


def verify(hcp, cold, warm):
    require(run("git", "-C", hcp, "rev-parse", "HEAD").strip() == HCP and
            not run("git", "-C", hcp, "status", "--porcelain"), "Need a clean pinned HCP checkout")
    tap = run("node", "--test", "--test-reporter=tap", hcp / "test/runtime.test.js")
    count = len(re.findall(r"^ok \d+ - ", tap, re.M))
    require(count == 54 and re.search(r"^# pass 54$", tap, re.M), "Incomplete HCP run")
    go = run("go", "test", "-count=1", "-json", "github.com/anishathalye/porcupine")
    passed = sum("Test" in event and event["Action"] == "pass"
                 for event in map(json.loads, go.splitlines()))
    require(passed == 140, "Incomplete Porcupine run")
    controls = int(run(sys.executable, "-IB", "approval.py"))
    require(controls == 12, "Incomplete draft controls")

    writer = csv.writer(sys.stdout, lineterminator="\n")
    writer.writerow(("subject", "metric", "count"))
    writer.writerow(("Porcupine", "upstream_pass", passed))
    writer.writerow(("HCP", "upstream_pass", count))
    writer.writerow(("LatchScribe", "adapted_controls_pass", controls))
    for source, path in (("LatchScribe", cold), ("LatchScribe-session", warm)):
        result = json.loads(run("go", "run", ".", payload=path.read_text()))
        require(sum(result["reasons"].values()) == result["calls"] == 816, "Wrong number of calls")
        for name, value in result.items():
            if name != "reasons":
                writer.writerow((source, name, value))
        for name, value in result["reasons"].items():
            writer.writerow((source, name, value))


if __name__ == "__main__":
    if len(sys.argv) not in (2, 4):
        raise SystemExit("Usage: python3 -IB verify.py HCP_CHECKOUT [HISTORIES.jsonl SESSION.jsonl]")
    paths = [Path(p) for p in sys.argv[2:]] or [ROOT / "histories.jsonl", ROOT / "session.jsonl"]
    require(paths[0].read_bytes() != paths[1].read_bytes(), "Need two distinct captures")
    verify(Path(sys.argv[1]).resolve(), *paths)
