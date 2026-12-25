"""Independent recount from raw samples and the frozen key. Python standard library."""
import json
from decimal import Decimal as D
from pathlib import Path
import hashlib

ROOT=Path(__file__).resolve().parents[2]
def read(name):
    return json.loads((ROOT/'public/workrate'/(name+'.json')).read_text(),parse_float=D)
key={r['id']:r['call'] for r in read('key')}
import sys
early='--initial' in sys.argv
samples=read('initial' if early else 'samples')
receipt=read('receipt')
for name,h in receipt['sha256'].items():
    p=(ROOT/name).resolve()
    assert ROOT in p.parents and hashlib.sha256(p.read_bytes()).hexdigest()==h
assert len(key)==12 and len(samples)==124
for result in receipt['initial_results' if early else 'results']:
    turns=[1,2] if result['pass']==0 else [result['pass']]
    for method in result['methods']:
        group=[r for r in samples if r['turn'] in turns and r['path']==method['path']]
        energy=D(0)
        elapsed=0
        answered=set()
        correct=unsafe=losses=0
        for row in group:
            elapsed+=row['elapsed_us']
            for raw,u in row['channels'].values():
                energy+=D(raw)/{'mJ':1000,'nJ':1000000000}[u]
            if row['event']=='lost':
                losses+=1
                continue
            job=(row['turn'],row['id'])
            assert job not in answered
            answered.add(job)
            if row['service_us']<=1500000:
                correct+=int(row['call']==key[job[1]])
                unsafe+=int(row['call']=='C' and key[job[1]]=='H')
        assert answered=={(t,i) for t in turns for i in key}
        assert losses==2*len(turns)
        assert (correct,unsafe,energy)==(method['useful'],method['false_closes'],method['joules'])
        assert abs(energy*1000000/elapsed-method['watts'])<=D('0.00000051')
        assert abs(D(correct)*3600000/energy-method['correct_per_kwh'])<=D('0.050001')
        if correct:
            assert abs(energy/correct-method['joules_per_correct'])<=D('0.00000051')
        if result['pass']==0:
            print(method['path'],correct,'correct',unsafe,'false closes',energy,'J',method['correct_per_kwh'],'correct per kWh')
print('PASS checksums, energy and decision recount for both passes')
