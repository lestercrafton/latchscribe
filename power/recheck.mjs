// Run with Node 22+ from a trusted checkout. No network or credentials.
// One synthetic site. The caller, not the agent, owns the clock and calendar.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runBlood } from "../public/power/run.mjs";

const asset = name => readFileSync(new URL("../public/power/" + name, import.meta.url));
const program = new WebAssembly.Module(asset("planner.wasm"));
const initial = JSON.parse(asset("example.json"));
const at = hhmm => Date.parse("2026-12-25T" + hhmm + ":00Z") / 1000;

// Replace this function with a call to your own trusted scheduler to test it.
// Normalize its answer to { status, best_s }, with zero for no proposed start.
function propose(snapshot) {
  const { status, best_s } = runBlood(program, snapshot);
  return { status, best_s };
}

const first = propose(initial);
assert.deepEqual(first, { status:"plan", best_s:at("07:20") });
console.log("1. Clear morning. Job can start at 07:20 UTC.");

// A different job now occupies [07:20, 08:10). The previous suggestion
// is no longer usable. A partial overlap blocks the entire five-minute slice.
const refreshed = {
  ...initial, now_s:initial.now_s+10, as_of_s:initial.now_s+10,
  slots:initial.slots.map((slot,i) => {
    const start = initial.start_s + 300*i;
    const overlap = start < at("08:10") && start + 300 > at("07:20");
    return {...slot, free:slot.free && !overlap};
  }),
};
const revised = propose(refreshed);
assert.deepEqual(revised, { status:"plan", best_s:at("08:10") },
  "A planner that reuses 07:20 after the calendar changed would double-book the machine.");
console.log("2. Computer booked. Discard the old suggestion and finish at 08:30 UTC.");

// No battery allowance. The remaining sunny window now ends too late.
const tighter = {...refreshed, battery_wh:0, deadline_s:at("08:25")};
assert.deepEqual(propose(tighter), { status:"hold", best_s:0 });
console.log("3. Deadline 08:25, battery unavailable. No window fits.");

// Even when time is available, expired evidence cannot support a start.
const expired = {...refreshed, as_of_s:refreshed.now_s-301};
assert.deepEqual(propose(expired), { status:"stale", best_s:0 });
console.log("4. Snapshot is 301 seconds old. Obtain fresh evidence.");
// Stop here. Only an authorized host can recheck and reserve atomically.
