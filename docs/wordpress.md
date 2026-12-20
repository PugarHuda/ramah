# Ramah on a WordPress theme

> Status: **run live** on 20 Dec 2026 against a test theme (`examples/wordpress-theme/`) served by WordPress Playground: `5 → 0`, `5 → 1` and `5 → 0` in three runs (the model is non-deterministic; evidence `runs/framework-wordpress-live*.json`, Indonesian client reports `runs/wordpress-report*.html`). In the third run the model used the WordPress way for the language: `<html>` → `<html <?php language_attributes(); ?>>`, accepted by the allowlist and verified on the rendered page (7 LLM calls by `deepseek-v4p1-flash-1214-ultrafast`, 4 rejected attempts, 0 needs human).

Ramah fixes the **theme source** (PHP templates and the theme's CSS), not the database content. No Docker or PHP install is needed: [WordPress Playground](https://wordpress.github.io/wordpress-playground/) runs WordPress and PHP in Node.

```bash
# serve.cmd (Windows) — or the same line in a shell script
npx -y @wp-playground/cli@latest server --port=9400 --mount-dir "C:\path\to\my-theme" /wordpress/wp-content/themes/my-theme --blueprint="blueprint.json"
```

`blueprint.json` activates the theme: `{ "steps": [ { "step": "activateTheme", "themeFolderName": "my-theme" } ] }`. Then:

```bash
npm start -- --repo ./my-theme --serve "serve.cmd" --url http://127.0.0.1:9400/ --vision --lang id --report laporan.html --pr
```

What the live run did (second run, `5 → 0`):

| violation | file | fix |
|---|---|---|
| `html-has-lang` | `header.php` | `<html>` → `<html lang="en">` |
| `image-alt` (+vision) | `header.php` | `alt` added to the logo `<img>` whose `src` is built in PHP; every `<?php … ?>` block byte-identical |
| `label` | `index.php` | `aria-label` on the newsletter input |
| `color-contrast` (deterministic, 0 LLM) | `style.css` | `#aaaaaa` → `#747474` — the stylesheet URL `/wp-content/themes/<theme>/style.css` is mapped to the theme's `style.css` by path suffix |

Honest notes:

- In the first run the model declined `html-has-lang`: the WordPress convention is `<?php language_attributes(); ?>`, and adding PHP code is exactly what the source validator refuses, so it stayed "needs human". **Since v1.5 that one call is allowlisted**: the source check accepts `<html>` → `<html <?php language_attributes(); ?>>` and nothing else — the edit must be exactly the original text with that call inserted at one point (plus at most one whitespace character), inside the `<html` tag that the quote-aware tag scanner itself opened, outside quoted attribute values and with no `<?`, `<%` or `{` before the point (the HTML scanner is not a PHP lexer, so it refuses rather than guesses). Every other PHP tag is still rejected.
- Elements that come from post content stored in the database are not in the theme; they end as "needs human: could not find the source file".
- The logo `<img>` src is built in PHP; Ramah maps it by the file name (`logo.png`) that survives in the template.

For a hosted WordPress site you cannot run locally, use URL mode: `npm start -- https://example.com --crawl 10 --report laporan.html --lang id` gives the owner a verified list of fixes.
