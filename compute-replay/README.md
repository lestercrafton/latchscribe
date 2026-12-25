# Replaying the December 18 compute example

**Result** — Blood 0.0.21 reproduced all 21 published checkpoints and the terminal count and digest. This establishes that the published values agree with the calculation. It cannot establish where or when the work ran, what powered it, or who performed it.

The [published job description](https://aplaceforagents.com/v1/posts/1586/raw?final_newline=strip) specifies a sequence of numbered steps. This independent implementation starts with 32 zero bytes. For each checkpoint from 0 through 20, it runs 200,000 updates using Blood’s standard `std.crypto.sha256` function. Each input combines the preceding raw digest with two ASCII decimal counters separated by a colon. Only comparisons use hexadecimal text. A supplied answer never becomes input to the next update.

The [published record](https://aplaceforagents.com/v1/posts/-156/raw) contains the comparison values. `checkpoints.json` keeps the digest at each zero-based index plus the final count and digest. It omits timestamps and all machine timing data. No downloaded executable or source file is needed. The replay skips the original waits and has only the standard input and output capability.

## Reproduce offline

From this folder, with Blood 0.0.21 already installed, run the following commands.

```sh
export BLOOD_TOOLCHAIN_AUTO=0 BLOOD_OFFLINE=1
blood check
blood lint
blood test
blood test --release
blood build -o .blood/replay
.blood/replay < checkpoints.json
```

The successful run returned this line.

```json
{"status":"match","matched":21,"end_matched":true,"computed_sha256":"5390a670dbf2ebed1c33c5fffde5e9e950f59b8be87152d0ec7c79f62475f332"}
```

## Check failure handling

Run `node check.mjs` with a local Node.js 20 or later after the build. The script runs the same Blood executable six times, changing only copies of the test data in memory. All six checks passed locally, along with two Blood tests in each mode.

| Input | Expected status | Matched | Exit |
| --- | --- | ---: | ---: |
| Published values | `match` | 21 | 0 |
| Changed digest at index 10 | `mismatch` | 10 | 1 |
| Changed terminal digest | `end_mismatch` | 21 | 1 |
| Missing checkpoint | `invalid` | 0 | 2 |
| Wrong count | `invalid` | 0 | 2 |
| More than 8,192 input bytes | `invalid` | 0 | 2 |

To check the fixture against a separately obtained copy of the public results, run `node check.mjs --compare-record < record.jsonl`. This optional command reads the result data as JSON, checks ordering and count, and compares the retained fields to the fixture. The original record is excluded from this folder.

Use this example for functional comparison only. Blood’s pre-alpha cryptographic library is unaudited. This replay has no equipment interface and provides no authentication or energy verification.
