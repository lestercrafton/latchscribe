"use strict";

// node tests/mcp_http.js                            (local HTTP and validation tests)
// node tests/mcp_http.js https://latchscribe.com/mcp (public fixture smoke test)
const assert = require("node:assert/strict");
const { createServer } = require("node:http");
const { once } = require("node:events");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");

const MODERN = "2026-07-28";
const LEGACY = "2025-11-25";
const CLIENT = { name: "latchscribe-smoke", version: "1.0.0" };
const PREFIX = "io.modelcontextprotocol/";
const ORIGIN = "https://latchscribe.com";
let endpoint, counter = 0;
const headers = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };

async function request(body, { status = 200, method = "POST", extra = {} } = {}) {
  const response = await fetch(endpoint, {
    method, headers: { ...headers, ...extra }, redirect: "error", signal: AbortSignal.timeout(15000),
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  const wire = await response.text();
  assert.equal(response.status, status, method + " " + (body?.method || "transport") +
    " expected HTTP " + status + ", got " + response.status);
  if (status === 202 || status === 204) {
    assert.equal(wire, "");
    return;
  }
  assert.match(response.headers.get("content-type"), /^application\/json/);
  const result = JSON.parse(wire);
  assert.equal(result.jsonrpc, "2.0");
  if (body?.id && status === 200) assert.equal(result.id, body.id);
  return result;
}

async function rpc(method, params = {}, version = LEGACY) {
  const extra = {};
  if (version) extra["MCP-Protocol-Version"] = version;
  if (version === MODERN) {
    extra["Mcp-Method"] = method;
    if (params.name || params.uri) extra["Mcp-Name"] = params.name || params.uri;
    params = { ...params, _meta: { [PREFIX + "protocolVersion"]: MODERN,
      [PREFIX + "clientInfo"]: CLIENT, [PREFIX + "clientCapabilities"]: {} } };
  }
  const reply = await request({ jsonrpc: "2.0", id: ++counter, method, params }, { extra });
  assert.ok(reply.result, JSON.stringify(reply.error));
  if (version === MODERN) {
    assert.equal(reply.result.resultType, "complete");
    assert.equal(reply.result._meta[PREFIX + "serverInfo"].name, "latchscribe");
  }
  return reply.result;
}

async function tool(name, args = {}, version = LEGACY) {
  const result = await rpc("tools/call", { name, arguments: args }, version);
  assert.equal(result.isError, false);
  const data = JSON.parse(result.content[0].text);
  assert.deepEqual(result.structuredContent, data);
  assert.match(data.scope, /simulation/i);
  return data;
}

async function smoke() {
  const init = await rpc("initialize", { protocolVersion: LEGACY, clientInfo: CLIENT, capabilities: {} }, null);
  assert.equal(init.protocolVersion, LEGACY);
  assert.equal(init.serverInfo.name, "latchscribe");
  assert.deepEqual(Object.keys(init.capabilities).sort(), ["resources", "tools"]);
  await request({ jsonrpc: "2.0", method: "notifications/initialized" },
    { status: 202, extra: { "MCP-Protocol-Version": LEGACY } });
  assert.deepEqual(await rpc("ping"), {});
  const discovery = await rpc("server/discover", {}, MODERN);
  assert.ok(discovery.supportedVersions.includes(MODERN) && discovery.supportedVersions.includes(LEGACY));
  const { tools } = await rpc("tools/list");
  assert.deepEqual(tools.map(t => t.name), ["get_started", "inspect_trace", "simulate_decision", "plan_compute_demo", "replay_dispatch_demo"]);
  assert.ok(tools.every(t => t.annotations.readOnlyHint && t.inputSchema.additionalProperties === false));
  const intro = await tool("get_started", {}, MODERN);
  assert.equal(intro.links.demo, ORIGIN + "/demo/");
  assert.equal(intro.links.booking, ORIGIN + "/booking/");
  for (const [field, page] of Object.entries({compare:"compare/",workrate:"workrate/",workrateReceipt:"workrate/receipt.json",batchReview:"workrate/operator.html",escrow:"escrow/",escrowData:"escrow/cases.json",escrowPower:"escrow/power/",escrowSamples:"escrow/power/measurements.json",escrowOrder:"escrow/order.json",supply:"supply/",supplyData:"supply/pilot.json",promises:"promises/",evidence:"promises/evidence.json",power:"power/",powerExamples:"power/cases.json",dispatchReview:"power/#records",benchmark:"benchmark/",results:"benchmark/results.json",notes:"notes/",pilots:"pilot/"}))
    assert.equal(intro.links[field], ORIGIN + "/" + page);
  assert.equal(intro.links.source, "https://github.com/lestercrafton/latchscribe");
  const plan = await tool("plan_compute_demo", {}, MODERN);
  assert.equal(plan.start_utc, "2026-12-25T07:20:00.000Z");
  assert.equal(plan.end_utc, "2026-12-25T07:40:00.000Z");
  assert.equal(plan.battery_wh_conserved, 400);
  assert.equal((await tool("plan_compute_demo", { scene:"booked" })).start_utc, "2026-12-25T08:10:00.000Z");
  for(const [args,status] of [[{scene:"clouds", battery_wh:200},"hold"],[{scene:"stale"},"stale"],
    [{scene:"missing",battery_wh:0},"hold"],[{minutes:6,deadline_minutes:9},"hold"]]){
    const data = await tool("plan_compute_demo",args);
    assert.equal(data.decision.status,status);
    assert.ok(!("start_utc" in data));
  }
  const shifted = await tool("replay_dispatch_demo", {record:"6-altered"}, MODERN);
  assert.equal(shifted.report.verdict,"inconsistent");
  assert.equal(shifted.report.replay.delivered_ukwh,319033);
  assert.equal(shifted.report.replay.status,"met");
  const record = await tool("replay_dispatch_demo");
  assert.equal(record.report.verdict,"consistent");
  assert.equal(record.report.replay.delivered_ukwh,322973);
  assert.equal(record.report.signatures,"unverified");
  assert.equal((await tool("replay_dispatch_demo",{record:"2"})).report.replay.status,"partial");
  assert.equal((await tool("replay_dispatch_demo",{record:"5"})).report.reason,"below_start_soc");
  for(const record of ["3","4","7","8"]) {
    const item = await tool("replay_dispatch_demo",{record});
    assert.equal(item.report.verdict,"consistent");
    assert.equal(item.published_ukwh,item.report.replay.delivered_ukwh);
  }
  assert.equal((await tool("replay_dispatch_demo",{record:"1"})).report.reason,"below_historical_start_soc");
  const normal = await tool("inspect_trace");
  assert.deepEqual(normal.trace.events.map(e => e.outcome), ["response_lost", "reused", "blocked"]);
  assert.equal(normal.expectedDivergenceAt, null);
  const changed = await tool("inspect_trace", { scenario: "changed-key" });
  assert.equal(changed.expectedDivergenceAt, 2);
  assert.notEqual(changed.trace.events[0].key, changed.trace.events[1].key);
  const approval = await tool("inspect_trace", { scenario: "approval" });
  assert.deepEqual(approval.trace.events.map(e => e.outcome), ["created", "awaiting_approval", "deleted"]);
  const late = await tool("inspect_trace", { scenario: "late-retry" }, MODERN);
  assert.deepEqual(late.trace, require("../public/examples/late-retry.json"));
  assert.deepEqual(late.trace.events.slice(-2).map(e => e.outcome), ["reused", "missing"]);
  const conflict = await tool("inspect_trace", { scenario: "changed-content" });
  assert.deepEqual(conflict.trace, require("../public/examples/changed-content.json"));
  assert.equal(conflict.trace.events[1].reason, "idempotency_conflict");
  assert.equal(late.expectedDivergenceAt, null);
  assert.equal(conflict.expectedDivergenceAt, null);
  const cases = [
    [{ action: "draft.create", remaining: 1 }, "allow", 0],
    [{ action: "draft.create", remaining: 0 }, "deny", 0],
    [{ action: "draft.create", remaining: 0, retry: true }, "deduplicate", 0],
    [{ action: "draft.delete" }, "pending", 3],
    [{ action: "draft.delete", approved: true }, "allow", 3],
    [{ action: "mail.send", approved: true, retry: true }, "deny", 3],
    [{ action: "draft.read", role: "researcher" }, "deny", 3],
    [{ action: "audit.read", role: "reviewer" }, "allow", 3],
  ];
  for (const [args, decision, remaining] of cases) {
    const data = await tool("simulate_decision", { role: "writer", ...args });
    assert.equal(data.decision, decision);
    assert.equal(data.hypotheticalRemaining, remaining);
  }
  const { resources } = await rpc("resources/list", {}, MODERN);
  const samples = [normal, changed, approval, late, conflict];
  const names = samples.map(sample => sample.scenario);
  assert.deepEqual(tools.find(t => t.name === "inspect_trace").inputSchema.properties.scenario.enum, names);
  const evidenceURI = "latchscribe://evidence/promises-v1";
  const packet = await rpc("resources/read", {uri:evidenceURI}, MODERN);
  assert.deepEqual(JSON.parse(packet.contents[0].text), require("../public/promises/evidence.json"));
  const supplyURI = "latchscribe://evidence/supply-v1";
  const supply = await rpc("resources/read", {uri:supplyURI}, MODERN);
  assert.deepEqual(JSON.parse(supply.contents[0].text), require("../public/supply/pilot.json"));
  const escrowURI = "latchscribe://evidence/escrow-v1";
  const escrow = await rpc("resources/read", {uri:escrowURI}, MODERN);
  assert.deepEqual(JSON.parse(escrow.contents[0].text), require("../public/escrow/cases.json"));
  const compareURI = "latchscribe://evidence/compare-v1";
  const quotes = await rpc("resources/read", {uri:compareURI}, MODERN);
  assert.deepEqual(JSON.parse(quotes.contents[0].text), require("../public/compare/offers.json"));
  const retryURI = "latchscribe://evidence/recount-v1";
  const raw = await rpc("resources/read", {uri:retryURI}, MODERN);
  assert.deepEqual(JSON.parse(raw.contents[0].text), require("../supply/recount-example.json"));
  const workURI = "latchscribe://evidence/workrate-v1";
  const work = await rpc("resources/read", {uri:workURI}, MODERN);
  assert.deepEqual(JSON.parse(work.contents[0].text), require("../public/workrate/receipt.json"));
  assert.deepEqual(resources.map(r => r.uri), ["latchscribe://guide/start", evidenceURI, supplyURI, escrowURI, compareURI, retryURI, workURI,
    ...names.map(name => "latchscribe://examples/" + name)]);
  for (const sample of samples) {
    const uri = "latchscribe://examples/" + sample.scenario;
    const { contents } = await rpc("resources/read", { uri }, MODERN);
    assert.deepEqual(JSON.parse(contents[0].text), sample);
  }
  console.log("PASS   MCP discovery, handshake, ping, five public tools including two Blood replays, all sample traces, role decisions and resources");
}

// Keep the full sweep on loopback. Live smoke checks use a small subset.
async function plannerFixtures() {
  const { scenes, runs } = require("../public/power/cases.json");
  const conditions = ["clear", "booked", "clouds", "missing", "stale"];
  assert.equal(runs.length, 405);
  for (const row of runs) {
    const { scene, watts, minutes, battery_wh, deadline_s, result } = row;
    const data = await tool("plan_compute_demo", {
      scene: conditions[scene], watts, minutes, battery_wh,
      deadline_minutes: (deadline_s - scenes[scene].start_s) / 60,
    });
    assert.deepEqual(data.decision, result);
    if (result.status === "plan") {
      assert.equal(Date.parse(data.start_utc), result.best_s * 1000);
      assert.equal(Date.parse(data.end_utc), (result.best_s + Math.ceil(minutes / 5) * 300) * 1000);
      assert.ok(Date.parse(data.end_utc) <= deadline_s * 1000);
      assert.equal(data.battery_wh_conserved, (result.first_wmin - result.best_wmin) / 60);
    } else {
      assert.ok(!("start_utc" in data) && !("end_utc" in data) && !("battery_wh_conserved" in data));
    }
  }
  console.log("PASS   All 405 planner cases through the local MCP transport");
}

async function localChecks() {
  // Only modern, cacheable results carry these protocol hints.
  for (const method of ["tools/list", "resources/list", "resources/templates/list", "resources/read"]) {
    const params = method === "resources/read" ? { uri: "latchscribe://guide/start" } : {};
    const current = await rpc(method, params, MODERN);
    assert.equal(current.ttlMs, 0);
    assert.equal(current.cacheScope, "private");
    const legacy = await rpc(method, params);
    assert.ok(!("ttlMs" in legacy) && !("cacheScope" in legacy));
  }
  const discovery = await rpc("server/discover", {}, MODERN);
  assert.ok(!("ttlMs" in discovery) && !("cacheScope" in discovery));
  const ping = { jsonrpc: "2.0", id: "probe", method: "ping" };
  for (const method of ["GET", "DELETE", "PUT"]) await request(undefined, { method, status: 405 });
  await request(undefined, { method: "OPTIONS", status: 204, extra: { Origin: ORIGIN } });
  await request(ping, { extra: { Origin: ORIGIN } });
  await request(ping, { extra: { Origin: "https://example.invalid" }, status: 403 });
  await request(ping, { extra: { "Content-Type": "text/plain" }, status: 415 });
  await request(ping, { extra: { Accept: "text/event-stream" }, status: 406 });
  await request("x".repeat(32769), { status: 413 });
  assert.equal((await request("bad", { status: 400 })).error.code, -32700);
  assert.equal((await request([ping], { status: 400 })).error.code, -32600);
  const badVersion = await request(ping, { status: 400, extra: { "MCP-Protocol-Version": "unsupported" } });
  assert.equal(badVersion.error.code, -32022);
  const params = { name: "get_started", _meta: { [PREFIX + "protocolVersion"]: MODERN,
    [PREFIX + "clientCapabilities"]: {} } };
  const modern = { ...ping, method: "tools/call", params };
  const extra = { "MCP-Protocol-Version": MODERN, "Mcp-Method": "tools/call" };
  const missingMeta = await request({ ...modern, params: { name: "get_started" } }, { status: 400, extra });
  assert.equal(missingMeta.error.code, -32602);
  assert.equal((await request(modern, { status: 400, extra })).error.code, -32020);
  extra["Mcp-Name"] = "inspect_trace";
  assert.equal((await request(modern, { status: 400, extra })).error.code, -32020);
  extra["Mcp-Name"] = "=?base64?" + Buffer.from("get_started").toString("base64") + "?=";
  assert.equal((await request(modern, { extra })).result.resultType, "complete");
  const invalid = [{ role: "admin" }, { remaining: -1 }, { remaining: 26 }, { remaining: 1.5 },
    { retry: 1 }, { approved: "true" }, { body: "unwanted text" }, { action: "outside.schema" }];
  for (const patch of invalid) {
    const result = await rpc("tools/call", { name: "simulate_decision",
      arguments: { role: "writer", action: "draft.create", ...patch } });
    assert.equal(result.isError, true);
    assert.ok(!JSON.stringify(result).includes("unwanted text"));
  }
  const unknown = await request({ ...ping, method: "tools/call", params: { name: "draft_create" } });
  assert.equal(unknown.error.code, -32602);
  const missing = await request({ ...ping, method: "resources/read", params: { uri: "latchscribe://unknown" } });
  assert.equal(missing.error.code, -32002);
  assert.equal((await rpc("tools/call", { name: "get_started", arguments: { custom: true } })).isError, true);
  assert.equal((await rpc("tools/call", { name: "inspect_trace", arguments: { scenario: "other" } })).isError, true);
  for(const args of [{scene:"live"},{watts:0},{minutes:1.2},{deadline_minutes:121},{battery_wh:601},{slots:[]},{url:"private"}])
    assert.equal((await rpc("tools/call",{name:"plan_compute_demo",arguments:args})).isError,true);
  for(const args of [{record:"9"},{record:6},{from:"private"},{record:"__proto__"}])
    assert.equal((await rpc("tools/call",{name:"replay_dispatch_demo",arguments:args})).isError,true);
  console.log("PASS   Local transport boundaries, headers, strict parameters and unavailable operations");
}

// The site has one address. www sends every page on to the same page there. Written as "/:path*", the rule would skip addresses that end in a slash.
function oneAddress() {
  const read = name => readFileSync(join(__dirname, "..", name), "utf8");
  const { redirects } = JSON.parse(read("vercel.json"));
  const send = (host, path) => {
    for (const { source, has, destination } of redirects) {
      const pattern = new RegExp("^" + source + "$");
      if (has.every(rule => rule.type === "host" && rule.value === host) && pattern.test(path)) return path.replace(pattern, destination);
    }
  };
  const pages = [...read("public/sitemap.xml").matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => new URL(match[1]));
  assert.ok(pages.length > 0);
  for (const page of pages) {
    assert.equal(send("www.latchscribe.com", page.pathname), page.href);
    assert.equal(send("latchscribe.com", page.pathname), undefined, "The main address must not forward to itself");
  }
  console.log("PASS   www sends all " + pages.length + " public pages on to the main address, and the main address stays put");
}

async function main() {
  if (process.argv[2]) {
    endpoint = new URL(process.argv[2]);
    assert.ok(endpoint.protocol === "https:" && !endpoint.username && !endpoint.password &&
      !endpoint.search && !endpoint.hash && endpoint.pathname === "/mcp", "Expected an HTTPS /mcp URL");
    await smoke();
    return;
  }
  const handler = require("../api/mcp.js");
  const server = createServer(handler);
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    endpoint = "http://127.0.0.1:" + server.address().port + "/mcp";
    await smoke();
    await localChecks();
    await plannerFixtures();
    oneAddress();
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
