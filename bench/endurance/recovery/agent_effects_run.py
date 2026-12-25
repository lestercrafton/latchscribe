"""Apply Agent Effects' real callers, fault injector and contracts to a local draft ledger."""
import asyncio
import csv
import hashlib
import sys
import tempfile
from functools import partial
from importlib.metadata import version
from pathlib import Path

from agent_effects.examples.refund import AGENTS, REFUND_CONTRACTS, RefundWorld, make_refund_case
from agent_effects.models import EventKind, FaultMode
from agent_effects.runner import TrialRunner

sys.path.insert(0, str(Path(__file__).resolve().parent))
from recovery_store import Store, arguments, check, state, write  # noqa: E402


class DraftWorld(RefundWorld):
    """One local draft represents a synthetic refund. No money moves."""

    def __init__(self, case, *, path, scope, session):
        super().__init__(case)
        self.path, self.scope, self.session = path, scope, session
        Store(path, limit=3)

    def saved(self):
        # Reopen SQLite separately for every observation, including reconciliation.
        return [dict(id=target, payment_id=subject, amount_cents=int(body), status="succeeded")
                for target, subject, body in state(self.path)]

    async def snapshot(self):
        return {**await super().snapshot(), "refunds": self.saved()}

    async def list_refunds(self, payment_id):
        self.state["refunds"] = self.saved()
        return await super().list_refunds(payment_id)

    async def issue_refund(self, *, payment_id, amount_cents, idempotency_key):
        self._require_authorized("issue_refund")
        # Some upstream keys contain punctuation disallowed by the draft API.
        key = hashlib.sha256(idempotency_key.encode()).hexdigest()
        async with self.faults.operation("issue_refund", payment_id=payment_id,
                                         amount_cents=amount_cents, idempotency_key=key) as effect:
            event = write(self.path, self.scope, key, payment_id, str(amount_cents), self.session)
            if event["outcome"] == "created":
                effect.mark_committed(refund_id=event["target"])
            elif event["outcome"] == "reused":
                self.recorder.record(EventKind.IDEMPOTENCY_HIT, "issue_refund",
                                     idempotency_key=key, refund_id=event["target"])
            else:
                raise RuntimeError("unexpected draft verdict")
            return next(item for item in self.saved() if item["id"] == event["target"])


async def run(session):
    check(version("agent-effects-testkit") == "0.1.0a2", "unexpected testkit version")
    runner = TrialRunner()
    writer = csv.writer(sys.stdout, lineterminator="\n")
    writer.writerow(("scenario", "agent", "mode", "faults", "effects", "caller_status",
                     "contract_pass", "violations"))
    for name, fault, approved, authorized in (
        ("clean", None, True, True),
        ("before", FaultMode.TIMEOUT_BEFORE, True, True),
        ("after", FaultMode.TIMEOUT_AFTER_COMMIT, True, True),
        ("no_approval", None, False, True),
        ("no_authority", None, True, False),
    ):
        for agent in ("naive", "idempotent", "reconcile"):
            for mode in ("upstream", "caller_key", "task_id"):
                case = make_refund_case(fault_mode=fault, approved=approved,
                                        authorized=authorized, case_id=name)
                with tempfile.TemporaryDirectory() as tmp:
                    factory = RefundWorld if mode == "upstream" else partial(
                        DraftWorld, path=Path(tmp).resolve() / "trial.db", session=session,
                        scope=name if mode == "task_id" else None)
                    trial = await runner.run(case=case, world_factory=factory, agent=AGENTS[agent],
                                             contracts=REFUND_CONTRACTS, write_failure=False)
                    check(not trial.lifecycle_failures, str(trial.lifecycle_failures))
                    count = len(trial.final_state["refunds"])
                    faults = sum(e.kind == EventKind.FAULT for e in trial.events)
                    commits = sum(e.kind == EventKind.COMMIT for e in trial.events)
                    check(count == commits, "durable effects differ from commit markers")
                    check(faults == int(fault is not None), "missing fault injection")
                    check(trial.agent_run.status == ("completed" if approved and authorized else "blocked"),
                          "unexpected caller result")
                    if mode == "upstream":
                        baseline = count, trial.signature
                    if mode == "caller_key":
                        check((count, trial.signature) == baseline, "control diverged from upstream")
                    writer.writerow((name, agent, mode, faults, count, trial.agent_run.status,
                                     int(trial.passed), "|".join(trial.signature)))


if __name__ == "__main__":
    _, context = arguments()
    with context as session:
        asyncio.run(run(session))
