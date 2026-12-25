// Run with node supply/tests.mjs. The CLI's SQLite exercise uses Python 3.
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,readFileSync,readdirSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test} from 'node:test'
import {fileURLToPath} from 'node:url'
import {delivery,deliveryCase,offerCase,review,screen} from '../public/supply/check.mjs'

const asset = name => readFileSync(new URL('../public/supply/'+name,import.meta.url))
const pilot = JSON.parse(asset('pilot.json'))
const gate = new WebAssembly.Module(asset('gate.wasm'))
const meter = new WebAssembly.Module(asset('delivery.wasm'))
const cli = fileURLToPath(new URL('verify.mjs',import.meta.url))
const receipt = pilot.observed_test.receipt
const run = (profile='feb',variation='original',evidence='original') =>
  review(pilot,gate,meter,profile,variation,evidence)

function noReceipt(packet) {
  assert.equal(packet.selection.delivery_test,null)
  for (const field of ['local_test','report','first_hour','delivery_policy'])
    assert(!Object.hasOwn(packet,field), 'Unexpected '+field)
}

const examples = {
  original:['fits',3], booked:['inventory',2], short:['inventory',2],
  duplicate:['duplicate',2], region:['region',3], fabric:['fits',3],
  stale:['stale',3], expires:['expired',3], price:['price',3],
  power:['power',3], broker:['operator',3]
}
const outcomes = {
  original:['matches','balanced',165,15], offset:['conflict','credit',165,15],
  missing:['unknown','missing',0,0], wrong:['conflict','hold',0,0],
  late:['conflict','time',0,0], return:['conflict','return',165,15]
}

test('two profiles × eleven offers, including candidates with no attached receipt',()=>{
  for (const mod of [gate,meter]) for (const {module,name} of WebAssembly.Module.imports(mod)) {
    assert.equal(module,'wasi_snapshot_preview1')
    assert(['fd_read','fd_write','proc_exit'].includes(name))
  }
  for (const profile of ['feb','jan']) for (const [variation,[reason,available]] of Object.entries(examples)) {
    const packet = run(profile,variation)
    const optional = profile==='jan' && variation==='region'
    assert.equal(packet.schema,'latchscribe.supply.review/v1')
    assert.equal(packet.authority,false)
    assert.equal(packet.physical_delivery,'unverified')
    assert.equal(packet.operator_identity,'unverified')
    assert.deepEqual(packet.result,{
      verdict:optional || reason==='fits'?'candidate':'hold',
      reason:optional?'fits':reason, available,
      fabric_warning:variation==='fabric',region_warning:optional
    },profile+' '+variation)
    if (profile==='feb' && variation==='original') {
      assert.deepEqual(packet.local_test,pilot.observed_test)
      assert.deepEqual(packet.policy,pilot.policy)
      assert.deepEqual(packet.offer,pilot.offer)
    } else noReceipt(packet)
  }
  assert.throws(()=>run('other'))
  assert.throws(()=>run('jan','other'))
  assert.throws(()=>run('feb','original','other'))
  assert.deepEqual(pilot,JSON.parse(asset('pilot.json')))
})

test('all first-hour examples and equal totals masking offset credit errors',()=>{
  for (const [example,[verdict,reason,earned,remaining]] of Object.entries(outcomes)) {
    const packet = run('feb','original',example)
    assert.deepEqual(packet.first_hour,{verdict,reason,earned,remaining},example)
    assert.deepEqual(packet.report,deliveryCase(pilot,example))
  }
  const offset = deliveryCase(pilot,'offset')
  const total = r => r.rows.reduce((sum,row)=>sum+row.credited,0)
  assert.equal(total(offset),total(pilot.report))
  assert.deepEqual(offset.rows.map(x=>x.credited),[60,59,46])
  const cases = [
    [r=>r.rows.reverse(),'matches','balanced'],
    [r=>r.rows.push({...r.rows[1]}),'conflict','extra'],
    [r=>r.rows[1].id='n1','conflict','duplicate'],
    [r=>r.rows[1].id='n4','conflict','node'],
    [r=>r.rows[1].minutes=61,'unknown','invalid'],
    [r=>delete r.rows[1].minutes,'unknown','invalid'],
    [r=>r.rows[1].unexpected=0,'unknown','invalid'],
    [r=>r.rows=[],'unknown','missing'],
  ]
  for (const [mutate,verdict,reason] of cases) {
    const report = structuredClone(pilot.report)
    mutate(report)
    const actual = delivery(meter,pilot,receipt,report)
    assert.deepEqual([actual.verdict,actual.reason],[verdict,reason])
  }
})

test('a receipt is bound to one hold, requester key, supplier, period, price and node list',()=>{
  for (const patch of [{hold:0},{hold:2},{request:'req-jan'},{supplier:'other'},
    {start:receipt.start+1},{end:receipt.end-1},{price_mills:receipt.price_mills+1},
    {ids:['n1','n2']},{ids:['n1','n2','n4']},{ids:['n1','n1','n3']},
    {ids:[...receipt.ids].reverse()},{extra:true},null]) {
    const submitted = patch && {...receipt,...patch}
    assert.deepEqual(delivery(meter,pilot,submitted,pilot.report),
      {verdict:'conflict',reason:'receipt',earned:0,remaining:0})
  }
})

test('a changed February request cannot inherit evidence even when the offer still fits',()=>{
  for (const mutate of [
    x=>x.policy.request='other',
    x=>x.policy.supplier=x.offer.supplier='other',
    x=>x.policy.offer_id=x.offer.offer_id='other',
    x=>x.policy.approved_mills=x.offer.price_mills=3001,
    x=>x.profiles[0].need_start++,
    x=>x.profiles[0].need_end--,
    x=>x.profiles[0].us_required=false,
    x=>x.policy.need_start++,
    x=>x.policy.now++,
    x=>x.policy.load_w++,
    x=>x.offer.observed++,
    x=>x.offer.expires++,
    x=>x.offer.power_w++,
    x=>x.offer.infiniband=false,
    x=>x.offer.nodes[0].id='other',
    x=>x.offer.nodes[0].start++,
    x=>x.offer.nodes[1].end++,
    x=>x.offer.nodes.reverse(),
    x=>x.offer.nodes.push({...x.offer.nodes[1],id:'n4'}),
    x=>x.observed_test.retry.receipt_id++,
    x=>x.observed_test.receipt.request='other',
    x=>x.observed_test.receipt.ids.reverse(),
    x=>delete x.observed_test.receipt,
    x=>delete x.observed_test
  ]) {
    const changed = structuredClone(pilot)
    mutate(changed)
    const packet = review(changed,gate,meter,'feb','original','original')
    assert.equal(packet.result.verdict,'candidate',String(mutate))
    noReceipt(packet)
  }
  const different = structuredClone(pilot)
  different.offer.infiniband=false
  assert.deepEqual(delivery(meter,different,receipt,pilot.report),
    {verdict:'conflict',reason:'receipt',earned:0,remaining:0})
})

test('separate policy and supplier schemas reject injected fields, unsafe numbers and identity drift',()=>{
  const {policy,offer} = offerCase(pilot,'feb','original')
  for (const [p,o,why='invalid'] of [
    [{},{supplier:'elsewhere'},'identity'], [{offer_id:'elsewhere'},{},'identity'],
    [{},{now:policy.now}], [{},{approved_mills:3000}], [{},{us_required:false}],
    [{direct:true},{}], [{request:'bad id'},{}], [{load_w:1.5},{}],
    [{},{price_mills:Number.MAX_SAFE_INTEGER+1}], [{},{direct:1}],
    [{},{nodes:[{...offer.nodes[0],ignored:true}]}], [{},{nodes:Array(33).fill(offer.nodes[0])}]
  ]) assert.deepEqual(screen(gate,{...policy,...p},{...offer,...o}),
    {verdict:'hold',reason:why,available:0,region_warning:false,fabric_warning:false})
})

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(),'supply-tests-'))
  t.after(()=>rmSync(dir,{force:true,recursive:true}))
  function save(name,input) {
    const path = join(dir,name)
    writeFileSync(path,typeof input==='string'||Buffer.isBuffer(input)?input:JSON.stringify(input))
    return path
  }
  function invoke(code,...args) {
    const p = spawnSync(process.execPath,[cli,...args],{cwd:dir,encoding:'utf8',timeout:45000,
      env:{PATH:process.env.PATH,TMPDIR:dir,TEMP:dir,TMP:dir}})
    if (p.error) throw p.error
    assert.equal(p.status,code,p.stderr||p.stdout)
    if (code===2) {
      assert.equal(p.stdout,'')
      assert.equal(JSON.parse(p.stderr).verdict,'hold')
    } else return JSON.parse(p.stdout)
  }
  return {save,invoke,dir}
}

test('default CLI recomputes the local race and retry in disposable SQLite databases',t=>{
  const {dir,invoke} = workspace(t)
  const output = invoke(0)
  assert.deepEqual(output,{scope:pilot.scope,screen:run().result,local:pilot.observed_test,
                           first_hour:run().first_hour})
  assert.equal(output.local.race.accepted,1)
  assert.equal(output.local.retry.receipt_id,output.local.retry.original_id)
  assert.deepEqual(readdirSync(dir),[])
})

test('CLI compares full exports with the trusted example, including holds and unknown results',t=>{
  const {save,invoke} = workspace(t)
  const replay = (code,x)=>invoke(code,'--check-export',save('review.json',x))
  for (const example of Object.keys(outcomes)) {
    const result = replay(0,run('feb','original',example))
    assert.equal(result.comparison,'matches')
    assert.equal(result.authenticity,'unverified')
  }
  for (const example of [run('jan'),run('feb','fabric'),run('feb','price')])
    assert.equal(replay(0,example).comparison,'matches')
  for (const mutate of [x=>x.authority=true,x=>x.schema='other',x=>x.policy.request='new',
    x=>x.offer.supplier='different',x=>x.report.rows[0].minutes--,x=>x.first_hour.earned++,
    x=>x.local_test.receipt.hold++,x=>x.selection.profile='jan',x=>x.selection.variation='fabric',
    x=>delete x.selection,x=>x.selection.delivery_test='offset']) {
    const altered = structuredClone(run())
    mutate(altered)
    replay(2,altered)
  }
  replay(2,JSON.stringify(run()).replace('"authority":false','"authority":true,"authority":false'))
})

test('CLI uses the host clock, enforces buyer constraints and never emits a receipt',t=>{
  const {save,invoke} = workspace(t)
  const before = Math.floor(Date.now()/1000)
  const {policy,offer} = offerCase(pilot,'feb','original')
  delete policy.now
  policy.need_start = before+3600
  policy.need_end = policy.need_start+86400
  offer.observed = before
  offer.expires = before+1800
  for (const row of offer.nodes) Object.assign(row,{start:policy.need_start,end:policy.need_end})
  const screenCLI = (code,p,o)=>invoke(code,'--screen',save('policy.json',p),save('offer.json',o))
  const packet = screenCLI(0,policy,offer)
  assert(packet.as_of>=before && packet.as_of<=Math.floor(Date.now()/1000))
  assert.deepEqual(packet,{scope:'local_review_only',as_of:packet.as_of,authority:false,result:run().result})
  for (const [patch,why] of [[{supplier:'other'},'identity'],[{now:before},'invalid'],
    [{price_mills:3001},'price'],[{observed:before-301},'stale'],[{expires:before},'expired']])
    assert.equal(screenCLI(1,policy,{...offer,...patch}).result.reason,why)
  screenCLI(2,{...policy,now:before},offer)
  const raw = JSON.stringify(offer)
  for (const invalid of [
    raw.replace('"direct":true','"direct":false,"direct":true'),
    raw.replace('"id":"n1"','"id":"n2","\\u0069d":"n1"'),
    raw.replace('"price_mills":3000','"price_mills":3000.0'),
    raw.replace('"price_mills":3000','"price_mills":3e3'),
    raw.replace('"price_mills":3000','"price_mills":9007199254740992'),
    '{', '', Buffer.from([0xff]), ' '.repeat(65537)
  ]) screenCLI(2,policy,invalid)
})
