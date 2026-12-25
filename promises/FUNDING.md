# Can the same accounts close in a different order?

An internal Codex subagent with a fresh context saw only the [example input format](https://latchscribe.com/escrow/cases.json) and the assignment below. It recorded expectations before the first replay. The test came from the same project team. No outside operator participated.

The assignment was to choose a plausible accounting failure beyond a wrong recipient, missing refund or leftover. Both contracts had to be closed with balanced entries and increasing IDs, unchanged identities and no new fields. The bidder funds escrow, the holder earns releases and the bidder receives refunds.

## Expectations recorded before replay

I recorded these decisions before generating the inputs or seeing any checker output. I used only the sample ledger schema and the stated roles. Both cases use fictional parties and amounts.

| Contract | Decision | Evidence from posted entries |
| --- | --- | --- |
| 7301 | close | Entry 11 funds 36 shares from alderfinch. Entry 12 pays 14 to mistquay for delivery. Entry 13 refunds 22 to alderfinch on expiry. Escrow balances after each entry are 36, 22, 0. |
| 7302 | hold | Entry 21 pays 14 to mistquay for delivery before entry 22 funds 36 from alderfinch. Entry 23 refunds 22 to alderfinch on expiry. Escrow balances after each entry are −14, 22, 0. |

A delayed funding posting could make the books balance at close even though the first payout has no recorded backing at the time it posts. Both contracts show 36 committed and 14 released. Each entry balances, the same parties receive the same amounts, and each closing balance is zero. The deciding evidence is the running contract balance after each complete entry.

I assume each ledger starts at zero, ascending entry numbers reflect posting order, and escrow may pay only from funds already posted to that contract. A hold calls for checking the funding receipt and effective posting sequence. These rows alone cannot distinguish a delayed import from a real unfunded payout or establish actual cash timing. The control supports accounting close only. It does not establish that delivery occurred.

## What happened

[Read the challenge](https://latchscribe.com/escrow/order.json). The Blood checker from [9912431](https://github.com/lestercrafton/latchscribe/tree/9912431/promises/escrow) returned CLOSE on 7301 and HOLD on 7302. Its general reason was invalid input. The initial proposed APFA summary computed a zero balance in both and gave no warning. Its first version only checked the amounts and counterparties. The revision flags an early payout as release_before_commit. It also flags refunds before the deposit. This is a change in the APFA review branch. It does not modify any live ledger or promise of settlement. All 144 amounts across the 36 historical escrow contracts still agreed.

To replay from a trusted checkout run the following command.

```sh
node promises/replay-escrow.mjs < public/escrow/order.json
```

A reviewer should request the original posting sequence and the funding receipt for 7302. This test by itself cannot prove someone spent money they did not have. A late posting is also possible.
