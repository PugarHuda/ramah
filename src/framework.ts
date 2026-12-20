// Framework mode: fix a site whose HTML is produced by source files (JSX, Vue, Svelte, PHP, templates).
// Ramah runs the project's own dev server, maps each violating element back to the source file that
// renders it, asks for an edit in that file's syntax, writes it, waits for the server to pick it up,
// and keeps the edit only if a fresh scan proves the violation is gone and nothing new appeared.
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Page } from 'playwright';
import { scanPage, scanIncompleteContrast } from './scan.ts';
import { groupJobs } from './group.ts';
import { computeMetrics, settle } from './run.ts';
import { buildRepoMessages, metered, parseRepoEdit, type Llm } from './llm.ts';
import { scriptCheck, sourceEditCheck } from './guard.ts';
import { elementImage } from './vision.ts';
import { VISION_RULES } from './deterministic.ts';
import { applyEdit, cssColorEdit, git, openPr, prepareRepo } from './repo.ts';
import { nearestPassingColor, parseRatio } from './contrast.ts';
import { REVIEW_RULES, type Attempt, type JobResult, type RunEvent, type RunJson, type ViolationNode } from './types.ts';

const SOURCE_EXT = /\.(jsx|tsx|js|ts|vue|svelte|astro|php|html?|erb|hbs|handlebars|njk|liquid|twig|ejs|mustache|tpl)$/i;
const SKIP_DIRS = new Set(['node_modules', '.git', '.ramah', 'dist', 'build', '.next', '.nuxt', '.svelte-kit', 'out', 'coverage', 'vendor']);

export function listSources(dir: string): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    for (const ent of fs.readdirSync(path.join(dir, rel), { withFileTypes: true })) {
      if (SKIP_DIRS.has(ent.name) || ent.name.startsWith('.')) continue;
      const child = rel ? `${rel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) walk(child);
      else if (SOURCE_EXT.test(ent.name) && fs.statSync(path.join(dir, child)).size < 400_000) out.push(child);
    }
  };
  walk('');
  return out.sort();
}

/** Distinctive strings of an element that survive templating: classes, id, href/src, name, visible text. */
export function sourceTokens(html: string): string[] {
  const open = html.match(/^<[^>]*>/)?.[0] ?? html;
  const tokens: string[] = [];
  const attr = (n: string) => open.match(new RegExp(`\\s${n}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i'));
  for (const n of ['id', 'href', 'src', 'name', 'for', 'placeholder', 'action']) {
    const m = attr(n);
    const v = (m?.[2] ?? m?.[3] ?? '').trim();
    if (v && v !== '#' && v.length >= 2) tokens.push(v);
    // templates often build URLs in code (PHP get_stylesheet_directory_uri() . '/logo.png'): the file name survives
    if ((n === 'src' || n === 'href') && /\/[^/?#]+\.[a-z0-9]{2,5}([?#].*)?$/i.test(v)) {
      const base = v.split(/[?#]/)[0].split('/').pop()!;
      if (base.length >= 5 && base !== v) tokens.push(base);
    }
  }
  const cls = attr('class');
  for (const c of (cls?.[2] ?? cls?.[3] ?? '').split(/\s+/)) if (c.length >= 3) tokens.push(c);
  const text = html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  if (text.length >= 3) tokens.push(text.slice(0, 60));
  return [...new Set(tokens)];
}

/**
 * Rank source files by how many of the element's tokens they contain (rarer tokens weigh more).
 * Context tokens (from the parent element: sibling text, classes) break ties when the same component
 * markup appears in several files, and only count in files that already match the element itself.
 */
export function rankSources(
  files: { path: string; text: string }[],
  tokens: string[],
  context: string[] = [],
): { path: string; score: number }[] {
  const all = [...new Set([...tokens, ...context])];
  const df = new Map(all.map((t) => [t, files.filter((f) => f.text.includes(t)).length]));
  const ctx = context.filter((t) => !tokens.includes(t));
  return files
    .map((f) => {
      const own = tokens.reduce((s, t) => (f.text.includes(t) ? s + 1 / (df.get(t) || 1) : s), 0);
      const extra = own > 0 ? ctx.reduce((s, t) => (f.text.includes(t) ? s + 0.3 / (df.get(t) || 1) : s), 0) : 0;
      return { path: f.path, score: own + extra };
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score);
}

/** Tokens of the parent element without the element's own markup: nearby text and classes. */
export function contextTokens(parentHtml: string, ownHtml: string): string[] {
  const rest = parentHtml.replace(ownHtml, ' ');
  const out = new Set<string>();
  for (const m of rest.matchAll(/class(?:Name)?\s*=\s*"([^"]+)"/g)) for (const c of m[1].split(/\s+/)) if (c.length >= 3) out.add(c);
  for (const m of rest.matchAll(/\sid\s*=\s*"([^"]+)"/g)) out.add(m[1]);
  const text = rest.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  for (const piece of text.split(/(?<=[.!?])\s+|\s{2,}/)) if (piece.trim().length >= 4) out.add(piece.trim().slice(0, 60));
  return [...out];
}

function syntaxHint(file: string): string {
  const ext = path.extname(file).toLowerCase();
  if (['.jsx', '.tsx', '.js', '.ts'].includes(ext)) return 'This is a JSX/React source file: use JSX syntax (className, htmlFor, {...} expressions, self-closing tags). Edit the JSX that renders the element.';
  if (ext === '.vue') return 'This is a Vue single-file component: edit the <template> markup.';
  if (ext === '.svelte') return 'This is a Svelte component: edit its markup.';
  if (ext === '.php') return 'This is a PHP template: edit the HTML part, keep PHP code intact.';
  return `This is a ${ext.slice(1)} template: keep template tags intact and edit the markup.`;
}

function hintFor(job: { ruleId: string; nodes: ViolationNode[] }, file: string): string {
  const tw = /\b(text|bg)-(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}\b/;
  if (job.ruleId === 'color-contrast' && tw.test(job.nodes[0].html)) {
    return syntaxHint(file) + ' The element uses Tailwind colour utilities: swap the colour utility in className (for example text-gray-400 to text-gray-700) instead of adding a style.';
  }
  return syntaxHint(file);
}

async function waitForServer(url: string, ms: number, child?: ChildProcess): Promise<void> {
  const end = Date.now() + ms;
  for (;;) {
    if (child && child.exitCode !== null) throw new Error(`dev server exited with code ${child.exitCode}`);
    try {
      const r = await fetch(url);
      if (r.status < 500) return;
    } catch {}
    if (Date.now() > end) throw new Error(`dev server did not answer at ${url}`);
    await new Promise((r) => setTimeout(r, 300));
  }
}

const pageOpts = (o: { storageState?: string }) => (o.storageState ? { storageState: o.storageState } : {});

export interface FrameworkOptions {
  input: string; // repo path or GitHub name/URL
  serve: string; // dev server command, run in the repo
  url: string; // page served by it
  urls?: string[]; // several pages per run (default: [url])
  llm: Llm;
  pr?: boolean;
  maxJobs?: number;
  /** ms to wait after writing a file before re-scanning (hot reload). */
  reloadMs?: number;
  vision?: boolean;
  storageState?: string; // Playwright storage state file (cookies/localStorage) for pages behind a login
  branch?: string; // internal: worker branch name
  /** Pages at once when --serve has a {port} placeholder: each worker gets its own git worktree and dev server. */
  parallel?: number;
  onEvent?: (e: RunEvent) => void;
  gh?: (args: string[]) => string;
}

/**
 * Dev servers (Vite) inject each stylesheet as <style data-vite-dev-id="/abs/path/file.css">. Find the rule that sets
 * the element's colour, map a CSS-modules class (_muted_1odbf_1) back to its source name (.muted), and replace the
 * colour value in that source file. Returns null when the rule cannot be located exactly once.
 */
export async function devCssColorEdit(
  page: Page,
  target: string,
  hex: string,
  dir: string,
): Promise<{ file: string; oldText: string; newText: string; oldValue: string } | null> {
  const found: { file: string; selector: string } | null = await page
    .evaluate((t) => {
      const w = window as any;
      const el = w.__ramahResolve ? w.__ramahResolve(t) : document.querySelector(t);
      if (!el) return null;
      let last: { file: string; selector: string } | null = null;
      for (const sheet of Array.from(document.styleSheets)) {
        const owner = sheet.ownerNode as Element | null;
        const file = owner?.getAttribute?.('data-vite-dev-id') ?? '';
        if (!file) continue;
        let rules: CSSRuleList;
        try {
          rules = sheet.cssRules;
        } catch {
          continue;
        }
        for (const r of Array.from(rules)) {
          const sr = r as CSSStyleRule;
          if (!sr.selectorText || !sr.style?.color) continue;
          try {
            if (el.matches(sr.selectorText)) last = { file, selector: sr.selectorText };
          } catch {}
        }
      }
      return last;
    }, target)
    .catch(() => null);
  if (!found) return null;
  const realDir = fs.realpathSync(dir);
  let abs: string;
  try {
    abs = fs.realpathSync(found.file.replace(/^\/@fs\//, '/'));
  } catch {
    return null;
  }
  if (!abs.startsWith(realDir + path.sep) || !/\.(css|scss|sass|less)$/i.test(abs)) return null;
  // CSS modules: _local_hash_n → .local ; plain CSS keeps its selector
  const selector = found.selector.replace(/\._([A-Za-z][\w-]*?)_[a-z0-9]{5}(_\d+)?\b/g, '.$1');
  const text = fs.readFileSync(abs, 'utf8');
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*');
  const re = new RegExp(`(${esc}\\s*\\{[^}]*?(?:^|[;{\\s])color\\s*:\\s*)(#[0-9a-fA-F]{3,8}|[a-zA-Z]+|rgba?\\([^)]*\\))`, 'g');
  const matches = [...text.matchAll(re)];
  if (matches.length !== 1) return null;
  const m = matches[0];
  const start = m.index! + m[1].length;
  const newText = text.slice(0, start) + hex + text.slice(start + m[2].length);
  return { file: path.relative(realDir, abs).replace(/\\/g, '/'), oldText: text, newText, oldValue: m[2] };
}

async function freePort(): Promise<number> {
  const net = await import('node:net');
  return new Promise((resolve) => {
    const srv = net.createServer().listen(0, '127.0.0.1', () => {
      const p = (srv.address() as { port: number }).port;
      srv.close(() => resolve(p));
    });
  });
}

/**
 * Parallel framework mode. Each page runs in its own git worktree (its own copy of the sources) with its own
 * dev server, so workers never edit the same file. Worker branches are merged into Ramah's branch; a page whose
 * merge conflicts is reported "needs human", and every page is re-scanned on the merged sources before counting.
 */
async function runFrameworkParallel(opts: FrameworkOptions, paths: string[]): Promise<RunJson> {
  const { input, serve, pr = false } = opts;
  const t0 = Date.now();
  const { dir, remote } = await prepareRepo(input);
  const base = git(dir, ['rev-parse', 'HEAD']);
  {
    // the worker copies live under .ramah/ in the repo; never let git see them
    const common = path.resolve(dir, git(dir, ['rev-parse', '--git-common-dir']));
    const ex = path.join(common, 'info', 'exclude');
    fs.mkdirSync(path.dirname(ex), { recursive: true });
    const cur = fs.existsSync(ex) ? fs.readFileSync(ex, 'utf8') : '';
    if (!/^\.ramah\/?$/m.test(cur)) fs.appendFileSync(ex, '\n.ramah/\n');
  }
  const branch = `ramah/fixes-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`;
  const { pool } = await import('./run.ts');
  const workers = await pool(paths, Math.min(paths.length, opts.parallel ?? 3), async (p) => {
    const k = paths.indexOf(p);
    const wt = path.join(dir, '.ramah', 'worktrees', `w${k}`);
    fs.rmSync(wt, { recursive: true, force: true });
    git(dir, ['worktree', 'add', '-q', '-f', '--detach', wt, base]);
    // reuse installed dependencies instead of reinstalling per worker
    const nm = path.join(dir, 'node_modules');
    if (fs.existsSync(nm) && !fs.existsSync(path.join(wt, 'node_modules'))) {
      // keep the link out of git status (worktrees share the repo's info/exclude)
      const common = path.resolve(dir, git(dir, ['rev-parse', '--git-common-dir']));
      const ex = path.join(common, 'info', 'exclude');
      fs.mkdirSync(path.dirname(ex), { recursive: true });
      const cur = fs.existsSync(ex) ? fs.readFileSync(ex, 'utf8') : '';
      if (!/^node_modules$/m.test(cur)) fs.appendFileSync(ex, '\nnode_modules\n');
      fs.symlinkSync(nm, path.join(wt, 'node_modules'), 'junction');
    }
    const port = await freePort();
    const u = `http://127.0.0.1:${port}${p.startsWith('/') ? p : '/' + p}`;
    const run = await runFramework({ ...opts, input: wt, serve: serve.replace(/\{port\}/g, String(port)), url: u, urls: [u], pr: false, branch: `ramah/worker-${k}` });
    return { k, p, wt, run };
  });
  git(dir, ['checkout', '-B', branch, base]);
  const conflicts = new Set<number>();
  for (const w of workers) {
    if (!w.run.diff) continue;
    try {
      git(dir, ['-c', 'user.name=ramah', '-c', 'user.email=ramah@users.noreply.github.com', 'merge', '--no-edit', '-q', `ramah/worker-${w.k}`]);
    } catch {
      git(dir, ['merge', '--abort'], true);
      conflicts.add(w.k);
    }
  }
  // re-scan every page on the merged sources with one dev server
  const port = await freePort();
  const child = spawn(serve.replace(/\{port\}/g, String(port)), { cwd: dir, shell: true, stdio: 'ignore', detached: process.platform !== 'win32' });
  const browser = await chromium.launch();
  const baseline: ViolationNode[] = [];
  const final: ViolationNode[] = [];
  const jobs: JobResult[] = [];
  try {
    for (const w of workers) {
      const u = `http://127.0.0.1:${port}${w.p.startsWith('/') ? w.p : '/' + w.p}`;
      await waitForServer(u, 60_000, child);
      const scanEv = w.run.events.find((e) => e.type === 'scan') as any;
      for (const n of scanEv?.nodes ?? []) baseline.push({ ...n, page: w.p });
      const page = await browser.newPage(pageOpts(opts));
      await page.goto(u, { waitUntil: 'load' });
      await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
      await settle(page);
      for (const n of await scanPage(page)) final.push({ ...n, page: w.p });
      await page.close();
      for (const j of w.run.jobs) {
        const jj: JobResult = { ...j, job: { ...j.job, id: `w${w.k}-${j.job.id}`, nodes: j.job.nodes.map((n) => ({ ...n, page: w.p })) } };
        if (conflicts.has(w.k) && jj.accepted) {
          jj.status = 'needs_human';
          jj.reason = 'merge conflict with another page’s fix';
          delete jj.reviewLabel;
        }
        jobs.push(jj);
      }
    }
  } finally {
    await browser.close();
    try {
      if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      else process.kill(-child.pid!, 'SIGTERM');
    } catch {}
    for (const w of workers) git(dir, ['worktree', 'remove', '--force', w.wt], true);
    for (const w of workers) git(dir, ['branch', '-D', `ramah/worker-${w.k}`], true);
  }
  const key = (n: ViolationNode) => `${n.page ?? ''}|${n.ruleId}|${n.target}`;
  const metrics = computeMetrics(baseline, final, jobs, Date.now() - t0, key);
  const usage = workers.reduce(
    (acc, w) => {
      const u = w.run.usage;
      acc.calls += u?.calls ?? 0;
      acc.cachedCalls += u?.cachedCalls ?? 0;
      acc.tokensIn += u?.tokensIn ?? 0;
      acc.tokensOut += u?.tokensOut ?? 0;
      for (const [k, m] of Object.entries(u?.byModel ?? {})) {
        const t = (acc.byModel[k] ??= { calls: 0, tokensIn: 0, tokensOut: 0 });
        t.calls += m.calls;
        t.tokensIn += m.tokensIn;
        t.tokensOut += m.tokensOut;
      }
      return acc;
    },
    { calls: 0, cachedCalls: 0, tokensIn: 0, tokensOut: 0, byModel: {} } as NonNullable<RunJson['usage']>,
  );
  const diff = git(dir, ['diff', '--stat', '-p', `${base}..HEAD`], true);
  if (diff) fs.writeFileSync(path.resolve('ramah.patch'), git(dir, ['format-patch', '--stdout', `${base}..HEAD`]) + '\n');
  const run: RunJson = {
    version: 1,
    mode: 'repo',
    target: input,
    startedAt: new Date(t0).toISOString(),
    events: workers.flatMap((w) => w.run.events),
    jobs,
    metrics,
    beforeHtml: workers[0]?.run.beforeHtml ?? '',
    afterHtml: workers[0]?.run.afterHtml ?? '',
    diff,
    usage,
    repo: { dir: path.relative(process.cwd(), dir) || '.', branch, remote },
  };
  if (pr && diff) await openPr({ dir, branch, remote, input, run, gh: opts.gh });
  return run;
}

export async function runFramework(opts: FrameworkOptions): Promise<RunJson> {
  const paths0 = opts.urls?.length ? opts.urls : [opts.url];
  if (paths0.length > 1 && opts.serve.includes('{port}') && !opts.branch) return runFrameworkParallel(opts, paths0);
  const { input, serve, url, pr = false, maxJobs = 60, reloadMs = 800, onEvent } = opts;
  const { llm, usage } = metered(opts.llm);
  const t0 = Date.now();
  const startedAt = new Date().toISOString();
  const events: RunEvent[] = [];
  const emit = (e: any) => {
    const ev = structuredClone({ t: Date.now() - t0, ...e }) as RunEvent;
    events.push(ev);
    onEvent?.(ev);
  };

  const { dir, remote } = await prepareRepo(input);
  const branch = opts.branch ?? `ramah/fixes-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`;
  git(dir, ['checkout', '-B', branch]);
  // ponytail: shell command from the user's own CLI flag, run in their repo (like an npm script)
  const child = spawn(serve, { cwd: dir, shell: true, stdio: 'ignore', detached: process.platform !== 'win32' });
  const browser = await chromium.launch();
  const stop = () => {
    try {
      if (process.platform === 'win32') spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
      else process.kill(-child.pid!, 'SIGTERM');
    } catch {}
  };

  /** Contrast targets axe could not decide (e.g. transparent or near-invisible text). */
  const undecided = async (pageUrl: string): Promise<Set<string>> => {
    const page: Page = await browser.newPage(pageOpts(opts));
    try {
      await page.goto(pageUrl, { waitUntil: 'load', timeout: 30_000 });
      await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
      await settle(page);
      return new Set((await scanIncompleteContrast(page, true)).map((n) => n.target));
    } finally {
      await page.close();
    }
  };

  const scanFresh = async (pageUrl = url): Promise<{ nodes: ViolationNode[]; html: string }> => {
    const page: Page = await browser.newPage(pageOpts(opts));
    try {
      const resp = await page.goto(pageUrl, { waitUntil: 'load', timeout: 30_000 });
      if (!resp || resp.status() >= 400) throw new Error(`HTTP ${resp?.status() ?? 'no response'}`);
      // dev servers render client-side after the module graph loads; wait for the network to go quiet
      await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
      await settle(page);
      const nodes = await scanPage(page);
      return { nodes, html: await page.content() };
    } finally {
      await page.close();
    }
  };
  const count = (nodes: ViolationNode[]) => {
    const m = new Map<string, number>();
    for (const n of nodes) m.set(n.ruleId, (m.get(n.ruleId) ?? 0) + 1);
    return m;
  };

  try {
    const pages = opts.urls?.length ? opts.urls : [url];
    await waitForServer(pages[0], 60_000, child);
    const files = listSources(dir).map((p) => ({ path: p, text: fs.readFileSync(path.join(dir, p), 'utf8') }));
    const results: JobResult[] = [];
    const baselineAll: ViolationNode[] = [];
    const finalAll: ViolationNode[] = [];
    let beforeHtml = '';
    let afterHtml = '';
    let visionOk = !!opts.vision;
    let jobSeq = 0;

    for (const pageUrl of pages) {
      const base = await scanFresh(pageUrl);
      if (!beforeHtml) beforeHtml = base.html;
      for (const n of base.nodes) n.page = pageUrl;
      baselineAll.push(...base.nodes);
      emit({ type: 'scan', target: pageUrl, nodes: base.nodes });
      const { jobs, overLimit, unsupported } = groupJobs(base.nodes, maxJobs);
      for (const j of jobs) j.id = `${j.ruleId}-${jobSeq++}`;
      const images = new Map<string, string>();
      // parent markup per job: tie-breaker for the source mapping
      const parents = new Map<string, string>();
      {
        const cp = await browser.newPage(pageOpts(opts));
        await cp.goto(pageUrl, { waitUntil: 'load' }).catch(() => {});
        await cp.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
        for (const j of jobs) {
          const html = await cp
            .evaluate((t) => {
              const w = window as any;
              const el = w.__ramahResolve ? w.__ramahResolve(t) : document.querySelector(t);
              return (el?.parentElement?.outerHTML ?? '').slice(0, 3000);
            }, j.nodes[0].target)
            .catch(() => '');
          parents.set(j.id, html);
        }
        await cp.close();
      }
      if (opts.vision) {
        const vp = await browser.newPage(pageOpts(opts));
        await vp.goto(pageUrl, { waitUntil: 'load' });
        await settle(vp);
        for (const j of jobs) {
          if (!VISION_RULES.includes(j.ruleId) && !/<img\b/i.test(j.nodes[0].html)) continue;
          const img = await elementImage(vp, j.nodes[0].target);
          if (img) images.set(j.id, img);
        }
        await vp.close();
      }
      for (const n of [...unsupported, ...overLimit]) {
        const r: JobResult = { job: { id: `skipped-${results.length}`, ruleId: n.ruleId, nodes: [n] }, status: 'needs_human', attempts: [], reason: n.unsupported ?? 'over job limit (--max-jobs)' };
        results.push(r);
        emit({ type: 'done', result: r });
      }

      let current = base.nodes;
      // Sequential: every job edits the live tree that the one dev server renders.
      for (const job of jobs) {
        emit({ type: 'working', jobId: job.id });
        const attempts: Attempt[] = [];
        const finish = (r: JobResult) => {
          results.push(r);
          emit({ type: 'done', result: r });
        };

        // Contrast first: computed, never sent to a model. The colour is written into the stylesheet
        // the browser actually matched (CSS via CDP, or the inline <style> of a component file).
        if (job.ruleId === 'color-contrast') {
          const d = job.nodes[0].data;
          if (d?.fgColor && d?.bgColor && d?.expectedContrastRatio) {
            const start = Date.now();
            let hex = '';
            let css: Awaited<ReturnType<typeof cssColorEdit>> = null;
            try {
              hex = nearestPassingColor(d.fgColor, d.bgColor, parseRatio(d.expectedContrastRatio));
              const u = new URL(pageUrl);
              const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '');
              css = await cssColorEdit(browser, u.origin, dir, rel, job.nodes[0].target, hex);
            } catch {}
            if (!css && hex) {
              // dev-server stylesheets (Vite, incl. CSS modules): edit the source file the rule came from
              const vp = await browser.newPage(pageOpts(opts));
              try {
                await vp.goto(pageUrl, { waitUntil: 'load' });
                await vp.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
                css = await devCssColorEdit(vp, job.nodes[0].target, hex, dir);
              } catch {
              } finally {
                await vp.close();
              }
            }
            if (css) {
              const abs = path.join(dir, css.file);
              fs.writeFileSync(abs, css.newText);
              await new Promise((r) => setTimeout(r, reloadMs));
              const after = await scanFresh(pageUrl).catch(() => ({ nodes: null as ViolationNode[] | null, html: '' }));
              const before = count(current);
              const now = after.nodes ? count(after.nodes) : null;
              const risen = now ? [...now].filter(([r, c]) => c > (before.get(r) ?? 0)).map(([r]) => r) : [];
              const ok = now && (before.get(job.ruleId) ?? 0) - (now.get(job.ruleId) ?? 0) >= job.nodes.length && !risen.length;
              if (ok) {
                current = after.nodes!;
                const f = files.find((x) => x.path === css!.file);
                if (f) f.text = css.newText;
                const attempt: Attempt = {
                  n: 1,
                  model: 'deterministic',
                  ms: Date.now() - start,
                  edit: { file: css.file, search: css.oldValue, replace: hex, explanation: `set ${css.oldValue} to ${hex} in ${css.file}`, confidence: 'high', needs_human_reason: null },
                };
                attempts.push(attempt);
                emit({ type: 'attempt', jobId: job.id, attempt });
                finish({ job, status: 'review', attempts, accepted: attempt, reviewLabel: 'brand color changed: review' });
                continue;
              }
              fs.writeFileSync(abs, css.oldText); // restore: never leave an unproven edit on disk
            }
          }
        }

        const ranked =
          job.nodes[0].target === 'html' || job.ruleId === 'document-title'
            ? files.filter((f) => /<html[\s>]/i.test(f.text)).map((f) => ({ path: f.path, score: 1 }))
            : rankSources(files, sourceTokens(job.nodes[0].html), contextTokens(parents.get(job.id) ?? '', job.nodes[0].html));
        if (!ranked.length) {
          finish({ job, status: 'needs_human', attempts, reason: 'could not find the source file that renders this element' });
          continue;
        }
        const file = ranked[0].path;
        const abs = path.join(dir, file);
        const feedback: string[] = [];
        let done = false;
        for (let n = 1; n <= 3 && !done; n++) {
          const start = Date.now();
          const original = fs.readFileSync(abs, 'utf8');
          let model = 'unknown';
          let attempt: Attempt;
          try {
            const image = visionOk ? images.get(job.id) : undefined;
            let usedImage = !!image;
            let res;
            try {
              res = await llm(buildRepoMessages(job, file, original, feedback, hintFor(job, file), image));
            } catch (e) {
              if (!image) throw e;
              usedImage = false;
              // the routed model refused this image: retry this call as text only
              res = await llm(buildRepoMessages(job, file, original, feedback, hintFor(job, file)));
            }
            model = (res.model || 'unknown') + (usedImage ? ' +vision' : '');
            const edit = parseRepoEdit(res.text);
            if (edit.needs_human_reason) {
              attempt = { n, model, ms: Date.now() - start, edit, explanation: edit.explanation };
              attempts.push(attempt);
              emit({ type: 'attempt', jobId: job.id, attempt });
              finish({ job, status: 'needs_human', attempts, reason: edit.needs_human_reason });
              done = true;
              break;
            }
            attempt = { n, model, ms: 0, edit, explanation: edit.explanation };
            const rejected =
              edit.file.replace(/^\.\//, '').replace(/\\/g, '/') !== file
                ? `edit targets ${edit.file}, expected ${file}`
                : scriptCheck(edit.replace) ?? sourceEditCheck(edit.search, edit.replace);
            const applied = rejected ? null : applyEdit(original, edit);
            if (rejected || !applied || !applied.ok) {
              attempt.rejected = rejected ?? (applied && !applied.ok ? applied.reason : 'edit failed');
            } else {
              fs.writeFileSync(abs, applied.text);
              await new Promise((r) => setTimeout(r, reloadMs));
              const after = await scanFresh(pageUrl).catch((e) => ({ nodes: null as ViolationNode[] | null, html: '', err: (e as Error).message }));
              // a contrast "fix" must make axe pass the node, not merely stop failing it
              // fail closed: if the decidability check itself fails, the edit is not accepted
              let undecidedNow = new Set<string>();
              let undecidedError = '';
              if (job.ruleId === 'color-contrast' && after.nodes) {
                try {
                  undecidedNow = await undecided(pageUrl);
                } catch (e) {
                  undecidedError = (e as Error).message;
                }
              }
              if (!after.nodes) attempt.rejected = `page failed after the edit: ${(after as any).err}`;
              else if (undecidedError) attempt.rejected = `could not verify contrast decidability: ${undecidedError}`;
              else {
                const before = count(current);
                const now = count(after.nodes);
                const risen = [...now].filter(([r, c]) => c > (before.get(r) ?? 0)).map(([r]) => r);
                if ((before.get(job.ruleId) ?? 0) - (now.get(job.ruleId) ?? 0) < job.nodes.length) attempt.rejected = `rule ${job.ruleId} still failing`;
                else if (risen.length) attempt.rejected = `introduced new violations: ${risen.join(', ')}`;
                else if (
                  job.ruleId === 'color-contrast' &&
                  job.nodes.some((nd) => undecidedNow.has(nd.target))
                )
                  attempt.rejected = 'contrast is no longer failing but axe cannot decide it (transparent or hidden text?)';
                else current = after.nodes;
              }
              if (attempt.rejected) fs.writeFileSync(abs, original); // revert: never leave an unproven edit on disk
              else {
                const f = files.find((x) => x.path === file);
                if (f) f.text = applied.text;
              }
            }
          } catch (e) {
            attempt = { n, model, ms: 0, rejected: `invalid response: ${(e as Error).message}` };
          }
          attempt.ms = Date.now() - start;
          attempts.push(attempt);
          emit({ type: 'attempt', jobId: job.id, attempt });
          if (attempt.rejected) {
            feedback.push(attempt.rejected);
            continue;
          }
          const review = REVIEW_RULES.includes(job.ruleId);
          finish({ job, status: review ? 'review' : 'fixed', attempts, accepted: attempt, ...(review ? { reviewLabel: 'review suggested' } : {}) });
          done = true;
        }
        if (!done) finish({ job, status: 'needs_human', attempts, reason: 'all attempts rejected' });
      }
      const final = await scanFresh(pageUrl);
      for (const n of final.nodes) n.page = pageUrl;
      finalAll.push(...final.nodes);
      if (pageUrl === pages[0]) afterHtml = final.html;
    }

    const key = (n: ViolationNode) => `${n.page ?? ''}|${n.ruleId}|${n.target}`;
    const metrics = computeMetrics(baselineAll, finalAll, results, Date.now() - t0, key);
    emit({ type: 'final', metrics });

    let diff = '';
    if (git(dir, ['status', '--porcelain'], true) !== '') {
      git(dir, ['add', '-A']);
      git(dir, ['-c', 'commit.gpgsign=false', 'commit', '-m', `ramah: fix ${metrics.fixed} accessibility violations`, '-m', 'Co-Authored-By: Claude via Fireworks Nexus Auto']);
      diff = git(dir, ['show', '--stat', '-p', 'HEAD']);
      fs.writeFileSync(path.resolve('ramah.patch'), git(dir, ['format-patch', '-1', '--stdout']) + '\n');
    }
    const run: RunJson = {
      version: 1,
      mode: 'repo',
      target: input,
      startedAt,
      events,
      jobs: results,
      metrics,
      beforeHtml,
      afterHtml,
      diff,
      usage,
      repo: { dir: path.relative(process.cwd(), dir) || '.', branch, remote },
    };
    if (pr && diff) await openPr({ dir, branch, remote, input, run, gh: opts.gh });
    return run;
  } finally {
    await browser.close();
    stop();
  }
}
