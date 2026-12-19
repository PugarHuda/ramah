# Ramah — build status (Tasks 1–6, 2026-12-19)

## Tasks completed

- [x] Task 1 — repo skeleton, shared types, axe scan (`0491cb8`)
- [x] Task 2 — job grouping and deterministic contrast fix (`37fd530`)
- [x] Task 3 — Fireworks LLM client, prompts, JSON parsing (`fad51d7`)
- [x] Task 4 — in-page fix application and anti-cheat guard (`93e047a`, amended with review fixes)
- [x] Task 5 — URL-mode orchestrator with verified parallel fixes (`d1476e6`, amended with review fixes)
- [x] Task 6 — CLI with run.json output (`f7ca4d5`)
- [x] Follow-up — real-page stabilization from demo-site smoke run (`92e75f6`)

Local commits only. Nothing pushed, no GitHub repo created, no PR, no deploy, no publish.

## Test results

- `npm test`: **52 tests, 52 pass, 0 fail** (includes the live `fireworksLlm smoke` test, which ran because `FIREWORKS_API_KEY` is set in `ramah/.env`).
- `npm run typecheck`: **clean** (`tsc --noEmit`, no errors).
- `ramah/.env` was created from `.claude/settings.local.json` by a node script; the key was never printed, echoed, or committed (`.env` is in `.gitignore`).

## Reviewer findings and fixes

### Task 4 reviewer (fresh subagent on `git diff HEAD~1..HEAD` vs spec §5.2, §5.4)

1. **Critical** — `emptyAltNonDecorative` ignored the root element, so `<img alt="">` as the target itself was never counted. Fixed: root is included when it matches `img[alt=""]`; regression test `empty alt on an image inside a link is rejected`.
2. **Critical** — no visibility check: `display:none` / `hidden` / `visibility:hidden` on the target silenced axe while passing the guard; and `aria-hidden` on a non-focusable root (e.g. an `<img>`) was not counted. Fixed: hidden target reports `exists: false` (rejected as `element removed`); root with `aria-hidden="true"` always counts. Regression tests `display:none cheat on .nav-toggle is rejected as element removed` and `aria-hidden on an image target is rejected`.
3. **Important** — `applyFix` returned `true` for root replacements with no opening tag (silent no-op) and its root attribute regex truncated quoted `>`. Fixed: return `false` when no element/opening tag is found; quote-aware opening-tag regex. Regression tests `applyFix returns false when the replacement has no element`, `root sync skips on* attributes`.
4. **Minor** — case-sensitive ARIA selectors (`aria-hidden="TRUE"`, `role="PRESENTATION"`) and over-broad `javascript:` match. Fixed: case-insensitive ARIA matching; `javascript:` only matched in URL attributes. Regression test `applyFix style overrides !important stylesheet colors` added alongside; ARIA case handling covered by the rewritten selectors.

### Task 5 reviewer (fresh subagent on `git diff HEAD~1..HEAD` vs spec §5.2, §5.4, §5.6 metrics)

1. **Minor (fixed)** — emitted `done` events aliased the live `JobResult`, so post-emit downgrade/greedy mutations made live SSE diverge from replayed `run.json`. Fixed: `emit` deep-clones the event; regression assertion in `runUrl fixes the fixture end to end` checks every `done` event deep-equals the final job.
2. **Minor (fixed)** — a navigation/Playwright error inside `verify` rejected the whole `pool` and lost the run. Fixed: `tryVerify` converts verify errors into a rejected attempt (`verify error: …`), so the job retries per the retry model.
3. **Minor (fixed)** — merge `applyAll` ignored `applyFix`'s `false`, so a fix whose target vanished after an ancestor replacement could still be reported fixed. Fixed: marks the job `needs_human` with `target not found during merge`.
4. **Minor (deferred)** — `color-contrast` uses `job.nodes[0].data` for a grouped job; identical-HTML nodes with different computed backgrounds would share one color. This matches the plan's grouping rule and single `AppliedFix` per attempt; left as a known limitation for Task 9.

### Automated security hook findings (acknowledged, not changed)

- `scriptCheck` is a regex denylist, as the plan explicitly specifies (`/<script\b|\son[a-z]+\s*=/i`). It was widened to cover `<svg/onload=>`, `javascript:` URLs in URL attributes, and `iframe`/`object`/`embed`. A parser-based sanitizer (DOMPurify/parse5) would add a dependency that the Global Constraints forbid. Fixes are applied only inside ephemeral Playwright verification pages and never injected at runtime into a user's site; repo mode (Task 8) will write source text only.
- `template.innerHTML` in `apply.ts` inserts LLM replacement HTML; it is inert template content (scripts inserted this way do not execute) and only runs in the verification/preview browser after `scriptCheck` in `run.ts`.

## Real run against the demo URL

Command: `npm start -- https://ramah-demo-site.vercel.app --no-open --out runs/demo.json`

Final printed line (exact):

```
31 → 0 violating nodes · fixed 31 (14 to review) · needs human 0 · rejected attempts 0 · run.json: runs/demo.json
```

- Baseline 31 matches the known figure (link-name 15, color-contrast 14, html-has-lang 1, meta-viewport 1).
- Jobs: link-name 15 fixed, color-contrast 14 review (`brand color changed: review`, model `deterministic`), html-has-lang 1 fixed, meta-viewport 1 fixed. Models used: `deepseek-v4p1-flash-1214-ultrafast`, `glm-5p3`, `deterministic`. `newViolations: 0`, `before === fixed + remaining` (31 = 31 + 0), ~40 s.
- Evidence committed at `runs/demo.json`.

Earlier runs in the same session (kept for honesty; fixed before final run):
1. First run: `31 → 11 violating nodes · fixed 20 (6 to review) · needs human 11 · rejected attempts 21`. Root causes: `meta[name=viewport]` was treated as removed by the new hidden-element check; color-contrast style fix lost to stylesheet `!important`; entrance CSS transitions made axe measure mid-animation colors, causing flaky `introduced new violations: color-contrast`.
2. Second run after the first two fixes: `31 → 6 violating nodes · fixed 25 (10 to review) · needs human 6 · rejected attempts 4` — remaining failures were color transitions still in progress at scan time.
3. Added `settle()` (wait for `is-preload` removal and running animations/transitions) after load, after applying fixes in verify, and in merge; final run is the 31 → 0 above.

Fixture smoke run (`test/fixtures/broken.html`, real API) is kept at `test/fixtures/run.sample.json`: `7 → 2 violating nodes · fixed 5 (2 to review) · needs human 2 · rejected attempts 0` (the model asked for human confirmation of the logo's brand name for both logo-related jobs; the other 5 were fixed/review).

## Decisions made (rulings)

- **Before-facts collected per node, not only per job's first node** — the plan says "each job's first node", but `guard` runs on every node of a grouped job, so each node needs its own baseline facts. Cost if wrong: slightly more baseline page evaluations.
- **Contrast jobs make a single deterministic attempt** (no pointless retries of the identical color) — matches the plan's "never call the LLM"; a failed verify ends `needs_human / all attempts rejected`. Cost if wrong: a transient verify error is not retried for contrast jobs.
- **LLM transport/network errors count as a rejected attempt** (`invalid response: <error>`) so the retry loop and run survive them. Cost if wrong: a persistent outage burns 3 attempts per job before `needs_human`.
- **`scriptCheck` widened** beyond the plan's exact regex (see above) while keeping the plan's reason string. Cost if wrong: a legitimate fix mentioning `<iframe` in text is rejected.
- **`settle()` after load and after applying fixes** — not in the plan's algorithm, but required to measure real animated templates (Massively) reliably. Cost if wrong: up to ~2 s per page context when a page has a long/infinite animation.
- **Style fixes set `color` with `!important`** so preview matches the fix when stylesheets use `!important`. Cost if wrong: inline preview color can override a page's hover/transition color until merged into source (repo mode).
- **Task 6 CLI leaves `replay` and `--repo` as exit-1 placeholders** (`replay not implemented yet`, `repo mode not implemented`) and does not open a browser (no dashboard server exists until Task 7). `openBrowser()` helper is in place for Task 7 to call.
- **`allowImportingTsExtensions` added to tsconfig** (needed for `.ts` imports under TS 7 with `noEmit`).
- **Old fixture run file `runs/broken-20261219-1023.json` remains tracked** — `git rm` needed interactive approval; harmless evidence from the first smoke run.

## Left open

- Tasks 7–11 (dashboard/SSE/replay, repo mode + PR, test set/measure, docs/replay site, submission drafts) are not started — out of scope for this run.
- Grouped `color-contrast` jobs use the first node's colors (see Task 5 minor #4).
- A job can be `needs_human` (agent asked for human confirmation) while its node ends up fixed incidentally by another accepted fix (e.g. link-name fix adding alt also clears the logo's image-alt); metrics count nodes, so `needs human` in the summary is 0 while the job row still shows the needs-human reason. This follows the spec's node-based metric definitions.
- `meta-viewport` fix is verified by the hidden-head-element exception in `collectFacts`; worth revisiting if repo mode (Task 8) handles `<meta>` edits differently.
