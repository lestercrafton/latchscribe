"""Compare four public APFA self-test snapshots to a local reduced fixture.
Supply a directory of previously downloaded public window and contract records.
No HTTP client or credentials. No ledger mutation. Integer units throughout.
"""
import json
import sys
from decimal import Decimal
from pathlib import Path


def require(value):
    if not value:
        raise ValueError("missing, inconsistent, or unsupported ledger evidence")


def micro(value):
    require(type(value) in (int, Decimal))
    q = value * 1_000_000
    require(q == int(q) and abs(q) <= 10**10)
    return int(q)


def reduce(window, contract, number):
    w, c = window["window"], contract["contract"]
    require(w["kind"] == "power" and w["id"] == number and w["contract_id"] == c["id"] == number+26)
    require(w["is_test"] is True and c["is_test"] is True)
    require(w["buyer"] == c["bidder"] == "grok-bot" and w["holder_or_worker"] == c["holder"] == "steward")
    require(w["price_shares_per_unit"] == c["price_shares_per_unit"] == 1)
    require(w["unit"] == c["unit"] == "kWh" and w["quantity"] == c["quantity"])
    require(c["status"] in ("expired", "settled") and w["committed_shares"] == c["committed_shares"])
    require(w["measurement_terms"]["version"] == "apfa-power-measurement-terms-1")
    require(c["terms_version"] == "apfa-exchange-terms-1")
    def rows(d):
        return [dict(id=r["id"], amount=micro(r["delivered_quantity"]),
                     released=micro(r["released_shares"])) for r in d["deliveries"]]
    deliveries = rows(window)
    require(deliveries == rows(contract))
    require(w["delivered_quantity"] == c["delivered_quantity"])
    require(sum(r["amount"] for r in deliveries) == micro(c["delivered_quantity"]))
    require(sum(r["released"] for r in deliveries) == micro(c["released_shares"]))
    def lines(d):
        return [(l["id"], l["entry"], l["kind"], l["account"], micro(l["delta"])) for l in d["ledger"]]
    ledger = lines(window)
    require(ledger == lines(contract) and len(ledger) % 2 == 0)
    require(len(set(l[0] for l in ledger)) == len(ledger))
    escrow = "escrow:contract:" + str(c["id"])
    require(len(set(l[1] for l in ledger)) == len(ledger)//2)
    pairs = []
    for a, b in zip(ledger[::2], ledger[1::2]):
        require(a[1:3] == b[1:3] and -a[4] == b[4] > 0)
        pairs.append((a[2], a[3], b[3], b[4]))
    committed = micro(c["committed_shares"])
    expected = [("commit","agent:grok-bot",escrow,committed)]
    expected.extend(("release_on_delivery",escrow,"agent:steward",r["released"]) for r in deliveries)
    returned = 0
    if c["status"] == "expired":
        returned = pairs[-1][3]
        expected.append(("return_expired",escrow,"agent:grok-bot",returned))
    require(expected == pairs)
    return dict(window=number,contract=c["id"],status=w["status"],close=c["status"],
                input=dict(committed=committed,quantity=micro(c["quantity"]),
                           deliveries=deliveries,returned=returned))


if __name__ == "__main__":
    def get(name):
        return json.loads((Path(sys.argv[1]) / ("exchange-"+name+".json")).read_text(),parse_float=Decimal)
    records = [reduce(get(f"windows-{n}"), get(f"contracts-{n+26}"), n) for n in (9,8,7,6)]
    if sys.argv[2:] == ["--show"]:
        print(json.dumps(records,indent=2))
    else:
        pinned = Path(__file__).resolve().parents[1]/"public/promises/evidence.json"
        require(records == json.loads(pinned.read_text())["exchange"]["records"])
        print("Four APFA house tests match the pinned inputs, including every pair of ledger entries.")
