// Offline replay. Supply an array of parsed public contract responses on stdin.
// This program never follows a URL. It never loads code supplied in an input.
import {readFileSync} from 'node:fs'
import {assess} from '../public/escrow/check.mjs'

const module = new WebAssembly.Module(readFileSync(new URL('../public/promises/escrow.wasm',import.meta.url)))
const inputs = JSON.parse(readFileSync(0, 'utf8'))
if (!Array.isArray(inputs) || !inputs.length || inputs.length > 1000) throw Error('Expected 1 to 1000 records')
const results = inputs.map(item => {
  const id = Number.isSafeInteger(item?.contract?.id) ? item.contract.id : null
  const {verdict,reason,released,returned,remaining} = assess(item,module)
  if (reason === 'invalid') return {id, verdict, reason}
  return {id, verdict, reason, released_microshares:released, returned_microshares:returned, remaining_microshares:remaining}
})
console.log(JSON.stringify(results,null,2))
