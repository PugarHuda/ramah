import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { scanPage } from './scan.ts';
import { computeMetrics, settle } from './run.ts';
import { applyEdit, git, listHtml, openPr, pageKey, serveStatic } from './repo.ts';
import type { Decisions, JobResult, RunJson, ViolationNode } from './types.ts';

export function parseDecisions(text: string): Decisions {
  const d = JSON.parse(text);
  if (d?.version !== 1 || typeof d.decisions !== 'object' || !d.decisions) throw new Error('not a Ramah decisions file');
  for (const [id, v] of Object.entries<any>(d.decisions)) {
    if (v?.verdict !== 'accept' && v?.verdict !== 'reject') throw new Error(`bad verdict for ${id}`);
  }
  return d as Decisions;
}

export interface PrecisionRow { key: string; accepted: number; rejected: number; precision: number }

/** Share of reviewed fixes a human accepted, overall, per rule and per model. */
export function precision(files: Decisions[]): { overall: PrecisionRow; byRule: PrecisionRow[]; byModel: PrecisionRow[] } {
  const tally = new Map<string, { a: number; r: number }>();
  const add = (k: string, ok: boolean) => {
    const t = tally.get(k) ?? { a: 0, r: 0 };
    if (ok) t.a++;
    else t.r++;
    tally.set(k, t);
  };
  for (const f of files) {
    for (const v of Object.values(f.decisions)) {
      const ok = v.verdict === 'accept';
      add('*', ok);
      add(`rule:${v.ruleId}`, ok);
      add(`model:${v.model.replace(/ \(cached\)/, '')}`, ok);
    }
  }
  const row = (key: string): PrecisionRow => {
    const t = tally.get(key) ?? { a: 0, r: 0 };
    return { key: key.replace(/^(rule|model):/, ''), accepted: t.a, rejected: t.r, precision: t.a + t.r ? t.a / (t.a + t.r) : 0 };
  };
  const keys = [...tally.keys()];
  const sort = (rows: PrecisionRow[]) => rows.sort((x, y) => y.accepted + y.rejected - (x.accepted + x.rejected));
  return {
    overall: row('*'),
    byRule: sort(keys.filter((k) => k.startsWith('rule:')).map(row)),
    byModel: sort(keys.filter((k) => k.startsWith('model:')).map(row)),
  };
}

/**
 * Human in the loop for repo mode: undo the fixes a reviewer rejected on Ramah's branch, re-scan
 * the pages, amend the commit and (optionally) open the PR with only the approved fixes.
 */
export async function applyDecisions(o: {
  run: RunJson;
  decisions: Decisions;
  pr?: boolean;
  gh?: (args: string[]) => string;
}): Promise<{ run: RunJson; reverted: string[]; notReverted: string[] }> {
  const { run, decisions } = o;
  if (run.mode !== 'repo' || !run.repo) throw new Error('apply needs a repo-mode run.json');
  if (decisions.target !== run.target || decisions.startedAt !== run.startedAt) {
    throw new Error('these decisions were made on a different run');
  }
  const dir = path.resolve(run.repo.dir);
  if (git(dir, ['branch', '--show-current']) !== run.repo.branch) {
    throw new Error(`expected branch ${run.repo.branch} in ${run.repo.dir}`);
  }
  const reverted: string[] = [];
  const notReverted: string[] = [];
  const jobs: JobResult[] = structuredClone(run.jobs);
  for (const j of jobs) {
    if (decisions.decisions[j.job.id]?.verdict !== 'reject' || !j.accepted?.edit) continue;
    const e = j.accepted.edit;
    const file = path.join(dir, e.file);
    const text = fs.readFileSync(file, 'utf8');
    const undo = applyEdit(text, { ...e, search: e.replace, replace: e.search });
    if (!undo.ok) {
      notReverted.push(`${j.job.id}: ${undo.reason}`);
      continue;
    }
    fs.writeFileSync(file, undo.text);
    j.status = 'needs_human';
    j.reason = 'rejected by reviewer';
    delete j.reviewLabel;
    reverted.push(j.job.id);
  }

  // Re-scan so the PR numbers describe the approved fixes only.
  const baseline = run.events.find((e) => e.type === 'scan');
  const baselineNodes: ViolationNode[] = baseline && baseline.type === 'scan' ? baseline.nodes : [];
  const srv = await serveStatic(dir);
  const browser = await chromium.launch();
  const finalNodes: ViolationNode[] = [];
  try {
    for (const page of listHtml(dir)) {
      const p = await browser.newPage();
      await p.goto(`${srv.baseUrl}/${page.split('/').map(encodeURIComponent).join('/')}`, { waitUntil: 'load' });
      await settle(p);
      for (const n of await scanPage(p)) finalNodes.push({ ...n, page });
      await p.close();
    }
  } finally {
    await browser.close();
    await srv.close();
  }
  const metrics = computeMetrics(baselineNodes, finalNodes, jobs, run.metrics.ms, pageKey);
  const next: RunJson = { ...run, jobs, metrics };

  if (reverted.length) {
    git(dir, ['add', '-A']);
    git(dir, ['-c', 'commit.gpgsign=false', 'commit', '--amend', '-m', `ramah: fix ${metrics.fixed} accessibility violations`, '-m', `Reviewed: ${reverted.length} fix(es) rejected by a human and reverted.`, '-m', 'Co-Authored-By: Claude via Fireworks Nexus Auto']);
    next.diff = git(dir, ['show', '--stat', '-p', 'HEAD']);
    fs.writeFileSync(path.resolve('ramah.patch'), git(dir, ['format-patch', '-1', '--stdout']) + '\n');
  }
  if (o.pr) await openPr({ dir, branch: run.repo.branch, remote: run.repo.remote, input: run.target, run: next, gh: o.gh });
  return { run: next, reverted, notReverted };
}
