"""Summarize each fresh run with a strict count and schedule check."""
import csv
import json
import sys
from collections import Counter
from pathlib import Path
from statistics import median


def require(ok):
    if not ok:
        raise ValueError('Unexpected benchmark rows or outcomes')


def rows(path):
    with path.open(newline='') as f:
        return list(csv.DictReader(f))


def paired(table):
    require(len(table)==48)
    report = []
    for kind in ('distinct', 'retry'):
        for n in ('1','16'):
            group = [r for r in table if (r['workload'],r['concurrency'])==(kind,n)]
            values = {}
            for mode in ('session','connected'):
                data = [r for r in group if r['policy']==mode]
                require([int(r['trial']) for r in data] == list(range(1,7)))
                for r in data:
                    require(int(r['ok'])==120 and int(r['errors'])==0)
                    expected = 1 if kind=='retry' else 120
                    require((int(r['created']),int(r['reused']))==(expected,120-expected))
                    require(0<float(r['calls_per_second']) and
                            0<int(r['p50_ns'])<=int(r['p95_ns'])<=int(r['p99_ns']))
                values[mode] = [float(r['calls_per_second']) for r in data]
                values[mode+'_p95'] = median(int(r['p95_ns'])/1e6 for r in data)
            a,b=values['session'],values['connected']
            report.append(dict(workload=kind,concurrency=int(n),before=median(a),after=median(b),
                               ratio=median(b)/median(a),wins=sum(y>x for x,y in zip(a,b)),
                               p95_before_ms=values['session_p95'],p95_after_ms=values['connected_p95']))
    return report


if __name__=='__main__':
    action,folder=sys.argv[1:]
    root=Path(folder)
    if action=='load':
        print(json.dumps(paired(rows(root/'paired.csv'))))
    elif action=='smoke':
        race=rows(root/'race.csv')
        require(len(race)==1000 and Counter(r['outcome'] for r in race)=={'created':1,'blocked':999})
        stops=rows(root/'restart.csv')
        counts=Counter((r['kill_relative_to_commit'],r['recovery']) for r in stops)
        require(counts=={('before','created'):500,('after','reused'):500})
        print('Race verified with one winner and 999 denials. Recovery counts',counts)
    elif action=='million':
        data=rows(root/'million.csv')
        baseline=rows(Path(__file__).resolve().parents[1]/'million.csv')
        fields=['batch','shard','created','reused','blocked','read','awaiting_approval','replayed']
        require(len(data)==100 and [[r[k] for k in fields] for r in data]==
                [[r[k] for k in fields] for r in baseline])
        require(sorted(rows(root/'approvals.csv'),key=lambda r:(r['shard'],r['batch']))==
                sorted(rows(Path(__file__).resolve().parents[1]/'approvals.csv'),key=lambda r:(r['shard'],r['batch'])))
        print('All 100 database counts matched the Mac, including every approval check and replay total.')
    else:
        raise SystemExit('Unknown check')
