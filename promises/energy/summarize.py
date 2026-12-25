import json,statistics as st
from pathlib import Path
import sys
if len(sys.argv)==3:
    rows=[dict(json.loads(line),**{'pass':n}) for n,f in enumerate(sys.argv[1:],1) for line in Path(f).read_text().splitlines()]
else:
    rows=json.loads((Path(__file__).resolve().parents[2]/'public/escrow/power/measurements.json').read_text())
assert len(rows)==80
labels=['CPU Energy','GPU Energy','DRAM0','ANE0']
def joules(r,k):
    n,u=r['channels'][k]
    return n*{'mJ':1e-3,'nJ':1e-9}[u]
def summarize(rs):
    energy={k:sum(joules(r,k) for r in rs) for k in labels}
    sec=sum(r['seconds'] for r in rs)
    total=sum(energy.values())
    return dict(n=len(rs),correct=sum(r.get('correct',False) for r in rs),secs=sec,total_j=total,j_per=total/len(rs),watts=total/sec,median_w=st.median(sum(joules(r,k) for k in labels)/r['seconds'] for r in rs),median_ms=1000*st.median(r['service_s'] for r in rs),channels_j=energy)
key=dict(zip([101,102,103,104,105,106,7301,7302],'CHHCCHCH'))
for trial in [1,2]:
    paths=['idle','model','blood','blood','model','idle']
    if trial==2: paths=['idle','blood','model','model','blood','idle']
    for n,path in enumerate(paths):
        batch=[r for r in rows if r['pass']==trial and r['block']==n]
        assert all(x['path']==path for x in batch)
        if path=='idle': assert len(batch)==4
        else: assert [x['id'] for x in batch]==(list(key) if n<=2 else list(key)[::-1])
for r in rows:
    if r['path']!='idle':
        assert r['expected']==key[r['id']] and r['correct']==(r['call']==r['expected'])
    assert 1.96 < r['seconds'] < 2.15 and 0<=r['service_s']<2
    assert all(joules(r,k)>=0 for k in labels)
for name in ('model','blood'):
    assert sorted(r['id'] for r in rows if r['path']==name)==sorted([101,102,103,104,105,106,7301,7302]*4)
summary={name:summarize([r for r in rows if r['path']==name]) for name in ['idle','model','blood']}
for trial in (1,2):
    for name in ('idle','model','blood'):
        part=[r for r in rows if r['pass']==trial and r['path']==name]
        summary[f"pass{trial}-{name}"]=summarize(part)
    for i in range(6):
        block=[r for r in rows if r['pass']==trial and r['block']==i]
        summary[f"{trial}-{i}-{block[0]['path']}"]=summarize(block)
print('Scope, correct, samples, seconds, joules, joules/slot, watts, median watts, median service milliseconds')
for name in ['model','blood']:
    summary[name+'-six']=summarize([r for r in rows if r['path']==name and r['id']<=106])
    summary[name+'-challenge']=summarize([r for r in rows if r['path']==name and r['id']>106])
for name,r in summary.items():
    print(name,r['correct'],r['n'],*(round(r[k],5) for k in ['secs','total_j','j_per','watts','median_w','median_ms']))
for suf in ['','-six','-challenge']:
    print('reduction %',suf,*(round(100*(1-summary['blood'+suf][k]/summary['model'+suf][k]),3) for k in ('watts','j_per')))
print('disagreements',[(r['path'],r['id'],r['call'],r['expected']) for r in rows if r.get('correct')==False])
print('channels',[(n, {k:round(v,2) for k,v in summary[n]['channels_j'].items()}) for n in ['model','blood','idle']])
if '--json' in sys.argv: print(json.dumps(summary,indent=2))
