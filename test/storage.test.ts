import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scanOnly, collectLinks } from '../src/run.ts';

test('scanOnly and collectLinks use a storage state file to reach pages behind a login', async () => {
  const srv = http.createServer((req, res) => {
    if ((req.headers.cookie ?? '').includes('session=ok')) {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<!doctype html><html lang="en"><body><button></button><a href="/other">next</a></body></html>');
    } else {
      // the login wall: a clean page with no gated content
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<!doctype html><html lang="en"><head><title>Sign in</title></head><body><main>please sign in</main></body></html>');
    }
  });
  await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(srv.address() as any).port}/`;
  const state = path.join(os.tmpdir(), `ramah-state-${Date.now()}.json`);
  fs.writeFileSync(
    state,
    JSON.stringify({ cookies: [{ name: 'session', value: 'ok', domain: '127.0.0.1', path: '/' }] }),
  );
  try {
    const gated = await scanOnly(base + 'gated', undefined, 60, false, state);
    assert.ok(gated.nodes.some((n) => n.ruleId === 'button-name'), 'cookie reached the gated content');

    const noState = await scanOnly(base + 'gated');
    assert.equal(noState.nodes.length, 0, 'without the cookie only the login wall is seen');

    const links = await collectLinks(base + 'gated', 5, false, state);
    assert.ok(links.includes(base + 'other'), 'crawl also uses the storage state');
  } finally {
    fs.rmSync(state, { force: true });
    srv.close();
  }
});
