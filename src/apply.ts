import type { Page } from 'playwright';
import type { AppliedFix } from './types.ts';
import type { Facts } from './guard.ts';

export async function applyFix(page: Page, target: string, fix: AppliedFix, fixId: string): Promise<boolean> {
  return page.evaluate(
    ({ target, fix, fixId }) => {
      const rootSel = target === 'html' || target === 'head' || target === 'body' ? target : null;
      const w = window as any;
      const el = rootSel
        ? rootSel === 'html'
          ? document.documentElement
          : rootSel === 'head'
            ? document.head
            : document.body
        : w.__ramahResolve
          ? w.__ramahResolve(target)
          : document.querySelector(target);
      if (!el) return false;

      if (fix.kind === 'title') {
        let t = document.querySelector('head > title');
        if (!t) {
          t = document.createElement('title');
          document.head.appendChild(t);
        }
        t.textContent = fix.text;
        t.setAttribute('data-ramah-fix', fixId);
        return true;
      }

      if (fix.kind === 'style') {
        // important so the preview matches the real fix even when the stylesheet uses !important
        (el as HTMLElement).style.setProperty('color', fix.color, 'important');
        if (fix.background) {
          // text over an image or gradient: an opaque solid background the colour is proven against
          (el as HTMLElement).style.setProperty('background-color', fix.background, 'important');
          (el as HTMLElement).style.setProperty('background-image', 'none', 'important');
        }
        if (fix.opacity) {
          // translucent text: make the element and any translucent ancestor opaque
          for (let n: Element | null = el; n && n !== document.documentElement; n = n.parentElement) {
            if (Number(getComputedStyle(n).opacity) < 1) (n as HTMLElement).style.setProperty('opacity', '1', 'important');
          }
        }
        el.setAttribute('data-ramah-fix', fixId);
        return true;
      }

      if (rootSel) {
        const opening = fix.html.trim().match(/^<[a-zA-Z0-9-]+((?:[^>"']|"[^"]*"|'[^']*')*)>/);
        if (!opening) return false;
        const attrs = opening[1] ?? '';
        const re = /([^\s=\/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;
        let m: RegExpExecArray | null;
        while ((m = re.exec(attrs))) {
          const name = m[1];
          const value = m[2] ?? m[3] ?? m[4] ?? '';
          if (name.toLowerCase().startsWith('on')) continue;
          el.setAttribute(name, value);
        }
        el.setAttribute('data-ramah-fix', fixId);
        return true;
      }

      const tpl = document.createElement('template');
      tpl.innerHTML = fix.html.trim();
      const firstEl = tpl.content.firstElementChild;
      if (!firstEl) return false;
      el.replaceWith(tpl.content);
      firstEl.setAttribute('data-ramah-fix', fixId);
      return true;
    },
    { target, fix, fixId },
  );
}

export async function collectFacts(page: Page, selector: string): Promise<Facts> {
  return page.evaluate((selector) => {
    const INTERACTIVE = 'a[href],button,input,select,textarea,[tabindex]:not([tabindex="-1"])';
    const interactiveCount = document.querySelectorAll(INTERACTIVE).length;
    const w = window as any;
    const root = w.__ramahResolve ? w.__ramahResolve(selector) : document.querySelector(selector);
    if (!root) {
      return {
        exists: false,
        interactiveCount,
        visibleText: '',
        ariaHiddenContent: 0,
        presentationalContent: 0,
        emptyAltNonDecorative: 0,
      };
    }
    // Hiding the target silences axe; treat it as removal so the guard rejects it.
    // Non-rendered head elements (meta, link, title, style, script, base) are display:none by default.
    const cs = getComputedStyle(root);
    const headMeta = root.matches('meta,link,title,style,script,base');
    if (!headMeta && (cs.display === 'none' || cs.visibility === 'hidden' || (root as HTMLElement).hidden)) {
      return {
        exists: false,
        interactiveCount,
        visibleText: '',
        ariaHiddenContent: 0,
        presentationalContent: 0,
        emptyAltNonDecorative: 0,
      };
    }
    // ponytail: no helper functions inside evaluate — tsx's keepNames injects __name, which the browser lacks
    const visibleText = ((root as HTMLElement).innerText ?? root.textContent ?? '')
      .replace(/\s+/g, ' ')
      .trim();
    let ariaHiddenContent = 0;
    for (const el of [root, ...Array.from(root.querySelectorAll('[aria-hidden]'))]) {
      if ((el.getAttribute('aria-hidden') ?? '').toLowerCase() !== 'true') continue;
      const ti = el.getAttribute('tabindex');
      const focusable = el.matches('a[href],button,input,select,textarea')
        ? !(el as HTMLButtonElement).disabled
        : ti !== null && ti !== '-1';
      if (el === root || (el.textContent ?? '').trim().length > 0 || focusable) ariaHiddenContent++;
    }
    let presentationalContent = 0;
    for (const el of [root, ...Array.from(root.querySelectorAll('[role]'))]) {
      const role = (el.getAttribute('role') ?? '').toLowerCase();
      if (role !== 'presentation' && role !== 'none') continue;
      if (el.children.length > 0 || (el.textContent ?? '').trim().length > 0) presentationalContent++;
    }
    let emptyAltNonDecorative = 0;
    const imgs = root.matches('img[alt=""]')
      ? [root, ...Array.from(root.querySelectorAll('img[alt=""]'))]
      : Array.from(root.querySelectorAll('img[alt=""]'));
    for (const img of imgs) {
      if (img.closest('a,button') || !(img.parentElement?.textContent ?? '').trim()) {
        emptyAltNonDecorative++;
      }
    }
    return {
      exists: true,
      interactiveCount,
      visibleText,
      ariaHiddenContent,
      presentationalContent,
      emptyAltNonDecorative,
    };
  }, selector);
}

export async function nodeContext(page: Page, target: string): Promise<string> {
  return page.evaluate((target) => {
    const w = window as any;
    const el = w.__ramahResolve ? w.__ramahResolve(target) : document.querySelector(target);
    if (!el) return '';
    const parent = el.parentElement;
    return (parent ? parent.outerHTML : el.outerHTML).slice(0, 2000);
  }, target);
}

export async function stripMarks(page: Page): Promise<void> {
  await page.evaluate(() => {
    for (const el of Array.from(document.querySelectorAll('[data-ramah-fix]'))) {
      el.removeAttribute('data-ramah-fix');
    }
  });
}
