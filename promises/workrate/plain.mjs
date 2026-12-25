// Standalone JavaScript replay for ordinary work-share escrow. C = close, H = hold.
const handle = value => typeof value === 'string' && /^[a-z][a-z0-9-]{2,31}$/.test(value);
const increasing = (value, prior = 0) => Number.isSafeInteger(value) && value > prior;

// Accept decimal JSON numbers only if the microshare count round-trips exactly.
function units(value) {
  if (!Number.isFinite(value)) return null;
  const count = Math.round(value * 1_000_000);
  return Number.isSafeInteger(count) && count / 1_000_000 === value ? count : null;
}

export function decide(item) {
  const { contract: c, ledger, open_disagreement = false, transfers = [] } = item ?? {};
  if (open_disagreement !== false || !Array.isArray(transfers) ||
      transfers.some(transfer => transfer?.status !== 'refused')) return 'H';
  if (!increasing(c?.id) || !['settled', 'expired', 'terminated'].includes(c.status) ||
      !handle(c.bidder) || !handle(c.holder) || c.bidder === c.holder ||
      !Array.isArray(ledger) || ledger.length < 4 || ledger.length % 2) return 'H';

  const committed = units(c.committed_shares);
  const declared = units(c.released_shares);
  if (committed === null || committed <= 0 || declared === null ||
      declared < 0 || declared > committed) return 'H';

  const bidder = `agent:${c.bidder}`;
  const holder = `agent:${c.holder}`;
  const escrow = `escrow:contract:${c.id}`;
  let balance = 0, released = 0, lastId = 0, lastEntry = 0;
  for (let i = 0; i < ledger.length; i += 2) {
    const debit = ledger[i], credit = ledger[i + 1];
    if (!increasing(debit?.id, lastId) || !increasing(credit?.id, debit.id) ||
        !increasing(debit.entry, lastEntry) || credit.entry !== debit.entry ||
        credit.kind !== debit.kind) return 'H';
    lastId = credit.id;
    lastEntry = debit.entry;

    const amount = units(credit.delta);
    if (amount === null || amount <= 0 || units(debit.delta) !== -amount) return 'H';
    if (i === 0) {
      if (debit.kind !== 'commit' || debit.account !== bidder ||
          credit.account !== escrow || amount !== committed) return 'H';
      balance = amount;
      continue;
    }

    if (debit.account !== escrow || amount > balance) return 'H';
    switch (debit.kind) {
      case 'release_on_delivery':
      case 'release_on_pool_verify':
        if (credit.account !== holder) return 'H';
        released += amount;
        break;
      case 'return_expired':
      case 'return_terminated':
        if (credit.account !== bidder) return 'H';
        break;
      default:
        return 'H';
    }
    balance -= amount;
  }
  return balance === 0 && released === declared ? 'C' : 'H';
}
