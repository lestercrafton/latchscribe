# Can a healthy sibling clear an alert?

A fictional solar string drops from its usual 400 V to 320 V. At night the monitor cannot assess it. In daylight a second string reports 390 V while the first stays silent. The number is in range for the first string, but the reading came from the second one. The original finding stays open.

This LatchScribe example checks one proposed recovery at a time. It uses Blood 0.0.21 with standard I/O only. The simulated readings contain no site or customer records.

## Reproduce offline

Use an existing Blood 0.0.21 toolchain and Python 3.10+ from this directory.

```sh
export BLOOD_TOOLCHAIN_AUTO=0 BLOOD_OFFLINE=1
blood check && blood lint && blood test && blood test --release
blood test --engine vm
blood test --engine vm -k property --seeds 0:256
blood build --release -o ./review
./review < sibling.json
python3 -IB check.py
```

The [sibling case](sibling.json) returns `{"eligible":false,"reason":"other_input"}`. Change only `seen_input` from 2 to 1 and the same 390 V reading qualifies. The [Python check](check.py) runs seven named examples, compares 384 combinations with a separate fixed-case calculation and tests 16 invalid requests. In our local test, 8 combinations qualified and 376 were held. All 16 invalid requests were held. These are deliberately chosen test cases. They say nothing about how common a fault is.

## What the decision means

The [rule](main.blood) requires a matching site, input and incident number, adequate light and a reading taken after the finding, no later than the check and at most 900 seconds old. The fictional example accepts whole volts from 1 through 2,000 and requires a reading within 5% of the baseline, including both endpoints. These limits illustrate the test and are unsuitable as equipment settings.

The caller must provide the current open incident, stable input identities, a trustworthy clock, a validated baseline and a reliable assessment of light. There is no state between runs. Keep a finding open on missing evidence, a failed process, unreadable output or a negative decision. A positive decision only says that the supplied reading passes this example. It cannot authenticate a sensor, establish a physical repair, close an alert or control equipment.

## Replay the field comparison with invented readings

The [separate checker](comparison/main.blood) takes normalized evidence for one reading. A caller must check identity and time first. Voltage values are in tenths of a volt. Zero means missing. The voltage test accepts 88% through 120% of the reference, inclusive. The module test requires matching positive counts. Both require a positive voltage, comparable operating conditions, adequate light, a normal verdict and the right input. These comparisons depend on the monitor's own upstream checks and are unsuitable for equipment control.

```sh
cd comparison
blood check && blood lint && blood test && blood test --release && blood test --engine vm
blood build --release -o ./review
echo '{"same_input":true,"good_light":true,"operating":true,"fits":true,"check":"voltage","decivolts":4801,"reference":4000,"modules":0,"learned":0}' | ./review
```

This invented reading is one tenth of a volt over the upper bound. Expect `outside_band`. Changing 4801 to 4800 returns `consistent`. Both examples make zero model calls.

For the separate portal replay and the power comparison between a fixed JavaScript check and a local model, see the [aggregate field results](FIELD.md).
