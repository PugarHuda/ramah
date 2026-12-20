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
