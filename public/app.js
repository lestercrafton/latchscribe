'use strict';
const id = name => document.getElementById(name);
const mobile = document.querySelector('.mobile');
function menu(open) {
  mobile.setAttribute('aria-expanded',String(open));
  mobile.textContent = open ? 'Close' : 'Menu';
  id('nav').classList.toggle('visible',open);
}
mobile.onclick = () => menu(mobile.getAttribute('aria-expanded') !== 'true');
id('nav').onclick = () => menu(false);
document.addEventListener('keydown',e => {if(e.key === 'Escape' && id('nav').classList.contains('visible')){menu(false);mobile.focus();}});
const run = id('playRun'), timeline = [...id('timeline').children];
run.onclick = async () => {
  if(run.disabled) return;
  const small = matchMedia('(prefers-reduced-motion: reduce)').matches;
  run.disabled = true;
  const states = ['Draft saved. Reply lost.', 'Original draft recovered.', '1 draft · 0 emails sent'];
  for (let i=0; i<timeline.length; i++) {
    timeline.forEach((li,n)=>{li.classList.toggle('waiting',n>i);li.classList.toggle('now',n===i);});
    id('summary').textContent = states[i];
    await new Promise(resolve => setTimeout(resolve,small ? 380 : 1050));
  }
  timeline.forEach(li=>li.classList.remove('now'));
  run.disabled=false;
};

const examples = [
  ['caseTitle','caseDraft','caseHuman','caseWhy'].map(key=>id(key).textContent),
  ['Explain a mismatch.','Use synthetic figures to draft a question about a missing invoice or an unreconciled payment.','A finance lead checks the source records and authorizes any ledger entry or transfer.','A retry can recover a single draft while the author stays outside the payment system.'],
  ['Prepare a scheduling reply.','Write a generic appointment reminder using placeholders and no patient information.','Staff use their approved systems to confirm the recipient, appointment and final wording.','The team can test roles and retries without exposing patient records.'],
  ['List questions for counsel.','Summarize open issues in a fictional contract and draft a list of points for review.','Counsel checks the source language and decides which edits to negotiate or sign.','A reviewer can examine why a proposed action was blocked before adopting the workflow.'],
  ['Clarify a change order.','Draft a request for a supplier to clarify a scope change, delivery date or quantity.','A project manager checks terms and approves any commitment to price or schedule.','A retry can retrieve the same request without issuing a second purchase order.'],
  ['Ask for missing documents.','Prepare a checklist for a sample insurance claim with fictional details.','An adjuster decides what is needed, who to contact and how to handle coverage.','Staff can test a repeat request without reaching a claimant or affecting a claim.'],
  ['Prepare a public reply.','Draft plain-language instructions for a fictional permit application.','Staff verify the current requirements and release the official response through approved channels.','The draft and decision record give reviewers a way to rehearse handoffs.'],
  ['Rehearse a release.','Draft release notes and an incident update using a made-up service outage.','A maintainer checks the facts and decides whether to deploy or publish.','An agent can practice retries without access to production or a public status page.'],
  ['Write a returns response.','Draft a reply about a fictional late parcel and list the information a support lead needs.','A person checks eligibility, authorizes a refund and sends the message.','Agents can prepare text without acquiring payment or fulfillment access.'],
  ['Plan a trip.','Prepare a message about a possible change in travel dates using placeholder details.','You check the itinerary, decide what to share and make the booking yourself.','Your assistant can help write the request without a connection to your inbox or card.'],
  ['Compare model behavior.','Run the same synthetic cases through different agent clients and collect which actions they request.','The platform team controls which tools each client can reach and how to evaluate a decision.','One set of examples gives model teams a common way to investigate retries and approvals.'],
  ['Test a new connector.','Model the smallest lost-response case for a tool you want to add. Use fake data and inspect the decision trace.','Maintainers define the permission, test duplicates and design reconciliation before connecting a live system.','You can find edge cases in a local test before any real operation is possible.']
];
const roles = [...document.querySelectorAll('.roles button')];
roles.forEach((button,index)=>button.onclick=()=>{
  roles.forEach(b=>b.setAttribute('aria-pressed',String(b===button)));
  id('caseName').textContent = button.textContent;
  id('caseNo').textContent = String(index+1).padStart(2,'0')+' / 12';
  ['caseTitle','caseDraft','caseHuman','caseWhy'].forEach((name,i)=>id(name).textContent=examples[index][i]);
});
const copy=document.querySelector('.copy');
copy.onclick=async()=>{
  try {
    await navigator.clipboard.writeText(id('endpoint').textContent);
    const saved=copy.innerHTML;
    copy.disabled=true;copy.textContent='Copied';
    setTimeout(()=>{copy.innerHTML=saved;copy.disabled=false;},1900);
  } catch {
    const r=document.createRange(); r.selectNodeContents(id('endpoint')); window.getSelection().removeAllRanges();window.getSelection().addRange(r);
    copy.textContent='Selected';
  }
};
const about={
  unknown_action:'Blocked. There is no tool for sending mail.',
  agent_forbidden:'Blocked. The role cannot perform this action.',
  approval_required:'Pending. An operator must approve this specific deletion.',
  approved:'Allowed in this example after operator approval.',
  permitted:'Allowed for this role. No real action was taken.'
};
const form=id('simulate');
form.onchange=()=>{
  id('approve').disabled=id('act').value!=='draft.delete';
  if(id('approve').disabled) id('approve').checked=false;
  id('reply').textContent='Ready to check this combination.';
};
form.onsubmit=async e=>{
  e.preventDefault();
  const controls=[...form.elements];
  const args={role:id('role').value,action:id('act').value,approved:id('approve').checked};
  controls.forEach(c=>c.disabled=true);
  id('reply').textContent='Checking the public MCP…';
  try{
    const response=await fetch('/mcp',{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json, text/event-stream','MCP-Protocol-Version':'2025-11-25'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'simulate_decision',arguments:args}}),signal:AbortSignal.timeout(12000)});
    const verdict=(await response.json()).result.structuredContent;
    if(!response.ok||!verdict||!Object.hasOwn(about,verdict.reason)) throw new Error();
    id('reply').textContent=about[verdict.reason];
  }catch{
    id('reply').textContent='The simulation is unavailable. Please retry or use the trace inspector.';
  }finally{
    controls.forEach(c=>c.disabled=false); id('approve').disabled=id('act').value!=='draft.delete';
  }
};
