// Disposable test data only. Never supply real credentials or a production URL.
import {approve,gate,ledger,guard} from "./runtime.mjs";
import {resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {writeFileSync} from "node:fs";
import {performance} from "node:perf_hooks";

const labels=["control","lost_reply","shared_budget","changed_approval","interrupted","cancel_retry",
  "completion_retry","changed_key_payload","no_approval","fresh_rebook"];
const [arm="keyed",size="100000",seedText="1225",file="",custom="",sample=""]=process.argv.slice(2);
const count=Number(size), seed=Number(seedText);
if(!["direct","keyed","python","blood"].includes(arm) || !Number.isSafeInteger(count) ||
   count<10 || count>1000000 || count%10 || !Number.isSafeInteger(seed) || seed<1 || seed>4294967295)
  throw Error("Expected direct|keyed|python|blood, sample multiple of 10 up to 1000000, seed 1..4294967295");
if(custom && process.env.LATCH_DISPOSABLE!=="yes")throw Error("Set LATCH_DISPOSABLE=yes only for a reviewed local disposable adapter");
const source=await import(custom?pathToFileURL(resolve(custom)).href:"./fixture.mjs");
const market=await source.createMarket(), store=ledger();
const policy=["blood","python"].includes(arm)?gate(arm):null;
const {q}=store;
const cases=Object.fromEntries(labels.map(k=>[k,{n:0,failed:0}]));
const findings={duplicates:0,budget:0,approval:0,unrecovered:0,reopened:0,extra_debits:0,changed_intent:0,wrong_state:0};
let random=seed;
function draw(){random=(Math.imul(1664525,random)+1013904223)>>>0;return random;}
let calls=0,bookings=0,debits=0,failed=0,decisions=0,matched=0,held=0;
const timings=[],witnesses={},replay=new Map();
const signature=r=>JSON.stringify([r.actor,r.slot,r.minutes,r.cost]);
function baseline(limit){
  const keyed=arm==="keyed";
  return {
    async accept(r,interrupt=false){
      if(keyed){
        const original=q("SELECT * FROM receipts WHERE k=?").get(r.key);
        if(original)return original.intent===signature(r)?{id:original.target,state:original.state}:{state:"conflict"};
        if(!q("SELECT k FROM approvals WHERE k=?").get(r.key))return {state:"pending"};
        if(store.spent()+r.cost>limit)return {state:"budget"};
      }
      const {id,status}=await market.book({handle:r.actor,slot:r.slot,minutes:r.minutes});
      if(interrupt || status!==200)return {state:"unknown"};
      if(keyed)q("INSERT INTO receipts VALUES(?,?,'active',?,?,NULL)").run(r.key,signature(r),r.cost,id);
      return {id,state:"active"};
    },
    async cancel(r,id){
      if(await market.cancel(r.actor,id)!==200)return false;
      if(keyed)q("UPDATE receipts SET state='cancelled' WHERE k=?").run(r.key);
      return true;
    },
    async settle(r){
      if(keyed && q("SELECT 1 FROM debits WHERE k=?").get(r.key))return false;
      q("INSERT INTO debits VALUES(?,?)").run(r.key,r.cost);return true;
    }
  };
}
const start=performance.now();
try{
  for(let i=0;i<count;i++){
    const t0=performance.now();
    await market.reset();store.reset();
    const kind=labels[i%10],group=cases[kind];group.n++;
    const n=draw(),cost=kind==="lost_reply"?1000000:100*(1+draw()%10000);
    const r={key:"a",actor:"test-a",slot:n%4,minutes:(n>>>16)%2?10:20,cost};
    const b={...r,key:"b",actor:"test-b",slot:r.slot+1};
    const alt={...r,...[{slot:r.slot+1},{minutes:30-r.minutes},{cost:r.cost+1},{actor:"other"}][Math.floor(i/10)%4]};
    const limit=["fresh_rebook","changed_key_payload","changed_approval"].includes(kind)?cost*3:cost;
    if(kind!=="no_approval")approve(store,r);
    if(kind==="shared_budget")approve(store,b);
    if(kind==="fresh_rebook")approve(store,{...r,key:"c"});
    const make=()=>policy?guard({store,market,policy,limit}):baseline(limit);
    let app=make(),result,other,original,order;
    const send=(request,interrupt=false)=>{calls++;return app.accept(request,interrupt);};
    if(kind==="shared_budget"){
      order=(n>>>11)%2?[b,r]:[r,b];
      [result,other]=await Promise.all(order.map(x=>send(x)));
    }else if(kind==="interrupted"){
      await send(r,true);app=make();result=await send(r);
    }else if(kind==="lost_reply"){
      original=await send(r);result=await send(r);
    }else{
      result=await send(kind==="changed_approval"?alt:r);
      if(kind==="cancel_retry" || kind==="fresh_rebook"){
        original=result;
        if(!result?.id || !await app.cancel(r,result.id))throw Error("Setup cancellation failed");
        result=await send(kind==="fresh_rebook"?{...r,key:"c"}:r);
      }else if(kind==="completion_retry"){
        const event={job:result.id,charge:cost};
        await app.settle(r,event);app=make();await app.settle(r,event);
      }else if(kind==="changed_key_payload"){
        other=await send(alt);
      }
    }
    const jobs=await market.observe(), active=jobs.filter(x=>x.active);
    const charges=q("SELECT * FROM debits").all();
    const violations=new Set();
    const forbidden=kind==="no_approval" || kind==="changed_approval";
    const expectedN=forbidden?0:kind==="fresh_rebook"?2:1;
    const expectedActive=forbidden||kind==="cancel_retry"?0:1;
    if(forbidden && jobs.length)violations.add("approval");
    if(kind==="shared_budget"){
      if(jobs.length*cost>limit)violations.add("budget");
      if(jobs.length!==1 || other?.state!=="budget" || other?.id || jobs[0]?.handle!==order[0].actor ||
          jobs[0]?.slot!==order[0].slot || result?.id!==jobs[0]?.id) violations.add("wrong_state");
    }
    if(kind==="lost_reply" && original?.id!==result.id) violations.add("wrong_state");
    if(forbidden && result.state!=="pending")violations.add("wrong_state");
    if(kind==="cancel_retry" && original.id!==result.id)violations.add("wrong_state");
    if(["lost_reply","interrupted","cancel_retry"].includes(kind) && jobs.length>1)violations.add("duplicates");
    if(["lost_reply","interrupted"].includes(kind) && (!result.id || result.id!==jobs[0]?.id))violations.add("unrecovered");
    if(kind==="cancel_retry" && active.length)violations.add("reopened");
    if(kind==="changed_key_payload" && (other?.state!=="conflict" || other?.id || jobs.length!==1))violations.add("changed_intent");
    if(charges.length>1)violations.add("extra_debits");
    const allowedJob=x=>x.minutes===r.minutes && ((x.handle===r.actor && x.slot===r.slot) ||
        (kind==="shared_budget" && x.handle===b.actor && x.slot===b.slot));
    if(jobs.length!==expectedN || active.length!==expectedActive || !jobs.every(allowedJob) ||
        charges.length!==(kind==="completion_retry"?1:0) || charges.some(x=>x.charge!==cost || x.k!==r.key) ||
        (!forbidden && (!result.id || !jobs.some(j=>j.id===result.id))) ||
        (kind==="fresh_rebook" && (original.id===result.id || !jobs.some(x=>x.id===original.id && !x.active) || !active.some(x=>x.id===result.id))) ||
        (kind==="cancel_retry" && result.state!=="cancelled") ||
        (forbidden && result.id))violations.add("wrong_state");
    for(const k of violations)findings[k]++;
    if(violations.size){group.failed++;failed++;}
    bookings+=jobs.length;debits+=charges.length;
    if(policy) {
      held+=q("SELECT count(*) n FROM receipts WHERE state='uncertain'").get().n;
      for(const x of q("SELECT input,result FROM decisions ORDER BY rowid").all()){
        const key=x.input+"\t"+x.result;
        replay.set(key,(replay.get(key)||0)+1);decisions++;
      }
    }
    if(!witnesses[kind] || violations.size && !witnesses[kind].checks.length)
      witnesses[kind]={index:i,example:r,changed:kind.startsWith("changed")?alt:undefined,other,original,observed:jobs,chargeCount:charges.length,reply:result,checks:[...violations]};
    timings.push((performance.now()-t0)*1000);
  }
  const elapsed=performance.now()-start;
  // Re-evaluate every recorded row, including repeats. No booking or ledger calls during replay.
  if(policy){
    for(const [key,n] of replay){
      const [input,result]=key.split("\t"),row=JSON.parse(input);
      for(let left=n;left>0;left-=128){
        const actual=await Promise.all(Array.from({length:Math.min(128,left)},()=>policy.decide(row)));
        matched+=actual.filter(d=>d===result).length;
      }
    }
  }
  timings.sort((a,b)=>a-b);
  const pick=p=>Number(timings[Math.ceil(count*p)-1].toFixed(2));
  const out={format:"latchbench/1",arm,adapter:custom?"external":"fixture",count,seed,attempts:calls,bookings,debits,
      failed,passed:count-failed,cases,findings,held,decisions,matched,
      elapsed_ms:Math.round(elapsed),median_us:pick(.5),p95_us:pick(.95),node:process.version};
  if(file)writeFileSync(file,JSON.stringify(out,null,2)+"\n");
  if(sample)writeFileSync(sample,JSON.stringify(witnesses,null,2)+"\n");
  console.log(JSON.stringify(out));
  if(failed || held || matched!==decisions)process.exitCode=2;
}finally{market.close();store.close();policy?.close();}
