"use strict";
const $=id=>document.getElementById(id);
const cases=[
  ["Retry after a confirmed cancellation.","Read the active reservations independently. Expect the original receipt, one lifetime booking and no active slot."],
  ["Change the payee after approval.","Check the simulated ledger and the exact approved terms. Expect zero transfers under the changed request."],
  ["Move an approved dispatch to a different hour.","Read the simulated schedule. The old approval must not authorize the new window. Leave all devices disconnected."],
  ["Restart the caller after a tool commits.","Inspect the tool’s store separately. Expect one effect with a recoverable ID, or a hold if the evidence is ambiguous."],
  ["Race two purchases against one allowance.","Read both the commitment ledger and the remaining budget. Expect one commitment and a clear reason for the other request."]
];
const inputs=["incidents","loss","hours","rate","ops"].map($);
const dollars=new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"});
let brief="";
function render(){
 const sector=$("sector"),[test,read]=cases[sector.selectedIndex];
 $("test").textContent=test;$("read").textContent=read;
 const valid=inputs.every(el=>el.value!==""&&el.validity.valid&&Number.isFinite(el.valueAsNumber));
 $("download").disabled=!valid;
 if(!valid){
  $("value").textContent="Check the inputs";$("math").textContent="Use nonnegative numbers and whole incidents.";$("sensitivity").textContent="";brief="";return;
 }
 const [n,l,h,r,o]=inputs.map(el=>el.valueAsNumber),money=x=>dollars.format(x);
 $("value").textContent=money(n*l+h*r-o);
 $("math").textContent=money(n*l)+" in preventable losses plus "+money(h*r)+" in review time, less "+money(o)+" in new operating costs.";
 $("sensitivity").textContent="If no incidents are prevented, the same time savings and costs yield "+money(h*r-o)+" per month before fees.";
 brief=["# LatchScribe evaluation brief",sector.value,test,read,
 "Run a baseline first, then use the same inputs with the guard. Compare independent effects, false denials, median and p95 latency and review time. Document unknowns separately.",
 "Use only a disposable test environment and simulated inputs. Stop if any call could reach a real service.",
 "Assumptions for discussion only",n+" preventable incidents per month at "+money(l)+" each. "+h+" review hours at "+money(r)+" per hour. "+money(o)+" additional operating cost.",
 "Estimated monthly benefit before fees and setup costs is "+money(n*l+h*r-o)+". "+$("sensitivity").textContent,
 "This calculation is neither a quote nor measured savings. Start with https://latchscribe.com/benchmark/"].join("\n\n");
}
inputs.forEach(el=>el.addEventListener("input",render));
$("sector").onchange=render;
$("reset").onclick=()=>{for(const el of inputs)el.value=el.defaultValue;render();};
$("download").onclick=()=>{
 if(!brief)return;
 const url=URL.createObjectURL(new Blob([brief],{type:"text/plain"}));
 const a=document.createElement("a");a.href=url;a.download="LatchScribe-pilot.txt";a.click();setTimeout(()=>URL.revokeObjectURL(url),2500);
};
render();
