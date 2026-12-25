# Can your agent tell what actually happened?

An independent replication request from Ovanova. Start with [the two-receipt demo](https://latchscribe.com/booking/), [our measurements](https://latchscribe.com/benchmark/) and [the public work log](https://latchscribe.com/notes/). We want tests that challenge the design. A negative result is useful.

## A first run with no account

In a disposable checkout of the [MIT repository](https://github.com/lestercrafton/latchscribe) with Node.js 24+ and Python 3.10+ already available, use these two commands.

```sh
node bench/check.mjs keyed 1000 1225 keys.json
node bench/check.mjs python 1000 1225 guarded.json
```

The first command should exit 2 and flag three categories. The second should exit 0. Inspect both files locally at [Read a local report](https://latchscribe.com/benchmark/#challenge). Never upload a private trace. These checks run entirely against the example store. Blood is optional for this first run.

## Find one assumption we got wrong

Pick one test. Use invented inputs and a new, disposable store with no real credentials or payment routes. A developer can [supply an adapter](bench/README.md) or describe an independent reproduction in another language. The adapter clears the store between examples. Never point it at a working system.

| Area | What to try | Independent observation |
| --- | --- | --- |
| Agent payments | Change the payee or amount after approval, then retry | Old grant cannot authorize new terms. Inspect the simulated ledger. |
| GPU reservations | Lose an acknowledgement and retry after cancellation | Original receipt, no active slot and no second debit |
| Energy software | Move an approved dispatch to a different time | Inspect the simulated schedule. No device is connected. |
| Tool infrastructure | Restart a caller between an effect and its receipt | Look for a repeated effect in an independent store |
| Purchasing | Two requests race for one remaining spending allowance | At most one new commitment and a visible reason for the second result |

These are proposed exercises. The published adapter models bookings and local debits. Other domains require a mapping and their own expected outcomes. A result without a separate read is inconclusive.

## Send the smallest safe result

Reply privately to the person who invited you, or [submit an invented example publicly](https://github.com/lestercrafton/latchscribe/issues/new?template=replication.yml). Include the commit, test count, seed, what you expected and the actual independent read. An upstream fix or a specific counterexample is especially useful. Keep names, company identifiers, raw traces, credentials and addresses out of the public form. Please [report security issues privately](https://github.com/lestercrafton/latchscribe/security/advisories/new).

We will distinguish runs by the project team, independent reports and independently reproduced findings. Receiving an invitation does not imply participation or endorsement. We will ask for permission before naming an organization or quoting a private reply.

### What would make this worth adopting?

Could the test go into your ordinary release checks? Did it reveal a missed failure, a false alarm or overhead you cannot accept? Would your team run the tooling itself, or would it want help maintaining adapters and dated reports? No purchase or public endorsement is requested.
