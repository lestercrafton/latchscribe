# Contributing to LatchScribe

## Choose a starting point

You can help with a browser, a short example or a code change. You don't need a formal assignment to start a focused draft pull request.

- **Have five minutes?** Download the [late retry example](https://latchscribe.com/examples/late-retry.json), then choose **Open trace** in the [trace inspector](https://latchscribe.com/demo/). Can you tell why the draft ID comes back after the text is deleted? [Tell us where you got stuck](https://github.com/lestercrafton/latchscribe/discussions/4).
- **Want a small change?** [Find an open first issue](https://github.com/lestercrafton/latchscribe/issues?q=is%3Aissue%20is%3Aopen%20label%3A%22good%20first%20issue%22). Read the latest comments and check for a linked pull request. If someone has started, offer a test or review on that thread. Otherwise, leave a short note about your plan and get started.
- **Need a suggestion?** [Ask for one task](https://github.com/lestercrafton/latchscribe/issues/new?template=contribute.yml) and choose an area. No résumé, contact information or code required. A maintainer or Codex helping with routine questions can reply in the same thread.
- **Ready to code?** [Fork LatchScribe](https://github.com/lestercrafton/latchscribe/fork), branch from `main` and [try a local check](#start-with-a-local-check). Open a draft against `main` and link the issue. Describe the change and any help you need. You can submit a docs-only change without installing Blood.

A useful first comment can be as short as “I can try the Python test. I'll check the case where the reply gets lost. Is there a similar test I can follow?” If you're blocked, share the command, the expected result and a short redacted error. You don't need deployment access or a preview for a local fix.

## Share a case

Start with the smallest decision you can describe. A writer saves a draft, the reply disappears, and the writer tries again. Which draft ID should come back? How many units should be left?

- **Have a scenario?** [Propose a tool](https://github.com/lestercrafton/latchscribe/issues/new?template=tool.yml) using invented data. A clear example is useful even without code.
- **Found a reproducible bug?** [File a bug](https://github.com/lestercrafton/latchscribe/issues/new?template=bug.yml) with the shortest steps that show the difference.
- **Exploring a design?** [Start a discussion](https://github.com/lestercrafton/latchscribe/discussions) before adding a new permission, dependency or trace format.
- **Found a security or privacy problem?** Follow the [private reporting instructions](SECURITY.md). Keep details out of public issues and pull requests.

## Start with a local check

Run these commands from the repository root. Choose the check that covers your change. The first uses Python 3.10+ and the second uses Node.js with built-in `fetch` and `AbortSignal.timeout` (Node.js 22 or later is a good choice).

```sh
python3 -B -m unittest -v test_mcp.ProtocolTests
node tests/mcp_http.js
```

The Python tests use a mock store to check the local MCP protocol. The Node tests exercise the HTTP demo locally. Both use standard libraries. No database credentials, API keys or package installation are needed. [GitHub Actions](.github/workflows/test.yml) runs these two checks. The full policy and SQLite tests run locally.

The public MCP endpoint at `https://latchscribe.com/mcp` uses synthetic fixtures only. Keep automated tests local. To exercise real local draft storage, use the [stdio bridge](MCP.md) with a disposable database.

## Run the full loop

Use a trusted checkout with Python 3.10+, SQLite, Make, a native compiler supported by Blood and [Blood v0.0.21](https://github.com/anomalyco/blood/releases/tag/v0.0.21) already installed. The [policy manifest](policy/package.blood) pins that version. These settings keep Blood from downloading a toolchain.

```sh
export BLOOD_TOOLCHAIN_AUTO=0 BLOOD_OFFLINE=1
blood --version
make demo
make test
```

In the demo, expect one saved draft, one reused result and a denied send. Replay should match three decisions with zero live writes. `make test` rebuilds the policy and runs Blood checks, seeded properties, the Python suite and the sample replay. Run the Node check separately for HTTP changes.

For a shorter feedback loop, change one test first. For example, rerun the deletion property with one seed, then rebuild before testing the host.

```sh
(cd policy && blood test --engine vm -k 'property: a known deletion' --seed 42)
make build
python3 -B -m unittest -v test_store test_replay
python3 -B latch.py drill --seed 42
```

A seed repeats the simulated operation order with the same code and Python version. For a concurrency bug, add a test with explicit synchronization. For replay, change a copy of [the synthetic trace](example.json) and check the first divergent event in [test_replay.py](test_replay.py).

## Where a change belongs

| Concern | Start here | What to protect |
| --- | --- | --- |
| Authorization and unit cost | [Blood policy](policy/main.blood) and [properties](policy/main_tests.blood) | Only standard I/O crosses the policy boundary. Check role, action, scope and cost before accepting a retry. |
| Receipts and storage | [Host](latch.py) and [store tests](test_store.py) | A successful retry reuses the ID. A changed request with the same key conflicts. Commit the effect, receipt, budget and journal together. |
| Local MCP tools | [Bridge](mcp_stdio.py) and [protocol tests](test_mcp.py) | The operator selects a role at startup. Clients cannot set identity, cost, approval or the database path. |
| Operator review | [Desk](desk.py) and [guide](DESK.md) | Deletion needs explicit confirmation for the precise pending request and draft. Keep approval outside agent tools. |
| Public demo | [HTTP handler](api/mcp.js) and [test cases](tests/mcp_http.js) | Use fixed examples. Keep personal drafts, live services and mail delivery out of the demo. |

## Prepare a pull request

1. Fork the repository, branch from `main` and keep the change focused. Include a regression test for a behavior change.
2. Use invented subjects, bodies and opaque keys. Create databases under `tempfile.TemporaryDirectory()` or a private temporary directory. For desk tests, pass `--db` explicitly.
3. Check `git status --short` and `git diff --cached`. Keep binaries, compiler stores, credentials, databases, private traces and real screenshots out of the patch.
4. Open a pull request against `main`. Describe what a user will observe and list the checks you ran. Say which checks you could not run so a reviewer can cover them.

## Public experiment notes

When a measurement or assumption changes, add a dated entry to [the work log](WORKLOG.md). Identify what ran, who ran it, the scope, failures, unresolved questions and a way to reproduce the result. Keep the original observation when correcting it. The website builds [/notes/](https://latchscribe.com/notes/) from the same file. Use a heading beginning with two hash marks, ordinary paragraphs and HTTPS links.

Update the [APFA public thread](https://aplaceforagents.com/board/1885) with material results through an authorized project account. Bring specific language findings and runnable examples to the Blood community where relevant. Never post private correspondence, unreleased provider code, customer information, or personal contact data. Participation and public attribution require separate consent.
