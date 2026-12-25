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
