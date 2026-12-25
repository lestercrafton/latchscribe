// Offline check of the two published, unquoted CSV tables. No policy engine or installer.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

function read(file, header, size, textFields) {
  const lines = readFileSync(new URL(file, import.meta.url), 'utf8').replace(/\r?\n$/, '').split(/\r?\n/)
  assert.equal(lines.shift(), header, file + ' header')
  assert.equal(lines.length, size, file + ' row count')
  const names = header.split(',')
  return lines.map((line, i) => {
    const where = file + ' line ' + (i + 2)
    const cells = line.split(',')
    assert.equal(cells.length, names.length, where + ' column count')
    const row = {where}
    names.forEach((key, j) => {
      const v = cells[j]
      if (textFields.includes(key)) row[key] = v
      else {
        assert(/^(0|[1-9]\d*)(\.\d+)?$/.test(v) && Number.isSafeInteger(Math.ceil(+v)), where + ' invalid ' + key)
        row[key] = Number(v)
      }
    })
    return row
  })
}

const versions = {blood_typed:'0.0.21', blood_json:'0.0.21', cedar:'4.16.0', casbin:'5.51.1', javascript:'v25.4.0'}
const adapters = Object.keys(versions)
const runs = read('runs.csv', 'trial,round,position,adapter,version,requests,p50_us,p95_us,p99_us,wall_ms,cpu_ms,decisions_s',
                  150, ['adapter','version'])
for (const [i,r] of runs.entries()) {
  const round = Math.floor(i / 5) % 10, slot = i % 5
  const expected = adapters[(round + (round < 5 ? slot : 4 - slot)) % 5]
  assert.deepEqual([r.trial,r.round,r.position,r.adapter,r.version,r.requests],
    [1 + Math.floor(i / 50),round + 1,slot + 1,expected,versions[expected],22000], r.where + ' schedule or version')
  assert(r.p50_us > 0 && r.p50_us <= r.p95_us && r.p95_us <= r.p99_us && r.cpu_ms > 0 && r.wall_ms > 0,
    r.where + ' timings')
  assert.equal(r.decisions_s, Math.round(1000 * r.requests / r.wall_ms), r.where + ' throughput')
}

function median(values) {
  values.sort((a,b) => a - b)
  const middle = Math.floor(values.length / 2)
  return values.length % 2 ? values[middle] : (values[middle-1] + values[middle]) / 2
}

const summarize = rows => Object.fromEntries(adapters.map(name => {
  const group = rows.filter(r => r.adapter === name)
  return [name, Object.fromEntries(['decisions_s','p50_us','p95_us','p99_us'].map(k => [k,median(group.map(r => r[k]))]))]
}))
const trials = [1,2,3].map(t => summarize(runs.filter(r => r.trial === t)))
const overall = summarize(trials.flatMap(t => adapters.map(adapter => ({adapter, ...t[adapter]}))))
const typed_over = Object.fromEntries(adapters.map(a => [a,overall.blood_typed.decisions_s / overall[a].decisions_s]))

const labels = ['agent','retry_mode','implementation']
const counts = ['tasks','tasks_with_duplicates','extra_effects','tasks_completed','completed_without_duplicates']
const rows = read('../retries/results.csv', [...labels,...counts].join(','),75,labels)
const modes = ['agent_retry','tool_retry','whole_run','at_least_once','no_retry']
const implementations = ['none','idem_keys','runtime_receipts','latchscribe','latchscribe_task']
const retries = {}
for (const impl of implementations) {
  const total = Object.fromEntries(counts.map(k => [k,0]))
  for (const agent of ['stable_key','naive','careful']) for (const mode of modes) {
    const cell = rows.filter(r => r.agent === agent && r.retry_mode === mode && r.implementation === impl)
    assert.equal(cell.length, 1, 'Expected one row for ' + [agent,mode,impl].join('/'))
    // The transport repeats the original key. A careful caller checks visible errors,
    // but a second unconditional delivery can repeat both steps of 40 tasks.
    const careful = agent === 'careful'
    const repeats = mode === 'tool_retry' || mode === 'at_least_once' || (!careful && mode !== 'no_retry')
    const newKey = agent !== 'stable_key' && mode !== 'tool_retry'
    const keyOnly = impl === 'idem_keys' || impl === 'latchscribe'
    const duplicates = repeats && (impl === 'none' || (keyOnly && newKey)) ? 320 : 0
    const extra = duplicates && careful && mode === 'at_least_once' ? 360 : duplicates
    const done = !careful && mode === 'no_retry' ? 280 : 320
    const r = cell[0]
    assert.deepEqual(counts.map(k => r[k]), [320,duplicates,extra,done,done-duplicates], r.where + ' retry outcomes')
    for (const k of counts) total[k] += r[k]
  }
  retries[impl] = {...total, incomplete:total.tasks-total.tasks_completed}
}
console.log(JSON.stringify({timing_rows:runs.length, trial_medians:trials, overall, typed_over,
  retry_rows:rows.length, retries},null,2))
