import {runBlood} from '../power/run.mjs'

function identifier(value) {
  if (typeof value !== 'string' || !value || value.length > 120 ||
      value.trim() !== value || /[\x00-\x1f\x7f]/.test(value)) throw Error('Invalid identifier')
  return value
}
function uint(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw Error('Expected a nonnegative safe integer')
  return value
}
function time(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(s)) throw Error('Expected UTC seconds')
  const ms = Date.parse(s)
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== s.slice(0,-1)+'.000Z') throw Error('Invalid timestamp')
  return uint(ms/1000)
}

// Compare two ratios exactly. Ties stay visible in input order.
function best(rows, numerator, denominator) {
  let winners = []
  for (const row of rows) {
    const first = winners[0]
    const delta = !first ? 1n :
      BigInt(numerator(row))*BigInt(denominator(first)) - BigInt(numerator(first))*BigInt(denominator(row))
    if (delta > 0n) winners = [row]
    else if (delta === 0n) winners.push(row)
  }
  return winners.map(row=>row.name)
}

export function compare(snapshot, wasm) {
  const {workload,jobs,target,requested_gpus,window_start,window_end,as_of} = snapshot
  identifier(workload)
  const buyer = {jobs:uint(jobs),target:uint(target),requested_gpus:uint(requested_gpus),
    start:time(window_start),end:time(window_end),now:time(as_of)}
  if (!target || target > jobs || !requested_gpus || buyer.now > buyer.start || buyer.start >= buyer.end)
    throw Error('Invalid buyer terms')
  if (!Array.isArray(snapshot.offers) || snapshot.offers.length > 100) throw Error('Expected at most 100 offers')
  const names = new Set()
  const offers = snapshot.offers.map(o=>{
    const name = identifier(o.name)
    if (names.has(name)) throw Error('Duplicate offer')
    names.add(name)
    let input
    try {
      input = {...buyer, offered_jobs:uint(o.jobs),accepted:uint(o.accepted),
        false_approvals:uint(o.false_approvals),all_in_cents:uint(o.all_in_cents),
        energy_wh:uint(o.energy_wh ?? 0),gpus:uint(o.gpus),available_from:time(o.available_from),
        available_to:time(o.available_to),valid_until:time(o.valid_until),
        same_workload:Number(identifier(o.workload)===workload),inlet_meter:Number(o.meter==='ac_inlet')}
    } catch {
      return {name, verdict:'exclude',reason:'invalid',accepted_per_usd:null,accepted_per_kwh:null}
    }
    const {verdict,reason} = runBlood(wasm,input)
    const eligible = verdict === 'eligible' && reason === 'meets_terms'
    if (!eligible && verdict !== 'exclude') throw Error('Unexpected verdict')
    return {name,workload:o.workload,jobs:o.jobs,accepted:o.accepted,false_approvals:o.false_approvals,
      all_in_cents:o.all_in_cents,energy_wh:o.energy_wh ?? null,meter:o.meter,gpus:o.gpus,
      available_from:o.available_from,available_to:o.available_to,valid_until:o.valid_until,
      verdict,reason,accepted_per_usd:eligible ? 100*o.accepted/o.all_in_cents : null,
      accepted_per_kwh:eligible ? 1000*o.accepted/o.energy_wh : null}
  })
  const eligible = offers.filter(o=>o.verdict==='eligible')
  const cents = o=>o.all_in_cents, accepted = o=>o.accepted
  return {mode:'replay_only',source:'declared_inputs',as_of,workload,jobs,target,requested_gpus,
    window_start,window_end,offers,leaders:{batch:best(eligible,()=>1,cents),
      dollar:best(eligible,accepted,cents),energy:best(eligible,accepted,o=>o.energy_wh)}}
}
