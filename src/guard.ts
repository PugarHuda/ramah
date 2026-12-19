export interface Facts {
  exists: boolean;
  interactiveCount: number;
  visibleText: string;
  ariaHiddenContent: number;
  presentationalContent: number;
  emptyAltNonDecorative: number;
}

export function scriptCheck(html: string): string | null {
  // The plan's contract regex, widened to cover `<svg/onload=>` and javascript: URLs
  const bad =
    /<script\b|<style\b|<link\b|[\s/]on[a-z]+\s*=|(?:href|src|action|formaction|xlink:href)\s*=\s*["']?\s*javascript\s*:|<iframe\b|<object\b|<embed\b/i;
  return bad.test(html) ? 'script or inline handler not allowed' : null;
}

export function guard(before: Facts, after: Facts): string | null {
  if (!after.exists) return 'element removed';
  if (after.interactiveCount < before.interactiveCount) return 'interactive element removed';
  const beforeText = before.visibleText.replace(/\s+/g, ' ').trim();
  const afterText = after.visibleText.replace(/\s+/g, ' ').trim();
  if (!afterText.includes(beforeText)) return 'visible text changed';
  if (after.ariaHiddenContent > before.ariaHiddenContent) {
    return 'aria-hidden added to content or focusable element';
  }
  if (after.presentationalContent > before.presentationalContent) return 'presentation role added to content';
  if (after.emptyAltNonDecorative > before.emptyAltNonDecorative) return 'empty alt on meaningful image';
  return null;
}

// Constructs that execute or pull in code in templates and components. An accessibility edit to a source file
// only adds attributes or text; it never needs more of these than the original snippet had.
const SOURCE_CODE_TOKENS: [string, RegExp][] = [
  ['<script', /<script\b/gi],
  ['server tag <? / <%', /<[?%]/g],
  ['template tag {{ / {%', /\{[{%]/g],
  ['expression {', /\{/g],
  ['template literal', /`|\$\{/g],
  ['import/require', /\bimport\b|\brequire\s*\(/g],
  ['eval/Function', /\beval\s*\(|\bnew\s+Function\b|\bFunction\s*\(/g],
  ['event handler', /\son[a-z]+\s*=|\son[A-Z]\w*\s*=/g],
  ['framework handler/raw html', /\s(v-on:|@[a-z]|v-html|dangerouslySetInnerHTML|innerHTML|\{@html)/gi],
  ['javascript: URL', /javascript:/gi],
  ['new element', /<[a-zA-Z]/g],
  // the same cheats the DOM guard rejects in URL and repo mode
  ['aria-hidden', /aria-hidden\s*=\s*["'{]?\s*true/gi],
  ['presentation role', /role\s*=\s*["']?(presentation|none)\b/gi],
  ['hiding', /\bhidden\b|display\s*:\s*['"]?none|visibility\s*:\s*['"]?hidden/gi],
  ['empty alt', /\balt\s*=\s*(""|''|\{\s*(""|'')\s*\})/gi],
];

/**
 * Framework mode writes model edits into files the dev server executes (JSX, PHP, templates).
 * Reject any edit that adds code: only attribute and text changes pass.
 */
export function sourceEditCheck(search: string, replace: string): string | null {
  for (const [name, re] of SOURCE_CODE_TOKENS) {
    const before = (search.match(re) ?? []).length;
    const after = (replace.match(re) ?? []).length;
    if (after > before) return `edit adds code to a source file (${name})`;
  }
  return null;
}
