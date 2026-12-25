import assert from 'node:assert/strict'
import {measure} from '../public/pair/measure.mjs'
import {score} from '../public/pair/score.mjs'
import {jobs} from '../public/pair/jobs.mjs'
const answers=jobs().map(j=>j.expected==='close'?'C':'H').join('')
let t=0
function fake(step,wall=()=>t){
  t=0
  return measure({clock:()=>t,wall,batch:()=>{t+=step;return answers},progress:()=>{}})
}
const clean=fake(10)
assert.deepEqual(clean.map(w=>[w.runs[0].count,w.late]),[[30000,0],[30000,0],[30000,0]])
const rec=score({version:'pair-1',mode:'trial',windows:fake(13),price_cents:100,meter:null})
assert.equal(rec.late_batches,3)
assert.equal(rec.batches,Math.ceil(900000/13)-3)
assert.equal(rec.per_kwh,null)
assert.throws(()=>fake(5001),/interrupt/)
assert.throws(()=>fake(25,()=>t*2),/interrupt/)
console.log('Clock simulation passed all three deadlines, cutoff exclusion, and interruptions.')
