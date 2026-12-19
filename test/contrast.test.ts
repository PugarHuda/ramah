import { test } from 'node:test';
import assert from 'node:assert/strict';
import { contrastRatio, parseRatio, nearestPassingColor } from '../src/contrast.ts';

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const lin = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

test('contrastRatio black on white is 21', () => {
  assert.equal(contrastRatio('#000000', '#ffffff').toFixed(2), '21.00');
});

test('contrastRatio #999999 on white is about 2.85', () => {
  const r = contrastRatio('#999999', '#ffffff');
  assert.ok(r >= 2.84 && r <= 2.86, `got ${r}`);
});

test('parseRatio parses "3:1"', () => {
  assert.equal(parseRatio('3:1'), 3);
  assert.equal(parseRatio('4.5:1'), 4.5);
});

test('nearestPassingColor returns the nearest darker passing color', () => {
  const c = nearestPassingColor('#999999', '#ffffff', 4.5);
  assert.match(c, /^#[0-9a-f]{6}$/);
  assert.ok(contrastRatio(c, '#ffffff') >= 4.5, `ratio ${contrastRatio(c, '#ffffff')}`);
  assert.ok(luminance(c) < luminance('#999999'), `${c} should be darker`);
  assert.ok(contrastRatio(c, '#ffffff') < 4.8, `ratio ${contrastRatio(c, '#ffffff')} should be near 4.5`);
});

test('nearestPassingColor returns a lighter color on a dark background', () => {
  const c = nearestPassingColor('#555555', '#000000', 4.5);
  assert.ok(contrastRatio(c, '#000000') >= 4.5, `ratio ${contrastRatio(c, '#000000')}`);
  assert.ok(luminance(c) > luminance('#555555'), `${c} should be lighter`);
});
