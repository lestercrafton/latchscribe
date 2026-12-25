"""One unit left. Submit 1,000 distinct tasks before allowing any of them to write."""
import csv
import sqlite3
import sys
import tempfile
import threading
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from contextlib import closing
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2]))
from latch import Store, PolicySession, replay


def require(value):
    if not value:
        raise RuntimeError('Quota race diverged from its one-winner contract')


def main():
    with tempfile.TemporaryDirectory() as tmp, PolicySession() as policy:
        path = Path(tmp)/'race.db'
        stores = [Store(path,limit=1,task_id=f'client-{i}',session=policy) for i in range(1000)]
        release = threading.Event()
        start = time.monotonic_ns()

        def now():
            return (time.monotonic_ns()-start)//1000

        def work(i,queued):
            require(release.wait(timeout=30))
            begin = now()
            reply = stores[i].invoke('writer','draft.create','first',subject='Test',body=str(i))
            return i, queued, begin, now(), reply['outcome'], reply['reason']

        with ThreadPoolExecutor(max_workers=16) as pool:
            futures = [pool.submit(work,i,now()) for i in range(len(stores))]
            release.set()
            rows = [f.result() for f in futures]
        require(max(row[1] for row in rows) <= min(row[2] for row in rows))
        require(Counter(row[-2:] for row in rows)=={('created','permitted'):1,('blocked','budget_exceeded'):999})
        winner = next(row[0] for row in rows if row[4]=='created')
        again = Store(path,task_id=f'client-{winner}',session=policy)
        copy = again.invoke('writer','draft.create','new',subject='Test',body=str(winner))
        require((copy['target'],copy['outcome']) == ('d-001','reused'))
        with closing(sqlite3.connect(path)) as db:
            require(db.execute('SELECT id,body FROM drafts').fetchall()==[('d-001',str(winner))])
            require(db.execute('SELECT target,state FROM receipts').fetchall()==[('d-001','applied')])
            require(db.execute('SELECT spent,cap FROM settings').fetchall()==[(1,1)])
            require(db.execute('SELECT count(*) FROM task_attempts').fetchone()==(2,))
        require(replay(again.trace(),session=policy)==dict(matched=1001,drafts=1,spent=1,live_writes=0))
        out=csv.writer(sys.stdout,lineterminator='\n')
        out.writerow(('client','submit_us','begin_us','end_us','outcome','reason'))
        out.writerows(rows)


if __name__=='__main__':
    main()
