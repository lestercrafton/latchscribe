import {readFileSync} from 'node:fs'
import {createInterface} from 'node:readline'
import {assess} from '../../public/escrow/check.mjs'
const wasm = new WebAssembly.Module(readFileSync(new URL('../../public/promises/escrow.wasm',import.meta.url)))
console.log("ready")
for await (const line of createInterface({input:process.stdin})) {
  const [c] = JSON.parse(line)
  const answer = assess(c,wasm)
  console.log(JSON.stringify({calls:answer.verdict==='close'?'C':'H'}))
}
