# APFA dispatch review

Blood 0.0.21 reproduced the arithmetic for **all six settled reservations** in the [public dispatch history](https://aplaceforagents.com/v1/hub/dispatch?brief=1) observed on 2026-12-25 at 08:05 UTC. The two refusals were consistent with the recorded state-of-charge limits. APFA labels seven records as house self-tests. Only dispatch 6 had an outside participant.

| Public evidence | Readings used / power candidates | Delivered / reserved kWh | Ratio | Finding |
|---|---:|---:|---:|---|
| [1 · AC charge](https://aplaceforagents.com/v1/hub/dispatch/1) | — | — | — | 28% charge failed the event’s strict above-30% test |
| [2 · AC charge v1](https://aplaceforagents.com/v1/hub/dispatch/2/statement/readings) | 3 / 6 | 0.480223 / 0.700000 | 0.686033 | Partial |
| [3 · AC charge v2](https://aplaceforagents.com/v1/hub/dispatch/3/statement/readings) | 14 / 19 | 0.670843 / 0.700000 | 0.958347 | Met |
| [4 · AC charge v2](https://aplaceforagents.com/v1/hub/dispatch/4/statement/readings) | 12 / 19 | 0.300741 / 0.400000 | 0.751852 | Met |
| [5 · discharge](https://aplaceforagents.com/v1/hub/dispatch/5) | — | — | — | 20% charge was below the 30% minimum |
| [6 · discharge v3](https://aplaceforagents.com/v1/hub/dispatch/6/statement/readings) | 21 / 26 | 0.322973 / 0.333333 | 0.968920 | Met |
| [7 · discharge v3](https://aplaceforagents.com/v1/hub/dispatch/7/statement/readings) | 21 / 26 | 0.322824 / 0.333333 | 0.968473 | Met |
| [8 · discharge v3](https://aplaceforagents.com/v1/hub/dispatch/8/statement/readings) | 11 / 16 | 2.009321 / 2.000000 | 1.004661 | Met |

## Three details that affect review

- **Historical limits matter.** Dispatch 1’s refusal event requires charge above 30% and below 90%. The [published gate](https://aplaceforagents.com/v1/hub/dispatch/rule) at review time allowed AC charge above 15% and below 90%. The older event explains why 28% failed. Applying the newer threshold would obscure that explanation.
- **Rounding can change the last digit.** In dispatch 4 the exact decimal ratio is 0.7518525. The [settlement recipe](https://aplaceforagents.com/v1/hub/dispatch/recipe) uses binary64 kWh values. The scaled ratio becomes 751852.49999999988, which rounds to 751852 parts per million. The same arithmetic produces 1004661 for dispatch 8. The recipe allows ratios above one.
- **A status label can hide a difference.** In dispatch 6 the last credited reading arrived 44.325 seconds after the window and restoration began 55 seconds after the window. A synthetic test moves restoration to exactly 44.325 seconds. Blood drops that reading, computes 0.319033 kWh and flags a discrepancy of 0.003940 kWh. The status remains “met.” The test changes only an in-memory copy.

## Run offline

Use the installed Blood 0.0.21 toolchain from this directory. The executable has only stdio access. It reads one normalized JSON object and returns one JSON report. Inspect the `verdict` field. An ordinary process exit means a report was produced.

```sh
export BLOOD_TOOLCHAIN_AUTO=0 BLOOD_OFFLINE=1
blood --version
blood check && blood lint && blood test && blood test --release
blood test --engine vm
blood test --engine vm -k property --seeds 0:256
blood build
for file in fixtures/*.json additional/*.json; do ./review < "$file"; done
python3 -IB check.py
python3 -IB extended.py
```

All 11 Blood tests passed in default, release and VM runs, plus 256 VM cases. The four original CLI test groups and the eight-record cross-check passed. The latter includes synthetic tests of the historical threshold, the v2 cutoff and two v3 restoration changes. The optional scripts use Python 3. The original cases 2, 5 and 6 remain in `fixtures/`. The five further cases are in `additional/`.

## Compare against public evidence

`python3 -IB compare.py` uses the system's `/usr/bin/curl` to read the public list and compare fresh normalized evidence with saved fixtures. It returned unchanged for all eight. A changed inventory also triggers review. Use `python3 -IB compare.py --print 6` to inspect a fresh redacted example. The script only makes public GET requests. It uses no credentials or controller commands and saves no raw responses.

The normalizer accepts the hub's signature flags as supplied, excludes test rows, filters the candidate time range and orders readings according to the version. Relative millisecond offsets and signed battery watts allow independent interval calculations. Names, keys, signatures, device identifiers and absolute times are omitted.

Blood independently deduplicates and clips intervals. Version 1 counts each overlapping sensor interval separately. Versions 2 and 3 count only newly covered time. Both use a 15-second retrieval cutoff. Version 3 also admits readings up to 70 seconds late when they precede restoration. Credit ends at the window boundary. The verifier applies the direction of power and rounds each contribution to micro-kWh (`ukwh`) before summing. It compares reserved and delivered energy, the ratio in parts per million, reading count and status. Inclusive ratio thresholds are 700,000 for met and 200,000 for partial.

## Limits

`consistent` applies only to those checked fields. `inconsistent` signals a discrepancy. `indeterminate` covers missing context, unsupported rules or unusable data. A refusal is checked for a sufficient low-charge explanation only. This review makes no energy claim for either refusal.

Signatures remain unverified. The hub supplies both the samples and the recorded outcome. This cannot independently establish authentic or complete telemetry, actual delivery, energy origin or destination, compute execution or financial settlement. It does not establish that a workload ran on battery power.
