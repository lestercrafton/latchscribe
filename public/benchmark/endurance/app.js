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
    const rows=data.load.filter(r=>r.workload===el('work').value && r.concurrency===Number(el('width').value))
    const peak=Math.max(...rows.map(r=>r.cps))
    el('rates').replaceChildren()
    for(const r of rows){
      const tr=el('rates').insertRow()
      const th=document.createElement('th')
      th.scope='row'
      th.textContent=r.policy==='session'?'Per session':'Per call'
      const bar=document.createElement('meter')
      bar.setAttribute('aria-hidden','true')
      bar.max=peak
      bar.value=r.cps
      th.append(bar)
      tr.append(th)
      for(const value of [num(r.cps,1),num(r.p50,3),num(r.p95,3),num(r.p99,3)]){
        tr.insertCell().textContent=value
      }
      if(r.policy==='session') tr.className='pick'
    }
    el('change').textContent='Keeping Blood running handled '+num(rows[1].cps/rows[0].cps,2)+'× as many calls per second in this burst.'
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
  interruption()
  load()
  for(const id of ['cut','lifetime','work','width']){
    el(id).addEventListener('change', id==='cut'||id==='lifetime'?interruption:load)
    el(id).disabled=false
  }
}
fetch('summary.json').then(r=>{if(!r.ok)throw Error('Data unavailable');return r.json()})
  .then(render).catch(()=>{el('error').hidden=false})
