// Offline calculator for a supplier's own bounded run. No network or control path.
import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {createHash} from 'node:crypto'

const positive=n=>Number.isSafeInteger(n)&&n>0
const text=s=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=256
function expect(ok,message){if(!ok)throw Error(message)}
export function scoreBatch(input){
  const {workload,unit,meter,manifest,attempts}=input
  expect(text(workload)&&text(unit),'Identify one workload and work unit')
  expect(text(meter?.boundary)&&positive(meter.duration_ms),'Describe meter scope and interval')
  expect(Number.isSafeInteger(meter.start_mWh)&&meter.start_mWh>=0&&positive(meter.end_mWh)&&
    meter.end_mWh>meter.start_mWh,'Use increasing cumulative integer milliwatt-hours')
  const consumed=meter.end_mWh-meter.start_mWh
  expect(Array.isArray(manifest)&&manifest.length>0&&Array.isArray(attempts),'Missing jobs or attempts')
  const jobs=new Map()
  for(const j of manifest){
    expect(text(j.id)&&!jobs.has(j.id)&&text(j.expected),'Invalid or duplicate job')
    expect(positive(j.deadline_ms)&&j.deadline_ms<=meter.duration_ms,'Deadline outside meter interval')
    jobs.set(j.id,{...j,seen:0,replies:[]})
  }
  const ids=new Set()
  let lost=0,failed=0
  for(const a of attempts){
    const j=jobs.get(a.job)
    expect(j&&text(a.id)&&!ids.has(a.id),'Unknown job or duplicate attempt')
    ids.add(a.id)
    expect(positive(a.end_ms)&&a.end_ms<=meter.duration_ms,'Attempt outside meter interval')
    expect(['lost','failed','returned'].includes(a.state),'Unknown attempt state')
    j.seen++
    if(a.state==='returned'){
      expect(text(a.output),'Missing result')
      j.replies.push(a)
    }else{
      expect(a.output===undefined,'Only a returned response can report an output')
      if(a.state==='lost')lost++
      else failed++
    }
  }
  const counted={correct:0,wrong:0,conflicting:0,late:0,missing:0}
  let repeated=0
  for(const j of jobs.values()){
    repeated+=Math.max(0,j.seen-1)
    if(!j.replies.length)counted.missing++
    else if(new Set(j.replies.map(a=>a.output)).size!==1)counted.conflicting++
    else if(j.replies.every(a=>a.end_ms>j.deadline_ms))counted.late++
    else if(j.replies[0].output!==j.expected)counted.wrong++
    else counted.correct++
  }
  return {schema:'latchscribe.metered-batch/v1',workload,unit,boundary:meter.boundary,duration_ms:meter.duration_ms,
    evidence:'Operator-supplied inputs. Meter, manifest, task value and log completeness are unverified.',
    jobs:jobs.size,attempts:ids.size,repeated_attempts:repeated,lost,failed,...counted,
    kwh:consumed/1000000,correct_per_kwh:counted.correct*1000000/consumed,
    joules_per_correct:counted.correct?consumed*3.6/counted.correct:null,
    check_all_jobs:counted.correct===jobs.size?'matched':'review'}
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try{
    const bytes=readFileSync(0)
    const report=scoreBatch(JSON.parse(bytes))
    report.input_sha256=createHash('sha256').update(bytes).digest('hex')
    console.log(JSON.stringify(report,null,2))
  }catch(error){
    console.error(error instanceof SyntaxError?'Invalid JSON':error.message)
    process.exitCode=1
  }
}
