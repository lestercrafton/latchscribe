// Node 22+ optional offline path. Only the explicit "trial" command runs for 15 minutes.
import {readFileSync} from 'node:fs'
import {jobs,run} from '../public/pair/jobs.mjs'
import {measure} from '../public/pair/measure.mjs'
import {score} from '../public/pair/score.mjs'
const [command,...args]=process.argv.slice(2)
function number(x){
  if(!/^\d+$/.test(x)||!Number.isSafeInteger(Number(x)))throw Error('Use a nonnegative whole number')
  return Number(x)
}
function read(){
  const data=readFileSync(0)
  if(data.length>16000000)throw Error('Receipt too large')
  const receipt=JSON.parse(data)
  score(receipt)
  return receipt
}
function main(){
  if(command==='recount'&&!args.length) return score(read())
  if(command==='meter'&&args.length===4){
    const receipt=read()
    if(receipt.mode!=='trial'||receipt.meter!==null)throw Error('Use an original timed result without meter data')
    if(!['stable','uncertain'].includes(args[3]))throw Error('Specify stable or uncertain')
    receipt.meter={start_mwh:number(args[0]),end_mwh:number(args[1]),step_mwh:number(args[2]),stable:args[3]==='stable'}
    score(receipt)
    return receipt
  }
  const timed=command==='trial'
  if(!(command==='check'&&args.length===0)&&!(timed&&args.length===1))
    throw Error('Use check, trial PRICE_CENTS, meter START_MWH END_MWH STEP_MWH stable|uncertain or recount')
  const price_cents=timed&&args[0]!=='none'?number(args[0]):null
  if(price_cents===0)throw Error('Use a positive simulated price in cents, or none')
  const cases=jobs(), wasm=new WebAssembly.Module(readFileSync(new URL('../public/promises/escrow.wasm',import.meta.url)))
  function batch(){
    let answers=''
    for(const job of cases){
      const decision=run(job,wasm)
      if(!['close','hold'].includes(decision))throw Error('Unexpected decision')
      answers+=decision==='close'?'C':'H'
    }
    return answers
  }
  const result={version:'pair-1',mode:command,windows:[{runs:[{answers:batch(),count:1}],late:0}],price_cents:null,meter:null}
  if(!timed)return result
  if(score({...result,mode:'check'}).wrong)throw Error('Preflight mismatch. Stop for review.')
  console.error('Starting 15 minutes. Keep this computer awake. Ctrl+C discards the run.')
  let next=60000
  result.windows=measure({batch,clock:()=>performance.now(),wall:Date.now,progress:({elapsed})=>{
    if(elapsed>=next){console.error(Math.floor(elapsed/60000)+' min elapsed');next+=60000}
  }})
  console.error('Done. Record the closing meter and battery readings now.')
  result.price_cents=price_cents
  score(result)
  return result
}
try{console.log(JSON.stringify(main(),null,2))}
catch(err){console.error('No result.',err.message); process.exitCode=1}
