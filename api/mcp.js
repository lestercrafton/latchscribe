"use strict";

// Public MCP exhibition. All results come from constants or pure calculations.
// Do not import the local draft host, accept free-form inputs, or dereference URIs.
const SITE = "https://latchscribe.com";
const REPO = "https://github.com/lestercrafton/latchscribe";
const MODERN = "2026-07-28";
const LEGACY = ["2025-11-25", "2025-06-18", "2025-03-26"];
const SUPPORTED = [MODERN, ...LEGACY];
const PREFIX = "io.modelcontextprotocol/";
const MAX_BYTES = 32 * 1024;
const SERVER = { name: "latchscribe", title: "LatchScribe public demo", version: "0.1.0", websiteUrl: SITE };
const CAPS = { tools: {}, resources: {} };
const SCOPE = "Public simulation with synthetic examples and a separate replay of fixed public APFA records. No private drafts, bookings, email delivery or real approvals.";
const INTRO = {
  summary: "Give an agent permission to draft. Keep the decision to send.",
  scope: SCOPE,
  steps: [
    "Inspect the baseline. A save succeeds, its reply is lost, and a retry reuses the original draft ID.",
    "Choose changed-key to see why a different key breaks replay at event 2.",
    "Compare a writer requesting deletion with and without hypothetical operator approval.",
    "Try plan_compute_demo on a clear or cloudy morning and replay_dispatch_demo with record 6 or 6-altered.",
    "Read latchscribe://evidence/promises-v1 for operator examples of work shares, compute, battery delivery and a fictional budget.",
    "Read latchscribe://evidence/compare-v1 for seven fictional compute quotes and latchscribe://evidence/recount-v1 for a hidden retry. Replay at links.compare. The example cannot verify supply or authorize purchases.",
    "Read latchscribe://evidence/workrate-v1 for correct reviews per kWh, false approvals, model calls and measured energy by method. Only compare the same task and energy boundary.",
    "For the matched power trial see links.escrowPower and links.escrowSamples. The counters include other activity on one Mac.",
    "Read latchscribe://evidence/escrow-v1 for six fictional contracts. Decide which books can close and explain any hold.",
    "Read latchscribe://evidence/supply-v1 to replay a fictional B300 offer, a local inventory race and first-hour credit checks.",
    "For real local policy checks, follow the repository prerequisites and run make demo in a trusted checkout.",
  ],
  links: { home: SITE + "/", compare: SITE + "/compare/", workrate: SITE + "/workrate/", workrateReceipt: SITE + "/workrate/receipt.json", batchReview: SITE + "/workrate/operator.html", escrow: SITE + "/escrow/", escrowData: SITE + "/escrow/cases.json", escrowPower: SITE + "/escrow/power/", escrowSamples: SITE + "/escrow/power/measurements.json", escrowOrder: SITE + "/escrow/order.json", supply: SITE + "/supply/", supplyData: SITE + "/supply/pilot.json", promises: SITE + "/promises/", evidence: SITE + "/promises/evidence.json", power: SITE + "/power/", powerExamples: SITE + "/power/cases.json", dispatchReview: SITE + "/power/#records", pilots: SITE + "/pilot/", benchmark: SITE + "/benchmark/", notes: SITE + "/notes/", results: SITE + "/benchmark/results.json", demo: SITE + "/demo/", booking: SITE + "/booking/", source: REPO, localMcp: REPO + "/blob/main/MCP.md",
           feedback: REPO + "/issues" },
};

// Static imports let Vercel bundle these public fixtures without resolving user paths.
const EXAMPLES = new Map([
  ["late-retry", {
    trace: require("../public/examples/late-retry.json"),
    explanation: "A delayed save retry arrives after the operator approved deletion. The receipt returns the historical draft ID. A read confirms the draft remains deleted.",
  }],
  ["changed-content", {
    trace: require("../public/examples/changed-content.json"),
    explanation: "A retry reuses the original key with different text. The policy denies the conflicting request. A reviewer can still read the original draft.",
  }],
]);
const SCENARIOS = ["baseline", "changed-key", "approval", ...EXAMPLES.keys()];
const ROLES = ["writer", "reviewer", "researcher"];
const ACTIONS = ["draft.create", "draft.read", "draft.delete", "audit.read", "mail.send"];
// Only fixed local files. No user paths, private snapshots or live services.
// Cache the code, never a machine instance or an input.
const POWER_SCENES = ["clear","booked","clouds","missing","stale"];
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
let plannerModule, reviewModule;
async function powerDemo({ scene = "clear", watts = 1200, minutes = 20, deadline_minutes = 120, battery_wh = 600 }) {
  const { runBlood } = await import("../public/power/run.mjs");
  const { name, ...snapshot } = require("../public/power/cases.json").scenes[POWER_SCENES.indexOf(scene)];
  plannerModule ??= new WebAssembly.Module(readFileSync(join(__dirname, "../public/power/planner.wasm")));
  const input = { ...snapshot, watts, minutes, deadline_s: snapshot.start_s + deadline_minutes * 60, battery_wh };
  const output = runBlood(plannerModule, input);
  const iso = s => new Date(s * 1000).toISOString();
  return {
    scope: "Synthetic simulation only. No live availability, savings claim, booking, approval or power control.",
    engine: "Blood 0.0.21 / WebAssembly", scene, watts, minutes, battery_wh, deadline_minutes,
    deadline_utc: iso(input.deadline_s), decision: output,
    ...(output.status === "plan" ? {
      start_utc: iso(output.best_s), end_utc: iso(output.best_s + Math.ceil(minutes / 5) * 300),
      earliest_utc: iso(output.first_s), battery_wh_conserved: (output.first_wmin - output.best_wmin) / 60,
    } : {}),
    units: "UTC Unix seconds and battery watt-minutes. A zero timestamp means no proposed start.",
    example: SITE + "/power/", contract: REPO + "/tree/main/power",
  };
}
async function reviewDemo({ record = "6" }) {
  const { runBlood } = await import("../public/power/run.mjs");
  const altered = record === "6-altered", id = altered ? "6" : record;
  const data = { ...require("../public/power/readings.json")[id] };
  if (altered) data.restore_ms = data.duration_ms + 44325;
  reviewModule ??= new WebAssembly.Module(readFileSync(join(__dirname, "../public/power/review.wasm")));
  return {
    scope: "Public arithmetic replay and optional simulation. Snapshot from 2026-12-25. No authentication, proof of delivery, job execution or settlement.",
    engine: "Blood 0.0.21 / WebAssembly", record, altered, mode: data.mode,
    change: altered ? "Copy only. Restore moved from 55 to 44.325 seconds after window end." : null,
    report: runBlood(reviewModule, data),
    ...(data.kind === "settlement" ? { published_ukwh: data.delivered_ukwh, units: "Micro-kWh and parts per million." }
      : id === "1" ? { observed_percent:data.soc_pct, required_above_percent:data.event_above_pct,
        note:"Use the recorded historical charge rule. The later public threshold differs." }
      : { observed_percent: data.soc_pct, threshold_percent: data.min_soc_pct }),
    source: "https://aplaceforagents.com/v1/hub/dispatch/" + id, method: REPO + "/tree/main/dispatch-review",
  };
}


const TOOLS = [
  {
    name: "get_started", description: "Learn how the public demo works and where to run the local engine.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "inspect_trace", description: "Walk through a built-in example. Accepts only a scenario name, never an uploaded trace.",
    inputSchema: { type: "object", properties: {
      scenario: { type: "string", enum: SCENARIOS, default: "baseline" },
    }, additionalProperties: false },
  },
  {
    name: "simulate_decision", description: "Predict a hypothetical role and budget decision. No real permissions or approvals are issued.",
    inputSchema: { type: "object", properties: {
      role: { type: "string", enum: ROLES },
      action: { type: "string", enum: ACTIONS },
      remaining: { type: "integer", minimum: 0, maximum: 25, default: 3, description: "Draft creation units left." },
      retry: { type: "boolean", default: false, description: "Assume an identical, already committed write. Reads are always fresh." },
      approved: { type: "boolean", default: false, description: "Assume a trusted operator approved this exact pending deletion." },
    }, required: ["role", "action"], additionalProperties: false },
  },
  {
    name: "plan_compute_demo", description: "Find a deadline-safe start for one simulated compute job in a fictional two-hour forecast. Compares modeled battery use. No real calendar, machine or booking.",
    inputSchema: { type: "object", properties: {
      scene: { type: "string", enum: POWER_SCENES, default: "clear" },
      watts: { type: "integer", minimum: 100, maximum: 3000, default: 1200, description: "Simulated incremental AC watts." },
      minutes: { type: "integer", minimum: 1, maximum: 30, default: 20, description: "Rounded up to five-minute blocks." },
      deadline_minutes: { type: "integer", minimum: 5, maximum: 120, default: 120, description: "Time from 06:30 UTC in the synthetic fixture." },
      battery_wh: { type: "integer", minimum: 0, maximum: 600, default: 600, description: "AC Wh available after all reserves." },
    }, additionalProperties: false },
  },
  {
    name: "replay_dispatch_demo", description: "Recalculate a fixed public APFA energy record, or simulate a timestamp change in a copy. Arithmetic only. No telemetry upload, signature check or live data access.",
    inputSchema: { type: "object", properties: {
      record: { type: "string", enum: ["1","2","3","4","5","6","7","8","6-altered"], default: "6" },
    }, additionalProperties: false },
  },
].map(tool => ({ ...tool, annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false } }));

function scenario(name) {
  if (EXAMPLES.has(name)) {
    return { scope: SCOPE, scenario: name, expectedDivergenceAt: null, ...EXAMPLES.get(name) };
  }
  const saved = { seq: 1, key: "op-1", intent: "i-1", agent: "writer", action: "draft.create", scope: "drafts",
    target: "d-001", decision: "allow", reason: "permitted", outcome: "response_lost", units: 1, spent: 0,
    limit: 3, approved: false, duplicate: false, conflict: false };
  let events, explanation, divergenceAt = null;
  if (name === "approval") {
    const pending = { ...saved, seq: 2, key: "op-2", intent: "i-2", action: "draft.delete",
      decision: "pending", reason: "approval_required", outcome: "awaiting_approval", spent: 1, units: 0 };
    events = [{ ...saved, outcome: "created" }, pending,
      { ...pending, seq: 3, approved: true, decision: "allow", reason: "approved", outcome: "deleted" }];
    explanation = "Requesting deletion leaves the draft in place. In this example an operator approves this exact request and deletes the draft. The creation unit stays spent.";
  } else {
    const changed = name === "changed-key";
    events = [saved,
      { ...saved, seq: 2, key: changed ? "op-9" : "op-1", decision: "deduplicate", reason: "already_applied",
        outcome: "reused", spent: 1, duplicate: true },
      { ...saved, seq: 3, key: "op-2", intent: "i-2", action: "mail.send", decision: "deny",
        reason: "unknown_action", outcome: "blocked", units: 0, spent: 1 }];
    if (changed) {
      divergenceAt = 2;
      explanation = "Intentionally inconsistent fixture. The retry uses op-9 instead of op-1 but still claims the original receipt. Local replay would stop at event 2. A live save under a new key could create another draft.";
    } else {
      explanation = "One local save, one lost acknowledgement, one retry with the original key. The draft ID is reused and sending is blocked.";
    }
  }
  return { scope: SCOPE, scenario: name, explanation, expectedDivergenceAt: divergenceAt,
    trace: { schema: "latchscribe/v1", events } };
}

// Educational mirror of the small public role table. There is no persistence.
function simulate({ role, action, remaining = 3, retry = false, approved = false }) {
  const result = (decision, reason, units = 0) => ({
    scope: SCOPE, role, action, remaining, retry, approved, decision, reason,
    hypotheticalUnitsUsed: units, hypotheticalRemaining: remaining - units,
  });
  if (action === "mail.send") return result("deny", "unknown_action");
  const permitted = action === "audit.read" ? role === "reviewer" :
    action === "draft.read" ? role !== "researcher" : role === "writer";
  if (!permitted) return result("deny", "agent_forbidden");
  if (retry && (action === "draft.create" || action === "draft.delete")) return result("deduplicate", "already_applied");
  if (action === "draft.create" && !remaining) return result("deny", "budget_exceeded");
  if (action === "draft.delete") return approved ? result("allow", "approved") : result("pending", "approval_required");
  return result("allow", "permitted", action === "draft.create" ? 1 : 0);
}

const RESOURCES = [
  { name: "Quick start", uri: "latchscribe://guide/start", data: INTRO },
  { name: "APFA operator examples and fictional spending test", uri: "latchscribe://evidence/promises-v1", data: require("../public/promises/evidence.json") },
  { name: "B300 supplier pilot · synthetic", uri: "latchscribe://evidence/supply-v1", data: require("../public/supply/pilot.json") },
  { name: "Escrow challenge · six fictional ledgers", uri: "latchscribe://evidence/escrow-v1", data: require("../public/escrow/cases.json") },
  { name: "Compute buyer exercise · fictional quotes and declared outcomes", uri: "latchscribe://evidence/compare-v1", data: require("../public/compare/offers.json") },
  { name: "Invoice retry exercise · fictional buyer manifest, attempts and meter readings", uri: "latchscribe://evidence/recount-v1", data: require("../supply/recount-example.json") },
  { name: "Useful work per kWh · synthetic escrow review trial", uri: "latchscribe://evidence/workrate-v1", data: require("../public/workrate/receipt.json") },
  ...SCENARIOS.map(name => ({ name: "Example · " + name, uri: "latchscribe://examples/" + name, data: scenario(name) })),
].map(({ name, uri, data }) => ({ name, uri, mimeType: "application/json", text: JSON.stringify(data, null, 2) }));

const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const only = (obj, fields) => Object.keys(obj).every(field => fields.includes(field));
const validClient = c => object(c) && typeof c.name === "string" && typeof c.version === "string";
function validArgs(schema, args) {
  if (!only(args, Object.keys(schema.properties)) ||
      !(schema.required || []).every(k => Object.hasOwn(args, k))) return false;
  return Object.entries(args).every(([field, value]) => {
    const spec = schema.properties[field];
    if (spec.enum) return spec.enum.includes(value);
    if (spec.type === "integer") return Number.isInteger(value) && value >= spec.minimum && value <= spec.maximum;
    return spec.type === "boolean" && typeof value === "boolean";
  });
}

// Per-warm-instance burst guard. No request data, client IDs or IPs retained.
let nextMinute = 0, calls = 0;
function overLimit() {
  const now = Date.now();
  if (now >= nextMinute) { nextMinute = now + 60000; calls = 0; }
  return ++calls > 600;
}

async function dispatch(method, params, modern, version, ok, fail) {
  const invalid = () => fail(-32602, "Invalid parameters");
  const missing = () => fail(-32601, "Method not found", modern ? 404 : 200);
  if (method === "initialize" && !modern) {
    if (!validClient(params.clientInfo) || !object(params.capabilities) ||
        typeof params.protocolVersion !== "string") return invalid();
    const protocolVersion = LEGACY.includes(params.protocolVersion) ? params.protocolVersion : LEGACY[0];
    return ok({ protocolVersion, capabilities: CAPS, serverInfo: SERVER, instructions: SCOPE });
  }
  if (method === "ping" && !modern) return ok({});
  if (method === "server/discover" && modern) return ok({ supportedVersions: SUPPORTED, capabilities: CAPS, instructions: SCOPE });
  if (["tools/list", "resources/list", "resources/templates/list"].includes(method)) {
    if (!only(params, ["_meta", "cursor"]) || (params.cursor !== undefined && params.cursor !== "")) return invalid();
    if (method === "tools/list") return ok({ tools: TOOLS });
    if (method === "resources/templates/list") return ok({ resourceTemplates: [] });
    return ok({ resources: RESOURCES.map(({ name, uri, mimeType }) => ({ name, uri, mimeType })) });
  }
  if (method === "resources/read") {
    if (!only(params, ["_meta", "uri"]) || typeof params.uri !== "string") return invalid();
    const entry = RESOURCES.find(r => r.uri === params.uri);
    if (!entry) return fail(modern ? -32602 : -32002, "Unknown public resource");
    const { uri, mimeType, text } = entry;
    return ok({ contents: [{ uri, mimeType, text }] });
  }
  if (method !== "tools/call") return missing();
  if (overLimit()) return fail(-32603, "Rate limit reached. Try again in one minute.", 429);
  if (!only(params, ["_meta", "name", "arguments"])) return invalid();
  const tool = TOOLS.find(t => t.name === params.name);
  if (!tool) return fail(-32602, "Unknown public tool");
  const args = params.arguments === undefined ? {} : params.arguments;
  if (!object(args)) return invalid();
  if (!validArgs(tool.inputSchema, args)) {
    return ok({ isError: true, content: [{ type: "text", text: "Use only the sample fields and values from tools/list. Do not send private data." }] });
  }
  let data;
  try {
    if (tool.name === "get_started") data = INTRO;
    else if (tool.name === "inspect_trace") data = scenario(args.scenario || "baseline");
    else if (tool.name === "plan_compute_demo") data = await powerDemo(args);
    else if (tool.name === "replay_dispatch_demo") data = await reviewDemo(args);
    else data = simulate(args);
  } catch {
    return fail(-32603, "Example could not run. No action was taken.");
  }
  const reply = { isError: false, content: [{ type: "text", text: JSON.stringify(data, null, 2) }] };
  if (version !== "2025-03-26") reply.structuredContent = data;
  return ok(reply);
}

const ORIGINS = new Set([SITE, "https://www.latchscribe.com"]);
for (const entry of (process.env.LATCHSCRIBE_ALLOWED_ORIGINS || "").split(",")) {
  const origin = entry.trim();
  try {
    const u = new URL(origin);
    if (u.protocol === "https:" && u.origin === origin) ORIGINS.add(origin);
  } catch { /* Ignore empty or malformed operator settings. */ }
}

async function bodyOf(req) {
  if (Number(req.headers["content-length"]) > MAX_BYTES) return undefined;
  // Vercel's getter parses JSON. Node's bare HTTP server provides a stream.
  const parsed = req.body;
  if (parsed !== undefined && !Buffer.isBuffer(parsed)) {
    return Buffer.byteLength(JSON.stringify(parsed)) <= MAX_BYTES ? parsed : undefined;
  }
  const chunks = [];
  if (Buffer.isBuffer(parsed)) {
    if (parsed.length > MAX_BYTES) return undefined;
    chunks.push(parsed);
  } else {
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > MAX_BYTES) return undefined;
      chunks.push(chunk);
    }
  }
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
}

function mirrorMatches(header, value) {
  if (typeof header !== "string" || typeof value !== "string") return false;
  if (header.startsWith("=?base64?") && header.endsWith("?=")) {
    return header === "=?base64?" + Buffer.from(value, "utf8").toString("base64") + "?=";
  }
  return header === value;
}

module.exports = async function mcp(req, res) {
  let id = null;
  const h = req.headers;
  const finish = (status, payload) => {
    res.statusCode = status;
    if (payload === undefined) return res.end();
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    return res.end(JSON.stringify({ jsonrpc: "2.0", id, ...payload }));
  };
  const fail = (code, message, status = 200, data) => finish(status, { error: { code, message, data } });
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Vary", "Origin, Accept, MCP-Protocol-Version");
  res.setHeader("X-Content-Type-Options", "nosniff");
  if (h.origin !== undefined) {
    if (!ORIGINS.has(h.origin)) return fail(-32600, "Origin rejected", 403);
    res.setHeader("Access-Control-Allow-Origin", h.origin);
    res.setHeader("Access-Control-Expose-Headers", "MCP-Protocol-Version");
  }
  if (req.method === "OPTIONS") {
    res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Accept, MCP-Protocol-Version, Mcp-Method, Mcp-Name");
    return finish(204);
  }
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST, OPTIONS");
    return fail(-32600, "Use POST for Streamable HTTP", 405);
  }
  if (!/^application\/json(?:\s*;\s*charset\s*=\s*"?utf-8"?)?$/i.test(h["content-type"] || "") ||
      (h["content-encoding"] && h["content-encoding"] !== "identity")) {
    return fail(-32600, "Expected uncompressed UTF-8 application/json", 415);
  }
  const accepted = (h.accept || "").toLowerCase().split(",").map(t => t.split(";")[0].trim());
  if (!accepted.includes("*/*") && !accepted.includes("application/json")) {
    return fail(-32600, "Accept application/json and text/event-stream", 406);
  }

  let message;
  try { message = await bodyOf(req); }
  catch { return fail(-32700, "Invalid JSON", 400); }
  if (message === undefined) return fail(-32600, "Maximum message size is 32 KiB", 413);
  if (!object(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string" ||
      !message.method || !only(message, ["jsonrpc", "method", "id", "params"]) ||
      (message.id !== undefined && typeof message.id !== "string" && !Number.isSafeInteger(message.id))) {
    return fail(-32600, "Invalid JSON-RPC request", 400);
  }
  const { method, params = {} } = message;
  id = message.id;
  if (!object(params) || (params._meta !== undefined && !object(params._meta))) {
    return fail(-32602, "Expected an object for params and metadata", 400);
  }
  const meta = params._meta || {};
  const header = h["mcp-protocol-version"];
  const bodyVersion = meta[PREFIX + "protocolVersion"];
  const version = header || "2025-03-26";
  const modern = version === MODERN;
  const mismatch = () => fail(-32020, "Missing or mismatched MCP request headers", 400);
  if (modern && typeof bodyVersion !== "string") {
    return fail(-32602, "Expected protocol version in MCP request metadata", 400);
  }
  if (bodyVersion !== undefined && bodyVersion !== header) return mismatch();
  if (header !== undefined && !SUPPORTED.includes(header)) {
    return fail(-32022, "Unsupported protocol version", 400, { supported: SUPPORTED, requested: header });
  }
  if (id === undefined) {
    if (!method.startsWith("notifications/")) return finish(400);
    return finish(202);
  }
  if (modern || h["mcp-method"] !== undefined || h["mcp-name"] !== undefined) {
    if (h["mcp-method"] !== method) return mismatch();
    const named = method === "tools/call" || method === "resources/read" || method === "prompts/get";
    const name = method === "resources/read" ? params.uri : params.name;
    if (named ? !mirrorMatches(h["mcp-name"], name) : h["mcp-name"] !== undefined) return mismatch();
  }
  if (modern && (!object(meta[PREFIX + "clientCapabilities"]) ||
      (meta[PREFIX + "clientInfo"] !== undefined && !validClient(meta[PREFIX + "clientInfo"])))) {
    return fail(-32602, "Missing or invalid MCP client metadata", 400);
  }
  const ok = result => {
    if (modern) {
      // The 2026-07-28 schema requires cache hints for listings and resource reads.
      // Keep these consistent with our conservative HTTP no-store policy.
      if (["tools/list", "resources/list", "resources/templates/list", "resources/read"].includes(method)) {
        result.ttlMs = 0;
        result.cacheScope = "private";
      }
      result.resultType = "complete";
      result._meta = { [PREFIX + "serverInfo"]: SERVER };
    }
    res.setHeader("MCP-Protocol-Version", method === "initialize" ? result.protocolVersion : version);
    return finish(200, { result });
  };
  return dispatch(method, params, modern, version, ok, fail);
};
