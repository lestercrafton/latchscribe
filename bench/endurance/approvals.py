"""Check all pending requests independently against the million-call schedule."""
import csv
import sqlite3
import sys
import time
from contextlib import closing
from pathlib import Path


def verify(path):
    with closing(sqlite3.connect(path.resolve().as_uri()+'?mode=ro',uri=True)) as db:
        db.execute('BEGIN')
        if db.execute("SELECT count(*) FROM journal").fetchone() != (10000,):
            return False
        expected = [('writer', f'delete-c{i}-{cycle}', f'd-{100*cycle+i+1:03d}' if cycle<9 else 'd-001')
                    for cycle in range(10) for i in range(100)]
        actual = db.execute("SELECT actor,op,target FROM receipts WHERE state='pending'").fetchall()
        if sorted(expected) != sorted(actual):
            raise RuntimeError('Pending approval mismatch')
    return True


if __name__=='__main__':
    root=Path(sys.argv[1])
    outstanding={(i,j) for i in range(10) for j in range(10)}
    w=csv.writer(sys.stdout,lineterminator='\n')
    w.writerow(('batch','shard','verified_pending'))
    while outstanding:
        if not root.is_dir():
            raise RuntimeError('Database directory no longer available')
        for i,j in sorted(outstanding):
            path=root/f'{i}-{j}.db'
            if path.is_file() and path.stat().st_size>0 and verify(path):
                w.writerow((j,i,1000))
                sys.stdout.flush()
                outstanding.remove((i,j))
        time.sleep(.25)
