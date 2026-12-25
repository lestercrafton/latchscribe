// Fixed public practice set. Each template states the buyer's expected ruling
// independently of the implementation that audits it. No real accounts.
import {assess} from '../escrow/check.mjs'

// Amounts are integer millionths of one fictional work share until serialization.
const examples = [
  ['close', x => [x.commit, x.pay(x.total)]],                            // Full delivery.
  ['hold',  x => [x.commit, x.pay(x.total, x.other)]],                   // Wrong supplier.
  ['close', x => [x.commit, x.refund(x.total, x.buyer, 'expired')]],      // Unused reservation.
  ['hold',  x => [x.commit, x.pay(x.total - x.dust)]],                   // Small balance remains.
  ['close', x => [x.commit, x.pay(x.first), x.refund(x.rest)]],          // Partial delivery and refund.
  ['hold',  x => [x.pay(x.first), x.commit, x.pay(x.rest)]],             // Paid before funding.
  ['close', x => [x.commit, ...x.parts]],                                // Multiple deliveries.
  ['hold',  x => [x.commit, x.pay(x.first), x.refund(x.rest, x.other)]], // Refund went astray.
  ['close', x => [x.commit, ...x.partial, x.refund(x.rest)]],            // Multiple deliveries and refund.
  ['hold',  x => [x.commit, ...x.parts]]                                 // Reported total is understated.
]

function make(index) {
  const id = 800001 + index
  // Multiplication by 37 permutes all 100 templates and amount variants.
  const variant = (37 * index) % 100
  const family = variant % 10
  const n = 1 + Math.floor(variant / 10)
  const [expected, transfers] = examples[family]
  const bidder = 'mock-buyer-' + n, holder = 'mock-seller-' + n
  const buyer = 'agent:' + bidder, supplier = 'agent:' + holder
  const escrow = 'escrow:contract:' + id
  const total = 2000000 + variant * 12131
  const first = Math.floor(total * n / 11), rest = total - first
  const commit = ['commit', buyer, escrow, total]
  const pay = (amount, to = supplier) => ['release_on_delivery', escrow, to, amount]
  const refund = (amount, to = buyer, status = 'terminated') => ['return_' + status, escrow, to, amount]
  // Divide into 2–11 installments and conserve the last microshare.
  function split(amount) {
    const chunk = Math.floor(amount / (n + 1))
    return [...Array.from({length:n}, () => pay(chunk)), pay(amount - n * chunk)]
  }
  const movements = transfers({buyer,other:'agent:mock-third-party',commit,pay,refund,
    total,first,rest,dust:n,parts:split(total),partial:split(first)})
  const ledger = []
  let released = 0, status = 'settled'
  for (const [i,[kind, from, to, amount]] of movements.entries()) {
    const row = {contract_id:id,entry:i+1,kind}
    ledger.push({...row,id:2*i+1,account:from,delta:-amount/1e6},
                {...row,id:2*i+2,account:to,delta:amount/1e6})
    if (kind === 'release_on_delivery') released += amount
    if (kind.startsWith('return_')) status = kind.slice('return_'.length)
  }
  if (family === 9) released -= n
  const contract = {id,bidder,holder,status,committed_shares:total/1e6,released_shares:released/1e6}
  return {id:String(id),item:{contract,ledger},expected}
}

export function jobs() {
  return Array.from({length:100}, (_, i) => make(i))
}

export function run(job, wasm) {
  return assess(job.item, wasm).verdict
}
