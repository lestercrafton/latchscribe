"""Offline check of APFA exchange power windows 6–9. Run python3 -IB window.py.

Public JSON at https://aplaceforagents.com/v1/hub/exchange/windows/{id}.
These are capacity rights under apfa-power-measurement-terms-1 section 6,
not battery dispatches. Use the window's historical rule, not current terms.

window.json keeps arithmetic fields from each deliveries[].reading_checks
interval, including repeats. Rows are start and end ms relative to the window,
published hours, held kW, deliverable kW and reserved-ahead kW. Take the
reported deliverable power as input. No signature or physical delivery check.
"""
import json
from pathlib import Path


def check(w):
    n, stop = w["window"], w["window_ms"]
    rows = {}
    for a, b, h, held, available, ahead in w["rows"]:
        if held != min(w["kw"], available) or ahead != (1 if n == 9 else 0):
            raise ValueError(f"Window {n} has unexpected power inputs")
        if rows.setdefault((a, b), (h, held)) != (h, held):
            raise ValueError(f"Window {n} has conflicting repeat readings")

    # A later delivery may cite earlier intervals again. Deduplicate by the
    # original timestamp pair, but preserve overlaps between distinct pairs.
    segments = []
    terms = exact = 0.0
    for (a, b), (h, held) in sorted(rows.items()):
        a, b = max(0, a), min(stop, b)
        hours = (b - a) / 3_600_000
        if b <= a or h != round(hours, 6):
            raise ValueError(f"Window {n} has inconsistent clipped hours")
        terms += held * round(hours, 6)
        exact += held * hours
        segments.append((a, b, held))

    # Separate coverage comparison only. Count each moment at most once.
    points = sorted({0, stop} | {p for a, b, _ in segments for p in (a, b)})
    union = 0.0
    uncovered = overlap = 0
    for left, right in zip(points, points[1:]):
        powers = [kw for a, b, kw in segments if a <= left and b >= right]
        if not powers:
            uncovered += right - left
        else:
            overlap += (len(powers) - 1) * (right - left)
            union += min(powers) * ((right - left) / 1000) / 3600

    issued = round(sum(w["issued_parts_kwh"]), 6)
    terms, exact, union = [round(min(v, w["quantity_kwh"]), 6) for v in (terms, exact, union)]
    if (issued, terms, union, overlap, uncovered) != (
        w["issued_kwh"], w["terms_kwh"], w["union_kwh"], w["overlap_ms"], w["uncovered_ms"]
    ):
        raise ValueError(f"Window {n} differs from published arithmetic")
    return dict(window=n, distinct_intervals=len(segments), uncovered_ms=uncovered,
                overlap_ms=overlap, issued_kwh=issued, terms_kwh=terms,
                issued_matches_terms=issued == terms, unrounded_hours_kwh=exact,
                union_comparison_kwh=union)


if __name__ == "__main__":
    cases = json.loads(Path(__file__).with_name("window.json").read_text(encoding="utf-8"))
    results = [check(w) for w in cases]
    if [(r["window"], r["issued_matches_terms"]) for r in results] != [
        (6, False), (7, True), (8, True), (9, True)
    ]:
        raise ValueError("Expected only window 6 to have a historical difference")
    print(json.dumps(results, indent=2))
