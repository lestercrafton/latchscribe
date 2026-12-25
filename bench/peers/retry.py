"""Compare the observable result of repeating a real SQLite-backed save operation."""
import argparse
import csv
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import time
from contextlib import closing
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0,str(HERE.parents[1]))
import latch

N = 500
CASES = [('op-'+str(i),'Message','Draft '+str(i)) for i in range(N)]
ARMS = (('latchscribe','same'), ('dbos','restart'), ('hcp','same'),
        ('idempotent-tools','restart'), ('hcp-checkpoint','restart'), ('dbos','same'),
        ('latchscribe','restart'), ('idempotent-tools','same'), ('hcp','restart'))


def order(trial):
    # Every configuration appears in each position once.
    i=(trial-1)*5%len(ARMS)
    return ARMS[i:]+ARMS[:i]


def require(ok,detail):
    if not ok:
        raise RuntimeError(detail)


def run_latch(directory,mode):
    path=directory/'drafts.db'
    with latch.PolicySession() as policy:
        # Exclude worker launch, configuration and setup just as for the peer.
        latch.policy('writer','draft.read',0,1000,False,False,False,session=policy)
        store=latch.Store(path,limit=N*2,task_id='writer-test',session=policy)
        with closing(sqlite3.connect(path)) as db:
            require(db.execute('PRAGMA journal_mode=WAL').fetchone()==('wal',),'WAL')
        with store.connected():
            with store.transaction() as db:
                require(db.execute('PRAGMA synchronous').fetchone()==(2,),'FULL')
                require(db.execute('SELECT COUNT(*) FROM drafts').fetchone()==(N if mode=='repeat' else 0,),'starting state')
            for phase in (('first','repeat') if mode=='both' else (mode,)):
                start=time.perf_counter_ns()
                replies=[store.invoke('writer','draft.create',k,subject=s,body=b) for k,s,b in CASES]
                elapsed=time.perf_counter_ns()-start
                require(all(r['outcome'] in ('created','reused') for r in replies),'unexpected verdict')
                print(json.dumps(dict(phase=phase,ns=elapsed,ids=[r['target'] for r in replies])))


def trial(engine,scenario,checkout):
    with tempfile.TemporaryDirectory() as tmp:
        root=Path(tmp)
        results=[]
        for phase in (['both'] if scenario=='same' else ['first','repeat']):
            if engine=='latchscribe':
                cmd=[sys.executable,'-IB',str(HERE/'retry.py'),'--worker',tmp,phase]
            elif engine in ('idempotent-tools','dbos'):
                script='dbos_writer.py' if engine=='dbos' else 'idempotent_writer.py'
                cmd=[sys.executable,'-IB',str(HERE/script),tmp,phase]
            else:
                require(engine in ('hcp','hcp-checkpoint'),'unknown runtime')
                cmd=['node','--disable-warning=ExperimentalWarning',str(HERE/'hcp.mjs'),str(checkout),tmp,phase]
                if engine=='hcp-checkpoint':
                    cmd.append('--checkpoint')
            env={'PATH':os.environ['PATH'],'HOME':tmp,'TMPDIR':tmp,'LANG':'en_US.UTF-8'}
            raw=subprocess.check_output(cmd,cwd=tmp,text=True,timeout=90,env=env)
            results.extend(json.loads(line) for line in raw.splitlines())
        require([r['phase'] for r in results]==['first','repeat'],'passes')
        a,b=results
        require(all(len(r['ids'])==N and r['ns']>0 for r in results),'pass size')
        require(a['ids']==[f'd-{i+1:03d}' for i in range(N)],'first pass IDs')
        with closing(sqlite3.connect((root/'drafts.db').as_uri()+'?mode=ro',uri=True)) as db:
            require(db.execute('PRAGMA integrity_check').fetchall()==[('ok',)],'database integrity')
            saved={k:(s,t) for k,s,t in db.execute('SELECT id,subject,body FROM drafts')}
            require(set(saved)==set(a['ids'])|set(b['ids']),'unexplained effects')
            for r in results:
                require([saved[k] for k in r['ids']]==[c[1:] for c in CASES],'wrong draft')
            if engine=='latchscribe':
                require(db.execute('SELECT spent FROM settings').fetchone()==(len(saved),),'debits')
                require(db.execute('SELECT count(*) FROM journal').fetchone()==(2*N,),'journal')
                require(db.execute('SELECT count(*) FROM receipts').fetchone()==(len(saved),),'receipts')
        same=sum(x==y for x,y in zip(a['ids'],b['ids']))
        require(len(saved)==2*N-same,'row count')
        return dict(first_ns=a['ns'],repeat_ns=b['ns'],reused=same,extra=len(saved)-N,rows=len(saved))


if __name__=='__main__':
    os.umask(0o077)
    if sys.argv[1:2]==['--worker']:
        run_latch(Path(sys.argv[2]),sys.argv[3])
    else:
        parser=argparse.ArgumentParser(description=__doc__)
        parser.add_argument('hcp',type=Path)
        parser.add_argument('--small',action='store_true')
        args=parser.parse_args()
        writer=None
        for n in range(1,2 if args.small else len(ARMS)+1):
            for pos,(engine,scenario) in enumerate(order(n),1):
                r=dict(trial=n,position=pos,engine=engine,scenario=scenario,**trial(engine,scenario,args.hcp.resolve()))
                if not writer:
                    writer=csv.DictWriter(sys.stdout,fieldnames=list(r),lineterminator='\n')
                    writer.writeheader()
                writer.writerow(r)
                sys.stdout.flush()
