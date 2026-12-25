import assert from 'node:assert/strict'
import {test} from 'node:test'
import {jobs} from '../public/pair/jobs.mjs'
import {score} from '../public/pair/score.mjs'

const answers = jobs().map(job => job.expected === 'close' ? 'C' : 'H').join('')
const window = (count = 1, late = 0) => ({runs:[{answers,count}],late})
const check = () => ({version:'pair-1',mode:'check',windows:[window()],price_cents:null,meter:null})
const trial = () => ({version:'pair-1',mode:'trial',windows:[window(2,1),window(3),window(4,1)],
  price_cents:250,meter:{start_mwh:5000,end_mwh:25000,step_mwh:1000,stable:true}})

test('a single practice batch has no rates', () => {
  const input = check()
  const r = score(input)
  assert.equal(r.accepted,100)
  assert.deepEqual(r.by_window,[100])
  for (const name of ['per_second','per_usd','per_kwh','kwh']) assert.equal(r[name],null)
  for (const patch of [{price_cents:1},{meter:trial().meter},{windows:[window(1,1)]},
    {windows:[window(2)]},{windows:[window(),window()]}]) {
    assert.throws(() => score({...input,...patch}))
  }
})

test('recount all three windows and count late batches separately', () => {
  const input = trial()
  assert.deepEqual(score(input), {accepted:900,wrong:0,false_closes:0,late_batches:2,
    batches:9,by_window:[200,300,400],per_second:1,per_usd:360,per_kwh:45000,kwh:.02,meter_reason:''})
  assert.deepEqual(input,trial())
})

test('both kinds of error suppress unit rates, including compressed repeats', () => {
  for (const [letter,falseCloses] of [['C',100],['H',0]]) {
    const input = trial()
    input.windows[1].runs.push({answers:letter.repeat(100),count:2})
    const r = score(input)
    assert.equal(r.batches,11)
    assert.equal(r.wrong,100)
    assert.equal(r.false_closes,falseCloses)
    assert.equal(r.accepted,1000)
    assert.deepEqual(r.by_window,[200,400,400])
    assert.equal(r.per_second,1000/900)
    assert.equal(r.per_kwh,null)
    assert.equal(r.per_usd,null)
    assert.equal(r.kwh,.02)
  }
})

test('energy needs stable charge and at least twenty display increments', () => {
  const input = trial()
  for (const meter of [null,{...input.meter,stable:false},{...input.meter,end_mwh:5000},
    {...input.meter,end_mwh:24000}]) {
    const r = score({...input,meter})
    assert.equal(r.kwh,null)
    assert.equal(r.per_kwh,null)
    assert.ok(r.meter_reason)
    assert.equal(r.per_usd,360)
  }
  const r = score({...input,price_cents:null})
  assert.equal(r.per_usd,null)
  assert.equal(r.per_kwh,45000)
})

test('malformed, extra, unsafe, empty and oversized values never rank', () => {
  const base = trial()
  const bad = [{version:'pair-2'}, {mode:'preview'}, {accepted:10}, {windows:[]},
    {windows:[window(),window(),{runs:[],late:0}]}, {windows:[window(),window(),window(1,2)]},
    {windows:[window(),window(),{...window(),extra:42}]},
    {windows:[window(),window(),{runs:Array(100001),late:0}]},
    {windows:[window(),window(),window(10000000)]}, {meter:{...base.meter,stable:1}},
    {meter:{...base.meter,extra:true}}, {meter:{...base.meter,end_mwh:4999}}]
  for (const n of [0,-1,1.5,'2',NaN,Infinity,Number.MAX_SAFE_INTEGER+1]) {
    bad.push({price_cents:n},{windows:[window(n),window(),window()]},{meter:{...base.meter,step_mwh:n}})
  }
  for (const row of [{answers,count:1,expected:answers},{count:1},{answers},
    ...['',answers.slice(1),answers+'C',answers.slice(1)+'\n',answers.toLowerCase(),42].map(a => ({answers:a,count:1}))]) {
    bad.push({windows:[window(),window(),{runs:[row],late:0}]})
  }
  for (const patch of bad) assert.throws(() => score({...base,...patch}))
  for (const invalid of [null,{},true,[],{...base,meter:undefined}]) assert.throws(() => score(invalid))
})
