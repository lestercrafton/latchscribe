# Which reading justified closing the finding?

On December 25, 2026, the Ovanova project team used Codex to compare a proposed recovery rule with saved decisions from a solar monitoring system. This was a read-only historical review. The public example uses invented data. The observations below are aggregate results from a separate internal test.

## Update after adding a provider timestamp check

A later revision also checks when the provider measured the reading. A fresh download can contain an older report. On the same 17 cases, **nine passed both timing scenarios, five stayed on hold, and three depended on a missing earlier timestamp**. A live decision with insufficient evidence stays open for review.

The time of the last observation that showed the fault was unavailable for some records because an hourly row could be replaced. We tested the earliest known time in the episode and, separately, a hypothetical observation immediately before the closing download where the earlier time was unavailable. The first scenario gave 12 passes and five holds. The second gave nine passes and eight holds. We cannot tell which time applied to the three additional cases. This is a sensitivity test. The original comparison and measurements below did not include the additional timestamp check.

We repeated the offline follow-up test in both scenarios. All ten original retries and all sixteen retries in the second scenario returned their original IDs. Every changed request conflicted. Neither scenario made a model request or changed live records.

## Evidence still available

The review covered 69 current alert records on active plants that showed an automatic string closure in the preceding 30 days. A record can be reused for a later episode. This is not a count of every closure over the month.

| Evidence check | Records |
| --- | ---: |
| No observation retained at the exact closing time | 51 |
| Exact observation but no identifiable input in the finding | 1 |
| Exact observation and a usable input label | 17 |
| Total | 69 |

Readings can be overwritten within the hour. We did not treat a later reading as evidence of what an earlier decision used. The strongest improvement for future audits is to preserve the input and comparison values when saving a closure.

## Replaying the 17 decisions

We matched inputs inside the private database, removed identifiers, reconstructed one open finding per case and replayed its closing observation in disposable storage. We used the input recorded in the original finding, shifted the clock, and preserved the relevant comparisons and availability flags. We did not replay the whole history of each plant. The original logic closed all 17. The candidate accepted 12 and left five for review.

- In three cases the matching input was flagged as having too little light for a reliable comparison.
- In one, only other inputs reported.
- In one, the measured voltage exceeded the upper comparison limit even though the supplied verdict said it fit.

Those five cases lack adequate evidence under the proposed rule. They do not establish five broken systems. The 52 cases we could not test may differ systematically from these 17. No one should extrapolate a fleet failure rate from this sample.

For a separate retry drill we created one local review draft per held decision using only the reason category. We discarded each response after commit, reopened the temporary store, and retried the original requests. The five retries returned the original five drafts. A simulated request to close an alert was rejected as an unknown action. The local store has no access to the monitoring system.

We also ran the [comparison in Blood](comparison/main.blood) on the same 17 cases. It agreed with the limited JavaScript check and a decimal reference on 12 passes and five holds, including the three light checks, the missing input and the out-of-band voltage. The host supplied the input match and operating flags. Blood did not select database rows, determine freshness or change an alert. The [separate fictional exercise](README.md) lets others challenge the identity and timing checks with a tighter illustrative band.

## What if a model reviewed every observation?

We timed a [small JavaScript rule](power/worker.mjs) and a local 26B model on the same 17 de-identified inputs, twice each, on one Apple M3 Max. Each run scheduled one decision every two seconds. The second pass reversed both case order and method order. The reference was a separate decimal implementation of the specified rule. Agreement measures rule following, not whether a plant physically recovered.

| Review method | Mean component power | Energy per two-second slot | Agreed with rule |
| --- | ---: | ---: | ---: |
| JavaScript comparison | 1.96 W | 3.95 J | 34 of 34 |
| One local model request per case | 15.04 W | 30.23 J | 26 of 34 |

The difference in average measured power was **87%** across both passes, ranging from 79% to 92% by pass. All eight model disagreements were extra holds for review. These are 17 distinct inputs repeated twice. This was a comparison against a hypothetical model call for every decision. The existing monitor already uses code for this step, so this experiment establishes no change in its electricity consumption. The timed rule was JavaScript. The separate Blood exercise was not timed here.

Both paths were warm. The local model received the test rules, a one-letter response format, temperature zero and a fixed seed. The [prompt](power/prompt.txt) specifies the evidence used. For each input the comparison checks match, usable light, operating state and a normal verdict, then the learned module count or the voltage band. The timed portion excludes database matching, freshness checks, tools, human review and notifications.

The [sampler](https://github.com/lestercrafton/latchscribe/blob/7500d248f455e945045667f49acef69c508c0098/promises/energy/meter.c) read CPU, GPU, DRAM and neural-engine energy estimates for the whole machine, including background activity and the remaining wait in each slot. Idle reference power varied between passes and sometimes exceeded the rule blocks. We did not subtract it. Results exclude warmup and gaps between blocks. This was neither a wall meter reading nor a hosted-model comparison.

[Aggregate measurements](power/results.json) contain no plant readings. Run `python3 -IB power/verify.py` from this directory to recompute watts and joules per slot. The private decision inputs are omitted, so the aggregate check cannot reproduce individual judgments. Independent testers can use the [fictional examples](README.md) to challenge the identity and evidence requirements.

## Repeat on December 25

Background power differed between passes, so we repeated both orders with the same cases, model, prompt, rule, counter channels and two-second schedule. We preserved the first run above. The repeat measured **2.34 W for the rule and 11.86 W for the model**, a 80.25% difference. Individual passes differed by 80.4% and 80.1%. Mean energy per slot was 4.71 J and 23.84 J, respectively. The agreement counts remained 34 of 34 and 26 of 34. These are repeated decisions on the same 17 observations.

The direction held up across runs. The size varied with machine activity. Run `python3 -IB power/verify.py repeat.json` to recompute the [repeat counters](power/repeat.json). The experiment does not establish savings in the operating portal.

## Trying the follow-up workflow

On December 25 we joined the proposed monitor and the proposed office workflow in an offline test. The same 17 closing observations produced the same 12 passes and five holds. We simulated a person choosing to record one internal note and confirm one draft service call for each hold. The reports contained reason categories only. A hold alone does not authorize a call.

The test used the proposed application handlers, the [JavaScript draft policy](../adapters/README.md) and disposable SQLite databases. We discarded the first ten responses, read the saved state independently and retried. All ten retries returned the original IDs. Changing the text under the same keys produced ten conflicts. The five cases retained five notes, five draft calls and ten standard review steps. No questions went to the assistant inbox and there were no model requests. A separate test in the local Worker environment interrupted a write at the second checklist step and verified that no partial call, receipt or alert acknowledgement survived.

These are controlled tests of the proposed workflow with simulated confirmations. No live alerts were changed or service calls dispatched. The private records and application code remain internal. The public adapter checks a proposed decision. The host still needs to enforce uniqueness, compare the saved payload and commit every related write in one transaction.
