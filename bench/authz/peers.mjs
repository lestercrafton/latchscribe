// Node ports of the upstream adapter designs, limited to the flat benchmark input.
// https://github.com/henrik-me/authzandentitlements/tree/main/docs/authz
// Only load an engine when its factory is explicitly selected. No result caching.
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const read = "bank.account.read", open = "bank.account.create";
const create = "bank.transaction.create", approve = "bank.transaction.approve";
const reject = "bank.transaction.reject";
const actions = new Set([read, open, create, approve, reject]);

function versionOf(entry, name) {
  // Some npm packages restrict direct access to package.json via exports.
  let dir = dirname(require.resolve(entry));
  while (dir !== dirname(dir)) {
    try {
      const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
      if (pkg.name === name && pkg.version) return pkg.version;
    } catch (err) {
      if (err.code !== "ENOENT") throw err;
    }
    dir = dirname(dir);
  }
  throw new Error("Could not identify installed version of " + name);
}

function deny(reason) {
  return { decision: "deny", reason, obligation: "" };
}

// Both upstream adapters attach the obligation after the permit decision.
function permit(r) {
  const obligation = r.action === create
    ? (r.amount >= 1_000_000 ? "require_approval" : "post_immediately") : "";
  return { decision: "permit", reason: "Permit", obligation };
}

// Casbin owns the role / action gate. The host applies the other ordered checks
// just as FintechRuleEvaluator does for the Casbin.NET adapter.
export async function casbin() {
  const { newModelFromString, StringAdapter, newEnforcer } = require("casbin");
  const model = newModelFromString(`[request_definition]
r = sub, act
[policy_definition]
p = sub, act
[policy_effect]
e = some(where (p.eft == allow))
[matchers]
m = r.sub == p.sub && r.act == p.act`);
  const grants = [
    ["BranchManager", open],
    ["Teller", create], ["BranchManager", create], ["ComplianceOfficer", create],
    ["BranchManager", approve], ["ComplianceOfficer", approve],
    ["BranchManager", reject], ["ComplianceOfficer", reject],
  ];
  const policy = grants.map(([role, action]) => `p, ${role}, ${action}`).join("\n");
  const enforcer = await newEnforcer(model, new StringAdapter(policy));
  function decide(r) {
    if (!actions.has(r.action)) return deny("UnknownAction");
    const checking = r.action === approve || r.action === reject;
    if ((r.action === read && r.scope !== "bank.read") ||
        (r.action === create && r.scope !== "bank.transactions.write") ||
        (checking && r.scope !== "bank.approvals.write")) return deny("MissingScope");
    if (r.action !== read) {
      const ok = enforcer.enforceSync(r.role, r.action);
      if (typeof ok !== "boolean") throw new Error("Expected a synchronous Casbin verdict");
      if (!ok) return deny("RoleNotAuthorized");
    }
    if (r.action === create && (!r.maker || r.subject !== r.maker)) return deny("SubjectNotMaker");
    if (!r.tenant?.trim() || r.tenant !== r.resourceTenant) return deny("TenantMismatch");
    if (checking && r.status !== "Pending") return deny("NotPending");
    if (checking && r.maker && r.subject === r.maker) return deny("MakerEqualsChecker");
    return permit(r);
  }
  return Object.assign(decide, { version: versionOf("casbin", "casbin"), mode: "role gate + JS" });
}

// Cedar owns the complete decision for each known action. Explicit policy IDs
// identify failed checks. Multiple forbids may match, in arbitrary order.
function cedarPolicies() {
  const staticPolicies = {};
  for (const action of actions) {
    const head = `(principal, action == Action::"${action}", resource)`;
    staticPolicies[action] = `permit${head};`;
    function forbid(reason, test) {
      staticPolicies[action + "." + reason] = `forbid${head} when { ${test} };`;
    }
    forbid("TenantMismatch", 'principal.tenant == "" || principal.tenant != resource.tenant');
    if (action === read) {
      forbid("MissingScope", 'context.scope != "bank.read"');
    } else if (action === open) {
      forbid("RoleNotAuthorized", 'principal.role != "BranchManager"');
    } else if (action === create) {
      forbid("MissingScope", 'context.scope != "bank.transactions.write"');
      forbid("RoleNotAuthorized", '!["Teller", "BranchManager", "ComplianceOfficer"].contains(principal.role)');
      forbid("SubjectNotMaker", 'resource.maker == "" || principal.subject != resource.maker');
    } else {
      forbid("MissingScope", 'context.scope != "bank.approvals.write"');
      forbid("RoleNotAuthorized", '!["BranchManager", "ComplianceOfficer"].contains(principal.role)');
      forbid("NotPending", 'resource.status != "Pending"');
      forbid("MakerEqualsChecker", 'resource.maker != "" && principal.subject == resource.maker');
    }
  }
  return { staticPolicies };
}

const priority = ["MissingScope", "RoleNotAuthorized", "SubjectNotMaker",
                  "TenantMismatch", "NotPending", "MakerEqualsChecker"];

export async function cedar() {
  const entry = "@cedar-policy/cedar-wasm/nodejs";
  const sdk = require(entry);
  const policies = cedarPolicies();
  const id = "latchscribe-fintech-v1";
  const cached = typeof sdk.preparsePolicySet === "function" &&
                 typeof sdk.statefulIsAuthorized === "function";
  const parsed = cached ? sdk.preparsePolicySet(id, policies) : sdk.checkParsePolicySet(policies);
  if (parsed.type !== "success") throw new Error("Cedar policies: " + JSON.stringify(parsed));
  function decide(r) {
    if (!actions.has(r.action)) return deny("UnknownAction");
    const principal = { type: "User", id: r.subject };
    const resource = { type: r.action === read || r.action === open ? "Account" : "Transaction", id: "target" };
    const call = {
      principal, resource, action: { type: "Action", id: r.action }, context: { scope: r.scope },
      entities: [
        { uid: principal, attrs: { subject: r.subject, role: r.role,
                                  tenant: r.tenant?.trim() ? r.tenant : "" }, parents: [] },
        { uid: resource, attrs: { tenant: r.resourceTenant ?? "", maker: r.maker,
                                 status: r.status, amount: r.amount }, parents: [] },
      ],
    };
    const answer = cached
      ? sdk.statefulIsAuthorized({ ...call, preparsedPolicySetId: id })
      : sdk.isAuthorized({ ...call, policies });
    if (answer.type !== "success") throw new Error("Cedar request: " + JSON.stringify(answer));
    const { decision, diagnostics } = answer.response;
    if (diagnostics.errors.length) throw new Error("Cedar policy error: " + JSON.stringify(diagnostics.errors));
    if (decision === "allow") return permit(r);
    if (decision === "deny") {
      for (const reason of priority) {
        if (diagnostics.reason.includes(r.action + "." + reason)) return deny(reason);
      }
    }
    throw new Error("Unexplained Cedar decision: " + JSON.stringify(answer.response));
  }
  return Object.assign(decide, {
    version: versionOf(entry, "@cedar-policy/cedar-wasm"), mode: cached ? "preparsed" : "per-call parse",
  });
}
