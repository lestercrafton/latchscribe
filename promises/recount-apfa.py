"""Read a local APFA ledger response and contract files. Amounts only."""
from collections import defaultdict
from decimal import Decimal
import json
from pathlib import Path
import sys


def require(ok, message):
    if not ok:
        raise ValueError(message)


def read(path):
    return json.loads(Path(path).read_bytes(), parse_float=Decimal)


def micros(value):
    require(type(value) in (int, Decimal), "Expected numeric work shares")
    amount = Decimal(value) * 1_000_000
    require(amount == int(amount), "Fractional microshare")
    return int(amount)


def recount(folder):
    ledger = read(folder / "ledger.json")
    contracts, flags, entries = {}, {}, defaultdict(int)
    rows = ledger["items"]
    require(rows and len(rows) == ledger["count"], "Empty or incomplete export")
    require([r["id"] for r in rows] == list(range(1, len(rows)+1)), "Ledger gap or duplicate")
    for item in rows:
        delta = micros(item["delta"])
        entries[item["entry"]] += delta
        cid = item["contract_id"]
        if item["account"] != f"escrow:contract:{cid}":
            continue
        require(type(cid) is int and cid > 0, "Invalid contract ID")
        require(flags.setdefault(cid, item["is_test"]) == item["is_test"], "Mixed test flags")
        row = contracts.setdefault(cid, dict(committed=0, released=0, returned=0, remaining=0))
        kind = item["kind"]
        if kind == "commit" and delta > 0:
            row["committed"] += delta
        elif kind.startswith("release_") and delta < 0:
            row["released"] -= delta
        elif kind.startswith("return_") and delta < 0:
            row["returned"] -= delta
        else:
            raise ValueError("Unrecognized escrow movement")
        row["remaining"] += delta
        require(row["remaining"] >= 0, f"Unfunded movement for {cid}")
    observed = {f"escrow:contract:{k}": v["remaining"] for k, v in contracts.items()}
    balances = [b for b in ledger["balances"] if b["account"].startswith("escrow:contract:")]
    published = {b["account"]: micros(b["balance"]) for b in balances}
    require(contracts and not any(entries.values()) and len(published) == len(balances)
            and observed == published, "Unbalanced entries or escrow balance mismatch")
    for cid, row in contracts.items():
        data = read(folder / f"c{cid}.json")
        s = data["escrow_summary"]
        require(data["contract"]["id"] == cid and s["unit"] == "noncash_work_shares"
                and s["check"] == "computed", f"Unavailable summary for {cid}")
        for field, expected in row.items():
            require(micros(s[field + "_shares"]) == expected, f"Mismatch for {cid} {field}")
    return dict(ledger_lines=len(rows), contracts=len(contracts), matched_amounts=len(contracts)*4,
                non_test=sorted(k for k in flags if flags[k] == 0),
                remaining_microshares={k: v["remaining"] for k, v in contracts.items() if v["remaining"]})


if __name__ == "__main__":
    print(json.dumps(recount(Path(sys.argv[1])), indent=2))
