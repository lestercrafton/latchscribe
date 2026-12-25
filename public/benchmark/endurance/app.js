'use strict'
const el = id => document.getElementById(id)
const num = (n,digits=0) => n.toLocaleString('en-US',{minimumFractionDigits:digits,maximumFractionDigits:digits})
function render(data){
  function interruption(){
    const committed = el('cut').value==='after'
    const stats = data.restarts[el('lifetime').value][el('cut').value]
    el('existing').textContent=committed?'1 draft':'0 drafts'
    el('debit').textContent=committed?'One unit already spent':'Full budget available'
    el('decision').textContent=committed?'Reuse':'Create'
    el('explain').textContent=committed?'Return the original draft ID':'Save the missing draft once'
    el('recovered').textContent=num(stats.n)+' of '+num(stats.n)+' recovered. Median '+num(stats.p50,1)+' ms. The 95th percentile was '+num(stats.p95,1)+' ms.'
  }
  function load(){
    const experiment=el('experiment').value
    const db=experiment!=='original'
    const trials=db?data.replication.bursts[experiment]:data.load
    el('component').textContent=db?'SQLite':'Blood'
    el('download').href=(db?experiment:'load')+'.csv'
    const rows=trials.filter(r=>r.workload===el('work').value && r.concurrency===Number(el('width').value))
    const peak=Math.max(...rows.map(r=>r.cps))
    el('rates').replaceChildren()
    for(const r of rows){
      const tr=el('rates').insertRow()
      const th=document.createElement('th')
      th.scope='row'
      th.textContent=r===rows[1]?'Per session':'Per call'
      const bar=document.createElement('meter')
      bar.setAttribute('aria-hidden','true')
      bar.max=peak
      bar.value=r.cps
      th.append(bar)
      tr.append(th)
      for(const value of [num(r.cps,1),num(r.p50,3),num(r.p95,3),num(r.p99,3)]){
        tr.insertCell().textContent=value
      }
      if(r===rows[1]) tr.className='pick'
    }
    const ratio=rows[1].cps/rows[0].cps
    el('change').textContent=db?
      'SQLite reuse handled '+num(Math.abs(ratio-1)*100,1)+'% '+(ratio>=1?'more':'fewer')+' calls per second. It was faster in '+rows[1].wins+' of 6 pairs.':
      'Keeping Blood running handled '+num(ratio,2)+'× as many calls per second in this burst.'
    el('checks').textContent=db?
      'Six pairs per setting, alternating which version went first. All 5,760 calls in this experiment passed the draft, receipt and budget checks.':
      'Three trials per setting. All 2,880 calls passed the draft, receipt and budget checks.'
  }
  for(const [id,label] of [['mac','Mac · per task'],['mac-control','Mac · per call'],
                            ['mac-metered','Mac · per task, metered'],['linux','Linux · per call']]){
    const run=data.replication.runs[id]
    const tr=el('machines').insertRow()
    const th=document.createElement('th')
    th.scope='row'
    const a=document.createElement('a')
    a.href=id+'-million.csv'
    a.download=''
    a.textContent=label+' ↓'
    th.append(a)
    tr.append(th)
    for(const value of [num(run.replayed),num(run.seconds,1)+' s',num(run.peakWorkerMiB,1)+' MiB']){
      tr.insertCell().textContent=value
    }
  }
  const m=data.million
  for(const [value,label] of [[num(m.seconds,1)+' s','Full run and replay'],[num(m.wh,3)+' Wh','Gross component energy'],[num(m.peakWorkerMiB,1)+' MiB','Peak per Python worker']]){
    const box=document.createElement('div')
    const big=document.createElement('strong')
    const desc=document.createElement('span')
    big.textContent=value
    desc.textContent=label
    box.append(big,desc)
    el('stats').append(box)
  }
  el('energy').textContent='The run averaged '+num(m.watts,1)+' W across four component counters. Counting only the '+num(m.success)+' creates, reuses and reads as completed requests gives '+num(m.whPerMillionCompleted,2)+' Wh per million completed requests at this mix. This rate includes the cost of the refusals, pending requests and replay.'
  const retest=data.replication.runs['mac-metered']
  el('metered').textContent='The follow-up Mac run with SQLite reuse used '+num(retest.wh,3)+' Wh across the same four counters over '+num(retest.seconds,1)+' seconds. Background work differed, so we cannot attribute the full difference to the new option.'
  interruption()
  load()
  for(const id of ['cut','lifetime','work','width','experiment']){
    el(id).addEventListener('change', id==='cut'||id==='lifetime'?interruption:load)
    el(id).disabled=false
  }
}
fetch('summary.json').then(r=>{if(!r.ok)throw Error('Data unavailable');return r.json()})
  .then(render).catch(()=>{el('error').hidden=false})
