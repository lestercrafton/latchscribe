// Publish only the two verified measurement tables and the display values.
const { execFileSync } = require('node:child_process')
const { readFileSync, writeFileSync, copyFileSync } = require('node:fs')
const { join } = require('node:path')
const assert = require('node:assert/strict')
const report = JSON.parse(execFileSync(process.execPath, [join(__dirname, 'bench/authz/recount.mjs')], {encoding:'utf8'}))
const target = join(__dirname,'public/benchmark/retries')
const source = join(__dirname,'bench/retries/results.csv')
const [header,...lines] = readFileSync(source,'utf8').trimEnd().split(/\r?\n/)
const fields = header.split(',')
const rows = lines.map(line => Object.fromEntries(line.split(',').map((v,i) => [fields[i], i<3 ? v : Number(v)])))
assert.equal(rows.length, report.retry_rows)
// Keep the static summary accessible without scripts. Fail if the measurements move.
const {latchscribe:before, latchscribe_task:after} = report.retries
assert.deepEqual([before.extra_effects, after.extra_effects, after.tasks, before.completed_without_duplicates,
                  after.completed_without_duplicates, before.incomplete, after.incomplete], [1320,0,4800,3440,4720,80,80])
assert.equal(report.typed_over.casbin.toFixed(1),'10.8')
assert.equal(Math.round(report.typed_over.cedar),507)
assert.equal(Math.max(...Object.values(report.overall).map(d => d.decisions_s)), report.overall.javascript.decisions_s)
writeFileSync(join(target,'data.json'), JSON.stringify({rows, timing:[report.overall,...report.trial_medians]})+'\n')
copyFileSync(source,join(target,'results.csv'))
copyFileSync(join(__dirname,'bench/authz/runs.csv'),join(target,'runs.csv'))
