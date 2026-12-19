import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { runUrl, computeMetrics, pool } from '../src/run.ts';
import { type Llm, type Msg, msgText } from '../src/llm.ts';
import type { JobResult, ViolationNode } from '../src/types.ts';

const fixtureUrl = pathToFileURL('test/fixtures/broken.html').href;

function lastUser(messages: Msg[]): string {
  return msgText([...messages].reverse().find((m) => m.role === 'user'));
}

function proposal(o: Record<string, unknown>): string {
  return JSON.stringify({
    explanation: 'fix',
    confidence: 'high',
    needs_human_reason: null,
    ...o,
  });
}

function fakeLlm(garbageFor?: string): Llm {
  const calls: Record<string, number> = {};
  return async (messages) => {
    const content = lastUser(messages);
    const rule = content.match(/Rule: (\S+)/)?.[1] ?? 'unknown';
    const html = content.match(/Element HTML: (.*)/)?.[1] ?? '';
    calls[rule] = (calls[rule] ?? 0) + 1;
    if (garbageFor && rule === garbageFor) {
      return { text: 'not json', model: 'fake-model' };
    }
    let replacement = html;
    if (rule === 'image-alt') {
      replacement = html.replace('<img ', '<img alt="Bakery photo" ');
    } else if (rule === 'button-name') {
      replacement =
        calls[rule] === 1
          ? html.replace('<button ', '<button aria-hidden="true" ')
          : html.replace('<button ', '<button aria-label="Open menu" ');
    } else if (rule === 'link-name') {
      const inner = html.slice(html.indexOf('>') + 1, html.lastIndexOf('</a>'));
      replacement = `<a href="/" aria-label="Home">${inner}</a>`;
    } else if (rule === 'label') {
      replacement = html.replace('<input ', '<input aria-label="Email" ');
    } else if (rule === 'html-has-lang') {
      replacement = '<html lang="en">';
    }
    return { text: proposal({ replacement_html: replacement }), model: `fake-${rule}` };
  };
}

test('runUrl fixes the fixture end to end', async () => {
  const events: any[] = [];
  const run = await runUrl({ url: fixtureUrl, llm: fakeLlm(), onEvent: (e) => events.push(e) });

  assert.equal(run.metrics.remaining, 0);
  assert.equal(run.metrics.newViolations, 0);
  assert.equal(run.metrics.fixed, run.metrics.before);
  assert.equal(run.metrics.rejectedAttempts, 1);
  assert.equal(run.metrics.toReview, 3);

  const button = run.jobs.find((j) => j.job.ruleId === 'button-name');
  assert.ok(button);
  assert.match(button.attempts[0].rejected ?? '', /aria-hidden/);
  assert.equal(button.status, 'fixed');

  for (const j of run.jobs) {
    if (j.accepted) assert.ok(j.accepted.model.length > 0, `empty model for ${j.job.ruleId}`);
  }

  assert.equal(events[0].type, 'scan');
  assert.equal(events[events.length - 1].type, 'final');
  assert.equal(run.events.length, events.length);
  for (const ev of run.events) {
    if (ev.type === 'done') {
      const finalJob = run.jobs.find((j) => j.job.id === ev.result.job.id);
      assert.deepEqual(ev.result, finalJob, `done event for ${ev.result.job.id} must match final job`);
    }
  }
  assert.equal(run.version, 1);
  assert.equal(run.mode, 'url');
  assert.ok(run.beforeHtml.includes('<base href='));
  assert.ok(run.afterHtml.includes('<base href='));
  assert.ok(!/<script/i.test(run.beforeHtml), 'beforeHtml must not contain the injected axe script');
  assert.ok(!/<script/i.test(run.afterHtml), 'afterHtml must not contain the injected axe script');
});

test('runUrl survives garbage responses', async () => {
  // button-name (an SVG icon without a title) has no deterministic fix, so it must go through the model
  const run = await runUrl({ url: fixtureUrl, llm: fakeLlm('button-name') });
  const label = run.jobs.find((j) => j.job.ruleId === 'button-name');
  assert.ok(label);
  assert.equal(label.status, 'needs_human');
  assert.equal(label.reason, 'all attempts rejected');
  assert.equal(label.attempts.length, 3);
  assert.ok(run.metrics.rejectedAttempts >= 3);
  assert.equal(run.metrics.remaining, 1);
  assert.equal(run.metrics.fixed + run.metrics.remaining, run.metrics.before);
});

test('computeMetrics keeps before === fixed + remaining', () => {
  const n = (ruleId: string, target: string, impact: ViolationNode['impact'] = 'serious'): ViolationNode => ({
    ruleId,
    impact,
    description: '',
    helpUrl: '',
    target,
    html: '',
    failureSummary: '',
  });
  const baseline = [n('image-alt', 'img.hero', 'critical'), n('label', '#email'), n('color-contrast', '.muted')];
  const final = [n('label', '#email'), n('link-name', 'a.new')];
  const jobs: JobResult[] = [
    {
      job: { id: 'image-alt-0', ruleId: 'image-alt', nodes: [baseline[0]] },
      status: 'review',
      attempts: [
        { n: 1, model: 'm', ms: 1, rejected: 'bad' },
        { n: 2, model: 'm', ms: 1 },
      ],
      accepted: { n: 2, model: 'm', ms: 1 },
    },
  ];
  const m = computeMetrics(baseline, final, jobs, 1234);
  assert.equal(m.before, 3);
  assert.equal(m.fixed, 2);
  assert.equal(m.remaining, 1);
  assert.equal(m.before, m.fixed + m.remaining);
  assert.equal(m.newViolations, 1);
  assert.equal(m.toReview, 2);
  assert.equal(m.rejectedAttempts, 1);
  assert.equal(m.byImpact.critical.before, 1);
  assert.equal(m.byImpact.serious.after, 2);
  assert.equal(m.ms, 1234);
});

test('pool respects concurrency', async () => {
  let inFlight = 0;
  let maxInFlight = 0;
  const items = [1, 2, 3, 4, 5, 6];
  const out = await pool(items, 2, async (x) => {
    inFlight++;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((r) => setTimeout(r, 20));
    inFlight--;
    return x * 2;
  });
  assert.equal(maxInFlight, 2);
  assert.deepEqual(out, [2, 4, 6, 8, 10, 12]);
});
