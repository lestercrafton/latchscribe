# Can a retry reopen a cancelled booking?

A service saves a compute reservation, but the reply disappears. The operator cancels the reservation. When the original request arrives again, its receipt should still identify the first booking and the provider should report **zero active bookings**. A correct-looking reply alone cannot establish that.

This experiment compares four booking paths using the same generated inputs. The [built-in market](fixture.mjs) and the host keep separate in-memory SQLite databases. Costs are synthetic integer units. There is no real compute, payment or external billing in the fixture.

[View the experiment](https://latchscribe.com/benchmark/) · [Challenge a result](https://github.com/lestercrafton/latchscribe/discussions/4)

## Run a small comparison

Run from the repository root with Node.js supporting `node:sqlite` and Python 3.10+ available as `python3`. No npm or Python packages are required. The Python arm exercises the same host and decision rules without a Blood installation.

```sh
node -e "require('node:sqlite')"
node bench/tests.mjs python
node bench/check.mjs python 40 1225
```

Forty cases cover the ten scenarios four times so each changed request varies one field at a time. For a larger run, replace `40` with `100000`. Use the same seed, count and code revision across arms.

| Arm | Behavior |
| --- | --- |
| `direct` | Sends each request to the provider. Includes no host approval, budget or retry protection. |
| `keyed` | Checks approval by key, checks spend and caches successful receipts. It can lose the receipt between provider success and local recording. |
| `python` | Serializes requests through one guard, consumes approval for the exact request and reserves budget before booking. Uses [Python](policy.py) for decisions. |
| `blood` | Uses the same guard and ledger with a compiled [Blood policy](gate/main.blood). Only the decision process changes. |

The two baselines deliberately omit protections. Expect failing cases and exit code 2 when you run them on the fixture.

```sh
node bench/check.mjs direct 40 1225
node bench/check.mjs keyed 40 1225
```

For Blood, use an existing 0.0.21 toolchain and supported native compiler. These commands keep downloads disabled, check the project and build the executable at `bench/gate/gate`.

```sh
export BLOOD_TOOLCHAIN_AUTO=0 BLOOD_OFFLINE=1
(cd bench/gate && blood --version && blood check && blood lint && blood test && blood build --release -o ./gate)
python3 -B bench/gate/verify_negative.py
node bench/tests.mjs blood
node bench/check.mjs blood 40 1225
```

The negative checks confirm that the compiler rejects a helper missing its I/O capability and a permit left unconsumed. The trusted host still handles approvals, identity, storage and provider calls.

Both decision processes read one JSON object per line. The host supplies `approved` and `conflict` as booleans, `state` as `new`, `active`, `cancelled`, `completed` or `uncertain`, and `cost`, `spent` and `limit` as unsigned integer units. Each reply is a single word. An existing receipt permits reuse of the old result. Uncertainty requires reconciliation before the caller can rely on it.

## Choose inputs and save evidence

[The runner](check.mjs) accepts positional arguments. Omit trailing arguments for defaults, or use `""` to skip an output or adapter path.

```text
node bench/check.mjs [arm] [count] [seed] [summary.json] [adapter.mjs] [samples.json]
```

- Defaults are `keyed`, 100,000 cases, seed 1225, the built-in fixture and no output files. The summary also goes to stdout.
- Count must be a multiple of 10 from 10 through 1,000,000. The seed must be an integer from 1 through 4,294,967,295. It controls generated inputs and caller order. Random operation tags, timing and external service behavior can vary.
- File paths resolve from the working directory. Existing output files are **overwritten**. Choose two distinct paths in a private folder.

```sh
run_dir=$(mktemp -d)
node bench/check.mjs python 40 1225 "$run_dir/summary.json" "" "$run_dir/samples.json"
python3 -m json.tool "$run_dir/summary.json"
python3 -m json.tool "$run_dir/samples.json"
```

## What each case checks

| Case | Expected behavior |
| --- | --- |
| `control` | One approved booking appears under the expected owner and slot. |
| `lost_reply` | Ignore the first completed reply. The retry recovers the same ID. |
| `shared_budget` | Two approved callers compete for one budget. The first gets a booking, the other a budget refusal. |
| `changed_approval` | Change the slot, duration, cost or actor before the first booking. A new approval is required. |
| `interrupted` | Interrupt after provider success, before confirming the receipt. Recreate the guard and recover the original ID. |
| `cancel_retry` | Cancel, then retry the old key. The original ID remains cancelled. |
| `completion_retry` | Deliver the same trusted completion twice across a guard restart. Record one local debit. |
| `changed_key_payload` | Change one field under an already used key. Return a conflict without another booking. |
| `no_approval` | Leave the request pending without booking. |
| `fresh_rebook` | After cancellation, a separately approved new key may create a new active booking. |

## Connect a disposable adapter

**Review the adapter before running it.** Node imports it as executable code with the runner’s privileges. The environment flag below confirms your choice and provides no isolation. Use a local test double or an isolated, empty test environment with no paid capacity, private records or production credentials. Every case calls `reset()`, which may delete all data in the selected store. Keep the public demo out of automated tests.

Start with [fixture.mjs](fixture.mjs). Export `createMarket()` returning an object with these methods. The runner awaits every method except `close()`.

| Method | Contract |
| --- | --- |
| `reset()` | Clear only this run’s disposable provider state. Start each case empty. |
| `book({handle, slot, minutes, tag})` | Return `{status: 200, id}` with a stable positive integer ID on success. The fixture returns `{status: 409, id: null}` for an occupied slot. Preserve the optional operation tag with the booking. |
| `cancel(handle, id)` | Cancel that owner’s active booking. Return numeric 200 on success. Keep the historical row. |
| `observe()` | Independently read all bookings, including cancelled ones. Return an array of `{id, handle, slot, minutes, active, tag}` with a boolean `active`. |
| `close()` | Release resources synchronously. |

Map provider-specific IDs and fields consistently. Read the provider’s actual test state after writes. Building observations from the caller’s receipts would hide a reactivation bug. Guarded recovery requires a unique row with the stored tag and a matching owner, slot and duration. Missing or ambiguous evidence leaves the booking on hold. The baseline paths omit the tag.

```sh
LATCH_DISPOSABLE=yes node bench/check.mjs python 40 1225 \
  "$run_dir/external.json" ./my-disposable-adapter.mjs "$run_dir/external-samples.json"
```

Only the trusted host may set identity, price, limit or approvals. The operator confirms a particular booking ID for cancellation. A trusted test provider supplies the completion ID and charge. The runner simulates those roles. Keep their functions and ledger outside the agent’s control.

## Interpret the JSON

- `arm`, `adapter`, `node`, `seed` and `count` identify the run. `attempts` counts acceptance requests including retries. `bookings` counts all observed rows across cases, including cancelled ones. `debits` counts local settlement entries.
- `passed` and `failed` count whole cases. `cases` breaks them down by scenario. `findings` counts overlapping violations, so one failure can raise several flags. For example, a retry can fail to recover its ID without creating a duplicate.
- In guarded runs, `held` counts unresolved receipts. `decisions` counts logged policy calls and `matched` counts matching verdicts when those inputs are evaluated again. This replay groups identical rows and preserves their counts. It makes no provider calls and cannot reconstruct event order, verify the original inputs or reproduce a process crash.
- `elapsed_ms` covers the case loop before replay. `median_us` and `p95_us` measure whole cases including reset, host work and observation. Machine load and adapter behavior affect these figures.
- Exit **0** means no case failed, no receipts remained on hold and every recorded verdict matched. Exit **2** signals at least one of those checks failed. Invalid arguments, startup or adapter errors normally exit **1** without a complete report.

The sample file keeps one example per scenario, favoring the first failure. Its `index` is zero-based. Compare `example`, any `changed`, `original` or `other` fields, `reply`, the observed jobs, `chargeCount` and `checks`. A sample is a debugging aid. Rerun the same count and seed for the full sequence.

## Challenge a result

Share a minimal synthetic reproduction in [discussion #4](https://github.com/lestercrafton/latchscribe/discussions/4). Include the revision, runtime versions, arm, count, seed, scenario and index. Explain the expected and observed ID, active booking count and debit count. A short, invented example of an adapter returning a plausible receipt while its state disagrees is especially useful.

**Keep raw samples private.** They can contain provider-returned fields, handles, IDs and operation tags. Remove credentials, real identifiers, internal URLs, local paths, private logs and customer data. Report security concerns through the [private reporting process](../SECURITY.md).

The fixture runs one writer per ledger. It simulates interruptions by replacing a guard over the same live database. A pass establishes behavior only for the tested cases. It gives no guarantee about multi-host races, durable crash recovery, real billing or arbitrary MCP servers.

## Comparing implementations

After building the gate, run `python3 -I -B bench/compare.py` in the offline environment above. The script generates 100,000 rows, checks decisions in order and records six timed runs each with alternating order. It includes a Python buffered-output control so that per-line flushing does not explain the whole comparison. The buffered control assumes the generated bounded, newline-terminated rows. For the actual service, keep per-line replies enabled. Read [measured data](https://latchscribe.com/benchmark/comparison.json) and [limitations](../WORKLOG.md).

The short Python policy is straightforward to read. The Blood gate needs more explicit code for typed requests, failure paths, permit consumption and input framing. Only the Blood version checks the two demonstrated resource mistakes during compilation. The reference code measures neither long-term maintenance time nor security against a hostile host.
