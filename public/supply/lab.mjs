import {review} from './check.mjs'

const el=id=>document.getElementById(id)
const put=(id,s)=>{el(id).textContent=s}
const reasons={
 fits:'Three distinct nodes cover the full term and the stated power allowance meets the assumed load.',
 operator:'This example requires an offer from the owner or operator.',
 hardware:'The requirement is three dedicated B300 nodes with eight GPUs each.',
 inventory:'All three nodes must cover every second of the requested period.',
 price:'The quoted rate differs from the approved rate. Even a small change needs a new review.',
 expired:'The quote is no longer valid. Ask the operator to refresh it.',
 stale:'The inventory is over five minutes old. Check the calendar again.',
 region:'This buyer requires US capacity. Change to January to see how a preference works.',
 power:'The stated power budget falls below the 39,600 W test load.',
 duplicate:'Two rows name the same machine. It can be counted only once.',
 identity:'The supplier or offer changed.',invalid:'Required evidence is missing or invalid.'
}
const outcomes={
  balanced:'The last node provided 45 minutes. Its 15 unused credits went back to the buyer.',
  credit:'The total still balances. One node was shorted a credit and another received one too many.',
  missing:'A node report is missing. There is no basis to assume zero service or full service.',
  hold:'One row belongs to a different reservation. It cannot support this claim.',
  time:'One reading starts an hour late. It cannot support the first hour.',
  return:'The provider earned 165 credits. The remaining 15 are missing from the return.'
}
async function load(file){
  const res=await fetch('/supply/'+file,{credentials:'omit'})
  if(!res.ok)throw Error('Missing data')
  return file.endsWith('wasm')?WebAssembly.compile(await res.arrayBuffer()):res.json()
}

async function init(){
  const [pilot,gate,meter]=await Promise.all(['pilot.json','gate.wasm','delivery.wasm'].map(load))
  let packet
  function draw(){
    const profile=el('profile').value
    packet=review(pilot,gate,meter,profile,el('change').value,el('audit').value)
    const {offer,policy,result}=packet
    const fit=result.verdict==='candidate'
    put('decision',fit?'Candidate for review':'Hold for review')
    put('checkLabel','Simulated offer · '+(fit?'Conditions met':'Check required'))
    put('explanation',reasons[result.reason])
    put('warning',result.region_warning?'US capacity is preferred. The location needs buyer review.':
      result.fabric_warning?'InfiniBand is preferred. Confirm networking with the buyer.':
      fit?'This comparison cannot confirm operator control or reserve the nodes.':'No receipt carries over to these terms.')
    el('source').href=pilot.profiles.find(p=>p.profile===profile).lead
    const seen=new Set()
    el('rack').replaceChildren(...offer.nodes.map((node,i)=>{
      const item=document.createElement('div')
      const label=seen.has(node.id)?'repeat':node.busy?'busy':node.end<policy.need_end?'short':'free'
      seen.add(node.id)
      if(label!=='free')item.className='off'
      item.append('Node '+(i+1))
      for(let j=0;j<8;j++)item.append(document.createElement('i'))
      const status=document.createElement('span');status.textContent=label;item.append(status)
      return item
    }))
    put('available',result.available+' / 3')
    put('power',offer.power_w.toLocaleString('en-US')+' W')
    put('rate','$'+(offer.price_mills/1000).toFixed(3))
    el('linked').hidden=!packet.local_test
    el('unbound').hidden=!!packet.local_test
    if(!packet.local_test)return
    const {race,retry}=packet.local_test
    put('candidates',race.stale_screen_candidates)
    put('accepted',race.accepted)
    put('duplicates',retry.holds-1)
    const {report,first_hour}=packet
    put('verdict',({matches:'Matches',conflict:'Conflict',unknown:'Insufficient evidence'})[first_hour.verdict]+' · First hour')
    el('rows').replaceChildren(...report.rows.map(r=>{
      const tr=document.createElement('tr')
      for(const v of [r.id,r.minutes,r.credited]){
        const td=document.createElement('td');td.textContent=v;tr.append(td)
      }
      return tr
    }))
    put('sum',report.rows.reduce((n,r)=>n+r.credited,0)+' reported + '+report.returned+' returned / 180')
    put('explain',outcomes[first_hour.reason]??'These records cannot be reconciled.')
  }
  function reset(){
    el('profile').value='feb';el('change').value='original';el('audit').value='original';draw()
  }
  el('reset').onclick=el('restore').onclick=reset
  for (const id of ['profile','change','audit']) el(id).onchange=()=>{
    if(id!=='audit')el('audit').value='original'
    draw()
  }
  el('save').onclick=()=>{
    const a=document.createElement('a')
    a.href=URL.createObjectURL(new Blob([JSON.stringify(packet,null,2)+'\n'],{type:'application/json'}))
    a.download='latchscribe-supply-review.json';a.click()
    setTimeout(()=>URL.revokeObjectURL(a.href),1000)
  }
  reset()
  el('loading').hidden=true
  el('demo').hidden=false
}
init().catch(()=>put('loading','Unable to load the checks. Try a current browser with WebAssembly or use the offline guide.'))
