// node promises/test-grant.mjs compares the published WASM with this test oracle.
// --oracle-only runs the fixtures and generator without loading a binary.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {runBlood} from '../public/power/run.mjs'

const oracleOnly = process.argv[2] === '--oracle-only'
assert(process.argv.length === (oracleOnly ? 3 : 2), 'Only --oracle-only is supported')
const wasm = oracleOnly ? null : new WebAssembly.Module(
  readFileSync(new URL('../public/promises/grant.wasm', import.meta.url)))

// Only paid receipts are state. Derive balances from them on demand. Use safe
// JSON integers throughout, leaving full u64 boundary tests to native Blood.
function reference(input) {
  const receipts = new Map([['wondy', new Map()], ['grok-bot', new Map()]])
  const spent = agent => [...receipts.get(agent).values()].reduce((a, b) => a + b, 0)
  const decisions = input.events.map(({agent, key, cost, lost}) => {
    const book = receipts.get(agent)
    if (!book || !/^[A-Za-z0-9_-]{1,64}$/.test(key) || !cost) return 'invalid'
    if (book.has(key)) return book.get(key) === cost ? 'reuse' : 'conflict'
    if (cost > input.per_action) return 'action_limit'
    const limit = agent === 'wondy' ? input.wondy_cap : input.grok_cap
    if (cost > limit - spent(agent)) return 'agent_limit'
    if (cost > input.shared - spent('wondy') - spent('grok-bot')) return 'shared_limit'
    book.set(key, cost)
    return lost ? 'settled_lost_reply' : 'settled'
  })
  const wondy = spent('wondy'), grok = spent('grok-bot')
  const settlements = receipts.get('wondy').size + receipts.get('grok-bot').size
  return {decisions, wondy, grok, total: wondy + grok, settlements}
}

const w = (key, cost, lost = false) => ({agent: 'wondy', key, cost, lost})
const g = (key, cost, lost = false) => ({agent: 'grok-bot', key, cost, lost})
const caps = {shared: 100, wondy_cap: 60, grok_cap: 70, per_action: 50}
const counts = new Map()
let traces = 0, events = 0
function check(input, expected) {
  const result = reference(input)
  if (expected) assert.deepEqual(result, expected)
  assert(result.wondy <= input.wondy_cap && result.grok <= input.grok_cap)
  assert(result.total <= input.shared)
  assert.equal(result.settlements, result.decisions.filter(d => d.startsWith('settled')).length)
  if (wasm) {
    try {
      assert.deepEqual(runBlood(wasm, input), result)
    } catch (error) {
      console.error('Reproduce trace', traces, JSON.stringify(input))
      throw error
    }
  }
  traces++
  events += result.decisions.length
  for (const d of result.decisions) counts.set(d, (counts.get(d) ?? 0) + 1)
}

check({...caps, events: [
  w('A',40,true), w('A',40), w('A',45), w('B',25), g('C',50), g('D',15), w('E',10)
]}, {
  decisions: ['settled_lost_reply','reuse','conflict','agent_limit','settled','shared_limit','settled'],
  wondy: 50, grok: 50, total: 100, settlements: 3
})
// A denied key stays available. Once paid, it stays bound even at a full cap.
check({...caps, events: [
  w('A',101), w('A',50), w('B',11), w('B',10), g('A',41), g('A',40,true),
  g('A',40,true), g('A',99), w('a',1), g('a',1), g('A',0)
]}, {
  decisions: ['action_limit','settled','agent_limit','settled','shared_limit','settled_lost_reply',
    'reuse','conflict','agent_limit','shared_limit','invalid'],
  wondy: 60, grok: 40, total: 100, settlements: 3
})
check({...caps, events: [
  w('A',1), w('a',1), w('__proto__',2), g('-_9',3), g('K'.repeat(64),4), g('K'.repeat(65),5),
  g('',1), w('a.b',1), w('é',1), {...w('A',1), agent:'other'}
]}, {
  decisions: ['settled','settled','settled','settled','settled','invalid','invalid','invalid','invalid','invalid'],
  wondy: 4, grok: 7, total: 11, settlements: 5
})
const max = Number.MAX_SAFE_INTEGER
check({shared:max, wondy_cap:max, grok_cap:max, per_action:max, events:[
  w('A',max-1), g('A',2), g('A',1), w('B',2), w('A',max-1)
]}, {
  decisions: ['settled','shared_limit','settled','agent_limit','reuse'],
  wondy: max-1, grok: 1, total:max, settlements:2
})
check({...caps, grok_cap:0, shared:0, events:[g('A',1),w('A',1),w('A',101)]},
  {decisions:['agent_limit','shared_limit','action_limit'], wondy:0, grok:0, total:0, settlements:0})
check({...caps, wondy_cap:64, events:Array.from({length:64}, (_,i) => w('k'+i,1,true))},
  {decisions:Array(64).fill('settled_lost_reply'), wondy:64, grok:0, total:64, settlements:64})
if (wasm) assert.deepEqual(runBlood(wasm, {...caps, events:Array(65).fill(w('A',1))}),
  {error:'invalid_input'})

const seed = 1225
let state = seed
function random(n) {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0
  return Math.floor(state * n / 4294967296)
}
const pick = xs => xs[random(xs.length)]
const generated = 10000
for (let i = 0; i < generated; i++) {
  const actions = [], n = 1 + random(64)
  const input = {shared:random(201), wondy_cap:random(151), grok_cap:random(151),
    per_action:random(81), events:actions}
  while (actions.length < n) {
    const previous = actions.length && random(2) ? pick(actions) : null
    const lost = random(4) === 0
    if (previous) {
      const cost = random(2) ? previous.cost : previous.cost + 1
      actions.push({...previous, cost, lost})
    } else {
      const cost = pick([1, Math.max(1,input.per_action), 1 + random(90), 1 + random(50)])
      const key = pick(['A','a','B','C','D','_','0','X-'+actions.length])
      actions.push(pick([w,g])(key,cost,lost))
    }
  }
  check(input)
}
assert.equal(counts.size, 8)
console.log({mode:wasm ? 'Blood WASM vs JS' : 'JS oracle only', seed, generated, traces, events,
  decisions:Object.fromEntries(counts)})
