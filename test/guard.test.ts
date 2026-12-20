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

test('sourceEditCheck allows attribute/text edits and refuses added, swapped or un-commented code', async () => {
  const { sourceEditCheck } = await import('../src/guard.ts');
  const img = '<img src={photo} className="hero">';
  assert.equal(sourceEditCheck(img, '<img src={photo} className="hero" alt="Harbour at sunrise">'), null);
  assert.equal(sourceEditCheck('<html>', '<html lang="en">'), null);
  assert.equal(sourceEditCheck('<?php echo $t; ?><a href="/">', '<?php echo $t; ?><a href="/" aria-label="Home">'), null);
  assert.equal(sourceEditCheck('<p class="muted">Open daily</p>', '<p class="muted" style="color:#767676">Open daily</p>'), null);
  assert.equal(sourceEditCheck('<a href="/x">Menu</a>', '<a href="/x" title="Menu page">Menu</a>'), null);
  assert.equal(sourceEditCheck('<img src="a.png" alt="Old text">', '<img src="a.png" alt="New text">'), null);
  // added code
  assert.ok(sourceEditCheck('<a href="/">', '<a href="/"><?php system($_GET["c"]); ?>'), 'must be rejected');
  assert.ok(sourceEditCheck('<p>Hi</p>', '<p>Hi</p><img src=x>'), 'must be rejected');
  assert.ok(sourceEditCheck('<p>', "<p>{{ constructor.constructor('x')() }}"), 'must be rejected');
  // same-count swaps and un-commenting (the old token-count check missed these)
  assert.ok(sourceEditCheck('<img src={photo}>', '<img src={evil}>'), 'must be rejected');
  assert.ok(sourceEditCheck('<!-- <a href="/">x</a> --><p>y</p>', '<a href="/">x</a><p>y</p>'), 'must be rejected');
  assert.ok(sourceEditCheck('<p>a</p>', '<p>a</p><!-- x -->'), 'must be rejected');
  // framework bindings and event handlers
  assert.ok(sourceEditCheck('<a href="/">', '<a href="/" :href="javascript:alert(1)">'), 'must be rejected');
  assert.ok(sourceEditCheck('<a href="/">', '<a href="/" @click="steal()">'), 'must be rejected');
  assert.ok(sourceEditCheck('<a href="/">', '<a href="/" v-html="x">'), 'must be rejected');
  assert.ok(sourceEditCheck('<a href="/">', '<a href="/" x-on:click="steal()">'), 'must be rejected');
  assert.ok(sourceEditCheck('<a href="/">', '<a href="/" hx-get="/x">'), 'must be rejected');
  assert.ok(sourceEditCheck('<a href="/">', '<a href="/" onClick={() => steal()}>'), 'must be rejected');
  assert.ok(sourceEditCheck('<a href="/">', '<a href="javascript:alert(1)">'), 'must be rejected');
  assert.ok(sourceEditCheck('<img src="a.png">', '<img src="a.png" alt="">'), 'must be rejected');
  assert.ok(sourceEditCheck('<a href="/">', '<a href="/" alt={fetch("/x")}>'), 'must be rejected');
  assert.ok(sourceEditCheck('<img src="a.png">', '<img src="a.png" aria-hidden="true">'), 'must be rejected');
  assert.ok(sourceEditCheck('<div>x</div>', '<div role="presentation">x</div>'), 'must be rejected');
  assert.ok(sourceEditCheck('<button class="t">', '<button class="t" hidden>'), 'must be rejected');
  assert.ok(sourceEditCheck('<a href="/">', '<a href="/" aria-label="x" onclick="y">'), 'must be rejected');

  // text insertions outside markup or inside script/style are refused
  assert.ok(sourceEditCheck('<script>var a = 1;</script>', '<script>var a = 1; steal();</script>'), 'script text');
  assert.ok(sourceEditCheck('<style>.a{color:red}</style>', '<style>.a{color:red;background:url(x)}</style>'), 'style text');
  assert.ok(sourceEditCheck('const a = "x"', 'const a = "x"; steal()'), 'non-markup text');
  assert.ok(sourceEditCheck('<p>Open daily</p>', '<p>Open daily; steal()</p>'), 'code punctuation in text');
  // entity-encoded and whitespace-split javascript: in attribute values
  assert.ok(sourceEditCheck('<img src="a.png" alt="Old">', '<img src="a.png" alt="java&#115;cript:alert(1)">'), 'encoded js');
  assert.ok(sourceEditCheck('<a href="/">', '<a href="/" title="java\tscript:alert(1)">'), 'split js');
  assert.ok(sourceEditCheck('<a href="/">', '<a href="/" aria-label="x" style="background:url(javascript:alert(1))">'), 'url js');
  // resource-swapping attributes are not in the allowlist and cannot be re-valued
  assert.ok(sourceEditCheck('<a href="/">', '<a href="/" src="https://evil.test/x.js">'), 'src');
  assert.ok(sourceEditCheck('<button type="button">x</button>', '<button type="submit">x</button>'), 'type swap');
  assert.ok(sourceEditCheck('<a href="/a">x</a>', '<a href="/b">x</a>'), 'href swap');
  assert.equal(sourceEditCheck('<p>Open daily</p>', '<p>Open daily 7am</p>'), null, 'plain text is allowed');
  assert.equal(sourceEditCheck('<img src="a.png" alt="Old">', '<img src="a.png" alt="Bakery at sunrise">'), null, 'alt reword is allowed');

  // '>' inside a quoted attribute value does not end the tag (quote-aware scan)
  assert.ok(sourceEditCheck('<img alt="a > b">', '<img alt="a > b" onclick="steal()">'), 'attr after quoted >');
  assert.ok(sourceEditCheck('<img alt="a > b">', '<img alt="a > b"> <script>x</script>'), 'tag after quoted >');
  assert.ok(sourceEditCheck('<a title="x>y" href="/">Go</a>', '<a title="x>y" href="/" onmouseover="steal()">Go</a>'), 'handler after quoted >');
  assert.equal(sourceEditCheck('<img alt="a > b">', '<img alt="a > b" aria-label="Sunset over the bay">'), null);
  // style may only set a hex colour: no CSS escapes, functions or URLs
  assert.ok(sourceEditCheck('<p>Hi</p>', '<p style="color:\\72 ed">Hi</p>'), 'css escape');
  assert.ok(sourceEditCheck('<p>Hi</p>', '<p style="background:url(//evil.test/x.png)">Hi</p>'), 'style url');
  assert.ok(sourceEditCheck('<p>Hi</p>', '<p style="width:expression(alert(1))">Hi</p>'), 'style expression');
  assert.equal(sourceEditCheck('<p>Hi</p>', '<p style="color:#767676">Hi</p>'), null);
  // entities and escapes are refused in plain text insertions
  assert.ok(sourceEditCheck('<p>Open daily</p>', '<p>Open daily &lt;script&gt;</p>'), 'entity in text');
  assert.ok(sourceEditCheck('<p>Open daily</p>', '<p>Open daily \\u003cscript\\u003e</p>'), 'escape in text');
});

test('sourceEditCheck allows JSX hex-only style objects and rejects other JSX styles', async () => {
  const { sourceEditCheck } = await import('../src/guard.ts');
  const p = '<p className="muted">Open daily</p>';
  assert.equal(sourceEditCheck(p, '<p className="muted" style={{ color: \'#595959\' }}>Open daily</p>'), null);
  assert.equal(sourceEditCheck(p, '<p className="muted" style={{ color: \'#767676\', backgroundColor: \'#ffffff\' }}>Open daily</p>'), null);
  assert.ok(sourceEditCheck(p, '<p className="muted" style={{ color: evil() }}>Open daily</p>'));
  assert.ok(sourceEditCheck(p, '<p className="muted" style={{ backgroundImage: \'url(x)\' }}>Open daily</p>'));
  assert.ok(sourceEditCheck(p, '<p className="muted" style={{ color: \'red\' }}>Open daily</p>'));
});

test('sourceEditCheck allows Tailwind colour-utility swaps in className and nothing else', async () => {
  const { sourceEditCheck } = await import('../src/guard.ts');
  const p = '<p className="mt-2 text-sm text-gray-400">Open daily</p>';
  assert.equal(sourceEditCheck(p, '<p className="mt-2 text-sm text-gray-700">Open daily</p>'), null);
  assert.equal(sourceEditCheck(p, '<p className="mt-2 text-sm text-[#595959]">Open daily</p>'), null);
  assert.equal(sourceEditCheck('<a class="bg-blue-300 text-white">Go</a>', '<a class="bg-blue-700 text-white">Go</a>'), null);
  assert.ok(sourceEditCheck(p, '<p className="mt-2 text-sm text-gray-400 hidden">Open daily</p>'), 'hidden is not a colour');
  assert.ok(sourceEditCheck(p, '<p className="mt-2 text-sm sr-only">Open daily</p>'), 'sr-only would hide it');
  assert.ok(sourceEditCheck(p, '<p className="mt-2 text-sm text-gray-400 opacity-0">Open daily</p>'), 'opacity-0 hides');
  assert.ok(sourceEditCheck(p, '<p className={cls}>Open daily</p>'), 'expression');
  assert.ok(sourceEditCheck(p, '<p className="mt-2 text-sm text-transparent">Open daily</p>'), 'transparent');
  assert.ok(sourceEditCheck(p, '<p className="mt-2 text-sm text-gray-700/0">Open daily</p>'), 'alpha 0');
  assert.ok(sourceEditCheck(p, '<p className="mt-2 text-sm text-gray-700/10">Open daily</p>'), 'alpha 10');
  assert.ok(sourceEditCheck(p, '<p className="mt-2 text-sm text-opacity-0 text-gray-400">Open daily</p>'), 'opacity utility');
  assert.ok(sourceEditCheck(p, '<p className="mt-2 text-sm text-[#59595900]">Open daily</p>'), 'hex with alpha');
  assert.ok(sourceEditCheck(p, '<p className="mt-2 text-sm text-current">Open daily</p>'), 'current');
  assert.equal(sourceEditCheck(p, '<p className="mt-2 text-sm text-gray-700/90">Open daily</p>'), null, 'high alpha ok');
});

test('sourceEditCheck allows a hex colour change in a component CSS rule and nothing else there', async () => {
  const { sourceEditCheck } = await import('../src/guard.ts');
  assert.equal(sourceEditCheck('.hours { color: #999999; }', '.hours { color: #595959; }'), null);
  assert.equal(sourceEditCheck('.btn { background-color: #ccc; }', '.btn { background-color: #333; }'), null);
  assert.ok(sourceEditCheck('.hours { color: #999999; }', '.hours { color: #595959; display: none; }'), 'extra declaration');
  assert.ok(sourceEditCheck('.hours { color: #999999; }', '.hours { color: transparent; }'), 'not hex');
  assert.ok(sourceEditCheck('.hours { color: #999999; }', '.hours { color: #59595900; }'), 'alpha hex');
  assert.ok(sourceEditCheck('.hours { width: #999999; }', '.hours { width: #595959; }'), 'not a colour property');
  assert.ok(sourceEditCheck('.hours { color: #999999; }', '.hours { color: #595959; } .x { background: url(//e) }'), 'new rule');
});

test('sourceEditCheck allows exactly the WordPress language_attributes() insertion after <html', async () => {
  const { sourceEditCheck } = await import('../src/guard.ts');
  const p = '<!doctype html>\n<html>\n<head>';
  assert.equal(
    sourceEditCheck(p, '<!doctype html>\n<html <?php language_attributes(); ?>>\n<head>'),
    null,
    'the canonical WordPress fix',
  );
  assert.ok(sourceEditCheck('<body class="x">', '<body class="x" <?php language_attributes(); ?>>'), 'only after <html');
  assert.ok(
    sourceEditCheck(p, '<!doctype html>\n<html <?php language_attributes(); echo system($_GET[\'x\']); ?>>\n<head>'),
    'extra PHP',
  );
  assert.ok(sourceEditCheck(p, '<!doctype html>\n<html <?php system($_GET[\'x\']); ?>>\n<head>'), 'other PHP call');
  assert.ok(
    sourceEditCheck(p, '<!doctype html>\n<html <?php `rm -rf /`; ?>>\n<head>'),
    'backticks are not the allowlisted call',
  );
});

test('the WordPress allowlist is exactly one insertion at one point, not a whitespace-normalised match', async () => {
  const { sourceEditCheck } = await import('../src/guard.ts');
  // canonical, with a space, on a line of its own, and after existing attributes
  assert.equal(sourceEditCheck('<html>', '<html <?php language_attributes(); ?>>'), null);
  assert.equal(sourceEditCheck('<html>', "<html\n<?php language_attributes(); ?>\n>"), null, 'newlines around the call');
  assert.equal(sourceEditCheck('<html lang="en">', '<html lang="en" <?php language_attributes(); ?>>'), null);
  // nothing else may change, not even whitespace elsewhere
  assert.ok(
    sourceEditCheck('<html lang="en"><body><p>coffee shop</p></body></html>', '<html <?php language_attributes(); ?>><body><p>coffeeshop</p></body></html>'),
    'text elsewhere changed',
  );
  assert.ok(
    sourceEditCheck('<html  >', '<html <?php language_attributes(); ?>>'),
    'whitespace removed elsewhere',
  );
  // not inside a quoted attribute value
  assert.ok(sourceEditCheck('<html class="x">', '<html class="<?php language_attributes(); ?>">'), 'inside an attribute value');
  // only inside the html tag
  assert.ok(sourceEditCheck('<body class="x">', '<body class="x" <?php language_attributes(); ?>>'), 'wrong tag');
});

test('the WordPress insertion point must be the real <html tag, outside code spans and raw text', async () => {
  const { sourceEditCheck } = await import('../src/guard.ts');
  // a <?php ... ?> span opened before the point: a differential between scanners is possible, refuse
  assert.ok(
    sourceEditCheck('<html <?php if (true) { ?> lang="en">', '<html <?php if (true) { ?> lang="en" <?php language_attributes(); ?>>'),
    'inside an unclosed code span',
  );
  // <html appearing inside a quoted value of an earlier tag must not count as the real tag
  assert.ok(
    sourceEditCheck('<div title="<html>"><p>x</p></div>', '<div title="<html><?php language_attributes(); ?>>"><p>x</p></div>'),
    'fake <html inside an attribute value',
  );
  // PHP or template syntax before the point is refused outright: the HTML scanner is not a PHP
  // lexer (strings, comments and heredocs could desync it), so even a closed span is not trusted
  assert.ok(
    sourceEditCheck('<?php get_header(); ?>\n<html>', '<?php get_header(); ?>\n<html <?php language_attributes(); ?>>'),
    'php before the insertion point',
  );
  assert.ok(
    sourceEditCheck('<html class="{{ cls }}">', '<html class="{{ cls }}" <?php language_attributes(); ?>>'),
    'template syntax before the insertion point',
  );
});
