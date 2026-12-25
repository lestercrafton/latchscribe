// Only for synthetic, typed requests emitted by latch.policy (numbers 0..1,000,000).
// JSON framing and validation belong to the benchmark worker. No verdict caching.
// Reuse the installed, locked adapters from the separate fixed-policy experiment.
import { createRequire } from 'node:module'

const requirePeer = createRequire(new URL('../authz/package.json', import.meta.url))

function input(wire) {
  const scoped = Object.hasOwn(wire, 'request')
  const q = scoped ? wire.request : wire
  return {
    agent: q.agent, action: q.action, scope: q.scope, units: q.units,
    spent: q.spent, limit: q.limit, approved: q.approved,
    duplicate: q.duplicate, conflict: q.conflict, scoped,
    bound: scoped && wire.bound, matches: scoped ? wire.matches : 0
  }
}

// LatchScribe has four possible decisions. A pending approval or an existing
// receipt never authorizes a new effect. Each binding must return the matching
// policy ID before the host can translate those two non-grants.
function verdict(reason) {
  const decision = reason === 'permitted' || reason === 'approved' ? 'allow'
    : reason === 'already_applied' ? 'deduplicate'
    : reason === 'approval_required' ? 'pending' : 'deny'
  return {decision, reason}
}

// Both binding models use these ordered predicates, evaluated by the engine.
// Action and principal are Cedar entities, and Casbin request attributes.
// The remaining fields are attributes in both models.
function rules(cedar) {
  const field = cedar ? 'context' : 'r.req'
  const actor = role => cedar ? `principal == Role::"${role}"` : `r.req.agent == "${role}"`
  const action = name => cedar ? `action == Action::"${name}"` : `r.req.action == "${name}"`
  const writer = actor('writer'), reviewer = actor('reviewer')
  const create = action('draft.create'), remove = action('draft.delete')
  const read = action('draft.read'), audit = action('audit.read')
  const allowed = `((${writer}) && !(${audit})) || ((${reviewer}) && (${read} || ${audit}))`
  const conditions = [
    ['invalid_request', `q.scoped && (!(${create}) || q.approved)`],
    ['receipt_mismatch', 'q.scoped && !q.conflict && (q.matches > 1 || (q.bound && q.matches == 0) || q.duplicate != (q.matches == 1))'],
    ['unknown_action', `!(${create} || ${remove} || ${read} || ${audit})`],
    ['agent_forbidden', `!(${allowed})`],
    ['scope_mismatch', `((${audit}) && q.scope != "audit") || (!(${audit}) && q.scope != "drafts")`],
    ['units_mismatch', `((${create}) && q.units != 1) || (!(${create}) && q.units != 0)`],
    ['idempotency_conflict', 'q.conflict'],
    ['already_applied', 'q.duplicate'],
    ['budget_exceeded', 'q.spent > q.limit || q.units > q.limit - q.spent'],
    ['approval_required', `(${remove}) && !q.approved`],
    ['approved', `(${remove}) && q.approved`],
    ['permitted', `${create} || ${read} || ${audit}`]
  ]
  return conditions.map(([id, expr]) => [id, expr.replaceAll(/\bq\./g, field + '.')])
}

function cedarEngine() {
  const sdk = requirePeer('@cedar-policy/cedar-wasm/nodejs')
  const id = 'latchscribe-local-writer-v1'
  const conditions = rules(true)
  const staticPolicies = {}
  for (const [reason, test] of conditions) {
    const effect = verdict(reason).decision === 'allow' ? 'permit' : 'forbid'
    staticPolicies[reason] = `${effect}(principal, action, resource) when { ${test} };`
  }
  const parsed = sdk.preparsePolicySet(id, {staticPolicies})
  if (parsed.type !== 'success') throw Error(JSON.stringify(parsed))
  const resource = {type:'Store', id:'local'}
  return wire => {
    const {agent, action, ...context} = input(wire)
    const result = sdk.statefulIsAuthorized({
      principal:{type:'Role', id:agent}, action:{type:'Action', id:action},
      resource, context, entities:[], preparsedPolicySetId:id
    })
    if (result.type !== 'success') throw Error(JSON.stringify(result))
    const {decision, diagnostics} = result.response
    if (diagnostics.errors.length) throw Error(JSON.stringify(diagnostics.errors))
    // Cedar returns an unordered set of matching forbid IDs. Use Blood's
    // precedence when more than one policy prevents this effect.
    for (const [id] of conditions) {
      if (!diagnostics.reason.includes(id)) continue
      const answer = verdict(id)
      if ((answer.decision === 'allow' ? 'allow' : 'deny') !== decision) break
      return answer
    }
    throw Error('Missing or inconsistent Cedar rule')
  }
}

async function casbinEngine() {
  const {newModelFromString, StringAdapter, newEnforcer} = requirePeer('casbin')
  const conditions = rules(false)
  const clauses = conditions.map(([reason, test]) => `(p.reason == "${reason}" && (${test}))`)
  const model = newModelFromString(`[request_definition]
r = req
[policy_definition]
p = reason, eft
[policy_effect]
e = priority(p.eft) || deny
[matchers]
m = ${clauses.join(' || ')}`)
  const policies = conditions.map(([id]) => {
    const effect = verdict(id).decision === 'allow' ? 'allow' : 'deny'
    return `p, ${id}, ${effect}`
  })
  const enforcer = await newEnforcer(model, new StringAdapter(policies.join('\n')))
  return wire => {
    const [allowed, rule] = enforcer.enforceExSync(input(wire))
    if (rule.length !== 2 || allowed !== (rule[1] === 'allow')) throw Error('Missing or inconsistent Casbin rule')
    return verdict(rule[0])
  }
}

// Independent direct implementation of the same checks, without a policy SDK.
function javascript(wire) {
  const q = input(wire)
  const create = q.action === 'draft.create', remove = q.action === 'draft.delete'
  const read = q.action === 'draft.read', audit = q.action === 'audit.read'
  if (q.scoped) {
    if (!create || q.approved) return verdict('invalid_request')
    if (!q.conflict && (q.matches > 1 || (q.bound && !q.matches) || q.duplicate !== (q.matches === 1)))
      return verdict('receipt_mismatch')
  }
  if (!create && !remove && !read && !audit) return verdict('unknown_action')
  if (!((q.agent === 'writer' && !audit) || (q.agent === 'reviewer' && (read || audit))))
    return verdict('agent_forbidden')
  if (q.scope !== (audit ? 'audit' : 'drafts')) return verdict('scope_mismatch')
  if (q.units !== Number(create)) return verdict('units_mismatch')
  if (q.conflict) return verdict('idempotency_conflict')
  if (q.duplicate) return verdict('already_applied')
  if (q.spent + q.units > q.limit) return verdict('budget_exceeded')
  if (remove && !q.approved) return verdict('approval_required')
  return verdict(remove ? 'approved' : 'permitted')
}

export async function createEngine(name) {
  if (name === 'cedar') return cedarEngine()
  if (name === 'casbin') return casbinEngine()
  if (name === 'javascript') return javascript
  throw Error('Unknown policy engine')
}
