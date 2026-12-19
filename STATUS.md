# Ramah — build status (Tasks 1–11, 2026-12-19)

All 11 tasks are done. The operator has since pushed the repo, opened the example PR and deployed the replay site (URLs below). `ramah/.env` is untracked and its key was never printed, logged or committed.

## Tasks completed

| Task | Commit | What |
|---|---|---|
| 1 | `0491cb8` | repo skeleton, shared types, axe scan |
| 2 | `37fd530` | job grouping and deterministic contrast fix |
| 3 | `fad51d7` | Fireworks LLM client, prompts, JSON parsing |
| 4 | `93e047a` | in-page fix application and anti-cheat guard (amended with review fixes) |
| 5 | `d1476e6` | URL-mode orchestrator with verified parallel fixes (amended with review fixes) |
| 6 | `f7ca4d5` | CLI with run.json output |
| follow-up | `92e75f6` | real-page stabilization from demo-site smoke run |
| — | `11e0be0` | build status for Tasks 1–6 |
| 7 | `fb5306c` | live SSE + replay dashboard (`src/server.ts`, `web/index.html`, CLI wiring) |
| 8 | `2778f33` | repo mode: prepare/serve, search-replace edits, CDP CSS contrast + inline fallback, patch, `--pr` |
| 9 | `dd5b370` | test set (`testset.json`), `scripts/measure.ts`, `results.md`, `runs/*.json` evidence |
| 10 | `543b8b4` | `README.md`, `JUDGE.md`, `LICENSE`, `scripts/pages.ts`, `docs/index.html`, `docs/run.json`, `docs/screenshot.png` |
| 11 | `28ed85e` | submission drafts with measured numbers (`docs/video-script.md`) |
| review | `4e64f6e` | whole-branch review fixes (see below) |
| review | `b80fafd` | refreshed measured results, replay site, screenshot and docs after review fixes |
| status | HEAD | this final build status (amends itself; hash is the branch tip) |

Local annotated tag `v1.0.0-submission` created at HEAD (not pushed).

## Test results

- `npm test`: **70 tests, 70 pass, 0 fail** (includes the live `fireworksLlm smoke` test because `FIREWORKS_API_KEY` is set in `ramah/.env`; adds the two same-day re-run repo tests below).
- `npm run typecheck`: **clean** (`tsc --noEmit`, no errors).

## Whole-branch reviewer (fresh subagent on commits `0491cb8..28ed85e` vs spec + plan)

Findings and what was done:

1. **Critical — repo-mode contrast edit corrupted the HTML when the colour came from an inline `<style>`.** Chromium reports inline stylesheets with `isInline: true` and `sourceURL` = the document URL, so the old code treated the HTML file as the stylesheet and applied style-block line/col offsets to the whole document (reproduced: `</title>` corrupted). **Fixed** in `cssColorEdit`: use `header.isInline` + `header.startLine/startColumn` to locate the sheet in the page HTML. Regression test: `runRepo edits an inline <style> without corrupting the HTML` (`test/repo.test.ts`).
2. **Important — HTTP 4xx/5xx pages were not load failures.** `page.goto` resolves on HTTP errors, so Review Focus #2's "HTTP error" half exited 0. **Fixed** in `run.ts` `gotoAndSettle` (HTTP(S) only; `file://` has no response) and in repo-mode `withPage` / `verifyText`. Regression test: `cli on an HTTP error page exits 1 and says could not load`.
3. **Important — Windows absolute paths (`C:\...`) were parsed as URL schemes.** **Fixed** in `cli.ts` `resolveTarget` (exists/drive-path check before scheme regex). Regression test: `cli accepts an absolute local path`.
4. **Important — `beforeHtml`/`afterHtml` contained the injected axe-core `<script>` (~500 KB).** **Fixed** in `scan.ts`: the script element returned by `addScriptTag` is removed after each scan. Regression assertions in `runUrl fixes the fixture end to end` (`!/<script/i` in both previews); all evidence runs re-measured.
5. **Minor — repo-mode `unsupported-N` / `overlimit-N` job ids collided across pages.** **Fixed**: counters hoisted outside the page loop.
6. **Minor — replay UI transiently duplicated attempts.** **Fixed** in `web/index.html`: `setRunData` only sets job ordering; job state comes from replayed/streamed events.
7. **Minor — video script said the 14 review fixes were "alt text and colour contrast".** In the demo run they are all `color-contrast`. **Fixed** in `docs/video-script.md` (also refreshed numbers and the rejected-attempt demo step after re-measure).
8. **Minor — repo-mode commit trailer differs from the plan's "session's attribution lines".** Left as `Co-Authored-By: Claude via Fireworks Nexus Auto` (the build session's own trailer); documented as a decision.
9. **Minor — `--pr` with nothing to commit silently did nothing.** **Fixed**: throws `nothing to commit; no PR created`.
10. **Minor — PR body listed the HTML page instead of the CSS file for contrast fixes.** **Fixed**: `a.edit?.file ?? j.job.nodes[0]?.page`.
11. **Minor — `scriptCheck` allowed `<style>`/`<link>` injection (active in the verification DOM).** **Fixed**: added `<style\b|<link\b` to `scriptCheck`; test added in `guard.test.ts`.

Automated security hook findings (acknowledged, not changed):
- `scriptCheck` is a regex denylist, as the plan specifies (widened beyond the plan's exact regex to cover `on*=`, `javascript:` URLs, `iframe/object/embed`, `<style>`, `<link>`). A parser-based sanitizer would add a dependency the Global Constraints forbid; fixes are applied only in ephemeral Playwright pages and written to a branch/PR for human review, never auto-merged.
- `serveStatic` and `cssColorEdit` now resolve symlinks (`realpathSync`) and require containment in the served/edited directory; the dashboard server rejects foreign `Host` headers (DNS-rebinding guard).
- LLM `explanation` text is placed in the PR body as GitHub markdown (GitHub sanitizes HTML in comments; not executed).
- The security-guidance hook's review of commit `4e64f6e` did not complete (HTTP 429 from its API); details are in `C:\Users\pc\.claude\security\log.txt`.

## Measured results (Task 9) — exact `results.md` output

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

`before === fixed + remaining` held on every row; `newViolations` was 0 on every row. Routing receipts across these runs: 61 accepted fixes served by `deepseek-v4p1-flash-1214-ultrafast`, 1 by `deepseek-v4p1-flash-1214`, 3 by `kimi-k3p1-pro-ultrafast`; 90 contrast fixes deterministic (no LLM call).

For honesty: the first measure run (before the review fixes, commit `dd5b370`) produced `massively 31→2 (29 fixed, 14 review, 2 needs human, 1 rejected)`, `editorial 34→3`, `story 32→7`, `resume 16→0`, `w3c-bad-survey 44→24`, `real-site-1 333→263`, total `490→299`. The difference is model nondeterminism (the LLM sometimes asks a human for confirmation on link-name alt text instead of answering). The committed runs/evidence, `results.md`, `README.md`, `docs/video-script.md`, `docs/run.json` and `docs/screenshot.png` all come from the second (post-fix) run.

## What the operator must still do

Done by the operator (19 Dec 2026):
- **Push to GitHub** — repo pushed to `PugarHuda/ramah`. `.env` is gitignored; never force-add it.
- **Replay site deployed to Vercel** — https://ramah-replay.vercel.app (filled in `README.md` and `JUDGE.md`).
- **Example PR opened with repo mode** — https://github.com/PugarHuda/ramah-demo-site/pull/1, from `npm start -- --repo PugarHuda/ramah-demo-site --pr --no-open`: `92 → 14 violating nodes · fixed 78 (42 to review) · needs human 14 · rejected attempts 20 · run.json: runs\ramah-demo-site-20261219-1417.json` (3 pages: `index.html`, `generic.html`, `elements.html`; PR diff touches 4 files, +47 −47). Evidence committed at `runs/ramah-demo-site-20261219-1417.json`.
- **Nexus usage numbers** — from the Nexus dashboard on 19 Dec (UTC billing period), filled in `README.md` (How Nexus is used §1): Savings "Compared to Claude Opus 5.5": $0.67 spend vs an estimated $21 on Claude Opus 5.5 (96.9% saved), 96% cache hit rate; Analytics → Usage (last 14 days): 69.89M tokens routed across deepseek-v4p1-flash-1214, deepseek-v4p1-flash-1017, glm-5p3, kimi-k3p1-pro (open) and claude-opus-5-5 (closed).

Still remaining:
1. **Nexus screenshots**: take the 2 redacted screenshots in order — Nexus **Analytics → Usage**, then **Savings** (https://nexus.fireworks.ai/savings).
2. **Record the video** with your own voice from `ramah/docs/video-script.md` (must include "My favorite feature about Fireworks Nexus is…"; no AI voice). All numbers there match `results.md`.
3. **Submit** from the HackerSquad dashboard by **08:00 WIB on 21 Dec** (hard deadline 11:59 WIB) with the 175-character description from `docs/video-script.md`.

No placeholder slots remain in the repo (all three were filled in this commit).

## Decisions made (Tasks 7–11)

- **`--no-open` skips the dashboard server and the CLI exits after the run**; without it the live dashboard opens and the server stays up until Ctrl-C. Needed so `measure`, CI and `test/cli.test.ts` terminate.
- **Dashboard server binds 127.0.0.1 and rejects foreign `Host` headers** (DNS-rebinding guard); `/events` sends `data: <json>\n\n` only; the live UI dedupes replayed events after a reconnect.
- **Repo mode `--pr` `gh` runner is injectable** (`RepoOptions.gh`) so `--pr` permission/push/PR logic is tested with mocks and a local bare remote; production uses the real `gh` CLI.
- **Repo branch uses `git checkout -B ramah/fixes-<yyyymmdd>`** so a same-day re-run does not fail on an existing branch.
- **Same-day re-run push**: Ramah's own branch is pushed with `--force-with-lease=refs/heads/<branch>:<sha observed via ls-remote>` (never any other branch) because `checkout -B` recreates the local branch and its history diverges from the remote branch from an earlier run. Regression test: `runRepo with --pr re-run on the same day pushes over a diverged branch with force-with-lease` (local bare remote, run twice).
- **Existing PR on re-run**: if `gh pr create` fails, Ramah runs `gh pr view <branch> --json url` (through the injectable `gh` runner) and reports the existing PR URL instead of failing; if that also fails, the original `gh pr create` error is rethrown. Mocked test: `runRepo with --pr reports the existing PR when gh pr create says one already exists`.
- **Repo commit trailer** is `Co-Authored-By: Claude via Fireworks Nexus Auto` (see reviewer minor #8).
- **Repo `--pr` with nothing to commit throws** instead of silently exiting 0.
- **HTTP status ≥ 400 is a load failure** in URL mode and repo mode; `file://` URLs (no HTTP response) are unaffected.
- **Contrast in repo mode**: CDP matched-styles lookup takes the last matched rule with a non-disabled `color` property; the CDP range covers the whole declaration (`color:#999999`), so only the value substring is replaced. Inline `<style>` offsets come from `header.isInline/startLine/startColumn`. If the CSS edit is not accepted (or no rule is found) the file is reverted and one LLM inline-fallback edit is tried with hint `add style="color:<hex>" to this element`.
- **`testset.json` is the pre-scanned draft** from `docs/research/2026-12-19-testset-scan.md`; baseline re-check of massively confirmed 31 nodes (link-name 15, color-contrast 14, html-has-lang 1, meta-viewport 1).
- **Evidence `runs/*.json` are committed** (27 MB total) as the measured proof; `docs/run.json` is `runs/massively.json`.
- **Dashboard screenshot** `docs/screenshot.png` is the replay of the measured demo run (needs-human row expanded; the post-fix demo run has 0 rejected attempts, so the video script points to `runs/w3c-bad-survey.json` for the 26 rejected attempts).
- **Local tag `v1.0.0-submission`** created on the final commit; pushing it is the operator's step.
- **Task 5 minor #4 (grouped `color-contrast` jobs use the first node's colours)** left as a known limitation per the plan's grouping rule.

## Open items / known limitations

- Replay URL, example PR URL and Nexus usage numbers are filled in (see above); video, screenshots and submission remain for the operator.
- Story's two contrast nodes (`opacity`-blended colours) are correctly rejected by verification and reported `needs_human`; a deterministic fix for translucent elements is not implemented.
- `w3c-bad-survey` rejected attempts are mostly legacy inline handlers/`javascript:` links that `scriptCheck` refuses to carry into a replacement (by design); `select-name`/`link-name` jobs on that page end `needs_human`.
- `real-site-1` has 333 baseline nodes; the 60-job cap leaves 263 nodes unfixed by design.
- Repo mode was exercised on local fixture repos and a local bare remote, and the operator has since run it for real against `PugarHuda/ramah-demo-site` (PR #1, evidence in `runs/ramah-demo-site-20261219-1417.json`).
- The pre-existing `runs/broken-20261219-1023.json` and `runs/demo.json` from the Task 1–6 session remain tracked (older evidence, produced before the axe-script strip fix; their `beforeHtml`/`afterHtml` still contain the injected axe script — they are not used by the replay site or README).
- Security-guidance hook review of commit `4e64f6e` did not complete (HTTP 429); log at `C:\Users\pc\.claude\security\log.txt`.

---

# Tasks 1–6 status (original, kept)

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

## Left open (as of Task 6)

- Tasks 7–11 (dashboard/SSE/replay, repo mode + PR, test set/measure, docs/replay site, submission drafts) are not started — out of scope for that run. *(All completed in the Tasks 7–11 section above.)*
- Grouped `color-contrast` jobs use the first node's colors (see Task 5 minor #4).
- A job can be `needs_human` (agent asked for human confirmation) while its node ends up fixed incidentally by another accepted fix (e.g. link-name fix adding alt also clears the logo's image-alt); metrics count nodes, so `needs human` in the summary is 0 while the job row still shows the needs-human reason. This follows the spec's node-based metric definitions.
- `meta-viewport` fix is verified by the hidden-head-element exception in `collectFacts`; worth revisiting if repo mode (Task 8) handles `<meta>` edits differently.
