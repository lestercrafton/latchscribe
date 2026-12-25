// Run the unmodified MCP conformance CLI on a new loopback server.
// Only check identifiers and statuses are exported. Discard URIs and raw traffic.
const assert = require('node:assert/strict')
const {spawn} = require('node:child_process')
const {once} = require('node:events')
const {createServer} = require('node:http')
const {mkdtempSync, readFileSync, readdirSync, rmSync} = require('node:fs')
const {tmpdir} = require('node:os')
const {join, resolve} = require('node:path')
const versions = ['2026-07-28', '2025-11-25', '2025-06-18', '2025-03-26']

function collect(dir) {
  const rows = []
  for (const scenario of readdirSync(dir).sort()) {
    const match = /^server-([a-z0-9-]+)-\d{4}-\d{2}-\d{2}T/.exec(scenario)
    assert(match, 'Unexpected scenario filename')
    const checks = JSON.parse(readFileSync(join(dir, scenario, 'checks.json'), 'utf8'))
    for (const {id, status} of checks) {
      assert.match(id, /^[a-zA-Z0-9_.-]+$/)
      assert(['SUCCESS', 'FAILURE', 'SKIPPED', 'WARNING', 'INFO'].includes(status))
      rows.push([match[1], id, status])
    }
  }
  assert(rows.length, 'Missing test results')
  return rows
}

async function main() {
  assert(process.argv[2], 'Pass the conformance binary path')
  const cli = resolve(process.argv[2])
  const root = mkdtempSync(join(tmpdir(), 'mcp-local-'))
  const server = createServer(require('../../../api/mcp.js'))
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const url = 'http://127.0.0.1:' + server.address().port + '/mcp'
    console.log('revision,scenario,check,status')
    for (const version of versions) {
      const dir = join(root, version)
      const child = spawn(cli, ['server', '--url', url, '--suite', 'active', '--spec-version',
        version, '--output-dir', dir], {cwd: root, stdio: ['ignore', 'pipe', 'inherit']})
      let stdout = ''
      child.stdout.on('data', s => { stdout += s })
      const [code] = await once(child, 'close')
      const rows = collect(dir)
      const count = status => rows.filter(row => row[2] === status).length
      const passes = count('SUCCESS'), failures = count('FAILURE')
      assert(stdout.includes('Total: ' + passes + ' passed, ' + failures + ' failed'), 'Unexpected report')
      assert.equal(code, failures ? 1 : 0)
      if (failures) process.exitCode = 1
      console.error(version, passes, 'passed,', failures, 'failed')
      for (const row of rows) console.log([version, ...row].join(','))
    }
  } finally {
    server.close()
    server.closeAllConnections()
    rmSync(root, {recursive:true, force:true})
  }
}

if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 2 })
module.exports = {collect, versions}
