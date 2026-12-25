import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { decide } from './plain.mjs';

for (const [file, expected] of [
  ['cases', { 101: 'C', 102: 'H', 103: 'H', 104: 'C', 105: 'C', 106: 'H' }],
  ['order', { 7301: 'C', 7302: 'H' }],
]) {
  const url = new URL(`../../public/escrow/${file}.json`, import.meta.url);
  const cases = JSON.parse(readFileSync(url, 'utf8'));
  assert.deepEqual(cases.map(item => item.contract.id), Object.keys(expected).map(Number));
  for (const item of cases) {
    const { id } = item.contract;
    test(`${file} #${id}`, () => assert.equal(decide(item), expected[id]));
  }
}
