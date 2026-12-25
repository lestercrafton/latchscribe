/*
MIT License

Copyright (c) 2026 LatchScribe contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

*/

// LatchScribe's draft.create subset of policy/main.blood.
// The trusted host supplies all fields, including both receipt flags.
// This function has no storage and never performs the proposed operation.
const fields = ['agent', 'action', 'scope', 'units', 'spent', 'limit', 'approved', 'duplicate', 'conflict'];
const count = value => Number.isSafeInteger(value) && value >= 0;
const deny = reason => ({ decision: 'deny', reason });

export function draftGate(request) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) return deny('invalid_request');
  const data = Object.getOwnPropertyDescriptors(request);
  if (Reflect.ownKeys(data).length !== fields.length ||
      !fields.every(key => Object.hasOwn(data, key) && Object.hasOwn(data[key], 'value'))) {
    return deny('invalid_request');
  }
  const [agent, action, scope, units, spent, limit, approved, duplicate, conflict] =
    fields.map(key => data[key].value);
  if (typeof agent !== 'string' || typeof action !== 'string' || typeof scope !== 'string' ||
      !count(units) || !count(spent) || !count(limit) ||
      typeof approved !== 'boolean' || typeof duplicate !== 'boolean' || typeof conflict !== 'boolean') {
    return deny('invalid_request');
  }
  if (action !== 'draft.create') return deny('unknown_action');
  if (agent !== 'writer') return deny('agent_forbidden');
  if (scope !== 'drafts') return deny('scope_mismatch');
  if (units !== 1) return deny('units_mismatch');
  if (conflict) return deny('idempotency_conflict');
  if (duplicate) return { decision: 'deduplicate', reason: 'already_applied' };
  if (spent >= limit) return deny('budget_exceeded');
  return { decision: 'allow', reason: 'permitted' };
}
