import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { contextTokens, rankSources, runFramework, sourceTokens } from '../src/framework.ts';
import { msgText, type Llm } from '../src/llm.ts';

const git = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

test('sourceTokens and rankSources map an element to the file that renders it', () => {
  const tokens = sourceTokens('<img src="/photo.png" class="hero-photo" width="160" height="100">');
  assert.deepEqual(tokens, ['/photo.png', 'photo.png', 'hero-photo']);
  assert.ok(sourceTokens('<img src="http://127.0.0.1:9400/wp-content/themes/t/logo.png" width="120">').includes('logo.png'));
  const ranked = rankSources(
    [
      { path: 'components/Footer.tpl', text: '<img src="/photo.png" class="footer-logo">' },
      { path: 'views/home.tpl', text: '<img src="/photo.png" class="hero-photo">' },
      { path: 'views/about.tpl', text: '<p>nothing</p>' },
    ],
    tokens,
  );
  assert.deepEqual(ranked.map((r) => r.path), ['views/home.tpl', 'components/Footer.tpl']);
});

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const p = (s.address() as net.AddressInfo).port;
      s.close(() => resolve(p));
    });
  });
}

// Edits the source the way a model would: find the tag in the given file and add the missing attribute.
const sourceLlm: Llm = async (messages) => {
  const t = msgText([...messages].reverse().find((m) => m.role === 'user'));
  const rule = t.match(/Rule: (\S+)/)?.[1] ?? '';
  const file = t.match(/^File: (.+)$/m)?.[1] ?? '';
  const content = t.slice(t.indexOf('File content:\n') + 'File content:\n'.length);
  let search = '';
  let replace = '';
  if (rule === 'html-has-lang') [search, replace] = ['<html>', '<html lang="en">'];
  if (rule === 'image-alt') {
    search = content.match(/<img [^>]*class="hero-photo"[^>]*>/)?.[0] ?? '';
    replace = search.replace('<img ', '<img alt="Harbour at sunrise" ');
  }
  if (rule === 'label') {
    search = content.match(/<input [^>]*id="newsletter-email"[^>]*>/)?.[0] ?? '';
    replace = search.replace('<input ', '<input aria-label="Email for the newsletter" ');
  }
  return { text: JSON.stringify({ file, search, replace, explanation: `fix ${rule}`, confidence: 'high', needs_human_reason: null }), model: 'fake-source' };
};

test('runFramework fixes the templates behind a running dev server and commits them', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ramah-fw-'));
  fs.cpSync('test/fixtures/framework', dir, { recursive: true });
  git(dir, ['init']);
  git(dir, ['config', 'user.name', 'Ramah Test']);
  git(dir, ['config', 'user.email', 'ramah@example.invalid']);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-m', 'initial']);
  const port = await freePort();
  const caller = fs.mkdtempSync(path.join(os.tmpdir(), 'ramah-caller-'));
  const orig = process.cwd();
  process.chdir(caller);
  try {
    const run = await runFramework({ input: dir, serve: `node server.mjs ${port}`, url: `http://127.0.0.1:${port}/`, llm: sourceLlm, reloadMs: 50 });
    const byRule = new Map(run.jobs.map((j) => [j.job.ruleId, j]));
    for (const r of ['html-has-lang', 'image-alt', 'label']) assert.ok(byRule.get(r)?.accepted, `${r}: ${JSON.stringify(byRule.get(r))}`);
    assert.equal(byRule.get('image-alt')!.accepted!.edit!.file, 'views/home.tpl');
    assert.equal(byRule.get('html-has-lang')!.accepted!.edit!.file, 'views/layout.tpl');
    assert.equal(run.metrics.remaining + run.metrics.newViolations, 0);
    assert.match(fs.readFileSync(path.join(dir, 'views/home.tpl'), 'utf8'), /alt="Harbour at sunrise"/);
    assert.doesNotMatch(fs.readFileSync(path.join(dir, 'components/Footer.tpl'), 'utf8'), /Harbour at sunrise/);
    assert.equal(git(dir, ['branch', '--show-current']).startsWith('ramah/fixes-'), true);
    assert.equal(git(dir, ['status', '--porcelain']), '');
    assert.match(run.diff ?? '', /views\/home\.tpl/);
  } finally {
    process.chdir(orig);
  }
});

test('runFramework reverts an edit that does not fix the violation', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ramah-fw-'));
  fs.cpSync('test/fixtures/framework', dir, { recursive: true });
  git(dir, ['init']);
  git(dir, ['config', 'user.name', 'Ramah Test']);
  git(dir, ['config', 'user.email', 'ramah@example.invalid']);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-m', 'initial']);
  const port = await freePort();
  const before = fs.readFileSync(path.join(dir, 'views/home.tpl'), 'utf8');
  const useless: Llm = async (messages) => {
    const t = msgText([...messages].reverse().find((m) => m.role === 'user'));
    const file = t.match(/^File: (.+)$/m)?.[1] ?? '';
    return { text: JSON.stringify({ file, search: '<h1>Harbour Café</h1>', replace: '<h1>Harbour Café!</h1>', explanation: 'noop', confidence: 'low', needs_human_reason: null }), model: 'fake' };
  };
  const caller = fs.mkdtempSync(path.join(os.tmpdir(), 'ramah-caller-'));
  const orig = process.cwd();
  process.chdir(caller);
  try {
    const run = await runFramework({ input: dir, serve: `node server.mjs ${port}`, url: `http://127.0.0.1:${port}/`, llm: useless, reloadMs: 50 });
    const img = run.jobs.find((j) => j.job.ruleId === 'image-alt')!;
    assert.equal(img.status, 'needs_human');
    assert.ok(img.attempts.every((a) => a.rejected));
    assert.equal(fs.readFileSync(path.join(dir, 'views/home.tpl'), 'utf8'), before, 'unproven edit reverted');
  } finally {
    process.chdir(orig);
  }
});

test('runFramework edits the stylesheet for contrast and handles several URLs', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ramah-fw-'));
  fs.cpSync('test/fixtures/framework', dir, { recursive: true });
  git(dir, ['init']);
  git(dir, ['config', 'user.name', 'Ramah Test']);
  git(dir, ['config', 'user.email', 'ramah@example.invalid']);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-m', 'initial']);
  const port = await freePort();
  const caller = fs.mkdtempSync(path.join(os.tmpdir(), 'ramah-caller-'));
  const orig = process.cwd();
  process.chdir(caller);
  try {
    const urls = [`http://127.0.0.1:${port}/`, `http://127.0.0.1:${port}/about`];
    const run = await runFramework({ input: dir, serve: `node server.mjs ${port}`, url: urls[0], urls, llm: sourceLlm, reloadMs: 50 });
    const contrast = run.jobs.find((j) => j.job.ruleId === 'color-contrast')!;
    assert.ok(contrast?.accepted, `contrast: ${JSON.stringify(contrast)}`);
    assert.equal(contrast.accepted!.model, 'deterministic');
    assert.equal(contrast.accepted!.edit!.file, 'styles.css');
    assert.equal(contrast.status, 'review');
    const css = fs.readFileSync(path.join(dir, 'styles.css'), 'utf8');
    assert.match(css, /color: #7[0-9a-f]{5}/i);
    assert.equal(run.metrics.remaining + run.metrics.newViolations, 0);
    assert.ok(run.jobs.some((j) => j.job.nodes[0].page?.endsWith('/about')));
  } finally {
    process.chdir(orig);
  }
});

test('context tokens pick the right component when the element markup repeats across files', () => {
  const own = '<img src="/card.png" class="card-img">';
  const files = [
    { path: 'src/components/TeamCard.jsx', text: '<section><h2>Our team</h2><img src="/card.png" className="card-img" /></section>' },
    { path: 'src/components/MenuCard.jsx', text: '<section><h2>Our menu</h2><img src="/card.png" className="card-img" /></section>' },
    { path: 'src/App.jsx', text: '<TeamCard /><MenuCard />' },
  ];
  const tokens = sourceTokens(own);
  // without context the two cards tie
  const plain = rankSources(files, tokens);
  assert.equal(plain[0].score, plain[1].score);
  const ctx = contextTokens('<section><h2>Our menu</h2><img src="/card.png" class="card-img"></section>', own);
  assert.ok(ctx.includes('Our menu'));
  assert.equal(rankSources(files, tokens, ctx)[0].path, 'src/components/MenuCard.jsx');
});


test('parallel framework mode: one worktree and dev server per page, merged and re-scanned', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ramah-fw-'));
  fs.cpSync('test/fixtures/framework', dir, { recursive: true });
  git(dir, ['init']);
  git(dir, ['config', 'user.name', 'Ramah Test']);
  git(dir, ['config', 'user.email', 'ramah@example.invalid']);
  git(dir, ['add', '-A']);
  git(dir, ['commit', '-m', 'initial']);
  const caller = fs.mkdtempSync(path.join(os.tmpdir(), 'ramah-caller-'));
  const orig = process.cwd();
  process.chdir(caller);
  try {
    const run = await runFramework({ input: dir, serve: 'node server.mjs {port}', url: '/', urls: ['/', '/about'], llm: sourceLlm, reloadMs: 50 });
    // both pages render layout.tpl and both fix html-has-lang there: identical edits merge cleanly
    assert.equal(run.metrics.remaining + run.metrics.newViolations, 0, JSON.stringify(run.jobs.map((j) => [j.job.ruleId, j.status, j.reason])));
    assert.equal(new Set(run.jobs.map((j) => j.job.nodes[0].page)).size, 2);
    assert.match(fs.readFileSync(path.join(dir, 'views/layout.tpl'), 'utf8'), /<html lang="en">/);
    assert.match(fs.readFileSync(path.join(dir, 'styles.css'), 'utf8'), /color: #7[0-9a-f]{5}/i);
    assert.equal(git(dir, ['worktree', 'list']).split('\n').length, 1, 'worker worktrees cleaned up');
  } finally {
    process.chdir(orig);
  }
});
