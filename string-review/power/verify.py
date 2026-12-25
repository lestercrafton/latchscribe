"""Check the public aggregate counters without a model, site records or network."""
from collections import Counter
from pathlib import Path
import json
import sys
source = sys.argv[1] if len(sys.argv) == 2 else 'results.json'
if source not in ('results.json', 'repeat.json') or len(sys.argv)>2:
    raise SystemExit('Usage: verify.py [results.json | repeat.json]')
data = json.loads(Path(__file__).with_name(source).read_text())

def totals(blocks):
    watts = {}
    for method in ('model', 'rule', 'idle'):
        parts = [r for r in blocks if r['path'] == method]
        seconds = sum(b['seconds'] for b in parts)
        joules = sum(sum(b['energy_J'].values()) for b in parts)
        slots = sum(b['slots'] for b in parts)
        scores = sum((Counter(b['scores']) for b in parts), Counter())
        assert sum(scores.values()) == (0 if method == 'idle' else slots)
        watts[method] = joules / seconds
        print(f'{method:6} {slots} slots, {watts[method]:.2f} W, {joules / slots:.2f} J/slot, {dict(scores)}')
    reduction = 100 * (1 - watts['rule'] / watts['model'])
    print(f'Difference in average power {reduction:.2f}%')
    return round(reduction, 2)

assert data['inputs'] == 17 and data['passes'] == 2 and len(data['blocks']) == 12
for number, methods in enumerate([('model', 'rule'), ('rule', 'model')], 1):
    batch = [x for x in data['blocks'] if x['pass'] == number]
    a, b = methods
    assert [x['path'] for x in batch] == ['idle', a, b, b, a, 'idle']
    assert [x['slots'] for x in batch] == [2, 9, 9, 8, 8, 2]
    for row in batch:
        assert row['seconds'] >= row['slots'] * data['slot_s']
        assert row['overruns'] == 0 and row['max_service_s'] < data['slot_s']
        assert set(row['energy_J']) == {'CPU Energy', 'GPU Energy', 'DRAM0', 'ANE0'}
        assert all(e >= 0 for e in row['energy_J'].values())
    assert abs(totals(batch) - data['by_pass'][number-1]['W_reduction_percent']) < 0.02
print('Both passes')
assert abs(totals(data['blocks']) - data['summary']['W_reduction_percent']) < 0.02
