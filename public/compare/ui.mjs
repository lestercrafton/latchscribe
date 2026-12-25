import {compare} from './check.mjs';

const get = id => document.getElementById(id);
const money = cents => '$' + (cents / 100).toFixed(2);
const date = iso => new Date(iso).toLocaleDateString('en-US', {timeZone:'UTC',month:'short',day:'numeric',year:'numeric'});
const time = iso => new Date(iso).toISOString().slice(11,16);
function add(parent, tag, text, css = '') {
  const el = document.createElement(tag);
  el.textContent = text;
  el.className = css;
  parent.append(el);
  return el;
}

function show(snapshot, wasm) {
  const target = Number(get('target').value);
  const requested_gpus = Number(get('gpus').value);
  const goal = get('goal').value;
  const {offers, leaders} = compare({...snapshot, target, requested_gpus}, wasm);
  const best = leaders[goal];
  const passed = offers.filter(o => o.verdict === 'eligible');
  const first = passed.find(o => best.includes(o.name));
  const units = {batch:'USD for the batch', dollar:'accepted reviews per dollar', energy:'accepted reviews per kWh'};
  const metrics = o => ({
    batch:money(o.all_in_cents),
    dollar:o.accepted_per_usd.toFixed(2),
    energy:o.accepted_per_kwh.toFixed(2)
  });

  get('count').textContent = passed.length + ' of ' + offers.length + ' eligible';
  get('winner').textContent = first ? best.join(' & ') : 'No offer qualifies';
  get('score').textContent = first ? metrics(first)[goal] : '';
  get('unit').textContent = first ? units[goal] : 'Check the reasons below before changing your requirements.';
  const insight = get('insight');
  insight.replaceChildren();
  if (passed.length === 2) {
    const [cheap,other] = [...passed].sort((a,b)=>a.all_in_cents-b.all_in_cents);
    const needed = Math.floor(cheap.all_in_cents * other.accepted / other.all_in_cents) + 1;
    const energy = 100 * (1 - other.accepted_per_kwh / cheap.accepted_per_kwh);
    const premium = 100 * (other.accepted_per_usd / cheap.accepted_per_usd - 1);
    add(insight,'strong','Why the rankings flip');
    add(insight,'span',cheap.name + ' saves ' + money(other.all_in_cents-cheap.all_in_cents) +
      ' on the batch and uses ' + energy.toFixed(2) + '% less energy per accepted review. With ' + cheap.accepted +
      ' accepted, each costs ' + premium.toFixed(2) + '% more. It would need ' + needed +
      ' to beat ' + other.name + ' on price per result.');
  } else if (passed.length === 3) {
    add(insight,'strong','One decision changes the result');
    add(insight,'span','At a minimum of 95, the $2.10 offer qualifies and leads on both rates. Raise the minimum to 96 to see why a buyer should set the acceptance rule in advance.');
  } else if (passed.length === 1) {
    add(insight,'strong','Only one offer meets these terms');
    add(insight,'span','Lower the minimum to 96 to compare the price and energy trade-off.');
  }
  get('eligible').replaceChildren();
  get('rejected').replaceChildren();
  for (const o of offers) {
    if (o.verdict !== 'eligible') {
      const reasons = {
        invalid:'Invalid offer data',
        different_work:'Workload or batch size differs',
        expired:'Quote expired before the check',
        availability:o.reason !== 'availability' ? '' : o.gpus < requested_gpus ? o.gpus + ' GPUs offered, ' + requested_gpus + ' required' :
          'Available ' + time(o.available_from) + '–' + time(o.available_to) + ' UTC, short of the full hour',
        false_approval:o.false_approvals + (o.false_approvals === 1 ? ' false approval' : ' false approvals'),
        shortfall:o.accepted + ' accepted, ' + target + ' required',
        meter:o.meter === 'estimate' ? 'Energy estimated, AC inlet reading required' : 'Missing AC inlet reading'
      };
      const row = add(get('rejected'),'div','');
      add(row,'strong',o.name);
      add(row,'span',money(o.all_in_cents));
      add(row,'span',reasons[o.reason] ?? 'Unrecognized result');
      continue;
    }
    const lead = best.includes(o.name);
    const card = add(get('eligible'),'article','',lead ? 'leader' : '');
    add(card,'div',lead ? (best.length > 1 ? 'Joint best' : 'Best for your goal') : 'Eligible','label');
    add(card,'h3',o.name);
    function line(label, value, key) {
      const row = add(card,'div','',goal === key ? 'stat active' : 'stat');
      add(row,'span',label);
      add(row,'b',value);
    }
    const values = metrics(o);
    line('Accepted reviews',o.accepted + ' / ' + o.jobs);
    line('Batch price',values.batch,'batch');
    line('Batch energy',(o.energy_wh / 1000).toFixed(3) + ' kWh');
    line('Accepted per dollar',values.dollar,'dollar');
    line('Accepted per kWh',values.energy,'energy');
    line('Price per accepted','$' + (o.all_in_cents / 100 / o.accepted).toFixed(5));
    line('kWh per accepted',(o.energy_wh / 1000 / o.accepted).toFixed(5));
  }
}

async function read(path, format) {
  const res = await fetch(path);
  if (!res.ok) throw new Error(path);
  return res[format]();
}
async function start() {
  get('message').textContent = 'Checking the offers…';
  const [data, wasm] = await Promise.all([
    read('./offers.json','json'),
    read('../supply/choice.wasm','arrayBuffer').then(bytes => WebAssembly.compile(bytes))
  ]);
  get('target').value = data.target;
  get('gpus').value = data.requested_gpus;
  get('window').textContent = date(data.window_start) + ' · ' + time(data.window_start) + '–' + time(data.window_end) + ' UTC';
  get('checked').textContent = 'Quotes checked at ' + time(data.as_of) + ' UTC on ' + date(data.as_of) + '. All offers and results are simulated.';
  show(data, wasm);
  get('demo').addEventListener('change', () => show(data, wasm));
  get('message').hidden = true;
  get('demo').hidden = false;
}
start().catch(() => {
  get('message').textContent = 'Could not check these offers. Reload with WebAssembly enabled or inspect the fictional offers below.';
});
