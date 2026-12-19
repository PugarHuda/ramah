import { test } from 'node:test';
import assert from 'node:assert/strict';
import { groupJobs } from '../src/group.ts';
import type { Impact, ViolationNode } from '../src/types.ts';

function node(ruleId: string, html: string, impact: Impact = 'serious', target = ''): ViolationNode {
  return {
    ruleId,
    impact,
    description: ruleId,
    helpUrl: '',
    target: target || `#${ruleId}`,
    html,
    failureSummary: '',
  };
}

test('groupJobs merges same rule + identical html', () => {
  const nodes = [
    node('image-alt', '<img src="a.png">'),
    node('image-alt', '<img src="a.png">'),
    node('label', '<input id="email">'),
  ];
  const { jobs, overLimit, unsupported } = groupJobs(nodes);
  assert.equal(jobs.length, 2);
  const imageJob = jobs.find((j) => j.ruleId === 'image-alt');
  assert.ok(imageJob);
  assert.equal(imageJob.nodes.length, 2);
  assert.equal(overLimit.length, 0);
  assert.equal(unsupported.length, 0);
});

test('groupJobs sorts by impact and enforces maxJobs', () => {
  const nodes = [
    node('r-minor', '<i>', 'minor'),
    node('r-critical', '<c>', 'critical'),
    node('r-moderate', '<m>', 'moderate'),
    node('r-serious', '<s>', 'serious'),
    node('r-serious-2', '<s2>', 'serious'),
  ];
  const { jobs, overLimit } = groupJobs(nodes, 2);
  assert.equal(jobs.length, 2);
  assert.deepEqual(
    jobs.map((j) => j.ruleId),
    ['r-critical', 'r-serious'],
  );
  assert.equal(overLimit.length, 3);
});

test('groupJobs separates unsupported nodes', () => {
  const bad = node('image-alt', '<img>');
  bad.unsupported = 'inside iframe or shadow DOM';
  bad.target = '';
  const { jobs, unsupported } = groupJobs([bad, node('label', '<input>')]);
  assert.equal(unsupported.length, 1);
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].ruleId, 'label');
});

test('job ids are stable and unique', () => {
  const nodes = [
    node('image-alt', '<img src="a.png">'),
    node('image-alt', '<img src="b.png">'),
    node('label', '<input>'),
  ];
  const a = groupJobs(nodes);
  const b = groupJobs(nodes);
  assert.deepEqual(
    a.jobs.map((j) => j.id),
    b.jobs.map((j) => j.id),
  );
  const ids = a.jobs.map((j) => j.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const j of a.jobs) assert.match(j.id, new RegExp(`^${j.ruleId}-\\d+$`));
});
