import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runUrl } from '../src/run.ts';
import { fireworksLlm } from '../src/llm.ts';
import { DEFAULT_MODEL, type RunJson } from '../src/types.ts';

interface Entry {
  name: string;
  url: string;
  license: string;
  attribution: string;
  demo?: boolean;
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const entries = JSON.parse(fs.readFileSync(path.join(root, 'testset.json'), 'utf8')) as Entry[];
const model = process.env.RAMAH_MODEL ?? DEFAULT_MODEL;
// RAMAH_VISION=1 measures with --vision; RAMAH_TAG names the evidence files and the results file.
const vision = process.env.RAMAH_VISION === '1';
const tag = process.env.RAMAH_TAG ?? '';
const suffix = tag ? `-${tag}` : '';
const runsDir = path.join(root, 'runs');
fs.mkdirSync(runsDir, { recursive: true });

const llm = fireworksLlm({ model });
const rows: { name: string; run: RunJson }[] = [];

for (const entry of entries) {
  process.stdout.write(`${entry.name} (${entry.url}) ... `);
  const run = await runUrl({ url: entry.url, llm, vision });
  fs.writeFileSync(path.join(runsDir, `${entry.name}${suffix}.json`), JSON.stringify(run, null, 2));
  const m = run.metrics;
  console.log(`${m.before} → ${m.remaining + m.newViolations} · fixed ${m.fixed} · review ${m.toReview} · needs human ${m.remaining} · rejected ${m.rejectedAttempts} · new ${m.newViolations} · ${(m.ms / 1000).toFixed(1)}s`);
  rows.push({ name: entry.name, run });
}

let failed = false;
for (const { name, run } of rows) {
  const m = run.metrics;
  if (m.before !== m.fixed + m.remaining) {
    console.error(`metrics invariant failed for ${name}: before=${m.before} fixed=${m.fixed} remaining=${m.remaining}`);
    failed = true;
  }
}

const date = new Date().toISOString().slice(0, 10);
const lines: string[] = [];
lines.push('# Ramah measured results', '');
lines.push(`Measured — not estimated · ${date} · model \`${model}\`${vision ? ' · `--vision`' : ''}`, '');
lines.push('| page | before | after | fixed | to review | needs human | rejected attempts | new | time (s) | LLM calls | tokens in / out |');
lines.push('|---|---|---|---|---|---|---|---|---|---|---|');
const totals = { before: 0, after: 0, fixed: 0, toReview: 0, remaining: 0, rejected: 0, newV: 0, ms: 0, calls: 0, tin: 0, tout: 0 };
const acceptedBy: Record<string, number> = {};
for (const { name, run } of rows) {
  const m = run.metrics;
  const after = m.remaining + m.newViolations;
  const u = run.usage;
  lines.push(
    `| ${name} | ${m.before} | ${after} | ${m.fixed} | ${m.toReview} | ${m.remaining} | ${m.rejectedAttempts} | ${m.newViolations} | ${(m.ms / 1000).toFixed(1)} | ${u?.calls ?? '–'} | ${u ? `${u.tokensIn} / ${u.tokensOut}` : '–'} |`,
  );
  totals.calls += u?.calls ?? 0;
  totals.tin += u?.tokensIn ?? 0;
  totals.tout += u?.tokensOut ?? 0;
  for (const j of run.jobs) {
    const k = j.accepted?.model;
    if (k) acceptedBy[k] = (acceptedBy[k] ?? 0) + 1;
  }
  totals.before += m.before;
  totals.after += after;
  totals.fixed += m.fixed;
  totals.toReview += m.toReview;
  totals.remaining += m.remaining;
  totals.rejected += m.rejectedAttempts;
  totals.newV += m.newViolations;
  totals.ms += m.ms;
}
lines.push(
  `| **Total** | **${totals.before}** | **${totals.after}** | **${totals.fixed}** | **${totals.toReview}** | **${totals.remaining}** | **${totals.rejected}** | **${totals.newV}** | **${(totals.ms / 1000).toFixed(1)}** | **${totals.calls}** | **${totals.tin} / ${totals.tout}** |`,
);
lines.push('', 'Accepted fixes by who wrote them (Nexus routing receipts):', '');
for (const [k, n] of Object.entries(acceptedBy).sort((a, b) => b[1] - a[1])) lines.push(`- \`${k}\`: ${n}`);
lines.push('');
fs.writeFileSync(path.join(root, `results${suffix}.md`), lines.join('\n'));

if (failed) process.exit(1);
