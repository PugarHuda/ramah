import { chromium, type Browser, type Page } from 'playwright';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { scanPage, scanIncompleteContrast, nodeKey } from './scan.ts';
import { groupJobs } from './group.ts';
import { nearestPassingColor, parseRatio } from './contrast.ts';
import { buildFixMessages, parseProposal, metered, type Llm } from './llm.ts';
import { applyFix, collectFacts, nodeContext, stripMarks } from './apply.ts';
import { guard, scriptCheck, type Facts } from './guard.ts';
import { keyboardAudit } from './keyboard.ts';
import { elementImage } from './vision.ts';
import { viewportFix, titleText, nameFix, looksDisabled, markDisabled, VISION_RULES } from './deterministic.ts';
import {
  REVIEW_RULES,
  type AppliedFix,
  type Attempt,
  type Impact,
  type Job,
  type JobResult,
  type KeyboardSummary,
  type Metrics,
  type RunEvent,
  type RunJson,
  type ViolationNode,
} from './types.ts';

export interface RunOptions {
  url: string;
  llm: Llm;
  concurrency?: number; // default 5
  maxJobs?: number; // default 60
  maxRetries?: number; // default 2
  only?: string[]; // limit fixing and metrics to these rule ids
  vision?: boolean; // attach an element screenshot to alt-text jobs
  mobile?: boolean; // scan, fix and verify at a phone viewport (390×844, touch)
  both?: boolean; // also verify every fix at the phone viewport and report mobile before/after
  incomplete?: boolean; // also resolve contrast axe could not decide (text over images/gradients)
  failRules?: string[]; // rule-scoped gate: these rules must not remain
  storageState?: string; // Playwright storage state file (cookies/localStorage) for pages behind a login
  verifyCacheDir?: string; // reuse verify verdicts for an identical page + fix (the merge still re-checks)
  onEvent?: (e: RunEvent) => void;
}

export const IMPACTS: Impact[] = ['minor', 'moderate', 'serious', 'critical'];

/** Violations left at or above `level` after a run (final scan, so newly introduced ones count too). */
export function remainingAtOrAbove(m: Metrics, level: Impact): number {
  return IMPACTS.slice(IMPACTS.indexOf(level)).reduce((sum, i) => sum + (m.byImpact[i]?.after ?? 0), 0);
}

export const MOBILE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };
export const NARROW = { viewport: { width: 320, height: 568 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true };

/** Violations left whose rule is in `rules` (final scan), for rule-scoped gates. */
export function remainingRules(final: ViolationNode[], rules: string[]): number {
  const set = new Set(rules);
  return final.filter((n) => set.has(n.ruleId)).length;
}

export function ruleFilter(only?: string[]): (n: ViolationNode) => boolean {
  if (!only?.length) return () => true;
  const set = new Set(only);
  return (n) => set.has(n.ruleId);
}

/** Scan without fixing (no LLM, no API key): baseline nodes and the jobs a real run would create. */
export async function scanOnly(url: string, only?: string[], maxJobs = 60, mobile = false, storageState?: string) {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ ...(mobile ? MOBILE : {}), ...(storageState ? { storageState } : {}) });
    await gotoAndSettle(page, url);
    await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
    const nodes = (await scanPage(page)).filter(ruleFilter(only));
    return { nodes, ...groupJobs(nodes, maxJobs) };
  } finally {
    await browser.close();
  }
}

/** Same-origin pages reachable from `url` by links, breadth first (including `url`), up to `max`. */
/**
 * Single-page apps: routes reachable only by clicking (router buttons, onClick navigation). Click each control
 * that is not a plain link or a form submit, record where history.pushState / location changes go, and restore.
 */
export async function spaRoutes(page: Page, url: string, maxClicks = 15): Promise<string[]> {
  const found = new Set<string>();
  await page.goto(url, { waitUntil: 'load', timeout: 15_000 }).catch(() => {});
  await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
  const count: number = await page
    .evaluate(() => document.querySelectorAll('button:not([type="submit"]), [role="link"], [role="tab"], [data-href], [onclick]').length)
    .catch(() => 0);
  for (let i = 0; i < Math.min(count, maxClicks); i++) {
    try {
      await page.goto(url, { waitUntil: 'load', timeout: 15_000 });
      await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
      // ponytail: no helper functions inside evaluate — tsx's keepNames injects __name, which the browser lacks
      await page.evaluate(() => {
        const w = window as any;
        w.__ramahRoutes = [];
        const push = history.pushState.bind(history);
        const repl = history.replaceState.bind(history);
        history.pushState = (st: any, t: string, u?: string | URL | null) => {
          if (u) w.__ramahRoutes.push(new URL(String(u), location.href).href);
          return push(st, t, u);
        };
        history.replaceState = (st: any, t: string, u?: string | URL | null) => {
          if (u) w.__ramahRoutes.push(new URL(String(u), location.href).href);
          return repl(st, t, u);
        };
      });
      const el = page.locator('button:not([type="submit"]), [role="link"], [role="tab"], [data-href], [onclick]').nth(i);
      if (!(await el.isVisible().catch(() => false))) continue;
      await el.click({ timeout: 2000, noWaitAfter: true }).catch(() => {});
      await page.waitForTimeout(300);
      const pushed: string[] = await page.evaluate(() => (window as any).__ramahRoutes ?? []).catch(() => []);
      for (const u of [...pushed, page.url()]) if (u !== url) found.add(u);
    } catch {}
  }
  return [...found];
}

export async function collectLinks(url: string, max: number, spa = false, storageState?: string): Promise<string[]> {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ ...(storageState ? { storageState } : {}) });
    let found = [url];
    // ponytail: each visited page adds its links; stops once `max` pages are known or nothing new appears
    for (let i = 0; i < found.length && found.length < max; i++) {
      try {
        await gotoAndSettle(page, found[i]);
        await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
      } catch {
        continue;
      }
      const hrefs: string[] = await page.evaluate(() =>
        Array.from(document.querySelectorAll('a[href]')).map((a) => (a as HTMLAnchorElement).href),
      );
      const routes = spa ? await spaRoutes(page, found[i]) : [];
      found = sameOriginPages(url, [...found, ...hrefs, ...routes], max);
    }
    // sitemap.xml often lists pages no link on the start page reaches
    if (found.length < max) {
      const u = new URL(url);
      const res = await page.request.get(`${u.origin}/sitemap.xml`, { timeout: 5000 }).catch(() => null);
      if (res?.ok()) {
        const xml = await res.text();
        let locs = parseSitemap(xml);
        // <sitemapindex>: follow the child sitemaps one level
        if (/<sitemapindex/i.test(xml)) {
          const child: string[] = [];
          for (const sm of locs.slice(0, 10)) {
            const r = await page.request.get(sm, { timeout: 5000 }).catch(() => null);
            if (r?.ok()) child.push(...parseSitemap(await r.text()));
          }
          locs = child;
        }
        found = sameOriginPages(url, [...found, ...locs], max);
      }
    }
    return found;
  } finally {
    await browser.close();
  }
}

/** <loc> entries of a sitemap or a sitemap index. */
export function parseSitemap(xml: string): string[] {
  return [...xml.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1].replace(/&amp;/g, '&'));
}

export function sameOriginPages(start: string, hrefs: string[], max: number): string[] {
  const base = new URL(start);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const h of [start, ...hrefs]) {
    let u: URL;
    try {
      u = new URL(h, start);
    } catch {
      continue;
    }
    if (u.protocol !== base.protocol || !/^(https?|file):$/.test(u.protocol)) continue;
    if (u.protocol === 'file:') {
      // file: origins are all "null"; stay inside the start file's folder and only follow HTML files.
      const dir = base.pathname.slice(0, base.pathname.lastIndexOf('/') + 1);
      if (!u.pathname.startsWith(dir) || u.pathname.includes('/../') || !/\.html?$/i.test(u.pathname)) continue;
    } else if (u.origin !== base.origin) continue;
    if (/\.(png|jpe?g|gif|svg|webp|pdf|zip|css|js|xml|ico|mp4|mp3)$/i.test(u.pathname)) continue;
    u.hash = '';
    u.pathname = u.pathname.replace(/\/index\.html?$/i, '/');
    const k = u.href;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(k);
    if (out.length >= max) break;
  }
  return out;
}

type DistributiveOmit<T, K extends PropertyKey> = T extends any ? Omit<T, K> : never;
type EventInput = DistributiveOmit<RunEvent, 't'>;

export async function pool<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const workerCount = Math.max(1, Math.min(n, items.length));
  const workers = Array.from({ length: workerCount }, async () => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      results[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return results;
}

function countRules(nodes: ViolationNode[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const n of nodes) m.set(n.ruleId, (m.get(n.ruleId) ?? 0) + 1);
  return m;
}

function injectBase(html: string, url: string): string {
  const tag = `<base href="${url.replace(/&/g, '&amp;').replace(/"/g, '&quot;')}">`;
  if (/<head[^>]*>/i.test(html)) return html.replace(/<head[^>]*>/i, (m) => m + tag);
  if (/<html[^>]*>/i.test(html)) return html.replace(/<html[^>]*>/i, (m) => `${m}<head>${tag}</head>`);
  return tag + html;
}

// Wait for entrance transitions (e.g. preload classes) so axe doesn't measure mid-animation opacity.
export async function settle(page: Page): Promise<void> {
  await page
    .waitForFunction(() => !document.body || !document.body.classList.contains('is-preload'), undefined, {
      timeout: 1500,
    })
    .catch(() => {});
  await page.evaluate(async () => {
    const anims = document.getAnimations ? document.getAnimations() : [];
    await Promise.race([
      Promise.all(anims.map((a) => a.finished.catch(() => {}))),
      new Promise((r) => setTimeout(r, 2000)),
    ]);
  });
  // Client-rendered apps keep mounting after the network is idle (a spinner first, the app a moment later).
  // Wait until the DOM signature stops changing for ~300 ms, capped at 3 s, so baseline and final scans
  // see the same rendered app.
  let prev = '';
  let stableSince = Date.now();
  const end = Date.now() + 3000;
  for (;;) {
    const sig = await page
      .evaluate(() => `${document.querySelectorAll('*').length}:${document.body?.innerHTML.length ?? 0}`)
      .catch(() => '');
    const now = Date.now();
    if (sig !== prev) {
      prev = sig;
      stableSince = now;
    } else if (now - stableSince >= 300) {
      break;
    }
    if (now > end) break;
    await new Promise((r) => setTimeout(r, 100));
  }
}

async function gotoAndSettle(page: Page, url: string): Promise<void> {
  const resp = await page.goto(url, { waitUntil: 'load', timeout: 30_000 });
  // page.goto resolves on HTTP 4xx/5xx; treat those as load failures (file:// URLs have no response).
  if (/^https?:/i.test(url) && (!resp || resp.status() >= 400)) {
    throw new Error(`HTTP ${resp?.status() ?? 'no response'}`);
  }
  await settle(page);
}

async function withPage<T>(browser: Browser, url: string, fn: (page: Page) => Promise<T>, ctxOpts = {}): Promise<T> {
  const ctx = await browser.newContext(ctxOpts);
  try {
    const page = await ctx.newPage();
    await gotoAndSettle(page, url);
    return await fn(page);
  } finally {
    await ctx.close();
  }
}

export function computeMetrics(
  baseline: ViolationNode[],
  final: ViolationNode[],
  jobs: JobResult[],
  ms: number,
  key: (n: ViolationNode) => string = nodeKey,
): Metrics {
  const baselineKeys = baseline.map(key);
  const baselineSet = new Set(baselineKeys);
  const finalKeys = final.map(key);
  const finalSet = new Set(finalKeys);
  const before = baseline.length;
  const remaining = baselineKeys.filter((k) => finalSet.has(k)).length;
  const fixed = before - remaining;
  const toReview = baseline.filter(
    (n) => !finalSet.has(key(n)) && REVIEW_RULES.includes(n.ruleId),
  ).length;
  const newViolations = finalKeys.filter((k) => !baselineSet.has(k)).length;
  const rejectedAttempts = jobs.reduce(
    (sum, j) => sum + j.attempts.filter((a) => a.rejected).length,
    0,
  );
  const impacts: Impact[] = ['critical', 'serious', 'moderate', 'minor'];
  const byImpact = {} as Record<Impact, { before: number; after: number }>;
  for (const i of impacts) {
    byImpact[i] = {
      before: baseline.filter((n) => n.impact === i).length,
      after: final.filter((n) => n.impact === i).length,
    };
  }
  return { before, fixed, toReview, remaining, rejectedAttempts, newViolations, byImpact, ms };
}

export async function runUrl(opts: RunOptions): Promise<RunJson> {
  const {
    url,
    concurrency = 5,
    maxJobs = 60,
    maxRetries = 2,
    only,
    vision = false,
    mobile = false,
    both = false,
    incomplete = false,
    onEvent,
  } = opts;
  const ctxOpts: Record<string, unknown> = { ...(mobile ? MOBILE : {}) };
  if (opts.storageState) ctxOpts.storageState = opts.storageState;
  const keep = ruleFilter(only);
  const { llm, usage } = metered(opts.llm);
  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  const events: RunEvent[] = [];
  const emit = (e: EventInput) => {
    // Clone so later status mutations (downgrade / greedy merge) don't rewrite already-emitted events.
    const ev = structuredClone({ t: Date.now() - t0, ...e }) as RunEvent;
    events.push(ev);
    onEvent?.(ev);
  };

  const browser = await chromium.launch();
  try {
    let baselineNodes: ViolationNode[] = [];
    let beforeHtml = '';
    let jobs: Job[] = [];
    let immediate: JobResult[] = [];
    let allBaseline: ViolationNode[] = [];
    const factsBefore = new Map<string, Facts[]>();
    const contexts = new Map<string, string>();
    const images = new Map<string, string>();
    const translucent = new Set<string>();
    let pageTitle = '';
    let incompleteNodes: { node: ViolationNode; fg: string; bg: string; avg?: string }[] = [];
    let keyboardBefore: KeyboardSummary = { stops: 0, unnamed: 0, unnamedExamples: [] };
    let keyboardAfter: KeyboardSummary = keyboardBefore;

    const ctx = await browser.newContext(ctxOpts);
    try {
      const page = await ctx.newPage();
      await gotoAndSettle(page, url);
      allBaseline = await scanPage(page);
      keyboardBefore = await keyboardAudit(page);
      baselineNodes = allBaseline.filter(keep);
      if (incomplete) {
        for (const node of await scanIncompleteContrast(page)) {
          const fg = await page
            .evaluate((t) => {
              const w = window as any;
              const el = w.__ramahResolve ? w.__ramahResolve(t) : document.querySelector(t);
              if (!el) return '';
              const m = getComputedStyle(el).color.match(/\d+(\.\d+)?/g);
              if (!m) return '';
              return '#' + m.slice(0, 3).map((x) => Math.round(Number(x)).toString(16).padStart(2, '0')).join('');
            }, node.target)
            .catch(() => '');
          const bg = await page
            .evaluate((t) => {
              const w0 = window as any;
              const r0 = w0.__ramahResolve ? w0.__ramahResolve(t) : document.querySelector(t);
              for (let n = r0; n && n !== document.documentElement; n = n.parentElement) {
                const m = getComputedStyle(n).backgroundColor.match(/\d+(\.\d+)?/g);
                if (m && (m.length < 4 || Number(m[3]) === 1) && Number(m[0]) + Number(m[1]) + Number(m[2]) > 0) {
                  return '#' + m.slice(0, 3).map((x) => Math.round(Number(x)).toString(16).padStart(2, '0')).join('');
                }
              }
              return '';
            }, node.target)
            .catch(() => '');
          // gradient: its average colour keeps the design closest (tried after the element's own solid colour)
          const avg = await page
            .evaluate((t) => {
              const w1 = window as any;
              const r1 = w1.__ramahResolve ? w1.__ramahResolve(t) : document.querySelector(t);
              for (let n = r1; n && n !== document.documentElement; n = n.parentElement) {
                const bi = getComputedStyle(n).backgroundImage;
                if (!bi || bi === 'none' || !/gradient/.test(bi)) continue;
                const cols = [...bi.matchAll(/rgba?\(([^)]+)\)/g)].map((m) => m[1].split(',').map((x) => Number(x.trim())));
                const opaque = cols.filter((c) => c.length < 4 || c[3] === 1);
                if (!opaque.length) return '';
                const mean = [0, 1, 2].map((i) => Math.round(opaque.reduce((s, c) => s + c[i], 0) / opaque.length));
                return '#' + mean.map((x) => x.toString(16).padStart(2, '0')).join('');
              }
              return '';
            }, node.target)
            .catch(() => '');
          if (fg) incompleteNodes.push({ node, fg, bg, avg });
        }
      }
      pageTitle = titleText(
        await page.evaluate(() => document.querySelector('h1')?.textContent ?? ''),
        url,
      );
      beforeHtml = injectBase(await page.content(), url);
      emit({ type: 'scan', target: url, nodes: baselineNodes });

      const grouped = groupJobs(baselineNodes, maxJobs);
      jobs = grouped.jobs;
      let k = 0;
      for (const n of grouped.unsupported) {
        const r: JobResult = {
          job: { id: `unsupported-${k++}`, ruleId: n.ruleId, nodes: [n] },
          status: 'needs_human',
          attempts: [],
          reason: n.unsupported,
        };
        immediate.push(r);
        emit({ type: 'done', result: r });
      }
      k = 0;
      for (const n of grouped.overLimit) {
        const r: JobResult = {
          job: { id: `overlimit-${k++}`, ruleId: n.ruleId, nodes: [n] },
          status: 'needs_human',
          attempts: [],
          reason: 'over job limit (--max-jobs)',
        };
        immediate.push(r);
        emit({ type: 'done', result: r });
      }

      for (const job of jobs) {
        const list: Facts[] = [];
        for (const n of job.nodes) list.push(await collectFacts(page, n.target));
        factsBefore.set(job.id, list);
        contexts.set(job.id, await nodeContext(page, job.nodes[0].target));
        if (job.ruleId === 'color-contrast') {
          const op = await page.evaluate((t) => {
            const w = window as any;
            const r = w.__ramahResolve ? w.__ramahResolve(t) : document.querySelector(t);
            let o = 1;
            for (let n = r; n && n !== document.documentElement; n = n.parentElement) {
              o *= Number(getComputedStyle(n).opacity);
            }
            return o;
          }, job.nodes[0].target);
          if (op < 1) translucent.add(job.id);
        }
        if (vision && (VISION_RULES.includes(job.ruleId) || /<img\b/i.test(job.nodes[0].html))) {
          const img = await elementImage(page, job.nodes[0].target);
          if (img) images.set(job.id, img);
        }
      }
    } finally {
      await ctx.close();
    }

    // Counts cover every rule (not just --only) so a fix that breaks another rule is still rejected.
    const baselineCounts = countRules(allBaseline);
    let mobileBaseline: ViolationNode[] = [];
    let narrowCounts = new Map<string, number>();
    if (both) {
      mobileBaseline = await withPage(browser, url, (p) => scanPage(p), MOBILE);
      narrowCounts = countRules(await withPage(browser, url, (p) => scanPage(p), NARROW));
    }
    const mobileCounts = countRules(mobileBaseline);
    let visionOk = vision;

    const verify = async (
      job: Job,
      fix: AppliedFix,
      beforeFacts: Facts[],
    ): Promise<{ ok: true } | { ok: false; reason: string }> => {
      return withPage(browser, url, async (page) => {
        for (let i = 0; i < job.nodes.length; i++) {
          const ok = await applyFix(page, job.nodes[i].target, fix, `${job.id}-${i}`);
          if (!ok) return { ok: false, reason: 'target not found' };
        }
        await settle(page);
        for (let i = 0; i < job.nodes.length; i++) {
          const after = await collectFacts(page, job.nodes[i].target);
          const reason = guard(beforeFacts[i], after);
          if (reason) return { ok: false, reason };
        }
        const scan = await scanPage(page);
        const counts = countRules(scan);
        const base = baselineCounts.get(job.ruleId) ?? 0;
        const now = counts.get(job.ruleId) ?? 0;
        if (base - now < job.nodes.length) {
          return { ok: false, reason: `rule ${job.ruleId} still failing` };
        }
        const risen: string[] = [];
        for (const [r, c] of counts) if (c > (baselineCounts.get(r) ?? 0)) risen.push(r);
        if (risen.length) return { ok: false, reason: `introduced new violations: ${risen.join(', ')}` };
        if (!both) return { ok: true };
        // Same fix at the phone viewport: it must not make anything worse there.
        const mobileRisen = await withPage(
          browser,
          url,
          async (mp) => {
            for (let i = 0; i < job.nodes.length; i++) await applyFix(mp, job.nodes[i].target, fix, `${job.id}-${i}`);
            await settle(mp);
            const c = countRules(await scanPage(mp));
            return [...c].filter(([r, n]) => n > (mobileCounts.get(r) ?? 0)).map(([r]) => r);
          },
          MOBILE,
        );
        if (mobileRisen.length) return { ok: false, reason: `introduced new violations on mobile: ${mobileRisen.join(', ')}` };
        // and at 320 px, the narrowest phone still in use
        const narrowRisen = await withPage(
          browser,
          url,
          async (np) => {
            for (let i = 0; i < job.nodes.length; i++) await applyFix(np, job.nodes[i].target, fix, `${job.id}-${i}`);
            await settle(np);
            const c = countRules(await scanPage(np));
            return [...c].filter(([r, n]) => n > (narrowCounts.get(r) ?? 0)).map(([r]) => r);
          },
          NARROW,
        );
        if (narrowRisen.length) return { ok: false, reason: `introduced new violations at 320px: ${narrowRisen.join(', ')}` };
        return { ok: true };
      }, ctxOpts);
    };

    const countsKey = JSON.stringify([...baselineCounts].sort());
    if (opts.verifyCacheDir) fs.mkdirSync(opts.verifyCacheDir, { recursive: true });

    const tryVerify = async (
      job: Job,
      fix: AppliedFix,
      beforeFacts: Facts[],
    ): Promise<{ ok: true } | { ok: false; reason: string }> => {
      const file = opts.verifyCacheDir
        ? path.join(
            opts.verifyCacheDir,
            // Per job: the same fix on the same nodes against the same rule counts is the same question,
            // even when unrelated page content changed. The merge and final scan always run fresh.
            createHash('sha256')
              .update(JSON.stringify([ctxOpts, both, countsKey, job.ruleId, job.nodes.map((n) => [n.target, n.html]), contexts.get(job.id) ?? '', fix, beforeFacts]))
              .digest('hex') + '.json',
          )
        : null;
      if (file) {
        try {
          return JSON.parse(fs.readFileSync(file, 'utf8'));
        } catch {}
      }
      let v: { ok: true } | { ok: false; reason: string };
      try {
        v = await verify(job, fix, beforeFacts);
      } catch (e) {
        return { ok: false, reason: `verify error: ${(e as Error).message}` }; // not cached: may be transient
      }
      if (file) fs.writeFileSync(file, JSON.stringify(v));
      return v;
    };

    const processJob = async (job: Job): Promise<JobResult> => {
      emit({ type: 'working', jobId: job.id });
      const attempts: Attempt[] = [];
      const feedback: string[] = [];
      const beforeFacts = factsBefore.get(job.id) ?? [];
      const ctxText = contexts.get(job.id) ?? '';

      const finish = (result: JobResult): JobResult => {
        emit({ type: 'done', result });
        return result;
      };

      const deterministic = async (fix: AppliedFix, explanation: string, reviewLabel?: string) => {
        const start = Date.now();
        const v = await tryVerify(job, fix, beforeFacts);
        const attempt: Attempt = { n: 1, model: 'deterministic', ms: Date.now() - start, fix, explanation };
        if (!v.ok) attempt.rejected = v.reason;
        attempts.push(attempt);
        emit({ type: 'attempt', jobId: job.id, attempt });
        if (!v.ok) return null;
        const r: JobResult = { job, status: reviewLabel ? 'review' : 'fixed', attempts, accepted: attempt };
        if (reviewLabel) r.reviewLabel = reviewLabel;
        return finish(r);
      };

      if (job.ruleId === 'meta-viewport') {
        const html = viewportFix(job.nodes[0].html);
        if (html) {
          const r = await deterministic({ kind: 'html', html }, 'allow zoom: removed user-scalable=no / low maximum-scale');
          if (r) return r;
        }
      }

      const named = nameFix(job.ruleId, job.nodes[0].html);
      if (named) {
        const r = await deterministic({ kind: 'html', html: named.html }, named.explanation, named.review);
        if (r) return r;
      }

      if (job.ruleId === 'document-title') {
        const r = await deterministic(
          { kind: 'title', text: pageTitle },
          `set <title> to "${pageTitle}"`,
          'title chosen from the page heading: review',
        );
        if (r) return r;
      }

      if (job.ruleId === 'color-contrast' && looksDisabled(job.nodes[0].html)) {
        const r = await deterministic(
          { kind: 'html', html: markDisabled(job.nodes[0].html) },
          'styled as disabled: added aria-disabled="true" (WCAG 1.4.3 exempts inactive controls)',
          'marked as disabled: confirm the control is really inactive',
        );
        if (r) return r;
      }

      if (job.ruleId === 'color-contrast') {
        const d = job.nodes[0].data;
        if (!d?.fgColor || !d?.bgColor || !d?.expectedContrastRatio) {
          return finish({ job, status: 'needs_human', attempts, reason: 'color-contrast data missing' });
        }
        const start = Date.now();
        let fix: AppliedFix;
        try {
          fix = {
            kind: 'style',
            color: nearestPassingColor(d.fgColor, d.bgColor, parseRatio(d.expectedContrastRatio)),
          };
        } catch (e) {
          return finish({
            job,
            status: 'needs_human',
            attempts,
            reason: `contrast computation failed: ${(e as Error).message}`,
          });
        }
        // Translucent text: the computed colour alone cannot pass; make it opaque too.
        const tries: AppliedFix[] = translucent.has(job.id) ? [fix, { ...fix, opacity: true }] : [fix];
        for (const [i, f] of tries.entries()) {
          const v = await tryVerify(job, f, beforeFacts);
          const attempt: Attempt = {
            n: i + 1,
            model: 'deterministic',
            ms: Date.now() - start,
            fix: f,
            explanation: `set color to ${fix.color}` + (f.kind === 'style' && f.opacity ? ' and opacity to 1' : ''),
          };
          if (!v.ok) attempt.rejected = v.reason;
          attempts.push(attempt);
          emit({ type: 'attempt', jobId: job.id, attempt });
          if (v.ok) {
            return finish({
              job,
              status: 'review',
              attempts,
              accepted: attempt,
              reviewLabel: f.kind === 'style' && f.opacity ? 'brand color and opacity changed: review' : 'brand color changed: review',
            });
          }
        }
        return finish({ job, status: 'needs_human', attempts, reason: 'all attempts rejected' });
      }

      const maxAttempts = 1 + maxRetries;
      for (let n = 1; n <= maxAttempts; n++) {
        const start = Date.now();
        let text = '';
        let model = 'unknown';
        const image = visionOk ? images.get(job.id) : undefined;
        try {
          let usedImage = !!image;
          let res;
          try {
            res = await llm(buildFixMessages(job, ctxText, feedback, image));
          } catch (e) {
            if (!image) throw e;
            usedImage = false;
            // The routed model may refuse this image (format, size): retry this call as text only.
            res = await llm(buildFixMessages(job, ctxText, feedback));
          }
          text = res.text;
          model = (res.model || 'unknown') + (usedImage ? ' +vision' : '');
        } catch (e) {
          const attempt: Attempt = {
            n,
            model,
            ms: Date.now() - start,
            rejected: `invalid response: ${(e as Error).message}`,
          };
          attempts.push(attempt);
          emit({ type: 'attempt', jobId: job.id, attempt });
          feedback.push(attempt.rejected!);
          continue;
        }

        let prop;
        try {
          prop = parseProposal(text);
        } catch (e) {
          const attempt: Attempt = {
            n,
            model,
            ms: Date.now() - start,
            rejected: `invalid response: ${(e as Error).message}`,
          };
          attempts.push(attempt);
          emit({ type: 'attempt', jobId: job.id, attempt });
          feedback.push(attempt.rejected!);
          continue;
        }

        if (prop.needs_human_reason) {
          const attempt: Attempt = { n, model, ms: Date.now() - start, explanation: prop.explanation };
          attempts.push(attempt);
          emit({ type: 'attempt', jobId: job.id, attempt });
          return finish({ job, status: 'needs_human', attempts, reason: prop.needs_human_reason });
        }

        const scriptReason = scriptCheck(prop.replacement_html);
        if (scriptReason) {
          const attempt: Attempt = {
            n,
            model,
            ms: Date.now() - start,
            explanation: prop.explanation,
            rejected: scriptReason,
          };
          attempts.push(attempt);
          emit({ type: 'attempt', jobId: job.id, attempt });
          feedback.push(scriptReason);
          continue;
        }

        const fix: AppliedFix = { kind: 'html', html: prop.replacement_html };
        const v = await tryVerify(job, fix, beforeFacts);
        const attempt: Attempt = {
          n,
          model,
          ms: Date.now() - start,
          fix,
          explanation: prop.explanation,
        };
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
        const result: JobResult = {
          job,
          status: isReview ? 'review' : 'fixed',
          attempts,
          accepted: attempt,
        };
        if (isReview) result.reviewLabel = 'review suggested';
        return finish(result);
      }

      return finish({ job, status: 'needs_human', attempts, reason: 'all attempts rejected' });
    };

    const processed = await pool(jobs, concurrency, processJob);
    const results: JobResult[] = [...immediate, ...processed];

    // Contrast axe could not decide: try an opaque white, then black background with the nearest passing
    // text colour. Accepted only if axe can now decide and passes the node, and no rule rose.
    let incompleteResolved = 0;
    for (const [k, { node, fg, bg: existingBg, avg }] of incompleteNodes.entries()) {
      const job: Job = { id: `incomplete-contrast-${k}`, ruleId: 'color-contrast', nodes: [node] };
      emit({ type: 'working', jobId: job.id });
      const attempts: Attempt[] = [];
      let accepted: Attempt | undefined;
      const ratio = parseRatio(node.data?.expectedContrastRatio ?? '4.5:1');
      // keep the element's own opaque background when it has one; otherwise white, then black
      const backgrounds = [...new Set([existingBg, avg ?? '', '#ffffff', '#000000'].filter(Boolean))];
      for (const [i, bg] of backgrounds.entries()) {
        const start = Date.now();
        let fix: AppliedFix;
        try {
          fix = { kind: 'style', color: nearestPassingColor(fg, bg, ratio), background: bg };
        } catch {
          continue;
        }
        const reason = await withPage(
          browser,
          url,
          async (p) => {
            if (!(await applyFix(p, node.target, fix, job.id))) return 'target not found';
            await settle(p);
            const still = (await scanIncompleteContrast(p)).some((n) => n.target === node.target);
            if (still) return 'axe still cannot decide';
            const scan = await scanPage(p);
            if (scan.some((n) => n.ruleId === 'color-contrast' && n.target === node.target)) return 'contrast still failing';
            const counts = countRules(scan);
            const risen = [...counts].filter(([r, c]) => c > (baselineCounts.get(r) ?? 0)).map(([r]) => r);
            return risen.length ? `introduced new violations: ${risen.join(', ')}` : null;
          },
          ctxOpts,
        ).catch((e) => `verify error: ${(e as Error).message}`);
        const attempt: Attempt = { n: i + 1, model: 'deterministic', ms: Date.now() - start, fix, explanation: `solid ${bg} background, text ${fix.color} (axe: ${node.incomplete})` };
        if (reason) attempt.rejected = reason;
        attempts.push(attempt);
        emit({ type: 'attempt', jobId: job.id, attempt });
        if (!reason) {
          accepted = attempt;
          break;
        }
      }
      const r: JobResult = accepted
        ? { job, status: 'review', attempts, accepted, reviewLabel: 'text over an image or gradient: solid background added, review the design' }
        : { job, status: 'needs_human', attempts, reason: `axe could not decide (${node.incomplete}) and no solid background passed` };
      if (accepted) incompleteResolved++;
      emit({ type: 'done', result: r });
      results.push(r);
    }

    const accepted = results.filter(
      (r) => r.accepted && (r.status === 'fixed' || r.status === 'review'),
    );

    let finalScan: ViolationNode[] = [];
    let afterHtml = '';
    {
      const mergeCtx = await browser.newContext(ctxOpts);
      try {
        const page = await mergeCtx.newPage();
        await gotoAndSettle(page, url);

        const flatTargets = accepted.flatMap((r) => r.job.nodes.map((n) => n.target));
        const depthArr: number[] = await page.evaluate((targets: string[]) => {
          const w = window as any;
          const res = w.__ramahResolve;
          return targets.map((t) => {
            const el = res ? res(t) : document.querySelector(t);
            if (!el) return 9999;
            let d = 0;
            let p = el.parentElement;
            while (p) {
              d++;
              p = p.parentElement;
            }
            return d;
          });
        }, flatTargets);
        const jobDepth = new Map<JobResult, number>();
        let di = 0;
        for (const r of accepted) {
          let d = 9999;
          for (let i = 0; i < r.job.nodes.length; i++) d = Math.min(d, depthArr[di++]);
          jobDepth.set(r, d);
        }
        const ordered = [...accepted].sort((a, b) => jobDepth.get(a)! - jobDepth.get(b)!);

        const applyAll = async (p: Page, list: JobResult[]) => {
          for (const r of list) {
            for (let i = 0; i < r.job.nodes.length; i++) {
              const ok = await applyFix(p, r.job.nodes[i].target, r.accepted!.fix!, `${r.job.id}-${i}`);
              if (!ok && r.status !== 'needs_human') {
                r.status = 'needs_human';
                r.reason = 'target not found during merge';
                delete r.reviewLabel;
              }
            }
          }
        };

        await applyAll(page, ordered);
        await settle(page);
        await stripMarks(page);
        finalScan = await scanPage(page);
        const counts = countRules(finalScan);
        const anyRisen = [...counts].some(([r, c]) => c > (baselineCounts.get(r) ?? 0));

        if (anyRisen) {
          // ponytail: linear greedy instead of bisect; fine for ≤60 jobs
          const kept: JobResult[] = [];
          for (const candidate of ordered) {
            await gotoAndSettle(page, url);
            await applyAll(page, [...kept, candidate]);
            await settle(page);
            await stripMarks(page);
            const scan = await scanPage(page);
            const c = countRules(scan);
            const risen = [...c].some(([r, n]) => n > (baselineCounts.get(r) ?? 0));
            if (risen) {
              candidate.status = 'needs_human';
              candidate.reason = 'dropped during merge';
              delete candidate.reviewLabel;
            } else {
              kept.push(candidate);
            }
          }
          await gotoAndSettle(page, url);
          await applyAll(page, kept);
          await settle(page);
          await stripMarks(page);
          finalScan = await scanPage(page);
        }

        afterHtml = injectBase(await page.content(), url);
        keyboardAfter = await keyboardAudit(page);
        // same elements in a different tab order is a regression a count cannot show
        keyboardAfter.orderChanged =
          JSON.stringify(keyboardAfter.order ?? []) !== JSON.stringify(keyboardBefore.order ?? []);
      } finally {
        await mergeCtx.close();
      }
    }

    const finalKeys = new Set(finalScan.map(nodeKey));
    for (const r of results) {
      if (r.accepted && (r.status === 'fixed' || r.status === 'review')) {
        if (r.job.nodes.some((n) => finalKeys.has(nodeKey(n)))) {
          r.status = 'needs_human';
          r.reason = 'still failing after merge';
          delete r.reviewLabel;
        }
      }
    }

    let mobileResult: RunJson['mobile'];
    if (both) {
      const final = await withPage(
        browser,
        url,
        async (mp) => {
          for (const r of results) {
            if (!r.accepted?.fix || (r.status !== 'fixed' && r.status !== 'review')) continue;
            for (let i = 0; i < r.job.nodes.length; i++) await applyFix(mp, r.job.nodes[i].target, r.accepted.fix, `${r.job.id}-${i}`);
          }
          await settle(mp);
          await stripMarks(mp);
          return scanPage(mp);
        },
        MOBILE,
      );
      const byRule = (nodes: ViolationNode[]) => {
        const m: Record<string, number> = {};
        for (const n of nodes) m[n.ruleId] = (m[n.ruleId] ?? 0) + 1;
        return m;
      };
      // separate mobile baseline: violations that exist only at the phone viewport
      const desktopKeys = new Set(allBaseline.map(nodeKey));
      mobileResult = {
        before: mobileBaseline.filter(keep).length,
        after: final.filter(keep).length,
        byRuleBefore: byRule(mobileBaseline.filter(keep)),
        byRuleAfter: byRule(final.filter(keep)),
        mobileOnly: mobileBaseline.filter(keep).filter((n) => !desktopKeys.has(nodeKey(n))).length,
      };
    }

    const failedRules = opts.failRules?.length ? remainingRules(finalScan.filter(keep), opts.failRules) : 0;
    const metrics = computeMetrics(baselineNodes, finalScan.filter(keep), results, Date.now() - t0);
    emit({ type: 'final', metrics });

    return {
      version: 1,
      mode: 'url',
      target: url,
      startedAt,
      events,
      jobs: results,
      metrics,
      finalNodes: finalScan.filter(keep),
      beforeHtml,
      afterHtml,
      usage,
      keyboard: { before: keyboardBefore, after: keyboardAfter },
      ...(mobileResult ? { mobile: mobileResult } : {}),
      ...(incomplete ? { incomplete: { found: incompleteNodes.length, resolved: incompleteResolved } } : {}),
      ...(opts.failRules?.length ? { failedRules } : {}),
    };
  } finally {
    await browser.close();
  }
}
