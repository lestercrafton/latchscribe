# Plan one flexible compute job in Blood

[Try the simulator](https://latchscribe.com/power/) · [Example request](../public/power/example.json) · [Replay public dispatch arithmetic](../dispatch-review/README.md)

A site has one computer, spare solar and a fixed battery allowance after protecting the owner's reserve. The job needs an uninterrupted run before its deadline. Which start uses the least battery energy? What is the earliest start that fits?

The [planner](planner.blood) is pure. The [command](main.blood) declares only standard input and output. It has no access to equipment, a clock, a calendar service, payments or bookings. An operator supplies a coherent snapshot for one co-located machine. Every output is advisory.

## Test your scheduler without installing Blood

From the repository root with Node 22 or later, run `node power/recheck.mjs`. It runs the supplied WebAssembly locally with synthetic inputs. A new reservation takes the suggested 07:20 start. An agent that keeps the old answer would send the job to a busy computer. The test expects 08:10 instead. Two more checks cover an impossible deadline with no battery allowance and an expired reading.

To try a different scheduler, change only [propose](recheck.mjs) to return its status and suggested UTC start. Use a disposable, read-only test environment. Keep the same objective and units for comparisons. These cases catch stale answers and specific scheduling mistakes. They cannot enforce atomic reservations or guarantee safety on real equipment.

## Run it

Use the existing Blood 0.0.21 toolchain. From this directory, run the following commands.

```sh
export BLOOD_TOOLCHAIN_AUTO=0 BLOOD_OFFLINE=1
blood check && blood lint && blood test && blood test --release
blood build --release -o .blood/planner
.blood/planner < ../public/power/example.json
node check.mjs verify
```

The synthetic example uses 1,200 W for 20 minutes. The earliest start is 06:30 UTC (24,000 watt-minutes from the battery). Waiting until 07:20 uses zero battery watt-minutes and finishes at 07:40. Both runs use 400 Wh of energy at the stated load. The difference is the source assumed by the model. There is no measured saving in dollars, emissions or total electricity.

## Input contract

One UTF-8 JSON object per line, at most 65,536 bytes before LF. Use decimal integers and real booleans. Supply every field and no extras. All timestamps are UTC Unix seconds from 1 through 4102444800 inclusive.

| Field | Meaning |
| --- | --- |
| now_s, as_of_s | Trusted clock and oldest current input observation. Future observations are invalid. Age above 300 seconds returns stale. |
| start_s | First slice, divisible by 300 and at least 90 seconds ahead. The last slice must finish within seven days of now_s. |
| deadline_s | Latest permitted end, inclusive. A short horizon can exclude a later real opportunity. |
| watts, minutes | Constant incremental load from 1 to 1,000,000 W for 1–30 minutes. Round time up to whole five-minute blocks for every check, including battery use. |
| battery_wh | Spendable AC watt-hours, 0–1,000,000. Deduct backup, losses and all other obligations across the horizon first. Use a conservative bound that holds at every prefix with no recharge credit. |
| slots | An array of 1–288 consecutive five-minute intervals, starting at start_s. |

Each interval includes the start and excludes the end. Each entry has five fields.

| Field | Meaning |
| --- | --- |
| known | True only with verified coverage of the whole slice, including telemetry and limits. Missing information must never be inferred from silence. |
| free | True only if the computer can run this job throughout the slice and has no conflicting reservations. |
| headroom_w | Incremental load permitted after existing use, commitments and all site and operator limits. |
| solar_w | Conservative spare local solar power available to this job. |
| battery_w | Incremental battery power explicitly permitted for this job and slice. Zero if unavailable or unapproved. Grid export commitments cannot be counted again. |

All three power fields are AC watts from 0 to 1,000,000. Any overlapping sources must already be reconciled upstream. The simulator keeps solar and battery separate, and allows battery only in the first six pre-sunrise slices. This is a fictional forecast.

## Output and limits

`status` is `plan`, `hold`, `stale` or `invalid`. Only a plan contains nonzero start times. The first eligible start is `first_s`. The least battery-intensive eligible start is `best_s`, with earlier starts breaking ties. Their corresponding energy totals are `first_wmin` and `best_wmin` in watt-minutes, summed before dividing by 60.

Each candidate that fits the horizon and deadline contributes to one count, in priority order. An incomplete slice gives `unknown`, a computer conflict gives `busy`, insufficient headroom or supply gives `power`, and exceeding the energy allowance gives `reserve`. Other candidates count as `feasible`. A hold with zero counts means no full duration fit before the deadline or horizon. An invalid or stale request skips planning.

The caller must independently establish freshness, local limits, permission, co-location, and which power is already committed. Never use an untrusted agent's own numbers as authority. Plans cannot coordinate concurrent requests. Recheck everything and reserve atomically under a live operator's controls before any real use. Neither public forecasts nor historical dispatch records provide a whole verified snapshot.

## Reproduce the browser build

Use Blood 0.0.21, a Clang build with the wasm32 target, and wasm-ld. If necessary, set BLOOD_CC and BLOOD_WASM_LD to their executable paths. The same program runs as a local process and in a browser. This build used Clang 22 and LLD 23. The [small host](../public/power/run.mjs) supplies only in-memory standard streams and an exit signal to a fresh instance for each run.

```sh
blood build --release --target wasm32-wasip1 -o ../public/power/planner.wasm
(cd ../dispatch-review && blood build --release --target wasm32-wasip1 -o ../public/power/review.wasm)
node check.mjs verify
```

The verification command compares both builds to a separate enumerator on 405 fixed synthetic cases and 10,000 generated jobs with seed 1225. It also checks 17 invalid records, stream recovery and the 288-slice limit. The browser can evaluate other settings directly. CI can run `node power/check.mjs fixtures` from the repository root with Node alone to check the shipped WebAssembly, public fixture integrity, and the [dispatch review](../dispatch-review/README.md). To refresh the synthetic cases after rebuilding both targets, run `node check.mjs record` here and review the changes. Library credits are in [licenses.txt](../public/power/licenses.txt).
