import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import {fileURLToPath} from 'node:url'
import {recount} from './recount-offers.mjs'

const example = readFileSync(new URL('./recount-example.json', import.meta.url),'utf8')
const cli = input => spawnSync(process.execPath,[fileURLToPath(new URL('./recount-offers.mjs',import.meta.url))],
  {input,encoding:'utf8'})
function sample() {
  const snapshot = JSON.parse(example)
  const [offer] = snapshot.offers
  return {snapshot,offer,batch:offer.batch}
}

test('CLI recomputes both batches and excludes a hidden late conflicting release',()=>{
  const run = cli(example)
  assert.equal(run.status,0,run.stderr)
  const r = JSON.parse(run.stdout)
  assert.deepEqual(r,recount(sample().snapshot))
  assert.equal(r.mode,'replay_only')
  assert.equal(r.source,'recounted_inputs')
  assert.equal(r.evidence[0].lost,1)
  assert.equal(r.evidence[0].repeated_attempts,1)
  assert.equal(r.evidence[1].conflicting,1)
  assert.equal(r.offers[1].reason,'false_approval')
  assert.deepEqual(r.evidence[1].mismatches,['accepted','false_approvals'])
  assert.deepEqual(r.evidence[1].recounted,{jobs:2,accepted:1,false_approvals:1,energy_wh:5})
  for (const leaders of Object.values(r.leaders)) assert.deepEqual(leaders,['Fictional North'])
})

test('duplicate successes earn one accepted job and cannot win through an inflated claim',()=>{
  const {snapshot,offer,batch} = sample()
  batch.attempts = [batch.attempts[0],{...batch.attempts[0],id:'again'}]
  const r = recount(snapshot)
  assert.equal(r.offers[0].accepted,1)
  assert.equal(r.evidence[0].missing,1)
  assert.equal(r.evidence[0].policy_reason,'meets_terms')
  assert.equal(r.offers[0].reason,'claim_mismatch')
  assert.equal(r.offers[0].accepted_per_usd,null)
  assert.deepEqual(r.leaders,{batch:[],dollar:[],energy:[]})
  offer.accepted = 1
  assert.equal(recount(snapshot).offers[0].verdict,'eligible')
})

test('each hold with any false release counts once even when all its replies were late',()=>{
  const {snapshot,offer,batch} = sample()
  batch.attempts[0].output = 'release'
  batch.attempts[0].end_ms = 10001
  batch.attempts.push({...batch.attempts[0],id:'again'})
  offer.accepted = 1
  offer.false_approvals = 1
  const r = recount(snapshot)
  assert.equal(r.evidence[0].late,1)
  assert.equal(r.offers[0].false_approvals,1)
  assert.equal(r.offers[0].reason,'false_approval')
  assert.deepEqual(r.evidence[0].mismatches,[])
})

test('a lower claimed energy or different count cannot rank ahead of an honest offer',()=>{
  for (const field of ['energy_wh','jobs','accepted','false_approvals']) {
    const {snapshot,offer} = sample()
    const alternate = {...offer, name:'Fictional West', all_in_cents:100, [field]:1}
    snapshot.offers = [alternate,offer]
    const r = recount(snapshot)
    assert.equal(r.offers[0].reason,'claim_mismatch')
    assert.deepEqual(r.evidence[0].mismatches,[field])
    for (const leaders of Object.values(r.leaders)) assert.deepEqual(leaders,[offer.name])
  }
})

test('supplier answer keys and edited attempts cannot replace the buyer manifest',()=>{
  for (const change of [
    ({batch})=>{batch.manifest=[{id:'A',expected:'release',deadline_ms:1000}]},
    ({offer})=>{offer.manifest=[]},
    ({batch})=>{batch.attempts[0].expected='release'},
    ({batch})=>{batch.attempts[0].job='unknown'},
    ({batch})=>{batch.attempts[0].output='approve'},
    ({batch})=>{batch.attempts[1].output='hold'},
    ({batch})=>{batch.attempts[1].id='a1'},
    ({snapshot})=>{snapshot.manifest[1].id='A'},
    ({snapshot})=>{snapshot.manifest[0].expected='allow'},
    ({snapshot})=>{snapshot.manifest[0].deadline_ms=60001}
  ]) {
    const input = sample()
    change(input)
    assert.throws(()=>recount(input.snapshot))
  }
})

test('guard exact window, energy, workload, positive terms and attempt limits',()=>{
  for (const change of [
    ({batch})=>{batch.workload='other'},
    ({offer})=>{offer.workload='other'},
    ({batch})=>{batch.unit='answer'},
    ({batch})=>{batch.meter.duration_ms--},
    ({batch})=>{batch.meter.end_mWh--},
    ({batch})=>{batch.meter.start_mWh=batch.meter.end_mWh},
    ({batch})=>{batch.meter.boundary='cpu'},
    ({offer})=>{offer.meter='estimated'},
    ({batch})=>{batch.attempts[0].end_ms=60001},
    ({offer})=>{offer.all_in_cents=0},
    ({snapshot})=>{snapshot.target=0},
    ({snapshot})=>{snapshot.jobs=10001},
    ({snapshot})=>{snapshot.offers=[]},
    ({batch})=>{batch.attempts=Array(100001)}
  ]) {
    const input = sample()
    change(input)
    assert.throws(()=>recount(input.snapshot))
  }
})

test('CLI stops without partial rankings for invalid JSON and duplicate fields',()=>{
  for (const input of ['{',example.replace('"target": 1','"target": 2, "target": 1'),
    example.replace('"output":"hold"','"output":"release","outp\\u0075t":"hold"')]) {
    const run = cli(input)
    assert.equal(run.status,1)
    assert.equal(run.stdout,'')
    assert.match(run.stderr,/Recount stopped/)
  }
})
