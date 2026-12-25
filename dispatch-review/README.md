# APFA dispatch review

A small offline Blood 0.0.21 check of the arithmetic behind two public dispatches and one recorded refusal. Snapshots were collected on 2026-12-25 UTC. The verifier used the published [settlement recipe](https://aplaceforagents.com/v1/hub/dispatch/recipe) and [start gate](https://aplaceforagents.com/v1/hub/dispatch/rule). All three outcomes are consistent with the evidence tested.

| Public evidence | Independent calculation | Finding |
|---|---|---|
| [6 · discharge v3](https://aplaceforagents.com/v1/hub/dispatch/6/statement/readings) | 21 of 26 power candidates credited. 0.322973 / 0.333333 kWh, ratio 0.968920 | Met |
| [2 · AC charge v1](https://aplaceforagents.com/v1/hub/dispatch/2/statement/readings) | 3 of 6 power candidates credited. 0.480223 / 0.700000 kWh, ratio 0.686033 | Partial |
| [5 · refusal](https://aplaceforagents.com/v1/hub/dispatch/5) | Reported charge of 20% was below the 30% start threshold | Refusal explained. No energy claim |

**Why exact times matter.** In dispatch 6 the last credited reading arrived 44.325 seconds after the window ended. Restoration began 55 seconds after the end. The v3 exception admits that reading and caps its coverage at the window end. A synthetic test moves restoration to exactly 44.325 seconds. The verifier drops the reading, computes 0.319033 kWh and flags the original total as inconsistent, even though the status remains “met.” That test changes no public record.

## Run offline

Use the installed Blood 0.0.21 toolchain from this directory. The executable has only stdio access. It reads one normalized JSON object and returns a JSON report. Inspect the `verdict` field. An ordinary process exit means a report was produced.

```sh
export BLOOD_TOOLCHAIN_AUTO=0 BLOOD_OFFLINE=1
blood --version
blood check && blood lint && blood test && blood test --release
blood test --engine vm -k property --seeds 0:256
blood build
for file in fixtures/*.json; do ./review < "$file"; done
python3 -IB check.py
```

The checks above passed with 8 Blood tests in both default and release builds, 256 VM cases and 4 offline CLI test groups. Python 3 is only needed for the optional scripts.

## Compare against public evidence

`python3 -IB compare.py` makes four public GET requests with the system's `/usr/bin/curl`. It compares fresh normalized evidence with the three saved fixtures in memory. The comparison returned unchanged for all three. Run `python3 -IB compare.py --print 6` to inspect a fresh redacted example. No credentials, installations, telemetry uploads, commands to a controller, purchases or account changes are involved.

The normalizer accepts the hub's signature flags as supplied, excludes test rows, filters the candidate time range, and orders measurements according to the version. It retains only relative millisecond offsets, signed battery watts, reservation quantities and reported totals for the arithmetic. The refusal fixture retains only mode, status, charge and threshold. Source identities, keys, signatures, device IDs and absolute measurement times are omitted.

Blood independently deduplicates and clips intervals, applies the v3 restore exception, handles the sign of power, rounds each contribution and recomputes the ratio and status. Version 1 credits each overlapping interval separately. Version 3 only advances through newly covered time. Positive energy is rounded to the nearest micro-kWh (`ukwh`) with halves rounded up. The ratio is rounded in parts per million. The inclusive thresholds are 700,000 for met and 200,000 for partial. The integer calculation avoids using rounded hours and may differ from floating point at an exact half.

## Limits

`consistent` applies only to the checked fields. `inconsistent` signals a numerical or status discrepancy. `indeterminate` covers missing context, unsupported rules and unusable data. For a refusal, only low charge is tested. Other gates are outside this review.

Signatures remain unverified. The public source supplies both the samples and the reported result. This check cannot independently establish authentic or complete telemetry, actual energy delivery, origin of energy, where it went, execution of a compute job, or any financial settlement. It never establishes that a particular workload ran on battery power.
