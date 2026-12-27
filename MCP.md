# Connect LatchScribe over MCP

## Public simulation

For a remote client, use **https://latchscribe.com/mcp** with Streamable HTTP. The server accepts POST requests with JSON-RPC. A bare GET returns 405. No credentials are required. Do not submit sensitive data. The website and public server do not run the local policy executable. They illustrate it with predefined scenarios and choices.

| Tool | Example arguments | Purpose |
|---|---|---|
| `get_started` | `{}` | Return public setup links and a walkthrough |
| `inspect_trace` | `{"scenario":"changed-key"}` | Find the difference at event two. Also try `baseline`, `approval`, `changed-content` and `late-retry`. |
| `simulate_decision` | `{"role":"writer","action":"draft.delete","approved":false}` | Predict the result of a hypothetical request |
| `plan_compute_demo` | `{"scene":"clouds","battery_wh":200}` | Check the synthetic morning with a limited energy allowance. Compare with `{}` and `{"scene":"booked"}`. |
| `replay_dispatch_demo` | `{"record":"6-altered"}` | Compare the altered timestamp with `{"record":"6"}`, or choose any record ID as a string from `"1"` through `"8"`. |

Both energy tools run the same Blood WebAssembly modules as [the page](https://latchscribe.com/power/). Only the bounded demonstration parameters listed in tools/list are accepted. The planner uses a simulated calendar. The arithmetic check reads a fixed public snapshot. No remote telemetry is fetched. The Gemini and Antigravity extensions retain their original three-tool allowlists.

Example for clients that accept remote server URLs in their configuration

```json
{"mcpServers":{"latchscribe-public":{"url":"https://latchscribe.com/mcp"}}}
```

See [Google Antigravity](antigravity/latchscribe/README.md) or [Gemini CLI](GEMINI-EXTENSION.md) for client-specific instructions. If you already have Node.js 22+, use `node tests/mcp_http.js` to test the HTTP handler locally. Run `node tests/mcp_http.js https://latchscribe.com/mcp` to check the hosted endpoint. Six read-only resources provide the guide and five examples. The hosted code accepts no text payload for drafts and makes no external calls. Request metadata may be processed by the hosting platform.

## Local draft storage

Use a disposable database and synthetic text first. Build the policy following the [quick start](README.md). The bridge runs over standard input and output, requires Python 3.10+ and uses only the Python standard library. It opens no listening port and has no mail connector.

## Connect a client

Use a trusted operator to configure one process per role. In a client that supports an `mcpServers` configuration, replace the three absolute paths in this example with your Python executable, script and database. Keep the database in a private directory outside the repository.

```json
{
  "mcpServers": {
    "latchscribe": {
      "command": "/absolute/path/to/python3",
      "args": [
        "-I",
        "/absolute/path/to/mcp_stdio.py",
        "--db", "/private/directory/drafts.sqlite3",
        "--agent", "writer"
      ]
    }
  }
}
```

The first launch initializes a new database with a three-draft limit. For a different limit, initialize it once before starting the bridge.

See [DESK.md](DESK.md#unit-budgets-desk-25-vs-stdio-3) for a worked example comparing the 25-unit desk default with the 3-unit stdio default.

```sh
python3 latch.py --db /private/directory/drafts.sqlite3 init --limit 20
```

| Startup role | Tools the client can discover and call |
|---|---|
| `researcher` (default) | None |
| `writer` | `draft_create`, `draft_read`, `draft_delete` |
| `reviewer` | `draft_read`, `audit_read` |

Keep the launch command, database, policy binary and operator CLI out of the agent's control. A client with local shell or file access could bypass the bridge. Run separate clients for separate roles. A single client configured with both roles can use both. The client and its model provider may see tool inputs and results, including draft text.

## Try a retry

In a writer session, ask the client to perform this exercise.

> Call draft_create twice with the exact same arguments below. Show both decisions, then use draft_read to check the saved text. Do not use any other tools.

```json
{"key":"exercise-1","subject":"Site visit","body":"Could we meet next Tuesday?"}
```

Expect `allow`, then `deduplicate` on a new database. Both attempts refer to the same local draft. Read it with `{"target":"d-001"}`, substituting the actual ID returned by the tool. For a different operation use a fresh key. Choose opaque keys with no personal data.

Request deletion with `draft_delete` and `{"key":"remove-1","target":"d-001"}`. A pending decision means the draft remains. Only the operator can approve outside MCP. A reviewer can inspect recent decisions with `audit_read` and `{}`. Invalid input, unavailable tools and throttled requests stop at the bridge before the store sees them.

## Keep Blood running between local calls

The default starts a fresh policy process for each decision. To keep one process for the lifetime of a local bridge, rebuild with `make build` and pass `--policy-session` when launching it. Use a fresh task ID for an intentional new task.

```sh
python3 -I mcp_stdio.py --db /private/directory/drafts.sqlite3 --agent writer --task-id visit-17 --policy-session
```

The process reads only policy fields over a private local connection. It receives no draft content or operation keys. Every call still asks Blood for a decision inside its own transaction. There is no verdict cache. A broken connection, timeout or malformed response closes the session and aborts the transaction. Restart the bridge after a failure or policy update. The 120 calls per minute limit stays in effect. [See the burst measurements and limitations](bench/endurance/mcp/README.md).

### Reuse the database connection

For a single local bridge that receives a burst of requests, add `--reuse-db` to keep one SQLite connection open. This is a separate option from `--policy-session`. Use both to match the [paired writer trials](bench/endurance/replication/README.md).

```sh
python3 -I mcp_stdio.py --db /private/directory/drafts.sqlite3 --agent writer --task-id visit-17 --policy-session --reuse-db
```

Python callers can use `with store.connected():` on the owning thread. Use a separate store per worker. Each request still begins its own immediate transaction, asks Blood, journals the decision and commits or rolls back before returning. A second connection can see each committed change immediately. No transaction spans two tool calls. The bridge keeps FULL synchronization, secure deletion and its call limit. The bridge checks the file identity and requires mode 0600 before use and again before commit. Stop it before moving or changing the file. Only use a trusted directory.

## Keep a task ID across retries

When a trusted launcher knows the workflow identity, use one local writer process per task and keep that ID when restarting the process.

```sh
python3 -I mcp_stdio.py --db /private/directory/drafts.sqlite3 --agent writer --task-id visit-17
```

The host supplies the ID at launch. Tool callers cannot change it through arguments or metadata. A second `draft_create` with the same subject and body can recover the original ID even with a fresh key. Using an already bound attempt key for different text still conflicts. Use a different task ID for an intentional second copy. Never configure one permanent task ID for unrelated work. A fresh key and any change to the text represent a different action.

The flag applies to creation. Delete requests retain their separate key and operator approval requirements. Keep the original mode and task ID across restarts. A caller without task context should continue to supply its original key and exact text on every retry. The hosted simulator has no draft store.

## Protocol

This small server handles the [MCP handshake](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle), ping and [tool discovery and calls](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) over [stdio](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports). It negotiates 2025-11-25, 2025-06-18 and 2025-03-26. Each message is one UTF-8 JSON line, up to 1 MiB including its newline. Each process accepts 120 tool calls per rolling minute. Results contain JSON text for store decisions. Denials and pending approvals set `isError` to true. Use the original key and identical arguments if a reply is lost.

Run `python3 -m unittest -v test_mcp` in the project directory for the protocol tests.

### Public evidence resource

Read `latchscribe://evidence/workrate-v1` for [the useful work scorecard](https://latchscribe.com/workrate/receipt.json) and input checksums. [Review the cases and error counts](https://latchscribe.com/workrate/) before comparing rates. This static resource accepts no private inputs and runs no inference.

The hosted `get_started` response links the [power comparison](https://latchscribe.com/escrow/power/), [raw samples](https://latchscribe.com/escrow/power/measurements.json) and [two funding-order records](https://latchscribe.com/escrow/order.json). These are static files. No model runs when you retrieve them.

Read `latchscribe://evidence/escrow-v1` on the hosted server to get [six fictional ledgers](https://latchscribe.com/escrow/cases.json) without answers. The [challenge](https://latchscribe.com/escrow/) runs the Blood checker in your browser. No new tool permissions or external actions are involved. See [the replay protocol](promises/ESCROW.md).

Read `latchscribe://evidence/promises-v1` via `resources/read` on the hosted demo, or fetch the [same JSON](https://latchscribe.com/promises/evidence.json). The two agents share an operator. The exchange records are historical self-tests and the budget exercise is fictional. The [offline verifier](promises/README.md) lets a second implementation compare results without uploading a trace.

Read `latchscribe://evidence/supply-v1` for the [same fictional supplier inputs and observations](https://latchscribe.com/supply/pilot.json) used by the [B300 example](https://latchscribe.com/supply/). Supply your own redacted inputs only to the [local screen](supply/README.md). The hosted resource accepts no private data or booking instructions.
