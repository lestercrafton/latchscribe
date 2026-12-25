"""Supervise disposable LatchScribe processes. Kill ONLY this script's worker itself."""
import csv
import json
import os
import signal
import select
import subprocess
import sys
import tempfile
import time
from contextlib import contextmanager, nullcontext, ExitStack
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from latch import Store, PolicySession


def check(ok):
    if not ok:
        raise RuntimeError("Persistent state diverged from the expected history")


def worker(path, index, trials, session, connections):
    def open_store(**kwargs):
        s = Store(path, session=session, **kwargs)
        return connections.enter_context(s.connected()) if connections is not None else s

    # Each fresh interpreter recovers the previous operation before starting another.
    def write(s, i, key):
        return s.invoke('writer', 'draft.create', key, subject='Message', body=str(i))

    if index:
        i = index - 1
        store = open_store(task_id='task-' + str(i))
        committed = bool(i % 2)
        target = f'd-{index:03d}'
        with store.transaction() as db:
            saved = db.execute('SELECT subject,body FROM drafts WHERE id=?', (target,)).fetchone()
            check(saved == (('Message',str(i)) if committed else None))
            check(db.execute('SELECT spent FROM settings').fetchone()[0] == i + committed)
            prior = db.execute('SELECT state FROM receipts WHERE target=?', (target,)).fetchall()
            check(prior == ([('applied',)] if committed else []))
        result = write(store, i, 'recovery')
        check(result['target'] == target and result['outcome'] == ('reused' if committed else 'created'))
        print(result['outcome'], flush=True)

    if index == trials:
        with store.transaction() as db:
            check(db.execute('PRAGMA integrity_check').fetchall() == [('ok',)])
            check(db.execute('SELECT cap,spent FROM settings').fetchone() == (trials, trials))
            check(db.execute('SELECT count(*) FROM receipts').fetchone() == (trials,))
            check(db.execute('SELECT count(*) FROM journal').fetchone() == (trials + trials//2,))
            check(db.execute('SELECT count(*) FROM task_attempts').fetchone() == (trials + trials//2,))
            check(db.execute('SELECT id,subject,body FROM drafts ORDER BY rowid').fetchall() ==
                  [(f'd-{k+1:03d}', 'Message', str(k)) for k in range(trials)])
            for k, (seq, raw) in enumerate(db.execute('SELECT seq,event FROM journal ORDER BY seq'),1):
                event = json.loads(raw)
                spent = k - k // 3
                check(seq == event['seq'] == k and event['target'] == f'd-{spent:03d}')
                check(event['outcome'] == ('reused' if k % 3 == 0 else 'created'))
        return

    store = open_store(limit=trials, task_id='task-' + str(index))

    def interrupt():
        print('interrupt', flush=True)
        os.kill(os.getpid(), signal.SIGKILL)
        raise RuntimeError('Expected a forced exit')

    if index % 2 == 0:
        original = store.transaction

        @contextmanager
        def before_commit():
            with original() as db:
                yield db
                check(db.execute('SELECT spent FROM settings').fetchone()[0] == index + 1)
                interrupt()

        store.transaction = before_commit
    check(write(store, index, 'first')['outcome'] == 'created')
    interrupt()


@contextmanager
def child_worker(command):
    with subprocess.Popen(command, stdout=subprocess.PIPE, bufsize=0) as p:
        try:
            yield p
        finally:
            if p.poll() is None:
                p.kill()
                p.wait()


def supervise(job):
    directory, shard, n, mode = job
    db = Path(directory)/f'{shard}.db'
    rows = []
    for step in range(n + 1):
        start = time.perf_counter_ns()
        command = [sys.executable, '-ISB', __file__, 'worker', str(db), str(step), str(n), mode]
        with child_worker(command) as p:
            if step:
                # The child flushes a single short line as soon as recovery completes.
                if not select.select([p.stdout], [], [], 30)[0]:
                    raise TimeoutError("No recovery report")
                event = p.stdout.readline(32).decode('ascii').strip()
                elapsed = (time.perf_counter_ns()-start)//1000
                check(event == ('reused' if step % 2 == 0 else 'created'))
                rows.append((shard, step, 'after' if step % 2 == 0 else 'before', event, elapsed))
            out = p.communicate(timeout=30)[0]
            if step < n:
                check(out.strip() == b'interrupt' and p.returncode == -signal.SIGKILL)
            else:
                check(not out and p.returncode == 0)
    return rows


if __name__ == '__main__' and sys.argv[1:2] == ['worker']:
    with (PolicySession() if sys.argv[5]!='process' else nullcontext()) as session, ExitStack() as pool:
        worker(sys.argv[2],int(sys.argv[3]),int(sys.argv[4]),session,
               pool if sys.argv[5]=='connected' else None)
elif __name__ == '__main__':
    from concurrent.futures import ThreadPoolExecutor
    import argparse
    cli = argparse.ArgumentParser()
    cli.add_argument('--shards', type=int, default=8)
    cli.add_argument('--each', type=int, default=1250)
    cli.add_argument('--policy-session', action='store_true')
    cli.add_argument('--reuse-db', action='store_true', help='Reuse each task connection with a Blood session')
    args = cli.parse_args()
    mode = 'connected' if args.reuse_db else ('session' if args.policy_session else 'process')
    if not (1 <= args.shards <= 16 and 2 <= args.each <= 5000 and args.each%2 == 0):
        cli.error('Use 1–16 shards, 2–5000 trials per shard, even counts only')
    with tempfile.TemporaryDirectory() as tmp, ThreadPoolExecutor(args.shards) as pool:
        w = csv.writer(sys.stdout, lineterminator='\n')
        w.writerow(('shard','trial','kill_relative_to_commit','recovery','restart_us'))
        for group in pool.map(supervise, [(tmp,s,args.each,mode) for s in range(args.shards)]):
            w.writerows(group)
            sys.stdout.flush()
            print('Verified',group[0][0],file=sys.stderr,flush=True)
