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
const runsDir = path.join(root, 'runs');
fs.mkdirSync(runsDir, { recursive: true });

const llm = fireworksLlm({ model });
const rows: { name: string; run: RunJson }[] = [];

for (const entry of entries) {
  process.stdout.write(`${entry.name} (${entry.url}) ... `);
  const run = await runUrl({ url: entry.url, llm });
  fs.writeFileSync(path.join(runsDir, `${entry.name}.json`), JSON.stringify(run, null, 2));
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
lines.push(`Measured — not estimated · ${date} · model \`${model}\``, '');
lines.push('| page | before | after | fixed | to review | needs human | rejected attempts | new | time (s) |');
lines.push('|---|---|---|---|---|---|---|---|---|');
const totals = { before: 0, after: 0, fixed: 0, toReview: 0, remaining: 0, rejected: 0, newV: 0, ms: 0 };
for (const { name, run } of rows) {
  const m = run.metrics;
  const after = m.remaining + m.newViolations;
  lines.push(
    `| ${name} | ${m.before} | ${after} | ${m.fixed} | ${m.toReview} | ${m.remaining} | ${m.rejectedAttempts} | ${m.newViolations} | ${(m.ms / 1000).toFixed(1)} |`,
  );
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
  `| **Total** | **${totals.before}** | **${totals.after}** | **${totals.fixed}** | **${totals.toReview}** | **${totals.remaining}** | **${totals.rejected}** | **${totals.newV}** | **${(totals.ms / 1000).toFixed(1)}** |`,
);
lines.push('');
fs.writeFileSync(path.join(root, 'results.md'), lines.join('\n'));

if (failed) process.exit(1);
