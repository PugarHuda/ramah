import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright';
import { startDashboard } from '../src/server.ts';
import type { RunJson } from '../src/types.ts';

const sample = JSON.parse(fs.readFileSync('test/fixtures/run.sample.json', 'utf8')) as RunJson;

test('replay UI shows metrics, job rows and review flags', async () => {
  const dash = await startDashboard({ port: 0 });
  const browser = await chromium.launch();
  try {
    dash.setRun(sample);
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    await page.goto(dash.url + '/?speed=50');
    await page.waitForFunction(() => {
      const el = document.querySelector('#after');
      const t = (el?.textContent ?? '').trim();
      return t.length > 0 && t !== '–';
    });

    const before = (await page.textContent('#before'))?.trim();
    const after = (await page.textContent('#after'))?.trim();
    assert.equal(before, String(sample.metrics.before));
    assert.equal(after, String(sample.metrics.remaining + sample.metrics.newViolations));

    const rows = await page.locator('.job').count();
    assert.equal(rows, sample.jobs.length);
    assert.ok((await page.locator('.job[data-status="review"]').count()) >= 1);

    // header numbers match metrics
    assert.equal((await page.textContent('#fixed'))?.trim(), String(sample.metrics.fixed));
    assert.equal((await page.textContent('#needs-human'))?.trim(), String(sample.metrics.remaining));
    assert.equal((await page.textContent('#rejected'))?.trim(), String(sample.metrics.rejectedAttempts));
    assert.equal((await page.textContent('#new'))?.trim(), String(sample.metrics.newViolations));

    // iframes are sandboxed without allow-scripts
    for (const id of ['#frame-before', '#frame-after']) {
      const sandbox = await page.getAttribute(id, 'sandbox');
      assert.ok(sandbox !== null && !sandbox.includes('allow-scripts'), `${id} must be sandboxed without allow-scripts`);
    }
  } finally {
    await browser.close();
    await dash.close();
  }
});

test('dashboard with several runs shows a labelled page picker and loads ?page=1', async () => {
  const { scanPage } = await import('../src/scan.ts');
  const second = structuredClone(sample);
  second.target = 'https://example.test/second.html';
  for (const e of second.events) if (e.type === 'scan') e.target = second.target;
  const dash = await startDashboard({ port: 0 });
  const browser = await chromium.launch();
  try {
    dash.setRuns([sample, second]);
    const page = await browser.newPage();
    await page.goto(dash.url + '/?speed=50&page=1');
    await page.waitForFunction(() => (document.querySelector('#target')?.textContent ?? '').includes('second.html'));
    assert.equal(await page.locator('#page-select option').count(), 2);
    assert.equal(await page.inputValue('#page-select'), '1');
    assert.deepEqual((await scanPage(page)).map((n) => n.ruleId), []);
  } finally {
    await browser.close();
    await dash.close();
  }
});

test('reviewer marks fixes correct/wrong and exports decisions.json', async () => {
  const { parseDecisions, precision } = await import('../src/decisions.ts');
  const { scanPage } = await import('../src/scan.ts');
  const dash = await startDashboard({ port: 0 });
  const browser = await chromium.launch();
  try {
    dash.setRun(sample);
    const page = await browser.newPage({ acceptDownloads: true });
    await page.goto(dash.url + '/?speed=50');
    await page.waitForFunction(() => {
      const t = (document.querySelector('#after')?.textContent ?? '').trim();
      return t.length > 0 && t !== '–';
    });
    const accepted = sample.jobs.filter((j) => j.accepted && (j.status === 'fixed' || j.status === 'review'));
    assert.ok(accepted.length >= 2);
    await page.locator(`.job[data-job="${accepted[0].job.id}"] .row`).click();
    await page.locator(`.job[data-job="${accepted[0].job.id}"] [data-verdict="accept"]`).click();
    await page.locator(`.job[data-job="${accepted[1].job.id}"] .row`).click();
    await page.locator(`.job[data-job="${accepted[1].job.id}"] [data-verdict="reject"]`).click();
    assert.equal(await page.locator(`.job[data-job="${accepted[1].job.id}"] [data-verdict="reject"]`).getAttribute('aria-pressed'), 'true');
    assert.equal((await page.textContent('#review-count'))?.trim(), '2');
    assert.deepEqual((await scanPage(page)).map((n) => `${n.ruleId} ${n.target}`), []);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#export-review')]);
    const d = parseDecisions(fs.readFileSync(await dl.path(), 'utf8'));
    assert.equal(d.target, sample.target);
    assert.equal(d.decisions[accepted[0].job.id].verdict, 'accept');
    assert.equal(d.decisions[accepted[1].job.id].ruleId, accepted[1].job.ruleId);
    assert.equal(precision([d]).overall.precision, 0.5);
  } finally {
    await browser.close();
    await dash.close();
  }
});

test('replay imports a decisions.json from another reviewer', async () => {
  const os = await import('node:os');
  const path = await import('node:path');
  const dash = await startDashboard({ port: 0 });
  const browser = await chromium.launch();
  try {
    dash.setRun(sample);
    const page = await browser.newPage();
    await page.goto(dash.url + '/?speed=50');
    await page.waitForFunction(() => !(document.querySelector('#import-review-label') as HTMLElement).hidden);
    const accepted = sample.jobs.find((j) => j.accepted && (j.status === 'fixed' || j.status === 'review'))!;
    await page.waitForFunction((id) => !!document.querySelector(`.job[data-job="${id}"]`), accepted.job.id);
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ramah-imp-')), 'decisions.json');
    fs.writeFileSync(file, JSON.stringify({ version: 1, target: sample.target, startedAt: sample.startedAt, decisions: { [accepted.job.id]: { verdict: 'reject', ruleId: accepted.job.ruleId, model: 'm' } } }));
    await page.setInputFiles('#import-review', file);
    await page.waitForFunction(() => (document.querySelector('#review-count')?.textContent ?? '') === '1');
    await page.locator(`.job[data-job="${accepted.job.id}"] .row`).click();
    assert.equal(await page.locator(`.job[data-job="${accepted.job.id}"] [data-verdict="reject"]`).getAttribute('aria-pressed'), 'true');
  } finally {
    await browser.close();
    await dash.close();
  }
});

test('bulk review marks every shown fix and respects the status filter', async () => {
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
    const reviewable = sample.jobs.filter((j) => j.accepted && (j.status === 'fixed' || j.status === 'review'));
    const reviewOnly = reviewable.filter((j) => j.status === 'review').length;
    await page.selectOption('#status-filter', 'review');
    await page.click('#reject-all');
    assert.equal((await page.textContent('#review-count'))?.trim(), String(reviewOnly));
    await page.selectOption('#status-filter', '');
    await page.click('#accept-all');
    assert.equal((await page.textContent('#review-count'))?.trim(), String(reviewable.length));
  } finally {
    await browser.close();
    await dash.close();
  }
});
