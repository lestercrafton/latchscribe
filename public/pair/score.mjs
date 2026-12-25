// Recount a parsed receipt against the fixed practice key. The receipt cannot
// establish execution time, the meter's provenance or an actual purchase.
import {jobs} from './jobs.mjs'

const key = jobs().map(job => job.expected === 'close' ? 'C' : 'H').join('')
const maxRuns = 100000
const maxBatches = 10000000
const natural = value => Number.isSafeInteger(value) && value >= 0
const positive = value => natural(value) && value > 0

function requireThat(ok, message) {
  if (!ok) throw new Error(message)
}

function fields(object, names, label) {
  requireThat(object && typeof object === 'object' && !Array.isArray(object) &&
    Object.keys(object).length === names.length && names.every(name => Object.hasOwn(object, name)),
    'Unexpected or missing fields in ' + label)
}

function meterReading(meter) {
  if (meter === null) return {kwh:null, meter_reason:'No whole-computer meter readings were supplied.'}
  fields(meter, ['start_mwh','end_mwh','step_mwh','stable'], 'meter')
  const {start_mwh, end_mwh, step_mwh, stable} = meter
  requireThat(natural(start_mwh) && natural(end_mwh) && end_mwh >= start_mwh &&
    positive(step_mwh) && typeof stable === 'boolean', 'Invalid cumulative meter readings')
  if (!stable) return {kwh:null, meter_reason:'The battery was changing charge or its stability was uncertain.'}
  const used = end_mwh - start_mwh
  if (used / step_mwh < 20) return {kwh:null, meter_reason:'The meter changed by fewer than 20 display increments.'}
  return {kwh:used / 1000000, meter_reason:''}
}

export function score(receipt) {
  fields(receipt, ['version','mode','windows','price_cents','meter'], 'receipt')
  const {version, mode, windows, price_cents, meter} = receipt
  requireThat(version === 'pair-1' && (mode === 'check' || mode === 'trial'), 'Unknown trial version or mode')
  const trial = mode === 'trial'
  requireThat(Array.isArray(windows) && windows.length === (trial ? 3 : 1), 'Incorrect number of windows')
  requireThat(price_cents === null || positive(price_cents), 'Expected a positive price in whole cents')
  requireThat(trial || (meter === null && price_cents === null), 'A check cannot include a meter or price')
  const {kwh, meter_reason} = trial ? meterReading(meter) :
    {kwh:null, meter_reason:'The short check does not measure energy.'}

  let accepted = 0, wrong = 0, false_closes = 0, late_batches = 0, batches = 0, runsSeen = 0
  const by_window = []
  for (const window of windows) {
    fields(window, ['runs','late'], 'window')
    const {runs, late} = window
    requireThat(late === 0 || (trial && late === 1), 'Invalid late batch count')
    requireThat(Array.isArray(runs) && runs.length > 0 && runs.length <= maxRuns - runsSeen,
      'Missing or excessive answer runs')
    runsSeen += runs.length
    late_batches += late
    const before = accepted
    for (const run of runs) {
      fields(run, ['answers','count'], 'answer run')
      const {answers, count} = run
      requireThat(positive(count) && count <= maxBatches - batches, 'Invalid batch count')
      requireThat(typeof answers === 'string' && answers.length === key.length &&
        !/[^CH]/.test(answers), 'Expected 100 decisions marked C or H')
      batches += count
      for (let i = 0; i < key.length; i++) {
        if (answers[i] === key[i]) accepted += count
        else {
          wrong += count
          if (answers[i] === 'C') false_closes += count
        }
      }
    }
    by_window.push(accepted - before)
  }
  requireThat(trial || batches === 1, 'A check must contain exactly one batch')
  // A batch straddling a deadline is outside the scored runs. The full time,
  // hypothetical quote and electricity still include that work.
  return {accepted, wrong, false_closes, late_batches, batches, by_window,
    per_second:trial ? accepted / 900 : null,
    per_usd:trial && wrong === 0 && price_cents !== null ? accepted * 100 / price_cents : null,
    per_kwh:trial && wrong === 0 && kwh !== null ? accepted / kwh : null,
    kwh, meter_reason}
}
