"""The optional hot worker must enforce exactly the same local policy."""
import json
import subprocess
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import patch

import latch


@unittest.skipUnless(latch.BINARY.is_file(), 'Build the local policy first')
class SessionTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.db = Path(tmp.name)/"drafts.db"

    def test_framing_and_limits(self):
        req = dict(agent='writer',action='draft.create',scope='drafts',spent=0,limit=1,
                   units=1,approved=False,duplicate=False,conflict=False)
        raw = latch.pack(req).encode()

        def send(data):
            lines = subprocess.check_output([latch.BINARY], input=data, timeout=5).splitlines()
            return [json.loads(line)['decision'] for line in lines]

        self.assertEqual(send(json.dumps(req,indent=2).encode()), ['allow'])
        self.assertEqual(send(raw+b'\n'+raw), ['deny'])
        self.assertEqual(send(b'\x1e{}\n'+raw+b'\n\n'+raw+b'\n'), ['deny','allow','deny','allow'])
        self.assertEqual(send(b'\x1e'+raw.ljust(4096)+b'\n'), ['allow'])
        self.assertEqual(send(b'\x1e'+raw.ljust(4097)+b'\n'+raw+b'\n'), ['deny'])
        self.assertEqual(send(b'\x1e'+raw), [])

    def test_same_decisions_through_both_paths(self):
        def exercise(name, session):
            s = latch.Store(self.db.with_name(name), task_id='task',limit=1,session=session)
            def create(key, body):
                return s.invoke('writer','draft.create',key,subject='Test',body=body)
            first = create('a','one')
            self.assertEqual(first['target'], create('retry','one')['target'])
            self.assertEqual(create('retry','two')['reason'], 'idempotency_conflict')
            self.assertEqual(create('another','two')['reason'], 'budget_exceeded')
            s.invoke('writer','mail.send','send','d-001')
            s.invoke('writer','draft.delete','delete','d-001')
            s.approve('delete','d-001')
            s.invoke('researcher','draft.read','r','d-001')
            self.assertEqual(latch.replay(s.trace(),session=session)['drafts'], 0)
            return s.trace()
        with latch.PolicySession() as session:
            self.assertEqual(exercise('a.db',None),exercise('b.db',session))

    def test_no_cross_talk(self):
        with latch.PolicySession() as session:
            def check(i):
                actor = 'writer' if i % 3 == 0 else 'researcher'
                return latch.policy(actor,'draft.create',0,1,False,False,False,session=session)['decision']
            with ThreadPoolExecutor(8) as pool:
                self.assertEqual(list(pool.map(check,range(300))), ['allow','deny','deny']*100)

    def test_dead_child_aborts_and_reopen_recovers(self):
        with latch.PolicySession() as session:
            store = latch.Store(self.db,session=session)
            session.process.kill()
            session.process.wait(timeout=2)
            for _ in range(2):
                with self.assertRaises(RuntimeError):
                    store.invoke('writer','draft.create','k',subject='A',body='B')
            self.assertEqual(store.status(),dict(limit=3,spent=0,drafts=[],events=[],pending=[]))
        with latch.PolicySession() as session:
            result = latch.Store(self.db,session=session).invoke('writer','draft.create','k',subject='A',body='B')
            self.assertEqual(result['target'],'d-001')

    def test_timeout_drops_the_worker_and_unread_verdict(self):
        with latch.PolicySession() as session:
            child = session.process
            store = latch.Store(self.db,session=session)
            with patch.object(latch.socket.socket, 'recv', side_effect=TimeoutError):
                with self.assertRaises(RuntimeError):
                    store.invoke('writer','draft.create','k',subject='A',body='B')
            self.assertIsNotNone(child.poll())
            with self.assertRaises(RuntimeError):
                store.invoke('researcher','draft.create','k',subject='A',body='B')
            self.assertEqual(store.status()['spent'],0)

    def test_no_fork_inheritance(self):
        with latch.PolicySession() as session:
            with patch('latch.os.getpid',return_value=-1):
                with self.assertRaises(RuntimeError):
                    session.evaluate(b'{}')

    def test_reject_multiline_and_unusable_session(self):
        with latch.PolicySession() as session:
            with self.assertRaises(ValueError):
                session.evaluate(b'{}\n{}')
            with self.assertRaises(RuntimeError):
                session.evaluate(b'{}')
        with self.assertRaises(RuntimeError):
            session.evaluate(b'{}')
