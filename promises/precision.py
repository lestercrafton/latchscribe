"""Recheck APFA dispatch 7 and 8 with Python 3.10+. Run python3 -IB precision.py.

Source rule: https://aplaceforagents.com/v1/hub/dispatch/recipe (v3 discharge)
Rows: https://aplaceforagents.com/v1/hub/dispatch/{7,8}/statement/readings
durations.json retains settlement.readings as [covered_from ms, covered_to ms,
battery_kw, covered_h]. Both endpoints are offsets from window_start.

This checks energy arithmetic on credited intervals only, assuming the hub's
selection, clipping and readings. It does not verify signatures or delivery.
"""
import json
import math
from pathlib import Path

# Number of rows, published result and deliberately incorrect shortcut, in kWh.
EXPECTED = {7: (21, 0.322824, 0.322825), 8: (11, 2.009321, 2.009325)}


def r6(x):
    # APFA rounds nonnegative terms half up, unlike Python's built-in round.
    return math.floor(x * 1_000_000 + 0.5) / 1_000_000


def check(case):
    slot, rows = case["dispatch"], case["rows"]
    exact = shortcut = 0.0
    previous = 0
    for start, end, battery_kw, covered_h in rows:
        if not 0 <= previous <= start < end <= case["window_ms"]:
            raise ValueError(f"Dispatch {slot} has overlapping or invalid intervals")
        previous = end
        hours = (end - start) / 3_600_000
        if r6(hours) != covered_h:
            raise ValueError(f"Dispatch {slot} has inconsistent covered_h")
        # Negative battery power indicates discharge. Rounding the displayed
        # duration before multiplying loses precision, especially at high kW.
        kw = max(0, -battery_kw)
        exact = r6(exact + r6(kw * hours))
        shortcut = r6(shortcut + r6(kw * covered_h))
    if (len(rows), exact, shortcut) != EXPECTED[slot] or exact != case["published_kwh"]:
        raise ValueError(f"Dispatch {slot} no longer reproduces the expected totals")
    return dict(dispatch=slot, intervals=len(rows), published_kwh=case["published_kwh"],
                exact_kwh=exact, rounded_hours_kwh=shortcut,
                excess_micro_kwh=round((shortcut - exact) * 1_000_000))


if __name__ == "__main__":
    data = json.loads(Path(__file__).with_name("durations.json").read_text(encoding="utf-8"))
    if [row["dispatch"] for row in data] != [7, 8]:
        raise ValueError("Expected dispatches 7 and 8")
    print(json.dumps([check(row) for row in data], indent=2))
