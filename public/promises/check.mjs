import {runBlood} from '../power/run.mjs'

// For two fixed, reviewed snapshots only. A proof submitted by a third party
// cannot supply its own reference computation, reading selection or thresholds.
export function check(record, readings, review, test='original') {
  if (!['original','wrong','rounded','missing'].includes(test)) throw Error('Settings')
  const c = record.compute, d = record.dispatch
  const wrong = '0'.repeat(64)
  const box = test === 'wrong' ? wrong : c.box_sha256
  const receipt = test === 'wrong' ? wrong : test === 'missing' ? null : c.receipt_sha256
  const valid = x => typeof x === 'string' && /^[a-f0-9]{64}$/.test(x)
  const calculation = c.revision !== 2 || ![box,receipt,c.offline_blood_sha256].every(valid)
    ? 'unknown' : box === receipt && box === c.offline_blood_sha256 ? 'matches' : 'conflict'
  const input = readings[d.id]
  const claimed = test === 'rounded' ? d.rounded_hours_shortcut_ukwh : d.delivered_ukwh
  const evidence = input && input.version === d.rule_version && Number.isSafeInteger(claimed)
    ? runBlood(review, {...input,delivered_ukwh:claimed,used:d.readings,
        reserved_ukwh:d.reserved_ukwh,status:d.status}) : null
  const r = evidence?.replay
  const arithmetic = !r ? 'unknown' : evidence.verdict === 'consistent' ? 'matches' :
    evidence.verdict === 'inconsistent' ? 'conflict' : 'unknown'
  const [a,b,x,y] = [d.window_start,d.window_end,c.started_at,c.ended_at].map(Date.parse)
  const ordered = [a,b,x,y].every(Number.isFinite) && a < b && x < y
  const gap = ordered ? Math.max(0,x-b,a-y) : null
  // Overlap alone can never demonstrate direct physical delivery.
  const direct_power = ordered && (x >= b || a >= y) ? 'ruled_out_by_time' : 'unproven'
  return {agent:record.agent,slot:c.id,dispatch:d.id,test,calculation,arithmetic,
    claimed_ukwh:claimed,replayed:r ?? null,
    gap_ms:gap,direct_power}
}

export function simulate(input, grant) {
  const result = runBlood(grant,input)
  if (!result.decisions || result.decisions.length !== input.events.length)
    throw Error('Invalid simulation')
  return result
}

// A tolerance on a window's status does not create a ledger entry.
// Report the release check and the exact residual separately.
export function reconcile(row, shares) {
  const {input,window,contract,close} = row
  const r = runBlood(shares,input)
  if (r.verdict === 'unknown') return {window,contract,release:'unknown',balance:'unknown'}
  const actual = input.deliveries.reduce((sum,v)=>sum+v.released,0)
  const residual = input.committed-actual-input.returned
  const releasedCorrectly = input.deliveries.every(v=>v.amount===v.released) && r.earned===actual
  return {window,contract,release:releasedCorrectly?'matches':'conflict',
    delivered_ukwh:r.delivered,earned_microshares:r.earned,released_microshares:actual,
    returned_microshares:input.returned,residual_microshares:residual,
    balance:r.verdict==='matches'?'balanced':
      releasedCorrectly && close==='settled' && residual>0 && input.returned===0
      ? 'residual_visible' : 'review'}
}
