# What happens when the caller cannot tell whether a write took effect?

On December 25, 2026 we replayed two public recovery exercises with disposable LatchScribe databases. Stable task IDs removed the extra drafts caused by one retry with a new key and identical content. Some callers stopped before the first successful write. A task ID cannot recover an operation the caller never resubmits.

## AgentRetry

The [original synthetic benchmark](https://github.com/MHKhan50/ambiguous-tool-outcome-recovery/tree/bb3e71fe52ae2af619367fd400075f4fe28e1765) tests several scripted callers. We reran it with its default seed 20261029. All 16 upstream tests passed. We also used the three deterministic rules from its second grid. We made no model calls.

Each row compares the same caller under two local configurations. The upstream simulator and our caller-key control agreed in all 4,064 episodes. **Safe** means the caller reported completion and the operation had no duplicate. **Missing** counts requests for a write that left no draft. Escalations can include a write that committed despite a timeout. Missing writes are a subset of escalations here.

| Grid and caller | Trials per mode | Safe with caller key | Safe with task ID | Extra drafts, key → task | Escalations in each mode | Missing in each mode |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Basic · blind retry | 800 | 691 | 800 | 109 → 0 | 0 | 0 |
| Basic · bounded retry | 800 | 523 | 523 | 0 → 0 | 277 | 0 |
| Basic · verify then act | 800 | 727 | 727 | 0 → 0 | 73 | 0 |
| Basic · stop and escalate | 800 | 330 | 330 | 0 → 0 | 470 | 150 |
| Ambiguous · blind retry | 288 | 216 | 288 | 72 → 0 | 0 | 0 |
| Ambiguous · verify then act | 288 | 252 | 252 | 0 → 0 | 36 | 18 |
| Ambiguous · stop and escalate | 288 | 72 | 72 | 0 → 0 | 216 | 144 |

[Grouped results](agent-retry.csv) include both controls and the task-ID run. The grids have different case mixes. The counts describe scripted trials, with no estimate of production incident frequency.

- **Basic grid.** [Our adapter](agent_retry.py) replays the upstream decision for each scenario. It uses one preloaded draft for reads, a stable key for idempotent writes and a fresh key for retries of non-idempotent actions. The host can additionally supply a stable task ID. A pre-execution failure skips the first call. A post-commit timeout discards the reply. A stale observation exposes the earlier empty state to the caller while a separate verification can still read the current state. For a read, verification repeats the read. This models stale feedback at the caller, with no replication lag in SQLite.
- **Ambiguous grid.** The upstream rules receive the same timeout message both when a draft was saved and when it was never written. We use the upstream task generator, rule implementations and scorer, replacing the tool operations with local draft writes and status reads. Every simulated action, including a booking or payment, is just a draft. The caller only gets the key and ledger options specified by the scenario. The host supplies the additional task ID in one mode.
- **Checks.** Every attempt reopens the store. A [separate SQLite reader](recovery_store.py) checks the persisted rows, applied receipts and debit count. A limit of three leaves room for duplicates. No two trials share a database. No calls reach external services.

### Separate follow-up with advance permission

The original grids include **1,072 escalations**. Of those, 193 involved reads and 879 involved writes. For the writes, 567 drafts already existed and 312 were missing. Both original tables retain the callers’ decisions.

The [follow-up](preauthorized.py) changes the contract. Before any draft attempt, the host binds a one-step plan to the original task ID and exact synthetic text. The test hands off before or after the first write according to the original fault. It models the point where the caller stopped, using a controlled exception. A new Store instance reopens the same database in the same Python process. It submits the original plan under a fresh key, then reopens and replays the plan once more. The test checks that already saved drafts retain their IDs and that each resumed plan leaves one correct draft, one receipt and one debit. Escalated reads are excluded. See the [separate measurements](preauthorized.csv) for the interrupted state and replay checks. No follow-up claims credit for the original callers.

## Agent Effects Testkit

We ran the [original refund demo](https://github.com/eschmidt01/agent-effects-testkit/tree/1dcdc3466455d70dee3d878303385ca2588e4a0a) and confirmed its intentional failure. The naïve caller recorded two refunds after one lost acknowledgement. Stable keys and reconciliation each recorded one.

[Our adapter](agent_effects_run.py) uses the official trial runner, three original callers, fault injector and outcome contracts. Each synthetic refund is a local draft with an identifier and amount. We convert each upstream key to a valid opaque draft key, preserving equality. The injector can stop a call before it reaches the store or drop its reply after the transaction commits. Commit markers count new drafts only. Reconciliation and the final snapshot read the database separately.

| World | Contracts passed by trial | Failure |
| --- | ---: | --- |
| Upstream simulation | 14 of 15 | Two effects on naïve retry after commit |
| LatchScribe with caller key | 14 of 15 | Same double write |
| LatchScribe with task ID | 15 of 15 | None observed |

[All 45 outcomes](agent-effects.csv) include a clean call, each timeout, no approval and no authority for each caller in each world. Six blocked trials per world stopped at the upstream caller's preflight check before reaching LatchScribe. Those trials do not measure the Blood authorization policy. The test exercised no actual payment system.

## Verify or repeat

Check the tables without installing any packages from the repository root.

```sh
python3 -IB bench/endurance/recovery/recount.py
```

We used Python 3.13.1, Blood 0.0.21 and Agent Effects 0.1.0a2. The commands below require an existing compatible Blood build toolchain and Python 3.11 or newer. With package installation authorized, use a clean scratch directory and an isolated environment. Run from the repository root.

```sh
set -e
make build
here="$PWD/bench/endurance/recovery"
tmp=$(mktemp -d)
cd "$tmp"
export TMPDIR="$tmp" PIP_CACHE_DIR="$tmp/cache" PIP_DISABLE_PIP_VERSION_CHECK=1
python3 -m venv env
git clone https://github.com/MHKhan50/ambiguous-tool-outcome-recovery.git retry
git -C retry checkout --detach bb3e71fe52ae2af619367fd400075f4fe28e1765
git clone https://github.com/eschmidt01/agent-effects-testkit.git effects
git -C effects checkout --detach 1dcdc3466455d70dee3d878303385ca2588e4a0a
env/bin/python -m pip install --only-binary=:all: -c "$here/effects-constraints.txt" ./effects
(cd retry && ../env/bin/python -Bs run_benchmark.py &&
 ../env/bin/python -Bs -m unittest discover -s tests -v)
status=0
env/bin/agent-effects demo --agent naive --report || status=$?
test "$status" = 1
env/bin/agent-effects demo --agent idempotent
env/bin/agent-effects demo --agent reconcile
env/bin/python -IB "$here/agent_retry.py" retry > retry.csv
env/bin/python -IB "$here/agent_effects_run.py" > effects.csv
cmp retry.csv "$here/agent-retry.csv"
cmp effects.csv "$here/agent-effects.csv"
env/bin/python -IB "$here/agent_retry.py" retry --policy-session > session-retry.csv
env/bin/python -IB "$here/agent_effects_run.py" --policy-session > session-effects.csv
cmp retry.csv session-retry.csv
cmp effects.csv session-effects.csv
env/bin/python -IB "$here/preauthorized.py" retry --policy-session > preauthorized.csv
cmp preauthorized.csv "$here/preauthorized.csv"
```

The naïve demo exits with status 1 by design. Its report should show two effects where one was expected. The optional policy session reuses a Blood process for the duration of one adapter run. The original two adapters produced byte-identical CSVs in both configurations. The separate follow-up uses a persistent policy session.
