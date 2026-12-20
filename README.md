> **Built for the Fireworks Ultra-fast Buildathon (Indie track, Nexus Auto: open + closed models), started Dec 18, 2026. AI disclosure: the code was written with Claude Code routed through Fireworks Nexus Auto (`nexus claude --model auto`), and the product's fixes are written by models picked by `accounts/fireworks/routers/auto`.**

# Ramah

[![ci](https://github.com/PugarHuda/ramah/actions/workflows/ci.yml/badge.svg)](https://github.com/PugarHuda/ramah/actions/workflows/ci.yml) · dashboard and client report: **0 axe violations, keyboard-tested in CI** ([test](test/a11y-self.test.ts))

**Ramah** ("friendly" in Indonesian) fixes website accessibility instead of just reporting it. axe-core finds WCAG A/AA violations, agents on Fireworks Nexus write patches in parallel, and **every patch is re-scanned before it counts**. A deterministic guard rejects patches that game the scanner.

![Ramah dashboard replay on the Massively demo site: 31 → 1 violating nodes, 30 fixed (14 to review), 1 needs human with the model's reason and receipt](docs/screenshot.png)

## The problem

- **95.9%** of the top million home pages have detectable WCAG 2 failures, averaging **56.1** errors per page. The most common failures are low contrast (83.9% of pages), missing alt text (53.1%) and empty links (46.3%). Source: [WebAIM Million 2026](https://webaim.org/projects/million/).
- There were **5,114** US digital accessibility lawsuits in 2025 ([UsableNet](https://info.usablenet.com/2025-year-end-report-on-web-accessibility-lawsuits)). The European Accessibility Act has applied since **28 June 2025**, including to non-EU businesses that sell into the EU. Micro-enterprises that provide services are exempt ([CCPC](https://www.ccpc.ie/business/enforcement/accessibility/european-accessibility-act-guidelines-for-microenterprises/)).
- Scanners (axe, Lighthouse, WAVE) produce **reports**. A small-business owner still needs a developer to act on them. Overlay widgets claim to "fix" sites at runtime, and in April 2025 the FTC ordered accessiBe to pay **$1M** over misleading WCAG-compliance claims ([FTC](https://www.ftc.gov/news-events/news/press-releases/2025/04/ftc-approves-final-order-requiring-accessibe-pay-1-million)).

Ramah is built for the freelancers and small agencies who maintain those sites. It changes the **source**, proves each change, and says plainly what still needs a human.

## Judge it in 2 minutes

See [JUDGE.md](JUDGE.md): a replay that needs no API key, an example PR, and the measured results.

- Replay site (static, no API key): https://ramah-replay.vercel.app
- Client report from a real 3-page run (what an agency hands its client): https://ramah-replay.vercel.app/report.html
- Presentation slides (18 slides, one clip per slide, press F for fullscreen): https://ramah-replay.vercel.app/slides/
- Example PR opened by repo mode on the demo site fork: https://github.com/PugarHuda/ramah-demo-site/pull/1

## Quickstart

```bash
git clone https://github.com/PugarHuda/ramah && cd ramah
npm i
npx playwright install chromium
echo "FIREWORKS_API_KEY=fw_..." > .env
npm start -- https://ramah-demo-site.vercel.app/
```

`npm start -- <url>` opens a live dashboard (SSE) and writes `runs/<host>-<time>.json`. Replay any saved run with `npm start -- replay runs/<file>.json`. `--no-open` skips the browser and dashboard and exits after the run.

| flag | what it does |
|---|---|
| `--dry-run` | scan and list the jobs a run would create. No LLM call, **no API key needed**. |
| `--fail-on <impact>` | exit code 3 if violations at or above `minor`/`moderate`/`serious`/`critical` remain (CI gate) |
| `--crawl <n>` | also fix up to n−1 same-origin pages linked from the start page (one `run.json` per page plus a total) |
| `--only <rule,rule>` | fix and count only these axe rules; fixes are still checked against every rule |
| `--vision` | attach a screenshot of the element to alt-text jobs (and links that wrap an image); falls back to text if the routed model refuses images |
| `--cache` | reuse identical LLM answers and verification verdicts from `.ramah/`; receipts say `(cached)` |
| `--mobile` | scan, fix and verify at a phone viewport (390×844, touch) |
| `--both` | desktop run that also verifies every fix at 390 px and 320 px and reports mobile before → after |
| `--incomplete` | also fix contrast axe could not decide (text over images/gradients) with a proven solid background |
| `--history <file>`, `--pdf <file>`, `--badge <file.svg>` | trend table in the report, A4 PDF, status badge |
| `--spa` | with `--crawl`: also click buttons to find client-side routes |
| `--lang <en\|id>` | language of the HTML/PDF report |
| `--pr --auto-merge` | merge only when every fix is `fixed` (none for review) and nothing is left |
| `--report <file.html>` | standalone, accessible HTML report for the site owner |
| `--summary-md <file>` | Markdown summary (the GitHub Action posts it as a PR comment) |
| `--max-jobs <n>`, `--concurrency <n>`, `--model <id>` | job cap (default 60), parallel agents (default 5), model (default `accounts/fireworks/routers/auto`) |

```bash
npx tsx src/cli.ts https://ramah-demo-site.vercel.app/ --dry-run --crawl 4
#   https://ramah-demo-site.vercel.app/: 31 violating nodes → 31 jobs ...
#   total: 92 violating nodes on 3 pages
```

### Use it in CI (GitHub Action)

```yaml
- uses: PugarHuda/ramah@main
  with:
    url: https://your-site.example/
    fail-on: serious          # fail the job if serious/critical violations remain after fixing
    crawl: 5
    args: --vision
    fireworks-api-key: ${{ secrets.FIREWORKS_API_KEY }}
```

Repo mode (`repo: .`) needs the repository setting **Settings → Actions → General → Workflow permissions → "Allow GitHub Actions to create and approve pull requests"** (the PR is opened with the workflow token) and `permissions: contents: write, pull-requests: write` in the workflow, as in [`examples/weekly-ramah.yml`](examples/weekly-ramah.yml). Set `dry-run: 'true'` for a scan-only gate without a key. On pull requests the action posts a summary comment (before → after per page, unnamed tab stops, what needs a human, which model wrote each fix); the `run.json` files and the HTML report are uploaded as the `ramah-runs` artifact. Ramah's own [CI](.github/workflows/ci.yml) runs the tests and gates its replay site with this action.

Repo mode edits the site's files, re-verifies them, commits to `ramah/fixes-<date>` and writes `ramah.patch`. With `--pr`, it also opens a pull request (this needs push rights; Ramah never forks):

```bash
npm start -- --repo PugarHuda/ramah-demo-site --pr
```

### Framework sources (JSX, Vue, Svelte, PHP, templates)

When the HTML is generated, give Ramah the project's own dev server and the page it serves:

```bash
npm start -- --repo ./my-site --serve "npm run dev -- --port 5173" --url http://localhost:5173/ --vision --pr
```

Ramah starts the server, scans the page, and maps each violating element back to the source file that renders it (classes, id, `href`/`src`, field names and visible text, rarer tokens weigh more). The model gets that file plus a syntax hint (`className` for JSX, `<template>` for Vue, keep PHP intact) and returns a search/replace edit. Ramah writes it, waits for the server to reload, re-scans the live page, and **keeps the edit only if the violation is gone and nothing new appeared; otherwise the file is restored**. Because the dev server executes these files, an edit is refused before it is written if it adds anything beyond attributes and text (`{…}` expressions, `<?`/`<%`/`{{` tags, new elements, handlers, `v-html`, imports) or one of the guard's cheats (`aria-hidden`, `hidden`, empty `alt`). Live run on the template fixture (`test/fixtures/framework`, real Nexus Auto): `3 → 0`, the label and alt text landed in `views/home.tpl` and `lang` in `views/layout.tpl`; the alt text came from the model looking at the photo (`+vision`: "Sailboat with a white sail…").

### Human review before the PR

```bash
npm start -- --repo ./my-site            # fixes committed on ramah/fixes-<date>, no PR yet; dashboard opens
#   in the dashboard: open a row → "✓ Correct" / "✗ Wrong" → "Export review" → decisions.json
npm start -- apply runs/my-site-….json decisions.json --pr   # rejected fixes are reverted, pages re-scanned, commit amended, PR opened
npm start -- precision decisions.json more-decisions.json    # share of fixes reviewers accepted, by rule and by model
```

The same `decisions.json` files are the labelled ground truth: `ramah precision` reports how often a human agreed with a fix, overall, per rule and per model. (No human-labelled set is published yet; the tool is there so agencies can build theirs.)

Example real run on the demo site (`npm start -- --repo PugarHuda/ramah-demo-site --pr --no-open`, 3 pages: `index.html`, `generic.html`, `elements.html`):

```
92 → 14 violating nodes · fixed 78 (42 to review) · needs human 14 · rejected attempts 20 · run.json: runs\ramah-demo-site-20261219-1417.json
```

That PR ([#1](https://github.com/PugarHuda/ramah-demo-site/pull/1)) touches 4 files, +47 −47. The evidence run is committed at `runs/ramah-demo-site-20261219-1417.json`.

## How it works

```
ramah <url>  ──►  Playwright + axe-core (WCAG A/AA tags)  ──►  baseline violation nodes
                                                                    │
                                                                    ▼
                                          group into jobs (same rule + identical HTML, max 60)
                                                                    │
                         ┌──────────────────────────────────────────┴───────────────────────────┐
                         ▼                                                              ▼
              color-contrast jobs                                            all other jobs (parallel pool)
              deterministic nearest passing colour                            Fireworks LLM (routers/auto)
              (never sent to an LLM)                                          returns plain JSON proposal
                         │                                                              │
                         │                                            script check (no <script>/on*=)
                         │                                                              │
                         └──────────────────────────────┬───────────────────────────────┘
                                                        ▼
                          per-fix verification in a fresh browser context:
                          apply fix → guard (anti-cheat facts) → axe re-scan
                          accept only if the rule dropped and no rule rose; else feedback + retry (max 2)
                                                        │
                                                        ▼
                          merge accepted fixes (ancestors first) → final axe scan
                          (greedy rebuild if any rule rose) → metrics (per node)
                                                        │
                 ┌──────────────────────────┬───────────┴─────────┬──────────────────────┐
                 ▼                          ▼                     ▼                      ▼
          live dashboard (SSE)         run.json             repo mode: edits +      PR body (--pr)
          + static replay                                    CSS contrast + patch
```

- **Verification.** A fix is accepted only if three things hold: the violation on that node is gone, no new violation appears anywhere on the page, and the guard passes. Rejected attempts go back to the agent with the reason, for up to 2 retries. After that the node is marked "needs human".
- **Anti-cheat guard.** The guard is deterministic. It rejects a patch that removes or hides the target (`display:none`, `hidden`), adds `aria-hidden` to content or focusable elements, sets `alt=""` on meaningful images, adds `role="presentation"` to content, or changes meaningful visible text.
- **Contrast** fixes are computed, not generated. Ramah picks the nearest colour that meets 4.5:1 (or 3:1 for large text). These fixes are always labelled for review, because they change brand colours.
- **Repo mode** sends the source file (or a ±4 KB window for files over 60 KB) to the agent, which returns a search/replace edit that must match exactly once. Verification happens against the edited text without touching disk; accepted edits are written per file and the page is re-scanned. Contrast fixes edit the matched CSS rule via Chrome DevTools Protocol, re-scan every page, and fall back to an inline `style="color:…"` edit through the agent if the CSS edit is not enough.

## How Nexus is used

1. **Building.** All code in this repo was written in Claude Code routed through Nexus Auto (`nexus claude --model auto`). The submitted screenshots (19 Dec 2026, 15:10 UTC) show: Savings, last 7 days, **$1** spend compared to an estimated **$30** on Claude Opus 5.5 (**$29 saved, 96.3%**) with a **94%** cache hit rate; Analytics → Usage, last 14 days, **78.68M tokens**. The same dashboard read on 20 Dec 2026: Usage **103.02M tokens** routed across deepseek-v4p1-flash-1214, deepseek-v4p1-flash-1017, glm-5p3, glm-5p3-flash, kimi-k3p1-pro (open) and claude-opus-5-5 (closed); Savings unchanged ($29 saved, 94%). (An earlier reading on 19 Dec morning was 69.89M tokens / $0.67; the dashboard kept accruing as the build continued.)
2. **In the product.** Every fix request goes to `accounts/fireworks/routers/auto`, and the dashboard shows the model that actually served each fix (a "receipt"). Across the measured runs below, Nexus Auto served 61 accepted fixes with `deepseek-v4p1-flash-1214-ultrafast`, 1 with `deepseek-v4p1-flash-1214` and 3 with `kimi-k3p1-pro-ultrafast`; the 90 contrast fixes were computed deterministically and never sent to a model.

## Measured results

### v1.2 (current)

Measured — not estimated · 20 Dec 2026 · model `accounts/fireworks/routers/auto` · `--vision` · full output in [results-v12.md](results-v12.md), evidence `runs/*-v12.json`

| page | before | after | fixed | to review | needs human | rejected attempts | new | time (s) | LLM calls | tokens in / out |
|---|---|---|---|---|---|---|---|---|---|---|
| massively | 31 | 1 | 30 | 14 | 1 | 3 | 0 | 40.4 | 18 | 11991 / 5606 |
| editorial | 34 | 0 | 34 | 18 | 0 | 0 | 0 | 19.2 | 15 | 9585 / 4105 |
| story | 32 | 1 | 31 | 2 | 1 | 1 | 0 | 64.5 | 27 | 16336 / 7429 |
| resume | 16 | 0 | 16 | 12 | 0 | 0 | 0 | 12.0 | 1 | 1772 / 897 |
| w3c-bad-survey | 44 | 15 | 29 | 11 | 15 | 35 | 0 | 39.5 | 57 | 42328 / 20378 |
| real-site-1 | 333 | 264 | 70 | 66 | 263 | 0 | 1 | 149.8 | 0 | 0 / 0 |
| **Total** | **490** | **281** | **210** | **123** | **280** | **39** | **1** | **325.5** | **118** | **82012 / 38415** |

Compared with v1.1 (490 → 293): **210 fixed instead of 198**, 281 left instead of 293. Editorial and resume are now 0. Story dropped from 8 to 1 because its two disabled-looking buttons are handled (`aria-disabled`, WCAG 1.4.3) and its lazy thumbnails now reach the model as the real image files. Accepted jobs by receipt: 108 deterministic, 39 `+vision` (31 DeepSeek V4.1 Flash, 6 Kimi K3.1 Pro, 2 Claude Opus 5.5), 31 text-only. real-site-1 still shows 1 new violation (reported as-is).

### v1.1, with `--vision`

Measured — not estimated · 2026-12-19 · model `accounts/fireworks/routers/auto` · full output in [results-v11.md](results-v11.md), evidence `runs/*-v11.json`

| page | before | after | fixed | to review | needs human | rejected attempts | new | time (s) | LLM calls | tokens in / out |
|---|---|---|---|---|---|---|---|---|---|---|
| massively | 31 | 1 | 30 | 14 | 1 | 0 | 0 | 36.2 | 16 | 9895 / 6278 |
| editorial | 34 | 3 | 31 | 18 | 3 | 0 | 0 | 14.9 | 15 | 9496 / 5973 |
| story | 32 | 8 | 24 | 0 | 8 | 3 | 0 | 57.0 | 27 | 16241 / 11617 |
| resume | 16 | 0 | 16 | 12 | 0 | 0 | 0 | 10.4 | 1 | 1772 / 1016 |
| w3c-bad-survey | 44 | 17 | 27 | 10 | 17 | 35 | 0 | 32.9 | 57 | 41760 / 21116 |
| real-site-1 | 333 | 264 | 70 | 66 | 263 | 0 | 1 | 100.9 | 0 | 0 / 0 |
| **Total** | **490** | **293** | **198** | **120** | **292** | **38** | **1** | **252.2** | **116** | **79164 / 46000** |

Compared with v1.0 below: **198 fixed instead of 188**, 293 left instead of 302. 106 of the accepted fixes needed no model at all (contrast, viewport, title, names read off the element); 29 were written by a model **looking at a screenshot** of the image (`+vision` receipts: 23 `deepseek-v4p1-flash-1214-ultrafast`, 6 `kimi-k3p1-pro-ultrafast`). The whole 6-page set cost 116 LLM calls and about 125k tokens.

Honest notes: real-site-1 got **1 new violation** after the merge (the only one in either run) and made 0 LLM calls, because contrast jobs are now one per colour pair and its 60-job cap filled with contrast fixes. w3c-bad-survey has more rejected attempts (35): the guard keeps refusing patches that carry its legacy inline handlers.

**Beyond axe: the keyboard walk.** Every run now tabs through the page before and after the fixes and records stops with no accessible name (what a screen reader announces as just "link"). On the 3 demo pages (`--crawl 3 --vision`, evidence `runs/demo-site-v11-*.json`): **unnamed tab stops 44 → 4 of 131**, and all 131 stops are still there after the fixes; axe count **92 → 4**. [Client report for that run](https://ramah-replay.vercel.app/report.html).

### v1.0 (first submission build)

Measured — not estimated · 2026-12-19 · model `accounts/fireworks/routers/auto`

| page | before | after | fixed | to review | needs human | rejected attempts | new | time (s) |
|---|---|---|---|---|---|---|---|---|
| massively | 31 | 1 | 30 | 14 | 1 | 0 | 0 | 36.3 |
| editorial | 34 | 4 | 30 | 18 | 4 | 0 | 0 | 17.1 |
| story | 32 | 10 | 22 | 0 | 10 | 3 | 0 | 53.9 |
| resume | 16 | 0 | 16 | 12 | 0 | 0 | 0 | 11.0 |
| w3c-bad-survey | 44 | 24 | 20 | 9 | 24 | 26 | 0 | 28.1 |
| real-site-1 | 333 | 263 | 70 | 67 | 263 | 1 | 0 | 106.9 |
| **Total** | **490** | **302** | **188** | **120** | **302** | **30** | **0** | **253.3** |

*Measured, not estimated, on 2026-12-19 with `accounts/fireworks/routers/auto`; full output in [results.md](results.md), evidence in `runs/`. "real-site-1" is a real public small-business site, scanned in URL mode only and anonymized. "w3c-bad-survey" is the W3C WAI "Before and After" demo, a public benchmark that is inaccessible by design. "massively" is our copy of the HTML5 UP Massively template on Vercel.*

### Newer features, measured (v1.1, 19 Dec 2026)

Same demo page, `--vision --cache` (evidence `runs/massively-vision.json`, `runs/massively-vision-cached.json`):

- `31 → 1` violating nodes, 0 rejected attempts. 15 fixes need no model (14 contrast + `meta-viewport`, now deterministic). 6 link/alt fixes were written by `deepseek-v4p1-flash-1214-ultrafast` **looking at a screenshot of the image** (receipt `+vision`). The one link left for a human is one where the model said the screenshot showed only a blurred placeholder — it declined to guess.
- Re-run with `--cache`: all 16 model answers came from the cache (`(cached)` receipts), 0 new LLM calls. Verification still runs in full, so the run is not much faster; the saving is tokens.
- **Ramah audits itself.** `test/a11y-self.test.ts` replays a run in the dashboard, opens a row and switches tab using only the keyboard, then runs axe on the dashboard: 0 violations. Rows are `role="button"` with `aria-expanded`, the preview uses the WAI-ARIA tabs pattern (arrow keys), and focus is always visible.

### v1.5 additions (20 Dec 2026)

- **Violations inside iframes and open shadow DOM are scanned and fixed.** axe-core reports them with nested targets (`["#host", "a"]`, `["#frame", "button"]`); Ramah serializes the chain as `#host >>> a` / `#frame >>> button` and resolves it through `shadowRoot` / `contentDocument` in apply, facts, context and vision (`src/pierce.ts`). Same-origin iframes are scanned by injecting axe into the frame from the parent (axe 4.14 returned `inapplicable` for frame content through its own frame messenger here); cross-origin frames and iframes inside a shadow root are skipped. Tested in a real browser (`test/pierce.test.ts`: shadow-DOM link and iframe button found, fixed, and gone on a fresh scan).
- **`--storage-state <file>`**: a Playwright storage state (cookies / localStorage) is loaded for URL-mode runs, dry-run, `--crawl` and framework mode (`--serve`), so pages behind a login can be scanned and fixed (`test/storage.test.ts`; repo mode serves static files and does not take it).
- **`--sarif <file>`**: remaining violations of the final scan as SARIF 2.1.0 (rule metadata, severity `error`/`warning`/`note`, target fingerprint), ready for GitHub code scanning upload (`test/sarif.test.ts`). `run.json` now records `finalNodes`.
- **WordPress `language_attributes()`, live** (`runs/framework-wordpress-live-3.json`): `5 → 0`, 0 needs human — the model proposed the WordPress way, `<html>` → `<html <?php language_attributes(); ?>>`, and the source check accepted it. The allowlist is exactly one insertion at one point (plus at most one whitespace character), inside the `<html` tag that the quote-aware tag scanner opened, outside quoted values, with no `<?`, `<%` or `{` before the point; every other PHP tag is still rejected (`test/guard.test.ts`). It was narrowed twice after security review (whitespace-normalised compare; independent `<html` regex).
- **Action `pull_request` comment path, live**: PR #2 on the test repo (run `50576020198`) ran the action in dry-run and the bot posted the scan table as a PR comment.
- **Live demo slide, recorded end to end** (`runs/live-demo-20261220.json`, `docs/slides/clips/live-demo.mp4`, 94 s, silent): a real run on the Massively demo site with Fireworks Nexus Auto — `31 → 1` in 42 s, 18 LLM calls routed across `deepseek-v4p1-flash`, `glm-5p3` and `kimi-k3p1-pro` — then the replay site (open a row, Diff tab, ✓ Correct, switch page to `generic.html` 24 → 0) and the client report, all with real clicks. It is slide 5 of the deck and the PPTX. Slides 6–9 are recorded the same way, with real clicks: **framework mode live** (`runs/framework-live-demo.json`: 3 → 0 in 15 s, real `git diff` in `views/home.tpl` with the vision alt text and `views/layout.tpl` with `lang`), **PR + GitHub Action** (PR #1 diff, bot dry-run comment on PR #2, auto-merged PR #3), **review → Export → `ramah precision`** (2 accepted / 1 rejected → 66.7%), and a **CLI tour** (dry-run crawl of 92 nodes on 3 pages, `--fail-rules link-name` exit 3, `--sarif` 2.1.0, `--badge`).
- **Large React app, live** (`runs/framework-react-admin-live-2.json`): the react-admin v5 `examples/simple` app (MUI, Vite 8, 480 packages). Stable baseline: 22 violating nodes in 4 jobs — `label`, `aria-prohibited-attr`, `label-content-name-mismatch`, `color-contrast`. 3 jobs are elements rendered inside react-admin/MUI library components: marked "needs human: could not find the source file" instead of guessing a file. The one app-source element (`<h1>{title}</h1>` in `src/customRouteLayout.tsx`) was sent to the model, which declined with an accurate reason (the #2196f3 background comes from react-admin's theme wrapper, not this file). Result: `22 → 22`, 1 LLM call, working tree unchanged — no false edit. The run also found a real timing bug: the first attempt scanned the loading spinner before React mounted (`1 → 22`, 21 phantom new violations); `settle()` now waits for the DOM to stop changing, and the rerun is stable. Honest read: on a large MUI app most violations live in dependencies, not app source, so framework mode correctly reports them to a human rather than fixing them.

### v1.4 additions (20 Dec 2026)

- **CSS modules edited in the module file** (live, `runs/framework-cssmodules-live.json`): `1 → 0` with **0 LLM calls** — Ramah reads the dev server's `<style data-vite-dev-id>` to find the source stylesheet, maps the hashed class `_muted_1odbf_1` back to `.muted`, and sets `#999999 → #757575` in `src/App.module.css`. The same path edits plain dev-server CSS files.
- **`--spa`** (with `--crawl`): clicks buttons, tabs and `[onclick]` controls and records `history.pushState`/`replaceState` targets, so client-side routes that no `<a href>` reaches are crawled too (`test/fixtures/spa.html`: `/menu` and `/contact` found from buttons only).
- **`--lang id`**: the client report and PDF in Bahasa Indonesia (`<html lang="id">`, still 0 axe violations), for Indonesian small businesses and agencies.
- **WordPress, live** ([docs/wordpress.md](docs/wordpress.md), `runs/framework-wordpress-live*.json`): a test theme served by WordPress Playground (WordPress + PHP in Node, no Docker): `5 → 0` and `5 → 1` in two runs. Fixes landed in `header.php` (lang; alt on a logo whose `src` is built in PHP, every `<?php … ?>` byte-identical), `index.php` (label) and `style.css` (contrast, deterministic, via path-suffix mapping of `/wp-content/themes/<theme>/style.css`). In the 5 → 1 run the model declined `html-has-lang` because the WordPress way is `<?php language_attributes(); ?>`, which the validator would refuse as added code.

### v1.3 additions (20 Dec 2026)

- **Vue 3 SFC, live** (`runs/framework-vue-live.json`, Vite + Vue 3.5): `3 → 0` — alt (with vision) and the colour inside `<style scoped>` both in `src/components/HeroCard.vue`, the label in `src/App.vue`. The source validator now allows exactly one CSS edit form: a hex value change of `color`/`background-color` in an existing rule.
- **CSS modules, live** (`runs/framework-cssmodules-live.json`): `1 → 0`, but the model set `style={{ color: '#767676' }}` in the JSX rather than editing `App.module.css` (the hashed class name does not match the module file's tokens). Correct and verified, not the ideal edit.
- **Parallel framework mode**: with `--serve "… --port {port}"` and several paths (`--url /,/about`), each page gets its own **git worktree** and dev server (`--parallel`, default 3). Worker branches are merged into Ramah's branch (identical edits to a shared layout merge cleanly; a conflicting page is reported "needs human"), and every page is re-scanned on the merged sources before anything counts.
- **Action: named status check, rolling issue, permanent history** (live on the test repo): commit status `ramah/a11y` (success/failure, usable as a required check, needs `statuses: write`), one open issue "Ramah accessibility report" kept up to date (`issue: 'true'`, needs `issues: write`), and `history-branch: ramah-history` commits `history.json` to its own branch so the trend survives the 7-day cache.
- **Dashboard**: status filter plus "✓ all shown" / "✗ all shown" bulk review.
- **`--incomplete`** tries the gradient's average colour before white/black; **`--both`** reports the mobile baseline by rule and how many violations exist only on mobile; the verification cache key includes the node's parent markup.

- **Trend in the PR / job summary**: `--history` also adds a one-line trend (last 8 runs, before → after) to `--summary-md`.
- **Live Action demo**: the end-to-end runs live in [`PugarHuda/ramah-action-test`](https://github.com/PugarHuda/ramah-action-test): PR #1 (repo-mode fixes), PR #2 (dry-run PR comment), PR #3 (auto-merged). Its `ramah-pr` and `ramah-auto` workflows show the copy-paste setup.

- **Tailwind, live** (`runs/framework-tailwind-live.json`, Vite + React 19 + Tailwind v4): `1 → 0`; the model swapped `text-gray-400` → `text-gray-700` in `src/App.jsx` and the validator accepted it.
- **Auto-merge, live** (``PugarHuda/ramah-action-test` PR #3): a page with only deterministic fixes (`html-has-lang`, `meta-viewport`) was fixed, the PR opened, and `--auto-merge` merged it (squash); the older Ramah PR #1 was closed as superseded.
- **PR comment, live** (PR #2 on the test repo): the `pull_request` workflow ran the action in dry-run and the bot posted the scan table as a PR comment.
- **Cache, re-measured** after the per-job key change (`runs/cache-v13-{1,2}.json`): cold 269.7 s → warm 131.5 s, 17 LLM answers from cache and 2 fresh calls (the model is non-deterministic, so a rejected attempt can open a new prompt chain). The earlier 58 → 13 s reading was with the whole-page key; the honest current range is 2× faster, not 4.5×.
- **`--fail-rules <rules>`**: rule-scoped CI gate (exit 3 if any of those rules remain), in dry-run and real runs.
- **`--incomplete` keeps the element's own opaque background** when it has one (white, then black, only as fallbacks).
- Report history has a small labelled bar chart; the dashboard receipt shows mobile, axe-undecided contrast, tab-order change and merge status; crawl waits for network idle on each page (SPA links).

- **The GitHub Action in repo mode, end to end** on a real repo ([`PugarHuda/ramah-action-test`](https://github.com/PugarHuda/ramah-action-test/pull/1), run `50520484688`): `13 → 0`, 11 LLM calls by `deepseek-v4p1-flash-1214-ultrafast`, PR opened with the `accessibility` label, diff in `index.html`, `about.html`, `css/style.css`, `ramah-report.html`, `ramah-report.pdf` and `ramah-badge.svg` uploaded, gate passed. A second run restored the cached history, force-pushed the same branch and reused PR #1. (Two bugs the real run found are fixed: repo mode crashed reading an undefined `--url`, and the workflow token reports READ in `gh repo view`, so the action now skips that pre-check.) The `pull_request` comment path is covered by PR #2 above (run `50576020198`).

- **Contrast axe cannot decide** (`--incomplete`): text over images, gradients or overlapping content is returned by axe as "incomplete", not as a violation, so most tools never touch it. Ramah collects those nodes, tries an opaque white then black background with the nearest passing text colour, and accepts only when axe can now decide and passes the node with nothing new failing (`test/fixtures/gradient.html`: axe reports 0 violations; Ramah resolves 1 of 1).
- **Larger React app** (live Nexus Auto run, `runs/framework-react-multi-live.json`): two components render the same `<img className="card-img">`, only one without `alt`. Ramah maps each element by its own tokens and, on a tie, by its parent's text ("Our team" vs "Our menu"): `4 → 0`, the alt and link fixes landed in `src/components/Card.jsx`, the label and contrast in `src/App.jsx`, `Menu.jsx` untouched. The same app runs in CI (`react-e2e` job, real Vite dev server, fake model).
- **Tailwind**: a contrast fix may swap colour utilities in `className` (`text-gray-400` → `text-gray-700`, `text-[#595959]`); the validator allows only colour utilities, never `hidden`, `sr-only` or `opacity-0`.
- **Bot housekeeping** (pattern from Renovate/Dependabot): the PR gets an `accessibility` label, older `ramah/fixes-*` PRs are closed as superseded, and a run on a clean site closes the open Ramah PRs.
- **GitHub Action** keeps run history between scheduled runs (`actions/cache`), and uploads the HTML report, a PDF and a status badge with the `run.json` files.
- **`--badge <file.svg>`**: `a11y | 31 → 1` badge for the site's README (green when nothing is left).
- **Replay**: "Import review" loads a `decisions.json` from another reviewer or a CI artifact.
- **Keyboard walk** also checks the tab order did not change (`keyboard.after.orderChanged`).
- **Crawl** follows `<sitemapindex>` child sitemaps; the verification cache key includes each node's markup.

### Roadmap items, measured (v1.2, 20 Dec 2026)

- **Framework mode on a real React app** (Vite 6 + React 19, live Nexus Auto run, evidence `runs/framework-react-live.json`): `3 → 0` — all three fixes landed in `src/App.jsx`: `alt` written while looking at the photo (`+vision`: "Illustration of a sailboat on blue water with an orange sun in the sky"), `aria-label` on the email input, and `style={{ color: '#595959' }}` for the low-contrast paragraph. The JSX style object is the one expression form the source validator allows, and only with hex colours.
- **Framework mode edits CSS for contrast** (deterministic, no model) and **handles several URLs per run** (`--url a,b`); `cssColorEdit` from repo mode is reused through the dev server.
- **Shared reviews**: verdicts are posted to the dashboard's `/reviews` and saved with `--reviews <file>`, so reviewers share them instead of relying on one browser.
- **Per-job verification cache**: the cache key is the rule counts + the job's node facts + the fix, not the whole page; a page edit elsewhere no longer invalidates every verdict.
- **Narrower phones**: `--both` now also verifies every fix at 320 px.
- **Sitemap**: `--crawl` also reads `/sitemap.xml`.
- **Keyboard walk uses Playwright's accessibility tree** (`ariaSnapshot`) for the accessible name, with the DOM heuristic as fallback.
- **Report history**: `--history <file>` appends each run and the report shows a History table (date, before → after, unnamed tab stops, LLM calls).
- **PDF export**: `--pdf <file>` writes the report as an A4 PDF via Chromium print.
- **Auto-merge (opt-in)**: `--pr --auto-merge` merges only when every accepted fix is status `fixed` (none for review), nothing remains, and no new violation appeared; otherwise it leaves the PR open.

- **Verification cache (superseded number).** An early reading with the old whole-page cache key was 58.4 s → 13.0 s; that key invalidated every verdict when anything on the page changed. The per-job key re-measured it at **269.7 s → 131.5 s** (see "Cache, re-measured" above, `runs/cache-v13-{1,2}.json`), which is the number to quote. The merge and the final scan always run, so a stale verdict cannot slip through.
- **Desktop + mobile in one run** (`--both`): every fix is also applied at 390×844 and rejected if it makes anything worse there. Demo page: desktop 31 → 1, **mobile 27 → 1**.
- **Translucent and "disabled" contrast.** Controls styled as disabled (`class="… disabled"`) get `aria-disabled="true"` (WCAG 1.4.3 exempts inactive controls), marked for review; translucent text gets the computed colour and `opacity: 1`, tried only after the colour alone was rejected (`test/fixtures/contrast.html`).
- **Vision uses the real image file** when the element is or wraps a raster `<img>` (lazy thumbnails screenshot as blank boxes), and falls back per call when the router refuses an image.
- **Multi-page dashboard.** `ramah replay a.json b.json c.json` (and `--crawl` runs) show a page picker; the replay site has three pages.
- **Weekly bot.** [`examples/weekly-ramah.yml`](examples/weekly-ramah.yml): the action in repo mode opens a PR every Monday when something regressed; a clean site passes without a PR.

## Limits

- **axe-core finds only part of accessibility.** Deque reports that automated tests catch about 57% of issues by volume ([Deque](https://www.deque.com/blog/automated-testing-study-identifies-57-percent-of-digital-accessibility-issues/)), and far fewer WCAG criteria can be checked automatically. Ramah is not a compliance certificate.
- Framework mode maps an element to its source file by tokens. Markup assembled from data (a list rendered from JSON, a CMS field) is found only if a token appears in the source; otherwise the job is "needs human: could not find the source file". Jobs run one at a time (the dev server is shared) and it relies on the server reloading changed files. Exercised on a template fixture, a small Vite + React 19 app, and react-admin v5 `examples/simple` (see v1.5 additions: on the large app most violations came from library components and were reported "needs human", 0 fixed).
- Alt text and contrast fixes are suggestions for a human to review.
- Contrast over background images or gradients is handled only with `--incomplete`, and only by adding a solid background behind the text (always marked for review: it changes the design).
- Patches that keep an inline handler or `<script>` (common on legacy pages) are rejected by the script check and marked "needs human".
- Pages behind a login need a Playwright storage state file (`--storage-state state.json`, saved once from a logged-in browser); URL mode, dry-run, crawl and framework mode, not repo mode. Violations inside open shadow roots and same-origin iframes are scanned and fixed (targets are written `#host >>> #btn` and resolved through `shadowRoot` / `contentDocument`; vision screenshots cross iframe steps with `contentFrame()`); iframes inside an open shadow root are scanned too (target `#host >>> iframe >>> #btn`); cross-origin iframes are still skipped (the browser does not let a page read them), and `--incomplete` contrast is scanned in the main document and in same-origin iframes.
- `--crawl` follows same-origin links breadth first; the live dashboard streams the first page, the other pages are in their `run.json` files and the report.
- The keyboard walk approximates the accessible name (aria-labelledby, aria-label, label, text, image alt, title); it is a check of what a user lands on, not a screen-reader test.
- Each run is capped at 60 fix jobs, so very large pages keep a remainder (real-site-1 has 333 baseline nodes, so most stay unfixed by design).

## Roadmap

Every item from the previous roadmap is built (see "Roadmap items, measured" above and "v1.5 additions" below). Next:

1. Component-level mapping via source maps (framework mode still maps by tokens).
2. Publish a human-labelled precision set: open the replay site, mark each fix ✓/✗, "Export review", then `ramah precision decisions.json`. This needs human reviewers; Ramah does not label its own fixes.
3. A hosted, multi-tenant service (accounts, scheduled scans, org dashboards) — a separate product, not a CLI feature.

## Credits

The demo site is [Massively](https://html5up.net/massively) by HTML5 UP (CC BY 3.0). The test set includes HTML5 UP Editorial and Story (CC BY 3.0), Start Bootstrap Resume (MIT), and the W3C WAI BAD demo. Ramah's own code is MIT licensed ([LICENSE](LICENSE)).
