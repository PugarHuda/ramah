import type { JobResult, RunJson } from './types.ts';

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const md = (s: string) => s.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').replace(/`/g, "'");

function after(r: RunJson): number {
  return r.metrics.remaining + r.metrics.newViolations;
}

function where(j: JobResult): string {
  const n = j.job.nodes[0];
  return (n.page ? `${n.page} ` : '') + n.target;
}

function humanReason(j: JobResult): string {
  const last = [...j.attempts].reverse().find((a) => a.rejected)?.rejected;
  return j.reason === 'all attempts rejected' && last ? `all attempts rejected (last: ${last})` : (j.reason ?? '');
}

function fixText(j: JobResult): string {
  return j.accepted?.explanation ?? j.accepted?.edit?.explanation ?? '';
}

function totals(runs: RunJson[]) {
  const t = { before: 0, after: 0, fixed: 0, review: 0, human: 0, calls: 0, tokens: 0, kbBefore: 0, kbAfter: 0, stops: 0 };
  for (const r of runs) {
    t.before += r.metrics.before;
    t.after += after(r);
    t.fixed += r.metrics.fixed;
    t.review += r.metrics.toReview;
    t.human += r.metrics.remaining;
    t.calls += r.usage?.calls ?? 0;
    t.tokens += (r.usage?.tokensIn ?? 0) + (r.usage?.tokensOut ?? 0);
    t.kbBefore += r.keyboard?.before.unnamed ?? 0;
    t.kbAfter += r.keyboard?.after.unnamed ?? 0;
    t.stops += r.keyboard?.before.stops ?? 0;
  }
  return t;
}

/** Markdown summary for a PR comment or the GitHub job summary. */
export function reportMarkdown(runs: RunJson[]): string {
  const t = totals(runs);
  const lines = [
    '## Ramah accessibility check',
    '',
    `**${t.before} → ${t.after}** violating nodes (axe-core WCAG A/AA) · fixed ${t.fixed} (${t.review} to review) · needs human ${t.human}`,
    '',
    '| page | before | after | fixed | to review | needs human | unnamed tab stops | LLM calls |',
    '|---|---|---|---|---|---|---|---|',
  ];
  for (const r of runs) {
    const kb = r.keyboard ? `${r.keyboard.before.unnamed} → ${r.keyboard.after.unnamed} (of ${r.keyboard.before.stops})` : '–';
    lines.push(
      `| ${md(r.target)} | ${r.metrics.before} | ${after(r)} | ${r.metrics.fixed} | ${r.metrics.toReview} | ${r.metrics.remaining} | ${kb} | ${r.usage?.calls ?? '–'} |`,
    );
  }
  const human = runs.flatMap((r) => r.jobs.filter((j) => j.status === 'needs_human'));
  if (human.length) {
    lines.push('', '<details><summary>Needs a human (' + human.length + ')</summary>', '');
    for (const j of human.slice(0, 30)) lines.push(`- \`${md(j.job.ruleId)}\` ${md(where(j))}: ${md(humanReason(j))}`);
    lines.push('', '</details>');
  }
  const models = new Map<string, number>();
  for (const r of runs) for (const j of r.jobs) if (j.accepted) models.set(j.accepted.model, (models.get(j.accepted.model) ?? 0) + 1);
  if (models.size) {
    lines.push('', 'Fixes written by (Fireworks Nexus Auto receipts): ' + [...models].map(([m, n]) => `\`${md(m)}\` ×${n}`).join(', '));
  }
  lines.push('', '_Every fix was re-scanned before it counted. Automated checks find only part of accessibility issues; this is not a compliance certificate._');
  return lines.join('\n') + '\n';
}

/** Standalone, accessible HTML report an agency can hand to a client. */
export function reportHtml(runs: RunJson[], title = 'Accessibility report'): string {
  const t = totals(runs);
  const date = (runs[0]?.startedAt ?? new Date().toISOString()).slice(0, 10);
  const pct = t.before ? Math.round(((t.before - t.after) / t.before) * 100) : 100;
  const section = (heading: string, list: JobResult[], body: (j: JobResult) => string) =>
    list.length
      ? `<section><h2>${esc(heading)} <span class="n">(${list.length})</span></h2><ul>${list.map((j) => `<li><code>${esc(j.job.ruleId)}</code> <span class="where">${esc(where(j))}</span><br>${body(j)}</li>`).join('')}</ul></section>`
      : '';
  const all = runs.flatMap((r) => r.jobs);
  const rows = runs
    .map(
      (r) =>
        `<tr><th scope="row">${esc(r.target)}</th><td>${r.metrics.before}</td><td>${after(r)}</td><td>${r.metrics.fixed}</td><td>${r.metrics.toReview}</td><td>${r.metrics.remaining}</td><td>${r.keyboard ? `${r.keyboard.before.unnamed} → ${r.keyboard.after.unnamed}` : '–'}</td></tr>`,
    )
    .join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · ${esc(date)}</title>
<style>
  body { font: 16px/1.5 system-ui, sans-serif; color: #1a1a1a; background: #fff; max-width: 920px; margin: 0 auto; padding: 24px; }
  h1 { margin-bottom: 4px; } .sub { color: #555; margin-top: 0; }
  .cards { display: flex; flex-wrap: wrap; gap: 12px; margin: 20px 0; }
  .card { border: 1px solid #ccc; border-radius: 8px; padding: 12px 16px; min-width: 150px; }
  .card b { display: block; font-size: 28px; }
  table { border-collapse: collapse; width: 100%; margin: 12px 0 24px; }
  th, td { border-bottom: 1px solid #ddd; padding: 6px 8px; text-align: left; }
  thead th { background: #f3f3f3; }
  code { background: #f3f3f3; padding: 1px 4px; border-radius: 4px; }
  .where { color: #555; font-family: ui-monospace, monospace; font-size: 13px; word-break: break-all; }
  li { margin-bottom: 10px; } .n { color: #555; font-weight: normal; }
  footer { color: #555; font-size: 14px; border-top: 1px solid #ddd; margin-top: 32px; padding-top: 12px; }
  :focus-visible { outline: 2px solid #0057b8; outline-offset: 2px; }
</style>
</head>
<body>
<main>
<h1>${esc(title)}</h1>
<p class="sub">${esc(runs.map((r) => r.target).join(', '))} · ${esc(date)} · generated by Ramah</p>
<div class="cards">
  <div class="card"><b>${t.before} → ${t.after}</b>automated WCAG A/AA failures</div>
  <div class="card"><b>${pct}%</b>of them fixed and verified</div>
  <div class="card"><b>${t.kbBefore} → ${t.kbAfter}</b>keyboard stops with no name (of ${t.stops})</div>
  <div class="card"><b>${t.human}</b>need a person</div>
</div>
<h2>Pages</h2>
<table>
<caption class="sub">Counts are axe-core violating nodes; the last column walks the page with the Tab key.</caption>
<thead><tr><th scope="col">page</th><th scope="col">before</th><th scope="col">after</th><th scope="col">fixed</th><th scope="col">to review</th><th scope="col">needs human</th><th scope="col">unnamed tab stops</th></tr></thead>
<tbody>${rows}</tbody>
</table>
${section('Needs a person', all.filter((j) => j.status === 'needs_human'), (j) => esc(humanReason(j)))}
${section('Fixed, please review', all.filter((j) => j.status === 'review'), (j) => esc(j.reviewLabel ?? '') + (fixText(j) ? ': ' + esc(fixText(j)) : ''))}
${section('Fixed', all.filter((j) => j.status === 'fixed'), (j) => esc(fixText(j)))}
</main>
<footer>
<p>Each fix was applied in a fresh browser and counted only if the violation disappeared and nothing new appeared. Colour and alt-text changes are marked for review. Automated tools find only part of accessibility problems (Deque estimates about 57% by volume), so this report is not a compliance certificate.</p>
</footer>
</body>
</html>
`;
}
