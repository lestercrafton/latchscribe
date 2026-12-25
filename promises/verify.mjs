// Compare a second implementation with locally trusted fixtures. No network.
// With --compare the only input is the other implementation's output.
import {readFileSync as read} from 'node:fs'
import {isDeepStrictEqual} from 'node:util'
import {check, simulate, reconcile} from '../public/promises/check.mjs'

const data = path => read(new URL('../public/'+path,import.meta.url))
const evidence = JSON.parse(data('promises/evidence.json'))
const readings = JSON.parse(data('power/readings.json'))
const review = new WebAssembly.Module(data('power/review.wasm'))
const grant = new WebAssembly.Module(data('promises/grant.wasm'))
const shares = new WebAssembly.Module(data('promises/shares.wasm'))
const result = {schema:'latchscribe.observations/v1',scope:'operator_examples_and_simulation',
  records:evidence.cases.map(r=>check(r,readings,review)),
  exchange:evidence.exchange.records.map(r=>reconcile(r,shares)),
  simulated:simulate(evidence.simulation.input,grant)}
if (process.argv.length === 2) {
  console.log(JSON.stringify(result,null,2))
} else if (process.argv.length === 3 && process.argv[2] === '--compare') {
  let answer = 'invalid_report'
  try {
    let raw = ''
    process.stdin.setEncoding('utf8')
    for await (const chunk of process.stdin) {
      raw += chunk
      if (raw.length > 16384) throw Error('oversized')
    }
    const other = JSON.parse(raw)
    if (other?.schema === result.schema && other.scope === result.scope) {
      answer = isDeepStrictEqual(other,result) ? 'matches' : 'disagrees'
    }
  } catch { /* No echo of third-party text */ }
  console.log(JSON.stringify({comparison:answer,meaning:'parsed values only',independence:'unverified'}))
  process.exitCode = {matches:0,disagrees:1,invalid_report:2}[answer]
} else {
  console.error('Usage: node promises/verify.mjs [--compare]')
  process.exitCode = 2
}
