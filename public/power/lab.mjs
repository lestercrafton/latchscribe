import { runBlood } from './run.mjs'
const byId = id => document.getElementById(id)
const text = (id,value) => { byId(id).textContent=value }
const time = seconds => new Date(seconds*1000).toISOString().slice(11,16)
const wh = n => (n/60).toLocaleString('en-US',{maximumFractionDigits:2})+' Wh'
const presets = {scene:0,watts:1200,minutes:20,energy:600,deadline:120}
let sites, core, previous

function draw(job,d) {
  const small = byId('plot').clientWidth < 520
  const w = small?360:660, h = small?180:183, margin=11
  const step=(w-2*margin)/job.slots.length
  const x=s=>margin+((s-job.start_s)/300)*step
  const y=watts=>108-watts*82/3000
  let svg='<svg xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Two hours of simulated power and computer availability in five-minute steps. Details in the input below." viewBox="0 0 '+w+' '+h+'">'
  const rect=(left,top,width,height,fill,opacity=1) => {
    svg+='<rect x="'+left+'" y="'+top+'" width="'+width+'" height="'+height+'" rx="2" fill="'+fill+'" opacity="'+opacity+'"/>'
  }
  const label=(left,top,s,anchor='start',color='#d7e9e0')=>{
    svg+='<text x="'+left+'" y="'+top+'" text-anchor="'+anchor+'" fill="'+color+'" font-size="'+(small?11:13)+'">'+s+'</text>'
  }
  const stop=x(job.deadline_s)
  const stale=d.status==='stale'
  label(margin,14,stale?'Old readings': 'Available power')
  label(w-margin,14,job.watts.toLocaleString('en-US')+' W required','end')
  for (let i=0; i<job.slots.length; i++){
    const slot=job.slots[i], left=margin+i*step, opacity=(left >= stop || stale)?0.24:1
    const b=Math.min(slot.battery_w,slot.headroom_w)
    const solar=Math.min(slot.solar_w,slot.headroom_w)
    rect(left+1,26,step-2,82,'#ffffff',.045)
    if (slot.known) {
      if (solar) rect(left+1,y(solar),step-2,108-y(solar),'#ffc766',opacity)
      if (b) rect(left+1,y(b),step-2,108-y(b),'#86bae4',opacity)
    } else label(left+step/2,81,'?','middle')
    const chosen=d.best_s && left>=x(d.best_s)-0.001 && left<x(d.best_s+Math.ceil(job.minutes/5)*300)-0.001
    rect(left+1,130,step-2,10,chosen?'#a7f0cf':!slot.known?'#82958e':slot.free?'#547a6e':'#e99483',opacity)
    if(!slot.free) label(left+step/2,139,'×','middle','#193632')
  }
  const lineY=y(job.watts)
  svg+='<path d="M '+margin+' '+lineY+' H '+(w-margin)+'" stroke="white" stroke-width="1.6" stroke-dasharray="4 4"/>'
  label(margin,124,'Computer'+(job.slots.some(s=>!s.free)?'   × booked':''))
  label(w-margin,124,'Due '+time(job.deadline_s),'end')
  if (d.best_s) rect(x(d.best_s)+1,144,step*Math.ceil(job.minutes/5)-2,3,'#a7f0cf')
  rect(stop-1,24,2,85,'white')
  for(let i=0;i<5;i++) label(margin+step*i*6,165,time(job.start_s+i*1800),i===0?'start':i===4?'end':'middle')
  byId('plot').innerHTML=svg+'</svg>'
}

function download(id,data) {
  const link = byId(id)
  if (link.href.startsWith('blob:')) URL.revokeObjectURL(link.href)
  link.href = URL.createObjectURL(new Blob([JSON.stringify(data)+'\n'],{type:'application/json'}))
}
function render() {
  const choices = Object.fromEntries(Object.keys(presets).map(k=>[k,Number(byId(k).value)]))
  const {scene,watts,minutes,energy,deadline}=choices
  const {name,...site}=sites[scene]
  const job={...site,watts,minutes,battery_wh:energy,deadline_s:site.start_s+deadline*60}
  for(const [id,val] of Object.entries({watts:watts.toLocaleString('en-US')+' W',minutes:minutes+' min',energy:energy+' Wh',deadline:time(job.deadline_s)+' UTC'})){
    text(id+'Label',val)
    byId(id).setAttribute('aria-valuetext',val)
  }
  const d = runBlood(core,job)
  previous=[job,d]
  const plan=d.status==='plan', rounded=Math.ceil(minutes/5)*5
  const explanation=rounded===minutes?'':' The '+minutes+'-minute run needs '+rounded+' minutes of room.'
  byId('badge').classList.toggle('warn',!plan)
  text('badge',plan?'Suggested window  /  UTC':d.status==='stale'?'Hold  /  readings expired':'Hold  /  no complete window')
  text('window',plan?time(d.best_s)+' – '+time(d.best_s+rounded*60):d.status==='stale'?'Refresh the readings':'No time fits this job')
  let why
  if (plan) {
    const delay=(d.best_s-d.first_s)/60
    why=delay?'Wait '+delay+' minutes after '+time(d.first_s)+' to conserve '+wh(d.first_wmin-d.best_wmin)+' of battery energy and still finish by '+time(job.deadline_s)+'.':
      'The earliest available start also uses the least battery energy.'+(d.best_wmin===0?' Spare solar covers this modeled load.':'')
  } else if (d.status==='stale') why='These readings are 301 seconds old. The planner stops after five minutes. Choose another scenario to try a fresh snapshot.'
  else if (deadline<rounded) why='The job needs more time than the deadline allows. Move the deadline later or shorten the job.'
  else if (d.unknown) why='Some readings are missing. No complete, verified window fits. Try a clear morning or a smaller job.'
  else if (d.busy) why='The computer is booked during some candidate windows. Try a later deadline or a shorter job.'
  else if (d.reserve) why='No window fits within the battery budget. Try a shorter job or a sunnier forecast.'
  else why='Available power is too low for this run. Try a lower power setting or a later finish.'
  text('why',why+explanation)
  text('first',plan?wh(d.first_wmin):'—')
  text('best',plan?wh(d.best_wmin):'—')
  text('delta',plan?wh(d.first_wmin-d.best_wmin):'—')
  text('counts',d.status==='stale'?'No windows evaluated.':
    'Starts checked · '+d.feasible+' fit · '+d.busy+' booked · '+d.power+' short on power · '+d.reserve+' over budget · '+d.unknown+' incomplete')
  text('engine','Blood 0.0.21 · Runs in this browser')
  text('raw',JSON.stringify({result:d,input:job},null,2))
  download('download',job)
  download('decision',d)
  draw(job,d)
  if (location.hash !== '#records') history.replaceState(null,'','#'+new URLSearchParams(choices))
}
function apply(params) {
  for (const [key,def] of Object.entries(presets)) {
    const control=byId(key), n=Number(params.get(key))
    control.value=def
    if(params.has(key) && Number.isInteger(n) && (key==='scene' ? !!sites[n] :
       n>=Number(control.min) && n<=Number(control.max) && (n-control.min)%(Number(control.step)||1)===0)) control.value=n
  }
  render()
}
function error() {
  previous=null
  byId('controls').disabled=true
  text('badge','Simulation unavailable')
  text('window','Unable to run Blood')
  text('why','Reload this page with WebAssembly enabled or run the example from the source link.')
  for (const id of ['first','best','delta','plot','counts','raw','engine']) text(id,'')
  for (const id of ['download','decision']) byId(id).removeAttribute('href')
}
try {
  const [response,bytes]=await Promise.all([fetch('/power/cases.json'),fetch('/power/planner.wasm')])
  if(!response.ok || !bytes.ok) throw new Error('Missing demo files')
  sites=(await response.json()).scenes
  core=await WebAssembly.compile(await bytes.arrayBuffer())
  byId('scene').replaceChildren(...sites.map((s,i)=>new Option(s.name,i)))
  byId('controls').disabled=false
  apply(new URLSearchParams(location.hash.slice(1)))
  byId('controls').oninput=()=>{try{render()}catch{error()}}
  byId('reset').onclick=()=>{try{apply(new URLSearchParams())}catch{error()}}
  window.onresize=()=>{if (previous) draw(...previous)}
} catch { error() }

// A separate binary and dataset. Never use historical dispatches as offers.
try {
  const [response,bytes]=await Promise.all([fetch('/power/readings.json'),fetch('/power/review.wasm')])
  if (!response.ok || !bytes.ok) throw new Error('Missing readings')
  const evidence=await response.json()
  const verifier=await WebAssembly.compile(await bytes.arrayBuffer())
  function replay(){
    const choice=byId('record').value, altered=choice==='test'
    const key=altered?'6':choice
    const data={...evidence[key]}
    if (altered) data.restore_ms=data.duration_ms+44325
    const d=runBlood(verifier,data), r=d.replay
    byId('evidence').href='https://aplaceforagents.com/v1/hub/dispatch/'+key
    const amount=x=>(x/1000000).toFixed(6)+' kWh'
    text('verdict',altered?'Simulated change · '+d.verdict:'Record #'+key+' · '+d.verdict)
    text('findings',r?
      'Blood counted '+r.used+' readings and calculated '+amount(r.delivered_ukwh)+' of '+amount(r.reserved_ukwh)+' reserved. The result is “'+r.status+'.” '+
      (altered?'Moving the return to normal from 55 to 44.325 seconds after the window removes one reading. The status stays the same, but the total differs from the public record by '+amount(data.delivered_ukwh-r.delivered_ukwh)+'. The public record is unchanged.':
      'APFA reported '+amount(data.delivered_ukwh)+'.'):
      key==='1'?'The record reports 28% charge. The rule recorded for that event required more than 30%. The later rule in our snapshot uses a different lower limit. Applying it retroactively would miss the reason for this refusal.':
      'The record reports a '+data.soc_pct+'% battery level, below the '+data.min_soc_pct+'% start threshold. The check explains the refusal without asserting an energy delivery.')
  }
  byId('record').disabled=false
  byId('record').onchange=replay
  replay()
} catch {
  byId('record').disabled=true
  text('verdict','Replay unavailable. Use the offline instructions in Method.')
}
