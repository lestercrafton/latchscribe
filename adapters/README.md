# Decide whether to create a draft

A writer saves the last draft in its budget and loses the reply. A retry with the same key and content should return the saved ID. If the text changes under that key, the host should refuse the request.

[The JavaScript module](draft_gate.js) implements the `draft.create` rules from [the Blood policy](../policy/main.blood) for hosts that run ES modules. It has no imports, storage, network access or model calls.

```js
import { draftGate } from './draft_gate.js';

const request = {
  agent: 'writer', action: 'draft.create', scope: 'drafts', units: 1,
  spent: 1, limit: 1, approved: false, duplicate: true, conflict: false,
};
draftGate(request); // { decision: 'deduplicate', reason: 'already_applied' }
draftGate({ ...request, conflict: true }); // { decision: 'deny', reason: 'idempotency_conflict' }
```

The trusted host constructs all nine fields. Use ordinary data properties, booleans for flags and nonnegative safe integers for counters. Approval has no effect on creation. Reads, deletion and sending are outside this adapter.

Authenticate the writer and look up the receipt by writer and operation key. Compare the entire stored request to determine whether the retry matches. On `deduplicate`, return the original receipt. On `deny`, do nothing. On `allow`, atomically enforce the budget and commit the draft, receipt, charge and decision. If another caller wins, reread the committed state and decide again. The function alone cannot prevent concurrent writes or verify the caller's assertions.

## Test offline

Use Node.js 22+ for the first command. The comparison also requires the existing Blood 0.0.21 toolchain and a native compiler. Run from the repository root.

```sh
node adapters/test-draft.mjs
export BLOOD_TOOLCHAIN_AUTO=0 BLOOD_OFFLINE=1
make build && node adapters/test-draft.mjs --blood
```

The comparison checks decisions and reasons for 864 synthetic creation attempts. It covers roles, scope, cost, budget boundaries, approval, duplicate and conflict flags. Separate JavaScript tests reject malformed objects and unsupported actions. This checks a bounded set of inputs. JavaScript cannot reproduce Blood's compile-time permit checks.
