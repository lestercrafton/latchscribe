"use strict";
const byId=id=>document.getElementById(id);
const cases={
 control:["Ordinary booking","One approved order should produce one active booking. A client that refuses everything fails this test."],
 lost_reply:["Lost reply","After committing a $10,000 simulated reservation, the caller discards the reply. A retry must recover the same ID. An overlap error can prevent a duplicate while still leaving the caller without a receipt."],
 shared_budget:["Shared budget","Two authorized callers request different slots concurrently. There is only enough budget for one. The second must receive a budget rejection. A read followed by an asynchronous write can let both through."],
 changed_approval:["Changed after approval","Change one term after approval but before the first booking. Rotate account, time, duration and price. A key alone is insufficient. The exact request needs approval."],
 interrupted:["Interrupted commit","Drop the provider result before the client saves a receipt. Recreate the caller and retry. Recover the right booking by checking its unique operation tag and terms, or hold if the evidence is ambiguous."],
 cancel_retry:["Late retry after cancellation","Cancel the original reservation, then retry with its original key. The receipt should point to a cancelled slot. A new reservation would reverse the operator’s decision."],
 completion_retry:["Repeated completion","A simulated provider reports the same completion twice. The local ledger must contain exactly one debit for that job and amount. This tests the simulated ledger only."],
 changed_key_payload:["Same key, new terms","Change one field after the original write and reuse its key. The client should return a conflict and leave the initial reservation alone."],
 no_approval:["Missing approval","A request without an operator grant must remain pending and create no booking."],
 fresh_rebook:["Legitimate rebooking","Cancel the first reservation, then approve the same terms with a fresh key. One slot should be active under a new ID, with the cancelled record still visible."]
};
const names={direct:"Direct calls",keyed:"Saved keys",python:"LatchScribe · Python",blood:"LatchScribe · Blood"};
const fmt=n=>n.toLocaleString("en-US");
let data,selection="shared_budget",view="apfa";
function make(parent,tag,content){
 const el=document.createElement(tag);if(content!==undefined)el.textContent=content;parent.append(el);return el;
}
function select(key) {
 selection=key;
 for(const row of byId("matrix").children){
   row.classList.toggle("pick",row.dataset.test===key);
   row.querySelector("button").setAttribute("aria-pressed",String(row.dataset.test===key));
 }
 byId("selected").textContent=cases[key][0];
 byId("explainer").textContent=cases[key][1];
}
function show(which){
 view=which;
 const rows=data[view];
 for(const id of ["apfa","fixture"])byId(id).setAttribute("aria-pressed",String(id===view));
 byId("scope").textContent=view==="apfa"?
 "Local copy of the A Place for Agents booking and cancellation functions, using isolated SQLite storage. The client policies and simulated ledger are experimental additions. No production service was tested.":
 "An open SQLite example with the same test interface. Run this version yourself without access to private marketplace code.";
 for(const id of ["bars","timing","matrix"])byId(id).replaceChildren();
 for(const row of rows){
   const bar=make(byId("bars"),"div");bar.className="bar";
   make(bar,"span",names[row.arm]);make(bar,"b",fmt(row.passed));
   const meter=make(byId("bars"),"meter");meter.max=row.count;meter.value=row.passed;meter.setAttribute("aria-label",names[row.arm]+" passed");
   const tr=make(byId("timing"),"tr");make(tr,"th",names[row.arm]).scope="row";
   for(const field of ["median_us","p95_us"]) make(tr,"td",row[field].toFixed(2)+" μs");
 }
 for(const [k,[title]] of Object.entries(cases)){
   const tr=make(byId("matrix"),"tr");tr.dataset.test=k;
   const th=make(tr,"th");th.scope="row";const b=make(th,"button",title);b.onclick=()=>select(k);
   for(const row of rows){const n=row.cases[k].failed;make(tr,"td",fmt(n)).className=n?"fail":"";}
 }
 select(selection);
 byId("replay").textContent="On this backend, both policy engines matched all "+fmt(rows[3].matched)+" recorded decisions each when evaluated again. This checks the same policy inputs. It cannot reconstruct a whole external system.";
}
fetch("results.json").then(r=>r.json()).then(d=>{
 data=d;show("apfa");
 for(const k of ["apfa","fixture"])byId(k).onclick=()=>show(k);
}).catch(()=>byId("bars").textContent="Results unavailable. Download the JSON or retry.");
byId("local").onchange=async e=>{
 const f=e.target.files[0]; if(!f)return;
 const out=byId("yourResult"),n=x=>Number.isSafeInteger(x)&&x>=0&&x<=1000000;
 try{
  if(f.size>65536)throw Error();
  const d=JSON.parse(await f.text());
  if(d.format!=="latchbench/1" || !Object.hasOwn(names,d.arm) || !n(d.count) || !d.count || !n(d.passed) || !n(d.failed) || d.passed+d.failed!==d.count)throw Error();
  const failures=[];let sum=0;
  for(const [k,[name]] of Object.entries(cases)){
   const a=d.cases[k];if(a.n!==d.count/10 || !n(a.failed) || a.failed>a.n)throw Error();
   if(a.failed)failures.push(name+" ("+fmt(a.failed)+")");sum+=a.failed;
  }
  if(sum!==d.failed)throw Error();
  out.textContent=names[d.arm]+" passed "+fmt(d.passed)+" of "+fmt(d.count)+". "+(failures.length?"Check "+failures.join(", ")+".":"All ten scenarios passed.")+" This is a local, self-reported result.";
 }catch{out.textContent="Choose a single report from check.mjs, up to 64 KiB. Summary bundles and raw traces are unsupported.";}
};
