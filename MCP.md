# Connect LatchScribe over MCP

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

## Protocol

This small server handles the [MCP handshake](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle), ping and [tool discovery and calls](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) over [stdio](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports). It negotiates 2025-11-25, 2025-06-18 and 2025-03-26. Each message is one UTF-8 JSON line, up to 1 MiB including its newline. Each process accepts 120 tool calls per rolling minute. Results contain JSON text for store decisions. Denials and pending approvals set `isError` to true. Use the original key and identical arguments if a reply is lost.

Run `python3 -m unittest -v test_mcp` in the project directory for the protocol tests.
