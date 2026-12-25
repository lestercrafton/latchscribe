"""Matched cadence for an existing local model and a fixed Blood policy."""
from pathlib import Path
import subprocess, time, json, sys
import local
clock=time.monotonic
delay=2
cases=json.loads(Path('../../public/escrow/cases.json').read_text())+json.loads(Path('../../public/escrow/order.json').read_text())
answer=dict(zip([101,102,103,104,105,106,7301,7302],'CHHCCHCH'))
def process(command):
    p=subprocess.Popen(command,text=True,stdin=subprocess.PIPE,stdout=subprocess.PIPE)
    assert p.stdout.readline().strip()=='ready'
    return p
def sample():
    meter.stdin.write('read\n')
    meter.stdin.flush()
    values={}
    for line in meter.stdout:
        if line.strip()=='end': break
        name,unit,n=line.rstrip().split('\t')
        assert name not in values and int(n)>=0
        values[name]=[int(n),unit]
    assert set(values)=={'CPU Energy','GPU Energy','DRAM0','ANE0'}
    return values
def blood(item):
    worker.stdin.write(json.dumps([item],separators=(',',':'))+'\n')
    worker.stdin.flush()
    return json.loads(worker.stdout.readline())['calls']
def score(group,item):
    row={}
    if group=='model':
        r=local.generate([item])
        row.update({k:r.get(k) for k in ('prompt_eval_count','eval_count','done_reason')})
        try: row['call']=json.loads(r['response'])['calls']
        except (KeyError,TypeError,ValueError): row['call']='invalid'
    if group=='blood': row['call']=blood(item)
    if group!='idle':
        i=item['contract']['id']
        row.update(id=i,expected=answer[i],correct=row['call']==answer[i])
    return row
def block(num,group,items):
    time.sleep(1)
    sample()
    start=clock()
    for item in items:
        tick=clock()
        result=score(group,item)
        elapsed=clock()-tick
        time.sleep(max(0,delay-elapsed))
        power=sample()
        end=clock()
        print(json.dumps(dict(block=num,path=group,seconds=round(end-start,6),service_s=round(elapsed,6),channels=power,**result)),flush=True)
        start=end

if __name__=='__main__':
    if len(sys.argv)!=3 or sys.argv[1] not in ('1','2'):
        sys.exit("Specify a pass number and an existing local model name")
    local.model=sys.argv[2]
    local.check()
    meter=process(['./meter'])
    worker=process(['node','worker.mjs'])
    try:
        for case in cases: blood(case)
        local.generate([cases[4]])
        time.sleep(1)
        paths=['model','blood','blood','model'] if sys.argv[1]=='1' else ['blood','model','model','blood']
        block(0,'idle',[None]*4)
        for n,path in enumerate(paths,1):
            block(n,path,cases if n<=2 else cases[::-1])
        block(5,'idle',[None]*4)
    finally:
        for p in (meter,worker):
            p.stdin.close()
            p.wait(timeout=5)
