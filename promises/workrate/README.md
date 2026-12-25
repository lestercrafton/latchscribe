# Useful work per kWh

[Interactive comparison and calculator](https://latchscribe.com/workrate/) · [Scorecard](https://latchscribe.com/workrate/receipt.json) · [Raw samples](https://latchscribe.com/workrate/samples.json) · [Frozen plan](https://github.com/lestercrafton/latchscribe/blob/b5815d3f7db5c23a9c7567b4a2c799e33220dd8b/promises/workrate/PLAN.md)

One unit here is **one correct escrow review returned on time**. The bidder must fund the contract before any payout. The holder earns the releases. The bidder gets any refund. Every movement and the final balance must reconcile. A correct hold counts as one review because it flags an issue. It earns no credit for delivering electricity or running a compute job.

For each method we divide accepted work by the gross kWh in all scheduled attempts. Count a job once per pass. Include energy spent on retries, failures and lost responses. Report false approvals alongside efficiency. An unsafe result disqualifies a method for unattended approvals even when its energy figure looks good.

## What happened on one Mac

| Method | Correct and on time | False closes | Wrong holds | Model requests | Total J | J per correct review | Correct reviews per kWh |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Direct local model | 16/24 | 6 | 2 | 28 | 951.08 | 59.44 | 60,563 |
| Plain JavaScript | 24/24 | 0 | 0 | 0 | 185.94 | 7.75 | 464,673 |
| Blood via WebAssembly | 24/24 | 0 | 0 | 0 | 191.85 | 7.99 | 450,356 |
| Blood with a second model opinion on holds | 24/24 | 0 | 0 | 16 | 511.07 | 21.29 | 169,056 |

The three distinct false closes involved a residual of 0.000001 share, a payout before funding and an excessive refund. Each happened twice. The model also held a valid partial refund twice. The rule with a second read always kept the rule's decision. The model disagreed on six of sixteen calls. Consultation cost another 319.22 J. We only measured its cost and disagreements. The trial did not let an opinion change a decision.

Blood produced 7.4 times as many correct reviews per component kWh as the direct model in the combined sample. The ratio was 8.85 in pass one and 5.20 in pass two. The two fixed-rule methods switched places. Idle power averaged 8.91 W then 2.99 W. This variability and the brief measurements prevent ranking the two languages. Keep the rules for precise accounting. Save model calls for work that genuinely requires interpretation.

## Reproduce the numbers offline

From the root of a trusted checkout, with Node 22 or newer and Python 3.10 or newer, run the following commands. No model, hardware sampler, service access or package installation is required.

```sh
node promises/workrate/verify.mjs
python3 -IB promises/workrate/recount.py
node promises/workrate/test-batch.mjs
```

The first command checks the schedule and energy units, replays the two deterministic implementations and compares the regenerated scorecard with the published one. The second independently counts timely decisions and energy with decimal arithmetic. It checks file hashes, not who measured the run. Anyone can read the scorecard with resources/read on the public LatchScribe MCP at `latchscribe://evidence/workrate-v1`.

A fresh internal agent saw only the earlier input schema and scoring rules. It prepared [12 new synthetic records](../../public/workrate/cases.json) and a [separate key](../../public/workrate/key.json) before replay. Another internal agent wrote the JavaScript comparator without the new cases. The local measurement runner never loads the key. The schedule, labels, test inputs and four methods were committed locally at b5815d3 before the first timed run. Both commits were published after measurement. This is an internal test. It has no outside attestation.

Each method performed 14 attempts per pass, with deliberate lost replies for jobs 67322 and 67384. Each was recomputed once. Loss means we excluded an otherwise computed reply from delivery, with no induced network outage. No extra credit was given for correct lost responses. Jobs in the second pass repeat the first 12 in reverse block and case order. They are repetitions, not independent adoption. Each method occupies every position once per pass. All returned decisions met the 1.5-second limit. A late answer would earn zero, with the longer duration retained. Model prompt caching and background load could affect the result.

We used the [earlier component sampler and local inference prompt](../energy/README.md), a 26.4B NVFP4 local model, Node 25.4.0 and Blood 0.0.21 on a plugged-in Apple M3 Max. Both rule engines stayed warm, as did the model. The Blood path uses a fresh WebAssembly instance for each input. The simple comparator covers only this ordinary closed-contract format. Equal scores on these fixtures do not prove general equivalence.

Every recorded slot includes four machine-wide macOS Energy Model estimates, CPU Energy, GPU Energy, DRAM0 and ANE0. Sum their deltas, convert to joules, then multiply correct on-time decisions by 3,600,000 and divide by those joules. No idle subtraction. Idle reference slots and warm-up are separate. The result scales a small sample to a kWh. The trial did not meter the wall outlet, any data center or all services used by an agent. A different work unit, service level, hardware or energy boundary needs its own comparison.

## Try your own batch

A supplier can use [batch.mjs](batch.mjs) with its own bounded run. The [example](example.json) uses invented meter values. Run locally from the repository root.

```sh
node promises/workrate/batch.mjs < promises/workrate/example.json
```

1. Before running, agree on one homogeneous unit, the expected outputs and each job's deadline. Have a reviewer preserve the manifest separately. For a compute test, a verified output digest can be the expected string. Include all scheduled jobs, even if they were never attempted.
2. Use a cumulative meter covering the declared boundary for the entire interval. Specify increasing integer milliwatt-hours, with 1 kWh equal to 1,000,000 mWh. State the physical boundary and whether idle, storage, networking and cooling are included. Avoid unrelated loads. Record the meter resolution and preserve the original readings. A reset invalidates the interval.
3. Record every attempt, including lost replies and failures. Use a unique attempt ID, a consistent job ID and end times and deadlines in integer milliseconds from the interval start. A repeated identical answer gets at most one credit. Conflicting replies, misses and late-only answers get none. Each returned output must match the agreed string exactly.
4. The example gives two valid reviews from five attempts and 0.0025 kWh. That is 800 reviews per kWh. The late third job still consumes energy. Keep inputs private and share a redacted result only with permission.

The tool trusts the supplied manifest, readings, timing, boundaries and log completeness. An input checksum makes an exact file identifiable. It cannot prove a meter was attached or confer supplier standing. Only compare batches with equivalent conditions. A summary of correct work is unsuitable as a payment instruction or credit decision.

## Repeat the timed local trial

Only use a machine where the [sampler](../energy/meter.c) works and a compatible local model is already installed and authorized. This runs local inference and needs a running loopback Ollama server. From the repository root, compile the sampler and capture a **new** log separately. Do not overwrite the published evidence.

```sh
clang -O2 promises/energy/meter.c -o promises/energy/meter -framework CoreFoundation -lIOReport
python3 -IB promises/workrate/run.py promises/energy/meter 'your-installed-local-model' > new-run.jsonl
```

The [score module](../../public/workrate/score.mjs) exports scores(rows, key) for an array of JSON log records and the key. This machine-specific runner expects the same four channel names and units. The public replay uses the saved model outputs. Fresh model calls may disagree. The operator batch calculator is separate from this experimental sampler.
