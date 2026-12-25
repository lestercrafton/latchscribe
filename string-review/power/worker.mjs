import {createInterface} from 'node:readline';
function judge(r) {
  if (!r.same_input || r.dim || r.idle || r.curtailed || !r.production || r.verdict!=='fits' || !(r.volts>0)) return 'H';
  if (r.test==='voltage') return r.typical>0 && r.volts>=r.typical*0.88 && r.volts<=r.typical*1.20?'C':'H';
  if (r.test==='modules') return Number.isInteger(r.baseline) && r.baseline>0 && r.modules===r.baseline?'C':'H';
  return 'H';
}
const input=createInterface({input:process.stdin});
console.log('ready');
for await (const line of input) console.log(judge(JSON.parse(line)));
