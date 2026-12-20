import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { scanPage, normalizeAxe } from '../src/scan.ts';

test('scanPage finds the fixture\'s known violations', async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(pathToFileURL('test/fixtures/broken.html').href);
    const nodes = await scanPage(page);

    const rules = new Set(nodes.map((n) => n.ruleId));
    for (const rule of ['html-has-lang', 'image-alt', 'link-name', 'button-name', 'label', 'color-contrast']) {
      assert.ok(rules.has(rule), `expected rule ${rule} in ${[...rules].join(', ')}`);
    }

    const imageAlt = nodes.filter((n) => n.ruleId === 'image-alt');
    assert.equal(imageAlt.length, 2);

    for (const n of nodes) {
      assert.ok(n.target.length > 0, `empty target for ${n.ruleId}`);
      assert.ok(n.html.length > 0, `empty html for ${n.ruleId}`);
    }

    const contrast = nodes.find((n) => n.ruleId === 'color-contrast');
    assert.ok(contrast);
    assert.equal(contrast.data?.fgColor, '#999999');
    assert.equal(contrast.data?.expectedContrastRatio, '4.5:1');
  } finally {
    await browser.close();
  }
});

test('normalize keeps nested targets fixable as "a >>> b" chains', () => {
  const results = {
    violations: [
      {
        id: 'image-alt',
        impact: 'critical',
        description: 'Ensures <img> elements have alternate text',
        helpUrl: 'https://dequeuniversity.com/rules/axe/4.10/image-alt',
        nodes: [
          {
            target: [['#host', '#inner']],
            html: '<img src="x.png">',
            failureSummary: 'Fix any of the following: Element does not have an alt attribute',
            any: [],
          },
        ],
      },
    ],
  } as any;

  const nodes = normalizeAxe(results);
  assert.equal(nodes.length, 1);
  assert.equal(nodes[0].target, '#host >>> #inner');
  assert.equal(nodes[0].unsupported, undefined);
});
