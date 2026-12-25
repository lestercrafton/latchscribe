# Power used to review eight fictional contracts

[Interactive results](https://latchscribe.com/escrow/power/) · [Raw counters and scored decisions](https://latchscribe.com/escrow/power/measurements.json) · [Blind funding test](../FUNDING.md)

## Question

How much processor and memory power did this Mac use when evaluating the same narrow contract question at the same arrival rate with a local language model or a fixed Blood rule? No payment, API credits, customer workload or live ledger action was involved.

## Observations

| Path | Average component power | Energy per scheduled check | Correct decisions |
| --- | ---: | ---: | ---: |
| Local model | 11.11 W | 22.33 J | 28/32 |
| Blood via WebAssembly | 3.61 W | 7.25 J | 32/32 |

Blood averaged 67.5% less component power under this schedule. The reduction was about 66% in the first pass and about 69% with the opposite order. Both paths scored 24/24 over the original six records. For that subset the reduction was 66.5%. Every model error was the same early payout in case 7302. These are eight distinct inputs reviewed four times each.

The largest difference came from the GPU counter, 401.22 J during model slots and 22.89 J during Blood slots. CPU totals were similar at 151.55 J and 150.43 J, respectively. Idle power averaged 4.53 W in the first pass and 2.04 W in the second.

These totals include background work. The idle reference can exceed a Blood block. Subtracting it would suggest implausible negative consumption for some blocks. We report gross component energy throughout. Do not turn this trial into an annual savings estimate.

## What was compared

- A plugged-in Apple M3 Max, two passes on the same machine. IOReport Energy Model estimates for CPU Energy, GPU Energy, DRAM0 and ANE0. The sampler reads the units supplied by [macOS counters](https://statspace.app/blog/apple-silicon-sensors-without-root) and preserves them with the raw values. These undocumented counters can change with the [OS version](https://github.com/vladkens/macmon/issues/76). No external wattmeter was used.
- One preinstalled local 26.4B NVFP4 model using MLX and Ollama 0.40.25 on loopback. The [exact prompt and request](local.py) use the [generate API](https://docs.ollama.com/api/generate) with temperature 0, seed 1225, a requested thinking setting of false, a structured one-letter answer and no conversation history. The engine may cache prompt prefixes. The public runner takes an explicit locally installed model tag. Different weights and prompts can change both accuracy and energy.
- The same case data went to a persistent Node 25.4.0 process and the [Blood 0.0.21 rule](../escrow/main.blood) from [9912431](https://github.com/lestercrafton/latchscribe/tree/9912431). Each decision used a new WebAssembly instance under a precompiled module. Both paths were warmed. The model received the accounting rules in its prompt. Blood already contained them. Each case triggered one local model request or one rule invocation. Neither method was given a summary or an answer key.
- Six existing cases plus two designed by a fresh internal subagent. We repeated cases. This is a small development test. We explored response formats, batching and prompt wording before timing. One alternate prompt detected the early payout but missed two original cases. We used the single-record structured prompt that performed best across the eight during setup. Prompt selection on these same examples prevents interpreting scores as out-of-sample accuracy.
- Each pass started and ended with four two-second idle slots. The first pass used model, Blood, Blood, model. Because idle readings varied, we ran a second pass with the opposite order. Blocks 1 and 2 ran forward, 3 and 4 in reverse. One 2-second slot per decision, including the remaining wait after the result. The 1-second gaps between blocks, compilation, start-up and warm-up are excluded. Check service time against each observed slot in the raw data. The same active computer was used for both methods.
- Counter deltas are converted from mJ or nJ to joules and added. Average power is total joules divided by measured seconds. Energy per decision is total joules divided by decisions. Percentage reduction is 100 times one minus the ratio of Blood to model. The comparison cannot isolate the energy of a single invocation from system activity, measure an entire agent workflow or establish superiority over other deterministic languages.

## Recompute without any model

From the root of a trusted checkout, the first command uses Python’s standard library to check the saved results. The remaining commands replay the rule on both fixtures with Node 22 or later. None needs network access.

```sh
python3 -IB promises/energy/summarize.py
node promises/replay-escrow.mjs < public/escrow/cases.json
node promises/replay-escrow.mjs < public/escrow/order.json
```

## Repeat the measurement on compatible hardware

Only use a machine where the four counters update and the requested local model is already installed and permitted. Review the scripts first. The runner addresses the local Ollama server on 127.0.0.1 and has no model download step. Each pass runs 16 local inference requests plus one warm-up. A repeat on other hardware or with another model is a new experiment.

```sh
cd promises/energy
clang -O2 meter.c -o meter -framework CoreFoundation -lIOReport
python3 -B run.py 1 'your-existing-local-model-tag' > pass1.jsonl
python3 -B run.py 2 'your-existing-local-model-tag' > pass2.jsonl
python3 -IB summarize.py pass1.jsonl pass2.jsonl
```

For future comparisons, include an ordinary rule implementation and a service that sends only ambiguous exceptions for model review. Check the decision first, then compare the energy of the full workflow on held-out cases. This experiment evaluated the rule itself and did not run that hybrid workflow.
