import type { Page } from 'playwright';

export interface KeyboardAudit {
  stops: number; // distinct elements reached with Tab
  unnamed: number; // of those, how many have no accessible name (a screen reader says only "link"/"button")
  unnamedExamples: string[];
  order?: string[]; // focus order (element paths), to detect fixes that reorder the tab sequence
}

/**
 * Walk the page with the Tab key, as a keyboard or screen-reader user would, and record which stops
 * have no accessible name. axe checks markup; this checks what a user actually lands on.
 */
export async function keyboardAudit(page: Page, maxStops = 150): Promise<KeyboardAudit> {
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    window.scrollTo(0, 0);
  });
  const seen = new Set<string>();
  let unnamed = 0;
  const unnamedExamples: string[] = [];
  for (let i = 0; i < maxStops; i++) {
    await page.keyboard.press('Tab');
    // ponytail: approximate accessible name (aria-labelledby, aria-label, text, img alt, title, value);
    // no helper functions inside evaluate — tsx's keepNames injects __name, which the browser lacks
    const stop = await page.evaluate(() => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      let path = '';
      for (let n: Element | null = el; n && n !== document.documentElement; n = n.parentElement) {
        path = `${n.tagName}${n.parentElement ? Array.prototype.indexOf.call(n.parentElement.children, n) : ''}>` + path;
      }
      const ids = (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).filter(Boolean);
      const byIds = ids.map((id) => document.getElementById(id)?.textContent ?? '').join(' ');
      const alts = Array.from(el.querySelectorAll('img[alt], [aria-label]'))
        .map((c) => c.getAttribute('alt') ?? c.getAttribute('aria-label') ?? '')
        .join(' ');
      const value = el instanceof HTMLInputElement && ['submit', 'button', 'reset'].includes(el.type) ? el.value : '';
      const labels = (el as HTMLInputElement).labels ? Array.from((el as HTMLInputElement).labels ?? []).map((l) => l.textContent ?? '').join(' ') : '';
      const name = [byIds, el.getAttribute('aria-label') ?? '', labels, el.innerText ?? '', alts, value, el.getAttribute('title') ?? '']
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      return { path, named: name.length > 0, html: el.outerHTML.slice(0, 120) };
    });
    if (!stop) break; // nothing focusable (the focus fell back to <body>)
    if (seen.has(stop.path)) break; // wrapped around
    seen.add(stop.path);
    // Playwright's accessibility tree gives the real accessible name; fall back to the DOM heuristic.
    const aria = await page
      .locator(':focus')
      .ariaSnapshot({ timeout: 400 })
      .catch(() => '');
    const ariaNamed = /"[^"]+"/.test(aria);
    if (!ariaNamed && !stop.named) {
      unnamed++;
      if (unnamedExamples.length < 5) unnamedExamples.push(stop.html);
    }
  }
  return { stops: seen.size, unnamed, unnamedExamples, order: [...seen] };
}
