import { test } from 'node:test';
import assert from 'node:assert/strict';
import { viewportFix, titleText } from '../src/deterministic.ts';

test('viewportFix removes zoom blocking and keeps the rest', () => {
  assert.equal(
    viewportFix('<meta name="viewport" content="width=device-width, initial-scale=1, user-scalable=no">'),
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
  );
  assert.equal(
    viewportFix('<meta name="viewport" content="width=device-width,maximum-scale=1">'),
    '<meta name="viewport" content="width=device-width">',
  );
  assert.equal(viewportFix('<meta name="viewport" content="width=device-width, maximum-scale=5">'), null);
  assert.equal(viewportFix('<meta name="viewport">'), null);
});

test('titleText prefers the h1 and falls back to the host', () => {
  assert.equal(titleText('  Fresh   bread ', 'https://x.test/'), 'Fresh bread');
  assert.equal(titleText('', 'https://shop.example/a'), 'shop.example');
  assert.equal(titleText(null, 'not a url'), 'Untitled page');
});
