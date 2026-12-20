import type { Page } from 'playwright';
import { chainLocator } from './pierce.ts';

const MAX_BYTES = 1_500_000;

/**
 * The picture a model should look at for an alt-text job: the image file itself when the element
 * is or wraps an <img> with a raster source (lazy thumbnails often screenshot as blank boxes),
 * otherwise a screenshot of the element after it has scrolled into view and decoded.
 */
export async function elementImage(page: Page, target: string): Promise<string | undefined> {
  const loc = await chainLocator(page, target);
  const src: string | null = await loc
    .evaluate((el) => {
      const img = (el.matches('img') ? el : el.querySelector('img')) as HTMLImageElement | null;
      return img ? img.currentSrc || img.src || null : null;
    })
    .catch(() => null);
  if (src && /^https?:/i.test(src)) {
    const res = await page.request.get(src, { timeout: 5000 }).catch(() => null);
    const type = res?.headers()['content-type'] ?? '';
    if (res?.ok() && /^image\/(png|jpe?g|webp|gif)/i.test(type)) {
      const body = await res.body();
      // ponytail: tiny files (tracking pixels, 1×1 placeholders) are refused by models; screenshot instead
      if (body.length >= 1000 && body.length < MAX_BYTES) return `data:${type.split(';')[0]};base64,${body.toString('base64')}`;
    }
  }
  await loc.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
  await loc
    .evaluate((el) => {
      const imgs = Array.from((el.matches('img') ? [el] : el.querySelectorAll('img')) as HTMLImageElement[]);
      return Promise.race([Promise.all(imgs.map((i) => i.decode().catch(() => {}))), new Promise((r) => setTimeout(r, 1500))]);
    })
    .catch(() => {});
  const png = await loc.screenshot({ timeout: 3000 }).catch(() => null);
  if (png && png.length < MAX_BYTES) return `data:image/png;base64,${png.toString('base64')}`;
  return undefined;
}
