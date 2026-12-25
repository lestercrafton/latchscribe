# Can a retry bring back a cancelled booking?

An agent accepts a 30-minute compute slot. The service saves it but the reply goes missing. After a person cancels the reservation, the agent tries the original request again. Both versions of this example return the same booking ID. Only one keeps the slot cancelled.

Run the comparison offline with Python 3.10 or newer.

```sh
python3 -I -B examples/booking_check.py
```

**PASS** shows one booking in history, zero active slots and one creation unit. **DETECTED** means a second run caught the intentional bug. The faulty version puts the slot back in the active set even though it returns the expected receipt. The script exits nonzero if the reference fails or the injected bug gets through.

## Reuse the check

The [contract test](booking_check.py) separates the request path from the observation path. Write an adapter with the five methods on `Booking`, then run `check(adapter)` in a fresh, disposable test environment. The check calls the adapter's write methods. Keep it off production. For an MCP integration, map the server's own test tools to the methods and use a separate read or fixture store for `observe()`. Never reconstruct that observation from the response being tested.

| Point in the run | Expected observation |
| --- | --- |
| Before approval | No slot and zero units |
| After approval and acceptance, reply discarded | One 30-minute booking and one unit |
| Same key and request | Same ID, one active booking and one unit |
| Same key with 60 minutes | Conflict, original duration intact |
| Cancellation requested | Slot stays active until confirmation |
| Cancellation confirmed | One past booking and zero active slots |
| Delayed retry of the acceptance | Original receipt, zero active slots and one lifetime unit |

The sample assumes one tenant, a key retained throughout the test and a separate approval for cancellation. Count lifetime creations before refunds. A service with different semantics should declare its retention window and adapt the expected results. If you cannot independently read the effects, treat the result as inconclusive.

This is a proposed behavior for a toy marketplace. It deliberately discards a successful reply in Python. It makes no network calls and does not test an external marketplace, concurrent requests, process crashes, or settlement. The separate [draft runtime](../README.md#try-it) exercises the compiled Blood policy, SQLite commits and offline replay.
