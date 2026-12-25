# One order that three parties can check

The long-term test for Ovanova is whether a buyer, a site operator and an outside reviewer can each explain the same order from their own records. They should agree on which resources were committed, what happened and what remains unresolved. A reviewer must also be able to say there is too little evidence.

The [supplier pilot](https://latchscribe.com/supply/) is a simulation. APFA provides public discovery examples. LatchScribe checks supplied terms and quantities. Ovanova can pilot the operator role when there is evidence of control over actual supply. No supplier has been certified.

## Work backward from the final receipt

| Question | Evidence to keep | When to stop |
| --- | --- | --- |
| Did the provider earn the amount claimed? | Versioned settlement rule, line-level usage, releases, returns and an explicit residual | A row is missing, another job's usage appears, or a difference has no disposition |
| Did the job run within the promised limits? | Job identifier, output check, interval in UTC, machine observations, meter boundary, coverage, power allowance and reserve history | Readings are too sparse or a time match is being used to infer direct power |
| Was capacity committed once? | Operator-confirmed hold, exact machine IDs, validity period, request ID, recovery lookup and cancellation state | The outcome is unknown, availability changed or two buyers appear to hold the same machines |
| Who could authorize it? | Named operator, direct control evidence, buyer mandate, spending ceiling, currency, rate, time and expiry, all bound to the same terms | Authority is missing, revoked or tied to earlier terms |
| What did the buyer ask for? | Buyer-confirmed request, required and preferred terms kept separate, agreed alternatives | The only evidence is a copied public lead |

## A first pilot with no production writes

1. **One direct operator** supplies a redacted, dated quote and two inventory snapshots. Confirm which system owns the reservation calendar. Keep the actual customer, precise site address, credentials and confidential pricing out of public examples.
2. **A buyer-side reviewer** writes the expected result before running the check. Include one real change in capacity and one synthetic change in terms. Keep a new offer ID for any revision.
3. **Ovanova** compares its current process with LatchScribe on the same cases, recording false approvals, false refusals, stale observations, review minutes and unresolved outcomes. Check a known good example as well. A tool that refuses every offer has failed.
4. **A reviewer under different control** independently checks the source fields and one deliberately changed example. Record the reviewer's relationship, data access, method, software version, disagreements and corrections. Rerunning the same program is useful for reproducibility. A second calculation gives stronger evidence.
5. **Publish only an agreed redacted result** with an explicit scope. A useful finding is a reproduced material error or a measured reduction in review effort with no additional wrong decisions. One pilot does not establish a market-wide failure rate.

## What comes after a pilot

- **Provider integration.** Require an authorized sandbox, an authoritative inventory lock, bounded approvals and a recovery read after uncertain outcomes. Confirm a failed booking frees the hold. Keep equipment control with the operator. New production access or a live purchase is a separate decision.
- **Portable history.** Record one claim and one result per event. Include failed and inconclusive observations, corrections, reviewer independence and the number of opportunities measured. Exclude synthetic exercises from supplier performance. Give participants a way to challenge an entry. Start with receipts before considering an aggregate score.
- **Review for a lender or insurer.** With consent, provide the contract, verified counterparty details, equipment control, capacity and site constraints, measured service history, exceptions and a reproducible money reconciliation. Let the intended reviewer specify the required evidence. This exercise provides none of the underwriting assurances.
- **Open format.** Keep the format versioned, document units, time boundaries, unknowns and correction history, and publish positive and negative cases. Seek two unrelated implementations that can exchange results before calling it a standard.

The [current replay](README.md) covers the offer comparison, a local race, receipt recovery and fictional first-hour arithmetic. The [APFA examples](../promises/README.md) cover distinct historical records. Treat the two sets of evidence separately.
