import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  ProposalError,
  parseProposal,
  parseRepoEdit,
  buildFixMessages,
  buildRepoMessages,
  fireworksLlm,
  msgText,
} from '../src/llm.ts';
import type { Job } from '../src/types.ts';

const job: Job = {
  id: 'image-alt-0',
  ruleId: 'image-alt',
  nodes: [
    {
      ruleId: 'image-alt',
      impact: 'critical',
      description: 'Ensures <img> elements have alternate text',
      helpUrl: 'https://example.com',
      target: 'img.hero',
      html: '<img src="bread.jpg" class="hero">',
      failureSummary: 'Fix any of the following: Element does not have an alt attribute',
    },
  ],
};

test('parseProposal accepts plain JSON', () => {
  const p = parseProposal(
    JSON.stringify({
      replacement_html: '<img src="bread.jpg" alt="Fresh bread">',
      explanation: 'Added alt text',
      confidence: 'high',
      needs_human_reason: null,
    }),
  );
  assert.equal(p.replacement_html, '<img src="bread.jpg" alt="Fresh bread">');
  assert.equal(p.confidence, 'high');
  assert.equal(p.needs_human_reason, null);
});

test('parseProposal strips json fences and surrounding prose', () => {
  const text =
    'Sure, here is the fix:\n```json\n{"replacement_html":"<img alt=\\"Bread\\">","explanation":"x","confidence":"low","needs_human_reason":null}\n```\nHope that helps.';
  const p = parseProposal(text);
  assert.equal(p.replacement_html, '<img alt="Bread">');
});

test('parseProposal throws ProposalError on non-JSON', () => {
  assert.throws(() => parseProposal('not json at all'), ProposalError);
});

test('parseProposal throws ProposalError on missing replacement_html', () => {
  assert.throws(
    () => parseProposal(JSON.stringify({ explanation: 'x', confidence: 'high', needs_human_reason: null })),
    ProposalError,
  );
});

test('parseProposal throws ProposalError on bad confidence', () => {
  assert.throws(
    () =>
      parseProposal(
        JSON.stringify({ replacement_html: '<img alt="x">', explanation: 'x', confidence: 'medium', needs_human_reason: null }),
      ),
    ProposalError,
  );
});

test('parseProposal allows empty replacement_html only when needs_human_reason is set', () => {
  assert.throws(
    () =>
      parseProposal(JSON.stringify({ replacement_html: '', explanation: 'x', confidence: 'low', needs_human_reason: null })),
    ProposalError,
  );
  const p = parseProposal(
    JSON.stringify({
      replacement_html: '',
      explanation: 'Cannot tell what this image is',
      confidence: 'low',
      needs_human_reason: 'needs a real photo description',
    }),
  );
  assert.equal(p.replacement_html, '');
  assert.equal(p.needs_human_reason, 'needs a real photo description');
});

test('parseRepoEdit requires file, search, replace strings', () => {
  const ok = parseRepoEdit(
    JSON.stringify({
      file: 'index.html',
      search: '<img src="logo.png">',
      replace: '<img src="logo.png" alt="Sunrise Bakery">',
      explanation: 'x',
      confidence: 'high',
      needs_human_reason: null,
    }),
  );
  assert.equal(ok.file, 'index.html');
  for (const field of ['file', 'search', 'replace']) {
    const bad: any = {
      file: 'index.html',
      search: '<a>',
      replace: '<a b>',
      explanation: 'x',
      confidence: 'high',
      needs_human_reason: null,
    };
    delete bad[field];
    assert.throws(() => parseRepoEdit(JSON.stringify(bad)), ProposalError, `missing ${field}`);
  }
});

test('buildFixMessages includes "Rule: image-alt" and the feedback lines', () => {
  const msgs = buildFixMessages(job, '<main><img src="bread.jpg" class="hero"></main>', ['aria-hidden on content', 'target not found']);
  const user = msgs.filter((m) => m.role === 'user').pop();
  assert.ok(user);
  assert.ok(msgText(user).includes('Rule: image-alt'));
  assert.ok(msgText(user).includes('Previous attempts were rejected because:'));
  assert.ok(msgText(user).includes('aria-hidden on content'));
  assert.ok(msgText(user).includes('target not found'));
  assert.ok(msgText(user).includes(job.nodes[0].html));
  assert.ok(msgText(user).includes(job.nodes[0].failureSummary));
  assert.ok(msgText(user).includes('<main>'));
  const system = msgs.find((m) => m.role === 'system');
  assert.ok(system);
  assert.ok(/JSON/i.test(msgText(system)));
  assert.ok(/aria-hidden/.test(msgText(system)));
  assert.ok(/script/i.test(msgText(system)));
  assert.ok(/needs_human_reason/.test(msgText(system)));
});

test('buildRepoMessages includes the file and an optional hint', () => {
  const msgs = buildRepoMessages(
    job,
    'index.html',
    '<html><body><img src="bread.jpg" class="hero"></body></html>',
    [],
    'add style="color:#767676" to this element',
  );
  const user = msgs.filter((m) => m.role === 'user').pop();
  assert.ok(user);
  assert.ok(msgText(user).includes('Rule: image-alt'));
  assert.ok(msgText(user).includes('index.html'));
  assert.ok(msgText(user).includes('<img src="bread.jpg" class="hero">'));
  assert.ok(msgText(user).includes('add style="color:#767676" to this element'));
});

test('fireworksLlm smoke', { skip: !process.env.FIREWORKS_API_KEY }, async () => {
  const llm = fireworksLlm();
  const res = await llm([{ role: 'user', content: 'Reply with only the JSON object {"ok":true} and nothing else.' }]);
  assert.equal(typeof res.model, 'string');
  assert.ok(res.model.length > 0);
  const start = res.text.indexOf('{');
  const end = res.text.lastIndexOf('}');
  assert.ok(start >= 0 && end > start, `no JSON in: ${res.text}`);
  const parsed = JSON.parse(res.text.slice(start, end + 1));
  assert.equal(typeof parsed, 'object');
});
