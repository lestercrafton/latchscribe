"""Offline cross-check of the eight frozen public samples and boundary cases."""
import json
import math
from pathlib import Path
import subprocess
import sys

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from compare import CASES, fixture_path, require


def r6(n):
    # APFA recipe version 1 uses binary64, including the division in ratio.
    return math.floor(n * 1e6 + .5) / 1e6


def replay(d):
    version, end = d['version'], d['duration_ms']
    require((version, d['mode']) in ((1, 'ac_charge'), (2, 'ac_charge'), (3, 'discharge')))
    require(end > 0 and len(d['samples']) == d['candidate_count'])
    reserved = r6((d['reserved_w'] / 1000) * (end / 3600000))
    used = ptr = 0
    delivered = 0.0
    seen = set()
    for row in d['samples']:
        t = row['to_ms']
        key = row['from_ms'] if version == 1 else t
        if key in seen:
            continue
        seen.add(key)
        if version != 1 and t > end + 15000:
            if version != 3 or t > end + 70000 or t >= d['restore_ms']:
                continue
        a, z = max(ptr, row['from_ms']), min(t, end)
        if z <= a:
            continue
        if version != 1:
            ptr = z
        watts = (-1 if version == 3 else 1) * row['battery_w']
        delivered = r6(delivered + r6((max(0, watts) / 1000) * ((z - a) / 3600000)))
        used += 1
    require(used > 0 and reserved > 0)
    ratio = r6(delivered / reserved)
    status = 'met' if ratio >= .7 else 'partial' if ratio >= .2 else 'not_delivered'
    return dict(reserved_ukwh=round(reserved * 1e6), delivered_ukwh=round(delivered * 1e6),
                ratio_ppm=round(ratio * 1e6), used=used, status=status)


def blood(d):
    return json.loads(subprocess.check_output([HERE / 'review'], input=json.dumps(d).encode(), timeout=5))


def check(case):
    d = json.loads(fixture_path(case).read_text())
    report = blood(d)
    require(report['signatures'] == 'unverified' and report['verdict'] == 'consistent')
    if case == '1':
        require(not d['event_above_pct'] < d['soc_pct'] < d['event_below_pct'])
        require(d['current_above_pct'] < d['soc_pct'] < d['current_below_pct'])
        require(report['reason'] == 'below_historical_start_soc' and report['replay'] is None)
        print(case, 'historical SOC gate explains refusal, current gate differs', 'Blood', report['verdict'])
    elif case == '5':
        require(report['verdict'] == 'consistent' and report['reason'] == 'below_start_soc')
        print(case, 'Blood consistent with low SOC refusal')
    else:
        result = replay(d)
        print(case, result, 'Blood', report['verdict'])
        require(all(d[k] == value for k, value in result.items()))
        require(report['replay'] == result)
        if case == '4':
            # Explicitly exercise the half-unit divergence in integer arithmetic.
            n, den = d['delivered_ukwh'] * 1000000, d['reserved_ukwh']
            require((n + den // 2) // den == 751853 and result['ratio_ppm'] == 751852)


def boundary_checks():
    # Change only the in-memory copies. The original published results stand.
    old = json.loads(fixture_path('1').read_text())
    old['event_above_pct'] = old['current_above_pct']
    require(blood(old)['verdict'] == 'indeterminate')
    v2 = json.loads(fixture_path('4').read_text())
    late = next(r for r in v2['samples'] if r['to_ms'] > v2['duration_ms'])
    late['to_ms'] = v2['duration_ms'] + 15001
    require(blood(v2)['verdict'] == 'consistent')
    late['to_ms'] -= 1
    changed = blood(v2)
    require(changed['verdict'] == 'inconsistent' and changed['replay'] == replay(v2))
    require(changed['replay']['delivered_ukwh'] == 309332)
    for case, expected in [('7', 318568), ('8', 1965484)]:
        v3 = json.loads(fixture_path(case).read_text())
        v3['restore_ms'] = v3['duration_ms'] + 40000
        changed = blood(v3)
        require(changed['verdict'] == 'inconsistent' and changed['replay'] == replay(v3))
        require(changed['replay']['delivered_ukwh'] == expected)
    print('Historical gate, v2 cutoff and two v3 restoration controls passed')


if __name__ == '__main__':
    for case in CASES:
        check(case)
    boundary_checks()
