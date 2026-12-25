# LatchScribe for Gemini CLI

Use three read-only tools to explore a lost acknowledgement, a conflicting retry or an approval decision. [Google is moving Gemini CLI to Antigravity](https://geminicli.com/). If you use Antigravity, choose the [native plugin](antigravity/latchscribe/README.md). Anyone can try the [browser demo](https://latchscribe.com/demo/).

## Connect with an existing Gemini CLI

The [manifest](gemini-extension.json) registers a single public MCP server, `latchscribe-public`. It uses [Gemini CLI’s Streamable HTTP transport](https://github.com/google-gemini/gemini-cli/blob/main/docs/tools/mcp-server.md) at `https://latchscribe.com/mcp` and allows only the three tools below.

Review the manifest before installing. With Git and a compatible Gemini CLI already available, run these commands in a terminal. The explicit branch selects the manifest on `main`.

```sh
gemini extensions install https://github.com/lestercrafton/latchscribe --ref=main
gemini extensions list
```

Restart Gemini CLI and enter `/mcp list` to check the connection. If a local server already uses the name `latchscribe-public`, check that its configuration points to the intended public endpoint.

| Tool | Try this input | What to look for |
| --- | --- | --- |
| `get_started` | `{}` | A tour of the synthetic demo |
| `inspect_trace` | `{"scenario":"late-retry"}` | A past receipt survives deletion, and the final read confirms the draft is gone |
| `inspect_trace` | `{"scenario":"changed-key"}` | The second event claims a receipt for a different key |
| `simulate_decision` | `{"role":"writer","action":"draft.create","remaining":0,"retry":true}` | The simulated retry reuses the receipt even with zero units left |

The server accepts predefined options. Tool arguments go to the public endpoint. Keep credentials, private traces and real draft text out of requests. The manifest adds no local command, context file, automatic prompt or approval grant. It cannot create, read or delete your drafts or send mail. The [local stdio bridge](MCP.md) is a separate setup.

To remove the extension, run `gemini extensions uninstall latchscribe` and restart Gemini CLI. See Google's [extension reference](https://geminicli.com/docs/extensions/reference/) for management commands.

## Check the source

In a trusted checkout with Gemini CLI and Node.js available, these checks validate the manifest and exercise the HTTP handler locally.

```sh
gemini extensions validate .
node tests/mcp_http.js
```
