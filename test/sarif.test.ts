import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sarifJson } from '../src/report.ts';
import type { RunJson } from '../src/types.ts';

test('sarifJson maps remaining violations to SARIF 2.1.0 results with severity levels', () => {
  const run = {
    version: 1,
    mode: 'url',
    target: 'https://example.test/',
    startedAt: '2026-12-20T00:00:00.000Z',
    events: [],
    jobs: [],
    metrics: {},
    beforeHtml: '',
    afterHtml: '',
    finalNodes: [
      { ruleId: 'image-alt', impact: 'critical', description: 'Images need alt', helpUrl: 'https://x', target: 'img', html: '<img>', failureSummary: 'add alt' },
      { ruleId: 'color-contrast', impact: 'serious', description: 'Contrast', helpUrl: 'https://y', target: 'p', html: '<p>', failureSummary: 'darken' },
      { ruleId: 'region', impact: 'moderate', description: 'Landmarks', helpUrl: 'https://z', target: 'body', html: '<body>', failureSummary: 'add main' },
    ],
  } as unknown as RunJson;
  const s = JSON.parse(sarifJson([run]));
  assert.equal(s.version, '2.1.0');
  const r = s.runs[0];
  assert.equal(r.tool.driver.name, 'Ramah');
  assert.equal(r.tool.driver.rules.length, 3);
  assert.equal(r.results.length, 3);
  assert.equal(r.results[0].ruleId, 'image-alt');
  assert.equal(r.results[0].level, 'error');
  assert.equal(r.results[2].level, 'warning');
  assert.equal(r.results[0].locations[0].physicalLocation.artifactLocation.uri, 'https://example.test/');
  assert.ok(r.results[0].fingerprints.ramahTarget.includes('image-alt'));
});
