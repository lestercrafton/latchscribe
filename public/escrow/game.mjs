import {assess, normalize} from './check.mjs'

const $ = id => document.getElementById(id)
const set = (id, value) => { $(id).textContent = value }
const name = account => account.startsWith('escrow:') ? 'Escrow' : account.slice(6)
const shares = micros => (micros / 1_000_000).toFixed(6)
const choices = document.querySelectorAll('[data-choice]')
let cases, wasm, index = 0, correct = 0, answered = false, ledger

async function load(path) {
  const response = await fetch(path, {credentials:'omit'})
  if (!response.ok) throw Error('Unavailable challenge input')
  return response
}

function fail() {
  $('game').hidden = true
  $('loading').hidden = false
  set('loading', 'The cases or checker could not load. Reload this page to try again.')
}

function progress() {
  const seen = index + Number(answered)
  set('score', seen ? correct + ' of ' + seen + ' correct' : 'Score —')
  set('position', 'Case ' + (index + 1) + ' of ' + cases.length)
  $('steps').replaceChildren(...cases.map((_, i) => {
    const tick = document.createElement('span')
    tick.className = i < seen ? 'done' : i === index ? 'current' : ''
    return tick
  }))
}

function show(moveFocus) {
  const item = cases[index]
  ledger = normalize(item)
  if (!ledger) return fail()
  answered = false
  progress()
  set('contract', 'Contract #' + item.contract.id)
  set('status', item.contract.status)
  set('bidder', item.contract.bidder)
  set('holder', item.contract.holder)
  set('committed', shares(ledger.committed))
  set('reported', shares(ledger.released))
  $('rows').replaceChildren(...ledger.rows.map(({entry,from,to,amount}) => {
    const tr = document.createElement('tr')
    for (const value of [entry,name(from),name(to),shares(amount)]) {
      const td = document.createElement('td')
      td.textContent = value
      tr.append(td)
    }
    return tr
  }))
  $('answer').hidden = true
  $('ask').hidden = false
  $('loading').hidden = true
  $('game').hidden = false
  if (moveFocus) $('contract').focus()
}

function explain(check) {
  switch (check.reason) {
    case 'wrong_recipient': {
      const row = ledger.rows.find(r => r.kind !== 'commit' &&
        r.to !== (r.kind === 'release' ? ledger.holder : ledger.bidder))
      const expected = row.kind === 'release' ? ledger.holder : ledger.bidder
      return 'Entry ' + row.entry + ' sent ' + shares(row.amount) + ' shares to ' +
        name(row.to) + '. The designated recipient was ' + name(expected) + '.'
    }
    case 'residual':
      return shares(check.remaining) + ' shares remain in escrow. Check for a missing release or return before closing.'
    case 'reconciled':
      return 'Every share reached the correct recipient. The reported release agrees with the ledger and escrow is empty.'
    case 'invalid':
      return 'The checker could not validate the ledger. Review the source entries before closing.'
    default: throw Error('Unexpected result')
  }
}

function decide(choice) {
  if (answered) return
  try {
    const check = assess(cases[index], wasm)
    const hit = check.verdict === choice
    const last = index === cases.length - 1
    set('why', explain(check))
    set('choice', 'You chose ' + choice + ' · ' + (hit ? 'Correct' : 'Review this one'))
    set('result', check.verdict === 'close' ? 'Blood says close.' : 'Blood says hold.')
    const totals = [['Released',check.released],['Returned',check.returned],['In escrow',check.remaining]]
    $('amounts').replaceChildren()
    if (check.reason !== 'invalid') {
      for (const [label, value] of totals) {
        const line = document.createElement('div')
        const term = document.createElement('dt'), amount = document.createElement('dd')
        term.textContent = label
        amount.textContent = shares(value)
        line.append(term,amount)
        $('amounts').append(line)
      }
    }
    answered = true
    if (hit) correct++
    progress()
    set('finish', last ? 'Final score · ' + correct + ' of ' + cases.length + ' correct' : '')
    set('next', last ? 'Play again' : 'Next case →')
    $('ask').hidden = true
    $('answer').hidden = false
    $('result').focus()
  } catch { fail() }
}

for (const button of choices) button.addEventListener('click', () => decide(button.dataset.choice))
$('next').addEventListener('click', () => {
  if (!answered) return
  index++
  if (index === cases.length) index = correct = 0
  show(true)
})

try {
  const [data, code] = await Promise.all([load('./cases.json'), load('../promises/escrow.wasm')])
  cases = await data.json()
  if (!Array.isArray(cases) || cases.length !== 6) throw Error('Expected six cases')
  wasm = await WebAssembly.compile(await code.arrayBuffer())
  show(false)
} catch { fail() }
