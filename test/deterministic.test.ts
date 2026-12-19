import { test } from 'node:test';
import assert from 'node:assert/strict';
import { viewportFix, titleText, nameFix } from '../src/deterministic.ts';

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

test('nameFix reads names off the element and marks guesses for review', () => {
  assert.deepEqual(nameFix('label', '<input type="email" placeholder="Your email">'), {
    html: '<input aria-label="Your email" type="email" placeholder="Your email">',
    explanation: 'aria-label from placeholder "Your email"',
  });
  const guessed = nameFix('label', '<input type="text" name="first_name">');
  assert.equal(guessed?.html, '<input aria-label="First name" type="text" name="first_name">');
  assert.ok(guessed?.review);
  assert.equal(nameFix('label', '<input type="text">'), null);
  assert.equal(nameFix('label', '<input aria-label="x">'), null);
  assert.equal(
    nameFix('button-name', '<button class="t"><svg><title>Open menu</title><path d=""/></svg></button>')?.html,
    '<button aria-label="Open menu" class="t"><svg><title>Open menu</title><path d=""/></svg></button>',
  );
  assert.equal(nameFix('link-name', '<a href="/" title="Home &quot;page&quot;">')?.html.startsWith('<a aria-label="Home &amp;quot;page&amp;quot;"'), true);
  assert.equal(nameFix('link-name', '<a href="/"><img src="x.png"></a>'), null);
});
