import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {compare} from '../public/compare/check.mjs'

const bytes = path => readFileSync(new URL(path,import.meta.url))
const wasm = new WebAssembly.Module(bytes('../public/supply/choice.wasm'))
const data = JSON.parse(bytes('../public/compare/offers.json'))
const replay = patch => compare({...data,...patch},wasm)
const {offers,leaders} = replay()
assert.deepEqual(offers.map(o=>o.reason),['shortfall','meets_terms','false_approval','meter','meets_terms','availability','expired'])
const [copper, mint, , , indigo] = data.offers
assert.deepEqual(leaders,{batch:[mint.name],dollar:[indigo.name],energy:[mint.name]})
assert.equal(offers[1].accepted_per_kwh,80)
assert.equal(offers[4].accepted_per_usd,20)
assert.equal(offers[3].accepted_per_kwh,null)
assert.deepEqual(replay({target:95}).leaders.dollar,[copper.name])
assert.deepEqual(replay({target:97}).leaders.energy,[indigo.name])
const none={batch:[],dollar:[],energy:[]}
assert.deepEqual(replay({requested_gpus:3}).leaders,none)
assert.deepEqual(replay({offers:data.offers.map(o=>({...o,meter:'estimate'}))}).leaders,none)
assert.deepEqual(replay({as_of:mint.valid_until}).leaders,none)
assert.deepEqual(replay({offers:[mint,{...mint,name:'Same price'}]}).leaders.dollar,[mint.name,'Same price'])
assert.deepEqual(replay({offers:[{...mint,accepted:98},indigo]}).leaders.dollar,[mint.name,indigo.name])
assert.deepEqual(replay({offers:[{...mint,accepted:99},indigo]}).leaders.dollar,[mint.name])
assert.throws(()=>replay({offers:[mint,mint]}),/Duplicate/)
assert.throws(()=>replay({offers:Array(101).fill(mint)}),/100 offers/)
assert.throws(()=>replay({target:101}),/terms/)
assert.throws(()=>replay({window_end:'2027-02-30T12:00:00Z'}),/timestamp/)
for (const [reason,changes] of [
  ['meter',{energy_wh:null}],['meter',{energy_wh:0}],['meter',{meter:'component'}],
  ['expired',{valid_until:data.as_of}],['availability',{gpus:1}],
  ['availability',{available_from:'2027-01-14T14:00:01Z'}],
  ['different_work',{workload:'other'}],['different_work',{jobs:99}],
  ['invalid',{accepted:101}],['invalid',{false_approvals:5}],['invalid',{accepted:96.5}],
  ['invalid',{all_in_cents:undefined}],['invalid',{all_in_cents:0}],['invalid',{energy_wh:-1}],
  ['invalid',{all_in_cents:'490'}],['invalid',{accepted:Number.MAX_SAFE_INTEGER+1}],
  ['invalid',{valid_until:'2027-02-30T12:00:00Z'}],['invalid',{available_to:'not a date'}]
]) {
  const one = replay({offers:[{...mint,...changes,verdict:'eligible',accepted_per_usd:999}]})
  assert.deepEqual(one.leaders,none)
  assert.equal(one.offers[0].reason,reason)
  assert.equal(one.offers[0].accepted_per_usd,null)
}
console.log('Buyer replay passed. Seven blind cases, targets, capacity, ties, expiration and missing evidence checked.')
