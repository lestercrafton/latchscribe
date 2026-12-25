// One request outstanding per socket. Use the production policy worker's framing.
import {readSync, writeSync} from 'node:fs'
import {createEngine} from './engines.mjs'

const evaluate = await createEngine(process.argv[2])
const buf = Buffer.alloc(4097)
if (readSync(0,buf,0,1,null)!==1 || buf[0]!==30) throw Error('Expected a session')
let used = 0
while (true) {
  const n=readSync(0,buf,used,buf.length-used,null)
  if (!n && !used) break
  if (!n) throw Error('Incomplete request')
  used+=n
  if (buf[used-1]!==10) {
    if (used===buf.length) throw Error('Oversized request')
    continue
  }
  const answer=evaluate(JSON.parse(buf.toString('utf8',0,used-1)))
  const line=JSON.stringify(answer)+'\n'
  if (line.length>512 || writeSync(1,line)!==Buffer.byteLength(line)) throw Error('Bad reply')
  used=0
}
