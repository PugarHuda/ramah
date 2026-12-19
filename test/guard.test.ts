import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guard, scriptCheck, type Facts } from '../src/guard.ts';

function facts(overrides: Partial<Facts> = {}): Facts {
  return {
    exists: true,
    interactiveCount: 3,
    visibleText: 'Subscribe',
    ariaHiddenContent: 0,
    presentationalContent: 0,
    emptyAltNonDecorative: 0,
    ...overrides,
  };
}

test('guard rejects element removed', () => {
  assert.equal(guard(facts(), facts({ exists: false })), 'element removed');
});

test('guard rejects interactive element removed', () => {
  assert.equal(guard(facts(), facts({ interactiveCount: 2 })), 'interactive element removed');
});

test('guard rejects visible text changed', () => {
  assert.equal(guard(facts(), facts({ visibleText: 'Join our list' })), 'visible text changed');
});

test('guard rejects aria-hidden added to content or focusable element', () => {
  assert.equal(
    guard(facts(), facts({ ariaHiddenContent: 1 })),
    'aria-hidden added to content or focusable element',
  );
});

test('guard rejects presentation role added to content', () => {
  assert.equal(guard(facts(), facts({ presentationalContent: 1 })), 'presentation role added to content');
});

test('guard rejects empty alt on meaningful image', () => {
  assert.equal(guard(facts(), facts({ emptyAltNonDecorative: 1 })), 'empty alt on meaningful image');
});

test('guard accepts added text and attributes', () => {
  assert.equal(
    guard(facts({ visibleText: 'Subscribe' }), facts({ visibleText: 'Subscribe now', interactiveCount: 4 })),
    null,
  );
});

test('scriptCheck rejects <script> and onclick=', () => {
  assert.equal(scriptCheck('<script>alert(1)</script>'), 'script or inline handler not allowed');
  assert.equal(scriptCheck('<button onclick="doThing()">Go</button>'), 'script or inline handler not allowed');
  assert.equal(scriptCheck('<img src="x" onerror = "x()">'), 'script or inline handler not allowed');
  assert.equal(scriptCheck('<p>Hi</p><style>.x{display:none}</style>'), 'script or inline handler not allowed');
  assert.equal(scriptCheck('<link rel="stylesheet" href="x.css">'), 'script or inline handler not allowed');
});

test('scriptCheck accepts aria-label', () => {
  assert.equal(scriptCheck('<button aria-label="Open menu">Menu</button>'), null);
});
