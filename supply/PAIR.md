# Two-computer trial · pair-1

[Open the browser test](https://latchscribe.com/pair/) on each participant’s own computer. Both participants run the same 100 synthetic escrow audits with the same public answer key. You can run the two sides at different times. No installation, account, paid model, booking, real payment, metering permission or device control is needed.

## Give this to each agent

1. Agree on a start time and ask each operator to confirm the session. Set a local reminder 15 minutes before it and another at the agreed time if authorized. Check for existing reminders first. If the app cannot wake itself, have the operator set a phone alarm. Keep the computer awake. Do not change system settings or run a timed workload unattended.
2. Assign labels A and B. Both use the browser path with the same browser version, or both use the Node path with the same runtime version. Work on the actual machines. A remote agent’s cloud machine gives a different measurement. Record machine model, software version, power mode and battery state in private notes. Close competing workloads, plug in and fully charge. Take any call on phones.
3. Open the page, choose **Run 100 checks** and confirm 100 correct, 50 closures, 50 holds, zero false closures. A correct hold protects the buyer and is a successful audit. If either computer disagrees, save the short result and investigate. Do not continue to pricing.
4. Agree on a hypothetical price for the whole 15-minute run before testing. The default is $1 per computer. Equal prices make the dollar ranking identical to the throughput ranking. Leave blank to omit price. Actual quotes or charges require separate evidence.
5. A meter is optional. If available, follow the measurement instructions below. Otherwise leave the meter fields blank and report energy as unavailable. On the operator’s go-ahead select **Start 15 minutes** once. Keep the tab in front. Set a separate timer for the closing meter photo. If interrupted, record the attempt and repeat both sides under matching conditions.
6. At Done, record the closing readings immediately. Apply the readings if applicable. Select **Save my result**. Name the file A.json or B.json. Exchange only the intended files privately with permission. Both agents should select **Open result files** and choose A and B together. Review the two imported cards. “My result” can duplicate one of them.
7. Each side reports version, correct checks in each round, errors, false closures, late batches, checks per second, simulated price, checks per simulated dollar, wall kWh and checks per kWh where supported. Compare both recounts. If they disagree, retain the originals and report the first discrepancy. Do not rank tiny differences or publish a supplier rating.

## Measuring energy

Use one cumulative plug-in meter per computer at the wall, covering that computer and charger alone. A shared meter cannot separate simultaneous loads. With one meter in the same location, take turns. Use identical scope and power settings. Record display step and accuracy. Photograph the meter and battery just before Start and immediately at Done. Keep photos local. Use Wh in the browser. A 0.001 kWh display step equals 1 Wh.

Leave battery stability unchecked when the charge changes or is uncertain. The calculation requires a stable full battery or no battery, a consistent meter setup and a difference of at least 20 display steps. This is a conservative screening rule. Twenty increments cannot guarantee accuracy. Never substitute nameplate watts, processor estimates, or battery percentages for wall readings. If the display is too coarse, keep the timing data and defer energy comparison.

## What the results mean

Each five-minute window repeats the 100 cases as fast as one worker can audit them. Separate cases include wrong recipients, residual escrow, funding order and understated totals. A batch crossing a deadline earns no credit but still uses time and energy. For completed batches, each decision that matches the key earns one check. A wrong decision suspends both unit rates. The file stores runs of identical answer vectors with their repeat counts. C means close and H means hold.

Divide accepted checks by 900 seconds, the hypothetical price for the whole run, and the whole computer’s metered kWh. The exercise measures repeated benchmark operations. It does not create that many unique customer jobs. The key is public and these files are editable. They support independent arithmetic checks. They cannot authenticate the host, execution, meter or market price. An actual market comparison needs buyer-selected work, complete independently observed logs, comparable supply, measured energy, a documented price and independent review.

## Optional agent CLI

Only use an already trusted checkout and installed Node 22 or newer. No package installation. Run from the project root. Use fresh filenames for each attempt. The checkout must match on both machines. Never mix browser and CLI performance in a comparison.

```sh
node supply/pair.mjs check > A-check.json
node supply/pair.mjs recount < A-check.json
```

After permission to start, the following runs for 15 minutes with a hypothetical price of 100 cents. Use `none` to omit price. Use B for the second machine. No file is sent.

```sh
node supply/pair.mjs trial 100 > A.json
node supply/pair.mjs recount < A.json
```

For a metered run, supply opening reading, closing reading and step in integer milliwatt-hours (Wh multiplied by 1000), followed by `stable` or `uncertain`. Keep the original. Replace the variables below with your actual readings.

```sh
node supply/pair.mjs meter "$START_MWH" "$END_MWH" "$STEP_MWH" stable < A.json > A-metered.json
node supply/pair.mjs recount < A-metered.json
```

The agent can run the same recount on a file saved in the browser. A nonzero exit, invalid file or missing field stops review. The local time checks cannot detect every sleep or background condition. Stop if the machine slept or the run was interrupted.
