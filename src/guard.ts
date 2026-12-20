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

// Accessibility attributes only: no href/src/type/name/target/class, so a "fix" cannot swap resources or scripts.
const SAFE_ATTR = /^(aria-[a-z-]+|alt|title|lang|role|for|htmlFor|tabindex|tabIndex|placeholder|style|xml:lang|dir)$/;
// Existing attribute values that may be re-worded (text edits): never URLs, styles or bindings.
const EDITABLE_VALUE_ATTR = /^(alt|title|aria-[a-z-]+|placeholder|lang|dir)$/i;
const BAD_ATTR_PREFIX = /^(:|@|\[|\(|\*|#|x-|hx-|v-|ng-|on)/i;
const BAD_VALUE = /javascript:|vbscript:|data:text\/html|url\s*\(|expression\s*\(|@import|behavior\s*:/i;

/** Lowercase and decode entities / strip control chars and whitespace, so "java&#115;cript:" is caught. */
export function normalizeForCheck(v: string): string {
  return v
    .replace(/&#x([0-9a-f]+);?/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);?/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&(colon|tab|newline|sol|bsol);/gi, (_, n: string) => {
      const map: Record<string, string> = { colon: ':', tab: '\t', newline: '\n', sol: '/', bsol: '\\' };
      return map[n.toLowerCase()] ?? '';
    })
    .replace(/[\u0000-\u0020\u007f]+/g, '')
    .toLowerCase();
}

function valueCheck(name: string, value: string): string | null {
  const norm = normalizeForCheck(value);
  if (BAD_VALUE.test(norm)) return `unsafe value for ${name}`;
  if (/[<>{}`]/.test(value) || /\$\(/.test(value) || /\{[{%]/.test(value)) return `code in the value of ${name}`;
  // a source edit may only set a hex colour; no escapes, functions, URLs or other properties
  if (name === 'style' && !/^(color|background-color)\s*:\s*#[0-9a-f]{3,8}\s*;?$/i.test(value)) return 'style may only set a hex colour';
  return null;
}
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
    // quoted literal, or a JSX style object holding only hex colours: style={{ color: '#767676' }}
    const m =
      /^([A-Za-z_:@\[(*#][\w:.\-\[\]]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|(\{\{[^{}]*\}\})))?/.exec(ins.slice(i));
    if (!m) return 'edit adds something other than attributes';
    const name = m[1];
    const jsxStyle = m[4] ?? '';
    if (jsxStyle) {
      if (!/^\{\{\s*((color|backgroundColor)\s*:\s*'(#[0-9a-f]{3,8})'\s*,?\s*)+\}\}$/i.test(jsxStyle)) {
        return 'JSX style may only set color or backgroundColor to a hex value';
      }
      i += m[0].length;
      continue;
    }
    const value = m[2] ?? m[3] ?? '';
    if (BAD_ATTR_PREFIX.test(name) || name.includes(':')) return `attribute not allowed in a source edit: ${name}`;
    if (!SAFE_ATTR.test(name)) return `attribute not in the accessibility allowlist: ${name}`;
    const vc = valueCheck(name, value);
    if (vc) return vc;
    if (name === 'alt' && value.trim() === '') return 'empty alt on a meaningful image';
    if (name === 'aria-hidden' && value.trim() === 'true') return 'aria-hidden added';
    if (name === 'role' && /^(presentation|none)$/i.test(value.trim())) return 'presentation role added';
    i += m[0].length;
  }
  return null;
}

interface TagState {
  inTag: boolean;
  quote: string; // open quote inside the tag, '' when none
  attr: string; // attribute whose value is open (when quote is set)
  valueStart: number; // index after the opening quote
  start: number; // index of the '<' that opened the tag (-1 when not in a tag)
}

/** Quote-aware scan of `s` up to `pos`: a '>' inside a quoted value does not close the tag. */
export function tagStateAt(s: string, pos: number): TagState {
  let inTag = false;
  let quote = '';
  let attr = '';
  let attrName = '';
  let afterEq = false;
  let valueStart = -1;
  let start = -1;
  for (let i = 0; i < pos && i < s.length; i++) {
    const c = s[i];
    if (!inTag) {
      // a tag starts only when '<' is followed by a tag-name start character (HTML tokenizer rule)
      if (c === '<' && /[A-Za-z/!?]/.test(s[i + 1] ?? '')) {
        inTag = true;
        start = i;
        attrName = '';
        afterEq = false;
      }
      continue;
    }
    if (quote) {
      if (c === quote) {
        quote = '';
        attr = '';
        valueStart = -1;
      }
      continue;
    }
    if (c === '"' || c === "'") {
      // a quoted value opens only right after '=' (whitespace allowed); a stray quote fails closed
      if (!afterEq) return { inTag: true, quote: c, attr: '', valueStart: i + 1, start };
      quote = c;
      attr = attrName;
      valueStart = i + 1;
      afterEq = false;
      attrName = '';
      continue;
    }
    if (c === '>') {
      inTag = false;
      attrName = '';
      afterEq = false;
      continue;
    }
    if (c === '=') {
      afterEq = true;
      continue;
    }
    if (/\s/.test(c)) {
      if (!afterEq) attrName = '';
      continue;
    }
    if (afterEq) {
      // unquoted value: consume until whitespace or '>'
      while (i + 1 < pos && !/[\s>]/.test(s[i + 1])) i++;
      afterEq = false;
      attrName = '';
      continue;
    }
    if (/[A-Za-z_:@\[(*#\-]/.test(c)) attrName += c;
  }
  return { inTag, quote, attr, valueStart, start };
}

/** True when `pos` is between '<' and '>' of a tag (quote-aware). */
function insideTag(s: string, pos: number): boolean {
  return tagStateAt(s, pos).inTag;
}

/** Attribute whose quoted value contains `pos`, with the full value text (null when not inside one). */
function attrValueAt(s: string, pos: number): { name: string; value: string } | null {
  const st = tagStateAt(s, pos);
  if (!st.inTag || !st.quote || !st.attr || st.valueStart < 0) return null;
  const end = s.indexOf(st.quote, pos);
  return { name: st.attr, value: s.slice(st.valueStart, end < 0 ? s.length : end) };
}

/** True when `pos` sits inside a <script> or <style> element (text there is code, not content). */
function insideRawTextElement(s: string, pos: number): boolean {
  const before = s.slice(0, pos).toLowerCase();
  const open = Math.max(before.lastIndexOf('<script'), before.lastIndexOf('<style'));
  if (open < 0) return false;
  const tag = before.startsWith('<script', open) ? '</script' : '</style';
  return before.lastIndexOf(tag) < open;
}

const MARKUP_SNIPPET = /^<[A-Za-z][\s\S]*>$/;

function insertedCheck(ins: string, inTag: boolean, ctx: { search: string; replace: string; aPos: number; bPos: number }): string | null {
  if (COMMENT_MARK.test(ins) || /<[?%]/.test(ins)) return 'edit adds code to a source file';
  if (ins.trim() === '') return null;
  // inside a tag the attribute parser decides (it knows the JSX hex-style object); anywhere else {{ / {% is code
  if (inTag) return attrListCheck(ins) ?? null;
  if (/\{[{%]/.test(ins)) return 'edit adds code to a source file';
  // Text content only: the edit must be inside a markup element and outside <script>/<style>.
  if (!MARKUP_SNIPPET.test(ctx.search.trim()) || !MARKUP_SNIPPET.test(ctx.replace.trim())) {
    return 'text may only be added inside a markup element';
  }
  if (insideRawTextElement(ctx.search, ctx.aPos) || insideRawTextElement(ctx.replace, ctx.bPos)) {
    return 'edit touches a script or style block';
  }
  // Plain words and punctuation only: no code characters, entities or escapes in text insertions.
  if (/[<>{}`$\\/=();|&#]|javascript:|<!--|-->/i.test(ins)) return 'edit adds code to a source file';
  const norm = normalizeForCheck(ins);
  if (BAD_VALUE.test(norm) || /[<>{}()`$]/.test(norm)) return 'edit adds code to a source file';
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

// text-gray-700, bg-white, dark:text-slate-200, hover:bg-blue-600, text-[#595959], text-gray-700/90
// Never anything that can make text invisible: no transparent/inherit/current, no opacity utilities,
// no alpha below /50, no 8-digit hex with alpha.
const TAILWIND_COLOR =
  /^((dark|hover|focus|focus-visible|active|disabled|group-hover|md|lg|sm|xl):)*(text|bg|border|placeholder|decoration)-((black|white)|((slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-(50|[1-9]00|950))|(\[#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})\]))(\/([5-9]\d|100))?$/;

const JSX_HEX_STYLE = /^\{\{\s*((color|backgroundColor)\s*:\s*'(#[0-9a-f]{3,8})'\s*,?\s*)+\}\}$/i;

// WordPress: the canonical way to declare the page language is the language_attributes() PHP call.
// Allowed only as `search` with that one call inserted at a single point (plus at most one space),
// inside the opening <html tag and outside any quoted attribute value. Nothing else may change.
// Any other PHP tag is still rejected by the checks below.
const WP_LANG_CALL = /<\?php\s+language_attributes\s*\(\s*\)\s*;?\s*\?>/;

export function sourceEditCheck(search: string, replace: string): string | null {
  if (search.length + replace.length > 4000) return 'edit too large for a source check';
  if (search === replace) return 'edit changes nothing';
  const wp = WP_LANG_CALL.exec(replace);
  if (wp && !WP_LANG_CALL.test(search)) {
    const variants = [wp[0]];
    for (const ws of [' ', '\n', '\t']) variants.push(ws + wp[0], wp[0] + ws, ws + wp[0] + ws);
    for (const ins of variants) {
      for (let p = 0; p <= search.length; p++) {
        if (replace !== search.slice(0, p) + ins + search.slice(p)) continue;
        // the point must sit inside the tag that tagStateAt itself opened as <html, outside
        // quoted values and outside <script>/<style>. PHP/template syntax before the point is
        // refused outright: the HTML scanner is not a PHP lexer, so it cannot prove the point
        // is outside a PHP string, comment or heredoc.
        const st = tagStateAt(search, p);
        if (
          st.inTag &&
          !st.quote &&
          st.start >= 0 &&
          /^<html\b/i.test(search.slice(st.start)) &&
          !/<\?|<%|\{/.test(search.slice(0, p)) &&
          !insideRawTextElement(search, p)
        ) {
          return null;
        }
      }
    }
  }
  for (const h of charHunks(search, replace)) {
    // a JSX style object that only holds hex colours (style={{ color: '#595959' }}) is an allowed attribute edit
    const av0 = attrValueAt(search, h.aPos);
    const bv0 = attrValueAt(replace, h.bPos);
    if (av0 && bv0 && av0.name === 'style' && bv0.name === 'style' && JSX_HEX_STYLE.test(bv0.value)) continue;
    // CSS in a component <style> block (Vue/Svelte SFC): only a hex colour value of color/background-color may change
    if (
      /^[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(h.del) &&
      /^[0-9a-fA-F]{3}([0-9a-fA-F]{3})?$/.test(h.ins) &&
      /(^|[;{\s])(color|background-color)\s*:\s*#$/.test(search.slice(0, h.aPos)) &&
      /^\s*(;|\}|!important)/.test(search.slice(h.aPos + h.del.length)) &&
      !/[<>]/.test(search)
    ) {
      continue;
    }
    if (insideCode(search, h.aPos) || insideCode(replace, h.bPos)) return 'edit changes code inside an expression or template tag';
    // changing the text of an existing quoted attribute value (alt="Old" → alt="New") is a text edit;
    // only wording attributes qualify, never href/src/style/class or bindings
    const av = attrValueAt(search, h.aPos);
    const bv = attrValueAt(replace, h.bPos);
    // Tailwind and similar utility CSS: swapping colour utilities in class/className (text-gray-400 → text-gray-700)
    if (av && bv && av.name === bv.name && /^(class|className)$/.test(av.name)) {
      const before = new Set(av.value.split(/\s+/).filter(Boolean));
      const after = new Set(bv.value.split(/\s+/).filter(Boolean));
      const removed = [...before].filter((c) => !after.has(c));
      const added = [...after].filter((c) => !before.has(c));
      if ((removed.length || added.length) && [...removed, ...added].every((c) => TAILWIND_COLOR.test(c))) continue;
      return 'class changes are limited to colour utilities';
    }
    if (av && bv && av.name === bv.name && EDITABLE_VALUE_ATTR.test(av.name)) {
      const bad = /[<>{}`$()=\\]|<!--|-->|\/\*|\*\/|\/\//;
      const norm = normalizeForCheck(h.del + h.ins);
      if (bad.test(h.del) || bad.test(h.ins) || BAD_VALUE.test(norm) || /javascript:/.test(norm)) {
        return 'edit changes code in an attribute value';
      }
      continue;
    }
    if (h.del) {
      if (COMMENT_MARK.test(h.del) || FORBIDDEN_DELETED.test(h.del)) return 'edit removes or changes code in a source file';
    }
    if (h.ins) {
      const r = insertedCheck(h.ins, insideTag(replace, h.bPos) || (h.aPos > 0 && insideTag(search, h.aPos)), {
        search,
        replace,
        aPos: h.aPos,
        bPos: h.bPos,
      });
      if (r) return r;
    }
  }
  return null;
}
