import axe from 'axe-core';
import type { Page } from 'playwright';
import type { Impact, ViolationNode } from './types.ts';

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

export async function scanPage(page: Page): Promise<ViolationNode[]> {
  const script = await page.addScriptTag({ content: axe.source });
  try {
    const results = await page.evaluate(
      (tags) =>
        (window as any).axe.run(document, {
          runOnly: { type: 'tag', values: tags },
          resultTypes: ['violations'],
        }),
      WCAG_TAGS,
    );
    return normalizeAxe(results);
  } finally {
    // Keep page.content() clean: the axe script must not leak into previews or run.json.
    await script.evaluate((el) => el.parentNode?.removeChild(el)).catch(() => {});
  }
}

export function normalizeAxe(results: any): ViolationNode[] {
  const out: ViolationNode[] = [];
  for (const v of results?.violations ?? []) {
    for (const n of v.nodes ?? []) {
      const target: unknown[] = Array.isArray(n.target) ? n.target : [];
      const nested = target.length > 1 || Array.isArray(target[0]);
      const node: ViolationNode = {
        ruleId: v.id,
        impact: (v.impact ?? 'minor') as Impact,
        description: v.description ?? '',
        helpUrl: v.helpUrl ?? '',
        target: nested ? '' : String(target[0] ?? ''),
        html: n.html ?? '',
        failureSummary: n.failureSummary ?? '',
      };
      if (nested) node.unsupported = 'inside iframe or shadow DOM';
      if (v.id === 'color-contrast') {
        const d = n.any?.[0]?.data ?? {};
        node.data = {
          fgColor: d.fgColor,
          bgColor: d.bgColor,
          expectedContrastRatio: d.expectedContrastRatio,
          fontSize: d.fontSize,
          fontWeight: d.fontWeight,
        };
      }
      out.push(node);
    }
  }
  return out;
}

export function nodeKey(n: ViolationNode): string {
  return `${n.ruleId}|${n.target}`;
}
