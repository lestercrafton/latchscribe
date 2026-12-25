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
    for a,b in zip(table[::2],table[1::2]):
        require(all(a[k]==b[k] for k in ('trial','workload','concurrency')))
        order = ('session','connected')
        require((a['policy'],b['policy'])==(order if int(a['trial'])%2 else order[::-1]))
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


HERE = Path(__file__).resolve().parent


def match_million(path):
    data=rows(path)
    baseline=rows(HERE.parent/'million.csv')
    fields=['batch','shard','created','reused','blocked','read','awaiting_approval','replayed']
    require(len(data)==100 and [[r[k] for k in fields] for r in data]==
            [[r[k] for k in fields] for r in baseline])
    return sum(int(r['replayed']) for r in data)


def saved():
    stops = rows(HERE/'mac-restart.csv')
    require(len(stops)==10000)
    for i,r in enumerate(stops):
        require((int(r['shard']),int(r['trial']))==(i//1250,1+i%1250))
        expected = ('after','reused') if i%2 else ('before','created')
        require((r['kill_relative_to_commit'],r['recovery'])==expected and int(r['restart_us'])>0)
    return dict(mac_restarts=len(stops),
                replayed={k:match_million(HERE/(k+'-million.csv')) for k in ('linux','mac','mac-control','mac-metered')},
                paired={k:paired(rows(HERE/(k+'.csv'))) for k in ('mac-pilot','mac','linux','mac-final')})


if __name__=='__main__':
    if sys.argv[1:]==['saved']:
        print(json.dumps(saved(),indent=2))
        sys.exit(0)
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
        require(match_million(root/'million.csv')==1000000)
        require(sorted(rows(root/'approvals.csv'),key=lambda r:(r['shard'],r['batch']))==
                sorted(rows(Path(__file__).resolve().parents[1]/'approvals.csv'),key=lambda r:(r['shard'],r['batch'])))
        print('All 100 database counts matched the Mac, including every approval check and replay total.')
    else:
        raise SystemExit('Unknown check')
