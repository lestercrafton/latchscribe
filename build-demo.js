// Publish the standalone inspector and two question-first versions of it.
// Only the two public fixture files go into the generated HTML.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const base = 'https://latchscribe.com/demo/';
const original = 'https://lestercrafton.github.io/latchscribe/';
const viewer = fs.readFileSync('docs/index.html','utf8')
  .replaceAll(original,base)
  .replace('class="brand">','class="brand" aria-label="LatchScribe">')
  .replace('LatchScribe<span>Trace inspector</span>', '<a style="color:inherit;text-decoration:none" href="/">LatchScribe</a><span>Trace inspector</span>')
  .replace('<title>', '<link rel="canonical" href="' + base + '">\n<title>');

const cases = {
  'late-retry': {
    title: 'Can a retry bring back a deleted draft?',
    description: 'An agent saves a draft and loses the reply. A person deletes the draft. Predict what happens when the agent retries.',
    steps: [
      ['save', 'Save a draft', 'The agent spends its last unit on draft d-001. The reply is lost.'],
      ['trash', 'Approve deletion', 'A person confirms. The draft is gone.'],
      ['retry', 'Retry the save', 'The agent tries again with the same key and text.']
    ],
    choices: ['Restore the deleted draft', 'Return the original ID only', 'Reject the retry as over budget'],
    correct: 1, event: 4, decision: 'deduplicate', final: 'missing', remaining: 0,
    result: 'The receipt survives the draft.',
    why: 'Event 4 returns d-001 without spending another unit. Select event 5 to see the independent read confirm that the draft is gone.'
  },
  'changed-content': {
    title: 'Can a retry change a saved draft?',
    description: 'An agent loses a reply and tries the same key with different text. Predict which request wins.',
    steps: [
      ['save', 'Save a draft', 'The agent saves “Tuesday” but gets no reply.'],
      ['edit', 'Change the text', 'The agent changes “Tuesday” to “Wednesday”.'],
      ['retry', 'Retry the save', 'The agent uses the original request key.']
    ],
    choices: ['Replace Tuesday with Wednesday', 'Return the old ID as a success', 'Reject the change and keep Tuesday'],
    correct: 2, event: 2, decision: 'deny', final: 'read', remaining: 1,
    result: 'The original draft stays intact.',
    why: 'Event 2 rejects the changed text because the key already belongs to the first request. Event 3 finds the original draft. The trace omits its text.'
  }
};

fs.mkdirSync('public/demo', {recursive:true});
fs.writeFileSync('public/demo/index.html',viewer);
fs.copyFileSync('docs/preview.png','public/demo/preview.png');

for (const [slug, item] of Object.entries(cases)) {
  const url = base + slug + '/';
  const trace = JSON.parse(fs.readFileSync('public/examples/' + slug + '.json', 'utf8'));
  const pivot = trace.events[item.event-1];
  assert.equal(pivot.decision, item.decision);
  assert.equal(trace.events.at(-1).outcome, item.final);
  assert.equal(trace.events.at(-1).spent, 1);
  assert.equal(pivot.key, trace.events[0].key);
  if (slug === 'late-retry') {
    assert.equal(trace.events[2].outcome, 'deleted');
    assert.equal(pivot.target, trace.events[0].target);
  } else {
    assert.equal(pivot.reason, 'idempotency_conflict');
  }
  const data = JSON.stringify({trace, correct:item.correct, event:item.event, remaining:item.remaining,
    result:item.result, why:item.why, url}).replaceAll('<','\\u003c');
  const question = `
    <section id="puzzle" aria-labelledby="question">
      <div class="eyebrow">LatchScribe &nbsp; / &nbsp; Retry challenge</div>
      <h1 id="question">${item.title}</h1>
      <div class="testcase">
        <section class="storyboard dark" aria-label="Scenario">
          <div class="eyebrow">What happened</div>
          <ol>${item.steps.map(([image,name,detail])=>`
            <li><span><svg aria-hidden="true"><use href="#${image}"/></svg></span>
              <div><strong>${name}</strong><p>${detail}</p></div></li>`).join('')}
          </ol>
        </section>
        <div class="answers" role="group" aria-labelledby="prompt">
          <h2 id="prompt">What will LatchScribe do?</h2>
          <p>Pick an answer to reveal the recorded decisions.</p>
          ${item.choices.map((answer,i)=>`<button data-choice="${i}"><span>${'ABC'[i]}</span>${answer}</button>`).join('\n          ')}
          <button id="skipQuestion">Just show me the trace →</button>
        </div>
      </div>
      <noscript>Enable JavaScript for the interactive version or <a href="/examples/${slug}.json">read the recorded JSON</a>.</noscript>
    </section>
    <script type="application/json" id="caseData">${data}</script>`;
  const page = viewer
    .replace(/<title>.*?<\/title>/, '<title>' + item.title + ' · LatchScribe</title>')
    .replace(/(<meta (?:name="description"|property="og:description") content=")[^"]+/g, '$1' + item.description)
    .replace(/(<meta property="og:title" content=")[^"]+/, '$1' + item.title)
    .replace(base + 'preview.png', 'https://latchscribe.com/' + slug + '.png')
    .replace('<title>', '<meta name="twitter:card" content="summary_large_image">\n<meta property="og:image:alt" content="' + item.title + '">\n<title>')
    .replace('property="og:url" content="' + base + '"','property="og:url" content="' + url + '"')
    .replace('rel="canonical" href="' + base + '"','rel="canonical" href="' + url + '"')
    .replace('<!-- challenge -->', () => question)
    .replace('<div id="review">','<div id="review" hidden>');
  assert(page.includes('id="caseData"') && page.includes('id="review" hidden'));
  fs.mkdirSync('public/demo/' + slug,{recursive:true});
  fs.writeFileSync('public/demo/' + slug + '/index.html',page);
}
