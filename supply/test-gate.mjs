// node supply/test-gate.mjs compares local Blood WASM against the reference.
// --oracle-only checks the hand-written expectations without a compiled module.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runBlood} from '../public/power/run.mjs'

const oracleOnly = process.argv[2] === '--oracle-only'
assert.equal(process.argv.length, oracleOnly ? 3 : 2, 'Only --oracle-only is supported')
const module = oracleOnly ? null : new WebAssembly.Module(
  readFileSync(new URL('../public/supply/gate.wasm',import.meta.url)))

// Generate only integers that JSON can carry exactly through JavaScript.
const uint = n => Number.isSafeInteger(n) && n >= 0
const bool = x => typeof x === 'boolean'
const text = x => typeof x === 'string'
const shape = (x, fields) => x !== null && typeof x === 'object' && !Array.isArray(x)
  && Object.keys(x).length === Object.keys(fields).length
  && Object.entries(fields).every(([name, test]) => Object.hasOwn(x,name) && test(x[name]))
const node = x => shape(x,{id:text,start:uint,end:uint,busy:bool})
const fields = {
  us_required:bool, need_start:uint, need_end:uint, now:uint, observed:uint,
  expires:uint, direct:bool, dedicated:bool, region:text, infiniband:bool,
  gpu:text, gpus_per_node:uint, power_w:uint, load_w:uint, price_mills:uint,
  approved_mills:uint, nodes:xs => Array.isArray(xs) && xs.every(node)
}
function decision(reason,available=0,region_warning=false,fabric_warning=false) {
  return {verdict:reason==='fits'?'candidate':'hold',reason,available,region_warning,fabric_warning}
}
function reference(x) {
  if (!shape(x,fields)) return decision('invalid')
  const {need_start:a,need_end:b,now,observed,nodes} = x
  const answer = (why,n=0) => decision(why,n,x.region==='OTHER' && !x.us_required,!x.infiniband)
  if (!now || a<=now || b<=a || !x.expires || !observed || observed>now ||
      !['US','OTHER'].includes(x.region) || nodes.length>32 ||
      nodes.some(n => !/^[A-Za-z0-9_-]{1,64}$/.test(n.id) || !n.start || n.end<=n.start))
    return answer('invalid')

  // Group by identity first. A single row must cover the entire request.
  const ids = [...new Set(nodes.map(n => n.id))]
  const count = ids.filter(id => nodes.some(n =>
    n.id===id && !n.busy && n.start<=a && n.end>=b)).length
  const rules = [
    [x.expires<=now,'expired'], [now-observed>300,'stale'], [!x.direct,'operator'],
    [x.gpu!=='B300' || x.gpus_per_node!==8 || !x.dedicated,'hardware'],
    [x.us_required && x.region!=='US','region'],
    [!x.price_mills || x.approved_mills!==x.price_mills,'price'],
    [ids.length!==nodes.length,'duplicate'], [count<3,'inventory'],
    [!x.load_w || x.power_w<x.load_w,'power'], [true,'fits']
  ]
  return answer(rules.find(([fails])=>fails)[1],count)
}

const seed = 1225
let state = seed
const random = n => {
  state = (Math.imul(state,1664525) + 1013904223) >>> 0
  return Math.floor(state * n / 4294967296)
}
const pick = xs => xs[random(xs.length)]
const row = (id,start=1200,end=1800,busy=false) => ({id,start,end,busy})
const full = [row('A'),row('a'),row('rack_3-')]
const base = {us_required:false, need_start:1200, need_end:1800, now:1000,
  observed:700, expires:1001, direct:true, dedicated:true, region:'US', infiniband:true,
  gpu:'B300', gpus_per_node:8, power_w:30000, load_w:30000, price_mills:9000,
  approved_mills:9000, nodes:full}
const warnings = {region:'OTHER',infiniband:false}
let checked = 0
const counts = new Map()
function check(input,expected) {
  const actual = reference(input)
  try {
    if (expected) assert.deepEqual(actual,expected)
    if (module) assert.deepEqual(runBlood(module,input), actual)
  } catch (error) {
    console.error('First difference', {seed,index:checked,input})
    throw error
  }
  counts.set(actual.reason,(counts.get(actual.reason)||0)+1)
  checked++
}

const fixed = (patch,why,count=3,r=false,f=false) =>
  check({...base,...patch},decision(why,count,r,f))
fixed({},'fits')
fixed(warnings,'fits',3,true,true)
fixed({observed:699,direct:false},'stale')
fixed({expires:1000,observed:699},'expired')
fixed({direct:false,dedicated:false},'operator')
fixed({gpu:'b300',region:'OTHER',us_required:true},'hardware')
fixed({gpus_per_node:7},'hardware')
fixed({dedicated:false},'hardware')
fixed({...warnings,us_required:true,price_mills:0},'region',3,false,true)
fixed({price_mills:0,approved_mills:0},'price')
fixed({price_mills:9001,nodes:[...full,full[0]]},'price')
fixed({nodes:[...full,row('A',1200,1800,true)]},'duplicate')
fixed({nodes:[row('A',900,1100),...full]},'duplicate')
fixed({nodes:[row('A',1200,1500),row('A',1500,1800),full[1],full[2]]},'duplicate',2)
fixed({nodes:[...full.slice(1),row('x',1201),row('y',1200,1799)],power_w:0},'inventory',2)
fixed({nodes:[row('p',100,1200),row('q',1800,1900),row('r',1200,1800,true)]},'inventory',0)
fixed({nodes:[]},'inventory',0)
fixed({load_w:0},'power')
fixed({power_w:29999},'power')
fixed({nodes:[row('a'.repeat(64)),row('__proto__'),row('constructor')]},'fits')
fixed({nodes:Array.from({length:32},(_,i)=>row(String(i)))},'fits',32)
for (const patch of [{now:0},{need_start:0},{need_start:1000},{need_end:1200},
  {observed:0},{observed:1001},{expires:0},{nodes:Array(33).fill(full[0])},
  ...['','A.B','é','x'.repeat(65),'A\n'].map(id=>({nodes:[row(id)]})),
  {nodes:[row('A',0)]},{nodes:[row('A',200,200)]}])
  fixed({...warnings,...patch},'invalid',0,true,true)
fixed({region:'unknown',infiniband:false},'invalid',0,false,true)
// runBlood serializes undefined as the invalid text "undefined" plus LF.
for (const raw of [undefined,null,{}, {...base,...warnings,observed:-1},
  {...base,...warnings,load_w:'1'}, {...base,...warnings,nodes:[{id:'a'}]},
  {...base,...warnings,price_mills:undefined}, {...base,...warnings,extra:true},
  {...base,...warnings,nodes:[{...full[0],extra:true}]}])
  check(raw,decision('invalid'))

const targeted = checked
const generated = 5000
for (let i=0; i<generated; i++) {
  const now = 1000+random(2000000000), a = now+1+random(1800), b = a+1+random(3600)
  const nodes = Array.from({length:random(10)},(_,j) => row(
    j && random(9)===0 ? '0' : String(j),
    a+pick([-3600,-1,0,0,0,0,1]), b+pick([-1,0,0,0,1,3600]), random(6)===0))
  const load = 1+random(1000000), price = 1+random(50000)
  const offer = {...base,now,need_start:a,need_end:b,nodes,
    observed:now-pick([0,1,60,120,299,300,300,301]),expires:now+pick([0,1,30,60,90,120,300,3600]),
    direct:random(9)!==0,dedicated:random(12)!==0,gpus_per_node:random(12)?8:4,
    gpu:random(12)?'B300':'B200',region:random(3)?'US':'OTHER',
    us_required:!!random(2),infiniband:!!random(2),load_w:load,
    power_w:load+pick([-1,0,0,1,100]),approved_mills:price,
    price_mills:random(7)?price:price+1}
  check(offer)
}
assert.equal(counts.size,11)
console.log({mode:module?'Blood WASM vs JS':'JS oracle only',seed,targeted,generated,
  total:checked, reasons:Object.fromEntries(counts)})
