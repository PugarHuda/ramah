import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { runUrl, sameOriginPages, remainingAtOrAbove, ruleFilter, scanOnly, parseSitemap } from '../src/run.ts';
import { cachedLlm, msgText, type Llm } from '../src/llm.ts';
import { groupJobs } from '../src/group.ts';
import type { Metrics, ViolationNode } from '../src/types.ts';

const headUrl = pathToFileURL('test/fixtures/head.html').href;

function proposal(html: string): string {
  return JSON.stringify({ replacement_html: html, explanation: 'fix', confidence: 'high', needs_human_reason: null });
}

const altLlm = (opts: { rejectImages?: boolean; calls?: string[] } = {}): Llm => async (messages) => {
  const user = [...messages].reverse().find((m) => m.role === 'user')!;
  const hasImage = Array.isArray(user.content);
  opts.calls?.push(hasImage ? 'image' : 'text');
  if (hasImage && opts.rejectImages) throw new Error('model does not support images');
  const html = msgText(user).match(/Element HTML: (.*)/)?.[1] ?? '';
  return { text: proposal(html.replace('<img ', '<img alt="Tan square" ')), model: 'fake' };
};

test('sameOriginPages keeps the start page first, dedupes hashes and index.html, drops assets and other origins', () => {
  const pages = sameOriginPages(
    'https://a.test/index.html',
    ['https://a.test/', 'https://a.test/b.html#top', 'https://a.test/b.html', 'https://b.test/', 'https://a.test/logo.png', 'mailto:x@a.test', 'https://a.test/c'],
    10,
  );
  assert.deepEqual(pages, ['https://a.test/', 'https://a.test/b.html', 'https://a.test/c']);
  assert.equal(sameOriginPages('https://a.test/', ['https://a.test/b', 'https://a.test/c'], 2).length, 2);
  // file: URLs all share origin "null": only HTML files in the start folder are followed
  assert.deepEqual(
    sameOriginPages('file:///site/index.html', ['file:///site/about.html', 'file:///etc/passwd', 'file:///other/x.html', 'file:///site/notes.txt', 'https://a.test/'], 10),
    ['file:///site/', 'file:///site/about.html'],
  );
});

test('remainingAtOrAbove counts the final scan at and above a level', () => {
  const m = {
    byImpact: { critical: { before: 1, after: 1 }, serious: { before: 3, after: 2 }, moderate: { before: 1, after: 0 }, minor: { before: 4, after: 4 } },
  } as unknown as Metrics;
  assert.equal(remainingAtOrAbove(m, 'critical'), 1);
  assert.equal(remainingAtOrAbove(m, 'serious'), 3);
  assert.equal(remainingAtOrAbove(m, 'moderate'), 3);
  assert.equal(remainingAtOrAbove(m, 'minor'), 7);
});

test('ruleFilter keeps everything without --only', () => {
  const n = { ruleId: 'label' } as ViolationNode;
  assert.equal(ruleFilter()(n), true);
  assert.equal(ruleFilter(['image-alt'])(n), false);
  assert.equal(ruleFilter(['label', 'image-alt'])(n), true);
});

test('groupJobs splits identical contrast HTML that sits on different colours', () => {
  const base = { ruleId: 'color-contrast', impact: 'serious', description: '', helpUrl: '', html: '<p class="m">x</p>', failureSummary: '' } as const;
  const nodes: ViolationNode[] = [
    { ...base, target: '#a', data: { fgColor: '#999999', bgColor: '#ffffff', expectedContrastRatio: '4.5:1' } },
    { ...base, target: '#b', data: { fgColor: '#999999', bgColor: '#ffffff', expectedContrastRatio: '4.5:1' } },
    { ...base, target: '#c', data: { fgColor: '#999999', bgColor: '#eeeeee', expectedContrastRatio: '4.5:1' } },
  ];
  const { jobs } = groupJobs(nodes);
  assert.deepEqual(jobs.map((j) => j.nodes.length).sort(), [1, 2]);
});

test('cachedLlm returns the stored answer and marks the receipt as cached', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ramah-cache-'));
  let calls = 0;
  const llm = cachedLlm(async () => ({ text: `answer ${++calls}`, model: 'm1' }), dir);
  const msgs = [{ role: 'user' as const, content: 'hi' }];
  assert.deepEqual(await llm(msgs), { text: 'answer 1', model: 'm1' });
  assert.deepEqual(await llm(msgs), { text: 'answer 1', model: 'm1 (cached)', cached: true });
  assert.deepEqual(await llm([{ role: 'user', content: 'other' }]), { text: 'answer 2', model: 'm1' });
  assert.equal(calls, 2);
});

test('scanOnly lists violations without calling a model; --only narrows them', async () => {
  const all = await scanOnly(headUrl);
  const rules = new Set(all.nodes.map((n) => n.ruleId));
  for (const r of ['document-title', 'meta-viewport', 'image-alt']) assert.ok(rules.has(r), `missing ${r}`);
  const only = await scanOnly(headUrl, ['image-alt']);
  assert.deepEqual([...new Set(only.nodes.map((n) => n.ruleId))], ['image-alt']);
});

test('runUrl fixes document-title and meta-viewport deterministically and vision attaches a screenshot', async () => {
  const calls: string[] = [];
  const run = await runUrl({ url: headUrl, llm: altLlm({ calls }), vision: true, concurrency: 2 });
  const byRule = new Map(run.jobs.map((j) => [j.job.ruleId, j]));
  const title = byRule.get('document-title')!;
  assert.equal(title.status, 'review');
  assert.equal(title.accepted?.model, 'deterministic');
  assert.deepEqual(title.accepted?.fix, { kind: 'title', text: 'Harbour Café' });
  const vp = byRule.get('meta-viewport')!;
  assert.equal(vp.status, 'fixed');
  assert.equal(vp.accepted?.model, 'deterministic');
  const img = byRule.get('image-alt')!;
  assert.equal(img.status, 'review');
  assert.equal(img.accepted?.model, 'fake +vision');
  assert.deepEqual(calls, ['image']);
  assert.equal(run.metrics.remaining + run.metrics.newViolations, 0);
  assert.match(run.afterHtml, /<title>Harbour Café<\/title>/);
});

test('vision falls back to text when the model rejects images', async () => {
  const calls: string[] = [];
  const run = await runUrl({ url: headUrl, llm: altLlm({ rejectImages: true, calls }), vision: true, only: ['image-alt'] });
  assert.deepEqual(calls, ['image', 'text']);
  const img = run.jobs.find((j) => j.job.ruleId === 'image-alt')!;
  assert.equal(img.accepted?.model, 'fake');
  assert.equal(run.metrics.before, 1, '--only limits the metrics to image-alt');
});

test('keyboard audit: unnamed tab stops before fixes are named after', async () => {
  const llm: Llm = async (messages) => {
    const t = msgText([...messages].reverse().find((m) => m.role === 'user'));
    const rule = t.match(/Rule: (\S+)/)?.[1];
    const html = t.match(/Element HTML: (.*)/)?.[1] ?? '';
    const label = rule === 'link-name' ? 'Sunrise Bakery home' : rule === 'button-name' ? 'Open menu' : 'Email';
    let out = html.replace(/^<([a-z]+)/, `<$1 aria-label="${label}"`);
    if (rule === 'image-alt') out = html.replace('<img ', '<img alt="Bread loaves" ');
    if (rule === 'html-has-lang') out = '<html lang="en">';
    return { text: proposal(out), model: 'fake' };
  };
  const run = await runUrl({ url: pathToFileURL('test/fixtures/broken.html').href, llm });
  assert.ok(run.keyboard, 'run.keyboard is recorded');
  assert.ok(run.keyboard!.before.stops >= 4, `stops ${run.keyboard!.before.stops}`);
  assert.ok(run.keyboard!.before.unnamed >= 2, `unnamed before ${run.keyboard!.before.unnamed}`);
  assert.equal(run.keyboard!.after.stops, run.keyboard!.before.stops, 'fixes keep every tab stop');
  assert.equal(run.keyboard!.after.unnamed, 0, JSON.stringify(run.keyboard!.after.unnamedExamples));
  assert.equal(run.keyboard!.after.orderChanged, false, 'fixes keep the tab order');
});

test('contrast: disabled-looking controls get aria-disabled, translucent text gets colour + opacity', async () => {
  const noLlm: Llm = async () => {
    throw new Error('contrast must not call a model');
  };
  const run = await runUrl({ url: pathToFileURL('test/fixtures/contrast.html').href, llm: noLlm });
  const jobs = run.jobs.filter((j) => j.job.ruleId === 'color-contrast');
  const fade = jobs.find((j) => j.job.nodes[0].html.includes('fade'))!;
  const btn = jobs.find((j) => j.job.nodes[0].html.includes('disabled'))!;
  assert.equal(btn.status, 'review', JSON.stringify(btn.attempts));
  assert.match((btn.accepted?.fix as { html: string }).html, /aria-disabled="true"/);
  assert.equal(fade.status, 'review', JSON.stringify(fade.attempts));
  assert.equal((fade.accepted?.fix as { opacity?: boolean }).opacity, true);
  assert.equal(fade.attempts.length, 2, 'colour alone is tried first and rejected');
  assert.equal(run.metrics.remaining + run.metrics.newViolations, 0);
});

test('verify cache: a re-run reuses verdicts and gets the same result faster', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ramah-verify-'));
  const url = pathToFileURL('test/fixtures/contrast.html').href;
  const noLlm: Llm = async () => {
    throw new Error('no model');
  };
  const a = await runUrl({ url, llm: noLlm, verifyCacheDir: dir });
  const files = fs.readdirSync(dir).length;
  assert.ok(files >= 3, `cached verdicts: ${files}`);
  const b = await runUrl({ url, llm: noLlm, verifyCacheDir: dir });
  assert.equal(fs.readdirSync(dir).length, files, 'no new verdicts on the re-run');
  assert.deepEqual(
    b.jobs.map((j) => [j.status, j.attempts.length]),
    a.jobs.map((j) => [j.status, j.attempts.length]),
  );
  assert.equal(b.metrics.remaining, a.metrics.remaining);
});

test('--both verifies on mobile too and reports mobile before/after', async () => {
  const run = await runUrl({ url: headUrl, llm: altLlm(), both: true });
  assert.ok(run.mobile, 'run.mobile');
  assert.ok(run.mobile!.before >= 3, `mobile before ${run.mobile!.before}`);
  assert.ok(run.mobile!.byRuleBefore && Object.keys(run.mobile!.byRuleBefore).length > 0, 'mobile baseline by rule');
  assert.equal(typeof run.mobile!.mobileOnly, 'number');
  assert.equal(run.mobile!.after, 0);
  assert.equal(run.metrics.remaining + run.metrics.newViolations, 0);
});

test('parseSitemap reads urlset and sitemapindex locations', () => {
  assert.deepEqual(parseSitemap('<urlset><url><loc> https://a.test/x?a=1&amp;b=2 </loc></url><url><loc>https://a.test/y</loc></url></urlset>'), ['https://a.test/x?a=1&b=2', 'https://a.test/y']);
  assert.deepEqual(parseSitemap('<sitemapindex><sitemap><loc>https://a.test/s1.xml</loc></sitemap></sitemapindex>'), ['https://a.test/s1.xml']);
});

test('--incomplete resolves contrast axe could not decide (text over a gradient) with a solid background', async () => {
  const noLlm: Llm = async () => {
    throw new Error('no model');
  };
  const url = pathToFileURL('test/fixtures/gradient.html').href;
  const plain = await runUrl({ url, llm: noLlm });
  assert.equal(plain.metrics.before, 0, 'axe reports no violation: the gradient case is "incomplete"');
  const run = await runUrl({ url, llm: noLlm, incomplete: true });
  assert.deepEqual(run.incomplete, { found: 1, resolved: 1 });
  const j = run.jobs.find((x) => x.job.id.startsWith('incomplete-contrast'))!;
  assert.equal(j.status, 'review');
  // the gradient average (#3b3b3b-ish) is tried before white; either way a solid background is chosen
  assert.ok((j.accepted!.fix as { background?: string }).background, 'solid background');
  assert.match(run.afterHtml, /background-color: [^;]+ !important/);
  assert.equal(run.metrics.newViolations, 0);
});

test('spaRoutes finds client-side routes reached only by buttons', async () => {
  const http = await import('node:http');
  const { chromium } = await import('playwright');
  const { spaRoutes } = await import('../src/run.ts');
  const html = fs.readFileSync('test/fixtures/spa.html', 'utf8');
  const srv = http.createServer((_req, res) => {
    res.writeHead(200, { 'Content-Type': 'text/html' });
    res.end(html);
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
  const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}/`;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const routes = await spaRoutes(page, url);
    assert.deepEqual(routes.map((u) => new URL(u).pathname).sort(), ['/contact', '/menu']);
  } finally {
    await browser.close();
    srv.close();
  }
});
