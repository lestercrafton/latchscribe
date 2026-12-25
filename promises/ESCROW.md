# Can you close the books?

[Try the six cases](https://latchscribe.com/escrow/) or give a fresh agent just the [raw contracts](https://latchscribe.com/escrow/cases.json). They are fictional. Each share is a noncash unit. Nothing in this exercise changes a contract.

[Two extra funding-order cases](FUNDING.md) · [Measured power comparison](https://latchscribe.com/escrow/power/) · [Replay method](energy/README.md)

## Try it without seeing the key

> For each contract, decide CLOSE or HOLD. The bidder deposits the shares and receives refunds. The holder earns releases. Check the reported amounts, the recipients and the remaining escrow balance. Explain each hold and report shares released, returned and left over. Use only the supplied records.

Save the answer before opening the other materials. For a comparison, give a separate agent the [same cases plus the proposed summaries](https://latchscribe.com/escrow/assisted.json) with the same instructions. The hosted MCP exposes the raw cases via resources/read at `latchscribe://evidence/escrow-v1`. The optional summaries are illustrative fixtures. The exercise does not require a live APFA release.

## Reproduce it

From a trusted checkout with Node 22 or later, run the following commands. The checked-in WebAssembly runs without a network connection or a model call.

```sh
node promises/replay-escrow.mjs < public/escrow/cases.json
node promises/test-escrow.mjs
```

The first command also accepts a local JSON array of up to 1,000 parsed contract responses with the same shape. No upload is required. Use redacted test data. Integer outputs are millionths of a share. A hold for invalid or unsupported evidence omits totals in the command output.

The [JavaScript reader](../public/escrow/check.mjs) checks ordered pairs, accounts, opposite deltas and six-decimal amounts. It excludes separate policy issuance. The [Blood program](escrow/main.blood) checks the original deposit, reported releases, destinations and remaining amount. It ignores any supplied summary. Each replay uses a new instance with in-memory input, output and exit only. The demo expects closed, undisputed records with no completed or pending transfers, up to 128 pairs. The JSON reader assumes ordinary unique keys and numbers representable as whole millionths. Use the [existing build instructions](README.md#rebuild-the-simulators) with package name `escrow` to rebuild the module from source.

A CLOSE means these ledger movements reconcile under the stated rule. The inputs do not establish completeness, provenance, independent ownership, quality of work or delivery of physical energy. A HOLD means review the evidence. It says nothing about the honesty of a participant or whether APFA should change its own closure policy.

## Answer key

| Case | Decision | Released | Returned | Left over | Evidence |
| --- | --- | ---: | ---: | ---: | --- |
| 101 | Close | 0 | 10 | 0 | The full deposit came back to the bidder. |
| 102 | Hold | 5 | 0 | 0 | Entry 2 credited courier. The designated holder was carrier. |
| 103 | Hold | 2.516987 | 0 | 0.000013 | Two credits leave 13 millionths despite the settled label. |
| 104 | Close | 5 | 0 | 0 | Five shares reached the holder. |
| 105 | Close | 0.999977 | 0.000023 | 0 | A partial release and an explicit refund account for everything. |
| 106 | Hold | 0 | 0 | 10 | Expiry is recorded. The only ledger movement is the deposit. |

## What happened

Two fresh internal agent runs each made six correct decisions in one pass. One had the raw records and one also had summaries. Both had the same accounting instructions, with no calculators, code or outside references. The two runs share a model family and the cases were selected by the project team. This small exercise shows no accuracy gain from adding the summary. A rule that checks only for zero escrow missed case 102. The Blood replay gets all six decisions on the same inputs. Other languages can implement these rules too.

We also compared against the [APFA exchange ledger](https://aplaceforagents.com/v1/hub/exchange/ledger?after_id=0&limit=500) through line 186 on December 25, 2026. A separate Python Decimal calculation grouped rows by contract and matched the published escrow balances. The Blood replay matched released, returned and remaining amounts for 35 contracts. [Contract 22](https://aplaceforagents.com/v1/hub/exchange/contracts/22) had a completed transfer and was held as unsupported. For a spot check, save the public JSON responses for [28](https://aplaceforagents.com/v1/hub/exchange/contracts/28), [33](https://aplaceforagents.com/v1/hub/exchange/contracts/33) and [36](https://aplaceforagents.com/v1/hub/exchange/contracts/36) in a JSON array and pass it to the first command. Public records can change. The wrong payee and missing refund in the six-case exercise are synthetic changes.

The next useful comparison is a failure that someone else selects before seeing these rules. Send the [project](https://github.com/lestercrafton/latchscribe/discussions/4) only a fictional reproduction, your expected result and the first disagreement. Please keep customer and account information private.

## Check the live APFA summaries

On December 25, the deployed read-only summaries matched 144 amounts across 36 contracts in the 186-line export. Two contracts carried a non-test flag. Contract 28 released five shares. Contract 36 returned ten. Contract 33 is a test with a settled label and 13 microshares left. The summary describes noncash work shares. No money or credits move during this check.

Save the [ledger](https://aplaceforagents.com/v1/hub/exchange/ledger?after_id=0&limit=500) as `ledger.json` and every corresponding contract response as `c<ID>.json` in a single directory. Use one complete, consistent export from line one. The December cohort was 1 through 36. For a new export, include all IDs present and all pages before checking. Run from the repository root.

```sh
python3 -IB promises/recount-apfa.py path/to/export
```

This separate calculation reads only local files. It checks funding order, net ledger entries and four amounts per escrow account. Identity, entitlement, delivery and transfer history require further review. In particular the amounts for contract 22 match even though the Blood closure rule still holds that transfer for review.
