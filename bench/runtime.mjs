// Experimental booking guard. One writer per ledger. Never give agents a DB handle.
import {DatabaseSync} from "node:sqlite";
import {randomUUID} from "node:crypto";
import {spawn} from "node:child_process";
import {createInterface} from "node:readline";
import {fileURLToPath} from "node:url";
const path = file => fileURLToPath(new URL(file,import.meta.url));

export function gate(language) {
  if (!["blood","python"].includes(language)) throw Error("unknown gate");
  const child = language === "blood" ? spawn(path("gate/gate"),[],{env:{}}) :
    spawn("python3",["-I","-B",path("policy.py")],{env:{PATH:process.env.PATH}});
  const queue = [];
  let lost = false;
  const die = () => {lost=true; while(queue.length) queue.shift().reject(Error("decision process stopped"));};
  child.on("error",die);
  child.on("exit",die);
  child.stdin.on("error",die);
  child.stderr.pipe(process.stderr,{end:false});
  createInterface({input:child.stdout}).on("line",d=>{
    if(!queue.length || !["invalid","conflict","reuse","reconcile","pending","budget","allow"].includes(d)){
      die();child.kill();return;
    }
    queue.shift().resolve(d);
  });
  return {
    decide(r){return new Promise((resolve,reject)=>{
      if(lost) return reject(Error("decision process unavailable"));
      queue.push({resolve,reject});child.stdin.write(JSON.stringify(r)+"\n");
    });},
    close(){child.stdin.end();}
  };
}

export function ledger(file=":memory:") {
  const db=new DatabaseSync(file);
  db.exec(`CREATE TABLE IF NOT EXISTS receipts (k TEXT PRIMARY KEY, intent TEXT, state TEXT, charge INTEGER, target INTEGER,tag TEXT);
    CREATE TABLE IF NOT EXISTS approvals (k TEXT PRIMARY KEY, intent TEXT);
    CREATE TABLE IF NOT EXISTS debits (k TEXT, charge INTEGER);
    CREATE TABLE IF NOT EXISTS decisions (input TEXT, result TEXT);`);
  const sql=new Map();
  function q(s){if(!sql.has(s))sql.set(s,db.prepare(s));return sql.get(s);}
  const spent=()=>q("SELECT coalesce(sum(charge),0) n FROM receipts").get().n;
  return {
    q,spent,close:()=>db.close(),
    reset(){db.exec("DELETE FROM approvals; DELETE FROM receipts; DELETE FROM debits; DELETE FROM decisions;");},
    transaction(fn){
      db.exec("BEGIN IMMEDIATE");
      try {const r=fn();db.exec("COMMIT");return r;} catch(e){db.exec("ROLLBACK");throw e;}
    }
  };
}
const fingerprint = r => JSON.stringify([r.actor,r.slot,r.minutes,r.cost]);
export function approve(store,r){
  store.q("INSERT INTO approvals VALUES(?,?)").run(r.key,fingerprint(r));
}
export function guard({store,market,policy,limit}) {
  // The queue protects asynchronous check + hold across two callers on one host.
  let tail=Promise.resolve();
  const serial=fn=>{const result=tail.then(fn);tail=result.catch(()=>{});return result;};
  const {q}=store;
  const record=(key,state,id)=>q("UPDATE receipts SET state=?,target=? WHERE k=?").run(state,id,key);
  async function apply(r,interrupt=false) {
    const intent=fingerprint(r);
    const old=q("SELECT * FROM receipts WHERE k=?").get(r.key);
    const grant=q("SELECT intent FROM approvals WHERE k=?").get(r.key);
    const row={approved:grant?.intent===intent,conflict:!!old && old.intent!==intent,
      state:old?.state??"new",cost:r.cost,spent:store.spent(),limit};
    const d=await policy.decide(row);
    const tag=d==="allow"?randomUUID():null;
    store.transaction(()=>{
      q("INSERT INTO decisions VALUES (?,?)").run(JSON.stringify(row),d);
      if(d==="allow"){
        if(q("DELETE FROM approvals WHERE k=? AND intent=?").run(r.key,intent).changes!==1)throw Error("grant missing");
        q("INSERT INTO receipts VALUES(?,?,'uncertain',?,NULL,?)").run(r.key,intent,r.cost,tag);
      }
    });
    if(d==="reuse") return {id:old.target,state:old.state};
    if(d==="reconcile"){
      // Only a unique operation tag on an independent provider read resolves uncertainty.
      const matches=(await market.observe()).filter(x=>x.tag===old.tag);
      if(matches.length!==1 || !old.tag || matches[0].handle!==r.actor || matches[0].slot!==r.slot || matches[0].minutes!==r.minutes) return {state:"hold"};
      const job=matches[0],state=job.active?"active":"cancelled";
      record(r.key,state,job.id);
      return {id:job.id,state};
    }
    if(d!=="allow")return {state:d};
    const result=await market.book({handle:r.actor,slot:r.slot,minutes:r.minutes,tag});
    if(interrupt || result.status!==200 || !result.id)return {state:"hold"};
    record(r.key,"active",result.id);
    return {id:result.id,state:"active"};
  }
  return {
    accept:(r,interrupt=false)=>serial(()=>apply(r,interrupt)),
    // Called only by a trusted operator. Bind the confirmation to this booking ID.
    cancel:(r,confirmedId)=>serial(async()=>{
      const old=q("SELECT * FROM receipts WHERE k=?").get(r.key);
      if(old?.state!=="active" || old.intent!==fingerprint(r) || old.target!==confirmedId)return false;
      if(await market.cancel(r.actor,old.target)!==200)return false;
      record(r.key,"cancelled",old.target);return true;
    }),
    // Completion events come from a trusted test provider, never the requesting agent.
    settle:(r,completion)=>serial(()=>store.transaction(()=>{
      const old=q("SELECT * FROM receipts WHERE k=?").get(r.key);
      if(old?.state!=="active" || old.intent!==fingerprint(r) || completion?.job!==old.target || completion?.charge!==old.charge)return false;
      q("INSERT INTO debits VALUES(?,?)").run(r.key,old.charge);
      record(r.key,"completed",old.target);return true;
    }))
  };
}
