// Six decisions committed from the exercise. Run without any web requests.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {assess} from '../public/escrow/check.mjs'
const file = s => readFileSync(new URL('../public/'+s,import.meta.url))
const wasm = new WebAssembly.Module(file('promises/escrow.wasm'))
assert.deepEqual(WebAssembly.Module.imports(wasm).map(i=>i.module+'.'+i.name).sort(),
  ['fd_read','fd_write','proc_exit'].map(i=>'wasi_snapshot_preview1.'+i))
const cases = JSON.parse(file('escrow/cases.json'))
const assisted = JSON.parse(file('escrow/assisted.json'))
const expected = [
  [101, 'close', 'reconciled',             0, 10000000,        0],
  [102, 'hold',  'wrong_recipient',  5000000,        0,        0],
  [103, 'hold',  'residual',         2516987,        0,       13],
  [104, 'close', 'reconciled',       5000000,        0,        0],
  [105, 'close', 'reconciled',        999977,       23,        0],
  [106, 'hold',  'residual',               0,        0, 10000000]
]
assert.equal(cases.length, expected.length)
assert.deepEqual(assisted.map(({escrow_summary,...raw})=>raw), cases)
for (const [i,c] of cases.entries()) {
  const key = expected[i]
  const {verdict,reason,released,returned,remaining} = assess(c,wasm)
  assert.deepEqual([c.contract.id,verdict,reason,released,returned,remaining], key)
  assert.deepEqual(assess(assisted[i],wasm), assess(c,wasm))
  console.log(c.contract.id, verdict, reason, {released,returned,remaining})
}
const different = edit => { const c = structuredClone(cases[0]); edit(c); return assess(c,wasm) }
for (const edit of [
  c=>c.ledger.pop(), c=>c.ledger[3].id=1, c=>c.ledger[1].delta=9,
  c=>c.ledger[0].contract_id=999, c=>c.ledger[0].account='agent:other',
  c=>c.ledger[0].delta=-10.0000001, c=>c.ledger[0].entry=10,
  c=>c.ledger[0].delta='-10', c=>c.ledger[1].account='escrow:contract:102',
  c=>c.ledger[2].kind=c.ledger[3].kind='unrecognized',
  c=>c.contract.committed_shares=11, c=>c.contract.status='open',
  c=>c.open_disagreement=true, c=>c.transfers=[{status:'completed'}],
  c=>c.contract.released_shares=1, c=>c.ledger[1].account=null
]) assert.deepEqual(different(edit),{verdict:'hold',reason:'invalid',released:0,returned:0,remaining:0})
assert.equal(different(c=>c.ledger[3].account='agent:another').reason,'wrong_recipient')
const forged = { ...cases[1], escrow_summary:assisted[3].escrow_summary }
assert.equal(assess(forged,wasm).reason,'wrong_recipient')
console.log('PASS six cases, malformed evidence, wrong refund recipient and misleading summary')
// The deliberately simple balance rule misses a wrong payee, even on these six cases.
const balanceOnly = cases.map(c=>c.ledger.filter(l=>l.account==='escrow:contract:'+c.contract.id)
  .reduce((sum,l)=>sum+Math.round(l.delta*1e6),0)===0?'close':'hold')
assert.deepEqual(cases.filter((_,i)=>balanceOnly[i]!==expected[i][1]).map(c=>c.contract.id),[102])

const funding = JSON.parse(file('escrow/order.json'))
assert.deepEqual(funding.map(c=>[c.contract.id,assess(c,wasm).verdict]),[[7301,'close'],[7302,'hold']])
assert.ok(funding.every(c=>c.ledger.filter(l=>l.account==='escrow:contract:'+c.contract.id)
  .reduce((sum,l)=>sum+Math.round(l.delta*1e6),0)===0))
console.log('PASS two zero balances with different funding order')
