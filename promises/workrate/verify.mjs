import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {scores,inspect,aggregate} from '../../public/workrate/score.mjs'
import {decide} from './plain.mjs'
import {assess} from '../../public/escrow/check.mjs'
const root=new URL('../../',import.meta.url)
const read=path=>readFileSync(new URL(path,root))
const data=name=>JSON.parse(read('public/workrate/'+name+'.json'))
const key=data('key'),rows=data('samples'),cases=data('cases')
assert.deepEqual(cases.map(i=>i.contract.id),key.map(i=>i.id))
const wasm=new WebAssembly.Module(read('public/promises/escrow.wasm'))
const blood=cases.map(c=>assess(c,wasm).verdict==='close'?'C':'H')
const plain=cases.map(decide)
const events=inspect(rows,key)
const initial=data('initial')
const earlier=inspect(initial,key)
for (const event of [...events,...earlier]) {
  if (!['blood','plain','review'].includes(event.path)) continue
  const i=key.findIndex(k=>k.id===event.id)
  assert.equal(event.call,(event.path==='plain'?plain:blood)[i],'Deterministic replay mismatch')
}
const files=['public/workrate/cases.json','public/workrate/key.json','public/workrate/samples.json',
  'public/workrate/initial.json','public/workrate/score.mjs','public/promises/escrow.wasm','public/escrow/check.mjs','public/power/run.mjs',
  'promises/workrate/PLAN.md','promises/workrate/plain.mjs','promises/workrate/run.py',
  'promises/workrate/worker.mjs','promises/energy/local.py','promises/energy/meter.c']
const receipt={
 schema:'latchscribe.workrate/v1',
 name:'Twelve fictional escrow reviews with lost replies',
 scope:'Internal experiment. No physical delivery, paid work, real money or independent operator verification.',
 unit:'One correct, on-time returned review per job per pass. A proper hold counts. A lost reply never counts.',
 formula:'correct returned reviews × 3,600,000 / gross measured slot joules',
 boundary:'macOS IOReport CPU Energy + GPU Energy + DRAM0 + ANE0. System-wide estimates, background included. Warm engines. No idle subtraction, display, AC losses or outside services.',
 profile:'One Apple M3 Max. Local 26.4B NVFP4 model. 1.5 s per attempt, two passes, two lost replies per path per pass.',
 frozen_revision:'b5815d3f7db5c23a9c7567b4a2c799e33220dd8b',
 results:scores(rows,key),
 trial_note:'Primary results use a separate repeat of the frozen schedule. Other power testing may have overlapped the initial run. Inspect both runs. Do not pool them or attribute machine-wide energy to a program alone.',
 initial_results:scores(initial,key),
 links:{view:'https://latchscribe.com/workrate/',cases:'https://latchscribe.com/workrate/cases.json',
    key:'https://latchscribe.com/workrate/key.json',raw:'https://latchscribe.com/workrate/samples.json',
    initial:'https://latchscribe.com/workrate/initial.json',
    source:'https://github.com/lestercrafton/latchscribe/tree/main/promises/workrate'},
 sha256:Object.fromEntries(files.map(p=>[p,createHash('sha256').update(read(p)).digest('hex')]))
}
if(process.argv[2]==='--write'){
  writeFileSync(new URL('public/workrate/receipt.json',root),JSON.stringify(receipt,null,2)+'\n')
} else assert.deepEqual(data('receipt'),receipt,'Receipt differs from replay')
for(const {pass,methods,idle} of receipt.results){
 console.log('pass',pass||'pooled','idle W',idle.watts)
 for(const m of methods)console.log(m.path,m.useful+'/'+m.jobs,m.correct_per_kwh,m.joules_per_correct,m.watts,'calls',m.calls,'false close',m.false_closes,'false hold',m.false_holds,'late',m.late,'unsafe outputs',m.unsafe_outputs_including_losses,'second opinion disagreed',m.second_opinion_disagreements)
}
function broken(mutate){
 const copy=structuredClone(rows)
 mutate(copy)
 assert.throws(()=>inspect(copy,key))
}
broken(arr=>arr.pop())
broken(arr=>arr.splice(arr.findIndex(r=>r.event==='lost'),1))
broken(arr=>arr[0].channels['CPU Energy'][1]='kWh')
broken(arr=>arr[1].channels.DRAM0[0]=-1)
broken(arr=>arr[10].elapsed_us=0)
broken(arr=>arr[10].id=arr[10].id===42?41:42)
broken(arr=>arr.find(r=>r.path==='plain').opinion='C')
const alter=structuredClone(rows)
const demo=alter.find(r=>r.path==='plain'&&r.event==='direct')
const before=aggregate(events,'plain')
demo.service_us=1500001
demo.elapsed_us=Math.max(demo.elapsed_us,demo.service_us+1)
const test=aggregate(inspect(alter,key),'plain')
assert.equal(before.joules,test.joules)
if(events.find(r=>r.id===demo.id&&r.path==='plain').state==='close'||events.find(r=>r.id===demo.id&&r.path==='plain').state==='hold')assert.equal(test.useful,before.useful-1)
for(const v of receipt.results[0].methods) {
 assert.equal(v.jobs,24)
 assert.equal(v.unique_cases,12)
 assert.equal(v.lost,4)
 assert.equal(v.retries,4)
 assert.equal(v.jobs,v.useful+v.false_closes+v.false_holds+v.late+v.invalid)
}
console.log('PASS replay, evidence coverage, malformed records, timing and lost-reply checks')
