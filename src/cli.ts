import { parseArgs } from 'node:util';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { runUrl } from './run.ts';
import { runRepo } from './repo.ts';
import { fireworksLlm } from './llm.ts';
import { startDashboard } from './server.ts';
import { DEFAULT_MODEL } from './types.ts';

const USAGE = `usage: ramah <url|file> [--out <file>] [--model <id>] [--concurrency <n>] [--max-jobs <n>] [--no-open]
       ramah --repo <path|url> [--pr]
       ramah replay <run.json>`;

function fail(msg: string, code: number): never {
  console.error(msg);
  process.exit(code);
}

function resolveTarget(input: string): string {
  // Check local paths (including Windows drive paths like C:\...) before the URL scheme test.
  if (fs.existsSync(input) || /^[a-zA-Z]:[\\/]/.test(input)) return pathToFileURL(path.resolve(input)).href;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(input)) return input;
  return 'https://' + input;
}

function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

function defaultOut(target: string): string {
  let name: string;
  try {
    const u = new URL(target);
    name = u.protocol === 'file:' ? path.basename(fileURLToPath(u), path.extname(fileURLToPath(u))) : u.hostname;
  } catch {
    name = 'page';
  }
  name = name.replace(/[^a-zA-Z0-9.-]+/g, '-').replace(/^-+|-+$/g, '') || 'page';
  return path.join('runs', `${name}-${stamp()}.json`);
}

// ponytail: wired to the dashboard server in Task 7
export function openBrowser(url: string): void {
  if (process.platform === 'win32') {
    spawn('cmd', ['/c', 'start', '', url], { stdio: 'ignore', detached: true }).unref();
  } else if (process.platform === 'darwin') {
    spawn('open', [url], { stdio: 'ignore', detached: true }).unref();
  } else {
    spawn('xdg-open', [url], { stdio: 'ignore', detached: true }).unref();
  }
}

function parsePositiveInt(v: string | undefined, flag: string): number | undefined {
  if (v === undefined) return undefined;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) fail(`ramah: ${flag} must be a positive integer\n${USAGE}`, 2);
  return n;
}

async function main(): Promise<void> {
  let values: {
    out?: string;
    model?: string;
    concurrency?: string;
    'max-jobs'?: string;
    'no-open'?: boolean;
    repo?: string;
    pr?: boolean;
  };
  let positionals: string[];
  try {
    const parsed = parseArgs({
      allowPositionals: true,
      options: {
        out: { type: 'string' },
        model: { type: 'string' },
        concurrency: { type: 'string' },
        'max-jobs': { type: 'string' },
        'no-open': { type: 'boolean' },
        repo: { type: 'string' },
        pr: { type: 'boolean' },
      },
    });
    values = parsed.values;
    positionals = parsed.positionals;
  } catch (e) {
    fail(`ramah: ${(e as Error).message}\n${USAGE}`, 2);
  }

  const [first, second] = positionals;

  if (first === 'replay') {
    if (!second) fail(`ramah: missing run.json for replay\n${USAGE}`, 2);
    let saved;
    try {
      saved = JSON.parse(fs.readFileSync(second, 'utf8'));
    } catch (e) {
      fail(`ramah: could not read ${second}: ${(e as Error).message}`, 1);
    }
    const dash = await startDashboard();
    dash.setRun(saved);
    if (!values['no-open']) openBrowser(dash.url);
    console.log(`dashboard: ${dash.url} (Ctrl-C to quit)`);
    await new Promise(() => {});
  }

  if (values.repo !== undefined) {
    if (!process.env.FIREWORKS_API_KEY) {
      fail('set FIREWORKS_API_KEY (see README)', 2);
    }
    const concurrency = parsePositiveInt(values.concurrency, '--concurrency');
    const repoName =
      values.repo.replace(/\.git$/, '').split(/[\/:]/).pop()?.replace(/[^a-zA-Z0-9.-]+/g, '-') || 'repo';
    const out = values.out ?? path.join('runs', `${repoName}-${stamp()}.json`);
    const llm = fireworksLlm({ model: values.model ?? DEFAULT_MODEL });
    const dash = values['no-open'] ? null : await startDashboard();
    if (dash) {
      openBrowser(dash.url + '/?live=1');
      console.log(`dashboard: ${dash.url} (Ctrl-C to quit)`);
    }
    let run;
    try {
      run = await runRepo({
        input: values.repo,
        llm,
        pr: values.pr,
        concurrency,
        onEvent: dash ? (e) => dash.emit(e) : undefined,
      });
    } catch (e) {
      await dash?.close();
      const err = e as Error & { exitCode?: number };
      const msg = String(err?.message ?? e).split('\n')[0].trim();
      if (err?.exitCode === 2) fail(msg, 2);
      fail(`ramah: ${msg}`, 1);
    }
    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    fs.writeFileSync(out, JSON.stringify(run, null, 2));
    const m = run.metrics;
    const after = m.remaining + m.newViolations;
    console.log(
      `${m.before} → ${after} violating nodes · fixed ${m.fixed} (${m.toReview} to review) · needs human ${m.remaining} · rejected attempts ${m.rejectedAttempts} · run.json: ${out}`,
    );
    if (run.prUrl) console.log(`PR: ${run.prUrl}`);
    if (dash) {
      dash.setRun(run);
      await new Promise(() => {});
    }
    return;
  }

  if (!first) fail(USAGE, 2);

  const concurrency = parsePositiveInt(values.concurrency, '--concurrency');
  const maxJobs = parsePositiveInt(values['max-jobs'], '--max-jobs');

  if (!process.env.FIREWORKS_API_KEY) {
    fail('set FIREWORKS_API_KEY (see README)', 2);
  }

  const target = resolveTarget(first);
  const out = values.out ?? defaultOut(target);
  const llm = fireworksLlm({ model: values.model ?? DEFAULT_MODEL });

  // With --no-open (CI, measure script) there is no dashboard and the CLI exits when the run ends.
  const dash = values['no-open'] ? null : await startDashboard();
  if (dash) {
    openBrowser(dash.url + '/?live=1');
    console.log(`dashboard: ${dash.url} (Ctrl-C to quit)`);
  }

  let run;
  try {
    run = await runUrl({
      url: target,
      llm,
      concurrency,
      maxJobs,
      onEvent: dash ? (e) => dash.emit(e) : undefined,
    });
  } catch (e) {
    await dash?.close();
    const reason = String((e as Error)?.message ?? e).split('\n')[0].trim();
    fail(`ramah: could not load ${target}: ${reason}`, 1);
  }

  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(run, null, 2));

  const m = run.metrics;
  const after = m.remaining + m.newViolations;
  console.log(
    `${m.before} → ${after} violating nodes · fixed ${m.fixed} (${m.toReview} to review) · needs human ${m.remaining} · rejected attempts ${m.rejectedAttempts} · run.json: ${out}`,
  );

  if (dash) {
    dash.setRun(run);
    await new Promise(() => {});
  }
}

main().catch((e) => fail(`ramah: ${(e as Error)?.message ?? e}`, 1));
