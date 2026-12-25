# LatchScribe

A writer saves a draft and loses the reply. Should a retry consume another unit? Walk through a synthetic trace, change the retry key and see where the history stops making sense.

## Try the public simulation

This plugin connects Antigravity to `https://latchscribe.com/mcp` over Streamable HTTP. You need internet access and an Antigravity client with plugin support. LatchScribe requires no account, token, local runtime or database for this demo.

| Tool | Example input | Expected result |
| --- | --- | --- |
| `get_started` | `{}` | A short tour and links to the project |
| `inspect_trace` | `{"scenario":"changed-content"}` | Different text under one key conflicts with the original save |
| `inspect_trace` | `{"scenario":"baseline"}` | One saved draft, one reused ID and one blocked send |
| `inspect_trace` | `{"scenario":"changed-key"}` | The first mismatch is event 2 |
| `simulate_decision` | `{"role":"writer","action":"draft.delete","approved":false}` | The deletion is pending |

Try the last example again with `approved` set to `true`. The simulated decision changes to `allow`. The flag grants no authority over real data.

## Privacy and permissions

The remote endpoint receives tool arguments. Use only the supplied scenarios, roles, actions and flags. Keep draft text, credentials, personal information and private traces out of requests. The plugin declares one remote server and three read-only tools. It runs no local commands and cannot access a local draft store, approve an actual deletion or send email. Starter prompts run only when selected.

## From a trusted checkout

Review [the source](https://github.com/lestercrafton/latchscribe/tree/main/antigravity/latchscribe). From the repository root, validate the plugin directory. To add it to your own client, review the configuration and run the install command.

```sh
agy plugin validate --strict ./antigravity/latchscribe
agy plugin install ./antigravity/latchscribe
agy plugin list
```

The server appears as `latchscribe_demo`. If it is unavailable, check that the plugin is enabled and the client can reach the public endpoint. You can also use the [browser demo](https://latchscribe.com/demo/).

[Project and MIT license](https://github.com/lestercrafton/latchscribe) · [Get help](https://github.com/lestercrafton/latchscribe/discussions) · [Report a security issue privately](https://github.com/lestercrafton/latchscribe/security/advisories/new)
