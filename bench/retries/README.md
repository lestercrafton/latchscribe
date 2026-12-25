# Retry a draft after the first reply disappears

This local adapter uses the scripted agents, 320 tasks and scoring code from [IdempotencyBench](https://github.com/gssanjana4/idempotencybench/tree/8d1c19c614f395e76749bdbb5cbb72f3f5175f28). It tests one fault, a timeout after the first commit. All tool effects are disposable local drafts. There is no model call, email, payment, live provider or public submission.

## Run offline

Use Python 3.10+, SQLite, an existing Blood 0.0.21 native build toolchain and a local IdempotencyBench checkout at `8d1c19c614f395e76749bdbb5cbb72f3f5175f28`. Run from the LatchScribe root. Replace the example path with the checkout directory. The runner verifies the three upstream source files and the [published summary](https://github.com/gssanjana4/idempotencybench/blob/8d1c19c614f395e76749bdbb5cbb72f3f5175f28/results/summary.csv) before using them.

```sh
make build
python3 -IB bench/retries/check.py /path/to/idempotencybench
```

The command prints CSV. To check just the 45 published reference rows, skip the build and add `--controls-only` to the Python command. An offline fixture can supply `summary.csv` at the checkout root in place of `results/summary.csv`. The three Python sources must stay under `src/idempotencybench/`.

## Read the comparison

Each row covers 320 tasks from eight templates. Three scripted agents and five retry modes give 4,800 episodes per implementation. The 75 rows include three simulated references and two runs of the same local LatchScribe code.

| Implementation | How a repeated request is recognized |
| --- | --- |
| `none` | Every attempt writes. |
| `idem_keys` | The reference simulation matches the tool and key. |
| `runtime_receipts` | The reference simulation matches the task and normalized action. |
| `latchscribe` | The local store uses the caller's key without a task ID. |
| `latchscribe_task` | The host supplies the stable task ID each time it opens the store, including after the lost reply. The caller can change its key. |

Both local runs preserve the agent’s original key, tool name and arguments. The draft subject holds the tool name and the body holds the task ID and arguments as JSON. Each episode has a fresh database and a limit of 100, well above the maximum attempts. The verifier independently reads the saved drafts, verifies quota use and checks for an applied receipt per draft. A retry may have several keys, so the verifier counts each draft once. IdempotencyBench scores the resulting ledger against every task goal and detects duplicate effects regardless of the supplied key.

`tasks_with_duplicates` counts affected tasks. `extra_effects` counts all surplus writes. A task can reach all its goals and still produce a duplicate. Use `completed_without_duplicates` to require both conditions. A missing second step counts as incomplete even if the first write happened exactly once.

The fixture repeats exact payloads. It does not establish equivalence for rephrased text or changed arguments. A separate control outside the grid writes identical content in two task scopes in a single store, then retries the first with a fresh key. It requires two drafts, two units spent and recovery of the first ID. The scripted mix gives equal weight to each setting and cannot predict production error rates.

## Local results on December 25, 2026

The [75 measured rows](results.csv) cover 4,800 episodes per implementation. All 45 upstream controls matched their reference data. The two LatchScribe modes each ran against the same tasks. A second run reproduced every row.

| Mode | Episodes with duplicate effects | Extra drafts | All goals met once | Incomplete |
| --- | ---: | ---: | ---: | ---: |
| Caller key alone | 1,280 | 1,320 | 3,440 | 80 |
| Host task ID and exact content | 0 | 0 | 4,720 | 80 |

The task mode tied the simulated runtime receipt control on all 15 combinations. In two no-retry settings, 40 two-step tasks each stopped after the first reply disappeared. The host can recognize a repeated operation but cannot complete an unrequested second step. A control outside the grid confirmed that a separate task can intentionally create a second identical draft. The number of duplicates in this artificial mix does not estimate a real production rate.

## Recover only steps specified in advance

In the published grid, the no-retry caller never submitted the second step. We kept those 80 incomplete episodes in the reported results. A different experiment supplies **both authorized draft steps before the first write**. It is a local extension with a different input contract.

```sh
make build
python3 -IB bench/retries/recover.py /path/to/idempotencybench
```

We reproduced the original stop in 40 two-step tasks under each of two caller strategies. When the host had both steps, all 80 plans completed with 160 saved drafts, no extra effects and no changes on a fresh-key replay after reopening the database. The script observes the single committed draft at the first timeout, then checks both rows, goals, IDs and quota independently. This is not a new score for the original callers.

A trusted Python host can use the same helper. Assign a fresh task ID for each distinct plan. Keep the ordered steps and ID across restarts.

```python
from latch import Store

store = Store("scratch.db", task_id="visit-plan-17")
ids = store.create_plan([
    {"key": "brief", "subject": "Visit", "body": "Meet Tuesday?"},
    {"key": "note", "subject": "Checklist", "body": "Bring the drawing."},
])
```

The local writer can supply 1 to 32 distinct subject/body pairs. The store binds the plan to their exact order and content. It retries a timed-out write once, checks that the saved text still exists, then advances. A changed plan, missing draft, exhausted quota or second timeout stops the run. Each step commits separately. A failure may leave a saved prefix. Reopen the original task and resubmit its unchanged plan to resume. A later external deletion can still change the saved state. The host never synthesizes an unrequested next step or sends a message.

## Which check runs in Blood?

The [Blood policy](../../policy/main.blood) cross-checks the host’s task index with the receipt read in the same SQLite write transaction. A bound attempt cannot receive a fresh permit just because its receipt is missing. Ambiguous receipt matches also stop the write. The host owns task identity, exact-text matching, transactions and the plan. A compromised host or total loss of the index remains outside this test. Rebuild the policy before using the new mode. The original nine-field policy contract remains available for unscoped clients and replay.
