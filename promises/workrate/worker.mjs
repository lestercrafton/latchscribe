import {readFileSync} from 'node:fs'
import {createInterface} from 'node:readline'
import {assess} from '../../public/escrow/check.mjs'
import {decide} from './plain.mjs'
const wasm = new WebAssembly.Module(readFileSync(new URL('../../public/promises/escrow.wasm',import.meta.url)))
console.log('ready')
for await (const line of createInterface({input:process.stdin})) {
  const {path, item} = JSON.parse(line)
  if (path === 'plain') console.log(decide(item))
  else if (path === 'blood' || path === 'review') console.log(assess(item,wasm).verdict==='close'?'C':'H')
  else throw Error('Unexpected method')
}
