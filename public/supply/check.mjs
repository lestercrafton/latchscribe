import {runBlood} from '../power/run.mjs'

const token=x=>typeof x==='string' && /^[A-Za-z0-9_-]{1,64}$/.test(x)
const integer=x=>Number.isSafeInteger(x) && x>=0
const fields=(x,keys)=>x && typeof x==='object' && !Array.isArray(x)
  && Object.keys(x).length===keys.length && keys.every(k=>Object.hasOwn(x,k))
const policyFields=['request','offer_id','supplier','us_required','need_start','need_end','now','load_w','approved_mills']
const offerFields=['offer_id','supplier','observed','expires','direct','dedicated','region','infiniband','gpu',
  'gpus_per_node','power_w','price_mills','nodes']

// Operator and supplier are separate inputs. Do not let an offer choose its own
// review clock, approved price, supply requirement, or buyer constraints.
export function screen(gate,policy,offer) {
  const stop=reason=>({verdict:'hold',reason,available:0,region_warning:false,fabric_warning:false})
  if (!fields(policy,policyFields) || !fields(offer,offerFields)
    || ![policy.request,policy.offer_id,policy.supplier,offer.offer_id,offer.supplier].every(token)
    || ![policy.now,policy.need_start,policy.need_end,policy.load_w,policy.approved_mills,
        offer.observed,offer.expires,offer.gpus_per_node,offer.power_w,offer.price_mills].every(integer)
    || ![policy.us_required,offer.direct,offer.dedicated,offer.infiniband].every(x=>typeof x==='boolean')
    || ![offer.gpu,offer.region].every(token) || !Array.isArray(offer.nodes) || offer.nodes.length>32
    || !offer.nodes.every(n=>fields(n,['id','start','end','busy']) && token(n.id) &&
       integer(n.start) && integer(n.end) && typeof n.busy==='boolean')) return stop('invalid')
  if (offer.supplier!==policy.supplier || offer.offer_id!==policy.offer_id) return stop('identity')
  const {request,offer_id,supplier,...terms}=policy
  const {offer_id:unused,supplier:unusedSupplier,...quote}=offer
  return runBlood(gate,{...terms,...quote})
}

// The example has exactly one approved snapshot. Compare every field and
// node, including timing and power, before attaching any test evidence.
// This local binding assumes a trusted copy of the checker. It is not a signature.
const approved={
  "policy": {
    "request": "req-a",
    "offer_id": "example-1",
    "supplier": "supplier-a",
    "us_required": true,
    "need_start": 1801440000,
    "need_end": 1832976000,
    "now": 1798200000,
    "load_w": 39600,
    "approved_mills": 3000
  },
  "offer": {
    "offer_id": "example-1",
    "supplier": "supplier-a",
    "observed": 1798199940,
    "expires": 1798286400,
    "direct": true,
    "dedicated": true,
    "region": "US",
    "infiniband": true,
    "gpu": "B300",
    "gpus_per_node": 8,
    "power_w": 45000,
    "price_mills": 3000,
    "nodes": [
      {
        "id": "n1",
        "start": 1798761600,
        "end": 1832976000,
        "busy": false
      },
      {
        "id": "n2",
        "start": 1798761600,
        "end": 1832976000,
        "busy": false
      },
      {
        "id": "n3",
        "start": 1798761600,
        "end": 1832976000,
        "busy": false
      }
    ]
  }
}
function same(a,b){
  if(a===b) return true
  if(!a || !b || typeof a!=='object' || typeof b!=='object' || Array.isArray(a)!==Array.isArray(b))return false
  const keys=Object.keys(a)
  return keys.length===Object.keys(b).length && keys.every(k=>Object.hasOwn(b,k) && same(a[k],b[k]))
}
function bound(packet,r){
  if (!r || !same(packet.policy,approved.policy) || !same(packet.offer,approved.offer)) return false
  return same(r,{hold:1,request:approved.policy.request,supplier:approved.policy.supplier,
    ids:approved.offer.nodes.map(n=>n.id),start:approved.policy.need_start,end:approved.policy.need_end,
    price_mills:approved.policy.approved_mills}) && packet.observed_test?.retry?.receipt_id===r.hold
}

// Only the pinned February example has an associated SQLite receipt.
// Never carry it across an interactive change to the offer or terms.
export function delivery(module,packet,receipt,report) {
  if(!bound(packet,receipt))
    return {verdict:'conflict',reason:'receipt',earned:0,remaining:0}
  const hold=[receipt.supplier,receipt.request,receipt.hold].join('-')
  return runBlood(module,{hold,start:receipt.start,ids:receipt.ids,rows:report.rows,returned:report.returned})
}

export function offerCase(pilot,profile,change){
  const p=pilot.profiles.find(x=>x.profile===profile)
  if(!p) throw Error('Unknown profile')
  const policy={...pilot.policy,us_required:p.us_required,need_start:p.need_start,need_end:p.need_end}
  if(profile!=='feb')policy.request='req-jan'
  const offer=structuredClone(pilot.offer)
  switch(change){
    case 'original': break
    case 'booked': offer.nodes[2].busy=true; break
    case 'short': offer.nodes[2].end=p.need_end-1; break
    case 'duplicate': offer.nodes[2].id=offer.nodes[1].id; break
    case 'region': offer.region='OTHER'; break
    case 'fabric': offer.infiniband=false; break
    case 'stale': offer.observed=policy.now-301; break
    case 'expires': offer.expires=policy.now; break
    case 'price': offer.price_mills+=1; break
    case 'power': offer.power_w=policy.load_w-1; break
    case 'broker': offer.direct=false; break
    default: throw Error('Unknown case')
  }
  return {policy,offer}
}

export function deliveryCase(pilot,change){
  const report=structuredClone(pilot.report)
  switch(change){
    case 'original': break
    case 'offset': report.rows[1].credited--; report.rows[2].credited++; break
    case 'missing': report.rows.pop(); break
    case 'wrong': report.rows[0].hold='another-hold'; break
    case 'late': report.rows[0].start+=3600; break
    case 'return': report.returned=0; break
    default: throw Error('Unknown case')
  }
  return report
}

// End-to-end replay is bound to the original example. Variations only get
// a screen, including variations that could qualify for human review.
export function review(pilot,gate,meter,profile,variation,delivery_test){
  const {policy,offer}=offerCase(pilot,profile,variation)
  const result=screen(gate,policy,offer)
  const selected={...pilot,policy,offer}
  const connected=profile==='feb' && variation==='original' && result.verdict==='candidate'
    && same(policy,pilot.policy) && bound(selected,pilot.observed_test?.receipt)
  const packet={schema:'latchscribe.supply.review/v1',scope:pilot.scope,
    selection:{profile,variation,delivery_test:connected?delivery_test:null},policy,offer,
    result,authority:false,operator_identity:'unverified',physical_delivery:'unverified'}
  if(connected){
    const report=deliveryCase(pilot,delivery_test)
    packet.local_test=pilot.observed_test
    packet.delivery_policy=pilot.delivery_policy
    packet.report=report
    packet.first_hour=delivery(meter,selected,pilot.observed_test.receipt,report)
  }
  return packet
}
