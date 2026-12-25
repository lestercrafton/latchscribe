'use strict'
const el=id=>document.getElementById(id)
const num=(n,digits=0)=>n.toLocaleString('en-US',{minimumFractionDigits:digits,maximumFractionDigits:digits})
const labels={latchscribe:'LatchScribe',dbos:'DBOS','idempotent-tools':'idempotent-tools',hcp:'HCP default',
  'hcp-checkpoint':'HCP + checkpoint',blood:'Blood',casbin:'Casbin',cedar:'Cedar',javascript:'JavaScript'}
function row(table,item,peak,values){
  const tr=table.insertRow()
  const th=document.createElement('th')
  th.scope='row'
  th.textContent=labels[item.engine]
  const bar=document.createElement('meter')
  bar.setAttribute('aria-hidden','true')
  bar.max=peak
  bar.value=item.time
  th.append(bar)
  tr.append(th)
  if(item.engine==='latchscribe'||item.engine==='blood') tr.className='pick'
  for(const value of values)tr.insertCell().textContent=value
  if(item.extra)tr.lastElementChild.className='fail'
}
function render(data){
  const restarted=data.retry.filter(r=>r.scenario==='restart')
  for(const engine of ['latchscribe','dbos','idempotent-tools','hcp-checkpoint','hcp']){
    const r=restarted.find(x=>x.engine===engine)
    const box=document.createElement('div')
    const count=document.createElement('b')
    box.textContent=labels[engine]
    count.textContent=num(r.reused)+' / 4,500'
    if(r.extra)count.className='loss'
    box.append(count)
    el('score').append(box)
  }
  function runtime(){
    const scenario=el('scenario').value,phase=el('phase').value
    const list=data.retry.filter(r=>r.scenario===scenario).map(r=>({...r,time:r[phase]})).sort((a,b)=>a.time-b.time)
    const table=el('results')
    table.replaceChildren()
    for(const r of list)row(table,r,list.at(-1).time,[num(r.time,1),num(r.reused),num(r.extra)])
    const leader=list.find(r=>r.extra===0)
    el('leader').textContent=labels[leader.engine]+' had the shortest median time among setups with zero extra drafts.'
    el('result-note').textContent=scenario==='restart'?
      'The default HCP task cache started empty after each restart. The checkpoint brought back every original ID.':
      'All four returned every original ID while the same process stayed open.'
  }
  function policies(){
    const metric=el('metric').value
    const batch=Number(el('round').value)
    const list=data.mixed.stats[metric].map(r=>({...r,time:batch?r.ms[batch-1]/1000:r.seconds})).sort((a,b)=>a.time-b.time)
    const base=list.find(r=>r.engine==='blood')
    const table=el('engines')
    table.replaceChildren()
    el('elapsed').textContent=batch?'Seconds':'Total seconds'
    for(const r of list){
      const n=batch?Number(r.time<base.time):10-r.bloodWins
      const wins=r.engine==='blood'?'—':n+' / '+(batch?1:10)
      row(table,r,list.at(-1).time,[num(r.time,2),num((batch?100000:1000000)/r.time),wins])
    }
    el('comparison').textContent=labels[list[0].engine]+' finished first for '+(batch?'batch '+batch:'the full million requests')+'.'
    el('method').textContent={
      writes:'Starts after the clients have queued their first requests. Stops at the end of the request loop.',
      verified:'Includes all requests, integrity and approval checks, and a separate worker replaying the journal. Excludes setup.',
      wall:'Includes worker setup, warm-up, store creation, verification, trace hashing and teardown. The Python process pool starts on the first batch.'
    }[metric]
  }
  for(let i=1;i<=10;i++)el('round').add(new Option('Batch '+i,String(i)))
  runtime()
  policies()
  for(const id of ['scenario','phase','metric','round']){
    el(id).disabled=false
    el(id).addEventListener('change',id==='phase'||id==='scenario'?runtime:policies)
  }
}
fetch('summary.json').then(r=>{if(!r.ok)throw Error('Data unavailable');return r.json()})
  .then(render).catch(()=>{el('error').hidden=false})
