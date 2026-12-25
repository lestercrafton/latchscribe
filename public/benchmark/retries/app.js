'use strict'
const get = id => document.getElementById(id)
const format = n => Math.round(n).toLocaleString('en-US')
const micros = n => (Math.round(n*1000)/1000).toFixed(3)
const methods = {
  latchscribe_task:'LatchScribe with task ID',
  latchscribe:'LatchScribe with key only',
  none:'No protection',
  idem_keys:'Reference · key only',
  runtime_receipts:'Reference · task and action'
}
const adapters = {
  javascript:'Direct JavaScript',
  blood_typed:'Blood · typed fields',
  blood_json:'Blood · JSON',
  casbin:'Casbin + host checks',
  cedar:'Cedar WASM'
}

function entry(table, label, highlight) {
  const row = table.insertRow()
  if (highlight) row.className = 'pick'
  const header = document.createElement('th')
  header.scope = 'row'
  header.textContent = label
  row.append(header)
  return row
}

function explain(mode, agent) {
  if (mode === 'tool_retry') return 'The transport resends the original call before the agent sees the timeout. Even agents that normally change keys keep the same key here.'
  if (mode === 'no_retry') return agent === 'careful'
    ? 'The agent confirms the first step succeeded, then finishes the rest of the task.'
    : 'The first step succeeds. Without a retry or a check, all 40 two-step tasks stop before the second action.'
  if (agent === 'stable_key') return 'The caller keeps its original key. Both LatchScribe modes find the saved receipt.'
  if (agent === 'careful') return mode === 'at_least_once'
    ? 'The second delivery begins without an error to check. Key-only mode creates 360 extra drafts because 40 tasks have two steps. The task ID prevents those duplicates.'
    : 'The agent checks the stored result after the error and sees the first action already succeeded.'
  return 'The caller supplies a fresh key. The task ID and exact text lead back to the original receipt. The key-only mode creates an extra draft.'
}

function showRetries(rows) {
  const mode = get('mode').value, agent = get('agent').value
  const selected = rows.filter(r => r.retry_mode === mode && r.agent === agent)
  const table = get('data')
  table.replaceChildren()
  for (const [method,label] of Object.entries(methods)) {
    const r = selected.find(row => row.implementation === method)
    const tr = entry(table,label,method === 'latchscribe_task')
    const dup = tr.insertCell()
    dup.textContent = format(r.tasks_with_duplicates)
    if (r.tasks_with_duplicates) dup.className = 'fail'
    tr.insertCell().textContent = format(r.tasks-r.tasks_completed)
    tr.insertCell().textContent = format(r.completed_without_duplicates)
    if (method === 'latchscribe_task') {
      get('verdict').textContent = 'With a task ID, LatchScribe completed '+r.completed_without_duplicates+' of '+r.tasks+' tasks exactly once.'
    }
  }
  get('reason').textContent = explain(mode,agent)
}

function showTiming(timing) {
  const values = timing[Number(get('trial').value)]
  const fastest = Math.max(...Object.values(values).map(v => v.decisions_s))
  const table = get('timing')
  table.replaceChildren()
  for (const [key,label] of Object.entries(adapters)) {
    const v = values[key]
    const tr = entry(table,label,key === 'blood_typed')
    const meter = document.createElement('meter')
    meter.setAttribute('aria-hidden','true')
    meter.max = fastest
    meter.value = v.decisions_s
    tr.firstElementChild.append(meter)
    tr.insertCell().textContent = format(v.decisions_s)
    tr.insertCell().textContent = micros(v.p50_us)
    tr.insertCell().textContent = micros(v.p95_us)
  }
  const ratio = values.blood_typed.decisions_s / values.blood_json.decisions_s
  get('compare').textContent = 'In this view, typed Blood handled '+ratio.toFixed(1)+'× as many decisions per second as the same Blood rule using JSON.'
}

fetch('/benchmark/retries/data.json').then(r => {
  if (!r.ok) throw Error('Measurement data unavailable')
  return r.json()
}).then(({rows,timing}) => {
  showRetries(rows)
  showTiming(timing)
  get('mode').onchange = get('agent').onchange = () => showRetries(rows)
  get('trial').onchange = () => showTiming(timing)
  for (const id of ['mode','agent','trial']) get(id).disabled = false
}).catch(() => { get('error').hidden = false })
