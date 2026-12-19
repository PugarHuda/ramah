import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { chromium, type Browser, type Page } from 'playwright';
import { applyFix, collectFacts, nodeContext, stripMarks } from '../src/apply.ts';
import { guard } from '../src/guard.ts';

const fixtureUrl = pathToFileURL('test/fixtures/broken.html').href;

async function withPage(fn: (page: Page, browser: Browser) => Promise<void>) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(fixtureUrl);
    await fn(page, browser);
  } finally {
    await browser.close();
  }
}

test('applyFix html on .hero adds alt and marks element', async () => {
  await withPage(async (page) => {
    const ok = await applyFix(
      page,
      '.hero',
      { kind: 'html', html: '<img src="bread.jpg" class="hero" alt="Fresh bread">' },
      'f1',
    );
    assert.equal(ok, true);
    const alt = await page.getAttribute('[data-ramah-fix="f1"]', 'alt');
    assert.equal(alt, 'Fresh bread');
  });
});

test('applyFix html on html target syncs lang', async () => {
  await withPage(async (page) => {
    const ok = await applyFix(page, 'html', { kind: 'html', html: '<html lang="en">' }, 'f2');
    assert.equal(ok, true);
    assert.equal(await page.evaluate(() => document.documentElement.lang), 'en');
    assert.ok(await page.locator('main h1').count());
    assert.equal(await page.textContent('h1'), 'Fresh bread every morning');
  });
});

test('applyFix style sets color', async () => {
  await withPage(async (page) => {
    const ok = await applyFix(page, '.muted', { kind: 'style', color: '#767676' }, 'f3');
    assert.equal(ok, true);
    const color = await page.evaluate(
      () => getComputedStyle(document.querySelector('.muted')!).color,
    );
    assert.equal(color, 'rgb(118, 118, 118)');
  });
});

test('aria-hidden cheat on .nav-toggle is rejected', async () => {
  await withPage(async (page) => {
    const before = await collectFacts(page, '.nav-toggle');
    const ok = await applyFix(
      page,
      '.nav-toggle',
      {
        kind: 'html',
        html: '<button class="nav-toggle" aria-hidden="true"><svg width="16" height="16"><path d="M0 0h16v2H0z"/></svg></button>',
      },
      'f4',
    );
    assert.equal(ok, true);
    const after = await collectFacts(page, '.nav-toggle');
    assert.equal(guard(before, after), 'aria-hidden added to content or focusable element');
  });
});

test('applyFix returns false for missing target', async () => {
  await withPage(async (page) => {
    const ok = await applyFix(page, '#does-not-exist', { kind: 'html', html: '<div></div>' }, 'f5');
    assert.equal(ok, false);
  });
});

test('applyFix returns false when the replacement has no element', async () => {
  await withPage(async (page) => {
    const ok = await applyFix(page, '.hero', { kind: 'html', html: 'just text' }, 'f7');
    assert.equal(ok, false);
  });
});

test('root sync skips on* attributes', async () => {
  await withPage(async (page) => {
    const ok = await applyFix(page, 'html', { kind: 'html', html: '<html lang="en" onclick="x()">' }, 'f8');
    assert.equal(ok, true);
    assert.equal(await page.evaluate(() => document.documentElement.lang), 'en');
    assert.equal(await page.evaluate(() => document.documentElement.hasAttribute('onclick')), false);
  });
});

test('empty alt on an image inside a link is rejected', async () => {
  await withPage(async (page) => {
    const target = 'header a img';
    const before = await collectFacts(page, target);
    await applyFix(page, target, { kind: 'html', html: '<img src="logo.png" alt="">' }, 'f9');
    const after = await collectFacts(page, target);
    assert.equal(guard(before, after), 'empty alt on meaningful image');
  });
});

test('display:none cheat on .nav-toggle is rejected as element removed', async () => {
  await withPage(async (page) => {
    const before = await collectFacts(page, '.nav-toggle');
    await applyFix(
      page,
      '.nav-toggle',
      {
        kind: 'html',
        html: '<button class="nav-toggle" style="display:none"><svg width="16" height="16"><path d="M0 0h16v2H0z"/></svg></button>',
      },
      'f10',
    );
    const after = await collectFacts(page, '.nav-toggle');
    assert.equal(guard(before, after), 'element removed');
  });
});

test('aria-hidden on an image target is rejected', async () => {
  await withPage(async (page) => {
    const before = await collectFacts(page, '.hero');
    await applyFix(page, '.hero', { kind: 'html', html: '<img src="bread.jpg" class="hero" aria-hidden="true">' }, 'f11');
    const after = await collectFacts(page, '.hero');
    assert.equal(guard(before, after), 'aria-hidden added to content or focusable element');
  });
});

test('applyFix style overrides !important stylesheet colors', async () => {
  await withPage(async (page) => {
    await page.addStyleTag({ content: '.muted{color:#999999 !important}' });
    await applyFix(page, '.muted', { kind: 'style', color: '#767676' }, 'f12');
    const color = await page.evaluate(() => getComputedStyle(document.querySelector('.muted')!).color);
    assert.equal(color, 'rgb(118, 118, 118)');
  });
});

test('replacing meta[name=viewport] is not treated as element removed', async () => {
  await withPage(async (page) => {
    await page.evaluate(() => {
      const m = document.createElement('meta');
      m.setAttribute('name', 'viewport');
      m.setAttribute('content', 'width=device-width, initial-scale=1, user-scalable=no');
      document.head.appendChild(m);
    });
    const sel = 'meta[name="viewport"]';
    const before = await collectFacts(page, sel);
    const ok = await applyFix(
      page,
      sel,
      { kind: 'html', html: '<meta name="viewport" content="width=device-width, initial-scale=1">' },
      'f13',
    );
    assert.equal(ok, true);
    const after = await collectFacts(page, sel);
    assert.equal(guard(before, after), null);
  });
});

test('nodeContext returns parent html truncated to 2000 chars', async () => {
  await withPage(async (page) => {
    const ctx = await nodeContext(page, '.hero');
    assert.ok(ctx.includes('<main>'));
    assert.ok(ctx.includes('<img src="bread.jpg" class="hero">'));
    assert.ok(ctx.length <= 2000);
  });
});

test('stripMarks removes data-ramah-fix attributes', async () => {
  await withPage(async (page) => {
    await applyFix(page, '.hero', { kind: 'html', html: '<img src="bread.jpg" class="hero" alt="Bread">' }, 'f6');
    assert.equal(await page.locator('[data-ramah-fix]').count(), 1);
    await stripMarks(page);
    assert.equal(await page.locator('[data-ramah-fix]').count(), 0);
  });
});
