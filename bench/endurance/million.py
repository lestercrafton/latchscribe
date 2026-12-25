"""Bounded local benchmark. One million durable, separately authorized calls at full size."""
import argparse
import asyncio
import csv
import json
import math
import multiprocessing as mp
from pathlib import Path
import resource
import sqlite3
import subprocess
import sys
import tempfile
import time
from collections import Counter
from contextlib import ExitStack, closing, nullcontext
from concurrent.futures import ProcessPoolExecutor

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
import latch

CLIENTS = 100
BARRIER = None
clock = time.monotonic_ns


def verify(ok, detail):
    if not ok:
        raise RuntimeError(str(detail))


def start(barrier):
    global BARRIER
    BARRIER = barrier


def percentile(xs,p):
    return sorted(xs)[math.ceil(len(xs)*p/100)-1]


async def exercise(stores):
    # Closed workload. Each coroutine has its own task ID, and one call
    # outstanding at a time. A FIFO writer serializes access to each DB.
    queue = asyncio.Queue()
    totals = Counter()
    delays = []
    loop = asyncio.get_running_loop()

    async def client(client_id):
        store = stores[client_id]

        async def call(outcome, actor, op, key, target='', subject='', body='', reason=None):
            future = loop.create_future()
            t = clock()
            queue.put_nowait((future, store, (actor, op, key, target, subject, body)))
            result = await future
            delays.append((clock()-t)//1000)
            verify(result['outcome'] == outcome, (op,key,outcome,result))
            if reason:
                verify(result['reason'] == reason, (reason,result))
            totals[outcome] += 1
            return result

        for cycle in range(10):
            op = f'c{client_id}-{cycle}'
            text = 'Draft ' + op
            key = 'k-' + op
            if cycle < 9:
                first = await call('created','writer','draft.create',key,'','Message',text)
                target = first['target']
                for retry in ('fresh-'+op, key):
                    copy = await call('reused','writer','draft.create',retry,'','Message',text)
                    verify(copy['target'] == target, 'Wrong receipt')
                await call('blocked','writer','draft.create',key,'','Message',text+' changed','idempotency_conflict')
            else:
                for attempt in range(4):
                    await call('blocked','writer','draft.create',key+'-'+str(attempt),'','Message',
                               text,'budget_exceeded')
                target = 'd-001'
                text = 'Draft c0-0'
            await call('blocked','researcher','draft.create','deny-'+op,'','Message',text,'agent_forbidden')
            await call('blocked','writer','mail.send','send-'+op,target,reason='unknown_action')
            read = await call('read','reviewer','draft.read','read-'+op,target)
            verify((read['subject'],read['body']) == ('Message',text), 'Wrong read')
            await call('awaiting_approval','writer','draft.delete','delete-'+op,target)
            await call('blocked','reviewer','draft.delete','bad-'+op,target,reason='agent_forbidden')
            read = await call('read','writer','draft.read','again-'+op,target)
            verify(read['body'] == text, 'Draft changed without approval')

    clients = [asyncio.create_task(client(i)) for i in range(CLIENTS)]
    try:
        await asyncio.sleep(0)
        verify(queue.qsize()==CLIENTS, 'Missing client')
        # All processes have 100 outstanding client calls before anyone can drain.
        BARRIER.wait(timeout=120)
        begin = clock()
        for turn in range(100):
            for _ in clients:
                future,store,args = queue.get_nowait()
                future.set_result(store.invoke(*args))
            await asyncio.sleep(0)
            for c in clients:
                if c.done():
                    c.result()
        await asyncio.gather(*clients)
    finally:
        for c in clients:
            c.cancel()
    verify(totals == dict(created=900,reused=1800,blocked=4300,read=2000,awaiting_approval=1000), totals)
    return dict(totals, writer_ms=round((clock()-begin)/1e6,3),
                queue_p50_us=percentile(delays,50),queue_p99_us=percentile(delays,99))


def verify_store(store, session):
    with store.transaction() as db:
        verify(db.execute('PRAGMA integrity_check').fetchall()==[('ok',)], 'DB integrity')
        verify(db.execute('SELECT cap,spent FROM settings').fetchall()==[(900,900)], 'Quota')
        drafts = db.execute('SELECT id,subject,body FROM drafts ORDER BY rowid').fetchall()
        expected = [(f'd-{i+1:03d}', 'Message', f'Draft c{i%100}-{i//100}') for i in range(900)]
        verify(drafts == expected, 'Draft mismatch')
        verify(db.execute('SELECT state,count(*),count(distinct target) FROM receipts GROUP BY state').fetchall()
               == [('applied',900,900),('pending',1000,900)], 'Receipt mismatch')
        links = db.execute("""SELECT task,attempt,target FROM task_attempts JOIN receipts USING(actor,op,digest)
            WHERE state='applied' AND actor='writer'""").fetchall()
        want = {(f'task-{i%100}', f'{k}-c{i%100}-{i//100}', f'd-{i+1:03d}')
                for i in range(900) for k in ('k','fresh')}
        verify(set(links)==want and len(links)==1800 and
               db.execute('SELECT count(*) FROM task_attempts').fetchone()==(1800,), 'Bad retry mapping')
    replay = latch.replay(store.trace(), session=session)
    verify(replay == dict(matched=10000,drafts=900,spent=900,live_writes=0), replay)
    return replay['matched']


def run(shard):
    directory, number, batches, cold, reuse = shard
    reports = []
    with (nullcontext() if cold else latch.PolicySession()) as session:
        for batch in range(batches):
            path = Path(directory) / f'{number}-{batch}.db'
            latch.Store(path,limit=900)
            with closing(sqlite3.connect(path)) as keep:
                verify(keep.execute('PRAGMA journal_mode=WAL').fetchone()==('wal',), 'WAL unavailable')
                stores = [latch.Store(path, task_id=f'task-{i}', session=session) for i in range(CLIENTS)]
                with ExitStack() as handles:
                    if reuse:
                        for store in stores:
                            handles.enter_context(store.connected())
                    row = asyncio.run(exercise(stores))
                # Replay is an independent, side-effect-free second pass.
                with latch.PolicySession() as audit:
                    row['replayed'] = verify_store(stores[0],audit)
                row['rss_worker'] = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss
                reports.append(dict(batch=batch,shard=number,**row))
                if number == 0:
                    print(f'Batch {batch+1}/{batches} verified',file=sys.stderr,flush=True)
    return reports


def meter_read(p):
    if p is None:
        return {}
    p.stdin.write('sample\n')
    p.stdin.flush()
    values = {}
    for line in p.stdout:
        if line.strip() == 'end':
            break
        key,unit,value=line.strip().split('\t')
        verify(unit in ('nJ','mJ') and int(value)>=0, 'Invalid energy counter')
        values[key] = [int(value),unit]
    verify(set(values)=={'CPU Energy','GPU Energy','DRAM0','ANE0'}, 'Missing counters')
    return values


def main():
    cli = argparse.ArgumentParser()
    cli.add_argument('--workers', type=int, default=10)
    cli.add_argument('--batches', type=int, default=10)
    cli.add_argument('--meter',type=Path)
    cli.add_argument('--cold',action='store_true')
    cli.add_argument('--reuse-db',action='store_true',help='One SQLite connection per task for the batch')
    cli.add_argument('--approvals',type=Path,help='Export separate pending-target checks after timing')
    args = cli.parse_args()
    if not (1<=args.workers<=16 and 1<=args.batches<=10):
        cli.error('Use 1–16 workers and 1–10 batches')
    ctx = mp.get_context("spawn")
    barrier = ctx.Barrier(args.workers)
    meter = None
    if args.meter:
        meter = subprocess.Popen([args.meter.resolve()],text=True,stdin=subprocess.PIPE,stdout=subprocess.PIPE)
        verify(meter.stdout.readline().strip()=='ready','No energy sampler')
    try:
        with tempfile.TemporaryDirectory() as tmp:
            meter_read(meter)
            begin = clock()
            with ProcessPoolExecutor(args.workers,mp_context=ctx,initializer=start,initargs=(barrier,)) as pool:
                jobs = [(tmp, i, args.batches,args.cold,args.reuse_db) for i in range(args.workers)]
                rows = [row for group in pool.map(run,jobs) for row in group]
            seconds = (clock()-begin)/1e9
            energy = meter_read(meter)
            if args.approvals:
                sys.path.insert(0, str(Path(__file__).resolve().parent))
                from approvals import verify as pending
                with args.approvals.open('x') as output:
                    w=csv.writer(output,lineterminator='\n')
                    w.writerow(('batch','shard','verified_pending'))
                    for row in rows:
                        path=Path(tmp)/f"{row['shard']}-{row['batch']}.db"
                        verify(pending(path), 'Incomplete approval check')
                        w.writerow((row['batch'],row['shard'],1000))
    finally:
        if meter:
            meter.stdin.close()
            meter.wait(timeout=5)
    print(json.dumps(dict(seconds=seconds, workers=args.workers,batches=args.batches,clients_per_worker=CLIENTS,
                          mode='one-shot' if args.cold else 'session',reuse_db=args.reuse_db,energy=energy,os=sys.platform,
                          python=sys.version.split()[0],sqlite=sqlite3.sqlite_version)),file=sys.stderr)
    w=csv.DictWriter(sys.stdout,fieldnames=list(rows[0]),lineterminator='\n')
    w.writeheader()
    w.writerows(rows)


if __name__ == '__main__':
    main()
