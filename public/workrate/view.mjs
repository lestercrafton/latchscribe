import {inspect,aggregate,methods,scores} from './score.mjs'
const $=id=>document.getElementById(id)
const put=(id,val)=>$(id).textContent=val
const nice=n=>Number(n).toLocaleString('en-US',{maximumFractionDigits:0})
const fixed=n=>n==null?'—':n.toFixed(2)
const names={model:'Local model',plain:'Plain JavaScript',blood:'Blood rule',review:'Blood + second read'}
const choice={C:'Close',H:'Hold',invalid:'Invalid'}
const metrics={correct_per_kwh:['Correct reviews per kWh','higher is better'],joules_per_correct:['Joules per correct review','lower is better'],watts:['Average watts','lower is better']}
const format=(n,unit)=>n==null?'—':unit==='correct_per_kwh'?nice(n):fixed(n)+(unit==='watts'?' W':' J')
let pass=0,path='blood',events,key
function calculate(){
 const [n,c,k]=['n','ok','kwh'].map(id=>$(id).valueAsNumber)
 if(!Number.isSafeInteger(n)||n<1||!Number.isSafeInteger(c)||c<0||c>n||!Number.isFinite(k)||k<=0||!Number.isFinite(n/k)||!Number.isFinite(k*3.6e6)){
   put('calc','Enter whole job counts, at most one credit per job and a positive energy reading.');return
 }
 const rate=(c/k).toLocaleString('en-US',{maximumSignificantDigits:6})
 put('calc',rate+' correct results per kWh · '+(c/n*100).toFixed(1)+'% correct on time'+(c?' · '+(k*3.6e6/c).toLocaleString('en-US',{maximumSignificantDigits:5})+' J per correct result':''))
}
for(const id of ['n','ok','kwh']) $(id).oninput=calculate
$('reset').onclick=()=>{for(const id of ['n','ok','kwh'])$(id).value=$(id).defaultValue;calculate()}
calculate()
function decisions(){
 const tr=key.map(k=>{
   const row=document.createElement('tr')
   const btn=document.createElement('button')
   btn.textContent='#'+k.id
   btn.onclick=()=>put('reason','#'+k.id+' · '+choice[k.call]+' · '+k.why)
   row.insertCell().append(btn)
   row.insertCell().textContent=choice[k.call]
   for(const p of methods){
     const list=events.filter(r=>r.id===k.id&&r.path===p&&r.event!=='lost'&&(!pass||r.turn===pass))
     const td=row.insertCell()
     td.textContent=list.map(r=>r.state==='late'?'Late':choice[r.call]).join(' / ')
     if(list.some(r=>!['close','hold'].includes(r.state)))td.className='bad'
   }
   return row
 })
 $('jobs').replaceChildren(...tr)
}
function render(focus=false){
 const data=methods.map(p=>aggregate(events,p,pass))
 const idle=aggregate(events,'idle',pass)
 const unit=$('unit').value
 put('axis',metrics[unit].join(' · '))
 const max=Math.max(...data.map(x=>x[unit]))||1
 $('bars').replaceChildren(...data.map(d=>{
   const btn=document.createElement('button')
   btn.className='bar'+(d.all_correct_no_unsafe_output?'':' caution')
   btn.setAttribute('aria-pressed',String(d.path===path))
   const issues=d.unsafe_outputs_including_losses?' · '+d.unsafe_outputs_including_losses+' false approvals':''
   btn.innerHTML='<span class="line"><span>'+names[d.path]+'</span><b>'+format(d[unit],unit)+'</b></span>'+
     '<span class="track"><i style="width:'+100*d[unit]/max+'%"></i></span>'+
     '<span class="sub">'+d.useful+'/'+d.jobs+' correct · '+d.calls+' model calls'+issues+'</span>'
   btn.onclick=()=>{path=d.path;render(true)}
   return btn
 }))
 if(focus)$('bars').querySelector('[aria-pressed=true]').focus({preventScroll:true})
 const cur=data.find(d=>d.path===path)
 put('chosen',names[path]);put('rate',nice(cur.correct_per_kwh))
 put('correct',cur.useful+' / '+cur.jobs);put('unsafe',cur.false_closes)
 put('falseHold',cur.false_holds);put('used',fixed(cur.joules)+' J')
 put('calls',cur.calls);put('each',fixed(cur.joules_per_correct)+' J')
 const notice=cur.unsafe_outputs_including_losses?'Review required. A false close can let an invalid contract through.':cur.all_correct_no_unsafe_output?'Every review matched the key on time.':'Some jobs did not earn credit.'
 put('warning',notice+' '+cur.lost+' lost replies counted toward energy only.')
 put('scope','Select a bar for details. These rates scale measured fractions of a kWh. They include background activity across four Mac components. Idle averaged '+fixed(idle.watts)+' W. We did not measure at the outlet.')
 const [llm,,blood,extra]=data
 put('comparison','Blood returned '+(blood.correct_per_kwh/llm.correct_per_kwh).toFixed(1)+' times as many correct reviews per kWh as the local model. Both rule implementations got every decision right. Their ranking reversed between passes. A second read cost '+extra.calls+' model calls, with '+extra.second_opinion_disagreements+' disagreements. It had no authority to change a decision.')
 document.querySelectorAll('[data-pass]').forEach(b=>b.setAttribute('aria-pressed',String(pass===Number(b.dataset.pass))))
 decisions()
}
async function start(){
 const load=async name=>{
   const r=await fetch('./'+name+'.json',{credentials:'omit'})
   if(!r.ok)throw Error('Missing fixture')
   return r.json()
 }
 const [rows,answers,receipt]=await Promise.all(['samples','key','receipt'].map(load))
 key=answers
 events=inspect(rows,key)
 if(JSON.stringify(scores(rows,key))!==JSON.stringify(receipt.results))throw Error('Result differs')
 for(const btn of document.querySelectorAll('[data-pass]'))btn.onclick=()=>{pass=Number(btn.dataset.pass);render()}
 $('unit').onchange=()=>render()
 render()
 $('message').hidden=true
 $('report').hidden=false
}
start().catch(()=>put('message','The recorded results could not be reproduced. Reload to try again.'))
