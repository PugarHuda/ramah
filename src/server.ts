import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AddressInfo } from 'node:net';
import type { RunEvent, RunJson } from './types.ts';

const WEB_INDEX = fileURLToPath(new URL('../web/index.html', import.meta.url));

export interface Dashboard {
  url: string;
  emit(e: RunEvent): void;
  setRun(run: RunJson): void;
  /** Several pages (crawl): the dashboard shows a page picker. */
  setRuns(runs: RunJson[]): void;
  close(): Promise<void>;
}

export async function startDashboard(opts: { port?: number; reviewsFile?: string } = {}): Promise<Dashboard> {
  // Reviewer verdicts per job id, shared by everyone who opens the dashboard and saved to disk when a file is given.
  let reviews: Record<string, { verdict: 'accept' | 'reject'; ruleId?: string; model?: string }> = {};
  if (opts.reviewsFile) {
    try {
      const saved = JSON.parse(fs.readFileSync(opts.reviewsFile, 'utf8'));
      if (saved && typeof saved === 'object' && !Array.isArray(saved)) reviews = saved;
    } catch {}
  }
  const saveReviews = () => {
    if (!opts.reviewsFile) return;
    fs.mkdirSync(path.dirname(path.resolve(opts.reviewsFile)), { recursive: true });
    fs.writeFileSync(opts.reviewsFile, JSON.stringify(reviews, null, 2));
  };
  const events: RunEvent[] = [];
  const clients = new Set<http.ServerResponse>();
  let runs: RunJson[] = [];

  const server = http.createServer((req, res) => {
    // DNS-rebinding guard: only accept requests addressed to the loopback host we bound.
    const hostname = (req.headers.host ?? '').toLowerCase().replace(/:\d+$/, '');
    if (hostname !== '127.0.0.1' && hostname !== 'localhost') {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('forbidden host');
      return;
    }
    const pathname = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (pathname === '/reviews' && req.method === 'POST') {
      let body = '';
      req.on('data', (c) => {
        body += c;
        if (body.length > 100_000) req.destroy();
      });
      req.on('end', () => {
        try {
          const msg = JSON.parse(body);
          if (!/^[\w.:-]{1,120}$/.test(String(msg.jobId ?? ''))) throw new Error('bad jobId');
          if (msg.verdict !== 'accept' && msg.verdict !== 'reject' && msg.verdict !== null) throw new Error('bad verdict');
          if (msg.verdict === null) delete reviews[msg.jobId];
          else
            reviews[msg.jobId] = {
              verdict: msg.verdict,
              ruleId: typeof msg.ruleId === 'string' ? msg.ruleId.slice(0, 60) : undefined,
              model: typeof msg.model === 'string' ? msg.model.slice(0, 120) : undefined,
            };
          saveReviews();
          res.writeHead(204);
          res.end();
        } catch (e) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: (e as Error).message }));
        }
      });
      return;
    }
    if (req.method !== 'GET') {
      res.writeHead(405, { 'Content-Type': 'text/plain' });
      res.end('method not allowed');
      return;
    }
    if (pathname === '/reviews') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(reviews));
      return;
    }
    if (pathname === '/' || pathname === '/index.html') {
      fs.readFile(WEB_INDEX, (err, data) => {
        if (err) {
          res.writeHead(500, { 'Content-Type': 'text/plain' });
          res.end('dashboard file missing');
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(data);
      });
      return;
    }
    if (pathname === '/events') {
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache',
        Connection: 'keep-alive',
      });
      res.write(': connected\n\n');
      for (const e of events) res.write(`data: ${JSON.stringify(e)}\n\n`);
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    if (pathname === '/pages.json') {
      if (runs.length < 2) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end('{"error":"single page"}');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(runs.map((r, i) => ({ label: r.target, file: i === 0 ? 'run.json' : `run-${i}.json` }))));
      return;
    }
    const m = pathname.match(/^\/run(?:-(\d+))?\.json$/);
    if (m) {
      const run = runs[Number(m[1] ?? 0)];
      if (!run) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end('{"error":"run not ready"}');
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(run));
      return;
    }
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('not found');
  });

  function tryListen(port: number): Promise<number | null> {
    return new Promise((resolve, reject) => {
      const onError = (err: NodeJS.ErrnoException) => {
        server.removeListener('listening', onListening);
        if (err.code === 'EADDRINUSE') resolve(null);
        else reject(err);
      };
      const onListening = () => {
        server.removeListener('error', onError);
        resolve((server.address() as AddressInfo).port);
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, '127.0.0.1');
    });
  }

  let port = await tryListen(opts.port ?? 4747);
  if (port === null) port = await tryListen(0);
  if (port === null) throw new Error('could not bind dashboard port');

  return {
    url: `http://127.0.0.1:${port}`,
    emit(e) {
      events.push(e);
      const msg = `data: ${JSON.stringify(e)}\n\n`;
      for (const c of clients) {
        try {
          c.write(msg);
        } catch {
          clients.delete(c);
        }
      }
    },
    setRun(r) {
      runs = [r];
    },
    setRuns(rs) {
      runs = rs;
    },
    close() {
      return new Promise((resolve) => {
        for (const c of clients) c.end();
        clients.clear();
        server.closeAllConnections?.();
        server.close(() => resolve());
      });
    },
  };
}
