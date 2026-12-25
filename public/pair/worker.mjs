import {jobs,run} from './jobs.mjs'
import {measure} from './measure.mjs'
const clock = ()=>performance.now()
const cases = jobs()
let module
function batch(){
  let result=''
  for(const job of cases) {
    const verdict=run(job,module)
    if(verdict!=='close' && verdict!=='hold') throw Error('Unknown result.')
    result+=verdict==='close'?'C':'H'
  }
  return result
}
onmessage=async({data})=>{
  try{
    if(!module){
      const r=await fetch('../promises/escrow.wasm')
      if(!r.ok) throw Error('Unable to load the rule.')
      module=await WebAssembly.compile(await r.arrayBuffer())
    }
    if(data==='check') postMessage({windows:[{runs:[{answers:batch(),count:1}],late:0}]})
    else if(data==='trial') postMessage({windows:measure({batch,clock,wall:Date.now,progress:s=>postMessage(s)})})
    else throw Error('Choose a run mode.')
  }catch(err){postMessage({error:err.message})}
}
