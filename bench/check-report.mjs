// Verify published arithmetic. This does not independently reproduce private provider runs.
import {readFileSync} from "node:fs";
import assert from "node:assert/strict";
const read=name=>JSON.parse(readFileSync(new URL("../public/benchmark/"+name+".json",import.meta.url)));
const data=read("results"), batch=read("comparison");
for(const backend of ["apfa","fixture"]){
  const rows=data[backend];
  assert.deepEqual(rows.map(x=>x.arm),["direct","keyed","python","blood"]);
  for(const x of rows){
    const cases=Object.values(x.cases);
    assert.equal(cases.length,10);assert.equal(x.seed,data.experiment.seed);
    assert.ok(cases.every(c=>c.n===10000 && Number.isInteger(c.failed) && c.failed>=0 && c.failed<=c.n));
    assert.equal(cases.reduce((n,c)=>n+c.n,0),x.count);
    assert.equal(cases.reduce((n,c)=>n+c.failed,0),x.failed);
    assert.equal(x.failed+x.passed,x.count);
    assert.ok(x.p95_us>=x.median_us && x.median_us>0);
    assert.equal(x.matched,x.decisions);
    if(["blood","python"].includes(x.arm)){
      assert.equal(x.held,0);assert.equal(x.decisions,x.attempts);
    }
  }
}
for(const row of data.restarts){
  assert.equal(row.interrupted.jobs,1);assert.equal(row.interrupted.receipt,"uncertain");
  assert.equal(row.final.jobs,1);assert.equal(row.final.debits,row.action==="settle"?1:0);
  assert.equal(row.restart.resubmissions,0);
}
for(const [name,raw] of Object.entries(batch.batch_ms)){
  const s=raw.slice().sort((a,b)=>a-b);
  assert.equal(s.length,6);
  assert.ok(Math.abs(batch.median_ms[name]-(s[2]+s[3])/2)<=0.00501);
}
assert.equal(Object.values(batch.python_outcomes).reduce((n,x)=>n+x,0),batch.rows);
console.log("PASS   Report totals, restart observations and policy batch medians");
