# Blind buyer test for synthetic invoice review

Expected results fixed before inspecting the comparison implementation. All names, quotes, readings and outcomes are invented.

A buyer needs two GPUs for one hour on January 14, 2027, from 14:00 to 15:00 UTC. At noon UTC the previous day the buyer considers fixed USD quotes for a repeat of the same 100 synthetic invoice reviews. Each offer includes results from a fictional prior run at that scale. Count each invoice ID once if the first final decision matched the buyer's frozen release or hold label by the deadline. A wrong release is a false approval. No real payment occurs.

Require the exact workload and job count, at least 96 correct on-time decisions, zero false approvals, and measured whole-host AC inlet energy. Require a quote valid when checked and both GPUs for the entire requested hour. Availability exactly matching the interval qualifies. Apply every requirement before ranking.

| Fictional offer | Expected result | Deciding evidence |
|---|---|---|
| Copper Kite | Exclude | Lowest total quote at $2.10, but only 95 of 96 required outcomes |
| Mint Kite | Eligible, least energy per accepted outcome | 96 accepted, $4.90 and 1.200 kWh |
| Rose Kite | Exclude | 99 accepted with one false approval |
| Pearl Kite | Exclude | 800 Wh is an estimate |
| Indigo Kite | Eligible, lowest price per accepted outcome | 100 accepted, $5.00 and 1.800 kWh |
| Amber Kite | Exclude | Availability ends one minute early |
| Silver Kite | Exclude | Quote expired one second before the check |

Divide the entire batch quote and all inlet energy, including failed attempts, retries and idle time, by the accepted count. Keep full precision for ranking.

| Eligible offer | USD per accepted outcome | kWh per accepted outcome |
|---|---:|---:|
| Indigo Kite | 5.00 / 100 = 0.050000 | 1.800 / 100 = 0.018000 |
| Mint Kite | 4.90 / 96 ≈ 0.051042 | 1.200 / 96 = 0.012500 |

Mint costs $0.10 less for the batch, but its unit price is about 2.08% higher than Indigo's. It uses about 30.56% less energy per accepted decision. Rounding both prices to whole cents hides the difference. Both offers remain viable without a buyer preference between price and energy.

This tests filtering and arithmetic on declared inputs. The file cannot establish invoice-level correctness, actual meter readings, simultaneous capacity, or future performance. It supplies no evidence of a real quote, reservation, operator trial, savings or settlement. The inlet boundary excludes facility cooling and upstream losses.

## Reproduce the decision

Use a trusted checkout and Node 22 or newer. All commands run locally. The [browser exercise](https://latchscribe.com/compare/) uses the same compiled Blood rule. Read the sample via MCP with `resources/read` at `latchscribe://evidence/compare-v1`.

```sh
node supply/compare.mjs < public/compare/offers.json
node supply/test-choice.mjs
node supply/recount-offers.mjs < supply/recount-example.json
node supply/test-recount.mjs
```

The first command ranks declared inputs at the supplied UTC instant. Quote expiry is exclusive. The checks require safe integer amounts, exact UTC seconds and one unique name per offer. A tie returns every leader, an empty list means nobody qualified. Monetary rates use the quote for a repeat batch and past accepted counts. A repeat could have different results. No clock, inventory or billing service is queried.

The buyer test and the Blood rule were written by separate internal agents. The rule author did not see the fixture or answer key before handing it off. All seven decisions agreed with the key. These are internal tests, with no outside operator participating.

### How much better does the cheaper offer need to be?

Holding the other bid fixed at $5 for 100 successes, a $4.90 bid ties at 98 and wins at 99. With the default requirement of 96, the $2.10 quote fails. At a threshold of 95 it becomes eligible and leads on both rates. Set the minimum before opening the bids.

### Check the underlying records

The second example has two fictional suppliers and two invoices. A buyer supplies the expected decisions and deadlines once. Each supplier adds its attempts and opening and closing milliwatt-hour readings at the whole host AC inlet. Freeze the buyer manifest before the trial and keep the answer key private from suppliers. Use the same interval, workload, job IDs and machine requirements. Include retries and failures.

Fictional South claims two correct decisions for six cents and 5 Wh. Its late retry says to release an invoice that should stay on hold. The recount finds one accepted decision and a false approval. Fictional North reports a lost reply and a correct retry. Both invoices count once for ten cents and 8 Wh. Only North qualifies. No payment occurred.

This evidence mode takes a stricter approach than the first exercise. Conflicting answers disqualify that job. A false release counts even after the deadline. An aggregate claim that disagrees with the recount excludes that offer. A malformed packet stops the run. Time is in milliseconds relative to the beginning of each batch. This version requires the cumulative energy difference to be an exact whole number of Wh. Do not round a meter delta to make it fit.

The program cannot tell if someone omitted an attempt, fabricated the meter source or chose easy jobs. For a supplier pilot retain buyer-side request and response logs, the operator’s original meter export and an independent reviewer’s decision. Never send customer invoices or credentials to the public demo.

### Rebuild the policy

```sh
(cd supply/choice && blood test && blood build --release --target wasm32-wasip1 -o ../../public/supply/choice.wasm)
```

Blood 0.0.21 checks one offer against the terms. JavaScript parses the snapshot, recounts the logs and uses integer cross products to compare ratios. Each Blood instance gets standard input, output and exit only.
