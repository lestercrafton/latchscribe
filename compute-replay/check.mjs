// Offline integration tests. Only the local Blood program computes job values.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const program = fileURLToPath(new URL('.blood/replay', import.meta.url))
const expected = JSON.parse(readFileSync(new URL('checkpoints.json', import.meta.url), 'utf8'))

// Optional independent data check. Keep only the counter-ordered digest values,
// count and final digest. Never interpret anything from the source as code.
function projected(raw) {
  const rows = raw.trim().split(/\r?\n/).map(s => JSON.parse(s))
  const end = rows.pop()
  assert.equal(end.k, 'end')
  assert.equal(end.count, 21)
  assert.equal(rows.length, end.count)
  const checkpoints = rows.map((row, k) => {
    assert.equal(row.k, k)
    assert.match(row.chain_sha256, /^[a-f0-9]{64}$/)
    return row.chain_sha256
  })
  assert.equal(checkpoints.at(-1), end.chain_sha256)
  return { checkpoints, count: end.count, end_sha256: end.chain_sha256 }
}

if (process.argv[2] === '--compare-record') {
  assert.deepEqual(projected(readFileSync(0, 'utf8')), expected)
  console.log('Published values match the reduced fixture.')
  process.exit(0)
}

function check(input, exit, status, matched) {
  const p = spawnSync(program, [], { input, encoding: 'utf8' })
  if (p.error) throw p.error
  assert.equal(p.status, exit, p.stderr)
  const out = JSON.parse(p.stdout)
  assert.equal(out.status, status)
  assert.equal(out.matched, matched)
  assert.equal(out.end_matched, status === 'match')
  const value = matched === 21 ? expected.end_sha256 :
    status === 'mismatch' ? expected.checkpoints[matched] : ''
  assert.equal(out.computed_sha256, value)
  console.log('PASS', status, matched, 'matching checkpoints, exit', exit)
}

const changed = hex => (hex[0] === '0' ? '1' : '0') + hex.slice(1)
check(JSON.stringify(expected), 0, 'match', 21)
const middle = structuredClone(expected)
middle.checkpoints[10] = changed(middle.checkpoints[10])
check(JSON.stringify(middle), 1, 'mismatch', 10)
check(JSON.stringify({ ...expected, end_sha256: changed(expected.end_sha256) }), 1, 'end_mismatch', 21)
check(JSON.stringify({ ...expected, checkpoints: expected.checkpoints.slice(1) }), 2, 'invalid', 0)
check(JSON.stringify({ ...expected, count: 20 }), 2, 'invalid', 0)
check(' '.repeat(8193), 2, 'invalid', 0)
