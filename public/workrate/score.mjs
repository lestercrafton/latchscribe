// Shared by the offline replay and the browser. A correct HOLD is a review,
// never a delivery or settlement. Include every consumed slot in the energy.
export const methods=['model','plain','blood','review']
const orders=[
 ['model','blood','review','plain'],['blood','plain','model','review'],
 ['plain','review','blood','model'],['review','model','plain','blood']
]
const labels={'CPU Energy':'mJ','GPU Energy':'nJ',DRAM0:'mJ',ANE0:'mJ'}
function requireThat(ok,msg) {if (!ok) throw Error(msg)}
const int=n=>Number.isSafeInteger(n)&&n>=0
export function expectedSchedule(ids) {
  const slots=[]
  for(const turn of [1,2]) {
    const add=(path,id,event)=>slots.push({turn,path,id,event})
    const idle=()=>{for(let n=0;n<3;n++)add('idle',null,'idle')}
    const order=a=>turn===1?a:a.slice().reverse()
    idle()
    for(const g of order([0,1,2,3]))for(const path of order(orders[g])) {
      for(const i of order([3*g,3*g+1,3*g+2])){
        if([2,9].includes(i)){add(path,ids[i],'lost');add(path,ids[i],'retry')}
        else add(path,ids[i],'direct')
      }
    }
    idle()
  }
  return slots
}

export function inspect(rows,key) {
  const ids=key.map(k=>k.id)
  requireThat(ids.length===12 && ids.every(id=>int(id)&&id>0) && new Set(ids).size===12,'Need twelve distinct IDs')
  requireThat(key.filter(k=>k.call==='C').length===6 && key.filter(k=>k.call==='H').length===6,'Check answer key')
  const expected=new Map(key.map(k=>[k.id,k.call]))
  const plan=expectedSchedule(ids)
  requireThat(rows.length===plan.length,'Unexpected number of attempts')
  const out=rows.map((r,i)=>{
    requireThat(Object.keys(plan[i]).every(k=>r[k]===plan[i][k]),'Unexpected slot '+i)
    const {path,event,channels,id}=r
    requireThat(int(r.elapsed_us) && r.elapsed_us>=1499000 && int(r.service_us) && r.service_us<=r.elapsed_us,'Invalid time')
    requireThat(channels && Object.keys(channels).length===4,'Check channel count')
    let nanojoules=0
    for(const [name,unit] of Object.entries(labels)){
      const [n,u]=channels[name]||[]
      requireThat(int(n)&&unit===u,'Bad channel '+name)
      nanojoules+=n*(unit==='mJ'?1000000:1)
    }
    requireThat(nanojoules>0 && int(nanojoules),'Invalid energy')
    if(path==='idle'){
      requireThat(r.call===undefined&&r.opinion===undefined,'Idle decision')
      return {...r,nanojoules,state:'idle'}
    }
    const consult=path==='model'||(path==='review'&&r.call==='H')
    const valid=v=>v==='C'||v==='H'
    requireThat(valid(r.call)||(path==='model'&&r.call==='invalid'),'Bad output')
    requireThat(consult?(valid(r.opinion)||r.opinion==='invalid'):r.opinion===undefined,'Wrong model routing')
    if(path==='model')requireThat(r.call===r.opinion,'Missing primary output')
    const answer=expected.get(id)
    const state=event==='lost'?'lost':r.service_us>1500000?'late':
      !valid(r.call)?'invalid':r.call===answer?(answer==='C'?'close':'hold'):
      r.call==='C'?'false_close':'false_hold'
    // Also surface late false-close outputs as a separate safety signal.
    return {...r,nanojoules,state,expected:answer,consult,
      unsafeOutput:r.call==='C'&&answer==='H',
      disagreed:path==='review'&&consult&&r.opinion==='C'}
  })
  for (const name of ['CPU Energy','GPU Energy','DRAM0']) {
    requireThat(out.some(r=>r.channels[name][0]>0),'Inactive energy channel')
  }
  return out
}

const rounded=(n,k=6)=>Number(n.toFixed(k))
export function aggregate(events,path,pass=0) {
  const slots=events.filter(r=>r.path===path&&(!pass||r.turn===pass))
  requireThat(slots.length>0,'Empty selection')
  const count=fn=>slots.filter(fn).length
  const num=state=>count(r=>r.state===state)
  const energyNJ=slots.reduce((a,r)=>a+r.nanojoules,0)
  requireThat(int(energyNJ)&&energyNJ>0,'Energy overflow')
  const joules=energyNJ/1e9
  const seconds=slots.reduce((a,r)=>a+r.elapsed_us,0)/1e6
  const base={path,pass,slots:slots.length,elapsed_s:rounded(seconds),joules:rounded(joules,9),watts:rounded(joules/seconds)}
  if(path==='idle')return base
  const useful=num('close')+num('hold')
  const unsafe=count(r=>r.unsafeOutput)
  const jobs=slots.length-num('lost')
  const eligible=unsafe===0&&useful===jobs
  return {...base,jobs,unique_cases:new Set(slots.map(r=>r.id)).size,
    lost:num('lost'),retries:count(r=>r.event==='retry'),calls:count(r=>r.consult),
    second_opinion_disagreements:count(r=>r.disagreed),invalid_opinions:count(r=>r.opinion==='invalid'),
    correct_closes:num('close'),correct_holds:num('hold'),late:num('late'),invalid:num('invalid'),
    false_closes:num('false_close'),false_holds:num('false_hold'),unsafe_outputs_including_losses:unsafe,
    useful,all_correct_no_unsafe_output:eligible,
    joules_per_correct:useful?rounded(joules/useful):null,
    correct_per_kwh:rounded(useful*3600000/joules,1)}
}

export function scores(rows,key){
  const data=inspect(rows,key)
  return [0,1,2].map(pass=>({pass,methods:methods.map(path=>aggregate(data,path,pass)),idle:aggregate(data,'idle',pass)}))
}
