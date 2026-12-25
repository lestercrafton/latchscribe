"""Replay fictional readings through the local Blood executable. Standard library only."""
import itertools
import json
from pathlib import Path
import subprocess

HERE = Path(__file__).resolve().parent
SIBLING = json.loads((HERE / "sibling.json").read_text())
NORMAL = dict(SIBLING, seen_input=1, measured_v=400)


def run(raw):
    output = subprocess.run(
        [str(HERE / "review")], input=raw, capture_output=True, timeout=5, check=True
    )
    result = json.loads(output.stdout)
    if type(result.get("eligible")) is not bool or not isinstance(result.get("reason"), str):
        raise ValueError("Unexpected result")
    return result


def expect(record, eligible, reason=None):
    raw = record if isinstance(record, bytes) else json.dumps(record).encode()
    got = run(raw)
    if got["eligible"] != eligible or (reason and got["reason"] != reason):
        raise AssertionError((record, eligible, reason, got))


def replay():
    for reading, expected in [
        (dict(NORMAL, measured_v=320), "outside_band"),
        (dict(NORMAL, good_light=False), "poor_light"),
        (SIBLING, "other_input"),
        (dict(NORMAL, seen_episode=6), "other_episode"),
        (dict(NORMAL, observed_s=999), "wrong_time"),
        (dict(NORMAL, measured_v=0), "invalid_voltage"),
        (NORMAL, "recovery_observed"),
    ]:
        expect(reading, expected == "recovery_observed", expected)
        print(expected)


def compare():
    # Independent oracle for a 400 V reference, a finding at 1000 and a check at 2000.
    total = eligible = 0
    for identity, light, timestamp, volts in itertools.product(
        [(1, 1, 7), (2, 1, 7), (1, 2, 7), (1, 1, 6)],
        [False, True], [999, 1000, 1099, 1100, 2000, 2001],
        [0, 320, 379, 380, 390, 400, 420, 421],
    ):
        site, channel, episode = identity
        reading = dict(NORMAL, seen_site=site, seen_input=channel, seen_episode=episode,
                       good_light=light, observed_s=timestamp, now_s=2000, measured_v=volts)
        ok = identity == (1, 1, 7) and light and 1100 <= timestamp <= 2000 and 380 <= volts <= 420
        expect(reading, ok)
        total += 1
        eligible += int(ok)
    print(f"Matched {total} combinations. Eligible {eligible}. Held {total - eligible}.")


def invalid():
    valid = json.dumps(NORMAL).encode()
    cases = [b"{", b"{}", b"null", valid + valid, valid + b" " * 2048,
             b'{"good_light":true,' + valid[1:], dict(NORMAL, extra=True),
             {k: v for k, v in NORMAL.items() if k != "measured_v"},
             dict(NORMAL, measured_v=-1), dict(NORMAL, measured_v=None),
             dict(NORMAL, measured_v="400"), dict(NORMAL, good_light=1),
             dict(NORMAL, measured_v=2**64), dict(NORMAL, baseline_v=0),
             dict(NORMAL, baseline_v=2**64 - 1), dict(NORMAL, episode=0, seen_episode=0)]
    for case in cases:
        expect(case, False)
    print(f"Held all {len(cases)} invalid requests.")


if __name__ == "__main__":
    replay()
    compare()
    invalid()
