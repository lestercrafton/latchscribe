// Generates only public assets. No draft database or local executable is included.
const fs = require('node:fs');
fs.mkdirSync('public/demo', {recursive: true});
fs.mkdirSync('public/.well-known', {recursive: true});
const viewer = fs.readFileSync('docs/index.html','utf8')
  .replace('https://lestercrafton.github.io/latchscribe/preview.png','https://latchscribe.com/demo/preview.png')
  .replace('https://lestercrafton.github.io/latchscribe/','https://latchscribe.com/demo/')
  .replace('class="brand">','class="brand" aria-label="LatchScribe">')
  .replace('LatchScribe<span>Trace inspector</span>', '<a style="color:inherit;text-decoration:none" href="/">LatchScribe</a><span>Trace inspector</span>');
fs.writeFileSync('public/demo/index.html',viewer);
fs.copyFileSync('docs/preview.png','public/demo/preview.png');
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
