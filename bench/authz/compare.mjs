// Compare complete per-request adapter calls in one Node process, without result caching.
import { readFileSync } from 'node:fs'
import { cpuUsage, hrtime } from 'node:process'
import { cpus } from 'node:os'
import { strict as assert } from 'node:assert'
import { cases, extraCases, reference } from './cases.mjs'
import { cedar, casbin } from './peers.mjs'

function blood(typed=false) {
  const m = new WebAssembly.Module(readFileSync(new URL('./policy.wasm', import.meta.url)))
  assert.deepEqual(WebAssembly.Module.imports(m), [])
  const e = new WebAssembly.Instance(m).exports
  e.__wasm_call_ctors?.()
  if (typed) return typedPolicy(e)
  const input = e.blood_alloc(4096, 16) >>> 0
  const output = e.blood_alloc(512, 16) >>> 0
  if (!input || !output) throw Error('Allocation failed')
  const writer = new TextEncoder()
  const reader = new TextDecoder('utf-8', {fatal:true})
  function decide(r) {
    const source = JSON.stringify(r)
    const {read,written} = writer.encodeInto(source, new Uint8Array(e.memory.buffer,input,4096))
    if (read !== source.length) throw Error('Oversized request')
    const n = e.evaluate(input,written,output,512)
    if (!(n > 0 && n <= 512)) throw Error('Blood rejected input or output')
    return JSON.parse(reader.decode(new Uint8Array(e.memory.buffer,output,n)))
  }
  return Object.assign(decide,{version:'0.0.21',mode:'fixed rules, WebAssembly + JSON'})
}

// A second, typed binding for the same Blood rule function. Translate each field
// on every invocation. The symbol table contains only identities, never outcomes.
function typedPolicy(e) {
  const tags = values=>new Map(values.map((v,i)=>[v,i+1]))
  const roles=tags(['Teller','BranchManager','ComplianceOfficer','Auditor'])
  const actions=tags(['bank.account.read','bank.account.create','bank.transaction.create',
                      'bank.transaction.approve','bank.transaction.reject'])
  const scopes=tags(['bank.read','bank.transactions.write','bank.approvals.write'])
  const statuses=tags(['Pending','Approved'])
  const ids=new Map([['',0]])
  function symbol(value) {
    const prior=ids.get(value)
    if (prior !== undefined) return prior
    if (ids.size >= 65536) throw Error('Identity limit for the finite test catalog')
    const index=ids.size
    ids.set(value,index)
    return index
  }
  const reasons=['','Permit','Permit','Permit','MissingScope','TenantMismatch',
    'RoleNotAuthorized','SubjectNotMaker','MakerEqualsChecker','NotPending','UnknownAction']
  function decide(r) {
    if(!Number.isInteger(r.amount) || r.amount<0 || r.amount>0xffffffff) throw RangeError('Cents out of range')
    const code=e.evaluate_typed(symbol(r.subject),roles.get(r.role)??0,symbol(r.tenant.trim()?r.tenant:''),
      symbol(r.resourceTenant),actions.get(r.action)??0,scopes.get(r.scope)??0,symbol(r.maker),
      statuses.get(r.status)??0,r.amount)
    const reason=reasons[code]
    if (!reason) throw Error('Unknown Blood result')
    return {decision:reason==='Permit'?'permit':'deny',reason,
            obligation:code===2?'post_immediately':code===3?'require_approval':''}
  }
  return Object.assign(decide,{version:'0.0.21',mode:'fixed rules, WebAssembly + typed fields'})
}

const full = process.argv.includes('--peers')
const verify = process.argv.includes('--check')
if (process.argv.slice(2).some(k=>!['--peers','--check'].includes(k))) throw Error('Use --peers or --check')
const engines = {
  blood_typed:blood(true),
  blood_json:blood(),
  ...(full ? {cedar:await cedar(),casbin:await casbin()} : {}),
  javascript:Object.assign(reference,{version:process.version,mode:'fixed rules, direct JS control'})
}
assert.equal(cases.length,22)
assert.equal(new Set(cases.map(x=>x.name)).size,22)
for (const row of [...cases,...extraCases]) {
  Object.freeze(row.request)
  assert.deepEqual(reference(row.request),row.expected,row.name)
  for (const [name,decide] of Object.entries(engines)) {
    const got = decide(row.request)
    assert.deepEqual(got,row.expected, name+' / '+row.name+' returned '+JSON.stringify(got))
  }
}

const report = {
  public_cases:cases.length, local_checks:extraCases.length, verified:true,
  source:'henrik-me/authzandentitlements@bb118ed78b663197f99c3f73c5edb3aeb390d39f',
  host: {node:process.version,platform:process.platform,arch:process.arch,cpu:cpus()[0].model},
  engines:Object.fromEntries(Object.entries(engines).map(([name,f])=>[name,{version:f.version,mode:f.mode}])),
  method:'Local Node port, warm adapter calls from request object to complete verdict. Each call checked. No process startup, disk, network or model calls.',
}
const names=Object.keys(engines)
if (!verify) {
  // One common shuffled request stream in each trial. No label is supplied to a policy.
  const cycles=1000, warmup=100, repetitions=names.length*2
  let state=1225
  function sequence(repeats) {
    const rows=[]
    for(let i=0;i<repeats;i++){
      const pass=cases.slice()
      for(let j=pass.length-1;j>0;j--){
        state=(Math.imul(1664525,state)+1013904223)>>>0
        const p=state%(j+1)
        ;[pass[p],pass[j]]=[pass[j],pass[p]]
      }
      rows.push(...pass)
    }
    return rows
  }
  function run(fn,rows) {
    const samples=new Float64Array(rows.length)
    const startCPU=cpuUsage()
    const start=hrtime.bigint()
    for(let i=0;i<rows.length;i++){
      const {request,expected}=rows[i]
      const t=hrtime.bigint()
      const v=fn(request)
      samples[i]=Number(hrtime.bigint()-t)
      if(v.decision!==expected.decision || v.reason!==expected.reason || v.obligation!==expected.obligation)
        throw Error('Verdict changed at '+rows[i].name)
    }
    const elapsed=Number(hrtime.bigint()-start)
    const {user,system}=cpuUsage(startCPU)
    samples.sort()
    const percentile=p=>samples[Math.ceil(p*samples.length)-1]/1000
    return {p50_us:percentile(.50),p95_us:percentile(.95),p99_us:percentile(.99),
            wall_ms:elapsed/1e6,cpu_ms:(user+system)/1000,decisions_s:Math.round(rows.length*1e9/elapsed)}
  }
  const pre=sequence(warmup)
  for(const f of Object.values(engines))run(f,pre)
  report.warmup=pre.length
  report.decisions_per_round=cycles*cases.length
  report.seed=1225
  report.rounds=[]
  for(let round=0;round<repetitions;round++){
    const rows=sequence(cycles)
    const order=names.slice(round%names.length).concat(names.slice(0,round%names.length))
    if(round>=repetitions/2)order.reverse()
    const result={}
    for(const n of order)result[n]=run(engines[n],rows)
    report.rounds.push(result)
  }
  for(const name of names) {
    const pairs=Object.keys(report.rounds[0][name]).map(k=>{
      const values=report.rounds.map(row=>row[name][k]).sort((a,b)=>a-b)
      return [k,(values[repetitions/2-1]+values[repetitions/2])/2]
    })
    report.engines[name].median=Object.fromEntries(pairs)
  }
}
console.log(JSON.stringify(report,null,2))
