import type { Page } from 'playwright';

/**
 * Nested axe targets (["#host", "#btn"] pierces an open shadow root, ["#frame", "#btn"] a
 * same-origin iframe) are serialized as "#host >>> #btn". The resolver is installed on the page
 * before scanning; evaluates resolve with a document.querySelector fallback because some flows
 * (apply, replay) touch a page before any scan ran on it.
 */
export const RESOLVE_SRC =
  "window.__ramahResolve = window.__ramahResolve || function (sel) {" +
  "var chain = String(sel).split(' >>> ');" +
  "var scope = document, el = null;" +
  "for (var k = 0; k < chain.length; k++) {" +
  "el = scope.querySelector(chain[k]);" +
  "if (!el) return null;" +
  "if (k < chain.length - 1) {" +
  "scope = el.shadowRoot || el.contentDocument;" +
  "if (!scope) return null;" +
  "}" +
  "}" +
  "return el;" +
  "}";

export async function installResolve(page: Page): Promise<void> {
  await page.evaluate(RESOLVE_SRC).catch(() => {});
}

/** Serialize an axe target array (possibly nested for chained frames) into "a >>> b". */
export function flatTarget(t: unknown[]): string {
  const parts: string[] = [];
  const walk = (x: unknown) => {
    if (Array.isArray(x)) x.forEach(walk);
    else if (x != null) parts.push(String(x));
  };
  walk(t);
  return parts.join(' >>> ');
}

/** A locator that follows a "a >>> b" chain; Playwright CSS pierces open shadow roots,
 *  iframe steps fall back to the caller's catch (text-only) path. */
export function pierceLocator(page: Page, target: string) {
  return target.split(' >>> ').reduce((loc, sel) => loc.locator(sel), page.locator('html')).first();
}

/** Like pierceLocator, but crosses iframe steps with contentFrame() so vision screenshots work
 *  for targets inside a same-origin iframe too. */
export async function chainLocator(page: Page, target: string) {
  const segs = target.split(' >>> ');
  if (segs.length === 1) return page.locator(segs[0]).first();
  // which intermediate segments are iframes? (resolved in the page, same walk as __ramahResolve)
  const kinds: string[] = await page
    .evaluate((t) => {
      const chain = t.split(' >>> ');
      const out: string[] = [];
      let scope: any = document;
      for (let k = 0; k < chain.length - 1; k++) {
        const el = scope.querySelector(chain[k]);
        if (!el) return [];
        if (el.tagName === 'IFRAME' || el.tagName === 'FRAME') {
          out.push('iframe');
          scope = el.contentDocument;
        } else if (el.shadowRoot) {
          out.push('shadow');
          scope = el.shadowRoot;
        } else return [];
        if (!scope) return [];
      }
      return out;
    }, target)
    .catch(() => [] as string[]);
  if (!kinds.includes('iframe')) return pierceLocator(page, target);
  let cur = page.locator(segs[0]);
  for (let s = 0; s < segs.length - 1; s++) {
    cur = kinds[s] === 'iframe' ? cur.contentFrame().locator(segs[s + 1]) : cur.locator(segs[s + 1]);
  }
  return cur.first();
}
