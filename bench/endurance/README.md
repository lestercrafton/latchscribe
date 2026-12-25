# One million calls and two ways to lose a reply

[Interactive results](https://latchscribe.com/benchmark/endurance/) · [Share a reproduction](https://github.com/lestercrafton/latchscribe/discussions/4) · [Earlier task-ID benchmark](../retries/README.md)

The question is whether the local draft runtime can enforce authority and budget, preserve committed work across interruption and explain its decisions. Codex ran these experiments for Ovanova on December 25, 2026, with synthetic data. The first tests ran on one Mac. We then repeated the workload on a GitHub-hosted Linux runner and tested an optional SQLite change. See the [second machine, new Mac controls and complete paired results](replication/README.md). All runs are self-reported. There was no model, email transport, paid API, external transaction or live service under load.

## Recount first

Run from the root of the LatchScribe checkout with Node 22 or later and Python 3.11 or later. These checks require no packages or network access.

```sh
node bench/endurance/recount.cjs
python3 -IB bench/endurance/recovery/recount.py
```

The first command checks the published schedule, counts, target summaries, recovery times and arithmetic from the saved files. The second checks the recovery grids against their control rows. To test a new runtime, rerun the experiments. To check ordering independently, replay the saved histories with [the Go model](ordering/README.md#verify-and-reproduce). The summary files alone cannot establish what happened on the test machine.

## Six public tools, six distinct questions

| Question | Test | Measured outcome |
| --- | --- | --- |
| Could these calls have happened in a valid order? | [Porcupine](ordering/README.md) with an independent Go model | 96 of 96 histories fit. All 384 deliberately altered histories failed. |
| Does one approval authorize only one specified deletion? | [HCP-inspired checks](ordering/README.md#hcp-inspired-draft-controls) | All 12 adapted controls passed. HCP's own 54 tests ran separately. |
| What if a caller gets an ambiguous reply? | [AgentRetry](recovery/README.md) applied to local drafts | 181 extra writes with keys alone, zero with a trusted task ID. Each mode covered 4,064 episodes. Callers still escalated 1,072 times and left 312 writes undone. |
| Do side effects match the business contract? | [Agent Effects Testkit](recovery/README.md#agent-effects-testkit) with a draft adapter | 14/15 with caller keys and 15/15 with task IDs. Six per mode stopped at upstream preflight. |
| What does the user wait for? | [mcpbench](mcp/README.md#local-writer-load) on local standard I/O | Across 24 bursts, 2,880 calls and zero observed errors. Distinct writes at concurrency one increased from 308 to 1,164 calls/s when the policy process stayed open. The 120 calls/minute session limit still applies. |
| Does the HTTP demo conform? | [MCP conformance](mcp/README.md#http-compatibility) on loopback | The fix improved wire checks from 84/88 to 88/88. The broader suite still reported 79 failures, four warnings and five skips. See both raw reports and the classification. |

The public tools supply workloads, validation or reference implementations. Their authors did not certify LatchScribe. No combined score or cross-product ranking follows from this table.

## The original million-call workload

[Per-store counts and timing](million.csv) · [Counter readings](measurement.txt) · [Pending approval checks](approvals.csv) · [Runner](million.py)

Ten spawned Python workers each ran 100 asynchronous clients on a separate database. A barrier held all 1,000 initial requests until submission. One writer drained each database's queue in FIFO order. Each client had at most one request outstanding. Each database used SQLite WAL. An idle connection held WAL open in both configurations. In the original run the writer opened a separate connection for each call. With reuse, each task held a connection for its batch. Both modes used a new transaction with synchronous FULL per call. Ten batches of 100,000 calls used 100 disposable databases, each within the 10,000-entry replay limit. This tests 1,000 logical clients on one host. The concurrency of the writers was ten.

Every call invokes the actual local Blood policy. The million uses the optional persistent session. A separate process per store replayed the redacted journal from the initial state. Replaying a row checks its decision, reason, outcome, target and quota progression. Replay uses canonical operation IDs. The runner also checks database integrity, the actual text of every draft, application receipts, attempt mappings and quota. An independent read-only pass checks which exact draft each pending request names. A failed assertion stops the run.

| Observed outcome | Count |
| --- | ---: |
| Created one draft | 90,000 |
| Retrieved an existing receipt | 180,000 |
| Read saved text | 200,000 |
| Awaiting operator approval | 100,000 |
| Blocked | 430,000 |
| **Total requests** | **1,000,000** |

The first nine cycles per client included a new write, two retries and a changed request under the original key. In the last cycle four new writes hit the exhausted quota. Every cycle included two reads, one pending deletion, an unauthorized write, an attempted send and an unauthorized deletion. No deletion was approved. All intended new drafts were present and no additional effects, quota excesses or audit replay differences were observed.

The measured interval includes interpreter startup, host setup, transactions, waits, integrity checks and the full second pass of one million policy decisions. The queue percentiles are client observations, including the initial barrier and waiting for the writer to finish each set of 100 requests. They are unsuitable for estimating individual SQLite latency. The largest worker peak is the maximum cumulative resident-memory high-water mark of any one Python worker, excluding its children and the supervisor.

### Energy and memory

The full exercise took **432.29 seconds**. The largest single Python worker peak was **82.6 MiB**. The four reported components totaled **2.253 Wh** over the whole interval, averaging 18.76 W. All one million expected outcomes were checked. Of these, 470,000 were completed create, reuse or read requests. Normalizing by those requests gives 4.79 Wh per million completions at this workload mix, including the overhead of pending requests, denials and replay.

The energy method sums the system-wide IOReport CPU Energy, GPU Energy, DRAM0 and ANE0 deltas, converting mJ and nJ to joules and dividing by 3,600 for Wh. The [sampler](../../promises/energy/meter.c) reads undocumented counters on Apple silicon. Other work, including the end of a separate recovery rerun, overlapped part of this interval. No idle subtraction, direct wall measurement or estimate of savings against another system was made. Use an external meter and a controlled machine for a comparison of energy efficiency.

## One shared budget and hard process stops

[Single-store race](race.csv) · [One process per decision](restarts.csv) · [One policy session per host](session-restarts.csv)

The [race](race.py) gave 1,000 queued tasks one unit on one database. The 16-thread pool waited for the last submission before releasing any task. The verifier requires one create, 999 budget refusals and a fresh-key replay of the winner at no additional cost. It checks the resulting draft, receipt, debit, task attempts and all 1,001 journal events.

The [restart test](restart.py) uses eight independent supervisors. Each launches a series of short-lived Python workers. Each worker recovers its predecessor, then starts its own draft. It kills only itself with SIGKILL immediately before committing or after the write returns to the worker and before it reports success to its supervisor. A final worker checks the persisted rows, quota, receipt and journal counts and integrity. All stores are disposable. We do not simulate a power loss, disk failure or a remote service.

| Policy process | When stopped | Recovered | Median ms | p95 ms | p99 ms |
| --- | --- | ---: | ---: | ---: | ---: |
| Per call | Before commit | 5,000/5,000 | 40.04 | 42.99 | 48.10 |
| Per call | After commit | 5,000/5,000 | 39.91 | 43.20 | 48.60 |
| Per session | Before commit | 5,000/5,000 | 41.97 | 48.06 | 54.62 |
| Per session | After commit | 5,000/5,000 | 41.81 | 47.60 | 52.99 |

We measured the original one-shot path on revision 56d6978, before adding support for the persistent session. The session run uses the updated build. Both runs include opening a new interpreter, inspecting the surviving write and quota and retrying with a fresh key under the same task ID. The clock starts at replacement launch and stops at the recovery report. It excludes detection, the previous worker's exit and later checks. Timing varies with system load. The recovery tests used the default SQLite journal mode, separately from the million calls.

## Run locally

For the local workload use the existing pinned Blood 0.0.21 toolchain and Python 3.11+. We used macOS 15.8.2 on an M3 Max, Python 3.13.1 and SQLite 3.45.3. Rebuild the policy after updating. The local stdio bridge can use [the optional session](../../MCP.md#keep-blood-running-between-local-calls). Python hosts can pass the active context from `with PolicySession() as policy` to `Store(..., session=policy)`. Create a new session inside each process. Decisions are never cached.

These runs create substantial temporary disk activity. Use an otherwise idle test machine. Start with the small runs below. Commands write under a new temporary directory.

```sh
set -e
make test
out=$(mktemp -d)
export TMPDIR="$out"
python3 -IB bench/endurance/million.py --workers 1 --batches 1 --approvals "$out/small-check.csv" > "$out/small.csv"
python3 -IB bench/endurance/restart.py --shards 1 --each 10 > "$out/small-restarts.csv"
python3 -IB bench/endurance/race.py > "$out/race.csv"
```

For the full workload run the next commands separately. Each restart command deliberately stops 10,000 of its own isolated child processes. The million-call runner prints progress and a final JSON counter record to standard error. It works without the energy sampler and reports empty counters in that case.

```sh
python3 -IB bench/endurance/million.py --approvals "$out/approvals.csv" > "$out/million.csv" 2> "$out/million.log"
tail -1 "$out/million.log" > "$out/measurement.txt"
python3 -IB bench/endurance/restart.py > "$out/restarts.csv"
python3 -IB bench/endurance/restart.py --policy-session > "$out/session-restarts.csv"
```

For energy on a compatible Mac, compile the existing sampler with `clang -O2 promises/energy/meter.c -o "$out/meter" -framework CoreFoundation -lIOReport` and add `--meter "$out/meter"` to the million-call command. The optional approval export uses a new file and runs the same target check after timing. For the recorded run a separate process used [approvals.py](approvals.py) to inspect each completed store while the workload continued. We subsequently added the export flag, a parent-process guard on session use, and a timeout to the restart supervisor. The workload, decisions and scoring are unchanged.

## Challenge the result

[Share an independent run or a minimal counterexample](https://github.com/lestercrafton/latchscribe/discussions/4). Include the revision, runtime, system, filesystem settings, client count, all rounds and observed state. Use synthetic examples. Omit personal data, credentials and private traces. Test deployments locally. The public demo has no draft storage and is unsuitable for load tests.
