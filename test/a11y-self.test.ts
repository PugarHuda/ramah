import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';
import { startDashboard } from '../src/server.ts';
import { scanPage } from '../src/scan.ts';
import type { RunJson } from '../src/types.ts';

// Ramah audits its own dashboard: an accessibility tool whose UI fails WCAG is not credible.
test('dashboard passes axe WCAG A/AA after replay, with a row open and the diff tab selected', async () => {
  const sample = JSON.parse(fs.readFileSync('test/fixtures/run.sample.json', 'utf8')) as RunJson;
  // include the cost and keyboard receipt so its colours are checked too
  sample.usage = { calls: 5, cachedCalls: 1, tokensIn: 1200, tokensOut: 300, byModel: { 'accounts/fireworks/models/x': { calls: 5, tokensIn: 1200, tokensOut: 300 } } };
  sample.keyboard = { before: { stops: 6, unnamed: 2, unnamedExamples: [] }, after: { stops: 6, unnamed: 0, unnamedExamples: [] } };
  const dash = await startDashboard({ port: 0 });
  const browser = await chromium.launch();
  try {
    dash.setRun(sample);
    const page = await browser.newPage();
    await page.goto(dash.url + '/?speed=50');
    await page.waitForFunction(() => {
      const t = (document.querySelector('#after')?.textContent ?? '').trim();
      return t.length > 0 && t !== '–';
    });
    // keyboard: rows and tabs must be reachable and operable without a mouse
    await page.locator('.job .row').first().focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('.job.open').count(), 1, 'Enter on a row expands it');
    assert.equal(await page.locator('.job .row').first().getAttribute('aria-expanded'), 'true');
    await page.locator('[data-tab="diff"]').focus();
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('[data-tab="diff"]').getAttribute('aria-selected'), 'true');

    assert.match((await page.textContent('#receipt')) ?? '', /unnamed tab stops 2 → 0 of 6/);
    const nodes = await scanPage(page);
    assert.deepEqual(
      nodes.map((n) => `${n.ruleId} ${n.target}`),
      [],
      'dashboard has axe violations',
    );
  } finally {
    await browser.close();
    await dash.close();
  }
});

test('client report is itself WCAG A/AA clean and the Markdown summary has the table', async () => {
  const { reportHtml, reportMarkdown } = await import('../src/report.ts');
  const sample = JSON.parse(fs.readFileSync('test/fixtures/run.sample.json', 'utf8')) as RunJson;
  sample.keyboard = { before: { stops: 6, unnamed: 2, unnamedExamples: [] }, after: { stops: 6, unnamed: 0, unnamedExamples: [] } };
  const html = reportHtml([sample], 'Sunrise <Bakery>');
  assert.match(html, /Sunrise &lt;Bakery&gt;/);
  assert.match(html, /2 → 0/);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(html);
    const nodes = await scanPage(page);
    assert.deepEqual(nodes.map((n) => `${n.ruleId} ${n.target}`), [], 'report has axe violations');
  } finally {
    await browser.close();
  }
  const md = reportMarkdown([sample]);
  assert.match(md, /\| page \| before \| after \|/);
  assert.match(md, new RegExp(`\\*\\*${sample.metrics.before} → ${sample.metrics.remaining + sample.metrics.newViolations}\\*\\*`));
  assert.match(md, /2 → 0 \(of 6\)/);
});

test('dashboard receipt does not render HTML from a crafted run.json', async () => {
  const sample = JSON.parse(fs.readFileSync('test/fixtures/run.sample.json', 'utf8')) as any;
  sample.usage = { calls: '<img src=x onerror=alert(1)>', cachedCalls: 0, tokensIn: 1, tokensOut: 1, byModel: { '<b id="pwn">m</b>': { calls: 1, tokensIn: 1, tokensOut: 1 } } };
  sample.keyboard = { before: { stops: '<i id="pwn2">', unnamed: 1, unnamedExamples: [] }, after: { stops: 1, unnamed: 0, unnamedExamples: [] } };
  const dash = await startDashboard({ port: 0 });
  const browser = await chromium.launch();
  try {
    dash.setRun(sample);
    const page = await browser.newPage();
    await page.goto(dash.url + '/?speed=50');
    await page.waitForFunction(() => !(document.querySelector('#receipt') as HTMLElement).hidden);
    assert.equal(await page.locator('#receipt img, #pwn, #pwn2').count(), 0);
    assert.match((await page.textContent('#receipt')) ?? '', /<b id="pwn">m<\/b>/);
  } finally {
    await browser.close();
    await dash.close();
  }
});
