import { parseArgs } from 'node:util';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { runUrl, scanOnly, collectLinks, remainingAtOrAbove, IMPACTS } from './run.ts';
import { runRepo } from './repo.ts';
import { fireworksLlm, cachedLlm, type Llm } from './llm.ts';
import { startDashboard } from './server.ts';
import { reportHtml, reportMarkdown, appendHistory, badgeSvg, sarifJson, type HistoryPoint } from './report.ts';
import { applyDecisions, parseDecisions, precision } from './decisions.ts';
import { runFramework } from './framework.ts';
import { DEFAULT_MODEL, type Impact, type Metrics, type RunJson } from './types.ts';

const USAGE = `usage: ramah <url|file> [--out <file>] [--model <id>] [--concurrency <n>] [--max-jobs <n>] [--no-open]
             [--only <rule,rule>] [--crawl <n>] [--vision] [--mobile|--both] [--cache] [--fail-on <impact>] [--dry-run]
       ramah --repo <path|url> [--pr [--auto-merge]] [--vision] [--cache] [--fail-on <impact>]
       ramah --repo <path> --serve "<dev server cmd>" --url <page url> [--pr]   framework sources (JSX, Vue, PHP, templates)
       ramah --repo <path> --serve "npm run dev -- --port {port}" --url /,/about [--parallel n]   one worktree + server per page
       ramah replay <run.json> [more.json ...]
       ramah apply <repo-run.json> <decisions.json> [--pr]   keep only the fixes a reviewer accepted
       ramah precision <decisions.json> [...]                share of fixes reviewers accepted
  --dry-run          scan and list the jobs a run would create; no LLM calls, no API key
  --fail-on <impact> exit 3 if violations at or above minor|moderate|serious|critical remain (CI gate)
  --fail-rules <r,r> exit 3 if any violation of these rules remains (e.g. image-alt,label)
  --crawl <n>        also fix up to n-1 same-origin pages linked from the start page
  --spa              with --crawl: also click buttons to find client-side routes (history.pushState)
  --vision           attach an element screenshot to alt-text jobs
  --cache            reuse identical LLM answers and verify verdicts from .ramah/ (fast, cheap re-runs)
  --mobile           scan, fix and verify at a phone viewport (390×844, touch)
  --incomplete       also fix contrast axe could not decide (text over images/gradients) with a proven solid background
  --both             desktop run that also verifies every fix on mobile and reports mobile before/after
  --report <file>    write a standalone HTML report for the site owner
  --summary-md <f>   write a Markdown summary (PR comment / CI job summary)
  --history <file>   append this run to a history file and show the trend in the report
  --pdf <file>       also write the HTML report as a PDF (Chromium print)
  --lang <en|id>     language of the HTML/PDF report (id: Bahasa Indonesia)
  --badge <file.svg> write a status badge (a11y | before → after) for the site's README
  --storage-state <f> load a Playwright storage state file (cookies/localStorage) to reach pages behind a login
  --sarif <file>     write remaining violations as SARIF 2.1.0 (GitHub code scanning upload)`;

let reportLang: 'en' | 'id' = 'en';

async function writeReports(runs: RunJson[], report?: string, summaryMd?: string, history?: string, pdf?: string, badge?: string, sarif?: string): Promise<void> {
  if (badge) {
    fs.mkdirSync(path.dirname(path.resolve(badge)), { recursive: true });
    fs.writeFileSync(badge, badgeSvg(runs));
    console.log(`wrote ${badge}`);
  }
  let points: HistoryPoint[] = [];
  if (history) points = appendHistory(history, runs);
  const html = report || pdf ? reportHtml(runs, undefined, points, reportLang) : '';
  for (const [file, text] of [
    [report, () => html],
    [summaryMd, () => reportMarkdown(runs, points)],
  ] as const) {
    if (!file) continue;
    fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
    fs.writeFileSync(file, text());
    console.log(`wrote ${file}`);
  }
  if (sarif) {
    fs.mkdirSync(path.dirname(path.resolve(sarif)), { recursive: true });
    fs.writeFileSync(sarif, sarifJson(runs));
    console.log(`wrote ${sarif}`);
  }
  if (pdf) {
    const { chromium } = await import('playwright');
    fs.mkdirSync(path.dirname(path.resolve(pdf)), { recursive: true });
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.setContent(html);
      await page.pdf({ path: pdf, format: 'A4', printBackground: true, margin: { top: '14mm', bottom: '14mm', left: '12mm', right: '12mm' } });
      console.log(`wrote ${pdf}`);
    } finally {
      await browser.close();
    }
  }
}


function parseImpact(v: string | undefined): Impact | undefined {
  if (v === undefined) return undefined;
  if (!IMPACTS.includes(v as Impact)) fail(`ramah: --fail-on must be one of ${IMPACTS.join(', ')}\n${USAGE}`, 2);
  return v as Impact;
}

function summary(m: Metrics, out: string): string {
  const after = m.remaining + m.newViolations;
  return `${m.before} → ${after} violating nodes · fixed ${m.fixed} (${m.toReview} to review) · needs human ${m.remaining} · rejected attempts ${m.rejectedAttempts} · run.json: ${out}`;
}

export function usageLine(u: RunJson['usage']): string {
  if (!u) return '';
  const models = Object.entries(u.byModel)
    .filter(([, m]) => m.calls > 0)
    .map(([k, m]) => `${k.replace(/^accounts\/fireworks\/models\//, '')}×${m.calls}`)
    .join(', ');
  return `LLM: ${u.calls} calls${u.cachedCalls ? ` (+${u.cachedCalls} cached)` : ''} · ${u.tokensIn.toLocaleString('en-US')} tokens in / ${u.tokensOut.toLocaleString('en-US')} out${models ? ` · ${models}` : ''}`;
}

function gate(m: Metrics, level: Impact | undefined): void {
  if (!level) return;
  const left = remainingAtOrAbove(m, level);
  if (left > 0) fail(`ramah: ${left} violation(s) at or above "${level}" remain (--fail-on)`, 3);
  console.log(`gate passed: no violations at or above "${level}"`);
}

function makeLlm(model: string | undefined, cache: boolean | undefined): Llm {
  const llm = fireworksLlm({ model: model ?? DEFAULT_MODEL });
  return cache ? cachedLlm(llm, path.join('.ramah', 'cache')) : llm;
}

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
    'auto-merge'?: boolean;
    only?: string;
    crawl?: string;
    vision?: boolean;
    cache?: boolean;
    'fail-on'?: string;
    'dry-run'?: boolean;
    report?: string;
    'summary-md'?: string;
    history?: string;
    pdf?: string;
    reviews?: string;
    badge?: string;
    mobile?: boolean;
    both?: boolean;
    incomplete?: boolean;
    'fail-rules'?: string;
    serve?: string;
    url?: string;
    parallel?: string;
    spa?: boolean;
    lang?: string;
    'storage-state'?: string;
    sarif?: string;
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
        'auto-merge': { type: 'boolean' },
        only: { type: 'string' },
        crawl: { type: 'string' },
        vision: { type: 'boolean' },
        cache: { type: 'boolean' },
        'fail-on': { type: 'string' },
        'dry-run': { type: 'boolean' },
        report: { type: 'string' },
        'summary-md': { type: 'string' },
        history: { type: 'string' },
        pdf: { type: 'string' },
        reviews: { type: 'string' },
        badge: { type: 'string' },
        mobile: { type: 'boolean' },
        both: { type: 'boolean' },
        incomplete: { type: 'boolean' },
        'fail-rules': { type: 'string' },
        serve: { type: 'string' },
        url: { type: 'string' },
        parallel: { type: 'string' },
        spa: { type: 'boolean' },
        lang: { type: 'string' },
        'storage-state': { type: 'string' },
        sarif: { type: 'string' },
      },
    });
    values = parsed.values;
    positionals = parsed.positionals;
  } catch (e) {
    fail(`ramah: ${(e as Error).message}\n${USAGE}`, 2);
  }

  const [first, second] = positionals;
  const failOn = parseImpact(values['fail-on']);
  if (values.lang && values.lang !== 'en' && values.lang !== 'id') fail(`ramah: --lang must be en or id\n${USAGE}`, 2);
  reportLang = (values.lang as 'en' | 'id') ?? 'en';
  const only = values.only?.split(',').map((r) => r.trim()).filter(Boolean);
  const failRules = values['fail-rules']?.split(',').map((r) => r.trim()).filter(Boolean);
  if (values['storage-state'] && !fs.existsSync(values['storage-state'])) {
    fail(`ramah: --storage-state file not found: ${values['storage-state']}\n${USAGE}`, 2);
  }

  if (first === 'replay') {
    if (!second) fail(`ramah: missing run.json for replay\n${USAGE}`, 2);
    const saved: RunJson[] = [];
    for (const file of positionals.slice(1)) {
      try {
        saved.push(JSON.parse(fs.readFileSync(file, 'utf8')));
      } catch (e) {
        fail(`ramah: could not read ${file}: ${(e as Error).message}`, 1);
      }
    }
    const dash = await startDashboard({ reviewsFile: values.reviews });
    dash.setRuns(saved);
    if (!values['no-open']) openBrowser(dash.url);
    console.log(`dashboard: ${dash.url} (Ctrl-C to quit)`);
    await new Promise(() => {});
  }

  if (first === 'precision') {
    const files = positionals.slice(1);
    if (!files.length) fail(`ramah: precision needs decisions.json files\n${USAGE}`, 2);
    let p;
    try {
      p = precision(files.map((f) => parseDecisions(fs.readFileSync(f, 'utf8'))));
    } catch (e) {
      fail(`ramah: ${(e as Error).message}`, 1);
    }
    const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
    const line = (r: { key: string; accepted: number; rejected: number; precision: number }) =>
      `  ${pct(r.precision).padStart(6)}  ${String(r.accepted).padStart(3)} accepted / ${String(r.rejected).padStart(3)} rejected  ${r.key}`;
    console.log(`precision ${pct(p.overall.precision)} (${p.overall.accepted} of ${p.overall.accepted + p.overall.rejected} reviewed fixes accepted)`);
    console.log('by rule:');
    for (const r of p.byRule) console.log(line(r));
    console.log('by model:');
    for (const r of p.byModel) console.log(line(r));
    return;
  }

  if (first === 'apply') {
    const [runFile, decFile] = positionals.slice(1);
    if (!runFile || !decFile) fail(`ramah: apply needs <repo-run.json> <decisions.json>\n${USAGE}`, 2);
    try {
      const run = JSON.parse(fs.readFileSync(runFile, 'utf8')) as RunJson;
      const res = await applyDecisions({ run, decisions: parseDecisions(fs.readFileSync(decFile, 'utf8')), pr: values.pr });
      const out = runFile.replace(/(\.json)?$/, '-reviewed.json');
      fs.writeFileSync(out, JSON.stringify(res.run, null, 2));
      console.log(`reverted ${res.reverted.length} rejected fix(es)` + (res.notReverted.length ? ` · could not revert ${res.notReverted.length}: ${res.notReverted.join('; ')}` : ''));
      console.log(summary(res.run.metrics, out));
      if (res.run.prUrl) console.log(`PR: ${res.run.prUrl}`);
    } catch (e) {
      const err = e as Error & { exitCode?: number };
      fail(`ramah: ${err.message.split('\n')[0]}`, err.exitCode === 2 ? 2 : 1);
    }
    return;
  }

  if (values.repo !== undefined) {
    if (!process.env.FIREWORKS_API_KEY) {
      fail('set FIREWORKS_API_KEY (see README)', 2);
    }
    const concurrency = parsePositiveInt(values.concurrency, '--concurrency');
    const repoName =
      values.repo.replace(/\.git$/, '').split(/[\/:]/).pop()?.replace(/[^a-zA-Z0-9.-]+/g, '-') || 'repo';
    const out = values.out ?? path.join('runs', `${repoName}-${stamp()}.json`);
    const llm = makeLlm(values.model, values.cache);
    const dash = values['no-open'] ? null : await startDashboard();
    if (dash) {
      openBrowser(dash.url + '/?live=1');
      console.log(`dashboard: ${dash.url} (Ctrl-C to quit)`);
    }
    if ((values.serve === undefined) !== (values.url === undefined)) fail(`ramah: --serve and --url go together\n${USAGE}`, 2);
    let run;
    try {
      const urls = (values.url ?? '').split(',').map((u) => u.trim()).filter(Boolean);
      run = values.serve ? await runFramework({
        input: values.repo,
        serve: values.serve,
        url: urls[0],
        urls,
        parallel: parsePositiveInt(values.parallel, '--parallel'),
        llm,
        vision: values.vision,
        storageState: values['storage-state'],
        pr: values.pr,
        onEvent: dash ? (e) => dash.emit(e) : undefined,
      }) : await runRepo({
        input: values.repo,
        llm,
        pr: values.pr,
        autoMerge: values['auto-merge'],
        assumePush: process.env.RAMAH_ASSUME_PUSH === '1',
        concurrency,
        vision: values.vision,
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
    console.log(summary(run.metrics, out));
    if (run.usage) console.log(usageLine(run.usage));
    if (run.prUrl) console.log(`PR: ${run.prUrl}`);
    await writeReports([run], values.report, values['summary-md'], values.history, values.pdf, values.badge);
    if (!dash) gate(run.metrics, failOn);
    if (dash) {
      dash.setRun(run);
      await new Promise(() => {});
    }
    return;
  }

  if (!first) fail(USAGE, 2);

  const concurrency = parsePositiveInt(values.concurrency, '--concurrency');
  const maxJobs = parsePositiveInt(values['max-jobs'], '--max-jobs');
  const crawl = parsePositiveInt(values.crawl, '--crawl') ?? 1;
  const target = resolveTarget(first);

  if (values['dry-run']) {
    const pages = crawl > 1 ? await collectLinks(target, crawl, values.spa, values['storage-state']) : [target];
    let total = 0;
    const md: string[] = ['## Ramah accessibility scan (dry run)', '', '| page | violating nodes | jobs |', '|---|---|---|'];
    for (const p of pages) {
      let r;
      try {
        r = await scanOnly(p, only, maxJobs, values.mobile, values['storage-state']);
      } catch (e) {
        fail(`ramah: could not load ${p}: ${String((e as Error)?.message ?? e).split('\n')[0]}`, 1);
      }
      total += r.nodes.length;
      md.push(`| ${p} | ${r.nodes.length} | ${r.jobs.length} |`);
      console.log(`${p}: ${r.nodes.length} violating nodes → ${r.jobs.length} jobs (${r.overLimit.length} over limit, ${r.unsupported.length} unsupported)`);
      const byRule = new Map<string, { nodes: number; impact: Impact }>();
      for (const n of r.nodes) {
        const e = byRule.get(n.ruleId) ?? { nodes: 0, impact: n.impact };
        e.nodes++;
        byRule.set(n.ruleId, e);
      }
      for (const [rule, e] of [...byRule].sort((a, b) => b[1].nodes - a[1].nodes)) {
        console.log(`  ${String(e.nodes).padStart(4)}  ${rule} (${e.impact})`);
      }
      if (failOn) {
        const at = r.nodes.filter((n) => IMPACTS.indexOf(n.impact) >= IMPACTS.indexOf(failOn)).length;
        if (at > 0) process.exitCode = 3;
      }
      if (failRules?.length && r.nodes.some((n) => failRules.includes(n.ruleId))) process.exitCode = 3;
    }
    if (pages.length > 1) console.log(`total: ${total} violating nodes on ${pages.length} pages`);
    md.push('', `**${total}** violating nodes on ${pages.length} page${pages.length === 1 ? '' : 's'}. Scan only: no fixes applied.`, '');
    if (values['summary-md']) {
      fs.mkdirSync(path.dirname(path.resolve(values['summary-md'])), { recursive: true });
      fs.writeFileSync(values['summary-md'], md.join('\n'));
      console.log(`wrote ${values['summary-md']}`);
    }
    if (failRules?.length && process.exitCode === 3) fail(`ramah: violations of ${failRules.join(', ')} found (--fail-rules)`, 3);
    if (process.exitCode === 3) fail(`ramah: violations at or above "${failOn}" found (--fail-on)`, 3);
    return;
  }

  if (!process.env.FIREWORKS_API_KEY) {
    fail('set FIREWORKS_API_KEY (see README)', 2);
  }

  const llm = makeLlm(values.model, values.cache);
  const pages = crawl > 1
    ? await collectLinks(target, crawl, values.spa, values['storage-state']).catch(() => [target])
    : [target];

  // With --no-open (CI, measure script) there is no dashboard and the CLI exits when the run ends.
  // ponytail: the dashboard streams the first page only; crawl runs are meant for CI and run.json files
  const dash = values['no-open'] ? null : await startDashboard({ reviewsFile: values.reviews });
  if (dash) {
    openBrowser(dash.url + '/?live=1');
    console.log(`dashboard: ${dash.url} (Ctrl-C to quit)`);
  }

  let firstRun;
  const allRuns: RunJson[] = [];
  const totals = { before: 0, after: 0, atOrAbove: 0 };
  for (const [i, pageUrl] of pages.entries()) {
    const out = values.out
      ? pages.length > 1
        ? values.out.replace(/(\.json)?$/, `-${i + 1}.json`)
        : values.out
      : defaultOut(pageUrl);
    let run;
    try {
      run = await runUrl({
        url: pageUrl,
        llm,
        concurrency,
        maxJobs,
        only,
        vision: values.vision,
        mobile: values.mobile,
        both: values.both,
        incomplete: values.incomplete,
        failRules,
        storageState: values['storage-state'],
        verifyCacheDir: values.cache ? path.join('.ramah', 'verify') : undefined,
        onEvent: dash && i === 0 ? (e) => dash.emit(e) : undefined,
      });
    } catch (e) {
      if (pages.length > 1 && i > 0) {
        console.error(`ramah: skipped ${pageUrl}: ${String((e as Error)?.message ?? e).split('\n')[0]}`);
        continue;
      }
      await dash?.close();
      const reason = String((e as Error)?.message ?? e).split('\n')[0].trim();
      fail(`ramah: could not load ${pageUrl}: ${reason}`, 1);
    }

    fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
    fs.writeFileSync(out, JSON.stringify(run, null, 2));
    console.log((pages.length > 1 ? `${pageUrl}\n  ` : '') + summary(run.metrics, out));
    if (run.usage) console.log((pages.length > 1 ? '  ' : '') + usageLine(run.usage));
    if (failRules?.length && run.failedRules) console.log(`${pages.length > 1 ? '  ' : ''}rules still failing: ${failRules.join(', ')} (${run.failedRules} nodes)`);
    if (run.incomplete) console.log(`${pages.length > 1 ? '  ' : ''}undecided contrast (text over images/gradients): ${run.incomplete.resolved} of ${run.incomplete.found} resolved`);
    if (run.mobile) console.log(`${pages.length > 1 ? '  ' : ''}mobile (390×844): ${run.mobile.before} → ${run.mobile.after} violating nodes${run.mobile.mobileOnly ? ` (${run.mobile.mobileOnly} only on mobile)` : ''}`);
    totals.before += run.metrics.before;
    totals.after += run.metrics.remaining + run.metrics.newViolations;
    if (failOn) totals.atOrAbove += remainingAtOrAbove(run.metrics, failOn);
    firstRun ??= run;
    allRuns.push(run);
  }
  if (pages.length > 1) console.log(`total: ${totals.before} → ${totals.after} violating nodes on ${pages.length} pages`);
  await writeReports(allRuns, values.report, values['summary-md'], values.history, values.pdf, values.badge, values.sarif);

  if (dash) {
    if (firstRun) dash.setRuns(allRuns);
    await new Promise(() => {});
  }
  if (failRules?.length) {
    const left = allRuns.reduce((n, r) => n + (r.failedRules ?? 0), 0);
    if (left > 0) fail(`ramah: ${left} violation(s) of ${failRules.join(', ')} remain (--fail-rules)`, 3);
    console.log(`gate passed: no ${failRules.join(', ')} violations`);
  }
  if (failOn) {
    if (totals.atOrAbove > 0) fail(`ramah: ${totals.atOrAbove} violation(s) at or above "${failOn}" remain (--fail-on)`, 3);
    console.log(`gate passed: no violations at or above "${failOn}"`);
  }
}

main().catch((e) => fail(`ramah: ${(e as Error)?.message ?? e}`, 1));
