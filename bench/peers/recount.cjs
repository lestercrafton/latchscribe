// Offline arithmetic for the published synthetic trials. No packages needed.
'use strict'
const {readFileSync}=require('node:fs')
const {join}=require('node:path')
const assert=require('node:assert/strict')

function table(name,n) {
  const [head,...lines]=readFileSync(join(__dirname,name+'.csv'),'utf8').trimEnd().split(/\r?\n/)
  const keys=head.split(',')
  assert.equal(lines.length,n,name)
  return lines.map(line=>{
    const vals=line.split(',')
    assert.equal(keys.length,vals.length)
    return Object.fromEntries(keys.map((k,i)=>[k,/^\d+(\.\d+)?$/.test(vals[i])?Number(vals[i]):vals[i]]))
  })
}
const median=values=>{
  const v=values.slice().sort((a,b)=>a-b)
  return (v[Math.floor(v.length/2)]+v[Math.floor((v.length-1)/2)])/2
}
const sum=values=>values.reduce((a,b)=>a+b,0)
function mixed() {
  const all=table('mixed',400)
  const engines=['blood','casbin','cedar','javascript']
  const rotations=engines.map((_,i)=>engines.slice(i).concat(engines.slice(0,i)))
  rotations.push(['cedar','blood','javascript','casbin'])
  const orders=rotations.concat(rotations.slice().reverse().map(a=>a.slice().reverse()))
  const trace=all[0].trace
  assert.match(trace,/^[a-f0-9]{64}$/)
  const rounds=orders.map((order,i)=>Object.fromEntries(order.map((engine,j)=>{
    const offset=(i*4+j)*10
    const rows=all.slice(offset,offset+10)
    for (const [shard,r] of rows.entries()) {
      assert.deepEqual([r.trial,r.position,r.engine,r.shard],[i+1,j+1,engine,shard])
      assert.deepEqual([r.created,r.reused,r.read,r.awaiting_approval,r.blocked,r.replayed],
                       [900,1800,2000,1000,4300,10000])
      assert.equal(r.trace,trace)
      assert(r.queue_p99_us>=r.queue_p50_us && r.queue_p50_us>0 && r.writer_ms>0 && r.setup_ms>0)
      assert(r.audit_ms>0 && r.finish_ms>r.writer_ms && r.finish_ms<r.wall_ms)
      assert.equal(r.wall_ms,rows[0].wall_ms)
    }
    return [engine,{writes:Math.max(...rows.map(r=>r.writer_ms)),
      verified:Math.max(...rows.map(r=>r.finish_ms)),wall:rows[0].wall_ms}]
  })))
  const stats={}
  for(const metric of ['verified','writes','wall']){
    stats[metric]=engines.map(engine=>{
      const ms=rounds.map(r=>r[engine][metric])
      return {engine,ms,seconds:sum(ms)/1000,medianMs:median(ms),
        bloodWins:rounds.filter(r=>r.blood[metric]<r[engine][metric]).length}
    })
  }
  return {stats,trace}
}
function retries() {
  const rows=table('retry',81)
  const arms=['latchscribe/same','dbos/restart','hcp/same','idempotent-tools/restart',
    'hcp-checkpoint/restart','dbos/same','latchscribe/restart','idempotent-tools/same','hcp/restart']
  for(const [i,r] of rows.entries()){
    const round=Math.floor(i/9), position=i%9
    assert.equal(r.trial,round+1)
    assert.equal(r.position,position+1)
    assert.equal(r.engine+'/'+r.scenario,arms[(round*5+position)%9])
    assert(r.first_ns>0 && r.repeat_ns>0)
    assert(Number.isInteger(r.extra) && r.extra>=0 && r.extra<=500)
    assert.equal(r.extra+r.reused,500)
    assert.equal(r.rows,500+r.extra)
  }
  return arms.map(key=>{
    const [engine,scenario]=key.split('/')
    const r=rows.filter(x=>x.engine===engine && x.scenario===scenario)
    assert.equal(r.length,9)
    const ms=f=>median(r.map(f))/1e6
    return {engine,scenario,first:ms(x=>x.first_ns),repeat:ms(x=>x.repeat_ns),
      both:ms(x=>x.first_ns+x.repeat_ns),reused:sum(r.map(x=>x.reused)),extra:sum(r.map(x=>x.extra))}
  })
}
function report(){return {mixed:mixed(),retry:retries()}}
if(require.main===module) console.log(JSON.stringify(report(),null,2))
module.exports=report
