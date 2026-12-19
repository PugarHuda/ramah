// Fixes that need no model: the correct answer follows from the rule itself.

/** meta-viewport: drop user-scalable=no and raise maximum-scale below 5 (WCAG 1.4.4 resize text). */
export function viewportFix(html: string): string | null {
  const m = html.match(/content\s*=\s*("([^"]*)"|'([^']*)')/i);
  if (!m) return null;
  const content = m[2] ?? m[3] ?? '';
  const parts = content
    .split(/[,;]/)
    .map((p) => p.trim())
    .filter(Boolean)
    .filter((p) => {
      const [k, v = ''] = p.split('=').map((x) => x.trim().toLowerCase());
      if (k === 'user-scalable') return !(v === 'no' || v === '0');
      if (k === 'maximum-scale') return Number(v) >= 5;
      return true;
    });
  const next = parts.join(', ');
  if (next === content) return null;
  return html.replace(m[0], `content="${next.replace(/"/g, '&quot;')}"`);
}

/** document-title: first non-empty h1, else the host name. Always marked for review. */
export function titleText(h1: string | null | undefined, url: string): string {
  const t = (h1 ?? '').replace(/\s+/g, ' ').trim().slice(0, 70);
  if (t) return t;
  try {
    return new URL(url).hostname || 'Untitled page';
  } catch {
    return 'Untitled page';
  }
}

export const VISION_RULES = ['image-alt', 'input-image-alt', 'role-img-alt', 'svg-img-alt', 'area-alt'];


function attr(html: string, name: string): string | null {
  const open = html.match(/^<[a-zA-Z0-9-]+((?:[^>"']|"[^"]*"|'[^']*')*)>/)?.[1] ?? '';
  const m = open.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return m ? (m[1] ?? m[2] ?? m[3] ?? '').trim() : null;
}

function addAriaLabel(html: string, label: string): string {
  const esc = label.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  return html.replace(/^<([a-zA-Z0-9-]+)/, `<$1 aria-label="${esc}"`);
}

function humanize(s: string): string {
  const t = s.replace(/[-_]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim();
  return t ? t[0].toUpperCase() + t.slice(1) : '';
}

/**
 * Accessible names that can be read off the element itself: placeholder or name/id for inputs,
 * title or an SVG <title> for buttons and links. Guessed names (from name/id) are marked for review.
 */
export function nameFix(ruleId: string, html: string): { html: string; explanation: string; review?: string } | null {
  if (attr(html, 'aria-label') || attr(html, 'aria-labelledby')) return null;
  if (ruleId === 'label' || ruleId === 'select-name') {
    const ph = attr(html, 'placeholder');
    if (ph) return { html: addAriaLabel(html, ph), explanation: `aria-label from placeholder "${ph}"` };
    const id = attr(html, 'name') || attr(html, 'id');
    const guess = id ? humanize(id) : '';
    if (guess && !/^\d+$/.test(guess)) {
      return { html: addAriaLabel(html, guess), explanation: `aria-label from field name "${id}"`, review: 'label guessed from field name: review' };
    }
    return null;
  }
  if (ruleId === 'button-name' || ruleId === 'link-name') {
    const title = attr(html, 'title') || html.match(/<svg\b[^>]*>\s*<title>([^<]+)<\/title>/i)?.[1]?.trim();
    if (title) return { html: addAriaLabel(html, title), explanation: `aria-label from title "${title}"` };
  }
  return null;
}

/** Styled as disabled (class token "disabled") but not exposed as disabled to assistive tech. */
export function looksDisabled(html: string): boolean {
  const cls = attr(html, 'class') ?? '';
  if (!/(^|\s)(is-)?disabled(\s|$)/i.test(cls)) return false;
  return attr(html, 'aria-disabled') === null && !/^<[a-z0-9-]+[^>]*\sdisabled(\s|=|>|\/)/i.test(html);
}

/** WCAG 1.4.3 exempts inactive controls: expose the disabled state instead of recolouring it. */
export function markDisabled(html: string): string {
  return html.replace(/^<([a-zA-Z0-9-]+)/, '<$1 aria-disabled="true"');
}
