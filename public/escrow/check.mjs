// Read an already parsed, ordered, closed-contract fixture. Never take amounts
// or decisions from the optional summary. Money, signatures, delivery and
// independent control of an operator are all outside this exercise.
import {runBlood} from '../power/run.mjs'

const positive = n => Number.isSafeInteger(n) && n > 0
const handle = name => typeof name === 'string' && /^[a-z][a-z0-9-]{1,30}[a-z0-9]$/.test(name)
const release = new Set(['release_on_pool_verify', 'release_on_delivery',
  'release_compute_leg', 'release_compute_leg_on_pool_verify', 'release_energy_leg'])
const refund = new Set(['return_terminated', 'return_expired'])
function micros(n) {
  if (!Number.isFinite(n) || n < 0) return null
  const m = Math.round(n * 1e6)
  return Number.isSafeInteger(m) && m / 1e6 === n ? m : null
}

// Validate pairs before reducing the two sides to one directed movement.
// Transfer history needs a different adapter. Refusing a transfer changes no parties.
export function normalize(item) {
  const {contract:c, ledger, transfers = [], open_disagreement = false} = item ?? {}
  if (!positive(c?.id) || !handle(c.bidder) || !handle(c.holder) ||
      !['settled','expired','terminated'].includes(c.status) || open_disagreement !== false ||
      !Array.isArray(transfers) || transfers.some(t => t?.status !== 'refused') ||
      !Array.isArray(ledger) || !ledger.length || ledger.length % 2 || ledger.length > 256) return null
  const committed = micros(c.committed_shares), released = micros(c.released_shares)
  if (!positive(committed) || released === null) return null
  const escrow = 'escrow:contract:' + c.id, rows = []
  let lastId = 0, lastEntry = 0
  for (let i = 0; i < ledger.length; i += 2) {
    const a = ledger[i], b = ledger[i+1]
    if (!positive(a?.id) || !positive(b?.id) || a.id <= lastId || b.id <= a.id ||
        !positive(a.entry) || a.entry <= lastEntry || a.entry !== b.entry || a.kind !== b.kind ||
        typeof a.kind !== 'string' || typeof a.account !== 'string' || typeof b.account !== 'string' ||
        !Number.isFinite(a.delta) || !a.delta || a.delta !== -b.delta || !Number.isFinite(b.delta) ||
        [a,b].some(l => l.contract_id !== undefined && l.contract_id !== c.id)) return null
    lastId = b.id
    lastEntry = a.entry
    const [from,to] = a.delta < 0 ? [a.account,b.account] : [b.account,a.account]
    const amount = micros(Math.abs(a.delta))
    if (!positive(amount)) return null
    const agent = account => account.startsWith('agent:') && handle(account.slice(6))
    // New issuance is separate from the balance funded by the bidder.
    if (/^issue_policy_[0-9]+$/.test(a.kind) && from === 'issuance:pool' && agent(to)) continue
    const kind = release.has(a.kind) ? 'release' : refund.has(a.kind) ? 'return' :
      a.kind === 'commit' ? 'commit' : null
    if (!kind || (kind === 'commit' ? (!agent(from) || to !== escrow) :
        (from !== escrow || !agent(to)))) return null
    rows.push({entry:a.entry, kind, from, to, amount})
  }
  return {bidder:'agent:'+c.bidder, holder:'agent:'+c.holder, escrow, committed, released, rows}
}

export function assess(item, module) {
  const input = normalize(item)
  if (!input) return {verdict:'hold', reason:'invalid', released:0, returned:0, remaining:0}
  return runBlood(module, input)
}
