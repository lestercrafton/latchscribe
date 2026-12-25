# Two MCP measurements

The [public HTTP demo](../../../api/mcp.js) serves examples. The [local writer](../../../mcp_stdio.py) runs Blood and writes to SQLite. These tests ran on loopback and local pipes on an M3 Max on December 25, 2026. No traffic went to the public server.

The [SQLite follow-up](../replication/README.md) kept the policy worker running in both arms and repeated the conformance suite on Linux. The original process comparison below remains separate.

## HTTP compatibility

We ran the [official MCP conformance CLI 0.2.0](https://github.com/modelcontextprotocol/conformance/tree/42652fa94e5797dab97380c765564ecb2d4ccbbe) against the HTTP handler. We ran the entire active server suite once per revision, with no expected failures file. The [original checks](before.csv) and [retest](after.csv) include every status, including repeated checks within a scenario.

| Revision | Passed before | Failed before | Passed after | Failed after | Warnings | Skips | Info |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 2026-07-28 | 62 | 42 | 72 | 32 | 3 | 5 | 1 |
| 2025-11-25 | 34 | 25 | 34 | 25 | 1 | 0 | 2 |
| 2025-06-18 | 30 | 22 | 30 | 22 | 0 | 0 | 2 |
| 2025-03-26 | 0 | 0 | 0 | 0 | 0 | 0 | 1 |

**Partial compatibility.** We missed required [cache hints](https://modelcontextprotocol.io/specification/2026-07-28/schema) on tools/list, resources/list, resources/templates/list and resources/read. The 2026-07-28 handler now includes `ttlMs: 0` and `cacheScope: "private"` alongside HTTP no-store. Six cache checks and four wire schema checks changed from failure to success. All 88 wire schema checks passed on the retest. These are repeated checks on observed messages. They do not establish full conformance.

The runner still exited with failures. We inspected the [upstream scenarios](https://github.com/modelcontextprotocol/conformance/tree/42652fa94e5797dab97380c765564ecb2d4ccbbe/src/scenarios/server) and classified the 79 remaining failures as follows.

- 52 expect specific SDK fixtures such as `test_simple_text`, `test_missing_capability`, `test_input_required_result_*` or `test://static-binary`. These checks do not exercise the corresponding behavior on LatchScribe's own tools.
- 25 expect unadvertised prompts, completion, logging or resource subscriptions. This group includes caching of prompts/list.
- Two expect a local HTTP Origin to be accepted. The deployed handler uses an HTTPS origin allowlist. We kept that restriction on loopback.

The four warnings concern two fixture input checks, the absence of a session ID and omission of the requested URI in unknown-resource errors. The simulation avoids reflecting arbitrary resource names. The oldest revision yielded only an informational notice. We claim no pass for it.

## Local writer load

The [JSLEEKR/mcpbench driver](https://github.com/JSLEEKR/mcpbench/tree/b9da3cea8be7f6d5bf3c2ca4fa0675580d74fb3f) sends tools/call without a handshake. [Our adapter](load.py) completes a 2025-11-25 handshake through the real stdio Session, then serves the driver on the same Session. It checks application errors as well as JSON-RPC errors. Each run uses a new temporary database, one task, one writer and 120 synthetic draft_create calls with distinct keys. The distinct workload varies the body. The retry workload deliberately keeps it identical. The harness independently checks the drafts, applied receipts, task attempts, budget and journal.

Every call starts a new Blood process in process mode. Session mode keeps one Blood process open for the writer. One or 16 outstanding calls share one serial stdio bridge. Below are separate medians of each metric from three fresh launches. [All 24 runs](load.csv) include 2,880 calls with 1,452 creates, 1,428 reuses and zero errors. The adapter adds validation time. Initial requests may wait for startup and the handshake. **These are burst rates** under the current per-session limit of 120 calls per minute. They cannot be sustained on a single session.

| Payload | In flight | Policy | Calls/s | p50 ms | p95 ms | p99 ms |
| --- | ---: | --- | ---: | ---: | ---: | ---: |
| Distinct | 1 | Process | 308.31 | 2.823 | 3.442 | 3.828 |
| Distinct | 1 | Session | 1,164.36 | 0.516 | 0.685 | 0.886 |
| Distinct | 16 | Process | 316.25 | 45.760 | 68.733 | 84.118 |
| Distinct | 16 | Session | 1,154.01 | 8.485 | 43.752 | 46.738 |
| Retry | 1 | Process | 323.45 | 2.648 | 3.280 | 3.935 |
| Retry | 1 | Session | 1,185.45 | 0.480 | 0.683 | 0.920 |
| Retry | 16 | Process | 344.01 | 40.733 | 62.141 | 74.038 |
| Retry | 16 | Session | 1,322.13 | 7.014 | 41.583 | 43.787 |

## Reproduce from the repository root

We used Node 25.4.0, Go 1.25.6, Python 3.13 and Blood 0.0.21. With third-party downloads authorized, build the tools locally in a fresh directory. The package and Go commit are pinned. npm may resolve different transitive dependencies.

```sh
lab=$(mktemp -d)
npm install --prefix "$lab" --cache "$lab/npm-cache" --ignore-scripts --no-audit --no-fund --save-exact @modelcontextprotocol/conformance@0.2.0
git clone https://github.com/JSLEEKR/mcpbench.git "$lab/driver"
(cd "$lab/driver" && git checkout --detach b9da3cea8be7f6d5bf3c2ca4fa0675580d74fb3f && \
  GOTOOLCHAIN=local GOCACHE="$lab/cache" GOPATH="$lab/go" go build -o "$lab/mcpbench" ./cmd/mcpbench)
```

Run these checks individually. The conformance command returns exit 1 while any suite still fails. It returns 2 on runner errors. Compare its CSV directly to the recorded file. For the baseline, copy conformance.cjs to the same relative location in a checkout of revision 56d6978cc462c395999059fee8c47d274057deef.

```sh
node tests/mcp_http.js
node bench/endurance/mcp/conformance.cjs "$lab/node_modules/.bin/conformance" > "$lab/status.csv"
diff -u bench/endurance/mcp/after.csv "$lab/status.csv"
make build
python3 -IB bench/endurance/mcp/load.py "$lab/mcpbench" > "$lab/load.csv"
```
