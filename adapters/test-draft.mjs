import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { draftGate } from './draft_gate.js';

const fresh = Object.freeze({
  agent: 'writer', action: 'draft.create', scope: 'drafts', units: 1, spent: 0, limit: 1,
  approved: false, duplicate: false, conflict: false,
});
const denied = reason => ({ decision: 'deny', reason });
const exhausted = { ...fresh, spent: 1 };
const retry = { ...exhausted, duplicate: true };
assert.deepEqual(draftGate(fresh), { decision: 'allow', reason: 'permitted' });
assert.deepEqual(draftGate(exhausted), denied('budget_exceeded'));
assert.deepEqual(draftGate(retry), { decision: 'deduplicate', reason: 'already_applied' });
assert.deepEqual(draftGate({ ...retry, conflict: true }), denied('idempotency_conflict'));
assert.deepEqual(draftGate({ ...retry, agent: 'reviewer' }), denied('agent_forbidden'));
assert.deepEqual(draftGate({ ...retry, scope: 'audit' }), denied('scope_mismatch'));
assert.deepEqual(draftGate({ ...retry, units: 0 }), denied('units_mismatch'));

// The adapter deliberately rejects even operations that the full policy can authorize.
for (const action of ['draft.read', 'draft.delete', 'audit.read', 'mail.send', '']) {
  assert.deepEqual(draftGate({ ...retry, approved: true, action }), denied('unknown_action'));
}
const max = Number.MAX_SAFE_INTEGER;
const invalid = [
  null, undefined, 0, 'request', [], Object.create(fresh),
  { ...fresh, extra: true }, { ...fresh, [Symbol()]: true },
  { ...fresh, get conflict() { throw Error('Do not execute getters'); } },
];
for (const key of Object.keys(fresh)) {
  const incomplete = { ...fresh };
  delete incomplete[key];
  invalid.push(incomplete, { ...fresh, [key]: null });
}
for (const key of ['units', 'spent', 'limit']) {
  for (const value of [-1, 0.5, max + 1, NaN, Infinity, '1', 1n]) {
    invalid.push({ ...retry, [key]: value });
  }
}
for (const key of ['duplicate', 'conflict', 'approved']) invalid.push({ ...fresh, [key]: 'false' });
for (const request of invalid) assert.deepEqual(draftGate(request), denied('invalid_request'));
console.log('Passed draft decisions, 5 excluded actions and %d malformed requests.', invalid.length);

if (process.argv.length > 2) {
  assert.deepEqual(process.argv.slice(2), ['--blood']);
  const binary = fileURLToPath(new URL('../policy/policy', import.meta.url));
  const totals = { allow: 0, deduplicate: 0, deny: 0 };
  for (const agent of ['writer', 'researcher', 'reviewer'])
  for (const scope of ['drafts', 'audit'])
  for (const units of [0, 1, 2])
  for (const [spent, limit] of [[0, 1], [0, 0], [1, 1], [2, 1], [max - 1, max], [max, max]])
  for (const approved of [false, true])
  for (const duplicate of [false, true])
  for (const conflict of [false, true]) {
    const request = { agent, action: 'draft.create', scope, units, spent, limit, approved, duplicate, conflict };
    const input = JSON.stringify(request);
    const expected = JSON.parse(execFileSync(binary, { input, encoding: 'utf8', timeout: 5000, env: {} }));
    const actual = draftGate(request);
    assert.deepEqual(actual, expected, input);
    totals[actual.decision]++;
  }
  assert.deepEqual(totals, { allow: 4, deduplicate: 12, deny: 848 });
  console.log('Matched 864 compiled Blood decisions and reasons.', totals);
}
