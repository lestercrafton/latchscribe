# Can eight overlapping requests share the last draft?

On December 25, 2026, Codex tested the local LatchScribe store on an Apple M3 Max using Python 3.13.1, Blood 0.0.21, Go 1.25.6 and Node 25.4.0. The [measurements](results.csv) separate each reference project's own tests from checks on LatchScribe. These are project measurements. Neither upstream project reviewed or endorsed the results.

## Concurrent operations with Porcupine

[Porcupine v1.3.1](https://github.com/anishathalye/porcupine/tree/v1.3.1) checked whether each observed history admits a valid ordering of operations. Any operation that finishes before another begins must come first. We wrote a [separate Go model](main.go) of the scoped draft rules. It receives the client inputs, responses and elapsed timestamps, with no access to the journal's commit order.

| Blood process lifetime | Store calls | Histories matching a valid order | Invalid histories rejected | Drafts saved | Reused receipts |
| --- | ---: | ---: | ---: | ---: | ---: |
| [One process per call](histories.jsonl) | 816 | 48/48 | 192/192 | 96 | 238 |
| [One shared session](session.jsonl) | 816 | 48/48 | 192/192 | 96 | 248 |

Each line of the capture represents one fresh SQLite database. A total of 16 histories per mode shared one unit each, 16 shared two and 16 shared three. [Eight client threads](capture.py) made two waves of calls with task IDs A, B and C, repeating text and changing some keys, roles and bodies. A reopened Store retried the first successful operation with a fresh key. The final observation read drafts, receipts, task bindings and quota directly through SQL and checked the journal count. That read is the eighteenth operation in each history, outside the 17 Store calls. Peak overlap was eight. SQLite serialized the writes.

The model checks the result, decision, reason, target, prior spending and final stored state. For every observed history, the checker must also reject four separate artificial changes.

- Move the final retry before any creation.
- Return the wrong receipt on that retry.
- Report an extra unit spent.
- Allow a reviewer to write.

The seed determines the submitted workload. Thread schedules vary, so the winning tasks and split between reuse, conflict and budget denial can change. A checker timeout fails the run. This samples successful call/return intervals on one machine. It cannot establish correctness for every schedule, a distributed backend or failures with missing responses.

## HCP-inspired draft controls

The [Handle-Capability Protocol reference runtime](https://github.com/SymbolicLight-AGI/handle-capability-protocol/tree/01daaa5206a7504f89ca2582c2d1bd01d1d4a6b2) passed its own 54 core tests. Porcupine passed its own 140 Go tests. Neither count scores LatchScribe.

Separately, **12/12** [draft controls](approval.py) passed using the default LatchScribe store. The [HCP tests](https://github.com/SymbolicLight-AGI/handle-capability-protocol/blob/01daaa5206a7504f89ca2582c2d1bd01d1d4a6b2/test/runtime.test.js) informed the following cases.

| Question | Draft checks |
| --- | --- |
| Who sees and uses which tools? | Role-specific tool lists, allowed reads and denied reads |
| Who may repeat a write? | Original ID, changed text and a different role |
| Can a deletion consume another request's approval? | Pending state, missing authority, wrong target, one-use approval and invalidation of a competing request |
| Can a reviewer explain a denial? | Recorded actor, action, target, key, reason and offline replay |

LatchScribe has fixed roles and operator-approved draft deletion. HCP includes dynamic grants, expiry, handles, providers and data transfer controls. This local adaptation covers the table above. It does not implement those other HCP features, reproduce the [paper's](https://arxiv.org/abs/2606.29073) full evaluation or rank these systems.

## Verify and reproduce

From this directory, with Go already installed, set aside local cache space. The Go module in this directory pins Porcupine by version and checksum. The first build downloads it. Use only environments where those downloads are authorized.

```sh
scratch=$(mktemp -d)
export GOENV=off GOWORK=off GOTOOLCHAIN=local
export GOCACHE="$scratch/cache" GOPATH="$scratch/go" GOMODCACHE="$scratch/modules"
go mod download github.com/anishathalye/porcupine
go mod verify
go run . < histories.jsonl
go run . < session.jsonl
```

Those two checks use only the Go model and the saved synthetic observations. To rerun the reference projects' tests and the adapted draft checks as well, use an existing Blood toolchain, Python 3.10+, Git and Node 22 or later. The HCP test suite here uses only built-in Node modules. The verifier requires a clean pinned HCP checkout.

```sh
git clone https://github.com/SymbolicLight-AGI/handle-capability-protocol.git "$scratch/hcp"
git -C "$scratch/hcp" checkout --detach 01daaa5206a7504f89ca2582c2d1bd01d1d4a6b2
make -C ../../.. build
python3 -IB verify.py "$scratch/hcp" > "$scratch/recount.csv"
diff -u results.csv "$scratch/recount.csv"
```

To sample fresh schedules and check those histories, keep both files outside the repository.

```sh
python3 -IB capture.py > "$scratch/default.jsonl"
python3 -IB capture.py --session > "$scratch/session.jsonl"
python3 -IB verify.py "$scratch/hcp" "$scratch/default.jsonl" "$scratch/session.jsonl"
```

The interval fields are monotonic nanoseconds relative to the start of each history. Each history uses only invented labels. None of these commands contacts a live agent service.
