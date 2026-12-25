"""Two matched passes. Answers are never loaded into this runner."""
from pathlib import Path
import json, sys, subprocess, time
HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[1]
sys.path.insert(0,str(HERE.parent/'energy'))
import local

CLOCK=time.monotonic
SLOT=1.5
CHANNELS={'CPU Energy','GPU Energy','DRAM0','ANE0'}
ORDERS=[
    ['model','blood','review','plain'],
    ['blood','plain','model','review'],
    ['plain','review','blood','model'],
    ['review','model','plain','blood']
]

def schedule(ids):
    for turn in [1,2]:
        for _ in range(3):
            yield turn,'idle',None,'idle'
        groups=range(4) if turn==1 else range(3,-1,-1)
        for g in groups:
            for path in (ORDERS[g] if turn==1 else ORDERS[g][::-1]):
                positions=list(range(3*g,3*g+3))
                for pos in (positions if turn==1 else positions[::-1]):
                    if pos in (2,9):
                        yield turn,path,ids[pos],'lost'
                        yield turn,path,ids[pos],'retry'
                    else:
                        yield turn,path,ids[pos],'direct'
        for _ in range(3):
            yield turn,'idle',None,'idle'

def start(cmd):
    p=subprocess.Popen(cmd,stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
    if p.stdout.readline().strip()!='ready': raise RuntimeError('Worker unavailable')
    return p

def sample(meter):
    meter.stdin.write('read\n')
    meter.stdin.flush()
    counters={}
    for line in meter.stdout:
        if line.strip()=='end': break
        name,unit,n=line.rstrip().split('\t')
        if name in counters or unit not in ('mJ','nJ') or int(n)<0: raise ValueError('Counter error')
        counters[name]=[int(n),unit]
    if set(counters)!=CHANNELS: raise ValueError('Missing energy channel')
    return counters

def check(worker,path,item):
    if path=='idle': return {}
    row={}
    if path!='model':
        worker.stdin.write(json.dumps(dict(path=path,item=item),separators=(',',':'))+'\n')
        worker.stdin.flush()
        row['call']=worker.stdout.readline().strip()
        if row['call'] not in ('C','H'): raise ValueError('Unexpected worker response')
    if path=='model' or (path=='review' and row['call']=='H'):
        reply=local.generate([item])
        row['in_tokens']=reply.get('prompt_eval_count')
        row['out_tokens']=reply.get('eval_count')
        try: v=json.loads(reply['response'])['calls']
        except (KeyError,TypeError,ValueError): v=None
        row['opinion']=v if v in ('C','H') else 'invalid'
        if path=='model': row['call']=row['opinion']
    return row

def main():
    if len(sys.argv)!=3: sys.exit('Specify the energy sampler and an existing local model tag.')
    local.model=sys.argv[2]
    local.check()
    items=json.loads((ROOT/'public/workrate/cases.json').read_text())
    records={item['contract']['id']:item for item in items}
    if len(records)!=12 or len(items)!=12: raise ValueError('Expected 12 distinct contracts')
    meter=start([sys.argv[1]])
    worker=start(['node',str(HERE/'worker.mjs')])
    try:
        old=json.loads((ROOT/'public/escrow/cases.json').read_text())
        for i in old:
            for p in ['plain','blood']: check(worker,p,i)
        local.generate([old[4]])
        time.sleep(1)
        sample(meter)
        begin=CLOCK()
        for turn,path,i,event in schedule(list(records)):
            start_time=CLOCK()
            data=check(worker,path,records.get(i))
            elapsed=CLOCK()-start_time
            time.sleep(max(0,SLOT-elapsed))
            counters=sample(meter)
            end=CLOCK()
            print(json.dumps(dict(turn=turn,path=path,id=i,event=event,service_us=round(1e6*elapsed),
                                  elapsed_us=round(1e6*(end-begin)),channels=counters,**data)),flush=True)
            begin=end
    finally:
        for p in (worker,meter):
            p.stdin.close()
            p.wait(timeout=5)

if __name__=='__main__': main()
