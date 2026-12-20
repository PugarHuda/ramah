import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { scanPage, scanIncompleteContrast } from '../src/scan.ts';
import { applyFix, collectFacts, nodeContext } from '../src/apply.ts';
import { flatTarget, pierceLocator, chainLocator } from '../src/pierce.ts';
import { elementImage } from '../src/vision.ts';

test('flatTarget serializes nested chains', () => {
  assert.equal(flatTarget(['#host', 'a[href="#x"]']), '#host >>> a[href="#x"]');
  assert.equal(flatTarget([['#fr', '#inner'], 'button']), '#fr >>> #inner >>> button');
  assert.equal(flatTarget(['img[alt=""]']), 'img[alt=""]');
});

// file:// iframes are cross-origin (null origin), so serve the fixtures over HTTP
async function serveFixtures(): Promise<{ base: string; close: () => void }> {
  const dir = path.resolve('test/fixtures');
  const srv = http.createServer((req, res) => {
    const rel = decodeURIComponent((req.url ?? '/').split('?')[0]).replace(/^\/+/, '');
    const file = path.join(dir, rel);
    if (!file.startsWith(dir) || !fs.existsSync(file)) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-type': file.endsWith('.png') ? 'image/png' : 'text/html' });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  return { base: `http://127.0.0.1:${(srv.address() as any).port}/`, close: () => srv.close() };
}

test('scanPage sees violations inside shadow DOM and a same-origin iframe, and applyFix fixes them', async () => {
  const { base, close } = await serveFixtures();
  const srv = { close };

  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(base + 'pierce.html');
    await page.waitForTimeout(400); // shadow root + iframe content

    const nodes = await scanPage(page);
    const rules = new Set(nodes.map((n) => n.ruleId));
    assert.ok(rules.has('link-name'), `link-name in shadow DOM, got ${[...rules].join(', ')}`);
    assert.ok(rules.has('image-alt'), `image-alt in shadow DOM, got ${[...rules].join(', ')}`);
    assert.ok(rules.has('button-name'), `button-name in iframe, got ${[...rules].join(', ')}`);

    const link = nodes.find((n) => n.ruleId === 'link-name')!;
    assert.ok(link.target.includes(' >>> '), `nested target serialized: ${link.target}`);
    const button = nodes.find((n) => n.ruleId === 'button-name')!;
    assert.ok(button.target.startsWith('#fr >>> '), `iframe target serialized: ${button.target}`);

    // undecided contrast (--incomplete) is found inside the iframe too
    const incomplete = await scanIncompleteContrast(page);
    assert.ok(
      incomplete.some((n) => n.target.startsWith('#fr >>> ')),
      `incomplete contrast in iframe, got ${incomplete.map((n) => n.target).join(', ')}`,
    );

    // facts, context and locator resolve through the chain
    const facts = await collectFacts(page, link.target);
    assert.ok(facts.exists, 'facts resolve inside shadow DOM');
    assert.ok((await nodeContext(page, button.target)).length > 0, 'context resolves inside iframe');
    assert.ok(await pierceLocator(page, link.target).isVisible(), 'locator pierces shadow DOM');
    assert.equal(await (await chainLocator(page, button.target)).count(), 1, 'chainLocator crosses the iframe');
    const shot = await elementImage(page, button.target);
    assert.ok(shot?.startsWith('data:image/png;base64,'), 'vision can screenshot an element inside an iframe');

    // fix both, then a fresh scan proves the rules are gone
    assert.ok(await applyFix(page, link.target, { kind: 'html', html: '<a href="#x" aria-label="Bakery logo"><img src="framework/photo.png" height="20" alt=""></a>' }, 'p1'));
    assert.ok(await applyFix(page, button.target, { kind: 'html', html: '<button aria-label="Close">Close</button>' }, 'p2'));

    const after = await scanPage(page);
    const afterRules = new Set(after.map((n) => n.ruleId));
    assert.ok(!afterRules.has('link-name'), `link-name fixed, left: ${[...afterRules].join(', ')}`);
    assert.ok(!afterRules.has('button-name'), `button-name fixed, left: ${[...afterRules].join(', ')}`);
  } finally {
    await browser.close();
    srv.close();
  }
});

test('an iframe inside an open shadow root is scanned and fixed through the "#host >>> iframe >>> inner" chain', async () => {
  const { base, close } = await serveFixtures();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(base + 'pierce-shadow-frame.html');
    await page.waitForTimeout(500);

    const nodes = await scanPage(page);
    const button = nodes.find((n) => n.ruleId === 'button-name');
    assert.ok(button, `button-name inside the shadow-root iframe, got ${nodes.map((n) => n.ruleId).join(', ')}`);
    assert.equal(button.target, '#shost >>> iframe >>> button');
    const incomplete = await scanIncompleteContrast(page);
    assert.ok(incomplete.some((n) => n.target.startsWith('#shost >>> iframe >>> ')), 'incomplete contrast found too');

    const facts = await collectFacts(page, button.target);
    assert.ok(facts.exists, 'facts resolve through shadow root into the iframe');
    assert.ok(await applyFix(page, button.target, { kind: 'html', html: '<button aria-label="Close">Close</button>' }, 'p3'));

    const after = await scanPage(page);
    assert.ok(!after.some((n) => n.ruleId === 'button-name'), `button-name fixed, left: ${after.map((n) => n.ruleId).join(', ')}`);
  } finally {
    await browser.close();
    close();
  }
});
