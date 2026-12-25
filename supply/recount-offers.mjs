// Offline replay. The buyer owns the top-level manifest. A supplier supplies
// attempts and meter readings, never its own scoring rules or answer key.
import {readFileSync, readSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {scoreBatch} from '../promises/workrate/batch.mjs'
import {compare} from '../public/compare/check.mjs'

const MAX_BYTES = 8 * 1024 * 1024
const MAX_ATTEMPTS = 100000
const decisions = new Set(['hold', 'release'])
const positive = n => Number.isSafeInteger(n) && n > 0
const natural = n => Number.isSafeInteger(n) && n >= 0
const id = s => typeof s === 'string' && s.length > 0 && s.length <= 120 &&
  s.trim() === s && !/[\x00-\x1f\x7f]/.test(s)
function check(ok, why) { if (!ok) throw Error(why) }
function fields(object, names, label) {
  check(object && typeof object === 'object' && !Array.isArray(object) &&
    Object.keys(object).length === names.length && names.every(k => Object.hasOwn(object,k)),
    'Unexpected or missing fields in ' + label)
}
function millis(s) {
  check(typeof s === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(s), 'Expected UTC seconds')
  const n = Date.parse(s)
  check(natural(n) && new Date(n).toISOString() === s.slice(0,-1)+'.000Z', 'Invalid timestamp')
  return n
}
function policy() {
  return new WebAssembly.Module(readFileSync(new URL('../public/supply/choice.wasm',import.meta.url)))
}

export function recount(snapshot, wasm = policy()) {
  fields(snapshot, ['workload','jobs','target','requested_gpus','window_start','window_end',
    'as_of','manifest','offers'], 'buyer snapshot')
  const {manifest, offers, jobs, target, workload} = snapshot
  const start = millis(snapshot.window_start)
  const duration = millis(snapshot.window_end) - start
  check(id(workload) && positive(jobs) && jobs <= 10000 && positive(target) && target <= jobs &&
    positive(snapshot.requested_gpus) && millis(snapshot.as_of) <= start && positive(duration),
    'Invalid buyer terms')
  check(Array.isArray(offers) && offers.length > 0 && offers.length <= 100 &&
    offers.length * jobs <= 100000, 'Expected 1–100 offers and at most 100000 offered jobs')
  check(Array.isArray(manifest) && manifest.length === jobs, 'Buyer manifest count differs from jobs')
  const expected = new Map()
  for (const j of manifest) {
    fields(j, ['id','expected','deadline_ms'], 'buyer manifest')
    check(id(j.id) && !expected.has(j.id) && decisions.has(j.expected) &&
      positive(j.deadline_ms) && j.deadline_ms <= duration, 'Invalid buyer manifest')
    expected.set(j.id, j.expected)
  }

  let attempts = 0
  const evidence = []
  const computed = offers.map(o => {
    fields(o, ['name','workload','jobs','accepted','false_approvals','all_in_cents','energy_wh',
      'meter','gpus','available_from','available_to','valid_until','batch'], 'offer')
    const {batch, ...quote} = o
    fields(batch, ['workload','unit','meter','attempts'], 'batch')
    const {meter} = batch
    fields(meter, ['boundary','duration_ms','start_mWh','end_mWh'], 'meter')
    check(id(o.name) && positive(o.all_in_cents) && positive(o.gpus) && positive(o.jobs) &&
      natural(o.accepted) && natural(o.false_approvals) && natural(o.energy_wh), 'Invalid quoted terms')
    check(millis(o.available_from) < millis(o.available_to), 'Invalid availability')
    millis(o.valid_until)
    check(o.workload === workload && batch.workload === workload && batch.unit === 'invoice',
      'Workload or unit differs from buyer contract')
    check(o.meter === 'ac_inlet' && meter.boundary === 'ac_inlet' && meter.duration_ms === duration,
      'Expected whole-host AC inlet evidence for the exact buyer duration')
    check(Array.isArray(batch.attempts) && batch.attempts.length <= MAX_ATTEMPTS - attempts,
      'Missing attempts or more than 100000 total attempts')
    attempts += batch.attempts.length
    const falseReleases = new Set()
    for (const a of batch.attempts) {
      const returned = a?.state === 'returned'
      fields(a, returned ? ['id','job','state','end_ms','output'] : ['id','job','state','end_ms'], 'attempt')
      check(id(a.id) && expected.has(a.job) && (!returned || decisions.has(a.output)),
        'Unknown job, invalid attempt ID or unexpected decision')
      // Count each affected invoice once, even when the release arrived late
      // or another response contradicts it. A lost reply proves no output.
      if (returned && a.output === 'release' && expected.get(a.job) === 'hold') falseReleases.add(a.job)
    }
    const score = scoreBatch({...batch, manifest})
    const delta = meter.end_mWh - meter.start_mWh
    check(delta % 1000 === 0, 'Energy must be an exact whole number of Wh')
    const claimed = {jobs:o.jobs, accepted:o.accepted, false_approvals:o.false_approvals, energy_wh:o.energy_wh}
    const recounted = {jobs:score.jobs, accepted:score.correct,
      false_approvals:falseReleases.size, energy_wh:delta / 1000}
    const mismatches = Object.keys(claimed).filter(k => claimed[k] !== recounted[k])
    const {repeated_attempts,lost,failed,wrong,late,conflicting,missing} = score
    evidence.push({name:o.name, claimed, recounted, mismatches, attempts:score.attempts,
      repeated_attempts, lost, failed, wrong, late, conflicting, missing})
    return {...quote, ...recounted}
  })
  const report = compare({...snapshot,offers:computed}, wasm)
  // Let the same comparator rank the surviving quotes, including exact ties.
  // Keep every offer visible and preserve any stronger policy exclusion.
  const consistent = computed.filter((_,i) => evidence[i].mismatches.length === 0)
  if (consistent.length !== computed.length) {
    report.leaders = compare({...snapshot,offers:consistent}, wasm).leaders
  }
  for (const [i,row] of report.offers.entries()) {
    evidence[i].policy_reason = row.reason
    if (evidence[i].mismatches.length && row.verdict === 'eligible') {
      Object.assign(row,{verdict:'exclude',reason:'claim_mismatch',accepted_per_usd:null,accepted_per_kwh:null})
    }
  }
  return {...report, source:'recounted_inputs', evidence,
    limits:'The buyer supplies the answer key. Meter origin, log completeness, identity and physical performance are unverified.'}
}

// Reject oversize streams before parsing. Count object members in the input
// and in the parsed object to detect duplicate keys, including escaped names.
function readSnapshot() {
  const data = Buffer.alloc(MAX_BYTES+1)
  let size = 0
  while (size < data.length) {
    const used = readSync(0, data, size, data.length-size, null)
    if (!used) break
    size += used
  }
  check(size <= MAX_BYTES, 'Maximum input is 8 MiB')
  const text = new TextDecoder('utf-8',{fatal:true}).decode(data.subarray(0,size))
  let members = 0, quoted = false
  for (let i = 0; i < text.length; i++) {
    if (quoted && text[i] === '\\') i++
    else if (text[i] === '"') quoted = !quoted
    else if (!quoted && text[i] === ':') members++
  }
  const input = JSON.parse(text, function(key, value, context) {
    if (value && typeof value === 'object' && !Array.isArray(value)) members -= Object.keys(value).length
    if (typeof value === 'number' && context?.source) check(/^\d+$/.test(context.source), 'Expected integer JSON numbers')
    return value
  })
  check(members === 0, 'Duplicate JSON field')
  return input
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    console.log(JSON.stringify(recount(readSnapshot()),null,2))
  } catch (error) {
    console.error('Recount stopped.', error instanceof SyntaxError ? 'Invalid JSON' : error.message)
    process.exitCode = 1
  }
}
