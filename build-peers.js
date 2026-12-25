// Only the checked CSVs and derived aggregates belong on the public page.
const {copyFileSync,writeFileSync}=require('node:fs')
const {join}=require('node:path')
const data=require('./bench/peers/recount.cjs')()
const target=join(__dirname,'public/benchmark/peers')
for(const name of ['mixed.csv','retry.csv']){
  copyFileSync(join(__dirname,'bench/peers',name),join(target,name))
}
writeFileSync(join(target,'summary.json'),JSON.stringify(data)+'\n')
