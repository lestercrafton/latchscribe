// Offline only. No credentials and no network requests. The SQLite exercise
// takes no supplier inputs. Only the reviewed example can reach it.
import {readFileSync,openSync,closeSync,fstatSync,readSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {execFileSync} from 'node:child_process'
import {isDeepStrictEqual} from 'node:util'
import {screen,delivery,offerCase,deliveryCase} from '../public/supply/check.mjs'

const asset=n=>readFileSync(new URL('../public/supply/'+n,import.meta.url))
const pilot=JSON.parse(asset('pilot.json'))
const gate=new WebAssembly.Module(asset('gate.wasm'))
const meter=new WebAssembly.Module(asset('delivery.wasm'))
const ensure=x=>{if(!x) throw Error('Unrecognized input')}
function load(name){
  const fd=openSync(name,'r')
  let text
  try {
    const f=fstatSync(fd)
    ensure(f.isFile() && f.size>0 && f.size<=65536)
    const bytes=Buffer.alloc(f.size)
    ensure(readSync(fd,bytes,0,f.size,0)===f.size)
    text=new TextDecoder('utf8',{fatal:true}).decode(bytes)
  } finally {closeSync(fd)}
  const data=JSON.parse(text)
  // The wire format allows plain integer tokens only. Reject duplicate fields,
  // including two differently escaped spellings of the same key.
  const stack=[]
  for(const [t] of text.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}]|-?[0-9]+(?:\.[0-9]+)?(?:[Ee][+-]?[0-9]+)?/g)){
    if(t==='{') stack.push(new Set())
    else if(t==='}') stack.pop()
    else if(t.endsWith(':')){
      const k=JSON.parse(t.slice(0,-1))
      ensure(!stack.at(-1).has(k))
      stack.at(-1).add(k)
    } else if(!t.startsWith('"')) ensure(/^[0-9]+$/.test(t)&&Number.isSafeInteger(Number(t)))
  }
  return data
}

function run(args){
  if(args[0]==='--screen'&&args.length===3){
    const policy=load(args[1]), offer=load(args[2])
    ensure(!Object.hasOwn(policy,'now'))
    const now=Math.floor(Date.now()/1000)
    const result=screen(gate,{...policy,now},offer)
    console.log(JSON.stringify({scope:'local_review_only',as_of:now,authority:false,result}))
    process.exitCode=result.verdict==='candidate'?0:1
    return
  }
  if(args[0]==='--check-export'&&args.length===2){
    const other=load(args[1])
    const {profile,variation,delivery_test}=other.selection
    ensure(isDeepStrictEqual(other,experiment(profile,variation,delivery_test)))
    console.log(JSON.stringify({comparison:'matches',scope:'fixed synthetic inputs and computed results only',authenticity:'unverified'}))
    return
  }
  ensure(!args.length)
  const result=screen(gate,pilot.policy,pilot.offer)
  ensure(result.verdict==='candidate')
  const local=JSON.parse(execFileSync('python3',['-IB',fileURLToPath(new URL('holds.py',import.meta.url))],
    {timeout:30000,encoding:'utf8'}))
  ensure(isDeepStrictEqual(local,pilot.observed_test))
  const checked=delivery(meter,pilot,local.receipt,pilot.report)
  ensure(checked.verdict==='matches')
  console.log(JSON.stringify({scope:pilot.scope,screen:result,local,first_hour:checked},null,2))
}
import {review} from '../public/supply/check.mjs'
function experiment(profile,variation,deliveryTest){
  return review(pilot,gate,meter,profile,variation,deliveryTest)
}
try {run(process.argv.slice(2))}
catch {
  console.error(JSON.stringify({verdict:'hold',reason:'invalid input, mismatched evidence or unavailable replay'}))
  process.exitCode=2
}
