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

/**
 * Contrast that axe could not decide because the text sits on an image, a gradient or overlapping content
 * ("incomplete" results). Ramah can resolve these by giving the text a solid background it is proven against.
 */
export async function scanIncompleteContrast(page: Page, all = false): Promise<ViolationNode[]> {
  const script = await page.addScriptTag({ content: axe.source });
  try {
    const results = await page.evaluate(() =>
      (window as any).axe.run(document, { runOnly: { type: 'rule', values: ['color-contrast'] }, resultTypes: ['incomplete'] }),
    );
    const out: ViolationNode[] = [];
    for (const v of results?.incomplete ?? []) {
      for (const n of v.nodes ?? []) {
        const d = n.any?.[0]?.data ?? {};
        if (!all && !['bgImage', 'bgGradient', 'bgOverlap'].includes(d.messageKey)) continue;
        const target: unknown[] = Array.isArray(n.target) ? n.target : [];
        if (target.length !== 1 || Array.isArray(target[0])) continue;
        out.push({
          ruleId: 'color-contrast',
          impact: (v.impact ?? 'serious') as Impact,
          description: v.description ?? '',
          helpUrl: v.helpUrl ?? '',
          target: String(target[0]),
          html: n.html ?? '',
          failureSummary: n.any?.[0]?.message ?? '',
          data: { expectedContrastRatio: d.expectedContrastRatio, fontSize: d.fontSize, fontWeight: d.fontWeight },
          incomplete: d.messageKey,
        });
      }
    }
    return out;
  } finally {
    await script.evaluate((el) => el.parentNode?.removeChild(el)).catch(() => {});
  }
}
