// Copy only published tables. Derive the interactive values from the same rows as the offline CLI.
const {copyFileSync,writeFileSync} = require('node:fs')
const {join,basename} = require('node:path')
const summary = require('./bench/endurance/recount.cjs')()
const target = join(__dirname,'public/benchmark/endurance')
for(const name of ['restarts.csv','session-restarts.csv','million.csv','approvals.csv','measurement.txt','race.csv',
  'recovery/agent-retry.csv','recovery/preauthorized.csv','recovery/agent-effects.csv',
  'replication/mac.csv','replication/mac-final.csv','replication/mac-pilot.csv','replication/linux.csv',
  'replication/mac-restart.csv','replication/mac-million.csv','replication/mac-control-million.csv',
  'replication/linux-million.csv','replication/mac-metered-million.csv','replication/mac-metered-measurement.txt','mcp/before.csv','mcp/after.csv','mcp/load.csv','ordering/results.csv']){
  copyFileSync(join(__dirname,'bench/endurance',name),join(target,basename(name)))
}
writeFileSync(join(target,'summary.json'),JSON.stringify(summary)+'\n')
