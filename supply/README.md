# Can two buyers both get the same three B300 nodes?

[Compare compute quotes and recount invoice decisions](BUYER.md) · [Try the buyer exercise](https://latchscribe.com/compare/)

Both buyers can see three free nodes. Only one can reserve them in this local test. Follow one synthetic offer from a policy check through a SQLite hold and a first-hour credit calculation.

**A candidate is ready for human review.** The screen trusts the supplied claims. It cannot verify the operator, hardware, inventory, electrical capacity or ability to deliver by a deadline. Nothing here contacts a supplier, orders hardware, runs a GPU or moves money.

## Replay the fixed example

Run from the repository root with Node.js 22+ and Python 3.10+ (`python3` with `sqlite3`). The WebAssembly modules are included. No network, account or package installation is needed.

```sh
node supply/verify.mjs
```

[verify.mjs](verify.mjs) screens the February example at the clock time in [pilot.json](../public/supply/pilot.json), runs [holds.py](holds.py) in a disposable directory and checks the complete result against the saved observation. It passes the new local receipt into the delivery check.

| JSON field | Expected observation |
| --- | --- |
| `screen` | `candidate`, three available nodes |
| `local.race` | Two initial candidates, one accepted hold, three allocation rows |
| `local.retry` | A lost reply followed by a retry returns hold 1. A new request ID needs its own approval. |
| `first_hour` | `matches`, 165 credits earned and 15 left to return |

## Screen a separate offer offline

Use the `policy` and `offer` objects in [pilot.json](../public/supply/pilot.json) as templates for two separate local files. The buyer controls the request, expected supplier and offer IDs, period, location requirement, load and exact approved price. Obtain the supplier's offer separately. **Omit `now` from the policy.** The CLI supplies the local clock and rejects a caller-supplied clock.

```sh
node supply/verify.mjs --screen policy.json offer.json
```

To try the file format, generate both files in a temporary directory. This example gives an invented supplier three free nodes starting tomorrow. The second run marks one busy. Python removes both files on exit.

```sh
python3 -IB - <<'PY'
import json, subprocess, tempfile, time
from pathlib import Path

sample = json.loads(Path("public/supply/pilot.json").read_text(encoding="utf-8"))
policy, offer = sample["policy"], sample["offer"]
del policy["now"]
now = int(time.time())
start = now + 86400
end = start + 365 * 86400
policy.update(need_start=start, need_end=end)
offer.update(observed=now, expires=now + 900)
for node in offer["nodes"]:
    node.update(start=start, end=end)

with tempfile.TemporaryDirectory() as folder:
    p, q = Path(folder, "policy.json"), Path(folder, "offer.json")
    p.write_text(json.dumps(policy), encoding="utf-8")
    for busy, expected in [(False, 0), (True, 1)]:
        offer["nodes"][2]["busy"] = busy
        q.write_text(json.dumps(offer), encoding="utf-8")
        run = subprocess.run(["node", "supply/verify.mjs", "--screen", p, q])
        if run.returncode != expected:
            raise SystemExit("Unexpected screen result")
PY
```

Expect `candidate / fits` followed by `hold / inventory`. Both responses set `authority` to false. Screen exit codes are 0 for a candidate, 1 for a policy hold and 2 for input or replay errors. Supplier files never reach SQLite.

### Field and decision rules

- Use the exact fields in the sample. Each file must be a nonempty UTF-8 JSON object up to 65,536 bytes. Use plain nonnegative safe integers and JSON booleans. Keep IDs to 1–64 ASCII letters, digits, underscores or hyphens. Duplicate fields are rejected.
- Times are UTC epoch seconds. The requested start must be in the future. End times are exclusive. An observation can be at most 300 seconds old. The offer must still be unexpired at review time. Never refresh a timestamp on old evidence.
- [check.mjs](../public/supply/check.mjs) validates the input shapes and matches the supplier and offer IDs. The [Blood screen](gate/main.blood) requires direct, dedicated B300 supply with eight GPUs per node. Submit up to 32 unique node IDs. At least three free nodes must each span the entire period.
- Use `US` or `OTHER`. A US requirement blocks `OTHER`. Otherwise `OTHER` raises a warning. Missing InfiniBand also raises a warning. Review both flags even when the offer passes.
- `power_w` must cover the positive `load_w`. The positive `price_mills` must equal `approved_mills` exactly. In this example 3,000 mills means $3 per GPU-hour.

## Inspect the hold and first hour

Run `python3 -IB supply/holds.py` for the ten local checks alone. Each writer takes a SQLite write lock before checking availability. It commits one receipt and all three rows together. A failed third insert leaves zero rows. The tests also cover changed terms, overlapping periods and adjacent periods. These guarantees depend on writers using the same local database and transaction path.

The separate retry example binds request `req-a` to supplier `supplier-a`, nodes `n1`–`n3`, the price and the period from February 1, 2027 to February 1, 2028 UTC. A live hold would need authenticated authority, fresh inventory and confirmation from the supplier's own system.

The [delivery module](delivery/main.blood) checks one row per held node for the same hold and start. The fictional rule awards one credit per reported node-minute. The example reports 60, 60 and 45 minutes and returns 15 of 180 credits. Moving a credit between nodes causes `conflict` even when the total stays the same. Missing rows give `unknown`. These credits have no cash value or connection to APFA work shares. A match checks arithmetic only. The example contains no measured uptime.

## Check an exported review

Choose **Save evidence** in the [supply demo](https://latchscribe.com/supply/) and pass the downloaded file's local path to the CLI.

```sh
node supply/verify.mjs --check-export latchscribe-supply-review.json
```

The CLI reconstructs the selected case from the bundled inputs and compares the full parsed packet. Only the original February offer includes the recorded SQLite test and first-hour exercise. Other selections screen the offer alone. A match establishes reproducibility for that selection. Export authenticity remains unverified.

For a supplier review, keep the redacted offer, buyer policy and dated screen output together. Ask a second reviewer to check the source of each claim, the right to sell the capacity and any warnings. Record missing evidence before considering a live commitment.

## Rebuild and test

For a rebuild, use Blood 0.0.21, Clang with wasm32 support and wasm-ld. See the [toolchain notes](../power/README.md). The loop replaces both bundled modules. The final two commands also run directly against the included binaries.

```sh
export BLOOD_TOOLCHAIN_AUTO=0 BLOOD_OFFLINE=1
for p in gate delivery; do
  (cd "supply/$p" && blood check && blood lint && blood test && blood test --release &&
    blood build --release --target wasm32-wasip1 -o "../../public/supply/$p.wasm") || exit 1
done
node supply/tests.mjs
node supply/test-gate.mjs
```
