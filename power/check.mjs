// Independent specification for test and replay only. The web page never schedules work.
import {runBlood} from '../public/power/run.mjs'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'

const here = fileURLToPath(new URL('.', import.meta.url))
const dataPath = resolve(here, '../public/power/cases.json')
const samplePath = resolve(here, '../public/power/example.json')
const wasm = new WebAssembly.Module(readFileSync(resolve(here, '../public/power/planner.wasm')))
assert.deepEqual(WebAssembly.Module.imports(wasm).map(i=>i.module+'.'+i.name).sort(),
  ['fd_read','fd_write','proc_exit'].map(n=>'wasi_snapshot_preview1.'+n))
const executable = resolve(here, '.blood/planner')
const origin = Date.parse('2026-12-25T06:30:00Z') / 1000
const dimensions = { watts:[600,1200,2400], minutes:[10,20,30], battery_wh:[0,200,600],
  deadline_s:[30,75,120].map(m => origin + 60*m) }
const scenes = ['Clear morning','Computer booked','Cloud cover','Missing readings','Stale snapshot']
  .map((name, index) => ({
    name, start_s:origin, now_s:origin-120, as_of_s:origin-120-(index === 4 ? 301 : 24),
    slots:Array.from({length:24}, (_, i) => ({
      known:index !== 3 || i < 6, free:index !== 1 || i < 10 || i >= 20,
      headroom_w: i < 6 ? 1500 : 2600,
      solar_w: i < 6 ? 0 : index === 2 ? 370 : [120,360,600,900,1250,1400,1550,1700,1800,2000,2100,2230][i-6] ?? 2450,
      battery_w: i < 6 ? 1200 : 0
    }))
  }))
const requests = []
for (const scene of scenes.keys())
  for (const watts of dimensions.watts) for (const minutes of dimensions.minutes)
    for (const battery_wh of dimensions.battery_wh) for (const deadline_s of dimensions.deadline_s)
      requests.push({scene, watts, minutes, battery_wh, deadline_s})
const jobs = requests.map(({scene,...row}) => {
  const {name,...inputs} = scenes[scene]
  return {...inputs,...row}
})
const empty = status => ({status, best_s:0, first_s:0, best_wmin:0, first_wmin:0,
  feasible:0, unknown:0, busy:0, power:0, reserve:0})

// For valid jobs, materialize and rank all candidates. Instead of a single-pass
// accumulator, compute the maximum possible solar contribution for each slice.
function reference(j) {
  if (j.now_s - j.as_of_s > 300) return empty('stale')
  const d = empty('hold'), ok = [], n = Math.ceil(j.minutes/5)
  for (const [i] of j.slots.entries()) {
    const at = j.start_s + i*300
    const span = j.slots.slice(i,i+n)
    if (span.length < n || at + n*300 > j.deadline_s) continue
    const battery = 5*(j.watts*n - span.reduce((sum, s) => sum+Math.min(j.watts,s.solar_w), 0))
    if (!span.every(s => s.known)) d.unknown++
    else if (!span.every(s => s.free)) d.busy++
    else if (Math.min(...span.map(s => Math.min(s.headroom_w, s.battery_w+s.solar_w))) < j.watts) d.power++
    else if (battery > j.battery_wh*60) d.reserve++
    else ok.push({at, battery})
  }
  if (ok.length) {
    const first = ok[0], best = ok.sort((a,b) => a.battery-b.battery || a.at-b.at)[0]
    Object.assign(d,{status:'plan', feasible:ok.length, first_s:first.at, best_s:best.at,
      first_wmin:first.battery, best_wmin:best.battery})
  }
  return d
}

function run(rows) {
  const input = rows.map(r => typeof r === 'string' ? r : JSON.stringify(r)).join('\n')
  const p = spawnSync(executable, [], {input, encoding:'utf8', maxBuffer:32*1024*1024})
  if (p.error) throw p.error
  assert.equal(p.status, 0, p.stderr)
  const lines = p.stdout.trimEnd().split('\n')
  assert.equal(lines.length,rows.length)
  return lines.map(l => JSON.parse(l))
}
function check(actual, want, i) {
  assert.deepEqual(actual, want, 'Mismatch at row '+i+' '+JSON.stringify({actual,want}))
}
const [action = 'fixtures'] = process.argv.slice(2)
assert(['record','verify','fixtures'].includes(action))
const native = action !== 'fixtures'
const results = native ? run(jobs) : JSON.parse(readFileSync(dataPath)).runs.map(r=>r.result)
assert.equal(results.length, jobs.length)
const runs = requests.map((r,i) => {
  check(results[i], reference(jobs[i]), i)
  check(runBlood(wasm,jobs[i]), results[i],i)
  return {...r, result:results[i]}
})
const data = {schema:'latchscribe/power-v1',synthetic:true,compiler:'Blood 0.0.21',dimensions,scenes,runs}
const sample = jobs.find((j,i) => requests[i].scene === 0 && j.watts === 1200 && j.minutes === 20 &&
  j.battery_wh === 600 && j.deadline_s === origin+7200)
const counts = {}
for (const d of results) counts[d.status] = 1 + (counts[d.status]||0)
console.log('Synthetic replay', jobs.length, counts, 'default', reference(sample))

if (native) {
  let seed = 1225
  const random = n => {
    seed = (Math.imul(seed,1664525)+1013904223) >>> 0
    return Math.floor(seed / 4294967296 * n)
  }
  const pick = xs => xs[random(xs.length)]
  const slot = sample.slots[0]
  const invalid = [{}, {...sample, watts:0}, {...sample,watts:1000001}, {...sample, minutes:31},
    {...sample, battery_wh:-1}, {...sample, as_of_s:sample.now_s+1}, {...sample, slots:[]},
    {...sample, slots:Array(289).fill(slot)}, {...sample, slots:[{...slot,known:'true'}]},
    {...sample, slots:[{...slot,other:0}]}, {...sample, start_s:origin+1},
    {...sample,now_s:origin-89}, {...sample, start_s:origin+604800},
    JSON.stringify(sample).replace('"free":true','"free":true,"free":false'),
    JSON.stringify(sample).replace('"watts":1200','"watts":1200,"watts":600'),
    JSON.stringify(sample)+' garbage', 'x'.repeat(70000)]
  const framed = run([...invalid, sample, {...sample,slots:Array(288).fill(slot)}])
  invalid.forEach((_,i)=>check(framed[i], empty('invalid'),i))
  check(framed.at(-2),reference(sample),'resync')
  check(framed.at(-1),reference({...sample,slots:Array(288).fill(slot)}),'max size')
  let compared=0, plans=0, changed=0
  for (let batch=0;batch<40;batch++) {
    const rows=Array.from({length:250},()=>{
      const n=1+random(36), watts=1+random(3000)
      return {...sample,now_s:origin-90, as_of_s:origin-90-pick([0,1,300,301,60,120]),
        deadline_s:origin+random(n+2)*300+pick([0,0,-1,1]), watts, minutes:1+random(30),
        battery_wh:random(800), slots:Array.from({length:n},()=>({
          known:random(15)>0, free:random(8)>0, headroom_w:pick([watts,5000,random(5000)]),
          solar_w:pick([0,watts,random(4000)]), battery_w:pick([0,watts,random(4000)])
        }))}
    })
    run(rows).forEach((d,i) => {
      check(runBlood(wasm,rows[i]), d,compared)
      check(d,reference(rows[i]),compared++)
      if (d.status==='plan') plans++
      if (d.best_wmin < d.first_wmin) changed++
    })
  }
  console.log({compared,plans,changed,invalid:invalid.length,framing:'ok'})
}
if (action==='record') {
  writeFileSync(dataPath,JSON.stringify(data)+'\n')
  writeFileSync(samplePath,JSON.stringify(sample)+'\n')
} else {
  assert.deepEqual(JSON.parse(readFileSync(dataPath)),data)
  assert.deepEqual(JSON.parse(readFileSync(samplePath)), sample)
}


const review = new WebAssembly.Module(readFileSync(resolve(here, '../public/power/review.wasm')))
assert.deepEqual(WebAssembly.Module.imports(review),WebAssembly.Module.imports(wasm))
const inputs = JSON.parse(readFileSync(resolve(here, '../public/power/readings.json')))
assert.deepEqual(Object.keys(inputs),['1','2','3','4','5','6','7','8'])
for (const [id, row] of Object.entries(inputs)) {
  assert.deepEqual(row,JSON.parse(readFileSync(resolve(here,'../dispatch-review/', ['2','5','6'].includes(id) ? 'fixtures' : 'additional',id+'.json'))))
  const report = runBlood(review,row)
  assert.equal(report.verdict,'consistent')
  assert.equal(report.signatures,'unverified')
  if (id === '1') assert.equal(report.reason,'below_historical_start_soc')
  else if (id === '5') assert.equal(report.reason,'below_start_soc')
  else for(const k of ['delivered_ukwh','reserved_ukwh','used','ratio_ppm','status']) assert.equal(report.replay[k],row[k])
}
const changed = runBlood(review,{...inputs[6],restore_ms:1244325})
assert.equal(changed.verdict,'inconsistent')
assert.equal(changed.replay.delivered_ukwh,319033)
assert.equal(changed.replay.status,'met')
console.log('Dispatch replays and one altered timestamp checked')
