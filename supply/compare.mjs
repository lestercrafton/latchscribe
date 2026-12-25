import {readFileSync} from 'node:fs'
import {compare} from '../public/compare/check.mjs'

try {
  const data = readFileSync(0)
  if (data.length > 262144) throw Error('Maximum input is 256 KiB')
  const module = new WebAssembly.Module(readFileSync(new URL('../public/supply/choice.wasm',import.meta.url)))
  const snapshot = JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(data))
  console.log(JSON.stringify(compare(snapshot,module),null,2))
} catch (error) {
  console.error('Comparison stopped.',error.message)
  process.exitCode = 1
}
