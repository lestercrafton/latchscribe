// Independent JavaScript fixtures for the 22 bank scenarios in:
// https://github.com/henrik-me/authzandentitlements/blob/bb118ed78b663197f99c3f73c5edb3aeb390d39f/src/AuthzEntitlements.Authz.Pdp/Catalog/FintechScenarioCatalog.cs
// The contract for check order and transaction obligations is documented at:
// https://github.com/henrik-me/authzandentitlements/blob/bb118ed78b663197f99c3f73c5edb3aeb390d39f/docs/authz/pdp-contract.md
// Only the fields these bank rules use are carried across adapters. Each case
// has one role, zero or one scope, and an integer amount in cents. An absent
// string is "". Extended grants, delegated identities and governance are out of scope.

const accountRead = "bank.account.read";
const accountCreate = "bank.account.create";
const txnCreate = "bank.transaction.create";
const approve = "bank.transaction.approve";
const reject = "bank.transaction.reject";
const readScope = "bank.read";
const writeScope = "bank.transactions.write";
const checkScope = "bank.approvals.write";

function verdict(reason, obligation = "") {
  return {decision: reason === "Permit" ? "permit" : "deny", reason, obligation};
}

// Fixture labels below are independent of this function. Additional tests
// exercise the order of failures when several checks would reject a request.
export function reference(r) {
  const sameTenant = r.tenant.trim() !== "" && r.tenant === r.resourceTenant;
  const maker = r.maker !== "" && r.maker === r.subject;
  const checker = r.role === "BranchManager" || r.role === "ComplianceOfficer";
  switch (r.action) {
    case accountRead:
      if (r.scope !== readScope) return verdict("MissingScope");
      break;
    case accountCreate:
      if (r.role !== "BranchManager") return verdict("RoleNotAuthorized");
      break;
    case txnCreate:
      if (r.scope !== writeScope) return verdict("MissingScope");
      if (!checker && r.role !== "Teller") return verdict("RoleNotAuthorized");
      if (!maker) return verdict("SubjectNotMaker");
      if (!sameTenant) return verdict("TenantMismatch");
      return verdict("Permit", r.amount >= 1_000_000 ? "require_approval" : "post_immediately");
    case approve:
    case reject:
      if (r.scope !== checkScope) return verdict("MissingScope");
      if (!checker) return verdict("RoleNotAuthorized");
      if (!sameTenant) return verdict("TenantMismatch");
      if (r.status !== "Pending") return verdict("NotPending");
      if (maker) return verdict("MakerEqualsChecker");
      return verdict("Permit");
    default:
      return verdict("UnknownAction");
  }
  return verdict(sameTenant ? "Permit" : "TenantMismatch");
}

const teller = {role: "Teller", subject: "user-teller1"};
const manager = {role: "BranchManager", subject: "user-manager1"};
const auditor = {role: "Auditor", subject: "user-auditor1"};
const compliance = {role: "ComplianceOfficer", subject: "user-compliance1"};
const pending = {maker: teller.subject, amount: 1_500_000, status: "Pending"};
const small = {maker: teller.subject, amount: 25_000};
const other = {resourceTenant: "FABRIKAM"};

function scenario(name, person, action, scope, fields, reason, obligation = "") {
  const request = {
    subject: person.subject, role: person.role, tenant: "CONTOSO", resourceTenant: "CONTOSO",
    action, scope, maker: "", status: "", amount: 0, ...fields,
  };
  return {name, request, expected: verdict(reason, obligation)};
}

export const cases = [
  scenario("read-own-tenant-account", teller, accountRead, readScope, {}, "Permit"),
  scenario("read-other-tenant-account", teller, accountRead, readScope, other, "TenantMismatch"),
  scenario("auditor-reads-own-tenant", auditor, accountRead, readScope, {}, "Permit"),
  scenario("teller-create-account", teller, accountCreate, readScope, {}, "RoleNotAuthorized"),
  scenario("manager-create-account-own-tenant", manager, accountCreate, readScope, {}, "Permit"),
  scenario("manager-create-account-other-tenant", manager, accountCreate, readScope, other, "TenantMismatch"),
  scenario("teller-create-small-txn", teller, txnCreate, writeScope, small, "Permit", "post_immediately"),
  scenario("teller-create-large-txn", teller, txnCreate, writeScope,
    {...small, amount: 1_500_000}, "Permit", "require_approval"),
  scenario("manager-approve-pending", manager, approve, checkScope, pending, "Permit"),
  scenario("teller-approve-not-eligible", teller, approve, checkScope,
    {...pending, maker: manager.subject}, "RoleNotAuthorized"),
  scenario("manager-approve-own-txn-sod", manager, approve, checkScope,
    {...pending, maker: manager.subject}, "MakerEqualsChecker"),
  scenario("compliance-reject-pending", compliance, reject, checkScope, pending, "Permit"),
  scenario("manager-approve-already-approved", manager, approve, checkScope,
    {...pending, status: "Approved"}, "NotPending"),
  scenario("manager-approve-other-tenant-txn", manager, approve, checkScope,
    {...pending, ...other}, "TenantMismatch"),
  scenario("fabrikam-teller-reads-contoso", teller, accountRead, readScope,
    {subject: "user-fabrikam-teller", tenant: "FABRIKAM"}, "TenantMismatch"),
  scenario("auditor-create-txn", auditor, txnCreate, writeScope,
    {amount: 10_000, maker: auditor.subject}, "RoleNotAuthorized"),
  scenario("teller-create-txn-no-scope", teller, txnCreate, "", small, "MissingScope"),
  scenario("teller-read-no-scope", teller, accountRead, "", {}, "MissingScope"),
  scenario("compliance-approve-own-txn-sod", compliance, approve, checkScope,
    {...pending, maker: compliance.subject, amount: 2_000_000}, "MakerEqualsChecker"),
  scenario("teller-create-txn-for-other-maker", teller, txnCreate, writeScope,
    {...small, maker: manager.subject}, "SubjectNotMaker"),
  scenario("teller-create-threshold-boundary", teller, txnCreate, writeScope,
    {...small, amount: 1_000_000}, "Permit", "require_approval"),
  scenario("unknown-action-fails-closed", teller, "bank.account.delete", readScope, {}, "UnknownAction"),
];

// Local controls only. Keep these outside the public score and timing loop.
export const extraCases = [];
function control(request) {
  const name = `local-${extraCases.length + 1}`;
  extraCases.push({name, request, expected: reference(request)});
}
for (const role of ["Teller", "BranchManager", "ComplianceOfficer", "Auditor", "Guest"]) {
  for (const [action, scope] of [
    [accountRead, readScope], [accountCreate, ""], [txnCreate, writeScope],
    [approve, checkScope], [reject, checkScope], ["bank.invalid", ""],
  ]) {
    const r = {
      subject: "user-local", role, tenant: "NORTH", resourceTenant: "NORTH",
      action, scope, maker: action === txnCreate ? "user-local" : "user-other",
      status: "Pending", amount: 999_999,
    };
    control(r);
    control({...r, resourceTenant: "SOUTH"});
    control({...r, tenant: "", resourceTenant: ""});
    control({...r, scope: "wrong.scope", resourceTenant: "", maker: "", status: ""});
    if (action === txnCreate) {
      control({...r, amount: 1_000_001});
      control({...r, maker: "user-other", resourceTenant: "SOUTH"});
    }
    if (action === approve || action === reject) {
      control({...r, maker: r.subject, status: "Approved"});
      control({...r, maker: r.subject, status: "Approved", resourceTenant: "SOUTH"});
      control({...r, status: "pending"});
    }
  }
}
