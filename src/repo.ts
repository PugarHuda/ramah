import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium, type Browser, type Page } from 'playwright';
import { scanPage, nodeKey } from './scan.ts';
import { groupJobs } from './group.ts';
import { nearestPassingColor, parseRatio } from './contrast.ts';
import { buildRepoMessages, parseRepoEdit, metered, type Llm } from './llm.ts';
import { VISION_RULES, looksDisabled } from './deterministic.ts';
import { elementImage } from './vision.ts';
import { collectFacts } from './apply.ts';
import { guard, scriptCheck, type Facts } from './guard.ts';
import { computeMetrics, pool, settle } from './run.ts';
import {
  REVIEW_RULES,
  type Attempt,
  type Job,
  type JobResult,
  type RepoEdit,
  type RunEvent,
  type RunJson,
  type ViolationNode,
} from './types.ts';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

export function git(cwd: string, args: string[], allowFail = false): string {
  try {
    return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 }).trim();
  } catch (e) {
    if (allowFail) return '';
    const stderr = String((e as any)?.stderr ?? '').trim();
    throw new Error(`git ${args[0]} failed: ${stderr || (e as Error).message}`);
  }
}

export async function prepareRepo(input: string): Promise<{ dir: string; remote: string | null }> {
  const isUrl = /^(https?:\/\/|git@|ssh:\/\/)/.test(input);
  if (isUrl) {
    const name = input.replace(/\.git$/, '').split(/[\/:]/).pop() || 'repo';
    const dir = path.resolve('.ramah', 'work', name);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    execFileSync('git', ['clone', '--depth', '1', input, dir], { stdio: 'pipe' });
    return { dir, remote: git(dir, ['remote', 'get-url', 'origin'], true) || null };
  }
  if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(input) && !fs.existsSync(input)) {
    return prepareRepo(`https://github.com/${input}.git`);
  }
  const dir = path.resolve(input);
  if (!fs.existsSync(dir)) throw new Error(`repo not found: ${input}`);
  if (git(dir, ['rev-parse', '--is-inside-work-tree'], true) !== 'true') {
    throw new Error(`not a git repository: ${input}`);
  }
  if (git(dir, ['status', '--porcelain'], true) !== '') throw new Error('working tree not clean');
  return { dir, remote: git(dir, ['remote', 'get-url', 'origin'], true) || null };
}

export async function serveStatic(dir: string): Promise<{ baseUrl: string; close(): Promise<void> }> {
  const root = path.resolve(dir);
  const realRoot = fs.realpathSync(root);
  const server = http.createServer((req, res) => {
    let pathname: string;
    try {
      pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
    } catch {
      res.writeHead(400);
      res.end('bad request');
      return;
    }
    if (pathname === '/') pathname = '/index.html';
    const resolved = path.resolve(root, '.' + pathname);
    if (resolved !== root && !resolved.startsWith(root + path.sep)) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('forbidden');
      return;
    }
    // Refuse symlinks that escape the served root.
    let real: string;
    try {
      real = fs.realpathSync(resolved);
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('not found');
      return;
    }
    if (real !== realRoot && !real.startsWith(realRoot + path.sep)) {
      res.writeHead(403, { 'Content-Type': 'text/plain' });
      res.end('forbidden');
      return;
    }
    fs.readFile(real, (err, data) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('not found');
        return;
      }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(real).toLowerCase()] ?? 'application/octet-stream' });
      res.end(data);
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const port = (server.address() as { port: number }).port;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

export function listHtml(dir: string): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    const abs = path.join(dir, rel);
    for (const ent of fs.readdirSync(abs, { withFileTypes: true })) {
      if (ent.name === 'node_modules' || ent.name === '.git' || ent.name === '.ramah') continue;
      const childRel = rel ? `${rel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) walk(childRel);
      else if (ent.isFile() && /\.html?$/i.test(ent.name)) out.push(childRel);
    }
  };
  walk('');
  return out.sort();
}

export function applyEdit(text: string, edit: RepoEdit): { ok: true; text: string } | { ok: false; reason: string } {
  if (edit.search === '') return { ok: false, reason: 'search text must occur exactly once (found 0)' };
  const first = text.indexOf(edit.search);
  let count = 0;
  if (first >= 0) {
    let i = first;
    while (i >= 0) {
      count++;
      i = text.indexOf(edit.search, i + edit.search.length);
    }
  }
  if (count !== 1) return { ok: false, reason: `search text must occur exactly once (found ${count})` };
  return { ok: true, text: text.slice(0, first) + edit.replace + text.slice(first + edit.search.length) };
}

function countRules(nodes: ViolationNode[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const n of nodes) m.set(n.ruleId, (m.get(n.ruleId) ?? 0) + 1);
  return m;
}

export function pageKey(n: ViolationNode): string {
  return `${n.page ?? ''}|${nodeKey(n)}`;
}

function encodePage(page: string): string {
  return page.split('/').map(encodeURIComponent).join('/');
}

function windowAround(text: string, needle: string, size = 4096): string {
  const i = text.indexOf(needle);
  if (i < 0) return text.slice(0, size * 2);
  return text.slice(Math.max(0, i - size), i + needle.length + size);
}

function stampDate(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}`;
}

export function prBody(run: RunJson): string {
  const m = run.metrics;
  const after = m.remaining + m.newViolations;
  const lines: string[] = [];
  lines.push('## Ramah: accessibility fixes', '');
  lines.push(
    `**${m.before} → ${after} violating nodes** · fixed ${m.fixed} (${m.toReview} to review) · needs human ${m.remaining} · rejected attempts ${m.rejectedAttempts} · new violations ${m.newViolations}`,
    '',
  );
  lines.push('| Impact | Before | After |', '|---|---|---|');
  for (const k of ['critical', 'serious', 'moderate', 'minor'] as const) {
    lines.push(`| ${k} | ${m.byImpact[k].before} | ${m.byImpact[k].after} |`);
  }
  lines.push(`| **Total** | **${m.before}** | **${after}** |`, '');

  lines.push('### Fixed changes', '');
  const fixedJobs = run.jobs.filter((j) => j.accepted && (j.status === 'fixed' || j.status === 'review'));
  const byRule = new Map<string, JobResult[]>();
  for (const j of fixedJobs) {
    const list = byRule.get(j.job.ruleId);
    if (list) list.push(j);
    else byRule.set(j.job.ruleId, [j]);
  }
  if (!byRule.size) lines.push('None.');
  for (const [rule, list] of byRule) {
    lines.push(`#### ${rule}`, '');
    for (const j of list) {
      const a = j.accepted!;
      const file = a.edit?.file ?? j.job.nodes[0]?.page ?? '';
      const target = j.job.nodes.map((n) => n.target).join(', ');
      const conf = a.edit?.confidence ?? 'high';
      lines.push(
        `- \`${file}\` · \`${target}\` — ${a.explanation ?? ''} (model: \`${a.model}\`, confidence: ${conf})${j.reviewLabel ? ` — _${j.reviewLabel}_` : ''}`,
      );
    }
    lines.push('');
  }

  lines.push('### Needs human review', '');
  const nh = run.jobs.filter((j) => j.status === 'needs_human');
  if (!nh.length) lines.push('None.');
  else {
    for (const j of nh) {
      const file = j.job.nodes[0]?.page ?? '';
      const target = j.job.nodes.map((n) => n.target).join(', ');
      lines.push(`- \`${file}\` · \`${j.job.ruleId}\` · \`${target}\` — ${j.reason ?? 'needs human'}`);
    }
  }
  lines.push('', '---', 'Generated by Ramah — every fix re-verified with axe-core', '');
  return lines.join('\n');
}

export interface RepoOptions {
  input: string;
  llm: Llm;
  pr?: boolean;
  /** With --pr: merge immediately, but only when every accepted fix is status "fixed" (none for review) and nothing remains. */
  autoMerge?: boolean;
  /** Skip the `gh repo view` permission pre-check (the GitHub Actions token reports READ there even with contents: write; a real push still fails if not allowed). */
  assumePush?: boolean;
  concurrency?: number;
  vision?: boolean;
  onEvent?: (e: RunEvent) => void;
  /** Injectable `gh` runner for tests; defaults to the real `gh` CLI in the repo dir. */
  gh?: (args: string[]) => string;
}

type DistributiveOmit<T, K extends PropertyKey> = T extends any ? Omit<T, K> : never;
type EventInput = DistributiveOmit<RunEvent, 't'>;

export async function runRepo(opts: RepoOptions): Promise<RunJson> {
  const { input, pr = false, concurrency = 5, vision = false, onEvent } = opts;
  let visionOk = vision;
  const { llm, usage } = metered(opts.llm);
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  const events: RunEvent[] = [];
  const emit = (e: EventInput) => {
    const ev = structuredClone({ t: Date.now() - t0, ...e }) as RunEvent;
    events.push(ev);
    onEvent?.(ev);
  };

  const { dir, remote } = await prepareRepo(input);
  const branch = `ramah/fixes-${stampDate()}`;
  git(dir, ['checkout', '-B', branch]);
  const srv = await serveStatic(dir);
  const browser = await chromium.launch();

  const withPage = async <T>(url: string, fn: (page: Page) => Promise<T>): Promise<T> => {
    const ctx = await browser.newContext();
    try {
      const page = await ctx.newPage();
      const resp = await page.goto(url, { waitUntil: 'load', timeout: 30_000 });
      if (!resp || resp.status() >= 400) throw new Error(`HTTP ${resp?.status() ?? 'no response'}`);
      await settle(page);
      return await fn(page);
    } finally {
      await ctx.close();
    }
  };

  try {
    const pages = listHtml(dir);
    if (!pages.length) throw new Error('no .html files found in repo');
    const urlOf = (page: string) => `${srv.baseUrl}/${encodePage(page)}`;

    const baselineByPage = new Map<string, ViolationNode[]>();
    const finalByPage = new Map<string, ViolationNode[]>();
    const beforeTextByPage = new Map<string, string>();
    const baselineCounts = new Map<string, Map<string, number>>();
    const factsBefore = new Map<string, Facts[]>();
    const contexts = new Map<string, string>();
    const images = new Map<string, string>();

    const jobs: Job[] = [];
    const immediate: JobResult[] = [];
    let jobIndex = 0;
    let unsupportedIndex = 0;
    let overLimitIndex = 0;

    for (const page of pages) {
      const filePath = path.join(dir, page);
      const raw = fs.readFileSync(filePath, 'utf8');
      beforeTextByPage.set(page, raw);
      await withPage(urlOf(page), async (p) => {
        const nodes = await scanPage(p);
        for (const n of nodes) n.page = page;
        baselineByPage.set(page, nodes);
        baselineCounts.set(page, countRules(nodes));
        const grouped = groupJobs(nodes, 60);
        for (const j of grouped.jobs) {
          j.id = `${j.ruleId}-${jobIndex++}`;
          jobs.push(j);
          const list: Facts[] = [];
          for (const n of j.nodes) list.push(await collectFacts(p, n.target));
          factsBefore.set(j.id, list);
          const parentHtml = await p.evaluate((target) => {
            const w = window as any;
            const el = w.__ramahResolve ? w.__ramahResolve(target) : document.querySelector(target);
            const parent = el?.parentElement;
            return (parent ? parent.outerHTML : el?.outerHTML ?? '').slice(0, 2000);
          }, j.nodes[0].target);
          contexts.set(j.id, parentHtml);
          if (vision && (VISION_RULES.includes(j.ruleId) || /<img\b/i.test(j.nodes[0].html))) {
            const img = await elementImage(p, j.nodes[0].target);
            if (img) images.set(j.id, img);
          }
        }
        for (const n of grouped.unsupported) {
          const r: JobResult = {
            job: { id: `unsupported-${unsupportedIndex++}`, ruleId: n.ruleId, nodes: [n] },
            status: 'needs_human',
            attempts: [],
            reason: n.unsupported,
          };
          immediate.push(r);
          emit({ type: 'done', result: r });
        }
        for (const n of grouped.overLimit) {
          const r: JobResult = {
            job: { id: `overlimit-${overLimitIndex++}`, ruleId: n.ruleId, nodes: [n] },
            status: 'needs_human',
            attempts: [],
            reason: 'over job limit (--max-jobs)',
          };
          immediate.push(r);
          emit({ type: 'done', result: r });
        }
      });
    }
    for (const page of pages) finalByPage.set(page, baselineByPage.get(page)!);

    emit({ type: 'scan', target: input, nodes: pages.flatMap((p) => baselineByPage.get(p)!) });

    // Verify a candidate file text for a page without touching disk.
    const verifyText = async (
      job: Job,
      page: string,
      editedText: string,
      beforeFacts: Facts[],
    ): Promise<{ ok: true } | { ok: false; reason: string }> => {
      const url = urlOf(page);
      const ctx = await browser.newContext();
      try {
        const p = await ctx.newPage();
        await p.route(url, (r) => r.fulfill({ body: editedText, contentType: 'text/html; charset=utf-8' }));
        const resp = await p.goto(url, { waitUntil: 'load', timeout: 30_000 });
        if (!resp || resp.status() >= 400) return { ok: false, reason: `verify error: HTTP ${resp?.status() ?? 'no response'}` };
        await settle(p);
        for (let i = 0; i < job.nodes.length; i++) {
          const after = await collectFacts(p, job.nodes[i].target);
          const reason = guard(beforeFacts[i], after);
          if (reason) return { ok: false, reason };
        }
        const scan = await scanPage(p);
        const counts = countRules(scan);
        const base = baselineCounts.get(page) ?? new Map<string, number>();
        const baseRule = base.get(job.ruleId) ?? 0;
        const nowRule = counts.get(job.ruleId) ?? 0;
        if (baseRule - nowRule < job.nodes.length) {
          return { ok: false, reason: `rule ${job.ruleId} still failing` };
        }
        const risen: string[] = [];
        for (const [r, c] of counts) if (c > (base.get(r) ?? 0)) risen.push(r);
        if (risen.length) return { ok: false, reason: `introduced new violations: ${risen.join(', ')}` };
        return { ok: true };
      } finally {
        await ctx.close();
      }
    };

    const tryVerifyText = async (
      job: Job,
      page: string,
      editedText: string,
      beforeFacts: Facts[],
    ): Promise<{ ok: true } | { ok: false; reason: string }> => {
      try {
        return await verifyText(job, page, editedText, beforeFacts);
      } catch (e) {
        return { ok: false, reason: `verify error: ${(e as Error).message}` };
      }
    };

    const processJob = async (job: Job): Promise<JobResult> => {
      emit({ type: 'working', jobId: job.id });
      const page = job.nodes[0].page!;
      const fileText = beforeTextByPage.get(page) ?? fs.readFileSync(path.join(dir, page), 'utf8');
      const llmText = fileText.length > 60 * 1024 ? windowAround(fileText, job.nodes[0].html) : fileText;
      const beforeFacts = factsBefore.get(job.id) ?? [];
      const attempts: Attempt[] = [];
      const feedback: string[] = [];
      const finish = (result: JobResult): JobResult => {
        emit({ type: 'done', result });
        return result;
      };

      for (let n = 1; n <= 3; n++) {
        const start = Date.now();
        let text = '';
        let model = 'unknown';
        try {
          const image = visionOk ? images.get(job.id) : undefined;
          let usedImage = !!image;
          let res;
          try {
            res = await llm(buildRepoMessages(job, page, llmText, feedback, undefined, image));
          } catch (e) {
            if (!image) throw e;
            usedImage = false;
            // the routed model refused this image: retry this call as text only
            res = await llm(buildRepoMessages(job, page, llmText, feedback));
          }
          text = res.text;
          model = (res.model || 'unknown') + (usedImage ? ' +vision' : '');
        } catch (e) {
          const attempt: Attempt = { n, model, ms: Date.now() - start, rejected: `invalid response: ${(e as Error).message}` };
          attempts.push(attempt);
          emit({ type: 'attempt', jobId: job.id, attempt });
          feedback.push(attempt.rejected!);
          continue;
        }
        let edit: RepoEdit;
        try {
          edit = parseRepoEdit(text);
        } catch (e) {
          const attempt: Attempt = { n, model, ms: Date.now() - start, rejected: `invalid response: ${(e as Error).message}` };
          attempts.push(attempt);
          emit({ type: 'attempt', jobId: job.id, attempt });
          feedback.push(attempt.rejected!);
          continue;
        }
        if (edit.needs_human_reason) {
          const attempt: Attempt = { n, model, ms: Date.now() - start, edit, explanation: edit.explanation };
          attempts.push(attempt);
          emit({ type: 'attempt', jobId: job.id, attempt });
          return finish({ job, status: 'needs_human', attempts, reason: edit.needs_human_reason });
        }
        const normalize = (f: string) => f.replace(/^\.\//, '').replace(/\\/g, '/');
        if (normalize(edit.file) !== page) {
          const reason = `edit targets ${edit.file}, expected ${page}`;
          const attempt: Attempt = { n, model, ms: Date.now() - start, edit, explanation: edit.explanation, rejected: reason };
          attempts.push(attempt);
          emit({ type: 'attempt', jobId: job.id, attempt });
          feedback.push(reason);
          continue;
        }
        const scriptReason = scriptCheck(edit.replace);
        if (scriptReason) {
          const attempt: Attempt = { n, model, ms: Date.now() - start, edit, explanation: edit.explanation, rejected: scriptReason };
          attempts.push(attempt);
          emit({ type: 'attempt', jobId: job.id, attempt });
          feedback.push(scriptReason);
          continue;
        }
        const applied = applyEdit(fileText, edit);
        if (!applied.ok) {
          const attempt: Attempt = { n, model, ms: Date.now() - start, edit, explanation: edit.explanation, rejected: applied.reason };
          attempts.push(attempt);
          emit({ type: 'attempt', jobId: job.id, attempt });
          feedback.push(applied.reason);
          continue;
        }
        const v = await tryVerifyText(job, page, applied.text, beforeFacts);
        const attempt: Attempt = { n, model, ms: Date.now() - start, edit, explanation: edit.explanation };
        if (!v.ok) {
          attempt.rejected = v.reason;
          attempts.push(attempt);
          emit({ type: 'attempt', jobId: job.id, attempt });
          feedback.push(v.reason);
          continue;
        }
        attempts.push(attempt);
        emit({ type: 'attempt', jobId: job.id, attempt });
        const isReview = REVIEW_RULES.includes(job.ruleId);
        const result: JobResult = { job, status: isReview ? 'review' : 'fixed', attempts, accepted: attempt };
        if (isReview) result.reviewLabel = 'review suggested';
        return finish(result);
      }
      return finish({ job, status: 'needs_human', attempts, reason: 'all attempts rejected' });
    };

    const nonContrastJobs = jobs.filter((j) => j.ruleId !== 'color-contrast');
    const contrastJobs = jobs.filter((j) => j.ruleId === 'color-contrast');
    const nonContrastResults = await pool(nonContrastJobs, concurrency, processJob);

    // Step 4: write accepted edits per file, sequentially; rescan changed pages from disk.
    const rescanPage = async (page: string): Promise<ViolationNode[]> => {
      const nodes = await withPage(urlOf(page), (p) => scanPage(p));
      for (const n of nodes) n.page = page;
      return nodes;
    };
    const rescanAll = async (): Promise<Map<string, ViolationNode[]>> => {
      const m = new Map<string, ViolationNode[]>();
      for (const page of pages) m.set(page, await rescanPage(page));
      return m;
    };

    for (const page of pages) {
      const accepted = nonContrastResults.filter(
        (r) => r.accepted && (r.status === 'fixed' || r.status === 'review') && r.job.nodes[0].page === page,
      );
      if (!accepted.length) continue;
      let text = fs.readFileSync(path.join(dir, page), 'utf8');
      let changed = false;
      for (const r of accepted) {
        const res = applyEdit(text, r.accepted!.edit!);
        if (!res.ok) {
          r.status = 'needs_human';
          r.reason = 'conflicted with another edit';
          delete r.reviewLabel;
          delete r.accepted;
          continue;
        }
        text = res.text;
        changed = true;
      }
      if (changed) {
        fs.writeFileSync(path.join(dir, page), text);
        finalByPage.set(page, await rescanPage(page));
      }
    }

    // Step 5: contrast phase, serial.
    const contrastResults: JobResult[] = [];
    for (const job of contrastJobs) {
      emit({ type: 'working', jobId: job.id });
      const page = job.nodes[0].page!;
      const node = job.nodes[0];
      const d = node.data;
      const attempts: Attempt[] = [];
      const finish = (result: JobResult): JobResult => {
        contrastResults.push(result);
        emit({ type: 'done', result });
        return result;
      };
      if (!d?.fgColor || !d?.bgColor || !d?.expectedContrastRatio) {
        finish({ job, status: 'needs_human', attempts, reason: 'color-contrast data missing' });
        continue;
      }
      let hex: string;
      try {
        hex = nearestPassingColor(d.fgColor, d.bgColor, parseRatio(d.expectedContrastRatio));
      } catch (e) {
        finish({ job, status: 'needs_human', attempts, reason: `contrast computation failed: ${(e as Error).message}` });
        continue;
      }
      const beforeFacts = factsBefore.get(job.id) ?? [];
      const start = Date.now();

      const nodeGoneAndNoRise = (rescans: Map<string, ViolationNode[]>): boolean => {
        const pageFinal = rescans.get(page) ?? [];
        const keys = new Set(pageFinal.map(pageKey));
        if (job.nodes.some((n) => keys.has(pageKey(n)))) return false;
        for (const p of pages) {
          const counts = countRules(rescans.get(p) ?? []);
          const base = baselineCounts.get(p) ?? new Map<string, number>();
          for (const [r, c] of counts) if (c > (base.get(r) ?? 0)) return false;
        }
        return true;
      };

      // 5a: try the stylesheet edit via CDP.
      let cssAccepted = false;
      let cssEdit: RepoEdit | undefined;
      const css = await cssColorEdit(browser, srv.baseUrl, dir, page, node.target, hex);
      if (css) {
        const abs = path.join(dir, css.file);
        fs.writeFileSync(abs, css.newText);
        const rescans = await rescanAll();
        if (nodeGoneAndNoRise(rescans)) {
          cssAccepted = true;
          cssEdit = {
            file: css.file,
            search: css.oldValue,
            replace: hex,
            explanation: `set color to ${hex}`,
            confidence: 'high',
            needs_human_reason: null,
          };
          for (const [p, nodes] of rescans) finalByPage.set(p, nodes);
          const attempt: Attempt = {
            n: 1,
            model: 'deterministic',
            ms: Date.now() - start,
            edit: cssEdit,
            explanation: `set ${css.oldValue} to ${hex} in ${css.file}`,
          };
          attempts.push(attempt);
          emit({ type: 'attempt', jobId: job.id, attempt });
          finish({ job, status: 'review', attempts, accepted: attempt, reviewLabel: 'brand color changed: review' });
        } else {
          fs.writeFileSync(abs, css.oldText);
        }
      }

      if (cssAccepted) continue;

      // 5b: inline fallback — one LLM repo edit with a hint.
      const fileText = fs.readFileSync(path.join(dir, page), 'utf8');
      const hint = looksDisabled(job.nodes[0].html)
        ? 'this element is styled as disabled: add aria-disabled="true" to it (WCAG 1.4.3 exempts inactive controls) instead of changing its colour'
        : `add style="color:${hex}" to this element`;
      const attemptStart = Date.now();
      let text = '';
      let model = 'unknown';
      let edit: RepoEdit | undefined;
      let rejected: string | undefined;
      try {
        const res = await llm(buildRepoMessages(job, page, fileText, [], hint));
        text = res.text;
        model = res.model || 'unknown';
        edit = parseRepoEdit(text);
        if (edit.needs_human_reason) {
          const attempt: Attempt = { n: 1, model, ms: Date.now() - attemptStart, edit, explanation: edit.explanation };
          attempts.push(attempt);
          emit({ type: 'attempt', jobId: job.id, attempt });
          finish({ job, status: 'needs_human', attempts, reason: edit.needs_human_reason });
          continue;
        }
        const normalize = (f: string) => f.replace(/^\.\//, '').replace(/\\/g, '/');
        if (normalize(edit.file) !== page) {
          rejected = `edit targets ${edit.file}, expected ${page}`;
        } else {
          const sr = scriptCheck(edit.replace);
          if (sr) rejected = sr;
          else {
            const applied = applyEdit(fileText, edit);
            if (!applied.ok) rejected = applied.reason;
            else {
              const v = await tryVerifyText(job, page, applied.text, beforeFacts);
              if (!v.ok) rejected = v.reason;
              else {
                fs.writeFileSync(path.join(dir, page), applied.text);
                finalByPage.set(page, await rescanPage(page));
                const attempt: Attempt = { n: 1, model, ms: Date.now() - attemptStart, edit, explanation: edit.explanation };
                attempts.push(attempt);
                emit({ type: 'attempt', jobId: job.id, attempt });
                finish({ job, status: 'review', attempts, accepted: attempt, reviewLabel: 'inline fallback' });
                continue;
              }
            }
          }
        }
      } catch (e) {
        rejected = `invalid response: ${(e as Error).message}`;
      }
      const attempt: Attempt = { n: 1, model, ms: Date.now() - attemptStart, edit, explanation: edit?.explanation, rejected };
      attempts.push(attempt);
      emit({ type: 'attempt', jobId: job.id, attempt });
      finish({ job, status: 'needs_human', attempts, reason: rejected ?? 'inline fallback rejected' });
    }

    const results: JobResult[] = [...immediate, ...nonContrastResults, ...contrastResults];

    // Downgrade anything whose nodes are still failing in the final scan.
    const finalAll = pages.flatMap((p) => finalByPage.get(p) ?? []);
    const finalKeys = new Set(finalAll.map(pageKey));
    for (const r of results) {
      if (r.accepted && (r.status === 'fixed' || r.status === 'review')) {
        if (r.job.nodes.some((n) => finalKeys.has(pageKey(n)))) {
          r.status = 'needs_human';
          r.reason = 'still failing after merge';
          delete r.reviewLabel;
        }
      }
    }

    const baselineAll = pages.flatMap((p) => baselineByPage.get(p) ?? []);
    const metrics = computeMetrics(baselineAll, finalAll, results, Date.now() - t0, pageKey);

    const primary = pages.includes('index.html') ? 'index.html' : pages[0];
    const beforeHtml = beforeTextByPage.get(primary) ?? '';
    const afterHtml = fs.readFileSync(path.join(dir, primary), 'utf8');

    let committed = false;
    let diff = '';
    if (git(dir, ['status', '--porcelain'], true) !== '') {
      git(dir, ['add', '-A']);
      git(dir, [
        '-c',
        'commit.gpgsign=false',
        'commit',
        '-m',
        `ramah: fix ${metrics.fixed} accessibility violations`,
        '-m',
        'Co-Authored-By: Claude via Fireworks Nexus Auto',
      ]);
      committed = true;
      diff = git(dir, ['show', '--stat', '-p', 'HEAD']);
      const patch = git(dir, ['format-patch', '-1', '--stdout']);
      fs.writeFileSync(path.resolve('ramah.patch'), patch + '\n');
    }

    emit({ type: 'final', metrics });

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

    // A clean site is success (scheduled bot runs); violations that could not be fixed are an error.
    if (pr && !committed && metrics.before > 0) {
      throw new Error('nothing to commit; no PR created');
    }
    if (pr && metrics.before === 0) {
      // the site is clean now: earlier Ramah PRs are no longer needed
      const runGh = opts.gh ?? ((args: string[]) => execFileSync('gh', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim());
      run.closedPrs = closeRamahPrs(runGh, undefined, null, 'Ramah re-checked the site: no WCAG A/AA violations remain.');
    }
    if (pr && committed) {
      await openPr({ dir, branch, remote, input, run, gh: opts.gh, assumePush: opts.assumePush });
      const accepted = run.jobs.filter((j) => j.accepted && (j.status === 'fixed' || j.status === 'review'));
      const clean = accepted.every((j) => j.status === 'fixed') && metrics.remaining === 0 && metrics.newViolations === 0;
      if (opts.autoMerge && run.prUrl && clean) {
        const runGh = opts.gh ?? ((args: string[]) => execFileSync('gh', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim());
        try {
          runGh(['pr', 'merge', branch, '--squash', '--delete-branch']);
          run.merged = true;
        } catch (e) {
          run.mergeError = String((e as any)?.stderr ?? (e as Error).message).split('\n')[0];
        }
      }
    }

    return run;
  } finally {
    await browser.close();
    await srv.close();
  }
}


/** Close open Ramah PRs (branch ramah/fixes-*) other than `keep`, with a comment. Returns the closed numbers. */
export function closeRamahPrs(gh: (args: string[]) => string, repoName: string | undefined, keep: string | null, comment: string): number[] {
  let list: { number: number; headRefName: string }[] = [];
  try {
    list = JSON.parse(gh(['pr', 'list', '--state', 'open', '--json', 'number,headRefName', '--limit', '50', ...(repoName ? ['--repo', repoName] : [])]));
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const closed: number[] = [];
  for (const p of list) {
    if (!p.headRefName?.startsWith('ramah/fixes-') || p.headRefName === keep) continue;
    try {
      gh(['pr', 'close', String(p.number), '--comment', comment, '--delete-branch', ...(repoName ? ['--repo', repoName] : [])]);
      closed.push(p.number);
    } catch {}
  }
  return closed;
}

/** Push Ramah's branch and open (or find) the PR for it. Sets run.prUrl. */
export async function openPr(o: { dir: string; branch: string; remote: string | null; input: string; run: RunJson; gh?: (args: string[]) => string; assumePush?: boolean }): Promise<void> {
  const { dir, branch, remote, input, run } = o;
  const metrics = run.metrics;
  const opts = { gh: o.gh, assumePush: o.assumePush };
    const runGh =
      opts.gh ??
      ((args: string[]) =>
        execFileSync('gh', args, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim());
    const gh = (args: string[]): string => {
      try {
        return runGh(args);
      } catch (e) {
        const stderr = String((e as any)?.stderr ?? '').trim();
        throw new Error(`gh ${args.slice(0, 2).join(' ')} failed: ${stderr || (e as Error).message}`);
      }
    };
    let info: { viewerPermission?: string; defaultBranchRef?: { name?: string }; nameWithOwner?: string };
    try {
      info = JSON.parse(gh(['repo', 'view', '--json', 'viewerPermission,defaultBranchRef,nameWithOwner']));
    } catch (e) {
      throw new Error(`could not check push access with gh: ${(e as Error).message}`);
    }
    if (!opts.assumePush && !['WRITE', 'MAINTAIN', 'ADMIN'].includes(info.viewerPermission ?? '')) {
      const err = new Error(`You don't have push access to ${remote ?? input}. Fork it first, or apply ramah.patch.`) as Error & { exitCode?: number };
      err.exitCode = 2;
      throw err;
    }
    const base = info.defaultBranchRef?.name;
    if (!base) throw new Error('could not determine the default branch with gh');
    const repoName =
      info.nameWithOwner || (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(input) ? input : undefined);
    // Ramah's own branch is recreated with `checkout -B` each run, so a same-day re-run diverges from
    // the remote branch. Lease against the sha we just observed: only overwrite Ramah's own branch.
    const remoteSha = git(dir, ['ls-remote', 'origin', `refs/heads/${branch}`], true).split(/\s+/)[0] ?? '';
    git(dir, [
      'push',
      '-u',
      ...(remoteSha ? [`--force-with-lease=refs/heads/${branch}:${remoteSha}`] : []),
      'origin',
      branch,
    ]);
    const bodyFile = path.join(os.tmpdir(), `ramah-pr-${process.pid}-${Date.now()}.md`);
    fs.writeFileSync(bodyFile, prBody(run));
    try {
      const args = [
        'pr',
        'create',
        '--head',
        branch,
        '--base',
        base,
        ...(repoName ? ['--repo', repoName] : []),
        '--title',
        `Ramah: fix ${metrics.fixed} accessibility violations`,
        '--body-file',
        bodyFile,
      ];
      let out: string | undefined;
      try {
        out = gh(args);
      } catch (e) {
        // A PR for this branch may already be open from an earlier run; report it instead of failing.
        try {
          const existing = JSON.parse(gh(['pr', 'view', branch, '--json', 'url'])) as { url?: string };
          if (existing.url) out = existing.url;
        } catch {
          // keep the original pr create error
        }
        if (!out) throw e;
      }
      run.prUrl = out.trim().split(/\r?\n/).pop()?.trim();
    } finally {
      fs.rmSync(bodyFile, { force: true });
    }
    // Housekeeping like a dependency bot: label the PR, close older Ramah PRs it supersedes.
    try {
      gh(['label', 'create', 'accessibility', '--color', '0E8A16', '--description', 'Accessibility fixes by Ramah', '--force', ...(repoName ? ['--repo', repoName] : [])]);
    } catch {}
    if (run.prUrl) {
      try {
        gh(['pr', 'edit', run.prUrl, '--add-label', 'accessibility']);
      } catch {}
      closeRamahPrs(gh, repoName, branch, `Superseded by ${run.prUrl}`);
    }
  }

// Find the stylesheet rule that sets `color` on the target and replace that value with `hex`.
export async function cssColorEdit(
  browser: Browser,
  baseUrl: string,
  dir: string,
  pageRel: string,
  target: string,
  hex: string,
): Promise<{ file: string; oldText: string; newText: string; oldValue: string } | null> {
  const ctx = await browser.newContext();
  try {
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    const sheets = new Map<string, { sourceURL: string; isInline: boolean; startLine: number; startColumn: number }>();
    cdp.on('CSS.styleSheetAdded', (ev: any) => {
      const h = ev.header;
      sheets.set(h.styleSheetId, {
        sourceURL: h.sourceURL ?? '',
        isInline: !!h.isInline,
        startLine: h.startLine ?? 0,
        startColumn: h.startColumn ?? 0,
      });
    });
    await cdp.send('DOM.enable');
    await cdp.send('CSS.enable');
    const resp = await page.goto(`${baseUrl}/${encodePage(pageRel)}`, { waitUntil: 'load', timeout: 30_000 });
    if (!resp || resp.status() >= 400) throw new Error(`HTTP ${resp?.status() ?? 'no response'}`);
    await settle(page);
    const doc = await cdp.send('DOM.getDocument', { depth: 1 });
    const found = await cdp.send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: target });
    if (!found?.nodeId) return null;
    const matched = await cdp.send('CSS.getMatchedStylesForNode', { nodeId: found.nodeId });
    let picked: { styleSheetId: string; startLine: number; startColumn: number; endLine: number; endColumn: number; value: string } | null = null;
    for (const m of matched.matchedCSSRules ?? []) {
      const rule = m.rule;
      const props: any[] = rule?.style?.cssProperties ?? [];
      const colorProp = props.find((p) => p.name === 'color' && p.range && !p.disabled);
      if (colorProp) {
        picked = {
          styleSheetId: rule.style.styleSheetId ?? '',
          startLine: colorProp.range.startLine,
          startColumn: colorProp.range.startColumn,
          endLine: colorProp.range.endLine,
          endColumn: colorProp.range.endColumn,
          value: colorProp.value,
        };
      }
    }
    if (!picked) return null;
    const header = sheets.get(picked.styleSheetId);
    const sourceURL = header?.sourceURL ?? '';
    const sheetText = (await cdp.send('CSS.getStyleSheetText', { styleSheetId: picked.styleSheetId })).text;
    const realDir = fs.realpathSync(dir);
    let file: string;
    let text: string;
    let baseOffset = 0;
    if (header?.isInline) {
      // Inline <style>: sourceURL is the document URL and the sheet starts at header.startLine/startColumn in that document.
      file = sourceURL.startsWith(baseUrl + '/')
        ? decodeURIComponent(sourceURL.slice(baseUrl.length + 1)).split('?')[0]
        : pageRel;
      const realAbs = fs.realpathSync(path.resolve(dir, file));
      if (!realAbs.startsWith(realDir + path.sep)) return null;
      text = fs.readFileSync(realAbs, 'utf8');
      let off = lineColToOffset(text, header.startLine, header.startColumn);
      if (text.slice(off, off + sheetText.length) !== sheetText) {
        const idx = text.indexOf(sheetText);
        if (idx < 0) return null;
        off = idx;
      }
      baseOffset = off;
    } else if (sourceURL.startsWith(baseUrl + '/')) {
      file = decodeURIComponent(sourceURL.slice(baseUrl.length + 1)).split('?')[0];
      // served under a prefix (WordPress: /wp-content/themes/<theme>/style.css for <theme>/style.css):
      // use the longest path suffix that exists in the repo
      if (!fs.existsSync(path.resolve(dir, file))) {
        const segs = file.split('/');
        const hit = segs.map((_, i) => segs.slice(i).join('/')).find((suf) => suf && fs.existsSync(path.resolve(dir, suf)));
        if (!hit) return null;
        file = hit;
      }
      const realAbs = fs.realpathSync(path.resolve(dir, file));
      if (!realAbs.startsWith(realDir + path.sep)) return null;
      text = fs.readFileSync(realAbs, 'utf8');
    } else {
      return null;
    }
    // The CDP range covers the whole declaration (e.g. `color:#999999`); replace only the value.
    const propStart = lineColToOffset(sheetText, picked.startLine, picked.startColumn);
    const propEnd = lineColToOffset(sheetText, picked.endLine, picked.endColumn);
    const propText = sheetText.slice(propStart, propEnd);
    const valueIdx = propText.lastIndexOf(picked.value);
    if (valueIdx < 0) return null;
    const s = baseOffset + propStart + valueIdx;
    const e = s + picked.value.length;
    if (s < 0 || e > text.length || e <= s) return null;
    const oldValue = text.slice(s, e);
    const newText = text.slice(0, s) + hex + text.slice(e);
    return { file, oldText: text, newText, oldValue };
  } catch {
    return null;
  } finally {
    await ctx.close();
  }
}

function lineColToOffset(text: string, line: number, col: number): number {
  let off = 0;
  for (let i = 0; i < line; i++) {
    const nl = text.indexOf('\n', off);
    if (nl < 0) return text.length;
    off = nl + 1;
  }
  return off + col;
}
