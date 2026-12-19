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

test('sourceEditCheck allows attribute/text edits and refuses added code', async () => {
  const { sourceEditCheck } = await import('../src/guard.ts');
  const img = '<img src={photo} className="hero">';
  assert.equal(sourceEditCheck(img, '<img src={photo} className="hero" alt="Harbour at sunrise">'), null);
  assert.equal(sourceEditCheck('<html>', '<html lang="en">'), null);
  assert.equal(sourceEditCheck('<?php echo $t; ?><a href="/">', '<?php echo $t; ?><a href="/" aria-label="Home">'), null);
  assert.match(sourceEditCheck(img, '<img src={photo} className="hero" alt={fetch("/x")}>') ?? '', /expression/);
  assert.match(sourceEditCheck('<a href="/">', '<a href="/"><?php system($_GET["c"]); ?>') ?? '', /server tag/);
  assert.match(sourceEditCheck('<a href="/">', '<a href="/" onClick={() => steal()}>') ?? '', /expression|event handler/);
  assert.match(sourceEditCheck('<p>Hi</p>', '<p>Hi</p><img src=x>') ?? '', /new element/);
  assert.match(sourceEditCheck('<div>', '<div v-html="x">') ?? '', /raw html/);
  assert.match(sourceEditCheck('<p>', "<p>{{ constructor.constructor('x')() }}") ?? '', /template tag|expression/);
  assert.match(sourceEditCheck('<a href="/"><img src="l.png"></a>', '<a href="/" aria-hidden="true"><img src="l.png"></a>') ?? '', /aria-hidden/);
  assert.match(sourceEditCheck('<img src="a.png">', '<img src="a.png" alt="">') ?? '', /empty alt/);
  assert.match(sourceEditCheck('<button class="t">', '<button class="t" hidden>') ?? '', /hiding/);
});
