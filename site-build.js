// Generates only public assets. No draft database or local executable is included.
const fs = require('node:fs');
require('./build-demo.js');
fs.mkdirSync('public/.well-known', {recursive: true});
fs.copyFileSync('example.json','public/example.json');
for(const path of ['server.json','.well-known/mcp.json','.well-known/mcp/server-card.json']){
  fs.mkdirSync(require('node:path').dirname('public/'+path),{recursive:true});
  fs.copyFileSync('server.json','public/'+path);
}
require('./build-notes.js');
require('./build-batch.js');
// Recount the separate fictional retry exercise from the same CLI used offline.
const recountInput = fs.readFileSync('supply/recount-example.json');
const recountData = require('node:child_process').execFileSync(process.execPath,
  ['supply/recount-offers.mjs'], { input:recountInput });
fs.writeFileSync('public/compare/attempts.json',recountInput);
fs.writeFileSync('public/compare/recount.json',recountData);

require('./build-comparison.js');
require('./build-endurance.js');
require('./build-peers.js');
