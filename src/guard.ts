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

// Framework mode writes model edits into files the dev server executes (JSX, PHP, templates).
// An accessibility edit only adds attributes (from an allowlist, with literal values) or plain text.
// Everything else in the element must stay byte-identical, so no code can be added, swapped or un-commented.

const SAFE_ATTR = /^(aria-[a-z-]+|alt|title|lang|role|for|htmlFor|id|tabindex|tabIndex|class|className|rel|target|width|height|loading|decoding|autocomplete|type|name|placeholder|href|src|style|xml:lang|dir)$/;
const BAD_ATTR_PREFIX = /^(:|@|\[|\(|\*|#|x-|hx-|v-|ng-|on)/i;
const BAD_VALUE = /javascript:|data:text\/html|url\s*\(|expression\s*\(/i;
const FORBIDDEN_DELETED = /[<>{}`$=()]|<\?|<%|<!--|\/\*|\*\/|\/\//;
const COMMENT_MARK = /<!--|-->|\/\*|\*\/|\{\{--/;

function attrListCheck(ins: string): string | null {
  let i = 0;
  let first = true;
  while (i < ins.length) {
    const ws = (first ? /^\s*/ : /^\s+/).exec(ins.slice(i))!;
    if (!first && ws[0].length === 0) return 'edit adds something other than attributes';
    i += ws[0].length;
    if (i >= ins.length) break; // trailing whitespace
    first = false;
    const m = /^([A-Za-z_:@\[(*#][\w:.\-\[\]]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/.exec(ins.slice(i));
    if (!m) return 'edit adds something other than attributes';
    const name = m[1];
    const value = m[2] ?? m[3] ?? '';
    if (BAD_ATTR_PREFIX.test(name) || name.includes(':')) return `attribute not allowed in a source edit: ${name}`;
    if (!SAFE_ATTR.test(name)) return `attribute not in the accessibility allowlist: ${name}`;
    if (BAD_VALUE.test(value)) return `unsafe value for ${name}`;
    if (name === 'alt' && value.trim() === '') return 'empty alt on a meaningful image';
    if (name === 'aria-hidden' && value.trim() === 'true') return 'aria-hidden added';
    if (name === 'role' && /^(presentation|none)$/i.test(value.trim())) return 'presentation role added';
    if (name === 'style' && /[<>{};]/.test(value.replace(/\s*;\s*$/, ''))) return 'unsafe style value';
    if (/[<>{}`]/.test(value) || /\$\(/.test(value)) return `code in the value of ${name}`;
    i += m[0].length;
  }
  return null;
}

/** True when `pos` is between '<' and '>' of a tag (so an insertion there is an attribute, not text). */
function insideTag(s: string, pos: number): boolean {
  const lt = s.lastIndexOf('<', pos - 1);
  if (lt < 0) return false;
  const gt = s.lastIndexOf('>', pos - 1);
  return lt > gt;
}

/** True when `pos` is inside a quoted attribute value of the tag it sits in. */
function insideAttrValue(s: string, pos: number): boolean {
  if (!insideTag(s, pos)) return false;
  const start = s.lastIndexOf('<', pos - 1);
  let quote = '';
  for (let i = start + 1; i < pos; i++) {
    const c = s[i];
    if (quote) {
      if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
  }
  return quote !== '';
}

function insertedCheck(ins: string, inTag: boolean): string | null {
  if (COMMENT_MARK.test(ins) || /<[?%]/.test(ins) || /\{[{%]/.test(ins)) return 'edit adds code to a source file';
  if (ins.trim() === '') return null;
  if (inTag) return attrListCheck(ins) ?? null;
  if (/[<>{}`]|\$\(|javascript:/i.test(ins)) return 'edit adds code to a source file';
  return null;
}

/** Changed hunks (deleted, inserted) between two strings, computed on word/character tokens. */
export function charHunks(a: string, b: string): { del: string; ins: string; aPos: number; bPos: number }[] {
  // Tokens are whole words, whitespace runs and single punctuation characters, so a letter inside
  // "sunrise" can never be matched with the "s" of src. O(n·m) on tokens, fine for one element.
  const tok = (s: string) => s.match(/[A-Za-z0-9_]+|\s+|[^A-Za-z0-9_\s]/g) ?? [];
  const A = tok(a);
  const B = tok(b);
  // character offsets of token starts
  const offA: number[] = [];
  const offB: number[] = [];
  let p = 0;
  for (const t of A) {
    offA.push(p);
    p += t.length;
  }
  p = 0;
  for (const t of B) {
    offB.push(p);
    p += t.length;
  }
  const n = A.length;
  const m = B.length;
  const dp: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const hunks: { del: string; ins: string; aPos: number; bPos: number }[] = [];
  let i = 0;
  let j = 0;
  let del = '';
  let ins = '';
  let aPos = 0;
  let bPos = 0;
  const flush = () => {
    if (del || ins) hunks.push({ del, ins, aPos, bPos });
    del = '';
    ins = '';
  };
  while (i < n && j < m) {
    if (A[i] === B[j]) {
      flush();
      i++;
      j++;
      // the next change starts after this equal token
      aPos = i < n ? offA[i] : a.length;
      bPos = j < m ? offB[j] : b.length;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      del += A[i++];
    } else {
      ins += B[j++];
    }
  }
  while (i < n) del += A[i++];
  while (j < m) ins += B[j++];
  flush();
  return hunks;
}

/** True when `pos` lies inside a template/expression code span ({...}, <?...?>, <%...%>). */
export function insideCode(s: string, pos: number): boolean {
  for (const [open, close] of [['<?', '?>'], ['<%', '%>'], ['{', '}']] as const) {
    let depth = 0;
    let i = 0;
    let inSpan = false;
    while (i <= pos && i < s.length) {
      if (s.startsWith(open, i)) {
        if (open === '{' && s.startsWith('{{', i)) {
          // {{ ... }} (or JSX {{ expr }}): skip to the matching close
          const end = s.indexOf('}}', i + 2);
          const stop = end < 0 ? s.length : end + 2;
          if (pos >= i && pos < stop) inSpan = true;
          i = stop;
          continue;
        }
        depth++;
        i += open.length;
        continue;
      }
      if (depth > 0 && s.startsWith(close, i)) {
        depth--;
        i += close.length;
        continue;
      }
      i++;
    }
    if (depth > 0 || inSpan) return true;
  }
  return false;
}

export function sourceEditCheck(search: string, replace: string): string | null {
  if (search.length + replace.length > 4000) return 'edit too large for a source check';
  if (search === replace) return 'edit changes nothing';
  for (const h of charHunks(search, replace)) {
    if (insideCode(search, h.aPos) || insideCode(replace, h.bPos)) return 'edit changes code inside an expression or template tag';
    // changing the text of an existing quoted attribute value (alt="Old" → alt="New") is a text edit
    const inValue = insideAttrValue(search, h.aPos) && insideAttrValue(replace, h.bPos);
    if (inValue) {
      const bad = /[<>{}`$()=]|<!--|-->|\/\*|\*\/|\/\/|javascript:/i;
      if (bad.test(h.del) || bad.test(h.ins)) return 'edit changes code in an attribute value';
      continue;
    }
    if (h.del) {
      if (COMMENT_MARK.test(h.del) || FORBIDDEN_DELETED.test(h.del)) return 'edit removes or changes code in a source file';
    }
    if (h.ins) {
      const r = insertedCheck(h.ins, insideTag(replace, h.bPos) || (h.aPos > 0 && insideTag(search, h.aPos)));
      if (r) return r;
    }
  }
  return null;
}
