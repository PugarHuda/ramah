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
