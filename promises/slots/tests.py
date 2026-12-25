"""Exercise altered copies of both reduced public records, offline."""
import json
import runpy
from pathlib import Path

here = Path(__file__).resolve().parent
checker = runpy.run_path(str(here / "check.py"))
records = checker["read"]((here / "receipts.json").read_bytes())
outputs = checker["compute"]()
cases = []
for slot, original in enumerate(records, 1):
    for name, expected in (
        ("published", "verified"),
        ("receipt_only", "contradicted"),
        ("same_wrong_output_twice", "contradicted"),
        ("result_missing", "insufficient_evidence"),
        ("changed_job", "contradicted"),
        ("new_revision", "insufficient_evidence"),
        ("other_slot", "contradicted"),
        ("wrong_spec_digest", "contradicted"),
    ):
        record = json.loads(json.dumps(original))
        receipt = record["receipt"]["receipt"]
        box = record["box_report"]["report"]
        if name in ("receipt_only", "same_wrong_output_twice"):
            receipt["result"]["output_digest_sha256"] = "0" * 64
        if name == "same_wrong_output_twice":
            box["output_digest_sha256"] = "0" * 64
        if name == "result_missing":
            del receipt["result"]
        if name == "changed_job":
            record["job"]["job"]["params"]["iterations"] -= 1
        if name == "new_revision":
            receipt["rev"] += 1
        if name == "other_slot":
            box["job_id"] = 3 - slot
        if name == "wrong_spec_digest":
            receipt["job"]["spec_sha256"] = "0" * 64
        result = checker["verify"](slot, record, outputs)
        if result["verdict"] != expected:
            raise RuntimeError((slot, name, expected, result["verdict"]))
        cases.append(dict(job_id=slot, case=name, verdict=expected, reason=result["reason"]))
print(json.dumps(dict(passed=len(cases), cases=cases), indent=2))
