"""Generate synthetic comparison traces. Run with python3 -B tests/make_scenarios.py."""
import sys
import tempfile
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from latch import Store, replay


def produce(path, kind):
    host = Store(path, limit=1)
    args = ("writer", "draft.create", "case-1", "", "Site visit", "Tuesday")
    try:
        host._apply(*args, lose_reply=True)
    except TimeoutError:
        host = Store(path)
    else:
        raise RuntimeError("Expected a lost acknowledgement")

    if kind == "changed-content":
        response = host.invoke(*args[:-1], "Wednesday")
        assert response["reason"] == "idempotency_conflict"
        saved = host.invoke("reviewer", "draft.read", "review", target="d-001")
        assert saved["body"] == "Tuesday"
    else:
        host.invoke("writer", "draft.delete", "remove", target="d-001")
        host.approve("remove", "d-001")
        receipt = host.invoke(*args)
        assert receipt["decision"] == "deduplicate"
        result = host.invoke("reviewer", "draft.read", "review", target=receipt["target"])
        assert result["outcome"] == "missing"

    trace = host.trace()
    summary = replay(trace)
    print(kind, summary)
    return trace


if __name__ == "__main__":
    folder = ROOT / "public" / "examples"
    folder.mkdir(exist_ok=True)
    for case in ("changed-content", "late-retry"):
        with tempfile.TemporaryDirectory() as td:
            doc = produce(Path(td) / "test.db", case)
            (folder / f"{case}.json").write_text(json.dumps(doc, indent=2) + "\n", encoding="utf-8")
