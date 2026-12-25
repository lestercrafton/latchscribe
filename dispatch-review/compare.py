"""Optional GET-only comparison with APFA. Never persist unredacted responses."""
import argparse
from datetime import datetime, timezone
from decimal import Decimal
import subprocess
import json
from pathlib import Path
import re
import sys

HOST = 'aplaceforagents.com'
BASE = '/v1/hub/dispatch/'
FIXTURES = Path(__file__).resolve().parent / 'fixtures'
CASES = ('2', '5', '6')


def require(ok):
    if not ok:
        raise ValueError('missing or unsupported evidence')


def get(path):
    # Fixed host, no redirects, no tokens, no parameters from the environment.
    data = subprocess.check_output([
        '/usr/bin/curl', '-q', '--proto', '=https', '--fail', '--silent',
        '--max-time', '15', '--max-filesize', '250000', '-H', 'Accept: application/json',
        'https://' + HOST + BASE + path,
    ])
    require(len(data) <= 250000)
    return json.loads(data, parse_float=Decimal)


def instant(s):
    require(re.fullmatch(r'\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z', s))
    return datetime.strptime(s, '%Y-%m-%dT%H:%M:%S.%fZ').replace(tzinfo=timezone.utc)


def scale(x, factor):
    require(type(x) in (int, Decimal))
    n = x * factor
    require(n == int(n))
    return int(n)


def normalize(case):
    if case == '5':
        d = get(case)
        gate = get('rule')['gate']['discharge']
        refusals = [e['detail'] for e in d['events'] if e['kind'] == 'refused']
        require(d['id'] == 5 and len(refusals) == 1 and d['settlement'] is None)
        require(d['mode'] == refusals[0]['mode'] == 'discharge' and d['status'] == 'refused')
        return dict(kind='refusal', mode=d['mode'], status=d['status'],
                    soc_pct=scale(refusals[0]['soc'], 1),
                    min_soc_pct=scale(gate['soc_min_start'], 1))

    d = get(case + '/statement/readings')
    require(d['reservation_id'] == int(case) and d['recipe_version'] == 1)
    version = d['rule_version']
    require((case, version, d['mode']) in
            [('2', 1, 'ac_charge'), ('6', 3, 'discharge')])
    base = instant(d['window_start'])

    def ms(value):
        return (instant(value) - base) // datetime.resolution // 1000

    duration = ms(d['window_end'])
    restore = ms(d['events']['restored']['detail']['restore_started_at']) if version == 3 else None
    samples = []
    # Use only eligible power candidates. Never accept the server's 'role',
    # covered intervals, rounded hours or rerun as inputs to the calculation.
    rows = [r for r in d['candidates'] if r['metric'] == 'power_kw']
    rows.sort(key=lambda r: (r['measured_at'] if version == 3 else '', r['reading_id']))
    for r in rows:
        require(type(r['sig_ok']) is bool and type(r['is_test']) is bool)
        if not r['sig_ok'] or r['is_test']:
            continue
        if not -600000 <= ms(r['measured_at']) <= duration + 600000:
            continue
        p = json.loads(r['payload'], parse_float=Decimal)
        require(type(p['grid_kw']) in (int, Decimal))
        require(p['measured_at'] == r['measured_at'])
        end = p['window_end'] if version == 1 else p['measured_at']
        samples.append(dict(from_ms=ms(p['window_start']), to_ms=ms(end),
                            battery_w=scale(p['battery_kw'], 1000)))
    claim = d['settlement']
    require(claim['status'] in ('met', 'partial', 'not_delivered', 'no_readings'))
    return dict(kind='settlement', version=version, mode=d['mode'],
                duration_ms=duration, reserved_w=scale(d['kw'], 1000),
                restore_ms=restore, candidate_count=len(samples), samples=samples,
                reserved_ukwh=scale(claim['reserved_kwh'], 1000000),
                delivered_ukwh=scale(claim['delivered_kwh'], 1000000),
                ratio_ppm=scale(claim['ratio'], 1000000),
                used=scale(claim['readings_used'], 1), status=claim['status'])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--print', choices=CASES, dest='case',
                        help='emit a single redacted fixture instead of comparing')
    args = parser.parse_args()
    ok = True
    for case in [args.case] if args.case else CASES:
        try:
            normalized = normalize(case)
            if args.case:
                print(json.dumps(normalized, indent=2))
            else:
                expected = json.loads((FIXTURES / (case + '.json')).read_text())
                same = normalized == expected
                print(case, 'unchanged' if same else 'changed, review manually')
                ok = ok and same
        except Exception as exc:
            print(case, 'indeterminate', type(exc).__name__, file=sys.stderr)
            ok = False
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())
