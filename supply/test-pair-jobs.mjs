import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {jobs, run} from '../public/pair/jobs.mjs'
import {assess, normalize} from '../public/escrow/check.mjs'

const wasm = new WebAssembly.Module(readFileSync(new URL('../public/promises/escrow.wasm',import.meta.url)))
const batch = jobs()
assert.deepEqual(batch, jobs())
assert.equal(batch.length, 100)
assert.equal(new Set(batch.map(j => j.id)).size, 100)
assert.equal(new Set(batch.map(j => j.item.contract.committed_shares)).size, 100)
assert.equal(batch.filter(j => j.expected === 'close').length, 50)
assert.equal(batch.filter(j => j.expected === 'hold').length, 50)
const counts = {}
for (const {id,item,expected} of batch) {
  assert.equal(id, String(item.contract.id))
  assert.ok(normalize(item), 'Every case must reach Blood, including the negative cases')
  const {verdict, reason} = assess(item, wasm)
  assert.equal(verdict, expected, id)
  counts[reason] = (counts[reason] ?? 0) + 1
}
assert.deepEqual(counts, {reconciled:50, wrong_recipient:20, residual:10, invalid:20})
// A supplied key must never influence a decision.
assert.equal(run({...batch[0],expected:'hold'},wasm),'close')
const wrong = structuredClone(batch[0])
wrong.item.ledger.at(-1).account = 'agent:mock-third-party'
assert.equal(run(wrong,wasm),'hold')

const start = performance.now()
const actual = batch.map(job => run(job,wasm))
const elapsed = performance.now() - start
assert.deepEqual(actual,batch.map(j => j.expected))
assert.deepEqual(batch,jobs())
console.log('100 synthetic contracts matched. Single warm batch in ms',elapsed.toFixed(1),counts)
