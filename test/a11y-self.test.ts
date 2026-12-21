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

test('badge and history: badge reflects totals, report shows the trend table', async () => {
  const { badgeSvg, reportHtml, appendHistory } = await import('../src/report.ts');
  const os = await import('node:os');
  const path = await import('node:path');
  const sample = JSON.parse(fs.readFileSync('test/fixtures/run.sample.json', 'utf8')) as RunJson;
  const svg = badgeSvg([sample]);
  assert.match(svg, new RegExp(`${sample.metrics.before} → ${sample.metrics.remaining + sample.metrics.newViolations}`));
  assert.match(svg, /role="img"/);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ramah-hist-')), 'history.json');
  appendHistory(file, [sample]);
  const later = { ...sample, startedAt: '2026-12-27T06:00:00.000Z' };
  const points = appendHistory(file, [later]);
  assert.equal(points.length, 2);
  assert.equal(appendHistory(file, [later]).length, 2, 'same target + date replaces');
  const html = reportHtml([later], 'Report', points);
  assert.match(html, /History/);
  assert.match(html, /2026-12-27/);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(html);
    assert.deepEqual((await scanPage(page)).map((n) => n.ruleId), []);
  } finally {
    await browser.close();
  }
});

test('Indonesian report: lang="id", translated labels, still axe-clean', async () => {
  const { reportHtml } = await import('../src/report.ts');
  const sample = JSON.parse(fs.readFileSync('test/fixtures/run.sample.json', 'utf8')) as RunJson;
  const html = reportHtml([sample], undefined, [], 'id');
  assert.match(html, /<html lang="id">/);
  assert.match(html, /Laporan aksesibilitas/);
  assert.match(html, /bukan sertifikat kepatuhan/);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(html);
    assert.deepEqual((await scanPage(page)).map((n) => n.ruleId), []);
  } finally {
    await browser.close();
  }
});

test('presentation slide deck is axe-clean on every slide and navigates by keyboard', async () => {
  const { pathToFileURL } = await import('node:url');
  const path = await import('node:path');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.goto(pathToFileURL(path.resolve('docs/slides/index.html')).href);
    const total = await page.locator('.slide').count();
    assert.equal(total, 18);
    // every slide carries its own clip and the narration for the presenter window
    assert.equal(await page.locator('.slide > video.clip').count(), total);
    assert.equal(await page.locator('.slide > aside.notes').count(), total);
    for (let i = 1; i <= total; i++) {
      assert.equal(await page.locator('#count').textContent(), `${i} / ${total}`);
      const clip = await page.locator('.slide.active > video.clip').getAttribute('src');
      assert.match(clip ?? '', /^clips\/[a-z-]+\.mp4$/, `slide ${i} loads its own clip`);
      const nodes = await scanPage(page);
      assert.deepEqual(nodes.map((n) => `${n.ruleId} ${n.target}`), [], `slide ${i} has axe violations`);
      if (i < total) await page.keyboard.press('ArrowRight');
      if (i === 1) assert.match((await page.textContent('#live')) ?? '', /^Slide 2 of 18: /, 'slide change is announced');
    }
    // text view (T) hides the clips and shows the live HTML slides, also axe-clean
    await page.keyboard.press('t');
    assert.equal(await page.locator('body.text-mode').count(), 1);
    assert.deepEqual((await scanPage(page)).map((n) => `${n.ruleId} ${n.target}`), [], 'text view has axe violations');
    // presenter notes view renders the current slide's narration
    const notes = await browser.newPage({ viewport: { width: 1100, height: 760 } });
    await notes.goto(pathToFileURL(path.resolve('docs/slides/index.html')).href + '?notes#17');
    assert.match((await notes.textContent('#nSay')) ?? '', /My favorite feature about Fireworks Nexus is/);
    assert.match((await notes.textContent('#nPace')) ?? '', /^ENGLISH · about \d+ s on this slide · target \d+:\d\d by the end/, 'pacing hint shown');
    // L switches the narration to Bahasa Indonesia (and back)
    await notes.keyboard.press('l');
    assert.match((await notes.textContent('#nSay')) ?? '', /satu endpoint, Auto: model terbuka cepat/, 'Indonesian narration shown');
    assert.match((await notes.textContent('#nPace')) ?? '', /^BAHASA INDONESIA · /);
    await notes.keyboard.press('l');
    assert.match((await notes.textContent('#nSay')) ?? '', /^My favorite feature about Fireworks Nexus is one endpoint/, 'back to English');
    assert.deepEqual((await scanPage(notes)).map((n) => `${n.ruleId} ${n.target}`), [], 'notes view has axe violations');
  } finally {
    await browser.close();
  }
});

test('presentation play controls: P pauses with a centred Play, clicking the video toggles, clip end docks the Play button', async () => {
  const { pathToFileURL } = await import('node:url');
  const path = await import('node:path');
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.goto(pathToFileURL(path.resolve('docs/slides/index.html')).href + '#2');
    const vid = '.slide.active video.clip';
    const state = () =>
      page.evaluate(() => {
        const v = document.querySelector('.slide.active video.clip') as HTMLVideoElement;
        const b = document.getElementById('bigplay')!;
        return { play: document.getElementById('play')!.textContent, big: b.classList.contains('show'), corner: b.classList.contains('corner'), paused: v.paused, noClip: document.querySelector('.slide.active')!.classList.contains('no-clip') };
      });
    await page.waitForFunction((sel) => !(document.querySelector(sel) as HTMLVideoElement).paused, vid, { timeout: 8000 });
    await page.keyboard.press('p');
    let s = await state();
    assert.equal(s.play, '▶ Play');
    assert.equal(s.paused, true, 'P pauses the clip');
    assert.equal(s.big, true, 'paused clip shows the Play button');
    assert.equal(s.corner, false, 'Play sits over the video, not in the corner');
    await page.locator('#bigplay').click();
    await page.waitForFunction((sel) => !(document.querySelector(sel) as HTMLVideoElement).paused, vid);
    await page.locator(vid).click({ position: { x: 200, y: 200 } });
    await page.waitForFunction((sel) => (document.querySelector(sel) as HTMLVideoElement).paused, vid);
    s = await state();
    assert.equal(s.big, true, 'clicking the video pauses and shows Play');
    await page.locator('#bigplay').click();
    await page.waitForFunction((sel) => !(document.querySelector(sel) as HTMLVideoElement).paused, vid);
    await page.evaluate((sel) => { const v = document.querySelector(sel) as HTMLVideoElement; v.currentTime = Math.max(0, v.duration - 0.3); }, vid);
    await page.waitForFunction(() => document.querySelector('.slide.active')!.classList.contains('no-clip'), undefined, { timeout: 10000 });
    s = await state();
    assert.equal(s.corner, true, 'ended clip hands over to the HTML slide and docks Play in the corner');
    assert.equal(s.play, '▶ Play');
    await page.locator('#bigplay').click();
    await page.waitForFunction((sel) => !(document.querySelector(sel) as HTMLVideoElement).paused, vid);
    s = await state();
    assert.equal(s.noClip, false);
    assert.equal(s.big, false);
  } finally {
    await browser.close();
  }
});

test('presentation blocked autoplay (laptop power saver / strict browser): HTML slide shows with a centred Play, one click plays the clip', async () => {
  const { pathToFileURL } = await import('node:url');
  const path = await import('node:path');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    // first play() rejects like NotAllowedError, the way browsers block autoplay on battery saver
    await page.addInitScript(() => {
      const orig = HTMLMediaElement.prototype.play;
      let rejectNext = true;
      HTMLMediaElement.prototype.play = function () {
        if (rejectNext) { rejectNext = false; return Promise.reject(new DOMException('blocked', 'NotAllowedError')); }
        return orig.call(this);
      };
    });
    await page.goto(pathToFileURL(path.resolve('docs/slides/index.html')).href + '#2');
    await page.waitForFunction(() => document.querySelector('.slide.active')!.classList.contains('no-clip'), undefined, { timeout: 8000 });
    const s = await page.evaluate(() => {
      const b = document.getElementById('bigplay')!;
      const r = b.getBoundingClientRect();
      return { show: b.classList.contains('show'), corner: b.classList.contains('corner'), cx: Math.round(r.left + r.width / 2), cy: Math.round(r.top + r.height / 2) };
    });
    assert.equal(s.show, true, 'Play button is shown when autoplay is blocked');
    assert.equal(s.corner, false, 'blocked autoplay keeps the Play button centred over the slide, not in the corner');
    assert.ok(Math.abs(s.cx - 640) < 8 && Math.abs(s.cy - 360) < 8, 'Play is centred');
    await page.locator('#bigplay').click();
    await page.waitForFunction(() => !(document.querySelector('.slide.active video.clip') as HTMLVideoElement).paused, undefined, { timeout: 8000 });
    assert.equal(await page.locator('.slide.active.no-clip').count(), 0, 'clip plays after the click');
  } finally {
    await browser.close();
  }
});
