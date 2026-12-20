import fs from 'node:fs';
import path from 'node:path';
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
export function reportMarkdown(runs: RunJson[], history: HistoryPoint[] = []): string {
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
  if (history.length > 1) {
    lines.push('', '**Trend** (violations before → after per run): ' + history.slice(-8).map((h) => `${h.date.slice(5)} ${h.before}→${h.after}`).join(' · '));
  }
  lines.push('', '_Every fix was re-scanned before it counted. Automated checks find only part of accessibility issues; this is not a compliance certificate._');
  return lines.join('\n') + '\n';
}

export interface HistoryPoint { date: string; target: string; before: number; after: number; unnamedBefore?: number; unnamedAfter?: number; calls?: number }

/** One summary point per run, for the trend section. */
export function historyPoint(r: RunJson): HistoryPoint {
  return {
    date: r.startedAt.slice(0, 10),
    target: r.target,
    before: r.metrics.before,
    after: after(r),
    unnamedBefore: r.keyboard?.before.unnamed,
    unnamedAfter: r.keyboard?.after.unnamed,
    calls: r.usage?.calls,
  };
}

/** Append points to a history file (same target+date replaces the earlier entry). */
export function appendHistory(file: string, runs: RunJson[]): HistoryPoint[] {
  let list: HistoryPoint[] = [];
  try {
    list = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(list)) list = [];
  } catch {}
  for (const r of runs) {
    const p = historyPoint(r);
    const i = list.findIndex((x) => x.target === p.target && x.date === p.date);
    if (i >= 0) list[i] = p;
    else list.push(p);
  }
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(list, null, 2));
  return list;
}

/** Small bar chart of violating nodes before → after per history point (labelled; the table is the text alternative). */
function trendSvg(history: HistoryPoint[]): string {
  const w = 720;
  const h = 180;
  const max = Math.max(1, ...history.map((x) => x.before));
  const slot = w / history.length;
  const bar = Math.min(46, slot * 0.34);
  const bars = history
    .map((x, i) => {
      const cx = i * slot + slot / 2;
      const hb = Math.round((x.before / max) * 120);
      const ha = Math.round((x.after / max) * 120);
      return (
        `<rect x="${cx - bar - 2}" y="${140 - hb}" width="${bar}" height="${hb}" rx="3" fill="#c9c0ad"/>` +
        `<rect x="${cx + 2}" y="${140 - ha}" width="${bar}" height="${ha}" rx="3" fill="#1c6b3c"/>` +
        `<text x="${cx}" y="${158}" text-anchor="middle" font-size="11" fill="#4f483d">${esc(x.date.slice(5))}</text>` +
        `<text x="${cx}" y="${174}" text-anchor="middle" font-size="11" fill="#4f483d">${x.before}→${x.after}</text>`
      );
    })
    .join('');
  return `<svg role="img" aria-label="Trend: grey bars are violations before, green bars after, per run" viewBox="0 0 ${w} ${h}" width="100%" style="max-width:${w}px;height:auto;margin-top:8px"><line x1="0" y1="140" x2="${w}" y2="140" stroke="#16130f"/>${bars}</svg>`;
}

/** Standalone, accessible HTML report an agency can hand to a client. */
const STR = {
  en: {
    title: 'Accessibility report', by: 'generated by Ramah', failures: 'automated WCAG A/AA failures', fixedPct: 'of them fixed and verified',
    kb: (n: number) => `keyboard stops with no name (of ${n})`, human: 'need a person', pages: 'Pages',
    caption: 'Counts are axe-core violating nodes; the last column walks the page with the Tab key.',
    cols: ['page', 'before', 'after', 'fixed', 'to review', 'needs human', 'unnamed tab stops'],
    needs: 'Needs a person', review: 'Fixed, please review', fixed: 'Fixed', history: 'History', runs: (n: number) => `${n} run${n === 1 ? '' : 's'}`,
    footer: 'Each fix was applied in a fresh browser and counted only if the violation disappeared and nothing new appeared. Colour and alt-text changes are marked for review. Automated tools find only part of accessibility problems (Deque estimates about 57% by volume), so this report is not a compliance certificate.',
  },
  id: {
    title: 'Laporan aksesibilitas', by: 'dibuat oleh Ramah', failures: 'pelanggaran WCAG A/AA otomatis', fixedPct: 'sudah diperbaiki dan diverifikasi',
    kb: (n: number) => `titik Tab tanpa nama (dari ${n})`, human: 'perlu dicek orang', pages: 'Halaman',
    caption: 'Angka = elemen yang melanggar menurut axe-core; kolom terakhir menelusuri halaman dengan tombol Tab.',
    cols: ['halaman', 'sebelum', 'sesudah', 'diperbaiki', 'perlu review', 'perlu orang', 'titik Tab tanpa nama'],
    needs: 'Perlu dicek orang', review: 'Sudah diperbaiki, mohon direview', fixed: 'Sudah diperbaiki', history: 'Riwayat', runs: (n: number) => `${n} kali`,
    footer: 'Setiap perbaikan diterapkan di browser baru dan hanya dihitung jika pelanggarannya hilang dan tidak muncul masalah baru. Perubahan warna dan teks alternatif gambar ditandai untuk direview. Alat otomatis hanya menemukan sebagian masalah aksesibilitas (Deque memperkirakan sekitar 57%), jadi laporan ini bukan sertifikat kepatuhan.',
  },
};
export type ReportLang = keyof typeof STR;

export function reportHtml(runs: RunJson[], title?: string, history: HistoryPoint[] = [], lang: ReportLang = 'en'): string {
  const L = STR[lang] ?? STR.en;
  title ??= L.title;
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
  const trend =
    history.length > 0
      ? `<section><h2>${L.history} <span class="n">(${L.runs(history.length)})</span></h2>
<table>
<caption class="sub">Violating nodes before → after, newest last.</caption>
<thead><tr><th scope="col">date</th><th scope="col">page</th><th scope="col">before</th><th scope="col">after</th><th scope="col">unnamed tab stops</th><th scope="col">LLM calls</th></tr></thead>
<tbody>${history
          .map(
            (h) =>
              `<tr><th scope="row">${esc(h.date)}</th><td>${esc(h.target)}</td><td>${h.before}</td><td>${h.after}</td><td>${h.unnamedBefore === undefined ? '–' : `${h.unnamedBefore} → ${h.unnamedAfter ?? '–'}`}</td><td>${h.calls ?? '–'}</td></tr>`,
          )
          .join('')}</tbody>
</table>${trendSvg(history)}</section>`
      : '';
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)} · ${esc(date)}</title>
<style>
  body { font: 17px/1.55 "Segoe UI", system-ui, sans-serif; color: #16130f; background: #f2ecdf; max-width: 980px; margin: 0 auto; padding: 36px 28px 48px; }
  h1 { font-family: Georgia, "Times New Roman", serif; font-size: 46px; font-weight: 700; letter-spacing: -.015em; line-height: 1.05; margin: 0 0 8px; }
  h2 { font-family: Georgia, "Times New Roman", serif; font-size: 27px; margin: 36px 0 12px; border-top: 2px solid #16130f; padding-top: 12px; }
  .sub { color: #4f483d; margin-top: 0; }
  .cards { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 0; margin: 26px 0; border-top: 2px solid #16130f; border-bottom: 1px solid #16130f; }
  .card { border-left: 1px solid #16130f; padding: 14px 18px 16px; min-width: 0; }
  .card:first-child { border-left: 0; padding-left: 0; }
  .card b { display: block; font-family: Georgia, "Times New Roman", serif; font-size: 34px; line-height: 1.08; font-weight: 700; }
  caption { text-align: left; }
  table { border-collapse: collapse; width: 100%; margin: 12px 0 24px; font-size: 15px; }
  th, td { border-bottom: 1px solid rgba(22,19,15,.28); padding: 8px 10px 8px 0; text-align: left; }
  thead th { background: transparent; border-bottom: 2px solid #16130f; font-family: ui-monospace, Consolas, monospace; font-size: 11px; letter-spacing: .1em; text-transform: uppercase; }
  code { background: rgba(22,19,15,.09); padding: 1px 5px; border-radius: 0; font-family: ui-monospace, Consolas, monospace; font-size: .88em; }
  .where { color: #4f483d; font-family: ui-monospace, monospace; font-size: 13px; word-break: break-all; }
  li { margin-bottom: 12px; } .n { color: #4f483d; font-weight: normal; font-family: Georgia, "Times New Roman", serif; }
  footer { color: #4f483d; font-size: 14px; border-top: 1px solid #16130f; margin-top: 36px; padding-top: 14px; }
  :focus-visible { outline: 3px solid #b3261a; outline-offset: 2px; }
</style>
</head>
<body>
<main>
<h1>${esc(title)}</h1>
<p class="sub">${esc(runs.map((r) => r.target).join(', '))} · ${esc(date)} · ${L.by}</p>
<div class="cards">
  <div class="card"><b>${t.before} → ${t.after}</b>${L.failures}</div>
  <div class="card"><b>${pct}%</b>${L.fixedPct}</div>
  <div class="card"><b>${t.kbBefore} → ${t.kbAfter}</b>${L.kb(t.stops)}</div>
  <div class="card"><b>${t.human}</b>${L.human}</div>
</div>
<h2>${L.pages}</h2>
<table>
<caption class="sub">${L.caption}</caption>
<thead><tr>${L.cols.map((c) => `<th scope="col">${c}</th>`).join('')}</tr></thead>
<tbody>${rows}</tbody>
</table>
${trend}
${section(L.needs, all.filter((j) => j.status === 'needs_human'), (j) => esc(humanReason(j)))}
${section(L.review, all.filter((j) => j.status === 'review'), (j) => esc(j.reviewLabel ?? '') + (fixText(j) ? ': ' + esc(fixText(j)) : ''))}
${section(L.fixed, all.filter((j) => j.status === 'fixed'), (j) => esc(fixText(j)))}
</main>
<footer>
<p>${L.footer}</p>
</footer>
</body>
</html>
`;
}

/** Shields-style SVG badge: "a11y | 31 → 1" (green when nothing is left, amber otherwise). */
export function badgeSvg(runs: RunJson[]): string {
  const t = totals(runs);
  const left = 'a11y';
  const right = `${t.before} → ${t.after}`;
  const color = t.after === 0 ? '#2e8540' : t.after <= Math.max(1, t.before * 0.1) ? '#b36b00' : '#c0392b';
  const w = (s: string) => Math.round(s.length * 6.6 + 12);
  const lw = w(left);
  const rw = w(right);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${lw + rw}" height="20" role="img" aria-label="${esc(left)}: ${esc(right)} violating nodes">
<title>${esc(left)}: ${esc(right)} violating nodes (Ramah, axe-core WCAG A/AA)</title>
<rect width="${lw}" height="20" fill="#4f483d"/><rect x="${lw}" width="${rw}" height="20" fill="${color}"/>
<g fill="#fff" text-anchor="middle" font-family="Verdana,DejaVu Sans,sans-serif" font-size="11">
<text x="${lw / 2}" y="14">${esc(left)}</text><text x="${lw + rw / 2}" y="14">${esc(right)}</text></g></svg>
`;
}

/** SARIF 2.1.0 for GitHub code scanning: remaining violations of the final scan, one result each. */
export function sarifJson(runs: RunJson[]): string {
  const level: Record<string, string> = { critical: 'error', serious: 'error', moderate: 'warning', minor: 'note' };
  const rules: { id: string; shortDescription: { text: string }; helpUri?: string }[] = [];
  const ruleIndex = new Map<string, number>();
  const results: unknown[] = [];
  for (const r of runs) {
    for (const n of r.finalNodes ?? []) {
      if (!ruleIndex.has(n.ruleId)) {
        ruleIndex.set(n.ruleId, rules.length);
        rules.push({ id: n.ruleId, shortDescription: { text: n.description || n.ruleId }, ...(n.helpUrl ? { helpUri: n.helpUrl } : {}) });
      }
      results.push({
        ruleId: n.ruleId,
        ruleIndex: ruleIndex.get(n.ruleId),
        level: level[n.impact] ?? 'warning',
        message: { text: `${n.description}${n.failureSummary ? ` — ${n.failureSummary}` : ''}` },
        locations: [{ physicalLocation: { artifactLocation: { uri: r.target } } }],
        fingerprints: { ramahTarget: `${r.target}|${n.ruleId}|${n.target}` },
      });
    }
  }
  return JSON.stringify(
    {
      $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
      version: '2.1.0',
      runs: [
        {
          tool: {
            driver: {
              name: 'Ramah',
              informationUri: 'https://github.com/PugarHuda/ramah',
              rules,
            },
          },
          results,
        },
      ],
    },
    null,
    2,
  );
}
