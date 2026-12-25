"""An uncached save always commits a new draft. Only the official decorator can prevent another."""
import json
import sqlite3
import sys
import time
from contextlib import closing
from importlib.metadata import version
from pathlib import Path

from idempotent_tools import idempotent, SQLiteBackend

if version('idempotent-tools')!='0.1.1':
    raise RuntimeError('Expected idempotent-tools 0.1.1')
root=Path(sys.argv[1])
mode=sys.argv[2]
cases=[('op-'+str(i),'Message','Draft '+str(i)) for i in range(500)]
ledger=root/'records.db'
with closing(sqlite3.connect(ledger)) as records:
    if records.execute('PRAGMA journal_mode=WAL').fetchone()!=('wal',):
        raise RuntimeError('WAL unavailable')
with closing(SQLiteBackend(db_path=str(ledger))) as backend, closing(sqlite3.connect(root/'drafts.db')) as db:
    if db.execute('PRAGMA journal_mode=WAL').fetchone()!=('wal',):
        raise RuntimeError('WAL unavailable')
    db.execute('PRAGMA synchronous=FULL')
    db.execute('CREATE TABLE IF NOT EXISTS drafts(id TEXT PRIMARY KEY, subject TEXT NOT NULL, body TEXT NOT NULL)')
    if db.execute('SELECT count(*) FROM drafts').fetchone()!=(500 if mode=='repeat' else 0,):
        raise RuntimeError('Unexpected starting state')

    @idempotent(backend=backend)
    def save(subject,body):
        with db:
            db.execute('BEGIN IMMEDIATE')
            n=db.execute('SELECT count(*) FROM drafts').fetchone()[0]+1
            target=f'd-{n:03d}'
            db.execute('INSERT INTO drafts VALUES(?,?,?)',(target,subject,body))
        return target

    for phase in (('first','repeat') if mode=='both' else (mode,)):
        start=time.perf_counter_ns()
        ids=[save(subject,body,idempotency_key=k) for k,subject,body in cases]
        ns=time.perf_counter_ns()-start
        print(json.dumps(dict(phase=phase,ns=ns,ids=ids)))
