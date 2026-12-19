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
