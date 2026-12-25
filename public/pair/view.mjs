import {score} from './score.mjs'

const el=id=>document.getElementById(id)
const fmt=n=>n===null?'—':n.toLocaleString('en-US',{maximumFractionDigits:2})
const say=s=>{el('status').textContent=s}
const field=(id,multiplier)=>{
  const input=el(id)
  if(input.validity.badInput || !input.validity.valid) throw Error('Check the numbers and units in the highlighted fields.')
  if(!input.value) return null
  const n=Math.round(input.valueAsNumber*multiplier)
  if(!Number.isSafeInteger(n)) throw Error('Reading is too large.')
  return n
}
function element(parent,tag,text,cls=''){
  const node=document.createElement(tag)
  node.textContent=text
  node.className=cls
  parent.append(node)
  return node
}
let worker=null, busy=false, ready=false, current=null, others=[], opening=null, quote=null, mode
let serial=0
const inputs=['price','start','step']
function render(){
  const report=el('report')
  report.replaceChildren()
  const cards=element(report,'div','','cards')
  for(const entry of [...(current?[{name:'My result',data:current}]:[]),...others]){
    const card=element(cards,'article','')
    element(card,'h3',entry.name)
    if(entry.error){element(card,'p',entry.error,'bad');continue}
    const {data}=entry,s=score(data)
    const stat=(label,value)=>{
      const row=element(card,'div','','stat')
      element(row,'span',label)
      element(row,'b',value)
    }
    stat(data.mode==='check'?'Correct out of 100':'Correct in 15 minutes',fmt(s.accepted))
    stat('Errors',fmt(s.wrong))
    stat('False closures',fmt(s.false_closes))
    if(data.mode==='trial'){
      stat('Batches past cutoff',fmt(s.late_batches))
      stat('Checks per second',fmt(s.per_second))
      stat('Simulated price',data.price_cents===null?'—':'$'+(data.price_cents/100).toFixed(2))
      stat('Checks per simulated $',fmt(s.per_usd))
      stat('Wall kWh',s.kwh===null?'—':s.kwh.toFixed(6))
      stat('Checks per kWh',fmt(s.per_kwh))
      element(card,'p','Correct by round · '+s.by_window.map(fmt).join(' / '),'note')
      if(s.meter_reason)element(card,'p',s.meter_reason,'note')
    }
    if(s.wrong)element(card,'p','Review the disagreement before comparing costs or energy.','bad')
  }
}
function controls(){
  el('cancel').hidden=!busy
  el('check').disabled=busy
  el('startRun').disabled=busy||!ready
  el('save').disabled=busy||!current
  for(const id of inputs) el(id).disabled=busy||current?.mode==='trial'
  el('finish').hidden=busy||current?.mode!=='trial'
}
function stop(msg){
  worker?.terminate()
  worker=null
  busy=ready=false
  current=null
  el('stage').textContent='Run stopped'
  el('total').textContent='—'
  el('detail').textContent='No score recorded.'
  el('progress').hidden=true
  el('hint').textContent='Run the quick check again.'
  say(msg)
  controls()
  render()
}
el('cancel').onclick=()=>stop('Stopped. The incomplete run was discarded.')
document.addEventListener('visibilitychange',()=>{
  if(document.hidden&&busy)stop('The tab was hidden. Keep it visible throughout the run.')
})
window.addEventListener('pagehide',()=>{if(busy)stop('Page closed during test.')})
function finished(windows){
  current={version:'pair-1',mode,windows,price_cents:mode==='trial'?quote:null,meter:null}
  const report=score(current)
  busy=false
  ready=mode==='check' && report.wrong===0
  el('progress').hidden=true
  el('total').textContent=fmt(report.accepted)
  el('stage').textContent=mode==='check'?'Correct out of 100':'Correct in 15 minutes'
  el('detail').textContent=mode==='check'&&ready?'50 closures · 50 holds':fmt(report.wrong)+' errors · '+fmt(report.false_closes)+' false closures'
  if(mode==='trial'){
    worker.terminate();worker=null
    el('end').value=''
    el('stable').checked=false
    el('meterStatus').textContent='No readings applied. Save as-is if you have no meter.'
    el('hint').textContent='Save your result before starting over.'
    say('Done. Record the final meter and battery readings now.')
    el('warning').textContent='Done · Take the closing reading now.'
  }else{
    say(ready?'Passed. You can save this check or start the timed trial.':'The answers disagree. Review the result before proceeding.')
    el('hint').textContent=ready?'Ready when both computers pass.':'First pass all 100 checks.'
  }
  controls()
  render()
}
function begin(which){
  if(busy || document.hidden || (which==='trial'&&!ready))return
  if(which==='trial'){
    try{
      quote=field('price',100)
      const start=field('start',1000), step=field('step',1000)
      if((start===null)!==(step===null))throw Error('Enter both the opening reading and meter step, or leave both blank.')
      opening=start===null?null:{start_mwh:start,step_mwh:step}
    }catch(err){el('hint').textContent=err.message;return}
  }
  mode=which
  busy=true
  current=null
  el('stage').textContent=mode==='check'?'Checking':'Time remaining'
  el('total').textContent=mode==='check'?'…':'15:00'
  el('detail').textContent='Running on this computer'
  el('warning').textContent=''
  el('progress').value=0
  el('progress').hidden=mode==='check'
  say('Keep the tab visible. Use Stop to discard this run.')
  el('hint').textContent='Test in progress.'
  render()
  controls()
  try{
    if(!worker)worker=new Worker('./worker.mjs',{type:'module'})
    worker.onerror=()=>stop('Unable to run the local test. Check browser support for WebAssembly and workers.')
    worker.onmessage=({data})=>{
      if(!busy)return
      if(data.error)return stop(data.error)
      if(data.windows){
        try{finished(data.windows)}catch(err){stop(err.message)}
        return
      }
      const seconds=Math.ceil((900000-data.elapsed)/1000)
      el('total').textContent=Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0')
      el('detail').textContent='Round '+(1+Math.floor(data.elapsed/300000))+' of 3 · '+fmt(data.count)+' batches'
      el('progress').value=data.elapsed/1000
    }
    worker.postMessage(which)
  }catch(err){stop(err.message)}
}
el('check').onclick=()=>begin('check')
el('startRun').onclick=()=>begin('trial')
function clearMeter(){
  if(current?.mode!=='trial')return
  current.meter=null
  el('meterStatus').textContent='Apply readings before saving to include them.'
  render()
}
el('end').oninput=clearMeter
el('stable').onchange=clearMeter
el('apply').onclick=()=>{
  try{
    if(!opening)throw Error('Opening readings were blank. This file can show throughput only or a simulated price.')
    const end_mwh=field('end',1000)
    if(end_mwh===null)throw Error('Enter the final cumulative Wh reading.')
    const next={...current,meter:{...opening,end_mwh,stable:el('stable').checked}}
    const r=score(next)
    current=next
    el('meterStatus').textContent=r.meter_reason||'Recorded '+r.kwh.toFixed(6)+' kWh from your meter entries.'
    render()
  }catch(err){el('meterStatus').textContent=err.message}
}
el('save').onclick=()=>{
  if(!current)return
  const link=document.createElement('a')
  const url=URL.createObjectURL(new Blob([JSON.stringify(current,null,2)+'\n'],{type:'application/json'}))
  link.href=url
  link.download='pair-1-'+current.mode+'.json'
  link.click()
  setTimeout(()=>URL.revokeObjectURL(url),1000)
}
el('read').onchange=async e=>{
  const files=[...e.target.files], my=++serial
  if(files.length>2){others=[{name:'Choose two files',error:'Select at most two files together.'}];render();return}
  const list=[]
  for(const file of files){
    try{
      if(file.size>16000000)throw Error('File exceeds 16 MB.')
      const data=JSON.parse(await file.text())
      score(data)
      list.push({name:file.name,data})
    }catch(err){list.push({name:file.name,error:err instanceof SyntaxError?'Invalid JSON file.':err.message})}
  }
  if(my===serial){others=list;render()}
}
