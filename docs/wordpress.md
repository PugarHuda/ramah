# Ramah on a WordPress theme

> Status: **guide, not yet exercised end to end.** Framework mode has been run live on template, React (incl. Tailwind and CSS modules) and Vue apps; WordPress uses the same path (PHP templates served by a local server), but no WordPress run has been recorded yet.

Ramah fixes the **theme source** (PHP templates and the theme's CSS), not the database content.

```bash
# 1. a local WordPress with your theme mounted (needs Docker)
npx @wordpress/env start            # serves http://localhost:8888

# 2. point Ramah at the theme folder (a git repo) and at the running site
npm start -- --repo ./wp-content/themes/my-theme \
  --serve "npx @wordpress/env start" \
  --url http://localhost:8888/,http://localhost:8888/sample-page/ \
  --vision --pr --lang id --report reports/laporan.html
```

What happens:

- Each violating element is mapped to the theme file that renders it (`header.php`, `template-parts/*.php`, `style.css`) by its classes, ids and text.
- PHP code is never touched: the source validator only allows added accessibility attributes, text, or a hex colour change in an existing CSS rule. `<?php … ?>` blocks must stay byte-identical.
- Content stored in the database (post bodies, block attributes) is not in the theme, so those elements end as "needs human: could not find the source file".

For a hosted WordPress site you cannot run locally, use URL mode instead: `npm start -- https://example.com --crawl 10 --report laporan.html --lang id` gives the owner a verified list of fixes to apply.
