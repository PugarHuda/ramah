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

