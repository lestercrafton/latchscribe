"""Compare two published computations with fixed local Blood results. No network."""
from pathlib import Path
from hashlib import sha256
import json
import re
import subprocess
import sys

HERE = Path(__file__).resolve().parent
# Scope of this review. None of these values come from a claim.
FIXED = {
    1: ("grok-bot", 60000000, "apfa-self-test-1", 2),
    2: ("wondy", 30000000, "wondy-first-compute-slot", 2),
}
HEX = re.compile(r"[0-9a-f]{64}")


def digest(value):
    return isinstance(value, str) and HEX.fullmatch(value) is not None


def unique(pairs):
    item = dict(pairs)
    if len(item) != len(pairs):
        raise ValueError("duplicate field")
    return item


def read(raw):
    return json.loads(raw.decode("utf-8"), object_pairs_hook=unique)


def compute():
    child = subprocess.run([HERE / ".blood" / "slots"], stdin=subprocess.DEVNULL,
                           capture_output=True, timeout=180, check=True)
    rows = read(child.stdout)
    if ([row["job_id"] for row in rows] != [1, 2] or
            not all(digest(row["computed_sha256"]) for row in rows)):
        raise ValueError("incomplete replay")
    return {row["job_id"]: row["computed_sha256"] for row in rows}


def verify(slot, record, outputs):
    handle, count, seed, rev = FIXED[slot]
    spec = {"kind": "sha256_iter", "params": {"iterations": count, "seed": seed}}
    encoded = json.dumps(spec, sort_keys=True, separators=(",", ":")).encode()
    spec_hash = sha256(encoded).hexdigest()
    result = dict(job_id=slot, handle=handle, expected_revision=rev, expected_job=spec,
                  spec_sha256=spec_hash, computed_sha256=outputs[slot])

    def answer(verdict, reason):
        return dict(result, verdict=verdict, reason=reason)

    try:
        job = record["job"]
        box = record["box_report"]["report"]
        receipt = record["receipt"]["receipt"]
        if any(type(i) is not int or i != slot for i in
               (job["id"], box["job_id"], receipt["job_id"])):
            return answer("contradicted", "wrong_job_id")
        if (job["handle"], receipt["booking"]["handle"]) != (handle, handle):
            return answer("contradicted", "wrong_handle")
        if type(receipt["rev"]) is not int or receipt["rev"] != rev:
            return answer("insufficient_evidence", "unreviewed_revision")
        for observed in (job["job"], receipt["job"]):
            params = observed["params"]
            if (observed["kind"] != spec["kind"] or params != spec["params"]
                    or type(params["iterations"]) is not int):
                return answer("contradicted", "wrong_spec")
        if set(job["job"]) != set(spec):
            return answer("contradicted", "extra_spec_fields")
        for observed in (job, box, receipt["job"]):
            if observed["spec_sha256"] != spec_hash:
                return answer("contradicted", "spec_digest_differs")
        a = box["output_digest_sha256"]
        b = receipt["result"]["output_digest_sha256"]
        if not digest(a) or not digest(b):
            return answer("insufficient_evidence", "malformed_output")
    except (KeyError, TypeError):
        return answer("insufficient_evidence", "missing_fields")
    result.update(box_sha256=a, receipt_sha256=b)
    if a != b:
        return answer("contradicted", "reports_disagree")
    if a != outputs[slot]:
        return answer("contradicted", "both_reports_disagree_with_replay")
    return answer("verified", "job_and_both_outputs_match")


def main(args):
    if args not in ([], ["--record", "1"], ["--record", "2"]):
        raise ValueError("expected no options or --record 1|2")
    outputs = compute()
    if args:
        raw = sys.stdin.buffer.read(1048577)
        if len(raw) > 1048576:
            raise ValueError("record too large")
        results = [verify(int(args[1]), read(raw), outputs)]
    else:
        rows = read((HERE / "receipts.json").read_bytes())
        if type(rows) is not list or len(rows) != 2:
            raise ValueError("need two claims")
        results = [verify(slot, rows[slot - 1], outputs) for slot in FIXED]
    print(json.dumps({"schema": "slot-replay/v1",
                      "scope": "fixed job identity and computation values only",
                      "results": results}, indent=2))
    return max({"verified": 0, "contradicted": 1,
                "insufficient_evidence": 2}[r["verdict"]] for r in results)


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except (ValueError, KeyError, TypeError, OSError, RecursionError, subprocess.SubprocessError):
        print(json.dumps({"schema": "slot-replay/v1", "verdict": "checker_error"}))
        sys.exit(3)
