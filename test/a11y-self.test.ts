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
