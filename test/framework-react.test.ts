import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { runFramework } from '../src/framework.ts';
import { msgText, type Llm } from '../src/llm.ts';

// Real Vite + React 19 app. Needs `npm ci` in test/fixtures/react-app (the CI job does it); skipped otherwise.
const FIXTURE = path.resolve('test/fixtures/react-app');
const ready = fs.existsSync(path.join(FIXTURE, 'node_modules', 'vite'));

const git = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const p = (s.address() as net.AddressInfo).port;
      s.close(() => resolve(p));
    });
  });
}

// Answers like a model would, in JSX: find the element's tag in the given file and add what is missing.
const jsxLlm: Llm = async (messages) => {
  const t = msgText([...messages].reverse().find((m) => m.role === 'user'));
  const rule = t.match(/Rule: (\S+)/)?.[1] ?? '';
  const file = t.match(/^File: (.+)$/m)?.[1] ?? '';
  const content = t.slice(t.indexOf('File content:\n') + 'File content:\n'.length);
  const tag = (re: RegExp) => content.match(re)?.[0] ?? '';
  let search = '';
  let replace = '';
  if (rule === 'image-alt') {
    search = tag(/<img [^>]*className="card-img"(?![^>]*alt=)[^>]*\/>/);
    replace = search.replace('<img ', '<img alt="Sailboat on the water" ');
  } else if (rule === 'label') {
    search = tag(/<input [^>]*id="newsletter"[^>]*\/>/);
    replace = search.replace('<input ', '<input aria-label="Email address" ');
  } else if (rule === 'link-name') {
    search = tag(/<a [^>]*className="card-link"[^>]*>/);
    replace = search.replace('<a ', '<a aria-label="Our team" ');
  } else if (rule === 'color-contrast') {
    search = tag(/<p className="muted">/);
    replace = `<p className="muted" style={{ color: '#595959' }}>`;
  }
  return { text: JSON.stringify({ file, search, replace, explanation: `fix ${rule}`, confidence: 'high', needs_human_reason: null }), model: 'fake-jsx' };
};

test('framework mode on a real Vite + React app maps every fix to the right component', { skip: !ready && 'run npm ci in test/fixtures/react-app' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ramah-react-'));
  fs.cpSync(FIXTURE, dir, { recursive: true, filter: (src) => !src.includes(`${path.sep}node_modules${path.sep}`) && !src.endsWith(`${path.sep}node_modules`) });
  fs.symlinkSync(path.join(FIXTURE, 'node_modules'), path.join(dir, 'node_modules'), 'junction');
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
    const run = await runFramework({
      input: dir,
      serve: `npx vite --port ${port} --strictPort --host 127.0.0.1`,
      url: `http://127.0.0.1:${port}/`,
      llm: jsxLlm,
      reloadMs: 1500,
    });
    const files = new Map(run.jobs.filter((j) => j.accepted).map((j) => [j.job.ruleId, j.accepted!.edit!.file]));
    assert.equal(files.get('image-alt'), 'src/components/Card.jsx', 'the image without alt lives in Card.jsx, not Menu.jsx');
    assert.equal(files.get('link-name'), 'src/components/Card.jsx');
    assert.equal(files.get('label'), 'src/App.jsx');
    assert.equal(run.metrics.remaining + run.metrics.newViolations, 0, JSON.stringify(run.jobs.map((j) => [j.job.ruleId, j.status, j.reason])));
    assert.match(fs.readFileSync(path.join(dir, 'src/components/Card.jsx'), 'utf8'), /alt="Sailboat on the water"/);
    assert.doesNotMatch(fs.readFileSync(path.join(dir, 'src/components/Menu.jsx'), 'utf8'), /Sailboat/);
  } finally {
    process.chdir(orig);
  }
});
