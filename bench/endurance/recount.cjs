// Verify the recorded run without downloads or a compiler. No machine inputs.
'use strict'
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const input = name => fs.readFileSync(path.join(__dirname, name), 'utf8').trimEnd()
function rows(name, count) {
  const [heading, ...lines] = input(name).split(/\r?\n/)
  const fields = heading.split(',')
  if (count !== undefined) assert.equal(lines.length,count,name)
  return lines.map(line => {
    // These reports have simple, unquoted labels or numbers only.
    assert(!line.includes('"'))
    const v = line.split(',')
    assert.equal(v.length, fields.length)
    return Object.fromEntries(fields.map((k,i)=>[k,/^\d+(\.\d+)?$/.test(v[i])?Number(v[i]):v[i]]))
  })
}
const total = (rs,key) => rs.reduce((n,r)=>n+r[key],0)
const match = (r,fields) => Object.keys(fields).every(k=>r[k]===fields[k])
const count = (rs,fields) => rs.filter(r=>match(r,fields)).length
const pct = (arr,q) => arr.slice().sort((a,b)=>a-b)[Math.ceil(arr.length*q)-1]
function million() {
  const m = JSON.parse(input('measurement.txt'))
  assert(match(m,{workers:10,batches:10,clients_per_worker:100,mode:'session',os:'darwin'}))
  const all = rows('million.csv',m.workers*m.batches)
  const expected = {created:900,reused:1800,blocked:4300,read:2000,awaiting_approval:1000}
  for(let batch=0;batch<m.batches;batch++) for(let shard=0;shard<m.workers;shard++) {
    const r=all.find(r=>match(r,{batch,shard}))
    assert(r && match(r,expected) && r.replayed===10000)
    assert(r.rss_worker>0 && r.writer_ms>0 && r.queue_p99_us>=r.queue_p50_us && r.queue_p50_us>0)
  }
  const approvals=rows('approvals.csv',100)
  for(const {batch,shard} of all)assert.equal(count(approvals,{batch,shard,verified_pending:1000}),1)
  const calls = Object.fromEntries(Object.keys(expected).map(k=>[k,total(all,k)]))
  const checked = Object.values(calls).reduce((a,b)=>a+b)
  assert.equal(checked,total(all,'replayed'))
  const success = calls.created+calls.reused+calls.read
  assert.deepEqual(Object.keys(m.energy).sort(), ['ANE0','CPU Energy','DRAM0','GPU Energy'])
  let joules=0
  for(const [value,unit] of Object.values(m.energy)){
    assert(Number.isSafeInteger(value) && value>=0 && ['mJ','nJ'].includes(unit))
    joules+=value/(unit==='mJ'?1e3:1e9)
  }
  assert(joules>0 && m.seconds>0)
  return {calls,checked,success,seconds:m.seconds,joules,watts:joules/m.seconds,
    wh:joules/3600,whPerMillionCompleted:joules/3600*1e6/success,
    peakWorkerMiB:Math.max(...all.map(r=>r.rss_worker))/1048576,
    timeByBatch:Array.from({length:m.batches},(_,batch)=>
      Math.max(...all.filter(r=>r.batch===batch).map(r=>r.writer_ms))/1000)}
}
function race() {
  const all=rows('race.csv',1000)
  assert.equal(new Set(all.map(r=>r.client)).size,1000)
  assert(Math.max(...all.map(r=>r.submit_us))<=Math.min(...all.map(r=>r.begin_us)))
  assert(all.every(r=>r.end_us>r.begin_us))
  assert.equal(count(all,{outcome:'created',reason:'permitted'}),1)
  assert.equal(count(all,{outcome:'blocked',reason:'budget_exceeded'}),999)
  return {winner:all.find(r=>r.outcome==='created').client,submitted:all.length,
    elapsedMs:(Math.max(...all.map(r=>r.end_us))-Math.min(...all.map(r=>r.submit_us)))/1000}
}
function restarts(name) {
  const all=rows(name,10000)
  for(const [i,r] of all.entries()){
    assert.equal(r.shard,Math.floor(i/1250))
    assert.equal(r.trial,1+i%1250)
    assert.equal(r.kill_relative_to_commit,i%2?'after':'before')
    assert.equal(r.recovery,i%2?'reused':'created')
    assert(r.restart_us>0)
  }
  return Object.fromEntries(['all','before','after'].map(k=>{
    const a=all.filter(r=>k==='all'||r.kill_relative_to_commit===k).map(r=>r.restart_us/1000)
    return [k,{n:a.length,p50:pct(a,.5),p95:pct(a,.95),p99:pct(a,.99),max:Math.max(...a)}]
  }))
}
function protocol(file) {
  const all=rows('mcp/'+file+'.csv',230)
  const status = {}
  for(const s of ['SUCCESS','FAILURE','WARNING','SKIPPED','INFO'])status[s]=count(all,{status:s})
  const wire=all.filter(r=>r.check==='wire-schema-valid')
  assert.equal(wire.length,88)
  assert.equal(Object.values(status).reduce((n,x)=>n+x),all.length)
  return {...status,valid:count(wire,{status:'SUCCESS'})}
}
function load() {
  const all=rows('mcp/load.csv',24)
  assert.equal(total(all,'ok'),2880)
  assert.equal(total(all,'errors'),0)
  const rates=[]
  for(const workload of ['distinct','retry'])for(const concurrency of [1,16])for(const policy of ['process','session']){
    const group=all.filter(r=>match(r,{workload,concurrency,policy}))
    assert.deepEqual(group.map(r=>r.trial).sort(),[1,2,3])
    for (const r of group) {
      assert.equal(r.created,workload==='retry'?1:120)
      assert.equal(r.created+r.reused,120)
      assert(r.calls_per_second>0 && r.p99_ns>=r.p95_ns && r.p95_ns>=r.p50_ns)
    }
    const median=k=>pct(group.map(r=>r[k]),.5)
    rates.push({workload,concurrency,policy,cps:median('calls_per_second'),
      p50:median('p50_ns')/1e6,p95:median('p95_ns')/1e6,p99:median('p99_ns')/1e6})
  }
  return rates
}
function recovery() {
  const retry=rows('recovery/agent-retry.csv',288)
  const effects=rows('recovery/agent-effects.csv',45)
  const result={}
  for(const mode of ['upstream','caller_key','task_id']){
    const g=retry.filter(r=>r.mode===mode)
    const trials=effects.filter(r=>r.mode===mode)
    const completed=total(g,'safe')
    assert.equal(total(g,'episodes'),4064)
    assert.equal(total(g,'escalated'),1072)
    assert.equal(total(g,'missing'),312)
    assert.equal(completed+total(g,'duplicates'),2992)
    assert.equal(completed,mode==='task_id'?2992:2811)
    assert.equal(trials.length,15)
    assert.equal(total(trials,'contract_pass'),mode==='task_id'?15:14)
    result[mode]={completed,duplicates:total(g,'duplicates'),missing:total(g,'missing'),
      escalations:total(g,'escalated'),contracts:total(trials,'contract_pass')}
  }
  const plans=rows('recovery/preauthorized.csv')
  assert.deepEqual(['episodes','committed_before','missing_before','completed_once','extra_drafts','unchanged_replays']
    .map(k=>total(plans,k)), [879,567,312,879,0,879])
  return result
}
function ordering(){
  const all=rows('ordering/results.csv')
  const metric=(subject,metric)=>all.find(r=>match(r,{subject,metric})).count
  assert.equal(metric('LatchScribe','adapted_controls_pass'),12)
  for(const [name,file] of [['LatchScribe','histories'],['LatchScribe-session','session']]){
    const histories=input('ordering/'+file+'.jsonl').split('\n').map(line=>JSON.parse(line))
    assert.equal(histories.length,48)
    assert(histories.every(r=>r.ops.length===18 && r.ops.at(-1).request.role==='snapshot'))
    assert.equal(metric(name,'calls'),histories.length*17)
    assert.equal(metric(name,'linearizable'),48)
    assert.equal(metric(name,'negative_controls_rejected'),192)
  }
  return {histories:96,negativeControls:384,hcp:12}
}
function summary(){
  const before=protocol('before'),after=protocol('after')
  assert.deepEqual([before.valid,after.valid,before.FAILURE,after.FAILURE],[84,88,89,79])
  return {million:million(),race:race(),restarts:{process:restarts('restarts.csv'),
    session:restarts('session-restarts.csv')},load:load(),before,after,recovery:recovery(),ordering:ordering()}
}
if(require.main===module)console.log(JSON.stringify(summary(),null,2))
module.exports=summary
