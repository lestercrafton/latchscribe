import {readFileSync as read} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {check, reconcile} from '../public/promises/check.mjs'
const load = path => read(new URL(path,import.meta.url))
const {cases,exchange} = JSON.parse(load('../public/promises/evidence.json'))
const pinned = JSON.parse(load('slots/report.json')).results
const readings = JSON.parse(load('../public/power/readings.json'))
const review = new WebAssembly.Module(load('../public/power/review.wasm'))
const wasm = new WebAssembly.Module(load('../public/promises/grant.wasm'))
const shares = new WebAssembly.Module(load('../public/promises/shares.wasm'))
for (const mod of [review,wasm,shares]) for (const {module,name} of WebAssembly.Module.imports(mod)) {
  assert.equal(module,'wasi_snapshot_preview1')
  assert.ok(['fd_read','fd_write','proc_exit'].includes(name))
}
assert.deepEqual(cases.map(r=>r.agent),['wondy','grok-bot'])
for (const [i,r] of cases.entries()) {
  const s = pinned.find(x=>x.job_id === r.compute.id)
  assert.equal(s.handle,r.agent)
  assert.equal(s.expected_revision,r.compute.revision)
  assert.deepEqual(s.expected_job,r.compute.job)
  assert.equal(s.computed_sha256,r.compute.offline_blood_sha256)
  assert.equal(s.box_sha256,r.compute.box_sha256)
  assert.equal(s.receipt_sha256,r.compute.receipt_sha256)
  const run = (t='original') => check(r,readings,review,t)
  assert.equal(run().calculation,'matches')
  assert.equal(run().arithmetic,'matches')
  assert.equal(run().replayed.used,[11,21][i])
  assert.equal(run().replayed.delivered_ukwh,[2009321,322824][i])
  assert.equal(run().replayed.status,'met')
  assert.equal(run().gap_ms,[6000424,30522958][i])
  assert.equal(run().direct_power,'ruled_out_by_time')
  assert.equal(run('wrong').calculation,'conflict')
  assert.equal(run('missing').calculation,'unknown')
  assert.equal(run('rounded').arithmetic,'conflict')
  assert.equal(check(r,{},review).arithmetic,'unknown')
  const overlap = structuredClone(r)
  overlap.compute.started_at = r.dispatch.window_start
  assert.equal(check(overlap,readings,review).direct_power,'unproven')
  overlap.compute.started_at = null
  assert.equal(check(overlap,readings,review).direct_power,'unproven')
}
const verify = fileURLToPath(new URL('verify.mjs', import.meta.url))
const raw = spawnSync(process.execPath,[verify],{encoding:'utf8'}).stdout
const other = JSON.parse(raw)
assert.deepEqual(other.records,cases.map(r=>check(r,readings,review)))
assert.deepEqual(other.simulated,{wondy:50,grok:50,total:100,settlements:3,decisions:
  ['settled_lost_reply','reuse','conflict','agent_limit','settled','shared_limit','settled']})
function compare(input,code,answer){
  const x=spawnSync(process.execPath,[verify,'--compare'],{input,encoding:'utf8'})
  assert.equal(x.status,code)
  assert.equal(JSON.parse(x.stdout).comparison,answer)
}
compare(raw,0,'matches')
other.simulated.total++
compare(JSON.stringify(other),1,'disagrees')
compare('{}',2,'invalid_report')
compare('{',2,'invalid_report')
compare(' '.repeat(16385)+raw,2,'invalid_report')
console.log('OK: both agents, four exercises, missing data, overlap, imports and report comparison')
assert.deepEqual(other.exchange,exchange.records.map(r=>reconcile(r,shares)))
assert.deepEqual(other.exchange.map(x=>x.earned_microshares),[999977,999977,2516987,1999628])
assert.deepEqual(other.exchange.map(x=>x.residual_microshares),[0,0,13,0])
assert.deepEqual(other.exchange.map(x=>x.returned_microshares),[23,23,0,372])
for (const row of exchange.records) {
  const replay = reconcile(row,shares)
  assert.equal(replay.release,'matches')
  assert.equal(replay.balance,row.window===7?'residual_visible':'balanced')
  const bad=structuredClone(row)
  bad.input.deliveries[0].released++
  bad.input.deliveries[1].released--
  assert.equal(reconcile(bad,shares).release,'conflict')
  bad.input.deliveries[1].id=bad.input.deliveries[0].id
  assert.equal(reconcile(bad,shares).release,'unknown')
}
console.log('OK: four separate pro-rata exchange ledgers, offsetting errors and duplicate deliveries')
