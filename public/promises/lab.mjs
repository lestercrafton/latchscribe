import {check,simulate,reconcile} from './check.mjs'
const el=id=>document.getElementById(id)
const put=(id,s)=>{el(id).textContent=s}
const number=n=>(n/1e6).toFixed(6)
const time=s=>s.slice(11,19)
const who=id=>id==='wondy'?'Wondy':'Grok Bot'
const label={matches:'matches',conflict:'conflict',unknown:'insufficient evidence'}
const meanings={settled_lost_reply:'Settled, reply lost',settled:'Settled',reuse:'Receipt reused',
  agent_limit:'Agent limit',shared_limit:'Shared limit',action_limit:'Action limit',conflict:'Key conflict'}
async function get(path){
  const r=await fetch(path,{credentials:'omit'})
  if(!r.ok) throw Error('Missing asset')
  return path.endsWith('.wasm') ? WebAssembly.compile(await r.arrayBuffer()) : r.json()
}

async function start(){
  const [e,readings,review,grant,shares]=await Promise.all([
    '/promises/evidence.json','/power/readings.json','/power/review.wasm','/promises/grant.wasm','/promises/shares.wasm'
  ].map(get))
  let snapshot
  function exchange(){
    const item=e.exchange.records.find(r=>r.window===Number(el('window').value))
    const s=reconcile(item,shares)
    if(s.release!=='matches') throw Error('Unreviewed ledger')
    el('windowLink').href=e.exchange.window_base+item.window
    el('contractLink').href=e.exchange.contract_base+item.contract
    put('state','Window '+item.window+' · '+item.status+' · contract '+item.contract)
    put('earned',number(s.earned_microshares))
    put('entries',item.input.deliveries.map(x=>number(x.amount)).join(' + ')+' kWh')
    put('committed',number(item.input.committed))
    put('returned',number(s.returned_microshares))
    put('remaining',number(s.residual_microshares))
    put('balance',s.balance==='balanced'?'Every release matches its delivery. The unused shares returned to Grok Bot when the contract expired.':'Every release matches its delivery. The ledger shows a 0.000013 share balance with no return entry.')
    put('shareNote',item.window===7?'The window closed as settled within a rounding tolerance. That label explains the status. It does not say what happens to the remaining 13 millionths of a share.':
      item.window===6?'The issued quantity is 1.999628 kWh. Replaying the published precision rule gives 1.999620 kWh. APFA shows both numbers and preserves the original receipt.':
      'Why slightly under one? Gaps and overlaps in 13 intervals account for 0.020 Wh of the difference. Rounding the interval lengths accounts for another 0.003 Wh.')
    return {record:item,result:s}
  }
  function records(){
    const row=e.cases.find(r=>r.agent===el('agent').value)
    const c=row.compute,d=row.dispatch,t=el('test').value
    const s=check(row,readings,review,t)
    if(!s.replayed || s.direct_power!=='ruled_out_by_time') throw Error('Unexpected snapshot')
    el('slotLink').href=c.source
    el('dispatchLink').href=d.source
    const minutes=Math.floor(s.gap_ms/60000)
    put('gap',Math.floor(minutes/60)+'h '+(minutes%60)+'m apart')
    put('times','Discharge ended at '+time(d.window_end)+'. The job began at '+time(c.started_at)+' UTC.')
    put('compute','Slot '+c.id+' · '+label[s.calculation])
    put('computeText',t==='missing'?'With the receipt result missing, the box report alone is insufficient.':t==='wrong'?'Both copies agree with each other. Both differ from the offline calculation.':
      'Both outputs agree with the offline replay of '+c.job.params.iterations/1e6+' million iterations.')
    put('energy','Dispatch '+d.id+' · '+label[s.arithmetic])
    put('energyText',number(s.replayed.delivered_ukwh)+' kWh from '+s.replayed.used+' readings. '+(t==='rounded'?'The shortcut gives '+number(s.claimed_ukwh)+' kWh.':
      'Ratio '+(s.replayed.ratio_ppm/1e4).toFixed(4)+'%. Status “'+s.replayed.status+'”.'))
    put('diagnosis',t==='rounded'?'Dispatch v3 uses the exact elapsed milliseconds and rounds each contribution. Exchange windows use a different rule. Verify the record type and version before doing the math.':
      t==='original'?'Both records pass their own checks. Neither pair supports the direct power claim.':'This control changes only a local copy. The published records stay intact.')
    return {record:row,result:s}
  }
  const defaults=e.simulation.input
  const limits={shared:'Shared limit',wondy_cap:'Wondy',grok_cap:'Grok Bot',per_action:'Per request'}
  for (const [key,name] of Object.entries(limits)){
    const l=document.createElement('label'),o=document.createElement('output'),i=document.createElement('input')
    l.htmlFor=key;l.textContent=name;o.id=key+'val';l.append(o)
    i.type='range';i.id=key;i.min=0;i.max=key==='shared'?180:100;i.step=5;i.value=defaults[key]
    el('sliders').append(l,i)
  }
  function budget(){
    const input={...defaults}
    for(const key of Object.keys(limits)){
      input[key]=Number(el(key).value);put(key+'val',input[key])
    }
    const s=simulate(input,grant)
    put('spent',s.total+' of '+input.shared+' credits used')
    put('settled',s.settlements+' settlement'+(s.settlements===1?'':'s'))
    put('split','Wondy used '+s.wondy+' credits. Grok Bot used '+s.grok+'.')
    el('events').replaceChildren(...input.events.map((event,i)=>{
      const tr=document.createElement('tr')
      for(const v of [who(event.agent),event.key,event.cost,meanings[s.decisions[i]]]){
        const td=document.createElement('td');td.textContent=v;tr.append(td)
      }
      return tr
    }))
    return {fictional:true,input,result:s}
  }
  const views={shares:exchange,records,budget}
  function render(){
    const id=Object.hasOwn(views,location.hash.slice(1))?location.hash.slice(1):'shares'
    el('save').disabled=true
    for(const a of document.querySelectorAll('nav a')){
      if(a.hash==='#'+id)a.setAttribute('aria-current','page')
      else a.removeAttribute('aria-current')
    }
    for (const k of Object.keys(views))el(k).hidden=k!==id
    snapshot={schema:'latchscribe.experiment/v1',view:id,evidence:'https://latchscribe.com/promises/evidence.json',scope:e.scope,...views[id]()}
    el('save').disabled=false
    el('loading').hidden=true
  }
  el('reset').onclick=()=>{for(const k of Object.keys(limits))el(k).value=defaults[k];render()}
  el('save').onclick=()=>{
    const a=document.createElement('a')
    a.href=URL.createObjectURL(new Blob([JSON.stringify(snapshot,null,2)+'\n'],{type:'application/json'}))
    a.download='latchscribe-'+snapshot.view+'.json';a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),1000)
  }
  document.addEventListener('input',render)
  addEventListener('hashchange',render)
  render()
}
start().catch(()=>{put('loading','The checks could not load. Use the offline instructions or reload the page.')})
