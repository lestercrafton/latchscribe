"""Offline smoke checks. Run after blood build."""
import json
from pathlib import Path
import subprocess
import unittest

HERE = Path(__file__).resolve().parent


def fixture(case):
    return json.loads((HERE / 'fixtures' / f'{case}.json').read_text())


def run(raw):
    out = subprocess.check_output([HERE / 'review'], input=raw, timeout=5)
    return json.loads(out)


def verify(record):
    return run(json.dumps(record).encode())


class Review(unittest.TestCase):
    def test_offline_snapshots(self):
        for case, result in [(2, 'partial'), (6, 'met'), (5, None)]:
            with self.subTest(case=case):
                record = fixture(case)
                report = verify(record)
                self.assertEqual(report['signatures'], 'unverified')
                self.assertEqual(report['verdict'], 'consistent')
                if result:
                    self.assertEqual(report['replay']['status'], result)
                    self.assertEqual(report['replay'],
                                     {k: record[k] for k in report['replay']})
                else:
                    self.assertIsNone(report['replay'])
                    self.assertEqual(report['reason'], 'below_start_soc')

    def test_restore_boundary(self):
        record = fixture(6)
        # Hypothesis only. Restore begins exactly at the late reading.
        record['restore_ms'] = record['duration_ms'] + 44325
        report = verify(record)
        self.assertEqual(report['verdict'], 'inconsistent')
        self.assertEqual(report['replay']['delivered_ukwh'], 319033)
        self.assertEqual(report['replay']['status'], 'met')
        self.assertEqual(report['replay']['used'], 20)

    def test_missing_context(self):
        record = fixture(6)
        record['restore_ms'] = None
        self.assertEqual(verify(record)['verdict'], 'indeterminate')
        record = fixture(2)
        record['samples'].pop()
        self.assertEqual(verify(record)['verdict'], 'indeterminate')
        record = fixture(5)
        record['soc_pct'] = record['min_soc_pct']
        self.assertEqual(verify(record)['verdict'], 'indeterminate')

    def test_reject_ambiguous_or_invalid_input(self):
        duplicate = json.dumps(fixture(2)).replace('"battery_w":', '"battery_w":0,"battery_w":', 1)
        for raw in [duplicate.encode(), b'{', b'{}', b' ' * 32769, b'[]', b'null']:
            self.assertEqual(run(raw)['verdict'], 'indeterminate')


if __name__ == '__main__':
    unittest.main(verbosity=2)
