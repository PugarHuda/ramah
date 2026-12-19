import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { startDashboard } from '../src/server.ts';
import type { RunJson, RunEvent } from '../src/types.ts';

const scanEvent: RunEvent = {
  t: 0,
  type: 'scan',
  target: 'https://example.test/',
  nodes: [],
};
const finalEvent: RunEvent = {
  t: 5,
  type: 'final',
  metrics: {
    before: 0,
    fixed: 0,
    toReview: 0,
    remaining: 0,
    rejectedAttempts: 0,
    newViolations: 0,
    byImpact: {
      critical: { before: 0, after: 0 },
      serious: { before: 0, after: 0 },
      moderate: { before: 0, after: 0 },
      minor: { before: 0, after: 0 },
    },
    ms: 5,
  },
};

test('dashboard serves the UI and run.json only after setRun', async () => {
  const dash = await startDashboard({ port: 0 });
  try {
    const home = await fetch(dash.url + '/');
    assert.equal(home.status, 200);
    const html = await home.text();
    assert.match(html, /<title>Ramah/);

    const before = await fetch(dash.url + '/run.json');
    assert.equal(before.status, 404);

    const run: RunJson = {
      version: 1,
      mode: 'url',
      target: 'https://example.test/',
      startedAt: new Date().toISOString(),
      events: [],
      jobs: [],
      metrics: finalEvent.type === 'final' ? finalEvent.metrics : ({} as any),
      beforeHtml: '<html></html>',
      afterHtml: '<html></html>',
    };
    dash.setRun(run);
    const after = await fetch(dash.url + '/run.json');
    assert.equal(after.status, 200);
    assert.equal((await after.json()).target, 'https://example.test/');
  } finally {
    await dash.close();
  }
});

test('dashboard rejects foreign Host headers', async () => {
  const dash = await startDashboard({ port: 0 });
  try {
    const u = new URL(dash.url);
    const status = await new Promise<number>((resolve, reject) => {
      const req = http.request(
        { hostname: u.hostname, port: u.port, path: '/run.json', headers: { Host: 'evil.example' } },
        (res) => {
          res.resume();
          resolve(res.statusCode ?? 0);
        },
      );
      req.on('error', reject);
      req.end();
    });
    assert.equal(status, 403);
  } finally {
    await dash.close();
  }
});

test('dashboard /events replays past events and streams new ones', async () => {
  const dash = await startDashboard({ port: 0 });
  try {
    dash.emit(scanEvent);

    const ctrl = new AbortController();
    const res = await fetch(dash.url + '/events', { signal: ctrl.signal });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') ?? '', /text\/event-stream/);
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buf = '';

    // event emitted after connecting
    setTimeout(() => dash.emit(finalEvent), 50);

    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      if (buf.includes('"type":"scan"') && buf.includes('"type":"final"')) break;
    }
    ctrl.abort();
    await reader.cancel().catch(() => {});
    assert.match(buf, /data: .*"type":"scan"/);
    assert.match(buf, /data: .*"type":"final"/);
  } finally {
    await dash.close();
  }
});

test('dashboard shares reviewer verdicts over /reviews and persists them', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ramah-rev-')), 'reviews.json');
  const dash = await startDashboard({ port: 0, reviewsFile: file });
  try {
    const post = (body: unknown) =>
      fetch(dash.url + '/reviews', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    assert.equal((await post({ jobId: 'link-name-1', verdict: 'accept', ruleId: 'link-name', model: 'm' })).status, 204);
    assert.equal((await post({ jobId: 'bad id!', verdict: 'accept' })).status, 400);
    assert.equal((await post({ jobId: 'x', verdict: 'maybe' })).status, 400);
    const got = await (await fetch(dash.url + '/reviews')).json();
    assert.equal(got['link-name-1'].verdict, 'accept');
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8'))['link-name-1'].ruleId, 'link-name');
    assert.equal((await post({ jobId: 'link-name-1', verdict: null })).status, 204);
    assert.equal(Object.keys(await (await fetch(dash.url + '/reviews')).json()).length, 0);
  } finally {
    await dash.close();
  }
});
