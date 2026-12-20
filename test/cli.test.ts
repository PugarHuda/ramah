import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

const execFileAsync = promisify(execFile);

async function runCli(
  args: string[],
  env: Record<string, string> = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const r = await execFileAsync(process.execPath, ['--import', 'tsx', 'src/cli.ts', ...args], {
      cwd: process.cwd(),
      env: { ...process.env, FIREWORKS_API_KEY: 'dummy', ...env },
      timeout: 120_000,
    });
    return { code: 0, stdout: r.stdout, stderr: r.stderr };
  } catch (e: any) {
    return { code: typeof e.code === 'number' ? e.code : 1, stdout: String(e.stdout ?? ''), stderr: String(e.stderr ?? '') };
  }
}

test('cli without args exits with code 2', async () => {
  const r = await runCli([]);
  assert.equal(r.code, 2);
});

test('cli without FIREWORKS_API_KEY exits with code 2', async () => {
  const r = await runCli(['test/fixtures/broken.html'], { FIREWORKS_API_KEY: '' });
  assert.equal(r.code, 2);
  assert.match(r.stderr, /set FIREWORKS_API_KEY/);
});

test('cli with an unreachable URL exits 1 and says could not load', async () => {
  const r = await runCli(['http://127.0.0.1:9/', '--no-open']);
  assert.equal(r.code, 1);
  assert.match(r.stderr, /could not load/);
});

test('cli on an HTTP error page exits 1 and says could not load', async () => {
  const server = http.createServer((req, res) => {
    res.writeHead(404, { 'Content-Type': 'text/html' });
    res.end('<html><body>not found</body></html>');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as { port: number }).port;
  try {
    const r = await runCli([`http://127.0.0.1:${port}/missing`, '--no-open']);
    assert.equal(r.code, 1);
    assert.match(r.stderr, /could not load/);
  } finally {
    server.close();
  }
});

test('cli accepts an absolute local path', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ramah-cli-abs-'));
  const clean = path.join(dir, 'clean.html');
  const out = path.join(dir, 'run.json');
  fs.writeFileSync(
    clean,
    '<!doctype html><html lang="en"><head><title>Clean</title></head><body><main><h1>Hello</h1></main></body></html>',
  );
  const r = await runCli([clean, '--no-open', '--out', out]);
  assert.equal(r.code, 0, r.stderr);
  const run = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(run.metrics.before, 0);
});

test('cli on a clean page exits 0 and writes a zero-metrics run.json', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ramah-cli-'));
  const clean = path.join(dir, 'clean.html');
  const out = path.join(dir, 'run.json');
  fs.writeFileSync(
    clean,
    '<!doctype html><html lang="en"><head><title>Clean</title></head><body><main><h1>Hello</h1></main></body></html>',
  );
  const r = await runCli([clean, '--no-open', '--out', out]);
  assert.equal(r.code, 0, r.stderr);
  const run = JSON.parse(fs.readFileSync(out, 'utf8'));
  assert.equal(run.version, 1);
  assert.equal(run.metrics.before, 0);
  assert.equal(run.jobs.length, 0);
  assert.match(r.stdout, /0 → 0 violating nodes/);
});

test('cli --dry-run needs no API key and lists rules', async () => {
  const r = await runCli(['test/fixtures/head.html', '--dry-run'], { FIREWORKS_API_KEY: '' });
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /violating nodes → \d+ jobs/);
  assert.match(r.stdout, /document-title/);
});

test('cli --dry-run --fail-on exits 3 when violations at that level exist', async () => {
  const r = await runCli(['test/fixtures/head.html', '--dry-run', '--fail-on', 'moderate'], { FIREWORKS_API_KEY: '' });
  assert.equal(r.code, 3);
  assert.match(r.stderr, /--fail-on/);
  const ok = await runCli(['test/fixtures/head.html', '--dry-run', '--only', 'meta-viewport', '--fail-on', 'critical'], { FIREWORKS_API_KEY: '' });
  assert.equal(ok.code, 0, ok.stderr);
});

test('cli rejects an unknown --fail-on level with code 2', async () => {
  const r = await runCli(['test/fixtures/head.html', '--dry-run', '--fail-on', 'high']);
  assert.equal(r.code, 2);
});

test('cli --dry-run --fail-rules gates on specific rules', async () => {
  const bad = await runCli(['test/fixtures/head.html', '--dry-run', '--fail-rules', 'image-alt'], { FIREWORKS_API_KEY: '' });
  assert.equal(bad.code, 3);
  const ok = await runCli(['test/fixtures/head.html', '--dry-run', '--fail-rules', 'color-contrast'], { FIREWORKS_API_KEY: '' });
  assert.equal(ok.code, 0, ok.stderr);
});
