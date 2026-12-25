import assert from 'node:assert/strict'
import {scoreBatch} from './batch.mjs'
import {readFileSync} from 'node:fs'
const fixture=JSON.parse(readFileSync(new URL('example.json',import.meta.url)))
function trial(change){
 const a=structuredClone(fixture)
 change(a)
 return scoreBatch(a)
}
const x=scoreBatch(fixture)
assert.deepEqual([x.correct,x.repeated_attempts,x.lost,x.failed,x.late,x.correct_per_kwh,x.joules_per_correct],[2,2,1,1,1,800,4500])
assert.equal(trial(a=>a.attempts.push({...a.attempts[1],id:'a3'})).correct,2)
assert.equal(trial(a=>a.attempts.push({...a.attempts[1],id:'a3',output:'hold'})).conflicting,1)
assert.equal(trial(a=>a.attempts[1].output='hold').wrong,1)
assert.equal(trial(a=>a.attempts.length=0).missing,3)
assert.equal(trial(a=>a.attempts.length=0).joules_per_correct,null)
for(const change of [
 a=>a.attempts.push(a.attempts[1]),a=>a.manifest.push(a.manifest[0]),
 a=>a.attempts[1].job='absent', a=>a.attempts[1].end_ms=60001,
 a=>a.attempts[0].output='close',a=>a.meter.end_mWh=a.meter.start_mWh,
 a=>a.meter.end_mWh=1, a=>a.meter.duration_ms=0, a=>a.manifest[0].deadline_ms=65000
])assert.throws(()=>trial(change))
console.log('PASS bounded meter interval, retry, conflict, wrong, failed, late and missing jobs')
