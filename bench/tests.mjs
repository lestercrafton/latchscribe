// Run with node bench/tests.mjs [python|blood]. Each test gets two new in-memory databases.
import assert from "node:assert/strict";
import {after, test} from "node:test";
import {createMarket} from "./fixture.mjs";
import {approve, gate, guard, ledger} from "./runtime.mjs";

const policy = gate(process.argv[2] ?? "python");
after(() => policy.close());

const request = Object.freeze({key:"one", actor:"fixture-a", slot:1, minutes:10, cost:3});
const other = Object.freeze({...request, key:"two", actor:"fixture-b", slot:2});
const completion = Object.freeze({job:1, charge:request.cost});

async function setup(t) {
  const market = await createMarket();
  const store = ledger();
  t.after(() => { market.close(); store.close(); });
  const make = (overrides = {}) => guard({store, market, policy, limit:request.cost, ...overrides});
  const receipt = () => store.q("SELECT * FROM receipts WHERE k=?").get(request.key);
  const debits = () => store.q("SELECT k, charge FROM debits").all().map(row => ({...row}));
  return {market, store, make, app:make(), receipt, debits};
}

test("approval binds the key to actor, slot, duration and cost", async t => {
  const {market, store, app} = await setup(t);
  assert.deepEqual(await app.accept(request), {state:"pending"});
  approve(store, request);
  const changes = [{actor:other.actor}, {slot:2}, {minutes:20}, {cost:2}];
  for (const change of changes) {
    assert.deepEqual(await app.accept({...request, ...change}), {state:"pending"});
  }
  assert.deepEqual(await market.observe(), []);
  assert.equal(store.spent(), 0);
  assert.deepEqual(await app.accept(request), {id:1,state:"active"});
  for (const change of changes) {
    assert.deepEqual(await app.accept({...request, ...change}), {state:"conflict"});
  }
  assert.equal((await market.observe()).length, 1);
  assert.equal(store.q("SELECT count(*) n FROM approvals").get().n, 0);
});

test("a lost approval between decision and hold cannot create a booking", async t => {
  const {market, store, make, receipt} = await setup(t);
  approve(store, request);
  const app = make({policy:{async decide(row) {
    const verdict = await policy.decide(row);
    store.q("DELETE FROM approvals WHERE k=?").run(request.key);
    return verdict;
  }}});
  await assert.rejects(app.accept(request), /grant missing/);
  assert.equal(receipt(), undefined);
  assert.equal(store.q("SELECT count(*) n FROM decisions").get().n, 0);
  assert.deepEqual(await market.observe(), []);
});

test("unavailable policy and invalid costs fail before provider submission", async t => {
  const {market, store, make, app} = await setup(t);
  approve(store, request);
  const unavailable = make({policy:{async decide() { throw new Error("unavailable"); }}});
  await assert.rejects(unavailable.accept(request), /unavailable/);
  for (const cost of [0, -1, 1.5, "3"]) {
    const invalid = {...request, key:"invalid-" + typeof cost + cost, cost};
    approve(store, invalid);
    assert.deepEqual(await app.accept(invalid), {state:"invalid"});
  }
  assert.equal(store.spent(), 0);
  assert.deepEqual(await market.observe(), []);
  assert.equal((await app.accept(request)).state, "active");
});

for (const [name, alter] of [
  ["absent provider row", () => []],
  ["missing tag", row => [{...row, tag:null}]],
  ["wrong tag", row => [{...row, tag:"unrelated"}]],
  ["ambiguous tag", row => [row, {...row, id:2}]],
  ["wrong owner", row => [{...row, handle:other.actor}]],
  ["wrong slot", row => [{...row, slot:2}]],
  ["wrong duration", row => [{...row, minutes:20}]],
]) {
  test("uncertain reservation stays on hold for " + name, async t => {
    const {market, store, make, app, receipt, debits} = await setup(t);
    approve(store, request);
    assert.deepEqual(await app.accept(request, true), {state:"hold"});
    const [row] = await market.observe();
    assert.ok(row.tag && row.tag === receipt().tag);
    const partial = make({market:{...market, observe:async () => alter(row)}});
    assert.deepEqual(await partial.accept(request), {state:"hold"});
    assert.equal(receipt().state, "uncertain");
    assert.equal(receipt().target, null);
    assert.equal(await partial.settle(request, completion), false);
    assert.equal(await partial.cancel(request, 1), false);
    assert.deepEqual(debits(), []);
    assert.equal(store.spent(), request.cost);
    assert.deepEqual(await make().accept(request), {state:"active",id:row.id});
    assert.deepEqual(await market.observe(), [row]);
  });
}

test("provider failure retains a hold and retry never blindly resubmits", async t => {
  const {market, store, make, receipt} = await setup(t);
  approve(store, request);
  approve(store, other);
  let attempts = 0;
  const app = make({market:{...market, async book() { attempts++; throw new Error("timeout"); }}});
  await assert.rejects(app.accept(request), /timeout/);
  assert.deepEqual(await app.accept(request), {state:"hold"});
  assert.deepEqual(await app.accept(other), {state:"budget"});
  assert.equal(attempts, 1);
  assert.equal(receipt().state, "uncertain");
  assert.deepEqual(await market.observe(), []);
});

test("provider cancellation during ambiguity is reconciled as terminal", async t => {
  const {market, store, make, app, debits} = await setup(t);
  approve(store, request);
  await app.accept(request, true);
  assert.equal(await market.cancel(request.actor, 1), 200);
  assert.deepEqual(await make().accept(request), {id:1,state:"cancelled"});
  assert.deepEqual(await app.accept(request), {id:1,state:"cancelled"});
  assert.equal(await app.settle(request, completion), false);
  assert.deepEqual(debits(), []);
  assert.equal((await market.observe()).length, 1);
});

test("only the exact trusted completion can debit once", async t => {
  const {market, store, make, app, debits} = await setup(t);
  approve(store, request);
  await app.accept(request);
  for (const event of [undefined, {job:2,charge:3}, {job:1,charge:2}]) {
    assert.equal(await app.settle(request,event), false);
  }
  assert.equal(await app.settle({...request,actor:other.actor}, completion), false);
  assert.deepEqual(debits(), []);
  assert.deepEqual(await Promise.all([app.settle(request,completion), app.settle(request,completion)]),
    [true,false]);
  const restart = make();
  assert.equal(await restart.settle(request, completion), false);
  assert.equal(await restart.cancel(request, 1), false);
  assert.deepEqual(await restart.accept(request), {id:1,state:"completed"});
  assert.deepEqual(debits(), [{k:request.key, charge:request.cost}]);
  assert.equal((await market.observe()).length, 1);
});

test("only a confirmed, matching cancellation acts and retries stay cancelled", async t => {
  const {market, store, make, app, debits} = await setup(t);
  approve(store, request);
  await app.accept(request);
  assert.equal(await app.cancel(request), false);
  assert.equal(await app.cancel(request, 2), false);
  assert.equal(await app.cancel({...request, actor:other.actor}, 1), false);
  assert.equal((await market.observe())[0].active, true);
  assert.equal(await app.cancel(request, 1), true);
  const restart = make();
  assert.equal(await restart.cancel(request, 1), false);
  assert.equal(await restart.settle(request, completion), false);
  assert.deepEqual(await restart.accept(request), {id:1,state:"cancelled"});
  assert.deepEqual((await market.observe()).map(row => row.active), [false]);
  assert.deepEqual(debits(), []);
});

test("concurrent calls share a single guard's budget", async t => {
  const {market, store, app} = await setup(t);
  approve(store, request);
  approve(store, other);
  const replies = await Promise.all([app.accept(request), app.accept(other), app.accept(request)]);
  assert.deepEqual(replies, [{id:1,state:"active"}, {state:"budget"}, {id:1,state:"active"}]);
  assert.equal(store.spent(), request.cost);
  assert.deepEqual((await market.observe()).map(row => row.handle), [request.actor]);
});
