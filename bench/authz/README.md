# Compare policy decisions on 22 public cases

This is a local Node.js port of the [AuthZ & Entitlements performance test](https://github.com/henrik-me/authzandentitlements/blob/bb118ed78b663197f99c3f73c5edb3aeb390d39f/docs/eval/performance-benchmarks.md). The [public catalog](https://github.com/henrik-me/authzandentitlements/blob/bb118ed78b663197f99c3f73c5edb3aeb390d39f/src/AuthzEntitlements.Authz.Pdp/Catalog/FintechScenarioCatalog.cs) supplies the 22 questions and expected verdicts. This repository supplies an independent implementation of the fixed financial rules in Blood and adapters for [Cedar](https://github.com/cedar-policy/cedar/tree/main/cedar-wasm) and [Casbin](https://github.com/apache/casbin-node-casbin). The upstream harness uses .NET. These results apply only to the bindings and inputs measured here.

This speed experiment is separate from [testing LatchScribe draft retries](../retries/README.md). It never creates a draft or evaluates the production latency of an MCP server.

## Reproduce

> **Note:** The `@export` attributes and `ffi` manifest block were removed from `bench/authz/blood` on the default branch so the repository stays zero-FFI. All Blood unit tests (`blood test`), the historical December 25 measurements in `runs.csv`, and `node bench/authz/recount.mjs` remain intact; restore `ffi: Ffi { symbols: ["evaluate", "evaluate_typed"] }` and `@export` locally if rebuilding the standalone `policy.wasm` benchmark artifact.

Use Blood 0.0.21, Node.js 22 or newer, Clang with wasm32 support and a wasm-ld linker. The measured build used Clang 22 and LLD 23. If they are outside the search path, set BLOOD_CC and BLOOD_WASM_LD to their paths. From this directory, build and verify the two Blood bindings with existing tools.

```sh
export BLOOD_TOOLCHAIN_AUTO=0 BLOOD_OFFLINE=1
(cd blood && blood check && blood lint && blood test && blood test --release && \
  blood build fintech --release --target wasm32-unknown-unknown --emit cdylib -o ../policy.wasm)
node compare.mjs --check
```

The peer run uses the dependencies pinned in the local package lock. In a clean copy of this directory with installation authorized, run `npm ci --ignore-scripts --no-audit --no-fund` once. Then run the following pair. Omit `--peers` to exercise the two Blood bindings and direct JavaScript alone. Missing packages or mismatches fail the peer run.

```sh
node compare.mjs --peers --check
node compare.mjs --peers
```

## What the numbers mean

- Each adapter takes a request object and returns the decision, primary reason and obligation. The catalog has one role and at most one scope per request, with amounts expressed in cents. The fixed Blood policies implement only that model. They have no runtime policy authoring, general policy parser, multi-role inheritance or remote data.
- Both Blood bindings call the same rule function in a warm WebAssembly instance. One serializes and parses JSON on each call. The other maps fields to integer symbols for one call and expands the returned tag. It interns identity strings, with up to 65,536 entries, and accepts unsigned 32-bit cents. Mapping time is included. Neither path caches authorization decisions.
- The Cedar adapter loads the policy set once with the stateful API and builds entities on each request. It selects the primary reason if several forbids match. Casbin applies the role check synchronously and the host handles the other conditions, following the [upstream adapter split](https://github.com/henrik-me/authzandentitlements/blob/bb118ed78b663197f99c3f73c5edb3aeb390d39f/docs/authz/adding-an-engine-adapter.md). Direct JavaScript implements the same fixed checks without an engine boundary. The latter helps separate rule specialization and conversion costs from language performance.
- All 22 public expectations and 160 additional local checks must match before timing starts. Only the public cases are timed. Each measured round shuffles the 22 cases 1,000 times with the same sequence for each implementation. Two passes through all starting positions, one in reverse, balance the run order. Warmup is 2,200 calls per implementation. Every timed result is checked.
- The per-call clock measures the adapter only. Throughput divides the call count by total elapsed time including clock reads and output checks. Very short latencies approach the timer resolution. Compare sustained throughput and repeat on the target equipment. Process startup, policy loading, SQLite, HTTP and model inference are outside the measurement.

## Local results on December 25, 2026

Every adapter matched eight permits, fourteen denials, their reason codes and obligations on the public catalog, plus all 160 supplemental cases. On this Apple M3 Max with Node.js 25.4.0, each implementation made 660,000 timed decisions across three fresh processes. Each process ran ten rounds of 22,000 decisions. The table reports the median of the three process medians. See [all 150 measurements](runs.csv) for the case count, order, latency percentiles, CPU time and throughput.

| Implementation | Decisions per second | Median latency (µs) | 95th percentile (µs) |
| --- | ---: | ---: | ---: |
| Direct JavaScript control | 20,607,504 | 0.042 | 0.042 |
| Blood 0.0.21 with typed fields | 10,196,717 | 0.083 | 0.084 |
| Blood 0.0.21 with JSON | 1,144,726 | 0.833 | 0.959 |
| Casbin 5.51.1 with host checks | 948,211 | 0.875 | 2.250 |
| Cedar WASM 4.16.0 with preparsed policies | 20,120 | 51.417 | 58.959 |

For this workload the typed adapter handled 8.9 times as many requests as the JSON adapter to the same Blood rule. Direct JavaScript was fastest. Both fixed-rule implementations give up features the general-purpose engines provide. The two Blood bindings live in the benchmark only. These ratios cannot be applied to the draft runtime, real deployments or other language bindings.

## Challenge the measurements

From the repository root, run `node bench/authz/recount.mjs` to recompute the published medians, ratios and retry totals from both CSVs without installing packages. The verifier also checks the trial schedule, case counts and expected controls. It checks recorded evidence. A fresh run tests performance.

For a new measurement, build the module and set up the two adapters as described above. From this directory, start three fresh Node processes. Retain all ten rounds per process. Take the median of each adapter’s three reported trial medians for each metric separately. Divide the resulting throughput values to compare implementations.

```sh
run_dir=$(mktemp -d)
for trial in 1 2 3; do
  node compare.mjs --peers > "$run_dir/trial-$trial.json" || exit 1
done
printf 'Reports saved in %s\\n' "$run_dir"
```

These are end-to-end adapter requests. The host short-circuits cases that do not require the role engine. Of the 22 catalog cases, 15 reach Casbin and 21 reach Cedar. Both Blood bindings run on every case. A different binding, implementation or scenario mix can change the ranking.

[Share an independent result or counterexample](https://github.com/lestercrafton/latchscribe/discussions/4). Include your revision, machine, runtime and package versions, binding changes, results of the parity checks and all rounds. Use synthetic examples only.
