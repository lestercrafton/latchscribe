# Does keeping SQLite open help?

[Try the comparison](https://latchscribe.com/benchmark/endurance/#replication) · [Linux job](https://github.com/lestercrafton/latchscribe/actions/runs/51770314876) · [Report another result](https://github.com/lestercrafton/latchscribe/issues/new?template=replication.yml)

Codex ran these experiments for Ovanova on December 25, 2026. The Mac and Linux tests were both run by the project. They exercise local draft storage with invented data. There are no hosted API calls, external writes, model responses or third-party performance rankings in the measurements.

## Local writer bursts

For each pair we started two fresh servers with separate empty databases. Both use a persistent Blood 0.0.21 process. One opens SQLite for every transaction. The other holds one private connection open across requests. Each call still starts an immediate transaction, checks the policy and commits independently. We left the 120 calls per minute limit in place. This measures a short burst through the local stdio adapter. The bridge handles requests in order even when the driver has 16 in flight.

The four workloads combine new drafts or a single draft with 119 fresh-key retries, and one or 16 requests in flight. Each has six pairs, alternating which version runs first. We report the median rate for each mode, then divide those two medians. Each experiment contains 5,760 requests, with zero reported errors. The harness also checked the drafts, attempt keys, receipts, budget and journal. See [the driver](../mcp/load.py) and [its setup](../mcp/README.md).

On the matched code, reuse was faster in all 24 pairs on each machine. Median throughput gains ranged from **16.8% to 20.1% on Mac** and **23.0% to 28.6% on Linux**. On the final Mac build, reuse won 24/24 pairs again. The smallest improvement was 11.4% for distinct drafts at 16 in flight.

| Run | Drafts | In flight | Per call, calls/s | Reused, calls/s | Change | Pairs faster |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| [Mac, matched](mac.csv) | Distinct | 1 | 1,015.5 | 1,220.1 | +20.1% | 6/6 |
| [Mac, matched](mac.csv) | Distinct | 16 | 1,080.8 | 1,295.7 | +19.9% | 6/6 |
| [Mac, matched](mac.csv) | Retry | 1 | 1,104.2 | 1,319.2 | +19.5% | 6/6 |
| [Mac, matched](mac.csv) | Retry | 16 | 1,186.0 | 1,385.6 | +16.8% | 6/6 |
| [Linux, matched](linux.csv) | Distinct | 1 | 801.0 | 985.3 | +23.0% | 6/6 |
| [Linux, matched](linux.csv) | Distinct | 16 | 838.0 | 1,077.5 | +28.6% | 6/6 |
| [Linux, matched](linux.csv) | Retry | 1 | 867.5 | 1,073.5 | +23.8% | 6/6 |
| [Linux, matched](linux.csv) | Retry | 16 | 913.1 | 1,166.2 | +27.7% | 6/6 |
| [Mac, final](mac-final.csv) | Distinct | 1 | 963.1 | 1,154.8 | +19.9% | 6/6 |
| [Mac, final](mac-final.csv) | Distinct | 16 | 1,070.2 | 1,192.4 | +11.4% | 6/6 |
| [Mac, final](mac-final.csv) | Retry | 1 | 1,068.4 | 1,272.6 | +19.1% | 6/6 |
| [Mac, final](mac-final.csv) | Retry | 16 | 1,133.7 | 1,318.2 | +16.3% | 6/6 |

The matched Mac and Linux runs used the [same writer](https://github.com/lestercrafton/latchscribe/commit/a186bcf2fa9512f6cae72ebf39efa6f0eba6772f). The one-time [Linux job definition](https://github.com/lestercrafton/latchscribe/blob/adc1ad9a9589786c2f1c322d43b986e83d4ac9a6/.github/workflows/second-host.yml) added only the workflow to that revision. The [final Mac version](https://github.com/lestercrafton/latchscribe/commit/f2f18391d6c93f77e5122e63ad485613ebb6d5c6) also refuses to commit if the owner loses read or write permission. Linux did not run that last change. The [earlier Mac pilot](mac-pilot.csv) predated the exclusive connection guard and is excluded from the comparison above.

The four workload medians hide variation in the slowest calls. In the pilot, the median of the 99th percentiles at one request in flight rose from 1.00 to 1.67 ms for new drafts and 0.89 to 1.45 ms for retries. Both fell on the next two Mac runs. Six pairs are a small sample. Do not multiply these gains by the [earlier process result](../mcp/README.md#local-writer-load).

## A separate million-request workload

The [full workload](../million.py) bypasses MCP. Ten FIFO writers serve 100 logical clients each. Each of ten batches creates ten databases. With reuse enabled, each worker holds 100 connections, one per task, during that batch. Each store still has just one active writer. Both configurations keep a separate idle connection open to maintain the WAL. The workload uses SQLite WAL and verifies receipts, text, quotas, approvals, integrity and every journal decision. Each run recorded 90,000 creates, 180,000 reused results, 200,000 reads, 100,000 pending requests and 430,000 denials. All one million decisions replayed in every run. The separate approval check took place after timing in the follow-ups and matched [the original 100 counts](../approvals.csv).

| Full run | Connections | Elapsed with replay | Peak per worker | Gross component energy |
| --- | --- | ---: | ---: | ---: |
| [Mac](mac-million.csv) | One per task | [40.94 s](mac-measurement.txt) | 162.1 MiB | Unmeasured |
| [Mac control](mac-control-million.csv) | One per call | [409.38 s](mac-control-measurement.txt) | 80.5 MiB | Unmeasured |
| [Mac metered](mac-metered-million.csv) | One per task | [44.66 s](mac-metered-measurement.txt) | 177.8 MiB | 0.286 Wh |
| [Linux](linux-million.csv) | One per call | [393.30 s](linux-measurement.txt) | 49.4 MiB | Unmeasured |

The three Mac follow-ups are shown in execution order. They bracket the per-call control with two reuse runs. Time covers initialization, work, database checks and replay. Peak memory is the highest resident set reported for any single Python worker. It excludes the Blood children. The OS returns bytes on macOS and KiB on Linux. File systems, CPU allocations and memory accounting differ. Compare modes on the same machine. Linux repeated the original configuration with one connection per call.

The per-call control took 10.0 times as long as the first reuse run and 9.2 times as long as the second. The memory cost rose from 80.5 MiB to 162.1 and 177.8 MiB for the largest worker. These are three observations on one Mac. The larger gains on this ten-writer workload should not be applied to a single MCP process. Connection reuse remains optional.

Power counters measure gross CPU, GPU, DRAM0 and ANE0 energy for the whole Mac. Background work varied. The original [counter record](../measurement.txt) and [metered follow-up](mac-metered-measurement.txt) do not measure wall power or isolate the application. We made no energy estimate for Linux.

## What else repeated?

* Both matched builds used connection reuse during interruption tests. The [Mac](mac-restart.csv) recovered 5,000 times before commit by creating the missing draft and 5,000 times after commit by reusing it. Linux recovered 500 times on each side. These are abrupt stops of local test processes, with the operating system still running.
* The [single-unit race](../race.py) used the original connection mode. One of 1,000 queued tasks won, 999 were refused, and the winner’s fresh-key retry preserved the only draft and debit.
* The [Linux ordering counts](linux-ordering.csv) cover 96 new histories consistent with the model. Porcupine rejected 384 deliberately changed histories. All 12 HCP-inspired controls passed. These checks used the original connection mode. The job kept aggregate counts only. Individual interleavings can differ.
* All three [recovery tables](../recovery/README.md) matched byte for byte on Linux. In the AgentRetry adaptation, task IDs raised safe completions from 2,811 to 2,992 of 4,064. Extra writes fell from 181 to zero. Callers still left 312 writes undone. The separate 879-plan experiment required advance permission. Agent Effects rose from 14/15 to 15/15 with six upstream preflight outcomes per group.
* The [230 HTTP conformance results](../mcp/after.csv) matched byte for byte. The official suite exited 1. All 88 wire checks passed and 79 broader checks failed. The reproduction step required that failure status and the same CSV. A green job means the result was reproduced.

## Check without installing anything

From the repository root with Node 22+ or Python 3.11+ installed, recount the tables offline. The Node check also verifies the original benchmark, the new energy calculation and the data behind the interactive page. The Python check reports the number of faster pairs and validates the trial order. Neither can prove how a recorded run was executed.

~~~sh
node bench/endurance/recount.cjs
python3 -IB bench/endurance/replication/check.py saved
~~~

## Generate new measurements

Use disposable local stores and a trusted checkout. The full workload generates substantial disk activity. With Blood 0.0.21 and the [pinned mcpbench executable](../mcp/README.md#reproduce-from-the-repository-root) available, run these commands individually. Set MCPBENCH to the executable path. The restart test stops only its own disposable children. Use the [original sampler instructions](../README.md) for the optional Mac counters.

~~~sh
export BLOOD_TOOLCHAIN_AUTO=0 BLOOD_OFFLINE=1
make test
out=$(mktemp -d)
python3 -IB bench/endurance/mcp/load.py --compare-db "$MCPBENCH" > "$out/paired.csv"
python3 -IB bench/endurance/replication/check.py load "$out"
python3 -IB bench/endurance/restart.py --reuse-db > "$out/restart.csv"
python3 -IB bench/endurance/million.py --reuse-db --approvals "$out/approvals.csv" > "$out/million.csv" 2> "$out/run.log"
python3 -IB bench/endurance/replication/check.py million "$out"
~~~

For the control, omit --reuse-db in the million-call command and use a new output directory. To repeat the full Linux sequence, review [linux.sh](linux.sh) first. Use a clean disposable x86-64 Ubuntu 24.04 checkout with Git, Make, Clang, Python and venv, Go, Node 22+ and npm available. The script downloads and checks the Blood release, fetches the pinned tools and builds local dependencies. Run only where those downloads are authorized. It uses no repository credentials. The conformance step specifically tests whether the published failures still occur.

~~~sh
export RUNNER_TEMP=$(mktemp -d)
for step in build tests load ordering mcp recovery million
do
  bash bench/endurance/replication/linux.sh "$step" || exit 1
done
~~~

Our Ubuntu 24.04 x86-64 runner reported four logical processors, Python 3.12.3, SQLite 3.45.1, Node 24.22.3, Go 1.26.11 and Clang 18.1.3. The M3 Max ran macOS 15.8.2 with Python 3.13.1 and SQLite 3.45.3. The Linux CSVs here were extracted from the public job log. For the tables that matched byte for byte we retain one copy.

For a counterexample, include the code revision, OS, database settings, all pairs and the smallest synthetic input that differs. Keep private data and credentials out of public reports.
