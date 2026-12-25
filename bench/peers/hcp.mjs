// Run the pinned HCP task API against a local, non-deduplicating draft sink.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'

const revision = '01daaa5206a7504f89ca2582c2d1bd01d1d4a6b2'
const [checkout, directory, mode, option] = process.argv.slice(2)
const checkpoint = option === '--checkpoint'
if (process.argv.length !== (checkpoint ? 6 : 5) || !['first', 'repeat', 'both'].includes(mode)
    || (checkpoint && mode === 'both')) {
  throw new Error('Usage: node hcp.mjs HCP_CHECKOUT DIR first|repeat [--checkpoint] or DIR both')
}
const git = (...args) => execFileSync('git', ['--no-optional-locks', ...args],
  { cwd: checkout, encoding: 'utf8' }).trim()
assert.equal(git('rev-parse', 'HEAD'), revision, 'Unexpected HCP revision')
assert.equal(git('status', '--porcelain'), '', 'Use a clean HCP checkout')
const pkg = JSON.parse(readFileSync(join(checkout, 'package.json'), 'utf8'))
assert.equal(pkg.name, 'hcp-runtime')
assert.equal(pkg.version, '0.3.0')
const { HcpRuntime, createFlowIdentity } = await import(pathToFileURL(resolve(checkout, 'src/index.js')).href)

const principal = 'user:writer'
const resource = 'drafts:local'
const capability = 'draft.create'
const scope = 'drafts:write'
const cases = Array.from({ length: 500 }, (_, i) => ({
  input: { subject: 'Message', body: 'Draft ' + i },
  options: { principal, approval: { approved: true }, idempotency_key: 'op-' + i }
}))
const draftId = n => 'd-' + String(n).padStart(3, '0')

mkdirSync(directory, { recursive: true, mode: 0o700 })
const db = new DatabaseSync(join(directory, 'drafts.db'))
try {
  assert.equal(db.prepare('PRAGMA journal_mode=WAL').get().journal_mode, 'wal')
  db.exec('PRAGMA synchronous=FULL')
  assert.equal(db.prepare('PRAGMA synchronous').get().synchronous, 2)
  db.exec('CREATE TABLE IF NOT EXISTS drafts(id TEXT PRIMARY KEY, subject TEXT NOT NULL, body TEXT NOT NULL)')
  const count = db.prepare('SELECT count(*) AS n FROM drafts')
  const insert = db.prepare('INSERT INTO drafts(id,subject,body) VALUES(?,?,?)')
  const read = db.prepare('SELECT subject,body FROM drafts WHERE id=?')
  assert.equal(count.get().n, mode === 'repeat' ? cases.length : 0, 'Wrong starting draft count')

  // Only the explicit checkpoint experiment retains identity across processes.
  // Keep its throwaway PEM separate from the exported HCP state, inside DIR.
  const statePath = join(directory, 'hcp-state.json')
  const keyPath = join(directory, 'hcp-identity.pem')
  let snapshot, flowDomain
  let readTime = 0n
  if (checkpoint && mode === 'first') {
    const identity = createFlowIdentity()
    flowDomain = {
      domain_id: identity.domain_id,
      private_key_pem: identity.private_key.export({ format: 'pem', type: 'pkcs8' })
    }
  } else if (checkpoint) {
    const start = process.hrtime.bigint()
    snapshot = JSON.parse(readFileSync(statePath, 'utf8'))
    flowDomain = { domain_id: snapshot.domain_id, private_key_pem: readFileSync(keyPath, 'utf8') }
    readTime = process.hrtime.bigint() - start
  }
  const runtime = new HcpRuntime({ flowDomain })
  await runtime.registerProvider({
    manifest() {
      return {
        provider: { id: 'drafts', version: '1.0.0', title: 'Local drafts' },
        capabilities: [{
          id: capability, version: '1.0.0', title: 'Create a draft',
          input_schema: { type: 'object' }, output_schema: { type: 'object' },
          effects: { kind: 'write', risk: 'medium', dry_run: 'unsupported', idempotency: 'supported' },
          security: { required_scopes: [scope], data_in: [], approval: { default: 'required' } }
        }]
      }
    },
    resourceFor() { return resource },
    invoke({ input }) {
      // Every actual provider invocation commits a new row. Only HCP can suppress it.
      db.exec('BEGIN IMMEDIATE')
      try {
        const id = draftId(count.get().n + 1)
        insert.run(id, input.subject, input.body)
        db.exec('COMMIT')
        return { id }
      } catch (error) {
        if (db.isTransaction) db.exec('ROLLBACK')
        throw error
      }
    }
  })
  if (!snapshot) {
    runtime.grantCreate({ principal, scopes: [scope], resources: [resource], capabilities: [capability] })
  }

  for (const phase of mode === 'both' ? ['first', 'repeat'] : [mode]) {
    const replies = new Array(cases.length)
    const start = process.hrtime.bigint()
    if (snapshot) runtime.flowImportState(snapshot)
    for (let i = 0; i < cases.length; i++) {
      const { input, options } = cases[i]
      replies[i] = await runtime.taskStart(capability, input, options)
    }
    if (checkpoint && phase === 'first') {
      // One planned save after all commits. The snapshot is separate from each write.
      const opts = { mode: 0o600, flag: 'wx', flush: true }
      writeFileSync(keyPath, flowDomain.private_key_pem, opts)
      writeFileSync(statePath, JSON.stringify(runtime.flowExportState()), opts)
    }
    const ns = Number(process.hrtime.bigint() - start + readTime)
    // Preserve the returned IDs even if HCP issued fresh ones after a restart.
    const ids = replies.map((reply, i) => {
      assert.equal(reply.status, 'COMPLETED', JSON.stringify(reply.error))
      const id = reply.result.id
      if (phase === 'first') assert.equal(id, draftId(i + 1))
      assert.deepEqual({ ...read.get(id) }, cases[i].input)
      return id
    })
    process.stdout.write(JSON.stringify({ phase, ns, ids }) + '\n')
  }
} finally {
  db.close()
}
