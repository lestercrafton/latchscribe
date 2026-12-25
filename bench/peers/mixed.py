"""Exercise the actual LatchScribe store and replay with interchangeable policy workers."""
import argparse
import asyncio
import csv
import hashlib
import itertools
import multiprocessing as mp
import shutil
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
from concurrent.futures import ProcessPoolExecutor
from contextlib import closing, ExitStack
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1]))
sys.path.insert(0, str(HERE.parent/'endurance'))
import approvals
import latch
import million

ENGINES = ('blood','casbin','cedar','javascript')
# Four rotations and their reverses, then a mirrored pair. Same mean position per arm.
ORDERS = [ENGINES[i:] + ENGINES[:i] for i in range(4)] + [('cedar','blood','javascript','casbin')]
ORDERS += [tuple(reversed(order)) for order in reversed(ORDERS)]
clock = time.monotonic_ns


class Peer(latch.PolicySession):
    def __init__(self, name):
        super().__init__()
        self.name = name

    def __enter__(self):
        self._check_host()
        with self.lock:
            if self.process is not None:
                raise RuntimeError('Already started')
            self.channel, child = socket.socketpair()
            try:
                self.channel.settimeout(5)
                with child:
                    self.process = subprocess.Popen([shutil.which('node'),str(HERE/'worker.mjs'),self.name],
                                                    env={}, cwd=HERE, stdin=child,stdout=child)
                self.channel.sendall(b'\x1e')
                return self
            except BaseException:
                self._stop()
                raise


def session(engine):
    if engine not in ENGINES:
        raise ValueError(engine)
    return latch.PolicySession() if engine=='blood' else Peer(engine)


def probes():
    actions=['draft.create','draft.read','draft.delete','audit.read','mail.send']
    for agent,action in itertools.product(latch.ROLES,actions):
        args=dict(agent=agent,action=action,scope='audit' if action=='audit.read' else 'drafts',
                  units=int(action=='draft.create'),approved=False,duplicate=False,conflict=False,spent=0,limit=1)
        yield {**args,'scope':'wrong'}
        yield {**args,'units':2}
        for approved,dup,conflict in itertools.product((True,False),repeat=3):
            for spent,limit in [(0,0),(0,1),(1,1),(2,1),(999999,1000000),(1000000,1000000)]:
                req=dict(args,approved=approved,duplicate=dup,conflict=conflict,spent=spent,limit=limit)
                yield req
                if action=='draft.create':
                    for bound,matches in itertools.product((True,False),range(3)):
                        yield dict(request=req,bound=bound,matches=matches)
                elif approved:
                    yield dict(request=req,bound=False,matches=0)


def parity():
    with ExitStack() as stack:
        sessions=[stack.enter_context(session(e)) for e in ENGINES]
        for i,wire in enumerate(probes(),1):
            data=latch.pack(wire).encode()
            replies=[s.evaluate(data) for s in sessions]
            if any(r!=replies[0] for r in replies):
                raise RuntimeError((i,wire,dict(zip(ENGINES,replies))))
    print('Matching policy probes:',i,file=sys.stderr)


def warm(policy):
    for _ in range(8):
        for action in ['draft.create','draft.read','draft.delete','audit.read','mail.send']:
            latch.policy('writer',action,0,1,False,False,False,session=policy)


def shard(args):
    directory,number,engine=args
    path=Path(directory)/f'{number}.db'
    start=clock()
    with session(engine) as active,session(engine) as audit:
        warm(active)
        warm(audit)
        latch.Store(path,limit=900)
        with closing(sqlite3.connect(path)) as keep:
            million.verify(keep.execute('PRAGMA journal_mode=WAL').fetchone()==('wal',),'WAL unavailable')
            stores=[latch.Store(path,task_id=f'task-{i}',session=active) for i in range(million.CLIENTS)]
            with ExitStack() as handles:
                for store in stores:
                    handles.enter_context(store.connected())
                setup=clock()-start
                # The original workload starts the clock only after all clients have queued a call.
                row=asyncio.run(million.exercise(stores))
            writes_done=clock()
            # Wait for every writer before running the read-only audit phase.
            million.BARRIER.wait(timeout=120)
            audit_start=clock()
            replayed=million.verify_store(stores[0],audit)
            million.verify(approvals.verify(path),'Missing or wrong pending approvals')
            finished=clock()
            million.BARRIER.wait(timeout=120)
            digest=hashlib.sha256(latch.pack(stores[0].trace()).encode()).hexdigest()
    return dict(shard=number,**row,setup_ms=round(setup/1e6,3),
                audit_ms=round((finished-audit_start)/1e6,3),
                finish_ms=round((finished-writes_done)/1e6+row['writer_ms'],3),
                replayed=replayed,trace=digest)


def run(small):
    ctx=mp.get_context('spawn')
    size=1 if small else 10
    digest=writer=None
    with ProcessPoolExecutor(size,mp_context=ctx,initializer=million.start,initargs=(ctx.Barrier(size),)) as pool:
        for trial,order in enumerate(ORDERS[:1] if small else ORDERS,1):
            for position,engine in enumerate(order,1):
                with tempfile.TemporaryDirectory() as tmp:
                    begin=clock()
                    data=list(pool.map(shard,[(tmp,i,engine) for i in range(size)]))
                    elapsed=round((clock()-begin)/1e6,3)
                for d in data:
                    if digest is None:
                        digest=d['trace']
                    million.verify(d['trace']==digest,'Trace diverged')
                    out=dict(trial=trial,position=position,engine=engine,**d,wall_ms=elapsed)
                    if not writer:
                        writer=csv.DictWriter(sys.stdout,fieldnames=list(out),lineterminator='\n')
                        writer.writeheader()
                    writer.writerow(out)
                sys.stdout.flush()
                print(trial,engine,'writer',max(d['writer_ms'] for d in data),
                      'incl. verification',max(d['finish_ms'] for d in data),'ms',file=sys.stderr,flush=True)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--mode',choices=['check','small','full'],default='check')
    args=parser.parse_args()
    parity()
    if args.mode!='check':
        run(args.mode=='small')
