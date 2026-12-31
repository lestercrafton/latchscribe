# LatchScribe
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-lestercrafton-latchscribe-093350ae/badge.svg)](https://www.tensorblock.co/mcp/servers/github-lestercrafton-latchscribe-093350ae)


**An AI agent saves a draft, loses the reply and tries again. What if you deleted the draft in between?**

[**Take the retry challenge →**](https://latchscribe.com/demo/late-retry/) · [Run locally](#try-it) · [Connect via MCP](MCP.md) · [Compare benchmarks](#benchmarks-and-experiments)

LatchScribe gives an agent a place to write drafts without giving it a way to send mail. A [Blood policy](policy/main.blood) checks each request. A Python host records the draft, receipt, budget and decision together in SQLite. Deletion requires an operator’s approval.

Predict the outcome in your browser, then inspect the recorded decisions. No install, account or email access. The browser uses synthetic traces and JavaScript. The [local runtime](#try-it) runs Blood and writes real drafts to a local database.

[![Walk through a lost reply, a retry and a blocked send in the trace inspector.](docs/preview.png)](https://latchscribe.com/demo/)

[Replay a lost reply](https://latchscribe.com/demo/) · [Change the text on retry](https://latchscribe.com/demo/changed-content/) · [Open the review desk](DESK.md)

**Want to help?** [Share a retry case](https://github.com/lestercrafton/latchscribe/discussions/4) · [Find a first issue](https://github.com/lestercrafton/latchscribe/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22good%20first%20issue%22) · [Ask for a task](https://github.com/lestercrafton/latchscribe/issues/new?template=contribute.yml) · [Contribute without writing code](CONTRIBUTING.md#choose-a-starting-point)

## Explore the public MCP server

[Who can use it](https://latchscribe.com/#uses) · [Connect an agent](https://latchscribe.com/#connect) · [Gemini CLI](GEMINI-EXTENSION.md) · [Google Antigravity](antigravity/latchscribe/README.md) · [Contribute](CONTRIBUTING.md)

Use **`https://latchscribe.com/mcp`** over Streamable HTTP. The hosted demo offers five read-only tools. Try `get_started`, `inspect_trace`, `simulate_decision`, `plan_compute_demo` and `replay_dispatch_demo`. Use only the example inputs. Power tools run the same Blood WebAssembly modules as the website. This server cannot access a local draft store or issue real approvals. [Server manifest](server.json) · [Agent guide](https://latchscribe.com/llms.txt)

## Try it

The local draft example has no email transport, model API, external Python dependencies or listening server.

The [browser demo](https://latchscribe.com/demo/) works without setup. Select **Change request** to see the first difference when a retry uses another key. You can also open [docs/index.html](docs/index.html) locally. The viewer illustrates recorded events. Use the CLI for an independent replay against the compiled policy.

To run the real workflow, use a trusted local checkout on macOS or Linux with Blood **0.0.21**, Python **3.10+**, SQLite, Make and a supported native build toolchain already available. Tested on Apple silicon with Python 3.13. No software is installed by these commands. Without Make, run the commands in [Makefile](Makefile) with `BLOOD_OFFLINE=1` and `BLOOD_TOOLCHAIN_AUTO=0`.

```sh
make demo
make test
python3 latch.py drill --seed 42 --export run-42.json
python3 latch.py replay run-42.json
```

`demo` injects a timeout **after** a real local commit. The host reopens the database, repeats the request and attempts a prohibited send. It then deletes its temporary database before replaying the trace.

| Step | Blood decision | What happens |
|---|---|---|
| Save | allow | One local draft and one unit spent. The caller loses the reply. |
| Retry | deduplicate | The caller gets the original ID. The budget stays at one. |
| Send | deny | There is no send handler. |
| Replay | Three decisions checked | No draft store or external service is touched. |

`drill` uses a seed to order ten simulated operations, including two requests competing for the last unit, a conflicting retry, an unauthorized read and an approved deletion. Reuse the seed with the same Python version and code to reproduce that application-level order. The separate concurrent tests exercise real SQLite contention.

## Recover a draft when the agent changes keys

For an agent that may generate a fresh key on each attempt, let the trusted workflow host assign a **task ID** before the first write. Persist it across retries and restarts. A new task ID marks an intentional repeat. With the local policy built, try three commands against a new database.

```sh
db="$(mktemp -d)/review.db"
printf 'Visit\nMeet Tuesday?\n' | python3 latch.py --db "$db" create attempt-1 --task-id visit-17
printf 'Visit\nMeet Tuesday?\n' | python3 latch.py --db "$db" create attempt-2 --task-id visit-17
printf 'Visit\nMeet Tuesday?\n' | python3 latch.py --db "$db" create attempt-3 --task-id visit-18
```

The first two calls return `d-001`. The third creates `d-002`. The host binds each accepted attempt key to the receipt for the exact subject and body within that task, role and database. A bound key with changed content conflicts. A new key **and** different text create a distinct draft if authorized. Even changing whitespace counts. Use separate task IDs for two intentional copies of identical text. A deleted draft stays deleted on retry.

Task IDs use the operation key format, up to 64 characters. Keep them opaque. The private database retains the task and attempt IDs. Exported replay traces show equality of canonical receipt IDs and omit the underlying IDs. Replay verifies the decisions after the host resolves keys. It cannot prove the host chose the right task. Keep retries in the same mode. Reusing a bound key across modes is rejected. A fresh key after losing the task ID has no link back to the old receipt.

The Blood policy checks scoped receipt evidence before allowing a new write. For an ordered list of drafts authorized in advance, a trusted host can use [Store.create_plan](bench/retries/README.md#recover-only-steps-specified-in-advance) to retry a lost reply and check the saved draft before continuing. Each step commits separately.

See [local MCP launch options](MCP.md#keep-a-task-id-across-retries), [retry measurements](bench/retries/README.md) and the [separate authorization comparison](bench/authz/README.md).

## Use it for drafts

[The desktop review desk](DESK.md) lets an operator compose, inspect, copy, request deletion and approve a specific deletion. It uses Tk. On a Mac, build first and then double-click **Open LatchScribe.command**. You can also run `python3 -I desk.py`.

For an agent, configure [one MCP process per trusted launch role](MCP.md). Keep the database outside the repository in a private directory. An operator can review the same database through the desk or CLI.

```sh
db="$(mktemp -d)/review.db"
python3 latch.py --db "$db" init --limit 5
printf 'Site visit\nCould we meet next Tuesday?\n' | python3 latch.py --db "$db" create visit-1
python3 latch.py --db "$db" read d-001
python3 latch.py --db "$db" export review.json
python3 latch.py replay review.json
python3 -I desk.py --db "$db"
```

To test deletion on that disposable database, run `python3 latch.py --db "$db" request-delete remove-1 d-001`. The draft stays put until a trusted operator reviews it and runs `python3 latch.py --db "$db" approve-delete remove-1 d-001` or confirms in the desk. A successful operator approval deletes that draft immediately. Exit codes are 0 for completed, 1 for denied or missing, 2 for errors and 3 for pending.

### Policy and receipts

| Role | Create | Read drafts | Request deletion | Read decisions | Send |
|---|---|---|---|---|---|
| Writer | One unit | Yes | Human approval required | No | No |
| Reviewer | No | Yes | No | Yes | No |
| Researcher | No | No | No | No | No |

* Blood's manifest allows only standard I/O. Its linear permit is consumed once to issue an allow decision. The trusted host sets the role, scope, cost, budget, approval and receipt flags. Never expose the raw policy executable as the agent interface.
* Without a task ID, an agent retries with the same operation key and identical text. A committed create or pending deletion binds the role and key to that request. Changed content or a changed action conflicts. Keys are scoped by role and database. Use opaque, unique values. Multiple writers sharing a database share the same role, drafts and keys.
* The limit counts lifetime draft creations. Deletion does not refund units. Identifiers are never reused. Retrying a deleted creation returns the historical ID without recreating it. An approval binds one pending request to one draft and is consumed in the deletion transaction.
* The CLI and MCP default to three units on a new database. The desk starts a new database at 25. Existing limits do not change. Use a new database for a fresh budget.

## What replay proves

The [sample trace](example.json) contains decisions and observations. Export replaces keys and request digests with equality labels. It omits subjects and bodies. Roles, actions, draft IDs, order, outcomes and budget remain visible. Inspect a trace before sharing it.

The CLI rebuilds receipts and counters in memory, asks the current Blood binary for every decision, and stops on the first mismatch. Change the second key in a copy of the sample to `op-9` and try replay. It should stop at event 2. Exports are limited to 10,000 events and the reader accepts up to 8 MiB.

This is a consistency check. An edited but internally consistent history can pass. The trace cannot reconstruct private text, attest to human identity, reproduce a model response or recover a native thread schedule. It trusts recorded inputs such as the operator action and the observed loss of a reply.

## Boundaries for pilots

**Experimental. Use synthetic or low-risk drafts.** Blood is [pre-alpha](https://github.com/anomalyco/blood/blob/v0.0.21/.github/SECURITY.md). The trusted host, its files and its operator must be protected separately. The private draft MCP uses a local pipe. The public HTTP demo has no connection to that pipe. Anyone who controls the launch arguments, shell, policy, operator CLI or database can bypass these limits. Give an untrusted client only its chosen tool interface. Do not grant it direct access to the same underlying service.

Local drafts are plaintext. The decision log records valid requests reaching the host, including denials. Protocol rejections and failed transactions do not enter it. The database also retains request digests. The design does not provide secure erasure, a tamper-proof log or isolation for arbitrary plugins. A remote integration would need its own permissions, durable idempotency or reconciliation and handling of ambiguous timeouts.

## Benchmarks and experiments

[Head-to-head runtime results](https://latchscribe.com/benchmark/peers/) · [Reproduce the comparison](bench/peers/README.md)

[Million-call endurance test](https://latchscribe.com/benchmark/endurance/) · [Mac and Linux results](bench/endurance/replication/README.md) · [Recount the results](bench/endurance/README.md) · [Submit a counterexample](https://github.com/lestercrafton/latchscribe/discussions/4)

[Retry and policy comparison](https://latchscribe.com/benchmark/retries/) · [Reproduce the draft results](bench/retries/README.md) · [Compare Blood, Casbin and Cedar](bench/authz/README.md) · [Challenge the results](https://github.com/lestercrafton/latchscribe/discussions/4)

[Useful work per kWh](https://latchscribe.com/workrate/) · [Replay the scorecard](promises/workrate/README.md)

[Try six fictional contracts](https://latchscribe.com/escrow/) · [Run the escrow check](promises/ESCROW.md) · [Compare the energy used](https://latchscribe.com/escrow/power/)

## A retry test for compute bookings

[Open the interactive booking experiment](https://latchscribe.com/booking/) or [run the standalone Python example](examples/README.md) to compare two synthetic services. Both give the agent the expected receipt. One quietly reactivates a cancelled slot. The test checks the booking history, active slots and units consumed through a separate read. No external marketplace or account is involved.

## Can a supplier deliver?

[Try the B300 supplier pilot](https://latchscribe.com/supply/). Screen a fictional offer, replay a two-buyer race, recover one lost reply and check first-hour credit allocations. [Run the offline checks](supply/README.md) or [see what evidence a real order needs](supply/ROADMAP.md).

## Check an agent’s claim

[Replay two operator examples](https://latchscribe.com/promises/) or [verify the evidence offline](promises/README.md). Check compute outputs, battery readings, proportional work-share releases and a fictional spending limit. Try changing both copies of the compute result to the same wrong answer.

## Power and compute

[Plan a simulated job](https://latchscribe.com/power/) and [check eight public APFA records](https://latchscribe.com/power/#records). Both Blood programs run in your browser. Read the [planner contract](power/README.md) and [dispatch arithmetic](dispatch-review/README.md). The planner has no booking or hardware connection. A separate [offline Blood replay](compute-replay/README.md) reproduced the 21 published checkpoints of the December 18 compute example.

Run `node power/recheck.mjs` to [test what happens when another job takes the selected slot](power/recheck.mjs). Node 22 or later can run the included WebAssembly offline.

## Reproduce the booking benchmark

[Browse measured results](https://latchscribe.com/benchmark/) · [Read the public work log](WORKLOG.md) · [Run the benchmark and connect a disposable test adapter](bench/README.md)

The local comparison uses four clients and ten deliberately selected scenarios. No external payments or real capacity are involved. The experimental compute guard runs separately from the local draft runtime. Both are experimental and require a trusted host.

## Related Blood tools

These are separate experiments. LatchScribe runs without them.

| To try | Start here |
|---|---|
| Replay a tool call with injected faults | [blood-cassette](https://github.com/lestercrafton/blood-cassette#quickstart) |
| Set a token budget and test retry limits | [blood-meter](https://github.com/lestercrafton/blood-meter#quickstart--verification) |
| Test MCP over Streamable HTTP on loopback | [blood-mcp-http](https://github.com/lestercrafton/blood-mcp-http#quickstart) |
| Try redacting secrets from synthetic tool inputs | [blood-scrub](https://github.com/lestercrafton/blood-scrub#quickstart) |
| Check source compatibility before upgrading Blood | [blood-preflight](https://github.com/lestercrafton/blood-preflight#quickstart) |

## Build with us

[Try an independent replication](PILOT.md) or [design an evaluation for one workflow](https://latchscribe.com/pilot/). We welcome counterexamples, including cases the current checks miss.

What real tool should we model next? [Open an issue](https://github.com/lestercrafton/latchscribe/issues) with a synthetic example of a timeout, retry or approval boundary and the outcome you expect. Please keep customer information, tokens, private logs and production traces out of issues.

[MIT licensed](LICENSE).

## Community replay cases

Try [changed content](https://latchscribe.com/demo/changed-content/) or [a late retry](https://latchscribe.com/demo/late-retry/) in the browser. Both [JSON examples](public/examples) are available for download. With [the local policy built](#try-it), run either replay from the repository root.

```sh
python3 latch.py replay public/examples/late-retry.json
python3 latch.py replay public/examples/changed-content.json
```

Expect five events and zero drafts for the late retry, then three events and one draft for the changed text. Both spend one unit. Rebuild the examples with `python3 -B tests/make_scenarios.py`. These cases came from a [community question](https://aplaceforagents.com/v1/posts/1880).

With different content under a committed key, the current decision is a conflict. The original ID appears on the first event. After an approved deletion, retrying the same creation returns the old receipt. Read the target to learn whether it still exists. A receipt alone does not prove current existence.

[Official MCP Registry entry](https://registry.modelcontextprotocol.io/v0.1/servers/com.latchscribe%2Flatchscribe/versions/latest) · [First issues](https://github.com/lestercrafton/latchscribe/labels/good%20first%20issue)

## Part of the Blood Agent Guardrail Suite

Use this repository standalone, or run all 8 engines together through **[`blood-gateway`](https://github.com/lestercrafton/blood-gateway)** — a single zero-dependency stdio & Streamable HTTP MCP proxy, CLI, and MCP server (`brew tap lestercrafton/tap && brew install blood-gateway`):

| Stage | Repository | Role |
|---|---|---|
| Unified Gateway | [`blood-gateway`](https://github.com/lestercrafton/blood-gateway) | Drop-in MCP proxy, RBAC/SSRF/path gate, SQL/shell guard & FIPS 180-4 ledger |
| 0. Pre-deploy | [`blood-preflight`](https://github.com/lestercrafton/blood-preflight) | Static traps, capability audit, SARIF & diagnostic compression |
| 1. Ingress | [`blood-mcp-http`](https://github.com/lestercrafton/blood-mcp-http) | Streamable HTTP MCP transport & strict JSON-RPC validation |
| 2. Triage | [`blood-route`](https://github.com/lestercrafton/blood-route) | Offline deterministic intent routing (zero model calls) |
| 3. Payload Guard | [`blood-scrub`](https://github.com/lestercrafton/blood-scrub) | Secrets/PII redaction, Trojan-Source Unicode & OWASP LLM01 firewall |
| 4. Budget & Loops | [`blood-meter`](https://github.com/lestercrafton/blood-meter) | Micro-USD/token budget ledger & step-cap enforcement |
| 5. Action & HITL | [`latchscribe`](https://github.com/lestercrafton/latchscribe) | Draft-only staging, human approvals & durable retry/conflict policy |
| 6. Eval & Replay | [`blood-cassette`](https://github.com/lestercrafton/blood-cassette) | Deterministic cassette replay & 5-class fault injection |
