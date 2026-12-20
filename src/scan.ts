import axe from 'axe-core';
import type { Page } from 'playwright';
import type { Impact, ViolationNode } from './types.ts';
import { flatTarget, installResolve } from './pierce.ts';

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

// axe 4.x does not report iframe content through its frame messenger in this setup, so Ramah
// scans each same-origin iframe itself (injecting axe into the frame from the parent, which
// same-origin allows) and prefixes targets with the iframe's selector chain. Iframes inside an
// open shadow root are found too, with the host in the chain ("#host >>> iframe >>> button").
// Cross-origin frames throw and are skipped (the browser does not allow reading them).
export const FRAME_SCAN_SRC = (tags: string[], axeSource: string, mode: 'violations' | 'incomplete' = 'violations') => `(async function () {
  var TAGS = ${JSON.stringify(tags)};
  var OPTS = ${mode === 'incomplete' ? "{ runOnly: { type: 'rule', values: ['color-contrast'] }, resultTypes: ['incomplete'] }" : "{ runOnly: { type: 'tag', values: TAGS }, resultTypes: ['violations'] }"};
  var out = [];
  function sel(el) {
    // an id shortcut is only valid when the element sits in its own document (not inside a shadow root)
    if (el.id && /^[A-Za-z][\\w-]*$/.test(el.id) && el.getRootNode() === el.ownerDocument) return '#' + el.id;
    var parts = [];
    var cur = el;
    while (cur && cur.nodeType === 1 && cur.tagName.toLowerCase() !== 'html') {
      var p = cur.tagName.toLowerCase();
      var parent = cur.parentNode;
      if (parent && parent.nodeType === 11) {
        var hs = sel(parent.host);
        if (!hs) return null;
        parts.unshift(p);
        return hs + ' >>> ' + parts.join(' > ');
      }
      if (!parent || !parent.children) return null;
      var sameTag = Array.prototype.filter.call(parent.children, function (c) { return c.tagName === cur.tagName; });
      if (sameTag.length > 1) p += ':nth-of-type(' + (sameTag.indexOf(cur) + 1) + ')';
      parts.unshift(p);
      cur = parent;
    }
    return parts.join(' > ');
  }
  function iframesIn(doc) {
    var list = Array.prototype.slice.call(doc.querySelectorAll('iframe'));
    var walk = function (root) {
      var els = root.querySelectorAll('*');
      for (var i = 0; i < els.length; i++) {
        if (els[i].shadowRoot) {
          list = list.concat(Array.prototype.slice.call(els[i].shadowRoot.querySelectorAll('iframe')));
          walk(els[i].shadowRoot);
        }
      }
    };
    walk(doc);
    return list;
  }
  async function scanDoc(doc, chain) {
    var iframes = iframesIn(doc);
    for (var i = 0; i < iframes.length; i++) {
      var fr = iframes[i];
      var win, fdoc;
      try { win = fr.contentWindow; fdoc = fr.contentDocument; } catch (e) { continue; }
      if (!win || !fdoc || !fdoc.body) continue;
      var s = sel(fr);
      if (!s) continue;
      var ch = chain.concat([s]);
      try {
        if (!win.axe) {
          var sc = fdoc.createElement('script');
          sc.textContent = ${JSON.stringify(axeSource)};
          fdoc.documentElement.appendChild(sc);
        }
        var res = await win.axe.run(fdoc, OPTS);
        out.push({ chain: ch, results: res });
        await scanDoc(fdoc, ch);
      } catch (e) { /* cross-origin or CSP: skipped */ }
    }
  }
  await scanDoc(document, []);
  return out;
})()`;

export async function scanPage(page: Page): Promise<ViolationNode[]> {
  const script = await page.addScriptTag({ content: axe.source });
  await installResolve(page);
  try {
    const results = await page.evaluate(
      (tags) =>
        (window as any).axe.run(document, {
          runOnly: { type: 'tag', values: tags },
          resultTypes: ['violations'],
        }),
      WCAG_TAGS,
    );
    const nodes = normalizeAxe(results);
    const frames = ((await page.evaluate(FRAME_SCAN_SRC(WCAG_TAGS, axe.source)).catch(() => [])) ??
      []) as { chain: string[]; results: any }[];
    for (const f of frames ?? []) {
      nodes.push(...normalizeAxe(f.results, f.chain.join(' >>> ')));
    }
    return nodes;
  } finally {
    // Keep page.content() clean: the axe script must not leak into previews or run.json.
    await script.evaluate((el) => el.parentNode?.removeChild(el)).catch(() => {});
  }
}

export function normalizeAxe(results: any, prefix = ''): ViolationNode[] {
  const out: ViolationNode[] = [];
  for (const v of results?.violations ?? []) {
    for (const n of v.nodes ?? []) {
      const target: unknown[] = Array.isArray(n.target) ? n.target : [];
      const node: ViolationNode = {
        ruleId: v.id,
        impact: (v.impact ?? 'minor') as Impact,
        description: v.description ?? '',
        helpUrl: v.helpUrl ?? '',
        // nested chains (["#host", "#btn"] for shadow DOM, ["#frame", "#btn"] for an iframe) stay fixable
        target: (prefix ? prefix + ' >>> ' : '') + flatTarget(target),
        html: n.html ?? '',
        failureSummary: n.failureSummary ?? '',
      };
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
  await installResolve(page);
  try {
    const results = await page.evaluate(() =>
      (window as any).axe.run(document, { runOnly: { type: 'rule', values: ['color-contrast'] }, resultTypes: ['incomplete'] }),
    );
    const out = normalizeIncomplete(results, all);
    const frames = ((await page.evaluate(FRAME_SCAN_SRC([], axe.source, 'incomplete')).catch(() => [])) ??
      []) as { chain: string[]; results: any }[];
    for (const f of frames) out.push(...normalizeIncomplete(f.results, all, f.chain.join(' >>> ')));
    return out;
  } finally {
    await script.evaluate((el) => el.parentNode?.removeChild(el)).catch(() => {});
  }
}

function normalizeIncomplete(results: any, all: boolean, prefix = ''): ViolationNode[] {
  const out: ViolationNode[] = [];
  for (const v of results?.incomplete ?? []) {
    for (const n of v.nodes ?? []) {
      const d = n.any?.[0]?.data ?? {};
      if (!all && !['bgImage', 'bgGradient', 'bgOverlap'].includes(d.messageKey)) continue;
      const target: unknown[] = Array.isArray(n.target) ? n.target : [];
      if (!target.length) continue;
      out.push({
        ruleId: 'color-contrast',
        impact: (v.impact ?? 'serious') as Impact,
        description: v.description ?? '',
        helpUrl: v.helpUrl ?? '',
        target: (prefix ? prefix + ' >>> ' : '') + flatTarget(target),
        html: n.html ?? '',
        failureSummary: n.any?.[0]?.message ?? '',
        data: { expectedContrastRatio: d.expectedContrastRatio, fontSize: d.fontSize, fontWeight: d.fontWeight },
        incomplete: d.messageKey,
      });
    }
  }
  return out;
}
