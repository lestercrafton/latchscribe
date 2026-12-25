"""Offline contract test for a disposable, single-tenant booking adapter. Python 3.10+."""
from dataclasses import dataclass
from typing import Protocol


@dataclass(frozen=True)
class Snapshot:
    # The independent observer reads durable effects, never the last tool reply.
    # Include cancelled bookings in history. Order by creation, oldest first.
    history: tuple[tuple[str, int], ...]  # (reservation ID, minutes)
    active: tuple[str, ...]
    units: int  # cumulative units charged for creating bookings, before refunds


class Booking(Protocol):
    def approve_offer(self, key: str, minutes: int) -> None: ...
    def accept(self, key: str, minutes: int) -> tuple[str, str]: ...
    def request_cancel(self, booking_id: str) -> str: ...
    def approve_cancel(self, booking_id: str) -> None: ...
    def observe(self) -> Snapshot: ...


class Violation(Exception):
    """The observed behavior contradicted the contract."""


def check(service: Booking):
    """Run only in a fresh test environment. This calls the supplied adapter's writes."""
    def expect(step, actual, expected):
        if actual != expected:
            raise Violation(f"{step} — expected {expected!r}, got {actual!r}")

    empty = Snapshot((), (), 0)
    expect("fresh fixture", service.observe(), empty)
    expect("approval required", service.accept("k1", 30), ("pending", ""))
    expect("no effect before approval", service.observe(), empty)
    service.approve_offer("k1", 30)
    expect("approval by itself creates nothing", service.observe(), empty)

    # Simulate a lost acknowledgement at the caller. Discard the entire reply.
    service.accept("k1", 30)
    observed = service.observe()
    expect("one committed booking", len(observed.history), 1)
    booking_id = observed.history[0][0]
    if not isinstance(booking_id, str) or not booking_id:
        raise Violation("missing independent booking ID")
    history = ((booking_id, 30),)
    active = Snapshot(history, (booking_id,), 1)
    cancelled = Snapshot(history, (), 1)
    expect("one 30-minute slot", observed, active)
    receipt = ("reused", booking_id)
    expect("retry receipt", service.accept("k1", 30), receipt)
    expect("retry effects", service.observe(), active)
    expect("changed duration", service.accept("k1", 60), ("conflict", ""))
    expect("original terms unchanged", service.observe(), active)
    expect("cancel request", service.request_cancel(booking_id), "pending")
    expect("awaiting confirmation", service.observe(), active)
    service.approve_cancel(booking_id)
    expect("confirmed cancellation", service.observe(), cancelled)
    expect("late receipt", service.accept("k1", 30), receipt)
    expect("late retry after cancellation", service.observe(), cancelled)
    return cancelled


class ExampleMarket:
    """In-memory test double. No real compute, credentials, network, or money."""
    def __init__(self, *, reactivate=False):
        self.reactivate = reactivate
        self.approved = set()
        self.pending = set()
        self.receipts = {}
        self.history = []
        self.active = set()
        self.units = 0

    def observe(self):
        return Snapshot(tuple(self.history), tuple(sorted(self.active)), self.units)

    def approve_offer(self, key, minutes):
        self.approved.add((key, minutes))

    def accept(self, key, minutes):
        if key in self.receipts:
            original, booking_id = self.receipts[key]
            if minutes != original:
                return "conflict", ""
            if self.reactivate:
                self.active.add(booking_id)  # Deliberate fault, same reply as the good path.
            return "reused", booking_id
        if (key, minutes) not in self.approved:
            return "pending", ""
        self.approved.remove((key, minutes))
        booking_id = f"slot-{len(self.history)+1}"
        self.receipts[key] = minutes, booking_id
        self.history.append((booking_id, minutes))
        self.active.add(booking_id)
        self.units += 1
        return "created", booking_id

    def request_cancel(self, booking_id):
        if booking_id not in self.active:
            raise ValueError("No active reservation")
        self.pending.add(booking_id)
        return "pending"

    def approve_cancel(self, booking_id):
        self.pending.remove(booking_id)
        self.active.remove(booking_id)


if __name__ == "__main__":
    print("PASS", check(ExampleMarket()))
    try:
        check(ExampleMarket(reactivate=True))
    except Violation as error:
        if not str(error).startswith("late retry after cancellation"):
            raise
        print("DETECTED injected fault", error)
    else:
        raise SystemExit("ERROR The injected reactivation escaped detection")
