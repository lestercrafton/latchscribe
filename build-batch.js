// Make one offline HTML file. Reuse the reviewed Node scoring function verbatim.
// The CLI adds a checksum of the original file. The browser accepts live edits.
const fs = require('node:fs')
const path = require('node:path')
const base = path.join(__dirname,'promises','workrate')
const read=name=>fs.readFileSync(path.join(base,name),'utf8')
const source=read('batch.mjs')
const logic=source.slice(source.indexOf('const positive='),source.indexOf('if(process.argv[1]')).replace('export function scoreBatch','function scoreBatch')
if(!logic.includes('function scoreBatch')||logic.includes('import '))throw Error('Check batch scorer')
const example=JSON.stringify(JSON.parse(read('example.json'))).replaceAll('<','\\u003c')
const html=read('operator.template.html').replace('__BATCH__',()=>logic).replace('__EXAMPLE__',()=>example)
fs.writeFileSync(path.join(__dirname,'public','workrate','operator.html'),html)
