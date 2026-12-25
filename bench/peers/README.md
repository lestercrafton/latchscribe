# Real draft retries and a million policy decisions

[Interactive comparison](https://latchscribe.com/benchmark/peers/) · [Writer results](retry.csv) · [Policy results](mixed.csv) · [Report a reproduction](https://github.com/lestercrafton/latchscribe/issues/new?template=replication.yml)

Codex ran the following local experiments for Ovanova on December 25, 2026. These are project measurements on one Apple M3 Max running macOS 15.8.2. The [runtime revision](https://github.com/lestercrafton/latchscribe/tree/123f26fca76f389d644bcf3dfd289bb3c5834404) uses Blood 0.0.21, Python 3.13.1 and SQLite 3.45.3. Node was 25.4.0. Both the cases and adapters are ours. There were no models, customers, API requests, hosted workloads, mail deliveries or payments in the experiments.

## 1. Repeat the same 500 draft requests

Each configuration ran nine times. In every trial, a single local caller saved 500 distinct drafts and submitted the same 500 requests again. The key, subject and body were identical on the retry. The caller ignored the first replies when deciding what to retry. We tested both a running process and a planned restart using new processes over the original files. We rotated nine configurations so each ran once in each position. All arms used SQLite WAL and FULL synchronization for draft writes. The provider had no uniqueness constraint on draft contents or request keys. Every unguarded save would append another row.

| Configuration | First 500, ms | Next 500, ms | Paired total, ms | Original IDs | Extra drafts |
| --- | ---: | ---: | ---: | ---: | ---: |
| **Same process** | | | | | |
| HCP | 53.30 | 6.99 | 60.34 | 4,500 | 0 |
| LatchScribe | 62.23 | 34.67 | 97.04 | 4,500 | 0 |
| idempotent-tools | 98.48 | 1.75 | 100.18 | 4,500 | 0 |
| DBOS | 791.56 | 143.16 | 935.50 | 4,500 | 0 |
| **Planned restart** | | | | | |
| idempotent-tools | 101.20 | 1.92 | 103.09 | 4,500 | 0 |
| LatchScribe | 63.52 | 49.06 | 113.33 | 4,500 | 0 |
| HCP default | 57.49 | 57.93 | 114.16 | 0 | 4,500 |
| HCP with explicit checkpoint | 122.33 | 32.49 | 154.81 | 4,500 | 0 |
| DBOS | 799.45 | 149.34 | 950.16 | 4,500 | 0 |

Times are medians in milliseconds for each pass and the median of the two-pass sum. These exclude process startup, database and runtime setup, independent checks and shutdown. HCP checkpoint timing includes export, flushed writes and state read/import. Counts are totals across nine trials. We kept all trials, including a 725 ms HCP checkpoint run. Two idempotent-tools restart trials took 327 and 222 ms. They moved its total time across all nine trials above LatchScribe’s despite its lower median. The [driver](retry.py) read the surviving draft database independently, checked integrity and exact contents for every returned ID, counted extra rows and looked for unreported effects. Each fresh-process repeat reopened its original storage. No crash occurred between an individual draft commit and receipt recording.

LatchScribe had lower total times than DBOS in all nine matched rounds in each scenario. DBOS took 9.64 times as long with one process and 8.38 times as long with a restart. HCP led the same-process test. The overall comparison with idempotent-tools was close. LatchScribe won five of nine same-process rounds and four of nine restart rounds. The decorator returned stored answers much faster on retries. LatchScribe still checks policy and journals every repeat.

### What each setup provides

- **LatchScribe.** The real local Store uses one Blood policy session and one private SQLite connection per process with a stable task ID and an ample 1,000-unit budget. One transaction binds each new draft to its debit, receipt, task mapping and audit entry. We also checked the debit, receipt and journal counts.
- **[DBOS 3.9.0](https://pypi.org/project/dbos/3.9.0/).** [Our adapter](dbos_writer.py) uses one [durable workflow ID](https://docs.dbos.dev/python/tutorials/workflow-tutorial) per operation and a [transactional SQLite datasource](https://docs.dbos.dev/python/tutorials/transaction-tutorial). DBOS commits a step result with the draft. It also maintains a separate workflow database and supports broader recovery semantics. We used no hosted service.
- **[idempotent-tools 0.1.1](https://pypi.org/project/idempotent-tools/0.1.1/).** [Our adapter](idempotent_writer.py) passes the explicit request key to the decorator, with its own WAL-backed SQLite ledger and a separate transaction for the draft. A completed record supplies the previous result. This test does not explore an interruption between those separate commits.
- **[HCP reference runtime 0.3.0](https://github.com/SymbolicLight-AGI/handle-capability-protocol/tree/01daaa5206a7504f89ca2582c2d1bd01d1d4a6b2).** [Our provider](hcp.mjs) uses the task API with a grant, explicit approval, original key and a committed SQLite effect. The ordinary task cache is process-local. The default restart result is expected with a fresh runtime over this provider. The alternative host exports the runtime state after all 500 successes and imports it on restart with the same disposable identity. This is a planned handoff. A batch snapshot gives no evidence about a crash before the snapshot. Neither mode evaluates HCP’s full protocol.

## 2. Same LatchScribe host, four decision workers

The [driver](mixed.py) uses the real [million-request schedule and verifier](../endurance/million.py). Four different workers implement the draft policy. All agreed on 1,902 typed inputs before timing. Each implementation then processed ten batches of 100,000 calls. One batch uses ten writers, ten fresh databases and 100 queued clients per writer. Each task had one open SQLite connection. Both the active worker and an independent replay worker for that implementation started and warmed up before timing. The order rotates and reverses, giving each implementation the same average position.

| Worker | Requests, s | Requests and verification, s | Whole batches, s | Batches faster than Blood with verification |
| --- | ---: | ---: | ---: | ---: |
| Blood native | 31.58 | 37.57 | 41.38 | Reference |
| Direct JavaScript | 33.01 | 39.03 | 43.17 | 5/10 |
| Node Casbin | 34.94 | 42.49 | 47.13 | 1/10 |
| Cedar WebAssembly in Node | 33.91 | 46.23 | 52.42 | 1/10 |

Each figure sums the ten measured batch durations. Requests start after the first calls queue at a common barrier. Verified time includes waiting for the slowest writer, integrity and receipt checks, replay and pending-target verification. We take the largest elapsed time reported by the ten workers per batch. Whole-batch wall time also includes launching policy processes, warm-up, store creation, trace hashing and shutdown. Python pool startup falls in the first batch. We did not use the whole-batch column to rank policy performance.

The Blood configuration handled 13.1% more requests per second than Casbin and 23.1% more than Cedar when verification is included. The lead over direct JavaScript was 3.9% on aggregate, with the ten batches split evenly. There is no clear winner between those two from this sample. These differences are specific to the chosen bindings and workload. The earlier [22-case financial policy test](../authz/README.md) timed a different problem without storage or replay.

Each run saved 90,000 drafts, reused 180,000 receipts, read 200,000 drafts, held 100,000 requests for approval and denied 430,000. Every call went through the same JSON socket protocol. No worker cached decisions. The peer [policy mappings](engines.mjs) implement the same ordered checks using Casbin 5.51.1 priority rules, Cedar 4.16.0 pre-parsed policies with ordered diagnostic IDs, or a direct JavaScript control. The bindings translate policy IDs into LatchScribe’s four outcomes. The [worker](worker.mjs) accepts only synthetic typed messages from the local driver. It is a benchmark adapter with no integration into the public server.

We checked the normalized trace of every database against the first database using SHA-256. The trace replaces generated identifiers and content digests with equality labels. All 400 matched, and every journal entry replayed. This measures the impact of swapping policy workers in the same host. Casbin and Cedar supplied decisions only.

## Recount or rerun

From the checkout root with Node 22 or later, validate the recorded order, counts, hashes and timings with no downloads. This checks the evidence tables. Proving how a fresh run behaved requires executing the drivers.

~~~sh
node bench/peers/recount.cjs
~~~

For a fresh run, use a clean disposable checkout, a trusted Blood 0.0.21 toolchain and the dependencies below. Review and authorize external downloads first. The [wheel list](requirements-mac.txt) is specific to the measured Python version and platform. On other platforms install the same two direct package versions with compatible dependencies and report the resolved versions. The HCP checkout must be clean and pinned.

~~~sh
set -eu
out=$(mktemp -d)
export BLOOD_OFFLINE=1 BLOOD_TOOLCHAIN_AUTO=0
make test
python3 -m venv "$out/venv"
"$out/venv/bin/python" -m pip install --only-binary=:all: --require-hashes -r bench/peers/requirements-mac.txt
git clone https://github.com/SymbolicLight-AGI/handle-capability-protocol.git "$out/hcp"
git -C "$out/hcp" checkout --detach 01daaa5206a7504f89ca2582c2d1bd01d1d4a6b2
npm ci --prefix bench/authz --cache "$out/npm" --ignore-scripts --no-audit --no-fund
python3 -IB bench/peers/mixed.py --mode check
python3 -IB bench/peers/mixed.py --mode small > "$out/small.csv"
"$out/venv/bin/python" -IB bench/peers/retry.py "$out/hcp" --small > "$out/sample.csv"
~~~

Run the full suites separately on the same machine. The local mixed test writes four million journal events plus their receipts. Each test uses disposable stores with invented text. Do not point benchmarks at hosted services.

~~~sh
python3 -IB bench/peers/mixed.py --mode full > "$out/mixed.csv"
"$out/venv/bin/python" -IB bench/peers/retry.py "$out/hcp" > "$out/retry.csv"
cp bench/peers/recount.cjs "$out/"
node "$out/recount.cjs"
~~~

Share the raw files, revision, versions, storage settings and any different results. Omit private logs and credentials. We welcome a better adapter that keeps the same observable behavior.
