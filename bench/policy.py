"""Python reference for valid rows of the experimental compute gate. No imports outside stdlib."""
import json
import sys


def decide(r):
    if r["cost"] == 0 or r["state"] not in ("active","cancelled","completed","new","uncertain"):
        return "invalid"
    if r["conflict"]:
        return "conflict"
    if r["state"] in ("active", "cancelled", "completed"):
        return "reuse"
    if r["state"] == "uncertain":
        return "reconcile"
    if not r["approved"]:
        return "pending"
    if r["spent"] > r["limit"] or r["cost"] > r["limit"] - r["spent"]:
        return "budget"
    return "allow"


def unique(pairs):
    out = dict(pairs)
    if len(out) != len(pairs):
        raise ValueError("duplicate field")
    return out


def validate(raw):
    try:
        r = json.loads(raw.decode("utf-8"), object_pairs_hook=unique)
        if (not isinstance(r, dict) or len(r) != 6
                or type(r["state"]) is not str
                or type(r["conflict"]) is not bool or type(r["approved"]) is not bool
                or any(type(r[k]) is not int or not 0 <= r[k] < 2**64 for k in ("cost", "spent", "limit"))):
            return "invalid"
        return decide(r)
    except (ValueError, KeyError, RecursionError):
        return "invalid"


if __name__ == "__main__":
    f = sys.stdin.buffer
    while raw := f.readline(1026):
        if len(raw) > 1025 or not raw.endswith(b"\n"):
            while raw and not raw.endswith(b"\n"):
                raw = f.readline(1026)
            print("invalid", flush=True)
        else:
            print(validate(raw), flush=True)
