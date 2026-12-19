> **Built for the Fireworks Ultra-fast Buildathon (Indie track, Nexus Auto: open + closed models), started Dec 18, 2026. AI disclosure: the code was written with Claude Code routed through Fireworks Nexus Auto (`nexus claude --model auto`), and the product's fixes are written by models picked by `accounts/fireworks/routers/auto`.**

# Ramah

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

Repo mode works on static HTML sites only. It edits the files, re-verifies them, commits to `ramah/fixes-<date>` and writes `ramah.patch`. With `--pr`, it also opens a pull request (this needs push rights; Ramah never forks):

```bash
npm start -- --repo PugarHuda/ramah-demo-site --pr
```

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

1. **Building.** All code in this repo was written in Claude Code routed through Nexus Auto (`nexus claude --model auto`). The Nexus dashboard reported (19 Dec 2026, UTC billing period): **$0.67** spend compared to an estimated **$21** if everything had run on Claude Opus 5.5 (**96.9%** saved) and a **96%** cache hit rate; Analytics → Usage (last 14 days) showed **69.89M tokens** routed across deepseek-v4p1-flash-1214, deepseek-v4p1-flash-1017, glm-5p3, kimi-k3p1-pro (open) and claude-opus-5-5 (closed).
2. **In the product.** Every fix request goes to `accounts/fireworks/routers/auto`, and the dashboard shows the model that actually served each fix (a "receipt"). Across the measured runs below, Nexus Auto served 61 accepted fixes with `deepseek-v4p1-flash-1214-ultrafast`, 1 with `deepseek-v4p1-flash-1214` and 3 with `kimi-k3p1-pro-ultrafast`; the 90 contrast fixes were computed deterministically and never sent to a model.

## Measured results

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

## Limits

- **axe-core finds only part of accessibility.** Deque reports that automated tests catch about 57% of issues by volume ([Deque](https://www.deque.com/blog/automated-testing-study-identifies-57-percent-of-digital-accessibility-issues/)), and far fewer WCAG criteria can be checked automatically. Ramah is not a compliance certificate.
- Repo mode handles static HTML only. Framework sources (React, JSX) are not mapped.
- Alt text and contrast fixes are suggestions for a human to review.
- Contrast fixes are rejected and marked "needs human" when the element's colours come from opacity or blending that a plain colour change cannot fix (both Story template contrast nodes in the test set).
- Patches that keep an inline handler or `<script>` (common on legacy pages) are rejected by the script check and marked "needs human".
- Ramah checks a single viewport. Pages behind a login are not supported. iframe and shadow-DOM targets are skipped.
- Each run is capped at 60 fix jobs, so very large pages keep a remainder (real-site-1 has 333 baseline nodes, so most stay unfixed by design).

## Credits

The demo site is [Massively](https://html5up.net/massively) by HTML5 UP (CC BY 3.0). The test set includes HTML5 UP Editorial and Story (CC BY 3.0), Start Bootstrap Resume (MIT), and the W3C WAI BAD demo. Ramah's own code is MIT licensed ([LICENSE](LICENSE)).
